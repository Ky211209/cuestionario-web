# cuestionario-web
Aplicación web para cuestionarios con restricción de IP.


## Historial de evaluaciones (solo administradora)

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
