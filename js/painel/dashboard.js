/* =========================================================
   Painel — módulo DASHBOARD (dona e gerente).
   Painel inicial (db.dashboard.resumo): próximas festas, pagamentos vencendo/atrasados, leads parados, chamados abertos.
   Indicadores (views v_*): faturamento e lucro por mês, ocupação, ticket médio, inadimplência, origem dos leads,
   funil, motivos de perda, datas mais procuradas. Exportação para planilha (CSV).
   Cada bloco carrega sozinho: se um falhar (ex.: tabela ainda sem dados), os outros continuam.
   ========================================================= */
(function () {
  const ST_CLASS = { confirmada: "ok", pre: "pre", cancelada: "cancel" };
  const ST_LABEL = { confirmada: "Confirmada", pre: "Pré-reserva", cancelada: "Cancelada" };
  const ORIGEM = { site: "Site", whatsapp: "WhatsApp", instagram: "Instagram", indicacao: "Indicação", outro: "Outro" };
  const FUNIL = { novo: "Novos", orcamento_enviado: "Orçamento enviado", pre_reserva: "Pré-reserva", confirmada: "Confirmada", realizada: "Realizada", perdida: "Perdida" };
  const PAG_TIPO = { sinal: "Sinal", saldo: "Saldo", parcela: "Parcela", hora_excedente: "Hora extra", taxa_limpeza: "Limpeza", dano: "Dano", outros: "Outros" };

  PAINEL.registrar({
    id: "dashboard", titulo: "Início", icone: "dashboard", ordem: 10, papeis: ["dona", "gerente"],
    render(el, ctx) {
      const esc = ctx.esc, brl = ctx.brl, db = ctx.db;
      const bloco = (id, titulo, extra) => `<div class="p-card" id="db-${id}"><div class="p-card-head"><h4>${esc(titulo)}</h4>${extra || ""}</div><div class="db-corpo">${ctx.skeleton(2)}</div></div>`;
      const corpo = (id, html) => { const c = el.querySelector(`#db-${id} .db-corpo`); if (c) c.innerHTML = html; };
      const falha = (id, e) => corpo(id, `<p class="p-muted" style="font-size:.85rem">Não foi possível carregar este bloco${e && e.friendly ? " (" + esc(e.friendly) + ")" : ""}.</p>`);
      const barras = (rows, rot, val, fmt, max) => {
        const m = max || Math.max(1, ...rows.map((r) => Number(val(r)) || 0));
        return `<div class="db-bars">${rows.map((r) => { const v = Number(val(r)) || 0; return `<div class="db-bar"><span>${rot(r)}</span><div class="p-bar" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, (100 * v) / m))}%"></i></div><b class="p-money">${fmt(v)}</b></div>`; }).join("")}</div>`;
      };
      const csvBtn = (n) => `<button type="button" class="p-btn sm" data-csv="${n}">CSV</button>`;

      el.innerHTML = `<div class="p-view-head"><div><h3>Início</h3><p>${esc(new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }))}</p></div>` +
        `<div class="p-actions"><button type="button" class="p-btn sm" data-ir="leads">Ver leads</button><button type="button" class="p-btn primary sm" data-ir="agenda">Abrir agenda</button></div></div>` +
        `<div id="db-alertas"></div><div class="p-stats" id="db-stats">${[1, 2, 3, 4].map(() => '<div class="p-stat"><small>&nbsp;</small><b>…</b><span>&nbsp;</span></div>').join("")}</div>` +
        `<div class="p-grid c2">${bloco("festas", "Próximas festas")}${bloco("venc", "Pagamentos a vencer")}${bloco("leadsp", "Leads parados")}${bloco("manut", "Manutenção")}</div>` +
        `<h4 class="db-sec">Indicadores</h4>` +
        `<div class="p-grid c2">${bloco("fat", "Faturamento por mês", csvBtn("faturamento"))}${bloco("ocup", "Ocupação", csvBtn("ocupacao"))}${bloco("tick", "Ticket médio", csvBtn("ticket"))}${bloco("inad", "Inadimplência")}${bloco("orig", "Origem dos leads", csvBtn("origem-leads"))}${bloco("funil", "Funil de leads")}${bloco("perda", "Motivos de perda")}${bloco("datas", "Datas mais procuradas", csvBtn("datas-procuradas"))}</div>`;

      const dados = {};
      el.addEventListener("click", (e) => {
        const b = e.target.closest("button, [data-nav]"); if (!b || !el.contains(b)) return;
        if (b.dataset.ir) ctx.navegar(b.dataset.ir);
        else if (b.dataset.csv) { const rows = dados[b.dataset.csv]; if (rows && rows.length) db.baixarCSV(b.dataset.csv, rows); else ctx.toast("Sem dados para exportar."); }
        else if (b.dataset.festa) ctx.navegar("agenda", { id: b.dataset.festa });
        else if (b.dataset.lead) ctx.navegar("leads", { id: b.dataset.lead });
      });

      /* ----- resumo ----- */
      (async () => {
        let r;
        try { r = await db.dashboard.resumo(); } catch (e) {
          el.querySelector("#db-stats").innerHTML = ""; ["festas", "venc", "leadsp", "manut"].forEach((i) => falha(i, e));
          if (e && e.code === "auth") ctx.erro(e); return;
        }
        r = r || {};
        const fin = r.financeiro || {}, atr = r.pagamentos_atrasados || { qtde: 0, valor: 0 }, ch = r.chamados_abertos || { total: 0, urgentes: 0 };
        const card = (t, v, s, alerta) => `<div class="p-stat${alerta ? " alert" : ""}"><small>${t}</small><b>${v}</b><span>${s}</span></div>`;
        el.querySelector("#db-stats").innerHTML = card("Leads novos", Number(r.leads_novos) || 0, "esperando resposta") + card("A receber", brl(fin.a_receber), "vence em 7 dias: " + brl(fin.vence_7_dias)) +
          card("Em atraso", brl(atr.valor || fin.atrasado), (atr.qtde || 0) + " cobrança(s)", (atr.valor || fin.atrasado) > 0) + card("Recebido no mês", brl(fin.recebido_mes), "despesas: " + brl(fin.despesas_mes));
        if (Number(r.alertas_cancelamento) > 0) el.querySelector("#db-alertas").innerHTML = `<div class="p-warn" role="alert" style="margin-bottom:1rem">⚠ ${Number(r.alertas_cancelamento)} reserva(s) com cobrança vencida. O sistema não cancela sozinho: a decisão é sua (o sinal não é devolvido).</div>`;

        const festas = r.proximas_festas || [];
        corpo("festas", festas.length ? `<div class="p-list">${festas.map((f) => `<button type="button" class="p-item" data-festa="${esc(f.id)}"><div class="p-datebox"><b>${esc(String(Number(String(f.data).slice(8))).padStart(2, "0"))}</b><small>${esc(ctx.mesAno(f.data).slice(0, 3))}</small></div><div class="p-grow"><b>${esc(f.cliente)}</b><small>${esc(f.tipo_evento || "")} · ${brl(f.total)}${Number(f.em_aberto) ? " · em aberto " + brl(f.em_aberto) : ""}</small></div><span class="p-badge ${ST_CLASS[f.status] || ""}">${esc(ST_LABEL[f.status] || f.status)}</span></button>`).join("")}</div>` : ctx.vazio("Nenhuma festa marcada."));
        const venc = r.pagamentos_vencendo || [];
        corpo("venc", venc.length ? `<div class="p-list">${venc.map((p) => `<button type="button" class="p-item" data-festa="${esc(p.booking_id)}"><div class="p-grow"><b>${esc(p.cliente)}</b><small>${esc(PAG_TIPO[p.tipo] || p.tipo)} · vence ${esc(ctx.dataBR(p.vencimento))}</small></div><b class="p-money">${brl(p.valor)}</b></button>`).join("")}</div>` : ctx.vazio("Nada vencendo nos próximos 7 dias."));
        const lp = r.leads_parados || [];
        corpo("leadsp", lp.length ? `<div class="p-list">${lp.map((l) => `<button type="button" class="p-item" data-lead="${esc(l.id)}"><div class="p-grow"><b>${esc(l.nome)}</b><small>${esc(ctx.tel(l.telefone))} · sem mexer ${esc(ctx.relativo(l.atualizado_em))}</small></div><span class="p-badge warn">${esc(FUNIL[l.status] || l.status)}</span></button>`).join("")}</div>` : ctx.vazio("Nenhum lead parado. 👏"));
        corpo("manut", ch.total ? `<p style="font-size:1.1rem"><b>${Number(ch.total)}</b> chamado(s) aberto(s)${Number(ch.urgentes) ? ` · <span class="p-badge cancel">${Number(ch.urgentes)} urgente(s)</span>` : ""}</p>` : ctx.vazio("Sem chamados abertos."));
      })();

      /* ----- indicadores (cada um sozinho) ----- */
      const tarefa = (id, fn) => fn().catch((e) => { falha(id, e); });
      const ultimos = (a, n) => a.slice(Math.max(0, a.length - n));
      tarefa("fat", async () => {
        const rows = await db.dashboard.faturamentoMensal(); dados.faturamento = rows;
        const u = ultimos(rows, 6);
        corpo("fat", u.length ? barras(u, (r) => esc(ctx.mesAno(r.mes)), (r) => r.faturamento_contratado, brl) + `<dl class="p-kv" style="margin-top:.8rem">${u.slice(-1).map((r) => `<dt>${esc(ctx.mesAno(r.mes))}</dt><dd>${r.festas} festa(s) · recebido ${brl(r.recebido)} · despesas ${brl(r.despesas)} · lucro ${brl(r.lucro_caixa)}</dd>`).join("")}</dl>` : ctx.vazio("Ainda sem festas confirmadas."));
      });
      tarefa("ocup", async () => {
        const rows = await db.dashboard.ocupacaoMensal(); dados.ocupacao = rows;
        corpo("ocup", rows.length ? barras(ultimos(rows, 6), (r) => esc(ctx.mesAno(r.mes)), (r) => r.taxa_ocupacao, (v) => v + "%", 100) : ctx.vazio("Sem dados."));
      });
      tarefa("tick", async () => {
        const t = await db.dashboard.ticketMedio(); dados.ticket = t;
        corpo("tick", t.length ? barras(ultimos(t, 6), (r) => esc(ctx.mesAno(r.mes)), (r) => r.ticket_medio, brl) : ctx.vazio("Sem dados."));
      });
      tarefa("inad", async () => {
        const r = (await db.dashboard.inadimplencia()) || {};
        corpo("inad", `<dl class="p-kv"><dt>Taxa</dt><dd><b>${Number(r.taxa_inadimplencia) || 0}%</b></dd><dt>Em atraso</dt><dd>${brl(r.valor_atrasado)} (${Number(r.cobrancas_atrasadas) || 0} cobrança(s))</dd><dt>Clientes</dt><dd>${Number(r.clientes_inadimplentes) || 0}</dd></dl>`);
      });
      tarefa("orig", async () => {
        const rows = await db.dashboard.origemLeads(); dados["origem-leads"] = rows;
        corpo("orig", rows.length ? barras(rows, (r) => esc(ORIGEM[r.origem] || r.origem), (r) => r.leads, (v) => v) + `<p class="p-hint">Conversão: ${rows.map((r) => esc(ORIGEM[r.origem] || r.origem) + " " + (Number(r.taxa_conversao) || 0) + "%").join(" · ")}</p>` : ctx.vazio("Ainda sem leads."));
      });
      tarefa("funil", async () => {
        const rows = await db.leads.funil();
        corpo("funil", rows.length ? barras(rows, (r) => esc(FUNIL[r.status] || r.status), (r) => r.leads, (v) => v) : ctx.vazio("Ainda sem leads."));
      });
      tarefa("perda", async () => {
        const rows = await db.dashboard.motivosPerda();
        corpo("perda", rows.length ? barras(rows, (r) => esc(r.motivo || r.motivo_perda || "—"), (r) => r.leads != null ? r.leads : r.qtde, (v) => v) : ctx.vazio("Nenhum lead perdido."));
      });
      tarefa("datas", async () => {
        const rows = await db.dashboard.datasProcuradas(10); dados["datas-procuradas"] = rows;
        corpo("datas", rows.length ? `<div class="p-list">${rows.map((r) => `<div class="p-item"><div class="p-grow"><b>${esc(ctx.dataBR(r.data_evento))}</b><small>${Number(r.procuras)} procura(s)</small></div><span class="p-badge ${r.ocupada ? "cancel" : "good"}">${r.ocupada ? "ocupada" : "livre"}</span></div>`).join("")}</div>` : ctx.vazio("Ainda sem pedidos com data."));
      });
    },
  });
})();
