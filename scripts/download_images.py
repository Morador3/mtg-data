#!/usr/bin/env python3
"""
Descarga las miniaturas de Scryfall listadas en imagenes.txt
(una línea por carta: id<TAB>url) y las empaqueta en dist_img/imagenes.zip.
"""
import json
import os
import shutil
import sys
import time
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist_img"
UA = "mtg-data-sync/1.0 (+https://github.com/mtg-data)"


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir()
    for lista, nombre in (("imagenes.txt", "imagenes"), ("imagenes_grandes.txt", "imagenes_grandes")):
        if (ROOT / lista).exists():
            run(lista, nombre)


def previous(nombre):
    """Descarga el zip anterior de la release para reutilizar las imágenes que ya teníamos."""
    repo = os.environ.get("GITHUB_REPOSITORY")
    if not repo:
        return None
    url = f"https://github.com/{repo}/releases/download/imagenes/{nombre}.zip"
    dest = OUT / f"previo_{nombre}.zip"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=300) as r, open(dest, "wb") as f:
            shutil.copyfileobj(r, f)
        return zipfile.ZipFile(dest)
    except Exception as e:
        print(f"  (sin zip anterior de {nombre}: {e})")
        return None


def run(lista, nombre):
    old = previous(nombre)
    have = {n.rsplit(".", 1)[0]: n for n in old.namelist()} if old else {}
    reused = 0
    entries = []
    for line in (ROOT / lista).read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        card_id, url = line.split("\t")
        entries.append((card_id, url))
    print(f"{lista}: {len(entries)} imágenes a descargar")

    failed = []
    zpath = OUT / f"{nombre}.zip"
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_STORED) as z:
        for i, (card_id, url) in enumerate(entries, 1):
            ext = ".png" if ".png" in url else ".jpg"
            if card_id in have:
                z.writestr(have[card_id], old.read(have[card_id]))
                reused += 1
                continue
            for attempt in range(3):
                try:
                    req = urllib.request.Request(url, headers={"User-Agent": UA})
                    with urllib.request.urlopen(req, timeout=60) as r:
                        z.writestr(card_id + ext, r.read())
                    break
                except Exception as e:  # reintenta hasta 3 veces
                    if attempt == 2:
                        failed.append({"id": card_id, "url": url, "error": str(e)})
                    time.sleep(2)
            time.sleep(0.1)  # ritmo amable con Scryfall
            if i % 200 == 0:
                print(f"  {i}/{len(entries)}")

    if old:
        old.close()
        (OUT / f"previo_{nombre}.zip").unlink()
    print(f"  reutilizadas {reused}, descargadas {len(entries) - reused}")
    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "requested": len(entries),
        "downloaded": len(entries) - len(failed),
        "failed": failed,
    }
    (OUT / f"{nombre}_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: v for k, v in manifest.items() if k != "failed"}, ensure_ascii=False))
    if len(failed) > len(entries) * 0.02:
        sys.exit(f"ERROR: fallaron {len(failed)} descargas")


if __name__ == "__main__":
    main()
