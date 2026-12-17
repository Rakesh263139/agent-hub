"use strict";

const CACHE_NAME = "agent-hub-v1";
const STATIC_FILES = [
  "/",
  "/index.html",
  "/manifest.json"
];

// Activate new service worker immediately.
self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(STATIC_FILES))
      .then(() => self.skipWaiting())
  );
});

// Remove old caches after deployment.
self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

// Network-first: deployed files are fetched from the server first.
self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);

    try {
      const response = await fetch(request, { cache: "no-store" });

      if (response && response.ok) {
        await cache.put(request, response.clone());
      }

      return response;
    } catch (error) {
      const cached = await cache.match(request);

      if (cached) return cached;

      if (request.mode === "navigate") {
        const fallback = await cache.match("/index.html");
        if (fallback) return fallback;
      }

      return new Response("You are offline. Please try again.", {
        status: 503,
        headers: { "Content-Type": "text/plain" }
      });
    }
  })());
});
