// ============================================================
// CONDIÇÃO DE PAGAMENTO AO PRESTADOR
// Fonte única das opções exibidas no formulário, na visualização da OS
// e no texto do WhatsApp. Mantém compatibilidade com as colunas oficiais
// `condicao_repasse_prestador` (avista/faturado) + `periodo_repasse`.
// ============================================================

export type CondicaoPagamentoPrestadorCodigo =
  | "avista"
  | "semanal"
  | "quinzenal"
  | "faturado_15"
  | "faturado_30";

export type CondicaoRepassePrestador = "avista" | "faturado";

export interface OpcaoCondicaoPagamentoPrestador {
  codigo: CondicaoPagamentoPrestadorCodigo;
  label: string;
  condicaoRepasse: CondicaoRepassePrestador;
  periodo: string;
  dias: number;
  previsaoTexto: string;
}

export const OPCOES_CONDICAO_PAGAMENTO_PRESTADOR: OpcaoCondicaoPagamentoPrestador[] = [
  {
    codigo: "avista",
    label: "À vista / PIX após entrega",
    condicaoRepasse: "avista",
    periodo: "avista",
    dias: 0,
    previsaoTexto: "PIX em até 24h após baixa",
  },
  {
    codigo: "semanal",
    label: "Semanal (toda sexta-feira)",
    condicaoRepasse: "faturado",
    periodo: "semanal",
    dias: 7,
    previsaoTexto: "Semanal — toda sexta-feira",
  },
  {
    codigo: "quinzenal",
    label: "Quinzenal (dias 15 e 30)",
    condicaoRepasse: "faturado",
    periodo: "quinzenal",
    dias: 15,
    previsaoTexto: "Quinzenal — dias 15 e 30",
  },
  {
    codigo: "faturado_15",
    label: "Faturado 15 dias",
    condicaoRepasse: "faturado",
    periodo: "d15",
    dias: 15,
    previsaoTexto: "15 dias após a emissão",
  },
  {
    codigo: "faturado_30",
    label: "Faturado 30 dias",
    condicaoRepasse: "faturado",
    periodo: "d30",
    dias: 30,
    previsaoTexto: "30 dias após a emissão",
  },
];

const POR_CODIGO = new Map<string, OpcaoCondicaoPagamentoPrestador>(
  OPCOES_CONDICAO_PAGAMENTO_PRESTADOR.map((o) => [o.codigo, o]),
);

/** Normaliza textos legados ("À vista", "Faturado 30 dias", etc.) para o código. */
export function codigoCondicaoPagamento(valor?: string | null): CondicaoPagamentoPrestadorCodigo | null {
  const t = String(valor || "").trim().toLowerCase();
  if (!t) return null;
  if (POR_CODIGO.has(t)) return t as CondicaoPagamentoPrestadorCodigo;
  if (/à vista|a vista|avista|pix/.test(t)) return "avista";
  if (/semanal|sexta/.test(t)) return "semanal";
  if (/quinzenal/.test(t)) return "quinzenal";
  if (/15/.test(t)) return "faturado_15";
  if (/30|mensal/.test(t)) return "faturado_30";
  return null;
}

/** Deriva o código granular a partir das colunas normalizadas da OS. */
export function codigoDeCondicaoRepasse(
  condicao?: string | null,
  periodo?: string | null,
): CondicaoPagamentoPrestadorCodigo {
  const c = String(condicao || "").trim().toLowerCase();
  const p = String(periodo || "").trim().toLowerCase();
  if (c === "avista" || p === "avista") return "avista";
  if (p === "semanal" || p === "d7") return "semanal";
  if (p === "quinzenal") return "quinzenal";
  if (p === "d15") return "faturado_15";
  if (p === "d30") return "faturado_30";
  const dias = p.match(/d(\d{1,3})/);
  if (dias) {
    const n = Number(dias[1]);
    if (n <= 7) return "semanal";
    if (n <= 15) return "faturado_15";
  }
  return "faturado_30";
}

export function obterOpcaoCondicaoPagamento(
  codigo?: string | null,
): OpcaoCondicaoPagamentoPrestador {
  const normalizado = codigoCondicaoPagamento(codigo);
  return POR_CODIGO.get(normalizado || "avista") || OPCOES_CONDICAO_PAGAMENTO_PRESTADOR[0];
}

/** Rótulo humano da condição (aceita código ou texto legado). */
export function rotuloCondicaoPagamento(valor?: string | null): string {
  const t = String(valor || "").trim();
  if (!t) return "";
  const codigo = codigoCondicaoPagamento(t);
  if (codigo) return obterOpcaoCondicaoPagamento(codigo).label;
  // Texto livre (ex.: legado "Faturado / Por período") — mantém como está.
  return t;
}

export interface DadosCondicaoPagamento {
  condicaoPagamentoPrestador?: string | null;
  cargaCondicao?: string | null;
  condicaoRepassePrestador?: string | null;
  periodoRepasse?: string | null;
  previsaoPagamentoPrestador?: string | null;
  cargaPrevisao?: string | null;
  dataPrevisaoRepasse?: string | null;
}

export interface CondicaoPagamentoResolvida {
  codigo: CondicaoPagamentoPrestadorCodigo;
  label: string;
  previsao: string;
}

const formatarDataCurta = (iso?: string | null): string => {
  const valor = String(iso || "");
  if (!/^\d{4}-\d{2}-\d{2}/.test(valor)) return "";
  const [ano, mes, dia] = valor.slice(0, 10).split("-");
  return `${dia}/${mes}/${ano}`;
};

/**
 * Resolve a condição + previsão para exibição/WhatsApp, priorizando o valor
 * granular persistido na OS (`condicaoPagamentoPrestador` / `carga`).
 */
export function resolverCondicaoPagamento(dados: DadosCondicaoPagamento): CondicaoPagamentoResolvida {
  const codigo =
    codigoCondicaoPagamento(dados.condicaoPagamentoPrestador) ||
    codigoCondicaoPagamento(dados.cargaCondicao) ||
    codigoDeCondicaoRepasse(dados.condicaoRepassePrestador, dados.periodoRepasse);
  const opcao = obterOpcaoCondicaoPagamento(codigo);
  const previsaoLivre = String(
    dados.previsaoPagamentoPrestador || dados.cargaPrevisao || "",
  ).trim();
  const dataPrev = formatarDataCurta(dados.dataPrevisaoRepasse);
  const base = previsaoLivre || opcao.previsaoTexto;
  const previsao = dataPrev && !/pix|24h/i.test(base) ? `${base} (prev. ${dataPrev})` : base;
  return { codigo, label: opcao.label, previsao };
}
