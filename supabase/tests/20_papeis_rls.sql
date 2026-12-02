-- =====================================================================
-- Teste de permissões por papel (Fase 0): anon, sem perfil, inativo, operacional, gerente, dona.
-- Tudo roda numa transação e é desfeito no fim (ROLLBACK). Falha = exceção "FALHOU: ...".
-- =====================================================================
begin;
select tests.seed();

-- dados de apoio (como dono do banco)
insert into public.bookings (id, data, status, cliente, telefone, total, tipo_evento, detalhes)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'confirmada', 'Maria Silva', '11999990000', 1500, 'Aniversário',
        '{"start":"14:00","end":"20:00","guests":50}'),
       ('bbbbbbbb-0000-0000-0000-000000000002', current_date + 40, 'pre', 'Joao Souza', '11988880000', 1000, 'Churrasco', '{}');
insert into public.expenses (categoria, descricao, valor) values ('luz', 'Conta de luz', 200);
insert into public.leads (nome, telefone) values ('Lead Teste', '11977770000');

-- ------------------------------------------------------------------ ANON
select tests.como('anon');
select tests.erro('select * from public.bookings', 'anon não lê bookings');
select tests.erro('select * from public.profiles', 'anon não lê profiles');
select tests.erro('select * from public.clients', 'anon não lê clients');
select tests.erro('select * from public.leads', 'anon não lê leads');
select tests.erro('select * from public.contracts', 'anon não lê contracts');
select tests.erro('select * from public.payments', 'anon não lê payments');
select tests.erro('select * from public.audit_log', 'anon não lê audit_log');
select tests.erro('select * from public.v_pagamentos', 'anon não lê v_pagamentos');
select tests.erro('select * from public.v_faturamento_mensal', 'anon não lê faturamento');
select tests.erro($$insert into public.bookings (data, cliente) values (current_date + 99, 'X')$$, 'anon não grava bookings');
select tests.erro('select public.dashboard_resumo()', 'anon não chama dashboard_resumo');
select tests.erro('select public.gerar_cobrancas(null)', 'anon não chama gerar_cobrancas');
select tests.erro('select public.agenda_equipe()', 'anon não chama agenda_equipe');
select tests.ok((select count(*) from public.booked_dates()) = 1,
  'anon vê só a data CONFIRMADA em booked_dates() (pré-reserva fica de fora)');

-- ------------------------------------------------------------------ SEM PERFIL / INATIVO
select tests.como('semperfil');
select tests.ok(tests.linhas('select * from public.bookings') = 0, 'logado sem perfil não vê bookings');
select tests.ok(tests.linhas('select * from public.profiles') = 0, 'logado sem perfil não vê profiles');
select tests.ok(public.current_papel() is null, 'logado sem perfil: current_papel() é nulo');
select tests.erro($$insert into public.bookings (data, cliente) values (current_date + 99, 'X')$$, 'logado sem perfil não grava');

select tests.como('inativo');
select tests.ok(tests.linhas('select * from public.bookings') = 0, 'usuário inativo (era gerente) não vê bookings');
select tests.ok(public.has_role('gerente') = false, 'has_role falso para inativo');

-- ------------------------------------------------------------------ OPERACIONAL
select tests.como('operacional');
select tests.ok(public.current_papel() = 'operacional', 'current_papel() = operacional');
select tests.ok(public.has_role('operacional') and not public.has_role('dona', 'gerente'), 'has_role distingue os papéis');
select tests.ok(tests.linhas('select * from public.bookings') = 0, 'operacional NÃO lê bookings (valores/telefone)');
select tests.ok(tests.linhas('select * from public.clients') = 0, 'operacional NÃO lê clients (CPF)');
select tests.ok(tests.linhas('select * from public.leads') = 0, 'operacional NÃO lê leads');
select tests.ok(tests.linhas('select * from public.contracts') = 0, 'operacional NÃO lê contracts (CPF)');
select tests.ok(tests.linhas('select * from public.payments') = 0, 'operacional NÃO lê payments');
select tests.ok(tests.linhas('select * from public.expenses') = 0, 'operacional NÃO lê expenses');
select tests.ok(tests.linhas('select * from public.v_pagamentos') = 0, 'operacional NÃO lê v_pagamentos');
select tests.ok(tests.linhas('select * from public.v_fluxo_caixa') = 0, 'operacional NÃO lê fluxo de caixa');
select tests.ok(tests.linhas('select * from public.v_faturamento_mensal') = 0, 'operacional NÃO lê faturamento');
select tests.ok(tests.linhas('select * from public.configuracoes') = 0, 'operacional NÃO lê configurações');
select tests.ok(tests.linhas('select * from public.audit_log') = 0, 'operacional NÃO lê auditoria');
select tests.ok(tests.linhas('select * from public.profiles') = 1, 'operacional lê só o próprio perfil');
select tests.ok(tests.afetadas($$update public.profiles set papel = 'dona' where id = tests.uid('operacional')$$) = 0,
  'operacional não consegue se promover a dona');
select tests.erro($$insert into public.bookings (data, cliente) values (current_date + 99, 'X')$$, 'operacional não cria reserva');
select tests.ok(tests.afetadas($$update public.bookings set total = 1$$) = 0, 'operacional não altera reservas');
select tests.erro('select public.dashboard_resumo()', 'operacional não chama dashboard_resumo', 'Sem permissão');
select tests.erro('select public.criar_contrato(null)', 'operacional não cria contrato', 'Sem permissão');
select tests.erro('select public.gerar_cobrancas(null)', 'operacional não gera cobranças', 'Sem permissão');
select tests.erro('select public.sophia_conceder_papel(''a@b.c'',''x'',''dona'')', 'operacional não concede papel');
select tests.ok((select count(*) from public.agenda_equipe()) = 2, 'operacional vê a agenda resumida (2 reservas)');
select tests.ok((select cliente from public.agenda_equipe() where convidados = 50) = 'Maria', 'agenda_equipe mostra só o primeiro nome');
select tests.ok((select count(*) from pg_proc where proname = 'agenda_equipe'
                  and pg_get_function_result(oid) ~* '(telefone|total|cpf|valor|pagamento)') = 0,
  'agenda_equipe não devolve telefone, valor, CPF nem pagamento');

-- ------------------------------------------------------------------ GERENTE
select tests.como('gerente');
select tests.ok(tests.linhas('select * from public.bookings') = 2, 'gerente lê bookings');
select tests.ok(tests.linhas('select * from public.expenses') = 1, 'gerente lê despesas');
select tests.ok(tests.linhas('select * from public.configuracoes') > 0, 'gerente LÊ configurações');
select tests.ok(tests.afetadas($$update public.configuracoes set valor = '99' where chave = 'taxa_limpeza'$$) = 0,
  'gerente NÃO altera configurações');
select tests.ok(tests.linhas('select * from public.profiles') = 1, 'gerente vê só o próprio perfil (não gerencia usuários)');
select tests.erro($$insert into public.profiles (id, email, papel) values (gen_random_uuid(), 'x@y.z', 'dona')$$, 'gerente não cria perfis');
select tests.ok(tests.afetadas($$update public.profiles set papel = 'dona' where id = tests.uid('gerente')$$) = 0,
  'gerente não se promove a dona');
select tests.ok(tests.linhas('select * from public.audit_log') = 0, 'gerente NÃO lê auditoria');
select tests.erro('select public.anonimizar_cliente(gen_random_uuid())', 'gerente não anonimiza cliente (só dona)', 'Só a dona');
select tests.erro($$select public.publicar_versao_contrato('x', '[{"g":"a","items":["b"]}]')$$, 'gerente não publica versão do contrato', 'Só a dona');
select tests.ok(public.dashboard_resumo() ? 'proximas_festas', 'gerente usa dashboard_resumo()');
select tests.erro('select public.sophia_conceder_papel(''a@b.c'',''x'',''dona'')', 'gerente não concede papel');
insert into public.bookings (data, cliente, total) values (current_date + 50, 'Nova Cliente', 500);
select tests.ok(true, 'gerente cria reserva');

-- ------------------------------------------------------------------ DONA
select tests.como('dona');
select tests.ok(tests.linhas('select * from public.profiles') = 4, 'dona vê todos os perfis');
select tests.ok(tests.afetadas($$update public.configuracoes set valor = '170' where chave = 'taxa_limpeza'$$) = 1, 'dona altera configurações');
select tests.ok(tests.linhas('select * from public.audit_log') > 0, 'dona lê auditoria');
select tests.ok((select count(*) from public.audit_log where tabela = 'bookings' and usuario_id = tests.uid('gerente') and acao = 'INSERT') = 1,
  'auditoria registrou QUEM criou a reserva (gerente)');
select tests.ok((select count(*) from public.audit_log where tabela = 'configuracoes' and usuario_id = tests.uid('dona')
                   and campos_alterados @> array['valor']) = 1, 'auditoria registrou o campo alterado');
select tests.erro($$update public.audit_log set tabela = 'x'$$, 'auditoria é imutável (update)', '42501');
select tests.erro($$delete from public.audit_log$$, 'auditoria é imutável (delete)', '42501');
select tests.erro($$update public.profiles set papel = 'gerente' where id = tests.uid('dona')$$,
  'não dá para rebaixar a última dona', 'última dona');
select tests.erro($$delete from public.profiles where id = tests.uid('dona')$$, 'não dá para apagar a última dona', 'última dona');
select tests.ok(tests.afetadas($$update public.profiles set papel = 'gerente' where id = tests.uid('operacional')$$) = 1, 'dona muda papel de outro usuário');
select tests.erro($$update public.profiles set papel = 'admin' where id = tests.uid('gerente')$$, 'papel inválido é recusado');

-- sophia_conceder_papel só roda como dono do banco (SQL Editor)
select tests.admin();
select public.sophia_conceder_papel('gerente@teste.local', 'Gerente Novo', 'operacional');
select tests.ok((select papel from public.profiles where id = tests.uid('gerente')) = 'operacional', 'sophia_conceder_papel() altera o papel (SQL Editor)');

-- vínculo automático reserva -> cliente
select tests.ok((select count(*) from public.bookings where client_id is null) = 0, 'toda reserva nasce ligada a um cliente');
select tests.ok((select count(*) from public.clients) >= 3, 'clients criados a partir das reservas');

rollback;
