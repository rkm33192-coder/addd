// El programa AES: una interfaz propia cuyas funciones son los submódulos de `aes`.
//
// Cada función trae descritos sus campos (salen de la firma de su `ejecutar`) y
// devuelve un resultado que ya dice cómo mostrarse: texto, número, lista o tabla.
// Un submódulo sin `ejecutar` es un grupo: su página lista las funciones que contiene.
//
// Los demás módulos se abren aquí mismo si tienen interfaz. La de un proyecto importado
// está en proyecto.js.
//
// Si un módulo tiene un `interfaz.js`, su página es suya entera. Ese archivo exporta
// por defecto `montar(contenedor, aes)`, y puede devolver { actualizar, desmontar }:
//   aes.llamar(accion, datos)  llama a un método marcado con @accion en su módulo
//   aes.releer()               recarga el entorno, si ha cambiado algún módulo
//   aes.avisar(texto)          muestra un aviso breve
//   aes.cabecera               hueco junto al título, para los botones de la página
// También puede importar lo que usa esta página, como "/dom.js" o "/estado.js".

import { el, icono, rellenar } from "./dom.js";
import {
  PROGRAMA, ancestrosDe, cabezaDe, enlaceDe, enlacePrograma, esUsable, hijosDe, pedir, porId, proyectoDe, punto, tonoDe,
} from "./estado.js";
import { montarProyecto } from "./proyecto.js";

const $ = (id) => document.getElementById(id);
const MAX_BOTONES = 4; // con más opciones, una lista desplegable
const ABRIR = 620;
const CERRAR = 380;

const movimientoReducido = matchMedia("(prefers-reduced-motion: reduce)");
const entre = (valor, minimo, maximo) => Math.min(Math.max(valor, minimo), maximo);

/** A dónde se vuelve al cerrar una página: dentro de AES, a su grupo; desde otro módulo, a su nodo. */
export function salidaDe(id) {
  if (id === PROGRAMA) return "#/";
  return cabezaDe(id) === PROGRAMA ? enlacePrograma(porId.get(id).padre) : enlaceDe(id);
}

/** Lo que identifica a la interfaz montada: si cambia, hay que montarla otra vez. */
const interfazDe = (m) => m.interfaz?.js ?? (m.proyecto?.principal && `${m.proyecto.tipo} ${m.proyecto.principal}`);

export function crearPrograma({ avisar, crearEn, importarEn, borrar, editarCodigo, releer }) {
  const seccion = $("programa");
  let actual = null; // id de la página abierta; null con el programa cerrado
  const trabajos = new Map(); // por función: lo escrito en sus campos y su último resultado

  function trabajoDe(m) {
    const previo = trabajos.get(m.id) ?? { valores: {}, resultado: null, error: null, enMarcha: false };
    // Al editar la función pueden cambiar sus campos: se conserva lo escrito en los que siguen.
    const valores = m.campos.map(({ nombre, tipo, opciones, inicial }) => {
      const escrito = previo.valores[nombre];
      const sirve = escrito !== undefined && previo.tipos?.[nombre] === tipo
        && (tipo !== "opciones" || opciones.includes(escrito));
      return [nombre, sirve ? escrito : inicial];
    });
    previo.valores = Object.fromEntries(valores);
    previo.tipos = Object.fromEntries(m.campos.map(({ nombre, tipo }) => [nombre, tipo]));
    trabajos.set(m.id, previo);
    return previo;
  }

  /* Lista de funciones */

  const visibles = (id) => hijosDe(id).filter((m) => m.estado !== "deshabilitado");

  /** La cabecera y la lista son del programa AES o del apartado del que cuelgue el módulo abierto. */
  function pintarLista() {
    const cabeza = cabezaDe(actual);
    const enAes = cabeza === PROGRAMA;
    const { nombre } = porId.get(cabeza);
    seccion.ariaLabel = enAes ? "Programa AES" : nombre;
    $("marca-programa").href = enlacePrograma(cabeza);
    $("marca-programa").dataset.tono = tonoDe(cabeza);
    $("marca-programa").querySelector("span").textContent = enAes ? "AES" : nombre;
    $("nueva-funcion").hidden = $("importar-funcion").hidden = !enAes;
    $("ver-modulos").href = enAes ? "#/aes/" : enlaceDe(actual);
    $("cerrar-programa").href = enAes ? "#/" : enlaceDe(actual);

    const rama = (m) => {
      const hijos = visibles(m.id);
      // Una jerarquía propia se queda comprimida hasta que se entra en ella.
      const abierta = !m.jerarquia || `${actual}.`.startsWith(`${m.id}.`);
      return el("li", null,
        el("div", { class: "rama", "data-tono": tonoDe(m.id) },
          el("a", { href: enlacePrograma(m.id), "aria-current": m.id === actual && "page" },
            punto(m), el("span", null, m.nombre), hijos.length > 0 && !abierta && icono("entrar"))),
        hijos.length > 0 && abierta && el("ul", null, hijos.map(rama)));
    };
    rellenar($("funciones"), visibles(cabeza).map(rama));
    $("funciones").querySelector("[aria-current]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  /* Páginas */

  function pintarPagina() {
    const m = porId.get(actual);
    const taller = $("taller");
    taller.dataset.tono = tonoDe(actual);
    if (m.error) rellenar(taller, paginaRota(m));
    else if (interfazDe(m)) rellenar(taller, paginaPropia(m));
    else if (m.campos) rellenar(taller, ...paginaDeFuncion(m));
    else rellenar(taller, paginaDeGrupo(m));
  }

  function titular(m) {
    const grupos = ancestrosDe(m.id).filter((id) => id !== PROGRAMA);
    return [
      grupos.length > 0 && el("div", { class: "migas" },
        grupos.flatMap((id) => [el("a", { href: enlacePrograma(id) }, porId.get(id).nombre), el("span", null, "/")])),
      el("h1", { tabindex: "-1" }, m.nombre),
      m.descripcion && m.descripcion !== "Sin definir" && el("p", { class: "descripcion" }, m.descripcion),
    ];
  }

  const acciones = (m) => el("div", { class: "acciones" },
    el("button", { class: "boton", type: "button", onclick: () => editarCodigo(m.id) }, icono("codigo"), "Editar código"),
    m.id !== PROGRAMA && el("button", { class: "boton peligro", type: "button", onclick: () => borrar(m.id) },
      icono("borrar"), "Borrar"));

  const paginaRota = (m) => el("div", { class: "pagina" },
    titular(m),
    el("div", { class: "fallo" },
      el("p", null, `No se puede usar hasta corregir su código. ${m.error.split("\n").at(-1)}`)),
    acciones(m));

  function paginaDeGrupo(m) {
    const hijos = visibles(m.id);
    return el("div", { class: "pagina" },
      titular(m),
      hijos.length > 0 && el("ul", { class: "lanzador" }, hijos.map((hijo) =>
        el("li", { "data-tono": tonoDe(hijo.id) },
          el("a", { href: enlacePrograma(hijo.id) },
            punto(hijo), el("b", null, hijo.nombre), icono("entrar"),
            el("small", null, resumir(hijo)))))),
      !hijos.length && el("p", { class: "descripcion" }, explicarVacio(m)),
      m.pieza && proyectoDe(m.id) && el("a", { class: "boton principal", href: enlacePrograma(proyectoDe(m.id)) },
        icono("ejecutar"), `Abrir ${porId.get(proyectoDe(m.id)).nombre}`),
      !hijos.length && cabezaDe(m.id) === PROGRAMA && !m.pieza && el("button", { class: "boton principal", type: "button", onclick: () => crearEn(m.id) },
        icono("mas"), "Nueva función"),
      m.id !== PROGRAMA && acciones(m));
  }

  function explicarVacio(m) {
    if (m.id === PROGRAMA) return "Todavía no hay ninguna función. Crea la primera y aparecerá aquí.";
    if (m.pieza) return "Es una parte de su proyecto y se usa desde él.";
    if (cabezaDe(m.id) !== PROGRAMA) return "Todavía no tiene interfaz. Puedes dársela desde su detalle, en el mapa.";
    return "Aquí dentro no hay funciones. Crea una, o añade un método «ejecutar» a su código para que él mismo lo sea.";
  }

  function resumir(m) {
    const dentro = visibles(m.id).length;
    if (!esUsable(m) && dentro) return `${dentro} ${dentro === 1 ? "función" : "funciones"}`;
    return m.descripcion;
  }

  /* Página con interfaz propia */

  let montada = null; // { id, js, control } de la que está en pantalla

  function desmontar() {
    montada?.control?.desmontar?.();
    montada = null;
  }

  function paginaPropia(m) {
    const contenedor = el("div", { class: "interfaz" });
    const cabecera = el("div", { class: "hueco" });
    const pagina = el("div", { class: "pagina-propia" },
      el("header", null,
        el("h1", { tabindex: "-1" }, m.nombre),
        cabecera,
        el("button", { class: "boton-icono", type: "button", "aria-label": "Editar código", title: "Editar código",
          onclick: () => editarCodigo(m.id) }, icono("codigo")),
        el("button", { class: "boton-icono", type: "button", "aria-label": `Borrar ${m.nombre}`, title: "Borrar",
          onclick: () => borrar(m.id) }, icono("borrar"))));
    const esta = montada = { id: m.id, interfaz: interfazDe(m), control: null };
    const aes = {
      llamar: async (accion, datos = {}) => (await pedir("/api/accion", { id: m.id, accion, datos })).resultado,
      releer,
      avisar,
      cabecera,
      ...(!m.interfaz && { editarCodigo }),
    };
    (async () => {
      try {
        if (!m.interfaz) {
          pagina.append(contenedor);
          esta.control = montarProyecto(contenedor, aes, m);
          return;
        }
        const [{ default: montar }] = await Promise.all([import(m.interfaz.js), m.interfaz.css && cargarEstilo(pagina, m.interfaz.css)]);
        if (montada !== esta) return; // se ha salido de la página mientras cargaba
        pagina.append(contenedor);
        esta.control = await montar(contenedor, aes);
      } catch (error) {
        if (montada !== esta) return;
        const fallo = { message: error.message, archivo: "interfaz.js" };
        contenedor.remove();
        pagina.append(el("div", { class: "fallo" },
          el("p", null, `Su interfaz ha fallado. ${error.message}`),
          el("button", { class: "boton", type: "button", onclick: () => editarCodigo(m.id, fallo) }, icono("codigo"), "Ver el código")));
      }
    })();
    return pagina;
  }

  const cargarEstilo = (pagina, href) => new Promise((seguir) => {
    pagina.prepend(el("link", { rel: "stylesheet", href, onload: seguir, onerror: seguir }));
  });

  /* Página de una función: a la izquierda lo que entra, a la derecha lo que sale */

  function paginaDeFuncion(m) {
    const trabajo = trabajoDe(m);
    const formulario = el("form", { class: "entrada", novalidate: true, autocomplete: "off" },
      titular(m),
      m.campos.map((campo) => dibujarCampo(campo, trabajo)),
      el("p", { class: "error-campo", role: "alert", "data-error": "" }),
      el("div", { class: "marcha" },
        el("button", { class: "boton principal ejecutar", type: "submit" }, icono("ejecutar"), el("span")),
        // Solo lo que corre en su propio proceso se puede parar.
        m.pieza && el("button", { class: "boton parar", type: "button", hidden: true,
          onclick: () => pedir("/api/proceso/detener", { id: m.id }).catch((error) => avisar(error.message)) }, icono("detener"), "Detener")),
      acciones(m));
    formulario.addEventListener("submit", (evento) => {
      evento.preventDefault();
      ejecutar(m.id);
    });
    formulario.addEventListener("keydown", (evento) => {
      // En los campos de texto, Intro ejecuta y Mayús+Intro salta de línea.
      if (evento.key !== "Enter" || evento.shiftKey || evento.isComposing || evento.target.tagName !== "TEXTAREA") return;
      evento.preventDefault();
      formulario.requestSubmit();
    });
    return [formulario, el("section", { class: "salida", id: "salida", "aria-live": "polite", "aria-label": "Resultado" })];
  }

  function dibujarCampo({ nombre, etiqueta, tipo, opciones, inicial }, trabajo) {
    const id = `campo-${nombre}`;
    const valor = trabajo.valores[nombre];
    const escribir = (texto) => {
      trabajo.valores[nombre] = texto;
      if (trabajo.error?.campo === nombre) {
        trabajo.error = null;
        pintarErrores(trabajo);
      }
    };
    const alEscribir = (evento) => escribir(evento.target.value);
    const error = el("p", { class: "error-campo", id: `error-${nombre}`, role: "alert", "data-error": nombre });
    const comunes = { id, "data-campo": nombre, "aria-describedby": `error-${nombre}` };

    if (tipo === "interruptor") {
      return el("div", { class: "campo" },
        el("label", { class: "interruptor" },
          el("input", {
            ...comunes, type: "checkbox", role: "switch", checked: valor === "si",
            onchange: (evento) => escribir(evento.target.checked ? "si" : "no"),
          }),
          etiqueta),
        error);
    }
    if (tipo === "opciones" && opciones.length <= MAX_BOTONES && inicial !== "") {
      return el("fieldset", { class: "campo" },
        el("legend", null, etiqueta),
        el("div", { class: "opciones" }, opciones.map((opcion, i) =>
          el("label", null,
            el("input", {
              ...comunes, id: `${id}-${i}`, type: "radio", name: id, value: opcion, checked: opcion === valor,
              onchange: alEscribir,
            }),
            el("span", null, opcion)))),
        error);
    }

    let control;
    if (tipo === "opciones") {
      control = el("select", { ...comunes, onchange: alEscribir },
        inicial === "" && el("option", { value: "" }, "Elige"),
        opciones.map((opcion) => el("option", { value: opcion }, opcion)));
    } else if (tipo === "texto" || tipo === "libre") {
      control = el("textarea", { ...comunes, rows: 1, spellcheck: "false", oninput: alEscribir,
        placeholder: tipo === "libre" && "Número, texto o lista" });
    } else {
      control = el("input", {
        ...comunes, oninput: alEscribir,
        type: tipo === "fecha" ? "date" : "text",
        inputmode: { entero: "numeric", numero: "decimal" }[tipo],
      });
    }
    control.value = valor;
    return el("div", { class: "campo" }, el("label", { for: id }, etiqueta), control, error);
  }

  function pintarErrores({ error }) {
    for (const hueco of $("taller").querySelectorAll("[data-error]")) {
      hueco.textContent = error && (error.campo ?? "") === hueco.dataset.error ? error.message : "";
    }
    for (const control of $("taller").querySelectorAll("[data-campo]")) {
      control.ariaInvalid = String(error?.campo === control.dataset.campo);
    }
  }

  async function ejecutar(id) {
    const trabajo = trabajos.get(id);
    if (trabajo.enMarcha) return;
    trabajo.enMarcha = true;
    trabajo.error = null;
    pintarTrabajo(id);
    try {
      trabajo.resultado = await pedir("/api/ejecutar", { id, argumentos: trabajo.valores });
    } catch (error) {
      trabajo.error = error;
    } finally {
      trabajo.enMarcha = false;
    }
    pintarTrabajo(id);
    if (id === actual && trabajo.error?.campo) {
      $("taller").querySelector(`[data-campo="${trabajo.error.campo}"]`)?.focus();
    }
  }

  /** Lo que cambia al ejecutar; los campos no se tocan, por si se está escribiendo. */
  function pintarTrabajo(id) {
    const trabajo = trabajos.get(id);
    if (id !== actual || !$("salida")) return;
    const boton = $("taller").querySelector(".ejecutar");
    boton.disabled = trabajo.enMarcha;
    const parar = $("taller").querySelector(".parar");
    if (parar) parar.hidden = !trabajo.enMarcha;
    boton.querySelector("span").textContent = trabajo.enMarcha ? "Ejecutando…" : "Ejecutar";
    $("salida").classList.toggle("en-marcha", trabajo.enMarcha);
    pintarErrores(trabajo);
    rellenar($("salida"), ...(trabajo.resultado ? dibujarResultado(id, trabajo.resultado) : [
      el("p", { class: "sin-resultado" }, "El resultado aparecerá aquí."),
    ]));
  }

  /* Resultados */

  function dibujarResultado(id, resultado) {
    const { tipo, salida, segundos } = resultado;
    const copiable = aTexto(resultado);
    return [
      el("header", null,
        el("h2", null, tipo === "fallo" ? "Ha fallado" : "Resultado"),
        segundos !== undefined && el("small", null, enTiempo(segundos)),
        copiable && el("button", { class: "boton-icono", type: "button", "aria-label": "Copiar el resultado", title: "Copiar",
          onclick: () => navigator.clipboard.writeText(copiable).then(
            () => avisar("Resultado copiado"), () => avisar("No se ha podido copiar")) }, icono("copiar"))),
      (DIBUJOS[tipo])(resultado, id),
      resultado.recortado && el("p", { class: "nota" }, "Hay más: solo se muestran los primeros 1000."),
      salida && el("h2", null, "Texto impreso"),
      salida && el("pre", { class: "impreso", tabindex: "0" }, salida),
    ];
  }

  const nota = (texto) => el("p", { class: "nota" }, texto);
  const celda = (dato) => el("td", { class: typeof dato === "number" && "numero" }, String(dato));
  const DIBUJOS = {
    vacio: ({ salida }) => nota(salida ? "La función ha terminado." : "La función ha terminado sin devolver nada."),
    numero: ({ valor }) => el("p", { class: "cifra" }, String(valor)),
    texto: ({ valor }) => (valor ? el("pre", { class: "texto", tabindex: "0" }, valor) : nota("Un texto vacío.")),
    lista: ({ valores }) => (valores.length
      ? el("ol", { class: "valores" }, valores.map((valor) => el("li", null, String(valor))))
      : nota("Una lista vacía.")),
    tabla: ({ columnas, filas }) => (filas.length
      ? el("div", { class: "marco-tabla", tabindex: "0" },
          el("table", null,
            columnas && el("thead", null, el("tr", null, columnas.map((nombre, i) =>
              el("th", { scope: "col", class: filas.every((fila) => typeof fila[i] === "number") && "numero" }, nombre)))),
            el("tbody", null, filas.map((fila) => el("tr", null, fila.map(celda))))))
      : nota("Una tabla sin filas.")),
    fallo: ({ mensaje, traza, lugar }, id) => el("div", { class: "fallo" },
      el("p", null, (lugar ? `Línea ${lugar.linea}: ` : "") + mensaje),
      traza && el("details", null, el("summary", null, "Todos los detalles"), el("pre", { tabindex: "0" }, traza)),
      traza && el("button", { class: "boton", type: "button",
        onclick: () => editarCodigo(lugar?.modulo ?? id, { message: mensaje, ...lugar }) }, icono("codigo"), "Ver el código")),
  };

  const enTiempo = (segundos) => (segundos < 1
    ? `${Math.max(1, Math.round(segundos * 1000))} ms`
    : `${segundos.toLocaleString("es", { maximumFractionDigits: 1 })} s`);

  /** Las tablas se copian separadas por tabuladores, para pegarlas en una hoja de cálculo. */
  function aTexto({ tipo, valor, valores, columnas, filas }) {
    if (tipo === "lista") return valores.join("\n");
    if (tipo === "tabla") return [columnas, ...filas].filter(Boolean).map((fila) => fila.join("\t")).join("\n");
    return valor === undefined ? "" : String(valor);
  }

  /* Abrir y cerrar: el programa crece desde su nodo del mapa y vuelve a él */

  let cierre;
  let ultima = PROGRAMA; // la página desde la que se abre o se cierra
  function animar(abrir) {
    if (movimientoReducido.matches || document.hidden) return 0;
    const suyo = cabezaDe(ultima) === PROGRAMA ? "a.programa" : `.nodo[data-id="${ultima}"]`;
    const nodo = document.querySelector(`#mapa ${suyo} .disco`) ?? $("escena");
    const { left, top, width, height } = nodo.getBoundingClientRect();
    const x = entre(left + width / 2, 0, innerWidth);
    const y = entre(top + height / 2, 0, innerHeight);
    const radio = nodo === $("escena") ? 0 : width / 2;
    const lejos = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const circulos = [radio, lejos].map((r) => ({ clipPath: `circle(${r}px at ${x}px ${y}px)` }));
    const duration = abrir ? ABRIR : CERRAR;
    seccion.getAnimations().forEach((animacion) => animacion.cancel());
    seccion.animate(abrir ? circulos : circulos.reverse(), { duration, easing: "cubic-bezier(.22, 1, .36, 1)" });
    return duration;
  }

  $("nueva-funcion").prepend(icono("mas"));
  $("importar-funcion").prepend(icono("importar"));
  $("cerrar-programa").append(icono("cerrar"));
  $("ver-modulos").prepend(icono("mapa"));
  $("nueva-funcion").addEventListener("click", () => {
    // Desde una función, la nueva nace a su lado; desde un grupo, dentro de él.
    const m = porId.get(actual);
    crearEn(esUsable(m) ? m.padre : m.id);
  });
  $("importar-funcion").addEventListener("click", () => {
    const m = porId.get(actual);
    importarEn(esUsable(m) ? m.padre : m.id);
  });

  return {
    /** Abre el programa en la página `id`, o lo cierra con null. */
    mostrar(id, { refrescar = false, conFoco = false } = {}) {
      const previo = actual;
      if (id === previo && !refrescar) return;
      actual = id;
      ultima = id ?? previo;
      seccion.inert = !id;
      if (!id) {
        if (!previo) return;
        cierre = setTimeout(() => {
          seccion.hidden = true;
          desmontar();
        }, Math.max(0, animar(false) - 30));
        return;
      }
      clearTimeout(cierre);
      const m = porId.get(id);
      if (montada?.id === id && montada.interfaz === interfazDe(m) && !m.error && id === previo) {
        // Su interfaz sigue siendo la misma: se le avisa de que el entorno ha cambiado, sin perder lo que haya en ella.
        pintarLista();
        montada.control?.actualizar?.();
        return;
      }
      desmontar();
      const enfocado = id === previo && document.activeElement?.id;
      seccion.hidden = false;
      pintarLista();
      pintarPagina();
      if (m.campos && !interfazDe(m) && !m.error) pintarTrabajo(id);
      if (!previo && conFoco) {
        animar(true);
        // El segundo clic de un doble clic en el nodo caería sobre lo que acaba de aparecer.
        seccion.style.pointerEvents = "none";
        setTimeout(() => { seccion.style.pointerEvents = ""; }, 400);
      }
      if (id !== previo) $("taller").scrollTop = 0;
      if (enfocado) $(enfocado)?.focus(); // se ha repintado la página en la que se estaba
      else if (conFoco) ($("taller").querySelector("[data-campo]") ?? $("taller").querySelector("h1")).focus({ preventScroll: true });
    },
  };
}
