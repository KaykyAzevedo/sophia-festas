# PROJECT_STATE — Sophia Festas

## Conceito
Locação de UMA casa por diária (somente o espaço, sem serviço de festa). Não há mais salões nem pacotes.

## Arquitetura
Site estático + painel de gestão (`painel.html`) com back end Supabase (migrações 0001-0011 em `supabase/migrations/`, Edge Functions em `supabase/functions/`, contrato de API em `supabase/API.md`, plano em `ROADMAP.md`). Enquanto `js/supabase-config.js` estiver vazio, o painel roda em modo demonstração com dados fictícios. Falta: criar o projeto Supabase, aplicar as migrações, publicar as funções e preencher url+anon (ver `supabase/README.md`). `assinar.html?t=TOKEN` é a página pública de assinatura do contrato.

## Stack
HTML + CSS + JavaScript puro. Fontes Google (Great Vibes, Cinzel, Cormorant Garamond, Montserrat). Sem build.

## Estrutura
- `index.html` — landing: hero, a casa, diárias, incluso, opcionais, tipos de evento, regras, galeria (placeholders), orçamento com estimativa ao vivo, balão de WhatsApp
- `painel.html` — painel da equipe (login Supabase; módulos em js/painel/*.js); `agenda.html` apenas redireciona para `painel.html#agenda`
- `contrato.html` + `js/contrato.js` — termo de locação gerado a partir de SOPHIA, com aceite eletrônico simples (sem back end): CPF validado, assinatura digitada igual ao nome, comprovante com código de aceite, impressão/PDF e envio por WhatsApp. Aceita `?date=YYYY-MM-DD&type=...` para pré-preencher.
- `js/config.js` — FONTE ÚNICA (`window.SOPHIA`): WhatsApp, diárias, horas incluídas, hora extra, taxa de limpeza, feriados/datas comemorativas, opcionais, tipos de evento, itens inclusos, regras e as funções `isHoliday`, `dayRate`, `quote`. Landing e agenda dependem dele.
- `img/` — 9 fotos reais do cliente, em 3 arquivos cada: `<nome>-800.webp` (miniaturas e figuras), `<nome>-1448.webp` (lightbox e hero) e `<nome>.jpg` (fallback 1448px, q80 progressivo). HTML usa `<picture>` (WebP + JPEG), lazy fora do hero; o lightbox abre o WebP de 1448. Originais sem recompressão em D:/SITE VENDER/referencias/fotos-originais/ (fora do repo). Caminhos relativos, sem barra inicial (site em subpasta no GitHub Pages). Total que uma visita carrega: hero ~227 KB; página inteira ~0,95 MB no desktop (era ~2,75 MB). Fotos: fachada (galeria), fachada com carros, recuo, piscina com telão (hero), área externa, salão com mesas, churrasqueira/cozinha, salão para decoração e área de jogos.
- `css/style.css` — identidade visual compartilhada; `css/painel*.css` — painel de gestão
- `js/brand.js` — logo OFICIAL redesenhada em SVG (referência do cliente fora do repositório, em D:/SITE VENDER/referencias/logo-original.jpeg): Sophia em Great Vibes, borboleta monarca azul de perfil, estrela de 8 pontas com 4 estrelinhas e FESTAS em Cinzel. Branca, para fundo escuro; classes `.sf-word/.sf-sub/.sf-star` permitem versão escura (usada na impressão do contrato). Mesma borboleta nas borboletinhas do magic.js.
- `js/magic.js` — estrelas, borboletas, brilho do cursor, nav (aria/Esc), reveal, toast
- `css/hero.css` + `js/hero.js` — hero cinematográfico: slideshow Ken Burns de 5 fotos reais, logo com reveal, selo "a partir de R$ 950", faixa de destaques, parallax, 9 borboletas em camadas (4 no celular), nav translúcida; balão do WhatsApp só aparece após rolar o hero
- `css/sections.css` + `js/sections.js` + `js/eventos.js` — seções do index (A casa, Incluso, Opcionais, Regras, Galeria, Orçamento, CTA final, Rodapé) e bento de eventos com filtro e pré-seleção do tipo no formulário; botões sem efeito magnético (só hover discreto)
- `js/painel/*.js` — módulos do painel (dashboard, agenda, leads, clientes, financeiro, contratos, vistoria, manutenção); `agenda.html` só redireciona para `painel.html#agenda`. Sem modo demonstração: sem Supabase configurado o painel mostra "Back end não configurado".

## Preços (em config.js)
- Diária única: a partir de R$ 950,00 (sem faixas por dia da semana; total editável por reserva na agenda)
- Datas comemorativas (2026 e 2027, marcadas com ★ na agenda) incluem Dia dos Namorados (12/06), São João (24/06) e Halloween (31/10), além de Dia das Mães, Dia dos Pais, Dia das Crianças, Natal e Réveillon
- 8 horas incluídas; hora adicional = 10% da diária (a confirmar com a dona) (sujeita a disponibilidade)
- Taxa de limpeza R$ 150,00 à parte
- Cashback: DESCONTINUADO em 2026-10-27 (decisão do cliente). Removido do site, do termo (contrato.js, cláusulas renumeradas), do config (`CASHBACK_PCT`, `cashbackBase`) e da agenda. Não reintroduzir sem nova decisão
- Opcionais (telão e rede de futevôlei; piscina aquecida removida em 2026-11-04): valor sob consulta, não entram no total

## Decisões importantes
- Estética: fundo preto, azul, detalhes metálicos; efeitos discretos; respeita prefers-reduced-motion.
- Formulário envia o pedido via wa.me (sem back end). Validação: data ≥ hoje e ≤ 2027-12-31, horas extras 0–8, telefone ≥ 10 dígitos, aceite das regras.
- Lista de feriados cobre só 2026–2027 (`HOLIDAYS_MAX`); estender ao ultrapassar.
- Nome da marca: "Sophia Festas" (plural, definido pelo cliente em 2026-10-26; a logo-referência diz FESTA mas foi corrigida). Nomes de arquivo, URLs, repositório e chaves de localStorage mantêm "sophia-festas"/"sophia.*".
- Hero usa img/piscina-telao.jpg (a fachada tem o letreiro e conflitava com a logo); a fachada fica na galeria.

## Bugs conhecidos
Nenhum bug confirmado. As entregas (landing, correções e contrato.html) foram validadas pela Lupa em Chrome headless. Não houve teste em celular real nem na tela de impressão real.

## Aceite do termo
- O código de aceite (SF-XXXX-XXXX, alfabeto sem I/O/0/1) é só uma referência: inclui o horário na derivação e NÃO é verificável nem recalculável.
- A agenda guarda o status do termo nos campos `term` ("Assinado"/"Não assinado") e `termCode` (código informado pela equipe).
- Cláusulas de danos, pagamento/sinal, confirmação, cancelamento e dados da locadora estão como A DEFINIR no termo (não inventar até o cliente informar).

## Regras do projeto
Back end aprovado em 2026-12-01 (Supabase). Nunca colocar service_role no site. Fotos reais em img/ (WebP + JPEG de fallback; originais fora do repo). Não acrescentar itens inclusos ou ao termo por causa do que aparece nas fotos.

## Pendências
- WhatsApp real definido: 5521998172874. Endereço: Estrada do Mendanha, 6271. Pendentes: preço dos opcionais, back end com contas de admin, fotos reais e contrato de regras (Bruna)
- Dados do termo marcados "A DEFINIR" em contrato.html: dados da locadora, endereço do imóvel, forma de pagamento/sinal, política de cancelamento, procedimento de danos, foro
- Medidas (piscina, área externa), endereço e mapa — marcados "a confirmar" no site
- Confirmar com a dona se ping-pong e espaço infantil (visíveis na foto da área de jogos) entram nos itens inclusos — hoje a legenda é só "Área de jogos"
- Valores dos opcionais
- Lista definitiva de datas comemorativas (aguardando o cliente; Namorados, São João e Halloween já incluídos)
- Contrato com assinatura qualificada (hoje só aceite eletrônico simples), se o cliente exigir
- Hospedagem/deploy (Vercel ou Hostinger) e, depois, back end (autenticação e banco) para a agenda
