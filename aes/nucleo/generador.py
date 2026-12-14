"""Crea en disco el esqueleto de un módulo nuevo."""

from __future__ import annotations

import keyword
import re
from pathlib import Path

from .funciones import PROGRAMA
from .modulo import ErrorModulo

PLANTILLA = '''\
from aes.nucleo import Modulo


class {clase}(Modulo):
    nombre = {nombre!r}
    descripcion = {descripcion!r}
'''
CON_JERARQUIA = "    jerarquia = True\n"
FUNCION = '''
    # Cada parámetro es un campo en el programa; lo que se devuelve, el resultado.
    def ejecutar(self, texto: str = ''):
        return texto
'''
INTERFAZ = '''\
// La interfaz de este nodo: lo que se añada a `contenedor` es lo que se ve al abrirlo.
//
// Para usar su código de Python, marca un método de su clase con @accion y llámalo:
//   const total = await aes.llamar("sumar", { a: 2, b: 3 });
// `aes` trae además avisar(texto) y cabecera, un hueco junto al título para botones.

import { el } from "/dom.js";

export default function montar(contenedor, aes) {
  let veces = 0;
  const cuenta = el("output", { class: "cuenta" }, "0");

  contenedor.append(
    el("div", { class: "inicio" },
      cuenta,
      el("button", {
        class: "boton principal",
        type: "button",
        onclick() {
          veces += 1;
          cuenta.textContent = veces;
        },
      }, "Sumar uno")),
  );
}
'''
ESTILO = '''\
.inicio { display: grid; place-content: center; justify-items: center; gap: 20px; height: 100%; }
.cuenta { font: 600 96px/1 var(--titulo); color: var(--tono); }
'''


def crear_interfaz(carpeta: Path) -> None:
    """Da a un módulo una interfaz propia con la que empezar."""
    archivo, estilo = carpeta / "interfaz.js", carpeta / "interfaz.css"
    if archivo.exists():
        raise ErrorModulo("este módulo ya tiene su propia interfaz")
    archivo.write_text(INTERFAZ, encoding="utf-8", newline="\n")
    if not estilo.exists():
        estilo.write_text(ESTILO, encoding="utf-8", newline="\n")


def crear_modulo(
    raiz: Path,
    id: str,
    nombre: str | None = None,
    descripcion: str = "Sin definir",
    jerarquia: bool = False,
) -> Path:
    """Crea el módulo `id` bajo `raiz` y devuelve la ruta de su `__init__.py`.

    Un id sin puntos crea un apartado; con puntos, un submódulo del anterior.
    """
    carpeta = carpeta_libre(raiz, id)
    carpeta.mkdir()
    archivo = carpeta / "__init__.py"
    archivo.write_text(esqueleto(id, nombre, descripcion, jerarquia), encoding="utf-8", newline="\n")
    return archivo


def carpeta_libre(raiz: Path, id: str) -> Path:
    """La carpeta que le toca a un módulo nuevo, si el id es válido y no está ocupado."""
    partes = id.split(".")
    for parte in partes:
        if not re.fullmatch(r"[a-z][a-z0-9_]*", parte) or keyword.iskeyword(parte):
            raise ErrorModulo(
                f"'{parte}' no es un nombre válido: usa minúsculas sin acentos, números y '_'"
            )

    padre = raiz.joinpath(*partes[:-1])
    if not (padre / "__init__.py").is_file():
        raise ErrorModulo(f"no existe '{'.'.join(partes[:-1])}'; créalo primero")
    carpeta = padre / partes[-1]
    if carpeta.exists():
        raise ErrorModulo(f"ya existe '{id}'")
    return carpeta


def esqueleto(
    id: str, nombre: str | None = None, descripcion: str = "Sin definir", jerarquia: bool = False
) -> str:
    """El código con el que nace un módulo."""
    partes = id.split(".")
    clase = partes[-1].title().replace("_", "")
    texto = PLANTILLA.format(
        clase=f"{clase}_" if keyword.iskeyword(clase) else clase,  # None, True y False
        nombre=nombre or partes[-1].replace("_", " ").capitalize(),
        descripcion=descripcion,
    )
    if jerarquia:
        texto += CON_JERARQUIA
    # En el programa, lo que nace con su propia jerarquía es un grupo de funciones.
    if partes[0] == PROGRAMA and len(partes) > 1 and not jerarquia:
        texto += FUNCION
    return texto
