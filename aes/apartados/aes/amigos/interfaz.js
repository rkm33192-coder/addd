// Interfaz de Amigos: un mapa con tu gente, lo que os habéis mandado y tus plantillas.
//
// Los envíos son archivos .aes. Aquí se crean y se abren; mandarlos es cosa tuya.

import { el, icono, rellenar } from "/dom.js";
import { PROGRAMA, descendientesDe, enlaceDe, enlacePrograma, esFuncion, hijosDe, modulos, porId, rutaVisible } from "/estado.js";
import { crearAvatar, dibujarModulos, dibujarPersonas, dibujarViaje, tonoDePersona } from "./constelacion.js";
import { TIPOS, cuando, cuantos, dia, hora, resumir } from "./textos.js";
import {
  confirmar, elegirAdjunto, elegirAmigo, elegirModulo, mirar, pedirNombre, revisar, usarPlantilla,
} from "./ventanas.js";
import { crearVisor } from "./visor.js";

const MAX_ARCHIVO = 40 * 1024 * 1024;

// Fuera de `montar`, para encontrarlo igual al volver a esta página.
let vista = null; // { amigo } o { plantilla }, por su clave; { galeria: true }; o null, el mapa
const borradores = new Map(); // por amigo: { mensaje, adjunto }, lo que aún no se ha creado

/** El dibujo de un adjunto; los de versiones anteriores no guardaban su árbol. */
const dibujarAdjunto = ({ tipo, nombres, arbol }, opciones) =>
  dibujarModulos(arbol ?? nombres.map((nombre) => ({ nombre, archivos: 1, hijos: [] })), { tipo, ...opciones });

const enlazar = (id) => (esFuncion(id) ? enlacePrograma(id) : enlaceDe(id));

export default async function montar(contenedor, aes) {
  let estado;
  let recien = null; // el envío que se acaba de crear o de abrir
  let turno = 0;

  const lista = el("nav", { class: "lateral", "aria-label": "Amigos" });
  const pagina = el("section", { class: "vista" });
  const selector = el("input", {
    type: "file", accept: ".aes", multiple: true, hidden: true,
    async onchange() {
      await abrirArchivos([...selector.files]);
      selector.value = ""; // para poder volver a elegir el mismo
    },
  });
  const raiz = el("div", { class: "amigos" }, lista, pagina, selector);
  contenedor.append(raiz);
  aes.cabecera.append(el("button", { class: "boton", type: "button", onclick: () => selector.click() }, icono("abrir"), "Abrir archivo"));

  const boton = (texto, dibujo, hacer, clase = "") =>
    el("button", { class: `boton ${clase}`, type: "button", onclick: hacer }, dibujo && icono(dibujo), texto);
  const botonIcono = (texto, dibujo, hacer) =>
    el("button", { class: "boton-icono", type: "button", "aria-label": texto, title: texto, onclick: hacer }, icono(dibujo));

  /** Para lo que no tiene una ventana propia en la que decir que ha fallado. */
  const intentar = (hacer) => async (...datos) => {
    try {
      await hacer(...datos);
    } catch (error) {
      aes.avisar(error.message);
    }
  };

  /* Lo que se ve */

  async function pintar() {
    const este = ++turno;
    const nuevo = await aes.llamar("estado");
    const existe = vista?.amigo ? nuevo.amigos.some((a) => a.clave === vista.amigo)
      : vista?.plantilla ? nuevo.plantillas.some((p) => p.clave === vista.plantilla) : true;
    if (!existe) vista = vista.plantilla ? { galeria: true } : null;
    const dentro = vista?.amigo ? await aes.llamar("conversacion", vista)
      : vista?.plantilla ? await aes.llamar("ver_plantilla", vista) : null;
    if (este !== turno) return; // se ha pasado a otra cosa mientras tanto
    estado = nuevo;
    raiz.toggleAttribute("data-sin-nombre", !estado.nombre);
    raiz.dataset.tono = vista?.amigo ? tonoDePersona(vista.amigo) : "aes";
    aes.cabecera.hidden = !estado.nombre;
    if (!estado.nombre) return pintarBienvenida();
    pintarLista();
    if (vista?.amigo) pintarConversacion(dentro);
    else if (vista?.plantilla) pintarPlantilla(dentro);
    else if (vista) pintarGaleria();
    else pintarMapa();
  }

  const ir = intentar(async (nueva) => {
    vista = nueva;
    recien = null;
    await pintar();
  });

  function pintarBienvenida() {
    const { dibujo, firmar } = dibujarViaje();
    const campo = el("input", { type: "text", maxlength: 60, spellcheck: "false", id: "tu-nombre", oninput: () => firmar(campo.value) });
    rellenar(pagina, el("div", { class: "bienvenida cielo" }, el("form", {
      novalidate: true, autocomplete: "off",
      onsubmit: intentar(async (evento) => {
        evento.preventDefault();
        if (!campo.value.trim()) throw new Error("Escribe cómo te llamas.");
        await aes.llamar("poner_nombre", { nombre: campo.value });
        await pintar();
      }),
    },
    el("h2", null, "Comparte lo que haces con tus amigos"),
    el("p", null, "Escribe un mensaje y adjunta módulos de tu AES. Todo va en un archivo que les mandas tú, por donde habléis, y que ellos abren en el suyo."),
    el("label", { class: "campo" }, el("span", null, "¿Cómo te llamas?"), campo),
    el("button", { class: "boton principal", type: "submit" }, "Empezar"),
    el("p", { class: "suave" }, "AES no envía nada por internet. Tu nombre solo va dentro de los archivos que crees.")),
    dibujo));
    campo.focus();
  }

  /* Lista */

  const elegida = (nueva) => {
    const actual = vista?.plantilla ? { galeria: true } : vista; // una plantilla es parte de la galería
    return JSON.stringify(nueva) === JSON.stringify(actual) && "page";
  };
  const loUltimo = ({ ultimo: u }) => u && `${u.sentido === "enviado" ? "Tú: " : ""}${u.mensaje || u.adjunto.nombres.join(", ")}`;

  function pintarLista() {
    const seccion = (nueva, dibujo, texto, cuantas) => el("button", {
      class: "fila seccion", type: "button", "aria-current": elegida(nueva), onclick: () => ir(nueva),
    }, icono(dibujo), el("b", null, texto), cuantas > 0 && el("small", null, cuantas));
    rellenar(lista,
      el("div", { class: "secciones" },
        seccion(null, "mapa", "Mapa"),
        seccion({ galeria: true }, "plantilla", "Plantillas", estado.plantillas.length)),
      el("header", null, el("h3", null, "Amigos"), botonIcono("Añadir amigo", "mas", nuevoAmigo)),
      el("ul", { class: "gente" }, estado.amigos.map((a) => el("li", null,
        el("button", { class: "fila", type: "button", "aria-current": elegida({ amigo: a.clave }), onclick: () => ir({ amigo: a.clave }) },
          crearAvatar(a.nombre, a.clave),
          el("span", null, el("b", null, a.nombre), el("small", null, loUltimo(a) ?? "Sin envíos")),
          a.ultimo && el("time", null, cuandoCorto(a.ultimo.fecha)))))),
      el("footer", null, crearAvatar(estado.nombre),
        el("p", null, el("b", null, estado.nombre), el("small", null, "Así firmas tus envíos")),
        botonIcono("Cambiar tu nombre", "lapiz", cambiarNombre)));
  }

  const cuandoCorto = (fecha) => (dia(fecha) === "Hoy" ? hora(fecha) : dia(fecha) === "Ayer" ? "Ayer"
    : new Date(fecha).toLocaleDateString("es", { day: "numeric", month: "short" }));

  /* Mapa */

  /** Un ejemplo de cada tipo de adjunto, hecho con los módulos que de verdad hay en este AES. */
  function ejemplos() {
    const aArbol = (m) => ({ nombre: m.nombre, archivos: 1, hijos: hijosDe(m.id).map(aArbol) });
    const porTamano = modulos.filter((m) => m.id !== PROGRAMA && !esFuncion(m.id))
      .sort((a, b) => descendientesDe(b.id).length - descendientesDe(a.id).length);
    const [grande = { nombre: "Módulo", id: "" }] = porTamano;
    const suelto = porTamano.findLast((m) => m.padre) ?? grande;
    return { proyecto: aArbol(grande), plantilla: { ...aArbol(suelto), archivos: 3 }, estructura: aArbol(grande) };
  }

  function pintarMapa() {
    const muestras = ejemplos();
    const cielo = el("div", { class: "cielo" });
    rellenar(pagina, el("div", { class: "inicio" }, cielo,
      el("aside", null,
        el("h3", null, "Mandar algo"),
        el("ul", { class: "tipos" }, Object.entries(TIPOS).map(([tipo, { nombre, explicacion }]) => el("li", null,
          el("button", { type: "button", onclick: () => mandar(tipo) },
            el("span", { class: "cielo" }, dibujarModulos([muestras[tipo]], { tipo })),
            el("b", null, nombre), el("small", null, explicacion))))),
        estado.recientes.length > 0 && el("h3", null, "Lo último"),
        estado.recientes.length > 0 && el("ul", { class: "recientes" }, estado.recientes.map((envio) => el("li", null,
          el("button", { class: "fila", type: "button", "data-tono": tonoDePersona(envio.amigo), onclick: () => irAlEnvio(envio) },
            envio.adjunto ? el("span", { class: "cielo" }, dibujarAdjunto(envio.adjunto)) : crearAvatar(envio.con, envio.amigo),
            el("span", null, el("b", null, envio.adjunto?.nombres.join(", ") || envio.mensaje),
              el("small", null, `${envio.sentido === "enviado" ? "Para" : "De"} ${envio.con}, ${cuandoCorto(envio.fecha)}`)))))))));

    let medida = "";
    const dibujar = () => {
      const { clientWidth: ancho, clientHeight: alto } = cielo;
      if (!ancho || !alto || medida === `${ancho} ${alto}`) return;
      // Al cambiar de tamaño se recoloca, sin volver a desplegarse.
      cielo.toggleAttribute("data-quieto", medida !== "");
      medida = `${ancho} ${alto}`;
      rellenar(cielo,
        dibujarPersonas({ nombre: estado.nombre, amigos: estado.amigos, ancho, alto, alElegir: (amigo) => ir({ amigo }), alAnadir: nuevoAmigo }),
        !estado.amigos.length && el("p", { class: "pista" },
          "Añade a la primera persona, o abre un archivo que te hayan mandado y aparecerá aquí."));
    };
    new ResizeObserver(dibujar).observe(cielo);
    dibujar();
  }

  async function irAlEnvio({ amigo, id }) {
    await ir({ amigo });
    senalar(id);
  }

  function senalar(id) {
    const envio = pagina.querySelector(`[data-envio="${CSS.escape(id)}"]`);
    envio?.scrollIntoView({ block: "center", behavior: "smooth" });
    envio?.animate({ opacity: [1, 0.35, 1] }, { duration: 700, delay: 200 });
  }

  /** Para mandar algo hace falta alguien: se elige, o se añade si aún no hay nadie. */
  async function mandar(tipo, adjunto = null) {
    const amigo = !estado.amigos.length ? await crearAmigo()
      : estado.amigos.length === 1 ? estado.amigos[0].clave
        : await elegirAmigo(raiz, { titulo: "¿A quién se lo mandas?", amigos: estado.amigos, otro: "Añadir a alguien" });
    const destino = amigo === "nuevo" ? await crearAmigo() : amigo;
    if (!destino) return;
    if (adjunto) borradores.set(destino, { mensaje: borradores.get(destino)?.mensaje ?? "", adjunto });
    await ir({ amigo: destino });
    if (!adjunto) pagina.querySelector(`[data-adjuntar="${tipo}"]`)?.click();
  }

  /* Conversación */

  function pintarConversacion({ nombre, envios }) {
    const { amigo } = vista;
    const borrador = borradores.get(amigo) ?? { mensaje: "", adjunto: null };
    borradores.set(amigo, borrador);

    const mensaje = el("textarea", {
      rows: 1, placeholder: `Escribe a ${nombre}`, "aria-label": `Mensaje para ${nombre}`,
      oninput: () => { borrador.mensaje = mensaje.value; },
      onkeydown(evento) {
        if (evento.key !== "Enter" || evento.shiftKey || evento.isComposing) return;
        evento.preventDefault();
        formulario.requestSubmit();
      },
    });
    mensaje.value = borrador.mensaje;
    const ficha = el("div", { class: "ficha" });
    const pintarFicha = () => rellenar(ficha, borrador.adjunto && [
      el("span", { class: "cielo" }, dibujarAdjunto({ ...borrador.adjunto.resumen, tipo: borrador.adjunto.tipo })),
      el("span", null, el("b", null, borrador.adjunto.resumen.nombres.join(", ")),
        el("small", null, `${TIPOS[borrador.adjunto.tipo].nombre}, ${resumir(borrador.adjunto.resumen)}`)),
      botonIcono("Quitar el adjunto", "cerrar", () => {
        borrador.adjunto = null;
        pintarFicha();
      }),
    ]);
    const adjuntar = async (tipo) => {
      const elegido = await elegirAdjunto(raiz, aes, { plantillas: estado.plantillas, tipo, para: nombre });
      if (!elegido) return;
      borrador.adjunto = elegido;
      pintarFicha();
      mensaje.focus();
    };
    const crear = el("button", { class: "boton principal", type: "submit" }, "Crear archivo");
    const formulario = el("form", {
      class: "redactar", novalidate: true,
      onsubmit: intentar(async (evento) => {
        evento.preventDefault();
        if (crear.disabled) return;
        crear.disabled = true;
        try {
          const envio = await aes.llamar("enviar", { amigo, mensaje: borrador.mensaje, adjunto: borrador.adjunto?.adjunto });
          borradores.delete(amigo);
          recien = envio.id;
          await pintar();
        } finally {
          crear.disabled = false;
        }
      }),
    },
    ficha, mensaje,
    el("div", { class: "acciones" },
      Object.entries(TIPOS).map(([tipo, t]) => el("button", {
        class: "boton adjuntar", type: "button", "data-adjuntar": tipo, "aria-label": `Adjuntar ${t.nombre.toLowerCase()}`,
        title: t.explicacion, onclick: () => adjuntar(tipo),
      }, icono(tipo), t.nombre)),
      crear));
    pintarFicha();

    // Mientras no conteste, puede que aún no tenga con qué abrir los archivos.
    const sinContestar = !envios.some((envio) => envio.sentido === "recibido");
    const dias = Object.groupBy(envios, (envio) => dia(envio.fecha));
    const hilo = el("div", { class: "hilo" },
      Object.entries(dias).map(([titulo, suyos]) => el("section", null,
        el("h3", { class: "dia" }, titulo), el("ol", null, suyos.map((envio) => dibujarEnvio(envio, nombre))))),
      sinContestar && el("div", { class: "ayuda" },
        !envios.length && crearAvatar(nombre, amigo),
        !envios.length && el("p", null, `Escribe un mensaje o adjunta algo para ${nombre}. AES lo guarda en un archivo y tú se lo mandas.`),
        el("p", { class: "suave" }, `¿${nombre} todavía no tiene AES? Mándaselo también: va sin tus módulos ni tus mensajes.`),
        boton("Preparar AES en un .zip", "carpeta", intentar(() => aes.llamar("preparar_aes")))));

    const compartido = envios.filter((envio) => envio.adjunto).reverse();
    const enviados = envios.filter((envio) => envio.sentido === "enviado").length;
    const misma = pagina.dataset.vista === amigo && pagina.querySelector(".hilo");
    const altura = misma && !recien ? misma.scrollTop : null;
    rellenar(pagina, el("div", { class: "conversacion", "data-con-compartido": compartido.length > 0 },
      el("header", null, crearAvatar(nombre, amigo),
        el("div", null, el("h2", null, nombre),
          el("small", null, envios.length ? `${cuantos(enviados, "enviado", "enviados")}, ${cuantos(envios.length - enviados, "recibido", "recibidos")}` : "Sin envíos todavía")),
        botonIcono("Cambiar el nombre", "lapiz", () => renombrar(amigo, nombre)),
        botonIcono(`Quitar a ${nombre}`, "borrar", () => quitar(amigo, nombre))),
      hilo, formulario,
      compartido.length > 0 && el("aside", { class: "compartido" }, el("h3", null, "Compartido"),
        el("ul", null, compartido.map((envio) => el("li", null,
          el("button", { type: "button", "data-sentido": envio.sentido, onclick: () => senalar(envio.id) },
            el("span", { class: "cielo" }, dibujarAdjunto(envio.adjunto)),
            el("b", null, envio.adjunto.nombres.join(", ")),
            el("small", null, `${envio.sentido === "enviado" ? "Tuyo" : `De ${nombre}`}, ${cuandoCorto(envio.fecha)}`))))))));
    pagina.dataset.vista = amigo;
    hilo.scrollTop = altura ?? hilo.scrollHeight;
    if (recien) hilo.querySelector("[data-recien]")?.scrollIntoView({ block: "nearest" });
  }

  function dibujarEnvio(envio, nombre) {
    const { amigo } = vista;
    const enviado = envio.sentido === "enviado";
    const esRecien = envio.id === recien;
    const copiar = intentar(async () => {
      await aes.llamar("copiar", { amigo, envio: envio.id });
      aes.avisar(`Archivo copiado. Pégalo donde hables con ${nombre}`);
    });
    const mostrar = intentar(() => aes.llamar("mostrar", { amigo, envio: envio.id }));
    return el("li", { "data-sentido": envio.sentido, "data-recien": esRecien, "data-envio": envio.id },
      envio.mensaje && el("p", { class: "mensaje" }, envio.mensaje),
      envio.adjunto && tarjetaDeAdjunto(envio, nombre),
      enviado && esRecien && el("div", { class: "listo" },
        el("p", null, el("b", null, "El archivo está listo. "), `Mándaselo tú a ${nombre} por WhatsApp, por correo o por donde habléis.`),
        el("div", { class: "acciones" },
          boton("Copiar archivo", "copiar", copiar, "principal"), boton("Ver en su carpeta", "carpeta", mostrar))),
      el("footer", null,
        el("time", { datetime: envio.fecha, title: cuando(envio.fecha) }, hora(envio.fecha)),
        enviado && !esRecien && botonIcono("Copiar el archivo", "copiar", copiar),
        enviado && !esRecien && botonIcono("Ver el archivo en su carpeta", "carpeta", mostrar)));
  }

  function tarjetaDeAdjunto(envio, nombre) {
    const { tipo, nombres } = envio.adjunto;
    const recibido = envio.sentido === "recibido";
    // De lo que se añadió, lo que siga existiendo.
    const anadidos = (envio.anadido ?? []).filter((id) => porId.has(id));
    const hecho = anadidos.length > 0 || envio.plantilla;
    const abrir = intentar(() => (recibido ? abrirRevision(envio, nombre) : abrirEnviado(envio, nombre)));
    return el("article", { class: "adjunto" },
      el("button", { class: "cielo", type: "button", "aria-label": `Ver ${nombres.join(", ")}`, onclick: abrir },
        dibujarAdjunto(envio.adjunto), el("span", { class: "tipo" }, icono(tipo), TIPOS[tipo].nombre)),
      el("div", null,
        el("p", null, el("b", null, nombres.join(", ")), el("small", null, resumir(envio.adjunto))),
        boton(recibido && !hecho ? "Revisar" : "Ver", null, abrir, recibido && !hecho ? "principal" : ""),
        envio.plantilla && el("p", { class: "hecho" }, "Guardada en tus plantillas"),
        anadidos.length > 0 && el("p", { class: "hecho" }, "Añadido en ",
          anadidos.flatMap((id, i) => [i > 0 && ", ", el("a", { href: enlazar(id) }, rutaVisible(id))]))));
  }

  async function abrirEnviado(envio, para) {
    await mirar(raiz, { para, datos: await aes.llamar("contenido", { amigo: vista.amigo, envio: envio.id }) });
  }

  async function abrirRevision(envio, de) {
    const elegido = { amigo: vista.amigo, envio: envio.id };
    const hecho = await revisar(raiz, {
      de,
      datos: await aes.llamar("contenido", elegido),
      guardar: () => aes.llamar("guardar_plantilla_recibida", elegido),
      anadir: (destinos) => aes.llamar("anadir", { ...elegido, destinos }),
    });
    if (!hecho) return;
    if (envio.adjunto.tipo === "plantilla") {
      await pintar();
      aes.avisar("Plantilla guardada");
    } else {
      await estrenar(hecho);
    }
  }

  /** Carga los módulos que se acaban de crear y dice qué tal han arrancado. */
  async function estrenar(ids) {
    await aes.releer(); // repinta también esta página
    const rotos = modulos.filter((m) => m.error && ids.some((id) => `${m.id}.`.startsWith(`${id}.`)));
    const que = cuantos(ids.length, "módulo añadido", "módulos añadidos");
    aes.avisar(rotos.length ? `${que}, pero ${rutaVisible(rotos[0].id)} tiene un error` : que.replace("1 módulo", "Módulo"));
  }

  /* Plantillas */

  function pintarGaleria() {
    rellenar(pagina, el("div", { class: "galeria" },
      el("header", null, el("h2", null, "Plantillas"),
        el("p", { class: "suave" }, "Guarda un módulo una vez y crea con él todos los que quieras.")),
      el("ul", null,
        estado.plantillas.map(({ clave, nombre, descripcion, resumen }, i) => el("li", { "data-tono": i % 6 },
          el("button", { type: "button", onclick: () => ir({ plantilla: clave }) },
            el("span", { class: "cielo" }, dibujarModulos(resumen.arbol, { tipo: "plantilla" })),
            el("b", null, nombre), el("small", null, descripcion && descripcion !== "Sin definir" ? descripcion : resumir(resumen))))),
        el("li", null, el("button", { class: "nueva", type: "button", onclick: nuevaPlantilla },
          icono("mas"), el("b", null, "Nueva plantilla"), el("small", null, "A partir de uno de tus módulos"))))));
  }

  function pintarPlantilla(datos) {
    const { plantilla } = vista;
    const orden = estado.plantillas.findIndex((p) => p.clave === plantilla);
    const { nombre, descripcion } = estado.plantillas[orden];
    raiz.dataset.tono = orden % 6;
    pagina.dataset.vista = plantilla;
    rellenar(pagina, el("div", { class: "plantilla" },
      el("header", null,
        el("button", { class: "boton-icono volver", type: "button", "aria-label": "Volver a las plantillas", title: "Volver a las plantillas",
          onclick: () => ir({ galeria: true }) }, icono("entrar")),
        el("div", null, el("h2", null, nombre), el("small", null, resumir(datos.resumen))),
        boton("Mandar", "adjuntar", () => mandar("plantilla", { adjunto: { plantilla }, tipo: datos.tipo, resumen: datos.resumen })),
        boton("Crear módulo", "mas", () => crearDesde(plantilla, nombre, datos), "principal"),
        botonIcono(`Borrar la plantilla ${nombre}`, "borrar", () => borrarPlantilla(plantilla, nombre))),
      descripcion && descripcion !== "Sin definir" && el("p", { class: "suave" }, descripcion),
      crearVisor(datos)));
  }

  async function crearDesde(plantilla, nombre, { destinos, resumen }) {
    const ids = await usarPlantilla(raiz, {
      nombre, resumen, destino: destinos[0],
      hacer: (nuevo, sitio) => aes.llamar("usar_plantilla", { plantilla, nombre: nuevo, destino: sitio }),
    });
    if (!ids) return;
    await intentar(estrenar)(ids);
    if (porId.has(ids[0])) location.hash = enlazar(ids[0]);
  }

  async function nuevaPlantilla() {
    const clave = await elegirModulo(raiz, {
      titulo: "Guardar como plantilla",
      texto: "Se guarda una copia del módulo, con todo lo que contiene, tal como está ahora.",
      boton: "Guardar plantilla",
      hacer: (modulo) => aes.llamar("guardar_plantilla", { modulo }),
    });
    if (clave) await ir({ plantilla: clave });
  }

  const borrarPlantilla = (plantilla, nombre) => cambiar(confirmar(raiz, {
    titulo: `¿Borrar la plantilla ${nombre}?`,
    texto: "Los módulos que hayas creado con ella se quedan como están. La plantilla irá a la papelera de reciclaje.",
    boton: "Borrar",
    hacer: async () => { await aes.llamar("borrar_plantilla", { plantilla }); },
  }));

  /* Personas */

  /** Repinta si en la ventana se ha llegado a hacer algo. */
  const cambiar = async (ventana) => { if (await ventana) await intentar(pintar)(); };

  const cambiarNombre = () => cambiar(pedirNombre(raiz, {
    titulo: "¿Cómo te llamas?", valor: estado.nombre, boton: "Guardar",
    hacer: async (nombre) => { await aes.llamar("poner_nombre", { nombre }); },
  }));

  /** Devuelve la clave del nuevo amigo, o nada si se cancela. */
  const crearAmigo = () => pedirNombre(raiz, {
    titulo: "Añadir amigo", boton: "Añadir", hacer: (nombre) => aes.llamar("crear_amigo", { nombre }),
  });

  async function nuevoAmigo() {
    const amigo = await crearAmigo();
    if (!amigo) return;
    await ir({ amigo });
    pagina.querySelector("textarea")?.focus();
  }

  const renombrar = (amigo, nombre) => cambiar(pedirNombre(raiz, {
    titulo: "Cambiar el nombre", valor: nombre, boton: "Guardar",
    hacer: async (nuevo) => { await aes.llamar("renombrar_amigo", { amigo, nombre: nuevo }); },
  }));

  const quitar = (amigo, nombre) => cambiar(confirmar(raiz, {
    titulo: `¿Quitar a ${nombre}?`,
    texto: "Vuestros mensajes y archivos irán a la papelera de reciclaje. Los módulos que hayas añadido se quedan.",
    boton: "Quitar",
    hacer: async () => {
      await aes.llamar("borrar_amigo", { amigo });
      borradores.delete(amigo);
    },
  }));

  /* Abrir archivos: con el botón o soltándolos encima */

  const abrirArchivos = intentar(async (archivos) => {
    for (const archivo of archivos) {
      if (archivo.size > MAX_ARCHIVO) throw new Error(`${archivo.name} es demasiado grande para ser un envío de AES`);
      const texto = await archivo.text();
      let abierto = await aes.llamar("abrir", { texto });
      if (abierto.dudoso) {
        const amigo = await elegirAmigo(raiz, {
          titulo: `¿Quién es ${abierto.dudoso}?`,
          texto: "Así firma quien ha creado el archivo. Si ya está en tu lista con otro nombre, elígelo.",
          amigos: abierto.candidatos,
          otro: "Es otra persona",
        });
        if (!amigo) continue;
        abierto = await aes.llamar("abrir", { texto, amigo });
      }
      vista = { amigo: abierto.amigo };
      recien = abierto.envio;
      await pintar();
      if (abierto.repetido) aes.avisar("Este archivo ya lo habías abierto");
    }
  });

  let encima = 0; // se entra y se sale también de cada elemento de dentro
  const alArrastrar = (evento, cambio) => {
    if (!evento.dataTransfer?.types.includes("Files") || !estado?.nombre) return;
    evento.preventDefault(); // permite soltarlos aquí
    encima = cambio === null ? 0 : encima + cambio;
    raiz.toggleAttribute("data-soltar", encima > 0);
  };
  raiz.addEventListener("dragenter", (evento) => alArrastrar(evento, 1));
  raiz.addEventListener("dragover", (evento) => alArrastrar(evento, 0));
  raiz.addEventListener("dragleave", (evento) => alArrastrar(evento, -1));
  raiz.addEventListener("drop", (evento) => {
    alArrastrar(evento, null);
    if (estado?.nombre) abrirArchivos([...evento.dataTransfer.files]);
  });

  await pintar();
  return { actualizar: intentar(pintar) };
}
