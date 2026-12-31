import assert from "node:assert/strict";
import crypto from "node:crypto";
import { makeEnv, worker } from "./fake.mjs";
const env = makeEnv(), sent = [], realFetch = globalThis.fetch; let status = 201;
globalThis.fetch = async (u, i) => { sent.push({ u, ...i }); return new Response(null, { status }); };
const ID = "0123456789ABCDEFGHJK";
const req = async (method, body, id = ID, path = "/pet") => { const r = await worker.fetch(new Request("https://x" + path, { method, headers: { "x-pet": id }, body: body && JSON.stringify(body) }), env); return { s: r.status, d: await r.json() }; };
const b = x => Buffer.from(x).toString("base64url");
// a pretend phone, with keys to decrypt what the server sends
const ua = crypto.createECDH("prime256v1"); ua.generateKeys(); const auth = crypto.randomBytes(16);
const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: b(ua.getPublicKey()), auth: b(auth) } };
function open(m) {
  const d = Buffer.from(m.body), salt = d.subarray(0, 16), as = d.subarray(21, 86), ct = d.subarray(86), h = (s, k, i, n) => Buffer.from(crypto.hkdfSync("sha256", k, s, i, n));
  const ikm = h(auth, ua.computeSecret(as), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), as]), 32);
  const c = crypto.createDecipheriv("aes-128-gcm", h(salt, ikm, "Content-Encoding: aes128gcm\0", 16), h(salt, ikm, "Content-Encoding: nonce\0", 12));
  c.setAuthTag(ct.subarray(-16)); const p = Buffer.concat([c.update(ct.subarray(0, -16)), c.final()]); assert.equal(p.at(-1), 2); return JSON.parse(p.subarray(0, -1)).body;
}
assert.equal((await req("GET")).s, 404);
assert.equal((await req("GET", null, "short")).s, 400);
assert.deepEqual((await req("PUT", { base: 0, state: { v: 1, hun: 3 } })).d, { rev: 1 });
assert.equal((await req("GET")).d.state.hun, 3);
const clash = await req("PUT", { base: 0, state: { v: 1, hun: 0 } });
assert.equal(clash.s, 409); assert.equal(clash.d.state.hun, 3);
assert.equal((await req("PUT", { base: 1, state: { v: 1 }, sub: { ...sub, endpoint: "https://evil.example/x" } })).s, 400);
const now = Date.now(), alerts = [{ t: now + 9e6, text: "later" }, { t: now - 5, text: "first" }, { t: now - 1, text: "second" }];
const on = await req("PUT", { base: 1, state: { v: 1 }, alerts, sub, test: true });
assert.deepEqual(on.d.sent, [201]); assert.match(open(sent[0]), /Alerts are on/);
// signature check
const [, t, k] = sent[0].headers.authorization.match(/^vapid t=(.+), k=(.+)$/), [h, p, sg] = t.split("."), raw = Buffer.from(k, "base64url");
const pub = crypto.createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: b(raw.subarray(1, 33)), y: b(raw.subarray(33)) } });
assert.ok(crypto.verify("sha256", Buffer.from(h + "." + p), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(sg, "base64url")));
assert.equal(JSON.parse(Buffer.from(p, "base64url")).aud, "https://web.push.apple.com"); assert.equal((await req("GET", null, ID, "/key")).d.key, k);
const o = env.all.get("pet:" + ID); await o.pet.alarm();
assert.equal(sent.length, 2); assert.equal(open(sent[1]), "second"); assert.equal(o.at, alerts[0].t);
status = 410; o.m.get("pet").alerts[0].t = now; await o.pet.alarm(); assert.equal(o.m.get("pet").subs.length, 0); assert.equal(o.at, null);
let full = 0; for (let i = 0; i < 30; i++) full += (await req("PUT", { base: 0, state: { v: 1 } }, ID.slice(0, 18) + String(i + 10))).s === 403; assert.equal(full, 6);
globalThis.fetch = realFetch; console.log("server tests passed");
