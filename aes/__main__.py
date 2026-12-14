"""Línea de comandos: `python -m aes [abrir | estado | nuevo ID]`."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import apartados
from .interfaz.servidor import abrir
from .nucleo import Entorno, ErrorModulo, Nodo
from .nucleo.generador import crear_modulo


def mostrar_estado() -> int:
    entorno = Entorno()
    with entorno:
        for apartado in entorno.apartados:
            _mostrar_rama(apartado, 0)

    # Después de detener, para incluir también los fallos al cerrar.
    for nodo in entorno.errores:
        print(f"\nError en {nodo.id}:\n{nodo.explicacion()}")
    return 1 if entorno.errores else 0


def _mostrar_rama(nodo: Nodo, nivel: int) -> None:
    linea = f"{'    ' * nivel}{nodo.id.rpartition('.')[2]} [{nodo.estado.value}]"
    if nodo.modulo:
        linea += f" {nodo.modulo.nombre}: {nodo.modulo.descripcion}"
    print(linea)
    for hijo in nodo.hijos:
        _mostrar_rama(hijo, nivel + 1)


def main() -> int:
    # Una consola de Windows sin UTF-8 no debe romper la salida. Desde el acceso
    # directo no hay consola, y entonces stdout es None.
    if sys.stdout:
        sys.stdout.reconfigure(errors="replace")

    parser = argparse.ArgumentParser(prog="aes", description="Entorno modular")
    ordenes = parser.add_subparsers(dest="orden")
    ventana = ordenes.add_parser("abrir", help="abre la interfaz gráfica (por defecto)")
    ventana.add_argument("--puerto", type=int, help="puerto local que se usará")
    ventana.add_argument(
        "--sin-ventana", action="store_true", help="solo sirve la página, sin abrirla"
    )
    ordenes.add_parser("estado", help="muestra los módulos en la terminal")
    nuevo = ordenes.add_parser("nuevo", help="crea un apartado o un submódulo")
    nuevo.add_argument("id", help="p. ej. matematico.algebra")
    nuevo.add_argument("--nombre", help="nombre visible")
    nuevo.add_argument("--descripcion", default="Sin definir")
    nuevo.add_argument("--jerarquia", action="store_true", help="con un mapa propio dentro")
    args = parser.parse_args()

    if args.orden is None:
        abrir()
        return 0
    if args.orden == "abrir":
        abrir(args.puerto, con_ventana=not args.sin_ventana)
        return 0
    if args.orden == "estado":
        return mostrar_estado()
    try:
        archivo = crear_modulo(
            Path(apartados.__path__[0]), args.id, args.nombre, args.descripcion, args.jerarquia
        )
    except ErrorModulo as error:
        print(f"No se ha creado: {error}", file=sys.stderr)
        return 1
    print(f"Creado {args.id} en {archivo}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
