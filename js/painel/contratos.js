/* =========================================================
   Painel — módulo CONTRATOS (dona e gerente).
   Lista por reserva com status (não enviado / enviado / assinado), gera e renova o
   link de assinatura, envia pelo WhatsApp e abre o PDF assinado (imutável).
   O token do contrato só aparece dentro do link de assinatura, nunca solto na tela.
   Dados: ctx.db (SophiaDB ou demo) — ver supabase/API.md, seção Contratos.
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
    const SFX = window.SFX, h = SFX.h, api = SFX.api, C = api.contratos;
    const papel = await SFX.papel(ctx);
    const corpo = SFX.tela(el, "Contratos", "Termo de locação por reserva: envio, assinatura e PDF.", () => ctx.renderizar && ctx.renderizar());
    if (!SFX.eGestao(papel)) return SFX.semAcesso(corpo);

    const ST = { nao_enviado: ["Não enviado", "warn"], enviado: ["Aguardando assinatura", "info"], assinado: ["Assinado", "ok"], cancelado: ["Cancelado", "mute"] };
    const S = { filtro: "todos", busca: "", reservas: [] };
    const lista = h("div", { class: "sfx-corpo" });
    const primeiro = (n) => String(n || "").trim().split(/\s+/)[0];
    const eventoTxt = (b) => SFX.nomeEvento(String(b.tipo_evento || "").toLowerCase());

    async function carregarReservas() { S.reservas = (await api.reservas(papel)).filter((b) => b.status !== "cancelada"); }

    function desenha() {
      SFX.limpar(lista);
      const q = S.busca.trim().toLowerCase();
      const l = S.reservas.filter((b) => (S.filtro === "todos" || (b.contrato_status || "nao_enviado") === S.filtro) && (!q || String(b.cliente || "").toLowerCase().indexOf(q) > -1))
        .sort((a, b) => a.data.localeCompare(b.data));
      const falta = S.reservas.filter((b) => b.contrato_status !== "assinado" && b.data >= SFX.hoje()).length;
      if (!l.length) return lista.appendChild(SFX.vazio("Nenhuma reserva neste filtro."));
      lista.appendChild(h("p", { class: "sfx-sub", text: falta ? falta + " festa(s) futura(s) ainda sem contrato assinado." : "Todas as festas futuras têm contrato assinado." }));
      lista.appendChild(h("ul", { class: "sfx-lista" }, l.map((b) => {
        const st = ST[b.contrato_status || "nao_enviado"] || ST.nao_enviado;
        const passada = b.data < SFX.hoje();
        return h("li", { class: "sfx-item" },
          h("div", { class: "sfx-linha" }, h("div", null, h("div", { class: "sfx-titulo", text: b.cliente }), h("div", { class: "sfx-sub", text: SFX.dataBR(b.data) + " (" + SFX.diaSemana(b.data) + ") · " + eventoTxt(b) + (b.status === "pre" ? " · pré-reserva" : "") + (passada ? " · já realizada" : "") })), SFX.badge(st[0], st[1])),
          h("div", { class: "sfx-acoes" }, SFX.btn(b.contrato_status === "assinado" ? "Ver contrato" : b.contrato_status === "enviado" ? "Abrir link / acompanhar" : "Gerar contrato", { tipo: b.contrato_status === "assinado" ? "ghost" : "primary", mini: true, onclick: () => abrir(b) })));
      })));
    }

    /* ---------- janela do contrato de uma reserva ---------- */
    async function abrir(b) {
      const area = h("div", { class: "sfx-form" });
      const m = SFX.modal({ titulo: "Contrato — " + b.cliente, largo: true, corpo: area, acoes: [{ t: "Fechar", tipo: "ghost" }], aoFechar: atualizarLista });
      async function atualizar() {
        SFX.limpar(area); area.appendChild(SFX.carregando());
        let cts; try { cts = await C.daReserva(b.id); } catch (e) { SFX.limpar(area); return area.appendChild(SFX.erroBox(e, atualizar)); }
        desenhaContrato(cts || []);
      }
      const run = (btn, fn, ok) => SFX.tarefa(btn, async () => { await fn(); if (ok) SFX.toast(ok); await atualizar(); });

      function link(c) { return C.linkAssinatura(c.token); }
      function caixaLink(url) {
        const inp = h("input", { type: "text", readonly: true, value: url, "aria-label": "Link de assinatura", onfocus: () => inp.select() });
        return h("div", { class: "sfx-link-box" }, inp, SFX.btn("Copiar", { tipo: "primary", onclick: async (ev) => { try { await navigator.clipboard.writeText(url); SFX.toast("Link copiado."); } catch (e) { inp.select(); document.execCommand && document.execCommand("copy"); SFX.toast("Link copiado."); } } }));
      }

      function desenhaContrato(cts) {
        SFX.limpar(area);
        const c = cts.find((x) => x.status !== "cancelado"), antigos = cts.filter((x) => x.status === "cancelado");
        area.appendChild(h("div", { class: "sfx-meta" }, h("span", null, "Festa: ", h("b", { text: SFX.dataBR(b.data) })), h("span", null, "Tipo: ", h("b", { text: eventoTxt(b) })), b.total ? h("span", null, "Valor: ", h("b", { text: SFX.brl(b.total) })) : null));
        if (!c) {
          area.appendChild(h("p", { class: "sfx-texto", text: "Esta reserva ainda não tem contrato. Ao gerar, o texto vigente do termo é congelado para o cliente e um link de assinatura é criado (vale 30 dias)." }));
          area.appendChild(SFX.btn("Gerar contrato e link", { tipo: "primary", onclick: (ev) => run(ev.currentTarget, async () => { await C.criar(b.id); }, "Contrato gerado.") }));
        } else if (c.status === "assinado") {
          area.appendChild(h("div", { class: "sfx-painel" }, h("h3", { text: "✓ Assinado" }),
            h("div", { class: "sfx-meta" }, h("span", null, "Assinante: ", h("b", { text: c.nome_assinante || "—" })), h("span", null, "Em: ", h("b", { text: SFX.dataHoraBR(c.assinado_em) })), h("span", null, "Versão do termo: ", h("b", { text: String(c.versao_numero || 1) })), c.hash_documento ? h("span", null, "Código: ", h("b", { text: String(c.hash_documento).slice(0, 12).toUpperCase() })) : null),
            h("p", { class: "sfx-texto", text: "Contrato assinado não pode mais ser alterado nem cancelado." }),
            c.pdf_path ? h("div", { class: "sfx-acoes" }, SFX.btn("Ver PDF", { tipo: "primary", onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => { window.open(await C.pdfUrl(c.pdf_path), "_blank", "noopener"); }) }), SFX.btn("Baixar PDF", { onclick: (ev) => SFX.tarefa(ev.currentTarget, async () => { const a = h("a", { href: await C.pdfUrl(c.pdf_path), download: "contrato-" + primeiro(b.cliente).toLowerCase() + "-" + b.data + ".pdf", target: "_blank", rel: "noopener" }); document.body.appendChild(a); a.click(); a.remove(); }) }))
              : h("p", { class: "sfx-aviso", text: "O PDF ainda está sendo gerado. Feche esta janela e abra de novo em alguns instantes." })));
        } else {
          const expirado = c.token_expira_em && new Date(c.token_expira_em) < new Date();
          area.appendChild(h("div", { class: "sfx-painel" }, h("div", { class: "sfx-linha" }, h("h3", { text: ST[c.status][0] }), expirado ? SFX.badge("Link expirado", "bad") : SFX.badge("Link válido até " + SFX.dataBR(String(c.token_expira_em || "").slice(0, 10)), "info")),
            h("div", { class: "sfx-meta" }, h("span", null, "Criado: ", h("b", { text: SFX.dataHoraBR(c.criado_em) })), c.enviado_em ? h("span", null, "Enviado: ", h("b", { text: SFX.dataHoraBR(c.enviado_em) })) : null, c.visualizado_em ? h("span", null, "Cliente abriu: ", h("b", { text: SFX.dataHoraBR(c.visualizado_em) })) : null),
            expirado ? h("p", { class: "sfx-aviso", text: "O link venceu. Use “Gerar novo link” para o cliente conseguir assinar." }) : caixaLink(link(c)),
            h("div", { class: "sfx-acoes" },
              !expirado ? h("a", { class: "sfx-btn primary", target: "_blank", rel: "noopener noreferrer", href: SFX.zapLink(b.telefone, "Olá, " + primeiro(b.cliente) + "! Aqui é da Sophia Festas. Segue o link para ler e assinar o contrato da sua festa de " + SFX.dataBR(b.data) + ": " + link(c)),
                onclick: () => { if (c.status === "nao_enviado") C.marcarEnviado(c.id).then(atualizar).catch(() => {}); } }, "Enviar pelo WhatsApp") : null,
              c.status === "nao_enviado" ? SFX.btn("Marcar como enviado", { onclick: (ev) => run(ev.currentTarget, () => C.marcarEnviado(c.id), "Marcado como enviado.") }) : null,
              SFX.btn("Gerar novo link", { onclick: async (ev) => { const btn = ev.currentTarget; if (await SFX.confirmar("Gerar novo link?", "O link atual deixa de funcionar. Use se o link foi para a pessoa errada ou expirou.", { sim: "Gerar novo link" })) run(btn, () => C.renovarLink(c.id), "Novo link gerado."); } }),
              SFX.btn("Cancelar contrato", { tipo: "danger", onclick: async (ev) => { const btn = ev.currentTarget; if (await SFX.confirmar("Cancelar este contrato?", "O link de assinatura deixa de funcionar. Depois você pode gerar um contrato novo para a reserva.", { sim: "Cancelar contrato", perigo: true, nao: "Voltar" })) run(btn, () => C.cancelar(c.id), "Contrato cancelado."); } }))));
          if (SFX.demo && C.simularAssinatura) area.appendChild(h("div", { class: "sfx-painel" }, h("p", { class: "sfx-sub", text: "Somente na demonstração: faz o papel do cliente que assinou pelo link." }), SFX.btn("Simular assinatura do cliente", { mini: true, onclick: (ev) => run(ev.currentTarget, () => C.simularAssinatura(c.id), "Assinatura simulada.") })));
        }
        if (antigos.length) area.appendChild(h("p", { class: "sfx-sub", text: antigos.length + " contrato(s) cancelado(s) anteriormente nesta reserva." }));
      }
      atualizar();
    }

    async function atualizarLista() { try { await carregarReservas(); desenha(); } catch (e) {} }

    const busca = h("input", { class: "sfx-busca", type: "search", placeholder: "Buscar cliente…", "aria-label": "Buscar cliente", oninput: () => { S.busca = busca.value; desenha(); } });
    corpo.appendChild(h("div", { class: "sfx-barra-filtro" }, SFX.chips([{ v: "todos", t: "Todos" }, { v: "nao_enviado", t: "Não enviados" }, { v: "enviado", t: "Aguardando" }, { v: "assinado", t: "Assinados" }], S.filtro, (v) => { S.filtro = v; desenha(); }), busca));
    corpo.appendChild(lista);
    lista.appendChild(SFX.carregando());
    try { await carregarReservas(); desenha(); } catch (e) { SFX.limpar(lista); lista.appendChild(SFX.erroBox(e, () => ctx.renderizar && ctx.renderizar())); }
  }

  if (window.PAINEL && window.PAINEL.registrar) window.PAINEL.registrar({ id: "contratos", titulo: "Contratos", icone: "contratos", papeis: ["dona", "gerente"], ordem: 45, render: render });
  else console.warn("[contratos] window.PAINEL.registrar não encontrado: carregue js/painel/core.js antes.");
})();
