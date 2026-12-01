/* "Acerca de QuizEli": ventana informativa compartida por el simulador y el panel de administración.
   Se abre desde cualquier elemento con el atributo data-acerca (por ejemplo, el menú de usuario). */
(function () {
    'use strict';
    var VERSION = '2.0';
    var CORREO_SOPORTE = 'soportetecnico211209@gmail.com';

    var ICONO_ESCUELA = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 9l-10 -4l-10 4l10 4l10 -4v6"/><path d="M6 10.6v5.4a6 3 0 0 0 12 0v-5.4"/></svg>';
    var ICONO_CERRAR = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6l-12 12M6 6l12 12"/></svg>';

    var overlay = null;

    function construir() {
        overlay = document.createElement('div');
        overlay.className = 'ab-ov';
        overlay.innerHTML =
            '<div class="ab-modal" role="dialog" aria-modal="true" aria-labelledby="ab-titulo">' +
                '<div class="ab-hero">' +
                    '<span class="ab-logo"><img src="imagenes/marca/icono-96.png" alt=""></span>' +
                    '<div class="ab-hero-txt"><b id="ab-titulo">QuizEli, simulador académico</b><span>Practique, evalúe y siga su avance</span></div>' +
                    '<span class="ab-ver">Versión ' + VERSION + '</span>' +
                    '<button type="button" class="ab-x" aria-label="Cerrar">' + ICONO_CERRAR + '</button>' +
                '</div>' +
                '<div class="ab-cols">' +
                    '<div><h4>Qué es</h4><p>Plataforma de cuestionarios por materia para estudiar y rendir exámenes de práctica de forma ordenada y segura.</p></div>' +
                    '<div><h4>Qué puede hacer</h4><ul>' +
                        '<li>Modo estudio, con respuesta y explicación</li>' +
                        '<li>Modo examen, con tiempo y puntaje</li>' +
                        '<li>Resultados detallados por pregunta</li>' +
                        '<li>Navegador con todas las preguntas</li>' +
                    '</ul></div>' +
                    '<div><h4>Soporte técnico</h4><p>¿Necesita ayuda o desea reportar un problema? Escriba a:</p>' +
                        '<a class="ab-mail" href="mailto:' + CORREO_SOPORTE + '">' + CORREO_SOPORTE + '</a></div>' +
                '</div>' +
                '<div class="ab-pie"><button type="button" class="ab-cerrar">Cerrar</button></div>' +
            '</div>';
        document.body.appendChild(overlay);
        overlay.addEventListener('mousedown', function (e) { if (e.target === overlay) cerrar(); });
        overlay.querySelector('.ab-x').addEventListener('click', cerrar);
        overlay.querySelector('.ab-cerrar').addEventListener('click', cerrar);
    }

    function abrir() {
        if (!overlay) construir();
        overlay.classList.add('abierto');
        document.body.classList.add('ab-abierto');
        overlay.querySelector('.ab-cerrar').focus();
    }
    function cerrar() {
        if (!overlay) return;
        overlay.classList.remove('abierto');
        document.body.classList.remove('ab-abierto');
    }

    document.addEventListener('click', function (e) {
        var disparador = e.target.closest && e.target.closest('[data-acerca]');
        if (!disparador) return;
        e.preventDefault();
        var menu = document.getElementById('user-menu');
        if (menu) menu.classList.remove('abierto');
        abrir();
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') cerrar(); });
})();
