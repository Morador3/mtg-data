#!/usr/bin/env python3
"""
Prepara los datos del escáner para GitHub Pages.

Uso: python scripts/scanner_index.py <default_cards.jsonl.gz> <sets.json|-> <huellas.json|-> <carpeta_salida> [all_cards.jsonl.gz]

Escribe en <carpeta_salida>:
- cards.json : todas las impresiones físicas (sin digitales ni art series), con su precio
- hashes.bin : huellas de ilustración, Uint32 little-endian [lo, hi, lo, hi, ...]
"""
import gzip
import json
import os
import struct
import sys
from collections import Counter
from datetime import datetime, timezone

RAR = {"common": "c", "uncommon": "u", "rare": "r", "mythic": "m", "special": "s", "bonus": "b"}


def ill_id(c):
    return c.get("illustration_id") or ((c.get("card_faces") or [{}])[0].get("illustration_id"))


def price(v):
    try:
        return round(float(v), 2) if v else None
    except ValueError:
        return None


def finishes(c):
    f = set(c.get("finishes") or [])
    if "etched" in f and len(f) == 1:
        return "e"
    if f == {"foil"}:
        return "f"
    if f == {"nonfoil"}:
        return "n"
    return "b"


def spanish_names(path):
    """Nombre impreso en español de cada carta, por (edición, número), sacado de all_cards."""
    names, by_oracle = {}, {}
    for line in gzip.open(path, "rt", encoding="utf-8"):
        if '"lang":"es"' not in line and '"lang": "es"' not in line:
            continue
        c = json.loads(line)
        if c.get("lang") != "es":
            continue
        n = c.get("printed_name")
        if not n and c.get("card_faces"):
            parts = [f.get("printed_name") for f in c["card_faces"]]
            n = " // ".join(parts) if all(parts) else None
        if n:
            names[(c["set"], c["collector_number"])] = n
            if c.get("oracle_id"):
                by_oracle.setdefault(c["oracle_id"], n)
    return names, by_oracle


def main():
    src, sets_path, huellas_path, out = sys.argv[1:5]
    es, es_oracle = spanish_names(sys.argv[5]) if len(sys.argv) > 5 and os.path.exists(sys.argv[5]) else ({}, {})
    print(f"Nombres en español: {len(es)} impresiones, {len(es_oracle)} cartas")
    os.makedirs(out, exist_ok=True)

    hidx = {}
    if huellas_path != "-" and os.path.exists(huellas_path):
        h = json.load(open(huellas_path, encoding="utf-8"))
        with open(os.path.join(out, "hashes.bin"), "wb") as f:
            for k, (lo, hi) in enumerate(zip(h["lo"], h["hi"])):
                hidx[h["ids"][k]] = k
                f.write(struct.pack("<II", lo, hi))
    else:
        open(os.path.join(out, "hashes.bin"), "wb").close()

    cards, set_count, set_names = [], Counter(), {}
    for line in gzip.open(src, "rt", encoding="utf-8"):
        c = json.loads(line)
        if c.get("digital") or "paper" not in (c.get("games") or []):
            continue
        if c.get("layout") == "art_series":
            continue
        p = c.get("prices") or {}
        cards.append([
            c["id"], c["name"], c["set"], c["collector_number"], c.get("lang", "en"),
            hidx.get(ill_id(c), -1),
            price(p.get("eur")), price(p.get("eur_foil")),
            RAR.get(c.get("rarity"), "s"), c.get("cardmarket_id"), finishes(c),
            es.get((c["set"], c["collector_number"])) or es_oracle.get(c.get("oracle_id")),
        ])
        set_count[c["set"]] += 1
        set_names[c["set"]] = (c.get("set_name"), c.get("released_at"))

    sets = {}
    if sets_path != "-" and os.path.exists(sets_path):
        for s in json.load(open(sets_path, encoding="utf-8"))["data"]:
            if s["code"] in set_count:
                sets[s["code"]] = [s["name"], s.get("printed_size") or s.get("card_count"),
                                   s.get("released_at"), s.get("icon_svg_uri", "").split("?")[0]]
    for code, n in set_count.items():
        if code not in sets:
            nm, rel = set_names[code]
            sets[code] = [nm, n, rel, ""]

    data = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "fields": ["id", "name", "set", "cn", "lang", "hash", "eur", "eur_foil", "rarity", "cardmarket_id", "finishes", "name_es"],
        "hash_count": len(hidx),
        "sets": sets,
        "cards": cards,
    }
    with open(os.path.join(out, "cards.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    con = sum(1 for c in cards if c[5] >= 0)
    print(f"{len(cards)} impresiones, {len(sets)} ediciones, {con} con huella de ilustración")


if __name__ == "__main__":
    main()
