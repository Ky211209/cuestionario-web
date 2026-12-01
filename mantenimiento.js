/* ==========================================================
   MODO MANTENIMIENTO — utilidades compartidas (panel admin y pantalla del estudiante)
   Documento en Firestore: config_app/mantenimiento
     { activo, mensaje, animacion, reaperturaAuto, finEnMs, correosExentos[],
       activadoPor, activadoEn (texto), fecha }
   ========================================================== */
(function () {
    'use strict';
    var UTC_MENOS_5 = 5 * 3600 * 1000;   // Ecuador: UTC-5 fijo, sin horario de verano
    var offset = 0, fuente = 'equipo';

    // Hora del servidor (cabecera Date de la propia página), para que la reapertura no dependa del reloj de cada equipo
    function sincronizarReloj() {
        return fetch(location.href.split('#')[0], { method: 'HEAD', cache: 'no-store' }).then(function (r) {
            var d = r.headers.get('Date');
            if (d) { offset = new Date(d).getTime() - Date.now() + 500; fuente = 'servidor'; }
            return fuente;
        }).catch(function () { return fuente; });
    }
    function ahora() { return Date.now() + offset; }
    function dosDig(n) { return String(n).padStart(2, '0'); }
    function horaEcuador(ms) { var d = new Date(ms - UTC_MENOS_5); return dosDig(d.getUTCHours()) + ':' + dosDig(d.getUTCMinutes()); }
    function diaEcuador(ms) { return Math.floor((ms - UTC_MENOS_5) / 86400000); }

    // Próxima vez que el reloj de Ecuador marque "HH:MM" (si ya pasó hoy, será mañana)
    function calcularFin(hhmm) {
        var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || ''));
        if (!m) return null;
        var h = +m[1], mi = +m[2];
        if (h > 23 || mi > 59) return null;
        var n = ahora();
        var fin = diaEcuador(n) * 86400000 + UTC_MENOS_5 + (h * 60 + mi) * 60000;
        if (fin <= n + 30000) fin += 86400000;
        return fin;
    }
    function textoDuracion(ms) {
        var min = Math.max(1, Math.round(ms / 60000));
        if (min < 60) return min + ' min';
        var h = Math.floor(min / 60), r = min % 60;
        return h + ' h' + (r ? ' ' + r + ' min' : '');
    }
    function cuenta(ms) {
        var s = Math.max(0, Math.floor(ms / 1000));
        return dosDig(Math.floor(s / 3600)) + ':' + dosDig(Math.floor(s % 3600 / 60)) + ':' + dosDig(s % 60);
    }
    function vigente(d) {
        if (!d || !d.activo) return false;
        if (typeof d.finEnMs === 'number' && ahora() >= d.finEnMs) return false;
        return true;
    }
    function exento(d, email) {
        var lista = d && Array.isArray(d.correosExentos) ? d.correosExentos : [];
        var mio = String(email || '').toLowerCase();
        return !!mio && lista.some(function (c) { return String(c).toLowerCase() === mio; });
    }

    // ---- Dibujos (colores de QuizEli) ----
    function engranaje(cx, cy, r, dientes, relleno, giro, seg) {
        var p = [], i, a, rr;
        for (i = 0; i < dientes * 2; i++) {
            a = Math.PI * i / dientes; rr = i % 2 === 0 ? r : r * 0.78;
            p.push((cx + rr * Math.cos(a - 0.2)).toFixed(1) + ',' + (cy + rr * Math.sin(a - 0.2)).toFixed(1));
            p.push((cx + rr * Math.cos(a + 0.2)).toFixed(1) + ',' + (cy + rr * Math.sin(a + 0.2)).toFixed(1));
        }
        return '<g><path d="M' + p.join(' L') + 'Z" fill="' + relleno + '"/><circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.38).toFixed(1) + '" fill="#0C447C"/>' +
            '<animateTransform attributeName="transform" type="rotate" from="0 ' + cx + ' ' + cy + '" to="' + giro + ' ' + cx + ' ' + cy + '" dur="' + seg + 's" repeatCount="indefinite"/></g>';
    }
    function art(clave) {
        var g;
        if (clave === 'letrero') {
            g = '<path d="M60 8v14" stroke="#8ab4f8" stroke-width="3"/><rect x="22" y="22" width="76" height="34" rx="8" fill="#fbbc04"/><rect x="28" y="28" width="64" height="22" rx="4" fill="#fff"/>' +
                '<path d="M38 44l10-10M50 44l10-10M62 44l10-10M74 44l10-10" stroke="#0C447C" stroke-width="3"/><path d="M40 56l-8 18M80 56l8 18" stroke="#8ab4f8" stroke-width="4" stroke-linecap="round"/>' +
                '<g><animateTransform attributeName="transform" type="rotate" values="-3 60 8;3 60 8;-3 60 8" dur="3s" repeatCount="indefinite"/></g>';
        } else if (clave === 'servidor') {
            g = [14, 34, 54].map(function (y, i) {
                return '<rect x="28" y="' + y + '" width="64" height="16" rx="5" fill="#fff"/><circle cx="40" cy="' + (y + 8) + '" r="3" fill="' + (i === 0 ? '#fbbc04' : '#8ab4f8') + '">' +
                    '<animate attributeName="opacity" values="1;.25;1" dur="' + (1.2 + i * 0.4) + 's" repeatCount="indefinite"/></circle><rect x="58" y="' + (y + 6) + '" width="26" height="4" rx="2" fill="#b9c8de"/>';
            }).join('');
        } else {
            g = engranaje(48, 42, 24, 8, '#fbbc04', 360, 12) + engranaje(82, 30, 15, 6, '#8ab4f8', -360, 7.5);
        }
        return '<svg aria-hidden="true" viewBox="0 0 120 80" style="width:100%;height:auto;display:block">' + g + '</svg>';
    }

    window.QZMant = { sincronizarReloj: sincronizarReloj, ahora: ahora, horaEcuador: horaEcuador, diaEcuador: diaEcuador, calcularFin: calcularFin,
        textoDuracion: textoDuracion, cuenta: cuenta, vigente: vigente, exento: exento, art: art, fuente: function () { return fuente; } };
})();
