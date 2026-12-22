#!/usr/bin/env python3
"""Per la stanza 3D: una foto del gioco in tavola (mappa, plancia, componenti) da BoardGameGeek.

Per ogni gioco della ludoteca con codice BGG che non ha ancora tavolo/<repository>.webp, cerca nella galleria
del gioco su BGG la foto più apprezzata con l'etichetta «Play» (partita in corso) o, se manca, «Components»,
e la salva ridotta (al massimo 900 px). Le foto restano di chi le ha pubblicate su BGG: uso personale.
Uso: python3 strumenti/foto_tavolo.py [MAX]   (MAX foto nuove per giro, predefinito 40)
"""
import io, json, os, re, sys, time, urllib.parse, urllib.request
from PIL import Image

QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEST = os.path.join(QUI, "tavolo")
UA = {"User-Agent": "ludoteca"}


TOKEN = os.environ.get("BGG_TOKEN", "")


def leggi(url, bgg=False):
    h = dict(UA, Accept="application/json")
    if bgg and TOKEN:
        h["Authorization"] = "Bearer " + TOKEN
    with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
        return r.read()


# indirizzi provati per la galleria (BGG li cambia ogni tanto): si tiene il primo che risponde
BASI = ["https://api.geekdo.com/api/images", "https://boardgamegeek.com/api/images"]
base_buona = None


def galleria(bid, tag):
    global base_buona
    for base in ([base_buona] if base_buona else BASI):
        for par in ({"gallery": "game", "tag": tag}, {"gallery": "all", "tag": tag}, {"gallery": "game"}, {}):
            q = urllib.parse.urlencode(dict({"ajax": 1, "nosession": 1, "objectid": bid, "objecttype": "thing",
                                             "pageid": 1, "showcount": 12, "sort": "hot"}, **par))
            gal = par
            try:
                d = json.loads(leggi(base + "?" + q, bgg=True))
            except Exception as e:
                if not base_buona:
                    print(f"  {base} {gal} {tag}: {e}")
                continue
            base_buona = base
            return d.get("images") or []
    return []


def url_immagine(im):
    for k in ("imageurl_lg", "imageurl", "imageurl_md"):
        if im.get(k):
            return im[k]
    for k, v in im.items():
        if "imageurl" in k and isinstance(v, str):
            return v
    return None


def main(massimo=40):
    os.makedirs(DEST, exist_ok=True)
    giochi = json.loads(leggi("https://tannoiser2.github.io/giochi.json"))
    fatte = 0
    for g in giochi:
        if fatte >= massimo:
            break
        dest = os.path.join(DEST, g["repo"] + ".webp")
        if os.path.exists(dest) or not g.get("bgg"):
            continue
        bid = g["bgg"].get("id") or (re.search(r"/(\d+)", g["bgg"].get("url", "")) or [None, None])[1]
        if not bid:
            continue
        scelte = galleria(bid, "Play") or galleria(bid, "Components")
        if scelte and fatte == 0:
            print("  chiavi della galleria:", sorted(scelte[0].keys()))
        for im in scelte:
            u = url_immagine(im)
            if not u:
                continue
            try:
                foto = Image.open(io.BytesIO(leggi(u))).convert("RGB")
            except Exception as e:
                print(f"  {g['repo']}: {e}"); continue
            w, h = foto.size
            if w < 400 or h < 300:
                continue
            k = 900 / max(w, h)
            if k < 1:
                foto = foto.resize((round(w * k), round(h * k)), Image.LANCZOS)
            foto.save(dest, "WEBP", quality=80, method=6)
            fatte += 1
            print(f"ok {g['repo']}: {u}")
            break
        time.sleep(1.5)
    print(f"{fatte} foto nuove")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 40)
