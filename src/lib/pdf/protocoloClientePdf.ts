import { jsPDF } from "jspdf";
import {
  dataBRDe,
  dataHoraLegivel,
  resolverStatusProtocolo,
  rotuloNumeroOS,
  type StatusProtocoloEntrega,
} from "@/lib/protocoloWhatsapp";
import { BORDER, NAVY, ORANGE, TEXT_BODY, TEXT_MUTED } from "@/lib/pdf/foundation";

const MARGIN = 14;
const PAGE_W = 210;
const PAGE_H = 297;
const CONTENT_W = PAGE_W - MARGIN * 2;

export interface EvidenciaProtocolo {
  url: string;
  label?: string | null;
  legenda?: string | null;
}

export interface PontoProtocoloEntrega {
  sequencia: number;
  tipo?: string | null;
  rotulo: string;
  enderecoCompleto?: string | null;
  destinatario?: string | null;
  nomeLocal?: string | null;
  recebedor?: string | null;
  documentoRecebedor?: string | null;
  parentesco?: string | null;
  dataHora?: string | null;
  dataHoraEntrega?: string | null;
  statusConcluido?: boolean;
  statusLabel?: string | null;
  evidencia?: EvidenciaProtocolo[];
}

export interface ProtocoloEntregaInput {
  numero: string;
  cliente: string;
  prestador?: string | null;
  placa?: string | null;
  veiculoTipo?: string | null;
  tipoServico?: string | null;
  status?: string | null;
  dataEmissao?: string | null;
  pontos: PontoProtocoloEntrega[];
}

interface ImagemPdf {
  dataUrl: string;
  formato: string;
}

interface LogoPdf {
  dataUrl: string;
  formato: string;
  largura: number;
  altura: number;
}

let _logoColoridoCache: LogoPdf | null = null;

function detectarFormato(tipo: string): string {
  if (tipo.includes("png")) return "PNG";
  if (tipo.includes("webp")) return "WEBP";
  return "JPEG";
}

async function blobParaDataUrl(blob: Blob): Promise<string> {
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

/**
 * Reduz resolução/peso das imagens antes de embutir no PDF (velocidade e tamanho).
 * Sempre faz fallback para a imagem original se o canvas falhar.
 */
async function otimizarImagemPdf(
  dataUrl: string,
  mime: string,
  maxW: number,
  maxH: number,
  qualidade = 0.82,
): Promise<ImagemPdf> {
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
    const manterPng = /png|webp|gif/.test(mime);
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

async function carregarLogoColorido(): Promise<LogoPdf | null> {
  if (_logoColoridoCache) return _logoColoridoCache;
  try {
    const resp = await fetch("/logos/logo-conexao-colorido.png");
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) return null;
    const dataUrl = await blobParaDataUrl(blob);
    if (!dataUrl.startsWith("data:image/")) return null;
    const otimizada = await otimizarImagemPdf(dataUrl, blob.type, 640, 640, 0.9);
    let largura = 1536;
    let altura = 1024;
    try {
      const img = await carregarElementoImagem(otimizada.dataUrl);
      largura = img.naturalWidth || largura;
      altura = img.naturalHeight || altura;
    } catch {
      // mantém dimensões padrão
    }
    _logoColoridoCache = {
      dataUrl: otimizada.dataUrl,
      formato: otimizada.formato,
      largura,
      altura,
    };
    return _logoColoridoCache;
  } catch {
    return null;
  }
}

async function carregarImagemUrl(url?: string | null): Promise<ImagemPdf | null> {
  if (!url) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) return null;
    const dataUrl = await blobParaDataUrl(blob);
    if (!dataUrl.startsWith("data:image/")) return null;
    return await otimizarImagemPdf(dataUrl, blob.type, 1200, 1200, 0.82);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function limitarTexto(valor: unknown, max: number): string {
  const t = String(valor ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "—";
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function fmtDataHora(valor?: string | null): string {
  const legivel = dataHoraLegivel(valor);
  return legivel === "—" ? "—" : legivel;
}

function fmtData(valor?: string | null): string {
  const d = dataBRDe(valor);
  return d === "—" ? dataBRDe(new Date().toISOString()) : d;
}

function drawLogo(doc: jsPDF, logo: LogoPdf | null, x: number, y: number, maxW: number, maxH: number) {
  if (logo) {
    const ratio = logo.largura / logo.altura;
    let w = maxW;
    let h = w / ratio;
    if (h > maxH) {
      h = maxH;
      w = h * ratio;
    }
    try {
      doc.addImage(logo.dataUrl, logo.formato, x, y, w, h, undefined, "FAST");
      return;
    } catch {
      // fallback textual abaixo
    }
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.text("CONEXÃO EXPRESS", x, y + maxH / 2 + 2);
}

function drawCabecalhoCompleto(
  doc: jsPDF,
  logo: LogoPdf | null,
  input: ProtocoloEntregaInput,
): number {
  drawLogo(doc, logo, MARGIN, 11, 56, 22);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.text("PROTOCOLO DE ENTREGA DE MERCADORIAS", MARGIN, 40.5);

  // Caixa de metadados alinhada à direita
  const boxW = 72;
  const boxH = 30;
  const boxX = PAGE_W - MARGIN - boxW;
  const boxY = 11;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
  doc.setLineWidth(0.3);
  doc.roundedRect(boxX, boxY, boxW, boxH, 1.5, 1.5, "FD");

  const linhasMeta: Array<{ label: string; valor: string }> = [
    { label: "Nº PROTOCOLO:", valor: `#${input.numero || "OS"}` },
    { label: "DATA:", valor: fmtData(input.dataEmissao) },
    { label: "EMISSÃO:", valor: "Conexão Express" },
  ];
  linhasMeta.forEach((linha, idx) => {
    const rowY = boxY + 6 + idx * 9;
    if (idx > 0) {
      doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
      doc.setLineWidth(0.2);
      doc.line(boxX + 3, boxY + idx * 9 + 1.2, boxX + boxW - 3, boxY + idx * 9 + 1.2);
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.4);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(linha.label, boxX + 4, rowY);
    doc.setFontSize(idx === 0 ? 8.1 : 7.6);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(limitarTexto(linha.valor, idx === 0 ? 28 : 30), boxX + boxW - 4, rowY + 4.2, { align: "right" });
  });

  doc.setDrawColor(ORANGE[0], ORANGE[1], ORANGE[2]);
  doc.setLineWidth(0.6);
  doc.line(MARGIN, 45, PAGE_W - MARGIN, 45);

  return 51;
}

function drawCabecalhoContinuacao(doc: jsPDF, input: ProtocoloEntregaInput): number {
  doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.rect(0, 0, PAGE_W, 11, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(255, 255, 255);
  doc.text("PROTOCOLO DE ENTREGA DE MERCADORIAS", MARGIN, 7);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(226, 232, 240);
  doc.text(limitarTexto(rotuloNumeroOS(input.numero), 30), PAGE_W - MARGIN, 7, { align: "right" });
  doc.setDrawColor(ORANGE[0], ORANGE[1], ORANGE[2]);
  doc.setLineWidth(0.5);
  doc.line(0, 11, PAGE_W, 11);
  return 19;
}

function drawTituloSecao(doc: jsPDF, y: number, titulo: string): number {
  doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.rect(MARGIN, y + 0.4, 2.2, 4.2, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
  doc.text(titulo, MARGIN + 5, y + 4.2);
  doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
  doc.setLineWidth(0.25);
  doc.line(MARGIN, y + 6.4, PAGE_W - MARGIN, y + 6.4);
  return y + 8.6;
}

function drawInformacoesGerais(
  doc: jsPDF,
  y: number,
  input: ProtocoloEntregaInput,
  statusProtocolo: StatusProtocoloEntrega,
): number {
  y = drawTituloSecao(doc, y, "INFORMAÇÕES GERAIS");
  const veiculo = [input.veiculoTipo, input.placa].filter(Boolean).join(" • ");
  const cells = [
    { label: "Cliente", value: limitarTexto(input.cliente, 58) },
    { label: "Status", value: statusProtocolo },
    { label: "Tipo de Serviço", value: limitarTexto(input.tipoServico || "Transporte de Mercadorias", 58) },
    { label: "Nº OS / Veículo", value: limitarTexto(`${input.numero || "OS"}${veiculo ? ` / ${veiculo}` : ""}`, 58) },
  ];
  const cellH = 10;
  const totalH = cellH * 2;
  const colW = CONTENT_W / 2;

  doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
  doc.setLineWidth(0.3);
  doc.setFillColor(255, 255, 255);
  doc.rect(MARGIN, y, CONTENT_W, totalH, "FD");
  doc.line(MARGIN + colW, y, MARGIN + colW, y + totalH);
  doc.line(MARGIN, y + cellH, MARGIN + CONTENT_W, y + cellH);

  cells.forEach((cell, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = MARGIN + col * colW + 3;
    const cy = y + row * cellH;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text(cell.label.toUpperCase(), x, cy + 3.4);
    doc.setFontSize(7.8);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(cell.value, x, cy + 7.5);
  });

  return y + totalH + 5;
}

interface BlocoPontoCalculado {
  linhasEndereco: string[];
  campos: Array<{ label: string; value: string }>;
  fotos: Array<{ url: string; legenda: string; img: ImagemPdf | null }>;
  alturaCampos: number;
  alturaFotos: number;
  alturaTotal: number;
}

function montarCamposPonto(ponto: PontoProtocoloEntrega): Array<{ label: string; value: string }> {
  const campos: Array<{ label: string; value: string }> = [
    { label: "Destinatário", value: limitarTexto(ponto.destinatario || ponto.nomeLocal || "—", 46) },
    { label: "Entregue para / Portaria", value: limitarTexto(ponto.recebedor || "—", 46) },
    { label: "Documento (RG/CPF)", value: limitarTexto(ponto.documentoRecebedor || "—", 46) },
  ];
  if (ponto.parentesco && String(ponto.parentesco).trim()) {
    campos.push({ label: "Parentesco / Função", value: limitarTexto(ponto.parentesco, 46) });
  }
  const dataBaixa = ponto.dataHoraEntrega || ponto.dataHora;
  if (dataBaixa && String(dataBaixa).trim()) {
    campos.push({ label: "Data/Hora da baixa", value: fmtDataHora(dataBaixa) });
  }
  return campos;
}

function calcularBlocoPonto(
  doc: jsPDF,
  ponto: PontoProtocoloEntrega,
  imagens: Map<string, ImagemPdf | null>,
): BlocoPontoCalculado {
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  const endereco = ponto.enderecoCompleto || "Endereço não informado";
  const linhasEndereco = doc.splitTextToSize(String(endereco), CONTENT_W - 2).slice(0, 3);
  const campos = montarCamposPonto(ponto);
  const rowsCampos = Math.ceil(campos.length / 2);
  const alturaCampos = rowsCampos * 9;
  const evid = Array.isArray(ponto.evidencia) ? ponto.evidencia : [];
  const fotos = evid
    .filter((e) => Boolean(e?.url))
    .map((e, idx) => ({
      url: e.url,
      legenda: limitarTexto(e.legenda || e.label || `Foto ${idx + 1}`, 64),
      img: imagens.get(e.url) || null,
    }));
  const numRows = fotos.length > 0 ? Math.ceil(fotos.length / 2) : 0;
  const alturaFotos = fotos.length > 0 ? numRows * 54 : 9;
  const enderecoH = Math.max(1, linhasEndereco.length) * 4.2;
  const alturaTotal = 9 + 2 + 3.4 + enderecoH + 2 + alturaCampos + 2 + alturaFotos + 5;
  return { linhasEndereco, campos, fotos, alturaCampos, alturaFotos, alturaTotal };
}

/**
 * Gera o PDF oficial "PROTOCOLO DE ENTREGA DE MERCADORIAS" voltado ao cliente.
 * Retorna o Blob (para preview/upload) e o nome do arquivo.
 */
export async function gerarProtocoloEntregaPdfBlob(input: ProtocoloEntregaInput): Promise<{
  blob: Blob;
  filename: string;
  statusProtocolo: StatusProtocoloEntrega;
}> {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const statusProtocolo = resolverStatusProtocolo(
    input.pontos.map((p) => ({ statusConcluido: !!p.statusConcluido, tipo: p.tipo })),
  );

  // Pré-carrega logo + todas as imagens (fotos/assinaturas) EM PARALELO,
  // cada uma com fallback seguro por URL/compressão.
  const logoPromise = carregarLogoColorido();
  const urls = new Set<string>();
  for (const ponto of input.pontos) {
    for (const ev of ponto.evidencia || []) {
      if (ev?.url) urls.add(ev.url);
    }
  }
  const imagens = new Map<string, ImagemPdf | null>();
  const imagensPromise = Promise.all(
    Array.from(urls).map(async (url) => {
      imagens.set(url, await carregarImagemUrl(url));
    }),
  );
  const [logo] = await Promise.all([logoPromise, imagensPromise]);

  const CONTENT_BOTTOM = PAGE_H - 32;
  let y = drawCabecalhoCompleto(doc, logo, input);

  const novaPagina = () => {
    doc.addPage();
    y = drawCabecalhoContinuacao(doc, input);
  };

  y = drawInformacoesGerais(doc, y, input, statusProtocolo);
  y = drawTituloSecao(doc, y, "COMPROVAÇÃO DE ENTREGA POR PONTO");

  let fotoGlobal = 0;

  for (const ponto of input.pontos) {
    const bloco = calcularBlocoPonto(doc, ponto, imagens);
    const maxAlturaPagina = CONTENT_BOTTOM - 19;

    // Mantém o bloco inteiro na mesma página quando ele cabe em uma página.
    if (bloco.alturaTotal <= maxAlturaPagina && y + bloco.alturaTotal > CONTENT_BOTTOM) {
      novaPagina();
    }

    const temEspacoCabecalhoPonto = y + 9 + 2 + 12 + 18 <= CONTENT_BOTTOM;
    if (!temEspacoCabecalhoPonto) novaPagina();

    const tituloPonto = limitarTexto(
      `PONTO ${ponto.sequencia}: ${ponto.rotulo || "PONTO"}${ponto.enderecoCompleto ? ` — ${ponto.enderecoCompleto}` : ""}`,
      108,
    );
    doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.rect(MARGIN, y, CONTENT_W, 9, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(tituloPonto.toUpperCase(), MARGIN + 3, y + 6);
    y += 11;

    // Endereço
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text("ENDEREÇO", MARGIN, y + 2.6);
    y += 3.6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.6);
    doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
    doc.text(bloco.linhasEndereco, MARGIN, y + 1.2);
    y += Math.max(1, bloco.linhasEndereco.length) * 4.2 + 2;

    // Campos em grade de 2 colunas
    const colW = CONTENT_W / 2;
    bloco.campos.forEach((campo, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const cx = MARGIN + col * colW;
      const cy = y + row * 9;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(5.6);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text(campo.label.toUpperCase(), cx, cy + 2.8);
      doc.setFontSize(7.5);
      doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
      doc.text(campo.value, cx, cy + 6.8);
    });
    y += bloco.alturaCampos + 2;

    // Fotos em grade 2 colunas com barra de legenda
    if (bloco.fotos.length === 0) {
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
      doc.setLineWidth(0.25);
      doc.rect(MARGIN, y, CONTENT_W, 9, "FD");
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7.2);
      doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
      doc.text("Sem fotos anexadas para este ponto.", MARGIN + 3, y + 5.6);
      y += 9;
    } else {
      const colFotoW = (CONTENT_W - 4) / 2;
      const frameH = 44;
      const captionH = 7;
      for (let i = 0; i < bloco.fotos.length; i += 2) {
        if (y + frameH + captionH + 3 > CONTENT_BOTTOM) {
          novaPagina();
          doc.setFillColor(NAVY[0], NAVY[1], NAVY[2]);
          doc.rect(MARGIN, y, CONTENT_W, 8, "F");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(7.6);
          doc.setTextColor(255, 255, 255);
          doc.text(`PONTO ${ponto.sequencia} (CONTINUAÇÃO)`, MARGIN + 3, y + 5.4);
          y += 10;
        }
        const par = bloco.fotos.slice(i, i + 2);
        par.forEach((foto, col) => {
          fotoGlobal += 1;
          const x = MARGIN + col * (colFotoW + 4);
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
          doc.setLineWidth(0.3);
          doc.rect(x, y, colFotoW, frameH, "FD");
          if (foto.img) {
            try {
              const props = doc.getImageProperties(foto.img.dataUrl);
              const maxW = colFotoW - 4;
              const maxH = frameH - 4;
              const ratio = props.width / props.height;
              let w = maxW;
              let h = w / ratio;
              if (h > maxH) {
                h = maxH;
                w = h * ratio;
              }
              doc.addImage(
                foto.img.dataUrl,
                foto.img.formato,
                x + (colFotoW - w) / 2,
                y + (frameH - h) / 2,
                w,
                h,
                undefined,
                "FAST",
              );
            } catch {
              doc.setFont("helvetica", "normal");
              doc.setFontSize(7);
              doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
              doc.text("Falha ao incorporar imagem", x + colFotoW / 2, y + frameH / 2, { align: "center" });
            }
          } else {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(7);
            doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
            doc.text("Imagem não disponível", x + colFotoW / 2, y + frameH / 2, { align: "center" });
          }
          // Barra de legenda abaixo da moldura
          doc.setFillColor(241, 245, 249);
          doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
          doc.setLineWidth(0.25);
          doc.rect(x, y + frameH, colFotoW, captionH, "FD");
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.6);
          doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
          doc.text(`Foto ${fotoGlobal}: ${foto.legenda}`, x + 2, y + frameH + 4.6);
        });
        y += frameH + captionH + 3;
      }
    }
    y += 5;
  }

  // Rodapé oficial + paginação em todas as páginas
  const totalPaginas = doc.getNumberOfPages();
  const dataConclusao = (() => {
    const datas = input.pontos
      .map((p) => p.dataHoraEntrega || p.dataHora)
      .filter((d): d is string => Boolean(d && String(d).trim()));
    if (datas.length === 0) return fmtDataHora(new Date().toISOString());
    return fmtDataHora(datas[datas.length - 1]);
  })();

  for (let pagina = 1; pagina <= totalPaginas; pagina += 1) {
    doc.setPage(pagina);
    const rodaY = PAGE_H - 26;
    doc.setDrawColor(BORDER[0], BORDER[1], BORDER[2]);
    doc.setLineWidth(0.25);
    doc.line(MARGIN, rodaY, PAGE_W - MARGIN, rodaY);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.8);
    doc.setTextColor(TEXT_MUTED[0], TEXT_MUTED[1], TEXT_MUTED[2]);
    doc.text("RESPONSÁVEL PELA ENTREGA", MARGIN, rodaY + 4.5);
    doc.text("DATA/HORA DE CONCLUSÃO", MARGIN + 102, rodaY + 4.5);

    doc.setFontSize(7.6);
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(limitarTexto(input.prestador || "—", 44), MARGIN, rodaY + 9);
    doc.text(dataConclusao, MARGIN + 102, rodaY + 9);

    doc.setDrawColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.setLineWidth(0.5);
    doc.line(MARGIN, PAGE_H - 15, PAGE_W - MARGIN, PAGE_H - 15);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.2);
    doc.setTextColor(TEXT_BODY[0], TEXT_BODY[1], TEXT_BODY[2]);
    doc.text(
      "CONEXÃO EXPRESS - Protocolo de Entrega Oficial para o Cliente - Comprovação Fotográfica",
      PAGE_W / 2,
      PAGE_H - 10.5,
      { align: "center" },
    );
    doc.setFont("helvetica", "bold");
    doc.setTextColor(NAVY[0], NAVY[1], NAVY[2]);
    doc.text(`Página ${pagina} de ${totalPaginas}`, PAGE_W - MARGIN, PAGE_H - 10.5, { align: "right" });
  }

  const filename = `Protocolo_Entrega_${String(input.numero || "OS").replace(/[^a-zA-Z0-9_-]+/g, "-")}.pdf`;
  const blob = doc.output("blob");
  return { blob, filename, statusProtocolo };
}

export async function gerarProtocoloEntregaCliente(input: ProtocoloEntregaInput): Promise<void> {
  const { blob, filename } = await gerarProtocoloEntregaPdfBlob(input);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
