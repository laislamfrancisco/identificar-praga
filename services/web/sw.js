/* Service worker — app shell + modelo BioCLIP + onnxruntime-web (offline) */
const CACHE_APP = "app-pragas-v3";          // mude ao publicar nova versão do app (HTML/CSS/JS)
const CACHE_MODELO = "modelo-bioclip-1";    // mude quando trocar o .onnx mantendo o mesmo nome
const CACHE_ORT = "ort-1.31.1";
const ORT = "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.31.1/";
const MANTER = [CACHE_APP, CACHE_MODELO, CACHE_ORT];
const SHELL = ["./", "index.html", "app.css", "app.js", "guia.js", "pragas.js", "api/catalogo", "api/catalogo/classes", "manifest.webmanifest",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png"];

self.addEventListener("install", (ev) => {
  ev.waitUntil(caches.open(CACHE_APP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (ev) => {
  ev.waitUntil(caches.keys()
    .then((nomes) => Promise.all(nomes.filter((n) => !MANTER.includes(n)).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (ev) => {
  const req = ev.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.endsWith(".onnx")) ev.respondWith(cacheFirst(req, CACHE_MODELO));
  else if (req.url.startsWith(ORT)) ev.respondWith(cacheFirst(req, CACHE_ORT));
  else if (url.origin === self.location.origin && url.pathname !== "/api/feedback") ev.respondWith(networkFirst(req, CACHE_APP));
});

async function cacheFirst(req, nome) {
  const cache = await caches.open(nome);
  const salvo = await cache.match(req.url);
  if (salvo) return salvo;
  const resp = await fetch(req);
  if (resp.ok) cache.put(req.url, resp.clone()).catch(() => {});   // sem espaço: baixa de novo na próxima vez
  return resp;
}

async function networkFirst(req, nome) {
  const cache = await caches.open(nome);
  try {
    const resp = await fetch(req, { cache: "no-cache" });
    if (resp.ok) cache.put(req, resp.clone()).catch(() => {});
    return resp;
  } catch (e) {
    const salvo = await cache.match(req, { ignoreSearch: true });
    if (salvo) return salvo;
    if (req.mode === "navigate") { const idx = await cache.match("index.html"); if (idx) return idx; }
    throw e;
  }
}
