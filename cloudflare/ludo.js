// La ludoteca "viva": chi è online, inviti a giocare, calendario delle partite.
// Tutto sotto /_ludo/ su qualunque indirizzo del dominio (la ludoteca e i sottodomini dei giochi),
// solo per chi è entrato con Cloudflare Access ed è ammesso.
import BARRA from "./barra.txt";
import CALENDARIO from "./calendario.html";

const ONLINE_MS = 100 * 1000;          // senza battito da più di così, non è più online
const INVITO_MS = 30 * 60 * 1000;      // un invito vale mezz'ora
const R_CAL = "_calendario.json";

const json = (v, status = 200) => new Response(JSON.stringify(v), {status, headers: {"content-type": "application/json; charset=utf-8", "cache-control": "no-store"}});
const testo = s => String(s ?? "").trim();

async function impronta(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].slice(0, 12).map(x => x.toString(16).padStart(2, "0")).join("");
}

// chi è e che giochi può aprire; null se non è ammesso
function profiloDa(email, amm, h) {
  const prop = email === h.proprietario;
  if (prop || h.liberi.includes(email)) return {nome: prop ? (h.nomeProprietario || "Stefano") : email.split("@")[0], giochi: "tutti"};
  const a = amm[email];
  return a ? {nome: a.nome || email.split("@")[0], giochi: a.giochi === "tutti" ? "tutti" : a.giochi || []} : null;
}
const puo = (p, g) => !!p && (p.giochi === "tutti" || p.giochi.includes(g));

export async function ludo(req, env, url, h) {
  // h: {email, gioco (sottodominio o ""), proprietario, liberi, ammessi(), dominio}
  const p = url.pathname;
  if (p === "/_ludo/barra.js") return new Response(BARRA, {headers: {"content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=300"}});
  if (!h.email) return json({errore: "non sei entrato"}, 401);
  const amm = await h.ammessi();
  const io = profiloDa(h.email, amm, h);
  if (!io) return json({errore: "non sei ammesso"}, 403);
  const id = await impronta(h.email), G = env.GIOCHI;
  const corpo = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  const prop = h.email === h.proprietario;

  if (p === "/calendario" || p === "/calendario/") return new Response(CALENDARIO, {headers: {"content-type": "text/html; charset=utf-8", "cache-control": "no-store"}});

  if (p === "/_ludo/battito") {
    const ora = Date.now(), gioco = h.gioco || testo(corpo.gioco).slice(0, 80);
    await G.put(`_presenza/${id}`, "1", {customMetadata: {e: h.email, n: io.nome, g: gioco, t: String(ora)}});
    const pres = await G.list({prefix: "_presenza/", include: ["customMetadata"], limit: 1000});
    const online = [];
    for (const o of pres.objects) {
      const m = o.customMetadata || {}, pid = o.key.slice("_presenza/".length);
      if (pid === id || !m.e || ora - Number(m.t || 0) > ONLINE_MS) continue;
      const pp = profiloDa(m.e, amm, h);
      if (pp) online.push({id: pid, nome: m.n || pp.nome, gioco: m.g || "", giochi: pp.giochi});
    }
    online.sort((a, b) => a.nome.localeCompare(b.nome, "it"));
    const inv = await G.list({prefix: `_inviti/${id}/`, include: ["customMetadata"], limit: 100});
    const inviti = [];
    for (const o of inv.objects) {
      const m = o.customMetadata || {};
      if (ora - Number(m.t || 0) > INVITO_MS) { await G.delete(o.key); continue; }
      inviti.push({k: o.key, tipo: m.tipo, da: m.da, daId: m.daId, gioco: m.g, msg: m.m || "", codice: m.c || "", url: m.u || "", t: Number(m.t)});
    }
    // le partite del calendario a cui sei iscritto che iniziano a breve
    const cal = await leggi(G, R_CAL, []);
    const presto = cal.filter(ev => (ev.iscritti || []).some(x => x.e === h.email) && Math.abs(Date.parse(ev.quando) - ora) < 20 * 60 * 1000)
      .map(ev => ({id: ev.id, gioco: ev.g, titolo: ev.titolo, quando: ev.quando}));
    const ris = await G.list({prefix: `_risposte/${id}/`, include: ["customMetadata"], limit: 50});
    const risposte = ris.objects.map(o => { const m = o.customMetadata || {}; return {k: o.key, gioco: m.g, da: m.da, testo: m.r, t: Number(m.t)}; });
    return json({io: {id, nome: io.nome, giochi: io.giochi, proprietario: prop}, online, inviti, presto, risposte, proprietario: h.nomeProprietario || "Stefano"});
  }

  if (p === "/_ludo/invita" && req.method === "POST") {
    const a = testo(corpo.a).replace(/[^a-f0-9]/g, ""), g = testo(corpo.gioco).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80);
    if (!a || !g) return json({ok: false, testo: "Manca a chi o a cosa."}, 400);
    if (!puo(io, g)) return json({ok: false, testo: "Non hai accesso a questo gioco."}, 403);
    const pres = await G.head(`_presenza/${a}`);
    const m = pres && pres.customMetadata;
    if (!m || Date.now() - Number(m.t || 0) > ONLINE_MS) return json({ok: false, testo: "Non è più online."});
    if (!puo(profiloDa(m.e, amm, h), g)) return json({ok: false, testo: `${m.n} non ha accesso a questo gioco.`});
    const ora = Date.now();
    // la stanza già aperta (codice e indirizzo per entrarci): l'invito porta dritto lì; solo indirizzi del dominio
    let u = testo(corpo.url).slice(0, 300);
    try { const x = new URL(u); if (x.protocol !== "https:" || !(x.hostname === h.dominio || x.hostname.endsWith("." + h.dominio))) u = ""; } catch (e) { u = ""; }
    await G.put(`_inviti/${a}/${ora}-${Math.random().toString(36).slice(2, 8)}`, "1",
      {customMetadata: {tipo: "invito", da: io.nome, daId: id, g, m: testo(corpo.msg).slice(0, 140), c: testo(corpo.codice).slice(0, 40), u, t: String(ora)}});
    return json({ok: true, testo: `Invito mandato a ${m.n}.`});
  }

  if (p === "/_ludo/rispondi" && req.method === "POST") {
    const k = testo(corpo.k);
    if (!k.startsWith(`_inviti/${id}/`)) return json({ok: false}, 403);
    const o = await G.head(k);
    if (!o) return json({ok: true});
    const m = o.customMetadata || {};
    await G.delete(k);
    if (m.tipo === "invito" && typeof corpo.si === "boolean" && m.daId) {
      const ora = Date.now();
      await G.put(`_inviti/${m.daId}/${ora}-${Math.random().toString(36).slice(2, 8)}`, "1",
        {customMetadata: {tipo: corpo.si ? "si" : "no", da: io.nome, daId: id, g: m.g || "", m: "", t: String(ora)}});
    }
    return json({ok: true});
  }

  // ---- pareri: recensioni, problemi e idee dei giocatori sui giochi ----
  // _pareri/<ts>-<rand> = {g, e, n, voto, tipo, testo, t, stato: nuovo|letto|risolto, risposta, tr}
  // la risposta del proprietario arriva a chi ha scritto come avviso nella barretta (_risposte/<id>/...)
  if (p === "/_ludo/parere" && req.method === "POST") {
    const g = testo(corpo.gioco).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80);
    const tipo = ["recensione", "problema", "idea"].includes(corpo.tipo) ? corpo.tipo : "recensione";
    const voto = Math.max(0, Math.min(5, Math.round(Number(corpo.voto) || 0)));
    const t = testo(corpo.testo).slice(0, 3000);
    if (!g || (!t && !voto)) return json({ok: false, testo: "Scrivi qualcosa o dai un voto."}, 400);
    if (!puo(io, g)) return json({ok: false, testo: "Non hai accesso a questo gioco."}, 403);
    const ora = Date.now(), k = `_pareri/${ora}-${Math.random().toString(36).slice(2, 8)}`;
    await G.put(k, JSON.stringify({g, e: h.email, n: io.nome, voto, tipo, testo: t, t: ora, stato: "nuovo", risposta: ""}),
      {customMetadata: {g, e: h.email}});
    return json({ok: true, testo: "Grazie! Il tuo messaggio è arrivato."});
  }
  if (p === "/_ludo/pareri" && req.method === "GET") {
    const g = testo(url.searchParams.get("gioco")).toLowerCase();
    const out = []; let cursor;
    do {
      const l = await G.list({prefix: "_pareri/", cursor, limit: 1000, include: ["customMetadata"]});
      for (const o of l.objects) {
        const m = o.customMetadata || {};
        if (!prop && m.e !== h.email) continue;      // gli altri vedono solo i propri
        if (g && m.g !== g) continue;
        const v = await leggi(G, o.key, null);
        if (v) out.push({k: o.key, ...v});
      }
      cursor = l.truncated ? l.cursor : undefined;
    } while (cursor);
    out.sort((a, b) => b.t - a.t);
    if (!prop) out.forEach(x => { delete x.e; });
    return json({pareri: out});
  }
  if (p === "/_ludo/pareri" && req.method === "POST") {
    if (!prop) return json({ok: false}, 403);
    const k = testo(corpo.k);
    if (!/^_pareri\/[0-9a-z-]+$/.test(k)) return json({ok: false}, 400);
    const v = await leggi(G, k, null);
    if (!v) return json({ok: false, testo: "Messaggio non trovato."}, 404);
    if (corpo.az === "cancella") { await G.delete(k); return json({ok: true}); }
    if (corpo.az === "stato" && ["nuovo", "letto", "risolto"].includes(corpo.stato)) v.stato = corpo.stato;
    if (corpo.az === "rispondi") {
      v.risposta = testo(corpo.testo).slice(0, 2000); v.tr = Date.now();
      if (v.stato === "nuovo") v.stato = "letto";
      if (v.risposta) {
        const dest = await impronta(v.e);
        await G.put(`_risposte/${dest}/${v.tr}-${Math.random().toString(36).slice(2, 6)}`, "1",
          {customMetadata: {g: v.g, da: io.nome, r: v.risposta.slice(0, 600), t: String(v.tr)}});
      }
    }
    await G.put(k, JSON.stringify(v), {customMetadata: {g: v.g, e: v.e}});
    return json({ok: true, parere: {k, ...v}});
  }
  if (p === "/_ludo/letta" && req.method === "POST") {
    const k = testo(corpo.k);
    if (k.startsWith(`_risposte/${id}/`)) await G.delete(k);
    return json({ok: true});
  }

  if (p === "/_ludo/calendario") {
    let cal = await leggi(G, R_CAL, []);
    const ora = Date.now();
    cal = cal.filter(ev => Date.parse(ev.quando) > ora - 30 * 86400000);      // le partite passate da più di un mese spariscono
    if (req.method === "POST") {
      const az = corpo.azione;
      let ev = cal.find(x => x.id === corpo.id), msg = "";
      if (az === "crea") {
        const g = testo(corpo.gioco).toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 80), quando = Date.parse(corpo.quando);
        if (!g || !puo(io, g)) return json({ok: false, testo: "Scegli un gioco a cui hai accesso."});
        if (!quando || quando < ora - 3600000) return json({ok: false, testo: "Scegli un giorno e un'ora che non siano già passati."});
        const posti = Math.max(1, Math.min(12, parseInt(corpo.posti, 10) || 4));
        ev = {id: `${ora.toString(36)}${Math.random().toString(36).slice(2, 6)}`, g, titolo: testo(corpo.titolo).slice(0, 120) || g,
              quando: new Date(quando).toISOString(), posti, note: testo(corpo.note).slice(0, 500),
              autore: h.email, autoreNome: io.nome, iscritti: [{e: h.email, n: io.nome}], creato: new Date(ora).toISOString()};
        cal.push(ev); msg = "Partita fissata: ora gli altri possono iscriversi.";
      } else if (!ev) {
        return json({ok: false, testo: "Questa partita non c'è più."});
      } else if (az === "iscriviti") {
        if (!puo(io, ev.g)) return json({ok: false, testo: "Non hai accesso a questo gioco: puoi chiederlo dalla pagina di richiesta."});
        if (!ev.iscritti.some(x => x.e === h.email)) {
          if (ev.iscritti.length >= ev.posti) return json({ok: false, testo: "I posti sono finiti."});
          ev.iscritti.push({e: h.email, n: io.nome});
        }
        msg = "Ci sei!";
      } else if (az === "esci") {
        ev.iscritti = ev.iscritti.filter(x => x.e !== h.email); msg = "Non partecipi più.";
      } else if (az === "cancella") {
        if (ev.autore !== h.email && h.email !== h.proprietario) return json({ok: false, testo: "Può annullarla solo chi l'ha fissata."}, 403);
        cal = cal.filter(x => x !== ev); msg = "Partita annullata.";
      } else return json({ok: false}, 400);
      await G.put(R_CAL, JSON.stringify(cal), {httpMetadata: {contentType: "application/json"}});
      return json({ok: true, testo: msg, eventi: perTe(cal, h.email, h.proprietario)});
    }
    return json({io: {nome: io.nome, giochi: io.giochi, proprietario: h.email === h.proprietario}, eventi: perTe(cal, h.email, h.proprietario)});
  }

  if (p === "/_ludo/calendario.ics") {
    const ev = (await leggi(G, R_CAL, [])).find(x => x.id === url.searchParams.get("id"));
    if (!ev) return new Response("Non trovata", {status: 404});
    const f = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
    const esc = s => String(s).replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
    const link = `https://${ev.g}.${h.dominio}/`;
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//La ludoteca digitale//IT", "BEGIN:VEVENT",
      `UID:${ev.id}@${h.dominio}`, `DTSTAMP:${f(Date.now())}`, `DTSTART:${f(ev.quando)}`, `DTEND:${f(Date.parse(ev.quando) + 2 * 3600000)}`,
      `SUMMARY:${esc("Partita a " + ev.titolo)}`, `DESCRIPTION:${esc((ev.note ? ev.note + "\n" : "") + "Gioco: " + link)}`, `URL:${link}`,
      "BEGIN:VALARM", "TRIGGER:-PT15M", "ACTION:DISPLAY", `DESCRIPTION:${esc("Tra poco: " + ev.titolo)}`, "END:VALARM",
      "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    return new Response(ics, {headers: {"content-type": "text/calendar; charset=utf-8", "content-disposition": `attachment; filename="partita-${ev.g}.ics"`}});
  }
  return json({errore: "non trovato"}, 404);
}

// le partite come le vede una persona: i nomi degli iscritti, non le loro email
function perTe(cal, email, prop) {
  return cal.slice().sort((a, b) => a.quando.localeCompare(b.quando)).map(ev => ({
    id: ev.id, gioco: ev.g, titolo: ev.titolo, quando: ev.quando, posti: ev.posti, note: ev.note,
    autore: ev.autoreNome, mia: ev.autore === email, puoiAnnullare: ev.autore === email || email === prop,
    iscritti: ev.iscritti.map(x => x.n), ci_sei: ev.iscritti.some(x => x.e === email),
  }));
}

async function leggi(G, k, def) {
  const o = await G.get(k);
  if (!o) return def;
  try { return await o.json(); } catch (e) { return def; }
}

// in ogni pagina di gioco, la barretta di chi è online e degli inviti
export function conBarra(resp, req) {
  const t = resp.headers.get("content-type") || "", dest = req && req.headers.get("sec-fetch-dest");
  if (resp.status !== 200 || !t.includes("text/html") || (dest && dest !== "document")) return resp;
  return new HTMLRewriter().on("body", {element(e) { e.append('<script src="/_ludo/barra.js" defer></script>', {html: true}); }}).transform(resp);
}
