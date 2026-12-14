// La página de un proyecto: su web dentro de un marco, o su programa de Python en marcha.
//
// Las ventanas de un programa (tkinter, pygame…) son de Windows y se abren aparte; aquí se
// ve si están abiertas, lo que el programa escribe y dónde contestarle.

import { el, icono, rellenar } from "./dom.js";
import { pedir } from "./estado.js";

const CADA = 300;
const MAX_LETRAS = 400_000;
const COLORES_DE_CONSOLA = /\x1b\[[0-9;?]*[A-Za-z]/g;

/** Como el `montar` de una interfaz propia; `aes` trae además editarCodigo(id, fallo). */
export const montarProyecto = (contenedor, aes, m) =>
  (m.proyecto.tipo === "web" ? montarWeb : montarPrograma)(contenedor, aes, m);

const boton = (nombre, texto, onclick, clase = "") =>
  el("button", { class: `boton ${clase}`, type: "button", onclick }, icono(nombre), texto);

const marcoDe = (url, titulo) => el("iframe", {
  class: "marco", src: url, title: titulo, allow: "autoplay; fullscreen; clipboard-write; gamepad",
  // Para que un juego responda al teclado sin tener que pulsar antes dentro.
  onload: (evento) => { if (!document.activeElement?.closest("input, textarea, dialog")) evento.target.focus(); },
});

const enVentana = (url) => boton("ventana", "En su ventana", () => open(url, "_blank", "popup,width=1080,height=760"));

function montarWeb(contenedor, aes, m) {
  const { url, dialogos } = m.proyecto;
  const marco = marcoDe(url, m.nombre);
  const cargar = () => { marco.src = url; };
  aes.cabecera.append(boton("recargar", "Cargar de nuevo", cargar), enVentana(url));
  rellenar(contenedor,
    dialogos && el("p", { class: "franja" },
      "Esta página usa avisos del navegador, que aquí dentro no salen. Si echas algo en falta, ábrela en su ventana."),
    marco);
  contenedor.classList.add("proyecto");
  return { actualizar: cargar };
}

function montarPrograma(contenedor, aes, m) {
  let desde = 0;
  let temporizador;
  let visto = null; // lo último que se ha pintado, para no repintar sin motivo
  let marco = null;
  let fuera = false;

  const orden = (nombre, datos) => pedir(`/api/proceso/${nombre}`, { id: m.id, ...datos });
  const fallar = (error) => aes.avisar(error.message);

  const abrir = boton("ejecutar", "Abrir", empezar, "principal");
  const detener = boton("detener", "Detener", () => orden("detener").then(mirar, fallar));
  aes.cabecera.append(detener, abrir);

  const situacion = el("div", { class: "situacion", role: "status" });
  const escenario = el("div", { class: "escenario", hidden: true });
  const impreso = el("pre", { tabindex: "0", "aria-label": "Lo que escribe el programa" });
  const respuesta = el("input", { type: "text", autocomplete: "off", spellcheck: "false", "aria-label": "Contestar al programa",
    placeholder: "Contesta al programa" });
  const teclado = el("form", {
    class: "teclado",
    onsubmit(evento) {
      evento.preventDefault();
      orden("escribir", { texto: respuesta.value }).then(mirar, fallar);
      respuesta.value = "";
    },
  }, respuesta, el("button", { class: "boton", type: "submit" }, "Enviar"));
  const consola = el("div", { class: "consola" }, impreso, teclado);
  contenedor.classList.add("proyecto");
  rellenar(contenedor, situacion, escenario, consola);

  async function empezar() {
    abrir.disabled = true;
    try {
      await orden("abrir");
      desde = 0;
      impreso.textContent = "";
      await mirar();
      respuesta.focus();
    } catch (error) {
      fallar(error);
    } finally {
      abrir.disabled = false;
    }
  }

  async function mirar() {
    clearTimeout(temporizador);
    let p;
    try {
      p = await pedir(`/api/proceso?id=${encodeURIComponent(m.id)}&desde=${desde}`);
    } catch {
      return; // AES se ha cerrado: ya lo dice el aviso general
    }
    if (fuera) return;
    if (p.salida) escribir(p.salida);
    desde = p.hasta ?? 0;
    pintar(p);
    if (p.en_marcha) temporizador = setTimeout(mirar, CADA);
  }

  function escribir(texto) {
    const abajo = impreso.scrollHeight - impreso.scrollTop - impreso.clientHeight < 40;
    impreso.append(texto.replace(COLORES_DE_CONSOLA, ""));
    if (impreso.textContent.length > MAX_LETRAS) impreso.textContent = impreso.textContent.slice(-MAX_LETRAS / 2);
    if (abajo) impreso.scrollTop = impreso.scrollHeight;
  }

  function pintar(p) {
    const ventanas = p.ventanas ?? [];
    const clave = JSON.stringify([p.en_marcha, ventanas, p.url, p.error, p.codigo, p.nuevo]);
    if (clave === visto) return;
    visto = clave;

    detener.hidden = !p.en_marcha;
    abrir.lastChild.textContent = p.nuevo ? "Abrir" : p.en_marcha ? "Reiniciar" : "Abrir de nuevo";
    teclado.hidden = !p.en_marcha || ventanas.length > 0 || Boolean(p.url); // ahí se contesta en su interfaz
    consola.hidden = Boolean(p.nuevo);
    contenedor.dataset.estado = p.nuevo ? "nuevo" : p.en_marcha ? "en-marcha" : "terminado";
    rellenar(situacion, ...describir(p, ventanas));

    if (Boolean(p.url) !== Boolean(marco)) {
      marco = p.url && marcoDe(p.url, m.nombre);
      rellenar(escenario, marco);
      escenario.hidden = !marco;
    }
  }

  function describir(p, ventanas) {
    if (p.nuevo) return bienvenida();
    if (p.en_marcha && p.url) {
      return [el("span", { class: "latido" }), el("p", null, "Su página está abierta."),
        boton("recargar", "Cargar de nuevo", () => { marco.src = p.url; }), enVentana(p.url)];
    }
    if (ventanas.length) {
      return [el("span", { class: "latido" }),
        el("p", null, ventanas.length === 1 ? "Tiene abierta la ventana " : "Tiene abiertas las ventanas ",
          el("b", null, ventanas.map((titulo) => `«${titulo}»`).join(", "))),
        boton("ventana", "Traer al frente", () => orden("frente").catch(fallar))];
    }
    if (p.en_marcha) return [el("span", { class: "latido" }), el("p", null, "En marcha.")];
    if (p.error) {
      const { mensaje, lugar } = p.error;
      return [el("div", { class: "fallo" },
        el("p", null, (lugar ? `${lugar.archivo.replace("_proyecto/", "")}, línea ${lugar.linea}: ` : "") + mensaje),
        consejoDeInstalacion(mensaje, aes),
        lugar && boton("codigo", "Ver el código", () => aes.editarCodigo(lugar.modulo, { message: mensaje, ...lugar })))];
    }
    const bien = p.detenido || p.codigo === 0;
    return [el("p", null, p.detenido ? "Lo has detenido." : bien ? "Ha terminado." : `Se ha cerrado con el código ${p.codigo}.`)];
  }

  function bienvenida() {
    const { principal, ventana, servidor } = m.proyecto;
    const forma = servidor ? `Su página, hecha con ${servidor}, se verá aquí.`
      : ventana ? `Abre su propia ventana, hecha con ${ventana}.`
        : "Lo que escriba se verá aquí, y podrás contestarle.";
    return [el("div", { class: "portada" },
      el("button", { class: "encender", type: "button", onclick: empezar, "aria-label": `Abrir ${m.nombre}` }, icono("ejecutar")),
      el("p", null, forma),
      el("p", { class: "mono" }, principal))];
  }

  mirar();
  return {
    actualizar: mirar,
    desmontar() {
      fuera = true;
      clearTimeout(temporizador);
    },
  };
}

/** Si lo que falla es que falta un paquete, la orden que lo instala. */
function consejoDeInstalacion(mensaje, aes) {
  const [, falta] = mensaje.match(/^ModuleNotFoundError: No module named '([\w]+)/) ?? [];
  return falta && ordenDeInstalar([PAQUETES[falta] ?? falta], aes.avisar);
}

const PAQUETES = {
  cv2: "opencv-python", PIL: "pillow", yaml: "pyyaml", sklearn: "scikit-learn", bs4: "beautifulsoup4", serial: "pyserial",
  wx: "wxPython", dotenv: "python-dotenv", webview: "pywebview", docx: "python-docx", fitz: "pymupdf",
};

export function ordenDeInstalar(paquetes, avisar) {
  const texto = `python -m pip install ${paquetes.join(" ")}`;
  return el("div", { class: "orden" },
    el("code", null, texto),
    el("button", { class: "boton-icono", type: "button", "aria-label": "Copiar la orden", title: "Copiar",
      onclick: () => navigator.clipboard.writeText(texto).then(() => avisar("Orden copiada"), () => avisar("No se ha podido copiar")) },
    icono("copiar")));
}
