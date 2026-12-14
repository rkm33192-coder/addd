// Confirmación para borrar un módulo o quitarle su proyecto: dice qué se lleva por delante.

import { el, rellenar } from "./dom.js";
import { descendientesDe, modulos, porId } from "./estado.js";

const enumerar = new Intl.ListFormat("es", { type: "conjunction" });

/** Los que dejarán de funcionar: necesitan algo de lo borrado, o a otro que también cae. */
function afectadosPor(rama) {
  const caidos = new Set(rama);
  const cae = (m) => !caidos.has(m.id) && (caidos.has(m.padre) || m.requiere.some((otro) => caidos.has(otro)));
  for (let nuevos; (nuevos = modulos.filter(cae)).length;) nuevos.forEach((m) => caidos.add(m.id));
  return modulos.filter((m) => caidos.has(m.id) && !rama.has(m.id) && m.estado === "activo");
}

export function crearBorrado(ventana, { borrar, quitarProyecto, haySinGuardar }) {
  let confirmar = null;

  ventana.querySelector("form").addEventListener("submit", (evento) => {
    evento.preventDefault();
    ventana.close();
    confirmar();
  });
  ventana.querySelector("[type=button]").addEventListener("click", () => ventana.close());

  function preguntar(titulo, boton, consecuencias, hacer) {
    confirmar = hacer;
    ventana.querySelector("h2").textContent = titulo;
    ventana.querySelector("[type=submit]").textContent = boton;
    rellenar(ventana.querySelector(".consecuencias"), ...consecuencias);
    ventana.showModal();
  }
  const sinGuardar = (id) => haySinGuardar(id) && el("p", { class: "aviso-grave" }, "Tiene código sin guardar, que se perderá.");

  function preguntarModulo(id) {
    const { nombre } = porId.get(id);
    const dentro = descendientesDe(id);
    const rama = new Set([id, ...dentro.map((m) => m.id)]);
    const afectados = afectadosPor(rama);

    preguntar(`¿Borrar ${nombre}?`, "Borrar", [
      dentro.length === 1 && el("p", null, "También se borrará el módulo que contiene."),
      dentro.length > 1 && el("p", null, `También se borrarán los ${dentro.length} módulos que contiene.`),
      afectados.length > 0 && el("p", { class: "aviso-grave" },
        afectados.length === 1 ? "Dejará de funcionar, porque lo necesita: " : "Dejarán de funcionar, porque lo necesitan: ",
        `${enumerar.format(afectados.map((m) => m.nombre))}.`),
      porId.get(id).pieza && el("p", null, "El programa del que forma parte se quedará sin ese código."),
      sinGuardar(id),
      el("p", null, "La carpeta irá a la papelera de reciclaje, por si quieres recuperarla."),
    ], () => borrar(id));
  }

  function preguntarProyecto(id) {
    const { nombre, proyecto } = porId.get(id);
    preguntar(`¿Quitar el proyecto de ${nombre}?`, "Quitar", [
      el("p", null, "El nodo se queda, con su código y sus submódulos."),
      proyecto.repartido && el("p", null, "Se irán también los nodos en los que está repartido."),
      sinGuardar(id),
      el("p", null, "Los archivos irán a la papelera de reciclaje, por si quieres recuperarlos."),
    ], () => quitarProyecto(id));
  }

  return { preguntarModulo, preguntarProyecto };
}
