-- =====================================================================
-- 0009_whatsapp_alertas — Fase 6 (base das Edge Functions de lembretes)
--   whatsapp_templates  modelos de mensagem editáveis (dona/gerente)
--   whatsapp_optout     quem pediu para parar de receber (só a dona reativa)
--   whatsapp_log        registro de cada envio (e fila do modo "link wa.me")
--   alertas_cancelamento alerta de reserva com cobrança vencida (nada cancela sozinho)
--   + funções de apoio (reservar envio, marcar enviado, opt-out, decidir alerta)
-- Idempotente. Rode depois da 0008 (e a 0008 de novo no fim não quebra nada).
-- Autoria: Pulsar (Edge Functions); incorporada às migrações pelo Alicerce.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Modelos de mensagem (editáveis no painel)
--    Variáveis aceitas no corpo: {{nome}} {{data_evento}} {{valor}} {{vencimento}}
--    {{link_contrato}} {{endereco}} {{horario}}
--    meta_template/meta_params: só para a API oficial (Cloud API), que exige modelo aprovado
--    pela Meta; meta_params é a lista ORDENADA das variáveis que entram como {{1}}, {{2}}...
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_templates (
  chave          text primary key
                 check (chave in ('sinal_pendente', 'saldo_a_vencer', 'pagamento_atrasado', 'contrato_para_assinar', 'vespera_festa')),
  nome           text not null,
  corpo          text not null check (length(btrim(corpo)) > 0 and length(corpo) <= 1000),
  ativo          boolean not null default true,
  meta_template  text,
  meta_idioma    text not null default 'pt_BR',
  meta_params    text[] not null default '{}',
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid references auth.users (id) on delete set null
);
comment on table public.whatsapp_templates is 'Modelos das mensagens automáticas de WhatsApp. Editáveis por dona e gerente.';

insert into public.whatsapp_templates (chave, nome, corpo, meta_params) values
  ('sinal_pendente', 'Sinal pendente',
   E'Olá, {{nome}}! Aqui é da Sophia Festas. Para garantir a data {{data_evento}} falta o sinal de {{valor}}, com vencimento em {{vencimento}}. Qualquer dúvida é só responder aqui. Para não receber mais avisos, responda PARAR.',
   array['nome', 'data_evento', 'valor', 'vencimento']),
  ('saldo_a_vencer', 'Saldo a vencer',
   E'Olá, {{nome}}! Lembrete da Sophia Festas: o valor de {{valor}} da sua festa de {{data_evento}} vence em {{vencimento}}. Se não for quitado no prazo a locação é cancelada e o sinal não é devolvido. Para não receber mais avisos, responda PARAR.',
   array['nome', 'valor', 'data_evento', 'vencimento']),
  ('pagamento_atrasado', 'Pagamento atrasado',
   E'Olá, {{nome}}! Identificamos que o pagamento de {{valor}} (vencimento {{vencimento}}) da festa de {{data_evento}} ainda não consta como pago. Se já pagou, envie o comprovante por aqui. Para não receber mais avisos, responda PARAR.',
   array['nome', 'valor', 'vencimento', 'data_evento']),
  ('contrato_para_assinar', 'Contrato para assinar',
   E'Olá, {{nome}}! O termo de locação da sua festa de {{data_evento}} está esperando a sua assinatura: {{link_contrato}} . Leva 2 minutos, direto pelo celular. Para não receber mais avisos, responda PARAR.',
   array['nome', 'data_evento', 'link_contrato']),
  ('vespera_festa', 'Véspera da festa',
   E'Olá, {{nome}}! Amanhã é a sua festa na Sophia Festas ({{data_evento}}, {{horario}}). Endereço: {{endereco}}. Qualquer imprevisto, é só responder aqui. Bom evento! Para não receber mais avisos, responda PARAR.',
   array['nome', 'data_evento', 'horario', 'endereco'])
on conflict (chave) do nothing;

-- ---------------------------------------------------------------------
-- 2. Opt-out (quem pediu para parar)
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_optout (
  telefone_digits text primary key check (telefone_digits ~ '^[0-9]{10,15}$'),
  motivo          text,
  origem          text not null default 'manual' check (origem in ('manual', 'cliente_whatsapp', 'painel')),
  criado_em       timestamptz not null default now(),
  criado_por      uuid references auth.users (id) on delete set null
);
comment on table public.whatsapp_optout is 'Telefones (só dígitos, com DDI 55) que não devem receber mensagens automáticas.';

-- ---------------------------------------------------------------------
-- 3. Log de envios (e fila do modo wa.me)
--    dedupe_key garante "no máximo uma vez" por lembrete.
-- ---------------------------------------------------------------------
create table if not exists public.whatsapp_log (
  id                  uuid primary key default gen_random_uuid(),
  dedupe_key          text not null unique,
  template_chave      text not null references public.whatsapp_templates (chave),
  booking_id          uuid references public.bookings (id) on delete set null,
  payment_id          uuid references public.payments (id) on delete set null,
  contract_id         uuid references public.contracts (id) on delete set null,
  telefone_digits     text,
  mensagem            text,                    -- texto enviado (o token do contrato fica mascarado)
  canal               text not null check (canal in ('cloud_api', 'wa_me')),
  status              text not null default 'pendente'
                      check (status in ('pendente', 'enviado', 'falhou', 'aguardando_envio_manual', 'enviado_manual',
                                        'ignorado_optout', 'ignorado_sem_telefone', 'descartado')),
  wa_link             text,                    -- link wa.me com a mensagem pronta (modo manual)
  provider_message_id text,
  erro                text,
  tentativas          integer not null default 1,
  criado_em           timestamptz not null default now(),
  enviado_em          timestamptz,
  enviado_por         uuid references auth.users (id) on delete set null
);
comment on table public.whatsapp_log is 'Cada lembrete de WhatsApp. Contém telefone e nome de cliente: só dona e gerente leem.';
create index if not exists whatsapp_log_booking_idx on public.whatsapp_log (booking_id);
create index if not exists whatsapp_log_fila_idx on public.whatsapp_log (criado_em) where status = 'aguardando_envio_manual';

-- ---------------------------------------------------------------------
-- 4. Alertas de cancelamento (a dona decide; NADA é cancelado automaticamente)
-- ---------------------------------------------------------------------
create table if not exists public.alertas_cancelamento (
  id               uuid primary key default gen_random_uuid(),
  booking_id       uuid not null references public.bookings (id) on delete cascade,
  status           text not null default 'aberto' check (status in ('aberto', 'resolvido', 'dispensado')),
  motivo           text not null default 'pagamento_vencido',
  dias_atraso      integer not null default 0,
  valor_em_atraso  numeric(12, 2) not null default 0,
  total_ja_pago    numeric(12, 2) not null default 0,
  aberto_em        timestamptz not null default now(),
  atualizado_em    timestamptz not null default now(),
  resolvido_em     timestamptz,
  resolvido_por    uuid references auth.users (id) on delete set null,
  decisao          text check (decisao is null or decisao in ('pagou', 'cancelar', 'manter', 'automatico')),
  obs              text
);
comment on table public.alertas_cancelamento is 'Reserva com cobrança vencida. Criado/atualizado pela function payment-overdue-check; a dona decide.';
create unique index if not exists alertas_cancelamento_um_aberto on public.alertas_cancelamento (booking_id) where status = 'aberto';

-- ---------------------------------------------------------------------
-- 5. RLS: dona e gerente leem; escrita só por funções (e service_role das Edge Functions)
-- ---------------------------------------------------------------------
alter table public.whatsapp_templates   enable row level security;
alter table public.whatsapp_optout      enable row level security;
alter table public.whatsapp_log         enable row level security;
alter table public.alertas_cancelamento enable row level security;

revoke all on public.whatsapp_templates, public.whatsapp_optout, public.whatsapp_log, public.alertas_cancelamento from anon, public;
revoke all on public.whatsapp_templates, public.whatsapp_optout, public.whatsapp_log, public.alertas_cancelamento from authenticated;
grant select on public.whatsapp_optout, public.whatsapp_log, public.alertas_cancelamento to authenticated;
grant select, insert, update on public.whatsapp_templates to authenticated;     -- sem delete: modelo não se apaga, desativa
-- a Edge Function usa service_role (ignora RLS, mas precisa do GRANT)
grant select, insert, update, delete on public.whatsapp_templates, public.whatsapp_optout, public.whatsapp_log,
  public.alertas_cancelamento to service_role;

drop policy if exists wa_templates_staff_select on public.whatsapp_templates;
create policy wa_templates_staff_select on public.whatsapp_templates for select to authenticated using (public.sophia_is_staff());
drop policy if exists wa_templates_staff_update on public.whatsapp_templates;
create policy wa_templates_staff_update on public.whatsapp_templates for update to authenticated
  using (public.sophia_is_staff()) with check (public.sophia_is_staff());
drop policy if exists wa_templates_dona_insert on public.whatsapp_templates;
create policy wa_templates_dona_insert on public.whatsapp_templates for insert to authenticated with check (public.sophia_is_dona());

drop policy if exists wa_optout_staff_select on public.whatsapp_optout;
create policy wa_optout_staff_select on public.whatsapp_optout for select to authenticated using (public.sophia_is_staff());
drop policy if exists wa_log_staff_select on public.whatsapp_log;
create policy wa_log_staff_select on public.whatsapp_log for select to authenticated using (public.sophia_is_staff());
drop policy if exists alertas_staff_select on public.alertas_cancelamento;
create policy alertas_staff_select on public.alertas_cancelamento for select to authenticated using (public.sophia_is_staff());

-- quem editou e quando
create or replace function public.sophia_wa_templates_touch()
returns trigger language plpgsql as $$
begin
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end;
$$;
drop trigger if exists wa_templates_touch on public.whatsapp_templates;
create trigger wa_templates_touch before update on public.whatsapp_templates
  for each row execute function public.sophia_wa_templates_touch();

select public.sophia_audit_attach('public.whatsapp_templates');
select public.sophia_audit_attach('public.alertas_cancelamento');

-- ---------------------------------------------------------------------
-- 6. Funções (service_role = Edge Functions; authenticated = painel)
-- ---------------------------------------------------------------------

-- Reserva o envio de forma atômica. Devolve o id do log, ou null se esse lembrete já foi tratado.
-- Uma falha anterior pode ser tentada de novo (até 3 vezes).
create or replace function public.whatsapp_reservar_envio(
  p_dedupe_key text, p_template text, p_canal text,
  p_booking_id uuid, p_payment_id uuid, p_contract_id uuid, p_telefone text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare v_id uuid;
begin
  insert into public.whatsapp_log (dedupe_key, template_chave, canal, booking_id, payment_id, contract_id, telefone_digits)
  values (p_dedupe_key, p_template, p_canal, p_booking_id, p_payment_id, p_contract_id, p_telefone)
  on conflict (dedupe_key) do update
     set status = 'pendente', tentativas = public.whatsapp_log.tentativas + 1, erro = null, canal = excluded.canal
   where public.whatsapp_log.status = 'falhou' and public.whatsapp_log.tentativas < 3
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.whatsapp_reservar_envio(text, text, text, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.whatsapp_reservar_envio(text, text, text, uuid, uuid, uuid, text) to service_role;

-- Painel: depois de abrir o wa.me e mandar a mensagem, marca como enviada
create or replace function public.whatsapp_marcar_enviado(p_log_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.whatsapp_log set status = 'enviado_manual', enviado_em = now(), enviado_por = auth.uid()
   where id = p_log_id and status = 'aguardando_envio_manual';
  if not found then raise exception 'Lembrete não encontrado ou já tratado.'; end if;
end;
$$;

-- Painel: descarta um lembrete da fila manual (ex.: cliente já pagou por fora)
create or replace function public.whatsapp_descartar(p_log_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  update public.whatsapp_log set status = 'descartado', enviado_por = auth.uid()
   where id = p_log_id and status = 'aguardando_envio_manual';
  if not found then raise exception 'Lembrete não encontrado ou já tratado.'; end if;
end;
$$;

-- Painel: registrar/retirar opt-out (cliente pediu por telefone, por exemplo)
create or replace function public.whatsapp_registrar_optout(p_telefone text, p_motivo text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if length(v) in (10, 11) then v := '55' || v; end if;
  if v !~ '^[0-9]{10,15}$' then raise exception 'Telefone inválido.'; end if;
  insert into public.whatsapp_optout (telefone_digits, motivo, origem, criado_por)
  values (v, p_motivo, 'painel', auth.uid())
  on conflict (telefone_digits) do update set motivo = coalesce(excluded.motivo, public.whatsapp_optout.motivo);
end;
$$;

create or replace function public.whatsapp_remover_optout(p_telefone text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare v text := regexp_replace(coalesce(p_telefone, ''), '\D', '', 'g');
begin
  if not public.sophia_is_dona() then raise exception 'Só a dona reativa os avisos de um telefone.' using errcode = '42501'; end if;
  if length(v) in (10, 11) then v := '55' || v; end if;
  delete from public.whatsapp_optout where telefone_digits = v;
end;
$$;

-- Painel: a dona/gerente decide sobre o alerta. 'cancelar' NÃO cancela a reserva: só registra a decisão;
-- quem cancela é a ação normal de cancelar reserva na agenda.
create or replace function public.alerta_cancelamento_decidir(p_id uuid, p_decisao text, p_obs text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_decisao not in ('pagou', 'cancelar', 'manter') then raise exception 'Decisão inválida.'; end if;
  update public.alertas_cancelamento
     set status = case when p_decisao = 'manter' then 'dispensado' else 'resolvido' end,
         decisao = p_decisao, obs = p_obs, resolvido_em = now(), resolvido_por = auth.uid(), atualizado_em = now()
   where id = p_id and status = 'aberto';
  if not found then raise exception 'Alerta não encontrado ou já tratado.'; end if;
end;
$$;

revoke all on function public.whatsapp_marcar_enviado(uuid), public.whatsapp_descartar(uuid),
  public.whatsapp_registrar_optout(text, text), public.whatsapp_remover_optout(text),
  public.alerta_cancelamento_decidir(uuid, text, text) from public, anon;
grant execute on function public.whatsapp_marcar_enviado(uuid), public.whatsapp_descartar(uuid),
  public.whatsapp_registrar_optout(text, text), public.whatsapp_remover_optout(text),
  public.alerta_cancelamento_decidir(uuid, text, text) to authenticated;

-- gatilhos/funções internas sem acesso direto
revoke execute on function public.sophia_wa_templates_touch() from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 7. Configurações novas (só entram se não existirem)
-- ---------------------------------------------------------------------
insert into public.configuracoes (chave, valor, descricao) values
  ('wa_saldo_lembrar_dias_antes', '[3, 0]', 'Dias antes do vencimento em que o lembrete de saldo/parcela é enviado'),
  ('wa_atrasado_intervalo_dias',  '3',      'De quantos em quantos dias repetir o aviso de atraso'),
  ('wa_atrasado_max_avisos',      '3',      'Máximo de avisos de atraso por cobrança'),
  ('wa_contrato_apos_dias',       '2',      'Dias após o envio do contrato sem assinatura para lembrar'),
  ('alerta_cancelamento_tolerancia_dias', '0', 'Dias de atraso tolerados antes de abrir o alerta de cancelamento')
on conflict (chave) do nothing;
