-- =====================================================================
-- 0004_contratos — Fase 2
--   contract_versions (texto versionado + checklist por grupo),
--   contracts (token único por reserva, assinatura, IP, imutável após assinar),
--   RPCs públicas get_contract_by_token / sign_contract,
--   buckets privados "assinaturas" e "contratos".
-- Idempotente. Rode depois da 0003.
-- =====================================================================

-- o log de auditoria também mascara o token do contrato
create or replace function public.sophia_audit_mask(j jsonb)
returns jsonb
language plpgsql
immutable
as $$
declare k text;
begin
  if j is null then return null; end if;
  foreach k in array array['cpf', 'cpf_assinante', 'token'] loop
    if j ? k and jsonb_typeof(j -> k) = 'string' then
      j := jsonb_set(j, array[k], to_jsonb('***' || right(regexp_replace(j ->> k, '\s', '', 'g'), 2)));
    end if;
  end loop;
  return j;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. Versões do texto do contrato (imutáveis depois de publicadas)
-- ---------------------------------------------------------------------
create table if not exists public.contract_versions (
  id          uuid primary key default gen_random_uuid(),
  numero      integer not null unique check (numero > 0),
  titulo      text not null default 'Termo de locação',
  corpo       text not null check (length(btrim(corpo)) > 0),
  checklist   jsonb not null check (jsonb_typeof(checklist) = 'array'),   -- [{"g":"Cozinha","items":["Geladeira",...]}]
  ativa       boolean not null default false,
  criado_por  uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em   timestamptz not null default now()
);
comment on table public.contract_versions is 'Texto do contrato + checklist por grupo. Cada versão é imutável; editar = publicar nova versão (publicar_versao_contrato).';
create unique index if not exists contract_versions_uma_ativa on public.contract_versions (ativa) where ativa;

create or replace function public.sophia_contract_versions_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Versões de contrato não podem ser apagadas.' using errcode = '42501';
  end if;
  if (to_jsonb(new) - 'ativa') is distinct from (to_jsonb(old) - 'ativa') then
    raise exception 'Versão publicada é imutável; publique uma nova versão.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists contract_versions_guard on public.contract_versions;
create trigger contract_versions_guard before update or delete on public.contract_versions
  for each row execute function public.sophia_contract_versions_guard();

-- versão 1 = texto e checklist atuais de contrato.html / js/contrato.js
insert into public.contract_versions (numero, titulo, corpo, checklist, ativa)
select 1, 'Termo de locação', $corpo$
## 1. Partes
Locadora: Sophia Festas — razão social, CNPJ/CPF e endereço: [A DEFINIR: dados da locadora].
Locatário(a): a pessoa que assina este termo, identificada por nome completo, CPF e telefone.

## 2. Objeto, data e horário
Aluguel de uma casa de lazer, exclusivamente como espaço, pelo período de 6 horas de festa, na data, no dia da semana e no horário de início informados na reserva. Caso o horário seja ultrapassado, o locatário deve entrar em contato com o anfitrião, e será cobrada uma taxa extra.

## 3. Itens inclusos
Os itens inclusos são os listados na página de orçamento da Sophia Festas.

## 4. Valores e pagamento
- Diária a partir de R$ 950, com direito a 6 horas de uso.
- Para confirmar a data de locação, é exigido sinal de 20% do valor do evento, pago antecipadamente.
- O restante do aluguel deve ser quitado até 5 dias antes do evento. Se não for quitado, a locação é cancelada e os 20% do sinal não são devolvidos.
- Forma de pagamento: carnê.
- Demais valores e condições: combinados pelo WhatsApp.

## 5. Checklist de conferência da casa
Antes da festa, o locatário confere a casa junto com a locadora e declara que todos os itens dos grupos marcados estão presentes e em perfeito funcionamento. Só é possível assinar com todos os grupos marcados.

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
$corpo$,
$chk$[
 {"g":"Área externa","items":["Garagem","Gramado","Portão","Plantas","Piscina","Ducha","Telão","Iluminação","Câmeras","Camarim","Lâmpadas","Ventiladores","Cadeiras","Churrasqueira"]},
 {"g":"Banheiros","items":["Papel higiênico","Saco de lixo","Iluminação"]},
 {"g":"Cozinha","items":["Geladeira","Cervejeira","Fogão","Tomadas"]},
 {"g":"Parte de cima","items":["Salão de jogos","Som","Controle da TV"]}
]$chk$::jsonb,
true
where not exists (select 1 from public.contract_versions);

-- publicar nova versão (dona): vira a ativa; contratos já criados mantêm a versão deles
create or replace function public.publicar_versao_contrato(p_corpo text, p_checklist jsonb, p_titulo text default 'Termo de locação')
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid; v_num int;
begin
  if not public.sophia_is_dona() then raise exception 'Só a dona publica versões do contrato.' using errcode = '42501'; end if;
  if jsonb_typeof(p_checklist) <> 'array' or jsonb_array_length(p_checklist) = 0 then
    raise exception 'O checklist precisa ter ao menos um grupo.';
  end if;
  select coalesce(max(numero), 0) + 1 into v_num from public.contract_versions;
  update public.contract_versions set ativa = false where ativa;
  insert into public.contract_versions (numero, titulo, corpo, checklist, ativa)
  values (v_num, coalesce(nullif(btrim(p_titulo), ''), 'Termo de locação'), p_corpo, p_checklist, true)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.publicar_versao_contrato(text, jsonb, text) from public, anon;
grant execute on function public.publicar_versao_contrato(text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. contracts
-- ---------------------------------------------------------------------
create table if not exists public.contracts (
  id                 uuid primary key default gen_random_uuid(),
  booking_id         uuid not null references public.bookings (id) on delete cascade,
  client_id          uuid references public.clients (id) on delete set null,
  version_id         uuid not null references public.contract_versions (id) on delete restrict,
  versao_numero      integer not null,
  texto_snapshot     text not null,                 -- texto exato que o cliente viu
  checklist_snapshot jsonb not null,                -- grupos e itens da versão
  status             text not null default 'nao_enviado' check (status in ('nao_enviado', 'enviado', 'assinado', 'cancelado')),
  token              text not null unique default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  token_expira_em    timestamptz not null default now() + interval '30 days',
  enviado_em         timestamptz,
  visualizado_em     timestamptz,
  -- preenchidos na assinatura (pelo servidor)
  nome_assinante     text,
  cpf_assinante      text,
  telefone_assinante text,
  checklist_assinado jsonb,                         -- [{"g":"Cozinha","confirmado":true,"itens":[...]}]
  aceite_termos      boolean,
  aceite_lgpd        boolean,
  assinatura_path    text,                          -- bucket "assinaturas"
  documento_path     text,                          -- foto do documento (opcional), bucket "assinaturas"
  ip                 text,
  user_agent         text,
  assinado_em        timestamptz,                   -- relógio do servidor
  hash_documento     text,
  pdf_path           text,                          -- bucket "contratos" (Edge Function)
  criado_por         uuid references auth.users (id) on delete set null default auth.uid(),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  constraint contracts_assinado_completo check (
    status <> 'assinado' or (nome_assinante is not null and cpf_assinante is not null and assinado_em is not null
                             and assinatura_path is not null and aceite_termos is true and hash_documento is not null)
  )
);
comment on table public.contracts is 'Contrato por reserva. Após assinado é imutável (só o pdf_path pode ser preenchido uma vez). Contém CPF: só dona e gerente.';
create unique index if not exists contracts_booking_ativo_uniq on public.contracts (booking_id) where status <> 'cancelado';
create index if not exists contracts_client_idx on public.contracts (client_id);

drop trigger if exists contracts_atualizado_em on public.contracts;
create trigger contracts_atualizado_em before update on public.contracts
  for each row execute function public.sophia_set_atualizado_em();

-- imutabilidade após assinar
create or replace function public.sophia_contracts_guard()
returns trigger language plpgsql as $$
begin
  if old.status = 'assinado' then
    if tg_op = 'DELETE' then
      raise exception 'Contrato assinado não pode ser apagado.' using errcode = '42501';
    end if;
    if old.pdf_path is null
       and (to_jsonb(new) - 'pdf_path' - 'atualizado_em') = (to_jsonb(old) - 'pdf_path' - 'atualizado_em') then
      return new;       -- única mudança permitida: anexar o PDF gerado
    end if;
    raise exception 'Contrato assinado é imutável.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists contracts_guard on public.contracts;
create trigger contracts_guard before update or delete on public.contracts
  for each row execute function public.sophia_contracts_guard();

-- bookings.contrato_status acompanha o contrato
create or replace function public.sophia_contracts_sync_booking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_bid uuid := coalesce(new.booking_id, old.booking_id);
begin
  update public.bookings b set contrato_status = coalesce(
    (select c.status from public.contracts c where c.booking_id = v_bid and c.status <> 'cancelado' limit 1),
    'nao_enviado')
  where b.id = v_bid;
  return null;
end;
$$;
revoke all on function public.sophia_contracts_sync_booking() from public, anon, authenticated;
drop trigger if exists contracts_sync_booking on public.contracts;
create trigger contracts_sync_booking after insert or update of status on public.contracts
  for each row execute function public.sophia_contracts_sync_booking();

-- RLS: equipe de gestão só LÊ; toda escrita passa pelas funções abaixo
alter table public.contract_versions enable row level security;
alter table public.contracts enable row level security;
revoke all on public.contract_versions, public.contracts from anon, public, authenticated;
grant select on public.contract_versions, public.contracts to authenticated;
drop policy if exists contract_versions_staff_select on public.contract_versions;
create policy contract_versions_staff_select on public.contract_versions for select to authenticated using (public.sophia_is_staff());
drop policy if exists contracts_staff_select on public.contracts;
create policy contracts_staff_select on public.contracts for select to authenticated using (public.sophia_is_staff());

select public.sophia_audit_attach('public.contract_versions');
select public.sophia_audit_attach('public.contracts');

-- ---------------------------------------------------------------------
-- 3. Ações da equipe
-- ---------------------------------------------------------------------
create or replace function public.criar_contrato(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  b public.bookings%rowtype;
  v public.contract_versions%rowtype;
  c public.contracts%rowtype;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  select * into b from public.bookings where id = p_booking_id;
  if not found then raise exception 'Reserva não encontrada.'; end if;
  if b.status = 'cancelada' then raise exception 'Reserva cancelada não pode ter contrato.'; end if;
  if exists (select 1 from public.contracts where booking_id = p_booking_id and status <> 'cancelado') then
    raise exception 'Esta reserva já tem um contrato ativo.';
  end if;
  select * into v from public.contract_versions where ativa;
  if not found then raise exception 'Nenhuma versão ativa do contrato.'; end if;

  insert into public.contracts (booking_id, client_id, version_id, versao_numero, texto_snapshot, checklist_snapshot)
  values (b.id, b.client_id, v.id, v.numero, v.corpo, v.checklist)
  returning * into c;
  return jsonb_build_object('id', c.id, 'token', c.token, 'expira_em', c.token_expira_em);
end;
$$;

create or replace function public.marcar_contrato_enviado(p_contract_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.contracts set status = 'enviado', enviado_em = coalesce(enviado_em, now())
   where id = p_contract_id and status in ('nao_enviado', 'enviado');
  if not found then raise exception 'Contrato não encontrado ou já assinado/cancelado.'; end if;
end;
$$;

-- gera link novo (token novo + mais 30 dias); o link antigo deixa de valer
create or replace function public.renovar_link_contrato(p_contract_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare c public.contracts%rowtype;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.contracts
     set token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
         token_expira_em = now() + interval '30 days'
   where id = p_contract_id and status in ('nao_enviado', 'enviado')
  returning * into c;
  if not found then raise exception 'Contrato não encontrado ou já assinado/cancelado.'; end if;
  return jsonb_build_object('id', c.id, 'token', c.token, 'expira_em', c.token_expira_em);
end;
$$;

create or replace function public.cancelar_contrato(p_contract_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.contracts set status = 'cancelado' where id = p_contract_id and status in ('nao_enviado', 'enviado');
  if not found then raise exception 'Contrato não encontrado ou já assinado (assinado não cancela).'; end if;
end;
$$;

revoke all on function public.criar_contrato(uuid), public.marcar_contrato_enviado(uuid),
  public.renovar_link_contrato(uuid), public.cancelar_contrato(uuid) from public, anon;
grant execute on function public.criar_contrato(uuid), public.marcar_contrato_enviado(uuid),
  public.renovar_link_contrato(uuid), public.cancelar_contrato(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 4. Funções PÚBLICAS (cliente sem conta, acessa pelo token)
-- ---------------------------------------------------------------------
create or replace function public.get_contract_by_token(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contracts%rowtype;
  b public.bookings%rowtype;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return null; end if;
  select * into c from public.contracts where token = p_token and status <> 'cancelado';
  if not found then return null; end if;
  select * into b from public.bookings where id = c.booking_id;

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
    'reserva', jsonb_build_object(
      'data', b.data, 'tipo_evento', b.tipo_evento, 'cliente', b.cliente,
      'inicio', b.detalhes ->> 'start', 'fim', b.detalhes ->> 'end',
      'convidados', b.detalhes ->> 'guests', 'total', b.total));
end;
$$;
revoke all on function public.get_contract_by_token(text) from public;
grant execute on function public.get_contract_by_token(text) to anon, authenticated;

-- o token autoriza enviar a imagem da assinatura para o Storage (ver políticas abaixo)
create or replace function public.sophia_token_aceita_upload(p_token text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.contracts c
                 where c.token = p_token and c.status in ('nao_enviado', 'enviado') and c.token_expira_em > now());
$$;
revoke all on function public.sophia_token_aceita_upload(text) from public;
grant execute on function public.sophia_token_aceita_upload(text) to anon, authenticated;

create or replace function public.sign_contract(
  p_token text,
  p_nome text,
  p_cpf text,
  p_telefone text,
  p_checklist jsonb,               -- {"Área externa": true, "Banheiros": true, ...}
  p_aceite boolean,
  p_aceite_lgpd boolean,
  p_assinatura_path text,          -- pendentes/<token>/<arquivo>.png (já enviado ao Storage)
  p_documento_path text default null,
  p_user_agent text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.contracts%rowtype;
  v_hdr json := nullif(current_setting('request.headers', true), '')::json;
  v_ip text := nullif(btrim(split_part(coalesce(v_hdr ->> 'x-forwarded-for', ''), ',', 1)), '');
  v_ua text := left(coalesce(v_hdr ->> 'user-agent', p_user_agent, ''), 300);
  v_nome text := btrim(coalesce(p_nome, ''));
  v_cpf text := regexp_replace(coalesce(p_cpf, ''), '\D', '', 'g');
  v_prefixo text;
  v_grupo jsonb;
  v_conf jsonb := '[]'::jsonb;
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

  -- todos os grupos do checklist da versão precisam estar marcados
  for v_grupo in select * from jsonb_array_elements(c.checklist_snapshot) loop
    if coalesce(p_checklist ->> (v_grupo ->> 'g'), 'false') <> 'true' then
      raise exception 'Confirme todos os grupos do checklist (falta: %).', v_grupo ->> 'g' using errcode = 'P0001';
    end if;
    v_conf := v_conf || jsonb_build_object('g', v_grupo ->> 'g', 'confirmado', true, 'itens', v_grupo -> 'items');
  end loop;

  -- arquivos precisam ter sido enviados com ESTE token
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

  v_hash := encode(sha256(convert_to(
    c.id::text || '|' || c.versao_numero || '|' || c.texto_snapshot || '|' || v_conf::text || '|' ||
    v_nome || '|' || v_cpf || '|' || p_assinatura_path || '|' || v_agora::text, 'UTF8')), 'hex');

  update public.contracts set
    status = 'assinado', nome_assinante = v_nome, cpf_assinante = v_cpf,
    telefone_assinante = nullif(btrim(p_telefone), ''), checklist_assinado = v_conf,
    aceite_termos = true, aceite_lgpd = true, assinatura_path = p_assinatura_path, documento_path = p_documento_path,
    ip = v_ip, user_agent = v_ua, assinado_em = v_agora, hash_documento = v_hash
  where id = c.id;

  -- completa a ficha do cliente (sem sobrescrever o que já existe)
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
-- 5. Storage: buckets privados
--    assinaturas: o cliente (anon) só ENVIA, com token válido; ninguém público lê.
--    contratos: PDFs finais; só a Edge Function (service_role) grava.
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('assinaturas', 'assinaturas', false, 5242880, array['image/png', 'image/jpeg', 'image/webp']),
  ('contratos',   'contratos',   false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists sophia_assinaturas_upload on storage.objects;
create policy sophia_assinaturas_upload on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'assinaturas'
    and name ~ '^pendentes/[0-9a-f]{64}/[A-Za-z0-9._-]{1,80}$'
    and public.sophia_token_aceita_upload(split_part(name, '/', 2))
  );

drop policy if exists sophia_contratos_staff_select on storage.objects;
create policy sophia_contratos_staff_select on storage.objects for select to authenticated
  using (bucket_id in ('assinaturas', 'contratos') and public.sophia_is_staff());
