# Roadmap — Painel de gestão Sophia Festas

Objetivo: transformar a agenda atual em um aplicativo completo de gestão da casa (reservas, clientes, contratos, dinheiro, vistoria, equipe e avisos).

## Decisão de back end: continuar no Supabase (recomendado)

- **Já está meio construído:** `supabase/schema.sql` tem login de admin, RLS e a regra de uma reserva ativa por data, e o site já lê a disponibilidade de lá. Trocar de serviço seria jogar fora esse trabalho.
- **Serve para tudo que o painel precisa:** banco PostgreSQL (relatórios e finanças pedem SQL), login, **Storage** (assinaturas, fotos de vistoria, PDFs), **Edge Functions** (gerar PDF, enviar WhatsApp, cobranças) e agendador de tarefas (pg_cron).
- **Custo:** plano gratuito dá conta para começar; o plano Pro (cerca de US$ 25/mês) entra quando quiser backup diário automático e mais folga. Escolher a região **São Paulo**.
- **Sem servidor para manter:** o site continua estático (Vercel/GitHub Pages) e conversa direto com o Supabase. Menos coisa para quebrar e nenhuma máquina para administrar.
- Alternativa rejeitada: Firebase (banco de documentos, ruim para relatórios financeiros) e servidor próprio (mais custo e manutenção sem ganho aqui).

## Princípios

1. Toda regra de segurança fica no banco (RLS), nunca só na tela.
2. Mudança de banco sempre em arquivo de migração numerado, versionado no Git.
3. Cada fase termina com algo usável pela dona e revisado pela Lupa (QA) antes de seguir.
4. Dado pessoal (CPF, telefone, RG) é tratado conforme a LGPD: só quem precisa acessa, tudo registrado em log.
5. Nada de chave secreta (`service_role`, tokens de WhatsApp) no site: só em Edge Functions.

## Fases

### Fase 0 — Fundação (pré-requisito de tudo)
- Criar o projeto Supabase (região São Paulo), desligar cadastro aberto, ligar confirmação de e-mail.
- Reorganizar `supabase/` em migrações numeradas (`0001_base.sql`, `0002_...`).
- **Papéis e permissões:** dona (tudo), gerente (tudo menos configurações e usuários), operacional/faxina (só vistoria e agenda, sem valores nem CPF).
- Tabela de **auditoria** (quem alterou o quê e quando) com gatilhos nas tabelas sensíveis.
- Navegação do painel: menu lateral com os módulos, layout responsivo (celular primeiro, pois a dona usará no telefone).
- **Pronto quando:** login real funcionando, 3 papéis testados, a agenda atual rodando no banco.

### Fase 1 — Clientes e leads (CRM)
- Tabela `clients` (nome, CPF, telefone, e-mail, endereço, observações) ligada às reservas; reservas antigas migradas.
- **Leads:** o formulário de orçamento do site passa a gravar um lead no banco (função pública com limite contra spam), além de abrir o WhatsApp.
- Funil: lead → orçamento enviado → pré-reserva → confirmada → realizada / perdida, com motivo de perda.
- Ficha do cliente com histórico de festas, pagamentos e contratos.
- **Pronto quando:** pedido feito no site aparece como lead no painel e vira reserva com um clique.

### Fase 2 — Contratos e assinatura
- Tabela `contracts` ligada à reserva: versão do texto, checklist por grupo, nome, CPF, assinatura desenhada, data/hora do servidor, IP, foto do documento (opcional).
- Página pública de assinatura com link único por reserva (token), sem o cliente precisar de conta.
- Geração do **PDF assinado** (Edge Function) guardado no Storage; download e envio pelo WhatsApp.
- Status do contrato na reserva: não enviado, enviado, assinado.
- Texto do contrato editável no painel e versionado (cada contrato guarda a versão que o cliente assinou).
- **Pronto quando:** cliente assina pelo celular, o PDF aparece na reserva e não pode mais ser alterado.

### Fase 3 — Financeiro
- **Cobranças:** sinal de 20% para confirmar, saldo com vencimento automático em *data do evento − 5 dias*, parcelas do carnê, forma e data de pagamento.
- Baixa manual de pagamento com comprovante anexado; status: a vencer, pago, atrasado.
- Regra automática: não quitado no prazo → alerta de cancelamento (sinal não devolvido), com confirmação humana antes de cancelar.
- **Despesas** com categorias (limpeza, manutenção, água, luz, outros) e **fluxo de caixa** mensal.
- Taxas extras: hora excedente, taxa de limpeza, danos cobrados.
- **Pronto quando:** a dona vê o que tem a receber, o que atrasou e o saldo do mês.

### Fase 4 — Vistoria e manutenção
- **Vistoria de entrada e de saída** por reserva, usando o mesmo checklist do contrato; item com problema pede foto e descrição.
- Comparação entrada × saída: item danificado gera um **registro de dano** com valor de conserto, que vira cobrança no financeiro.
- **Manutenção:** chamados (o que quebrou, prioridade, responsável, custo, foto), lista de itens da casa e histórico.
- Acesso da equipe operacional somente a esse módulo.
- **Pronto quando:** a faxina faz a vistoria no celular e o dano vira cobrança sem digitação dupla.

### Fase 5 — Dashboard e relatórios
- Painel inicial: próximas festas, pagamentos vencendo, leads parados, chamados abertos.
- Indicadores: faturamento e lucro por mês, taxa de ocupação, ticket médio, origem dos leads, inadimplência, datas mais procuradas.
- Exportação para planilha (CSV) e relatório mensal em PDF.
- **Pronto quando:** os números batem com a conferência manual de um mês real.

### Fase 6 — Notificações por WhatsApp
- Lembretes automáticos: sinal pendente, saldo a vencer, vencido, contrato para assinar, véspera da festa.
- Modelos de mensagem editáveis; registro de cada envio.
- Enviados por Edge Function agendada (pg_cron). **Tem custo** (API oficial do WhatsApp cobra por conversa; há provedores brasileiros mais simples) e exige modelos aprovados e consentimento do cliente.
- Enquanto isso não for contratado: botão "enviar lembrete" que abre o WhatsApp com a mensagem pronta, sem custo.
- **Pronto quando:** lembretes saem sozinhos e o cliente pode pedir para parar de receber.

### Fase 7 — Segurança, qualidade e entrada em produção
- Testes das regras de acesso: cada papel tentando ler e gravar o que não pode.
- Backup diário (plano Pro) e teste de restauração; política de retenção de dados e exclusão a pedido do cliente (LGPD).
- Revisão completa da Lupa em celular real; ajuste de desempenho.
- Manual curto de uso para a equipe e treinamento da dona.

## Ordem e dependências

Fase 0 → Fase 1 → Fase 2 e Fase 3 (podem andar em paralelo) → Fase 4 (depende de 3 para cobrar dano) → Fase 5 (depende de 1 a 4) → Fase 6 → Fase 7. A segurança (Fase 7) é revisada a cada fase, não só no final.

## Divisão da equipe (Maestri)

| Quem | Responsável por |
|---|---|
| Novo: Back-end Supabase | SQL, migrações, RLS, Edge Functions, Storage, testes de permissão |
| Ampulheta | Telas do painel (agenda, clientes, financeiro, vistoria, dashboard) |
| Mariposa | Páginas públicas: formulário de orçamento, assinatura do contrato |
| Lupa | Revisão e QA de cada fase, testes de permissão |
| Orquestrador | Coordena, mantém o acompanhamento, valida as entregas |

Regra: back end e telas não editam os mesmos arquivos ao mesmo tempo; o back end entrega o contrato (tabelas e funções) antes de as telas começarem.

## Decisões e pendências suas

1. Criar a conta/projeto no Supabase (guio o passo a passo) e me passar **só** a URL e a chave `anon` pública.
2. Lista dos e-mails da equipe e o papel de cada um.
3. Valores: preço do carnê (quantas parcelas, juros?), taxa de hora extra, taxa de limpeza (hoje R$ 150) e valor de reposição dos itens da casa.
4. Provedor de WhatsApp (Fase 6) e se aceita o custo mensal.
5. Dados da locadora para o contrato (razão social, CNPJ/CPF, foro) e política de remarcação.
6. Texto de privacidade (LGPD) para o cliente aceitar no contrato.

## Primeira entrega sugerida (2 a 3 semanas de trabalho)

Fases 0 e 1 completas: login com papéis, menu do painel, clientes e leads vindo do site. Em seguida a Fase 2, porque o contrato assinado é o que mais protege o negócio.
