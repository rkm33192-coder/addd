// Panel del módulo seleccionado: pestaña de detalle y pestaña de código.

import { el, icono, rellenar } from "./dom.js";
import { crearEditor } from "./editor.js";
import {
  ESTADOS, PROGRAMA, ancestrosDe, claseDe, enlaceDe, enlaceDentro, enlacePrograma, esUsable, hijosDe, mapaDe, modulos, pedir,
  porId, proyectoDe, punto, rutaVisible, tonoDe,
} from "./estado.js";

const $ = (id) => document.getElementById(id);
const ANCHO_DETALLE = 460;
const ANCHO_CODIGO = 900;

export function crearPanel({ recibir, avisar, crearEn, importarEn, borrar, quitarProyecto, alCambiarAncho }) {
  const panel = $("panel");
  let actual = null;
  let pestana = "detalle";

  const fallar = (error) => avisar(error.message);

  /* Cabecera y detalle */

  function pintarCabecera(m) {
    const ancestros = ancestrosDe(m.id);
    panel.dataset.tono = tonoDe(m.id);
    rellenar($("cabecera"),
      el("div", { class: "migas" },
        ancestros.flatMap((id) => [el("a", { href: enlaceDe(id) }, porId.get(id).nombre), el("span", null, "/")]),
        el("span", null, claseDe(m)),
        el("a", { class: "boton-icono", href: enlaceDentro(mapaDe(m.id)), "aria-label": "Cerrar el panel", title: "Cerrar" },
          icono("cerrar"))),
      el("h1", { tabindex: "-1" }, m.nombre),
      el("p", { class: "estado" }, punto(m), ESTADOS[m.estado],
        (esUsable(m) || m.id === PROGRAMA) && el("a", { class: "boton usar", href: enlacePrograma(m.id) },
          icono("ejecutar"), m.id === PROGRAMA ? "Abrir programa" : m.interfaz || m.proyecto ? "Abrir" : "Usar")));
  }

  function pintarDetalle(m) {
    const hijos = hijosDe(m.id);
    const dependientes = modulos.filter((otro) => otro.requiere.includes(m.id));
    const [resumenError, ...traza] = m.error.split("\n").reverse();

    const fila = (otro, detalle) => el("li", null,
      el("a", { class: "fila", href: enlaceDe(otro.id) },
        punto(otro),
        el("span", null, el("b", null, otro.nombre), el("small", null, detalle)),
        icono("entrar")));
    const filaRequerida = (id) => porId.has(id)
      ? fila(porId.get(id), rutaVisible(id))
      : el("li", { class: "fila" }, el("span", { class: "punto", "data-estado": "error" }),
          el("span", null, el("b", null, id), el("small", null, "No existe")));

    rellenar($("detalle"),
      m.descripcion && el("p", { class: "descripcion" }, m.descripcion),
      m.error && el("div", { class: "fallo" },
        el("p", null, resumenError),
        traza.length > 0 && el("pre", { tabindex: "0" }, m.error)),

      el("div", { class: "jerarquia" },
        m.id !== PROGRAMA && el("label", { class: "interruptor" },
          el("input", { type: "checkbox", role: "switch", checked: m.jerarquia, onchange: cambiarJerarquia }),
          "Jerarquía propia"),
        el("p", null, explicarJerarquia(m)),
        m.jerarquia && el("a", { class: "boton principal", href: enlaceDentro(m.id) }, icono("mapa"), "Entrar")),

      ...pintarInterfaz(m),

      el("h2", null, m.id === PROGRAMA ? "Funciones" : "Submódulos"),
      el("ul", { class: "lista" },
        hijos.map((hijo) => fila(hijo, hijo.descripcion)),
        el("li", null, el("button", { class: "fila anadir", type: "button", onclick: () => crearEn(m.id) },
          icono("mas"), el("span", null, m.id === PROGRAMA ? "Añadir función" : "Añadir submódulo")))),

      m.requiere.length > 0 && el("h2", null, "Necesita"),
      m.requiere.length > 0 && el("ul", { class: "lista" }, m.requiere.map(filaRequerida)),
      dependientes.length > 0 && el("h2", null, "Lo necesitan"),
      dependientes.length > 0 && el("ul", { class: "lista" }, dependientes.map((otro) => fila(otro, rutaVisible(otro.id)))),

      el("h2", null, "Carpeta"),
      el("p", { class: "ruta mono" }, m.archivo),
      el("button", { class: "boton", type: "button", onclick: () => pedir("/api/abrir", { id: m.id }).catch(fallar) },
        icono("carpeta"), "Abrir carpeta"),
      m.id !== PROGRAMA && el("button", { class: "boton peligro borrar", type: "button", onclick: () => borrar(m.id) },
        icono("borrar"), `Borrar ${{ Función: "función", Clase: "clase", Método: "método", Proyecto: "proyecto" }[claseDe(m)] ?? "módulo"}`));
  }

  /** Cómo se ve el módulo al abrirlo, o cómo darle algo que ver. */
  function pintarInterfaz(m) {
    if (m.id === PROGRAMA) return [];
    if (m.pieza) {
      const proyecto = porId.get(proyectoDe(m.id));
      if (!proyecto) return [];
      const uso = m.campos ? "También se puede usar suelta." : "Se usa desde él.";
      return [el("h2", null, "Interfaz"),
        el("p", { class: "explicacion" }, "Forma parte de ", el("a", { href: enlaceDe(proyecto.id) }, proyecto.nombre), `. ${uso}`)];
    }
    if (m.proyecto) {
      const { principal, tipo, ventana, servidor, repartido } = m.proyecto;
      const forma = tipo === "web" || servidor ? "se ve dentro de AES" : ventana ? `abre su propia ventana, de ${ventana}` : "se usa desde su consola";
      return [el("h2", null, "Proyecto"),
        el("p", { class: "explicacion" }, principal
          ? ["Empieza en ", el("span", { class: "mono" }, principal), ` y ${forma}.`]
          : "No tiene ningún archivo que se pueda abrir. Sus archivos están en la pestaña Código."),
        tipo === "python" && el("label", { class: "interruptor" },
          el("input", { type: "checkbox", role: "switch", checked: repartido, onchange: cambiarReparto }),
          "Repartido en nodos"),
        el("button", { class: "boton", type: "button", onclick: () => quitarProyecto(m.id) }, "Quitar el proyecto")];
    }
    if (m.interfaz) return [];
    return [el("h2", null, "Interfaz"),
      el("p", { class: "explicacion" }, m.campos
        ? "Sus campos salen del método «ejecutar». Si se quedan cortos, puede tener una hecha a medida."
        : "Todavía no tiene. Empieza una propia o importa un proyecto que ya la traiga."),
      el("div", { class: "pareja" },
        el("button", { class: "boton", type: "button", onclick: () => cambiarProyecto("interfaz") }, icono("ventana"), "Crear interfaz"),
        el("button", { class: "boton", type: "button", onclick: () => importarEn(m.id) }, icono("importar"), "Importar proyecto"))];
  }

  /** Cambios que tocan los archivos del módulo: no se hacen por debajo de lo que se esté editando. */
  async function cambiarProyecto(ruta, datos = {}) {
    const id = actual;
    if (propiosDe(id).length) throw fallar(new Error("Guarda o descarta antes los cambios del código."));
    recibir(await pedir(`/api/${ruta}`, { id, ...datos }).catch((error) => {
      fallar(error);
      throw error;
    }));
    if (ruta === "interfaz") avisar("Interfaz creada. Su código está en «interfaz.js».");
  }

  async function cambiarReparto(evento) {
    const repartido = evento.target.checked;
    evento.target.disabled = true;
    try {
      await cambiarProyecto("repartir", { repartido: repartido ? "si" : "no" });
      avisar(repartido ? "Cada función tiene su nodo" : "El código vuelve a estar en sus archivos");
    } catch {
      evento.target.checked = !repartido;
      evento.target.disabled = false;
    }
  }

  function explicarJerarquia(m) {
    if (m.id === PROGRAMA) return "Sus submódulos son las funciones del programa. Entra para verlas como módulos.";
    return m.jerarquia
      ? "Sus submódulos viven en un mapa aparte. Desde fuera se ve comprimido en un solo nodo."
      : "Sus submódulos se ven en este mismo mapa. Actívala para comprimirlos en un mapa propio.";
  }

  async function cambiarJerarquia(evento) {
    const propia = evento.target.checked;
    const id = actual;
    try {
      // La jerarquía es una línea del código: no se puede cambiar por debajo de lo que se está editando.
      if (borradores.has(claveDe(id, "__init__.py"))) throw new Error("Guarda o descarta antes los cambios del código.");
      recibir(await pedir("/api/jerarquia", { id, propia: propia ? "si" : "no" }));
    } catch (error) {
      evento.target.checked = !propia;
      fallar(error);
    }
  }

  /* Código */

  // Lo que aún no se ha guardado, por archivo. `base` es el texto del disco del que parte.
  const borradores = new Map();
  const claveDe = (id, archivo) => `${id}/${archivo}`;
  let abierto = null; // { id, archivos: { nombre: texto en disco }, archivo }
  let falloReciente = null; // al guardar, o al usar la función desde el programa
  let guardando = false;
  let llegada = null; // { fallo } con el que se ha pedido editar, hasta que se cargue el código

  const editor = crearEditor({
    alGuardar: () => guardar(),
    alSalir: () => $("pestana-codigo").focus(),
    alCambiar(texto) {
      const clave = claveDe(abierto.id, abierto.archivo);
      const base = borradores.get(clave)?.base ?? abierto.archivos[abierto.archivo];
      if (texto === base) borradores.delete(clave);
      else borradores.set(clave, { texto, base });
      falloReciente = null;
      pintarControles();
    },
  });
  $("editor").replaceWith(editor.nodo);

  async function abrirCodigo(id) {
    try {
      const { archivos } = await pedir(`/api/codigo?id=${encodeURIComponent(id)}`);
      if (id !== actual) return; // se ha pasado a otro módulo mientras tanto
      const mismo = abierto?.id === id && abierto.archivo in archivos;
      abierto = { id, archivos, archivo: mismo ? abierto.archivo : Object.keys(archivos)[0] };
      const fallo = llegada?.fallo;
      if (fallo) {
        falloReciente = fallo;
        if (fallo.archivo in archivos) abierto.archivo = fallo.archivo;
      }
      pintarCodigo();
      if (fallo?.linea) editor.irA(fallo.linea);
      if (llegada) editor.enfocar();
      llegada = null;
    } catch (error) {
      fallar(error);
    }
  }

  const propiosDe = (id) => [...borradores.keys()].filter((clave) => `${clave.split("/")[0]}.`.startsWith(`${id}.`));

  function pintarCodigo() {
    const clave = claveDe(abierto.id, abierto.archivo);
    editor.abrir(clave, borradores.get(clave)?.texto ?? abierto.archivos[abierto.archivo]);
    pintarControles();
  }

  function pintarControles() {
    const { id, archivo, archivos } = abierto;
    const sinGuardar = (nombre) => borradores.has(claveDe(id, nombre));
    rellenar($("archivo"), ...Object.keys(archivos).map((nombre) =>
      el("option", { value: nombre, selected: nombre === archivo },
        nombre.replace(/^_proyecto\//, "") + (sinGuardar(nombre) ? " (sin guardar)" : ""))));
    $("guardar").disabled = $("descartar").disabled = !sinGuardar(archivo);
    $("pestana-codigo").toggleAttribute("data-sin-guardar", Object.keys(archivos).some(sinGuardar));

    // Con cambios pendientes, el error que tenga el módulo habla de otro texto.
    const m = porId.get(id);
    const propio = m.error && !sinGuardar(archivo) && {
      message: m.error.split("\n").at(-1),
      linea: m.lugar?.archivo === archivo ? m.lugar.linea : null,
    };
    const fallo = falloReciente ?? propio;
    editor.marcar(fallo?.linea);
    const enLinea = fallo?.linea && !fallo.message.includes("línea") ? `Línea ${fallo.linea}: ` : "";
    rellenar($("fallo-codigo"),
      fallo && el("p", null, enLinea + fallo.message),
      fallo?.conflicto && el("button", { class: "boton", type: "button", onclick: () => guardar({ forzar: true }) },
        "Guardar lo mío de todos modos"));
  }

  async function guardar({ forzar = false } = {}) {
    const { id, archivo } = abierto;
    const clave = claveDe(id, archivo);
    const borrador = borradores.get(clave);
    if (!borrador || guardando) return;
    guardando = true;
    try {
      const { texto, base } = borrador;
      const datos = await pedir("/api/codigo", { id, archivo, texto, ...(!forzar && { previo: base }) });
      const ahora = borradores.get(clave);
      if (ahora?.texto === texto) borradores.delete(clave);
      else if (ahora) ahora.base = texto; // se ha seguido escribiendo mientras se guardaba
      falloReciente = null;
      abierto.archivos[archivo] = texto;
      recibir(datos);
      avisar(porId.get(id).error ? "Guardado, pero el módulo tiene un error" : "Código guardado");
    } catch (error) {
      if (claveDe(abierto.id, abierto.archivo) !== clave) return fallar(error);
      falloReciente = error;
      pintarControles();
      if (error.linea) editor.irA(error.linea);
    } finally {
      guardando = false;
    }
  }

  $("guardar").addEventListener("click", () => guardar());
  $("descartar").addEventListener("click", () => {
    borradores.delete(claveDe(abierto.id, abierto.archivo));
    falloReciente = null;
    abrirCodigo(abierto.id); // del disco, por si ha cambiado
  });
  $("archivo").addEventListener("change", (evento) => {
    abierto.archivo = evento.target.value;
    falloReciente = null;
    pintarCodigo();
  });

  /* Pestañas */

  function elegirPestana(nueva) {
    pestana = nueva;
    for (const nombre of ["detalle", "codigo"]) {
      $(`pestana-${nombre}`).ariaSelected = String(nombre === nueva);
      $(nombre).hidden = nombre !== nueva;
    }
    panel.dataset.pestana = nueva;
    if (nueva === "codigo" && actual) abrirCodigo(actual);
    alCambiarAncho();
  }
  $("pestana-detalle").addEventListener("click", () => elegirPestana("detalle"));
  $("pestana-codigo").addEventListener("click", () => elegirPestana("codigo"));

  return {
    /** Con `refrescar`, los datos del módulo pueden haber cambiado aunque sea el mismo. */
    mostrar(id, { refrescar = false } = {}) {
      const otro = id !== actual;
      actual = id;
      panel.inert = !id;
      if (!id || (!otro && !refrescar)) return;
      if (otro) {
        falloReciente = null;
        $("detalle").scrollTop = 0;
        $("pestana-codigo").toggleAttribute("data-sin-guardar",
          [...borradores.keys()].some((clave) => clave.startsWith(`${id}/`)));
      }
      pintarCabecera(porId.get(id));
      pintarDetalle(porId.get(id));
      if (pestana === "codigo") abrirCodigo(id);
    },
    /** Fija el ancho del panel y devuelve cuánto mapa tapa. */
    ajustarAncho(escena) {
      const deseado = pestana === "codigo" ? Math.min(escena * 0.66, ANCHO_CODIGO) : ANCHO_DETALLE;
      const ancho = escena < 900 && pestana === "codigo" ? escena : Math.min(deseado, escena);
      panel.style.width = `${ancho}px`;
      // Si lo tapa casi todo, el mapa se encuadra como si el panel no estuviera.
      return actual && ancho < escena * 0.75 ? ancho : 0;
    },
    enfocarTitulo: () => panel.querySelector("h1")?.focus({ preventScroll: true }),
    /** Pasa al código del módulo seleccionado; con `fallo` { message, archivo, linea }, lo señala. */
    editar(fallo = null) {
      llegada = { fallo };
      elegirPestana("codigo");
    },
    /** Sin `id`, en cualquier módulo; con él, en ese y los que contiene. */
    hayBorradores: (id) => (id ? propiosDe(id).length : borradores.size) > 0,
    olvidar: (id) => propiosDe(id).forEach((clave) => borradores.delete(clave)),
  };
}
