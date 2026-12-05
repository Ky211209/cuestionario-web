// ================================================================
// APRENDE JUGANDO — menú de juegos + mini-juegos generados con el banco de preguntas
// Juegos: Lluvia, Parejas y ¿Correcta o no?  (el Duelo vive en batallas.js)
// Módulo independiente: si algo falla aquí, los exámenes no se ven afectados.
// script.js lo carga solo cuando se abre la pestaña "Aprende jugando" (window.QZ = puente).
// Todas las preguntas salen del banco de la materia elegida; no hace falta cargar nada más.
// ================================================================
import { doc, getDoc, setDoc, collection, getDocs, query, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

let Q = null, db = null, raiz = null;
let J = null;                 // juego en curso
let modDuelo = null;          // batallas.js (carga diferida)
let prog = null;              // progreso del estudiante: { 'lluvia_<materia>': {mejor, partidas, pct} }
let rank = null;              // { top:[...], yo:{puntos,v}, puesto }
let banco = {};               // caché del banco por materia (se lee una vez por sesión)
let materiaId = '';

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const barajar = (l) => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const JUEGOS = {
    lluvia:   { nombre: 'Lluvia', icono: 'fa-cloud-rain', desc: 'Cae la lluvia de respuestas: toca la correcta antes de que llegue al suelo.', min: 8 },
    parejas:  { nombre: 'Parejas', icono: 'fa-clone', desc: 'Encuentra cada pregunta con su respuesta en el menor número de intentos.', min: 6 },
    correcta: { nombre: '¿Correcta o no?', icono: 'fa-check-double', desc: 'Se muestra una respuesta: decide rápido si es la correcta o no.', min: 8 }
};

// ----------------------------------------------------------------
// ENTRADA / SALIDA DEL MÓDULO
// ----------------------------------------------------------------
export function activa() { return !!(J && J.vivo) || !!(modDuelo && modDuelo.activa()); }

export function cerrar() {
    detener();
    if (modDuelo) modDuelo.cerrar();
}

export async function abrir(api) {
    Q = api; db = api.db; raiz = document.getElementById('batallas-screen');
    if (J && J.vivo) return;
    if (modDuelo && modDuelo.activa()) return;
    await mostrarHub();
}

// ----------------------------------------------------------------
// PROGRESO Y RANKING
// ----------------------------------------------------------------
async function cargarProg() {
    if (prog) return;
    prog = {};
    try {
        const s = await getDoc(doc(db, 'progreso_juegos', Q.usuario().email));
        if (s.exists()) prog = s.data();
    } catch (e) { console.warn('No se pudo leer el progreso de juegos:', e); }
}

async function cargarRanking() {
    rank = { top: [], yo: null, puesto: null };
    try {
        const snap = await getDocs(query(collection(db, 'ranking_batallas'), orderBy('puntos', 'desc'), limit(50)));
        const yo = Q.usuario().email;
        const filas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        rank.top = filas.slice(0, 5);
        const k = filas.findIndex(f => f.id === yo);
        if (k >= 0) { rank.yo = filas[k]; rank.puesto = k + 1; }
    } catch (e) { console.warn('No se pudo leer el ranking:', e); }
}

async function guardarProg(juego, score, pct, parcial) {
    const clave = `${juego}_${materiaId}`;
    const ant = prog[clave] || { mejor: 0, partidas: 0, pct: 0 };
    const nuevo = { mejor: Math.max(ant.mejor || 0, score), partidas: (ant.partidas || 0) + (parcial ? 0 : 1), pct: parcial ? (ant.pct || 0) : Math.max(ant.pct || 0, pct || 0), ult: Date.now() };
    if (parcial && score <= (ant.mejor || 0)) return { record: false };
    prog[clave] = nuevo;
    try { await setDoc(doc(db, 'progreso_juegos', Q.usuario().email), { email: Q.usuario().email, [clave]: nuevo }, { merge: true }); }
    catch (e) { console.warn('No se pudo guardar el progreso:', e); }
    return { record: score > (ant.mejor || 0) };
}

// ----------------------------------------------------------------
// MENÚ PRINCIPAL
// ----------------------------------------------------------------
async function mostrarHub() {
    detener();
    raiz.innerHTML = `<div class="jg-wrap"><p class="bt-cargando"><i class="fas fa-spinner fa-spin"></i> Cargando…</p></div>`;
    const mats = Q.materias();
    materiaId = localStorage.getItem('qz_jg_materia');
    if (!mats.some(m => m.id === materiaId)) materiaId = mats[0] ? mats[0].id : '';
    await Promise.all([cargarProg(), cargarRanking()]);
    pintarHub();
}

function pintarHub() {
    const mats = Q.materias();
    const yo = rank.yo;
    const filaJuego = (id) => {
        const j = JUEGOS[id], p = prog[`${id}_${materiaId}`];
        const pct = p ? Math.max(0, Math.min(100, Math.round(p.pct || 0))) : 0;
        return `<div class="jg-juego-card" data-juego="${id}">
            <div class="jg-ico"><i class="fas ${j.icono}"></i></div>
            <div class="jg-info">
                <h4>${j.nombre}</h4>
                <p>${j.desc}</p>
                <div class="jg-prog"><div class="jg-prog-bar"><span style="width:${pct}%"></span></div>
                <small>${p ? `Récord ${p.mejor} pts · ${p.partidas} partida${p.partidas === 1 ? '' : 's'}` : 'Aún no has jugado'}</small></div>
            </div>
            <button type="button" class="bt-btn bt-primario" data-jugar="${id}">Jugar</button>
        </div>`;
    };
    raiz.innerHTML = `
    <div class="jg-wrap">
        <div class="bt-cab"><h2><i class="fas fa-puzzle-piece"></i> Aprende jugando</h2><p>Practica con las mismas preguntas de tus materias, pero en forma de juego.</p></div>

        <div class="jg-mat"><label>Materia<select id="jg-materia">${mats.map(m => `<option value="${esc(m.id)}"${m.id === materiaId ? ' selected' : ''}>${esc(m.nombre)}</option>`).join('')}</select></label></div>

        <div class="jg-stats">
            <div><b>${yo ? (yo.puntos || 0) : 0}</b><span>Puntos</span></div>
            <div><b>${rank.puesto ? '#' + rank.puesto : '—'}</b><span>Puesto en el Duelo</span></div>
            <div><b>${yo ? (yo.v || 0) : 0}</b><span>Victorias</span></div>
        </div>

        <div class="jg-duelo-card">
            <div class="jg-duelo-ico"><i class="fas fa-hand-fist"></i></div>
            <div class="jg-duelo-txt"><h3>Duelo</h3><p>Reta a un compañero en tiempo real: respondan las mismas preguntas y cada acierto le quita vida a tu rival.</p></div>
            <button type="button" class="bt-btn bt-primario" id="jg-duelo">Entrar al Duelo</button>
        </div>

        <h3 class="jg-tit">Juegos de práctica</h3>
        <div class="jg-juegos">${Object.keys(JUEGOS).map(filaJuego).join('')}</div>

        <div class="bt-card">
            <h3>Ranking del Duelo</h3>
            ${rank.top.length ? `<table class="bt-rank"><thead><tr><th>#</th><th>Jugador</th><th>Pts</th><th>V</th></tr></thead><tbody>${rank.top.map((r, i) =>
                `<tr class="${r.id === Q.usuario().email ? 'yo' : ''}"><td>${i + 1}</td><td>${esc(r.apodo)}</td><td>${r.puntos || 0}</td><td>${r.v || 0}</td></tr>`).join('')}</tbody></table>` : '<p class="bt-vacio">Aún no hay duelos jugados.</p>'}
        </div>
    </div>`;

    raiz.querySelector('#jg-materia').onchange = (e) => { materiaId = e.target.value; localStorage.setItem('qz_jg_materia', materiaId); pintarHub(); };
    raiz.querySelector('#jg-duelo').onclick = abrirDuelo;
    raiz.querySelectorAll('[data-jugar]').forEach(b => b.onclick = () => iniciarJuego(b.dataset.jugar));
}

async function abrirDuelo() {
    try {
        if (!modDuelo) modDuelo = await import('./batallas.js');
        await modDuelo.abrir({ ...Q, materiaInicial: materiaId, volver: () => { modDuelo.cerrar(); mostrarHub(); } });
    } catch (e) {
        console.error('Duelo:', e);
        Swal.fire({ icon: 'error', title: 'No se pudo abrir el Duelo', text: 'Recargue la página e inténtelo de nuevo.', confirmButtonColor: '#1a73e8' });
    }
}

// ----------------------------------------------------------------
// BANCO DE PREGUNTAS Y SELECCIÓN AL AZAR
// ----------------------------------------------------------------
async function cargarBanco(mid) {
    if (banco[mid]) return banco[mid];
    const snap = await getDocs(collection(db, `bancos_preguntas/${mid}/preguntas`));
    const imgOpc = /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i;
    const todas = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    banco[mid] = (window.QZ && window.QZ.filtrar ? window.QZ.filtrar(mid, todas) : todas).filter(q =>
        !q.tipo && typeof q.respuesta === 'number' && Array.isArray(q.opciones) && q.opciones.length >= 2 &&
        q.opciones.every(o => typeof o === 'string' && o.trim() && !imgOpc.test(o.trim())) &&
        q.respuesta >= 0 && q.respuesta < q.opciones.length && (q.texto || q.pregunta));
    return banco[mid];
}

// Elige n preguntas al azar evitando las que salieron en las últimas partidas de ese juego/materia
function elegir(pool, n, juego) {
    const clave = `qz_jg_rec_${juego}_${materiaId}`;
    let rec = [];
    try { rec = JSON.parse(localStorage.getItem(clave) || '[]'); } catch (e) { rec = []; }
    const set = new Set(rec);
    let libres = pool.filter(q => !set.has(q.id));
    if (libres.length < n) { libres = pool.slice(); rec = []; }          // se agotaron: se vuelve a empezar
    const elegidas = barajar(libres).slice(0, n);
    const tope = pool.length - n;
    rec = tope > 0 ? rec.concat(elegidas.map(q => q.id)).slice(-tope) : [];
    try { localStorage.setItem(clave, JSON.stringify(rec)); } catch (e) { /* sin espacio: no importa */ }
    return elegidas;
}

function prep(q) {
    const orden = barajar(q.opciones.map((_, i) => i));
    return { id: q.id, t: q.texto || q.pregunta, o: orden.map(i => q.opciones[i]), r: orden.indexOf(q.respuesta), im: q.imagen_url || '', ok: q.opciones[q.respuesta] };
}
const imgHtml = (q) => q.im ? `<img class="jg-qimg" src="${esc(q.im)}" alt="">` : '';

// ----------------------------------------------------------------
// MARCO COMÚN DE JUEGO: Salir, Pausa (Esc), reloj propio
// ----------------------------------------------------------------
async function iniciarJuego(id) {
    const def = JUEGOS[id];
    if (!materiaId) { Swal.fire({ icon: 'info', title: 'Elija una materia', confirmButtonColor: '#1a73e8' }); return; }
    // Verificación facial antes de jugar (si el administrador la activó)
    if (Q.puerta) {
        const nom = ((Q.materias() || []).find(m => m.id === materiaId) || {}).nombre || materiaId;
        if (!(await Q.puerta({ modo: 'juego', materiaId, materia: nom }))) { pintarHub(); return; }
    }
    raiz.innerHTML = `<div class="jg-wrap"><p class="bt-cargando"><i class="fas fa-spinner fa-spin"></i> Preparando preguntas…</p></div>`;
    let pool;
    try { pool = await cargarBanco(materiaId); }
    catch (e) { Swal.fire({ icon: 'error', title: 'No se pudo leer el banco de preguntas', confirmButtonColor: '#1a73e8' }); pintarHub(); return; }
    if (id === 'parejas') pool = pool.filter(q => !q.imagen_url);
    if (pool.length < def.min) {
        Swal.fire({ icon: 'info', title: 'Faltan preguntas', html: `Esta materia tiene <b>${pool.length}</b> preguntas aptas (de una sola respuesta, solo texto) y este juego necesita al menos <b>${def.min}</b>. Pruebe con otra materia.`, confirmButtonColor: '#1a73e8' });
        pintarHub(); return;
    }
    detener();
    J = { vivo: true, juego: id, pausado: false, cola: [], raf: 0, ult: 0, g: null };
    raiz.innerHTML = `
    <div class="jg-wrap jg-marco">
        <div class="jg-barra">
            <button type="button" class="bt-btn" id="jg-salir"><i class="fas fa-arrow-left"></i> Salir</button>
            <strong><i class="fas ${def.icono}"></i> ${def.nombre}</strong>
            <span class="jg-info-sup" id="jg-info"></span>
            <button type="button" class="bt-btn" id="jg-pausa"><i class="fas fa-pause"></i> Pausa</button>
        </div>
        <div class="jg-cuerpo" id="jg-cuerpo"></div>
        <div class="jg-pausa hidden" id="jg-pausa-ov"><div class="bt-card">
            <h3><i class="fas fa-pause"></i> Juego en pausa</h3>
            <div class="bt-acciones"><button type="button" class="bt-btn bt-primario" id="jg-seguir">Continuar</button><button type="button" class="bt-btn" id="jg-salir2">Salir</button></div>
            <p class="bt-nota">Tecla Esc para pausar o continuar.</p>
        </div></div>
    </div>`;
    raiz.querySelector('#jg-pausa').onclick = pausar;
    raiz.querySelector('#jg-seguir').onclick = reanudar;
    raiz.querySelector('#jg-salir').onclick = salir;
    raiz.querySelector('#jg-salir2').onclick = salir;
    J.onKey = (e) => {
        if (!J) return;
        if (e.key === 'Escape') { e.preventDefault(); J.pausado ? reanudar() : pausar(); return; }
        if (!J.pausado && J.g && J.g.tecla) J.g.tecla(e);
    };
    J.onVis = () => { if (document.hidden) pausar(); };
    document.addEventListener('keydown', J.onKey);
    document.addEventListener('visibilitychange', J.onVis);
    const cuerpo = raiz.querySelector('#jg-cuerpo');
    const info = raiz.querySelector('#jg-info');
    const ctx = { cuerpo, info, pool, retardo: (ms, fn) => { if (J) J.cola.push({ ms, fn }); }, fin: (r) => terminar(r) };
    J.g = id === 'lluvia' ? juegoLluvia(ctx) : id === 'parejas' ? juegoParejas(ctx) : juegoCorrecta(ctx);
    J.raf = requestAnimationFrame(bucle);
    window.scrollTo(0, 0);
}

function bucle(t) {
    if (!J) return;
    const dt = Math.min(64, t - (J.ult || t)); J.ult = t;
    if (!J.pausado && J.vivo) {
        const pend = J.cola; J.cola = [];
        for (const c of pend) { if (!J) return; c.ms -= dt; if (c.ms <= 0) c.fn(); else if (J) J.cola.push(c); }
        if (J && J.g && J.g.tick) J.g.tick(dt);
    }
    if (J) J.raf = requestAnimationFrame(bucle);
}

function pausar() {
    if (!J || !J.vivo || J.pausado) return;
    J.pausado = true;
    const ov = raiz.querySelector('#jg-pausa-ov'); if (ov) ov.classList.remove('hidden');
}
function reanudar() {
    if (!J || !J.pausado) return;
    J.pausado = false;
    const ov = raiz.querySelector('#jg-pausa-ov'); if (ov) ov.classList.add('hidden');
}

async function salir() {
    if (!J) { mostrarHub(); return; }
    if (J.vivo) pausar();
    const juego = J.juego;
    const r = await Swal.fire({ icon: 'question', title: '¿Salir del juego?', text: J.vivo ? 'Se guardará tu puntaje si superaste tu récord.' : '', showCancelButton: true, confirmButtonText: 'Salir', cancelButtonText: 'Seguir jugando', confirmButtonColor: '#1a73e8' });
    if (!r.isConfirmed) { reanudar(); return; }
    if (J && J.vivo && J.g && J.g.puntaje) {
        const p = J.g.puntaje();
        if (p > 0) await guardarProg(juego, p, 0, true);
    }
    mostrarHub();
}

function detener() {
    if (!J) return;
    cancelAnimationFrame(J.raf);
    document.removeEventListener('keydown', J.onKey);
    document.removeEventListener('visibilitychange', J.onVis);
    J.vivo = false; J = null;
}

async function terminar(r) {
    // r: { score, pct, titulo, lineas:[], detalle?:html }
    if (!J) return;
    const juego = J.juego;
    J.vivo = false;
    const g = await guardarProg(juego, r.score, r.pct, false);
    try { Q.acceso('juego_jugado', { materia: (Q.materias().find(m => m.id === materiaId) || {}).nombre || materiaId, detalle: `${JUEGOS[juego].nombre} · ${r.score} pts` }); } catch (e) { /* auditoría opcional */ }
    const cuerpo = raiz.querySelector('#jg-cuerpo'); if (!cuerpo) return;
    raiz.querySelector('#jg-pausa').disabled = true;
    cuerpo.innerHTML = `<div class="bt-card jg-res">
        <h3>${esc(r.titulo)}</h3>
        <div class="jg-res-pts"><b>${r.score}</b><span>puntos</span></div>
        ${g.record ? '<p class="jg-record"><i class="fas fa-star"></i> ¡Nuevo récord!</p>' : `<p class="bt-nota">Tu récord: ${prog[`${juego}_${materiaId}`].mejor} pts</p>`}
        <ul class="jg-res-lin">${r.lineas.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
        ${r.detalle || ''}
        <div class="bt-acciones" style="justify-content:center"><button type="button" class="bt-btn bt-primario" id="jg-otra">Jugar otra vez</button><button type="button" class="bt-btn" id="jg-menu">Volver al menú</button></div>
    </div>`;
    raiz.querySelector('#jg-otra').onclick = () => iniciarJuego(juego);
    raiz.querySelector('#jg-menu').onclick = () => mostrarHub();
}

// ----------------------------------------------------------------
// JUEGO 1: LLUVIA
// ----------------------------------------------------------------
function juegoLluvia(ctx) {
    const { cuerpo, info, pool } = ctx;
    const total = Math.min(12, pool.length);
    const preg = elegir(pool, total, 'lluvia').map(prep);
    let i = 0, vidas = 3, pts = 0, aciertos = 0, combo = 0, estado = 'cae', cartas = [], vel = 0, H = 0, q = null;
    cuerpo.innerHTML = `<div class="jg-ll-hud"><span id="ll-vidas"></span><span id="ll-prog"></span></div>
        <div class="jg-ll-preg" id="ll-preg"></div><div class="jg-ll-arena" id="ll-arena"></div>`;
    const pregEl = cuerpo.querySelector('#ll-preg'), arena = cuerpo.querySelector('#ll-arena');

    function hud() {
        cuerpo.querySelector('#ll-vidas').innerHTML = [0, 1, 2].map(k => `<i class="fas fa-heart${k < vidas ? '' : ' perdida'}"></i>`).join('');
        cuerpo.querySelector('#ll-prog').textContent = `Pregunta ${Math.min(i + 1, total)} de ${total}`;
        info.textContent = `${pts} pts`;
    }
    function flota(txt, cls) {
        const f = document.createElement('div'); f.className = 'jg-flota ' + (cls || ''); f.textContent = txt; arena.appendChild(f);
        setTimeout(() => f.remove(), 1100);
    }
    function nueva() {
        if (i >= total || vidas <= 0) return cerrarJuego();
        q = preg[i]; estado = 'cae'; hud();
        pregEl.innerHTML = esc(q.t) + imgHtml(q);
        arena.innerHTML = '';
        const W = arena.clientWidth; H = arena.clientHeight;
        const cols = W < 520 ? 2 : 4, sep = 8, cw = (W - (cols + 1) * sep) / cols;
        cartas = q.o.map((txt, k) => {
            const el = document.createElement('button'); el.type = 'button'; el.className = 'jg-carta'; el.dataset.k = k;
            el.textContent = txt; el.style.width = cw + 'px'; el.style.left = (sep + (k % cols) * (cw + sep)) + 'px';
            arena.appendChild(el); return { el, k, y: 0, h: 0 };
        });
        cartas.forEach(c => { c.h = c.el.offsetHeight; });
        const hmax = Math.max(...cartas.map(c => c.h));
        cartas.forEach(c => { c.y = -c.h - Math.floor(c.k / cols) * (hmax + 14) - Math.random() * 24; c.el.style.transform = `translateY(${c.y}px)`; });
        // tiempo de caída según lo que hay que leer (pregunta + opciones); acelera muy poco a lo largo del juego
        const chars = q.t.length + q.o.reduce((s, o) => s + o.length, 0);
        const seg = Math.max(18, 14 + chars / 22) * Math.max(0.8, 1 - i * 0.02);
        vel = (H + 40) / (seg * 1000);
    }
    function resolver(k) {
        if (estado !== 'cae') return;
        estado = 'fin';
        const cr = cartas.find(c => c.k === q.r);
        cartas.forEach(c => { if (c.k !== q.r && c.k !== k) c.el.classList.add('tenue'); });
        cr.el.classList.add('ok');
        if (k === q.r) {
            aciertos++; combo++;
            const gan = 10 + Math.min(combo - 1, 5) * 2 + Math.round(10 * Math.max(0, 1 - (cr.y + cr.h) / H));
            pts += gan; flota(`+${gan}` + (combo > 1 ? `  ·  racha x${combo}` : ''), 'ok');
        } else {
            if (k >= 0) cartas.find(c => c.k === k).el.classList.add('mal');
            vidas--; combo = 0; flota(k >= 0 ? 'Incorrecta' : 'Se escapó', 'mal');
        }
        hud();
        ctx.retardo(1100, () => { i++; nueva(); });
    }
    arena.addEventListener('click', (e) => { const b = e.target.closest('.jg-carta'); if (b) resolver(parseInt(b.dataset.k)); });
    function cerrarJuego() {
        const pct = Math.round(100 * aciertos / total);
        ctx.fin({ score: pts, pct, titulo: vidas > 0 ? '¡Terminaste la lluvia!' : 'Te quedaste sin vidas', lineas: [`Aciertos: ${aciertos} de ${total}`, `Vidas restantes: ${vidas}`] });
    }
    nueva();
    return {
        puntaje: () => pts,
        tick(dt) {
            if (estado !== 'cae') return;
            for (const c of cartas) { c.y += vel * dt; c.el.style.transform = `translateY(${c.y}px)`; }
            const cr = cartas.find(c => c.k === q.r);
            if (cr && cr.y + cr.h >= H) resolver(-1);
        }
    };
}

// ----------------------------------------------------------------
// JUEGO 2: PAREJAS
// ----------------------------------------------------------------
function juegoParejas(ctx) {
    const { cuerpo, info, pool } = ctx;
    const corto = (lim, limR) => pool.filter(q => (q.texto || q.pregunta).length <= lim && q.opciones[q.respuesta].length <= limR);
    let cand = corto(110, 70);
    if (cand.length < 6) cand = corto(170, 110);
    if (cand.length < 6) cand = pool;
    const PARES = 6;
    const elegidas = elegir(cand, PARES, 'parejas');
    const cartas = barajar(elegidas.flatMap((q, p) => [
        { par: p, tipo: 'Pregunta', txt: q.texto || q.pregunta },
        { par: p, tipo: 'Respuesta', txt: q.opciones[q.respuesta] }
    ]));
    let abiertas = [], bloqueo = false, intentos = 0, hechas = 0, ms = 0;
    cuerpo.innerHTML = `<p class="bt-sub" style="text-align:center">Une cada <b>pregunta</b> con su <b>respuesta</b>.</p><div class="jg-pa-grid">${cartas.map((c, k) =>
        `<button type="button" class="jg-pa-carta" data-k="${k}"><span class="jg-pa-dorso"><i class="fas fa-question"></i></span><span class="jg-pa-frente"><small>${c.tipo}</small>${esc(c.txt)}</span></button>`).join('')}</div>`;
    const els = [...cuerpo.querySelectorAll('.jg-pa-carta')];
    const fmt = () => { const s = Math.floor(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
    const hud = () => { info.textContent = `${fmt()} · ${intentos} intento${intentos === 1 ? '' : 's'}`; };
    hud();
    cuerpo.querySelector('.jg-pa-grid').addEventListener('click', (e) => {
        const b = e.target.closest('.jg-pa-carta'); if (!b || bloqueo) return;
        const k = parseInt(b.dataset.k);
        if (cartas[k].hecha || abiertas.includes(k)) return;
        b.classList.add('abierta'); abiertas.push(k);
        if (abiertas.length < 2) return;
        intentos++; hud();
        const [a, c] = abiertas;
        if (cartas[a].par === cartas[c].par) {
            cartas[a].hecha = cartas[c].hecha = true; hechas++;
            els[a].classList.add('hecha'); els[c].classList.add('hecha'); abiertas = [];
            if (hechas === PARES) ctx.retardo(700, fin);
        } else {
            bloqueo = true;
            els[a].classList.add('error'); els[c].classList.add('error');
            ctx.retardo(1300, () => { [els[a], els[c]].forEach(x => x.classList.remove('abierta', 'error')); abiertas = []; bloqueo = false; });
        }
    });
    function fin() {
        const seg = Math.floor(ms / 1000);
        const score = Math.max(10, 120 - 6 * (intentos - PARES) - Math.floor(seg / 5));
        const detalle = `<details class="jg-rev" open><summary>Repasa las parejas</summary>${elegidas.map(q => `<div class="jg-rev-f"><b>${esc(q.texto || q.pregunta)}</b><span>${esc(q.opciones[q.respuesta])}</span></div>`).join('')}</details>`;
        ctx.fin({ score, pct: Math.round(100 * PARES / intentos), titulo: '¡Todas las parejas!', lineas: [`Intentos: ${intentos} (lo ideal son ${PARES})`, `Tiempo: ${fmt()}`], detalle });
    }
    return { puntaje: () => 0, tick(dt) { if (hechas < PARES) { ms += dt; hud(); } } };
}

// ----------------------------------------------------------------
// JUEGO 3: ¿CORRECTA O NO?
// ----------------------------------------------------------------
function juegoCorrecta(ctx) {
    const { cuerpo, info, pool } = ctx;
    const total = Math.min(15, pool.length), SEG = 12;
    const preg = elegir(pool, total, 'correcta').map(prep).map(q => {
        const ok = Math.random() < 0.5;
        const malas = q.o.filter((_, k) => k !== q.r);
        return { ...q, ok, mostrada: ok ? q.o[q.r] : malas[Math.floor(Math.random() * malas.length)] };
    });
    let i = 0, pts = 0, aciertos = 0, racha = 0, resta = SEG * 1000, esperando = false, q = null;
    cuerpo.innerHTML = `<div class="jg-vf-prog"><span id="vf-n"></span><div class="jg-vf-tiempo"><span id="vf-t"></span></div></div>
        <div class="bt-card jg-vf-card"><p class="jg-vf-preg" id="vf-preg"></p><div class="jg-vf-resp"><small>Respuesta propuesta</small><div id="vf-resp"></div></div>
        <div class="jg-vf-msg" id="vf-msg"></div></div>
        <div class="jg-vf-btns"><button type="button" class="bt-btn jg-vf-no" data-v="0"><i class="fas fa-xmark"></i> Incorrecta <small>(←)</small></button>
        <button type="button" class="bt-btn jg-vf-si" data-v="1"><i class="fas fa-check"></i> Correcta <small>(→)</small></button></div>`;
    const $ = (s) => cuerpo.querySelector(s);
    function nueva() {
        if (i >= total) return cerrarJuego();
        q = preg[i]; esperando = false; resta = SEG * 1000;
        $('#vf-n').textContent = `Pregunta ${i + 1} de ${total}`;
        $('#vf-preg').innerHTML = esc(q.t) + imgHtml(q);
        $('#vf-resp').textContent = q.mostrada;
        $('#vf-msg').textContent = ''; $('#vf-msg').className = 'jg-vf-msg';
        $('#vf-resp').className = '';
        cuerpo.querySelectorAll('.jg-vf-btns button').forEach(b => b.disabled = false);
        info.textContent = `${pts} pts`;
    }
    function responder(v) {      // v: 1 correcta, 0 incorrecta, -1 sin tiempo
        if (esperando) return; esperando = true;
        cuerpo.querySelectorAll('.jg-vf-btns button').forEach(b => b.disabled = true);
        const acierto = v === (q.ok ? 1 : 0);
        const msg = $('#vf-msg');
        if (acierto) {
            aciertos++; racha++;
            const gan = 10 + Math.round(5 * resta / (SEG * 1000)) + Math.min(racha - 1, 4) * 2;
            pts += gan; msg.textContent = `¡Bien! +${gan}` + (racha > 1 ? ` · racha x${racha}` : ''); msg.classList.add('ok'); $('#vf-resp').classList.add('ok');
        } else {
            racha = 0; $('#vf-resp').classList.add('mal'); msg.classList.add('mal');
            msg.textContent = (v === -1 ? 'Se acabó el tiempo. ' : '') + (q.ok ? 'Esta SÍ era la respuesta correcta.' : `Era incorrecta. La correcta: ${q.ok === false ? q.o[q.r] : ''}`);
        }
        info.textContent = `${pts} pts`;
        ctx.retardo(acierto ? 900 : 2200, () => { i++; nueva(); });
    }
    cuerpo.querySelector('.jg-vf-btns').addEventListener('click', (e) => { const b = e.target.closest('button[data-v]'); if (b) responder(parseInt(b.dataset.v)); });
    function cerrarJuego() {
        ctx.fin({ score: pts, pct: Math.round(100 * aciertos / total), titulo: '¡Ronda terminada!', lineas: [`Aciertos: ${aciertos} de ${total}`] });
    }
    nueva();
    return {
        puntaje: () => pts,
        tecla(e) { if (e.key === 'ArrowRight') responder(1); else if (e.key === 'ArrowLeft') responder(0); },
        tick(dt) {
            if (esperando) return;
            resta -= dt; $('#vf-t').style.width = Math.max(0, 100 * resta / (SEG * 1000)) + '%';
            if (resta <= 0) responder(-1);
        }
    };
}
