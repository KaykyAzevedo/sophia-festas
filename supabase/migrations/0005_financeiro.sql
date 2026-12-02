-- =====================================================================
-- 0005_financeiro — Fase 3
--   payments (cobranças/parcelas), expenses (despesas), taxas extras,
--   gerar_cobrancas() (sinal 20% + saldo em data-5 dias + carnê),
--   views: v_pagamentos (a vencer/pago/atrasado), v_fluxo_caixa, v_resumo_financeiro,
--   v_alertas_cancelamento; bucket privado "comprovantes".
-- Tudo só para dona e gerente (operacional não vê valores).
-- Idempotente. Rode depois da 0004.
-- =====================================================================

create or replace function public.sophia_hoje()
returns date language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date; $$;
grant execute on function public.sophia_hoje() to authenticated;

-- ---------------------------------------------------------------------
-- 1. payments
-- ---------------------------------------------------------------------
create table if not exists public.payments (
  id              uuid primary key default gen_random_uuid(),
  booking_id      uuid not null references public.bookings (id) on delete restrict,
  tipo            text not null check (tipo in ('sinal', 'saldo', 'parcela', 'hora_excedente', 'taxa_limpeza', 'dano', 'outros')),
  numero          integer check (numero is null or numero > 0),          -- nº da parcela do carnê
  total_parcelas  integer check (total_parcelas is null or total_parcelas > 0),
  descricao       text,
  valor           numeric(12, 2) not null check (valor > 0),
  vencimento      date not null,
  status          text not null default 'aberto' check (status in ('aberto', 'pago', 'cancelado')),
  pago_em         date,
  valor_pago      numeric(12, 2) check (valor_pago is null or valor_pago >= 0),
  forma_pagamento text check (forma_pagamento is null or forma_pagamento in
                    ('pix', 'dinheiro', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'carne', 'outro')),
  comprovante_path text,                                                  -- bucket "comprovantes"
  damage_id       uuid,                                                   -- FK criada na 0006 (dano cobrado)
  obs             text,
  criado_por      uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now(),
  constraint payments_pago_completo check (status <> 'pago' or (pago_em is not null and valor_pago is not null))
);
comment on table public.payments is 'Cobranças da reserva. "Atrasado" não é gravado: é calculado na view v_pagamentos (status aberto + vencimento passado).';
create index if not exists payments_booking_idx on public.payments (booking_id);
create index if not exists payments_venc_idx on public.payments (vencimento) where status = 'aberto';
create index if not exists payments_pago_em_idx on public.payments (pago_em) where status = 'pago';

drop trigger if exists payments_atualizado_em on public.payments;
create trigger payments_atualizado_em before update on public.payments
  for each row execute function public.sophia_set_atualizado_em();

-- ---------------------------------------------------------------------
-- 2. expenses
-- ---------------------------------------------------------------------
create table if not exists public.expenses (
  id               uuid primary key default gen_random_uuid(),
  categoria        text not null check (categoria in ('limpeza', 'manutencao', 'agua', 'luz', 'internet', 'impostos', 'outros')),
  descricao        text not null check (length(btrim(descricao)) > 0),
  valor            numeric(12, 2) not null check (valor > 0),
  data             date not null default public.sophia_hoje(),
  pago             boolean not null default true,
  forma_pagamento  text,
  fornecedor       text,
  comprovante_path text,
  booking_id       uuid references public.bookings (id) on delete set null,
  criado_por       uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now()
);
comment on table public.expenses is 'Despesas da casa por categoria. Só dona e gerente.';
create index if not exists expenses_data_idx on public.expenses (data);

drop trigger if exists expenses_atualizado_em on public.expenses;
create trigger expenses_atualizado_em before update on public.expenses
  for each row execute function public.sophia_set_atualizado_em();

alter table public.payments enable row level security;
alter table public.expenses enable row level security;
revoke all on public.payments, public.expenses from anon, public;
grant select, insert, update, delete on public.payments, public.expenses to authenticated;
drop policy if exists payments_staff_all on public.payments;
create policy payments_staff_all on public.payments for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());
drop policy if exists expenses_staff_all on public.expenses;
create policy expenses_staff_all on public.expenses for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());

select public.sophia_audit_attach('public.payments');
select public.sophia_audit_attach('public.expenses');

-- ---------------------------------------------------------------------
-- 3. Funções
-- ---------------------------------------------------------------------
-- Gera sinal + saldo (ou carnê). Sinal vence hoje; saldo = data do evento - X dias (configurável, padrão 5).
create or replace function public.gerar_cobrancas(
  p_booking_id uuid, p_parcelas integer default 1, p_substituir boolean default false)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings%rowtype;
  v_hoje date := public.sophia_hoje();
  v_pct numeric := public.sophia_cfg_num('sinal_percentual', 20);
  v_dias integer := public.sophia_cfg_num('saldo_dias_antes', 5)::int;
  v_max integer := public.sophia_cfg_num('carne_parcelas_max', 6)::int;
  v_sinal numeric(12, 2);
  v_saldo numeric(12, 2);
  v_venc_saldo date;
  v_parc numeric(12, 2);
  i integer;
  v_n integer := 0;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found then raise exception 'Reserva não encontrada.'; end if;
  if b.status = 'cancelada' then raise exception 'Reserva cancelada.'; end if;
  if b.total is null or b.total <= 0 then raise exception 'Informe o valor total da reserva antes de gerar as cobranças.'; end if;
  if p_parcelas < 1 or p_parcelas > v_max then raise exception 'Parcelas do saldo: de 1 a %.', v_max; end if;

  if exists (select 1 from public.payments where booking_id = b.id and tipo in ('sinal', 'saldo', 'parcela') and status <> 'cancelado') then
    if not p_substituir then
      raise exception 'Esta reserva já tem cobranças. Use substituir para refazer (só se nenhuma estiver paga).';
    end if;
    if exists (select 1 from public.payments where booking_id = b.id and tipo in ('sinal', 'saldo', 'parcela') and status = 'pago') then
      raise exception 'Há cobranças já pagas; cancele/ajuste manualmente.';
    end if;
    update public.payments set status = 'cancelado'
     where booking_id = b.id and tipo in ('sinal', 'saldo', 'parcela') and status = 'aberto';
  end if;

  v_sinal := round(b.total * v_pct / 100, 2);
  v_saldo := b.total - v_sinal;
  v_venc_saldo := greatest(b.data - v_dias, v_hoje);

  insert into public.payments (booking_id, tipo, descricao, valor, vencimento)
  values (b.id, 'sinal', 'Sinal de ' || v_pct || '%', v_sinal, v_hoje);
  v_n := 1;

  if v_saldo > 0 then
    if p_parcelas = 1 then
      insert into public.payments (booking_id, tipo, descricao, valor, vencimento)
      values (b.id, 'saldo', 'Saldo do aluguel', v_saldo, v_venc_saldo);
      v_n := v_n + 1;
    else
      v_parc := round(v_saldo / p_parcelas, 2);
      for i in 1..p_parcelas loop
        insert into public.payments (booking_id, tipo, numero, total_parcelas, descricao, valor, vencimento, forma_pagamento)
        values (b.id, 'parcela', i, p_parcelas, 'Carnê ' || i || '/' || p_parcelas,
                case when i = p_parcelas then v_saldo - v_parc * (p_parcelas - 1) else v_parc end,   -- última absorve o centavo
                greatest((v_venc_saldo - make_interval(months => p_parcelas - i))::date, v_hoje), 'carne');
        v_n := v_n + 1;
      end loop;
    end if;
  end if;
  return v_n;
end;
$$;

-- baixa manual (com comprovante opcional)
create or replace function public.baixar_pagamento(
  p_id uuid, p_valor_pago numeric default null, p_forma text default 'pix',
  p_pago_em date default null, p_comprovante_path text default null, p_obs text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.payments set status = 'pago',
         valor_pago = coalesce(p_valor_pago, valor),
         pago_em = coalesce(p_pago_em, public.sophia_hoje()),
         forma_pagamento = p_forma,
         comprovante_path = coalesce(p_comprovante_path, comprovante_path),
         obs = coalesce(p_obs, obs)
   where id = p_id and status = 'aberto';
  if not found then raise exception 'Cobrança não encontrada ou já baixada/cancelada.'; end if;
end;
$$;

-- desfazer baixa: só a dona
create or replace function public.estornar_pagamento(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_dona() then raise exception 'Só a dona estorna pagamentos.' using errcode = '42501'; end if;
  update public.payments set status = 'aberto', pago_em = null, valor_pago = null where id = p_id and status = 'pago';
  if not found then raise exception 'Cobrança não encontrada ou não está paga.'; end if;
end;
$$;

-- taxas extras (hora excedente, limpeza, outros). Danos entram pela vistoria (0006).
create or replace function public.adicionar_taxa_extra(
  p_booking_id uuid, p_tipo text, p_valor numeric default null, p_descricao text default null, p_vencimento date default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid; v_valor numeric := p_valor;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_tipo not in ('hora_excedente', 'taxa_limpeza', 'outros') then raise exception 'Tipo de taxa inválido.'; end if;
  if v_valor is null and p_tipo = 'taxa_limpeza' then v_valor := public.sophia_cfg_num('taxa_limpeza', 150); end if;
  if v_valor is null or v_valor <= 0 then raise exception 'Informe o valor da taxa.'; end if;
  insert into public.payments (booking_id, tipo, descricao, valor, vencimento)
  values (p_booking_id, p_tipo, p_descricao, v_valor, coalesce(p_vencimento, public.sophia_hoje()))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.gerar_cobrancas(uuid, integer, boolean), public.baixar_pagamento(uuid, numeric, text, date, text, text),
  public.estornar_pagamento(uuid), public.adicionar_taxa_extra(uuid, text, numeric, text, date) from public, anon;
grant execute on function public.gerar_cobrancas(uuid, integer, boolean), public.baixar_pagamento(uuid, numeric, text, date, text, text),
  public.estornar_pagamento(uuid), public.adicionar_taxa_extra(uuid, text, numeric, text, date) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Views (security_invoker: respeitam o RLS de quem consulta -> operacional vê 0 linhas)
-- ---------------------------------------------------------------------
create or replace view public.v_pagamentos with (security_invoker = true) as
select p.*,
       case when p.status = 'pago' then 'pago'
            when p.status = 'cancelado' then 'cancelado'
            when p.vencimento < public.sophia_hoje() then 'atrasado'
            else 'a_vencer' end as situacao,
       case when p.status = 'aberto' and p.vencimento < public.sophia_hoje() then public.sophia_hoje() - p.vencimento else 0 end as dias_atraso,
       b.data as data_evento, b.cliente, b.status as booking_status, b.client_id
from public.payments p
join public.bookings b on b.id = p.booking_id;

-- reservas ativas com cobrança vencida e não paga: alerta (a dona decide cancelar; nada é cancelado sozinho)
create or replace view public.v_alertas_cancelamento with (security_invoker = true) as
select b.id as booking_id, b.data as data_evento, b.cliente, b.telefone, b.status as booking_status,
       min(p.vencimento) as vencimento_mais_antigo,
       public.sophia_hoje() - min(p.vencimento) as dias_atraso,
       sum(p.valor) as valor_em_atraso,
       coalesce((select sum(x.valor_pago) from public.payments x where x.booking_id = b.id and x.status = 'pago'), 0) as total_ja_pago
from public.bookings b
join public.payments p on p.booking_id = b.id
where b.status in ('pre', 'confirmada')
  and p.status = 'aberto' and p.tipo in ('sinal', 'saldo', 'parcela')
  and p.vencimento < public.sophia_hoje()
group by b.id;

-- fluxo de caixa mensal: entradas/saídas realizadas e entradas previstas
create or replace view public.v_fluxo_caixa with (security_invoker = true) as
with ent as (
  select date_trunc('month', pago_em)::date as mes, sum(valor_pago) as v
  from public.payments where status = 'pago' group by 1),
prev as (
  select date_trunc('month', p.vencimento)::date as mes, sum(p.valor) as v
  from public.payments p join public.bookings b on b.id = p.booking_id
  where p.status = 'aberto' and b.status <> 'cancelada' group by 1),
sai as (
  select date_trunc('month', data)::date as mes, sum(valor) as v
  from public.expenses where pago group by 1),
meses as (select mes from ent union select mes from prev union select mes from sai)
select m.mes,
       coalesce(e.v, 0) as entradas,
       coalesce(s.v, 0) as saidas,
       coalesce(e.v, 0) - coalesce(s.v, 0) as saldo,
       coalesce(pr.v, 0) as a_receber
from meses m
left join ent e on e.mes = m.mes
left join sai s on s.mes = m.mes
left join prev pr on pr.mes = m.mes
order by m.mes;

-- números para o topo do painel financeiro (1 linha)
create or replace view public.v_resumo_financeiro with (security_invoker = true) as
select
  coalesce(sum(p.valor) filter (where p.status = 'aberto' and b.status <> 'cancelada'), 0) as a_receber,
  coalesce(sum(p.valor) filter (where p.status = 'aberto' and b.status <> 'cancelada' and p.vencimento < public.sophia_hoje()), 0) as atrasado,
  coalesce(sum(p.valor) filter (where p.status = 'aberto' and b.status <> 'cancelada' and p.vencimento between public.sophia_hoje() and public.sophia_hoje() + 7), 0) as vence_7_dias,
  coalesce(sum(p.valor_pago) filter (where p.status = 'pago' and date_trunc('month', p.pago_em) = date_trunc('month', public.sophia_hoje())), 0) as recebido_mes,
  (select coalesce(sum(valor), 0) from public.expenses e where e.pago and date_trunc('month', e.data) = date_trunc('month', public.sophia_hoje())) as despesas_mes
from public.payments p
join public.bookings b on b.id = p.booking_id;

revoke all on public.v_pagamentos, public.v_alertas_cancelamento, public.v_fluxo_caixa, public.v_resumo_financeiro from anon, public;
grant select on public.v_pagamentos, public.v_alertas_cancelamento, public.v_fluxo_caixa, public.v_resumo_financeiro to authenticated;

-- ---------------------------------------------------------------------
-- 5. Storage: comprovantes (privado; só dona e gerente)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('comprovantes', 'comprovantes', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sophia_comprovantes_staff on storage.objects;
create policy sophia_comprovantes_staff on storage.objects for all to authenticated
  using (bucket_id = 'comprovantes' and public.sophia_is_staff())
  with check (bucket_id = 'comprovantes' and public.sophia_is_staff());
