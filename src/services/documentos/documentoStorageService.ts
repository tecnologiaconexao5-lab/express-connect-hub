import {
  caminhoValido,
  parseStorageRef,
  referenciaEstavel,
  SIGN_TTL_SECONDS,
  type SignFn,
  type StorageRef,
} from "@/services/storage/storageRefService";

export const BUCKET_DOCUMENTOS_PRESTADORES = "documentos_prestadores";
export const BUCKET_DOCUMENTOS_PRESTADORES_APP = "documentos-prestadores";
export const BUCKET_DOCUMENTOS_OPERACIONAIS = "documentos_operacionais";
export const BUCKET_PROPOSTAS = "propostas";
export const DOCUMENTO_TTL_SECONDS = SIGN_TTL_SECONDS;

const BUCKETS_MIDIA = new Set([
  "driver-evidence",
  "comprovantes-entrega",
  "documentos",
  "documentos_prestadores",
  "documentos-prestadores",
  "documentos_operacionais",
  "prestadores",
  "veiculos",
  "contratos",
  "fiscal-documentos",
  "biblioteca-global",
  "certificados-fiscais",
  "propostas",
]);

export type { SignFn, StorageRef };

export interface OpcoesResolverDocumento {
  prestadorId?: string | null;
  bucketEsperado?: string;
  ttl?: number;
  sign?: SignFn;
}

export function refDocumento(
  value: string | null | undefined
): StorageRef | null {
  return parseStorageRef(value, BUCKET_DOCUMENTOS_PRESTADORES);
}

export function caminhoPertenceAoPrestador(
  path: string | null | undefined,
  prestadorId: string | null | undefined
): boolean {
  if (!path || !prestadorId) return false;
  const p = path.trim();
  const id = prestadorId.trim();
  if (!p || !id) return false;
  const segmentos = p.split("/");
  if (segmentos.length > 1 && segmentos[0] !== id) return false;
  const base = segmentos[segmentos.length - 1];
  return base.startsWith(`doc_${id}_`) || base.startsWith(`foto_${id}_`);
}

export function referenciaEstavelDocumento(value: string | null | undefined): string | null {
  const ref = parseStorageRef(value, BUCKET_DOCUMENTOS_PRESTADORES);
  if (!ref || ref.external) return null;
  if (ref.bucket !== BUCKET_DOCUMENTOS_PRESTADORES && ref.bucket !== BUCKET_DOCUMENTOS_PRESTADORES_APP) {
    return null;
  }
  return caminhoValido(ref.path) ? ref.path : null;
}

export function mesmaReferencia(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const na = referenciaEstavelDocumento(a);
  const nb = referenciaEstavelDocumento(b);
  if (na && nb) return na === nb;
  if (na) return na === b;
  if (nb) return nb === a;
  return false;
}

function bucketExplicitoNaReferencia(value: string, bucket: string): boolean {
  const bruto = value.trim();
  if (bruto.startsWith(`${bucket}/`)) return true;
  return new RegExp(`/storage/v1/object/(?:public|sign|authenticated|render)/${bucket.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`).test(bruto);
}

export async function assinarEmBuckets(
  ref: StorageRef,
  buckets: string[],
  ttl: number,
  sign?: SignFn
): Promise<string | null> {
  const vistos = new Set<string>();
  for (const bucket of buckets) {
    if (!bucket || vistos.has(bucket)) continue;
    vistos.add(bucket);
    if (sign) {
      const url = await sign(bucket, ref.path, ttl);
      if (url) return url;
      continue;
    }
    try {
      const { supabase } = await import("@/lib/supabase");
      const { data, error } = await supabase.storage.from(bucket).createSignedUrl(ref.path, ttl);
      if (!error && data?.signedUrl) return data.signedUrl;
    } catch {
      // tenta o próximo bucket candidato
    }
  }
  return null;
}

function bucketsCandidatosDocumento(value: string, ref: StorageRef, bucketEsperado: string): string[] {
  const ehBucketPrestador =
    ref.bucket === BUCKET_DOCUMENTOS_PRESTADORES || ref.bucket === BUCKET_DOCUMENTOS_PRESTADORES_APP;
  if (ref.bucket !== bucketEsperado && !ehBucketPrestador) return [ref.bucket];
  if (ref.bucket === BUCKET_DOCUMENTOS_OPERACIONAIS || ref.bucket === BUCKET_PROPOSTAS) return [ref.bucket];

  const explicito = bucketExplicitoNaReferencia(value, ref.bucket);
  if (explicito) {
    const outro =
      ref.bucket === BUCKET_DOCUMENTOS_PRESTADORES_APP
        ? BUCKET_DOCUMENTOS_PRESTADORES
        : BUCKET_DOCUMENTOS_PRESTADORES_APP;
    return [ref.bucket, outro];
  }
  const caminhoComPasta = ref.path.includes("/");
  return caminhoComPasta
    ? [BUCKET_DOCUMENTOS_PRESTADORES_APP, BUCKET_DOCUMENTOS_PRESTADORES]
    : [BUCKET_DOCUMENTOS_PRESTADORES, BUCKET_DOCUMENTOS_PRESTADORES_APP];
}

export async function resolverUrlDocumento(
  value: string | null | undefined,
  opcoes: OpcoesResolverDocumento = {}
): Promise<string | null> {
  const { prestadorId = null, bucketEsperado = BUCKET_DOCUMENTOS_PRESTADORES, ttl = DOCUMENTO_TTL_SECONDS, sign } =
    opcoes;

  const ref = parseStorageRef(value, BUCKET_DOCUMENTOS_PRESTADORES);
  if (!ref) return null;
  if (ref.external) return ref.raw;
  const permitidos = new Set([bucketEsperado, BUCKET_DOCUMENTOS_OPERACIONAIS]);
  permitidos.add(BUCKET_DOCUMENTOS_PRESTADORES);
  permitidos.add(BUCKET_DOCUMENTOS_PRESTADORES_APP);
  permitidos.add(BUCKET_PROPOSTAS);
  if (!permitidos.has(ref.bucket)) return null;
  if (!caminhoValido(ref.path)) return null;
  if (prestadorId && !caminhoPertenceAoPrestador(ref.path, prestadorId)) return null;

  const candidatos = bucketsCandidatosDocumento(String(value), ref, bucketEsperado);
  return assinarEmBuckets(ref, candidatos, ttl, sign);
}

/** Resolve (e renova) URLs assinadas de evidências operacionais do App/TMS. */
export async function resolverUrlMidiaOperacional(
  value: string | null | undefined,
  ttl = DOCUMENTO_TTL_SECONDS,
  sign?: SignFn
): Promise<string | null> {
  if (!value) return null;
  const ref = parseStorageRef(value, "driver-evidence");
  if (!ref) return null;
  if (ref.external) return ref.raw;
  if (!BUCKETS_MIDIA.has(ref.bucket)) return null;
  if (!caminhoValido(ref.path)) return null;
  return assinarEmBuckets(ref, [ref.bucket], ttl, sign);
}

export async function resolverDocumentos<T extends { url?: string | null }>(
  rows: T[],
  opcoes: OpcoesResolverDocumento = {}
): Promise<Array<T & { url: string | null }>> {
  const out = await Promise.all(
    rows.map(async (row) => ({ ...row, url: await resolverUrlDocumento(row.url, opcoes) }))
  );
  return out;
}
