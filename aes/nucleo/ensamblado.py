"""Reparte el código de un proyecto entre nodos y lo vuelve a juntar.

Una función repartida vive en el `pieza.py` de su nodo, y en el archivo del que salió
queda una marca en su lugar:

    pass  # nodo: calcular

Al ejecutar, cada marca se sustituye por el código de su nodo. Así el programa es el
mismo que antes de repartirlo: comparte variables globales, orden y todo lo demás.
"""

from __future__ import annotations

import ast
import keyword
import re
import unicodedata
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import Path

PIEZA = "pieza.py"
MARCA = re.compile(r"([ \t]*)pass  # nodo: ([\w/]+)[ \t]*")


@dataclass
class Pieza:
    """Un trozo de código que será un nodo, con los que salgan de él."""

    ruta: str  # carpetas desde el nodo del proyecto: "juego/mover"
    nombre: str
    clase: str  # funcion, clase, metodo o archivo
    texto: str
    descripcion: str
    hijas: list[Pieza] = field(default_factory=list)

    def describir(self) -> dict:
        return {"nombre": self.nombre, "clase": self.clase, "hijos": [h.describir() for h in self.hijas]}


# Juntar


def ensamblar(nodo: Path, archivo: Path) -> tuple[str, list[tuple[Path, int]]]:
    """El código completo de `archivo` y, para cada una de sus líneas, de dónde sale."""
    lineas, origenes = [], []
    for linea, origen in _unir(nodo, archivo, "", ()):
        lineas.append(linea)
        origenes.append(origen)
    return "\n".join(lineas), origenes


def _unir(nodo: Path, archivo: Path, sangria: str, dentro_de: tuple[Path, ...]) -> Iterator:
    texto = leer_texto(archivo)
    en_cadena = _lineas_en_cadena(texto)
    for numero, linea in enumerate(texto.split("\n"), 1):
        marca = MARCA.fullmatch(linea) if numero not in en_cadena else None
        pieza = nodo / marca[2] / PIEZA if marca else None
        if pieza and pieza.is_file() and pieza not in dentro_de:
            yield from _sin_final(_unir(nodo, pieza, sangria + marca[1], (*dentro_de, archivo)))
        else:
            con_sangria = sangria and linea.strip() and numero not in en_cadena
            yield (sangria + linea if con_sangria else linea), (archivo, numero)


def _sin_final(lineas: Iterator) -> Iterator:
    """Quita la última línea si está vacía: es el salto con el que acaba el archivo."""
    previa = None
    for linea in lineas:
        if previa is not None:
            yield previa
        previa = linea
    if previa is not None and previa[0]:
        yield previa


def leer_texto(archivo: Path) -> str:
    return archivo.read_bytes().decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")


def _lineas_en_cadena(texto: str) -> set[int]:
    """Las líneas que son la continuación de un texto entre comillas: su sangría es contenido."""
    try:
        arbol = ast.parse(texto)
    except (SyntaxError, ValueError):
        return set()
    return {
        linea
        for n in ast.walk(arbol)
        if isinstance(n, ast.JoinedStr) or (isinstance(n, ast.Constant) and isinstance(n.value, (str, bytes)))
        for linea in range(n.lineno + 1, n.end_lineno + 1)
    }


# Repartir


def repartir(textos: dict[str, str], ocupados: set[str] = frozenset()) -> tuple[dict[str, str], list[Pieza]]:
    """Saca las funciones y clases de unos archivos de Python.

    Devuelve los archivos que cambian, ya con sus marcas, y las piezas. Con varios
    archivos, cada uno es un nodo que contiene las suyas.
    """
    con_codigo = {}
    for ruta, texto in textos.items():
        try:
            arbol = ast.parse(texto)
        except (SyntaxError, ValueError):
            continue
        if any(isinstance(n, DEFINICIONES) for n in arbol.body):
            con_codigo[ruta] = texto

    cambiados: dict[str, str] = {}
    piezas: list[Pieza] = []
    usados = set(ocupados)
    for ruta, texto in con_codigo.items():
        if len(con_codigo) == 1:
            cambiados[ruta], hijas = _partir(texto, ast.parse(texto).body, "", usados, ruta)
            piezas += hijas
            continue
        carpeta = _carpeta_para(ruta.removesuffix(".py").replace("/", "_"), usados)
        cambiados[ruta], hijas = _partir(texto, ast.parse(texto).body, f"{carpeta}/", set(), ruta)
        piezas.append(Pieza(carpeta, ruta, "archivo", "", "Archivo del proyecto", hijas))
    return cambiados, piezas


DEFINICIONES = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)
FUNCIONES = (ast.FunctionDef, ast.AsyncFunctionDef)


def _partir(texto: str, cuerpo: list[ast.stmt], base: str, usados: set[str], origen: str, en_clase: bool = False):
    lineas = texto.split("\n")
    en_cadena = _lineas_en_cadena(texto)
    piezas, cortes = [], []
    for i, n in enumerate(cuerpo):
        if not isinstance(n, FUNCIONES if en_clase else DEFINICIONES):
            continue
        inicio = min([n.lineno, *(d.lineno for d in n.decorator_list)])
        previa = cuerpo[i - 1].end_lineno if i else 0
        siguiente = cuerpo[i + 1].lineno if i + 1 < len(cuerpo) else len(lineas) + 1
        sangria = lineas[inicio - 1][: n.col_offset]
        if inicio <= previa or siguiente <= n.end_lineno or sangria.strip() or (en_clase and not sangria):
            continue  # comparte línea con otra cosa: se queda donde está
        while inicio - 1 > previa and _es_comentario_suyo(lineas[inicio - 2], sangria, inicio - 1):
            inicio -= 1

        trozo = [
            linea if numero in en_cadena else _quitar_sangria(linea, sangria)
            for numero, linea in enumerate(lineas[inicio - 1 : n.end_lineno], inicio)
        ]
        carpeta = _carpeta_para(n.name, usados)
        clase = "clase" if isinstance(n, ast.ClassDef) else "metodo" if en_clase else "funcion"
        pieza = Pieza(
            f"{base}{carpeta}", n.name, clase, "\n".join(trozo) + "\n",
            _resumen(n) or {"clase": "Clase de ", "metodo": "Método de ", "funcion": "Función de "}[clase] + origen,
        )
        if clase == "clase":
            propia = next(d for d in ast.parse(pieza.texto).body if isinstance(d, ast.ClassDef))
            pieza.texto, pieza.hijas = _partir(pieza.texto, propia.body, f"{pieza.ruta}/", set(), n.name, en_clase=True)
        piezas.append(pieza)
        cortes.append((inicio, n.end_lineno, f"{sangria}pass  # nodo: {pieza.ruta}"))
    for inicio, fin, marca in reversed(cortes):
        lineas[inicio - 1 : fin] = [marca]
    return "\n".join(lineas), piezas


def _es_comentario_suyo(linea: str, sangria: str, numero: int) -> bool:
    if numero <= 2 and (linea.startswith("#!") or "coding" in linea):
        return False  # lo lee Python al abrir el archivo
    return linea.startswith(f"{sangria}#")


def _quitar_sangria(linea: str, sangria: str) -> str:
    return linea.removeprefix(sangria) if linea.startswith(sangria) else linea.lstrip()


def _resumen(nodo: ast.AST) -> str:
    return (ast.get_docstring(nodo) or "").strip().split("\n")[0][:200]


def _carpeta_para(nombre: str, usados: set[str]) -> str:
    """Un nombre de carpeta válido y libre: "_calcularÁrea" → "calcular_area"."""
    carpeta = a_carpeta(nombre)
    libre, n = carpeta, 1
    while libre in usados:
        n += 1
        libre = f"{carpeta}_{n}"
    usados.add(libre)
    return libre


def a_carpeta(nombre: str) -> str:
    sin_acentos = "".join(c for c in unicodedata.normalize("NFD", nombre) if not unicodedata.combining(c))
    separadas = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", "_", sin_acentos)
    carpeta = re.sub(r"[^a-z0-9]+", "_", separadas.lower()).strip("_")[:60] or "nodo"
    # Ni por un número, ni con una palabra de Python o de Windows.
    reservado = keyword.iskeyword(carpeta) or re.fullmatch(r"con|prn|aux|nul|com\d|lpt\d", carpeta)
    return f"n_{carpeta}" if reservado or not carpeta[0].isalpha() else carpeta


def es_el_mismo(uno: str, otro: str) -> bool:
    """Si dos textos son el mismo programa, aunque cambien los espacios que no cuentan."""
    return ast.dump(ast.parse(uno)) == ast.dump(ast.parse(otro))
