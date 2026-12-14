"""Sirve la interfaz gráfica en este equipo y la conecta con el entorno."""

from __future__ import annotations

import importlib
import io
import json
import os
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs

from aes.nucleo import Entorno, ErrorModulo, Nodo, codigo, funciones, papelera, proyectos
from aes.nucleo.generador import crear_interfaz, crear_modulo

from .paginas import ServidorDePaginas
from .procesos import Proceso

WEB = Path(__file__).parent / "web"
TIPOS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript"}
# Fijo para que el navegador recuerde las preferencias entre sesiones. El siguiente es el de
# las páginas de los proyectos.
PUERTO = 8420
MAX_PETICION = 64 * 1024 * 1024
MAX_SALIDA = 200_000  # letras de lo que imprime una función
SEGUNDOS_PARA_ABRIR = 60
SEGUNDOS_TRAS_CERRAR = 5


class Sesion:
    """El entorno que muestra la interfaz; se recarga sin reiniciar el programa."""

    def __init__(self, paquete: str = "aes.apartados") -> None:
        self.paquete = paquete
        self.raiz = Path(importlib.import_module(paquete).__path__[0])
        self._cerrojo = threading.RLock()
        self.procesos: dict[str, Proceso] = {}
        self.paginas: ServidorDePaginas | None = None
        self.entorno = Entorno(paquete)
        self.entorno.iniciar()

    def detener(self) -> None:
        for proceso in list(self.procesos.values()):
            proceso.detener()
        with self._cerrojo:
            self.entorno.detener()

    def recargar(self) -> None:
        """Vuelve a leer los módulos del disco, con los cambios que haya en su código."""
        with self._cerrojo:
            self.entorno.detener()
            for nombre in list(sys.modules):
                if nombre == self.paquete or nombre.startswith(f"{self.paquete}."):
                    del sys.modules[nombre]
            importlib.invalidate_caches()
            self.entorno = Entorno(self.paquete)
            self.entorno.iniciar()

    def crear(self, id: str, nombre: str, descripcion: str, jerarquia: bool) -> None:
        with self._cerrojo:
            crear_modulo(self.raiz, id, nombre or None, descripcion or "Sin definir", jerarquia)
            self.recargar()

    def borrar(self, id: str) -> None:
        """Manda a la papelera el módulo y todo lo que contiene."""
        with self._cerrojo:
            if id == funciones.PROGRAMA:
                raise ErrorModulo("AES es el programa principal y no se puede borrar")
            carpeta = self._carpeta(id)
            self._detener_rama(id)
            self.entorno.detener()  # para que suelte los archivos que tenga abiertos
            try:
                papelera.enviar(carpeta)
            finally:
                self.recargar()

    def ejecutar(self, id: str, textos: dict[str, str]) -> dict:
        """Ejecuta una función. Si falla, el fallo es parte del resultado."""
        with self._cerrojo:
            modulo = self.entorno.obtener(id)
            pieza = proyectos.describir_pieza(self._carpeta(id))
        if pieza:
            return self._ejecutar_pieza(id, pieza["campos"], textos)
        # Ya sin el cerrojo: una función lenta no debe bloquear el resto de la interfaz.
        salida = io.StringIO()
        try:
            resultado = funciones.ejecutar(modulo, textos, salida)
        except ErrorModulo:
            raise
        except (Exception, SystemExit) as error:
            # Los primeros pasos de la traza son de AES; interesa a partir del módulo.
            paso = error.__traceback__
            while paso and not Path(paso.tb_frame.f_code.co_filename).is_relative_to(self.raiz):
                paso = paso.tb_next
            resultado = {
                "tipo": "fallo",
                "mensaje": "".join(traceback.format_exception_only(error)).strip(),
                "traza": "".join(traceback.format_exception(type(error), error, paso)).rstrip(),
                "lugar": self._lugar(id, error),
            }
        return {**resultado, "salida": _recortar(salida.getvalue())}

    def _ejecutar_pieza(self, id: str, campos: list[funciones.Campo] | None, textos: dict[str, str]) -> dict:
        """Usa una función de un proyecto, en otro proceso y sin arrancar el resto."""
        if campos is None:
            raise ErrorModulo("este código no se puede usar suelto: abre su proyecto")
        funciones.argumentos_de_codigo(campos, textos)  # avisa ya de un campo mal escrito
        encargo = proyectos.situar_pieza(self.raiz, id)
        encargo["funcion"]["textos"] = textos
        inicio = time.perf_counter()
        proceso = self._arrancar(id, encargo, con_teclado=False)
        informe = proceso.esperar()
        segundos = time.perf_counter() - inicio
        if "resultado" in informe:
            resultado = {**informe["resultado"], "segundos": segundos}
        elif "error" in informe:
            resultado = {"tipo": "fallo", **self._situar_error(informe["error"])}
        elif proceso.detenido:
            resultado = {"tipo": "fallo", "mensaje": "La has detenido.", "traza": "", "lugar": None}
        else:
            resultado = {"tipo": "vacio", "segundos": segundos}  # ha cerrado Python ella misma
        return {**resultado, "salida": _recortar(informe["salida"])}

    # Proyectos

    def importar(self, datos: dict) -> str:
        """Pone un proyecto en un nodo, o en uno nuevo si se da su nombre. Devuelve su id."""
        archivos = proyectos.leer_envio(datos)
        id, nombre = datos["id"], datos.get("nombre")
        if not isinstance(id, str) or not isinstance(nombre, str | None):
            raise ValueError("se esperaban textos")
        with self._cerrojo:
            if nombre is None:
                self._carpeta(id)
                if id == funciones.PROGRAMA:
                    raise ErrorModulo("AES es el programa principal: importa el proyecto en un nodo nuevo")
            principal = proyectos.analizar(archivos, datos.get("principal"))["principal"]
            proyectos.importar(self.raiz, id, archivos, principal, datos.get("repartido") is True, nombre)
            self.recargar()
        return id

    def repartir(self, id: str, repartido: bool) -> None:
        with self._cerrojo:
            nodo = self._nodo_con_proyecto(id)
            self._detener_rama(id)
            try:
                if repartido:
                    proyectos.repartir(nodo)
                else:
                    proyectos.juntar(nodo, papelera.enviar)
            finally:
                self.recargar()

    def quitar_proyecto(self, id: str) -> None:
        with self._cerrojo:
            nodo = self._nodo_con_proyecto(id)
            self._detener_rama(id)
            try:
                proyectos.quitar(nodo, papelera.enviar)
            finally:
                self.recargar()

    def arrancar(self, id: str) -> None:
        """Abre un proyecto de Python. Si ya estaba abierto, empieza de nuevo."""
        nodo = self._nodo_con_proyecto(id)
        principal = proyectos.leer_ficha(nodo)["principal"]
        if proyectos.tipo_de(principal) != "python":
            raise ErrorModulo("este proyecto no tiene un archivo de Python que ejecutar")
        self._arrancar(id, {"nodo": str(nodo), "principal": principal})

    def describir_proceso(self, id: str, desde: int) -> dict:
        proceso = self.procesos.get(id)
        if proceso is None:
            return {"en_marcha": False, "nuevo": True}
        datos = proceso.describir(desde)
        return {**datos, "error": datos["error"] and self._situar_error(datos["error"])}

    def detener_proceso(self, id: str) -> None:
        if id in self.procesos:
            self.procesos[id].detener()

    def proceso_de(self, id: str) -> Proceso:
        if id not in self.procesos:
            raise ErrorModulo("el programa no está en marcha")
        return self.procesos[id]

    def _arrancar(self, id: str, encargo: dict, con_teclado: bool = True) -> Proceso:
        with self._cerrojo:
            self.detener_proceso(id)
            self.procesos[id] = Proceso(encargo, con_teclado)
            return self.procesos[id]

    def _detener_rama(self, id: str) -> None:
        """Para lo que esté usando la carpeta de un módulo: lo suyo, lo de dentro y lo que lo contiene."""
        for otro in list(self.procesos):
            if f"{otro}.".startswith(f"{id}.") or f"{id}.".startswith(f"{otro}."):
                self.procesos.pop(otro).detener()

    def _nodo_con_proyecto(self, id: str) -> Path:
        carpeta = self._carpeta(id)
        if proyectos.leer_ficha(carpeta) is None:
            raise ErrorModulo(f"'{id}' no tiene ningún proyecto")
        return carpeta

    def _situar_error(self, error: dict) -> dict:
        """Cambia la ruta de un error por el nodo y el archivo donde se corrige."""
        if not error.get("lugar"):
            return error
        partes = Path(error["lugar"]["ruta"]).relative_to(self.raiz).parts
        # El archivo es de una pieza, en la carpeta de su nodo, o del proyecto entero.
        corte = partes.index(proyectos.CARPETA) if proyectos.CARPETA in partes else len(partes) - 1
        lugar = {"modulo": ".".join(partes[:corte]), "archivo": "/".join(partes[corte:]), "linea": error["lugar"]["linea"]}
        return {**error, "lugar": lugar}

    def crear_interfaz(self, id: str) -> None:
        with self._cerrojo:
            crear_interfaz(self._carpeta(id))
            self.recargar()

    def actuar(self, id: str, accion: str, datos: dict) -> object:
        """Atiende a la interfaz propia de un módulo: llama a uno de sus métodos `@accion`."""
        with self._cerrojo:
            modulo = self.entorno.obtener(id)
        metodo = getattr(modulo, accion, None)
        if not getattr(metodo, "es_accion", False):
            raise ErrorModulo(f"'{id}' no tiene ninguna acción '{accion}'")
        try:
            return metodo(**datos)
        except ErrorModulo:
            raise
        except Exception as error:
            lugar = self._lugar(id, error)
            donde = f" (línea {lugar['linea']} de {lugar['archivo']})" if lugar else ""
            raise ErrorModulo(f"{type(error).__name__}: {error}{donde}") from error

    def archivo_de_interfaz(self, id: str, nombre: str) -> Path | None:
        """Un .js o .css de la interfaz propia de un módulo; None si no lo hay."""
        if id not in self.entorno.nodos:
            return None
        archivo = codigo.archivos_de(self._carpeta(id)).get(nombre)
        return archivo if archivo and archivo.suffix != ".py" else None

    def leer_codigo(self, id: str) -> dict[str, str]:
        textos = {}
        for nombre, archivo in self._archivos_editables(id).items():
            try:
                textos[nombre] = codigo.leer(archivo)
            except ErrorModulo:
                if not nombre.startswith(f"{proyectos.CARPETA}/"):
                    raise  # en un proyecto, uno que no se entienda no impide editar los demás
        return textos

    def _archivos_editables(self, id: str) -> dict[str, Path]:
        """Lo que se puede editar de un módulo, empezando por lo que más se editará."""
        carpeta = self._carpeta(id)
        propios = codigo.archivos_de(carpeta)
        if proyectos.PIEZA in propios:
            return {proyectos.PIEZA: propios.pop(proyectos.PIEZA), **propios}
        return {**proyectos.archivos_editables(carpeta), **propios}

    def guardar_codigo(self, id: str, archivo: str, texto: str, previo: str | None) -> None:
        with self._cerrojo:
            archivos = self._archivos_editables(id)
            if archivo not in archivos:
                raise ErrorModulo(f"'{id}' no tiene ningún archivo '{archivo}'")
            codigo.guardar(archivos[archivo], texto, previo)
            self.recargar()

    def poner_jerarquia(self, id: str, propia: bool) -> None:
        with self._cerrojo:
            archivo = self._carpeta(id) / "__init__.py"
            modulo = self.entorno.nodos[id].modulo
            if modulo is None:
                raise ErrorModulo("corrige antes el error de este módulo")
            previo = codigo.leer(archivo)
            texto = codigo.poner_atributo(previo, type(modulo).__name__, "jerarquia", propia)
            codigo.guardar(archivo, texto, previo)
            self.recargar()

    def abrir_carpeta(self, id: str) -> None:
        if os.name != "nt":
            raise ErrorModulo("abrir carpetas solo está disponible en Windows")
        os.startfile(self._carpeta(id))

    def describir(self) -> list[dict]:
        """Todos los módulos en el orden del árbol, cada padre antes que sus hijos."""
        with self._cerrojo:
            return [
                self._describir_nodo(nodo)
                for apartado in self.entorno.apartados
                for nodo in _rama(apartado)
            ]

    def _describir_nodo(self, nodo: Nodo) -> dict:
        padre, _, carpeta = nodo.id.rpartition(".")
        modulo = nodo.modulo
        pieza = proyectos.describir_pieza(self._carpeta(nodo.id))
        return {
            "id": nodo.id,
            "padre": padre or None,
            "nombre": str(modulo.nombre) if modulo and modulo.nombre else carpeta,
            "descripcion": str(modulo.descripcion) if modulo else "",
            "requiere": [str(id) for id in modulo.requiere] if modulo else [],
            "jerarquia": nodo.id == funciones.PROGRAMA or bool(modulo and modulo.jerarquia),
            "campos": self._describir_campos(nodo, pieza),
            "pieza": pieza and pieza["clase"],
            "proyecto": self._describir_proyecto(nodo),
            "interfaz": self._describir_interfaz(nodo),
            "estado": nodo.estado.value,
            "error": nodo.explicacion(),
            "lugar": self._lugar(nodo.id, nodo.error),
            "archivo": str(self._carpeta(nodo.id) / "__init__.py"),
        }

    def _describir_campos(self, nodo: Nodo, pieza: dict | None) -> list[dict] | None:
        """Los campos de una función; None si el módulo no lo es."""
        if nodo.modulo is None or nodo.id == funciones.PROGRAMA:
            return None
        campos = pieza["campos"] if pieza else funciones.campos_de(nodo.modulo)
        return None if campos is None else [campo.describir() for campo in campos]

    def _describir_proyecto(self, nodo: Nodo) -> dict | None:
        proyecto = proyectos.describir(self._carpeta(nodo.id))
        if proyecto and proyecto["tipo"] == "web" and self.paginas:
            proyecto["url"] = self.paginas.url_de(nodo.id, proyecto["principal"])
        return proyecto

    def _describir_interfaz(self, nodo: Nodo) -> dict | None:
        """Dónde está la interfaz propia de un módulo, si la tiene."""
        if self.archivo_de_interfaz(nodo.id, "interfaz.js") is None:
            return None
        archivos = [a for a in codigo.archivos_de(self._carpeta(nodo.id)).values() if a.suffix != ".py"]
        # La versión va en la ruta: así, al cambiar el código, el navegador lo vuelve a
        # pedir, y también lo que se importe desde él.
        version = max(archivo.stat().st_mtime_ns for archivo in archivos)
        base = f"/modulos/{nodo.id}/{version}"
        estilo = any(archivo.name == "interfaz.css" for archivo in archivos)
        return {"js": f"{base}/interfaz.js", "css": f"{base}/interfaz.css" if estilo else None}

    def _lugar(self, id: str, error: BaseException | None) -> dict | None:
        """Archivo y línea del propio módulo donde se produjo un error, si se sabe."""
        pasos = [(p.filename, p.lineno) for p in traceback.extract_tb(getattr(error, "__traceback__", None))]
        if isinstance(error, SyntaxError):
            pasos.append((error.filename, error.lineno))
        carpeta = self._carpeta(id)
        propios = [(Path(a).name, linea) for a, linea in pasos if a and Path(a).parent == carpeta]
        return {"archivo": propios[-1][0], "linea": propios[-1][1]} if propios else None

    def _carpeta(self, id: str) -> Path:
        # Solo ids conocidos: así ninguna petición puede salirse de los módulos.
        if id not in self.entorno.nodos:
            raise ErrorModulo(f"no existe el módulo '{id}'")
        return self.raiz.joinpath(*id.split("."))


def _recortar(texto: str) -> str:
    return texto if len(texto) <= MAX_SALIDA else texto[:MAX_SALIDA] + "\n… (recortado)"


def _rama(nodo: Nodo):
    yield nodo
    for hijo in nodo.hijos:
        yield from _rama(hijo)


class Servidor(ThreadingHTTPServer):
    # En Windows, reutilizar la dirección permitiría dos servidores en un mismo puerto.
    allow_reuse_address = False

    def __init__(self, sesion: Sesion, puerto: int) -> None:
        super().__init__(("127.0.0.1", puerto), Manejador)
        self.sesion = sesion
        sesion.paginas = ServidorDePaginas(sesion, puerto and puerto + 1)
        self.ventanas = 0
        self.cerrojo_ventanas = threading.Lock()

    @property
    def url(self) -> str:
        return f"http://127.0.0.1:{self.server_port}/"

    def server_close(self) -> None:
        super().server_close()
        if hasattr(self, "sesion"):  # no lo hay si el puerto estaba ocupado
            self.sesion.paginas.cerrar()


class Manejador(BaseHTTPRequestHandler):
    server: Servidor

    def do_GET(self) -> None:
        if not self._es_local():
            return self._json(403, {"error": "petición no permitida"})
        ruta, _, consulta = self.path.partition("?")
        if ruta == "/api/entorno":
            self._json(200, {"modulos": self.server.sesion.describir()})
        elif ruta == "/api/codigo":
            try:
                id = parse_qs(consulta).get("id", [""])[0]
                self._json(200, {"archivos": self.server.sesion.leer_codigo(id)})
            except (ErrorModulo, OSError) as error:
                self._json(400, {"error": str(error)})
        elif ruta == "/api/proceso":
            datos = parse_qs(consulta)
            desde = datos.get("desde", ["0"])[0]
            id = datos.get("id", [""])[0]
            self._json(200, self.server.sesion.describir_proceso(id, int(desde) if desde.isdecimal() else 0))
        elif ruta == "/api/vida":
            self._seguir_ventana()
        elif ruta.startswith("/modulos/") and ruta.count("/") == 4:
            _, _, id, _, nombre = ruta.split("/")
            archivo = self.server.sesion.archivo_de_interfaz(id, nombre)
            self._enviar_archivo(archivo) if archivo else self._json(404, {"error": "no existe"})
        else:
            self._archivo("index.html" if ruta == "/" else ruta[1:])

    def do_POST(self) -> None:
        # Se lee antes de decidir: responder con datos sin leer corta la conexión.
        largo = int(self.headers.get("Content-Length") or 0)
        cuerpo = self.rfile.read(largo) if 0 < largo <= MAX_PETICION else b""
        # Otra web abierta en el navegador no puede añadir esta cabecera, así que
        # no puede crear módulos ni recargar el entorno a espaldas del usuario.
        if not self._es_local() or self.headers.get("X-AES") != "1":
            return self._json(403, {"error": "petición no permitida"})
        sesion = self.server.sesion
        try:
            datos = _leer_json(cuerpo)
            if self.path == "/api/recargar":
                sesion.recargar()
            elif self.path == "/api/modulos":
                sesion.crear(
                    datos["id"], datos["nombre"], datos["descripcion"], datos["jerarquia"] == "si"
                )
            elif self.path == "/api/codigo":
                # Sin "previo" se guarda aunque el archivo haya cambiado en el disco.
                sesion.guardar_codigo(
                    datos["id"], datos["archivo"], datos["texto"], datos.get("previo")
                )
            elif self.path == "/api/borrar":
                sesion.borrar(datos["id"])
            elif self.path == "/api/ejecutar":
                return self._json(200, sesion.ejecutar(datos["id"], datos["argumentos"]))
            elif self.path == "/api/accion":
                resultado = sesion.actuar(datos["id"], datos["accion"], datos["datos"])
                return self._json(200, {"resultado": resultado})
            elif self.path == "/api/analizar":
                archivos = proyectos.leer_envio(datos["datos"])
                analisis = proyectos.analizar(archivos, datos["datos"].get("principal"))
                return self._json(200, {"archivos": archivos, "analisis": analisis})
            elif self.path == "/api/importar":
                id = sesion.importar(datos["datos"])
                return self._json(200, {"id": id, "modulos": sesion.describir()})
            elif self.path == "/api/repartir":
                sesion.repartir(datos["id"], datos["repartido"] == "si")
            elif self.path == "/api/quitar":
                sesion.quitar_proyecto(datos["id"])
            elif self.path == "/api/interfaz":
                sesion.crear_interfaz(datos["id"])
            elif self.path.startswith("/api/proceso/"):
                self._manejar_proceso(self.path.rpartition("/")[2], datos)
                return self._json(200, {})
            elif self.path == "/api/jerarquia":
                sesion.poner_jerarquia(datos["id"], datos["propia"] == "si")
            elif self.path == "/api/abrir":
                sesion.abrir_carpeta(datos["id"])
            else:
                return self._json(404, {"error": "no existe"})
        except codigo.CambiadoEnDisco as error:
            return self._json(409, {"error": str(error)})
        except ErrorModulo as error:
            detalle = {"linea": getattr(error, "linea", None), "campo": getattr(error, "campo", None)}
            return self._json(400, {"error": str(error), **detalle})
        except (ValueError, KeyError):
            return self._json(400, {"error": "petición mal formada"})
        except Exception as error:
            return self._json(500, {"error": f"{type(error).__name__}: {error}"})
        self._json(200, {"modulos": sesion.describir()})

    def _manejar_proceso(self, orden: str, datos: dict) -> None:
        sesion, id = self.server.sesion, datos["id"]
        if orden == "abrir":
            sesion.arrancar(id)
        elif orden == "detener":
            sesion.detener_proceso(id)
        elif orden == "escribir":
            sesion.proceso_de(id).escribir(datos["texto"])
        elif orden == "frente":
            sesion.proceso_de(id).traer_al_frente()
        else:
            raise ValueError("orden desconocida")

    def _es_local(self) -> bool:
        puerto = self.server.server_port
        return self.headers.get("Host") in (f"127.0.0.1:{puerto}", f"localhost:{puerto}")

    def _json(self, codigo: int, datos: dict) -> None:
        self._responder(codigo, "application/json", json.dumps(datos).encode())

    def _archivo(self, nombre: str) -> None:
        disponibles = {archivo.name: archivo for archivo in WEB.iterdir()}
        if nombre not in disponibles:
            return self._json(404, {"error": "no existe"})
        self._enviar_archivo(disponibles[nombre])

    def _enviar_archivo(self, archivo: Path) -> None:
        self._responder(200, TIPOS[archivo.suffix], archivo.read_bytes())

    def _responder(self, codigo: int, tipo: str, cuerpo: bytes) -> None:
        self.send_response(codigo)
        self.send_header("Content-Type", f"{tipo}; charset=utf-8")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.send_header("Cache-Control", "no-store")
        # Los marcos son los proyectos: sus páginas, y las que sirvan los de Python.
        marcos = f"http://*.localhost:{self.server.sesion.paginas.server_port} http://127.0.0.1:*"
        self.send_header("Content-Security-Policy", f"default-src 'self'; img-src data:; frame-src {marcos}")
        self.end_headers()
        self.wfile.write(cuerpo)

    def _seguir_ventana(self) -> None:
        """Conexión que dura lo que la ventana: así se sabe cuándo se ha cerrado."""
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with self.server.cerrojo_ventanas:
            self.server.ventanas += 1
        try:
            while True:
                self.wfile.write(b":\n\n")
                time.sleep(1)
        except OSError:
            pass
        finally:
            with self.server.cerrojo_ventanas:
                self.server.ventanas -= 1

    def log_message(self, *_: object) -> None:
        """Sin registro: al abrir con doble clic no hay consola donde escribirlo."""


def _leer_json(cuerpo: bytes) -> dict:
    """Un objeto con textos, salvo dos claves que contienen a su vez un objeto:

    `argumentos`, también con textos, y `datos`, con lo que necesite una acción.
    """
    datos = json.loads(cuerpo)
    if not isinstance(datos, dict) or not isinstance(datos.get("datos", {}), dict):
        raise ValueError("se esperaba un objeto")
    argumentos = datos.get("argumentos", {})
    textos = [v for clave, v in datos.items() if clave not in ("argumentos", "datos")]
    if not isinstance(argumentos, dict) or not all(isinstance(v, str) for v in [*textos, *argumentos.values()]):
        raise ValueError("se esperaban textos")
    return datos


def abrir(puerto: int | None = None, con_ventana: bool = True) -> None:
    """Muestra la interfaz y espera a que se cierre.

    Sin ventana, solo sirve la página y sigue en marcha hasta Ctrl+C.
    """
    sesion = Sesion()
    try:
        servidor = Servidor(sesion, PUERTO if puerto is None else puerto)
    except OSError:
        if puerto is not None:
            raise
        servidor = Servidor(sesion, 0)
    threading.Thread(target=servidor.serve_forever, daemon=True).start()
    print(f"AES abierto en {servidor.url} (Ctrl+C para cerrar)", flush=True)

    try:
        if con_ventana:
            _abrir_ventana(servidor.url)
        _esperar_cierre(servidor, con_ventana)
    except KeyboardInterrupt:
        pass
    finally:
        servidor.shutdown()
        servidor.server_close()
        sesion.detener()


def _esperar_cierre(servidor: Servidor, con_ventana: bool) -> None:
    limite = time.monotonic() + SEGUNDOS_PARA_ABRIR
    while not con_ventana or time.monotonic() < limite:
        time.sleep(0.5)
        if servidor.ventanas:
            # El margen evita cerrar el programa al refrescar la página.
            limite = time.monotonic() + SEGUNDOS_TRAS_CERRAR


def _abrir_ventana(url: str) -> None:
    """Abre una ventana propia, sin barra de direcciones, si hay Edge o Chrome."""
    for base in ("ProgramFiles(x86)", "ProgramFiles", "LocalAppData"):
        for ruta in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            programa = Path(os.environ.get(base, "")) / ruta
            if programa.is_file():
                subprocess.Popen([str(programa), f"--app={url}", "--window-size=1320,860"])
                return
    webbrowser.open(url)
