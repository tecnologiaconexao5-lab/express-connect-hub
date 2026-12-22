/**
 * Evidências manuais do TMS — tipos de foto, legenda/escrita e colagem
 * (Ctrl+V / WhatsApp Web). Helpers puros usados pela modal "Anexar fotos /
 * baixa manual" e pelos testes.
 */

export const TIPOS_FOTO_EVIDENCIA_MANUAL = [
  "Chegada",
  "Entrega",
  "Coleta",
  "Fachada / Número",
  "Recebedor / Doc.",
  "Canhoto",
  "Avaria / Ocorrência",
  "Outro",
] as const;

export type TipoFotoEvidenciaManual = (typeof TIPOS_FOTO_EVIDENCIA_MANUAL)[number];

export interface FotoIdentificavel {
  tipo_foto?: string | null;
  legenda?: string | null;
}

export function fotoTemIdentificacao(foto: FotoIdentificavel | null | undefined): boolean {
  if (!foto) return false;
  return Boolean(String(foto.tipo_foto ?? "").trim() || String(foto.legenda ?? "").trim());
}

export function montarLabelFotoManual(
  foto: FotoIdentificavel | null | undefined,
  indiceFallback = 0,
): string {
  const tipo = String(foto?.tipo_foto ?? "").trim();
  const legenda = String(foto?.legenda ?? "").trim();
  const partes = [tipo, legenda].filter(Boolean);
  const unico = partes.filter((p, i) => partes.indexOf(p) === i);
  if (unico.length > 0) return unico.join(" · ");
  return `Foto manual ${indiceFallback + 1}`;
}

export function slugArquivoFoto(texto: string | null | undefined): string {
  return String(texto ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

export interface ClipboardItemLike {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
}

export interface ClipboardDataLike {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
}

/** Extrai SOMENTE imagens do clipboard (texto puro é ignorado). */
export function extrairImagensDeClipboard(data: ClipboardDataLike | null | undefined): File[] {
  if (!data) return [];
  const arquivos: File[] = [];
  const vistos = new Set<File>();

  const adicionar = (file: File | null | undefined) => {
    if (!file) return;
    if (!String(file.type || "").toLowerCase().startsWith("image/")) return;
    if (vistos.has(file)) return;
    vistos.add(file);
    arquivos.push(file);
  };

  const items = data.items;
  if (items && typeof items.length === "number") {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const tipo = String(item.type || "").toLowerCase();
      if (tipo && !tipo.startsWith("image/")) continue;
      if (typeof item.getAsFile === "function") adicionar(item.getAsFile());
    }
  }

  const files = data.files;
  if (files && typeof files.length === "number") {
    for (let i = 0; i < files.length; i++) {
      adicionar(files[i]);
    }
  }

  return arquivos;
}

export function extensaoDeMime(mime: string | null | undefined): string {
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("webp")) return "webp";
  return "jpg";
}

/** Garante nome/extensão para imagens coladas (clipboard pode vir sem nome). */
export function nomeArquivoColado(file: File, sequencia = 0): string {
  const existente = String(file.name || "").trim();
  if (existente && /\.[a-z0-9]{2,5}$/i.test(existente)) return existente;
  const base = existente && !/^image\.?/i.test(existente) ? existente.replace(/\.[^.]+$/, "") : "colada";
  const ext = extensaoDeMime(file.type);
  return `${base}-${Date.now()}-${sequencia}.${ext}`;
}

export function normalizarArquivoColado(file: File, sequencia = 0): File {
  const nome = nomeArquivoColado(file, sequencia);
  if (nome === file.name) return file;
  try {
    const tipo = file.type || "image/jpeg";
    return new File([file], nome, { type: tipo });
  } catch {
    return file;
  }
}
