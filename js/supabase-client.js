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
    const rows = await authed("/rest/v1/profiles?select=id&papel=eq.admin&id=eq." + encodeURIComponent(u.id));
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
    await authed("/rest/v1/bookings?id=eq." + encodeURIComponent(id), { method: "DELETE" });
  }

  window.SophiaDB = { enabled: true, signIn, signOut, restore, recover, consumeRecoveryHash, updatePassword, user, isAdmin, list, insert, update, remove, fail };
})();
