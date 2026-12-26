"""Dorso di scatola ricavato dalla copertina: striscia del titolo ruotata, su fondo del colore della scatola."""
from PIL import Image, ImageFilter, ImageOps, ImageStat
import numpy as np

H_DORSO = 384

def banda_titolo(im):
    """Cerca la fascia orizzontale con più contrasto (di solito il titolo), preferendo la parte alta."""
    w0 = 360
    g = np.asarray(im.convert("L").resize((w0, max(1, round(im.height * w0 / im.width)))), dtype=np.float32)
    h = g.shape[0]
    gx = np.abs(np.diff(g, axis=1))
    # i bordi del testo: tanti salti forti; si guarda la quota di pixel sopra soglia, riga per riga
    righe = (gx > 40).mean(axis=1)
    bh = max(8, int(min(h, w0) * 0.20))
    cs = np.concatenate([[0], np.cumsum(righe)])
    best, y0 = -1, 0
    for y in range(0, h - bh + 1):
        m = (cs[y + bh] - cs[y]) / bh
        c = (y + bh / 2) / h
        s = m * (1.35 - 0.7 * c)                         # in alto vale di più
        if s > best:
            best, y0 = s, y
    # stringe ai bordi del testo in verticale e in orizzontale
    fascia = righe[y0:y0 + bh]
    soglia = fascia.max() * 0.35
    on = np.where(fascia > soglia)[0]
    a, b = (y0 + on[0], y0 + on[-1] + 1) if len(on) else (y0, y0 + bh)
    col = (gx[a:b] > 40).mean(axis=0)
    onc = np.where(col > col.max() * 0.15)[0]
    l, r = (onc[0], onc[-1] + 1) if len(onc) else (0, w0)
    k = im.width / w0
    pad = int((b - a) * 0.25)
    box = (max(0, int((l - pad) * k)), max(0, int((a - pad) * k)), min(im.width, int((r + pad) * k)), min(im.height, int((b + pad) * k)))
    return im.crop(box)

def colore_fondo(im):
    # il colore più comune lungo i bordi della copertina, un po' scurito
    s = im.convert("RGB").resize((64, 64))
    a = np.asarray(s).reshape(-1, 3)
    bordo = np.concatenate([np.asarray(s)[0], np.asarray(s)[-1], np.asarray(s)[:, 0], np.asarray(s)[:, -1]])
    q = (bordo // 32) * 32 + 16
    vals, cnt = np.unique(q, axis=0, return_counts=True)
    c = vals[cnt.argmax()].astype(float) * 0.8
    return tuple(int(x) for x in c)

def dorso(cop_path, a=0.30, s=0.07):
    im = Image.open(cop_path).convert("RGB")
    W = max(24, round(H_DORSO * s / a))
    banda = banda_titolo(im)
    b = np.asarray(banda.resize((48, 48)))
    bordo = np.concatenate([b[0], b[-1], b[:, 0], b[:, -1]])
    fondo = tuple(int(x) for x in np.median(bordo, axis=0))   # il fondo del titolo, così la striscia non si stacca
    out = Image.new("RGB", (W, H_DORSO), fondo)
    # in alto un pezzetto della copertina, come la fascia illustrata di tanti dorsi
    art_h = int(W * 1.25)
    cw = int(im.width * 0.22)
    art = im.crop(((im.width - cw) // 2, int(im.height * 0.35), (im.width + cw) // 2, int(im.height * 0.35) + int(cw * 1.25)))
    out.paste(art.resize((W, art_h), Image.LANCZOS), (0, 0))
    # il titolo ruotato, che si legge dall'alto in basso
    t = banda.rotate(-90, expand=True)
    spazio_w, spazio_h = int(W * 0.9), H_DORSO - art_h - int(W * 0.5)
    k = min(spazio_w / t.width, spazio_h / t.height)
    t = t.resize((max(1, int(t.width * k)), max(1, int(t.height * k))), Image.LANCZOS)
    out.paste(t, ((W - t.width) // 2, art_h + (H_DORSO - art_h - t.height) // 2))
    # filetti chiari ai bordi e leggero rilievo
    arr = np.asarray(out).astype(np.float32)
    x = np.linspace(-1, 1, W)
    luce = 1 - 0.22 * x ** 4
    arr *= luce[None, :, None]
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))
