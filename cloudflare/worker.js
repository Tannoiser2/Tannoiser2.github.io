// Ludoteca privata su ludoteca-digitale.com — il Worker davanti a tutto il dominio.
//
// 1. Giochi: serve da R2 i giochi caricati da strumenti/giochi_r2.py (<gioco>.<dominio>, file <gioco>/<percorso>);
//    un sottodominio che non è su R2 (Ghouls, Arcana, la ludoteca su Pages) passa oltre, al suo sito.
// 2. Chi entra in quale gioco: davanti c'è Cloudflare Access (email e codice). Le email di cloudflare.json →
//    "accessi" entrano ovunque; quelle accettate dalle richieste solo nei giochi che il proprietario ha scelto.
// 3. Richieste di ingresso: <dominio>/richiesta è pubblica (Access la lascia passare) e raccoglie le richieste;
//    <dominio>/richieste è la pagina del proprietario per accettarle o rifiutarle. Accettare aggiorna subito
//    la regola «Ammessi dalle richieste» dell'applicazione Access «Ludoteca».
//
// Dati nel contenitore R2: elenco.json (giochi), _accessi/richieste.json, _accessi/ammessi.json.
// Variabili (wrangler.toml, scritte da giochi_r2.py): DOMINIO, CONTO, PROPRIETARIO, LIBERI, AUTH_DOMAIN.
// Segreto: CF_TOKEN (la chiave Cloudflare, per aggiornare Access).

const TIPI = {
  html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css",
  json: "application/json", wasm: "application/wasm", pck: "application/octet-stream", png: "image/png",
  jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", svg: "image/svg+xml", ico: "image/x-icon",
  ogg: "audio/ogg", mp3: "audio/mpeg", wav: "audio/wav", woff2: "font/woff2", ttf: "font/ttf", txt: "text/plain",
};
const R_RICHIESTE = "_accessi/richieste.json", R_AMMESSI = "_accessi/ammessi.json";
const NOME_APP = "Ludoteca", NOME_REGOLA = "Ammessi dalle richieste";
const MAX_ATTESA = 300;

let elenco = null, letto = 0, chiavi = null, chiaviLette = 0, ammessiCache = null, ammessiLetti = 0;

async function giochi(env) {
  if (!elenco || Date.now() - letto > 60000) {
    const o = await env.GIOCHI.get("elenco.json");
    elenco = o ? await o.json() : {};
    letto = Date.now();
  }
  return elenco;
}
async function leggiJSON(env, k, vuoto) {
  const o = await env.GIOCHI.get(k);
  if (!o) return vuoto;
  try { return await o.json(); } catch (e) { return vuoto; }
}
async function scriviJSON(env, k, v) {
  await env.GIOCHI.put(k, JSON.stringify(v), {httpMetadata: {contentType: "application/json"}});
}
async function ammessi(env) {
  if (!ammessiCache || Date.now() - ammessiLetti > 30000) {
    ammessiCache = await leggiJSON(env, R_AMMESSI, {});
    ammessiLetti = Date.now();
  }
  return ammessiCache;
}

// ---------- identità: il gettone firmato che Access mette su ogni richiesta ----------
function b64url(s) {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), c => c.charCodeAt(0));
}
function cookie(req, nome) {
  const m = (req.headers.get("cookie") || "").match(new RegExp("(?:^|;\\s*)" + nome + "=([^;]+)"));
  return m ? m[1] : null;
}
async function emailVerificata(req, env) {
  const jwt = req.headers.get("cf-access-jwt-assertion") || cookie(req, "CF_Authorization");
  if (!jwt || !env.AUTH_DOMAIN) return null;
  const parti = jwt.split(".");
  if (parti.length !== 3) return null;
  let testa, corpo;
  try {
    testa = JSON.parse(new TextDecoder().decode(b64url(parti[0])));
    corpo = JSON.parse(new TextDecoder().decode(b64url(parti[1])));
  } catch (e) { return null; }
  if (!corpo.exp || corpo.exp * 1000 < Date.now()) return null;
  if (String(corpo.iss || "") !== "https://" + env.AUTH_DOMAIN) return null;
  if (!chiavi || Date.now() - chiaviLette > 3600000) {
    const r = await fetch(`https://${env.AUTH_DOMAIN}/cdn-cgi/access/certs`);
    chiavi = (await r.json()).keys || [];
    chiaviLette = Date.now();
  }
  const jwk = chiavi.find(k => k.kid === testa.kid);
  if (!jwk) return null;
  const k = await crypto.subtle.importKey("jwk", jwk, {name: "RSASSA-PKCS1-v1_5", hash: "SHA-256"}, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", k, b64url(parti[2]),
                                        new TextEncoder().encode(parti[0] + "." + parti[1]));
  return ok && corpo.email ? String(corpo.email).toLowerCase() : null;
}
const liberi = env => { try { return JSON.parse(env.LIBERI || "[]").map(e => e.toLowerCase()); } catch (e) { return []; } };
const proprietario = env => String(env.PROPRIETARIO || "").toLowerCase();

// ---------- Access: la regola con le email accettate ----------
async function cfApi(env, metodo, percorso, dati) {
  const r = await fetch("https://api.cloudflare.com/client/v4" + percorso, {
    method: metodo, body: dati ? JSON.stringify(dati) : undefined,
    headers: {"Authorization": "Bearer " + env.CF_TOKEN, "Content-Type": "application/json"}});
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`Cloudflare ${metodo} ${percorso}: ${r.status} ${JSON.stringify(j.errors || j).slice(0, 300)}`);
  return j;
}
async function aggiornaAccess(env, amm) {
  if (!env.CF_TOKEN) throw new Error("manca la chiave CF_TOKEN nel Worker");
  const base = `/accounts/${env.CONTO}/access/apps`;
  const app = (await cfApi(env, "GET", base)).result.find(a => a.name === NOME_APP);
  if (!app) throw new Error("applicazione Access «Ludoteca» non trovata");
  const regole = (await cfApi(env, "GET", `${base}/${app.id}/policies`)).result;
  const mia = regole.find(p => p.name === NOME_REGOLA);
  const email = Object.keys(amm).sort();
  if (!email.length) {
    if (mia) await cfApi(env, "DELETE", `${base}/${app.id}/policies/${mia.id}`);
    return;
  }
  const regola = {name: NOME_REGOLA, decision: "allow", precedence: mia ? mia.precedence : Math.max(1, ...regole.map(p => p.precedence || 1)) + 1,
                  include: email.map(e => ({email: {email: e}}))};
  if (mia) await cfApi(env, "PUT", `${base}/${app.id}/policies/${mia.id}`, regola);
  else await cfApi(env, "POST", `${base}/${app.id}/policies`, regola);
}

// ---------- risposte ----------
const json = (v, status = 200) => new Response(JSON.stringify(v), {status, headers: {"content-type": "application/json; charset=utf-8", "cache-control": "no-store"}});
const html = (t, status = 200) => new Response(t, {status, headers: {"content-type": "text/html; charset=utf-8", "cache-control": "no-store"}});
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const emailValida = e => /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}\.[a-z]{2,}$/i.test(e);

const STILE = `<meta name="viewport" content="width=device-width,initial-scale=1">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,600;9..144,700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
<style>
:root{--bg:#f3eee4;--paper:#fbf8f2;--ink:#1f1a14;--muted:#6b6256;--line:#ddd3c2;--accent:#b8442c;--accent-ink:#fff;--ok:#1f7a5a;--ok-bg:#dff1e8}
@media (prefers-color-scheme:dark){:root{--bg:#16130f;--paper:#201c17;--ink:#f1ebe0;--muted:#a89e8f;--line:#3a332a;--accent:#e0694d;--accent-ink:#1a120d;--ok:#6fd4a8;--ok-bg:#173328}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif}
.wrap{max-width:860px;margin:0 auto;padding:32px 16px 64px}
h1{font-family:Fraunces,Georgia,serif;font-size:clamp(28px,6vw,40px);line-height:1.1;margin:0 0 8px}
h2{font-family:Fraunces,Georgia,serif;font-size:22px;margin:32px 0 12px}
p.lede{color:var(--muted);margin:0 0 24px}
.box{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:18px;margin:0 0 14px}
label{display:block;font-weight:600;font-size:14px;margin:12px 0 4px}
input[type=text],input[type=email],textarea{width:100%;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--ink)}
textarea{min-height:90px;resize:vertical}
button{font:inherit;font-weight:600;border:0;border-radius:10px;padding:10px 16px;cursor:pointer;background:var(--accent);color:var(--accent-ink)}
button.sec{background:var(--bg);color:var(--ink);border:1px solid var(--line)}
button:disabled{opacity:.5;cursor:default}
.giochi{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:4px 14px;max-height:280px;overflow:auto;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--bg);margin-top:6px}
.giochi label{display:flex;gap:8px;align-items:flex-start;font-weight:400;margin:3px 0;min-width:0}
.giochi input{margin-top:4px;flex:0 0 auto}
.row{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}
.msg{margin-top:12px;font-weight:600}
.ok{color:var(--ok)}.err{color:var(--accent)}
.muted{color:var(--muted);font-size:14px}
.chi{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.chi b{font-size:17px}
.tutti{display:flex;gap:16px;flex-wrap:wrap;margin-top:8px}
.tutti label{display:flex;gap:6px;align-items:center;font-weight:500;margin:0}
.nascosto{position:absolute;left:-9999px}
a{color:var(--accent)}
</style>`;

// slug di un repository come in strumenti/giochi_r2.py e costruisci.py
const JS_COMUNE = `
const slug = r => r.toLowerCase().replace(/[^a-z0-9]/g, "-").replace(/^-+|-+$/g, "");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let GIOCHI = [];
const caricaGiochi = () => fetch("https://tannoiser2.github.io/giochi.json").then(r => r.json())
  .then(g => { GIOCHI = g.map(x => ({slug: slug(x.repo), titolo: x.titolo})).sort((a, b) => a.titolo.localeCompare(b.titolo, "it")); })
  .catch(() => { GIOCHI = []; });
const titolo = s => (GIOCHI.find(g => g.slug === s) || {}).titolo || s;
const caselle = (nome, scelti) => GIOCHI.map(g => '<label><input type="checkbox" name="' + nome + '" value="' + g.slug + '"' + (scelti.includes(g.slug) ? " checked" : "") + '><span>' + esc(g.titolo) + '</span></label>').join("");
`;

function paginaRichiesta() {
  return html(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Chiedi di entrare · La ludoteca digitale</title>${STILE}</head><body><div class="wrap">
<h1>Chiedi di entrare nella ludoteca</h1>
<p class="lede">La ludoteca digitale è privata. Lascia il tuo nome e la tua email: se la richiesta viene accettata, potrai entrare scrivendo la tua email nella pagina d'ingresso e il codice che ti arriverà per posta.</p>
<form class="box" id="f">
  <label for="nome">Nome</label><input type="text" id="nome" maxlength="80" required>
  <label for="email">Email</label><input type="email" id="email" maxlength="200" required>
  <label for="messaggio">Messaggio (facoltativo)</label><textarea id="messaggio" maxlength="1000" placeholder="Chi sei, come conosci la ludoteca…"></textarea>
  <label>Giochi che ti interessano (facoltativo)</label><div class="giochi" id="giochi"><span class="muted">Carico l'elenco…</span></div>
  <input class="nascosto" type="text" id="sito" tabindex="-1" autocomplete="off" aria-hidden="true">
  <div class="row"><button type="submit" id="invia">Invia la richiesta</button></div>
  <p class="msg" id="esito" role="status"></p>
</form>
<h2>Hai già chiesto?</h2>
<form class="box" id="s">
  <label for="email2">La tua email</label><input type="email" id="email2" maxlength="200" required>
  <div class="row"><button type="submit" class="sec">Controlla</button></div>
  <p class="msg" id="esito2" role="status"></p>
</form>
<p class="muted">Sei già ammesso? <a href="/">Entra nella ludoteca</a>.</p>
</div><script>${JS_COMUNE}
caricaGiochi().then(() => { document.getElementById("giochi").innerHTML = GIOCHI.length ? caselle("g", []) : '<span class="muted">Elenco non disponibile: scrivilo nel messaggio.</span>'; });
const manda = d => fetch(location.pathname, {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(d)}).then(r => r.json());
document.getElementById("f").addEventListener("submit", e => {
  e.preventDefault();
  const b = document.getElementById("invia"), o = document.getElementById("esito");
  b.disabled = true; o.className = "msg"; o.textContent = "Invio…";
  manda({azione: "invia", nome: nome.value, email: email.value, messaggio: messaggio.value, sito: sito.value,
         giochi: [...document.querySelectorAll('input[name=g]:checked')].map(i => i.value)})
    .then(r => { o.className = "msg " + (r.ok ? "ok" : "err"); o.textContent = r.testo; if (r.ok) e.target.reset(); })
    .catch(() => { o.className = "msg err"; o.textContent = "Non riesco a inviare la richiesta. Riprova fra poco."; })
    .finally(() => { b.disabled = false; });
});
document.getElementById("s").addEventListener("submit", e => {
  e.preventDefault();
  const o = document.getElementById("esito2");
  manda({azione: "stato", email: email2.value}).then(r => { o.className = "msg " + (r.ok ? "ok" : ""); o.textContent = r.testo; })
    .catch(() => { o.textContent = "Non riesco a controllare. Riprova fra poco."; });
});
</script></body></html>`);
}

async function postRichiesta(req, env) {
  let d;
  try { d = await req.json(); } catch (e) { return json({ok: false, testo: "Richiesta non valida."}, 400); }
  const email = String(d.email || "").trim().toLowerCase();
  if (!emailValida(email)) return json({ok: false, testo: "Controlla l'email: non sembra valida."});
  const amm = await leggiJSON(env, R_AMMESSI, {});
  const ric = await leggiJSON(env, R_RICHIESTE, []);
  const gia = ric.find(r => r.email === email);
  if (d.azione === "stato") {
    if (amm[email] || liberi(env).includes(email)) return json({ok: true, testo: "La tua richiesta è stata accettata: entra nella ludoteca con questa email."});
    if (gia && gia.stato === "rifiutata") return json({ok: false, testo: "La tua richiesta non è stata accettata."});
    if (gia) return json({ok: false, testo: "La tua richiesta è in attesa."});
    return json({ok: false, testo: "Non risulta nessuna richiesta con questa email."});
  }
  if (d.azione !== "invia") return json({ok: false, testo: "Richiesta non valida."}, 400);
  if (d.sito) return json({ok: true, testo: "Richiesta ricevuta."});  // trappola per i programmi automatici
  const nome = String(d.nome || "").trim().slice(0, 80);
  if (!nome) return json({ok: false, testo: "Scrivi il tuo nome."});
  if (amm[email] || liberi(env).includes(email)) return json({ok: true, testo: "Sei già ammesso: entra nella ludoteca con questa email."});
  const giochiScelti = Array.isArray(d.giochi) ? d.giochi.map(String).filter(s => /^[a-z0-9-]{1,80}$/.test(s)).slice(0, 200) : [];
  const voce = {email, nome, messaggio: String(d.messaggio || "").trim().slice(0, 1000), giochi: giochiScelti,
                quando: new Date().toISOString(), stato: "attesa"};
  if (gia) Object.assign(gia, voce);
  else {
    if (ric.filter(r => r.stato === "attesa").length >= MAX_ATTESA) return json({ok: false, testo: "Troppe richieste in attesa: riprova fra qualche giorno."});
    ric.push(voce);
  }
  await scriviJSON(env, R_RICHIESTE, ric);
  return json({ok: true, testo: "Richiesta ricevuta. Ti avviseranno quando sarà accettata; puoi anche ricontrollare qui sotto."});
}

function paginaRichieste() {
  return html(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Richieste · La ludoteca digitale</title>${STILE}</head><body><div class="wrap">
<p class="muted"><a href="/">Torna alla ludoteca</a> · indirizzo da dare a chi vuole entrare: <b id="link"></b></p>
<h1>Richieste di ingresso</h1>
<p class="lede">Accetta chi vuoi far entrare e scegli a quali giochi: dopo pochi secondi può entrare con la sua email e il codice che gli arriva per posta. Chi è in <code>cloudflare.json</code> entra comunque ovunque.</p>
<p class="msg" id="esito" role="status"></p>
<h2>In attesa <span class="muted" id="n1"></span></h2><div id="attesa"></div>
<h2>Ammessi <span class="muted" id="n2"></span></h2><div id="ammessi"></div>
<h2>Rifiutate <span class="muted" id="n3"></span></h2><div id="rifiutate"></div>
</div><script>${JS_COMUNE}
document.getElementById("link").textContent = location.origin + "/richiesta";
const $ = id => document.getElementById(id);
let DATI = {richieste: [], ammessi: {}};
const data = s => s ? new Date(s).toLocaleDateString("it-IT", {day: "numeric", month: "short", year: "numeric"}) : "";
function scheda(chiave, nome, email, info, scelti, tutti, pulsanti) {
  return '<div class="box" data-email="' + esc(email) + '"><div class="chi"><b>' + esc(nome) + '</b><span>' + esc(email) + '</span><span class="muted">' + info + '</span></div>' +
    '<div class="tutti"><label><input type="radio" name="t-' + chiave + '" value="tutti"' + (tutti ? " checked" : "") + '> Tutti i giochi</label>' +
    '<label><input type="radio" name="t-' + chiave + '" value="alcuni"' + (tutti ? "" : " checked") + '> Solo questi:</label></div>' +
    '<div class="giochi">' + caselle("g-" + chiave, scelti) + '</div><div class="row">' + pulsanti + '</div></div>';
}
function mostra() {
  const att = DATI.richieste.filter(r => r.stato === "attesa"), rif = DATI.richieste.filter(r => r.stato === "rifiutata");
  const amm = Object.entries(DATI.ammessi).sort((a, b) => (a[1].nome || a[0]).localeCompare(b[1].nome || b[0], "it"));
  $("n1").textContent = att.length; $("n2").textContent = amm.length; $("n3").textContent = rif.length;
  $("attesa").innerHTML = att.length ? att.map((r, i) => scheda("a" + i, r.nome, r.email,
      "chiesto il " + data(r.quando) + (r.messaggio ? " · «" + esc(r.messaggio) + "»" : ""), r.giochi || [], !(r.giochi || []).length,
      '<button data-az="accetta">Accetta</button><button class="sec" data-az="rifiuta">Rifiuta</button>')).join("") : '<p class="muted">Nessuna richiesta in attesa.</p>';
  $("ammessi").innerHTML = amm.length ? amm.map(([e, a], i) => scheda("m" + i, a.nome || e, e, "ammesso il " + data(a.quando),
      a.giochi === "tutti" ? [] : a.giochi, a.giochi === "tutti",
      '<button class="sec" data-az="modifica">Salva i giochi</button><button class="sec" data-az="togli">Togli l\\'accesso</button>')).join("") : '<p class="muted">Nessuno, per ora.</p>';
  $("rifiutate").innerHTML = rif.length ? rif.map(r => '<div class="box" data-email="' + esc(r.email) + '"><div class="chi"><b>' + esc(r.nome) + '</b><span>' + esc(r.email) + '</span><span class="muted">chiesto il ' + data(r.quando) + '</span></div><div class="row"><button class="sec" data-az="riapri">Rimetti in attesa</button><button class="sec" data-az="cancella">Cancella</button></div></div>').join("") : '<p class="muted">Nessuna.</p>';
}
function carica() {
  return fetch("/richieste/dati", {cache: "no-store"}).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(d => { DATI = d; mostra(); })
    .catch(() => { $("esito").className = "msg err"; $("esito").textContent = "Questa pagina è solo per il proprietario della ludoteca."; });
}
document.addEventListener("click", e => {
  const b = e.target.closest("button[data-az]");
  if (!b) return;
  const box = b.closest(".box"), az = b.dataset.az;
  if (az === "togli" && !confirm("Togliere l'accesso a " + box.dataset.email + "?")) return;
  const r = box.querySelector('input[type=radio][value=tutti]');
  const giochi = r && r.checked ? "tutti" : [...box.querySelectorAll('.giochi input:checked')].map(i => i.value);
  if ((az === "accetta" || az === "modifica") && Array.isArray(giochi) && !giochi.length) {
    $("esito").className = "msg err"; $("esito").textContent = "Scegli almeno un gioco, oppure «Tutti i giochi»."; return;
  }
  document.querySelectorAll("button").forEach(x => x.disabled = true);
  $("esito").className = "msg"; $("esito").textContent = "Un momento…";
  fetch("/richieste/azione", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify({azione: az, email: box.dataset.email, giochi})})
    .then(r => r.json()).then(r => { $("esito").className = "msg " + (r.ok ? "ok" : "err"); $("esito").textContent = r.testo; return carica(); })
    .catch(() => { $("esito").className = "msg err"; $("esito").textContent = "Qualcosa non è andato: riprova."; })
    .finally(() => document.querySelectorAll("button").forEach(x => x.disabled = false));
});
caricaGiochi().then(carica);
</script></body></html>`);
}

async function azione(req, env) {
  let d;
  try { d = await req.json(); } catch (e) { return json({ok: false, testo: "Richiesta non valida."}, 400); }
  const email = String(d.email || "").toLowerCase();
  const ric = await leggiJSON(env, R_RICHIESTE, []);
  const amm = await leggiJSON(env, R_AMMESSI, {});
  const r = ric.find(x => x.email === email);
  const giochiOk = d.giochi === "tutti" ? "tutti" : (Array.isArray(d.giochi) ? d.giochi.map(String).filter(s => /^[a-z0-9-]{1,80}$/.test(s)) : []);
  let cambiaAccess = false, testo = "";
  if (d.azione === "accetta") {
    if (!r) return json({ok: false, testo: "Richiesta non trovata."});
    amm[email] = {nome: r.nome, giochi: giochiOk, quando: new Date().toISOString()};
    ric.splice(ric.indexOf(r), 1);
    cambiaAccess = true; testo = `${r.nome} è ammesso: può entrare con ${email}.`;
  } else if (d.azione === "rifiuta") {
    if (!r) return json({ok: false, testo: "Richiesta non trovata."});
    r.stato = "rifiutata"; testo = `Richiesta di ${r.nome} rifiutata.`;
  } else if (d.azione === "riapri") {
    if (!r) return json({ok: false, testo: "Richiesta non trovata."});
    r.stato = "attesa"; testo = `Richiesta di ${r.nome} di nuovo in attesa.`;
  } else if (d.azione === "cancella") {
    if (r) ric.splice(ric.indexOf(r), 1);
    testo = "Richiesta cancellata.";
  } else if (d.azione === "modifica") {
    if (!amm[email]) return json({ok: false, testo: "Persona non trovata."});
    amm[email].giochi = giochiOk; testo = "Giochi aggiornati.";
  } else if (d.azione === "togli") {
    if (!amm[email]) return json({ok: false, testo: "Persona non trovata."});
    delete amm[email]; cambiaAccess = true; testo = `Accesso tolto a ${email}.`;
  } else return json({ok: false, testo: "Azione sconosciuta."}, 400);
  if (cambiaAccess) {
    try { await aggiornaAccess(env, amm); }
    catch (e) { return json({ok: false, testo: "Non riesco ad aggiornare Cloudflare Access, nulla è cambiato: " + e.message}); }
  }
  await scriviJSON(env, R_AMMESSI, amm);
  await scriviJSON(env, R_RICHIESTE, ric);
  ammessiCache = amm; ammessiLetti = Date.now();
  return json({ok: true, testo});
}

function nonAmmesso(gioco, dominio) {
  return html(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Gioco non disponibile</title>${STILE}</head><body><div class="wrap">
<h1>Questo gioco non è fra i tuoi</h1><p class="lede">Il tuo accesso alla ludoteca non comprende «${esc(gioco)}». Se ti interessa, chiedi al proprietario della ludoteca di aggiungerlo.</p>
<p><a href="https://${esc(dominio)}/">Torna alla ludoteca</a></p></div></body></html>`, 403);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const host = url.hostname.toLowerCase(), dominio = String(env.DOMINIO || "").toLowerCase();
    const apex = host === dominio || host === "www." + dominio;

    if (apex && (url.pathname === "/richiesta" || url.pathname === "/richiesta/")) {
      if (req.method === "POST") return postRichiesta(req, env);
      return paginaRichiesta();
    }
    // chi sono e quali giochi posso aprire: la pagina della ludoteca mostra solo quelli
    if (apex && url.pathname === "/_io") {
      const email = await emailVerificata(req, env).catch(() => null);
      if (!email) return json({email: null}, 401);
      const prop = email === proprietario(env);
      if (prop || liberi(env).includes(email)) return json({email, proprietario: prop, giochi: "tutti"});
      const a = (await ammessi(env))[email];
      return json({email, proprietario: false, giochi: a ? a.giochi : []});
    }
    if (apex && url.pathname.startsWith("/richieste")) {
      const email = await emailVerificata(req, env).catch(() => null);
      if (!email || email !== proprietario(env)) {
        if (url.pathname === "/richieste/conteggio") return json({n: null}, 403);
        return html(`<!doctype html><html lang="it"><head><meta charset="utf-8"><title>Riservato</title>${STILE}</head><body><div class="wrap"><h1>Pagina riservata</h1><p class="lede">Questa pagina è solo per il proprietario della ludoteca.</p><p><a href="/">Torna alla ludoteca</a></p></div></body></html>`, 403);
      }
      if (url.pathname === "/richieste/conteggio") {
        const ric = await leggiJSON(env, R_RICHIESTE, []);
        return json({n: ric.filter(r => r.stato === "attesa").length});
      }
      if (url.pathname === "/richieste/dati") return json({richieste: await leggiJSON(env, R_RICHIESTE, []), ammessi: await leggiJSON(env, R_AMMESSI, {})});
      if (url.pathname === "/richieste/azione" && req.method === "POST") return azione(req, env);
      return paginaRichieste();
    }

    // un gioco: chi è stato accettato entra solo nei giochi scelti per lui
    if (!apex && host.endsWith("." + dominio)) {
      const gioco = host.slice(0, -(dominio.length + 1));
      const email = await emailVerificata(req, env).catch(() => null);
      if (email && !liberi(env).includes(email)) {
        const a = (await ammessi(env))[email];
        if (a && a.giochi !== "tutti" && !(a.giochi || []).includes(gioco)) return nonAmmesso(gioco, dominio);
      }
      const lista = await giochi(env);
      if (lista[gioco]) return servi(req, env, gioco, url, lista[gioco].grandi || {});
    }
    return fetch(req); // la ludoteca, o un gioco pubblicato su Pages
  },
};

async function servi(req, env, gioco, url, grandi) {
  if (req.method !== "GET" && req.method !== "HEAD") return new Response("Metodo non ammesso", {status: 405});
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith("/")) p += "index.html";
  const g = grandi[p.slice(1)];
  if (g) {  // file diviso in pezzi: si mandano uno dopo l'altro
    const h = new Headers({"content-type": g.tipo, "content-length": String(g.dim), "cache-control": "public, max-age=300"});
    if (req.method === "HEAD") return new Response(null, {headers: h});
    const {readable, writable} = new FixedLengthStream(g.dim);
    (async () => {
      for (let i = 0; i < g.parti; i++) {
        const o = await env.GIOCHI.get(`${gioco}${p}.parte${i}`);
        if (!o) { await writable.abort("pezzo mancante"); return; }
        await o.body.pipeTo(writable, {preventClose: i < g.parti - 1});
      }
    })();
    return new Response(readable, {headers: h});
  }
  let o = await env.GIOCHI.get(gioco + p, {onlyIf: req.headers, range: req.headers});
  if (!o && !p.split("/").pop().includes(".")) {
    o = await env.GIOCHI.get(gioco + p + "/index.html");
    if (o) return Response.redirect(url.origin + url.pathname + "/", 301);
  }
  if (!o) return new Response("Non trovato", {status: 404});
  const h = new Headers();
  o.writeHttpMetadata(h);
  h.set("etag", o.httpEtag);
  const est = p.split(".").pop().toLowerCase();
  if (!h.get("content-type")) h.set("content-type", TIPI[est] || "application/octet-stream");
  h.set("cache-control", est === "html" ? "no-cache" : "public, max-age=300");
  if (!("body" in o)) return new Response(null, {status: 304, headers: h});
  if (o.range) {
    const r = o.range, inizio = r.offset ?? 0, lun = r.length ?? (o.size - inizio);
    h.set("content-range", `bytes ${inizio}-${inizio + lun - 1}/${o.size}`);
    return new Response(req.method === "HEAD" ? null : o.body, {status: 206, headers: h});
  }
  return new Response(req.method === "HEAD" ? null : o.body, {headers: h});
}
