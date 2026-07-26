/* Service worker: la app abre aunque no haya red.

   Estrategia: red primero, cache como respaldo. Así un despliegue nuevo llega
   de inmediato (nada de quedarse con una versión vieja pegada) y, sin
   conexión, se sirve lo último que funcionó. El estado de la familia (/api)
   nunca se cachea: de eso ya se encarga app.js con localStorage. */
"use strict";

const CACHE = "family-points-v2";
const SHELL = [
  "/", "/app.js", "/points.js", "/styles.css", "/icon.svg", "/manifest.webmanifest",
  "/fonts/fraunces-latin.woff2", "/fonts/instrument-sans-latin.woff2",
];

// /f/CODE devuelve el mismo index.html que /, así que se guarda una sola
// entrada en vez de una por familia.
const isShell = (url) => url.pathname === "/" || url.pathname.startsWith("/f/");

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) return; // el estado siempre va a la red
  e.respondWith(networkFirst(req, url));
});

async function networkFirst(req, url) {
  const key = isShell(url) ? "/" : req;
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(CACHE)).put(key, res.clone());
    return res;
  } catch (err) {
    const cached = await caches.match(key);
    if (cached) return cached;
    throw err;
  }
}
