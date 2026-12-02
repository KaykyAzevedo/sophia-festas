// Provedor de WhatsApp abstrato. Trocar de provedor = escrever outra classe que cumpre WhatsAppProvider
// (ex.: um provedor brasileiro como Z-API/Zenvia) e registrá-la em criarProvedor().
//
//   WHATSAPP_PROVIDER=wa_me      (padrão, sem custo): NÃO envia nada; devolve o link wa.me com a mensagem
//                                pronta, para a equipe tocar em "enviar" no painel.
//   WHATSAPP_PROVIDER=cloud_api  API oficial (Meta). Exige WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID.

export interface MensagemSaida {
  para: string;                       // só dígitos, com DDI (5521999999999)
  texto: string;                      // mensagem já renderizada
  modelo?: {                          // modelo aprovado pela Meta (obrigatório fora da janela de 24 h)
    nome: string;
    idioma: string;
    parametros: string[];             // valores na ordem de {{1}}, {{2}}...
  };
}

export type ResultadoEnvio =
  | { status: "enviado"; idExterno: string | null }
  | { status: "aguardando_envio_manual"; link: string }
  | { status: "falhou"; erro: string };

export interface WhatsAppProvider {
  readonly canal: "cloud_api" | "wa_me";
  enviar(m: MensagemSaida): Promise<ResultadoEnvio>;
}

export function linkWaMe(para: string, texto: string): string {
  return `https://wa.me/${para}?text=${encodeURIComponent(texto)}`;
}

/** Modo gratuito: a pessoa da equipe é quem aperta "enviar" no WhatsApp dela. */
export class WaMeProvider implements WhatsAppProvider {
  readonly canal = "wa_me" as const;
  enviar(m: MensagemSaida): Promise<ResultadoEnvio> {
    return Promise.resolve({ status: "aguardando_envio_manual", link: linkWaMe(m.para, m.texto) });
  }
}

/** WhatsApp Cloud API (Meta). Documentação: developers.facebook.com/docs/whatsapp/cloud-api */
export class CloudApiProvider implements WhatsAppProvider {
  readonly canal = "cloud_api" as const;
  constructor(
    private token: string,
    private phoneNumberId: string,
    private versao = Deno.env.get("WHATSAPP_API_VERSION") ?? "v21.0",
  ) {}

  async enviar(m: MensagemSaida): Promise<ResultadoEnvio> {
    const corpo = m.modelo
      ? {
        messaging_product: "whatsapp", to: m.para, type: "template",
        template: {
          name: m.modelo.nome,
          language: { code: m.modelo.idioma },
          components: m.modelo.parametros.length
            ? [{ type: "body", parameters: m.modelo.parametros.map((t) => ({ type: "text", text: t })) }]
            : [],
        },
      }
      // sem modelo aprovado só entrega dentro da janela de 24 h após o cliente falar com você
      : { messaging_product: "whatsapp", to: m.para, type: "text", text: { preview_url: false, body: m.texto } };

    try {
      const r = await fetch(`https://graph.facebook.com/${this.versao}/${this.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
        signal: AbortSignal.timeout(15_000),
      });
      const dados = await r.json().catch(() => ({}));
      if (!r.ok) return { status: "falhou", erro: `HTTP ${r.status}: ${dados?.error?.message ?? "erro da API"}`.slice(0, 300) };
      return { status: "enviado", idExterno: dados?.messages?.[0]?.id ?? null };
    } catch (e) {
      return { status: "falhou", erro: `Falha de rede: ${(e as Error).message}`.slice(0, 300) };
    }
  }
}

export function criarProvedor(): WhatsAppProvider {
  const nome = (Deno.env.get("WHATSAPP_PROVIDER") ?? "wa_me").toLowerCase();
  if (nome === "cloud_api") {
    const token = Deno.env.get("WHATSAPP_TOKEN"), id = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
    if (!token || !id) throw new Error("WHATSAPP_PROVIDER=cloud_api exige WHATSAPP_TOKEN e WHATSAPP_PHONE_NUMBER_ID.");
    return new CloudApiProvider(token, id);
  }
  if (nome === "wa_me") return new WaMeProvider();
  throw new Error(`WHATSAPP_PROVIDER desconhecido: ${nome} (use wa_me ou cloud_api).`);
}
