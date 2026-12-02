/* =========================================================
   Painel — módulo CLIENTES (dona e gerente).
   Lista com busca, ficha (dados, histórico de festas, pagamentos, contratos, leads), cadastro e edição.
   Dados pessoais (CPF, RG, telefone): LGPD. Só a gestão acessa; a anonimização é da dona.
   Parâmetros do hash: ?id=<cliente>  (abre a ficha)
   ========================================================= */
(function () {
  const ST_LABEL = { confirmada: "Confirmada", pre: "Pré-reserva", cancelada: "Cancelada" };
  const ST_CLASS = { confirmada: "ok", pre: "pre", cancelada: "cancel" };
  const CT_LABEL = { nao_enviado: "Contrato não enviado", enviado: "Contrato enviado", assinado: "Contrato assinado", cancelado: "Contrato cancelado" };
  const LD_LABEL = { novo: "Novo", orcamento_enviado: "Orçamento enviado", pre_reserva: "Pré-reserva", confirmada: "Confirmada", realizada: "Realizada", perdida: "Perdida" };

  function cpfValido(v) {
    const d = String(v || "").replace(/\D+/g, "");
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dig = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
    return dig(9) === Number(d[9]) && dig(10) === Number(d[10]);
  }

  PAINEL.registrar({
    id: "clientes", titulo: "Clientes", icone: "clientes", ordem: 40, papeis: ["dona", "gerente"],
    render(el, ctx) {
      const esc = ctx.esc, brl = ctx.brl;
      let lista = [], busca = "", carregado = false, timer = null, seq = 0;

      /* ----- lista ----- */
      async function carregarLista() {
        const meu = ++seq;
        const r = await ctx.tentar(() => ctx.db.clientes.listar(busca.trim()));
        if (meu !== seq) return;
        if (r.ok) { lista = r.valor || []; carregado = true; }
        desenharLista();
      }
      function cartao(c) {
        const meta = [ctx.tel(c.telefone), c.cidade].filter(Boolean).join(" · ");
        return `<button type="button" class="p-item" data-cli="${esc(c.id)}"><div class="p-avatar" aria-hidden="true">${esc((c.nome || "?").trim().charAt(0))}</div><div class="p-grow"><b>${esc(c.nome)}</b><small>${esc(meta) || "sem contato"}</small></div>` +
          `${c.anonimizado_em ? '<span class="p-badge cancel">anonimizado</span>' : ""}</button>`;
      }
      function desenharLista() {
        const foco = document.activeElement && document.activeElement.id;
        let h = `<div class="p-view-head"><div><h3>Clientes</h3><p>Cadastro e histórico de festas</p></div><div class="p-actions"><button type="button" class="p-btn primary" data-novo>+ Novo cliente</button></div></div>`;
        h += `<input class="p-search" id="cl-busca" type="search" placeholder="Buscar por nome" aria-label="Buscar cliente por nome" value="${esc(busca)}" style="margin-bottom:.8rem">`;
        h += !carregado ? ctx.skeleton(4) : lista.length ? `<div class="p-list">${lista.map(cartao).join("")}</div>` : ctx.vazio(busca ? "Nenhum cliente encontrado." : "Nenhum cliente cadastrado ainda.");
        el.innerHTML = h;
        if (foco === "cl-busca") { const i = el.querySelector("#cl-busca"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
      }

      /* ----- ficha ----- */
      async function abrirFicha(id) {
        el.innerHTML = `<div class="p-view-head"><div><button type="button" class="p-btn sm" data-voltar>← Clientes</button></div></div>${ctx.skeleton(3)}`;
        const r = await ctx.tentar(() => ctx.db.clientes.ficha(id));
        if (!r.ok || !r.valor) { if (r.ok) ctx.toast("Cliente não encontrado."); desenharLista(); return; }
        const c = r.valor;
        const kv = (k, v) => (v ? `<dt>${k}</dt><dd>${v}</dd>` : "");
        const end = [c.endereco && c.endereco + (c.numero ? ", " + c.numero : ""), c.complemento, c.bairro, c.cidade && c.cidade + (c.uf ? "/" + c.uf : ""), c.cep].filter(Boolean).join(" · ");
        const fests = (c.bookings || []).slice().sort((a, b) => b.data.localeCompare(a.data));
        const pagos = fests.flatMap((b) => (b.payments || []).filter((p) => p.status === "pago")).reduce((s, p) => s + Number(p.valor_pago || p.valor || 0), 0);
        const abertos = fests.filter((b) => b.status !== "cancelada").flatMap((b) => (b.payments || []).filter((p) => p.status === "aberto")).reduce((s, p) => s + Number(p.valor || 0), 0);
        const zapNum = ctx.digits(c.telefone);
        let h = `<div class="p-view-head"><div><button type="button" class="p-btn sm" data-voltar>← Clientes</button><h3 style="margin-top:.5rem">${esc(c.nome)}</h3>${c.anonimizado_em ? '<p>Dados anonimizados (LGPD)</p>' : ""}</div>` +
          `<div class="p-actions">${zapNum.length >= 10 ? `<a class="p-btn sm" target="_blank" rel="noopener" href="https://wa.me/55${zapNum}">WhatsApp</a>` : ""}${c.anonimizado_em ? "" : '<button type="button" class="p-btn sm" data-editar>Editar</button>'}<button type="button" class="p-btn primary sm" data-festa>+ Nova festa</button></div></div>`;
        h += `<div class="p-stats"><div class="p-stat"><small>Festas</small><b>${fests.filter((b) => b.status !== "cancelada").length}</b><span>${fests.filter((b) => b.realizada_em).length} realizadas</span></div>` +
          `<div class="p-stat"><small>Já pago</small><b>${brl(pagos)}</b><span>em cobranças pagas</span></div><div class="p-stat${abertos ? " alert" : ""}"><small>Em aberto</small><b>${brl(abertos)}</b><span>a receber</span></div></div>`;
        h += `<div class="p-grid c2"><div class="p-card"><div class="p-card-head"><h4>Dados</h4></div><dl class="p-kv">${kv("Telefone", esc(ctx.tel(c.telefone)))}${kv("E-mail", esc(c.email))}${kv("CPF", esc(ctx.cpf(c.cpf)))}${kv("RG", esc(c.rg))}${kv("Endereço", esc(end))}${kv("LGPD", c.consentimento_lgpd_em ? "consentimento em " + esc(ctx.dataBR(c.consentimento_lgpd_em)) : "sem registro")}${kv("Observações", esc(c.obs))}</dl></div>`;
        h += `<div class="p-card"><div class="p-card-head"><h4>Festas</h4></div>` + (fests.length ? `<div class="p-list">${fests.map((b) => {
          const pg = (b.payments || []).filter((p) => p.status === "aberto").reduce((s, p) => s + Number(p.valor || 0), 0);
          const ct = (b.contracts || [])[0];
          return `<button type="button" class="p-item" data-res="${esc(b.id)}"><div class="p-datebox"><b>${esc(String(Number(b.data.slice(8))).padStart(2, "0"))}</b><small>${esc(ctx.mesAno(b.data).slice(0, 3))}</small></div>` +
            `<div class="p-grow"><b>${esc(b.tipo_evento || "Festa")} · ${esc(ctx.dataBR(b.data))}</b><small>${brl(b.total)}${pg ? " · em aberto " + brl(pg) : ""}${ct ? " · " + esc(CT_LABEL[ct.status] || ct.status) : ""}</small></div><span class="p-badge ${ST_CLASS[b.status]}">${esc(ST_LABEL[b.status] || b.status)}</span></button>`;
        }).join("")}</div>` : ctx.vazio("Nenhuma festa ainda.")) + `</div></div>`;
        if ((c.leads || []).length) h += `<div class="p-card" style="margin-top:1rem"><div class="p-card-head"><h4>Pedidos de orçamento</h4></div><div class="p-list">${c.leads.map((l) => `<button type="button" class="p-item" data-lead="${esc(l.id)}"><div class="p-grow"><b>${esc(ctx.dataBR(String(l.criado_em).slice(0, 10)))}</b><small>${esc(l.origem)}</small></div><span class="p-badge">${esc(LD_LABEL[l.status] || l.status)}</span></button>`).join("")}</div></div>`;
        if (ctx.dona && !c.anonimizado_em) h += `<p style="margin-top:1.4rem"><button type="button" class="p-btn danger sm" data-anon>Anonimizar dados (LGPD)</button></p>`;
        el.innerHTML = h;
        el.querySelectorAll("[data-voltar]").forEach((b) => b.addEventListener("click", () => ctx.navegar("clientes")));
        el.querySelectorAll("[data-res]").forEach((b) => b.addEventListener("click", () => ctx.navegar("agenda", { id: b.dataset.res })));
        el.querySelectorAll("[data-lead]").forEach((b) => b.addEventListener("click", () => ctx.navegar("leads", { id: b.dataset.lead })));
        const ed = el.querySelector("[data-editar]"); if (ed) ed.addEventListener("click", () => formulario(c));
        el.querySelector("[data-festa]").addEventListener("click", () => ctx.navegar("agenda", { novo: "1", cliente: c.nome, tel: c.telefone || "", client: c.id }));
        const an = el.querySelector("[data-anon]");
        if (an) an.addEventListener("click", async () => {
          const ok = await new Promise((res) => {
            let r = false;
            ctx.modal({
              titulo: "Anonimizar dados (LGPD)", pequeno: true,
              corpo: `<p><b>${esc(c.nome)}</b> — será apagado, sem volta:</p><ul class="cl-lista"><li>Cadastro: nome, CPF, RG, telefone, e-mail e endereço</li><li>Pedidos de orçamento (leads) deste cliente: nome, telefone, e-mail e mensagem</li><li>Registro de mensagens de WhatsApp enviadas a ele</li><li>Dados pessoais do contrato (nome, CPF, telefone, IP e imagens de assinatura/documento)</li></ul><p style="margin-top:.8rem"><b>Permanece:</b></p><ul class="cl-lista"><li>Hash do contrato assinado e código de aceite</li><li>Datas, valores e pagamentos das festas (registros fiscais)</li></ul>`,
              acoes: [{ texto: "Cancelar", tipo: "ghost", onclick: () => { r = false; } }, { texto: "Anonimizar", tipo: "danger", onclick: () => { r = true; } }],
              aoFechar: () => res(r),
            });
          });
          if (!ok) return;
          const r = await ctx.tentar(() => ctx.db.clientes.anonimizar(c.id));
          if (!r.ok) return;
          const v = r.valor, m = v && v.mantido;
          const mant = Array.isArray(m) ? m.join(", ") : m && typeof m === "object" ? Object.keys(m).join(", ") : typeof m === "string" ? m : "";
          const arqs = v && Array.isArray(v.arquivos) ? v.arquivos.length : 0;
          ctx.toast("Dados anonimizados." + (arqs ? ` ${arqs} arquivo(s) apagado(s).` : "") + (mant ? ` Mantido: ${mant}.` : ""));
          abrirFicha(c.id);
        });
      }

      /* ----- cadastro / edição ----- */
      function formulario(c) {
        const novo = !c;
        c = c || {};
        const f = (id, rot, val, extra) => `<div class="field"><label for="cl-${id}">${rot}</label><input id="cl-${id}" value="${esc(val || "")}" ${extra || ""}></div>`;
        const corpo = `<form class="p-form" id="cl-form" novalidate>
          ${f("nome", "Nome completo", c.nome, 'required maxlength="120"')}
          <div class="p-row2">${f("tel", "Telefone", c.telefone, 'type="tel" inputmode="tel" maxlength="20" required')}${f("email", "E-mail", c.email, 'type="email" maxlength="120"')}</div>
          <div class="p-row2">${f("cpf", "CPF", ctx.cpf(c.cpf), 'inputmode="numeric" maxlength="14" placeholder="000.000.000-00"')}${f("rg", "RG", c.rg, 'maxlength="20"')}</div>
          <div class="p-row3">${f("cep", "CEP", c.cep, 'inputmode="numeric" maxlength="9"')}${f("end", "Endereço", c.endereco, 'maxlength="120"')}${f("num", "Número", c.numero, 'maxlength="10"')}</div>
          <div class="p-row3">${f("comp", "Complemento", c.complemento, 'maxlength="60"')}${f("bairro", "Bairro", c.bairro, 'maxlength="60"')}${f("cidade", "Cidade", c.cidade, 'maxlength="60"')}</div>
          <div class="p-row2">${f("uf", "UF", c.uf, 'maxlength="2" style="text-transform:uppercase"')}<div></div></div>
          <div class="field"><label for="cl-obs">Observações</label><textarea id="cl-obs" maxlength="1000">${esc(c.obs || "")}</textarea></div>
          <label class="cl-lgpd"><input type="checkbox" id="cl-lgpd"${c.consentimento_lgpd_em ? " checked" : ""}> O cliente autorizou o uso dos dados (LGPD)</label>
          <div class="p-warn" id="cl-err" role="alert" hidden></div></form>`;
        const m = ctx.modal({
          titulo: novo ? "Novo cliente" : "Editar cliente", corpo, foco: "#cl-nome", acoes: [
            { texto: "Fechar", tipo: "ghost" },
            { texto: "Salvar", tipo: "primary", onclick: async (mm) => {
              const q = (s) => mm.corpoEl.querySelector(s), err = (t) => { q("#cl-err").textContent = t; q("#cl-err").hidden = !t; return false; };
              if (!q("#cl-form").reportValidity()) return false;
              const cpfD = ctx.digits(q("#cl-cpf").value);
              if (cpfD && !cpfValido(cpfD)) return err("CPF inválido. Confira os números.");
              if (q("#cl-tel").value && ctx.digits(q("#cl-tel").value).length < 10) return err("Telefone incompleto (com DDD).");
              const row = {
                nome: q("#cl-nome").value.trim(), telefone: q("#cl-tel").value.trim(), email: q("#cl-email").value.trim() || null, cpf: cpfD || null, rg: q("#cl-rg").value.trim() || null,
                cep: ctx.digits(q("#cl-cep").value) || null, endereco: q("#cl-end").value.trim() || null, numero: q("#cl-num").value.trim() || null, complemento: q("#cl-comp").value.trim() || null,
                bairro: q("#cl-bairro").value.trim() || null, cidade: q("#cl-cidade").value.trim() || null, uf: q("#cl-uf").value.trim().toUpperCase() || null, obs: q("#cl-obs").value.trim() || null,
              };
              if (q("#cl-uf").value && !/^[A-Za-z]{2}$/.test(q("#cl-uf").value.trim())) return err("UF deve ter 2 letras.");
              if (q("#cl-lgpd").checked && !c.consentimento_lgpd_em) row.consentimento_lgpd_em = new Date().toISOString();
              if (!q("#cl-lgpd").checked && c.consentimento_lgpd_em) row.consentimento_lgpd_em = null;
              const r = await ctx.tentar(() => (novo ? ctx.db.clientes.criar(row) : ctx.db.clientes.salvar(c.id, row)), novo ? "Cliente cadastrado ✦" : "Cliente atualizado ✦");
              if (!r.ok) return false;
              if (novo) ctx.navegar("clientes", { id: r.valor.id }); else abrirFicha(c.id);
            } },
          ],
        });
        return m;
      }

      /* ----- eventos da lista ----- */
      el.addEventListener("click", (e) => {
        const t = e.target.closest("button"); if (!t || !el.contains(t)) return;
        if (t.dataset.cli) ctx.navegar("clientes", { id: t.dataset.cli });
        else if (t.hasAttribute("data-novo")) formulario(null);
      });
      el.addEventListener("input", (e) => { if (e.target.id === "cl-busca") { busca = e.target.value; clearTimeout(timer); timer = setTimeout(carregarLista, 250); } });

      if (ctx.params.id) { abrirFicha(ctx.params.id); }
      else { desenharLista(); carregarLista(); }
      return () => { clearTimeout(timer); };
    },
  });
})();
