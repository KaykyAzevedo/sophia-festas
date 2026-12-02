// payment-overdue-check — confere cobranças vencidas e mantém os ALERTAS DE CANCELAMENTO. Roda todo dia 08:30 (Brasília).
//
// "Atrasado" não é gravado na cobrança: o banco calcula (status aberto + vencimento passado) na view v_pagamentos.
// O que esta function grava é a tabela alertas_cancelamento:
//   * abre um alerta para cada reserva ativa (pre/confirmada) com sinal/saldo/parcela vencido há mais que
//     a tolerância (config alerta_cancelamento_tolerancia_dias, padrão 0 dia);
//   * atualiza dias de atraso e valor em atraso dos alertas abertos;
//   * NÃO reabre alerta já dispensado/resolvido pela dona, a menos que apareça cobrança vencida mais nova;
//   * fecha sozinha (decisao = 'automatico') o alerta cuja reserva foi quitada ou cancelada.
// NUNCA cancela reserva, NUNCA devolve ou retém dinheiro: a dona decide pelo painel (alerta_cancelamento_decidir).
//
// Chamada: pg_cron (x-cron-secret) ou equipe (JWT). Corpo opcional: { "simular": true }
import { adminClient, hojeSP, identificar, json, lerJson, preflight } from "../_shared/util.ts";

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return json(req, { erro: "Use POST." }, 405);

  try {
    const admin = adminClient();
    const chamador = await identificar(req, admin);
    if (!chamador) return json(req, { erro: "Não autorizado." }, 401);
    const simular = (await lerJson(req)).simular === true;

    const { data: cfg } = await admin.from("configuracoes").select("valor").eq("chave", "alerta_cancelamento_tolerancia_dias").maybeSingle();
    const tolerancia = Math.max(0, Number(cfg?.valor) || 0);

    // v_alertas_cancelamento (Alicerce, 0005): reservas ativas com cobrança vencida e não paga
    const { data: devidas, error } = await admin.from("v_alertas_cancelamento").select("*");
    if (error) throw new Error("v_alertas_cancelamento: " + error.message);
    const candidatas = (devidas ?? []).filter((d: any) => Number(d.dias_atraso) > tolerancia);

    // Não reabrir alerta que a dona já tratou (dispensado/resolvido manualmente): só vale de novo se surgiu
    // uma cobrança vencida DEPOIS do alerta fechado (vencimento posterior ao dia em que ele foi aberto).
    // Alertas fechados sozinhos (decisao = 'automatico') não bloqueiam.
    const idsCand = candidatas.map((d: any) => d.booking_id);
    const ultimoFechado = new Map<string, string>();            // booking_id -> dia (AAAA-MM-DD) do alerta fechado mais recente
    const maiorVenc = new Map<string, string>();                // booking_id -> vencimento mais recente entre as vencidas
    if (idsCand.length) {
      const { data: fechados, error: eF } = await admin.from("alertas_cancelamento").select("booking_id, aberto_em")
        .in("booking_id", idsCand).in("status", ["resolvido", "dispensado"]).neq("decisao", "automatico");
      if (eF) throw new Error("alertas fechados: " + eF.message);
      for (const f of fechados ?? []) {
        const dia = hojeSP(new Date(f.aberto_em));
        if (!ultimoFechado.has(f.booking_id) || dia > ultimoFechado.get(f.booking_id)!) ultimoFechado.set(f.booking_id, dia);
      }
      if (ultimoFechado.size) {
        const { data: vencidas, error: eV } = await admin.from("payments").select("booking_id, vencimento")
          .in("booking_id", [...ultimoFechado.keys()]).eq("status", "aberto").in("tipo", ["sinal", "saldo", "parcela"]).lt("vencimento", hojeSP());
        if (eV) throw new Error("payments vencidos: " + eV.message);
        for (const v of vencidas ?? []) if (!maiorVenc.has(v.booking_id) || v.vencimento > maiorVenc.get(v.booking_id)!) maiorVenc.set(v.booking_id, v.vencimento);
      }
    }
    const jaTratados = candidatas.filter((d: any) => {
      const fechado = ultimoFechado.get(d.booking_id);
      return fechado !== undefined && (maiorVenc.get(d.booking_id) ?? "0000-00-00") <= fechado;
    });
    const alvos = candidatas.filter((d: any) => !jaTratados.includes(d));

    const { data: abertos, error: e2 } = await admin.from("alertas_cancelamento").select("id, booking_id").eq("status", "aberto");
    if (e2) throw new Error("alertas_cancelamento: " + e2.message);
    const abertoPorReserva = new Map((abertos ?? []).map((a: any) => [a.booking_id, a.id]));
    const idsAlvo = new Set(alvos.map((a: any) => a.booking_id));

    const novos = alvos.filter((a: any) => !abertoPorReserva.has(a.booking_id));
    const atualizar = alvos.filter((a: any) => abertoPorReserva.has(a.booking_id));
    const fechar = (abertos ?? []).filter((a: any) => !idsAlvo.has(a.booking_id));

    if (!simular) {
      const agora = new Date().toISOString();
      if (novos.length) {
        const { error: eI } = await admin.from("alertas_cancelamento").insert(novos.map((a: any) => ({
          booking_id: a.booking_id, motivo: "pagamento_vencido", dias_atraso: Number(a.dias_atraso),
          valor_em_atraso: a.valor_em_atraso, total_ja_pago: a.total_ja_pago,
        })));
        if (eI && !/duplicate|unique/i.test(eI.message)) throw new Error("inserir alertas: " + eI.message);
      }
      for (const a of atualizar) {
        await admin.from("alertas_cancelamento").update({
          dias_atraso: Number(a.dias_atraso), valor_em_atraso: a.valor_em_atraso, total_ja_pago: a.total_ja_pago, atualizado_em: agora,
        }).eq("id", abertoPorReserva.get(a.booking_id));
      }
      if (fechar.length) {
        await admin.from("alertas_cancelamento").update({
          status: "resolvido", decisao: "automatico", resolvido_em: agora, atualizado_em: agora,
          obs: "Fechado automaticamente: a reserva não tem mais cobrança vencida (paga ou cancelada).",
        }).in("id", fechar.map((f: any) => f.id));
      }
    }

    // contagem simples para o log do cron
    const { count: atrasadas } = await admin.from("v_pagamentos").select("id", { count: "exact", head: true }).eq("situacao", "atrasado");

    return json(req, {
      ok: true, simulacao: simular, hoje: hojeSP(), tolerancia_dias: tolerancia,
      cobrancas_atrasadas: atrasadas ?? 0,
      alertas_novos: novos.length, alertas_atualizados: atualizar.length, alertas_fechados: fechar.length, ignorados_ja_tratados: jaTratados.length,
      reservas_em_alerta: novos.map((n: any) => ({ booking_id: n.booking_id, dias_atraso: n.dias_atraso })),
      aviso: "Nenhuma reserva foi cancelada: a decisão é da dona.",
    });
  } catch (err) {
    console.error("payment-overdue-check:", err);
    return json(req, { erro: "Erro interno ao conferir atrasos." }, 500);
  }
});
