// La ludoteca come stanza in 3D: due pareti ad angolo con librerie Kallax piene di scatole, un tavolo col panno
// verde al centro. Le scatole sono i dorsi veri (dorsi/indice.json); i giochi senza foto del dorso ne hanno uno
// disegnato. Seguono i filtri della pagina: a ogni cambio le scatole si ridispongono, raggruppate e con le targhette.
// Un tocco su una scatola la tira fuori e apre la scheda; un secondo tocco avvia il gioco.
import * as THREE from "three";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";

// misure di un Kallax 4x4 (metri): 147 x 147 x 39, cubi da 33,5
const CUBO = 0.335, FO = 0.04, PI = 0.0167, PROF = 0.39, LATO = 4 * CUBO + 2 * FO + 3 * PI;
const ALTA = 0.30, PICCOLA = 0.16;

let L, box, renderer, scena, camera, ctrl, stanzaW = 5, stanzaD = 5;
const unita = [], scatole = [], perRepo = new Map(), decor = [], targhe = [];
let scelta = null, sullaTavola = null, volo = null, tavolo;
const tl = new THREE.TextureLoader();

export function avvia(contenitore, api) {
  L = api; box = contenitore;
  renderer = new THREE.WebGLRenderer({antialias: true});
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  box.querySelector(".tela").appendChild(renderer.domElement);
  scena = new THREE.Scene();
  scena.background = new THREE.Color(0x221b15);
  camera = new THREE.PerspectiveCamera(50, 1, 0.05, 40);
  ctrl = new OrbitControls(camera, renderer.domElement);
  ctrl.enableDamping = true; ctrl.dampingFactor = 0.08;
  ctrl.minDistance = 0.25; ctrl.maxDistance = 7; ctrl.maxPolarAngle = Math.PI * 0.53;
  ctrl.touches = {ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN};
  luci();
  fetch("dorsi/indice.json", {cache: "no-cache"}).then(r => r.ok ? r.json() : []).catch(() => []).then(indice => {
    creaScatole(indice);
    const n = impacca(gruppiCorrenti(true), true).cubi;      // quante librerie servono con tutti i giochi
    costruisciStanza(Math.max(4, Math.ceil(n / 16)));
    inserti(n);
    disponi(true);
    inquadra();
  });
  new ResizeObserver(adatta).observe(box);
  adatta();
  eventi();
  addEventListener("ludo:mostra", () => { disponi(false); if (unita.length) vistaGenerale(); });
  addEventListener("stanza:generale", () => { if (scelta) chiudi(); if (unita.length) vistaGenerale(); });
  let prima = performance.now();
  (function giro(t) {
    requestAnimationFrame(giro);
    if (!box.offsetParent) return;                      // vista non visibile: niente disegno
    const dt = Math.min(0.05, (t - prima) / 1000); prima = t;
    anima(dt);
    ctrl.update();
    tieniDentro();
    renderer.render(scena, camera);
  })(prima);
}

function adatta() {
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}

function luci() {
  scena.add(new THREE.HemisphereLight(0xfff2df, 0x3b3025, 0.75));
  const sole = new THREE.DirectionalLight(0xffe6c4, 0.85);
  sole.position.set(4, 5, 5); scena.add(sole);
  const lampada = new THREE.PointLight(0xffd9a8, 0.9, 9, 1.6);
  lampada.position.set(2.6, 2.5, 2.6); scena.add(lampada);
}

// ---------- stanza, librerie, tavolo ----------
function tex(w, h, disegna, rip) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  disegna(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (rip) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rip[0], rip[1]); }
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}

function costruisciStanza(n) {
  // si riempie prima la parete di fronte e poi quella di sinistra, partendo sempre dall'angolo
  const sx = Math.min(Math.floor(n / 2), 3), fr = n - sx;
  stanzaD = Math.max(4.2, 0.55 + sx * (LATO + 0.03) + 1.6);
  stanzaW = Math.max(4.2, 0.55 + fr * (LATO + 0.03) + 1.2);
  const bianco = new THREE.MeshStandardMaterial({color: 0xf3f1ec, roughness: 0.75});
  for (let i = 0; i < fr; i++) {
    const g = kallax(bianco); g.position.set(0.55 + i * (LATO + 0.03), 0, 0); scena.add(g); unita.push(g);
  }
  for (let i = 0; i < sx; i++) {
    const g = kallax(bianco); g.rotation.y = Math.PI / 2;
    g.position.set(0, 0, 0.55 + i * (LATO + 0.03) + LATO); scena.add(g); unita.push(g);
  }
  // pavimento a listoni, pareti chiare con battiscopa
  const parquet = tex(1024, 512, (c, w, h) => {
    const righe = 8, alto = h / righe;
    for (let y = 0; y < righe; y++) {
      const o = ((y * 389) % 1024);
      for (let x = -1; x < 2; x++) {
        const v = 168 + ((x + 2) * 7 + y * 13) % 5 * 7;
        c.fillStyle = `rgb(${v + 18},${v - 22},${v - 70})`;
        c.fillRect(x * 1024 + o, y * alto, 1024, alto);
        for (let k = 0; k < 10; k++) {
          c.strokeStyle = `rgba(110,70,30,${0.05 + (k % 3) * 0.03})`; c.lineWidth = 1.2;
          c.beginPath(); c.moveTo(x * 1024 + o, y * alto + 4 + k * 6); c.bezierCurveTo(x * 1024 + o + 300, y * alto + 2 + k * 6, x * 1024 + o + 700, y * alto + 9 + k * 6, x * 1024 + o + 1024, y * alto + 5 + k * 6); c.stroke();
        }
        c.fillStyle = "rgba(60,35,15,.5)"; c.fillRect(x * 1024 + o, y * alto, 2, alto);
      }
      c.fillStyle = "rgba(60,35,15,.45)"; c.fillRect(0, y * alto, w, 2);
    }
  }, [stanzaW / 2.4, stanzaD / 0.9]);
  const pav = new THREE.Mesh(new THREE.PlaneGeometry(stanzaW, stanzaD), new THREE.MeshStandardMaterial({map: parquet, roughness: 0.6}));
  pav.rotation.x = -Math.PI / 2; pav.position.set(stanzaW / 2, 0, stanzaD / 2); scena.add(pav);
  const muro = new THREE.MeshStandardMaterial({color: 0xe7ded0, roughness: 0.95});
  const p1 = new THREE.Mesh(new THREE.PlaneGeometry(stanzaW, 2.8), muro); p1.position.set(stanzaW / 2, 1.4, 0); scena.add(p1);
  const p2 = new THREE.Mesh(new THREE.PlaneGeometry(stanzaD, 2.8), muro); p2.rotation.y = Math.PI / 2; p2.position.set(0, 1.4, stanzaD / 2); scena.add(p2);
  const bat = new THREE.MeshStandardMaterial({color: 0xd9d2c4, roughness: 0.6});
  const b1 = new THREE.Mesh(new THREE.BoxGeometry(stanzaW, 0.08, 0.012), bat); b1.position.set(stanzaW / 2, 0.04, 0.006); scena.add(b1);
  const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.08, stanzaD), bat); b2.position.set(0.006, 0.04, stanzaD / 2); scena.add(b2);
  // il tavolo col panno verde
  tavolo = new THREE.Group();
  const legno = new THREE.MeshStandardMaterial({color: 0x8a5a33, roughness: 0.5});
  const panno = new THREE.MeshStandardMaterial({color: 0x2f7a4c, roughness: 1});
  const piano = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.05, 0.95), legno); piano.position.y = 0.74; tavolo.add(piano);
  const verde = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.012, 0.83), panno); verde.position.y = 0.768; tavolo.add(verde);
  for (const [x, z] of [[-0.66, -0.4], [0.66, -0.4], [-0.66, 0.4], [0.66, 0.4]]) {
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.07), legno); g.position.set(x, 0.36, z); tavolo.add(g);
  }
  tavolo.position.set(stanzaW * 0.56, 0, stanzaD * 0.56);
  tavolo.rotation.y = -Math.PI / 4;
  scena.add(tavolo);
}

function kallax(mat) {
  const pezzi = [], add = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); pezzi.push(g); };
  add(FO, LATO, PROF, FO / 2, LATO / 2, PROF / 2);
  add(FO, LATO, PROF, LATO - FO / 2, LATO / 2, PROF / 2);
  add(LATO, FO, PROF, LATO / 2, FO / 2, PROF / 2);
  add(LATO, FO, PROF, LATO / 2, LATO - FO / 2, PROF / 2);
  for (let i = 1; i < 4; i++) {
    const p = FO + i * CUBO + (i - 1) * PI + PI / 2;
    add(PI, LATO - 2 * FO, PROF, p, LATO / 2, PROF / 2);
    add(LATO - 2 * FO, PI, PROF, LATO / 2, p, PROF / 2);
  }
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(pezzi), mat));
  return g;
}

// ante e cassetti (rovere chiaro) nei cubi che restano vuoti con tutti i giochi al loro posto
function inserti(usati) {
  const rovere = new THREE.MeshStandardMaterial({color: 0xd9bf98, roughness: 0.7});
  const pomo = new THREE.MeshStandardMaterial({color: 0xbfb7aa, roughness: 0.3, metalness: 0.6});
  for (let i = usati; i < unita.length * 16; i++) {
    const c = cuboLocale(i), u = unita[c.u], cassetti = i % 3 === 1;
    const n = cassetti ? 2 : 1, h = (CUBO - 0.004 * (n + 1)) / n;
    for (let k = 0; k < n; k++) {
      const a = new THREE.Mesh(new THREE.BoxGeometry(CUBO - 0.006, h, 0.018), rovere);
      a.position.set(c.x + CUBO / 2, c.y + 0.004 + h / 2 + k * (h + 0.004), PROF - 0.01); u.add(a);
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.009, 12, 8), pomo);
      p.position.set(cassetti ? c.x + CUBO / 2 : c.x + CUBO - 0.04, a.position.y, PROF + 0.004); u.add(p);
    }
  }
}

// ---------- scatole ----------
function dorsoDisegnato(titolo, tinta) {
  return tex(128, 512, (c, w, h) => {
    const gr = c.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, `hsl(${tinta},35%,14%)`); gr.addColorStop(0.5, `hsl(${tinta},42%,26%)`); gr.addColorStop(1, `hsl(${tinta},35%,14%)`);
    c.fillStyle = gr; c.fillRect(0, 0, w, h);
    c.fillStyle = "#d9b25f"; c.fillRect(0, 18, w, 4); c.fillRect(0, h - 22, w, 4);
    c.save(); c.translate(w / 2, h / 2); c.rotate(Math.PI / 2);
    let fs = 44; c.font = `700 ${fs}px Georgia, serif`;
    while (c.measureText(titolo).width > h - 70 && fs > 18) { fs -= 2; c.font = `700 ${fs}px Georgia, serif`; }
    c.fillStyle = "#f3e3b8"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(titolo, 0, 2);
    c.restore();
  });
}

function scatola(info, gioco) {
  const piccola = /piccol/i.test(info.nome || "");
  const piatta = info.w > info.h;
  const H = piccola ? PICCOLA : ALTA;
  let geo, dims;
  if (piatta) {                                         // scatola coricata: il dorso è orizzontale
    const Lg = Math.min(0.32, CUBO - 0.01), T = THREE.MathUtils.clamp(Lg * info.h / info.w, 0.035, 0.14);
    dims = {L: Lg, T, D: 0.31}; geo = new THREE.BoxGeometry(Lg, T, 0.31);
  } else {
    const T = THREE.MathUtils.clamp(H * info.w / info.h, 0.018, 0.15);
    dims = {L: T, T: H, D: piccola ? 0.13 : 0.30}; geo = new THREE.BoxGeometry(T, H, dims.D);
  }
  const fianco = new THREE.MeshStandardMaterial({color: info.colore || 0x555555, roughness: 0.8});
  const dorso = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.65});
  if (info.file) {
    tl.load("dorsi/" + info.file, t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; dorso.map = t; dorso.needsUpdate = true; });
  } else dorso.map = info.tex;
  const m = new THREE.Mesh(geo, [fianco, fianco, fianco, fianco, dorso, fianco]);
  m.userData = {gioco, nome: info.nome, piatta, dims, tgt: new THREE.Vector3(), fuori: 0, visibile: true};
  scatole.push(m);
  return m;
}

function creaScatole(indice) {
  const giochi = L.tutti(), perR = new Map(giochi.map(g => [g.repo, g]));
  for (const d of indice) {
    const g = d.repo && perR.get(d.repo);
    const m = scatola(d, g || null);
    if (g) {
      if (!perRepo.has(g.repo)) perRepo.set(g.repo, []);
      // la scatola base prima delle espansioni
      const base = !d.nome.includes(" - ") || /base$/i.test(d.nome);
      base ? perRepo.get(g.repo).unshift(m) : perRepo.get(g.repo).push(m);
    } else decor.push(m);
  }
  for (const g of giochi) if (!perRepo.has(g.repo)) {
    const tinta = [...g.repo].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
    perRepo.set(g.repo, [scatola({nome: g.titolo, w: 0.07, h: ALTA, colore: `hsl(${tinta},35%,18%)`, tex: dorsoDisegnato(g.titolo, tinta)}, g)]);
  }
  decor.sort((a, b) => a.userData.nome.localeCompare(b.userData.nome, "it"));
}

// ---------- disposizione negli scaffali ----------
function gruppiCorrenti(tutto) {
  const s = tutto ? {elenco: L.gruppiTutti(), filtri: false} : L.stato3d();
  const out = s.elenco.map(gr => ({t: gr.t, box: gr.giochi.flatMap(g => perRepo.get(g.repo) || [])}));
  if (!s.filtri && decor.length) out.push({t: "Non ancora digitali", box: decor});
  return out;
}

function impacca(gruppi) {
  const posti = [], cartelli = [];
  let cubo = 0, x = 0, y = 0, tipo = null;            // tipo: "in piedi" o "pile" nel cubo corrente
  const nuovo = () => { cubo++; x = 0; y = 0; tipo = null; };
  for (const gr of gruppi) {
    if (!gr.box.length) continue;
    if (tipo) nuovo();
    cartelli.push({cubo, t: gr.t});
    for (const m of gr.box) {
      const d = m.userData.dims;
      if (m.userData.piatta) {
        if (tipo === "piedi" || y + d.T > CUBO - 0.01) nuovo();
        posti.push({m, cubo, x: CUBO / 2, y: y + d.T / 2, d}); y += d.T + 0.002; tipo = "pile";
      } else {
        if (tipo === "pile" || x + d.L > CUBO - 0.006) nuovo();
        posti.push({m, cubo, x: x + d.L / 2, y: d.T / 2, d}); x += d.L + 0.002; tipo = "piedi";
      }
    }
  }
  return {posti, cartelli, cubi: cubo + (tipo ? 1 : 0)};
}

function cuboLocale(i) {                                // cubo i -> libreria, angolo in basso a sinistra (locale)
  const u = Math.floor(i / 16), k = i % 16, r = 3 - Math.floor(k / 4), c = k % 4;
  return {u, x: FO + c * (CUBO + PI), y: FO + r * (CUBO + PI)};
}

function disponi(subito) {
  if (!unita.length) return;
  const {posti, cartelli} = impacca(gruppiCorrenti(false));
  const usate = new Set();
  for (const p of posti) {
    const c = cuboLocale(p.cubo);
    const u = unita[c.u];
    if (!u) continue;
    const m = p.m;
    if (m.parent !== u) u.attach(m);
    m.userData.tgt.set(c.x + p.x, c.y + p.y, PROF - 0.012 - p.d.D / 2);
    m.userData.visibile = true;
    m.rotation.set(0, 0, 0);
    if (subito || !m.visible) m.position.copy(m.userData.tgt);
    m.visible = true;
    usate.add(m);
  }
  for (const m of scatole) if (!usate.has(m)) { m.visible = false; m.userData.visibile = false; }
  if (scelta && !scelta.visible) chiudi();
  // targhette d'ottone sotto il primo cubo di ogni gruppo
  targhe.forEach(t => t.removeFromParent()); targhe.length = 0;
  for (const c of cartelli) {
    const q = cuboLocale(c.cubo), u = unita[q.u];
    if (!u) continue;
    const t = targa(c.t);
    t.position.set(q.x + CUBO / 2, q.y - 0.006, PROF + 0.004);
    u.add(t); targhe.push(t);
  }
}

function targa(testo) {
  const t = tex(512, 80, (c, w, h) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, "#f2d88e"); g.addColorStop(0.5, "#c9993d"); g.addColorStop(1, "#9c7326");
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    c.strokeStyle = "#6f5018"; c.lineWidth = 6; c.strokeRect(3, 3, w - 6, h - 6);
    let fs = 44; c.font = `700 ${fs}px Georgia, serif`;
    while (c.measureText(testo).width > w - 40 && fs > 20) { fs -= 2; c.font = `700 ${fs}px Georgia, serif`; }
    c.fillStyle = "#2b1a06"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(testo, w / 2, h / 2 + 2);
  });
  return new THREE.Mesh(new THREE.PlaneGeometry(0.27, 0.042), new THREE.MeshStandardMaterial({map: t, roughness: 0.35, metalness: 0.4}));
}

// ---------- movimento ----------
function anima(dt) {
  const k = 1 - Math.exp(-dt * 9);
  for (const m of scatole) {
    if (!m.visible) continue;
    const t = m.userData.tgt;
    const fuori = m === scelta ? (m.userData.piatta ? 0.1 : 0.12) : 0;
    m.userData.fuori += (fuori - m.userData.fuori) * k;
    m.position.x += (t.x - m.position.x) * k;
    m.position.y += (t.y - m.position.y) * k;
    m.position.z += (t.z + m.userData.fuori - m.position.z) * k;
  }
  if (volo) {
    volo.t = Math.min(1, volo.t + dt * 1.6);
    const e = volo.t * volo.t * (3 - 2 * volo.t);
    camera.position.lerpVectors(volo.c0, volo.c1, e);
    ctrl.target.lerpVectors(volo.t0, volo.t1, e);
    if (volo.t >= 1) volo = null;
  }
}

function tieniDentro() {
  const p = camera.position, t = ctrl.target;
  p.x = THREE.MathUtils.clamp(p.x, 0.5, stanzaW + 1.5); p.z = THREE.MathUtils.clamp(p.z, 0.5, stanzaD + 1.5); p.y = THREE.MathUtils.clamp(p.y, 0.15, 2.7);
  t.x = THREE.MathUtils.clamp(t.x, 0.1, stanzaW); t.z = THREE.MathUtils.clamp(t.z, 0.1, stanzaD); t.y = THREE.MathUtils.clamp(t.y, 0.1, 2);
}

function inquadra() {
  if (camera.aspect < 1) camera.position.set(stanzaW * 1.05, 2.1, stanzaD * 1.05);
  else camera.position.set(stanzaW * 0.78, 1.6, stanzaD * 0.78);
  ctrl.target.set(stanzaW * 0.28, 0.85, stanzaD * 0.28);
  ctrl.update();
}

function vistaGenerale() {                              // dopo un filtro: si guardano le scatole rimaste
  const vis = scatole.filter(m => m.visible), w = new THREE.Vector3();
  const box3 = new THREE.Box3();
  vis.forEach(m => { m.updateWorldMatrix(true, false); box3.expandByPoint(m.getWorldPosition(w)); });
  let t1, c1;
  if (vis.length && vis.length < scatole.length * 0.8) {
    t1 = box3.getCenter(new THREE.Vector3()); t1.y = Math.max(0.6, t1.y);
    const r = Math.max(0.8, box3.getSize(new THREE.Vector3()).length() / 2);
    const dir = new THREE.Vector3(1, 0.35, 1).normalize();
    c1 = t1.clone().addScaledVector(dir, r * 1.7 / Math.min(1, camera.aspect));
  } else {
    t1 = new THREE.Vector3(stanzaW * 0.28, 0.85, stanzaD * 0.28);
    c1 = camera.aspect < 1 ? new THREE.Vector3(stanzaW * 1.05, 2.1, stanzaD * 1.05) : new THREE.Vector3(stanzaW * 0.78, 1.6, stanzaD * 0.78);
  }
  volo = {t: 0, c0: camera.position.clone(), t0: ctrl.target.clone(), c1, t1};
}

function vola(m) {
  const w = new THREE.Vector3(); m.getWorldPosition(w);
  const n = new THREE.Vector3(0, 0, 1).applyQuaternion(m.parent.getWorldQuaternion(new THREE.Quaternion()));
  volo = {t: 0, c0: camera.position.clone(), t0: ctrl.target.clone(),
          t1: w.clone().add(new THREE.Vector3(0, camera.aspect < 1 ? -0.1 : 0, 0)),
          c1: w.clone().addScaledVector(n, camera.aspect < 1 ? 0.95 / Math.max(0.55, camera.aspect) : 0.95).add(new THREE.Vector3(0, 0.12, 0))};
}

// ---------- tocchi e scheda ----------
function eventi() {
  const tela = renderer.domElement, ray = new THREE.Raycaster(), v = new THREE.Vector2();
  let giu = null;
  tela.addEventListener("pointerdown", e => { giu = {x: e.clientX, y: e.clientY, t: performance.now()}; volo = null; });
  tela.addEventListener("pointerup", e => {
    if (!giu || Math.hypot(e.clientX - giu.x, e.clientY - giu.y) > 7 || performance.now() - giu.t > 600) return;
    const r = tela.getBoundingClientRect();
    v.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(v, camera);
    const hit = ray.intersectObjects(scatole.filter(m => m.visible), false)[0];
    if (!hit) return;
    const m = hit.object;
    if (m === scelta && m.userData.gioco) { location.href = m.userData.gioco.gioca; return; }
    scegli(m);
  });
  box.querySelector(".scheda3d").addEventListener("click", e => {
    if (e.target.closest("[data-chiudi]")) chiudi();
  });
  addEventListener("keydown", e => { if (e.key === "Escape" && scelta) chiudi(); });
}

function scegli(m) {
  scelta = m; vola(m);
  const g = m.userData.gioco, s = box.querySelector(".scheda3d");
  s.innerHTML = g ? `${g.img ? `<img src="${L.esc(g.img)}" alt="">` : ""}<div class="tx">
      <h3>${L.esc(g.titolo)}</h3><p class="orig">${L.esc(g.sottotitolo || "")}</p>${L.facts(g.bgg)}
      <p class="ds">${L.esc(g.descrizione || "")}</p>
      <div class="az"><a class="gioca" href="${L.esc(g.gioca)}">Gioca</a>${g.bgg ? `<a href="${L.esc(g.bgg.url)}" target="_blank" rel="noopener">BGG</a>` : ""}<button type="button" data-chiudi>Rimetti a posto</button></div>
      <p class="nota">Tocca di nuovo la scatola per giocare.</p></div>`
    : `<div class="tx"><h3>${L.esc(m.userData.nome)}</h3><p class="ds">Questo gioco è sulla tua libreria, ma non è ancora nella ludoteca digitale.</p>
      <div class="az"><button type="button" data-chiudi>Rimetti a posto</button></div></div>`;
  s.classList.add("aperta");
  copertinaSulTavolo(g);
}

function chiudi() {
  scelta = null;
  box.querySelector(".scheda3d").classList.remove("aperta");
  copertinaSulTavolo(null);
}

function copertinaSulTavolo(g) {
  if (sullaTavola) { sullaTavola.removeFromParent(); sullaTavola = null; }
  if (!g || !g.img || !tavolo) return;
  const mat = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.55});
  const lato = new THREE.MeshStandardMaterial({color: 0x2a2018, roughness: 0.8});
  const r = (g.h && g.w) ? g.h / g.w : 1, W = 0.3, D = Math.min(0.42, W * r);
  sullaTavola = new THREE.Mesh(new THREE.BoxGeometry(W, 0.07, D), [lato, lato, mat, lato, lato, lato]);
  sullaTavola.position.set(0, 0.81, 0.05); sullaTavola.rotation.y = 0.25;
  tl.load(g.img, t => { t.colorSpace = THREE.SRGBColorSpace; mat.map = t; mat.needsUpdate = true; });
  tavolo.add(sullaTavola);
}
