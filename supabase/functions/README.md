# Edge Functions — Sophia Festas

Código Deno/TypeScript que roda **no servidor do Supabase** (nunca no site). É aqui, e só aqui, que ficam a chave `service_role` e os tokens do WhatsApp.

| Function | O que faz | Quem chama | JWT |
|---|---|---|---|
| `generate-contract-pdf` | Gera o PDF do contrato **assinado** (texto da versão assinada, checklist marcado, assinatura desenhada, nome, CPF, data/hora de Brasília, IP, código SF-XXXX-XXXX) e guarda no bucket privado `contratos`; grava `contracts.pdf_path` | Equipe (`contract_id`), página de assinatura (`token`), cron (`pendentes`) | ligado |
| `whatsapp-reminders` | Lembretes: sinal pendente, saldo a vencer, atrasado, contrato para assinar, véspera da festa. Modelos editáveis, log, opt-out, provedor trocável | pg_cron (09:00 Brasília) ou equipe | ligado (+ `x-cron-secret`) |
| `payment-overdue-check` | Abre/atualiza/fecha **alertas de cancelamento** (`alertas_cancelamento`). Não cancela nada | pg_cron (08:30 Brasília) ou equipe | ligado (+ `x-cron-secret`) |
| `whatsapp-webhook` | Recebe respostas dos clientes na API oficial; "PARAR" vira opt-out | Meta (WhatsApp) | **desligado** (`--no-verify-jwt`), valida assinatura HMAC |

Código comum em `_shared/` (`util.ts`: cliente admin, autenticação, datas, telefone; `whatsapp-provider.ts`: interface do provedor).

## Ordem para colocar no ar

1. Migrações `supabase/migrations/0001…0008` aplicadas (Alicerce).
2. **Tabelas das functions:** rode `supabase/migrations/0009_whatsapp_alertas.sql` no SQL Editor (idempotente; o antigo `cron/00_…` virou ponteiro). Ela cria `whatsapp_templates`, `whatsapp_optout`, `whatsapp_log`, `alertas_cancelamento` + RLS + funções do painel. Depois rode a `0008_endurecimento.sql` de novo, por rotina.
3. Instale a CLI e ligue ao projeto:
   ```bash
   npm i -g supabase            # ou: npx supabase ...
   supabase login
   supabase link --project-ref SEU_PROJECT_REF
   ```
4. Defina os **segredos** (próxima seção).
5. Deploy:
   ```bash
   supabase functions deploy generate-contract-pdf
   supabase functions deploy whatsapp-reminders
   supabase functions deploy payment-overdue-check
   supabase functions deploy whatsapp-webhook --no-verify-jwt     # só se usar a API oficial
   ```
6. Agendamento: guarde `sophia_functions_url` e `sophia_cron_secret` no Vault e rode `supabase/cron/10_agendamento.sql` (instruções no topo do arquivo).
7. Teste (seção "Como testar").

## Segredos e variáveis de ambiente

`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` **já são injetados** pelo Supabase nas functions: não precisa definir. A `service_role` nunca vai para o site, nem para o Git, nem para `js/supabase-config.js`.

Defina os demais com `supabase secrets set NOME=valor` (ou Painel > Edge Functions > Secrets):

| Segredo | Obrigatório? | Para quê |
|---|---|---|
| `CRON_SECRET` | **sim** | Senha longa (≥ 32 caracteres aleatórios) que o pg_cron manda no cabeçalho `x-cron-secret`. O **mesmo** valor vai no Vault (`sophia_cron_secret`). Gere com `openssl rand -hex 32` |
| `WHATSAPP_PROVIDER` | não | `wa_me` (padrão, grátis) ou `cloud_api` |
| `WHATSAPP_TOKEN` | só `cloud_api` | Token permanente do usuário do sistema (Meta Business) |
| `WHATSAPP_PHONE_NUMBER_ID` | só `cloud_api` | ID do número no WhatsApp Cloud API |
| `WHATSAPP_APP_SECRET` | só `cloud_api` + webhook | Segredo do app Meta: valida a assinatura `X-Hub-Signature-256` |
| `WHATSAPP_VERIFY_TOKEN` | só `cloud_api` + webhook | Texto que você inventa e informa também no painel da Meta |
| `WHATSAPP_API_VERSION` | não | Padrão `v21.0` |
| `SITE_URL` | recomendado | Ex.: `https://sophia-festas.vercel.app` (monta o link de assinatura do contrato) |
| `CONTRACT_LINK_TEMPLATE` | não | Padrão: `SITE_URL/assinar.html?t=TOKEN`. Só defina se a página mudar, ex.: `https://site/outra.html?t={token}` |
| `HOUSE_ADDRESS` | não | Endereço na mensagem de véspera (padrão: Estrada do Mendanha, 6271) |
| `ALLOWED_ORIGINS` | se o painel chamar a function pelo navegador | Origens permitidas no CORS, separadas por vírgula |

```bash
supabase secrets set CRON_SECRET=$(openssl rand -hex 32) SITE_URL=https://seu-site.vercel.app
supabase secrets set ALLOWED_ORIGINS=https://seu-site.vercel.app
# só na API oficial:
supabase secrets set WHATSAPP_PROVIDER=cloud_api WHATSAPP_TOKEN=... WHATSAPP_PHONE_NUMBER_ID=... WHATSAPP_APP_SECRET=... WHATSAPP_VERIFY_TOKEN=...
```
Anote o valor de `CRON_SECRET` (ou leia de volta do que gerou) para colocar no Vault no passo 6.

## generate-contract-pdf

```js
// painel (usuário logado como dona/gerente) — supabase-js
const { data } = await supabase.functions.invoke('generate-contract-pdf', { body: { contract_id: '<uuid>', url: true } });
// data = { ok: true, ja_existia: false, pdf_path: '<contract_id>/contrato.pdf', url: 'https://…signed…', expira_em_segundos: 600 }

// página de assinatura (anônimo), logo depois de sign_contract() dar certo — o token autoriza só o próprio contrato
await supabase.functions.invoke('generate-contract-pdf', { body: { token } });   // data = { ok: true, ja_existia: false }
```
- Só gera se `status = 'assinado'` (409 caso contrário). É **idempotente**: se já existe `pdf_path`, não gera de novo.
- O PDF fica em `contratos/<contract_id>/contrato.pdf`. O trigger do banco só permite anexar `pdf_path` uma vez; o resto do contrato é imutável.
- O link `url` vale 10 minutos; a equipe também pode ler o bucket direto pelo RLS (`createSignedUrl` do próprio painel).
- Rede de segurança: o cron chama `{ "pendentes": true }` a cada 10 min e gera o PDF de contrato assinado que ficou sem (ex.: cliente fechou a página antes da chamada).
- Dados da reserva no PDF: lidos do snapshot gravado no contrato (`contracts.reserva_snapshot`, constante `CAMPO_SNAPSHOT`); se for nulo (contrato antigo), lê `bookings` ao vivo. Contrato **anonimizado** (`anonimizado_em`, LGPD) não gera PDF (410) e é ignorado no lote.
- A foto do documento **não** entra no PDF (dado sensível); fica no bucket `assinaturas`. Assinatura em WebP não é incorporável: o PDF avisa e a imagem segue guardada.

## whatsapp-reminders

Regras (cada lembrete sai **no máximo uma vez**, controlado por `whatsapp_log.dedupe_key`; falha é tentada de novo até 3 vezes):

| Modelo | Quando |
|---|---|
| `sinal_pendente` | sinal em aberto vencendo em até 2 dias |
| `saldo_a_vencer` | saldo/parcela em aberto, nos dias de `wa_saldo_lembrar_dias_antes` (padrão 3 e 0) antes do vencimento. O saldo vence em *data do evento − 5 dias* (o banco calcula ao gerar as cobranças) |
| `pagamento_atrasado` | cobrança vencida: a cada `wa_atrasado_intervalo_dias` (3), até `wa_atrasado_max_avisos` (3) |
| `contrato_para_assinar` | contrato `enviado` e não assinado, link válido, `wa_contrato_apos_dias` (2) depois do envio; repete 1× 3 dias depois |
| `vespera_festa` | reserva `confirmada` com festa amanhã |

Os números ficam na tabela `configuracoes` (a dona altera). Só vale para reservas `pre`/`confirmada`. Não envia fora de 8h–20h (Brasília) nem para telefone em opt-out.

**Modelos editáveis:** tabela `whatsapp_templates` (dona e gerente editam pelo painel; `ativo = false` desliga um lembrete). Variáveis: `{{nome}} {{data_evento}} {{valor}} {{vencimento}} {{link_contrato}} {{endereco}} {{horario}}`. Todo modelo termina com "responda PARAR".

**Dois modos de envio** (`WHATSAPP_PROVIDER`):
- `wa_me` (padrão, **sem custo**): nada é enviado sozinho. Cada lembrete vira uma linha em `whatsapp_log` com `status = 'aguardando_envio_manual'` e `wa_link` (link `https://wa.me/55…?text=…` com a mensagem pronta). O painel lista essa fila; a pessoa toca no link, envia no WhatsApp dela e o painel chama `rpc('whatsapp_marcar_enviado', { p_log_id })` (ou `whatsapp_descartar`). O mesmo link serve para o botão "enviar lembrete" avulso.
- `cloud_api` (API oficial da Meta, **tem custo por conversa**): envia sozinho. Fora da janela de 24 h a Meta só aceita **modelos aprovados**: cadastre cada modelo no Meta Business e preencha em `whatsapp_templates` as colunas `meta_template` (nome aprovado), `meta_idioma` (`pt_BR`) e `meta_params` (ordem das variáveis em `{{1}}`, `{{2}}`…; já vêm preenchidas com sugestão). Sem `meta_template` a function tenta texto livre, que só entrega dentro da janela de 24 h.

**Trocar de provedor** (Z-API, Zenvia etc.): crie uma classe que implemente `WhatsAppProvider` em `_shared/whatsapp-provider.ts` e registre o nome em `criarProvedor()`. O resto não muda.

**Opt-out (LGPD):** telefone em `whatsapp_optout` não recebe nada (o lembrete fica registrado como `ignorado_optout`). Entra por: (a) cliente responde PARAR/SAIR/CANCELAR… (`whatsapp-webhook`, API oficial); (b) equipe, no painel: `rpc('whatsapp_registrar_optout', { p_telefone, p_motivo })`; só a dona reativa: `rpc('whatsapp_remover_optout', { p_telefone })`. No modo `wa_me`, quem dispara é a equipe: respeite o opt-out visto na lista.

**Privacidade do log:** `whatsapp_log` (telefone, mensagem) só é lido por dona e gerente (RLS). O token do contrato é mascarado no texto do log, mas o `wa_link` da fila manual contém o link completo, justamente para poder ser aberto.

Corpo opcional da chamada: `{ "simular": true }` (só mostra o que enviaria), `{ "forcar": true }` (ignora a janela de horário), `{ "simular": true, "hoje": "2026-12-20" }` (testa outra data).

## payment-overdue-check

"Atrasado" **não é gravado** na cobrança: o banco calcula (`status = 'aberto'` e vencimento passado) na view `v_pagamentos`. O que a function grava é a tabela `alertas_cancelamento`: abre um alerta por reserva ativa com sinal/saldo/parcela vencido (acima de `alerta_cancelamento_tolerancia_dias`, padrão 0), atualiza dias e valor em atraso, e fecha sozinho (`decisao = 'automatico'`) quando a reserva quita ou é cancelada. **Não reabre** alerta que a dona já dispensou/resolveu: só abre outro se surgir cobrança vencida com vencimento posterior ao dia em que o alerta anterior foi aberto (a resposta traz `ignorados_ja_tratados`). **Nunca cancela reserva nem mexe em dinheiro.** A dona decide: `rpc('alerta_cancelamento_decidir', { p_id, p_decisao: 'pagou' | 'cancelar' | 'manter', p_obs })` — "cancelar" só registra a decisão; o cancelamento é feito na agenda, como hoje (o sinal não devolvido é regra do contrato).

## Como testar

```bash
# depois do deploy; troque URL e SEGREDO. Primeiro em modo simulação (não grava nem envia nada):
curl -s -X POST "https://SEU-PROJETO.supabase.co/functions/v1/whatsapp-reminders" \
  -H "Authorization: Bearer <ANON_KEY>" -H "x-cron-secret: <CRON_SECRET>" -H "Content-Type: application/json" \
  -d '{"simular": true}'
curl -s -X POST ".../functions/v1/payment-overdue-check" -H "Authorization: Bearer <ANON_KEY>" -H "x-cron-secret: <CRON_SECRET>" -d '{"simular": true}'
```
Logs: Painel > Edge Functions > (function) > Logs. Execuções do cron: `select * from cron.job_run_details order by start_time desc limit 20;` e respostas HTTP em `net._http_response`.

## O que foi e o que não foi validado

- Validado: tipagem TypeScript (`tsc --strict` com adaptação para Deno) de todas as functions; geração real do PDF (3 páginas, acentos, assinatura, rodapé) com um banco simulado; SQL de `supabase/cron/00_…` aplicado **duas vezes** sobre as migrações 0001–0008 no PGlite (idempotente), incluindo a reserva atômica/deduplicação de envios.
- **Não validado** (não havia Deno, projeto Supabase nem número de WhatsApp): `deno check` oficial, execução no runtime de Edge Functions, `pg_cron`/`pg_net`/Vault, chamadas reais à Cloud API, consultas com relacionamentos embutidos do PostgREST (`bookings!inner(... clients(...))`) contra o banco real, testes de permissão por papel das tabelas novas (a cargo dos testes SQL do Alicerce). Rode o "Como testar" antes de confiar.
