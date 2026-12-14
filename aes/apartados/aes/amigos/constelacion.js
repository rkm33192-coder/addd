// Los dibujos de Amigos: módulos, personas y archivos en órbita, como en el mapa de AES.

import { svg } from "/dom.js";

const VUELTA = Math.PI * 2;
const ANCHURA = 1.55; // los dibujos son apaisados
const MAX_NODOS = 160;
const RADIOS = [17, 10.5, 7, 5, 4];
const TONOS = 6;
const EN_EL_PRIMER_ANILLO = 7;

const quieto = matchMedia("(prefers-reduced-motion: reduce)");
const entre = (valor, minimo, maximo) => Math.min(Math.max(valor, minimo), maximo);

/** Siempre el mismo número para el mismo texto. */
function huella(texto) {
  let n = 7;
  for (const letra of texto) n = (n * 31 + letra.codePointAt(0)) >>> 0;
  return n;
}
export const tonoDePersona = (clave) => huella(clave) % TONOS;

const inicial = (nombre) => ([...nombre.trim()][0] ?? "?").toLocaleUpperCase("es");
const acortar = (texto, maximo) => ([...texto].length > maximo ? `${[...texto].slice(0, maximo - 1).join("").trimEnd()}…` : texto);

function satelites(cantidad, radio, tamano, giro = 0) {
  return svg("g", { class: "gira" }, Array.from({ length: cantidad }, (_, i) => {
    const a = giro + (i / cantidad) * VUELTA;
    return svg("circle", { class: "satelite", cx: Math.cos(a) * radio, cy: Math.sin(a) * radio, r: tamano });
  }));
}

/* Personas */

/** La marca de cada persona: su inicial, su color y sus satélites no cambian nunca. Sin clave, eres tú. */
export function crearAvatar(nombre, clave = null) {
  const n = huella(clave ?? "");
  return svg("svg", { class: "avatar", viewBox: "-24 -24 48 48", "aria-hidden": "true", "data-tono": clave ? n % TONOS : "aes" },
    svg("circle", { class: "orbita", r: 20.5 }),
    svg("circle", { class: "disco", r: 15.5 }),
    svg("text", { class: "letra", "font-size": 16 }, inicial(nombre)),
    satelites(clave ? 1 + (n % 3) : 4, 20.5, 2.8, (n % 360) / 57.3));
}

const boton = (g, hacer) => {
  g.setAttribute("role", "button");
  g.setAttribute("tabindex", "0");
  g.addEventListener("click", hacer);
  g.addEventListener("keydown", (evento) => {
    if (evento.key !== "Enter" && evento.key !== " ") return;
    evento.preventDefault();
    hacer();
  });
  return g;
};

/** Tú en el centro y tus amigos alrededor, llenando el hueco. Cuanto más os mandáis, más gruesa la línea. */
export function dibujarPersonas({ nombre, amigos, ancho, alto, alElegir, alAnadir }) {
  const dentro = amigos.slice(0, EN_EL_PRIMER_ANILLO);
  const fuera = amigos.slice(EN_EL_PRIMER_ANILLO);
  // Si no caben a su tamaño, se dibuja más grande y se encoge.
  const [minAncho, minAlto] = fuera.length ? [660, 620] : [430, 430];
  const escala = Math.max(minAncho / ancho, minAlto / alto, 1);
  const [w, h] = [ancho * escala, alto * escala];
  const tope = fuera.length ? [560, 440] : [420, 330];
  const borde = { rx: Math.min(w / 2 - 74, tope[0]), ry: Math.min(h / 2 - 92, tope[1]) };
  const ANILLOS = fuera.length ? [{ rx: borde.rx * 0.58, ry: borde.ry * 0.58 }, borde] : [borde];
  const enlaces = svg("g");
  const nodos = svg("g");

  const sitio = ({ rx, ry }, i, total, giro) => {
    const a = giro + (i / total) * VUELTA;
    return [Math.cos(a) * rx, Math.sin(a) * ry];
  };
  const curva = ([x, y]) => `M0 0Q${x * 0.5 - y * 0.22} ${y * 0.5 + x * 0.12} ${x} ${y}`;

  const persona = (amigo, posicion, orden) => {
    const tono = tonoDePersona(amigo.clave);
    const cuantos = `${amigo.envios} ${amigo.envios === 1 ? "envío" : "envíos"}`;
    const trazo = svg("path", {
      class: "lazo", d: curva(posicion), pathLength: 1, "data-tono": tono, "data-estrenado": amigo.envios > 0,
      "stroke-width": 1.5 + Math.min(amigo.envios, 12) * 0.4,
    });
    const g = boton(svg("g", { class: "persona", "data-tono": tono, "aria-label": `${amigo.nombre}, ${cuantos}` },
      svg("circle", { class: "halo", r: 45 }),
      svg("circle", { class: "orbita", r: 37 }),
      satelites(Math.min(amigo.modulos, 12), 37, 4, 0.6),
      svg("circle", { class: "disco", r: 27 }),
      svg("text", { class: "letra", "font-size": 25 }, inicial(amigo.nombre)),
      svg("text", { class: "nombre", y: 64 }, acortar(amigo.nombre, 18)),
      svg("text", { class: "detalle", y: 83 }, amigo.envios ? cuantos : "Sin envíos")), () => alElegir(amigo.clave));
    const capa = svg("g", { transform: `translate(${posicion})` }, g);
    for (const nodo of [g, trazo]) nodo.style.setProperty("--orden", orden);
    enlaces.append(trazo);
    nodos.append(capa);
  };

  // En el primer anillo siempre queda un hueco para alguien más.
  const plazas = amigos.length ? dentro.length + 1 : 3;
  const giro = plazas === 2 ? Math.PI : amigos.length ? -Math.PI * 0.8 : -Math.PI / 6;
  dentro.forEach((amigo, i) => persona(amigo, sitio(ANILLOS[0], i, plazas, giro), i));
  fuera.forEach((amigo, i) => persona(amigo, sitio(ANILLOS[1], i, fuera.length, -Math.PI / 3), i + dentro.length));
  for (let i = dentro.length; i < plazas; i += 1) {
    const posicion = sitio(ANILLOS[0], i, plazas, giro);
    const principal = i === dentro.length;
    enlaces.append(svg("path", { class: "lazo por-venir", d: curva(posicion) }));
    const g = svg("g", { class: "hueco-libre", "data-principal": principal, "aria-label": principal && "Añadir amigo" },
      svg("circle", { class: "disco", r: principal ? 27 : 17 }),
      principal && svg("path", { class: "mas", d: "M-9 0H9M0-9V9" }),
      principal && svg("text", { class: "nombre", y: 54 }, "Añadir amigo"));
    nodos.append(svg("g", { transform: `translate(${posicion})` }, principal ? boton(g, alAnadir) : g));
  }

  return svg("svg", { class: "personas", viewBox: `${-w / 2} ${-h / 2} ${w} ${h}`, role: "group", "aria-label": "Tus amigos" },
    ANILLOS.map(({ rx, ry }) => svg("ellipse", { class: "anillo", rx, ry })),
    enlaces, nodos,
    svg("g", { class: "tu", "data-tono": "aes" },
      svg("circle", { class: "halo", r: 64 }), svg("circle", { class: "orbita", r: 54 }), satelites(5, 54, 4.5),
      svg("circle", { class: "disco", r: 42 }),
      svg("text", { class: "letra", "font-size": nombre.length > 9 ? 15 : 19 }, acortar(nombre, 10))));
}

/* Módulos */

/** Se queda con los niveles de arriba que quepan: más nodos no se distinguirían. */
function podar(raices) {
  let cabe = 0;
  for (let nivel = raices, n = 0; nivel.length && (n += nivel.length) <= MAX_NODOS; nivel = nivel.flatMap((m) => m.hijos)) cabe += 1;
  return Math.max(cabe, 1);
}

/** Reparte el árbol en círculos: cada rama ocupa tanto ángulo como hojas tiene. */
function colocar(raices, paso) {
  const niveles = podar(raices);
  const unica = raices.length === 1;
  const centro = unica ? raices[0] : { nombre: "", hijos: raices };
  const ultimo = niveles - (unica ? 1 : 0);
  const puntos = [];
  const hijosDe = (m, nivel) => (nivel < ultimo ? m.hijos : []);
  const hojas = (m, nivel) => hijosDe(m, nivel).reduce((suma, h) => suma + hojas(h, nivel + 1), 0) || 1;
  // Con muchas hojas, los círculos se abren para que no se pisen.
  const radio = (nivel) => nivel * Math.max(paso, (hojas(centro, 0) * paso * 0.42) / (VUELTA * Math.max(ultimo, 1)));

  const poner = (m, nivel, desde, hasta, padre, tono) => {
    const angulo = (desde + hasta) / 2;
    const punto = {
      m, nivel, padre, tono, angulo, unico: unica,
      x: Math.cos(angulo) * radio(nivel) * ANCHURA, y: Math.sin(angulo) * radio(nivel),
    };
    puntos.push(punto);
    const hijos = hijosDe(m, nivel);
    const total = hojas(m, nivel);
    const arco = nivel ? Math.min(hasta - desde, 2.2) : hasta - desde;
    let inicio = angulo - arco / 2;
    hijos.forEach((hijo, i) => {
      const parte = (arco * hojas(hijo, nivel + 1)) / total;
      poner(hijo, nivel + 1, inicio, inicio + parte, punto, tono ?? i % TONOS);
      inicio += parte;
    });
  };
  // El primero va a la izquierda, para que dos queden a los lados; si es el único, a la derecha.
  const [primero, ...resto] = hijosDe(centro, 0);
  const giro = resto.length ? (VUELTA * hojas(primero, 1)) / hojas(centro, 0) / 2 : 0;
  poner(centro, 0, -Math.PI - giro, Math.PI - giro, null, null);
  return puntos;
}

/**
 * Dibuja módulos como una constelación. `arbol` es una lista de { nombre, archivos, hijos }.
 * Con `nombres`, los escribe. Según el `tipo`, se ven llenos (traen código) o huecos (solo la estructura).
 */
export function dibujarModulos(arbol, { tipo = "proyecto", nombres = false } = {}) {
  const puntos = colocar(arbol, nombres ? 70 : 46);
  const conNombre = ({ nivel }) => nombres && (puntos.length <= 45 || nivel < 2);
  const radioDe = ({ nivel, unico }) => RADIOS[entre(unico ? nivel : nivel - 1, 0, RADIOS.length - 1)] * (nombres ? 1.15 : 1);

  const xs = puntos.map((p) => p.x);
  const ys = puntos.map((p) => p.y);
  const margen = nombres ? [58, 36] : [30, 28];
  const caja = [Math.min(...xs) - margen[0], Math.min(...ys) - margen[1], Math.max(...xs) + margen[0], Math.max(...ys) + margen[1]];
  // Un tamaño mínimo, para que unos pocos no salgan enormes.
  const minimo = !nombres ? [190, 104] : puntos.length === 1 ? [320, 170] : [520, 250];
  const ancho = Math.max(caja[2] - caja[0], minimo[0]);
  const alto = Math.max(caja[3] - caja[1], minimo[1]);
  const x = (caja[0] + caja[2] - ancho) / 2;
  const y = (caja[1] + caja[3] - alto) / 2;

  const enlace = ({ x: x2, y: y2, padre, angulo, nivel, tono }) => {
    const medio = Math.hypot(padre.x / ANCHURA, padre.y) * 0.5 + Math.hypot(x2 / ANCHURA, y2) * 0.5;
    const trazo = svg("path", {
      class: "lazo", "data-tono": tono, pathLength: 1,
      d: `M${padre.x} ${padre.y}Q${Math.cos(angulo) * medio * ANCHURA} ${Math.sin(angulo) * medio} ${x2} ${y2}`,
    });
    trazo.style.setProperty("--orden", nivel);
    return trazo;
  };
  const modulo = (p) => {
    const r = radioDe(p);
    if (!p.m.nombre && !p.nivel) return svg("circle", { class: "nexo", r: 4 });
    // Un módulo solo lleva sus archivos en órbita.
    const solo = puntos.length === 1 ? Math.min(p.m.archivos, 10) : 0;
    const g = svg("g", { class: "modulo", "data-tono": p.tono },
      svg("title", null, p.m.nombre),
      (p.nivel === 0 || puntos.length === 1) && svg("circle", { class: "halo", r: r * 1.75 }),
      solo > 0 && svg("circle", { class: "orbita", r: r * 1.75 }),
      solo > 0 && satelites(solo, r * 1.75, 3),
      tipo === "plantilla" && svg("circle", { class: "doble", r: r + 4 }),
      svg("circle", { class: "disco", r }),
      conNombre(p) && svg("text", { class: "nombre", y: r + (solo ? 32 : 17) }, acortar(p.m.nombre, 20)));
    g.style.setProperty("--orden", p.nivel);
    return svg("g", { transform: `translate(${p.x} ${p.y})` }, g);
  };
  return svg("svg", { class: "modulos", viewBox: `${x} ${y} ${ancho} ${alto}`, "data-tipo": tipo, "aria-hidden": "true" },
    puntos.filter((p) => p.padre).map(enlace), puntos.map(modulo));
}

/* Bienvenida */

/** Un archivo que va de tu AES al de un amigo, y vuelve. `firmar` cambia tu nombre en el dibujo. */
export function dibujarViaje() {
  const tuyo = svg("text", { class: "nombre", y: 96 }, "Tú");
  const casa = (x, y, r, tono, nombre) => svg("g", { transform: `translate(${x} ${y})`, "data-tono": tono },
    svg("circle", { class: "halo", r: r * 1.5 }), svg("circle", { class: "orbita", r: r * 1.28 }), satelites(4, r * 1.28, 5),
    svg("circle", { class: "disco", r }), nombre);
  const camino = "M-150 70C-110 -90 90 -110 150 -60";
  const archivo = svg("g", { class: "archivo-en-viaje" },
    svg("path", { class: "hoja", d: "M-15-20H7l9 9V20H-15Z" }),
    svg("path", { class: "lineas", d: "M-8-4H9M-8 4H9M-8 12H2" }),
    quieto.matches
      ? svg("animateMotion", { path: camino, keyPoints: "0.5;0.5", keyTimes: "0;1", dur: "1s", fill: "freeze", calcMode: "linear" })
      : svg("animateMotion", {
        path: camino, dur: "7s", repeatCount: "indefinite", calcMode: "spline",
        keyPoints: "0;1;1;0;0", keyTimes: "0;.4;.5;.9;1", keySplines: ".6 0 .2 1;0 0 1 1;.6 0 .2 1;0 0 1 1",
      }));
  const dibujo = svg("svg", { class: "viaje", viewBox: "-270 -190 540 380", "aria-hidden": "true" },
    svg("path", { class: "lazo por-venir", d: camino }),
    casa(-150, 70, 52, "aes", tuyo),
    casa(150, -60, 40, "1", svg("text", { class: "nombre", y: 78 }, "Tu amigo")),
    archivo);
  return { dibujo, firmar: (nombre) => { tuyo.textContent = acortar(nombre.trim(), 16) || "Tú"; } };
}
