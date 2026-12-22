#!/usr/bin/env python3
"""Piante vere (modelli 3D gratuiti CC0 di Poly Haven) per la stanza 3D della ludoteca.

Dopo lo scarico, ogni modello va compresso in piante/<id>.glb (usato dalla stanza 3D):
  npx @gltf-transform/cli optimize <id>_1k.gltf piante/<id>.glb --texture-compress webp --texture-size 512
Scarica in piante/<id>/ i modelli glTF a 1k delle piante d'appartamento di Poly Haven e scrive piante/indice.json.
Uso: python3 strumenti/piante.py [ID ...]   (senza ID: elenca le piante disponibili e ne scarica fino a 8)
"""
import json, os, sys, urllib.request

QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEST = os.path.join(QUI, "piante")
UA = {"User-Agent": "ludoteca"}


def leggi(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def main(scelti):
    tutte = json.loads(leggi("https://api.polyhaven.com/assets?type=models"))
    piante = {k: v for k, v in tutte.items()
              if "plants" in v.get("categories", []) or any(t in k for t in ("plant", "pothos", "fern", "ficus", "cactus", "monstera"))}
    for k, v in sorted(piante.items()):
        print(f"  {k}: {v.get('name')} | {','.join(v.get('categories', []))} | {','.join(v.get('tags', [])[:8])}")
    if not scelti:
        casa = [k for k, v in piante.items() if any(t in (" ".join(v.get("tags", [])) + k) for t in ("pot", "indoor", "house", "vase"))]
        scelti = sorted(casa)[:8]
    os.makedirs(DEST, exist_ok=True)
    indice = []
    for k in scelti:
        f = json.loads(leggi(f"https://api.polyhaven.com/files/{k}"))
        g = f.get("gltf", {}).get("1k", {}).get("gltf")
        if not g:
            print(f"{k}: niente glTF 1k"); continue
        cart = os.path.join(DEST, k); os.makedirs(cart, exist_ok=True)
        nome = os.path.basename(g["url"])
        open(os.path.join(cart, nome), "wb").write(leggi(g["url"]))
        for rel, inc in (g.get("include") or {}).items():
            p = os.path.join(cart, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
            open(p, "wb").write(leggi(inc["url"]))
        mb = sum(os.path.getsize(os.path.join(r, x)) for r, _, fs in os.walk(cart) for x in fs) / 1e6
        print(f"ok {k}: {mb:.1f} MB")
        indice.append({"id": k, "nome": tutte[k].get("name", k), "gltf": f"piante/{k}/{nome}", "tags": tutte[k].get("tags", [])})
    json.dump(indice, open(os.path.join(DEST, "indice.json"), "w"), indent=1)


if __name__ == "__main__":
    main(sys.argv[1:])
