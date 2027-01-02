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

def trova_titolo(im):
    """Il titolo come blocco di testo grande: gradiente morfologico, soglia, chiusura orizzontale, poi
    il rettangolo più «da titolo» (largo, alto, in alto), unito alle righe vicine (titoli su due righe)."""
    try:
        import cv2
    except ImportError:
        return None
    W0 = 600
    a = np.asarray(im.resize((W0, max(1, round(im.height * W0 / im.width)))))
    H0 = a.shape[0]
    k3 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    grad = np.max([cv2.morphologyEx(np.ascontiguousarray(a[:, :, c]), cv2.MORPH_GRADIENT, k3) for c in range(3)], axis=0)
    _, th = cv2.threshold(grad, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    chiuso = cv2.morphologyEx(th, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (19, 5)))
    chiuso = cv2.morphologyEx(chiuso, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)))
    cont, _ = cv2.findContours(chiuso, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    cand = []
    for c in cont:
        x, y, w, h = cv2.boundingRect(c)
        if h < 0.035 * H0 or w < 0.16 * W0 or w / h < 1.6 or h > 0.45 * H0:
            continue
        pieno = (th[y:y + h, x:x + w] > 0).mean()
        if not 0.12 < pieno < 0.85:
            continue
        cy = (y + h / 2) / H0
        sc = w * h ** 1.4 * (1.45 - 0.9 * cy) * (0.55 if (x <= 2 or x + w >= W0 - 2 or y <= 2 or y + h >= H0 - 2) else 1)
        cand.append([sc, x, y, w, h])
    if not cand:
        return None
    cand.sort(reverse=True)
    _, x, y, w, h = cand[0]
    cambiato = True
    while cambiato:                                       # righe sopra e sotto dello stesso titolo
        cambiato = False
        for _, x2, y2, w2, h2 in cand[1:]:
            if x2 >= x and x2 + w2 <= x + w and y2 >= y and y2 + h2 <= y + h:
                continue
            sovr = min(x + w, x2 + w2) - max(x, x2)
            gap = max(y2 - (y + h), y - (y2 + h2))
            if sovr > 0.45 * min(w, w2) and gap < 0.5 * h and h2 > 0.3 * h and h2 < 2.5 * h:
                nx, ny = min(x, x2), min(y, y2)
                w, h = max(x + w, x2 + w2) - nx, max(y + h, y2 + h2) - ny
                x, y = nx, ny
                cambiato = True
    k = im.width / W0
    px, py = int(w * 0.04) + 3, int(h * 0.08) + 3
    return im.crop((max(0, int((x - px) * k)), max(0, int((y - py) * k)), min(im.width, int((x + w + px) * k)), min(im.height, int((y + h + py) * k))))

_OCR = None
def _parole(t):
    import unicodedata, re
    t = unicodedata.normalize("NFD", str(t).lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    return [w for w in re.split(r"[^a-z0-9]+", t) if w]

def trova_titolo_ocr(im, titolo):
    """Con il riconoscimento del testo (RapidOCR): le scritte che somigliano al titolo del gioco."""
    global _OCR
    try:
        from rapidocr_onnxruntime import RapidOCR
        import difflib
    except ImportError:
        return None
    if _OCR is None:
        _OCR = RapidOCR()
    W0 = 960
    k = im.width / W0
    small = im.resize((W0, max(1, round(im.height / k))))
    res, _ = _OCR(np.asarray(small)[:, :, ::-1])
    if not res:
        return None
    vuote = {"the", "of", "di", "la", "il", "le", "del", "della", "and", "e", "a", "an", "to", "for"}
    chiave = [w for w in _parole(titolo) if w not in vuote and len(w) >= 2] or _parole(titolo)
    scatole = []
    for b, tx, sc in res:
        xs, ys = [p[0] for p in b], [p[1] for p in b]
        x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
        par = _parole(tx)
        somi = max([difflib.SequenceMatcher(None, w, c).ratio() for w in par for c in chiave] + [0])
        tutto = difflib.SequenceMatcher(None, "".join(par), "".join(chiave)).ratio()
        scatole.append({"b": (x0, y0, x1, y1), "h": y1 - y0, "m": max(somi, tutto)})
    buone = [s for s in scatole if s["m"] >= 0.72]
    if buone:
        hmax = max(s["h"] for s in buone)
        buone = [s for s in buone if s["h"] >= 0.45 * hmax]
        # tiene il gruppo attorno alla scritta più grande (le righe del titolo stanno vicine)
        top = max(buone, key=lambda s: s["h"])
        cy = (top["b"][1] + top["b"][3]) / 2
        buone = [s for s in buone if abs((s["b"][1] + s["b"][3]) / 2 - cy) < hmax * 3.2]
    else:                                                 # niente che somigli: la scritta più grande nella parte alta
        alte = [s for s in scatole if s["b"][1] < small.height * 0.65 and (s["b"][2] - s["b"][0]) > W0 * 0.12]
        if not alte:
            return None
        top = max(alte, key=lambda s: s["h"])
        buone = [s for s in alte if abs(s["b"][1] - top["b"][1]) < top["h"] * 0.6 and s["h"] > top["h"] * 0.6]
    # le scritte attaccate al titolo che l'OCR non ha letto bene (lettere stilizzate, spaziate)
    cresci = True
    while cresci:
        cresci = False
        X0 = min(s["b"][0] for s in buone); Y0 = min(s["b"][1] for s in buone)
        X1 = max(s["b"][2] for s in buone); Y1 = max(s["b"][3] for s in buone)
        hm = max(s["h"] for s in buone)
        for s in scatole:
            if s in buone or s["h"] < 0.55 * hm:
                continue
            x0, y0, x1, y1 = s["b"]
            sovr = min(x1, X1) - max(x0, X0)
            gap_v = max(y0 - Y1, Y0 - y1)
            gap_o = max(x0 - X1, X0 - x1)
            if (sovr > 0.3 * min(x1 - x0, X1 - X0) and gap_v < 0.7 * hm) or (gap_v < -0.3 * hm and gap_o < 1.5 * hm):
                buone.append(s); cresci = True
    x0 = min(s["b"][0] for s in buone); y0 = min(s["b"][1] for s in buone)
    x1 = max(s["b"][2] for s in buone); y1 = max(s["b"][3] for s in buone)
    hm = max(s["h"] for s in buone)
    px, py = hm * 0.45 + 6, hm * 0.22 + 4
    return im.crop((max(0, int((x0 - px) * k)), max(0, int((y0 - py) * k)), min(im.width, int((x1 + px) * k)), min(im.height, int((y1 + py) * k))))

def colore_fondo(im):
    # il colore più comune lungo i bordi della copertina, un po' scurito
    s = im.convert("RGB").resize((64, 64))
    a = np.asarray(s).reshape(-1, 3)
    bordo = np.concatenate([np.asarray(s)[0], np.asarray(s)[-1], np.asarray(s)[:, 0], np.asarray(s)[:, -1]])
    q = (bordo // 32) * 32 + 16
    vals, cnt = np.unique(q, axis=0, return_counts=True)
    c = vals[cnt.argmax()].astype(float) * 0.8
    return tuple(int(x) for x in c)

def scritta(titolo, fondo=(40, 32, 26), colore=(243, 213, 143)):
    """Il titolo scritto a mano libera, per le copertine senza titolo."""
    from PIL import ImageDraw, ImageFont
    f = None
    for nome in ("/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf"):
        try: f = ImageFont.truetype(nome, 120); break
        except OSError: pass
    f = f or ImageFont.load_default()
    x0, y0, x1, y1 = ImageDraw.Draw(Image.new("RGB", (1, 1))).textbbox((0, 0), titolo.upper(), font=f)
    im = Image.new("RGB", (x1 - x0 + 80, y1 - y0 + 60), fondo)
    ImageDraw.Draw(im).text((40 - x0, 30 - y0), titolo.upper(), font=f, fill=colore)
    return im

def dorso(cop_path, a=0.30, s=0.07, titolo="", ritaglio=None):
    """ritaglio (facoltativo, da dorsi/ritagli.json): {"box": [x0, y0, x1, y1]} in frazioni della copertina
    per il riquadro del titolo, oppure {"scritta": true} per scrivere il titolo quando la copertina non lo ha."""
    im = Image.open(cop_path).convert("RGB")
    W = max(24, round(H_DORSO * s / a))
    if ritaglio and ritaglio.get("box"):
        x0, y0, x1, y1 = ritaglio["box"]
        banda = im.crop((int(x0 * im.width), int(y0 * im.height), int(x1 * im.width), int(y1 * im.height)))
    elif ritaglio and ritaglio.get("scritta"):
        banda = scritta(titolo, colore_fondo(im))
    else:
        banda = (trova_titolo_ocr(im, titolo) if titolo else None) or banda_titolo(im)
    b = np.asarray(banda.resize((48, 48)))
    bordo = np.concatenate([b[0], b[-1], b[:, 0], b[:, -1]])
    fondo = tuple(int(x) for x in np.median(bordo, axis=0))   # il fondo del titolo, così la striscia non si stacca
    out = Image.new("RGB", (W, H_DORSO), fondo)
    # in alto un pezzetto della copertina, come la fascia illustrata di tanti dorsi
    art_h = int(min(W * 1.2, H_DORSO * 0.22))
    cw = int(im.width * 0.22)
    ya = int(im.height * 0.55)
    art = im.crop(((im.width - cw) // 2, ya, (im.width + cw) // 2, min(im.height, ya + int(cw * 1.25))))
    out.paste(art.resize((W, art_h), Image.LANCZOS), (0, 0))
    # il titolo ruotato, che si legge dall'alto in basso
    t = banda.rotate(-90, expand=True)
    spazio_w, spazio_h = int(W * 0.86), H_DORSO - art_h - 24
    k = min(spazio_w / t.width, spazio_h / t.height)
    t = t.resize((max(1, int(t.width * k)), max(1, int(t.height * k))), Image.LANCZOS)
    out.paste(t, ((W - t.width) // 2, art_h + (H_DORSO - art_h - t.height) // 2))
    # filetti chiari ai bordi e leggero rilievo
    arr = np.asarray(out).astype(np.float32)
    x = np.linspace(-1, 1, W)
    luce = 1 - 0.22 * x ** 4
    arr *= luce[None, :, None]
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))
