// ================================================================
// VERIFICACIÓN FACIAL DE QUIZELI
// - Registro guiado del rostro (una sola vez) con consentimiento.
// - Verificación con prueba de vida al entrar (cada vez que se abre la aplicación).
// - Comprobación rápida + captura al iniciar un examen, sesión de estudio o juego.
// - Vigilancia continua mientras dura la actividad; si la persona es otra se cierra la
//   sesión completa y se deja constancia en Auditoría.
// El motor (face-api.js + 3 modelos, ~7 MB) está dentro del proyecto (carpeta facial/) y solo se
// descarga cuando hace falta. De la persona se guarda un código numérico, no una foto de referencia.
// ================================================================
import * as L from './facial-logica.js';

let API = null;                 // puente con script.js
let AJ = { ...L.AJUSTES_DEFECTO };
let habilitado = false;         // ¿se exige verificación a este usuario en esta sesión?
let PERFIL = [];                // muestras del rostro registrado (Float32Array de 128)
let stream = null;
let motor = null;
let corrida = 0;                // se incrementa para cancelar bucles en marcha
let puertaEnCurso = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dormir = (ms) => new Promise(r => setTimeout(r, ms));
const VERSION_CONSENTIMIENTO = 1;

// ---------------------------------------------------------------
// Motor de reconocimiento
// ---------------------------------------------------------------
function cargarScript(src) {
    return new Promise((ok, mal) => {
        const s = document.createElement('script');
        s.src = src; s.onload = ok; s.onerror = () => mal(new Error('No se pudo cargar ' + src));
        document.head.appendChild(s);
    });
}
function cargarMotor() {
    if (motor) return motor;
    motor = (async () => {
        if (!window.faceapi) await cargarScript('facial/face-api.js');
        const fa = window.faceapi;
        try { await fa.tf.setBackend('webgl'); } catch (e) { await fa.tf.setBackend('cpu'); }
        await fa.tf.ready();
        await fa.nets.tinyFaceDetector.loadFromUri('facial/modelos');
        await fa.nets.faceLandmark68TinyNet.loadFromUri('facial/modelos');
        await fa.nets.faceRecognitionNet.loadFromUri('facial/modelos');
    })();
    motor.catch(() => { motor = null; });
    return motor;
}

async function detectar(video, conDescriptor, tam = 320) {
    const fa = window.faceapi;
    const opc = new fa.TinyFaceDetectorOptions({ inputSize: tam, scoreThreshold: 0.5 });
    let t = fa.detectAllFaces(video, opc).withFaceLandmarks(true);
    if (conDescriptor) t = t.withFaceDescriptors();
    return await t;
}

const _cv = document.createElement('canvas'); _cv.width = _cv.height = 24;
function luminosidad(v, b) {
    try {
        const c = _cv.getContext('2d', { willReadFrequently: true });
        c.drawImage(v, Math.max(0, b.x), Math.max(0, b.y), Math.max(1, b.width), Math.max(1, b.height), 0, 0, 24, 24);
        const d = c.getImageData(0, 0, 24, 24).data; let s = 0;
        for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        return s / (d.length / 4);
    } catch (e) { return null; }
}
function capturar(v, ancho = 320) {
    try {
        if (!v || !v.videoWidth) return '';
        const cv = document.createElement('canvas');
        cv.width = ancho; cv.height = Math.round(ancho * v.videoHeight / v.videoWidth);
        cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
        return cv.toDataURL('image/jpeg', 0.6);
    } catch (e) { return ''; }
}
const marcoDe = (v) => ({ w: v.videoWidth, h: v.videoHeight });

// ---------------------------------------------------------------
// Cámara
// ---------------------------------------------------------------
function errorCamara(e) {
    const n = (e && (e.name || e.codigo)) || '';
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError')
        return { id: 'permiso', titulo: 'Necesitamos permiso para usar la cámara',
            texto: 'Parece que el acceso a la cámara está bloqueado. Toque el candado o el icono de cámara junto a la dirección de la página, permita la cámara y pulse «Reintentar».' };
    if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'sin_api')
        return { id: 'sin_camara', titulo: 'No encontramos una cámara',
            texto: 'Este dispositivo no tiene una cámara disponible, o el navegador no permite usarla (por ejemplo, dentro de WhatsApp o Facebook). Abra la página en Chrome o Safari. Si su equipo no tiene cámara, solicite a la administración una excepción.' };
    if (n === 'NotReadableError' || n === 'TrackStartError')
        return { id: 'ocupada', titulo: 'La cámara está en uso',
            texto: 'Otra aplicación (Zoom, Meet, Teams…) está usando la cámara. Ciérrela y pulse «Reintentar».' };
    return { id: 'otro', titulo: 'No se pudo abrir la cámara', texto: 'Ocurrió un problema al iniciar la cámara. Pulse «Reintentar» o recargue la página.' };
}

async function abrirCamara() {
    if (stream && stream.getVideoTracks().some(t => t.readyState === 'live')) return stream;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw { codigo: 'sin_api' };
    stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false
    });
    avisarSiCamaraVirtual(stream);
    return stream;
}
// Cámaras virtuales (OBS, ManyCam, etc.) permiten emitir un video en lugar de la persona. No se bloquea
// (hay quien usa el teléfono como cámara), pero queda en Auditoría para revisarlo.
const RE_CAMARA_VIRTUAL = /obs|virtual|manycam|snap camera|xsplit|vcam|e2esoft|splitcam|webcamoid/i;
let camaraVirtualAvisada = false;
function avisarSiCamaraVirtual(s) {
    try {
        const et = (s.getVideoTracks()[0] || {}).label || '';
        if (camaraVirtualAvisada || !RE_CAMARA_VIRTUAL.test(et)) return;
        camaraVirtualAvisada = true;
        API.auditar('camara_virtual_detectada', { detalle: 'Dispositivo de video: ' + et.slice(0, 80) });
    } catch (e) { /* sin efecto */ }
}
function cerrarCamara() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    document.querySelectorAll('video[data-fx]').forEach(v => { v.srcObject = null; });
}
async function conectarVideo(v) {
    if (!v) return;
    v.muted = true; v.setAttribute('playsinline', ''); v.setAttribute('data-fx', '1');
    v.srcObject = stream;
    try { await v.play(); } catch (e) { /* iOS puede exigir un toque; el video sigue ligado */ }
    if (!v.videoWidth) await new Promise(r => { v.onloadedmetadata = r; setTimeout(r, 2500); });
}

// ---------------------------------------------------------------
// Pantallas
// ---------------------------------------------------------------
const raiz = () => $('pantalla-facial');
function mostrar(html, clase = '') {
    const r = raiz(); if (!r) return;
    r.className = 'fx ' + clase;
    r.innerHTML = html;
    r.classList.remove('hidden');
    document.body.classList.add('fx-abierto');
}
function ocultar() {
    const r = raiz(); if (r) { r.classList.add('hidden'); r.innerHTML = ''; }
    document.body.classList.remove('fx-abierto');
}
function btn(id, texto, tipo = 'primario') { return `<button type="button" id="${id}" class="fx-btn fx-${tipo}">${texto}</button>`; }

function vSimple({ icono, tono = 'azul', titulo, texto = '', extra = '', botones = '' }) {
    return `<div class="fx-centro"><div class="fx-tarjeta fx-simple">
        <div class="fx-icono fx-t-${tono}"><i class="fas ${icono}"></i></div>
        <h2>${titulo}</h2>
        ${texto ? `<p class="fx-texto">${texto}</p>` : ''}${extra}
        <div class="fx-botones">${botones}</div>
    </div></div>`;
}

// Esperar el clic de un botón
function esperarBoton(ids) {
    return new Promise(res => {
        ids.forEach(id => { const b = $(id); if (b) b.onclick = () => res(id); });
    });
}

// Modelo B para verificar (cámara a pantalla completa en el teléfono; cámara + panel en PC)
// Modelo C para el registro (asistente por pasos)
function vCamara({ titulo, sub, pasos = null, intento = '', cancelable = false }) {
    const lista = pasos ? `<ol class="fx-pasos" id="fx-pasos">${pasos.map((p, i) =>
        `<li data-i="${i}"><span class="fx-num">${i + 1}</span><span class="fx-ptxt">${p}</span></li>`).join('')}</ol>` : '';
    return `<div class="fx-centro fx-con-camara"><div class="fx-tarjeta fx-cam-card">
        <div class="fx-cam" id="fx-cam">
            <video id="fx-v" data-fx="1" autoplay muted playsinline></video>
            <div class="fx-oval" id="fx-oval"></div>
            <div class="fx-cam-etq"><i class="fas fa-shield-halved"></i> Verificación de identidad</div>
            <div class="fx-listo" id="fx-listo"><i class="fas fa-check"></i></div>
        </div>
        <div class="fx-panel">
            <div class="fx-marca"><i class="fas fa-shield-halved"></i><span>QuizEli</span>${intento ? `<em id="fx-intento">${intento}</em>` : ''}</div>
            <h2 id="fx-titulo">${titulo}</h2>
            <p class="fx-sub" id="fx-sub">${sub}</p>
            ${lista}
            <div class="fx-msg" id="fx-msg" role="status" aria-live="polite">Preparando la cámara…</div>
            <div class="fx-chips" id="fx-chips">
                <span data-c="rostro"><i class="fas fa-circle-check"></i> Rostro</span>
                <span data-c="luz"><i class="fas fa-circle-check"></i> Luz</span>
                <span data-c="frente"><i class="fas fa-circle-check"></i> De frente</span>
            </div>
            <div class="fx-barra"><i id="fx-prog"></i></div>
            <div class="fx-botones">${cancelable ? btn('fx-cancelar', 'Cancelar', 'sec') : ''}</div>
            <p class="fx-nota"><i class="fas fa-lock"></i> La imagen se procesa en su dispositivo. Solo se guarda un código numérico de su rostro.</p>
        </div>
    </div></div>`;
}

function setMsg(t, tono = '') { const m = $('fx-msg'); if (m) { m.textContent = t; m.className = 'fx-msg ' + tono; } const o = $('fx-oval'); if (o) o.className = 'fx-oval ' + tono; }
function setChips(c) { document.querySelectorAll('#fx-chips [data-c]').forEach(e => e.classList.toggle('on', !!c[e.dataset.c])); }
function setProg(p) { const b = $('fx-prog'); if (b) b.style.width = Math.max(0, Math.min(100, p)) + '%'; }
function setPaso(i) {
    document.querySelectorAll('#fx-pasos li').forEach((li, k) => { li.classList.toggle('hecho', k < i); li.classList.toggle('actual', k === i); });
}
async function exito() { const l = $('fx-listo'); if (l) l.classList.add('on'); setMsg('Verificado', 'ok'); setProg(100); await dormir(750); }

// ---------------------------------------------------------------
// Bucle de detección (una iteración a la vez, cancelable)
// ---------------------------------------------------------------
function bucle(fn, timeoutMs) {
    const mi = corrida, t0 = performance.now();
    return new Promise(res => {
        (async function paso() {
            if (mi !== corrida) return res('cancelado');
            const v = $('fx-v');
            if (v && v.videoWidth) {
                let r; try { r = await fn(v); } catch (e) { console.warn('[facial]', e); }
                if (r !== undefined && r !== null && r !== false) return res(r);
            }
            if (timeoutMs && performance.now() - t0 > timeoutMs) return res('timeout');
            setTimeout(paso, 40);
        })();
    });
}

// Evalúa si hay exactamente un rostro utilizable y actualiza avisos. Devuelve la cara o null.
async function unaCaraUtil(v, conDesc = false, tam = 320) {
    const caras = await detectar(v, conDesc, tam);
    if (!caras.length) { setChips({}); setMsg('No vemos su rostro. Colóquese frente a la cámara.', 'aviso'); return null; }
    if (caras.length > 1) { setChips({ rostro: false }); setMsg('Debe aparecer solo usted frente a la cámara.', 'aviso'); return null; }
    const c = caras[0], b = c.detection.box;
    const lum = luminosidad(v, b);
    const q = L.calidadRostro(b, marcoDe(v), c.detection.score, lum);
    const g = L.giroCabeza(c.landmarks.positions);
    setChips({ rostro: true, luz: lum == null || (lum >= 45 && lum <= 225), frente: Math.abs(g - 0.5) < 0.1 });
    if (!q.ok) { setMsg(q.motivo, 'aviso'); return null; }
    c._giro = g;
    return c;
}

// ---------------------------------------------------------------
// Persistencia
// ---------------------------------------------------------------
const F = () => API.fs;
const COL = { perfil: 'biometria', incidentes: 'verificaciones_faciales', capturas: 'capturas_faciales',
    ajustes: ['config_biometria', 'ajustes'], exentos: 'config_biometria_exentos' };

async function leerAjustes() {
    try {
        const s = await F().getDoc(F().doc(API.db, COL.ajustes[0], COL.ajustes[1]));
        AJ = L.normalizarAjustes(s.exists() ? s.data() : null);
        return true;
    } catch (e) { console.warn('[facial] no se pudieron leer los ajustes:', e); AJ = { ...L.AJUSTES_DEFECTO }; return false; }
}
async function cargarIncidentes() {
    const q = F().query(F().collection(API.db, COL.incidentes), F().where('email', '==', API.usuario().email), F().limit(60));
    const s = await F().getDocs(q);
    return s.docs.map(d => ({ id: d.id, ...d.data() }));
}
function datosBase(extra) {
    const u = API.usuario();
    return { email: u.email, nombre: u.nombre, dispositivo: API.esMobil ? 'móvil' : 'escritorio', deviceId: API.deviceId(),
        ua: navigator.userAgent.slice(0, 120), fechaMs: Date.now(), fecha: F().serverTimestamp(),
        fechaLegible: new Date().toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }), ...extra };
}
async function guardarCaptura(tipo, ctx, dist, imagen) {
    if (!imagen) return;
    try {
        await F().addDoc(F().collection(API.db, COL.capturas), datosBase({
            tipo, materia: ctx?.materia || '', modo: ctx?.modo || '', distancia: dist != null ? Math.round(dist * 1000) / 1000 : null, imagen }));
    } catch (e) { console.warn('[facial] no se pudo guardar la captura:', e); }
}
async function registrarIncidente(tipo, estado, ctx, extra, imagen) {
    const doc = datosBase({ tipo, estado, gravedad: L.gravedadDe(tipo, estado),
        materia: ctx?.materia || '', materiaId: ctx?.materiaId || '', modo: ctx?.modo || '', captura: imagen || '', ...extra });
    const ref = await F().addDoc(F().collection(API.db, COL.incidentes), doc);
    return ref.id;
}

// ---------------------------------------------------------------
// Registro del rostro (Modelo C: asistente por pasos)
// ---------------------------------------------------------------
function textoConsentimiento() {
    return `<div class="fx-centro"><div class="fx-tarjeta fx-simple fx-ancha">
        <div class="fx-icono fx-t-azul"><i class="fas fa-user-shield"></i></div>
        <h2>Verificación de identidad</h2>
        <p class="fx-texto">Para proteger la validez de los exámenes, QuizEli confirma con la cámara que quien ingresa es el titular de la cuenta. Antes de comenzar, por favor lea cómo se tratan sus datos:</p>
        <ul class="fx-lista">
            <li><i class="fas fa-fingerprint"></i><span><b>Qué se guarda.</b> Un código numérico de su rostro (no una foto de referencia) y una imagen al registrarlo.</span></li>
            <li><i class="fas fa-camera"></i><span><b>Capturas.</b> Una imagen al iniciar cada examen, sesión de estudio o juego, y cuando se detecte una irregularidad.</span></li>
            <li><i class="fas fa-eye"></i><span><b>Durante la actividad.</b> La cámara comprueba cada cierto tiempo que sigue siendo usted. Si es otra persona, la sesión se cierra y queda registrado.</span></li>
            <li><i class="fas fa-user-lock"></i><span><b>Quién lo ve.</b> Solo la administración y los revisores que ella designe.</span></li>
            <li><i class="fas fa-clock"></i><span><b>Por cuánto tiempo.</b> Las capturas se eliminan a los ${AJ.retencionDias} días. Puede pedir la eliminación de su código facial a la administración.</span></li>
        </ul>
        <label class="fx-acepto"><input type="checkbox" id="fx-acepto"> <span>He leído la información y autorizo el tratamiento de mi imagen y de mi código facial para verificar mi identidad en QuizEli.</span></label>
        <div class="fx-botones">${btn('fx-seguir', 'Aceptar y continuar')}${btn('fx-salir', 'Cerrar sesión', 'sec')}</div>
    </div></div>`;
}

async function pedirConsentimiento() {
    mostrar(textoConsentimiento());
    const chk = $('fx-acepto'), seguir = $('fx-seguir');
    seguir.disabled = true;
    chk.onchange = () => { seguir.disabled = !chk.checked; };
    const r = await esperarBoton(['fx-seguir', 'fx-salir']);
    if (r === 'fx-salir') { API.cerrarSesion(); return false; }
    return true;
}

// Muestra el error de cámara y deja reintentar. Devuelve true cuando la cámara quedó abierta.
async function asegurarCamara() {
    for (;;) {
        try { await abrirCamara(); return true; }
        catch (e) {
            const er = errorCamara(e);
            mostrar(vSimple({ icono: 'fa-video-slash', tono: 'rojo', titulo: er.titulo, texto: er.texto,
                botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
            const r = await esperarBoton(['fx-reint', 'fx-salir']);
            if (r === 'fx-salir') { API.cerrarSesion(); return false; }
        }
    }
}

async function flujoRegistro() {
    cargarMotor().catch(() => {});
    if (!(await pedirConsentimiento())) return false;
    mostrar(vSimple({ icono: 'fa-camera', titulo: 'Active su cámara',
        texto: 'Le pediremos permiso para usar la cámara frontal. Busque un lugar con buena luz, sin gorra ni lentes oscuros (los lentes comunes están bien), y colóquese a un brazo de distancia.',
        botones: btn('fx-seguir', 'Activar cámara') }));
    await esperarBoton(['fx-seguir']);
    if (!(await asegurarCamara())) return false;

    for (let ronda = 1; ; ronda++) {
        const pasos = ['Cámara lista', 'Mire de frente', 'Gire a un lado y luego al otro', 'Parpadee una vez', 'Listo'];
        mostrar(vCamara({ titulo: 'Registre su rostro', sub: 'Siga las indicaciones. Tomará unos 20 segundos.', pasos }));
        await conectarVideo($('fx-v'));
        await cargarMotorConAviso();
        setPaso(1);
        const res = await tomarMuestras();
        if (res === 'cancelado') return false;
        if (res && res.length >= 5 && L.muestrasConsistentes(res.map(m => m.desc))) {
            const cap = capturar($('fx-v'));
            let lista = res.map(m => m.desc), cap2 = null;
            const extra = await registroConLentes(lista);          // muestras con/sin lentes (opcional)
            if (extra === 'cancelado') return false;
            if (extra) { lista = lista.concat(extra.lista); cap2 = extra.captura; }
            mostrar(vSimple({ icono: 'fa-circle-check', tono: 'verde', titulo: 'Registro completo', texto: 'Guardando su registro…' }));
            for (;;) {
                try { await guardarPerfil(lista, cap, cap2, !!extra); break; }
                catch (e) {
                    console.error('[facial] guardar perfil:', e);
                    mostrar(vSimple({ icono: 'fa-cloud-arrow-up', tono: 'rojo', titulo: 'No se pudo guardar su registro',
                        texto: 'Revise su conexión e inténtelo de nuevo. Si el problema continúa, avise a la administración.',
                        botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
                    if ((await esperarBoton(['fx-reint', 'fx-salir'])) === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
                }
            }
            PERFIL = lista;
            await exito();
            return true;
        }
        const motivo = res === 'timeout' || !res ? 'No pudimos completar el registro a tiempo.' : 'Algunas imágenes no parecían ser de la misma persona.';
        mostrar(vSimple({ icono: 'fa-triangle-exclamation', tono: 'ambar', titulo: 'Repitamos el registro',
            texto: motivo + ' Verifique que haya buena luz, que esté solo(a) frente a la cámara y vuelva a intentarlo.',
            botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
        if ((await esperarBoton(['fx-reint', 'fx-salir'])) === 'fx-salir') { API.cerrarSesion(); return false; }
    }
}

async function cargarMotorConAviso() {
    if (window.faceapi && motor) { try { await motor; } catch (e) { /* se reintenta abajo */ } }
    try {
        setMsg('Cargando el verificador… (la primera vez tarda unos segundos)');
        await cargarMotor();
    } catch (e) {
        console.error('[facial] motor:', e);
        mostrar(vSimple({ icono: 'fa-wifi', tono: 'rojo', titulo: 'No se pudo cargar el verificador',
            texto: 'Revise su conexión a internet y vuelva a intentarlo.', botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
        if ((await esperarBoton(['fx-reint', 'fx-salir'])) === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
        location.reload(); await new Promise(() => {});
    }
}

// Toma 5 muestras: 2 de frente, 1 hacia cada lado, 1 tras un parpadeo.
// El descriptor (lo más pesado) se calcula solo cuando la pose ya es la pedida.
async function tomarMuestras(modo) {
    const lentes = modo === 'lentes';   // registro adicional con/sin lentes: 1 de frente y 1 a cada lado, sin parpadeo
    const muestras = [];
    let fase = 'frente', ultimo = 0, ladoPrimero = 0, tParp = 0;
    const parp = new L.DetectorParpadeo();
    const sumar = (c) => { muestras.push({ desc: c.descriptor }); ultimo = performance.now(); setProg(muestras.length * (lentes ? 30 : 18)); };
    const conDesc = async (v, cond) => {            // vuelve a detectar con descriptor y confirma la pose
        const c = await unaCaraUtil(v, true);
        return c && cond(c._giro) ? c : null;
    };
    const r = await bucle(async (v) => {
        if (performance.now() - ultimo < 650 && muestras.length) return;
        const c = await unaCaraUtil(v, false, fase === 'parpadeo' ? 256 : 320);   // más rápido al buscar el parpadeo
        if (!c) return;
        const g = c._giro, d = Math.abs(g - 0.5);

        if (fase === 'frente') {
            setPaso(1); setMsg('Mire de frente a la cámara', '');
            if (d < 0.08) { const k = await conDesc(v, x => Math.abs(x - 0.5) < 0.08); if (k) { sumar(k); if (muestras.length >= (lentes ? 1 : 2)) { fase = 'lado1'; setPaso(2); } } }
        } else if (fase === 'lado1') {
            setMsg('Gire lentamente la cabeza hacia un lado', '');
            if (d > 0.11) { const k = await conDesc(v, x => Math.abs(x - 0.5) > 0.1); if (k) { ladoPrimero = Math.sign(k._giro - 0.5); sumar(k); fase = 'lado2'; } }
        } else if (fase === 'lado2') {
            setMsg('Ahora gírela hacia el otro lado', '');
            if (d > 0.11 && Math.sign(g - 0.5) === -ladoPrimero) { const k = await conDesc(v, x => Math.abs(x - 0.5) > 0.1 && Math.sign(x - 0.5) === -ladoPrimero); if (k) { sumar(k); if (lentes) return muestras; fase = 'parpadeo'; setPaso(3); } }
        } else if (fase === 'parpadeo') {
            if (!tParp) tParp = performance.now();
            setMsg('Vuelva al frente y parpadee una vez', '');
            const n = parp.alimentar(L.ojosAbiertos(c.landmarks.positions));
            // Si el parpadeo no se detecta (lentes, poca luz), tras 7 s se toma igual la muestra de frente:
            // aquí el parpadeo solo da variedad al registro, la prueba de vida es la de cada ingreso.
            if ((n >= 1 || performance.now() - tParp > 7000) && d < 0.1) { const k = await conDesc(v, x => Math.abs(x - 0.5) < 0.1); if (k) { sumar(k); return muestras; } }
        }
    }, 60000);
    return r === 'timeout' ? null : r;
}

// Pregunta si la persona usa lentes y, si es así, toma 3 muestras más con el cambio contrario
// (sin lentes → con lentes, o al revés). Devuelve { lista, captura }, null (no aplica) o 'cancelado'.
async function registroConLentes(base) {
    mostrar(vSimple({ icono: 'fa-glasses', titulo: '¿Usa lentes habitualmente?',
        texto: 'Si los usa, tomaremos unas imágenes más con el cambio contrario para que la plataforma lo reconozca con lentes y sin ellos. Así no tendrá problemas aunque se los ponga o se los quite.',
        botones: btn('fx-si', 'Sí, uso lentes') + btn('fx-no', 'No uso lentes', 'sec') }));
    if ((await esperarBoton(['fx-si', 'fx-no'])) === 'fx-no') return null;

    for (;;) {
        mostrar(vSimple({ icono: 'fa-glasses', titulo: 'Cámbiese los lentes',
            texto: 'Si se registró SIN lentes, póngaselos ahora. Si se registró CON lentes, quíteselos. Cuando esté listo(a), continúe.',
            botones: btn('fx-seguir', 'Estoy listo(a)') + btn('fx-omitir', 'Omitir este paso', 'sec') }));
        if ((await esperarBoton(['fx-seguir', 'fx-omitir'])) === 'fx-omitir') return null;

        mostrar(vCamara({ titulo: 'Registro con el cambio de lentes', sub: 'Mire de frente y luego gire a cada lado.',
            pasos: ['Cámara lista', 'Mire de frente', 'Gire a un lado y luego al otro', 'Listo'] }));
        await conectarVideo($('fx-v'));
        setPaso(1);
        const res = await tomarMuestras('lentes');
        if (res === 'cancelado') return 'cancelado';
        if (res && res.length >= 3) {
            const nuevas = res.map(m => m.desc);
            if (L.mismaPersona(base, nuevas)) return { lista: nuevas, captura: capturar($('fx-v')) };
        }
        mostrar(vSimple({ icono: 'fa-triangle-exclamation', tono: 'ambar', titulo: 'No pudimos completar este paso',
            texto: 'Verifique que haya buena luz y que sea usted quien está frente a la cámara. Puede intentarlo de nuevo o continuar sin este paso.',
            botones: btn('fx-reint', 'Reintentar') + btn('fx-omitir', 'Continuar sin lentes', 'sec') }));
        if ((await esperarBoton(['fx-reint', 'fx-omitir'])) === 'fx-omitir') return null;
    }
}

async function guardarPerfil(lista, captura, captura2, conLentes) {
    const u = API.usuario();
    await F().setDoc(F().doc(API.db, COL.perfil, u.email), {
        email: u.email, nombre: u.nombre, version: 1, muestras: L.empaquetarMuestras(lista), conLentes: !!conLentes,
        consentimiento: { version: VERSION_CONSENTIMIENTO, aceptadoMs: Date.now() },
        dispositivo: API.esMobil ? 'móvil' : 'escritorio', creadoMs: Date.now(), creado: F().serverTimestamp()
    });
    await guardarCaptura('registro', { modo: 'registro' }, null, captura);
    if (captura2) await guardarCaptura('registro', { modo: 'registro_lentes' }, null, captura2);
    API.auditar('registro_facial', { detalle: 'Perfil facial creado' + (conLentes ? ' (con y sin lentes)' : '') });
}

// ---------------------------------------------------------------
// Verificación (Modelo B). reto=true agrega la prueba de vida (al entrar).
// ---------------------------------------------------------------
async function pruebaDeIdentidad({ reto, umbral }) {
    const v = $('fx-v');
    let est = 'ubicar', buenos = 0, medidas = [], finales = [], retoDesde = 0, giroVisto = false;
    let retoActual = Math.random() < 0.5 ? 'parpadeo' : 'giro';
    const parp = new L.DetectorParpadeo();
    let mejor = Infinity;

    const r = await bucle(async (v) => {
        if (est === 'ubicar') {
            const c = await unaCaraUtil(v, false);
            if (!c) { buenos = 0; setProg(5); return; }
            buenos++; setMsg('Perfecto. No se mueva…', 'ok'); setProg(15 + buenos * 5);
            if (buenos >= 3) { est = 'coincidir'; }
            return;
        }
        if (est === 'coincidir') {
            const c = await unaCaraUtil(v, true);
            if (!c) { est = 'ubicar'; buenos = 0; return; }
            const d = L.mejorDistancia(c.descriptor, PERFIL); medidas.push(d); mejor = Math.min(mejor, d);
            setProg(45);
            if (d <= umbral) {
                if (!reto) return { ok: true, distancia: mejor, captura: capturar(v) };
                est = 'reto'; retoDesde = performance.now();
                return;
            }
            if (medidas.length >= 3) return { ok: false, motivo: 'no_coincide', distancia: mejor, captura: capturar(v) };
            return;
        }
        if (est === 'reto') {
            if (performance.now() - retoDesde > 18000) return { ok: false, motivo: 'vida', distancia: mejor, captura: capturar(v) };
            const caras = await detectar(v, false, 256);
            if (caras.length !== 1) { setMsg('Debe aparecer solo usted frente a la cámara', 'aviso'); return; }
            const p = caras[0].landmarks.positions;
            setProg(55);
            // Si el parpadeo no se detecta en 6 s (lentes, poca luz, cámara lenta), se cambia al giro de cabeza
            if (retoActual === 'parpadeo' && performance.now() - retoDesde > 6000) { retoActual = 'giro'; giroVisto = false; }
            if (retoActual === 'parpadeo') {
                setMsg('Para confirmar que es usted: parpadee una vez', 'reto');
                if (parp.alimentar(L.ojosAbiertos(p)) >= 1) est = 'final';
            } else {
                const g = L.giroCabeza(p);
                setMsg(giroVisto ? 'Muy bien, vuelva a mirar al frente' : 'Para confirmar que es usted: gire la cabeza hacia un lado', 'reto');
                if (Math.abs(g - 0.5) > 0.11) giroVisto = true;
                else if (giroVisto && Math.abs(g - 0.5) < 0.07) est = 'final';
            }
            if (est === 'final') setProg(80);
            return;
        }
        if (est === 'final') {
            const c = await unaCaraUtil(v, true);
            if (!c) return;
            const d = L.mejorDistancia(c.descriptor, PERFIL); finales.push(d);
            if (d <= umbral + 0.04) return { ok: true, distancia: Math.min(mejor, d), captura: capturar(v) };
            if (finales.length >= 3) return { ok: false, motivo: 'cambio', distancia: d, captura: capturar(v) };
        }
    }, reto ? 45000 : 30000);

    if (r === 'timeout') return { ok: false, motivo: 'tiempo', distancia: mejor, captura: capturar(v) };
    if (r === 'cancelado') return { ok: false, motivo: 'cancelado', captura: '' };
    return r;
}

const TEXTOS_FALLO = {
    no_coincide: 'No pudimos confirmar que sea el titular de la cuenta.',
    cambio: 'No pudimos confirmar que sea el titular de la cuenta.',
    vida: 'No se pudo comprobar que sea una persona real frente a la cámara.',
    tiempo: 'No se pudo ver su rostro con claridad a tiempo.'
};

// Ejecuta hasta N intentos. Devuelve 'ok' | 'agotado' | 'cancelado'.
async function verificarConIntentos({ reto, umbral, titulo, sub, cancelable, ctx, tipoCaptura }) {
    const max = AJ.intentosLogin;
    for (let n = 1; n <= max; n++) {
        mostrar(vCamara({ titulo, sub, intento: `Intento ${n} de ${max}`, cancelable }));
        await conectarVideo($('fx-v'));
        await cargarMotorConAviso();
        corrida++;
        const canc = cancelable ? $('fx-cancelar') : null;
        if (canc) canc.onclick = () => { corrida++; };
        const r = await pruebaDeIdentidad({ reto, umbral });
        if (r.motivo === 'cancelado') return 'cancelado';
        if (r.ok) {
            await exito();
            await guardarCaptura(tipoCaptura, ctx, r.distancia, r.captura);
            return 'ok';
        }
        // intento fallido
        await registrarFalloIntento(r, ctx, n);
        if (n >= max) { await bloquearPorIntentos(r, ctx); return 'agotado'; }
        mostrar(vSimple({ icono: 'fa-triangle-exclamation', tono: 'ambar', titulo: 'No se pudo verificar',
            texto: (TEXTOS_FALLO[r.motivo] || TEXTOS_FALLO.no_coincide) + ` Le quedan ${max - n} intento(s).`,
            extra: `<ul class="fx-consejos"><li>Busque un lugar con buena luz de frente.</li><li>Quítese gorra, mascarilla o lentes oscuros.</li><li>Si usa lentes, pruebe con ellos puestos y, si no resulta, sin ellos.</li><li>Colóquese a un brazo de distancia, mirando a la cámara.</li></ul>`,
            botones: btn('fx-reint', 'Reintentar') + (cancelable ? btn('fx-salir', 'Volver', 'sec') : btn('fx-salir', 'Cerrar sesión', 'sec')) }));
        const b = await esperarBoton(['fx-reint', 'fx-salir']);
        if (b === 'fx-salir') { if (cancelable) return 'cancelado'; API.cerrarSesion(); await new Promise(() => {}); }
    }
    return 'agotado';
}

async function registrarFalloIntento(r, ctx, n) {
    API.auditar('verificacion_facial_fallida', { detalle: `Intento ${n}: ${r.motivo}`, similitud: r.distancia != null && isFinite(r.distancia) ? Math.round(r.distancia * 1000) / 1000 : null, materia: ctx?.materia || '', modo: ctx?.modo || 'ingreso' });
}

async function bloquearPorIntentos(r, ctx) {
    const hasta = Date.now() + AJ.bloqueoLoginMin * 60000;
    let previos = []; try { previos = await cargarIncidentes(); } catch (e) { /* sigue */ }
    const requiere = L.nuevoIncidenteRequiereRevision(previos, Date.now(), AJ);
    try {
        await registrarIncidente('verificacion_fallida', requiere ? 'pendiente' : 'cerrado_auto', ctx,
            { motivo: r.motivo, distancia: isFinite(r.distancia) ? Math.round(r.distancia * 1000) / 1000 : null,
              intentos: AJ.intentosLogin, bloqueoHastaMs: hasta, requiereRevision: requiere }, r.captura);
    } catch (e) { console.warn('[facial] incidente:', e); }
    API.auditar('verificacion_facial_bloqueo', { detalle: `${AJ.intentosLogin} intentos fallidos`, materia: ctx?.materia || '', modo: ctx?.modo || 'ingreso' });
    cerrarCamara();
    if (requiere) await pantallaRevision();
    else await pantallaEspera(hasta);
}

// ---------------------------------------------------------------
// Pantallas de bloqueo
// ---------------------------------------------------------------
async function pantallaEspera(hastaMs) {
    for (;;) {
        const rest = Math.max(0, hastaMs - Date.now());
        if (rest <= 0) return;
        const m = Math.floor(rest / 60000), s = Math.floor(rest % 60000 / 1000);
        mostrar(vSimple({ icono: 'fa-hourglass-half', tono: 'ambar', titulo: 'Espere un momento para reintentar',
            texto: 'Se agotaron los intentos de verificación. Por seguridad, podrá intentarlo de nuevo en:',
            extra: `<div class="fx-cuenta" role="timer">${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}</div><p class="fx-texto fx-peq">Aproveche para buscar mejor luz. Si el problema continúa, la administración puede ayudarle.</p>`,
            botones: btn('fx-salir', 'Cerrar sesión', 'sec') }));
        const r = await Promise.race([esperarBoton(['fx-salir']), dormir(1000).then(() => 'tick')]);
        if (r === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
    }
}

async function pantallaRevision() {
    for (;;) {
        mostrar(vSimple({ icono: 'fa-user-clock', tono: 'ambar', titulo: 'Su acceso está en revisión',
            texto: 'Se registró un incidente de verificación de identidad en su cuenta. Un revisor lo evaluará y, si todo está en orden, podrá volver a ingresar. Mientras tanto no puede rendir exámenes, estudiar ni jugar.',
            botones: btn('fx-reint', 'Comprobar si ya fue revisado') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
        const r = await esperarBoton(['fx-reint', 'fx-salir']);
        if (r === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
        try { if (!L.accesoEnRevision(await cargarIncidentes())) return; } catch (e) { /* sigue en revisión */ }
    }
}

function pantallaCarga(texto) {
    mostrar(vSimple({ icono: 'fa-spinner fa-spin', titulo: texto, texto: 'Un momento, por favor.' }));
}

// ---------------------------------------------------------------
// PUERTA DE INGRESO (se llama tras el inicio de sesión de Google)
// Devuelve cuando la persona queda verificada (o exenta / sistema apagado).
// ---------------------------------------------------------------
// Memoria de la verificación de entrada (solo en esta pestaña): evita pedirla otra vez al recargar la página o
// al pasar del simulador al panel. Se borra al cerrar sesión. El examen/estudio/juego siguen comprobando aparte.
const CLAVE_ENTRADA = 'qz_fx_entrada';
function entradaVigente() {
    try {
        const o = JSON.parse(sessionStorage.getItem(CLAVE_ENTRADA) || 'null');
        return !!o && AJ.validezEntradaMin > 0 && o.e === API.usuario().email && Date.now() - o.t < AJ.validezEntradaMin * 60000 && Date.now() >= o.t;
    } catch (e) { return false; }
}
function marcarEntrada() { try { sessionStorage.setItem(CLAVE_ENTRADA, JSON.stringify({ e: API.usuario().email, t: Date.now() })); } catch (e) { /* sin efecto */ } }
function olvidarEntrada() { try { sessionStorage.removeItem(CLAVE_ENTRADA); } catch (e) { /* sin efecto */ } }

async function puerta() {
    if (puertaEnCurso) return puertaEnCurso;
    puertaEnCurso = (async () => {
        habilitado = false;
        const leidos = await leerAjustes();
        if (!leidos || !AJ.activo) return 'desactivado';
        if (API.esAdmin && !AJ.incluirAdmin) return 'exento';
        try {
            const ex = await F().getDoc(F().doc(API.db, COL.exentos, API.usuario().email));
            if (ex.exists()) return 'exento';
        } catch (e) { console.warn('[facial] exenciones:', e); }

        habilitado = true;
        cargarMotor().catch(() => {});
        pantallaCarga('Preparando la verificación…');
        let incidentes;
        for (;;) {
            try { incidentes = await cargarIncidentes(); break; }
            catch (e) {
                console.warn('[facial] incidentes:', e);
                mostrar(vSimple({ icono: 'fa-wifi', tono: 'rojo', titulo: 'No se pudo comprobar su estado',
                    texto: 'Revise su conexión e inténtelo de nuevo.', botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
                if ((await esperarBoton(['fx-reint', 'fx-salir'])) === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
            }
        }
        if (L.accesoEnRevision(incidentes)) { API.auditar('acceso_en_revision', { detalle: 'Ingreso bloqueado por revisión pendiente' }); await pantallaRevision(); incidentes = await cargarIncidentes().catch(() => incidentes); }
        const espera = Math.max(0, ...incidentes.filter(i => i.tipo === 'verificacion_fallida' && !String(i.estado).startsWith('revisado')).map(i => i.bloqueoHastaMs || 0));   // una revisión levanta la espera
        if (espera > Date.now()) await pantallaEspera(espera);

        // ¿ya tiene perfil?
        let perfil = null;
        for (;;) {
            try { const s = await F().getDoc(F().doc(API.db, COL.perfil, API.usuario().email)); perfil = s.exists() ? s.data() : null; break; }
            catch (e) {
                console.warn('[facial] perfil:', e);
                mostrar(vSimple({ icono: 'fa-wifi', tono: 'rojo', titulo: 'No se pudo leer su perfil facial',
                    texto: 'Revise su conexión e inténtelo de nuevo.', botones: btn('fx-reint', 'Reintentar') + btn('fx-salir', 'Cerrar sesión', 'sec') }));
                if ((await esperarBoton(['fx-reint', 'fx-salir'])) === 'fx-salir') { API.cerrarSesion(); await new Promise(() => {}); }
            }
        }

        let res;
        if (!perfil) {
            const ok = await flujoRegistro();
            if (!ok) await new Promise(() => {});          // ya se cerró la sesión
            res = 'ok'; marcarEntrada();
        } else {
            PERFIL = L.desempaquetarMuestras(perfil.muestras);
            if (!PERFIL.length) {
                mostrar(vSimple({ icono: 'fa-triangle-exclamation', tono: 'rojo', titulo: 'Su perfil facial no es válido',
                    texto: 'Pida a la administración que lo restablezca para volver a registrarlo.', botones: btn('fx-salir', 'Cerrar sesión', 'sec') }));
                await esperarBoton(['fx-salir']); API.cerrarSesion(); await new Promise(() => {});
            }
            if (entradaVigente()) { ocultar(); return 'ok'; }   // verificada hace poco en esta pestaña
            if (!(await asegurarCamara())) await new Promise(() => {});
            const umbral = L.umbralEntrada(incidentes, Date.now(), AJ);
            res = await verificarConIntentos({ reto: true, umbral, titulo: 'Confirme que es usted',
                sub: 'Mire a la cámara y siga la indicación que aparecerá.', cancelable: false, ctx: { modo: 'ingreso' }, tipoCaptura: 'ingreso' });
            if (res !== 'ok') {              // agotó intentos: tras la espera se vuelve a empezar
                puertaEnCurso = null; return puerta();
            }
            API.auditar('verificacion_facial_ok', { detalle: 'Ingreso verificado' });
            marcarEntrada();
        }
        cerrarCamara();
        ocultar();
        return 'ok';
    })();
    try { return await puertaEnCurso; } finally { puertaEnCurso = null; }
}

// ---------------------------------------------------------------
// ANTES DE UNA ACTIVIDAD (examen, estudio, juego): comprobación rápida + captura
// ---------------------------------------------------------------
async function antesDeActividad(ctx) {
    if (!habilitado) return true;
    if (!(await asegurarCamara())) return false;
    const etiqueta = ctx.modo === 'examen' ? 'el examen' : ctx.modo === 'estudio' ? 'la sesión de estudio' : 'el juego';
    const res = await verificarConIntentos({ reto: false, umbral: AJ.umbralContinuo, titulo: 'Antes de comenzar',
        sub: `Confirmaremos que es usted para iniciar ${etiqueta}. Durante la actividad no cambie de ventana ni de aplicación: queda registrado.`, cancelable: true, ctx,
        tipoCaptura: ctx.modo === 'examen' ? 'inicio_examen' : ctx.modo === 'estudio' ? 'inicio_estudio' : 'inicio_juego' });
    if (res !== 'ok') { cerrarCamara(); ocultar(); return false; }
    ocultar();
    return true;
}

// ---------------------------------------------------------------
// VIGILANCIA CONTINUA
// ---------------------------------------------------------------
let vig = null;     // { maquina, ctx, timer, activo }

function pintarMini(estado, texto) {
    const m = $('fx-mini'); if (!m) return;
    m.className = 'fx-mini fx-m-' + estado;
    const t = $('fx-mini-txt'); if (t) t.textContent = texto;
}
function avisoSinRostro(seg, camara) {
    const a = $('fx-aviso'); if (!a) return;
    a.classList.remove('hidden');
    a.innerHTML = `<i class="fas fa-triangle-exclamation"></i><div><b>${camara ? 'La cámara se desconectó' : 'No vemos su rostro'}</b><span>${camara ? 'Vuelva a conectarla' : 'Vuelva a ponerse frente a la cámara'}: la sesión se cerrará en <strong>${seg} s</strong>.</span></div>`;
}
function quitarAviso() { const a = $('fx-aviso'); if (a) { a.classList.add('hidden'); a.innerHTML = ''; } }

function iniciarVigilancia(ctx) {
    if (!habilitado || !stream) return;
    detener(false);
    vig = { maquina: new L.Vigilancia(AJ), ctx, timer: null, activo: true, cerrando: false };
    const mini = $('fx-mini'); const v = $('fx-mini-v');
    if (mini && v) { mini.classList.remove('hidden'); conectarVideo(v); pintarMini('ok', 'Verificación activa'); }
    programar(AJ.intervaloSeg * 1000);
}

function programar(ms) {
    if (!vig || !vig.activo) return;
    clearTimeout(vig.timer);
    const mia = vig;
    vig.timer = setTimeout(() => { if (vig === mia) comprobar(); }, ms);
}

async function comprobar() {
    const mia = vig; if (!mia || !mia.activo || mia.cerrando) return;
    if (document.hidden) { mia.estuvoOculto = true; programar(3000); return; }   // pestaña oculta: no se puede ver el video
    if (mia.estuvoOculto) { mia.estuvoOculto = false; mia.gracia = Date.now() + 12000; }   // al volver, unos segundos para reconectar la cámara
    const v = $('fx-mini-v');
    let n = 0, dist = Infinity, camara = false;
    const viva = () => stream && stream.getVideoTracks().some(t => t.readyState === 'live');
    try {
        if (!viva()) { try { await abrirCamara(); await conectarVideo(v); } catch (e) { /* sigue sin cámara */ } }
        camara = !viva();
        if (camara && Date.now() < (mia.gracia || 0)) { pintarMini('dudoso', 'Reconectando la cámara…'); programar(2000); return; }
        if (!camara && v.videoWidth) {
            await cargarMotor();
            const caras = await detectar(v, true);
            n = caras.length;
            if (n) dist = Math.min(...caras.map(c => L.mejorDistancia(c.descriptor, PERFIL)));
        }
    } catch (e) { console.warn('[facial] comprobación:', e); programar(5000); return; }
    if (vig !== mia || !mia.activo) return;

    const r = mia.maquina.observar({ n, dist, ahora: Date.now() });
    if (r.accion !== 'aviso_sin_rostro') quitarAviso();
    if (r.varias) alertaVariasPersonas(mia, v);
    if (r.accion === 'ok') { pintarMini('ok', 'Verificación activa'); programar(r.proxMs); }
    else if (r.accion === 'recomprobar') { pintarMini('dudoso', 'Comprobando…'); programar(r.proxMs); }
    else if (r.accion === 'aviso_sin_rostro') { pintarMini('aviso', 'Sin rostro'); avisoSinRostro(r.restanteSeg, camara); programar(r.proxMs); }
    else if (r.accion === 'cerrar') cerrarPorIncidente(r.motivo === 'sin_rostro' && camara ? 'camara_perdida' : r.motivo, r);
}

async function alertaVariasPersonas(mia, v) {
    const cap = capturar(v);
    try {
        await registrarIncidente('varias_personas', 'informativo', mia.ctx, {}, cap);
        API.auditar('varias_personas_alerta', { materia: mia.ctx.materia || '', modo: mia.ctx.modo || '', detalle: 'Más de un rostro frente a la cámara' });
    } catch (e) { console.warn('[facial] alerta:', e); }
}

function detener(cerrarLaCamara = true) {
    if (vig) { vig.activo = false; clearTimeout(vig.timer); vig = null; }
    quitarAviso();
    const m = $('fx-mini'); if (m) m.classList.add('hidden');
    if (cerrarLaCamara) cerrarCamara();
}

const EVENTOS = {
    suplantacion: 'suplantacion_detectada', sin_rostro: 'sin_rostro_cierre',
    camara_perdida: 'camara_perdida_cierre', varias_personas: 'varias_personas_cierre'
};
const TITULOS_CIERRE = {
    suplantacion: 'Se cerró su sesión por verificación de identidad',
    sin_rostro: 'Se cerró su sesión: no se veía su rostro',
    camara_perdida: 'Se cerró su sesión: la cámara se desconectó',
    varias_personas: 'Se cerró su sesión: había más de una persona'
};

async function cerrarPorIncidente(motivo, r) {
    const mia = vig; if (!mia || mia.cerrando) return;
    mia.cerrando = true; mia.activo = false; clearTimeout(mia.timer);
    const ctx = mia.ctx;
    const captura = capturar($('fx-mini-v'));
    quitarAviso();
    mostrar(vSimple({ icono: 'fa-spinner fa-spin', tono: 'rojo', titulo: 'Cerrando la sesión…', texto: 'Se está registrando el incidente.' }));
    let incId = null;
    try {
        const previos = await cargarIncidentes().catch(() => []);
        const requiere = motivo === 'suplantacion' && L.nuevoIncidenteRequiereRevision(previos, Date.now(), AJ);
        incId = await registrarIncidente(motivo, requiere ? 'pendiente' : 'cerrado_auto', ctx,
            { distancia: r.distancia != null ? Math.round(r.distancia * 1000) / 1000 : null, fallos: r.fallos || 0, requiereRevision: requiere }, captura);
    } catch (e) { console.warn('[facial] no se pudo registrar el incidente:', e); }
    try {
        await API.auditar(EVENTOS[motivo] || 'incidente_facial', {
            materia: ctx.materia || '', modo: ctx.modo || '', incidente: incId || '',
            similitud: r.distancia != null ? Math.round(r.distancia * 1000) / 1000 : null,
            detalle: `${TITULOS_CIERRE[motivo] || motivo}${r.fallos ? ` · ${r.fallos} comprobaciones seguidas` : ''}`
        });
    } catch (e) { /* ya quedó el incidente */ }
    try { await API.alCerrarSesion({ motivo, ctx, incidente: incId }); } catch (e) { console.warn('[facial] cierre:', e); }
    cerrarCamara();
    const m = $('fx-mini'); if (m) m.classList.add('hidden');
    mostrar(vSimple({ icono: 'fa-user-lock', tono: 'rojo', titulo: TITULOS_CIERRE[motivo] || 'Sesión cerrada',
        texto: 'Por seguridad, el intento quedó anulado y el hecho se registró en Auditoría. Si usted es el titular y cree que fue un error, comuníquese con la administración.',
        botones: btn('fx-fin', 'Entendido') }));
    await esperarBoton(['fx-fin']);
    location.reload();
}

// Si el usuario cierra la sesión manualmente, se libera la cámara
window.addEventListener('pagehide', () => { try { cerrarCamara(); } catch (e) { /* nada */ } });

export const Facial = {
    inicializar(api) { API = api; },
    puerta,
    olvidarEntrada,
    antesDeActividad,
    iniciarVigilancia,
    detener,
    activa: () => habilitado,
    ajustes: () => AJ
};
