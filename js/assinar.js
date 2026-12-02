/* Página pública de assinatura (assinar.html?t=TOKEN).
   Fluxo: SophiaDB.contratos.porToken -> cliente marca os grupos do checklist, desenha a assinatura (canvas)
   -> enviarAssinatura (PNG) -> assinar -> comprovante. Sem back end configurado, roda em modo demonstração
   com dados fictícios (use ?t=demo, ?t=demo-expirado, ?t=demo-assinado, ?t=demo-invalido, ?t=demo-cancelado). */
(function () {
  const S = window.SOPHIA || {};
  const DB = window.SophiaDB || { enabled: false };
  const DEMO = !DB.enabled;
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const waLink = (text) => "https://wa.me/" + (S.WHATSAPP || "") + (text ? "?text=" + encodeURIComponent(text) : "");
  const fmtDate = (s) => (s ? String(s).slice(0, 10).split("-").reverse().join("/") : "");
  const hhmm = (s) => (s ? String(s).slice(0, 5) : "");
  const DOW = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
  const dowOf = (s) => (s ? DOW[new Date(String(s).slice(0, 10) + "T12:00:00").getDay()] : "");
  const fmtStamp = (iso) => {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString("pt-BR") + " às " + d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  };

  const token = (new URLSearchParams(location.search).get("t") || "").trim();
  let contract = null;      // resposta de get_contract_by_token
  let hasInk = false;

  /* ---------- telas ---------- */
  const SCREENS = ["st-loading", "st-problem", "st-signed", "st-contract", "receipt"];
  function show(id) {
    SCREENS.forEach((s) => { $(s).hidden = s !== id; });
    window.scrollTo({ top: 0, behavior: REDUCED ? "auto" : "smooth" });
  }
  function problem(title, text, retry) {
    $("pb-title").innerHTML = title;
    $("pb-text").textContent = text;
    $("pb-wa").href = waLink("Olá! Tive um problema com o link para assinar o termo de locação da Sophia Festas.");
    $("pb-retry").hidden = !retry;
    show("st-problem");
  }

  /* ---------- dados (real ou demonstração) ---------- */
  const DEMO_TEXT = [
    "## 1. Partes",
    "Locadora: Sophia Festas. Locatário(a): a pessoa que assina este termo, identificada por nome completo, CPF e telefone.",
    "## 2. Objeto, data e horário",
    "Aluguel de uma casa de lazer, exclusivamente como espaço, pelo período de 8 horas de festa, na data e no horário informados na reserva.",
    "Caso o horário seja ultrapassado, o locatário deve entrar em contato com o anfitrião, e será cobrada uma taxa extra.",
    "## 3. Valores e pagamento",
    "- Para confirmar a data de locação, é exigido sinal de 20% do valor do evento, pago antecipadamente.",
    "- O restante do aluguel deve ser quitado até 5 dias antes do evento.",
    "- Demais valores e condições: combinados pelo WhatsApp.",
    "## 4. Responsabilidade por danos",
    "Com a casa conferida e em ordem, qualquer dano causado pelo locatário ou por qualquer pessoa presente na festa será de responsabilidade financeira do locatário.",
    "## 5. Regras da casa",
    "- Não arrancar as mudas.",
    "- Não entrar com vidro na piscina.",
    "- Não rabiscar as paredes.",
  ].join("\n");
  function demoContract(t) {
    const base = {
      status: "enviado", expirado: false, assinado_em: null, codigo: null, versao: 1, nome_assinante: null,
      texto: DEMO_TEXT,
      checklist: [
        { g: "Área externa", items: ["Garagem", "Gramado", "Portão", "Piscina", "Ducha", "Iluminação", "Churrasqueira"] },
        { g: "Banheiros", items: ["Papel higiênico", "Saco de lixo", "Iluminação"] },
        { g: "Cozinha", items: ["Geladeira", "Cervejeira", "Fogão", "Tomadas"] },
        { g: "Parte de cima", items: ["Salão de jogos", "Som", "Controle da TV"] },
      ],
      reserva: { data: "2027-03-20", tipo_evento: "Aniversário", cliente: "Maria Exemplo", inicio: "14:00", fim: "22:00", convidados: 60 },
    };
    if (t === "demo-invalido") return null;
    if (t === "demo-expirado") base.expirado = true;
    if (t === "demo-cancelado") base.status = "cancelado";
    if (t === "demo-assinado") Object.assign(base, { status: "assinado", assinado_em: new Date().toISOString(), codigo: "SF-DEMO-2027", nome_assinante: "Maria Exemplo da Silva" });
    return base;
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  async function fetchContract() {
    if (DEMO) { await sleep(400); return demoContract(token); }
    return DB.contratos.porToken(token);
  }

  /* ---------- renderização do texto do contrato ---------- */
  function renderBody(texto) {
    const out = []; let list = [];
    const flush = () => { if (list.length) { out.push("<ul>" + list.map((t) => "<li>" + esc(t) + "</li>").join("") + "</ul>"); list = []; } };
    String(texto || "").split(/\r?\n/).forEach((raw) => {
      const l = raw.trim();
      if (!l) { flush(); return; }
      if (/^#{1,3}\s+/.test(l)) { flush(); out.push("<h3>" + esc(l.replace(/^#{1,3}\s+/, "")) + "</h3>"); }
      else if (/^[-*]\s+/.test(l)) list.push(l.replace(/^[-*]\s+/, ""));
      else { flush(); out.push("<p>" + esc(l) + "</p>"); }
    });
    flush();
    return out.join("");
  }

  /* ---------- checklist por grupo ---------- */
  let cks = [];
  function renderChecklist(groups) {
    $("ck-grid").innerHTML = groups.map((c, i) =>
      '<label class="ck-card" for="ck-' + i + '">' +
      '<span class="ck-head"><input type="checkbox" class="ck" id="ck-' + i + '" data-g="' + esc(c.g) + '"><span class="ck-title">' + esc(c.g) + '</span><span class="ck-n">' + c.items.length + (c.items.length === 1 ? " item" : " itens") + "</span></span>" +
      '<span class="ck-tags">' + c.items.map((t) => "<i>" + esc(t) + "</i>").join("") + "</span>" +
      '<span class="ck-say">Confirmo que tudo está presente e funcionando (OK)</span></label>').join("");
    cks = Array.from(document.querySelectorAll(".ck"));
    const upd = () => {
      const n = cks.filter((c) => c.checked).length;
      $("ck-count").textContent = n + " de " + cks.length + " grupos conferidos";
      cks.forEach((c) => c.closest(".ck-card").classList.toggle("on", c.checked));
      if (n === cks.length) setErr("checklist", "");
    };
    cks.forEach((c) => c.addEventListener("change", upd));
    upd();
  }

  /* ---------- validação ---------- */
  function validCPF(v) {
    const d = v.replace(/\D/g, "");
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dv = (len) => { let sum = 0; for (let i = 0; i < len; i++) sum += +d[i] * (len + 1 - i); const r = (sum * 10) % 11; return r === 10 ? 0 : r; };
    return dv(9) === +d[9] && dv(10) === +d[10];
  }
  function setErr(id, msg) {
    const el = document.querySelector('[data-for="' + id + '"]');
    if (el) el.textContent = msg || "";
    const inp = $(id) || (id === "pad" ? $("pad-wrap") : null);
    const f = inp && (inp.closest(".field") || inp);
    if (f && id !== "pad") f.classList.toggle("bad", !!msg);
    if (id === "pad") $("pad-wrap").classList.toggle("bad", !!msg);
  }
  $("s-cpf").addEventListener("input", (e) => {
    const d = e.target.value.replace(/\D/g, "").slice(0, 11);
    e.target.value = d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  });

  // some com a mensagem de erro assim que o campo é corrigido
  ["s-name", "s-cpf", "s-phone"].forEach((id) => $(id).addEventListener("input", () => setErr(id, "")));
  ["s-accept", "s-lgpd"].forEach((id) => $(id).addEventListener("change", () => { if ($(id).checked) setErr(id, ""); }));

  /* ---------- assinatura no canvas (mouse, toque e caneta) ---------- */
  const pad = $("pad"), ctx = pad.getContext("2d");
  let drawing = false, last = null, inkLen = 0;
  function resetPad() {
    ctx.clearRect(0, 0, pad.width, pad.height);
    ctx.lineWidth = 3.2; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#0b1a4a";
    hasInk = false; inkLen = 0; $("pad-wrap").classList.remove("has-ink");
  }
  function pt(e) {
    const r = pad.getBoundingClientRect();
    return { x: (e.clientX - r.left) * (pad.width / r.width), y: (e.clientY - r.top) * (pad.height / r.height) };
  }
  pad.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    drawing = true; last = pt(e);
    ctx.beginPath(); ctx.arc(last.x, last.y, 1.6, 0, 6.3); ctx.fillStyle = "#0b1a4a"; ctx.fill();
  });
  pad.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    (evs.length ? evs : [e]).forEach((ev) => {
      const p = pt(ev);
      const mid = { x: (last.x + p.x) / 2, y: (last.y + p.y) / 2 };
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.quadraticCurveTo(last.x, last.y, mid.x, mid.y); ctx.stroke();
      inkLen += Math.hypot(p.x - last.x, p.y - last.y);
      last = p;
    });
    if (inkLen > 60 && !hasInk) { hasInk = true; $("pad-wrap").classList.add("has-ink"); setErr("pad", ""); }
  });
  const endDraw = () => { drawing = false; };
  pad.addEventListener("pointerup", endDraw);
  pad.addEventListener("pointercancel", endDraw);
  pad.addEventListener("lostpointercapture", endDraw);
  pad.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
  $("pad-clear").addEventListener("click", resetPad);
  resetPad();

  function padBlob() {   // PNG com fundo branco
    const c = document.createElement("canvas"); c.width = pad.width; c.height = pad.height;
    const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(pad, 0, 0);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("png"))), "image/png"));
  }

  /* ---------- envio ---------- */
  let busy = false;
  $("sign-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (busy || !contract) return;
    const name = $("s-name").value.trim().replace(/\s+/g, " ");
    const cpf = $("s-cpf").value, phone = $("s-phone").value.trim();
    const errs = {};
    if (name.split(" ").length < 2) errs["s-name"] = "Informe o nome completo.";
    if (!validCPF(cpf)) errs["s-cpf"] = "CPF inválido.";
    if (phone.replace(/\D/g, "").length < 10) errs["s-phone"] = "Informe o telefone com DDD.";
    if (cks.some((c) => !c.checked)) errs.checklist = "Marque todos os grupos do checklist para assinar.";
    if (!$("s-accept").checked) errs["s-accept"] = "É preciso aceitar o termo.";
    if (!$("s-lgpd").checked) errs["s-lgpd"] = "É preciso autorizar o uso dos dados para assinar.";
    if (!hasInk) errs.pad = "Desenhe a sua assinatura no quadro.";
    ["s-name", "s-cpf", "s-phone", "checklist", "s-accept", "s-lgpd", "pad"].forEach((id) => setErr(id, errs[id]));
    $("s-error").hidden = true;
    const keys = Object.keys(errs);
    if (keys.length) {
      const first = keys[0];
      const target = first === "checklist" ? $("ck-grid") : first === "pad" ? $("pad-wrap") : $(first);
      target.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
      if (target.focus && first !== "checklist" && first !== "pad") target.focus({ preventScroll: true });
      return;
    }

    busy = true; const btn = $("s-submit"); const label = btn.textContent;
    btn.disabled = true; btn.textContent = "Enviando…";
    try {
      const checklist = {}; cks.forEach((c) => { checklist[c.dataset.g] = true; });
      let result;
      if (DEMO) {
        await sleep(700);
        result = { ok: true, assinado_em: new Date().toISOString(), codigo: "SF-DEMO-" + Math.random().toString(36).slice(2, 6).toUpperCase() };
      } else {
        const blob = await padBlob();
        const path = await DB.contratos.enviarAssinatura(token, blob, "assinatura-" + Date.now());
        result = await DB.contratos.assinar({ token, nome: name, cpf: cpf.replace(/\D/g, ""), telefone: phone, checklist, aceite: true, aceiteLgpd: true, assinaturaPath: path });
      }
      showReceipt(result, name, cpf);
      if (!DEMO) requestPdf();
    } catch (er) {
      const msg = (er && er.friendly) || "Não foi possível enviar a assinatura. Confira a conexão e tente de novo.";
      const box = $("s-error");
      box.textContent = msg; box.hidden = false;
      box.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "center" });
      // link vencido/já assinado no meio do caminho: recarrega o estado real
      if (!DEMO && /expir|assinad|inválid|invalid/i.test(msg)) setTimeout(load, 2500);
    } finally {
      busy = false; btn.disabled = false; btn.textContent = label;
    }
  });

  // Pede o PDF do contrato assinado. Não bloqueia nem avisa em caso de falha: o cron gera em até 10 min.
  function requestPdf() {
    try {
      const cfg = window.SOPHIA_SUPABASE || {};
      const base = String(cfg.url || "").trim().replace(/\/+$/, "");
      const key = String(cfg.anonKey || "").trim();
      fetch(base + "/functions/v1/generate-contract-pdf", {
        method: "POST", keepalive: true,
        headers: { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      }).catch(() => {});
    } catch (e) { /* ignora */ }
  }

  function receiptRows(r, name, cpf, c) {
    const rv = c.reserva || {};
    const d = String(cpf || "").replace(/\D/g, "");
    const rows = [["Locatário(a)", name]];
    if (d.length === 11) rows.push(["CPF", "***." + d.slice(3, 6) + "." + d.slice(6, 9) + "-**"]);
    if (rv.data) rows.push(["Data do evento", fmtDate(rv.data) + " (" + dowOf(rv.data) + ")"]);
    if (rv.inicio) rows.push(["Horário", hhmm(rv.inicio) + (rv.fim ? " às " + hhmm(rv.fim) : "")]);
    if (rv.tipo_evento) rows.push(["Tipo de evento", rv.tipo_evento]);
    const total = (c.checklist || []).reduce((n, g) => n + g.items.length, 0);
    if (total) rows.push(["Checklist", total + " itens conferidos e OK"]);
    rows.push(["Assinado em", fmtStamp(r.assinado_em)]);
    return rows;
  }
  const dl = (rows) => rows.map((r) => "<dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd>").join("");

  function showReceipt(r, name, cpf) {
    $("receipt-data").innerHTML = dl(receiptRows(r, name, cpf, contract));
    $("receipt-code").textContent = "Código: " + (r.codigo || "—");
    const rv = contract.reserva || {};
    $("btn-wa").href = waLink([
      "*Termo de locação assinado — Sophia Festas*", "Nome: " + name,
      rv.data ? "Data do evento: " + fmtDate(rv.data) : "", "Assinado em: " + fmtStamp(r.assinado_em), "*Código: " + (r.codigo || "") + "*",
    ].filter(Boolean).join("\n"));
    show("receipt");
    try { history.replaceState(null, "", location.pathname); } catch (e) {}   // tira o token da barra de endereço
  }
  $("btn-print").addEventListener("click", () => window.print());

  /* ---------- carga ---------- */
  function showContract(c) {
    contract = c;
    const rv = c.reserva || {};
    const first = String(rv.cliente || "").split(" ")[0];
    $("ct-hello").textContent = (first ? "Olá, " + first + "! " : "") + "Leia o termo com atenção, confira a casa, assine no quadro e envie. Leva poucos minutos.";
    const resv = [];
    if (rv.data) resv.push(["Data", fmtDate(rv.data) + " · " + dowOf(rv.data)]);
    if (rv.inicio) resv.push(["Horário", hhmm(rv.inicio) + (rv.fim ? " às " + hhmm(rv.fim) : "")]);
    if (rv.tipo_evento) resv.push(["Evento", rv.tipo_evento]);
    if (rv.convidados) resv.push(["Convidados", String(rv.convidados)]);
    $("ct-resv").innerHTML = resv.map((r) => "<div><dt>" + esc(r[0]) + "</dt><dd>" + esc(r[1]) + "</dd></div>").join("");
    $("ct-resv").hidden = !resv.length;
    $("term").innerHTML = renderBody(c.texto);
    renderChecklist(c.checklist || []);
    if (c.nome_assinante && !$("s-name").value) $("s-name").value = c.nome_assinante;
    show("st-contract");
  }

  async function load() {
    show("st-loading");
    $("demo-banner").hidden = !DEMO;
    if (!token || (!DEMO && !/^[A-Za-z0-9_-]{16,}$/.test(token))) {
      return problem("Link <em>incompleto</em>", "Este endereço não tem o código do seu termo. Abra o link exatamente como foi enviado pela Sophia Festas, ou peça um novo pelo WhatsApp.");
    }
    let c;
    try { c = await fetchContract(); }
    catch (er) {
      return problem("Não conseguimos <em>abrir o termo</em>", (er && er.friendly) || "Verifique a conexão com a internet e tente de novo.", true);
    }
    if (!c) return problem("Link <em>inválido</em>", "Não encontramos um termo para este link. Confira se ele foi copiado por inteiro ou peça um novo pelo WhatsApp.");
    if (c.status === "assinado") {
      contract = c;
      $("sg-data").innerHTML = dl([["Assinado por", c.nome_assinante || "—"], ["Assinado em", fmtStamp(c.assinado_em)]].concat(c.reserva && c.reserva.data ? [["Data do evento", fmtDate(c.reserva.data)]] : []));
      $("sg-code").textContent = c.codigo ? "Código: " + c.codigo : "";
      $("sg-wa").href = waLink("Olá! Sobre o termo de locação já assinado" + (c.codigo ? " (código " + c.codigo + ")" : "") + ".");
      return show("st-signed");
    }
    if (c.status === "cancelado") return problem("Termo <em>cancelado</em>", "Este termo foi cancelado e não pode mais ser assinado. Fale com a Sophia Festas para receber um novo.");
    if (c.expirado) return problem("Link <em>expirado</em>", "O prazo para assinar por este link terminou. Peça um novo link pelo WhatsApp e assine em poucos minutos.");
    showContract(c);
  }
  $("pb-retry").addEventListener("click", load);
  load();
})();
