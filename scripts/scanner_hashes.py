#!/usr/bin/env python3
"""
Genera las huellas (pHash) de todas las ilustraciones de Magic para el escáner.

- Lee unique_artwork.jsonl.gz (una entrada por ilustración) de la última release de datos.
- Reutiliza huellas.json de la release "escaner-huellas" y solo procesa ilustraciones nuevas.
- Descarga el art_crop de Scryfall con pocas conexiones a la vez y se para al llegar a
  MAX_MINUTES, guardando lo hecho: la siguiente ejecución continúa donde lo dejó.

Uso: python scripts/scanner_hashes.py <unique_artwork.jsonl.gz> <huellas_previas.json|-> <salida.json>
"""
import gzip
import io
import json
import os
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone

from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from scanner_common import phash_image  # noqa: E402

UA = "mtg-data-scanner/1.0 (+https://github.com/Morador3/mtg-data)"
WORKERS = int(os.environ.get("WORKERS", "6"))
MAX_MINUTES = float(os.environ.get("MAX_MINUTES", "300"))


def art_url(c):
    uris = c.get("image_uris") or ((c.get("card_faces") or [{}])[0].get("image_uris")) or {}
    return uris.get("art_crop")


def ill_id(c):
    return c.get("illustration_id") or ((c.get("card_faces") or [{}])[0].get("illustration_id"))


def fetch_hash(url):
    for intento in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                data = r.read()
            return phash_image(Image.open(io.BytesIO(data)))
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(2 * (intento + 1))
    raise err


def main():
    src, prev, out = sys.argv[1:4]
    start = time.time()
    hashes = {}
    if prev != "-" and os.path.exists(prev):
        p = json.load(open(prev, encoding="utf-8"))
        hashes = {i: (lo, hi) for i, lo, hi in zip(p["ids"], p["lo"], p["hi"])}
    print(f"Huellas previas: {len(hashes)}")

    todo = {}
    for line in gzip.open(src, "rt", encoding="utf-8"):
        c = json.loads(line)
        i, u = ill_id(c), art_url(c)
        if i and u and i not in hashes and i not in todo:
            todo[i] = u
    print(f"Ilustraciones nuevas por procesar: {len(todo)}")

    failed, done = [], 0
    pool = ThreadPoolExecutor(WORKERS)
    items = list(todo.items())
    pos = 0
    pending = {}
    while pos < len(items) or pending:
        while pos < len(items) and len(pending) < WORKERS * 4 and (time.time() - start) / 60 < MAX_MINUTES:
            i, u = items[pos]
            pending[pool.submit(fetch_hash, u)] = i
            pos += 1
        if not pending:
            break
        fut = next(as_completed(pending))
        i = pending.pop(fut)
        try:
            hashes[i] = fut.result()
        except Exception as e:  # noqa: BLE001
            failed.append([i, str(e)[:120]])
        done += 1
        if done % 2000 == 0:
            print(f"  {done}/{len(items)} ({(time.time() - start) / 60:.0f} min)")
    pool.shutdown()

    restantes = len(items) - pos
    ids = sorted(hashes)
    res = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "count": len(ids),
        "pending": restantes,
        "failed": failed[:500],
        "ids": ids,
        "lo": [hashes[i][0] for i in ids],
        "hi": [hashes[i][1] for i in ids],
    }
    with open(out, "w", encoding="utf-8") as f:
        json.dump(res, f, separators=(",", ":"))
    print(f"Total huellas: {len(ids)} · fallidas: {len(failed)} · pendientes para la próxima: {restantes}")


if __name__ == "__main__":
    main()
