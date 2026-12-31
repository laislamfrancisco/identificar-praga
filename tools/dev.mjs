/* Gateway local: aplica as rotas de vercel.json aos serviços. Uso: npm run dev [-- porta] */
import http from "node:http";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const RAIZ = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORTA = Number(process.argv[2] || 8080);
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png" };

const cfg = JSON.parse(await readFile(path.join(RAIZ, "vercel.json"), "utf8"));
const servicos = {};
for (const [nome, s] of Object.entries(cfg.services)) {
  const root = path.join(RAIZ, s.root);
  servicos[nome] = s.entrypoint ? { app: (await import(pathToFileURL(path.join(root, s.entrypoint)))).default } : { root };
}
const rotas = cfg.rewrites.map((r) => ({ re: new RegExp(`^${r.source}$`), servico: servicos[r.destination.service] }));

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const { servico } = rotas.find((r) => r.re.test(url.pathname));
    if (servico.app) {
      const corpo = ["GET", "HEAD"].includes(req.method) ? undefined : Readable.toWeb(req);
      const r = await servico.app.fetch(new Request(url, { method: req.method, headers: req.headers, body: corpo, duplex: "half" }));
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    const rel = decodeURIComponent(url.pathname);
    const arq = path.join(servico.root, rel.endsWith("/") ? rel + "index.html" : rel);
    const info = arq.startsWith(servico.root) && await stat(arq).catch(() => null);
    if (!info || !info.isFile()) { res.writeHead(404); return res.end("404"); }
    res.writeHead(200, { "Content-Type": MIME[path.extname(arq)] || "application/octet-stream", "Content-Length": info.size, "Cache-Control": "no-cache" });
    await pipeline(createReadStream(arq), res);
  } catch (e) {
    console.error(req.method, req.url, e.message);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(PORTA, "127.0.0.1", () => console.log(`http://localhost:${PORTA}`));
