// ═══════════════════════════════════════════════════════════════════════════════
// PROMPT 3 — OTIMIZAÇÃO DE IMAGENS PARA PDF (logo e comprovantes)
// Reduz resolução/peso no browser via canvas antes de embutir no jsPDF.
// Fallback seguro para a imagem original quando canvas/fetch não estão disponíveis.
// ═══════════════════════════════════════════════════════════════════════════════

export type FormatoImagemPdf = "PNG" | "JPEG";

export interface ImagemOtimizadaPdf {
  dataUrl: string;
  formato: FormatoImagemPdf;
  largura: number;
  altura: number;
}

export interface OpcoesOtimizacaoImagem {
  maxW: number;
  maxH: number;
  qualidade?: number;
  /** Mantém canal alpha (PNG) em vez de converter para JPEG sobre fundo branco. */
  preservarTransparencia?: boolean;
  fallbackLargura?: number;
  fallbackAltura?: number;
}

/** Constante legada preservada para compatibilidade (logo de outros PDFs). */
export const LOGO_PDF_MAX_WIDTH = 640;
export const LOGO_PDF_QUALITY = 0.85;
/** Logo da fatura: até ~900px, auto-trim e PNG otimizado (texto/gradiente nítidos). */
export const LOGO_FATURA_PDF_MAX_WIDTH = 900;
export const LOGO_FATURA_PDF_MAX_HEIGHT = 900;
export const LOGO_FATURA_PDF_ALVO_BYTES = 80 * 1024;
export const LOGO_FATURA_PDF_LARGURAS_FALLBACK = [900, 720, 640] as const;
export const EVIDENCIA_PDF_MAX_WIDTH = 1000;
export const EVIDENCIA_PDF_MAX_HEIGHT = 1000;
export const EVIDENCIA_PDF_QUALITY = 0.72;

const cacheImagens = new Map<string, ImagemOtimizadaPdf | null>();
let cacheLogoColorido: ImagemOtimizadaPdf | null | undefined;

export interface CaixaConteudoImagem {
  x: number;
  y: number;
  largura: number;
  altura: number;
}

/**
 * Detecta a caixa útil do logo (auto-trim) ignorando bordas transparentes ou
 * brancas. Função pura para permitir teste unitário sem canvas.
 * `rgba` é um array de pixels RGBA (4 bytes por pixel, linha a linha).
 */
export function detectarCaixaConteudoRgba(
  rgba: Uint8ClampedArray | number[],
  largura: number,
  altura: number,
  limiarAlpha = 12,
  limiarBranco = 246
): CaixaConteudoImagem | null {
  const w = Math.max(0, Math.floor(largura || 0));
  const h = Math.max(0, Math.floor(altura || 0));
  if (w === 0 || h === 0 || !rgba || rgba.length < w * h * 4) return null;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < w; x++) {
      const i = row + x * 4;
      const r = Number(rgba[i]);
      const g = Number(rgba[i + 1]);
      const b = Number(rgba[i + 2]);
      const a = Number(rgba[i + 3]);
      const transparente = a <= limiarAlpha;
      const branco = r >= limiarBranco && g >= limiarBranco && b >= limiarBranco;
      const temConteudo = !transparente && !branco;
      if (temConteudo) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  return {
    x: minX,
    y: minY,
    largura: maxX - minX + 1,
    altura: maxY - minY + 1,
  };
}

export function detectarFormatoDataUrl(dataUrl: string): FormatoImagemPdf {
  if (/^data:image\/jpe?g/i.test(dataUrl)) return "JPEG";
  if (/^data:image\/png/i.test(dataUrl)) return "PNG";
  return "PNG";
}

export function redimensionarDimensoes(
  larguraOriginal: number,
  alturaOriginal: number,
  maxW: number,
  maxH: number
): { largura: number; altura: number } {
  const w0 = Math.max(1, Math.round(larguraOriginal || 1));
  const h0 = Math.max(1, Math.round(alturaOriginal || 1));
  const escala = Math.min(1, maxW / w0, maxH / h0);
  return {
    largura: Math.max(1, Math.round(w0 * escala)),
    altura: Math.max(1, Math.round(h0 * escala)),
  };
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

function fallbackImagem(dataUrl: string, opts: OpcoesOtimizacaoImagem): ImagemOtimizadaPdf {
  const dims = redimensionarDimensoes(
    opts.fallbackLargura || opts.maxW,
    opts.fallbackAltura || Math.round(opts.maxW * 0.67),
    opts.maxW,
    opts.maxH
  );
  return {
    dataUrl,
    formato: detectarFormatoDataUrl(dataUrl),
    largura: dims.largura,
    altura: dims.altura,
  };
}

/** Redimensiona e comprime uma imagem (data URL) para embutir no PDF. */
export async function otimizarDataUrlImagem(
  dataUrl: string,
  opts: OpcoesOtimizacaoImagem
): Promise<ImagemOtimizadaPdf> {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    return fallbackImagem(dataUrl, opts);
  }
  try {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      return fallbackImagem(dataUrl, opts);
    }
    const img = await carregarElementoImagem(dataUrl);
    const w0 = img.naturalWidth || img.width || opts.fallbackLargura || 1;
    const h0 = img.naturalHeight || img.height || opts.fallbackAltura || 1;
    const { largura, altura } = redimensionarDimensoes(w0, h0, opts.maxW, opts.maxH);
    const canvas = document.createElement("canvas");
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext("2d");
    if (!ctx) return fallbackImagem(dataUrl, opts);

    const origemFormato = detectarFormatoDataUrl(dataUrl);
    const manterAlpha = !!opts.preservarTransparencia && origemFormato === "PNG";
    if (!manterAlpha) {
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, largura, altura);
    }
    ctx.drawImage(img, 0, 0, largura, altura);

    const outMime = manterAlpha ? "image/png" : "image/jpeg";
    const qualidade = opts.qualidade ?? 0.82;
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outMime, manterAlpha ? undefined : qualidade)
    );
    if (!blob) return fallbackImagem(dataUrl, opts);
    const comprimida = await blobParaDataUrl(blob);
    if (!comprimida || !comprimida.startsWith("data:image/")) {
      return fallbackImagem(dataUrl, opts);
    }
    // Só mantém a versão comprimida quando ela reduz de fato o peso.
    if (comprimida.length >= dataUrl.length && dataUrl.length < 350_000) {
      return { dataUrl, formato: origemFormato, largura, altura };
    }
    return {
      dataUrl: comprimida,
      formato: manterAlpha ? "PNG" : "JPEG",
      largura,
      altura,
    };
  } catch {
    return fallbackImagem(dataUrl, opts);
  }
}

function tamanhoBytesDataUrl(dataUrl: string): number {
  const idx = dataUrl.indexOf(",");
  if (idx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(idx + 1);
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.round((b64.length * 3) / 4) - padding);
}

export interface OpcoesLogoOtimizado {
  maxW?: number;
  maxH?: number;
  alvoBytes?: number;
  largurasFallback?: number[];
}

/** Lê dimensões reais de um PNG data URL (IHDR) — fallback sem canvas. */
function lerDimensoesPngDataUrl(
  dataUrl: string
): { largura: number; altura: number } | null {
  if (!/^data:image\/png;base64,/i.test(dataUrl)) return null;
  try {
    const inicio = dataUrl.indexOf(",") + 1;
    const prefixo = dataUrl.slice(inicio, inicio + 44);
    const bin = typeof atob === "function" ? atob(prefixo) : "";
    if (bin.length < 24) return null;
    const byte = (i: number) => bin.charCodeAt(i);
    if (
      byte(0) !== 0x89 ||
      byte(1) !== 0x50 ||
      byte(2) !== 0x4e ||
      byte(3) !== 0x47
    ) {
      return null;
    }
    const largura =
      ((byte(16) << 24) | (byte(17) << 16) | (byte(18) << 8) | byte(19)) >>> 0;
    const altura =
      ((byte(20) << 24) | (byte(21) << 16) | (byte(22) << 8) | byte(23)) >>> 0;
    if (!largura || !altura) return null;
    return { largura, altura };
  } catch {
    return null;
  }
}

function fallbackLogoPng(
  dataUrl: string,
  maxW: number,
  maxH: number
): ImagemOtimizadaPdf {
  const png = lerDimensoesPngDataUrl(dataUrl);
  if (png) {
    const dims = redimensionarDimensoes(png.largura, png.altura, maxW, maxH);
    return {
      dataUrl,
      formato: "PNG",
      largura: dims.largura,
      altura: dims.altura,
    };
  }
  return fallbackImagem(dataUrl, {
    maxW,
    maxH,
    preservarTransparencia: true,
    fallbackLargura: 1536,
    fallbackAltura: 1024,
  });
}

/**
 * Otimizador do LOGO oficial para PDF:
 *  1) auto-trim das margens transparentes/brancas (canvas getImageData);
 *  2) redimensiona preservando estritamente o aspect ratio;
 *  3) exporta em PNG (mantém tipografia/gradiente nítidos, sem artefatos JPEG);
 *  4) tenta 900px → 720px → 640px até ficar dentro do alvo (~80 KB).
 */
export async function otimizarDataUrlLogo(
  dataUrl: string,
  opts: OpcoesLogoOtimizado = {}
): Promise<ImagemOtimizadaPdf> {
  const maxW = Math.max(1, Number(opts.maxW) || LOGO_FATURA_PDF_MAX_WIDTH);
  const maxH = Math.max(1, Number(opts.maxH) || LOGO_FATURA_PDF_MAX_HEIGHT);
  const alvoBytes = Math.max(1024, Number(opts.alvoBytes) || LOGO_FATURA_PDF_ALVO_BYTES);
  const fallbacks = (
    opts.largurasFallback && opts.largurasFallback.length > 0
      ? opts.largurasFallback
      : [...LOGO_FATURA_PDF_LARGURAS_FALLBACK]
  ).filter((n) => Number.isFinite(n) && n > 0 && n <= maxW);
  const fallbackOpts: OpcoesOtimizacaoImagem = {
    maxW,
    maxH,
    preservarTransparencia: true,
    fallbackLargura: 1536,
    fallbackAltura: 1024,
  };

  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    return fallbackLogoPng(dataUrl, maxW, maxH);
  }
  try {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      return fallbackLogoPng(dataUrl, maxW, maxH);
    }
    const img = await carregarElementoImagem(dataUrl);
    const w0 = img.naturalWidth || img.width || 1536;
    const h0 = img.naturalHeight || img.height || 1024;

    let caixa: CaixaConteudoImagem | null = null;
    try {
      const canvasOrigem = document.createElement("canvas");
      canvasOrigem.width = w0;
      canvasOrigem.height = h0;
      const ctxOrigem = canvasOrigem.getContext("2d");
      if (ctxOrigem) {
        ctxOrigem.drawImage(img, 0, 0, w0, h0);
        const dados = ctxOrigem.getImageData(0, 0, w0, h0);
        caixa = detectarCaixaConteudoRgba(dados.data, w0, h0);
      }
    } catch {
      caixa = null;
    }

    const sx = caixa?.x ?? 0;
    const sy = caixa?.y ?? 0;
    const sw = caixa?.largura ?? w0;
    const sh = caixa?.altura ?? h0;

    const larguras = Array.from(new Set([maxW, ...fallbacks]))
      .filter((l) => l > 0 && l <= maxW)
      .sort((a, b) => b - a);

    let ultima: ImagemOtimizadaPdf | null = null;
    for (const larguraAlvo of larguras) {
      const { largura, altura } = redimensionarDimensoes(sw, sh, larguraAlvo, maxH);
      const canvas = document.createElement("canvas");
      canvas.width = largura;
      canvas.height = altura;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.clearRect(0, 0, largura, altura);
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, largura, altura);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png")
      );
      if (!blob) continue;
      const png = await blobParaDataUrl(blob);
      if (!png.startsWith("data:image/png")) continue;
      const item: ImagemOtimizadaPdf = {
        dataUrl: png,
        formato: "PNG",
        largura,
        altura,
      };
      ultima = item;
      if (tamanhoBytesDataUrl(png) <= alvoBytes) return item;
    }
    if (ultima) return ultima;
    return fallbackLogoPng(dataUrl, maxW, maxH);
  } catch {
    return fallbackLogoPng(dataUrl, maxW, maxH);
  }
}

async function carregarImagemUrlLogoOtimizada(
  url: string,
  opts: OpcoesLogoOtimizado
): Promise<ImagemOtimizadaPdf | null> {
  if (!url) return null;
  const maxW = Number(opts.maxW) || LOGO_FATURA_PDF_MAX_WIDTH;
  const maxH = Number(opts.maxH) || LOGO_FATURA_PDF_MAX_HEIGHT;
  const alvo = Number(opts.alvoBytes) || LOGO_FATURA_PDF_ALVO_BYTES;
  const chave = `logo|${url}|${maxW}x${maxH}|${alvo}`;
  if (cacheImagens.has(chave)) return cacheImagens.get(chave) ?? null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      cacheImagens.set(chave, null);
      return null;
    }
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) {
      cacheImagens.set(chave, null);
      return null;
    }
    const dataUrl = await blobParaDataUrl(blob);
    const otimizada = await otimizarDataUrlLogo(dataUrl, opts);
    cacheImagens.set(chave, otimizada);
    return otimizada;
  } catch {
    cacheImagens.set(chave, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function carregarImagemUrlOtimizada(
  url: string,
  opts: OpcoesOtimizacaoImagem
): Promise<ImagemOtimizadaPdf | null> {
  if (!url) return null;
  const chave = `${url}|${opts.maxW}x${opts.maxH}|${opts.qualidade ?? 0.82}|${opts.preservarTransparencia ? "a" : "j"}`;
  if (cacheImagens.has(chave)) return cacheImagens.get(chave) ?? null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) {
      cacheImagens.set(chave, null);
      return null;
    }
    const blob = await resp.blob();
    if (!blob.type.startsWith("image/")) {
      cacheImagens.set(chave, null);
      return null;
    }
    const dataUrl = await blobParaDataUrl(blob);
    const otimizada = await otimizarDataUrlImagem(dataUrl, opts);
    cacheImagens.set(chave, otimizada);
    return otimizada;
  } catch {
    cacheImagens.set(chave, null);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Logo oficial otimizado para os PDFs de faturamento:
 * auto-trim + aspect ratio estrito + PNG até ~900px (fallback 720/640px para
 * manter o arquivo leve, idealmente < 80 KB).
 */
export async function carregarLogoFaturaOtimizada(input: {
  logoBase64?: string;
  logoPath?: string;
} = {}): Promise<ImagemOtimizadaPdf | null> {
  const optsLogo: OpcoesLogoOtimizado = {
    maxW: LOGO_FATURA_PDF_MAX_WIDTH,
    maxH: LOGO_FATURA_PDF_MAX_HEIGHT,
    alvoBytes: LOGO_FATURA_PDF_ALVO_BYTES,
    largurasFallback: [...LOGO_FATURA_PDF_LARGURAS_FALLBACK],
  };
  if (input.logoBase64) {
    return otimizarDataUrlLogo(input.logoBase64, optsLogo);
  }
  if (cacheLogoColorido !== undefined) return cacheLogoColorido;

  const caminhos = Array.from(
    new Set([
      input.logoPath || "/logos/logo-conexao-colorido.png",
      "/logos/logo-conexao-colorido.png",
      "/logos/logo-conexao-oficial.png",
    ])
  );
  for (const caminho of caminhos) {
    const otimizada = await carregarImagemUrlLogoOtimizada(caminho, optsLogo);
    if (otimizada) {
      cacheLogoColorido = otimizada;
      return otimizada;
    }
  }
  cacheLogoColorido = null;
  return null;
}

/**
 * Baixa e comprime comprovantes/PODs em PARALELO (Promise.all).
 * Largura máx. ~1000 px + JPEG ~0.72 (mesma estratégia do protocolo).
 */
export async function carregarEvidenciasParalelo(
  urls: string[]
): Promise<Map<string, ImagemOtimizadaPdf | null>> {
  const unicas = Array.from(new Set((urls || []).filter((u) => !!u)));
  const resultado = new Map<string, ImagemOtimizadaPdf | null>();
  await Promise.all(
    unicas.map(async (url) => {
      const img = await carregarImagemUrlOtimizada(url, {
        maxW: EVIDENCIA_PDF_MAX_WIDTH,
        maxH: EVIDENCIA_PDF_MAX_HEIGHT,
        qualidade: EVIDENCIA_PDF_QUALITY,
        preservarTransparencia: false,
        fallbackLargura: 1000,
        fallbackAltura: 750,
      });
      resultado.set(url, img);
    })
  );
  return resultado;
}
