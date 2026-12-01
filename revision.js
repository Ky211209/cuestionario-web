// ================================================================
// BANDEJA DE REVISIÓN DE VERIFICACIÓN FACIAL
// La usan el panel de administración (pestaña "Verificación facial") y revision.html
// (página para revisores delegados). Así el trabajo no depende de una sola persona.
// ================================================================
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const TIPOS = {
    suplantacion:         { t: 'Otra persona detectada', ic: 'fa-user-secret' },
    sin_rostro:           { t: 'Sin rostro en cámara', ic: 'fa-eye-slash' },
    camara_perdida:       { t: 'Cámara desconectada', ic: 'fa-video-slash' },
    varias_personas:      { t: 'Varias personas en cámara', ic: 'fa-users' },
    verificacion_fallida: { t: 'Verificación fallida al entrar', ic: 'fa-user-xmark' }
};
const ESTADOS = {
    pendiente:            { t: 'Pendiente de revisión', c: 'rojo' },
    cerrado_auto:         { t: 'Sesión cerrada (sin revisión necesaria)', c: 'ambar' },
    informativo:          { t: 'Informativo', c: 'gris' },
    revisado_falsa:       { t: 'Falsa alarma', c: 'verde' },
    revisado_confirmada:  { t: 'Suplantación confirmada', c: 'oscuro' }
};
const MODOS = { examen: 'Examen', estudio: 'Estudio', juego: 'Juego', ingreso: 'Ingreso', registro: 'Registro' };

function fechaTxt(ms) {
    return ms ? new Date(ms).toLocaleString('es-EC', { timeZone: 'America/Guayaquil', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
}

export function montarBandeja(raiz, ctx) {
    const { db, fs, usuario } = ctx;
    let datos = [], filtro = 'pendientes', texto = '', cargando = false, error = '';

    raiz.classList.add('rv');
    raiz.innerHTML = `
        <div class="rv-barra">
            <div class="rv-seg" role="group" aria-label="Filtrar casos">
                <button type="button" data-f="pendientes">Pendientes <b id="rv-n-pend">0</b></button>
                <button type="button" data-f="cerrados">Cerrados solos</button>
                <button type="button" data-f="alertas">Alertas</button>
                <button type="button" data-f="todos">Todos</button>
            </div>
            <label class="rv-buscar"><i class="fas fa-magnifying-glass"></i><input type="search" id="rv-q" placeholder="Buscar estudiante, correo o materia" autocomplete="off"></label>
            <button type="button" class="rv-btn" id="rv-act"><i class="fas fa-rotate"></i> <span>Actualizar</span></button>
        </div>
        <div id="rv-lista" class="rv-lista"></div>`;
    const $ = (s) => raiz.querySelector(s);

    $('.rv-seg').onclick = (e) => { const b = e.target.closest('[data-f]'); if (b) { filtro = b.dataset.f; pintar(); } };
    $('#rv-q').oninput = (e) => { texto = e.target.value.trim().toLowerCase(); pintar(); };
    $('#rv-act').onclick = () => cargar();

    async function cargar() {
        cargando = true; error = ''; pintar();
        try {
            const s = await fs.getDocs(fs.query(fs.collection(db, 'verificaciones_faciales'), fs.orderBy('fechaMs', 'desc'), fs.limit(200)));
            datos = s.docs.map(d => ({ id: d.id, ...d.data() }));
        } catch (e) { console.warn('[revisión]', e); error = 'No se pudieron leer los casos. Compruebe que las reglas de Firestore estén publicadas.'; datos = []; }
        cargando = false;
        const nPend = datos.filter(d => d.estado === 'pendiente').length;
        if (ctx.alContar) ctx.alContar(nPend);
        if (filtro === 'pendientes' && !nPend && !ctx._vistoInicial) filtro = 'todos';
        ctx._vistoInicial = true;
        pintar();
    }

    function visibles() {
        return datos.filter(d => {
            if (filtro === 'pendientes' && d.estado !== 'pendiente') return false;
            if (filtro === 'cerrados' && d.estado !== 'cerrado_auto') return false;
            if (filtro === 'alertas' && !(d.tipo === 'varias_personas' || d.estado === 'informativo')) return false;
            if (texto && !`${d.nombre} ${d.email} ${d.materia}`.toLowerCase().includes(texto)) return false;
            return true;
        }).sort((a, b) => (b.estado === 'pendiente') - (a.estado === 'pendiente') || (b.fechaMs || 0) - (a.fechaMs || 0));
    }

    function tarjeta(d) {
        const tp = TIPOS[d.tipo] || { t: d.tipo, ic: 'fa-circle-exclamation' }, es = ESTADOS[d.estado] || { t: d.estado, c: 'gris' };
        const img = d.captura ? `<button type="button" class="rv-foto" data-ver="${esc(d.id)}" title="Ampliar"><img src="${esc(d.captura)}" alt="Captura del incidente"></button>`
            : `<div class="rv-foto rv-sinfoto"><i class="fas fa-image"></i><span>${d.capturaBorrada ? 'Captura eliminada' : 'Sin captura'}</span></div>`;
        const meta = [
            d.materia ? `<span><i class="fas fa-book"></i> ${esc(d.materia)}</span>` : '',
            `<span><i class="fas fa-layer-group"></i> ${esc(MODOS[d.modo] || d.modo || '—')}</span>`,
            `<span><i class="fas fa-${d.dispositivo === 'móvil' ? 'mobile-screen' : 'desktop'}"></i> ${esc(d.dispositivo || '—')}</span>`,
            d.distancia != null ? `<span title="Distancia al rostro registrado. Menos de 0,55 = coincide"><i class="fas fa-ruler"></i> ${Number(d.distancia).toFixed(2)}</span>` : '',
            d.fallos ? `<span><i class="fas fa-repeat"></i> ${d.fallos} comprobaciones seguidas</span>` : '',
            d.intentos ? `<span><i class="fas fa-repeat"></i> ${d.intentos} intentos</span>` : ''
        ].filter(Boolean).join('');
        const revisable = ['pendiente', 'cerrado_auto'].includes(d.estado);
        const acciones = revisable ? `<div class="rv-acc">
            <button type="button" class="rv-btn rv-ok" data-rev="${esc(d.id)}" data-v="revisado_falsa"><i class="fas fa-circle-check"></i> Era el titular</button>
            <button type="button" class="rv-btn rv-mal" data-rev="${esc(d.id)}" data-v="revisado_confirmada"><i class="fas fa-user-slash"></i> Confirmar suplantación</button>
            <button type="button" class="rv-btn" data-reg="${esc(d.id)}"><i class="fas fa-id-card"></i> Ver foto del registro</button>
        </div>` : `<div class="rv-acc"><button type="button" class="rv-btn" data-reg="${esc(d.id)}"><i class="fas fa-id-card"></i> Ver foto del registro</button></div>`;
        const resuelto = d.resueltoPor ? `<p class="rv-res"><i class="fas fa-user-check"></i> ${esc(d.resueltoPor)} · ${fechaTxt(d.resueltoMs)}${d.nota ? ` · «${esc(d.nota)}»` : ''}</p>` : '';
        return `<article class="rv-caso ${d.estado === 'pendiente' ? 'rv-pend' : ''}" data-id="${esc(d.id)}">
            ${img}
            <div class="rv-info">
                <div class="rv-t"><span class="rv-tipo"><i class="fas ${tp.ic}"></i> ${esc(tp.t)}</span><span class="rv-est rv-e-${es.c}">${esc(es.t)}</span></div>
                <h4>${esc(d.nombre || d.email)}</h4><p class="rv-mail">${esc(d.email)} · ${fechaTxt(d.fechaMs)}</p>
                <div class="rv-meta">${meta}</div>
                ${resuelto}
                <div class="rv-ref" id="rv-ref-${esc(d.id)}"></div>
                ${acciones}
            </div>
        </article>`;
    }

    function pintar() {
        raiz.querySelectorAll('.rv-seg [data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === filtro));
        $('#rv-n-pend').textContent = datos.filter(d => d.estado === 'pendiente').length;
        const L = $('#rv-lista');
        if (cargando) { L.innerHTML = '<p class="rv-vacio"><i class="fas fa-spinner fa-spin"></i> Cargando casos…</p>'; return; }
        if (error) { L.innerHTML = `<p class="rv-vacio rv-error"><i class="fas fa-triangle-exclamation"></i> ${esc(error)}</p>`; return; }
        const v = visibles();
        L.innerHTML = v.length ? v.map(tarjeta).join('') :
            `<p class="rv-vacio"><i class="fas fa-circle-check"></i> ${filtro === 'pendientes' ? 'No hay casos pendientes. Todo en orden.' : 'No hay casos con este filtro.'}</p>`;
    }

    raiz.addEventListener('click', async (e) => {
        const ver = e.target.closest('[data-ver]');
        if (ver) { const d = datos.find(x => x.id === ver.dataset.ver); if (d && d.captura && window.Swal) Swal.fire({ imageUrl: d.captura, imageAlt: 'Captura', showConfirmButton: false, showCloseButton: true, width: 440, padding: '1em' }); return; }
        const reg = e.target.closest('[data-reg]');
        if (reg) return mostrarRegistro(reg.dataset.reg);
        const rev = e.target.closest('[data-rev]');
        if (rev) return revisar(rev.dataset.rev, rev.dataset.v);
    });

    async function mostrarRegistro(id) {
        const d = datos.find(x => x.id === id); if (!d) return;
        const caja = raiz.querySelector('#rv-ref-' + CSS.escape(id)); if (!caja) return;
        if (caja.innerHTML) { caja.innerHTML = ''; return; }
        caja.innerHTML = '<span class="rv-peq"><i class="fas fa-spinner fa-spin"></i> Buscando la foto del registro…</span>';
        try {
            const s = await fs.getDocs(fs.query(fs.collection(db, 'capturas_faciales'), fs.where('email', '==', d.email), fs.limit(40)));
            const r = s.docs.map(x => x.data()).filter(x => x.tipo === 'registro').sort((a, b) => (b.fechaMs || 0) - (a.fechaMs || 0))[0];
            caja.innerHTML = r ? `<div class="rv-comp"><figure><img src="${esc(r.imagen)}" alt="Foto del registro"><figcaption>Registro · ${fechaTxt(r.fechaMs)}</figcaption></figure>${d.captura ? `<figure><img src="${esc(d.captura)}" alt="Captura del incidente"><figcaption>Incidente</figcaption></figure>` : ''}</div>`
                : '<span class="rv-peq">No hay foto del registro guardada para este estudiante.</span>';
        } catch (err) { caja.innerHTML = '<span class="rv-peq">No se pudo leer la foto del registro.</span>'; }
    }

    async function revisar(id, veredicto) {
        const d = datos.find(x => x.id === id); if (!d) return;
        const falsa = veredicto === 'revisado_falsa';
        let nota = '';
        if (window.Swal) {
            const r = await Swal.fire({
                icon: falsa ? 'question' : 'warning',
                title: falsa ? '¿Era el titular?' : '¿Confirmar suplantación?',
                html: falsa ? `Se marcará como falsa alarma y <b>no contará como falta</b>. ${esc(d.nombre || d.email)} podrá volver a ingresar.`
                    : `Se registrará como suplantación confirmada y <b>contará como falta</b>. ${esc(d.nombre || d.email)} podrá volver a ingresar, pero quedará el antecedente.`,
                input: 'text', inputPlaceholder: 'Nota (opcional)', showCancelButton: true,
                confirmButtonText: falsa ? 'Sí, era el titular' : 'Sí, confirmar', cancelButtonText: 'Cancelar', confirmButtonColor: falsa ? '#1e8e3e' : '#d93025'
            });
            if (!r.isConfirmed) return;
            nota = (r.value || '').trim().slice(0, 200);
        }
        try {
            await fs.updateDoc(fs.doc(db, 'verificaciones_faciales', id), { estado: veredicto, resueltoPor: usuario.email, resueltoMs: Date.now(), nota });
            Object.assign(d, { estado: veredicto, resueltoPor: usuario.email, resueltoMs: Date.now(), nota });
            if (ctx.auditar) ctx.auditar('facial_revisado', `${d.email}: ${falsa ? 'falsa alarma' : 'suplantación confirmada'}${nota ? ' · ' + nota : ''}`);
            if (ctx.alContar) ctx.alContar(datos.filter(x => x.estado === 'pendiente').length);
            pintar();
            if (window.Swal) Swal.fire({ icon: 'success', title: 'Guardado', timer: 1400, showConfirmButton: false });
        } catch (err) {
            console.warn('[revisión]', err);
            if (window.Swal) Swal.fire({ icon: 'error', title: 'No se pudo guardar', text: 'Revise sus permisos o su conexión.', confirmButtonColor: '#1a73e8' });
        }
    }

    cargar();
    return { recargar: cargar };
}
