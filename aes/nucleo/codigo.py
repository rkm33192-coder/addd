"""Lee y modifica el código fuente de los módulos."""

from __future__ import annotations

import ast
import os
import re
from collections.abc import Callable
from pathlib import Path

from .modulo import ErrorModulo

EDITABLES = (".py", ".js", ".css")

# Cambian el orden en que se ve una línea: sirven para disfrazar código.
ENGANOSOS = re.compile("[\u202a-\u202e\u2066-\u2069]")
RESERVADOS = re.compile(r"(con|prn|aux|nul|com\d|lpt\d)(\..*)?", re.IGNORECASE)
_PARTE_DE_RUTA = re.compile(r'[^<>:"/\\|?*\x00-\x1f]{1,120}')


class ErrorDeSintaxis(ErrorModulo):
    """El código no es Python válido; `linea` dice dónde."""

    def __init__(self, error: SyntaxError) -> None:
        self.linea = error.lineno or 1
        super().__init__(f"Error de sintaxis en la línea {self.linea}: {error.msg}")


class CambiadoEnDisco(ErrorModulo):
    """El archivo ya no contiene lo que se leyó al empezar a editarlo."""


def archivos_de(carpeta: Path) -> dict[str, Path]:
    """El código de un módulo, con `__init__.py` el primero; sin el de sus submódulos."""
    archivos = sorted(
        (a for a in carpeta.iterdir() if a.suffix in EDITABLES and a.is_file()),
        key=lambda a: (a.name != "__init__.py", a.name),
    )
    return {archivo.name: archivo for archivo in archivos}


def es_nombre_valido(parte: str) -> bool:
    """Si sirve como nombre de un archivo o carpeta que viene de fuera."""
    return bool(
        _PARTE_DE_RUTA.fullmatch(parte)
        and not ENGANOSOS.search(parte)
        and parte[0] != "."
        and parte[-1] not in ". "
        and not RESERVADOS.fullmatch(parte)
        and parte.casefold() != "__pycache__"
    )


def leer(archivo: Path) -> str:
    try:
        return archivo.read_text(encoding="utf-8-sig")
    except UnicodeDecodeError:
        raise ErrorModulo(f"'{archivo.name}' no está guardado en UTF-8") from None


def guardar(archivo: Path, texto: str, previo: str | None = None) -> None:
    """Escribe `texto`; si el archivo es de Python, solo cuando el código es válido.

    Con `previo`, falla si el archivo ya no contiene ese texto, para no pisar
    cambios hechos desde otro programa.
    """
    if archivo.suffix == ".py":
        try:
            compile(texto, str(archivo), "exec")
        except SyntaxError as error:
            raise ErrorDeSintaxis(error) from None
        except ValueError as error:
            raise ErrorModulo(f"el código no es válido: {error}") from None
    if previo is not None and leer(archivo) != previo:
        raise CambiadoEnDisco(f"'{archivo.name}' ha cambiado en el disco desde que lo abriste")

    salto = "\r\n" if b"\r\n" in archivo.read_bytes() else "\n"
    # Se escribe aparte y se sustituye de golpe: un corte no deja el archivo a medias.
    temporal = archivo.with_name(f"{archivo.name}.nuevo")
    try:
        temporal.write_text(texto, encoding="utf-8", newline=salto)
        os.replace(temporal, archivo)
    finally:
        temporal.unlink(missing_ok=True)


def poner_atributo(texto: str, clase: str, atributo: str, valor: object) -> str:
    """Devuelve `texto` con `atributo = valor` en la clase, sin tocar nada más."""
    definicion = next(
        (n for n in ast.parse(texto).body if isinstance(n, ast.ClassDef) and n.name == clase), None
    )
    if definicion is None:
        raise ErrorModulo(f"no se encuentra la clase '{clase}'")

    # ast cuenta las columnas en bytes UTF-8, no en caracteres.
    lineas = texto.encode().splitlines(keepends=True)
    literal = repr(valor)

    asignaciones = [n for n in definicion.body if isinstance(n, (ast.Assign, ast.AnnAssign))]
    for nodo in asignaciones:
        destinos = nodo.targets if isinstance(nodo, ast.Assign) else [nodo.target]
        if nodo.value and any(isinstance(d, ast.Name) and d.id == atributo for d in destinos):
            primera, ultima = nodo.value.lineno - 1, nodo.value.end_lineno - 1
            antes = lineas[primera][: nodo.value.col_offset]
            despues = lineas[ultima][nodo.value.end_col_offset :]
            lineas[primera : ultima + 1] = [antes + literal.encode() + despues]
            return b"".join(lineas).decode()

    # Nuevo: detrás de los atributos con los que empieza la clase.
    anterior = None
    for nodo in definicion.body:
        es_docstring = isinstance(nodo, ast.Expr) and isinstance(nodo.value, ast.Constant)
        if nodo not in asignaciones and not es_docstring:
            break
        anterior = nodo
    nuevo = f"{atributo} = {literal}"
    primero = definicion.body[0]
    if primero.lineno == definicion.lineno:
        # Clase escrita en una sola línea: class A(Modulo): nombre = "A"
        ultimo = definicion.body[-1]
        linea, columna = ultimo.end_lineno - 1, ultimo.end_col_offset
        lineas[linea] = lineas[linea][:columna] + f"; {nuevo}".encode() + lineas[linea][columna:]
        return b"".join(lineas).decode()
    sangria = lineas[primero.lineno - 1][: primero.col_offset]
    if anterior is not None:
        posicion = anterior.end_lineno
        if not lineas[posicion - 1].endswith(b"\n"):
            lineas[posicion - 1] += b"\n"
    else:
        decoradores = getattr(primero, "decorator_list", [])
        posicion = min([primero.lineno, *(d.lineno for d in decoradores)]) - 1
    lineas.insert(posicion, sangria + nuevo.encode() + b"\n")
    return b"".join(lineas).decode()


def ids_citados(texto: str) -> set[str]:
    """Los módulos que nombra el código: en `requiere` y en las llamadas a `obtener`."""
    return {cita.value for cita in _citas(texto)}


def cambiar_ids(texto: str, traducir: Callable[[str], str]) -> str:
    """Devuelve `texto` con los ids que cita traducidos, sin tocar nada más."""
    lineas = texto.encode().splitlines(keepends=True)
    # De atrás adelante, para que las posiciones que faltan sigan siendo válidas.
    for cita in sorted(_citas(texto), key=lambda c: (c.lineno, c.col_offset), reverse=True):
        nuevo = traducir(cita.value)
        if nuevo == cita.value:
            continue
        primera, ultima = cita.lineno - 1, cita.end_lineno - 1
        antes = lineas[primera][: cita.col_offset]
        despues = lineas[ultima][cita.end_col_offset :]
        lineas[primera : ultima + 1] = [antes + repr(nuevo).encode() + despues]
    return b"".join(lineas).decode()


def clase_de_modulo(texto: str) -> str | None:
    """El nombre de la clase que hereda de Modulo."""
    for nodo in ast.parse(texto).body:
        if isinstance(nodo, ast.ClassDef):
            bases = [b.attr if isinstance(b, ast.Attribute) else getattr(b, "id", None) for b in nodo.bases]
            if "Modulo" in bases:
                return nodo.name
    return None


def _citas(texto: str) -> list[ast.Constant]:
    encontradas = []
    for nodo in ast.walk(ast.parse(texto)):
        if isinstance(nodo, ast.ClassDef):
            for linea in nodo.body:
                destinos = linea.targets if isinstance(linea, ast.Assign) else [getattr(linea, "target", None)]
                if any(isinstance(d, ast.Name) and d.id == "requiere" for d in destinos):
                    encontradas += getattr(linea.value, "elts", [linea.value])
        elif isinstance(nodo, ast.Call) and getattr(nodo.func, "attr", None) == "obtener":
            encontradas += nodo.args[:1]
    return [c for c in encontradas if isinstance(c, ast.Constant) and isinstance(c.value, str)]
