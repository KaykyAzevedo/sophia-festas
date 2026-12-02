-- =====================================================================
-- 0008_endurecimento — fecha o que o Supabase libera por padrão
--   No Supabase, tudo que nasce em "public" já vem com acesso total para anon/authenticated
--   (incluindo TRUNCATE, que ignora o RLS) e com EXECUTE para o público em toda função.
--   Aqui deixamos só o necessário:
--     anon          -> apenas as 5 funções públicas (disponibilidade, lead, contrato por token)
--     authenticated -> select/insert/update/delete (sujeito ao RLS), sem TRUNCATE/REFERENCES/TRIGGER
-- Idempotente. Rode por último (e de novo depois de qualquer migração nova).
-- =====================================================================
do $$
declare r record;
begin
  -- tabelas e views: tira o que é perigoso
  for r in select c.oid::regclass as obj, c.relkind
             from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm') loop
    execute format('revoke all on %s from anon, public', r.obj);
    execute format('revoke truncate, references, trigger on %s from authenticated', r.obj);
    if r.relkind in ('v', 'm') then
      execute format('revoke insert, update, delete on %s from authenticated', r.obj);
    end if;
  end loop;

  -- sequências
  for r in select c.oid::regclass as obj from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'S' loop
    execute format('revoke all on %s from anon, public', r.obj);
  end loop;

  -- funções: ninguém executa por padrão (as migrações já deram EXECUTE a quem precisa)
  for r in select p.oid::regprocedure as f
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind in ('f', 'p')
              and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    execute format('revoke execute on function %s from public, anon', r.f);
  end loop;
end $$;

-- gatilhos e auxiliares internos: nenhuma chamada direta por usuários logados
do $$
declare r record;
begin
  for r in select p.oid::regprocedure as f
             from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.prokind = 'f'
              and (p.prorettype = 'trigger'::regtype
                   or p.proname in ('sophia_admin_allowlist', 'sophia_audit_mask', 'sophia_cfg_num', 'sophia_audit_attach',
                                    'sophia_conceder_papel', 'sophia_resolver_cliente')) loop
    execute format('revoke execute on function %s from authenticated', r.f);
  end loop;
end $$;

-- as únicas funções que o visitante sem login pode chamar
grant execute on function
  public.booked_dates(),
  public.criar_lead(text, text, text, date, text, integer, text, text, boolean, text, jsonb),
  public.get_contract_by_token(text),
  public.sign_contract(text, text, text, text, jsonb, boolean, boolean, text, text, text),
  public.sophia_token_aceita_upload(text)
to anon, authenticated;

-- auxiliares puros usados em CHECKs/defaults de quem grava
grant execute on function public.sophia_cpf_valido(text), public.sophia_hoje() to authenticated;

-- objetos futuros criados por este usuário já nascem sem EXECUTE para anon/público
alter default privileges in schema public revoke execute on functions from anon, public;
