// Daedalus's notification worker (rule 86): shows what the machine sent, and opens the Inbox when tapped.
// It caches nothing and touches no page: the app works the same with or without it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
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
