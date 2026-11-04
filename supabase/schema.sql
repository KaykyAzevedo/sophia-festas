-- =====================================================================
-- Sophia Festas — esquema do banco (Supabase / PostgreSQL)
-- Cole TUDO no SQL Editor do Supabase e clique em Run.
-- Pode ser executado de novo sem estragar nada (usa "if not exists"/"or replace").
--
-- ANTES de rodar: edite a lista de e-mails na função public.sophia_admin_allowlist()
-- (seção 7) com os e-mails que podem virar administradores.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Perfis: quem é administrador da agenda
-- ---------------------------------------------------------------------
create table if not exists public.profiles (
  id        uuid primary key references auth.users (id) on delete cascade,
  email     text not null,
  nome      text,
  papel     text not null default 'admin' check (papel in ('admin')),
  criado_em timestamptz not null default now()
);
comment on table public.profiles is 'Usuários autorizados a usar a agenda. Quem não está aqui não acessa nada.';

-- ---------------------------------------------------------------------
-- 2. Reservas (casa única: uma reserva ativa por data)
-- ---------------------------------------------------------------------
create table if not exists public.bookings (
  id             uuid primary key default gen_random_uuid(),
  data           date not null,
  status         text not null default 'pre' check (status in ('confirmada', 'pre', 'cancelada')),
  cliente        text not null check (length(btrim(cliente)) > 0),
  telefone       text,
  tipo_evento    text,
  horas_extras   integer not null default 0 check (horas_extras >= 0),
  total          numeric(12, 2) not null default 0 check (total >= 0),
  opcionais      jsonb not null default '[]'::jsonb,   -- ids dos opcionais escolhidos
  detalhes       jsonb not null default '{}'::jsonb,   -- horário, convidados, termo, valores manuais dos opcionais
  obs            text,
  pagamento      jsonb not null default '{}'::jsonb,   -- {"pay": "Sinal pago", "deposit": 500}
  criado_por     uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);
comment on table public.bookings is 'Reservas da casa. Dados pessoais: só administradores acessam (RLS).';
comment on column public.bookings.status is 'confirmada = aparece como indisponível no site; pre = pré-reserva; cancelada = libera a data.';

-- Duas reservas NÃO canceladas na mesma data são proibidas (cancelada libera a data).
create unique index if not exists bookings_data_ativa_uniq
  on public.bookings (data)
  where status <> 'cancelada';

create index if not exists bookings_data_idx on public.bookings (data);

-- ---------------------------------------------------------------------
-- 3. Trigger: atualiza "atualizado_em" a cada alteração
-- ---------------------------------------------------------------------
create or replace function public.sophia_set_atualizado_em()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.atualizado_em := now();
  return new;
end;
$$;

drop trigger if exists bookings_atualizado_em on public.bookings;
create trigger bookings_atualizado_em
  before update on public.bookings
  for each row execute function public.sophia_set_atualizado_em();

-- ---------------------------------------------------------------------
-- 4. Função auxiliar: o usuário logado é administrador?
--    SECURITY DEFINER para poder ler profiles dentro das políticas sem recursão.
-- ---------------------------------------------------------------------
create or replace function public.sophia_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.papel = 'admin'
  );
$$;

revoke all on function public.sophia_is_admin() from public, anon;
grant execute on function public.sophia_is_admin() to authenticated;

-- ---------------------------------------------------------------------
-- 5. RLS: só administradores leem e escrevem; ANON não acessa as tabelas
-- ---------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.bookings enable row level security;

-- tira qualquer permissão padrão de anon e do público
revoke all on public.profiles from anon, public;
revoke all on public.bookings from anon, public;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.bookings to authenticated;

drop policy if exists profiles_admin_all on public.profiles;
create policy profiles_admin_all on public.profiles
  for all to authenticated
  using (public.sophia_is_admin())
  with check (public.sophia_is_admin());

drop policy if exists bookings_admin_all on public.bookings;
create policy bookings_admin_all on public.bookings
  for all to authenticated
  using (public.sophia_is_admin())
  with check (public.sophia_is_admin());

-- ---------------------------------------------------------------------
-- 6. Disponibilidade pública: SÓ datas confirmadas e futuras, nenhum dado pessoal
--    (o site chama POST /rest/v1/rpc/booked_dates com a chave anon)
-- ---------------------------------------------------------------------
create or replace function public.booked_dates()
returns setof date
language sql
stable
security definer
set search_path = public
as $$
  select b.data
  from public.bookings b
  where b.status = 'confirmada'
    and b.data >= (now() at time zone 'America/Sao_Paulo')::date
  order by b.data;
$$;

revoke all on function public.booked_dates() from public;
grant execute on function public.booked_dates() to anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. (Opcional, recomendado) Criação automática do perfil admin para e-mails da lista
--    Quando um usuário com e-mail da lista tem o e-mail CONFIRMADO, o perfil é criado.
--    Mantenha "Allow new users to sign up" DESLIGADO (veja supabase/README.md).
-- ---------------------------------------------------------------------
create or replace function public.sophia_admin_allowlist()
returns text[]
language sql
immutable
as $$
  -- >>> EDITE AQUI: e-mails em minúsculas, entre aspas simples, separados por vírgula <<<
  select array[
    'troque-por-um-email-real@exemplo.com'
  ]::text[];
$$;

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
    values (new.id, lower(new.email), split_part(new.email, '@', 1), 'admin')
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;

revoke all on function public.sophia_on_auth_user() from public, anon, authenticated;

drop trigger if exists sophia_on_auth_user_ins on auth.users;
create trigger sophia_on_auth_user_ins
  after insert on auth.users
  for each row execute function public.sophia_on_auth_user();

drop trigger if exists sophia_on_auth_user_upd on auth.users;
create trigger sophia_on_auth_user_upd
  after update of email_confirmed_at on auth.users
  for each row execute function public.sophia_on_auth_user();

-- Perfis dos usuários que JÁ existem e estão na lista (útil se você criou o usuário antes de rodar este script)
insert into public.profiles (id, email, nome, papel)
select u.id, lower(u.email), split_part(u.email, '@', 1), 'admin'
from auth.users u
where u.email_confirmed_at is not null
  and lower(u.email) = any (public.sophia_admin_allowlist())
on conflict (id) do nothing;
