-- =====================================================================
-- 0011_baixa_parcial — baixa de pagamento parcial, atômica
--   Baixa o que foi pago e, se faltou, cria a cobrança do restante na MESMA transação.
-- Idempotente. Rode depois da 0010 (e a 0008 de novo no fim, por rotina).
-- =====================================================================
create or replace function public.baixar_pagamento_parcial(
  p_id uuid, p_valor numeric, p_data date default null, p_forma text default 'pix',
  p_comprovante text default null, p_gerar_restante boolean default true, p_venc date default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.payments%rowtype;
  v_hoje date := public.sophia_hoje();
  v_resta numeric(12, 2);
  v_novo uuid;
begin
  if not public.sophia_is_staff() then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  if p_valor is null or p_valor <= 0 then raise exception 'Informe o valor pago.'; end if;

  select * into p from public.payments where id = p_id and status = 'aberto' for update;
  if not found then raise exception 'Cobrança não encontrada ou já baixada/cancelada.'; end if;
  if p_valor > p.valor then raise exception 'O valor pago (%) é maior que o devido (%).', p_valor, p.valor; end if;
  v_resta := round(p.valor - p_valor, 2);

  if v_resta > 0 and p_gerar_restante then
    if coalesce(p_venc, p.vencimento) < v_hoje and p_venc is not null then
      raise exception 'O vencimento do restante não pode estar no passado.';
    end if;
    -- a cobrança original passa a valer só o que foi pago; o restante vira uma nova cobrança
    update public.payments set valor = p_valor, status = 'pago', valor_pago = p_valor,
           pago_em = coalesce(p_data, v_hoje), forma_pagamento = p_forma,
           comprovante_path = coalesce(p_comprovante, comprovante_path),
           obs = coalesce(obs || ' | ', '') || 'Pagamento parcial; restante em nova cobrança'
     where id = p.id;
    insert into public.payments (booking_id, tipo, numero, total_parcelas, descricao, valor, vencimento, forma_pagamento, damage_id)
    values (p.booking_id, p.tipo, p.numero, p.total_parcelas,
            'Restante de: ' || coalesce(p.descricao, p.tipo), v_resta, coalesce(p_venc, greatest(p.vencimento, v_hoje)),
            p.forma_pagamento, p.damage_id)
    returning id into v_novo;
  else
    update public.payments set status = 'pago', valor_pago = p_valor,
           pago_em = coalesce(p_data, v_hoje), forma_pagamento = p_forma,
           comprovante_path = coalesce(p_comprovante, comprovante_path),
           obs = case when v_resta > 0 then coalesce(obs || ' | ', '') || 'Baixa parcial sem restante: faltaram ' || v_resta else obs end
     where id = p.id;
  end if;

  return jsonb_build_object('pago_id', p.id, 'valor_pago', p_valor, 'restante', v_resta, 'restante_id', v_novo);
end;
$$;
revoke all on function public.baixar_pagamento_parcial(uuid, numeric, date, text, text, boolean, date) from public, anon;
grant execute on function public.baixar_pagamento_parcial(uuid, numeric, date, text, text, boolean, date) to authenticated;
