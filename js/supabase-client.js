/* =========================================================
   Cliente mínimo do Supabase (REST + Auth GoTrue), sem bibliotecas.
   Lê window.SOPHIA_SUPABASE (js/supabase-config.js). Se url/anonKey estiverem
   vazios, window.SophiaDB.enabled é false e a agenda segue em modo local.
   Usa só a chave anon pública; o acesso real é controlado pelo RLS do banco.
   Nunca registra tokens no console.
   ========================================================= */
(function () {
  const cfg = window.SOPHIA_SUPABASE || {};
  const url = String(cfg.url || "").trim().replace(/\/+$/, "");
  const anon = String(cfg.anonKey || "").trim();
  // https obrigatório; http só em localhost (testes locais)
  const enabled = (/^https:\/\/[^\s/]+$/i.test(url) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(url)) && anon.length > 20;
  const SKEY = "sophia.sb.session";

  if (!enabled) { window.SophiaDB = { enabled: false }; return; }

  /* ---------- erros amigáveis ---------- */
  function fail(friendly, status, code) {
    const e = new Error(friendly);
    e.friendly = friendly; e.status = status || 0; e.code = code || "";
    return e;
  }
  function explain(status, body) {
    const b = body && typeof body === "object" ? body : {};
    const code = String(b.error_code || b.code || "");
    const msg = String(b.msg || b.message || b.error_description || b.error || "").toLowerCase();
    if (code === "P0001" && b.message) return fail(String(b.message), status, "rule");      // regra de negócio escrita em português no banco
    if (code === "PT429") return fail(String(b.message || "Muitos pedidos em pouco tempo. Tente de novo mais tarde."), 429, "rate");
    if (code === "23503") return fail("Este registro está em uso (tem pagamentos, contrato ou outros vínculos) e não pode ser apagado.", status, "23503");
    if (code === "23514") return fail("Algum dado não passou na validação. Confira os campos.", status, "23514");
    if (code === "42501" && b.message && !/permission denied|row-level security/i.test(String(b.message))) return fail(String(b.message), status, "forbidden");
    if (code === "23505") return fail("Já existe uma reserva ativa nesta data. Cancele ou mude a data de uma delas.", status, "23505");
    if (code === "invalid_credentials" || msg.includes("invalid login")) return fail("E-mail ou senha incorretos.", status, "invalid_credentials");
    if (code === "email_not_confirmed") return fail("Este e-mail ainda não foi confirmado.", status, code);
    if (code === "weak_password" || msg.includes("password should")) return fail("Senha fraca. Use pelo menos 8 caracteres.", status, "weak_password");
    if (code === "same_password") return fail("Escolha uma senha diferente da atual.", status, code);
    if (status === 429 || code === "over_request_rate_limit" || code === "over_email_send_rate_limit") return fail("Muitas tentativas. Aguarde alguns minutos e tente de novo.", status, "rate");
    if (status === 401 || msg.includes("jwt")) return fail("Sua sessão expirou. Entre novamente.", status, "auth");
    if (status === 403 || code === "42501") return fail("Sem permissão para esta ação.", status, "forbidden");
    if (status >= 500) return fail("O servidor está com problemas. Tente de novo em instantes.", status, "server");
    return fail("Não foi possível concluir a operação.", status, code || "unknown");
  }

  /* ---------- sessão (guardada só neste navegador) ---------- */
  let session = null;
  try { session = JSON.parse(localStorage.getItem(SKEY) || "null"); } catch (e) { session = null; }
  if (session && !(session.access_token && session.refresh_token)) session = null;
  function setSession(s) {
    session = s;
    try { if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); } catch (e) {}
  }
  const fromTokenResponse = (b) => ({
    access_token: b.access_token, refresh_token: b.refresh_token,
    expires_at: b.expires_at || Math.floor(Date.now() / 1000) + (Number(b.expires_in) || 3600),
    user: b.user ? { id: b.user.id, email: b.user.email } : (session && session.user) || null,
  });

  async function raw(path, { method = "GET", body, token, headers = {} } = {}) {
    let res;
    try {
      res = await fetch(url + path, {
        method,
        headers: Object.assign({ apikey: anon, Authorization: "Bearer " + (token || anon), "Content-Type": "application/json" }, headers),
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (e) {
      throw fail("Sem conexão com o servidor. Verifique a internet e tente de novo.", 0, "network");
    }
    let data = null;
    const text = await res.text();
    if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (!res.ok) throw explain(res.status, data);
    return data;
  }

  let refreshing = null;
  function refresh() {
    if (!session) return Promise.reject(fail("Sua sessão expirou. Entre novamente.", 401, "auth"));
    if (!refreshing) {
      refreshing = raw("/auth/v1/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: session.refresh_token } })
        .then((b) => { setSession(fromTokenResponse(b)); })
        .catch((e) => { if (e.code !== "network") setSession(null); throw e.code === "network" ? e : fail("Sua sessão expirou. Entre novamente.", 401, "auth"); })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }
  async function token() {
    if (!session) throw fail("Sua sessão expirou. Entre novamente.", 401, "auth");
    if (session.expires_at - 30 < Date.now() / 1000) await refresh();
    return session.access_token;
  }
  // chamada autenticada; se o token for recusado, renova uma vez e repete
  async function authed(path, opts) {
    try { return await raw(path, Object.assign({}, opts, { token: await token() })); }
    catch (e) {
      if (e.status !== 401 || !session) throw e;
      await refresh();
      return raw(path, Object.assign({}, opts, { token: session.access_token }));
    }
  }

  /* ---------- autenticação ---------- */
  async function signIn(email, password) {
    const b = await raw("/auth/v1/token?grant_type=password", { method: "POST", body: { email, password } });
    setSession(fromTokenResponse(b));
    return session.user;
  }
  async function signOut() {
    const t = session && session.access_token;
    setSession(null);
    if (t) { try { await raw("/auth/v1/logout", { method: "POST", token: t }); } catch (e) {} }
  }
  // sessão guardada de visitas anteriores (renova se preciso); null se não houver
  async function restore() {
    if (!session) return null;
    try { await token(); return session.user; }
    catch (e) { if (e.code === "network") throw e; return null; }
  }
  async function recover(email) {
    const back = location.origin + location.pathname;
    await raw("/auth/v1/recover?redirect_to=" + encodeURIComponent(back), { method: "POST", body: { email } });
  }
  // volta do link de e-mail ("esqueci minha senha"): o Supabase manda os tokens no #hash
  async function consumeRecoveryHash() {
    const h = location.hash.replace(/^#/, "");
    if (!h.includes("access_token") && !h.includes("error")) return { recovery: false };
    const p = new URLSearchParams(h);
    try { history.replaceState(null, "", location.pathname + location.search); } catch (e) {}
    if (p.get("error")) return { recovery: false, error: "O link é inválido ou expirou. Peça um novo em “Esqueci minha senha”." };
    if (p.get("type") !== "recovery" || !p.get("access_token")) return { recovery: false };
    setSession({
      access_token: p.get("access_token"), refresh_token: p.get("refresh_token") || "",
      expires_at: Number(p.get("expires_at")) || Math.floor(Date.now() / 1000) + (Number(p.get("expires_in")) || 3600), user: null,
    });
    try {
      const u = await raw("/auth/v1/user", { token: session.access_token });
      session.user = { id: u.id, email: u.email }; setSession(session);
    } catch (e) { setSession(null); return { recovery: false, error: "O link é inválido ou expirou. Peça um novo em “Esqueci minha senha”." }; }
    return { recovery: true };
  }
  async function updatePassword(password) {
    await authed("/auth/v1/user", { method: "PUT", body: { password } });
  }
  const user = () => (session && session.user) || null;

  /* ---------- dados (PostgREST; o RLS decide quem pode o quê) ---------- */
  async function isAdmin() {
    const u = user();
    if (!u) return false;
    const rows = await authed("/rest/v1/profiles?select=id&ativo=eq.true&papel=in.(dona,gerente)&id=eq." + encodeURIComponent(u.id));
    return Array.isArray(rows) && rows.length > 0;
  }
  const list = () => authed("/rest/v1/bookings?select=*&order=data.asc");
  async function insert(row) {
    const r = await authed("/rest/v1/bookings", { method: "POST", body: row, headers: { Prefer: "return=representation" } });
    if (!Array.isArray(r) || !r[0]) throw fail("O servidor não confirmou a gravação.", 0, "empty");
    return r[0];
  }
  async function update(id, row) {
    const r = await authed("/rest/v1/bookings?id=eq." + encodeURIComponent(id), { method: "PATCH", body: row, headers: { Prefer: "return=representation" } });
    if (!Array.isArray(r) || !r[0]) throw fail("Reserva não encontrada (pode ter sido removida em outro dispositivo).", 404, "notfound");
    return r[0];
  }
  async function remove(id) {
    const r = await authed("/rest/v1/bookings?id=eq." + encodeURIComponent(id), { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (Array.isArray(r) && r.length === 0) throw fail("Só a dona pode excluir reservas. Use Cancelar para liberar a data.", 403, "forbidden");
  }

  /* =====================================================================
     Módulos do painel (Fases 0 a 5). Tudo passa pelo RLS do banco: se o papel não pode, o servidor recusa.
     Documentação de cada função, tabela e RPC: supabase/API.md
     Chamadas "públicas" (sem login): bookedDates, leads.criar, contratos.porToken/enviarAssinatura/assinar.
     ===================================================================== */
  const enc = encodeURIComponent;
  // monta /rest/v1/<tabela>?select=..&col=op.valor&order=..&limit=..
  function qs(opts) {
    opts = opts || {};
    const p = [];
    p.push("select=" + (opts.select || "*").replace(/\s+/g, ""));
    Object.keys(opts.where || {}).forEach((k) => {
      const v = opts.where[k];
      const m = /^(eq|neq|gt|gte|lt|lte|like|ilike|is|not)\.([\s\S]*)$/.exec(String(v));
      // o valor SEMPRE é codificado (& # + % etc. não podem escapar para a URL); o operador fica de fora
      p.push(enc(k) + "=" + (m ? m[1] + "." + enc(m[2]) : "eq." + enc(v)));
    });
    if (opts.order) p.push("order=" + opts.order);
    if (opts.limit) p.push("limit=" + Number(opts.limit));
    if (opts.offset) p.push("offset=" + Number(opts.offset));
    return "?" + p.join("&");
  }
  // texto digitado pelo usuário num filtro ilike/like: tira os caracteres que o PostgREST trata como sintaxe (* , ( ) \ %)
  const likeSeguro = (t) => String(t == null ? "" : t).replace(/[*,()\\%_]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  const get = (table, opts) => authed("/rest/v1/" + table + qs(opts));
  async function one(table, opts) { const r = await get(table, Object.assign({}, opts, { limit: 1 })); return (r && r[0]) || null; }
  async function post(table, row) {
    const r = await authed("/rest/v1/" + table, { method: "POST", body: row, headers: { Prefer: "return=representation" } });
    if (!Array.isArray(r) || !r[0]) throw fail("O servidor não confirmou a gravação.", 0, "empty");
    return Array.isArray(row) ? r : r[0];
  }
  async function patch(table, id, row) {
    const r = await authed("/rest/v1/" + table + "?id=eq." + enc(id), { method: "PATCH", body: row, headers: { Prefer: "return=representation" } });
    if (!Array.isArray(r) || !r[0]) throw fail("Registro não encontrado ou sem permissão para alterar.", 404, "notfound");
    return r[0];
  }
  async function del(table, id) {
    const r = await authed("/rest/v1/" + table + "?id=eq." + enc(id), { method: "DELETE", headers: { Prefer: "return=representation" } });
    if (Array.isArray(r) && r.length === 0) throw fail("Sem permissão para apagar (só a dona apaga) ou o registro já não existe.", 403, "forbidden");
    return r;
  }
  const rpc = (name, args) => authed("/rest/v1/rpc/" + name, { method: "POST", body: args || {} });
  const rpcPublic = (name, args) => raw("/rest/v1/rpc/" + name, { method: "POST", body: args || {} });   // só chave anon

  /* ---------- Storage ---------- */
  async function rawUpload(path, blob, contentType, token) {
    let res;
    try {
      res = await fetch(url + "/storage/v1/object/" + path, {
        method: "POST",
        headers: { apikey: anon, Authorization: "Bearer " + (token || anon), "Content-Type": contentType || blob.type || "application/octet-stream", "x-upsert": "false" },
        body: blob,
      });
    } catch (e) { throw fail("Sem conexão com o servidor. Verifique a internet e tente de novo.", 0, "network"); }
    let data = null; try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw explain(String(data && data.statusCode) === "403" ? 403 : res.status, { message: data && (data.message || data.error) });
    return data;
  }
  const safeName = (n) => String(n || "arquivo").toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-60) || "arquivo";
  // envia como usuário logado (vistorias, comprovantes); devolve o caminho para gravar no banco
  async function upload(bucket, folder, file, name) {
    const path = folder.replace(/^\/+|\/+$/g, "") + "/" + Date.now() + "-" + safeName(name || file.name);
    await rawUpload(bucket + "/" + path, file, file.type, await token());
    return path;
  }
  // link temporário (padrão 1 h) para ver/baixar arquivo privado
  async function signedUrl(bucket, path, seconds) {
    const r = await authed("/storage/v1/object/sign/" + bucket + "/" + path, { method: "POST", body: { expiresIn: seconds || 3600 } });
    return url + "/storage/v1" + r.signedURL;
  }

  /* ---------- Fase 0: papéis, usuários, auditoria, configurações ---------- */
  let meCache = null;
  const perfil = {
    async me(force) {
      const u = user(); if (!u) return null;
      if (!force && meCache && meCache.id === u.id) return meCache;
      meCache = await one("profiles", { where: { id: u.id } });
      return meCache;
    },
    async papel() { const m = await perfil.me(); return m && m.ativo ? m.papel : null; },           // 'dona' | 'gerente' | 'operacional' | null
    async pode(...papeis) { return papeis.indexOf(await perfil.papel()) !== -1; },
    // dona: gerenciar usuários
    listar: () => get("profiles", { order: "nome.asc" }),
    alterar: (id, patchRow) => patch("profiles", id, patchRow),                                       // { papel, ativo, nome }
  };
  const auditoria = {
    listar: (f) => { f = f || {}; return get("audit_log", { where: Object.assign({}, f.tabela && { tabela: f.tabela }, f.registro && { registro_id: f.registro }, f.usuario && { usuario_id: f.usuario }), order: "em.desc", limit: f.limit || 100 }); },
  };
  const config = {
    listar: () => get("configuracoes", { order: "chave.asc" }),
    salvar: (chave, valor) => authed("/rest/v1/configuracoes?chave=eq." + enc(chave), { method: "PATCH", body: { valor }, headers: { Prefer: "return=representation" } }),   // só dona
  };
  // operacional: agenda resumida (sem valores/telefone). Gestão também pode usar.
  const agendaEquipe = (de, ate) => rpc("agenda_equipe", { p_de: de || null, p_ate: ate || null });
  // site público: datas confirmadas
  const bookedDates = () => rpcPublic("booked_dates");

  /* ---------- Fase 1: clientes e leads ---------- */
  const clientes = {
    listar: (busca) => { const b = likeSeguro(busca); return get("clients", { order: "nome.asc", where: b ? { nome: "ilike.*" + b + "*" } : {}, limit: 200 }); },
    obter: (id) => one("clients", { where: { id } }),
    // ficha completa: festas, pagamentos e contratos
    ficha: (id) => one("clients", { where: { id }, select: "*,bookings(*,payments(*),contracts(id,status,versao_numero,assinado_em,pdf_path)),leads(id,status,criado_em,origem)" }),
    criar: (row) => post("clients", row),
    salvar: (id, row) => patch("clients", id, row),
    // LGPD, só dona. Limpa cliente, reservas, leads, WhatsApp, contratos e auditoria; depois apaga os arquivos (assinatura, documento, PDF).
    // Devolve { ok, arquivos, mantido[] (o que permanece e por quê), arquivos_removidos, arquivos_falharam }
    anonimizar: async (id) => {
      const r = await rpc("anonimizar_cliente", { p_client_id: id });
      const por = {}; (r.arquivos || []).forEach((a) => { (por[a.bucket] = por[a.bucket] || []).push(a.path); });
      let ok = 0, falhou = 0;
      for (const b of Object.keys(por)) {
        try { await authed("/storage/v1/object/" + b, { method: "DELETE", body: { prefixes: por[b] } }); ok += por[b].length; }
        catch (e) { falhou += por[b].length; }
      }
      return Object.assign({}, r, { arquivos_removidos: ok, arquivos_falharam: falhou });
    },
  };
  const leads = {
    // PÚBLICO (formulário de orçamento do site). Não precisa de login.
    criar: async (d) => { const r = await leads._criar(d); if (r && r.ok === false) throw fail(r.mensagem || "Muitos pedidos em pouco tempo. Chame a gente pelo WhatsApp.", 429, "rate"); return r; },
    _criar: (d) => rpcPublic("criar_lead", {
      p_nome: d.nome, p_telefone: d.telefone, p_email: d.email || null, p_data_evento: d.dataEvento || null,
      p_tipo_evento: d.tipoEvento || null, p_convidados: d.convidados ? Number(d.convidados) : null, p_mensagem: d.mensagem || null,
      p_origem: d.origem || "site", p_consentimento: !!d.consentimento, p_website: d.website || null, p_utm: d.utm || null,
    }),
    listar: (status) => get("leads", { order: "criado_em.desc", where: status ? { status } : {}, limit: 300 }),
    obter: (id) => one("leads", { where: { id } }),
    salvar: (id, row) => patch("leads", id, row),                                                     // status, motivo_perda, ultimo_contato_em...
    perder: (id, motivo) => patch("leads", id, { status: "perdida", motivo_perda: motivo }),
    converter: (id, o) => { o = o || {}; return rpc("converter_lead_em_reserva", { p_lead_id: id, p_data: o.data || null, p_status: o.status || "pre", p_total: o.total || 0 }); },
    festaRealizada: (bookingId) => rpc("marcar_festa_realizada", { p_booking_id: bookingId }),
    funil: () => get("v_funil_leads"),
  };

  /* ---------- Fase 2: contratos ---------- */
  const contratos = {
    // equipe de gestão
    versoes: () => get("contract_versions", { order: "numero.desc", select: "id,numero,titulo,corpo,checklist,ativa,criado_em" }),
    publicarVersao: (corpo, checklist, titulo) => rpc("publicar_versao_contrato", { p_corpo: corpo, p_checklist: checklist, p_titulo: titulo || "Termo de locação" }),   // só dona
    daReserva: (bookingId) => get("contracts", { where: { booking_id: bookingId }, order: "criado_em.desc", select: "id,status,token,token_expira_em,versao_numero,enviado_em,visualizado_em,assinado_em,nome_assinante,pdf_path,hash_documento" }),
    criar: (bookingId) => rpc("criar_contrato", { p_booking_id: bookingId }),                          // -> { id, token, expira_em }
    marcarEnviado: (id) => rpc("marcar_contrato_enviado", { p_contract_id: id }),
    renovarLink: (id) => rpc("renovar_link_contrato", { p_contract_id: id }),
    cancelar: (id) => rpc("cancelar_contrato", { p_contract_id: id }),
    linkAssinatura: (token, base) => (base || location.origin + location.pathname.replace(/[^/]*$/, "")) + "assinar.html?t=" + token,   // ajuste "assinar.html" à página criada pela Mariposa
    pdfUrl: (path) => signedUrl("contratos", path, 600),
    assinaturaUrl: (path) => signedUrl("assinaturas", path, 600),
    // PÚBLICO (cliente com o link; sem login)
    porToken: (token) => rpcPublic("get_contract_by_token", { p_token: token }),
    enviarAssinatura: async (token, pngBlob, nome) => {          // 1º passo: sobe a imagem da assinatura desenhada (canvas.toBlob)
      const arq = safeName(nome || "assinatura") + ".png";
      await rawUpload("assinaturas/pendentes/" + token + "/" + arq, pngBlob, pngBlob.type || "image/png");
      return "pendentes/" + token + "/" + arq;
    },
    enviarDocumento: async (token, file) => {                    // opcional: foto do documento
      const arq = "doc-" + Date.now() + "-" + safeName(file.name);
      await rawUpload("assinaturas/pendentes/" + token + "/" + arq, file, file.type);
      return "pendentes/" + token + "/" + arq;
    },
    assinar: (d) => rpcPublic("sign_contract", {              // 2º passo
      p_token: d.token, p_nome: d.nome, p_cpf: d.cpf, p_telefone: d.telefone || null, p_checklist: d.checklist,   // { "Área externa": true, ... }
      p_aceite: !!d.aceite, p_aceite_lgpd: !!d.aceiteLgpd, p_assinatura_path: d.assinaturaPath, p_documento_path: d.documentoPath || null,
      p_user_agent: navigator.userAgent,
    }),
  };

  /* ---------- Fase 3: financeiro ---------- */
  const financeiro = {
    pagamentos: (f) => { f = f || {}; return get("v_pagamentos", { order: "vencimento.asc", where: Object.assign({}, f.booking && { booking_id: f.booking }, f.situacao && { situacao: f.situacao }, f.tipo && { tipo: f.tipo }), limit: f.limit || 300 }); },
    gerarCobrancas: (bookingId, parcelas, substituir) => rpc("gerar_cobrancas", { p_booking_id: bookingId, p_parcelas: parcelas || 1, p_substituir: !!substituir }),
    baixar: (id, o) => { o = o || {}; return rpc("baixar_pagamento", { p_id: id, p_valor_pago: o.valor || null, p_forma: o.forma || "pix", p_pago_em: o.data || null, p_comprovante_path: o.comprovante || null, p_obs: o.obs || null }); },
    // baixa parcial atômica: baixa o valor pago e, se faltou, cria a cobrança do restante (mesma transação). -> { pago_id, valor_pago, restante, restante_id }
    baixarParcial: (id, o) => { o = o || {}; return rpc("baixar_pagamento_parcial", { p_id: id, p_valor: o.valor, p_data: o.data || null, p_forma: o.forma || "pix", p_comprovante: o.comprovante || null, p_gerar_restante: o.gerarRestante !== false, p_venc: o.vencimento || null }); },
    editar: (id, o) => rpc("editar_pagamento", { p_id: id, p_valor: o.valor == null ? null : o.valor, p_vencimento: o.vencimento || null, p_descricao: o.descricao || null }),   // só cobrança aberta
    cancelar: (id, motivo) => rpc("cancelar_pagamento", { p_id: id, p_motivo: motivo || null }),
    estornar: (id) => rpc("estornar_pagamento", { p_id: id }),                                           // só dona
    adicionarTaxa: (bookingId, tipo, valor, descricao, vencimento) => rpc("adicionar_taxa_extra", { p_booking_id: bookingId, p_tipo: tipo, p_valor: valor == null ? null : valor, p_descricao: descricao || null, p_vencimento: vencimento || null }),
    comprovante: (file, paymentId) => upload("comprovantes", "payments/" + paymentId, file),
    comprovanteDespesa: (file, expenseId) => upload("comprovantes", "despesas/" + expenseId, file),
    comprovanteUrl: (path) => signedUrl("comprovantes", path, 600),
    despesas: (de, ate) => get("expenses", { order: "data.desc", where: Object.assign({}, de && { data: "gte." + de }), limit: 500 }),
    criarDespesa: (row) => post("expenses", row),
    salvarDespesa: (id, row) => patch("expenses", id, row),
    apagarDespesa: (id) => del("expenses", id),
    fluxoCaixa: () => get("v_fluxo_caixa"),
    resumo: () => one("v_resumo_financeiro"),
    alertasCancelamento: () => get("v_alertas_cancelamento", { order: "dias_atraso.desc" }),
  };

  /* ---------- Fase 4: vistoria e manutenção ---------- */
  const vistoria = {
    iniciar: (bookingId, tipo) => rpc("iniciar_vistoria", { p_booking_id: bookingId, p_tipo: tipo }),     // 'entrada' | 'saida' -> id
    daReserva: (bookingId) => get("inspections", { where: { booking_id: bookingId } }),
    itens: (inspectionId) => get("inspection_items", { where: { inspection_id: inspectionId }, order: "grupo.asc,item.asc" }),
    marcarItem: (itemId, o) => patch("inspection_items", itemId, { situacao: o.situacao, descricao: o.descricao || null, fotos: o.fotos || [] }),   // problema exige descricao + fotos
    foto: (file, inspectionId) => upload("vistorias", "inspections/" + inspectionId, file),
    fotoUrl: (path) => signedUrl("vistorias", path, 600),
    concluir: (inspectionId) => rpc("concluir_vistoria", { p_inspection_id: inspectionId }),
    reabrir: (inspectionId) => rpc("reabrir_vistoria", { p_inspection_id: inspectionId }),             // gestão
    comparacao: (bookingId) => get("v_vistoria_comparacao", { where: { booking_id: bookingId }, order: "grupo.asc,item.asc" }),
    // gestão: danos e cobrança
    gerarDanos: (bookingId) => rpc("gerar_danos_da_vistoria", { p_booking_id: bookingId }),            // -> quantidade criada
    danos: (bookingId) => get("damages", { where: bookingId ? { booking_id: bookingId } : {}, order: "criado_em.desc" }),
    cobrarDano: (id, valor, vencimento) => rpc("cobrar_dano", { p_damage_id: id, p_valor: valor == null ? null : valor, p_vencimento: vencimento || null }),
    abonarDano: (id, motivo) => rpc("abonar_dano", { p_damage_id: id, p_motivo: motivo }),
    itensDaCasa: () => get("house_items", { order: "grupo.asc,nome.asc" }),
  };
  const manutencao = {
    listar: (status) => get("maintenance_tickets", { order: "aberto_em.desc", where: status ? { status } : {}, limit: 300 }),
    criar: (row) => post("maintenance_tickets", row),                                                  // { titulo, descricao, prioridade, fotos[], local_item }
    atualizar: (id, row) => patch("maintenance_tickets", id, row),                                     // operacional: aberto/em_andamento
    foto: (file, ticketId) => upload("vistorias", "chamados/" + ticketId, file),
    concluir: (id, custo, lancarDespesa) => rpc("concluir_chamado", { p_ticket_id: id, p_custo: custo == null ? null : custo, p_lancar_despesa: !!lancarDespesa }),   // gestão
    custos: () => get("maintenance_costs"),
  };

  /* ---------- Fase 6: WhatsApp (fila manual, opt-out) e alertas de cancelamento ---------- */
  const whatsapp = {
    fila: () => get("whatsapp_log", { where: { status: "aguardando_envio_manual" }, order: "criado_em.asc", select: "id,template_chave,booking_id,telefone_digits,mensagem,wa_link,criado_em" }),
    historico: (f) => { f = f || {}; return get("whatsapp_log", { order: "criado_em.desc", where: Object.assign({}, f.booking && { booking_id: f.booking }, f.status && { status: f.status }), limit: f.limit || 200 }); },
    // abre o WhatsApp com a mensagem pronta; a tela chama marcarEnviado depois que a pessoa enviar
    abrir: (item) => { if (item && item.wa_link) window.open(item.wa_link, "_blank", "noopener"); },
    marcarEnviado: (id) => rpc("whatsapp_marcar_enviado", { p_log_id: id }),
    descartar: (id) => rpc("whatsapp_descartar", { p_log_id: id }),
    modelos: () => get("whatsapp_templates", { order: "chave.asc" }),
    salvarModelo: (chave, row) => authed("/rest/v1/whatsapp_templates?chave=eq." + enc(chave), { method: "PATCH", body: row, headers: { Prefer: "return=representation" } }),   // { corpo, ativo }
    optouts: () => get("whatsapp_optout", { order: "criado_em.desc" }),
    registrarOptout: (telefone, motivo) => rpc("whatsapp_registrar_optout", { p_telefone: telefone, p_motivo: motivo || null }),
    removerOptout: (telefone) => rpc("whatsapp_remover_optout", { p_telefone: telefone }),          // só dona
  };
  const alertas = {
    abertos: () => get("alertas_cancelamento", { where: { status: "aberto" }, order: "dias_atraso.desc", select: "*,bookings(data,cliente,telefone,status)" }),
    todos: (limit) => get("alertas_cancelamento", { order: "aberto_em.desc", limit: limit || 100, select: "*,bookings(data,cliente,status)" }),
    decidir: (id, decisao, obs) => rpc("alerta_cancelamento_decidir", { p_id: id, p_decisao: decisao, p_obs: obs || null }),   // 'pagou' | 'cancelar' | 'manter'
  };

  /* ---------- Fase 5: dashboard e relatórios ---------- */
  const dashboard = {
    resumo: () => rpc("dashboard_resumo"),
    faturamentoMensal: () => get("v_faturamento_mensal"),
    ocupacaoMensal: () => get("v_ocupacao_mensal"),
    ticketMedio: () => get("v_ticket_medio"),
    inadimplencia: () => one("v_inadimplencia"),
    origemLeads: () => get("v_origem_leads"),
    motivosPerda: () => get("v_motivos_perda"),
    datasProcuradas: (limit) => get("v_datas_procuradas", { limit: limit || 20 }),
    festasProximas: () => get("v_festas_proximas"),
  };
  // exportação para planilha: CSV com ; e BOM (abre direto no Excel em português)
  function paraCSV(rows, colunas) {
    rows = rows || []; const cols = colunas || (rows[0] ? Object.keys(rows[0]) : []);
    const cel = (v) => {
      const texto = typeof v === "string" || (v != null && typeof v === "object");
      v = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
      if (texto && /^[=+\-@\t\r]/.test(v)) v = "'" + v;          // planilha não pode executar como fórmula
      return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return "\ufeff" + [cols.join(";")].concat(rows.map((r) => cols.map((c) => cel(r[c])).join(";"))).join("\r\n");
  }
  function baixarCSV(nome, rows, colunas) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([paraCSV(rows, colunas)], { type: "text/csv;charset=utf-8" }));
    a.download = nome.replace(/\.csv$/i, "") + ".csv"; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  window.SophiaDB = {
    enabled: true, signIn, signOut, restore, recover, consumeRecoveryHash, updatePassword, user, isAdmin, list, insert, update, remove, fail,
    // novos (Fases 0 a 5)
    perfil, auditoria, config, agendaEquipe, bookedDates, clientes, leads, contratos, financeiro, vistoria, manutencao, dashboard, whatsapp, alertas,
    paraCSV, baixarCSV, signedUrl, upload, get, rpc,
  };
})();
