/* =========================================================
   Calendário público de disponibilidade (#agenda-publica).
   Dados: RPC pública booked_dates do Supabase (js/supabase-config.js; só reservas CONFIRMADAS futuras),
   com cache de sessão e timeout curto; fallback: window.SOPHIA_BOOKED (js/disponibilidade.js).
   Também expõe window.SophiaAvail para o formulário de orçamento checar a mesma fonte.
   Feriados: SOPHIA.isHoliday (★, sem preço).
   Teclado: setas movem entre os dias, PageUp/PageDown trocam o mês, Home/End = início/fim da semana.
   JS puro; prefers-reduced-motion = sem animação.
   ========================================================= */
(function () {
  const root = document.getElementById("pub-cal");
  if (!root) return;
  const S = window.SOPHIA || {};
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const pad = (n) => String(n).padStart(2, "0");
  const key = (y, m, d) => y + "-" + pad(m + 1) + "-" + pad(d);
  const cfg = window.SOPHIA_SUPABASE || {};
  const hasBackend = !!(cfg.url && cfg.anonKey);
  const booked = new Set(window.SOPHIA_BOOKED || []);
  const state = { ready: !hasBackend, failed: false, backend: hasBackend };
  const CACHE_KEY = "sophia.booked.v1", CACHE_MS = 5 * 60 * 1000, TIMEOUT_MS = 5000;
  const readCache = () => { try { const c = JSON.parse(sessionStorage.getItem(CACHE_KEY) || "null"); return c && Date.now() - c.t < CACHE_MS && Array.isArray(c.d) ? c.d : null; } catch (_) { return null; } };
  const writeCache = (d) => { try { sessionStorage.setItem(CACHE_KEY, JSON.stringify({ t: Date.now(), d })); } catch (_) {} };
  async function fetchBooked() {
    const cached = readCache(); if (cached) return cached;
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(cfg.url.replace(/\/+$/, "") + "/rest/v1/rpc/booked_dates", {
        method: "POST", signal: ctl.signal,
        headers: { apikey: cfg.anonKey, Authorization: "Bearer " + cfg.anonKey, "Content-Type": "application/json" }, body: "{}",
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error("resposta inesperada");
      const d = j.map((x) => (typeof x === "string" ? x : x && x.booked_date)).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x || ""));
      writeCache(d); return d;
    } finally { clearTimeout(to); }
  }
  // fonte única de "ocupado" para o calendário e o formulário
  window.SophiaAvail = { state, isBooked: (k) => booked.has(k), ready: Promise.resolve() };
  const now = new Date();
  const todayKey = key(now.getFullYear(), now.getMonth(), now.getDate());
  const maxKey = S.HOLIDAYS_MAX || "2027-12-31";
  const maxY = +maxKey.slice(0, 4), maxM = +maxKey.slice(5, 7) - 1;
  const minIdx = now.getFullYear() * 12 + now.getMonth(), maxIdx = maxY * 12 + maxM;
  const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const WD = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
  const WD_SHORT = ["D", "S", "T", "Q", "Q", "S", "S"];
  const long = (y, m, d) => WD[new Date(y, m, d).getDay()] + ", " + d + " de " + MONTHS[m] + " de " + y;
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);

  let idx = Math.min(minIdx, maxIdx); // mês exibido (ano*12+mês)
  let sel = null;       // data selecionada (AAAA-MM-DD)
  let focusKey = null;  // dia com tabindex=0

  root.innerHTML =
    '<div class="cal-card metal-frame">' +
      '<div class="cal-head">' +
        '<button type="button" class="cal-nav" data-dir="-1" aria-label="Mês anterior"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>' +
        '<h3 class="cal-title" id="cal-title" aria-live="polite"></h3>' +
        '<button type="button" class="cal-nav" data-dir="1" aria-label="Próximo mês"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>' +
      "</div>" +
      '<div class="cal-week" aria-hidden="true">' + WD_SHORT.map((w) => "<span>" + w + "</span>").join("") + "</div>" +
      '<div class="cal-grid" id="cal-grid" role="group" aria-labelledby="cal-title"></div>' +
      '<ul class="cal-legend" aria-label="Legenda">' +
        '<li><i class="lg lg-free"></i>Disponível</li><li><i class="lg lg-busy"></i>Indisponível</li>' +
        '<li><i class="lg lg-past"></i>Já passou</li><li><i class="lg lg-star">★</i>Data comemorativa</li>' +
      "</ul>" +
      '<p class="cal-demo" id="cal-note" role="status" hidden></p>' +
    "</div>" +
    '<aside class="cal-panel metal-frame" id="cal-panel" aria-live="polite" aria-label="Detalhes da data escolhida"></aside>';

  const grid = root.querySelector("#cal-grid"), title = root.querySelector("#cal-title");
  const panel = root.querySelector("#cal-panel");
  const prev = root.querySelector('[data-dir="-1"]'), next = root.querySelector('[data-dir="1"]');

  function status(k) {
    if (k < todayKey) return "past";
    if (!state.ready) return "wait";
    return booked.has(k) ? "busy" : "free";
  }
  const LABEL = { past: "data passada", busy: "indisponível", free: "disponível", wait: "carregando" };
  const note = root.querySelector("#cal-note");
  function setNote(t) { note.hidden = !t; note.textContent = t || ""; }

  function render(animate) {
    const y = Math.floor(idx / 12), m = idx % 12;
    title.textContent = cap(MONTHS[m]) + " de " + y;
    prev.disabled = idx <= minIdx; next.disabled = idx >= maxIdx;
    const first = new Date(y, m, 1).getDay(), days = new Date(y, m + 1, 0).getDate();
    // dia que recebe o foco por teclado: selecionado > hoje > dia 1
    const inMonth = (k) => k && k.slice(0, 7) === y + "-" + pad(m + 1);
    let f = inMonth(focusKey) ? focusKey : inMonth(sel) ? sel : inMonth(todayKey) ? todayKey : key(y, m, 1);
    focusKey = f;
    let h = "";
    for (let i = 0; i < first; i++) h += '<span class="cal-pad" aria-hidden="true"></span>';
    for (let d = 1; d <= days; d++) {
      const k = key(y, m, d), st = status(k), hol = S.isHoliday && S.isHoliday(k);
      h += '<button type="button" class="cal-day is-' + st + (hol ? " is-hol" : "") + (k === todayKey ? " is-today" : "") + (k === sel ? " is-sel" : "") +
        '" data-k="' + k + '"' + (st === "wait" ? " disabled" : "") + ' tabindex="' + (k === f ? 0 : -1) + '" aria-pressed="' + (k === sel) + '" aria-label="' +
        long(y, m, d) + ", " + LABEL[st] + (hol ? ", data comemorativa" : "") + '"><span>' + d + "</span>" + (hol ? '<em aria-hidden="true">★</em>' : "") + "</button>";
    }
    grid.innerHTML = h;
    if (animate && !reduce) { grid.classList.remove("swap"); void grid.offsetWidth; grid.classList.add("swap"); }
  }

  function showPanel() {
    if (!state.ready) { panel.innerHTML = '<p class="cp-empty">Carregando as datas disponíveis…</p>'; return; }
    if (!sel) {
      panel.innerHTML = '<p class="cp-empty">Toque em um dia do calendário para ver a disponibilidade.</p>';
      return;
    }
    const y = +sel.slice(0, 4), m = +sel.slice(5, 7) - 1, d = +sel.slice(8, 10);
    const st = status(sel), hol = S.isHoliday && S.isHoliday(sel);
    const head = '<p class="cp-date"><small>' + cap(WD[new Date(y, m, d).getDay()]) + "</small><b>" + d + " de " + MONTHS[m] + "</b><span>" + y + "</span></p>" +
      (hol ? '<p class="cp-hol"><span aria-hidden="true">★</span> Data comemorativa ou feriado</p>' : "");
    if (st === "free") {
      panel.innerHTML = head + '<p class="cp-status ok">Data disponível</p><button type="button" class="btn btn-primary cp-go">Simular orçamento para esta data</button>';
    } else if (st === "busy") {
      panel.innerHTML = head + '<p class="cp-status no">Data indisponível</p><p class="cp-note">Esta data já está reservada. Que tal escolher outro dia?</p><button type="button" class="btn btn-ghost cp-next">Ir para o próximo dia livre</button>';
    } else {
      panel.innerHTML = head + '<p class="cp-status past">Esta data já passou</p>';
    }
    if (!reduce) { panel.classList.remove("pop"); void panel.offsetWidth; panel.classList.add("pop"); }
  }

  function select(k) {
    sel = k; focusKey = k;
    grid.querySelectorAll(".cal-day").forEach((b) => { const on = b.dataset.k === k; b.classList.toggle("is-sel", on); b.setAttribute("aria-pressed", on); });
    showPanel();
  }

  function goNextFree() {
    if (!sel) return;
    const dt = new Date(+sel.slice(0, 4), +sel.slice(5, 7) - 1, +sel.slice(8, 10));
    for (let i = 0; i < 800; i++) {
      dt.setDate(dt.getDate() + 1);
      const k = key(dt.getFullYear(), dt.getMonth(), dt.getDate());
      if (k > maxKey) break;
      if (status(k) === "free") {
        idx = dt.getFullYear() * 12 + dt.getMonth(); sel = k; focusKey = k; render(true); showPanel();
        const b = grid.querySelector('[data-k="' + k + '"]'); if (b) b.focus();
        return;
      }
    }
    panel.insertAdjacentHTML("beforeend", '<p class="cp-note">Não há outra data livre até ' + MONTHS[maxM] + " de " + maxY + ". Fale com a gente pelo WhatsApp.</p>");
  }

  function go(delta, animate) {
    const n = idx + delta;
    if (n < minIdx || n > maxIdx) return false;
    idx = n; render(animate); return true;
  }

  root.addEventListener("click", (e) => {
    const nav = e.target.closest(".cal-nav");
    if (nav) { go(+nav.dataset.dir, true); return; }
    const day = e.target.closest(".cal-day");
    if (day) { select(day.dataset.k); day.focus(); return; }
    if (e.target.closest(".cp-next")) { goNextFree(); return; }
    if (e.target.closest(".cp-go")) {
      const input = document.getElementById("q-date");
      if (!input || !sel) return;
      input.value = sel;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      const target = document.getElementById("contato");
      if (target) target.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
      setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (_) {} }, reduce ? 0 : 700);
    }
  });

  // navegação por teclado entre os dias
  grid.addEventListener("keydown", (e) => {
    const b = e.target.closest(".cal-day"); if (!b) return;
    const k = b.dataset.k, y = +k.slice(0, 4), m = +k.slice(5, 7) - 1, d = +k.slice(8, 10);
    const dt = new Date(y, m, d);
    let step = 0;
    switch (e.key) {
      case "ArrowLeft": step = -1; break;
      case "ArrowRight": step = 1; break;
      case "ArrowUp": step = -7; break;
      case "ArrowDown": step = 7; break;
      case "Home": step = -dt.getDay(); break;
      case "End": step = 6 - dt.getDay(); break;
      case "PageUp": dt.setMonth(dt.getMonth() - 1); break;
      case "PageDown": dt.setMonth(dt.getMonth() + 1); break;
      default: return;
    }
    e.preventDefault();
    if (step) dt.setDate(dt.getDate() + step);
    const nk = key(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const nIdx = dt.getFullYear() * 12 + dt.getMonth();
    if (nIdx < minIdx || nIdx > maxIdx) return;
    focusKey = nk;
    if (nIdx !== idx) { idx = nIdx; render(true); } else {
      grid.querySelectorAll(".cal-day").forEach((x) => x.tabIndex = x.dataset.k === nk ? 0 : -1);
    }
    const t = grid.querySelector('[data-k="' + nk + '"]'); if (t) t.focus();
  });

  render(false);
  showPanel();

  // carrega as datas do back end (se configurado); falha = fallback + aviso discreto
  if (hasBackend) {
    root.setAttribute("aria-busy", "true");
    const done = window.SophiaAvail.ready = fetchBooked().then((d) => { d.forEach((k) => booked.add(k)); })
      .catch(() => { state.failed = true; setNote("Disponibilidade offline: não foi possível atualizar as datas agora. Confirme pelo WhatsApp."); })
      .then(() => { state.ready = true; root.removeAttribute("aria-busy"); render(false); showPanel(); });
    void done;
  }
})();
