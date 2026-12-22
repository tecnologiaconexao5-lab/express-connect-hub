import { supabase } from "@/lib/supabase";

export const BUCKET_EVIDENCIAS_MANUAIS = "comprovantes-entrega";
export const LIMITE_COMPRESSAO_BYTES = 2 * 1024 * 1024;
export const MAX_DIMENSAO_IMAGEM = 1600;

export interface FotoEvidenciaManual {
  id: string;
  url: string;
  path: string | null;
  legenda: string;
  /** Tipo/etapa da foto (Chegada, Entrega, Fachada / Número, etc.) — jsonb sem DDL. */
  tipo_foto?: string | null;
  nome?: string | null;
  uploaded_at?: string | null;
  uploaded_by?: string | null;
}

export interface EvidenciaManualPonto {
  id?: string;
  os_id: string;
  sequencia: number;
  tipo?: string | null;
  rotulo?: string | null;
  endereco?: string | null;
  destinatario?: string | null;
  recebedor?: string | null;
  documento?: string | null;
  parentesco?: string | null;
  data_hora_baixa?: string | null;
  concluido: boolean;
  origem: string;
  fotos: FotoEvidenciaManual[];
  criado_por?: string | null;
  criado_por_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SalvarEvidenciaManualPontoInput {
  osId: string;
  sequencia: number;
  tipo?: string | null;
  rotulo?: string | null;
  endereco?: string | null;
  destinatario?: string | null;
  recebedor?: string | null;
  documento?: string | null;
  parentesco?: string | null;
  dataHoraBaixa?: string | null;
  concluido: boolean;
  fotos: FotoEvidenciaManual[];
  criadoPor?: string | null;
  criadoPorId?: string | null;
}

const MIME_PERMITIDOS = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export function extensaoImagem(tipo: string, nome?: string): string {
  const extNome = String(nome || "").split(".").pop()?.toLowerCase();
  if (extNome && ["jpg", "jpeg", "png", "webp"].includes(extNome)) return extNome === "jpeg" ? "jpg" : extNome;
  if (tipo.includes("png")) return "png";
  if (tipo.includes("webp")) return "webp";
  return "jpg";
}

export function validarArquivoImagem(file: File): string | null {
  if (!MIME_PERMITIDOS.has(file.type.toLowerCase())) {
    return "Formato inválido. Envie imagens JPG, PNG ou WEBP.";
  }
  if (file.size > 20 * 1024 * 1024) {
    return "Imagem muito grande (máximo 20 MB).";
  }
  return null;
}

function carregarImagemDoArquivo(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Não foi possível ler a imagem."));
    };
    img.src = url;
  });
}

/**
 * Comprime imagens maiores que `limiteBytes` (padrão 2 MB) via canvas antes do
 * upload. Mantém o arquivo original quando já é pequeno ou em ambiente sem canvas.
 */
export async function comprimirImagemSeNecessario(
  file: File,
  limiteBytes = LIMITE_COMPRESSAO_BYTES,
  maxDim = MAX_DIMENSAO_IMAGEM,
): Promise<File> {
  if (file.size <= limiteBytes) return file;
  if (typeof document === "undefined") return file;
  try {
    const img = await carregarImagemDoArquivo(file);
    const escala = Math.min(1, maxDim / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const largura = Math.max(1, Math.round((img.naturalWidth || img.width) * escala));
    const altura = Math.max(1, Math.round((img.naturalHeight || img.height) * escala));
    const canvas = document.createElement("canvas");
    canvas.width = largura;
    canvas.height = altura;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, largura, altura);
    let qualidade = 0.82;
    for (let tentativa = 0; tentativa < 5; tentativa++) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", qualidade),
      );
      if (blob && (blob.size <= limiteBytes || tentativa === 4)) {
        const nomeBase = (file.name || "foto").replace(/\.[^.]+$/, "");
        return new File([blob], `${nomeBase}.jpg`, { type: "image/jpeg" });
      }
      qualidade = Math.max(0.45, qualidade - 0.1);
    }
    return file;
  } catch {
    return file;
  }
}

function mapaFoto(raw: unknown, idx: number): FotoEvidenciaManual | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const url = typeof r.url === "string" ? r.url : "";
  if (!url) return null;
  return {
    id: typeof r.id === "string" && r.id ? r.id : `foto-${idx + 1}`,
    url,
    path: typeof r.path === "string" ? r.path : null,
    legenda: typeof r.legenda === "string" ? r.legenda : typeof r.label === "string" ? r.label : "",
    tipo_foto:
      typeof r.tipo_foto === "string"
        ? r.tipo_foto
        : typeof r.tipoFoto === "string"
          ? r.tipoFoto
          : null,
    nome: typeof r.nome === "string" ? r.nome : null,
    uploaded_at: typeof r.uploaded_at === "string" ? r.uploaded_at : null,
    uploaded_by: typeof r.uploaded_by === "string" ? r.uploaded_by : null,
  };
}

function mapRowToEvidencia(row: Record<string, unknown>): EvidenciaManualPonto {
  const fotosRaw = Array.isArray(row.fotos) ? row.fotos : [];
  return {
    id: typeof row.id === "string" ? row.id : undefined,
    os_id: String(row.os_id || ""),
    sequencia: Number(row.sequencia) || 0,
    tipo: typeof row.tipo === "string" ? row.tipo : null,
    rotulo: typeof row.rotulo === "string" ? row.rotulo : null,
    endereco: typeof row.endereco === "string" ? row.endereco : null,
    destinatario: typeof row.destinatario === "string" ? row.destinatario : null,
    recebedor: typeof row.recebedor === "string" ? row.recebedor : null,
    documento: typeof row.documento === "string" ? row.documento : null,
    parentesco: typeof row.parentesco === "string" ? row.parentesco : null,
    data_hora_baixa: typeof row.data_hora_baixa === "string" ? row.data_hora_baixa : null,
    concluido: row.concluido === true,
    origem: typeof row.origem === "string" ? row.origem : "manual_tms",
    fotos: fotosRaw.map(mapaFoto).filter((f): f is FotoEvidenciaManual => Boolean(f)),
    criado_por: typeof row.criado_por === "string" ? row.criado_por : null,
    criado_por_id: typeof row.criado_por_id === "string" ? row.criado_por_id : null,
    created_at: typeof row.created_at === "string" ? row.created_at : null,
    updated_at: typeof row.updated_at === "string" ? row.updated_at : null,
  };
}

export async function listarEvidenciasManuaisOS(osId: string): Promise<EvidenciaManualPonto[]> {
  if (!osId) return [];
  try {
    const { data, error } = await supabase
      .from("os_evidencias_manuais")
      .select("*")
      .eq("os_id", osId)
      .order("sequencia", { ascending: true });
    if (error) {
      console.warn("[evidenciasManuais] Falha ao listar evidências manuais:", error.message);
      return [];
    }
    return ((data || []) as Record<string, unknown>[]).map(mapRowToEvidencia);
  } catch (e) {
    console.warn("[evidenciasManuais] Exceção ao listar:", e);
    return [];
  }
}

export async function salvarEvidenciaManualPonto(
  input: SalvarEvidenciaManualPontoInput,
): Promise<{ data: EvidenciaManualPonto | null; error: string | null }> {
  if (!input.osId) return { data: null, error: "OS inválida." };
  if (!Number.isFinite(input.sequencia) || input.sequencia <= 0) {
    return { data: null, error: "Sequência do ponto inválida." };
  }
  const payload = {
    os_id: input.osId,
    sequencia: input.sequencia,
    tipo: input.tipo || null,
    rotulo: input.rotulo || null,
    endereco: input.endereco || null,
    destinatario: input.destinatario ?? null,
    recebedor: input.recebedor ?? null,
    documento: input.documento ?? null,
    parentesco: input.parentesco ?? null,
    data_hora_baixa: input.dataHoraBaixa || null,
    concluido: !!input.concluido,
    origem: "manual_tms",
    fotos: input.fotos || [],
    criado_por: input.criadoPor || null,
    criado_por_id: input.criadoPorId || null,
    updated_at: new Date().toISOString(),
  };
  try {
    const { data, error } = await supabase
      .from("os_evidencias_manuais")
      .upsert(payload, { onConflict: "os_id,sequencia" })
      .select("*")
      .single();
    if (error) {
      console.warn("[evidenciasManuais] Falha ao salvar:", error.message);
      return { data: null, error: error.message };
    }
    return { data: mapRowToEvidencia(data as Record<string, unknown>), error: null };
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : "Falha ao salvar evidência manual." };
  }
}

export interface ResultadoUploadFotoManual {
  ok: boolean;
  foto?: FotoEvidenciaManual;
  erro?: string;
}

export async function uploadFotoManualOS(params: {
  osId: string;
  sequencia: number;
  file: File;
  legenda?: string;
  tipoFoto?: string | null;
  uploadedBy?: string | null;
}): Promise<ResultadoUploadFotoManual> {
  const { osId, sequencia, file } = params;
  const validacao = validarArquivoImagem(file);
  if (validacao) return { ok: false, erro: validacao };
  try {
    const otimizado = await comprimirImagemSeNecessario(file);
    const ext = extensaoImagem(otimizado.type, otimizado.name);
    const aleatorio = Math.random().toString(36).slice(2, 8);
    const path = `${osId}/manual/ponto-${String(sequencia).padStart(2, "0")}-${Date.now()}-${aleatorio}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(BUCKET_EVIDENCIAS_MANUAIS)
      .upload(path, otimizado, {
        upsert: false,
        contentType: otimizado.type || "image/jpeg",
        cacheControl: "3600",
      });
    if (upErr) return { ok: false, erro: upErr.message };
    const { data: pub } = supabase.storage.from(BUCKET_EVIDENCIAS_MANUAIS).getPublicUrl(path);
    const url = pub?.publicUrl || path;
    return {
      ok: true,
      foto: {
        id: `manual-${Date.now()}-${aleatorio}`,
        url,
        path,
        legenda: params.legenda || file.name?.replace(/\.[^.]+$/, "") || "",
        tipo_foto: String(params.tipoFoto ?? "").trim() || null,
        nome: otimizado.name || file.name,
        uploaded_at: new Date().toISOString(),
        uploaded_by: params.uploadedBy || null,
      },
    };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Falha no upload da foto." };
  }
}

export async function removerArquivoFotoManual(path: string | null | undefined): Promise<void> {
  if (!path) return;
  try {
    await supabase.storage.from(BUCKET_EVIDENCIAS_MANUAIS).remove([path]);
  } catch (e) {
    console.warn("[evidenciasManuais] Falha ao remover arquivo do Storage:", e);
  }
}

export interface EnvioProtocoloRegistro {
  id: string;
  os_id: string;
  canal: string;
  numero_destino: string | null;
  modo: "manual" | "automatico";
  status: "enviado" | "erro";
  motivo: string | null;
  enviado_em: string | null;
  enviado_por: string | null;
  enviado_por_id: string | null;
  protocolo_url: string | null;
}

function mapEnvio(row: Record<string, unknown>): EnvioProtocoloRegistro {
  return {
    id: String(row.id || ""),
    os_id: String(row.os_id || ""),
    canal: String(row.canal || "whatsapp"),
    numero_destino: typeof row.numero_destino === "string" ? row.numero_destino : null,
    modo: row.modo === "automatico" ? "automatico" : "manual",
    status: row.status === "enviado" ? "enviado" : "erro",
    motivo: typeof row.motivo === "string" ? row.motivo : null,
    enviado_em: typeof row.enviado_em === "string" ? row.enviado_em : null,
    enviado_por: typeof row.enviado_por === "string" ? row.enviado_por : null,
    enviado_por_id: typeof row.enviado_por_id === "string" ? row.enviado_por_id : null,
    protocolo_url: typeof row.protocolo_url === "string" ? row.protocolo_url : null,
  };
}

export async function listarEnviosProtocoloOS(osId: string): Promise<EnvioProtocoloRegistro[]> {
  if (!osId) return [];
  try {
    const { data, error } = await supabase
      .from("os_protocolo_envios")
      .select("*")
      .eq("os_id", osId)
      .order("enviado_em", { ascending: false })
      .limit(50);
    if (error) {
      console.warn("[evidenciasManuais] Falha ao listar envios do protocolo:", error.message);
      return [];
    }
    return ((data || []) as Record<string, unknown>[]).map(mapEnvio);
  } catch (e) {
    console.warn("[evidenciasManuais] Exceção ao listar envios:", e);
    return [];
  }
}

export async function registrarEnvioProtocolo(input: {
  osId: string;
  numeroDestino: string | null;
  modo: "manual" | "automatico";
  status: "enviado" | "erro";
  motivo?: string | null;
  enviadoPor?: string | null;
  enviadoPorId?: string | null;
  protocoloUrl?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<EnvioProtocoloRegistro | null> {
  try {
    const { data, error } = await supabase
      .from("os_protocolo_envios")
      .insert([{
        os_id: input.osId,
        canal: "whatsapp",
        numero_destino: input.numeroDestino || null,
        modo: input.modo,
        status: input.status,
        motivo: input.motivo || null,
        enviado_em: new Date().toISOString(),
        enviado_por: input.enviadoPor || null,
        enviado_por_id: input.enviadoPorId || null,
        protocolo_url: input.protocoloUrl || null,
        metadata: input.metadata || {},
      }])
      .select("*")
      .single();
    if (error) {
      console.warn("[evidenciasManuais] Falha ao registrar envio do protocolo:", error.message);
      return null;
    }
    return mapEnvio(data as Record<string, unknown>);
  } catch (e) {
    console.warn("[evidenciasManuais] Exceção ao registrar envio:", e);
    return null;
  }
}

export async function baixarArquivoDeUrl(url: string, filename?: string | null): Promise<boolean> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const blob = await resp.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = filename || url.split("?")[0].split("/").pop() || "arquivo";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
    return true;
  } catch {
    try {
      window.open(url, "_blank", "noopener");
      return false;
    } catch {
      return false;
    }
  }
}
