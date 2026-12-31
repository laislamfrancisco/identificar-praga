import test from "node:test";
import assert from "node:assert/strict";
import app from "./server.js";

const json = async (p) => (await app.request(p)).json();

test("todo alvo da cana tem guia completo", async () => {
  const alvos = await json("/api/catalogo");
  assert.equal(new Set(alvos.map((a) => a.id)).size, alvos.length);
  for (const a of alvos) {
    assert.equal("frases" in a, false);
    if (a.tipo === "controle") continue;
    for (const campo of ["reconhecer", "danos", "quando", "manejo"]) assert.ok(a.guia[campo], `${a.id}.${campo}`);
  }
});

test("os vetores correspondem ao catálogo (rode aprender.py ao mudar alvos.json)", async () => {
  const [alvos, cfg] = await Promise.all([json("/api/catalogo"), json("/api/catalogo/classes")]);
  assert.deepEqual(cfg.classes.map((c) => [c.id, c.nome, c.cientifico, c.tipo]), alvos.map((a) => [a.id, a.nome, a.cientifico, a.tipo]));
  for (const c of cfg.classes) {
    assert.equal(c.emb.length, 512);
    assert.ok(Math.abs(Math.hypot(...c.emb) - 1) < 1e-3);
  }
});
