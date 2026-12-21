// ═══════════════════════════════════════════════════════════════════════════════
// Leituras pontuais de composição financeira por alocação (somente leitura).
// Usado pelo modal "Detalhe do valor faturado" para normalizar registros legados
// a partir da fonte operacional (alocacoes_escala) sem gravar nada.
// ═══════════════════════════════════════════════════════════════════════════════

import { supabase } from "@/lib/supabase";
import {
  comporAlocacaoCliente,
  comporAlocacaoPrestador,
  resolverIdentificadorConexao,
  type AlocacaoFinanceiraLike,
  type ComposicaoFinanceira,
  type IdentificadorConexao,
} from "./composicaoFinanceiraCanonica";

const COLUNAS_ALOCACAO_FINANCEIRA =
  "id, codigo_alocacao, data_escala, ordem_servico_id, prestador_id, cliente_id, " +
  "valor_frete, valor_repasse, valor_pedagio, pedagio_cobrar_excedente, valor_combustivel, " +
  "valor_ajudante, diarias_adicionais, valor_diaria, valor_segunda_saida, valor_terceira_saida, " +
  "valor_saida_adicional, valor_adicional, valor_desconto, valor_desconto_prestador, " +
  "valor_reembolso_outros, reversa_valor_cliente, reversa_valor_prestador, km_realizados, " +
  "km_rodados, metadata";

export async function buscarAlocacaoFinanceiraRaw(
  alocacaoId: string
): Promise<(AlocacaoFinanceiraLike & { id: string; ordem_servico_id?: string | null }) | null> {
  if (!alocacaoId) return null;
  try {
    const { data, error } = await supabase
      .from("alocacoes_escala")
      .select(COLUNAS_ALOCACAO_FINANCEIRA)
      .eq("id", alocacaoId)
      .maybeSingle();
    if (error || !data) return null;
    return data as unknown as AlocacaoFinanceiraLike & { id: string; ordem_servico_id?: string | null };
  } catch {
    return null;
  }
}

export async function buscarComposicaoOperacaoAlocacao(alocacaoId: string): Promise<{
  cliente: ComposicaoFinanceira;
  prestador: ComposicaoFinanceira;
} | null> {
  const raw = await buscarAlocacaoFinanceiraRaw(alocacaoId);
  if (!raw) return null;
  return {
    cliente: comporAlocacaoCliente(raw),
    prestador: comporAlocacaoPrestador(raw),
  };
}

export interface ItemIdentificadorFatura {
  id?: string;
  os_id?: string | null;
  alocacao_id?: string | null;
}

/**
 * Resolve o identificador Conexão (OS oficial ou ALOC) de cada item da fatura,
 * buscando o número da OS e o código da alocação em lote (sem N+1).
 */
export async function buscarIdentificadoresConexaoItens(
  itens: ItemIdentificadorFatura[]
): Promise<Record<string, IdentificadorConexao>> {
  const resultado: Record<string, IdentificadorConexao> = {};
  if (!itens || itens.length === 0) return resultado;

  const alocacaoIds = Array.from(
    new Set(itens.map((i) => (i.alocacao_id || "").trim()).filter(Boolean))
  );
  const osIdsDiretos = itens.map((i) => (i.os_id || "").trim()).filter(Boolean);

  const alocacoesPorId = new Map<string, { codigo_alocacao: string | null; ordem_servico_id: string | null }>();
  if (alocacaoIds.length > 0) {
    const { data, error } = await supabase
      .from("alocacoes_escala")
      .select("id, codigo_alocacao, ordem_servico_id")
      .in("id", alocacaoIds);
    if (!error && data) {
      (data as Array<{ id: string; codigo_alocacao: string | null; ordem_servico_id: string | null }>).forEach(
        (a) => alocacoesPorId.set(a.id, a)
      );
    }
  }

  const osIds = Array.from(
    new Set([
      ...osIdsDiretos,
      ...Array.from(alocacoesPorId.values())
        .map((a) => (a.ordem_servico_id || "").trim())
        .filter(Boolean),
    ])
  );
  const numeroOsPorId = new Map<string, string>();
  if (osIds.length > 0) {
    const { data, error } = await supabase
      .from("ordens_servico")
      .select("id, numero")
      .in("id", osIds);
    if (!error && data) {
      (data as Array<{ id: string; numero: string | null }>).forEach((o) => {
        if (o.id && o.numero) numeroOsPorId.set(o.id, o.numero);
      });
    }
  }

  for (const item of itens) {
    if (!item.id) continue;
    const aloc = item.alocacao_id ? alocacoesPorId.get(item.alocacao_id) : undefined;
    const osId = (item.os_id && item.os_id.trim()) || aloc?.ordem_servico_id || "";
    const numeroOs = osId ? numeroOsPorId.get(osId) || null : null;
    resultado[item.id] = resolverIdentificadorConexao({
      numeroOs,
      codigoAlocacao: aloc?.codigo_alocacao || null,
    });
  }
  return resultado;
}
