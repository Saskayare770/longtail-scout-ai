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
    return url.origin === self.location.origin ? url.pathname + url.search : "/alerts";
  } catch {
    return "/alerts";
  }
}

function text(value, max, fallback) {
  return typeof value === "string" && value.trim() ? value.slice(0, max) : fallback;
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = text(data.title, 120, "Longtail Scout");
  const options = {
    body: text(data.body, 300, ""),
    tag: text(data.tag, 64, undefined),
    data: { url: safePath(data.url) },
    icon: "/pwa-icon/192",
    badge: "/pwa-icon/96",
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

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = safePath(event.notification.data && event.notification.data.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        await client.focus();
        if ("navigate" in client) {
          try {
            await client.navigate(path);
          } catch {
            // Some browsers refuse navigate() for uncontrolled clients; the tab is focused anyway.
          }
        }
        return;
      }
      await self.clients.openWindow(path);
    })(),
  );
});
