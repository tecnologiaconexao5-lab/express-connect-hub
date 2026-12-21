// ═══════════════════════════════════════════════════════════════════════════════
// MARGEM CANÔNICA POR OS / ALOCAÇÃO (PROMPT 2)
// Unifica "Margem (legado)" e "Gestão > Margem por OS" usando o motor canônico
// do Prompt 1 (centavos inteiros) + impostos/taxas explicitados quando existem.
//   Receita       = composição canônica CLIENTE da operação (alocacoes_escala)
//   Custo Real    = composição canônica PRESTADOR (base + adicionais + KM)
//   Deduções      = imposto_valor + seguro_valor de composicao_financeira_os (se houver)
//   Margem Líquida = Receita − Custo Prestador − Deduções
// ═══════════════════════════════════════════════════════════════════════════════

import { supabase } from "@/lib/supabase";
import {
  comporAlocacaoCliente,
  comporAlocacaoPrestador,
  comporRubricas,
  paraCentavos,
  deCentavos,
  resolverIdentificadorConexao,
  type AlocacaoFinanceiraLike,
  type ComposicaoFinanceira,
  type IdentificadorConexao,
} from "./composicaoFinanceiraCanonica";

export interface LinhaMargemCanonica {
  key: string;
  referenciaId: string;
  alocacaoId: string | null;
  osId: string | null;
  osNumero: string;
  codigoAlocacao: string | null;
  identificador: IdentificadorConexao;
  data: string | null;
  tomador: string;
  prestador: string;
  veiculo: string;
  placa: string;
  status: string | null;
  origem: "operacao" | "composicao_legada";
  receita: number;
  custoPrestador: number;
  impostosDeducoes: number;
  margemLiquida: number;
  percentualMargem: number;
  receitaCentavos: number;
  custoPrestadorCentavos: number;
  deducoesCentavos: number;
  margemLiquidaCentavos: number;
  compReceita: ComposicaoFinanceira;
  compPrestador: ComposicaoFinanceira;
  composicaoDivergente: boolean;
  divergencias: string[];
  detalheDeducoes: { imposto: number; seguro: number; outros: number };
}

export interface IndicadoresMargemCanonica {
  receitaTotal: number;
  custoTotal: number;
  deducoesTotal: number;
  margemTotal: number;
  margemMediaPct: number;
  osNegativas: number;
  quantidade: number;
}

interface CompFinanceiraExtra {
  imposto_valor?: number | string | null;
  seguro_valor?: number | string | null;
  outros_custos?: number | string | null;
}

function montarLinha(opts: {
  key: string;
  referenciaId: string;
  alocacaoId: string | null;
  osId: string | null;
  codigoAlocacao: string | null;
  osNumero: string | null;
  data: string | null;
  tomador: string | null;
  prestador: string | null;
  veiculo: string | null;
  placa: string | null;
  status: string | null;
  origem: "operacao" | "composicao_legada";
  compReceita: ComposicaoFinanceira;
  compPrestador: ComposicaoFinanceira;
  imposto: number;
  seguro: number;
  outrosDeducoes?: number;
  divergenciasExtra?: string[];
}): LinhaMargemCanonica {
  const receitaC = opts.compReceita.totalCentavos;
  const custoC = opts.compPrestador.totalCentavos;
  const impostoC = paraCentavos(opts.imposto);
  const segC = paraCentavos(opts.seguro);
  const outrosC = paraCentavos(opts.outrosDeducoes);
  const deducoesC = impostoC + segC + outrosC;
  const margemC = receitaC - custoC - deducoesC;
  const pct = receitaC > 0 ? (margemC / receitaC) * 100 : 0;
  const identificador = resolverIdentificadorConexao({
    numeroOs: opts.osNumero,
    codigoAlocacao: opts.codigoAlocacao,
  });
  const divergencias = [
    ...(opts.compReceita.divergente ? opts.compReceita.motivosDivergencia : []),
    ...(opts.compPrestador.divergente ? opts.compPrestador.motivosDivergencia : []),
    ...(opts.divergenciasExtra || []),
  ];
  return {
    key: opts.key,
    referenciaId: opts.referenciaId,
    alocacaoId: opts.alocacaoId,
    osId: opts.osId,
    osNumero: identificador.principal,
    codigoAlocacao: opts.codigoAlocacao,
    identificador,
    data: opts.data,
    tomador: opts.tomador || "—",
    prestador: opts.prestador || "—",
    veiculo: opts.veiculo || "",
    placa: opts.placa || "",
    status: opts.status,
    origem: opts.origem,
    receita: deCentavos(receitaC),
    custoPrestador: deCentavos(custoC),
    impostosDeducoes: deCentavos(deducoesC),
    margemLiquida: deCentavos(margemC),
    percentualMargem: Number.isFinite(pct) ? Math.round(pct * 100) / 100 : 0,
    receitaCentavos: receitaC,
    custoPrestadorCentavos: custoC,
    deducoesCentavos: deducoesC,
    margemLiquidaCentavos: margemC,
    compReceita: opts.compReceita,
    compPrestador: opts.compPrestador,
    composicaoDivergente: divergencias.length > 0,
    divergencias,
    detalheDeducoes: {
      imposto: deCentavos(impostoC),
      seguro: deCentavos(segC),
      outros: deCentavos(outrosC),
    },
  };
}

/** Calcula a linha canônica a partir de uma alocação financeira + deduções explícitas. */
export function calcularLinhaMargemAlocacao(input: {
  alocacao: AlocacaoFinanceiraLike & { id?: string; ordem_servico_id?: string | null; data_escala?: string | null; veiculo?: string | null; placa?: string | null; status?: string | null; tipo_veiculo?: string | null };
  clienteNome?: string | null;
  prestadorNome?: string | null;
  osNumero?: string | null;
  imposto?: number;
  seguro?: number;
  divergenciasExtra?: string[];
}): LinhaMargemCanonica {
  const a = input.alocacao;
  const compReceita = comporAlocacaoCliente(a);
  const compPrestador = comporAlocacaoPrestador(a);
  const dataIso = a.data_escala ? String(a.data_escala).slice(0, 10) : null;
  return montarLinha({
    key: String(a.id || ""),
    referenciaId: String(a.id || ""),
    alocacaoId: a.id || null,
    osId: a.ordem_servico_id || null,
    codigoAlocacao: a.codigo_alocacao || null,
    osNumero: input.osNumero || null,
    data: dataIso,
    tomador: input.clienteNome || null,
    prestador: input.prestadorNome || null,
    veiculo: a.tipo_veiculo || a.veiculo || null,
    placa: a.placa || null,
    status: a.status || null,
    origem: "operacao",
    compReceita,
    compPrestador,
    imposto: input.imposto || 0,
    seguro: input.seguro || 0,
    divergenciasExtra: input.divergenciasExtra,
  });
}

/** Fallback para linhas legadas de composicao_financeira_os sem alocação correspondente. */
export function calcularLinhaMargemComposicaoLegada(input: {
  composicao: CompFinanceiraExtra & {
    id: string;
    os_id?: string | null;
    cliente_id?: string | null;
    valor_cliente?: number | string | null;
    valor_prestador?: number | string | null;
    pedagio_valor?: number | string | null;
    margem_liquida?: number | string | null;
    created_at?: string | null;
  };
  clienteNome?: string | null;
  prestadorNome?: string | null;
  osNumero?: string | null;
}): LinhaMargemCanonica {
  const c = input.composicao;
  const receita = Number(c.valor_cliente) || 0;
  const valorPrest = Number(c.valor_prestador) || 0;
  const pedagio = Number(c.pedagio_valor) || 0;
  const outros = Number(c.outros_custos) || 0;
  const custoTotal = valorPrest + pedagio + outros;

  const compReceita = comporRubricas(
    { freteBase: receita },
    { totalInformado: receita }
  );
  const compPrestador = comporRubricas(
    {
      freteBase: valorPrest,
      pedagio,
      outrosAdicionais: outros,
    },
    { totalInformado: custoTotal }
  );
  return montarLinha({
    key: `comp-${c.id}`,
    referenciaId: c.id,
    alocacaoId: null,
    osId: c.os_id || null,
    codigoAlocacao: null,
    osNumero: input.osNumero || null,
    data: c.created_at ? String(c.created_at).slice(0, 10) : null,
    tomador: input.clienteNome || null,
    prestador: input.prestadorNome || null,
    veiculo: null,
    placa: null,
    status: "legado",
    origem: "composicao_legada",
    compReceita,
    compPrestador,
    imposto: Number(c.imposto_valor) || 0,
    seguro: Number(c.seguro_valor) || 0,
  });
}

export function calcularIndicadoresMargemCanonica(linhas: LinhaMargemCanonica[]): IndicadoresMargemCanonica {
  const receitaC = linhas.reduce((s, l) => s + l.receitaCentavos, 0);
  const custoC = linhas.reduce((s, l) => s + l.custoPrestadorCentavos, 0);
  const deducoesC = linhas.reduce((s, l) => s + l.deducoesCentavos, 0);
  const margemC = receitaC - custoC - deducoesC;
  return {
    receitaTotal: deCentavos(receitaC),
    custoTotal: deCentavos(custoC),
    deducoesTotal: deCentavos(deducoesC),
    margemTotal: deCentavos(margemC),
    margemMediaPct: receitaC > 0 ? Math.round(((margemC / receitaC) * 100) * 100) / 100 : 0,
    osNegativas: linhas.filter((l) => l.margemLiquidaCentavos < 0).length,
    quantidade: linhas.length,
  };
}

/** Filtra linhas pelo ano (data da operação ou criação no fallback). */
export function filtrarLinhasMargemPorAno<T extends { data: string | null }>(
  linhas: T[],
  ano?: number | null
): T[] {
  if (!ano) return linhas;
  const prefixo = `${ano}-`;
  return linhas.filter((l) => !!l.data && String(l.data).startsWith(prefixo));
}

const COLUNAS_ALOCACAO =
  "id, codigo_alocacao, data_escala, ordem_servico_id, prestador_id, cliente_id, status, " +
  "tipo_veiculo, placa, valor_frete, valor_repasse, valor_pedagio, pedagio_cobrar_excedente, " +
  "valor_combustivel, valor_ajudante, diarias_adicionais, valor_diaria, valor_segunda_saida, " +
  "valor_terceira_saida, valor_saida_adicional, valor_adicional, valor_desconto, valor_desconto_prestador, " +
  "valor_reembolso_outros, reversa_valor_cliente, reversa_valor_prestador, km_realizados, km_rodados, metadata";

export async function carregarMargensCanonicas(ano?: number): Promise<LinhaMargemCanonica[]> {
  const [alocRes, compRes, cliRes, prestRes, osRes] = await Promise.all([
    supabase.from("alocacoes_escala").select(COLUNAS_ALOCACAO),
    supabase.from("composicao_financeira_os").select(
      "id, os_id, cliente_id, prestador_id, valor_cliente, valor_prestador, imposto_valor, seguro_valor, pedagio_valor, outros_custos, margem_liquida, created_at"
    ),
    supabase.from("clientes").select("id, nome_fantasia, razao_social"),
    supabase.from("prestadores").select("id, nome_completo"),
    supabase.from("ordens_servico").select("id, numero"),
  ]);

  if (alocRes.error) throw alocRes.error;

  const alocacoes = (alocRes.data || []) as Array<AlocacaoFinanceiraLike & Record<string, unknown>>;
  const composicoes = (compRes.data || []) as Array<Record<string, unknown>>;
  const clientes = (cliRes.data || []) as Array<{ id: string; nome_fantasia?: string | null; razao_social?: string | null }>;
  const prestadores = (prestRes.data || []) as Array<{ id: string; nome_completo?: string | null }>;
  const ordens = (osRes.data || []) as Array<{ id: string; numero?: string | null }>;

  const clienteNome = new Map<string, string>();
  clientes.forEach((c) => clienteNome.set(c.id, c.nome_fantasia || c.razao_social || ""));
  const prestadorNome = new Map<string, string>();
  prestadores.forEach((p) => prestadorNome.set(p.id, p.nome_completo || ""));
  const osNumero = new Map<string, string>();
  ordens.forEach((o) => { if (o.id && o.numero) osNumero.set(o.id, o.numero); });
  const compPorId = new Map<string, Record<string, unknown>>();
  composicoes.forEach((c) => { if (c.os_id) compPorId.set(String(c.os_id), c); });

  const linhas: LinhaMargemCanonica[] = [];
  const idsAlocacao = new Set<string>();

  alocacoes.forEach((a) => {
    const id = String(a.id || "");
    if (!id) return;
    const status = String(a.status || "").toLowerCase();
    if (status === "cancelada" || status === "cancelado") return;
    const temValor = (Number(a.valor_frete) || 0) > 0 || (Number(a.valor_repasse) || 0) > 0;
    if (!temValor) return;
    idsAlocacao.add(id);

    const comp = compPorId.get(id) || (a.ordem_servico_id ? compPorId.get(String(a.ordem_servico_id)) : undefined);
    const osId = (a.ordem_servico_id as string) || null;
    const linha = calcularLinhaMargemAlocacao({
      alocacao: {
        ...a,
        id,
        ordem_servico_id: osId,
        data_escala: (a.data_escala as string) || null,
        veiculo: (a.tipo_veiculo as string) || null,
        placa: (a.placa as string) || null,
        status: (a.status as string) || null,
      },
      clienteNome: a.cliente_id ? clienteNome.get(String(a.cliente_id)) || null : null,
      prestadorNome: a.prestador_id ? prestadorNome.get(String(a.prestador_id)) || null : null,
      osNumero: osId ? osNumero.get(osId) || null : null,
      imposto: comp ? Number(comp.imposto_valor) || 0 : 0,
      seguro: comp ? Number(comp.seguro_valor) || 0 : 0,
    });
    linhas.push(linha);
  });

  // Fallback: composições legadas de OS sem alocação correspondente (não duplica).
  composicoes.forEach((c) => {
    const osId = c.os_id ? String(c.os_id) : "";
    if (!osId || idsAlocacao.has(osId)) return;
    if ((Number(c.valor_cliente) || 0) <= 0) return;
    const linha = calcularLinhaMargemComposicaoLegada({
      composicao: {
        id: String(c.id),
        os_id: osId,
        cliente_id: (c.cliente_id as string) || null,
        valor_cliente: c.valor_cliente as number,
        valor_prestador: c.valor_prestador as number,
        imposto_valor: c.imposto_valor as number,
        seguro_valor: c.seguro_valor as number,
        pedagio_valor: c.pedagio_valor as number,
        outros_custos: c.outros_custos as number,
        margem_liquida: c.margem_liquida as number,
        created_at: (c.created_at as string) || null,
      },
      clienteNome: c.cliente_id ? clienteNome.get(String(c.cliente_id)) || null : null,
      prestadorNome: c.prestador_id ? prestadorNome.get(String(c.prestador_id)) || null : null,
      osNumero: osNumero.get(osId) || null,
    });
    linhas.push(linha);
  });

  const filtradas = filtrarLinhasMargemPorAno(linhas, ano);
  return filtradas.sort((a, b) => String(b.data || "").localeCompare(String(a.data || "")));
}
