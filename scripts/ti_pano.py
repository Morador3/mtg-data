"""pano.json para el álbum de tierras: para cada carta de Panorama / Panorama mixto, su grupo de panorama, orden y nº de columnas."""
import json, gzip, re, collections, io, base64, os
import numpy as np
from PIL import Image
h = open('/home/claude/ti/index.html').read()
D = json.loads(re.search(r'<script type="application/json" id="data">(.*?)</script>', h, re.S).group(1))
X = json.load(open('/home/claude/tifix/extra.json'))
coll = [c for c in D['coll'] + X['coll'] if c['g'] in ('pn', 'mx')]
fixmap = json.load(open('/tmp/ti_fix.json'))           # cartas con imagen corregida
ids = {}
for c in coll:
    i = c['i'].split('_')[0]; ids[i] = c
ill = {}
for l in gzip.open('/home/claude/data/all_cards.jsonl.gz', 'rt'):
    if not any(i in l for i in ()) and '"id":"' not in l: continue
    c = json.loads(l)
    if c['id'] in ids:
        cc = ids[c['id']]; back = cc['i'].endswith('_b')
        f = (c.get('card_faces') or [c])[1 if back else 0] if c.get('card_faces') else c
        ill[cc['i']] = f.get('illustration_id') or c.get('illustration_id')
tag = {}
for l in gzip.open('/home/claude/data/art_tags.jsonl.gz', 'rt'):
    t = json.loads(l)
    if t['slug'].startswith('panorama-') and not t['slug'].startswith('panorama-position') and t.get('taggings'):
        for g in t['taggings']: tag.setdefault(g['illustration_id'], t['slug'])
groups = collections.defaultdict(list)
for c in coll:
    t = tag.get(ill.get(c['i']))
    gid = f"{c['s']}|{t}" if t else f"{c['s']}|{c['m']}{'s' if c.get('sn') else ''}"
    groups[gid].append(c)
def big(i):
    k = i[0] + str(int(i[1], 16) // 4)
    for p in (f'/home/claude/tifix/gp/{k}.json', f'/home/claude/tifix/{k}.json', f'/home/claude/tb/gp/{k}.json'):
        if os.path.exists(p):
            d = json.load(open(p))
            if i in d: return np.asarray(Image.open(io.BytesIO(base64.b64decode(d[i]))).convert('L').resize((244, 340))).astype(float)
    return None
cache = {}
out = {}
nk = lambda c: [int(x) if x.isdigit() else x for x in re.split(r'(\d+)', c)]
for gid, cs in groups.items():
    cs = sorted(cs, key=lambda c: nk(c['c']))
    seen = set(); uniq = []
    for c in cs:
        key = ill.get(c['i']) or c['i']
        if key in seen: continue
        seen.add(key); uniq.append(c)
    n = len(uniq); w = n
    if n >= 6:
        ims = [cache.setdefault(c['i'], big(c['i'])) for c in uniq]
        if all(x is not None for x in ims):
            cost = [np.abs(ims[i][20:200, -3:].mean(1) - ims[i + 1][20:200, :3].mean(1)).mean() for i in range(n - 1)]
            best = None
            for cand in range(2, n):
                if n % cand: continue
                br = [cost[j - 1] for j in range(cand, n, cand)]; rest = [cost[j] for j in range(n - 1) if (j + 1) % cand]
                if rest and min(br) > 2 * (sum(rest) / len(rest)): best = cand; break
            if best: w = best
    g = uniq[0]['g']; st = uniq[0]['s']
    if 'panorama-ondu' in gid:                      # carta de dos caras: el panorama es su anverso y su reverso
        for c in uniq: out.setdefault(g, {}).setdefault(st, []).append({"t": c['p'] + " (anverso y reverso)", "w": 2, "i": [c['i'], c['i'] + '_b'], "k": [c['k'], c['k']]})
        continue
    if n < 2: continue
    LAND = {'W': 'Llanuras', 'U': 'Islas', 'B': 'Pantanos', 'R': 'Montañas', 'G': 'Bosques', 'C': 'Yermos'}
    ms = {c['m'] for c in uniq}
    t = uniq[0].get('pano') or (LAND.get(next(iter(ms)), 'Panorama') + (' nevadas' if any(c.get('sn') for c in uniq) else '') if len(ms) == 1 else 'Panorama')
    exact = w < n or n <= 5 or not any(k in gid for k in ('pxtc', 'mkm|'))
    out.setdefault(g, {}).setdefault(st, []).append({"t": t, "w": w, "i": [c['i'] for c in uniq], "k": [c['k'] for c in uniq], **({} if exact else {"nota": "Colocadas por número de coleccionista: estas cartas llevan marco y no se puede comprobar el orden exacto por la ilustración."})})
json.dump(out, open('/home/claude/tifix/pano.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print({g: (len(v), sum(len(x) for x in v.values())) for g, v in out.items()})
