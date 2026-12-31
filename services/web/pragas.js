/* Identificação de pragas e doenças da cana — BioCLIP (ONNX) no navegador. Ver docs/ARQUITETURA.md */
window.Pragas = (() => {
  const CFG = {
    modeloUrl: "modelo/bioclip_visual.onnx",
    classesUrl: "/api/catalogo/classes",
    ortUrl: "https://cdnjs.cloudflare.com/ajax/libs/onnxruntime-web/1.31.1/ort.wasm.min.js",
    foto: { ladoMax: 1280, qualidade: 0.85 },
    topK: 3,
    onFeedback: null,           // async (registro, fotoBlob) => void
    onSaberMais: null           // (id) => void — abre o guia do alvo
  };
  const pr = { cfg: null, emb: null, sessao: null, carregando: null, analise: null, ocupado: false };
  const PR_OUTRA = "outra";
  const COR = { praga: "var(--t-praga)", "doença": "var(--t-doenca)", "benéfico": "var(--t-benefico)", controle: "var(--t-controle)" };
  const GRUPOS = [["Pragas", "praga"], ["Doenças", "doença"], ["Inimigos naturais", "benéfico"], ["Outros", "controle"]];
  const AVISO = {
    "benéfico": `<div class="pr-aviso">Inimigo natural das pragas da cana. Preserve: não é necessário controlar.</div>`
  };

  const $ = (s) => document.querySelector(s);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const pct = (p) => `${Math.round(p * 100)}%`;
  const chip = (t) => `<span class="chip" style="--cor:${COR[t] || "var(--t-outro)"}">${esc(t)}</span>`;
  const msgErro = (e) => e?.message || String(e || "Erro desconhecido.");
  const status = (t) => { $("#prStatus").textContent = t; };
  let toastT;
  function toast(msg, tipo = "info") {
    const el = $("#toast"); if (!el) return alert(msg);
    el.textContent = msg; el.className = tipo === "erro" ? "on err" : "on";
    clearTimeout(toastT); toastT = setTimeout(() => (el.className = ""), tipo === "erro" ? 7000 : 4500);
  }

  function iniciar(opcoes = {}) {
    Object.assign(CFG, opcoes);
    const aoEscolher = (ev) => {
      const arq = ev.target.files?.[0];
      ev.target.value = "";                       // permite escolher a mesma foto de novo
      if (arq) analisar(arq);
    };
    $("#prCamera").addEventListener("change", aoEscolher);
    $("#prGaleria").addEventListener("change", aoEscolher);
  }

  function abrir() {
    if (pr.sessao || pr.carregando) return;
    pr.carregando = carregarModelo().catch((e) => {
      console.error("Modelo de pragas", e);
      $("#prModeloBox").hidden = false; $("#prBaixar").hidden = true;
      $("#prModeloInfo").textContent = "Erro";
      status("Modelo indisponível — recarregue para tentar outra vez");
      toast("Não foi possível carregar o modelo: " + msgErro(e), "erro");
    }).finally(() => { pr.carregando = null; });
  }

  let ortP = null;
  function carregarOrt() {
    if (window.ort) return Promise.resolve(window.ort);
    ortP ??= new Promise((ok, falhar) => {
      const s = document.createElement("script");
      s.crossOrigin = "anonymous";                   // sem CORS a resposta é opaca e o service worker não a guarda
      s.src = CFG.ortUrl;
      s.onload = () => {
        if (!window.ort) return falhar(new Error("onnxruntime-web não carregou."));
        window.ort.env.wasm.wasmPaths = CFG.ortUrl.replace(/[^/]+$/, "");
        window.ort.env.wasm.numThreads = 1;
        ok(window.ort);
      };
      s.onerror = () => falhar(new Error("Sem acesso à biblioteca onnxruntime-web (CDN)."));
      document.head.appendChild(s);
    }).catch((e) => { ortP = null; throw e; });
    return ortP;
  }

  async function baixarComProgresso(url, aoProgredir) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status} ao baixar ${url}`);
    const total = Number(r.headers.get("content-length")) || 0;
    if (!r.body || !total) return new Uint8Array(await r.arrayBuffer());
    const partes = [], leitor = r.body.getReader();
    let n = 0;
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      partes.push(value); n += value.length;
      aoProgredir(Math.min(1, n / total), total);
    }
    const buf = new Uint8Array(n); let pos = 0;
    for (const p of partes) { buf.set(p, pos); pos += p.length; }
    return buf;
  }

  function classesValidas(c) {
    const cl = c?.classes;
    return Array.isArray(cl) && cl.length > 0 && Number(c.tamanho) > 0 && Number(c.escala) > 0 && Number(c.confianca_minima) > 0 && Array.isArray(c.media) && Array.isArray(c.desvio) &&
      cl.every((k) => k.id && k.nome && Array.isArray(k.emb) && k.emb.length > 0 && k.emb.length === cl[0].emb.length);
  }

  async function carregarClasses() {
    const r = await fetch(CFG.classesUrl, { cache: "no-cache" });   // SW: network-first, cache offline
    if (!r.ok) throw new Error(`HTTP ${r.status} ao baixar ${CFG.classesUrl}`);
    const c = await r.json();
    if (!classesValidas(c)) throw new Error("Catálogo com formato inválido.");
    return c;
  }

  // O modelo já está guardado no aparelho (cache do service worker)?
  async function modeloEmCache() {
    if (!("caches" in window)) return false;
    try { return !!(await caches.match(new URL(CFG.modeloUrl, location.href).href)); } catch { return false; }
  }

  // Primeiro download (~85 MB): só começa quando o usuário confirma
  function aguardarConfirmacaoDownload() {
    $("#prBaixar").hidden = false;
    $("#prBarra").hidden = true;
    $("#prModeloInfo").textContent = "Não baixado";
    status("Baixe o modelo para começar");
    return new Promise((ok) => $("#btnBaixar").addEventListener("click", () => { $("#prBaixar").hidden = true; ok(); }, { once: true }));
  }

  async function carregarModelo() {
    const info = $("#prModeloInfo"), barra = $("#prBarra");
    status("Carregando modelo...");
    $("#prModeloBox").hidden = false; barra.hidden = false;
    info.textContent = "Preparando...";
    const [ort, cfg] = await Promise.all([carregarOrt(), carregarClasses()]);
    pr.cfg = cfg;
    pr.emb = cfg.classes.map((c) => Float32Array.from(c.emb));
    if (!(await modeloEmCache())) await aguardarConfirmacaoDownload();
    barra.hidden = false;
    status("Baixando modelo...");
    const bytes = await baixarComProgresso(CFG.modeloUrl, (f, total) => {
      barra.firstElementChild.style.width = pct(f);
      info.textContent = `${pct(f)} de ${Math.round(total / 1e6)} MB`;
    });
    info.textContent = "Iniciando...";
    pr.sessao = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
    $("#prModeloBox").hidden = true;
    status("Pronto — tire uma foto");
  }

  // open_clip: lado menor → recorte quadrado central → S×S → normalização (CHW)
  async function preprocessar(arquivo) {
    const S = pr.cfg.tamanho;
    const img = await createImageBitmap(arquivo, { imageOrientation: "from-image" });
    const lado = Math.min(img.width, img.height);
    const cv = document.createElement("canvas");
    cv.width = cv.height = S;
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, S, S);
    img.close?.();
    const px = ctx.getImageData(0, 0, S, S).data;
    const area = S * S, out = new Float32Array(3 * area);
    const { media, desvio } = pr.cfg;
    for (let i = 0; i < area; i++)
      for (let c = 0; c < 3; c++) out[c * area + i] = (px[i * 4 + c] / 255 - media[c]) / desvio[c];
    return new window.ort.Tensor("float32", out, [1, 3, S, S]);
  }

  // logit_i = escala × (imagem · classe_i); softmax estável; top K
  async function identificar(arquivo) {
    const x = await preprocessar(arquivo);
    const res = await pr.sessao.run({ [pr.sessao.inputNames[0]]: x });
    const emb = res[pr.sessao.outputNames[0]].data;
    const logits = pr.emb.map((t) => { let s = 0; for (let i = 0; i < t.length; i++) s += t[i] * emb[i]; return pr.cfg.escala * s; });
    const max = Math.max(...logits);
    const ex = logits.map((l) => Math.exp(l - max));
    const soma = ex.reduce((a, b) => a + b, 0);
    return ex.map((v, i) => ({ ...pr.cfg.classes[i], p: v / soma })).sort((a, b) => b.p - a.p).slice(0, CFG.topK);
  }

  async function analisar(arquivo) {
    if (!arquivo.type.startsWith("image/")) return toast("Escolha um arquivo de imagem.", "erro");
    if (!pr.sessao) { abrir(); return toast("O modelo ainda não está pronto. Aguarde e tente de novo.", "erro"); }
    if (pr.ocupado) return;
    pr.ocupado = true;
    const url = URL.createObjectURL(arquivo), img = new Image();
    img.alt = "Foto enviada"; img.onload = img.onerror = () => URL.revokeObjectURL(url); img.src = url;
    $("#prFoto").replaceChildren(img);
    $("#prResultado").innerHTML = `<p class="m">Analisando...</p>`;
    status("Analisando...");
    try {
      const t0 = performance.now();
      pr.analise = { arquivo, top: await identificar(arquivo) };
      renderizarResultado();
      status(`Analisado em ${((performance.now() - t0) / 1000).toFixed(1).replace(".", ",")} s`);
      $("#prResultadoCard").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
      console.error(e); pr.analise = null;
      $("#prResultado").innerHTML = `<p class="m">Falha na análise.</p>`;
      status("Erro");
      toast("Erro ao analisar a imagem: " + msgErro(e), "erro");
    } finally { pr.ocupado = false; }
  }

  function renderizarResultado() {
    const top = pr.analise.top, m = top[0], min = pr.cfg.confianca_minima;
    const veredito = m.p >= min
      ? `<div class="pr-veredito ok"><span>Identificado</span><strong>${esc(m.nome)}</strong>
           ${m.cientifico ? `<em>${esc(m.cientifico)}</em>` : ""}<small>Confiança ${pct(m.p)} ${chip(m.tipo)}</small></div>${AVISO[m.tipo] || ""}`
      : `<div class="pr-veredito alerta"><span>Atenção</span><strong>Não identificado com segurança</strong>
           <small>Maior confiança: ${pct(m.p)} (mínimo ${pct(min)}). Tire outra foto mais próxima e nítida, compare com as opções abaixo ou consulte um agrônomo.</small></div>`;
    const lista = top.map((c) => `<div class="pr-prob">
        <div class="pr-prob-top"><b>${esc(c.nome)}</b>${chip(c.tipo)}<span class="r">${pct(c.p)}</span></div>
        ${c.cientifico ? `<em>${esc(c.cientifico)}</em>` : ""}
        <div class="pr-barra"><i style="width:${pct(c.p)}"></i></div>
        ${CFG.onSaberMais && c.tipo !== "controle" ? `<button class="link" type="button" data-guia="${esc(c.id)}" aria-label="Como reconhecer e manejar: ${esc(c.nome)}">Como reconhecer e manejar</button>` : ""}</div>`).join("");
    $("#prResultado").innerHTML = `${veredito}<div class="pr-sec">Diagnósticos prováveis</div>${lista}
      <p class="m">Resultado automático (BioCLIP). Confirme com um engenheiro agrônomo antes de aplicar qualquer produto.</p>
      ${CFG.onFeedback ? `<div class="pr-fb" id="prFb"></div>` : ""}`;
    $("#prResultado").querySelectorAll("[data-guia]").forEach((b) => b.addEventListener("click", () => CFG.onSaberMais(b.dataset.guia)));
    if (CFG.onFeedback) renderizarPergunta();
  }

  function renderizarPergunta() {
    const m = pr.analise.top[0];
    $("#prFb").innerHTML = `<div class="pr-sec">Ajude o app a aprender</div><p>A sugestão <b>${esc(m.nome)}</b> está correta?</p>
      <div class="pr-fb-acoes"><button class="btn pri" type="button" id="prSim">Sim</button><button class="btn" type="button" id="prNao">Não</button></div>
      <p class="m pr-fb-lgpd">Ao responder, a foto (sem localização) e a resposta são enviadas de forma anônima e usadas só para melhorar a identificação.</p>`;
    $("#prSim").addEventListener("click", () => enviarFeedback(m, ""));
    $("#prNao").addEventListener("click", renderizarCorrecao);
  }

  function renderizarCorrecao() {
    const top = pr.analise.top, provaveis = new Set(top.map((c) => c.id));
    const opt = (c) => `<option value="${esc(c.id)}">${esc(c.nome)}${c.cientifico ? ` (${esc(c.cientifico)})` : ""}</option>`;
    const grupo = (rot, tipo) => {
      const it = pr.cfg.classes.filter((c) => c.tipo === tipo && !provaveis.has(c.id));
      return it.length ? `<optgroup label="${rot}">${it.map(opt).join("")}</optgroup>` : "";
    };
    const prov = top.slice(1);
    $("#prFb").innerHTML = `<div class="pr-sec">Ajude o app a aprender</div>
      <label class="pr-fb-rot" for="prSel">O que é, então?</label>
      <select class="campo" id="prSel"><option value="">Selecione...</option>
        ${prov.length ? `<optgroup label="Mais prováveis">${prov.map(opt).join("")}</optgroup>` : ""}
        ${GRUPOS.map(([rot, tipo]) => grupo(rot, tipo)).join("")}
        <option value="${PR_OUTRA}">Outra (não está na lista)</option></select>
      <input class="campo" id="prOutro" type="text" maxlength="200" placeholder="Qual? (nome popular)" hidden>
      <div class="pr-fb-acoes"><button class="btn pri" type="button" id="prEnviar">Enviar</button><button class="btn" type="button" id="prVoltar">Voltar</button></div>`;
    const sel = $("#prSel"), outro = $("#prOutro");
    sel.addEventListener("change", () => { outro.hidden = sel.value !== PR_OUTRA; if (!outro.hidden) outro.focus(); });
    $("#prVoltar").addEventListener("click", renderizarPergunta);
    $("#prEnviar").addEventListener("click", () => {
      if (!sel.value) return toast("Selecione a opção correta.", "erro");
      const ehOutra = sel.value === PR_OUTRA;
      if (ehOutra && !outro.value.trim()) return toast("Informe o nome da praga ou doença.", "erro");
      const outroNome = outro.value.trim().slice(0, 200);
      enviarFeedback(ehOutra ? { id: PR_OUTRA, nome: outroNome } : pr.cfg.classes.find((c) => c.id === sel.value), ehOutra ? outroNome : "");
    });
    sel.focus();
  }

  // Lado maior ≤ ladoMax, JPEG (o canvas remove EXIF/GPS)
  async function redimensionarFoto(arquivo, { ladoMax, qualidade }) {
    let img;
    try { img = await createImageBitmap(arquivo, { imageOrientation: "from-image" }); } catch { img = await createImageBitmap(arquivo); }
    const k = Math.min(1, ladoMax / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
    cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    img.close?.();
    return new Promise((ok, falhar) => cv.toBlob((b) => (b ? ok(b) : falhar(new Error("Não foi possível processar a imagem."))), "image/jpeg", qualidade));
  }

  async function enviarFeedback(correto, outro) {
    if (!navigator.onLine) return toast("Sem conexão: a confirmação precisa de internet.", "erro");
    const fb = $("#prFb");
    const travar = (s) => fb.querySelectorAll("button, select, input").forEach((el) => (el.disabled = s));
    travar(true);
    const { arquivo, top } = pr.analise;
    try {
      const registro = {
        predito: top[0].id,
        confianca: Math.round(top[0].p * 10000) / 10000,
        correto: correto.id,
        outro: outro || null,
        top3: top.map((c) => `${c.nome} ${pct(c.p)}`).join("; "),
        versao: pr.cfg.versao || "zero-shot"
      };
      await CFG.onFeedback(registro, await redimensionarFoto(arquivo, CFG.foto));
      fb.innerHTML = `<div class="pr-sec">Ajude o app a aprender</div>
        <p class="pr-fb-ok">✓ Obrigado! Resposta registrada (${esc(correto.nome)}).</p>`;
      toast("Resposta registrada.");
    } catch (e) {
      console.error(e); travar(false);
      toast("Não foi possível registrar: " + msgErro(e), "erro");
    }
  }

  return { iniciar, abrir, identificar };   // identificar(file) → top K (uso sem a interface)
})();
