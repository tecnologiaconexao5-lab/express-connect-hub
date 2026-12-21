// ============================================================================
// roteirizadorExportService.ts
//
// Exportação multicanal do Roteirizador Conexão:
//   - WhatsApp (texto formatado, todas as rotas ou por rota) com links Google Maps
//   - Links de navegação (Google Maps rota completa + Waze/Maps por parada)
//   - PDF profissional Conexão Express (roxo + laranja, logo otimizado,
//     Resumo Executivo + Romaneio Individual, paginação "Página X de Y")
//   - Excel (.xlsx) com abas "Resumo das Rotas" e "Paradas Detalhadas"
//   - CSV UTF-8 com BOM compatível com Excel PT-BR
// ============================================================================
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { empresaConfig } from "@/utils/empresaConfig";
import { carregarLogoFaturaOtimizada } from "@/lib/pdf/imagemPdf";
import type { PedidoRoteirizacao } from "@/types/roteirizacao";
import { formatarCepRoteirizador } from "@/services/roteirizacao/roteirizadorTextoParser";

export interface VeiculoExportavel {
  tipoVeiculo?: string;
  placa?: string;
  motorista?: string;
}

export interface RotaExportavel {
  id?: string;
  nome?: string;
  corredor?: string;
  modalSugerido?: string;
  veiculo?: VeiculoExportavel;
  pedidos: PedidoRoteirizacao[];
  distanciaKm?: number;
  tempoMin?: number;
  origemCalculo?: string;
  kmEstimado?: boolean;
  pedagioEstimado?: number;
  pesoKg?: number;
  volumes?: number;
  cubagemM3?: number;
  pesoNaoInformado?: boolean;
}

export interface OrigemExportavel {
  rotulo?: string;
  cep?: string;
  endereco?: string;
  cidade?: string;
  uf?: string;
  latitude?: number;
  longitude?: number;
}

export interface ParteLinkGoogleMaps {
  parte: number;
  totalPartes: number;
  paradas: PedidoRoteirizacao[];
  url: string;
}

/** Google Maps URLs API aceita até 9 waypoints intermediários. */
export const LIMITE_WAYPOINTS_GOOGLE = 9;
export const MAX_PARADAS_POR_LINK_GOOGLE = LIMITE_WAYPOINTS_GOOGLE + 1;

export const ROTAS_EXPORT_PALETA_PDF = {
  roxo: [59, 30, 109] as [number, number, number],
  laranja: [249, 115, 22] as [number, number, number],
};

function fmtBrl(valor: number): string {
  return (Number.isFinite(Number(valor)) ? Number(valor) : 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatarTempoMin(minutos: number): string {
  const total = Math.max(0, Math.round(Number(minutos) || 0));
  if (total <= 0) return "—";
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}h ${String(m).padStart(2, "0")}min`;
  if (h > 0) return `${h}h`;
  return `${m} min`;
}

export function textoEnderecoOrigem(origem?: OrigemExportavel | null): string {
  if (!origem) return "Origem não informada";
  const cidadeUf = [origem.cidade, origem.uf].filter(Boolean).join("/");
  const cep = formatarCepRoteirizador(origem.cep || "") || origem.cep || "";
  const principal = origem.endereco || origem.rotulo || "";
  const endereco = [principal, cidadeUf, cep ? `CEP ${cep}` : ""]
    .filter(Boolean)
    .join(" - ");
  return endereco || origem.rotulo || "Origem não informada";
}

export function textoEnderecoParada(p: PedidoRoteirizacao): string {
  const linha1 = [p.endereco || p.enderecoCompleto, p.numero]
    .filter(Boolean)
    .join(", ");
  const cidadeUf = [p.cidade, p.estado].filter(Boolean).join("/");
  const cep = formatarCepRoteirizador(p.cep || "") || p.cep || "";
  return [
    linha1,
    p.complemento,
    p.bairro,
    cidadeUf,
    cep ? `CEP ${cep}` : "",
  ]
    .filter(Boolean)
    .join(" - ");
}

export function textoParadaParaQueryMaps(p: PedidoRoteirizacao): string {
  const cidadeUf = [p.cidade, p.estado].filter(Boolean).join("/");
  const cep = formatarCepRoteirizador(p.cep || "") || p.cep || "";
  return [
    [p.endereco || p.enderecoCompleto, p.numero].filter(Boolean).join(", "),
    p.complemento,
    p.bairro,
    cidadeUf,
    cep,
  ]
    .filter(Boolean)
    .join(", ");
}

export function gerarLinkGoogleMapsParada(p: PedidoRoteirizacao): string {
  const query = textoParadaParaQueryMaps(p) || p.destinatario || p.id;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function gerarLinkWazeParada(p: PedidoRoteirizacao): string {
  const query = textoParadaParaQueryMaps(p) || p.destinatario || p.id;
  return `https://waze.com/ul?q=${encodeURIComponent(query)}&navigate=yes`;
}

/**
 * Monta links Google Maps da rota completa. Quando a quantidade de paradas
 * excede o limite de waypoints da URL, divide automaticamente em Parte 1,
 * Parte 2... sem perder nenhuma parada (a última parada de uma parte é a
 * origem da parte seguinte).
 */
export function gerarLinksGoogleMapsRota(
  origem: OrigemExportavel | null | undefined,
  paradas: PedidoRoteirizacao[],
): ParteLinkGoogleMaps[] {
  const lista = paradas || [];
  if (lista.length === 0) return [];

  const totalPartes = Math.ceil(lista.length / MAX_PARADAS_POR_LINK_GOOGLE);
  const origemTexto = textoEnderecoOrigem(origem);
  const links: ParteLinkGoogleMaps[] = [];

  for (let i = 0; i < lista.length; i += MAX_PARADAS_POR_LINK_GOOGLE) {
    const bloco = lista.slice(i, i + MAX_PARADAS_POR_LINK_GOOGLE);
    const parte = Math.floor(i / MAX_PARADAS_POR_LINK_GOOGLE) + 1;
    const origemParte =
      i === 0
        ? origemTexto
        : textoParadaParaQueryMaps(lista[i - 1]);
    const destino = bloco[bloco.length - 1];
    const waypoints = bloco
      .slice(0, -1)
      .map((p) => textoParadaParaQueryMaps(p))
      .filter(Boolean);

    const params = new URLSearchParams();
    params.set("api", "1");
    params.set("origin", origemParte);
    params.set("destination", textoParadaParaQueryMaps(destino));
    if (waypoints.length > 0) params.set("waypoints", waypoints.join("|"));
    params.set("travelmode", "driving");

    links.push({
      parte,
      totalPartes,
      paradas: bloco,
      url: `https://www.google.com/maps/dir/?${params.toString()}`,
    });
  }

  return links;
}

function rotuloVeiculo(rota: RotaExportavel): string {
  const modal = rota.modalSugerido || rota.veiculo?.tipoVeiculo || "Veículo";
  const placa = rota.veiculo?.placa ? ` • ${rota.veiculo.placa}` : "";
  return `${modal}${placa}`;
}

function tempoDaRota(rota: RotaExportavel): number {
  if (Number(rota.tempoMin) > 0) return Number(rota.tempoMin);
  const km = Number(rota.distanciaKm) || 0;
  return Math.round((km / 30) * 60 + (rota.pedidos?.length || 0) * 10);
}

function kmDaRota(rota: RotaExportavel): number {
  if (rota.distanciaKm != null && Number.isFinite(Number(rota.distanciaKm))) {
    return Number(rota.distanciaKm);
  }
  const pontos = rota.pedidos || [];
  return Math.max(0, pontos.length * 5);
}

/** Mensagem WhatsApp pronta no padrão limpo Conexão Express (uma rota). */
export function montarMensagemWhatsAppRota(
  rota: RotaExportavel,
  origem?: OrigemExportavel | null,
  indice = 0,
): string {
  const paradas = rota.pedidos || [];
  const km = kmDaRota(rota);
  const tempo = tempoDaRota(rota);
  const pedagio = Number(rota.pedagioEstimado || 0);
  const nomeRota = rota.nome || `Rota ${indice + 1}`;
  const linhas: string[] = [];

  linhas.push(`*${nomeRota.toUpperCase()} — CONEXÃO EXPRESS*`);
  if (rota.corredor) linhas.push(`*Corredor:* ${rota.corredor}`);
  linhas.push(`*Origem / Retirada:* ${textoEnderecoOrigem(origem)}`);
  linhas.push(`*Veículo:* ${rotuloVeiculo(rota)}`);
  if (rota.veiculo?.motorista) {
    linhas.push(`*Motorista:* ${rota.veiculo.motorista}`);
  }
  linhas.push(
    `*Paradas:* ${paradas.length} • *KM:* ~${km.toFixed(1)} km • *Tempo:* ${formatarTempoMin(
      tempo,
    )}`,
  );
  linhas.push(`*Pedágio:* ${fmtBrl(pedagio)} (estimado/manual)`);
  linhas.push("");

  paradas.forEach((p, idx) => {
    const nome = p.destinatario || p.cliente || `Parada ${idx + 1}`;
    linhas.push(`${idx + 1}. *${nome}*`);
    linhas.push(`   ${textoEnderecoParada(p) || "Endereço não informado"}`);
    if (p.observacoes) linhas.push(`   Obs: ${p.observacoes}`);
  });

  const links = gerarLinksGoogleMapsRota(origem, paradas);
  if (links.length > 0) {
    linhas.push("");
    links.forEach((l) => {
      const rotulo =
        l.totalPartes > 1 ? ` (Parte ${l.parte}/${l.totalPartes})` : "";
      linhas.push(`🗺️ *Google Maps${rotulo}:* ${l.url}`);
    });
  }

  return linhas.join("\n");
}

/** Mensagem consolidada com todas as rotas + total combinado. */
export function montarMensagemWhatsAppTodasRotas(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
): string {
  const lista = rotas || [];
  if (lista.length === 0) return "Nenhuma rota gerada para exportar.";

  const blocos = lista.map((r, i) => montarMensagemWhatsAppRota(r, origem, i));
  const totalParadas = lista.reduce((a, r) => a + (r.pedidos?.length || 0), 0);
  const totalKm = lista.reduce((a, r) => a + kmDaRota(r), 0);
  const totalTempo = lista.reduce((a, r) => a + tempoDaRota(r), 0);
  const totalPedagio = lista.reduce((a, r) => a + Number(r.pedagioEstimado || 0), 0);

  return [
    ...blocos,
    "━━━━━━━━━━━━━━━━━━━━",
    `*TOTAL COMBINADO:* ${totalParadas} paradas • ${totalKm.toFixed(
      1,
    )} km • ${formatarTempoMin(totalTempo)} • Pedágio ${fmtBrl(totalPedagio)}`,
  ].join("\n\n");
}

function csvCell(valor: unknown): string {
  const s = valor === null || valor === undefined ? "" : String(valor);
  return `"${s.replace(/"/g, '""')}"`;
}

/** CSV UTF-8 com BOM e separador ";" (compatível com Excel PT-BR). */
export function gerarCsvRoteirizador(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
): string {
  const cabecalho = [
    "Rota",
    "Corredor",
    "Modal",
    "Placa",
    "Motorista",
    "Origem",
    "Sequencia",
    "Destinatario",
    "Logradouro",
    "Numero",
    "Complemento",
    "Bairro",
    "Cidade",
    "UF",
    "CEP",
    "PesoKg",
    "Volumes",
    "JanelaInicio",
    "JanelaFim",
    "Observacao",
    "LinkGoogleMaps",
    "LinkWaze",
  ];
  const linhas = [cabecalho.map(csvCell).join(";")];
  const origemTexto = textoEnderecoOrigem(origem);

  (rotas || []).forEach((rota, rIdx) => {
    (rota.pedidos || []).forEach((p, pIdx) => {
      linhas.push(
        [
          rota.nome || `Rota ${rIdx + 1}`,
          rota.corredor || "",
          rota.modalSugerido || rota.veiculo?.tipoVeiculo || "",
          rota.veiculo?.placa || "",
          rota.veiculo?.motorista || "",
          origemTexto,
          pIdx + 1,
          p.destinatario || p.cliente || "",
          p.endereco || p.enderecoCompleto || "",
          p.numero || "",
          p.complemento || "",
          p.bairro || "",
          p.cidade || "",
          p.estado || "",
          formatarCepRoteirizador(p.cep || "") || p.cep || "",
          Number(p.pesoKg) || 0,
          Number(p.quantidadeVolumes) || 0,
          p.janelaInicio || "",
          p.janelaFim || "",
          p.observacoes || "",
          gerarLinkGoogleMapsParada(p),
          gerarLinkWazeParada(p),
        ]
          .map(csvCell)
          .join(";"),
      );
    });
  });

  return `\uFEFF${linhas.join("\r\n")}`;
}

function baixarTextoArquivo(conteudo: string, nomeArquivo: string, mime: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([conteudo], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nomeArquivo;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function baixarCsvRoteirizador(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
  nomeArquivo?: string,
): void {
  const csv = gerarCsvRoteirizador(rotas, origem);
  baixarTextoArquivo(
    csv,
    nomeArquivo || `roteirizador-conexao-${new Date().toISOString().slice(0, 10)}.csv`,
    "text/csv;charset=utf-8;",
  );
}

/** Workbook Excel com as abas "Resumo das Rotas" e "Paradas Detalhadas". */
export function criarWorkbookRoteirizador(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const origemTexto = textoEnderecoOrigem(origem);

  const resumo = (rotas || []).map((rota, idx) => {
    const links = gerarLinksGoogleMapsRota(origem, rota.pedidos || []);
    return {
      Rota: rota.nome || `Rota ${idx + 1}`,
      Corredor: rota.corredor || "",
      Modal: rota.modalSugerido || rota.veiculo?.tipoVeiculo || "",
      Placa: rota.veiculo?.placa || "",
      Motorista: rota.veiculo?.motorista || "",
      Origem: origemTexto,
      Paradas: rota.pedidos?.length || 0,
      "Peso (kg)": rota.pedidos?.reduce((a, p) => a + (Number(p.pesoKg) || 0), 0) || 0,
      Volumes: rota.pedidos?.reduce((a, p) => a + (Number(p.quantidadeVolumes) || 0), 0) || 0,
      "KM": kmDaRota(rota),
      "Tempo (min)": tempoDaRota(rota),
      "Pedagio (R$)": Number(rota.pedagioEstimado || 0),
      "Distancia estimada": rota.kmEstimado ? "Sim" : "Nao",
      "Link Google Maps": links.map((l) => l.url).join(" | "),
    };
  });

  const wsResumo = resumo.length
    ? XLSX.utils.json_to_sheet(resumo)
    : XLSX.utils.aoa_to_sheet([
        [
          "Rota",
          "Corredor",
          "Modal",
          "Placa",
          "Motorista",
          "Origem",
          "Paradas",
          "Peso (kg)",
          "Volumes",
          "KM",
          "Tempo (min)",
          "Pedagio (R$)",
          "Distancia estimada",
          "Link Google Maps",
        ],
      ]);
  wsResumo["!cols"] = [
    { wch: 16 }, { wch: 28 }, { wch: 16 }, { wch: 10 }, { wch: 22 },
    { wch: 40 }, { wch: 9 }, { wch: 10 }, { wch: 9 }, { wch: 9 },
    { wch: 11 }, { wch: 12 }, { wch: 17 }, { wch: 60 },
  ];
  XLSX.utils.book_append_sheet(wb, wsResumo, "Resumo das Rotas");

  const paradas: Array<Record<string, string | number>> = [];
  (rotas || []).forEach((rota, rIdx) => {
    (rota.pedidos || []).forEach((p, pIdx) => {
      paradas.push({
        Rota: rota.nome || `Rota ${rIdx + 1}`,
        Corredor: rota.corredor || "",
        Sequencia: pIdx + 1,
        Destinatario: p.destinatario || p.cliente || "",
        Logradouro: p.endereco || p.enderecoCompleto || "",
        Numero: p.numero || "",
        Complemento: p.complemento || "",
        Bairro: p.bairro || "",
        Cidade: p.cidade || "",
        UF: p.estado || "",
        CEP: formatarCepRoteirizador(p.cep || "") || p.cep || "",
        "Peso (kg)": Number(p.pesoKg) || 0,
        Volumes: Number(p.quantidadeVolumes) || 0,
        "Janela Inicio": p.janelaInicio || "",
        "Janela Fim": p.janelaFim || "",
        Observacao: p.observacoes || "",
        "Link Google Maps": gerarLinkGoogleMapsParada(p),
        "Link Waze": gerarLinkWazeParada(p),
      });
    });
  });
  const wsParadas = paradas.length
    ? XLSX.utils.json_to_sheet(paradas)
    : XLSX.utils.aoa_to_sheet([
        [
          "Rota",
          "Corredor",
          "Sequencia",
          "Destinatario",
          "Logradouro",
          "Numero",
          "Complemento",
          "Bairro",
          "Cidade",
          "UF",
          "CEP",
          "Peso (kg)",
          "Volumes",
          "Janela Inicio",
          "Janela Fim",
          "Observacao",
          "Link Google Maps",
          "Link Waze",
        ],
      ]);
  wsParadas["!cols"] = [
    { wch: 16 }, { wch: 26 }, { wch: 9 }, { wch: 26 }, { wch: 36 },
    { wch: 8 }, { wch: 18 }, { wch: 20 }, { wch: 18 }, { wch: 6 },
    { wch: 11 }, { wch: 10 }, { wch: 9 }, { wch: 11 }, { wch: 11 },
    { wch: 28 }, { wch: 54 }, { wch: 54 },
  ];
  XLSX.utils.book_append_sheet(wb, wsParadas, "Paradas Detalhadas");

  return wb;
}

export function baixarXlsxRoteirizador(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
  nomeArquivo?: string,
): void {
  const wb = criarWorkbookRoteirizador(rotas, origem);
  const arquivo =
    nomeArquivo || `roteirizador-conexao-${new Date().toISOString().slice(0, 10)}.xlsx`;
  if (typeof document !== "undefined") {
    const dados = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    const blob = new Blob([dados], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = arquivo;
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return;
  }
  XLSX.writeFile(wb, arquivo);
}

// ---------------------------------------------------------------------------
// PDF profissional Conexão Express (roxo + laranja) — Resumo + Romaneios
// ---------------------------------------------------------------------------
export interface ResultadoPdfRoteirizador {
  doc: jsPDF;
  filename: string;
  paginas: number;
}

export interface OpcoesPdfRoteirizador {
  tipo?: "resumo" | "romaneios" | "completo";
  incluirLogo?: boolean;
  filename?: string;
}

const PDF_ROXO = ROTAS_EXPORT_PALETA_PDF.roxo;
const PDF_LARANJA = ROTAS_EXPORT_PALETA_PDF.laranja;
const PDF_MARGIN = 12;
const PDF_PAGE_W = 210;
const PDF_PAGE_H = 297;

function desenharCabecalhoPdf(
  doc: jsPDF,
  titulo: string,
  subtitulo: string,
  logo: { dataUrl: string; formato: "PNG" | "JPEG"; largura: number; altura: number } | null,
): void {
  doc.setFillColor(PDF_ROXO[0], PDF_ROXO[1], PDF_ROXO[2]);
  doc.rect(0, 0, PDF_PAGE_W, 24, "F");
  doc.setFillColor(PDF_LARANJA[0], PDF_LARANJA[1], PDF_LARANJA[2]);
  doc.rect(0, 24, PDF_PAGE_W, 1.4, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(titulo, PDF_MARGIN, 11);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(subtitulo, PDF_MARGIN, 17.5);

  if (logo) {
    const largura = 30;
    const altura = Math.min(13, (logo.altura / Math.max(1, logo.largura)) * largura);
    try {
      doc.addImage(
        logo.dataUrl,
        logo.formato,
        PDF_PAGE_W - PDF_MARGIN - largura,
        5,
        largura,
        altura,
        undefined,
        "FAST",
      );
    } catch {
      // Logo opcional — segue sem imagem.
    }
  } else {
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    doc.text("CONEXÃO EXPRESS", PDF_PAGE_W - PDF_MARGIN, 12, { align: "right" });
  }
}

function desenharRodapePdf(doc: jsPDF): void {
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(PDF_ROXO[0], PDF_ROXO[1], PDF_ROXO[2]);
    doc.setLineWidth(0.4);
    doc.line(PDF_MARGIN, PDF_PAGE_H - 12, PDF_PAGE_W - PDF_MARGIN, PDF_PAGE_H - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Roteirizador Conexão • Conexão Express", PDF_MARGIN, PDF_PAGE_H - 7);
    doc.text(
      `Página ${i} de ${total}`,
      PDF_PAGE_W - PDF_MARGIN,
      PDF_PAGE_H - 7,
      { align: "right" },
    );
  }
}

interface LogoPdf {
  dataUrl: string;
  formato: "PNG" | "JPEG";
  largura: number;
  altura: number;
}

/**
 * Gera o PDF do Roteirizador Conexão. Nunca escreve a sigla de registro
 * de transportador rodoviário e usa paginação em português ("Página X de Y").
 */
export async function gerarPdfRoteirizador(
  rotasEntrada: RotaExportavel[],
  origem: OrigemExportavel | null | undefined,
  opcoes: OpcoesPdfRoteirizador = {},
): Promise<ResultadoPdfRoteirizador> {
  const rotas = rotasEntrada || [];
  const tipo = opcoes.tipo || "completo";
  let logo: LogoPdf | null = null;
  if (opcoes.incluirLogo !== false) {
    try {
      logo = await carregarLogoFaturaOtimizada({ logoPath: empresaConfig.logoPath });
    } catch {
      logo = null;
    }
  }

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
    compress: false,
  });
  const paginasComCabecalho = new Set<number>();
  const cabecalho = (titulo: string, subtitulo: string) => {
    const pagina = doc.getCurrentPageInfo().pageNumber;
    desenharCabecalhoPdf(doc, titulo, subtitulo, logo);
    paginasComCabecalho.add(pagina);
  };

  const aplicarTabela = (
    opcoesTabela: Parameters<typeof autoTable>[1],
    tituloCabecalho: string,
    subtituloCabecalho: string,
  ) => {
    autoTable(doc, {
      theme: "grid",
      headStyles: {
        fillColor: PDF_ROXO,
        textColor: [255, 255, 255],
        fontSize: 7.5,
        fontStyle: "bold",
      },
      bodyStyles: { fontSize: 7, textColor: [30, 41, 59], valign: "top" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      styles: { lineColor: [226, 232, 240], lineWidth: 0.2, cellPadding: 1.6 },
      margin: {
        top: 31,
        bottom: 18,
        left: PDF_MARGIN,
        right: PDF_MARGIN,
      },
      ...opcoesTabela,
      willDrawPage: (data: { pageNumber: number }) => {
        if (!paginasComCabecalho.has(data.pageNumber)) {
          desenharCabecalhoPdf(doc, tituloCabecalho, subtituloCabecalho, logo);
          paginasComCabecalho.add(data.pageNumber);
        }
      },
    });
  };

  const desenharResumo = () => {
    cabecalho("Resumo Executivo de Rotas", "Conexão Express • Roteirizador Conexão");
    const origemTexto = textoEnderecoOrigem(origem);
    const totalParadas = rotas.reduce((a, r) => a + (r.pedidos?.length || 0), 0);
    const totalKm = rotas.reduce((a, r) => a + kmDaRota(r), 0);
    const totalTempo = rotas.reduce((a, r) => a + tempoDaRota(r), 0);
    const totalPedagio = rotas.reduce((a, r) => a + Number(r.pedagioEstimado || 0), 0);

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(PDF_MARGIN, 30, 186, 18, 1.5, 1.5, "FD");
    doc.setTextColor(30, 41, 59);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text("ORIGEM / RETIRADA", PDF_MARGIN + 3, 35);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text(origemTexto, PDF_MARGIN + 3, 40, { maxWidth: 135 });
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.text(
      `Sugestão: ${rotas.length} veículo${rotas.length === 1 ? "" : "s"}`,
      PDF_PAGE_W - PDF_MARGIN - 3,
      36,
      { align: "right" },
    );
    doc.setFont("helvetica", "normal");
    doc.text(
      `Emitido em ${new Date().toLocaleString("pt-BR")}`,
      PDF_PAGE_W - PDF_MARGIN - 3,
      41,
      { align: "right" },
    );

    const body = rotas.map((r, idx) => [
      r.nome || `Rota ${idx + 1}`,
      r.corredor || "—",
      rotuloVeiculo(r),
      String(r.pedidos?.length || 0),
      `${(r.pedidos || []).reduce((a, p) => a + (Number(p.pesoKg) || 0), 0).toFixed(1)} kg`,
      `${kmDaRota(r).toFixed(1)} km${r.kmEstimado ? " (est.)" : ""}`,
      formatarTempoMin(tempoDaRota(r)),
      fmtBrl(Number(r.pedagioEstimado || 0)),
    ]);
    body.push([
      "TOTAL",
      "",
      `${rotas.length} rota${rotas.length === 1 ? "" : "s"}`,
      String(totalParadas),
      `${rotas.reduce(
        (a, r) => a + (r.pedidos || []).reduce((b, p) => b + (Number(p.pesoKg) || 0), 0),
        0,
      ).toFixed(1)} kg`,
      `${totalKm.toFixed(1)} km`,
      formatarTempoMin(totalTempo),
      fmtBrl(totalPedagio),
    ]);

    aplicarTabela(
      {
        startY: 52,
        head: [[
          "Rota",
          "Corredor",
          "Veículo / Modal",
          "Paradas",
          "Peso",
          "KM",
          "Tempo",
          "Pedágio",
        ]],
        body: body.length > 1 ? body : [["Nenhuma rota gerada", "—", "—", "0", "0 kg", "0 km", "—", "R$ 0,00"]],
        columnStyles: {
          0: { cellWidth: 20 },
          1: { cellWidth: 38 },
          2: { cellWidth: 32 },
          3: { cellWidth: 14, halign: "center" },
          4: { cellWidth: 18, halign: "right" },
          5: { cellWidth: 24, halign: "right" },
          6: { cellWidth: 18, halign: "right" },
          7: { cellWidth: 22, halign: "right" },
        },
        didParseCell: (data) => {
          if (data.row.index === body.length - 1 && rotas.length > 0) {
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.fillColor = [243, 232, 255];
          }
        },
      },
      "Resumo Executivo de Rotas",
      "Conexão Express • Roteirizador Conexão",
    );

    const finalY =
      (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || 60;
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      "Distâncias marcadas com (est.) usam Haversine calibrado quando a malha rodoviária não estava disponível. O pedágio é estimado/editável pelo operador.",
      PDF_MARGIN,
      Math.min(PDF_PAGE_H - 20, finalY + 5),
      { maxWidth: 186 },
    );
  };

  const desenharRomaneios = () => {
    if (rotas.length === 0) {
      cabecalho("Romaneios por Motorista", "Conexão Express • Roteirizador Conexão");
      doc.setTextColor(30, 41, 59);
      doc.setFontSize(10);
      doc.text("Nenhuma rota gerada para exportar.", PDF_MARGIN, 38);
      return;
    }

    rotas.forEach((rota, rIdx) => {
      if (rIdx > 0 || tipo === "completo" || tipo === "resumo") {
        doc.addPage();
      }
      const titulo = `Romaneio — ${rota.nome || `Rota ${rIdx + 1}`}`;
      const subtitulo = `Conexão Express • ${rota.corredor || "Roteiro de entregas"}`;
      cabecalho(titulo, subtitulo);

      const origemTexto = textoEnderecoOrigem(origem);
      const links = gerarLinksGoogleMapsRota(origem, rota.pedidos || []);
      let y = 31;
      doc.setTextColor(30, 41, 59);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(8.5);
      doc.text(`Veículo / Modal: ${rotuloVeiculo(rota)}`, PDF_MARGIN, y);
      y += 4.5;
      doc.setFont("helvetica", "normal");
      doc.text(
        `Motorista: ${rota.veiculo?.motorista || "____________________"}    Paradas: ${
          rota.pedidos?.length || 0
        }    KM: ${kmDaRota(rota).toFixed(1)}${rota.kmEstimado ? " (est.)" : ""}    Tempo: ${formatarTempoMin(
          tempoDaRota(rota),
        )}    Pedágio: ${fmtBrl(Number(rota.pedagioEstimado || 0))}`,
        PDF_MARGIN,
        y,
        { maxWidth: 186 },
      );
      y += 4.5;
      doc.text(`Origem / Retirada: ${origemTexto}`, PDF_MARGIN, y, { maxWidth: 186 });
      y += 4.5;
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      links.forEach((l) => {
        const rotulo = l.totalPartes > 1 ? ` (Parte ${l.parte}/${l.totalPartes})` : "";
        doc.text(`Google Maps${rotulo}: ${l.url}`, PDF_MARGIN, y, { maxWidth: 186 });
        y += 4;
      });

      const body = (rota.pedidos || []).map((p, idx) => [
        idx + 1,
        p.destinatario || p.cliente || "—",
        [
          [p.endereco || p.enderecoCompleto, p.numero].filter(Boolean).join(", "),
          p.complemento,
          p.observacoes ? `Obs: ${p.observacoes}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        [
          p.bairro,
          [p.cidade, p.estado].filter(Boolean).join("/"),
          formatarCepRoteirizador(p.cep || "") || p.cep || "",
        ]
          .filter(Boolean)
          .join("\n"),
        p.janelaInicio || p.janelaFim
          ? `${p.janelaInicio || "--:--"}–${p.janelaFim || "--:--"}`
          : "—",
        `${Number(p.quantidadeVolumes) || 0} vol\n${Number(p.pesoKg) || 0} kg`,
        "",
        "",
        "",
      ]);

      aplicarTabela(
        {
          startY: y + 2,
          head: [[
            "#",
            "Destinatário",
            "Endereço / Complemento",
            "Bairro / Cidade / CEP",
            "Janela",
            "Vol / Peso",
            "Horário",
            "Recebedor / Canhoto",
            "Assinatura",
          ]],
          body:
            body.length > 0
              ? body
              : [["", "Nenhuma parada nesta rota", "", "", "", "", "", "", ""]],
          columnStyles: {
            0: { cellWidth: 7, halign: "center" },
            1: { cellWidth: 24 },
            2: { cellWidth: 46 },
            3: { cellWidth: 32 },
            4: { cellWidth: 13, halign: "center" },
            5: { cellWidth: 12, halign: "center" },
            6: { cellWidth: 12 },
            7: { cellWidth: 21 },
            8: { cellWidth: 19 },
          },
          bodyStyles: {
            minCellHeight: 13,
          },
        },
        titulo,
        subtitulo,
      );

      let finalY =
        (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY || y + 10;
      const paradas = rota.pedidos || [];
      if (paradas.length > 0) {
        if (finalY > PDF_PAGE_H - 45) {
          doc.addPage();
          cabecalho(`${titulo} — Links de navegação`, subtitulo);
          finalY = 30;
        } else {
          finalY += 5;
        }
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        doc.setTextColor(PDF_ROXO[0], PDF_ROXO[1], PDF_ROXO[2]);
        doc.text("Links de navegação por parada (Google Maps / Waze)", PDF_MARGIN, finalY);
        finalY += 4;
        doc.setFont("helvetica", "normal");
        doc.setFontSize(7);
        doc.setTextColor(71, 85, 105);
        paradas.forEach((p, idx) => {
          if (finalY > PDF_PAGE_H - 24) {
            doc.addPage();
            cabecalho(`${titulo} — Links de navegação`, subtitulo);
            finalY = 30;
          }
          const nome = p.destinatario || p.cliente || `Parada ${idx + 1}`;
          doc.text(
            `${idx + 1}. ${nome} — Maps: ${gerarLinkGoogleMapsParada(p)} | Waze: ${gerarLinkWazeParada(p)}`,
            PDF_MARGIN,
            finalY,
            { maxWidth: 186 },
          );
          finalY += 3.8;
        });
      }
    });
  };

  if (tipo === "resumo" || tipo === "completo") {
    desenharResumo();
  }
  if (tipo === "romaneios" || tipo === "completo") {
    desenharRomaneios();
  }

  desenharRodapePdf(doc);

  const filename =
    opcoes.filename ||
    `roteirizador-conexao-${tipo}-${new Date().toISOString().slice(0, 10)}.pdf`;

  return { doc, filename, paginas: doc.getNumberOfPages() };
}

export async function baixarPdfRoteirizador(
  rotas: RotaExportavel[],
  origem?: OrigemExportavel | null,
  opcoes?: OpcoesPdfRoteirizador,
): Promise<ResultadoPdfRoteirizador> {
  const resultado = await gerarPdfRoteirizador(rotas, origem, opcoes);
  resultado.doc.save(resultado.filename);
  return resultado;
}
