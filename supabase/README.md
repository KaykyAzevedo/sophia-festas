# Back end da Sophia Festas (Supabase)

O site e o painel falam direto com o Supabase (PostgreSQL + Auth + Storage). **Toda regra de segurança está no banco (RLS)**: a tela só esconde botões; quem manda é o servidor.

- Papéis: **dona** (tudo), **gerente** (tudo menos configurações e usuários), **operacional** (só agenda resumida, vistoria e manutenção; nunca vê valores nem CPF).
- Contrato das telas (tabelas, colunas, funções): [`API.md`](API.md).
- `js/supabase-config.js` vazio = **modo local** (protótipo, só neste navegador). Preenchido = **modo banco**.
- O site público só mostra como indisponíveis as reservas **Confirmadas** (`booked_dates()`).

## O que você (dona) precisa fazer — passo a passo, uma vez só

1. **Criar o projeto.** <https://supabase.com> → conta → **New project**. Região **South America (São Paulo)**. Anote a senha do banco (não vai no site).
2. **Travar o cadastro.** *Authentication → Sign In / Providers*: **desligue "Allow new users to sign up"** e mantenha **"Confirm email"** ligado. Assim ninguém cria conta sozinho.
3. **Editar o e-mail da dona.** Abra `migrations/0001_base.sql`, procure `sophia_admin_allowlist()` (seção 7) e troque o e-mail de exemplo pelo e-mail real da dona (minúsculo, entre aspas). Quem está nessa lista vira **dona** automaticamente.
4. **Rodar as migrações, em ordem.** *SQL Editor → New query*: cole o conteúdo de cada arquivo e clique **Run**, **um de cada vez**:

   | Ordem | Arquivo | O que faz |
   |---|---|---|
   | 1 | `0001_base.sql` | Perfis, reservas, `booked_dates()` (já existia) |
   | 2 | `0002_papeis_auditoria.sql` | 3 papéis, auditoria, configurações, agenda da equipe |
   | 3 | `0003_clientes_leads.sql` | Clientes, leads, funil, `criar_lead()` com anti-spam, LGPD |
   | 4 | `0004_contratos.sql` | Contratos, assinatura por link, buckets `assinaturas` e `contratos` |
   | 5 | `0005_financeiro.sql` | Cobranças, carnê, despesas, fluxo de caixa, bucket `comprovantes` |
   | 6 | `0006_vistoria_manutencao.sql` | Vistorias, danos, manutenção, bucket `vistorias` |
   | 7 | `0007_dashboard.sql` | Indicadores e `dashboard_resumo()` |
   | 8 | `0008_endurecimento.sql` | Fecha permissões que o Supabase libera por padrão |
   | 9 | `0009_whatsapp_alertas.sql` | Modelos, opt-out e log de WhatsApp, alertas de cancelamento (base das Edge Functions em `supabase/functions/`; depois rode `cron/10_agendamento.sql`) |
   | 10 | `0010_correcoes_revisao.sql` | Contrato v2 (8 horas), snapshot da reserva na assinatura, escrita só pela dona/funções, anti-spam com IP confiável, LGPD completa, Storage com prefixo |
   | 11 | `0011_baixa_parcial.sql` | `baixar_pagamento_parcial` (baixa + cobrança do restante, atômica) |

   Cada arquivo pode ser rodado de novo sem estragar nada, **mas sempre na ordem** (não rode a 0001 depois da 0002). Se um arquivo der erro, **pare** e me mande a mensagem. Depois de qualquer migração nova, rode a `0008` outra vez.
5. **Criar os usuários.** *Authentication → Users → Add user → Create new user*: e-mail, senha (mínimo 8) e marque **Auto Confirm User**. Para cada pessoa da equipe, depois, rode no SQL Editor (troque os dados):
   ```sql
   select public.sophia_conceder_papel('maria@exemplo.com', 'Maria', 'gerente');      -- ou 'operacional' ou 'dona'
   ```
   Para tirar o acesso: `update public.profiles set ativo = false where email = 'maria@exemplo.com';`
   (A dona também pode mudar papéis pelo painel, quando a tela de usuários existir.)
6. **Endereço do site.** *Authentication → URL Configuration*: **Site URL** = onde a agenda fica publicada (ex.: `https://seusite.com/agenda.html`) e o mesmo em **Redirect URLs** (senão o "Esqueci minha senha" não volta para a agenda).
7. **Conectar o site.** *Project Settings → API*: copie **Project URL** e a chave **anon public** e cole em `js/supabase-config.js`:
   ```js
   window.SOPHIA_SUPABASE = { url: 'https://xxxx.supabase.co', anonKey: 'eyJ...' };
   ```
   **Nunca** use a `service_role` no site nem a envie a ninguém.
8. **Publicar** o site de novo e entrar na agenda. Se havia reservas no modo local, clique em **Importar reservas deste navegador**.
9. **Conferir** (recomendado): rode os testes abaixo e confirme em *Storage* que existem 4 buckets, todos **privados**: `assinaturas`, `contratos`, `comprovantes`, `vistorias`.
10. **Valores a definir** (a dona decide; ficam em `configuracoes`, só a dona altera): `taxa_hora_excedente` (hoje 0), `carne_parcelas_max` (6), `taxa_limpeza` (150), sinal 20 % e saldo 5 dias antes. Textos marcados `[A DEFINIR]` no contrato (dados da locadora, política de remarcação, foro, LGPD) entram publicando uma nova versão do contrato (`publicar_versao_contrato`, só a dona).

## Testes de permissão

Provam, por papel, o que cada um **consegue e não consegue** ler/gravar (anon, sem perfil, inativo, operacional, gerente, dona), a anti-spam dos leads, a assinatura por token, a imutabilidade do contrato, cobranças/carnê, vistoria → dano → cobrança, e uma auditoria estrutural (RLS ligado em tudo, `anon` só chama 5 funções, nenhum bucket público).

**Sem instalar nada além do Node** (Postgres embutido, não toca em nenhum banco):

```bash
cd supabase/tests
npm install
npm test
```
Roda cada migração duas vezes (prova de idempotência) e depois `20_…` a `26_…`. Falha mostra `FALHOU: <o que>`.

**Num Postgres/Supabase de verdade** (use um projeto de teste ou o `supabase start`; cada arquivo roda numa transação e termina com `ROLLBACK`, mas ele cria usuários de teste e ficaria visível ao vivo durante a execução):
1. Só em Postgres comum (fora do Supabase): rode `tests/00_stub_supabase.sql`. **No Supabase real não rode.**
2. Rode `tests/01_helpers.sql` (cria o schema `tests`; remova depois com `drop schema tests cascade;`).
3. Rode `20_…` a `26_…`. Sem erro = passou.

## Segurança — resumo

- Só a chave `anon` pública vai ao navegador. `service_role` nunca entra no site (só em Edge Functions, quando existirem).
- `anon` (visitante) só executa 5 funções: `booked_dates`, `criar_lead`, `get_contract_by_token`, `sign_contract`, `sophia_token_aceita_upload`. Nenhuma tabela é acessível sem login.
- Operacional não lê `bookings`, `clients`, `leads`, `contracts`, `payments`, `expenses`, `damages`, custos nem views financeiras. Vê a agenda pela função `agenda_equipe()` (primeiro nome, tipo, horário, convidados).
- Contrato assinado é **imutável** (gatilho): nem a dona altera. O PDF final pode ser anexado uma única vez.
- `audit_log` registra quem/quando/o quê (CPF mascarado). Só a dona lê; ninguém altera ou apaga.
- Cadastro de CPF/telefone segue a LGPD: acesso só à gestão, anonimização pela dona (`anonimizar_cliente`), consentimento registrado na assinatura.
- Buckets são privados; arquivos só por link temporário assinado (`signedUrl`). O cliente só consegue **enviar** a imagem da assinatura, e só com o token do contrato válido.
- A sessão (tokens) fica no `localStorage` do navegador. Use o painel só em aparelhos confiáveis e clique em **Sair** em máquinas compartilhadas.

## Regras do banco que aparecem na tela

- Uma data só pode ter **uma** reserva não cancelada (confirmada ou pré-reserva). Cancelar libera a data.
- Reserva com **pagamentos** ou **contrato assinado** não pode ser apagada (cancele em vez de apagar).
- Atraso de pagamento gera **alerta** (`v_alertas_cancelamento`); o sistema **nunca cancela sozinho** — a dona decide (o sinal não é devolvido).
- Vistoria: item com problema exige **foto e descrição**; vistoria concluída não é mais editável pela equipe operacional.

## Anti-spam e LGPD (resumo)

- Formulário de orçamento: limites por telefone, IP e total; estouro aparece no painel (`alertas_seguranca`). Próximo passo: captcha Turnstile (não implementado).
- IP: o Supabase fica atrás de proxy; usamos `cf-connecting-ip`, depois `x-real-ip`, depois o **último** item de `x-forwarded-for`. **Não foi possível testar contra o Supabase real**: confirme com um pedido de teste (veja o hash em `leads.ip_hash`; deve mudar de pessoa para pessoa e não de pedido para pedido).
- `anonimizar_cliente` (só dona): ver `API.md` para o que é limpo e o que permanece (valores, hash do contrato, comprovantes, opt-out).
- Reserva só é apagada pela dona; gerente cancela.

## O que ainda não está aqui (fases seguintes)

- **PDF do contrato assinado** (Edge Function, Fase 2): o campo `contracts.pdf_path` e o bucket `contratos` já existem; a função que gera o PDF usa a `service_role` **dentro** do Supabase e ainda precisa ser escrita.
- **WhatsApp automático** e agendador `pg_cron` (Fase 6) e backup/retenção (Fase 7).
- Relatório mensal em PDF (usar `dashboard`/`v_*` + gerador de PDF).
