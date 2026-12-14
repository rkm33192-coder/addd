// Creación de elementos. El texto se inserta siempre como texto, nunca como HTML.

const SVG = "http://www.w3.org/2000/svg";

export const el = (etiqueta, propiedades, ...hijos) =>
  completar(document.createElement(etiqueta), propiedades, hijos);

export const svg = (etiqueta, propiedades, ...hijos) =>
  completar(document.createElementNS(SVG, etiqueta), propiedades, hijos);

/** Como replaceChildren, pero omite los hijos condicionales que no tocan. */
export function rellenar(nodo, ...hijos) {
  nodo.replaceChildren();
  completar(nodo, null, hijos);
}

function completar(nodo, propiedades, hijos) {
  for (const [clave, valor] of Object.entries(propiedades ?? {})) {
    if (valor == null || valor === false) continue;
    if (clave.startsWith("on")) nodo.addEventListener(clave.slice(2), valor);
    else nodo.setAttribute(clave, valor === true ? "" : valor);
  }
  nodo.append(...hijos.flat().filter((hijo) => hijo != null && hijo !== false));
  return nodo;
}

const TRAZOS = {
  buscar: "M9 15A6 6 0 1 0 9 3a6 6 0 0 0 0 12ZM13.5 13.5 17 17",
  mas: "M10 4v12M4 10h12",
  menos: "M4 10h12",
  recargar: "M16 10a6 6 0 1 1-1.8-4.3L16 7.5M16 3.5v4h-4",
  tema: "M10 3a7 7 0 1 0 0 14ZM10 3a7 7 0 0 1 0 14",
  carpeta: "M2.5 5.5v9a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H10l-2-2H3.5a1 1 0 0 0-1 1Z",
  plegar: "m5 8 5 5 5-5",
  entrar: "m8 5 5 5-5 5",
  cerrar: "m5 5 10 10M15 5 5 15",
  encuadrar: "M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4",
  menu: "M3 6h14M3 10h14M3 14h14",
  mapa: "M10 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM10 17.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15Z",
  codigo: "m7 6-4 4 4 4M13 6l4 4-4 4",
  borrar: "M3.5 5.5h13M8 5.5v-2h4v2M5 5.5l.8 11h8.4l.8-11M8.5 9v4.5M11.5 9v4.5",
  ejecutar: "M6.5 4v12l9.5-6Z",
  copiar: "M7.5 7.5h9v9h-9ZM12.5 7.5v-4h-9v9h4",
  lapiz: "m4 16 .8-3.6 8.7-8.7a1.6 1.6 0 0 1 2.3 0l.5.5a1.6 1.6 0 0 1 0 2.3l-8.7 8.7L4 16ZM12 5.2 14.8 8",
  adjuntar: "m16 9.3-6 6a3.6 3.6 0 0 1-5.1-5.1l6.3-6.3a2.4 2.4 0 0 1 3.4 3.4l-6.2 6.2a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6",
  proyecto: "M10 2.5 16.5 6v8L10 17.5 3.5 14V6L10 2.5ZM3.5 6 10 9.5 16.5 6M10 9.5v8",
  plantilla: "m10 3 7 3.8-7 3.8-7-3.8L10 3ZM3 10.2l7 3.8 7-3.8M3 13.4l7 3.8 7-3.8",
  estructura: "M8 3h4v3.5H8ZM2.5 13.5h4V17h-4ZM13.5 13.5h4V17h-4ZM10 6.5V10M4.5 13.5V10h11v3.5",
  ventana: "M3 4.5h14v11H3ZM3 8h14M5.5 6.3h.01",
  detener: "M6 6h8v8H6Z",
  importar: "M10 3v8.5M6.5 8.5 10 12l3.5-3.5M4 12.5V16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-3.5",
  abrir: "M3.5 12v3.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V12M10 3.5v9M6.5 9l3.5 3.5L13.5 9",
};

export const icono = (nombre) =>
  svg("svg", { class: "icono", viewBox: "0 0 20 20", "aria-hidden": "true" }, svg("path", { d: TRAZOS[nombre] }));
