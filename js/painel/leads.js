/* =========================================================
   Painel — módulo LEADS / FUNIL (dona e gerente).
   Pedidos de orçamento do site e de outros canais: novo → orçamento enviado → pré-reserva → confirmada → realizada / perdida.
   O banco mantém o status em sincronia com a reserva; aqui só se muda o que é manual (contato, perda, conversão).
   Parâmetros do hash: ?id=<lead>  (abre o lead)
   ========================================================= */
(function () {
  const ST = [
    ["novo", "Novos", ""], ["orcamento_enviado", "Orçamento enviado", "warn"], ["pre_reserva", "Pré-reserva", "pre"],
    ["confirmada", "Confirmadas", "ok"], ["realizada", "Realizadas", "good"], ["perdida", "Perdidas", "cancel"],
  ];
  const ST_LABEL = Object.fromEntries(ST.map((s) => [s[0], s[1]]));
  const ST_CLASS = Object.fromEntries(ST.map((s) => [s[0], s[2]]));
  const ORIGEM = { site: "Site", whatsapp: "WhatsApp", instagram: "Instagram", indicacao: "Indicação", outro: "Outro" };

  PAINEL.registrar({
    id: "leads", titulo: "Leads", icone: "leads", ordem: 30, papeis: ["dona", "gerente"],
    render(el, ctx) {
      const esc = ctx.esc;
      let lista = [], filtro = "", busca = "", carregado = false;

      async function carregar() { const r = await ctx.tentar(() => ctx.db.leads.listar()); if (r.ok) { lista = r.valor || []; carregado = true; } return r.ok; }
      const contar = (s) => lista.filter((l) => l.status === s).length;

      function cartao(l) {
        const meta = [l.data_evento ? ctx.dataBR(l.data_evento) : "sem data", l.tipo_evento, l.convidados ? l.convidados + " convidados" : ""].filter(Boolean).join(" · ");
        return `<button type="button" class="p-item" data-lead="${esc(l.id)}"><div class="p-grow"><b>${esc(l.nome)}</b><small>${esc(ctx.tel(l.telefone))} · ${esc(meta)}</small>` +
          `<small>${esc(ORIGEM[l.origem] || l.origem)} · ${esc(ctx.relativo(l.criado_em))}${l.motivo_perda ? " · " + esc(l.motivo_perda) : ""}</small></div>` +
          `<span class="p-badge ${ST_CLASS[l.status]}">${esc(ST_LABEL[l.status] || l.status)}</span></button>`;
      }
      function desenhar() {
        const foco = document.activeElement && document.activeElement.id;
        let h = `<div class="p-view-head"><div><h3>Leads</h3><p>Pedidos de orçamento e funil de vendas</p></div></div>`;
        if (!carregado) { el.innerHTML = h + ctx.skeleton(4); return; }
        const q = busca.trim().toLowerCase(), qd = ctx.digits(busca);
        const rows = lista.filter((l) => (!filtro || l.status === filtro) && (!q || l.nome.toLowerCase().includes(q) || (qd && String(l.telefone_digits || ctx.digits(l.telefone)).includes(qd))));
        const chip = (v, t, n) => `<button type="button" data-f="${v}" class="${filtro === v ? "on" : ""}">${esc(t)} (${n})</button>`;
        h += `<div class="p-chips" role="group" aria-label="Filtrar por etapa">${chip("", "Todos", lista.length)}${ST.map((s) => chip(s[0], s[1], contar(s[0]))).join("")}</div>`;
        h += `<input class="p-search" id="ld-busca" type="search" placeholder="Buscar por nome ou telefone" aria-label="Buscar por nome ou telefone" value="${esc(busca)}" style="margin-bottom:.8rem">`;
        h += rows.length ? `<div class="p-list">${rows.map(cartao).join("")}</div>` : ctx.vazio(lista.length ? "Nenhum lead nesta etapa." : "Nenhum lead ainda. Os pedidos do formulário do site aparecem aqui.");
        el.innerHTML = h;
        if (foco === "ld-busca") { const i = el.querySelector("#ld-busca"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
      }
      el.addEventListener("click", (e) => {
        const t = e.target.closest("button"); if (!t || !el.contains(t)) return;
        if (t.dataset.f !== undefined) { filtro = t.dataset.f; desenhar(); }
        else if (t.dataset.lead) abrir(lista.find((l) => l.id === t.dataset.lead));
      });
      el.addEventListener("input", (e) => { if (e.target.id === "ld-busca") { busca = e.target.value; desenhar(); } });

      /* ----- detalhe do lead ----- */
      function abrir(l) {
        if (!l) return;
        const kv = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : "");
        const wa = ctx.digits(l.telefone);
        const msgWA = encodeURIComponent(`Olá, ${l.nome.split(" ")[0]}! Aqui é da Sophia Festas, sobre o seu pedido de orçamento. 💙`);
        const fechado = ["perdida", "realizada"].includes(l.status);
        const corpo = `<dl class="p-kv">${kv("Telefone", esc(ctx.tel(l.telefone)))}${kv("E-mail", esc(l.email))}${kv("Data do evento", l.data_evento ? esc(ctx.dataBR(l.data_evento)) : "")}${kv("Tipo", esc(l.tipo_evento))}` +
          `${kv("Convidados", esc(l.convidados))}${kv("Origem", esc(ORIGEM[l.origem] || l.origem))}${kv("Recebido", esc(ctx.dataHora(l.criado_em)))}${kv("Último contato", l.ultimo_contato_em ? esc(ctx.dataHora(l.ultimo_contato_em)) : "")}${kv("Motivo da perda", esc(l.motivo_perda))}</dl>` +
          (l.mensagem ? `<p class="p-card" style="margin-top:.8rem;font-size:.9rem;white-space:pre-wrap">${esc(l.mensagem)}</p>` : "") +
          `<div class="p-actions" style="margin-top:1rem">${wa.length >= 10 ? `<a class="p-btn sm" target="_blank" rel="noopener" href="https://wa.me/55${wa}?text=${msgWA}">WhatsApp</a>` : ""}` +
          `${["novo", "orcamento_enviado"].includes(l.status) ? '<button type="button" class="p-btn sm" data-ac="contato">Registrei contato</button>' : ""}` +
          `${l.client_id ? '<button type="button" class="p-btn sm" data-ac="cliente">Ver cliente</button>' : ""}${l.booking_id ? '<button type="button" class="p-btn sm" data-ac="reserva">Ver reserva</button>' : ""}</div>` +
          (["novo", "orcamento_enviado"].includes(l.status) ? `<div class="field" style="margin-top:1rem"><label for="ld-etapa">Etapa</label><select id="ld-etapa"><option value="novo"${l.status === "novo" ? " selected" : ""}>Novo</option><option value="orcamento_enviado"${l.status === "orcamento_enviado" ? " selected" : ""}>Orçamento enviado</option></select></div>` : "");
        const acoes = [];
        if (!fechado) acoes.push({ texto: "Marcar como perdida", tipo: "danger", onclick: (m) => perder(l, m) });
        acoes.push({ texto: "Fechar", tipo: "ghost" });
        if (["novo", "orcamento_enviado"].includes(l.status)) acoes.push({ texto: "Converter em reserva", tipo: "primary", onclick: () => converter(l) });
        if (l.status === "confirmada" && l.booking_id) acoes.push({ texto: "Festa realizada", tipo: "primary", onclick: () => realizada(l) });
        const m = ctx.modal({ titulo: l.nome, subtitulo: ST_LABEL[l.status] || l.status, corpo, acoes });
        m.corpoEl.addEventListener("click", async (e) => {
          const b = e.target.closest("[data-ac]"); if (!b) return;
          if (b.dataset.ac === "contato") { const r = await ctx.tentar(() => ctx.db.leads.salvar(l.id, { ultimo_contato_em: new Date().toISOString() }), "Contato registrado ✦"); if (r.ok) { m.fechar(); await recarregar(); } }
          else if (b.dataset.ac === "cliente") { m.fechar(); ctx.navegar("clientes", { id: l.client_id }); }
          else if (b.dataset.ac === "reserva") { m.fechar(); ctx.navegar("agenda", { id: l.booking_id }); }
        });
        const et = m.corpoEl.querySelector("#ld-etapa");
        if (et) et.addEventListener("change", async () => { const r = await ctx.tentar(() => ctx.db.leads.salvar(l.id, { status: et.value }), "Etapa atualizada ✦"); if (r.ok) { m.fechar(); await recarregar(); } });
      }
      async function recarregar() { if (await carregar()) desenhar(); }

      function converter(l) {
        const corpo = `<form class="p-form" id="ld-conv" novalidate><p class="p-muted" style="font-size:.88rem">Cria a reserva e liga ao cliente. A data precisa estar livre.</p>` +
          `<div class="p-row2"><div class="field"><label for="ld-data">Data da reserva</label><input id="ld-data" type="date" required min="${ctx.hoje()}" value="${esc(l.data_evento || "")}"></div>` +
          `<div class="field"><label for="ld-total">Total combinado (R$)</label><input id="ld-total" type="number" min="0" step="any" value="${esc((window.SOPHIA && window.SOPHIA.BASE_PRICE) || 0)}"></div></div>` +
          `<div class="field"><label for="ld-st">Situação</label><select id="ld-st"><option value="pre">Pré-reserva (ainda não bloqueia o site)</option><option value="confirmada">Confirmada (bloqueia a data no site)</option></select></div></form>`;
        ctx.modal({
          titulo: "Converter em reserva", subtitulo: l.nome, pequeno: true, corpo, acoes: [
            { texto: "Voltar", tipo: "ghost" },
            { texto: "Criar reserva", tipo: "primary", onclick: async (m) => {
              const f = m.corpoEl.querySelector("#ld-conv"); if (!f.reportValidity()) return false;
              const r = await ctx.tentar(() => ctx.db.leads.converter(l.id, { data: m.corpoEl.querySelector("#ld-data").value, status: m.corpoEl.querySelector("#ld-st").value, total: Number(m.corpoEl.querySelector("#ld-total").value) || 0 }), "Reserva criada ✦");
              if (!r.ok) return false;
              ctx.navegar("agenda", { id: r.valor });
            } },
          ],
        });
        return true;
      }
      async function perder(l, detalhe) {
        const corpo = `<form class="p-form" id="ld-perda" novalidate><div class="field"><label for="ld-mot">Motivo da perda (obrigatório)</label><input id="ld-mot" required maxlength="200" list="ld-mots" placeholder="Ex.: achou o valor alto"><datalist id="ld-mots"><option value="Achou o valor alto"><option value="Data indisponível"><option value="Escolheu outro local"><option value="Desistiu da festa"><option value="Sem resposta"></datalist></div></form>`;
        ctx.modal({
          titulo: "Marcar como perdida", subtitulo: l.nome, pequeno: true, corpo, acoes: [
            { texto: "Voltar", tipo: "ghost" },
            { texto: "Confirmar", tipo: "danger", onclick: async (m) => {
              const mot = m.corpoEl.querySelector("#ld-mot").value.trim(); if (!mot) { m.corpoEl.querySelector("#ld-mot").focus(); return false; }
              const r = await ctx.tentar(() => ctx.db.leads.perder(l.id, mot), "Lead marcado como perdido.");
              if (!r.ok) return false;
              if (detalhe) detalhe.fechar();
              await recarregar();
            } },
          ],
        });
        return false; // mantém o detalhe aberto até confirmar
      }
      async function realizada(l) {
        const r = await ctx.tentar(() => ctx.db.leads.festaRealizada(l.booking_id), "Festa marcada como realizada ✦");
        if (!r.ok) return false;
        await recarregar();
      }

      desenhar();
      return (async () => {
        if (!(await carregar())) { el.innerHTML = `<div class="p-warn" role="alert">Não foi possível carregar os leads. <button type="button" class="p-link inline" data-t>Tentar de novo</button></div>`; el.querySelector("[data-t]").addEventListener("click", () => ctx.renderizar()); return; }
        desenhar();
        if (ctx.params.id) abrir(lista.find((l) => l.id === ctx.params.id));
      })();
    },
  });
})();
