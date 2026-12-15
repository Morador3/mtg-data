"""Índice de ediciones del constructor: pr/ed.json = {set: [[posición en cards.json, número], ...]}."""
import gzip, json, re
D = "/home/claude/data"; O = "/home/claude/cb"
cards = json.load(open(f"{O}/pub_cards.json")); pos = {c["id"]: i for i, c in enumerate(cards)}
ed = {}
for l in gzip.open(f"{D}/default_cards.jsonl.gz", "rt"):
    c = json.loads(l); o = c.get("oracle_id")
    if o not in pos or c.get("digital") or "paper" not in (c.get("games") or []): continue
    ed.setdefault(c["set"], []).append([pos[o], c["collector_number"]])
def nk(cn):
    m = re.match(r"(\d+)(.*)", cn); return (int(m.group(1)), m.group(2)) if m else (10**9, cn)
for k in ed: ed[k].sort(key=lambda x: nk(x[1]))
json.dump(ed, open(f"{O}/pr/ed.json", "w"), ensure_ascii=False, separators=(",", ":"))
print("ediciones", len(ed), "entradas", sum(map(len, ed.values())))
