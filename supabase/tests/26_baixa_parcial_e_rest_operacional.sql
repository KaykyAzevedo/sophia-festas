-- =====================================================================
-- Baixa parcial atômica (0011) e operacional sem acesso direto (REST = SELECT/INSERT/UPDATE/DELETE nas tabelas)
-- =====================================================================
begin;
select tests.seed();
insert into public.bookings (id, data, status, cliente, telefone, total)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'confirmada', 'Maria Silva', '11999990000', 1000);
select tests.como('gerente');
select public.gerar_cobrancas('bbbbbbbb-0000-0000-0000-000000000001');
select set_config('t.saldo', (select id::text from public.payments where tipo = 'saldo'), true);

select tests.erro($$select public.baixar_pagamento_parcial(current_setting('t.saldo')::uuid, 0)$$, 'valor zero é recusado', 'valor pago');
select tests.erro($$select public.baixar_pagamento_parcial(current_setting('t.saldo')::uuid, 900)$$, 'valor acima do devido é recusado', 'maior que o devido');
select tests.erro($$select public.baixar_pagamento_parcial(current_setting('t.saldo')::uuid, 300, null, 'pix', null, true, current_date - 2)$$, 'vencimento do restante no passado é recusado', 'passado');
-- a recusa não deixou nada pela metade
select tests.ok((select status from public.payments where id = current_setting('t.saldo')::uuid) = 'aberto'
                 and (select count(*) from public.payments where tipo = 'saldo') = 1, 'recusas não alteram nada');

select set_config('t.res', public.baixar_pagamento_parcial(current_setting('t.saldo')::uuid, 300, current_date, 'pix', 'payments/aaaaaaaa-0000-0000-0000-000000000001/c.pdf', true, current_date + 15)::text, true);
select tests.ok((current_setting('t.res')::jsonb ->> 'restante')::numeric = 500, 'restante = 800 - 300');
select tests.ok((select status = 'pago' and valor = 300 and valor_pago = 300 and forma_pagamento = 'pix' and comprovante_path is not null
                   from public.payments where id = current_setting('t.saldo')::uuid), 'original baixada com o valor pago e o comprovante');
select tests.ok((select valor = 500 and status = 'aberto' and vencimento = current_date + 15 and tipo = 'saldo'
                   from public.payments where id = (current_setting('t.res')::jsonb ->> 'restante_id')::uuid), 'nasceu a cobrança do restante (aberta, vencimento pedido)');
select tests.ok((select sum(valor) from public.payments where booking_id = 'bbbbbbbb-0000-0000-0000-000000000001' and status <> 'cancelado') = 1000,
  'soma das cobranças continua igual ao total da reserva');
select tests.erro($$select public.baixar_pagamento_parcial(current_setting('t.saldo')::uuid, 100)$$, 'não baixa duas vezes', 'já baixada');

-- quitando o restante (valor = devido) não cria nada novo
select tests.ok((public.baixar_pagamento_parcial((current_setting('t.res')::jsonb ->> 'restante_id')::uuid, 500) ->> 'restante')::numeric = 0, 'valor integral: restante 0');
select tests.ok((select count(*) from public.payments where tipo = 'saldo') = 2, 'valor integral não cria cobrança nova');

-- sem gerar restante: registra a diferença
select set_config('t.sinal', (select id::text from public.payments where tipo = 'sinal'), true);
select public.baixar_pagamento_parcial(current_setting('t.sinal')::uuid, 150, null, 'dinheiro', null, false);
select tests.ok((select status = 'pago' and valor = 200 and valor_pago = 150 and obs like '%faltaram 50%' from public.payments where id = current_setting('t.sinal')::uuid),
  'sem gerar restante: baixa parcial e diferença registrada em obs');
select tests.ok((select count(*) from public.payments where tipo = 'sinal') = 1, '…e nenhuma cobrança nova');

-- permissões
select tests.como('operacional');
select tests.erro($$select public.baixar_pagamento_parcial(gen_random_uuid(), 10)$$, 'operacional não baixa parcial', 'Sem permissão');
select tests.como('anon');
select tests.erro($$select public.baixar_pagamento_parcial(gen_random_uuid(), 10)$$, 'anon não baixa parcial', '42501');

-- ------------------------------------------------------------------ operacional x REST direto
select tests.como('operacional');
select tests.ok(tests.linhas('select * from public.clients') = 0, 'operacional: SELECT clients = 0 linhas');
select tests.ok(tests.linhas('select id, cpf from public.clients') = 0, 'operacional: SELECT cpf = 0 linhas');
select tests.ok(tests.linhas('select * from public.payments') = 0, 'operacional: SELECT payments = 0 linhas');
select tests.ok(tests.linhas('select * from public.contracts') = 0, 'operacional: SELECT contracts = 0 linhas');
select tests.ok(tests.linhas('select * from public.bookings') = 0, 'operacional: SELECT bookings = 0 linhas');
select tests.erro($$insert into public.clients (nome) values ('x')$$, 'operacional: INSERT clients negado', '42501');
select tests.erro($$insert into public.payments (booking_id, tipo, valor, vencimento) values ('bbbbbbbb-0000-0000-0000-000000000001','outros',1,current_date)$$, 'operacional: INSERT payments negado', '42501');
select tests.erro($$insert into public.contracts (booking_id, version_id, versao_numero, texto_snapshot, checklist_snapshot) select 'bbbbbbbb-0000-0000-0000-000000000001', id, 2, 'x', '[]' from public.contract_versions limit 1$$, 'operacional: INSERT contracts negado', '42501');
select tests.ok(tests.afetadas($$update public.clients set nome = 'x'$$) = 0, 'operacional: UPDATE clients = 0 linhas');
select tests.ok(tests.afetadas($$update public.payments set valor = 1$$) = 0, 'operacional: UPDATE payments = 0 linhas');
select tests.erro($$update public.contracts set status = 'cancelado'$$, 'operacional: UPDATE contracts negado (sem privilégio)', '42501');
select tests.ok(tests.afetadas($$delete from public.clients$$) = 0, 'operacional: DELETE clients = 0 linhas');
select tests.ok(tests.afetadas($$delete from public.payments$$) = 0, 'operacional: DELETE payments = 0 linhas');
select tests.erro($$delete from public.contracts$$, 'operacional: DELETE contracts negado', '42501');
select tests.admin();
select tests.ok((select count(*) from public.clients) > 0 and (select count(*) from public.payments) > 0, 'sanidade: as tabelas têm dados (o 0 acima é o RLS, não tabela vazia)');

rollback;
