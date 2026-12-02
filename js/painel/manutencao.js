/* =========================================================
   Painel — módulo MANUTENÇÃO (dona, gerente e operacional).
   Chamados (o que quebrou, prioridade, responsável, fotos), histórico e itens da casa.
   Operacional abre e acompanha até "em andamento"; encerrar com custo é da gestão
   (o custo pode virar despesa no Financeiro). Custos e valores nunca aparecem ao operacional.
   Dados: ctx.db (SophiaDB ou demo) — ver supabase/API.md, seção Manutenção.
   ========================================================= */
(function () {
  const cs = document.currentScript;
  const BASE = cs && cs.src ? cs.src.replace(/[^/]*$/, "") : "js/painel/";
  function carregar() {
    if (window.SFX) return Promise.resolve();
    if (!window.__sfxCarga) window.__sfxCarga = new Promise((ok, falha) => {
      const s = document.createElement("script"); s.src = BASE + "gestao-comum.js"; s.onload = ok;
      s.onerror = () => falha(new Error("Não foi possível carregar gestao-comum.js")); document.head.appendChild(s);
    });
    return window.__sfxCarga;
  }

  async function render(el, ctx) {
    try { await carregar(); await window.SFX.pronto(ctx); } catch (e) { el.textContent = "Não foi possível abrir o módulo: " + e.message; return; }
    const SFX = window.SFX, h = SFX.h, api = SFX.api, M = api.manutencao;
    const papel = await SFX.papel(ctx);
    if (!papel) { el.textContent = "Sem acesso."; return; }
    const gestao = SFX.eGestao(papel);
    const corpo = SFX.tela(el, "Manutenção", "Chamados de conserto, histórico e itens da casa.", () => ctx.renderizar && ctx.renderizar());

    const PRI = { urgente: ["Urgente", "bad", 0], alta: ["Alta", "warn", 1], media: ["Média", "info", 2], baixa: ["Baixa", "mute", 3] };
    const STT = { aberto: ["Aberto", "warn"], em_andamento: ["Em andamento", "info"], concluido: ["Concluído", "ok"], cancelado: ["Cancelado", "mute"] };
    const S = { aba: "abertos", prioridade: "todas", tickets: [], casa: [], custos: {} };

    async function carregarDados() {
      const [t, casa, custos] = await Promise.all([M.listar(), api.vistoria.itensDaCasa().catch(() => []), gestao ? M.custos().catch(() => []) : Promise.resolve([])]);
      S.tickets = t || []; S.casa = casa || []; S.custos = {};
      (custos || []).forEach((c) => { S.custos[c.ticket_id] = (S.custos[c.ticket_id] || 0) + Number(c.custo || 0); });
    }
    const nomeCasa = (id) => (S.casa.find((c) => c.id === id) || {}).nome;
    const editavelOperacional = (t) => t.status === "aberto" || t.status === "em_andamento";
    const area = h("div", { class: "sfx-corpo" });

    async function recarregar() { try { await carregarDados(); } catch (e) {} mostrar(S.aba); }

    /* ---------------- chamados ---------------- */
    function cartao(t) {
      const pri = PRI[t.prioridade] || PRI.media, st = STT[t.status] || STT.aberto;
      const acoes = h("div", { class: "sfx-acoes" });
      if (t.status === "aberto") acoes.appendChild(SFX.btn("Iniciar atendimento", { tipo: "primary", mini: true, onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => { await M.atualizar(t.id, { status: "em_andamento" }); SFX.toast("Chamado em andamento."); recarregar(); }) }));
      if (editavelOperacional(t) || gestao) acoes.appendChild(SFX.btn("Editar", { mini: true, onclick: () => modalChamado(t) }));
      if (gestao && editavelOperacional(t)) {
        acoes.appendChild(SFX.btn("Concluir", { tipo: "ok", mini: true, onclick: () => modalConcluir(t) }));
        acoes.appendChild(SFX.btn("Cancelar chamado", { tipo: "danger", mini: true, onclick: async (ev) => { const b = ev.currentTarget; if (await SFX.confirmar("Cancelar este chamado?", "“" + t.titulo + "” sai da lista de abertos e fica no histórico como cancelado.", { sim: "Cancelar chamado", perigo: true, nao: "Voltar" })) SFX.tarefa(b, async () => { await M.atualizar(t.id, { status: "cancelado" }); recarregar(); }); } }));
      }
      return h("li", { class: "sfx-item man-" + t.prioridade },
        h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: t.titulo }), h("div", { class: "sfx-sub", text: [t.local_item || nomeCasa(t.house_item_id), "aberto " + SFX.dataBR(String(t.aberto_em).slice(0, 10))].filter(Boolean).join(" · ") })), h("div", { class: "man-badges" }, SFX.badge(pri[0], pri[1]), SFX.badge(st[0], st[1]))),
        t.descricao ? h("p", { class: "sfx-texto", text: t.descricao }) : null,
        h("div", { class: "sfx-meta" }, t.responsavel_nome ? h("span", null, "Responsável: ", h("b", { text: t.responsavel_nome })) : null, t.concluido_em ? h("span", null, "Concluído em ", h("b", { text: SFX.dataBR(String(t.concluido_em).slice(0, 10)) })) : null, gestao && S.custos[t.id] ? h("span", null, "Custo: ", h("b", { text: SFX.brl(S.custos[t.id]) })) : null),
        (t.fotos || []).length ? SFX.fotos({ ja: t.fotos, editavel: false, urlDe: (p) => api.signedUrl("vistorias", p) }).el : null,
        acoes.children.length ? acoes : null);
    }

    function abaChamados(historico) {
      SFX.limpar(area);
      const abertos = S.tickets.filter((t) => (historico ? t.status === "concluido" || t.status === "cancelado" : editavelOperacional(t)));
      if (!historico) {
        const urg = abertos.filter((t) => t.prioridade === "urgente").length;
        area.appendChild(h("div", { class: "sfx-barra-filtro" }, SFX.chips([{ v: "todas", t: "Todas" }, { v: "urgente", t: "Urgente" }, { v: "alta", t: "Alta" }, { v: "media", t: "Média" }, { v: "baixa", t: "Baixa" }], S.prioridade, (v) => { S.prioridade = v; desenha(); }),
          SFX.btn("+ Novo chamado", { tipo: "primary", onclick: () => modalChamado() })));
        if (urg) area.appendChild(h("p", { class: "sfx-aviso", text: urg + " chamado(s) urgente(s) em aberto." }));
      }
      const lista = h("div", null); area.appendChild(lista);
      function desenha() {
        SFX.limpar(lista);
        let l = abertos.filter((t) => historico || S.prioridade === "todas" || t.prioridade === S.prioridade);
        l = l.sort((a, b) => historico ? String(b.concluido_em || b.aberto_em).localeCompare(String(a.concluido_em || a.aberto_em)) : (PRI[a.prioridade] || PRI.media)[2] - (PRI[b.prioridade] || PRI.media)[2] || String(a.aberto_em).localeCompare(String(b.aberto_em)));
        lista.appendChild(l.length ? h("ul", { class: "sfx-lista" }, l.map(cartao)) : SFX.vazio(historico ? "Nenhum chamado encerrado ainda." : "Nenhum chamado em aberto. Tudo em dia!"));
      }
      desenha();
    }

    function modalChamado(t) {
      const titulo = h("input", { type: "text", maxlength: 120, value: t ? t.titulo : "", placeholder: "Ex.: Torneira da cozinha pingando" });
      const desc = h("textarea", { maxlength: 600, placeholder: "O que está acontecendo? Desde quando?" }); desc.value = t && t.descricao || "";
      const item = h("select", null, h("option", { value: "", text: "— nenhum item específico —" }),
        Object.keys(S.casa.reduce((o, c) => ((o[c.grupo] = 1), o), {})).map((g) => h("optgroup", { label: g }, S.casa.filter((c) => c.grupo === g && c.ativo !== false).map((c) => h("option", { value: c.id, text: c.nome })))));
      item.value = t && t.house_item_id || "";
      const local = h("input", { type: "text", maxlength: 80, value: t && t.local_item || "", placeholder: "Ex.: banheiro de cima" });
      const pri = h("select", null, Object.keys(PRI).map((k) => h("option", { value: k, text: PRI[k][0] }))); pri.value = t ? t.prioridade : "media";
      const resp = h("input", { type: "text", maxlength: 80, value: t && t.responsavel_nome || "", placeholder: "Quem vai resolver?" });
      const fotos = SFX.fotos({ maxMB: SFX.limiteMB.vistoria, max: 5, ja: t ? t.fotos : [], urlDe: (p) => api.signedUrl("vistorias", p), enviar: t ? (f) => M.foto(f, t.id) : null });
      SFX.modal({ titulo: t ? "Editar chamado" : "Novo chamado", corpo: h("div", { class: "sfx-form duas" },
        h("div", { class: "cheio" }, SFX.campo("O que quebrou? (título)", titulo)), h("div", { class: "cheio" }, SFX.campo("Detalhes", desc)),
        SFX.campo("Item da casa", item), SFX.campo("Local", local), SFX.campo("Prioridade", pri), SFX.campo("Responsável", resp),
        h("div", { class: "cheio sfx-campo" }, h("label", { text: "Fotos" }), fotos.el)),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: t ? "Salvar" : "Abrir chamado", tipo: "primary", fn: async () => {
          if (!titulo.value.trim()) throw new Error("Informe o título do chamado.");
          if (fotos.ocupado()) throw new Error("Aguarde o envio da foto terminar.");
          const row = { titulo: titulo.value.trim(), descricao: desc.value.trim() || null, house_item_id: item.value || null, local_item: local.value.trim() || (item.value ? nomeCasa(item.value) : null), prioridade: pri.value, responsavel_nome: resp.value.trim() || null };
          if (t) { row.fotos = fotos.valor(); await M.atualizar(t.id, row); }
          else {
            const novo = await M.criar(row);
            if (fotos.pendentes().length) {   // a foto precisa do id do chamado para ir ao lugar certo
              try { const paths = await fotos.subir((f) => M.foto(f, novo.id)); await M.atualizar(novo.id, { fotos: paths }); }
              catch (e) { SFX.toast("Chamado aberto, mas as fotos não foram enviadas: " + SFX.msgErro(e), "erro"); }
            }
          }
          SFX.toast(t ? "Chamado atualizado." : "Chamado aberto."); recarregar();
        } }] });
    }

    function modalConcluir(t) {
      const custo = h("input", { type: "text", inputmode: "decimal", placeholder: "0,00 (deixe vazio se não teve custo)" });
      const lancar = h("input", { type: "checkbox", checked: true });
      SFX.modal({ titulo: "Concluir chamado", corpo: h("div", { class: "sfx-form" }, h("p", { class: "sfx-texto", text: "“" + t.titulo + "”" }), SFX.campo("Custo do conserto (R$)", custo),
        h("label", { class: "sfx-linha-check" }, lancar, h("span", { text: "Lançar este custo como despesa de manutenção no Financeiro" }))),
        acoes: [{ t: "Voltar", tipo: "ghost" }, { t: "Concluir chamado", tipo: "primary", fn: async () => {
          let v = null; if (custo.value.trim()) { v = SFX.parseValor(custo.value); if (!(v >= 0)) throw new Error("Valor do custo inválido."); }
          await M.concluir(t.id, v, !!(v > 0 && lancar.checked)); SFX.toast("Chamado concluído."); recarregar();
        } }] });
    }

    /* ---------------- itens da casa ---------------- */
    async function abaCasa() {
      SFX.limpar(area);
      if (!S.casa.length) return area.appendChild(SFX.vazio("A lista de itens da casa ainda está vazia."));
      let rep = {};
      if (gestao) { try { (await api.valoresReposicao()).forEach((r) => { rep[r.house_item_id] = Number(r.valor_reposicao); }); } catch (e) {} }
      const cont = {}; S.tickets.forEach((t) => { if (t.house_item_id) (cont[t.house_item_id] = cont[t.house_item_id] || []).push(t); });
      const grupos = {}; S.casa.filter((c) => c.ativo !== false).forEach((c) => (grupos[c.grupo] = grupos[c.grupo] || []).push(c));
      area.appendChild(h("p", { class: "sfx-sub", text: "Os mesmos itens do checklist de vistoria. Toque em um item para ver o histórico de chamados." }));
      Object.keys(grupos).forEach((g) => {
        area.appendChild(h("h3", { class: "sfx-secao", text: g }));
        area.appendChild(h("ul", { class: "sfx-lista" }, grupos[g].map((c) => {
          const l = cont[c.id] || [], ab = l.filter(editavelOperacional).length;
          return h("li", { class: "sfx-item" }, h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: c.nome }), h("div", { class: "sfx-sub", text: l.length ? l.length + " chamado(s) no histórico" : "sem chamados" })),
            h("div", { class: "man-badges" }, ab ? SFX.badge(ab + " aberto(s)", "warn") : null, gestao && rep[c.id] ? SFX.badge("reposição " + SFX.brl(rep[c.id]), "mute") : null, l.length ? SFX.btn("Histórico", { mini: true, onclick: () => historicoItem(c, l) }) : null)));
        })));
      });
    }
    function historicoItem(c, l) {
      SFX.modal({ titulo: "Histórico — " + c.nome, corpo: h("ul", { class: "sfx-lista" }, l.slice().sort((a, b) => String(b.aberto_em).localeCompare(String(a.aberto_em))).map((t) => h("li", { class: "sfx-item" },
        h("div", { class: "sfx-linha" }, h("span", { class: "sfx-titulo", text: t.titulo }), SFX.badge(STT[t.status][0], STT[t.status][1])), h("div", { class: "sfx-sub", text: SFX.dataBR(String(t.aberto_em).slice(0, 10)) + (t.concluido_em ? " → " + SFX.dataBR(String(t.concluido_em).slice(0, 10)) : "") + (gestao && S.custos[t.id] ? " · " + SFX.brl(S.custos[t.id]) : "") }))))
        , acoes: [{ t: "Fechar", tipo: "ghost" }] });
    }

    /* ---------------- navegação ---------------- */
    const ABAS = [{ id: "abertos", t: "Em aberto" }, { id: "historico", t: "Histórico" }, { id: "casa", t: "Itens da casa" }];
    async function mostrar(id) { S.aba = id; if (id === "abertos") abaChamados(false); else if (id === "historico") abaChamados(true); else await abaCasa(); }
    corpo.appendChild(SFX.abas(ABAS, S.aba, (id) => mostrar(id)));
    corpo.appendChild(area);
    area.appendChild(SFX.carregando());
    try { await carregarDados(); await mostrar("abertos"); } catch (e) { SFX.limpar(area); area.appendChild(SFX.erroBox(e, () => ctx.renderizar && ctx.renderizar())); }
  }

  if (window.PAINEL && window.PAINEL.registrar) window.PAINEL.registrar({ id: "manutencao", titulo: "Manutenção", icone: "manutencao", papeis: ["dona", "gerente", "operacional"], ordem: 55, render: render });
  else console.warn("[manutencao] window.PAINEL.registrar não encontrado: carregue js/painel/core.js antes.");
})();
