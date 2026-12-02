-- =====================================================================
-- Auditoria de segurança estrutural (vale para QUALQUER tabela/função nova que alguém criar depois)
-- =====================================================================
begin;
select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity) = 0,
  'toda tabela de public tem RLS ligado');

select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind in ('r', 'v')
                    and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert')
                      or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))) = 0,
  'anon não tem nenhum privilégio em tabelas e views');

select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind in ('r', 'v')
                    and (has_table_privilege('authenticated', c.oid, 'truncate') or has_table_privilege('authenticated', c.oid, 'references')
                      or has_table_privilege('authenticated', c.oid, 'trigger'))) = 0,
  'authenticated não tem TRUNCATE/REFERENCES/TRIGGER (TRUNCATE ignoraria o RLS)');

select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'v'
                    and (has_table_privilege('authenticated', c.oid, 'insert') or has_table_privilege('authenticated', c.oid, 'update')
                      or has_table_privilege('authenticated', c.oid, 'delete'))) = 0,
  'views são somente leitura');

select tests.ok((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = 'public' and c.relkind = 'v' and coalesce((select option_value from pg_options_to_table(c.reloptions)
                        where option_name = 'security_invoker'), 'false') <> 'true') = 0,
  'toda view usa security_invoker (respeita o RLS de quem consulta)');

select tests.ok((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute'))
                = array['booked_dates', 'criar_lead', 'get_contract_by_token', 'sign_contract', 'sophia_token_aceita_upload'],
  'anon só executa as 5 funções públicas');

-- lista EXATA do que usuários logados podem chamar (qualquer função nova precisa entrar aqui de propósito)
select tests.ok((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and has_function_privilege('authenticated', p.oid, 'execute'))
                = (select array_agg(x order by x) from unnest(array['abonar_dano', 'adicionar_taxa_extra', 'agenda_equipe', 'alerta_cancelamento_decidir', 'anonimizar_cliente', 'baixar_pagamento', 'baixar_pagamento_parcial', 'booked_dates', 'cancelar_pagamento', 'editar_pagamento',
                        'cancelar_contrato', 'cobrar_dano', 'concluir_chamado', 'concluir_vistoria', 'converter_lead_em_reserva',
                        'criar_contrato', 'criar_lead', 'current_papel', 'dashboard_resumo', 'estornar_pagamento', 'gerar_cobrancas',
                        'gerar_danos_da_vistoria', 'get_contract_by_token', 'has_role', 'iniciar_vistoria', 'marcar_contrato_enviado',
                        'marcar_festa_realizada', 'publicar_versao_contrato', 'reabrir_vistoria', 'renovar_link_contrato', 'sign_contract',
                        'sophia_cpf_valido', 'sophia_hoje', 'sophia_is_admin', 'sophia_is_dona', 'sophia_is_equipe', 'sophia_is_staff',
                        'sophia_token_aceita_upload', 'whatsapp_descartar', 'whatsapp_marcar_enviado', 'whatsapp_registrar_optout', 'whatsapp_remover_optout']) x),
  'authenticated só executa a lista combinada de funções (nada de conceder papel, gatilhos, config)');

-- reservar envio é só das Edge Functions (service_role)
select tests.ok(has_function_privilege('service_role', 'public.whatsapp_reservar_envio(text,text,text,uuid,uuid,uuid,text)', 'execute')
                and not has_function_privilege('authenticated', 'public.whatsapp_reservar_envio(text,text,text,uuid,uuid,uuid,text)', 'execute')
                and not has_function_privilege('anon', 'public.whatsapp_reservar_envio(text,text,text,uuid,uuid,uuid,text)', 'execute'),
  'whatsapp_reservar_envio: só service_role executa');

-- toda função SECURITY DEFINER fixa o search_path (evita sequestro de schema)
select tests.ok((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.prosecdef
                    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')) = 0,
  'toda função SECURITY DEFINER define search_path');

-- nenhum bucket público
select tests.ok((select count(*) from storage.buckets where public) = 0, 'nenhum bucket de Storage é público');

rollback;
