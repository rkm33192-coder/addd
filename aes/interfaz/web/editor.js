// Editor de código, con los colores de Python: un <textarea> transparente sobre el mismo texto coloreado.
// Así se conservan el cursor, la selección y el deshacer propios del navegador.

import { el, rellenar } from "./dom.js";

const ALTO_DE_LINEA = 22; // igual que en estilo.css
const SANGRIA = "    ";

const PIEZAS = new RegExp([
  /(?<comentario>#[^\n]*)/,
  /(?<cadena>[rbuf]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?))/,
  /(?<decorador>@[\p{L}_][\p{L}\p{N}_.]*)/,
  /(?<numero>(?<![\p{L}_])\d[\w.]*)/,
  /(?<palabra>[\p{L}_][\p{L}\p{N}_]*)/,
].map((parte) => parte.source).join("|"), "giu");

const CLAVES = new Set(
  ("False None True and as assert async await break case class continue def del elif else except finally for from " +
   "global if import in is lambda match nonlocal not or pass raise return try while with yield").split(" "));

export function colorear(texto) {
  const trozos = [];
  let fin = 0;
  let anterior = "";
  for (const pieza of texto.matchAll(PIEZAS)) {
    trozos.push(texto.slice(fin, pieza.index));
    fin = pieza.index + pieza[0].length;
    let clase = Object.keys(pieza.groups).find((nombre) => pieza.groups[nombre] !== undefined);
    if (clase === "palabra") {
      if (CLAVES.has(pieza[0])) clase = "clave";
      else if (anterior === "def" || anterior === "class") clase = "definicion";
      else if (pieza[0] === "self") clase = "propio";
      else clase = null;
    }
    trozos.push(clase ? el("span", { class: `py-${clase}` }, pieza[0]) : pieza[0]);
    anterior = pieza[0];
  }
  trozos.push(texto.slice(fin));
  return trozos;
}

export function crearEditor({ alCambiar, alGuardar, alSalir }) {
  const numeros = el("div", { class: "numeros" });
  const marca = el("div", { class: "linea-marcada", hidden: true });
  const pintado = el("pre");
  const fondo = el("div", { class: "fondo", "aria-hidden": "true" }, marca, pintado);
  const area = el("textarea", {
    wrap: "off", spellcheck: "false", autocapitalize: "off", autocomplete: "off", "aria-label": "Código del módulo",
  });
  const nodo = el("div", { class: "editor" },
    el("div", { class: "margen", "aria-hidden": "true" }, numeros),
    el("div", { class: "hoja" }, fondo, area));

  let abierto;
  const esPython = () => abierto.endsWith(".py");

  function repintar() {
    rellenar(pintado, ...(esPython() ? colorear(area.value) : [area.value]));
    const lineas = area.value.split("\n").length;
    if (numeros.childElementCount !== lineas) {
      numeros.replaceChildren(...Array.from({ length: lineas }, (_, i) => el("div", null, i + 1)));
    }
  }

  function desplazar() {
    fondo.style.transform = `translate(${-area.scrollLeft}px, ${-area.scrollTop}px)`;
    numeros.style.transform = `translateY(${-area.scrollTop}px)`;
  }

  /* Escritura. insertText mantiene el historial de deshacer. */

  const escribir = (texto) => {
    if (texto) document.execCommand("insertText", false, texto);
    else document.execCommand("delete");
  };

  const inicioDeLinea = (posicion) => area.value.lastIndexOf("\n", posicion - 1) + 1;

  /** Aplica `cambiar` a cada línea seleccionada y deja seleccionado el resultado. */
  function cambiarLineas(cambiar) {
    const { selectionStart, selectionEnd, value } = area;
    const inicio = inicioDeLinea(selectionStart);
    // Si la selección acaba justo al empezar una línea, esa línea no cuenta.
    const ultima = selectionEnd > selectionStart && value[selectionEnd - 1] === "\n" ? selectionEnd - 1 : selectionEnd;
    const salto = value.indexOf("\n", ultima);
    const fin = salto === -1 ? value.length : salto;
    const antes = value.slice(inicio, fin);
    const despues = cambiar(antes.split("\n")).join("\n");
    if (despues === antes) return;
    area.setSelectionRange(inicio, fin);
    escribir(despues);
    if (selectionStart === selectionEnd) {
      const cursor = Math.max(inicio, selectionStart + despues.length - antes.length);
      area.setSelectionRange(cursor, cursor);
    } else {
      area.setSelectionRange(inicio, inicio + despues.length);
    }
  }

  const quitarSangria = (lineas) => lineas.map((linea) => linea.replace(/^( {1,4}|\t)/, ""));
  const alternarComentario = (lineas) => {
    const conTexto = lineas.filter((linea) => linea.trim());
    if (conTexto.every((linea) => /^\s*#/.test(linea))) return lineas.map((linea) => linea.replace(/^(\s*)# ?/, "$1"));
    const sangria = Math.min(...conTexto.map((linea) => linea.search(/\S/)));
    return lineas.map((linea) => (linea.trim() ? `${linea.slice(0, sangria)}# ${linea.slice(sangria)}` : linea));
  };

  area.addEventListener("keydown", (evento) => {
    const control = evento.ctrlKey || evento.metaKey;
    const { selectionStart, selectionEnd, value } = area;
    const antes = value.slice(inicioDeLinea(selectionStart), selectionStart);
    const hacer = (accion) => {
      evento.preventDefault();
      accion();
    };

    if (control && evento.key.toLowerCase() === "s") hacer(alGuardar);
    else if (control && (evento.key === "/" || evento.code === "Slash" || evento.code === "NumpadDivide")) {
      hacer(() => esPython() && cambiarLineas(alternarComentario));
    } else if (control || evento.altKey || evento.isComposing) {
      // El resto de atajos son del navegador.
    } else if (evento.key === "Tab") {
      hacer(() => {
        if (evento.shiftKey) cambiarLineas(quitarSangria);
        else if (value.slice(selectionStart, selectionEnd).includes("\n")) {
          cambiarLineas((lineas) => lineas.map((linea) => (linea.trim() ? SANGRIA + linea : linea)));
        } else escribir(SANGRIA.slice(antes.length % 4));
      });
    } else if (evento.key === "Enter") {
      const sangria = antes.match(/^\s*/)[0];
      hacer(() => escribir(`\n${sangria}${esPython() && /:\s*(#.*)?$/.test(antes) ? SANGRIA : ""}`));
    } else if (evento.key === "Backspace" && selectionStart === selectionEnd && /^ +$/.test(antes)) {
      hacer(() => {
        area.setSelectionRange(selectionStart - (antes.length % 4 || 4), selectionStart);
        escribir("");
      });
    } else if (evento.key === "Escape") {
      // Aquí Esc no cierra el panel: suelta el teclado, que el tabulador tiene atrapado.
      evento.stopPropagation();
      alSalir();
    }
  });
  area.addEventListener("input", () => {
    marcar(null);
    repintar();
    alCambiar(area.value);
  });
  area.addEventListener("scroll", desplazar);

  function marcar(linea) {
    marca.hidden = !linea;
    for (const numero of numeros.querySelectorAll(".marcado")) numero.classList.remove("marcado");
    if (!linea) return;
    marca.style.top = `${(linea - 1) * ALTO_DE_LINEA}px`;
    numeros.children[linea - 1]?.classList.add("marcado");
  }

  return {
    nodo,
    marcar,
    enfocar: () => area.focus(),
    /** `clave` es la ruta del archivo: si es el mismo, se conservan cursor y posición. */
    abrir(clave, texto) {
      if (clave === abierto && texto === area.value) return;
      const { selectionStart, scrollTop, scrollLeft } = area;
      const mismo = clave === abierto;
      abierto = clave;
      area.value = texto;
      repintar();
      area.setSelectionRange(mismo ? selectionStart : 0, mismo ? selectionStart : 0);
      area.scrollTo(mismo ? scrollLeft : 0, mismo ? scrollTop : 0);
      desplazar();
    },
    /** Lleva el cursor al final de la línea, salvo que ya esté en ella. */
    irA(linea) {
      const final = area.value.split("\n").slice(0, linea).join("\n").length;
      if (inicioDeLinea(final) === inicioDeLinea(area.selectionStart)) return;
      area.setSelectionRange(final, final);
      area.scrollTo(0, Math.max(0, (linea - 1) * ALTO_DE_LINEA - area.clientHeight / 2));
    },
  };
}
