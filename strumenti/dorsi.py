#!/usr/bin/env python3
"""Prepara i dorsi delle scatole per la stanza 3D della ludoteca.

Uso: python3 strumenti/dorsi.py CARTELLA_PNG
  Converte ogni PNG della cartella (un dorso di scatola fotografato) in dorsi/<nome>.webp (alto al massimo 512 px)
  e scrive dorsi/indice.json: per ogni scatola nome, file, misure, colore medio e il gioco della ludoteca a cui
  appartiene (repository) o null se il gioco non è ancora digitale.
  L'abbinamento scatola -> repository sta in dorsi/abbinamenti.json: si corregge lì a mano, e le scatole nuove
  vengono abbinate da sole per nome (stesso titolo o stesso nome del repository, anche per le espansioni «Gioco - ...»).
"""
import json, os, re, sys, unicodedata, urllib.request
from PIL import Image, ImageStat

QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DORSI = os.path.join(QUI, "dorsi")


def norm(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = " ".join(re.sub(r"[^a-z0-9]+", " ", s).split())
    for w in ("the ", "il ", "la ", "le ", "i ", "gli ", "a "):
        if s.startswith(w):
            s = s[len(w):]
    return s


def file_di(nome):
    return re.sub(r"[^A-Za-z0-9]+", "-", unicodedata.normalize("NFKD", nome).encode("ascii", "ignore").decode()).strip("-") + ".webp"


def main(cartella):
    os.makedirs(DORSI, exist_ok=True)
    abb_path = os.path.join(DORSI, "abbinamenti.json")
    abb = json.load(open(abb_path, encoding="utf-8")) if os.path.exists(abb_path) else {}
    try:
        giochi = json.loads(urllib.request.urlopen("https://tannoiser2.github.io/giochi.json", timeout=30).read())
    except Exception:
        giochi = []
    G = [(g["repo"], norm(g["repo"]), norm(g["titolo"])) for g in giochi]
    mis_path = os.path.join(DORSI, "misure.json")      # misure vere, da strumenti/misure_dorsi.py
    misure = json.load(open(mis_path, encoding="utf-8")) if os.path.exists(mis_path) else {}
    indice = []
    for f in sorted(os.listdir(cartella)):
        if not f.lower().endswith(".png"):
            continue
        nome = f[:-4]
        im = Image.open(os.path.join(cartella, f)).convert("RGB")
        w, h = im.size
        if nome not in abb:  # abbinamento automatico per nome
            k1, k2 = norm(nome), norm(nome.split(" - ")[0])
            trovati = [r for r, nr, nt in G if k1 in (nr, nt) or k2 in (nr, nt)]
            abb[nome] = trovati[0] if len(trovati) == 1 else None
        lato = max(w, h)
        if lato > 512:
            im = im.resize((max(1, round(w * 512 / lato)), max(1, round(h * 512 / lato))), Image.LANCZOS)
        out = file_di(nome)
        im.save(os.path.join(DORSI, out), "WEBP", quality=82, method=6)
        colore = "#%02x%02x%02x" % tuple(int(c) for c in ImageStat.Stat(im).mean[:3])
        voce = {"nome": nome, "file": out, "w": w, "h": h, "colore": colore, "repo": abb[nome]}
        if nome in misure:
            voce.update({k: misure[nome][k] for k in ("a", "s", "p")})
        indice.append(voce)
    json.dump(dict(sorted(abb.items())), open(abb_path, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    json.dump(indice, open(os.path.join(DORSI, "indice.json"), "w", encoding="utf-8"), ensure_ascii=False)
    print(f"{len(indice)} scatole, {sum(1 for x in indice if x['repo'])} abbinate a un gioco della ludoteca")


if __name__ == "__main__":
    main(sys.argv[1])
