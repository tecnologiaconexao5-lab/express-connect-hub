// ═══════════════════════════════════════════════════════════════════════════════
// MISSÃO A30 — MODELOS DE FATURA
// TMS-S04 — FATURA + RELATÓRIO DE FATURAMENTO PREMIUM DO CLIENTE
// pdfFatura.ts — Geradores de PDF de Fatura (documento externo ao cliente).
//
// Dois modelos:
//   1. "conexao_express" — PADRÃO CORPORATIVO PREMIUM (navy, logo oficial
//                          letras brancas + X colorido, cliente, resumo,
//                          tabela detalhada, documentos fiscais, condições de
//                          pagamento, observação, TOTAL em faixa e rodapé).
//   2. "calvo"           — Padrão Calvo (homologado em A31-D; mantido).
//
// NENHUM modelo exibe valor do prestador, margem, custos internos, semáforo ou
// status operacional — documento externo apropriado ao cliente.
// Paginação automática (autoTable) — suporta 1, 10 ou 30 itens, múltiplas
// páginas com cabeçalho repetido, sem corte de linha e TOTAL somente no final.
// ═══════════════════════════════════════════════════════════════════════════════

import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { getLogoWithFallback, drawLogoSafe } from "@/lib/pdfLogoSupport";
import { loadLogo } from "@/lib/pdf/foundation";
import {
  carregarEvidenciasParalelo,
  carregarLogoFaturaOtimizada,
  type ImagemOtimizadaPdf,
} from "@/lib/pdf/imagemPdf";
import {
  DADOS_INSTITUCIONAIS_CONEXAO,
  ESTILO_PDF_FATURA_PADRAO,
  normalizarEstiloPdfFatura,
  obterDadosBancariosOficiaisFatura,
  type EstiloPdfFatura,
} from "@/services/financeiro/contasBancariasEmpresa";
import type { DadosEmpresaFatura, DadosClienteFatura } from "@/services/financeiro/faturaService";
import type { ModeloFatura } from "@/services/financeiro/faturaTypes";

const navyRGB: [number, number, number] = [15, 26, 46];
const orangeRGB: [number, number, number] = [249, 115, 22];
const slate500: [number, number, number] = [100, 116, 139];
const slate700: [number, number, number] = [51, 65, 85];
const lightBg: [number, number, number] = [248, 250, 252];

export interface EvidenciaFaturaPDF {
  url: string;
  label?: string | null;
  paradaId?: string | null;
  alocacaoId?: string | null;
  dataHora?: string | null;
}

export interface ItemPDFFatura {
  data: string;
  os: string;
  romaneio: string;
  descricao: string;
  valor: number;
  // TMS-S04 — enriquecimento do documento do cliente
  numeroOS?: string;
  servicoTrajeto?: string;
  valorBase?: number;
  valorAdicionais?: number;
  valorDescontos?: number;
  kmExcedente?: number;
  pedagioCliente?: number;
  ajudanteCliente?: number;
  diariaCliente?: number;
  saidasAdicionaisCliente?: number;
  nfse?: string;
  cte?: string;
  // PROMPT 3 — dados reais da operação para os 3 estilos
  faturaItemId?: string;
  alocacaoId?: string | null;
  osId?: string | null;
  paradaId?: string | null;
  prestadorId?: string | null;
  prestadorNome?: string | null;
  modal?: string | null;
  regiaoRota?: string | null;
  paradasQtd?: number | null;
  identificador?: string | null;
  documentoFiscal?: string | null;
  statusRecebedor?: string | null;
  recebedor?: string | null;
  outrosAdicionais?: number;
  evidencias?: EvidenciaFaturaPDF[];
}

export interface PdfFaturaInput {
  modelo: ModeloFatura;
  /** Estilo do PDF de faturamento (Prompt 3). Ausente = modelo legado. */
  estiloPdf?: EstiloPdfFatura | string;
  /** Nº Conexão (global) — aparece apenas como número da fatura (coluna FATURA/rodapé). */
  numero: string;
  /** Nº estável de pré-fatura (PF-AAAA-NNNNNN) exibido quando ainda não há número oficial. */
  numeroPreFatura?: string | null;
  /** Nº Cliente — interno do TMS; NÃO é renderizado no PDF do cliente (FATURA-CLIENTE-01). */
  numeroCliente?: number | null;
  descricao: string;
  cliente: string;
  clienteCnpj: string | null;
  clienteIe: string | null;
  data: string;
  vencimento: string;
  itens: ItemPDFFatura[];
  subtotal: number;
  acrescimos: number;
  descontos: number;
  total: number;
  observacao: string;
  empresa: DadosEmpresaFatura;
  dadosCliente: DadosClienteFatura | null;
  /** Parcela da fatura (ex.: "1"). Exibida como "1/1" no modelo CALVO. */
  parcela?: string;
  // TMS-S04 — enriquecimento do documento do cliente
  competenciaInicio?: string | null;
  competenciaFim?: string | null;
  statusComercial?: string;
  documentosFiscais?: { nfse?: string; cte?: string; chave?: string }[];
  logoBase64?: string;
}

const fmt = (v: number) =>
  (Number.isFinite(Number(v)) ? Number(v) : 0)
    .toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    .replace(/\u00a0/g, " ");

function fmtData(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso + (iso.length === 10 ? "T12:00:00" : ""));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("pt-BR");
}

function fmtDataHora(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Limpa texto do documento do cliente: remove espaçamento artificial entre
 * letras ("G u a r u l h o s" → "Guarulhos") e troca "→" (não suportado pelas
 * fontes padrão do jsPDF) por "›" (render-safe na codificação WinAnsi).
 */
function limparTexto(valor?: string): string {
  if (!valor) return "";
  let texto = String(valor).replace(/\u2192/g, "›").replace(/\s+/g, " ").trim();
  const tokens = texto.split(" ");
  if (tokens.length > 1) {
    const partes: string[] = [];
    let grupo = "";
    const flush = () => {
      if (grupo) {
        partes.push(grupo);
        grupo = "";
      }
    };
    for (const t of tokens) {
      if (t.length === 1 && /[0-9A-Za-zÀ-ÖØ-öø-ÿ]/.test(t)) {
        grupo += t;
      } else {
        flush();
        partes.push(t);
      }
    }
    flush();
    texto = partes.join(" ");
  }
  return texto;
}

function numeroExib(input: PdfFaturaInput): string {
  return input.numero && input.numero !== "Rascunho" ? input.numero : "Rascunho";
}

function hashNumericoEstavel(texto: string): string {
  let h = 2166136261;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return String(Math.abs(h) % 1000000).padStart(6, "0");
}

export interface NumeracaoFaturaPdf {
  tipo: "FATURA" | "PRE_FATURA";
  numero: string;
  titulo: string;
}

/**
 * Resolve o número exibido no PDF:
 *  - número oficial/manual existente (ex.: FAT-2026-000031) → FATURA Nº ...
 *  - pré-emissão sem número → PRÉ-FATURA Nº PF-AAAA-NNNNNN (estável, nunca RASCUNHO)
 */
export function resolverNumeracaoFaturaPdf(input: PdfFaturaInput): NumeracaoFaturaPdf {
  const bruto = limparTexto(input.numero || "");
  const ehRascunho = !bruto || /^(rascunho|pr[eé]-?fatura)$/i.test(bruto);
  if (!ehRascunho) {
    return { tipo: "FATURA", numero: bruto, titulo: `FATURA Nº ${bruto}` };
  }
  const preInformado = limparTexto(input.numeroPreFatura || "");
  const anoBase = String(input.data || "").slice(0, 4);
  const ano = /^\d{4}$/.test(anoBase) ? anoBase : String(new Date().getFullYear());
  const pre =
    preInformado ||
    `PF-${ano}-${hashNumericoEstavel(
      `${input.cliente || ""}|${input.clienteCnpj || ""}|${input.data || ""}|${input.numeroCliente ?? ""}`
    )}`;
  return { tipo: "PRE_FATURA", numero: pre, titulo: `PRÉ-FATURA Nº ${pre}` };
}

/** Trava defensiva: fatura sem itens ou com total R$ 0,00 não gera PDF/prévia. */
export const MENSAGEM_FATURA_VAZIA_PDF =
  "Fatura sem itens (R$ 0,00) — adicione serviços ou cancele este registro antes de gerar o PDF.";

export function validarConteudoPdfFatura(input: PdfFaturaInput | null | undefined): string | null {
  if (!input) return MENSAGEM_FATURA_VAZIA_PDF;
  const itens = Array.isArray(input.itens) ? input.itens : [];
  const totalCentavos = Math.round((Number(input.total) || 0) * 100);
  if (itens.length === 0 || totalCentavos <= 0) return MENSAGEM_FATURA_VAZIA_PDF;
  return null;
}

/** Carrega o logo oficial para fundo navy (letras brancas + X colorido). */
async function carregarLogo(input: { logoBase64?: string }) {
  if (input.logoBase64) {
    return {
      base64: input.logoBase64,
      isText: false,
      naturalWidth: 1024,
      naturalHeight: 682,
    };
  }
  const oficial = await loadLogo();
  if (oficial && oficial.base64) {
    return {
      base64: oficial.base64,
      isText: false,
      naturalWidth: oficial.naturalWidth,
      naturalHeight: oficial.naturalHeight,
    };
  }
  return getLogoWithFallback(true);
}

function rodapePadrao(doc: jsPDF, input: PdfFaturaInput, labelRodape: string) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const footerY = pageHeight - 22;
  doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.setLineWidth(0.6);
  doc.line(margin, footerY - 8, pageWidth - margin, footerY - 8);
  doc.setFontSize(7.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text(labelRodape, pageWidth / 2, footerY, { align: "center" });
  doc.text(`Documento gerado em ${fmtDataHora()}`, pageWidth / 2, footerY + 10, { align: "center" });
}

/**
 * MODELO 1 — PADRÃO CORPORATIVO PREMIUM (Conexão Express)
 * Cabeçalho navy com logo oficial (branco + X colorido), empresa à direita,
 * identificação (Fatura nº/Emissão/Vencimento/Período), bloco CLIENTE,
 * RESUMO DA FATURA, tabela detalhada (Data | OS Conexão | Romaneio/OC |
 * Serviço/Trajeto | Valor Base | Adicionais | Total), DOCUMENTOS FISCAIS
 * (quando houver), CONDIÇÕES DE PAGAMENTO, OBSERVAÇÕES, faixa TOTAL DA FATURA
 * e rodapé profissional. Multi-página com cabeçalho repetido.
 */
async function gerarPdfConexaoExpress(input: PdfFaturaInput): Promise<jsPDF> {
  const doc = new jsPDF("portrait", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const logo = await carregarLogo(input);

  // ══ CABEÇALHO INSTITUCIONAL (faixa navy + logo oficial + empresa) ══════════
  const bandH = 104;
  doc.setFillColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.rect(0, 0, pageWidth, bandH, "F");

  drawLogoSafe(doc, logo, {
    x: margin, y: (bandH - 44) / 2, maxWidth: 68, maxHeight: 44, align: "left", valign: "middle",
    onFallback: () => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(18);
      doc.setTextColor(255, 255, 255);
      doc.text("CONEXÃO EXPRESS", margin, 52);
    },
  });

  // Empresa em BRANCO à direita
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text(input.empresa.razaoSocial || input.empresa.nomeFantasia || "Conexão Express Transportes LTDA", pageWidth - margin, 44, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(215, 224, 240);
  const linhaCnpj = [`CNPJ: ${input.empresa.cnpj || "—"}`];
  if (input.empresa.ie) linhaCnpj.push(`IE: ${input.empresa.ie}`);
  if (input.empresa.inscricaoMunicipal) linhaCnpj.push(`IM: ${input.empresa.inscricaoMunicipal}`);
  doc.text(linhaCnpj.join("   "), pageWidth - margin, 62, { align: "right" });
  const cidadeUf = input.empresa.cidade && input.empresa.uf ? `${input.empresa.cidade}/${input.empresa.uf}` : "";
  doc.text(cidadeUf, pageWidth - margin, 76, { align: "right" });
  if (input.empresa.telefone || input.empresa.emailFinanceiro || input.empresa.email) {
    const contatos = [input.empresa.telefone, input.empresa.emailFinanceiro || input.empresa.email].filter(Boolean).join("  ·  ");
    if (contatos) {
      doc.setFontSize(8);
      doc.setTextColor(190, 200, 215);
      doc.text(contatos, pageWidth - margin, 90, { align: "right" });
    }
  }

  doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.setLineWidth(1.2);
  doc.line(0, bandH, pageWidth, bandH);
  doc.setLineWidth(0.1);

  // ══ IDENTIFICAÇÃO PRINCIPAL ════════════════════════════════════════════════
  let y = bandH + 34;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.text("FATURA DE SERVIÇOS DE TRANSPORTE", pageWidth / 2, y, { align: "center" });

  // Status comercial (traduzido — nunca draft/pending/issued)
  const status = (input.statusComercial || "").trim();
  const mostraStatus = status && status !== "Emitida";
  if (mostraStatus) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
    doc.text(status.toUpperCase(), pageWidth - margin, y, { align: "right" });
  }

  y += 20;
  // Caixa de identificação (Emissão / Vencimento / Período)
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.setDrawColor(220, 226, 236);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y - 14, contentWidth, 54, 4, 4, "FD");
  doc.setLineWidth(0.1);

  const colMid = margin + contentWidth / 2;
  const identField = (x: number, label: string, value: string, bold = false, cor: [number, number, number] = navyRGB) => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    doc.text(label, x, y);
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(bold ? 13 : 9.5);
    doc.setTextColor(cor[0], cor[1], cor[2]);
    doc.text(value, x, y + 13);
  };

  // FATURA-CLIENTE-01 — "Nº Conexão" (número interno do sistema) NÃO é
  // renderizado no documento destinado ao cliente (mantido apenas no TMS).
  identField(colMid + 8, "Emissão", fmtData(input.data), false, slate700);

  // Linha 2: Vencimento + Período
  const y2 = y + 24;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text("Vencimento", margin + 8, y2);
  doc.setFontSize(9.5);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  doc.text(fmtData(input.vencimento), margin + 8, y2 + 13);
  doc.setFontSize(7.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text("Período", colMid + 8, y2);
  doc.setFontSize(9.5);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  const periodo = [input.competenciaInicio, input.competenciaFim].some(Boolean)
    ? `${fmtData(input.competenciaInicio)} a ${fmtData(input.competenciaFim)}`
    : "—";
  doc.text(periodo, colMid + 8, y2 + 13);

  y = y2 + 26;

  // ══ DADOS DO CLIENTE ═══════════════════════════════════════════════════════
  y += 6;
  drawSectionTitle(doc, margin, y, "CLIENTE");
  y += 16;
  const clienteLinhas: { label: string; valor: string }[] = [];
  const dc = input.dadosCliente;
  const razao = limparTexto(dc?.razaoSocial || input.cliente || "");
  if (razao) clienteLinhas.push({ label: "Razão Social", valor: razao });
  if (dc?.nomeFantasia) clienteLinhas.push({ label: "Nome Fantasia", valor: limparTexto(dc.nomeFantasia) });
  if (dc?.cnpj || input.clienteCnpj) clienteLinhas.push({ label: "CNPJ/CPF", valor: String(dc?.cnpj || input.clienteCnpj) });
  if (dc?.ie || input.clienteIe) clienteLinhas.push({ label: "Inscrição Estadual", valor: String(dc?.ie || input.clienteIe) });
  const endCompleto = dc?.enderecoCompleto || (dc?.endereco ? `${dc.endereco}${dc.cidade ? ` — ${dc.cidade}/${dc.uf || ""}` : ""}` : "");
  if (endCompleto) clienteLinhas.push({ label: "Endereço", valor: limparTexto(endCompleto) });
  else if (dc?.cidade) clienteLinhas.push({ label: "Cidade/UF", valor: `${dc.cidade}${dc.uf ? `/${dc.uf}` : ""}` });
  // FATURA-CLIENTE-01 — "Nº Cliente" (sequencial interno) NÃO é renderizado
  // no documento destinado ao cliente (mantido apenas no TMS).

  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.roundedRect(margin, y - 6, contentWidth, Math.max(clienteLinhas.length * 15 + 12, 16), 3, 3, "F");
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  if (clienteLinhas.length === 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    doc.text("Cliente não informado", margin + 10, y + 6);
    y += 22;
  } else {
    clienteLinhas.forEach((l) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text(`${l.label}:`, margin + 10, y + 4);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(slate700[0], slate700[1], slate700[2]);
      const labelW = doc.getTextWidth(`${l.label}: `);
      doc.text(l.valor, margin + 12 + labelW, y + 4, { maxWidth: contentWidth - 26 - labelW });
      y += 15;
    });
  }
  y += 10;

  // ══ RESUMO DA FATURA ═══════════════════════════════════════════════════════
  drawSectionTitle(doc, margin, y, "RESUMO DA FATURA");
  y += 16;
  const resumoLinhas: { label: string; valor: string; destaque?: boolean }[] = [
    { label: "Quantidade de serviços", valor: String(input.itens.length) },
    { label: "Subtotal dos serviços", valor: fmt(input.subtotal) },
  ];
  if (input.acrescimos > 0) resumoLinhas.push({ label: "Adicionais", valor: fmt(input.acrescimos) });
  if (input.descontos > 0) resumoLinhas.push({ label: "Descontos", valor: fmt(input.descontos) });
  resumoLinhas.push({ label: "TOTAL DA FATURA", valor: fmt(input.total), destaque: true });

  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.roundedRect(margin, y - 6, contentWidth, resumoLinhas.length * 16 + 10, 3, 3, "F");
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  resumoLinhas.forEach((l) => {
    doc.setFont("helvetica", l.destaque ? "bold" : "normal");
    doc.setFontSize(l.destaque ? 11 : 9);
    doc.setTextColor(l.destaque ? orangeRGB[0] : slate700[0], l.destaque ? orangeRGB[1] : slate700[1], l.destaque ? orangeRGB[2] : slate700[2]);
    doc.text(l.label, margin + 10, y + 6);
    doc.text(l.valor, pageWidth - margin - 10, y + 6, { align: "right" });
    y += 16;
  });
  y += 10;

  // ══ TABELA DE SERVIÇOS (paginação automática + cabeçalho repetido) ═════════
  autoTable(doc, {
    startY: y,
    head: [["Data", "OS Conexão", "Romaneio / OC", "Serviço / Trajeto", "Valor Base", "Adicionais", "Total"]],
    body: input.itens.map((i) => {
      const adicionais = Number(i.valorAdicionais) || 0;
      return [
        fmtData(i.data),
        limparTexto(i.numeroOS || i.os) || "—",
        limparTexto(i.romaneio) || "—",
        limparTexto(i.servicoTrajeto || i.descricao) || "Serviço de transporte",
        fmt(Number(i.valorBase) || 0),
        adicionais > 0 ? fmt(adicionais) : "—",
        fmt(i.valor),
      ];
    }),
    theme: "striped",
    headStyles: {
      fillColor: navyRGB,
      textColor: [255, 255, 255],
      fontSize: 8,
      halign: "center",
      valign: "middle",
      cellPadding: 4,
    },
    bodyStyles: { fontSize: 8, textColor: slate700, valign: "middle", cellPadding: 3.5 },
    columnStyles: {
      0: { cellWidth: 52, halign: "center" },
      1: { cellWidth: 58, halign: "center" },
      2: { cellWidth: 78, halign: "center" },
      3: { cellWidth: 116, halign: "left" },
      4: { cellWidth: 70, halign: "right" },
      5: { cellWidth: 66, halign: "right" },
      6: { cellWidth: 75, halign: "right", fontStyle: "bold" },
    },
    margin: { left: margin, right: margin, bottom: 60 },
    didDrawPage: (data) => {
      // Identificação da fatura nas páginas seguintes (rodapé final é
      // desenhado no loop ao final, com a paginação real já conhecida).
      if (data.pageNumber > 1) {
        doc.setFontSize(7.5);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(slate500[0], slate500[1], slate500[2]);
        doc.text(
          `Conexão Express — Fatura ${numeroExib(input)} — Página ${data.pageNumber}`,
          margin, 22
        );
      }
    },
  });

  const last = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let afterY = (last?.finalY ?? y) + 18;
  if (afterY > pageHeight - 130) {
    doc.addPage();
    afterY = 50;
  }

  // ══ DOCUMENTOS FISCAIS (somente quando houver informação real) ═════════════
  const fiscais = (input.documentosFiscais || []).filter((f) => f?.nfse || f?.cte);
  if (fiscais.length > 0) {
    drawSectionTitle(doc, margin, afterY, "DOCUMENTOS FISCAIS");
    afterY += 16;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(slate700[0], slate700[1], slate700[2]);
    fiscais.forEach((f) => {
      const partes: string[] = [];
      if (f.nfse) partes.push(`NFS-e nº ${f.nfse}`);
      if (f.cte) partes.push(`CT-e nº ${f.cte}`);
      if (f.chave) partes.push(`Chave: ${f.chave}`);
      if (partes.length > 0) {
        doc.text(partes.join("  ·  "), margin, afterY);
        afterY += 14;
      }
    });
    afterY += 8;
  }

  // ══ CONDIÇÕES DE PAGAMENTO ═════════════════════════════════════════════════
  const temBanco = input.empresa.banco || input.empresa.agencia || input.empresa.conta || input.empresa.pix;
  if (temBanco || input.vencimento || input.dadosCliente?.vencimentoPadraoDias) {
    if (afterY > pageHeight - 150) {
      doc.addPage();
      afterY = 50;
    }
    drawSectionTitle(doc, margin, afterY, "CONDIÇÕES DE PAGAMENTO");
    afterY += 16;
    const pagtoLinhas: { label: string; valor: string }[] = [];
    if (input.vencimento) pagtoLinhas.push({ label: "Vencimento", valor: fmtData(input.vencimento) });
    const prazoDias = input.dadosCliente?.vencimentoPadraoDias;
    if (prazoDias) pagtoLinhas.push({ label: "Prazo", valor: `${prazoDias} dia(s)` });
    if (input.dadosCliente?.tipoCobranca) pagtoLinhas.push({ label: "Forma de pagamento", valor: limparTexto(input.dadosCliente.tipoCobranca) });
    if (input.empresa.banco) pagtoLinhas.push({ label: "Banco", valor: input.empresa.banco });
    if (input.empresa.agencia) pagtoLinhas.push({ label: "Agência", valor: input.empresa.agencia });
    if (input.empresa.conta) pagtoLinhas.push({ label: "Conta", valor: input.empresa.conta });
    if (input.empresa.pix) pagtoLinhas.push({ label: "PIX", valor: input.empresa.pix });
    pagtoLinhas.forEach((l) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text(`${l.label}:`, margin + 6, afterY);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(slate700[0], slate700[1], slate700[2]);
      const labelW = doc.getTextWidth(`${l.label}: `);
      doc.text(l.valor, margin + 8 + labelW, afterY, { maxWidth: contentWidth - 20 - labelW });
      afterY += 14;
    });
    afterY += 8;
  }

  // ══ OBSERVAÇÕES (somente observações reais) ════════════════════════════════
  if (input.observacao) {
    if (afterY > pageHeight - 110) {
      doc.addPage();
      afterY = 50;
    }
    drawSectionTitle(doc, margin, afterY, "OBSERVAÇÕES");
    afterY += 16;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    const linhasObs = doc.splitTextToSize(limparTexto(input.observacao), contentWidth);
    doc.text(linhasObs, margin, afterY);
    afterY += linhasObs.length * 11 + 10;
  }

  // ══ TOTAL DA FATURA — FAIXA DE DESTAQUE FINAL ══════════════════════════════
  if (afterY > pageHeight - 70) {
    doc.addPage();
    afterY = 50;
  }
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.roundedRect(margin, afterY, contentWidth, 30, 4, 4, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(255, 255, 255);
  doc.text("TOTAL DA FATURA", margin + 12, afterY + 19);
  doc.text(fmt(input.total), pageWidth - margin - 12, afterY + 19, { align: "right" });

  // Rodapé (todas as páginas) — via loop final (garante paginação real)
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    drawRodapeFatura(doc, input, i, pageCount);
  }
  return doc;
}

/** Rodapé profissional da fatura (linha + identificação + geração + página). */
function drawRodapeFatura(doc: jsPDF, input: PdfFaturaInput, paginaAtual: number, totalPaginas: number) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const footerY = pageHeight - 24;
  doc.setDrawColor(200, 210, 225);
  doc.setLineWidth(0.4);
  doc.line(margin, footerY - 4, pageWidth - margin, footerY - 4);
  doc.setLineWidth(0.1);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  const razao = input.empresa.razaoSocial || input.empresa.nomeFantasia || "Conexão Express Transportes LTDA";
  doc.text(`${razao} — Fatura ${numeroExib(input)}`, pageWidth / 2, footerY, { align: "center" });
  doc.text(`Gerado em ${fmtDataHora()}`, pageWidth / 2, footerY + 9, { align: "center" });
  doc.text(`Página ${paginaAtual} de ${totalPaginas}`, pageWidth - margin, footerY, { align: "right" });
}

/** Título de seção com sublinhado laranja curto. */
function drawSectionTitle(doc: jsPDF, x: number, y: number, text: string) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.text(text, x, y);
  doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.setLineWidth(0.6);
  doc.line(x, y + 2, x + 42, y + 2);
  doc.setLineWidth(0.1);
}

/**
 * MODELO 2 — PADRÃO CALVO
 * Logo grande, "CONEXÃO SERVIÇOS EXPRESS LTDA", CNPJ/IE/endereço/e-mail,
 * faixa "Cobrança para: [RAZÃO SOCIAL]", dados do cliente, tabela
 * FATURA | DESCRIÇÃO | PARCELA | VENCIMENTO | VALOR, dados para transferência
 * bancária (BANCO/AGÊNCIA/CONTA/PIX) e rodapé "Fatura [nº] - Conexão Express".
 */
async function gerarPdfCalvo(input: PdfFaturaInput): Promise<jsPDF> {
  const doc = new jsPDF("portrait", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 36;
  const contentWidth = pageWidth - margin * 2;
  const logo = await getLogoWithFallback(false); // fundo claro → logo colorido grande

  const azulEscuroRGB: [number, number, number] = [0, 51, 153];
  const salmaoRGB: [number, number, number] = [250, 190, 150];
  const cinzaFaixaRGB: [number, number, number] = [210, 210, 210];

  // ── LOGO GRANDE CENTRALIZADO (referência: bastante espaço branco) ──────────
  let y = 84;
  const logoMaxW = Math.min(420, contentWidth);
  const logoMaxH = 150;
  if (logo.base64) {
    const naturalW = logo.naturalWidth || 1545;
    const naturalH = logo.naturalHeight || 982;
    const ratio = naturalW / naturalH;
    let logoW = logoMaxW;
    let logoH = logoW / ratio;
    if (logoH > logoMaxH) {
      logoH = logoMaxH;
      logoW = logoH * ratio;
    }
    const logoX = (pageWidth - logoW) / 2;
    drawLogoSafe(doc, logo, {
      x: logoX, y: 24, maxWidth: logoW, maxHeight: logoH, align: "left", valign: "middle",
      onFallback: () => {
        doc.setFont("helvetica", "bold");
        doc.setFontSize(30);
        doc.setTextColor(azulEscuroRGB[0], azulEscuroRGB[1], azulEscuroRGB[2]);
        doc.text("CONEXÃO EXPRESS", pageWidth / 2, 78, { align: "center" });
      },
    });
    y = 24 + logoH + 42;
  } else {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(30);
    doc.setTextColor(azulEscuroRGB[0], azulEscuroRGB[1], azulEscuroRGB[2]);
    doc.text("CONEXÃO EXPRESS", pageWidth / 2, 78, { align: "center" });
    y = 104;
  }

  // ── FAIXA SALMÃO FINA: razão social dinâmica (Config. Financeiras) ─────────
  doc.setFillColor(salmaoRGB[0], salmaoRGB[1], salmaoRGB[2]);
  doc.rect(margin, y - 14, contentWidth, 22, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(azulEscuroRGB[0], azulEscuroRGB[1], azulEscuroRGB[2]);
  // FIN-CONFIG-PDF-01: substituído hardcoded "CONEXÃO SERVIÇOS EXPRESS LTDA"
  // por razão social dinâmica da Config. Financeiras (config_financeira_empresa).
  const razaoCalvo = input.empresa.razaoSocial || input.empresa.nomeFantasia || "Conexão Express";
  doc.text(razaoCalvo, pageWidth / 2, y, { align: "center" });
  y += 22;

  // ── DADOS DA EMPRESA em fundo BRANCO, centralizados (abaixo da faixa) ─────
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  const linhasEmpresa = [
    input.empresa.cnpj ? `CNPJ: ${input.empresa.cnpj}` : "",
    input.empresa.ie ? `INSCRIÇÃO ESTADUAL: ${input.empresa.ie}` : "",
    input.empresa.endereco ? `${input.empresa.endereco} — ${input.empresa.cidade}/${input.empresa.uf}` : "",
    input.empresa.email ? `E-MAIL: ${input.empresa.email}` : "",
  ].filter(Boolean);
  linhasEmpresa.forEach((l) => { doc.text(l, pageWidth / 2, y, { align: "center" }); y += 14; });
  y += 18;

  // ── FAIXA CINZA FINA "Cobrança para:" ─────────────────────────────────────
  doc.setFillColor(cinzaFaixaRGB[0], cinzaFaixaRGB[1], cinzaFaixaRGB[2]);
  doc.rect(margin, y - 14, contentWidth, 22, "F");
  doc.setDrawColor(80, 80, 80);
  doc.setLineWidth(0.5);
  doc.rect(margin, y - 14, contentWidth, 22);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(40, 40, 40);
  doc.text(`Cobrança para: ${input.cliente || "—"}`, margin + 10, y);
  y += 16;

  // FATURA-CLIENTE-01 — "Nº Conexão" + "Nº Cliente" (informações internas do
  // sistema) NÃO são renderizadas no documento destinado ao cliente.
  // Os números continuam existindo no banco e na tela do TMS.

  // ── DADOS DO CLIENTE em fundo BRANCO, alinhados à esquerda ────────────────
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  if (input.clienteCnpj) { doc.text(`CNPJ: ${input.clienteCnpj}`, margin + 10, y); y += 12; }
  if (input.clienteIe) { doc.text(`IE: ${input.clienteIe}`, margin + 10, y); y += 12; }
  // FATURA-CLIENTE-02 — endereço REAL cadastrado do cliente (aba Endereços →
  // enderecos_clientes via enderecoCompleto), com fallback para o endereço do
  // cadastro do cliente. Sem endereço fixo/manual.
  const endClienteCobranca =
    input.dadosCliente?.enderecoCompleto ||
    (input.dadosCliente?.endereco
      ? `${input.dadosCliente.endereco}${input.dadosCliente.cidade ? ` — ${input.dadosCliente.cidade}/${input.dadosCliente.uf}` : ""}`
      : "");
  if (endClienteCobranca) {
    doc.text(endClienteCobranca, margin + 10, y);
    y += 12;
  }
  y += 18;

  // ── TABELA PRINCIPAL ───────────────────────────────────────────────────────
  const parcelaExib = input.parcela ? `${input.parcela}/1` : "1/1";
  autoTable(doc, {
    startY: y,
    head: [["FATURA", "DESCRIÇÃO", "PARCELA", "VENCIMENTO", "VALOR"]],
    body: input.itens.map((i) => [
      numeroExib(input), i.descricao || i.romaneio || "Serviço de transporte", parcelaExib,
      fmtData(input.vencimento), fmt(i.valor),
    ]),
    theme: "grid",
    headStyles: {
      fillColor: [220, 220, 220], textColor: [40, 40, 40], fontSize: 10,
      halign: "center", valign: "middle", lineColor: [60, 60, 60], lineWidth: 0.3,
      cellPadding: 6,
    },
    bodyStyles: {
      fontSize: 9.5, textColor: [51, 65, 85], lineColor: [120, 120, 120], lineWidth: 0.2,
      valign: "middle", cellPadding: 5,
    },
    columnStyles: {
      0: { cellWidth: 95, halign: "center", valign: "middle" },
      1: { cellWidth: "auto", halign: "left", valign: "middle" },
      2: { cellWidth: 65, halign: "center", valign: "middle" },
      3: { cellWidth: 95, halign: "center", valign: "middle" },
      4: { cellWidth: 105, halign: "center", valign: "middle", fontStyle: "bold" },
    },
    margin: { left: margin, right: margin },
  });

  const last = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let afterY = (last?.finalY ?? y) + 18;
  if (afterY > pageHeight - 120) { doc.addPage(); afterY = 50; }

  // ── DADOS PARA TRANSFERÊNCIA BANCÁRIA (à esquerda, sem card) ───────────────
  const temBanco = input.empresa.banco || input.empresa.agencia || input.empresa.conta || input.empresa.pix;
  if (temBanco) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.setTextColor(azulEscuroRGB[0], azulEscuroRGB[1], azulEscuroRGB[2]);
    doc.text("Dados para Transferência Bancária", margin, afterY);
    afterY += 15;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(slate700[0], slate700[1], slate700[2]);
    const dados = [
      input.empresa.banco ? `Banco ${input.empresa.banco}` : "",
      input.empresa.agencia ? `AG: ${input.empresa.agencia}` : "",
      input.empresa.conta ? `C/C: ${input.empresa.conta}` : "",
      input.empresa.pix ? `CHAVE PIX: ${input.empresa.pix}` : "",
    ].filter(Boolean);
    dados.forEach((l) => { doc.text(l, margin, afterY); afterY += 12; });
  }

  // ── RODAPÉ discreto — centralizado ─────────────────────────────────────────
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    const ph = doc.internal.pageSize.getHeight();
    doc.setFontSize(7.5);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(150, 150, 150);
    const labelRodape = `Fatura ${numeroExib(input)} - Conexão Express`;
    doc.text(labelRodape, pageWidth / 2, ph - 16, { align: "center" });
    doc.text(`Gerado em ${fmtDataHora()}`, pageWidth / 2, ph - 6, { align: "center" });
  }

  return doc;
}

// ═══════════════════════════════════════════════════════════════════════════════
// PROMPT 3 — 3 ESTILOS OFICIAIS DE PDF DE FATURAMENTO (Conexão Express)
// Paleta roxo institucional (#3B1464) + laranja Conexão (#F97316)
// ═══════════════════════════════════════════════════════════════════════════════

const purpleRGB: [number, number, number] = [59, 20, 100];
const purpleDarkRGB: [number, number, number] = [45, 12, 78];
const orangeSoftRGB: [number, number, number] = [255, 237, 213];
const graySoftRGB: [number, number, number] = [241, 245, 249];
const greenRGB: [number, number, number] = [22, 163, 74];
const redRGB: [number, number, number] = [220, 38, 38];

export interface TotaisFaturaPdf {
  subtotalCentavos: number;
  adicionaisCentavos: number;
  descontosCentavos: number;
  totalCentavos: number;
  subtotal: number;
  adicionais: number;
  descontos: number;
  total: number;
}

const paraCentavosPdf = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

const deCentavosPdf = (c: number): number => Math.round(c) / 100;

/** Totais canônicos em centavos: Subtotal + Adicionais − Descontos === Total. */
export function calcularTotaisFaturaPDF(
  input: Pick<PdfFaturaInput, "itens" | "subtotal" | "acrescimos" | "descontos" | "total">
): TotaisFaturaPdf {
  if (!input.itens || input.itens.length === 0) {
    const subtotalC = paraCentavosPdf(input.subtotal);
    const adicionaisC = paraCentavosPdf(input.acrescimos);
    const descontosC = paraCentavosPdf(input.descontos);
    const totalC = subtotalC + adicionaisC - descontosC;
    return {
      subtotalCentavos: subtotalC,
      adicionaisCentavos: adicionaisC,
      descontosCentavos: descontosC,
      totalCentavos: totalC,
      subtotal: deCentavosPdf(subtotalC),
      adicionais: deCentavosPdf(adicionaisC),
      descontos: deCentavosPdf(descontosC),
      total: deCentavosPdf(totalC),
    };
  }
  const subtotalC = input.itens.reduce(
    (s, i) => s + paraCentavosPdf(i.valorBase != null ? i.valorBase : i.valor),
    0
  );
  const adicionaisC = input.itens.reduce(
    (s, i) => s + paraCentavosPdf(i.valorAdicionais) + paraCentavosPdf(i.kmExcedente),
    0
  );
  const descontosC = input.itens.reduce((s, i) => s + paraCentavosPdf(i.valorDescontos), 0);
  const totalC = subtotalC + adicionaisC - descontosC;
  return {
    subtotalCentavos: subtotalC,
    adicionaisCentavos: adicionaisC,
    descontosCentavos: descontosC,
    totalCentavos: totalC,
    subtotal: deCentavosPdf(subtotalC),
    adicionais: deCentavosPdf(adicionaisC),
    descontos: deCentavosPdf(descontosC),
    total: deCentavosPdf(totalC),
  };
}

export interface DecomposicaoItemFaturaPdf {
  freteBase: number;
  kmExcedente: number;
  pedagio: number;
  ajudante: number;
  diaria: number;
  saidasAdicionais: number;
  outrosAdicionais: number;
  descontos: number;
  total: number;
  totalCentavos: number;
}

/** Decomposição canônica por item (centavos): rubricas fecham exatamente no total. */
export function calcularDecomposicaoItemFaturaPDF(item: ItemPDFFatura): DecomposicaoItemFaturaPdf {
  const baseC = paraCentavosPdf(item.valorBase != null ? item.valorBase : item.valor);
  const kmC = paraCentavosPdf(item.kmExcedente);
  const pedagioC = paraCentavosPdf(item.pedagioCliente);
  const ajudanteC = paraCentavosPdf(item.ajudanteCliente);
  const diariaC = paraCentavosPdf(item.diariaCliente);
  const saidasC = paraCentavosPdf(item.saidasAdicionaisCliente);
  const adicionaisNaoKmC = paraCentavosPdf(item.valorAdicionais);
  const detalhadosC = pedagioC + ajudanteC + diariaC + saidasC;
  const outrosC =
    item.outrosAdicionais != null
      ? paraCentavosPdf(item.outrosAdicionais)
      : Math.max(0, adicionaisNaoKmC - detalhadosC);
  const descontosC = paraCentavosPdf(item.valorDescontos);
  const totalC = baseC + kmC + pedagioC + ajudanteC + diariaC + saidasC + outrosC - descontosC;
  return {
    freteBase: deCentavosPdf(baseC),
    kmExcedente: deCentavosPdf(kmC),
    pedagio: deCentavosPdf(pedagioC),
    ajudante: deCentavosPdf(ajudanteC),
    diaria: deCentavosPdf(diariaC),
    saidasAdicionais: deCentavosPdf(saidasC),
    outrosAdicionais: deCentavosPdf(outrosC),
    descontos: deCentavosPdf(descontosC),
    total: deCentavosPdf(totalC),
    totalCentavos: totalC,
  };
}

export interface GrupoPrestadorFaturaPdf {
  chave: string;
  prestadorId: string | null;
  prestadorNome: string;
  modalidade: string;
  itens: ItemPDFFatura[];
  subtotalCentavos: number;
  subtotal: number;
}

/** Agrupa itens por prestador real (prestador_id; fallback nome canônico). */
export function agruparItensFaturaPorPrestador(itens: ItemPDFFatura[]): GrupoPrestadorFaturaPdf[] {
  const grupos = new Map<string, GrupoPrestadorFaturaPdf>();
  for (const item of itens || []) {
    const nome = limparTexto(item.prestadorNome || "") || "Prestador não informado";
    const prestadorId = item.prestadorId ? String(item.prestadorId) : null;
    const chave = prestadorId ? `id:${prestadorId}` : `nome:${nome.toUpperCase()}`;
    let grupo = grupos.get(chave);
    if (!grupo) {
      grupo = {
        chave,
        prestadorId,
        prestadorNome: nome,
        modalidade: limparTexto(item.modal || "") || "—",
        itens: [],
        subtotalCentavos: 0,
        subtotal: 0,
      };
      grupos.set(chave, grupo);
    }
    grupo.itens.push(item);
    if (grupo.modalidade === "—" && item.modal) grupo.modalidade = limparTexto(item.modal);
    grupo.subtotalCentavos += paraCentavosPdf(item.valor);
    grupo.subtotal = deCentavosPdf(grupo.subtotalCentavos);
  }
  return Array.from(grupos.values()).sort((a, b) =>
    a.prestadorNome.localeCompare(b.prestadorNome, "pt-BR", { sensitivity: "base" })
  );
}

/** Seleciona evidências estritamente vinculadas à alocação/parada do item. */
export function selecionarEvidenciasDoItem(
  evidencias: EvidenciaFaturaPDF[] | null | undefined,
  item: { alocacaoId?: string | null; paradaId?: string | null }
): EvidenciaFaturaPDF[] {
  const alocItem = (item.alocacaoId || "").trim();
  const paradaItem = (item.paradaId || "").trim();
  return (evidencias || []).filter((ev) => {
    if (!ev || !ev.url) return false;
    const alocEv = (ev.alocacaoId || "").trim();
    if (alocItem) {
      if (alocEv !== alocItem) return false;
    } else if (alocEv) {
      return false;
    }
    if (paradaItem) {
      const paradaEv = (ev.paradaId || "").trim();
      if (paradaEv !== paradaItem) return false;
    }
    return true;
  });
}

export interface RetanguloPdf {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Geometria do cabeçalho: título/número e badge ocupam áreas separadas. */
export function calcularLayoutCabecalhoFatura(pageWidth: number, margin: number) {
  const contentWidth = pageWidth - margin * 2;
  const blocoDirW = contentWidth * 0.42;
  const xDir = pageWidth - margin - blocoDirW;
  const blocoBadgeW = Math.min(190, blocoDirW);
  const xBadge = pageWidth - margin - blocoBadgeW;
  return {
    titulo: { x: xDir, y: 20, w: blocoDirW, h: 15 },
    numero: { x: xDir, y: 20, w: blocoDirW, h: 15 },
    emissao: { x: xDir, y: 37, w: blocoDirW, h: 12 },
    badgeStatus: { x: xBadge, y: 54, w: blocoBadgeW, h: 18 },
    vencimento: { x: xBadge, y: 78, w: blocoBadgeW, h: 18 },
  };
}

export function retangulosSobrepostos(a: RetanguloPdf, b: RetanguloPdf): boolean {
  return !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
}

/**
 * Status voltado ao cliente no PDF. Nunca imprime RASCUNHO nem APROVADA:
 * pré-emissão (rascunho/aguardando/aprovada) → AGUARDANDO APROVAÇÃO.
 */
export function textoStatusFaturaPdf(input: PdfFaturaInput): string {
  const s = limparTexto(input.statusComercial || "").toLowerCase();
  if (s.includes("cancelad")) return "CANCELADA";
  if (s.includes("paga") || s.includes("pago")) return "PAGA";
  if (s.includes("emitid") || s.includes("pendente")) return "EMITIDA";
  if (s.includes("rascunho") || s.includes("aguardando") || s.includes("aprovad")) {
    return "AGUARDANDO APROVAÇÃO";
  }
  return input.numero && !/^(rascunho|pr[eé]-?fatura)$/i.test(limparTexto(input.numero))
    ? "EMITIDA"
    : "AGUARDANDO APROVAÇÃO";
}

function corStatusFaturaPdf(status: string): { bg: [number, number, number]; fg: [number, number, number]; border: [number, number, number] } {
  if (status === "CANCELADA") return { bg: [254, 226, 226], fg: redRGB, border: [252, 165, 165] };
  if (status === "AGUARDANDO APROVAÇÃO") return { bg: orangeSoftRGB, fg: [154, 52, 18], border: orangeRGB };
  if (status === "PAGA" || status === "EMITIDA") {
    return { bg: [220, 252, 231], fg: greenRGB, border: [134, 239, 172] };
  }
  return { bg: graySoftRGB, fg: slate700, border: [203, 213, 225] };
}

interface DadosPagamentoPdf {
  contaBancariaId: string;
  favorecido: string;
  banco: string;
  agencia: string;
  conta: string;
  pix: string;
  rotuloPix: string;
}

function resolverDadosPagamentoFaturaPdf(input: PdfFaturaInput): DadosPagamentoPdf {
  const emp = input.empresa;
  const id = emp?.contaBancariaId;
  if (id === "btg_pactual" || id === "efi_empresas_364") {
    const of = obterDadosBancariosOficiaisFatura(id);
    return { ...of };
  }
  const bancoTxt = String(emp?.banco || "").toUpperCase();
  if (bancoTxt.includes("BTG")) {
    const of = obterDadosBancariosOficiaisFatura("btg_pactual");
    return { ...of };
  }
  if (emp?.banco && (emp.agencia || emp.conta)) {
    return {
      contaBancariaId: id || "custom",
      favorecido: emp.beneficiario || DADOS_INSTITUCIONAIS_CONEXAO.razaoSocial,
      banco: emp.banco,
      agencia: emp.agencia || "—",
      conta: emp.contaCompleta || `${emp.conta || ""}${emp.digito ? `-${emp.digito}` : ""}`,
      pix: emp.pix || "—",
      rotuloPix: "PIX",
    };
  }
  const of = obterDadosBancariosOficiaisFatura("efi_empresas_364");
  return { ...of };
}

function fmtDataCurta(iso: string | null | undefined): string {
  if (!iso) return "—";
  const limpo = String(iso).slice(0, 10);
  const m = limpo.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[3]}/${m[2]}/${m[1].slice(2)}`;
  const d = new Date(iso + (iso.length === 10 ? "T12:00:00" : ""));
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("pt-BR").replace(/\/(\d{4})$/, (_a, y) => `/${String(y).slice(2)}`);
}

function normalizarDataIso(valor: string | null | undefined): string {
  const txt = String(valor || "").trim();
  if (!txt) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(txt);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(txt);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return "";
}

/**
 * PERÍODO DE APURAÇÃO = min(data_servico) a max(data_servico) dos itens.
 * Fallback em competência/data de emissão somente se as linhas não tiverem data.
 */
export function periodoFaturaTexto(input: PdfFaturaInput): string {
  const datasItens = (input.itens || [])
    .map((i) => normalizarDataIso(i.data))
    .filter(Boolean)
    .sort();
  const dataIniItem = datasItens[0] || "";
  const dataFimItem = datasItens[datasItens.length - 1] || "";
  const ini =
    dataIniItem ||
    normalizarDataIso(input.competenciaInicio) ||
    normalizarDataIso(input.data);
  const fim =
    dataFimItem ||
    normalizarDataIso(input.competenciaFim) ||
    normalizarDataIso(input.competenciaInicio) ||
    normalizarDataIso(input.data);
  if (!ini || !fim) return "—";
  const dIni = new Date(ini + "T12:00:00");
  const dFim = new Date(fim + "T12:00:00");
  if (Number.isNaN(dIni.getTime()) || Number.isNaN(dFim.getTime())) return `${fmtData(ini)} a ${fmtData(fim)}`;
  const dd = (d: Date) => String(d.getDate()).padStart(2, "0");
  const mm = (d: Date) => String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = (d: Date) => String(d.getFullYear());
  const inicioTxt = `${dd(dIni)}/${mm(dIni)}`;
  const fimTxt = `${dd(dFim)}/${mm(dFim)}/${yyyy(dFim)}`;
  return `${inicioTxt} a ${fimTxt}`;
}

function cortarTextoPdf(doc: jsPDF, texto: string, maxWidth: number, fontSize?: number): string {
  const limpo = limparTexto(texto || "");
  if (!limpo) return "—";
  if (fontSize) doc.setFontSize(fontSize);
  if (doc.getTextWidth(limpo) <= maxWidth) return limpo;
  let t = limpo;
  while (t.length > 1 && doc.getTextWidth(`${t}…`) > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

function somarParadasItens(itens: ItemPDFFatura[]): number | null {
  let total = 0;
  let tem = false;
  for (const i of itens || []) {
    if (i.paradasQtd != null && Number.isFinite(Number(i.paradasQtd))) {
      total += Number(i.paradasQtd);
      tem = true;
    }
  }
  return tem ? total : null;
}

function identificadorFaturaItem(item: ItemPDFFatura): string {
  const direto = limparTexto(item.identificador || item.numeroOS || (item.os && item.os !== "—" ? item.os : ""));
  if (direto) return direto;
  const rom = limparTexto(item.romaneio);
  if (rom) return `OC ${rom}`;
  const desc = limparTexto(item.descricao);
  const prefixo = desc.split(" — ")[0] || desc;
  if (/^(OS-|ALOC-|OC\b|ROMANEIO\b)/i.test(prefixo)) return prefixo;
  return "—";
}

function rotaParadasFatura(item: ItemPDFFatura): string {
  const regiao = limparTexto(item.regiaoRota || "");
  const paradas = item.paradasQtd != null && Number.isFinite(Number(item.paradasQtd))
    ? Number(item.paradasQtd)
    : null;
  if (regiao && paradas != null) return `${regiao} — ${paradas} parada${paradas === 1 ? "" : "s"}`;
  if (regiao) return regiao;
  if (paradas != null) return `${paradas} parada${paradas === 1 ? "" : "s"}`;
  return "—";
}

/** Filete superior superfino (~1,2 mm ≈ 3,4 pt): 15% laranja à esquerda + 85% roxo. */
function drawFileteTopoFatura(doc: jsPDF, pageWidth: number) {
  const altura = 3.4;
  const larguraLaranja = pageWidth * 0.15;
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.rect(0, 0, larguraLaranja, altura, "F");
  doc.setFillColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.rect(larguraLaranja, 0, pageWidth - larguraLaranja, altura, "F");
}

/** Logo oficial ampliado, com proporção preservada e sem texto redundante ao lado. */
function drawLogoFaturaOficial(
  doc: jsPDF,
  logo: ImagemOtimizadaPdf | null,
  x: number,
  y: number,
  maxW: number,
  maxH: number
): { w: number; h: number } {
  if (logo?.dataUrl) {
    try {
      const ratio = (logo.largura || 640) / (logo.altura || 427);
      let w = maxW;
      let h = w / ratio;
      if (h > maxH) {
        h = maxH;
        w = h * ratio;
      }
      doc.addImage(logo.dataUrl, logo.formato, x, y, w, h, undefined, "FAST");
      return { w, h };
    } catch {
      // Sem imagem: não duplica o nome da marca em texto no cabeçalho.
    }
  }
  return { w: 0, h: 0 };
}

function drawCabecalhoOficialFatura(
  doc: jsPDF,
  input: PdfFaturaInput,
  logo: ImagemOtimizadaPdf | null,
  opts: { subtitulo?: string; tipoNumeracao?: "FATURA" | "EXTRATO"; corDivisoria?: [number, number, number] }
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const rightEdge = pageWidth - margin;

  drawFileteTopoFatura(doc, pageWidth);

  // COLUNA ESQUERDA (~58%): logo ampliado + tagline + 2/3 linhas institucionais
  const leftW = contentWidth * 0.58;
  const logoY = 13;
  const logoDims = drawLogoFaturaOficial(doc, logo, margin, logoY, 168, 50);
  const logoBottom = logoDims.h > 0 ? logoY + logoDims.h : logoY + 26;

  const taglineY = logoBottom + 6.5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.2);
  doc.setTextColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.text(DADOS_INSTITUCIONAIS_CONEXAO.tagline, margin, taglineY, { maxWidth: leftW });

  const linhaInst1 = [
    `CNPJ: ${DADOS_INSTITUCIONAIS_CONEXAO.cnpj}`,
    `IE: ${DADOS_INSTITUCIONAIS_CONEXAO.ie}`,
    `IM: ${DADOS_INSTITUCIONAIS_CONEXAO.im}`,
  ].join("   •   ");
  const linhaEndereco = DADOS_INSTITUCIONAIS_CONEXAO.endereco;
  const linhaTelefoneEmail = `${DADOS_INSTITUCIONAIS_CONEXAO.telefone}  •  ${DADOS_INSTITUCIONAIS_CONEXAO.emailFinanceiro}`;
  const linhaInst2Completa = [
    DADOS_INSTITUCIONAIS_CONEXAO.endereco,
    DADOS_INSTITUCIONAIS_CONEXAO.telefone,
    DADOS_INSTITUCIONAIS_CONEXAO.emailFinanceiro,
  ].join("   •   ");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.3);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  const cabeEmDuasLinhas = doc.getTextWidth(linhaInst2Completa) <= leftW;
  const linhasInstitucionais = cabeEmDuasLinhas
    ? [linhaInst1, linhaInst2Completa]
    : [linhaInst1, linhaEndereco, linhaTelefoneEmail];

  let cursorInst = taglineY + 11;
  linhasInstitucionais.forEach((linha, idx) => {
    doc.text(linha, margin, cursorInst);
    if (idx < linhasInstitucionais.length - 1) cursorInst += 9.5;
  });
  const leftBottom = cursorInst + 3;

  // COLUNA DIREITA (~42%): título, emissão, badge de status e vencimento
  const colDirW = contentWidth * 0.42;
  const numeracao = resolverNumeracaoFaturaPdf(input);
  const status = textoStatusFaturaPdf(input);
  const cores = corStatusFaturaPdf(status);

  let yRight = 24;
  if (opts.subtitulo) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.4);
    doc.setTextColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
    doc.text(cortarTextoPdf(doc, opts.subtitulo, colDirW), rightEdge, yRight + 7, { align: "right" });
    yRight += 11;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.2);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text(cortarTextoPdf(doc, numeracao.titulo, colDirW), rightEdge, yRight + 10, { align: "right" });
  yRight += 16;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.4);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  doc.text(`Emissão: ${fmtData(input.data)}`, rightEdge, yRight + 8, { align: "right" });
  yRight += 12;

  const vencTxt = `Vencimento: ${fmtData(input.vencimento)}`;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  const larguraConteudoBadge = Math.max(doc.getTextWidth(status), doc.getTextWidth(vencTxt));
  const badgeW = Math.min(colDirW, Math.max(118, larguraConteudoBadge + 26));
  const badgeX = rightEdge - badgeW;
  const badgeH = 19;

  const badgeY = yRight;
  doc.setFillColor(cores.bg[0], cores.bg[1], cores.bg[2]);
  doc.setDrawColor(cores.border[0], cores.border[1], cores.border[2]);
  doc.setLineWidth(0.6);
  doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 4, 4, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(cores.fg[0], cores.fg[1], cores.fg[2]);
  doc.text(status, badgeX + badgeW / 2, badgeY + badgeH / 2 + 2.7, { align: "center" });

  const vencY = badgeY + badgeH + 5;
  doc.setFillColor(orangeSoftRGB[0], orangeSoftRGB[1], orangeSoftRGB[2]);
  doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.setLineWidth(0.6);
  doc.roundedRect(badgeX, vencY, badgeW, badgeH, 4, 4, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.8);
  doc.setTextColor(154, 52, 18);
  doc.text(vencTxt, badgeX + badgeW / 2, vencY + badgeH / 2 + 2.7, { align: "center" });
  doc.setLineWidth(0.1);

  const rightBottom = vencY + badgeH;

  // Sem barra laranja grossa: apenas fio finíssimo cinza-claro + respiro branco.
  const dividerY = Math.max(leftBottom, rightBottom) + 14;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.7);
  doc.line(margin, dividerY, rightEdge, dividerY);
  doc.setLineWidth(0.1);
  return dividerY + 14;
}

function drawCabecalhoContinuacaoFatura(doc: jsPDF, input: PdfFaturaInput, _corDiv: [number, number, number]) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  drawFileteTopoFatura(doc, pageWidth);
  const numeracao = resolverNumeracaoFaturaPdf(input);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text(`${numeracao.titulo} — continuação`, margin, 24);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.6);
  doc.line(margin, 30, pageWidth - margin, 30);
  doc.setLineWidth(0.1);
}

function aplicarRodapeOficialFatura(
  doc: jsPDF,
  input: PdfFaturaInput,
  opts: { mostrarTagline?: boolean } = {}
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    const footerY = pageHeight - 26;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.4);
    doc.line(margin, footerY - 8, pageWidth - margin, footerY - 8);
    doc.setLineWidth(0.1);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    if (opts.mostrarTagline !== false) {
      doc.text(
        `${DADOS_INSTITUCIONAIS_CONEXAO.marca} — ${DADOS_INSTITUCIONAIS_CONEXAO.tagline}`,
        margin,
        footerY,
        { maxWidth: pageWidth - margin * 2 - 100 }
      );
    } else {
      doc.text(DADOS_INSTITUCIONAIS_CONEXAO.marca, margin, footerY);
    }
    doc.setFont("helvetica", "bold");
    doc.text(`Página ${i} de ${total}`, pageWidth - margin, footerY, { align: "right" });
  }
}

function drawResumoColunasFatura(
  doc: jsPDF,
  y: number,
  colunas: Array<{ titulo: string; valor: string; destaque?: boolean; subtitulo?: string }>
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const gap = 8;
  const largura = (pageWidth - margin * 2 - gap * (colunas.length - 1)) / colunas.length;
  const altura = 54;
  colunas.forEach((col, idx) => {
    const x = margin + idx * (largura + gap);
    if (col.destaque) {
      doc.setFillColor(orangeSoftRGB[0], orangeSoftRGB[1], orangeSoftRGB[2]);
      doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
      doc.setLineWidth(0.7);
    } else {
      doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.4);
    }
    doc.roundedRect(x, y, largura, altura, 4, 4, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.4);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    doc.text(col.titulo.toUpperCase(), x + 7, y + 13);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(col.destaque ? 12 : 9);
    doc.setTextColor(col.destaque ? 154 : slate700[0], col.destaque ? 52 : slate700[1], col.destaque ? 18 : slate700[2]);
    doc.text(cortarTextoPdf(doc, col.valor, largura - 14), x + 7, y + 29);
    if (col.subtitulo) {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(6.8);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text(cortarTextoPdf(doc, col.subtitulo, largura - 14), x + 7, y + 43);
    }
  });
  doc.setLineWidth(0.1);
  return y + altura + 16;
}

function drawTituloBarraLaranja(doc: jsPDF, x: number, y: number, titulo: string): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.rect(x, y - 1, 3.2, 13, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text(titulo, x + 8, y + 8.5);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(x, y + 16, pageWidth - margin, y + 16);
  doc.setLineWidth(0.1);
  return y + 24;
}

function garantirEspacoFatura(
  doc: jsPDF,
  y: number,
  altura: number,
  input: PdfFaturaInput,
  corDiv: [number, number, number]
): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (y + altura <= pageHeight - 64) return y;
  doc.addPage();
  drawCabecalhoContinuacaoFatura(doc, input, corDiv);
  return 44;
}

/**
 * Bloco estruturado CLIENTE / TOMADOR (estilos oficiais roxo + laranja).
 * Exibe Razão Social, Nome Fantasia (se diferente), CNPJ/CPF, IE, Endereço
 * completo e E-mail em grade com rótulos sutis, sem colagem/corte.
 */
function drawBlocoClienteTomadorFatura(doc: jsPDF, input: PdfFaturaInput, yInicial: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const dc = input.dadosCliente;
  const razao = limparTexto(dc?.razaoSocial || input.cliente || "") || "Cliente não informado";
  const fantasia = limparTexto(dc?.nomeFantasia || "");
  const mostrarFantasia = !!fantasia && fantasia.toLowerCase() !== razao.toLowerCase();
  const cnpj = limparTexto(dc?.cnpj || input.clienteCnpj || "");
  const ie = limparTexto(dc?.ie || input.clienteIe || "");
  const endereco = limparTexto(
    dc?.enderecoCompleto ||
      (dc?.endereco
        ? `${dc.endereco}${dc.cidade ? ` — ${dc.cidade}/${dc.uf || ""}` : ""}`
        : "")
  );
  const email = limparTexto(
    dc?.emailFinanceiro ||
      dc?.email ||
      dc?.emailsPara?.[0] ||
      dc?.todosEmails?.[0] ||
      ""
  );

  const campos: Array<{ label: string; valor: string; full?: boolean }> = [
    { label: "Razão Social", valor: razao, full: true },
  ];
  if (mostrarFantasia) campos.push({ label: "Nome Fantasia", valor: fantasia });
  campos.push({ label: "CNPJ/CPF", valor: cnpj || "Não informado" });
  campos.push({ label: "Inscrição Estadual", valor: ie || "Não informado" });
  if (mostrarFantasia) {
    campos.push({ label: "E-mail", valor: email || "Não informado" });
  } else {
    campos.push({ label: "E-mail", valor: email || "Não informado", full: true });
  }
  campos.push({ label: "Endereço completo", valor: endereco || "Não informado", full: true });

  const linhas: Array<Array<{ label: string; valor: string; full?: boolean }>> = [];
  for (let i = 0; i < campos.length;) {
    const atual = campos[i];
    if (atual.full) {
      linhas.push([atual]);
      i += 1;
    } else if (campos[i + 1] && !campos[i + 1].full) {
      linhas.push([atual, campos[i + 1]]);
      i += 2;
    } else {
      linhas.push([atual]);
      i += 1;
    }
  }

  const titleH = 16;
  const pad = 8;
  const colGap = 10;
  const colW = (contentWidth - pad * 2 - colGap) / 2;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.6);
  const linhasCalculadas = linhas.map((celulas) => {
    const medidas = celulas.map((c, idx) => {
      const width = c.full ? contentWidth - pad * 2 : colW;
      const lines = doc.splitTextToSize(c.valor, width) as string[];
      return { ...c, lines, xOffset: idx * (colW + colGap) };
    });
    const maxLines = Math.max(1, ...medidas.map((m) => m.lines.length));
    const h = Math.max(25, 16 + maxLines * 9.2);
    return { medidas, h };
  });
  const bodyH = linhasCalculadas.reduce((s, l) => s + l.h, 0) + pad;
  const totalH = titleH + bodyH;

  let y = yInicial;
  if (y + totalH > pageHeight - 64) {
    doc.addPage();
    drawCabecalhoContinuacaoFatura(doc, input, orangeRGB);
    y = 44;
  }

  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y, contentWidth, totalH, 4, 4, "FD");
  doc.setFillColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.rect(margin, y, contentWidth, titleH, "F");
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.rect(margin, y, 3.2, titleH, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.4);
  doc.setTextColor(255, 255, 255);
  doc.text("CLIENTE / TOMADOR", margin + 10, y + 11);

  let cursorY = y + titleH + 4;
  linhasCalculadas.forEach((linha) => {
    linha.medidas.forEach((m) => {
      const x = margin + pad + m.xOffset;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.9);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text(m.label.toUpperCase(), x, cursorY + 7);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(7.6);
      doc.setTextColor(slate700[0], slate700[1], slate700[2]);
      doc.text(m.lines, x, cursorY + 16);
    });
    cursorY += linha.h;
  });
  doc.setLineWidth(0.1);
  return y + totalH + 12;
}

function prepararResumoFatura(input: PdfFaturaInput) {
  const dc = input.dadosCliente;
  const nome = limparTexto(dc?.razaoSocial || dc?.nomeFantasia || input.cliente || "");
  const cnpj = dc?.cnpj || input.clienteCnpj || "";
  const cidade = dc?.cidade && dc?.uf ? `${dc.cidade}/${dc.uf}` : (dc?.cidade || "");
  const sub = [cnpj ? `CNPJ/CPF: ${cnpj}` : "", cidade].filter(Boolean).join(" · ");
  const paradas = somarParadasItens(input.itens);
  return {
    clientePrincipal: nome || "Cliente não informado",
    clienteSub: sub,
    periodo: periodoFaturaTexto(input),
    qtdViagens: `${input.itens.length} viagem${input.itens.length === 1 ? "" : "s"}`,
    paradasTexto: paradas == null ? "—" : `${paradas} parada${paradas === 1 ? "" : "s"}`,
    emissao: fmtData(input.data),
  };
}

export const PADDING_DIREITO_TOTAL_FATURA = 11; // ~4 mm de respiro interno à direita

export function geometriaTotalLiquidoFatura(pageWidth: number, margin = 40) {
  const boxW = 255;
  const boxRight = pageWidth - margin;
  const boxLeft = boxRight - boxW - 5;
  const valorX = boxRight - PADDING_DIREITO_TOTAL_FATURA;
  return {
    boxW,
    boxLeft,
    boxRight,
    valorX,
    paddingDireito: PADDING_DIREITO_TOTAL_FATURA,
  };
}

function drawQuadroTotaisFatura(
  doc: jsPDF,
  input: PdfFaturaInput,
  y: number
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const totais = calcularTotaisFaturaPDF(input);
  const geo = geometriaTotalLiquidoFatura(pageWidth, margin);
  const boxW = geo.boxW;
  const linhas: Array<{ label: string; valor: string; destaque?: boolean }> = [
    { label: "Subtotal dos Serviços", valor: fmt(totais.subtotal) },
    { label: "Adicionais (KM / Pedágio / Espera / Taxas)", valor: fmt(totais.adicionais) },
  ];
  if (totais.descontos > 0) linhas.push({ label: "Descontos", valor: `- ${fmt(totais.descontos)}` });
  linhas.push({ label: "TOTAL LÍQUIDO A PAGAR", valor: fmt(totais.total), destaque: true });
  const alturaLinha = 15;
  const boxH = linhas.length * alturaLinha + 12;
  y = garantirEspacoFatura(doc, y, boxH + 8, input, orangeRGB);
  const boxX = pageWidth - margin - boxW;
  linhas.forEach((l, idx) => {
    const rowY = y + 6 + idx * alturaLinha;
    if (l.destaque) {
      doc.setFillColor(orangeSoftRGB[0], orangeSoftRGB[1], orangeSoftRGB[2]);
      doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
      doc.setLineWidth(0.7);
      doc.roundedRect(boxX - 5, rowY - 3, boxW + 5, 17, 3, 3, "FD");
      doc.setLineWidth(0.1);
    }
    doc.setFont("helvetica", l.destaque ? "bold" : "normal");
    doc.setFontSize(l.destaque ? 8.8 : 7.6);
    doc.setTextColor(l.destaque ? 154 : slate700[0], l.destaque ? 52 : slate700[1], l.destaque ? 18 : slate700[2]);
    doc.text(l.label, boxX + 3, rowY + 7);
    doc.text(l.valor, geo.valorX, rowY + 7, { align: "right" });
  });
  return y + boxH + 14;
}

function drawFaixaPagamentoFatura(doc: jsPDF, input: PdfFaturaInput, y: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const pag = resolverDadosPagamentoFaturaPdf(input);
  const linhas = [
    `Favorecido: ${pag.favorecido}  |  Banco: ${pag.banco}  |  Ag: ${pag.agencia}  |  CC PJ: ${pag.conta}  |  ${pag.rotuloPix}: ${pag.pix}`,
  ];
  const altura = 46;
  y = garantirEspacoFatura(doc, y, altura + 8, input, orangeRGB);
  doc.setFillColor(graySoftRGB[0], graySoftRGB[1], graySoftRGB[2]);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, contentWidth, altura, 4, 4, "FD");
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.rect(margin, y, 4, altura, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.2);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text("DADOS PARA PAGAMENTO", margin + 12, y + 14);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.4);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  doc.text(linhas[0], margin + 12, y + 27, { maxWidth: contentWidth - 22 });
  doc.setFontSize(6.6);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text(
    `Dúvidas / Financeiro: ${DADOS_INSTITUCIONAIS_CONEXAO.telefone}  ·  ${DADOS_INSTITUCIONAIS_CONEXAO.emailFinanceiro}`,
    margin + 12,
    y + 39
  );
  doc.setLineWidth(0.1);
  return y + altura + 14;
}

function drawAssinaturasFatura(doc: jsPDF, input: PdfFaturaInput, y: number): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const gap = 30;
  const largura = (pageWidth - margin * 2 - gap) / 2;
  y = garantirEspacoFatura(doc, y, 58, input, orangeRGB);
  doc.setDrawColor(slate700[0], slate700[1], slate700[2]);
  doc.setLineWidth(0.6);
  doc.line(margin, y + 24, margin + largura, y + 24);
  doc.line(margin + largura + gap, y + 24, pageWidth - margin, y + 24);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text("Conexão Express — Financeiro", margin + largura / 2, y + 36, { align: "center" });
  doc.text("Aceite / Conferência do Cliente", margin + largura + gap + largura / 2, y + 36, { align: "center" });
  doc.setLineWidth(0.1);
  return y + 48;
}

// ── ESTILO 1 — PADRÃO CRONOLÓGICO ──────────────────────────────────────────────
async function gerarPdfPadraoCronologico(input: PdfFaturaInput): Promise<jsPDF> {
  const doc = new jsPDF("portrait", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const logo = await carregarLogoFaturaOtimizada({
    logoBase64: input.logoBase64,
    logoPath: input.empresa?.logoPath,
  });
  let y = drawCabecalhoOficialFatura(doc, input, logo, {
    tipoNumeracao: "FATURA",
    corDivisoria: orangeRGB,
  });
  y = drawBlocoClienteTomadorFatura(doc, input, y);
  const resumo = prepararResumoFatura(input);
  y = drawResumoColunasFatura(doc, y, [
    { titulo: "Período de Apuração", valor: resumo.periodo },
    { titulo: "Qtd. Lançamentos", valor: resumo.qtdViagens },
    { titulo: "Total de Paradas", valor: resumo.paradasTexto, destaque: true },
  ]);
  y = drawTituloBarraLaranja(doc, margin, y, "RELAÇÃO CRONOLÓGICA — RASTREABILIDADE & DOC. FISCAL");

  autoTable(doc, {
    startY: y,
    head: [[
      "DATA",
      "RASTREABILIDADE (REF. DO CLIENTE)",
      "DOC. FISCAL (NF-E / CT-E)",
      "NOME DO PRESTADOR",
      "MODAL",
      "ROTA (REGIÃO / PARADAS)",
      "VALOR (R$)",
    ]],
    body: input.itens.map((item) => [
      fmtDataCurta(item.data),
      cortarTextoPdf(doc, identificadorFaturaItem(item), 92, 7),
      cortarTextoPdf(doc, item.documentoFiscal || item.cte || item.nfse || "—", 72, 7),
      cortarTextoPdf(doc, item.prestadorNome || "—", 92, 7),
      cortarTextoPdf(doc, item.modal || "—", 50, 7),
      cortarTextoPdf(doc, rotaParadasFatura(item), 84, 7),
      fmt(item.valor),
    ]),
    theme: "striped",
    showHead: "everyPage",
    headStyles: {
      fillColor: purpleRGB,
      textColor: [255, 255, 255],
      fontSize: 6.6,
      halign: "center",
      valign: "middle",
      cellPadding: 4,
      lineColor: orangeRGB,
      lineWidth: 0.6,
    },
    bodyStyles: { fontSize: 7, textColor: slate700, valign: "middle", cellPadding: 3.6 },
    alternateRowStyles: { fillColor: [250, 247, 255] },
    columnStyles: {
      0: { cellWidth: 46, halign: "center" },
      1: { cellWidth: 98, halign: "left" },
      2: { cellWidth: 78, halign: "left" },
      3: { cellWidth: 92, halign: "left" },
      4: { cellWidth: 50, halign: "center" },
      5: { cellWidth: 86, halign: "left" },
      6: { cellWidth: 63, halign: "right", fontStyle: "bold" },
    },
    margin: { left: margin, right: margin, top: 44, bottom: 56 },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) drawCabecalhoContinuacaoFatura(doc, input, orangeRGB);
    },
  });

  const last1 = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
  y = (last1?.finalY ?? y) + 10;
  doc.setFont("helvetica", "italic");
  doc.setFontSize(6.4);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text(
    "* A coluna Rastreabilidade exibe o identificador adotado pelo cliente na operação: O.S (Ordem de Serviço), Aloc (Alocação), O.C (Ordem de Carregamento) ou Romaneio.",
    margin,
    y,
    { maxWidth: pageWidth - margin * 2 }
  );
  y += 18;
  y = drawQuadroTotaisFatura(doc, input, y);
  y = drawFaixaPagamentoFatura(doc, input, y);
  drawAssinaturasFatura(doc, input, y);
  aplicarRodapeOficialFatura(doc, input);
  return doc;
}

// ── ESTILO 2 — EXTRATO EXECUTIVO POR PRESTADOR ────────────────────────────────
async function gerarPdfPorPrestador(input: PdfFaturaInput): Promise<jsPDF> {
  const doc = new jsPDF("portrait", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const logo = await carregarLogoFaturaOtimizada({
    logoBase64: input.logoBase64,
    logoPath: input.empresa?.logoPath,
  });
  let y = drawCabecalhoOficialFatura(doc, input, logo, {
    subtitulo: "EXTRATO EXECUTIVO POR PRESTADOR",
    tipoNumeracao: "EXTRATO",
    corDivisoria: purpleRGB,
  });
  y = drawBlocoClienteTomadorFatura(doc, input, y);
  const resumo = prepararResumoFatura(input);
  y = drawResumoColunasFatura(doc, y, [
    { titulo: "Período de Apuração", valor: resumo.periodo },
    { titulo: "Data de Emissão", valor: resumo.emissao },
  ]);
  y = drawTituloBarraLaranja(doc, margin, y, "DETALHAMENTO AGRUPADO POR PRESTADOR");

  const grupos = agruparItensFaturaPorPrestador(input.itens);
  const totalGeral = calcularTotaisFaturaPDF(input);

  for (const grupo of grupos) {
    y = garantirEspacoFatura(doc, y, 88, input, purpleRGB);
    // faixa superior roxa escura do prestador
    const bandH = 20;
    doc.setFillColor(purpleDarkRGB[0], purpleDarkRGB[1], purpleDarkRGB[2]);
    doc.rect(margin, y, pageWidth - margin * 2, bandH, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(
      cortarTextoPdf(doc, `PRESTADOR: ${grupo.prestadorNome}`, pageWidth - margin * 2 - 190),
      margin + 7,
      y + 13
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.4);
    doc.text(
      cortarTextoPdf(doc, `Modalidade: ${grupo.modalidade} | ${grupo.itens.length} atendimento${grupo.itens.length === 1 ? "" : "s"}`, 185),
      pageWidth - margin - 7,
      y + 13,
      { align: "right" }
    );
    y += bandH;

    autoTable(doc, {
      startY: y,
      head: [["DATA", "Nº OS / OC ALOC", "ROTA / DESCRIÇÃO", "STATUS / RECEBEDOR", "VALOR (R$)"]],
      body: grupo.itens.map((item) => [
        fmtDataCurta(item.data),
        cortarTextoPdf(doc, identificadorFaturaItem(item), 102, 7.2),
        cortarTextoPdf(doc, item.servicoTrajeto || item.descricao || item.regiaoRota || "Serviço de transporte", 172, 7.2),
        cortarTextoPdf(doc, item.statusRecebedor || item.recebedor || "—", 102, 7.2),
        fmt(item.valor),
      ]),
      theme: "grid",
      showHead: "everyPage",
      headStyles: {
        fillColor: purpleRGB,
        textColor: [255, 255, 255],
        fontSize: 6.8,
        halign: "center",
        valign: "middle",
        cellPadding: 4,
      },
      bodyStyles: { fontSize: 7.2, textColor: slate700, valign: "middle", cellPadding: 3.6 },
      alternateRowStyles: { fillColor: [248, 245, 255] },
      columnStyles: {
        0: { cellWidth: 48, halign: "center" },
        1: { cellWidth: 102, halign: "left" },
        2: { cellWidth: 188, halign: "left" },
        3: { cellWidth: 107, halign: "left" },
        4: { cellWidth: 67, halign: "right", fontStyle: "bold" },
      },
      margin: { left: margin, right: margin, top: 44, bottom: 56 },
      didDrawPage: (data) => {
        if (data.pageNumber > 1) drawCabecalhoContinuacaoFatura(doc, input, purpleRGB);
      },
    });

    const lastGroup = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
    y = (lastGroup?.finalY ?? y) + 7;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
    doc.text(`Subtotal — ${grupo.prestadorNome}`, margin, y + 6);
    doc.setTextColor(slate700[0], slate700[1], slate700[2]);
    doc.text(fmt(grupo.subtotal), pageWidth - margin, y + 6, { align: "right" });
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.4);
    doc.line(margin, y + 11, pageWidth - margin, y + 11);
    y += 22;
  }

  // total geral da fatura
  y = garantirEspacoFatura(doc, y, 44, input, purpleRGB);
  doc.setFillColor(orangeSoftRGB[0], orangeSoftRGB[1], orangeSoftRGB[2]);
  doc.setDrawColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.setLineWidth(0.9);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 30, 4, 4, "FD");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text(
    `TOTAL GERAL DA FATURA (${input.itens.length} OS / OC Aloc)`,
    margin + 10,
    y + 19
  );
  doc.setFontSize(11);
  doc.setTextColor(154, 52, 18);
  doc.text(fmt(totalGeral.total), pageWidth - margin - 11, y + 19, { align: "right" });
  doc.setLineWidth(0.1);
  y += 46;

  // dados para pagamento em 2 colunas
  const pag = resolverDadosPagamentoFaturaPdf(input);
  const pagH = 106;
  y = garantirEspacoFatura(doc, y, pagH + 16, input, purpleRGB);
  doc.setFillColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.rect(margin, y - 1, 3.2, 12, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text("DADOS PARA PAGAMENTO", margin + 8, y + 8);
  y += 18;
  const colW = (pageWidth - margin * 2 - 12) / 2;
  const esquerdaX = margin;
  const direitaX = margin + colW + 12;
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.roundedRect(esquerdaX, y, colW, pagH - 18, 4, 4, "FD");
  doc.roundedRect(direitaX, y, colW, pagH - 18, 4, 4, "FD");
  const linhasTransf = [
    ["Favorecido", pag.favorecido],
    ["Banco", pag.banco],
    ["Ag", pag.agencia],
    ["CC", pag.conta],
  ];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.6);
  doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
  doc.text("TRANSFERÊNCIA BANCÁRIA", esquerdaX + 8, y + 14);
  doc.text("PIX INSTANTÂNEO", direitaX + 8, y + 14);
  linhasTransf.forEach(([label, valor], idx) => {
    const ly = y + 28 + idx * 14;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(slate500[0], slate500[1], slate500[2]);
    doc.text(`${label}:`, esquerdaX + 8, ly);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(slate700[0], slate700[1], slate700[2]);
    doc.text(cortarTextoPdf(doc, valor, colW - 70), esquerdaX + 62, ly);
  });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text("Chave Pix:", direitaX + 8, y + 32);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  doc.text(cortarTextoPdf(doc, pag.pix, colW - 16), direitaX + 8, y + 46);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text(`(${pag.rotuloPix})`, direitaX + 8, y + 58);
  doc.text(`Dúvidas / Financeiro: ${DADOS_INSTITUCIONAIS_CONEXAO.telefone}`, direitaX + 8, y + 74);
  doc.setLineWidth(0.1);

  aplicarRodapeOficialFatura(doc, input, { mostrarTagline: false });
  return doc;
}

// ── ESTILO 3 — DEMONSTRATIVO ANALÍTICO & COMPROVANTES ─────────────────────────
async function gerarPdfAnaliticoComprovantes(input: PdfFaturaInput): Promise<jsPDF> {
  const doc = new jsPDF("portrait", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const logo = await carregarLogoFaturaOtimizada({
    logoBase64: input.logoBase64,
    logoPath: input.empresa?.logoPath,
  });

  // URLs de comprovantes estritamente isoladas por item (alocação/parada).
  const evidenciasPorItem = input.itens.map((item) =>
    selecionarEvidenciasDoItem(item.evidencias || [], {
      alocacaoId: item.alocacaoId,
      paradaId: item.paradaId,
    })
  );
  const todasUrls = evidenciasPorItem.flatMap((lista) => lista.map((e) => e.url));
  const imagens = await carregarEvidenciasParalelo(todasUrls);

  let y = drawCabecalhoOficialFatura(doc, input, logo, {
    tipoNumeracao: "FATURA",
    corDivisoria: orangeRGB,
  });
  y = drawBlocoClienteTomadorFatura(doc, input, y);
  const resumo = prepararResumoFatura(input);
  y = drawResumoColunasFatura(doc, y, [
    { titulo: "Período de Apuração", valor: resumo.periodo },
    { titulo: "Qtd. Lançamentos", valor: resumo.qtdViagens },
    { titulo: "Total de Paradas", valor: resumo.paradasTexto, destaque: true },
  ]);
  y = drawTituloBarraLaranja(doc, margin, y, "DEMONSTRATIVO ANALÍTICO & COMPROVANTES");

  input.itens.forEach((item, idx) => {
    const decomp = calcularDecomposicaoItemFaturaPDF(item);
    const evidencias = evidenciasPorItem[idx];
    y = garantirEspacoFatura(doc, y, 120, input, orangeRGB);

    // faixa do serviço
    doc.setFillColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
    doc.rect(margin, y, contentWidth, 18, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text(
      cortarTextoPdf(doc, `${identificadorFaturaItem(item)} — ${fmtDataCurta(item.data)}`, contentWidth - 140),
      margin + 7,
      y + 12
    );
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    doc.text(
      cortarTextoPdf(doc, `${item.prestadorNome || "—"}${item.modal ? ` · ${item.modal}` : ""}`, 130),
      pageWidth - margin - 7,
      y + 12,
      { align: "right" }
    );
    y += 24;

    // decomposição em centavos (2 colunas de rubricas)
    const linhas: Array<[string, string]> = [
      ["Frete / Base", fmt(decomp.freteBase)],
      ["KM excedente", fmt(decomp.kmExcedente)],
      ["Pedágio", fmt(decomp.pedagio)],
      ["Ajudante", fmt(decomp.ajudante)],
      ["Diária", fmt(decomp.diaria)],
      ["Saídas adicionais", fmt(decomp.saidasAdicionais)],
      ["Outros adicionais", fmt(decomp.outrosAdicionais)],
      ["Descontos", decomp.descontos > 0 ? `- ${fmt(decomp.descontos)}` : fmt(0)],
    ];
    const colLargura = contentWidth / 2;
    const boxH = 16 + 4 * 13 + 4;
    doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.4);
    doc.roundedRect(margin, y, contentWidth, boxH, 4, 4, "FD");
    linhas.forEach(([label, valor], i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const lx = margin + 8 + col * colLargura;
      const ly = y + 15 + row * 13;
      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.2);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text(label, lx, ly);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(slate700[0], slate700[1], slate700[2]);
      doc.text(valor, lx + colLargura - 18, ly, { align: "right" });
    });
    y += boxH + 2;
    doc.setFillColor(orangeSoftRGB[0], orangeSoftRGB[1], orangeSoftRGB[2]);
    doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
    doc.setLineWidth(0.6);
    doc.roundedRect(margin, y, contentWidth, 18, 0, 0, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8.2);
    doc.setTextColor(154, 52, 18);
    doc.text("Total do Serviço", margin + 8, y + 12);
    doc.text(fmt(decomp.total), pageWidth - margin - 8, y + 12, { align: "right" });
    doc.setLineWidth(0.1);
    y += 28;

    // comprovantes/PODs estritamente vinculados ao item
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.6);
    doc.setTextColor(purpleRGB[0], purpleRGB[1], purpleRGB[2]);
    doc.text("COMPROVANTES / EVIDÊNCIAS", margin, y);
    y += 8;
    if (evidencias.length === 0) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(7);
      doc.setTextColor(slate500[0], slate500[1], slate500[2]);
      doc.text("Nenhum comprovante anexado para este serviço.", margin, y + 6);
      y += 24;
    } else {
      const colW = (contentWidth - 12) / 2;
      const cardH = 102;
      for (let i = 0; i < evidencias.length; i += 2) {
        y = garantirEspacoFatura(doc, y, cardH + 8, input, orangeRGB);
        const par = evidencias.slice(i, i + 2);
        par.forEach((ev, j) => {
          const x = margin + j * (colW + 12);
          doc.setDrawColor(226, 232, 240);
          doc.setLineWidth(0.4);
          doc.roundedRect(x, y, colW, cardH, 4, 4, "S");
          const img = imagens.get(ev.url) || null;
          const boxImgW = colW - 12;
          const boxImgH = 66;
          if (img?.dataUrl) {
            try {
              const ratio = (img.largura || 1000) / (img.altura || 750);
              let w = boxImgW;
              let h = w / ratio;
              if (h > boxImgH) {
                h = boxImgH;
                w = h * ratio;
              }
              doc.addImage(
                img.dataUrl,
                img.formato,
                x + 6 + (boxImgW - w) / 2,
                y + 6 + (boxImgH - h) / 2,
                w,
                h,
                undefined,
                "FAST"
              );
            } catch {
              doc.setFillColor(graySoftRGB[0], graySoftRGB[1], graySoftRGB[2]);
              doc.rect(x + 6, y + 6, boxImgW, boxImgH, "F");
            }
          } else {
            doc.setFillColor(graySoftRGB[0], graySoftRGB[1], graySoftRGB[2]);
            doc.rect(x + 6, y + 6, boxImgW, boxImgH, "F");
            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.6);
            doc.setTextColor(slate500[0], slate500[1], slate500[2]);
            doc.text("Imagem não disponível", x + colW / 2, y + 40, { align: "center" });
          }
          doc.setFont("helvetica", "bold");
          doc.setFontSize(7);
          doc.setTextColor(slate700[0], slate700[1], slate700[2]);
          doc.text(cortarTextoPdf(doc, ev.label || "Comprovante", colW - 12), x + 6, y + 84);
          if (ev.dataHora) {
            doc.setFont("helvetica", "normal");
            doc.setFontSize(6.2);
            doc.setTextColor(slate500[0], slate500[1], slate500[2]);
            doc.text(cortarTextoPdf(doc, fmtDataHora(ev.dataHora), colW - 12), x + 6, y + 95);
          }
        });
        y += cardH + 8;
      }
    }
    doc.setLineWidth(0.1);
    y += 4;
  });

  // total geral + pagamento
  y = drawQuadroTotaisFatura(doc, input, y);
  y = drawFaixaPagamentoFatura(doc, input, y);
  aplicarRodapeOficialFatura(doc, input, { mostrarTagline: true });
  return doc;
}

/** Gera o PDF da Fatura conforme o estilo/modelo escolhido. */
export async function gerarPDFFatura(input: PdfFaturaInput): Promise<jsPDF> {
  const erroConteudo = validarConteudoPdfFatura(input);
  if (erroConteudo) throw new Error(erroConteudo);
  const estilo = input.estiloPdf ? normalizarEstiloPdfFatura(String(input.estiloPdf)) : null;
  if (estilo === "padrao_cronologico") return gerarPdfPadraoCronologico(input);
  if (estilo === "por_prestador") return gerarPdfPorPrestador(input);
  if (estilo === "analitico_comprovantes") return gerarPdfAnaliticoComprovantes(input);
  if (input.modelo === "calvo") return gerarPdfCalvo(input);
  return gerarPdfConexaoExpress(input);
}

// Mantém referência explícita ao estilo padrão para consumidores/testes.
export { ESTILO_PDF_FATURA_PADRAO };

// ═══════════════════════════════════════════════════════════════════════════
// TMS-S04C — RELATÓRIO INDIVIDUAL DE FATURAMENTO DO CLIENTE
// Documento profissional enviado ao cliente para conferência de faturamento.
// Mesma identidade institucional da Fatura (navy + logo oficial).
// ═══════════════════════════════════════════════════════════════════════════

export interface ItemRelatorioFaturamentoIndividual {
  data: string;
  romaneio: string;
  veiculo: string;
  trajeto: string;
  valorBase: number;
  kmAdicional: number;
  pedagio: number;
  reembolso: number;
  descontos: number;
  valorTotal: number;
}

export interface RelatorioFaturamentoIndividualInput {
  cliente: string;
  clienteCnpj?: string;
  periodo: string;
  itens: ItemRelatorioFaturamentoIndividual[];
  resumo: {
    quantidade: number;
    valorBase: number;
    kmAdicional: number;
    pedagio: number;
    reembolso: number;
    descontos: number;
    totalFaturado: number;
  };
  empresa: DadosEmpresaFatura;
  logoBase64?: string;
}

/**
 * Gera o PDF do Relatório Individual de Faturamento do Cliente (landscape).
 * Cliente no topo, tabela definitiva (Data | Romaneio/OC | Veículo/Placa |
 * Valor Base | KM Adicional | Pedágio | Reembolso | Descontos | Valor Total),
 * RESUMO FINANCEIRO e TOTAL FATURADO em destaque. Multi-página.
 */
export async function gerarPDFRelatorioFaturamentoIndividual(input: RelatorioFaturamentoIndividualInput): Promise<jsPDF> {
  const doc = new jsPDF("landscape", "pt", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentWidth = pageWidth - margin * 2;
  const logo = await carregarLogo(input);

  // ══ CABEÇALHO INSTITUCIONAL (faixa navy + logo oficial + empresa) ══════════
  const bandH = 88;
  doc.setFillColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.rect(0, 0, pageWidth, bandH, "F");

  // Logo com presença institucional clara (máximo confortável dentro da faixa).
  drawLogoSafe(doc, logo, {
    x: margin, y: (bandH - 62) / 2, maxWidth: 96, maxHeight: 62, align: "left", valign: "middle",
    onFallback: () => {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.setTextColor(255, 255, 255);
      doc.text("CONEXÃO EXPRESS", margin, 48);
    },
  });

  // Bloco da empresa à direita — centralizado no eixo visual do logo, compacto,
  // sem encostar na borda inferior nem na margem direita.
  const rightEmpresaX = pageWidth - margin - 14;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text(input.empresa.razaoSocial || input.empresa.nomeFantasia || "Conexão Express Transportes LTDA", rightEmpresaX, 25, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(215, 224, 240);
  const linhaCnpj = [`CNPJ: ${input.empresa.cnpj || "—"}`];
  if (input.empresa.ie) linhaCnpj.push(`IE: ${input.empresa.ie}`);
  doc.text(linhaCnpj.join("   "), rightEmpresaX, 43, { align: "right" });
  const cidadeUf = input.empresa.cidade && input.empresa.uf ? `${input.empresa.cidade}/${input.empresa.uf}` : "";
  doc.text(cidadeUf, rightEmpresaX, 57, { align: "right" });
  if (input.empresa.telefone || input.empresa.emailFinanceiro || input.empresa.email) {
    const contatos = [input.empresa.telefone, input.empresa.emailFinanceiro || input.empresa.email].filter(Boolean).join("  ·  ");
    if (contatos) {
      doc.setFontSize(7.5);
      doc.setTextColor(190, 200, 215);
      doc.text(contatos, rightEmpresaX, 70, { align: "right" });
    }
  }

  doc.setDrawColor(orangeRGB[0], orangeRGB[1], orangeRGB[2]);
  doc.setLineWidth(1.2);
  doc.line(0, bandH, pageWidth, bandH);
  doc.setLineWidth(0.1);

  // ══ TÍTULO + SUBTÍTULO ═══════════════════════════════════════════════════
  let y = bandH + 36;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(17);
  doc.setTextColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.text("RELATÓRIO DE FATURAMENTO", pageWidth / 2, y, { align: "center" });
  y += 15;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text("Detalhamento dos serviços realizados", pageWidth / 2, y, { align: "center" });
  y += 14;

  // ══ IDENTIFICAÇÃO DO CLIENTE (no topo do conteúdo) ════════════════════════
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.setDrawColor(220, 226, 236);
  doc.setLineWidth(0.5);
  doc.roundedRect(margin, y - 10, contentWidth, 46, 4, 4, "FD");
  doc.setLineWidth(0.1);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(navyRGB[0], navyRGB[1], navyRGB[2]);
  doc.text(limparTexto(input.cliente) || "Cliente", margin + 12, y + 4);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  if (input.clienteCnpj) doc.text(`CNPJ: ${input.clienteCnpj}`, margin + 12, y + 18);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.setTextColor(slate700[0], slate700[1], slate700[2]);
  const rightX = pageWidth - margin - 12;
  doc.text("Período:", rightX, y, { align: "right" });
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  doc.text(limparTexto(input.periodo) || "—", rightX, y + 13, { align: "right" });
  doc.text(`Data de geração: ${fmtDataHora()}`, rightX, y + 26, { align: "right" });
  y += 46;

  // ══ TABELA PRINCIPAL (paginada, cabeçalho repetido) ═══════════════════════
  y += 8;
  autoTable(doc, {
    startY: y,
    head: [["Data", "Romaneio / OC", "Veículo / Placa", "Valor Base", "KM Adic.", "Pedágio", "Reembolso", "Descontos", "Valor Total"]],
    body: input.itens.map((i) => {
      // Romaneio/OC + trajeto em duas linhas limpas (nunca "—,trajeto").
      const romaneio = limparTexto(i.romaneio) || "—";
      const trajeto = i.trajeto ? limparTexto(i.trajeto) : "";
      const celulaRomaneio = trajeto ? `${romaneio}\n${trajeto}` : romaneio;
      return [
        fmtData(i.data),
        celulaRomaneio,
        limparTexto(i.veiculo) || "—",
        fmt(Number(i.valorBase) || 0),
        Number(i.kmAdicional) > 0 ? fmt(Number(i.kmAdicional) || 0) : "—",
        Number(i.pedagio) > 0 ? fmt(Number(i.pedagio) || 0) : "—",
        Number(i.reembolso) > 0 ? fmt(Number(i.reembolso) || 0) : "—",
        Number(i.descontos) > 0 ? fmt(-(Number(i.descontos) || 0)) : "—",
        fmt(Number(i.valorTotal) || 0),
      ];
    }),
    theme: "striped",
    headStyles: {
      fillColor: navyRGB,
      textColor: [255, 255, 255],
      fontSize: 8,
      valign: "middle",
      cellPadding: 4,
    },
    bodyStyles: { fontSize: 8, textColor: slate700, valign: "middle", cellPadding: 3.5 },
    columnStyles: {
      // Alinhamento idêntico em cabeçalho e conteúdo (valores à direita).
      0: { cellWidth: 55, halign: "center" },
      1: { cellWidth: 118, halign: "left" },
      2: { cellWidth: 98, halign: "left" },
      3: { cellWidth: 82, halign: "right" },
      4: { cellWidth: 74, halign: "right" },
      5: { cellWidth: 70, halign: "right" },
      6: { cellWidth: 70, halign: "right" },
      7: { cellWidth: 78, halign: "right" },
      8: { cellWidth: 90, halign: "right", fontStyle: "bold" },
    },
    margin: { left: margin, right: margin, bottom: 56 },
    didDrawPage: (data) => {
      if (data.pageNumber > 1) {
        doc.setFontSize(7.5);
        doc.setFont("helvetica", "normal");
        doc.setTextColor(slate500[0], slate500[1], slate500[2]);
        doc.text(
          `Conexão Express — Relatório de Faturamento — ${limparTexto(input.cliente)} — Página ${data.pageNumber}`,
          margin, 20
        );
      }
    },
  });

  const last = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
  let afterY = (last?.finalY ?? y) + 16;
  if (afterY > pageHeight - 140) {
    doc.addPage();
    afterY = 40;
  }

  // ══ RESUMO FINANCEIRO ═════════════════════════════════════════════════════
  drawSectionTitle(doc, margin, afterY, "RESUMO FINANCEIRO");
  afterY += 14;
  const resumo = input.resumo;
  const linhasResumo: { label: string; valor: string; destaque?: boolean }[] = [
    { label: "Quantidade de serviços", valor: String(resumo.quantidade || 0) },
    { label: "Valor Base", valor: fmt(Number(resumo.valorBase) || 0) },
    { label: "KM Adicional", valor: fmt(Number(resumo.kmAdicional) || 0) },
    { label: "Pedágios", valor: fmt(Number(resumo.pedagio) || 0) },
    { label: "Reembolsos", valor: fmt(Number(resumo.reembolso) || 0) },
    { label: "Descontos", valor: fmt(-(Number(resumo.descontos) || 0)) },
    { label: "TOTAL FATURADO", valor: fmt(Number(resumo.totalFaturado) || 0), destaque: true },
  ];
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  doc.roundedRect(margin, afterY - 6, contentWidth, linhasResumo.length * 16 + 10, 3, 3, "F");
  doc.setFillColor(lightBg[0], lightBg[1], lightBg[2]);
  linhasResumo.forEach((l) => {
    doc.setFont("helvetica", l.destaque ? "bold" : "normal");
    doc.setFontSize(l.destaque ? 11 : 9);
    doc.setTextColor(l.destaque ? orangeRGB[0] : slate700[0], l.destaque ? orangeRGB[1] : slate700[1], l.destaque ? orangeRGB[2] : slate700[2]);
    doc.text(l.label, margin + 10, afterY + 6);
    doc.text(l.valor, pageWidth - margin - 10, afterY + 6, { align: "right" });
    afterY += 16;
  });

  // ══ RODAPÉ (todas as páginas) ═════════════════════════════════════════════
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    drawRodapeRelatorio(doc, input, i, pageCount);
  }
  return doc;
}

/** Rodapé profissional do Relatório Individual de Faturamento. */
function drawRodapeRelatorio(
  doc: jsPDF,
  input: RelatorioFaturamentoIndividualInput,
  paginaAtual: number,
  totalPaginas: number
) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const footerY = pageHeight - 24;
  doc.setDrawColor(200, 210, 225);
  doc.setLineWidth(0.4);
  doc.line(margin, footerY - 4, pageWidth - margin, footerY - 4);
  doc.setLineWidth(0.1);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(slate500[0], slate500[1], slate500[2]);
  const razao = input.empresa.razaoSocial || input.empresa.nomeFantasia || "Conexão Express Transportes LTDA";
  doc.text(razao, pageWidth / 2, footerY, { align: "center" });
  doc.text(`Gerado em ${fmtDataHora()}`, pageWidth / 2, footerY + 9, { align: "center" });
  doc.text(`Página ${paginaAtual} de ${totalPaginas}`, pageWidth - margin, footerY, { align: "right" });
}

/** Nome de arquivo seguro: Fatura_{NUMERO_OU_PF}_{CLIENTE}.pdf (nunca "rascunho"). */
export function montarNomeArquivoFaturaPdf(input: PdfFaturaInput): string {
  const numeracao = resolverNumeracaoFaturaPdf(input);
  const numeroSan = numeracao.numero.replace(/[^\w-]+/g, "_").replace(/^_+|_+$/g, "") || "FATURA";
  const clienteBase =
    input.cliente || input.dadosCliente?.nomeFantasia || input.dadosCliente?.razaoSocial || "Cliente";
  const clienteSan = String(clienteBase)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48) || "Cliente";
  return `Fatura_${numeroSan}_${clienteSan}.pdf`;
}

/** Baixa o PDF da Fatura. */
export async function baixarPDFFatura(input: PdfFaturaInput, nomeArquivo?: string): Promise<void> {
  const erroConteudo = validarConteudoPdfFatura(input);
  if (erroConteudo) throw new Error(erroConteudo);
  const doc = await gerarPDFFatura(input);
  const nome = nomeArquivo || montarNomeArquivoFaturaPdf(input);
  doc.save(nome);
}

/** Baixa o PDF do Relatório Individual de Faturamento do Cliente. */
export async function baixarPDFRelatorioFaturamentoIndividual(
  input: RelatorioFaturamentoIndividualInput,
  nomeArquivo?: string
): Promise<void> {
  const doc = await gerarPDFRelatorioFaturamentoIndividual(input);
  const nomeCliente = input.cliente.replace(/[^\w-]/g, "_").toLowerCase().replace(/_+/g, "_");
  doc.save(nomeArquivo || `Relatorio_Faturamento_${nomeCliente}.pdf`);
}
