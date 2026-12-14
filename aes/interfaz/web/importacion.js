// Importar un proyecto: se pega o se suelta, se ve lo que trae y se elige en qué nodo va.
//
// Hasta pulsar «Importar» no se escribe nada en el disco, y nada de lo pegado se ejecuta.

import { aCarpeta } from "./creacion.js";
import { el, icono, rellenar, svg } from "./dom.js";
import { PROGRAMA, enlaceDe, fueraDePiezas, leerDireccion, modulos, pedir, porId, rutaVisible } from "./estado.js";
import { ordenDeInstalar } from "./proyecto.js";

const MAX_BYTES = 40 * 1024 * 1024;
const SOBRAN = new Set(["node_modules", ".git", "__pycache__", "venv", ".venv", ".idea", ".vscode", ".mypy_cache", ".pytest_cache", ".DS_Store"]);
const DE_TEXTO = /\.(py|pyw|html?|css|m?js|jsx|tsx?|json|md|txt|csv|ya?ml|toml|ini|cfg|xml|svg|sql|ui|kv|qss)$/i;
const MAX_DIBUJADAS = 14;
const MAX_CON_NOMBRE = 6;
const enumerar = new Intl.ListFormat("es", { type: "conjunction" });

/* Leer lo que se suelta o se pega */

/** Los archivos de un portapapeles o de un arrastre, con las carpetas abiertas. Hay que llamarla durante el evento. */
export function archivosDe(origen) {
  const entradas = [...origen.items].filter((i) => i.kind === "file").map((i) => i.webkitGetAsEntry?.() ?? i.getAsFile());
  if (!entradas.length) return null;
  return (async () => {
    const encontrados = [];
    const abrir = async (entrada, carpeta) => {
      if (!entrada || SOBRAN.has(entrada.name)) return;
      if (entrada instanceof File) return encontrados.push({ ruta: carpeta + entrada.name, archivo: entrada });
      if (entrada.isFile) {
        const archivo = await new Promise((bien, mal) => entrada.file(bien, mal));
        return encontrados.push({ ruta: carpeta + entrada.name, archivo });
      }
      const lector = entrada.createReader();
      for (let tanda; (tanda = await new Promise((bien, mal) => lector.readEntries(bien, mal))).length;) {
        for (const hija of tanda) await abrir(hija, `${carpeta}${entrada.name}/`);
      }
    };
    for (const entrada of entradas) await abrir(entrada, "");
    return encontrados;
  })();
}

async function leerArchivos(lista) {
  // Un entorno virtual lleva miles de archivos que no son del proyecto, se llame como se llame su carpeta.
  const virtuales = lista.filter(({ ruta }) => /(^|\/)pyvenv\.cfg$/.test(ruta)).map(({ ruta }) => ruta.replace(/pyvenv\.cfg$/, ""));
  const utiles = lista.filter(({ ruta }) =>
    !ruta.split("/").some((parte) => SOBRAN.has(parte)) && !ruta.endsWith(".pyc") && !virtuales.some((v) => v && ruta.startsWith(v)));
  if (utiles.length && utiles.every(({ ruta }) => /\.(zip|rar|7z)$/i.test(ruta))) {
    throw new Error("Está comprimido: extráelo y trae la carpeta.");
  }
  if (utiles.reduce((suma, { archivo }) => suma + archivo.size, 0) > MAX_BYTES) throw new Error("Ocupa demasiado: el límite son 40 MB.");
  const archivos = {};
  for (const { ruta, archivo } of utiles) archivos[ruta] = await leerUno(archivo);
  return archivos;
}

async function leerUno(archivo) {
  const bytes = await archivo.arrayBuffer();
  const descifrar = (codificacion) => new TextDecoder(codificacion, { fatal: true }).decode(bytes);
  try {
    const texto = descifrar("utf-8");
    if (!texto.includes("\0")) return texto;
  } catch {
    if (DE_TEXTO.test(archivo.name)) return descifrar("windows-1252");
  }
  return new Promise((bien, mal) => {
    const lector = new FileReader();
    lector.onload = () => bien({ base64: lector.result.slice(lector.result.indexOf(",") + 1) });
    lector.onerror = () => mal(new Error(`No se ha podido leer ${archivo.name}.`));
    lector.readAsDataURL(archivo);
  });
}

/* La ventana */

/** Los nodos que pueden recibir un proyecto: los que aún no llevan uno ni tienen interfaz propia. */
const puedeRecibir = (m) => m.id !== PROGRAMA && !m.proyecto && !m.interfaz && !m.pieza;

export function crearImportacion(ventana, { recibir, avisar }) {
  let destino; // { enNuevo, nodo, padre, nombre, nombreManual }
  let archivos = null;
  let analisis = null;
  let repartido = false;
  let carpetaDeOrigen = "";
  let turno = 0;

  const error = el("p", { class: "error-campo", role: "alert" });
  const cuerpo = el("div", { class: "cuerpo" });
  ventana.append(cuerpo);

  async function analizar(datos) {
    const este = ++turno;
    error.textContent = "";
    ventana.ariaBusy = "true";
    try {
      const respuesta = await pedir("/api/analizar", { datos });
      if (este !== turno) return;
      const primeraVez = !archivos;
      ({ archivos, analisis } = respuesta);
      if (primeraVez) repartido = false;
      if (!destino.nombreManual) destino.nombre = proponerNombre();
      pintarRevision();
    } catch (fallo) {
      if (este === turno) error.textContent = fallo.message;
    } finally {
      if (este === turno) ventana.ariaBusy = "false";
    }
  }

  async function traer(promesa) {
    try {
      const lista = await promesa;
      const primeras = new Set(lista.map(({ ruta }) => ruta.split("/")[0]));
      carpetaDeOrigen = primeras.size === 1 && lista[0].ruta.includes("/") ? [...primeras][0] : "";
      await analizar({ archivos: await leerArchivos(lista) });
    } catch (fallo) {
      error.textContent = fallo.message;
    }
  }

  function proponerNombre() {
    const tronco = analisis.principal.split("/").at(-1).replace(/\.\w+$/, "");
    const titulo = Object.values(archivos).map((c) => typeof c === "string" && c.match(/<title>([^<]{1,60})<\/title>/i)?.[1].trim()).find(Boolean);
    const generico = /^(main|__main__|app|index|run|script)?$/i.test(tronco);
    const nombre = carpetaDeOrigen || (analisis.tipo === "web" && titulo) || (generico ? "Proyecto" : tronco);
    const limpio = nombre.replaceAll("_", " ").trim();
    return limpio.charAt(0).toUpperCase() + limpio.slice(1);
  }

  /* Primer paso: traerlo */

  function pintarEntrada(texto = "") {
    archivos = analisis = null;
    carpetaDeOrigen = "";
    const seguir = el("button", { class: "boton principal", type: "button", disabled: !texto, onclick: () => analizar({ texto: area.value }) }, "Continuar");
    const area = el("textarea", {
      spellcheck: "false", wrap: "off", "aria-label": "Código del proyecto",
      placeholder: "Pega aquí el código.\n\nPuede ser un solo archivo, varios con su nombre encima\no una respuesta entera de un asistente.",
      oninput() { seguir.disabled = !area.value.trim(); },
      onpaste() { setTimeout(() => area.value.trim() && analizar({ texto: area.value })); },
    });
    area.value = texto;
    const elegir = (propiedades) => {
      const campo = el("input", {
        type: "file", multiple: true, ...propiedades,
        onchange: () => campo.files.length && traer([...campo.files].map((archivo) => ({ ruta: archivo.webkitRelativePath || archivo.name, archivo }))),
      });
      campo.click();
    };
    rellenar(cuerpo,
      el("h2", { id: "titulo-importacion" }, "Importar un proyecto"),
      el("div", { class: "pegar" }, area),
      error,
      el("div", { class: "botones" },
        el("button", { class: "boton", type: "button", onclick: () => elegir({ webkitdirectory: true }) }, icono("carpeta"), "Elegir carpeta"),
        el("button", { class: "boton", type: "button", onclick: () => elegir({}) }, "Elegir archivos"),
        el("span", { class: "aparte" }, "o suéltalos aquí"),
        el("button", { class: "boton", type: "button", onclick: () => ventana.close() }, "Cancelar"),
        seguir));
    area.focus();
  }

  /* Segundo paso: revisarlo y elegir el sitio */

  function pintarRevision() {
    const { candidatos, principal, errores, faltan, piezas, sin_piezas: sinPiezas } = analisis;
    const rutas = Object.keys(archivos);
    const vuelve = cuerpo.querySelector(":focus")?.dataset.foco;

    const dibujo = el("div", { class: "brote" });
    const dibujar = () => rellenar(dibujo, dibujarBrote(piezas, repartido));
    const nodos = contar(piezas);
    const interruptor = el("label", { class: "interruptor" },
      el("input", {
        type: "checkbox", role: "switch", checked: repartido, disabled: Boolean(sinPiezas), "data-foco": "repartir",
        onchange(evento) {
          repartido = evento.target.checked;
          dibujar();
        },
      }),
      "Repartir las funciones en nodos");

    rellenar(cuerpo,
      el("h2", { id: "titulo-importacion" }, "Importar un proyecto"),
      el("div", { class: "revision" },
        el("section", { "aria-label": "Contenido" },
          el("p", { class: "resumen" }, resumir()),
          dibujo,
          analisis.tipo !== "web" && el("div", { class: "reparto" },
            interruptor,
            el("p", null, sinPiezas ?? `Cada función y cada clase tendrá su nodo, ${nodos} en total. El programa hará lo mismo, y se pueden volver a juntar.`)),
          el("details", { open: rutas.length <= 6 },
            el("summary", null, rutas.length === 1 ? "1 archivo" : `${rutas.length} archivos`),
            el("ul", { class: "archivos" }, rutas.slice(0, 200).map((ruta) => el("li", null,
              el("input", {
                class: "mono", value: ruta, spellcheck: "false", autocomplete: "off", "aria-label": `Nombre de ${ruta}`,
                onchange: (evento) => renombrar(ruta, evento.target),
              })))))),
        el("section", { "aria-label": "Destino" },
          candidatos.length > 1 && el("label", { class: "campo" }, "Se abre con",
            el("select", { "data-foco": "principal", onchange: (evento) => analizar({ archivos, principal: evento.target.value }) },
              candidatos.map((ruta) => el("option", { value: ruta, selected: ruta === principal }, ruta)))),
          ...pintarDestino(),
          errores.length > 0 && el("div", { class: "fallo" },
            errores.slice(0, 3).map(({ archivo, linea, mensaje }) => el("p", null, `${archivo}, línea ${linea}: ${mensaje}`)),
            el("p", { class: "suave" }, "Puedes importarlo igual y corregirlo en su nodo.")),
          faltan.length > 0 && el("div", { class: "nota-larga" },
            el("p", null, `Para abrirlo hace falta ${enumerar.format(faltan)}. Se instala desde una terminal:`),
            ordenDeInstalar(faltan, avisar)),
          !principal && el("p", { class: "nota-larga" }, analisis.node
            ? "Es un proyecto de Node, que hay que compilar antes. AES guardará y editará su código, pero no puede abrirlo; si tiene una carpeta con el resultado, importa esa."
            : "No trae ni código de Python ni una página web. AES guardará sus archivos, pero no tendrá nada que abrir."))),
      error,
      el("div", { class: "botones" },
        el("button", { class: "boton", type: "button", onclick: () => pintarEntrada() }, "Traer otro"),
        el("span", { class: "aparte" }),
        el("button", { class: "boton", type: "button", onclick: () => ventana.close() }, "Cancelar"),
        el("button", { class: "boton principal enviar", type: "button", onclick: importar }, "Importar")));
    dibujar();
    (cuerpo.querySelector(`[data-foco="${vuelve}"]`) ?? cuerpo.querySelector(".enviar")).focus();
  }

  function resumir() {
    const { tipo, ventana: biblioteca, servidor, lineas } = analisis;
    const clase = { python: "Programa de Python", web: "Página web", archivos: "Archivos" }[tipo];
    const largo = `, ${lineas.toLocaleString("es")} ${lineas === 1 ? "línea" : "líneas"}. `;
    const como = tipo === "web" ? "Se verá dentro de AES."
      : servidor ? `Su página, hecha con ${servidor}, se verá dentro de AES.`
        : biblioteca ? `Abre su propia ventana, hecha con ${biblioteca}.`
          : tipo === "python" && !analisis.errores.length ? "No tiene ventana: se usa escribiéndole." : "";
    return [el("b", null, clase), largo, como];
  }

  function renombrar(ruta, campo) {
    const nueva = campo.value.trim();
    if (!nueva || nueva === ruta || nueva in archivos) {
      campo.value = ruta;
      return;
    }
    const { principal } = analisis;
    analizar({
      archivos: Object.fromEntries(Object.entries(archivos).map(([r, c]) => [r === ruta ? nueva : r, c])),
      principal: principal === ruta ? nueva : principal,
    });
  }

  function pintarDestino() {
    const libres = modulos.filter(puedeRecibir);
    const opcion = (valor, texto) => el("label", null,
      el("input", { type: "radio", name: "destino", checked: destino.enNuevo === valor, "data-foco": `destino-${valor}`,
        onchange() {
          destino.enNuevo = valor;
          pintarRevision();
        } }),
      el("span", null, texto));
    const lista = (candidatos, elegido, alCambiar, vacia) => el("select", { onchange: alCambiar },
      vacia && el("option", { value: "" }, vacia),
      candidatos.map((m) => el("option", { value: m.id, selected: m.id === elegido }, rutaVisible(m.id))));

    return [
      el("fieldset", { class: "campo" },
        el("legend", null, "Dónde va"),
        el("div", { class: "opciones" }, opcion(false, "En un nodo que ya tengo"), opcion(true, "En un nodo nuevo"))),
      !destino.enNuevo && el("label", { class: "campo" }, "Nodo",
        lista(libres, destino.nodo, (evento) => { destino.nodo = evento.target.value; }, !destino.nodo && "Elige")),
      destino.enNuevo && el("label", { class: "campo" }, "Nombre",
        el("input", { type: "text", value: destino.nombre, maxlength: "80", autocomplete: "off",
          oninput(evento) {
            destino.nombre = evento.target.value;
            destino.nombreManual = true;
          } })),
      destino.enNuevo && el("label", { class: "campo" }, "Dentro de",
        lista(modulos.filter((m) => !m.pieza), destino.padre, (evento) => { destino.padre = evento.target.value; }, "AES: será un apartado nuevo")),
    ];
  }

  async function importar(evento) {
    const enviar = evento.currentTarget;
    const nombre = destino.nombre.trim();
    error.textContent = "";
    if (destino.enNuevo && !aCarpeta(nombre)) error.textContent = "Escribe un nombre para el nodo.";
    if (!destino.enNuevo && !destino.nodo) error.textContent = "Elige en qué nodo va.";
    if (error.textContent) return;
    const datos = { archivos, principal: analisis.principal, repartido: repartido && !analisis.sin_piezas };
    if (destino.enNuevo) Object.assign(datos, { id: idLibre(destino.padre, aCarpeta(nombre)), nombre });
    else datos.id = destino.nodo;
    enviar.disabled = true;
    try {
      const respuesta = await pedir("/api/importar", { datos });
      ventana.close();
      recibir(respuesta);
      location.hash = enlaceDe(respuesta.id);
      avisar("Proyecto importado");
    } catch (fallo) {
      error.textContent = fallo.message;
    } finally {
      enviar.disabled = false;
    }
  }

  function idLibre(padre, carpeta) {
    const base = [padre, carpeta].filter(Boolean).join(".");
    let id = base;
    for (let n = 2; porId.has(id); n += 1) id = `${base}_${n}`;
    return id;
  }

  ventana.addEventListener("dragover", (evento) => {
    if (!evento.dataTransfer.types.includes("Files")) return;
    evento.preventDefault();
    evento.dataTransfer.dropEffect = "copy";
  });
  ventana.addEventListener("drop", (evento) => {
    const llegados = archivosDe(evento.dataTransfer);
    if (!llegados) return;
    evento.preventDefault();
    traer(llegados);
  });
  ventana.addEventListener("paste", (evento) => {
    const llegados = archivosDe(evento.clipboardData);
    if (!llegados) return;
    evento.preventDefault();
    evento.stopPropagation();
    traer(llegados);
  }, true);

  /** Abre la ventana para el nodo `id`; con `texto` o `llegados` (una promesa de archivos), ya en el segundo paso. */
  return function abrir(id, { texto = "", llegados = null } = {}) {
    const m = porId.get(id);
    const sirve = m && puedeRecibir(m);
    // Un nodo nuevo va al lado del seleccionado; si no hay ninguno, en el mapa que se está viendo.
    const cerca = fueraDePiezas(id);
    const alLado = cerca && cerca !== PROGRAMA && leerDireccion().id === id;
    const padre = alLado ? porId.get(cerca).padre : cerca;
    destino = { enNuevo: !sirve, nodo: sirve ? id : "", padre: padre ?? "", nombre: "", nombreManual: false };
    error.textContent = "";
    pintarEntrada(texto);
    ventana.showModal();
    if (llegados) traer(llegados);
    else if (texto) analizar({ texto });
  };
}

const contar = (piezas) => piezas.reduce((suma, p) => suma + 1 + contar(p.hijos), 0);

/** El nodo como quedará: uno solo, o del que brotan sus funciones. Las clases llevan sus métodos en órbita. */
function dibujarBrote(piezas, repartido) {
  const visibles = piezas.slice(0, MAX_DIBUJADAS);
  const punto = (angulo, radio) => [Math.cos(angulo) * radio, Math.sin(angulo) * radio].map((n) => n.toFixed(1));
  const grado = (i, total) => -Math.PI / 2 + ((i + 0.5) * 2 * Math.PI) / total;
  return svg("svg", {
    viewBox: "-180 -92 360 184", class: repartido ? "repartido" : null, role: "img",
    "aria-label": repartido ? `Un nodo con ${contar(piezas)} dentro` : "Un solo nodo",
  },
  visibles.map((pieza, i) => {
    // Una elipse: la ventana es más ancha que alta.
    const angulo = grado(i, visibles.length);
    const [x, y] = [(Math.cos(angulo) * 118).toFixed(1), (Math.sin(angulo) * 50 - 5).toFixed(1)];
    const hijos = pieza.hijos.slice(0, 8);
    return svg("g", { class: "rama-brote" },
      svg("path", { d: `M0 0L${x} ${y}` }),
      svg("g", { transform: `translate(${x} ${y})` },
        hijos.length > 0 && svg("circle", { class: "orbita", r: 17 }),
        hijos.map((_, j) => {
          const [cx, cy] = punto(grado(j, hijos.length), 17);
          return svg("circle", { class: "luna", cx, cy, r: 3.4 });
        }),
        svg("circle", { class: "hoja", r: 9 }),
        visibles.length <= MAX_CON_NOMBRE && svg("text", { y: hijos.length ? 34 : 26, "text-anchor": "middle" },
          pieza.nombre.length > 15 ? `${pieza.nombre.slice(0, 14)}…` : pieza.nombre)));
  }),
  svg("circle", { class: "raiz", r: 24 }),
  svg("path", { class: "marca-uso", d: "M-6 -9L10 0L-6 9Z" }));
}
