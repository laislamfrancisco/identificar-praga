import test from "node:test";
import assert from "node:assert/strict";
import { criarApp } from "./app.js";

const CHAVE = "chave-de-teste-com-mais-de-16";
process.env.FEEDBACK_ADMIN_KEY = CHAVE;

function montar() {
  const blobs = new Map();
  const app = criarApp({
    put: async (p, corpo) => { blobs.set(p, corpo); return { pathname: p }; },
    list: async ({ prefix }) => ({ blobs: [...blobs.keys()].filter((p) => p.startsWith(prefix)).map((pathname) => ({ pathname })), hasMore: false }),
    get: async (p) => (blobs.has(p) ? { statusCode: 200, stream: blobs.get(p), blob: { contentType: "application/json" } } : null)
  });
  return { app, blobs };
}
function envio(dados = {}, { origem = "https://app.test", tipo = "image/jpeg", ...extra } = {}) {
  const fd = new FormData();
  fd.append("dados", JSON.stringify({ predito: "broca-da-cana", correto: "broca-da-cana", confianca: 0.8, ...dados }));
  fd.append("foto", new Blob(["jpg"], { type: tipo }), "foto.jpg");
  return { method: "POST", body: fd, headers: { origin: origem, host: "app.test", ...extra } };
}
const auth = { headers: { authorization: `Bearer ${CHAVE}` } };

test("grava foto e registro só com os campos permitidos", async () => {
  const { app, blobs } = montar();
  const r = await app.request("/api/feedback", envio({ correto: "outra", outro: "gafanhoto", ip: "1.2.3.4" }));
  assert.equal(r.status, 200);
  assert.equal(blobs.size, 2);
  const reg = JSON.parse([...blobs].find(([p]) => p.endsWith(".json"))[1]);
  assert.equal(reg.outro, "gafanhoto");
  assert.equal(reg.acertou, 0);
  assert.equal("ip" in reg, false);
});

test("aceita o host público repassado pelo gateway e recusa outra origem", async () => {
  const { app } = montar();
  assert.equal((await app.request("/api/feedback", envio({}, { host: "interno", "x-forwarded-host": "app.test" }))).status, 200);
  assert.equal((await app.request("/api/feedback", envio({}, { origem: "https://mal.test" }))).status, 403);
});

test("recusa foto, alvo e confiança inválidos", async () => {
  const { app, blobs } = montar();
  for (const req of [envio({}, { tipo: "image/png" }), envio({ correto: "Barata-americana" }), envio({ confianca: null }), envio({ confianca: 2 })])
    assert.equal((await app.request("/api/feedback", req)).status, 400);
  assert.equal(blobs.size, 0);
});

test("leitura exige a chave e fica restrita ao prefixo da cana", async () => {
  const { app } = montar();
  await app.request("/api/feedback", envio());
  assert.equal((await app.request("/api/feedback")).status, 401);
  const { registros } = await (await app.request("/api/feedback", auth)).json();
  assert.equal(registros.length, 1);
  assert.equal((await app.request(`/api/feedback?arquivo=${registros[0]}`, auth)).status, 200);
  assert.equal((await app.request("/api/feedback?arquivo=feedback/antigo.json", auth)).status, 400);
});
