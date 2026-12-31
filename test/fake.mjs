// Stand-in for Cloudflare's storage, so the server can run under plain Node.
import worker, { Pet } from "../server/worker.js";
export function makeEnv() {
  const all = new Map(), env = { PETS: { idFromName: n => n, get(n) {
    if (!all.has(n)) { const m = new Map(), o = { m, at: null }; o.pet = new Pet({ storage: {
      get: async k => structuredClone(m.get(k)), put: async (k, v) => { m.set(k, structuredClone(v)); }, setAlarm: async t => { o.at = t; }, deleteAlarm: async () => { o.at = null; } } }, env); all.set(n, o); }
    return { fetch: (u, i) => all.get(n).pet.fetch(new Request(u, i)) }; } }, all };
  return env;
}
export { worker };
