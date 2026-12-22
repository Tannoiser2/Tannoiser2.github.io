#!/usr/bin/env python3
"""Misure vere delle scatole, ricavate dalle foto della libreria.

Uso: python3 strumenti/misure_dorsi.py CARTELLA_DORSI CARTELLA_FOTO
Ogni dorso (PNG ritagliato dalle foto) viene ritrovato nella sua foto; nella foto si cercano i ripiani bianchi del
Kallax, e l'altezza del cubo in cui sta il dorso (33,5 cm) dà la scala. Scrive dorsi/misure.json:
nome -> {"a": altezza, "s": spessore, "p": profondità} in metri (per le scatole coricate "a" è la lunghezza).
"""
import json, os, sys
import cv2

QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CUBO = 0.335


def ripiani(im):
    hsv = cv2.cvtColor(im, cv2.COLOR_BGR2HSV)
    bianco = ((hsv[:, :, 2] > 185) & (hsv[:, :, 1] < 40)).mean(axis=1) > 0.55
    runs, i, H = [], 0, len(bianco)
    while i < H:
        if bianco[i]:
            j = i
            while j < H and bianco[j]:
                j += 1
            runs.append((i, j)); i = j
        else:
            i += 1
    return [(a[1], b[0]) for a, b in zip(runs, runs[1:]) if b[0] - a[1] > 120]


def main(dorsi, foto):
    S = 0.25
    fotos = {f: cv2.imread(os.path.join(foto, f)) for f in sorted(os.listdir(foto)) if f.lower().endswith((".png", ".jpg", ".jpeg"))}
    piccole = {f: cv2.resize(im, None, fx=S, fy=S, interpolation=cv2.INTER_AREA) for f, im in fotos.items()}
    cubi = {f: ripiani(im) for f, im in fotos.items()}
    misure = {}
    for f in sorted(os.listdir(dorsi)):
        if not f.lower().endswith(".png"):
            continue
        t = cv2.imread(os.path.join(dorsi, f)); h, w = t.shape[:2]
        ts = cv2.resize(t, (max(3, int(w * S)), max(3, int(h * S))), interpolation=cv2.INTER_AREA)
        best = (-1, None, None)
        for nf, im in piccole.items():
            if ts.shape[0] >= im.shape[0] or ts.shape[1] >= im.shape[1]:
                continue
            _, mx, _, loc = cv2.minMaxLoc(cv2.matchTemplate(im, ts, cv2.TM_CCOEFF_NORMED))
            if mx > best[0]:
                best = (mx, nf, loc)
        if best[0] < 0.6:
            continue
        cy = best[2][1] / S + h / 2
        fasce = cubi[best[1]]
        dentro = [b - a for a, b in fasce if a - 15 <= cy <= b + 15]
        cubo_px = dentro[0] if dentro else (sorted(b - a for a, b in fasce)[len(fasce) // 2] if fasce else max(h, w) / 0.9)
        k = CUBO / cubo_px
        lung, spess = (w * k, h * k) if w > h else (h * k, w * k)
        lung = min(lung, CUBO - 0.004)
        prof = min(0.31, max(0.09, lung * 0.92))
        misure[f[:-4]] = {"a": round(lung, 3), "s": round(max(0.012, spess), 3), "p": round(prof, 3), "foto": best[1], "q": round(best[0], 2)}
    json.dump(misure, open(os.path.join(QUI, "dorsi", "misure.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=0)
    print(f"{len(misure)} misure")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
