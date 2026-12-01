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
