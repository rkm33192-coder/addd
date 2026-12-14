"""Prepara un .zip con AES para quien todavía no lo tiene. No incluye tus módulos ni tus datos."""

from __future__ import annotations

import zipfile
from pathlib import Path

import aes
from aes.nucleo import Entorno

LANZADOR = """\
@echo off
cd /d "%~dp0"
where pyw >nul 2>nul
if not errorlevel 1 (
  start "" pyw -3 -m aes
  exit /b
)
where pythonw >nul 2>nul
if not errorlevel 1 (
  start "" pythonw -m aes
  exit /b
)
echo AES necesita Python 3.11 o superior.
echo Instalalo desde https://www.python.org y vuelve a abrir este archivo.
pause
"""
LEEME = """\
AES

1. Extrae la carpeta AES donde quieras tenerla. No la abras desde dentro del .zip.
2. Si no tienes Python 3.11 o superior, instálalo desde https://www.python.org
3. Abre "Abrir AES.bat".

Para abrir los archivos .aes que te manden: pulsa el nodo AES, entra en Amigos y elige
"Abrir archivo".
"""


def crear(entorno: Entorno, id_amigos: str, destino: Path) -> Path:
    programa = Path(aes.__file__).parent
    amigos = entorno.raiz.joinpath(*id_amigos.split("."))
    archivos = {f"aes/{archivo.name}": archivo for archivo in programa.glob("*.py")}
    archivos["aes/apartados/__init__.py"] = programa / "apartados" / "__init__.py"
    archivos["aes/apartados/aes/__init__.py"] = amigos.parent / "__init__.py"
    for carpeta, dentro in (
        (programa / "nucleo", "aes/nucleo"),
        (programa / "interfaz", "aes/interfaz"),
        (amigos, "aes/apartados/aes/amigos"),
    ):
        for archivo in sorted(carpeta.rglob("*")):
            if archivo.is_file() and "__pycache__" not in archivo.parts:
                archivos[f"{dentro}/{archivo.relative_to(carpeta).as_posix()}"] = archivo

    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as comprimido:
        for nombre, archivo in archivos.items():
            comprimido.write(archivo, f"AES/{nombre}")
        comprimido.writestr("AES/Abrir AES.bat", LANZADOR.replace("\n", "\r\n"))
        comprimido.writestr("AES/LEEME.txt", LEEME.replace("\n", "\r\n").encode("utf-8-sig"))
    return destino
