// Shows alerts sent by the Scraplings server, and opens the game when one is tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {}; try { d = e.data.json(); } catch {}
  e.waitUntil(Promise.all([self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(w => w.forEach(c => c.postMessage("mail"))), self.registration.showNotification("Scraplings", { body: d.body || "Your pet wants something.", icon: "icons/192.png", tag: d.tag || "scraplings", renotify: true })]));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(w => { const c = w.find(x => x.url.startsWith(self.registration.scope)); return c ? c.focus() : self.clients.openWindow("./"); }));
});
