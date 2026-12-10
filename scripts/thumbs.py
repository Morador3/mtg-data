"""Miniaturas WebP (200 px de ancho) de todas las cartas de miniaturas.txt.
Reutiliza las de la release anterior y descarga solo las nuevas, en paralelo y con calma."""
import io, json, os, sys, time, zipfile, urllib.request, concurrent.futures as cf
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist_thumbs"
UA = "mtg-data/1.0 (coleccion personal; github.com/Morador3/mtg-data)"
W, Q = 200, 55


def fetch(url, tries=4):
    for t in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.read()
        except Exception as e:
            if t == tries - 1:
                raise
            time.sleep(2 + 3 * t)


def thumb(raw):
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    im = im.resize((W, round(W * im.height / im.width)), Image.LANCZOS)
    b = io.BytesIO()
    im.save(b, "WEBP", quality=Q, method=6)
    return b.getvalue()


def main():
    OUT.mkdir(exist_ok=True)
    entries = []
    for line in (ROOT / "miniaturas.txt").read_text(encoding="utf-8").splitlines():
        if line.strip() and not line.startswith("#"):
            cid, url = line.split("\t")[:2]
            entries.append((cid.strip(), url.strip()))
    old = {}
    repo = os.environ.get("GITHUB_REPOSITORY")
    if repo:
        try:
            raw = fetch(f"https://github.com/{repo}/releases/download/miniaturas/miniaturas.zip", tries=2)
            zo = zipfile.ZipFile(io.BytesIO(raw))
            old = {n[:-5]: zo.read(n) for n in zo.namelist() if n.endswith(".webp")}
        except Exception as e:
            print("sin release anterior:", e)
    todo = [(c, u) for c, u in entries if c not in old]
    print(f"{len(entries)} miniaturas; reutilizadas {len(entries) - len(todo)}; a descargar {len(todo)}", flush=True)
    new, failed = {}, []

    def job(e):
        cid, url = e
        try:
            return cid, thumb(fetch(url))
        except Exception as ex:
            return cid, ex

    with cf.ThreadPoolExecutor(6) as ex:
        for i, (cid, res) in enumerate(ex.map(job, todo), 1):
            if isinstance(res, Exception):
                failed.append(cid)
            else:
                new[cid] = res
            if i % 1000 == 0:
                print(f"  {i}/{len(todo)}", flush=True)
    keep = {c for c, _ in entries}
    with zipfile.ZipFile(OUT / "miniaturas.zip", "w", zipfile.ZIP_STORED) as z:
        for cid in sorted(keep):
            data = new.get(cid) or old.get(cid)
            if data:
                z.writestr(cid + ".webp", data)
    man = {"generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "requested": len(entries),
           "available": sum(1 for c in keep if c in new or c in old), "downloaded": len(new), "failed": failed[:200]}
    (OUT / "miniaturas_manifest.json").write_text(json.dumps(man, indent=1))
    print(json.dumps({k: v for k, v in man.items() if k != "failed"}), "fallos:", len(failed))
    if len(failed) > len(entries) * 0.05:
        sys.exit(1)


if __name__ == "__main__":
    main()
