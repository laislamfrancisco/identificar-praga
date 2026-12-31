/* Aba Aprender: guia das pragas, doenças e inimigos naturais da cana (serviço de catálogo) */
window.Guia = (() => {
  const $ = (s) => document.querySelector(s);
  const SECOES = [["reconhecer", "Como reconhecer"], ["danos", "Danos"], ["quando", "Quando ocorre"], ["manejo", "Manejo"]];
  const COR = { praga: "var(--t-praga)", "doença": "var(--t-doenca)", "benéfico": "var(--t-benefico)" };
  const semAcento = (t) => t.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  let itens = [], tipo = "", carga = null;

  const el = (tag, texto, classe) => {
    const e = document.createElement(tag);
    if (texto) e.textContent = texto;
    if (classe) e.className = classe;
    return e;
  };

  function montar(alvo) {
    const d = el("details"), s = el("summary"), nome = el("span"), dl = el("dl");
    nome.append(el("b", alvo.nome), el("em", alvo.cientifico));
    const chip = el("span", alvo.tipo, "chip");
    chip.style.setProperty("--cor", COR[alvo.tipo]);
    s.append(nome, chip);
    for (const [campo, rotulo] of SECOES) dl.append(el("dt", rotulo), el("dd", alvo.guia[campo]));
    d.id = `guia-${alvo.id}`;
    d.append(s, dl);
    return { d, tipo: alvo.tipo, busca: semAcento([alvo.nome, alvo.cientifico, ...Object.values(alvo.guia)].join(" ")) };
  }

  function filtrar() {
    const termo = semAcento($("#guBusca").value.trim());
    let n = 0;
    for (const i of itens) {
      const ok = (!tipo || i.tipo === tipo) && i.busca.includes(termo);
      i.d.hidden = !ok;
      if (ok) n++;
    }
    $("#guTotal").textContent = n === 0 ? "Nada encontrado. Tente outra palavra." : `${n} ${n === 1 ? "item" : "itens"}`;
  }

  function escolherTipo(t) {
    tipo = t;
    document.querySelectorAll("#guFiltros button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tipo === t)));
    filtrar();
  }

  async function carregar() {
    const r = await fetch("/api/catalogo");
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    itens = (await r.json()).filter((a) => a.guia).map(montar);
    $("#guLista").replaceChildren(...itens.map((i) => i.d));
    filtrar();
  }

  // Tenta de novo na próxima abertura se falhar
  function abrir() {
    carga ??= carregar().catch((e) => {
      console.error("Guia", e);
      carga = null;
      $("#guTotal").textContent = "Não foi possível carregar o guia. Verifique a conexão e abra a aba de novo.";
    });
    return carga;
  }

  async function mostrar(id) {
    await abrir();
    const d = document.getElementById(`guia-${id}`);
    if (!d) return;
    $("#guBusca").value = "";
    escolherTipo("");
    d.open = true;
    d.scrollIntoView({ block: "start" });
    d.querySelector("summary").focus({ preventScroll: true });
  }

  $("#guBusca").addEventListener("input", filtrar);
  $("#guFiltros").addEventListener("click", (ev) => { if (ev.target.dataset.tipo !== undefined) escolherTipo(ev.target.dataset.tipo); });
  return { abrir, mostrar };
})();
