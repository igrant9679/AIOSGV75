// Daedalus's service worker (rules 86, 137): shows what the machine sent, opens the Inbox when tapped, and, when a
// page can't load at all (offline, or no machine answering), shows offline.html instead of the browser's error.
// It caches only that page and its icon: everything else always comes from the machine, so nothing is ever stale.
const OFFLINE = "mc-offline-v1";
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(OFFLINE).then((c) => c.addAll(["/offline.html", "/icons/icon-192.png"])).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("mc-offline-") && k !== OFFLINE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).catch(() => caches.match("/offline.html").then((m) => m || Response.error())));
    return;
  }
  if (new URL(r.url).pathname === "/icons/icon-192.png") e.respondWith(fetch(r).catch(() => caches.match(r).then((m) => m || Response.error())));
});
self.addEventListener("push", (e) => {
  let n = {};
  try {
    n = e.data ? e.data.json() : {};
  } catch (err) {
    n = { body: e.data ? e.data.text() : "" };
  }
  const title = typeof n.title === "string" && n.title ? n.title.slice(0, 80) : "Daedalus";
  const url = typeof n.url === "string" && n.url.charAt(0) === "/" && n.url.charAt(1) !== "/" ? n.url : "/inbox";
  e.waitUntil(self.registration.showNotification(title, { body: typeof n.body === "string" ? n.body.slice(0, 240) : "", tag: typeof n.tag === "string" ? n.tag : undefined, icon: "/apple-icon.png", badge: "/apple-icon.png", data: { url: url } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/inbox";
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          if ("navigate" in c) c.navigate(url);
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
