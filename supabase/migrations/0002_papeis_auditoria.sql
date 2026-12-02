-- =====================================================================
-- 0002_papeis_auditoria — Fase 0
--   * 3 papéis: dona (tudo), gerente (tudo menos configurações e usuários),
--     operacional (só agenda resumida e vistoria; nunca valores nem CPF)
--   * has_role(), current_papel(), RLS por papel em profiles e bookings
--   * auditoria (audit_log + gatilhos), configurações
-- Idempotente. Rode depois da 0001.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. profiles: novos papéis + "ativo"
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists ativo boolean not null default true;

alter table public.profiles drop constraint if exists profiles_papel_check;
update public.profiles set papel = 'dona' where papel = 'admin';   -- admins antigos viram dona
alter table public.profiles alter column papel set default 'operacional';  -- menor privilégio por padrão
alter table public.profiles add constraint profiles_papel_check
  check (papel in ('dona', 'gerente', 'operacional'));

comment on column public.profiles.papel is 'dona = tudo; gerente = tudo menos configurações e usuários; operacional = só vistoria/manutenção e agenda resumida (sem valores nem CPF).';

-- ---------------------------------------------------------------------
-- 2. Funções de papel (SECURITY DEFINER para não recursar no RLS de profiles)
-- ---------------------------------------------------------------------
create or replace function public.current_papel()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select p.papel from public.profiles p where p.id = auth.uid() and p.ativo;
$$;

create or replace function public.has_role(variadic papeis text[])
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(public.current_papel() = any (papeis), false);
$$;

create or replace function public.sophia_is_dona()  returns boolean language sql stable security definer set search_path = public
as $$ select public.has_role('dona'); $$;

-- dona ou gerente ("equipe de gestão"): quem pode ver valores e dados pessoais
create or replace function public.sophia_is_staff() returns boolean language sql stable security definer set search_path = public
as $$ select public.has_role('dona', 'gerente'); $$;

-- compatibilidade com a 0001 / agenda atual: "admin" = dona ou gerente
create or replace function public.sophia_is_admin() returns boolean language sql stable security definer set search_path = public
as $$ select public.has_role('dona', 'gerente'); $$;

revoke all on function public.current_papel(), public.has_role(text[]), public.sophia_is_dona(),
  public.sophia_is_staff(), public.sophia_is_admin() from public, anon;
grant execute on function public.current_papel(), public.has_role(text[]), public.sophia_is_dona(),
  public.sophia_is_staff(), public.sophia_is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Auditoria
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id               bigint generated always as identity primary key,
  em               timestamptz not null default now(),
  usuario_id       uuid,
  usuario_email    text,
  papel            text,
  tabela           text not null,
  registro_id      text,
  acao             text not null check (acao in ('INSERT', 'UPDATE', 'DELETE')),
  campos_alterados text[],
  antes            jsonb,
  depois           jsonb
);
comment on table public.audit_log is 'Quem alterou o quê e quando. Só a dona lê; ninguém altera ou apaga (gatilho bloqueia). CPF fica mascarado.';
create index if not exists audit_log_tabela_reg_idx on public.audit_log (tabela, registro_id, em desc);
create index if not exists audit_log_em_idx on public.audit_log (em desc);

-- mascara CPF e caminhos de arquivos sensíveis no log (LGPD)
create or replace function public.sophia_audit_mask(j jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare k text;
begin
  if j is null then return null; end if;
  foreach k in array array['cpf', 'cpf_assinante'] loop
    if j ? k and jsonb_typeof(j -> k) = 'string' then
      j := jsonb_set(j, array[k], to_jsonb('***' || right(regexp_replace(j ->> k, '\D', '', 'g'), 2)));
    end if;
  end loop;
  return j;
end;
$$;

create or replace function public.sophia_audit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes jsonb;
  v_depois jsonb;
  v_campos text[];
  v_email text;
begin
  if tg_op in ('UPDATE', 'DELETE') then v_antes := to_jsonb(old) - 'atualizado_em'; end if;
  if tg_op in ('INSERT', 'UPDATE') then v_depois := to_jsonb(new) - 'atualizado_em'; end if;

  if tg_op = 'UPDATE' then
    if v_antes = v_depois then return null; end if;     -- nada mudou de fato
    select array_agg(d.key order by d.key) into v_campos
      from jsonb_each(v_depois) d where d.value is distinct from v_antes -> d.key;
  end if;

  select u.email into v_email from auth.users u where u.id = auth.uid();

  insert into public.audit_log (usuario_id, usuario_email, papel, tabela, registro_id, acao, campos_alterados, antes, depois)
  values (auth.uid(), v_email, public.current_papel(), tg_table_name,
          coalesce(v_depois ->> 'id', v_antes ->> 'id'), tg_op, v_campos,
          public.sophia_audit_mask(v_antes), public.sophia_audit_mask(v_depois));
  return null;
end;
$$;
revoke all on function public.sophia_audit() from public, anon, authenticated;

-- liga o gatilho de auditoria numa tabela (idempotente). "zz_" para rodar por último.
create or replace function public.sophia_audit_attach(t regclass)
returns void
language plpgsql
as $$
begin
  execute format('drop trigger if exists zz_audit on %s', t);
  execute format('create trigger zz_audit after insert or update or delete on %s for each row execute function public.sophia_audit()', t);
end;
$$;
revoke all on function public.sophia_audit_attach(regclass) from public, anon, authenticated;

-- audit_log é somente-acréscimo
create or replace function public.sophia_audit_imutavel()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_log é imutável' using errcode = '42501';
end;
$$;
drop trigger if exists audit_log_no_change on public.audit_log;
create trigger audit_log_no_change before update or delete on public.audit_log
  for each row execute function public.sophia_audit_imutavel();

alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, public, authenticated;
grant select on public.audit_log to authenticated;
drop policy if exists audit_log_dona_select on public.audit_log;
create policy audit_log_dona_select on public.audit_log
  for select to authenticated using (public.sophia_is_dona());

-- ---------------------------------------------------------------------
-- 4. RLS de profiles: cada um lê o próprio; só a dona gerencia usuários
-- ---------------------------------------------------------------------
drop policy if exists profiles_admin_all on public.profiles;
drop policy if exists profiles_self_select on public.profiles;
drop policy if exists profiles_dona_all on public.profiles;
create policy profiles_self_select on public.profiles
  for select to authenticated using (id = auth.uid() or public.sophia_is_dona());
drop policy if exists profiles_dona_insert on public.profiles;
drop policy if exists profiles_dona_update on public.profiles;
drop policy if exists profiles_dona_delete on public.profiles;
create policy profiles_dona_insert on public.profiles for insert to authenticated with check (public.sophia_is_dona());
create policy profiles_dona_update on public.profiles for update to authenticated
  using (public.sophia_is_dona()) with check (public.sophia_is_dona());
create policy profiles_dona_delete on public.profiles for delete to authenticated using (public.sophia_is_dona());

-- nunca deixar o sistema sem nenhuma dona ativa
create or replace function public.sophia_profiles_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.papel = 'dona' and old.ativo
     and (tg_op = 'DELETE' or new.papel <> 'dona' or not new.ativo)
     and not exists (select 1 from public.profiles p where p.id <> old.id and p.papel = 'dona' and p.ativo) then
    raise exception 'Não é possível remover ou rebaixar a última dona ativa.' using errcode = 'P0001';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
revoke all on function public.sophia_profiles_guard() from public, anon, authenticated;
drop trigger if exists profiles_guard on public.profiles;
create trigger profiles_guard before update or delete on public.profiles
  for each row execute function public.sophia_profiles_guard();

-- ---------------------------------------------------------------------
-- 5. Cadastro automático: e-mails da lista viram DONA (demais: use sophia_conceder_papel)
-- ---------------------------------------------------------------------
create or replace function public.sophia_on_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email_confirmed_at is not null
     and lower(new.email) = any (public.sophia_admin_allowlist()) then
    insert into public.profiles (id, email, nome, papel)
    values (new.id, lower(new.email), split_part(new.email, '@', 1), 'dona')
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.sophia_on_auth_user() from public, anon, authenticated;

-- Para o SQL Editor (roda como dono do banco; não é chamável pelo site):
--   select public.sophia_conceder_papel('maria@exemplo.com', 'Maria', 'gerente');
create or replace function public.sophia_conceder_papel(p_email text, p_nome text, p_papel text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  if p_papel not in ('dona', 'gerente', 'operacional') then
    raise exception 'Papel inválido: %', p_papel;
  end if;
  select id into v_id from auth.users where lower(email) = lower(p_email);
  if v_id is null then
    raise exception 'Usuário % não existe em Authentication > Users. Crie-o primeiro.', p_email;
  end if;
  insert into public.profiles (id, email, nome, papel, ativo)
  values (v_id, lower(p_email), coalesce(p_nome, split_part(p_email, '@', 1)), p_papel, true)
  on conflict (id) do update set papel = excluded.papel, nome = excluded.nome, ativo = true;
end;
$$;
revoke all on function public.sophia_conceder_papel(text, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 6. RLS de bookings por papel; operacional só vê a agenda resumida (RPC)
-- ---------------------------------------------------------------------
drop policy if exists bookings_admin_all on public.bookings;
drop policy if exists bookings_staff_all on public.bookings;
create policy bookings_staff_all on public.bookings
  for all to authenticated
  using (public.sophia_is_staff())
  with check (public.sophia_is_staff());

create or replace function public.agenda_equipe(p_de date default null, p_ate date default null)
returns table (id uuid, data date, status text, cliente text, tipo_evento text, inicio text, fim text, convidados int, obs_operacional text)
language sql
stable
security definer
set search_path = public
as $$
  select b.id, b.data, b.status, split_part(btrim(b.cliente), ' ', 1), b.tipo_evento,
         b.detalhes ->> 'start', b.detalhes ->> 'end',
         case when (b.detalhes ->> 'guests') ~ '^\d+$' then (b.detalhes ->> 'guests')::int end,
         b.detalhes ->> 'obs_operacional'
  from public.bookings b
  where public.has_role('dona', 'gerente', 'operacional')
    and b.status <> 'cancelada'
    and b.data >= coalesce(p_de, (now() at time zone 'America/Sao_Paulo')::date - 7)
    and b.data <= coalesce(p_ate, (now() at time zone 'America/Sao_Paulo')::date + 180)
  order by b.data;
$$;
comment on function public.agenda_equipe is 'Agenda para a equipe operacional: só data, primeiro nome, tipo, horário e convidados. Sem telefone, valores ou CPF.';
revoke all on function public.agenda_equipe(date, date) from public, anon;
grant execute on function public.agenda_equipe(date, date) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Configurações (só a dona altera; gestão lê)
-- ---------------------------------------------------------------------
create table if not exists public.configuracoes (
  chave          text primary key,
  valor          jsonb not null,
  descricao      text,
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid references auth.users (id) on delete set null
);
insert into public.configuracoes (chave, valor, descricao) values
  ('sinal_percentual',      '20',  'Percentual do sinal para confirmar a data'),
  ('saldo_dias_antes',      '5',   'Saldo vence X dias antes do evento'),
  ('taxa_limpeza',          '150', 'Taxa de limpeza (R$)'),
  ('taxa_hora_excedente',   '0',   'Valor da hora excedente (R$) — definir com a dona'),
  ('carne_parcelas_max',    '6',   'Máximo de parcelas do carnê'),
  ('lead_max_por_hora_telefone', '3', 'Anti-spam: leads por telefone por hora'),
  ('lead_max_por_hora_ip',  '10',  'Anti-spam: leads por IP por hora'),
  ('lead_max_por_hora_total', '60', 'Anti-spam: leads totais por hora')
on conflict (chave) do nothing;

create or replace function public.sophia_cfg_num(p_chave text, p_padrao numeric)
returns numeric language sql stable security definer set search_path = public
as $$ select coalesce((select (valor #>> '{}')::numeric from public.configuracoes where chave = p_chave), p_padrao); $$;
-- uso interno (funções SECURITY DEFINER): não é chamável por ninguém de fora, senão o operacional leria valores
revoke all on function public.sophia_cfg_num(text, numeric) from public, anon, authenticated;

drop trigger if exists configuracoes_atualizado_em on public.configuracoes;
create trigger configuracoes_atualizado_em before update on public.configuracoes
  for each row execute function public.sophia_set_atualizado_em();

alter table public.configuracoes enable row level security;
revoke all on public.configuracoes from anon, public;
grant select, insert, update, delete on public.configuracoes to authenticated;
drop policy if exists cfg_staff_select on public.configuracoes;
drop policy if exists cfg_dona_write on public.configuracoes;
create policy cfg_staff_select on public.configuracoes for select to authenticated using (public.sophia_is_staff());
create policy cfg_dona_write on public.configuracoes for all to authenticated
  using (public.sophia_is_dona()) with check (public.sophia_is_dona());

-- ---------------------------------------------------------------------
-- 8. Auditoria ligada nas tabelas sensíveis (as próximas migrações ligam as suas)
-- ---------------------------------------------------------------------
select public.sophia_audit_attach('public.profiles');
select public.sophia_audit_attach('public.bookings');
select public.sophia_audit_attach('public.configuracoes');
