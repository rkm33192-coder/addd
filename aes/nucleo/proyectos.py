"""Proyectos completos dentro de un nodo.

Cualquier módulo puede llevar uno. Se guarda en su carpeta sin tocar su código:

    juego/
      __init__.py      el módulo, como siempre
      proyecto.json    {"principal": "main.py"}, el archivo con el que se abre
      _proyecto/       los archivos del proyecto, tal como llegaron
      mover/           si está repartido, un nodo por función, con su `pieza.py`

El entorno no importa nada de `_proyecto`: solo se ejecuta al abrirlo, en otro proceso.
"""

from __future__ import annotations

import ast
import base64
import json
import os
import re
import shutil
import sys
from collections.abc import Callable
from functools import lru_cache
from importlib.machinery import PathFinder
from pathlib import Path

from . import codigo, ensamblado
from .ensamblado import PIEZA, Pieza
from .funciones import Campo, campos_de_codigo
from .generador import PLANTILLA, carpeta_libre
from .modulo import ErrorModulo
from .pegado import leer_pegado

CARPETA = "_proyecto"
FICHA = "proyecto.json"
MAX_BYTES = 40 * 1024 * 1024
MAX_ARCHIVOS = 4000
MAX_NODOS = 600
MAX_EDITABLE = 1024 * 1024
TEXTOS = {
    *codigo.EDITABLES, ".pyw", ".html", ".htm", ".json", ".md", ".txt", ".csv", ".yaml", ".yml", ".toml", ".ini",
    ".cfg", ".xml", ".svg", ".sql", ".ts", ".tsx", ".jsx", ".mjs", ".ui", ".kv", ".qss",
}
PAGINAS = (".html", ".htm")
PYTHON = (".py", ".pyw")

# Las bibliotecas que abren ventanas, con el nombre con el que se conocen.
VENTANAS = {
    "tkinter": "tkinter", "customtkinter": "customtkinter", "ttkbootstrap": "ttkbootstrap", "pygame": "pygame",
    "PyQt5": "PyQt5", "PyQt6": "PyQt6", "PySide2": "PySide2", "PySide6": "PySide6", "wx": "wxPython",
    "kivy": "Kivy", "turtle": "turtle", "arcade": "arcade", "pyglet": "pyglet", "cv2": "OpenCV",
    "matplotlib": "matplotlib", "dearpygui": "Dear PyGui", "flet": "Flet", "webview": "pywebview", "ursina": "Ursina",
}
SERVIDORES = {"flask": "Flask", "fastapi": "FastAPI", "django": "Django", "bottle": "Bottle", "gradio": "Gradio", "dash": "Dash"}
# Los paquetes que no se instalan con el nombre con el que se importan.
INSTALAR = {
    "cv2": "opencv-python", "PIL": "pillow", "yaml": "pyyaml", "sklearn": "scikit-learn", "bs4": "beautifulsoup4",
    "serial": "pyserial", "OpenGL": "PyOpenGL", "wx": "wxPython", "Crypto": "pycryptodome", "dotenv": "python-dotenv",
    "webview": "pywebview", "win32api": "pywin32", "win32con": "pywin32", "win32gui": "pywin32", "docx": "python-docx",
    "fitz": "pymupdf", "dateutil": "python-dateutil", "skimage": "scikit-image",
}


# Antes de importar


def comprobar(archivos: dict[str, str | dict]) -> dict[str, str | dict]:
    """Deja solo rutas que no puedan salirse de la carpeta, sin la carpeta que las envuelva a todas."""
    if not archivos:
        raise ErrorModulo("no hay ningún archivo que importar")
    if len(archivos) > MAX_ARCHIVOS:
        raise ErrorModulo(f"son demasiados archivos: el límite son {MAX_ARCHIVOS}")
    partidas = {ruta: ruta.replace("\\", "/").strip("/").split("/") for ruta in archivos}
    if len({partes[0] for partes in partidas.values()}) == 1 and all(len(p) > 1 for p in partidas.values()):
        partidas = {ruta: partes[1:] for ruta, partes in partidas.items()}
    limpios: dict[str, str | dict] = {}
    vistas = set()
    for ruta, partes in partidas.items():
        # Un archivo oculto puede hacer falta (.env); su nombre se comprueba sin el punto.
        if not all(codigo.es_nombre_valido(parte.removeprefix(".")) if parte else False for parte in partes):
            raise ErrorModulo(f"'{ruta}' no sirve como nombre de archivo")
        limpia = "/".join(partes)
        if limpia.casefold() in vistas:
            raise ErrorModulo(f"hay dos archivos que se llaman '{limpia}'")
        vistas.add(limpia.casefold())
        limpios[limpia] = _en_utf8(archivos[ruta]) if limpia.endswith(PYTHON) else archivos[ruta]
    if any("/".join(limpia.casefold().split("/")[:i]) in vistas for limpia in limpios for i in range(1, limpia.count("/") + 1)):
        raise ErrorModulo("un archivo y una carpeta no pueden llamarse igual")
    if sum(_bytes_de(c) for c in limpios.values()) > MAX_BYTES:
        raise ErrorModulo("ocupa demasiado: el límite son 40 MB")
    return limpios


def _en_utf8(contenido: str | dict) -> str | dict:
    """Se guarda en UTF-8: si el código anuncia otra codificación, ya no es cierto."""
    if isinstance(contenido, dict):
        return contenido
    lineas = contenido.split("\n")
    for i, linea in enumerate(lineas[:2]):
        lineas[i] = re.sub(r"^([ \t]*#.*?coding[:=][ \t]*)[-\w.]+", r"\1utf-8", linea)
    return "\n".join(lineas)


def _bytes_de(contenido: str | dict) -> int:
    return len(contenido["base64"]) * 3 // 4 if isinstance(contenido, dict) else len(contenido.encode())


def analizar(archivos: dict[str, str | dict], principal: str | None = None) -> dict:
    """Lo que conviene saber de un proyecto antes de importarlo. Solo lee: no ejecuta nada."""
    python = {r: c for r, c in archivos.items() if r.endswith(PYTHON) and isinstance(c, str)}
    arboles, errores = {}, []
    for ruta, texto in python.items():
        try:
            arboles[ruta] = ast.parse(texto)
        except SyntaxError as error:
            errores.append({"archivo": ruta, "linea": error.lineno or 1, "mensaje": error.msg})
        except ValueError as error:
            errores.append({"archivo": ruta, "linea": 1, "mensaje": str(error)})
    importados = {ruta: _importados(arbol) for ruta, arbol in arboles.items()}
    candidatos = _candidatos(archivos, arboles, importados)
    if principal not in candidatos:
        principal = candidatos[0] if candidatos else ""

    todos = set().union(*importados.values()) if importados else set()
    del_proyecto = {parte for ruta in python for parte in _nombres_importables(ruta)}
    externos = todos - del_proyecto - sys.stdlib_module_names - {"__future__"}
    faltan = sorted({INSTALAR.get(nombre, nombre) for nombre in externos if not _instalado(nombre)})
    motivo = "Antes hay que corregir su código." if python and not arboles else _motivo_para_no_repartir(arboles, todos)
    piezas = [] if motivo else ensamblado.repartir(python)[1]
    return {
        "principal": principal,
        "candidatos": candidatos,
        "tipo": tipo_de(principal),
        "ventana": next((VENTANAS[n] for n in VENTANAS if n in todos), None),
        "servidor": next((SERVIDORES[n] for n in SERVIDORES if n in todos), None),
        "faltan": faltan,
        "errores": errores,
        "archivos": len(archivos),
        "lineas": sum(c.count("\n") for c in archivos.values() if isinstance(c, str)),
        "piezas": [pieza.describir() for pieza in piezas],
        "sin_piezas": motivo,
        "node": "package.json" in {r.rpartition("/")[2] for r in archivos} and not python,
    }


def tipo_de(principal: str) -> str:
    if principal.endswith(PYTHON):
        return "python"
    return "web" if principal.endswith(PAGINAS) else "archivos"


def _motivo_para_no_repartir(arboles: dict, importados: set[str]) -> str | None:
    if importados & {"multiprocessing", "concurrent"}:
        return "Usa varios procesos, y cada uno necesita leer el archivo entero."
    if not any(isinstance(n, ensamblado.DEFINICIONES) for arbol in arboles.values() for n in arbol.body):
        return "No tiene funciones ni clases de Python que repartir."
    return None


def _importados(arbol: ast.AST) -> set[str]:
    nombres = set()
    for n in ast.walk(arbol):
        if isinstance(n, ast.Import):
            nombres |= {alias.name.split(".")[0] for alias in n.names}
        elif isinstance(n, ast.ImportFrom) and not n.level and n.module:
            nombres.add(n.module.split(".")[0])
    return nombres


def _nombres_importables(ruta: str) -> list[str]:
    return [re.sub(r"\.pyw?$", "", parte) for parte in ruta.split("/")]


def _instalado(nombre: str) -> bool:
    try:
        return PathFinder.find_spec(nombre) is not None
    except (ImportError, ValueError, AttributeError):
        return False


def _candidatos(archivos: dict, arboles: dict, importados: dict) -> list[str]:
    """Los archivos con los que se puede abrir, del más probable al menos."""
    usados = set().union(*importados.values()) if importados else set()

    def merito(ruta: str) -> tuple:
        nombre = ruta.rpartition("/")[2].rpartition(".")[0].lower()
        arbol = arboles.get(ruta)
        return (
            -_tiene_arranque(arbol) if arbol else 0,
            nombre not in ("main", "__main__", "app", "index", "run", "game", "juego", "principal", "programa"),
            nombre in usados,
            ruta.count("/"),
            nombre.startswith(("test", "setup", "conftest", "__init__")),
            ruta,
        )

    python = sorted((r for r in archivos if r.endswith(PYTHON) and isinstance(archivos[r], str)), key=merito)
    paginas = sorted((r for r in archivos if r.endswith(PAGINAS)), key=lambda r: (r.count("/"), merito(r)))
    return [*python, *paginas]


def _tiene_arranque(arbol: ast.Module) -> bool:
    return any(isinstance(n, ast.If) and "__main__" in ast.dump(n.test) for n in arbol.body)


# Importar


def importar(
    raiz: Path, id: str, archivos: dict[str, str | dict], principal: str, repartido: bool, nombre: str | None = None
) -> None:
    """Pone un proyecto en el nodo `id`; con `nombre`, crea antes ese nodo.

    O entra entero o no cambia nada.
    """
    nodo = raiz.joinpath(*id.split("."))
    if nombre is not None:
        carpeta_libre(raiz, id).mkdir()
        texto = _modulo(id, nombre, _descripcion(archivos, principal))
        (nodo / "__init__.py").write_text(texto, encoding="utf-8", newline="\n")
    if (nodo / CARPETA).exists() or (nodo / FICHA).exists():
        raise ErrorModulo("este nodo ya tiene un proyecto: quítalo antes, o impórtalo en un nodo nuevo")
    obra = nodo / f"{CARPETA}_en_obras"
    try:
        shutil.rmtree(obra, ignore_errors=True)
        for ruta, contenido in archivos.items():
            archivo = obra / ruta
            archivo.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(contenido, dict):
                archivo.write_bytes(base64.b64decode(contenido["base64"], validate=True))
            else:
                archivo.write_text(contenido, encoding="utf-8", newline="\n")
        os.rename(obra, nodo / CARPETA)
        _escribir_ficha(nodo, principal)
        if repartido:
            repartir(nodo)
    except BaseException as error:
        shutil.rmtree(obra, ignore_errors=True)
        shutil.rmtree(nodo if nombre is not None else nodo / CARPETA, ignore_errors=True)
        (nodo / FICHA).unlink(missing_ok=True)
        if isinstance(error, OSError):
            raise ErrorModulo(f"no se ha podido escribir en el disco: {error.strerror}") from error
        raise


def _descripcion(archivos: dict, principal: str) -> str:
    """La primera frase con la que el propio programa se presenta, si la tiene."""
    texto = archivos.get(principal)
    if isinstance(texto, str) and principal.endswith(PYTHON):
        try:
            resumen = (ast.get_docstring(ast.parse(texto)) or "").strip().split("\n")[0]
        except (SyntaxError, ValueError):
            resumen = ""
        if resumen:
            return resumen[:200]
    if isinstance(texto, str) and (titulo := re.search(r"<title>([^<]{1,200})</title>", texto, re.IGNORECASE)):
        return titulo[1].strip()
    return "Proyecto de Python" if tipo_de(principal) == "python" else "Proyecto"


def _modulo(id: str, nombre: str, descripcion: str, **atributos: object) -> str:
    clase = "".join(parte.capitalize() for parte in id.rpartition(".")[2].split("_"))
    clase = f"{clase}_" if clase in ("None", "True", "False", "Modulo") else clase
    texto = PLANTILLA.format(clase=clase, nombre=nombre, descripcion=descripcion)
    return texto + "".join(f"    {clave} = {valor!r}\n" for clave, valor in atributos.items())


def _escribir_ficha(nodo: Path, principal: str) -> None:
    texto = json.dumps({"principal": principal}, ensure_ascii=False, indent=2) + "\n"
    (nodo / FICHA).write_text(texto, encoding="utf-8", newline="\n")


# Repartir y juntar


def repartir(nodo: Path) -> None:
    """Lleva cada función y cada clase a un nodo propio. El programa sigue siendo el mismo."""
    archivos = _de_python(nodo)
    principal = leer_ficha(nodo)["principal"]
    archivos = dict(sorted(archivos.items(), key=lambda par: par[0] != principal))  # el principal, el primero
    textos = {ruta: ensamblado.leer_texto(archivo) for ruta, archivo in archivos.items()}
    arboles = {}
    for ruta, texto in textos.items():
        try:
            arboles[ruta] = ast.parse(texto)
        except (SyntaxError, ValueError):
            pass
    importados = set().union(*map(_importados, arboles.values())) if arboles else set()
    if motivo := _motivo_para_no_repartir(arboles, importados):
        raise ErrorModulo(motivo[0].lower() + motivo[1:].rstrip("."))
    ocupados = {hijo.name for hijo in nodo.iterdir()}
    cambiados, piezas = ensamblado.repartir(textos, ocupados)
    if sum(1 for _ in _recorrer(piezas)) > MAX_NODOS:
        raise ErrorModulo(f"saldrían demasiados nodos: el límite son {MAX_NODOS}")

    creadas = []
    try:
        for orden, pieza in enumerate(piezas, 1):
            creadas.append(nodo / pieza.ruta)
            _escribir_pieza(nodo, pieza, orden)
        for ruta, texto in cambiados.items():
            archivos[ruta].write_text(texto, encoding="utf-8", newline="\n")
        for ruta in cambiados:
            if not ensamblado.es_el_mismo(ensamblado.ensamblar(nodo, archivos[ruta])[0], textos[ruta]):
                raise ErrorModulo(f"'{ruta}' no se puede repartir sin cambiar lo que hace")
    except BaseException:
        for ruta in cambiados:
            archivos[ruta].write_text(textos[ruta], encoding="utf-8", newline="\n")
        for carpeta in creadas:
            shutil.rmtree(carpeta, ignore_errors=True)
        raise
    _comprimir(nodo / "__init__.py")


def _comprimir(archivo: Path) -> None:
    """Le da su propio mapa al nodo: una función por nodo llenaría el que comparte con otros."""
    try:
        texto = codigo.leer(archivo)
        clase = codigo.clase_de_modulo(texto)
        codigo.guardar(archivo, codigo.poner_atributo(texto, clase, "jerarquia", True), texto)
    except (SyntaxError, ErrorModulo):
        pass  # con un código que no se entiende, se queda como estaba


def _recorrer(piezas: list[Pieza]):
    for pieza in piezas:
        yield pieza
        yield from _recorrer(pieza.hijas)


def _escribir_pieza(nodo: Path, pieza: Pieza, orden: int) -> None:
    carpeta = nodo / pieza.ruta
    carpeta.mkdir()
    atributos = {"orden": orden, **({"jerarquia": True} if pieza.hijas else {})}
    texto = _modulo(pieza.ruta.replace("/", "."), pieza.nombre, pieza.descripcion, **atributos)
    (carpeta / "__init__.py").write_text(texto, encoding="utf-8", newline="\n")
    if pieza.clase != "archivo":
        (carpeta / PIEZA).write_text(pieza.texto, encoding="utf-8", newline="\n")
    for n, hija in enumerate(pieza.hijas, 1):
        _escribir_pieza(nodo, hija, n)


def juntar(nodo: Path, retirar: Callable[[Path], None]) -> None:
    """Devuelve a los archivos el código de los nodos, y retira esos nodos."""
    textos = {archivo: ensamblado.ensamblar(nodo, archivo)[0] for archivo in _de_python(nodo).values()}
    for archivo, texto in textos.items():
        if texto != ensamblado.leer_texto(archivo):
            archivo.write_text(texto, encoding="utf-8", newline="\n")
    for carpeta in _nodos_de_piezas(nodo):
        retirar(carpeta)


def quitar(nodo: Path, retirar: Callable[[Path], None]) -> None:
    """Deja el nodo sin su proyecto."""
    for carpeta in [*_nodos_de_piezas(nodo), nodo / CARPETA]:
        retirar(carpeta)
    (nodo / FICHA).unlink(missing_ok=True)


def _nodos_de_piezas(nodo: Path) -> list[Path]:
    """Los hijos que salieron del proyecto: piezas, o archivos hechos solo de piezas."""

    def es_pieza(carpeta: Path) -> bool:
        if (carpeta / PIEZA).is_file():
            return True
        hijos = [h for h in carpeta.iterdir() if (h / "__init__.py").is_file()]
        return bool(hijos) and all((h / PIEZA).is_file() for h in hijos)

    return [h for h in sorted(nodo.iterdir()) if (h / "__init__.py").is_file() and h.name[0] != "_" and es_pieza(h)]


# Lo que hay en el disco


def _de_python(nodo: Path) -> dict[str, Path]:
    raiz = nodo / CARPETA
    return {a.relative_to(raiz).as_posix(): a for a in sorted(raiz.rglob("*")) if a.suffix in PYTHON and a.is_file()}


def archivos_editables(nodo: Path) -> dict[str, Path]:
    """Los textos de un proyecto, por su ruta desde el nodo. El principal va el primero."""
    ficha = leer_ficha(nodo)
    if ficha is None:
        return {}
    raiz = nodo / CARPETA
    archivos = [
        a for a in raiz.rglob("*")
        if a.is_file() and (a.suffix.lower() in TEXTOS or a.name.startswith(".")) and "__pycache__" not in a.parts
        and a.stat().st_size <= MAX_EDITABLE
    ]
    principal = raiz / ficha["principal"]
    archivos.sort(key=lambda a: (a != principal, a.relative_to(raiz).as_posix().lower()))
    return {a.relative_to(nodo).as_posix(): a for a in [*archivos, nodo / FICHA]}


def leer_ficha(nodo: Path) -> dict | None:
    """{"principal": ...} si el nodo lleva un proyecto."""
    if not (nodo / CARPETA).is_dir():
        return None
    try:
        principal = json.loads((nodo / FICHA).read_text(encoding="utf-8-sig"))["principal"]
    except (OSError, ValueError, KeyError, TypeError):
        principal = ""
    # La ficha puede venir de fuera: solo vale un archivo de los del proyecto.
    raiz = (nodo / CARPETA).resolve()
    vale = isinstance(principal, str) and (raiz / principal).is_file() and (raiz / principal).resolve().is_relative_to(raiz)
    return {"principal": principal if vale else ""}


def describir(nodo: Path) -> dict | None:
    ficha = leer_ficha(nodo)
    if ficha is None:
        return None
    principal = ficha["principal"]
    return {
        "principal": principal,
        "tipo": tipo_de(principal),
        "repartido": bool(_nodos_de_piezas(nodo)),
        **_rasgos(nodo / CARPETA, _huella(nodo / CARPETA)),
    }


def _huella(raiz: Path) -> int:
    return hash(tuple((str(a), a.stat().st_mtime_ns) for a in sorted(raiz.rglob("*")) if a.is_file()))


@lru_cache(maxsize=256)
def _rasgos(raiz: Path, huella: int) -> dict:
    """Lo que hay que leer para saberlo; se recuerda mientras los archivos no cambien."""
    textos, importados = [], set()
    for archivo in raiz.rglob("*"):
        sufijo = archivo.suffix.lower()
        if sufijo not in (*PYTHON, *PAGINAS, ".js") or not archivo.is_file() or archivo.stat().st_size > MAX_EDITABLE:
            continue
        texto = archivo.read_text(encoding="utf-8-sig", errors="replace")
        if sufijo not in PYTHON:
            textos.append(texto)
            continue
        try:
            importados |= _importados(ast.parse(texto))
        except (SyntaxError, ValueError):
            pass
    return {
        "ventana": next((VENTANAS[n] for n in VENTANAS if n in importados), None),
        "servidor": next((SERVIDORES[n] for n in SERVIDORES if n in importados), None),
        "dialogos": any(re.search(r"(?<![\w.])(?:window\.)?(?:alert|confirm|prompt)\(", t) for t in textos),
    }


# Piezas


def describir_pieza(nodo: Path) -> dict | None:
    """Qué es el código de un nodo repartido y, si es una función, sus campos."""
    archivo = nodo / PIEZA
    if not archivo.is_file():
        return None
    definicion = _definicion(archivo, archivo.stat().st_mtime_ns)
    if isinstance(definicion, ast.ClassDef):
        return {"clase": "clase", "campos": None}
    if (nodo.parent / PIEZA).is_file():
        return {"clase": "metodo", "campos": None}
    campos: list[Campo] | None = campos_de_codigo(definicion) if definicion else None
    return {"clase": "funcion", "campos": campos}


@lru_cache(maxsize=2048)
def _definicion(archivo: Path, version: int) -> ast.stmt | None:
    try:
        cuerpo = ast.parse(ensamblado.leer_texto(archivo)).body
    except (SyntaxError, ValueError):
        return None
    return next((n for n in cuerpo if isinstance(n, ensamblado.DEFINICIONES)), None)


def situar_pieza(raiz: Path, id: str) -> dict:
    """De qué proyecto es una función repartida, y en qué archivo suyo está."""
    nodo = raiz.joinpath(*id.split("."))
    definicion = _definicion(nodo / PIEZA, (nodo / PIEZA).stat().st_mtime_ns)
    for proyecto in nodo.parents:
        if proyecto == raiz or definicion is None:
            break
        ficha = leer_ficha(proyecto)
        if ficha is None:
            continue
        marca = nodo.relative_to(proyecto).as_posix()
        for ruta, archivo in _de_python(proyecto).items():
            marcas = [ensamblado.MARCA.fullmatch(linea) for linea in ensamblado.leer_texto(archivo).split("\n")]
            if any(m and m[2] == marca for m in marcas):
                return {
                    "nodo": str(proyecto),
                    "principal": ficha["principal"] if ficha["principal"].endswith(PYTHON) else ruta,
                    "funcion": {"archivo": ruta, "nombre": definicion.name},
                }
    raise ErrorModulo("el proyecto del que salió esta función ya no la usa")


def leer_envio(datos: dict) -> dict[str, str | dict]:
    """Los archivos de un envío de la interfaz: sueltos, o dentro de un texto pegado."""
    if isinstance(datos.get("texto"), str):
        return comprobar(leer_pegado(datos["texto"]))
    archivos = datos.get("archivos")
    if not isinstance(archivos, dict) or not all(
        isinstance(c, str) or (isinstance(c, dict) and isinstance(c.get("base64"), str)) for c in archivos.values()
    ):
        raise ErrorModulo("no se entienden los archivos")
    return comprobar(archivos)
