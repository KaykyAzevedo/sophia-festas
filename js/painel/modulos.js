/* =========================================================
   Lista dos módulos do painel (carregados por js/painel/core.js, nesta ordem).
   Cada módulo vive em js/painel/<id>.js e chama PAINEL.registrar({...}).
   css:true carrega também css/painel-<id>.css. Só liste arquivos que existem.
   Para incluir um módulo novo, peça à dona deste arquivo (Ampulheta) ou acrescente UMA linha aqui.
   ========================================================= */
window.PAINEL_MODULOS = [
  { id: "dashboard", css: true },
  { id: "agenda", css: true },
  { id: "leads" },
  { id: "clientes", css: true },
  { id: "financeiro", css: true },
  { id: "contratos", css: true },
  { id: "vistoria", css: true },
  { id: "manutencao", css: true },
];
