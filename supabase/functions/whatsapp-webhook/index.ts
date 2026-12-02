// whatsapp-webhook — recebe as mensagens dos clientes (WhatsApp Cloud API) para o OPT-OUT.
// Se o cliente responde PARAR / SAIR / CANCELAR / NÃO QUERO MAIS..., o telefone entra em whatsapp_optout
// e deixa de receber lembretes. Só é necessário no modo WHATSAPP_PROVIDER=cloud_api.
//
// Deploy SEM verificação de JWT (a Meta não envia JWT; a origem é conferida pela assinatura do app):
//   supabase functions deploy whatsapp-webhook --no-verify-jwt
// No painel da Meta: Webhooks > URL = https://<projeto>.supabase.co/functions/v1/whatsapp-webhook,
//   token de verificação = WHATSAPP_VERIFY_TOKEN, campo assinado: "messages".
import { adminClient, igualSeguro, telefoneWa } from "../_shared/util.ts";

const PALAVRAS = /^\s*(parar|pare|sair|cancelar|stop|descadastrar|n[aã]o quero( mais)?|remover)\s*[.!]*\s*$/i;

async function assinaturaValida(corpo: string, cabecalho: string | null): Promise<boolean> {
  const segredo = Deno.env.get("WHATSAPP_APP_SECRET");
  if (!segredo || !cabecalho?.startsWith("sha256=")) return false;
  const chave = await crypto.subtle.importKey("raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", chave, new TextEncoder().encode(corpo)));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  return igualSeguro(hex, cabecalho.slice(7));
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  // verificação do webhook (GET) feita pela Meta ao cadastrar a URL
  if (req.method === "GET") {
    const token = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
    if (token && url.searchParams.get("hub.mode") === "subscribe" && igualSeguro(url.searchParams.get("hub.verify_token") ?? "", token)) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("forbidden", { status: 403 });
  }
  if (req.method !== "POST") return new Response("method not allowed", { status: 405 });

  const bruto = await req.text();
  if (bruto.length > 200_000 || !(await assinaturaValida(bruto, req.headers.get("x-hub-signature-256")))) {
    return new Response("invalid signature", { status: 401 });
  }

  try {
    const corpo = JSON.parse(bruto);
    const admin = adminClient();
    for (const entrada of corpo?.entry ?? []) {
      for (const mudanca of entrada?.changes ?? []) {
        for (const msg of mudanca?.value?.messages ?? []) {
          const texto: string = msg?.text?.body ?? msg?.button?.text ?? msg?.interactive?.button_reply?.title ?? "";
          const tel = telefoneWa(msg?.from);
          if (tel && PALAVRAS.test(texto)) {
            await admin.from("whatsapp_optout").upsert(
              { telefone_digits: tel, motivo: "Cliente respondeu: " + texto.trim().slice(0, 40), origem: "cliente_whatsapp" },
              { onConflict: "telefone_digits", ignoreDuplicates: true },
            );
          }
        }
      }
    }
  } catch (err) {
    console.error("whatsapp-webhook:", err);
  }
  return new Response("ok", { status: 200 });    // sempre 200 para a Meta não reenviar em loop
});
