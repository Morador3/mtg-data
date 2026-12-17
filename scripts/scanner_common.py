"""
Huella perceptual (pHash) de la ilustración de una carta.

El escáner (scanner/app.js) calcula exactamente la misma huella en el móvil,
así que cualquier cambio aquí hay que replicarlo allí:

1. La ilustración se reduce a 256x256 píxeles.
2. Se pasa a gris (0.299 R + 0.587 G + 0.114 B) y se promedia en bloques de 8x8 -> 32x32.
3. DCT-II 2D sin normalizar sobre esos 32x32 valores.
4. Se cogen los coeficientes 8x8 de baja frecuencia sin el término DC (63 valores).
5. Bit = 1 si el coeficiente supera la mediana de los 63. Bit 63 = 0.
   Se guarda como dos enteros de 32 bits (bits 0-31 y 32-63).
"""
import math

import numpy as np

SIZE = 256
SMALL = 32
_C = np.array([[math.cos(math.pi * (2 * n + 1) * k / (2 * SMALL)) for n in range(SMALL)]
               for k in range(SMALL)], dtype=np.float64)


def phash_from_rgb(arr):
    """arr: array uint8 (256, 256, 3). Devuelve (lo, hi) como enteros sin signo de 32 bits."""
    a = arr.astype(np.float64)
    gray = 0.299 * a[:, :, 0] + 0.587 * a[:, :, 1] + 0.114 * a[:, :, 2]
    b = SIZE // SMALL
    small = gray.reshape(SMALL, b, SMALL, b).mean(axis=(1, 3))
    d = _C @ small @ _C.T
    coeffs = d[:8, :8].flatten()[1:]  # 63 valores sin el DC
    med = float(np.median(coeffs))
    lo = hi = 0
    for i, v in enumerate(coeffs):
        if v > med:
            if i < 32:
                lo |= 1 << i
            else:
                hi |= 1 << (i - 32)
    return lo, hi


def phash_image(img):
    """img: PIL.Image. Recorta nada: se espera ya la ilustración (art_crop de Scryfall)."""
    from PIL import Image
    im = img.convert("RGB").resize((SIZE, SIZE), Image.BOX)
    return phash_from_rgb(np.asarray(im, dtype=np.uint8))
