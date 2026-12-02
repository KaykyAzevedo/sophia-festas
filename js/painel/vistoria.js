/* =========================================================
   Painel — módulo VISTORIA (dona, gerente e operacional).
   Vistoria de entrada e de saída por reserva, com o mesmo checklist do contrato.
   Item com problema exige descrição e foto. Gestão vê a comparação entrada × saída
   e transforma danos em cobrança. O operacional nunca vê valores nem telefone.
   Dados: ctx.db (SophiaDB ou demo) — ver supabase/API.md, seção Vistoria.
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
    const SFX = window.SFX, h = SFX.h, api = SFX.api, V = api.vistoria;
    const papel = await SFX.papel(ctx);
    if (!papel) { el.textContent = "Sem acesso."; return; }
    const gestao = SFX.eGestao(papel);
    const corpo = SFX.tela(el, "Vistoria", "Conferência da casa na entrada e na saída de cada festa.", () => ctx.renderizar && ctx.renderizar());

    const SIT = { pendente: ["Pendente", "mute"], ok: ["OK", "ok"], problema: ["Problema", "bad"], nao_se_aplica: ["Não se aplica", "mute"] };
    const VST = { em_andamento: ["Em andamento", "warn"], concluida: ["Concluída", "ok"] };
    const S = { reservas: [], insp: [], filtro: "proximas", busca: "" };
    const hoje = SFX.hoje();
    const inspDe = (bid, tipo) => S.insp.find((v) => v.booking_id === bid && v.tipo === tipo);

    async function carregarLista() {
      const [r, i] = await Promise.all([api.reservas(papel), api.inspecoes()]);
      S.reservas = (r || []).filter((b) => b.status !== "cancelada"); S.insp = i || [];
    }

    /* ---------------- lista de reservas ---------------- */
    function telaLista() {
      SFX.limpar(corpo);
      const lista = h("div", { class: "sfx-corpo" });
      const busca = h("input", { class: "sfx-busca", type: "search", placeholder: "Buscar cliente…", "aria-label": "Buscar cliente", value: S.busca, oninput: () => { S.busca = busca.value; desenha(); } });
      corpo.appendChild(h("div", { class: "sfx-barra-filtro" }, SFX.chips([{ v: "proximas", t: "Próximas festas" }, { v: "passadas", t: "Já realizadas" }], S.filtro, (v) => { S.filtro = v; desenha(); }), busca));
      corpo.appendChild(lista);
      function desenha() {
        SFX.limpar(lista);
        const q = S.busca.trim().toLowerCase();
        let l = S.reservas.filter((b) => (S.filtro === "proximas" ? b.data >= hoje : b.data < hoje) && (!q || String(b.cliente || "").toLowerCase().indexOf(q) > -1));
        l = l.sort((a, b) => (S.filtro === "proximas" ? a.data.localeCompare(b.data) : b.data.localeCompare(a.data)));
        if (!l.length) return lista.appendChild(SFX.vazio("Nenhuma festa neste filtro."));
        lista.appendChild(h("ul", { class: "sfx-lista" }, l.map((b) => {
          const badge = (tipo) => { const v = inspDe(b.id, tipo); return h("span", { class: "vis-mini" }, h("small", { text: tipo === "entrada" ? "Entrada" : "Saída" }), v ? SFX.badge(VST[v.status][0], VST[v.status][1]) : SFX.badge("Não iniciada", "mute")); };
          return h("li", { class: "sfx-item" },
            h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: b.cliente }), h("div", { class: "sfx-sub", text: SFX.dataBR(b.data) + " (" + SFX.diaSemana(b.data) + ") · " + SFX.nomeEvento(String(b.tipo_evento || "").toLowerCase()) + (b.inicio ? " · " + b.inicio + (b.fim ? "–" + b.fim : "") : "") }))),
            b.obs_operacional ? h("p", { class: "sfx-aviso", text: "Obs.: " + b.obs_operacional }) : null,
            h("div", { class: "sfx-linha" }, h("div", { class: "vis-minis" }, badge("entrada"), badge("saida")), SFX.btn("Abrir vistoria", { tipo: "primary", mini: true, onclick: () => telaReserva(b) })));
        })));
      }
      desenha();
    }

    /* ---------------- vistoria de uma reserva ---------------- */
    function telaReserva(b, abaInicial) {
      SFX.limpar(corpo);
      const area = h("div", { class: "sfx-corpo" });
      let aba = abaInicial || "entrada";
      const abas = [{ id: "entrada", t: "Entrada" }, { id: "saida", t: "Saída" }, { id: "comparar", t: "Entrada × saída" }].concat(gestao ? [{ id: "danos", t: "Danos" }] : []);
      corpo.appendChild(h("div", { class: "sfx-acoes" }, SFX.btn("← Voltar às festas", { mini: true, onclick: async () => { try { await carregarLista(); } catch (e) {} telaLista(); } })));
      corpo.appendChild(h("div", { class: "sfx-painel" }, h("div", { class: "sfx-titulo", text: b.cliente }), h("div", { class: "sfx-sub", text: SFX.dataBR(b.data) + " · " + SFX.nomeEvento(String(b.tipo_evento || "").toLowerCase()) })));
      corpo.appendChild(SFX.abas(abas, aba, (id) => { aba = id; mostrar(); }));
      corpo.appendChild(area);
      let token = 0;
      async function mostrar() {
        const meu = ++token; SFX.limpar(area); area.appendChild(SFX.carregando());
        try {
          let el2;
          if (aba === "entrada" || aba === "saida") el2 = await editor(b, aba);
          else if (aba === "comparar") el2 = await comparacao(b);
          else el2 = await danos(b);
          if (meu !== token) return; SFX.limpar(area); area.appendChild(el2);
        } catch (e) { if (meu === token) { SFX.limpar(area); area.appendChild(SFX.erroBox(e, mostrar)); } }
      }
      mostrar();
    }

    async function editor(b, tipo) {
      const nome = tipo === "entrada" ? "entrada" : "saída";
      const vs = await V.daReserva(b.id);
      let v = (vs || []).find((x) => x.tipo === tipo);
      const raiz = h("div", { class: "sfx-corpo" });
      if (!v) {
        raiz.appendChild(h("div", { class: "sfx-painel" }, h("p", { class: "sfx-texto", text: "A vistoria de " + nome + " ainda não foi iniciada. Ela abre com o checklist completo da casa (o mesmo do contrato)." }),
          SFX.btn("Iniciar vistoria de " + nome, { tipo: "primary", onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => { await V.iniciar(b.id, tipo); SFX.limpar(raiz); raiz.appendChild(await editor(b, tipo)); }) })));
        return raiz;
      }
      const itens = await V.itens(v.id);
      const resumo = h("div", { class: "sfx-painel" });
      const grupos = h("div", { class: "sfx-corpo" });
      const rodape = h("div", { class: "sfx-painel" });
      const fechada = () => v.status === "concluida";
      const pend = () => itens.filter((i) => i.situacao === "pendente").length;

      function atualizaResumo() {
        SFX.limpar(resumo);
        const feitos = itens.length - pend(), prob = itens.filter((i) => i.situacao === "problema").length, pct = itens.length ? Math.round(feitos / itens.length * 100) : 0;
        resumo.appendChild(h("div", { class: "sfx-linha" }, h("h3", { text: "Vistoria de " + nome }), SFX.badge(VST[v.status][0], VST[v.status][1])));
        resumo.appendChild(h("div", { class: "fin-prog", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100, "aria-label": "Itens conferidos" }, h("i", { style: "width:" + pct + "%" })));
        resumo.appendChild(h("div", { class: "sfx-meta" }, h("span", null, h("b", { text: feitos + " de " + itens.length }), " itens conferidos"), prob ? h("span", null, h("b", { text: String(prob) }), " com problema") : null, v.concluida_em ? h("span", { text: "concluída em " + SFX.dataHoraBR(v.concluida_em) }) : null));
        SFX.limpar(rodape);
        if (fechada()) {
          rodape.appendChild(h("p", { class: "sfx-texto", text: "Vistoria concluída e travada." + (gestao ? "" : " Se algo precisar mudar, peça à gestão para reabrir.") }));
          if (gestao) rodape.appendChild(SFX.btn("Reabrir vistoria", { onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => { await V.reabrir(v.id); v.status = "em_andamento"; v.concluida_em = null; redesenha(); SFX.toast("Vistoria reaberta."); }) }));
        } else {
          const n = pend();
          rodape.appendChild(h("p", { class: n ? "sfx-aviso" : "sfx-texto", text: n ? "Faltam " + n + " item(ns) para marcar antes de concluir." : "Tudo conferido. Pode concluir a vistoria." }));
          rodape.appendChild(SFX.btn("Concluir vistoria", { tipo: "primary", attrs: n ? { disabled: true } : {}, onclick: async (ev) => {
            const btn = ev.currentTarget;
            if (!(await SFX.confirmar("Concluir a vistoria de " + nome + "?", "Depois de concluída, ela fica travada" + (gestao ? " (você pode reabrir)." : " e só a gestão consegue reabrir."), { sim: "Concluir" }))) return;
            SFX.tarefa(btn, async () => { await V.concluir(v.id); v.status = "concluida"; v.concluida_em = new Date().toISOString(); redesenha(); SFX.toast("Vistoria concluída."); });
          } }));
        }
      }
      function redesenha() {
        atualizaResumo(); SFX.limpar(grupos);
        const porGrupo = {}; itens.forEach((i) => (porGrupo[i.grupo] = porGrupo[i.grupo] || []).push(i));
        Object.keys(porGrupo).forEach((g) => {
          const l = porGrupo[g], feitos = l.filter((i) => i.situacao !== "pendente").length;
          grupos.appendChild(h("section", { class: "vis-grupo" },
            h("div", { class: "sfx-linha" }, h("h3", { class: "sfx-secao", text: g }), h("span", { class: "sfx-sub", text: feitos + "/" + l.length })),
            !fechada() && feitos < l.length ? SFX.btn("Marcar pendentes de “" + g + "” como OK", { mini: true, onclick: async (ev) => {
              const btn = ev.currentTarget;
              if (!(await SFX.confirmar("Marcar tudo como OK?", "Os itens ainda pendentes de “" + g + "” ficam como OK. Confira antes de confirmar.", { sim: "Marcar como OK" }))) return;
              SFX.tarefa(btn, async () => { for (const i of l.filter((x) => x.situacao === "pendente")) { const r = await V.marcarItem(i.id, { situacao: "ok", descricao: null, fotos: [] }); Object.assign(i, { situacao: r.situacao, descricao: r.descricao, fotos: r.fotos || [] }); } redesenha(); });
            } }) : null,
            h("ul", { class: "sfx-lista" }, l.map((i) => h("li", null, cartao(i))))));
        });
      }

      function cartao(i) {
        const box = h("div", { class: "sfx-item vis-item " + i.situacao });
        let editando = i.situacao === "problema" && !i.descricao;   // problema recém-escolhido, ainda sem texto
        const salvar = async (sit, desc, fotos) => { const r = await V.marcarItem(i.id, { situacao: sit, descricao: desc || null, fotos: fotos || [] }); Object.assign(i, { situacao: r.situacao, descricao: r.descricao, fotos: r.fotos || [] }); editando = false; redesenha(); };
        function desenha() {
          SFX.limpar(box); box.className = "sfx-item vis-item " + i.situacao;
          box.appendChild(h("div", { class: "sfx-linha" }, h("span", { class: "sfx-titulo", text: i.item }), SFX.badge(SIT[i.situacao][0], SIT[i.situacao][1])));
          if (!fechada()) {
            const botao = (sit, rot, cls) => h("button", { type: "button", class: "vis-op " + cls + (i.situacao === sit || (sit === "problema" && editando) ? " on" : ""), text: rot, "aria-pressed": i.situacao === sit ? "true" : "false", onclick: (ev) => {
              if (sit === "problema") { editando = true; desenha(); return; }
              if (i.situacao === sit) return;
              SFX.tarefa(ev.currentTarget, () => salvar(sit, null, []));
            } });
            box.appendChild(h("div", { class: "vis-ops", role: "group", "aria-label": "Situação de " + i.item }, botao("ok", "OK", "ok"), botao("problema", "Problema", "bad"), botao("nao_se_aplica", "N/A", "na")));
          }
          if (editando && !fechada()) {
            const desc = h("textarea", { maxlength: 400, placeholder: "O que aconteceu? Ex.: encosto quebrado, mancha na parede…", "aria-label": "Descrição do problema em " + i.item }); desc.value = i.descricao || "";
            const picker = SFX.fotos({ maxMB: SFX.limiteMB.vistoria, max: 5, ja: i.fotos || [], enviar: (f) => V.foto(f, v.id), urlDe: (p) => V.fotoUrl(p) });
            box.appendChild(h("div", { class: "vis-prob" }, SFX.campo("Descrição do problema (obrigatória)", desc), h("div", { class: "sfx-campo" }, h("label", { text: "Fotos (pelo menos 1)" }), picker.el),
              h("div", { class: "sfx-acoes" }, SFX.btn("Salvar problema", { tipo: "primary", onclick: (ev) => {
                const d = desc.value.trim();
                if (!d) return SFX.toast("Descreva o problema.", "erro");
                if (picker.ocupado()) return SFX.toast("Aguarde o envio da foto terminar.", "erro");
                if (!picker.valor().length) return SFX.toast("Tire pelo menos uma foto do problema.", "erro");
                SFX.tarefa(ev.currentTarget, () => salvar("problema", d, picker.valor()));
              } }), SFX.btn("Cancelar", { onclick: () => { editando = false; if (i.situacao === "problema" && !i.descricao) i.situacao = "pendente"; desenha(); } }))));
          } else if (i.situacao === "problema") {
            box.appendChild(h("p", { class: "sfx-texto", text: i.descricao || "" }));
            if ((i.fotos || []).length) box.appendChild(SFX.fotos({ ja: i.fotos, editavel: false, urlDe: (p) => V.fotoUrl(p) }).el);
            if (!fechada()) box.appendChild(h("div", { class: "sfx-acoes" }, SFX.btn("Editar problema", { mini: true, onclick: () => { editando = true; desenha(); } })));
          }
        }
        desenha(); return box;
      }

      redesenha();
      raiz.appendChild(resumo); raiz.appendChild(grupos); raiz.appendChild(rodape);
      return raiz;
    }

    /* ---------------- comparação entrada × saída ---------------- */
    async function comparacao(b) {
      const rows = (await V.comparacao(b.id)) || [], raiz = h("div", { class: "sfx-corpo" });
      if (!rows.length) { raiz.appendChild(SFX.vazio("A comparação aparece quando existir a vistoria de saída.")); return raiz; }
      const novos = rows.filter((r) => r.novo_problema), outros = rows.filter((r) => !r.novo_problema && (r.situacao_entrada === "problema" || r.situacao_saida === "problema"));
      const iguais = rows.length - novos.length - outros.length;
      raiz.appendChild(h("div", { class: "sfx-cards" }, h("div", { class: "sfx-stat " + (novos.length ? "bad" : "ok") }, h("small", { text: "Novos problemas" }), h("b", { text: String(novos.length) })), h("div", { class: "sfx-stat" }, h("small", { text: "Itens sem mudança" }), h("b", { text: String(iguais) }))));
      const linha = (r) => h("li", { class: "sfx-item" + (r.novo_problema ? " atraso" : "") },
        h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: r.item }), h("div", { class: "sfx-sub", text: r.grupo })), r.novo_problema ? SFX.badge("Novo problema", "bad") : null),
        h("div", { class: "vis-comp" }, h("div", null, h("small", { text: "Entrada" }), SFX.badge((SIT[r.situacao_entrada] || ["—", "mute"])[0], (SIT[r.situacao_entrada] || ["", "mute"])[1]), r.descricao_entrada ? h("p", { class: "sfx-sub", text: r.descricao_entrada }) : null, (r.fotos_entrada || []).length ? SFX.fotos({ ja: r.fotos_entrada, editavel: false, urlDe: (p) => V.fotoUrl(p) }).el : null),
          h("div", null, h("small", { text: "Saída" }), SFX.badge((SIT[r.situacao_saida] || ["—", "mute"])[0], (SIT[r.situacao_saida] || ["", "mute"])[1]), r.descricao_saida ? h("p", { class: "sfx-sub", text: r.descricao_saida }) : null, (r.fotos_saida || []).length ? SFX.fotos({ ja: r.fotos_saida, editavel: false, urlDe: (p) => V.fotoUrl(p) }).el : null)));
      const lista = novos.concat(outros);
      raiz.appendChild(lista.length ? h("ul", { class: "sfx-lista" }, lista.map(linha)) : SFX.vazio("Nenhuma diferença com problema entre a entrada e a saída."));
      return raiz;
    }

    /* ---------------- danos → cobrança (gestão) ---------------- */
    async function danos(b) {
      const raiz = h("div", { class: "sfx-corpo" });
      if (!gestao) return raiz.appendChild(SFX.vazio("Sem acesso.")), raiz;
      const lista = (await V.danos(b.id)) || [];
      const saida = inspDe(b.id, "saida") || ((await V.daReserva(b.id)) || []).find((x) => x.tipo === "saida");
      raiz.appendChild(h("div", { class: "sfx-painel" }, h("p", { class: "sfx-texto", text: "Itens com problema na saída que não tinham problema na entrada viram “dano”. Defina o valor do conserto e cobre: vira uma cobrança no Financeiro, sem digitar de novo." }),
        h("div", { class: "sfx-acoes" }, SFX.btn("Gerar danos da vistoria", { tipo: "primary", onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => {
          if (!saida || saida.status !== "concluida") { if (!(await SFX.confirmar("Vistoria de saída não concluída", "A vistoria de saída ainda não foi concluída; os danos podem mudar. Gerar mesmo assim?", { sim: "Gerar mesmo assim" }))) return; }
          const n = await V.gerarDanos(b.id); SFX.toast(n ? n + " dano(s) registrado(s)." : "Nenhum dano novo encontrado."); telaReserva(b, "danos");
        }) }))));
      if (!lista.length) { raiz.appendChild(SFX.vazio("Nenhum dano registrado para esta festa.")); return raiz; }
      const STD = { registrado: ["A cobrar", "warn"], cobrado: ["Cobrado", "ok"], abonado: ["Abonado", "mute"], cancelado: ["Cancelado", "mute"] };
      raiz.appendChild(h("ul", { class: "sfx-lista" }, lista.map((d) => h("li", { class: "sfx-item" },
        h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: d.item }), h("div", { class: "sfx-sub", text: d.grupo })), h("div", { class: "fin-dir" }, h("span", { class: "sfx-valor", text: SFX.brl(d.valor_conserto) }), SFX.badge(STD[d.status][0], STD[d.status][1]))),
        d.descricao ? h("p", { class: "sfx-texto", text: d.descricao }) : null,
        (d.fotos || []).length ? SFX.fotos({ ja: d.fotos, editavel: false, urlDe: (p) => V.fotoUrl(p) }).el : null,
        d.status === "cobrado" ? h("p", { class: "sfx-sub", text: "Virou cobrança no Financeiro (tipo dano)." }) : null,
        d.status === "abonado" ? h("p", { class: "sfx-sub", text: "Motivo do abono: " + (d.motivo_abono || "—") }) : null,
        d.status === "registrado" ? h("div", { class: "sfx-acoes" }, SFX.btn("Cobrar do cliente", { tipo: "primary", mini: true, onclick: () => modalCobrar(b, d) }), SFX.btn("Abonar", { mini: true, onclick: () => modalAbonar(b, d) })) : null))));
      return raiz;
    }
    function modalCobrar(b, d) {
      const valor = h("input", { type: "text", inputmode: "decimal", value: d.valor_conserto ? String(d.valor_conserto).replace(".", ",") : "", placeholder: "0,00" });
      const venc = h("input", { type: "date", value: SFX.addDias(SFX.hoje(), 7) });
      SFX.modal({ titulo: "Cobrar dano: " + d.item, corpo: h("div", { class: "sfx-form duas" }, SFX.campo("Valor do conserto (R$)", valor), SFX.campo("Vencimento", venc)),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Criar cobrança", tipo: "primary", fn: async () => {
          const v = SFX.parseValor(valor.value); if (!(v > 0)) throw new Error("Informe o valor do conserto.");
          await V.cobrarDano(d.id, v, venc.value || null); SFX.toast("Cobrança criada no Financeiro."); telaReserva(b, "danos");
        } }] });
    }
    function modalAbonar(b, d) {
      const motivo = h("textarea", { maxlength: 300, placeholder: "Ex.: desgaste normal, já estava danificado…" });
      SFX.modal({ titulo: "Abonar dano: " + d.item, corpo: h("div", { class: "sfx-form" }, h("p", { class: "sfx-texto", text: "O dano não será cobrado do cliente. O motivo fica registrado." }), SFX.campo("Motivo", motivo)),
        acoes: [{ t: "Cancelar", tipo: "ghost" }, { t: "Abonar", tipo: "primary", fn: async () => {
          if (!motivo.value.trim()) throw new Error("Informe o motivo do abono.");
          await V.abonarDano(d.id, motivo.value.trim()); SFX.toast("Dano abonado."); telaReserva(b, "danos");
        } }] });
    }

    corpo.appendChild(SFX.carregando());
    try {
      await carregarLista(); telaLista();
      const alvo = ctx.params && ctx.params.reserva && S.reservas.find((r) => r.id === ctx.params.reserva);
      if (alvo) telaReserva(alvo);
    } catch (e) { SFX.limpar(corpo); corpo.appendChild(SFX.erroBox(e, () => ctx.renderizar && ctx.renderizar())); }
  }

  if (window.PAINEL && window.PAINEL.registrar) window.PAINEL.registrar({ id: "vistoria", titulo: "Vistoria", icone: "vistoria", papeis: ["dona", "gerente", "operacional"], ordem: 50, render: render });
  else console.warn("[vistoria] window.PAINEL.registrar não encontrado: carregue js/painel/core.js antes.");
})();
