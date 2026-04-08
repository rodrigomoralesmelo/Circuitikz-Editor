// =====================================================
// CIRCUITIKZ VISUAL EDITOR v4
// Pan + Zoom | Grid snap dots | Origin marker | Undo/Redo
// =====================================================

// ─────────────────────────────────────────────────────
// VIEWPORT
// ─────────────────────────────────────────────────────
const vp = { x: 0, y: 0, scale: 1 };

function worldToScreen(wx, wy) {
    return { x: wx * vp.scale + vp.x, y: wy * vp.scale + vp.y };
}
function screenToWorld(sx, sy) {
    return { x: (sx - vp.x) / vp.scale, y: (sy - vp.y) / vp.scale };
}
function svgScreenPt(e) {
    const r = svgEl.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
}
function svgWorldPt(e) {
    const s = svgScreenPt(e);
    return screenToWorld(s.x, s.y);
}
function snap(v) { return Math.round(v / GRID) * GRID; }
function snapPt(p) { return { x: snap(p.x), y: snap(p.y) }; }

function applyViewport() {
    viewportGroup.setAttribute('transform', `translate(${vp.x.toFixed(2)},${vp.y.toFixed(2)}) scale(${vp.scale.toFixed(4)})`);
}
function initViewport() {
    const r = svgEl.getBoundingClientRect();
    vp.x = r.width  / 2;
    vp.y = r.height / 2;
    applyViewport();
}
function resetViewport() {
    initViewport();
    vp.scale = 1;
    applyViewport();
}
function zoomAt(cx, cy, factor) {
    const ns = Math.max(0.15, Math.min(6, vp.scale * factor));
    vp.x = cx - (cx - vp.x) * (ns / vp.scale);
    vp.y = cy - (cy - vp.y) * (ns / vp.scale);
    vp.scale = ns;
    applyViewport();
    if (state.connecting) renderConnectGrid();
}

// ─────────────────────────────────────────────────────
// STATE
// ─────────────────────────────────────────────────────
const state = {
    nodes:        [],
    edges:        [],
    selectedId:   null,
    selectedType: null,
    dragging:     null,   // {nodeId, ox, oy, moved}
    connecting:   null,   // {nodeId, portId, waypoints:[]}
    panning:      null,   // {startX, startY, vpX0, vpY0}
    connectSnap:  null,   // {x,y} snapped cursor in world
    counter: 0,
    typeCounters: {},     // {type: count} for per-type label numbering
    // Firebase / User state
    user:         null,   // {uid, name, picture, email}
    currentFileId: null,  // ID of the project open in Firebase
};

// ─────────────────────────────────────────────────────
// FIREBASE SERVICES (Auth & Firestore)
// ─────────────────────────────────────────────────────

// CONFIGURACIÓN DE FIREBASE
// Reemplaza estos valores con los de tu consola de Firebase
const firebaseConfig = {
    apiKey: "AIzaSyC6FcXwz-eDZoNluWNkY_CUpwsVHw2lYnM",
    authDomain: "circuitikz-editor-7dc2e.firebaseapp.com",
    projectId: "circuitikz-editor-7dc2e",
    storageBucket: "circuitikz-editor-7dc2e.firebasestorage.app",
    messagingSenderId: "660739036866",
    appId: "1:660739036866:web:a4162c1351f24a46d2cd5b",
    measurementId: "G-SZ7F8E6VFH"
};

// Inicializar Firebase
firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();
const db   = firebase.firestore();

function initFirebase() {
    // Listen for auth state changes
    auth.onAuthStateChanged(user => {
        if (user) {
            state.user = {
                uid: user.uid,
                name: user.displayName,
                email: user.email,
                picture: user.photoURL
            };
            console.log("Sesión activa:", state.user.email);
        } else {
            state.user = null;
            state.currentFileId = null;
        }
        updateAuthUI();
    });
}

async function handleLogin() {
    const provider = new firebase.auth.GoogleAuthProvider();
    try {
        await auth.signInWithPopup(provider);
    } catch (error) {
        console.error("Error al iniciar sesión:", error);
        alert("Error al iniciar sesión con Google.");
    }
}

async function handleLogout() {
    try {
        await auth.signOut();
        state.currentFileId = null;
        updateAuthUI();
    } catch (error) {
        console.error("Error al cerrar sesión:", error);
    }
}

function updateAuthUI() {
    const btnLogin    = document.getElementById('btn-login');
    const userInfo     = document.getElementById('user-info');
    const btnCloudSave = document.getElementById('btn-cloud-save');
    const btnDashboard = document.getElementById('btn-dashboard');

    if (state.user) {
        btnLogin.classList.add('hidden');
        userInfo.classList.remove('hidden');
        document.getElementById('user-photo').src = state.user.picture || '';
        document.getElementById('user-name').textContent = state.user.name || state.user.email;
        btnCloudSave.classList.remove('hidden');
        btnDashboard.classList.remove('hidden');
    } else {
        btnLogin.classList.remove('hidden');
        userInfo.classList.add('hidden');
        btnCloudSave.classList.add('hidden');
        btnDashboard.classList.add('hidden');
    }
}

// ─────────────────────────────────────────────────────
// PERSISTENCE (LocalStorage & Files)
// ─────────────────────────────────────────────────────

function saveToLocalStorage() {
    localStorage.setItem('circuitikz_project', snapshot());
    showSaveStatus();
}

function loadFromLocalStorage() {
    const data = localStorage.getItem('circuitikz_project');
    if (data) {
        try {
            restoreSnap(data);
            render();
            return true;
        } catch (e) {
            console.error("Error al cargar desde localStorage:", e);
        }
    }
    return false;
}

let _saveTimeout = null;
function autoSave() {
    if (_saveTimeout) clearTimeout(_saveTimeout);
    _saveTimeout = setTimeout(saveToLocalStorage, 1500);
}

function showSaveStatus() {
    const status = document.getElementById('save-status');
    if (!status) return;
    status.classList.add('visible');
    setTimeout(() => {
        status.classList.remove('visible');
    }, 2500);
}

function newProject() {
    if (state.nodes.length > 0 && !confirm("¿Crear un nuevo proyecto? Perderás los cambios no guardados.")) return;
    pushHistory();
    state.nodes = [];
    state.edges = [];
    state.counter = 0;
    state.typeCounters = {};
    state.selectedId = null;
    state.selectedType = null;
    state.currentFileId = null;
    resetViewport();
    render();
    saveToLocalStorage();
}

async function exportLocalFile() {
    const thumb = await captureCanvasThumbnail();
    const data = snapshotWithThumb(thumb);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `circuito-${new Date().toISOString().slice(0,10)}.cz`;
    a.click();
    URL.revokeObjectURL(url);
}

function importLocalFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
        try {
            pushHistory();
            restoreSnap(e.target.result);
            state.currentFileId = null; 
            render();
            saveToLocalStorage();
        } catch (err) {
            alert("Error al leer el archivo .cz");
        }
    };
    reader.readAsText(file);
}

// ── CLOUD OPERATIONS (Firestore) ──

async function saveToCloud() {
    if (!state.user) {
        alert("Debes iniciar sesión para guardar en la nube.");
        return;
    }

    let projectName = prompt("Nombre del circuito:", state.currentFileId ? "Mi Circuito (Actualizado)" : "Nuevo Circuito");
    if (!projectName) return;

    const thumbnail = await captureCanvasThumbnail();

    const projectData = {
        userId: state.user.uid,
        name: projectName,
        content: snapshot(),
        thumbnail: thumbnail || '',
        updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    };

    try {
        if (state.currentFileId) {
            // Update existing project
            await db.collection('projects').doc(state.currentFileId).update(projectData);
            alert("Proyecto actualizado en la nube.");
        } else {
            // Create new project
            const docRef = await db.collection('projects').add(projectData);
            state.currentFileId = docRef.id;
            alert("Proyecto guardado correctamente.");
        }
    } catch (e) {
        console.error("Error saving to Firestore:", e);
        alert("Error al guardar en la nube: " + e.message);
    }
}

// ─────────────────────────────────────────────────────
// CANVAS THUMBNAIL CAPTURE
// ─────────────────────────────────────────────────────
async function captureCanvasThumbnail(maxW = 280, maxH = 180) {
    // Serialize the current circuit SVG
    const serializer = new XMLSerializer();
    const svgClone = svgEl.cloneNode(true);
    // Remove interactive layers
    const connectGrid = svgClone.querySelector('#connect-grid');
    if (connectGrid) connectGrid.innerHTML = '';
    const snapCursor = svgClone.querySelector('#snap-cursor');
    if (snapCursor) snapCursor.setAttribute('display', 'none');
    const tempEdge = svgClone.querySelector('#temp-edge');
    if (tempEdge) tempEdge.setAttribute('display', 'none');

    // Set explicit dimensions
    const rect = svgEl.getBoundingClientRect();
    svgClone.setAttribute('width', rect.width);
    svgClone.setAttribute('height', rect.height);

    const svgData = serializer.serializeToString(svgClone);
    const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    return new Promise(resolve => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width  = maxW;
            canvas.height = maxH;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#f6f9ff';
            ctx.fillRect(0, 0, maxW, maxH);
            const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
            const drawW = img.naturalWidth  * scale;
            const drawH = img.naturalHeight * scale;
            const offsetX = (maxW - drawW) / 2;
            const offsetY = (maxH - drawH) / 2;
            ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
            URL.revokeObjectURL(url);
            try {
                resolve(canvas.toDataURL('image/jpeg', 0.55));
            } catch(err) {
                resolve(null);
            }
        };
        img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
        img.src = url;
    });
}

async function listCloudProjects() {
    if (!state.user) return;

    const overlay = document.getElementById('modal-overlay');
    const dashboard = document.getElementById('project-dashboard');
    overlay.classList.remove('hidden');
    dashboard.innerHTML = '<div class="loading-spinner">Cargando tus circuitos...</div>';

    try {
        const querySnapshot = await db.collection('projects')
            .where('userId', '==', state.user.uid)
            .orderBy('updatedAt', 'desc')
            .get();

        dashboard.innerHTML = '';
        
        if (querySnapshot.empty) {
            dashboard.innerHTML = '<div class="empty-state">No tienes circuitos guardados todavía.</div>';
            return;
        }

        querySnapshot.forEach(doc => {
            const data = doc.data();
            const card = document.createElement('div');
            card.className = 'project-card';
            
            // Format date
            const date = data.updatedAt ? data.updatedAt.toDate().toLocaleDateString() : 'Recién creado';
            const thumbSrc = data.thumbnail || '';
            const thumbHtml = thumbSrc
                ? `<img class="project-thumb" src="${thumbSrc}" alt="miniatura" onerror="this.style.display='none'">`
                : `<div class="project-thumb-empty"><i data-lucide="cpu"></i></div>`;

            card.innerHTML = `
                <div class="project-info" onclick="loadFromCloud('${doc.id}')">
                    ${thumbHtml}
                    <div class="project-details">
                        <span class="project-name">${data.name}</span>
                        <span class="project-date">${date}</span>
                    </div>
                </div>
                <button class="btn icon danger small" onclick="deleteFromCloud(event, '${doc.id}')" title="Eliminar">
                    <i data-lucide="trash-2"></i>
                </button>
            `;
            dashboard.appendChild(card);
        });

        if (window.lucide) lucide.createIcons();

    } catch (e) {
        console.error("Error listing projects:", e);
        dashboard.innerHTML = '<div class="error-state">Error al cargar proyectos: ' + e.message + '</div>';
    }
}

async function loadFromCloud(projectId) {
    try {
        const doc = await db.collection('projects').doc(projectId).get();
        if (!doc.exists) {
            alert("El proyecto ya no existe.");
            return;
        }
        const data = doc.data();
        pushHistory();
        restoreSnap(data.content);
        state.currentFileId = projectId;
        render();
        document.getElementById('modal-overlay').classList.add('hidden');
        alert(`Cargado: ${data.name}`);
    } catch (e) {
        console.error("Load error:", e);
        alert("Error al cargar el proyecto.");
    }
}

async function deleteFromCloud(event, projectId) {
    event.stopPropagation();
    if (!confirm("¿Seguro que deseas eliminar este proyecto permanentemente?")) return;

    try {
        await db.collection('projects').doc(projectId).delete();
        if (state.currentFileId === projectId) state.currentFileId = null;
        listCloudProjects(); // Refresh list
    } catch (e) {
        console.error("Delete error:", e);
        alert("No se pudo eliminar el proyecto.");
    }
}

// ─────────────────────────────────────────────────────
// HISTORY
// ─────────────────────────────────────────────────────
const history = { past: [], future: [] };

function snapshot() {
    return JSON.stringify({ nodes: state.nodes, edges: state.edges, counter: state.counter, typeCounters: state.typeCounters });
}
function snapshotWithThumb(thumbnail) {
    return JSON.stringify({ nodes: state.nodes, edges: state.edges, counter: state.counter, typeCounters: state.typeCounters, thumbnail });
}
function pushHistory() {
    history.past.push(snapshot());
    history.future = [];
    if (history.past.length > 80) history.past.shift();
    updateUndoUI();
    autoSave();
}
function restoreSnap(s) {
    const d = JSON.parse(s);
    state.nodes   = d.nodes;
    state.edges   = d.edges;
    state.counter = d.counter;
    state.typeCounters = d.typeCounters || {};
    state.selectedId = null; state.selectedType = null;
    state.dragging = null;   state.connecting   = null;
}
function undo() {
    if (!history.past.length) return;
    history.future.push(snapshot());
    restoreSnap(history.past.pop());
    updateUndoUI(); render();
}
function redo() {
    if (!history.future.length) return;
    history.past.push(snapshot());
    restoreSnap(history.future.pop());
    updateUndoUI(); render();
    autoSave();
}
function updateUndoUI() {
    const u = document.getElementById('btn-undo');
    const r = document.getElementById('btn-redo');
    if (u) u.disabled = !history.past.length;
    if (r) r.disabled = !history.future.length;
}

// ─────────────────────────────────────────────────────
// LABEL PREFIXES (per component type)
// ─────────────────────────────────────────────────────
const LABEL_PREFIX = {
    R:           'R',
    C:           'C',
    L:           'L',
    V:           'V',
    sV:          'V',
    ground:      'GND',
    npn:         'Q',
    pnp:         'Q',
    opamp:       'U',
    transformer: 'T',
    cvsource:    'E',
    cisource:    'G',
    switch:      'S',
    diode:       'D',
    zener:       'D_Z',
    led:         'D_L',
    schottky:    'D_S',
};

// ─────────────────────────────────────────────────────
// COMPONENT DEFINITIONS
// ─────────────────────────────────────────────────────
const COMP = {
    R: {
        label: 'Resistencia',
        shape: `<path d="M-20,0 L-12,0 L-10,-5 L-7,5 L-2,-5 L2,5 L7,-5 L10,5 L12,0 L20,0" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'resistorshape',
        bipoleType: 'R',
    },
    C: {
        label: 'Condensador',
        shape: `<path d="M-20,0 L-4,0 M-4,-10 L-4,10 M4,-10 L4,10 M4,0 L20,0" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'capacitorshape',
        bipoleType: 'C',
    },
    L: {
        label: 'Bobina',
        shape: `<path d="M-20,0 L-13,0 C-13,-7 -8,-7 -8,0 C-8,-7 -2,-7 -2,0 C-2,-7 3,-7 3,0 C3,-7 8,-7 8,0 L13,0 L20,0" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'inductorshape',
        bipoleType: 'L',
    },
    V: {
        label: 'Fuente DC',
        sourceType: true,
        shapeStatic: `<circle cx="0" cy="0" r="8" fill="white" stroke="currentColor" stroke-width="2"/>
<line x1="-2.5" y1="-3" x2="-2.5" y2="3" stroke="currentColor" stroke-width="1.6"/>
<line x1="-5" y1="0" x2="0" y2="0" stroke="currentColor" stroke-width="1.6"/>
<line x1="3.5" y1="-3" x2="3.5" y2="3" stroke="currentColor" stroke-width="1.6"/>`,
        shapeDynamic: `<line x1="-20" y1="0" x2="-8" y2="0" stroke="currentColor" stroke-width="2"/>
<line x1="8" y1="0" x2="20" y2="0" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'vsourceAMshape',
        bipoleType: 'vsource',
        labelStyle: 'l',
    },
    sV: {
        label: 'Fuente AC',
        sourceType: true,
        shapeStatic: `<circle cx="0" cy="0" r="8" fill="white" stroke="currentColor" stroke-width="2"/>
<path d="M-5,0 C-5,-4 -1,-4 0,0 C1,4 5,4 5,0" fill="none" stroke="currentColor" stroke-width="1.6"/>`,
        shapeDynamic: `<line x1="-20" y1="0" x2="-8" y2="0" stroke="currentColor" stroke-width="2"/>
<line x1="8" y1="0" x2="20" y2="0" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'vsourceshape',
        bipoleType: 'vsourcesin',
        labelStyle: 'l',
    },
    ground: {
        label: 'Tierra',
        shape: `<path d="M0,0 L0,12 M-12,12 L12,12 M-8,17 L8,17 M-4,22 L4,22" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: 0, y: 0 }],
        latexShape: 'ground',
        bipoleType: null,
    },
    npn: {
        label: 'NPN',
        shape: `<circle cx="0" cy="0" r="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2" opacity="0.5"/>
<path d="M-20,0 L-6,0 M-6,-12 L-6,12 M-6,-4 L12,-20 L20,-20 M-6,4 L12,20 L20,20 M12,20 L8,14 M12,20 L6,20" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [
            { id: 'B', x: -20, y: 0 },
            { id: 'C', x: 20, y: -20 },
            { id: 'E', x: 20, y: 20 }
        ],
        latexType: 'node',
        latexShape: 'npn',
        bipoleType: null,
    },
    pnp: {
        label: 'PNP',
        shape: `<circle cx="0" cy="0" r="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2" opacity="0.5"/>
<path d="M-20,0 L-6,0 M-6,-12 L-6,12 M-6,-4 L12,-20 L20,-20 M-6,4 L12,20 L20,20 M-6,-4 L-2,-10 M-6,-4 L0,-4" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [
            { id: 'B', x: -20, y: 0 },
            { id: 'E', x: 20, y: -20 },
            { id: 'C', x: 20, y: 20 }
        ],
        latexType: 'node',
        latexShape: 'pnp',
        bipoleType: null,
    },
    opamp: {
        label: 'Op-Amp',
        shape: `<path d="M-10,-20 L-10,20 L30,0 Z" fill="white" stroke="currentColor" stroke-width="2"/>
<text x="0" y="-10" font-size="10" fill="currentColor" text-anchor="middle">-</text>
<text x="0" y="14" font-size="10" fill="currentColor" text-anchor="middle">+</text>
<path d="M-20,-10 L-10,-10 M-20,10 L-10,10 M30,0 L40,0" fill="none" stroke="currentColor" stroke-width="2"/>`,
        ports: [
            { id: '-', x: -20, y: -10 },
            { id: '+', x: -20, y: 10 },
            { id: 'out', x: 40, y: 0 }
        ],
        latexType: 'node',
        latexShape: 'op amp',
        bipoleType: null,
    },
    transformer: {
        label: 'Transformador',
        shape: `<path d="M-30,-20 L-30,-14 C-22,-14 -22,-6 -30,-6 C-22,-6 -22,2 -30,2 C-22,2 -22,10 -30,10 L-30,20" fill="none" stroke="currentColor" stroke-width="2"/>
<path d="M30,-20 L30,-14 C22,-14 22,-6 30,-6 C22,-6 22,2 30,2 C22,2 22,10 30,10 L30,20" fill="none" stroke="currentColor" stroke-width="2"/>
<line x1="-5" y1="-18" x2="-5" y2="18" stroke="currentColor" stroke-width="2"/>
<line x1="5" y1="-18" x2="5" y2="18" stroke="currentColor" stroke-width="2"/>`,
        ports: [
            { id: 'A1', x: -30, y: -20 },
            { id: 'A2', x: -30, y: 20 },
            { id: 'B1', x: 30, y: -20 },
            { id: 'B2', x: 30, y: 20 }
        ],
        latexType: 'node',
        latexShape: 'transformer core',
        bipoleType: null,
    },
    diode: {
        label: 'Diodo',
        shape: `<path d="M-20,0 L-6,0 M6,0 L20,0 M-6,-9 L-6,9 L6,0 Z M6,-9 L6,9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'diodeshape',
        bipoleType: 'D',
    },
    zener: {
        label: 'Zener',
        shape: `<path d="M-20,0 L-6,0 M6,0 L20,0 M-6,-9 L-6,9 L6,0 Z M6,-9 L6,9 M6,9 L10,9 M6,-9 L2,-9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'zenerdiodeshape',
        bipoleType: 'zD',
    },
    led: {
        label: 'LED',
        shape: `<path d="M-20,0 L-6,0 M6,0 L20,0 M-6,-9 L-6,9 L6,0 Z M6,-9 L6,9" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
<line x1="2" y1="-13" x2="9" y2="-19" stroke="currentColor" stroke-width="1.5" marker-end="url(#arrow)"/>
<line x1="6" y1="-10" x2="13" y2="-16" stroke="currentColor" stroke-width="1.5"/>
<path d="M9,-19 L7,-15 M9,-19 L13,-17" fill="none" stroke="currentColor" stroke-width="1.2"/>
<path d="M13,-16 L11,-12 M13,-16 L17,-14" fill="none" stroke="currentColor" stroke-width="1.2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'ledsymbol',
        bipoleType: 'leD',
    },
    schottky: {
        label: 'Schottky',
        shape: `<path d="M-20,0 L-6,0 M6,0 L20,0 M-6,-9 L-6,9 L6,0 Z M6,-9 L6,9 M4,-9 L4,-7 L6,-7 M6,9 L6,7 L8,7" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'schottkydiodeshape',
        bipoleType: 'sD',
    },
    cvsource: {
        label: 'Fuente cV',
        sourceType: true,
        shapeStatic: `<polygon points="0,-12 12,0 0,12 -12,0" fill="white" stroke="currentColor" stroke-width="2"/>
<text x="0" y="-3" text-anchor="middle" font-size="9" fill="currentColor">+</text>
<text x="0" y="7" text-anchor="middle" font-size="9" fill="currentColor">-</text>`,
        shapeDynamic: `<line x1="-20" y1="0" x2="-12" y2="0" stroke="currentColor" stroke-width="2"/>
<line x1="12" y1="0" x2="20" y2="0" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'cvsourceAMshape',
        bipoleType: 'cvsource',
        labelStyle: 'l',
    },
    cisource: {
        label: 'Fuente cI',
        sourceType: true,
        shapeStatic: `<polygon points="0,-12 12,0 0,12 -12,0" fill="white" stroke="currentColor" stroke-width="2"/>
<line x1="-6" y1="0" x2="6" y2="0" stroke="currentColor" stroke-width="1.5"/>
<polygon points="6,0 2,-3 2,3" fill="currentColor"/>`,
        shapeDynamic: `<line x1="-20" y1="0" x2="-12" y2="0" stroke="currentColor" stroke-width="2"/>
<line x1="12" y1="0" x2="20" y2="0" stroke="currentColor" stroke-width="2"/>`,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'cisource',
        bipoleType: 'cisource',
        labelStyle: 'l',
    },
    switch: {
        label: 'Interruptor',
        shapeOpen: `
            <path d="M-20,0 L-10,0 M10,0 L20,0 M-10,0 L10,-8" fill="none" stroke="currentColor" stroke-width="2"/>
            <circle cx="-10" cy="0" r="1.5" fill="currentColor"/>
            <circle cx="10" cy="0" r="1.5" fill="currentColor"/>
        `,
        shapeClosed: `
            <path d="M-20,0 L-10,0 M10,0 L20,0 M-10,0 L10,0" fill="none" stroke="currentColor" stroke-width="2"/>
            <circle cx="-10" cy="0" r="1.5" fill="currentColor"/>
            <circle cx="10" cy="0" r="1.5" fill="currentColor"/>
        `,
        ports: [{ id: 'a', x: -20, y: 0 }, { id: 'b', x: 20, y: 0 }],
        latexShape: 'switch',
        bipoleType: 'switch',
    }
};

const GRID = 20;

// ─────────────────────────────────────────────────────
// DOM
// ─────────────────────────────────────────────────────
const svgEl          = document.getElementById('circuit-canvas');
const viewportGroup  = document.getElementById('viewport');
const nodesLayer     = document.getElementById('nodes-layer');
const edgesLayer     = document.getElementById('edges-layer');
const tempEdgeEl     = document.getElementById('temp-edge');
const connectGridEl  = document.getElementById('connect-grid');
const snapCursorEl   = document.getElementById('snap-cursor');
const latexEditor    = document.getElementById('latex-editor');
const toolbar        = document.getElementById('selection-toolbar');
const sidebarLeft    = document.getElementById('sidebar-left');
const sidebarRight   = document.getElementById('sidebar-right');
const resizerLeft    = document.getElementById('resizer-left');
const resizerRight   = document.getElementById('resizer-right');
const nodeLabelInput = document.getElementById('node-label-input');


// ─────────────────────────────────────────────────────
// UTILS
// ─────────────────────────────────────────────────────
function svgNS(tag) { return document.createElementNS('http://www.w3.org/2000/svg', tag); }

function rotPt(px, py, deg) {
    const r = deg * Math.PI / 180;
    return { x: px * Math.cos(r) - py * Math.sin(r), y: px * Math.sin(r) + py * Math.cos(r) };
}

function getPortXY(node, portId) {
    const port = COMP[node.type].ports.find(p => p.id === portId);
    let px = port.x, py = port.y;
    if (node.mirrored && node.type === 'opamp' && (portId === '+' || portId === '-')) {
        py = -py;
    }
    const r = rotPt(px, py, node.rotation);
    return { x: node.x + r.x, y: node.y + r.y };
}

// ─────────────────────────────────────────────────────
// RENDER
// ─────────────────────────────────────────────────────
function render() {
    renderEdges();
    renderNodes();
    renderConnectGrid();
    updateToolbar();
    generateLatex();
}

function renderNodes() {
    nodesLayer.innerHTML = '';
    for (const node of state.nodes) {
        const def = COMP[node.type];
        const sel = state.selectedType === 'node' && state.selectedId === node.id;

        let shapeStaticStr = def.shapeStatic || '';
        let shapeDynamicStr = def.shapeDynamic || '';
        let shapeStr = def.shape || '';

        if (node.mirrored) {
            if (node.type === 'opamp') {
                shapeStr = shapeStr
                    .replace('>-</text>', '>TMP</text>')
                    .replace('>+</text>', '>-</text>')
                    .replace('>TMP</text>', '>+</text>');
            } else if (['V', 'cvsource'].includes(node.type)) {
                shapeStaticStr = shapeStaticStr
                    .replace('>+</text>', '>TMP</text>')
                    .replace('>-</text>', '>+</text>')
                    .replace('>TMP</text>', '>-</text>');
            } else if (node.type === 'sV') {
                shapeStaticStr = shapeStaticStr.replace('C-5,-4 -1,-4 0,0 C1,4 5,4 5,0', 'C-5,4 -1,4 0,0 C1,-4 5,-4 5,0');
            } else if (node.type === 'cisource') {
                shapeStaticStr = shapeStaticStr.replace('points="6,0 2,-3 2,3"', 'points="-6,0 -2,-3 -2,3"').replace('x1="-6" y1="0" x2="6"', 'x1="6" y1="0" x2="-6"');
            }
        }

        const g = svgNS('g');
        g.setAttribute('class', 'node-group' + (sel ? ' selected' : ''));
        g.setAttribute('transform', `translate(${node.x},${node.y})`);
        g.setAttribute('stroke', node.color || 'black');
        g.dataset.nodeId = node.id;

        if (def.sourceType) {
            const dyn = svgNS('g');
            dyn.setAttribute('transform', `rotate(${node.rotation})`);
            dyn.innerHTML = shapeDynamicStr;
            for (const port of def.ports) {
                const rad = node.rotation * Math.PI / 180;
                const wx = node.x + (port.x * Math.cos(rad) - port.y * Math.sin(rad));
                const wy = node.y + (port.x * Math.sin(rad) + port.y * Math.cos(rad));
                dyn.appendChild(maketerminal(port, node.id, { x: wx - port.x, y: wy - port.y }, !!state.connecting));
            }
            const sta = svgNS('g');
            sta.innerHTML = shapeStaticStr;
            g.appendChild(dyn);
            g.appendChild(sta);
        } else {
            const inner = svgNS('g');
            inner.setAttribute('transform', `rotate(${node.rotation})`);
            
            // CUSTOM: Handle Switch shape based on isOpen
            if (node.type === 'switch') {
                inner.innerHTML = node.isOpen === false ? def.shapeClosed : def.shapeOpen;
            } else {
                inner.innerHTML = shapeStr;
            }

            for (const port of def.ports) {
                let py = port.y;
                if (node.mirrored && node.type === 'opamp' && (port.id === '+' || port.id === '-')) {
                    py = -py;
                }
                const rad = node.rotation * Math.PI / 180;
                const wx = node.x + (port.x * Math.cos(rad) - py * Math.sin(rad));
                const wy = node.y + (port.x * Math.sin(rad) + py * Math.cos(rad));
                inner.appendChild(maketerminal({ id: port.id, x: port.x, y: py }, node.id, { x: wx - port.x, y: wy - py }, !!state.connecting));
            }
            g.appendChild(inner);
        }

        g.addEventListener('mousedown', onNodeMousedown);
        nodesLayer.appendChild(g);

        // ── Label always horizontal: append AFTER the group (world coords) ──
        const lbl = svgNS('text');
        lbl.setAttribute('x', node.x);
        lbl.setAttribute('y', node.y - 28);
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('class', 'node-label' + (sel ? ' selected' : ''));
        lbl.setAttribute('pointer-events', 'none');
        lbl.textContent = node.label || node.id;
        nodesLayer.appendChild(lbl);
    }
}

function maketerminal(port, nodeId, nodePos, isConnecting) {
    const g = svgNS('g');
    const c = svgNS('circle');
    c.setAttribute('cx', port.x);
    c.setAttribute('cy', port.y);
    c.setAttribute('r', '2');
    c.setAttribute('class', 'terminal');
    c.dataset.portId = port.id;
    c.dataset.nodeId = nodeId;
    g.appendChild(c);

    // Persistent small coordinate label (hidden during connection mode)
    if (!isConnecting) {
        const lx = +((nodePos.x + port.x) / GRID).toFixed(1);
        const ly = +(-(nodePos.y + port.y) / GRID).toFixed(1);
        const lbl = svgNS('text');
        lbl.setAttribute('x', port.x);
        lbl.setAttribute('y', port.y + 10);
        lbl.setAttribute('text-anchor', 'middle');
        lbl.setAttribute('font-size', '6');
        lbl.setAttribute('fill', 'rgba(59,130,246,0.32)');
        lbl.setAttribute('pointer-events', 'none');
        lbl.textContent = `${lx},${ly}`;
        g.appendChild(lbl);
    }

    c.addEventListener('mousedown', e => {
        e.stopPropagation();
        if (state.connecting) {
            finishConnection(nodeId, port.id);
        } else {
            state.connecting  = { nodeId, portId: port.id, waypoints: [] };
            state.connectSnap = null;
            svgEl.style.cursor = 'crosshair';
            const p = getPortXY(state.nodes.find(n => n.id === nodeId), port.id);
            tempEdgeEl.setAttribute('d', `M${p.x},${p.y} L${p.x},${p.y}`);
            tempEdgeEl.removeAttribute('display');
            renderConnectGrid();
        }
    });
    return g;
}

function renderEdges() {
    edgesLayer.innerHTML = '';
    for (const edge of state.edges) {
        const nA = state.nodes.find(n => n.id === edge.fromNodeId);
        const nB = state.nodes.find(n => n.id === edge.toNodeId);
        if (!nA || !nB) continue;
        const pA  = getPortXY(nA, edge.fromPort);
        const pB  = getPortXY(nB, edge.toPort);
        const wps = edge.waypoints || [];
        const sel = state.selectedType === 'edge' && state.selectedId === edge.id;

        let d = `M${pA.x},${pA.y}`;
        for (const wp of wps) d += ` L${wp.x},${wp.y}`;
        d += ` L${pB.x},${pB.y}`;

        const path = svgNS('path');
        path.setAttribute('d', d);
        path.setAttribute('class', 'edge' + (sel ? ' selected' : ''));
        path.dataset.edgeId = edge.id;
        path.addEventListener('mousedown', onEdgeMousedown);
        edgesLayer.appendChild(path);
    }
}

// ─────────────────────────────────────────────────────
// CONNECTION GRID (snap dots shown while connecting)
// ─────────────────────────────────────────────────────
function renderConnectGrid() {
    connectGridEl.innerHTML = '';
    snapCursorEl.setAttribute('display', 'none');
    if (!state.connecting) {
        const originLabel = document.querySelector('#origin-marker text');
        if (originLabel) originLabel.style.display = ''; // Restore visibility
        return;
    }

    const canvasRect = svgEl.getBoundingClientRect();
    const w0s = screenToWorld(0, 0);
    const w1s = screenToWorld(canvasRect.width, canvasRect.height);

    const x0 = Math.floor(w0s.x / GRID) * GRID - GRID * 2;
    const x1 = Math.ceil(w1s.x / GRID) * GRID + GRID * 2;
    const y0 = Math.floor(w0s.y / GRID) * GRID - GRID * 2;
    const y1 = Math.ceil(w1s.y / GRID) * GRID + GRID * 2;
    const spacing  = GRID;
    const dotR     = Math.max(1, 1.2 / vp.scale);
    const fontSize = Math.max(5, 7 / vp.scale);
    const frag     = document.createDocumentFragment();

    for (let wx = x0; wx <= x1; wx += spacing) {
        for (let wy = y0; wy <= y1; wy += spacing) {
            const snapped = snapPt({ x: wx, y: wy });

            const dot = svgNS('circle');
            dot.setAttribute('cx', snapped.x);
            dot.setAttribute('cy', snapped.y);
            dot.setAttribute('r', dotR);
            dot.setAttribute('class', 'connect-dot');
            dot.dataset.wx = snapped.x;
            dot.dataset.wy = snapped.y;
            frag.appendChild(dot);

            // No longer displaying coordinate labels to declutter during connection
        }
    }
    connectGridEl.appendChild(frag);

    // Hide origin marker text while connecting
    const originLabel = document.querySelector('#origin-marker text');
    if (originLabel) originLabel.style.display = 'none';

    // Show snap cursor if we have a position
    if (state.connectSnap) {
        snapCursorEl.setAttribute('cx', state.connectSnap.x);
        snapCursorEl.setAttribute('cy', state.connectSnap.y);
        snapCursorEl.setAttribute('r', Math.max(5, 5 / vp.scale));
        snapCursorEl.removeAttribute('display');
    }
}

// ─────────────────────────────────────────────────────
// TEMP EDGE
// ─────────────────────────────────────────────────────
function renderTempEdge(worldPt) {
    if (!state.connecting) return;
    const { nodeId, portId, waypoints } = state.connecting;
    const p0 = getPortXY(state.nodes.find(n => n.id === nodeId), portId);
    let d = `M${p0.x},${p0.y}`;
    for (const wp of waypoints) d += ` L${wp.x},${wp.y}`;
    d += ` L${worldPt.x},${worldPt.y}`;
    tempEdgeEl.setAttribute('d', d);
    tempEdgeEl.removeAttribute('display');
}

// ─────────────────────────────────────────────────────
// TOOLBAR
// ─────────────────────────────────────────────────────
function updateToolbar() {
    if (state.selectedType === 'node' && state.selectedId) {
        const node = state.nodes.find(n => n.id === state.selectedId);
        const sc   = worldToScreen(node.x, node.y);
        
        // Reveal to measure
        toolbar.classList.remove('hidden');
        const tw = toolbar.offsetWidth;
        const th = toolbar.offsetHeight;
        const container = document.getElementById('canvas-container');
        const cw = container.clientWidth;
        const ch = container.clientHeight;

        let left = sc.x - (tw / 2);
        let top  = sc.y - (th + 20); // Posición estándar arriba

        // Ajuste horizontal: no salir de los bordes
        left = Math.max(10, Math.min(left, cw - tw - 10));

        // Ajuste vertical: si no cabe arriba, poner abajo
        if (top < 10) {
            top = sc.y + 30;
        }
        // Asegurar que no sale por abajo
        top = Math.max(10, Math.min(top, ch - th - 10));

        toolbar.style.left = left + 'px';
        toolbar.style.top  = top + 'px';
        
        nodeLabelInput.value = node.label || node.id;

        const btnFlip = document.getElementById('btn-flip');
        if (['opamp', 'cvsource', 'V', 'sV', 'cisource'].includes(node.type)) {
            btnFlip.style.display = '';
        } else {
            btnFlip.style.display = 'none';
        }

        const btnToggle = document.getElementById('btn-toggle-switch');
        if (node.type === 'switch') {
            btnToggle.style.display = '';
            btnToggle.innerHTML = node.isOpen === false ? '<i data-lucide="toggle-right"></i>' : '<i data-lucide="toggle-left"></i>';
            lucide.createIcons();
        } else {
            btnToggle.style.display = 'none';
        }

        // Color highlighting
        document.querySelectorAll('.color-swatch').forEach(swatch => {
            swatch.classList.toggle('active', (node.color || 'black') === swatch.dataset.color);
        });
    } else {
        toolbar.classList.add('hidden');
    }
}

// ─────────────────────────────────────────────────────
// DRAG & DROP FROM SIDEBAR
// ─────────────────────────────────────────────────────
let _draggedType = null;

function setupSidebarDrag() {
    const componentItems = document.querySelectorAll('.component-item');
    componentItems.forEach(item => {
        item.addEventListener('dragstart', e => {
            _draggedType = item.dataset.type;
            e.dataTransfer.effectAllowed = 'copy';
            e.dataTransfer.setData('text/plain', _draggedType);
        });
    });

    // Using canvas container for drop to ensure larger target area
    const dropZone = document.getElementById('canvas-container');

    dropZone.addEventListener('dragover', e => { 
        e.preventDefault(); 
        e.dataTransfer.dropEffect = 'copy'; 
    });

    dropZone.addEventListener('drop', e => {
        e.preventDefault();
        const type = e.dataTransfer.getData('text/plain') || _draggedType;
        _draggedType = null;
        if (!type || !COMP[type]) return;

        pushHistory();
        const pt = snapPt(svgWorldPt(e));
        state.counter++;

        // Per-type counter for readable labels
        state.typeCounters[type] = (state.typeCounters[type] || 0) + 1;
        const n = state.typeCounters[type];
        const prefix = LABEL_PREFIX[type] || type;
        const label  = `${prefix}_${n}`;
        const id = `${type}_${state.counter}`;

        const node = { id, type, x: pt.x, y: pt.y, rotation: 0, label, color: 'black' };
        if (type === 'switch') node.isOpen = true;
        state.nodes.push(node);
        state.selectedId   = id;
        state.selectedType = 'node';
        render();
    });
}

// ─────────────────────────────────────────────────────
// NODE INTERACTION
// ─────────────────────────────────────────────────────
function onNodeMousedown(e) {
    // Terminal clicks are now handled directly by maketerminal's mousedown listener
    if (e.target.classList.contains('terminal')) {
        return; // Already handled by terminal's own mousedown
    }

    // If we're connecting and click on the node body (not terminal), ignore drag
    if (state.connecting) return;

    const nodeId = e.currentTarget.dataset.nodeId;
    state.selectedId   = nodeId;
    state.selectedType = 'node';
    const node = state.nodes.find(n => n.id === nodeId);
    const wp   = svgWorldPt(e);
    state.dragging = { nodeId, ox: wp.x - node.x, oy: wp.y - node.y, moved: false };
    e.stopPropagation();
    render();
}

function onEdgeMousedown(e) {
    if (state.connecting) return;
    state.selectedId   = e.currentTarget.dataset.edgeId;
    state.selectedType = 'edge';
    e.stopPropagation();
    render();
}

// ─────────────────────────────────────────────────────
// CANVAS CLICK (waypoint / deselect / pan end)
// ─────────────────────────────────────────────────────
let _justFinished = false;

svgEl.addEventListener('click', e => {
    if (_justFinished) { _justFinished = false; return; }
    if (state.panning) return;

    // If clicking a terminal while connecting, finish connection
    if (state.connecting && e.target.classList.contains('terminal')) {
        const nodeId = e.target.dataset.nodeId;
        const portId = e.target.dataset.portId;
        finishConnection(nodeId, portId);
        e.stopPropagation();
        return;
    }

    // Click on a connect-dot — add waypoint at that dot
    if (e.target.classList.contains('connect-dot') && state.connecting) {
        const wx = parseFloat(e.target.dataset.wx);
        const wy = parseFloat(e.target.dataset.wy);
        state.connecting.waypoints.push({ x: wx, y: wy });
        state.connectSnap = { x: wx, y: wy };
        renderTempEdge({ x: wx, y: wy });
        renderConnectGrid();
        e.stopPropagation();
        return;
    }

    // Click on background while connecting → add waypoint at snapped position
    if (state.connecting) {
        if (e.target.classList.contains('terminal')) return;
        const pt = snapPt(svgWorldPt(e));
        state.connecting.waypoints.push(pt);
        state.connectSnap = pt;
        renderTempEdge(pt);
        renderConnectGrid();
        e.stopPropagation();
        return;
    }

    // Background click = deselect
    const onBg = e.target === svgEl
        || e.target.id === 'bg-rect'
        || e.target.closest('#connect-grid')
        || (e.target.tagName === 'rect' && !e.target.closest('#nodes-layer'))
        || (e.target.tagName === 'path' && !e.target.closest('#edges-layer') && !e.target.closest('#nodes-layer'));

    if (onBg) {
        state.selectedId = null; state.selectedType = null;
        render();
    }
});

// ─────────────────────────────────────────────────────
// GLOBAL MOUSE EVENTS
// ─────────────────────────────────────────────────────
document.addEventListener('mousemove', e => {
    // PAN
    if (state.panning) {
        vp.x = e.clientX - state.panning.startX;
        vp.y = e.clientY - state.panning.startY;
        applyViewport();
        if (state.connecting) renderConnectGrid();
        return;
    }

    // DRAG NODE
    if (state.dragging) {
        const wp   = svgWorldPt(e);
        const node = state.nodes.find(n => n.id === state.dragging.nodeId);
        const nx   = snap(wp.x - state.dragging.ox);
        const ny   = snap(wp.y - state.dragging.oy);
        if (nx !== node.x || ny !== node.y) state.dragging.moved = true;
        node.x = nx; node.y = ny;
        render();
        return;
    }

    // CONNECTING: update snap cursor + temp wire
    if (state.connecting) {
        const wp  = svgWorldPt(e);
        const sn  = snapPt(wp);
        state.connectSnap = sn;
        renderTempEdge(sn);
        if (snapCursorEl) {
            snapCursorEl.setAttribute('cx', sn.x);
            snapCursorEl.setAttribute('cy', sn.y);
            snapCursorEl.setAttribute('r', Math.max(5, 5 / vp.scale));
            snapCursorEl.removeAttribute('display');
        }
    }
});

document.addEventListener('mouseup', e => {
    // FINISH DRAGGING NODE
    if (state.dragging) {
        if (state.dragging.moved) pushHistory();
        state.dragging = null;
        return;
    }

    // END PAN
    if (state.panning) {
        state.panning = null;
        svgEl.style.cursor = state.connecting ? 'crosshair' : '';
        return;
    }

    // FINISH CONNECTION on terminal
    if (state.connecting && e.target.classList.contains('terminal')) {
        const nodeId = e.target.dataset.nodeId;
        const portId = e.target.dataset.portId;
        finishConnection(nodeId, portId);
    }
});

// ─────────────────────────────────────────────────────
// PAN with middle button or Space+drag
// ─────────────────────────────────────────────────────
let _spaceDown = false;

svgEl.addEventListener('mousedown', e => {
    const startPan = (e.button === 1) || (e.button === 0 && _spaceDown);
    if (!startPan) return;
    e.preventDefault();
    state.panning = { startX: e.clientX - vp.x, startY: e.clientY - vp.y };
    svgEl.style.cursor = 'grabbing';
});

// Background (bg-rect) pan on left drag in empty space
document.getElementById('bg-rect').addEventListener('mousedown', e => {
    if (e.button !== 0 || _spaceDown || state.connecting) return;
    state.panning = { startX: e.clientX - vp.x, startY: e.clientY - vp.y };
    svgEl.style.cursor = 'grabbing';
    e.stopPropagation();
});

// ZOOM on wheel
svgEl.addEventListener('wheel', e => {
    e.preventDefault();
    const s = svgScreenPt(e);
    zoomAt(s.x, s.y, e.deltaY < 0 ? 1.12 : 1 / 1.12);
    // Update toolbar position
    if (state.selectedType === 'node') updateToolbar();
}, { passive: false });

// ─────────────────────────────────────────────────────
// KEYBOARD
// ─────────────────────────────────────────────────────
document.addEventListener('keydown', e => {
    if (e.key === ' ' && !e.target.matches('textarea')) {
        _spaceDown = true;
        if (!state.connecting) svgEl.style.cursor = 'grab';
        e.preventDefault();
    }
    if (e.key === 'Escape') {
        if (state.connecting) {
            state.connecting  = null;
            state.connectSnap = null;
            tempEdgeEl.setAttribute('display', 'none');
            connectGridEl.innerHTML = '';
            snapCursorEl.setAttribute('display', 'none');
            svgEl.style.cursor = '';
        }
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'z') { e.preventDefault(); undo(); }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.shiftKey && e.key === 'z'))) { e.preventDefault(); redo(); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.matches('textarea, input')) {
        deleteSelected();
    }
});

document.addEventListener('keyup', e => {
    if (e.key === ' ') {
        _spaceDown = false;
        if (!state.connecting) svgEl.style.cursor = '';
    }
});

// ─────────────────────────────────────────────────────
// FINISH CONNECTION
// ─────────────────────────────────────────────────────
function finishConnection(nodeId, portId) {
    if (!state.connecting) return;
    const from = state.connecting;

    // If it's the same terminal, ignore to prevent premature cancellation on first click
    if (from.nodeId === nodeId && from.portId === portId) return;

    state.connecting  = null;
    state.connectSnap = null;
    tempEdgeEl.setAttribute('display', 'none');
    connectGridEl.innerHTML = '';
    snapCursorEl.setAttribute('display', 'none');
    svgEl.style.cursor = '';


    const dup = state.edges.find(e =>
        (e.fromNodeId === from.nodeId && e.fromPort === from.portId && e.toNodeId === nodeId   && e.toPort === portId)   ||
        (e.fromNodeId === nodeId      && e.fromPort === portId      && e.toNodeId === from.nodeId && e.toPort === from.portId)
    );
    if (dup) return;

    pushHistory();
    state.counter++;
    state.edges.push({
        id:         `W${state.counter}`,
        fromNodeId: from.nodeId,
        fromPort:   from.portId,
        toNodeId:   nodeId,
        toPort:     portId,
        waypoints:  from.waypoints || [],
    });
    _justFinished = true;
    render();
}

// ─────────────────────────────────────────────────────
// TOOLBAR BUTTONS
// ─────────────────────────────────────────────────────
function deleteSelected() {
    if (state.selectedType === 'node') {
        pushHistory();
        state.nodes = state.nodes.filter(n => n.id !== state.selectedId);
        state.edges = state.edges.filter(e => e.fromNodeId !== state.selectedId && e.toNodeId !== state.selectedId);
        state.selectedId = null; state.selectedType = null; render();
    } else if (state.selectedType === 'edge') {
        pushHistory();
        state.edges = state.edges.filter(e => e.id !== state.selectedId);
        state.selectedId = null; state.selectedType = null; render();
    }
}

function setupButtons() {
    document.getElementById('btn-undo').addEventListener('click', undo);
    document.getElementById('btn-redo').addEventListener('click', redo);

    // Project Actions
    document.getElementById('btn-new').addEventListener('click', newProject);
    document.getElementById('btn-local-save').addEventListener('click', exportLocalFile);
    document.getElementById('btn-local-open').addEventListener('click', () => {
        document.getElementById('input-local-open').click();
    });
    document.getElementById('input-local-open').addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
            importLocalFile(e.target.files[0]);
            e.target.value = '';
        }
    });

    document.getElementById('btn-rotate').addEventListener('click', () => {
        if (state.selectedType !== 'node') return;
        const node = state.nodes.find(n => n.id === state.selectedId);
        if (!node) return;
        pushHistory();
        node.rotation = (node.rotation + 90) % 360;
        render();
    });

    document.getElementById('btn-flip').addEventListener('click', () => {
        if (state.selectedType !== 'node') return;
        const node = state.nodes.find(n => n.id === state.selectedId);
        if (!node) return;
        pushHistory();
        node.mirrored = !node.mirrored;
        render();
    });

    document.getElementById('btn-toggle-switch').addEventListener('click', () => {
        if (state.selectedType !== 'node') return;
        const node = state.nodes.find(n => n.id === state.selectedId);
        if (!node || node.type !== 'switch') return;
        pushHistory();
        node.isOpen = (node.isOpen === false) ? true : false;
        render();
    });

    document.querySelectorAll('.color-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            if (state.selectedType !== 'node') return;
            const node = state.nodes.find(n => n.id === state.selectedId);
            if (!node) return;
            pushHistory();
            node.color = swatch.dataset.color;
            render();
        });
    });

    document.getElementById('btn-delete').addEventListener('click', deleteSelected);

    document.getElementById('btn-clear').addEventListener('click', () => {
        if (!confirm('¿Limpiar todo el circuito?')) return;
        pushHistory();
        state.nodes = []; state.edges = [];
        state.selectedId = null; state.selectedType = null;
        state.counter = 0; render();
    });

    document.getElementById('btn-copy').addEventListener('click', () => {
        navigator.clipboard.writeText(latexEditor.value).catch(() => {
            latexEditor.select(); document.execCommand('copy');
        });
        const btn = document.getElementById('btn-copy');
        const o   = btn.innerHTML;
        btn.innerHTML = '<i data-lucide="check"></i>'; lucide.createIcons();
        setTimeout(() => { btn.innerHTML = o; lucide.createIcons(); }, 1800);
    });

    document.getElementById('btn-export').addEventListener('click', () => {
        const a = Object.assign(document.createElement('a'), {
            href:     URL.createObjectURL(new Blob([latexEditor.value], { type: 'text/plain' })),
            download: 'circuit.tex',
        });
        a.click();
    });

    // Zoom buttons
    document.getElementById('btn-zoom-in').addEventListener('click', () => {
        const r = svgEl.getBoundingClientRect();
        zoomAt(r.width / 2, r.height / 2, 1.3);
        if (state.selectedType === 'node') updateToolbar();
    });
    document.getElementById('btn-zoom-out').addEventListener('click', () => {
        const r = svgEl.getBoundingClientRect();
        zoomAt(r.width / 2, r.height / 2, 1 / 1.3);
        if (state.selectedType === 'node') updateToolbar();
    });
    document.getElementById('btn-zoom-reset').addEventListener('click', () => {
        resetViewport();
        if (state.selectedType === 'node') updateToolbar();
    });

    window.addEventListener('resize', () => {
        if (state.selectedType === 'node') updateToolbar();
    });

    // Firebase Auth & Database
    document.getElementById('btn-login').addEventListener('click', handleLogin);
    document.getElementById('btn-logout').addEventListener('click', handleLogout);
    document.getElementById('btn-cloud-save').addEventListener('click', saveToCloud);
    document.getElementById('btn-dashboard').addEventListener('click', listCloudProjects);

    // Modal close
    document.getElementById('btn-modal-close').addEventListener('click', () => {
        document.getElementById('modal-overlay').classList.add('hidden');
    });
    document.getElementById('modal-overlay').addEventListener('click', (e) => {
        if (e.target.id === 'modal-overlay') e.target.classList.add('hidden');
    });
}

// ─────────────────────────────────────────────────────
// RESIZABLE PANELS
// ─────────────────────────────────────────────────────
function setupResizers() {
    let active = null;

    [resizerLeft, resizerRight].forEach((el, i) => {
        el.addEventListener('mousedown', e => {
            active = i === 0 ? 'left' : 'right';
            document.body.style.cursor     = 'col-resize';
            document.body.style.userSelect = 'none';
            e.preventDefault();
        });
    });

    document.addEventListener('mousemove', e => {
        if (!active) return;
        if (active === 'left') {
            const w = Math.max(130, Math.min(e.clientX - sidebarLeft.getBoundingClientRect().left, window.innerWidth * 0.38));
            sidebarLeft.style.width = w + 'px';
        } else {
            const r = sidebarRight.getBoundingClientRect();
            const w = Math.max(150, Math.min(r.right - e.clientX, window.innerWidth * 0.45));
            sidebarRight.style.width = w + 'px';
        }
    });

    document.addEventListener('mouseup', () => {
        if (active) { active = null; document.body.style.cursor = ''; document.body.style.userSelect = ''; }
    });
}

// ─────────────────────────────────────────────────────
// LATEX GENERATION
// ─────────────────────────────────────────────────────
function generateLatex() {
    if (document.activeElement === latexEditor) return;

    // 1. Standalone Node-style elements (Grounds, NPN, PNP, Op-amps, etc)
    const standaloneNodes = state.nodes.filter(n => COMP[n.type].latexType === 'node' || !COMP[n.type].bipoleType);

    // 2. Collect Bipole Segments
    const bipoleSegments = [];
    for (const node of state.nodes) {
        const def = COMP[node.type];
        if (def.bipoleType) {
            const pA = getPortXY(node, 'a');
            const pB = getPortXY(node, 'b');
            // Format label: check if it's already complex or needs math mode
            let cleanLabel = node.label || node.id;
            // Basic heuristic: if it has digits, wrap in math mode if not already
            if (/\d+/.test(cleanLabel) && !cleanLabel.includes('$')) {
                cleanLabel = cleanLabel.replace(/([a-zA-Z]+)(\d+)/, '$1_{$2}');
                cleanLabel = `$${cleanLabel}$`;
            }
            bipoleSegments.push({
                x1: pA.x, y1: pA.y,
                x2: pB.x, y2: pB.y,
                type: def.bipoleType,
                l: cleanLabel,
                labelStyle: def.labelStyle || 'inline',  // 'l' for sources, 'inline' for R/L/C
                mirrored: !!node.mirrored,
                reversed: false,
                isOpen: node.isOpen !== false,
                color: node.color || 'black'
            });
        }
    }

    // 3. Collect Wire Segments
    const wireSegments = [];
    for (const edge of state.edges) {
        const nA = state.nodes.find(n => n.id === edge.fromNodeId);
        const nB = state.nodes.find(n => n.id === edge.toNodeId);
        if (!nA || !nB) continue;
        const pts = [getPortXY(nA, edge.fromPort), ...(edge.waypoints || []), getPortXY(nB, edge.toPort)];
        for (let i = 0; i < pts.length - 1; i++) {
            // Only add if not zero length
            if (Math.abs(pts[i].x - pts[i+1].x) > 0.1 || Math.abs(pts[i].y - pts[i+1].y) > 0.1) {
                wireSegments.push({
                    x1: pts[i].x, y1: pts[i].y,
                    x2: pts[i+1].x, y2: pts[i+1].y,
                    type: 'short',
                    reversed: false
                });
            }
        }
    }

    // 4. Chaining Engine
    const allSegments = [...bipoleSegments, ...wireSegments];
    const chains = [];

    while (allSegments.length > 0) {
        let seg = allSegments.shift();
        let chain = [seg];
        let changed = true;

        while (changed) {
            changed = false;
            const head = chain[0];
            const tail = chain[chain.length - 1];

            // Connect to TAIL?
            const nextIdx = allSegments.findIndex(s => 
                (Math.abs(s.x1 - tail.x2) < 0.1 && Math.abs(s.y1 - tail.y2) < 0.1) ||
                (Math.abs(s.x2 - tail.x2) < 0.1 && Math.abs(s.y2 - tail.y2) < 0.1)
            );
            if (nextIdx !== -1) {
                let next = allSegments.splice(nextIdx, 1)[0];
                if (Math.abs(next.x2 - tail.x2) < 0.1 && Math.abs(next.y2 - tail.y2) < 0.1) {
                    [next.x1, next.y1, next.x2, next.y2] = [next.x2, next.y2, next.x1, next.y1];
                    next.reversed = !next.reversed;
                }
                chain.push(next);
                changed = true;
                continue; 
            }

            // Connect to HEAD?
            const prevIdx = allSegments.findIndex(s => 
                (Math.abs(s.x1 - head.x1) < 0.1 && Math.abs(s.y1 - head.y1) < 0.1) ||
                (Math.abs(s.x2 - head.x1) < 0.1 && Math.abs(s.y2 - head.y1) < 0.1)
            );
            if (prevIdx !== -1) {
                let prev = allSegments.splice(prevIdx, 1)[0];
                if (Math.abs(prev.x1 - head.x1) < 0.1 && Math.abs(prev.y1 - head.y1) < 0.1) {
                    [prev.x1, prev.y1, prev.x2, prev.y2] = [prev.x2, prev.y2, prev.x1, prev.y1];
                    prev.reversed = !prev.reversed;
                }
                chain.unshift(prev);
                changed = true;
            }
        }
        chains.push(chain);
    }

    // 5. Output Formation
    let code = '\\begin{circuitikz}[american, scale=1, transform shape]\n';
    
    // Standalone Nodes
    for (const node of standaloneNodes) {
        const cx = +(node.x / GRID).toFixed(2);
        const cy = +(-node.y / GRID).toFixed(2);
        const def = COMP[node.type];
        let shape = def.latexShape;
        if (node.mirrored && node.type === 'opamp') shape += `, noinv input up`;
        if (node.rotation) shape += `, rotate=${node.rotation}`;
        if (node.color && node.color !== 'black') shape += `, color=${node.color}`;
        code += `  \\node[${shape}] (${node.id}) at (${cx}, ${cy}) {};\n`;
    }
    if (standaloneNodes.length && chains.length) code += '\n';

    // Chains
    for (const chain of chains) {
        const start = chain[0];
        let chainStr = `  \\draw (${+(start.x1 / GRID).toFixed(2)}, ${+(-start.y1 / GRID).toFixed(2)})`;
        
        for (const seg of chain) {
            const tx = +(seg.x2 / GRID).toFixed(2);
            const ty = +(-seg.y2 / GRID).toFixed(2);
            if (seg.type === 'short') {
                chainStr += ` -- (${tx}, ${ty})`;
            } else {
                let actualType = seg.type;
                if (actualType === 'switch' && seg.isOpen === false) {
                    actualType = 'closing switch';
                }

                const shouldInvert = seg.mirrored !== seg.reversed; // XOR

                if (seg.labelStyle === 'l') {
                    // Sources use l= parameter: to[vsource, l=$V_s$]
                    const opt = [actualType];
                    if (shouldInvert) opt.push('invert');
                    if (seg.color && seg.color !== 'black') opt.push(`color=${seg.color}`);
                    opt.push(`l=${seg.l}`);
                    chainStr += ` to[${opt.join(', ')}] (${tx}, ${ty})`;
                } else {
                    // Passive components use inline label: to[R=$R_1$]
                    const opt = [`${actualType}=${seg.l}`];
                    if (shouldInvert) opt.push('invert');
                    if (seg.color && seg.color !== 'black') opt.push(`color=${seg.color}`);
                    chainStr += ` to[${opt.join(', ')}] (${tx}, ${ty})`;
                }
            }
        }
        code += chainStr + ';\n';
    }

    code += '\\end{circuitikz}';
    latexEditor.value = code;
}

nodeLabelInput.addEventListener('input', () => {
    if (state.selectedType === 'node' && state.selectedId) {
        const node = state.nodes.find(n => n.id === state.selectedId);
        if (node) {
            node.label = nodeLabelInput.value;
            render();
            autoSave();
        }
    }
});


// ─────────────────────────────────────────────────────
// LATEX PARSING
// ─────────────────────────────────────────────────────
let _parseTimer = null;
latexEditor.addEventListener('input', () => {
    clearTimeout(_parseTimer);
    _parseTimer = setTimeout(parseLatex, 600);
});

function parseLatex() {
    const txt = latexEditor.value;
    const nodes = [];
    const rx = /\\node\[([^\]]+)\]\s+\(([^)]+)\)\s+at\s+\(([^,]+),\s*([^)]+)\)/g;
    let m, maxC = state.counter;

    while ((m = rx.exec(txt)) !== null) {
        const attrs = m[1], id = m[2].trim();
        const sx = parseFloat(m[3]), sy = parseFloat(m[4]);
        if (isNaN(sx) || isNaN(sy)) continue;

        let type = 'R';
        if      (attrs.includes('ground'))           type = 'ground';
        else if (attrs.includes('resistor'))         type = 'R';
        else if (attrs.includes('capacitor'))        type = 'C';
        else if (attrs.includes('inductor'))         type = 'L';
        else if (attrs.includes('vsourceAM'))        type = 'V';
        else if (attrs.includes('vsource'))          type = 'sV';
        else if (attrs.includes('cvsourceAMshape'))  type = 'cvsource';
        else if (attrs.includes('cisource'))         type = 'cisource';
        else if (attrs.includes('npn'))              type = 'npn';
        else if (attrs.includes('pnp'))              type = 'pnp';
        else if (attrs.includes('op amp'))           type = 'opamp';
        else if (attrs.includes('transformer'))      type = 'transformer';
        else if (attrs.includes('switch'))           type = 'switch';
        else if (attrs.includes('ledsymbol'))        type = 'led';
        else if (attrs.includes('zenerdiode'))       type = 'zener';
        else if (attrs.includes('schottky'))         type = 'schottky';
        else if (attrs.includes('diode'))            type = 'diode';

        let isOpen = true;
        if (attrs.includes('closing switch')) isOpen = false;

        let color = 'black';
        const cm = attrs.match(/color=([^,\]\s]+)/);
        if (cm) {
            color = cm[1];
        } else {
            // Check for direct color names if they are not in color= format
            ['red', 'blue', 'green', 'orange', 'purple'].forEach(c => {
                if (attrs.includes(c)) color = c;
            });
        }

        let rot = 0;
        const rm = attrs.match(/rotate=(-?\d+)/);
        if (rm) rot = parseInt(rm[1]);

        let isMirrored = false;
        if (attrs.includes('noinv input up') || attrs.includes('invert')) {
            isMirrored = true;
        }

        nodes.push({ id, type, x: sx * GRID, y: -sy * GRID, rotation: rot, mirrored: isMirrored, isOpen, color });
        const nm = id.match(/\d+/);
        if (nm && parseInt(nm[0]) > maxC) maxC = parseInt(nm[0]);
    }

    if (nodes.length) {
        state.nodes = nodes; state.edges = [];
        state.counter = maxC; state.selectedId = null; state.selectedType = null;
        renderEdges(); renderNodes(); updateToolbar();
    }
}

// ─────────────────────────────────────────────────────
// INIT
// ─────────────────────────────────────────────────────
function init() {
    lucide.createIcons();
    
    // Attempt to load Firebase services
    try {
        initFirebase();
    } catch(e) {
        console.error("Fallo inicial en Firebase:", e);
    }
    
    // Load previous project if exists
    loadFromLocalStorage();

    // Ensure layout and UI are ready
    requestAnimationFrame(() => {
        initViewport();
        setupSidebarDrag();
        setupButtons();
        setupResizers();
        updateUndoUI();
        render(); 
    });
}

init();
