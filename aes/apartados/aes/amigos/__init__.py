"""Mensajes y módulos para compartir con amigos, en archivos .aes.

AES no envía nada por internet: crea el archivo y lo mandas tú por donde quieras. Lo que
llega se puede leer y revisar sin que se ejecute nada hasta que decides añadirlo.
"""

import json
import os
import subprocess
import uuid
from datetime import datetime

from aes.nucleo import ErrorModulo, Modulo, accion

from . import instalador, paquetes
from .almacen import Almacen
from .paquetes import ESTRUCTURA, PLANTILLA, PROYECTO

RECIENTES = 6  # envíos que se ven en el mapa


class Amigos(Modulo):
    nombre = 'Amigos'
    descripcion = 'Mensajes, proyectos, plantillas y estructuras en archivos que mandas tú'
    orden = 1

    def iniciar(self):
        self.almacen = Almacen(self.entorno.carpeta_de_datos(self.id))

    @accion
    def estado(self):
        perfil = self.almacen.perfil()
        amigos, recientes = [], []
        for a in self.almacen.amigos():
            envios = a["envios"]
            recientes += [{**e, "amigo": a["clave"], "con": a["nombre"]} for e in reversed(envios[-RECIENTES:])]
            amigos.append(
                {
                    "clave": a["clave"],
                    "nombre": a["nombre"],
                    "ultimo": envios[-1] if envios else None,
                    "envios": len(envios),
                    "modulos": sum(e["adjunto"]["modulos"] for e in envios if e["adjunto"]),
                }
            )
        recientes.sort(key=lambda e: e["anotado"], reverse=True)
        # Primero con quien has hablado hace menos; el resto, por orden alfabético.
        amigos.sort(key=lambda a: a["nombre"].casefold())
        amigos.sort(key=lambda a: a["ultimo"]["anotado"] if a["ultimo"] else "", reverse=True)
        plantillas = [
            {
                "clave": p["clave"],
                "nombre": p["nombre"],
                "descripcion": p["descripcion"],
                "resumen": paquetes.resumir(p["modulos"]),
            }
            for p in self.almacen.plantillas()
        ]
        return {
            "nombre": perfil and perfil["nombre"],
            "amigos": amigos,
            "recientes": recientes[:RECIENTES],
            "plantillas": plantillas,
        }

    @accion
    def conversacion(self, amigo):
        datos = self.almacen.amigo(amigo)
        return {"clave": amigo, "nombre": datos["nombre"], "envios": datos["envios"]}

    # Personas

    @accion
    def poner_nombre(self, nombre):
        self.almacen.guardar_perfil(paquetes.limpiar_nombre(nombre))

    @accion
    def crear_amigo(self, nombre):
        return self.almacen.crear_amigo(paquetes.limpiar_nombre(nombre))["clave"]

    @accion
    def renombrar_amigo(self, amigo, nombre):
        nombre = paquetes.limpiar_nombre(nombre)
        with self.almacen.cerrojo:
            self.almacen.exigir_nombre_libre(nombre, menos=amigo)
            self.almacen.guardar_amigo({**self.almacen.amigo(amigo), "nombre": nombre})

    @accion
    def borrar_amigo(self, amigo):
        self.almacen.borrar_amigo(amigo)

    # Enviar

    @accion
    def preparar(self, adjunto):
        """Lo que llevaría el archivo exactamente, para verlo antes de crearlo."""
        contenido = self._reunir(adjunto)
        modulos = contenido["modulos"]
        return {**contenido, "resumen": paquetes.resumir(modulos), "fuera": paquetes.citados_fuera(modulos)}

    @accion
    def enviar(self, amigo, mensaje, adjunto=None):
        perfil = self.almacen.perfil()
        if perfil is None:
            raise ErrorModulo("antes di cómo te llamas")
        if len(mensaje) > paquetes.MAX_MENSAJE:
            raise ErrorModulo("el mensaje es demasiado largo")
        if not mensaje.strip() and not adjunto:
            raise ErrorModulo("escribe un mensaje o adjunta algo")
        envio = {
            "formato": paquetes.FORMATO,
            "version": paquetes.VERSION,
            "id": uuid.uuid4().hex,
            "fecha": _ahora(),
            "de": perfil,
            "mensaje": mensaje.strip(),
            "adjunto": self._reunir(adjunto) if adjunto else None,
        }
        return self._anotar(amigo, "enviado", envio)

    def _reunir(self, adjunto):
        """Los módulos que pide `adjunto`: { tipo, ids } o { plantilla: clave }."""
        if "plantilla" in adjunto:
            return {"tipo": PLANTILLA, "modulos": self.almacen.plantilla(adjunto["plantilla"])["modulos"]}
        tipo = adjunto["tipo"]
        modulos = paquetes.empaquetar(self.entorno, adjunto["ids"], con_codigo=tipo != ESTRUCTURA)
        if tipo == PLANTILLA and len(modulos) != 1:
            raise ErrorModulo("una plantilla sale de un solo módulo, con todo lo que contiene")
        return {"tipo": tipo, "modulos": modulos}

    @accion
    def copiar(self, amigo, envio):
        """Copia el archivo, para pegarlo en WhatsApp, en un correo o en una carpeta."""
        archivo = self.almacen.archivo(amigo, envio)
        _solo_windows()
        subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -LiteralPath $env:AES_ARCHIVO"],
            env={**os.environ, "AES_ARCHIVO": str(archivo)},
            creationflags=subprocess.CREATE_NO_WINDOW,
            capture_output=True,
            timeout=20,
            check=True,
        )

    @accion
    def mostrar(self, amigo, envio):
        _mostrar(self.almacen.archivo(amigo, envio))

    @accion
    def preparar_aes(self):
        """Un .zip con el programa, para quien aún no lo tiene."""
        _solo_windows()
        _mostrar(instalador.crear(self.entorno, self.id, self.almacen.carpeta / "AES para un amigo.zip"))

    # Recibir

    @accion
    def abrir(self, texto, amigo=None):
        """Guarda un archivo recibido en la conversación de quien lo manda.

        Si no está claro de quién es, devuelve `dudoso` para preguntarlo. Se vuelve a
        llamar entonces con la clave de ese `amigo`, o con "nuevo".
        """
        envio = paquetes.leer(texto)
        perfil = self.almacen.perfil()
        if perfil and envio["de"]["id"] == perfil["id"]:
            raise ErrorModulo("este archivo lo has creado tú: mándaselo a tu amigo para que lo abra en su AES")
        with self.almacen.cerrojo:
            remitente = self._reconocer(envio["de"], amigo)
            if "dudoso" in remitente:
                return remitente
            repetido = any(e["id"] == envio["id"] for e in remitente["envios"])
            if not repetido:
                self._anotar(remitente["clave"], "recibido", envio)
            return {"amigo": remitente["clave"], "envio": envio["id"], "repetido": repetido}

    def _reconocer(self, de, elegido):
        """Quién de la lista manda un archivo. A los amigos añadidos a mano aún no se les conoce el id."""
        amigos = self.almacen.amigos()
        for amigo in amigos:
            if amigo["persona"] == de["id"]:
                return amigo
        sin_conocer = {a["clave"]: a for a in amigos if a["persona"] is None}
        suyo = next((a for a in sin_conocer.values() if a["nombre"].casefold() == de["nombre"].casefold()), None)
        suyo = suyo or sin_conocer.get(elegido)
        if suyo:
            return self.almacen.guardar_amigo({**suyo, "persona": de["id"]})
        if sin_conocer and elegido != "nuevo":
            candidatos = [{"clave": a["clave"], "nombre": a["nombre"]} for a in sin_conocer.values()]
            return {"dudoso": de["nombre"], "candidatos": candidatos}
        return self.almacen.crear_amigo(_sin_repetir(de["nombre"], amigos), de["id"])

    def _anotar(self, amigo, sentido, envio):
        adjunto = envio["adjunto"]
        resumen = adjunto and {"tipo": adjunto["tipo"], **paquetes.resumir(adjunto["modulos"])}
        asunto = ", ".join(resumen["nombres"])[:40] if resumen else "mensaje"
        cuando = datetime.fromisoformat(envio["fecha"]).strftime("%Y-%m-%d %H.%M")
        anotacion = {
            "id": envio["id"],
            "sentido": sentido,
            "fecha": envio["fecha"],
            "anotado": _ahora(),
            "mensaje": envio["mensaje"],
            "adjunto": resumen,
        }
        texto = json.dumps(envio, ensure_ascii=False)
        return self.almacen.anotar(amigo, anotacion, texto, f"{envio['de']['nombre']} - {asunto} - {cuando}")

    def _adjunto(self, amigo, envio):
        adjunto = paquetes.leer(self.almacen.archivo(amigo, envio).read_text(encoding="utf-8"))["adjunto"]
        if not adjunto:
            raise ErrorModulo("este envío solo trae un mensaje")
        return adjunto

    @accion
    def contenido(self, amigo, envio):
        """Todo lo que trae un envío, con su código, para revisarlo antes de añadirlo."""
        return self._revisar(self._adjunto(amigo, envio))

    def _revisar(self, adjunto):
        modulos = adjunto["modulos"]
        return {**adjunto, "resumen": paquetes.resumir(modulos), **paquetes.revisar(self.entorno, modulos)}

    @accion
    def anadir(self, amigo, envio, destinos):
        ids = paquetes.instalar(self.entorno, self._adjunto(amigo, envio), destinos, self.almacen.carpeta)
        self.almacen.cambiar_envio(amigo, envio, anadido=ids)
        return ids

    # Plantillas

    @accion
    def guardar_plantilla(self, modulo):
        """Guarda uno de tus módulos, con lo que contiene, para crear otros a partir de él."""
        contenido = self._reunir({"tipo": PLANTILLA, "ids": [modulo]})
        return self.almacen.guardar_plantilla(contenido["modulos"][0])["clave"]

    @accion
    def guardar_plantilla_recibida(self, amigo, envio):
        adjunto = self._adjunto(amigo, envio)
        if adjunto["tipo"] != PLANTILLA:
            raise ErrorModulo("este envío no trae una plantilla")
        plantilla = self.almacen.guardar_plantilla(adjunto["modulos"][0])
        self.almacen.cambiar_envio(amigo, envio, plantilla=plantilla["nombre"])

    @accion
    def ver_plantilla(self, plantilla):
        return self._revisar({"tipo": PLANTILLA, "modulos": self.almacen.plantilla(plantilla)["modulos"]})

    @accion
    def usar_plantilla(self, plantilla, nombre, destino):
        adjunto = {"tipo": PROYECTO, "modulos": self.almacen.plantilla(plantilla)["modulos"]}
        nombre = paquetes.limpiar_nombre(nombre)
        return paquetes.instalar(self.entorno, adjunto, [destino], self.almacen.carpeta, nombre)

    @accion
    def borrar_plantilla(self, plantilla):
        self.almacen.borrar_plantilla(plantilla)


def _ahora():
    return datetime.now().astimezone().isoformat(timespec="seconds")


def _sin_repetir(nombre, amigos):
    usados = {a["nombre"].casefold() for a in amigos}
    libre, n = nombre, 1
    while libre.casefold() in usados:
        n += 1
        libre = f"{nombre} ({n})"
    return libre


def _solo_windows():
    if os.name != "nt":
        raise ErrorModulo("esto solo está disponible en Windows")


def _mostrar(archivo):
    _solo_windows()
    # Como texto y no como lista: el Explorador no entiende las comillas que pondría Python.
    subprocess.Popen(f'explorer /select,"{archivo}"')
