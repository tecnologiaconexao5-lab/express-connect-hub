// F0-F — Fluxo de Caixa: separação PREVISTO (títulos) × REALIZADO (baixas).
// Funções puras e testáveis. Regra central: realizado vem SOMENTE das baixas
// não estornadas; nunca é inferido por status/vencimento nem somado ao previsto.

export type FluxoTipo = "entrada" | "saida";

export interface FluxoPrevisto {
  tipo: FluxoTipo;
  valor: number;
}

export interface FluxoBaixa {
  titulo_tabela: "financeiro_receber" | "financeiro_pagar";
  valor_baixado: number;
  estornada: boolean;
}

export interface FluxoTotais {
  previstoEntrada: number;
  previstoSaida: number;
  realizadoEntrada: number;
  realizadoSaida: number;
  fluxoRealizado: number;
}

/**
 * Calcula os totais de previsto e realizado sem duplicidade.
 * - previsto: soma dos títulos (receber/pagar) — rastreáveis independente de baixa.
 * - realizado: soma das baixas com estornada = false, divididas por titulo_tabela.
 */
const centavos = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

const reais = (c: number): number => Math.round(c) / 100;

export function calcularFluxo(previstos: FluxoPrevisto[], baixas: FluxoBaixa[]): FluxoTotais {
  const previstoEntradaC = previstos
    .filter((i) => i.tipo === "entrada")
    .reduce((acc, i) => acc + centavos(i.valor), 0);
  const previstoSaidaC = previstos
    .filter((i) => i.tipo === "saida")
    .reduce((acc, i) => acc + centavos(i.valor), 0);

  const ativas = baixas.filter((b) => !b.estornada);
  const realizadoEntradaC = ativas
    .filter((b) => b.titulo_tabela === "financeiro_receber")
    .reduce((acc, b) => acc + centavos(b.valor_baixado), 0);
  const realizadoSaidaC = ativas
    .filter((b) => b.titulo_tabela === "financeiro_pagar")
    .reduce((acc, b) => acc + centavos(b.valor_baixado), 0);

  return {
    previstoEntrada: reais(previstoEntradaC),
    previstoSaida: reais(previstoSaidaC),
    realizadoEntrada: reais(realizadoEntradaC),
    realizadoSaida: reais(realizadoSaidaC),
    fluxoRealizado: reais(realizadoEntradaC - realizadoSaidaC),
  };
}

export type PeriodoFluxoAtalho = "mes_atual" | "proximos_30" | "ano" | "personalizado";

export interface PeriodoFluxoResolvido {
  inicio: string;
  fim: string;
}

function isoLocal(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/**
 * Resolve o período do Fluxo de Caixa a partir do atalho selecionado.
 * - mes_atual: 01/MM/AAAA → último dia do mês vigente (padrão)
 * - proximos_30: hoje → hoje + 30 dias
 * - ano: 01/01/AAAA → 31/12/AAAA do ano selecionado
 */
export function resolverPeriodoFluxo(
  atalho: PeriodoFluxoAtalho,
  ano?: number | null,
  hoje: Date = new Date()
): PeriodoFluxoResolvido {
  if (atalho === "proximos_30") {
    const fim = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() + 30);
    return { inicio: isoLocal(hoje), fim: isoLocal(fim) };
  }
  if (atalho === "ano") {
    const a = ano ?? hoje.getFullYear();
    return { inicio: `${a}-01-01`, fim: `${a}-12-31` };
  }
  // mes_atual (padrão)
  const y = hoje.getFullYear();
  const m = hoje.getMonth();
  return {
    inicio: isoLocal(new Date(y, m, 1)),
    fim: isoLocal(new Date(y, m + 1, 0)),
  };
}
