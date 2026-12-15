"""Marcas de bracket revisadas a mano (dic-2026) sobre las etiquetas de Scryfall:
mld: 1 = destrucción/negación masiva de tierras según la definición de Wizards ("destruyen, exilian o devuelven tierras,
     las mantienen giradas o cambian el maná que producen cuatro o más tierras por jugador sin reponerlas"); 2 = dudosa (revisar).
xt:  1 = carta de turno extra; 2 = turno extra repetible (aunque sea una sola copia ya es encadenar turnos)."""
import json
MLD1 = """Blood Moon|Winter Moon|Winter Orb|Magus of the Moon|Harbinger of the Seas|Armageddon|Back to Basics|Static Orb|Stasis|Contamination|Worldfire|Ruination|Worldslayer|Obliterate|Zhao, the Moon Slayer|Death Cloud|Mana Breach|Stoneshaker Shaman|Storm Cauldron|Jokulhaups|Ravages of War|Gilt-Leaf Archdruid|Decree of Annihilation|Overburden|Catastrophe|Cataclysm|Wildfire|Impending Disaster|Boom // Bust|Sunder|Fall of the Thran|Quicksilver Fountain|Hokori, Dust Drinker|Bearer of the Heavens|Boil|Desolation|Tectonic Break|Wake of Destruction|Epicenter|Devastation|Choke|Keldon Firebombers|Rising Waters|Myojin of Infinite Rage|Apocalypse|Thoughts of Ruin|Infernal Darkness|Burning Sands|Restore Balance|Magus of the Balance|Tsunami|Bend or Break|Boiling Seas|Destructive Flow|Mana Vortex|Acid Rain|Flashfires|Balancing Act|Razia's Purification|Soulscour|Cleansing|Global Ruin|Dimensional Breach|Realm Razer|Naked Singularity|Devastating Dreams|Worldpurge|Desolation Angel|Mist of Stagnation|Omen of Fire|Curse of Marit Lage|Stench of Evil|Conversion|Ritual of Subdual|Temporal Distortion|Reality Twist|Glaciers|Earthlink|Illusionary Terrain|Destructive Force|Vorinclex, Voice of Hunger|Burning of Xinye|Hall of Gemstone|Sway of the Stars|Land Equilibrium""".split("|")
MLD2 = """Price of Glory|Thieves' Auction|Pox Plague|Ajani Vengeant|Gideon, Champion of Justice|Dovin Baan|Curse of the Cabal|Whims of the Fates|Tainted Aether|Exhaustion|Equipoise|Chaos Moon|Winter's Night|Drought|Nature's Wrath|Raiding Party|Avalanche|Rumbling Crescendo|Break the Ice|Volcanic Awakening|Shivan Harvest|Ember Swallower|From the Ashes|Urza's Sylex|Wave of Vitriol|Tangle Wire|Smokestack|Frozen Aether|Kismet|Loxodon Gatekeeper|Archon of Emeria|Thalia, Heretic Cathar|Thalia and The Gitrog Monster|Root Maze|Spelltithe Enforcer""".split("|")
XT2 = """Nexus of Fate|Beacon of Tomorrows|Magistrate's Scepter|Time Sieve|Medomai the Ageless|Sage of Hours|Wanderwine Prophets|Lighthouse Chronologist|Timesifter|Walk the Aeons|Kang the Conqueror|Magosi, the Waterveil""".split("|")
XT0 = """Emrakul, the Promised End|Perch Protection|Eon Frolicker|Ugin's Nexus""".split("|")   # el turno extra es para un rival, o impide turnos extra
P = "/home/claude/cb/pub_cards.json"; cards = json.load(open(P)); names = {c["n"] for c in cards}
for lst in (MLD1, MLD2, XT2, XT0):
    bad = [n for n in lst if n not in names]
    if bad: print("no encontradas:", bad)
s1, s2 = set(MLD1), set(MLD2)
for c in cards:
    c.pop("mld", None)
    if c["n"] in s1: c["mld"] = 1
    elif c["n"] in s2: c["mld"] = 2
    if c.get("xt"):
        if c["n"] in XT0: c.pop("xt")
        elif c["n"] in XT2: c["xt"] = 2
json.dump(cards, open(P, "w"), ensure_ascii=False, separators=(",", ":"))
import collections as C
print("mld", C.Counter(c.get("mld") for c in cards if c.get("mld")), "xt", C.Counter(c.get("xt") for c in cards if c.get("xt")))
