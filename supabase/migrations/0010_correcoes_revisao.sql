-- =====================================================================
-- 0010_correcoes_revisao — correções da revisão da Lupa
--   1  contrato v2 (8 horas; alinhado ao texto atual de js/contrato.js) — a v1 não é alterada
--   2  snapshot da reserva congelado na assinatura (entra no hash; leitura pública e PDF usam o snapshot)
--   3  escrita direta: payments só dona (gerente usa funções); delete só dona; colunas protegidas de bookings
--   4  inspections_insert exige status em_andamento e responsável = quem cria
--   5  IP do anti-spam: cf-connecting-ip > x-real-ip > ÚLTIMO item do x-forwarded-for; limite diário por telefone
--   6  limite estourado vira evento de segurança (visível no dashboard) em vez de só erro
--  12  anonimizar_cliente cobre leads, whatsapp_log, contratos (sem apagar hash/valores) e o audit_log
--  13  Storage: prefixo de caminho obrigatório em comprovantes/vistorias; dona apaga arquivos de LGPD
-- Idempotente. Rode depois da 0009 (e a 0008 de novo no fim, por rotina).
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Contrato versão 2 (a v1 dizia 6 horas; o negócio é 8)
-- ---------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from public.contract_versions where numero = 2) then
    update public.contract_versions set ativa = false where ativa;
    insert into public.contract_versions (numero, titulo, corpo, checklist, ativa)
    select 2, 'Termo de locação', $corpo$
## 1. Partes
Locadora: Sophia Festas — razão social, CNPJ/CPF e endereço: [A DEFINIR: dados da locadora].
Locatário(a): a pessoa que assina este termo, identificada por nome completo, CPF e telefone.

## 2. Objeto, data e horário
Aluguel de uma casa de lazer localizada em Estrada do Mendanha, 6271, exclusivamente como espaço, pelo período de 8 horas de festa, na data, no dia da semana e no horário de início informados na reserva.
Caso o horário seja ultrapassado, o locatário deve entrar em contato com o anfitrião, e será cobrada uma taxa extra.

## 3. Itens inclusos
Fazem parte do aluguel:
- Monitoramento por câmeras
- Piscina de 85 m², a maior da região
- Área para decoração de festa
- Churrasqueira
- Totó (pebolim)
- Sinuca
- Freezer
- Wi-Fi
- Sistema de som
- 10 jogos de mesa com 4 cadeiras cada
- Fogão industrial de 6 bocas
- 2 banheiros (feminino e masculino)

## 4. Valores e pagamento
- Diária a partir de R$ 950, com direito a 8 horas de uso.
- Para confirmar a data de locação, é exigido sinal de 20% do valor do evento, pago antecipadamente.
- O restante do aluguel deve ser quitado até 5 dias antes do evento. Se não for quitado, a locação é cancelada e os 20% do sinal não são devolvidos.
- Forma de pagamento: carnê.
- Horário excedente e demais taxas extras: combinados com o anfitrião e cobrados à parte.
- Demais valores e condições: combinados pelo WhatsApp.

## 5. Checklist de conferência da casa
Antes da festa, o locatário confere a casa junto com a locadora e declara que todos os itens dos grupos abaixo estão presentes e em perfeito funcionamento. Só é possível assinar com os 4 grupos marcados: Área externa, Banheiros, Cozinha e Parte de cima.

## 6. Responsabilidade por danos
Com a casa conferida e em ordem, qualquer dano causado pelo locatário ou por qualquer pessoa presente na festa será de responsabilidade financeira do locatário, que deverá arcar com o custo do conserto ou da reposição do que for quebrado, danificado ou perdido.

## 7. Regras da casa
- Não arrancar as mudas.
- Não jogar cigarro nas plantas.
- Não subir no gramado.
- É proibido entrar com carro na casa; respeitar o limite do estacionamento.
- Não alugamos como sublocação.
- Não rabiscar as paredes.
- Não entrar com comida na piscina.
- Não entrar com vidro na piscina.
- Não entrar na casa de bomba.
- O portão da garagem não abre; não tentar abri-lo.

## 8. Limitações de responsabilidade
- A Sophia Festas não se responsabiliza por interrupções no fornecimento de energia elétrica ou de água, por serem eventos alheios ao seu controle.
- A Sophia Festas não é responsável pela segurança de crianças, menores de idade ou de quaisquer pessoas presentes. Atenção redobrada com crianças perto da piscina: a vigilância é dever do locatário e dos responsáveis.

## 9. Cancelamento
O sinal de 20% não é devolvido em caso de cancelamento ou de falta de quitação no prazo. Demais condições de remarcação: [A DEFINIR: política de remarcação].

## 10. Privacidade (LGPD)
[A DEFINIR: texto de privacidade]. Os dados pessoais informados (nome, CPF, telefone) são usados apenas para identificar o locatário neste contrato e para a cobrança.

## 11. Aceite eletrônico
O locatário declara ter lido e concordado com este termo, ter conferido todos os itens do checklist e ter ciência de que responde pelos danos causados, ao marcar o aceite e assinar. Trata-se de aceite eletrônico simples. Foro: [A DEFINIR: foro].
$corpo$, v.checklist, true
    from public.contract_versions v where v.numero = 1;
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 2. Snapshot da reserva + anonimização em contracts
-- ---------------------------------------------------------------------
alter table public.contracts add column if not exists reserva_snapshot jsonb;
alter table public.contracts add column if not exists anonimizado_em timestamptz;
comment on column public.contracts.reserva_snapshot is 'Dados da reserva (data, horário, cliente, total...) congelados no momento da assinatura; entram no hash.';

alter table public.contracts drop constraint if exists contracts_assinado_completo;
alter table public.contracts add constraint contracts_assinado_completo check (
  status <> 'assinado' or anonimizado_em is not null or
  (nome_assinante is not null and cpf_assinante is not null and assinado_em is not null
   and assinatura_path is not null and aceite_termos is true and hash_documento is not null));

create or replace function public.sophia_contracts_guard()
returns trigger language plpgsql as $$
declare
  v_pii text[] := array['nome_assinante', 'cpf_assinante', 'telefone_assinante', 'ip', 'user_agent', 'assinatura_path',
                        'documento_path', 'pdf_path', 'reserva_snapshot', 'anonimizado_em', 'atualizado_em'];
begin
  if old.status = 'assinado' then
    if tg_op = 'DELETE' then
      raise exception 'Contrato assinado não pode ser apagado.' using errcode = '42501';
    end if;
    -- LGPD: só a função anonimizar_cliente() pode limpar dados pessoais (hash e valores ficam)
    if current_setting('sophia.anonimizando', true) = 'on'
       and (to_jsonb(new) - v_pii) = (to_jsonb(old) - v_pii) then
      return new;
    end if;
    if old.pdf_path is null
       and (to_jsonb(new) - 'pdf_path' - 'atualizado_em') = (to_jsonb(old) - 'pdf_path' - 'atualizado_em') then
      return new;       -- única outra mudança permitida: anexar o PDF gerado
    end if;
    raise exception 'Contrato assinado é imutável.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- IP confiável: cf-connecting-ip (Cloudflare) > x-real-ip > ÚLTIMO item do x-forwarded-for
-- (o primeiro item é escrito pelo próprio visitante e pode ser falsificado)
create or replace function public.sophia_client_ip()
returns text
language sql
stable
set search_path = public
as $$
  select coalesce(
    nullif(btrim(j ->> 'cf-connecting-ip'), ''),
    nullif(btrim(j ->> 'x-real-ip'), ''),
    nullif(btrim((string_to_array(coalesce(j ->> 'x-forwarded-for', ''), ','))[
      array_length(string_to_array(coalesce(j ->> 'x-forwarded-for', ''), ','), 1)]), ''))
  from (select nullif(current_setting('request.headers', true), '')::json as j) h;
$$;
revoke all on function public.sophia_client_ip() from public, anon, authenticated;

create or replace function public.get_contract_by_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contracts%rowtype;
  b public.bookings%rowtype;
  v_res jsonb;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into c from public.contracts where token = p_token and status <> 'cancelado';
  if not found then return null; end if;

  if c.status = 'assinado' and c.reserva_snapshot is not null then
    v_res := c.reserva_snapshot;                      -- depois de assinado: sempre o que o cliente viu
  else
    select * into b from public.bookings where id = c.booking_id;
    v_res := jsonb_build_object('data', b.data, 'tipo_evento', b.tipo_evento, 'cliente', b.cliente,
      'inicio', b.detalhes ->> 'start', 'fim', b.detalhes ->> 'end', 'convidados', b.detalhes ->> 'guests', 'total', b.total);
  end if;

  if c.status <> 'assinado' and c.visualizado_em is null then
    update public.contracts set visualizado_em = now() where id = c.id;
  end if;

  return jsonb_build_object(
    'status', c.status,
    'expirado', (c.status <> 'assinado' and c.token_expira_em < now()),
    'assinado_em', c.assinado_em,
    'codigo', case when c.hash_documento is not null then 'SF-' || upper(substr(c.hash_documento, 1, 4)) || '-' || upper(substr(c.hash_documento, 5, 4)) end,
    'versao', c.versao_numero,
    'texto', c.texto_snapshot,
    'checklist', c.checklist_snapshot,
    'nome_assinante', c.nome_assinante,
    'reserva', v_res);
end;
$$;
revoke all on function public.get_contract_by_token(text) from public;
grant execute on function public.get_contract_by_token(text) to anon, authenticated;

create or replace function public.sign_contract(
  p_token text, p_nome text, p_cpf text, p_telefone text, p_checklist jsonb,
  p_aceite boolean, p_aceite_lgpd boolean, p_assinatura_path text,
  p_documento_path text default null, p_user_agent text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contracts%rowtype;
  b public.bookings%rowtype;
  v_hdr json := nullif(current_setting('request.headers', true), '')::json;
  v_ip text := public.sophia_client_ip();
  v_ua text := left(coalesce(v_hdr ->> 'user-agent', p_user_agent, ''), 300);
  v_nome text := btrim(coalesce(p_nome, ''));
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_prefixo text;
  v_grupo jsonb;
  v_conf jsonb := '[]'::jsonb;
  v_snap jsonb;
  v_agora timestamptz := now();
  v_hash text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then raise exception 'Link inválido.' using errcode = 'P0001'; end if;

  select * into c from public.contracts where token = p_token for update;
  if not found or c.status = 'cancelado' then raise exception 'Link inválido.' using errcode = 'P0001'; end if;
  if c.status = 'assinado' then raise exception 'Este contrato já foi assinado.' using errcode = 'P0001'; end if;
  if c.token_expira_em < v_agora then raise exception 'Este link expirou. Peça um novo à Sophia Festas.' using errcode = 'P0001'; end if;

  if length(v_nome) < 5 or position(' ' in v_nome) = 0 or length(v_nome) > 120 then
    raise exception 'Digite seu nome completo.' using errcode = 'P0001';
  end if;
  if not public.sophia_cpf_valido(v_cpf) then raise exception 'CPF inválido.' using errcode = 'P0001'; end if;
  if coalesce(p_aceite, false) is not true then raise exception 'É preciso aceitar o termo.' using errcode = 'P0001'; end if;
  if coalesce(p_aceite_lgpd, false) is not true then raise exception 'É preciso concordar com o uso dos dados (LGPD).' using errcode = 'P0001'; end if;

  for v_grupo in select * from jsonb_array_elements(c.checklist_snapshot) loop
    if coalesce(p_checklist ->> (v_grupo ->> 'g'), 'false') <> 'true' then
      raise exception 'Confirme todos os grupos do checklist (falta: %).', v_grupo ->> 'g' using errcode = 'P0001';
    end if;
    v_conf := v_conf || jsonb_build_object('g', v_grupo ->> 'g', 'confirmado', true, 'itens', v_grupo -> 'items');
  end loop;

  v_prefixo := 'pendentes/' || p_token || '/';
  if p_assinatura_path is null or left(p_assinatura_path, length(v_prefixo)) <> v_prefixo
     or substr(p_assinatura_path, length(v_prefixo) + 1) !~ '^[A-Za-z0-9._-]{1,80}$'
     or not exists (select 1 from storage.objects o where o.bucket_id = 'assinaturas' and o.name = p_assinatura_path) then
    raise exception 'Assinatura desenhada não encontrada. Desenhe e tente de novo.' using errcode = 'P0001';
  end if;
  if p_documento_path is not null and (
       left(p_documento_path, length(v_prefixo)) <> v_prefixo
       or substr(p_documento_path, length(v_prefixo) + 1) !~ '^[A-Za-z0-9._-]{1,80}$'
       or not exists (select 1 from storage.objects o where o.bucket_id = 'assinaturas' and o.name = p_documento_path)) then
    raise exception 'Foto do documento inválida.' using errcode = 'P0001';
  end if;

  -- congela a reserva como está agora
  select * into b from public.bookings where id = c.booking_id;
  v_snap := jsonb_build_object('data', b.data, 'tipo_evento', b.tipo_evento, 'cliente', b.cliente,
    'inicio', b.detalhes ->> 'start', 'fim', b.detalhes ->> 'end', 'convidados', b.detalhes ->> 'guests', 'total', b.total);

  v_hash := encode(sha256(convert_to(
    c.id::text || '|' || c.versao_numero || '|' || c.texto_snapshot || '|' || v_conf::text || '|' || v_snap::text || '|' ||
    v_nome || '|' || v_cpf || '|' || p_assinatura_path || '|' || v_agora::text, 'UTF8')), 'hex');

  update public.contracts set
    status = 'assinado', nome_assinante = v_nome, cpf_assinante = v_cpf,
    telefone_assinante = nullif(btrim(p_telefone), ''), checklist_assinado = v_conf,
    aceite_termos = true, aceite_lgpd = true, assinatura_path = p_assinatura_path, documento_path = p_documento_path,
    ip = v_ip, user_agent = v_ua, assinado_em = v_agora, hash_documento = v_hash, reserva_snapshot = v_snap
  where id = c.id;

  if c.client_id is not null then
    begin
      update public.clients set cpf = coalesce(cpf, v_cpf), consentimento_lgpd_em = coalesce(consentimento_lgpd_em, v_agora),
             telefone = coalesce(telefone, nullif(btrim(p_telefone), ''))
       where id = c.client_id;
    exception when unique_violation then
      update public.clients set consentimento_lgpd_em = coalesce(consentimento_lgpd_em, v_agora) where id = c.client_id;
    end;
  end if;

  return jsonb_build_object('ok', true, 'assinado_em', v_agora,
    'codigo', 'SF-' || upper(substr(v_hash, 1, 4)) || '-' || upper(substr(v_hash, 5, 4)));
end;
$$;
revoke all on function public.sign_contract(text, text, text, text, jsonb, boolean, boolean, text, text, text) from public;
grant execute on function public.sign_contract(text, text, text, text, jsonb, boolean, boolean, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5 e 6. Anti-spam: IP confiável, limite diário por telefone, eventos de segurança
-- ---------------------------------------------------------------------
create table if not exists public.seguranca_eventos (
  id          uuid primary key default gen_random_uuid(),
  tipo        text not null check (tipo in ('lead_limite_global', 'lead_limite_ip', 'lead_limite_telefone')),
  janela      timestamptz not null,                 -- blocos de 10 minutos (evita encher a tabela num ataque)
  ocorrencias integer not null default 1,
  detalhe     jsonb not null default '{}'::jsonb,
  em          timestamptz not null default now(),
  unique (tipo, janela)
);
comment on table public.seguranca_eventos is 'Alertas de abuso (ex.: limite do formulário estourado). Aparece no dashboard; próximo passo: captcha (Turnstile).';
alter table public.seguranca_eventos enable row level security;
revoke all on public.seguranca_eventos from anon, public, authenticated;
grant select on public.seguranca_eventos to authenticated;
drop policy if exists seguranca_eventos_staff_select on public.seguranca_eventos;
create policy seguranca_eventos_staff_select on public.seguranca_eventos for select to authenticated using (public.sophia_is_staff());

create or replace function public.sophia_registrar_evento(p_tipo text, p_detalhe jsonb default '{}')
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.seguranca_eventos (tipo, janela, detalhe)
  values (p_tipo, date_trunc('hour', now()) + floor(extract(minute from now()) / 10) * interval '10 minutes', p_detalhe)
  on conflict (tipo, janela) do update set ocorrencias = public.seguranca_eventos.ocorrencias + 1, em = now();
$$;
revoke all on function public.sophia_registrar_evento(text, jsonb) from public, anon, authenticated;

insert into public.configuracoes (chave, valor, descricao) values
  ('lead_max_por_dia_telefone', '6', 'Anti-spam: leads por telefone por dia')
on conflict (chave) do nothing;

create or replace function public.criar_lead(
  p_nome text, p_telefone text, p_email text default null, p_data_evento date default null,
  p_tipo_evento text default null, p_convidados integer default null, p_mensagem text default null,
  p_origem text default 'site', p_consentimento boolean default false, p_website text default null, p_utm jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_nome text := btrim(coalesce(p_nome, ''));
  v_dig text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_hdr json := nullif(current_setting('request.headers', true), '')::json;
  v_ip text := public.sophia_client_ip();
  v_iph text;
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_client uuid;
  v_limite text;
begin
  if btrim(coalesce(p_website, '')) <> '' then
    return jsonb_build_object('ok', true);          -- robô: finge sucesso, não grava
  end if;

  if length(v_nome) < 2 or length(v_nome) > 100 then raise exception 'Informe seu nome.' using errcode = 'P0001'; end if;
  if length(v_dig) < 10 or length(v_dig) > 13 then raise exception 'Informe um telefone válido com DDD.' using errcode = 'P0001'; end if;
  if v_email is not null and (length(v_email) > 150 or v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$') then
    raise exception 'E-mail inválido.' using errcode = 'P0001';
  end if;
  if p_data_evento is not null and (p_data_evento < v_hoje or p_data_evento > v_hoje + 1100) then
    raise exception 'Data do evento inválida.' using errcode = 'P0001';
  end if;
  if p_convidados is not null and (p_convidados < 1 or p_convidados > 2000) then
    raise exception 'Número de convidados inválido.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_mensagem, '')) > 1000 or length(coalesce(p_tipo_evento, '')) > 60 then
    raise exception 'Texto muito longo.' using errcode = 'P0001';
  end if;
  if coalesce(p_origem, 'site') not in ('site', 'whatsapp', 'instagram', 'indicacao', 'outro') then p_origem := 'site'; end if;

  v_iph := case when v_ip is null then null else encode(sha256(convert_to('sophia|' || v_ip, 'UTF8')), 'hex') end;

  if exists (select 1 from public.leads where telefone_digits = v_dig and criado_em > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true);
  end if;

  v_limite := case
    when (select count(*) from public.leads where telefone_digits = v_dig and criado_em > now() - interval '1 hour')
         >= public.sophia_cfg_num('lead_max_por_hora_telefone', 3)
      or (select count(*) from public.leads where telefone_digits = v_dig and criado_em > now() - interval '1 day')
         >= public.sophia_cfg_num('lead_max_por_dia_telefone', 6) then 'lead_limite_telefone'
    when v_iph is not null and (select count(*) from public.leads where ip_hash = v_iph and criado_em > now() - interval '1 hour')
         >= public.sophia_cfg_num('lead_max_por_hora_ip', 10) then 'lead_limite_ip'
    when (select count(*) from public.leads where criado_em > now() - interval '1 hour')
         >= public.sophia_cfg_num('lead_max_por_hora_total', 60) then 'lead_limite_global'
  end;
  if v_limite is not null then
    -- não dá RAISE (desfaria o registro do alerta): devolve ok=false e o site mostra a mensagem
    perform public.sophia_registrar_evento(v_limite);
    return jsonb_build_object('ok', false, 'codigo', 'limite',
      'mensagem', 'Muitos pedidos em pouco tempo. Chame a gente pelo WhatsApp.');
  end if;

  select id into v_client from public.clients where telefone_digits = v_dig and anonimizado_em is null order by criado_em limit 1;

  insert into public.leads (nome, telefone, email, data_evento, tipo_evento, convidados, mensagem, origem,
                            consentimento_lgpd, utm, ip_hash, user_agent, client_id)
  values (v_nome, btrim(p_telefone), v_email, p_data_evento, nullif(btrim(p_tipo_evento), ''), p_convidados,
          nullif(btrim(p_mensagem), ''), coalesce(p_origem, 'site'), coalesce(p_consentimento, false),
          case when p_utm is not null and jsonb_typeof(p_utm) = 'object' and length(p_utm::text) < 500 then p_utm else '{}'::jsonb end,
          v_iph, left(coalesce(v_hdr ->> 'user-agent', ''), 300), v_client);
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.criar_lead(text, text, text, date, text, integer, text, text, boolean, text, jsonb) from public;
grant execute on function public.criar_lead(text, text, text, date, text, integer, text, text, boolean, text, jsonb) to anon, authenticated;

-- dashboard_resumo + alertas de segurança
create or replace function public.dashboard_resumo()
returns jsonb
language plpgsql
stable
set search_path = public
as $$
declare r jsonb;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  select jsonb_build_object(
    'proximas_festas', coalesce((select jsonb_agg(to_jsonb(f)) from (select * from public.v_festas_proximas limit 5) f), '[]'),
    'pagamentos_vencendo', coalesce((select jsonb_agg(to_jsonb(p)) from (
        select id, booking_id, cliente, tipo, valor, vencimento from public.v_pagamentos
         where situacao = 'a_vencer' and vencimento <= public.sophia_hoje() + 7 order by vencimento limit 10) p), '[]'),
    'pagamentos_atrasados', (select jsonb_build_object('qtde', count(*), 'valor', coalesce(sum(valor), 0))
                              from public.v_pagamentos where situacao = 'atrasado' and booking_status <> 'cancelada'),
    'alertas_cancelamento', (select count(*) from public.v_alertas_cancelamento),
    'leads_parados', coalesce((select jsonb_agg(to_jsonb(l)) from (
        select id, nome, telefone, status, data_evento, atualizado_em from public.leads
         where status in ('novo', 'orcamento_enviado') and atualizado_em < now() - interval '2 days'
         order by atualizado_em limit 10) l), '[]'),
    'leads_novos', (select count(*) from public.leads where status = 'novo'),
    'chamados_abertos', (select jsonb_build_object('total', count(*),
                           'urgentes', count(*) filter (where prioridade in ('alta', 'urgente')))
                         from public.maintenance_tickets where status in ('aberto', 'em_andamento')),
    'financeiro', (select to_jsonb(x) from public.v_resumo_financeiro x),
    'alertas_seguranca', (select jsonb_build_object('ocorrencias', coalesce(sum(ocorrencias), 0),
                            'ultima', max(em), 'tipos', coalesce(jsonb_agg(distinct tipo), '[]'))
                          from public.seguranca_eventos where em > now() - interval '24 hours')
  ) into r;
  return r;
end;
$$;
revoke all on function public.dashboard_resumo() from public, anon;
grant execute on function public.dashboard_resumo() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Escrita direta: delete só dona; payments só por função (ou dona); colunas protegidas
-- ---------------------------------------------------------------------
do $$
declare t text; p text;
begin
  -- tabelas "gestão lê/escreve; só dona apaga"
  for t, p in select * from (values
      ('bookings', 'bookings_staff_all'), ('clients', 'clients_staff_all'), ('leads', 'leads_staff_all'),
      ('expenses', 'expenses_staff_all'), ('damages', 'damages_staff_all'),
      ('maintenance_costs', 'maintenance_costs_staff'), ('house_item_valores', 'house_item_valores_staff')) v(t, p) loop
    execute format('drop policy if exists %I on public.%I', p, t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_staff_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_dona_delete', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.sophia_is_staff())', t || '_staff_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.sophia_is_staff())', t || '_staff_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.sophia_is_staff()) with check (public.sophia_is_staff())', t || '_staff_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.sophia_is_dona())', t || '_dona_delete', t);
  end loop;

  -- payments: escrita só da dona; gerente usa as funções (gerar/baixar/editar/cancelar/taxa extra)
  drop policy if exists payments_staff_all on public.payments;
  drop policy if exists payments_staff_select on public.payments;
  drop policy if exists payments_dona_insert on public.payments;
  drop policy if exists payments_dona_update on public.payments;
  drop policy if exists payments_dona_delete on public.payments;
  create policy payments_staff_select on public.payments for select to authenticated using (public.sophia_is_staff());
  create policy payments_dona_insert on public.payments for insert to authenticated with check (public.sophia_is_dona());
  create policy payments_dona_update on public.payments for update to authenticated using (public.sophia_is_dona()) with check (public.sophia_is_dona());
  create policy payments_dona_delete on public.payments for delete to authenticated using (public.sophia_is_dona());

  -- vistoria/manutenção: apagar só a dona
  drop policy if exists inspections_delete on public.inspections;
  create policy inspections_delete on public.inspections for delete to authenticated using (public.sophia_is_dona());
  drop policy if exists inspection_items_delete on public.inspection_items;
  create policy inspection_items_delete on public.inspection_items for delete to authenticated using (public.sophia_is_dona());
  drop policy if exists maintenance_delete on public.maintenance_tickets;
  create policy maintenance_delete on public.maintenance_tickets for delete to authenticated using (public.sophia_is_dona());
  drop policy if exists house_items_staff_write on public.house_items;
  drop policy if exists house_items_staff_insert on public.house_items;
  drop policy if exists house_items_staff_update on public.house_items;
  drop policy if exists house_items_dona_delete on public.house_items;
  create policy house_items_staff_insert on public.house_items for insert to authenticated with check (public.sophia_is_staff());
  create policy house_items_staff_update on public.house_items for update to authenticated using (public.sophia_is_staff()) with check (public.sophia_is_staff());
  create policy house_items_dona_delete on public.house_items for delete to authenticated using (public.sophia_is_dona());
end $$;

-- colunas de bookings que só as funções do banco mudam; valor travado quando há cobranças
create or replace function public.sophia_bookings_guard()
returns trigger
language plpgsql
as $$
begin
  if current_user in ('authenticated', 'anon') then      -- chamada direta pela API (funções SECURITY DEFINER rodam como dono)
    if tg_op = 'INSERT' then
      new.contrato_status := 'nao_enviado';
      new.realizada_em := null;
    else
      if new.client_id is distinct from old.client_id or new.lead_id is distinct from old.lead_id
         or new.realizada_em is distinct from old.realizada_em or new.contrato_status is distinct from old.contrato_status then
        raise exception 'client_id, lead_id, realizada_em e contrato_status só mudam pelas funções do sistema.' using errcode = '42501';
      end if;
      if new.total is distinct from old.total and not public.sophia_is_dona()
         and exists (select 1 from public.payments p where p.booking_id = old.id and p.status <> 'cancelado') then
        raise exception 'Esta reserva já tem cobranças: só a dona altera o valor total (ou cancele as cobranças antes).' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.sophia_bookings_guard() from public, anon, authenticated;
drop trigger if exists bookings_guard on public.bookings;
create trigger bookings_guard before insert or update on public.bookings
  for each row execute function public.sophia_bookings_guard();

-- funções para o gerente mexer em cobranças sem escrita direta
create or replace function public.editar_pagamento(p_id uuid, p_valor numeric default null, p_vencimento date default null, p_descricao text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_valor is not null and p_valor <= 0 then raise exception 'Valor inválido.'; end if;
  update public.payments set valor = coalesce(p_valor, valor), vencimento = coalesce(p_vencimento, vencimento),
         descricao = coalesce(p_descricao, descricao)
   where id = p_id and status = 'aberto';
  if not found then raise exception 'Cobrança não encontrada ou já paga/cancelada.'; end if;
end;
$$;

create or replace function public.cancelar_pagamento(p_id uuid, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v_dano uuid;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.payments set status = 'cancelado', obs = coalesce(p_motivo, obs)
   where id = p_id and status = 'aberto' returning damage_id into v_dano;
  if not found then raise exception 'Cobrança não encontrada ou já paga/cancelada.'; end if;
  if v_dano is not null then
    update public.damages set status = 'registrado', payment_id = null where id = v_dano and status = 'cobrado';
  end if;
end;
$$;
revoke all on function public.editar_pagamento(uuid, numeric, date, text), public.cancelar_pagamento(uuid, text) from public, anon;
grant execute on function public.editar_pagamento(uuid, numeric, date, text), public.cancelar_pagamento(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Vistoria: só nasce em andamento, com o responsável sendo quem criou
-- ---------------------------------------------------------------------
drop policy if exists inspections_insert on public.inspections;
create policy inspections_insert on public.inspections for insert to authenticated
  with check (public.sophia_is_equipe() and status = 'em_andamento' and responsavel_id = auth.uid());

-- ---------------------------------------------------------------------
-- 12. LGPD: anonimização completa (o que permanece está em "mantido")
-- ---------------------------------------------------------------------
create or replace function public.sophia_audit_imutavel()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and current_setting('sophia.anonimizando', true) = 'on' then
    return new;       -- só a função anonimizar_cliente() (SECURITY DEFINER) limpa dados pessoais do log
  end if;
  raise exception 'audit_log é imutável' using errcode = '42501';
end;
$$;

drop function if exists public.anonimizar_cliente(uuid);   -- passou de void para jsonb
create or replace function public.anonimizar_cliente(p_client_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_digits text[];
  v_books uuid[];
  v_leads uuid[];
  v_contracts uuid[];
  v_arquivos jsonb;
  v_chaves text[] := array['nome', 'cpf', 'rg', 'telefone', 'telefone_digits', 'email', 'cep', 'endereco', 'numero',
    'complemento', 'bairro', 'cidade', 'uf', 'obs', 'cliente', 'mensagem', 'ip_hash', 'user_agent', 'utm', 'detalhes',
    'nome_assinante', 'cpf_assinante', 'telefone_assinante', 'ip', 'assinatura_path', 'documento_path', 'pdf_path',
    'reserva_snapshot'];
begin
  if not public.sophia_is_dona() then raise exception 'Só a dona pode anonimizar.' using errcode = '42501'; end if;
  if not exists (select 1 from public.clients where id = p_client_id) then raise exception 'Cliente não encontrado.'; end if;

  v_books := array(select id from public.bookings where client_id = p_client_id);
  v_digits := array(select distinct d from (
      select telefone_digits as d from public.clients where id = p_client_id
      union select telefone_digits from public.leads where client_id = p_client_id
      union select regexp_replace(coalesce(telefone, ''), '\D', '', 'g') from public.bookings where client_id = p_client_id
      union select regexp_replace(coalesce(telefone_assinante, ''), '\D', '', 'g') from public.contracts
             where client_id = p_client_id or booking_id = any (v_books)) x where length(d) >= 10);
  v_leads := array(select id from public.leads where client_id = p_client_id or telefone_digits = any (v_digits));
  v_contracts := array(select id from public.contracts where client_id = p_client_id or booking_id = any (v_books));

  -- arquivos a remover do Storage (a chamada ao Storage é feita pelo cliente JS; ver API.md)
  select coalesce(jsonb_agg(jsonb_build_object('bucket', f.b, 'path', f.p)), '[]') into v_arquivos from (
    select 'assinaturas' as b, assinatura_path as p from public.contracts where id = any (v_contracts) and assinatura_path is not null
    union all select 'assinaturas', documento_path from public.contracts where id = any (v_contracts) and documento_path is not null
    union all select 'contratos', pdf_path from public.contracts where id = any (v_contracts) and pdf_path is not null) f;

  perform set_config('sophia.anonimizando', 'on', true);

  update public.contracts set status = 'cancelado' where id = any (v_contracts) and status in ('nao_enviado', 'enviado');
  update public.contracts set nome_assinante = null, cpf_assinante = null, telefone_assinante = null, ip = null, user_agent = null,
         assinatura_path = null, documento_path = null, pdf_path = null,
         reserva_snapshot = reserva_snapshot - 'cliente', anonimizado_em = now()
   where id = any (v_contracts) and status = 'assinado';

  update public.clients set nome = 'Cliente anonimizado', cpf = null, rg = null, telefone = null, email = null,
         cep = null, endereco = null, numero = null, complemento = null, bairro = null, cidade = null, uf = null,
         obs = null, anonimizado_em = now()
   where id = p_client_id;
  update public.bookings set cliente = 'Cliente anonimizado', telefone = null, obs = null,
         detalhes = detalhes - 'term' - 'termCode' where id = any (v_books);
  update public.leads set nome = 'Cliente anonimizado', telefone = '00000000000', email = null, mensagem = null,
         ip_hash = null, user_agent = null, utm = '{}'::jsonb where id = any (v_leads);
  update public.whatsapp_log set telefone_digits = null, mensagem = null, wa_link = null, erro = null
   where booking_id = any (v_books)
      or exists (select 1 from unnest(v_digits) d where whatsapp_log.telefone_digits like '%' || d);

  -- o histórico de auditoria não pode guardar o dado antigo (rodar por último)
  update public.audit_log set antes = antes - v_chaves, depois = depois - v_chaves
   where (tabela = 'clients' and registro_id = p_client_id::text)
      or (tabela = 'bookings' and registro_id = any (v_books::text[]))
      or (tabela = 'leads' and registro_id = any (v_leads::text[]))
      or (tabela = 'contracts' and registro_id = any (v_contracts::text[]));

  perform set_config('sophia.anonimizando', 'off', true);

  return jsonb_build_object('ok', true, 'arquivos', v_arquivos,
    'mantido', jsonb_build_array(
      'valores, datas, tipo de evento e status das reservas e cobranças (obrigação fiscal/contábil)',
      'hash do contrato assinado, versão do texto, checklist marcado e data/hora da assinatura (prova de que o contrato existiu, sem identificar a pessoa)',
      'comprovantes de pagamento (obrigação fiscal; revise manualmente se contiverem dados pessoais)',
      'registro de opt-out do WhatsApp (para continuar respeitando o pedido de não receber mensagens)'));
end;
$$;
revoke all on function public.anonimizar_cliente(uuid) from public, anon;
grant execute on function public.anonimizar_cliente(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 13. Storage: prefixo obrigatório; limites do bucket; dona apaga arquivos de LGPD
-- ---------------------------------------------------------------------
update storage.buckets set file_size_limit = 5242880,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'application/pdf'] where id = 'comprovantes';
update storage.buckets set file_size_limit = 8388608,
  allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'image/heic'] where id = 'vistorias';

drop policy if exists sophia_comprovantes_staff on storage.objects;
drop policy if exists sophia_comprovantes_select on storage.objects;
drop policy if exists sophia_comprovantes_insert on storage.objects;
drop policy if exists sophia_comprovantes_update on storage.objects;
drop policy if exists sophia_comprovantes_delete on storage.objects;
create policy sophia_comprovantes_select on storage.objects for select to authenticated
  using (bucket_id = 'comprovantes' and public.sophia_is_staff());
create policy sophia_comprovantes_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'comprovantes' and public.sophia_is_staff()
              and name ~ '^(payments|despesas)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$');
create policy sophia_comprovantes_update on storage.objects for update to authenticated
  using (bucket_id = 'comprovantes' and public.sophia_is_staff())
  with check (bucket_id = 'comprovantes' and public.sophia_is_staff() and name ~ '^(payments|despesas)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$');
create policy sophia_comprovantes_delete on storage.objects for delete to authenticated
  using (bucket_id = 'comprovantes' and public.sophia_is_dona());

drop policy if exists sophia_vistorias_insert on storage.objects;
create policy sophia_vistorias_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'vistorias' and public.sophia_is_equipe()
              and name ~ '^(inspections|chamados)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$');
drop policy if exists sophia_vistorias_staff_write on storage.objects;
create policy sophia_vistorias_staff_write on storage.objects for update to authenticated
  using (bucket_id = 'vistorias' and public.sophia_is_staff())
  with check (bucket_id = 'vistorias' and public.sophia_is_staff() and name ~ '^(inspections|chamados)/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,100}$');

drop policy if exists sophia_lgpd_dona_delete on storage.objects;
create policy sophia_lgpd_dona_delete on storage.objects for delete to authenticated
  using (bucket_id in ('assinaturas', 'contratos') and public.sophia_is_dona());
