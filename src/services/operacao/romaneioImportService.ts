// ============================================================================
// romaneioImportService.ts
//
// Camada de importação universal de romaneios / autorizações de carregamento:
//   - FOTO/PRINT (JPG/PNG/WEBP) e PDF  -> Edge Function extrair-romaneio-ia (IA)
//   - PLANILHA (XLSX/XLS/CSV)           -> parse local + IA para mapear colunas
//
// Também expõe:
//   - exportação Excel (.xlsx) da grade editável;
//   - mapeamento da grade para PedidoRoteirizacao (Roteirizador/Programação);
//   - modelo de planilha para importação manual.
// ============================================================================
import * as XLSX from "xlsx";
import JSZip from "jszip";
import { supabase } from "@/lib/supabase";
import type { PedidoRoteirizacao } from "@/types/roteirizacao";

export interface RomaneioArquivo {
  nome: string;
  mime: string;
  base64: string;
}

export interface RomaneioCabecalho {
  numero_romaneio: string;
  data: string;
  veiculo_placa: string;
  km_total: number;
  valor_frete_cliente: number;
}

export interface RomaneioParada {
  id: string;
  sequencia: number;
  numero_nota: string;
  numero_pedido: string;
  destinatario: string;
  endereco: string;
  numero: string;
  complemento: string;
  bairro: string;
  cep: string;
  cidade: string;
  uf: string;
  volumes: number;
  peso_kg: number;
  valor_nf: number;
  distancia_km: number;
  frete_item: number;
  observacao: string;
  latitude?: number | null;
  longitude?: number | null;
  /** PIN de entrega (4 dígitos) — exigido quando regras_app.exigir_pin_entrega. */
  pin_entrega?: string;
  confianca_leitura?: "alta" | "media" | "baixa";
  campos_pendentes?: string[];
}

export interface RomaneioExtraido {
  cabecalho: RomaneioCabecalho;
  paradas: RomaneioParada[];
  provider: string;
  arquivos_processados: number;
  planilhas_processadas: number;
  gerado_em: string;
}

export interface ResultadoRomaneio {
  ok: boolean;
  dados?: RomaneioExtraido;
  erro?: string;
}

const MAX_ARQUIVOS = 10;
const MAX_BYTES = 20 * 1024 * 1024;
const MIMES_IMAGEM = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
const EXT_IMAGEM = [".jpg", ".jpeg", ".png", ".webp"];
const EXT_PDF = [".pdf"];
const EXT_PLANILHA = [".xlsx", ".xls", ".csv"];
const EXT_WORD = [".docx"];
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const COLUNAS_ROMANEIO: Array<{ chave: keyof RomaneioParada | "sequencia"; label: string }> = [
  { chave: "sequencia", label: "#" },
  { chave: "numero_nota", label: "NF" },
  { chave: "numero_pedido", label: "Pedido" },
  { chave: "destinatario", label: "Destinatário" },
  { chave: "endereco", label: "Endereço" },
  { chave: "numero", label: "Nº" },
  { chave: "bairro", label: "Bairro" },
  { chave: "cidade", label: "Cidade" },
  { chave: "uf", label: "UF" },
  { chave: "cep", label: "CEP" },
  { chave: "volumes", label: "Volumes" },
  { chave: "peso_kg", label: "Peso (kg)" },
  { chave: "valor_nf", label: "Valor NF" },
  { chave: "distancia_km", label: "KM" },
  { chave: "frete_item", label: "Frete" },
  { chave: "observacao", label: "Obs." },
];

export function cabecalhoVazio(): RomaneioCabecalho {
  return {
    numero_romaneio: "",
    data: "",
    veiculo_placa: "",
    km_total: 0,
    valor_frete_cliente: 0,
  };
}

export function paradaVazia(sequencia = 1): RomaneioParada {
  return {
    id: `rom-parada-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sequencia,
    numero_nota: "",
    numero_pedido: "",
    destinatario: "",
    endereco: "",
    numero: "",
    complemento: "",
    bairro: "",
    cep: "",
    cidade: "",
    uf: "",
    volumes: 0,
    peso_kg: 0,
    valor_nf: 0,
    distancia_km: 0,
    frete_item: 0,
    observacao: "",
    confianca_leitura: "alta",
    campos_pendentes: [],
  };
}

export function mimeDoArquivo(file: File): string {
  if (file.type) return file.type;
  const nome = file.name.toLowerCase();
  if (nome.endsWith(".pdf")) return "application/pdf";
  if (nome.endsWith(".csv")) return "text/csv";
  if (nome.endsWith(".xls")) return "application/vnd.ms-excel";
  if (nome.endsWith(".xlsx")) {
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  }
  if (nome.endsWith(".docx")) return MIME_DOCX;
  if (nome.endsWith(".png")) return "image/png";
  if (nome.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

export function aceitaArquivo(file: File): boolean {
  const nome = file.name.toLowerCase();
  const mime = mimeDoArquivo(file).toLowerCase();
  return (
    MIMES_IMAGEM.includes(mime) ||
    mime === "application/pdf" ||
    mime.includes("spreadsheet") ||
    mime.includes("ms-excel") ||
    mime === "text/csv" ||
    mime.includes("wordprocessingml") ||
    EXT_IMAGEM.some((e) => nome.endsWith(e)) ||
    EXT_PDF.some((e) => nome.endsWith(e)) ||
    EXT_PLANILHA.some((e) => nome.endsWith(e)) ||
    EXT_WORD.some((e) => nome.endsWith(e))
  );
}

function ehPlanilha(file: File): boolean {
  const nome = file.name.toLowerCase();
  const mime = mimeDoArquivo(file).toLowerCase();
  return (
    mime.includes("spreadsheet") ||
    mime.includes("ms-excel") ||
    mime === "text/csv" ||
    EXT_PLANILHA.some((e) => nome.endsWith(e))
  );
}

function ehWord(file: File): boolean {
  const nome = file.name.toLowerCase();
  const mime = mimeDoArquivo(file).toLowerCase();
  return mime.includes("wordprocessingml") || EXT_WORD.some((e) => nome.endsWith(e));
}

function arrayBufferParaBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function arquivoParaPayload(file: File): Promise<RomaneioArquivo> {
  const buffer = await file.arrayBuffer();
  return {
    nome: file.name,
    mime: mimeDoArquivo(file),
    base64: arrayBufferParaBase64(buffer),
  };
}

/** Extrai o conteúdo de uma planilha localmente para texto CSV (envia à IA). */
export async function planilhaParaTexto(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const partes: string[] = [];
  for (const nomeAba of wb.SheetNames) {
    const ws = wb.Sheets[nomeAba];
    if (!ws) continue;
    const csv = XLSX.utils.sheet_to_csv(ws, { FS: ";", RS: "\n", blankrows: false });
    partes.push(`### ABA: ${nomeAba}\n${csv}`);
  }
  return partes.join("\n\n");
}

/**
 * Extrai o texto de um arquivo Word (.docx) localmente, sem depender de
 * conversão no servidor: lê word/document.xml via JSZip e limpa o XML.
 */
export async function docxParaTexto(file: File): Promise<string> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const documento = zip.file("word/document.xml");
  if (!documento) return "";
  const xml = await documento.async("string");
  const texto = xml
    .replace(/<w:tab[^>]*\/>/g, "\t")
    .replace(/<\/w:p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
  return texto;
}

function numero(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const bruto = String(v ?? "").replace(/[^\d,.-]/g, "");
  if (!bruto) return 0;
  const normalizado = bruto.includes(",")
    ? bruto.replace(/\./g, "").replace(",", ".")
    : bruto;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : 0;
}

function texto(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function normalizarParada(raw: Partial<RomaneioParada>, idx: number): RomaneioParada {
  const base = paradaVazia(idx + 1);
  const seq = Number(raw.sequencia);
  return {
    ...base,
    ...raw,
    id: base.id,
    sequencia: Number.isFinite(seq) && seq > 0 ? Math.floor(seq) : idx + 1,
    numero_nota: texto(raw.numero_nota),
    numero_pedido: texto(raw.numero_pedido),
    destinatario: texto(raw.destinatario),
    endereco: texto(raw.endereco),
    numero: texto(raw.numero),
    complemento: texto(raw.complemento),
    bairro: texto(raw.bairro),
    cep: texto(raw.cep),
    cidade: texto(raw.cidade),
    uf: texto(raw.uf).toUpperCase().slice(0, 2),
    volumes: Math.max(0, Math.round(numero(raw.volumes))),
    peso_kg: numero(raw.peso_kg),
    valor_nf: numero(raw.valor_nf),
    distancia_km: numero(raw.distancia_km),
    frete_item: numero(raw.frete_item),
    observacao: texto(raw.observacao),
  };
}

function normalizarCabecalho(raw: Partial<RomaneioCabecalho> | null | undefined): RomaneioCabecalho {
  const c = raw || {};
  return {
    numero_romaneio: texto(c.numero_romaneio),
    data: texto(c.data),
    veiculo_placa: texto(c.veiculo_placa),
    km_total: numero(c.km_total),
    valor_frete_cliente: numero(c.valor_frete_cliente),
  };
}

/**
 * Envia os arquivos para a Edge Function `extrair-romaneio-ia`.
 * Planilhas também são convertidas localmente em texto (fallback robusto).
 */
export async function extrairRomaneioIA(files: File[]): Promise<ResultadoRomaneio> {
  if (!files.length) return { ok: false, erro: "Selecione ao menos um arquivo." };
  if (files.length > MAX_ARQUIVOS) {
    return { ok: false, erro: `Máximo de ${MAX_ARQUIVOS} arquivos por importação.` };
  }

  const invalidos = files.filter((f) => !aceitaArquivo(f));
  if (invalidos.length) {
    return {
      ok: false,
      erro: `Formato não suportado: ${invalidos.map((f) => f.name).join(", ")}. Use JPG/PNG/WEBP, PDF, XLSX, XLS, CSV ou DOCX.`,
    };
  }
  const grandes = files.filter((f) => f.size > MAX_BYTES);
  if (grandes.length) {
    return {
      ok: false,
      erro: `Arquivo acima de 20 MB: ${grandes.map((f) => f.name).join(", ")}.`,
    };
  }

  try {
    const arquivos: RomaneioArquivo[] = [];
    const textosPlanilha: string[] = [];
    for (const file of files) {
      if (ehPlanilha(file)) {
        try {
          textosPlanilha.push(await planilhaParaTexto(file));
        } catch (e) {
          console.warn("[romaneioImport] Falha ao ler planilha local:", e);
        }
      } else if (ehWord(file)) {
        try {
          textosPlanilha.push(await docxParaTexto(file));
        } catch (e) {
          console.warn("[romaneioImport] Falha ao ler DOCX local:", e);
        }
        continue;
      }
      arquivos.push(await arquivoParaPayload(file));
    }

    const { data, error } = await supabase.functions.invoke("extrair-romaneio-ia", {
      body: {
        arquivos,
        planilha_texto: textosPlanilha.join("\n\n"),
      },
    });

    if (error) {
      return { ok: false, erro: error.message || "Falha ao chamar a IA de leitura." };
    }
    const resposta = data as {
      ok?: boolean;
      error?: string;
      cabecalho?: Partial<RomaneioCabecalho>;
      paradas?: Partial<RomaneioParada>[];
      provider?: string;
      arquivos_processados?: number;
      planilhas_processadas?: number;
      gerado_em?: string;
    };
    if (!resposta?.ok) {
      return { ok: false, erro: resposta?.error || "A IA não retornou um resultado válido." };
    }

    const paradas = (resposta.paradas || [])
      .map((p, idx) => normalizarParada(p, idx))
      .sort((a, b) => a.sequencia - b.sequencia);

    return {
      ok: true,
      dados: {
        cabecalho: normalizarCabecalho(resposta.cabecalho),
        paradas,
        provider: resposta.provider || "gemini",
        arquivos_processados: resposta.arquivos_processados ?? files.length,
        planilhas_processadas: resposta.planilhas_processadas ?? textosPlanilha.length,
        gerado_em: resposta.gerado_em || new Date().toISOString(),
      },
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro desconhecido.";
    return { ok: false, erro: msg };
  }
}

export function formatarEnderecoCompleto(p: RomaneioParada): string {
  const linha1 = [p.endereco, p.numero].filter(Boolean).join(", ");
  const linha2 = [p.bairro, p.cidade && `${p.cidade}${p.uf ? ` - ${p.uf}` : ""}`]
    .filter(Boolean)
    .join(", ");
  return [linha1, linha2, p.cep].filter(Boolean).join(" - ");
}

/** Converte a grade do romaneio em pedidos prontos para o Roteirizador. */
export function mapearParadasParaPedidos(
  paradas: RomaneioParada[],
  cabecalho?: RomaneioCabecalho,
): PedidoRoteirizacao[] {
  return paradas
    .filter((p) => p.destinatario || p.endereco || p.cidade || p.cep)
    .map((p, idx) => ({
      id: `rom-${Date.now()}-${idx}`,
      numeroPedido: p.numero_pedido || p.numero_nota || String(idx + 1),
      cliente: p.destinatario || "Destinatário",
      destinatario: p.destinatario || "Destinatário",
      telefone: "",
      cep: p.cep,
      enderecoCompleto: formatarEnderecoCompleto(p),
      endereco: p.endereco,
      numero: p.numero,
      complemento: p.complemento,
      bairro: p.bairro,
      cidade: p.cidade,
      estado: p.uf,
      pesoKg: p.peso_kg || 1,
      quantidadeVolumes: p.volumes || 1,
      comprimentoCm: 0,
      larguraCm: 0,
      alturaCm: 0,
      cubagemM3: 0,
      tipoCarga: "seco",
      secoOuRefrigerado: "seco",
      prioridade: "media",
      observacoes: p.observacao || (cabecalho?.numero_romaneio ? `Romaneio ${cabecalho.numero_romaneio}` : ""),
      status: "pendente",
      dadosFaltantes: [],
      pesoEstimado: !p.peso_kg,
    }));
}

function nomeArquivoSeguro(nome: string): string {
  return nome.replace(/[^\w.-]+/g, "-").replace(/-+/g, "-");
}

/** Exporta a grade editável para Excel (.xlsx). */
export function exportarRomaneioExcel(
  paradas: RomaneioParada[],
  cabecalho?: RomaneioCabecalho,
  nomeArquivo?: string,
): void {
  const wb = XLSX.utils.book_new();

  const linhas = paradas.map((p, idx) => ({
    "#": p.sequencia || idx + 1,
    NF: p.numero_nota,
    Pedido: p.numero_pedido,
    Destinatario: p.destinatario,
    Endereco: p.endereco,
    Numero: p.numero,
    Complemento: p.complemento,
    Bairro: p.bairro,
    Cidade: p.cidade,
    UF: p.uf,
    CEP: p.cep,
    Volumes: p.volumes,
    "Peso (kg)": p.peso_kg,
    "Valor NF": p.valor_nf,
    "KM": p.distancia_km,
    "Frete": p.frete_item,
    Observacao: p.observacao,
  }));
  const ws = XLSX.utils.json_to_sheet(linhas);
  ws["!cols"] = [
    { wch: 5 }, { wch: 14 }, { wch: 14 }, { wch: 28 }, { wch: 36 }, { wch: 8 },
    { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 6 }, { wch: 12 }, { wch: 9 },
    { wch: 11 }, { wch: 12 }, { wch: 9 }, { wch: 12 }, { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, "Paradas");

  if (cabecalho) {
    const info = [
      ["Romaneio / OC", cabecalho.numero_romaneio],
      ["Data", cabecalho.data],
      ["Veiculo / Placa", cabecalho.veiculo_placa],
      ["KM total", cabecalho.km_total],
      ["Valor do frete do cliente (R$)", cabecalho.valor_frete_cliente],
      ["Total de paradas", paradas.length],
    ];
    const wsInfo = XLSX.utils.aoa_to_sheet([["Campo", "Valor"], ...info]);
    wsInfo["!cols"] = [{ wch: 34 }, { wch: 40 }];
    XLSX.utils.book_append_sheet(wb, wsInfo, "Cabecalho");
  }

  const base = nomeArquivoSeguro(nomeArquivo || `romaneio-${new Date().toISOString().slice(0, 10)}`);
  XLSX.writeFile(wb, `${base}.xlsx`);
}

/** Modelo de planilha aceito pelo importador. */
export function baixarModeloRomaneio(): void {
  const wb = XLSX.utils.book_new();
  const exemplo = [{
    NF: "12345",
    Pedido: "PED-001",
    Destinatario: "Empresa Exemplo",
    Endereco: "Av. Paulista",
    Numero: "1000",
    Complemento: "Sala 5",
    Bairro: "Bela Vista",
    Cidade: "São Paulo",
    UF: "SP",
    CEP: "01310-100",
    Volumes: 2,
    "Peso (kg)": 12.5,
    "Valor NF": 350,
    KM: 8.4,
    Frete: 45,
    Observacao: "Entregar na portaria",
  }];
  const ws = XLSX.utils.json_to_sheet(exemplo);
  XLSX.utils.book_append_sheet(wb, ws, "Modelo");
  XLSX.writeFile(wb, "modelo-romaneio.xlsx");
}

// ============================================================================
// Romaneio modelo 7Oliveiras — 9 entregas / 76 km (teste end-to-end)
// ============================================================================

export interface RomaneioModelo {
  cabecalho: RomaneioCabecalho;
  paradas: RomaneioParada[];
}

function paradaModelo7Oliveiras(
  sequencia: number,
  dados: Pick<
    RomaneioParada,
    | "numero_nota"
    | "destinatario"
    | "endereco"
    | "numero"
    | "bairro"
    | "cidade"
    | "cep"
    | "volumes"
    | "peso_kg"
  > & { complemento?: string },
): RomaneioParada {
  return {
    ...paradaVazia(sequencia),
    ...dados,
    complemento: dados.complemento || "",
    id: `rom-modelo-7oliveiras-${sequencia}`,
  };
}

/**
 * Modelo real de teste (7Oliveiras): romaneio 050.757, 76 km e R$ 312,00
 * de frete do cliente. As 9 paradas são entregas — a Parada 1 (coleta) é a
 * Origem do Cliente, aplicada pelo salvarRoteiroDaAlocacao.
 */
export function romaneioModelo7Oliveiras(): RomaneioModelo {
  return {
    cabecalho: {
      numero_romaneio: "050.757",
      data: "",
      veiculo_placa: "",
      km_total: 76,
      valor_frete_cliente: 312,
    },
    paradas: [
      paradaModelo7Oliveiras(1, {
        numero_nota: "205333",
        destinatario: "SOCIEDADE DE CONCERTOS DE SAO PAULO",
        endereco: "ESTR. DAS LÁGRIMAS",
        numero: "2317",
        bairro: "CIDADE NOVA HELIÓPOLIS",
        cidade: "SÃO PAULO",
        cep: "04232-000",
        volumes: 1,
        peso_kg: 2.0,
      }),
      paradaModelo7Oliveiras(2, {
        numero_nota: "205252",
        destinatario: "PROREVEST REVESTIMENTOS DE POLIURETANO",
        endereco: "R SAO FRANCISCO",
        numero: "288",
        bairro: "SANTO ANTONIO",
        cidade: "SÃO CAETANO DO SUL",
        cep: "09530-050",
        volumes: 1,
        peso_kg: 11.73,
      }),
      paradaModelo7Oliveiras(3, {
        numero_nota: "205339",
        destinatario: "RESIDENCIAL ALDANA JARDIM CONSTRUTORA",
        endereco: "RUA KARA",
        numero: "160",
        bairro: "JARDIM DO MAR",
        cidade: "SÃO BERNARDO DO CAMPO",
        cep: "09750-300",
        volumes: 2,
        peso_kg: 14.9,
      }),
      paradaModelo7Oliveiras(4, {
        numero_nota: "205293",
        destinatario: "AFPM400 DESENVOLVIMENTO IMOBILIARIO",
        endereco: "AV PRESTES MAIA",
        numero: "400",
        bairro: "CENTRO",
        cidade: "SÃO BERNARDO DO CAMPO",
        cep: "09780-001",
        volumes: 3,
        peso_kg: 34.5,
      }),
      paradaModelo7Oliveiras(5, {
        numero_nota: "205317",
        destinatario: "RUF MARTINS & ASSOCIADOS ASSESSORIA",
        endereco: "R ALFERES BONILHA",
        numero: "595",
        complemento: "SALA 01",
        bairro: "CENTRO",
        cidade: "SÃO BERNARDO DO CAMPO",
        cep: "09721-230",
        volumes: 4,
        peso_kg: 57.0,
      }),
      paradaModelo7Oliveiras(6, {
        numero_nota: "205245",
        destinatario: "HR ARUJA EMPREENDIMENTO IMOBILIARIO",
        endereco: "RUA ARUJA",
        numero: "459",
        bairro: "VILA CURUCA",
        cidade: "SANTO ANDRÉ",
        cep: "09291-250",
        volumes: 1,
        peso_kg: 19.48,
      }),
      paradaModelo7Oliveiras(7, {
        numero_nota: "205269",
        destinatario: "PAULISTA OBRAS E PAVIMENTACAO LTDA",
        endereco: "AV. ALBERTO SOARES SAMPAIO",
        numero: "302",
        bairro: "CAPUAVA",
        cidade: "MAUÁ",
        cep: "09380-000",
        volumes: 4,
        peso_kg: 46.85,
      }),
      paradaModelo7Oliveiras(8, {
        numero_nota: "205335",
        destinatario: "PAULISTA OBRAS E PAVIMENTACAO LTDA",
        endereco: "AV. ALBERTO SOARES SAMPAIO",
        numero: "302",
        bairro: "CAPUAVA",
        cidade: "MAUÁ",
        cep: "09380-000",
        volumes: 11,
        peso_kg: 179.45,
      }),
      paradaModelo7Oliveiras(9, {
        numero_nota: "205229",
        destinatario: "VERSATIL ENGENHARIA LTDA.",
        endereco: "AV. HUMBERTO DE CAMPOS",
        numero: "503",
        bairro: "BOCAINA",
        cidade: "RIBEIRÃO PIRES",
        cep: "09425-050",
        volumes: 1,
        peso_kg: 10.36,
      }),
    ],
  };
}
