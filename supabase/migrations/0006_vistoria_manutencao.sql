-- =====================================================================
-- 0006_vistoria_manutencao — Fase 4
--   inspections / inspection_items (entrada e saída, item com problema exige foto e descrição),
--   damages (dano -> cobrança em payments), maintenance_tickets, house_items,
--   bucket privado "vistorias".
-- Operacional acessa vistoria e manutenção, mas NUNCA valores
-- (valores ficam em damages, maintenance_costs e house_item_valores: só dona e gerente).
-- Idempotente. Rode depois da 0005.
-- =====================================================================

create or replace function public.sophia_is_equipe()   -- dona, gerente ou operacional
returns boolean language sql stable security definer set search_path = public
as $$ select public.has_role('dona', 'gerente', 'operacional'); $$;
revoke all on function public.sophia_is_equipe() from public, anon;
grant execute on function public.sophia_is_equipe() to authenticated;

-- ---------------------------------------------------------------------
-- 1. Itens da casa
-- ---------------------------------------------------------------------
create table if not exists public.house_items (
  id    uuid primary key default gen_random_uuid(),
  grupo text not null,
  nome  text not null,
  ativo boolean not null default true,
  unique (grupo, nome)
);
create table if not exists public.house_item_valores (
  house_item_id   uuid primary key references public.house_items (id) on delete cascade,
  valor_reposicao numeric(12, 2) not null check (valor_reposicao >= 0)
);
comment on table public.house_item_valores is 'Valor de reposição dos itens: só dona e gerente.';

insert into public.house_items (grupo, nome)
select g ->> 'g', i
from public.contract_versions v, jsonb_array_elements(v.checklist) g, jsonb_array_elements_text(g -> 'items') i
where v.numero = 1
on conflict (grupo, nome) do nothing;

-- ---------------------------------------------------------------------
-- 2. Vistorias
-- ---------------------------------------------------------------------
create table if not exists public.inspections (
  id             uuid primary key default gen_random_uuid(),
  booking_id     uuid not null references public.bookings (id) on delete cascade,
  tipo           text not null check (tipo in ('entrada', 'saida')),
  status         text not null default 'em_andamento' check (status in ('em_andamento', 'concluida')),
  responsavel_id uuid references auth.users (id) on delete set null default auth.uid(),
  iniciada_em    timestamptz not null default now(),
  concluida_em   timestamptz,
  obs            text,
  atualizado_em  timestamptz not null default now(),
  unique (booking_id, tipo)
);
create table if not exists public.inspection_items (
  id            uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references public.inspections (id) on delete cascade,
  grupo         text not null,
  item          text not null,
  situacao      text not null default 'pendente' check (situacao in ('pendente', 'ok', 'problema', 'nao_se_aplica')),
  descricao     text,
  fotos         text[] not null default '{}',     -- caminhos no bucket "vistorias"
  atualizado_em timestamptz not null default now(),
  unique (inspection_id, grupo, item),
  constraint inspection_item_problema_exige check (
    situacao <> 'problema' or (length(btrim(coalesce(descricao, ''))) > 0 and cardinality(fotos) > 0))
);
create index if not exists inspection_items_insp_idx on public.inspection_items (inspection_id);

drop trigger if exists inspections_atualizado_em on public.inspections;
create trigger inspections_atualizado_em before update on public.inspections
  for each row execute function public.sophia_set_atualizado_em();
drop trigger if exists inspection_items_atualizado_em on public.inspection_items;
create trigger inspection_items_atualizado_em before update on public.inspection_items
  for each row execute function public.sophia_set_atualizado_em();

-- cria a vistoria com os itens do checklist ativo do contrato (idempotente)
create or replace function public.iniciar_vistoria(p_booking_id uuid, p_tipo text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if not public.sophia_is_equipe() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_tipo not in ('entrada', 'saida') then raise exception 'Tipo deve ser entrada ou saida.'; end if;
  if not exists (select 1 from public.bookings where id = p_booking_id and status <> 'cancelada') then
    raise exception 'Reserva não encontrada ou cancelada.';
  end if;
  select id into v_id from public.inspections where booking_id = p_booking_id and tipo = p_tipo;
  if v_id is not null then return v_id; end if;

  insert into public.inspections (booking_id, tipo) values (p_booking_id, p_tipo) returning id into v_id;
  insert into public.inspection_items (inspection_id, grupo, item)
  select v_id, g ->> 'g', i
  from public.contract_versions v, jsonb_array_elements(v.checklist) g, jsonb_array_elements_text(g -> 'items') i
  where v.ativa;
  return v_id;
end;
$$;

create or replace function public.concluir_vistoria(p_inspection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_equipe() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if exists (select 1 from public.inspection_items where inspection_id = p_inspection_id and situacao = 'pendente') then
    raise exception 'Ainda há itens pendentes. Marque todos como ok, problema ou não se aplica.';
  end if;
  update public.inspections set status = 'concluida', concluida_em = now()
   where id = p_inspection_id and status = 'em_andamento';
  if not found then raise exception 'Vistoria não encontrada ou já concluída.'; end if;
end;
$$;

-- reabrir: só gestão
create or replace function public.reabrir_vistoria(p_inspection_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.inspections set status = 'em_andamento', concluida_em = null where id = p_inspection_id;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Danos (só gestão) e cobrança
-- ---------------------------------------------------------------------
create table if not exists public.damages (
  id                 uuid primary key default gen_random_uuid(),
  booking_id         uuid not null references public.bookings (id) on delete cascade,
  inspection_item_id uuid unique references public.inspection_items (id) on delete set null,
  grupo              text,
  item               text not null,
  descricao          text,
  fotos              text[] not null default '{}',
  valor_conserto     numeric(12, 2) check (valor_conserto is null or valor_conserto >= 0),
  status             text not null default 'registrado' check (status in ('registrado', 'cobrado', 'abonado', 'cancelado')),
  payment_id         uuid references public.payments (id) on delete set null,
  motivo_abono       text,
  criado_por         uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now()
);
comment on table public.damages is 'Danos achados na vistoria de saída. Valores: só dona e gerente. cobrar_dano() gera a cobrança.';
create index if not exists damages_booking_idx on public.damages (booking_id);
drop trigger if exists damages_atualizado_em on public.damages;
create trigger damages_atualizado_em before update on public.damages
  for each row execute function public.sophia_set_atualizado_em();

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'payments_damage_fk') then
    alter table public.payments add constraint payments_damage_fk
      foreign key (damage_id) references public.damages (id) on delete set null;
  end if;
end $$;

-- compara entrada x saída: item com problema na saída que estava ok (ou sem registro) na entrada vira dano
create or replace function public.gerar_danos_da_vistoria(p_booking_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_n integer;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if not exists (select 1 from public.inspections where booking_id = p_booking_id and tipo = 'saida' and status = 'concluida') then
    raise exception 'A vistoria de saída precisa estar concluída.';
  end if;
  with ins as (
    insert into public.damages (booking_id, inspection_item_id, grupo, item, descricao, fotos, valor_conserto)
    select p_booking_id, s.id, s.grupo, s.item, s.descricao, s.fotos,
           (select hv.valor_reposicao from public.house_items hi
              join public.house_item_valores hv on hv.house_item_id = hi.id
             where hi.grupo = s.grupo and hi.nome = s.item)
    from public.inspection_items s
    join public.inspections si on si.id = s.inspection_id and si.booking_id = p_booking_id and si.tipo = 'saida'
    left join public.inspections ei on ei.booking_id = p_booking_id and ei.tipo = 'entrada'
    left join public.inspection_items e on e.inspection_id = ei.id and e.grupo = s.grupo and e.item = s.item
    where s.situacao = 'problema'
      and coalesce(e.situacao, 'ok') <> 'problema'       -- se já estava com problema na entrada, não é dano da festa
    on conflict (inspection_item_id) do nothing
    returning 1)
  select count(*) into v_n from ins;
  return v_n;
end;
$$;

-- dano vira cobrança (payments tipo 'dano'), sem digitar duas vezes
create or replace function public.cobrar_dano(p_damage_id uuid, p_valor numeric default null, p_vencimento date default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare d public.damages%rowtype; v_valor numeric; v_pay uuid;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  select * into d from public.damages where id = p_damage_id for update;
  if not found then raise exception 'Dano não encontrado.'; end if;
  if d.status <> 'registrado' then raise exception 'Este dano já foi % .', d.status; end if;
  v_valor := coalesce(p_valor, d.valor_conserto);
  if v_valor is null or v_valor <= 0 then raise exception 'Informe o valor do conserto.'; end if;

  insert into public.payments (booking_id, tipo, descricao, valor, vencimento, damage_id)
  values (d.booking_id, 'dano', 'Dano: ' || d.item || coalesce(' — ' || nullif(d.descricao, ''), ''), v_valor,
          coalesce(p_vencimento, public.sophia_hoje() + 7), d.id)
  returning id into v_pay;
  update public.damages set status = 'cobrado', valor_conserto = v_valor, payment_id = v_pay where id = d.id;
  return v_pay;
end;
$$;

create or replace function public.abonar_dano(p_damage_id uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_motivo, ''))) = 0 then raise exception 'Informe o motivo.'; end if;
  update public.damages set status = 'abonado', motivo_abono = p_motivo where id = p_damage_id and status = 'registrado';
  if not found then raise exception 'Dano não encontrado ou já tratado.'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Manutenção
-- ---------------------------------------------------------------------
create table if not exists public.maintenance_tickets (
  id               uuid primary key default gen_random_uuid(),
  titulo           text not null check (length(btrim(titulo)) > 0),
  descricao        text,
  local_item       text,
  house_item_id    uuid references public.house_items (id) on delete set null,
  booking_id       uuid references public.bookings (id) on delete set null,
  prioridade       text not null default 'media' check (prioridade in ('baixa', 'media', 'alta', 'urgente')),
  status           text not null default 'aberto' check (status in ('aberto', 'em_andamento', 'concluido', 'cancelado')),
  responsavel_id   uuid references auth.users (id) on delete set null,
  responsavel_nome text,
  fotos            text[] not null default '{}',
  aberto_por       uuid references auth.users (id) on delete set null default auth.uid(),
  aberto_em        timestamptz not null default now(),
  concluido_em     timestamptz,
  atualizado_em    timestamptz not null default now()
);
create index if not exists maintenance_status_idx on public.maintenance_tickets (status, prioridade);
drop trigger if exists maintenance_atualizado_em on public.maintenance_tickets;
create trigger maintenance_atualizado_em before update on public.maintenance_tickets
  for each row execute function public.sophia_set_atualizado_em();

create table if not exists public.maintenance_costs (
  ticket_id  uuid primary key references public.maintenance_tickets (id) on delete cascade,
  custo      numeric(12, 2) not null check (custo >= 0),
  expense_id uuid references public.expenses (id) on delete set null,
  obs        text
);
comment on table public.maintenance_costs is 'Custo do chamado: só dona e gerente (operacional não vê valores).';

-- conclui o chamado e (opcional) lança a despesa de manutenção
create or replace function public.concluir_chamado(p_ticket_id uuid, p_custo numeric default null, p_lancar_despesa boolean default false)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare t public.maintenance_tickets%rowtype; v_exp uuid;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.maintenance_tickets set status = 'concluido', concluido_em = now()
   where id = p_ticket_id and status in ('aberto', 'em_andamento') returning * into t;
  if not found then raise exception 'Chamado não encontrado ou já encerrado.'; end if;
  if p_custo is not null and p_custo >= 0 then
    if p_lancar_despesa and p_custo > 0 then
      insert into public.expenses (categoria, descricao, valor) values ('manutencao', 'Chamado: ' || t.titulo, p_custo)
      returning id into v_exp;
    end if;
    insert into public.maintenance_costs (ticket_id, custo, expense_id) values (t.id, p_custo, v_exp)
    on conflict (ticket_id) do update set custo = excluded.custo, expense_id = coalesce(excluded.expense_id, public.maintenance_costs.expense_id);
  end if;
end;
$$;

revoke all on function public.iniciar_vistoria(uuid, text), public.concluir_vistoria(uuid), public.reabrir_vistoria(uuid),
  public.gerar_danos_da_vistoria(uuid), public.cobrar_dano(uuid, numeric, date), public.abonar_dano(uuid, text),
  public.concluir_chamado(uuid, numeric, boolean) from public, anon;
grant execute on function public.iniciar_vistoria(uuid, text), public.concluir_vistoria(uuid), public.reabrir_vistoria(uuid),
  public.gerar_danos_da_vistoria(uuid), public.cobrar_dano(uuid, numeric, date), public.abonar_dano(uuid, text),
  public.concluir_chamado(uuid, numeric, boolean) to authenticated;

-- ---------------------------------------------------------------------
-- 5. Comparação entrada x saída (sem valores)
-- ---------------------------------------------------------------------
create or replace view public.v_vistoria_comparacao with (security_invoker = true) as
select si.booking_id, s.grupo, s.item,
       e.situacao as situacao_entrada, e.descricao as descricao_entrada, e.fotos as fotos_entrada,
       s.situacao as situacao_saida,  s.descricao as descricao_saida,  s.fotos as fotos_saida,
       (s.situacao = 'problema' and coalesce(e.situacao, 'ok') <> 'problema') as novo_problema
from public.inspection_items s
join public.inspections si on si.id = s.inspection_id and si.tipo = 'saida'
left join public.inspections ei on ei.booking_id = si.booking_id and ei.tipo = 'entrada'
left join public.inspection_items e on e.inspection_id = ei.id and e.grupo = s.grupo and e.item = s.item;
revoke all on public.v_vistoria_comparacao from anon, public;
grant select on public.v_vistoria_comparacao to authenticated;

-- ---------------------------------------------------------------------
-- 6. RLS
-- ---------------------------------------------------------------------
alter table public.house_items enable row level security;
alter table public.house_item_valores enable row level security;
alter table public.inspections enable row level security;
alter table public.inspection_items enable row level security;
alter table public.damages enable row level security;
alter table public.maintenance_tickets enable row level security;
alter table public.maintenance_costs enable row level security;
revoke all on public.house_items, public.house_item_valores, public.inspections, public.inspection_items,
  public.damages, public.maintenance_tickets, public.maintenance_costs from anon, public;
grant select, insert, update, delete on public.house_items, public.house_item_valores, public.inspections,
  public.inspection_items, public.damages, public.maintenance_tickets, public.maintenance_costs to authenticated;

-- itens da casa: toda a equipe lê; gestão altera
drop policy if exists house_items_equipe_select on public.house_items;
create policy house_items_equipe_select on public.house_items for select to authenticated using (public.sophia_is_equipe());
drop policy if exists house_items_staff_write on public.house_items;
create policy house_items_staff_write on public.house_items for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());
drop policy if exists house_item_valores_staff on public.house_item_valores;
create policy house_item_valores_staff on public.house_item_valores for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());

-- vistorias: equipe lê e cria; só edita enquanto "em andamento" (gestão sempre); só gestão apaga
drop policy if exists inspections_select on public.inspections;
create policy inspections_select on public.inspections for select to authenticated using (public.sophia_is_equipe());
drop policy if exists inspections_insert on public.inspections;
create policy inspections_insert on public.inspections for insert to authenticated with check (public.sophia_is_equipe());
drop policy if exists inspections_update on public.inspections;
create policy inspections_update on public.inspections for update to authenticated
  using (public.sophia_is_staff() or (public.sophia_is_equipe() and status = 'em_andamento'))
  with check (public.sophia_is_staff() or (public.sophia_is_equipe() and status = 'em_andamento'));
drop policy if exists inspections_delete on public.inspections;
create policy inspections_delete on public.inspections for delete to authenticated using (public.sophia_is_staff());

drop policy if exists inspection_items_select on public.inspection_items;
create policy inspection_items_select on public.inspection_items for select to authenticated using (public.sophia_is_equipe());
drop policy if exists inspection_items_insert on public.inspection_items;
create policy inspection_items_insert on public.inspection_items for insert to authenticated
  with check (public.sophia_is_staff() or (public.sophia_is_equipe() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'em_andamento')));
drop policy if exists inspection_items_update on public.inspection_items;
create policy inspection_items_update on public.inspection_items for update to authenticated
  using (public.sophia_is_staff() or (public.sophia_is_equipe() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'em_andamento')))
  with check (public.sophia_is_staff() or (public.sophia_is_equipe() and exists (
    select 1 from public.inspections i where i.id = inspection_id and i.status = 'em_andamento')));
drop policy if exists inspection_items_delete on public.inspection_items;
create policy inspection_items_delete on public.inspection_items for delete to authenticated using (public.sophia_is_staff());

drop policy if exists damages_staff_all on public.damages;
create policy damages_staff_all on public.damages for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());

-- chamados: equipe lê, abre e atualiza os não encerrados; gestão apaga
drop policy if exists maintenance_select on public.maintenance_tickets;
create policy maintenance_select on public.maintenance_tickets for select to authenticated using (public.sophia_is_equipe());
drop policy if exists maintenance_insert on public.maintenance_tickets;
create policy maintenance_insert on public.maintenance_tickets for insert to authenticated with check (public.sophia_is_equipe());
drop policy if exists maintenance_update on public.maintenance_tickets;
create policy maintenance_update on public.maintenance_tickets for update to authenticated
  using (public.sophia_is_staff() or (public.sophia_is_equipe() and status in ('aberto', 'em_andamento')))
  with check (public.sophia_is_staff() or (public.sophia_is_equipe() and status in ('aberto', 'em_andamento')));
drop policy if exists maintenance_delete on public.maintenance_tickets;
create policy maintenance_delete on public.maintenance_tickets for delete to authenticated using (public.sophia_is_staff());

drop policy if exists maintenance_costs_staff on public.maintenance_costs;
create policy maintenance_costs_staff on public.maintenance_costs for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());

select public.sophia_audit_attach('public.inspections');
select public.sophia_audit_attach('public.inspection_items');
select public.sophia_audit_attach('public.damages');
select public.sophia_audit_attach('public.maintenance_tickets');
select public.sophia_audit_attach('public.maintenance_costs');

-- ---------------------------------------------------------------------
-- 7. Storage: fotos de vistoria e manutenção (privado). Equipe envia e vê; gestão altera/apaga.
--    Caminhos: inspections/<id da vistoria>/<arquivo>  e  chamados/<id do chamado>/<arquivo>
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('vistorias', 'vistorias', false, 8388608, array['image/png', 'image/jpeg', 'image/webp', 'image/heic'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sophia_vistorias_select on storage.objects;
create policy sophia_vistorias_select on storage.objects for select to authenticated
  using (bucket_id = 'vistorias' and public.sophia_is_equipe());
drop policy if exists sophia_vistorias_insert on storage.objects;
create policy sophia_vistorias_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vistorias' and public.sophia_is_equipe());
drop policy if exists sophia_vistorias_staff_write on storage.objects;
create policy sophia_vistorias_staff_write on storage.objects for update to authenticated
  using (bucket_id = 'vistorias' and public.sophia_is_staff()) with check (bucket_id = 'vistorias' and public.sophia_is_staff());
drop policy if exists sophia_vistorias_staff_delete on storage.objects;
create policy sophia_vistorias_staff_delete on storage.objects for delete to authenticated
  using (bucket_id = 'vistorias' and public.sophia_is_staff());
