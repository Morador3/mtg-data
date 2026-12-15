"""Combos de dos cartas de Commander Spellbook para el constructor: cb/combos.json = [[pos A, pos B, resultado, id], ...]
pos = posición en cards.json. Solo combos de exactamente dos cartas, sin piezas genéricas extra, legales en Commander."""
import gzip, json, re, sys
src = sys.argv[1] if len(sys.argv) > 1 else "/tmp/variants.json.gz"
d = json.load(gzip.open(src))
cards = json.load(open("/home/claude/cb/pub_cards.json")); pos = {c["id"]: i for i, c in enumerate(cards)}
ES = [  # prioridad: lo primero que encaje describe el combo
 (r"Win the game|loses the game", "gana la partida"),
 (r"^Infinite turns$", "turnos infinitos"),
 (r"^Infinite combat phases$", "fases de combate infinitas"),
 (r"^Lock$", "bloqueo (nadie puede jugar)"),
 (r"^Mass Land Denial$", "destrucción masiva de tierras"),
 (r"^(Near-)?[Ii]nfinite (combat )?damage", "daño infinito"),
 (r"^(Near-)?[Ii]nfinite lifeloss", "pérdida de vidas infinita"),
 (r"self-mill", "te mueles la biblioteca entera"),
 (r"[Mm]ill", "molienda infinita a los rivales"),
 (r"^Infinite (colored |colorless |green |red |blue |black |white )?mana", "maná infinito"),
 (r"^Infinite card draw", "robo infinito"),
 (r"^Infinite creature tokens", "fichas de criatura infinitas"),
 (r"^Infinitely large", "criatura infinitamente grande"),
 (r"^Infinite storm", "tormenta infinita"),
 (r"^(Near-)?[Ii]nfinite lifegain", "vidas infinitas"),
 (r"^Infinite \+1/\+1", "contadores +1/+1 infinitos"),
 (r"^Draw the game", "empate forzado"),
 (r"^(Near-)?[Ii]nfinite", "efecto infinito"),
 (r"Exile your library", "te exilias la biblioteca entera"),
 (r"Exile target opponent's library", "exilia la biblioteca del rival"),
]
out = []; seen = set()
for v in d["variants"]:
    if len(v["uses"]) != 2 or v.get("requires") or v["status"] != "OK" or not v["legalities"].get("commander"): continue
    ids = [u["card"]["oracleId"] for u in v["uses"]]
    if any(i not in pos for i in ids): continue
    a, b = sorted(pos[i] for i in ids)
    names = [p["feature"]["name"] for p in v["produces"]]
    res = next((es for rx, es in ES for n in names if re.search(rx, n)), names[0] if names else "combo")
    key = (a, b)
    if key in seen: continue
    seen.add(key); out.append([a, b, res, v["id"]])
json.dump(out, open("/home/claude/cb/combos.json", "w"), ensure_ascii=False, separators=(",", ":"))
print("combos de 2 cartas", len(out), "· marca de Spellbook", d.get("timestamp"))
