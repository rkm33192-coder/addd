// Buscador de módulos y acciones (Ctrl K).

import { el, icono } from "./dom.js";
import { PROGRAMA, claseDe, enlaceDe, enlaceDentro, enlacePrograma, esUsable, modulos, punto, rutaVisible } from "./estado.js";

export const sinAcentos = (texto) => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `acciones` devuelve las disponibles en este momento: { texto, icono, hacer }. */
export function crearPaleta(ventana, acciones) {
  const consulta = ventana.querySelector("input");
  const resultados = ventana.querySelector("ul");
  let opciones = [];
  let marcada = 0;

  const posibles = () => [
    ...modulos.map((m) => ({
      texto: m.nombre,
      detalle: m.padre ? rutaVisible(m.padre) : m.id === PROGRAMA ? "Programa" : "Apartado",
      clave: `${m.nombre} ${m.id} ${m.descripcion}`,
      marca: () => punto(m),
      hacer: () => { location.hash = enlaceDe(m.id); },
    })),
    ...modulos.filter((m) => esUsable(m) && m.estado === "activo").map((m) => ({
      texto: `${m.proyecto ? "Abrir" : "Usar"} ${m.nombre}`,
      detalle: claseDe(m),
      icono: "ejecutar",
      hacer: () => { location.hash = enlacePrograma(m.id); },
    })),
    ...modulos.filter((m) => m.jerarquia).map((m) => ({
      texto: `Entrar en ${m.nombre}`,
      detalle: "Jerarquía",
      icono: "mapa",
      hacer: () => { location.hash = enlaceDentro(m.id); },
    })),
    ...acciones(),
  ];

  function filtrar() {
    const palabras = sinAcentos(consulta.value).split(/\s+/).filter(Boolean);
    opciones = posibles().filter((opcion) => {
      const clave = sinAcentos(opcion.clave ?? opcion.texto);
      return palabras.every((palabra) => clave.includes(palabra));
    });
    resultados.replaceChildren(...opciones.map((opcion, i) =>
      el("li", { id: `opcion-${i}`, role: "option", onclick: () => elegir(i), onpointermove: () => marcar(i) },
        opcion.marca ? opcion.marca() : icono(opcion.icono),
        el("span", null, opcion.texto),
        el("small", null, opcion.detalle ?? "Acción"))));
    if (!opciones.length) {
      resultados.append(el("li", { class: "vacio" }, "No hay ningún módulo ni acción con ese nombre."));
    }
    marcar(0);
  }

  function marcar(i) {
    marcada = i;
    [...resultados.children].forEach((fila, j) => { fila.ariaSelected = String(i === j && opciones.length > 0); });
    if (opciones.length) consulta.setAttribute("aria-activedescendant", `opcion-${i}`);
    else consulta.removeAttribute("aria-activedescendant");
  }

  function elegir(i) {
    ventana.close();
    opciones[i]?.hacer();
  }

  consulta.addEventListener("input", filtrar);
  consulta.addEventListener("keydown", (evento) => {
    const salto = { ArrowDown: 1, ArrowUp: -1 }[evento.key];
    if (salto && opciones.length) {
      evento.preventDefault();
      marcar((marcada + salto + opciones.length) % opciones.length);
      resultados.children[marcada].scrollIntoView({ block: "nearest" });
    } else if (evento.key === "Enter") {
      evento.preventDefault();
      if (opciones.length) elegir(marcada);
    }
  });

  return function abrir() {
    if (document.querySelector("dialog[open]")) return;
    consulta.value = "";
    filtrar();
    ventana.showModal();
  };
}
