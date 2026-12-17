import { supabase } from "@/lib/supabase";
import { toast } from "sonner";
import type { GeofenceAcao } from "@/lib/acoesPrioritarias";

/* ============================================================
 * ETAPA 2 — Ledger Unificado de Alertas de Geofencing
 * Fonte oficial: operacao_alertas + geofence_autorizacoes
 * Fluxo: App Motorista → f_registrar_evento_geofence / f_solicitar_excecao_geofence
 *        → operacao_alertas → Torre de Controle (aprovar/negar/resolver)
 * ============================================================ */

export const ALERTAS_TABLE = "operacao_alertas";
export const AUTORIZACOES_TABLE = "geofence_autorizacoes";

export type OperacaoAlertaTipo =
  | "baixa_fora_raio"
  | "chegada_fora_raio"
  | "excecao_solicitada"
  | "gps_ausente"
  | "desvio_rota"
  | "atraso_sla"
  | "parada_prolongada";

export type OperacaoAlertaSeveridade = "baixa" | "media" | "alta" | "critica";
export type OperacaoAlertaStatus = "aberto" | "em_tratativa" | "resolvido" | "ignorado";

export type GeofenceAutorizacaoTipo = "chegada_coleta" | "chegada_entrega" | "baixa_entrega";
export type GeofenceAutorizacaoStatus = "solicitada" | "aprovada" | "negada" | "expirada";

export interface OperacaoAlerta {
  id: string;
  tenantId: string | null;
  osId: string | null;
  alocacaoId: string | null;
  paradaId: string | null;
  prestadorId: string | null;
  clienteId: string | null;
  tipo: OperacaoAlertaTipo | string;
  severidade: OperacaoAlertaSeveridade;
  status: OperacaoAlertaStatus;
  titulo: string;
  descricao: string | null;
  latitude: number | null;
  longitude: number | null;
  precisaoMetros: number | null;
  distanciaMetros: number | null;
  raioMetros: number | null;
  autorizacaoId: string | null;
  operadorResponsavel: string | null;
  observacaoTratativa: string | null;
  resolvidoEm: string | null;
  chaveDedup: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  osNumero: string | null;
  prestadorNome: string | null;
  clienteNome: string | null;
}

export interface GeofenceAutorizacao {
  id: string;
  tenantId: string | null;
  osId: string | null;
  alocacaoId: string | null;
  paradaId: string | null;
  prestadorId: string | null;
  tipoEvento: GeofenceAutorizacaoTipo;
  status: GeofenceAutorizacaoStatus;
  latitude: number | null;
  longitude: number | null;
  precisaoMetros: number | null;
  distanciaMetros: number | null;
  raioConfiguradoMetros: number | null;
  justificativaMotorista: string;
  operadorId: string | null;
  operadorNome: string | null;
  parecerTorre: string | null;
  idempotencyKey: string | null;
  solicitadoEm: string;
  respondidoEm: string | null;
  expiraEm: string | null;
  osNumero: string | null;
  prestadorNome: string | null;
  clienteNome: string | null;
}

export const TIPO_ALERTA_LABEL: Record<string, string> = {
  baixa_fora_raio: "Baixa fora do raio",
  chegada_fora_raio: "Chegada fora do raio",
  excecao_solicitada: "Exceção solicitada",
  gps_ausente: "GPS ausente",
  desvio_rota: "Desvio de rota",
  atraso_sla: "Atraso de SLA",
  parada_prolongada: "Parada prolongada",
};

export const SEVERIDADE_LABEL: Record<string, string> = {
  baixa: "Baixa",
  media: "Média",
  alta: "Alta",
  critica: "Crítica",
};

export const STATUS_ALERTA_LABEL: Record<string, string> = {
  aberto: "Aberto",
  em_tratativa: "Em tratativa",
  resolvido: "Resolvido",
  ignorado: "Ignorado",
};

export const TIPO_EVENTO_LABEL: Record<string, string> = {
  chegada_coleta: "Chegada na coleta",
  chegada_entrega: "Chegada na entrega",
  baixa_entrega: "Baixa de entrega",
};

const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const txt = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
};

function mapearAlerta(row: Record<string, unknown>): OperacaoAlerta {
  return {
    id: String(row.id),
    tenantId: txt(row.tenant_id),
    osId: txt(row.os_id),
    alocacaoId: txt(row.alocacao_id),
    paradaId: txt(row.parada_id),
    prestadorId: txt(row.prestador_id),
    clienteId: txt(row.cliente_id),
    tipo: String(row.tipo ?? ""),
    severidade: (String(row.severidade ?? "media") as OperacaoAlertaSeveridade),
    status: (String(row.status ?? "aberto") as OperacaoAlertaStatus),
    titulo: String(row.titulo ?? ""),
    descricao: txt(row.descricao),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    precisaoMetros: num(row.precisao_metros),
    distanciaMetros: num(row.distancia_metros),
    raioMetros: num((row.metadata as Record<string, unknown> | null)?.raio_configurado_metros),
    autorizacaoId: txt(row.autorizacao_id),
    operadorResponsavel: txt(row.operador_responsavel),
    observacaoTratativa: txt(row.observacao_tratativa),
    resolvidoEm: txt(row.resolvido_em),
    chaveDedup: txt(row.chave_dedup),
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    osNumero: null,
    prestadorNome: null,
    clienteNome: null,
  };
}

function mapearAutorizacao(row: Record<string, unknown>): GeofenceAutorizacao {
  return {
    id: String(row.id),
    tenantId: txt(row.tenant_id),
    osId: txt(row.os_id),
    alocacaoId: txt(row.alocacao_id),
    paradaId: txt(row.parada_id),
    prestadorId: txt(row.prestador_id),
    tipoEvento: (String(row.tipo_evento ?? "baixa_entrega") as GeofenceAutorizacaoTipo),
    status: (String(row.status ?? "solicitada") as GeofenceAutorizacaoStatus),
    latitude: num(row.latitude),
    longitude: num(row.longitude),
    precisaoMetros: num(row.precisao_metros),
    distanciaMetros: num(row.distancia_metros),
    raioConfiguradoMetros: num(row.raio_configurado_metros),
    justificativaMotorista: String(row.justificativa_motorista ?? ""),
    operadorId: txt(row.operador_id),
    operadorNome: txt(row.operador_nome),
    parecerTorre: txt(row.parecer_torre),
    idempotencyKey: txt(row.idempotency_key),
    solicitadoEm: String(row.solicitado_em ?? ""),
    respondidoEm: txt(row.respondido_em),
    expiraEm: txt(row.expira_em),
    osNumero: null,
    prestadorNome: null,
    clienteNome: null,
  };
}

async function enriquecer(
  alertas: OperacaoAlerta[],
  autorizacoes: GeofenceAutorizacao[],
): Promise<{ alertas: OperacaoAlerta[]; autorizacoes: GeofenceAutorizacao[] }> {
  const osIds = Array.from(new Set(
    [...alertas.map((a) => a.osId), ...autorizacoes.map((a) => a.osId)].filter(Boolean) as string[],
  ));
  const prestadorIds = Array.from(new Set(
    [...alertas.map((a) => a.prestadorId), ...autorizacoes.map((a) => a.prestadorId)].filter(Boolean) as string[],
  ));

  const [osRes, prestRes, alocRes] = await Promise.all([
    osIds.length > 0
      ? supabase.from("ordens_servico").select("id, numero").in("id", osIds)
      : Promise.resolve({ data: [] as any[] }),
    prestadorIds.length > 0
      ? supabase.from("prestadores").select("id, nome_completo").in("id", prestadorIds)
      : Promise.resolve({ data: [] as any[] }),
    osIds.length > 0
      ? supabase.from("alocacoes_escala").select("ordem_servico_id, cliente_id").in("ordem_servico_id", osIds)
      : Promise.resolve({ data: [] as any[] }),
  ]);

  const osMap = new Map((osRes.data || []).map((o: any) => [o.id, o.numero as string]));
  const prestMap = new Map((prestRes.data || []).map((p: any) => [p.id, p.nome_completo as string]));
  const clientePorOs = new Map(
    (alocRes.data || []).filter((a: any) => a.ordem_servico_id).map((a: any) => [a.ordem_servico_id, a.cliente_id]),
  );

  const clienteIds = Array.from(new Set(
    [
      ...alertas.map((a) => a.clienteId),
      ...autorizacoes.map((a) => a.osId ? clientePorOs.get(a.osId) : null),
      ...alertas.map((a) => (a.osId ? clientePorOs.get(a.osId) : null)),
    ].filter(Boolean) as string[],
  ));

  const clientesRes = clienteIds.length > 0
    ? await supabase.from("clientes").select("id, nome_fantasia, razao_social").in("id", clienteIds)
    : { data: [] as any[] };
  const clienteMap = new Map(
    (clientesRes.data || []).map((c: any) => [c.id, c.nome_fantasia || c.razao_social || null]),
  );

  const resolverCliente = (clienteId: string | null, osId: string | null): string | null => {
    const cid = clienteId || (osId ? (clientePorOs.get(osId) as string | undefined) : undefined);
    return cid ? (clienteMap.get(cid) || null) : null;
  };

  return {
    alertas: alertas.map((a) => ({
      ...a,
      osNumero: a.osId ? (osMap.get(a.osId) || null) : null,
      prestadorNome: a.prestadorId ? (prestMap.get(a.prestadorId) || null) : null,
      clienteNome: resolverCliente(a.clienteId, a.osId),
    })),
    autorizacoes: autorizacoes.map((a) => ({
      ...a,
      osNumero: a.osId ? (osMap.get(a.osId) || null) : null,
      prestadorNome: prestMap.get(a.prestadorId) || null,
      clienteNome: resolverCliente(null, a.osId),
    })),
  };
}

export interface FiltrosGeofence {
  osId?: string | null;
  alocacaoId?: string | null;
  status?: OperacaoAlertaStatus[];
  incluirResolvidos?: boolean;
  limit?: number;
}

export async function listarAlertasGeofence(
  filtros: FiltrosGeofence = {},
): Promise<OperacaoAlerta[]> {
  const statuses = filtros.status
    ?? (filtros.incluirResolvidos
      ? ["aberto", "em_tratativa", "resolvido", "ignorado"]
      : ["aberto", "em_tratativa"]);

  let query = supabase
    .from(ALERTAS_TABLE)
    .select("*")
    .in("status", statuses)
    .order("created_at", { ascending: false })
    .limit(filtros.limit ?? 100);

  if (filtros.osId && filtros.alocacaoId) {
    query = query.or(`os_id.eq.${filtros.osId},alocacao_id.eq.${filtros.alocacaoId}`);
  } else if (filtros.osId) {
    query = query.eq("os_id", filtros.osId);
  } else if (filtros.alocacaoId) {
    query = query.eq("alocacao_id", filtros.alocacaoId);
  }

  const { data, error } = await query;
  if (error) {
    console.error("[GeofenceAlertService] Erro ao listar alertas:", error.message);
    return [];
  }
  return (data || []).map((row) => mapearAlerta(row as Record<string, unknown>));
}

export async function listarAutorizacoesPendentes(
  filtros: Pick<FiltrosGeofence, "osId" | "alocacaoId" | "limit"> = {},
): Promise<GeofenceAutorizacao[]> {
  let query = supabase
    .from(AUTORIZACOES_TABLE)
    .select("*")
    .eq("status", "solicitada")
    .order("solicitado_em", { ascending: false })
    .limit(filtros.limit ?? 100);

  if (filtros.osId && filtros.alocacaoId) {
    query = query.or(`os_id.eq.${filtros.osId},alocacao_id.eq.${filtros.alocacaoId}`);
  } else if (filtros.osId) {
    query = query.eq("os_id", filtros.osId);
  } else if (filtros.alocacaoId) {
    query = query.eq("alocacao_id", filtros.alocacaoId);
  }

  const { data, error } = await query;
  if (error) {
    console.error("[GeofenceAlertService] Erro ao listar autorizações:", error.message);
    return [];
  }
  return (data || []).map((row) => mapearAutorizacao(row as Record<string, unknown>));
}

export async function carregarPainelGeofence(
  filtros: FiltrosGeofence = {},
): Promise<{ alertas: OperacaoAlerta[]; autorizacoes: GeofenceAutorizacao[] }> {
  const [alertas, autorizacoes] = await Promise.all([
    listarAlertasGeofence(filtros),
    listarAutorizacoesPendentes({
      osId: filtros.osId,
      alocacaoId: filtros.alocacaoId,
      limit: filtros.limit,
    }),
  ]);
  return enriquecer(alertas, autorizacoes);
}

/** Assina Realtime (operacao_alertas + geofence_autorizacoes). Retorna unsubscribe. */
export function assinarEventosGeofence(onChange: () => void): () => void {
  const channel = supabase
    .channel(`geofence-etapa2-${Date.now()}`)
    .on("postgres_changes", { event: "*", schema: "public", table: ALERTAS_TABLE }, () => onChange())
    .on("postgres_changes", { event: "*", schema: "public", table: AUTORIZACOES_TABLE }, () => onChange())
    .subscribe();

  return () => {
    supabase.removeChannel(channel);
  };
}

export interface ResultadoAcaoGeofence {
  ok: boolean;
  mensagem: string;
}

export async function aprovarExcecaoGeofence(
  autorizacaoId: string,
  parecer?: string,
): Promise<ResultadoAcaoGeofence> {
  const { data, error } = await supabase.rpc("f_autorizar_excecao_geofence", {
    p_autorizacao_id: autorizacaoId,
    p_decisao: "aprovada",
    p_parecer: parecer ?? null,
  });
  if (error) {
    toast.error(`Falha ao aprovar exceção: ${error.message}`);
    return { ok: false, mensagem: error.message };
  }
  const ok = !!data?.ok;
  if (ok) toast.success("Exceção aprovada. Alerta vinculado resolvido.");
  return { ok, mensagem: ok ? "aprovada" : "Resposta inesperada" };
}

export async function negarExcecaoGeofence(
  autorizacaoId: string,
  parecer?: string,
): Promise<ResultadoAcaoGeofence> {
  const { data, error } = await supabase.rpc("f_autorizar_excecao_geofence", {
    p_autorizacao_id: autorizacaoId,
    p_decisao: "negada",
    p_parecer: parecer ?? null,
  });
  if (error) {
    toast.error(`Falha ao negar exceção: ${error.message}`);
    return { ok: false, mensagem: error.message };
  }
  const ok = !!data?.ok;
  if (ok) toast.success("Exceção negada. Alerta vinculado resolvido.");
  return { ok, mensagem: ok ? "negada" : "Resposta inesperada" };
}

export async function resolverAlertaGeofence(
  alertaId: string,
  status: Exclude<OperacaoAlertaStatus, "aberto">,
  observacao?: string,
): Promise<ResultadoAcaoGeofence> {
  const { data, error } = await supabase.rpc("f_resolver_alerta_geofence", {
    p_alerta_id: alertaId,
    p_status: status,
    p_observacao: observacao ?? null,
  });
  if (error) {
    toast.error(`Falha ao tratar alerta: ${error.message}`);
    return { ok: false, mensagem: error.message };
  }
  const ok = !!data?.ok;
  if (ok) {
    toast.success(status === "em_tratativa" ? "Alerta assumido pela Torre." : "Alerta tratado.");
  }
  return { ok, mensagem: ok ? status : "Resposta inesperada" };
}

/**
 * Converte alertas/exceções em ações prioritárias da Torre.
 * Exclui o alerta espelho "excecao_solicitada" para não duplicar a solicitação.
 */
export function montarAcoesGeofence(dados: {
  alertas: OperacaoAlerta[];
  autorizacoes: GeofenceAutorizacao[];
}): GeofenceAcao[] {
  const acoes: GeofenceAcao[] = [];

  for (const a of dados.autorizacoes) {
    if (a.status !== "solicitada") continue;
    acoes.push({
      id: `gf-auth-${a.id}`,
      osId: a.osId,
      osNumero: a.osNumero || "—",
      cliente: a.clienteNome || "—",
      prestador: a.prestadorNome || "—",
      tipo: "geofence_excecao",
      motivo: "Exceção de geofencing aguardando autorização",
      prioridade: "alta",
      timestamp: a.solicitadoEm,
      distanciaMetros: a.distanciaMetros,
      raioMetros: a.raioConfiguradoMetros,
      justificativa: a.justificativaMotorista,
      acaoSugerida: "Aprovar / Negar",
    });
  }

  const prioridadePorSeveridade = (sev: OperacaoAlertaSeveridade): GeofenceAcao["prioridade"] => {
    if (sev === "critica") return "critica";
    if (sev === "alta") return "alta";
    if (sev === "media") return "media";
    return "baixa";
  };

  for (const a of dados.alertas) {
    if (a.tipo === "excecao_solicitada") continue;
    if (a.status === "resolvido" || a.status === "ignorado") continue;
    acoes.push({
      id: `gf-alerta-${a.id}`,
      osId: a.osId,
      osNumero: a.osNumero || "—",
      cliente: a.clienteNome || "—",
      prestador: a.prestadorNome || "—",
      tipo: "geofence_critico",
      motivo: a.titulo || TIPO_ALERTA_LABEL[a.tipo] || "Alerta de geofencing",
      prioridade: prioridadePorSeveridade(a.severidade),
      timestamp: a.createdAt,
      distanciaMetros: a.distanciaMetros,
      raioMetros: a.raioMetros,
      justificativa: a.descricao,
      acaoSugerida: a.status === "em_tratativa" ? "Resolver" : "Tratar alerta",
    });
  }

  return acoes;
}

/* ============================================================
 * ETAPA 6 — RELATÓRIO DE AUDITORIA DE GEOFENCING / EXCEÇÕES / SLA
 * Consulta consolidada (operacao_alertas + geofence_autorizacoes +
 * entregas_protocolo fora_geofence) + métricas gerenciais.
 * ============================================================ */

export type GeofenceAuditoriaOrigem = "alerta" | "excecao" | "pod";

export interface GeofenceAuditoriaFiltros {
  dataInicio?: string | null;
  dataFim?: string | null;
  clienteId?: string | null;
  unidade?: string | null;
  prestadorId?: string | null;
  tipo?: string | null;
  severidade?: OperacaoAlertaSeveridade | null;
  status?: OperacaoAlertaStatus | null;
}

export interface GeofenceAuditoriaItem {
  id: string;
  origem: GeofenceAuditoriaOrigem;
  dataHora: string;
  osId: string | null;
  osNumero: string;
  alocacaoId: string | null;
  clienteId: string | null;
  clienteNome: string;
  unidade: string | null;
  prestadorId: string | null;
  prestadorNome: string;
  tipo: string;
  severidade: OperacaoAlertaSeveridade;
  status: OperacaoAlertaStatus;
  distanciaMetros: number | null;
  raioMetros: number | null;
  latitude: number | null;
  longitude: number | null;
  justificativa: string | null;
  operadorResponsavel: string | null;
  parecerTratativa: string | null;
  tempoRespostaMin: number | null;
  /** Para exceções: solicitada | aprovada | negada | expirada. */
  decisaoExcecao: string | null;
}

export interface GeofenceAuditoriaResumo {
  totalAlertas: number;
  totalExcecoes: number;
  totalGeral: number;
  baixasForaRaio: number;
  chegadasForaRaio: number;
  foraDoRaio: number;
  totalEntregasAuditadas: number;
  percentualForaRaio: number;
  excecoesAprovadas: number;
  excecoesNegadas: number;
  excecoesPendentes: number;
  slaMedioMinutos: number | null;
  porTipo: Record<string, number>;
  porSeveridade: Record<string, number>;
}

export interface GeofenceAuditoriaResultado {
  itens: GeofenceAuditoriaItem[];
  resumo: GeofenceAuditoriaResumo;
}

const arredondar1 = (v: number): number => Math.round(v * 10) / 10;

/** Tempo de resposta/tratativa em minutos (arredondado a 1 casa). */
export function calcularTempoRespostaMinutos(
  inicio?: string | null,
  fim?: string | null,
): number | null {
  if (!inicio || !fim) return null;
  const a = new Date(inicio).getTime();
  const b = new Date(fim).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null;
  return arredondar1((b - a) / 60000);
}

/** SLA médio (minutos) das tratativas concluídas. Ignora itens sem tempo. */
export function calcularSlaMedioTratativaMin(
  itens: Array<Pick<GeofenceAuditoriaItem, "tempoRespostaMin">>,
): number | null {
  const valores = itens
    .map((i) => i.tempoRespostaMin)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (valores.length === 0) return null;
  return arredondar1(valores.reduce((a, b) => a + b, 0) / valores.length);
}

/** Agrega os indicadores gerenciais a partir dos itens auditáveis. */
export function calcularResumoAuditoriaGeofence(
  itens: GeofenceAuditoriaItem[],
  totalEntregasAuditadas: number,
): GeofenceAuditoriaResumo {
  const porTipo: Record<string, number> = {};
  const porSeveridade: Record<string, number> = {};
  let totalAlertas = 0;
  let totalExcecoes = 0;
  let baixasForaRaio = 0;
  let chegadasForaRaio = 0;
  let excecoesAprovadas = 0;
  let excecoesNegadas = 0;
  let excecoesPendentes = 0;

  for (const it of itens) {
    porTipo[it.tipo] = (porTipo[it.tipo] || 0) + 1;
    porSeveridade[it.severidade] = (porSeveridade[it.severidade] || 0) + 1;

    if (it.origem === "excecao") {
      totalExcecoes++;
      if (it.decisaoExcecao === "aprovada") excecoesAprovadas++;
      else if (it.decisaoExcecao === "negada") excecoesNegadas++;
      else if (it.decisaoExcecao === "solicitada") excecoesPendentes++;
    } else {
      totalAlertas++;
    }

    if (it.tipo === "baixa_fora_raio") baixasForaRaio++;
    if (it.tipo === "chegada_fora_raio") chegadasForaRaio++;
  }

  const foraDoRaio = baixasForaRaio + chegadasForaRaio;
  const totalEntregas = Number.isFinite(totalEntregasAuditadas) ? totalEntregasAuditadas : 0;
  const percentualForaRaio = totalEntregas > 0
    ? arredondar1((foraDoRaio / totalEntregas) * 100)
    : 0;

  return {
    totalAlertas,
    totalExcecoes,
    totalGeral: totalAlertas + totalExcecoes,
    baixasForaRaio,
    chegadasForaRaio,
    foraDoRaio,
    totalEntregasAuditadas: totalEntregas,
    percentualForaRaio,
    excecoesAprovadas,
    excecoesNegadas,
    excecoesPendentes,
    slaMedioMinutos: calcularSlaMedioTratativaMin(itens),
    porTipo,
    porSeveridade,
  };
}

const dataHoraSP = (valor?: string | null): string => {
  if (!valor) return "";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
};

export interface LinhaAuditoriaGeofence {
  data_hora: string;
  os_escala: string;
  cliente_unidade: string;
  prestador: string;
  tipo_severidade: string;
  distancia_raio: string;
  coordenadas: string;
  justificativa: string;
  operador: string;
  parecer: string;
  tempo_resposta_min: string | number;
  status: string;
}

const formatarDistanciaRaio = (item: GeofenceAuditoriaItem): string => {
  if (item.distanciaMetros == null && item.raioMetros == null) return "—";
  const d = item.distanciaMetros != null ? `${Math.round(item.distanciaMetros)} m` : "—";
  const r = item.raioMetros != null ? `${Math.round(item.raioMetros)} m` : "—";
  return `${d} / raio ${r}`;
};

const formatarCoordenadas = (item: GeofenceAuditoriaItem): string => {
  if (item.latitude == null && item.longitude == null) return "—";
  const lat = item.latitude != null ? item.latitude.toFixed(5) : "—";
  const lng = item.longitude != null ? item.longitude.toFixed(5) : "—";
  return `${lat}, ${lng}`;
};

/** Linhas padronizadas para Excel/PDF. */
export function montarLinhasAuditoriaGeofence(
  itens: GeofenceAuditoriaItem[],
): LinhaAuditoriaGeofence[] {
  return itens.map((it) => ({
    data_hora: dataHoraSP(it.dataHora) || "—",
    os_escala: it.osNumero || (it.alocacaoId ? `Escala ${it.alocacaoId.slice(0, 8)}` : "—"),
    cliente_unidade: [it.clienteNome, it.unidade].filter(Boolean).join(" / ") || "—",
    prestador: it.prestadorNome || "—",
    tipo_severidade: `${TIPO_ALERTA_LABEL[it.tipo] || it.tipo} / ${SEVERIDADE_LABEL[it.severidade] || it.severidade}`,
    distancia_raio: formatarDistanciaRaio(it),
    coordenadas: formatarCoordenadas(it),
    justificativa: it.justificativa || "—",
    operador: it.operadorResponsavel || "—",
    parecer: it.parecerTratativa || "—",
    tempo_resposta_min: it.tempoRespostaMin != null ? it.tempoRespostaMin : "—",
    status: STATUS_ALERTA_LABEL[it.status] || it.status,
  }));
}

export const COLUNAS_EXCEL_AUDITORIA_GEOFENCE = [
  { header: "Data/Hora", key: "data_hora", width: 18 },
  { header: "OS / Escala", key: "os_escala", width: 16 },
  { header: "Cliente / Unidade", key: "cliente_unidade", width: 28 },
  { header: "Prestador", key: "prestador", width: 22 },
  { header: "Tipo / Severidade", key: "tipo_severidade", width: 28 },
  { header: "Distância / Raio (m)", key: "distancia_raio", width: 20 },
  { header: "Coordenadas (lat, lng)", key: "coordenadas", width: 24 },
  { header: "Justificativa do Motorista", key: "justificativa", width: 40 },
  { header: "Operador Responsável", key: "operador", width: 22 },
  { header: "Parecer / Tratativa", key: "parecer", width: 36 },
  { header: "Tempo de Resposta (min)", key: "tempo_resposta_min", width: 16 },
  { header: "Status", key: "status", width: 14 },
] as const;

/** Linhas para o PDF (array de colunas na mesma ordem do Excel). */
export function montarLinhasPdfAuditoriaGeofence(
  itens: GeofenceAuditoriaItem[],
): (string | number)[][] {
  return montarLinhasAuditoriaGeofence(itens).map((l) => [
    l.data_hora,
    l.os_escala,
    l.cliente_unidade,
    l.prestador,
    l.tipo_severidade,
    l.distancia_raio,
    l.coordenadas,
    l.justificativa,
    l.operador,
    l.parecer,
    l.tempo_resposta_min,
    l.status,
  ]);
}

const mapStatusAutorizacao = (status: string): OperacaoAlertaStatus => {
  if (status === "aprovada" || status === "negada") return "resolvido";
  if (status === "expirada") return "ignorado";
  return "aberto";
};

const dia = (valor?: string | null): string => {
  if (!valor) return "";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
};

/**
 * Consulta consolidada de auditoria de geofencing.
 * Fontes: operacao_alertas + geofence_autorizacoes + entregas_protocolo (fora_geofence).
 */
export async function consultarAuditoriaGeofencing(
  filtros: GeofenceAuditoriaFiltros = {},
): Promise<GeofenceAuditoriaResultado> {
  const inicioIso = filtros.dataInicio
    ? new Date(`${filtros.dataInicio}T00:00:00-03:00`).toISOString()
    : null;
  const fimIso = filtros.dataFim
    ? new Date(`${filtros.dataFim}T23:59:59-03:00`).toISOString()
    : null;

  const precisaAlertas = !filtros.tipo || filtros.tipo !== "excecao_solicitada";
  const precisaExcecoes = !filtros.tipo || filtros.tipo === "excecao_solicitada";

  async function buscarAlertas(): Promise<Record<string, unknown>[]> {
    if (!precisaAlertas) return [];
    let q = supabase
      .from(ALERTAS_TABLE)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(2000);
    if (inicioIso) q = q.gte("created_at", inicioIso);
    if (fimIso) q = q.lte("created_at", fimIso);
    if (filtros.prestadorId) q = q.eq("prestador_id", filtros.prestadorId);
    if (filtros.tipo) q = q.eq("tipo", filtros.tipo);
    const { data, error } = await q;
    if (error) {
      console.error("[GeofenceAuditoria] alertas:", error.message);
      return [];
    }
    return (data || []) as Record<string, unknown>[];
  }

  async function buscarExcecoes(): Promise<Record<string, unknown>[]> {
    if (!precisaExcecoes) return [];
    let q = supabase
      .from(AUTORIZACOES_TABLE)
      .select("*")
      .order("solicitado_em", { ascending: false })
      .limit(1000);
    if (inicioIso) q = q.gte("solicitado_em", inicioIso);
    if (fimIso) q = q.lte("solicitado_em", fimIso);
    if (filtros.prestadorId) q = q.eq("prestador_id", filtros.prestadorId);
    const { data, error } = await q;
    if (error) {
      console.error("[GeofenceAuditoria] exceções:", error.message);
      return [];
    }
    return (data || []) as Record<string, unknown>[];
  }

  async function buscarEntregas(): Promise<Record<string, unknown>[]> {
    let q = supabase
      .from("entregas_protocolo")
      .select("id, alocacao_id, ordem_servico_id, prestador_id, fora_geofence, distancia_parada_metros, justificativa_geofence, autorizacao_geofence_id, latitude, longitude, data_hora_entrega, created_at")
      .order("data_hora_entrega", { ascending: false })
      .limit(5000);
    if (inicioIso) q = q.gte("data_hora_entrega", inicioIso);
    if (fimIso) q = q.lte("data_hora_entrega", fimIso);
    if (filtros.prestadorId) q = q.eq("prestador_id", filtros.prestadorId);
    const { data, error } = await q;
    if (error) {
      console.error("[GeofenceAuditoria] entregas:", error.message);
      return [];
    }
    return (data || []) as Record<string, unknown>[];
  }

  const [alertasRaw, excecoesRaw, entregasRaw] = await Promise.all([
    buscarAlertas(),
    buscarExcecoes(),
    buscarEntregas(),
  ]);

  // Coleta de IDs
  const alocIds = new Set<string>();
  const osIds = new Set<string>();
  const prestIds = new Set<string>();
  const pushStr = (set: Set<string>, v: unknown) => {
    const s = v != null ? String(v) : "";
    if (s) set.add(s);
  };

  for (const row of [...alertasRaw, ...excecoesRaw]) {
    pushStr(alocIds, row.alocacao_id);
    pushStr(osIds, row.os_id);
    pushStr(prestIds, row.prestador_id);
  }
  for (const row of entregasRaw) {
    pushStr(alocIds, row.alocacao_id);
    pushStr(osIds, row.ordem_servico_id);
    pushStr(prestIds, row.prestador_id);
  }

  const alocMap = new Map<string, Record<string, unknown>>();
  if (alocIds.size > 0) {
    const { data } = await supabase
      .from("alocacoes_escala")
      .select("id, ordem_servico_id, cliente_id, prestador_id")
      .in("id", Array.from(alocIds));
    for (const a of (data || []) as Record<string, unknown>[]) {
      alocMap.set(String(a.id), a);
      pushStr(osIds, a.ordem_servico_id);
      pushStr(prestIds, a.prestador_id);
    }
  }

  const osMap = new Map<string, Record<string, unknown>>();
  if (osIds.size > 0) {
    const { data } = await supabase
      .from("ordens_servico")
      .select("id, numero, cliente, unidade")
      .in("id", Array.from(osIds));
    for (const o of (data || []) as Record<string, unknown>[]) {
      osMap.set(String(o.id), o);
    }
  }

  const clienteIds = new Set<string>();
  for (const o of osMap.values()) pushStr(clienteIds, o.cliente);

  const prestMap = new Map<string, string>();
  if (prestIds.size > 0) {
    const { data } = await supabase
      .from("prestadores")
      .select("id, nome_completo")
      .in("id", Array.from(prestIds));
    for (const p of (data || []) as Record<string, unknown>[]) {
      prestMap.set(String(p.id), String(p.nome_completo || ""));
    }
  }

  const clienteMap = new Map<string, string>();
  if (clienteIds.size > 0) {
    const { data } = await supabase
      .from("clientes")
      .select("id, nome_fantasia, razao_social")
      .in("id", Array.from(clienteIds));
    for (const c of (data || []) as Record<string, unknown>[]) {
      clienteMap.set(String(c.id), String(c.nome_fantasia || c.razao_social || ""));
    }
  }

  // Resolve OS/cliente/unidade/prestador por linha.
  const resolverOsId = (row: Record<string, unknown>): string | null => {
    const direto = txt(row.os_id) ?? txt(row.ordem_servico_id);
    if (direto) return direto;
    const aloc = row.alocacao_id ? alocMap.get(String(row.alocacao_id)) : undefined;
    return aloc ? txt(aloc.ordem_servico_id) : null;
  };

  const resolverClienteId = (row: Record<string, unknown>, osId: string | null): string | null => {
    const direto = txt(row.cliente_id);
    if (direto) return direto;
    const os = osId ? osMap.get(osId) : undefined;
    if (os && txt(os.cliente)) return txt(os.cliente);
    const aloc = row.alocacao_id ? alocMap.get(String(row.alocacao_id)) : undefined;
    return aloc ? txt(aloc.cliente_id) : null;
  };

  const resolverPrestadorId = (row: Record<string, unknown>): string | null => {
    const direto = txt(row.prestador_id);
    if (direto) return direto;
    const aloc = row.alocacao_id ? alocMap.get(String(row.alocacao_id)) : undefined;
    return aloc ? txt(aloc.prestador_id) : null;
  };

  const montarBase = (row: Record<string, unknown>) => {
    const osId = resolverOsId(row);
    const os = osId ? osMap.get(osId) : undefined;
    const clienteId = resolverClienteId(row, osId);
    const prestadorId = resolverPrestadorId(row);
    const alocacaoId = txt(row.alocacao_id);
    return {
      osId,
      osNumero: (txt(os?.numero) as string | null) ?? (alocacaoId ? `Escala ${alocacaoId.slice(0, 8)}` : "—"),
      alocacaoId,
      clienteId,
      clienteNome: clienteId ? (clienteMap.get(clienteId) || "—") : "—",
      unidade: txt(os?.unidade) as string | null,
      prestadorId,
      prestadorNome: prestadorId ? (prestMap.get(prestadorId) || "—") : "—",
    };
  };

  // Alerta -> item (exceções são representadas pela tabela de autorizações).
  const itensAlertas: GeofenceAuditoriaItem[] = [];
  for (const row of alertasRaw) {
    if (String(row.tipo) === "excecao_solicitada") continue;
    const base = montarBase(row);
    const metadata = (row.metadata as Record<string, unknown> | null) ?? {};
    itensAlertas.push({
      id: `alerta-${String(row.id)}`,
      origem: "alerta",
      dataHora: String(row.created_at || ""),
      ...base,
      tipo: String(row.tipo || "desconhecido"),
      severidade: (String(row.severidade || "media") as OperacaoAlertaSeveridade),
      status: (String(row.status || "aberto") as OperacaoAlertaStatus),
      distanciaMetros: num(row.distancia_metros),
      raioMetros: num(metadata.raio_configurado_metros),
      latitude: num(row.latitude),
      longitude: num(row.longitude),
      justificativa: txt(row.descricao),
      operadorResponsavel: txt(row.operador_responsavel),
      parecerTratativa: txt(row.observacao_tratativa),
      tempoRespostaMin: calcularTempoRespostaMinutos(
        txt(row.created_at),
        txt(row.resolvido_em),
      ),
      decisaoExcecao: null,
    });
  }

  const itensExcecoes: GeofenceAuditoriaItem[] = [];
  for (const row of excecoesRaw) {
    const base = montarBase(row);
    itensExcecoes.push({
      id: `excecao-${String(row.id)}`,
      origem: "excecao",
      dataHora: String(row.solicitado_em || ""),
      ...base,
      tipo: "excecao_solicitada",
      severidade: "alta",
      status: mapStatusAutorizacao(String(row.status || "solicitada")),
      distanciaMetros: num(row.distancia_metros),
      raioMetros: num(row.raio_configurado_metros),
      latitude: num(row.latitude),
      longitude: num(row.longitude),
      justificativa: txt(row.justificativa_motorista),
      operadorResponsavel: txt(row.operador_nome),
      parecerTratativa: txt(row.parecer_torre),
      tempoRespostaMin: calcularTempoRespostaMinutos(
        txt(row.solicitado_em),
        txt(row.respondido_em),
      ),
      decisaoExcecao: String(row.status || "solicitada"),
    });
  }

  // Entregas (POD) — base do total auditado e das baixas fora do raio.
  const entregasValidas: { row: Record<string, unknown>; base: ReturnType<typeof montarBase> }[] = [];
  for (const row of entregasRaw) {
    const base = montarBase(row);
    if (filtros.clienteId && base.clienteId !== filtros.clienteId) continue;
    if (filtros.prestadorId && base.prestadorId !== filtros.prestadorId) continue;
    if (filtros.unidade && !String(base.unidade || "").toLowerCase().includes(filtros.unidade.toLowerCase())) continue;
    entregasValidas.push({ row, base });
  }
  const totalEntregasAuditadas = entregasValidas.length;

  // PODs fora do raio (dedup contra alertas de baixa_fora_raio do mesmo OS/dia).
  const chavesAlertaBaixa = new Set(
    alertasRaw
      .filter((row) => String(row.tipo) === "baixa_fora_raio")
      .map((row) => `${txt(row.os_id) || ""}|${dia(txt(row.created_at))}`),
  );

  const itensPod: GeofenceAuditoriaItem[] = [];
  for (const { row, base } of entregasValidas) {
    if (row.fora_geofence !== true) continue;
    if (filtros.tipo && filtros.tipo !== "baixa_fora_raio") continue;
    const chave = `${base.osId || ""}|${dia(txt(row.data_hora_entrega) ?? txt(row.created_at))}`;
    if (chavesAlertaBaixa.has(chave)) continue;
    itensPod.push({
      id: `pod-${String(row.id)}`,
      origem: "pod",
      dataHora: String(row.data_hora_entrega || row.created_at || ""),
      ...base,
      tipo: "baixa_fora_raio",
      severidade: "alta",
      status: "aberto",
      distanciaMetros: num(row.distancia_parada_metros),
      raioMetros: null,
      latitude: num(row.latitude),
      longitude: num(row.longitude),
      justificativa: txt(row.justificativa_geofence),
      operadorResponsavel: null,
      parecerTratativa: row.autorizacao_geofence_id ? "Exceção vinculada" : null,
      tempoRespostaMin: null,
      decisaoExcecao: null,
    });
  }

  // Filtros finais (severidade/status/tipo/prestador/cliente/unidade) + ordenação.
  const aplicarFiltros = (it: GeofenceAuditoriaItem): boolean => {
    if (filtros.prestadorId && it.prestadorId !== filtros.prestadorId) return false;
    if (filtros.clienteId && it.clienteId !== filtros.clienteId) return false;
    if (filtros.unidade && !String(it.unidade || "").toLowerCase().includes(filtros.unidade.toLowerCase())) return false;
    if (filtros.severidade && it.severidade !== filtros.severidade) return false;
    if (filtros.status && it.status !== filtros.status) return false;
    if (filtros.tipo && it.tipo !== filtros.tipo) return false;
    return true;
  };

  const itens = [...itensAlertas, ...itensExcecoes, ...itensPod]
    .filter(aplicarFiltros)
    .sort((a, b) => new Date(b.dataHora).getTime() - new Date(a.dataHora).getTime());

  const resumo = calcularResumoAuditoriaGeofence(itens, totalEntregasAuditadas);
  return { itens, resumo };
}
