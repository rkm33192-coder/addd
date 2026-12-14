"""Ejecuta un proyecto, o una de sus funciones, en un proceso aparte.

Lo arranca `aes/interfaz/procesos.py` con un JSON como argumento. Un proyecto necesita su
propio proceso: abre ventanas, se queda en un bucle o termina Python sin llevarse AES por
delante. Aquí no se importa nada con el nombre `aes`, que puede ser el de un archivo suyo.
"""

from __future__ import annotations

import ast
import asyncio
import importlib.util
import inspect
import json
import linecache
import sys
import traceback
import types
from importlib.abc import MetaPathFinder
from importlib.machinery import PathFinder, SourceFileLoader
from pathlib import Path

NUCLEO = Path(__file__).resolve().parent


def _cargar_nucleo() -> types.ModuleType:
    nombre = "_nucleo_de_aes"
    spec = importlib.util.spec_from_file_location(
        nombre, NUCLEO / "__init__.py", submodule_search_locations=[str(NUCLEO)]
    )
    sys.modules[nombre] = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(sys.modules[nombre])
    return sys.modules[nombre]


_cargar_nucleo()
from _nucleo_de_aes import ensamblado, funciones  # noqa: E402

# Lo que arranca un programa o lo deja esperando. Para usar una sola función, sobra.
ARRANQUE = {"mainloop", "run", "exec", "exec_", "show", "serve_forever", "exit", "quit", "main", "print", "input"}


class Proyecto:
    def __init__(self, nodo: Path, principal: str) -> None:
        self.nodo = nodo
        self.raiz = nodo / "_proyecto"
        self.principal = self.raiz / principal
        self.origenes: dict[str, list[tuple[Path, int]]] = {}

    def leer(self, archivo: Path) -> str:
        texto, origenes = ensamblado.ensamblar(self.nodo, archivo)
        self.origenes[str(archivo)] = origenes
        # Para que las trazas enseñen el código que se ejecuta, y no el de las marcas.
        linecache.cache[str(archivo)] = (len(texto), None, texto.splitlines(True), str(archivo))
        return texto

    def situar(self, archivo: str, linea: int | None) -> tuple[str, int | None]:
        """De una línea del código ya junto, al archivo y la línea donde se edita."""
        origenes = self.origenes.get(archivo)
        if not origenes or not linea or linea > len(origenes):
            return archivo, linea
        return str(origenes[linea - 1][0]), origenes[linea - 1][1]


class CargadorDePiezas(SourceFileLoader):
    """Como el de Python, pero junta el código que está repartido en nodos."""

    proyecto: Proyecto

    def source_to_code(self, datos, ruta, *, _optimize=-1):
        return compile(self.proyecto.leer(Path(ruta)), ruta, "exec", dont_inherit=True, optimize=_optimize)

    def path_stats(self, ruta: str) -> dict:
        raise OSError  # sin copia compilada: no se enteraría de los cambios en las piezas


class BuscadorDePiezas(MetaPathFinder):
    def __init__(self, proyecto: Proyecto) -> None:
        self.proyecto = proyecto

    def find_spec(self, nombre, ruta=None, objetivo=None):
        spec = PathFinder.find_spec(nombre, ruta, objetivo)
        if spec is None or type(spec.loader) is not SourceFileLoader:
            return None
        if not Path(spec.origin).is_relative_to(self.proyecto.raiz):
            return None
        spec.loader = CargadorDePiezas(spec.loader.name, spec.loader.path)
        spec.loader.proyecto = self.proyecto
        return spec


class SinRecargador(MetaPathFinder):
    """Flask, en modo de depuración, se abre a sí mismo otra vez leyendo el archivo del disco.

    Ahí el código puede estar repartido, así que se queda con el proceso que ya hay.
    """

    def find_spec(self, nombre, ruta=None, objetivo=None):
        if nombre != "werkzeug._reloader":
            return None
        spec = PathFinder.find_spec(nombre, ruta, objetivo)
        cargar = spec.loader.exec_module

        def cargar_sin_recargar(modulo):
            cargar(modulo)
            modulo.run_with_reloader = lambda servir, *_, **__: servir()

        spec.loader.exec_module = cargar_sin_recargar
        return spec


def preparar_rutas(proyecto: Proyecto) -> str | None:
    """Deja `sys.path` como si se hubiera ejecutado el archivo. Devuelve su paquete, si lo tiene."""
    carpeta = proyecto.principal.parent
    paquete = None
    if (carpeta / "__init__.py").is_file() and _importa_lo_de_al_lado(proyecto.principal):
        partes = []
        while carpeta != proyecto.raiz and (carpeta / "__init__.py").is_file():
            partes.insert(0, carpeta.name)
            carpeta = carpeta.parent
        paquete = ".".join(partes) or None
    sys.path[0] = str(carpeta)
    if carpeta != proyecto.raiz:
        sys.path.insert(1, str(proyecto.raiz))
    sys.meta_path[:0] = [SinRecargador(), BuscadorDePiezas(proyecto)]
    return paquete


def _importa_lo_de_al_lado(archivo: Path) -> bool:
    try:
        arbol = ast.parse(ensamblado.leer_texto(archivo))
    except SyntaxError:
        return False
    return any(isinstance(n, ast.ImportFrom) and n.level for n in ast.walk(arbol))


def ejecutar_archivo(proyecto: Proyecto, archivo: Path, nombre: str, paquete: str | None, sin_arrancar=False):
    modulo = types.ModuleType(nombre)
    modulo.__file__ = str(archivo)
    modulo.__package__ = paquete
    sys.modules[nombre] = modulo
    codigo = proyecto.leer(archivo)
    if sin_arrancar:
        codigo = _quitar_arranque(ast.parse(codigo, str(archivo)))
    exec(compile(codigo, str(archivo), "exec", dont_inherit=True), modulo.__dict__)
    return modulo


def _quitar_arranque(arbol: ast.Module) -> ast.Module:
    """Deja las definiciones y los preparativos, y quita lo que pone en marcha el programa."""
    propias = {n.name for n in arbol.body if isinstance(n, ensamblado.FUNCIONES)}

    def arranca(n: ast.stmt) -> bool:
        if isinstance(n, ast.While):
            return True
        if not isinstance(n, ast.Expr) or not isinstance(n.value, ast.Call):
            return False
        funcion = n.value.func
        nombre = funcion.attr if isinstance(funcion, ast.Attribute) else getattr(funcion, "id", "")
        return nombre in ARRANQUE or (isinstance(funcion, ast.Name) and nombre in propias)

    arbol.body = [n for n in arbol.body if not arranca(n)]
    return arbol


def ejecutar_funcion(proyecto: Proyecto, paquete: str | None, archivo: str, nombre: str, textos: dict) -> dict:
    """Llama a una función suelta, sin arrancar el resto del programa."""
    ruta = proyecto.raiz / archivo
    if ruta == proyecto.principal:
        modulo = ejecutar_archivo(proyecto, ruta, ruta.stem, paquete, sin_arrancar=True)
    else:
        base = next(Path(p) for p in sys.path[:2] if ruta.is_relative_to(p))
        partes = list(ruta.relative_to(base).with_suffix("").parts)
        modulo = importlib.import_module(".".join(partes[:-1] if partes[-1] == "__init__" else partes))
    definicion = next(
        n for n in ast.parse(proyecto.leer(ruta)).body if isinstance(n, ensamblado.FUNCIONES) and n.name == nombre
    )
    campos = funciones.campos_de_codigo(definicion)
    resultado = getattr(modulo, nombre)(**funciones.argumentos_de_codigo(campos, textos))
    if inspect.iscoroutine(resultado):
        resultado = asyncio.run(resultado)
    return funciones.presentar(resultado)


# Errores


def describir_error(proyecto: Proyecto, error: BaseException) -> dict:
    """El error, con las líneas donde se editan y sin los pasos de este archivo."""
    traza = traceback.TracebackException.from_exception(error)
    lugar = None
    vistas, pendientes = set(), [traza]
    while pendientes:
        una = pendientes.pop()
        if una is None or id(una) in vistas:
            continue
        vistas.add(id(una))
        pendientes += [una.__cause__, una.__context__]
        for paso in una.stack:
            paso.line  # se lee ahora, con la línea del código junto
            paso.filename, paso.lineno = proyecto.situar(paso.filename, paso.lineno)
        una.stack[:] = [p for p in una.stack if not _es_de_aes(p.filename)]
        if una is traza:
            propios = [p for p in una.stack if Path(p.filename).is_relative_to(proyecto.nodo)]
            if propios:
                lugar = {"ruta": propios[-1].filename, "linea": propios[-1].lineno}
        if isinstance(getattr(una, "filename", None), str) and una.lineno:
            una.filename, linea = proyecto.situar(una.filename, int(una.lineno))
            una.lineno = str(linea)
            if una is traza and Path(una.filename).is_relative_to(proyecto.nodo):
                lugar = {"ruta": una.filename, "linea": linea}
    return {
        "mensaje": "".join(traza.format_exception_only()).strip().split("\n")[-1],
        "traza": "".join(traza.format()).rstrip(),
        "lugar": lugar,
    }


def _es_de_aes(archivo: str) -> bool:
    return archivo.startswith("<frozen") or Path(archivo).parent == NUCLEO


def main() -> None:
    encargo = json.loads(sys.argv[1])
    proyecto = Proyecto(Path(encargo["nodo"]), encargo["principal"])
    informe = Path(encargo["informe"])
    sys.argv = [str(proyecto.principal)]

    def anotar(datos: dict) -> None:
        informe.write_text(json.dumps(datos), encoding="utf-8")

    try:
        paquete = preparar_rutas(proyecto)
        if encargo.get("funcion"):
            anotar({"resultado": ejecutar_funcion(proyecto, paquete, **encargo["funcion"])})
        else:
            ejecutar_archivo(proyecto, proyecto.principal, "__main__", paquete)
    except KeyboardInterrupt:
        raise SystemExit(1) from None
    except Exception as error:
        detalle = describir_error(proyecto, error)
        anotar({"error": detalle})
        if not encargo.get("funcion"):
            print(detalle["traza"], file=sys.stderr, flush=True)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
