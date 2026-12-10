#!/usr/bin/env python3
"""
Precios de CardTrader para las cartas listadas en cardtrader_ids.txt
(una línea por carta: set_scryfall<TAB>scryfall_id). Necesita la variable
de entorno CARDTRADER_TOKEN (secreto del repositorio, nunca en el código).
Genera dist_ct/cardtrader_prices.json con el precio mínimo publicado de cada carta.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist_ct"
API = "https://api.cardtrader.com/api/v2"
TOKEN = os.environ.get("CARDTRADER_TOKEN", "").strip()
if not TOKEN:
    sys.exit("ERROR: falta el secreto CARDTRADER_TOKEN")


def get(path):
    req = urllib.request.Request(API + path, headers={
        "Authorization": f"Bearer {TOKEN}", "Accept": "application/json",
        "User-Agent": "mtg-data-sync/1.0"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 429 and attempt < 3:
                time.sleep(15); continue
            if e.code in (409, 500, 502, 503, 504) and attempt < 3:
                time.sleep(5 * (attempt + 1)); continue
            if e.code in (404, 409, 500, 502, 503, 504):
                print(f"  aviso: {path} respondió {e.code}; se omite")
                return None
            raise
        finally:
            time.sleep(0.1)  # muy por debajo del límite de 200 peticiones / 10 s


def price_eur(p):
    """Devuelve (importe, moneda) aceptando las formas conocidas de la API."""
    pr = p.get("price")
    if isinstance(pr, dict):
        cents = pr.get("cents")
        cur = pr.get("currency") or p.get("price_currency")
    else:
        cents = p.get("price_cents")
        cur = p.get("price_currency")
    if cents is None:
        return None, cur
    return cents / 100, cur


def median(v):
    v = sorted(v)
    n = len(v)
    return round(v[n // 2] if n % 2 else (v[n // 2 - 1] + v[n // 2]) / 2, 2)


def main():
    OUT.mkdir(exist_ok=True)
    wanted = defaultdict(set)  # set de Scryfall -> ids de Scryfall
    for line in (ROOT / "cardtrader_ids.txt").read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            s, sid = line.split("\t")
            wanted[s.lower()].add(sid)

    info = get("/info")
    print("Autenticado como app:", (info or {}).get("name"))
    expansions = get("/expansions") or []
    by_code = defaultdict(list)
    for e in expansions:
        if e.get("game_id") == 1:
            by_code[(e.get("code") or "").lower()].append(e["id"])

    names = {}
    sets_file = ROOT / "cardtrader_sets.txt"
    if sets_file.exists():
        for line in sets_file.read_text(encoding="utf-8").splitlines():
            if line.strip() and not line.startswith("#"):
                c, n = line.split("\t", 1)
                names[c.lower()] = n
    norm = lambda x: "".join(ch for ch in (x or "").lower() if ch.isalnum())
    by_name = defaultdict(list)
    for e in expansions:
        if e.get("game_id") == 1:
            by_name[norm(e.get("name"))].append(e["id"])
    for code in wanted:
        if not by_code.get(code) and names.get(code) and by_name.get(norm(names[code])):
            by_code[code] = by_name[norm(names[code])]
            print(f"  {code}: emparejado por nombre ({names[code]})")
    raw_blueprints, raw_stats = [], {}
    result, no_expansion, no_blueprint = {}, [], []
    currencies = set()
    for code, sids in sorted(wanted.items()):
        exp_ids = by_code.get(code, [])
        if not exp_ids:
            no_expansion.append(code)
            continue
        bp_by_sid = {}
        for eid in exp_ids:
            for bp in get(f"/blueprints/export?expansion_id={eid}") or []:
                raw_blueprints.append({k: bp.get(k) for k in ("id", "name", "version", "expansion_id", "scryfall_id", "category_id", "fixed_properties", "card_market_ids")} | {"code": code})
                if bp.get("scryfall_id"):
                    bp_by_sid[bp["scryfall_id"]] = bp
        listings = defaultdict(list)
        for eid in exp_ids:
            data = get(f"/marketplace/products?expansion_id={eid}") or {}
            items = data.items() if isinstance(data, dict) else [(p.get("blueprint_id"), [p]) for p in data]
            for bid, prods in items:
                for p in prods:
                    listings[int(p.get("blueprint_id") or bid)].append(p)
        for bid, prods in listings.items():
            st = {"n": 0, "normal": [], "es": [], "foil": []}
            by = defaultdict(list)   # idioma[_f] -> precios; nm[_f] -> solo Near Mint
            for p in prods:
                amount, cur = price_eur(p)
                if amount is None:
                    continue
                props = p.get("properties_hash") or {}
                st["n"] += 1
                suf = "_f" if props.get("mtg_foil") else ""
                by[(props.get("mtg_language") or "?") + suf].append(amount)
                if (props.get("condition") or "") == "Near Mint":
                    by["nm" + suf].append(amount)
                if props.get("mtg_foil"):
                    st["foil"].append(amount)
                else:
                    st["normal"].append(amount)
                    if props.get("mtg_language") == "es":
                        st["es"].append(amount)
            med = sorted(st["normal"])
            fmed = sorted(st["foil"])
            raw_stats[bid] = {"listings": st["n"],
                              "median_foil_eur": round((fmed[len(fmed)//2] if len(fmed) % 2 else (fmed[len(fmed)//2-1] + fmed[len(fmed)//2]) / 2), 2) if fmed else None,
                              "min_eur": min(st["normal"]) if st["normal"] else None,
                              "min_eur_es": min(st["es"]) if st["es"] else None,
                              "min_foil_eur": min(st["foil"]) if st["foil"] else None,
                              "median_eur": round((med[len(med)//2] if len(med) % 2 else (med[len(med)//2-1] + med[len(med)//2]) / 2), 2) if med else None,
                              # por idioma/acabado/estado: [ofertas, mínimo, mediana]
                              "by": {k: [len(v), min(v), median(v)] for k, v in by.items()}}
        for sid in sids:
            bp = bp_by_sid.get(sid)
            if not bp:
                no_blueprint.append(f"{code}|{sid}")
                continue
            best = {"min_eur": None, "min_eur_es": None, "min_foil_eur": None, "median_eur": None, "listings": 0}
            normal_prices = []
            for p in listings.get(int(bp["id"]), []):
                amount, cur = price_eur(p)
                if amount is None:
                    continue
                currencies.add(cur)
                props = p.get("properties_hash") or {}
                foil = bool(props.get("mtg_foil"))
                lang = props.get("mtg_language")
                best["listings"] += 1
                if not foil:
                    normal_prices.append(amount)
                key = "min_foil_eur" if foil else "min_eur"
                if best[key] is None or amount < best[key]:
                    best[key] = amount
                if not foil and lang == "es" and (best["min_eur_es"] is None or amount < best["min_eur_es"]):
                    best["min_eur_es"] = amount
            if normal_prices:
                normal_prices.sort()
                n = len(normal_prices)
                best["median_eur"] = round(normal_prices[n // 2] if n % 2 else (normal_prices[n // 2 - 1] + normal_prices[n // 2]) / 2, 2)
            best["blueprint_id"] = bp["id"]
            result[sid] = best
        print(f"  {code}: {len(sids)} cartas")

    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "source": "CardTrader API v2 (precio mínimo y mediana de las ofertas publicadas en el marketplace)",
        "currencies_seen": sorted(c for c in currencies if c),
        "cards_requested": sum(len(v) for v in wanted.values()),
        "cards_with_blueprint": len(result),
        "expansions_not_found": no_expansion,
        "cards_without_blueprint": no_blueprint,
    }
    import gzip
    with gzip.open(OUT / "cardtrader_raw.json.gz", "wt", encoding="utf-8") as f:
        json.dump({"expansions": [e for e in expansions if e.get("game_id") == 1],
                   "blueprints": raw_blueprints, "stats": raw_stats}, f, ensure_ascii=False)
    (OUT / "cardtrader_prices.json").write_text(json.dumps({"manifest": manifest, "prices": result}, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2)[:3000])


if __name__ == "__main__":
    main()
