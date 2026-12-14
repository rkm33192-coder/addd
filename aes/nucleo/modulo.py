"""Contrato común a todas las piezas del entorno.

Un apartado es simplemente un módulo de primer nivel: apartados, submódulos y
submódulos de submódulos heredan todos de la misma clase.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from .entorno import Entorno


class ErrorModulo(Exception):
    """Un módulo está mal definido o no se puede usar."""


def accion(metodo: Callable) -> Callable:
    """Permite que la interfaz propia del módulo llame a este método.

    Lo que recibe y lo que devuelve viaja como JSON.
    """
    metodo.es_accion = True
    return metodo


class Modulo:
    nombre: str = ""
    descripcion: str = ""
    # Ids de otros módulos que deben estar activos antes que este.
    requiere: tuple[str, ...] = ()
    # Con False, ni este módulo ni sus submódulos se inician.
    habilitado: bool = True
    # Con True, sus submódulos forman un mapa propio: desde fuera se ve como un
    # solo nodo comprimido en el que se puede entrar.
    jerarquia: bool = False
    # Posición respecto a sus hermanos; a igualdad, orden alfabético.
    orden: int = 100

    def __init__(self, entorno: Entorno, id: str) -> None:
        self.entorno = entorno
        self.id = id

    def iniciar(self) -> None:
        """Prepara el módulo. Su padre y lo que `requiere` ya están activos."""

    def detener(self) -> None:
        """Libera lo que se abrió en `iniciar`."""

    # Cualquier módulo puede definir además `ejecutar`, con los parámetros que quiera: así
    # se convierte en una función con su interfaz (ver funciones.py).
    # Si eso se queda corto, pueden traer su propia interfaz en un `interfaz.js`.
