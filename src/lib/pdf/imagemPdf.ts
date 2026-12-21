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

export const LOGO_PDF_MAX_WIDTH = 640;
export const LOGO_PDF_QUALITY = 0.85;
export const EVIDENCIA_PDF_MAX_WIDTH = 1000;
export const EVIDENCIA_PDF_MAX_HEIGHT = 1000;
export const EVIDENCIA_PDF_QUALITY = 0.72;

const cacheImagens = new Map<string, ImagemOtimizadaPdf | null>();
let cacheLogoColorido: ImagemOtimizadaPdf | null | undefined;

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

/** Logo oficial otimizado para os PDFs de faturamento (largura máx. ~640px). */
export async function carregarLogoFaturaOtimizada(input: {
  logoBase64?: string;
  logoPath?: string;
} = {}): Promise<ImagemOtimizadaPdf | null> {
  if (input.logoBase64) {
    return otimizarDataUrlImagem(input.logoBase64, {
      maxW: LOGO_PDF_MAX_WIDTH,
      maxH: LOGO_PDF_MAX_WIDTH,
      qualidade: LOGO_PDF_QUALITY,
      preservarTransparencia: true,
      fallbackLargura: 1024,
      fallbackAltura: 682,
    });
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
    const otimizada = await carregarImagemUrlOtimizada(caminho, {
      maxW: LOGO_PDF_MAX_WIDTH,
      maxH: LOGO_PDF_MAX_WIDTH,
      qualidade: LOGO_PDF_QUALITY,
      preservarTransparencia: false,
      fallbackLargura: 1536,
      fallbackAltura: 1024,
    });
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
