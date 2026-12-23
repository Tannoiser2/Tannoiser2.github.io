// La ludoteca come stanza in 3D: due pareti ad angolo con librerie Kallax piene di scatole, un tavolo col panno
// verde al centro. Le scatole sono i dorsi veri (dorsi/indice.json); i giochi senza foto del dorso ne hanno uno
// disegnato. Seguono i filtri della pagina: a ogni cambio le scatole si ridispongono, raggruppate e con le targhette.
// Un tocco su una scatola la tira fuori e apre la scheda; un secondo tocco avvia il gioco.
import * as THREE from "three";
import {OrbitControls} from "three/addons/controls/OrbitControls.js";
import {mergeGeometries} from "three/addons/utils/BufferGeometryUtils.js";
import {GLTFLoader} from "three/addons/loaders/GLTFLoader.js";
import {MeshoptDecoder} from "three/addons/libs/meshopt_decoder.module.js";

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
  renderer.toneMappingExposure = 1.12;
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
    costruisciStanza();                                  // tante librerie quante ne servono con tutti i giochi
    // le decorazioni si spargono su tutte le librerie invece di finire tutte in fondo
    const tutti = gruppiCorrenti(true);
    const fine = impacca(tutti).ultimo;
    cubi.forEach((c, i) => { if (riservato(i) || i >= fine) decoro(c, i); });
    disponi(true);
    inquadra();
  });
  new ResizeObserver(adatta).observe(box);
  adatta();
  eventi();
  addEventListener("ludo:mostra", () => { disponi(false); if (unita.length) vistaGenerale(); });
  addEventListener("stanza:generale", () => { if (unita.length) vistaGenerale(true); });
  let prima = performance.now();
  (function giro(t) {
    requestAnimationFrame(giro);
    if (!box.clientWidth) return;                       // vista non visibile: niente disegno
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

// La parete è componibile, come da IKEA: in basso un Kallax a terra alto 3 cubi (4 o 2 colonne), sopra moduli 2x2
// appesi al muro (da 1,56 a 2,33 m). Qualche cubo della fila a terra ha ante, cassetti o cesti; fra una campata e
// l'altra un tratto di parete con quadri appesi.
const largh = col => col * CUBO + 2 * FO + (col - 1) * PI;
const altez = righe => righe * CUBO + 2 * FO + (righe - 1) * PI;
const SOSPESO = 1.56, Q = 0.62;                          // Q: tratto di parete con i quadri
const cubi = [];                                        // i cubi delle scatole, in ordine di riempimento
let PASSO = 32;                                         // un cubo ogni PASSO resta a una pianta
const riservato = i => i % PASSO === PASSO - 5;
const inserto = (c, k) => (c + k) % 3 === 0;            // cubi a terra chiusi da ante o cassetti
const largCampata = col => col === 4 ? 2 * largh(2) + 0.01 : largh(2);

function cubiVirtuali(fronte, sinistra) {              // gli stessi cubi di costruisciStanza, senza costruire niente
  const out = []; let k = 0;
  for (const col of [...fronte, ...sinistra].filter(x => x !== "q")) {
    for (let q = 0; q < col * 2; q++) out.push({});
    for (let q = 0; q < (col === 4 ? 2 : 1); q++) out.push({tipo: "piano"});
    for (let r = 2; r >= 0; r--) for (let q = 0; q < col; q++) if (!(r === 0 && inserto(q, k))) out.push({});
    k++;
  }
  return out;
}
function composizione() {                               // si aggiungono librerie finché le scatole ci stanno davvero
  const fronte = [4, "q", 4], sinistra = ["q"], tutti = gruppiCorrenti(true);
  let k = 0;
  for (let giri = 0; giri < 40; giri++) {
    const v = cubiVirtuali(fronte, sinistra);
    cubi.length = 0; cubi.push(...v);
    const manca = impacca(tutti).ultimo - v.length;
    if (manca <= 0) break;
    (k++ % 2 ? fronte : sinistra).push(manca <= 11 ? 2 : 4);
  }
  cubi.length = 0;
  if (sinistra[0] === "q" && sinistra.length > 2) sinistra.push(sinistra.shift());   // i quadri non proprio nell'angolo
  return {fronte, sinistra};
}

function costruisciStanza() {
  const {fronte, sinistra} = composizione();
  const lung = l => 0.45 + l.reduce((a, x) => a + (x === "q" ? Q : largCampata(x) + 0.03), 0);
  stanzaW = Math.max(4.2, lung(fronte) + 1.3);
  stanzaD = Math.max(4.2, lung(sinistra) + 1.3);
  const bianco = new THREE.MeshStandardMaterial({color: 0xf3f1ec, roughness: 0.75});
  const campate = [];
  const campata = (col, k) => {                         // un gruppo nello spazio locale della campata
    const g = new THREE.Group(), terra = kallax(bianco, col, 3), sopra = [];
    g.add(terra);
    for (let i = 0; i < col / 2; i++) {
      const s = kallax(bianco, 2, 2); s.position.set(i * (largh(2) + 0.01), SOSPESO, 0); g.add(s); sopra.push(s);
    }
    if (col === 2) terra.position.x = 0; else terra.position.x = (largCampata(4) - largh(4)) / 2;
    return {g, col, terra, sopra, k};
  };
  let a = 0.45, k = 0;
  for (const x of fronte) {                            // parete di fronte: dall'angolo verso destra
    if (x === "q") { quadri(new THREE.Vector3(a + Q / 2, 0, 0.001), 0, k ? k - 1 : k); a += Q; continue; }
    const c = campata(x, k++); c.g.position.set(a, 0, 0); scena.add(c.g); campate.push(c); a += largCampata(x) + 0.03;
    c.muro = "f"; c.fine = a;
  }
  const sx = [];
  a = 0.45; const k0 = k;
  for (const x of sinistra) {                          // parete di sinistra: dall'angolo verso chi guarda
    if (x === "q") { quadri(new THREE.Vector3(0.001, 0, a + Q / 2), Math.PI / 2, k > k0 ? k - 1 : k); a += Q; continue; }
    const c = campata(x, k++); c.g.rotation.y = Math.PI / 2; c.g.position.set(0, 0, a + largCampata(x)); scena.add(c.g);
    sx.push(c); a += largCampata(x) + 0.03; c.muro = "s"; c.fine = a;
  }
  campate.push(...sx);                                  // a sinistra dall'angolo verso chi guarda: i cubi avanzati restano in fondo
  campate.forEach((c, n) => {
    unita.push(c.g);
    for (let r = 1; r >= 0; r--) for (const s of c.sopra) for (let q = 0; q < 2; q++)
      cubi.push({g: s, x: FO + q * (CUBO + PI), y: FO + r * (CUBO + PI), b: n});
    // sopra il mobile a terra, sotto quelli appesi: pile di scatole (la piantina sta all'altro capo)
    const W0 = c.terra.userData.W, H0 = c.terra.userData.H;
    const xs = c.col === 4 ? [0.4, 0.82] : [n % 2 ? 0.4 : 0.04];
    for (const x of xs) cubi.push({g: c.terra, x, y: H0, tipo: "piano", b: n});
    for (let r = 2; r >= 0; r--) for (let q = 0; q < c.col; q++) {
      if (r === 0 && inserto(q, c.k)) continue;
      cubi.push({g: c.terra, x: FO + q * (CUBO + PI), y: FO + r * (CUBO + PI), b: n});
    }
    base(c);
  });
  rampicanti(campate);
  tutteCampate = campate;
  // piante grandi a terra, in fondo a ciascuna parete (si spostano quando i filtri tolgono librerie)
  for (const muro of ["f", "s"]) {
    const g = new THREE.Group(); scena.add(g);
    piantaVera(g, 0, 0, 0, 1.5, 0.75, muro === "f" ? 0 : 1, true);
    piantaTerra[muro] = g;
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
  const soff = new THREE.Mesh(new THREE.PlaneGeometry(stanzaW, stanzaD), new THREE.MeshStandardMaterial({color: 0xf1ece3, emissive: 0x4a443a, roughness: 1}));
  soff.rotation.x = Math.PI / 2; soff.position.set(stanzaW / 2, 2.8, stanzaD / 2); scena.add(soff);
  const bat = new THREE.MeshStandardMaterial({color: 0xd9d2c4, roughness: 0.6});
  const b1 = new THREE.Mesh(new THREE.BoxGeometry(stanzaW, 0.08, 0.012), bat); b1.position.set(stanzaW / 2, 0.04, 0.006); scena.add(b1);
  const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.08, stanzaD), bat); b2.position.set(0.006, 0.04, stanzaD / 2); scena.add(b2);
  // tappeto e tavolo col panno verde
  const tappeto = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.1), new THREE.MeshStandardMaterial({roughness: 1, map: tex(512, 360, (c, w, h) => {
    c.fillStyle = "#7a2f24"; c.fillRect(0, 0, w, h);
    c.strokeStyle = "#d9b25f"; c.lineWidth = 8; c.strokeRect(18, 18, w - 36, h - 36);
    c.strokeStyle = "#3b1a14"; c.lineWidth = 14; c.strokeRect(40, 40, w - 80, h - 80);
    c.fillStyle = "#a8543a"; for (let i = 0; i < 9; i++) { c.beginPath(); c.arc(w / 2, h / 2, 20 + i * 14, 0, Math.PI * 2); c.lineWidth = 3; c.strokeStyle = i % 2 ? "#d9b25f" : "#3b1a14"; c.stroke(); }
  })}));
  tappeto.rotation.x = -Math.PI / 2;
  tavolo = new THREE.Group();
  const legno = new THREE.MeshStandardMaterial({color: 0x8a5a33, roughness: 0.5});
  const panno = new THREE.MeshStandardMaterial({color: 0x2f7a4c, roughness: 1});
  const piano = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 1.2), legno); piano.position.y = 0.74; tavolo.add(piano);
  const verde = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.012, 1.08), panno); verde.position.y = 0.768; tavolo.add(verde);
  for (const [x, z] of [[-0.53, -0.53], [0.53, -0.53], [-0.53, 0.53], [0.53, 0.53]]) {
    const g = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.72, 0.07), legno); g.position.set(x, 0.36, z); tavolo.add(g);
  }
  tappeto.position.y = 0.004; tavolo.add(tappeto);
  tavolo.position.set(Math.min(stanzaW * 0.5, 2.6), 0, Math.min(stanzaD * 0.5, 2.6));
  tavolo.rotation.y = Math.PI / 4;                      // il lato lungo verso chi guarda dall'ingresso
  scena.add(tavolo);
}

function kallax(mat, col, righe) {
  const W = largh(col), H = altez(righe), pezzi = [], add = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); pezzi.push(g); };
  add(FO, H, PROF, FO / 2, H / 2, PROF / 2);
  add(FO, H, PROF, W - FO / 2, H / 2, PROF / 2);
  add(W, FO, PROF, W / 2, FO / 2, PROF / 2);
  add(W, FO, PROF, W / 2, H - FO / 2, PROF / 2);
  for (let i = 1; i < col; i++) add(PI, H - 2 * FO, PROF, FO + i * CUBO + (i - 1) * PI + PI / 2, H / 2, PROF / 2);
  for (let i = 1; i < righe; i++) add(W - 2 * FO, PI, PROF, W / 2, FO + i * CUBO + (i - 1) * PI + PI / 2, PROF / 2);
  const g = new THREE.Group();
  g.add(new THREE.Mesh(mergeGeometries(pezzi), mat));
  g.userData.W = W; g.userData.H = H;
  return g;
}

const rovere = () => new THREE.MeshStandardMaterial({color: 0xd9bf98, roughness: 0.7});
function base(c) {                                      // a terra: ante, cassetti o cesti in qualche cubo
  const mat = rovere(), pomo = new THREE.MeshStandardMaterial({color: 0xbfb7aa, roughness: 0.3, metalness: 0.6});
  const cesto = new THREE.MeshStandardMaterial({color: 0xb08a55, roughness: 0.95});
  for (let q = 0; q < c.col; q++) {
    if (!inserto(q, c.k)) continue;
    const x = FO + q * (CUBO + PI), tipo = (q + c.k * 2) % 3;
    if (tipo === 2) {                                   // cesto intrecciato
      const b = new THREE.Mesh(new THREE.BoxGeometry(CUBO - 0.03, CUBO - 0.06, PROF - 0.06), cesto);
      b.position.set(x + CUBO / 2, FO + (CUBO - 0.06) / 2, PROF / 2); c.terra.add(b);
      continue;
    }
    const n = tipo === 1 ? 2 : 1, h = (CUBO - 0.004 * (n + 1)) / n;
    for (let k = 0; k < n; k++) {
      const a = new THREE.Mesh(new THREE.BoxGeometry(CUBO - 0.006, h, 0.018), mat);
      a.position.set(x + CUBO / 2, FO + 0.004 + h / 2 + k * (h + 0.004), PROF - 0.01); c.terra.add(a);
      const p = new THREE.Mesh(new THREE.SphereGeometry(0.009, 12, 8), pomo);
      p.position.set(n === 2 ? x + CUBO / 2 : (q % 2 ? x + 0.04 : x + CUBO - 0.04), a.position.y, PROF + 0.004); c.terra.add(p);
    }
  }
}

// quadri appesi nei tratti di parete libera: le copertine dei giochi in cornice
let nQuadri = 0, tutteCampate = [];
const tratti = [], piantaTerra = {};
function quadri(centro, rot, accanto) {
  const off = nQuadri++ * 3;
  const giochi = L.tutti().filter(g => g.img);
  const g = new THREE.Group(); g.position.copy(centro); g.rotation.y = rot; scena.add(g);
  tratti.push({g, accanto});
  const cornice = new THREE.MeshStandardMaterial({color: 0x2b1d12, roughness: 0.5});
  const posti = [[0, 1.75, 0.44, 0.54], [0, 1.12, 0.36, 0.44]];
  posti.forEach(([x, y, w, h], i) => {
    const gioco = giochi.length ? giochi[((off + i) * 37 + 11) % giochi.length] : null;
    const f = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), cornice); f.position.set(x, y, 0.015); g.add(f);
    const pp = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.06, h - 0.06), new THREE.MeshStandardMaterial({color: 0xf4efe4, roughness: 0.9}));
    pp.position.set(x, y, 0.031); g.add(pp);
    const quadro = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.6});
    const im = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.12, h - 0.12), quadro); im.position.set(x, y, 0.032); g.add(im);
    if (gioco) tl.load(gioco.img, t => { t.colorSpace = THREE.SRGBColorSpace; t.center.set(0.5, 0.5);
      const ri = t.image.width / t.image.height, rq = (w - 0.12) / (h - 0.12);
      if (ri > rq) t.repeat.set(rq / ri, 1); else t.repeat.set(1, ri / rq);
      quadro.map = t; quadro.needsUpdate = true; });
  });
}

// piante vere (modelli 3D CC0 di Poly Haven, in piante/): alcune hanno già il vaso, alle altre se ne dà uno
const PIANTE = [                                       // parti: per i modelli che sono una fila di piante, quale tenere
  {f: "potted_plant_02"}, {f: "calathea_orbifolia_01", parti: ["_01_a"], vaso: 0xe9e4da},
  {f: "anthurium_botany_01", parti: ["_01_b"], vaso: 0x2f3438}, {f: "potted_plant_04"},
  {f: "fern_02", parti: ["_02_b"], vaso: 0xb8613d}, {f: "pachira_aquatica_01", parti: ["bark_b", "leaves_b"], vaso: 0xd8d2c6},
];
const GRANDI = [{f: "potted_plant_01"}, {f: "pachira_aquatica_01", parti: ["bark_d", "leaves_d"], vaso: 0xd9d3c7}];
const caricatore = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), modelli = new Map();
function modello(f) {
  if (!modelli.has(f)) modelli.set(f, new Promise(ok => caricatore.load(`piante/${f}.glb`, g => {
    g.scene.traverse(o => { if (o.isMesh) { o.material.side = THREE.DoubleSide; if (o.material.alphaTest === 0 && o.material.transparent) { o.material.alphaTest = 0.5; o.material.transparent = false; } } });
    ok(g.scene);
  }, undefined, () => ok(null))));
  return modelli.get(f);
}
function vasoNuovo(colore, r, h) {                      // vaso liscio di ceramica opaca con la terra
  const pr = [[0, 0], [r * 0.78, 0], [r * 0.8, 0.02 * h], [r, h * 0.93], [r * 1.04, h * 0.95], [r * 1.04, h], [r * 0.95, h], [r * 0.93, h * 0.94]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.LatheGeometry(pr, 40), new THREE.MeshStandardMaterial({color: colore, roughness: 0.8, side: THREE.DoubleSide})));
  const terra = new THREE.Mesh(new THREE.CircleGeometry(r * 0.93, 32), new THREE.MeshStandardMaterial({color: 0x3a2a1c, roughness: 1}));
  terra.rotation.x = -Math.PI / 2; terra.position.y = h * 0.9; g.add(terra);
  return g;
}
// una pianta nel punto (x, y, z) del gruppo, entro alto x largo (m); n sceglie quale
function piantaVera(gr, x, y, z, alto, largo, n, grande) {
  const tipo = grande ? GRANDI[n % 2] : PIANTE[n % PIANTE.length];
  const posto = new THREE.Group(); posto.position.set(x, y, z); posto.rotation.y = n * 1.7; gr.add(posto);
  modello(tipo.f).then(sc => {
    if (!sc) return;
    const p = sc.clone(true);
    if (tipo.parti) p.children.slice().forEach(o => { if (!tipo.parti.some(x => o.name.endsWith(x))) p.remove(o); });
    const b = new THREE.Box3().setFromObject(p), d = b.getSize(new THREE.Vector3());
    const vh = tipo.vaso ? (grande ? 0.32 : alto * 0.34) : 0, vr = grande ? 0.16 : Math.min(largo * 0.4, vh * 0.62);
    const s = Math.min((alto - vh * 0.9) / d.y, (grande ? 0.95 : largo * (tipo.vaso ? 1.5 : 1)) / Math.max(d.x, d.z));
    p.scale.setScalar(s);
    p.position.set(-(b.min.x + d.x / 2) * s, -b.min.y * s + vh * 0.9, -(b.min.z + d.z / 2) * s);
    posto.add(p);
    if (tipo.vaso) posto.add(vasoNuovo(tipo.vaso, vr, vh));
  });
}
function decoro(c, i) {                                 // nei cubi senza giochi: una pianta
  piantaVera(c.g, c.x + CUBO / 2, c.y, PROF / 2 + 0.02, CUBO - 0.03, CUBO - 0.04, i);
}

// piante ricadenti sopra le librerie, con i tralci giù lungo i fianchi
function rampicanti(campate) {                          // sopra i moduli appesi, tralci giù lungo i fianchi
  // foglie a cuore come un pothos, ognuna di un verde un po' diverso
  const foglia = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.55, side: THREE.DoubleSide});
  const cuore = new THREE.Shape();
  cuore.moveTo(0, 0); cuore.bezierCurveTo(0.022, 0.006, 0.03, 0.03, 0.016, 0.045); cuore.bezierCurveTo(0.01, 0.052, 0.003, 0.05, 0, 0.06);
  cuore.bezierCurveTo(-0.003, 0.05, -0.01, 0.052, -0.016, 0.045); cuore.bezierCurveTo(-0.03, 0.03, -0.022, 0.006, 0, 0);
  const geo = new THREE.ShapeGeometry(cuore, 6); geo.translate(0, -0.03, 0);
  const verdi = [0x3f7a35, 0x4f8f3c, 0x5e9c46, 0x2f6a2e, 0x6aa84f, 0x8fbf5a].map(c => new THREE.Color(c));
  campate.forEach((c, n) => {
    // sul ripiano a terra, sotto i moduli appesi, una piantina
    if (n % 2 === 0) piantaVera(c.terra, c.terra.userData.W - 0.18, c.terra.userData.H, PROF / 2, SOSPESO - c.terra.userData.H - 0.03, 0.3, n + 1);
    if (n % 2 && n !== campate.length - 1) return;       // i rampicanti solo su metà delle campate
    const m = n % 2 ? c.sopra[c.sopra.length - 1] : c.sopra[0];
    const W = m.userData.W, Hm = m.userData.H, lato = n % 2 ? 1 : 0;
    const vx = lato ? W - 0.1 : 0.1;
    piantaVera(m, vx, Hm, PROF / 2, 0.42, 0.34, n + 5);
    const foglie = [];
    for (const [tz, lun] of [[PROF * 0.8, 1.0 + (n % 3) * 0.2], [PROF * 0.45, 0.75], [PROF * 1.02, 0.55], [PROF * 0.62, 0.35]]) {
      for (let k = 0; k < 46 * lun; k++) {
        const t = k / (46 * lun), y = Hm + 0.08 - t * lun * 1.05;
        const x = (lato ? W + 0.015 : -0.015) + Math.sin(t * 9 + tz * 7) * 0.012 * (lato ? 1 : -1);
        foglie.push([x, y, tz + Math.sin(t * 5) * 0.03, t]);
      }
      for (let k = 0; k < 12; k++) foglie.push([vx + (lato ? 1 : -1) * k * 0.009, Hm + 0.09 - k * 0.002, tz, 0]);
    }
    const inst = new THREE.InstancedMesh(geo, foglia, foglie.length);
    const o = new THREE.Object3D();
    foglie.forEach(([x, y, z, t], k) => {
      o.position.set(x, y, z); o.rotation.set(Math.PI + Math.sin(k * 1.3) * 0.6, k * 0.9, Math.sin(k * 2.1) * 0.7); o.scale.setScalar(0.9 + (k % 5) * 0.08 - t * 0.25);
      o.updateMatrix(); inst.setMatrixAt(k, o.matrix); inst.setColorAt(k, verdi[(k * 7) % verdi.length]);
    });
    m.add(inst);
  });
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
  // misure vere dalle foto della libreria (a = altezza o lunghezza, s = spessore, p = profondità, in metri)
  const piatta = info.w > info.h;
  let geo, dims;
  const a = info.a || (/piccol/i.test(info.nome || "") ? PICCOLA : ALTA);
  const sp = info.s || THREE.MathUtils.clamp(a * Math.min(info.w, info.h) / Math.max(info.w, info.h), 0.018, 0.15);
  const p = info.p || Math.min(0.30, Math.max(0.1, a * 0.92));
  if (piatta) {                                         // scatola coricata: il dorso è orizzontale
    dims = {L: a, T: sp, D: p}; geo = new THREE.BoxGeometry(a, sp, p);
  } else {
    dims = {L: sp, T: a, D: p}; geo = new THREE.BoxGeometry(sp, a, p);
  }
  const fianco = new THREE.MeshStandardMaterial({color: info.colore || 0x555555, roughness: 0.8});
  const dorso = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.65});
  if (info.file) {
    tl.load("dorsi/" + info.file, t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; dorso.map = t; dorso.needsUpdate = true; });
  } else dorso.map = info.tex;
  // la copertina sulle facce grandi: i fianchi se sta in piedi, sopra e sotto se è coricata
  let cop = fianco;
  if (gioco && gioco.img) {
    cop = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.6});
    tl.load(gioco.img, t => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      if (piatta) { t.center.set(0.5, 0.5); t.rotation = -Math.PI / 2; }   // ruotata di 90 gradi in senso orario
      cop.map = t; cop.needsUpdate = true; });
  }
  const facce = piatta ? [fianco, fianco, cop, cop, dorso, fianco] : [cop, cop, fianco, fianco, dorso, fianco];
  const m = new THREE.Mesh(geo, facce);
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

// un cubo su cinque, e i ripiani sopra i mobili a terra, tengono le scatole coricate una sull'altra
const pila = i => (cubi[i] && cubi[i].tipo === "piano") || i % 5 === 3;
const altoPila = i => cubi[i] && cubi[i].tipo === "piano" ? 0.36 : CUBO - 0.01;

function impacca(gruppi) {
  const posti = [], cartelli = [];
  let cubo = 0, x = 0, y = 0, tipo = null;            // tipo: "piedi" o "pile" nel cubo corrente
  while (riservato(cubo)) cubo++;
  const nuovo = () => { cubo++; while (riservato(cubo)) cubo++; x = 0; y = 0; tipo = null; };
  for (const gr of gruppi) {
    if (!gr.box.length) continue;
    if (tipo) nuovo();
    cartelli.push({cubo, t: gr.t});
    for (const m of gr.box) {
      const d = m.userData.dims, piatta = m.userData.piatta;
      for (let giri = 0; giri < 50; giri++) {
        if (piatta || pila(cubo)) {                     // coricata: larga quanto la sua altezza, alta quanto lo spessore
          const w = piatta ? d.L : d.T, h = piatta ? d.T : d.L;
          if (tipo === "piedi" || (tipo && y + h > altoPila(cubo))) { nuovo(); continue; }
          const sposta = ((posti.length * 37) % 7 - 3) * 0.004;   // un po' di disordine
          posti.push({m, cubo, x: Math.max(w / 2, Math.min(CUBO - w / 2, CUBO / 2 + sposta)), y: y + h / 2, d, rot: piatta ? 0 : Math.PI / 2});
          y += h + 0.002; tipo = "pile";
        } else {
          if (tipo === "pile" || (tipo && x + d.L > CUBO - 0.006)) { nuovo(); continue; }
          posti.push({m, cubo, x: x + d.L / 2, y: d.T / 2, d, rot: 0}); x += d.L + 0.002; tipo = "piedi";
        }
        break;
      }
    }
  }
  const usati = cubo + (tipo ? 1 : 0);
  return {posti, cartelli, cubi: usati - Math.floor(usati / PASSO), ultimo: usati};
}

function cuboLocale(i) {                                // cubo i -> libreria e angolo in basso a sinistra (locale)
  const c = cubi[i];
  return c ? {g: c.g, x: c.x, y: c.y} : {g: null, x: 0, y: 0};
}

function disponi(subito) {
  if (!unita.length) return;
  const {posti, cartelli} = impacca(gruppiCorrenti(false));
  const usate = new Set();
  for (const p of posti) {
    const c = cuboLocale(p.cubo);
    const u = c.g;
    if (!u) continue;
    const m = p.m;
    if (m.parent !== u) u.attach(m);
    m.userData.tgt.set(c.x + p.x, c.y + p.y, PROF - 0.012 - p.d.D / 2);
    m.userData.visibile = true;
    m.rotation.set(0, 0, p.rot);
    if (subito || !m.visible) m.position.copy(m.userData.tgt);
    m.visible = true;
    usate.add(m);
  }
  for (const m of scatole) if (!usate.has(m)) { m.visible = false; m.userData.visibile = false; }
  // con i filtri restano solo le librerie che servono: le altre, e i loro quadri, spariscono
  const filtri = L.stato3d().filtri;
  let ultima = tutteCampate.length - 1;
  if (filtri) ultima = posti.reduce((a, p) => Math.max(a, cubi[p.cubo] ? cubi[p.cubo].b : 0), 0);
  tutteCampate.forEach((c, n) => { c.g.visible = n <= ultima; });
  tratti.forEach(t => { t.g.visible = t.accanto <= ultima; });
  for (const muro of ["f", "s"]) {                      // la pianta grande segue l'ultima libreria della parete
    const ult = tutteCampate.filter((c, n) => c.muro === muro && n <= ultima).pop(), g = piantaTerra[muro];
    if (!g) continue;
    g.visible = !!ult;
    if (ult) g.position.set(muro === "f" ? ult.fine + 0.3 : 0.32, 0, muro === "f" ? 0.32 : ult.fine + 0.3);
  }
  if (scelta && !scelta.visible) chiudi();
  // targhette d'ottone sotto il primo cubo di ogni gruppo
  targhe.forEach(t => t.removeFromParent()); targhe.length = 0;
  for (const c of cartelli) {
    const q = cuboLocale(c.cubo), u = q.g;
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
  else camera.position.set(stanzaW * 0.8, 1.75, stanzaD * 0.8);
  ctrl.target.set(stanzaW * 0.28, 0.85, stanzaD * 0.28);
  ctrl.update();
}

function vistaGenerale(intera) {                        // dopo un filtro: si guardano le scatole rimaste
  const vis = scatole.filter(m => m.visible), w = new THREE.Vector3();
  const box3 = new THREE.Box3();
  vis.forEach(m => { m.parent.updateWorldMatrix(true, false); box3.expandByPoint(m.parent.localToWorld(w.copy(m.userData.tgt))); });   // dove stanno andando
  let t1, c1;
  if (!intera && vis.length && vis.length < scatole.length * 0.8) {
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
  // telecomando (lo chiama index.html): frecce da una scatola alla vicina sullo schermo, OK per aprire e giocare
  window.STANZA3D = {
    muovi(dx, dy) {
      const vis = scatole.filter(m => m.visible), w = new THREE.Vector3(), pos = m => { m.getWorldPosition(w).project(camera); return {x: w.x, y: -w.y, z: w.z}; };
      if (!vis.length) return;
      let migliore = null, punti = Infinity;
      if (!scelta) {                                    // la prima: quella più al centro dello schermo
        for (const m of vis) { const p = pos(m); if (p.z > 1) continue; const d = Math.hypot(p.x, p.y); if (d < punti) { punti = d; migliore = m; } }
      } else {
        const o = pos(scelta);
        for (const m of vis) {
          if (m === scelta) continue;
          const p = pos(m); if (p.z > 1) continue;
          const lungo = (p.x - o.x) * dx + (p.y - o.y) * dy, largo = Math.abs((p.x - o.x) * dy) + Math.abs((p.y - o.y) * dx);
          if (lungo <= 0.002) continue;
          const d = lungo + largo * 3;
          if (d < punti) { punti = d; migliore = m; }
        }
      }
      if (migliore) scegli(migliore);
    },
    ok() { if (scelta && scelta.userData.gioco) location.href = scelta.userData.gioco.gioca; else this.muovi(0, 0); },
    indietro() { if (scelta) { chiudi(); return true; } return false; },
  };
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

let sullaTavola2 = null;
function copertinaSulTavolo(g) {                       // la scatola e, se c'è, una foto del gioco in tavola (da BGG)
  [sullaTavola, sullaTavola2].forEach(o => o && o.removeFromParent());
  sullaTavola = sullaTavola2 = null;
  if (!g || !tavolo) return;
  if (g.img) {
    const mat = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.55});
    const lato = new THREE.MeshStandardMaterial({color: 0x2a2018, roughness: 0.8});
    const r = (g.h && g.w) ? g.h / g.w : 1, W = 0.3, D = Math.min(0.42, W * r);
    sullaTavola = new THREE.Mesh(new THREE.BoxGeometry(W, 0.07, D), [lato, lato, mat, lato, lato, lato]);
    sullaTavola.position.set(g.tavolo ? 0.3 : 0, 0.81, g.tavolo ? 0.3 : 0.05); sullaTavola.rotation.y = 0.25;
    tl.load(g.img, t => { t.colorSpace = THREE.SRGBColorSpace; mat.map = t; mat.needsUpdate = true; });
    tavolo.add(sullaTavola);
  }
  if (g.tavolo) {                                       // la foto stesa sul panno, come una plancia
    const mat = new THREE.MeshStandardMaterial({color: 0xffffff, roughness: 0.7});
    sullaTavola2 = new THREE.Mesh(new THREE.BoxGeometry(1, 0.006, 1), [mat, mat, mat, mat, mat, mat]);
    sullaTavola2.position.set(-0.12, 0.778, -0.14); sullaTavola2.rotation.y = -0.06;
    sullaTavola2.scale.set(0.8, 1, 0.55);
    tl.load(g.tavolo, t => {
      t.colorSpace = THREE.SRGBColorSpace; mat.map = t; mat.needsUpdate = true;
      const r = t.image.height / t.image.width;           // misure della foto: al massimo 0,85 x 0,66 m
      let w = 0.8, d = w * r; if (d > 0.62) { d = 0.62; w = d / r; }
      sullaTavola2.scale.set(w, 1, d);
    });
    tavolo.add(sullaTavola2);
  }
}
