/* =========================================================
   Configuração do Supabase (back end da agenda e da disponibilidade do site).
   Preencha com os dados de Project Settings > API:
     url     -> "Project URL"            (ex.: https://abcdxyz.supabase.co)
     anonKey -> chave "anon" / "public"  (a chave PÚBLICA; pode ficar no site)
   NUNCA coloque aqui a chave "service_role": ela dá acesso total ao banco.
   Vazio = sem back end (agenda em modo local; site usa js/disponibilidade.js).
   O site público e a agenda leem este mesmo objeto.
   ========================================================= */
window.SOPHIA_SUPABASE = { url: '', anonKey: '' };
