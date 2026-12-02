-- =====================================================================
-- Financeiro, vistoria/manutenção e dashboard (Fases 3, 4 e 5): regras e permissões por papel
-- =====================================================================
begin;
select tests.seed();
insert into public.bookings (id, data, status, cliente, telefone, total, tipo_evento)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'confirmada', 'Maria Silva', '11999990000', 1000, 'Aniversário'),
       ('bbbbbbbb-0000-0000-0000-000000000002', current_date + 60, 'pre', 'Joao Souza', '11988880000', 1000.01, 'Churrasco');

-- ------------------------------------------------------------------ COBRANÇAS
select tests.como('operacional');
select tests.erro($$select public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001')$$, 'operacional não gera cobranças', 'Sem permissão');
select tests.erro($$select public.baixar_pagamento(gen_random_uuid())$$, 'operacional não baixa pagamento', 'Sem permissão');

select tests.como('gerente');
select tests.ok(public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001') = 2, 'gera sinal + saldo');
select tests.ok((select valor from public.payments where tipo = 'sinal' and booking_id = 'bbbbbbbb-0000-0000-0000-000000000001') = 200.00, 'sinal = 20% do total');
select tests.ok((select vencimento from public.payments where tipo = 'saldo' and booking_id = 'bbbbbbbb-0000-0000-0000-000000000001') = current_date + 25
                 or (select vencimento from public.payments where tipo = 'saldo' and booking_id = 'bbbbbbbb-0000-0000-0000-000000000001') = public.sophia_hoje() + 25,
  'saldo vence 5 dias antes do evento');
select tests.ok((select valor from public.payments where tipo = 'saldo' and booking_id = 'bbbbbbbb-0000-0000-0000-000000000001') = 800.00, 'saldo = total - sinal');
select tests.erro($$select public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001')$$, 'não duplica cobranças sem pedir', 'já tem cobranças');
select tests.ok(public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001', 3, true) = 4, 'refaz como carnê de 3 parcelas (substituir)');
select tests.ok((select sum(valor) from public.payments where booking_id = 'bbbbbbbb-0000-0000-0000-000000000001' and status = 'aberto') = 1000.00,
  'sinal + parcelas somam o total');
select tests.ok(public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000002', 3) = 4, 'carnê de 3 parcelas gera sinal + 3');
select tests.ok((select sum(valor) from public.payments where booking_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 1000.01,
  'centavos não se perdem (última parcela absorve a diferença)');
select tests.ok((select count(*) from public.payments where status = 'cancelado') = 2, 'cobranças antigas foram canceladas, não apagadas');

-- baixa e status
select public.baixar_pagamento((select id from public.payments where booking_id = 'bbbbbbbb-0000-0000-0000-000000000001' and tipo = 'sinal' and status = 'aberto'),
  null, 'pix', null, 'payments/x/comprovante.pdf');
select tests.ok((select situacao from public.v_pagamentos where tipo = 'sinal' and booking_id = 'bbbbbbbb-0000-0000-0000-000000000001' and status <> 'cancelado') = 'pago', 'baixa marca como pago');
select tests.erro($$select public.baixar_pagamento((select id from public.payments where status = 'pago' limit 1))$$, 'não baixa duas vezes', 'já baixada');
select tests.erro($$select public.estornar_pagamento((select id from public.payments where status = 'pago' limit 1))$$, 'gerente não estorna (só dona)', 'Só a dona');
select tests.erro($$select public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001', 1, true)$$, 'não refaz cobranças com parcela paga', 'pagas');

select tests.admin();
insert into public.payments (booking_id, tipo, valor, vencimento) values ('bbbbbbbb-0000-0000-0000-000000000002', 'saldo', 300, current_date - 10);
select tests.como('gerente');
select tests.ok((select count(*) from public.v_pagamentos where situacao = 'atrasado') = 1, 'cobrança vencida e aberta aparece como atrasada');
select tests.ok((select count(*) from public.v_pagamentos where situacao = 'a_vencer') >= 3, 'demais aparecem como a vencer');
select tests.ok((select count(*) from public.v_alertas_cancelamento where booking_id = 'bbbbbbbb-0000-0000-0000-000000000002') = 1,
  'atraso gera ALERTA de cancelamento (nada é cancelado sozinho)');
select tests.ok((select status from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000002') = 'pre', 'reserva segue intacta aguardando a decisão humana');

-- taxas extras e despesas
select public.adicionar_taxa_extra('bbbbbbbb-0000-0000-0000-000000000001', 'taxa_limpeza');
select tests.ok((select valor from public.payments where tipo = 'taxa_limpeza') = 150, 'taxa de limpeza usa o valor das configurações (R$ 150)');
select tests.erro($$select public.adicionar_taxa_extra('bbbbbbbb-0000-0000-0000-000000000001', 'hora_excedente')$$, 'hora excedente exige valor', 'valor');
insert into public.expenses (categoria, descricao, valor) values ('limpeza', 'Faxina', 120);
select tests.erro($$insert into public.expenses (categoria, descricao, valor) values ('pizza', 'x', 10)$$, 'categoria de despesa inválida', 'check');
select tests.ok((select saldo from public.v_fluxo_caixa where mes = date_trunc('month', current_date)::date) = 200.00 - 120.00,
  'fluxo de caixa: entradas (sinal pago 200) - saídas (120)');
select tests.ok((select a_receber from public.v_resumo_financeiro) > 0 and (select atrasado from public.v_resumo_financeiro) = 300, 'resumo financeiro: a receber e atrasado');

-- só a dona estorna
select tests.como('dona');
select public.estornar_pagamento((select id from public.payments where status = 'pago' limit 1));
select tests.ok((select count(*) from public.payments where status = 'pago') = 0, 'dona estorna pagamento');

-- ------------------------------------------------------------------ VISTORIA
select tests.como('operacional');
select set_config('t.entrada', public.iniciar_vistoria('bbbbbbbb-0000-0000-0000-000000000001', 'entrada')::text, true);
select tests.ok((select count(*) from public.inspection_items where inspection_id = current_setting('t.entrada')::uuid) = 24,
  'vistoria nasce com os 24 itens do checklist (14+3+4+3)');
select tests.ok(public.iniciar_vistoria('bbbbbbbb-0000-0000-0000-000000000001', 'entrada') = current_setting('t.entrada')::uuid, 'iniciar de novo devolve a mesma vistoria');
select tests.erro($$update public.inspection_items set situacao = 'problema' where item = 'Geladeira'$$, 'problema sem foto e descrição é recusado', 'inspection_item_problema_exige');
select tests.ok(tests.afetadas($$update public.inspection_items set situacao = 'ok'$$) = 24, 'operacional marca itens como ok');
select tests.erro($$select public.concluir_vistoria(null)$$ , 'concluir vistoria inexistente falha');
select public.concluir_vistoria(current_setting('t.entrada')::uuid);
select tests.ok(tests.afetadas($$update public.inspection_items set situacao = 'problema', descricao = 'x', fotos = array['a.jpg']$$) = 0,
  'vistoria concluída não aceita mais edição do operacional');
select tests.ok(tests.linhas('select * from public.v_vistoria_comparacao') = 0, 'comparação lista só itens da saída');

select set_config('t.saida', public.iniciar_vistoria('bbbbbbbb-0000-0000-0000-000000000001', 'saida')::text, true);
select tests.erro(format($$select public.concluir_vistoria(%L)$$, current_setting('t.saida')), 'não conclui com itens pendentes', 'pendentes');
select tests.ok(tests.afetadas($$update public.inspection_items set situacao = 'ok' where inspection_id = current_setting('t.saida')::uuid$$) = 24, 'saída: tudo ok…');
select tests.ok(tests.afetadas($$update public.inspection_items set situacao = 'problema', descricao = 'Porta quebrada', fotos = array['inspections/x/a.jpg']
                                  where inspection_id = current_setting('t.saida')::uuid and item = 'Geladeira'$$) = 1, '…menos a geladeira (com foto e descrição)');
select public.concluir_vistoria(current_setting('t.saida')::uuid);
select tests.ok((select novo_problema from public.v_vistoria_comparacao where item = 'Geladeira'), 'comparação entrada x saída aponta o novo problema');

-- operacional não vê dinheiro de dano nem de manutenção
select tests.ok(tests.linhas('select * from public.damages') = 0, 'operacional não lê damages (valores)');
select tests.ok(tests.linhas('select * from public.maintenance_costs') = 0, 'operacional não lê custos de manutenção');
select tests.ok(tests.linhas('select * from public.house_item_valores') = 0, 'operacional não lê valor de reposição');
select tests.erro($$select public.gerar_danos_da_vistoria('bbbbbbbb-0000-0000-0000-000000000001')$$, 'operacional não gera danos', 'Sem permissão');

-- manutenção
insert into public.maintenance_tickets (titulo, descricao, prioridade, fotos) values ('Torneira pingando', 'Banheiro de baixo', 'alta', array['chamados/x/a.jpg']);
select tests.ok(tests.linhas('select * from public.maintenance_tickets') = 1, 'operacional abre e lê chamados');
select tests.ok(tests.afetadas($$update public.maintenance_tickets set status = 'em_andamento'$$) = 1, 'operacional move chamado para em andamento');
select tests.erro($$update public.maintenance_tickets set status = 'concluido'$$, 'operacional não encerra chamado (isso é da gestão)', '42501');
select tests.erro($$select public.concluir_chamado((select id from public.maintenance_tickets limit 1), 50)$$, 'operacional não informa custo', 'Sem permissão');
select tests.ok(tests.afetadas($$delete from public.maintenance_tickets$$) = 0, 'operacional não apaga chamado');

-- gestão: dano -> cobrança, sem digitar duas vezes
select tests.como('gerente');
select tests.ok(public.gerar_danos_da_vistoria('bbbbbbbb-0000-0000-0000-000000000001') = 1, 'gestão gera 1 dano da vistoria de saída');
select tests.ok(public.gerar_danos_da_vistoria('bbbbbbbb-0000-0000-0000-000000000001') = 0, 'repetir não duplica dano');
select set_config('t.pay', public.cobrar_dano((select id from public.damages limit 1), 350)::text, true);
select tests.ok((select tipo from public.payments where id = current_setting('t.pay')::uuid) = 'dano'
                 and (select valor from public.payments where id = current_setting('t.pay')::uuid) = 350, 'dano virou cobrança de R$ 350 no financeiro');
select tests.ok((select status from public.damages limit 1) = 'cobrado', 'dano marcado como cobrado');
select tests.erro($$select public.cobrar_dano((select id from public.damages limit 1), 10)$$, 'dano não é cobrado duas vezes', 'já foi');
select public.concluir_chamado((select id from public.maintenance_tickets limit 1), 80, true);
select tests.ok((select valor from public.expenses where categoria = 'manutencao') = 80, 'custo virou despesa de manutenção');
select tests.ok((select count(*) from public.maintenance_costs) = 1, 'custo guardado fora do alcance do operacional');

-- ------------------------------------------------------------------ DASHBOARD
select tests.ok(public.dashboard_resumo() ? 'financeiro' and public.dashboard_resumo() ? 'leads_parados', 'dashboard_resumo() devolve os blocos');
select tests.ok((select count(*) from public.v_faturamento_mensal) >= 1, 'faturamento mensal tem linhas');
select tests.ok((select taxa_ocupacao from public.v_ocupacao_mensal order by mes limit 1) > 0, 'ocupação mensal calculada');
select tests.ok((select ticket_medio from public.v_ticket_medio limit 1) = 1000.00, 'ticket médio da reserva confirmada');
select tests.ok((select valor_atrasado from public.v_inadimplencia) = 300 and (select taxa_inadimplencia from public.v_inadimplencia) > 0, 'inadimplência calculada');
select tests.ok((select count(*) from public.v_origem_leads) >= 0 and (select count(*) from public.v_funil_leads) = 6, 'origem de leads e funil (6 etapas)');

select tests.como('operacional');
select tests.ok(tests.linhas('select * from public.v_faturamento_mensal') = 0 and tests.linhas('select * from public.v_inadimplencia') = 1
                 and (select valor_atrasado from public.v_inadimplencia) = 0, 'operacional não vê nenhum número financeiro nas views');
select tests.ok(tests.linhas('select * from public.v_festas_proximas') = 0, 'operacional não vê festas/valores no dashboard');

-- ------------------------------------------------------------------ STORAGE
select tests.como('operacional');
do $$ begin insert into storage.objects (bucket_id, name) values ('vistorias', 'inspections/aaaaaaaa-0000-0000-0000-000000000001/foto1.jpg'); end $$;
select tests.ok(tests.linhas('select * from storage.objects where bucket_id = ''vistorias''') = 1, 'operacional envia e vê fotos de vistoria');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('comprovantes', 'payments/aaaaaaaa-0000-0000-0000-000000000001/x.pdf')$$, 'operacional não envia comprovantes', 'row-level security');
select tests.ok(tests.afetadas($$delete from storage.objects where bucket_id = 'vistorias'$$) = 0, 'operacional não apaga fotos');
select tests.como('anon');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('vistorias', 'inspections/aaaaaaaa-0000-0000-0000-000000000001/foto2.jpg')$$, 'anon não envia fotos de vistoria', 'row-level security');
select tests.ok(tests.linhas('select * from storage.objects') = 0, 'anon não lê nada do Storage');
select tests.como('gerente');
select tests.ok(tests.linhas('select * from storage.objects where bucket_id = ''vistorias''') = 1, 'gerente lê fotos de vistoria');
do $$ begin insert into storage.objects (bucket_id, name) values ('comprovantes', 'payments/aaaaaaaa-0000-0000-0000-000000000001/x.pdf'); end $$;
select tests.ok(true, 'gerente envia comprovante');
select tests.admin();
select tests.ok((select count(*) from storage.buckets where public) = 0 and (select count(*) from storage.buckets) = 4, 'os 4 buckets existem e todos são privados');

rollback;
