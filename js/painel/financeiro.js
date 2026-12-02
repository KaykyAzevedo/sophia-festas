/* =========================================================
   Painel — módulo FINANCEIRO (dona e gerente).
   Cobranças por reserva (sinal 20 %, saldo em data do evento − 5 dias, carnê),
   baixa com comprovante, taxas extras, despesas, fluxo de caixa e alertas de
   cancelamento (a decisão de cancelar é sempre humana).
   Dados: window.SophiaDB (ver supabase/API.md) ou modo demonstração.
   ========================================================= */
(function () {
  const cs = document.currentScript;
  const BASE = cs && cs.src ? cs.src.replace(/[^/]*$/, "") : "js/painel/";
  function carregar() {   // carrega os utilitários comuns uma única vez
    if (window.SFX) return Promise.resolve();
    if (!window.__sfxCarga) window.__sfxCarga = new Promise((ok, falha) => {
      const s = document.createElement("script"); s.src = BASE + "gestao-comum.js"; s.onload = ok;
      s.onerror = () => falha(new Error("Não foi possível carregar gestao-comum.js")); document.head.appendChild(s);
    });
    return window.__sfxCarga;
  }

  async function render(el, ctx) {
    try { await carregar(); await window.SFX.pronto(ctx); } catch (e) { el.textContent = "Não foi possível abrir o módulo: " + e.message; return; }
    const SFX = window.SFX, h = SFX.h, api = SFX.api;
    const papel = await SFX.papel(ctx);
    const corpo = SFX.tela(el, "Financeiro", "O que há a receber, o que atrasou e o saldo do mês.", () => ctx.renderizar && ctx.renderizar());
    if (!SFX.eGestao(papel)) return SFX.semAcesso(corpo);

    const F = api.financeiro;
    const S = { aba: "resumo", filtro: "todas", busca: "", categoria: "todas", reservas: [], cfg: { sinal_percentual: 20, saldo_dias_antes: 5, taxa_limpeza: 150, taxa_hora_excedente: 0, carne_parcelas_max: 6 }, alertas: [] };
    const area = h("div", { class: "sfx-corpo" });
    const recarregar = () => mostrar(S.aba);

    const SIT = { a_vencer: ["A vencer", "info"], pago: ["Pago", "ok"], atrasado: ["Atrasado", "bad"], cancelado: ["Cancelado", "mute"] };
    const FORMAS = { pix: "Pix", dinheiro: "Dinheiro", cartao_credito: "Cartão de crédito", cartao_debito: "Cartão de débito", transferencia: "Transferência", boleto: "Boleto", carne: "Carnê", outro: "Outro" };
    const TIPOS = { sinal: "Sinal", saldo: "Saldo", parcela: "Parcela", hora_excedente: "Hora excedente", taxa_limpeza: "Taxa de limpeza", dano: "Dano", outros: "Outros" };
    const CATS = { limpeza: "Limpeza", manutencao: "Manutenção", agua: "Água", luz: "Luz", internet: "Internet", impostos: "Impostos", outros: "Outros" };
    const primeiroNome = (n) => String(n || "").trim().split(/\s+/)[0] || "";
    const reserva = (id) => S.reservas.find((b) => b.id === id) || {};
    const rotuloReserva = (b) => SFX.dataBR(b.data) + " · " + b.cliente + (b.total ? " · " + SFX.brl(b.total) : "");
    const optsForma = () => Object.keys(FORMAS).map((k) => h("option", { value: k, text: FORMAS[k] }));

    // dados que várias abas usam
    async function base() {
      const [res, cfg] = await Promise.all([api.reservas(papel), api.config.listar().catch(() => [])]);
      S.reservas = res;
      (cfg || []).forEach((c) => { if (c.chave in S.cfg) S.cfg[c.chave] = Number(c.valor); });
    }

    function lembrete(p, b) {
      const tel = b.telefone || p.telefone; if (!tel) return null;
      const msg = "Olá, " + primeiroNome(b.cliente || p.cliente) + "! Aqui é da Sophia Festas. Passando para lembrar do pagamento (" + (p.descricao || TIPOS[p.tipo]) + ") de " + SFX.brl(p.valor) + ", com vencimento em " + SFX.dataBR(p.vencimento) + ". Qualquer dúvida é só falar. 💙";
      return h("a", { class: "sfx-btn mini", href: SFX.zapLink(tel, msg), target: "_blank", rel: "noopener noreferrer", text: "Lembrar no WhatsApp" });
    }

    /* ---------------- ABA RESUMO ---------------- */
    async function abaResumo() {
      area.appendChild(SFX.carregando());
      const [r, alertas, pags] = await Promise.all([F.resumo(), F.alertasCancelamento(), F.pagamentos({ situacao: "a_vencer" })]);
      S.alertas = alertas || [];
      const x = r || {};
      const saldoMes = (Number(x.recebido_mes) || 0) - (Number(x.despesas_mes) || 0);
      SFX.limpar(area);
      area.appendChild(h("div", { class: "sfx-cards" },
        stat("A receber", x.a_receber), stat("Atrasado", x.atrasado, "bad"), stat("Vence em 7 dias", x.vence_7_dias, "warn"),
        stat("Recebido no mês", x.recebido_mes, "ok"), stat("Despesas no mês", x.despesas_mes), stat("Saldo do mês", saldoMes, saldoMes < 0 ? "bad" : "ok")));
      if (S.alertas.length) area.appendChild(painelAlertas());
      const prox = (pags || []).slice(0, 6);
      area.appendChild(h("h3", { class: "sfx-secao", text: "Próximos vencimentos" }));
      area.appendChild(prox.length ? h("ul", { class: "sfx-lista" }, prox.map((p) => h("li", { class: "sfx-item" },
        h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: (p.cliente || "") + " — " + (p.descricao || TIPOS[p.tipo]) }), h("div", { class: "sfx-sub", text: "vence em " + SFX.dataBR(p.vencimento) + " · festa " + SFX.dataBR(p.data_evento) })), h("span", { class: "sfx-valor", text: SFX.brl(p.valor) })),
        h("div", { class: "sfx-acoes" }, SFX.btn("Dar baixa", { tipo: "primary", mini: true, onclick: () => modalBaixa(p) }), lembrete(p, reserva(p.booking_id)))))) : SFX.vazio("Nenhuma cobrança a vencer."));
    }
    function stat(rotulo, valor, tom) { return h("div", { class: "sfx-stat " + (tom || "") }, h("small", { text: rotulo }), h("b", { text: SFX.brl(valor) })); }

    function painelAlertas() {
      return h("section", { class: "sfx-painel alerta", "aria-label": "Alertas de cancelamento" },
        h("h3", { text: "⚠ " + S.alertas.length + " reserva(s) com pagamento vencido" }),
        h("p", { class: "sfx-texto", text: "O prazo passou sem quitar. Pela regra da casa o sinal não é devolvido, mas nada é cancelado sozinho: você decide, reserva por reserva." }),
        h("ul", { class: "sfx-lista" }, S.alertas.map((a) => {
          const msg = "Olá, " + primeiroNome(a.cliente) + "! Aqui é da Sophia Festas. Identificamos pagamento em atraso (" + SFX.brl(a.valor_em_atraso) + ") da sua festa de " + SFX.dataBR(a.data_evento) + ". Podemos ajudar a regularizar para manter a data reservada?";
          return h("li", { class: "sfx-item atraso" },
            h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: a.cliente }), h("div", { class: "sfx-sub", text: "festa em " + SFX.dataBR(a.data_evento) + " · " + a.dias_atraso + " dia(s) de atraso" })), h("span", { class: "sfx-valor", text: SFX.brl(a.valor_em_atraso) })),
            h("div", { class: "sfx-meta" }, h("span", null, "Já pago: ", h("b", { text: SFX.brl(a.total_ja_pago) }))),
            h("div", { class: "sfx-acoes" },
              a.telefone ? h("a", { class: "sfx-btn mini", href: SFX.zapLink(a.telefone, msg), target: "_blank", rel: "noopener noreferrer", text: "Cobrar no WhatsApp" }) : null,
              SFX.btn("Ver cobranças", { mini: true, onclick: () => { S.busca = a.cliente; S.filtro = "atrasadas"; trocarAba("cobrancas"); } }),
              SFX.btn("Cancelar reserva…", { tipo: "danger", mini: true, onclick: () => cancelarReserva(a) })));
        })));
    }

    async function cancelarReserva(a) {
      const ok = await SFX.confirmar("Cancelar a reserva de " + a.cliente + "?",
        "A festa de " + SFX.dataBR(a.data_evento) + " será cancelada e a data volta a ficar livre. O sinal (" + SFX.brl(a.total_ja_pago) + " já pago) NÃO é devolvido. Esta decisão é sua; confirme só se já conversou com o cliente.", { sim: "Sim, cancelar a reserva", perigo: true, nao: "Manter reserva" });
      if (!ok) return;
      try { await api.cancelarReserva(a.booking_id); SFX.toast("Reserva cancelada."); await base(); recarregar(); }
      catch (e) { SFX.toast(SFX.msgErro(e), "erro"); }
    }

    /* ---------------- ABA COBRANÇAS ---------------- */
    async function abaCobrancas() {
      area.appendChild(SFX.carregando());
      const pags = await F.pagamentos({ limit: 500 });
      SFX.limpar(area);
      const lista = h("div", { class: "sfx-corpo" });
      const busca = h("input", { class: "sfx-busca", type: "search", placeholder: "Buscar cliente…", "aria-label": "Buscar cliente", value: S.busca, oninput: () => { S.busca = busca.value; desenha(); } });
      area.appendChild(h("div", { class: "sfx-barra-filtro" },
        SFX.chips([{ v: "todas", t: "Todas" }, { v: "atrasadas", t: "Atrasadas" }, { v: "a_vencer", t: "A vencer" }, { v: "pagas", t: "Pagas" }], S.filtro, (v) => { S.filtro = v; desenha(); }), busca));
      area.appendChild(h("div", { class: "sfx-acoes" }, SFX.btn("+ Gerar cobranças", { tipo: "primary", onclick: () => modalGerar() }), SFX.btn("+ Taxa extra", { onclick: () => modalTaxa() })));
      area.appendChild(lista);

      function desenha() {
        SFX.limpar(lista);
        const q = S.busca.trim().toLowerCase();
        const passa = (p) => (S.filtro === "todas" || (S.filtro === "atrasadas" && p.situacao === "atrasado") || (S.filtro === "a_vencer" && p.situacao === "a_vencer") || (S.filtro === "pagas" && p.situacao === "pago"))
          && (!q || String(p.cliente || "").toLowerCase().indexOf(q) > -1);
        const grupos = {};
        pags.filter(passa).forEach((p) => (grupos[p.booking_id] = grupos[p.booking_id] || []).push(p));
        const ids = Object.keys(grupos).sort((a, b) => urgencia(grupos[a]) - urgencia(grupos[b]));
        if (!ids.length) return lista.appendChild(SFX.vazio(pags.length ? "Nenhuma cobrança com esse filtro." : "Ainda não há cobranças. Use “Gerar cobranças” em uma reserva confirmada."));
        ids.forEach((id) => lista.appendChild(grupo(id, grupos[id], pags.filter((p) => p.booking_id === id))));
      }
      desenha();
    }
    function urgencia(l) { const ab = l.filter((p) => p.situacao === "atrasado"); if (ab.length) return -1000 + Math.min.apply(null, ab.map((p) => -p.dias_atraso)); const v = l.filter((p) => p.situacao === "a_vencer").map((p) => p.vencimento).sort()[0]; return v ? SFX.diasEntre(SFX.hoje(), v) : 9999; }

    function grupo(bid, linhas, todas) {
      const b = reserva(bid), p0 = linhas[0];
      const ativas = todas.filter((p) => p.situacao !== "cancelado");
      const total = ativas.reduce((s, p) => s + (p.situacao === "pago" && p.valor_pago != null ? Number(p.valor_pago) : p.valor), 0), pago = ativas.filter((p) => p.situacao === "pago").reduce((s, p) => s + (p.valor_pago || p.valor), 0);
      const pct = total ? Math.min(100, Math.round(pago / total * 100)) : 0;
      return h("section", { class: "sfx-painel fin-grupo" },
        h("div", { class: "sfx-linha" },
          h("div", null, h("div", { class: "sfx-titulo", text: p0.cliente || b.cliente || "Reserva" }), h("div", { class: "sfx-sub", text: "festa em " + SFX.dataBR(p0.data_evento) + (p0.booking_status === "cancelada" ? " · reserva cancelada" : "") })),
          h("div", { class: "fin-prog-txt" }, h("b", { text: SFX.brl(pago) }), " de ", SFX.brl(total))),
        h("div", { class: "fin-prog", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Quitação" }, h("i", { style: "width:" + pct + "%" })),
        h("ul", { class: "sfx-lista" }, linhas.map((p) => linhaCobranca(p, b))),
        h("div", { class: "sfx-acoes" }, SFX.btn("Carnê / imprimir", { mini: true, onclick: () => modalCarne(bid, ativas) }), SFX.btn("+ Taxa extra", { mini: true, onclick: () => modalTaxa(bid) })));
    }

    function linhaCobranca(p, b) {
      const sit = SIT[p.situacao] || [p.situacao, "mute"];
      const detalhe = p.situacao === "pago"
        ? "pago em " + SFX.dataBR(p.pago_em) + (p.forma_pagamento ? " · " + (FORMAS[p.forma_pagamento] || p.forma_pagamento) : "") + (p.valor_pago != null && Number(p.valor_pago) !== Number(p.valor) ? " · recebido " + SFX.brl(p.valor_pago) + " de " + SFX.brl(p.valor) : "")
        : "vence em " + SFX.dataBR(p.vencimento) + (p.situacao === "atrasado" ? " · " + p.dias_atraso + " dia(s) de atraso" : "");
      const acoes = h("div", { class: "sfx-acoes" });
      if (p.status === "aberto") { acoes.appendChild(SFX.btn("Dar baixa", { tipo: "primary", mini: true, onclick: () => modalBaixa(p) })); const l = lembrete(p, b); if (l) acoes.appendChild(l); }
      if (p.status === "aberto") {
        acoes.appendChild(SFX.btn("Editar", { mini: true, onclick: () => modalEditarCobranca(p) }));
        acoes.appendChild(SFX.btn("Cancelar cobrança", { tipo: "danger", mini: true, onclick: () => modalCancelarCobranca(p) }));
      }
      if (p.comprovante_path) acoes.appendChild(SFX.btn("Comprovante", { mini: true, onclick: async (ev) => SFX.tarefa(ev.currentTarget, async () => { window.open(await F.comprovanteUrl(p.comprovante_path), "_blank", "noopener"); }) }));
      if (p.status === "pago" && papel === "dona") acoes.appendChild(SFX.btn("Estornar", { tipo: "danger", mini: true, onclick: () => estornar(p) }));
      return h("li", { class: "sfx-item" + (p.situacao === "atrasado" ? " atraso" : "") },
        h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: p.descricao || TIPOS[p.tipo] || p.tipo }), h("div", { class: "sfx-sub", text: detalhe })), h("div", { class: "fin-dir" }, h("span", { class: "sfx-valor", text: SFX.brl(p.valor) }), SFX.badge(sit[0], sit[1]))),
        acoes.children.length ? acoes : null);
    }

    // gerente não escreve direto em payments: tudo passa pelas funções editar_pagamento / cancelar_pagamento
    function modalEditarCobranca(p) {
      const valor = h("input", { type: "text", inputmode: "decimal", value: String(p.valor).replace(".", ",") });
      const venc = h("input", { type: "date", value: p.vencimento });
      const desc = h("input", { type: "text", maxlength: 120, value: p.descricao || "" });
      SFX.modal({ titulo: "Editar cobrança", corpo: h("div", { class: "sfx-form duas" }, h("div", { class: "cheio" }, h("p", { class: "sfx-texto", text: (p.cliente || "") + " · " + (TIPOS[p.tipo] || p.tipo) + ". Só cobranças em aberto podem ser editadas." })),
        SFX.campo("Valor (R$)", valor), SFX.campo("Vencimento", venc), h("div", { class: "cheio" }, SFX.campo("Descrição", desc))),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Salvar", tipo: "primary", fn: async () => {
          const v = SFX.parseValor(valor.value); if (!(v > 0)) throw new Error("Informe um valor maior que zero."); if (!venc.value) throw new Error("Informe o vencimento.");
          await F.editar(p.id, { valor: v, vencimento: venc.value, descricao: desc.value.trim() || null }); SFX.toast("Cobrança atualizada."); recarregar();
        } }] });
    }
    function modalCancelarCobranca(p) {
      const motivo = h("input", { type: "text", maxlength: 200, placeholder: "Ex.: cliente pediu desconto, lançada por engano" });
      SFX.modal({ titulo: "Cancelar cobrança", corpo: h("div", { class: "sfx-form" }, h("p", { class: "sfx-texto", text: (p.descricao || TIPOS[p.tipo]) + " de " + SFX.brl(p.valor) + " (" + (p.cliente || "") + ") deixa de contar como a receber. Fica registrado na auditoria." }), SFX.campo("Motivo", motivo)),
        acoes: [{ t: "Voltar", tipo: "ghost" }, { t: "Cancelar cobrança", tipo: "danger", fn: async () => { await F.cancelar(p.id, motivo.value.trim() || null); SFX.toast("Cobrança cancelada."); recarregar(); } }] });
    }

    async function estornar(p) {
      if (!(await SFX.confirmar("Estornar pagamento?", "A cobrança de " + SFX.brl(p.valor) + " (" + (p.cliente || "") + ") volta para “em aberto” e o registro de recebimento é desfeito. Fica registrado na auditoria.", { sim: "Estornar", perigo: true }))) return;
      try { await F.estornar(p.id); SFX.toast("Pagamento estornado."); recarregar(); } catch (e) { SFX.toast(SFX.msgErro(e), "erro"); }
    }

    /* ---------- baixa ---------- */
    function modalBaixa(p) {
      const valor = h("input", { type: "text", inputmode: "decimal", value: String(p.valor).replace(".", ",") });
      const forma = h("select", null, optsForma()); forma.value = "pix";
      const data = h("input", { type: "date", value: SFX.hoje(), max: SFX.hoje() });
      const obs = h("input", { type: "text", maxlength: 200, placeholder: "Opcional" });
      const arq = h("input", { type: "file", accept: "image/*,application/pdf" });
      const info = h("p", { class: "sfx-texto", text: (p.cliente || "") + " · " + (p.descricao || TIPOS[p.tipo]) + " · vence " + SFX.dataBR(p.vencimento) + " · valor " + SFX.brl(p.valor) });
      // baixa parcial: o banco só marca "pago"; o que faltou vira uma nova cobrança em aberto (tipo outros)
      const criaResto = h("input", { type: "checkbox", checked: true });
      const vencResto = h("input", { type: "date", min: SFX.hoje(), value: p.vencimento > SFX.hoje() ? p.vencimento : SFX.addDias(SFX.hoje(), 7) });
      const txtResto = h("span", {});
      const caixaResto = h("div", { class: "cheio sfx-painel", hidden: true }, h("p", { class: "sfx-aviso" , text: "Valor menor que o da cobrança: o que faltar não some. Fica registrado como nova cobrança em aberto." }),
        h("label", { class: "sfx-linha-check" }, criaResto, txtResto), SFX.campo("Vencimento do restante", vencResto));
      const resto = () => { const v = SFX.parseValor(valor.value); return v > 0 && v < p.valor ? Math.round((p.valor - v) * 100) / 100 : 0; };
      const mostraResto = () => { const r = resto(); caixaResto.hidden = !r; txtResto.textContent = "Criar cobrança do restante: " + SFX.brl(r); };
      valor.addEventListener("input", mostraResto);
      SFX.modal({ titulo: "Dar baixa", corpo: h("div", { class: "sfx-form duas" }, h("div", { class: "cheio" }, info),
        SFX.campo("Valor recebido (R$)", valor), SFX.campo("Forma de pagamento", forma), SFX.campo("Data do pagamento", data), SFX.campo("Observação", obs),
        h("div", { class: "cheio" }, SFX.campo("Comprovante (foto ou PDF)", arq, "Recomendado: anexe o comprovante do Pix ou do recibo.")), caixaResto),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Confirmar recebimento", tipo: "primary", fn: async () => {
          const v = SFX.parseValor(valor.value);
          if (!(v > 0)) throw new Error("Informe o valor recebido.");
          if (!data.value) throw new Error("Informe a data do pagamento.");
          if (data.value > SFX.hoje()) throw new Error("A data do pagamento não pode ser no futuro.");
          let comp = null;
          if (arq.files && arq.files[0]) comp = await F.comprovante(SFX.validarTamanho(await SFX.reduzirImagem(arq.files[0]), SFX.limiteMB.comprovante), p.id);
          if (v > p.valor) throw new Error("O valor recebido (" + SFX.brl(v) + ") é maior que o devido (" + SFX.brl(p.valor) + "). Ajuste o valor.");
          const falta = resto(), restoNovo = falta && criaResto.checked;
          if (restoNovo && vencResto.value < SFX.hoje()) throw new Error("O vencimento do restante não pode estar no passado.");
          if (falta) {   // RPC atômica: baixa o que foi pago e cria o restante numa só operação
            const r = await F.baixarParcial(p.id, { valor: v, data: data.value, forma: forma.value, comprovante: comp, gerarRestante: !!restoNovo, vencimento: restoNovo ? vencResto.value : null });
            SFX.toast(restoNovo ? "Pagamento parcial registrado; restante de " + SFX.brl(r && r.restante != null ? r.restante : falta) + " ficou em aberto." : "Pagamento parcial registrado (restante não cobrado).");
          } else {
            await F.baixar(p.id, { valor: v, forma: forma.value, data: data.value, comprovante: comp, obs: obs.value.trim() || null });
            SFX.toast("Pagamento registrado.");
          }
          recarregar();
        } }] });
    }

    /* ---------- gerar cobranças ---------- */
    async function modalGerar() {
      const todas = await F.pagamentos({ limit: 500 });
      const ativas = S.reservas.filter((b) => b.status !== "cancelada" && new Date(b.data + "T00:00:00") >= new Date(SFX.addDias(SFX.hoje(), -30) + "T00:00:00"));
      const temCob = (id) => todas.filter((p) => p.booking_id === id && p.status !== "cancelado");
      const sel = h("select", null, h("option", { value: "", text: "Escolha a reserva…" }), ativas.map((b) => h("option", { value: b.id, text: rotuloReserva(b) + (b.status === "pre" ? " (pré-reserva)" : "") + (temCob(b.id).length ? " — já tem cobranças" : "") })));
      const max = Math.max(1, S.cfg.carne_parcelas_max | 0);
      const parc = h("select", null, Array.from({ length: max }, (_, i) => h("option", { value: i + 1, text: i === 0 ? "Sinal + saldo (sem carnê)" : "Sinal + carnê em " + (i + 1) + " parcelas" })));
      const subst = h("input", { type: "checkbox" });
      const linhaSubst = h("label", { class: "sfx-linha-check", hidden: true }, subst, h("span", { text: "Substituir as cobranças em aberto desta reserva" }));
      const prev = h("div", { class: "sfx-painel fin-prev" }, h("small", { class: "sfx-sub", text: "Escolha a reserva para ver a prévia." }));
      const aviso = h("p", { class: "sfx-aviso", hidden: true });
      const calc = () => {
        SFX.limpar(prev); aviso.hidden = true; const b = ativas.find((x) => x.id === sel.value);
        const ex = b ? temCob(b.id) : []; linhaSubst.hidden = !ex.length;
        if (!b) return prev.appendChild(h("small", { class: "sfx-sub", text: "Escolha a reserva para ver a prévia." }));
        if (!(b.total > 0)) { aviso.hidden = false; aviso.textContent = "Esta reserva não tem valor total definido. Informe o total na agenda antes de gerar as cobranças."; return; }
        if (ex.some((p) => p.status === "pago")) { aviso.hidden = false; aviso.textContent = "Há pagamentos já baixados: não é possível substituir as cobranças desta reserva."; }
        const n = +parc.value, sinal = Math.round(b.total * S.cfg.sinal_percentual) / 100, saldo = Math.round((b.total - sinal) * 100) / 100;
        const linha = (t, v, d) => h("div", { class: "sfx-linha" }, h("span", { text: t }), h("span", null, h("b", { text: SFX.brl(v) }), h("small", { class: "sfx-sub", text: "  " + d })));
        prev.appendChild(linha("Sinal (" + S.cfg.sinal_percentual + "%)", sinal, "vence hoje"));
        if (n <= 1) prev.appendChild(linha("Saldo", saldo, "vence " + SFX.dataBR(SFX.addDias(b.data, -S.cfg.saldo_dias_antes)) + " (" + S.cfg.saldo_dias_antes + " dias antes)"));
        else { const cada = Math.floor(saldo / n * 100) / 100; for (let i = 1; i <= n; i++) prev.appendChild(linha("Parcela " + i + "/" + n, i === n ? Math.round((saldo - cada * (n - 1)) * 100) / 100 : cada, "vence " + SFX.dataBR(SFX.addDias(SFX.hoje(), 30 * i)))); }
        prev.appendChild(h("small", { class: "sfx-sub", text: "Prévia: o servidor calcula os valores e datas finais." }));
      };
      sel.addEventListener("change", calc); parc.addEventListener("change", calc);
      SFX.modal({ titulo: "Gerar cobranças", largo: true, corpo: h("div", { class: "sfx-form" }, SFX.campo("Reserva", sel), SFX.campo("Como o saldo será pago", parc), linhaSubst, prev, aviso),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Gerar cobranças", tipo: "primary", fn: async () => {
          if (!sel.value) throw new Error("Escolha a reserva.");
          const ex = temCob(sel.value);
          if (ex.length && !subst.checked) throw new Error("Esta reserva já tem cobranças. Marque “Substituir” para refazê-las (só é possível sem pagamentos baixados).");
          const n = await F.gerarCobrancas(sel.value, +parc.value, subst.checked);
          SFX.toast(n + " cobrança(s) gerada(s)."); S.aba = "cobrancas"; S.filtro = "todas"; S.busca = ""; trocarAba("cobrancas");
        } }] });
    }

    /* ---------- taxa extra ---------- */
    function modalTaxa(bid) {
      const ativas = S.reservas.filter((b) => b.status !== "cancelada");
      const sel = h("select", null, h("option", { value: "", text: "Escolha a reserva…" }), ativas.map((b) => h("option", { value: b.id, text: rotuloReserva(b) })));
      if (bid) sel.value = bid;
      const tipo = h("select", null, h("option", { value: "hora_excedente", text: "Hora excedente" }), h("option", { value: "taxa_limpeza", text: "Taxa de limpeza" }), h("option", { value: "outros", text: "Outros" }));
      const valor = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00" });
      const dica = h("small", {});
      const desc = h("input", { type: "text", maxlength: 120, placeholder: "Opcional" });
      const venc = h("input", { type: "date", value: SFX.hoje() });
      const ajusta = () => {
        if (tipo.value === "taxa_limpeza") { valor.value = String(S.cfg.taxa_limpeza).replace(".", ","); dica.textContent = "Valor padrão das configurações: " + SFX.brl(S.cfg.taxa_limpeza) + "."; }
        else if (tipo.value === "hora_excedente") { valor.value = S.cfg.taxa_hora_excedente > 0 ? String(S.cfg.taxa_hora_excedente).replace(".", ",") : ""; dica.textContent = S.cfg.taxa_hora_excedente > 0 ? "Valor por hora das configurações; multiplique pelas horas, se preciso." : "O valor da hora excedente ainda não foi definido nas configurações."; }
        else { valor.value = ""; dica.textContent = ""; }
      };
      tipo.addEventListener("change", ajusta); ajusta();
      const campoValor = SFX.campo("Valor (R$)", valor); campoValor.appendChild(dica);
      SFX.modal({ titulo: "Taxa extra", corpo: h("div", { class: "sfx-form duas" }, h("div", { class: "cheio" }, SFX.campo("Reserva", sel)), SFX.campo("Tipo", tipo), campoValor, SFX.campo("Vencimento", venc), SFX.campo("Descrição", desc)),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Adicionar taxa", tipo: "primary", fn: async () => {
          if (!sel.value) throw new Error("Escolha a reserva.");
          const v = SFX.parseValor(valor.value); if (!(v > 0)) throw new Error("Informe o valor da taxa.");
          await F.adicionarTaxa(sel.value, tipo.value, v, desc.value.trim() || null, venc.value || null);
          SFX.toast("Taxa adicionada às cobranças."); S.aba = "cobrancas"; S.filtro = "todas"; S.busca = ""; trocarAba("cobrancas");
        } }] });
    }

    /* ---------- carnê (impressão) ---------- */
    function modalCarne(bid, cobrancas) {
      const b = reserva(bid), lista = cobrancas.filter((p) => ["sinal", "saldo", "parcela"].indexOf(p.tipo) > -1).sort((a, c) => a.vencimento.localeCompare(c.vencimento));
      if (!lista.length) return SFX.toast("Esta reserva não tem cobranças de sinal/saldo/parcelas.", "erro");
      const corpo = h("div", { class: "sfx-rolagem" }, h("table", { class: "sfx-tabela" },
        h("thead", null, h("tr", null, ["Parcela", "Vencimento", "Valor", "Situação"].map((t) => h("th", { text: t })))),
        h("tbody", null, lista.map((p) => h("tr", null, h("td", { text: p.descricao || TIPOS[p.tipo] }), h("td", { text: SFX.dataBR(p.vencimento) }), h("td", { class: "num", text: SFX.brl(p.valor) }), h("td", { text: (SIT[p.situacao] || [p.situacao])[0] }))))));
      SFX.modal({ titulo: "Carnê — " + (b.cliente || lista[0].cliente), corpo: h("div", { class: "sfx-form" }, h("p", { class: "sfx-texto", text: "Festa em " + SFX.dataBR(lista[0].data_evento) + ". O carnê impresso traz um canhoto por parcela, com espaço para assinatura de quem recebeu." }), corpo),
        acoes: [{ t: "Fechar", tipo: "ghost" }, { t: "Imprimir carnê", tipo: "primary", manter: true, fn: () => imprimirCarne(b, lista) }] });
    }
    function imprimirCarne(b, lista) {
      const w = window.open("", "_blank");
      if (!w) throw new Error("O navegador bloqueou a janela de impressão. Permita pop-ups para este site.");
      const e = SFX.esc, cli = e(b.cliente || lista[0].cliente);
      const slips = lista.map((p) => '<div class="s"><div class="l"><b>SOPHIA FESTAS</b><br>Carnê de pagamento</div><div class="m"><div><small>Cliente</small><br>' + cli + "</div><div><small>Festa</small><br>" + e(SFX.dataBR(lista[0].data_evento)) + "</div><div><small>Parcela</small><br>" + e(p.descricao || TIPOS[p.tipo]) + "</div><div><small>Vencimento</small><br>" + e(SFX.dataBR(p.vencimento)) + "</div><div><small>Valor</small><br><b>" + e(SFX.brl(p.valor)) + '</b></div></div><div class="a">Recebido em ___/___/______<br><br>__________________________<br><small>Assinatura</small></div></div>').join("");
      w.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Carnê — ' + cli + '</title><style>body{font:13px Arial,sans-serif;margin:16px;color:#000}.s{display:flex;gap:14px;align-items:stretch;border:1px dashed #555;border-radius:6px;padding:12px;margin:0 0 14px;page-break-inside:avoid}.l{width:130px;border-right:1px dashed #555;padding-right:10px}.m{flex:1;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.a{width:180px;text-align:center;font-size:12px}small{color:#555}@media print{body{margin:0}}</style></head><body>' + slips + "<script>window.onload=function(){window.print()}<\/script></body></html>");
      w.document.close();
    }

    /* ---------------- ABA DESPESAS ---------------- */
    async function abaDespesas() {
      area.appendChild(SFX.carregando());
      const desp = await F.despesas();
      SFX.limpar(area);
      const lista = h("div", { class: "sfx-corpo" });
      const total = h("span", { class: "sfx-sub" });
      area.appendChild(h("div", { class: "sfx-barra-filtro" },
        SFX.chips([{ v: "todas", t: "Todas" }].concat(Object.keys(CATS).map((k) => ({ v: k, t: CATS[k] }))), S.categoria, (v) => { S.categoria = v; desenha(); }), SFX.btn("+ Despesa", { tipo: "primary", onclick: () => modalDespesa() })));
      area.appendChild(total); area.appendChild(lista);
      function desenha() {
        SFX.limpar(lista);
        const l = desp.filter((d) => S.categoria === "todas" || d.categoria === S.categoria);
        total.textContent = l.length + " despesa(s) · " + SFX.brl(l.reduce((s, d) => s + Number(d.valor), 0));
        if (!l.length) return lista.appendChild(SFX.vazio("Nenhuma despesa lançada."));
        lista.appendChild(h("ul", { class: "sfx-lista" }, l.map((d) => h("li", { class: "sfx-item" },
          h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: d.descricao }), h("div", { class: "sfx-sub", text: SFX.dataBR(d.data) + (d.fornecedor ? " · " + d.fornecedor : "") })), h("div", { class: "fin-dir" }, h("span", { class: "sfx-valor", text: SFX.brl(d.valor) }), SFX.badge(CATS[d.categoria] || d.categoria, "info"), SFX.badge(d.pago ? "Pago" : "A pagar", d.pago ? "ok" : "warn"))),
          h("div", { class: "sfx-acoes" }, SFX.btn("Editar", { mini: true, onclick: () => modalDespesa(d) }),
            d.comprovante_path ? SFX.btn("Comprovante", { mini: true, onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => window.open(await F.comprovanteUrl(d.comprovante_path), "_blank", "noopener")) }) : null,
            papel === "dona" ? SFX.btn("Apagar", { tipo: "danger", mini: true, onclick: async () => { if (await SFX.confirmar("Apagar despesa?", "“" + d.descricao + "” (" + SFX.brl(d.valor) + ") será removida. Fica registrado na auditoria.", { sim: "Apagar", perigo: true })) { try { await F.apagarDespesa(d.id); SFX.toast("Despesa apagada."); recarregar(); } catch (e) { SFX.toast(SFX.msgErro(e), "erro"); } } } }) : null)))));
      }
      desenha();
    }

    function modalDespesa(d) {
      const cat = h("select", null, Object.keys(CATS).map((k) => h("option", { value: k, text: CATS[k] }))); cat.value = d ? d.categoria : "outros";
      const desc = h("input", { type: "text", maxlength: 120, value: d ? d.descricao : "", placeholder: "Ex.: Faxina pós-festa" });
      const valor = h("input", { type: "text", inputmode: "decimal", value: d ? String(d.valor).replace(".", ",") : "", placeholder: "0,00" });
      const data = h("input", { type: "date", value: d ? d.data : SFX.hoje() });
      const forn = h("input", { type: "text", maxlength: 80, value: d && d.fornecedor || "" });
      const forma = h("select", null, h("option", { value: "", text: "—" }), optsForma()); forma.value = d && d.forma_pagamento || "";
      const pago = h("input", { type: "checkbox", checked: d ? !!d.pago : true });
      const arq = h("input", { type: "file", accept: "image/*,application/pdf" });
      SFX.modal({ titulo: d ? "Editar despesa" : "Nova despesa", corpo: h("div", { class: "sfx-form duas" },
        SFX.campo("Categoria", cat), SFX.campo("Valor (R$)", valor), h("div", { class: "cheio" }, SFX.campo("Descrição", desc)), SFX.campo("Data", data), SFX.campo("Fornecedor", forn), SFX.campo("Forma de pagamento", forma),
        h("label", { class: "sfx-linha-check" }, pago, h("span", { text: "Já foi paga" })),
        h("div", { class: "cheio" }, SFX.campo("Comprovante (foto ou PDF)", arq, d && d.comprovante_path ? "Já há um comprovante; enviar outro substitui." : "Opcional."))),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Salvar", tipo: "primary", fn: async () => {
          const v = SFX.parseValor(valor.value);
          if (!desc.value.trim()) throw new Error("Descreva a despesa.");
          if (!(v > 0)) throw new Error("Informe um valor maior que zero.");
          if (!data.value) throw new Error("Informe a data.");
          if (arq.files && arq.files[0] && arq.files[0].type === "application/pdf") SFX.validarTamanho(arq.files[0], SFX.limiteMB.comprovante);
          const row = { categoria: cat.value, descricao: desc.value.trim(), valor: v, data: data.value, pago: pago.checked, forma_pagamento: forma.value || null, fornecedor: forn.value.trim() || null };
          let salvo = d ? await F.salvarDespesa(d.id, row) : await F.criarDespesa(row);
          if (arq.files && arq.files[0]) {
            try { const path = await (F.comprovanteDespesa || F.comprovante)(SFX.validarTamanho(await SFX.reduzirImagem(arq.files[0]), SFX.limiteMB.comprovante), salvo.id); await F.salvarDespesa(salvo.id, { comprovante_path: path }); }
            catch (e) { SFX.toast("Despesa salva, mas o comprovante não foi enviado: " + SFX.msgErro(e), "erro"); }
          }
          SFX.toast("Despesa salva."); recarregar();
        } }] });
    }

    /* ---------------- ABA FLUXO DE CAIXA ---------------- */
    async function abaCaixa() {
      area.appendChild(SFX.carregando());
      const fluxo = ((await F.fluxoCaixa()) || []).slice().sort((a, b) => String(a.mes).localeCompare(String(b.mes)));
      SFX.limpar(area);
      if (!fluxo.length) return area.appendChild(SFX.vazio("Ainda não há movimentação para mostrar."));
      const ult = fluxo.slice(-8), n = (k) => Number(k) || 0;
      const tot = fluxo.reduce((t, r) => ({ e: t.e + n(r.entradas), s: t.s + n(r.saidas), a: t.a + n(r.a_receber) }), { e: 0, s: 0, a: 0 });
      area.appendChild(h("div", { class: "sfx-cards" }, stat("Entradas (total)", tot.e, "ok"), stat("Saídas (total)", tot.s), stat("Saldo (total)", tot.e - tot.s, tot.e - tot.s < 0 ? "bad" : "ok"), stat("Ainda a receber", tot.a, "warn")));
      area.appendChild(h("div", { class: "sfx-painel" }, h("h3", { text: "Entradas e saídas por mês" }), SFX.barras(ult.map((r) => ({ rotulo: SFX.mesCurto(r.mes), a: n(r.entradas), b: n(r.saidas) })), "Entradas", "Saídas"),
        h("div", { class: "sfx-legenda" }, h("span", null, h("i", { style: "background:#5fcf8d" }), "Entradas"), h("span", null, h("i", { style: "background:#e0677b" }), "Saídas"))));
      area.appendChild(h("div", { class: "sfx-rolagem" }, h("table", { class: "sfx-tabela" },
        h("thead", null, h("tr", null, h("th", { text: "Mês" }), ["Entradas", "Saídas", "Saldo", "A receber"].map((t) => h("th", { class: "num", text: t })))),
        h("tbody", null, fluxo.slice().reverse().map((r) => { const s = n(r.entradas) - n(r.saidas); return h("tr", null, h("td", { text: SFX.mesCurto(r.mes) }), h("td", { class: "num", text: SFX.brl(r.entradas) }), h("td", { class: "num", text: SFX.brl(r.saidas) }), h("td", { class: "num " + (s < 0 ? "neg" : "pos"), text: SFX.brl(r.saldo != null ? r.saldo : s) }), h("td", { class: "num", text: SFX.brl(r.a_receber) })); })))));
      area.appendChild(h("div", { class: "sfx-acoes" }, SFX.btn("Baixar planilha (CSV)", { onclick: () => SFX.baixarCSV("fluxo-de-caixa", fluxo) })));
    }

    /* ---------------- navegação interna ---------------- */
    const ABAS = [{ id: "resumo", t: "Resumo" }, { id: "cobrancas", t: "Cobranças" }, { id: "despesas", t: "Despesas" }, { id: "caixa", t: "Fluxo de caixa" }];
    const abasEl = SFX.abas(ABAS, S.aba, (id) => { S.aba = id; mostrar(id); });
    function trocarAba(id) {
      S.aba = id; Array.prototype.forEach.call(abasEl.children, (b, i) => { const on = ABAS[i].id === id; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
      mostrar(id);
    }
    let token = 0;
    async function mostrar(id) {
      const meu = ++token; SFX.limpar(area);
      try {
        if (id === "resumo") await abaResumo(); else if (id === "cobrancas") await abaCobrancas(); else if (id === "despesas") await abaDespesas(); else await abaCaixa();
      } catch (e) { if (meu === token) { SFX.limpar(area); area.appendChild(SFX.erroBox(e, () => mostrar(id))); } }
    }

    corpo.appendChild(abasEl); corpo.appendChild(area);
    corpo.appendChild(h("p", { class: "sfx-sub fin-nota", text: "Atrasado = vencido e não pago; o sistema só avisa, nunca cancela reservas sozinho." }));
    area.appendChild(SFX.carregando());
    try { await base(); } catch (e) { SFX.limpar(area); return area.appendChild(SFX.erroBox(e, () => render(el, ctx))); }
    mostrar(S.aba);
  }

  const def = { id: "financeiro", titulo: "Financeiro", icone: "financeiro", ordem: 40, papeis: ["dona", "gerente"], render: render };
  if (window.PAINEL && window.PAINEL.registrar) window.PAINEL.registrar(def);
  else console.warn("[financeiro] window.PAINEL.registrar não encontrado: carregue js/painel/core.js antes deste arquivo.");
})();
