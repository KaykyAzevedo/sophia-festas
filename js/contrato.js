/* Termo de locação + aceite eletrônico simples (sem back end). Valores vindos de window.SOPHIA. */
(function () {
  const S = window.SOPHIA;
  const $ = (id) => document.getElementById(id);
  const brl = (v) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const TBD = (what) => '<span class="tbc">A DEFINIR' + (what ? " (" + esc(what) + ")" : "") + "</span>";
  const li = (arr) => "<ul>" + arr.map((t) => "<li>" + esc(t) + "</li>").join("") + "</ul>";

  /* ---------- checklist de vistoria ---------- */
  const CHECKLIST = [
    { g: "Área externa", items: ["Garagem", "Gramado", "Portão", "Plantas", "Piscina", "Ducha", "Telão", "Iluminação", "Câmeras", "Camarim", "Lâmpadas", "Ventiladores", "Cadeiras", "Churrasqueira"] },
    { g: "Banheiros", items: ["Papel higiênico", "Saco de lixo", "Iluminação"] },
    { g: "Cozinha", items: ["Geladeira", "Cervejeira", "Fogão", "Tomadas"] },
    { g: "Parte de cima", items: ["Salão de jogos", "Som", "Controle da TV"] },
  ];
  const TOTAL_ITEMS = CHECKLIST.reduce((n, c) => n + c.items.length, 0);
  const checklistHTML = CHECKLIST.map((c, gi) =>
    '<label class="ck-card" for="ck-' + gi + '">' +
    '<span class="ck-head"><input type="checkbox" class="ck" id="ck-' + gi + '"><span class="ck-title">' + esc(c.g) + '</span><span class="ck-n">' + c.items.length + " itens</span></span>" +
    '<span class="ck-tags">' + c.items.map((t) => "<i>" + esc(t) + "</i>").join("") + "</span>" +
    '<span class="ck-say">Confirmo que tudo está presente e funcionando (OK)</span></label>').join("");

  const HOUSE_RULES = [
    "Não arrancar as mudas.",
    "Não jogar cigarro nas plantas.",
    "Não subir no gramado.",
    "É proibido entrar com carro na casa; respeitar o limite do estacionamento.",
    "Não alugamos como sublocação.",
    "Não rabiscar as paredes.",
    "Não entrar com comida na piscina.",
    "Não entrar com vidro na piscina.",
    "Não entrar na casa de bomba.",
    "O portão da garagem não abre; não tentar abri-lo.",
  ];

  /* ---------- termo ---------- */
  $("term").innerHTML =
    "<h3>1. Partes</h3>" +
    "<p><strong>Locadora:</strong> Sophia Festas — razão social, CNPJ/CPF e endereço: " + TBD("dados da locadora") + ".<br>" +
    "<strong>Locatário(a):</strong> a pessoa que assina este termo na seção abaixo, identificada por nome completo, CPF e telefone.</p>" +
    "<h3>2. Objeto, data e horário</h3>" +
    "<p>Aluguel de uma casa de lazer localizada em " + esc(S.ADDRESS) + ", exclusivamente como espaço, pelo período de <strong>" + S.HOURS_INCLUDED + " horas de festa</strong>, " +
    "na data, no dia da semana e no horário de início informados na seção de assinatura.</p>" +
    "<p>Caso o horário seja ultrapassado, o locatário deve entrar em contato com o anfitrião, e será cobrada uma taxa extra.</p>" +
    "<h3>3. Itens inclusos</h3><p>Fazem parte do aluguel:</p>" + li(S.INCLUDED) +
    "<h3>4. Valores e pagamento</h3>" + li([
      "Diária a partir de " + brl(S.BASE_PRICE) + ", com direito a " + S.HOURS_INCLUDED + " horas de uso.",
      "Para confirmar a data de locação, é exigido sinal de 20% do valor do evento, pago antecipadamente.",
      "O restante do aluguel deve ser quitado até 5 dias antes do evento. Se não for quitado, a locação é cancelada e os 20% do sinal não são devolvidos.",
      "Forma de pagamento: carnê.",
      "Demais valores e condições: combinados pelo WhatsApp.",
    ]) +
    "<h3>5. Checklist de conferência da casa</h3>" +
    "<p>Antes da festa, o locatário confere a casa junto com a locadora e declara que <strong>todos os itens abaixo estão presentes e em perfeito funcionamento</strong>. " +
    "Marque cada grupo para confirmar todos os itens dele. Só é possível assinar com os 4 grupos marcados.</p>" +
    '<div class="ck-tools"><span class="ck-count" id="ck-count" aria-live="polite"></span></div>' +
    '<div class="ck-grid">' + checklistHTML + "</div>" +
    "<h3>6. Responsabilidade por danos</h3>" +
    "<p>Com a casa conferida e em ordem, <strong>qualquer dano causado pelo locatário ou por qualquer pessoa presente na festa será de responsabilidade financeira do locatário</strong>, " +
    "que deverá arcar com o custo do conserto ou da reposição do que for quebrado, danificado ou perdido.</p>" +
    "<h3>7. Regras da casa</h3>" + li(HOUSE_RULES) +
    "<h3>8. Limitações de responsabilidade</h3>" + li([
      "A Sophia Festas não se responsabiliza por interrupções no fornecimento de energia elétrica ou de água, por serem eventos alheios ao seu controle.",
      "A Sophia Festas não é responsável pela segurança de crianças, menores de idade ou de quaisquer pessoas presentes. Atenção redobrada com crianças perto da piscina: a vigilância é dever do locatário e dos responsáveis.",
    ]) +
    "<h3>9. Cancelamento</h3><p>O sinal de 20% não é devolvido em caso de cancelamento ou de falta de quitação no prazo. Demais condições de remarcação: " + TBD("política de remarcação") + ".</p>" +
    "<h3>10. Aceite eletrônico</h3><p>O locatário declara ter lido e concordado com este termo, ter conferido todos os itens do checklist e ter ciência de que responde pelos danos causados, ao marcar o aceite e digitar o próprio nome completo como assinatura. " +
    "Trata-se de aceite eletrônico simples. Foro: " + TBD("foro") + ".</p>";

  const cks = Array.from(document.querySelectorAll(".ck"));
  const updCount = () => {
    const n = cks.filter((c) => c.checked).length;
    $("ck-count").textContent = n + " de " + CHECKLIST.length + " grupos conferidos";
    cks.forEach((c) => c.closest(".ck-card").classList.toggle("on", c.checked));
  };
  cks.forEach((c) => c.addEventListener("change", updCount));
  updCount();

  /* ---------- formulário ---------- */
  $("s-type").innerHTML = S.EVENT_TYPES.map((t) => "<option>" + esc(t) + "</option>").join("");
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  $("s-date").min = today;
  $("s-date").max = S.HOLIDAYS_MAX;
  const qs = new URLSearchParams(location.search);
  const qd = qs.get("date"), qt = qs.get("type");
  if (qd && /^\d{4}-\d{2}-\d{2}$/.test(qd)) $("s-date").value = qd;
  if (qt && S.EVENT_TYPES.indexOf(qt) !== -1) $("s-type").value = qt;

  $("s-cpf").addEventListener("input", (e) => {
    const d = e.target.value.replace(/\D/g, "").slice(0, 11);
    e.target.value = d.replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  });

  function validCPF(v) {
    const d = v.replace(/\D/g, "");
    if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
    const dv = (len) => {
      let sum = 0;
      for (let i = 0; i < len; i++) sum += +d[i] * (len + 1 - i);
      const r = (sum * 10) % 11;
      return r === 10 ? 0 : r;
    };
    return dv(9) === +d[9] && dv(10) === +d[10];
  }
  const norm = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const fmtDate = (s) => s.split("-").reverse().join("/");

  // Código de referência (não verificável): dois hashes FNV-1a de 32 bits -> SF-XXXX-XXXX, alfabeto sem I, O, 0 e 1
  const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  function code(parts) {
    const str = parts.join("|");
    const h = (seed) => { let x = seed; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 16777619) >>> 0; } return x; };
    const hs = [h(2166136261), h(2166136261 ^ 0x9e3779b9)];
    let s = "";
    for (let i = 0; i < 8; i++) s += ALPHABET[(hs[i >> 2] >>> ((i & 3) * 5)) & 31];
    return "SF-" + s.slice(0, 4) + "-" + s.slice(4);
  }

  function setErr(id, msg) {
    const el = document.querySelector('[data-for="' + id + '"]');
    if (el) el.textContent = msg || "";
    const inp = $(id), f = inp && inp.closest(".field");
    if (f) f.classList.toggle("bad", !!msg);
  }

  $("sign-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("s-name").value.trim().replace(/\s+/g, " ");
    const cpf = $("s-cpf").value, phone = $("s-phone").value.trim(), date = $("s-date").value;
    const errs = {};
    if (name.split(" ").length < 2) errs["s-name"] = "Informe o nome completo.";
    if (!validCPF(cpf)) errs["s-cpf"] = "CPF inválido.";
    if (phone.replace(/\D/g, "").length < 10) errs["s-phone"] = "Informe o telefone com DDD.";
    if (!date) errs["s-date"] = "Escolha a data do evento.";
    else if (date < today) errs["s-date"] = "A data não pode ser anterior a hoje.";
    else if (date > S.HOLIDAYS_MAX) errs["s-date"] = "Para datas após " + fmtDate(S.HOLIDAYS_MAX) + ", fale com a locadora.";
    if (!$("s-time").value) errs["s-time"] = "Informe o horário de início.";
    if (cks.some((c) => !c.checked)) errs["s-checklist"] = "Marque os 4 grupos do checklist (seção 5).";
    if (!$("s-accept").checked) errs["s-accept"] = "É preciso aceitar o termo.";
    if (!$("s-sign").value.trim()) errs["s-sign"] = "Digite seu nome completo como assinatura.";
    else if (norm($("s-sign").value) !== norm(name)) errs["s-sign"] = "A assinatura deve ser igual ao nome completo.";
    ["s-name", "s-cpf", "s-phone", "s-date", "s-time", "s-checklist", "s-accept", "s-sign"].forEach((id) => setErr(id, errs[id]));
    if (Object.keys(errs).length) {
      const f = document.querySelector(".bad input, .bad select");
      if (f) f.focus();
      else if (errs["s-checklist"]) $("term").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const now = new Date();
    const stamp = now.toLocaleDateString("pt-BR") + " às " + now.toLocaleTimeString("pt-BR");
    const type = $("s-type").value;
    const time = $("s-time").value;
    const dow = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"][new Date(date + "T12:00:00").getDay()];
    const cod = code([name, cpf.replace(/\D/g, ""), phone.replace(/\D/g, ""), date, time, type, now.toISOString()]);

    $("receipt-data").innerHTML = [
      ["Locatário(a)", name], ["CPF", cpf], ["Telefone", phone],
      ["Data do evento", fmtDate(date) + " (" + dow + ")"], ["Horário", time + " (" + S.HOURS_INCLUDED + " horas de festa)"], ["Tipo de evento", type],
      ["Checklist", TOTAL_ITEMS + " de " + TOTAL_ITEMS + " itens conferidos e OK"],
      ["Assinado em", stamp],
    ].map((r) => "<dt>" + r[0] + "</dt><dd>" + esc(r[1]) + "</dd>").join("");
    $("receipt-code").textContent = "Código de referência: " + cod;
    const msg = [
      "*Aceite do termo de locação — Sophia Festas*",
      "Nome: " + name, "CPF: " + cpf, "Telefone: " + phone,
      "Data do evento: " + fmtDate(date) + " (" + dow + ")", "Horário: " + time, "Checklist: todos os " + TOTAL_ITEMS + " itens conferidos", "Tipo de evento: " + type,
      "Assinado em: " + stamp,
      "*Código de referência: " + cod + "*",
    ].join("\n");
    $("btn-wa").href = "https://wa.me/" + S.WHATSAPP + "?text=" + encodeURIComponent(msg);
    $("receipt").hidden = false;
    $("receipt").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  });

  $("btn-print").addEventListener("click", () => window.print());
})();
