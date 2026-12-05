// ================================================================
// DUELO — duelo en tiempo real entre dos estudiantes
// Módulo independiente: si algo falla aquí, los exámenes no se ven afectados.
// script.js lo carga solo cuando se abre la pestaña "Duelo" y le pasa un puente (window.QZ).
// ================================================================
import {
    doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs, addDoc, query, where, orderBy, limit,
    onSnapshot, runTransaction, increment, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
import { PERSONAJES_LOCALES, SILUETAS } from "./personajes.js";

const ALFABETO = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // sin 0/O ni 1/I/L para no confundirse
const SEG_PREGUNTA = 35;
const ESPERA_SALA_MS = 10 * 60 * 1000;                // una sala sin rival se cierra a los 10 min
const INACTIVO_MS = 90 * 1000;                        // rival sin actividad → se puede reclamar la victoria
const VIDA = 100;

let Q = null;          // puente con script.js
let db = null;
let raiz = null;       // contenedor #batallas-screen
let S = null;          // estado de la batalla en curso
let unsubLobby = null;
let personajes = null;
let pjElegido = null;

const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const barajar = (l) => { const a = l.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const fmtSeg = (ms) => { const s = Math.round(ms / 1000); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

export function activa() { return !!(S && S.fase && S.fase !== 'resultado'); }

export function cerrar() {
    if (unsubLobby) { unsubLobby(); unsubLobby = null; }
}

export async function abrir(api) {
    Q = api; db = api.db; raiz = document.getElementById('batallas-screen');
    if (S && S.fase) { return; }          // hay una batalla en curso: se deja la pantalla como está
    await mostrarLobby();
}

// ----------------------------------------------------------------
// PERSONAJES
// ----------------------------------------------------------------
async function cargarPersonajes(forzar = false) {
    if (personajes && !forzar) return personajes;
    let lista = PERSONAJES_LOCALES.map(p => ({ id: p.id, nombre: p.nombre, img: p.archivo }));
    try {
        const snap = await getDocs(collection(db, 'personajes'));
        const remotos = snap.docs.map(d => ({ id: d.id, ...d.data() }))
            .filter(p => p.activo !== false && p.img)
            .sort((a, b) => (a.orden || 0) - (b.orden || 0));
        lista = lista.concat(remotos.map(p => ({ id: p.id, nombre: p.nombre, img: p.img })));
    } catch (e) { console.warn('No se pudieron leer los personajes:', e); }
    personajes = lista.length ? lista : SILUETAS;
    return personajes;
}
function buscarPj(id) {
    return (personajes || SILUETAS).find(p => p.id === id) || SILUETAS[0];
}

// ----------------------------------------------------------------
// LOBBY
// ----------------------------------------------------------------
async function mostrarLobby() {
    cerrar();
    S = null;
    const u = Q.usuario();
    raiz.innerHTML = `<div class="bt-wrap"><p class="bt-cargando"><i class="fas fa-spinner fa-spin"></i> Cargando duelos…</p></div>`;
    await cargarPersonajes();
    if (!pjElegido || !personajes.some(p => p.id === pjElegido)) pjElegido = localStorage.getItem('qz_bt_pj');
    if (!pjElegido || !personajes.some(p => p.id === pjElegido)) pjElegido = personajes[0].id;
    const apodo = localStorage.getItem('qz_bt_apodo') || (u.nombre || u.email).split(' ')[0];
    const materias = Q.materias();

    raiz.innerHTML = `
    <div class="bt-wrap">
        ${Q.volver ? '<button type="button" class="bt-btn bt-volver" id="bt-volver"><i class="fas fa-arrow-left"></i> Aprende jugando</button>' : ''}
        <div class="bt-cab"><h2><i class="fas fa-hand-fist"></i> Duelo</h2><p>Reta a un compañero: respondan las mismas preguntas y cada acierto le quita vida a tu rival.</p></div>

        <div class="bt-card">
            <h3>1. Elige tu personaje${u.esAdmin ? ' <a class="bt-gestionar" href="admin.html#personajes" title="Subir, cambiar o desactivar personajes"><i class="fas fa-cog"></i> Gestionar personajes</a>' : ''}</h3>
            <div class="bt-pjs" id="bt-pjs">${personajes.map(p => `
                <button type="button" class="bt-pj-card${p.id === pjElegido ? ' sel' : ''}" data-id="${esc(p.id)}">
                    <img src="${esc(p.img)}" alt="" loading="lazy"><span>${esc(p.nombre)}</span>
                </button>`).join('')}</div>
        </div>

        <div class="bt-card">
            <h3>2. Apodo y materia</h3>
            <div class="bt-form">
                <label>Tu apodo<input type="text" id="bt-apodo" maxlength="16" value="${esc(apodo)}" placeholder="Tu apodo"></label>
                <label>Materia<select id="bt-materia">${materias.map(m => `<option value="${esc(m.id)}">${esc(m.nombre)}</option>`).join('')}</select></label>
            </div>
            <div class="bt-form">
                <label>Preguntas<select id="bt-largo"><option value="10">10 preguntas</option><option value="20">20 preguntas (duelo largo)</option></select></label>
                <label>Tipo de sala<select id="bt-tipo"><option value="privada">Privada (solo con código)</option><option value="abierta">Abierta (aparece en la lista)</option></select></label>
            </div>
            <div class="bt-acciones">
                <button type="button" class="bt-btn bt-primario" id="bt-crear"><i class="fas fa-plus"></i> Crear sala</button>
                <span class="bt-sep"></span>
                <input type="text" id="bt-codigo" maxlength="5" placeholder="Código" autocomplete="off" spellcheck="false">
                <button type="button" class="bt-btn" id="bt-unirme">Unirme</button>
            </div>
        </div>

        <div class="bt-card">
            <h3>Salas abiertas</h3>
            <div id="bt-abiertas" class="bt-lista"><p class="bt-vacio">Buscando salas…</p></div>
        </div>

        <div class="bt-card">
            <h3>Ranking</h3>
            <div id="bt-ranking"><button type="button" class="bt-btn" id="bt-ver-rank"><i class="fas fa-trophy"></i> Ver ranking</button></div>
        </div>
    </div>`;

    raiz.querySelector('#bt-pjs').onclick = (e) => {
        const b = e.target.closest('.bt-pj-card'); if (!b) return;
        pjElegido = b.dataset.id; localStorage.setItem('qz_bt_pj', pjElegido);
        raiz.querySelectorAll('.bt-pj-card').forEach(x => x.classList.toggle('sel', x === b));
    };
    if (Q.volver) raiz.querySelector('#bt-volver').onclick = Q.volver;
    if (Q.materiaInicial && materias.some(m => m.id === Q.materiaInicial)) raiz.querySelector('#bt-materia').value = Q.materiaInicial;
    raiz.querySelector('#bt-crear').onclick = crearSala;
    raiz.querySelector('#bt-unirme').onclick = () => unirse(raiz.querySelector('#bt-codigo').value);
    raiz.querySelector('#bt-codigo').oninput = (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
    raiz.querySelector('#bt-ver-rank').onclick = verRanking;
    escucharAbiertas();
}

function escucharAbiertas() {
    const caja = raiz.querySelector('#bt-abiertas');
    const yo = Q.usuario().email;
    try {
        const q = query(collection(db, 'batallas'), where('abierta', '==', true), where('estado', '==', 'espera'), limit(12));
        unsubLobby = onSnapshot(q, (snap) => {
            const ahora = Date.now();
            const salas = snap.docs.map(d => ({ id: d.id, ...d.data() }))
                .filter(s => s.a && s.a.email !== yo && !s.b && ahora - (s.creado || 0) < ESPERA_SALA_MS);
            if (!salas.length) { caja.innerHTML = '<p class="bt-vacio">No hay salas abiertas ahora. Crea una y comparte el código.</p>'; return; }
            caja.innerHTML = salas.map(s => `
                <div class="bt-sala">
                    <img src="${esc(buscarPj(s.a.pj).img)}" alt="">
                    <div><strong>${esc(s.a.apodo)}</strong><small>${esc(s.materiaNombre)} · ${s.n} preguntas</small></div>
                    <button type="button" class="bt-btn bt-primario" data-codigo="${esc(s.id)}">Unirme</button>
                </div>`).join('');
            caja.querySelectorAll('[data-codigo]').forEach(b => b.onclick = () => unirse(b.dataset.codigo));
        }, () => { caja.innerHTML = '<p class="bt-vacio">No se pudo leer la lista de salas.</p>'; });
    } catch (e) { caja.innerHTML = '<p class="bt-vacio">No se pudo leer la lista de salas.</p>'; }
}

async function verRanking() {
    const caja = raiz.querySelector('#bt-ranking');
    caja.innerHTML = '<p class="bt-vacio"><i class="fas fa-spinner fa-spin"></i> Cargando…</p>';
    try {
        const snap = await getDocs(query(collection(db, 'ranking_batallas'), orderBy('puntos', 'desc'), limit(20)));
        const yo = Q.usuario().email;
        if (snap.empty) { caja.innerHTML = '<p class="bt-vacio">Aún no hay duelos jugados.</p>'; return; }
        caja.innerHTML = `<table class="bt-rank"><thead><tr><th>#</th><th>Jugador</th><th>Pts</th><th>V</th><th>E</th><th>D</th></tr></thead><tbody>` +
            snap.docs.map((d, i) => { const r = d.data(); return `<tr class="${d.id === yo ? 'yo' : ''}"><td>${i + 1}</td><td><img src="${esc(buscarPj(r.pj).img)}" alt=""> ${esc(r.apodo)}</td><td>${r.puntos || 0}</td><td>${r.v || 0}</td><td>${r.e || 0}</td><td>${r.d || 0}</td></tr>`; }).join('') +
            `</tbody></table><p class="bt-nota">Victoria = 3 puntos · Empate = 1 · Derrota = 0</p>`;
    } catch (e) {
        caja.innerHTML = '<p class="bt-vacio">No se pudo cargar el ranking.</p>';
    }
}

// ----------------------------------------------------------------
// CREAR / UNIRSE
// ----------------------------------------------------------------
function codigoNuevo() { let c = ''; for (let i = 0; i < 5; i++) c += ALFABETO[Math.floor(Math.random() * ALFABETO.length)]; return c; }

function preguntaAptas(docs) {
    const imgOpc = /\.(png|jpe?g|gif|webp|svg)(\?.*)?$/i;
    return docs.map(d => ({ id: d.id, ...d.data() })).filter(q =>
        !q.tipo && typeof q.respuesta === 'number' && Array.isArray(q.opciones) && q.opciones.length >= 2 &&
        q.opciones.every(o => typeof o === 'string' && o.trim() && !imgOpc.test(o.trim())) &&
        q.respuesta >= 0 && q.respuesta < q.opciones.length && (q.texto || q.pregunta));
}

function jugadorLocal() {
    const u = Q.usuario();
    const apodo = (raiz.querySelector('#bt-apodo')?.value || '').trim().slice(0, 16) || (u.nombre || u.email).split(' ')[0];
    localStorage.setItem('qz_bt_apodo', apodo);
    return { email: u.email, apodo, pj: pjElegido };
}

async function crearSala() {
    const btn = raiz.querySelector('#bt-crear'); btn.disabled = true;
    try {
        const materiaId = raiz.querySelector('#bt-materia').value;
        const n = parseInt(raiz.querySelector('#bt-largo').value) || 10;
        const abierta = raiz.querySelector('#bt-tipo').value === 'abierta';
        const mat = Q.materias().find(m => m.id === materiaId);
        if (!materiaId) { Swal.fire({ icon: 'info', title: 'Elige una materia', confirmButtonColor: '#1a73e8' }); return; }
        // Verificación facial antes del duelo (si el administrador la activó)
        if (Q.puerta && !(await Q.puerta({ modo: 'juego', materiaId, materia: mat ? mat.nombre : materiaId }))) return;

        const snap = await getDocs(collection(db, `bancos_preguntas/${materiaId}/preguntas`));
        const visibles = new Set((Q.filtrar ? Q.filtrar(materiaId, snap.docs.map(d => ({ id: d.id, ...d.data() }))) : snap.docs).map(d => d.id));
        const aptas = preguntaAptas(snap.docs.filter(d => visibles.has(d.id)));
        if (aptas.length < n) {
            Swal.fire({ icon: 'info', title: 'Faltan preguntas', html: `Esta materia tiene <b>${aptas.length}</b> preguntas de una sola respuesta y se necesitan <b>${n}</b>. Prueba con otra materia${n === 20 ? ' o con 10 preguntas' : ''}.`, confirmButtonColor: '#1a73e8' });
            return;
        }
        const preguntas = barajar(aptas).slice(0, n).map(q => {
            const orden = barajar(q.opciones.map((_, i) => i));
            return { t: q.texto || q.pregunta, o: orden.map(i => q.opciones[i]), r: orden.indexOf(q.respuesta), im: q.imagen_url || '' };
        });

        let codigo = '', libre = false;
        for (let k = 0; k < 6 && !libre; k++) { codigo = codigoNuevo(); libre = !(await getDoc(doc(db, 'batallas', codigo))).exists(); }
        if (!libre) throw new Error('No se pudo generar un código libre');

        const yo = jugadorLocal();
        const ahora = Date.now();
        await setDoc(doc(db, 'batallas', codigo), {
            materiaId, materiaNombre: mat ? mat.nombre : materiaId, n, abierta, estado: 'espera',
            creado: ahora, expira: new Date(ahora + 3 * 3600 * 1000),   // para la política TTL de Firestore
            a: yo, b: null, preguntas
        });
        Q.acceso('batalla_creada', { materia: mat ? mat.nombre : materiaId, detalle: `Sala ${codigo} · ${n} preguntas · ${abierta ? 'abierta' : 'privada'}` });
        entrarSala(codigo, 'a');
    } catch (e) {
        console.error(e);
        Swal.fire({ icon: 'error', title: 'No se pudo crear la sala', text: 'Revisa tu conexión e inténtalo de nuevo.', confirmButtonColor: '#1a73e8' });
    } finally { btn.disabled = false; }
}

async function unirse(codigoCrudo) {
    const codigo = String(codigoCrudo || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (codigo.length !== 5) { Swal.fire({ icon: 'info', title: 'Código incompleto', text: 'El código tiene 5 caracteres.', confirmButtonColor: '#1a73e8' }); return; }
    const yo = jugadorLocal();
    if (Q.puerta && !(await Q.puerta({ modo: 'juego', materiaId: '', materia: 'Duelo · sala ' + codigo }))) return;
    try {
        const ref = doc(db, 'batallas', codigo);
        await runTransaction(db, async (tx) => {
            const s = await tx.get(ref);
            if (!s.exists()) throw new Error('NOEXISTE');
            const d = s.data();
            if (d.b || d.estado !== 'espera') throw new Error('LLENA');
            if (d.a.email === yo.email) throw new Error('PROPIA');
            if (Date.now() - (d.creado || 0) > ESPERA_SALA_MS) throw new Error('NOEXISTE');
            tx.update(ref, { b: yo, estado: 'jugando', inicio: Date.now() });
        });
        Q.acceso('batalla_unida', { detalle: `Sala ${codigo}` });
        entrarSala(codigo, 'b');
    } catch (e) {
        const m = { NOEXISTE: 'Esa sala no existe o ya se cerró.', LLENA: 'Esa sala ya está completa.', PROPIA: 'Esa sala es tuya: comparte el código con tu rival.' }[e.message] || 'No se pudo entrar a la sala. Inténtalo de nuevo.';
        Swal.fire({ icon: 'info', title: 'No se pudo entrar', text: m, confirmButtonColor: '#1a73e8' });
    }
}

// ----------------------------------------------------------------
// SALA EN TIEMPO REAL
// ----------------------------------------------------------------
function entrarSala(codigo, yo) {
    cerrar();
    S = {
        codigo, yo, rival: yo === 'a' ? 'b' : 'a', ref: doc(db, 'batallas', codigo), d: null,
        fase: yo === 'a' ? 'espera' : 'cuenta', idx: 0, n: 0, dano: 0, ok: 0, tiempo: 0, inicioMs: 0,
        timer: null, bloqueada: false, procesado: false, ultRival: 0, unsub: null, avisoInactivo: null, golpesVistos: 0, hpYoMostrado: VIDA
    };
    window.QZ_BATALLA_ACTIVA = true;
    S.unsub = onSnapshot(S.ref, alSala, (err) => console.warn('Sala:', err));
    if (yo === 'a') pantallaEspera();
}

function limpiarSala() {
    if (!S) return;
    clearInterval(S.timer); clearInterval(S.avisoInactivo); clearTimeout(S.cierre);
    if (S.unsub) S.unsub();
    document.removeEventListener('visibilitychange', alCambiarFoco);
    window.QZ_BATALLA_ACTIVA = false;
    S = null;
}
async function salirAlLobby() { limpiarSala(); await mostrarLobby(); }

function alSala(snap) {
    if (!S) return;
    if (!snap.exists()) {
        if (S.fase === 'resultado') return;
        const era = S.fase;
        limpiarSala();
        Swal.fire({ icon: 'info', title: 'La sala se cerró', text: era === 'espera' ? 'La sala ya no está disponible.' : 'Tu rival salió y la sala se cerró.', confirmButtonColor: '#1a73e8' });
        mostrarLobby();
        return;
    }
    const d = snap.data(); S.d = d;
    if (S.fase === 'espera') { if (d.b) iniciarCuenta(); return; }
    if (S.fase === 'cuenta') { if (!S.enCuenta) iniciarCuenta(); return; }
    if (S.fase === 'duelo' || S.fase === 'esperando') {
        actualizarBarras();
        // jugando aún: solo se corta si hay abandono; esperando: se termina cuando ambos acabaron
        if (S.fase === 'esperando' ? finalizada(d) : d.estado === 'fin') terminar();
        return;
    }
    if (S.fase === 'resultado') verificarLimpieza();
}

function finalizada(d) { return d.estado === 'fin' || (d.pa?.fin && d.pb?.fin); }

// ---- Espera de rival (quien creó la sala) ----
function pantallaEspera() {
    raiz.innerHTML = `
    <div class="bt-wrap bt-centro">
        <div class="bt-card">
            <p class="bt-sub">Comparte este código con tu rival</p>
            <div class="bt-codigo" id="bt-cod-grande">${esc(S.codigo)}</div>
            <div class="bt-acciones" style="justify-content:center">
                <button type="button" class="bt-btn" id="bt-copiar"><i class="fas fa-copy"></i> Copiar</button>
                <button type="button" class="bt-btn" id="bt-cancelar">Cancelar sala</button>
            </div>
            <p class="bt-espera"><i class="fas fa-spinner fa-spin"></i> Esperando rival…</p>
            <p class="bt-nota">Si nadie entra en 10 minutos, la sala se cierra sola.</p>
        </div>
    </div>`;
    raiz.querySelector('#bt-copiar').onclick = async () => {
        try { await navigator.clipboard.writeText(S.codigo); raiz.querySelector('#bt-copiar').innerHTML = '<i class="fas fa-check"></i> Copiado'; } catch (e) { /* sin portapapeles */ }
    };
    raiz.querySelector('#bt-cancelar').onclick = async () => {
        const ref = S.ref; limpiarSala();
        try { await deleteDoc(ref); } catch (e) { /* ya no existe */ }
        mostrarLobby();
    };
    S.cierre = setTimeout(async () => {
        if (S && S.fase === 'espera') { const ref = S.ref; limpiarSala(); try { await deleteDoc(ref); } catch (e) { } Swal.fire({ icon: 'info', title: 'Sala cerrada', text: 'Nadie entró en 10 minutos.', confirmButtonColor: '#1a73e8' }); mostrarLobby(); }
    }, ESPERA_SALA_MS);
}

// ---- Cuenta regresiva ----
function iniciarCuenta() {
    clearTimeout(S.cierre);
    S.fase = 'cuenta'; S.enCuenta = true;
    S.n = S.d.preguntas.length;
    pintarDuelo();
    const cuenta = raiz.querySelector('#bt-cuenta');
    let c = 3;
    cuenta.classList.remove('hidden'); cuenta.textContent = c;
    const t = setInterval(() => {
        if (!S) { clearInterval(t); return; }
        c--;
        if (c > 0) { cuenta.textContent = c; return; }
        clearInterval(t);
        cuenta.textContent = '¡Pelea!';
        setTimeout(() => { if (!S) return; cuenta.classList.add('hidden'); S.fase = 'duelo'; S.inicioMs = Date.now(); S.ultRival = Date.now(); document.addEventListener('visibilitychange', alCambiarFoco); mostrarPregunta(); }, 600);
    }, 1000);
}

function alCambiarFoco() {
    if (document.hidden && S && S.fase === 'duelo') Q.acceso('perder_foco', { motivo: 'Salió de la pestaña durante una batalla' });
}

// ---- Pantalla del duelo (modelo C) ----
function pjDe(j) { const x = S.d[j]; return { apodo: x.apodo, p: buscarPj(x.pj) }; }

function pintarDuelo() {
    const yo = pjDe(S.yo), ri = pjDe(S.rival);
    raiz.innerHTML = `
    <div class="bt-duelo">
        <div class="bt-hud">
            <div class="bt-hp bt-hp-yo"><div class="bt-hp-nom"><span>${esc(yo.apodo)}</span><b id="bt-hp-yo-n">${VIDA}</b></div><div class="bt-hp-barra"><i id="bt-hp-yo"></i></div></div>
            <div class="bt-reloj" id="bt-reloj">${SEG_PREGUNTA}</div>
            <div class="bt-hp bt-hp-ri"><div class="bt-hp-nom"><b id="bt-hp-ri-n">${VIDA}</b><span>${esc(ri.apodo)}</span></div><div class="bt-hp-barra"><i id="bt-hp-ri"></i></div><small id="bt-prog-ri">0/${S.n}</small></div>
        </div>
        <div class="bt-arena">
            <div class="bt-pj bt-pj-yo" id="bt-pj-yo"><img src="${esc(yo.p.img)}" alt=""></div>
            <i class="fas fa-bolt bt-rayo" id="bt-rayo"></i>
            <div class="bt-pj bt-pj-ri" id="bt-pj-ri"><img src="${esc(ri.p.img)}" alt=""></div>
            <span class="bt-dano bt-dano-yo" id="bt-dano-yo"></span><span class="bt-dano bt-dano-ri" id="bt-dano-ri"></span>
            <div class="bt-suelo"></div>
            <div class="bt-cuenta hidden" id="bt-cuenta"></div>
        </div>
        <div class="bt-panel" id="bt-panel"></div>
    </div>`;
    actualizarBarras();
}

function actualizarBarras() {
    if (!S || !S.d) return;
    const pr = S.d['p' + S.rival] || {}, pm = S.d['p' + S.yo] || {};
    const hpYo = Math.max(0, VIDA - (pr.dano || 0));      // mi vida = 100 − el daño que me hizo el rival
    const hpRi = Math.max(0, VIDA - (pm.dano || 0));
    const setB = (id, v) => { const e = raiz.querySelector(id); if (e) { e.style.width = v + '%'; e.className = v <= 25 ? 'bajo' : v <= 55 ? 'medio' : ''; } };
    setB('#bt-hp-yo', hpYo); setB('#bt-hp-ri', hpRi);
    const ny = raiz.querySelector('#bt-hp-yo-n'), nr = raiz.querySelector('#bt-hp-ri-n');
    if (ny) ny.textContent = Math.round(hpYo); if (nr) nr.textContent = Math.round(hpRi);
    const pg = raiz.querySelector('#bt-prog-ri'); if (pg) pg.textContent = `${pr.n || 0}/${S.n}`;
    if (pr.ult) S.ultRival = pr.ult;
    if (hpYo < S.hpYoMostrado) {      // el rival acertó: golpe sobre mí
        golpe('yo', S.hpYoMostrado - hpYo);
    }
    S.hpYoMostrado = hpYo;
}

function golpe(quien, cantidad) {
    const pj = raiz.querySelector('#bt-pj-' + quien), num = raiz.querySelector('#bt-dano-' + quien), rayo = raiz.querySelector('#bt-rayo');
    if (!pj) return;
    pj.classList.remove('bt-golpe'); void pj.offsetWidth; pj.classList.add('bt-golpe');
    if (num) { num.textContent = '-' + Math.round(cantidad); num.classList.remove('on'); void num.offsetWidth; num.classList.add('on'); }
    if (rayo) { rayo.classList.remove('on'); void rayo.offsetWidth; rayo.classList.add('on'); }
}

function mostrarPregunta() {
    if (!S) return;
    const q = S.d.preguntas[S.idx];
    S.bloqueada = false;
    const panel = raiz.querySelector('#bt-panel');
    panel.innerHTML = `
        <div class="bt-prog">Pregunta ${S.idx + 1} de ${S.n}</div>
        ${q.im ? `<img class="bt-qimg" src="${esc(q.im)}" alt="">` : ''}
        <div class="bt-q">${esc(q.t)}</div>
        <div class="bt-ops">${q.o.map((o, i) => `<button type="button" class="bt-op" data-i="${i}"><b>${String.fromCharCode(65 + i)}.</b> ${esc(o)}</button>`).join('')}</div>`;
    panel.querySelector('.bt-ops').onclick = (e) => { const b = e.target.closest('.bt-op'); if (b) responder(parseInt(b.dataset.i)); };
    S.limite = Date.now() + SEG_PREGUNTA * 1000;
    S.inicioPreg = Date.now();
    clearInterval(S.timer);
    const reloj = raiz.querySelector('#bt-reloj');
    const tick = () => {
        const rest = Math.max(0, Math.ceil((S.limite - Date.now()) / 1000));
        reloj.textContent = rest; reloj.classList.toggle('urge', rest <= 10);
        if (rest <= 0 && !S.bloqueada) responder(-1);
    };
    tick(); S.timer = setInterval(tick, 250);
}

async function responder(i) {
    if (!S || S.bloqueada) return;
    S.bloqueada = true; clearInterval(S.timer);
    const q = S.d.preguntas[S.idx];
    const rest = Math.max(0, (S.limite - Date.now()) / 1000);
    const acierto = i === q.r;
    const maxPreg = VIDA / S.n;
    const dano = acierto ? maxPreg * (0.7 + 0.3 * Math.min(1, rest / SEG_PREGUNTA)) : 0;
    S.dano = Math.round((S.dano + dano) * 10) / 10;
    if (acierto) S.ok++;
    S.tiempo += Math.min(SEG_PREGUNTA * 1000, Date.now() - S.inicioPreg);
    S.idx++;
    const fin = S.idx >= S.n;

    raiz.querySelectorAll('.bt-op').forEach((b, k) => {
        b.disabled = true;
        if (k === q.r) b.classList.add('ok'); else if (k === i) b.classList.add('mal');
    });
    if (acierto) {
        golpe('ri', dano);
        const pj = raiz.querySelector('#bt-pj-yo'); pj.classList.remove('bt-ataca'); void pj.offsetWidth; pj.classList.add('bt-ataca');
    }
    // se refleja de inmediato en pantalla y se guarda en la sala (una escritura por pregunta)
    const prog = { n: S.idx, dano: S.dano, ok: S.ok, tiempo: S.tiempo, ult: Date.now(), fin };
    const pr = raiz.querySelector('#bt-hp-ri'); if (pr) { const v = Math.max(0, VIDA - S.dano); pr.style.width = v + '%'; pr.className = v <= 25 ? 'bajo' : v <= 55 ? 'medio' : ''; raiz.querySelector('#bt-hp-ri-n').textContent = Math.round(v); }
    try { await updateDoc(S.ref, { ['p' + S.yo]: prog }); } catch (e) { console.warn('No se pudo guardar el avance:', e); }
    if (!S) return;

    setTimeout(() => {
        if (!S) return;
        if (fin) { pantallaEsperando(); if (S.d && finalizada({ ...S.d, ['p' + S.yo]: prog })) terminar(); }
        else mostrarPregunta();
    }, 1100);
}

// ---- Terminé yo, falta el rival ----
function pantallaEsperando() {
    S.fase = 'esperando';
    document.removeEventListener('visibilitychange', alCambiarFoco);
    const pr = S.d['p' + S.rival] || {};
    raiz.querySelector('#bt-panel').innerHTML = `
        <div class="bt-esperando">
            <i class="fas fa-hourglass-half"></i>
            <h3>Esperando a tu rival…</h3>
            <p id="bt-esp-n">${pr.n || 0}/${S.n} preguntas</p>
            <button type="button" class="bt-btn hidden" id="bt-reclamar">Mi rival no responde: reclamar victoria</button>
        </div>`;
    raiz.querySelector('#bt-reloj').textContent = '✓';
    raiz.querySelector('#bt-reloj').classList.remove('urge');
    clearInterval(S.avisoInactivo);
    S.avisoInactivo = setInterval(() => {
        if (!S || S.fase !== 'esperando') return;
        const p = S.d['p' + S.rival] || {};
        const n = raiz.querySelector('#bt-esp-n'); if (n) n.textContent = `${p.n || 0}/${S.n} preguntas`;
        const ult = p.ult || S.d.inicio || S.ultRival;
        const btn = raiz.querySelector('#bt-reclamar');
        if (btn && Date.now() - ult > INACTIVO_MS && !p.fin) btn.classList.remove('hidden');
    }, 4000);
    raiz.querySelector('#bt-reclamar').onclick = async () => {
        try { await updateDoc(S.ref, { estado: 'fin', abandono: S.rival }); } catch (e) { Swal.fire({ icon: 'error', title: 'No se pudo reclamar', confirmButtonColor: '#1a73e8' }); }
    };
}

// ---- Resultado ----
function calcular(d) {
    const pa = d.pa || {}, pb = d.pb || {};
    const mi = S.yo === 'a' ? pa : pb, ri = S.yo === 'a' ? pb : pa;
    let r;
    if (d.abandono) r = d.abandono === S.yo ? 'd' : 'v';
    else if ((mi.dano || 0) > (ri.dano || 0)) r = 'v';
    else if ((mi.dano || 0) < (ri.dano || 0)) r = 'd';
    else if ((mi.tiempo || 0) < (ri.tiempo || 0)) r = 'v';
    else if ((mi.tiempo || 0) > (ri.tiempo || 0)) r = 'd';
    else r = 'e';
    return { r, mi, ri };
}

async function terminar() {
    if (!S || S.procesado) return;
    S.procesado = true;
    clearInterval(S.timer); clearInterval(S.avisoInactivo);
    document.removeEventListener('visibilitychange', alCambiarFoco);
    S.fase = 'resultado';
    const d = S.d, { r, mi, ri } = calcular(d);
    const yo = pjDe(S.yo), rv = pjDe(S.rival);
    const pts = r === 'v' ? 3 : r === 'e' ? 1 : 0;
    const titulo = r === 'v' ? '¡Ganaste!' : r === 'd' ? 'Perdiste' : 'Empate';
    const nota = d.abandono ? (d.abandono === S.yo ? 'Abandonaste la batalla.' : 'Tu rival dejó de responder.') : '';
    const pct = S.n ? Math.round(((mi.ok || 0) / S.n) * 100) : 0;
    const matNombre = d.materiaNombre, codigo = S.codigo, apodoRival = rv.apodo;

    raiz.innerHTML = `
    <div class="bt-wrap bt-centro">
        <div class="bt-card bt-res bt-res-${r}">
            <h2>${titulo}</h2>${nota ? `<p class="bt-nota">${nota}</p>` : ''}
            <div class="bt-res-pjs">
                <div><img src="${esc(yo.p.img)}" alt=""><b>${esc(yo.apodo)}</b></div>
                <span>vs</span>
                <div><img class="rv" src="${esc(rv.p.img)}" alt=""><b>${esc(rv.apodo)}</b></div>
            </div>
            <table class="bt-res-tab">
                <tr><th></th><th>Tú</th><th>${esc(rv.apodo)}</th></tr>
                <tr><td>Aciertos</td><td>${mi.ok || 0}/${S.n}</td><td>${ri.ok || 0}/${S.n}</td></tr>
                <tr><td>Daño causado</td><td>${Math.round(mi.dano || 0)}</td><td>${Math.round(ri.dano || 0)}</td></tr>
                <tr><td>Tiempo total</td><td>${fmtSeg(mi.tiempo || 0)}</td><td>${fmtSeg(ri.tiempo || 0)}</td></tr>
            </table>
            <p class="bt-pts">+${pts} punto${pts === 1 ? '' : 's'} · <span id="bt-mi-rec">guardando…</span></p>
            <div class="bt-acciones" style="justify-content:center">
                <button type="button" class="bt-btn bt-primario" id="bt-otra">Otro duelo</button>
            </div>
        </div>
    </div>`;
    raiz.querySelector('#bt-otra').onclick = () => { salirAlLobby(); };

    // ranking + historial + auditoría + confirmación de limpieza (cada jugador guarda solo lo suyo)
    const u = Q.usuario();
    let rec = null;
    try {
        const refR = doc(db, 'ranking_batallas', u.email);
        await setDoc(refR, {
            email: u.email, apodo: yo.apodo, pj: S.d[S.yo].pj, ult: Date.now(),
            v: increment(r === 'v' ? 1 : 0), e: increment(r === 'e' ? 1 : 0), d: increment(r === 'd' ? 1 : 0),
            puntos: increment(pts), batallas: increment(1), dano: increment(Math.round(mi.dano || 0))
        }, { merge: true });
        rec = (await getDoc(refR)).data();
    } catch (e) { console.warn('Ranking no guardado:', e); }
    const el = raiz.querySelector('#bt-mi-rec');
    if (el) el.textContent = rec ? `tu récord: ${rec.v || 0} V · ${rec.e || 0} E · ${rec.d || 0} D (${rec.puntos || 0} pts)` : 'no se pudo actualizar el ranking';
    try {
        await addDoc(collection(db, 'historial_intentos'), {
            email: u.email, nombre: u.nombre || u.email, materiaId: d.materiaId, materia: matNombre,
            modo: 'batalla', rival: apodoRival, resultado: r === 'v' ? 'victoria' : r === 'd' ? 'derrota' : 'empate',
            correctas: mi.ok || 0, total: S.n, porcentaje: pct, aprobado: r === 'v',
            dano: Math.round(mi.dano || 0), duracionSeg: Math.round((mi.tiempo || 0) / 1000),
            fechaMs: Date.now(), fecha: serverTimestamp()
        });
    } catch (e) { console.warn('Historial no guardado:', e); }
    Q.acceso('batalla_terminada', { materia: matNombre, detalle: `Sala ${codigo} · ${titulo} vs ${apodoRival} · ${mi.ok || 0}/${S.n} aciertos` });
    if (!S) return;
    try { await updateDoc(S.ref, { [`p${S.yo}.listo`]: true }); } catch (e) { /* sala ya cerrada */ }
    // limpieza: la sala se borra cuando ambos confirman; si el rival no responde, se borra a los 60 s
    const ref = S.ref;
    setTimeout(() => { deleteDoc(ref).catch(() => {}); }, 60000);
    verificarLimpieza();
}

function verificarLimpieza() {
    if (!S) return;
    const d = S.d || {};
    if (d.pa?.listo && d.pb?.listo) deleteDoc(S.ref).catch(() => {});
}
