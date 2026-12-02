-- =====================================================================
-- Leads (anti-spam), funil, contratos e assinatura (Fases 1 e 2)
-- =====================================================================
begin;
select tests.seed();
insert into public.bookings (id, data, status, cliente, telefone, total, detalhes)
values ('bbbbbbbb-0000-0000-0000-000000000001', current_date + 30, 'pre', 'Maria Silva', '11999990000', 1500, '{"start":"14:00"}');

-- ------------------------------------------------------------------ LEADS
select tests.como('anon');
select tests.ok((public.criar_lead('Ana Paula', '(11) 98888-1111', 'ana@exemplo.com', current_date + 60, 'Aniversário', 40, 'Quero orçamento')) ->> 'ok' = 'true',
  'anon cria lead pela função criar_lead()');
select tests.erro($$select public.criar_lead('A', '11988881111')$$, 'nome curto é recusado', 'nome');
select tests.erro($$select public.criar_lead('Bruno Lima', '123')$$, 'telefone inválido é recusado', 'telefone');
select tests.erro($$select public.criar_lead('Bruno Lima', '11988882222', 'email-ruim')$$, 'e-mail inválido é recusado', 'E-mail');
select tests.erro($$select public.criar_lead('Bruno Lima', '11988882222', null, current_date - 5)$$, 'data no passado é recusada', 'Data');
select tests.ok((public.criar_lead('Robô', '11988883333', p_website => 'http://spam')) ->> 'ok' = 'true', 'armadilha anti-robô responde ok…');
select tests.ok((public.criar_lead('Ana Paula', '11988881111')) ->> 'ok' = 'true', 'mesmo telefone em 10 min não duplica');
select tests.admin();
select tests.ok((select count(*) from public.leads) = 1, '…mas nada foi gravado para o robô nem duplicado (1 lead)');
select tests.ok((select telefone_digits from public.leads) = '11988881111', 'telefone guardado normalizado');

-- limite por IP: 10 por hora
select tests.como('anon');
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.7","user-agent":"teste"}', true);
do $$ begin
  for i in 1..10 loop
    perform public.criar_lead('Pessoa ' || i, '1197000' || lpad(i::text, 4, '0'));
  end loop;
end $$;
select tests.ok((public.criar_lead('Pessoa 11', '11970009999')) ->> 'ok' = 'false', 'IP acima do limite por hora recebe ok=false (mensagem amigável)');
select tests.admin();
select tests.ok((select count(*) from public.leads where ip_hash is not null and ip_hash <> '203.0.113.7') = 10, 'IP é guardado só como hash');
select tests.ok((select ocorrencias from public.seguranca_eventos where tipo = 'lead_limite_ip') = 1, 'limite estourado ficou registrado como evento de segurança');
select set_config('request.headers', '', true);

-- ------------------------------------------------------------------ FUNIL
select tests.como('gerente');
select tests.ok((select count(*) from public.leads) >= 11, 'gerente lê os leads');
select tests.erro($$update public.leads set status = 'perdida' where nome = 'Ana Paula'$$, 'perdida exige motivo', 'leads_perdida_motivo');
select tests.admin();
select tests.como('dona');
do $$
declare v_lead uuid; v_book uuid;
begin
  select id into v_lead from public.leads where nome = 'Ana Paula';
  v_book := public.converter_lead_em_reserva(v_lead, null, 'pre', 1200);
  perform tests.ok((select status from public.leads where id = v_lead) = 'pre_reserva', 'lead virou reserva com um clique (pre_reserva)');
  perform tests.ok((select lead_id from public.bookings where id = v_book) = v_lead, 'reserva guarda o lead de origem');
  update public.bookings set status = 'confirmada' where id = v_book;
  perform tests.ok((select status from public.leads where id = v_lead) = 'confirmada', 'confirmar a reserva avança o lead');
  perform public.marcar_festa_realizada(v_book);
  perform tests.ok((select status from public.leads where id = v_lead) = 'realizada', 'festa realizada avança o lead');
  update public.bookings set status = 'cancelada' where id = v_book;
  perform tests.ok((select status from public.leads where id = v_lead) = 'perdida'
                    and (select motivo_perda from public.leads where id = v_lead) is not null, 'cancelar a reserva marca lead perdido com motivo');
end $$;
select tests.erro($$select public.converter_lead_em_reserva((select id from public.leads where nome = 'Ana Paula'))$$, 'lead não vira reserva duas vezes', 'já virou');

-- ------------------------------------------------------------------ CONTRATOS
select tests.como('operacional');
select tests.erro($$select public.criar_contrato('bbbbbbbb-0000-0000-0000-000000000001')$$, 'operacional não cria contrato', 'Sem permissão');

select tests.como('gerente');
select set_config('t.contrato', (public.criar_contrato('bbbbbbbb-0000-0000-0000-000000000001')) ->> 'id', true);
select set_config('t.token', (select token from public.contracts where id = current_setting('t.contrato')::uuid), true);
select tests.erro($$select public.criar_contrato('bbbbbbbb-0000-0000-0000-000000000001')$$, 'só um contrato ativo por reserva', 'já tem');
select tests.erro($$update public.contracts set status = 'assinado'$$, 'gerente não escreve direto em contracts (só via funções)', '42501');
select public.marcar_contrato_enviado(current_setting('t.contrato')::uuid);
select tests.ok((select contrato_status from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001') = 'enviado', 'reserva mostra contrato enviado');

select tests.como('anon');
select tests.erro('select * from public.contracts', 'anon não lê a tabela contracts', '42501');
select tests.ok(public.get_contract_by_token('lixo') is null, 'token inválido devolve nulo');
select tests.ok(public.get_contract_by_token(repeat('a', 64)) is null, 'token inexistente devolve nulo');
select tests.ok((public.get_contract_by_token(current_setting('t.token'))) -> 'reserva' ->> 'cliente' = 'Maria Silva', 'anon lê o contrato pelo token');
select tests.ok(not (public.get_contract_by_token(current_setting('t.token'))) ? 'cpf_assinante', 'resposta pública não traz CPF/IP');
select tests.ok(jsonb_array_length((public.get_contract_by_token(current_setting('t.token'))) -> 'checklist') = 4, 'checklist tem os 4 grupos');

-- upload da assinatura: só com token válido e no caminho certo
select tests.erro(format($$insert into storage.objects (bucket_id, name) values ('assinaturas', 'pendentes/%s/a.png')$$, repeat('b', 64)),
  'anon não envia arquivo com token inventado', 'row-level security');
select tests.erro($$insert into storage.objects (bucket_id, name) values ('assinaturas', 'outro/caminho.png')$$, 'anon não envia fora de pendentes/', 'row-level security');
select tests.ok(tests.linhas('select * from storage.objects') = 0, 'anon não lista arquivos do Storage');

-- sem arquivo de assinatura ainda: assinar falha
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'),
  'não assina sem a imagem da assinatura enviada', 'Assinatura');

do $$ begin
  execute format($f$insert into storage.objects (bucket_id, name) values ('assinaturas', 'pendentes/%s/assinatura.png')$f$, current_setting('t.token'));
end $$;
select tests.ok(true, 'anon envia a assinatura com token válido');
select tests.ok(tests.afetadas(format($$update storage.objects set name = 'pendentes/%s/outra.png' where bucket_id = 'assinaturas'$$, current_setting('t.token'))) = 0,
  'anon não altera arquivos já enviados');

-- validações da assinatura
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true}', true, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'),
  'precisa marcar todos os 4 grupos do checklist', 'Parte de cima');
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '111.111.111-11', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'), 'CPF inválido é recusado', 'CPF');
select tests.erro(format($$select public.sign_contract(%L, 'Maria', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'), 'exige nome completo', 'nome completo');
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', false, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'), 'exige aceite do termo', 'aceitar');
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true, 'pendentes/%s/../../x.png')$$,
    current_setting('t.token'), current_setting('t.token')), 'caminho de arquivo adulterado é recusado', 'Assinatura');

-- assinatura válida
select tests.ok((public.sign_contract(current_setting('t.token'), 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true,
    'pendentes/' || current_setting('t.token') || '/assinatura.png', null, 'Mozilla/5.0 teste')) ->> 'ok' = 'true',
  'cliente assina pelo token, sem conta');
select tests.erro(format($$select public.sign_contract(%L, 'Maria Silva Souza', '529.982.247-25', '11999990000',
    '{"Área externa":true,"Banheiros":true,"Cozinha":true,"Parte de cima":true}', true, true, %L)$$,
    current_setting('t.token'), 'pendentes/' || current_setting('t.token') || '/assinatura.png'), 'não assina duas vezes', 'já foi assinado');
select tests.erro(format($$insert into storage.objects (bucket_id, name) values ('assinaturas', 'pendentes/%s/depois.png')$$, current_setting('t.token')),
  'depois de assinado, o token não aceita mais upload', 'row-level security');
select tests.ok((public.get_contract_by_token(current_setting('t.token'))) ->> 'status' = 'assinado', 'consulta pública mostra assinado');

select tests.como('gerente');
select tests.ok((select assinado_em is not null and user_agent is not null from public.contracts where id = current_setting('t.contrato')::uuid),
  'servidor gravou data/hora e user agent');
select tests.ok((select hash_documento is not null and cpf_assinante = '52998224725' and versao_numero = 2 from public.contracts where id = current_setting('t.contrato')::uuid),
  'hash, CPF normalizado e versão do texto guardados');
select tests.ok((select contrato_status from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001') = 'assinado', 'reserva mostra contrato assinado');
select tests.ok((select cpf from public.clients where id = (select client_id from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001')) = '52998224725',
  'CPF foi para a ficha do cliente');
select tests.ok(tests.linhas('select * from storage.objects where bucket_id = ''assinaturas''') = 1, 'gerente lê a assinatura no Storage');
select tests.ok(tests.afetadas($$update public.bookings set obs = 'x' where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$) = 1, 'reserva continua editável');

-- imutabilidade (até para o dono do banco)
select tests.admin();
select tests.erro($$update public.contracts set nome_assinante = 'Outro Nome'$$, 'contrato assinado é imutável (update)', 'imutável');
select tests.erro($$update public.contracts set status = 'cancelado'$$, 'contrato assinado não cancela', 'imutável');
select tests.erro($$delete from public.contracts$$, 'contrato assinado não é apagado', 'apagado');
select tests.erro($$delete from public.bookings where id = 'bbbbbbbb-0000-0000-0000-000000000001'$$, 'reserva com contrato assinado não é apagada (cascata bloqueada)', 'apagado');
select tests.ok(tests.afetadas($$update public.contracts set pdf_path = 'contratos/x.pdf'$$) = 1, 'a única mudança permitida é anexar o PDF (1ª vez)');
select tests.erro($$update public.contracts set pdf_path = 'contratos/y.pdf'$$, 'PDF não pode ser trocado depois', 'imutável');
select tests.erro($$update public.contract_versions set corpo = 'alterado'$$, 'versão publicada do texto é imutável', 'imutável');

-- operacional não enxerga assinaturas nem CPF
select tests.como('operacional');
select tests.ok(tests.linhas('select * from storage.objects where bucket_id in (''assinaturas'',''contratos'')') = 0, 'operacional não lê assinaturas no Storage');
select tests.ok(tests.linhas('select * from public.contracts') = 0, 'operacional não lê contratos');

-- dona publica nova versão; contrato antigo mantém a versão que assinou
select tests.como('dona');
select tests.ok(public.publicar_versao_contrato('Texto novo', '[{"g":"Cozinha","items":["Geladeira"]}]') is not null, 'dona publica versão 3');
select tests.ok((select numero from public.contract_versions where ativa) = 3, 'versão 3 é a ativa');
select tests.ok((select versao_numero from public.contracts where id = current_setting('t.contrato')::uuid) = 2, 'contrato antigo continua na versão 2');

rollback;
