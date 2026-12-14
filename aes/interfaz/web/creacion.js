// Formulario para crear un módulo en cualquier punto del árbol.

import { el } from "./dom.js";
import { PROGRAMA, porId, enlaceDe, enlacePrograma, esFuncion, leerDireccion, modulos, pedir, rutaVisible } from "./estado.js";
import { sinAcentos } from "./paleta.js";

/** "Álgebra lineal" → "algebra_lineal". Python no admite que empiece por un número. */
export const aCarpeta = (nombre) =>
  sinAcentos(nombre).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(?=\d)/, "m_");

export function crearFormulario(ventana, { recibir, avisar }) {
  const formulario = ventana.querySelector("form");
  const error = formulario.querySelector("[role=alert]");
  const enviar = formulario.querySelector("[type=submit]");
  const campos = formulario.elements;
  let carpetaManual = false;
  let jerarquiaManual = false;
  let vecino = null; // el nodo seleccionado: lo nuevo puede ir a su lado o dentro de él

  campos.nombre.addEventListener("input", () => {
    if (!carpetaManual) campos.carpeta.value = aCarpeta(campos.nombre.value);
  });
  campos.carpeta.addEventListener("input", () => { carpetaManual = campos.carpeta.value !== ""; });

  // Los apartados suelen crecer: salvo que se diga otra cosa, nacen con su propio mapa.
  const sugerirJerarquia = () => {
    if (!jerarquiaManual) campos.jerarquia.checked = campos.padre.value === "";
  };
  const alElegirPadre = () => {
    sugerirJerarquia();
    const sitio = vecino && { [vecino.padre ?? ""]: "lado", [vecino.id]: "dentro" }[campos.padre.value];
    for (const opcion of campos.junto) opcion.checked = opcion.value === sitio;
    const enPrograma = campos.padre.value === PROGRAMA || esFuncion(campos.padre.value);
    ventana.querySelector("h2").textContent = enPrograma ? "Nueva función" : "Nuevo módulo";
    enviar.textContent = enPrograma ? "Crear función" : "Crear módulo";
    ventana.querySelector("#ayuda-jerarquia").textContent =
      enPrograma ? "(un grupo para otras funciones)" : "(un mapa dentro del módulo)";
  };
  campos.padre.addEventListener("change", alElegirPadre);
  for (const opcion of campos.junto) {
    opcion.addEventListener("change", () => {
      campos.padre.value = opcion.value === "lado" ? vecino.padre ?? "" : vecino.id;
      alElegirPadre();
    });
  }
  campos.jerarquia.addEventListener("change", () => { jerarquiaManual = true; });

  formulario.addEventListener("submit", async (evento) => {
    evento.preventDefault();
    const nombre = campos.nombre.value.trim();
    const carpeta = campos.carpeta.value.trim();
    if (!nombre || !carpeta) {
      error.textContent = nombre ? "Escribe un nombre para la carpeta." : "Escribe un nombre para el módulo.";
      (nombre ? campos.carpeta : campos.nombre).focus();
      return;
    }
    const id = [campos.padre.value, carpeta].filter(Boolean).join(".");
    enviar.disabled = true;
    error.textContent = "";
    try {
      const datos = await pedir("/api/modulos", {
        id,
        nombre,
        descripcion: campos.descripcion.value.trim(),
        jerarquia: campos.jerarquia.checked ? "si" : "no",
      });
      ventana.close();
      recibir(datos);
      // Lo creado desde el programa se abre en el programa.
      location.hash = leerDireccion().programa && esFuncion(id) ? enlacePrograma(id) : enlaceDe(id);
      avisar(esFuncion(id) ? "Función creada" : "Módulo creado");
    } catch (fallo) {
      error.textContent = fallo.message;
    } finally {
      enviar.disabled = false;
    }
  });

  /**
   * Abre el formulario con `padre` ya elegido; null crea un apartado. Con `alLadoDe`, el padre
   * es el de ese módulo, y se pregunta si lo nuevo va a su lado o dentro de él.
   */
  return function abrir(padre, alLadoDe = null) {
    vecino = porId.get(alLadoDe) ?? null;
    if (vecino) padre = vecino.padre;
    formulario.reset();
    carpetaManual = jerarquiaManual = false;
    error.textContent = "";
    campos.padre.replaceChildren(
      el("option", { value: "" }, "AES: será un apartado nuevo"),
      ...modulos.map((m) => el("option", { value: m.id }, rutaVisible(m.id))));
    campos.padre.value = padre ?? "";
    ventana.querySelector("#sitio").hidden = !vecino;
    if (vecino) {
      const [lado, dentro] = ventana.querySelectorAll("#sitio span");
      lado.textContent = `Al lado de ${vecino.nombre}`;
      dentro.textContent = `Dentro de ${vecino.nombre}`;
    }
    alElegirPadre();
    ventana.showModal();
  };
}
