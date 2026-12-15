"""Imágenes de las versiones elegidas en los mazos del constructor.
  python3 cb_eleg.py pedir <volcado_db.txt>   -> /tmp/el_pending.json y líneas nuevas para imagenes_grandes.txt
  python3 cb_eleg.py hacer <carpeta_jpg>       -> cb/el/index.json y cb/el/N.json (miniaturas webp 160x223)
Se usa la impresión en español de esa edición y número si existe (prioridad del usuario), si no la de la edición."""
import sys, json, gzip, os, io, base64
D = "/home/claude/data"; O = "/home/claude/cb/el"; os.makedirs(O, exist_ok=True)
IDX = f"{O}/index.json"; idx = json.load(open(IDX)) if os.path.exists(IDX) else {}
if sys.argv[1] == "pedir":
    keys = set()
    for l in open(sys.argv[2]):
        if not l.strip(): continue
        d = json.loads(l).get("data") or {}
        ids = set(d.get("ids") or []) | ({d["cmd"]} if d.get("cmd") else set())
        for cid, x in (d.get("pr") or {}).items():
            if cid in ids and isinstance(x, dict) and x.get("s") and x.get("n"): keys.add(f'{x["s"]}|{x["n"]}')
    want = {k for k in keys if k not in idx}
    found = {}
    for l in gzip.open(f"{D}/all_cards.jsonl.gz", "rt"):
        c = json.loads(l); k = f'{c["set"]}|{c["collector_number"]}'
        if k not in want: continue
        u = (c.get("image_uris") or (c.get("card_faces") or [{}])[0].get("image_uris") or {}).get("normal")
        if not u: continue
        sc = {"es": 2, "en": 1}.get(c["lang"], 0)
        if k not in found or sc > found[k][2]: found[k] = (c["id"], u, sc)
    json.dump({k: [v[0], v[1]] for k, v in found.items()}, open("/tmp/el_pending.json", "w"))
    print("versiones elegidas", len(keys), "· ya tenían imagen", len(keys) - len(want), "· a descargar", len(found), "· sin imagen en Scryfall", sorted(want - set(found)))
else:
    from PIL import Image
    pend = json.load(open("/tmp/el_pending.json")); src = sys.argv[2]
    files = sorted(int(f[:-5]) for f in os.listdir(O) if f[:-5].isdigit())
    cur = files[-1] if files else 0
    bucket = json.load(open(f"{O}/{cur}.json")) if os.path.exists(f"{O}/{cur}.json") else {}
    done = 0
    for k, (sid, u) in pend.items():
        fp = f"{src}/{sid}.jpg"
        if not os.path.exists(fp): print("falta", k, sid); continue
        if len(bucket) >= 100:
            json.dump(bucket, open(f"{O}/{cur}.json", "w")); cur += 1; bucket = {}
        im = Image.open(fp).convert("RGB").resize((160, 223), Image.LANCZOS)
        b = io.BytesIO(); im.save(b, "WEBP", quality=80); bucket[k] = base64.b64encode(b.getvalue()).decode(); idx[k] = cur; done += 1
    json.dump(bucket, open(f"{O}/{cur}.json", "w")); json.dump(idx, open(IDX, "w"), separators=(",", ":"))
    print("miniaturas nuevas", done, "· total", len(idx), "· lotes", cur + 1)
