// Scraplings server: keeps one copy of each pet and sends its alerts.
// The phone works out when the pet will next need something and sends that list along with the save.
// This server only stores the list and sends each alert when its time comes.
const MAX_PETS = 25;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "x-pet,content-type", "access-control-allow-methods": "GET,PUT,POST,OPTIONS", "access-control-max-age": "86400" };
const reply = (data, status = 200) => Response.json(data, { status, headers: { ...CORS, "cache-control": "no-store" } });
const hub = (env, path) => env.PETS.get(env.PETS.idFromName("hub")).fetch("https://do" + path);

const ask = async (env, name, path, data) => { const r = await env.PETS.get(env.PETS.idFromName(name)).fetch("https://do" + path, { method: "POST", body: JSON.stringify(data) }); return { status: r.status, data: await r.json() }; };
const AB = "0123456789ABCDEFGHJKMNPQRSTVWXYZ", tag8 = () => [...crypto.getRandomValues(new Uint8Array(8))].map(x => AB[x & 31]).join("");
const word = (s, n) => String(s ?? "").replace(/[^\p{L}\p{N} .'-]/gu, "").trim().slice(0, n);
// Taunts: one short line, no control or text-direction characters
const line60 = s => [...String(s ?? "").replace(/[\p{Cc}\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/g, " ").trim()].slice(0, 60).join("");
const okCode = c => typeof c === "string" && /^[0-9A-HJKMNP-TV-Z]{8}$/.test(c);
const DAY = 864e5;

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    const { pathname } = new URL(req.url);
    if (pathname === "/key" && req.method === "GET") return reply({ key: (await (await hub(env, "/key")).json()).pub });
    if (pathname === "/pet" && (req.method === "GET" || req.method === "PUT")) {
      // The recovery code is the only key to a pet. 20 characters, 100 random bits.
      const id = req.headers.get("x-pet") || "";
      if (!/^[0-9A-HJKMNP-TV-Z]{20}$/.test(id)) return reply({ error: "bad code" }, 400);
      const body = req.method === "PUT" ? await req.text() : undefined;
      if (body && body.length > 70000) return reply({ error: "too big" }, 413);
      const r = await env.PETS.get(env.PETS.idFromName("pet:" + id)).fetch("https://do/pet", { method: req.method, body });
      return reply(await r.json(), r.status);
    }
    if (pathname === "/mail" && (req.method === "GET" || req.method === "POST")) {
      const id = req.headers.get("x-pet") || "";
      if (!/^[0-9A-HJKMNP-TV-Z]{20}$/.test(id)) return reply({ error: "bad code" }, 400);
      let b = {}; if (req.method === "POST") { try { b = JSON.parse((await req.text()).slice(0, 2000)) || {}; } catch { return reply({ error: "bad json" }, 400); } }
      const r = await ask(env, "pet:" + id, "/mail", { self: "pet:" + id, b });
      return reply(r.data, r.status);
    }
    // Read-only status for a phone widget. A view code can look at a player's pets and do nothing else.
    const vc = pathname.match(/^\/view\/([0-9A-HJKMNP-TV-Z]{16})$/);
    if (vc && req.method === "GET") {
      const { to } = (await ask(env, "vc:" + vc[1], "/alias", {})).data;
      if (!to) return reply({ error: "none" }, 404);
      const r = await ask(env, to, "/look", {});
      return reply(r.data, r.status);
    }
    return reply({ ok: true, name: "Scraplings server" }, pathname === "/" ? 200 : 404);
  },
};

export class Pet {
  constructor(ctx, env) { this.db = ctx.storage; this.env = env; }

  async fetch(req) {
    const { pathname } = new URL(req.url);
    if (pathname === "/key") return Response.json(await this.keys());
    if (pathname === "/claim") {
      const n = (await this.db.get("count")) || 0;
      if (n >= MAX_PETS) return Response.json({ ok: false });
      await this.db.put("count", n + 1);
      return Response.json({ ok: true });
    }
    if (pathname === "/alias") { // friend code -> the pet it belongs to; never leaves the server
      const { to } = await req.json(); if (to) await this.db.put("to", to);
      return Response.json({ to: (await this.db.get("to")) || null });
    }
    if (pathname === "/look") {
      const pet = await this.db.get("pet"); if (!pet) return Response.json({ error: "none" }, { status: 404 });
      return Response.json({ looks: pet.looks || [], crew: pet.crew || [], slot: Number(pet.state?.slot) || 0, fights: (await this.box()).in.map(c => c.exp) });
    }
    if (pathname === "/mail" || pathname === "/peer") {
      if (!(await this.db.get("pet"))) return Response.json({ error: "none" }, { status: 404 });
      const d = await req.json(), out = pathname === "/mail" ? await this.mailOp(d.self, d.b) : await this.peerOp(d);
      return Response.json(out, { status: out.error ? 409 : 200 });
    }
    let pet = await this.db.get("pet");
    if (req.method === "GET") return pet ? Response.json({ rev: pet.rev, state: pet.state, mode: pet.mode }) : Response.json({ error: "none" }, { status: 404 });

    let b; try { b = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
    if (!b || typeof b.state !== "object" || !b.state || !Number.isInteger(b.base)) return Response.json({ error: "bad save" }, { status: 400 });
    if (!pet) {
      if (!(await (await hub(this.env, "/claim")).json()).ok) return Response.json({ error: "full" }, { status: 403 });
      pet = { rev: b.base, state: null, alerts: [], subs: [], mode: "all" };
    }
    // Another phone saved since this one last looked: hand back the newer pet instead of overwriting it.
    if (pet.state && b.base !== pet.rev) return Response.json({ rev: pet.rev, state: pet.state, mode: pet.mode }, { status: 409 });
    // A page from before these existed doesn't send them back. Keep what was there.
    for (const k of ["all", "log", "vs", "hall"]) if (b.state[k] === undefined && pet.state?.[k] !== undefined) b.state[k] = pet.state[k];
    pet.rev++; pet.state = b.state; pet.mode = b.mode === "urgent" ? "urgent" : "all";
    pet.alerts = (Array.isArray(b.alerts) ? b.alerts : []).filter(a => a && Number.isFinite(a.t) && typeof a.text === "string")
      .slice(0, 60).map(a => ({ t: a.t, text: a.text.slice(0, 140), ...([0, 1, 2].includes(a.who) && { who: a.who }) })).sort((x, y) => x.t - y.t);
    pet.line = (Array.isArray(b.line) ? b.line : []).filter(x => x && Number.isFinite(x.t) && (x.code === "" || okCode(x.code))).slice(0, 60).map(({ t, code }) => ({ t, code }));
    // [time, species (-1 dead), PWR, belly, pep, messes, sick, asleep, lights]
    const rows = a => (Array.isArray(a) ? a : []).filter(x => Array.isArray(x) && x.length === 9 && x.every(Number.isFinite)).slice(0, 200);
    pet.looks = rows(b.looks);
    // The same for each of the three slots, when the player keeps all three awake. Empty slots are null.
    pet.crew = Array.isArray(b.crew) && b.crew.length === 3 ? b.crew.map(a => a && rows(a)) : [];
    if (b.unsub) pet.subs = pet.subs.filter(s => s.endpoint !== b.unsub);
    if (b.sub) {
      if (!validSub(b.sub)) return Response.json({ error: "bad subscription" }, { status: 400 });
      const { endpoint, keys } = b.sub;
      pet.subs = [...pet.subs.filter(s => s.endpoint !== endpoint), { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }].slice(-4);
    }
    await this.db.put("pet", pet);
    await this.schedule(pet);
    let sent;
    if (b.sub && b.test) sent = await this.send(pet, "Alerts are on. You'll hear from it.");
    return Response.json({ rev: pet.rev, sent });
  }

  // ---------- friends and challenges ----------
  // Both pets are locked in the moment a challenge is sent. Each save carries a "line": what the pet will be, and its
  // PWR, over the next two days if nobody touches it. So the server can lock in a pet whose owner is away.
  async box() {
    const m = (await this.db.get("mail")) || { fc: "", name: "", friends: [], in: [], out: [], fights: [] }, now = Date.now();
    m.in = m.in.filter(c => c.exp > now && c.mine);
    m.recent ||= []; m.words ||= [];
    for (const c of m.out) if (c.status === "sent" && c.exp <= now) c.status = "expired";
    return m;
  }
  save(m) { return this.db.put("mail", m); }
  // What a player may see. Friends' internal addresses are left out.
  view(m) {
    return { fc: m.fc, vc: m.vc || "", name: m.name, friends: m.friends.map(({ fc, name }) => ({ fc, name })), fights: m.fights,
      words: m.words,
      in: m.in.map(({ id, fc, code, exp, mine, say }) => ({ id, fc, code, exp, mine, say: say || "" })), out: m.out.map(({ id, fc, code, exp, status, say }) => ({ id, fc, code, exp, status, say: say || "" })) };
  }

  async mailOp(self, b) {
    let m = await this.box();
    if (!m.fc) { const fc = tag8(); await ask(this.env, "fc:" + fc, "/alias", { to: self }); m = await this.box(); if (!m.fc) { m.fc = fc; await this.save(m); } }
    const f = m.friends.find(x => x.fc === b.fc), peer = d => ask(this.env, f.to, "/peer", d);
    if (b.op === "name") { m.name = word(b.name, 14); await this.save(m); }
    if (b.op === "view" && !m.vc) { const vc = tag8() + tag8(); await ask(this.env, "vc:" + vc, "/alias", { to: self }); m = await this.box(); if (!m.vc) { m.vc = vc; await this.save(m); } }
    if (b.op === "ack") { m.fights = m.fights.filter(x => !(Array.isArray(b.ids) && b.ids.includes(x.id))); await this.save(m); }
    if (b.op === "link") {
      if (!okCode(b.code)) return { error: "That friend code doesn't look right." };
      if (b.code === m.fc) return { error: "That's your own friend code." };
      if (m.friends.some(x => x.fc === b.code)) return { error: "You two are already linked." };
      if (m.friends.length >= 6) return { error: "You can link up to 6 friends." };
      const { to } = (await ask(this.env, "fc:" + b.code, "/alias", {})).data;
      if (!to) return { error: "Nobody has that friend code. Look for a typo." };
      const r = await ask(this.env, to, "/peer", { op: "link", fc: m.fc, to: self, name: m.name });
      if (r.data.error) return r.data;
      m = await this.box(); if (!m.friends.some(x => x.fc === b.code)) m.friends.push({ fc: b.code, to, name: r.data.name }); await this.save(m);
    }
    if (b.op === "unlink" && f) { await peer({ op: "unlink", fc: m.fc }); m = await this.box(); this.drop(m, f.fc); await this.save(m); }
    if (b.op === "challenge") {
      if (!f) return { error: "You're not linked with them any more." };
      if (!okCode(b.code)) return { error: "That didn't send. Try again." };
      if (m.in.some(c => c.fc === f.fc)) return { error: "They already challenged you. Answer that one first." };
      if (m.out.some(c => c.fc === f.fc && c.status === "sent")) return { error: "You already have a challenge waiting." };
      const c = { id: tag8(), fc: f.fc, code: b.code, born: Number(b.born) || 0, exp: Date.now() + DAY, status: "sent", seed: tag8(), say: line60(b.say) };
      m.out = m.out.filter(x => x.fc !== f.fc).concat(c); await this.save(m);
      const r = await peer({ op: "challenge", id: c.id, fc: m.fc, name: m.name, code: c.code, exp: c.exp, pet: word(b.pet, 14), say: c.say });
      if (r.data.error) { m = await this.box(); m.out = m.out.filter(x => x.id !== c.id); await this.save(m); return r.data; }
      m = await this.box();
    }
    if (b.op === "cancel" && f) { const c = m.out.find(x => x.fc === f.fc); m.out = m.out.filter(x => x !== c); await this.save(m); if (c) await peer({ op: "cancel", id: c.id }); m = await this.box(); }
    if (b.op === "decline" && f) { const c = m.in.find(x => x.fc === f.fc); m.in = m.in.filter(x => x !== c); await this.save(m); if (c) await peer({ op: "declined", id: c.id, name: m.name }); m = await this.box(); }
    if (b.op === "accept") {
      const c = f && m.in.find(x => x.fc === f.fc && x.id === b.id);
      if (!c) return m.fights.some(x => x.id === b.id) ? this.view(m) : { error: "That challenge is gone." };
      const r = await peer({ op: "settle", id: c.id, code: c.mine, name: m.name });
      m = await this.box(); m.in = m.in.filter(x => x.id !== c.id);
      if (!r.data.error && !m.fights.some(x => x.id === c.id)) m.fights.push({ id: c.id, fc: f.fc, seed: r.data.seed, me: r.data.foe, born: c.born, foe: c.code });
      if (!r.data.error) this.remember(m, c.id, f.fc);
      await this.save(m); if (r.data.error && !m.fights.some(x => x.id === c.id)) return r.data;
    }
    // The winner may leave one line about a finished fight. The server doesn't know who won, only that the two of them fought.
    if (b.op === "taunt") {
      const x = m.recent.find(x => x.id === b.id && x.fc === b.fc), text = line60(b.say);
      if (!f || !x) return { error: "That fight is too old to talk about." };
      if (x.said) return { error: "You already had the last word." };
      if (!text) return { error: "Say something first." };
      x.said = 1; await this.save(m);
      const r = await peer({ op: "word", id: b.id, fc: m.fc, name: m.name, say: text });
      if (r.data.error) return r.data;
      m = await this.box();
    }
    return this.view(m);
  }
  remember(m, id, fc) { if (!m.recent.some(x => x.id === id)) m.recent = m.recent.concat({ id, fc }).slice(-20); }
  drop(m, fc) { m.words = m.words.filter(x => x.fc !== fc); m.recent = m.recent.filter(x => x.fc !== fc); m.friends = m.friends.filter(x => x.fc !== fc); m.in = m.in.filter(x => x.fc !== fc); m.out = m.out.filter(x => x.fc !== fc); }

  // Messages from another pet's object.
  async peerOp(d) {
    const m = await this.box(); let text = "", out = { ok: true };
    const f = m.friends.find(x => x.fc === d.fc);
    if (d.op === "link") { if (!f) { if (m.friends.length >= 6) return { error: "They can't link any more friends." }; m.friends.push({ fc: d.fc, to: d.to, name: d.name }); text = (d.name || "A friend") + " linked up with you."; } out = { name: m.name }; }
    if (d.op === "unlink") this.drop(m, d.fc);
    if (d.op === "challenge") {
      if (!f) return { error: "They unlinked from you." };
      if (m.out.some(c => c.fc === d.fc && c.status === "sent")) return { error: "They just challenged you too. Answer that one." };
      const pet = await this.db.get("pet"), now = Date.now(), mine = (pet.line || []).filter(x => x.t <= now + 6e4).at(-1);
      if (!mine) return { error: "They need to open the updated game once before you can challenge them." };
      if (!mine.code) return { error: "They don't have a living pet right now." };
      f.name = d.name; m.in = m.in.filter(c => c.fc !== d.fc).concat({ id: d.id, fc: d.fc, code: d.code, exp: d.exp, mine: mine.code, born: Number(pet.state.pid || pet.state.born) || 0, say: line60(d.say) });
      text = (d.name ? d.name + "'s " : "") + (d.pet || "A Scrapling") + " wants a fight" + (d.say ? `: "${line60(d.say)}"` : ".") + " Both pets are locked in. You have 24 hours.";
    }
    if (d.op === "word") {
      if (!f || !m.recent.some(x => x.id === d.id && x.fc === d.fc)) return { error: "They can't hear you any more." };
      m.words = m.words.filter(x => x.fc !== d.fc).concat({ id: d.id, fc: d.fc, text: line60(d.say) });
      text = (d.name || "Your friend") + " has something to say about your fight.";
    }
    if (d.op === "cancel") m.in = m.in.filter(c => c.id !== d.id);
    const c = m.out.find(x => x.id === d.id && x.status === "sent"), who = c && m.friends.find(x => x.fc === c.fc);
    if (d.op === "declined" && c) { c.status = "declined"; text = (d.name || "Your friend") + " turned down the fight."; }
    if (d.op === "settle") {
      const done = m.fights.find(x => x.id === d.id);
      if (done) return { seed: done.seed, foe: done.foe }; // a repeated accept gets the same fight
      if (!c) return { error: "That challenge ran out or was called off." };
      const seed = c.seed; if (who) who.name = d.name;
      m.out = m.out.filter(x => x !== c); m.fights = m.fights.concat({ id: c.id, fc: c.fc, seed, me: c.code, born: c.born, foe: d.code }).slice(-10);
      this.remember(m, c.id, c.fc); text = (d.name || "Your friend") + " accepted. Come watch the fight."; out = { seed, foe: d.code };
    }
    await this.save(m);
    if (text) await this.send(await this.db.get("pet"), text, "fight");
    return out;
  }

  async schedule(pet) {
    if (pet.alerts.length && pet.subs.length) await this.db.setAlarm(Math.max(Date.now() + 500, pet.alerts[0].t));
    else await this.db.deleteAlarm();
  }

  async alarm() {
    const pet = await this.db.get("pet"); if (!pet) return;
    const now = Date.now() + 1000, due = pet.alerts.filter(a => a.t <= now);
    pet.alerts = pet.alerts.filter(a => a.t > now);
    await this.db.put("pet", pet); await this.schedule(pet);
    // One alert per pet, each with its own tag, so pets that want something at the same moment don't hide each other.
    const last = new Map(due.map(a => [a.who ?? "", a.text]));
    for (const [who, text] of last) await this.send(await this.db.get("pet"), text, who === "" ? undefined : "pet" + who);
  }

  async send(pet, text, tag) {
    if (!pet.subs.length) return [];
    const vapid = await (await hub(this.env, "/key")).json(), gone = [], codes = [];
    for (const s of pet.subs) {
      try { const r = await push(s, JSON.stringify({ body: text, tag }), vapid); codes.push(r.status); if (r.status === 404 || r.status === 410) gone.push(s.endpoint); }
      catch (e) { codes.push(0); console.error("push failed", e.message); }
    }
    if (gone.length) { const p = await this.db.get("pet"); p.subs = p.subs.filter(s => !gone.includes(s.endpoint)); await this.db.put("pet", p); }
    return codes;
  }

  // The server makes its own notification signing key the first time it's needed, so there are no secrets to set up.
  async keys() {
    let k = await this.db.get("vapid");
    if (!k) {
      const p = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
      k = { pub: b64(await crypto.subtle.exportKey("raw", p.publicKey)), jwk: await crypto.subtle.exportKey("jwk", p.privateKey) };
      const had = await this.db.get("vapid"); if (had) return had;
      await this.db.put("vapid", k);
    }
    return k;
  }
}

// ---------- web push (RFC 8291 encryption, RFC 8292 signing) ----------
const enc = new TextEncoder();
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const un64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
const join = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
// Only real push services, so nobody can point this server at other sites.
const HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
function validSub(s) {
  try {
    const u = new URL(s.endpoint);
    return u.protocol === "https:" && s.endpoint.length < 1000 && HOSTS.some(h => h.test(u.hostname)) && un64(s.keys.p256dh).length === 65 && un64(s.keys.auth).length === 16;
  } catch { return false; }
}
async function hkdf(salt, ikm, info, n) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}
async function push(sub, text, vapid) {
  const ua = un64(sub.keys.p256dh), auth = un64(sub.keys.auth), curve = { name: "ECDH", namedCurve: "P-256" };
  const pair = await crypto.subtle.generateKey(curve, true, ["deriveBits"]);
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", ua, curve, false, []) }, pair.privateKey, 256));
  const ikm = await hkdf(auth, shared, join(enc.encode("WebPush: info\0"), ua, as), 32), salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const iv = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, join(enc.encode(text), new Uint8Array([2]))));
  const body = join(salt, new Uint8Array([0, 0, 16, 0, 65]), as, data);
  const part = o => b64(enc.encode(JSON.stringify(o)));
  const head = part({ typ: "JWT", alg: "ES256" }) + "." + part({ aud: new URL(sub.endpoint).origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "https://tenderfingers.github.io/scraplings/" });
  const sk = await crypto.subtle.importKey("jwk", vapid.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const jwt = head + "." + b64(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, sk, enc.encode(head)));
  return fetch(sub.endpoint, { method: "POST", body, headers: { authorization: `vapid t=${jwt}, k=${vapid.pub}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "14400", urgency: "high" }, signal: AbortSignal.timeout(8000) });
}
