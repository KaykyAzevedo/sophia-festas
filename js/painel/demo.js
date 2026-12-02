/* =========================================================
   Banco de DEMONSTRAÇÃO do painel (dados fictícios, só neste navegador).
   Entra no lugar de window.SophiaDB quando js/supabase-config.js está vazio, com a MESMA assinatura
   (perfil, agendaEquipe, list/insert/update/remove, clientes, leads, dashboard, financeiro, ...),
   para a tela poder ser vista e testada sem Supabase. Nada aqui chega a um servidor.
   Os módulos usam ctx.db: não precisam saber se é demonstração ou banco real.
   ========================================================= */
(function () {
  const KEY = "sophia.painel.demo.v1";
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const hoje = () => iso(new Date());
  const em = (dias) => { const d = new Date(); d.setDate(d.getDate() + dias); return iso(d); };
  const uid = (p) => (p || "d") + "-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const digits = (s) => String(s || "").replace(/\D+/g, "");
  const ok = (v) => Promise.resolve(clone(v));
  function fail(friendly, status, code) { const e = new Error(friendly); e.friendly = friendly; e.status = status || 0; e.code = code || ""; return e; }
  const semAcesso = () => fail("Sem permissão para esta ação.", 403, "forbidden");

  /* ---------- dados de exemplo ---------- */
  function seed() {
    const clients = [
      { id: "c1", nome: "Mariana Alves", cpf: "52998224725", rg: "", telefone: "(11) 98888-1001", email: "mariana@exemplo.com", cep: "", endereco: "Rua das Flores", numero: "120", complemento: "", bairro: "Centro", cidade: "São Paulo", uf: "SP", obs: "Prefere contato por WhatsApp.", consentimento_lgpd_em: em(-60) + "T10:00:00Z", anonimizado_em: null, criado_em: em(-80) + "T12:00:00Z" },
      { id: "c2", nome: "Lucas e Beatriz", cpf: "", rg: "", telefone: "(11) 97777-2002", email: "", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", obs: "", consentimento_lgpd_em: null, anonimizado_em: null, criado_em: em(-40) + "T12:00:00Z" },
      { id: "c3", nome: "Helena Costa", cpf: "", rg: "", telefone: "(11) 96666-3003", email: "helena@exemplo.com", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "Osasco", uf: "SP", obs: "", consentimento_lgpd_em: null, anonimizado_em: null, criado_em: em(-12) + "T12:00:00Z" },
      { id: "c4", nome: "Grupo Aurora", cpf: "", rg: "", telefone: "(11) 95555-4004", email: "rh@aurora.exemplo.com", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", obs: "Confraternização anual.", consentimento_lgpd_em: em(-20) + "T09:00:00Z", anonimizado_em: null, criado_em: em(-100) + "T12:00:00Z" },
      { id: "c5", nome: "Pedro Santos", cpf: "", rg: "", telefone: "(11) 94444-5005", email: "", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", obs: "", consentimento_lgpd_em: null, anonimizado_em: null, criado_em: em(-30) + "T12:00:00Z" },
    ];
    const bk = (id, dias, st, cliId, cliente, tipo, total, guests, ctr, obs) => ({
      id, data: em(dias), status: st, cliente, telefone: (clients.find((c) => c.id === cliId) || {}).telefone || "", tipo_evento: tipo, horas_extras: 0, total,
      opcionais: [], detalhes: { start: "10:00", end: "18:00", guests, term: ctr === "assinado" ? "Assinado" : "Não assinado", termCode: "", manual: true, optManual: {}, obs_operacional: obs || "" },
      obs: "", pagamento: { pay: "Pendente", deposit: 0 }, client_id: cliId, lead_id: null, realizada_em: null, contrato_status: ctr, criado_em: em(-30) + "T12:00:00Z", atualizado_em: em(-2) + "T12:00:00Z",
    });
    const bookings = [
      bk("b1", -20, "confirmada", "c5", "Pedro Santos", "Aniversário", 1200, 100, "assinado"),
      bk("b2", 3, "confirmada", "c1", "Mariana Alves", "Aniversário", 1100, 60, "assinado", "Decoração própria; chega às 9h."),
      bk("b3", 8, "confirmada", "c2", "Lucas e Beatriz", "Confraternização", 950, 80, "enviado"),
      bk("b4", 10, "pre", "c3", "Helena Costa", "Aniversário", 950, 45, "nao_enviado"),
      bk("b5", 17, "confirmada", "c4", "Grupo Aurora", "Confraternização", 1500, 70, "nao_enviado"),
      bk("b6", 30, "cancelada", "c3", "Família Moreira", "Aniversário", 950, 70, "nao_enviado"),
    ];
    bookings[1].realizada_em = null;
    bookings[0].realizada_em = em(-20) + "T23:00:00Z";
    const pay = (id, b, tipo, valor, venc, status, forma) => ({ id, booking_id: b, tipo, numero: null, total_parcelas: null, descricao: null, valor, vencimento: venc, status, pago_em: status === "pago" ? venc : null, valor_pago: status === "pago" ? valor : null, forma_pagamento: forma || null, comprovante_path: null });
    const payments = [
      pay("p1", "b1", "sinal", 240, em(-45), "pago", "pix"), pay("p2", "b1", "saldo", 960, em(-25), "pago", "pix"),
      pay("p3", "b2", "sinal", 220, em(-20), "pago", "pix"), pay("p4", "b2", "saldo", 880, em(-2), "aberto"),
      pay("p5", "b3", "sinal", 190, em(-1), "aberto"), pay("p6", "b3", "saldo", 760, em(3), "aberto"),
      pay("p7", "b5", "sinal", 300, em(2), "aberto"),
    ];
    const lead = (id, nome, tel, status, origem, dias, tipo, conv, extra) => Object.assign({
      id, nome, telefone: tel, telefone_digits: digits(tel), email: "", data_evento: em(dias), tipo_evento: tipo, convidados: conv, mensagem: "", origem, status, motivo_perda: null,
      consentimento_lgpd: true, client_id: null, booking_id: null, ultimo_contato_em: null, criado_em: em(-3) + "T15:00:00Z", atualizado_em: em(-3) + "T15:00:00Z",
    }, extra || {});
    const leads = [
      lead("l1", "Camila Rocha", "(11) 93333-6006", "novo", "site", 40, "Aniversário", 50, { mensagem: "Quero saber sobre o dia 15 de janeiro.", criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }),
      lead("l2", "Roberto Dias", "(11) 92222-7007", "novo", "instagram", 25, "Confraternização", 90, { atualizado_em: em(-4) + "T10:00:00Z" }),
      lead("l3", "Fernanda Lima", "(11) 91111-8008", "orcamento_enviado", "whatsapp", 33, "Casamento", 120, { ultimo_contato_em: em(-3) + "T10:00:00Z", atualizado_em: em(-3) + "T10:00:00Z" }),
      lead("l4", "Helena Costa", "(11) 96666-3003", "pre_reserva", "indicacao", 10, "Aniversário", 45, { client_id: "c3", booking_id: "b4", atualizado_em: em(-1) + "T10:00:00Z" }),
      lead("l5", "Lucas e Beatriz", "(11) 97777-2002", "confirmada", "site", 8, "Confraternização", 80, { client_id: "c2", booking_id: "b3" }),
      lead("l6", "Pedro Santos", "(11) 94444-5005", "realizada", "indicacao", -20, "Aniversário", 100, { client_id: "c5", booking_id: "b1" }),
      lead("l7", "Marcos Oliveira", "(11) 90000-9009", "perdida", "site", 20, "Aniversário", 30, { motivo_perda: "Achou o valor alto", atualizado_em: em(-8) + "T10:00:00Z" }),
      lead("l8", "Patrícia Gomes", "(11) 98765-0010", "perdida", "outro", 50, "Chá de bebê", 40, { motivo_perda: "Data indisponível", atualizado_em: em(-15) + "T10:00:00Z" }),
    ];
    const tickets = [
      { id: "m1", titulo: "Torneira da cozinha pingando", descricao: "", local_item: "Cozinha", prioridade: "media", status: "aberto", responsavel_nome: "", fotos: [], aberto_em: em(-2) + "T09:00:00Z" },
      { id: "m2", titulo: "Lâmpada da área externa queimada", descricao: "", local_item: "Área externa", prioridade: "alta", status: "em_andamento", responsavel_nome: "Seu José", fotos: [], aberto_em: em(-5) + "T09:00:00Z" },
    ];
    return { papel: "dona", clients, bookings, leads, payments, tickets, semente: hoje() };
  }

  let st = null;
  function load() {
    try { const s = JSON.parse(localStorage.getItem(KEY) || "null"); if (s && s.bookings && s.clients) return s; } catch (e) {}
    return seed();
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} }
  st = load();

  const papel = () => st.papel;
  const gestao = () => st.papel === "dona" || st.papel === "gerente";
  const soGestao = () => { if (!gestao()) throw semAcesso(); };
  const soDona = () => { if (st.papel !== "dona") throw semAcesso(); };
  const guard = (fn, check) => (...a) => { try { if (check) check(); return ok(fn(...a)); } catch (e) { return Promise.reject(e); } };
  const gestaoFn = (fn) => guard(fn, soGestao);

  /* ---------- reservas ---------- */
  function acharOuCriarCliente(nome, tel) {
    const d = digits(tel);
    let c = st.clients.find((x) => (d && digits(x.telefone) === d) || (!d && x.nome.toLowerCase() === String(nome).toLowerCase()));
    if (!c) {
      c = { id: uid("c"), nome, cpf: "", rg: "", telefone: tel || "", email: "", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", obs: "", consentimento_lgpd_em: null, anonimizado_em: null, criado_em: new Date().toISOString() };
      st.clients.push(c);
    }
    return c;
  }
  function conflito(data, exceto) { return st.bookings.some((b) => b.id !== exceto && b.data === data && b.status !== "cancelada"); }
  const msgData = "Já existe uma reserva ativa nesta data. Cancele ou mude a data de uma delas.";
  const list = () => { soGestao(); return clone(st.bookings).sort((a, b) => a.data.localeCompare(b.data)); };
  function insert(row) {
    soGestao();
    if (row.status !== "cancelada" && conflito(row.data)) throw fail(msgData, 409, "23505");
    const c = row.client_id ? null : acharOuCriarCliente(row.cliente, row.telefone);
    const b = Object.assign({ horas_extras: 0, total: 0, opcionais: [], detalhes: {}, obs: null, pagamento: {}, lead_id: null, realizada_em: null, contrato_status: "nao_enviado" }, clone(row),
      { id: uid("b"), client_id: row.client_id || c.id, criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() });
    st.bookings.push(b); save(); return b;
  }
  function update(id, row) {
    soGestao();
    const b = st.bookings.find((x) => x.id === id);
    if (!b) throw fail("Reserva não encontrada (pode ter sido removida em outro dispositivo).", 404, "notfound");
    const nova = Object.assign({}, b, clone(row));
    if (nova.status !== "cancelada" && conflito(nova.data, id)) throw fail(msgData, 409, "23505");
    ["client_id", "lead_id", "realizada_em", "contrato_status"].forEach((k) => { nova[k] = b[k]; });   // só por funções
    Object.assign(b, nova, { atualizado_em: new Date().toISOString() });
    if (b.status === "cancelada") st.leads.filter((l) => l.booking_id === b.id && l.status !== "perdida").forEach((l) => { l.status = "perdida"; l.motivo_perda = "Reserva cancelada"; });
    save(); return b;
  }
  function remove(id) {
    soGestao();
    if (st.payments.some((p) => p.booking_id === id) || (st.bookings.find((b) => b.id === id) || {}).contrato_status === "assinado")
      throw fail("Este registro está em uso (tem pagamentos, contrato ou outros vínculos) e não pode ser apagado.", 409, "23503");
    st.bookings = st.bookings.filter((b) => b.id !== id); save();
  }
  function agendaEquipe(de, ate) {
    const a = de || em(-7), z = ate || em(180);
    return st.bookings.filter((b) => b.status !== "cancelada" && b.data >= a && b.data <= z).sort((x, y) => x.data.localeCompare(y.data)).map((b) => ({
      id: b.id, data: b.data, status: b.status, cliente: String(b.cliente).trim().split(" ")[0], tipo_evento: b.tipo_evento,
      inicio: b.detalhes.start || null, fim: b.detalhes.end || null, convidados: b.detalhes.guests || null, obs_operacional: b.detalhes.obs_operacional || null,
    }));
  }

  /* ---------- clientes e leads ---------- */
  const clientes = {
    listar: gestaoFn((busca) => st.clients.filter((c) => !busca || c.nome.toLowerCase().includes(String(busca).toLowerCase())).sort((a, b) => a.nome.localeCompare(b.nome))),
    obter: gestaoFn((id) => st.clients.find((c) => c.id === id) || null),
    ficha: gestaoFn((id) => {
      const c = st.clients.find((x) => x.id === id); if (!c) return null;
      return Object.assign(clone(c), {
        bookings: st.bookings.filter((b) => b.client_id === id).map((b) => Object.assign(clone(b), {
          payments: clone(st.payments.filter((p) => p.booking_id === b.id)),
          contracts: b.contrato_status === "nao_enviado" ? [] : [{ id: "ct-" + b.id, status: b.contrato_status, versao_numero: 1, assinado_em: b.contrato_status === "assinado" ? b.criado_em : null, pdf_path: null }],
        })),
        leads: clone(st.leads.filter((l) => l.client_id === id)).map((l) => ({ id: l.id, status: l.status, criado_em: l.criado_em, origem: l.origem })),
      });
    }),
    criar: gestaoFn((row) => {
      if (row.cpf && st.clients.some((c) => c.cpf && c.cpf === digits(row.cpf))) throw fail("Já existe um cliente com este CPF.", 409, "23505");
      const c = Object.assign({ id: uid("c"), nome: "", cpf: "", rg: "", telefone: "", email: "", cep: "", endereco: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", obs: "", consentimento_lgpd_em: null, anonimizado_em: null, criado_em: new Date().toISOString() }, clone(row));
      c.cpf = digits(c.cpf); st.clients.push(c); save(); return c;
    }),
    salvar: gestaoFn((id, row) => {
      const c = st.clients.find((x) => x.id === id); if (!c) throw fail("Registro não encontrado ou sem permissão para alterar.", 404, "notfound");
      if (row.cpf && st.clients.some((o) => o.id !== id && o.cpf && o.cpf === digits(row.cpf))) throw fail("Já existe um cliente com este CPF.", 409, "23505");
      Object.assign(c, clone(row)); if (c.cpf != null) c.cpf = digits(c.cpf); save(); return c;
    }),
    anonimizar: guard((id) => {
      const c = st.clients.find((x) => x.id === id); if (!c) throw fail("Cliente não encontrado.", 404, "notfound");
      Object.assign(c, { nome: "Cliente anonimizado", cpf: "", rg: "", telefone: "", email: "", cep: "", endereco: "", numero: "", complemento: "", bairro: "", obs: "", anonimizado_em: new Date().toISOString() });
      (st.leads || []).filter((l) => l.client_id === id).forEach((l) => Object.assign(l, { nome: "Anonimizado", telefone: "", email: "", mensagem: "" }));
      save(); return null;
    }, soDona),
  };
  const funilOrdem = ["novo", "orcamento_enviado", "pre_reserva", "confirmada", "realizada", "perdida"];
  const leads = {
    criar: (d) => { st.leads.push({ id: uid("l"), nome: d.nome, telefone: d.telefone, telefone_digits: digits(d.telefone), email: d.email || "", data_evento: d.dataEvento || null, tipo_evento: d.tipoEvento || null, convidados: d.convidados || null, mensagem: d.mensagem || "", origem: d.origem || "site", status: "novo", motivo_perda: null, consentimento_lgpd: !!d.consentimento, client_id: null, booking_id: null, ultimo_contato_em: null, criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }); save(); return ok({ ok: true }); },
    listar: gestaoFn((status) => st.leads.filter((l) => !status || l.status === status).sort((a, b) => b.criado_em.localeCompare(a.criado_em))),
    obter: gestaoFn((id) => st.leads.find((l) => l.id === id) || null),
    salvar: gestaoFn((id, row) => {
      const l = st.leads.find((x) => x.id === id); if (!l) throw fail("Registro não encontrado ou sem permissão para alterar.", 404, "notfound");
      if (row.status === "perdida" && !String(row.motivo_perda || l.motivo_perda || "").trim()) throw fail("Informe o motivo da perda.", 400, "rule");
      Object.assign(l, clone(row), { atualizado_em: new Date().toISOString() }); save(); return l;
    }),
    perder: gestaoFn((id, motivo) => {
      const l = st.leads.find((x) => x.id === id); if (!l) throw fail("Registro não encontrado.", 404, "notfound");
      if (!String(motivo || "").trim()) throw fail("Informe o motivo da perda.", 400, "rule");
      Object.assign(l, { status: "perdida", motivo_perda: motivo, atualizado_em: new Date().toISOString() }); save(); return l;
    }),
    converter: gestaoFn((id, o) => {
      o = o || {};
      const l = st.leads.find((x) => x.id === id); if (!l) throw fail("Lead não encontrado.", 404, "notfound");
      const data = o.data || l.data_evento; if (!data) throw fail("Informe a data da reserva.", 400, "rule");
      const status = o.status === "confirmada" ? "confirmada" : "pre";
      if (conflito(data)) throw fail(msgData, 409, "23505");
      const c = acharOuCriarCliente(l.nome, l.telefone);
      const b = { id: uid("b"), data, status, cliente: l.nome, telefone: l.telefone, tipo_evento: l.tipo_evento || "Outro", horas_extras: 0, total: Number(o.total) || 0, opcionais: [], detalhes: { start: "10:00", end: "18:00", guests: l.convidados || 0, term: "Não assinado", termCode: "", manual: true, optManual: {} }, obs: "", pagamento: {}, client_id: c.id, lead_id: l.id, realizada_em: null, contrato_status: "nao_enviado", criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() };
      st.bookings.push(b); Object.assign(l, { client_id: c.id, booking_id: b.id, status: status === "confirmada" ? "confirmada" : "pre_reserva", atualizado_em: new Date().toISOString() }); save(); return b.id;
    }),
    festaRealizada: gestaoFn((bookingId) => {
      const b = st.bookings.find((x) => x.id === bookingId);
      if (!b || b.status !== "confirmada") throw fail("Só uma reserva confirmada pode ser marcada como realizada.", 400, "rule");
      b.realizada_em = new Date().toISOString(); st.leads.filter((l) => l.booking_id === b.id).forEach((l) => { l.status = "realizada"; }); save(); return null;
    }),
    funil: gestaoFn(() => funilOrdem.map((s) => ({ status: s, leads: st.leads.filter((l) => l.status === s).length }))),
  };

  /* ---------- financeiro / dashboard ---------- */
  const situacao = (p) => (p.status === "pago" ? "pago" : p.status === "cancelado" ? "cancelado" : p.vencimento < hoje() ? "atrasado" : "a_vencer");
  const dias = (a, b) => Math.round((new Date(a + "T12:00:00") - new Date(b + "T12:00:00")) / 86400000);
  function vPag() {
    return st.payments.map((p) => { const b = st.bookings.find((x) => x.id === p.booking_id) || {}; return Object.assign(clone(p), { situacao: situacao(p), dias_atraso: Math.max(0, dias(hoje(), p.vencimento)), data_evento: b.data, cliente: b.cliente, booking_status: b.status }); });
  }
  const mesDe = (d) => d.slice(0, 7) + "-01";
  function resumoFin() {
    const v = vPag(), mes = mesDe(hoje());
    const soma = (f) => v.filter(f).reduce((s, p) => s + p.valor, 0);
    return { a_receber: soma((p) => p.status === "aberto" && p.booking_status !== "cancelada"), atrasado: soma((p) => p.situacao === "atrasado" && p.booking_status !== "cancelada"), vence_7_dias: soma((p) => p.situacao === "a_vencer" && p.vencimento <= em(7)), recebido_mes: soma((p) => p.status === "pago" && mesDe(p.pago_em) === mes), despesas_mes: 350 };
  }
  const festasProximas = () => st.bookings.filter((b) => (b.status === "pre" || b.status === "confirmada") && b.data >= hoje()).sort((a, b) => a.data.localeCompare(b.data)).map((b) => ({ id: b.id, data: b.data, status: b.status, cliente: b.cliente, tipo_evento: b.tipo_evento, total: b.total, contrato_status: b.contrato_status, em_aberto: st.payments.filter((p) => p.booking_id === b.id && p.status === "aberto").reduce((s, p) => s + p.valor, 0) }));
  function meses() {
    const m = {}; st.bookings.filter((b) => b.status === "confirmada").forEach((b) => { (m[mesDe(b.data)] = m[mesDe(b.data)] || []).push(b); }); return m;
  }
  const financeiro = {
    pagamentos: gestaoFn((f) => { f = f || {}; return vPag().filter((p) => (!f.booking || p.booking_id === f.booking) && (!f.situacao || p.situacao === f.situacao) && (!f.tipo || p.tipo === f.tipo)).sort((a, b) => a.vencimento.localeCompare(b.vencimento)); }),
    resumo: gestaoFn(resumoFin),
    alertasCancelamento: gestaoFn(() => vPag().filter((p) => p.situacao === "atrasado" && ["sinal", "saldo", "parcela"].includes(p.tipo) && p.booking_status !== "cancelada").map((p) => ({ booking_id: p.booking_id, data_evento: p.data_evento, cliente: p.cliente, telefone: "", dias_atraso: p.dias_atraso, valor_em_atraso: p.valor, total_ja_pago: 0 }))),
    fluxoCaixa: gestaoFn(() => []),
    despesas: gestaoFn(() => []),
    baixar: gestaoFn((id, o) => { const p = st.payments.find((x) => x.id === id); if (!p) throw fail("Cobrança não encontrada.", 404, "notfound"); Object.assign(p, { status: "pago", pago_em: (o && o.data) || hoje(), valor_pago: (o && o.valor) || p.valor, forma_pagamento: (o && o.forma) || "pix" }); save(); return null; }),
  };
  const dashboard = {
    resumo: gestaoFn(() => {
      const v = vPag();
      return {
        proximas_festas: festasProximas().slice(0, 5),
        pagamentos_vencendo: v.filter((p) => p.situacao === "a_vencer" && p.vencimento <= em(7)).sort((a, b) => a.vencimento.localeCompare(b.vencimento)).slice(0, 10).map((p) => ({ id: p.id, booking_id: p.booking_id, cliente: p.cliente, tipo: p.tipo, valor: p.valor, vencimento: p.vencimento })),
        pagamentos_atrasados: { qtde: v.filter((p) => p.situacao === "atrasado" && p.booking_status !== "cancelada").length, valor: v.filter((p) => p.situacao === "atrasado" && p.booking_status !== "cancelada").reduce((s, p) => s + p.valor, 0) },
        alertas_cancelamento: v.filter((p) => p.situacao === "atrasado" && ["sinal", "saldo", "parcela"].includes(p.tipo) && p.booking_status !== "cancelada").length,
        leads_parados: st.leads.filter((l) => ["novo", "orcamento_enviado"].includes(l.status) && l.atualizado_em < new Date(Date.now() - 2 * 86400000).toISOString()).map((l) => ({ id: l.id, nome: l.nome, telefone: l.telefone, status: l.status, data_evento: l.data_evento, atualizado_em: l.atualizado_em })),
        leads_novos: st.leads.filter((l) => l.status === "novo").length,
        chamados_abertos: { total: st.tickets.filter((t) => ["aberto", "em_andamento"].includes(t.status)).length, urgentes: st.tickets.filter((t) => ["aberto", "em_andamento"].includes(t.status) && ["alta", "urgente"].includes(t.prioridade)).length },
        financeiro: resumoFin(),
      };
    }),
    faturamentoMensal: gestaoFn(() => Object.keys(meses()).sort().map((mes) => { const l = meses()[mes]; const rec = st.payments.filter((p) => p.status === "pago" && mesDe(p.pago_em) === mes).reduce((s, p) => s + p.valor, 0); return { mes, festas: l.length, faturamento_contratado: l.reduce((s, b) => s + b.total, 0), recebido: rec, despesas: 350, lucro_caixa: rec - 350, lucro_competencia: l.reduce((s, b) => s + b.total, 0) - 350 }; })),
    ocupacaoMensal: gestaoFn(() => Object.keys(meses()).sort().map((mes) => { const [y, m] = mes.split("-").map(Number); const dm = new Date(y, m, 0).getDate(); const d = new Set(meses()[mes].map((b) => b.data)).size; return { mes, dias_no_mes: dm, dias_ocupados: d, taxa_ocupacao: Math.round(1000 * d / dm) / 10 }; })),
    ticketMedio: gestaoFn(() => Object.keys(meses()).sort().map((mes) => { const l = meses()[mes]; const t = l.reduce((s, b) => s + b.total, 0); return { mes, festas: l.length, ticket_medio: Math.round(100 * t / l.length) / 100, total: t }; })),
    inadimplencia: gestaoFn(() => { const v = vPag().filter((p) => p.status !== "cancelado" && p.booking_status !== "cancelada" && p.vencimento < hoje()); const at = v.filter((p) => p.status === "aberto"); const vt = v.reduce((s, p) => s + p.valor, 0), a = at.reduce((s, p) => s + p.valor, 0); return { valor_atrasado: a, cobrancas_atrasadas: at.length, clientes_inadimplentes: new Set(at.map((p) => p.cliente)).size, valor_vencido_total: vt, taxa_inadimplencia: vt ? Math.round(1000 * a / vt) / 10 : 0 }; }),
    origemLeads: gestaoFn(() => { const o = {}; st.leads.forEach((l) => { const r = (o[l.origem] = o[l.origem] || { origem: l.origem, leads: 0, convertidos: 0, perdidos: 0 }); r.leads++; if (["pre_reserva", "confirmada", "realizada"].includes(l.status)) r.convertidos++; if (l.status === "perdida") r.perdidos++; }); return Object.values(o).map((r) => Object.assign(r, { taxa_conversao: Math.round(1000 * r.convertidos / r.leads) / 10 })).sort((a, b) => b.leads - a.leads); }),
    motivosPerda: gestaoFn(() => { const o = {}; st.leads.filter((l) => l.status === "perdida").forEach((l) => { o[l.motivo_perda] = (o[l.motivo_perda] || 0) + 1; }); return Object.keys(o).map((m) => ({ motivo: m, leads: o[m] })).sort((a, b) => b.leads - a.leads); }),
    datasProcuradas: gestaoFn((limit) => { const o = {}; st.leads.filter((l) => l.data_evento).forEach((l) => { o[l.data_evento] = (o[l.data_evento] || 0) + 1; }); return Object.keys(o).map((d) => ({ data_evento: d, procuras: o[d], ocupada: st.bookings.some((b) => b.data === d && b.status === "confirmada") })).sort((a, b) => b.procuras - a.procuras).slice(0, limit || 20); }),
    festasProximas: gestaoFn(festasProximas),
  };
  const manutencao = {
    listar: guard((status) => st.tickets.filter((t) => !status || t.status === status)),
    criar: guard((row) => { const t = Object.assign({ id: uid("m"), descricao: "", fotos: [], status: "aberto", prioridade: "media", responsavel_nome: "", aberto_em: new Date().toISOString() }, clone(row)); st.tickets.push(t); save(); return t; }),
    atualizar: guard((id, row) => { const t = st.tickets.find((x) => x.id === id); if (!t) throw fail("Registro não encontrado.", 404, "notfound"); Object.assign(t, clone(row)); save(); return t; }),
    custos: gestaoFn(() => []),
  };

  /* ---------- CSV (mesma regra do cliente real) ---------- */
  function paraCSV(rows, colunas) {
    rows = rows || []; const cols = colunas || (rows[0] ? Object.keys(rows[0]) : []);
    const cel = (v) => { v = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); if (/^[=+\-@\t\r]/.test(v) && !/^-?\d+([.,]\d+)?$/.test(v)) v = "'" + v; return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return "﻿" + [cols.join(";")].concat(rows.map((r) => cols.map((c) => cel(r[c])).join(";"))).join("\r\n");
  }
  function baixarCSV(nome, rows, colunas) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([paraCSV(rows, colunas)], { type: "text/csv;charset=utf-8" }));
    a.download = nome.replace(/\.csv$/i, "") + ".csv"; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  const indisponivel = () => Promise.reject(fail("Indisponível no modo demonstração.", 0, "demo"));
  // o que não é usado pelas telas de demonstração devolve lista vazia, para o módulo não quebrar
  const vazio = new Proxy({}, { get: (t, k) => (k === "then" ? undefined : () => Promise.resolve([])) });

  const demo = {
    enabled: false, demo: true,
    user: () => ({ id: "demo-user", email: "demo@sophiafestas.exemplo" }),
    signOut: () => Promise.resolve(), restore: () => Promise.resolve({ id: "demo-user" }), isAdmin: () => Promise.resolve(gestao()),
    fail, list: guard(list), insert: guard(insert), update: guard(update), remove: guard(remove, soDona),
    perfil: {
      me: () => ok({ id: "demo-user", email: "demo@sophiafestas.exemplo", nome: "Demonstração", papel: st.papel, ativo: true }),
      papel: () => Promise.resolve(st.papel), pode: (...p) => Promise.resolve(p.indexOf(st.papel) !== -1),
      listar: guard(() => [{ id: "u1", nome: "Dona", email: "dona@exemplo.com", papel: "dona", ativo: true }, { id: "u2", nome: "Gerente", email: "gerente@exemplo.com", papel: "gerente", ativo: true }, { id: "u3", nome: "Faxina", email: "faxina@exemplo.com", papel: "operacional", ativo: true }], soDona),
      alterar: indisponivel,
    },
    auditoria: { listar: guard(() => [], soDona) },
    config: { listar: guard(() => [], soGestao), salvar: indisponivel },
    agendaEquipe: guard(agendaEquipe), bookedDates: () => ok(st.bookings.filter((b) => b.status === "confirmada" && b.data >= hoje()).map((b) => b.data)),
    clientes, leads, dashboard, financeiro, manutencao,
    contratos: vazio, vistoria: vazio,
    paraCSV, baixarCSV, signedUrl: indisponivel, upload: indisponivel, get: indisponivel, rpc: indisponivel,
    // controle da demonstração
    _setPapel(p) { st.papel = p; save(); },
    _papel: papel,
    _reset() { st = seed(); save(); },
  };
  window.SophiaDemo = demo;
})();
