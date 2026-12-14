// Enseña los módulos de un envío: el árbol con sus archivos y, al lado, su mapa o su código.
// Todo se muestra como texto, así que verlo no ejecuta nada.

import { el, icono, rellenar } from "/dom.js";
import { colorear } from "/editor.js";
import { dibujarModulos } from "./constelacion.js";
import { tamano } from "./textos.js";

const MAX_COLOREADO = 200_000; // con más letras, sin colores: tardaría demasiado

// Caracteres que cambian el orden en que se lee una línea. Se enseñan, para que no escondan nada.
const INVISIBLES = /[‪-‮⁦-⁩]/g;
const desvelar = (texto) => texto.replace(INVISIBLES, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase()}⟩`);

/** `datos` trae { tipo, modulos, resumen }. Con `enCodigo` se abre por el primer archivo en vez de por el mapa. */
export function crearVisor({ tipo, modulos, resumen }, { enCodigo = false } = {}) {
  const hayCodigo = resumen.archivos > 0;
  const titulo = el("p", { class: "mono" });
  const pagina = el("pre", { tabindex: "0", "aria-label": "Contenido del archivo" });
  const codigo = el("div", { class: "hoja-de-codigo" }, titulo, pagina);
  const mapa = el("div", { class: "cielo" }, dibujarModulos(resumen.arbol, { tipo, nombres: true }));
  const verMapa = el("button", { class: "ver-mapa", type: "button", onclick: () => ensenar(null) }, icono("mapa"), "Mapa");
  let elegido = null;

  function ensenar(boton) {
    elegido?.removeAttribute("aria-current");
    elegido = boton ?? verMapa;
    elegido.setAttribute("aria-current", "true");
    mapa.hidden = Boolean(boton);
    codigo.hidden = !boton;
  }

  function ver(boton, m, ruta) {
    ensenar(boton);
    const contenido = m.archivos[ruta];
    titulo.textContent = `${m.id.replaceAll(".", "/")}/${ruta}`;
    if (typeof contenido !== "string") {
      rellenar(pagina, `No es un texto, así que no se puede mostrar. Ocupa ${tamano(contenido.base64.length * 0.75)}.`);
    } else {
      const texto = desvelar(contenido);
      rellenar(pagina, ...(ruta.endsWith(".py") && texto.length < MAX_COLOREADO ? colorear(texto) : [texto]));
    }
    pagina.scrollTo(0, 0);
  }

  const archivo = (m, ruta) => el("li", null,
    el("button", { type: "button", class: "archivo mono", onclick: (evento) => ver(evento.currentTarget, m, ruta) }, ruta));
  const rama = (m) => el("li", null,
    el("p", null, el("b", null, m.nombre),
      !hayCodigo && m.descripcion && el("small", null, m.descripcion)),
    el("ul", null, Object.keys(m.archivos).map((ruta) => archivo(m, ruta)), m.hijos.map(rama)));

  const nodo = el("div", { class: "visor" },
    el("div", { class: "contenido" }, hayCodigo && verMapa, el("ul", { "aria-label": "Contenido" }, modulos.map(rama))),
    mapa, codigo);
  ensenar(null);
  if (enCodigo) nodo.querySelector(".archivo")?.click();
  return nodo;
}
