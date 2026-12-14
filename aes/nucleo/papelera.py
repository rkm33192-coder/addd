"""Envía carpetas a la papelera de reciclaje de Windows."""

from __future__ import annotations

import ctypes
import os
from ctypes import wintypes
from pathlib import Path

from .modulo import ErrorModulo

_BORRAR = 0x0003  # FO_DELETE
_OPCIONES = (
    0x0040  # FOF_ALLOWUNDO: a la papelera, no borrado definitivo
    | 0x0010  # FOF_NOCONFIRMATION: ya ha confirmado quien llama
    | 0x0004  # FOF_SILENT
    | 0x0400  # FOF_NOERRORUI
    | 0x4000  # FOF_WANTNUKEWARNING: pero avisa si no cabe en la papelera
)


class _Operacion(ctypes.Structure):
    _fields_ = [
        ("hwnd", wintypes.HWND),
        ("wFunc", wintypes.UINT),
        ("pFrom", wintypes.LPCWSTR),
        ("pTo", wintypes.LPCWSTR),
        ("fFlags", wintypes.WORD),
        ("fAnyOperationsAborted", wintypes.BOOL),
        ("hNameMappings", wintypes.LPVOID),
        ("lpszProgressTitle", wintypes.LPCWSTR),
    ]


def enviar(carpeta: Path) -> None:
    if os.name != "nt":
        raise ErrorModulo("borrar solo está disponible en Windows")
    # Windows espera una lista de rutas terminada en un nulo adicional.
    operacion = _Operacion(wFunc=_BORRAR, pFrom=f"{carpeta.resolve()}\0", fFlags=_OPCIONES)
    codigo = ctypes.windll.shell32.SHFileOperationW(ctypes.byref(operacion))
    if codigo or operacion.fAnyOperationsAborted or carpeta.exists():
        raise ErrorModulo(
            f"no se ha podido borrar '{carpeta.name}'; puede que otro programa la tenga abierta"
        )
