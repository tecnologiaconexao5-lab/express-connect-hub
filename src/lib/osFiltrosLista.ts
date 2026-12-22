/**
 * Regras puras da listagem de Ordens de Serviço:
 *  - status reais de execução / alocação ativa;
 *  - período (Hoje/Ontem/Últimos 7 dias/Todas/custom) considerando data,
 *    data_programada, created_at (America/Sao_Paulo) e alocacoes_escala.data_escala;
 *  - KPI oficial sem teto fixo;
 *  - busca livre sanitizada (zero 400 no PostgREST) com 4 últimos dígitos.
 */

export type KpiExecutivoKey = "total" | "analise" | "andamento" | "sla" | "finalizadas_hoje" | "canceladas";

export const STATUS_ENCERRADOS_OS = ["finalizada", "cancelada"];

export const STATUS_ANALISE_KPI = ["em_analise", "pendente"];
export const STATUS_CANCELADAS_KPI = ["cancelada", "cancelado"];
export const STATUS_SLA_PENDENTE_KPI = [
  "pendente",
  "aguardando_programacao",
  "enviado",
  "em_analise",
];

/** Status de execução reais (banco + App + variações legadas). */
export const STATUS_EM_ANDAMENTO_OS = [
  "alocado",
  "em_andamento",
  "em_rota",
  "em_entrega",
  "em_coleta",
  "carregando",
  "em_execucao",
  "em_transito",
  "saiu_rota",
  "iniciada",
  "coleta",
  "aceita",
  "confirmada",
  "chegou",
  "em_deslocamento",
  "em_servico",
];

/**
 * Status de alocação considerados "em andamento" (ativa, ainda não encerrada).
 * Inclui aguardando_aceite/planejada: a operação foi despachada e está em fluxo.
 */
export const STATUS_ALOCACAO_EM_ANDAMENTO = [
  "aguardando_aceite",
  "planejada",
  "aceita",
  "aceito",
  "confirmada",
  "em_rota",
  "chegou",
  "carregando",
  "em_execucao",
  "em_transito",
  "saiu_rota",
  "coleta",
  "em_entrega",
  "em_coleta",
  "iniciada",
  "ocorrencia",
  "em_deslocamento",
  "em_servico",
];

const STATUS_ALOCACAO_ENCERRADA = ["concluida", "finalizada", "finalizado", "cancelada", "recusada"];

export function statusEmAndamentoOS(status: string | null | undefined): boolean {
  return STATUS_EM_ANDAMENTO_OS.includes(String(status || "").toLowerCase().trim());
}

export function statusAlocacaoEmAndamento(status: string | null | undefined): boolean {
  const s = String(status || "").toLowerCase().trim();
  if (!s) return false;
  if (STATUS_ALOCACAO_ENCERRADA.includes(s)) return false;
  return STATUS_ALOCACAO_EM_ANDAMENTO.includes(s);
}

export function dataSP(valor?: string | null): string {
  if (!valor) return "";
  const s = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export function dataISOmenosDias(iso: string, dias: number): string {
  const [y, m, d] = String(iso || "").split("-").map((n) => Number(n));
  if (!y || !m || !d) return iso;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - dias);
  return dt.toISOString().slice(0, 10);
}

export function formatarDataBRCurta(iso?: string | null): string {
  const d = String(iso || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return "—";
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
}

/**
 * Sanitiza o termo para uso seguro no PostgREST `.or(...)` / `.ilike(...)`:
 * remove vírgula, parênteses, aspas, %, _, *, barra e colchetes (que quebram
 * a gramática do filtro ou viram wildcard), preserva letras/acentos/números/hífen.
 */
export function sanitizarTermoBuscaOS(termo: string | null | undefined): string {
  return String(termo ?? "")
    .replace(/[,()"'`%_*\\[\]{}<>|;:]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

export interface CondicoesBuscaOSInput {
  termo: string;
  clienteIds?: string[];
  prestadorIds?: string[];
  osIdsPorAlocacao?: string[];
  osIdsPorRoteiro?: string[];
  osIdsPorEndereco?: string[];
}

/**
 * Monta as condições do `.or(...)` da busca livre SEM colunas inexistentes
 * (a antiga `veiculo_placa` causava 400 Bad Request; a coluna real é
 * `placa_alocada` + `veiculo`).
 */
export function montarCondicoesBuscaOS(input: CondicoesBuscaOSInput): string[] {
  const termo = sanitizarTermoBuscaOS(input.termo);
  if (!termo) return [];
  const parts: string[] = [
    `numero.ilike.%${termo}%`,
    `placa_alocada.ilike.%${termo}%`,
    `veiculo.ilike.%${termo}%`,
  ];
  const digitos = termo.replace(/\D/g, "");
  if (digitos && digitos !== termo) parts.push(`numero.ilike.%${digitos}%`);

  const ids = (lista?: string[]) =>
    Array.from(new Set((lista || []).map((v) => String(v || "").trim()).filter(Boolean)));

  const clientes = ids(input.clienteIds);
  if (clientes.length > 0) {
    parts.push(`cliente.in.(${clientes.join(",")})`);
    parts.push(`cliente_id.in.(${clientes.join(",")})`);
  }
  const prestadores = ids(input.prestadorIds);
  if (prestadores.length > 0) {
    parts.push(`prestador.in.(${prestadores.join(",")})`);
    parts.push(`prestador_id.in.(${prestadores.join(",")})`);
  }
  const osIds = ids([
    ...(input.osIdsPorAlocacao || []),
    ...(input.osIdsPorRoteiro || []),
    ...(input.osIdsPorEndereco || []),
  ]);
  if (osIds.length > 0) parts.push(`id.in.(${osIds.join(",")})`);
  return parts;
}

export interface PeriodoOSOptions {
  periodo: string;
  hoje: string;
  dataInicio?: string;
  dataFim?: string;
  osIdsPorAlocacao?: string[];
}

export function intervaloPeriodoOS(opts: PeriodoOSOptions): { de: string | null; ate: string | null } {
  const hoje = opts.hoje;
  switch (opts.periodo) {
    case "hoje":
      return { de: hoje, ate: hoje };
    case "ontem": {
      const ontem = dataISOmenosDias(hoje, 1);
      return { de: ontem, ate: ontem };
    }
    case "semana":
      return { de: dataISOmenosDias(hoje, 6), ate: hoje };
    case "mes":
      return { de: `${hoje.slice(0, 7)}-01`, ate: null };
    case "personalizado": {
      const de = /^\d{4}-\d{2}-\d{2}$/.test(opts.dataInicio || "") ? opts.dataInicio! : null;
      const ate = /^\d{4}-\d{2}-\d{2}$/.test(opts.dataFim || "") ? opts.dataFim! : null;
      return { de, ate };
    }
    case "todos":
    case "todas":
    default:
      return { de: null, ate: null };
  }
}

/**
 * Condições de período para o backend (`.or(...)`). A regra inclui:
 *  data, data_programada, created_at (timestamp local SP) e alocacoes.data_escala.
 */
export function montarCondicoesPeriodoOS(opts: PeriodoOSOptions): string[] | null {
  if (opts.periodo === "todos" || opts.periodo === "todas") return null;
  const { de, ate } = intervaloPeriodoOS(opts);
  if (!de && !ate) return null;
  const parts: string[] = [];
  const addRange = (coluna: string, timestamp = false) => {
    const deTxt = de ? (timestamp ? `${de}T00:00:00` : de) : null;
    const ateTxt = ate ? (timestamp ? `${ate}T23:59:59.999` : ate) : null;
    if (deTxt && ateTxt) parts.push(`and(${coluna}.gte.${deTxt},${coluna}.lte.${ateTxt})`);
    else if (deTxt) parts.push(`${coluna}.gte.${deTxt}`);
    else if (ateTxt) parts.push(`${coluna}.lte.${ateTxt}`);
  };
  addRange("data");
  addRange("data_programada");
  addRange("created_at", true);

  const ids = Array.from(new Set((opts.osIdsPorAlocacao || []).map((v) => String(v || "").trim()).filter(Boolean)));
  if (ids.length > 0) parts.push(`id.in.(${ids.join(",")})`);
  return parts.length > 0 ? parts : null;
}

export function linhaNoPeriodo(
  linha: { data?: string | null; data_programada?: string | null; created_at?: string | null },
  alocDatas: string[],
  opts: PeriodoOSOptions,
): boolean {
  if (opts.periodo === "todos" || opts.periodo === "todas") return true;
  const { de, ate } = intervaloPeriodoOS(opts);
  if (!de && !ate) return true;
  const datas = [
    dataSP(linha.data),
    dataSP(linha.data_programada),
    dataSP(linha.created_at),
    ...alocDatas.map((d) => dataSP(d)),
  ].filter(Boolean);
  if (datas.length === 0) return false;
  return datas.some((d) => (!de || d >= de) && (!ate || d <= ate));
}

export function ehOSAbertaDeDiaAnterior(
  linha: { status?: string | null; data?: string | null; data_programada?: string | null; created_at?: string | null },
  hoje: string,
): boolean {
  const status = String(linha.status || "").toLowerCase().trim();
  if (status === "finalizada" || status === "cancelada") return false;
  const ref = dataSP(linha.data_programada) || dataSP(linha.data) || dataSP(linha.created_at);
  if (!ref) return false;
  return ref < hoje;
}

export function rotuloPeriodoAtivo(
  periodo: string,
  hoje: string,
  dataInicio?: string,
  dataFim?: string,
): string {
  switch (periodo) {
    case "hoje":
      return `Hoje (${formatarDataBRCurta(hoje)})`;
    case "ontem":
      return `Ontem (${formatarDataBRCurta(dataISOmenosDias(hoje, 1))})`;
    case "semana":
      return `Últimos 7 dias (${formatarDataBRCurta(dataISOmenosDias(hoje, 6))} a ${formatarDataBRCurta(hoje)})`;
    case "mes":
      return `Este mês (${formatarDataBRCurta(`${hoje.slice(0, 7)}-01`)} a ${formatarDataBRCurta(hoje)})`;
    case "personalizado":
      return `Período: ${dataInicio ? formatarDataBRCurta(dataInicio) : "início"} a ${dataFim ? formatarDataBRCurta(dataFim) : "hoje"}`;
    default:
      return "Todas as datas";
  }
}

export interface LinhaKpiOS {
  id?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  previsao_termino?: string | null;
}

export function calcularKpisOS(input: {
  linhasPeriodo: LinhaKpiOS[];
  todasLinhas?: LinhaKpiOS[];
  osIdsAlocacaoAtiva?: Set<string>;
  hoje: string;
  agoraMs?: number;
}): Record<KpiExecutivoKey, number> {
  const agora = input.agoraMs ?? Date.now();
  const ativos = input.osIdsAlocacaoAtiva || new Set<string>();
  const counts: Record<KpiExecutivoKey, number> = {
    total: 0,
    analise: 0,
    andamento: 0,
    sla: 0,
    finalizadas_hoje: 0,
    canceladas: 0,
  };
  counts.total = input.linhasPeriodo.length;
  for (const linha of input.linhasPeriodo) {
    const status = String(linha.status || "").toLowerCase().trim();
    if (STATUS_ANALISE_KPI.includes(status)) counts.analise += 1;
    if (STATUS_CANCELADAS_KPI.includes(status)) counts.canceladas += 1;
    if (statusEmAndamentoOS(status) || (linha.id && ativos.has(String(linha.id)))) counts.andamento += 1;
    const encerrada = status === "finalizada" || status === "cancelada";
    const atrasada = !encerrada && !!linha.previsao_termino &&
      new Date(linha.previsao_termino).getTime() < agora;
    const criadaMs = linha.created_at ? new Date(linha.created_at).getTime() : NaN;
    const riscoPendente =
      STATUS_SLA_PENDENTE_KPI.includes(status) &&
      Number.isFinite(criadaMs) &&
      agora - criadaMs >= 2 * 60 * 60 * 1000;
    if (atrasada || riscoPendente) counts.sla += 1;
  }
  const baseFinalizadas = input.todasLinhas || input.linhasPeriodo;
  counts.finalizadas_hoje = baseFinalizadas.filter((l) => {
    const s = String(l.status || "").toLowerCase().trim();
    return s === "finalizada" && dataSP(l.updated_at) === input.hoje;
  }).length;
  return counts;
}

export function montarResumoAbertasAnteriores(
  linhas: LinhaKpiOS[],
  osIdsAlocacaoAtiva: Set<string>,
  hoje: string,
  agoraMs = Date.now(),
): {
  total: number;
  emAnalise: number;
  emAndamento: number;
  riscoSla: number;
  ids: string[];
} {
  let emAnalise = 0;
  let emAndamento = 0;
  let riscoSla = 0;
  const ids: string[] = [];
  for (const linha of linhas) {
    if (!ehOSAbertaDeDiaAnterior(linha, hoje)) continue;
    const status = String(linha.status || "").toLowerCase().trim();
    ids.push(String(linha.id || ""));
    if (STATUS_ANALISE_KPI.includes(status)) emAnalise += 1;
    if (statusEmAndamentoOS(status) || (linha.id && osIdsAlocacaoAtiva.has(String(linha.id)))) emAndamento += 1;
    const atrasada = !!linha.previsao_termino && new Date(linha.previsao_termino).getTime() < agoraMs;
    const criadaMs = linha.created_at ? new Date(linha.created_at).getTime() : NaN;
    const risco =
      STATUS_SLA_PENDENTE_KPI.includes(status) &&
      Number.isFinite(criadaMs) &&
      agoraMs - criadaMs >= 2 * 60 * 60 * 1000;
    if (atrasada || risco) riscoSla += 1;
  }
  return {
    total: ids.length,
    emAnalise,
    emAndamento,
    riscoSla,
    ids: ids.filter(Boolean),
  };
}
