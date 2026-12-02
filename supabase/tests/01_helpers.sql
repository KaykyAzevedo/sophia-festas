-- =====================================================================
-- Funções de apoio dos testes (schema "tests"). Rode UMA vez depois das migrações.
-- Seguro: só cria funções; os dados de teste são criados dentro de cada arquivo e desfeitos (ROLLBACK).
-- Para remover: drop schema tests cascade;
-- =====================================================================
create schema if not exists tests;
grant usage on schema tests to public;

create or replace function tests.uid(p_nome text) returns uuid language sql immutable as $$
  select case p_nome
    when 'dona'        then 'aaaaaaaa-0000-0000-0000-000000000001'
    when 'gerente'     then 'aaaaaaaa-0000-0000-0000-000000000002'
    when 'operacional' then 'aaaaaaaa-0000-0000-0000-000000000003'
    when 'inativo'     then 'aaaaaaaa-0000-0000-0000-000000000004'
    when 'semperfil'   then 'aaaaaaaa-0000-0000-0000-000000000005'
  end::uuid;
$$;

-- cria usuários e perfis de teste (rodar como dono do banco, dentro da transação do teste)
create or replace function tests.seed() returns void language plpgsql as $$
begin
  reset role;
  insert into auth.users (id, email, email_confirmed_at)
  select tests.uid(n), n || '@teste.local', now() from unnest(array['dona','gerente','operacional','inativo','semperfil']) n
  on conflict do nothing;
  insert into public.profiles (id, email, nome, papel, ativo) values
    (tests.uid('dona'), 'dona@teste.local', 'Dona', 'dona', true),
    (tests.uid('gerente'), 'gerente@teste.local', 'Gerente', 'gerente', true),
    (tests.uid('operacional'), 'operacional@teste.local', 'Faxina', 'operacional', true),
    (tests.uid('inativo'), 'inativo@teste.local', 'Inativo', 'gerente', false)
  on conflict (id) do update set papel = excluded.papel, ativo = excluded.ativo;
end $$;

-- age como: 'anon' ou um dos usuários acima
create or replace function tests.como(p_quem text) returns void language plpgsql as $$
begin
  reset role;
  if p_quem = 'anon' then
    perform set_config('request.jwt.claims', '{"role":"anon"}', true);
    perform set_config('request.jwt.claim.sub', '', true);
    execute 'set local role anon';
  elsif p_quem = 'service' then
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    execute 'set local role service_role';
  else
    perform set_config('request.jwt.claims', json_build_object('sub', tests.uid(p_quem), 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', tests.uid(p_quem)::text, true);
    execute 'set local role authenticated';
  end if;
end $$;

create or replace function tests.admin() returns void language plpgsql as $$
begin reset role; end $$;

create or replace function tests.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

-- o SQL deve dar erro (opcionalmente com um trecho da mensagem ou SQLSTATE)
create or replace function tests.erro(p_sql text, p_msg text, p_trecho text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_trecho is not null and sqlerrm not ilike '%' || p_trecho || '%' and sqlstate <> p_trecho then
      raise exception 'FALHOU: % (erro inesperado: % / %)', p_msg, sqlstate, sqlerrm;
    end if;
    raise notice 'ok - % [%]', p_msg, left(sqlerrm, 70);
    return;
  end;
  raise exception 'FALHOU: % (deveria dar erro e não deu)', p_msg;
end $$;

create or replace function tests.linhas(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin execute 'select count(*) from (' || p_sql || ') q' into n; return n; end $$;

-- linhas afetadas por um UPDATE/DELETE (0 = o RLS bloqueou em silêncio)
create or replace function tests.afetadas(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin execute p_sql; get diagnostics n = row_count; return n; end $$;

grant execute on all functions in schema tests to public;
