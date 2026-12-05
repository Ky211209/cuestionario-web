import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, signOut, browserLocalPersistence, setPersistence } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, getDocs, addDoc, getCountFromServer, serverTimestamp, query, orderBy, limit, onSnapshot, where, deleteField } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { Facial } from "./facial.js";
import { registrarResultado, elegirConFalladas, depurarAvance } from "./falladas.js";

function getDeviceId() {
    let id = localStorage.getItem('device_id');
    if (!id) { id = 'dev_' + Math.random().toString(36).substr(2,12) + '_' + Date.now(); localStorage.setItem('device_id', id); }
    return id;
}

const firebaseConfig = {
    apiKey: "AIzaSyAMQpnPJSdicgo5gungVOE0M7OHwkz4P9Y",
    authDomain: "autenticacion-8faac.firebaseapp.com",
    projectId: "autenticacion-8faac",
    storageBucket: "autenticacion-8faac.firebasestorage.app",
    appId: "1:939518706600:web:d28c3ec7de21da8379939d"
};

const app = initializeApp(firebaseConfig);
// App Check (reCAPTCHA v3, gratuito): hace que Firestore solo acepte peticiones que vengan de esta página.
// Pegue aquí la clave PÚBLICA de reCAPTCHA v3 una vez registrada en Firebase → App Check. Vacía = desactivado.
const APPCHECK_SITE_KEY = '';
if (APPCHECK_SITE_KEY) {
    try {
        const ac = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-app-check.js");
        ac.initializeAppCheck(app, { provider: new ac.ReCaptchaV3Provider(APPCHECK_SITE_KEY), isTokenAutoRefreshEnabled: true });
    } catch (e) { console.warn('App Check no se pudo iniciar:', e); }
}
const auth = getAuth(app);

// Usar localStorage en vez de cookies → funciona en móvil sin bloqueo cross-domain
setPersistence(auth, browserLocalPersistence).catch(e => console.warn("setPersistence error:", e));
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// ================================================================
// DETECCIÓN DE DISPOSITIVO MÓVIL
// ================================================================
const esMobil = /Android|iPhone|iPad|iPod|Opera Mini|IEMobile|WPDesktop/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent)); // iPad iPadOS

// ================================================================
// MÓDULO DE SEGURIDAD
// ================================================================
let currentUserEmail = "";
let currentUserName = "";
let watermarkElement = null;
let contentHidden = false;

// --- 1. MARCA DE AGUA ---
function crearMarcaDeAgua(email) {
    watermarkElement = email;
}

function insertarMarcaEnPregunta(email) {
    const existente = document.getElementById('security-watermark');
    if (existente) existente.remove();

    const wm = document.createElement('div');
    wm.id = 'security-watermark';
    wm.innerText = `© ${email}`;
    wm.style.cssText = `
        font-size: 0.70rem;
        color: rgba(100, 100, 100, 0.5);
        font-family: 'Courier New', monospace;
        user-select: none;
        pointer-events: none;
        text-align: right;
        margin-bottom: 6px;
        letter-spacing: 0.03em;
    `;
    const quizScreen = document.getElementById('quiz-screen');
    const questionText = document.getElementById('question-text');
    quizScreen.insertBefore(wm, questionText);
}

// --- 2. LOG DE AUDITORÍA ---
async function registrarAcceso(tipo, detalle = {}) {
    if (!currentUserEmail) return;
    try {
        await addDoc(collection(db, "auditoria_accesos"), {
            usuario: currentUserEmail,
            nombre: currentUserName,
            tipo,
            timestamp: serverTimestamp(),
            fecha_legible: new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }),
            dispositivo: esMobil ? 'móvil' : 'escritorio',
            ...detalle
        });
    } catch (e) {
        console.warn("Log de auditoría falló:", e);
    }
}

// --- 3. OVERLAY DE SEGURIDAD ---
let overlayOcultar = null;
let screenShareStream = null;
let screenShareBloqueado = false;

function crearOverlay() {
    if (overlayOcultar) return;
    overlayOcultar = document.createElement('div');
    overlayOcultar.id = 'security-overlay';
    overlayOcultar.style.cssText = `
        display: none;
        position: fixed;
        top: 0; left: 0;
        width: 100%; height: 100%;
        background: #000;
        z-index: 99999;
        justify-content: center;
        align-items: center;
        flex-direction: column;
        text-align: center;
    `;
    document.body.appendChild(overlayOcultar);
}

function mostrarOverlayBloqueador(motivo, esCompartirPantalla = false) {
    if (!overlayOcultar) return;
    const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
    if (!quizVisible) return;

    contentHidden = true;
    const icono = esCompartirPantalla ? '🔴' : '🛡️';
    const titulo = esCompartirPantalla ? 'COMPARTIR PANTALLA BLOQUEADO' : 'CONTENIDO PROTEGIDO';
    const mensaje = esCompartirPantalla
        ? 'Has intentado compartir esta pantalla.<br>Las preguntas están ocultas hasta que<br><strong>cierres la transmisión.</strong>'
        : 'Vuelve a esta pestaña para continuar.';
    const colorTitulo = esCompartirPantalla ? '#ff4444' : '#ffffff';

    overlayOcultar.innerHTML = `
        <div style="max-width: 480px; padding: 40px;">
            <div style="font-size: 4rem; margin-bottom: 20px;">${icono}</div>
            <p style="color: ${colorTitulo}; font-size: 1.8rem; font-weight: 900; letter-spacing: 0.05em; margin-bottom: 16px;">
                ${titulo}
            </p>
            <p style="color: #aaa; font-size: 1rem; line-height: 1.7; margin-bottom: 28px;">
                ${mensaje}
            </p>
            <div style="background: rgba(255,255,255,0.07); border: 1px solid rgba(255,255,255,0.15); border-radius: 12px; padding: 16px 24px; display: inline-block;">
                <p style="color: #fff; font-size: 0.75rem; letter-spacing: 0.1em; text-transform: uppercase; margin-bottom: 6px; opacity: 0.6;">
                    Sesión identificada como
                </p>
                <p style="color: #facc15; font-size: 1.1rem; font-weight: 700; margin: 0;">
                    ${currentUserName}
                </p>
                <p style="color: #aaa; font-size: 0.85rem; margin: 4px 0 0 0;">
                    ${currentUserEmail}
                </p>
            </div>
            ${esCompartirPantalla ? '' : `<p style="color: #555; font-size: 0.8rem; margin-top: 28px;">Este evento ha sido registrado</p>`}
        </div>
    `;
    overlayOcultar.style.display = 'flex';
    registrarAcceso(esCompartirPantalla ? 'intento_compartir_pantalla' : 'perder_foco', { motivo });
}

function ocultarOverlay() {
    if (!overlayOcultar) return;
    if (screenShareBloqueado) return;
    contentHidden = false;
    overlayOcultar.style.display = 'none';
}

// ── DETECCIÓN DE SCREEN SHARE (SOLO DESKTOP — en móvil no existe getDisplayMedia) ─
// FIX CRÍTICO #2: Verificar que getDisplayMedia exista antes de interceptarlo
if (navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
    const _originalGetDisplayMedia = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getDisplayMedia = async function(constraints) {
        const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
        if (!quizVisible) return _originalGetDisplayMedia(constraints);

        try {
            screenShareStream = await _originalGetDisplayMedia(constraints);
            screenShareBloqueado = true;
            mostrarOverlayBloqueador('screen_share_detectado', true);

            screenShareStream.getVideoTracks().forEach(track => {
                track.addEventListener('ended', () => {
                    screenShareBloqueado = false;
                    screenShareStream = null;
                    contentHidden = false;
                    overlayOcultar.style.display = 'none';
                    registrarAcceso('pantalla_compartida_detenida');
                    Swal.fire({
                        icon: 'success', title: 'Transmisión cerrada',
                        text: 'Puedes continuar con el simulador.',
                        timer: 3000, showConfirmButton: false, toast: true, position: 'top-end'
                    });
                });
            });
            return screenShareStream;
        } catch (err) {
            throw err;
        }
    };
}

// ── EVENTOS DE FOCO / PESTAÑA ─────────────────────────────────────────────────
// Aviso al regresar: la persona debe saber que salir de la pantalla durante la actividad quedó registrado
let salioDePantalla = false, ultimoAvisoRegreso = 0;
function avisarRegreso() {
    if (!salioDePantalla) return;
    salioDePantalla = false;
    if (Date.now() - ultimoAvisoRegreso < 4000) return;
    ultimoAvisoRegreso = Date.now();
    Swal.fire({ toast: true, position: 'top-end', icon: 'warning', title: 'Salió de la pantalla',
        text: 'Quedó registrado. Evite cambiar de ventana o de aplicación durante la actividad.', timer: 5000, showConfirmButton: false });
}
document.addEventListener('visibilitychange', () => {
    if (!extensionYaVerificada) return;
    const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
    if (!quizVisible) return;
    if (document.hidden) {
        salioDePantalla = true;
        mostrarOverlayBloqueador('cambio_pestaña', false);
    } else {
        ocultarOverlay();
        avisarRegreso();
    }
});

// FIX CRÍTICO #3: En móvil, el blur se dispara al abrir teclado virtual → NO usar en móvil
if (!esMobil) {
    window.addEventListener('blur', () => {
        if (!extensionYaVerificada) return;
        const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
        if (quizVisible) { salioDePantalla = true; mostrarOverlayBloqueador('ventana_minimizada', false); }
    });
    window.addEventListener('focus', () => { ocultarOverlay(); avisarRegreso(); });
}

// --- 4. PROTECCIÓN: CLIC DERECHO Y TECLADO ---
document.addEventListener('contextmenu', (e) => {
    const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
    if (quizVisible) {
        e.preventDefault();
        Swal.fire({
            icon: 'warning', title: 'Acción Restringida',
            text: 'El clic derecho está deshabilitado durante el simulador.',
            timer: 2000, showConfirmButton: false
        });
    }
});

document.addEventListener('keydown', (e) => {
    const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
    if (!quizVisible) return;
    if (e.key === 'F12' ||
        (e.ctrlKey && e.shiftKey && ['I','J','C'].includes(e.key)) ||
        (e.ctrlKey && e.key === 'u')) {
        e.preventDefault();
        registrarAcceso('intento_inspeccionar', { tecla: e.key });
    }
    if (e.key === 'PrintScreen') {
        registrarAcceso('intento_captura_pantalla');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText('').catch(() => {});
        }
    }
});

// ================================================================
// INTEGRACIÓN OPCIONAL CON EXTENSIÓN QUIZELI STUDY HELPER
// (ya NO es requisito obligatorio para usar el simulador; si el
// usuario la tiene instalada, se siguen enviando notificaciones,
// pero su ausencia no bloquea el acceso)
// ================================================================
const EXTENSION_ID = 'dipmmfekidehflkmgdlcmlgadnehljfn';

let bloqueadoPorMeet = false;
let extensionYaVerificada = true;

function notificarExamenIniciado() {
    try { if (typeof chrome !== 'undefined' && chrome.runtime) chrome.runtime.sendMessage(EXTENSION_ID, { tipo: 'EXAMEN_INICIADO' }); } catch(e) {}
}
function notificarExamenTerminado() {
    try { if (typeof chrome !== 'undefined' && chrome.runtime) chrome.runtime.sendMessage(EXTENSION_ID, { tipo: 'EXAMEN_TERMINADO' }); } catch(e) {}
}

window.addEventListener('unemi_meet_detectado', (e) => {
    if (bloqueadoPorMeet) return;
    bloqueadoPorMeet = true;
    const plataforma = e.detail?.plataforma || '';
    // Usar el campo nombre si viene del nuevo content.js, sino calcularlo
    const nombre = e.detail?.nombre || (plataforma.includes('meet.google') ? 'Google Meet' : plataforma.includes('zoom') ? 'Zoom' : plataforma.includes('teams') ? 'Microsoft Teams' : plataforma.includes('discord') ? 'Discord' : 'videoconferencia');
    registrarAcceso('meet_detectado', { plataforma: nombre });
    if (!overlayOcultar) return;
    const quizVisible = !document.getElementById('quiz-screen').classList.contains('hidden');
    if (!quizVisible) return;
    contentHidden = true;
    overlayOcultar.innerHTML = `<div style="max-width:480px;padding:40px;text-align:center;">
        <div style="font-size:4rem;margin-bottom:20px;">🔴</div>
        <p style="color:#ff4444;font-size:1.8rem;font-weight:900;margin-bottom:16px;">${nombre.toUpperCase()} DETECTADO</p>
        <p style="color:#aaa;font-size:1rem;line-height:1.7;margin-bottom:28px;">Se detectó <strong>${nombre}</strong>. Las preguntas están ocultas hasta que cierres la aplicación.</p>
        <div style="background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.15);border-radius:12px;padding:16px 24px;display:inline-block;">
            <p style="color:#facc15;font-size:1.1rem;font-weight:700;margin:0;">${currentUserName}</p>
            <p style="color:#aaa;font-size:0.85rem;margin:4px 0 0;">${currentUserEmail}</p>
        </div>
        <p style="color:#555;font-size:0.8rem;margin-top:28px;">Este evento ha sido registrado</p>
    </div>`;
    overlayOcultar.style.display = 'flex';
});

window.addEventListener('unemi_meet_cerrado', () => {
    if (!bloqueadoPorMeet) return;
    bloqueadoPorMeet = false; screenShareBloqueado = false; contentHidden = false;
    if (overlayOcultar) overlayOcultar.style.display = 'none';
    registrarAcceso('meet_cerrado');
    Swal.fire({ icon:'success', title:'✅ Aplicación cerrada', text:'Puedes continuar.', timer:3000, showConfirmButton:false, toast:true, position:'top-end' });
});

// ================================================================
// CONFIGURACIÓN
// ================================================================
const ADMIN_EMAIL = "kholguinb2@unemi.edu.ec";   // administradora principal
let esAdminActual = false;   // principal, o con rol "admin" en usuarios_seguros
const USUARIOS_PERMITIDOS = [
    "kholguinb2@unemi.edu.ec",
    "iastudillol@unemi.edu.ec",
    "naguilarb@unemi.edu.ec"
];

let currentMateria = "", currentMode = "", questions = [], currentIndex = 0;
let selectedAnswers = [];
let enPantallaResultados = false;   // true mientras se muestran los resultados detallados
let timerInterval = null;
let tiempoLimiteSegundos = 0;
let tiempoRestante = 0;

// ================================================================
// SOPORTE PARA PREGUNTAS DE SELECCIÓN MÚLTIPLE
// Compatibilidad: "respuesta" puede ser un número (opción única, formato
// clásico) o un arreglo de números (selección múltiple, 2+ correctas).
// ================================================================
let seleccionTemporalMultiple = []; // selección en progreso (modo estudio, antes de confirmar)

function obtenerRespuestasCorrectas(question) {
    const r = question.respuesta;
    return Array.isArray(r) ? r.slice().sort((a, b) => a - b) : [r];
}

// Detecta si el texto de una opción es en realidad la ruta/URL de una imagen
// (para preguntas donde cada opción es una gráfica en vez de texto).
// ---- Preguntas con desplegables (un ejercicio por línea, cada uno con su selector) ----
// Formato: { tipo:'desplegables', opciones_lista:['0','1','25'], ejercicios:[{texto, respuesta:<índice>}] }
// La respuesta del usuario es un arreglo con el índice elegido por ejercicio (o null si lo dejó sin elegir).
function esPreguntaDesplegables(q) {
    return !!q && q.tipo === 'desplegables' && Array.isArray(q.ejercicios) && q.ejercicios.length > 0;
}
// ---- Preguntas de respuesta escrita (el estudiante teclea la respuesta) ----
// Formato: { tipo:'texto', respuestas_aceptadas:['14'] }
function esPreguntaTexto(q) {
    return !!q && q.tipo === 'texto' && Array.isArray(q.respuestas_aceptadas) && q.respuestas_aceptadas.length > 0;
}
// Normaliza para comparar: sin tildes, mayúsculas, espacios recortados y coma decimal = punto.
function normalizarRespuestaEscrita(t) {
    let x = String(t === null || t === undefined ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .trim().replace(/\s+/g, ' ').toUpperCase();
    if (/^-?\d+[.,]\d+$/.test(x)) x = x.replace(',', '.');
    return x;
}
function listaDesplegable(q) { return q.opciones_lista || q.opciones || []; }
function respuestaVacia(q, r) {
    if (r === null || r === undefined) return true;
    if (esPreguntaTexto(q)) return String(r).trim() === '';
    if (esPreguntaDesplegables(q)) return !Array.isArray(r) || r.every(v => v === null || v === undefined);
    return Array.isArray(r) && r.length === 0;
}
function textoRespuestaDesplegables(q, arr) {
    const lista = listaDesplegable(q);
    return q.ejercicios.map((e, i) => {
        const v = Array.isArray(arr) ? arr[i] : null;
        return `${escHtml(e.texto)} → ${v === null || v === undefined ? '<em>sin elegir</em>' : escHtml(String(lista[v]))}`;
    }).join('<br>');
}
function textoCorrectasDesplegables(q) {
    const lista = listaDesplegable(q);
    return q.ejercicios.map(e => `${escHtml(e.texto)} → ${escHtml(String(lista[e.respuesta]))}`).join('<br>');
}

function esOpcionImagen(texto) {
    return typeof texto === 'string' && /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(texto.trim());
}

function esPreguntaMultiple(question) {
    return obtenerRespuestasCorrectas(question).length > 1;
}

// ================================================================
// EXAMEN POR BLOQUES (materias con estructura, ej. Formulación)
// En modo Examen se sortean N preguntas al azar de cada bloque (según la etiqueta "origen" de la
// pregunta) y se presentan en el orden de los bloques. Las demás materias no se ven afectadas.
// La estructura se puede cambiar desde el Panel Administrativo (Materias → "Estructura del examen").
// ================================================================
const BLOQUES_EXAMEN_DEFECTO = {
    'formulacion-trabajo-titulacion': [
        { nombre: 'Computación Forense', alias: [], cantidad: 8 },
        { nombre: 'Seguridad Informática', alias: ['Seguridad de la Información'], cantidad: 8 },
        { nombre: 'Auditoría de TI', alias: ['Auditoría de Tecnologías de la Información', 'Auditoría TI'], cantidad: 7 },
        { nombre: 'Desarrollo de App Web', alias: ['Desarrollo de Aplicaciones Web', 'Desarrollo de Apps Web'], cantidad: 7 }
    ]
};
let bloquesExamenActivos = null;   // estructura de la materia en curso (null = materia normal)
let navAgrupado = false;           // true si el orden de las preguntas va agrupado por bloque
let marcadas = new Set();          // preguntas marcadas para revisar
let maxVisitado = 0;               // índice más alto visitado (el navegador solo muestra hasta ahí)
let sinGuardarAvance = false;      // estudio filtrado por materia: no toca el avance guardado

function normalizarClaveBloque(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Texto de configuración: una línea por bloque → "Nombre | alias | alias = cantidad"
function parsearBloquesTexto(texto) {
    const bloques = [];
    String(texto || '').split(/\r?\n/).forEach(linea => {
        const m = linea.match(/^\s*(.+?)\s*=\s*(\d+)\s*$/);
        if (!m) return;
        const nombres = m[1].split('|').map(x => x.trim()).filter(Boolean);
        const cantidad = parseInt(m[2], 10);
        if (nombres.length && cantidad >= 0) bloques.push({ nombre: nombres[0], alias: nombres.slice(1), cantidad });
    });
    return bloques;
}

// Solo cuentan los bloques que entran al examen (cantidad mayor que 0)
function obtenerBloquesMateria(materia) {
    const b = leerBloquesMateria(materia);
    return b ? b.filter(x => x.cantidad > 0) : null;
}

// En una materia con bloques solo se muestran las preguntas de esos bloques; las demás siguen en el banco
function soloDelExamen(preguntas, bloques) {
    if (!bloques || !bloques.length) return preguntas;
    const lista = preguntas.filter(q => indiceBloque(q, bloques) >= 0);
    return lista.length ? lista : preguntas;   // banco sin etiquetas: no se oculta nada
}

function leerBloquesMateria(materia) {
    if (!materia) return null;
    if (typeof materia.examen_bloques === 'string' && materia.examen_bloques.trim()) {
        const b = parsearBloquesTexto(materia.examen_bloques);
        if (b.length) return b;
    }
    if (BLOQUES_EXAMEN_DEFECTO[materia.id]) return BLOQUES_EXAMEN_DEFECTO[materia.id];
    // Si la materia se creó con otro ID, se reconoce por su nombre
    const n = normalizarClaveBloque(materia.nombre);
    if (n.includes('formulacion') && n.includes('evaluacion') && n.includes('titulacion')) return BLOQUES_EXAMEN_DEFECTO['formulacion-trabajo-titulacion'];
    return null;
}

// Devuelve el índice del bloque al que pertenece la pregunta (según su "origen"), o -1
function indiceBloque(pregunta, bloques) {
    const o = normalizarClaveBloque(pregunta.origen);
    if (!o) return -1;
    const claves = bloques.map(b => [b.nombre, ...(b.alias || [])].map(normalizarClaveBloque).filter(Boolean));
    let i = claves.findIndex(c => c.includes(o));                                   // coincidencia exacta
    if (i < 0) i = claves.findIndex(c => c.some(x => x.length >= 5 && (o.includes(x) || x.includes(o))));  // parcial
    return i;
}

function barajar(lista) {
    const a = lista.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

// Reparte las preguntas en sus bloques; las que no coinciden con ninguno quedan en "otras"
function agruparPorBloques(preguntas, bloques) {
    const porBloque = bloques.map(() => []);
    const otras = [];
    preguntas.forEach(q => {
        const i = indiceBloque(q, bloques);
        if (i >= 0) { q._bloque = bloques[i].nombre; porBloque[i].push(q); }
        else { q._bloque = 'Otras materias'; otras.push(q); }
    });
    return { porBloque, otras };
}

function armarExamenPorBloques(preguntas, bloques, items = {}) {
    const { porBloque } = agruparPorBloques(preguntas, bloques);
    const resultado = [], faltantes = [];
    bloques.forEach((b, i) => {
        const elegidas = elegirConFalladas(porBloque[i], b.cantidad, items);
        if (elegidas.length < b.cantidad) faltantes.push({ nombre: b.nombre, hay: elegidas.length, necesita: b.cantidad });
        resultado.push(...elegidas);
    });
    return { preguntas: resultado, faltantes };
}

// ================================================================
// PREGUNTAS FALLADAS: se guardan en progreso_estudio/{correo}_{materia}__falladas
// ================================================================
let falladas = {};                 // lista de la materia en curso (ver falladas.js)
let contadasIntento = new Set();   // en estudio, cada pregunta cuenta una sola vez por sesión
let falladasSesion = 0;            // fallos de la sesión de estudio en curso
const refFalladas = (materia) => doc(db, 'progreso_estudio', `${currentUserEmail}_${materia}__falladas`);

async function leerFalladas(materia) {
    try {
        const d = await getDoc(refFalladas(materia));
        return d.exists() ? { ...(d.data().items || {}) } : {};
    } catch (e) { console.warn('No se pudieron leer las preguntas falladas:', e); return {}; }
}

// Guarda solo lo que cambió (merge): una lectura fallida nunca borra la lista
function guardarFalladas(materia, cambios) {
    if (!currentUserEmail || !Object.keys(cambios).length) return;
    const items = Object.fromEntries(Object.entries(cambios).map(([id, v]) => [id, v === null ? deleteField() : v]));
    setDoc(refFalladas(materia), { materia, usuario: currentUserEmail, items, actualizado: serverTimestamp() }, { merge: true })
        .catch(e => console.warn('No se pudieron guardar las preguntas falladas:', e));
}

function anotarEstudio(question, respuesta) {
    if (currentMode !== 'study' || contadasIntento.has(question.id)) return;
    contadasIntento.add(question.id);
    const correcta = evaluarRespuesta(question, respuesta).esCorrectaExacta;
    if (!correcta) falladasSesion++;
    const r = registrarResultado(falladas, question, correcta);
    if (r !== undefined) guardarFalladas(currentMateria, { [question.id]: r });
}

// Al terminar un examen: falladas y sin responder entran a la lista; los aciertos descuentan
function anotarExamen() {
    const cambios = {};
    questions.forEach((q, i) => {
        const resp = selectedAnswers[i];
        const correcta = !respuestaVacia(q, resp) && evaluarRespuesta(q, resp).esCorrectaExacta;
        const r = registrarResultado(falladas, q, correcta);
        if (r !== undefined) cambios[q.id] = r;
    });
    guardarFalladas(currentMateria, cambios);
}

// Falladas que hay en la selección actual (toda la materia o un bloque)
function contarFalladas(items, bloques, sel) {
    return Object.values(items).filter(v => {
        if (!bloques) return true;
        const i = indiceBloque({ origen: v.o }, bloques);
        return sel === '' ? i >= 0 : i === Number(sel);
    }).length;
}

let falladasPanel = { materia: '', items: {} };
function pintarOpcionFalladas() {
    const op = document.querySelector('#cantidad-select option[value="falladas"]');
    if (!op) return;
    const sel = bloquesPanel ? document.getElementById('materia-estudio-select').value : '';
    op.textContent = `Mis falladas (${contarFalladas(falladasPanel.items, bloquesPanel, sel)})`;
}
async function cargarFalladasPanel(materia) {
    falladasPanel = { materia, items: {} };
    pintarOpcionFalladas();
    const items = await leerFalladas(materia);
    if (falladasPanel.materia !== materia) return;   // ya se abrió otra materia
    falladasPanel.items = items;
    pintarOpcionFalladas();
}

// Evalúa una respuesta del usuario (número o arreglo) contra la(s) correcta(s).
// Para selección múltiple aplica crédito parcial: (aciertos - errores) / total de correctas, mínimo 0.
function evaluarRespuesta(question, respuestaUsuario) {
    if (esPreguntaTexto(question)) {
        const estricto = question.sensible_mayusculas === true;   // la respuesta debe respetar mayúsculas/minúsculas
        const norm = (t) => estricto ? String(t === null || t === undefined ? '' : t).trim().replace(/\s+/g, ' ') : normalizarRespuestaEscrita(t);
        const u = norm(respuestaUsuario);
        const ok = u !== '' && question.respuestas_aceptadas.some(a => norm(a) === u);
        return { esCorrectaExacta: ok, puntaje: ok ? 1 : 0 };
    }
    if (esPreguntaDesplegables(question)) {
        const n = question.ejercicios.length;
        const aciertos = Array.isArray(respuestaUsuario)
            ? question.ejercicios.filter((e, i) => respuestaUsuario[i] === e.respuesta).length : 0;
        return { esCorrectaExacta: aciertos === n, puntaje: aciertos / n };
    }
    const correctas = obtenerRespuestasCorrectas(question);
    if (Array.isArray(respuestaUsuario)) {
        const usuarioOrdenado = respuestaUsuario.slice().sort((a, b) => a - b);
        const esCorrectaExacta = usuarioOrdenado.length === correctas.length &&
            usuarioOrdenado.every((v, i) => v === correctas[i]);
        const aciertos = respuestaUsuario.filter(i => correctas.includes(i)).length;
        const errores = respuestaUsuario.filter(i => !correctas.includes(i)).length;
        const puntaje = Math.max(0, (aciertos - errores) / correctas.length);
        return { esCorrectaExacta, puntaje };
    } else {
        const esCorrectaExacta = correctas.includes(respuestaUsuario);
        return { esCorrectaExacta, puntaje: esCorrectaExacta ? 1 : 0 };
    }
}

// Convierte una respuesta (número, arreglo o null) en texto de letras legible (ej. "A, C")
function formatearRespuestaLegible(resp) {
    if (resp === null || resp === undefined) return 'Sin responder';
    if (Array.isArray(resp)) {
        if (resp.length === 0) return 'Sin responder';
        return resp.slice().sort((a, b) => a - b).map(i => String.fromCharCode(65 + i)).join(', ');
    }
    return String.fromCharCode(65 + resp);
}


// ================================================================
// MODO MANTENIMIENTO (el administrador lo activa desde el panel; documento config_app/mantenimiento)
// ================================================================
let mantUnsub = null, mantData = null, mantTimer = null, mantCorreo = '', mantEsAdmin = false, mantClave = '', mantExentoDoc = false;
function iniciarMantenimiento(correo, esAdmin) {
    detenerMantenimiento();
    mantCorreo = correo; mantEsAdmin = esAdmin; mantExentoDoc = false;
    // Acceso durante el mantenimiento: cada persona consulta solo su propia ficha (la lista ya no es pública)
    if (!esAdmin) getDoc(doc(db, 'config_mantenimiento_exentos', correo)).then(sn => { mantExentoDoc = sn.exists(); renderMantenimiento(); }).catch(() => {});
    if (window.QZMant) window.QZMant.sincronizarReloj().then(renderMantenimiento);
    try {
        mantUnsub = onSnapshot(doc(db, 'config_app', 'mantenimiento'),
            (snap) => { mantData = snap.exists() ? snap.data() : null; renderMantenimiento(); },
            (e) => console.warn('Mantenimiento: no se pudo leer la configuración:', e.message));
    } catch (e) { console.warn('Mantenimiento:', e); }
    mantTimer = setInterval(renderMantenimiento, 1000);
    const salir = document.getElementById('pm-salir');
    if (salir) salir.onclick = () => signOut(auth).then(() => location.reload());
}
function detenerMantenimiento() {
    if (mantUnsub) { mantUnsub(); mantUnsub = null; }
    if (mantTimer) { clearInterval(mantTimer); mantTimer = null; }
    mantData = null; mantClave = ''; mantExentoDoc = false;
    document.body.classList.remove('mant-bloqueo');
    ['pantalla-mantenimiento', 'mant-aviso'].forEach(id => { const el = document.getElementById(id); if (el) el.classList.add('hidden'); });
}
function renderMantenimiento() {
    const M = window.QZMant; if (!M) return;
    const pant = document.getElementById('pantalla-mantenimiento'), aviso = document.getElementById('mant-aviso');
    if (!pant || !aviso) return;
    const vigente = M.vigente(mantData);
    const exento = mantEsAdmin || mantExentoDoc || M.exento(mantData, mantCorreo);   // la lista antigua dentro del documento sigue valiendo hasta que se vuelva a guardar
    const bloquear = vigente && !exento;

    aviso.classList.toggle('hidden', !(vigente && exento));
    if (vigente && exento) aviso.textContent = mantEsAdmin ? 'Mantenimiento activo: los estudiantes no pueden entrar.' : 'Mantenimiento activo: usted tiene acceso permitido.';

    pant.classList.toggle('hidden', !bloquear);
    document.body.classList.toggle('mant-bloqueo', bloquear);
    if (!bloquear) return;

    const clave = mantData.animacion || 'engranajes';
    if (clave !== mantClave) { document.getElementById('pm-animacion').innerHTML = M.art(clave); mantClave = clave; }
    document.getElementById('pm-mensaje').textContent = (mantData.mensaje || '').trim() || 'Estamos aplicando una mejora al simulador. Vuelva a intentarlo en unos minutos.';
    const wrap = document.getElementById('pm-crono-wrap');
    const conFin = typeof mantData.finEnMs === 'number';
    wrap.classList.toggle('hidden', !conFin);
    if (conFin) {
        document.getElementById('pm-crono').textContent = M.cuenta(mantData.finEnMs - M.ahora());
        document.getElementById('pm-crono-hora').textContent = 'a las ' + M.horaEcuador(mantData.finEnMs) + ' (hora de Ecuador)';
    }
}


// ================================================================
// VERIFICACIÓN FACIAL (facial.js)
// Puerta tras el inicio de sesión + comprobación al iniciar examen/estudio/juego + vigilancia continua.
// Si el administrador no la activa (Admin → Verificación facial), todo funciona como antes.
// ================================================================
Facial.inicializar({
    db, fs: { doc, getDoc, setDoc, addDoc, collection, query, where, getDocs, limit, serverTimestamp },
    usuario: () => ({ email: currentUserEmail, nombre: currentUserName }),
    get esAdmin() { return currentUserEmail === ADMIN_EMAIL; },
    esMobil, deviceId: getDeviceId,
    auditar: (tipo, detalle) => registrarAcceso(tipo, detalle),
    cerrarSesion: () => { registrarAcceso('cierre_sesion').finally(() => signOut(auth).then(() => location.reload())); },
    alCerrarSesion: (info) => cerrarSesionPorVerificacion(info)
});

// Cierre de TODA la sesión por una irregularidad de identidad: se detiene el examen, el intento queda
// anulado en el Historial (modo examen) y se cierra la sesión de Google. El progreso del modo estudio ya está guardado.
async function cerrarSesionPorVerificacion({ motivo, ctx, incidente }) {
    stopTimer();
    try { if (hayQuizActivo()) notificarExamenTerminado(); } catch (e) { /* sin extensión */ }
    if (ctx && ctx.modo === 'examen' && !intentoRegistrado && currentUserEmail) {
        intentoRegistrado = true;
        try {
            const mat = materiasMenu.find(m => m.id === currentMateria);
            await addDoc(collection(db, COLECCION_HISTORIAL), {
                email: currentUserEmail, nombre: currentUserName || currentUserEmail,
                materiaId: currentMateria, materia: mat ? mat.nombre : currentMateria, modo: 'examen',
                correctas: 0, total: questions.length, porcentaje: 0, aprobado: false,
                anulado: true, motivoAnulacion: 'verificacion_facial:' + motivo, incidente: incidente || '',
                duracionSeg: duracionExamenSegundos(), fechaMs: Date.now(), fecha: serverTimestamp()
            });
        } catch (e) { console.warn('No se pudo anular el intento en el historial:', e); }
    }
    try { await signOut(auth); } catch (e) { /* ya cerrada */ }
}

// 1. MANEJO DE SESIÓN
onAuthStateChanged(auth, async (user) => {
    const adminLinkContainer = document.getElementById('admin-link-container');

    if (user) {
        const userEmail = user.email.toLowerCase();
        console.log('Usuario autenticado:', userEmail);

        const tieneAcceso = USUARIOS_PERMITIDOS.includes(userEmail);

        if (!tieneAcceso) {
            try {
                const userDoc = await getDoc(doc(db, "usuarios_seguros", userEmail));
                if (!userDoc.exists()) {
                    await Swal.fire({
                        icon: 'error', title: 'Acceso Denegado',
                        text: 'No tienes autorización para usar este simulador. Contacta al administrador.',
                        confirmButtonText: 'Entendido'
                    });
                    signOut(auth);
                    return;
                }
            } catch (error) {
                console.error('Error verificando usuario:', error);
            }
        }

        // ── CONTROL DE DISPOSITIVOS ─────────────────────────────
        let userData = null;
        const esAdminUser = userEmail === ADMIN_EMAIL;

        if (!esAdminUser) {
            try {
                const userDoc = await getDoc(doc(db, "usuarios_seguros", userEmail));
                if (userDoc.exists()) userData = userDoc.data();
            } catch(e) { console.warn('Error leyendo userData:', e); }

            if (userData) {
                const maxDisp = userData.max_dispositivos || 2;
                const dispositivosActivos = userData.dispositivos || {};
                const deviceId = getDeviceId();

                if (!dispositivosActivos[deviceId]) {
                    const cantActual = Object.keys(dispositivosActivos).length;
                    if (cantActual >= maxDisp) {
                        await Swal.fire({
                            icon: 'error', title: 'Límite de dispositivos alcanzado',
                            html: `Tu cuenta permite <strong>${maxDisp}</strong> dispositivo(s).<br>Ya tienes <strong>${cantActual}</strong> registrado(s).<br><br>Contacta al administrador para resetear tus dispositivos.`,
                            confirmButtonColor: '#ea4335', confirmButtonText: 'Entendido'
                        });
                        signOut(auth); return;
                    }
                    const nuevosDisp = { ...dispositivosActivos };
                    nuevosDisp[deviceId] = {
                        registrado: new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }),
                        userAgent: navigator.userAgent.substring(0, 100)
                    };
                    try { await updateDoc(doc(db, "usuarios_seguros", userEmail), { dispositivos: nuevosDisp }); }
                    catch(e) { console.warn('No se pudo registrar dispositivo:', e); }
                }
            }
        }

        const maxDispFinal = userData?.max_dispositivos || 2;
        // Panel y funciones de administración: principal o rol "admin". El control de dispositivos y la
        // verificación facial se le siguen aplicando a quien es administrador solo por rol.
        esAdminActual = esAdminUser || userData?.rol === 'admin';
        currentUserEmail = userEmail;
        currentUserName = user.displayName || userEmail;
        iniciarMantenimiento(userEmail, esAdminActual);
        crearMarcaDeAgua(userEmail);
        crearOverlay();
        registrarAcceso('inicio_sesion');

        // Verificación facial (si está activada): hasta que la persona pase, no se muestra nada del simulador
        try { await Facial.puerta(); }
        catch (e) { console.error('Verificación facial:', e); registrarAcceso('verificacion_facial_error', { detalle: String((e && e.message) || e).slice(0, 120) }); }

        ocultarPantallaCarga();
        document.getElementById('auth-screen').classList.add('hidden');
        document.getElementById('setup-screen').classList.remove('hidden');
        document.body.classList.remove('auth-mode');
        document.getElementById('user-display').classList.remove('hidden');
        configurarPestanasSuperiores(esAdminActual);
        document.getElementById('user-info').innerText = inicialesNombreApellido(currentUserName || userEmail);
        { const n=document.getElementById('um-nombre'), c=document.getElementById('um-email'), ad=document.getElementById('um-admin');
          if (n) n.textContent = currentUserName; if (c) c.textContent = userEmail;
          if (ad) ad.classList.toggle('hidden', !esAdminActual); }

        const welcomeName = document.getElementById('user-welcome-name');
        const welcomeSub = document.getElementById('user-welcome-sub');
        if (welcomeName) {
            const primer = (currentUserName || '').split(' ')[0].split('@')[0];
            welcomeName.textContent = 'Hola, ' + primer.charAt(0).toUpperCase() + primer.slice(1).toLowerCase();
        }
        if (welcomeSub) welcomeSub.textContent = `${userEmail} · ${maxDispFinal} dispositivo${maxDispFinal !== 1 ? 's' : ''}`;
        actualizarAvatarUsuario(user.photoURL, currentUserName || userEmail);


        cargarMaterias().finally(() => reanudarSiCorresponde());
    } else {
        Facial.olvidarEntrada();   // al cerrar sesión se olvida la verificación de entrada
        detenerMantenimiento();
        ocultarPantallaCarga();
        document.getElementById('auth-screen').classList.remove('hidden');
        document.getElementById('setup-screen').classList.add('hidden');
        document.body.classList.add('auth-mode');
        document.getElementById('user-display').classList.add('hidden');
        ocultarPestanasSuperiores();
        if (adminLinkContainer) {
            adminLinkContainer.classList.add('hidden');
            adminLinkContainer.style.display = 'none';
        }
    }
});

// 2. CARGAR MATERIAS
// La lista embebida (CONFIG_MATERIAS) trae la malla curricular (semestre y código) y se
// mantiene como respaldo para evitar errores 404 en GitHub Pages. Las materias creadas desde el Panel Administrativo
// se guardan en Firestore (colección "config_materias") y se suman a esta lista
// automáticamente; no hace falta editar este archivo para agregar materias nuevas.
const CONFIG_MATERIAS = {
  "materias": [
  { "id": "gestion-de-base-de-datos", "nombre": "Gestión de Base de Datos", "codigo": "", "semestre": 5, "icono": "fa-database", "activa": true },
  { "id": "diseno-de-investigacion", "nombre": "Diseño de Investigación", "codigo": "TI06-01", "semestre": 6, "icono": "fa-magnifying-glass", "activa": true },
  { "id": "mineria-de-datos", "nombre": "Minería de Datos", "codigo": "TI06-02", "semestre": 6, "icono": "fa-gem", "activa": true },
  { "id": "tecnologias-de-conmutacion-y-enrutamiento", "nombre": "Tecnologías de Conmutación y Enrutamiento", "codigo": "TI06-03", "semestre": 6, "icono": "fa-network-wired", "activa": true },
  { "id": "desarrollo-de-aplicaciones-web", "nombre": "Desarrollo de Aplicaciones Web", "codigo": "TI06-04", "semestre": 6, "icono": "fa-laptop-code", "activa": true },
  { "id": "ingenieria-de-software-ii", "nombre": "Ingeniería de Software II", "codigo": "TI06-05", "semestre": 6, "icono": "fa-code-branch", "activa": true },
  { "id": "liderazgo", "nombre": "Liderazgo", "codigo": "TI06-06", "semestre": 6, "icono": "fa-users", "activa": true },
  { "id": "gestion-de-proyectos-informaticos", "nombre": "Gestión de Proyectos Informáticos", "codigo": "TI07-01", "semestre": 7, "icono": "fa-diagram-project", "activa": true },
  { "id": "inteligencia-de-negocios", "nombre": "Inteligencia de Negocios", "codigo": "TI07-02", "semestre": 7, "icono": "fa-chart-line", "activa": true },
  { "id": "escalabilidad-y-redes", "nombre": "Escalabilidad y Redes", "codigo": "TI07-03", "semestre": 7, "icono": "fa-sitemap", "activa": true },
  { "id": "seguridad-informatica", "nombre": "Seguridad Informática", "codigo": "TI07-04", "semestre": 7, "icono": "fa-shield-halved", "activa": true },
  { "id": "administracion-y-organizacion-empresarial", "nombre": "Administración y Organización Empresarial", "codigo": "TI07-05", "semestre": 7, "icono": "fa-building", "activa": true },
  { "id": "practicas-servicio-comunitario", "nombre": "Prácticas de Servicio Comunitario", "codigo": "", "semestre": 7, "icono": "fa-hand-holding-heart", "activa": true },
  { "id": "comp-forense", "nombre": "Computación Forense", "codigo": "TI08-01", "semestre": 8, "icono": "fa-microscope", "activa": true },
  { "id": "ia", "nombre": "Inteligencia Artificial", "codigo": "TI08-02", "semestre": 8, "icono": "fa-robot", "activa": true },
  { "id": "emprendimiento", "nombre": "Emprendimiento e Innovación", "codigo": "TI08-03", "semestre": 8, "icono": "fa-lightbulb", "activa": true },
  { "id": "auditoria-ti", "nombre": "Auditoría de TI", "codigo": "TI08-04", "semestre": 8, "icono": "fa-clipboard-check", "activa": true },
  { "id": "deontologia", "nombre": "Deontología", "codigo": "TI08-05", "semestre": 8, "icono": "fa-scale-balanced", "activa": true },
  { "id": "practicas-1", "nombre": "Prácticas Laborales I", "codigo": "PPP", "semestre": 8, "icono": "fa-briefcase", "activa": true },
  { "id": "sgsi", "nombre": "Sistema de Gestión de la Seguridad de la Información", "codigo": "TI09-01", "semestre": 9, "icono": "fa-lock", "activa": true },
  { "id": "sistemas-distribuidos", "nombre": "Sistemas Distribuidos", "codigo": "TI09-02", "semestre": 9, "icono": "fa-share-nodes", "activa": true },
  { "id": "computacion-movil", "nombre": "Computación Móvil", "codigo": "TI09-03", "semestre": 9, "icono": "fa-mobile-screen", "activa": true },
  { "id": "gestion-de-sistemas-de-calidad", "nombre": "Gestión de Sistemas de Calidad", "codigo": "TI09-04", "semestre": 9, "icono": "fa-award", "activa": true },
  { "id": "formulacion-trabajo-titulacion", "nombre": "Formulación y Evaluación del Trabajo de Titulación", "codigo": "TI09-05", "semestre": 9, "icono": "fa-graduation-cap", "activa": true },
  { "id": "practicas-2", "nombre": "Prácticas Laborales II", "codigo": "PPP", "semestre": 9, "icono": "fa-user-tie", "activa": true }
  ]
};

// Combina la lista de respaldo con las materias guardadas en Firestore.
// Un documento de Firestore con el mismo ID sobrescribe (nombre, activa, etc.) al de respaldo.
async function obtenerMateriasConfiguradas() {
    const lista = CONFIG_MATERIAS.materias.map(m => ({ ...m }));
    const nuevas = [];
    try {
        const snap = await getDocs(collection(db, "config_materias"));
        snap.forEach(d => {
            const datos = d.data();
            const idx = lista.findIndex(m => m.id === d.id);
            if (idx >= 0) lista[idx] = { ...lista[idx], ...datos, id: d.id };
            else if (datos.nombre) nuevas.push({ ...datos, id: d.id });
        });
    } catch (e) {
        console.warn('No se pudo leer config_materias; se usa la lista de respaldo.', e);
    }
    nuevas.sort((a, b) => (a.creada || 0) - (b.creada || 0));
    return [...lista, ...nuevas].filter(m => m.eliminada !== true);   // las eliminadas desde el panel no se muestran
}

// ================================================================
// MENÚ DE MATERIAS EN TARJETAS (agrupadas por semestre)
// ================================================================
const NOMBRES_SEMESTRE = { 1: 'Primer', 2: 'Segundo', 3: 'Tercer', 4: 'Cuarto', 5: 'Quinto', 6: 'Sexto', 7: 'Séptimo', 8: 'Octavo', 9: 'Noveno', 10: 'Décimo' };
const CLAVE_CONTEOS = 'qz_conteos_v2';
let materiasMenu = [];                 // materias que este usuario puede ver
const datosTarjeta = {};               // id -> { total, avance, portada }
const filtroMenu = { semestre: 'todos', texto: '', soloConPreguntas: false };
let cargaDatosId = 0;

function escHtml(t) {
    return String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function normalizarTexto(t) {
    return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}
function claseSemestre(s) { return [5, 6, 7, 8, 9].includes(Number(s)) ? `sem-${Number(s)}` : 'sem-0'; }
function tituloSemestre(s) { return s ? `${NOMBRES_SEMESTRE[s] || s + '.º'} semestre` : 'Otras materias'; }
// El azul por defecto del panel no cuenta como color elegido: se usa el color del semestre
function colorPersonalizado(m) {
    return /^#[0-9a-fA-F]{6}$/.test(m.color || '') && m.color.toLowerCase() !== '#1a73e8' ? m.color : null;
}

function ordenarMaterias(lista) {
    const clave = (m) => [m.semestre ? Number(m.semestre) : 99, m.codigo ? 0 : 1, m.codigo || '', m.nombre || ''];
    return lista.slice().sort((a, b) => {
        const x = clave(a), y = clave(b);
        for (let i = 0; i < 4; i++) { if (x[i] < y[i]) return -1; if (x[i] > y[i]) return 1; }
        return 0;
    });
}

function htmlTarjeta(m) {
    const custom = colorPersonalizado(m);
    return `<article class="mcard ${claseSemestre(m.semestre)}" data-id="${escHtml(m.id)}" role="button" tabindex="0"${custom ? ` style="--hue:${custom}"` : ''}>
        <div class="mcard-cover">
            <i class="fas ${escHtml(m.icono || 'fa-book')} mcard-icono"></i>
            ${m.semestre ? `<span class="pill pill-sem">${escHtml(m.semestre)}.º</span>` : ''}
        </div>
        <div class="mcard-body">
            <h4>${escHtml(m.nombre)}</h4>
            <p class="mcard-meta"></p>
        </div>
        <div class="mcard-foot">
            <div class="prog-label"></div>
            <div class="prog-bar"><i></i></div>
        </div>
    </article>`;
}

// Actualiza los datos variables de una tarjeta (preguntas, avance, portada, estado)
function pintarTarjeta(card) {
    const m = materiasMenu.find(x => x.id === card.dataset.id);
    if (!m) return;
    const d = datosTarjeta[m.id] || {};
    const sinPreguntas = d.total === 0;
    card.classList.toggle('es-proximamente', sinPreguntas);
    card.setAttribute('aria-disabled', sinPreguntas ? 'true' : 'false');
    card.setAttribute('aria-label', `${m.nombre}${sinPreguntas ? ' (próximamente)' : ''}`);

    const meta = [];
    if (m.codigo) meta.push(escHtml(m.codigo));
    if (typeof d.total === 'number' && d.total > 0) meta.push(`${d.total} pregunta${d.total !== 1 ? 's' : ''}`);
    card.querySelector('.mcard-meta').innerHTML = meta.join(' · ') || '&nbsp;';

    const cover = card.querySelector('.mcard-cover');
    let estado = cover.querySelector('.pill-estado');
    if (sinPreguntas) {
        if (!estado) { estado = document.createElement('span'); estado.className = 'pill pill-estado'; cover.appendChild(estado); }
        estado.textContent = 'Próximamente';
    } else if (estado) { estado.remove(); }

    let img = cover.querySelector('img');
    if (d.portada) {
        if (!img) { img = document.createElement('img'); img.alt = ''; cover.insertBefore(img, cover.firstChild); }
        if (img.getAttribute('src') !== d.portada) img.src = d.portada;
        cover.classList.add('con-imagen');
    } else {
        if (img) img.remove();
        cover.classList.remove('con-imagen');
    }

    const label = card.querySelector('.prog-label');
    const barra = card.querySelector('.prog-bar i');
    if (sinPreguntas) { label.textContent = 'Sin preguntas todavía'; barra.style.width = '0%'; }
    else if (typeof d.avance === 'number') { label.textContent = `${d.avance}% completado`; barra.style.width = `${d.avance}%`; }
    else if (d.total === undefined) { label.textContent = 'Cargando…'; barra.style.width = '0%'; }
    else { label.textContent = '0% completado'; barra.style.width = '0%'; }
}

function actualizarEncabezadosSeccion() {
    document.querySelectorAll('#menu-secciones .sem-section').forEach(sec => {
        const ids = [...sec.querySelectorAll('.mcard')].map(c => c.dataset.id);
        const conPreguntas = ids.filter(id => (datosTarjeta[id] || {}).total > 0).length;
        const conocidos = ids.every(id => typeof (datosTarjeta[id] || {}).total === 'number');
        sec.querySelector('.sem-head span').textContent =
            `${ids.length} materia${ids.length !== 1 ? 's' : ''}` + (conocidos ? ` · ${conPreguntas} con preguntas` : '');
    });
}

function aplicarFiltrosMenu() {
    const q = normalizarTexto(filtroMenu.texto).trim();
    let visibles = 0;
    document.querySelectorAll('#menu-secciones .sem-section').forEach(sec => {
        let visiblesSeccion = 0;
        sec.querySelectorAll('.mcard').forEach(card => {
            const m = materiasMenu.find(x => x.id === card.dataset.id);
            const d = datosTarjeta[m.id] || {};
            let ok = true;
            if (filtroMenu.semestre !== 'todos' && String(m.semestre || 0) !== String(filtroMenu.semestre)) ok = false;
            if (ok && q && !normalizarTexto(`${m.nombre} ${m.codigo || ''}`).includes(q)) ok = false;
            if (ok && filtroMenu.soloConPreguntas && d.total === 0) ok = false;
            card.classList.toggle('hidden', !ok);
            if (ok) visiblesSeccion++;
        });
        sec.classList.toggle('hidden', visiblesSeccion === 0);
        visibles += visiblesSeccion;
    });
    document.querySelectorAll('#menu-chips .chip').forEach(c => c.classList.toggle('active', c.dataset.sem === String(filtroMenu.semestre)));
    const vacio = document.getElementById('menu-vacio');
    if (materiasMenu.length === 0) {
        vacio.textContent = 'No tiene materias asignadas. Contacte al administrador.';
        vacio.classList.remove('hidden');
    } else if (visibles === 0) {
        vacio.textContent = 'No hay materias que coincidan con la búsqueda.';
        vacio.classList.remove('hidden');
    } else {
        vacio.classList.add('hidden');
    }
}

function actualizarTarjetas() {
    document.querySelectorAll('#menu-secciones .mcard').forEach(pintarTarjeta);
    actualizarEncabezadosSeccion();
    aplicarFiltrosMenu();
}

function renderMenuMaterias() {
    const cont = document.getElementById('menu-secciones');
    const chips = document.getElementById('menu-chips');
    const grupos = new Map();
    materiasMenu.forEach(m => {
        const k = m.semestre ? Number(m.semestre) : 0;
        if (!grupos.has(k)) grupos.set(k, []);
        grupos.get(k).push(m);
    });
    const claves = [...grupos.keys()].sort((a, b) => (a || 99) - (b || 99));
    cont.innerHTML = claves.map(k => `<section class="sem-section ${claseSemestre(k)}" data-sem="${k}">
            <div class="sem-head"><h3>${tituloSemestre(k)}</h3><span></span></div>
            <div class="cards-grid">${grupos.get(k).map(htmlTarjeta).join('')}</div>
        </section>`).join('');
    chips.innerHTML = '<button type="button" class="chip" data-sem="todos">Todos</button>' +
        claves.map(k => `<button type="button" class="chip" data-sem="${k}">${k ? k + '.º' : 'Otras'}</button>`).join('');
    if (filtroMenu.semestre !== 'todos' && !claves.map(String).includes(String(filtroMenu.semestre))) filtroMenu.semestre = 'todos';
    actualizarTarjetas();
}

// ── Datos de las tarjetas: preguntas, avance y portadas ──
function leerConteosCache() {
    try {
        const c = JSON.parse(sessionStorage.getItem(CLAVE_CONTEOS) || 'null');
        if (c && Date.now() - c.ts < 10 * 60 * 1000) return c.datos || {};
    } catch (e) { /* sin caché */ }
    return {};
}

// Muestra al instante las portadas ya guardadas en este dispositivo
function aplicarPortadasCache() {
    materiasMenu.forEach(m => {
        datosTarjeta[m.id] = datosTarjeta[m.id] || {};
        if (!m.portada_v) { datosTarjeta[m.id].portada = null; return; }
        try {
            const c = JSON.parse(localStorage.getItem(`qz_portada_${m.id}`) || 'null');
            if (c && c.v === m.portada_v && c.d) datosTarjeta[m.id].portada = c.d;
        } catch (e) { /* sin caché */ }
    });
}

async function cargarPortadas(miCarga) {
    await Promise.all(materiasMenu.filter(m => m.portada_v && !datosTarjeta[m.id].portada).map(async (m) => {
        try {
            const p = await getDoc(doc(db, 'config_materias', m.id, 'recursos', 'portada'));
            if (p.exists() && p.data().dataUrl) {
                datosTarjeta[m.id].portada = p.data().dataUrl;
                try { localStorage.setItem(`qz_portada_${m.id}`, JSON.stringify({ v: m.portada_v, d: p.data().dataUrl })); } catch (e) { /* sin espacio */ }
            }
        } catch (e) { console.warn('No se pudo leer la portada de', m.id, e); }
    }));
    if (miCarga === cargaDatosId) actualizarTarjetas();
}

async function cargarAvances(ids, miCarga) {
    await Promise.all(ids.filter(id => datosTarjeta[id].total > 0).map(async (id) => {
        try {
            const p = await getDoc(doc(db, 'progreso_estudio', `${currentUserEmail}_${id}`));
            const indice = p.exists() ? (p.data().indice || 0) : 0;
            datosTarjeta[id].avance = Math.max(0, Math.min(100, Math.round((indice / datosTarjeta[id].total) * 100)));
        } catch (e) { /* sin avance */ }
    }));
    if (miCarga === cargaDatosId) actualizarTarjetas();
}

async function cargarDatosTarjetas() {
    const miCarga = ++cargaDatosId;
    const ids = materiasMenu.map(m => m.id);
    const conteos = leerConteosCache();
    aplicarPortadasCache();
    ids.forEach(id => { datosTarjeta[id] = datosTarjeta[id] || {}; if (typeof conteos[id] === 'number') datosTarjeta[id].total = conteos[id]; });
    actualizarTarjetas();

    const faltan = ids.filter(id => typeof conteos[id] !== 'number');
    await Promise.all(faltan.map(async (id) => {
        try {
            const ref = collection(db, `bancos_preguntas/${id}/preguntas`);
            const bloques = obtenerBloquesMateria(materiasMenu.find(m => m.id === id));
            if (bloques) conteos[id] = soloDelExamen((await getDocs(ref)).docs.map(d => d.data()), bloques).length;
            else conteos[id] = (await getCountFromServer(ref)).data().count;
        } catch (e) { conteos[id] = null; }
    }));
    if (miCarga !== cargaDatosId) return;
    if (faltan.length) {
        try {
            const numericos = Object.fromEntries(Object.entries(conteos).filter(([, v]) => typeof v === 'number'));
            sessionStorage.setItem(CLAVE_CONTEOS, JSON.stringify({ ts: Date.now(), datos: numericos }));
        } catch (e) { /* sin caché */ }
    }
    ids.forEach(id => { datosTarjeta[id].total = typeof conteos[id] === 'number' ? conteos[id] : null; });
    actualizarTarjetas();
    await Promise.all([cargarAvances(ids, miCarga), cargarPortadas(miCarga)]);
}

// ── Panel de inicio (Examen / Estudio) ──
function panelMateriaAbierto() {
    return !document.getElementById('launch-panel').classList.contains('hidden');
}

let bloquesPanel = null;   // estructura de la materia mostrada en el panel de inicio

function establecerModoPanel(modo) {
    const modeSelect = document.getElementById('mode-select');
    modeSelect.value = modo;
    if (modeSelect.onchange) modeSelect.onchange();
    document.querySelectorAll('#launch-panel .mode-card').forEach(b => b.classList.toggle('active', b.dataset.mode === modo));
    document.getElementById('btn-start').textContent = modo === 'study' ? 'Iniciar estudio' : 'Iniciar examen';
    actualizarPanelBloques(modo);
}

// Muestra u oculta lo propio de las materias con bloques (estructura en Examen, selector de materia en Estudio)
function actualizarPanelBloques(modo) {
    const textoExamen = document.querySelector('#launch-panel .mode-card[data-mode="exam"] span');
    const contEstructura = document.getElementById('bloques-container');
    const contMateria = document.getElementById('materia-estudio-container');
    if (!bloquesPanel) {
        if (textoExamen) textoExamen.textContent = '20 preguntas al azar con tiempo límite';
        contEstructura.style.display = 'none';
        contMateria.style.display = 'none';
        return;
    }
    const total = bloquesPanel.reduce((t, b) => t + b.cantidad, 0);
    if (textoExamen) textoExamen.textContent = `${total} preguntas por materias, en el orden del examen`;
    document.getElementById('bloques-lista').innerHTML = bloquesPanel.filter(b => b.cantidad > 0).map((b, i) =>
        `<li><span>${i + 1}. ${escHtml(b.nombre)}</span><b>${b.cantidad} pregunta${b.cantidad !== 1 ? 's' : ''}</b></li>`).join('');
    contEstructura.style.display = modo === 'study' ? 'none' : 'block';
    contMateria.style.display = modo === 'study' ? 'block' : 'none';
}

function abrirPanelMateria(id) {
    const m = materiasMenu.find(x => x.id === id);
    if (!m) return;
    const d = datosTarjeta[id] || {};
    document.getElementById('subject-select').value = id;
    bloquesPanel = obtenerBloquesMateria(m);
    document.getElementById('tiempo-select').value = bloquesPanel ? '60' : '20';
    document.getElementById('cantidad-select').value = '20';
    document.getElementById('materia-estudio-select').innerHTML = bloquesPanel
        ? '<option value="">Todas las materias</option>' + bloquesPanel.map((b, i) => `<option value="${i}">${escHtml(b.nombre)}</option>`).join('')
        : '';
    establecerModoPanel('exam');
    cargarFalladasPanel(id);

    const tarjeta = document.getElementById('launch-card');
    tarjeta.className = `launch-card ${claseSemestre(m.semestre)}`;
    const custom = colorPersonalizado(m);
    if (custom) tarjeta.style.setProperty('--hue', custom); else tarjeta.style.removeProperty('--hue');
    const cover = document.getElementById('launch-cover');
    const img = document.getElementById('launch-img');
    if (d.portada) { img.src = d.portada; img.classList.remove('hidden'); cover.classList.add('con-imagen'); }
    else { img.removeAttribute('src'); img.classList.add('hidden'); cover.classList.remove('con-imagen'); }
    document.getElementById('launch-icon').className = `fas ${m.icono || 'fa-book'} launch-icon`;
    document.getElementById('launch-title').textContent = m.nombre;
    document.getElementById('launch-meta').textContent =
        [m.codigo, m.semestre ? tituloSemestre(m.semestre) : ''].filter(Boolean).join(' · ') +
        (typeof d.total === 'number' && d.total > 0 ? ` · ${d.total} preguntas` : '');

    document.getElementById('launch-panel').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.getElementById('btn-start').focus();
}

function cerrarPanelMateria() {
    document.getElementById('launch-panel').classList.add('hidden');
    document.body.style.overflow = '';
    document.getElementById('subject-select').value = '';
}

function accionTarjeta(card) {
    if (card.classList.contains('es-proximamente')) {
        Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Próximamente',
                    text: 'Esta materia aún no tiene preguntas cargadas.', timer: 2500, showConfirmButton: false });
        return;
    }
    abrirPanelMateria(card.dataset.id);
}

// Conexión de eventos del menú (una sola vez)
(function conectarMenu() {
    const modeSelect = document.getElementById('mode-select');
    modeSelect.onchange = () => {
        const opcionSinLimite = document.getElementById('opcion-sin-limite');
        const cantidadContainer = document.getElementById('cantidad-container');
        const tiempoSelect = document.getElementById('tiempo-select');
        if (modeSelect.value === 'study') {
            opcionSinLimite.style.display = '';
            cantidadContainer.style.display = 'block';
        } else {
            opcionSinLimite.style.display = 'none';
            cantidadContainer.style.display = 'none';
            if (tiempoSelect.value === '0') tiempoSelect.value = '20';
        }
    };

    document.getElementById('materia-estudio-select').addEventListener('change', pintarOpcionFalladas);

    const secciones = document.getElementById('menu-secciones');
    secciones.addEventListener('click', (e) => { const card = e.target.closest('.mcard'); if (card) accionTarjeta(card); });
    secciones.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('mcard')) {
            e.preventDefault();
            accionTarjeta(e.target);
        }
    });
    document.getElementById('menu-chips').addEventListener('click', (e) => {
        const b = e.target.closest('.chip');
        if (!b) return;
        filtroMenu.semestre = b.dataset.sem;
        aplicarFiltrosMenu();
    });
    document.getElementById('menu-buscar').addEventListener('input', (e) => { filtroMenu.texto = e.target.value; aplicarFiltrosMenu(); });
    document.getElementById('menu-solo-preguntas').addEventListener('change', (e) => { filtroMenu.soloConPreguntas = e.target.checked; aplicarFiltrosMenu(); });

    document.querySelectorAll('#launch-panel .mode-card').forEach(b => b.addEventListener('click', () => establecerModoPanel(b.dataset.mode)));
    document.getElementById('launch-close').addEventListener('click', cerrarPanelMateria);
    document.getElementById('launch-panel').addEventListener('click', (e) => { if (e.target.id === 'launch-panel') cerrarPanelMateria(); });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && panelMateriaAbierto() && !Swal.isVisible()) cerrarPanelMateria();
    });
})();

async function cargarMaterias() {
    try {
        const todasLasMaterias = await obtenerMateriasConfiguradas();

        let materiasVisibles = todasLasMaterias.filter(m => m.activa !== false);

        const esAdminUser = currentUserEmail === ADMIN_EMAIL;
        if (!esAdminUser) {
            try {
                const userDoc = await getDoc(doc(db, "usuarios_seguros", currentUserEmail));
                if (userDoc.exists()) {
                    const userData = userDoc.data();
                    if (userData.rol !== 'admin' && userData.materias && userData.materias.length > 0) {
                        materiasVisibles = materiasVisibles.filter(m => userData.materias.includes(m.id));
                    }
                }
            } catch(e) {
                console.error('Error obteniendo rol:', e);
            }
        }

        materiasMenu = ordenarMaterias(materiasVisibles);

        // Select oculto: el resto del script (inicio del examen) sigue leyendo la materia de aquí
        const select = document.getElementById('subject-select');
        const previo = select.value;
        select.innerHTML = '<option value="">-- Selecciona Materia --</option>';
        materiasMenu.forEach(m => {
            const opt = document.createElement('option');
            opt.value = m.id;
            opt.textContent = m.nombre;
            select.appendChild(opt);
        });
        if (previo && materiasMenu.some(m => m.id === previo)) select.value = previo;

        renderMenuMaterias();
        cargarDatosTarjetas();   // en segundo plano: preguntas, avance y portadas

    } catch (error) {
        console.error('Error cargando materias:', error);
        Swal.fire({
            icon: 'error', title: 'Error',
            html: `<p>No se pudo cargar la lista de materias.</p><p style="font-size:0.85rem;color:#999;margin-top:8px;">Error: ${escHtml(error.message)}</p>`,
            confirmButtonColor: '#1a73e8'
        });
    }
}

// 3. INICIAR EXAMEN
document.getElementById('btn-start').onclick = async () => {
    currentMateria = document.getElementById('subject-select').value;
    if (!currentMateria) return;
    currentMode = document.getElementById('mode-select').value;
    const tiempoMinutos = parseInt(document.getElementById('tiempo-select').value) || 0;
    tiempoLimiteSegundos = tiempoMinutos * 60;

    try {
        const snap = await getDocs(collection(db, `bancos_preguntas/${currentMateria}/preguntas`));

        if (snap.empty) {
            Swal.fire({ icon: 'info', title: 'Aviso', text: 'No existen preguntas cargadas para esta materia.', confirmButtonColor: '#1a73e8' });
            return;
        }

        const bloques = obtenerBloquesMateria(materiasMenu.find(x => x.id === currentMateria));
        questions = soloDelExamen(snap.docs.map(d => ({ id: d.id, ...d.data() })), bloques);
        falladas = await leerFalladas(currentMateria);
        contadasIntento = new Set(); falladasSesion = 0;
        const bancoPorId = new Map(questions.map(q => [q.id, q]));   // para retomar el estudio con el mismo orden de preguntas

        // Estado del navegador y de los bloques para este intento
        marcadas = new Set(); maxVisitado = 0; sinGuardarAvance = false; navAgrupado = false;
        bloquesExamenActivos = bloques;
        const cantidadSelect = document.getElementById('cantidad-select');
        const cantidadElegida = cantidadSelect ? cantidadSelect.value : '20';

        if (bloques && currentMode === "exam") {
            // Examen por bloques: N preguntas al azar de cada materia, en el orden de los bloques
            const r = armarExamenPorBloques(questions, bloques, falladas);
            if (r.preguntas.length === 0) {
                Swal.fire({ icon: 'info', title: 'Aviso', html: 'Ninguna pregunta de esta materia tiene la etiqueta de materia (columna <strong>origen</strong>) que pide el examen. Revise el Panel Administrativo.', confirmButtonColor: '#1a73e8' });
                bloquesExamenActivos = null;
                return;
            }
            if (r.faltantes.length) {
                const lista = r.faltantes.map(f => `<li><strong>${escHtml(f.nombre)}</strong>: hay ${f.hay} de ${f.necesita}</li>`).join('');
                const conf = await Swal.fire({
                    icon: 'warning', title: 'Faltan preguntas',
                    html: `<p style="margin-bottom:8px;">Algunas materias no tienen suficientes preguntas:</p><ul style="text-align:left;display:inline-block;">${lista}</ul><p style="margin-top:8px;">¿Iniciar el examen con las que hay?</p>`,
                    showCancelButton: true, confirmButtonText: 'Sí, iniciar', cancelButtonText: 'Cancelar', confirmButtonColor: '#1a73e8'
                });
                if (!conf.isConfirmed) { bloquesExamenActivos = null; return; }
            }
            questions = r.preguntas;
        } else if (currentMode === "study" && cantidadElegida === 'falladas') {
            // Repaso: solo las falladas pendientes, organizadas por materia. No toca el avance guardado.
            const sel = bloques ? document.getElementById('materia-estudio-select').value : '';
            let lista = questions.filter(q => falladas[q.id]);
            if (bloques) {
                const grupos = agruparPorBloques(lista, bloques);
                lista = (sel === '' ? grupos.porBloque : [grupos.porBloque[Number(sel)] || []]).flatMap(g => barajar(g));
                navAgrupado = sel === '';
            } else lista = barajar(lista);
            if (!lista.length) {
                Swal.fire({ icon: 'info', title: 'Sin preguntas falladas', text: 'No tiene preguntas falladas pendientes en esta selección.', confirmButtonColor: '#1a73e8' });
                bloquesExamenActivos = null; navAgrupado = false;
                return;
            }
            questions = lista;
            sinGuardarAvance = true;
        } else if (bloques && currentMode === "study") {
            // Estudio de una materia con bloques: todas, o solo la materia elegida
            const sel = document.getElementById('materia-estudio-select').value;
            const grupos = agruparPorBloques(questions, bloques);
            if (sel !== '') {
                questions = barajar(grupos.porBloque[parseInt(sel, 10)] || []);
                sinGuardarAvance = true;   // no mezclar este avance con el de toda la materia
                if (questions.length === 0) {
                    Swal.fire({ icon: 'info', title: 'Aviso', text: 'Esa materia aún no tiene preguntas cargadas.', confirmButtonColor: '#1a73e8' });
                    bloquesExamenActivos = null;
                    return;
                }
                if (cantidadElegida !== 'todas') questions = questions.slice(0, 20);
            } else if (cantidadElegida === 'todas') {
                // Todas las preguntas, organizadas por materia (al azar dentro de cada una)
                questions = [...grupos.porBloque.flatMap(g => barajar(g)), ...barajar(grupos.otras)];
                navAgrupado = true;
            } else {
                questions = barajar(questions).slice(0, 20);
            }
        } else {
            // Materias normales
            questions = questions.sort(() => Math.random() - 0.5);
            if (currentMode === "exam") {
                questions = elegirConFalladas(questions, 20, falladas);
            } else {
                if (cantidadElegida !== 'todas') questions = questions.slice(0, 20);
            }
        }
        selectedAnswers = new Array(questions.length).fill(null);

        if (currentMode === "study") {
            let savedIndex = 0, avance = null;
            if (!sinGuardarAvance) {
                try {
                    const pd = await getDoc(doc(db, "progreso_estudio", `${currentUserEmail}_${currentMateria}`));
                    if (pd.exists()) { avance = bloques ? depurarAvance(pd.data(), bancoPorId) : pd.data(); savedIndex = avance.indice || 0; }
                } catch(e) {}
            }
            if (savedIndex > 0 || (avance && avance.respuestas && Object.keys(avance.respuestas).length)) {
                const result = await Swal.fire({
                    title: 'Avance Detectado',
                    html: `Tienes <strong>${savedIndex} pregunta${savedIndex!==1?'s':''}</strong> completada${savedIndex!==1?'s':''} en esta materia.<br><small style="color:#888">Sincronizado entre todos tus dispositivos</small>`,
                    icon: 'question', showCancelButton: true, showDenyButton: true,
                    confirmButtonText: 'Retomar avance', cancelButtonText: 'Empezar de cero',
                    denyButtonText: 'Volver al menú', denyButtonColor: '#5f6368',
                    allowOutsideClick: false, allowEscapeKey: false
                });
                if (result.isDenied) return;   // vuelve al menú: no se inicia nada ni se toca el avance guardado
                currentIndex = result.isConfirmed ? savedIndex : 0;
                if (result.isConfirmed) {
                    // Mismo orden de preguntas, respuestas y marcas de la vez anterior (los números azules siguen azules)
                    const lista = reconstruirDesdeAvance(avance, bancoPorId);
                    if (lista) {
                        questions = lista;
                        selectedAnswers = new Array(lista.length).fill(null);
                        Object.entries(avance.respuestas || {}).forEach(([k, v]) => { const i = Number(k); if (i >= 0 && i < lista.length) selectedAnswers[i] = v; });
                        marcadas = new Set((avance.marcadas || []).filter(i => i >= 0 && i < lista.length));
                        navAgrupado = !!avance.agrupado;
                        currentIndex = Math.min(savedIndex, lista.length - 1);
                        maxVisitado = Math.max(currentIndex, ...Object.keys(avance.respuestas || {}).map(Number), 0);
                        // Lo respondido en la vez anterior ya se contó
                        Object.keys(avance.respuestas || {}).forEach(k => { if (lista[Number(k)]) contadasIntento.add(lista[Number(k)].id); });
                    }
                } else {
                    try { await setDoc(doc(db, "progreso_estudio", `${currentUserEmail}_${currentMateria}`), { indice: 0, actualizado: serverTimestamp() }); } catch(e) {}
                }
            } else { currentIndex = 0; }
        } else {
            currentIndex = 0;
        }

        // Verificación facial antes de comenzar (captura + comprobación). El reloj aún no corre.
        const ctxFacial = { modo: currentMode === 'exam' ? 'examen' : 'estudio', materiaId: currentMateria,
            materia: (materiasMenu.find(m => m.id === currentMateria) || {}).nombre || currentMateria };
        if (Facial.activa() && !(await Facial.antesDeActividad(ctxFacial))) return;

        intentoRegistrado = false;
        startTimer();
        notificarExamenIniciado();

        document.getElementById('setup-screen').classList.add('hidden');
        document.body.style.overflow = '';   // el panel de inicio bloqueaba el desplazamiento y nunca lo liberaba (en el celular no se podía bajar)
        document.getElementById('quiz-screen').classList.remove('hidden');
        registrarAcceso('examen_iniciado', { materia: currentMateria, modo: currentMode, detalle: `${questions.length} preguntas` });
        if (Facial.activa()) Facial.iniciarVigilancia(ctxFacial);   // comprobación continua mientras dure la actividad
        enPantallaResultados = false;
        document.getElementById('btn-header-return').classList.remove('hidden');   // siempre visible arriba mientras se está en una materia

        renderQuestion();

        // FIX: verificar proactivamente si Meet ya está abierto ANTES de que iniciara el examen
        // La extensión lo hace en background, pero también lo verificamos desde aquí por seguridad
        setTimeout(() => {
            try {
                if (typeof chrome !== 'undefined' && chrome.runtime) {
                    chrome.runtime.sendMessage(EXTENSION_ID, { tipo: 'VERIFICAR_MEET' }, (response) => {
                        if (chrome.runtime.lastError || !response) return;
                        if (response.meetAbierto && !bloqueadoPorMeet) {
                            bloqueadoPorMeet = true;
                            const nombre = response.nombre || (response.plataforma?.includes('meet.google') ? 'Google Meet'
                                : response.plataforma?.includes('zoom') ? 'Zoom'
                                : response.plataforma?.includes('teams') ? 'Microsoft Teams'
                                : 'Videoconferencia');
                            registrarAcceso('meet_detectado_al_iniciar', { plataforma: nombre });
                            if (overlayOcultar) {
                                contentHidden = true;
                                overlayOcultar.innerHTML = `<div style="max-width:480px;padding:40px;text-align:center;">
                                    <div style="font-size:4rem;margin-bottom:20px;">🔴</div>
                                    <p style="color:#ff4444;font-size:1.8rem;font-weight:900;margin-bottom:16px;">${nombre.toUpperCase()} DETECTADO</p>
                                    <p style="color:#aaa;font-size:1rem;line-height:1.7;margin-bottom:28px;">Tienes <strong>${nombre}</strong> abierto. Las preguntas están ocultas hasta que cierres la aplicación.</p>
                                    <div style="background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.15);border-radius:12px;padding:16px 24px;display:inline-block;">
                                        <p style="color:#facc15;font-size:1.1rem;font-weight:700;margin:0;">${currentUserName}</p>
                                        <p style="color:#aaa;font-size:0.85rem;margin:4px 0 0;">${currentUserEmail}</p>
                                    </div>
                                    <p style="color:#555;font-size:0.8rem;margin-top:28px;">Este evento ha sido registrado</p>
                                </div>`;
                                overlayOcultar.style.display = 'flex';
                            }
                        }
                    });
                }
            } catch(e) {}
        }, 800); // pequeño delay para asegurar que background procesó EXAMEN_INICIADO

    } catch (error) {
        console.error('Error cargando preguntas:', error);
        Swal.fire({ icon: 'error', title: 'Error', text: 'Hubo un problema al cargar las preguntas. Intenta de nuevo.' });
    }
};

// ================================================================
// ZOOM DE IMAGEN DE PREGUNTA
// En computador: se amplía al pasar el mouse (hover). En móvil/táctil,
// donde no existe hover, se amplía con un toque y se cierra con otro.
// ================================================================
let zoomOverlayEl = null;

function crearZoomOverlay() {
    if (zoomOverlayEl) return zoomOverlayEl;
    zoomOverlayEl = document.createElement('div');
    zoomOverlayEl.id = 'image-zoom-overlay';
    zoomOverlayEl.style.cssText = `
        display: none;
        position: fixed;
        top: 0; left: 0;
        width: 100%; height: 100%;
        background: rgba(0,0,0,0.82);
        z-index: 9990;
        justify-content: center;
        align-items: center;
        padding: 30px;
        cursor: zoom-out;
    `;
    const imgZoom = document.createElement('img');
    imgZoom.id = 'image-zoom-content';
    imgZoom.style.cssText = `
        max-width: 100%;
        max-height: 100%;
        border-radius: 10px;
        box-shadow: 0 10px 40px rgba(0,0,0,0.5);
        background: #fff;
    `;
    zoomOverlayEl.appendChild(imgZoom);
    zoomOverlayEl.onclick = ocultarZoomImagen;
    document.body.appendChild(zoomOverlayEl);
    return zoomOverlayEl;
}

function mostrarZoomImagen(src) {
    const overlay = crearZoomOverlay();
    document.getElementById('image-zoom-content').src = src;
    overlay.style.display = 'flex';
}

function ocultarZoomImagen() {
    if (zoomOverlayEl) zoomOverlayEl.style.display = 'none';
}

function activarZoomImagen(imgEl) {
    if (!imgEl) return;
    // Un clic/toque abre la imagen ampliada en pantalla completa (funciona en móvil y escritorio).
    // El agrandado "al pasar el mouse" en escritorio se maneja con CSS puro (ver style.css),
    // para evitar que este overlay tape el cursor y dispare mouseleave sobre la imagen original.
    imgEl.onclick = () => mostrarZoomImagen(imgEl.src);
}

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') ocultarZoomImagen();
});

// 4. RENDERIZAR PREGUNTA
// Modo estudio: en vez de pintar las opciones, se muestra al lado un visto verde (correcta) o una X roja (incorrecta elegida)
function aplicarMarcasEstudio(question, userArr) {
    const correctas = obtenerRespuestasCorrectas(question);
    document.querySelectorAll('#options-container .option-button').forEach((btn, idx) => {
        btn.disabled = true;
        btn.querySelectorAll('.opt-mark').forEach(m => m.remove());
        btn.classList.remove('correct', 'incorrect');
        const elegida = userArr.includes(idx);
        btn.classList.toggle('selected', elegida);
        let marca = null;
        if (correctas.includes(idx)) marca = '<i class="fas fa-circle-check"></i>';
        else if (elegida) marca = '<i class="fas fa-circle-xmark"></i>';
        if (marca) {
            const m = document.createElement('span');
            m.className = 'opt-mark ' + (correctas.includes(idx) ? 'ok' : 'mal');
            m.innerHTML = marca;
            btn.appendChild(m);
        }
    });
}

function renderQuestion() {
    if (currentIndex >= questions.length) { finalizarExamen(); return; }

    if (currentIndex > maxVisitado) maxVisitado = currentIndex;
    actualizarNavegador();

    const question = questions[currentIndex];
    const questionText = document.getElementById('question-text');
    const optionsContainer = document.getElementById('options-container');

    registrarAcceso('ver_pregunta', {
        materia: currentMateria,
        modo: currentMode,
        pregunta_num: currentIndex + 1,
        pregunta_id: question.id,
        pregunta_texto: (question.texto || '').substring(0, 80)
    });

    insertarMarcaEnPregunta(currentUserEmail);

    const preguntaTexto = question.texto || question.explicacion || question.pregunta || 'Pregunta sin texto';

    // Imagen de la pregunta (si existe)
    if (question.imagen_url) {
        questionText.innerHTML = `
            <div style="position:relative;margin-bottom:14px;">
                <img id="question-image" src="${question.imagen_url}" 
                     alt="Imagen de la pregunta"
                     style="width:100%;max-height:280px;object-fit:contain;border-radius:8px;border:1px solid #e0e0e0;display:block;cursor:zoom-in;"
                     onerror="this.parentElement.style.display='none'">
                <span style="position:absolute;bottom:6px;right:6px;background:rgba(0,0,0,0.55);color:#fff;font-size:0.7rem;padding:3px 8px;border-radius:12px;pointer-events:none;">
                    <i class="fas fa-search-plus"></i> Ampliar
                </span>
            </div>
            <span>${currentIndex + 1}. ${preguntaTexto}</span>
        `;
        activarZoomImagen(document.getElementById('question-image'));
    } else {
        questionText.textContent = `${currentIndex + 1}. ${preguntaTexto}`;
    }
    optionsContainer.innerHTML = '';

    // Botón volver al menú
    const menuButton = document.createElement('button');
    menuButton.className = 'btn-back-menu';
    menuButton.innerHTML = '<i class="fas fa-home"></i> Volver al Menú';
    menuButton.onclick = pedirVolverAlMenu;
    optionsContainer.appendChild(menuButton);

    if (!question.opciones || !Array.isArray(question.opciones)) {
        const errorOpciones = document.createElement('p');
        errorOpciones.style.color = 'red';
        errorOpciones.textContent = 'Error: Esta pregunta no tiene opciones válidas.';
        optionsContainer.appendChild(errorOpciones);
        return;
    }

    const yaRespondida = selectedAnswers[currentIndex] !== null && selectedAnswers[currentIndex] !== undefined;
    const preguntaMultiple = esPreguntaMultiple(question);
    seleccionTemporalMultiple = []; // reiniciar selección en progreso al (re)dibujar la pregunta

    if (esPreguntaTexto(question)) {
        renderRespuestaEscrita(question, optionsContainer);
    } else if (esPreguntaDesplegables(question)) {
        renderDesplegables(question, optionsContainer);
    } else {
    if (preguntaMultiple && !(currentMode === "study" && yaRespondida)) {
        const hint = document.createElement('p');
        hint.style.cssText = 'font-size: 0.85rem; color: #1a73e8; font-weight: 600; text-align: left; margin-bottom: 12px;';
        hint.innerHTML = '<i class="fas fa-check-double"></i> Esta pregunta tiene más de una respuesta correcta. Marca todas las que apliquen.';
        optionsContainer.appendChild(hint);
    }

    question.opciones.forEach((opcion, index) => {
        const button = document.createElement('button');
        button.className = 'option-button';
        if (esOpcionImagen(opcion)) {
            button.classList.add('option-button-imagen');
            button.innerHTML = `<span class="option-letter">${String.fromCharCode(65 + index)}</span>
                <img src="${opcion}" alt="Opción ${String.fromCharCode(65 + index)}" onerror="this.alt='(No se pudo cargar la imagen)'">`;
        } else {
            button.innerHTML = `<span class="option-letter">${String.fromCharCode(65 + index)}</span> ${opcion}`;
        }

        if (currentMode === "study" && yaRespondida) {
            button.disabled = true;   // las marcas ✓ / ✗ se agregan al terminar de dibujar las opciones
        } else if (preguntaMultiple) {
            const seleccionActual = currentMode === "study"
                ? seleccionTemporalMultiple
                : (Array.isArray(selectedAnswers[currentIndex]) ? selectedAnswers[currentIndex] : []);
            if (seleccionActual.includes(index)) button.classList.add('selected');
        } else if (selectedAnswers[currentIndex] === index) {
            button.classList.add('selected');
        }

        button.onclick = () => selectAnswer(index);
        optionsContainer.appendChild(button);
    });

    if (currentMode === "study" && yaRespondida) {
        const rg = selectedAnswers[currentIndex];
        aplicarMarcasEstudio(question, Array.isArray(rg) ? rg : [rg]);
    }

    if (currentMode === "study" && preguntaMultiple && !yaRespondida) {
        const btnConfirmar = document.createElement('button');
        btnConfirmar.id = 'btn-confirmar-multiple';
        btnConfirmar.className = 'btn-primary full-width';
        btnConfirmar.style.marginTop = '10px';
        btnConfirmar.textContent = 'Confirmar Respuesta';
        btnConfirmar.onclick = () => confirmarRespuestaMultipleEstudio();
        optionsContainer.appendChild(btnConfirmar);
    }

    if (currentMode === "study" && yaRespondida) {
        optionsContainer.appendChild(crearFeedbackBox(question, selectedAnswers[currentIndex]));
    }
    }

    // Navegación
    const navDiv = document.createElement('div');
    navDiv.style.cssText = 'display: flex; justify-content: space-between; margin-top: 25px; gap: 10px;';

    if (currentIndex > 0) {
        const btnPrev = document.createElement('button');
        btnPrev.className = 'btn-secondary';
        btnPrev.innerHTML = '<i class="fas fa-arrow-left"></i> Anterior';
        btnPrev.onclick = () => { currentIndex--; renderQuestion(); guardarAvanceAutomatico(); };
        navDiv.appendChild(btnPrev);
    }

    const btnNext = document.createElement('button');
    btnNext.className = 'btn-primary';
    btnNext.style.cssText = 'margin-left: auto;';

    if (currentIndex === questions.length - 1) {
        btnNext.textContent = 'Finalizar';
        btnNext.onclick = finalizarExamen;
    } else {
        btnNext.innerHTML = 'Siguiente <i class="fas fa-arrow-right"></i>';
        btnNext.onclick = () => {
            const sinResponder = respuestaVacia(question, selectedAnswers[currentIndex]);
            if (sinResponder && currentMode === "exam") {
                Swal.fire({
                    icon: 'warning', title: 'Pregunta sin responder',
                    text: '¿Deseas continuar sin responder?',
                    showCancelButton: true, confirmButtonText: 'Sí, continuar'
                }).then(result => {
                    if (result.isConfirmed) { currentIndex++; renderQuestion(); guardarAvanceAutomatico(); }
                });
            } else {
                currentIndex++; renderQuestion(); guardarAvanceAutomatico();
            }
        };
    }

    navDiv.appendChild(btnNext);
    optionsContainer.appendChild(navDiv);
}

// Dibuja una pregunta de respuesta escrita: un casillero donde se teclea la respuesta.
// No obliga a escribir nada ni a acertar: se puede avanzar con el casillero vacío o con cualquier texto.
function renderRespuestaEscrita(question, cont) {
    const guardada = selectedAnswers[currentIndex];
    const confirmada = currentMode === "study" && guardada !== null && guardada !== undefined;

    const hint = document.createElement('p');
    hint.style.cssText = 'font-size: 0.85rem; color: #1a73e8; font-weight: 600; text-align: left; margin-bottom: 12px;';
    hint.innerHTML = '<i class="fas fa-keyboard"></i> Escribe tu respuesta en el casillero.';
    cont.appendChild(hint);

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'respuesta-escrita';
    input.placeholder = 'Escribe aquí tu respuesta';
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.value = guardada === null || guardada === undefined ? '' : String(guardada);
    cont.appendChild(input);

    if (confirmada) {
        input.disabled = true;
        input.classList.add(evaluarRespuesta(question, guardada).esCorrectaExacta ? 'desp-ok' : 'desp-mal');
        cont.appendChild(crearFeedbackBox(question, guardada));
    } else if (currentMode === "exam") {
        input.oninput = () => {
            selectedAnswers[currentIndex] = input.value.trim() === '' ? null : input.value;
            actualizarNavegador();
        };
    } else {
        const confirmar = () => { selectedAnswers[currentIndex] = input.value; renderQuestion(); };
        const btn = document.createElement('button');
        btn.className = 'btn-primary full-width';
        btn.style.marginTop = '10px';
        btn.textContent = 'Confirmar Respuesta';
        btn.onclick = confirmar;
        input.onkeydown = (e) => { if (e.key === 'Enter') confirmar(); };
        cont.appendChild(btn);
    }
}

// Dibuja una pregunta con desplegables: un selector por ejercicio.
// No obliga a elegir lo correcto ni a completar todos: se puede avanzar con cualquier combinación.
function renderDesplegables(question, cont) {
    const n = question.ejercicios.length;
    const lista = listaDesplegable(question);
    const guardada = selectedAnswers[currentIndex];
    const confirmada = currentMode === "study" && guardada !== null && guardada !== undefined;
    const actual = Array.isArray(guardada) ? guardada.slice() : new Array(n).fill(null);

    const hint = document.createElement('p');
    hint.style.cssText = 'font-size: 0.85rem; color: #1a73e8; font-weight: 600; text-align: left; margin-bottom: 12px;';
    hint.innerHTML = '<i class="fas fa-list-ul"></i> Elige en cada ejercicio el resultado que consideres correcto.';
    cont.appendChild(hint);

    const wrap = document.createElement('div');
    wrap.className = 'desp-lista';
    question.ejercicios.forEach((ej, i) => {
        const fila = document.createElement('div');
        fila.className = 'desp-fila';
        const txt = document.createElement('span');
        txt.className = 'desp-texto';
        txt.textContent = ej.texto;
        const sel = document.createElement('select');
        sel.className = 'desp-select';
        sel.innerHTML = '<option value="">Elegir…</option>' +
            lista.map((o, k) => `<option value="${k}">${escHtml(String(o))}</option>`).join('');
        sel.value = actual[i] === null || actual[i] === undefined ? '' : String(actual[i]);
        fila.appendChild(txt);
        fila.appendChild(sel);
        if (confirmada) {
            sel.disabled = true;
            const ok = actual[i] === ej.respuesta;
            sel.classList.add(ok ? 'desp-ok' : 'desp-mal');
            if (!ok) {
                const c = document.createElement('span');
                c.className = 'desp-correcta';
                c.textContent = `Correcta: ${lista[ej.respuesta]}`;
                fila.appendChild(c);
            }
        } else {
            sel.onchange = () => {
                actual[i] = sel.value === '' ? null : Number(sel.value);
                if (currentMode === "exam") {
                    selectedAnswers[currentIndex] = actual.every(v => v === null) ? null : actual.slice();
                    actualizarNavegador();
                }
            };
        }
        wrap.appendChild(fila);
    });
    cont.appendChild(wrap);

    if (currentMode === "study" && !confirmada) {
        const btn = document.createElement('button');
        btn.className = 'btn-primary full-width';
        btn.style.marginTop = '10px';
        btn.textContent = 'Confirmar Respuesta';
        btn.onclick = () => { selectedAnswers[currentIndex] = actual.slice(); renderQuestion(); };
        cont.appendChild(btn);
    }
    if (confirmada) cont.appendChild(crearFeedbackBox(question, guardada));
}

// Helper: crear caja de feedback (soporta respuesta única o múltiple)
function crearFeedbackBox(question, userAnswer) {
    anotarEstudio(question, userAnswer);
    if (esPreguntaTexto(question)) {
        const { esCorrectaExacta } = evaluarRespuesta(question, userAnswer);
        const box = document.createElement('div');
        box.id = 'feedback-box';
        box.style.cssText = `margin-top: 20px; padding: 15px; border-radius: 8px; text-align: left;
            background: ${esCorrectaExacta ? '#e6f4ea' : '#fce8e6'};
            border-left: 4px solid ${esCorrectaExacta ? '#34a853' : '#ea4335'};`;
        box.innerHTML = esCorrectaExacta
            ? `<p style="font-weight:bold;color:#34a853;margin-bottom:8px;"><i class="fas fa-check-circle"></i> ¡Correcto!</p>
               <p style="color:#555;font-size:0.95rem;">${question.explicacion_correcta || '¡Excelente trabajo!'}</p>`
            : `<p style="font-weight:bold;color:#ea4335;margin-bottom:8px;"><i class="fas fa-times-circle"></i> Incorrecto</p>
               <p style="color:#555;font-size:0.95rem;margin-bottom:8px;">La respuesta correcta es: <strong>${escHtml(question.respuestas_aceptadas[0])}</strong></p>
               <p style="color:#666;font-size:0.9rem;">${question.explicacion_correcta || 'Revisa el material de estudio.'}</p>`;
        return box;
    }
    if (esPreguntaDesplegables(question)) {
        const { esCorrectaExacta } = evaluarRespuesta(question, userAnswer);
        const box = document.createElement('div');
        box.id = 'feedback-box';
        box.style.cssText = `margin-top: 20px; padding: 15px; border-radius: 8px; text-align: left;
            background: ${esCorrectaExacta ? '#e6f4ea' : '#fce8e6'};
            border-left: 4px solid ${esCorrectaExacta ? '#34a853' : '#ea4335'};`;
        box.innerHTML = esCorrectaExacta
            ? `<p style="font-weight:bold;color:#34a853;margin-bottom:8px;"><i class="fas fa-check-circle"></i> ¡Correcto!</p>
               <p style="color:#555;font-size:0.95rem;">${question.explicacion_correcta || '¡Excelente trabajo!'}</p>`
            : `<p style="font-weight:bold;color:#ea4335;margin-bottom:8px;"><i class="fas fa-times-circle"></i> Incorrecto</p>
               <p style="color:#555;font-size:0.95rem;margin-bottom:8px;">Las respuestas correctas son:<br><strong>${textoCorrectasDesplegables(question)}</strong></p>
               <p style="color:#666;font-size:0.9rem;">${question.explicacion_correcta || 'Revisa el material de estudio.'}</p>`;
        return box;
    }
    const correctas = obtenerRespuestasCorrectas(question);
    const multiple = correctas.length > 1;
    const { esCorrectaExacta } = evaluarRespuesta(question, userAnswer);

    const feedbackBox = document.createElement('div');
    feedbackBox.id = 'feedback-box';
    feedbackBox.style.cssText = `
        margin-top: 20px; padding: 15px; border-radius: 8px; text-align: left;
        background: ${esCorrectaExacta ? '#e6f4ea' : '#fce8e6'};
        border-left: 4px solid ${esCorrectaExacta ? '#34a853' : '#ea4335'};
    `;
    if (esCorrectaExacta) {
        feedbackBox.innerHTML = `
            <p style="font-weight:bold;color:#34a853;margin-bottom:8px;"><i class="fas fa-check-circle"></i> ¡Correcto!</p>
            <p style="color:#555;font-size:0.95rem;">${question.explicacion_correcta || '¡Excelente trabajo!'}</p>
        `;
    } else {
        const textoOpciones = correctas.map(i => `${String.fromCharCode(65 + i)}) ${question.opciones[i]}`).join(' &nbsp;·&nbsp; ');
        feedbackBox.innerHTML = `
            <p style="font-weight:bold;color:#ea4335;margin-bottom:8px;"><i class="fas fa-times-circle"></i> Incorrecto</p>
            <p style="color:#555;font-size:0.95rem;margin-bottom:8px;">${multiple ? 'Las respuestas correctas son' : 'La respuesta correcta es'}: <strong>${textoOpciones}</strong></p>
            <p style="color:#666;font-size:0.9rem;">${question.explicacion_correcta || 'Revisa el material de estudio.'}</p>
        `;
    }
    return feedbackBox;
}

// Confirma la selección múltiple en modo estudio (se llama desde el botón "Confirmar Respuesta")
function confirmarRespuestaMultipleEstudio() {
    if (seleccionTemporalMultiple.length === 0) {
        Swal.fire({ icon: 'warning', title: 'Selecciona al menos una opción', timer: 1800, showConfirmButton: false, toast: true, position: 'top-end' });
        return;
    }

    const question = questions[currentIndex];
    selectedAnswers[currentIndex] = seleccionTemporalMultiple.slice();
    const correctas = obtenerRespuestasCorrectas(question);

    aplicarMarcasEstudio(question, seleccionTemporalMultiple.slice());

    const btnConfirmar = document.getElementById('btn-confirmar-multiple');
    if (btnConfirmar) btnConfirmar.remove();

    const optionsContainer = document.getElementById('options-container');
    const existingFeedback = document.getElementById('feedback-box');
    if (existingFeedback) existingFeedback.remove();

    const feedbackBox = crearFeedbackBox(question, selectedAnswers[currentIndex]);
    const navButtons = optionsContainer.querySelector('div[style*="justify-content: space-between"]');
    if (navButtons) {
        optionsContainer.insertBefore(feedbackBox, navButtons);
    } else {
        optionsContainer.appendChild(feedbackBox);
    }
    actualizarNavegador();
}

// 5. SELECCIONAR RESPUESTA
function selectAnswer(optionIndex) {
    const question = questions[currentIndex];
    const multiple = esPreguntaMultiple(question);
    const buttons = document.querySelectorAll('.option-button');

    if (currentMode === "study") {
        if (multiple) {
            // Selección múltiple en estudio: solo marcar/desmarcar hasta que se confirme
            const pos = seleccionTemporalMultiple.indexOf(optionIndex);
            if (pos >= 0) seleccionTemporalMultiple.splice(pos, 1);
            else seleccionTemporalMultiple.push(optionIndex);
            buttons.forEach((btn, idx) => btn.classList.toggle('selected', seleccionTemporalMultiple.includes(idx)));
            return;
        }

        // Opción única en estudio: feedback inmediato (comportamiento original)
        selectedAnswers[currentIndex] = optionIndex;
        aplicarMarcasEstudio(question, [optionIndex]);

        const optionsContainer = document.getElementById('options-container');
        const existingFeedback = document.getElementById('feedback-box');
        if (existingFeedback) existingFeedback.remove();

        const feedbackBox = crearFeedbackBox(question, optionIndex);

        const navButtons = optionsContainer.querySelector('div[style*="justify-content: space-between"]');
        if (navButtons) {
            optionsContainer.insertBefore(feedbackBox, navButtons);
        } else {
            optionsContainer.appendChild(feedbackBox);
        }

    } else if (multiple) {
        // Selección múltiple en examen: toggle libre, sin bloqueo hasta finalizar
        let sel = Array.isArray(selectedAnswers[currentIndex]) ? selectedAnswers[currentIndex] : [];
        const pos = sel.indexOf(optionIndex);
        if (pos >= 0) sel.splice(pos, 1);
        else sel.push(optionIndex);
        selectedAnswers[currentIndex] = sel;
        buttons.forEach((btn, idx) => btn.classList.toggle('selected', sel.includes(idx)));
    } else {
        buttons.forEach(btn => btn.classList.remove('selected'));
        buttons[optionIndex].classList.add('selected');
        selectedAnswers[currentIndex] = optionIndex;
    }
    actualizarNavegador();
}

// 6. FINALIZAR EXAMEN
function finalizarExamen() {
    notificarExamenTerminado();
    stopTimer();
    Facial.detener();

    if (currentMode === "exam") {
        let correctas = 0; // preguntas totalmente correctas (para el conteo mostrado)
        let puntajeTotal = 0; // suma de puntajes, con crédito parcial en selección múltiple

        questions.forEach((q, idx) => {
            const resp = selectedAnswers[idx];
            if (respuestaVacia(q, resp)) return;
            const { esCorrectaExacta, puntaje } = evaluarRespuesta(q, resp);
            if (esCorrectaExacta) correctas++;
            puntajeTotal += puntaje;
        });

        const porcentaje = ((puntajeTotal / questions.length) * 100).toFixed(1);
        const resumenBloques = htmlResumenBloques();
        anotarExamen();
        registrarIntentoExamen(correctas, parseFloat(porcentaje));
        registrarAcceso('examen_terminado', { materia: currentMateria, modo: currentMode, detalle: `${correctas} de ${questions.length} correctas · ${porcentaje}%` });

        let tiempoTexto;
        if (tiempoLimiteSegundos > 0) {
            const usados = tiempoLimiteSegundos - tiempoRestante;
            const min = Math.floor(usados / 60), seg = usados % 60;
            tiempoTexto = `${String(min).padStart(2,'0')}:${String(seg).padStart(2,'0')} de ${tiempoLimiteSegundos/60} min`;
        } else {
            tiempoTexto = document.getElementById('timer-display').textContent;
        }

        Swal.fire({
            icon: 'info', title: 'Examen Finalizado',
            html: `<p style="font-size:1.1rem;margin:15px 0;">
                <strong>Preguntas totalmente correctas:</strong> ${correctas} / ${questions.length}<br>
                <strong>Calificación (con crédito parcial):</strong> ${porcentaje}%<br>
                <strong>Tiempo:</strong> ${tiempoTexto}
            </p>${resumenBloques}`,
            confirmButtonColor: '#1a73e8',
            confirmButtonText: 'Ver Resultados Detallados'
        }).then(() => mostrarResultadosDetallados(correctas));
    } else {
        const materia = currentMateria;
        const pendientes = contarFalladas(falladas, bloquesExamenActivos, '');
        Swal.fire({
            icon: 'success', title: '¡Sesión Completada!',
            html: `Has terminado todas las preguntas de estudio.${pendientes ? `<br><br>Falladas en esta sesión: <strong>${falladasSesion}</strong><br>Pendientes de repaso: <strong>${pendientes}</strong>` : ''}`,
            confirmButtonColor: '#1a73e8', confirmButtonText: 'Volver al menú',
            showDenyButton: pendientes > 0, denyButtonText: `Practicar mis falladas (${pendientes})`, denyButtonColor: '#1a73e8'
        }).then(async (res) => {
            clearTimeout(relojGuardadoAvance);
            if (!sinGuardarAvance) { try { await setDoc(doc(db, 'progreso_estudio', `${currentUserEmail}_${currentMateria}`), { indice: 0, actualizado: serverTimestamp() }); } catch(e) {} }
            volverAlMenu();
            if (res.isDenied) practicarFalladas(materia);
        });
    }
}

// Abre el repaso de falladas de una materia usando el mismo panel de inicio
function practicarFalladas(materia) {
    abrirPanelMateria(materia);
    establecerModoPanel('study');
    document.getElementById('tiempo-select').value = '0';
    document.getElementById('cantidad-select').value = 'falladas';
    document.getElementById('btn-start').click();
}

// 7. RESULTADOS DETALLADOS
// Cuadrícula en columnas, en el mismo orden de las preguntas y repartida en páginas.
// Correctas: solo el número con un visto verde. Incorrectas: X roja, tu respuesta y la correcta (letra + contenido).

// "B) contenido" de cada opción indicada (soporta una imagen como contenido de la opción)
function htmlOpcionesConContenido(q, indices) {
    if (!Array.isArray(indices)) indices = (indices === null || indices === undefined) ? [] : [indices];
    if (indices.length === 0) return '<em>Sin responder</em>';
    return indices.slice().sort((a, b) => a - b).map(i => {
        const op = q.opciones ? q.opciones[i] : '';
        const letra = String.fromCharCode(65 + i);
        const cuerpo = esOpcionImagen(op)
            ? `<img src="${escHtml(op)}" alt="Opción ${letra}" class="res-opt-img">`
            : escHtml(String(op === undefined ? '' : op));
        return `<span class="res-opt"><b>${letra})</b> ${cuerpo}</span>`;
    }).join('');
}

function htmlDetalleIncorrecta(q, userAnswer) {
    let tuya, correcta;
    if (esPreguntaTexto(q)) {
        tuya = respuestaVacia(q, userAnswer) ? '<em>Sin responder</em>' : escHtml(String(userAnswer));
        correcta = escHtml(q.respuestas_aceptadas[0]);
    } else if (esPreguntaDesplegables(q)) {
        tuya = textoRespuestaDesplegables(q, userAnswer);
        correcta = textoCorrectasDesplegables(q);
    } else {
        tuya = htmlOpcionesConContenido(q, userAnswer);
        correcta = htmlOpcionesConContenido(q, obtenerRespuestasCorrectas(q));
    }
    return `<div class="res-linea res-tuya"><span>Tu respuesta</span><div>${tuya}</div></div>
            <div class="res-linea res-correcta"><span>Respuesta correcta</span><div>${correcta}</div></div>`;
}

function mostrarResultadosDetallados(correctas) {
    const container = document.getElementById('quiz-screen');
    enPantallaResultados = true;
    actualizarNavegador();   // oculta el panel de navegación

    const total = questions.length;
    const okIdx = [], malIdx = [];
    for (let i = 0; i < total; i++) {
        (evaluarRespuesta(questions[i], selectedAnswers[i]).esCorrectaExacta ? okIdx : malIdx).push(i);
    }

    const fichas = okIdx.length
        ? okIdx.map(i => `<span class="res-ficha" title="Pregunta ${i + 1}: correcta"><i class="fas fa-check"></i>${i + 1}</span>`).join('')
        : '<span class="res-vacio">Ninguna por ahora.</span>';

    const POR_PAGINA = 5;
    const paginas = Math.max(1, Math.ceil(malIdx.length / POR_PAGINA));
    let pagina = 1;

    container.innerHTML = `
        <div style="text-align:left;"><button onclick="volverAlMenu()" class="btn-back-menu"><i class="fas fa-home"></i> Volver al Menú</button></div>
        <h2 style="color:#1a73e8;margin-bottom:20px;">Resultados Detallados</h2>
        <div style="text-align:center;margin-bottom:24px;">
            <div style="font-size:3rem;color:${correctas >= total * 0.7 ? '#34a853' : '#ea4335'};">
                ${((correctas / total) * 100).toFixed(1)}%
            </div>
            <p style="color:#666;">Correctas: ${correctas} / ${total}</p>
            ${htmlResumenBloques()}
        </div>
        <div class="res-seccion">
            <p class="res-etq">Correctas (${okIdx.length})</p>
            <div class="res-fichas">${fichas}</div>
        </div>
        <div class="res-seccion" id="res-revisar">
            <p class="res-etq" id="res-etq-rev"></p>
            <div class="res-lista" id="detailed-results"></div>
            <div class="res-pager" id="res-pager"></div>
        </div>
        <button onclick="volverAlMenu()" class="btn-primary" style="margin-top:20px;">Volver al Menú</button>
    `;

    function pintarIncorrectas() {
        const etq = document.getElementById('res-etq-rev');
        const lista = document.getElementById('detailed-results');
        const pager = document.getElementById('res-pager');
        if (malIdx.length === 0) {
            etq.textContent = 'Para revisar (0)';
            lista.outerHTML = '<p class="res-vacio">No tuvo respuestas incorrectas.</p>';
            pager.innerHTML = '';
            return;
        }
        const desde = (pagina - 1) * POR_PAGINA;
        const hasta = Math.min(desde + POR_PAGINA, malIdx.length);
        etq.textContent = `Para revisar (${malIdx.length})` + (paginas > 1 ? ` · mostrando ${desde + 1} a ${hasta}` : '');
        lista.innerHTML = malIdx.slice(desde, hasta).map(i => {
            const q = questions[i];
            return `<div class="res-fila">
                <div class="res-fila-num"><i class="fas fa-xmark"></i>${i + 1}</div>
                <div class="res-mal-cuerpo">
                    ${bloquesExamenActivos && q._bloque ? `<span class="res-bloque-tag">${escHtml(q._bloque)}</span>` : ''}
                    <p class="res-pregunta">${q.texto || q.explicacion || q.pregunta || 'Sin texto'}</p>
                    ${htmlDetalleIncorrecta(q, selectedAnswers[i])}
                </div>
            </div>`;
        }).join('');
        let h = '';
        if (paginas > 1) {
            h += `<button type="button" class="res-pg-nav" data-p="${pagina - 1}" ${pagina === 1 ? 'disabled' : ''} aria-label="Página anterior"><i class="fas fa-chevron-left"></i></button>`;
            for (let p = 1; p <= paginas; p++) h += `<button type="button" class="res-pg ${p === pagina ? 'activa' : ''}" data-p="${p}">${p}</button>`;
            h += `<button type="button" class="res-pg-nav" data-p="${pagina + 1}" ${pagina === paginas ? 'disabled' : ''} aria-label="Página siguiente"><i class="fas fa-chevron-right"></i></button>`;
        }
        pager.innerHTML = h;
    }

    document.getElementById('res-pager').onclick = (e) => {
        const b = e.target.closest('button[data-p]');
        if (!b || b.disabled) return;
        const p = parseInt(b.dataset.p, 10);
        if (isNaN(p) || p < 1 || p > paginas) return;
        pagina = p;
        pintarIncorrectas();
        const sec = document.getElementById('res-revisar');
        if (sec && sec.scrollIntoView) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };

    pintarIncorrectas();
}

// ================================================================
// NAVEGACIÓN POR EL CUESTIONARIO (panel lateral minimizable)
// Examen por bloques: se ven todos los números, agrupados por materia.
// Resto de materias: solo los números de las preguntas ya recorridas.
// ================================================================
const CLAVE_NAV_MIN = 'qz_nav_min';

function preguntaRespondida(i) {
    return !respuestaVacia(questions[i], selectedAnswers[i]);
}

function htmlResumenBloques() {
    if (!bloquesExamenActivos || currentMode !== 'exam') return '';
    const filas = [];
    bloquesExamenActivos.forEach(b => {
        let total = 0, ok = 0;
        questions.forEach((q, i) => {
            if (q._bloque !== b.nombre) return;
            total++;
            if (preguntaRespondida(i) && evaluarRespuesta(q, selectedAnswers[i]).esCorrectaExacta) ok++;
        });
        if (total) filas.push(`<div><span>${escHtml(b.nombre)}</span><strong>${ok} / ${total}</strong></div>`);
    });
    return filas.length ? `<div class="res-bloques"><strong>Por materia</strong>${filas.join('')}</div>` : '';
}

function actualizarNavegador() {
    const nav = document.getElementById('quiz-nav');
    if (!nav) return;
    if (!questions.length || enPantallaResultados) { nav.classList.add('hidden'); return; }
    nav.classList.remove('hidden');
    programarGuardadoAvance();

    const estructurado = currentMode === 'exam' && !!bloquesExamenActivos;
    const agrupar = estructurado || navAgrupado;
    const hasta = questions.length - 1;   // todos los números visibles desde el inicio

    // Columnas según el total de preguntas, para que quepan en pantalla (con barra de desplazamiento si hace falta)
    const total = questions.length;
    const cols = total <= 24 ? 4 : total <= 60 ? 5 : 6;
    nav.dataset.cols = String(cols);
    nav.style.setProperty('--qn-cols', cols);

    let html = '', abierto = false, grupoActual = null;
    for (let i = 0; i <= hasta; i++) {
        const q = questions[i];
        if (agrupar && q._bloque !== grupoActual) {
            if (abierto) html += '</div>';
            grupoActual = q._bloque;
            let conteo = '';
            if (estructurado) {
                const idx = questions.map((x, k) => x._bloque === grupoActual ? k : -1).filter(k => k >= 0);
                conteo = `<em>${idx.filter(preguntaRespondida).length}/${idx.length}</em>`;
            }
            html += `<div class="qn-grupo"><span>${escHtml(grupoActual || '')}</span>${conteo}</div><div class="qn-grid">`;
            abierto = true;
        } else if (!agrupar && i === 0) {
            html += '<div class="qn-grid">'; abierto = true;
        }
        const clases = ['qn-num'];
        if (preguntaRespondida(i)) clases.push('resp');
        if (i === currentIndex) clases.push('actual');
        if (marcadas.has(i)) clases.push('marcada');
        html += `<button type="button" class="${clases.join(' ')}" data-i="${i}" aria-label="Pregunta ${i + 1}">${i + 1}</button>`;
    }
    if (abierto) html += '</div>';
    document.getElementById('quiz-nav-body').innerHTML = html;

    // Botón "Terminar intento…" solo en examen
    document.getElementById('quiz-nav-finish').classList.toggle('hidden', currentMode !== 'exam');

    // Botón "Marcar pregunta" (en la pantalla de la pregunta)
    const btnMarcar = document.getElementById('btn-marcar');
    if (btnMarcar) {
        btnMarcar.classList.remove('hidden');
        const m = marcadas.has(currentIndex);
        btnMarcar.classList.toggle('activa', m);
        btnMarcar.querySelector('i').className = m ? 'fas fa-flag' : 'far fa-flag';
        btnMarcar.querySelector('span').textContent = m ? 'Quitar marca' : 'Marcar pregunta';
    }

    // Mantener a la vista el número actual
    const actual = document.querySelector('#quiz-nav-body .qn-num.actual');
    if (actual && actual.scrollIntoView) actual.scrollIntoView({ block: 'nearest' });
}

function aplicarEstadoMinimizado(min) {
    const nav = document.getElementById('quiz-nav');
    nav.classList.toggle('min', min);
    const toggle = document.getElementById('quiz-nav-toggle');
    toggle.innerHTML = min ? '<i class="fas fa-list-ul"></i>' : '<i class="fas fa-xmark"></i>';
    toggle.setAttribute('aria-label', min ? 'Mostrar navegación' : 'Ocultar navegación');
}

(function conectarNavegador() {
    let guardado = null;
    try { guardado = localStorage.getItem(CLAVE_NAV_MIN); } catch (e) { /* sin almacenamiento */ }
    aplicarEstadoMinimizado(guardado === null ? window.innerWidth < 1240 : guardado === '1');

    document.getElementById('quiz-nav-toggle').onclick = () => {
        const min = !document.getElementById('quiz-nav').classList.contains('min');
        aplicarEstadoMinimizado(min);
        try { localStorage.setItem(CLAVE_NAV_MIN, min ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    };

    document.getElementById('quiz-nav-body').addEventListener('click', (e) => {
        const b = e.target.closest('.qn-num');
        if (!b) return;
        const i = parseInt(b.dataset.i, 10);
        if (isNaN(i) || i === currentIndex || i >= questions.length) return;
        currentIndex = i;
        renderQuestion();
        guardarAvanceAutomatico();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    // El botón "Marcar pregunta" vive dentro de #quiz-screen (que se reconstruye), por eso se delega
    document.addEventListener('click', (e) => {
        if (!e.target.closest('#btn-marcar') || !questions.length) return;
        if (marcadas.has(currentIndex)) marcadas.delete(currentIndex); else marcadas.add(currentIndex);
        actualizarNavegador();
    });

    document.getElementById('quiz-nav-finish').onclick = () => {
        if (currentMode !== 'exam' || !questions.length) return;
        const sinResp = questions.filter((q, i) => !preguntaRespondida(i)).length;
        const marc = marcadas.size;
        const partes = [];
        if (sinResp) partes.push(`<strong>${sinResp}</strong> pregunta${sinResp !== 1 ? 's' : ''} sin responder`);
        if (marc) partes.push(`<strong>${marc}</strong> marcada${marc !== 1 ? 's' : ''} para revisar`);
        Swal.fire({
            icon: 'question', title: '¿Terminar el intento?',
            html: partes.length ? `Tiene ${partes.join(' y ')}.` : 'Ha respondido todas las preguntas.',
            showCancelButton: true, confirmButtonText: 'Sí, terminar', cancelButtonText: 'Seguir revisando', confirmButtonColor: '#1a73e8'
        }).then(r => { if (r.isConfirmed) finalizarExamen(); });
    };
})();

// 8. TIMER
function startTimer(restanteInicial) {
    const display = document.getElementById('timer-display');
    const label = document.getElementById('timer-label');

    if (tiempoLimiteSegundos > 0) {
        tiempoRestante = restanteInicial > 0 ? restanteInicial : tiempoLimiteSegundos;
        label.style.display = 'block';
        label.textContent = 'Tiempo restante';
        display.style.display = 'block';
        display.style.color = '#1a73e8';

        function actualizarDisplay() {
            const min = Math.floor(tiempoRestante / 60), seg = tiempoRestante % 60;
            display.textContent = `${String(min).padStart(2,'0')}:${String(seg).padStart(2,'0')}`;
            if (tiempoRestante <= 60) {
                display.style.color = '#ea4335';
                display.style.opacity = tiempoRestante % 2 === 0 ? '0.4' : '1';
            } else if (tiempoRestante <= 300) {
                display.style.color = '#f29900';
                display.style.opacity = '1';
            } else {
                display.style.color = '#1a73e8';
                display.style.opacity = '1';
            }
        }

        actualizarDisplay();

        timerInterval = setInterval(() => {
            tiempoRestante--;
            actualizarDisplay();

            if (tiempoRestante === 300) {
                Swal.fire({ icon:'warning', title:'⏳ 5 minutos restantes', text:'Ve terminando tus respuestas.', timer:3000, showConfirmButton:false, toast:true, position:'top-end' });
            } else if (tiempoRestante === 60) {
                Swal.fire({ icon:'error', title:'🚨 ¡1 minuto!', text:'El tiempo está por agotarse.', timer:3000, showConfirmButton:false, toast:true, position:'top-end' });
            } else if (tiempoRestante <= 0) {
                clearInterval(timerInterval);
                display.textContent = '00:00';
                display.style.opacity = '1';
                Swal.fire({
                    icon:'error', title:'⏰ ¡Tiempo agotado!',
                    text:'El tiempo límite ha terminado. Se enviarán tus respuestas automáticamente.',
                    confirmButtonColor:'#ea4335', confirmButtonText:'Ver resultados',
                    allowOutsideClick:false, allowEscapeKey:false
                }).then(() => finalizarExamen());
            }
        }, 1000);

    } else {
        label.style.display = 'none';
        display.style.display = 'none';
    }
}

function stopTimer() {
    if (timerInterval) clearInterval(timerInterval);
}

// 9. GUARDADO AUTOMÁTICO (modo estudio): índice, orden de preguntas, respuestas y marcas
function respuestasComoMapa() {
    const m = {};
    selectedAnswers.forEach((v, i) => {
        if (v === null || v === undefined) return;
        if (Array.isArray(v) && v.every(x => x === null || x === undefined)) return;
        m[i] = v;
    });
    return JSON.parse(JSON.stringify(m));   // sin "undefined" (Firestore no lo admite)
}

function reconstruirDesdeAvance(d, bancoPorId) {
    if (!d || !Array.isArray(d.orden) || !d.orden.length) return null;
    const lista = [];
    for (const id of d.orden) { const q = bancoPorId.get(id); if (!q) return null; lista.push(q); }
    if (d.agrupado && Array.isArray(d.bl)) lista.forEach((q, i) => { q._bloque = d.bl[i] || 'Otras materias'; });
    return lista;
}

let relojGuardadoAvance = null;
function guardarAvanceAutomatico() {
    clearTimeout(relojGuardadoAvance);
    if (currentMode === "study" && currentUserEmail && !sinGuardarAvance && questions.length && !enPantallaResultados) {
        return setDoc(doc(db, "progreso_estudio", `${currentUserEmail}_${currentMateria}`), {
            indice: currentIndex, materia: currentMateria, usuario: currentUserEmail,
            orden: questions.map(q => q.id), respuestas: respuestasComoMapa(), marcadas: [...marcadas],
            agrupado: !!navAgrupado, bl: navAgrupado ? questions.map(q => q._bloque || '') : [],
            actualizado: serverTimestamp()
        }).catch(e => console.warn("No se pudo guardar progreso:", e));
    }
    return Promise.resolve();
}
// Guardado diferido: cada vez que cambia una respuesta o una marca (no solo al cambiar de pregunta)
function programarGuardadoAvance() {
    if (currentMode !== "study" || sinGuardarAvance || enPantallaResultados) return;
    clearTimeout(relojGuardadoAvance);
    relojGuardadoAvance = setTimeout(guardarAvanceAutomatico, 1200);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') guardarAvanceAutomatico(); });

// 10. CERRAR SESIÓN
document.getElementById('btn-logout').onclick = () => {
    Swal.fire({
        title: 'Cerrar Sesión',
        text: currentMode === "study" ? "Tu progreso ha sido guardado y podrás continuar más tarde." : "¿Estás seguro?",
        icon: 'question', showCancelButton: true,
        cancelButtonText: 'Cancelar', confirmButtonColor: '#1a73e8', confirmButtonText: 'Aceptar'
    }).then((result) => {
        if (result.isConfirmed) { stopTimer(); Facial.detener(); Promise.resolve(guardarAvanceAutomatico()).finally(() => registrarAcceso('cierre_sesion').finally(() => signOut(auth).then(() => location.reload()))); }
    });
};

document.getElementById('btn-header-return').onclick = pedirVolverAlMenu;

// ================================================================
// VOLVER AL MENÚ SIN RECARGAR LA PÁGINA
// La sesión de Google se mantiene: solo "Cerrar Sesión" la termina.
// ================================================================
// Estructura original de la pantalla del quiz (la pantalla de resultados la reemplaza)
const QUIZ_SCREEN_HTML_ORIGINAL = document.getElementById('quiz-screen').innerHTML;

// ================================================================
// FONDO DE LA PANTALLA DE ACCESO (editable por el administrador)
// Lectura pública en Firestore (config_app/apariencia): se necesita antes de iniciar sesión.
// ================================================================
const CLAVE_FONDO_AUTH = 'qz_fondo_auth';

function aplicarFondoAuth(dataUrl) {
    const bg = document.getElementById('auth-bg');
    if (bg && dataUrl) bg.style.backgroundImage = `url("${dataUrl}")`;
}

async function cargarFondoAuth() {
    let cache = null;
    try { cache = JSON.parse(localStorage.getItem(CLAVE_FONDO_AUTH) || 'null'); } catch (e) { /* sin caché */ }
    if (cache && cache.d) aplicarFondoAuth(cache.d);   // se ve al instante mientras se confirma la versión

    try {
        const cfg = await getDoc(doc(db, 'config_app', 'apariencia'));
        const v = cfg.exists() ? cfg.data().fondo_v : null;
        if (!v) {   // sin imagen personalizada: queda el fondo por defecto del CSS
            if (cache) { try { localStorage.removeItem(CLAVE_FONDO_AUTH); } catch (e) { /* nada que hacer */ } }
            return;
        }
        if (cache && cache.v === v) return;   // ya está aplicada
        const r = await getDoc(doc(db, 'config_app', 'apariencia', 'recursos', 'fondo'));
        if (r.exists() && r.data().dataUrl) {
            aplicarFondoAuth(r.data().dataUrl);
            try { localStorage.setItem(CLAVE_FONDO_AUTH, JSON.stringify({ v, d: r.data().dataUrl })); } catch (e) { /* sin espacio */ }
        }
    } catch (e) { console.warn('No se pudo cargar el fondo de la pantalla de acceso:', e); }
}
cargarFondoAuth();
window.cargarFondoAuth = cargarFondoAuth;

// Foto de perfil de Google en el saludo del menú, con iniciales de respaldo si no hay foto o falla la carga
function iniciales(texto) {
    const partes = String(texto || '').trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return '?';
    const a = partes[0][0] || '';
    const b = partes.length > 1 ? (partes[1][0] || '') : '';
    return (a + b).toUpperCase() || '?';
}
// Iniciales de primer nombre + primer apellido (ej. "KATTY ELIZABETH HOLGUIN BRITO" → "KH").
// Con 4 o más palabras: 1.ª y 3.ª; con 2 o 3 palabras: 1.ª y 2.ª.
function inicialesNombreApellido(texto) {
    const partes = String(texto || '').split('@')[0].trim().split(/\s+/).filter(Boolean);
    if (partes.length === 0) return '?';
    const a = partes[0][0] || '';
    const segunda = partes.length >= 4 ? partes[2] : partes[1];
    const b = segunda ? segunda[0] : '';
    return (a + b).toUpperCase() || '?';
}
window.inicialesNombreApellido = inicialesNombreApellido;

function actualizarAvatarUsuario(photoURL, nombreParaIniciales) {
    // Foto de perfil junto a las iniciales en el botón del encabezado
    const hImg = document.getElementById('header-avatar');
    if (hImg) {
        if (photoURL) {
            hImg.onerror = () => hImg.classList.add('hidden');
            hImg.onload = () => hImg.classList.remove('hidden');
            hImg.src = photoURL;
        } else {
            hImg.removeAttribute('src');
            hImg.classList.add('hidden');
        }
    }
    const img = document.getElementById('user-avatar');
    const fallback = document.getElementById('user-avatar-fallback');
    if (!img || !fallback) return;
    fallback.innerHTML = `<span>${escHtml(iniciales(nombreParaIniciales))}</span>`;
    if (photoURL) {
        img.onerror = () => { img.classList.add('hidden'); fallback.classList.remove('hidden'); };
        img.onload = () => { img.classList.remove('hidden'); fallback.classList.add('hidden'); };
        img.src = photoURL;
        img.alt = nombreParaIniciales || '';
    } else {
        img.removeAttribute('src');
        img.classList.add('hidden');
        fallback.classList.remove('hidden');
    }
}

window.actualizarAvatarUsuario = actualizarAvatarUsuario;
function ocultarPantallaCarga() {
    const carga = document.getElementById('loading-screen');
    if (carga) carga.classList.add('hidden');
}
// Plan B: si Firebase tarda demasiado en responder, se muestra el acceso con Google
setTimeout(() => {
    const carga = document.getElementById('loading-screen');
    if (carga && !carga.classList.contains('hidden')) {
        carga.classList.add('hidden');
        if (!currentUserEmail) { document.getElementById('auth-screen').classList.remove('hidden'); document.body.classList.add('auth-mode'); }
    }
}, 8000);

// true mientras el popup de Google está abierto (no se debe recargar en ese momento)
function iniciandoSesion() {
    return !document.getElementById('auth-screen').classList.contains('hidden')
        && document.getElementById('btn-login').disabled;
}

function hayQuizActivo() {
    return !document.getElementById('quiz-screen').classList.contains('hidden');
}

// Recarga la lista de materias y los datos de las tarjetas (forzar = ignorar la caché de conteos)
async function refrescarListaMaterias(forzar = false) {
    if (forzar) { try { sessionStorage.removeItem(CLAVE_CONTEOS); } catch (e) { /* sin caché */ } }
    await cargarMaterias();
}

// Pide confirmación (si hay avance que perder) y vuelve al menú. La usan el botón rojo de cada
// pregunta y el botón "Volver al Menú" del encabezado, que queda siempre visible.
function pedirVolverAlMenu() {
    if (enPantallaResultados) { volverAlMenu(); return; }   // ya terminó: no hay nada que perder
    Swal.fire({
        title: '¿Volver al menú?',
        text: currentMode === "study" ? 'Tu progreso se guardará automáticamente.' : 'Perderás el progreso de este examen.',
        icon: 'warning', showCancelButton: true,
        confirmButtonColor: '#1a73e8', confirmButtonText: 'Sí, volver', cancelButtonText: 'Cancelar'
    }).then((res) => { if (res.isConfirmed) { stopTimer(); guardarAvanceAutomatico(); volverAlMenu(); } });
}
window.pedirVolverAlMenu = pedirVolverAlMenu;

function volverAlMenu() {
    stopTimer();
    Facial.detener();
    enPantallaResultados = false;
    if (hayQuizActivo()) notificarExamenTerminado();

    // Limpiar el intento en curso
    questions = []; selectedAnswers = []; currentIndex = 0;
    currentMateria = ""; currentMode = ""; tiempoRestante = 0;
    seleccionTemporalMultiple = [];
    bloquesExamenActivos = null; navAgrupado = false; marcadas = new Set(); maxVisitado = 0; sinGuardarAvance = false;
    intentoRegistrado = false;
    actualizarNavegador();
    if (typeof ocultarZoomImagen === 'function') ocultarZoomImagen();

    // Restaurar la pantalla del quiz y mostrar el menú
    const quizScreen = document.getElementById('quiz-screen');
    quizScreen.innerHTML = QUIZ_SCREEN_HTML_ORIGINAL;
    quizScreen.classList.add('hidden');
    document.getElementById('btn-header-return').classList.add('hidden');
    document.getElementById('setup-screen').classList.remove('hidden');
    document.getElementById('update-banner').classList.add('hidden');
    window.scrollTo(0, 0);

    // Tarjetas al día (el avance del modo Estudio acaba de cambiar) y sin panel abierto
    cerrarPanelMateria();
    cargarMaterias();

    // Si había una versión nueva esperando, se aplica ahora que no hay examen en curso
    if (actualizacionPendiente) programarActualizacion();
}
window.volverAlMenu = volverAlMenu;

// ================================================================
// ACTUALIZACIÓN AUTOMÁTICA + BOTÓN "ACTUALIZAR"
// Cada 5 minutos (y al volver a la pestaña) se compara la versión publicada
// de index.html, script.js y style.css con la que se cargó. Si cambió:
//   · en cualquier pantalla → se actualiza sola y vuelve a la misma pregunta/sección
//     (el avance, las respuestas y el tiempo restante se guardan antes de recargar).
// Las preguntas y materias se leen de Firestore, por lo que siempre están al día.
// ================================================================
const ARCHIVOS_APP = ['index.html', 'script.js', 'style.css', 'falladas.js'];
const INTERVALO_REVISION_MS = 5 * 60 * 1000;
let firmaAppCargada = null;
let actualizacionPendiente = false;
let ultimaRevision = Date.now();

async function obtenerFirmaApp() {
    // Se compara el CONTENIDO (no las cabeceras): los servidores de GitHub Pages a veces devuelven
    // fechas/ETag distintos para el mismo archivo y eso producía avisos de "nueva versión" falsos.
    const partes = await Promise.all(ARCHIVOS_APP.map(async (archivo) => {
        const r = await fetch(archivo + '?_=' + Date.now(), { cache: 'no-store' });
        if (!r.ok) throw new Error(`${archivo}: HTTP ${r.status}`);
        const txt = await r.text();
        let h = 0;
        for (let k = 0; k < txt.length; k++) h = (h * 31 + txt.charCodeAt(k)) | 0;
        return `${archivo}|${txt.length}|${h}`;
    }));
    return partes.join('||');
}

// Devuelve 'nueva', 'igual' o 'error'
async function comprobarActualizacion() {
    ultimaRevision = Date.now();
    let firma;
    try { firma = await obtenerFirmaApp(); }
    catch (e) { console.warn('No se pudo comprobar actualizaciones:', e); return 'error'; }
    if (firmaAppCargada === null) { firmaAppCargada = firma; return 'igual'; }
    if (firma === firmaAppCargada) return 'igual';
    // Posible versión nueva: se confirma con una segunda lectura para descartar respuestas inconsistentes del servidor
    await new Promise(r => setTimeout(r, 4000));
    try {
        const firma2 = await obtenerFirmaApp();
        return firma2 === firma ? 'nueva' : 'igual';
    } catch (e) { return 'error'; }
}

// Descarga la versión nueva saltándose la caché del navegador y recarga (la sesión se conserva)
async function aplicarActualizacion() {
    try {
        sessionStorage.setItem('ultima_actualizacion', String(Date.now()));
        await Promise.all(ARCHIVOS_APP.map(a => fetch(a, { cache: 'reload' })));
    } catch (e) { console.warn('No se pudo precargar la versión nueva:', e); }
    location.reload();
}

// Guarda dónde está la persona (pregunta, respuestas, tiempo, sección) para volver exactamente ahí tras recargar
function guardarInstantanea() {
    try {
        if (hayQuizActivo() && !enPantallaResultados && currentMode && questions.length) {
            sessionStorage.setItem('qz_reanudar', JSON.stringify({
                t: Date.now(), email: currentUserEmail, materia: currentMateria, modo: currentMode,
                ids: questions.map(q => q.id), bl: questions.map(q => q._bloque || ''),
                resp: respuestasComoMapa(), indice: currentIndex, marcadas: [...marcadas], maxVisitado,
                agrupado: !!navAgrupado, sinGuardar: !!sinGuardarAvance, bloques: !!bloquesExamenActivos,
                limite: tiempoLimiteSegundos, restante: tiempoRestante
            }));
        } else if (vistaActual && vistaActual !== 'materias') {
            sessionStorage.setItem('qz_reanudar', JSON.stringify({ t: Date.now(), email: currentUserEmail, vista: vistaActual }));
        }
    } catch (e) { console.warn('No se pudo guardar el punto de retorno:', e); }
}

async function actualizarConservando() {
    stopTimer();
    if (currentMode === 'study') { try { await Promise.race([guardarAvanceAutomatico(), new Promise(r => setTimeout(r, 3000))]); } catch (e) { /* sigue */ } }
    guardarInstantanea();
    await aplicarActualizacion();
}

function programarActualizacion() {
    const enQuiz = hayQuizActivo();
    Swal.fire({ toast: true, position: 'top-end', icon: 'info', title: 'Actualizando…',
                text: enQuiz ? 'Volverá a la misma pregunta en un momento.' : 'Se aplica una versión nueva.', timer: 1800, showConfirmButton: false });
    setTimeout(actualizarConservando, 1500);
}

// Después de recargar por una actualización: vuelve a la misma pregunta / sección en que estaba
async function reanudarSiCorresponde() {
    let sn = null;
    try { sn = JSON.parse(sessionStorage.getItem('qz_reanudar') || 'null'); sessionStorage.removeItem('qz_reanudar'); } catch (e) { return; }
    if (!sn || sn.email !== currentUserEmail || Date.now() - sn.t > 5 * 60 * 1000) return;
    if (sn.vista) { try { mostrarVista(sn.vista); } catch (e) { /* queda en el menú */ } return; }
    try {
        const snap = await getDocs(collection(db, `bancos_preguntas/${sn.materia}/preguntas`));
        const porId = new Map(snap.docs.map(d => [d.id, { id: d.id, ...d.data() }]));
        falladas = await leerFalladas(sn.materia);
        contadasIntento = new Set(Object.keys(sn.resp || {}).map(k => sn.ids[Number(k)])); falladasSesion = 0;
        const lista = [];
        for (const id of sn.ids) { const q = porId.get(id); if (!q) return; lista.push(q); }   // si el banco cambió, queda en el menú
        lista.forEach((q, i) => { if (sn.bl[i]) q._bloque = sn.bl[i]; });

        currentMateria = sn.materia; currentMode = sn.modo;
        questions = lista;
        selectedAnswers = new Array(lista.length).fill(null);
        Object.entries(sn.resp || {}).forEach(([k, v]) => { const i = Number(k); if (i >= 0 && i < lista.length) selectedAnswers[i] = v; });
        marcadas = new Set(sn.marcadas || []); maxVisitado = sn.maxVisitado || 0;
        navAgrupado = !!sn.agrupado; sinGuardarAvance = !!sn.sinGuardar;
        bloquesExamenActivos = sn.bloques ? obtenerBloquesMateria(materiasMenu.find(x => x.id === currentMateria)) : null;
        currentIndex = Math.min(sn.indice || 0, lista.length - 1);
        tiempoLimiteSegundos = sn.limite || 0;

        const ctx = { modo: currentMode === 'exam' ? 'examen' : 'estudio', materiaId: currentMateria,
            materia: (materiasMenu.find(m => m.id === currentMateria) || {}).nombre || currentMateria };
        if (Facial.activa() && !(await Facial.antesDeActividad(ctx))) return;

        intentoRegistrado = false;
        startTimer(sn.restante);
        notificarExamenIniciado();
        document.getElementById('setup-screen').classList.add('hidden');
        document.body.style.overflow = '';
        document.getElementById('quiz-screen').classList.remove('hidden');
        registrarAcceso('examen_iniciado', { materia: currentMateria, modo: currentMode, detalle: `${lista.length} preguntas (reanudado tras actualizar)` });
        if (Facial.activa()) Facial.iniciarVigilancia(ctx);
        enPantallaResultados = false;
        document.getElementById('btn-header-return').classList.remove('hidden');
        renderQuestion();
    } catch (e) { console.warn('No se pudo reanudar tras actualizar:', e); }
}

// ¿Es seguro recargar ahora? No durante un inicio de sesión, una verificación facial, un diálogo abierto,
// los resultados de un examen ni una batalla en curso.
function puedeActualizarAhora() {
    if (iniciandoSesion() || Swal.isVisible()) return false;
    const fx = document.getElementById('pantalla-facial');
    if (fx && !fx.classList.contains('hidden') && fx.children.length) return false;
    if (enPantallaResultados) return false;
    if (vistaActual === 'batallas' && modBatallas && modBatallas.activa()) return false;
    return true;
}

async function revisionAutomatica() {
    if (document.visibilityState !== 'visible') return;
    const estado = await comprobarActualizacion();
    if (estado === 'nueva') {
        const recienActualizado = Date.now() - Number(sessionStorage.getItem('ultima_actualizacion') || 0) < 60000;
        if (recienActualizado) return;                       // evita bucles de recarga
        actualizacionPendiente = true;
        if (puedeActualizarAhora()) programarActualizacion();   // en cualquier pantalla: se actualiza y vuelve a donde estaba
        else setTimeout(() => { if (actualizacionPendiente && puedeActualizarAhora()) programarActualizacion(); }, 20000);
    } else if (estado === 'igual' && !hayQuizActivo()) {
        // En el menú: mantener la lista de materias al día (sin molestar si el panel de inicio está abierto)
        const enMenu = !document.getElementById('setup-screen').classList.contains('hidden');
        if (enMenu && !panelMateriaAbierto()) refrescarListaMaterias();
        if (!currentUserEmail) cargarFondoAuth();   // pantalla de acceso: por si el administrador cambió la imagen
    }
}

async function accionBotonActualizar() {
    const icono = document.querySelector('#btn-actualizar i');
    if (icono) icono.classList.add('fa-spin');
    const estado = actualizacionPendiente ? 'nueva' : await comprobarActualizacion();
    if (icono) icono.classList.remove('fa-spin');

    if (estado === 'error') {
        Swal.fire({ icon: 'info', title: 'No se pudo comprobar', text: 'Revise su conexión a Internet e intente de nuevo.', confirmButtonColor: '#1a73e8' });
        return;
    }
    if (estado === 'nueva') {
        const enQuiz = hayQuizActivo();
        const r = await Swal.fire({
            icon: 'info', title: 'Nueva versión disponible',
            text: enQuiz ? 'Se recargará la página y volverá a esta misma pregunta, con sus respuestas.' : 'Se recargará la página para aplicarla. Su sesión se mantiene.',
            showCancelButton: true, confirmButtonText: 'Actualizar ahora', cancelButtonText: 'Más tarde', confirmButtonColor: '#1a73e8'
        });
        if (r.isConfirmed) await actualizarConservando();
        return;
    }
    if (!hayQuizActivo()) await refrescarListaMaterias(true);
    Swal.fire({ toast: true, position: 'top-end', icon: 'success', title: 'Ya tiene la versión más reciente', timer: 2500, showConfirmButton: false });
}

document.getElementById('btn-actualizar').onclick = accionBotonActualizar;

// Menú de usuario del encabezado
(function conectarMenuUsuario(){
    const menu = document.getElementById('user-menu'), btn = document.getElementById('user-menu-btn');
    if (!menu || !btn) return;
    const cerrar = () => { menu.classList.remove('abierto'); btn.setAttribute('aria-expanded','false'); };
    btn.addEventListener('click', e => { e.stopPropagation(); const a = menu.classList.toggle('abierto'); btn.setAttribute('aria-expanded', a ? 'true' : 'false'); });
    document.addEventListener('click', e => { if (!menu.contains(e.target)) cerrar(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrar(); });
    menu.querySelectorAll('.um-item').forEach(i => i.addEventListener('click', cerrar));
})();

document.getElementById('btn-banner-actualizar').onclick = accionBotonActualizar;

// Versión con la que se cargó esta página (línea base para detectar cambios)
obtenerFirmaApp().then(f => { if (firmaAppCargada === null) firmaAppCargada = f; }).catch(() => {});
setInterval(revisionAutomatica, INTERVALO_REVISION_MS);
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - ultimaRevision > 60000) revisionAutomatica();
});
window.addEventListener('online', revisionAutomatica);

// ================================================================
// PESTAÑAS SUPERIORES + MODO OSCURO
// La barra solo cambia de vista (Materias / Historial); no toca la lógica de las materias.
// ================================================================
let vistaActual = 'materias';

function configurarPestanasSuperiores(esAdmin) {
    document.getElementById('top-tabs').classList.remove('hidden');
    document.getElementById('tab-historial').classList.toggle('hidden', !esAdmin);
    document.getElementById('tab-admin').classList.toggle('hidden', !esAdmin);
    mostrarVista('materias');
}
function ocultarPestanasSuperiores() {
    document.getElementById('top-tabs').classList.add('hidden');
    document.getElementById('historial-screen').classList.add('hidden');
    document.getElementById('batallas-screen').classList.add('hidden');
    vistaActual = 'materias';
}

// Puente para el módulo de batallas (batallas.js se carga solo al abrir esa pestaña)
window.QZ = {
    get db() { return db; },
    usuario: () => ({ email: currentUserEmail, nombre: currentUserName, esAdmin: esAdminActual }),
    materias: () => materiasMenu,
    filtrar: (materiaId, lista) => soloDelExamen(lista, obtenerBloquesMateria(materiasMenu.find(m => m.id === materiaId))),
    acceso: (tipo, detalle) => registrarAcceso(tipo, detalle),
    // Comprobación facial antes de un juego; mientras dure, la vigilancia continua queda activa
    puerta: async (ctx) => {
        if (!Facial.activa()) return true;
        const ok = await Facial.antesDeActividad(ctx);
        if (!ok) return false;
        Facial.iniciarVigilancia(ctx);
        vigilarFinDeJuego();
        return true;
    }
};
let relojJuego = null;
function vigilarFinDeJuego() {
    clearInterval(relojJuego);
    let vioActiva = false, espera = 0;
    relojJuego = setInterval(() => {
        const activa = !!(modBatallas && modBatallas.activa());
        if (activa) { vioActiva = true; espera = 0; return; }
        if (vioActiva || ++espera > 60) { clearInterval(relojJuego); Facial.detener(); }   // el juego terminó (o nunca llegó a empezar)
    }, 1500);
}
let modBatallas = null;
async function cargarBatallas() {
    if (!modBatallas) modBatallas = await import('./juegos.js');
    return modBatallas;
}

function mostrarVista(vista) {
    if (vista === 'historial' && !esAdminActual) vista = 'materias';   // solo administradores
    if (hayQuizActivo()) return;                                                         // en un examen/estudio no se cambia de vista
    if (vistaActual === 'batallas' && vista !== 'batallas') {
        if (modBatallas && modBatallas.activa()) {                                       // no se sale en medio de una batalla
            Swal.fire({ icon: 'info', title: 'Juego en curso', text: 'Termina el juego o pulsa Salir antes de cambiar de sección.', confirmButtonColor: '#1a73e8' });
            return;
        }
        if (modBatallas) modBatallas.cerrar();
    }
    vistaActual = vista;
    document.getElementById('setup-screen').classList.toggle('hidden', vista !== 'materias');
    document.getElementById('batallas-screen').classList.toggle('hidden', vista !== 'batallas');
    document.getElementById('historial-screen').classList.toggle('hidden', vista !== 'historial');
    if (vista === 'batallas') {
        cargarBatallas().then(m => m.abrir(window.QZ)).catch(e => {
            console.error('Batallas:', e);
            document.getElementById('batallas-screen').innerHTML = '<p style="padding:24px;text-align:center">No se pudo cargar la sección de juegos. Recarga la página e inténtalo de nuevo.</p>';
        });
    }
    document.querySelectorAll('#top-tabs .top-tab[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === vista));
    if (vista === 'historial') abrirHistorial();
    window.scrollTo(0, 0);
}

document.getElementById('top-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.top-tab[data-view]');
    if (b) mostrarVista(b.dataset.view);
});

(function conectarTema() {
    const btn = document.getElementById('btn-tema');
    const pintar = () => {
        const oscuro = document.body.classList.contains('dark');
        btn.innerHTML = oscuro ? '<i class="fas fa-sun"></i>' : '<i class="fas fa-moon"></i>';
        btn.title = oscuro ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro';
    };
    pintar();
    btn.onclick = () => {
        const oscuro = document.body.classList.toggle('dark');
        try { localStorage.setItem('qz_tema', oscuro ? 'dark' : 'light'); } catch (e) { /* sin almacenamiento */ }
        registrarAcceso('cambio_tema', { detalle: oscuro ? 'Modo oscuro' : 'Modo claro' });
        pintar();
    };
})();

// ================================================================
// HISTORIAL DE EVALUACIONES
// Cada examen terminado se guarda en la colección "historial_intentos".
// Solo la administradora ve la pestaña (reglas de Firestore: ver README).
// ================================================================
const UMBRAL_APROBADO = 70;            // % mínimo para "Aprobado" (el mismo umbral del color del resultado)
const COLECCION_HISTORIAL = 'historial_intentos';
let intentoRegistrado = false;         // evita guardar dos veces el mismo examen

function duracionExamenSegundos() {
    if (tiempoLimiteSegundos > 0) return Math.max(0, tiempoLimiteSegundos - tiempoRestante);
    const m = (document.getElementById('timer-display')?.textContent || '').match(/^(\d+):(\d{2})$/);
    return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0;
}

// Guarda el resultado de un examen terminado. Nunca interrumpe el examen si algo falla.
async function registrarIntentoExamen(correctas, porcentaje) {
    if (intentoRegistrado || currentMode !== 'exam' || !currentUserEmail) return;
    intentoRegistrado = true;
    try {
        const mat = materiasMenu.find(m => m.id === currentMateria);
        await addDoc(collection(db, COLECCION_HISTORIAL), {
            email: currentUserEmail,
            nombre: currentUserName || currentUserEmail,
            materiaId: currentMateria,
            materia: mat ? mat.nombre : currentMateria,
            modo: 'examen',
            correctas,
            total: questions.length,
            porcentaje,
            aprobado: porcentaje >= UMBRAL_APROBADO,
            duracionSeg: duracionExamenSegundos(),
            fechaMs: Date.now(),
            fecha: serverTimestamp()
        });
    } catch (e) {
        console.warn('No se pudo guardar el historial del examen:', e);
    }
}

let histDatos = [];                    // todos los intentos leídos (más recientes primero)
let histAnulados = [];                 // intentos anulados por verificación de identidad (no cuentan en los promedios)
let histCargado = false;
let histTab = 'todos';            // alcance de la vista Exámenes: 'todos' | 'mio'
let histVista = 'resumen';        // resumen | examenes | estudiantes | materias
let histErrorCarga = '';

async function cargarHistorial(forzar) {
    if (histCargado && !forzar) return;
    const cont = document.getElementById('hist-contenido');
    cont.innerHTML = '<p class="hist-vacio"><i class="fas fa-spinner fa-spin"></i> Cargando historial…</p>';
    try {
        const snap = await getDocs(query(collection(db, COLECCION_HISTORIAL), orderBy('fechaMs', 'desc'), limit(2000)));
        const todos = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(r => r.modo !== 'batalla');   // las batallas no cuentan como exámenes
        histDatos = todos.filter(r => !r.anulado);            // los intentos anulados por verificación de identidad no entran en los promedios
        histAnulados = todos.filter(r => r.anulado);
        histErrorCarga = '';
        histCargado = true;
    } catch (e) {
        console.warn('No se pudo leer el historial:', e);
        histDatos = []; histAnulados = [];
        histErrorCarga = (e && e.code === 'permission-denied')
            ? 'Firestore no permite leer el historial todavía. Revise las reglas de seguridad (ver README).'
            : 'No se pudo cargar el historial. Intente de nuevo.';
    }
    pintarHistorial();
}

function abrirHistorial() { cargarHistorial(false); pintarHistorial(); }

function histFormatoFecha(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    return d.toLocaleDateString('es-EC', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' +
        d.toLocaleTimeString('es-EC', { hour: '2-digit', minute: '2-digit' });
}
function histFormatoDuracion(seg) {
    seg = Math.max(0, Math.round(seg || 0));
    return `${String(Math.floor(seg / 60)).padStart(2, '0')}:${String(seg % 60).padStart(2, '0')}`;
}
function histPct(n) { return `${(Math.round((n || 0) * 10) / 10).toFixed(1)}%`; }
function histClaseNota(p) { return p >= UMBRAL_APROBADO ? 'nota-ok' : p >= 50 ? 'nota-medio' : 'nota-mal'; }

// ---- Estado de filtros ----
let histMateria = '';                  // id de materia elegida en los chips ('' = todas)
const SEM_COLORES = { 5: '#0e7490', 6: '#2563eb', 7: '#4f46e5', 8: '#1d4ed8', 9: '#0284c7' };
const HIST_PASO = 12;
let histLimite = HIST_PASO;

function histColorMateria(id) {
    const m = materiasMenu.find(x => x.id === id);
    if (m && SEM_COLORES[Number(m.semestre)]) return SEM_COLORES[Number(m.semestre)];
    return '#2563eb';
}
function histIniciales(nombre) { return inicialesNombreApellido(nombre); }

// Intentos de la pestaña actual con los filtros aplicados
function histFiltrados() {
    const q = normalizarTexto(document.getElementById('hist-texto').value).trim();
    return histDatos.filter(r => {
        if (histTab === 'mio' && r.email !== currentUserEmail) return false;
        if (histMateria && r.materiaId !== histMateria) return false;
        if (q && !normalizarTexto(`${r.materia} ${r.nombre} ${r.email}`).includes(q)) return false;
        return true;
    });
}

// "hoy", "ayer", "hace 3 días" o la fecha corta
function histRelativo(ms) {
    const d0 = new Date(); d0.setHours(0, 0, 0, 0);
    const d1 = new Date(ms); d1.setHours(0, 0, 0, 0);
    const dias = Math.round((d0 - d1) / 86400000);
    if (dias <= 0) return 'hoy';
    if (dias === 1) return 'ayer';
    if (dias < 8) return `hace ${dias} días`;
    return new Date(ms).toLocaleDateString('es-EC', { day: 'numeric', month: 'short', year: 'numeric' });
}
function histTituloDia(ms) {
    const rel = histRelativo(ms);
    if (rel === 'hoy') return 'Hoy';
    if (rel === 'ayer') return 'Ayer';
    return new Date(ms).toLocaleDateString('es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
}

// Anillo de porcentaje (SVG)
function histAnillo(pct, tam, grosor) {
    const p = Math.max(0, Math.min(100, pct || 0));
    const r = (tam - grosor) / 2, c = 2 * Math.PI * r;
    return `<svg class="h-ring ${histClaseNota(p)}" width="${tam}" height="${tam}" viewBox="0 0 ${tam} ${tam}" aria-hidden="true">
        <circle class="h-ring-fondo" cx="${tam / 2}" cy="${tam / 2}" r="${r}" fill="none" stroke-width="${grosor}"/>
        <circle class="h-ring-valor" cx="${tam / 2}" cy="${tam / 2}" r="${r}" fill="none" stroke-width="${grosor}" stroke-linecap="round"
            stroke-dasharray="${(c * p / 100).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${tam / 2} ${tam / 2})"/>
    </svg>`;
}

// Gráfica de tendencia con los últimos exámenes (de antiguo a reciente)
function histTendencia(filas) {
    const pts = filas.slice(0, 14).reverse();
    if (pts.length < 2) return '<p class="h-tend-vacia">La tendencia aparece desde el segundo examen.</p>';
    const W = 300, H = 90, px = 8, py = 10;
    const x = i => px + (i * (W - 2 * px)) / (pts.length - 1);
    const y = v => H - py - (Math.max(0, Math.min(100, v)) / 100) * (H - 2 * py);
    const linea = pts.map((r, i) => `${x(i).toFixed(1)},${y(r.porcentaje || 0).toFixed(1)}`).join(' ');
    const area = `${x(0).toFixed(1)},${H - py} ${linea} ${x(pts.length - 1).toFixed(1)},${H - py}`;
    const puntos = pts.map((r, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(r.porcentaje || 0).toFixed(1)}" r="3.4" class="h-tend-pt ${histClaseNota(r.porcentaje || 0)}"><title>${histPct(r.porcentaje)} · ${escHtml(r.materia || '')}</title></circle>`).join('');
    return `<svg class="h-tend" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Tendencia de los últimos exámenes">
        <line x1="${px}" x2="${W - px}" y1="${y(UMBRAL_APROBADO)}" y2="${y(UMBRAL_APROBADO)}" class="h-tend-meta"/>
        <polygon points="${area}" class="h-tend-area"/>
        <polyline points="${linea}" class="h-tend-linea" fill="none"/>
        ${puntos}
    </svg><div class="h-tend-leyenda"><span>${pts.length} últimos</span><span class="h-meta-txt">- - meta ${UMBRAL_APROBADO}%</span></div>`;
}

function histHtmlResumen(filas, titulo) {
    const n = filas.length;
    if (!n) return '';
    const prom = filas.reduce((a, r) => a + (r.porcentaje || 0), 0) / n;
    const apr = filas.filter(r => (r.porcentaje || 0) >= UMBRAL_APROBADO).length;
    const mejor = Math.max(...filas.map(r => r.porcentaje || 0));
    const durProm = filas.reduce((a, r) => a + (r.duracionSeg || 0), 0) / n;
    const mini = (v, e) => `<div class="h-mini"><strong>${v}</strong><span>${e}</span></div>`;
    return `<section class="h-resumen">
        <div class="h-res-gauge">
            <div class="h-gauge">${histAnillo(prom, 132, 12)}<div class="h-gauge-txt"><b>${Math.round(prom)}<small>%</small></b></div></div>
            <div class="h-res-tit"><h3>${titulo}</h3><p>${n} examen${n !== 1 ? 'es' : ''} · ${apr} aprobado${apr !== 1 ? 's' : ''}</p></div>
        </div>
        <div class="h-res-tend">${histTendencia(filas)}</div>
        <div class="h-res-minis">
            ${mini(histPct((apr / n) * 100), 'Tasa de aprobación')}
            ${mini(histPct(mejor), 'Mejor nota')}
            ${mini(histFormatoDuracion(durProm), 'Duración media')}
        </div>
    </section>`;
}

// Fila de un intento (se abre para ver el detalle)
function histHtmlFila(r, mostrarEst) {
    const p = r.porcentaje || 0, ok = p >= UMBRAL_APROBADO, color = histColorMateria(r.materiaId);
    const incorrectas = Math.max(0, (r.total || 0) - (r.correctas || 0));
    return `<article class="h-fila" style="--mat:${color}">
        <button type="button" class="h-fila-cab" aria-expanded="false">
            ${mostrarEst ? `<span class="h-avatar">${escHtml(histIniciales(r.nombre || r.email))}</span>` : ''}
            <span class="h-fila-info">
                <strong>${escHtml(r.materia || r.materiaId)}</strong>
                <small>${mostrarEst ? escHtml(r.nombre || r.email) + ' · ' : ''}${r.correctas}/${r.total} correctas · ${histRelativo(r.fechaMs)}</small>
            </span>
            <span class="h-estado-txt ${ok ? 'ok' : 'mal'}">${ok ? 'Aprobado' : 'Reprobado'}</span>
            <span class="h-anillo">${histAnillo(p, 46, 5)}<b>${Math.round(p)}</b></span>
            <i class="fas fa-chevron-down h-chev"></i>
        </button>
        <div class="h-fila-det">
            <div class="h-det-barra"><i class="b-ok" style="width:${r.total ? (r.correctas / r.total) * 100 : 0}%"></i><i class="b-mal" style="width:${r.total ? (incorrectas / r.total) * 100 : 0}%"></i></div>
            <dl>
                <div><dt>Correctas</dt><dd>${r.correctas}</dd></div>
                <div><dt>Incorrectas o sin responder</dt><dd>${incorrectas}</dd></div>
                <div><dt>Nota</dt><dd>${histPct(p)}</dd></div>
                <div><dt>Duración</dt><dd>${histFormatoDuracion(r.duracionSeg)}</dd></div>
                <div><dt>Fecha</dt><dd>${histFormatoFecha(r.fechaMs)}</dd></div>
                <div><dt>Correo</dt><dd>${escHtml(r.email)}</dd></div>
            </dl>
        </div>
    </article>`;
}

function histHtmlLista(filas) {
    if (!filas.length) return '<p class="hist-vacio">Aún no hay exámenes que coincidan.</p>';
    const mostrarEst = histTab === 'todos';
    let html = '', dia = '';
    const visibles = filas.slice(0, histLimite);
    visibles.forEach(r => {
        const t = histTituloDia(r.fechaMs);
        if (t !== dia) { if (dia) html += '</div>'; dia = t; html += `<h4 class="h-dia">${escHtml(t.charAt(0).toUpperCase() + t.slice(1))}</h4><div class="h-grupo">`; }
        html += histHtmlFila(r, mostrarEst);
    });
    html += '</div>';
    if (filas.length > visibles.length) {
        const rest = filas.length - visibles.length;
        html += `<div class="h-mas"><button type="button" id="hist-mas" class="hist-btn">Mostrar más <em>(${rest} restantes)</em></button></div>`;
    } else if (filas.length > HIST_PASO) {
        html += `<p class="h-fin">Se muestran los ${filas.length} exámenes</p>`;
    }
    return html;
}

// Chips de materia con su cantidad de exámenes
function histPintarChips() {
    const cont = document.getElementById('hist-chips');
    const base = histDatos.filter(r => histTab !== 'mio' || r.email === currentUserEmail);
    const m = new Map();
    base.forEach(r => { const x = m.get(r.materiaId) || { n: 0, nombre: r.materia || r.materiaId }; x.n++; m.set(r.materiaId, x); });
    if (histMateria && !m.has(histMateria)) histMateria = '';
    if (m.size < 2) { cont.innerHTML = ''; return; }
    cont.innerHTML = `<button type="button" class="h-chip ${histMateria === '' ? 'active' : ''}" data-mat="">Todas <em>${base.length}</em></button>` +
        [...m].sort((a, b) => b[1].n - a[1].n).map(([id, x]) =>
            `<button type="button" class="h-chip ${histMateria === id ? 'active' : ''}" data-mat="${escHtml(id)}" style="--mat:${histColorMateria(id)}"><i></i>${escHtml(x.nombre)} <em>${x.n}</em></button>`).join('');
}

// Progreso: mapa de calor estudiante × materia + ranking
function histHtmlProgreso() {
    if (!histDatos.length) return '<p class="hist-vacio">Aún no hay exámenes registrados.</p>';
    const mats = new Map(), ests = new Map();
    histDatos.forEach(r => {
        mats.set(r.materiaId, r.materia || r.materiaId);
        if (!ests.has(r.email)) ests.set(r.email, { nombre: r.nombre || r.email, celdas: new Map(), suma: 0, n: 0, mejor: 0 });
        const e = ests.get(r.email);
        const c = e.celdas.get(r.materiaId) || { suma: 0, n: 0 };
        c.suma += r.porcentaje || 0; c.n++; e.celdas.set(r.materiaId, c);
        e.suma += r.porcentaje || 0; e.n++; e.mejor = Math.max(e.mejor, r.porcentaje || 0);
    });
    const listaMat = [...mats].sort((a, b) => String(a[1]).localeCompare(String(b[1])));
    const listaEst = [...ests].map(([email, e]) => ({ email, ...e, prom: e.suma / e.n })).sort((a, b) => b.prom - a.prom);
    const tono = p => { const t = Math.max(0, Math.min(100, p)); return `--t:${t}`; };

    const cab = listaMat.map(([id, nombre]) => `<div class="hm-col" style="--mat:${histColorMateria(id)}" title="${escHtml(nombre)}"><span>${escHtml(nombre)}</span></div>`).join('');
    const filas = listaEst.map(e => `<div class="hm-fila">
            <div class="hm-est"><span class="h-avatar sm">${escHtml(histIniciales(e.nombre))}</span><span><strong>${escHtml(e.nombre)}</strong><small>${e.n} examen${e.n !== 1 ? 'es' : ''}</small></span></div>
            ${listaMat.map(([id, nombre]) => {
                const c = e.celdas.get(id);
                if (!c) return '<div class="hm-celda vacia" title="Sin exámenes">·</div>';
                const pr = c.suma / c.n;
                return `<div class="hm-celda ${pr >= 58 ? 'claro' : ''}" style="${tono(pr)}" title="${escHtml(e.nombre)} · ${escHtml(nombre)}: ${histPct(pr)} (${c.n} examen${c.n !== 1 ? 'es' : ''})">${Math.round(pr)}</div>`;
            }).join('')}
        </div>`).join('');
    const pie = `<div class="hm-fila hm-total"><div class="hm-est"><strong>Promedio de la materia</strong></div>${listaMat.map(([id]) => {
        const xs = histDatos.filter(r => r.materiaId === id); const pr = xs.reduce((a, r) => a + (r.porcentaje || 0), 0) / xs.length;
        return `<div class="hm-celda ${pr >= 58 ? 'claro' : ''}" style="${tono(pr)}" title="${xs.length} exámenes">${Math.round(pr)}</div>`;
    }).join('')}</div>`;

    const ranking = listaEst.slice(0, 10).map((e, i) => `<li class="rk-item ${i < 3 ? 'rk-top rk-' + (i + 1) : ''}">
            <span class="rk-pos">${i + 1}</span>
            <span class="rk-nom"><strong>${escHtml(e.nombre)}</strong><small>${e.n} examen${e.n !== 1 ? 'es' : ''} · mejor ${histPct(e.mejor)}</small></span>
            <b class="${histClaseNota(e.prom)}">${histPct(e.prom)}</b>
        </li>`).join('');

    return `<div class="hist-prog-grid">
        <section class="hist-panel hm-panel">
            <h3><i class="fas fa-table-cells"></i> Quién va bien y en qué materia</h3>
            <p class="hist-nota">Promedio por estudiante y materia. Pase el cursor sobre una celda para ver el detalle.</p>
            <div class="hm-scroll"><div class="hm" style="--cols:${listaMat.length}">
                <div class="hm-fila hm-cab"><div class="hm-est"></div>${cab}</div>
                ${filas}${pie}
            </div></div>
            <div class="hm-leyenda"><span>0%</span><i></i><span>100%</span></div>
        </section>
        <section class="hist-panel">
            <h3><i class="fas fa-ranking-star"></i> Mejores promedios</h3>
            <ol class="rk">${ranking}</ol>
        </section>
    </div>`;
}

// Vista Estudiantes: una tarjeta por alumno
function histHtmlEstudiantes() {
    if (!histDatos.length) return '<p class="hist-vacio">Aún no hay exámenes registrados.</p>';
    const m = new Map();
    histDatos.forEach(r => {
        const e = m.get(r.email) || { email: r.email, nombre: r.nombre || r.email, n: 0, suma: 0, apr: 0, ultimo: 0 };
        e.n++; e.suma += r.porcentaje || 0; if ((r.porcentaje || 0) >= UMBRAL_APROBADO) e.apr++; e.ultimo = Math.max(e.ultimo, r.fechaMs || 0);
        m.set(r.email, e);
    });
    const lista = [...m.values()].map(e => ({ ...e, prom: e.suma / e.n })).sort((a, b) => b.prom - a.prom);
    return `<div class="est-grid">${lista.map(e => `<button type="button" class="est-card" data-est="${escHtml(e.email)}" title="Ver los exámenes de ${escHtml(e.nombre)}">
            <span class="h-anillo est-anillo">${histAnillo(e.prom, 64, 6)}<b>${Math.round(e.prom)}</b></span>
            <span class="est-info"><strong>${escHtml(e.nombre)}</strong>
                <small>${e.n} examen${e.n !== 1 ? 'es' : ''} · ${e.apr} aprobado${e.apr !== 1 ? 's' : ''}</small>
                <small>Último: ${histRelativo(e.ultimo)}</small></span>
            <i class="fas fa-chevron-right est-ir"></i>
        </button>`).join('')}</div>`;
}

// Vista Materias: promedio y aprobación por materia
function histHtmlMaterias() {
    if (!histDatos.length) return '<p class="hist-vacio">Aún no hay exámenes registrados.</p>';
    const m = new Map();
    histDatos.forEach(r => {
        const x = m.get(r.materiaId) || { id: r.materiaId, nombre: r.materia || r.materiaId, n: 0, suma: 0, apr: 0, est: new Set() };
        x.n++; x.suma += r.porcentaje || 0; if ((r.porcentaje || 0) >= UMBRAL_APROBADO) x.apr++; x.est.add(r.email);
        m.set(r.materiaId, x);
    });
    const lista = [...m.values()].map(x => ({ ...x, prom: x.suma / x.n })).sort((a, b) => b.prom - a.prom);
    return `<div class="mat-lista">${lista.map(x => `<button type="button" class="mat-fila" data-mat-ir="${escHtml(x.id)}" style="--mat:${histColorMateria(x.id)}">
            <span class="mat-info"><strong>${escHtml(x.nombre)}</strong>
                <small>${x.n} examen${x.n !== 1 ? 'es' : ''} · ${x.est.size} estudiante${x.est.size !== 1 ? 's' : ''} · aprobación ${histPct((x.apr / x.n) * 100)}</small></span>
            <span class="mat-barra"><i style="width:${Math.round(x.prom)}%"></i></span>
            <b class="mat-prom">${Math.round(x.prom)}<small>%</small></b>
            <i class="fas fa-chevron-right est-ir"></i>
        </button>`).join('')}</div>`;
}

// Aviso de intentos anulados por verificación de identidad (no entran en promedios ni en la lista)
function histHtmlAnulados() {
    const lista = histAnulados.filter(r => histTab !== 'mio' || r.email === currentUserEmail);
    if (!lista.length) return '';
    const n = lista.length;
    const filas = lista.slice(0, 6).map(r => `<li><b>${escHtml(r.nombre || r.email)}</b> · ${escHtml(r.materia || r.materiaId || '')} <span>${escHtml(histFormatoFecha(r.fechaMs))}</span></li>`).join('');
    return `<section class="h-anulados"><h4><i class="fas fa-user-lock"></i> ${n} intento${n !== 1 ? 's' : ''} anulado${n !== 1 ? 's' : ''} por verificación de identidad</h4>
        <p>No cuentan en los promedios. La captura y el detalle están en Admin → Verificación facial.</p><ul>${filas}</ul>${n > 6 ? `<small>y ${n - 6} más</small>` : ''}</section>`;
}

function pintarHistorial() {
    document.querySelectorAll('#historial-screen .hist-nav').forEach(b => b.classList.toggle('active', b.dataset.hview === histVista));
    document.querySelectorAll('#historial-screen .hist-alc').forEach(b => b.classList.toggle('active', b.dataset.alc === histTab));
    const esEx = histVista === 'examenes';
    document.getElementById('hist-filtros').classList.toggle('hidden', !esEx);

    const cont = document.getElementById('hist-contenido');
    const res = document.getElementById('hist-resumen');
    const chips = document.getElementById('hist-chips');
    if (histErrorCarga) { res.innerHTML = ''; chips.innerHTML = ''; cont.innerHTML = `<p class="hist-vacio hist-error"><i class="fas fa-triangle-exclamation"></i> ${escHtml(histErrorCarga)}</p>`; return; }
    if (!histCargado) return;

    if (histVista === 'resumen') {
        chips.innerHTML = '';
        res.innerHTML = histHtmlResumen(histDatos, 'Promedio general');
        cont.innerHTML = histHtmlAnulados() + histHtmlProgreso() + (histDatos.length ? '<div class="h-mas"><button type="button" class="hist-btn" data-hview-ir="examenes"><i class="fas fa-list-check"></i> <span>Ver todos los exámenes</span></button></div>' : '');
        return;
    }
    if (histVista === 'estudiantes') { chips.innerHTML = ''; res.innerHTML = ''; cont.innerHTML = histHtmlEstudiantes(); return; }
    if (histVista === 'materias') { chips.innerHTML = ''; res.innerHTML = ''; cont.innerHTML = histHtmlMaterias(); return; }

    histPintarChips();
    const filas = histFiltrados();
    res.innerHTML = histHtmlResumen(filas, histTab === 'mio' ? 'Su promedio' : 'Promedio de lo mostrado');
    cont.innerHTML = histHtmlAnulados() + histHtmlLista(filas);
}

// Exportar a Excel (.xlsx); si la librería no carga, se descarga un CSV
function cargarLibreriaXlsx() {
    return new Promise((resolve, reject) => {
        if (window.XLSX) return resolve(window.XLSX);
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
        s.onload = () => resolve(window.XLSX);
        s.onerror = () => reject(new Error('No se pudo cargar la librería de Excel'));
        document.head.appendChild(s);
    });
}
async function exportarHistorial() {
    const filas = histFiltrados();
    if (!filas.length) { Swal.fire({ icon: 'info', title: 'No hay datos para exportar', timer: 1800, showConfirmButton: false }); return; }
    const encabezado = ['Estudiante', 'Correo', 'Materia', 'Modo', 'Puntaje (%)', 'Correctas', 'Total', 'Fecha', 'Duración', 'Estado'];
    const datos = filas.map(r => [r.nombre || r.email, r.email, r.materia || r.materiaId, 'Examen', Math.round((r.porcentaje || 0) * 10) / 10,
        r.correctas, r.total, histFormatoFecha(r.fechaMs), histFormatoDuracion(r.duracionSeg), (r.porcentaje || 0) >= UMBRAL_APROBADO ? 'Aprobado' : 'Reprobado']);
    const nombreArchivo = `historial_${new Date().toISOString().slice(0, 10)}`;
    try {
        const X = await cargarLibreriaXlsx();
        const ws = X.utils.aoa_to_sheet([encabezado, ...datos]);
        ws['!cols'] = [28, 30, 38, 10, 12, 10, 8, 20, 10, 12].map(wch => ({ wch }));
        const wb = X.utils.book_new();
        X.utils.book_append_sheet(wb, ws, 'Historial');
        X.writeFile(wb, `${nombreArchivo}.xlsx`);
    } catch (e) {
        const csv = '﻿' + [encabezado, ...datos].map(f => f.map(v => `"${String(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        a.download = `${nombreArchivo}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
}

(function conectarHistorial() {
    const scr = document.getElementById('historial-screen');
    const ir = (vista) => { histVista = vista; histLimite = HIST_PASO; pintarHistorial(); window.scrollTo({ top: 0, behavior: 'smooth' }); };
    document.getElementById('hist-side').addEventListener('click', (e) => {
        const b = e.target.closest('.hist-nav');
        if (!b) return;
        if (b.dataset.hview === 'examenes') { histMateria = ''; document.getElementById('hist-texto').value = ''; }
        ir(b.dataset.hview);
    });
    scr.querySelector('.hist-alcance').addEventListener('click', (e) => {
        const b = e.target.closest('.hist-alc');
        if (!b) return;
        histTab = b.dataset.alc; histMateria = ''; histLimite = HIST_PASO; pintarHistorial();
    });
    document.getElementById('hist-chips').addEventListener('click', (e) => {
        const b = e.target.closest('.h-chip');
        if (!b) return;
        histMateria = b.dataset.mat || '';
        histLimite = HIST_PASO;
        pintarHistorial();
    });
    // abrir / cerrar el detalle de un intento
    document.getElementById('hist-contenido').addEventListener('click', (e) => {
        if (e.target.closest('#hist-mas')) { histLimite += HIST_PASO; pintarHistorial(); return; }
        const vi = e.target.closest('[data-hview-ir]');
        if (vi) { histMateria = ''; document.getElementById('hist-texto').value = ''; ir(vi.dataset.hviewIr); return; }
        const est = e.target.closest('[data-est]');
        if (est) { histTab = 'todos'; histMateria = ''; document.getElementById('hist-texto').value = est.dataset.est; ir('examenes'); return; }
        const mt = e.target.closest('[data-mat-ir]');
        if (mt) { histTab = 'todos'; histMateria = mt.dataset.matIr; document.getElementById('hist-texto').value = ''; ir('examenes'); return; }
        const cab = e.target.closest('.h-fila-cab');
        if (!cab) return;
        const fila = cab.closest('.h-fila');
        const abierta = fila.classList.toggle('abierta');
        cab.setAttribute('aria-expanded', abierta ? 'true' : 'false');
    });
    document.getElementById('hist-texto').addEventListener('input', () => { histLimite = HIST_PASO; pintarHistorial(); });
    document.getElementById('hist-limpiar').onclick = () => {
        document.getElementById('hist-texto').value = '';
        histMateria = '';
        histLimite = HIST_PASO;
        pintarHistorial();
    };
    document.getElementById('hist-exportar').onclick = exportarHistorial;
    document.getElementById('hist-refrescar').onclick = () => cargarHistorial(true);
})();

// ================================================================
// BOTÓN LOGIN — signInWithPopup (móvil y escritorio)
// browserLocalPersistence garantiza que la sesión se guarda en
// localStorage, no en cookies.
// FIX MÓVIL: se usa signInWithPopup también en móvil (antes era
// signInWithRedirect). El redirect dependía de que el navegador
// guardara estado temporal entre el dominio de la página y el
// authDomain de Firebase (dominio distinto); en Chrome de Android/iOS
// ese almacenamiento entre dominios puede bloquearse, y el usuario
// vuelve a la pantalla de Bienvenido sin haber iniciado sesión.
// signInWithPopup no depende de eso porque nunca sale del dominio
// de la página.
// ================================================================
document.getElementById('btn-login').onclick = () => {
    const btn = document.getElementById('btn-login');
    btn.disabled = true;
    btn.textContent = 'Conectando...';
    signInWithPopup(auth, provider).catch(err => {
        btn.disabled = false; btn.textContent = 'Acceder con Google';
        if (!['auth/popup-closed-by-user','auth/cancelled-popup-request'].includes(err.code)) {
            Swal.fire({ icon:'error', title:'Error al iniciar sesión', html:`Código: <code>${err.code}</code>`, confirmButtonText:'Entendido' });
        }
    });
};
