// Scraplings server: keeps one copy of each pet and sends its alerts.
// The phone works out when the pet will next need something and sends that list along with the save.
// This server only stores the list and sends each alert when its time comes.
const MAX_PETS = 25;
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "x-pet,content-type", "access-control-allow-methods": "GET,PUT,OPTIONS", "access-control-max-age": "86400" };
const reply = (data, status = 200) => Response.json(data, { status, headers: { ...CORS, "cache-control": "no-store" } });
const hub = (env, path) => env.PETS.get(env.PETS.idFromName("hub")).fetch("https://do" + path);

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
      if (body && body.length > 40000) return reply({ error: "too big" }, 413);
      const r = await env.PETS.get(env.PETS.idFromName("pet:" + id)).fetch("https://do/pet", { method: req.method, body });
      return reply(await r.json(), r.status);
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
    pet.rev++; pet.state = b.state; pet.mode = b.mode === "urgent" ? "urgent" : "all";
    pet.alerts = (Array.isArray(b.alerts) ? b.alerts : []).filter(a => a && Number.isFinite(a.t) && typeof a.text === "string")
      .slice(0, 60).map(a => ({ t: a.t, text: a.text.slice(0, 140) })).sort((x, y) => x.t - y.t);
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

  async schedule(pet) {
    if (pet.alerts.length && pet.subs.length) await this.db.setAlarm(Math.max(Date.now() + 500, pet.alerts[0].t));
    else await this.db.deleteAlarm();
  }

  async alarm() {
    const pet = await this.db.get("pet"); if (!pet) return;
    const now = Date.now() + 1000, due = pet.alerts.filter(a => a.t <= now);
    pet.alerts = pet.alerts.filter(a => a.t > now);
    await this.db.put("pet", pet); await this.schedule(pet);
    if (due.length) await this.send(pet, due.at(-1).text);
  }

  async send(pet, text) {
    const vapid = await (await hub(this.env, "/key")).json(), gone = [], codes = [];
    for (const s of pet.subs) {
      try { const r = await push(s, JSON.stringify({ body: text }), vapid); codes.push(r.status); if (r.status === 404 || r.status === 410) gone.push(s.endpoint); }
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
  return fetch(sub.endpoint, { method: "POST", body, headers: { authorization: `vapid t=${jwt}, k=${vapid.pub}`, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "14400", urgency: "high" } });
}
