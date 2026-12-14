"""Los proyectos en marcha: cada uno es un proceso de Python con su consola y sus ventanas."""

from __future__ import annotations

import codecs
import contextlib
import ctypes
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from ctypes import wintypes
from pathlib import Path

from aes.nucleo import ErrorModulo, proyectos

LANZADOR = Path(proyectos.__file__).with_name("lanzador.py")
MAX_SALIDA = 400_000  # letras que se guardan: de lo más antiguo se prescinde
DIRECCION_LOCAL = re.compile(r"http://(?:127\.0\.0\.1|localhost|0\.0\.0\.0):(\d{2,5})")
SEGUNDOS_BUSCANDO_VENTANA = 30


class Proceso:
    """Un programa en marcha. `encargo` es lo que espera `lanzador.py`."""

    def __init__(self, encargo: dict, con_teclado: bool = True) -> None:
        descriptor, informe = tempfile.mkstemp(prefix="aes-", suffix=".json")
        os.close(descriptor)
        self._informe = Path(informe)
        self._cerrojo = threading.Lock()
        self._texto = ""
        self._perdido = 0  # letras que ya no se guardan
        self.detenido = False
        self.url: str | None = None
        self.informe: dict = {}
        self._popen = subprocess.Popen(
            [_python(), "-X", "utf8", "-u", str(LANZADOR), json.dumps({**encargo, "informe": informe})],
            cwd=Path(encargo["nodo"]) / proyectos.CARPETA,
            stdin=subprocess.PIPE if con_teclado else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        self._lector = threading.Thread(target=self._leer, daemon=True)
        self._lector.start()
        if os.name == "nt":
            threading.Thread(target=self._traer_la_primera_ventana, daemon=True).start()

    @property
    def en_marcha(self) -> bool:
        return self._popen.poll() is None

    def esperar(self) -> dict:
        """Espera a que termine y devuelve su informe, con lo que haya impreso."""
        self._popen.wait()
        self._lector.join(2)  # un proceso que haya dejado abierto otro no cierra la salida
        self._recoger_informe()
        return {**self.informe, "salida": self._texto}

    def describir(self, desde: int) -> dict:
        en_marcha = self.en_marcha
        if not en_marcha:
            self._lector.join(1)
            self._recoger_informe()
        with self._cerrojo:
            desde = max(desde, self._perdido)
            salida = self._texto[desde - self._perdido :]
            hasta = self._perdido + len(self._texto)
        return {
            "en_marcha": en_marcha,
            "salida": salida,
            "hasta": hasta,
            "ventanas": [titulo for _, titulo in _ventanas_de(self._popen.pid)] if en_marcha else [],
            "url": self.url if en_marcha else None,
            "detenido": self.detenido,
            "codigo": self._popen.returncode,
            "error": self.informe.get("error"),
        }

    def escribir(self, texto: str) -> None:
        """Lo que el programa espera leer con `input`."""
        self._anotar(f"{texto}\n")
        try:
            self._popen.stdin.write(f"{texto}\n".encode())
            self._popen.stdin.flush()
        except (OSError, ValueError):
            raise ErrorModulo("el programa ya ha terminado") from None

    def detener(self) -> None:
        if not self.en_marcha:
            return
        self.detenido = True
        if os.name == "nt":
            # Con los procesos que haya abierto él, como el recargador de un servidor.
            subprocess.run(
                ["taskkill", "/PID", str(self._popen.pid), "/T", "/F"],
                capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW,
            )
        if self.en_marcha:
            self._popen.kill()
        self._popen.wait(5)

    def traer_al_frente(self) -> bool:
        ventanas = _ventanas_de(self._popen.pid)
        for ventana, _ in ventanas:
            _subir(ventana)
        return bool(ventanas)

    def _leer(self) -> None:
        decodificador = codecs.getincrementaldecoder("utf-8")("replace")
        with self._popen.stdout as origen:
            while trozo := origen.read1(65536):
                self._anotar(decodificador.decode(trozo).replace("\r\n", "\n"))
        if self._popen.stdin:
            with contextlib.suppress(OSError):
                self._popen.stdin.close()

    def _anotar(self, texto: str) -> None:
        with self._cerrojo:
            self._texto += texto
            if self.url is None and (direccion := DIRECCION_LOCAL.search(self._texto[-len(texto) - 80 :])):
                self.url = f"http://127.0.0.1:{direccion[1]}/"
            sobran = len(self._texto) - MAX_SALIDA
            if sobran > 0:
                self._texto = self._texto[sobran:]
                self._perdido += sobran

    def _recoger_informe(self) -> None:
        if not self._informe.exists():
            return
        try:
            self.informe = json.loads(self._informe.read_text(encoding="utf-8") or "{}")
            self._informe.unlink()
        except (OSError, ValueError):
            pass

    def _traer_la_primera_ventana(self) -> None:
        # Windows abre detrás las ventanas de un programa que no está en primer plano.
        limite = time.monotonic() + SEGUNDOS_BUSCANDO_VENTANA
        while self.en_marcha and time.monotonic() < limite:
            if self.traer_al_frente():
                return
            time.sleep(0.15)


def _python() -> str:
    """El intérprete con consola: AES se abre con `pythonw`, que no tiene dónde escribir."""
    programa = Path(sys.executable)
    con_consola = programa.with_name("python.exe")
    return str(con_consola if programa.name.lower() == "pythonw.exe" and con_consola.is_file() else programa)


# Ventanas de Windows

if os.name == "nt":
    _user32 = ctypes.WinDLL("user32")
    _Visitante = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    _user32.EnumWindows.argtypes = [_Visitante, wintypes.LPARAM]
    _user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    _user32.IsWindowVisible.argtypes = _user32.IsIconic.argtypes = [wintypes.HWND]
    _user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    _user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
    _user32.SetForegroundWindow.argtypes = [wintypes.HWND]
    _user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, *[ctypes.c_int] * 4, wintypes.UINT]


def _ventanas_de(pid: int) -> list[tuple[int, str]]:
    """Las ventanas con título que tiene a la vista un proceso."""
    if os.name != "nt":
        return []
    encontradas = []

    @_Visitante
    def visitar(ventana, _):
        suyo = wintypes.DWORD()
        _user32.GetWindowThreadProcessId(ventana, ctypes.byref(suyo))
        if suyo.value == pid and _user32.IsWindowVisible(ventana):
            titulo = ctypes.create_unicode_buffer(200)
            if _user32.GetWindowTextW(ventana, titulo, 200):
                encontradas.append((ventana, titulo.value))
        return True

    _user32.EnumWindows(visitar, 0)
    return encontradas


def _subir(ventana: int) -> None:
    if _user32.IsIconic(ventana):
        _user32.ShowWindow(ventana, 9)  # SW_RESTORE
    # Ponerla un instante siempre encima la sube aunque Windows no deje quitarle el foco a otra.
    sin_mover = 0x0001 | 0x0002 | 0x0040  # SWP_NOSIZE | SWP_NOMOVE | SWP_SHOWWINDOW
    for posicion in (-1, -2):  # HWND_TOPMOST, HWND_NOTOPMOST
        _user32.SetWindowPos(ventana, posicion, 0, 0, 0, 0, sin_mover)
    _user32.SetForegroundWindow(ventana)
