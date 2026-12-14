// Mapa de un nivel del entorno: la raíz en el centro y sus módulos en anillos.
// Los que tienen jerarquía propia se dibujan comprimidos, como un sistema en miniatura.

import { svg } from "./dom.js";
import {
  PROGRAMA, ancestrosDe, descendientesDe, enlaceDe, enlaceDentro, enlacePrograma, esUsable, hijosDe, modulos, nodosDe, porId, tonoDe,
} from "./estado.js";

const RADIO_CENTRO = 40;
const PRIMER_ANILLO = 165;
const ENTRE_ANILLOS = 145;
const ARCO_MINIMO = 62; // separación entre vecinos en el anillo de las hojas
const ARCO_HOLGADO = 130; // con menos, las etiquetas vecinas se escalonan
const HUECO_ENTRE_RAMAS = 0.5; // en ranuras
const MARGEN = 44; // aire alrededor de lo encuadrado
const FRANJA_SUPERIOR = 44; // la ocupa la ruta de niveles
const LETRAS_POR_ETIQUETA = 28;
const MAX_SATELITES = 8;
const SEPARACION_ORBITA = 16;
const ZOOM_MINIMO = 0.2;
const ZOOM_MAXIMO = 2.5;
const ZOOM_AL_ENCUADRAR = 1.4;

const movimientoReducido = matchMedia("(prefers-reduced-motion: reduce)");
const sinAnimar = () => movimientoReducido.matches || document.hidden;
const esperar = (ms) => new Promise((resolver) => setTimeout(resolver, ms));
const entre = (valor, minimo, maximo) => Math.min(Math.max(valor, minimo), maximo);
const recortar = (texto, letras = LETRAS_POR_ETIQUETA) =>
  texto.length > letras ? `${texto.slice(0, letras - 1).trimEnd()}…` : texto;
const polar = (angulo, radio) => ({ x: Math.cos(angulo) * radio, y: Math.sin(angulo) * radio });
const radioDeDisco = (nivel) => [RADIO_CENTRO + SEPARACION_ORBITA, 20][nivel] ?? 11;

/** Lo que se ve en un mapa: se baja por los hijos hasta topar con otra jerarquía propia. */
const visiblesEn = (raiz) => nodosDe(raiz).flatMap((m) => [m, ...(m.jerarquia ? [] : visiblesEn(m.id))]);

/** Reparte los módulos en círculo: cada hoja ocupa una ranura y cada padre se centra en las suyas. */
function distribuir(visibles, raiz) {
  const hijos = Map.groupBy(visibles, (modulo) => modulo.padre);
  const contarHojas = (id) =>
    (hijos.get(id) ?? []).reduce((suma, hijo) => suma + contarHojas(hijo.id), 0) || 1;
  const contarAnillos = (id) =>
    Math.max(0, ...(hijos.get(id) ?? []).map((hijo) => 1 + contarAnillos(hijo.id)));

  const ramas = hijos.get(raiz) ?? [];
  const anillos = contarAnillos(raiz);
  const ranuras = ramas.reduce((suma, m) => suma + contarHojas(m.id) + HUECO_ENTRE_RAMAS, 0);
  const paso = (2 * Math.PI) / ranuras;
  // Con un solo anillo, es el primero el que debe dar cabida a todas las hojas.
  const anilloDeHojas = PRIMER_ANILLO + (anillos > 1 ? ENTRE_ANILLOS : 0);
  const escala = Math.max(1, (ranuras * ARCO_MINIMO) / (2 * Math.PI * anilloDeHojas));
  const radioDe = (nivel) => (PRIMER_ANILLO + (nivel - 1) * ENTRE_ANILLOS) * escala;

  const posiciones = new Map();
  let hojas = 0;
  // La primera rama queda centrada arriba.
  let cursor = ramas.length ? -Math.PI / 2 - (contarHojas(ramas[0].id) * paso) / 2 : 0;

  const colocar = (modulo, nivel) => {
    const propios = hijos.get(modulo.id) ?? [];
    const radio = radioDe(nivel);
    let angulo;
    let apretada = false;
    if (propios.length) {
      const angulos = propios.map((hijo) => colocar(hijo, nivel + 1));
      angulo = (angulos[0] + angulos.at(-1)) / 2;
    } else {
      angulo = cursor + paso / 2;
      cursor += paso;
      hojas += 1;
      apretada = paso * radio < ARCO_HOLGADO;
    }
    posiciones.set(modulo.id, {
      ...polar(angulo, radio), angulo, radio, nivel, apretada,
      alterna: hojas % 2 === 0,
      esPadre: propios.length > 0,
    });
    return angulo;
  };
  for (const rama of ramas) {
    colocar(rama, 1);
    cursor += paso * HUECO_ENTRE_RAMAS;
  }
  return { posiciones, radios: Array.from({ length: anillos }, (_, i) => radioDe(i + 1)) };
}

function trazarEnlace(padre, hijo) {
  if (!padre) return `M0 0L${hijo.x} ${hijo.y}`;
  const medio = (padre.radio + hijo.radio) / 2;
  const a = polar(padre.angulo, medio);
  const b = polar(hijo.angulo, medio);
  return `M${padre.x} ${padre.y}C${a.x} ${a.y} ${b.x} ${b.y} ${hijo.x} ${hijo.y}`;
}

/** Curva que se aparta del centro y termina en el borde del disco de destino. */
function trazarDependencia(origen, destino) {
  const dx = destino.x - origen.x;
  const dy = destino.y - origen.y;
  const largo = Math.hypot(dx, dy) || 1;
  const desvio = entre(largo * 0.18, 24, 90);
  const control = {
    x: (origen.x + destino.x) / 2 - (dy / largo) * desvio,
    y: (origen.y + destino.y) / 2 + (dx / largo) * desvio,
  };
  const llegada = Math.hypot(destino.x - control.x, destino.y - control.y) || 1;
  const recorte = (radioDeDisco(destino.nivel) + 8) / llegada;
  const x = destino.x - (destino.x - control.x) * recorte;
  const y = destino.y - (destino.y - control.y) * recorte;
  return `M${origen.x} ${origen.y}Q${control.x} ${control.y} ${x} ${y}`;
}

/** Las hojas llevan la etiqueta hacia fuera; los padres, al lado, para no pisar sus enlaces. */
function situarEtiqueta({ angulo, apretada, alterna, esPadre }, separacion) {
  let { x, y } = polar(angulo, 1);
  if (esPadre) {
    [x, y] = [-y, x];
    if (y > 0.01 || (Math.abs(y) <= 0.01 && x < 0)) [x, y] = [-x, -y];
    // Encima y algo hacia fuera, salvo que el enlace suba casi en vertical.
    if (Math.abs(x) < 0.9) return { x: x * 30, y: -(separacion + 10), "text-anchor": "middle" };
  }
  if (Math.abs(x) < 0.35) {
    // Muy juntas, se abren en abanico y alternan dos alturas.
    const altura = separacion + (apretada && alterna ? 28 : 8);
    return { x: apretada ? x * 120 : 0, y: Math.sign(y) * altura, "text-anchor": "middle" };
  }
  return {
    x: Math.sign(x) * separacion,
    y: esPadre ? y * separacion : 0,
    "text-anchor": x > 0 ? "start" : "end",
  };
}

/** Un disco con sus hijos en órbita: el módulo es un mapa al que se puede entrar. */
function dibujarSatelites(modulo, radio) {
  const hijos = hijosDe(modulo.id).slice(0, MAX_SATELITES);
  const orbita = radio + SEPARACION_ORBITA;
  return [
    svg("circle", { class: "orbita-propia", r: orbita }),
    svg("g", { class: "satelites" }, hijos.map((hijo, i) => {
      const { x, y } = polar(-Math.PI / 2 + (i * 2 * Math.PI) / hijos.length, orbita);
      const roto = [hijo, ...descendientesDe(hijo.id)].some((m) => m.estado === "error");
      return svg("circle", { class: roto ? "satelite roto" : "satelite", "data-tono": tonoDe(hijo.id), cx: x, cy: y, r: 4 });
    })),
  ];
}

function dibujarNodo(modulo, posicion) {
  const radio = radioDeDisco(posicion.nivel);
  const separacion = radio + (posicion.nivel === 1 ? 18 : 14) + (modulo.jerarquia ? 12 : 0);
  const dentro = descendientesDe(modulo.id).length;
  const contenido = modulo.jerarquia ? `, jerarquía propia con ${dentro} ${dentro === 1 ? "módulo" : "módulos"}` : "";

  return svg("a", {
    class: "nodo",
    href: enlaceDe(modulo.id),
    transform: `translate(${posicion.x} ${posicion.y})`,
    "data-id": modulo.id,
    "data-tono": tonoDe(modulo.id),
    "data-nivel": posicion.nivel === 1 ? "principal" : "hijo",
    "data-estado": modulo.estado,
    "aria-label": `${modulo.nombre}, ${modulo.estado}${contenido}${esUsable(modulo) ? ", con interfaz" : ""}`,
    ondblclick: (modulo.jerarquia || esUsable(modulo)) && (() => {
      location.hash = modulo.jerarquia ? enlaceDentro(modulo.id) : enlacePrograma(modulo.id);
    }),
  },
    svg("circle", { class: "halo", r: modulo.jerarquia ? radio + 24 : radio + 9 }),
    modulo.jerarquia && dibujarSatelites(modulo, radio),
    svg("circle", { class: "disco", r: radio }),
    modulo.estado === "error" && svg("text", { class: "marca-error", y: 1 }, "!"),
    // El triángulo dice que tiene interfaz: se puede abrir.
    modulo.estado === "activo" && esUsable(modulo)
      && svg("path", { class: "marca-uso", d: "M-.3 -.45L.5 0L-.3 .45Z", transform: `scale(${Math.min(radio, 20)})` }),
    svg("text", situarEtiqueta(posicion, separacion), recortar(modulo.nombre)));
}

/** En el mapa principal, el centro es el programa AES; en los demás, su raíz, y sirve para salir. */
function dibujarCentro(raiz) {
  const disco = svg("circle", { class: "disco", r: RADIO_CENTRO });
  if (!raiz && !porId.has(PROGRAMA)) {
    return svg("g", { class: "centro" }, disco, svg("text", { y: 1, "font-size": 21 }, "AES"));
  }
  if (!raiz) {
    return svg("a", { class: "centro programa", href: enlacePrograma(), "aria-label": "Abrir el programa AES" },
      svg("title", null, "Abrir el programa AES"),
      svg("circle", { class: "halo", r: RADIO_CENTRO + SEPARACION_ORBITA + 8 }),
      dibujarSatelites(porId.get(PROGRAMA), RADIO_CENTRO),
      disco,
      svg("text", { y: -5, "font-size": 21 }, "AES"),
      svg("text", { y: 14, "font-size": 10.5 }, "Abrir"));
  }
  const salir = `Salir de ${porId.get(raiz).nombre}`;
  const palabras = porId.get(raiz).nombre.split(/\s+/).slice(0, 3).map((palabra) => recortar(palabra, 12));
  const cuerpo = entre(128 / Math.max(...palabras.map((p) => p.length)), 10, 21 - palabras.length * 2);
  return svg("a", { class: "centro", href: enlaceDe(raiz), "data-tono": tonoDe(raiz), "aria-label": salir },
    svg("title", null, salir),
    disco,
    svg("text", { "font-size": cuerpo }, palabras.map((palabra, i) =>
      svg("tspan", { x: 0, y: 1 + (i - (palabras.length - 1) / 2) * cuerpo * 1.1 }, palabra))));
}

export function crearMapa(lienzo) {
  const capa = svg("g");
  lienzo.append(
    svg("defs", null,
      svg("marker", { id: "flecha", viewBox: "0 0 8 8", refX: 6, refY: 4, markerWidth: 6, markerHeight: 6, orient: "auto" },
        svg("path", { class: "flecha", d: "M0 0 8 4 0 8Z" }))),
    capa,
  );

  let vista = { raiz: null, id: null, ocupado: 0 };
  let pintada; // raíz del mapa que hay dibujado ahora mismo
  let visibles = [];
  let posiciones = new Map();
  let dependencias = [];

  /* Cámara: (x, y) es el punto del mapa que cae en (cx, cy) de la pantalla, a escala k. */

  let camara = { x: 0, y: 0, k: 1, cx: 0, cy: 0 };
  let fotograma = 0;

  const aplicar = () =>
    capa.setAttribute("transform",
      `translate(${camara.cx} ${camara.cy}) scale(${camara.k}) translate(${-camara.x} ${-camara.y})`);

  function volar(destino, duracion = 700) {
    cancelAnimationFrame(fotograma);
    if (sinAnimar() || !duracion) {
      camara = destino;
      return aplicar();
    }
    const origen = camara;
    const inicio = performance.now();
    const avanzar = (ahora) => {
      const t = entre((ahora - inicio) / duracion, 0, 1);
      const suave = 1 - (1 - t) ** 4;
      camara = Object.fromEntries(
        Object.keys(destino).map((clave) => [clave, origen[clave] + (destino[clave] - origen[clave]) * suave]),
      );
      aplicar();
      if (t < 1) fotograma = requestAnimationFrame(avanzar);
    };
    fotograma = requestAnimationFrame(avanzar);
  }

  /** Qué se encuadra: el módulo, sus descendientes y su padre; sin módulo, todo. */
  function cajasVisibles() {
    const { id } = vista;
    const padre = porId.get(id)?.padre;
    const cajas = [...capa.querySelectorAll(".nodo")]
      .filter(({ dataset }) => !id || [id, padre].includes(dataset.id) || dataset.id.startsWith(`${id}.`))
      .map((nodo) => {
        const { x, y } = posiciones.get(nodo.dataset.id);
        const caja = nodo.getBBox(); // incluye la etiqueta, mida lo que mida
        return { x1: x + caja.x, x2: x + caja.x + caja.width, y1: y + caja.y, y2: y + caja.y + caja.height };
      });
    if (!id || !cajas.length) cajas.push({ x1: -RADIO_CENTRO, x2: RADIO_CENTRO, y1: -RADIO_CENTRO, y2: RADIO_CENTRO });
    return cajas;
  }

  function encuadre() {
    const { width, height } = lienzo.getBoundingClientRect();
    if (!width || !height) return camara;
    const ancho = width - vista.ocupado;
    const alto = height - FRANJA_SUPERIOR;
    const cajas = cajasVisibles();
    const izquierda = Math.min(...cajas.map((c) => c.x1));
    const derecha = Math.max(...cajas.map((c) => c.x2));
    const arriba = Math.min(...cajas.map((c) => c.y1));
    const abajo = Math.max(...cajas.map((c) => c.y2));
    const k = Math.min(ancho / (derecha - izquierda + 2 * MARGEN), alto / (abajo - arriba + 2 * MARGEN));
    return {
      x: (izquierda + derecha) / 2,
      y: (arriba + abajo) / 2,
      k: entre(k, ZOOM_MINIMO, ZOOM_AL_ENCUADRAR),
      cx: ancho / 2,
      cy: FRANJA_SUPERIOR + alto / 2,
    };
  }

  function escalar(factor, cx, cy, duracion) {
    const k = entre(camara.k * factor, ZOOM_MINIMO, ZOOM_MAXIMO);
    // El punto bajo (cx, cy) no se mueve al cambiar la escala.
    volar({
      k, cx, cy,
      x: camara.x + (cx - camara.cx) / camara.k,
      y: camara.y + (cy - camara.cy) / camara.k,
    }, duracion);
  }

  /* Dibujo */

  /** Quién representa a un módulo en este mapa: él mismo o el nodo comprimido que lo contiene. */
  const representante = (id) => [...ancestrosDe(id), id].findLast((otro) => posiciones.has(otro));

  function reunirDependencias() {
    const pares = new Map();
    for (const modulo of modulos) {
      for (const requerido of modulo.requiere) {
        const de = representante(modulo.id);
        const a = porId.has(requerido) && representante(requerido);
        if (de && a && de !== a) pares.set(`${de} ${a}`, { de, a });
      }
    }
    return [...pares.values()];
  }

  function pintar() {
    const { raiz } = vista;
    const anteriores = pintada === raiz ? posiciones : null;
    visibles = visiblesEn(raiz);
    const distribucion = distribuir(visibles, raiz);
    posiciones = distribucion.posiciones;
    if (!raiz && porId.has(PROGRAMA)) posiciones.set(PROGRAMA, { x: 0, y: 0, radio: 0, nivel: 0 });
    dependencias = reunirDependencias();

    const nodos = visibles.map((m) => dibujarNodo(m, posiciones.get(m.id)));
    capa.replaceChildren(
      ...distribucion.radios.map((r) => svg("circle", { class: "anillo", r })),
      ...visibles.map((m) => svg("path", {
        class: "enlace",
        d: trazarEnlace(posiciones.get(m.padre), posiciones.get(m.id)),
        "data-tono": tonoDe(m.id),
        "data-ids": m.id,
      })),
      ...dependencias.map(({ de, a }) => svg("path", {
        class: "dependencia",
        d: trazarDependencia(posiciones.get(de), posiciones.get(a)),
        "marker-end": "url(#flecha)",
        "data-ids": `${de} ${a}`,
      })),
      dibujarCentro(raiz),
      ...nodos,
    );

    // Los que no estaban salen de su padre, si ya se veía, o del centro.
    if (!sinAnimar() && (anteriores || pintada === undefined)) {
      for (const nodo of nodos.filter((n) => !anteriores?.has(n.dataset.id))) {
        const { x, y, nivel } = posiciones.get(nodo.dataset.id);
        const padre = anteriores?.get(porId.get(nodo.dataset.id).padre) ?? { x: 0, y: 0 };
        nodo.animate(
          [{ transform: `translate(${padre.x}px, ${padre.y}px) scale(0)` }, { transform: `translate(${x}px, ${y}px) scale(1)` }],
          { duration: 800, delay: (nivel - 1) * 110, easing: "cubic-bezier(.22, 1, .36, 1)", fill: "backwards" },
        );
      }
    }
    pintada = raiz;
  }

  function resaltar() {
    const { id } = vista;
    const relacionados = new Set(
      visibles.map((m) => m.id).filter((otro) => otro === id || otro.startsWith(`${id}.`) || id?.startsWith(`${otro}.`)),
    );
    for (const { de, a } of dependencias) {
      if (de === id) relacionados.add(a);
      if (a === id) relacionados.add(de);
    }
    for (const nodo of capa.querySelectorAll(".nodo")) {
      nodo.classList.toggle("atenuado", id !== null && !relacionados.has(nodo.dataset.id));
      if (nodo.dataset.id === id) nodo.setAttribute("aria-current", "page");
      else nodo.removeAttribute("aria-current");
    }
    for (const linea of capa.querySelectorAll("[data-ids]")) {
      const ids = linea.dataset.ids.split(" ");
      const visible = linea.classList.contains("dependencia") ? ids.includes(id) : relacionados.has(ids[0]);
      linea.classList.toggle("atenuado", id !== null && !visible);
    }
  }

  /* Cambios de vista */

  let viaje = 0;
  let opacidad;
  function velar(final, duracion) {
    const actual = getComputedStyle(capa).opacity;
    opacidad?.cancel();
    opacidad = capa.animate([{ opacity: actual }, { opacity: final }], { duration: duracion, fill: "forwards" });
  }

  /**
   * Muestra el mapa de `raiz` con `id` seleccionado. `ocupado` es el ancho que tapa el
   * panel por la derecha. Con `repintar`, se dibuja de nuevo aunque el mapa sea el mismo.
   */
  function mostrar(nueva, { duracion, repintar = false } = {}) {
    vista = nueva;
    const otroMapa = pintada !== nueva.raiz;
    if (otroMapa && pintada !== undefined && !sinAnimar() && duracion !== 0) return viajar();
    if (otroMapa || repintar) {
      viaje += 1; // anula el que estuviera a medias
      velar(1, 0);
      pintar();
    }
    resaltar();
    volar(encuadre(), duracion);
  }

  /** Entrar acerca la cámara hasta atravesar el nodo; salir, la aleja hasta verlo desde fuera. */
  async function viajar() {
    const turno = ++viaje;
    const origen = pintada;
    const entrada = posiciones.get(vista.raiz);
    volar(entrada ? { ...camara, x: entrada.x, y: entrada.y, k: camara.k * 4 } : { ...camara, k: camara.k * 0.4 }, 420);
    velar(0, 260);
    await esperar(270);
    if (turno !== viaje) return;

    pintar();
    resaltar();
    const destino = encuadre();
    const salida = origen && posiciones.get(representante(origen));
    cancelAnimationFrame(fotograma);
    camara = salida ? { ...destino, x: salida.x, y: salida.y, k: destino.k * 3.5 } : { ...destino, k: destino.k * 0.4 };
    aplicar();
    velar(1, 320);
    volar(destino, 800);
  }

  /** Onda desde el centro: el entorno se ha vuelto a iniciar. */
  function onda() {
    if (sinAnimar()) return;
    const alcance = Math.max(PRIMER_ANILLO, ...[...posiciones.values()].map((p) => p.radio)) + 60;
    const circulo = svg("circle", { class: "onda", r: RADIO_CENTRO });
    capa.prepend(circulo);
    circulo.animate(
      [{ r: `${RADIO_CENTRO}px`, opacity: 0.7 }, { r: `${alcance}px`, opacity: 0 }],
      { duration: 1100, easing: "cubic-bezier(.22, 1, .36, 1)" },
    ).finished.finally(() => circulo.remove());
  }

  /* Arrastre y rueda */

  // El arrastre solo empieza pasados unos píxeles, para no robar los clics.
  let agarre = null;
  let arrastrado = false;
  lienzo.addEventListener("pointerdown", (evento) => {
    if (evento.button !== 0) return;
    agarre = { x: evento.clientX, y: evento.clientY, cx: camara.cx, cy: camara.cy };
    arrastrado = false;
  });
  lienzo.addEventListener("pointermove", (evento) => {
    if (!agarre) return;
    const dx = evento.clientX - agarre.x;
    const dy = evento.clientY - agarre.y;
    if (!arrastrado) {
      if (Math.hypot(dx, dy) < 5) return;
      arrastrado = true;
      cancelAnimationFrame(fotograma);
      agarre = { x: evento.clientX, y: evento.clientY, cx: camara.cx, cy: camara.cy };
      lienzo.setPointerCapture(evento.pointerId);
      lienzo.classList.add("arrastrando");
      return;
    }
    camara = { ...camara, cx: agarre.cx + dx, cy: agarre.cy + dy };
    aplicar();
  });
  const soltar = () => {
    agarre = null;
    lienzo.classList.remove("arrastrando");
  };
  lienzo.addEventListener("pointerup", soltar);
  lienzo.addEventListener("pointercancel", soltar);
  lienzo.addEventListener("click", (evento) => {
    if (arrastrado) evento.preventDefault();
  }, true);
  lienzo.addEventListener("dragstart", (evento) => evento.preventDefault());

  lienzo.addEventListener("wheel", (evento) => {
    evento.preventDefault();
    const { left, top } = lienzo.getBoundingClientRect();
    escalar(Math.exp(-entre(evento.deltaY, -120, 120) * 0.0022), evento.clientX - left, evento.clientY - top, 0);
  }, { passive: false });

  return {
    mostrar,
    onda,
    encuadrar: () => volar(encuadre()),
    acercar(factor) {
      const { width, height } = lienzo.getBoundingClientRect();
      escalar(factor, (width - vista.ocupado) / 2, height / 2, 250);
    },
  };
}
