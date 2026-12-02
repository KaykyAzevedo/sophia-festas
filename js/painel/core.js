/* =========================================================
   Painel da casa — núcleo (shell).
   - login via SophiaDB (modo banco) ou modo DEMONSTRAÇÃO com dados fictícios (js/painel/demo.js)
   - menu lateral por papel (dona | gerente | operacional) e roteamento por hash (#agenda, #leads?id=...)
   - contrato para os módulos:

       PAINEL.registrar({
         id: "financeiro",                 // vira o hash: painel.html#financeiro
         titulo: "Financeiro",             // texto do menu e do topo
         icone: "financeiro",              // nome de PAINEL.icones, ou HTML interno de um <svg viewBox="0 0 24 24">
         papeis: ["dona", "gerente"],      // quem vê o item (a segurança real é o RLS do banco)
         ordem: 40,                        // opcional: posição no menu
         render(el, ctx) { ... }           // desenha dentro de `el`; pode ser async;
       });                                 // pode devolver uma função de limpeza (chamada ao sair da tela)

     ctx (o mesmo objeto em todas as telas):
       ctx.db        window.SophiaDB (modo banco) ou o banco de demonstração; mesma API (ver supabase/API.md)
       ctx.demo      true no modo demonstração
       ctx.papel     'dona' | 'gerente' | 'operacional'      ctx.gestao  true p/ dona e gerente      ctx.dona  true só p/ dona
       ctx.pode(...papeis)      ctx.usuario {id, email, nome}      ctx.params  parâmetros do hash (?id=...)
       ctx.navegar(id, params)  ctx.toast(texto)               ctx.tentar(fn, msgOk) -> {ok, valor, erro}  (mostra "sincronizando", erro amigável)
       ctx.modal({titulo, subtitulo, corpo, acoes, pequeno}) -> {el, corpoEl, fechar}     ctx.confirmar(texto, {ok, perigo}) -> Promise<bool>
       ctx.esc  ctx.brl  ctx.dataBR  ctx.dataCurta  ctx.dataHora  ctx.mesAno  ctx.hoje  ctx.iso  ctx.digits  ctx.tel  ctx.cpf  ctx.relativo
       ctx.icone(nome)  ctx.vazio(texto)  ctx.skeleton(n)  ctx.renderizar()  (redesenha a tela atual)
     Escape SEMPRE com ctx.esc() o que vem do banco antes de pôr em innerHTML.
   ========================================================= */
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
  const PAPEIS = { dona: "Dona", gerente: "Gerente", operacional: "Operacional" };

  /* ---------- utilitários ---------- */
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hoje = () => iso(new Date());
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const brl = (v) => {
    const n = Number(v || 0), frac = Math.abs(n * 100 % 100) > 0.001 && Math.abs(n * 100 % 100) < 99.999;
    return "R$ " + n.toLocaleString("pt-BR", frac ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
  };
  const parseISO = (s) => { const [y, m, d] = String(s).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const dataBR = (s) => (s ? parseISO(s).toLocaleDateString("pt-BR") : "");
  const MES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const dataCurta = (s) => (s ? (() => { const d = parseISO(s); return d.getDate() + " " + MES[d.getMonth()]; })() : "");
  const mesAno = (s) => (s ? (() => { const d = parseISO(s); return MES[d.getMonth()] + "/" + d.getFullYear(); })() : "");
  const dataHora = (ts) => (ts ? new Date(ts).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "");
  const digits = (s) => String(s == null ? "" : s).replace(/\D+/g, "");
  const tel = (s) => {
    const d = digits(s);
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return String(s == null ? "" : s);
  };
  const cpf = (s) => { const d = digits(s); return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : String(s == null ? "" : s); };
  function relativo(ts) {
    if (!ts) return "";
    const d = Math.floor((Date.now() - new Date(ts).getTime()) / 86400000);
    if (d <= 0) return "hoje"; if (d === 1) return "ontem"; if (d < 30) return "há " + d + " dias";
    const m = Math.floor(d / 30); return "há " + m + (m === 1 ? " mês" : " meses");
  }

  const ICONES = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    agenda: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    leads: '<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
    clientes: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.3 3.5 5.2"/>',
    contratos: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    financeiro: '<circle cx="12" cy="12" r="9"/><path d="M14.5 9.2c-.5-1-1.5-1.5-2.7-1.5-1.6 0-2.7.8-2.7 2s1 1.7 2.9 2.1 2.9.9 2.9 2.1-1.1 2-2.8 2c-1.3 0-2.4-.6-2.9-1.7M12 6v1.7M12 16.3V18"/>',
    vistoria: '<path d="M9 4h6l1 2h3v15H5V6h3z"/><path d="m9 13 2 2 4-4"/>',
    manutencao: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    usuarios: '<circle cx="12" cy="8" r="3.5"/><path d="M5 20c.6-3.8 3.4-6 7-6s6.4 2.2 7 6"/>',
    config: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    vazio: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
  };
  const svg = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONES[inner] || (String(inner).charAt(0) === "<" ? inner : ICONES.vazio)}</svg>`;
  const vazio = (txt) => `<div class="p-empty">${svg("vazio")}${esc(txt)}</div>`;
  const skeleton = (n) => '<div class="p-skel"></div>'.repeat(n || 3);

  /* ---------- registro de módulos ---------- */
  const mods = [];
  function registrar(m) {
    if (!m || !m.id || typeof m.render !== "function") { console.error("PAINEL.registrar: módulo inválido (precisa de id e render)."); return; }
    const i = mods.findIndex((x) => x.id === m.id);
    const mod = Object.assign({ titulo: m.id, icone: m.id, papeis: ["dona", "gerente", "operacional"], ordem: 100 }, m);
    if (i >= 0) mods[i] = mod; else mods.push(mod);
  }
  const visiveis = () => mods.filter((m) => m.papeis.indexOf(ctx.papel) !== -1).sort((a, b) => a.ordem - b.ordem || mods.indexOf(a) - mods.indexOf(b));

  /* ---------- toast, modal, confirmação ---------- */
  function toast(msg) {
    if (typeof window.showToast === "function") window.showToast(esc(msg));
    else console.info(msg);
  }
  let travas = 0;
  function modal(o) {
    o = o || {};
    const root = $("#p-modal-root");
    const opener = document.activeElement;
    const bg = document.createElement("div");
    bg.className = "p-modal-bg";
    const box = document.createElement("div");
    box.className = "p-modal metal-frame" + (o.pequeno ? " sm" : "");
    box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
    const tid = "p-m-" + Math.random().toString(36).slice(2, 7);
    box.setAttribute("aria-labelledby", tid);
    box.innerHTML = `<h3 id="${tid}">${esc(o.titulo || "")}</h3>${o.subtitulo ? `<p class="p-sub">${esc(o.subtitulo)}</p>` : ""}<div class="p-modal-corpo"></div><div class="p-modal-actions"></div>`;
    const corpoEl = $(".p-modal-corpo", box), acoesEl = $(".p-modal-actions", box);
    if (o.corpo instanceof Node) corpoEl.appendChild(o.corpo); else corpoEl.innerHTML = o.corpo || "";
    let fechado = false;
    const m = { el: box, corpoEl, fechar };
    function fechar() {
      if (fechado) return; fechado = true;
      document.removeEventListener("keydown", tecla, true);
      bg.remove();
      if (--travas <= 0) { travas = 0; document.body.style.overflow = ""; }
      if (opener && document.contains(opener)) opener.focus();
      if (o.aoFechar) o.aoFechar();
    }
    (o.acoes || []).forEach((a) => {
      const b = document.createElement("button");
      b.type = "button"; b.className = "p-btn " + (a.tipo || "ghost"); b.textContent = a.texto;
      b.addEventListener("click", async () => {
        if (!a.onclick) { fechar(); return; }
        b.disabled = true;
        try { const r = await a.onclick(m, b); if (r !== false) fechar(); } finally { b.disabled = false; }
      });
      acoesEl.appendChild(b);
    });
    if (!(o.acoes || []).length) acoesEl.remove();
    const focaveis = () => $$("button, input, select, textarea, a[href]", box).filter((e) => !e.disabled && e.type !== "hidden" && e.offsetParent !== null);
    function tecla(e) {
      if (!bg.isConnected) return;
      const ultimo = root.lastElementChild === bg;
      if (!ultimo) return;
      if (e.key === "Escape") { e.preventDefault(); fechar(); return; }
      if (e.key !== "Tab") return;
      const f = focaveis(); if (!f.length) return;
      if (!box.contains(document.activeElement)) { e.preventDefault(); f[0].focus(); }
      else if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    }
    document.addEventListener("keydown", tecla, true);
    bg.addEventListener("mousedown", (e) => { if (e.target === bg && !o.fixo) fechar(); });
    bg.appendChild(box); root.appendChild(bg);
    travas++; document.body.style.overflow = "hidden";
    setTimeout(() => { const f = o.foco ? $(o.foco, box) : focaveis().find((e) => e.tagName !== "BUTTON") || focaveis()[0]; if (f) f.focus(); }, 40);
    return m;
  }
  function confirmar(texto, o) {
    o = o || {};
    return new Promise((res) => {
      let r = false;
      modal({
        titulo: o.titulo || "Confirmar", pequeno: true, corpo: `<p>${esc(texto)}</p>`,
        acoes: [{ texto: o.cancelar || "Cancelar", tipo: "ghost", onclick: () => { r = false; } }, { texto: o.ok || "Confirmar", tipo: o.perigo ? "danger" : "primary", onclick: () => { r = true; } }],
        aoFechar: () => res(r),
      });
    });
  }

  /* ---------- operações com estado ---------- */
  let ocupados = 0;
  function mostrarBusy(err) {
    const b = $("#p-busy"); if (!b) return;
    b.className = "p-busy" + (err ? " err" : "");
    b.textContent = err ? "⚠ " + err : ocupados > 0 ? "↻ Sincronizando…" : "";
  }
  function erro(e) {
    const msg = (e && e.friendly) || "Algo deu errado. Tente de novo.";
    if (e && e.code === "auth" && !ctx.demo) { toast("Sua sessão expirou. Entre novamente."); setTimeout(() => location.reload(), 1500); return; }
    toast(msg);
  }
  async function tentar(fn, okMsg) {
    ocupados++; mostrarBusy();
    try { const v = await fn(); if (okMsg) toast(okMsg); return { ok: true, valor: v }; }
    catch (e) { erro(e); mostrarBusy(e && e.friendly); return { ok: false, erro: e }; }
    finally { ocupados--; if (!ocupados) mostrarBusy(); }
  }

  /* ---------- contexto ---------- */
  const ctx = {
    db: null, demo: false, papel: null, gestao: false, dona: false, usuario: { id: "", email: "", nome: "" }, params: {},
    pode: (...p) => p.indexOf(ctx.papel) !== -1,
    navegar, toast, tentar, modal, confirmar, erro,
    esc, brl, dataBR, dataCurta, dataHora, mesAno, hoje, iso, digits, tel, cpf, relativo,
    icone: svg, vazio, skeleton, renderizar: () => rota(true), PAPEIS,
  };
  function definirPapel(p) { ctx.papel = p; ctx.gestao = p === "dona" || p === "gerente"; ctx.dona = p === "dona"; }

  /* ---------- menu e rotas ---------- */
  let atual = null, limpeza = null, token = 0, primeira = true;
  function parseHash() {
    const h = location.hash.replace(/^#/, ""), i = h.indexOf("?");
    const id = decodeURIComponent(i < 0 ? h : h.slice(0, i));
    const params = {}; if (i >= 0) new URLSearchParams(h.slice(i + 1)).forEach((v, k) => { params[k] = v; });
    return { id, params };
  }
  function navegar(id, params) {
    const q = params && Object.keys(params).length ? "?" + new URLSearchParams(params).toString() : "";
    const alvo = "#" + id + q;
    if (location.hash === alvo) rota(true); else location.hash = alvo;
  }
  function montarMenu() {
    const nav = $("#p-nav");
    nav.innerHTML = visiveis().map((m) => `<button type="button" data-mod="${esc(m.id)}">${svg(m.icone)}<span>${esc(m.titulo)}</span></button>`).join("");
    $$("button", nav).forEach((b) => b.addEventListener("click", () => { navegar(b.dataset.mod); fecharMenu(); }));
  }
  function marcarAtivo(id) { $$("#p-nav button").forEach((b) => { const on = b.dataset.mod === id; b.classList.toggle("on", on); if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }); }
  function abrirMenu() { $("#p-side").classList.add("open"); $("#p-scrim").classList.add("on"); $("#p-burger").setAttribute("aria-expanded", "true"); }
  function fecharMenu() { $("#p-side").classList.remove("open"); $("#p-scrim").classList.remove("on"); $("#p-burger").setAttribute("aria-expanded", "false"); }

  async function rota(forcar) {
    const lista = visiveis();
    if (!lista.length) { $("#p-main").innerHTML = vazio("Nenhuma tela disponível para o seu papel."); return; }
    const { id, params } = parseHash();
    const mod = lista.find((m) => m.id === id) || lista[0];
    if (mod.id !== id) { history.replaceState(null, "", "#" + mod.id); }
    if (!forcar && atual && atual.id === mod.id && JSON.stringify(params) === JSON.stringify(ctx.params)) return;
    if (typeof limpeza === "function") { try { limpeza(); } catch (e) {} }
    limpeza = null; atual = mod; ctx.params = params;
    const meu = ++token;
    marcarAtivo(mod.id);
    $("#p-titulo").textContent = mod.titulo;
    document.title = mod.titulo + " · Painel Sophia Festas";
    const main = $("#p-main");
    const el = document.createElement("div");
    el.className = "p-view"; el.dataset.modulo = mod.id;
    main.replaceChildren(el);
    if (!primeira) { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
    primeira = false;
    try {
      const r = await mod.render(el, ctx);
      if (typeof r === "function") { if (meu === token) limpeza = r; else r(); }
    } catch (e) {
      if (meu !== token) return;
      console.error("Painel: falha ao desenhar o módulo " + mod.id);
      el.innerHTML = `<div class="p-warn" role="alert">Não foi possível carregar esta tela. ${esc((e && e.friendly) || "Tente recarregar a página.")}</div>`;
      if (e && e.code === "auth") erro(e);
    }
  }

  /* ---------- início do painel ---------- */
  function iniciarApp() {
    $("#p-login").hidden = true; $("#p-app").hidden = false;
    $("#p-user-nome").textContent = ctx.usuario.nome || ctx.usuario.email || "Equipe";
    $("#p-avatar").textContent = (ctx.usuario.nome || ctx.usuario.email || "E").trim().charAt(0) || "E";
    atualizarPapel();
    rota(true);
  }
  function atualizarPapel() {
    $("#p-user-papel").textContent = PAPEIS[ctx.papel] || "";
    montarMenu();
  }

  /* ---------- modo demonstração ---------- */
  function iniciarDemo() {
    const d = window.SophiaDemo;
    ctx.db = d; ctx.demo = true; definirPapel(d._papel());
    ctx.usuario = { id: "demo-user", email: "demo@sophiafestas.exemplo", nome: "Demonstração" };
    $("#p-demo").hidden = false;
    const sel = $("#p-demo-papel"); sel.value = ctx.papel;
    sel.addEventListener("change", () => { d._setPapel(sel.value); definirPapel(sel.value); atualizarPapel(); rota(true); });
    $("#p-demo-reset").addEventListener("click", async () => { if (await confirmar("Restaurar os dados fictícios originais?", { ok: "Restaurar" })) { d._reset(); rota(true); toast("Dados de demonstração restaurados."); } });
    $("#p-logout").addEventListener("click", () => { location.href = "index.html"; });
    iniciarApp();
  }

  /* ---------- modo banco: login real ---------- */
  function iniciarBanco() {
    const DB = window.SophiaDB;
    ctx.db = DB;
    const showErr = (sel, msg) => { const w = $(sel); w.textContent = msg || ""; w.hidden = !msg; };
    const showMsg = (msg) => { const m = $("#p-l-msg"); m.textContent = msg || ""; m.hidden = !msg; };
    const trava = (on) => { $("#p-l-submit").disabled = on; $("#p-r-submit").disabled = on; };
    $("#p-login").hidden = false;

    // depois de autenticar: descobre o papel; quem não tem perfil ativo não entra
    async function admitir() {
      let papel;
      try { papel = await DB.perfil.papel(); } catch (e) { await DB.signOut(); throw e; }
      if (!papel) { await DB.signOut(); throw DB.fail("Esta conta não tem permissão de acesso ao painel.", 403, "forbidden"); }
      definirPapel(papel);
      const me = await DB.perfil.me().catch(() => null), u = DB.user() || {};
      ctx.usuario = { id: u.id || "", email: u.email || "", nome: (me && me.nome) || u.email || "" };
      iniciarApp();
    }
    $("#p-login-form").addEventListener("submit", async (e) => {
      e.preventDefault(); showErr("#p-l-err"); showMsg("");
      trava(true);
      try { await DB.signIn($("#p-l-email").value.trim(), $("#p-l-pass").value); $("#p-l-pass").value = ""; await admitir(); }
      catch (err) { showErr("#p-l-err", err.friendly || "Não foi possível entrar."); }
      finally { trava(false); }
    });
    $("#p-l-forgot").addEventListener("click", async () => {
      showErr("#p-l-err"); showMsg("");
      const email = $("#p-l-email").value.trim();
      if (!email) { showErr("#p-l-err", "Digite seu e-mail acima e clique de novo em “Esqueci minha senha”."); $("#p-l-email").focus(); return; }
      trava(true);
      try { await DB.recover(email); showMsg("Se este e-mail tiver acesso, você receberá um link para redefinir a senha. Confira também o spam."); }
      catch (err) { showErr("#p-l-err", err.friendly || "Não foi possível enviar o e-mail."); }
      finally { trava(false); }
    });
    $("#p-reset-form").addEventListener("submit", async (e) => {
      e.preventDefault(); showErr("#p-r-err");
      const p1 = $("#p-r-pass").value;
      if (p1 !== $("#p-r-pass2").value) { showErr("#p-r-err", "As senhas não são iguais."); return; }
      trava(true);
      try { await DB.updatePassword(p1); $("#p-r-pass").value = $("#p-r-pass2").value = ""; await admitir(); }
      catch (err) { showErr("#p-r-err", err.friendly || "Não foi possível salvar a senha."); }
      finally { trava(false); }
    });
    $("#p-logout").addEventListener("click", async () => { await DB.signOut(); location.reload(); });

    (async () => {
      try {
        const rec = await DB.consumeRecoveryHash();
        if (rec.error) showErr("#p-l-err", rec.error);
        if (rec.recovery) { $("#p-login-form").hidden = true; $("#p-reset-form").hidden = false; return; }
        if (await DB.restore()) await admitir();
      } catch (err) { showErr("#p-l-err", err.friendly || "Não foi possível restaurar a sessão."); }
    })();
  }

  /* ---------- carregar módulos (js/painel/modulos.js) e começar ---------- */
  function carregar(src, css) {
    return new Promise((res) => {
      if (css) { const l = document.createElement("link"); l.rel = "stylesheet"; l.href = src; document.head.appendChild(l); res(); return; }
      const s = document.createElement("script"); s.src = src; s.onload = () => res(); s.onerror = () => { console.error("Painel: não foi possível carregar " + src); res(); };
      document.body.appendChild(s);
    });
  }
  async function boot() {
    $("#p-burger").addEventListener("click", () => ($("#p-side").classList.contains("open") ? fecharMenu() : abrirMenu()));
    $("#p-scrim").addEventListener("click", fecharMenu);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#p-side").classList.contains("open") && !$("#p-modal-root").children.length) fecharMenu(); });
    window.addEventListener("hashchange", () => { if (ctx.papel) rota(); });
    for (const m of window.PAINEL_MODULOS || []) {
      if (m.css) await carregar("css/painel-" + m.id + ".css", true);
      await carregar("js/painel/" + m.id + ".js");
    }
    if (window.SophiaDB && window.SophiaDB.enabled) iniciarBanco(); else iniciarDemo();
  }

  window.PAINEL = { registrar, ctx, icones: ICONES, navegar, versao: 1 };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();
})();
