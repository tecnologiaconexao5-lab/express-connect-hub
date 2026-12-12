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

  if (filtros.osId) query = query.eq("os_id", filtros.osId);

  const { data, error } = await query;
  if (error) {
    console.error("[GeofenceAlertService] Erro ao listar alertas:", error.message);
    return [];
  }
  return (data || []).map((row) => mapearAlerta(row as Record<string, unknown>));
}

export async function listarAutorizacoesPendentes(
  filtros: Pick<FiltrosGeofence, "osId" | "limit"> = {},
): Promise<GeofenceAutorizacao[]> {
  let query = supabase
    .from(AUTORIZACOES_TABLE)
    .select("*")
    .eq("status", "solicitada")
    .order("solicitado_em", { ascending: false })
    .limit(filtros.limit ?? 100);

  if (filtros.osId) query = query.eq("os_id", filtros.osId);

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
    listarAutorizacoesPendentes({ osId: filtros.osId, limit: filtros.limit }),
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
