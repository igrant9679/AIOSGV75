// Daedalus's service worker (rules 86, 137): shows what the machine sent, opens the Inbox when tapped, and, when a
// page can't load at all (offline, no machine answering, or a host that says 502 while the web front restarts: rule 258),
// shows offline.html instead of the browser's or the host's error, at the page's own address: it opens it when it can.
// It caches only that page and its icon: everything else always comes from the machine, so nothing is ever stale.
const OFFLINE = "mc-offline-v2";
const away = (or) => caches.match("/offline.html").then((m) => m || or);
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(OFFLINE).then((c) => c.addAll(["/offline.html", "/icons/icon-192.png"])).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("mc-offline-") && k !== OFFLINE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  if (r.mode === "navigate") {
    e.respondWith(fetch(r).then((a) => (a.status === 502 || a.status === 503 || a.status === 504 ? away(a) : a), () => away(Response.error())));
    return;
  }
  if (new URL(r.url).pathname === "/icons/icon-192.png") {
    const kept = (or) => caches.match(r).then((m) => m || or);
    e.respondWith(fetch(r).then((a) => (a.status < 500 ? a : kept(a)), () => kept(Response.error())));
  }
});
// Where a tap goes (rule 257). `url` is a page of the machine this browser is on; `front` opens it on the web front in the
// right network, because the web front remembers the last network looked at. A browser on a machine itself has no
// /_front pages: an alert of another network (`away`) goes through the machine, which knows its own web front's
// address (a message never names a site), and everything else opens the machine's own page.
const ON_MACHINE = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(self.location.hostname);
const page = (u) => typeof u === "string" && u.charAt(0) === "/" && u.charAt(1) !== "/" && u.charAt(1) !== "\\";
function target(n) {
  const url = page(n.url) ? n.url : "/inbox";
  if (!page(n.front) || n.front.indexOf("/_front/env/") !== 0) return url;
  if (!ON_MACHINE) return n.front;
  return n.away === true ? "/api/web-front/open?to=" + encodeURIComponent(n.front) : url;
}
self.addEventListener("push", (e) => {
  let n = {};
  try {
    n = e.data ? e.data.json() : {};
  } catch (err) {
    n = { body: e.data ? e.data.text() : "" };
  }
  const title = typeof n.title === "string" && n.title ? n.title.slice(0, 80) : "Daedalus";
  const url = target(n);
  const tag = typeof n.tag === "string" && n.tag ? n.tag : undefined;
  // one tag, one notification: the newer one takes the older one's place, and has to ring like any other (renotify)
  const shown = self.registration.showNotification(title, { body: typeof n.body === "string" ? n.body.slice(0, 400) : "", tag: tag, renotify: Boolean(tag), icon: "/apple-icon.png", badge: "/apple-icon.png", data: { url: url } });
  // rule 259: what is settled leaves with the next alert. Never by a message of its own: a browser shows something for
  // every message it gets, and Safari ends the subscription of a site that doesn't
  const done = (Array.isArray(n.done) ? n.done : []).filter((t) => typeof t === "string" && t && t !== tag);
  e.waitUntil(shown.then(() => (done.length ? takeAway((x) => done.indexOf(x.tag) >= 0) : undefined)));
});
/** Close the shown notifications `which` picks. A browser that can't list them keeps them. */
function takeAway(which) {
  if (!self.registration.getNotifications) return Promise.resolve();
  return self.registration.getNotifications().then((l) => l.filter(which).forEach((x) => x.close())).catch(() => {});
}
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/inbox";
  if (url.indexOf("/api/web-front/open?") === 0) return e.waitUntil(self.clients.openWindow(url)); // another site: not in the window that shows this machine
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) {
          // a window this worker doesn't steer refuses: it is told where to go instead (components/AppChrome.tsx)
          const tell = () => c.postMessage({ type: "mc-open", url: url });
          if ("navigate" in c) Promise.resolve(c.navigate(url)).catch(tell);
          else tell();
          return c.focus();
        }
      }
      return self.clients.openWindow(url);
    }),
  );
});
