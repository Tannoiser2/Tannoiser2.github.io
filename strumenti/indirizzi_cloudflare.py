#!/usr/bin/env python3
"""Copia del sito per la ludoteca privata: il pulsante Gioca porta alla versione del gioco su Cloudflare
(https://<repository in minuscolo>.<dominio>/) per ogni gioco che vi è già pubblicato; gli altri restano su GitHub.

Uso: python3 strumenti/indirizzi_cloudflare.py SITO COPIA
"""
import json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
QUI = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.environ.setdefault("LUDOTECA_DOMINIO", json.load(open(os.path.join(QUI, "cloudflare.json"))).get("dominio", ""))
import pubblica_cloudflare as pc  # noqa: E402


def main(sito, copia):
    shutil.rmtree(copia, ignore_errors=True)
    shutil.copytree(sito, copia)
    if not (pc.TOKEN and pc.CONTO and pc.DOMINIO):
        return
    progetti = set()
    try:
        progetti = {p["name"] for p in (pc.cf("GET", f"/accounts/{pc.CONTO}/pages/projects")["result"] or [])}
    except SystemExit as e:  # se Cloudflare non risponde, la ludoteca si pubblica lo stesso con i link a GitHub
        print("::warning::Elenco dei progetti Pages non disponibile: " + str(e)[:200])
    # più i giochi serviti da R2 (strumenti/giochi_r2.py), che sono in elenco.json
    import subprocess
    # stessa versione e stessa cartella di giochi_r2.py (con wrangler@3 la lettura falliva in silenzio
    # e quasi tutti i giochi si aprivano da GitHub, che per i repository senza Pages dà 404)
    r = subprocess.run(["npx", "--yes", "wrangler@4", "r2", "object", "get", "ludoteca-giochi/elenco.json", "--pipe", "--remote"],
                       capture_output=True, cwd=QUI, env=dict(os.environ, CI="1"))
    if r.returncode == 0:
        try:
            progetti |= set(json.loads(r.stdout or b"{}").keys())
        except ValueError:
            print("::warning::elenco.json di R2 non leggibile")
    else:
        print("::warning::Non riesco a leggere elenco.json da R2: " + (r.stderr or b"").decode(errors="replace")[-300:])
    f = os.path.join(copia, "giochi.json")
    giochi = json.load(open(f, encoding="utf-8"))
    n = 0
    for g in giochi:
        p = "".join(c if c.isalnum() else "-" for c in g["repo"].lower()).strip("-")
        if p in progetti:
            g["gioca"] = f"https://{p}.{pc.DOMINIO}/"
            n += 1
    json.dump(giochi, open(f, "w", encoding="utf-8"), ensure_ascii=False)
    pc.avviso(f"Ludoteca privata: {n} giochi su {len(giochi)} si aprono dalla versione su Cloudflare.")


if __name__ == "__main__":
    main(*sys.argv[1:3])
