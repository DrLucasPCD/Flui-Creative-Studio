const CACHE_NAME = "flui-creative-studio-v113";
const APP_SHELL = [
  "/",
  "/index.html",
  "/styles.css?v=113",
  "/speech-captions.js?v=113",
  "/voice-memory.js?v=113",
  "/voice-adapter.js?v=113",
  "/voice-training.js?v=113",
  "/app.js?v=113",
  "/vendor/mediabunny-1.48.1.min.mjs",
  "/manifest.webmanifest",
  "/filters/catalog.json",
  "/assets/flui-commercial-vertical.mp4",
  "/assets/flui-commercial-horizontal.mp4",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32-v53.png",
  "/icons/waveform-icon.svg",
  "/icons/waveform-mark.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET" || !event.request.url.startsWith(self.location.origin)) return;

  if (new URL(event.request.url).pathname.startsWith("/voice/")) return;

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", copy));
          return response;
        })
        .catch(() => caches.match("/index.html")),
    );
    return;
  }

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});
