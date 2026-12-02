-- =====================================================================
-- Tabelas e funções de WhatsApp / alertas de cancelamento (Fase 6): permissões por papel
-- =====================================================================
begin;
select tests.seed();
insert into public.bookings (id, data, status, cliente, telefone, total)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'confirmada', 'Maria Silva', '11999990000', 1000);
insert into public.whatsapp_log (id, dedupe_key, template_chave, booking_id, canal, status, telefone_digits, mensagem)
values ('cccccccc-0000-0000-0000-000000000001', 'k1', 'sinal_pendente', 'bbbbbbbb-0000-0000-0000-000000000001', 'wa_me', 'aguardando_envio_manual', '5511999990000', 'oi'),
       ('cccccccc-0000-0000-0000-000000000002', 'k2', 'sinal_pendente', 'bbbbbbbb-0000-0000-0000-000000000001', 'wa_me', 'aguardando_envio_manual', '5511999990000', 'oi2');
insert into public.whatsapp_optout (telefone_digits) values ('5511988887777');
insert into public.alertas_cancelamento (id, booking_id, dias_atraso, valor_em_atraso)
values ('dddddddd-0000-0000-0000-000000000001', 'bbbbbbbb-0000-0000-0000-000000000001', 5, 800),
       ('dddddddd-0000-0000-0000-000000000002', 'bbbbbbbb-0000-0000-0000-000000000001', 5, 800) on conflict do nothing;

-- anon
select tests.como('anon');
select tests.erro('select * from public.whatsapp_log', 'anon não lê whatsapp_log', '42501');
select tests.erro('select * from public.whatsapp_optout', 'anon não lê opt-out', '42501');
select tests.erro('select * from public.whatsapp_templates', 'anon não lê modelos', '42501');
select tests.erro('select * from public.alertas_cancelamento', 'anon não lê alertas', '42501');
select tests.erro($$select public.whatsapp_reservar_envio('x','sinal_pendente','wa_me',null,null,null,'5511')$$, 'anon não reserva envio', '42501');

-- operacional: nada
select tests.como('operacional');
select tests.ok(tests.linhas('select * from public.whatsapp_log') = 0, 'operacional NÃO lê whatsapp_log (telefones)');
select tests.ok(tests.linhas('select * from public.whatsapp_optout') = 0, 'operacional NÃO lê opt-out');
select tests.ok(tests.linhas('select * from public.whatsapp_templates') = 0, 'operacional NÃO lê modelos');
select tests.ok(tests.linhas('select * from public.alertas_cancelamento') = 0, 'operacional NÃO lê alertas');
select tests.erro($$insert into public.whatsapp_optout (telefone_digits) values ('5511977776666')$$, 'operacional não grava opt-out', '42501');
select tests.ok(tests.afetadas($$update public.whatsapp_templates set corpo = 'x'$$) = 0, 'operacional não edita modelos');
select tests.erro($$select public.whatsapp_marcar_enviado('cccccccc-0000-0000-0000-000000000001')$$, 'operacional não marca envio', 'Sem permissão');
select tests.erro($$select public.whatsapp_descartar('cccccccc-0000-0000-0000-000000000001')$$, 'operacional não descarta', 'Sem permissão');
select tests.erro($$select public.whatsapp_registrar_optout('11977776666')$$, 'operacional não registra opt-out', 'Sem permissão');
select tests.erro($$select public.alerta_cancelamento_decidir('dddddddd-0000-0000-0000-000000000001','manter')$$, 'operacional não decide alerta', 'Sem permissão');

-- gerente: só lê (tabelas); age por funções
select tests.como('gerente');
select tests.ok(tests.linhas('select * from public.whatsapp_log') = 2, 'gerente lê whatsapp_log');
select tests.ok(tests.linhas('select * from public.whatsapp_optout') = 1, 'gerente lê opt-out');
select tests.ok(tests.linhas('select * from public.alertas_cancelamento') >= 1, 'gerente lê alertas');
select tests.erro($$insert into public.whatsapp_log (dedupe_key, template_chave, canal) values ('z','sinal_pendente','wa_me')$$, 'gerente não escreve direto no log', '42501');
select tests.erro($$update public.whatsapp_log set status = 'enviado'$$, 'gerente não altera o log direto', '42501');
select tests.erro($$delete from public.whatsapp_log$$, 'gerente não apaga log', '42501');
select tests.erro($$insert into public.whatsapp_optout (telefone_digits) values ('5511977776666')$$, 'gerente não grava opt-out direto', '42501');
select tests.erro($$delete from public.whatsapp_optout$$, 'gerente não apaga opt-out', '42501');
select tests.erro($$update public.alertas_cancelamento set status = 'resolvido'$$, 'gerente não altera alerta direto', '42501');
select tests.erro($$select public.whatsapp_remover_optout('11988887777')$$, 'gerente NÃO remove opt-out (só dona)', 'Só a dona');
select tests.ok(tests.afetadas($$update public.whatsapp_templates set corpo = 'Texto novo {{nome}}' where chave = 'sinal_pendente'$$) = 1, 'gerente edita modelo');
select tests.erro($$delete from public.whatsapp_templates$$, 'ninguém apaga modelo (só desativa)', '42501');
select tests.erro($$select public.whatsapp_reservar_envio('x','sinal_pendente','wa_me',null,null,null,'5511')$$, 'gerente não chama reservar_envio', '42501');
select public.whatsapp_marcar_enviado('cccccccc-0000-0000-0000-000000000001');
select tests.erro($$select public.whatsapp_marcar_enviado('cccccccc-0000-0000-0000-000000000001')$$, 'não marca duas vezes', 'já tratado');
select public.whatsapp_descartar('cccccccc-0000-0000-0000-000000000002');
select public.whatsapp_registrar_optout('(11) 97777-6666', 'pediu por telefone');
select tests.ok(tests.linhas($$select * from public.whatsapp_optout where telefone_digits = '5511977776666'$$) = 1, 'gerente registra opt-out (DDI 55 acrescentado)');
select tests.erro($$select public.alerta_cancelamento_decidir('dddddddd-0000-0000-0000-000000000001','apagar')$$, 'decisão inválida', 'inválida');
select public.alerta_cancelamento_decidir('dddddddd-0000-0000-0000-000000000001', 'cancelar', 'sem retorno');
select tests.ok((select status from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001') = 'confirmada', 'decidir "cancelar" NÃO cancela a reserva sozinho');
select tests.ok((select status from public.alertas_cancelamento where id = 'dddddddd-0000-0000-0000-000000000001') = 'resolvido', 'alerta marcado como resolvido');

-- dona
select tests.como('dona');
select public.whatsapp_remover_optout('11988887777');
select tests.ok(tests.linhas($$select * from public.whatsapp_optout where telefone_digits = '5511988887777'$$) = 0, 'dona remove opt-out');
select tests.ok((select count(*) from public.audit_log where tabela = 'alertas_cancelamento' and usuario_id = tests.uid('gerente')) = 1, 'decisão do alerta ficou na auditoria');

-- service_role (Edge Functions): reserva atômica e sem duplicar
select tests.como('service');
select tests.ok(public.whatsapp_reservar_envio('nova-1', 'saldo_a_vencer', 'wa_me', 'bbbbbbbb-0000-0000-0000-000000000001', null, null, '5511999990000') is not null, 'service_role reserva envio');
select tests.ok(public.whatsapp_reservar_envio('nova-1', 'saldo_a_vencer', 'wa_me', 'bbbbbbbb-0000-0000-0000-000000000001', null, null, '5511999990000') is null, 'mesmo lembrete não é reservado duas vezes');
select tests.ok(tests.afetadas($$update public.whatsapp_log set status = 'falhou' where dedupe_key = 'nova-1'$$) = 1, 'service_role atualiza o log');
select tests.ok(public.whatsapp_reservar_envio('nova-1', 'saldo_a_vencer', 'wa_me', null, null, null, '5511999990000') is not null, 'falha pode ser tentada de novo');

rollback;
