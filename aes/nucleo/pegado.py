"""Entiende un proyecto pegado como texto: qué archivos trae y cómo se llama cada uno.

Reconoce un solo archivo, bloques de Markdown (como los que escribe un asistente) y
varios archivos seguidos separados por su nombre. No ejecuta nada.
"""

from __future__ import annotations

import ast
import re
import textwrap

EXTENSION = (
    "py|pyw|html?|css|js|mjs|jsx|tsx?|json|md|txt|csv|tsv|ya?ml|toml|ini|cfg|svg|xml|sql|sh|bat|ps1|env|glsl|vert|frag|ui|kv|qss"
)
RUTA = rf"(?:[\w.\-]+[/\\])*[\w.\-]+\.(?:{EXTENSION})|(?:[\w.\-]+[/\\])*(?:Dockerfile|Makefile|Procfile)"
_SOLO_RUTA = re.compile(RUTA, re.IGNORECASE)
_VALLA = re.compile(r"[ \t]*(`{3,}|~{3,})[ \t]*([^`\n]*)")
# "# === main.py ===", "// archivo: app.js", "--- a/b.css ---", "==> main.py <=="
_SEPARADOR = re.compile(
    rf"[ \t]*(?P<adorno>(?:#|//|/\*|<!--|;)?[ \t]*(?:[=\-#*~_>]{{2,}})?)[ \t]*"
    rf"(?P<clave>(?:archivo|fichero|file|filename|path|ruta)[ \t]*:?[ \t]+)?[`\"'*]*(?P<ruta>{RUTA})[`\"'*]*:?"
    rf"[ \t]*(?P<cola>(?:[=\-#*~_<]{{2,}})?[ \t]*(?:\*/|-->)?)[ \t]*",
    re.IGNORECASE,
)
_PRIMERA_LINEA = re.compile(
    rf"[ \t]*(?:#|//|/\*|<!--)[ \t]*(?:(?:archivo|fichero|file|filename|path|ruta)[ \t]*:[ \t]*)?(?P<ruta>{RUTA})[ \t]*(?:\*/|-->)?[ \t]*",
    re.IGNORECASE,
)
_LENGUAJES = {
    "python": "py", "py": "py", "python3": "py", "html": "html", "css": "css", "javascript": "js", "js": "js",
    "json": "json", "markdown": "md", "md": "md", "yaml": "yaml", "toml": "toml", "sql": "sql", "svg": "svg",
    "typescript": "ts", "ts": "ts", "jsx": "jsx", "tsx": "tsx",
}
_NO_SON_ARCHIVOS = {"bash", "sh", "shell", "console", "powershell", "cmd", "bat", "zsh", "terminal", "diff", "text", "txt", "plaintext"}
_POR_DEFECTO = {"py": "main.py", "html": "index.html", "css": "style.css", "js": "script.js"}


def leer_pegado(texto: str) -> dict[str, str]:
    """Los archivos que hay en un texto, por su ruta."""
    texto = texto.replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    if not texto.strip():
        return {}
    archivos = _por_separadores(texto)
    if not archivos and not _es_python(texto):
        archivos = _por_bloques(texto)
    archivos = archivos or _uno_solo(texto)
    if not any(ruta.lower().endswith((".py", ".pyw", ".html", ".htm")) for ruta in archivos):
        _anadir_pagina(archivos)
    return archivos


def _anadir_pagina(archivos: dict[str, str]) -> None:
    """JavaScript o estilos sin una página no se pueden ver: se les pone una."""
    estilos = "".join(f'  <link rel="stylesheet" href="{r}">\n' for r in archivos if r.endswith(".css"))
    guiones = "".join(f'  <script src="{r}"></script>\n' for r in archivos if r.endswith(".js"))
    if guiones:
        archivos["index.html"] = (
            f'<!doctype html>\n<html lang="es">\n<head>\n  <meta charset="utf-8">\n{estilos}</head>\n'
            f"<body>\n{guiones}</body>\n</html>\n"
        )


def _por_separadores(texto: str) -> dict[str, str]:
    lineas = texto.split("\n")
    cortes = []
    en_bloque = False
    for i, linea in enumerate(lineas):
        if _VALLA.fullmatch(linea):
            en_bloque = not en_bloque
        m = _SEPARADOR.fullmatch(linea)
        # Un nombre suelto o un comentario puede no ser un separador: hace falta un adorno o "archivo:".
        if m and not en_bloque and (m["clave"] or re.search(r"[=\-#*~_>]{2}", m["adorno"])):
            cortes.append((i, m["ruta"]))
    # Con vallas debajo de cada nombre, los entiende mejor `_por_bloques`.
    if not cortes or any(_VALLA.match(_siguiente(lineas, i)) for i, _ in cortes):
        return {}
    antes = "\n".join(lineas[: cortes[0][0]])
    if len(cortes) == 1 and antes.strip():
        return {}
    archivos: dict[str, str] = {}
    if antes.strip() and not _es_adorno(antes):
        archivos["notas.txt"] = _limpiar(antes)
    for n, (i, ruta) in enumerate(cortes):
        fin = cortes[n + 1][0] if n + 1 < len(cortes) else len(lineas)
        trozo = lineas[i + 1 : fin]
        # Los separadores de tres líneas llevan otra raya debajo, y la del siguiente encima.
        while trozo and _es_adorno(trozo[0]):
            trozo.pop(0)
        while trozo and n + 1 < len(cortes) and _es_adorno(trozo[-1]):
            trozo.pop()
        _anadir(archivos, ruta, "\n".join(trozo))
    return archivos


def _siguiente(lineas: list[str], i: int) -> str:
    return next((linea for linea in lineas[i + 1 :] if linea.strip()), "")


def _es_adorno(texto: str) -> bool:
    return not re.sub(r"[#=\-*~_/\s]", "", texto)


def _por_bloques(texto: str) -> dict[str, str]:
    lineas = texto.split("\n")
    bloques = []  # (ruta o None, lenguaje, código)
    i = 0
    anterior = ""
    while i < len(lineas):
        valla = _VALLA.fullmatch(lineas[i])
        if not valla:
            anterior = lineas[i] if lineas[i].strip() else anterior
            i += 1
            continue
        marca, info = valla[1], valla[2].strip()
        fin = next(
            (j for j in range(i + 1, len(lineas)) if re.fullmatch(rf"[ \t]*{marca[0]}{{{len(marca)},}}[ \t]*", lineas[j])),
            len(lineas),
        )
        codigo = lineas[i + 1 : fin]
        lenguaje = re.split(r"[\s:{]", info, maxsplit=1)[0].lower()
        ruta = _SOLO_RUTA.search(info)
        ruta = ruta[0] if ruta else None
        primera = _PRIMERA_LINEA.fullmatch(codigo[0]) if codigo else None
        if not ruta:
            # "**main.py**", "### `src/app.js`:", "Archivo: style.css"
            titulo = _SOLO_RUTA.findall(anterior) if len(anterior) < 120 else []
            ruta = titulo[-1] if len(titulo) == 1 and _es_titulo(anterior, titulo[0]) else None
        if not ruta and primera:
            ruta = primera["ruta"]
        if primera and ruta == primera["ruta"]:
            codigo = codigo[1:]
        if ruta or lenguaje not in _NO_SON_ARCHIVOS:
            bloques.append((ruta, _LENGUAJES.get(lenguaje), "\n".join(codigo)))
        anterior = ""
        i = fin + 1

    archivos: dict[str, str] = {}
    for ruta, _, codigo in bloques:
        if ruta:
            _anadir(archivos, ruta, codigo)
    citados = _citados_en_html(codigo for _, _, codigo in bloques)
    for ruta, lenguaje, codigo in bloques:
        if ruta:
            continue
        extension = lenguaje or _adivinar(codigo)
        if extension is None:
            continue
        libre = next((c for c in citados if c.endswith(f".{extension}") and c not in archivos), None)
        _anadir(archivos, libre or _POR_DEFECTO.get(extension, f"archivo.{extension}"), codigo)
    return archivos


def _es_titulo(linea: str, ruta: str) -> bool:
    """Si la línea nombra el archivo del bloque que sigue, y no solo lo menciona."""
    resto = re.sub(r"[#*`:_\d.()\-\s]", "", linea.replace(ruta, ""))
    return len(resto) <= 24


def _citados_en_html(codigos) -> list[str]:
    citados = []
    for codigo in codigos:
        citados += re.findall(r"""(?:src|href)=["'](?:\./)?([\w\-./]+\.(?:js|css))["']""", codigo)
    return [c for c in citados if not c.startswith("/")]


def _uno_solo(texto: str) -> dict[str, str]:
    codigo = textwrap.dedent(texto)
    primera, _, resto = codigo.lstrip("\n").partition("\n")
    nombre = _PRIMERA_LINEA.fullmatch(primera)
    if nombre:
        return {_ruta_limpia(nombre["ruta"]): _limpiar(resto)}
    extension = _adivinar(codigo) or "py"
    return {_POR_DEFECTO[extension]: _limpiar(codigo)}


def _adivinar(codigo: str) -> str | None:
    inicio = codigo.lstrip()[:400].lower()
    if inicio.startswith(("<!doctype", "<html", "<head", "<body", "<div", "<script", "<style", "<svg", "<canvas", "<!--")):
        return "html"
    if _es_python(codigo):
        return "py"
    if re.search(r"^\s*(?:const|let|var|function|import .* from|export|document\.|window\.)\b|=>|;\s*$", codigo, re.M):
        # En Python también puede haber líneas así, pero no sin ninguna de las suyas.
        if not re.search(r"^\s*(?:def \w+\(.*:|import \w+\s*$|from \w[\w.]* import |elif .*:|class \w+.*:)", codigo, re.M):
            return "css" if re.search(r"^[^\n;]+\{\s*\n?\s*[\w-]+\s*:", codigo) and "=" not in codigo else "js"
    return "py" if re.search(r"^\s*(?:def |import |from |class |print\()", codigo, re.M) else None


def _es_python(texto: str) -> bool:
    try:
        ast.parse(textwrap.dedent(texto))
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return False
    return True


def _anadir(archivos: dict[str, str], ruta: str, codigo: str) -> None:
    ruta = _ruta_limpia(ruta)
    libre, n = ruta, 1
    while libre in archivos:
        if archivos[libre].strip() == codigo.strip():
            return
        n += 1
        tronco, punto, extension = ruta.rpartition(".")
        libre = f"{tronco}_{n}{punto}{extension}"
    archivos[libre] = _limpiar(codigo)


def _ruta_limpia(ruta: str) -> str:
    return "/".join(parte for parte in ruta.replace("\\", "/").split("/") if parte not in ("", ".", ".."))


def _limpiar(codigo: str) -> str:
    return codigo.strip("\n").rstrip() + "\n"
