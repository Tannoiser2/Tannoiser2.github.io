"""Fogli di prova dei dorsi della vista Libreria: tutti i dorsi affiancati con il nome del repository sotto.
Uso: python3 strumenti/anteprima_dorsi.py _site cartella_uscita"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

sito, dest = sys.argv[1], sys.argv[2]
os.makedirs(dest, exist_ok=True)
giochi = json.load(open(os.path.join(sito, "giochi.json"), encoding="utf-8"))
indice = json.load(open(os.path.join(sito, "dorsi", "indice.json"), encoding="utf-8"))
per_repo = {d["repo"]: d for d in indice if d.get("repo")}
try:
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 13)
except OSError:
    font = ImageFont.load_default()
H, COL, RIGA = 420, 14, 540
voci, mancano = [], []
for g in sorted(giochi, key=lambda x: x["repo"].lower()):
    d = per_repo.get(g["repo"])
    if not d:
        mancano.append(g["repo"]); continue
    voci.append((g["repo"], "auto" if d.get("auto") else "foto", os.path.join(sito, "dorsi", d["file"])))
fogli = []
for n in range(0, len(voci), COL * 2):
    blocco = voci[n:n + COL * 2]
    foglio = Image.new("RGB", (COL * 130, RIGA * ((len(blocco) + COL - 1) // COL)), "#222")
    dr = ImageDraw.Draw(foglio)
    for i, (repo, tipo, f) in enumerate(blocco):
        x, y = (i % COL) * 130, (i // COL) * RIGA
        try:
            im = Image.open(f).convert("RGB")
            im = im.resize((max(8, round(im.width * H / im.height)), H))
            if im.width > 120: im = im.resize((120, H))
            foglio.paste(im, (x + (130 - im.width) // 2, y + 8))
        except Exception as e:
            dr.text((x + 4, y + 20), "errore", fill="red", font=font)
        dr.text((x + 4, y + H + 14), f"{n + i + 1}. {repo}"[:18], fill="white", font=font)
        dr.text((x + 4, y + H + 32), tipo, fill="#f3d58f" if tipo == "auto" else "#8fd3f3", font=font)
    nome = f"foglio{len(fogli) + 1:02d}.jpg"
    foglio.save(os.path.join(dest, nome), quality=82); fogli.append(nome)
import shutil
os.makedirs(os.path.join(dest, "copertine"), exist_ok=True)
for g in giochi:
    if g.get("img"):
        src = os.path.join(sito, g["img"].split("?")[0])
        if os.path.exists(src): shutil.copy(src, os.path.join(dest, "copertine", g["repo"] + ".webp"))
json.dump({r["repo"]: {"titolo": r.get("titolo"), "bgg": (r.get("bgg") or {}).get("id")} for r in giochi},
          open(os.path.join(dest, "giochi.json"), "w"), ensure_ascii=False, indent=1)
json.dump({"mancano": mancano, "voci": [(r, t) for r, t, _ in voci], "fogli": fogli},
          open(os.path.join(dest, "elenco.json"), "w"), ensure_ascii=False, indent=1)
print(f"{len(voci)} dorsi, {len(mancano)} senza dorso, {len(fogli)} fogli")
