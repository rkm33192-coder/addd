"""Sirve las páginas web de los proyectos, cada uno desde su propia dirección.

Van en otro puerto y con un nombre distinto por nodo (http://p3f2….localhost:8421/). Para el
navegador son otra web: una página importada puede usar su memoria local y traer lo que
quiera de internet, pero no puede manejar AES ni leer las de otros proyectos.
"""

from __future__ import annotations

import hashlib
import mimetypes
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, unquote

from aes.nucleo import proyectos

# Escritos aquí porque Windows puede tenerlos cambiados en el registro.
TIPOS = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".svg": "image/svg+xml",
    ".webp": "image/webp",
    ".wasm": "application/wasm",
}


def nombre_de(id: str) -> str:
    return f"p{hashlib.sha256(id.encode()).hexdigest()[:16]}.localhost"


class ServidorDePaginas(ThreadingHTTPServer):
    allow_reuse_address = False

    def __init__(self, sesion, puerto: int) -> None:
        try:
            super().__init__(("127.0.0.1", puerto), ManejadorDePaginas)
        except OSError:
            super().__init__(("127.0.0.1", 0), ManejadorDePaginas)
        self.sesion = sesion
        threading.Thread(target=self.serve_forever, daemon=True).start()

    def url_de(self, id: str, principal: str) -> str:
        return f"http://{nombre_de(id)}:{self.server_port}/{quote(principal)}"

    def cerrar(self) -> None:
        self.shutdown()
        self.server_close()


class ManejadorDePaginas(BaseHTTPRequestHandler):
    server: ServidorDePaginas

    def do_GET(self) -> None:
        archivo = self._buscar()
        if archivo is None:
            return self.send_error(404)
        contenido = archivo.read_bytes()
        tipo = TIPOS.get(archivo.suffix.lower()) or mimetypes.guess_type(archivo.name)[0]
        self.send_response(200)
        self.send_header("Content-Type", tipo or "application/octet-stream")
        self.send_header("Content-Length", str(len(contenido)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(contenido)

    def _buscar(self) -> Path | None:
        equipo = self.headers.get("Host", "").lower()
        sesion = self.server.sesion
        id = next((i for i in list(sesion.entorno.nodos) if equipo == f"{nombre_de(i)}:{self.server.server_port}"), None)
        if id is None:
            return None
        raiz = (sesion.raiz.joinpath(*id.split(".")) / proyectos.CARPETA).resolve()
        ruta = unquote(self.path.partition("?")[0]).lstrip("/")
        try:
            archivo = (raiz / ruta).resolve()
            if archivo.is_dir():
                archivo = archivo / "index.html"
            return archivo if archivo.is_relative_to(raiz) and archivo.is_file() else None
        except (OSError, ValueError):
            return None

    def log_message(self, *_: object) -> None:
        """Sin registro, como el resto de AES."""
