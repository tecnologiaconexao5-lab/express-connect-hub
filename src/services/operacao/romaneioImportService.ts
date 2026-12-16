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
import {
  calcularDistanciaHaversine,
  geocodificarEndereco,
  temCoordenadaValida,
  TORTUOSIDADE_URBANA,
} from "@/services/roteirizacaoMapbox";

/** Timeout da chamada à Edge Function de leitura por IA (evita spinner preso). */
export const IA_EXTRAIR_TIMEOUT_MS = 15000;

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
const EXT_PLANILHA = [".xlsx", ".xls", ".csv", ".tsv"];
const EXT_TEXTO_ESTRUTURADO = [".txt"];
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
  if (nome.endsWith(".tsv")) return "text/tab-separated-values";
  if (nome.endsWith(".txt")) return "text/plain";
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
    mime === "text/plain" ||
    mime.includes("tab-separated") ||
    mime.includes("wordprocessingml") ||
    EXT_IMAGEM.some((e) => nome.endsWith(e)) ||
    EXT_PDF.some((e) => nome.endsWith(e)) ||
    EXT_PLANILHA.some((e) => nome.endsWith(e)) ||
    EXT_TEXTO_ESTRUTURADO.some((e) => nome.endsWith(e)) ||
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
    mime.includes("tab-separated") ||
    EXT_PLANILHA.some((e) => nome.endsWith(e))
  );
}

function ehTextoEstruturado(file: File): boolean {
  const nome = file.name.toLowerCase();
  const mime = mimeDoArquivo(file).toLowerCase();
  return EXT_TEXTO_ESTRUTURADO.some((e) => nome.endsWith(e)) || mime === "text/plain";
}

/** Indica se o arquivo pode ser lido localmente (planilha/TSV/CSV/TXT) sem IA. */
export function arquivoSuportaLeituraLocal(file: File): boolean {
  return ehPlanilha(file) || ehTextoEstruturado(file);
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

async function lerBufferArquivo(file: File): Promise<ArrayBuffer> {
  if (typeof file.arrayBuffer === "function") return file.arrayBuffer();
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error || new Error("Falha ao ler arquivo."));
    reader.readAsArrayBuffer(file);
  });
}

async function lerTextoArquivo(file: File): Promise<string> {
  if (typeof file.text === "function") return file.text();
  if (typeof file.arrayBuffer === "function") {
    return new TextDecoder("utf-8").decode(await file.arrayBuffer());
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Falha ao ler arquivo."));
    reader.readAsText(file);
  });
}

export async function arquivoParaPayload(file: File): Promise<RomaneioArquivo> {
  const buffer = await lerBufferArquivo(file);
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

type LinhaPlanilha = unknown[];

function detectarDelimitadorTexto(textoArquivo: string): string {
  const amostra = textoArquivo
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(0, 5)
    .join("\n");
  const candidatos = ["\t", ";", ",", "|"];
  let melhor = ",";
  let maior = -1;
  for (const c of candidatos) {
    const qtd = amostra.split(c).length - 1;
    if (qtd > maior) {
      maior = qtd;
      melhor = c;
    }
  }
  return melhor;
}

function dividirLinhaDelimitada(linha: string, delimitador: string): string[] {
  const out: string[] = [];
  let atual = "";
  let dentroAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (dentroAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        dentroAspas = !dentroAspas;
      }
    } else if (ch === delimitador && !dentroAspas) {
      out.push(atual.trim());
      atual = "";
    } else {
      atual += ch;
    }
  }
  out.push(atual.trim());
  return out;
}

function parseTextoDelimitado(textoArquivo: string): LinhaPlanilha[] {
  const bruto = textoArquivo.replace(/^\uFEFF/, "");
  const delimitador = detectarDelimitadorTexto(bruto);
  return bruto
    .split(/\r?\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => dividirLinhaDelimitada(l, delimitador))
    .filter((linha) => linha.some((c) => String(c).trim() !== ""));
}

function normalizarRotuloColuna(valor: unknown): string {
  return texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9#]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function colunaPorCabecalho(rotulo: string): keyof RomaneioParada | null {
  const n = rotulo.replace(/\s+/g, "");
  if (!n) return null;
  if (n === "#" || n === "seq" || n === "sequencia" || n === "item" || n === "ordem") return "sequencia";
  if (n === "n" || n === "no" || n === "nro" || n === "num" || n === "numero") return "numero";
  if (
    /(nota|nf|notafiscal|documento)/.test(n) &&
    !/(pedido|ordem|carregamento|^oc$|oc$|valor|vlr|total|frete)/.test(n)
  ) return "numero_nota";
  if (/(pedido|ordem|^oc$|carregamento)/.test(n)) return "numero_pedido";
  if (/(destinatario|cliente|razao|recebedor|nome)/.test(n)) return "destinatario";
  if (/(endereco|logradouro|rua|avenida|^av$)/.test(n)) return "endereco";
  if (/(complemento|comp|apto|sala)/.test(n)) return "complemento";
  if (/(bairro|distrito)/.test(n)) return "bairro";
  if (/(cidade|municipio)/.test(n)) return "cidade";
  if (/(^uf$|estado|sigla)/.test(n)) return "uf";
  if (/cep/.test(n)) return "cep";
  if (/(volume|vol|qtd|quantidade)/.test(n)) return "volumes";
  if (/peso/.test(n)) return "peso_kg";
  if (/(valor.*nf|valor.*nota|vlr.*nf|total.*nf|valor.*total|^valor$|^total$)/.test(n)) return "valor_nf";
  if (/(distancia|^km$|km$)/.test(n)) return "distancia_km";
  if (/frete/.test(n)) return "frete_item";
  if (/(observacao|observacoes|obs|instrucao)/.test(n)) return "observacao";
  return null;
}

interface CabecalhoPlanilhaDetectado {
  headerIdx: number;
  mapa: Partial<Record<keyof RomaneioParada, number>>;
}

function localizarCabecalhoPlanilha(linhas: LinhaPlanilha[]): CabecalhoPlanilhaDetectado | null {
  let melhor: CabecalhoPlanilhaDetectado | null = null;
  let melhorScore = 0;
  const limite = Math.min(linhas.length, 15);
  for (let i = 0; i < limite; i++) {
    const linha = linhas[i] || [];
    const mapa: Partial<Record<keyof RomaneioParada, number>> = {};
    let score = 0;
    linha.forEach((celula, idx) => {
      const chave = colunaPorCabecalho(normalizarRotuloColuna(celula));
      if (chave && mapa[chave] === undefined) {
        mapa[chave] = idx;
        if (chave !== "sequencia") score++;
      }
    });
    if (score > melhorScore) {
      melhor = { headerIdx: i, mapa };
      melhorScore = score;
    }
  }
  return melhorScore >= 2 ? melhor : null;
}

function extrairCabecalhoDosPares(
  linhas: LinhaPlanilha[],
  base: RomaneioCabecalho,
  limiteLinhas: number,
): RomaneioCabecalho {
  const out = { ...base };
  const considerar = (labelRaw: unknown, valueRaw: unknown) => {
    const label = normalizarRotuloColuna(labelRaw);
    const value = texto(valueRaw);
    if (!label || !value) return;
    if (colunaPorCabecalho(normalizarRotuloColuna(valueRaw))) return;
    if (/(^romaneio|numero.*romaneio|romaneio.*oc|^oc$|ordem.*carregamento)/.test(label) && !out.numero_romaneio) {
      out.numero_romaneio = value;
    } else if (/(^data$|data.*romaneio|data.*entrega|data.*saida)/.test(label) && !out.data) {
      out.data = value;
    } else if (/(placa|veiculo)/.test(label) && !out.veiculo_placa) {
      out.veiculo_placa = value;
    } else if (/(km.*total|total.*km|km.*rodad|distancia.*total)/.test(label) && !out.km_total) {
      out.km_total = numero(value);
    } else if (/(frete.*cliente|valor.*frete|frete.*total|valor.*cliente)/.test(label) && !out.valor_frete_cliente) {
      out.valor_frete_cliente = numero(value);
    }
  };

  for (let i = 0; i < Math.min(limiteLinhas, linhas.length); i++) {
    const linha = linhas[i] || [];
    if (!linha.length) continue;
    if (linha.length >= 2) considerar(linha[0], linha[1]);
    if (linha.length === 1) {
      const unico = texto(linha[0]);
      const m = unico.match(/^\s*([^:;=]+)[:;=]\s*(.+)$/);
      if (m) considerar(m[1], m[2]);
    }
  }
  return out;
}

/**
 * Parser local instantâneo para planilhas (XLSX/XLS/CSV/TSV) e texto estruturado
 * (.txt). Não depende da Edge Function de IA.
 */
export async function extrairRomaneioLocal(files: File[]): Promise<ResultadoRomaneio> {
  if (!files.length) return { ok: false, erro: "Selecione ao menos um arquivo." };
  try {
    const paradas: RomaneioParada[] = [];
    let cabecalho = cabecalhoVazio();
    let planilhasProcessadas = 0;

    for (const file of files) {
      const nome = file.name.toLowerCase();
      const mime = mimeDoArquivo(file).toLowerCase();
      const ext = nome.slice(nome.lastIndexOf("."));
      const blocoEhTexto =
        [".csv", ".tsv", ".txt"].includes(ext) ||
        mime === "text/csv" ||
        mime === "text/plain" ||
        mime.includes("tab-separated");

      let blocos: Array<{ nome: string; linhas: LinhaPlanilha[] }> = [];
      if (!blocoEhTexto && (ext === ".xlsx" || ext === ".xls" || mime.includes("spreadsheet") || mime.includes("ms-excel"))) {
        const wb = XLSX.read(await lerBufferArquivo(file), { type: "array" });
        blocos = wb.SheetNames.map((nomeAba) => {
          const ws = wb.Sheets[nomeAba];
          const linhas = ws
            ? (XLSX.utils.sheet_to_json(ws, { header: 1, defval: "", raw: false }) as LinhaPlanilha[])
            : [];
          return { nome: nomeAba, linhas };
        });
      } else {
        const conteudo = await lerTextoArquivo(file);
        blocos = [{ nome: file.name, linhas: parseTextoDelimitado(conteudo) }];
      }
      planilhasProcessadas++;

      for (const bloco of blocos) {
        const linhas = (bloco.linhas || []).filter(
          (l) => Array.isArray(l) && l.some((c) => texto(c) !== ""),
        );
        if (!linhas.length) continue;
        const abaInfo = /(cabecalho|cabeçalho|info|resumo|dados)/i.test(bloco.nome);
        const header = localizarCabecalhoPlanilha(linhas);
        const limiteInfo = header ? header.headerIdx : abaInfo ? linhas.length : 0;
        cabecalho = extrairCabecalhoDosPares(linhas, cabecalho, limiteInfo);
        if (!header) continue;

        for (let i = header.headerIdx + 1; i < linhas.length; i++) {
          const row = linhas[i] || [];
          if (!row.some((c) => texto(c) !== "")) continue;
          const primeiro = normalizarRotuloColuna(row[0]);
          if (/^(total|totais|subtotal|resumo|legenda)/.test(primeiro)) continue;

          const raw: Partial<RomaneioParada> = {};
          (Object.keys(header.mapa) as Array<keyof RomaneioParada>).forEach((chave) => {
            const idx = header.mapa[chave];
            if (idx === undefined) return;
            const val = row[idx];
            if (val === undefined || val === null) return;
            if (["volumes", "peso_kg", "valor_nf", "distancia_km", "frete_item", "sequencia"].includes(String(chave))) {
              (raw as Record<string, unknown>)[chave] = numero(val);
            } else {
              (raw as Record<string, unknown>)[chave] = texto(val);
            }
          });
          if (!texto(raw.destinatario) && !texto(raw.endereco) && !texto(raw.cidade) && !texto(raw.cep) && !texto(raw.numero_nota)) {
            continue;
          }
          paradas.push(normalizarParada(raw, paradas.length));
        }
      }
    }

    paradas.sort((a, b) => a.sequencia - b.sequencia);
    return {
      ok: true,
      dados: {
        cabecalho: normalizarCabecalho(cabecalho),
        paradas,
        provider: "local",
        arquivos_processados: files.length,
        planilhas_processadas: planilhasProcessadas,
        gerado_em: new Date().toISOString(),
      },
    };
  } catch (e) {
    return {
      ok: false,
      erro: e instanceof Error ? e.message : "Falha ao ler planilha localmente.",
    };
  }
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
 * Extrai romaneios de arquivos.
 *   - Planilhas (XLSX/XLS/CSV/TSV) e texto estruturado (TXT): parser LOCAL
 *     instantâneo, sem chamar a Edge Function.
 *   - Fotos/PDF/DOCX: Edge Function `extrair-romaneio-ia` com AbortController
 *     e timeout de 15 segundos (nunca fica preso em "Lendo com IA...").
 */
export async function extrairRomaneioIA(
  files: File[],
  opcoes?: { signal?: AbortSignal; timeoutMs?: number },
): Promise<ResultadoRomaneio> {
  if (!files.length) return { ok: false, erro: "Selecione ao menos um arquivo." };
  if (files.length > MAX_ARQUIVOS) {
    return { ok: false, erro: `Máximo de ${MAX_ARQUIVOS} arquivos por importação.` };
  }

  const invalidos = files.filter((f) => !aceitaArquivo(f));
  if (invalidos.length) {
    return {
      ok: false,
      erro: `Formato não suportado: ${invalidos.map((f) => f.name).join(", ")}. Use JPG/PNG/WEBP, PDF, XLSX, XLS, CSV, TSV, TXT ou DOCX.`,
    };
  }
  const grandes = files.filter((f) => f.size > MAX_BYTES);
  if (grandes.length) {
    return {
      ok: false,
      erro: `Arquivo acima de 20 MB: ${grandes.map((f) => f.name).join(", ")}.`,
    };
  }

  // 1) Parser local instantâneo ANTES de qualquer chamada à IA.
  const locais = files.filter((f) => arquivoSuportaLeituraLocal(f));
  const remotos = files.filter((f) => !arquivoSuportaLeituraLocal(f));
  let resultadoLocal: ResultadoRomaneio | null = null;
  if (locais.length > 0) {
    resultadoLocal = await extrairRomaneioLocal(locais);
    if (remotos.length === 0) return resultadoLocal;
  }

  // 2) Somente quando há arquivos que exigem IA (imagem/PDF/DOCX).
  const timeoutMs = Number(opcoes?.timeoutMs) > 0 ? Number(opcoes?.timeoutMs) : IA_EXTRAIR_TIMEOUT_MS;
  const controller = new AbortController();
  const abortarExterno = () => controller.abort();
  if (opcoes?.signal) {
    if (opcoes.signal.aborted) controller.abort();
    else opcoes.signal.addEventListener("abort", abortarExterno, { once: true });
  }
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const arquivos: RomaneioArquivo[] = [];
    const textosPlanilha: string[] = [];
    for (const file of remotos) {
      if (ehWord(file)) {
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
      signal: controller.signal,
    });

    if (error) {
      if (controller.signal.aborted) {
        return {
          ok: false,
          erro: `Tempo esgotado (${Math.round(timeoutMs / 1000)}s) ao ler com IA. Tente novamente ou use uma planilha (XLSX/CSV) para leitura instantânea.`,
        };
      }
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

    const paradasIA = (resposta.paradas || []).map((p, idx) => normalizarParada(p, idx));
    const paradasLocais = resultadoLocal?.ok ? resultadoLocal.dados?.paradas || [] : [];
    const paradas = [...paradasLocais, ...paradasIA]
      .map((p, idx) => ({ ...p, sequencia: idx + 1 }))
      .sort((a, b) => a.sequencia - b.sequencia);

    return {
      ok: true,
      dados: {
        cabecalho: normalizarCabecalho(
          resultadoLocal?.ok && resultadoLocal.dados
            ? { ...resultadoLocal.dados.cabecalho, ...resposta.cabecalho }
            : resposta.cabecalho,
        ),
        paradas,
        provider: resposta.provider || "gemini",
        arquivos_processados: resposta.arquivos_processados ?? files.length,
        planilhas_processadas:
          (resposta.planilhas_processadas ?? textosPlanilha.length) +
          (resultadoLocal?.ok ? resultadoLocal.dados?.planilhas_processadas || 0 : 0),
        gerado_em: resposta.gerado_em || new Date().toISOString(),
      },
    };
  } catch (e) {
    if (controller.signal.aborted) {
      return {
        ok: false,
        erro: `Tempo esgotado (${Math.round(timeoutMs / 1000)}s) ao ler com IA. Tente novamente ou use uma planilha (XLSX/CSV) para leitura instantânea.`,
      };
    }
    const msg = e instanceof Error ? e.message : "Erro desconhecido.";
    return { ok: false, erro: `Falha na leitura do arquivo: ${msg}` };
  } finally {
    clearTimeout(timeoutId);
    opcoes?.signal?.removeEventListener("abort", abortarExterno);
  }
}

export function formatarEnderecoCompleto(p: RomaneioParada): string {
  const linha1 = [p.endereco, p.numero].filter(Boolean).join(", ");
  const linha2 = [p.bairro, p.cidade && `${p.cidade}${p.uf ? ` - ${p.uf}` : ""}`]
    .filter(Boolean)
    .join(", ");
  return [linha1, linha2, p.cep].filter(Boolean).join(" - ");
}

export interface PontoOrigemRoteirizacao {
  latitude?: number | null;
  longitude?: number | null;
  cep?: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
}

interface CoordenadaRota {
  lat: number;
  lng: number;
}

function geocodificarComTimeout(consulta: string, timeoutMs = 6000): Promise<CoordenadaRota | null> {
  const q = String(consulta || "").trim();
  if (!q) return Promise.resolve(null);
  return Promise.race([
    geocodificarEndereco(q)
      .then((r) => (r ? { lat: r.latitude, lng: r.longitude } : null))
      .catch(() => null),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

function coordsDaParada(p: RomaneioParada): CoordenadaRota | null {
  const lat = Number(p.latitude);
  const lng = Number(p.longitude);
  if (temCoordenadaValida(lat, lng)) return { lat, lng };
  return null;
}

/**
 * Ordena as paradas pelo vizinho mais próximo a partir da Origem do Cliente e
 * calcula o KM total estimado (Haversine calibrado). Paradas sem coordenadas
 * permanecem no final, preservando a ordem original.
 */
export function ordenarParadasVizinhoMaisProximo(
  paradas: RomaneioParada[],
  origemCoords?: CoordenadaRota | null,
): { paradas: RomaneioParada[]; kmTotal: number } {
  const restantes = [...paradas];
  const ordenadas: RomaneioParada[] = [];
  let atual: CoordenadaRota | null =
    origemCoords && temCoordenadaValida(origemCoords.lat, origemCoords.lng)
      ? origemCoords
      : null;

  while (restantes.length > 0) {
    let melhorIdx = 0;
    if (atual) {
      let melhorDist = Number.POSITIVE_INFINITY;
      let encontrouComCoord = false;
      for (let i = 0; i < restantes.length; i++) {
        const c = coordsDaParada(restantes[i]);
        if (!c) continue;
        const d = calcularDistanciaHaversine(atual.lat, atual.lng, c.lat, c.lng);
        if (d < melhorDist) {
          melhorDist = d;
          melhorIdx = i;
          encontrouComCoord = true;
        }
      }
      if (!encontrouComCoord) melhorIdx = 0;
    }
    const escolhida = restantes.splice(melhorIdx, 1)[0];
    ordenadas.push(escolhida);
    const c = coordsDaParada(escolhida);
    if (c) atual = c;
  }

  const pontos: CoordenadaRota[] = [];
  const origemValida =
    origemCoords && temCoordenadaValida(origemCoords.lat, origemCoords.lng)
      ? origemCoords
      : null;
  if (origemValida) pontos.push(origemValida);
  for (const p of ordenadas) {
    const c = coordsDaParada(p);
    if (c) pontos.push(c);
  }

  let km = 0;
  for (let i = 1; i < pontos.length; i++) {
    km += calcularDistanciaHaversine(
      pontos[i - 1].lat,
      pontos[i - 1].lng,
      pontos[i].lat,
      pontos[i].lng,
    );
  }
  const kmTotal = km > 0 ? Math.round(km * TORTUOSIDADE_URBANA * 10) / 10 : 0;

  return {
    paradas: ordenadas.map((p, idx) => ({ ...p, sequencia: idx + 1 })),
    kmTotal,
  };
}

/**
 * KM estimado da última parada de volta até o CD/Origem (quando habilitado o
 * "Incluir Retorno ao CD"). Retorna 0 se não houver coordenadas suficientes.
 */
export function calcularKmRetornoAteOrigem(
  paradas: RomaneioParada[],
  origem?: PontoOrigemRoteirizacao | null,
): number {
  if (!paradas.length || !origem) return 0;
  const ultimaComCoord = [...paradas].reverse().find((p) => coordsDaParada(p));
  if (!ultimaComCoord) return 0;
  const latOrigem = Number(origem.latitude);
  const lngOrigem = Number(origem.longitude);
  if (!temCoordenadaValida(latOrigem, lngOrigem)) return 0;
  const destino = coordsDaParada(ultimaComCoord);
  if (!destino) return 0;
  const km = calcularDistanciaHaversine(destino.lat, destino.lng, latOrigem, lngOrigem);
  return km > 0 ? Math.round(km * TORTUOSIDADE_URBANA * 10) / 10 : 0;
}

/**
 * Auto-roteirização: geocodifica os endereços (quando faltam coordenadas),
 * ordena por vizinho mais próximo a partir da Origem do Cliente e devolve o
 * KM Total da rota preenchido.
 */
export async function autoRoteirizarParadas(
  paradas: RomaneioParada[],
  origem?: PontoOrigemRoteirizacao | null,
  cabecalho?: RomaneioCabecalho | null,
): Promise<{ paradas: RomaneioParada[]; kmTotal: number; geocodificadas: number; semCoordenadas: number }> {
  if (!paradas.length) {
    return { paradas: [], kmTotal: Number(cabecalho?.km_total || 0), geocodificadas: 0, semCoordenadas: 0 };
  }

  let geocodificadas = 0;
  const paradasComCoords = await Promise.all(
    paradas.map(async (p) => {
      if (coordsDaParada(p)) return p;
      const consulta = formatarEnderecoCompleto(p) ||
        [p.endereco, p.numero, p.bairro, p.cidade, p.uf, p.cep].filter(Boolean).join(", ");
      const coord = await geocodificarComTimeout(consulta);
      if (!coord) return p;
      geocodificadas++;
      return { ...p, latitude: coord.lat, longitude: coord.lng };
    }),
  );

  let origemCoords: CoordenadaRota | null = null;
  if (origem) {
    const lat = Number(origem.latitude);
    const lng = Number(origem.longitude);
    if (temCoordenadaValida(lat, lng)) {
      origemCoords = { lat, lng };
    } else {
      const consultaOrigem = [
        origem.logradouro,
        origem.numero,
        origem.bairro,
        origem.cidade,
        origem.uf,
        origem.cep,
      ]
        .filter(Boolean)
        .join(", ");
      origemCoords = await geocodificarComTimeout(consultaOrigem);
    }
  }

  const ordenado = ordenarParadasVizinhoMaisProximo(paradasComCoords, origemCoords);
  let kmTotal = ordenado.kmTotal;
  if (kmTotal <= 0) {
    const somaItens = paradasComCoords.reduce((acc, p) => acc + (Number(p.distancia_km) || 0), 0);
    kmTotal = Number(cabecalho?.km_total || 0) > 0
      ? Number(cabecalho?.km_total)
      : Math.round(somaItens * 10) / 10;
  }
  const semCoordenadas = paradasComCoords.filter((p) => !coordsDaParada(p)).length;
  return { paradas: ordenado.paradas, kmTotal, geocodificadas, semCoordenadas };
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
  const textoOuVazio = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const numeroSeguro = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const cab = normalizarCabecalho(cabecalho || cabecalhoVazio());
  const linhas = (paradas || []).map((p, idx) => ({
    "#": numeroSeguro(p.sequencia || idx + 1),
    NF: textoOuVazio(p.numero_nota),
    Pedido: textoOuVazio(p.numero_pedido),
    Destinatario: textoOuVazio(p.destinatario),
    Endereco: textoOuVazio(p.endereco),
    Numero: textoOuVazio(p.numero),
    Complemento: textoOuVazio(p.complemento),
    Bairro: textoOuVazio(p.bairro),
    Cidade: textoOuVazio(p.cidade),
    UF: textoOuVazio(p.uf),
    CEP: textoOuVazio(p.cep),
    Volumes: numeroSeguro(p.volumes),
    "Peso (kg)": numeroSeguro(p.peso_kg),
    "Valor NF": numeroSeguro(p.valor_nf),
    "KM": numeroSeguro(p.distancia_km),
    "Frete": numeroSeguro(p.frete_item),
    Observacao: textoOuVazio(p.observacao),
  }));

  const ws = linhas.length
    ? XLSX.utils.json_to_sheet(linhas)
    : XLSX.utils.aoa_to_sheet([["#", "NF", "Pedido", "Destinatario", "Endereco", "Numero", "Complemento", "Bairro", "Cidade", "UF", "CEP", "Volumes", "Peso (kg)", "Valor NF", "KM", "Frete", "Observacao"]]);
  ws["!cols"] = [
    { wch: 5 }, { wch: 14 }, { wch: 14 }, { wch: 28 }, { wch: 36 }, { wch: 8 },
    { wch: 16 }, { wch: 18 }, { wch: 18 }, { wch: 6 }, { wch: 12 }, { wch: 9 },
    { wch: 11 }, { wch: 12 }, { wch: 9 }, { wch: 12 }, { wch: 30 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, "Paradas");

  const info = [
    ["Romaneio / OC", textoOuVazio(cab.numero_romaneio)],
    ["Data", textoOuVazio(cab.data)],
    ["Veiculo / Placa", textoOuVazio(cab.veiculo_placa)],
    ["KM total", numeroSeguro(cab.km_total)],
    ["Valor do frete do cliente (R$)", numeroSeguro(cab.valor_frete_cliente)],
    ["Total de paradas", (paradas || []).length],
  ];
  const wsInfo = XLSX.utils.aoa_to_sheet([["Campo", "Valor"], ...info]);
  wsInfo["!cols"] = [{ wch: 34 }, { wch: 40 }];
  XLSX.utils.book_append_sheet(wb, wsInfo, "Cabecalho");

  const base = nomeArquivoSeguro(nomeArquivo || `romaneio-${new Date().toISOString().slice(0, 10)}`);
  const arquivo = `${base}.xlsx`;

  // Download imediato via Blob (mais confiável que writeFile em browsers).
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
