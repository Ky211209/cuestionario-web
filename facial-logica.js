// ================================================================
// LÓGICA PURA DE LA VERIFICACIÓN FACIAL (sin DOM, sin Firebase)
// Se separa de facial.js para poder probarla con Node y para que las reglas
// (umbrales, faltas, cierre de sesión) estén en un solo lugar y sean fáciles de leer.
// ================================================================

// Valores por defecto. El administrador los cambia desde Admin → Verificación facial
// (se guardan en Firestore: config_biometria/ajustes). Si el documento no existe,
// la verificación queda DESACTIVADA: el sistema se comporta igual que antes.
export const AJUSTES_DEFECTO = {
    activo: false,            // interruptor general
    incluirAdmin: false,      // la administradora queda exenta salvo que lo active para probar
    umbralLogin: 0.50,        // distancia máxima al entrar (más bajo = más estricto)
    umbralContinuo: 0.55,     // distancia máxima durante examen/estudio/juegos
    intervaloSeg: 25,         // cada cuánto se comprueba en segundo plano (±5 s al azar)
    fallosSeguidos: 3,        // comprobaciones seguidas con otra persona antes de cerrar la sesión
    esperaSinRostroSeg: 15,   // segundos de aviso si no se ve ningún rostro
    variasPersonas: 'alerta', // 'alerta' = solo registra · 'cerrar' = también cierra la sesión
    intentosLogin: 3,         // intentos al entrar antes del bloqueo temporal
    bloqueoLoginMin: 10,      // minutos de espera tras agotar los intentos
    validezEntradaMin: 15,    // tras verificarse, no se vuelve a pedir al recargar o pasar entre el simulador y el panel (0 = siempre)
    faltasParaRevision: 2,    // a la 2.ª falta dentro de la ventana, el acceso queda en revisión
    ventanaDias: 30,          // ventana para contar faltas
    retencionDias: 30         // días que se conservan las capturas ya resueltas
};

export function normalizarAjustes(d) {
    const a = { ...AJUSTES_DEFECTO };
    if (!d || typeof d !== 'object') return a;
    const num = (k, min, max) => { const v = Number(d[k]); if (Number.isFinite(v)) a[k] = Math.min(max, Math.max(min, v)); };
    a.activo = d.activo === true;
    a.incluirAdmin = d.incluirAdmin === true;
    num('umbralLogin', 0.30, 0.70);
    num('umbralContinuo', 0.30, 0.75);
    num('intervaloSeg', 10, 120);
    num('fallosSeguidos', 2, 6);
    num('esperaSinRostroSeg', 5, 60);
    num('intentosLogin', 2, 6);
    num('bloqueoLoginMin', 1, 120);
    num('validezEntradaMin', 0, 240);
    num('faltasParaRevision', 1, 5);
    num('ventanaDias', 1, 365);
    num('retencionDias', 1, 365);
    if (d.variasPersonas === 'cerrar') a.variasPersonas = 'cerrar';
    return a;
}

// ---------------------------------------------------------------
// Comparación de rostros (descriptores de 128 números)
// ---------------------------------------------------------------
export function distancia(a, b) {
    let s = 0;
    for (let i = 0; i < 128; i++) { const d = (a[i] || 0) - (b[i] || 0); s += d * d; }
    return Math.sqrt(s);
}

// Distancia a un perfil con varias muestras: promedio de las dos más cercanas
// (más estable que la mínima sola y más difícil de aprovechar por un parecido casual).
export function mejorDistancia(desc, muestras) {
    if (!muestras || !muestras.length) return Infinity;
    const ds = muestras.map(m => distancia(desc, m)).sort((x, y) => x - y);
    return ds.length === 1 ? ds[0] : (ds[0] + ds[1]) / 2;
}

// Firestore no admite arreglos dentro de arreglos: las muestras se guardan como mapa { m0: [...], m1: [...] }.
export function empaquetarMuestras(lista) {
    const o = {};
    lista.forEach((d, i) => { o['m' + i] = Array.from(d, v => Math.round(v * 10000) / 10000); });
    return o;
}
export function desempaquetarMuestras(obj) {
    if (!obj || typeof obj !== 'object') return [];
    return Object.keys(obj).sort().map(k => Float32Array.from(obj[k])).filter(a => a.length === 128);
}

// Cada muestra debe parecerse al menos a otra del mismo registro. Detecta que alguien
// distinto se haya cruzado en medio del registro (o un fallo de captura).
export function muestrasConsistentes(lista, max = 0.45) {
    if (lista.length < 2) return false;
    return lista.every((a, i) => lista.some((b, j) => i !== j && distancia(a, b) <= max));
}

// Un segundo conjunto de muestras (por ejemplo, con lentes) debe parecerse al primero: cada muestra nueva
// tiene que quedar a una distancia razonable de alguna muestra base. Es más holgado que la consistencia
// interna porque los lentes cambian bastante el código facial.
export function mismaPersona(base, nuevas, max = 0.62) {
    if (!base || !base.length || !nuevas || !nuevas.length) return false;
    return nuevas.every(n => base.some(b => distancia(n, b) <= max));
}

// ---------------------------------------------------------------
// Geometría con los 68 puntos de la cara (índices estándar)
// ---------------------------------------------------------------
const d2 = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);

export function relacionOjo(p) {                    // EAR: baja al cerrar el ojo
    return (d2(p[1], p[5]) + d2(p[2], p[4])) / (2 * d2(p[0], p[3]) || 1);
}
export function ojosAbiertos(pts) {                 // promedio de ambos ojos, pts = arreglo de 68 {x,y}
    return (relacionOjo(pts.slice(36, 42)) + relacionOjo(pts.slice(42, 48))) / 2;
}
export function giroCabeza(pts) {                   // ≈0.5 de frente; <0.4 o >0.6 = girada
    const ancho = pts[16].x - pts[0].x;
    return ancho ? (pts[30].x - pts[0].x) / ancho : 0.5;
}

// Detector de parpadeo con línea base propia: un parpadeo es una caída clara de la apertura
// del ojo seguida de su recuperación. Funciona con cualquier forma de ojos y cualquier distancia.
export class DetectorParpadeo {
    constructor() { this.base = 0; this.cerrado = false; this.cuenta = 0; this.muestras = 0; }
    alimentar(ear) {
        this.muestras++;
        if (!this.cerrado) this.base = this.base ? this.base * 0.9 + ear * 0.1 : ear;
        if (this.muestras < 4) return this.cuenta;
        // Más sensible que antes (0.72/0.88): con poca luz, lentes o una cámara lenta el ojo "se cierra" solo
        // en uno o dos cuadros y la caída medida es menor.
        if (!this.cerrado && ear < this.base * 0.82) this.cerrado = true;
        else if (this.cerrado && ear > this.base * 0.91) { this.cerrado = false; this.cuenta++; }
        return this.cuenta;
    }
}

// Calidad de la imagen del rostro. box = {x,y,width,height}; marco = {w,h}; lum = luminosidad media 0-255.
export function calidadRostro(box, marco, score, lum) {
    const frac = box.width / marco.w;
    if (score < 0.5) return { ok: false, motivo: 'Mire de frente a la cámara' };
    if (frac < 0.22) return { ok: false, motivo: 'Acérquese un poco a la cámara' };
    if (frac > 0.80) return { ok: false, motivo: 'Aléjese un poco de la cámara' };
    const cx = (box.x + box.width / 2) / marco.w, cy = (box.y + box.height / 2) / marco.h;
    if (cx < 0.22 || cx > 0.78 || cy < 0.2 || cy > 0.8) return { ok: false, motivo: 'Centre su rostro en el óvalo' };
    if (lum != null && lum < 45) return { ok: false, motivo: 'Hay muy poca luz: busque un lugar más iluminado' };
    if (lum != null && lum > 225) return { ok: false, motivo: 'Hay demasiada luz detrás o sobre su rostro' };
    return { ok: true, motivo: '' };
}

// ---------------------------------------------------------------
// Faltas y revisión
// incidentes: documentos de verificaciones_faciales del propio usuario
// ---------------------------------------------------------------
export const TIPOS_QUE_CUENTAN = ['suplantacion', 'verificacion_fallida'];

export function faltasRecientes(incidentes, ahoraMs, aj) {
    const desde = ahoraMs - aj.ventanaDias * 86400000;
    return (incidentes || []).filter(i =>
        TIPOS_QUE_CUENTAN.includes(i.tipo) && i.estado !== 'revisado_falsa' && (i.fechaMs || 0) >= desde).length;
}

// ¿El nuevo incidente deja el acceso en revisión? Sí, si con él se alcanza el número de faltas fijado.
export function nuevoIncidenteRequiereRevision(incidentes, ahoraMs, aj) {
    return faltasRecientes(incidentes, ahoraMs, aj) + 1 >= aj.faltasParaRevision;
}

export function accesoEnRevision(incidentes) {
    return (incidentes || []).some(i => i.estado === 'pendiente');
}

// Los incidentes recientes por suplantación obligan a repetir la prueba de vida al entrar:
// ya se pide siempre, pero con esto el umbral baja un poco más durante 24 h.
export function umbralEntrada(incidentes, ahoraMs, aj) {
    const hace24 = ahoraMs - 86400000;
    const reciente = (incidentes || []).some(i => i.tipo === 'suplantacion' && (i.fechaMs || 0) >= hace24);
    return reciente ? Math.max(0.30, aj.umbralLogin - 0.05) : aj.umbralLogin;
}

// Gravedad que se muestra en la bandeja de revisión.
export function gravedadDe(tipo, estado) {
    if (estado === 'pendiente') return 'alta';
    if (tipo === 'suplantacion') return 'alta';
    if (tipo === 'verificacion_fallida') return 'media';
    return 'info';
}

// ---------------------------------------------------------------
// Vigilancia durante examen, estudio y juegos (máquina de decisiones)
// Cada comprobación entrega { n: rostros vistos, dist: mejor distancia entre ellos } y
// recibe qué hacer y cuándo volver a comprobar.
// ---------------------------------------------------------------
export class Vigilancia {
    constructor(aj, azar = Math.random) {
        this.aj = aj; this.azar = azar;
        this.fallos = 0; this.distancias = [];
        this.sinRostroDesde = null; this.ultVarias = -Infinity;
    }
    proximaMs() { return Math.round((this.aj.intervaloSeg + (this.azar() * 10 - 5)) * 1000); }

    observar({ n, dist, ahora }) {
        const aj = this.aj;
        if (n === 0) {
            if (this.sinRostroDesde == null) this.sinRostroDesde = ahora;
            const rest = aj.esperaSinRostroSeg - (ahora - this.sinRostroDesde) / 1000;
            if (rest <= 0) return { accion: 'cerrar', motivo: 'sin_rostro' };
            return { accion: 'aviso_sin_rostro', restanteSeg: Math.ceil(rest), proxMs: 2000 };
        }
        this.sinRostroDesde = null;

        let varias = false;
        if (n >= 2 && ahora - this.ultVarias > 120000) { varias = true; this.ultVarias = ahora; }
        if (n >= 2 && aj.variasPersonas === 'cerrar') return { accion: 'cerrar', motivo: 'varias_personas', varias: true };

        if (dist > aj.umbralContinuo) {
            this.fallos++; this.distancias.push(dist);
            if (this.fallos >= aj.fallosSeguidos) {
                const prom = this.distancias.reduce((s, v) => s + v, 0) / this.distancias.length;
                return { accion: 'cerrar', motivo: 'suplantacion', fallos: this.fallos, distancia: prom, varias };
            }
            return { accion: 'recomprobar', fallos: this.fallos, proxMs: 4000, varias };
        }
        this.fallos = 0; this.distancias = [];
        return { accion: 'ok', proxMs: this.proximaMs(), varias, distancia: dist };
    }
}
