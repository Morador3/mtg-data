"""Actualiza el constructor: legalidad Commander (con el anuncio del 14-dic-2026), Game Changers oficiales por categoría,
precio de la impresión más barata y cartas nuevas añadidas al final (para no mover los índices de ediciones e impresiones)."""
import gzip, json, re, collections as C, sys
sys.path.insert(0, "/home/claude/scripts"); from gc_list import GC, UNBANNED
D = "/home/claude/data"; O = "/home/claude/cb"
cards = json.load(open(f"{O}/pub_cards.json")); have = {c["id"]: c for c in cards}
GCN = {n: k for k, v in GC.items() for n in v}
# --- etiquetas de función (igual que mz_all)
T = {}
for l in gzip.open(f"{D}/oracle_tags.jsonl.gz", "rt"):
    t = json.loads(l); T[t["id"]] = t
bys = {t["slug"]: t for t in T.values()}
def tree(s):
    out = {bys[s]["id"]}; st = [bys[s]["id"]]
    while st:
        for ch in T[st.pop()].get("child_ids") or []:
            if ch in T and ch not in out: out.add(ch); st.append(ch)
    return out
ROLES = {"R": ["ramp"], "D": ["draw", "card-advantage"], "E": ["removal"], "W": ["sweeper"], "C": ["counterspell"], "T": ["tutor"], "G": ["recursion"], "P": ["protection"]}
role = C.defaultdict(set)
for code, slugs in ROLES.items():
    for s in slugs:
        for tid in tree(s):
            for g in T[tid]["taggings"]: role[g["oracle_id"]].add(code)
# --- cartas legales hoy
legal = {}; status = {}
for l in gzip.open(f"{D}/oracle_cards.jsonl.gz", "rt"):
    c = json.loads(l)
    if c.get("layout") in ("token", "double_faced_token", "emblem", "art_series", "planar", "scheme", "vanguard"): continue
    lg = c["legalities"].get("commander")
    if c["name"] in UNBANNED: lg = "legal"                      # desbaneadas el 14-dic-2026
    status[c["oracle_id"]] = lg
    if lg == "legal": legal[c["oracle_id"]] = c
paper = set(); cheap = {}; cheapf = {}; cmu = {}
for l in gzip.open(f"{D}/default_cards.jsonl.gz", "rt"):
    c = json.loads(l); o = c.get("oracle_id")
    if o not in legal or c.get("digital") or "paper" not in (c.get("games") or []): continue
    paper.add(o); p = c.get("prices") or {}
    if p.get("eur"):
        v = float(p["eur"])
        if o not in cheap or v < cheap[o]: cheap[o] = v; cmu[o] = (c.get("purchase_uris") or {}).get("cardmarket")
    for k in ("eur_foil", "eur_etched"):
        if p.get(k): cheapf[o] = min(cheapf.get(o, 9e9), float(p[k]))
def cat(tl):
    t = tl.split("—")[0]
    for k, w in (("cr", "Creature"), ("pw", "Planeswalker"), ("la", "Land"), ("in", "Instant"), ("so", "Sorcery"), ("ar", "Artifact"), ("en", "Enchantment"), ("ba", "Battle")):
        if w in t: return k
    return "ot"
# --- filas existentes: legalidad, Game Changer, precio
stats = C.Counter(); changes = C.Counter(); moved = []
for c in cards:
    o = c["id"]
    if o in legal and o in paper: c.pop("ban", None)
    else:
        if "ban" not in c: moved.append(c["n"])
        c["ban"] = 1
    g = GCN.get(c["n"]) or GCN.get(c["n"].split(" // ")[0])
    if g: c["gc"] = g
    else: c.pop("gc", None)
    old = c.get("e")
    c.pop("fo", None)
    if o in cheap: c["e"] = cheap[o]
    elif o in cheapf: c["e"] = cheapf[o]; c["fo"] = 1
    else: c.pop("e", None)
    if cmu.get(o, "") and cmu[o].startswith("https://"): c["cmu"] = cmu[o]
    if old != c.get("e"): changes["precio"] += 1
# --- cartas nuevas (al final)
es = {}
newids = [o for o in legal if o not in have and o in paper]
need = set(newids)
for l in gzip.open(f"{D}/all_cards.jsonl.gz", "rt"):
    if '"lang":"es"' not in l: continue
    c = json.loads(l); o = c.get("oracle_id")
    if o in need and o not in es:
        fs = c.get("card_faces") or [c]
        nm = c.get("printed_name") or " // ".join(f.get("printed_name") or "" for f in fs if f.get("printed_name"))
        if nm: es[o] = nm
kwj = json.load(open(f"{O}/kw.json")); kwi = {k[0]: i for i, k in enumerate(kwj)}
added = []
nb = max(c.get("b", -1) for c in cards) + 1; slot = 0
for o in sorted(newids, key=lambda o: legal[o].get("edhrec_rank") or 10**6):
    c = legal[o]; fs = c.get("card_faces") or [c]
    tl = c.get("type_line") or " // ".join(f.get("type_line", "") for f in fs); ft = fs[0].get("type_line", tl)
    tx = " // ".join(f.get("oracle_text") or "" for f in fs)
    r = {"id": o, "n": c["name"], "mc": c.get("mana_cost") or " // ".join(f.get("mana_cost", "") for f in fs if f.get("mana_cost")),
         "cmc": c.get("cmc", 0), "ci": "".join(c.get("color_identity") or []) or "C", "tl": tl, "tx": tx, "k": cat(ft)}
    if o in es and es[o] != c["name"]: r["p"] = es[o]
    if o in cheap: r["e"] = cheap[o]
    elif o in cheapf: r["e"] = cheapf[o]; r["fo"] = 1
    if ("Legendary" in ft and ("Creature" in ft or "Background" in ft)) or re.search(r"can be your commander", tx): r["cm"] = 1
    if re.search(r"A deck can have any number of cards named|Basic Land", tl + " " + tx): r["many"] = 1
    lim = re.search(r"A deck can have up to (\w+) cards named", tx)
    if lim: r["lim"] = lim.group(1)
    if role.get(o): r["f"] = "".join(sorted(role[o]))
    if c.get("edhrec_rank"): r["rk"] = c["edhrec_rank"]
    if c.get("power") is not None: r["pt"] = f'{c["power"]}/{c["toughness"]}'
    if c.get("loyalty"): r["lo"] = c["loyalty"]
    ks = [kwi[k] for k in (c.get("keywords") or []) if k in kwi]
    if ks: r["kw"] = ks
    g = GCN.get(c["name"]) or GCN.get(c["name"].split(" // ")[0])
    if g: r["gc"] = g
    if cmu.get(o, "") and cmu[o].startswith("https://"): r["cmu"] = cmu[o]
    r["u"] = c.get("scryfall_uri", "").split("?")[0]
    r["b"] = nb + slot // 70; slot += 1                       # lote de miniaturas nuevo
    cards.append(r); added.append(r)
json.dump(cards, open(f"{O}/pub_cards.json", "w"), ensure_ascii=False, separators=(",", ":"))
json.dump([[r["id"], r["n"]] for r in added], open("/tmp/cb_added.json", "w"))
print("total", len(cards), "| legales", sum("ban" not in c for c in cards), "| baneadas/no legales", sum("ban" in c for c in cards))
print("nuevas", len(added), [r["n"] for r in added][:40])
print("pasan a no legales", moved)
print("Game Changers", C.Counter(c.get("gc") for c in cards if c.get("gc")), "precios cambiados", changes["precio"])
missing = [n for n in GCN if not any(c["n"] == n or c["n"].split(" // ")[0] == n for c in cards)]
print("GC sin fila", missing)
