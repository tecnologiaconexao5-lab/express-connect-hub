// ============================================================================
// tabelaFaixaKmService.ts
//
// Resolve a faixa de KM da TABELA DE PREÇOS DO CLIENTE e o faturamento
// (receita) correspondente ao KM total da rota. O repasse do prestador é
// SEMPRE independente (não usa este serviço).
//
// Fonte: public.tabelas_valores (km_inicial, km_final, valor_base/valor_fixo,
// valor_km, valor_minimo, tipo_veiculo, cliente, universal, faixas JSONB).
// ============================================================================
import { supabase } from "@/lib/supabase";

export interface FaixaKmCliente {
  tabelaId: string;
  tabelaNome: string;
  tipoVeiculo: string;
  cliente: string;
  kmInicial: number;
  kmFinal: number;
  valorFixo: number;
  valorKm: number;
  valorMinimo: number;
  origem: "tabela" | "faixa_jsonb" | "universal";
}

export interface ResultadoFaixaKm {
  faixa: FaixaKmCliente | null;
  valorSugerido: number;
  detalhe: string;
}

const N = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const normalizar = (s: unknown) => String(s ?? "").trim().toUpperCase();

interface FaixaJsonb {
  kmIni?: number;
  kmFim?: number;
  valorBase?: number;
  adicionalValor?: number;
  tipoVeiculo?: string;
  valorFixo?: number;
  ativo?: boolean;
}

function faixaJsonbCorrespondente(
  faixas: unknown,
  km: number,
  tipoVeiculo: string,
): FaixaJsonb | null {
  if (!Array.isArray(faixas)) return null;
  const candidatas = (faixas as FaixaJsonb[]).filter((f) => {
    if (!f || typeof f !== "object") return false;
    if (f.ativo === false) return false;
    const ini = N(f.kmIni);
    const fim = f.kmFim == null ? Number.MAX_SAFE_INTEGER : N(f.kmFim);
    const dentro = km >= ini && km <= fim;
    if (!dentro) return false;
    if (f.tipoVeiculo && tipoVeiculo) {
      return normalizar(f.tipoVeiculo) === normalizar(tipoVeiculo);
    }
    return true;
  });
  if (candidatas.length === 0) return null;
  // Faixa mais específica (menor intervalo) vence.
  candidatas.sort((a, b) => (N(a.kmFim) - N(a.kmIni)) - (N(b.kmFim) - N(b.kmIni)));
  return candidatas[0];
}

/**
 * Busca a faixa de KM aplicável para o cliente/veículo.
 * km: KM total previsto da rota.
 */
export async function resolverFaixaKmCliente(params: {
  clienteId?: string | null;
  clienteNome?: string | null;
  tipoVeiculo?: string | null;
  km: number;
}): Promise<FaixaKmCliente | null> {
  const km = Math.max(0, N(params.km));
  const tipoVeiculo = String(params.tipoVeiculo || "").trim();

  let query = supabase
    .from("tabelas_valores")
    .select("id, nome, cliente, universal, tipo_veiculo, km_inicial, km_final, valor_base, valor_km, valor_minimo, faixas, status, ativo")
    .eq("ativo", true)
    .lte("km_inicial", km)
    .gte("km_final", km)
    .order("universal", { ascending: true })
    .limit(50);

  if (tipoVeiculo) query = query.ilike("tipo_veiculo", tipoVeiculo);

  const { data, error } = await query;
  if (error || !data || data.length === 0) return null;

  // Prioriza tabela específica do cliente (uuid ou nome) sobre universal.
  const clienteId = params.clienteId || "";
  const clienteNome = normalizar(params.clienteNome);
  const especificas = data.filter((t) => {
    if (t.universal) return false;
    const alvo = normalizar(t.cliente);
    if (!alvo) return false;
    return (
      (clienteId && alvo === normalizar(clienteId)) ||
      (clienteNome && alvo === clienteNome)
    );
  });
  const row = especificas[0] || data.find((t) => t.universal) || data[0];

  const faixaJson = faixaJsonbCorrespondente(row.faixas, km, tipoVeiculo);
  if (faixaJson) {
    return {
      tabelaId: row.id,
      tabelaNome: row.nome,
      tipoVeiculo: faixaJson.tipoVeiculo || row.tipo_veiculo || tipoVeiculo,
      cliente: row.cliente || "",
      kmInicial: N(faixaJson.kmIni),
      kmFinal: faixaJson.kmFim == null ? Number.MAX_SAFE_INTEGER : N(faixaJson.kmFim),
      valorFixo: N(faixaJson.valorFixo ?? faixaJson.valorBase),
      valorKm: 0,
      valorMinimo: N(row.valor_minimo),
      origem: "faixa_jsonb",
    };
  }

  return {
    tabelaId: row.id,
    tabelaNome: row.nome,
    tipoVeiculo: row.tipo_veiculo || tipoVeiculo,
    cliente: row.cliente || "",
    kmInicial: N(row.km_inicial),
    kmFinal: N(row.km_final),
    valorFixo: N(row.valor_base),
    valorKm: N(row.valor_km),
    valorMinimo: N(row.valor_minimo),
    origem: especificas[0] ? "tabela" : "universal",
  };
}

/**
 * Calcula o faturamento sugerido do cliente com base na faixa.
 * Regra: usa valor fixo quando presente; senão valor_km × km; respeita o mínimo.
 */
export function calcularFaturamentoClientePorKm(
  faixa: FaixaKmCliente | null,
  km: number,
): ResultadoFaixaKm {
  const kmv = Math.max(0, N(km));
  if (!faixa) {
    return { faixa: null, valorSugerido: 0, detalhe: "Nenhuma faixa de KM encontrada." };
  }
  const porKm = faixa.valorKm > 0 ? faixa.valorKm * kmv : 0;
  const bruto = faixa.valorFixo > 0 ? faixa.valorFixo : porKm;
  const valorSugerido = Math.max(bruto, faixa.valorMinimo);
  const detalhe = faixa.valorFixo > 0
    ? `Faixa ${faixa.kmInicial}–${faixa.kmFinal === Number.MAX_SAFE_INTEGER ? "∞" : faixa.kmFinal} km · valor fixo R$ ${faixa.valorFixo.toFixed(2)}`
    : `Faixa ${faixa.kmInicial}–${faixa.kmFinal === Number.MAX_SAFE_INTEGER ? "∞" : faixa.kmFinal} km · R$ ${faixa.valorKm.toFixed(2)}/km`;
  return { faixa, valorSugerido, detalhe };
}

/**
 * Atalho: resolve faixa + calcula em uma chamada.
 */
export async function faturamentoClientePorKm(params: {
  clienteId?: string | null;
  clienteNome?: string | null;
  tipoVeiculo?: string | null;
  km: number;
}): Promise<ResultadoFaixaKm> {
  const faixa = await resolverFaixaKmCliente(params);
  return calcularFaturamentoClientePorKm(faixa, params.km);
}
