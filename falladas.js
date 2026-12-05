// ================================================================
// PREGUNTAS FALLADAS (lógica sin pantalla ni Firebase)
// Una sola lista por estudiante y materia, compartida entre Estudio y Examen:
//   { idPregunta: { a: aciertos desde el último fallo, o: etiqueta "origen" } }
// Una pregunta sale de la lista al acertarla ACIERTOS_PARA_SALIR veces; si se vuelve a fallar, cuenta desde cero.
// ================================================================
export const ACIERTOS_PARA_SALIR = 2;

// Aplica un resultado. Devuelve: el nuevo registro, null (sale de la lista) o undefined (no hay cambio)
export function registrarResultado(items, pregunta, correcta) {
    const actual = items[pregunta.id];
    if (!correcta) return (items[pregunta.id] = { a: 0, o: String(pregunta.origen || '') });
    if (!actual) return undefined;
    const a = (actual.a || 0) + 1;
    if (a >= ACIERTOS_PARA_SALIR) { delete items[pregunta.id]; return null; }
    return (items[pregunta.id] = { a, o: actual.o || '' });
}

function revolver(lista) {
    const a = lista.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
}

// Elige "cantidad" preguntas para un examen: hasta la mitad son falladas y el resto, otras al azar.
// Si no alcanzan las otras, se completa con más falladas. El orden final queda mezclado.
export function elegirConFalladas(preguntas, cantidad, items) {
    const falladas = revolver(preguntas.filter(q => items[q.id]));
    const otras = revolver(preguntas.filter(q => !items[q.id]));
    const elegidas = falladas.slice(0, Math.floor(cantidad / 2));
    elegidas.push(...otras.slice(0, cantidad - elegidas.length));
    const faltan = cantidad - elegidas.length;
    if (faltan > 0) elegidas.push(...falladas.filter(q => !elegidas.includes(q)).slice(0, faltan));
    return revolver(elegidas);
}

// Quita de un avance de estudio guardado las preguntas que ya no se muestran, conservando respuestas y posición
export function depurarAvance(d, bancoPorId) {
    if (!d || !Array.isArray(d.orden) || !d.orden.length) return d;
    if (d.orden.every(id => bancoPorId.has(id))) return d;
    const nuevo = { ...d, orden: [], bl: [], respuestas: {}, marcadas: [] };
    let indice = 0;
    d.orden.forEach((id, i) => {
        if (!bancoPorId.has(id)) return;
        const j = nuevo.orden.push(id) - 1;
        if (Array.isArray(d.bl) && d.bl.length) nuevo.bl.push(d.bl[i] || '');
        if (d.respuestas && d.respuestas[i] !== undefined) nuevo.respuestas[j] = d.respuestas[i];
        if ((d.marcadas || []).includes(i)) nuevo.marcadas.push(j);
        if (i < (d.indice || 0)) indice = j + 1;
    });
    nuevo.indice = Math.max(0, Math.min(indice, nuevo.orden.length - 1));
    return nuevo;
}
