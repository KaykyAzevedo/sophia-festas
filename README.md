# Sophia Festas

Protótipo visual (somente front end) do site de **locação de casa por diária** Sophia Festas — só o espaço, sem serviço de festa.

- `index.html` — landing page (diárias, o que está incluso, opcionais, regras, orçamento com estimativa e envio por WhatsApp)
- `painel.html` — painel da equipe (agenda, leads, clientes, financeiro, contratos, vistoria, manutenção), com login Supabase; `agenda.html` só redireciona para `painel.html#agenda`. Sem `js/supabase-config.js` preenchido o painel mostra "Back end não configurado" (veja `supabase/README.md`)
- `contrato.html` — termo de locação com aceite eletrônico simples (CPF, assinatura digitada, comprovante com código, impressão/PDF e WhatsApp)
- `img/` — fotos reais da casa em WebP (800 e 1448 px) com JPEG de fallback; galeria com lightbox, hero e seções. Originais guardados fora do repositório
- `js/brand.js` — logo oficial redesenhada em SVG (Sophia Festas) e borboleta
- `js/config.js` — fonte única de preços, feriados, regras, itens inclusos e número de WhatsApp (`window.SOPHIA`)

Diária: a partir de R$ 950 (8 h incluídas; hora extra 10%; limpeza R$ 150). Não há cashback (programa descontinuado em 2026-10-27).

Abra `index.html` no navegador — não precisa de build nem servidor. Veja `PROJECT_STATE.md` para decisões e pendências.

## Links publicados

- Vercel (principal): https://sophia-festas.vercel.app
- GitHub Pages: https://kaykyazevedo.github.io/sophia-festas/
- Agenda da equipe: https://sophia-festas.vercel.app/agenda.html

O deploy é automático a cada push na `main`.
