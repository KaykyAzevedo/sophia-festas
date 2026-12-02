-- =====================================================================
-- 0007_dashboard — Fase 5 (indicadores)
--   Views (security_invoker: só dona e gerente enxergam linhas) e dashboard_resumo().
--   Definições:
--     faturamento_contratado = soma de bookings.total das reservas CONFIRMADAS, no mês do evento
--     recebido/despesas/lucro_caixa = regime de caixa (v_fluxo_caixa)
--     ocupação = dias com reserva confirmada / dias do mês
--     inadimplência = valor atrasado / valor já vencido (não cancelado)
-- Idempotente. Rode depois da 0006.
-- =====================================================================

create or replace view public.v_faturamento_mensal with (security_invoker = true) as
with ev as (
  select date_trunc('month', data)::date as mes, count(*) as festas, coalesce(sum(total), 0) as contratado
  from public.bookings where status = 'confirmada' group by 1),
meses as (select mes from ev union select mes from public.v_fluxo_caixa)
select m.mes,
       coalesce(ev.festas, 0) as festas,
       coalesce(ev.contratado, 0) as faturamento_contratado,
       coalesce(f.entradas, 0) as recebido,
       coalesce(f.saidas, 0) as despesas,
       coalesce(f.entradas, 0) - coalesce(f.saidas, 0) as lucro_caixa,
       coalesce(ev.contratado, 0) - coalesce(f.saidas, 0) as lucro_competencia
from meses m
left join ev on ev.mes = m.mes
left join public.v_fluxo_caixa f on f.mes = m.mes
order by m.mes;

create or replace view public.v_ocupacao_mensal with (security_invoker = true) as
with limites as (
  select date_trunc('month', min(data))::date as ini, date_trunc('month', max(data))::date as fim
  from public.bookings where status = 'confirmada'),
meses as (select generate_series(l.ini, l.fim, interval '1 month')::date as mes from limites l where l.ini is not null)
select m.mes,
       extract(day from (m.mes + interval '1 month' - interval '1 day'))::int as dias_no_mes,
       (select count(distinct b.data) from public.bookings b
         where b.status = 'confirmada' and date_trunc('month', b.data)::date = m.mes) as dias_ocupados,
       round(100.0 * (select count(distinct b.data) from public.bookings b
         where b.status = 'confirmada' and date_trunc('month', b.data)::date = m.mes)
         / extract(day from (m.mes + interval '1 month' - interval '1 day')), 1) as taxa_ocupacao
from meses m
order by m.mes;

create or replace view public.v_ticket_medio with (security_invoker = true) as
select date_trunc('month', data)::date as mes, count(*) as festas,
       round(avg(total), 2) as ticket_medio, sum(total) as total
from public.bookings
where status = 'confirmada' and total > 0
group by 1
order by 1;

create or replace view public.v_inadimplencia with (security_invoker = true) as
select
  coalesce(sum(p.valor) filter (where p.status = 'aberto' and p.vencimento < public.sophia_hoje()), 0) as valor_atrasado,
  count(*) filter (where p.status = 'aberto' and p.vencimento < public.sophia_hoje()) as cobrancas_atrasadas,
  count(distinct b.client_id) filter (where p.status = 'aberto' and p.vencimento < public.sophia_hoje()) as clientes_inadimplentes,
  coalesce(sum(p.valor) filter (where p.vencimento < public.sophia_hoje()), 0) as valor_vencido_total,
  case when coalesce(sum(p.valor) filter (where p.vencimento < public.sophia_hoje()), 0) = 0 then 0
       else round(100.0 * sum(p.valor) filter (where p.status = 'aberto' and p.vencimento < public.sophia_hoje())
                  / sum(p.valor) filter (where p.vencimento < public.sophia_hoje()), 1) end as taxa_inadimplencia
from public.payments p
join public.bookings b on b.id = p.booking_id
where p.status <> 'cancelado' and b.status <> 'cancelada';

create or replace view public.v_origem_leads with (security_invoker = true) as
select origem,
       count(*) as leads,
       count(*) filter (where status in ('pre_reserva', 'confirmada', 'realizada')) as convertidos,
       count(*) filter (where status = 'perdida') as perdidos,
       round(100.0 * count(*) filter (where status in ('pre_reserva', 'confirmada', 'realizada')) / nullif(count(*), 0), 1) as taxa_conversao
from public.leads
group by origem
order by leads desc;

create or replace view public.v_funil_leads with (security_invoker = true) as
select s.status, count(l.id) as leads
from (values ('novo', 1), ('orcamento_enviado', 2), ('pre_reserva', 3), ('confirmada', 4), ('realizada', 5), ('perdida', 6)) as s(status, ordem)
left join public.leads l on l.status = s.status
group by s.status, s.ordem
order by s.ordem;

create or replace view public.v_motivos_perda with (security_invoker = true) as
select lower(btrim(motivo_perda)) as motivo, count(*) as leads
from public.leads where status = 'perdida' group by 1 order by 2 desc;

-- datas mais procuradas nos pedidos de orçamento (e se ainda estão livres)
create or replace view public.v_datas_procuradas with (security_invoker = true) as
select l.data_evento, count(*) as procuras,
       exists (select 1 from public.bookings b where b.data = l.data_evento and b.status <> 'cancelada') as ocupada
from public.leads l
where l.data_evento is not null
group by l.data_evento
order by procuras desc, l.data_evento;

create or replace view public.v_festas_proximas with (security_invoker = true) as
select b.id, b.data, b.status, b.cliente, b.tipo_evento, b.total, b.contrato_status,
       coalesce((select sum(p.valor) from public.payments p where p.booking_id = b.id and p.status = 'aberto'), 0) as em_aberto
from public.bookings b
where b.status in ('pre', 'confirmada') and b.data >= public.sophia_hoje()
order by b.data;

revoke all on public.v_faturamento_mensal, public.v_ocupacao_mensal, public.v_ticket_medio, public.v_inadimplencia,
  public.v_origem_leads, public.v_funil_leads, public.v_motivos_perda, public.v_datas_procuradas, public.v_festas_proximas
  from anon, public;
grant select on public.v_faturamento_mensal, public.v_ocupacao_mensal, public.v_ticket_medio, public.v_inadimplencia,
  public.v_origem_leads, public.v_funil_leads, public.v_motivos_perda, public.v_datas_procuradas, public.v_festas_proximas
  to authenticated;

-- ---------------------------------------------------------------------
-- Painel inicial (uma chamada): próximas festas, pagamentos vencendo, leads parados, chamados abertos
-- SECURITY INVOKER: o RLS vale; ainda assim exige gestão de forma explícita.
-- ---------------------------------------------------------------------
create or replace function public.dashboard_resumo()
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare r jsonb;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  select jsonb_build_object(
    'proximas_festas', coalesce((select jsonb_agg(to_jsonb(f)) from (select * from public.v_festas_proximas limit 5) f), '[]'),
    'pagamentos_vencendo', coalesce((select jsonb_agg(to_jsonb(p)) from (
        select id, booking_id, cliente, tipo, valor, vencimento from public.v_pagamentos
         where situacao = 'a_vencer' and vencimento <= public.sophia_hoje() + 7 order by vencimento limit 10) p), '[]'),
    'pagamentos_atrasados', (select jsonb_build_object('qtde', count(*), 'valor', coalesce(sum(valor), 0))
                              from public.v_pagamentos where situacao = 'atrasado' and booking_status <> 'cancelada'),
    'alertas_cancelamento', (select count(*) from public.v_alertas_cancelamento),
    'leads_parados', coalesce((select jsonb_agg(to_jsonb(l)) from (
        select id, nome, telefone, status, data_evento, atualizado_em from public.leads
         where status in ('novo', 'orcamento_enviado') and atualizado_em < now() - interval '2 days'
         order by atualizado_em limit 10) l), '[]'),
    'leads_novos', (select count(*) from public.leads where status = 'novo'),
    'chamados_abertos', (select jsonb_build_object('total', count(*),
                           'urgentes', count(*) filter (where prioridade in ('alta', 'urgente')))
                         from public.maintenance_tickets where status in ('aberto', 'em_andamento')),
    'financeiro', (select to_jsonb(x) from public.v_resumo_financeiro x)
  ) into r;
  return r;
end;
$$;
revoke all on function public.dashboard_resumo() from public, anon;
grant execute on function public.dashboard_resumo() to authenticated;
