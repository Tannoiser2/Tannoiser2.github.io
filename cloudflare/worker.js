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
import SALA from "./sala.html";
import {ludo, conBarra} from "./ludo.js";   // pagina comune di /richiesta e /richieste (muro di copertine e scheda)
const MAX_RICHIESTA = 10;
const sala = (modo, titolo) => html(SALA.replaceAll("__MODO__", modo).replaceAll("__TITOLO__", titolo));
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

async function postRichiesta(req, env) {
  let d;
  try { d = await req.json(); } catch (e) { return json({ok: false, testo: "Richiesta non valida."}, 400); }
  const email = String(d.email || "").trim().toLowerCase();
  if (!emailValida(email)) return json({ok: false, testo: "Controlla l'email: non sembra valida."});
  const amm = await leggiJSON(env, R_AMMESSI, {});
  const ric = await leggiJSON(env, R_RICHIESTE, []);
  const gia = ric.find(r => r.email === email);
  if (d.azione === "stato") {
    if (liberi(env).includes(email)) return json({ok: true, esito: "si", giochi: "tutti", testo: "Sei ammesso: entra nella ludoteca con questa email."});
    if (amm[email]) {
      const altri = gia && gia.stato === "attesa" ? gia.giochi || [] : [];
      const g = amm[email].giochi;
      return json({ok: true, esito: "si", giochi: g, attesa: altri,
        testo: g === "tutti" ? "Sei ammesso a tutti i giochi: entra nella ludoteca con questa email."
          : `Sei ammesso: le targhette verdi sono i giochi che puoi aprire.${altri.length ? ` La richiesta di altri ${altri.length} è in attesa.` : " Per chiederne altri, accendi le loro targhette e invia di nuovo."}`});
    }
    if (gia && gia.stato === "rifiutata") return json({ok: false, esito: "no", testo: "La tua richiesta non è stata accettata."});
    if (gia) return json({ok: false, esito: "attesa", giochi: gia.giochi || [], testo: "La tua richiesta è in attesa: riprova più tardi."});
    return json({ok: false, esito: "nessuna", testo: "Non risulta nessuna richiesta con questa email."});
  }
  if (d.azione !== "invia") return json({ok: false, testo: "Richiesta non valida."}, 400);
  if (d.sito) return json({ok: true, testo: "Richiesta ricevuta."});  // trappola per i programmi automatici
  const nome = String(d.nome || "").trim().slice(0, 80);
  if (!nome) return json({ok: false, testo: "Scrivi il tuo nome."});
  if (liberi(env).includes(email) || (amm[email] && amm[email].giochi === "tutti")) return json({ok: true, testo: "Sei già ammesso a tutti i giochi: entra nella ludoteca con questa email."});
  let giochiScelti = Array.isArray(d.giochi) ? [...new Set(d.giochi.map(String).filter(s => /^[a-z0-9-]{1,80}$/.test(s)))] : [];
  // si chiedono da 1 a 10 giochi per volta; altri si chiedono dopo essere stati accettati
  if (!giochiScelti.length) return json({ok: false, testo: "Accendi la targhetta dei giochi che vuoi provare (fino a 10)."});
  if (giochiScelti.length > MAX_RICHIESTA) return json({ok: false, testo: `Puoi chiedere al massimo ${MAX_RICHIESTA} giochi per volta: gli altri potrai chiederli dopo.`});
  if (amm[email]) {                                     // già ammesso a qualche gioco: chiede di aggiungerne altri
    giochiScelti = giochiScelti.filter(s => !amm[email].giochi.includes(s));
    if (!giochiScelti.length) return json({ok: false, testo: "Accendi la targhetta dei giochi che vuoi aggiungere: quelli verdi li hai già."});
  }
  const voce = {email, nome, messaggio: String(d.messaggio || "").trim().slice(0, 1000), giochi: giochiScelti,
                quando: new Date().toISOString(), stato: "attesa", ...(amm[email] ? {ampliamento: true} : {})};
  if (gia) Object.assign(gia, voce);
  else {
    if (ric.filter(r => r.stato === "attesa").length >= MAX_ATTESA) return json({ok: false, testo: "Troppe richieste in attesa: riprova fra qualche giorno."});
    ric.push(voce);
  }
  await scriviJSON(env, R_RICHIESTE, ric);
  return json({ok: true, testo: amm[email] ? `Richiesta di ${giochiScelti.length} ${giochiScelti.length === 1 ? "gioco" : "giochi"} in più ricevuta: intanto continui a giocare a quelli che hai.`
    : "Richiesta ricevuta. Ti avviseranno quando sarà accettata; puoi anche ricontrollare qui sotto."});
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
    const prima = amm[email];
    amm[email] = {nome: r.nome, giochi: giochiOk, quando: prima ? prima.quando : new Date().toISOString()};
    ric.splice(ric.indexOf(r), 1);
    cambiaAccess = true; testo = prima ? `Giochi di ${r.nome} aggiornati.` : `${r.nome} è ammesso: può entrare con ${email}.`;
  } else if (d.azione === "rifiuta") {
    if (!r) return json({ok: false, testo: "Richiesta non trovata."});
    if (r.ampliamento) { ric.splice(ric.indexOf(r), 1); testo = `Giochi in più per ${r.nome} non concessi: resta con quelli che aveva.`; }
    else { r.stato = "rifiutata"; testo = `Richiesta di ${r.nome} rifiutata.`; }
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
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const host = url.hostname.toLowerCase(), dominio = String(env.DOMINIO || "").toLowerCase();
    const apex = host === dominio || host === "www." + dominio;

    const nelDominio = apex || host.endsWith("." + dominio);
    // chi è online, inviti, calendario (cloudflare/ludo.js)
    if (nelDominio && (url.pathname.startsWith("/_ludo/") || (apex && url.pathname.startsWith("/calendario")))) {
      const email = url.pathname === "/_ludo/barra.js" ? null : await emailVerificata(req, env).catch(() => null);
      return ludo(req, env, url, {email, gioco: apex ? "" : host.slice(0, -(dominio.length + 1)), dominio,
        proprietario: proprietario(env), liberi: liberi(env), ammessi: () => ammessi(env), nomeProprietario: env.NOME_PROPRIETARIO});
    }
    if (apex && (url.pathname === "/richiesta" || url.pathname === "/richiesta/")) {
      if (req.method === "POST") return postRichiesta(req, env);
      return sala("visitatore", "Chiedi di entrare");
    }
    // chi sono e quali giochi posso aprire: la pagina della ludoteca mostra solo quelli
    if (apex && url.pathname === "/_io") {
      const email = await emailVerificata(req, env).catch(() => null);
      if (!email) return json({email: null}, 401);
      const prop = email === proprietario(env);
      let scadenza = null;                           // quando scade l'accesso (poi serve un nuovo codice via email)
      try { const t = (req.headers.get("cf-access-jwt-assertion") || cookie(req, "CF_Authorization")).split(".")[1];
            scadenza = JSON.parse(new TextDecoder().decode(b64url(t))).exp * 1000; } catch (e) {}
      const r2 = Object.keys(await giochi(env));     // i giochi pubblicati qui: la ludoteca li apre sul loro sottodominio
      if (prop || liberi(env).includes(email)) return json({email, proprietario: prop, giochi: "tutti", r2, scadenza});
      const a = (await ammessi(env))[email];
      return json({email, proprietario: false, nome: a ? a.nome || "" : "", giochi: a ? a.giochi : [], r2, scadenza});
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
      if (url.pathname === "/richieste/statistiche") return json(await statistiche(env));
      if (url.pathname === "/richieste/dati") return json({richieste: await leggiJSON(env, R_RICHIESTE, []), ammessi: await leggiJSON(env, R_AMMESSI, {})});
      if (url.pathname === "/richieste/azione" && req.method === "POST") return azione(req, env);
      return sala("proprietario", "Richieste");
    }

    // un gioco: chi è stato accettato entra solo nei giochi scelti per lui
    if (!apex && host.endsWith("." + dominio)) {
      const gioco = host.slice(0, -(dominio.length + 1));
      const email = await emailVerificata(req, env).catch(() => null);
      if (email && !liberi(env).includes(email)) {
        const a = (await ammessi(env))[email];
        if (a && a.giochi !== "tutti" && !(a.giochi || []).includes(gioco)) return nonAmmesso(gioco, dominio);
      }
      if (email && email !== proprietario(env) && ctx && apertura(req, url)) ctx.waitUntil(registraUso(env, gioco, email).catch(() => {}));
      const lista = await giochi(env);
      if (lista[gioco]) return conBarra(await servi(req, env, gioco, url, lista[gioco].grandi || {}), req);
      return conBarra(await fetch(req), req);        // un gioco pubblicato su Pages
    }
    if (apex && (url.pathname === "/" || url.pathname === "/index.html")) return conBarra(await fetch(req), req);
    return fetch(req); // la ludoteca, o un gioco pubblicato su Pages
  },
};

// ---- statistiche: chi apre quale gioco e quante volte ----
// Ogni apertura della pagina di un gioco (la pagina, non i suoi file) è un piccolo oggetto in _uso/eventi/<mese>/,
// con gioco ed email nei metadati. Riaperture dello stesso gioco entro mezz'ora contano una volta sola.
function apertura(req, url) {
  if (req.method !== "GET") return false;
  const p = url.pathname;
  if (!(p === "/" || p === "/index.html")) return false;
  const dest = req.headers.get("sec-fetch-dest");
  return !dest || dest === "document";
}
async function impronta(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");
}
async function registraUso(env, gioco, email) {
  const ora = Date.now(), k = `_uso/ultimo/${gioco}/${await impronta(email)}`;
  const u = await env.GIOCHI.head(k);
  if (u && ora - u.uploaded.getTime() < 30 * 60 * 1000) return;
  await env.GIOCHI.put(k, "1");
  const d = new Date(ora).toISOString();
  await env.GIOCHI.put(`_uso/eventi/${d.slice(0, 7)}/${ora}-${Math.random().toString(36).slice(2, 8)}`, "1",
    {customMetadata: {g: gioco, e: email, d}});
}
async function statistiche(env) {
  const giochi = {}, persone = {}, eventi = [];
  let totale = 0, primo = null, cursor;
  const io = proprietario(env);   // le aperture del proprietario non contano
  do {
    const l = await env.GIOCHI.list({prefix: "_uso/eventi/", cursor, limit: 1000, include: ["customMetadata"]});
    for (const o of l.objects) {
      const m = o.customMetadata || {};
      if (!m.g || !m.e || m.e.toLowerCase() === io) continue;
      totale++; eventi.push([m.d, m.g, m.e]);
      if (!primo || m.d < primo) primo = m.d;
      const g = giochi[m.g] || (giochi[m.g] = {n: 0, persone: {}, ultimo: ""});
      g.n++; g.persone[m.e] = (g.persone[m.e] || 0) + 1; if (m.d > g.ultimo) g.ultimo = m.d;
      const p = persone[m.e] || (persone[m.e] = {n: 0, giochi: {}, ultimo: ""});
      p.n++; p.giochi[m.g] = (p.giochi[m.g] || 0) + 1; if (m.d > p.ultimo) p.ultimo = m.d;
    }
    cursor = l.truncated ? l.cursor : undefined;
  } while (cursor);
  eventi.sort((a, b) => b[0].localeCompare(a[0]));
  return {totale, dal: primo, giochi, persone, eventi: eventi.slice(0, 2000)};   // [data, gioco, email], dalla più recente
}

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
