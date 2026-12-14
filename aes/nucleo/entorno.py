"""Descubre los módulos que hay en disco, los inicia en orden y los detiene."""

from __future__ import annotations

import importlib
import pkgutil
import traceback
from collections.abc import Iterable
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from types import ModuleType

from .modulo import ErrorModulo, Modulo


class Estado(Enum):
    PENDIENTE = "pendiente"
    ACTIVO = "activo"
    DESHABILITADO = "deshabilitado"
    ERROR = "error"


@dataclass
class Nodo:
    """Un módulo dentro del árbol, exista o no una instancia válida de él."""

    id: str
    modulo: Modulo | None = None
    estado: Estado = Estado.PENDIENTE
    error: Exception | None = None
    hijos: list[Nodo] = field(default_factory=list)

    def fallar(self, error: Exception) -> None:
        self.estado = Estado.ERROR
        self.error = error

    def explicacion(self) -> str:
        """El error en texto; con su traza si viene del código del módulo."""
        if self.error is None or isinstance(self.error, ErrorModulo):
            return str(self.error or "")
        return "".join(traceback.format_exception(self.error)).rstrip()


class Entorno:
    """Árbol de módulos cargado a partir de un paquete de Python.

    El fallo de un módulo queda anotado en su nodo y afecta solo a quienes
    dependen de él; el resto del entorno sigue funcionando.
    """

    def __init__(self, paquete: str = "aes.apartados") -> None:
        self.nodos: dict[str, Nodo] = {}
        self._iniciados: list[Nodo] = []
        raiz = importlib.import_module(paquete)
        self.raiz = Path(raiz.__path__[0])
        self.apartados = self._descubrir(raiz, "")

    def __enter__(self) -> Entorno:
        self.iniciar()
        return self

    def __exit__(self, *_: object) -> None:
        self.detener()

    @property
    def errores(self) -> list[Nodo]:
        return [nodo for nodo in self.nodos.values() if nodo.error]

    def obtener(self, id: str) -> Modulo:
        """Devuelve un módulo activo, p. ej. `obtener("matematico.algebra")`."""
        nodo = self.nodos.get(id)
        if nodo is None:
            raise ErrorModulo(f"no existe el módulo '{id}'")
        if nodo.estado is not Estado.ACTIVO:
            raise ErrorModulo(
                f"el módulo '{id}' no está activo (estado: {nodo.estado.value}); "
                "si lo necesitas al iniciar, añádelo a 'requiere'"
            )
        return nodo.modulo

    def carpeta_de_datos(self, id: str) -> Path:
        """Donde un módulo guarda sus archivos: `self.entorno.carpeta_de_datos(self.id)`.

        Está fuera de su código, así que no se va con él al borrarlo ni al compartirlo.
        """
        carpeta = self.raiz.parent / "datos" / id
        carpeta.mkdir(parents=True, exist_ok=True)
        return carpeta

    def iniciar(self) -> None:
        for apartado in self.apartados:
            self._iniciar_rama(apartado)

    def detener(self) -> None:
        """Detiene los módulos en orden inverso al de inicio."""
        while self._iniciados:
            nodo = self._iniciados.pop()
            try:
                nodo.modulo.detener()
            except Exception as error:
                nodo.fallar(error)
            else:
                nodo.estado = Estado.PENDIENTE

    def _descubrir(self, paquete: ModuleType, prefijo: str) -> list[Nodo]:
        encontrados = []
        for nombre in _submodulos(paquete.__path__):
            nodo = Nodo(prefijo + nombre)
            self.nodos[nodo.id] = nodo
            encontrados.append(nodo)
            try:
                codigo = importlib.import_module(f"{paquete.__name__}.{nombre}")
            except Exception as error:
                nodo.fallar(error)
                nodo.hijos = self._anotar_sin_cargar([f"{r}/{nombre}" for r in paquete.__path__], nodo)
                continue
            try:
                nodo.modulo = _clase_de(codigo)(self, nodo.id)
            except Exception as error:
                nodo.fallar(error)
            nodo.hijos = self._descubrir(codigo, f"{nodo.id}.")
        return sorted(
            encontrados,
            key=lambda n: (n.modulo.orden if n.modulo else Modulo.orden, n.id),
        )

    def _anotar_sin_cargar(self, rutas: list[str], padre: Nodo) -> list[Nodo]:
        """Python no puede importar los hijos de un paquete roto, pero siguen existiendo."""
        hijos = []
        for nombre in _submodulos(rutas):
            nodo = Nodo(f"{padre.id}.{nombre}")
            nodo.fallar(ErrorModulo(f"no se puede cargar porque '{padre.id}' tiene un error"))
            self.nodos[nodo.id] = nodo
            nodo.hijos = self._anotar_sin_cargar([f"{ruta}/{nombre}" for ruta in rutas], nodo)
            hijos.append(nodo)
        return hijos

    def _iniciar_rama(self, nodo: Nodo) -> None:
        self._iniciar_nodo(nodo, ())
        for hijo in nodo.hijos:
            self._iniciar_rama(hijo)

    def _iniciar_nodo(self, nodo: Nodo, camino: tuple[str, ...]) -> None:
        if nodo.estado is not Estado.PENDIENTE:
            return
        if nodo.id in camino:
            # Lo recoge el módulo que cierra el ciclo, que es quien falla.
            ciclo = (*camino[camino.index(nodo.id) :], nodo.id)
            raise ErrorModulo(f"dependencia circular: {' -> '.join(ciclo)}")
        camino = (*camino, nodo.id)

        try:
            if not nodo.modulo.habilitado:
                nodo.estado = Estado.DESHABILITADO
                return
            padre = self.nodos.get(nodo.id.rpartition(".")[0])
            if padre is not None:
                self._iniciar_nodo(padre, camino)
                if padre.estado is Estado.DESHABILITADO:
                    nodo.estado = Estado.DESHABILITADO
                    return
                _exigir_activo(padre)
            for id in nodo.modulo.requiere:
                if id not in self.nodos:
                    raise ErrorModulo(f"necesita '{id}', que no existe")
                self._iniciar_nodo(self.nodos[id], camino)
                _exigir_activo(self.nodos[id])
            nodo.modulo.iniciar()
        except Exception as error:
            nodo.fallar(error)
        else:
            nodo.estado = Estado.ACTIVO
            self._iniciados.append(nodo)


def _submodulos(rutas: Iterable[str]) -> list[str]:
    # Los .py sueltos y las carpetas con "_" son código interno de cada módulo.
    return [i.name for i in pkgutil.iter_modules(rutas) if i.ispkg and not i.name.startswith("_")]


def _exigir_activo(nodo: Nodo) -> None:
    if nodo.estado is not Estado.ACTIVO:
        raise ErrorModulo(f"necesita '{nodo.id}', que está en estado {nodo.estado.value}")


def _clase_de(codigo: ModuleType) -> type[Modulo]:
    clases = [
        valor
        for valor in vars(codigo).values()
        if isinstance(valor, type)
        and issubclass(valor, Modulo)
        and valor.__module__ == codigo.__name__
    ]
    if len(clases) != 1:
        raise ErrorModulo(
            f"su __init__.py debe definir una clase que herede de Modulo (hay {len(clases)})"
        )
    if isinstance(clases[0].requiere, str):
        raise ErrorModulo("'requiere' debe ser una tupla: usa (\"id\",) con la coma final")
    return clases[0]
