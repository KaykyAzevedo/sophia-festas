-- =====================================================================
-- Correções da revisão da Lupa (0010): contrato v2, snapshot, escrita direta, IP, LGPD, Storage
-- =====================================================================
begin;
select tests.seed();
insert into public.bookings (id, data, status, cliente, telefone, total, tipo_evento, detalhes)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'confirmada', 'Maria Silva', '11999990000', 1000, 'Aniversário',
        '{"start":"14:00","end":"22:00","guests":50}');

-- ------------------------------------------------------------------ 1. contrato v2
select tests.ok((select ativa from public.contract_versions where numero = 2), 'versão 2 do contrato está ativa');
select tests.ok((select corpo like '%8 horas de festa%' and corpo like '%8 horas de uso%' and corpo not like '%6 horas%'
                        and corpo like '%taxa extra%' and corpo like '%sinal de 20%' || '%' and corpo like '%5 dias antes%'
                        and corpo like '%Regras da casa%' and corpo like '%Responsabilidade por danos%' from public.contract_versions where numero = 2),
  'v2 diz 8 horas, taxa extra, sinal 20%, saldo 5 dias, regras e responsabilidade por danos');
select tests.ok((select corpo like '%6 horas%' from public.contract_versions where numero = 1), 'v1 (histórico) não foi alterada');
select tests.ok((select checklist = (select checklist from public.contract_versions where numero = 1) from public.contract_versions where numero = 2), 'v2 mantém os 4 grupos do checklist');

-- ------------------------------------------------------------------ 3. escrita direta
select tests.como('gerente');
select public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001');
select tests.ok(tests.afetadas($$update public.payments set valor = 1$$) = 0, 'gerente NÃO altera payments direto (PATCH = 0 linhas)');
select tests.ok(tests.afetadas($$delete from public.payments$$) = 0, 'gerente NÃO apaga payments direto');
select tests.erro($$insert into public.payments (booking_id, tipo, valor, vencimento) values ('bbbbbbbb-0000-0000-0000-000000000001','outros',10,current_date)$$, 'gerente NÃO insere payments direto', '42501');
select tests.ok(tests.afetadas($$delete from public.bookings$$) = 0, 'gerente NÃO apaga reservas');
select tests.ok(tests.afetadas($$delete from public.clients$$) = 0, 'gerente NÃO apaga clientes');
select tests.ok(tests.afetadas($$delete from public.expenses$$) = 0, 'gerente NÃO apaga despesas');
select tests.erro($$update public.bookings set contrato_status = 'assinado'$$, 'gerente NÃO falsifica contrato_status', 'só mudam pelas funções');
select tests.erro($$update public.bookings set realizada_em = now()$$, 'gerente NÃO marca realizada direto', 'só mudam pelas funções');
select tests.erro($$update public.bookings set total = 5 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$, 'gerente NÃO muda o total de reserva com cobranças', 'já tem cobranças');
select tests.ok(tests.afetadas($$update public.bookings set obs = 'ok' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$) = 1, 'gerente edita dados comuns da reserva');
select public.editar_pagamento((select id from public.payments where tipo = 'saldo'), 700, current_date + 20, 'Saldo ajustado');
select tests.ok((select valor from public.payments where tipo = 'saldo') = 700, 'gerente edita cobrança aberta pela função editar_pagamento');
select public.cancelar_pagamento((select id from public.payments where tipo = 'saldo'), 'combinado');
select tests.ok((select status from public.payments where tipo = 'saldo') = 'cancelado', 'gerente cancela cobrança pela função');
select tests.erro($$select public.cancelar_pagamento((select id from public.payments where tipo = 'saldo'))$$, 'cancelar duas vezes falha', 'já paga');

select tests.como('operacional');
select tests.ok(tests.afetadas($$update public.payments set valor = 1$$) = 0 and tests.afetadas($$delete from public.payments$$) = 0
                 and tests.afetadas($$delete from public.bookings$$) = 0, 'operacional não altera nem apaga payments/bookings');
select tests.erro($$select public.editar_pagamento(gen_random_uuid(), 1)$$, 'operacional não chama editar_pagamento', 'Sem permissão');

select tests.como('dona');
select tests.ok(tests.afetadas($$update public.payments set obs = 'dona' where tipo = 'sinal'$$) = 1, 'dona altera payments direto');
select tests.ok(tests.afetadas($$update public.bookings set total = 1100 where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$) = 1, 'dona altera o total mesmo com cobranças');

-- ------------------------------------------------------------------ 4. vistoria
select tests.como('operacional');
select tests.erro(format($$insert into public.inspections (booking_id, tipo, status) values ('bbbbbbbb-0000-0000-0000-000000000001','entrada','concluida')$$),
  'operacional não cria vistoria já concluída', '42501');
select tests.erro(format($$insert into public.inspections (booking_id, tipo, responsavel_id) values ('bbbbbbbb-0000-0000-0000-000000000001','entrada',%L)$$, tests.uid('dona')),
  'operacional não cria vistoria em nome de outra pessoa', '42501');
select tests.ok(public.iniciar_vistoria('bbbbbbbb-0000-0000-0000-000000000001', 'entrada') is not null, 'iniciar_vistoria continua funcionando');

-- ------------------------------------------------------------------ 5/6. IP confiável e eventos
select tests.como('anon');
select set_config('request.headers', '{"x-forwarded-for":"1.1.1.1, 203.0.113.9","user-agent":"t"}', true);
select tests.admin();
select tests.ok(public.sophia_client_ip() = '203.0.113.9', 'IP = ÚLTIMO item do x-forwarded-for');
select set_config('request.headers', '{"x-forwarded-for":"1.1.1.1, 203.0.113.9","x-real-ip":"198.51.100.4"}', true);
select tests.ok(public.sophia_client_ip() = '198.51.100.4', 'x-real-ip tem prioridade sobre x-forwarded-for');
select set_config('request.headers', '{"x-forwarded-for":"1.1.1.1","x-real-ip":"198.51.100.4","cf-connecting-ip":"192.0.2.50"}', true);
select tests.ok(public.sophia_client_ip() = '192.0.2.50', 'cf-connecting-ip tem prioridade máxima');

-- atacante muda o PRIMEIRO item do x-forwarded-for a cada pedido: continua limitado pelo último
select tests.como('anon');
do $$ begin
  for i in 1..10 loop
    perform set_config('request.headers', json_build_object('x-forwarded-for', '9.9.9.' || i || ', 203.0.113.9')::text, true);
    perform public.criar_lead('Pessoa ' || i, '1197100' || lpad(i::text, 4, '0'));
  end loop;
  perform set_config('request.headers', '{"x-forwarded-for":"9.9.9.99, 203.0.113.9"}', true);
end $$;
select tests.ok((public.criar_lead('Pessoa 11', '11971009999')) ->> 'ok' = 'false', 'trocar o 1º item do x-forwarded-for não burla o limite por IP');
select set_config('request.headers', '', true);

-- limite diário por telefone (a cada hora um lead novo, simulado por datas antigas)
select tests.admin();
insert into public.leads (nome, telefone, criado_em) select 'Ana Dia', '11955550000', now() - (n || ' hours')::interval from generate_series(2, 7) n;
select tests.como('anon');
select tests.ok((public.criar_lead('Ana Dia', '(11) 95555-0000')) ->> 'ok' = 'false', 'limite diário por telefone (6/dia)');

-- ... e o estouro do teto global vira alerta para a dona
select tests.admin();
update public.configuracoes set valor = '1' where chave = 'lead_max_por_hora_total';
select tests.como('anon');
select tests.ok((public.criar_lead('Outra Pessoa', '11944440000')) ->> 'ok' = 'false', 'teto global estourado devolve ok=false');
select tests.como('dona');
select tests.ok((public.dashboard_resumo() -> 'alertas_seguranca' ->> 'ocorrencias')::int >= 2, 'dashboard_resumo mostra alertas de segurança');
select tests.ok(tests.linhas('select * from public.seguranca_eventos') >= 2, 'dona lê eventos de segurança');
select tests.como('operacional');
select tests.ok(tests.linhas('select * from public.seguranca_eventos') = 0, 'operacional não lê eventos de segurança');
select tests.como('anon');
select tests.erro('select * from public.seguranca_eventos', 'anon não lê eventos de segurança', '42501');

-- ------------------------------------------------------------------ 2. snapshot da reserva
select tests.como('gerente');
select set_config('t.contrato', (public.criar_contrato('bbbbbbbb-0000-0000-0000-000000000001')) ->> 'id', true);
select set_config('t.token', (select token from public.contracts where id = current_setting('t.contrato')::uuid), true);
select tests.admin();
insert into storage.objects (bucket_id, name) values ('assinaturas', 'pendentes/' || current_setting('t.token') || '/assinatura.png'),
                                                      ('assinaturas', 'pendentes/' || current_setting('t.token') || '/doc.png');
select tests.como('anon');
select tests.ok((public.sign_contract(current_setting('t.token'), 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true,
    'pendentes/' || current_setting('t.token') || '/assinatura.png', 'pendentes/' || current_setting('t.token') || '/doc.png', 'UA')) ->> 'ok' = 'true', 'assina');
select tests.admin();
select tests.ok((select reserva_snapshot ->> 'total' = '1100.00' or (reserva_snapshot ->> 'total')::numeric = 1100 from public.contracts where id = current_setting('t.contrato')::uuid),
  'snapshot guarda o total no momento da assinatura');
select tests.ok((select reserva_snapshot ->> 'inicio' = '14:00' and reserva_snapshot ->> 'fim' = '22:00' and reserva_snapshot ->> 'cliente' = 'Maria Silva'
                   from public.contracts where id = current_setting('t.contrato')::uuid), 'snapshot guarda horário e cliente');
-- reserva muda depois da assinatura
update public.bookings set total = 9999, detalhes = detalhes || '{"start":"10:00"}', cliente = 'Outro Nome' where id = 'bbbbbbbb-0000-0000-0000-000000000001';
select tests.como('anon');
select tests.ok(((public.get_contract_by_token(current_setting('t.token'))) -> 'reserva' ->> 'total')::numeric = 1100
                 and (public.get_contract_by_token(current_setting('t.token'))) -> 'reserva' ->> 'inicio' = '14:00'
                 and (public.get_contract_by_token(current_setting('t.token'))) -> 'reserva' ->> 'cliente' = 'Maria Silva',
  'depois de assinado, a leitura pública usa o snapshot (não a reserva alterada)');
select tests.admin();
select tests.erro($$update public.contracts set reserva_snapshot = '{}'::jsonb$$, 'snapshot não pode ser trocado', 'imutável');

-- ------------------------------------------------------------------ 12. LGPD
-- dados pessoais espalhados
insert into public.leads (id, nome, telefone, email, mensagem, client_id, ip_hash, user_agent)
select 'eeeeeeee-0000-0000-0000-000000000001', 'Maria Silva', '11999990000', 'maria@x.com', 'quero festa', client_id, 'abc', 'UA'
from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001';
insert into public.whatsapp_log (dedupe_key, template_chave, booking_id, canal, status, telefone_digits, mensagem, wa_link)
values ('lg1', 'sinal_pendente', 'bbbbbbbb-0000-0000-0000-000000000001', 'wa_me', 'enviado_manual', '5511999990000', 'Olá Maria', 'https://wa.me/5511999990000');
insert into public.whatsapp_log (dedupe_key, template_chave, canal, status, telefone_digits, mensagem)
values ('lg2', 'sinal_pendente', 'wa_me', 'enviado_manual', '5511999990000', 'Olá Maria (sem reserva)');
insert into public.whatsapp_optout (telefone_digits) values ('5511999990000');
select tests.ok((select count(*) from public.audit_log where depois::text like '%11999990000%') > 0, 'antes: auditoria contém o telefone');

select tests.como('gerente');
select tests.erro($$select public.anonimizar_cliente((select client_id from public.bookings limit 1))$$, 'gerente não anonimiza', 'Só a dona');
select tests.como('dona');
select set_config('t.res', public.anonimizar_cliente((select client_id from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001'))::text, true);
select tests.ok((current_setting('t.res')::jsonb -> 'arquivos') @> '[{"bucket":"assinaturas"}]'::jsonb
                 and jsonb_array_length(current_setting('t.res')::jsonb -> 'arquivos') = 2, 'devolve a lista de arquivos a remover do Storage');
select tests.ok(jsonb_array_length(current_setting('t.res')::jsonb -> 'mantido') >= 3, 'devolve o que permanece e por quê');
select tests.admin();
select tests.ok((select nome = 'Cliente anonimizado' and cpf is null and telefone is null and email is null from public.clients
                  where id = (select client_id from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001')), 'cliente anonimizado');
select tests.ok((select cliente = 'Cliente anonimizado' and telefone is null and total = 9999 and data is not null from public.bookings
                  where id = 'bbbbbbbb-0000-0000-0000-000000000001'), 'reserva anonimizada, valor e data preservados');
select tests.ok((select nome = 'Cliente anonimizado' and email is null and mensagem is null and ip_hash is null and user_agent is null
                  from public.leads where id = 'eeeeeeee-0000-0000-0000-000000000001'), 'lead anonimizado');
select tests.ok((select count(*) from public.whatsapp_log where telefone_digits is not null or mensagem is not null or wa_link is not null) = 0,
  'whatsapp_log anonimizado (por reserva e por telefone)');
select tests.ok((select nome_assinante is null and cpf_assinante is null and telefone_assinante is null and ip is null and user_agent is null
                         and assinatura_path is null and documento_path is null and pdf_path is null
                         and hash_documento is not null and status = 'assinado' and anonimizado_em is not null
                         and not (reserva_snapshot ? 'cliente') and (reserva_snapshot ->> 'total')::numeric = 1100
                    from public.contracts where id = current_setting('t.contrato')::uuid),
  'contrato: dados pessoais limpos; hash, status e valor preservados');
select tests.ok((select count(*) from public.whatsapp_optout where telefone_digits = '5511999990000') = 1, 'opt-out permanece (respeitar o pedido)');
select tests.ok((select count(*) from public.audit_log where depois::text like '%11999990000%' or antes::text like '%11999990000%'
                      or depois::text like '%Maria Silva%' or antes::text like '%52998224725%' or depois::text like '%maria@x.com%') = 0,
  'auditoria não guarda mais nome/telefone/e-mail do titular');
select tests.erro($$update public.contracts set hash_documento = 'x'$$, 'depois da anonimização o contrato continua imutável', 'imutável');
select tests.erro($$update public.audit_log set tabela = 'x'$$, 'audit_log volta a ser imutável fora da anonimização', 'imutável');

-- ------------------------------------------------------------------ 13. Storage
select tests.como('gerente');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('comprovantes', 'qualquer/coisa.pdf')$$, 'comprovante fora do prefixo é recusado', 'row-level security');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('comprovantes', 'payments/aaaaaaaa-0000-0000-0000-000000000001/../x.pdf')$$, 'path traversal recusado', 'row-level security');
do $$ begin insert into storage.objects (bucket_id, name) values ('comprovantes', 'despesas/aaaaaaaa-0000-0000-0000-000000000001/nota.pdf'); end $$;
select tests.ok(true, 'comprovante no prefixo despesas/<uuid>/ é aceito');
select tests.ok(tests.afetadas($$delete from storage.objects where bucket_id = 'comprovantes'$$) = 0, 'gerente não apaga comprovantes');
select tests.como('operacional');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('vistorias', 'qualquer/foto.jpg')$$, 'foto de vistoria fora do prefixo é recusada', 'row-level security');
do $$ begin insert into storage.objects (bucket_id, name) values ('vistorias', 'chamados/aaaaaaaa-0000-0000-0000-000000000001/foto.jpg'); end $$;
select tests.ok(true, 'foto em chamados/<uuid>/ é aceita');
select tests.como('dona');
select tests.ok(tests.afetadas($$delete from storage.objects where bucket_id = 'comprovantes'$$) = 1, 'dona apaga comprovante');
select tests.admin();
select tests.ok((select file_size_limit <= 5242880 from storage.buckets where id = 'comprovantes')
                 and (select 'image/heic' = any (allowed_mime_types) from storage.buckets where id = 'vistorias'), 'limites de tamanho/mime dos buckets');

rollback;
