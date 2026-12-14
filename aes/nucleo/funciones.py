"""Las funciones: módulos con un método `ejecutar`.

Su interfaz sale de la firma del método: cada parámetro es un campo, su anotación
dice de qué tipo, y lo que devuelve es el resultado que se muestra.
"""

from __future__ import annotations

import ast
import dataclasses
import inspect
import io
import math
import sys
import threading
import time
import types
import typing
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from datetime import date
from enum import Enum
from itertools import islice

from .modulo import ErrorModulo, Modulo

# El módulo que es el programa del centro del mapa.
PROGRAMA = "aes"

MAX_FILAS = 1000
MAX_ENTERO_EXACTO = 2**53  # a partir de aquí, JavaScript redondea


class ErrorDeCampo(ErrorModulo):
    """El valor escrito en un campo no sirve."""

    def __init__(self, campo: str, mensaje: str) -> None:
        self.campo = campo
        super().__init__(mensaje)


@dataclasses.dataclass
class Campo:
    nombre: str
    tipo: str  # texto, entero, numero, interruptor, fecha, opciones o libre
    opciones: dict[str, object]
    defecto: object
    admite_vacio: bool

    @property
    def etiqueta(self) -> str:
        texto = self.nombre.replace("_", " ").strip()
        return texto[:1].upper() + texto[1:]

    def describir(self) -> dict:
        return {
            "nombre": self.nombre,
            "etiqueta": self.etiqueta,
            "tipo": self.tipo,
            "opciones": list(self.opciones),
            "inicial": self._inicial(),
        }

    def _inicial(self) -> str:
        if self.tipo == "opciones":
            return next((t for t, v in self.opciones.items() if v == self.defecto), "")
        if self.tipo == "interruptor":
            return "si" if self.defecto is True else "no"
        if self.defecto is inspect.Parameter.empty or self.defecto is None:
            return ""
        return str(self.defecto)

    def convertir(self, texto: str | None) -> object:
        """Pasa lo escrito en la interfaz al tipo que espera la función."""
        if self.tipo == "interruptor":
            return texto == "si"
        if self.tipo == "opciones" and texto in self.opciones:
            return self.opciones[texto]
        if self.tipo == "texto" and texto:
            return texto
        if self.tipo == "libre" and texto and texto.strip():
            try:
                return ast.literal_eval(texto.strip())  # 5, 2.5, [1, 2], {"a": 1}...
            except (ValueError, TypeError, SyntaxError, MemoryError, RecursionError):
                return texto
        if not texto or not texto.strip():
            if self.admite_vacio:
                return None
            if self.tipo == "texto":
                return None if self.defecto is None else ""
            if self.defecto is not inspect.Parameter.empty:
                return self.defecto
            raise ErrorDeCampo(self.nombre, f"Falta «{self.etiqueta}».")
        try:
            if self.tipo == "entero":
                return int(texto)
            if self.tipo == "numero":
                return float(texto.replace(",", "."))
            if self.tipo == "fecha":
                return date.fromisoformat(texto)
        except ValueError:
            pass
        esperado = {"entero": "un número entero", "numero": "un número", "fecha": "una fecha"}
        raise ErrorDeCampo(
            self.nombre, f"«{self.etiqueta}» tiene que ser {esperado.get(self.tipo, 'una de las opciones')}."
        )


_TIPOS = {str: "texto", bool: "interruptor", int: "entero", float: "numero", date: "fecha"}


def campos_de(modulo: Modulo) -> list[Campo] | None:
    """Los campos de una función, o None si el módulo no tiene `ejecutar`."""
    ejecutar = getattr(modulo, "ejecutar", None)
    if not callable(ejecutar):
        return None
    try:
        anotaciones = typing.get_type_hints(ejecutar)
    except Exception:
        anotaciones = {}  # una anotación que no se resuelve no impide usar la función
    return [
        _campo(parametro, anotaciones.get(parametro.name))
        for parametro in inspect.signature(ejecutar).parameters.values()
        if parametro.kind not in (parametro.VAR_POSITIONAL, parametro.VAR_KEYWORD)
    ]


def _campo(parametro: inspect.Parameter, anotacion: object) -> Campo:
    defecto = parametro.default
    admite_vacio = False
    if typing.get_origin(anotacion) in (typing.Union, types.UnionType):
        tipos = [t for t in typing.get_args(anotacion) if t is not type(None)]
        admite_vacio = len(tipos) < len(typing.get_args(anotacion))
        anotacion = tipos[0] if len(tipos) == 1 else str
    if anotacion is None and defecto is not parametro.empty:
        anotacion = type(defecto)

    opciones: dict[str, object] = {}
    if typing.get_origin(anotacion) is typing.Literal:
        opciones = {str(valor): valor for valor in typing.get_args(anotacion)}
    elif isinstance(anotacion, type) and issubclass(anotacion, Enum):
        opciones = {str(miembro.value): miembro for miembro in anotacion}
    tipo = "opciones" if opciones else _TIPOS.get(anotacion, "texto")
    return Campo(parametro.name, tipo, opciones, defecto, admite_vacio)


_ANOTACIONES = {"str": "texto", "bool": "interruptor", "int": "entero", "float": "numero", "date": "fecha"}


def campos_de_codigo(definicion: ast.FunctionDef | ast.AsyncFunctionDef) -> list[Campo] | None:
    """Los campos de una función que solo se ha leído, sin ejecutar su código.

    Un parámetro del que no se sabe el tipo es "libre": admite un número, una lista o un
    texto. None si tiene parámetros que no se pueden pasar por su nombre.
    """
    args = definicion.args
    if args.posonlyargs:
        return None
    sin_defecto = [None] * (len(args.args) - len(args.defaults))
    pares = [*zip(args.args, [*sin_defecto, *args.defaults]), *zip(args.kwonlyargs, args.kw_defaults)]
    return [_campo_de_codigo(argumento, defecto) for argumento, defecto in pares]


def _campo_de_codigo(argumento: ast.arg, defecto: ast.expr | None) -> Campo:
    valor: object = inspect.Parameter.empty
    if defecto is not None:
        try:
            valor = ast.literal_eval(defecto)
        except (ValueError, TypeError):
            valor = None  # se calcula al ejecutar: el campo vacío la deja como está

    anotacion = argumento.annotation
    if isinstance(anotacion, ast.Constant) and isinstance(anotacion.value, str):
        try:
            anotacion = ast.parse(anotacion.value, mode="eval").body
        except SyntaxError:
            anotacion = None
    if isinstance(anotacion, ast.BinOp) and isinstance(anotacion.right, ast.Constant) and anotacion.right.value is None:
        anotacion = anotacion.left  # int | None
    elif isinstance(anotacion, ast.Subscript) and _ultimo_nombre(anotacion.value) == "Optional":
        anotacion = anotacion.slice

    opciones: dict[str, object] = {}
    if isinstance(anotacion, ast.Subscript) and _ultimo_nombre(anotacion.value) == "Literal":
        elegibles = anotacion.slice.elts if isinstance(anotacion.slice, ast.Tuple) else [anotacion.slice]
        opciones = {str(e.value): e.value for e in elegibles if isinstance(e, ast.Constant)}
    if opciones:
        tipo = "opciones"
    elif anotacion is None:
        tipo = _TIPOS.get(type(valor), "libre")
    else:
        tipo = _ANOTACIONES.get(_ultimo_nombre(anotacion), "libre")
    return Campo(argumento.arg, tipo, opciones, valor, defecto is not None)


def _ultimo_nombre(nodo: ast.expr) -> str | None:
    return nodo.attr if isinstance(nodo, ast.Attribute) else getattr(nodo, "id", None)


def argumentos_de_codigo(campos: list[Campo], textos: Mapping[str, str]) -> dict[str, object]:
    """Los argumentos de una función leída. Un campo vacío con valor por defecto no se pasa."""
    return {
        campo.nombre: campo.convertir(textos.get(campo.nombre))
        for campo in campos
        if not campo.admite_vacio or campo.tipo == "interruptor" or (textos.get(campo.nombre) or "").strip()
    }


def ejecutar(modulo: Modulo, textos: Mapping[str, str], salida: io.StringIO) -> dict:
    """Llama a la función con lo escrito en sus campos. Lo que imprima va a `salida`."""
    campos = campos_de(modulo)
    if campos is None:
        raise ErrorModulo(f"'{modulo.id}' no tiene un método 'ejecutar'")
    argumentos = {campo.nombre: campo.convertir(textos.get(campo.nombre)) for campo in campos}
    inicio = time.perf_counter()
    with _capturar(salida):
        resultado = presentar(modulo.ejecutar(**argumentos))
    return {**resultado, "segundos": time.perf_counter() - inicio}


def presentar(valor: object) -> dict:
    """Describe un resultado cualquiera de forma que la interfaz sepa mostrarlo."""
    if dataclasses.is_dataclass(valor) and not isinstance(valor, type):
        valor = dataclasses.asdict(valor)
    if valor is None:
        return {"tipo": "vacio"}
    if isinstance(valor, (int, float)) and not isinstance(valor, bool):
        return {"tipo": "numero", "valor": _celda(valor)}
    if isinstance(valor, Mapping):
        return _tabla(None, ([clave, dato] for clave, dato in valor.items()))
    if isinstance(valor, Iterable) and not isinstance(valor, (str, bytes)):
        return _presentar_serie(iter(valor))
    return {"tipo": "texto", "valor": str(_celda(valor))}


def _presentar_serie(valores: Iterator) -> dict:
    # Con límite desde el principio: un generador puede no terminar nunca.
    filas = list(islice(valores, MAX_FILAS + 1))
    if filas and all(dataclasses.is_dataclass(f) and not isinstance(f, type) for f in filas):
        filas = [dataclasses.asdict(fila) for fila in filas]
    if filas and all(isinstance(fila, Mapping) for fila in filas):
        columnas = list(dict.fromkeys(clave for fila in filas for clave in fila))
        return _tabla(columnas, ([fila.get(columna) for columna in columnas] for fila in filas))
    if filas and all(isinstance(fila, (list, tuple)) for fila in filas):
        return _tabla(None, filas)
    return {
        "tipo": "lista",
        "valores": [_celda(valor) for valor in filas[:MAX_FILAS]],
        "recortado": len(filas) > MAX_FILAS,
    }


def _tabla(columnas: list | None, filas: Iterable) -> dict:
    filas = list(islice(filas, MAX_FILAS + 1))
    return {
        "tipo": "tabla",
        "columnas": columnas and [str(columna) for columna in columnas],
        "filas": [[_celda(dato) for dato in fila] for fila in filas[:MAX_FILAS]],
        "recortado": len(filas) > MAX_FILAS,
    }


def _celda(valor: object) -> str | int | float:
    if valor is None:
        return ""
    if isinstance(valor, bool):
        return "Sí" if valor else "No"
    if isinstance(valor, int) and abs(valor) <= MAX_ENTERO_EXACTO:
        return valor
    if isinstance(valor, float) and math.isfinite(valor):
        return valor
    return str(valor)


class _SalidaPorHilo(io.TextIOBase):
    """Un stdout que separa lo que imprime cada función de lo del resto del programa."""

    def __init__(self, original: typing.TextIO | None) -> None:
        self.original = original  # None cuando se abre sin consola
        self.hilo = threading.local()

    def write(self, texto: str) -> int:
        destino = getattr(self.hilo, "salida", None) or self.original
        if destino is not None:
            destino.write(texto)
        return len(texto)

    def flush(self) -> None:
        if self.original is not None:
            self.original.flush()


@contextmanager
def _capturar(salida: io.StringIO) -> Iterator[None]:
    if not isinstance(sys.stdout, _SalidaPorHilo):
        sys.stdout = _SalidaPorHilo(sys.stdout)
    hilo = sys.stdout.hilo
    hilo.salida = salida
    try:
        yield
    finally:
        hilo.salida = None
