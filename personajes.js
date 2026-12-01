// ================================================================
// PERSONAJES DE LAS BATALLAS
// ----------------------------------------------------------------
// Los personajes pueden venir de dos lugares (se muestran juntos):
//   1) Del Panel Administrativo > pestaña "Personajes" (se guardan en Firestore).
//   2) De esta lista, con archivos copiados en la carpeta imagenes/personajes/.
//
// Para agregar uno desde aquí, copie el PNG en imagenes/personajes/ y añada una línea:
//   { id: 'guerrero', nombre: 'Guerrero', archivo: 'imagenes/personajes/guerrero.png' },
//
// Recomendaciones de la imagen: PNG con fondo transparente, unos 512 px de alto,
// de cuerpo completo y mirando hacia la DERECHA. Use solo imágenes propias o con licencia libre.
// ================================================================
export const PERSONAJES_LOCALES = [
    // { id: 'guerrero', nombre: 'Guerrero', archivo: 'imagenes/personajes/guerrero.png' },
];

// Siluetas temporales: se usan solo cuando todavía no hay ningún personaje cargado.
const COLORES = [
    ['Guerrero', '#534AB7'], ['Arquera', '#0F6E56'], ['Ninja', '#993C1D'], ['Mago', '#185FA5'],
    ['Samurái', '#993556'], ['Robot', '#854F0B'], ['Cazador', '#3B6D11'], ['Centinela', '#5F5E5A']
];

export function siluetaUrl(color) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 54 100"><circle cx="27" cy="13" r="11" fill="${color}"/><path d="M14 28h26l7 32h-9l-3-16v50H30V70h-6v24H13V44l-3 16H1z" fill="${color}"/></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

export const SILUETAS = COLORES.map(([nombre, color], i) => ({
    id: 'sil-' + (i + 1), nombre, img: siluetaUrl(color), silueta: true
}));
