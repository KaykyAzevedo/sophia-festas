/* =========================================================
   Modo demonstração dos módulos do painel (financeiro, contratos, vistoria,
   manutenção): imita window.SophiaDB com dados FICTÍCIOS em memória, para ver e
   testar as telas sem projeto Supabase. Só é carregado quando SOPHIA_SUPABASE está vazio.
   Nada é gravado em lugar nenhum; recarregar a página restaura os dados de exemplo.
   Regras copiadas de supabase/API.md (sinal 20 %, saldo D-5, carnê, danos, etc.).
   ========================================================= */
(function () {
  const SFX = window.SFX;
  const hoje = SFX.hoje();
  let seq = 0;
  const uid = (p) => (p || "d") + "-" + (++seq).toString(36) + Math.random().toString(36).slice(2, 5);
  const agora = () => new Date().toISOString();
  const espera = (v) => new Promise((ok) => setTimeout(() => ok(v), 120));
  const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const falha = (msg, code) => { const e = new Error(msg); e.friendly = msg; e.code = code || "rule"; return e; };
  const papelAtual = () => (window.PAINEL && window.PAINEL.ctx && window.PAINEL.ctx.papel) || "dona";   // papel escolhido na faixa de demonstração do painel
  const gestao = () => { if (papelAtual() === "operacional") throw falha("Sem permissão para esta ação.", "forbidden"); };
  const soDona = () => { if (papelAtual() !== "dona") throw falha("Somente a dona pode fazer isto.", "forbidden"); };
  const r2 = (n) => Math.round(n * 100) / 100;
  const hex = (n) => Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join("");

  const CFG = { sinal_percentual: 20, saldo_dias_antes: 5, taxa_limpeza: 150, taxa_hora_excedente: 0, carne_parcelas_max: 6 };
  const CHECKLIST = [
    { g: "Área externa", items: ["Garagem", "Gramado", "Portão", "Plantas", "Piscina", "Ducha", "Telão", "Iluminação", "Câmeras", "Camarim", "Lâmpadas", "Ventiladores", "Cadeiras", "Churrasqueira"] },
    { g: "Banheiros", items: ["Papel higiênico", "Saco de lixo", "Iluminação"] },
    { g: "Cozinha", items: ["Geladeira", "Cervejeira", "Fogão", "Tomadas"] },
    { g: "Parte de cima", items: ["Salão de jogos", "Som", "Controle da TV"] },
  ];

  /* ---------- fotos de exemplo ---------- */
  const arquivos = {};   // caminho -> url (blob de upload da demonstração)
  function placeholder(texto) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="100%" height="100%" fill="#16233f"/><rect x="12" y="12" width="456" height="336" fill="none" stroke="#6aa8ff" stroke-dasharray="8 6"/><text x="50%" y="48%" fill="#b9d6ff" font-family="sans-serif" font-size="22" text-anchor="middle">Foto de exemplo</text><text x="50%" y="58%" fill="#8a94a6" font-family="sans-serif" font-size="16" text-anchor="middle">' + SFX.esc(texto) + "</text></svg>";
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  }
  const urlArquivo = (p) => espera(arquivos[p] || placeholder(String(p).split("/").pop()));
  async function guardar(pasta, file) {
    const p = pasta + "/" + Date.now() + "-" + String(file.name || "arquivo").toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
    arquivos[p] = URL.createObjectURL(file);
    return espera(p);
  }

  /* ---------- dados iniciais ---------- */
  const D = (n) => SFX.addDias(hoje, n);
  // mesmas pessoas, datas e valores da agenda de demonstração do painel (js/painel/demo.js)
  const bk = (id, dias, status, cliente, tel, tipo, total, conv, ctr, obs) => ({ id, data: D(dias), status, cliente, telefone: tel, tipo_evento: tipo, total, contrato_status: ctr, inicio: "10:00", fim: "18:00", convidados: conv, obs_operacional: obs || "" });
  const bookings = [
    bk("b1", -20, "confirmada", "Pedro Santos", "(11) 94444-5005", "Aniversário", 1200, 100, "assinado"),
    bk("b2", 3, "confirmada", "Mariana Alves", "(11) 98888-1001", "Aniversário", 1100, 60, "assinado", "Decoração própria; chega às 9h."),
    bk("b3", 8, "confirmada", "Lucas e Beatriz", "(11) 97777-2002", "Confraternização", 950, 80, "enviado"),
    bk("b4", 10, "pre", "Helena Costa", "(11) 96666-3003", "Aniversário", 950, 45, "nao_enviado"),
    bk("b5", 17, "confirmada", "Grupo Aurora", "(11) 95555-4004", "Confraternização", 1500, 70, "nao_enviado"),
    bk("b6", 30, "cancelada", "Família Moreira", "(11) 96666-3003", "Aniversário", 950, 70, "nao_enviado"),
  ];
  const evento = (id) => bookings.find((b) => b.id === id);

  const payments = [];
  function novaCobranca(bid, o) {
    const p = Object.assign({ id: uid("p"), booking_id: bid, tipo: "outros", numero: null, total_parcelas: null, descricao: "", valor: 0, vencimento: hoje, status: "aberto", pago_em: null, valor_pago: null, forma_pagamento: null, comprovante_path: null, damage_id: null, obs: null }, o);
    payments.push(p); return p;
  }
  function gerar(bid, parcelas, valorTotal) {
    const b = evento(bid), total = valorTotal != null ? valorTotal : b.total;
    const sinal = r2(total * CFG.sinal_percentual / 100), saldo = r2(total - sinal);
    const out = [novaCobranca(bid, { tipo: "sinal", descricao: "Sinal (" + CFG.sinal_percentual + "%)", valor: sinal, vencimento: hoje })];
    if (parcelas <= 1) out.push(novaCobranca(bid, { tipo: "saldo", descricao: "Saldo", valor: saldo, vencimento: SFX.addDias(b.data, -CFG.saldo_dias_antes) }));
    else {
      const cada = Math.floor(saldo / parcelas * 100) / 100; let soma = 0;
      for (let i = 1; i <= parcelas; i++) {
        const v = i === parcelas ? r2(saldo - soma) : cada; soma = r2(soma + v);
        out.push(novaCobranca(bid, { tipo: "parcela", numero: i, total_parcelas: parcelas, descricao: "Parcela " + i + "/" + parcelas, valor: v, vencimento: SFX.addDias(hoje, 30 * i) }));
      }
    }
    return out;
  }
  function pagar(p, forma, dataPg, valor) { p.status = "pago"; p.pago_em = dataPg; p.valor_pago = valor != null ? valor : p.valor; p.forma_pagamento = forma; }

  // B1 (já realizada): tudo pago
  gerar("b1", 1).forEach((p, i) => pagar(p, "pix", D(i ? -25 : -45)));
  // B2: sinal pago, saldo venceu há 2 dias -> atraso e alerta de cancelamento
  { const l = gerar("b2", 1); pagar(l[0], "pix", D(-20)); l[1].vencimento = D(-2); }
  // B3: sinal venceu ontem (atrasado); saldo a vencer
  { const l = gerar("b3", 1); l[0].vencimento = D(-1); }
  // B5: carnê em 3 parcelas, sinal vence daqui a 2 dias
  { const l = gerar("b5", 3); l[0].vencimento = D(2); }

  const expenses = [
    { id: uid("x"), categoria: "limpeza", descricao: "Faxina pós-festa (Marina)", valor: 180, data: D(-9), pago: true, forma_pagamento: "pix", fornecedor: "Dona Rita", comprovante_path: null, booking_id: "b1" },
    { id: uid("x"), categoria: "luz", descricao: "Conta de luz", valor: 412.3, data: D(-6), pago: true, forma_pagamento: "boleto", fornecedor: "Energia", comprovante_path: null, booking_id: null },
    { id: uid("x"), categoria: "agua", descricao: "Conta de água", valor: 138.9, data: D(-4), pago: true, forma_pagamento: "boleto", fornecedor: "Saneamento", comprovante_path: null, booking_id: null },
    { id: uid("x"), categoria: "manutencao", descricao: "Bomba da piscina", valor: 320, data: D(-35), pago: true, forma_pagamento: "pix", fornecedor: "Piscinas Azul", comprovante_path: null, booking_id: null },
    { id: uid("x"), categoria: "internet", descricao: "Internet (próximo mês)", valor: 129.9, data: D(6), pago: false, forma_pagamento: null, fornecedor: "Fibra Net", comprovante_path: null, booking_id: null },
  ];

  const contracts = [];
  function novoContrato(bid, o) {
    const c = Object.assign({ id: uid("c"), booking_id: bid, status: "nao_enviado", token: hex(64), token_expira_em: new Date(Date.now() + 30 * 864e5).toISOString(), versao_numero: 1, enviado_em: null, visualizado_em: null, assinado_em: null, nome_assinante: null, pdf_path: null, hash_documento: null, criado_em: agora() }, o);
    contracts.push(c); return c;
  }
  novoContrato("b1", { status: "assinado", enviado_em: new Date(Date.now() - 45 * 864e5).toISOString(), assinado_em: new Date(Date.now() - 44 * 864e5).toISOString(), nome_assinante: "Pedro Santos da Silva", hash_documento: hex(64), pdf_path: "c-b1/contrato.pdf" });
  novoContrato("b2", { status: "assinado", enviado_em: new Date(Date.now() - 6 * 864e5).toISOString(), assinado_em: new Date(Date.now() - 5 * 864e5).toISOString(), nome_assinante: "Mariana Alves Prado", hash_documento: hex(64), pdf_path: "c-b2/contrato.pdf" });
  novoContrato("b3", { status: "enviado", enviado_em: new Date(Date.now() - 2 * 864e5).toISOString(), visualizado_em: new Date(Date.now() - 864e5).toISOString() });

  const inspections = [], items = [], damages = [];
  function criarVistoria(bid, tipo, status) {
    const v = { id: uid("v"), booking_id: bid, tipo, status: status || "em_andamento", responsavel_id: null, iniciada_em: agora(), concluida_em: null, obs: null };
    inspections.push(v);
    CHECKLIST.forEach((g) => g.items.forEach((nome) => items.push({ id: uid("i"), inspection_id: v.id, grupo: g.g, item: nome, situacao: "pendente", descricao: null, fotos: [], atualizado_em: agora() })));
    return v;
  }
  { // B1: entrada e saída concluídas; na saída, 2 cadeiras quebradas e a churrasqueira suja (novos problemas)
    const e = criarVistoria("b1", "entrada"), s = criarVistoria("b1", "saida");
    items.filter((i) => i.inspection_id === e.id || i.inspection_id === s.id).forEach((i) => (i.situacao = "ok"));
    const marca = (nome, desc) => { const i = items.find((x) => x.inspection_id === s.id && x.item === nome); i.situacao = "problema"; i.descricao = desc; i.fotos = ["inspections/" + s.id + "/" + nome.toLowerCase() + ".jpg"]; };
    marca("Cadeiras", "2 cadeiras com o encosto quebrado."); marca("Churrasqueira", "Grelha com gordura acumulada e uma peça faltando.");
    items.find((x) => x.inspection_id === s.id && x.item === "Câmeras").situacao = "nao_se_aplica";
    e.status = s.status = "concluida"; e.concluida_em = s.concluida_em = agora();
  }
  { // B2: entrada em andamento, parcialmente marcada
    const e = criarVistoria("b2", "entrada");
    items.filter((i) => i.inspection_id === e.id).slice(0, 9).forEach((i) => (i.situacao = "ok"));
  }

  const tickets = [
    { id: uid("t"), titulo: "Torneira do banheiro de cima pingando", descricao: "Pinga o tempo todo, desperdiça água.", local_item: "Banheiros", house_item_id: null, booking_id: null, prioridade: "media", status: "aberto", responsavel_id: null, responsavel_nome: null, fotos: [], aberto_por: "equipe", aberto_em: D(-2) + "T14:00:00Z", concluido_em: null },
    { id: uid("t"), titulo: "Lâmpadas queimadas no corredor da piscina", descricao: "3 lâmpadas sem funcionar; à noite fica escuro.", local_item: "Área externa", house_item_id: null, booking_id: null, prioridade: "alta", status: "em_andamento", responsavel_id: null, responsavel_nome: "Seu Joaquim", fotos: [], aberto_por: "equipe", aberto_em: D(-5) + "T10:30:00Z", concluido_em: null },
    { id: uid("t"), titulo: "Portão eletrônico não fecha", descricao: "O motor trava na metade. Risco de segurança.", local_item: "Portão", house_item_id: null, booking_id: null, prioridade: "urgente", status: "aberto", responsavel_id: null, responsavel_nome: null, fotos: ["chamados/x/portao.jpg"], aberto_por: "equipe", aberto_em: D(-1) + "T09:00:00Z", concluido_em: null },
    { id: uid("t"), titulo: "Troca da bomba da piscina", descricao: "Bomba antiga queimou.", local_item: "Piscina", house_item_id: null, booking_id: null, prioridade: "alta", status: "concluido", responsavel_id: null, responsavel_nome: "Piscinas Azul", fotos: [], aberto_por: "equipe", aberto_em: D(-40) + "T09:00:00Z", concluido_em: D(-35) + "T16:00:00Z" },
  ];
  const custos = [{ ticket_id: tickets[3].id, custo: 320, expense_id: expenses[3].id, obs: null }];
  const casa = [];
  CHECKLIST.forEach((g) => g.items.forEach((nome) => casa.push({ id: uid("h"), grupo: g.g, nome, ativo: true })));
  const reposicao = { Cadeiras: 85, Churrasqueira: 450, Gramado: 0, Piscina: 0, Telão: 1800, Som: 900, Geladeira: 2600, Fogão: 900, Cervejeira: 1900 };
  tickets[3].house_item_id = (casa.find((c) => c.nome === "Piscina") || {}).id;
  tickets[2].house_item_id = (casa.find((c) => c.nome === "Portão") || {}).id;
  tickets[1].house_item_id = (casa.find((c) => c.nome === "Lâmpadas") || {}).id;

  /* ---------- derivados ---------- */
  function situacao(p) {
    if (p.status === "pago") return "pago";
    if (p.status === "cancelado") return "cancelado";
    return p.vencimento < hoje ? "atrasado" : "a_vencer";
  }
  function viewPag(p) {
    const b = evento(p.booking_id) || {};
    return Object.assign(clone(p), { situacao: situacao(p), dias_atraso: situacao(p) === "atrasado" ? SFX.diasEntre(p.vencimento, hoje) : 0, data_evento: b.data, cliente: b.cliente, booking_status: b.status });
  }
  const mes = (iso) => String(iso).slice(0, 7) + "-01";
  const ativa = (b) => b.status !== "cancelada";

  /* ---------- PDF simples (para ver/baixar o contrato na demonstração) ---------- */
  const pdfCache = {};
  function gerarPdf(linhas) {
    const lat = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[()\\]/g, "\\$&");
    const conteudo = "BT /F1 12 Tf 50 790 Td 18 TL " + linhas.map((l) => "(" + lat(l) + ") Tj T*").join(" ") + " ET";
    const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
      "<< /Length " + conteudo.length + " >>\nstream\n" + conteudo + "\nendstream", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
    let pdf = "%PDF-1.4\n"; const off = [];
    objs.forEach((o, i) => { off.push(pdf.length); pdf += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
    const x = pdf.length;
    pdf += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + off.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("");
    pdf += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R >>\nstartxref\n" + x + "\n%%EOF";
    return URL.createObjectURL(new Blob([pdf], { type: "application/pdf" }));
  }

  /* ---------- API (mesma forma de window.SophiaDB) ---------- */
  const A = { enabled: true, demo: true };
  A.perfil = { papel: async () => papelAtual(), me: async () => ({ id: "demo", nome: "Demonstração", papel: papelAtual(), ativo: true }) };
  A.config = { listar: async () => { gestao(); return espera(Object.keys(CFG).map((k) => ({ chave: k, valor: CFG[k] }))); } };
  A.reservas = async (papel) => espera(bookings.map((b) => papel === "operacional" ? Object.assign(clone(b), { telefone: null, total: null, contrato_status: null, cliente: String(b.cliente).split(" ")[0] }) : clone(b)));
  A.cancelarReserva = async (id) => { gestao(); const b = evento(id); if (!b) throw falha("Reserva não encontrada.", "notfound"); b.status = "cancelada"; return espera(clone(b)); };
  A.inspecoes = async () => espera(inspections.map((v) => ({ id: v.id, booking_id: v.booking_id, tipo: v.tipo, status: v.status, concluida_em: v.concluida_em })));
  A.valoresReposicao = async () => { gestao(); return espera(casa.filter((c) => reposicao[c.nome] != null).map((c) => ({ house_item_id: c.id, valor_reposicao: reposicao[c.nome] }))); };

  /* financeiro */
  A.financeiro = {
    pagamentos: async (f) => {
      gestao(); f = f || {};
      return espera(payments.filter((p) => (!f.booking || p.booking_id === f.booking) && (!f.tipo || p.tipo === f.tipo) && (!f.situacao || situacao(p) === f.situacao)).sort((a, b) => a.vencimento.localeCompare(b.vencimento)).map(viewPag));
    },
    gerarCobrancas: async (bid, parcelas, substituir) => {
      gestao(); const b = evento(bid); if (!b) throw falha("Reserva não encontrada.", "notfound");
      const ex = payments.filter((p) => p.booking_id === bid && p.status !== "cancelado");
      if (ex.length && !substituir) throw falha("Esta reserva já tem cobranças geradas.");
      if (ex.some((p) => p.status === "pago")) throw falha("Há pagamentos já baixados; não é possível substituir as cobranças.");
      ex.forEach((p) => payments.splice(payments.indexOf(p), 1));
      if (!(b.total > 0)) throw falha("A reserva não tem valor total definido.");
      return espera(gerar(bid, parcelas || 1).length);
    },
    baixar: async (id, o) => {
      gestao(); o = o || {}; const p = payments.find((x) => x.id === id); if (!p) throw falha("Cobrança não encontrada.", "notfound");
      if (p.status === "pago") throw falha("Esta cobrança já foi baixada.");
      pagar(p, o.forma || "pix", o.data || hoje, o.valor || null); p.comprovante_path = o.comprovante || null; p.obs = o.obs || null; return espera(clone(p));
    },
    baixarParcial: async (id, o) => {   // espelha baixar_pagamento_parcial (0011)
      gestao(); o = o || {}; const p = payments.find((x) => x.id === id);
      if (!p || p.status !== "aberto") throw falha("Cobrança não encontrada ou já baixada/cancelada.");
      if (!(o.valor > 0)) throw falha("Informe o valor pago.");
      if (o.valor > p.valor) throw falha("O valor pago (" + o.valor + ") é maior que o devido (" + p.valor + ").");
      const resta = r2(p.valor - o.valor), gera = o.gerarRestante !== false; let novo = null;
      if (resta > 0 && gera) {
        if (o.vencimento && o.vencimento < hoje) throw falha("O vencimento do restante não pode estar no passado.");
        const orig = p.valor; p.valor = o.valor;
        novo = novaCobranca(p.booking_id, { tipo: p.tipo, numero: p.numero, total_parcelas: p.total_parcelas, descricao: "Restante de: " + (p.descricao || p.tipo), valor: resta, vencimento: o.vencimento || (p.vencimento > hoje ? p.vencimento : hoje), damage_id: p.damage_id }); void orig;
      }
      pagar(p, o.forma || "pix", o.data || hoje, o.valor); p.comprovante_path = o.comprovante || p.comprovante_path;
      if (resta > 0) p.obs = (p.obs ? p.obs + " | " : "") + (gera ? "Pagamento parcial; restante em nova cobrança" : "Pagamento parcial; faltou " + resta);
      return espera({ pago_id: p.id, valor_pago: o.valor, restante: resta, restante_id: novo && novo.id });
    },
    editar: async (id, o) => { gestao(); const p = payments.find((x) => x.id === id); if (!p || p.status !== "aberto") throw falha("Só cobranças em aberto podem ser editadas."); if (o.valor != null) p.valor = o.valor; if (o.vencimento) p.vencimento = o.vencimento; if (o.descricao) p.descricao = o.descricao; return espera(null); },
    cancelar: async (id, motivo) => { gestao(); const p = payments.find((x) => x.id === id); if (!p || p.status !== "aberto") throw falha("Só cobranças em aberto podem ser canceladas."); p.status = "cancelado"; p.obs = motivo || null; const d = damages.find((x) => x.payment_id === id); if (d) { d.status = "registrado"; d.payment_id = null; } return espera(null); },
    estornar: async (id) => { soDona(); const p = payments.find((x) => x.id === id); if (!p) throw falha("Cobrança não encontrada.", "notfound"); p.status = "aberto"; p.pago_em = p.valor_pago = p.forma_pagamento = null; return espera(clone(p)); },
    adicionarTaxa: async (bid, tipo, valor, descricao, venc) => {
      gestao(); if (!evento(bid)) throw falha("Reserva não encontrada.", "notfound");
      const v = valor == null && tipo === "taxa_limpeza" ? CFG.taxa_limpeza : valor;
      if (!(v > 0)) throw falha("Informe o valor da taxa.");
      return espera(novaCobranca(bid, { tipo, descricao: descricao || ({ hora_excedente: "Hora excedente", taxa_limpeza: "Taxa de limpeza", outros: "Outros" }[tipo]), valor: v, vencimento: venc || hoje }).id);
    },
    comprovante: async (file, pid) => { gestao(); return guardar("payments/" + pid, file); },
    comprovanteDespesa: async (file, eid) => { gestao(); return guardar("despesas/" + eid, file); },
    comprovanteUrl: async (p) => urlArquivo(p),
    despesas: async () => { gestao(); return espera(clone(expenses).sort((a, b) => b.data.localeCompare(a.data))); },
    criarDespesa: async (row) => { gestao(); const e = Object.assign({ id: uid("x"), pago: true, forma_pagamento: null, fornecedor: null, comprovante_path: null, booking_id: null }, row); expenses.push(e); return espera(clone(e)); },
    salvarDespesa: async (id, row) => { gestao(); const e = expenses.find((x) => x.id === id); if (!e) throw falha("Registro não encontrado.", "notfound"); Object.assign(e, row); return espera(clone(e)); },
    apagarDespesa: async (id) => { soDona(); const i = expenses.findIndex((x) => x.id === id); if (i > -1) expenses.splice(i, 1); return espera(null); },
    fluxoCaixa: async () => {
      gestao(); const m = {};
      const get = (k) => (m[k] = m[k] || { mes: k, entradas: 0, saidas: 0, saldo: 0, a_receber: 0 });
      payments.forEach((p) => { if (p.status === "pago") get(mes(p.pago_em)).entradas += p.valor_pago; else if (p.status === "aberto") get(mes(p.vencimento)).a_receber += p.valor; });
      expenses.forEach((e) => { if (e.pago) get(mes(e.data)).saidas += e.valor; });
      return espera(Object.keys(m).sort().map((k) => { const r = m[k]; r.entradas = r2(r.entradas); r.saidas = r2(r.saidas); r.a_receber = r2(r.a_receber); r.saldo = r2(r.entradas - r.saidas); return r; }));
    },
    resumo: async () => {
      gestao(); const abertos = payments.filter((p) => p.status === "aberto" && ativa(evento(p.booking_id)));
      const soma = (l) => r2(l.reduce((s, p) => s + p.valor, 0)), m = mes(hoje);
      return espera({
        a_receber: soma(abertos), atrasado: soma(abertos.filter((p) => p.vencimento < hoje)), vence_7_dias: soma(abertos.filter((p) => p.vencimento >= hoje && p.vencimento <= D(7))),
        recebido_mes: r2(payments.filter((p) => p.status === "pago" && mes(p.pago_em) === m).reduce((s, p) => s + p.valor_pago, 0)),
        despesas_mes: r2(expenses.filter((e) => e.pago && mes(e.data) === m).reduce((s, e) => s + e.valor, 0)),
      });
    },
    alertasCancelamento: async () => {
      gestao(); const out = [];
      bookings.filter(ativa).forEach((b) => {
        const venc = payments.filter((p) => p.booking_id === b.id && p.status === "aberto" && ["sinal", "saldo", "parcela"].indexOf(p.tipo) > -1 && p.vencimento < hoje);
        if (!venc.length) return;
        out.push({ booking_id: b.id, data_evento: b.data, cliente: b.cliente, telefone: b.telefone, dias_atraso: Math.max.apply(null, venc.map((p) => SFX.diasEntre(p.vencimento, hoje))), valor_em_atraso: r2(venc.reduce((s, p) => s + p.valor, 0)), total_ja_pago: r2(payments.filter((p) => p.booking_id === b.id && p.status === "pago").reduce((s, p) => s + p.valor_pago, 0)) });
      });
      return espera(out.sort((a, b) => b.dias_atraso - a.dias_atraso));
    },
  };

  /* contratos */
  function sincContrato(bid) {
    const b = evento(bid), c = contracts.filter((x) => x.booking_id === bid && x.status !== "cancelado")[0];
    if (b) b.contrato_status = c ? c.status : "nao_enviado";
  }
  const achaC = (id) => { const c = contracts.find((x) => x.id === id); if (!c) throw falha("Contrato não encontrado.", "notfound"); return c; };
  A.contratos = {
    daReserva: async (bid) => { gestao(); return espera(clone(contracts.filter((c) => c.booking_id === bid).reverse())); },
    criar: async (bid) => {
      gestao(); if (!evento(bid)) throw falha("Reserva não encontrada.", "notfound");
      if (contracts.some((c) => c.booking_id === bid && c.status !== "cancelado")) throw falha("Esta reserva já tem um contrato ativo.");
      const c = novoContrato(bid, {}); sincContrato(bid); return espera({ id: c.id, token: c.token, expira_em: c.token_expira_em });
    },
    marcarEnviado: async (id) => { gestao(); const c = achaC(id); if (c.status === "nao_enviado") { c.status = "enviado"; c.enviado_em = agora(); sincContrato(c.booking_id); } return espera(null); },
    renovarLink: async (id) => {
      gestao(); const c = achaC(id); if (c.status === "assinado" || c.status === "cancelado") throw falha("Contrato assinado ou cancelado não pode ter novo link.");
      c.token = hex(64); c.token_expira_em = new Date(Date.now() + 30 * 864e5).toISOString(); return espera({ id: c.id, token: c.token, expira_em: c.token_expira_em });
    },
    cancelar: async (id) => { gestao(); const c = achaC(id); if (c.status === "assinado") throw falha("Contrato assinado não pode ser cancelado."); c.status = "cancelado"; sincContrato(c.booking_id); return espera(null); },
    linkAssinatura: (token) => location.origin + location.pathname.replace(/[^/]*$/, "") + "assinar.html?t=" + token,
    pdfUrl: async (path) => {
      if (!pdfCache[path]) {
        const c = contracts.find((x) => x.pdf_path === path) || {}, b = evento(c.booking_id) || {};
        pdfCache[path] = gerarPdf(["TERMO DE LOCACAO - SOPHIA FESTAS (DEMONSTRACAO)", "", "Locatario: " + (c.nome_assinante || b.cliente || ""), "Data da festa: " + SFX.dataBR(b.data), "Assinado em: " + SFX.dataHoraBR(c.assinado_em), "Codigo de verificacao: " + String(c.hash_documento || "").slice(0, 16), "", "Este PDF e apenas um exemplo do modo demonstracao."]);
      }
      return espera(pdfCache[path]);
    },
    assinaturaUrl: async () => espera(placeholder("assinatura desenhada")),
    simularAssinatura: async (id) => {   // só existe na demonstração: faz o papel do cliente na página pública
      const c = achaC(id), b = evento(c.booking_id);
      c.status = "assinado"; c.assinado_em = agora(); c.nome_assinante = b.cliente + " (demo)"; c.hash_documento = hex(64); c.pdf_path = c.id + "/contrato.pdf"; c.visualizado_em = c.visualizado_em || agora();
      sincContrato(c.booking_id); return espera(null);
    },
  };

  /* vistoria */
  const achaV = (id) => { const v = inspections.find((x) => x.id === id); if (!v) throw falha("Vistoria não encontrada.", "notfound"); return v; };
  A.vistoria = {
    iniciar: async (bid, tipo) => {
      let v = inspections.find((x) => x.booking_id === bid && x.tipo === tipo); if (!v) { if (!evento(bid)) throw falha("Reserva não encontrada.", "notfound"); v = criarVistoria(bid, tipo); }
      return espera(v.id);
    },
    daReserva: async (bid) => espera(clone(inspections.filter((v) => v.booking_id === bid))),
    itens: async (vid) => espera(clone(items.filter((i) => i.inspection_id === vid))),
    marcarItem: async (id, o) => {
      const i = items.find((x) => x.id === id); if (!i) throw falha("Item não encontrado.", "notfound");
      if (achaV(i.inspection_id).status === "concluida" && papelAtual() === "operacional") throw falha("Vistoria concluída: só a gestão pode reabrir.");
      if (o.situacao === "problema" && (!o.descricao || !(o.fotos || []).length)) { const e = falha("Algum dado não passou na validação. Confira os campos.", "23514"); throw e; }
      Object.assign(i, { situacao: o.situacao, descricao: o.descricao || null, fotos: o.fotos || [], atualizado_em: agora() }); return espera(clone(i));
    },
    foto: async (file, vid) => guardar("inspections/" + vid, file),
    fotoUrl: async (p) => urlArquivo(p),
    concluir: async (vid) => {
      const v = achaV(vid), n = items.filter((i) => i.inspection_id === vid && i.situacao === "pendente").length;
      if (n) throw falha("Ainda há " + n + " item(ns) pendente(s) na vistoria. Marque todos antes de concluir.");
      v.status = "concluida"; v.concluida_em = agora(); return espera(null);
    },
    reabrir: async (vid) => { gestao(); const v = achaV(vid); v.status = "em_andamento"; v.concluida_em = null; return espera(null); },
    comparacao: async (bid) => {
      const e = inspections.find((v) => v.booking_id === bid && v.tipo === "entrada"), s = inspections.find((v) => v.booking_id === bid && v.tipo === "saida");
      if (!s) return espera([]);
      return espera(items.filter((i) => i.inspection_id === s.id).map((i) => {
        const ie = e && items.find((x) => x.inspection_id === e.id && x.grupo === i.grupo && x.item === i.item) || {};
        return { booking_id: bid, grupo: i.grupo, item: i.item, situacao_entrada: ie.situacao || null, situacao_saida: i.situacao, descricao_entrada: ie.descricao || null, descricao_saida: i.descricao, fotos_entrada: ie.fotos || [], fotos_saida: i.fotos, novo_problema: i.situacao === "problema" && ie.situacao !== "problema" };
      }).sort((a, b) => (b.novo_problema ? 1 : 0) - (a.novo_problema ? 1 : 0)));
    },
    gerarDanos: async (bid) => {
      gestao(); const s = inspections.find((v) => v.booking_id === bid && v.tipo === "saida"), e = inspections.find((v) => v.booking_id === bid && v.tipo === "entrada");
      if (!s) throw falha("Esta reserva não tem vistoria de saída."); let n = 0;
      items.filter((i) => i.inspection_id === s.id && i.situacao === "problema").forEach((i) => {
        const antes = e && items.find((x) => x.inspection_id === e.id && x.grupo === i.grupo && x.item === i.item);
        if ((antes && antes.situacao === "problema") || damages.some((d) => d.inspection_item_id === i.id)) return;
        damages.push({ id: uid("m"), booking_id: bid, inspection_item_id: i.id, grupo: i.grupo, item: i.item, descricao: i.descricao, fotos: i.fotos.slice(), valor_conserto: (reposicao[i.item] || 0), status: "registrado", payment_id: null, motivo_abono: null, criado_em: agora() }); n++;
      });
      return espera(n);
    },
    danos: async (bid) => { gestao(); return espera(clone(damages.filter((d) => !bid || d.booking_id === bid))); },
    cobrarDano: async (id, valor, venc) => {
      gestao(); const d = damages.find((x) => x.id === id); if (!d) throw falha("Dano não encontrado.", "notfound");
      if (d.status !== "registrado") throw falha("Este dano já foi cobrado ou abonado.");
      const v = valor != null ? valor : d.valor_conserto; if (!(v > 0)) throw falha("Informe o valor do conserto.");
      const p = novaCobranca(d.booking_id, { tipo: "dano", descricao: "Dano: " + d.item, valor: v, vencimento: venc || SFX.addDias(hoje, 7), damage_id: d.id });
      d.status = "cobrado"; d.payment_id = p.id; d.valor_conserto = v; return espera(p.id);
    },
    abonarDano: async (id, motivo) => { gestao(); const d = damages.find((x) => x.id === id); if (!d) throw falha("Dano não encontrado.", "notfound"); if (!String(motivo || "").trim()) throw falha("Informe o motivo do abono."); d.status = "abonado"; d.motivo_abono = motivo; return espera(null); },
    itensDaCasa: async () => espera(clone(casa)),
  };

  /* manutenção */
  A.manutencao = {
    listar: async (status) => espera(clone(tickets.filter((t) => !status || t.status === status)).sort((a, b) => b.aberto_em.localeCompare(a.aberto_em))),
    criar: async (row) => { const t = Object.assign({ id: uid("t"), descricao: null, local_item: null, house_item_id: null, booking_id: null, prioridade: "media", status: "aberto", responsavel_id: null, responsavel_nome: null, fotos: [], aberto_por: papelAtual(), aberto_em: agora(), concluido_em: null }, row); tickets.push(t); return espera(clone(t)); },
    atualizar: async (id, row) => {
      const t = tickets.find((x) => x.id === id); if (!t) throw falha("Registro não encontrado ou sem permissão para alterar.", "notfound");
      if (papelAtual() === "operacional" && (row.status === "concluido" || row.status === "cancelado" || t.status === "concluido" || t.status === "cancelado")) throw falha("Sem permissão para esta ação.", "forbidden");
      Object.assign(t, row); return espera(clone(t));
    },
    foto: async (file, tid) => guardar("chamados/" + tid, file),
    concluir: async (id, custo, lancar) => {
      gestao(); const t = tickets.find((x) => x.id === id); if (!t) throw falha("Chamado não encontrado.", "notfound");
      t.status = "concluido"; t.concluido_em = agora(); let exp = null;
      if (custo > 0) { if (lancar) { exp = { id: uid("x"), categoria: "manutencao", descricao: "Manutenção: " + t.titulo, valor: custo, data: hoje, pago: true, forma_pagamento: null, fornecedor: t.responsavel_nome, comprovante_path: null, booking_id: null }; expenses.push(exp); } custos.push({ ticket_id: id, custo, expense_id: exp && exp.id, obs: null }); }
      return espera(null);
    },
    custos: async () => { gestao(); return espera(clone(custos)); },
  };

  A.signedUrl = async (b, p) => urlArquivo(p);
  A.paraCSV = (r) => String(r.length);
  window.SFXDemo = A;
})();
