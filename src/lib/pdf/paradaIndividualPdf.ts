import { jsPDF } from "jspdf";
import {
  montarLinhasPdfParada,
  nomeArquivoParadaIndividual,
  type DadosParadaIndividual,
} from "@/lib/paradaIndividual";

const ROXO: [number, number, number] = [74, 20, 140]; // #4A148C
const LARANJA: [number, number, number] = [249, 115, 22];
const NAVY: [number, number, number] = [30, 27, 75];
const CINZA: [number, number, number] = [100, 116, 139];
const BORDA: [number, number, number] = [226, 232, 240];

export interface ImagemPdfParada {
  dataUrl: string;
  formato: string;
}

function detectarFormato(mime: string): string {
  if (mime.includes("png")) return "PNG";
  if (mime.includes("webp")) return "WEBP";
  return "JPEG";
}

function blobParaDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function carregarElementoImagem(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Falha ao carregar imagem"));
    img.src = dataUrl;
  });
}

async function otimizarImagem(
  dataUrl: string,
  mime: string,
  maxW = 1200,
  maxH = 1200,
  qualidade = 0.82,
): Promise<{ dataUrl: string; formato: string }> {
  const formatoOriginal = detectarFormato(mime);
  try {
    const img = await carregarElementoImagem(dataUrl);
    const w0 = img.naturalWidth || img.width;
    const h0 = img.naturalHeight || img.height;
    if (!w0 || !h0) return { dataUrl, formato: formatoOriginal };
    const escala = Math.min(1, maxW / w0, maxH / h0);
    const w = Math.max(1, Math.round(w0 * escala));
    const h = Math.max(1, Math.round(h0 * escala));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return { dataUrl, formato: formatoOriginal };
    ctx.drawImage(img, 0, 0, w, h);
    const manterPng = /png|webp/i.test(mime);
    const outMime = manterPng ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outMime, manterPng ? undefined : qualidade),
    );
    if (!blob) return { dataUrl, formato: formatoOriginal };
    const comprimida = await blobParaDataUrl(blob);
    if (comprimida.length >= dataUrl.length) return { dataUrl, formato: formatoOriginal };
    return { dataUrl: comprimida, formato: detectarFormato(outMime) };
  } catch {
    return { dataUrl, formato: formatoOriginal };
  }
}

async function carregarImagemPdf(url?: string | null): Promise<ImagemPdfParada | null> {
  const alvo = String(url ?? "").trim();
  if (!alvo) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(alvo, { signal: controller.signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) return null;
    const dataUrl = await blobParaDataUrl(blob);
    if (!dataUrl.startsWith("data:image/")) return null;
    return await otimizarImagem(dataUrl, blob.type);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function limitarTexto(valor: unknown, max = 110): string {
  const t = String(valor ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * Gera o PDF A4 individual de UMA única parada (isolado, sem dados de outras
 * paradas), com cabeçalho institucional, dados completos, fotos rotuladas e
 * assinatura em quadro próprio. Imagens carregadas/comprimidas em paralelo.
 */
export async function gerarParadaIndividualPdfBlob(dados: DadosParadaIndividual): Promise<{
  blob: Blob;
  filename: string;
}> {
  const fotos = dados.fotos || [];
  const [fotosImgs, assinaturaImg] = await Promise.all([
    Promise.all(fotos.map((f) => carregarImagemPdf(f.url))),
    dados.assinaturaUrl ? carregarImagemPdf(dados.assinaturaUrl) : Promise.resolve(null),
  ]);

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const PAGE_W = doc.internal.pageSize.getWidth();
  const PAGE_H = doc.internal.pageSize.getHeight();
  const MARGIN = 14;
  const CONTENT_W = PAGE_W - MARGIN * 2;
  let y = 0;

  const cabecalho = () => {
    doc.setFillColor(ROXO[0], ROXO[1], ROXO[2]);
    doc.rect(0, 0, PAGE_W, 30, "F");
    doc.setFillColor(LARANJA[0], LARANJA[1], LARANJA[2]);
    doc.rect(0, 30, PAGE_W, 1.4, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text("CONEXÃO EXPRESS", MARGIN, 12);
    doc.setFontSize(10.5);
    doc.text("DOSSIÊ DE PARADAS & EVIDÊNCIAS — PARADA", MARGIN, 19);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.3);
    const sub = limitarTexto(
      `${dados.codigoAlocacao || dados.operacao || dados.osNumero || ""} · ${dados.cliente || ""} · ${dados.destinatario || ""}`,
      120,
    );
    doc.text(sub, MARGIN, 25);
    y = 38;
  };

  const novaPagina = () => {
    doc.addPage();
    cabecalho();
  };

  const garantirEspaco = (altura: number) => {
    if (y + altura > PAGE_H - 18) novaPagina();
  };

  const tituloSecao = (titulo: string) => {
    garantirEspaco(12);
    doc.setFillColor(ROXO[0], ROXO[1], ROXO[2]);
    doc.roundedRect(MARGIN, y - 4, CONTENT_W, 7, 1.5, 1.5, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(titulo, MARGIN + 3, y + 1);
    y += 9;
  };

  cabecalho();

  tituloSecao("DADOS DA PARADA");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const linhas = montarLinhasPdfParada(dados).filter(
    (l) => !l.startsWith("Fotos rotuladas:") && !l.startsWith("Assinatura:"),
  );
  for (const linha of linhas) {
    const partes = doc.splitTextToSize(linha, CONTENT_W - 4);
    for (const parte of partes) {
      garantirEspaco(6);
      doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
      doc.text(parte, MARGIN + 1, y);
      y += 4.6;
    }
  }
  y += 3;

  tituloSecao("EVIDÊNCIAS FOTOGRÁFICAS");
  if (fotos.length === 0) {
    doc.setTextColor(CINZA[0], CINZA[1], CINZA[2]);
    doc.setFont("helvetica", "italic");
    doc.setFontSize(8.5);
    doc.text("Sem evidências registradas para esta parada.", MARGIN + 1, y);
    y += 10;
  } else {
    const cols = 2;
    const gap = 4;
    const tileW = (CONTENT_W - gap) / cols;
    const frameH = 44;
    const labelH = 7;
    for (let i = 0; i < fotos.length; i += cols) {
      const par = fotos.slice(i, i + cols);
      garantirEspaco(frameH + labelH + 6);
      par.forEach((foto, col) => {
        const x = MARGIN + col * (tileW + gap);
        doc.setDrawColor(BORDA[0], BORDA[1], BORDA[2]);
        doc.setFillColor(255, 255, 255);
        doc.rect(x, y, tileW, frameH, "FD");
        const img = fotosImgs[i + col];
        if (img) {
          try {
            const props = doc.getImageProperties(img.dataUrl);
            const ratio = props.width / props.height;
            let w = tileW - 6;
            let h = w / ratio;
            if (h > frameH - 4) {
              h = frameH - 4;
              w = h * ratio;
            }
            doc.addImage(
              img.dataUrl,
              img.formato,
              x + (tileW - w) / 2,
              y + (frameH - h) / 2,
              w,
              h,
              undefined,
              "FAST",
            );
          } catch {
            doc.setTextColor(CINZA[0], CINZA[1], CINZA[2]);
            doc.setFontSize(7);
            doc.text("Imagem não disponível", x + tileW / 2, y + frameH / 2, { align: "center" });
          }
        } else {
          doc.setTextColor(CINZA[0], CINZA[1], CINZA[2]);
          doc.setFontSize(7);
          doc.text("Imagem não disponível", x + tileW / 2, y + frameH / 2, { align: "center" });
        }
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(BORDA[0], BORDA[1], BORDA[2]);
        doc.rect(x, y + frameH, tileW, labelH, "FD");
        doc.setTextColor(ROXO[0], ROXO[1], ROXO[2]);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(7.5);
        doc.text(limitarTexto(foto.label, 46), x + 2, y + frameH + 4.6);
      });
      y += frameH + labelH + 5;
    }
  }

  if (assinaturaImg) {
    garantirEspaco(60);
    tituloSecao("ASSINATURA");
    const boxW = Math.min(CONTENT_W, 140);
    const boxH = 44;
    doc.setDrawColor(BORDA[0], BORDA[1], BORDA[2]);
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(MARGIN, y, boxW, boxH, 2, 2, "FD");
    try {
      const props = doc.getImageProperties(assinaturaImg.dataUrl);
      const ratio = props.width / props.height;
      let w = boxW - 8;
      let h = w / ratio;
      if (h > boxH - 6) {
        h = boxH - 6;
        w = h * ratio;
      }
      doc.addImage(
        assinaturaImg.dataUrl,
        assinaturaImg.formato,
        MARGIN + (boxW - w) / 2,
        y + (boxH - h) / 2,
        w,
        h,
        undefined,
        "FAST",
      );
    } catch {
      doc.setTextColor(CINZA[0], CINZA[1], CINZA[2]);
      doc.setFontSize(8);
      doc.text("Assinatura não disponível", MARGIN + boxW / 2, y + boxH / 2, { align: "center" });
    }
    y += boxH + 4;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(
      limitarTexto(
        `Assinatura Digital do Recebedor${dados.recebedor ? ` — ${dados.recebedor}` : ""}${dados.documentoRecebedor ? ` (${dados.documentoRecebedor})` : ""}`,
        110,
      ),
      MARGIN,
      y,
    );
    y += 6;
  }

  const totalPaginas = doc.getNumberOfPages();
  for (let pagina = 1; pagina <= totalPaginas; pagina += 1) {
    doc.setPage(pagina);
    doc.setDrawColor(ROXO[0], ROXO[1], ROXO[2]);
    doc.setLineWidth(0.4);
    doc.line(MARGIN, PAGE_H - 13, PAGE_W - MARGIN, PAGE_H - 13);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(CINZA[0], CINZA[1], CINZA[2]);
    doc.text(
      "CONEXÃO EXPRESS — Dossiê de Paradas & Evidências — documento individual da parada",
      MARGIN,
      PAGE_H - 8.5,
    );
    doc.text(`Página ${pagina} de ${totalPaginas}`, PAGE_W - MARGIN, PAGE_H - 8.5, { align: "right" });
  }

  const blob = doc.output("blob");
  return { blob, filename: nomeArquivoParadaIndividual(dados) };
}

export async function baixarPdfParadaIndividual(dados: DadosParadaIndividual): Promise<void> {
  const { blob, filename } = await gerarParadaIndividualPdfBlob(dados);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
