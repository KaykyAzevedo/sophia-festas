// generate-contract-pdf — gera o PDF do contrato ASSINADO e guarda no bucket privado "contratos".
//
// Quem chama:
//   * equipe (dona/gerente, JWT):      { "contract_id": "<uuid>", "url": true }   -> devolve link temporário de download
//   * página de assinatura (anônimo):  { "token": "<64 hex>" }                    -> só funciona se o contrato já está assinado
//   * pg_cron (x-cron-secret):         { "pendentes": true }                       -> gera os assinados que ficaram sem PDF
// É idempotente: se o contrato já tem pdf_path, não gera de novo (o contrato assinado é imutável).
//
// Deploy: supabase functions deploy generate-contract-pdf   (com verificação de JWT ligada; o token do contrato
//         e o x-cron-secret são validados aqui dentro). Ver supabase/functions/README.md.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "npm:pdf-lib@1.17.1";
import { type Admin, adminClient, dataBR, dataHoraBR, identificar, json, lerJson, preflight, reais } from "../_shared/util.ts";

const A4: [number, number] = [595.28, 841.89];
const MARGEM = 54;
const COR_TEXTO = rgb(0.13, 0.13, 0.16);
const COR_SUAVE = rgb(0.4, 0.4, 0.45);
const COR_MARCA = rgb(0.45, 0.2, 0.55);

// Fontes padrão do PDF só desenham Latin-1/WinAnsi: troca o que não existe nelas.
function limpar(t: string): string {
  return String(t ?? "")
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, "•").replace(/[\u2713\u2714]/g, "OK")
    .replace(/\t/g, "  ")
    .replace(/[^\n\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2022\u20AC]/g, "");
}

class Escritor {
  pagina!: PDFPage;
  y = 0;
  paginas: PDFPage[] = [];
  constructor(public doc: PDFDocument, public normal: PDFFont, public negrito: PDFFont) { this.novaPagina(); }
  novaPagina() {
    this.pagina = this.doc.addPage(A4);
    this.paginas.push(this.pagina);
    this.y = A4[1] - MARGEM;
  }
  garantir(altura: number) { if (this.y - altura < MARGEM + 24) this.novaPagina(); }
  quebrar(texto: string, fonte: PDFFont, tam: number, largura: number): string[] {
    const linhas: string[] = [];
    for (const par of limpar(texto).split("\n")) {
      let atual = "";
      for (const palavra of par.split(/\s+/).filter(Boolean)) {
        const teste = atual ? atual + " " + palavra : palavra;
        if (fonte.widthOfTextAtSize(teste, tam) <= largura) atual = teste;
        else {
          if (atual) linhas.push(atual);
          // palavra maior que a linha (ex.: hash): corta
          let resto = palavra;
          while (fonte.widthOfTextAtSize(resto, tam) > largura) {
            let n = resto.length;
            while (n > 1 && fonte.widthOfTextAtSize(resto.slice(0, n), tam) > largura) n--;
            linhas.push(resto.slice(0, n));
            resto = resto.slice(n);
          }
          atual = resto;
        }
      }
      linhas.push(atual);
    }
    return linhas;
  }
  paragrafo(texto: string, o: { tam?: number; negrito?: boolean; recuo?: number; cor?: ReturnType<typeof rgb>; depois?: number; marcador?: string } = {}) {
    const tam = o.tam ?? 10, fonte = o.negrito ? this.negrito : this.normal, recuo = o.recuo ?? 0;
    const largura = A4[0] - 2 * MARGEM - recuo;
    const alt = tam * 1.4;
    const linhas = this.quebrar(texto, fonte, tam, largura);
    linhas.forEach((l, i) => {
      this.garantir(alt);
      if (i === 0 && o.marcador) this.pagina.drawText(o.marcador, { x: MARGEM + recuo - 10, y: this.y - tam, size: tam, font: this.normal, color: COR_TEXTO });
      if (l) this.pagina.drawText(l, { x: MARGEM + recuo, y: this.y - tam, size: tam, font: fonte, color: o.cor ?? COR_TEXTO });
      this.y -= alt;
    });
    this.y -= o.depois ?? 3;
  }
  linhaFina() {
    this.garantir(10);
    this.pagina.drawLine({ start: { x: MARGEM, y: this.y }, end: { x: A4[0] - MARGEM, y: this.y }, thickness: 0.6, color: rgb(0.8, 0.8, 0.84) });
    this.y -= 8;
  }
}

// Texto do contrato: "## Título", "- item" e parágrafos simples (formato gravado por publicar_versao_contrato).
function desenharTexto(e: Escritor, corpo: string) {
  for (const bruto of String(corpo).replace(/\r/g, "").split("\n")) {
    const l = bruto.trimEnd();
    if (!l.trim()) { e.y -= 3; continue; }
    if (l.startsWith("## ")) { e.y -= 6; e.garantir(30); e.paragrafo(l.slice(3), { tam: 12, negrito: true, cor: COR_MARCA, depois: 2 }); }
    else if (l.startsWith("# ")) e.paragrafo(l.slice(2), { tam: 14, negrito: true, depois: 4 });
    else if (/^\s*[-*] /.test(l)) e.paragrafo(l.replace(/^\s*[-*] /, ""), { recuo: 16, marcador: "•", depois: 2 });
    else e.paragrafo(l, { depois: 3 });
  }
}

async function baixarImagem(admin: Admin, caminho: string | null): Promise<Uint8Array | null> {
  if (!caminho) return null;
  const { data, error } = await admin.storage.from("assinaturas").download(caminho);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}

async function montarPdf(admin: Admin, c: Record<string, any>, reserva: Record<string, any> | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const normal = await doc.embedFont(StandardFonts.Helvetica);
  const negrito = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(`Termo de locação — ${limpar(c.nome_assinante)}`);
  doc.setAuthor("Sophia Festas");
  doc.setProducer("Sophia Festas — painel de gestão");
  doc.setCreationDate(new Date(c.assinado_em));
  doc.setModificationDate(new Date(c.assinado_em));   // mesmo arquivo para o mesmo contrato (reproduzível)

  const e = new Escritor(doc, normal, negrito);
  const codigo = `SF-${String(c.hash_documento).slice(0, 4).toUpperCase()}-${String(c.hash_documento).slice(4, 8).toUpperCase()}`;

  // cabeçalho
  e.paragrafo("Sophia Festas", { tam: 20, negrito: true, cor: COR_MARCA, depois: 0 });
  e.paragrafo(`Termo de locação — versão ${c.versao_numero}`, { tam: 12, cor: COR_SUAVE, depois: 4 });
  e.paragrafo(`Código de verificação: ${codigo}`, { tam: 9, cor: COR_SUAVE, depois: 6 });
  e.linhaFina();

  // dados da reserva
  if (reserva) {
    const d = (reserva.detalhes ?? {}) as Record<string, unknown>;
    const partes = [
      `Data da festa: ${reserva.data ? dataBR(String(reserva.data)) : "—"}`,
      reserva.tipo_evento ? `Tipo de evento: ${reserva.tipo_evento}` : null,
      d.start ? `Horário: ${d.start}${d.end ? " às " + d.end : ""}` : null,
      d.guests ? `Convidados: ${d.guests}` : null,
      reserva.total && Number(reserva.total) > 0 ? `Valor do evento: ${reais(reserva.total)}` : null,
    ].filter(Boolean) as string[];
    e.paragrafo("Reserva", { tam: 11, negrito: true, depois: 2 });
    partes.forEach((p) => e.paragrafo(p, { depois: 1 }));
    e.y -= 4;
    e.linhaFina();
  }

  // texto exato que o cliente viu
  desenharTexto(e, c.texto_snapshot);

  // checklist conferido
  e.y -= 8;
  e.garantir(60);
  e.paragrafo("Checklist de conferência da casa", { tam: 12, negrito: true, cor: COR_MARCA, depois: 2 });
  e.paragrafo("O locatário declarou que todos os itens abaixo estão presentes e em perfeito funcionamento.", { tam: 9, cor: COR_SUAVE, depois: 4 });
  const grupos = Array.isArray(c.checklist_assinado) ? c.checklist_assinado : [];
  for (const g of grupos) {
    e.paragrafo(`[${g.confirmado ? "X" : " "}] ${g.g}`, { negrito: true, depois: 1 });
    e.paragrafo((Array.isArray(g.itens) ? g.itens : []).join(", "), { tam: 9, recuo: 16, cor: COR_SUAVE, depois: 4 });
  }

  // assinatura
  e.garantir(250);
  e.y -= 8;
  e.linhaFina();
  e.paragrafo("Assinatura eletrônica", { tam: 12, negrito: true, cor: COR_MARCA, depois: 4 });

  const bytes = await baixarImagem(admin, c.assinatura_path);
  let desenhou = false;
  if (bytes) {
    try {
      const png = bytes[0] === 0x89 && bytes[1] === 0x50;
      const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
      if (png || jpg) {
        const img = png ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
        const escala = Math.min(240 / img.width, 90 / img.height, 1);
        const w = img.width * escala, h = img.height * escala;
        e.garantir(h + 12);
        e.pagina.drawRectangle({ x: MARGEM, y: e.y - h - 8, width: w + 16, height: h + 16, borderColor: rgb(0.8, 0.8, 0.84), borderWidth: 0.6 });
        e.pagina.drawImage(img, { x: MARGEM + 8, y: e.y - h, width: w, height: h });
        e.y -= h + 22;
        desenhou = true;
      }
    } catch { /* cai no aviso abaixo */ }
  }
  if (!desenhou) e.paragrafo("(imagem da assinatura desenhada guardada no sistema; formato não incorporável ao PDF)", { tam: 9, cor: COR_SUAVE });

  const linhas: [string, string][] = [
    ["Nome", c.nome_assinante],
    ["CPF", String(c.cpf_assinante).replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4")],
    ...(c.telefone_assinante ? [["Telefone", c.telefone_assinante] as [string, string]] : []),
    ["Assinado em", dataHoraBR(c.assinado_em) + " (horário de Brasília)"],
    ["Endereço IP", c.ip || "não registrado"],
    ["Aceite do termo / LGPD", `${c.aceite_termos ? "sim" : "não"} / ${c.aceite_lgpd ? "sim" : "não"}`],
    ["Foto do documento", c.documento_path ? "enviada (arquivada no sistema)" : "não enviada"],
  ];
  for (const [k, v] of linhas) e.paragrafo(`${k}: ${v}`, { depois: 1 });
  e.y -= 4;
  e.paragrafo(`Aceite eletrônico simples. Código ${codigo}. Hash (SHA-256): ${c.hash_documento}`, { tam: 7.5, cor: COR_SUAVE });
  if (c.user_agent) e.paragrafo(`Dispositivo: ${String(c.user_agent).slice(0, 160)}`, { tam: 7.5, cor: COR_SUAVE });

  // rodapé com numeração
  e.paginas.forEach((p, i) => {
    p.drawText(limpar(`Sophia Festas — ${codigo}`), { x: MARGEM, y: 30, size: 8, font: normal, color: COR_SUAVE });
    const t = `Página ${i + 1} de ${e.paginas.length}`;
    p.drawText(t, { x: A4[0] - MARGEM - normal.widthOfTextAtSize(t, 8), y: 30, size: 8, font: normal, color: COR_SUAVE });
  });

  return await doc.save();
}

// Coluna do snapshot em contracts (0010): dados da reserva congelados na assinatura.
const CAMPO_SNAPSHOT = ["reserva_snapshot"];

// Aceita as chaves do snapshot em português ou no formato de bookings.detalhes.
function normalizarSnapshot(snap: any): Record<string, any> | null {
  if (!snap) return null;
  const d = snap.detalhes ?? {};
  return {
    data: snap.data ?? snap.data_evento ?? null,
    tipo_evento: snap.tipo_evento ?? null,
    total: snap.total ?? null,
    detalhes: {
      start: snap.inicio ?? snap.start ?? d.start ?? null,
      end: snap.fim ?? snap.end ?? d.end ?? null,
      guests: snap.convidados ?? snap.guests ?? d.guests ?? null,
    },
  };
}

type Resultado = { ok: true; contract_id: string; pdf_path: string; ja_existia: boolean } | { ok: false; contract_id: string; erro: string; status: number };

async function gerar(admin: Admin, c: Record<string, any>): Promise<Resultado> {
  if (c.status !== "assinado") return { ok: false, contract_id: c.id, erro: "Contrato ainda não foi assinado.", status: 409 };
  // LGPD: contrato anonimizado (nome, CPF, assinatura apagados) não gera PDF — não há mais o que assinar nele.
  if (c.anonimizado_em) return { ok: false, contract_id: c.id, erro: "Contrato anonimizado (LGPD): PDF não pode ser gerado.", status: 410 };
  if (c.pdf_path) return { ok: true, contract_id: c.id, pdf_path: c.pdf_path, ja_existia: true };

  // Dados da reserva: do snapshot gravado no contrato (o que o cliente viu ao assinar), se existir;
  // senão, da reserva ao vivo. Ver CAMPO_SNAPSHOT.
  let reserva = normalizarSnapshot(CAMPO_SNAPSHOT.map((k) => c[k]).find((v) => v && typeof v === "object"));
  if (!reserva) {
    const { data } = await admin.from("bookings").select("data, tipo_evento, detalhes, total").eq("id", c.booking_id).maybeSingle();
    reserva = data;
  }
  const pdf = await montarPdf(admin, c, reserva);

  const caminho = `${c.id}/contrato.pdf`;
  const { error: upErr } = await admin.storage.from("contratos").upload(caminho, pdf, { contentType: "application/pdf", upsert: false });
  if (upErr && !/exists|duplicate/i.test(upErr.message)) return { ok: false, contract_id: c.id, erro: `Falha ao salvar o PDF: ${upErr.message}`, status: 500 };

  // única alteração permitida em contrato assinado (trigger do banco): anexar o pdf_path uma vez
  const { error: updErr } = await admin.from("contracts").update({ pdf_path: caminho }).eq("id", c.id).is("pdf_path", null).eq("status", "assinado");
  if (updErr) return { ok: false, contract_id: c.id, erro: `PDF salvo, mas não foi possível gravar o caminho: ${updErr.message}`, status: 500 };
  return { ok: true, contract_id: c.id, pdf_path: caminho, ja_existia: false };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  const pre = preflight(req);
  if (pre) return pre;
  if (req.method !== "POST") return json(req, { erro: "Use POST." }, 405);

  try {
    const admin = adminClient();
    const corpo = await lerJson(req);
    const chamador = await identificar(req, admin);

    // lote (cron ou equipe)
    if (corpo.pendentes === true) {
      if (!chamador) return json(req, { erro: "Não autorizado." }, 401);
      const { data: lista, error } = await admin.from("contracts").select("*").eq("status", "assinado").is("pdf_path", null).is("anonimizado_em", null)
        .order("assinado_em", { ascending: true }).limit(10);
      if (error) return json(req, { erro: error.message }, 500);
      const resultados: Resultado[] = [];
      for (const c of lista ?? []) resultados.push(await gerar(admin, c));
      return json(req, { ok: true, processados: resultados.length, gerados: resultados.filter((r) => r.ok && !r.ja_existia).length, falhas: resultados.filter((r) => !r.ok) });
    }

    // um contrato
    let contrato: Record<string, any> | null = null;
    const porToken = typeof corpo.token === "string" && /^[0-9a-f]{64}$/.test(corpo.token);
    if (typeof corpo.contract_id === "string" && UUID.test(corpo.contract_id)) {
      if (!chamador) return json(req, { erro: "Não autorizado." }, 401);
      ({ data: contrato } = await admin.from("contracts").select("*").eq("id", corpo.contract_id).maybeSingle());
    } else if (porToken) {
      // o próprio token (segredo de quem assinou) autoriza: só gera/consulta o PDF do contrato dele
      ({ data: contrato } = await admin.from("contracts").select("*").eq("token", corpo.token as string).maybeSingle());
    } else {
      return json(req, { erro: "Informe contract_id ou token." }, 400);
    }
    if (!contrato) return json(req, { erro: "Contrato não encontrado." }, 404);

    const r = await gerar(admin, contrato);
    if (!r.ok) return json(req, { erro: r.erro }, r.status);

    const resposta: Record<string, unknown> = { ok: true, ja_existia: r.ja_existia };
    if (chamador) {
      resposta.pdf_path = r.pdf_path;
      if (corpo.url === true) {
        const { data: link } = await admin.storage.from("contratos").createSignedUrl(r.pdf_path, 600, { download: `contrato-sophia-festas-${r.contract_id.slice(0, 8)}.pdf` });
        resposta.url = link?.signedUrl ?? null;      // vale 10 minutos
        resposta.expira_em_segundos = 600;
      }
    }
    return json(req, resposta);
  } catch (err) {
    console.error("generate-contract-pdf:", err);
    return json(req, { erro: "Erro interno ao gerar o PDF." }, 500);
  }
});
