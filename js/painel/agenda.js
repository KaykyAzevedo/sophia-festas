/* =========================================================
   Painel — módulo AGENDA (migrado de js/agenda.js).
   Casa única, locada por diária: uma reserva ativa por DATA (o banco recusa a segunda).
   - dona/gerente: calendário + lista + criar/editar/cancelar/excluir (db.list/insert/update/remove)
   - operacional: só leitura pela função agenda_equipe() (primeiro nome, tipo, horário, convidados; sem valores nem telefone)
   Só reservas CONFIRMADAS aparecem como indisponíveis no site público.
   Parâmetros do hash: ?data=AAAA-MM-DD  ?id=<reserva>  ?novo=1&cliente=..&tel=..&client=<id do cliente>
   ========================================================= */
(function () {
  const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
  const DOW = ["DOM", "SEG", "TER", "QUA", "QUI", "SEX", "SÁB"];
  const ST_LABEL = { confirmada: "Confirmada", pre: "Pré-reserva", cancelada: "Cancelada" };
  const ST_CLASS = { confirmada: "ok", pre: "pre", cancelada: "cancel" };
  const CT_LABEL = { nao_enviado: "Contrato não enviado", enviado: "Contrato enviado", assinado: "Contrato assinado" };
  const CT_CLASS = { nao_enviado: "", enviado: "warn", assinado: "good" };
  const S = window.SOPHIA || {};
  const OPTIONALS = S.OPTIONALS || [];
  const EVENT_TYPES = (S.EVENT_TYPES || ["Outro"]).map((t) => (typeof t === "string" ? t : t.label || t.id));
  const obj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});

  /* ---------- preço (SOPHIA.quote) ---------- */
  function dayInfo(date) {
    try { if (S.dayRate && date) { const r = S.dayRate(date); if (r) return { rate: r.rate, holiday: !!(S.isHoliday && S.isHoliday(date)) }; } } catch (e) {}
    return { rate: 0, holiday: false };
  }
  function breakdown(date, extraHours, optIds, optManual) {
    let q = { rate: 0, extra: 0, cleaning: 0 };
    try { if (S.quote && date) q = S.quote({ date, extraHours: extraHours || 0, optionals: [] }) || q; } catch (e) {}
    const opts = OPTIONALS.filter((o) => optIds.includes(o.id)).map((o) => ({ id: o.id, label: o.label, tbd: o.price == null, price: o.price == null ? Number(optManual[o.id]) || 0 : o.price }));
    const optTotal = opts.reduce((s, o) => s + o.price, 0);
    return { rate: q.rate || 0, extra: q.extra || 0, cleaning: q.cleaning || 0, opts, optTotal, subtotal: (q.rate || 0) + (q.extra || 0) + (q.cleaning || 0) + optTotal };
  }

  /* ---------- linha do banco <-> reserva ---------- */
  function fromRow(r) {
    const d = obj(r.detalhes);
    return {
      id: r.id, data: r.data, status: r.status, cliente: r.cliente || "", telefone: r.telefone || "", tipo: r.tipo_evento || "Outro",
      start: d.start || "10:00", end: d.end || "18:00", guests: Number(d.guests) || 0, extraHours: Number(r.horas_extras) || 0,
      opts: Array.isArray(r.opcionais) ? r.opcionais : [], optManual: obj(d.optManual), manual: d.manual !== undefined ? !!d.manual : true,
      total: Number(r.total) || 0, obs: r.obs || "", obsOp: d.obs_operacional || "", contrato: r.contrato_status || "nao_enviado",
      realizada: r.realizada_em || null, clientId: r.client_id || null, _det: d, _pag: obj(r.pagamento),
    };
  }
  function fromEquipe(r) {
    return { id: r.id, data: r.data, status: r.status, cliente: r.cliente || "", tipo: r.tipo_evento || "", start: r.inicio || "", end: r.fim || "", guests: r.convidados, obsOp: r.obs_operacional || "" };
  }
  function toRow(b) {
    const row = {
      data: b.data, status: b.status, cliente: b.cliente, telefone: b.telefone || null, tipo_evento: b.tipo || null,
      horas_extras: Math.max(0, Math.floor(Number(b.extraHours) || 0)), total: Number(b.total) || 0, opcionais: b.opts || [], obs: b.obs || null,
      detalhes: Object.assign({}, b._det || {}, { start: b.start, end: b.end, guests: b.guests, manual: !!b.manual, optManual: b.optManual || {}, obs_operacional: b.obsOp || "" }),
      pagamento: b._pag || {},
    };
    if (b.clientId && !b.id) row.client_id = b.clientId;
    return row;
  }

  PAINEL.registrar({
    id: "agenda", titulo: "Agenda", icone: "agenda", ordem: 20, papeis: ["dona", "gerente", "operacional"],
    render(el, ctx) {
      const esc = ctx.esc, brl = ctx.brl;
      const hoje = ctx.hoje();
      const edita = ctx.gestao;
      let view = new Date(); view.setDate(1);
      let sel = null, aba = "cal", busca = "", filtro = "", itens = [], carregado = false;
      const parseD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
      const ativos = (dia) => itens.filter((b) => b.data === dia && b.status !== "cancelada");
      const hora = (b) => (b.start ? esc(b.start) + (b.end ? "–" + esc(b.end) : "") : "");

      /* ----- dados ----- */
      function grade() { const ini = new Date(view.getFullYear(), view.getMonth(), 1 - view.getDay()); return { ini, fim: new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 41) }; }
      async function carregar() {
        if (edita) { itens = (await ctx.db.list()).map(fromRow); }
        else { const g = grade(); itens = (await ctx.db.agendaEquipe(ctx.iso(g.ini), ctx.iso(g.fim))).map(fromEquipe); }
        carregado = true;
      }
      async function recarregar() { const r = await ctx.tentar(carregar); if (r.ok) desenhar(); }

      /* ----- desenho ----- */
      function stats() {
        const mes = itens.filter((b) => { const d = parseD(b.data); return d.getFullYear() === view.getFullYear() && d.getMonth() === view.getMonth() && b.status !== "cancelada"; });
        const card = (t, v, s) => `<div class="p-stat"><small>${t}</small><b>${v}</b><span>${s}</span></div>`;
        let h = card("Eventos no mês", mes.length, MESES[view.getMonth()] + " " + view.getFullYear());
        h += card("Confirmadas", mes.filter((b) => b.status === "confirmada").length, "aparecem no site");
        h += card("Pré-reservas", mes.filter((b) => b.status === "pre").length, "ainda não bloqueiam o site");
        if (edita) h += card("Previsto no mês", brl(mes.reduce((s, b) => s + b.total, 0)), "sem canceladas");
        else h += card("Convidados no mês", mes.reduce((s, b) => s + (Number(b.guests) || 0), 0), "soma das festas");
        return `<div class="p-stats">${h}</div>`;
      }
      function calendario() {
        const g = grade();
        let h = `<div class="ag-cal" role="grid" aria-label="Calendário de ${MESES[view.getMonth()]}">` + DOW.map((d) => `<div class="ag-dow" role="columnheader">${d}</div>`).join("");
        for (let i = 0; i < 42; i++) {
          const d = new Date(g.ini.getFullYear(), g.ini.getMonth(), g.ini.getDate() + i), key = ctx.iso(d);
          const evs = itens.filter((b) => b.data === key).sort((a, b) => (a.start || "").localeCompare(b.start || ""));
          const n = evs.filter((b) => b.status !== "cancelada").length, info = dayInfo(key);
          const cls = ["ag-day"]; if (info.holiday) cls.push("holiday"); if (n) cls.push("busy"); if (n > 1) cls.push("dup");
          if (d.getMonth() !== view.getMonth()) cls.push("other"); if (key === hoje) cls.push("today"); if (key === sel) cls.push("sel");
          const label = `${d.getDate()} de ${MESES[d.getMonth()]}${n ? `, ${n} reserva${n > 1 ? "s" : ""}` : ", livre"}${info.holiday ? ", feriado" : ""}`;
          h += `<button type="button" class="${cls.join(" ")}" data-dia="${key}" aria-label="${esc(label)}"><span class="ag-num">${d.getDate()}${info.holiday ? "<i>★</i>" : ""}</span>` +
            evs.slice(0, 2).map((b) => `<span class="ag-chip ${ST_CLASS[b.status]}">${esc(b.cliente.split(" ")[0])}</span>`).join("") +
            (evs.length ? `<span class="ag-dots">${evs.slice(0, 3).map((b) => `<i class="${ST_CLASS[b.status]}"></i>`).join("")}</span>` : "") + `</button>`;
        }
        return h + `</div><p class="p-hint">${edita ? "Só reservas <b>confirmadas</b> aparecem como indisponíveis no site. " : ""}★ feriado ou data comemorativa.</p>`;
      }
      function cartao(b) {
        const d = parseD(b.data);
        const meta = [esc(b.tipo), hora(b), edita ? brl(b.total) : b.guests ? b.guests + " convidados" : ""].filter(Boolean).join(" · ");
        const crit = edita && b.status !== "cancelada" && b.contrato !== "nao_enviado" ? `<small>${esc(CT_LABEL[b.contrato] || "")}</small>` : "";
        return `<button type="button" class="p-item" data-res="${esc(b.id)}"><div class="p-datebox"><b>${String(d.getDate()).padStart(2, "0")}</b><small>${MESES[d.getMonth()].slice(0, 3)}</small></div>` +
          `<div class="p-grow"><b>${esc(b.cliente)}</b><small>${meta}</small>${crit}${b.obsOp ? `<small>📝 ${esc(b.obsOp)}</small>` : ""}</div>` +
          `<span class="p-badge ${ST_CLASS[b.status]}">${esc(ST_LABEL[b.status] || b.status)}</span></button>`;
      }
      function lateral() {
        let t, h;
        if (sel) {
          const d = parseD(sel), info = dayInfo(sel), dia = itens.filter((b) => b.data === sel).sort((a, b) => (a.start || "").localeCompare(b.start || ""));
          const n = ativos(sel).length;
          t = d.toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
          h = `<p class="p-hint" style="margin:0 0 .6rem">${info.holiday ? "★ Feriado / data comemorativa · " : ""}${edita && info.rate ? "a partir de " + brl(info.rate) : ""}</p>`;
          if (n > 1) h += `<div class="p-warn" role="alert">⚠ Conflito de data: ${n} reservas ativas neste dia. Cancele ou mude a data de uma delas.</div>`;
          h += dia.length ? `<div class="p-list">${dia.map(cartao).join("")}</div>` : ctx.vazio("Data livre.");
          if (edita && !n) h += `<div style="margin-top:.8rem"><button type="button" class="p-btn primary sm" data-novo-dia>+ Reservar este dia</button></div>`;
        } else {
          t = "Próximos eventos";
          const prox = itens.filter((b) => b.data >= hoje && b.status !== "cancelada").sort((a, b) => (a.data + (a.start || "")).localeCompare(b.data + (b.start || ""))).slice(0, 8);
          h = prox.length ? `<div class="p-list">${prox.map(cartao).join("")}</div>` : ctx.vazio("Nenhum evento agendado ainda.");
        }
        return `<div class="p-card"><div class="p-card-head"><h4>${esc(t)}</h4>${sel ? '<button type="button" class="p-btn sm" data-limpa>Ver próximos</button>' : ""}</div>${h}</div>`;
      }
      function lista() {
        const q = busca.trim().toLowerCase();
        const rows = itens.filter((b) => (!q || b.cliente.toLowerCase().includes(q)) && (!filtro || b.status === filtro)).sort((a, b) => (b.data + (b.start || "")).localeCompare(a.data + (a.start || "")));
        const chip = (v, t) => `<button type="button" data-f="${v}" class="${filtro === v ? "on" : ""}">${t}</button>`;
        return `<div class="p-card"><input class="p-search" id="ag-busca" type="search" placeholder="Buscar por cliente" aria-label="Buscar por cliente" value="${esc(busca)}">` +
          `<div class="p-chips" style="margin-top:.7rem">${chip("", "Todas")}${chip("confirmada", "Confirmadas")}${chip("pre", "Pré-reservas")}${chip("cancelada", "Canceladas")}</div>` +
          (rows.length ? `<div class="p-list">${rows.map(cartao).join("")}</div>` : ctx.vazio("Nenhuma reserva encontrada.")) + `</div>`;
      }
      function desenhar() {
        const foco = document.activeElement && document.activeElement.id;
        const novoBtn = edita ? `<button type="button" class="p-btn primary" data-novo>+ Nova reserva</button>` : "";
        let h = `<div class="p-view-head"><div><h3>Agenda</h3><p>${edita ? "Reservas da casa" : "Festas da casa (resumo da equipe)"}</p></div><div class="p-actions">${novoBtn}</div></div>`;
        if (!carregado) { el.innerHTML = h + ctx.skeleton(4); return; }
        h += stats();
        if (edita) h += `<div class="p-tabs" role="tablist"><button type="button" role="tab" data-aba="cal" class="${aba === "cal" ? "on" : ""}" aria-selected="${aba === "cal"}">Calendário</button><button type="button" role="tab" data-aba="lista" class="${aba === "lista" ? "on" : ""}" aria-selected="${aba === "lista"}">Todas as reservas</button></div>`;
        if (aba === "lista" && edita) h += lista();
        else h += `<div class="ag-board"><div class="p-card"><div class="p-card-head"><h4>Calendário</h4><div class="ag-nav"><button type="button" class="p-btn sm" data-mes="-1" aria-label="Mês anterior">‹</button><span>${MESES[view.getMonth()]} ${view.getFullYear()}</span><button type="button" class="p-btn sm" data-mes="1" aria-label="Próximo mês">›</button></div></div>${calendario()}</div>${lateral()}</div>`;
        el.innerHTML = h;
        if (foco === "ag-busca") { const i = el.querySelector("#ag-busca"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
      }

      /* ----- eventos (delegação) ----- */
      el.addEventListener("click", async (e) => {
        const t = e.target.closest("button"); if (!t || !el.contains(t)) return;
        if (t.dataset.dia) {
          sel = t.dataset.dia;
          if (e.detail >= 2 && edita && !ativos(sel).length) { desenhar(); abrirForm(null, sel); return; }
          desenhar(); return;
        }
        if (t.dataset.res) { const b = itens.find((x) => x.id === t.dataset.res); if (b) edita ? abrirForm(b) : detalheEquipe(b); return; }
        if (t.dataset.mes) { view.setMonth(view.getMonth() + Number(t.dataset.mes)); sel = null; if (!edita) { carregado = false; desenhar(); await recarregar(); } else desenhar(); return; }
        if (t.dataset.aba) { aba = t.dataset.aba; desenhar(); return; }
        if (t.dataset.f !== undefined) { filtro = t.dataset.f; desenhar(); return; }
        if (t.hasAttribute("data-limpa")) { sel = null; desenhar(); return; }
        if (t.hasAttribute("data-novo")) { abrirForm(null, sel); return; }
        if (t.hasAttribute("data-novo-dia")) { abrirForm(null, sel); return; }
      });
      el.addEventListener("input", (e) => { if (e.target.id === "ag-busca") { busca = e.target.value; desenhar(); } });

      /* ----- operacional: detalhe só de leitura ----- */
      function detalheEquipe(b) {
        const kv = (k, v) => (v ? `<dt>${k}</dt><dd>${esc(v)}</dd>` : "");
        ctx.modal({ titulo: b.cliente, subtitulo: ctx.dataBR(b.data), pequeno: true, corpo: `<dl class="p-kv">${kv("Tipo", b.tipo)}${kv("Horário", [b.start, b.end].filter(Boolean).join(" às "))}${kv("Convidados", b.guests)}${kv("Combinados", b.obsOp)}</dl>`, acoes: [{ texto: "Fechar", tipo: "primary" }] });
      }

      /* ----- formulário de reserva (dona/gerente) ----- */
      function formHTML(b) {
        const opt = (v, cur) => `<option${v === cur ? " selected" : ""}>${esc(v)}</option>`;
        const tipos = EVENT_TYPES.includes(b.tipo) ? EVENT_TYPES : EVENT_TYPES.concat([b.tipo]);
        return `<form class="p-form" id="ag-form" novalidate>
          <div class="p-row2"><div class="field"><label for="ag-cliente">Cliente</label><input id="ag-cliente" required maxlength="120" value="${esc(b.cliente)}" placeholder="Nome completo"></div>
          <div class="field"><label for="ag-tel">Telefone</label><input id="ag-tel" type="tel" inputmode="tel" maxlength="20" value="${esc(b.telefone)}" placeholder="(00) 00000-0000"></div></div>
          <div class="p-row2"><div class="field"><label for="ag-tipo">Tipo de evento</label><select id="ag-tipo">${tipos.map((t) => opt(t, b.tipo)).join("")}</select></div>
          <div class="field"><label for="ag-data">Data da diária</label><input id="ag-data" type="date" required value="${esc(b.data)}"></div></div>
          <div class="p-row3"><div class="field"><label for="ag-ini">Início</label><input id="ag-ini" type="time" required value="${esc(b.start)}"></div>
          <div class="field"><label for="ag-fim">Término</label><input id="ag-fim" type="time" required value="${esc(b.end)}"></div>
          <div class="field"><label for="ag-conv">Convidados</label><input id="ag-conv" type="number" min="1" max="2000" required value="${esc(b.guests || 50)}"></div></div>
          <div class="p-warn info" id="ag-dur" hidden></div>
          <div class="p-row2"><div class="field"><label for="ag-extra">Horas adicionais</label><input id="ag-extra" type="number" min="0" max="8" step="1" value="${esc(b.extraHours)}"></div>
          <div class="field"><label for="ag-status">Status</label><select id="ag-status">${["pre", "confirmada", "cancelada"].map((s) => `<option value="${s}"${s === b.status ? " selected" : ""}>${ST_LABEL[s]}</option>`).join("")}</select>
          <small class="p-muted" style="font-size:.7rem">Só “Confirmada” aparece como indisponível no site.</small></div></div>
          <div class="field"><label>Opcionais</label><div class="ag-opts">${OPTIONALS.map((o) => `<div class="ag-opt"><label><input type="checkbox" value="${esc(o.id)}"${b.opts.includes(o.id) ? " checked" : ""}> ${esc(o.label)} <em>${o.price == null ? "a combinar" : brl(o.price)}</em></label>${o.price == null ? `<input type="number" class="ag-optval" data-opt="${esc(o.id)}" min="0" step="any" placeholder="R$" aria-label="Valor de ${esc(o.label)}" value="${b.optManual[o.id] != null ? esc(b.optManual[o.id]) : ""}">` : ""}</div>`).join("") || '<small class="p-muted">Nenhum opcional cadastrado.</small>'}</div></div>
          <div class="p-card" id="ag-quote" aria-live="polite"></div>
          <div class="p-row2"><div class="field"><label for="ag-total">Total (R$)</label><input id="ag-total" type="number" min="0" step="any" required value="${esc(b.total)}"></div>
          <div class="field" style="align-content:end"><button type="button" class="p-btn sm" id="ag-recalc" hidden>Recalcular valor</button></div></div>
          <div class="field"><label for="ag-obs">Observações (internas)</label><textarea id="ag-obs" maxlength="2000" placeholder="Tema, decoração, combinados...">${esc(b.obs)}</textarea></div>
          <div class="field"><label for="ag-obsop">Avisos para a equipe operacional</label><textarea id="ag-obsop" maxlength="500" style="min-height:64px" placeholder="Aparece para quem faz a limpeza e a vistoria (sem valores).">${esc(b.obsOp)}</textarea></div>
          <div class="p-warn" id="ag-warn" role="alert" hidden></div>
        </form>`;
      }

      function abrirForm(existente, dataPre, pre) {
        const params = pre || {};
        const b = existente ? Object.assign({}, existente) : {
          id: "", data: dataPre || params.data || hoje, status: "pre", cliente: params.cliente || "", telefone: params.tel || "", tipo: EVENT_TYPES[0], start: "10:00", end: "18:00", guests: 50, extraHours: 0,
          opts: [], optManual: {}, manual: false, total: 0, obs: "", obsOp: "", contrato: "nao_enviado", realizada: null, clientId: params.client || null, _det: {}, _pag: {},
        };
        let manual = !!b.manual;
        const acoes = [];
        if (existente && ctx.dona) acoes.push({ texto: "Excluir", tipo: "danger", onclick: () => excluir(existente) });
        acoes.push({ texto: "Fechar", tipo: "ghost" });
        if (existente && existente.status === "confirmada" && existente.data <= hoje && !existente.realizada) acoes.push({ texto: "Festa realizada", tipo: "ghost", onclick: () => realizada(existente) });
        if (existente && existente.status !== "cancelada") acoes.push({ texto: "Cancelar reserva", tipo: "danger", onclick: (m) => cancelar(m, existente) });
        acoes.push({ texto: "Salvar reserva", tipo: "primary", onclick: (m) => salvar(m, existente) });
        const sub = existente ? `${existente.tipo} · ${ctx.dataBR(existente.data)}` : "Bloqueia a data (casa única: uma reserva ativa por dia).";
        const m = ctx.modal({ titulo: existente ? "Editar reserva" : "Nova reserva", subtitulo: sub, corpo: formHTML(b), acoes, foco: "#ag-cliente" });
        const q = (s) => m.corpoEl.querySelector(s);
        const optsSel = () => [...m.corpoEl.querySelectorAll(".ag-opts input[type=checkbox]:checked")].map((c) => c.value);
        const optsMan = () => { const o = {}; m.corpoEl.querySelectorAll(".ag-optval").forEach((i) => { if (i.value !== "" && !i.disabled) o[i.dataset.opt] = Number(i.value) || 0; }); return o; };
        const ler = () => ({
          cliente: q("#ag-cliente").value.trim(), telefone: q("#ag-tel").value.trim(), tipo: q("#ag-tipo").value, data: q("#ag-data").value, start: q("#ag-ini").value, end: q("#ag-fim").value,
          guests: Number(q("#ag-conv").value) || 0, extraHours: Math.max(0, Math.floor(Number(q("#ag-extra").value) || 0)), status: q("#ag-status").value, opts: optsSel(), optManual: optsMan(),
          total: Number(q("#ag-total").value) || 0, obs: q("#ag-obs").value.trim(), obsOp: q("#ag-obsop").value.trim(),
        });
        function recalc() {
          m.corpoEl.querySelectorAll(".ag-opt").forEach((o) => { const v = o.querySelector(".ag-optval"); if (v) v.disabled = !o.querySelector("input[type=checkbox]").checked; });
          const f = ler(), bd = breakdown(f.data, f.extraHours, f.opts, f.optManual), info = dayInfo(f.data);
          if (!manual) q("#ag-total").value = bd.subtotal;
          q("#ag-recalc").hidden = !manual;
          const row = (l, v, c) => `<div class="ag-q ${c || ""}"><span>${l}</span><b>${v}</b></div>`;
          q("#ag-quote").innerHTML = !f.data ? "<small class='p-muted'>Escolha a data para calcular a diária.</small>" :
            row(`Diária (a partir de)${info.holiday ? " · feriado" : ""}`, brl(bd.rate)) + row("Horas adicionais" + (f.extraHours ? ` (${f.extraHours}h)` : ""), brl(bd.extra)) + row("Taxa de limpeza", brl(bd.cleaning)) +
            bd.opts.map((o) => row(esc(o.label) + (o.tbd ? " (a combinar)" : ""), brl(o.price))).join("") + row("Total automático", brl(bd.subtotal), "tot") + (manual ? row("Total ajustado manualmente", brl(f.total), "man") : "");
          // duração x horas incluídas
          const mm = (t) => { const [h, mi] = t.split(":").map(Number); return h * 60 + mi; };
          let msg = "";
          if (f.start && f.end) { let d = mm(f.end) - mm(f.start); if (d <= 0) d += 1440; const inc = S.HOURS_INCLUDED || 8, hrs = d / 60, need = Math.ceil(hrs - inc); if (need > 0 && f.extraHours < need) msg = `⏱ Duração de ${Number.isInteger(hrs) ? hrs : hrs.toFixed(1)}h (a diária inclui ${inc}h). Sugestão: ${need} hora${need > 1 ? "s" : ""} adicional${need > 1 ? "is" : ""}.`; }
          const dur = q("#ag-dur"); dur.textContent = msg; dur.hidden = !msg;
          // conflito de data
          const outras = f.status === "cancelada" ? [] : itens.filter((x) => x.id !== b.id && x.data === f.data && x.status !== "cancelada");
          const w = q("#ag-warn"); w.hidden = !outras.length;
          w.innerHTML = outras.length ? "⚠ Conflito de data: a casa já está reservada neste dia por " + outras.map((x) => `<b>${esc(x.cliente)}</b> (${esc(ST_LABEL[x.status])})`).join(", ") + "." : "";
        }
        m.corpoEl.addEventListener("input", (e) => { if (e.target.id === "ag-total") { manual = true; } recalc(); });
        m.corpoEl.addEventListener("change", recalc);
        q("#ag-recalc").addEventListener("click", () => { manual = false; recalc(); });
        recalc();
        if (existente) q("#ag-total").value = existente.total; // mantém o total gravado
        m.__ler = ler; m.__manual = () => manual; m.__client = params.client || null;
        return m;
      }

      async function salvar(m, existente) {
        const form = m.corpoEl.querySelector("#ag-form");
        if (!form.reportValidity()) return false;
        const f = m.__ler();
        if (!f.cliente) { m.corpoEl.querySelector("#ag-cliente").focus(); return false; }
        const outras = f.status === "cancelada" ? [] : itens.filter((x) => (!existente || x.id !== existente.id) && x.data === f.data && x.status !== "cancelada");
        if (outras.length) { ctx.toast("Já existe uma reserva ativa nesta data. Cancele ou mude a data de uma delas."); return false; }
        const base = existente ? Object.assign({}, existente) : { id: "", _det: {}, _pag: {}, clientId: m.__client || null };
        const nova = Object.assign(base, f, { manual: m.__manual() });
        const r = await ctx.tentar(() => (existente ? ctx.db.update(existente.id, toRow(nova)) : ctx.db.insert(toRow(nova))), existente ? "Reserva atualizada ✦" : "Reserva criada ✦");
        if (!r.ok) return false;
        view = new Date(parseD(f.data).getFullYear(), parseD(f.data).getMonth(), 1); sel = f.data; aba = "cal";
        await recarregar();
      }
      async function cancelar(m, b) {
        if (!(await ctx.confirmar(`Cancelar a reserva de ${b.cliente}? A data volta a ficar livre no site.`, { ok: "Cancelar reserva", perigo: true, cancelar: "Voltar" }))) return false;
        const nova = Object.assign({}, b, { status: "cancelada" });
        const r = await ctx.tentar(() => ctx.db.update(b.id, toRow(nova)), "Reserva cancelada.");
        if (!r.ok) return false;
        await recarregar();
      }
      async function excluir(b) {
        if (!(await ctx.confirmar(`Excluir a reserva de ${b.cliente}? Isso não pode ser desfeito. (Com pagamentos ou contrato assinado, cancele em vez de excluir.)`, { ok: "Excluir", perigo: true }))) return false;
        const r = await ctx.tentar(() => ctx.db.remove(b.id), "Reserva excluída.");
        if (!r.ok) return false;
        await recarregar();
      }
      async function realizada(b) {
        const r = await ctx.tentar(() => ctx.db.leads.festaRealizada(b.id), "Festa marcada como realizada ✦");
        if (!r.ok) return false;
        await recarregar();
      }

      /* ----- início ----- */
      desenhar();
      const p = ctx.params || {};
      return (async () => {
        await recarregar();
        if (!carregado) { el.innerHTML = `<div class="p-warn" role="alert">Não foi possível carregar a agenda. <button type="button" class="p-link inline" data-tentar>Tentar de novo</button></div>`; el.querySelector("[data-tentar]").addEventListener("click", () => ctx.renderizar()); return; }
        if (p.data) { sel = p.data; const d = parseD(p.data); view = new Date(d.getFullYear(), d.getMonth(), 1); if (!edita) { await recarregar(); } desenhar(); }
        if (edita && p.id) { const b = itens.find((x) => x.id === p.id); if (b) { sel = b.data; view = new Date(parseD(b.data).getFullYear(), parseD(b.data).getMonth(), 1); desenhar(); abrirForm(b); } }
        else if (edita && p.novo) abrirForm(null, p.data, p);
      })();
    },
  });
})();
