// Los módulos del entorno, sus relaciones y las direcciones de la página.
//
// Un módulo con jerarquía propia es a la vez un nodo (visto desde fuera) y un mapa
// (visto desde dentro). Las direcciones los distinguen por la barra final:
//   #/memoria   el módulo Memoria, seleccionado en el mapa donde aparece
//   #/memoria/  el interior de Memoria, sin nada seleccionado
//
// El módulo `aes` es además un programa con interfaz propia, y sus descendientes son
// las funciones. En el mapa principal no es un nodo más: es el centro. Cualquier otro
// módulo que tenga interfaz se abre de la misma forma, encima del mapa.
//   #programa/cifrar  la función aes.cifrar, abierta en el programa
//   #usar/memoria/agenda  la interfaz del módulo memoria.agenda

import { el } from "./dom.js";

export const PROGRAMA = "aes";
const TONOS = 6;
export const ESTADOS = {
  activo: "Activo",
  error: "Con error",
  deshabilitado: "Deshabilitado",
  pendiente: "Sin iniciar",
};

export let modulos = [];
export let porId = new Map();

export function guardarModulos(nuevos) {
  modulos = nuevos;
  porId = new Map(modulos.map((m) => [m.id, m]));
}

export const hijosDe = (id) => modulos.filter((m) => m.padre === id);
export const descendientesDe = (id) => modulos.filter((m) => m.id.startsWith(`${id}.`));
export const ancestrosDe = (id) => {
  const padre = porId.get(id)?.padre;
  return padre ? [...ancestrosDe(padre), padre] : [];
};
export const rutaVisible = (id) => [...ancestrosDe(id), id].map((otro) => porId.get(otro).nombre).join(" / ");

export const esFuncion = (id) => Boolean(id?.startsWith(`${PROGRAMA}.`));

/** Si tiene interfaz: la suya, la de su proyecto o la que sale de los campos de su `ejecutar`. */
export const esUsable = (m) => Boolean(m.interfaz || m.proyecto?.principal || m.campos);

const CLASES_DE_PIEZA = { funcion: "Función", clase: "Clase", metodo: "Método" };

/** Qué es un módulo, en una palabra. */
export function claseDe(m) {
  if (m.id === PROGRAMA) return "Programa";
  if (m.pieza) return CLASES_DE_PIEZA[m.pieza];
  if (m.proyecto) return "Proyecto";
  if (m.campos || (m.interfaz && esFuncion(m.id))) return "Función";
  return m.padre ? "Submódulo" : "Apartado";
}

/** El módulo de primer nivel del que cuelga. */
export const cabezaDe = (id) => id.split(".")[0];

/** El proyecto del que salió una función repartida. */
export const proyectoDe = (id) => ancestrosDe(id).findLast((otro) => porId.get(otro).proyecto);

/** Los nodos que rodean el centro de un mapa. */
export const nodosDe = (raiz) => hijosDe(raiz).filter((m) => m.id !== PROGRAMA);

/** Un módulo hereda el color de su apartado; una función, el de su grupo en el programa. */
export const tonoDe = (id) => {
  if (id === PROGRAMA) return PROGRAMA;
  const raiz = esFuncion(id) ? PROGRAMA : null;
  const cabeza = id.split(".").slice(0, raiz ? 2 : 1).join(".");
  return nodosDe(raiz).findIndex((m) => m.id === cabeza) % TONOS;
};

/** El módulo junto al que nace lo nuevo. Las piezas son de su proyecto: lo nuevo va al lado de él. */
export const fueraDePiezas = (id) => (porId.get(id)?.pieza ? fueraDePiezas(porId.get(id).padre) : id);

/** El mapa en el que aparece un módulo: su ancestro más cercano con jerarquía propia, o AES (null). */
export const mapaDe = (id) => ancestrosDe(id).findLast((otro) => porId.get(otro).jerarquia) ?? null;

/** Los mapas que hay que atravesar desde AES hasta llegar a este, incluido. */
export const mapasHasta = (raiz) =>
  raiz ? [null, ...ancestrosDe(raiz).filter((id) => porId.get(id).jerarquia), raiz] : [null];

export const enlaceDe = (id) => `#/${id.replaceAll(".", "/")}`;
export const enlaceDentro = (raiz) => (raiz ? `${enlaceDe(raiz)}/` : "#/");

/** La página en la que se usa un módulo. */
export const enlacePrograma = (id = PROGRAMA) => (id === PROGRAMA || esFuncion(id)
  ? `#programa${id.slice(PROGRAMA.length).replaceAll(".", "/")}`
  : `#usar/${id.replaceAll(".", "/")}`);

/** Qué mapa se ve y qué módulo está seleccionado, o qué página del programa está abierta. */
export function leerDireccion() {
  const [, pagina] = location.hash.match(/^#programa((?:\/[^/]+)*)\/?$/) ?? [];
  if (pagina !== undefined && porId.has(PROGRAMA)) {
    const funcion = PROGRAMA + pagina.replaceAll("/", ".");
    return { raiz: null, id: null, programa: porId.has(funcion) ? funcion : PROGRAMA };
  }
  const [, usado] = location.hash.match(/^#usar\/(.+?)\/?$/) ?? [];
  if (porId.has(usado?.replaceAll("/", "."))) {
    const id = usado.replaceAll("/", ".");
    return { raiz: mapaDe(id), id: null, programa: id }; // debajo sigue el mapa en el que está su nodo
  }
  const ruta = location.hash.replace(/^#\/?/, "");
  const id = ruta.replace(/\/+$/, "").replaceAll("/", ".");
  if (!porId.has(id)) return { raiz: null, id: null };
  if (ruta.endsWith("/") && porId.get(id).jerarquia) return { raiz: id, id: null };
  return { raiz: mapaDe(id), id };
}

/** El mismo punto identifica a un módulo en el menú, el panel y el buscador. */
export const punto = (m) => el("span", {
  class: "punto",
  "data-tono": tonoDe(m.id),
  "data-estado": m.estado,
  "data-nivel": m.padre ? "hijo" : "apartado",
  "data-jerarquia": m.jerarquia,
});

export class ErrorDelEntorno extends Error {
  constructor({ error, linea, campo }, codigo) {
    super(error.charAt(0).toUpperCase() + error.slice(1));
    this.linea = linea;
    this.campo = campo;
    this.conflicto = codigo === 409;
  }
}

export async function pedir(ruta, datos) {
  const respuesta = await fetch(ruta, datos && {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-AES": "1" },
    body: JSON.stringify(datos),
  }).catch(() => {
    throw new Error("No hay conexión con el entorno.");
  });
  const cuerpo = await respuesta.json();
  if (!respuesta.ok) throw new ErrorDelEntorno(cuerpo, respuesta.status);
  return cuerpo;
}
