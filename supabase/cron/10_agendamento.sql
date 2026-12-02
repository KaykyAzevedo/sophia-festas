-- =====================================================================
-- cron/10_agendamento — agenda as Edge Functions com pg_cron + pg_net
--
-- ANTES de rodar:
--   1. Painel Supabase > Database > Extensions: ligue "pg_cron" e "pg_net".
--   2. Faça o deploy das functions (ver supabase/functions/README.md) e defina o segredo CRON_SECRET nelas.
--   3. Guarde os 2 valores abaixo no Vault (UMA vez; troque os textos entre aspas):
--
--        select vault.create_secret('https://SEU-PROJETO.supabase.co/functions/v1', 'sophia_functions_url');
--        select vault.create_secret('O-MESMO-VALOR-DO-CRON_SECRET', 'sophia_cron_secret');
--        select vault.create_secret('SUA-CHAVE-ANON-PUBLICA', 'sophia_anon_key');  -- o gateway das functions exige um JWT; a chave anon basta (o segredo do cron e quem autoriza)
--
--      (para trocar depois: select vault.update_secret(id, 'novo valor') from vault.secrets where name = '...';)
--   O segredo NUNCA fica neste arquivo nem no Git.
--
-- Horários: o Supabase roda em UTC; o Brasil (São Paulo) é UTC-3 o ano todo (sem horário de verão).
--   08:30 BRT = 11:30 UTC -> payment-overdue-check
--   09:00 BRT = 12:00 UTC -> whatsapp-reminders
--   a cada 10 min         -> generate-contract-pdf (rede de segurança: gera PDF de contrato assinado que ficou sem)
--
-- Idempotente: pode rodar de novo (troca o agendamento existente).
-- =====================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Chama uma function com o segredo do Vault. Só o dono do banco/cron executa.
create or replace function public.sophia_chamar_function(p_nome text, p_corpo jsonb default '{}'::jsonb)
returns bigint
language plpgsql
security definer
set search_path = public, vault, net
as $$
declare
  v_url text;
  v_segredo text;
  v_anon text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'sophia_functions_url';
  select decrypted_secret into v_segredo from vault.decrypted_secrets where name = 'sophia_cron_secret';
  select decrypted_secret into v_anon from vault.decrypted_secrets where name = 'sophia_anon_key';
  if v_url is null or v_segredo is null or v_anon is null then
    raise exception 'Vault sem sophia_functions_url / sophia_cron_secret / sophia_anon_key (veja o topo de cron/10_agendamento.sql).';
  end if;
  return net.http_post(
    url := rtrim(v_url, '/') || '/' || p_nome,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_segredo, 'Authorization', 'Bearer ' || v_anon),
    body := p_corpo,
    timeout_milliseconds := 55000
  );
end;
$$;
revoke all on function public.sophia_chamar_function(text, jsonb) from public, anon, authenticated;

-- (re)agenda os jobs
do $$
declare r record;
begin
  for r in select jobid from cron.job where jobname in ('sophia-payment-overdue-check', 'sophia-whatsapp-reminders', 'sophia-contract-pdf-pendentes') loop
    perform cron.unschedule(r.jobid);
  end loop;
end $$;

select cron.schedule('sophia-payment-overdue-check', '30 11 * * *',
  $$select public.sophia_chamar_function('payment-overdue-check')$$);
select cron.schedule('sophia-whatsapp-reminders', '0 12 * * *',
  $$select public.sophia_chamar_function('whatsapp-reminders')$$);
select cron.schedule('sophia-contract-pdf-pendentes', '*/10 * * * *',
  $$select public.sophia_chamar_function('generate-contract-pdf', '{"pendentes": true}'::jsonb)$$);

-- conferir: select jobname, schedule, active from cron.job where jobname like 'sophia-%';
-- histórico: select * from cron.job_run_details order by start_time desc limit 20;
-- respostas HTTP: select id, status_code, left(content, 200) from net._http_response order by created desc limit 20;
-- pausar um job: select cron.unschedule('sophia-whatsapp-reminders');
