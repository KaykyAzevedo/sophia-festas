-- =====================================================================
-- 0003_clientes_leads — Fase 1 (CRM)
--   clients, leads, funil, criar_lead() público com anti-spam,
--   ligação reserva <-> cliente <-> lead, LGPD (anonimizar cliente)
-- Idempotente. Rode depois da 0002.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Validação de CPF (dígitos verificadores)
-- ---------------------------------------------------------------------
create or replace function public.sophia_cpf_valido(p_cpf text)
returns boolean
language plpgsql
immutable
as $$
declare
  d text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  s int; r int; i int;
begin
  if length(d) <> 11 or d ~ '^(\d)\1{10}$' then return false; end if;
  s := 0;
  for i in 1..9 loop s := s + substr(d, i, 1)::int * (11 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  if r <> substr(d, 10, 1)::int then return false; end if;
  s := 0;
  for i in 1..10 loop s := s + substr(d, i, 1)::int * (12 - i); end loop;
  r := (s * 10) % 11; if r = 10 then r := 0; end if;
  return r = substr(d, 11, 1)::int;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. clients
-- ---------------------------------------------------------------------
create table if not exists public.clients (
  id                  uuid primary key default gen_random_uuid(),
  nome                text not null check (length(btrim(nome)) > 0),
  cpf                 text check (cpf is null or public.sophia_cpf_valido(cpf)),
  rg                  text,
  telefone            text,
  telefone_digits     text generated always as (regexp_replace(coalesce(telefone, ''), '\D', '', 'g')) stored,
  email               text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  cep                 text,
  endereco            text,
  numero              text,
  complemento         text,
  bairro              text,
  cidade              text,
  uf                  text check (uf is null or length(uf) = 2),
  obs                 text,
  consentimento_lgpd_em timestamptz,
  anonimizado_em      timestamptz,
  criado_por          uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now()
);
comment on table public.clients is 'Clientes (dado pessoal: CPF, RG, telefone). Só dona e gerente (RLS).';

-- CPF só com dígitos (normaliza) e único
create or replace function public.sophia_clients_normaliza()
returns trigger language plpgsql as $$
begin
  if new.cpf is not null then new.cpf := regexp_replace(new.cpf, '\D', '', 'g'); end if;
  if new.cpf = '' then new.cpf := null; end if;
  new.email := nullif(lower(btrim(new.email)), '');
  new.atualizado_em := now();
  return new;
end;
$$;
drop trigger if exists clients_normaliza on public.clients;
create trigger clients_normaliza before insert or update on public.clients
  for each row execute function public.sophia_clients_normaliza();

create unique index if not exists clients_cpf_uniq on public.clients (cpf) where cpf is not null;
create index if not exists clients_nome_idx on public.clients (lower(nome));
create index if not exists clients_tel_idx on public.clients (telefone_digits);

-- acha (ou cria) o cliente de uma reserva: pelo telefone; sem telefone, pelo nome
create or replace function public.sophia_resolver_cliente(p_nome text, p_telefone text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dig text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_id uuid;
begin
  if v_dig <> '' then
    select id into v_id from public.clients
     where telefone_digits = v_dig and anonimizado_em is null order by criado_em limit 1;
  else
    select id into v_id from public.clients
     where lower(btrim(nome)) = lower(btrim(p_nome)) and telefone_digits = '' and anonimizado_em is null
     order by criado_em limit 1;
  end if;
  if v_id is null then
    insert into public.clients (nome, telefone) values (btrim(p_nome), nullif(btrim(p_telefone), ''))
    returning id into v_id;
  end if;
  return v_id;
end;
$$;
revoke all on function public.sophia_resolver_cliente(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. leads
-- ---------------------------------------------------------------------
create table if not exists public.leads (
  id               uuid primary key default gen_random_uuid(),
  nome             text not null check (length(btrim(nome)) between 2 and 100),
  telefone         text not null,
  telefone_digits  text generated always as (regexp_replace(coalesce(telefone, ''), '\D', '', 'g')) stored,
  email            text,
  data_evento      date,
  tipo_evento      text check (tipo_evento is null or length(tipo_evento) <= 60),
  convidados       integer check (convidados is null or convidados between 1 and 2000),
  mensagem         text check (mensagem is null or length(mensagem) <= 1000),
  origem           text not null default 'site' check (origem in ('site', 'whatsapp', 'instagram', 'indicacao', 'outro')),
  status           text not null default 'novo'
                   check (status in ('novo', 'orcamento_enviado', 'pre_reserva', 'confirmada', 'realizada', 'perdida')),
  motivo_perda     text,
  consentimento_lgpd boolean not null default false,
  utm              jsonb not null default '{}'::jsonb,
  ip_hash          text,
  user_agent       text,
  client_id        uuid references public.clients (id) on delete set null,
  responsavel_id   uuid references auth.users (id) on delete set null,
  ultimo_contato_em timestamptz,
  criado_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  constraint leads_perdida_motivo check (status <> 'perdida' or length(btrim(coalesce(motivo_perda, ''))) > 0)
);
comment on table public.leads is 'Pedidos de orçamento. O site grava só pela função criar_lead(); a tabela não é acessível ao público.';
create index if not exists leads_status_idx on public.leads (status, criado_em desc);
create index if not exists leads_tel_idx on public.leads (telefone_digits, criado_em desc);
create index if not exists leads_ip_idx on public.leads (ip_hash, criado_em desc);

drop trigger if exists leads_atualizado_em on public.leads;
create trigger leads_atualizado_em before update on public.leads
  for each row execute function public.sophia_set_atualizado_em();

-- ---------------------------------------------------------------------
-- 4. bookings ganha vínculos (colunas novas; a agenda atual continua funcionando)
-- ---------------------------------------------------------------------
alter table public.bookings add column if not exists client_id uuid references public.clients (id) on delete set null;
alter table public.bookings add column if not exists lead_id uuid references public.leads (id) on delete set null;
alter table public.bookings add column if not exists realizada_em timestamptz;
alter table public.bookings add column if not exists contrato_status text not null default 'nao_enviado';
alter table public.bookings drop constraint if exists bookings_contrato_status_check;
alter table public.bookings add constraint bookings_contrato_status_check
  check (contrato_status in ('nao_enviado', 'enviado', 'assinado'));
alter table public.leads add column if not exists booking_id uuid references public.bookings (id) on delete set null;

create index if not exists bookings_client_idx on public.bookings (client_id);
create index if not exists bookings_lead_idx on public.bookings (lead_id);
create index if not exists leads_booking_idx on public.leads (booking_id);
create index if not exists leads_client_idx on public.leads (client_id);

-- toda reserva nova (mesmo vinda da agenda atual) já nasce ligada a um cliente
create or replace function public.sophia_bookings_link_client()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.client_id is null then
    new.client_id := public.sophia_resolver_cliente(new.cliente, new.telefone);
  end if;
  return new;
end;
$$;
revoke all on function public.sophia_bookings_link_client() from public, anon, authenticated;
drop trigger if exists bookings_link_client on public.bookings;
create trigger bookings_link_client before insert on public.bookings
  for each row execute function public.sophia_bookings_link_client();

-- migra reservas antigas (sem cliente)
update public.bookings b
   set client_id = public.sophia_resolver_cliente(b.cliente, b.telefone)
 where b.client_id is null;

-- reserva muda de status -> funil do lead acompanha
create or replace function public.sophia_bookings_sync_lead()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.lead_id is not null and (new.status is distinct from old.status or new.realizada_em is distinct from old.realizada_em) then
    update public.leads l set
      status = case
        when new.realizada_em is not null and new.status = 'confirmada' then 'realizada'
        when new.status = 'confirmada' then 'confirmada'
        when new.status = 'pre' then 'pre_reserva'
        else 'perdida' end,
      motivo_perda = case when new.status = 'cancelada' then coalesce(l.motivo_perda, 'Reserva cancelada') else l.motivo_perda end,
      booking_id = new.id
    where l.id = new.lead_id;
  end if;
  return new;
end;
$$;
revoke all on function public.sophia_bookings_sync_lead() from public, anon, authenticated;
drop trigger if exists bookings_sync_lead on public.bookings;
create trigger bookings_sync_lead after update on public.bookings
  for each row execute function public.sophia_bookings_sync_lead();

-- ---------------------------------------------------------------------
-- 5. RLS: só dona e gerente
-- ---------------------------------------------------------------------
alter table public.clients enable row level security;
alter table public.leads enable row level security;
revoke all on public.clients, public.leads from anon, public;
grant select, insert, update, delete on public.clients, public.leads to authenticated;

drop policy if exists clients_staff_all on public.clients;
create policy clients_staff_all on public.clients for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());
drop policy if exists leads_staff_all on public.leads;
create policy leads_staff_all on public.leads for all to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());

select public.sophia_audit_attach('public.clients');
select public.sophia_audit_attach('public.leads');

-- ---------------------------------------------------------------------
-- 6. criar_lead(): único jeito de o site público gravar um lead
-- ---------------------------------------------------------------------
create or replace function public.criar_lead(
  p_nome text,
  p_telefone text,
  p_email text default null,
  p_data_evento date default null,
  p_tipo_evento text default null,
  p_convidados integer default null,
  p_mensagem text default null,
  p_origem text default 'site',
  p_consentimento boolean default false,
  p_website text default null,        -- armadilha anti-robô: o campo fica escondido no formulário
  p_utm jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text := btrim(coalesce(p_nome, ''));
  v_dig text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_hdr json := nullif(current_setting('request.headers', true), '')::json;
  v_ip text := nullif(btrim(split_part(coalesce(v_hdr ->> 'x-forwarded-for', ''), ',', 1)), '');
  v_iph text;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_client uuid;
  v_id uuid;
begin
  -- robô preencheu a armadilha: finge sucesso e não grava
  if btrim(coalesce(p_website, '')) <> '' then
    return jsonb_build_object('ok', true);
  end if;

  if length(v_nome) < 2 or length(v_nome) > 100 then
    raise exception 'Informe seu nome.' using errcode = 'P0001';
  end if;
  if length(v_dig) < 10 or length(v_dig) > 13 then
    raise exception 'Informe um telefone válido com DDD.' using errcode = 'P0001';
  end if;
  if v_email is not null and (length(v_email) > 150 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'E-mail inválido.' using errcode = 'P0001';
  end if;
  if p_data_evento is not null and (p_data_evento < v_hoje or p_data_evento > v_hoje + 1100) then
    raise exception 'Data do evento inválida.' using errcode = 'P0001';
  end if;
  if p_convidados is not null and (p_convidados < 1 or p_convidados > 2000) then
    raise exception 'Número de convidados inválido.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_mensagem, '')) > 1000 or length(coalesce(p_tipo_evento, '')) > 60 then
    raise exception 'Texto muito longo.' using errcode = 'P0001';
  end if;
  if coalesce(p_origem, 'site') not in ('site', 'whatsapp', 'instagram', 'indicacao', 'outro') then
    p_origem := 'site';
  end if;

  v_iph := case when v_ip is null then null
           else encode(sha256(convert_to('sophia|' || v_ip, 'UTF8')), 'hex') end;

  -- mesmo telefone nos últimos 10 min: já recebemos, não duplica
  if exists (select 1 from public.leads where telefone_digits = v_dig and criado_em > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true);
  end if;

  -- limites por hora (telefone, IP e total)
  if (select count(*) from public.leads where telefone_digits = v_dig and criado_em > now() - interval '1 hour')
       >= public.sophia_cfg_num('lead_max_por_hora_telefone', 3)
     or (v_iph is not null and (select count(*) from public.leads where ip_hash = v_iph and criado_em > now() - interval '1 hour')
       >= public.sophia_cfg_num('lead_max_por_hora_ip', 10))
     or (select count(*) from public.leads where criado_em > now() - interval '1 hour')
       >= public.sophia_cfg_num('lead_max_por_hora_total', 60) then
    raise exception 'Muitos pedidos em pouco tempo. Chame a gente pelo WhatsApp.' using errcode = 'PT429';
  end if;

  select id into v_client from public.clients
   where telefone_digits = v_dig and anonimizado_em is null order by criado_em limit 1;

  insert into public.leads (nome, telefone, email, data_evento, tipo_evento, convidados, mensagem, origem,
                            consentimento_lgpd, utm, ip_hash, user_agent, client_id)
  values (v_nome, btrim(p_telefone), v_email, p_data_evento, nullif(btrim(p_tipo_evento), ''), p_convidados,
          nullif(btrim(p_mensagem), ''), coalesce(p_origem, 'site'), coalesce(p_consentimento, false),
          case when p_utm is not null and jsonb_typeof(p_utm) = 'object' and length(p_utm::text) < 500 then p_utm else '{}'::jsonb end,
          v_iph, left(coalesce(v_hdr ->> 'user-agent', ''), 300), v_client)
  returning id into v_id;

  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.criar_lead(text, text, text, date, text, integer, text, text, boolean, text, jsonb) from public;
grant execute on function public.criar_lead(text, text, text, date, text, integer, text, text, boolean, text, jsonb) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Ações do funil (dona/gerente)
-- ---------------------------------------------------------------------
-- lead -> reserva com um clique (pré-reserva por padrão)
create or replace function public.converter_lead_em_reserva(
  p_lead_id uuid, p_data date default null, p_status text default 'pre', p_total numeric default 0)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.leads%rowtype;
  v_data date;
  v_client uuid;
  v_book uuid;
begin
  if not public.sophia_is_staff() then
    raise exception 'Sem permissão.' using errcode = '42501';
  end if;
  if p_status not in ('pre', 'confirmada') then
    raise exception 'Status inicial deve ser pre ou confirmada.';
  end if;
  select * into l from public.leads where id = p_lead_id for update;
  if not found then raise exception 'Lead não encontrado.'; end if;
  if l.booking_id is not null then raise exception 'Este lead já virou reserva.'; end if;
  v_data := coalesce(p_data, l.data_evento);
  if v_data is null then raise exception 'Informe a data da reserva.'; end if;

  v_client := coalesce(l.client_id, public.sophia_resolver_cliente(l.nome, l.telefone));
  if l.email is not null then
    update public.clients set email = coalesce(email, l.email) where id = v_client;
  end if;

  insert into public.bookings (data, status, cliente, telefone, tipo_evento, total, client_id, lead_id,
                               detalhes, obs)
  values (v_data, p_status, l.nome, l.telefone, l.tipo_evento, coalesce(p_total, 0), v_client, l.id,
          case when l.convidados is not null then jsonb_build_object('guests', l.convidados) else '{}'::jsonb end,
          l.mensagem)
  returning id into v_book;      -- 23505 se a data já estiver ocupada

  update public.leads set booking_id = v_book, client_id = v_client,
         status = case when p_status = 'confirmada' then 'confirmada' else 'pre_reserva' end
   where id = l.id;
  return v_book;
end;
$$;
revoke all on function public.converter_lead_em_reserva(uuid, date, text, numeric) from public, anon;
grant execute on function public.converter_lead_em_reserva(uuid, date, text, numeric) to authenticated;

-- festa aconteceu
create or replace function public.marcar_festa_realizada(p_booking_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.bookings set realizada_em = coalesce(realizada_em, now())
   where id = p_booking_id and status = 'confirmada';
  if not found then raise exception 'Só reservas confirmadas podem ser marcadas como realizadas.'; end if;
end;
$$;
revoke all on function public.marcar_festa_realizada(uuid) from public, anon;
grant execute on function public.marcar_festa_realizada(uuid) to authenticated;

-- LGPD: apaga dados pessoais do cliente mantendo os números financeiros
create or replace function public.anonimizar_cliente(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_dona() then raise exception 'Só a dona pode anonimizar.' using errcode = '42501'; end if;
  update public.clients set nome = 'Cliente anonimizado', cpf = null, rg = null, telefone = null, email = null,
         cep = null, endereco = null, numero = null, complemento = null, bairro = null, cidade = null, uf = null,
         obs = null, anonimizado_em = now()
   where id = p_client_id;
  update public.bookings set cliente = 'Cliente anonimizado', telefone = null where client_id = p_client_id;
  update public.leads set nome = 'Cliente anonimizado', telefone = '00000000000', email = null, mensagem = null,
         ip_hash = null, user_agent = null where client_id = p_client_id;
end;
$$;
revoke all on function public.anonimizar_cliente(uuid) from public, anon;
grant execute on function public.anonimizar_cliente(uuid) to authenticated;
