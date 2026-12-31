/* Inicialização: abas (#identificar, #aprender, #aprender/<id>), envio de confirmações e PWA */
(() => {
  const $ = (s) => document.querySelector(s);

  function navegar() {
    const [aba, id] = location.hash.slice(1).split("/");
    const aprender = aba === "aprender";
    $("#pgIdentificar").hidden = aprender;
    $("#pgAprender").hidden = !aprender;
    document.querySelectorAll(".abas a").forEach((a) => {
      if (a.hash === (aprender ? "#aprender" : "#identificar")) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
    if (aprender) id ? Guia.mostrar(id) : Guia.abrir();
  }

  Pragas.iniciar({
    onSaberMais: (id) => { location.hash = `aprender/${id}`; },
    onFeedback: async (registro, foto) => {
      const fd = new FormData();
      fd.append("dados", JSON.stringify(registro));
      fd.append("foto", foto, "foto.jpg");
      const r = await fetch("/api/feedback", { method: "POST", body: fd });
      if (!r.ok) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.erro || `HTTP ${r.status}`);
      }
    }
  });
  addEventListener("hashchange", navegar);
  navegar();

  // Na primeira visita, espera o service worker assumir a página: só assim o modelo e o runtime ficam salvos para uso offline
  async function prepararOffline() {
    const sw = navigator.serviceWorker;
    if (!sw) return;
    const assumiu = new Promise((ok) => sw.addEventListener("controllerchange", ok, { once: true }));
    try { await sw.register("sw.js"); } catch (e) { return console.warn("SW", e); }
    if (!sw.controller) await Promise.race([assumiu, new Promise((ok) => setTimeout(ok, 8000))]);
  }
  prepararOffline().then(Pragas.abrir);

  const btn = $("#btnInstalar");
  let convite = null;
  addEventListener("beforeinstallprompt", (ev) => { ev.preventDefault(); convite = ev; btn.hidden = false; });
  btn.addEventListener("click", async () => {
    if (!convite) return;
    convite.prompt();
    await convite.userChoice;
    convite = null;
    btn.hidden = true;
  });
  addEventListener("appinstalled", () => { btn.hidden = true; });
})();
