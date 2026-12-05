# cuestionario-web
Aplicación web para cuestionarios con restricción de IP.


## Panel de resultados (solo administradora)

Cada examen terminado se guarda en la colección `historial_intentos` de Firestore
(correo, nombre, materia, puntaje, correctas, total, duración, fecha y estado).
La pestaña **Historial** de la barra superior solo la ve la administradora
(`ADMIN_EMAIL` en `script.js`) y tiene tres secciones: Mi Historial, Todos los Usuarios y Progreso.
"Aprobado" = 70 % o más (`UMBRAL_APROBADO` en `script.js`).

### Reglas de Firestore necesarias

Agregue este bloque dentro de `match /databases/{database}/documents { ... }`:

```
match /historial_intentos/{id} {
  // Cada estudiante solo puede crear registros a su propio nombre
  allow create: if request.auth != null
                && request.resource.data.email == request.auth.token.email.lower();
  // Solo la administradora puede leer el historial de todos
  allow read: if request.auth != null
              && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec';
  // Nadie modifica ni borra registros desde la app
  allow update, delete: if false;
}
```

Sin esta regla, los exámenes se siguen resolviendo con normalidad (el guardado
falla en silencio) y el Historial mostrará un aviso de permisos.
Los exámenes anteriores a esta versión no aparecen, porque no se guardaban.


## Auditoría (todo lo que ocurre en el sistema)

La colección `auditoria_accesos` guarda accesos, estudio, alertas de seguridad y **todas las acciones de
administración** (crear, editar o borrar preguntas y materias, cargas de Excel, cambios de estudiantes,
reinicio de dispositivos, apariencia y borrado de auditoría). Cada registro incluye quién, qué, cuándo y el detalle.
La pestaña **Auditoría** del panel la ve solo la administradora.

Reglas de Firestore recomendadas (reemplace el bloque actual de `auditoria_accesos`):

```
match /auditoria_accesos/{id} {
  // Cada persona solo crea registros a su propio nombre
  allow create: if request.auth != null
                && request.resource.data.usuario.lower() == request.auth.token.email.lower();
  // Solo la administradora lee y borra
  allow read, delete: if request.auth != null
              && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec';
  allow update: if false;
}
```

## Batallas (duelo entre estudiantes)

Archivos nuevos: `batallas.js` (el juego), `personajes.js` (lista de personajes con archivos del proyecto) y la carpeta `imagenes/personajes/` (opcional).
Los personajes también se pueden subir desde **Panel Administrativo → Personajes** (se guardan en Firestore, colección `personajes`).

### Reglas de Firestore necesarias

Agregue estos bloques dentro de `match /databases/{database}/documents { ... }`, junto a los que ya tiene.
Si sus reglas actuales ya tienen una función para validar que el usuario esté autorizado, úsela en lugar de `request.auth != null`.

```
// Salas de batalla (se borran solas al terminar el duelo)
match /batallas/{sala} {
  allow read: if request.auth != null;
  // Crea la sala quien aparece como jugador A
  allow create: if request.auth != null
                && request.resource.data.a.email.lower() == request.auth.token.email.lower()
                && request.resource.data.b == null;
  allow update: if request.auth != null && (
      // El rival se une (la sala debe estar sin rival)
      (resource.data.b == null
        && request.resource.data.b.email.lower() == request.auth.token.email.lower()
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['b', 'estado', 'inicio']))
      // Cada jugador escribe solo su avance (pa / pb) o el cierre por abandono
      || (resource.data.a.email.lower() == request.auth.token.email.lower()
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['pa', 'estado', 'abandono']))
      || (resource.data.b != null
        && resource.data.b.email.lower() == request.auth.token.email.lower()
        && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['pb', 'estado', 'abandono']))
  );
  // Pueden borrarla los dos jugadores
  allow delete: if request.auth != null && (
      resource.data.a.email.lower() == request.auth.token.email.lower()
      || (resource.data.b != null && resource.data.b.email.lower() == request.auth.token.email.lower()));
}

// Ranking: cada estudiante escribe solo su propia ficha; todos pueden leer
match /ranking_batallas/{email} {
  allow read: if request.auth != null;
  allow create, update: if request.auth != null
                        && email.lower() == request.auth.token.email.lower();
  allow delete: if request.auth != null
                && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec';
}

// Personajes: todos leen, solo la administradora escribe
match /personajes/{id} {
  allow read: if request.auth != null;
  allow write: if request.auth != null
               && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec';
}
```

Las batallas terminadas también se guardan en `historial_intentos` con `modo: 'batalla'`; esa colección ya tiene sus reglas (cada estudiante crea lo suyo).

### Limpieza automática de salas abandonadas (recomendado)

Si alguien cierra el navegador a mitad de una batalla, la sala puede quedar guardada. Cada sala trae un campo `expira` (3 horas). En la consola de Firebase:
**Firestore Database → Time-to-live (TTL) → Crear política** → colección `batallas`, campo `expira`. Firestore las borra solo (puede tardar hasta un día).

### Limitaciones conocidas

- Las preguntas y respuestas de la sala viajan al navegador de los dos jugadores, así que un estudiante técnico podría hacer trampa. Para evitarlo por completo haría falta un servidor (Cloud Functions, plan de pago). Se registran en Auditoría las salidas de la pestaña durante la batalla.
- En esta primera versión se usan solo preguntas de **una sola respuesta correcta** y con texto (sin opciones en imagen). La materia necesita al menos 10 (o 20 para batalla larga).


## Aprende jugando (menú de juegos)

La pestaña **Aprende jugando** reúne el **Duelo** (`batallas.js`) y tres juegos de práctica (`juegos.js`): **Lluvia**, **Parejas** y **¿Correcta o no?**.
Todos se arman solos con el banco de preguntas de la materia elegida (solo preguntas de una sola respuesta y con texto); no hay que cargar nada más.
Cada juego tiene botones **Salir** y **Pausa** (tecla Esc). El récord de cada estudiante por materia se guarda en Firestore, colección `progreso_juegos` (un documento por correo).

### Regla de Firestore adicional (sección 12)

```
// Progreso de los juegos: cada estudiante lee y escribe solo el suyo
match /progreso_juegos/{email} {
  allow read, create, update: if request.auth != null
                              && email.lower() == request.auth.token.email.lower();
  allow delete: if request.auth != null
                && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec';
}
```

Las partidas se registran en Auditoría como "Jugó (Aprende jugando)". No cuentan en Resultados ni en las estadísticas de exámenes.


## Modo mantenimiento

Pestaña **Mantenimiento** del panel de administración (Ajustes). Guarda un solo documento, `config_app/mantenimiento`
(activo, mensaje, dibujo, hora de reapertura, correos permitidos). Los estudiantes lo reciben en tiempo real y ven una
pantalla de mantenimiento con cuenta regresiva; la administradora y los correos permitidos siguen entrando.
`config_app/apariencia` ya se lee antes de iniciar sesión, por lo que las reglas de `config_app` suelen servir. Si no,
agregue: `match /config_app/{doc} { allow read: if request.auth != null; allow write: if request.auth != null && request.auth.token.email.lower() == 'kholguinb2@unemi.edu.ec'; }`


## Verificación facial (registro, entrada, examen, estudio y juegos)

Confirma con la cámara que quien ingresa, rinde un examen, estudia o juega es el titular de la cuenta. Funciona en teléfono y en PC.

**Cómo funciona**
1. **Primera vez:** después del inicio de sesión con Google aparece la pantalla de consentimiento y un registro guiado (de frente, giro a cada lado, parpadeo). Se guarda un código numérico del rostro (128 números por muestra, 5 muestras), no una foto de referencia, más una imagen del registro para que el revisor pueda comparar. Si la persona usa lentes, al final se le pide repetir 3 muestras con el cambio contrario (con o sin lentes), y el sistema la reconoce de ambas formas; las personas ya registradas pueden repetirlo con «Restablecer rostro».
2. **Cada vez que se abre la aplicación:** verificación con prueba de vida (parpadear o girar la cabeza). Sin pasarla no se ve nada del simulador. 3 intentos; si se agotan, espera de 10 minutos.
3. **Al iniciar un examen, sesión de estudio o juego:** comprobación rápida y **captura** de la persona (el reloj del examen aún no corre).
4. **Mientras dura la actividad:** comprobación en segundo plano cada ~25 s con una vista previa pequeña en la esquina. Si **3 comprobaciones seguidas** no coinciden (unos 10 segundos), se cierra **toda la sesión**, el intento se **anula** en Resultados (modo examen; el avance de estudio ya está guardado) y queda registrado en **Auditoría** con captura. Si no se ve ningún rostro, hay un aviso con cuenta regresiva (15 s) antes del cierre. Si aparecen varias personas solo se registra una alerta (configurable).
5. **Sin depender de una sola persona:** la primera falta se resuelve sola (la persona vuelve a entrar con verificación estricta); la **segunda falta en 30 días** deja el acceso **en revisión**. Los casos los revisa la administradora o los **revisores designados** (Admin → Verificación facial → Revisores) desde `revision.html`, sin acceso al resto del panel.

**Puesta en marcha (en este orden)**
1. Suba todos los archivos a GitHub, incluida la carpeta `facial/` (motor y modelos, ~8 MB) y los archivos nuevos: `facial.js`, `facial-logica.js`, `facial.css`, `revision.js`, `revision.css`, `revision.html`.
2. Copie sus reglas actuales a un archivo de respaldo y publique **`firestore.rules`** (Firebase → Firestore → Reglas). Ese archivo también cierra el acceso de los estudiantes a `usuarios_seguros` y limita la escritura de `auditoria_accesos`.
3. Entre a **Admin → Verificación facial → Ajustes**, marque **«Incluirme a mí (para probar)»**, active y guarde. Pruebe desde su teléfono y desde su PC: registro, entrada, un examen corto y un duelo.
4. Cuando todo esté bien, desmarque «Incluirme a mí» (déjelo así) y deje activa la verificación para los estudiantes.

**Si algo sale mal:** Admin → Verificación facial → Ajustes → desactive el interruptor y guarde. El simulador vuelve a funcionar como antes. Si no puede ni entrar al panel, la administradora está siempre exenta (salvo que se haya incluido a sí misma).
Estudiantes sin cámara: Admin → Verificación facial → Estudiantes → **Eximir de cámara**.

**Colecciones nuevas:** `config_biometria` (ajustes), `biometria` (código facial), `verificaciones_faciales` (incidentes), `capturas_faciales` (imágenes), `config_biometria_exentos`, `config_biometria_revisores`.
Las capturas se borran solas a los 30 días al abrir la pestaña (la imagen del registro se conserva mientras exista el perfil). Si un estudiante pide que se elimine su dato, use **Restablecer rostro**.

**Limitaciones que conviene conocer**
- La verificación corre en el navegador del estudiante: frena el uso normal (compartir cuenta, que otra persona rinda), pero **un estudiante con conocimientos técnicos puede intentar saltársela**. La seguridad total exigiría un servidor (Cloud Functions, plan de pago).
- La prueba de vida (parpadeo/giro) frena fotos y capturas fijas; **no garantiza** frente a un video o una máscara elaborada.
- Ningún reconocimiento facial es infalible: mala luz, lentes, mascarilla o una cámara pobre pueden causar fallos. Por eso hay intentos, 3 comprobaciones seguidas y revisión humana. Ajuste los umbrales en Ajustes si ve demasiadas falsas alarmas.
- El rostro es un **dato biométrico sensible**. El texto de consentimiento está en `facial.js` (función `textoConsentimiento`); conviene que lo revise la persona responsable de protección de datos de la institución.
- La primera captura de un registro hecho por otra persona sería el punto débil: revise las fotos de registro en los casos que lo ameriten (botón «Ver foto del registro») y use «Restablecer rostro» si hace falta.


## Reglas de seguridad (`firestore.rules`)

El archivo `firestore.rules` es la versión completa y reemplaza a las reglas publicadas (parte de las suyas, con lo que cambia marcado como **[CAMBIA]**). Para aplicarlas: Firebase → Firestore Database → Reglas → pegar todo → Publicar. Guarde antes una copia de las reglas actuales.

Qué cierra, sin servicios de pago:
- **Banco de preguntas:** solo lo leen estudiantes autorizados (ficha en `usuarios_seguros` o las tres cuentas fijas de la aplicación), no cualquier cuenta de Google.
- **`usuarios_seguros`:** cada estudiante lee solo su ficha y solo puede agregar su propio dispositivo, sin pasar del máximo ni borrar los demás.
- **Auditoría:** cada persona registra solo a su nombre; solo la administradora lee y borra.
- **Correos con acceso durante el mantenimiento:** ya no están en el documento público `config_app/mantenimiento`, sino en la colección `config_mantenimiento_exentos` (un documento por correo, que cada persona solo puede consultar). Al guardar el mantenimiento desde el panel se pasan solos; la lista antigua sigue valiendo hasta ese primer guardado.
- Se agregaron `progreso_juegos` y las colecciones de verificación facial.

Límites que ninguna regla puede cubrir (exigirían Cloud Functions, de pago): comprobar que una nota o puntaje sea verdadero, y evitar que alguien técnico altere la verificación facial en su navegador. Recomendado y gratuito: activar **App Check** en Firebase y restringir la clave de API por dominio.


## App Check y avisos de actividad

- **App Check (opcional, gratuito):** registre su sitio en Firebase → App Check con reCAPTCHA v3, pegue la clave pública en `APPCHECK_SITE_KEY` (en `script.js`, `admin.html` y `revision.html`), suba los archivos y compruebe que todo funciona; solo entonces active «Aplicar» para Firestore en la consola. Vacía, la protección queda desactivada y nada cambia.
- Salir de la pantalla durante un examen/estudio queda registrado (`perder_foco`) y se avisa al regresar. La cámara tiene 12 s de gracia al volver para reconectarse.
- Las cámaras virtuales (OBS, ManyCam…) no se bloquean, pero quedan en Auditoría como «Cámara virtual detectada».

### Verificación al entrar y cambio de pantalla
Una vez verificado el rostro al ingresar, no se vuelve a pedir al cambiar de pantalla (por ejemplo, del panel de administración al simulador) durante `validezEntradaMin` minutos (por defecto 15; se cambia en Admin → Verificación facial → Ajustes; 0 = pedir siempre). Se borra al cerrar sesión. Exámenes, estudio y juegos siguen verificando.


## Preguntas falladas y administradores por rol

- **Falladas:** una lista por estudiante y materia (`progreso_estudio/{correo}_{materia}__falladas`), compartida entre Estudio y Examen. Estudio: «Cantidad de preguntas → Mis falladas». Examen: hasta la mitad de cada bloque (o 10 de 20) sale de la lista. Se quita al acertar 2 veces.
- **Administradores:** la principal (`ADMIN_EMAIL`) y quien tenga rol Admin en Usuarios. El de rol no puede cambiar a otros administradores, los ajustes faciales ni su propia exención, y sigue sujeto a verificación facial y límite de dispositivos.
- **Publique `firestore.rules`** en la consola de Firebase para que esto funcione.
