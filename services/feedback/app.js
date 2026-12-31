/* POST /api/feedback                 multipart: dados (JSON) + foto (JPEG sem EXIF/GPS)
 * GET  /api/feedback                 Authorization: Bearer <FEEDBACK_ADMIN_KEY> → lista os registros
 * GET  /api/feedback?arquivo=<path>  Authorization: Bearer <FEEDBACK_ADMIN_KEY> → baixa um arquivo
 *
 * LGPD: sem link público; não grava IP, user-agent nem localização.
 */
import { Hono } from "hono";
import { randomUUID, timingSafeEqual } from "node:crypto";

// Prefixo próprio: não mistura com as fotos da versão doméstica ("feedback/")
const PREFIXO = "feedback-cana/";
const ACESSO = "private";
const MAX_FOTO = 3 * 1024 * 1024;        // o app envia ≤ 1280 px, ~200–500 KB
const ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;   // id do alvo no catálogo, ou "outra"

const texto = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "") || null;
const id = (v) => (typeof v === "string" && v.length <= 60 && ID.test(v) ? v : null);

function mesmaOrigem(req) {
  try {
    const origem = new URL(req.header("origin")).host;
    return origem === req.header("host") || origem === req.header("x-forwarded-host");
  } catch { return false; }
}

function chaveValida(req) {
  const esperada = Buffer.from(process.env.FEEDBACK_ADMIN_KEY || "");
  const enviada = Buffer.from((req.header("authorization") || "").replace(/^Bearer\s+/i, ""));
  return esperada.length >= 16 && enviada.length === esperada.length && timingSafeEqual(enviada, esperada);
}

// Só diz se cada credencial existe; nunca o valor
const diagnostico = (req) => ({
  ambiente: process.env.VERCEL_ENV,
  commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
  BLOB_STORE_ID: !!process.env.BLOB_STORE_ID,
  BLOB_READ_WRITE_TOKEN: !!process.env.BLOB_READ_WRITE_TOKEN,
  oidc: !!(req.header("x-vercel-oidc-token") || process.env.VERCEL_OIDC_TOKEN)
});

export function criarApp({ put, list, get }) {
  const app = new Hono();
  app.use(async (c, next) => { await next(); c.header("Cache-Control", "no-store"); });

  app.post("/api/feedback", async (c) => {
    if (!mesmaOrigem(c.req)) return c.json({ erro: "Origem não permitida." }, 403);
    if (Number(c.req.header("content-length") || 0) > MAX_FOTO + 64 * 1024) return c.json({ erro: "Envio muito grande." }, 413);

    let form, d;
    try {
      form = await c.req.formData();
      d = JSON.parse(String(form.get("dados") || ""));
    } catch { return c.json({ erro: "Dados inválidos." }, 400); }

    const foto = form.get("foto");
    if (!foto || typeof foto === "string" || foto.type !== "image/jpeg" || foto.size === 0 || foto.size > MAX_FOTO)
      return c.json({ erro: "Foto inválida." }, 400);

    const predito = id(d?.predito), correto = id(d?.correto), confianca = d?.confianca;
    if (!predito || !correto || typeof confianca !== "number" || !(confianca >= 0 && confianca <= 1))
      return c.json({ erro: "Dados incompletos." }, 400);

    // Lista branca de campos (nada além disso é gravado)
    const data = new Date().toISOString();
    const base = `${PREFIXO}${data.slice(0, 10)}/${randomUUID()}`;
    const registro = {
      predito, correto, data,
      confianca: Math.round(confianca * 10000) / 10000,
      acertou: correto === predito ? 1 : 0,
      outro: correto === "outra" ? texto(d.outro, 200) : null,
      top3: texto(d.top3, 300),
      versao: texto(d.versao, 80)
    };
    try {
      const f = await put(`${base}.jpg`, foto, { access: ACESSO, contentType: "image/jpeg", addRandomSuffix: false });
      registro.foto = f.pathname;
      await put(`${base}.json`, JSON.stringify(registro), { access: ACESSO, contentType: "application/json", addRandomSuffix: false });
    } catch (e) {
      console.error("feedback put", e, diagnostico(c.req));
      return c.json({ erro: "Não foi possível salvar." }, 500);
    }
    return c.json({ ok: true });
  });

  app.get("/api/feedback", async (c) => {
    if (!chaveValida(c.req)) return c.json({ erro: "Não autorizado." }, 401);
    const arquivo = c.req.query("arquivo");
    try {
      if (arquivo) {
        if (!arquivo.startsWith(PREFIXO) || arquivo.includes("..")) return c.json({ erro: "Arquivo inválido." }, 400);
        const r = await get(arquivo, { access: ACESSO, useCache: false });
        if (!r || r.statusCode !== 200) return c.json({ erro: "Não encontrado." }, 404);
        return c.body(r.stream, 200, { "Content-Type": r.blob.contentType });
      }
      const registros = [];
      let cursor;
      do {
        const r = await list({ prefix: PREFIXO, cursor, limit: 1000 });
        for (const b of r.blobs) if (b.pathname.endsWith(".json")) registros.push(b.pathname);
        cursor = r.hasMore ? r.cursor : undefined;
      } while (cursor);
      return c.json({ total: registros.length, registros });
    } catch (e) {
      console.error("feedback get", e);
      return c.json({ erro: "Falha ao ler o armazenamento." }, 500);
    }
  });
  return app;
}
