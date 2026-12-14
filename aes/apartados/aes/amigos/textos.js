// Cómo se dicen las cosas en Amigos.

export const TIPOS = {
  proyecto: {
    nombre: "Proyecto",
    explicacion: "Módulos con su código, para usarlos tal cual.",
  },
  plantilla: {
    nombre: "Plantilla",
    explicacion: "Un módulo con su código, para crear otros a partir de él.",
  },
  estructura: {
    nombre: "Estructura",
    explicacion: "Nombres y jerarquía. Tu código no sale de aquí.",
  },
};

export const cuantos = (n, uno, varios) => `${n.toLocaleString("es")} ${n === 1 ? uno : varios}`;

const decimal = (n) => n.toLocaleString("es", { maximumFractionDigits: 1 });
export const tamano = (bytes) =>
  (bytes < 1024 ? cuantos(bytes, "byte", "bytes")
    : bytes < 1024 * 1024 ? `${decimal(bytes / 1024)} KB` : `${decimal(bytes / 1024 / 1024)} MB`);

/** "3 módulos, 5 archivos, 12 KB" */
export const resumir = ({ modulos, archivos, bytes }) => [
  cuantos(modulos, "módulo", "módulos"),
  archivos > 0 && cuantos(archivos, "archivo", "archivos"),
  archivos > 0 && tamano(bytes),
].filter(Boolean).join(", ");

export const enumerar = (textos) => new Intl.ListFormat("es", { type: "conjunction" }).format(textos);

export function cuando(iso) {
  const fecha = new Date(iso);
  const ahora = new Date();
  const hora = { hour: "2-digit", minute: "2-digit" };
  if (fecha.toDateString() === ahora.toDateString()) return fecha.toLocaleTimeString("es", hora);
  const dia = { day: "numeric", month: "short", ...(fecha.getFullYear() !== ahora.getFullYear() && { year: "numeric" }) };
  return fecha.toLocaleString("es", { ...dia, ...hora });
}

export const hora = (iso) => new Date(iso).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });

/** "Hoy", "Ayer" o "lunes, 2 de marzo" */
export function dia(iso) {
  const fecha = new Date(iso);
  const hoy = new Date();
  const ayer = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() - 1);
  if (fecha.toDateString() === hoy.toDateString()) return "Hoy";
  if (fecha.toDateString() === ayer.toDateString()) return "Ayer";
  const texto = fecha.toLocaleDateString("es", {
    weekday: "long", day: "numeric", month: "long", ...(fecha.getFullYear() !== hoy.getFullYear() && { year: "numeric" }),
  });
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}
