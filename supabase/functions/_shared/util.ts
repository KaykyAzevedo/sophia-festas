// Utilitários comuns às Edge Functions da Sophia Festas (Deno).
// A chave service_role só existe aqui, no servidor (segredo da function). NUNCA no site.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export type Admin = SupabaseClient;

export function adminClient(): Admin {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY ausentes no ambiente da function.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// ---------- HTTP ----------
function corsHeaders(req: Request): Record<string, string> {
  // ALLOWED_ORIGINS="https://meusite.vercel.app,https://usuario.github.io" (vazio = só chamadas sem navegador)
  const permitidas = (Deno.env.get("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const origem = req.headers.get("origin") ?? "";
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-cron-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
  if (origem && permitidas.includes(origem)) h["Access-Control-Allow-Origin"] = origem;
  return h;
}

export function json(req: Request, corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export function preflight(req: Request): Response | null {
  return req.method === "OPTIONS" ? new Response(null, { status: 204, headers: corsHeaders(req) }) : null;
}

export async function lerJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const t = await req.text();
    if (t.length > 100_000) return {};
    const v = t ? JSON.parse(t) : {};
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

// ---------- autenticação ----------
export function igualSeguro(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let d = 0;
  for (let i = 0; i < ea.length; i++) d |= ea[i] ^ eb[i];
  return d === 0;
}

export type Chamador =
  | { tipo: "cron" }
  | { tipo: "equipe"; userId: string; papel: "dona" | "gerente" };

// Quem chamou? "cron" = pg_cron com x-cron-secret; "equipe" = dona/gerente logada (JWT). Senão null.
export async function identificar(req: Request, admin: Admin): Promise<Chamador | null> {
  const segredo = Deno.env.get("CRON_SECRET") ?? "";
  const enviado = req.headers.get("x-cron-secret") ?? "";
  if (segredo.length >= 16 && enviado && igualSeguro(enviado, segredo)) return { tipo: "cron" };

  const auth = req.headers.get("authorization") ?? "";
  const jwt = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  if (!jwt) return null;
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data?.user) return null;
  const { data: perfil } = await admin.from("profiles").select("papel, ativo").eq("id", data.user.id).maybeSingle();
  if (!perfil || perfil.ativo !== true || !["dona", "gerente"].includes(perfil.papel)) return null;
  return { tipo: "equipe", userId: data.user.id, papel: perfil.papel };
}

// ---------- datas e formatos (fuso de São Paulo) ----------
export function hojeSP(agora = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
}
export function horaSP(agora = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(agora)) % 24;
}
export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d + dias)).toISOString().slice(0, 10);
}
export function diasEntre(deIso: string, ateIso: string): number {
  const f = (s: string) => { const [a, m, d] = s.split("-").map(Number); return Date.UTC(a, m - 1, d); };
  return Math.round((f(ateIso) - f(deIso)) / 86_400_000);
}
export function dataBR(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${a}`;
}
export function dataHoraBR(ts: string | Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(new Date(ts)).replace(",", " às");
}
export function reais(v: number | string): string {
  return Number(v).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

// ---------- telefone ----------
// Devolve só dígitos com DDI 55, ou null se não parecer um celular/fixo brasileiro válido.
export function telefoneWa(bruto: string | null | undefined): string | null {
  let d = String(bruto ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 || d.length === 11) d = "55" + d;
  if (!/^55\d{10,11}$/.test(d)) return null;
  return d;
}
