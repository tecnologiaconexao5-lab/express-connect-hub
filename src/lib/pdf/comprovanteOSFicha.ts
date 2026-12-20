import { jsPDF } from "jspdf";
import {
  drawContentHeader,
  drawContentFooter,
  drawInfoBlock,
  loadLogo,
  BORDER,
  NAVY,
  ORANGE,
  TEXT_BODY,
  TEXT_MUTED,
} from "@/lib/pdf/foundation";
import { rotuloNumeroOS } from "@/lib/protocoloWhatsapp";

const MARGIN = 15;

interface EvidenciaFicha {
  url: string;
  label: string;
}

export interface PontoFichaComprovante {
  rotulo: string;
  enderecoCompleto: string;
  statusLabel: string;
  statusConcluido: boolean;
  recebedor?: string | null;
  documentoRecebedor?: string | null;
  parentesco?: string | null;
  dataHora?: string | null;
  observacao?: string | null;
  evidencia: EvidenciaFicha[];
}

export interface ComprovanteOSFichaInput {
  numero: string;
  cliente: string;
  prestador?: string | null;
  placa?: string | null;
  veiculoTipo?: string | null;
  status?: string | null;
  pontos: PontoFichaComprovante[];
}

interface ImagemCarregada {
  dataUrl: string;
  formato: string;
}

/** Carrega uma imagem para dataURL com timeout — nunca derruba a geração do PDF. */
async function carregarImagem(url?: string | null): Promise<ImagemCarregada | null> {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.type.startsWith("image/")) return null;
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith("data:image/")) return null;
    const formato = blob.type.includes("png")
      ? "PNG"
      : blob.type.includes("webp")
        ? "WEBP"
        : "JPEG";
    return { dataUrl, formato };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function fmtDataHora(d?: string | null): string {
  if (!d) return "Não informado";
  const raw = String(d).trim();
  // Timestamp SEM fuso (timestamp without time zone) já representa a hora local
  // de São Paulo — formatar os componentes brutos evita deslocar o dia/hora.
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  const temFuso = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (m && !temFuso) {
    return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  }
  const dt = new Date(raw);
  if (isNaN(dt.getTime())) return "Não informado";
  // Com fuso explícito → converter fielmente para America/Sao_Paulo.
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

function numeroSeguro(valor?: string | null): string {
  return String(valor || "OS").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60);
}

/**
 * Ficha de Comprovantes da OS — PDF real (download `Comprovante_{numero}.pdf`).
 * Cabeçalho corporativo, todos os pontos da rota (Coleta + Entrega 1..N) e as
 * evidências (fotos/assinatura) de cada ponto, com tratamento de CORS/imagens.
 */
export async function gerarFichaComprovanteOS(input: ComprovanteOSFichaInput): Promise<void> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const contentW = pageW - MARGIN * 2;
  const numero = input.numero || "OS";
  const logo = await loadLogo();

  let y = drawContentHeader(doc, pageW, MARGIN, logo, {
    title: "COMPROVANTES DA ORDEM DE SERVIÇO",
    subtitle: `${rotuloNumeroOS(numero)} • ${input.cliente || "Cliente"}`,
    pageLabel: "COMPROVANTES",
  });

  y = drawInfoBlock(doc, MARGIN, y, contentW, "IDENTIFICAÇÃO", [
    { label: "OS", value: numero },
    { label: "Cliente", value: input.cliente || "—", col: "right" },
    { label: "Prestador", value: input.prestador || "—" },
    { label: "Placa", value: input.placa || "—", col: "right" },
    { label: "Veículo", value: input.veiculoTipo || "—" },
    { label: "Status da OS", value: input.status || "—", col: "right" },
  ]);

  const novaPagina = () => {
    doc.addPage();
    y = drawContentHeader(doc, pageW, MARGIN, null, {
      title: "COMPROVANTES DA ORDEM DE SERVIÇO",
      subtitle: `${rotuloNumeroOS(numero)} • ${input.cliente || "Cliente"}`,
      pageLabel: "COMPROVANTES",
    });
  };

  const garantirEspaco = (altura: number) => {
    if (y + altura > pageH - 25) novaPagina();
  };

  for (const ponto of input.pontos) {
    garantirEspaco(34);

    // Faixa do ponto (título + status)
    doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.roundedRect(MARGIN, y, contentW, 9, 1.5, 1.5, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(255, 255, 255);
    doc.text(String(ponto.rotulo).toUpperCase(), MARGIN + 3, y + 6);
    doc.text(ponto.statusLabel || (ponto.statusConcluido ? "Concluída" : "Pendente"), pageW - MARGIN - 3, y + 6, {
      align: "right",
    });
    y += 12;

    // Endereço
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text("ENDEREÇO", MARGIN, y);
    y += 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
    const linhasEndereco = doc.splitTextToSize(ponto.enderecoCompleto || "Endereço não informado", contentW);
    doc.text(linhasEndereco, MARGIN, y);
    y += linhasEndereco.length * 4.2 + 2;

    // Dados do recebedor / baixa
    const detalhes: { label: string; value: string }[] = [
      { label: "Recebedor", value: ponto.recebedor || "—" },
      { label: "Documento", value: ponto.documentoRecebedor || "—" },
      { label: "Parentesco/Função", value: ponto.parentesco || "—" },
      { label: "Data/Hora da baixa", value: fmtDataHora(ponto.dataHora) },
    ];
    doc.setFontSize(8);
    for (const d of detalhes) {
      garantirEspaco(5);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(`${d.label}:`, MARGIN, y);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
      doc.text(String(d.value), MARGIN + 38, y);
      y += 4.2;
    }

    // Observação
    if (ponto.observacao) {
      garantirEspaco(8);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text("OBSERVAÇÃO", MARGIN, y);
      y += 4;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
      const obs = doc.splitTextToSize(ponto.observacao, contentW);
      doc.text(obs, MARGIN, y);
      y += obs.length * 4 + 2;
    }

    // Evidências (fotos/assinatura) deste ponto
    const evidencias = ponto.evidencia || [];
    if (evidencias.length === 0) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text("Sem evidências registradas para este ponto.", MARGIN, y + 2);
      y += 8;
    } else {
      const colW = (contentW - 6) / 2;
      const imgH = 44;
      const imagens = await Promise.all(evidencias.map(async (ev) => ({ ev, img: await carregarImagem(ev.url) })));
      for (let i = 0; i < imagens.length; i += 2) {
        garantirEspaco(imgH + 10);
        const par = imagens.slice(i, i + 2);
        par.forEach((item, col) => {
          const x = MARGIN + col * (colW + 6);
          doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
          doc.setLineWidth(0.3);
          doc.rect(x, y, colW, imgH, "S");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(7);
          doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
          doc.text(item.ev.label, x + 2, y + 4.5);
          if (item.img) {
            try {
              const props = doc.getImageProperties(item.img.dataUrl);
              const maxW = colW - 6;
              const maxH = imgH - 10;
              const ratio = props.width / props.height;
              let w = maxW;
              let h = w / ratio;
              if (h > maxH) {
                h = maxH;
                w = h * ratio;
              }
              doc.addImage(
                item.img.dataUrl,
                item.img.formato,
                x + (colW - w) / 2,
                y + 7 + (maxH - h) / 2,
                w,
                h,
                undefined,
                "FAST",
              );
            } catch {
              doc.setFont("helvetica", "normal");
              doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
              doc.text("Falha ao incorporar imagem", x + colW / 2, y + imgH / 2, { align: "center" });
            }
          } else {
            doc.setFont("helvetica", "normal");
            doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
            doc.text("Imagem não disponível", x + colW / 2, y + imgH / 2, { align: "center" });
          }
        });
        y += imgH + 6;
      }
    }

    // Divisor entre pontos
    linhaHoriz(doc, MARGIN, y, contentW);
    y += 6;
  }

  garantirEspaco(10);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
  doc.text(
    `Documento gerado em ${fmtDataHora(new Date().toISOString())} — Conexão Express Transportes.`,
    MARGIN,
    y,
  );

  drawContentFooter(doc, pageW, pageH, MARGIN);
  doc.save(`Comprovante_${numeroSeguro(numero)}.pdf`);
}

function linhaHoriz(doc: jsPDF, x: number, y: number, w: number) {
  doc.setDrawColor(ORANGE[0], ORANGE[1], ORANGE[2]);
  doc.setLineWidth(0.4);
  doc.line(x, y, x + w, y);
}

export default gerarFichaComprovanteOS;
