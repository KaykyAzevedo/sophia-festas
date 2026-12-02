// whatsapp-reminders — lembretes automáticos de WhatsApp. Roda todo dia 09:00 (Brasília) pelo pg_cron.
//
// Regras (todas por reserva ativa; cada lembrete sai no máximo uma vez — chave dedupe_key no whatsapp_log):
//   sinal_pendente        sinal em aberto que vence em até 2 dias (ainda não atrasado)
//   saldo_a_vencer        saldo/parcela em aberto: X dias antes do vencimento (config wa_saldo_lembrar_dias_antes, padrão [3,0])
//                         (o saldo vence em data do evento − 5 dias, calculado pelo banco ao gerar as cobranças)
//   pagamento_atrasado    cobrança vencida e não paga: a cada wa_atrasado_intervalo_dias, até wa_atrasado_max_avisos
//   contrato_para_assinar contrato enviado, não assinado, link ainda válido, após wa_contrato_apos_dias (repete a cada 3 dias, até 2x)
//   vespera_festa         reserva confirmada cuja festa é amanhã
// Telefone em opt-out (whatsapp_optout) nunca recebe. Fora de 8h–20h (Brasília) não envia, salvo { "forcar": true }.
//
// Chamada: pg_cron (x-cron-secret) ou equipe (JWT). Corpo opcional:
//   { "simular": true }   só mostra o que enviaria, sem gravar nem enviar
//   { "forcar": true }    ignora a janela de horário
//   { "hoje": "2026-12-01" } (só com simular) testa outra data
import { type Admin, adminClient, dataBR, diasEntre, hojeSP, horaSP, identificar, json, lerJson, preflight, reais, somarDias, telefoneWa } from "../_shared/util.ts";
import { criarProvedor, type WhatsAppProvider } from "../_shared/whatsapp-provider.ts";

type Config = { saldoDias: number[]; atrasadoIntervalo: number; atrasadoMax: number; contratoApos: number };

async function lerConfig(admin: Admin): Promise<Config> {
  const { data } = await admin.from("configuracoes").select("chave, valor").like("chave", "wa_%");
  const m = new Map((data ?? []).map((r: any) => [r.chave, r.valor]));
  const num = (k: string, p: number) => { const v = Number(m.get(k)); return Number.isFinite(v) && v >= 0 ? v : p; };
  const arr = m.get("wa_saldo_lembrar_dias_antes");
  const saldoDias = (Array.isArray(arr) ? arr : [3, 0]).map(Number).filter((n) => Number.isInteger(n) && n >= 0).sort((a, b) => a - b);
  return {
    saldoDias: saldoDias.length ? saldoDias : [3, 0],
    atrasadoIntervalo: Math.max(1, num("wa_atrasado_intervalo_dias", 3)),
    atrasadoMax: Math.max(1, num("wa_atrasado_max_avisos", 3)),
    contratoApos: num("wa_contrato_apos_dias", 2),
  };
}

// Candidato a lembrete (antes de checar opt-out/duplicidade)
interface Candidato {
  chave: string;                       // template_chave
  dedupe: string;
  booking_id: string;
  payment_id?: string;
  contract_id?: string;
  telefone: string | null;
  vars: Record<string, string>;        // {{variáveis}} do modelo
  segredos?: string[];                 // trechos que não podem ir para o log (token)
}

const ENDERECO_PADRAO = Deno.env.get("HOUSE_ADDRESS") ?? "Estrada do Mendanha, 6271";

function horario(det: any): string {
  const d = det ?? {};
  return d.start ? `${d.start}${d.end ? " às " + d.end : ""}` : "horário combinado";
}
function primeiroNome(n: string): string {
  return String(n ?? "").trim().split(/\s+/)[0] || "tudo bem";
}
function linkContrato(token: string): string {
  const modelo = Deno.env.get("CONTRACT_LINK_TEMPLATE");
  if (modelo) return modelo.replace("{token}", token);
  const site = (Deno.env.get("SITE_URL") ?? "").replace(/\/$/, "");
  return `${site}/assinar.html?t=${token}`;
}

async function coletar(admin: Admin, hoje: string, cfg: Config): Promise<Candidato[]> {
  const cands: Candidato[] = [];

  // telefone do cliente (reserva) — a ficha do cliente tem prioridade se existir
  const telefoneDe = (b: any): string | null => telefoneWa(b?.clients?.telefone) ?? telefoneWa(b?.telefone);
  const nomeDe = (b: any): string => primeiroNome(b?.clients?.nome ?? b?.cliente);

  // ----- cobranças em aberto de reservas ativas -----
  const { data: pgs, error: e1 } = await admin
    .from("payments")
    .select("id, tipo, valor, vencimento, bookings!inner(id, data, status, cliente, telefone, tipo_evento, detalhes, clients(nome, telefone))")
    .eq("status", "aberto").in("tipo", ["sinal", "saldo", "parcela"])
    .in("bookings.status", ["pre", "confirmada"])
    .lte("vencimento", somarDias(hoje, 10)).gte("vencimento", somarDias(hoje, -60));
  if (e1) throw new Error("payments: " + e1.message);

  for (const p of pgs ?? []) {
    const b: any = (p as any).bookings;
    const falta = diasEntre(hoje, p.vencimento);               // >0 a vencer, 0 hoje, <0 atrasado
    const base = { booking_id: b.id, payment_id: p.id, telefone: telefoneDe(b) };
    const vars = { nome: nomeDe(b), data_evento: dataBR(b.data), valor: reais(p.valor), vencimento: dataBR(p.vencimento), endereco: ENDERECO_PADRAO, horario: horario(b.detalhes) };

    if (falta < 0) {
      const atraso = -falta;
      const ciclo = Math.floor((atraso - 1) / cfg.atrasadoIntervalo);
      if (ciclo < cfg.atrasadoMax) cands.push({ ...base, chave: "pagamento_atrasado", dedupe: `atrasado:${p.id}:${ciclo}`, vars });
    } else if (p.tipo === "sinal") {
      if (falta <= 2) cands.push({ ...base, chave: "sinal_pendente", dedupe: `sinal:${p.id}`, vars });
    } else {
      const alvo = cfg.saldoDias.find((n) => n >= falta);       // menor marco que já chegou (recupera execução perdida)
      if (alvo !== undefined) cands.push({ ...base, chave: "saldo_a_vencer", dedupe: `saldo:${p.id}:${alvo}`, vars });
    }
  }

  // ----- contrato enviado e não assinado -----
  const { data: cts, error: e2 } = await admin
    .from("contracts")
    .select("id, token, enviado_em, token_expira_em, bookings!inner(id, data, status, cliente, telefone, detalhes, clients(nome, telefone))")
    .eq("status", "enviado").in("bookings.status", ["pre", "confirmada"])
    .gt("token_expira_em", new Date().toISOString())
    .gte("bookings.data", hoje);
  if (e2) throw new Error("contracts: " + e2.message);
  for (const c of cts ?? []) {
    const b: any = (c as any).bookings;
    const desdeEnvio = c.enviado_em ? diasEntre(hojeSP(new Date(c.enviado_em)), hoje) : 0;
    if (desdeEnvio < cfg.contratoApos) continue;
    const ciclo = Math.floor((desdeEnvio - cfg.contratoApos) / 3);
    if (ciclo > 1) continue;                                     // no máximo 2 lembretes
    cands.push({
      chave: "contrato_para_assinar", dedupe: `contrato:${c.id}:${ciclo}`, booking_id: b.id, contract_id: c.id,
      telefone: telefoneDe(b), segredos: [c.token],
      vars: { nome: nomeDe(b), data_evento: dataBR(b.data), link_contrato: linkContrato(c.token), endereco: ENDERECO_PADRAO, horario: horario(b.detalhes), valor: "", vencimento: "" },
    });
  }

  // ----- véspera da festa -----
  const { data: bks, error: e3 } = await admin
    .from("bookings").select("id, data, cliente, telefone, detalhes, clients(nome, telefone)")
    .eq("status", "confirmada").eq("data", somarDias(hoje, 1));
  if (e3) throw new Error("bookings: " + e3.message);
  for (const b of bks ?? []) {
    cands.push({
      chave: "vespera_festa", dedupe: `vespera:${b.id}:${b.data}`, booking_id: b.id, telefone: telefoneDe(b),
      vars: { nome: nomeDe(b), data_evento: dataBR(b.data), horario: horario(b.detalhes), endereco: ENDERECO_PADRAO, valor: "", vencimento: "", link_contrato: "" },
    });
  }
  return cands;
}

function renderizar(corpo: string, vars: Record<string, string>): string {
  return corpo.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => vars[k] ?? "");
}

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return json(req, { erro: "Use POST." }, 405);

  try {
    const admin = adminClient();
    const chamador = await identificar(req, admin);
    if (!chamador) return json(req, { erro: "Não autorizado." }, 401);
    const corpo = await lerJson(req);
    const simular = corpo.simular === true;
    const hoje = simular && typeof corpo.hoje === "string" && /^\d{4}-\d{2}-\d{2}$/.test(corpo.hoje) ? corpo.hoje : hojeSP();

    const hora = horaSP();
    if (!simular && corpo.forcar !== true && (hora < 8 || hora >= 20)) {
      return json(req, { ok: true, pulou: `Fora da janela de envio (8h–20h Brasília): agora são ${hora}h. Use "forcar": true para ignorar.` });
    }

    const provedor: WhatsAppProvider = criarProvedor();
    const cfg = await lerConfig(admin);

    const { data: modelos, error: eM } = await admin.from("whatsapp_templates").select("*");
    if (eM) throw new Error("whatsapp_templates: " + eM.message);
    const porChave = new Map((modelos ?? []).map((m: any) => [m.chave, m]));
    const { data: opt } = await admin.from("whatsapp_optout").select("telefone_digits");
    const optout = new Set((opt ?? []).map((o: any) => o.telefone_digits));

    const cands = await coletar(admin, hoje, cfg);
    const resumo = { canal: provedor.canal, candidatos: cands.length, enviados: 0, aguardando_envio_manual: 0, falhas: 0, ignorados_optout: 0, ignorados_sem_telefone: 0, ja_tratados: 0, modelo_inativo: 0 };
    const previa: unknown[] = [];

    for (const c of cands) {
      const modelo: any = porChave.get(c.chave);
      if (!modelo || !modelo.ativo) { resumo.modelo_inativo++; continue; }
      const texto = renderizar(modelo.corpo, c.vars);
      let textoLog = texto;
      for (const s of c.segredos ?? []) textoLog = textoLog.split(s).join("…" + s.slice(-4));

      if (simular) {
        previa.push({ tipo: c.chave, booking_id: c.booking_id, telefone: c.telefone ? "…" + c.telefone.slice(-4) : null, optout: !!c.telefone && optout.has(c.telefone), dedupe: c.dedupe });
        continue;
      }

      // ignorados também ficam no log (uma vez), para a dona ver por que não saiu
      const ignorar = !c.telefone ? "ignorado_sem_telefone" : optout.has(c.telefone) ? "ignorado_optout" : null;
      const { data: logId, error: eR } = await admin.rpc("whatsapp_reservar_envio", {
        p_dedupe_key: c.dedupe, p_template: c.chave, p_canal: provedor.canal,
        p_booking_id: c.booking_id, p_payment_id: c.payment_id ?? null, p_contract_id: c.contract_id ?? null, p_telefone: c.telefone,
      });
      if (eR) throw new Error("reservar_envio: " + eR.message);
      if (!logId) { resumo.ja_tratados++; continue; }

      if (ignorar) {
        await admin.from("whatsapp_log").update({ status: ignorar }).eq("id", logId);
        if (ignorar === "ignorado_optout") resumo.ignorados_optout++; else resumo.ignorados_sem_telefone++;
        continue;
      }

      const params = (modelo.meta_params ?? []).map((k: string) => c.vars[k] ?? "");
      const r = await provedor.enviar({
        para: c.telefone!, texto,
        modelo: provedor.canal === "cloud_api" && modelo.meta_template ? { nome: modelo.meta_template, idioma: modelo.meta_idioma, parametros: params } : undefined,
      });

      if (r.status === "enviado") {
        await admin.from("whatsapp_log").update({ status: "enviado", mensagem: textoLog, provider_message_id: r.idExterno, enviado_em: new Date().toISOString() }).eq("id", logId);
        resumo.enviados++;
      } else if (r.status === "aguardando_envio_manual") {
        // o link wa.me carrega o token na URL: fica só para a equipe (RLS) e o texto do log é mascarado
        await admin.from("whatsapp_log").update({ status: "aguardando_envio_manual", mensagem: textoLog, wa_link: r.link }).eq("id", logId);
        resumo.aguardando_envio_manual++;
      } else {
        await admin.from("whatsapp_log").update({ status: "falhou", mensagem: textoLog, erro: r.erro }).eq("id", logId);
        resumo.falhas++;
      }
    }

    return json(req, { ok: true, simulacao: simular, hoje, ...resumo, ...(simular ? { previa } : {}) });
  } catch (err) {
    console.error("whatsapp-reminders:", err);
    return json(req, { erro: "Erro interno nos lembretes." }, 500);
  }
});
