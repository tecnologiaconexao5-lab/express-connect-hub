import { supabase } from "@/lib/supabase";

export interface RegraFiscalNfse {
  id: string;
  emitente_id: string | null;
  cliente_id: string | null;
  municipio_prestacao: string;
  uf: string | null;
  codigo_servico: string;
  descricao_servico: string | null;
  aliquota_iss: number | null;
  iss_retido: boolean | null;
  observacao: string | null;
  ativo: boolean | null;
  metadata?: Record<string, unknown> | null;
}

/** Regra padrão nacional de São Paulo/SP (IBGE 3550308). */
export const REGRA_NFSE_FALLBACK_3550308: RegraFiscalNfse = {
  id: "fallback-3550308",
  emitente_id: null,
  cliente_id: null,
  municipio_prestacao: "3550308",
  uf: "SP",
  codigo_servico: "16.02.01.002",
  descricao_servico: "Transporte de bens ou valores",
  aliquota_iss: 0,
  iss_retido: false,
  observacao: "Fallback automático NFS-e Nacional — município 3550308 (São Paulo/SP).",
  ativo: true,
  metadata: {
    origem: "nfse_nacional",
    codigo_tributacao_nacional: "16.02.01.002",
    codigo_nbs: "1.0501.15.00",
    municipio_ibge: "3550308",
    aliquota_iss: 0,
    iss_retido: false,
  },
};

function normalizarMunicipioRegra(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function municipioRegraCorresponde(regra: RegraFiscalNfse, alvoBruto: string, alvoDigitos: string): boolean {
  const meta = (regra.metadata && typeof regra.metadata === "object" ? regra.metadata : {}) as Record<string, unknown>;
  const candidatos = [
    regra.municipio_prestacao,
    meta.municipio_ibge,
    meta.codigo_ibge,
    meta.municipio_codigo,
    meta.ibge,
  ]
    .map((v) => String(v ?? "").trim())
    .filter(Boolean);
  if (candidatos.length === 0) return false;
  for (const valor of candidatos) {
    const digitos = valor.replace(/\D/g, "");
    if (alvoDigitos && digitos && digitos === alvoDigitos) return true;
    if (normalizarMunicipioRegra(valor) === normalizarMunicipioRegra(alvoBruto)) return true;
  }
  return false;
}

function ehFallbackSaoPaulo(alvoBruto: string, alvoDigitos: string): boolean {
  return (
    alvoDigitos === "3550308" ||
    normalizarMunicipioRegra(alvoBruto) === "3550308" ||
    normalizarMunicipioRegra(alvoBruto) === "sao paulo" ||
    normalizarMunicipioRegra(alvoBruto) === "sp"
  );
}

export interface BuscarRegraNfseParams {
  emitente_id?: string | null;
  cliente_id?: string | null;
  municipio_prestacao?: string | number | null;
  codigo_ibge?: string | number | null;
  municipio_codigo?: string | number | null;
}

export async function buscarRegraNfse(params: BuscarRegraNfseParams): Promise<RegraFiscalNfse | null> {
  try {
    const { emitente_id, cliente_id } = params;
    const municipioEntrada =
      params.municipio_prestacao ?? params.codigo_ibge ?? params.municipio_codigo ?? null;
    if (municipioEntrada === null || municipioEntrada === undefined) return null;
    const alvoBruto = String(municipioEntrada).trim();
    if (!alvoBruto) return null;
    const alvoDigitos = alvoBruto.replace(/\D/g, "");

    // Busca unificada: aceita codigo_ibge/municipio_codigo como string ou
    // numero, independente de emitente_id/cliente_id nulo ou preenchido.
    const { data, error } = await supabase
      .from("regras_fiscais_nfse")
      .select("*")
      .eq("ativo", true)
      .limit(500);

    if (error) {
      console.warn("[RegrasFiscaisNfse] Fallback por leitura de regras:", error.message);
      return ehFallbackSaoPaulo(alvoBruto, alvoDigitos)
        ? { ...REGRA_NFSE_FALLBACK_3550308, emitente_id: emitente_id ?? null, cliente_id: cliente_id ?? null }
        : null;
    }

    const regras = ((data || []) as RegraFiscalNfse[]).filter((r) =>
      municipioRegraCorresponde(r, alvoBruto, alvoDigitos)
    );

    const regra = (() => {
      const prioridades: Array<(r: RegraFiscalNfse) => boolean> = [
        (r) => (!emitente_id || r.emitente_id === emitente_id) && (!cliente_id || r.cliente_id === cliente_id) &&
          (Boolean(emitente_id) ? r.emitente_id === emitente_id : r.emitente_id == null) &&
          (Boolean(cliente_id) ? r.cliente_id === cliente_id : r.cliente_id == null),
        (r) => Boolean(emitente_id) && r.emitente_id === emitente_id && r.cliente_id == null,
        (r) => Boolean(cliente_id) && r.emitente_id == null && r.cliente_id === cliente_id,
        (r) => r.emitente_id == null && r.cliente_id == null,
        (r) => r.emitente_id == null || r.cliente_id == null,
        () => true,
      ];
      for (const filtro of prioridades) {
        const encontrada = regras.find(filtro);
        if (encontrada) return encontrada;
      }
      return null;
    })();

    if (regra) return regra;

    if (ehFallbackSaoPaulo(alvoBruto, alvoDigitos)) {
      return { ...REGRA_NFSE_FALLBACK_3550308, emitente_id: emitente_id ?? null, cliente_id: cliente_id ?? null };
    }
    return null;
  } catch (err: any) {
    console.error("[RegrasFiscaisNfse] Erro ao buscar:", err);
    const alvoBruto = String(
      params.municipio_prestacao ?? params.codigo_ibge ?? params.municipio_codigo ?? "",
    ).trim();
    const alvoDigitos = alvoBruto.replace(/\D/g, "");
    if (ehFallbackSaoPaulo(alvoBruto, alvoDigitos)) {
      return { ...REGRA_NFSE_FALLBACK_3550308, emitente_id: params.emitente_id ?? null, cliente_id: params.cliente_id ?? null };
    }
    return null;
  }
}

export async function listarRegrasNfse(): Promise<RegraFiscalNfse[]> {
  const { data } = await supabase.from("regras_fiscais_nfse").select("*").order("created_at", { ascending: false });
  return (data || []) as RegraFiscalNfse[];
}

export async function salvarRegraNfse(dados: {
  emitente_id?: string | null; cliente_id?: string | null;
  municipio_prestacao: string; uf?: string | null;
  codigo_servico: string; descricao_servico?: string | null;
  aliquota_iss?: number | null; iss_retido?: boolean | null;
  observacao?: string | null; ativo?: boolean;
}) {
  const { data, error } = await supabase.from("regras_fiscais_nfse").insert([dados]).select("*").single();
  if (error) return { success: false, error: error.message };
  return { success: true, data: data as RegraFiscalNfse };
}
