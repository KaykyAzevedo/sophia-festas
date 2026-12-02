# API do back end — contrato para as telas (Fases 0 a 5)

Tudo é acessado pelo Supabase (PostgREST + Storage) com a chave **anon** pública; o **RLS** decide. Em JavaScript use `window.SophiaDB` (`js/supabase-client.js`, que já embrulha tudo abaixo). Se `SophiaDB.enabled === false` (sem `supabase-config.js`) os módulos novos **não existem**: teste `enabled` antes.

Legenda de papéis: **D** dona · **G** gerente · **O** operacional · **V** visitante (sem login, chave anon). "Gestão" = D + G.

- REST de tabela/view: `GET/POST/PATCH/DELETE {url}/rest/v1/<tabela>` (filtros `?col=eq.valor`, `select=`, `order=`).
- Função (RPC): `POST {url}/rest/v1/rpc/<função>` com corpo JSON `{ "p_arg": valor }`.
- Erros de regra de negócio vêm em português em `message` (código `P0001`); o cliente JS já devolve `error.friendly` pronto para mostrar. `PT429` = limite de pedidos; `42501` = sem permissão; `23505` = data já ocupada; `23503` = registro em uso; `23514` = dado inválido.

## 1. Matriz de permissões (tabelas)

| Tabela / view | V | O | G | D |
|---|---|---|---|---|
| `profiles` | – | só o próprio (leitura) | só o próprio (leitura) | tudo (gerencia usuários) |
| `configuracoes` | – | – | lê | lê e altera |
| `audit_log` | – | – | – | lê (imutável) |
| `bookings` | – | – (use `agenda_equipe()`) | lê, cria, edita (**não apaga**; colunas `client_id`, `lead_id`, `realizada_em`, `contrato_status` só pelas funções; `total` travado se já há cobranças) | tudo |
| `clients`, `leads` | – | – | lê, cria, edita (**não apaga**) | tudo |
| `contract_versions`, `contracts` | – | – | só lê (escrita por funções) | só lê (escrita por funções) |
| `payments` | – | – | **só lê** (escreve por `gerar_cobrancas`, `baixar_pagamento`, `editar_pagamento`, `cancelar_pagamento`, `adicionar_taxa_extra`) | tudo |
| `expenses`, views financeiras/dashboard | – | – | lê/cria/edita (despesa: não apaga) / lê | tudo / lê |
| `seguranca_eventos` | – | – | lê | lê |
| `inspections`, `inspection_items` | – | lê, cria (**só `em_andamento` e com `responsavel_id` = ele mesmo**), edita enquanto em andamento | lê/cria/edita (não apaga) | tudo |
| `maintenance_tickets` | – | lê, abre, edita até `em_andamento` (não encerra) | tudo | tudo |
| `house_items` | – | lê | tudo | tudo |
| `damages`, `maintenance_costs`, `house_item_valores` | – | – | tudo | tudo |
| `whatsapp_templates` | – | – | lê, **edita** (sem apagar) | lê, edita, cria |
| `whatsapp_log`, `whatsapp_optout`, `alertas_cancelamento` | – | – | **só lê** (escreve por funções) | **só lê** (escreve por funções) |

**Apagar** registros (bookings, clients, leads, expenses, damages, vistorias, chamados) é só da **dona**; o cliente JS avisa quando o servidor recusa (`remove()` devolve "Só a dona pode excluir reservas. Use Cancelar").

Storage (todos privados): `assinaturas` (V só **envia** com token; gestão lê; dona apaga, para LGPD), `contratos` (gestão lê; PDF gravado por Edge Function; dona apaga), `comprovantes` (gestão lê/envia; só dona apaga), `vistorias` (D, G, O leem/enviam; só gestão altera; só dona apaga). Caminhos obrigatórios nas políticas: `comprovantes/payments|despesas/<uuid>/<arquivo>` e `vistorias/inspections|chamados/<uuid>/<arquivo>` (letras, números, `.`, `_`, `-`; envio fora disso é recusado).

## 2. Tabelas e colunas

### `profiles` (0001/0002)
`id uuid` (= auth.users.id) · `email` · `nome` · `papel` (`dona`|`gerente`|`operacional`) · `ativo bool` · `criado_em`.

### `configuracoes` (0002)
`chave` (pk) · `valor jsonb` · `descricao` · `atualizado_em` · `atualizado_por`. Chaves: `sinal_percentual` (20), `saldo_dias_antes` (5), `taxa_limpeza` (150), `taxa_hora_excedente` (0 = a definir), `carne_parcelas_max` (6), `lead_max_por_hora_telefone` (3), `lead_max_por_hora_ip` (10), `lead_max_por_hora_total` (60).

### `audit_log` (0002)
`id` · `em` · `usuario_id` · `usuario_email` · `papel` · `tabela` · `registro_id` · `acao` (`INSERT`|`UPDATE`|`DELETE`) · `campos_alterados text[]` · `antes jsonb` · `depois jsonb`. Auditadas: profiles, bookings, configuracoes, clients, leads, contract_versions, contracts, payments, expenses, inspections, inspection_items, damages, maintenance_tickets, maintenance_costs. CPF e token aparecem mascarados.

### `bookings` (0001 + colunas novas)
Existentes: `id` · `data date` · `status` (`confirmada`|`pre`|`cancelada`) · `cliente` · `telefone` · `tipo_evento` · `horas_extras` · `total` · `opcionais jsonb` · `detalhes jsonb` (`start`, `end`, `guests`, `term`, `termCode`, `manual`, `optManual`; opcional `obs_operacional` aparece na agenda da equipe) · `obs` · `pagamento jsonb` · `criado_por` · `criado_em` · `atualizado_em`.
**Novas:** `client_id` (preenchido sozinho na criação pelo nome/telefone; pode enviar `client_id` explícito) · `lead_id` · `realizada_em timestamptz` (use `marcar_festa_realizada`) · `contrato_status` (`nao_enviado`|`enviado`|`assinado`, mantido por gatilho; **escrita direta é recusada**).
Uma reserva não cancelada por data (erro `23505`). Não apaga reserva com pagamentos (`payments` é `restrict`) nem com contrato assinado.

### `clients` (0003)
`id` · `nome` · `cpf` (só dígitos, validado, único) · `rg` · `telefone` · `telefone_digits` (gerada) · `email` · `cep` · `endereco` · `numero` · `complemento` · `bairro` · `cidade` · `uf` (2 letras) · `obs` · `consentimento_lgpd_em` · `anonimizado_em` · `criado_por` · `criado_em` · `atualizado_em`.
Ficha completa: `GET clients?id=eq.X&select=*,bookings(*,payments(*),contracts(id,status,assinado_em,pdf_path)),leads(*)` → `SophiaDB.clientes.ficha(id)`.

### `leads` (0003)
`id` · `nome` · `telefone` · `telefone_digits` · `email` · `data_evento` · `tipo_evento` · `convidados` · `mensagem` · `origem` (`site`|`whatsapp`|`instagram`|`indicacao`|`outro`) · `status` (`novo`|`orcamento_enviado`|`pre_reserva`|`confirmada`|`realizada`|`perdida`) · `motivo_perda` (**obrigatório** se `perdida`) · `consentimento_lgpd` · `utm jsonb` · `ip_hash` · `user_agent` · `client_id` · `booking_id` · `responsavel_id` · `ultimo_contato_em` · `criado_em` · `atualizado_em`.
O status acompanha a reserva sozinho: reserva → `confirmada` ⇒ lead `confirmada`; `realizada_em` ⇒ `realizada`; cancelada ⇒ `perdida` (motivo "Reserva cancelada").

### `contract_versions` (0004)
`id` · `numero` · `titulo` · `corpo text` (texto do termo; títulos `## ` e listas `- `) · `checklist jsonb` (`[{ "g": "Cozinha", "items": ["Geladeira", …] }, …]`; v1 = os 4 grupos de `js/contrato.js`) · `ativa` · `criado_por` · `criado_em`. Imutável; editar = `publicar_versao_contrato`.

### `contracts` (0004)
`id` · `booking_id` · `client_id` · `version_id` · `versao_numero` · `texto_snapshot` · `checklist_snapshot` · `status` (`nao_enviado`|`enviado`|`assinado`|`cancelado`) · `token` (64 hex; **segredo**, só vai ao cliente pelo link) · `token_expira_em` (30 dias) · `enviado_em` · `visualizado_em` · **assinatura:** `nome_assinante` · `cpf_assinante` · `telefone_assinante` · `checklist_assinado jsonb` · `aceite_termos` · `aceite_lgpd` · `reserva_snapshot jsonb` (data, tipo_evento, cliente, inicio, fim, convidados, total **congelados na assinatura**; entra no hash) · `anonimizado_em` · `assinatura_path` · `documento_path` · `ip` · `user_agent` · `assinado_em` (hora do servidor) · `hash_documento` · `pdf_path` · `criado_por` · `criado_em` · `atualizado_em`.
Um contrato não cancelado por reserva. **Assinado = imutável** (só `pdf_path` pode ser preenchido uma vez; a única outra mudança possível é a limpeza de dados pessoais feita por `anonimizar_cliente`, que preserva o hash). A versão ativa do texto é a **2** (8 horas); contratos criados antes e ainda não assinados continuam na v1 (6 horas, errada): **cancele e recrie** esses.

### `seguranca_eventos` (0010)
`id` · `tipo` (`lead_limite_telefone`|`lead_limite_ip`|`lead_limite_global`) · `janela` (blocos de 10 min) · `ocorrencias` · `em`. Gravada quando o formulário do site estoura um limite. `dashboard_resumo().alertas_seguranca` = `{ocorrencias, ultima, tipos}` das últimas 24 h. **Próximo passo recomendado: captcha (Cloudflare Turnstile)** no formulário, com a verificação do token numa Edge Function antes de chamar `criar_lead` (o teto global de 60/h pode ser usado por um atacante para travar o formulário; o limite é uma proteção, não uma solução).

### `payments` (0005) — cobranças
`id` · `booking_id` · `tipo` (`sinal`|`saldo`|`parcela`|`hora_excedente`|`taxa_limpeza`|`dano`|`outros`) · `numero`/`total_parcelas` (carnê) · `descricao` · `valor` · `vencimento` · `status` (`aberto`|`pago`|`cancelado`) · `pago_em` · `valor_pago` · `forma_pagamento` (`pix`|`dinheiro`|`cartao_credito`|`cartao_debito`|`transferencia`|`boleto`|`carne`|`outro`) · `comprovante_path` · `damage_id` · `obs` · `criado_*`.
**Atrasado não é gravado**: use a view `v_pagamentos` (`situacao`: `a_vencer`|`pago`|`atrasado`|`cancelado`, `dias_atraso`, `data_evento`, `cliente`, `booking_status`).

### `expenses` (0005) — despesas
`id` · `categoria` (`limpeza`|`manutencao`|`agua`|`luz`|`internet`|`impostos`|`outros`) · `descricao` · `valor` · `data` · `pago` · `forma_pagamento` · `fornecedor` · `comprovante_path` · `booking_id` · `criado_*`.

### Vistoria e manutenção (0006)
- `inspections`: `id` · `booking_id` · `tipo` (`entrada`|`saida`; uma de cada por reserva) · `status` (`em_andamento`|`concluida`) · `responsavel_id` · `iniciada_em` · `concluida_em` · `obs`.
- `inspection_items`: `id` · `inspection_id` · `grupo` · `item` · `situacao` (`pendente`|`ok`|`problema`|`nao_se_aplica`) · `descricao` · `fotos text[]` (caminhos no bucket `vistorias`) · `atualizado_em`. **`problema` exige `descricao` e ao menos 1 foto** (erro `23514`).
- `damages` (gestão): `id` · `booking_id` · `inspection_item_id` · `grupo` · `item` · `descricao` · `fotos` · `valor_conserto` · `status` (`registrado`|`cobrado`|`abonado`|`cancelado`) · `payment_id` · `motivo_abono`.
- `maintenance_tickets`: `id` · `titulo` · `descricao` · `local_item` · `house_item_id` · `booking_id` · `prioridade` (`baixa`|`media`|`alta`|`urgente`) · `status` (`aberto`|`em_andamento`|`concluido`|`cancelado`) · `responsavel_id` · `responsavel_nome` · `fotos` · `aberto_por` · `aberto_em` · `concluido_em`.
- `maintenance_costs` (gestão): `ticket_id` · `custo` · `expense_id` · `obs`.
- `house_items`: `id` · `grupo` · `nome` · `ativo` (itens do checklist). `house_item_valores` (gestão): `house_item_id` · `valor_reposicao`.

### WhatsApp e alertas (0009 — Fase 6)
- `whatsapp_templates`: `chave` (`sinal_pendente`|`saldo_a_vencer`|`pagamento_atrasado`|`contrato_para_assinar`|`vespera_festa`) · `nome` · `corpo` (variáveis `{{nome}} {{data_evento}} {{valor}} {{vencimento}} {{link_contrato}} {{endereco}} {{horario}}`) · `ativo` · `meta_template` · `meta_idioma` · `meta_params text[]` · `atualizado_em/por`. Edição: `PATCH whatsapp_templates?chave=eq.X`.
- `whatsapp_log` (fila e histórico): `id` · `dedupe_key` (único: 1 lembrete por motivo) · `template_chave` · `booking_id` · `payment_id` · `contract_id` · `telefone_digits` · `mensagem` · `canal` (`cloud_api`|`wa_me`) · `status` (`pendente`|`enviado`|`falhou`|`aguardando_envio_manual`|`enviado_manual`|`ignorado_optout`|`ignorado_sem_telefone`|`descartado`) · `wa_link` (link `wa.me` com a mensagem pronta) · `provider_message_id` · `erro` · `tentativas` · `criado_em` · `enviado_em` · `enviado_por`. **Fila manual** = `status = aguardando_envio_manual`.
- `whatsapp_optout`: `telefone_digits` (com 55) · `motivo` · `origem` (`manual`|`cliente_whatsapp`|`painel`) · `criado_em` · `criado_por`.
- `alertas_cancelamento` (tabela, preenchida pela Edge Function `payment-overdue-check`; não confundir com a view `v_alertas_cancelamento`): `id` · `booking_id` · `status` (`aberto`|`resolvido`|`dispensado`) · `motivo` · `dias_atraso` · `valor_em_atraso` · `total_ja_pago` · `aberto_em` · `resolvido_em/por` · `decisao` (`pagou`|`cancelar`|`manter`|`automatico`) · `obs`.
- Novas chaves em `configuracoes`: `wa_saldo_lembrar_dias_antes` ([3,0]), `wa_atrasado_intervalo_dias` (3), `wa_atrasado_max_avisos` (3), `wa_contrato_apos_dias` (2), `alerta_cancelamento_tolerancia_dias` (0).

## 3. Funções (RPC)

| Função (args) | Quem | Retorna / efeito |
|---|---|---|
| `booked_dates()` | V, todos | `date[]` das reservas **confirmadas** futuras (já usado pelo site) |
| `agenda_equipe(p_de date, p_ate date)` | D, G, O | linhas `{id, data, status, cliente (1º nome), tipo_evento, inicio, fim, convidados, obs_operacional}`; padrão: de hoje−7 a hoje+180. **Sem telefone, valor ou CPF** |
| `current_papel()` / `has_role(papeis…)` | logados | papel do usuário / booleano |
| `criar_lead(p_nome, p_telefone, p_email, p_data_evento, p_tipo_evento, p_convidados, p_mensagem, p_origem, p_consentimento, p_website, p_utm)` | **V** | `{ok:true}` ou, se um limite estourou, **`{ok:false, codigo:'limite', mensagem}`** (HTTP 200; `SophiaDB.leads.criar` já converte em erro). Valida tudo; `p_website` é a **armadilha anti-robô** (campo escondido; deve ir vazio); mesmo telefone em 10 min não duplica; limites: telefone (3/h e 6/dia), IP (10/h), total (60/h) — chaves em `configuracoes`. O IP usado é `cf-connecting-ip` › `x-real-ip` › **último** item de `x-forwarded-for` (o primeiro é do visitante e falsificável); guardado só como hash. Cada estouro vira evento em `seguranca_eventos` |
| `converter_lead_em_reserva(p_lead_id, p_data, p_status 'pre'\|'confirmada', p_total)` | gestão | `uuid` da reserva; liga cliente/lead; `23505` se a data estiver ocupada |
| `marcar_festa_realizada(p_booking_id)` | gestão | só reserva confirmada |
| `anonimizar_cliente(p_client_id)` | D | LGPD. Devolve `{ok, arquivos[{bucket,path}], mantido[]}`. **Limpa:** cliente, reservas (nome/telefone/obs/termo), leads do titular (por vínculo e por telefone), `whatsapp_log`, contratos assinados (nome, CPF, telefone, IP, user agent, caminhos de assinatura/documento/PDF e o nome no snapshot), contratos não assinados são cancelados, e o `audit_log` (valores antigos/novos). **Permanece, e por quê:** valores, datas, tipo e status de reservas e cobranças (obrigação fiscal/contábil); hash, versão, checklist e data/hora da assinatura (prova de existência sem identificar a pessoa); comprovantes de pagamento (fiscal; revisar à mão); opt-out do WhatsApp (continuar respeitando o pedido). Os **arquivos** em `arquivos` precisam ser apagados do Storage: `SophiaDB.clientes.anonimizar()` já faz isso |
| `criar_contrato(p_booking_id)` | gestão | `{id, token, expira_em}` (congela a versão ativa do texto) |
| `marcar_contrato_enviado(p_contract_id)` | gestão | status → `enviado` |
| `renovar_link_contrato(p_contract_id)` | gestão | novo `{id, token, expira_em}`; o link antigo morre |
| `cancelar_contrato(p_contract_id)` | gestão | só não assinado |
| `publicar_versao_contrato(p_corpo, p_checklist, p_titulo)` | D | `uuid` da nova versão ativa |
| `get_contract_by_token(p_token)` | **V** | `null` se inválido; senão `{status, expirado, assinado_em, codigo, versao, texto, checklist[{g,items}], nome_assinante, reserva{data, tipo_evento, cliente, inicio, fim, convidados, total}}`. Sem CPF/IP. **Depois de assinado, `reserva` vem do snapshot** (o que o cliente viu), mesmo que a reserva mude |
| `sign_contract(p_token, p_nome, p_cpf, p_telefone, p_checklist, p_aceite, p_aceite_lgpd, p_assinatura_path, p_documento_path, p_user_agent)` | **V** | `{ok, assinado_em, codigo "SF-XXXX-XXXX"}`. Exige nome completo, CPF válido, aceite + LGPD, **todos os grupos** do checklist `true`, imagem já enviada; grava IP, user agent e hora **do servidor** |
| `gerar_cobrancas(p_booking_id, p_parcelas=1, p_substituir=false)` | gestão | nº de cobranças. Sinal = 20 % (vence hoje); saldo = total − sinal com vencimento **data do evento − 5 dias** (ou N parcelas `parcela` mensais de carnê; a última absorve os centavos). Recusa se já houver cobranças (use `p_substituir`, só sem pagas) |
| `baixar_pagamento_parcial(p_id, p_valor, p_data, p_forma, p_comprovante, p_gerar_restante=true, p_venc)` | gestão | **atômica.** Valor ≥ devido não é aceito acima do devido. Se `p_valor` < devido e `p_gerar_restante`: a cobrança original passa a valer `p_valor` e fica `pago`, e nasce uma nova cobrança `aberta` (mesmo tipo/booking) com o restante, vencendo em `p_venc` (padrão: o vencimento original, ou hoje se já passou; `p_venc` no passado é recusado). Sem `p_gerar_restante`: baixa com `valor_pago` menor e registra a diferença em `obs`. Retorna `{pago_id, valor_pago, restante, restante_id}`. Cliente: `SophiaDB.financeiro.baixarParcial(id, {valor, data, forma, comprovante, gerarRestante, vencimento})` |
| `editar_pagamento(p_id, p_valor, p_vencimento, p_descricao)` | gestão | só cobrança aberta |
| `cancelar_pagamento(p_id, p_motivo)` | gestão | cobrança aberta → `cancelado` (dano volta para `registrado`) |
| `baixar_pagamento(p_id, p_valor_pago, p_forma, p_pago_em, p_comprovante_path, p_obs)` | gestão | marca pago |
| `estornar_pagamento(p_id)` | D | volta para aberto |
| `adicionar_taxa_extra(p_booking_id, p_tipo 'hora_excedente'\|'taxa_limpeza'\|'outros', p_valor, p_descricao, p_vencimento)` | gestão | `uuid`; `taxa_limpeza` sem valor usa a configuração (R$ 150) |
| `iniciar_vistoria(p_booking_id, p_tipo)` | D, G, O | `uuid` (cria com os itens do checklist ativo; se já existe, devolve a mesma) |
| `concluir_vistoria(p_inspection_id)` | D, G, O | exige nenhum item `pendente` |
| `reabrir_vistoria(p_inspection_id)` | gestão | volta a `em_andamento` |
| `gerar_danos_da_vistoria(p_booking_id)` | gestão | nº de danos criados: itens `problema` na saída que **não** eram problema na entrada |
| `cobrar_dano(p_damage_id, p_valor, p_vencimento)` | gestão | `uuid` do pagamento (tipo `dano`); dano → `cobrado` |
| `abonar_dano(p_damage_id, p_motivo)` | gestão | dano → `abonado` |
| `concluir_chamado(p_ticket_id, p_custo, p_lancar_despesa)` | gestão | encerra; guarda custo; opcionalmente lança despesa `manutencao` |
| `whatsapp_marcar_enviado(p_log_id)` | gestão | item da fila manual → `enviado_manual` (depois de abrir o `wa_link` e mandar) |
| `whatsapp_descartar(p_log_id)` | gestão | item da fila manual → `descartado` (ex.: já pagou) |
| `whatsapp_registrar_optout(p_telefone, p_motivo)` | gestão | cliente pediu para parar; aceita com/sem DDI (acrescenta 55) |
| `whatsapp_remover_optout(p_telefone)` | **só D** | reativa os avisos do telefone |
| `alerta_cancelamento_decidir(p_id, p_decisao 'pagou'\|'cancelar'\|'manter', p_obs)` | gestão | `manter` → alerta `dispensado`; demais → `resolvido`. **Não cancela a reserva**: cancelar é um update normal em `bookings.status` |
| `whatsapp_reservar_envio(…)` | **só service_role** (Edge Functions) | reserva atômica do lembrete; `null` se já tratado (tenta de novo falhas até 3 vezes) |
| `dashboard_resumo()` | gestão | JSON: `proximas_festas[]`, `pagamentos_vencendo[]`, `pagamentos_atrasados{qtde,valor}`, `alertas_cancelamento`, `leads_parados[]` (novo/orçamento sem mexer há 2 dias), `leads_novos`, `chamados_abertos{total,urgentes}`, `financeiro{…}` |

## 4. Views (somente leitura; gestão vê dados, operacional vê vazio)

`v_pagamentos` · `v_alertas_cancelamento` (reserva ativa com cobrança de sinal/saldo/parcela vencida: `booking_id, data_evento, cliente, telefone, dias_atraso, valor_em_atraso, total_ja_pago` — **só alerta; cancelar é decisão humana**) · `v_fluxo_caixa` (`mes, entradas, saidas, saldo, a_receber`) · `v_resumo_financeiro` (`a_receber, atrasado, vence_7_dias, recebido_mes, despesas_mes`) · `v_faturamento_mensal` (`mes, festas, faturamento_contratado, recebido, despesas, lucro_caixa, lucro_competencia`) · `v_ocupacao_mensal` (`mes, dias_no_mes, dias_ocupados, taxa_ocupacao`) · `v_ticket_medio` (`mes, festas, ticket_medio, total`) · `v_inadimplencia` (1 linha: `valor_atrasado, cobrancas_atrasadas, clientes_inadimplentes, valor_vencido_total, taxa_inadimplencia`) · `v_origem_leads` (`origem, leads, convertidos, perdidos, taxa_conversao`) · `v_funil_leads` (`status, leads`, 6 etapas) · `v_motivos_perda` · `v_datas_procuradas` (`data_evento, procuras, ocupada`) · `v_festas_proximas` · `v_vistoria_comparacao` (`booking_id, grupo, item, situacao_entrada/saida, descricao_*, fotos_*, novo_problema`; sem valores, acessível ao operacional).

Definições: faturamento contratado = soma de `bookings.total` das **confirmadas** no mês do evento; recebido/despesas/lucro_caixa = regime de caixa (`payments.pago_em`, `expenses.data`); ocupação = dias com confirmada ÷ dias do mês; inadimplência = valor atrasado ÷ valor já vencido (sem canceladas). **Exportar CSV:** `SophiaDB.baixarCSV("faturamento", await SophiaDB.dashboard.faturamentoMensal())`.

## 5. Storage — caminhos e como usar

| Bucket | Caminho | Quem envia | Observação |
|---|---|---|---|
| `assinaturas` | `pendentes/<token>/<arquivo>` (png/jpg/webp ≤ 5 MB) | **V**, só com token de contrato válido, 1 envio por nome (sem sobrescrever) | passe o **caminho devolvido** em `p_assinatura_path` / `p_documento_path` |
| `contratos` | `<contract_id>/contrato.pdf` | Edge Function (service_role) | depois grave `contracts.pdf_path` |
| `comprovantes` | `payments/<payment_id>/<arquivo>` | gestão | grave o caminho em `payments.comprovante_path` |
| `vistorias` | `inspections/<id>/…` e `chamados/<id>/…` | D, G, O | grave em `inspection_items.fotos[]` / `maintenance_tickets.fotos[]` |

Para exibir: `SophiaDB.signedUrl(bucket, caminho, segundos)` (link temporário; os buckets não são públicos).

## 6. Fluxos de ponta a ponta

**Orçamento do site → reserva:** formulário chama `SophiaDB.leads.criar({nome, telefone, dataEvento, tipoEvento, convidados, mensagem, consentimento, website: campoEscondido})` (e abre o WhatsApp) → painel lista `leads.listar('novo')` → `leads.converter(id, {data, status:'pre', total})` → reserva `pre` ligada ao cliente.

**Contrato:** gestão `contratos.criar(bookingId)` → `contratos.linkAssinatura(token)` (ajuste o nome da página) → envia pelo WhatsApp e `marcarEnviado` → cliente abre a página pública: `contratos.porToken(token)` mostra `texto` e `checklist` (4 caixas, uma por grupo) → desenha a assinatura (canvas → PNG) → `contratos.enviarAssinatura(token, blob)` devolve o caminho → `contratos.assinar({token, nome, cpf, telefone, checklist:{"Área externa":true,…}, aceite:true, aceiteLgpd:true, assinaturaPath})` → mostra o `codigo`. Assinou: reserva fica `contrato_status='assinado'` e o contrato não muda mais.

**Cobrança:** `financeiro.gerarCobrancas(bookingId, 1)` (ou carnê `3`) → `financeiro.pagamentos({booking})` → `financeiro.baixar(id, {forma:'pix'})` (com `comprovante` opcional). Reserva com cobrança vencida aparece em `financeiro.alertasCancelamento()`; a dona decide cancelar (`update` em `bookings`).

**Vistoria → dano → cobrança:** equipe `vistoria.iniciar(bookingId,'entrada')`, marca itens (`marcarItem`; problema exige foto: `vistoria.foto(file, inspectionId)` → caminho), `concluir`; depois a saída. Gestão: `gerarDanos(bookingId)` → `cobrarDano(id, valor)` → vira `payments` (tipo `dano`).

**Fila manual de lembretes (sem custo, sem API):** `SophiaDB.whatsapp.fila()` lista os itens → a tela abre `wa_link` (`window.open`) → depois de mandar, `whatsapp.marcarEnviado(id)`; se não vale mais, `whatsapp.descartar(id)`. O histórico é `whatsapp.historico({booking})`. Pedido para parar: `whatsapp.registrarOptout(tel, motivo)`; só a dona reativa (`removerOptout`).

**Alerta de cancelamento:** `SophiaDB.alertas.abertos()` → botões "Pagou" / "Manter" / "Cancelar" chamam `alertas.decidir(id, decisao, obs)`; para "Cancelar" a tela também faz o cancelamento normal da reserva (`update` de `bookings.status='cancelada'`).

## 7. Notas para as telas

- **Operacional:** use `SophiaDB.agendaEquipe()` (não `list()`), `vistoria.*` e `manutencao.*`. `SophiaDB.isAdmin()` agora é verdadeiro só para dona/gerente (ativos); `SophiaDB.perfil.papel()` devolve o papel exato para montar o menu.
- **Dona:** `perfil.listar()/alterar(id,{papel,ativo})`, `config.listar()/salvar()`, `auditoria.listar({tabela, registro})`.
- Datas vão como `YYYY-MM-DD`; valores como número (reais, 2 casas).
- Nunca mostre o `token` do contrato em tela comum: ele só deve aparecer dentro do link de assinatura.
- Reserva antiga criada pela agenda atual continua funcionando: o banco liga o cliente sozinho. A agenda **não** deve gravar `contrato_status`, `client_id`, `lead_id`, `realizada_em` (use as funções).
- Qualquer função/tabela nova nas próximas fases: rodar a `0008_endurecimento.sql` de novo e incluir a função na lista de `tests/23_seguranca_geral.sql` se ela for chamável por usuários.
