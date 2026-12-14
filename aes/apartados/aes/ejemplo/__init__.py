from typing import Literal

from aes.nucleo import Modulo


class Ejemplo(Modulo):
    nombre = 'Ejemplo'
    descripcion = 'Enseña los campos y resultados que puede tener una función. Edítala o bórrala.'

    # Cada parámetro es un campo en el programa; lo que se devuelve, el resultado.
    def ejecutar(
        self,
        texto: str = 'Hola',
        veces: int = 3,
        mayúsculas: bool = False,
        mostrar_como: Literal['Tabla', 'Lista', 'Texto'] = 'Tabla',
    ):
        if mayúsculas:
            texto = texto.upper()
        if mostrar_como == 'Texto':
            return ' '.join([texto] * veces)
        if mostrar_como == 'Lista':
            return [texto] * veces
        return [{'Vez': n, 'Texto': texto, 'Letras': n * len(texto)} for n in range(1, veces + 1)]
