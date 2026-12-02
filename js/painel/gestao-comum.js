/* =========================================================
   Painel — utilitários compartilhados dos módulos financeiro, contratos,
   vistoria e manutenção (window.SFX). Sem frameworks.
   - Monta elementos com segurança (textContent; nunca innerHTML com dado de usuário).
   - Escolhe a fonte de dados: SophiaDB (Supabase) ou, se o Supabase não estiver
     configurado, o modo demonstração (js/painel/gestao-demo.js, dados fictícios).
   Os módulos carregam este arquivo sozinhos (ver o início de cada módulo).
   ========================================================= */
(function () {
  if (window.SFX) return;
  const scriptEl = document.currentScript;
  const BASE = scriptEl && scriptEl.src ? scriptEl.src.replace(/[^/]*$/, "") : "js/painel/";
  const CSS_BASE = new URL("../../css/", BASE).href;

  const SFX = (window.SFX = {});
  let DB = window.SophiaDB || {};   // o painel (core.js) entrega o banco certo em ctx.db: ver SFX.pronto(ctx)
  SFX.demo = false;

  /* ---------- carregamento de arquivos ---------- */
  const cssFeitos = {};
  SFX.css = function (nome) {
    if (cssFeitos[nome]) return;
    cssFeitos[nome] = true;
    const l = document.createElement("link");
    l.rel = "stylesheet"; l.href = CSS_BASE + nome;
    document.head.appendChild(l);
  };
  function carregarJS(arquivo) {
    return new Promise((ok, falha) => {
      const s = document.createElement("script");
      s.src = BASE + arquivo; s.onload = ok;
      s.onerror = () => falha(new Error("Não foi possível carregar " + arquivo));
      document.head.appendChild(s);
    });
  }
  SFX.css("painel-gestao.css");

  /* ---------- DOM ---------- */
  // h("div", {class:"x", onclick:fn, dataset:{a:1}, text:"..."}, filho, [filhos], "texto")
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs && typeof attrs === "object" && !(attrs instanceof Node) && !Array.isArray(attrs)) {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v == null || v === false) return;
        if (k === "class") el.className = v;
        else if (k === "text") el.textContent = v;
        else if (k === "dataset") Object.keys(v).forEach((d) => (el.dataset[d] = v[d]));
        else if (k.slice(0, 2) === "on" && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "value") el.value = v;
        else if (k === "checked" || k === "disabled" || k === "hidden" || k === "selected" || k === "required" || k === "multiple") el[k] = !!v;
        else el.setAttribute(k, v === true ? "" : v);
      });
      add(el, Array.prototype.slice.call(arguments, 2));
    } else add(el, Array.prototype.slice.call(arguments, 1));
    return el;
  }
  function add(el, kids) {
    kids.forEach((k) => {
      if (k == null || k === false) return;
      if (Array.isArray(k)) add(el, k);
      else el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
    });
  }
  SFX.h = h;
  SFX.limpar = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  SFX.esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- formatação ---------- */
  const fmtBRL = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  SFX.brl = (n) => fmtBRL.format(Number(n) || 0);
  const pad = (n) => String(n).padStart(2, "0");
  SFX.hoje = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  SFX.dataBR = (iso) => { if (!iso) return "—"; const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? m[3] + "/" + m[2] + "/" + m[1] : String(iso); };
  SFX.dataHoraBR = (iso) => {
    if (!iso) return "—"; const d = new Date(iso); if (isNaN(d)) return String(iso);
    return pad(d.getDate()) + "/" + pad(d.getMonth() + 1) + "/" + d.getFullYear() + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  };
  const DIA = 86400000;
  const utc = (iso) => { const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/); return Date.UTC(+m[1], +m[2] - 1, +m[3]); };
  SFX.addDias = (iso, n) => { const d = new Date(utc(iso) + n * DIA); return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()); };
  SFX.diasEntre = (a, b) => Math.round((utc(b) - utc(a)) / DIA);   // b - a
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  SFX.mesCurto = (iso) => { const m = String(iso || "").match(/^(\d{4})-(\d{2})/); return m ? MESES[+m[2] - 1] + "/" + m[1] : "—"; };
  SFX.diaSemana = (iso) => ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(utc(iso)).getUTCDay()];
  // "1.234,56" | "1234.56" | "150" -> número (NaN se inválido)
  SFX.parseValor = (s) => {
    s = String(s == null ? "" : s).trim().replace(/[R$\s]/g, "");
    if (!s) return NaN;
    if (s.indexOf(",") > -1) s = s.replace(/\./g, "").replace(",", ".");
    const n = Number(s);
    return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
  };
  SFX.zapLink = (tel, msg) => {
    let d = String(tel || "").replace(/\D/g, "");
    if (d.length === 10 || d.length === 11) d = "55" + d;
    return "https://wa.me/" + d + (msg ? "?text=" + encodeURIComponent(msg) : "");
  };
  SFX.msgErro = (e) => (e && (e.friendly || e.message)) || "Não foi possível concluir a operação.";
  SFX.TIPO_EVENTO = { aniversario: "Aniversário", casamento: "Casamento", formatura: "Formatura", confraternizacao: "Confraternização", batizado: "Batizado", cha: "Chá", outro: "Outro" };
  SFX.nomeEvento = (t) => SFX.TIPO_EVENTO[t] || (t ? String(t).charAt(0).toUpperCase() + String(t).slice(1) : "Evento");

  /* ---------- peças de interface ---------- */
  SFX.badge = (texto, tom) => h("span", { class: "sfx-badge " + (tom || "mute"), text: texto });
  SFX.btn = (texto, opts) => {
    opts = opts || {};
    return h("button", Object.assign({ type: "button", class: "sfx-btn " + (opts.tipo || "ghost") + (opts.mini ? " mini" : ""), text: texto }, opts.attrs || {}, opts.onclick ? { onclick: opts.onclick } : {}));
  };
  SFX.vazio = (texto) => h("div", { class: "sfx-vazio", text: texto });
  SFX.carregando = (texto) => h("div", { class: "sfx-vazio sfx-carregando", text: texto || "Carregando…" });
  SFX.erroBox = (e, retry) => h("div", { class: "sfx-erro", role: "alert" }, h("span", { text: SFX.msgErro(e) }), retry ? SFX.btn("Tentar de novo", { mini: true, onclick: retry }) : null);
  SFX.campo = (rotulo, input, dica) => { const id = "sfx" + Math.random().toString(36).slice(2, 8); input.id = id; return h("div", { class: "sfx-campo" }, h("label", { for: id, text: rotulo }), input, dica ? h("small", { text: dica }) : null); };
  SFX.chips = (opcoes, atual, onChange) => {
    const box = h("div", { class: "sfx-chips", role: "group" });
    opcoes.forEach((o) => {
      const b = h("button", { type: "button", class: "sfx-chip" + (o.v === atual ? " on" : ""), text: o.t, onclick: () => {
        Array.prototype.forEach.call(box.children, (c) => c.classList.remove("on")); b.classList.add("on"); onChange(o.v);
      } });
      box.appendChild(b);
    });
    return box;
  };
  // abas: itens [{id,t}] ; troca chama onChange(id)
  SFX.abas = (itens, atual, onChange) => {
    const box = h("div", { class: "sfx-abas", role: "tablist" });
    itens.forEach((it) => {
      const b = h("button", { type: "button", role: "tab", class: "sfx-aba" + (it.id === atual ? " on" : ""), text: it.t, onclick: () => {
        Array.prototype.forEach.call(box.children, (c) => { c.classList.remove("on"); c.setAttribute("aria-selected", "false"); });
        b.classList.add("on"); b.setAttribute("aria-selected", "true"); onChange(it.id);
      } });
      b.setAttribute("aria-selected", it.id === atual ? "true" : "false");
      box.appendChild(b);
    });
    return box;
  };
  // executa fn com o botão travado (evita clique duplo) e mostra erro em toast
  SFX.tarefa = async (btn, fn) => {
    if (btn.disabled) return;
    const t = btn.textContent; btn.disabled = true; btn.classList.add("busy");
    try { return await fn(); }
    catch (e) { SFX.toast(SFX.msgErro(e), "erro"); }
    finally { btn.disabled = false; btn.classList.remove("busy"); btn.textContent = t; }
  };

  let toastBox = null;
  SFX.toast = (msg, tom) => {
    if (!toastBox) { toastBox = h("div", { class: "sfx-toasts", "aria-live": "polite" }); document.body.appendChild(toastBox); }
    const t = h("div", { class: "sfx-toast " + (tom || "ok"), text: msg });
    toastBox.appendChild(t);
    setTimeout(() => { t.classList.add("sai"); setTimeout(() => t.remove(), 300); }, tom === "erro" ? 6000 : 3200);
  };

  // modal: SFX.modal({titulo, corpo: Node, acoes:[{t, tipo, fn: async (api)=>{}, manter:true}], largo})
  // Se fn lançar erro, mostra no próprio modal e mantém aberto; se devolver false, também mantém aberto.
  SFX.modal = (o) => {
    const anterior = document.activeElement;
    const erro = h("div", { class: "sfx-erro", hidden: true, role: "alert" });
    const rodape = h("div", { class: "sfx-modal-acoes" });
    const caixa = h("div", { class: "sfx-modal" + (o.largo ? " largo" : ""), role: "dialog", "aria-modal": "true", "aria-label": o.titulo || "Janela" },
      h("div", { class: "sfx-modal-topo" }, h("h3", { text: o.titulo || "" }), h("button", { type: "button", class: "sfx-x", "aria-label": "Fechar", text: "×", onclick: () => api.fechar() })),
      h("div", { class: "sfx-modal-corpo" }, o.corpo, erro), rodape);
    const fundo = h("div", { class: "sfx-modal-bg" }, caixa);
    const api = {
      el: caixa,
      erro: (e) => { erro.hidden = !e; erro.textContent = e ? SFX.msgErro(e) : ""; },
      fechar: () => {
        document.removeEventListener("keydown", tecla); fundo.remove();
        if (!document.querySelector(".sfx-modal-bg")) document.body.classList.remove("sfx-trava");
        if (anterior && anterior.focus) try { anterior.focus(); } catch (e) {}
        if (o.aoFechar) o.aoFechar();
      },
    };
    (o.acoes || [{ t: "Fechar", tipo: "ghost" }]).forEach((a) => {
      const b = h("button", { type: "button", class: "sfx-btn " + (a.tipo || "ghost"), text: a.t });
      b.addEventListener("click", async () => {
        if (b.disabled) return;
        if (!a.fn) return api.fechar();
        b.disabled = true; b.classList.add("busy"); api.erro(null);
        try { const r = await a.fn(api); if (r !== false && !a.manter) api.fechar(); }
        catch (e) { api.erro(e); }
        finally { b.disabled = false; b.classList.remove("busy"); }
      });
      rodape.appendChild(b);
    });
    function tecla(ev) { if (ev.key === "Escape") { const todos = document.querySelectorAll(".sfx-modal-bg"); if (todos[todos.length - 1] === fundo) api.fechar(); } }
    fundo.addEventListener("mousedown", (ev) => { if (ev.target === fundo) api.fechar(); });
    document.addEventListener("keydown", tecla);
    document.body.appendChild(fundo); document.body.classList.add("sfx-trava");
    const foco = caixa.querySelector("input,select,textarea") || caixa.querySelector(".sfx-btn.primary") || caixa.querySelector(".sfx-x");
    if (foco) try { foco.focus({ preventScroll: true }); } catch (e) {}
    return api;
  };
  SFX.confirmar = (titulo, texto, opts) => new Promise((ok) => {
    opts = opts || {}; let feito = false;
    const fim = (v) => { if (!feito) { feito = true; ok(v); } };
    SFX.modal({ titulo, corpo: h("p", { class: "sfx-texto", text: texto }), aoFechar: () => fim(false), acoes: [
      { t: opts.nao || "Voltar", tipo: "ghost" },
      { t: opts.sim || "Confirmar", tipo: opts.perigo ? "danger" : "primary", fn: () => { fim(true); } },
    ] });
  });
  // imagem ampliada
  SFX.verImagem = (url, legenda) => SFX.modal({ titulo: legenda || "Foto", largo: true, corpo: h("img", { class: "sfx-img-grande", src: url, alt: legenda || "Foto" }), acoes: [{ t: "Fechar", tipo: "ghost" }] });

  /* ---------- imagens: reduz foto de celular antes de enviar ---------- */
  SFX.reduzirImagem = async (file, maxLado) => {
    maxLado = maxLado || 1600;
    if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) return file;   // PDF, HEIC etc. seguem como estão
    try {
      const bmp = await createImageBitmap(file);
      const esc = Math.min(1, maxLado / Math.max(bmp.width, bmp.height));
      if (esc === 1 && file.size < 900 * 1024) return file;
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * esc); c.height = Math.round(bmp.height * esc);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], String(file.name || "foto").replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
    } catch (e) { return file; }
  };

  // limite de tamanho do arquivo (MB) ANTES de enviar; lança erro amigável. Comprovantes: 5 MB; vistoria/chamados: 8 MB.
  SFX.limiteMB = { comprovante: 5, vistoria: 8 };
  SFX.validarTamanho = (file, mb) => { if (file && file.size > mb * 1048576) throw new Error("O arquivo “" + (file.name || "foto") + "” tem " + (file.size / 1048576).toFixed(1).replace(".", ",") + " MB e o limite é " + mb + " MB. Tire a foto de novo em resolução menor ou use outro arquivo."); return file; };

  // Seletor de fotos. opts: {max, enviar:async(file)=>caminho | null (adia), urlDe:async(caminho)=>url, ja:[caminhos], editavel, aoMudar}
  // adiar (enviar ausente): guarda os arquivos; use .pendentes() e depois .subir(fn).
  SFX.fotos = (opts) => {
    const max = opts.max || 6;
    const itens = (opts.ja || []).map((p) => ({ path: p }));
    const grade = h("div", { class: "sfx-fotos" });
    const input = h("input", { type: "file", accept: "image/*", multiple: true, class: "sfx-oculto", "aria-label": "Escolher fotos" });
    const botao = h("button", { type: "button", class: "sfx-foto-add", onclick: () => input.click() }, h("span", { class: "mais", text: "+" }), h("span", { text: "Foto" }));
    const editavel = () => opts.editavel !== false;
    function desenha() {
      SFX.limpar(grade);
      itens.forEach((it, i) => {
        const img = h("img", { alt: "Foto " + (i + 1), loading: "lazy" });
        if (it.preview) img.src = it.preview;
        else if (opts.urlDe) opts.urlDe(it.path).then((u) => { it.url = u; img.src = u; }).catch(() => { img.alt = "Foto indisponível"; });
        const caixa = h("div", { class: "sfx-foto" }, h("button", { type: "button", class: "ver", "aria-label": "Ampliar foto " + (i + 1), onclick: () => { const u = it.preview || it.url; if (u) SFX.verImagem(u, "Foto " + (i + 1)); } }, img));
        if (editavel()) caixa.appendChild(h("button", { type: "button", class: "tira", "aria-label": "Remover foto " + (i + 1), text: "×", onclick: () => { itens.splice(i, 1); desenha(); mudou(); } }));
        if (it.subindo) caixa.classList.add("subindo");
        grade.appendChild(caixa);
      });
      if (editavel() && itens.length < max) grade.appendChild(botao);
    }
    const mudou = () => opts.aoMudar && opts.aoMudar(itens.map((i) => i.path).filter(Boolean));
    input.addEventListener("change", async () => {
      const arqs = Array.prototype.slice.call(input.files || [], 0, max - itens.length); input.value = "";
      for (const f of arqs) {
        const arq = await SFX.reduzirImagem(f);
        try { SFX.validarTamanho(arq, opts.maxMB || SFX.limiteMB.vistoria); } catch (e) { SFX.toast(SFX.msgErro(e), "erro"); continue; }
        const it = { preview: URL.createObjectURL(arq), blob: arq };
        itens.push(it);
        if (opts.enviar) {
          it.subindo = true; desenha();
          try { it.path = await opts.enviar(arq); it.blob = null; }
          catch (e) { itens.splice(itens.indexOf(it), 1); SFX.toast(SFX.msgErro(e), "erro"); }
          it.subindo = false;
        }
        desenha(); mudou();
      }
    });
    desenha();
    const api = {
      el: h("div", { class: "sfx-fotos-wrap" }, grade, input),
      valor: () => itens.map((i) => i.path).filter(Boolean),
      pendentes: () => itens.filter((i) => !i.path).map((i) => i.blob),
      subir: async (fn) => { for (const it of itens) if (!it.path && it.blob) it.path = await fn(it.blob); return api.valor(); },
      quantidade: () => itens.length,
      ocupado: () => itens.some((i) => i.subindo),
    };
    return api;
  };

  /* ---------- dados ---------- */
  let demoCarregada = null;
  // chame no início do render do módulo: SFX.pronto(ctx). ctx.db = SophiaDB real ou o banco de demonstração do painel.
  // Em demonstração, estes módulos usam js/painel/gestao-demo.js (contratos, vistoria, despesas etc. que o demo do painel não cobre).
  SFX.pronto = (ctx) => {
    if (ctx && ctx.db) DB = ctx.db;
    SFX.demo = !!(ctx && ctx.demo);
    if (SFX.demo && !demoCarregada) demoCarregada = carregarJS("gestao-demo.js");
    return (SFX.demo ? demoCarregada : Promise.resolve()).then(() => { SFX.api = SFX.demo ? window.SFXDemo : montarApiReal(); });
  };

  function montarApiReal() {
    const api = Object.create(DB);
    // lista unificada de reservas: gestão lê bookings; operacional só enxerga a agenda da equipe
    api.reservas = async (papel) => {
      if (papel === "operacional") {
        const de = SFX.addDias(SFX.hoje(), -60), ate = SFX.addDias(SFX.hoje(), 180);
        const rows = await DB.agendaEquipe(de, ate);
        return (rows || []).map((r) => ({ id: r.id, data: r.data, status: r.status, cliente: r.cliente, telefone: null, tipo_evento: r.tipo_evento, total: null, contrato_status: null, inicio: r.inicio, fim: r.fim, convidados: r.convidados, obs_operacional: r.obs_operacional }));
      }
      const rows = await DB.list();
      return (rows || []).map((b) => {
        const d = b.detalhes || {};
        return { id: b.id, data: b.data, status: b.status, cliente: b.cliente, telefone: b.telefone, tipo_evento: b.tipo_evento, total: Number(b.total) || 0, contrato_status: b.contrato_status, inicio: d.start, fim: d.end, convidados: d.guests, obs_operacional: d.obs_operacional };
      });
    };
    api.inspecoes = () => DB.get("inspections", { select: "id,booking_id,tipo,status,concluida_em" });
    api.valoresReposicao = () => DB.get("house_item_valores");
    api.cancelarReserva = (id) => DB.update(id, { status: "cancelada" });
    return api;
  }

  /* papel do usuário: o painel informa em ctx.papel; sem ctx, consulta o perfil no banco */
  SFX.papel = async (ctx) => {
    if (ctx && typeof ctx.papel === "string" && ctx.papel) return ctx.papel;
    try { return await DB.perfil.papel(); } catch (e) { return null; }
  };
  SFX.eGestao = (p) => p === "dona" || p === "gerente";

  // estrutura de uma tela de módulo: devolve {raiz, corpo}
  SFX.tela = (el, titulo, sub, rerender) => {
    SFX.limpar(el);
    el.classList.add("sfx");
    const corpo = h("div", { class: "sfx-corpo" });
    el.appendChild(h("div", { class: "sfx-raiz" }, h("header", { class: "sfx-topo" }, h("h2", { text: titulo }), sub ? h("p", { text: sub }) : null), corpo));
    return corpo;
  };
  SFX.semAcesso = (corpo) => { SFX.limpar(corpo); corpo.appendChild(SFX.vazio("Seu perfil não tem acesso a esta área.")); };

  // pequeno gráfico de barras em HTML (sem biblioteca): linhas [{rotulo, a, b}] ; a=entradas b=saídas
  SFX.barras = (linhas, nomeA, nomeB) => {
    const max = Math.max(1, ...linhas.map((l) => Math.max(l.a || 0, l.b || 0)));
    return h("div", { class: "sfx-barras", role: "img", "aria-label": "Entradas e saídas por mês" },
      linhas.map((l) => h("div", { class: "sfx-barra-col" },
        h("div", { class: "pares" },
          h("i", { class: "a", style: "height:" + Math.max(2, Math.round((l.a || 0) / max * 100)) + "%", title: nomeA + ": " + SFX.brl(l.a) }),
          h("i", { class: "b", style: "height:" + Math.max(2, Math.round((l.b || 0) / max * 100)) + "%", title: nomeB + ": " + SFX.brl(l.b) })),
        h("span", { text: l.rotulo }))));
  };

  // CSV com ";" e BOM (abre direto no Excel em português)
  SFX.baixarCSV = (nome, rows, colunas) => {
    const cols = colunas || (rows[0] ? Object.keys(rows[0]) : []);
    const cel = (v) => { v = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
      if (/^[=+\-@\t\r]/.test(v) && !/^-?\d+([.,]\d+)?$/.test(v)) v = "'" + v;   // neutraliza fórmula (CSV injection)
      return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const txt = "﻿" + [cols.join(";")].concat(rows.map((r) => cols.map((c) => cel(r[c])).join(";"))).join("\r\n");
    const a = h("a", { href: URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" })), download: nome.replace(/\.csv$/i, "") + ".csv" });
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };
})();
