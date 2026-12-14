import { crearBorrado } from "./borrado.js";
import { crearFormulario } from "./creacion.js";
import { el, icono } from "./dom.js";
import {
  ESTADOS, PROGRAMA, ancestrosDe, enlaceDe, enlaceDentro, enlacePrograma, guardarModulos, hijosDe, leerDireccion, mapaDe,
  mapasHasta, modulos, nodosDe, pedir, porId, punto, tonoDe, esUsable, fueraDePiezas,
} from "./estado.js";
import { archivosDe, crearImportacion } from "./importacion.js";
import { crearMapa } from "./mapa.js";
import { crearPaleta } from "./paleta.js";
import { crearPanel } from "./panel.js";
import { crearPrograma, salidaDe } from "./programa.js";

const $ = (id) => document.getElementById(id);

const mapa = crearMapa($("mapa"));
const crearEn = crearFormulario($("creacion"), { recibir, avisar });
const importarEn = crearImportacion($("importacion"), { recibir, avisar });
const { preguntarModulo: preguntarBorrado, preguntarProyecto } = crearBorrado($("borrado"), {
  borrar, quitarProyecto, haySinGuardar: (id) => panel.hayBorradores(id),
});
const panel = crearPanel({
  recibir, avisar, crearEn, importarEn, borrar: preguntarBorrado, quitarProyecto: preguntarProyecto, alCambiarAncho: () => ajustar(),
});
const programa = crearPrograma({ avisar, crearEn, importarEn, borrar: preguntarBorrado, editarCodigo, releer });
const buscar = crearPaleta($("paleta"), () => {
  const { raiz, id, programa: pagina } = leerDireccion();
  const elegido = id ?? pagina;
  return [
    elegido && {
      texto: `Editar el código de ${porId.get(elegido).nombre}`,
      icono: "codigo",
      hacer: () => (id ? panel.editar() : editarCodigo(pagina)),
    },
    elegido && elegido !== PROGRAMA && {
      texto: `Borrar ${porId.get(elegido).nombre}`, icono: "borrar", hacer: () => preguntarBorrado(elegido),
    },
    !pagina && porId.has(PROGRAMA) && {
      texto: "Abrir el programa AES", icono: "ejecutar", hacer: () => { location.hash = enlacePrograma(); },
    },
    raiz && !pagina && { texto: `Salir de ${porId.get(raiz).nombre}`, icono: "mapa", hacer: () => { location.hash = enlaceDe(raiz); } },
    { texto: "Ver el mapa de AES", icono: "mapa", hacer: () => { location.hash = "#/"; mapa.encuadrar(); } },
    { texto: "Crear un módulo", icono: "mas", hacer: crearAqui },
    { texto: "Importar un proyecto", icono: "importar", hacer: () => importarAqui() },
    { texto: "Recargar el entorno", icono: "recargar", hacer: recargar },
    { texto: "Cambiar entre claro y oscuro", icono: "tema", hacer: cambiarTema },
  ].filter(Boolean);
});

const nodoActual = () => {
  const { raiz, id, programa: pagina } = leerDireccion();
  return id ?? pagina ?? raiz;
};
/** Lo nuevo nace en el mapa que se está viendo, al lado de lo seleccionado; meterlo dentro se elige. */
const crearAqui = () => {
  const { raiz, id, programa: pagina } = leerDireccion();
  const elegido = fueraDePiezas(id ?? pagina);
  if (!elegido) return crearEn(raiz);
  // El programa es el centro, y un grupo abierto es un sitio: ahí lo nuevo va dentro.
  if (elegido === PROGRAMA || (!id && !esUsable(porId.get(elegido)))) return crearEn(elegido);
  return crearEn(null, elegido);
};
const importarAqui = (traido) => importarEn(nodoActual(), traido);

/** Sale del programa hasta el código de una función; si ha fallado, hasta donde falla. */
function editarCodigo(id, fallo) {
  addEventListener("hashchange", () => panel.editar(fallo), { once: true });
  location.hash = enlaceDe(id);
}

async function borrar(id) {
  const { padre, nombre } = porId.get(id);
  // Se vuelve a donde estaba: a su grupo en el programa o al mapa en el que aparecía.
  const vuelta = leerDireccion().programa && padre ? enlacePrograma(padre) : enlaceDentro(mapaDe(id));
  try {
    const datos = await pedir("/api/borrar", { id });
    panel.olvidar(id);
    // Sin dejar en el historial la dirección de un módulo que ya no existe.
    history.replaceState(null, "", vuelta);
    recibir(datos);
    avisar(`${nombre} está en la papelera`);
  } catch (error) {
    avisar(error.message);
  }
}

async function quitarProyecto(id) {
  try {
    const datos = await pedir("/api/quitar", { id });
    panel.olvidar(id);
    recibir(datos);
    avisar("El proyecto está en la papelera");
  } catch (error) {
    avisar(error.message);
  }
}

/* Datos */

let primeraVez = true;
function recibir(datos) {
  guardarModulos(datos.modulos);
  // Las jerarquías empiezan comprimidas también en el menú.
  if (primeraVez) modulos.filter((m) => m.jerarquia).forEach((m) => plegados.add(m.id));
  primeraVez = false;
  pintarArbol();
  pintarResumen();
  mostrar({ repintar: true });
}

/** Vuelve a cargar todos los módulos, con los que se hayan añadido o quitado en el disco. */
async function releer() {
  recibir(await pedir("/api/recargar", {}));
}

async function recargar() {
  const boton = $("recargar");
  if (boton.ariaBusy === "true") return;
  boton.ariaBusy = "true";
  try {
    await releer();
    mapa.onda();
    avisar("Entorno recargado");
  } catch (error) {
    avisar(error.message);
  } finally {
    boton.ariaBusy = "false";
  }
}

let temporizadorAviso;
function avisar(texto) {
  const aviso = $("aviso");
  aviso.textContent = texto;
  aviso.classList.add("visible");
  clearTimeout(temporizadorAviso);
  temporizadorAviso = setTimeout(() => aviso.classList.remove("visible"), 2800);
}

/* Vista */

/** Pone menú, panel y mapa de acuerdo con la dirección. */
function mostrar({ duracion, repintar = false, conFoco = false } = {}) {
  const { raiz, id, programa: pagina = null } = leerDireccion();
  // Antes que el mapa: se abre y se cierra sobre el nodo que hay dibujado.
  programa.mostrar(pagina, { refrescar: repintar, conFoco });
  $("menu").inert = $("escena").inert = Boolean(pagina);
  panel.mostrar(id, { refrescar: repintar });
  if (id && conFoco) panel.enfocarTitulo();
  const abierto = id ?? pagina ?? raiz;
  document.title = abierto && abierto !== PROGRAMA ? `${porId.get(abierto).nombre} · AES` : "AES";
  document.body.classList.remove("menu-abierto");
  pintarNiveles(raiz);
  senalarEnArbol(raiz, id);

  $("vacio").hidden = Boolean(id) || nodosDe(raiz).length > 0;
  $("vacio").querySelector("p").textContent = `Todavía no hay nada dentro de ${raiz ? porId.get(raiz).nombre : "AES"}.`;
  mapa.mostrar({ raiz, id, ocupado: medirPanel() }, { duracion, repintar });
}

/** Ancho de mapa que tapa el panel. La ruta de niveles también tiene que esquivarlo. */
function medirPanel() {
  const ocupado = panel.ajustarAncho($("escena").clientWidth);
  $("escena").style.setProperty("--ocupado", `${ocupado}px`);
  return ocupado;
}

/** Solo recoloca: ha cambiado el tamaño de la ventana o del panel, no lo que se ve. */
function ajustar(duracion) {
  if (primeraVez) return;
  mapa.mostrar({ ...leerDireccion(), ocupado: medirPanel() }, { duracion });
}

/** La ruta de mapas desde AES hasta el actual. */
function pintarNiveles(raiz) {
  const mapas = mapasHasta(raiz);
  $("niveles").replaceChildren(
    ...mapas.flatMap((id, i) => {
      const enlace = el("a", { href: enlaceDentro(id), "aria-current": id === raiz && "page" }, id ? porId.get(id).nombre : "AES");
      return i ? [icono("entrar"), enlace] : [enlace];
    }),
    el("small", null, `Jerarquía ${mapas.length}`));
}

/* Menú */

const plegados = new Set();

function pintarArbol() {
  const rama = (m) => {
    const hijos = hijosDe(m.id);
    const elemento = el("li", { "data-id": m.id, "data-plegado": plegados.has(m.id) },
      el("div", { class: "rama", "data-tono": tonoDe(m.id) },
        el("a", {
          href: m.id === PROGRAMA ? enlacePrograma() : enlaceDe(m.id),
          title: m.estado === "activo" ? null : ESTADOS[m.estado],
          ondblclick: m.jerarquia && m.id !== PROGRAMA && (() => { location.hash = enlaceDentro(m.id); }),
        }, punto(m), el("span", null, m.nombre)),
        m.jerarquia && el("a", {
          class: "boton-icono",
          href: enlaceDentro(m.id),
          "aria-label": `Entrar en ${m.nombre}`,
          title: `Entrar en ${m.nombre}`,
        }, icono("mapa")),
        hijos.length > 0 && el("button", {
          class: "boton-icono plegar",
          type: "button",
          "aria-label": `Submódulos de ${m.nombre}`,
          "aria-expanded": String(!plegados.has(m.id)),
          onclick: () => plegar(elemento, !plegados.has(m.id)),
        }, icono("plegar"))),
      hijos.length > 0 && el("ul", null, hijos.map(rama)));
    return elemento;
  };
  $("arbol").replaceChildren(...hijosDe(null).map(rama));
}

function plegar(elemento, cerrado) {
  if (cerrado) plegados.add(elemento.dataset.id);
  else plegados.delete(elemento.dataset.id);
  elemento.toggleAttribute("data-plegado", cerrado);
  const boton = elemento.querySelector(":scope > .rama > .plegar");
  if (boton) boton.ariaExpanded = String(!cerrado);
}

function senalarEnArbol(raiz, id) {
  const abiertos = new Set([...(id ? ancestrosDe(id) : []), ...(raiz ? [...ancestrosDe(raiz), raiz] : [])]);
  for (const elemento of $("arbol").querySelectorAll("li")) {
    const suyo = elemento.dataset.id;
    if (abiertos.has(suyo) && plegados.has(suyo)) plegar(elemento, false);
    const rama = elemento.querySelector(".rama");
    rama.toggleAttribute("data-dentro", suyo === raiz);
    if (suyo === id) {
      rama.querySelector("a").setAttribute("aria-current", "page");
      rama.scrollIntoView({ block: "nearest" });
    } else {
      rama.querySelector("a").removeAttribute("aria-current");
    }
  }
}

function pintarResumen() {
  const contar = (estado) => modulos.filter((m) => m.estado === estado).length;
  const activos = contar("activo");
  const errores = contar("error");
  $("resumen").textContent =
    `${activos} ${activos === 1 ? "módulo activo" : "módulos activos"}` + (errores ? `, ${errores} con error` : "");
}

/* Tema */

function cambiarTema() {
  const raiz = document.documentElement;
  const oscuro = raiz.style.colorScheme === "dark"
    || (raiz.style.colorScheme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  raiz.style.colorScheme = oscuro ? "light" : "dark";
  localStorage.setItem("tema", raiz.style.colorScheme);
}

/* Controles y arranque */

const ICONOS = { recargar: "recargar", tema: "tema", acercar: "mas", alejar: "menos", centrar: "encuadrar", "abrir-menu": "menu" };
for (const [id, nombre] of Object.entries(ICONOS)) $(id).append(icono(nombre));
$("buscar").prepend(icono("buscar"));
$("nuevo").prepend(icono("mas"));
$("importar").prepend(icono("importar"));
$("primero").prepend(icono("mas"));

$("buscar").addEventListener("click", buscar);
$("nuevo").addEventListener("click", crearAqui);
$("primero").addEventListener("click", crearAqui);
$("importar").addEventListener("click", () => importarAqui());
$("recargar").addEventListener("click", recargar);
$("tema").addEventListener("click", cambiarTema);
$("acercar").addEventListener("click", () => mapa.acercar(1.35));
$("alejar").addEventListener("click", () => mapa.acercar(1 / 1.35));
$("centrar").addEventListener("click", () => mapa.encuadrar());
$("cancelar").addEventListener("click", () => $("creacion").close());
$("abrir-menu").addEventListener("click", () => document.body.classList.add("menu-abierto"));
$("escena").addEventListener("pointerdown", (evento) => {
  if (!evento.target.closest("#abrir-menu")) document.body.classList.remove("menu-abierto");
});
for (const ventana of document.querySelectorAll("dialog")) {
  // Un clic fuera de la ventana cae en el propio <dialog>, no en su contenido.
  ventana.addEventListener("pointerdown", (evento) => {
    if (evento.target === ventana) ventana.close();
  });
}

document.addEventListener("keydown", (evento) => {
  const control = evento.ctrlKey || evento.metaKey;
  if (control && evento.key.toLowerCase() === "k") {
    evento.preventDefault();
    buscar();
  } else if (control && evento.key.toLowerCase() === "s") {
    evento.preventDefault(); // que no ofrezca guardar la página
  } else if (evento.key === "Escape" && !document.querySelector("dialog[open]")) {
    // De dentro afuera: el menú, el panel y, por último, el mapa en el que se ha entrado.
    const { raiz, id, programa: pagina } = leerDireccion();
    if (pagina) location.hash = salidaDe(pagina);
    else if (document.body.classList.contains("menu-abierto")) document.body.classList.remove("menu-abierto");
    else if (id) location.hash = enlaceDentro(raiz);
    else if (raiz) location.hash = enlaceDe(raiz);
  } else if (evento.key === "Delete" && !evento.target.closest("input, textarea, select, dialog")) {
    const { id } = leerDireccion();
    if (id && id !== PROGRAMA) preguntarBorrado(id);
  }
});

// Un proyecto se puede pegar o soltar directamente en el mapa: va al nodo en el que se esté.

const libreParaPegar = (evento) =>
  !leerDireccion().programa && !document.querySelector("dialog[open]") && !evento.target.closest?.("input, textarea, select");

document.addEventListener("paste", (evento) => {
  if (!libreParaPegar(evento)) return;
  const llegados = archivosDe(evento.clipboardData);
  const texto = evento.clipboardData.getData("text/plain");
  // Una palabra suelta no es un proyecto: seguramente se quería pegar en otro sitio.
  if (!llegados && !texto.trim().includes("\n")) return;
  evento.preventDefault();
  importarAqui(llegados ? { llegados } : { texto });
});

const soltar = $("soltar");
const haySitio = (evento) => evento.dataTransfer.types.includes("Files") && libreParaPegar(evento);
$("escena").addEventListener("dragover", (evento) => {
  if (!haySitio(evento)) return;
  evento.preventDefault();
  evento.dataTransfer.dropEffect = "copy";
  const donde = porId.get(nodoActual());
  soltar.textContent = donde ? `Suelta el proyecto para importarlo en ${donde.nombre}` : "Suelta el proyecto para importarlo";
  soltar.hidden = false;
});
$("escena").addEventListener("dragleave", (evento) => {
  if (!$("escena").contains(evento.relatedTarget)) soltar.hidden = true;
});
$("escena").addEventListener("drop", (evento) => {
  soltar.hidden = true;
  if (!haySitio(evento)) return;
  evento.preventDefault();
  importarAqui({ llegados: archivosDe(evento.dataTransfer) });
});

// Un archivo soltado donde nadie lo espera haría que el navegador lo abriera en lugar de AES.
for (const tipo of ["dragover", "drop"]) {
  addEventListener(tipo, (evento) => {
    if (evento.defaultPrevented || !evento.dataTransfer.types.includes("Files")) return;
    evento.preventDefault();
    evento.dataTransfer.dropEffect = "none";
  });
}

addEventListener("hashchange", () => mostrar({ conFoco: true }));
addEventListener("beforeunload", (evento) => {
  if (panel.hayBorradores()) evento.preventDefault();
});
new ResizeObserver(() => ajustar(0)).observe($("escena"));

// Mientras esta conexión siga abierta, el programa sabe que la ventana existe.
let conectado = false;
const vida = new EventSource("/api/vida");
vida.onerror = () => { $("desconexion").hidden = false; };
vida.onopen = async () => {
  // Si el programa se ha reiniciado, puede traer otra versión de esta página.
  if (conectado && !panel.hayBorradores()) return location.reload();
  conectado = true;
  try {
    recibir(await pedir("/api/entorno"));
    $("desconexion").hidden = true;
  } catch (error) {
    avisar(error.message);
  }
};
