"""Añade a Revisión del álbum de trasgos las cartas del binder del usuario (lista de ManaBox) con el motivo de cada una."""
import json, re, gzip, csv, zipfile, io, base64, os
from PIL import Image
D0 = "/home/claude/data"; G = "/home/claude/gb"
WHY0 = {
 "Flash Foliage": "Se ve un trasgo de Rávnica con gafas en la ilustración (Scryfall Tagger no lo etiqueta)",
 "Sizzle": "Parecen trasgos los que caen de la aeronave en la ilustración (Scryfall Tagger no lo etiqueta)",
 "Soulsurge Elemental": "Junto al ogro hay trasgos pequeños en la ilustración (Scryfall Tagger no lo etiqueta)",
 "Palace Guard": "La horda que ataca abajo parece de trasgos; la ambientación habla de «su hedor»",
 "Moonlit Lamenter": "Salen boggarts (los trasgos de Lorwyn) alrededor del árbol",
 "Rime Chill": "Salen boggarts (los trasgos de Lorwyn) en la ilustración",
 "Mountain|sld": "Del mismo Secret Lair de trasgos que Skirk Prospector y la ficha de Goblin; la montaña tiene forma de trasgo",
 "Flare": "La criatura en llamas tiene aspecto de trasgo (Scryfall Tagger dice que es un gigante)",
 "Fear": "Una criatura pequeña asusta a unos elfos; podría ser un trasgo o un diablillo",
 "Torrent of Fire": "Figura poco clara en la ilustración",
 "Brightflame": "Figura poco clara en la ilustración",
 "Thorin's Last Stand|28": "Thorin lucha contra un orco; en Tolkien trasgo y orco son la misma criatura",
 "Feint": "Scryfall dice que en la ilustración salen orcos",
 "Shinka, the Bloodsoaked Keep": "Hay una figura diminuta en la roca que podría ser un akki (trasgo de Kamigawa)",
 "Mountain|ons": "Tierras de Otaria donde viven trasgos, aunque no se ve ninguno",
 "Mountain|mrd": "La cordillera de Oxidda, hogar de los trasgos de Mirrodin, aunque no se ve ninguno",
}
DEF = "En tu binder de trasgos; no veo ningún trasgo en la ilustración"
WHY = json.load(open("/tmp/gb_why.json"))
def why(c):
    for k in (f"{c['name']}|{c['set']}", f"{c['name']}|{c['collector_number']}", c['name']):
        if k in WHY: return WHY[k]
    return DEF
TYPE = {"expansion":"Expansión","core":"Set básico","box":"Secret Lair y cajas","funny":"Sets de humor","promo":"Promos","draft_innovation":"Sets especiales de draft","commander":"Commander","masters":"Masters"}
def faces(c): return c.get("card_faces") or [c]
def price(o, en, key):
    v = ((o.get("prices") or {}).get(key)) or (((en or {}).get("prices") or {}).get(key)); return float(v) if v else None
def jf(o, key, pk=None):
    v = [(x.get(pk) if pk else None) or x.get(key) for x in faces(o)]; v = [x for x in v if x]; return " // ".join(v) if v else None
import sys
rows = list(csv.DictReader(open("/mnt/user-data/uploads/f78f40ca-manabox-scan-2026-12-30.csv")))
ids = {r["Scryfall ID"] for r in rows}
def illu(c): return c.get("illustration_id") or (c.get("card_faces") or [{}])[0].get("illustration_id")
byid = {}; want = set()
for l in gzip.open(f"{D0}/all_cards.jsonl.gz", "rt"):
    if l[:70].find('"id":"') >= 0:
        i = l[l.index('"id":"') + 6:][:36]
        if i in ids: c = json.loads(l); byid[i] = c
ILL = {illu(c): c for c in byid.values()}
groups = {}; extra = {}
for l in gzip.open(f"{D0}/all_cards.jsonl.gz", "rt"):
    c = json.loads(l)
    if illu(c) in ILL and not c.get("digital") and "paper" in c.get("games", ["paper"]):
        key = (c["set"], c["collector_number"]); groups.setdefault(key, []).append(c)
        if key not in extra: extra[key] = c
# una fila por impresión física con esa misma ilustración (la del CSV y las demás ediciones)
rows = [{"Scryfall ID": c["id"], "_src": ILL[illu(c)]["name"], "_same": (c["set"], c["collector_number"]) != (ILL[illu(c)]["set"], ILL[illu(c)]["collector_number"])} for c in extra.values()]
for c in extra.values(): byid[c["id"]] = c
p = f"{G}/index.html"; h = open(p).read()
m = re.search(r'(<script[^>]*id="data"[^>]*>)(.*?)(</script>)', h, re.S); D = json.loads(m.group(2))
have = {c["k"] for c in D["coll"] + D["revA"]}
new = []; seen = set()
for r in rows:
    src = byid[r["Scryfall ID"]]; key = (src["set"], src["collector_number"])
    italian = src["set"] in ("leg", "drk") and src["lang"] == "it"
    objs = [o for o in groups[key] if o["name"] == src["name"]]
    if italian: objs = [src]
    k = (("legit" if src["set"] == "leg" else "drkit") if italian else src["set"]) + "|" + src["collector_number"]
    if k in have or k in seen: continue
    seen.add(k)
    by = {o["lang"]: o for o in objs}; ch = by.get("es") or by.get("en") or src; en = by.get("en")
    if italian: ch = src; en = None
    s = "legit" if italian else ch["set"]
    if s == "sld": s = "sld-" + ch["released_at"][:4]
    if s not in D["sets"]: D["sets"][s] = {"n": ch["set_name"], "d": ch["released_at"], "t": TYPE.get(ch["set_type"], ch["set_type"])}
    fin = sorted({f for o in objs for f in o.get("finishes", [])}, key=["nonfoil", "foil", "etched", "glossy"].index)
    fo = "nonfoil" not in fin; e = price(ch, en, "eur")
    if e is None and fo: e = price(ch, en, "eur_foil")
    ci = ch.get("colors") if ch.get("colors") is not None else faces(ch)[0].get("colors") or []
    es = ch["lang"] != "en"
    row = {"k": k, "n": ch["name"], "p": ch.get("printed_name") or faces(ch)[0].get("printed_name") or ch["name"], "s": s, "c": ch["collector_number"],
           "d": "1995" if italian else ch["released_at"], "a": ch.get("artist") or faces(ch)[0].get("artist") or "", "l": ch["lang"],
           "o": sorted(x for x in by if x != ch["lang"]), "m": "M" if len(ci) > 1 else (ci[0] if ci else "C"), "r": ch.get("rarity"),
           "e": e, "fo": fo, "ef": price(ch, en, "eur_foil"), "f": fin, "u": ch["scryfall_uri"].split("?")[0], "i": ch["id"], "g": "rel", "t": [why(ch) + (" (misma ilustración que la de tu escaneo)" if r["_same"] else "")],
           "x": {"mc": jf(ch, "mana_cost"), "tl": jf(ch, "type_line", "printed_type_line") if es else jf(ch, "type_line"),
                 "tx": jf(ch, "oracle_text", "printed_text") if es else jf(ch, "oracle_text"), "fl": jf(ch, "flavor_text"), "tor": None,
                 "pt": f'{ch["power"]}/{ch["toughness"]}' if ch.get("power") is not None else None, "vr": [],
                 "cmu": (ch.get("purchase_uris") or {}).get("cardmarket"), "cm": {k2: price(ch, en, kk) for k2, kk in (("n", "eur"), ("f", "eur_foil")) if price(ch, en, kk) is not None}},
           "al": f'{D["sets"][s]["n"]} {ch["name"]}'}
    if ch.get("image_status") in ("placeholder", "missing") and en: row["i"] = en["id"]
    imo = en if row["i"] == (en or {}).get("id") else ch
    row["_url"] = (imo.get("image_uris") or faces(imo)[0]["image_uris"])["large"]
    new.append(row)
# imágenes: miniatura (146x204) y grande (420x585) en los mismos paquetes del álbum
if "--ids" in sys.argv:
    open("/tmp/gb_img.txt","w").write("".join(f'{r["i"]}\t{r["_url"]}\n' for r in new)); print(len(new)); sys.exit()
z = zipfile.ZipFile("/tmp/ig.zip"); nm = {x.rsplit("/", 1)[-1].rsplit(".", 1)[0]: x for x in z.namelist()}
miss = []
for r in new:
    i = r["i"]
    if i not in nm: miss.append((r["n"], i)); r["i"] = None; continue
    im = Image.open(io.BytesIO(z.read(nm[i]))).convert("RGB")
    b = i[0] + str(int(i[1], 16) // 4)
    for sub, size, q in (("tp", (146, 204), 58), ("gp", (420, 585), 70)):
        f = f"{G}/{sub}/{b}.json"; dct = json.load(open(f)) if os.path.exists(f) else {}
        if i not in dct:
            x = im.copy(); x.thumbnail(size); bb = io.BytesIO(); x.save(bb, "WEBP", quality=q, method=6); dct[i] = base64.b64encode(bb.getvalue()).decode()
            json.dump(dct, open(f, "w"), separators=(",", ":"))
    r["gi"] = 1
for r in new: r.pop("_url", None)
D["revA"] += new
h = h[:m.start(2)] + json.dumps(D, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/") + h[m.end(2):]
open(p, "w").write(h)
print(len(new), "añadidas a Revisión; sin imagen:", miss)
for r in new: print(" ", r["k"], r["n"], "|", r["t"][0][:60])
