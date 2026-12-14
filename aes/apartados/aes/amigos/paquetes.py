"""Módulos dentro de un archivo .aes: cómo se meten, cómo se comprueban y cómo se añaden.

Un archivo .aes es JSON. Leerlo no ejecuta nada: el código que traiga solo son textos
hasta que alguien decide añadirlo con `instalar`.
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import uuid
from collections.abc import Callable, Iterator
from datetime import datetime
from pathlib import Path

from aes.nucleo import Entorno, ErrorModulo, Nodo, codigo
from aes.nucleo.codigo import ENGANOSOS, RESERVADOS, es_nombre_valido
from aes.nucleo.funciones import PROGRAMA
from aes.nucleo.generador import carpeta_libre, esqueleto

FORMATO = "aes-envio"
VERSION = 1
PROYECTO, PLANTILLA, ESTRUCTURA = "proyecto", "plantilla", "estructura"

MAX_BYTES = 20 * 1024 * 1024
MAX_MODULOS = 2000
MAX_NIVELES = 30
MAX_MENSAJE = 20_000
MAX_NOMBRE = 60

DANADO = "este archivo no es un envío de AES, o está dañado"
NO_ES_CODIGO = {"__pycache__"}
PARTE_DE_ID = re.compile(r"[^\W\d_]\w{0,79}")


# Meter módulos


def empaquetar(entorno: Entorno, ids: list[str], con_codigo: bool = True) -> list[dict]:
    """Describe los módulos elegidos y todo lo que contienen, con su código o sin él."""
    modulos = [_empaquetar(entorno, entorno.nodos[id], con_codigo) for id in _raices(entorno, ids)]
    if not modulos:
        raise ErrorModulo("elige al menos un módulo")
    if resumir(modulos)["bytes"] > MAX_BYTES:
        raise ErrorModulo("ocupa demasiado: el límite son 20 MB")
    return modulos


def _raices(entorno: Entorno, ids: list[str]) -> list[str]:
    """Quita los que ya van dentro de otro."""
    elegidos = set(ids)
    for id in elegidos:
        if id not in entorno.nodos:
            raise ErrorModulo(f"no existe el módulo '{id}'")
    if PROGRAMA in elegidos:
        raise ErrorModulo("el programa AES no se comparte entero: elige sus funciones")
    return [
        id
        for id in entorno.nodos
        if id in elegidos and not any(id.startswith(f"{otro}.") for otro in elegidos)
    ]


def _empaquetar(entorno: Entorno, nodo: Nodo, con_codigo: bool) -> dict:
    for parte in nodo.id.split("."):
        if not _es_carpeta_valida(parte):
            raise ErrorModulo(f"la carpeta '{parte}' tiene un nombre que no se puede compartir")
    modulo = nodo.modulo
    return {
        "id": nodo.id,
        "nombre": str(modulo.nombre or _carpeta(nodo.id)) if modulo else _carpeta(nodo.id),
        "descripcion": str(modulo.descripcion) if modulo else "",
        "jerarquia": bool(modulo and modulo.jerarquia),
        "archivos": _leer_archivos(entorno, nodo) if con_codigo else {},
        "hijos": [_empaquetar(entorno, hijo, con_codigo) for hijo in nodo.hijos],
    }


def _leer_archivos(entorno: Entorno, nodo: Nodo) -> dict[str, str | dict]:
    raiz = entorno.raiz.joinpath(*nodo.id.split("."))
    submodulos = {_carpeta(hijo.id) for hijo in nodo.hijos}
    archivos = {}
    for carpeta, carpetas, nombres in os.walk(raiz):
        omitidas = NO_ES_CODIGO | (submodulos if Path(carpeta) == raiz else set())
        carpetas[:] = sorted(c for c in carpetas if c not in omitidas and not c.startswith("."))
        for nombre in sorted(nombres):
            archivo = Path(carpeta, nombre)
            if nombre.startswith(".") or archivo.suffix == ".pyc" or archivo.is_symlink():
                continue
            if not all(es_nombre_valido(parte) for parte in archivo.relative_to(raiz).parts):
                raise ErrorModulo(f"'{nombre}' tiene un nombre que no se puede compartir")
            if archivo.stat().st_size > MAX_BYTES:
                raise ErrorModulo(f"'{nombre}' ocupa demasiado: el límite son 20 MB")
            archivos[archivo.relative_to(raiz).as_posix()] = _como_texto(archivo.read_bytes())
    return archivos


def _como_texto(contenido: bytes) -> str | dict:
    """Los textos van tal cual, para poder revisarlos; lo demás, en base64."""
    try:
        texto = contenido.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = "\0"
    return {"base64": base64.b64encode(contenido).decode()} if "\0" in texto else texto


# Leer lo que llega


def leer(texto: str) -> dict:
    """Comprueba un archivo .aes y devuelve solo lo que se espera de él."""
    try:
        datos = json.loads(texto)
        if datos["formato"] != FORMATO:
            raise ErrorModulo(DANADO)
        if datos["version"] > VERSION:
            raise ErrorModulo("lo ha creado una versión más nueva de AES: actualiza la tuya para abrirlo")
        adjunto = datos["adjunto"]
        return {
            "formato": FORMATO,
            "version": VERSION,
            "id": _texto(datos["id"], 64),
            "fecha": datetime.fromisoformat(datos["fecha"]).isoformat(timespec="seconds"),
            "de": {"id": _texto(datos["de"]["id"], 64), "nombre": limpiar_nombre(datos["de"]["nombre"])},
            "mensaje": _texto(datos["mensaje"], MAX_MENSAJE),
            "adjunto": None if adjunto is None else _leer_adjunto(adjunto),
        }
    except (KeyError, TypeError, ValueError, AttributeError, RecursionError):
        raise ErrorModulo(DANADO) from None


def limpiar_nombre(nombre: str) -> str:
    nombre = " ".join(ENGANOSOS.sub("", _texto(nombre, 1000)).split())[:MAX_NOMBRE]
    if not nombre:
        raise ErrorModulo("falta el nombre")
    return nombre


def _texto(valor: object, maximo: int) -> str:
    if not isinstance(valor, str) or len(valor) > maximo:
        raise ValueError
    valor.encode()  # un texto que no se pueda guardar falla aquí, y no a medias
    return valor


def _leer_adjunto(adjunto: dict) -> dict:
    if adjunto["tipo"] not in (PROYECTO, PLANTILLA, ESTRUCTURA):
        raise ValueError
    con_codigo = adjunto["tipo"] != ESTRUCTURA
    modulos = [_leer_modulo(m, None, con_codigo, 1) for m in adjunto["modulos"]]
    ids = [m["id"] for m in recorrer(modulos)]
    if not ids or len(ids) > MAX_MODULOS or len({id.casefold() for id in ids}) != len(ids):
        raise ValueError
    if adjunto["tipo"] == PLANTILLA and len(modulos) != 1:
        raise ValueError
    return {"tipo": adjunto["tipo"], "modulos": modulos}


def _leer_modulo(m: dict, padre: str | None, con_codigo: bool, nivel: int) -> dict:
    id = _texto(m["id"], 1000)
    if nivel > MAX_NIVELES or not all(_es_carpeta_valida(parte) for parte in id.split(".")):
        raise ValueError
    if padre is not None and id.rpartition(".")[0] != padre:
        raise ValueError
    hijos = [_leer_modulo(hijo, id, con_codigo, nivel + 1) for hijo in m["hijos"]]
    submodulos = {_carpeta(hijo["id"]).casefold() for hijo in hijos}
    return {
        "id": id,
        "nombre": _texto(m["nombre"], 500),
        "descripcion": _texto(m["descripcion"], 5000),
        "jerarquia": m["jerarquia"] is True,
        "archivos": _leer_contenidos(m["archivos"], submodulos) if con_codigo else {},
        "hijos": hijos,
    }


def _leer_contenidos(archivos: dict, submodulos: set[str]) -> dict[str, str | dict]:
    """Ninguna ruta puede salirse de la carpeta del módulo, ni colar otro módulo sin decirlo."""
    if "__init__.py" not in archivos or len({ruta.casefold() for ruta in archivos}) != len(archivos):
        raise ValueError
    limpios = {}
    for ruta, contenido in archivos.items():
        partes = ruta.split("/")
        if not all(es_nombre_valido(parte) for parte in partes):
            raise ValueError
        if len(partes) > 1:
            carpeta = partes[0].casefold()
            es_otro_modulo = partes[1].casefold() == "__init__.py" and carpeta[0] != "_"
            if carpeta in submodulos or es_otro_modulo:
                raise ValueError
        if isinstance(contenido, str):
            limpios[ruta] = _texto(contenido, MAX_BYTES)
        else:
            base64.b64decode(contenido["base64"], validate=True)
            limpios[ruta] = {"base64": contenido["base64"]}
    return limpios


def _es_carpeta_valida(parte: str) -> bool:
    return bool(PARTE_DE_ID.fullmatch(parte) and not RESERVADOS.fullmatch(parte))


# Revisar


def recorrer(modulos: list[dict]) -> Iterator[dict]:
    for modulo in modulos:
        yield modulo
        yield from recorrer(modulo["hijos"])


def resumir(modulos: list[dict]) -> dict:
    todos = list(recorrer(modulos))
    contenidos = [contenido for m in todos for contenido in m["archivos"].values()]
    return {
        "nombres": [m["nombre"] for m in modulos],
        "modulos": len(todos),
        "archivos": len(contenidos),
        "bytes": sum(len(c["base64"]) * 3 // 4 if isinstance(c, dict) else len(c.encode()) for c in contenidos),
        "arbol": _esquema(modulos),
    }


def _esquema(modulos: list[dict]) -> list[dict]:
    """Lo justo para dibujarlos."""
    return [
        {"nombre": m["nombre"], "archivos": len(m["archivos"]), "hijos": _esquema(m["hijos"])} for m in modulos
    ]


def citados_fuera(modulos: list[dict]) -> list[str]:
    """Los módulos que necesitan estos y que no están entre ellos."""
    citados: set[str] = set()
    for modulo in recorrer(modulos):
        for ruta, contenido in modulo["archivos"].items():
            if ruta.endswith(".py") and isinstance(contenido, str):
                try:
                    citados |= codigo.ids_citados(contenido)
                except (SyntaxError, ValueError):
                    pass  # ya se verá el error al cargarlo
    return sorted(citados - {m["id"] for m in recorrer(modulos)})


def revisar(entorno: Entorno, modulos: list[dict]) -> dict:
    """Lo que conviene saber antes de añadir unos módulos."""
    ilegibles, enganosos = [], []
    for modulo in recorrer(modulos):
        for ruta, contenido in modulo["archivos"].items():
            lugar = f"{modulo['nombre']}/{ruta}"
            if isinstance(contenido, dict):
                ilegibles.append(lugar)
            elif ENGANOSOS.search(contenido):
                enganosos.append(lugar)
    return {
        "faltan": [id for id in citados_fuera(modulos) if id not in entorno.nodos],
        "ilegibles": ilegibles,
        "enganosos": enganosos,
        "destinos": _proponer_destinos(entorno, modulos),
    }


def _proponer_destinos(entorno: Entorno, modulos: list[dict]) -> list[dict]:
    """El mismo sitio que tenían, si aquí existe; con otro nombre, si está ocupado."""
    destinos, usados = [], set()
    for modulo in modulos:
        padre, _, carpeta = modulo["id"].rpartition(".")
        if padre not in entorno.nodos:
            es_funcion = modulo["id"].startswith(f"{PROGRAMA}.") and PROGRAMA in entorno.nodos
            padre = PROGRAMA if es_funcion else ""
        carpeta = re.sub(r"[^a-z0-9_]", "_", carpeta.lower())
        libre, n = carpeta, 1
        while (padre, libre) in usados or entorno.raiz.joinpath(*padre.split("."), libre).exists():
            n += 1
            libre = f"{carpeta}_{n}"
        usados.add((padre, libre))
        destinos.append({"padre": padre, "carpeta": libre})
    return destinos


# Añadir


def instalar(
    entorno: Entorno, adjunto: dict, destinos: list[dict], taller: Path, nombre: str | None = None
) -> list[str]:
    """Añade los módulos al proyecto y devuelve sus ids. Empiezan a funcionar al recargar.

    O entran todos o no entra ninguno, y nunca se sobrescribe un módulo que ya exista.
    """
    modulos = adjunto["modulos"]
    ids = [".".join(filter(None, (d["padre"], d["carpeta"]))) for d in destinos]
    if len(ids) != len(modulos) or len(set(ids)) != len(ids):
        raise ErrorModulo("cada módulo necesita un sitio distinto")
    carpetas = [carpeta_libre(entorno.raiz, id) for id in ids]
    cambios = {m["id"]: id for m, id in zip(modulos, ids)}

    def traducir(id: str) -> str:
        """Si un módulo cambia de sitio, quienes lo citan tienen que seguir encontrándolo."""
        for viejo, nuevo in cambios.items():
            if id == viejo or id.startswith(f"{viejo}."):
                return nuevo + id[len(viejo) :]
        return id

    # Se prepara aparte y se mueve al final: un fallo a medias no deja restos en el proyecto.
    obra = taller / uuid.uuid4().hex
    movidas = []
    try:
        preparadas = []
        for i, (modulo, id) in enumerate(zip(modulos, ids)):
            preparada = obra / str(i) / _carpeta(id)
            preparada.parent.mkdir(parents=True)
            _escribir(modulo, id, preparada, adjunto["tipo"] != ESTRUCTURA, traducir)
            if nombre:
                _renombrar(preparada / "__init__.py", nombre)
            preparadas.append(preparada)
        for preparada, carpeta in zip(preparadas, carpetas):
            os.rename(preparada, carpeta)
            movidas.append(carpeta)
    except OSError as error:
        for carpeta in movidas:
            shutil.rmtree(carpeta, ignore_errors=True)
        raise ErrorModulo(f"no se ha podido escribir en el disco: {error.strerror}") from error
    finally:
        shutil.rmtree(obra, ignore_errors=True)
    return ids


def _escribir(modulo: dict, id: str, carpeta: Path, con_codigo: bool, traducir: Callable[[str], str]) -> None:
    carpeta.mkdir()
    archivos = modulo["archivos"]
    if not con_codigo:
        texto = esqueleto(id, modulo["nombre"], modulo["descripcion"], modulo["jerarquia"])
        archivos = {"__init__.py": texto}
    for ruta, contenido in archivos.items():
        archivo = carpeta / ruta
        archivo.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(contenido, dict):
            archivo.write_bytes(base64.b64decode(contenido["base64"]))
            continue
        if ruta.endswith(".py"):
            try:
                contenido = codigo.cambiar_ids(contenido, traducir)
            except (SyntaxError, ValueError):
                pass  # se añade tal cual: el error se verá en el mapa, como el de cualquier módulo
        archivo.write_bytes(contenido.encode())
    for hijo in modulo["hijos"]:
        ultimo = _carpeta(hijo["id"])
        _escribir(hijo, f"{id}.{ultimo}", carpeta / ultimo, con_codigo, traducir)


def _renombrar(archivo: Path, nombre: str) -> None:
    texto = archivo.read_bytes().decode()
    try:
        clase = codigo.clase_de_modulo(texto)
        archivo.write_bytes(codigo.poner_atributo(texto, clase, "nombre", nombre).encode())
    except (SyntaxError, ErrorModulo):
        pass  # sin una clase reconocible, conserva el nombre de la plantilla


def _carpeta(id: str) -> str:
    return id.rpartition(".")[2]
