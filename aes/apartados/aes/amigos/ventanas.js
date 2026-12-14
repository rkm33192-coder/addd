// Las ventanas emergentes de Amigos. Cada una devuelve una promesa con lo que se haya
// decidido, o con undefined si se cierra sin más.

import { aCarpeta } from "/creacion.js";
import { el, icono, rellenar } from "/dom.js";
import { PROGRAMA, hijosDe, modulos, punto, rutaVisible, tonoDe } from "/estado.js";
import { crearAvatar, dibujarModulos } from "./constelacion.js";
import { TIPOS, enumerar, resumir } from "./textos.js";
import { crearVisor } from "./visor.js";

function abrirVentana(raiz, clase, crear) {
  return new Promise((resolver) => {
    const ventana = el("dialog", { class: clase });
    let decidido;
    const cerrar = (valor) => {
      decidido = valor;
      ventana.close();
    };
    ventana.append(crear(cerrar));
    ventana.addEventListener("pointerdown", (evento) => {
      if (evento.target === ventana) ventana.close(); // un clic fuera
    });
    ventana.addEventListener("close", () => {
      ventana.remove();
      resolver(decidido);
    });
    raiz.append(ventana);
    ventana.showModal();
  });
}

/** Un formulario que se cierra con lo que devuelva `hacer`, o dice por qué no ha podido. */
function crearFormulario(cerrar, { titulo, contenido, nota, boton, peligro = false, hacer }) {
  const error = el("p", { class: "error-campo", role: "alert" });
  const enviar = el("button", { class: `boton ${peligro ? "peligro lleno" : "principal"}`, type: "submit" }, boton);
  return el("form", {
    novalidate: true,
    autocomplete: "off",
    async onsubmit(evento) {
      evento.preventDefault();
      if (enviar.disabled) return;
      enviar.disabled = true;
      error.textContent = "";
      try {
        cerrar((await hacer()) ?? true);
      } catch (fallo) {
        error.textContent = fallo.message;
      } finally {
        enviar.disabled = false;
      }
    },
  },
  el("h2", null, titulo), contenido, error,
  el("div", { class: "botones" }, nota,
    el("button", { class: "boton", type: "button", onclick: () => cerrar() }, "Cancelar"), enviar));
}

export const pedirNombre = (raiz, { titulo, valor = "", boton, hacer }) =>
  abrirVentana(raiz, "pequena", (cerrar) => {
    const campo = el("input", { type: "text", maxlength: 60, value: valor, spellcheck: "false" });
    return crearFormulario(cerrar, {
      titulo,
      boton,
      contenido: el("label", { class: "campo" }, el("span", null, "Nombre"), campo),
      async hacer() {
        if (!campo.value.trim()) throw new Error("Escribe un nombre.");
        return hacer(campo.value);
      },
    });
  });

export const confirmar = (raiz, { titulo, texto, boton, hacer }) =>
  abrirVentana(raiz, "pequena", (cerrar) =>
    crearFormulario(cerrar, { titulo, boton, hacer, peligro: true, contenido: el("p", { class: "suave" }, texto) }));

/** Elige a alguien de una lista; `otro` añade al final una opción que no es ninguno de ellos. */
export const elegirAmigo = (raiz, { titulo, texto, amigos, otro }) =>
  abrirVentana(raiz, "pequena", (cerrar) => el("div", { class: "cuerpo" },
    el("h2", null, titulo),
    texto && el("p", { class: "suave" }, texto),
    el("ul", { class: "lista" },
      amigos.map(({ clave, nombre }) => el("li", null,
        el("button", { class: "fila", type: "button", onclick: () => cerrar(clave) }, crearAvatar(nombre, clave), el("b", null, nombre)))),
      otro && el("li", null,
        el("button", { class: "fila anadir", type: "button", onclick: () => cerrar("nuevo") }, icono("mas"), el("span", null, otro)))),
    el("div", { class: "botones" },
      el("button", { class: "boton", type: "button", onclick: () => cerrar() }, "Cancelar"))));

/* Elegir módulos */

/** Árbol de tus módulos. Con `varios`, al marcar uno van también todos los que contiene. */
function crearArbol({ varios, alCambiar }) {
  const rama = (m) => {
    const casilla = m.id !== PROGRAMA && el("input", {
      type: varios ? "checkbox" : "radio", name: "modulo", value: m.id,
      onchange(evento) {
        if (varios) {
          for (const otra of evento.target.closest("li").querySelectorAll(":scope > ul input")) {
            otra.checked = otra.disabled = evento.target.checked;
          }
        }
        alCambiar();
      },
    });
    const hijos = hijosDe(m.id);
    return el("li", null,
      el(casilla ? "label" : "p", { "data-tono": tonoDe(m.id) }, casilla, punto(m), el("span", null, m.nombre)),
      hijos.length > 0 && el("ul", null, hijos.map(rama)));
  };
  return el("ul", { class: "eleccion" }, hijosDe(null).map(rama));
}

/** Elige un módulo para guardarlo como plantilla. */
export const elegirModulo = (raiz, { titulo, texto, boton, hacer }) =>
  abrirVentana(raiz, "mediana", (cerrar) => {
    const arbol = crearArbol({ varios: false, alCambiar() {} });
    return crearFormulario(cerrar, {
      titulo,
      boton,
      contenido: [el("p", { class: "suave" }, texto), arbol],
      async hacer() {
        const elegido = arbol.querySelector(":checked");
        if (!elegido) throw new Error("Elige un módulo.");
        return hacer(elegido.value);
      },
    });
  });

/** Elige qué adjuntar y enseña, antes de nada, todo lo que llevaría el archivo. */
export const elegirAdjunto = (raiz, aes, { plantillas, tipo = "proyecto", para }) =>
  abrirVentana(raiz, "grande", (cerrar) => {
    let preparado = null; // lo último que se ha preparado, que es lo que se está viendo
    let turno = 0;
    const origen = el("div", { class: "origen" });
    const previa = el("div", { class: "previa" });
    const nota = el("p", { class: "suave", "aria-live": "polite" });

    function pintarOrigen() {
      const varios = tipo !== "plantilla";
      rellenar(origen,
        !varios && plantillas.length > 0 && el("h3", null, "Tus plantillas"),
        !varios && plantillas.length > 0 && el("ul", { class: "eleccion" }, plantillas.map(({ clave, nombre }) => el("li", null,
          el("label", null,
            el("input", { type: "radio", name: "modulo", value: clave, "data-plantilla": true, onchange: preparar }),
            el("span", null, nombre))))),
        !varios && plantillas.length > 0 && el("h3", null, "Tus módulos"),
        crearArbol({ varios, alCambiar: preparar }));
      preparar();
    }

    async function preparar() {
      const este = ++turno;
      const marcados = [...origen.querySelectorAll("input:checked:enabled")];
      preparado = null;
      nota.textContent = "";
      if (!marcados.length) {
        return rellenar(previa, el("div", { class: "cielo" },
          el("p", { class: "suave vacio" }, "Marca lo que quieras mandar y aquí verás todo lo que llevará el archivo.")));
      }
      const adjunto = marcados[0].hasAttribute("data-plantilla")
        ? { plantilla: marcados[0].value }
        : { tipo, ids: marcados.map((casilla) => casilla.value) };
      try {
        const datos = await aes.llamar("preparar", { adjunto });
        if (este !== turno) return; // se ha marcado otra cosa mientras tanto
        preparado = { adjunto, tipo, resumen: datos.resumen };
        nota.textContent = resumir(datos.resumen);
        rellenar(previa,
          datos.fuera.length > 0 && el("p", { class: "avisos" },
            `Necesita otros módulos que no van en el archivo: ${enumerar(datos.fuera)}. Márcalos también si tu amigo no los tiene.`),
          crearVisor(datos));
      } catch (error) {
        if (este === turno) rellenar(previa, el("p", { class: "error-campo vacio" }, error.message));
      }
    }

    const formulario = crearFormulario(cerrar, {
      titulo: `Adjuntar para ${para}`,
      boton: "Adjuntar",
      nota,
      contenido: [
        el("div", { class: "tipos", role: "radiogroup", "aria-label": "Qué adjuntar" },
          Object.entries(TIPOS).map(([clave, { nombre, explicacion }]) => el("label", null,
            el("input", {
              type: "radio", name: "tipo", value: clave, checked: clave === tipo,
              onchange() {
                tipo = clave;
                pintarOrigen();
              },
            }),
            icono(clave), el("b", null, nombre), el("small", null, explicacion)))),
        el("div", { class: "dos" }, origen, previa),
      ],
      async hacer() {
        if (!preparado) throw new Error("Elige qué quieres adjuntar.");
        return preparado;
      },
    });
    pintarOrigen();
    return formulario;
  });

/* Añadir módulos */

/** Dónde irá cada módulo: dentro de cuál y en qué carpeta. Sin `nombres`, es uno que aún no lo tiene. */
function crearDestinos(propuestos, nombres) {
  const filas = propuestos.map(({ padre, carpeta }, i) => {
    const dentro = el("select", { "aria-label": `Dentro de qué va ${nombres?.[i] ?? "el módulo"}` },
      el("option", { value: "" }, "AES: será un apartado nuevo"),
      modulos.map((m) => el("option", { value: m.id }, rutaVisible(m.id))));
    dentro.value = padre;
    const nombre = el("input", {
      type: "text", class: "mono", value: carpeta, spellcheck: "false", "aria-label": `Carpeta de ${nombres?.[i] ?? "el módulo"}`,
    });
    return { dentro, nombre };
  });
  return {
    nodo: el("div", { class: "destinos", "data-con-nombres": Boolean(nombres) },
      nombres && el("p", null, "Módulo"), el("p", null, "Dentro de"), el("p", null, "Carpeta"),
      filas.flatMap(({ dentro, nombre }, i) => [nombres && el("b", null, nombres[i]), dentro, nombre])),
    leer: () => filas.map(({ dentro, nombre }) => ({ padre: dentro.value, carpeta: nombre.value.trim() })),
  };
}

const avisosDe = ({ faltan, ilegibles, enganosos }) => [
  enganosos.length > 0 && `Hay caracteres invisibles que cambian el orden en que se lee el código, en ${enumerar(enganosos)}. En el visor aparecen como ⟨U+…⟩.`,
  ilegibles.length > 0 && `Hay archivos que no son texto y no se pueden revisar: ${enumerar(ilegibles)}.`,
  faltan.length > 0 && `Necesita módulos que no tienes: ${enumerar(faltan)}. Sin ellos no funcionará.`,
].filter(Boolean);

/** Enseña lo que trae un envío y deja añadirlo. Hasta entonces no se ejecuta nada. */
export const revisar = (raiz, { datos, de, anadir, guardar }) =>
  abrirVentana(raiz, "grande", (cerrar) => {
    const esPlantilla = datos.tipo === "plantilla";
    const destinos = !esPlantilla && crearDestinos(datos.destinos, datos.resumen.nombres);
    const avisos = avisosDe(datos);
    return crearFormulario(cerrar, {
      titulo: `${TIPOS[datos.tipo].nombre} de ${de}`,
      boton: esPlantilla ? "Guardar plantilla" : "Añadir a mi AES",
      nota: el("p", { class: "suave" }, resumir(datos.resumen)),
      contenido: [
        avisos.length > 0 && el("ul", { class: "avisos" }, avisos.map((texto) => el("li", null, texto))),
        crearVisor(datos, { enCodigo: true }),
        destinos && destinos.nodo,
        el("p", { class: "suave" }, {
          proyecto: "Al añadirlo, este código se ejecutará en tu ordenador con tus permisos. AES no puede comprobar quién ha creado el archivo: revísalo y añádelo solo si te fías.",
          plantilla: "Guardarla no ejecuta nada. Su código solo se ejecutará si creas un módulo con ella.",
          estructura: "No trae código. Se crearán módulos vacíos con estos nombres, para que los rellenes tú.",
        }[datos.tipo]),
      ],
      hacer: () => (esPlantilla ? guardar() : anadir(destinos.leer())),
    });
  });

/** Enseña lo que mandaste en un envío. */
export const mirar = (raiz, { datos, para }) =>
  abrirVentana(raiz, "grande", (cerrar) => el("div", { class: "cuerpo" },
    el("h2", null, `${TIPOS[datos.tipo].nombre} para ${para}`),
    crearVisor(datos),
    el("div", { class: "botones" },
      el("p", { class: "suave" }, resumir(datos.resumen)),
      el("button", { class: "boton principal", type: "button", onclick: () => cerrar() }, "Cerrar"))));

/** Crea un módulo a partir de una plantilla. */
export const usarPlantilla = (raiz, { nombre, destino, resumen, hacer }) =>
  abrirVentana(raiz, "mediana", (cerrar) => {
    const campo = el("input", { type: "text", maxlength: 60, value: nombre });
    const destinos = crearDestinos([destino]);
    const [carpeta] = destinos.nodo.querySelectorAll("input");
    let manual = false;
    campo.addEventListener("input", () => {
      if (!manual) carpeta.value = aCarpeta(campo.value);
    });
    carpeta.addEventListener("input", () => { manual = carpeta.value !== ""; });
    return crearFormulario(cerrar, {
      titulo: "Nuevo módulo con esta plantilla",
      boton: "Crear módulo",
      contenido: [
        el("div", { class: "cielo" }, dibujarModulos(resumen.arbol, { tipo: "plantilla", nombres: true })),
        el("label", { class: "campo" }, el("span", null, "Nombre"), campo),
        destinos.nodo,
        el("p", { class: "suave" }, "Al crearlo, el código de la plantilla empezará a ejecutarse en tu ordenador."),
      ],
      async hacer() {
        if (!campo.value.trim()) throw new Error("Escribe un nombre.");
        return hacer(campo.value, destinos.leer()[0]);
      },
    });
  });
