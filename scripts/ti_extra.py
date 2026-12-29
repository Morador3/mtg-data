"""Panoramas de tierras no básicas (g=pn) y panoramas mixtos (g=mx) para el álbum de tierras. Solo cartas físicas.
Fase 1 (sin argumentos): /tmp/ti_extra_rows.json + /tmp/ti_extra_req.txt (imágenes a pedir)."""
import json, gzip, collections
P = json.load(open('/tmp/pano_nb.json'))
PN = {'panorama-mkm-strange-scene', 'panorama-sld-alayna-2', 'panorama-tj-train-heist', 'panorama-xln-map'}
MX = {'panorama-2xm-urza-karn', 'panorama-acr-ezio', 'panorama-ondu'}
NAME = {'panorama-mkm-strange-scene': 'Escena extraña (MKM)', 'panorama-sld-alayna-2': 'Alayna (Secret Lair)', 'panorama-tj-train-heist': 'Atraco al tren (OTJ)',
        'panorama-xln-map': 'Mapa de Ixalan (XLN Treasure Chest)', 'panorama-2xm-urza-karn': 'Urza y Karn (2XM)', 'panorama-acr-ezio': 'Ezio (Assassin\'s Creed)', 'panorama-ondu': 'Ondu (Zendikar Rising)'}
want = {}
for o in P:
    if o[0] in PN | MX:
        for s, c, n in o[3]: want[(s, c)] = o[0]
LN = {'es':'Español','en':'Inglés','fr':'Francés','de':'Alemán','it':'Italiano','pt':'Portugués','ja':'Japonés','ko':'Coreano','ru':'Ruso','zhs':'Chino simplificado','zht':'Chino tradicional'}
by = collections.defaultdict(list)
for l in gzip.open('/home/claude/data/all_cards.jsonl.gz', 'rt'):
    c = json.loads(l); k = (c['set'], c['collector_number'])
    if k in want and not c.get('digital') and 'paper' in (c.get('games') or []): by[k].append(c)
def fl(x): return float(x) if x else None
rows = []; req = []
for k, cs in sorted(by.items()):
    tag = want[k]; g = 'pn' if tag in PN else 'mx'
    L = {c['lang']: c for c in cs}; ch = L.get('es') or L['en']; en = L.get('en') or ch
    back = k[0] == 'pxtc'                                # en el mapa de Ixalan el panorama son las caras de tierra
    fi = 1 if back else 0
    def face(c): return (c.get('card_faces') or [c])[fi] if c.get('card_faces') else c
    fch = face(ch)
    img_src = ch if ch.get('image_status') not in ('placeholder', 'missing') else en
    iu = (face(img_src).get('image_uris') or img_src.get('image_uris') or {}).get('normal')
    iid = img_src['id'] + ('_b' if back else '')
    req.append(f"{iid}\t{iu}")
    s = k[0]
    if s == 'sld': s = 'sld-' + ch['released_at'][:4]
    if s == 'plst': s = 'plst-' + ch['released_at'][:7]
    ci = ch.get('color_identity') or []
    p = fch.get('printed_name') or fch.get('name') if ch['lang'] != 'en' else fch.get('name')
    pr = ch.get('prices') or {}; pe = en.get('prices') or {}
    e = fl(pr.get('eur')) or fl(pe.get('eur')); ef = fl(pr.get('eur_foil')) or fl(pe.get('eur_foil'))
    fins = sorted({f for c in cs for f in c.get('finishes', [])})
    rows.append({"k": f"{k[0]}|{k[1]}", "n": fch.get('name') or ch['name'], "p": p, "s": s, "c": k[1], "d": ch['released_at'], "a": fch.get('artist') or ch.get('artist') or '',
                 "l": ch['lang'], "o": sorted(x for x in L if x != ch['lang']), "m": ci[0] if len(ci) == 1 else ('M' if ci else 'C'), "sn": False,
                 "e": e, "fo": 'nonfoil' not in fins, "ef": ef, "f": fins, "u": ch['scryfall_uri'].split('?')[0], "i": iid, "g": g,
                 "src": f"Scryfall Tagger ({tag})", "pano": NAME[tag],
                 "al": " ".join(sorted({(face(c).get('printed_name') or '') for c in cs} - {''})) + " " + ch['set_name'] + " " + NAME[tag] + " " + " ".join(LN.get(x, x) for x in L)})
json.dump(rows, open('/tmp/ti_extra_rows.json', 'w'), ensure_ascii=False)
open('/tmp/ti_extra_req.txt', 'w').write("\n".join(req) + "\n")
print(len(rows), collections.Counter(r['g'] for r in rows), collections.Counter(r['l'] for r in rows))
for r in rows: print(r['g'], r['k'], r['s'], r['p'], r['l'], r['i'][-12:], r['e'])
