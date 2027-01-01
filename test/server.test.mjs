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
{ // three pets that want something at once: one alert each, and the newest for each pet
  const ID3 = "5".repeat(20), n = Date.now(), had = sent.length;
  await req("PUT", { base: 0, state: { v: 1, all: 1 }, sub, alerts: [{ t: n - 9, text: "old a", who: 0 }, { t: n - 5, text: "a", who: 0 }, { t: n - 5, text: "b", who: 1 }, { t: n - 5, text: "c", who: 2 }] }, ID3);
  await env.all.get("pet:" + ID3).pet.alarm(); assert.deepEqual(sent.slice(had).map(open), ["a", "b", "c"]);
  await req("PUT", { base: 1, state: { v: 1 } }, ID3); assert.equal((await req("GET", null, ID3)).d.state.all, 1);
  await req("PUT", { base: 2, state: { v: 1, all: 0, hall: [{ pid: 1 }], log: [[1]] } }, ID3); await req("PUT", { base: 3, state: { v: 1 } }, ID3);
  { const s = (await req("GET", null, ID3)).d.state; assert.deepEqual([s.hall, s.log, s.all], [[{ pid: 1 }], [[1]], 0]); }
  await req("PUT", { base: 4, state: { v: 1, all: 0 } }, ID3); assert.equal((await req("GET", null, ID3)).d.state.all, 0);
}
status = 410; o.m.get("pet").alerts[0].t = now; await o.pet.alarm(); assert.equal(o.m.get("pet").subs.length, 0); assert.equal(o.at, null);
// friends and challenges
status = 201; const P = "AAAAAAAAAAAAAAAAAAAA", Q = "BBBBBBBBBBBBBBBBBBBB", m = (id, x) => req("POST", x, id, "/mail");
assert.equal((await m(P, {})).s, 404);
for (const id of [P, Q]) await req("PUT", { base: 0, state: { v: 1, born: id === P ? 5 : 7 }, sub, line: id === Q ? [{ t: 0, code: "22222222" }, { t: Date.now() + 9e5, code: "33333333" }] : [] }, id);
const pf = (await m(P, { op: "name", name: "Al<b>" })).d, qf = (await m(Q, { op: "name", name: "Bo" })).d.fc; assert.equal(pf.name, "Alb");
assert.match((await m(P, { op: "link", code: "ZZZZZZZZ" })).d.error, /Nobody/); assert.match((await m(P, { op: "link", code: pf.fc })).d.error, /own/);
assert.deepEqual((await m(P, { op: "link", code: qf })).d.friends, [{ fc: qf, name: "Bo" }]);
let q = (await m(Q, {})).d; assert.deepEqual(q.friends, [{ fc: pf.fc, name: "Alb" }]); assert.ok(!JSON.stringify(q).includes(P));
const go = () => m(P, { op: "challenge", fc: qf, code: "11111111", born: 5, pet: "Blip" });
assert.equal((await go()).d.out[0].status, "sent"); assert.match(open(sent.at(-1)), /Alb's Blip wants a fight/);
assert.match((await go()).d.error, /already have/); assert.match((await m(Q, { op: "challenge", fc: pf.fc, code: "22222222" })).d.error, /already challenged you/);
await m(Q, { op: "decline", fc: pf.fc }); assert.equal((await m(P, {})).d.out[0].status, "declined");
await go(); await m(P, { op: "cancel", fc: qf }); assert.equal((await m(Q, {})).d.in.length, 0);
await go(); q = (await m(Q, {})).d; const id = q.in[0].id, yes = { op: "accept", id, fc: pf.fc, code: "44444444", born: 9 };
assert.equal(q.in[0].mine, "22222222"); assert.ok(!JSON.stringify((await m(P, {})).d.out).includes("22222222")); // challenger can't peek
await req("PUT", { base: 1, state: { v: 1, born: 7 }, sub, line: [{ t: 0, code: "55555555" }] }, Q); // training after the challenge changes nothing
const both = await Promise.all([m(Q, yes), m(Q, yes)]); assert.ok(both.some(r => r.s === 200));
q = (await m(Q, {})).d; const pv = (await m(P, {})).d; assert.equal(q.fights.length, 1); assert.equal(pv.fights.length, 1);
assert.equal(q.fights[0].seed, pv.fights[0].seed); assert.deepEqual([pv.fights[0].me, pv.fights[0].foe, pv.fights[0].born, q.fights[0].me, q.fights[0].born], ["11111111", "22222222", 5, "22222222", 7]);
assert.equal((await m(P, { op: "ack", ids: [id] })).d.fights.length, 0); assert.match(open(sent.at(-1)), /Bo accepted/);
await go(); for (const x of [P, Q]) { const k = env.all.get("pet:" + x).m.get("mail"); for (const c of [...k.in, ...k.out]) c.exp = 1; }
assert.equal((await m(P, {})).d.out[0].status, "expired"); assert.equal((await m(Q, {})).d.in.length, 0);
await go(); assert.deepEqual((await m(Q, { op: "unlink", fc: pf.fc })).d.friends, []); assert.deepEqual((await m(P, {})).d.friends, []);
await m(P, { op: "link", code: qf }); await req("PUT", { base: 2, state: { v: 1 }, line: [{ t: 0, code: "" }] }, Q);
assert.match((await go()).d.error, /living pet/); assert.deepEqual((await m(P, {})).d.out, []);
const seen = [[1, 2, 30, 4, 3, 1, 0, 0, 1]]; await req("PUT", { base: 3, state: { v: 1 }, looks: [...seen, ["x"], [1, 2]] }, Q);
const vc = (await m(Q, { op: "view" })).d.vc; assert.match(vc, /^[0-9A-Z]{16}$/); assert.equal((await m(Q, { op: "view" })).d.vc, vc);
const peek = c => worker.fetch(new Request("https://x/view/" + c), env).then(async r => ({ s: r.status, d: await r.json() }));
assert.deepEqual((await peek(vc)).d, { looks: seen, crew: [], slot: 0, fights: [] }); assert.equal((await peek("0".repeat(16))).s, 404);
const A3 = "3".repeat(20); await req("PUT", { base: 0, state: { v: 1, slot: 2 }, looks: seen, crew: [seen, null, [[1, 2], ...seen]] }, A3);
assert.deepEqual((await peek((await req("POST", { op: "view" }, A3, "/mail")).d.vc)).d.crew, [seen, null, seen]);
{ // taunts: a line with the challenge, then one from the winner
  const X = "7".repeat(20), Y = "8".repeat(20), c8 = "AAAAAAAA", p = (id, b) => req("POST", b, id, "/mail");
  for (const id of [X, Y]) await req("PUT", { base: 0, state: { v: 1, pid: 1 }, line: [{ t: 0, code: "BBBBBBBB" }] }, id);
  const fx = (await p(X, { op: "name", name: "Al" })).d.fc, fy = (await p(Y, { op: "name", name: "Bo" })).d.fc; await p(X, { op: "link", code: fy });
  await p(X, { op: "challenge", fc: fy, code: c8, say: "  hi\u202e\n there  " + "z".repeat(99) });
  let y = (await p(Y, {})).d; assert.ok(y.in[0].say.startsWith("hi there z")); assert.equal([...y.in[0].say].length, 60); assert.equal((await p(X, {})).d.out[0].say, y.in[0].say);
  const id = y.in[0].id; assert.equal((await p(X, { op: "taunt", fc: fy, id, say: "early" })).s, 409);
  await p(Y, { op: "accept", fc: fx, id }); assert.equal((await p(X, { op: "taunt", fc: fy, id, say: " " })).s, 409);
  assert.equal((await p(X, { op: "taunt", fc: fy, id, say: "swept" })).s, 200); assert.equal((await p(X, { op: "taunt", fc: fy, id, say: "again" })).s, 409);
  y = (await p(Y, {})).d; assert.deepEqual(y.words, [{ id, fc: fx, text: "swept" }]); assert.equal((await p(ID, { op: "taunt", fc: fy, id, say: "x" })).s, 409);
  await p(X, { op: "unlink", fc: fy }); assert.deepEqual((await p(Y, {})).d.words, []);
}
let full = 0; for (let i = 0; i < 30; i++) full += (await req("PUT", { base: 0, state: { v: 1 } }, ID.slice(0, 18) + String(i + 10))).s === 403; assert.equal(full, 12);
globalThis.fetch = realFetch; console.log("server tests passed");
