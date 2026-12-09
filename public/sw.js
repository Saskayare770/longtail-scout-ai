/*
 * Longtail Scout service worker: shows alert notifications sent by the
 * server (Web Push). It caches nothing and never intercepts requests.
 */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/** Only same-site paths are ever opened from a notification. */
function safePath(value) {
  try {
    const url = new URL(typeof value === "string" && value ? value : "/alerts", self.location.origin);
    // A path that normalises to "//host" would leave the site when opened.
    return url.origin === self.location.origin && !url.pathname.startsWith("//") ? url.pathname + url.search : "/alerts";
  } catch {
    return "/alerts";
  }
}

function text(value, max, fallback) {
  return typeof value === "string" && value.trim() ? value.slice(0, max) : fallback;
}

self.addEventListener("push", (event) => {
  // Every push must show a notification, whatever it carries: browsers (Safari/iOS
  // above all) revoke the subscription after pushes that show nothing.
  let data = {};
  try {
    const parsed = event.data ? event.data.json() : null;
    data = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    data = {};
  }
  const title = text(data.title, 120, "Longtail Scout");
  const options = {
    body: text(data.body, 300, ""),
    tag: text(data.tag, 64, undefined),
    data: { url: safePath(data.url) },
    icon: "/brand/icon-192.png",
    // Android draws the badge from the alpha channel only: a white silhouette of the logo.
    badge: "/brand/badge-96.png",
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
      // Open tabs refresh their alert list right away.
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: "ltsai:alert" });
    })(),
  );
});

/** The same-site path (with query) a window is showing, or null for other sites and unreadable URLs. */
function windowPath(client) {
  try {
    const url = new URL(client.url);
    return url.origin === self.location.origin ? url.pathname + url.search : null;
  } catch {
    return null;
  }
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  const pathname = new URL(path, self.location.origin).pathname;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      // Reuse a tab that already shows that page; never take over a tab the person is using for something else.
      const open =
        windows.find((client) => windowPath(client) === path) ||
        windows.find((client) => {
          const current = windowPath(client);
          return current !== null && new URL(current, self.location.origin).pathname === pathname;
        });
      if (open) {
        try {
          await open.focus();
          return;
        } catch {
          // Focus can be refused (no user activation in some browsers): open a window instead.
        }
      }
      await self.clients.openWindow(path);
    })(),
  );
});
