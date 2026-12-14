"""Lo que Amigos guarda en este equipo: tu nombre, tus amigos, los envíos y las plantillas.

perfil.json
amigos/<clave>/amigo.json   su nombre y el historial
amigos/<clave>/*.aes        los archivos enviados y recibidos
plantillas/<clave>.json
"""

from __future__ import annotations

import json
import os
import re
import threading
import uuid
from pathlib import Path

from aes.nucleo import ErrorModulo, papelera

CLAVE = re.compile(r"[0-9a-f]{12}")


class Almacen:
    def __init__(self, carpeta: Path) -> None:
        self.carpeta = carpeta
        self.cerrojo = threading.RLock()
        for nombre in ("amigos", "plantillas"):
            (carpeta / nombre).mkdir(exist_ok=True)

    # Perfil

    def perfil(self) -> dict | None:
        archivo = self.carpeta / "perfil.json"
        return _leer(archivo) if archivo.exists() else None

    def guardar_perfil(self, nombre: str) -> None:
        with self.cerrojo:
            # Al azar, y no un dato del equipo: solo sirve para que tus amigos te reconozcan.
            previo = self.perfil() or {"id": uuid.uuid4().hex}
            _escribir(self.carpeta / "perfil.json", {**previo, "nombre": nombre})

    # Amigos: { clave, nombre, persona, envios }. `persona` es el id de su perfil, si ya ha escrito.

    def amigos(self) -> list[dict]:
        carpetas = [c for c in (self.carpeta / "amigos").iterdir() if CLAVE.fullmatch(c.name)]
        return [self.amigo(c.name) for c in carpetas if (c / "amigo.json").exists()]

    def amigo(self, clave: str) -> dict:
        return {"clave": clave, **_leer(self._carpeta(clave) / "amigo.json")}

    def crear_amigo(self, nombre: str, persona: str | None = None) -> dict:
        with self.cerrojo:
            self.exigir_nombre_libre(nombre)
            clave = uuid.uuid4().hex[:12]
            (self.carpeta / "amigos" / clave).mkdir()
            return self.guardar_amigo({"clave": clave, "nombre": nombre, "persona": persona, "envios": []})

    def exigir_nombre_libre(self, nombre: str, menos: str | None = None) -> None:
        for amigo in self.amigos():
            if amigo["clave"] != menos and amigo["nombre"].casefold() == nombre.casefold():
                raise ErrorModulo(f"ya tienes a alguien que se llama {nombre}")

    def guardar_amigo(self, amigo: dict) -> dict:
        datos = {campo: valor for campo, valor in amigo.items() if campo != "clave"}
        _escribir(self._carpeta(amigo["clave"]) / "amigo.json", datos)
        return amigo

    def borrar_amigo(self, clave: str) -> None:
        with self.cerrojo:
            papelera.enviar(self._carpeta(clave))

    def _carpeta(self, clave: str) -> Path:
        carpeta = self.carpeta / "amigos" / clave
        if not CLAVE.fullmatch(clave) or not carpeta.is_dir():
            raise ErrorModulo("ese amigo ya no está en tu lista")
        return carpeta

    # Envíos

    def anotar(self, clave: str, envio: dict, texto: str, nombre: str) -> dict:
        """Guarda el archivo de un envío y lo añade al historial."""
        with self.cerrojo:
            amigo = self.amigo(clave)
            archivo = _libre(self._carpeta(clave), _para_archivo(nombre))
            archivo.write_text(texto, encoding="utf-8", newline="\n")
            envio = {**envio, "archivo": archivo.name}
            self.guardar_amigo({**amigo, "envios": [*amigo["envios"], envio]})
            return envio

    def cambiar_envio(self, clave: str, id: str, **cambios: object) -> None:
        with self.cerrojo:
            amigo = self.amigo(clave)
            envios = [{**e, **cambios} if e["id"] == id else e for e in amigo["envios"]]
            self.guardar_amigo({**amigo, "envios": envios})

    def archivo(self, clave: str, id: str) -> Path:
        envio = next((e for e in self.amigo(clave)["envios"] if e["id"] == id), None)
        archivo = envio and self._carpeta(clave) / envio["archivo"]
        if not archivo or not archivo.is_file():
            raise ErrorModulo("ya no está el archivo de este envío")
        return archivo

    # Plantillas: { clave, nombre, descripcion, modulos }

    def plantillas(self) -> list[dict]:
        archivos = [a for a in (self.carpeta / "plantillas").glob("*.json") if CLAVE.fullmatch(a.stem)]
        return sorted((self.plantilla(a.stem) for a in archivos), key=lambda p: p["nombre"].casefold())

    def plantilla(self, clave: str) -> dict:
        return {"clave": clave, **_leer(self._archivo_de_plantilla(clave))}

    def guardar_plantilla(self, modulo: dict) -> dict:
        clave = uuid.uuid4().hex[:12]
        datos = {"nombre": modulo["nombre"], "descripcion": modulo["descripcion"], "modulos": [modulo]}
        _escribir(self.carpeta / "plantillas" / f"{clave}.json", datos)
        return {"clave": clave, **datos}

    def borrar_plantilla(self, clave: str) -> None:
        papelera.enviar(self._archivo_de_plantilla(clave))

    def _archivo_de_plantilla(self, clave: str) -> Path:
        archivo = self.carpeta / "plantillas" / f"{clave}.json"
        if not CLAVE.fullmatch(clave) or not archivo.is_file():
            raise ErrorModulo("esa plantilla ya no existe")
        return archivo


def _leer(archivo: Path) -> dict:
    return json.loads(archivo.read_text(encoding="utf-8"))


def _escribir(archivo: Path, datos: dict) -> None:
    # Se sustituye de golpe: un corte no deja el archivo a medias.
    temporal = archivo.with_suffix(".nuevo")
    temporal.write_text(json.dumps(datos, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
    os.replace(temporal, archivo)


def _para_archivo(nombre: str) -> str:
    limpio = " ".join(re.sub(r'[<>:"/\\|?*\x00-\x1f]+', " ", nombre).split())
    return limpio[:90].strip(" .")


def _libre(carpeta: Path, nombre: str) -> Path:
    archivo, n = carpeta / f"{nombre}.aes", 1
    while archivo.exists():
        n += 1
        archivo = carpeta / f"{nombre} ({n}).aes"
    return archivo
