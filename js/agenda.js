/* =========================================================
   Agenda da equipe.
   Casa única, locada por diária (só o espaço): conflito por DATA.
   Preços e regras vêm de window.SOPHIA (js/config.js).
   Dois modos, conforme js/supabase-config.js:
   - vazio: MODO LOCAL, dados só no navegador (localStorage);
   - preenchido: Supabase (login real, reservas no banco, js/supabase-client.js).
   ========================================================= */
(function () {
  const KEY = "sophia.bookings.v2";
  const OLD_KEY = "sophia.bookings.v1";
  const SESSION = "sophia.session";
  const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const DOW = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];

  const S = window.SOPHIA;
  if (!S) console.error("js/config.js não carregou: window.SOPHIA indefinido.");
  const OPTIONALS = (S && S.OPTIONALS) || [];
  const EVENT_TYPES = ((S && S.EVENT_TYPES) || ["Outro"]).map((t) => (typeof t === "string" ? t : t.label || t.id));

  const DB = window.SophiaDB && window.SophiaDB.enabled ? window.SophiaDB : null;

  const $ = (s) => document.querySelector(s);
  const $$ = (s) => document.querySelectorAll(s);
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const brl = (v) => {
    const n = Number(v || 0), frac = Math.abs(n * 100 % 100) > 0.001 && Math.abs(n * 100 % 100) < 99.999;
    return "R$ " + n.toLocaleString("pt-BR", frac ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 });
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const statusClass = (s) => (s === "Confirmada" ? "ok" : s === "Cancelada" ? "cancel" : "pre");
  const payClass = (s) => (s === "Pago" ? "ok" : s === "Sinal pago" ? "pre" : "cancel");

  /* ---------- preço (SOPHIA.quote) ---------- */
  function dayInfo(date) {
    try { if (S && date) { const r = S.dayRate(date); if (!r) throw 0; return { rate: r.rate, holiday: !!S.isHoliday(date) }; } } catch (e) {}
    return { rate: 0, holiday: false };
  }
  // detalhamento automático de uma reserva
  function breakdown(date, extraHours, optIds, optManual) {
    let q = { rate: 0, extra: 0, cleaning: 0 };
    try { if (S && date) q = S.quote({ date, extraHours: extraHours || 0, optionals: [] }) || q; } catch (e) {}
    const opts = OPTIONALS.filter((o) => optIds.includes(o.id)).map((o) => ({
      id: o.id, label: o.label, tbd: o.price == null,
      price: o.price == null ? Number((optManual || {})[o.id]) || 0 : o.price,
    }));
    const optTotal = opts.reduce((s, o) => s + o.price, 0);
    return { rate: q.rate || 0, extra: q.extra || 0, cleaning: q.cleaning || 0, opts, optTotal, subtotal: (q.rate || 0) + (q.extra || 0) + (q.cleaning || 0) + optTotal };
  }
  const bookingBreakdown = (b) => breakdown(b.date, b.extraHours, b.opts || [], b.optManual);

  /* ---------- armazenamento ---------- */
  function migrate(b) {
    const value = Number(b.value) || 0, deposit = Number(b.deposit) || 0;
    // reserva antiga com desconto gravado: vira total manual para o valor final não mudar ao reabrir/editar
    const legacyDiscount = Number(b.cashbackUsed) > 0;
    return {
      id: b.id, client: b.client || "", phone: b.phone || "", type: b.type || "Outro", date: b.date,
      start: b.start || "10:00", end: b.end || "18:00", guests: Number(b.guests) || 0,
      extraHours: Number(b.extraHours) || 0, opts: Array.isArray(b.opts) ? b.opts : [], optManual: b.optManual || {},
      term: b.term || "Não assinado", termCode: b.termCode || "", manual: legacyDiscount || (b.manual !== undefined ? !!b.manual : true),
      value, deposit, status: b.status || "Pré-reserva", notes: b.notes || "",
      pay: b.pay || (value > 0 && deposit >= value ? "Pago" : deposit > 0 ? "Sinal pago" : "Pendente"),
    };
  }
  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) { const a = JSON.parse(raw); if (Array.isArray(a)) return a.filter((b) => b && b.date).map(migrate); }
      const old = localStorage.getItem(OLD_KEY); // dados da versão com 4 espaços: descarta espaço/pacote, mantém valor
      if (old) { const a = JSON.parse(old); if (Array.isArray(a)) { const m = a.filter((b) => b && b.date).map(migrate); try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) {} return m; } }
    } catch (e) {}
    return seed();
  }
  function save() {
    if (DB) return; // com Supabase os dados vivem no banco, nunca no localStorage
    try { localStorage.setItem(KEY, JSON.stringify(bookings)); } catch (e) {}
  }
  /* ---------- banco (Supabase): tradução reserva <-> linha ---------- */
  const STATUS_TO_DB = { "Confirmada": "confirmada", "Pré-reserva": "pre", "Cancelada": "cancelada" };
  const STATUS_FROM_DB = { confirmada: "Confirmada", pre: "Pré-reserva", cancelada: "Cancelada" };
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  function toRow(b) {
    return {
      data: b.date, status: STATUS_TO_DB[b.status] || "pre", cliente: b.client, telefone: b.phone || null,
      tipo_evento: b.type || null, horas_extras: Math.max(0, Math.floor(Number(b.extraHours) || 0)), total: Number(b.value) || 0,
      opcionais: b.opts || [], obs: b.notes || null, pagamento: { pay: b.pay, deposit: Number(b.deposit) || 0 },
      detalhes: { start: b.start, end: b.end, guests: b.guests, term: b.term, termCode: b.termCode, manual: !!b.manual, optManual: b.optManual || {} },
    };
  }
  function fromRow(r) {
    const d = obj(r.detalhes), p = obj(r.pagamento);
    return migrate({
      id: r.id, client: r.cliente, phone: r.telefone, type: r.tipo_evento, date: r.data, start: d.start, end: d.end, guests: d.guests,
      extraHours: r.horas_extras, opts: r.opcionais, optManual: d.optManual, term: d.term, termCode: d.termCode,
      manual: d.manual !== undefined ? d.manual : true, value: r.total, deposit: p.deposit, pay: p.pay,
      status: STATUS_FROM_DB[r.status] || "Pré-reserva", notes: r.obs,
    });
  }

  /* ---------- indicador de sincronização ---------- */
  let syncing = 0;
  function setSync(state, msg) {
    const el = $("#sync");
    if (!DB) { el.textContent = "Modo local · dados só neste navegador"; el.className = "sync"; return; }
    el.className = "sync " + state;
    el.textContent = state === "busy" ? "↻ Sincronizando…" : state === "err" ? "⚠ " + (msg || "Erro ao sincronizar") + " — tentar de novo" : "● Sincronizado";
  }
  // executa uma operação no banco mostrando o estado; propaga o erro
  async function track(fn) {
    syncing++; setSync("busy");
    try { const r = await fn(); syncing--; if (!syncing) setSync("ok"); return r; }
    catch (err) {
      syncing--;
      setSync("err", err.friendly);
      if (err.code === "auth") { showToast("Sua sessão expirou. Entre novamente."); setTimeout(() => location.reload(), 1500); }
      throw err;
    }
  }
  async function loadFromDb() {
    const rows = await track(() => DB.list());
    bookings = rows.map(fromRow);
    render();
  }
  $("#sync").addEventListener("click", () => { if (DB && $("#sync").classList.contains("err")) loadFromDb().catch(() => {}); });

  function seed() {
    const t = new Date();
    const at = (offset) => iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() + offset));
    // [cliente, evento, dia(offset), início, fim, convidados, horas extras, opcionais(índices), regras, sinal, status, pagamento, obs]
    const list = [
      ["Mariana Alves", "Aniversário", 2, "10:00", "18:00", 60, 2, [], true, 500, "Confirmada", "Sinal pago", "Decoração própria."],
      ["Lucas e Beatriz", "Confraternização", 5, "11:00", "19:00", 80, 0, [0], true, 800, "Confirmada", "Sinal pago", ""],
      ["Helena Costa", "Aniversário", 6, "14:00", "22:00", 45, 0, [], false, 0, "Pré-reserva", "Pendente", "Aguardando sinal."],
      ["Grupo Aurora", "Confraternização", 9, "12:00", "20:00", 70, 1, [], true, 400, "Confirmada", "Sinal pago", "Fim de ano."],
      ["Rafaela Lima", "Outro", 12, "10:00", "18:00", 50, 0, [], false, 0, "Pré-reserva", "Pendente", ""],
      ["Pedro Santos", "Aniversário", 13, "16:00", "00:00", 100, 0, [], true, 600, "Confirmada", "Sinal pago", "40 anos."],
      ["Camila Rocha", "Aniversário", -3, "12:00", "20:00", 40, 0, [], true, 0, "Confirmada", "Pago", ""],
      ["Família Moreira", "Aniversário", 16, "10:00", "18:00", 70, 0, [], false, 0, "Cancelada", "Pendente", "Cancelado pelo cliente."],
      ["Camila Rocha", "Aniversário", 20, "12:00", "20:00", 60, 0, [], true, 0, "Pré-reserva", "Pendente", "Cliente recorrente."],
    ];
    return list.map((r, i) => {
      const date = at(r[2]);
      const optIds = r[7].map((x) => (OPTIONALS[x] || {}).id).filter(Boolean);
      const bd = breakdown(date, r[6], optIds, {});
      return {
        id: "seed" + i, client: r[0], phone: "(00) 9" + (8000 + i * 137) + "-" + (1000 + i * 71), type: EVENT_TYPES.includes(r[1]) ? r[1] : EVENT_TYPES[0],
        date, start: r[3], end: r[4], guests: r[5], extraHours: r[6], opts: optIds, optManual: {}, term: r[8] ? "Assinado" : "Não assinado", termCode: r[8] ? "SEED-" + (1000 + i) : "", manual: false,
        value: bd.subtotal, deposit: r[9], status: r[10], pay: r[11], notes: r[12],
      };
    });
  }

  let bookings = DB ? [] : load();
  let view = new Date(); view.setDate(1);
  let selectedDay = null;

  /* ---------- login ---------- */
  function enter() {
    $("#login").style.display = "none";
    $("#dash").classList.add("on");
    setSync("ok");
    render();
  }
  const setHidden = (sel, on) => { $(sel).hidden = on; };
  const showErr = (sel, msg) => { const w = $(sel); w.textContent = msg || ""; w.classList.toggle("on", !!msg); };
  function showMsg(msg) { const m = $("#l-msg"); m.textContent = msg || ""; m.hidden = !msg; }

  if (!DB) {
    // modo local: comportamento do protótipo (qualquer usuário/senha entra)
    $("#export-open").hidden = false;
    setSync("ok");
    $("#login-form").addEventListener("submit", (e) => {
      e.preventDefault();
      try { sessionStorage.setItem(SESSION, "1"); } catch (err) {}
      enter();
      showToast("Que bom te ver de novo na agenda ✦");
    });
    const logoutLocal = () => {
      try { sessionStorage.removeItem(SESSION); } catch (err) {}
      location.reload();
    };
    $("#logout").addEventListener("click", logoutLocal);
    $("#m-logout").addEventListener("click", logoutLocal);
    try { if (sessionStorage.getItem(SESSION)) enter(); } catch (err) {}
  } else {
    // Supabase: e-mail + senha reais, só administradores entram
    $("label[for=l-user]").textContent = "E-mail";
    Object.assign($("#l-user"), { type: "email", value: "", autocomplete: "username", required: true });
    Object.assign($("#l-pass"), { value: "", required: true });
    $("#l-forgot").hidden = false;
    $("#import-open").hidden = false;
    setSync("ok");

    const busyLogin = (on) => { $("#l-submit").disabled = on; $("#r-submit").disabled = on; };
    // depois de autenticar: confere se a conta é de administrador
    async function admit() {
      let ok;
      try { ok = await DB.isAdmin(); } catch (err) { await DB.signOut(); throw err; }
      if (!ok) { await DB.signOut(); throw DB.fail("Esta conta não tem permissão de administrador.", 403, "forbidden"); }
      const u = DB.user();
      if (u && u.email) $(".side-user small").textContent = u.email;
      enter();
      await loadFromDb().catch(() => {}); // erro já aparece no indicador
    }
    $("#login-form").addEventListener("submit", async (e) => {
      e.preventDefault(); showErr("#l-err"); showMsg("");
      busyLogin(true);
      try { await DB.signIn($("#l-user").value.trim(), $("#l-pass").value); $("#l-pass").value = ""; await admit(); }
      catch (err) { showErr("#l-err", err.friendly || "Não foi possível entrar."); }
      finally { busyLogin(false); }
    });
    $("#l-forgot").addEventListener("click", async () => {
      showErr("#l-err"); showMsg("");
      const email = $("#l-user").value.trim();
      if (!email) { showErr("#l-err", "Digite seu e-mail acima e clique de novo em “Esqueci minha senha”."); $("#l-user").focus(); return; }
      busyLogin(true);
      try {
        await DB.recover(email);
        // mesma resposta exista ou não a conta (não revela quais e-mails são cadastrados)
        showMsg("Se este e-mail tiver acesso, você receberá um link para redefinir a senha. Confira também o spam.");
      } catch (err) { showErr("#l-err", err.friendly || "Não foi possível enviar o e-mail."); }
      finally { busyLogin(false); }
    });
    $("#reset-form").addEventListener("submit", async (e) => {
      e.preventDefault(); showErr("#r-err");
      const p1 = $("#r-pass").value;
      if (p1 !== $("#r-pass2").value) { showErr("#r-err", "As senhas não são iguais."); return; }
      busyLogin(true);
      try { await DB.updatePassword(p1); $("#r-pass").value = $("#r-pass2").value = ""; await admit(); }
      catch (err) { showErr("#r-err", err.friendly || "Não foi possível salvar a senha."); }
      finally { busyLogin(false); }
    });
    async function logoutDb() { await DB.signOut(); location.reload(); }
    $("#logout").addEventListener("click", logoutDb);
    $("#m-logout").addEventListener("click", logoutDb);

    // ao abrir: link de recuperação de senha? senão, sessão guardada?
    (async () => {
      try {
        const rec = await DB.consumeRecoveryHash();
        if (rec.error) showErr("#l-err", rec.error);
        if (rec.recovery) { setHidden("#login-form", true); setHidden("#reset-form", false); return; }
        if (await DB.restore()) await admit();
      } catch (err) { showErr("#l-err", err.friendly || "Não foi possível restaurar a sessão."); }
    })();
  }

  /* ---------- navegação entre visões ---------- */
  $$("[data-view]").forEach((b) =>
    b.addEventListener("click", () => {
      const v = b.dataset.view;
      $$("[data-view]").forEach((x) => x.classList.toggle("active", x.dataset.view === v));
      $$(".view").forEach((x) => x.classList.toggle("on", x.id === "view-" + v));
    })
  );

  /* ---------- render ---------- */
  function render() {
    const now = new Date();
    $("#today-label").textContent = now.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    renderStats();
    renderCalendar();
    renderList();
    renderTable();
  }

  function inMonth(b) {
    const d = parse(b.date);
    return d.getFullYear() === view.getFullYear() && d.getMonth() === view.getMonth();
  }

  function renderStats() {
    const month = bookings.filter(inMonth);
    const active = month.filter((b) => b.status !== "Cancelada");
    $("#s-month").textContent = active.length;
    $("#s-month-sub").textContent = MONTHS[view.getMonth()] + " " + view.getFullYear();
    $("#s-ok").textContent = active.filter((b) => b.status === "Confirmada").length;
    $("#s-pre").textContent = active.filter((b) => b.status === "Pré-reserva").length;
    $("#s-rev").textContent = brl(active.reduce((s, b) => s + Number(b.value || 0), 0));
  }

  function renderCalendar() {
    $("#month-label").textContent = MONTHS[view.getMonth()] + " " + view.getFullYear();
    const cal = $("#cal");
    cal.innerHTML = DOW.map((d) => `<div class="dow">${d}</div>`).join("");
    const start = new Date(view.getFullYear(), view.getMonth(), 1 - view.getDay());
    const todayIso = iso(new Date());
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const key = iso(d);
      const evs = bookings.filter((b) => b.date === key).sort((a, b) => a.start.localeCompare(b.start));
      const info = dayInfo(key);
      const active = evs.filter((b) => b.status !== "Cancelada").length;
      const busy = active > 0, dup = active > 1;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = "day" +
        (info.holiday ? " holiday" : "") +
        (busy ? " busy" : "") + (dup ? " dup" : "") +
        (d.getMonth() !== view.getMonth() ? " other" : "") +
        (key === todayIso ? " today" : "") +
        (key === selectedDay ? " selected" : "");
      cell.title = `${dup ? "⚠ Conflito: mais de uma reserva neste dia · " : ""}${info.holiday ? "Feriado / data comemorativa" : ""}`.replace(/ · $/, "");
      cell.innerHTML = `<span class="top"><span class="num">${d.getDate()}</span>` +
        `<span class="rate">${info.holiday ? "★" : ""}</span></span>` +
        evs.slice(0, 2).map((b) => `<span class="chip ${statusClass(b.status)}" title="${esc(b.client)}">${esc(b.client.split(" ")[0])}</span>`).join("") +
        (evs.length > 2 ? `<span class="more">+${evs.length - 2} mais</span>` : "");
      // o clique simples re-renderiza o calendário e descartaria o dblclick: usa a contagem de cliques
      cell.addEventListener("click", (e) => {
        selectedDay = key;
        if (e.detail >= 2) { renderCalendar(); renderList(); openModal(null, key); return; }
        renderCalendar(); renderList();
      });
      cal.appendChild(cell);
    }
  }

  function evCard(b) {
    const d = parse(b.date);
    return `<div class="ev" data-id="${esc(b.id)}">
      <div class="ev-date"><b>${pad(d.getDate())}</b><small>${MONTHS[d.getMonth()].slice(0, 3)}</small></div>
      <div><h4>${esc(b.client)}</h4><p>${esc(b.type)} · ${esc(b.start)}–${esc(b.end)} · ${brl(b.value)}</p></div>
      <span class="badge ${statusClass(b.status)}">${esc(b.status)}</span>
    </div>`;
  }

  function emptyState(msg, withButton) {
    return `<div class="empty">${SophiaBrand.butterflySVG()}${msg}${withButton ? `<br><br><button class="btn btn-ghost" data-new-day>+ Reservar este dia</button>` : ""}</div>`;
  }

  function renderList() {
    const list = $("#ev-list");
    let items;
    if (selectedDay) {
      const d = parse(selectedDay);
      const info = dayInfo(selectedDay);
      $("#side-title").textContent = d.toLocaleDateString("pt-BR", { day: "numeric", month: "long" }).toUpperCase();
      $("#clear-day").style.display = "";
      items = bookings.filter((b) => b.date === selectedDay).sort((a, b) => a.start.localeCompare(b.start));
      const nAct = items.filter((b) => b.status !== "Cancelada").length;
      const taken = nAct > 0;
      list.innerHTML = `<div class="day-info"><span class="dot ${info.holiday ? "holiday" : ""}"></span>${info.holiday ? "Feriado / data comemorativa · " : ""}a partir de ${brl(info.rate)}</div>` +
        (nAct > 1 ? `<div class="warn on">⚠ Conflito de data: ${nAct} reservas ativas neste dia. Cancele ou mude a data de uma delas.</div>` : "") +
        (items.length
          ? items.map(evCard).join("") + (taken ? "" : `<button class="btn btn-ghost" data-new-day style="justify-self:center;margin-top:.4rem">+ Reservar este dia</button>`)
          : emptyState("Data livre.", true));
    } else {
      $("#side-title").textContent = "PRÓXIMOS EVENTOS";
      $("#clear-day").style.display = "none";
      const today = iso(new Date());
      items = bookings.filter((b) => b.date >= today && b.status !== "Cancelada")
        .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).slice(0, 8);
      list.innerHTML = items.length ? items.map(evCard).join("") : emptyState("Nenhum evento agendado ainda.");
    }
    list.querySelectorAll(".ev").forEach((el) => el.addEventListener("click", () => openModal(el.dataset.id)));
    list.querySelectorAll("[data-new-day]").forEach((el) => el.addEventListener("click", () => openModal(null, selectedDay)));
  }
  $("#clear-day").addEventListener("click", () => { selectedDay = null; renderCalendar(); renderList(); });

  function breakdownText(b) {
    if (b.manual) return "valor ajustado manualmente";
    const bd = bookingBreakdown(b);
    const parts = [`diária ${brl(bd.rate)}`];
    if (bd.extra) parts.push(`+${b.extraHours}h extra ${brl(bd.extra)}`);
    if (bd.cleaning) parts.push(`limpeza ${brl(bd.cleaning)}`);
    if (bd.optTotal) parts.push(`opcionais ${brl(bd.optTotal)}`);
    return parts.join(" · ");
  }

  const dupDates = () => { const c = {}; bookings.forEach((b) => { if (b.status !== "Cancelada") c[b.date] = (c[b.date] || 0) + 1; }); return c; };

  function renderTable() {
    const dups = dupDates();
    const q = $("#f-search").value.trim().toLowerCase();
    const st = $("#f-status").value;
    const py = $("#f-pay").value;
    const rows = bookings
      .filter((b) => (!q || b.client.toLowerCase().includes(q)) && (!st || b.status === st) && (!py || b.pay === py))
      .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    $("#tbody").innerHTML = rows.length
      ? rows.map((b) => `<tr class="row" data-id="${esc(b.id)}">
          <td>${parse(b.date).toLocaleDateString("pt-BR")}${b.status !== "Cancelada" && dups[b.date] > 1 ? ' <span class="badge cancel" title="Mais de uma reserva neste dia">⚠ conflito</span>' : ""}<br><small style="color:var(--muted)">${esc(b.start)}–${esc(b.end)}</small></td>
          <td>${esc(b.client)}<br><small style="color:var(--muted)">${esc(b.phone || "")}</small></td>
          <td>${esc(b.type)}<br><small style="color:var(--muted)">${b.term === "Assinado" ? "termo assinado" + (b.termCode ? " · " + esc(b.termCode) : "") : "termo não assinado"}</small></td>
          <td>${esc(b.guests)}</td>
          <td>${brl(b.value)}<br><small style="color:var(--muted)">${esc(breakdownText(b))}</small></td>
          <td><span class="badge ${payClass(b.pay)}">${esc(b.pay)}</span><br><small style="color:var(--muted)">sinal ${brl(b.deposit)}</small></td>
          <td><span class="badge ${statusClass(b.status)}">${esc(b.status)}</span></td>
        </tr>`).join("")
      : `<tr><td colspan="7">${emptyState("Nenhuma reserva encontrada.")}</td></tr>`;
    $$("#tbody tr.row").forEach((tr) => tr.addEventListener("click", () => openModal(tr.dataset.id)));
  }
  ["#f-search", "#f-status", "#f-pay"].forEach((s) => $(s).addEventListener("input", renderTable));

  /* ---------- navegação do mês ---------- */
  $("#prev").addEventListener("click", () => { view.setMonth(view.getMonth() - 1); selectedDay = null; render(); });
  $("#next").addEventListener("click", () => { view.setMonth(view.getMonth() + 1); selectedDay = null; render(); });

  /* ---------- modal de reserva ---------- */
  const f = {
    id: $("#b-id"), client: $("#b-client"), phone: $("#b-phone"), type: $("#b-type"),
    date: $("#b-date"), start: $("#b-start"), end: $("#b-end"), guests: $("#b-guests"), extra: $("#b-extra"),
    term: $("#b-term"), termCode: $("#b-termcode"), value: $("#b-value"), deposit: $("#b-deposit"), pay: $("#b-pay"), status: $("#b-status"),
    notes: $("#b-notes"),
  };
  f.type.innerHTML = EVENT_TYPES.map((t) => `<option>${esc(t)}</option>`).join("");
  $("#b-opts").innerHTML = OPTIONALS.map((o) => `<div class="opt" data-opt="${esc(o.id)}">
      <label class="check"><input type="checkbox" value="${esc(o.id)}"> ${esc(o.label)} <em>${o.price == null ? "a combinar" : brl(o.price)}</em></label>
      ${o.price == null ? `<input type="number" class="opt-val" min="0" step="any" placeholder="R$" aria-label="Valor de ${esc(o.label)}" disabled>` : ""}
    </div>`).join("") || `<small style="color:var(--muted)">Nenhum opcional cadastrado.</small>`;

  let manual = false; // total ajustado à mão pela equipe

  const selectedOpts = () => [...$$("#b-opts input[type=checkbox]:checked")].map((c) => c.value);
  const manualOpts = () => {
    const o = {};
    $$("#b-opts .opt").forEach((el) => { const v = el.querySelector(".opt-val"); if (v && v.value !== "") o[el.dataset.opt] = Number(v.value) || 0; });
    return o;
  };

  // recalcula detalhamento e (se não estiver manual) o total
  function recalc() {
    $$("#b-opts .opt").forEach((el) => {
      const v = el.querySelector(".opt-val");
      if (v) v.disabled = !el.querySelector("input[type=checkbox]").checked;
    });
    const date = f.date.value;
    const extraH = Math.max(0, Number(f.extra.value) || 0);
    const bd = breakdown(date, extraH, selectedOpts(), manualOpts());
    const info = dayInfo(date);
    const auto = bd.subtotal;
    if (!manual) f.value.value = auto;
    $("#b-recalc").style.display = manual ? "" : "none";

    const row = (l, v, cls) => `<div class="q-row ${cls || ""}"><span>${l}</span><b>${v}</b></div>`;
    let h = "";
    if (!date) h = `<div class="q-row"><span>Escolha a data para calcular a diária.</span></div>`;
    else {
      h += row(`Diária (a partir de)${info.holiday ? " · feriado" : ""}`, brl(bd.rate));
      h += row(`Horas adicionais${extraH ? ` (${extraH}h)` : ""}`, brl(bd.extra));
      h += row("Taxa de limpeza", brl(bd.cleaning));
      bd.opts.forEach((o) => { h += row(esc(o.label) + (o.tbd ? " (a combinar)" : ""), brl(o.price)); });
      h += row("Total automático", brl(auto), "tot");
      if (manual) h += row("Total ajustado manualmente", brl(f.value.value), "manual");
    }
    $("#b-quote").innerHTML = h;
  }

  function fill(b, date) {
    f.id.value = b ? b.id : "";
    f.client.value = b ? b.client : "";
    f.phone.value = b ? b.phone || "" : "";
    const type = b ? b.type : EVENT_TYPES[0];
    [...f.type.options].forEach((o) => { if (o.dataset.legacy) o.remove(); });
    if (![...f.type.options].some((o) => o.value === type)) { const o = new Option(type, type); o.dataset.legacy = "1"; f.type.add(o); }
    f.type.value = type;
    f.date.value = b ? b.date : date || iso(new Date());
    f.start.value = b ? b.start : "10:00";
    f.end.value = b ? b.end : "18:00";
    f.guests.value = b ? b.guests : 50;
    f.extra.value = b ? b.extraHours || 0 : 0;
    f.term.value = b ? b.term : "Não assinado";
    f.termCode.value = b ? b.termCode || "" : "";
    f.deposit.value = b ? b.deposit : 0;
    f.pay.value = b ? b.pay : "Pendente";
    f.status.value = b ? b.status : "Pré-reserva";
    f.notes.value = b ? b.notes || "" : "";
    $$("#b-opts .opt").forEach((el) => {
      const id = el.dataset.opt, on = !!(b && (b.opts || []).includes(id));
      el.querySelector("input[type=checkbox]").checked = on;
      const v = el.querySelector(".opt-val");
      if (v) v.value = on && b.optManual && b.optManual[id] != null ? b.optManual[id] : "";
    });
    manual = !!(b && b.manual);
    recalc();
    if (b) f.value.value = b.value; // mantém o total gravado (recalc só sobrescreve em modo automático)
  }

  function openModal(id, date) {
    const b = id ? bookings.find((x) => x.id === id) : null;
    $("#m-title").textContent = b ? "Editar reserva" : "Nova reserva";
    $("#m-sub").textContent = b ? `${b.type} de ${b.client}` : "Preencha os dados para bloquear a data (casa única, uma reserva por dia).";
    $("#b-delete").style.display = b ? "" : "none";
    if (!modalOpen()) opener = document.activeElement;
    fill(b, date);
    checkConflict();
    $("#b-err").classList.remove("on");
    $("#modal").classList.add("on");
    setTimeout(() => f.client.focus(), 50);
  }
  let opener = null;
  function closeModal() {
    $("#modal").classList.remove("on");
    $("#b-err").classList.remove("on");
    const back = opener && document.contains(opener) && opener.offsetParent !== null ? opener : document.querySelector(".topbar [data-new]");
    if (back) back.focus();
    opener = null;
  }
  const modalOpen = () => $("#modal").classList.contains("on");
  const focusables = () => [...$$("#modal button, #modal input, #modal select, #modal textarea")].filter((el) => !el.disabled && el.type !== "hidden" && el.offsetParent !== null);

  $$("[data-new]").forEach((b) => b.addEventListener("click", () => openModal(null, selectedDay)));
  $("#b-cancel").addEventListener("click", closeModal);
  $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
  addEventListener("keydown", (e) => {
    if (!modalOpen()) return;
    if (e.key === "Escape") { closeModal(); return; }
    if (e.key !== "Tab") return;
    const els = focusables();
    if (!els.length) return;
    const first = els[0], last = els[els.length - 1];
    if (!$("#modal").contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* ---------- exportar disponibilidade (js/disponibilidade.js) ---------- */
  // só datas (sem dados do cliente): reservas CONFIRMADAS de hoje em diante (só elas bloqueiam no site)
  function availabilityText() {
    const today = iso(new Date());
    const dates = [...new Set(bookings.filter((b) => b.status === "Confirmada" && b.date >= today).map((b) => b.date))].sort();
    return { dates, text: `window.SOPHIA_BOOKED = [${dates.map((d) => `'${d}'`).join(", ")}];\n` };
  }
  const exportModal = $("#export-modal");
  const exportOpen = () => exportModal.classList.contains("on");
  function closeExport() { exportModal.classList.remove("on"); $("#export-open").focus(); }
  $("#export-open").addEventListener("click", () => {
    const { dates, text } = availabilityText();
    $("#x-text").value = text;
    $("#x-sub").textContent = `${dates.length} ${dates.length === 1 ? "data" : "datas"} (só reservas confirmadas e futuras; pré-reservas e canceladas ficam de fora, sem nenhum dado de cliente).`;
    exportModal.classList.add("on");
    $("#x-copy").focus();
  });
  $("#x-close").addEventListener("click", closeExport);
  exportModal.addEventListener("click", (e) => { if (e.target.id === "export-modal") closeExport(); });
  $("#x-copy").addEventListener("click", async () => {
    const ta = $("#x-text");
    try { await navigator.clipboard.writeText(ta.value); }
    catch (e) { ta.select(); try { document.execCommand("copy"); } catch (e2) {} }
    showToast("Conteúdo copiado ✦");
  });
  $("#x-download").addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([$("#x-text").value], { type: "text/javascript" }));
    const a = document.createElement("a");
    a.href = url; a.download = "disponibilidade.js";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && exportOpen()) closeExport(); });

  // casa única: outra reserva ativa no mesmo dia é conflito
  function conflicts() {
    if (!f.date.value || f.status.value === "Cancelada") return [];
    return bookings.filter((b) => b.id !== f.id.value && b.date === f.date.value && b.status !== "Cancelada");
  }
  function checkDuration() {
    const w = $("#b-dur");
    let msg = "";
    if (f.start.value && f.end.value) {
      const m = (t) => { const [h, mi] = t.split(":").map(Number); return h * 60 + mi; };
      let d = m(f.end.value) - m(f.start.value);
      if (d <= 0) d += 24 * 60; // fim menor/igual ao início: vira o dia
      const inc = (S && S.HOURS_INCLUDED) || 8;
      const hrs = d / 60;
      const need = Math.ceil(hrs - inc);
      if (need > 0 && (Number(f.extra.value) || 0) < need)
        msg = `⏱ Duração de ${Number.isInteger(hrs) ? hrs : hrs.toFixed(1)}h (a diária inclui ${inc}h). Sugestão: ${need} hora${need > 1 ? "s" : ""} ${need > 1 ? "adicionais" : "adicional"}.`;
    }
    w.textContent = msg;
    w.classList.toggle("on", !!msg);
  }
  function checkConflict() {
    checkDuration();
    const c = conflicts();
    const w = $("#b-warn");
    w.classList.toggle("on", c.length > 0);
    w.innerHTML = c.length
      ? "⚠ Conflito de data: a casa já está reservada neste dia por " + c.map((b) => `<b>${esc(b.client)}</b> (${esc(b.status)}, ${esc(b.start)}–${esc(b.end)})`).join(", ") + "."
      : "";
  }

  ["start", "end"].forEach((k) => f[k].addEventListener("input", checkDuration));
  ["date", "extra", "status", "client"].forEach((k) => f[k].addEventListener("input", () => { recalc(); checkConflict(); }));
  $("#b-opts").addEventListener("input", recalc);
  f.value.addEventListener("input", () => { manual = true; recalc(); });
  $("#b-recalc").addEventListener("click", () => { manual = false; recalc(); });
  f.deposit.addEventListener("input", () => {
    const d = Number(f.deposit.value) || 0, v = Number(f.value.value) || 0;
    f.pay.value = d <= 0 ? "Pendente" : v > 0 && d >= v ? "Pago" : "Sinal pago";
  });

  // erros de validação nativos ficam visíveis dentro do modal
  $("#booking-form").addEventListener("invalid", (e) => {
    const el = e.target, lab = document.querySelector(`label[for="${el.id}"]`);
    const w = $("#b-err");
    w.textContent = `⚠ Verifique "${lab ? lab.textContent.replace(/\s*\(R\$\)/, "") : el.id}": ${el.validationMessage}`;
    w.classList.add("on");
  }, true);

  const modalError = (msg) => { const w = $("#b-err"); w.textContent = "⚠ " + msg; w.classList.add("on"); };

  $("#booking-form").addEventListener("submit", async (e) => {
    $("#b-err").classList.remove("on");
    e.preventDefault();
    if (DB && syncing) { modalError("Aguarde a sincronização terminar para salvar."); return; }
    if (conflicts().length) {
      // no banco a data é única (índice parcial): não deixa nem tentar
      if (DB) { modalError("Já existe uma reserva ativa nesta data. Cancele ou mude a data de uma delas."); return; }
      if (!confirm("A casa já tem reserva nesta data. Salvar mesmo assim?")) return;
    }
    const date = f.date.value;
    const data = {
      id: f.id.value, client: f.client.value.trim(), phone: f.phone.value.trim(), type: f.type.value, date,
      start: f.start.value, end: f.end.value, guests: Number(f.guests.value) || 0,
      extraHours: Math.max(0, Number(f.extra.value) || 0), opts: selectedOpts(), optManual: manualOpts(),
      term: f.term.value, termCode: f.termCode.value.trim(), manual,
      value: Number(f.value.value) || 0, deposit: Number(f.deposit.value) || 0, pay: f.pay.value,
      status: f.status.value, notes: f.notes.value.trim(),
    };
    const isNew = !data.id;
    const prev = bookings;
    if (isNew) {
      data.id = (DB ? "tmp-" : "b") + Date.now();
      bookings = [...bookings, data];
    } else {
      bookings = bookings.map((b) => (b.id === data.id ? data : b));
    }
    save();
    // leva o calendário até o mês da reserva
    const d = parse(data.date);
    view = new Date(d.getFullYear(), d.getMonth(), 1);
    selectedDay = data.date;
    render();
    closeModal();
    if (!DB) { showToast(isNew ? `Reserva de ${esc(data.client)} criada ✦` : "Reserva atualizada ✦"); return; }

    // atualização otimista: já aparece na tela; se o banco recusar, volta ao que era e reabre o formulário
    const tempId = data.id;
    try {
      const saved = fromRow(await track(() => (isNew ? DB.insert(toRow(data)) : DB.update(data.id, toRow(data)))));
      bookings = bookings.map((b) => (b.id === tempId ? saved : b));
      selectedDay = saved.date;
      render();
      showToast(isNew ? `Reserva de ${esc(data.client)} criada ✦` : "Reserva atualizada ✦");
    } catch (err) {
      bookings = prev;
      render();
      openModal(isNew ? null : data.id);
      fill(Object.assign({}, data, { id: isNew ? "" : data.id }));
      checkConflict();
      modalError((err.friendly || "Não foi possível salvar.") + " Nada foi alterado.");
    }
  });

  $("#b-delete").addEventListener("click", async () => {
    const id = f.id.value;
    const b = bookings.find((x) => x.id === id);
    if (!b || !confirm(`Excluir a reserva de ${b.client}?`)) return;
    if (DB && syncing) { modalError("Aguarde a sincronização terminar para excluir."); return; }
    const prev = bookings;
    bookings = bookings.filter((x) => x.id !== id);
    save();
    render();
    closeModal();
    if (!DB) { showToast("Reserva excluída."); return; }
    try { await track(() => DB.remove(id)); showToast("Reserva excluída."); }
    catch (err) {
      bookings = prev; render();
      showToast("Não foi possível excluir: " + esc(err.friendly || "erro desconhecido") + " A reserva foi mantida.");
    }
  });

  /* ---------- importar reservas do localStorage para o banco ---------- */
  $("#import-open").addEventListener("click", async () => {
    if (!DB || syncing) return;
    let local = [];
    try { const a = JSON.parse(localStorage.getItem(KEY) || "[]"); if (Array.isArray(a)) local = a; } catch (e) {}
    // ignora os exemplos de demonstração (ids "seed…") do modo local
    local = local.filter((b) => b && b.date && !String(b.id || "").startsWith("seed")).map(migrate);
    if (!local.length) { showToast("Não há reservas salvas neste navegador para importar."); return; }
    if (!confirm(`Enviar ${local.length} reserva(s) deste navegador para o banco?\n\nReservas iguais (mesma data e cliente) ou em datas já ocupadas serão ignoradas. Nada é apagado deste navegador.`)) return;
    let ok = 0, dup = 0, conflict = 0, failed = 0;
    try {
      await loadFromDb(); // lista atual do banco, para detectar duplicadas
      for (const b of local) {
        const key = (x) => x.date + "|" + String(x.client).trim().toLowerCase();
        if (bookings.some((x) => key(x) === key(b))) { dup++; continue; }
        try {
          const saved = fromRow(await track(() => DB.insert(toRow(b))));
          bookings = [...bookings, saved]; ok++;
        } catch (err) {
          if (err.code === "23505") conflict++; else if (err.code === "auth") return; else failed++;
        }
      }
    } catch (err) { showToast("Importação interrompida: " + esc(err.friendly || "erro desconhecido")); return; }
    render();
    showToast(`Importação: ${ok} enviada(s), ${dup} já existia(m), ${conflict} em data ocupada, ${failed} com erro.`);
  });
})();
