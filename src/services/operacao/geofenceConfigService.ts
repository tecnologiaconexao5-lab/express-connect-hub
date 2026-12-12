import { supabase } from "@/lib/supabase";

export const GEOFENCE_TABLE = "geofence_configuracoes";
export const TENANT_PADRAO = "00000000-0000-0000-0000-000000000001";

export type GeofenceEscopo = "transportadora" | "cliente" | "unidade";
export type GeofenceEscopoAplicado = GeofenceEscopo | "padrao";
export type GeofenceModoForaRaio = "bloquear" | "permitir_com_justificativa";

export interface GeofenceConfig {
  id: string | null;
  tenantId: string;
  escopo: GeofenceEscopo;
  escopoAplicado: GeofenceEscopoAplicado;
  clienteId: string | null;
  unidadeNome: string | null;
  raioColetaMetros: number;
  raioEntregaMetros: number;
  modoForaRaio: GeofenceModoForaRaio;
  exigirAutorizacaoTorre: boolean;
  notificarChegadaColeta: boolean;
  notificarChegadaCliente: boolean;
  notificarProximaEntrega: boolean;
  gpsAusenteMinutos: number;
  desvioRotaMetros: number;
  atrasoToleranciaMinutos: number;
  paradaProlongadaMinutos: number;
  ativo: boolean;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface GeofenceConfigInput {
  escopo: GeofenceEscopo;
  clienteId?: string | null;
  unidadeNome?: string | null;
  raioColetaMetros: number;
  raioEntregaMetros: number;
  modoForaRaio: GeofenceModoForaRaio;
  exigirAutorizacaoTorre: boolean;
  notificarChegadaColeta: boolean;
  notificarChegadaCliente: boolean;
  notificarProximaEntrega: boolean;
  gpsAusenteMinutos: number;
  desvioRotaMetros: number;
  atrasoToleranciaMinutos: number;
  paradaProlongadaMinutos: number;
  ativo: boolean;
}

export interface ResolverGeofenceParams {
  osId?: string | null;
  alocacaoId?: string | null;
  clienteId?: string | null;
  unidade?: string | null;
}

export const DEFAULT_GEOFENCE_CONFIG: GeofenceConfig = {
  id: null,
  tenantId: TENANT_PADRAO,
  escopo: "transportadora",
  escopoAplicado: "padrao",
  clienteId: null,
  unidadeNome: null,
  raioColetaMetros: 250,
  raioEntregaMetros: 250,
  modoForaRaio: "permitir_com_justificativa",
  exigirAutorizacaoTorre: false,
  notificarChegadaColeta: true,
  notificarChegadaCliente: true,
  notificarProximaEntrega: true,
  gpsAusenteMinutos: 15,
  desvioRotaMetros: 500,
  atrasoToleranciaMinutos: 15,
  paradaProlongadaMinutos: 20,
  ativo: true,
  createdAt: null,
  updatedAt: null,
};

const normalizarUnidade = (valor?: string | null): string | null => {
  const texto = String(valor ?? "").trim();
  return texto.length > 0 ? texto : null;
};

const numero = (valor: unknown, fallback: number): number => {
  const n = Number(valor);
  return Number.isFinite(n) ? n : fallback;
};

const booleano = (valor: unknown, fallback: boolean): boolean => {
  if (typeof valor === "boolean") return valor;
  if (valor === "true" || valor === "1") return true;
  if (valor === "false" || valor === "0") return false;
  return fallback;
};

export function mapearGeofenceConfig(row: Record<string, unknown>): GeofenceConfig {
  const escopo = String(row.escopo ?? "transportadora") as GeofenceEscopo;
  const modo = String(row.modo_fora_raio ?? "permitir_com_justificativa");
  const aplicado = String(row.escopo_aplicado ?? row.escopo ?? "transportadora");
  const escopoAplicado: GeofenceEscopoAplicado =
    aplicado === "cliente" || aplicado === "unidade" || aplicado === "transportadora"
      ? aplicado
      : "padrao";

  return {
    id: row.id ? String(row.id) : null,
    tenantId: String(row.tenant_id ?? TENANT_PADRAO),
    escopo,
    escopoAplicado,
    clienteId: row.cliente_id ? String(row.cliente_id) : null,
    unidadeNome: normalizarUnidade(row.unidade_nome as string | null),
    raioColetaMetros: numero(row.raio_coleta_metros, 250),
    raioEntregaMetros: numero(row.raio_entrega_metros, 250),
    modoForaRaio:
      modo === "bloquear" ? "bloquear" : "permitir_com_justificativa",
    exigirAutorizacaoTorre: booleano(row.exigir_autorizacao_torre, false),
    notificarChegadaColeta: booleano(row.notificar_chegada_coleta, true),
    notificarChegadaCliente: booleano(row.notificar_chegada_cliente, true),
    notificarProximaEntrega: booleano(row.notificar_proxima_entrega, true),
    gpsAusenteMinutos: numero(row.gps_ausente_minutos, 15),
    desvioRotaMetros: numero(row.desvio_rota_metros, 500),
    atrasoToleranciaMinutos: numero(row.atraso_tolerancia_minutos, 15),
    paradaProlongadaMinutos: numero(row.parada_prolongada_minutos, 20),
    ativo: booleano(row.ativo, true),
    createdAt: row.created_at ? String(row.created_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
  };
}

export async function obterTenantIdAtual(): Promise<string> {
  try {
    const { data, error } = await supabase.rpc("current_tenant_id_safe");
    if (!error && data) return String(data);
  } catch {
    // fallback abaixo
  }
  return TENANT_PADRAO;
}

/**
 * Resolve a configuração efetiva na ordem Unidade -> Cliente -> Transportadora.
 * A RPC é SECURITY DEFINER e retorna também `escopo_aplicado`.
 */
export async function resolverGeofenceConfig(
  params: ResolverGeofenceParams = {},
): Promise<GeofenceConfig> {
  const { data, error } = await supabase.rpc("f_geofence_config_efetiva", {
    p_os_id: params.osId ?? null,
    p_alocacao_id: params.alocacaoId ?? null,
    p_cliente_id: params.clienteId ?? null,
    p_unidade: normalizarUnidade(params.unidade),
  });

  if (error) throw new Error(error.message);
  if (!data) return { ...DEFAULT_GEOFENCE_CONFIG };
  return mapearGeofenceConfig(data as Record<string, unknown>);
}

async function listarDoTenant(): Promise<GeofenceConfig[]> {
  const tenantId = await obterTenantIdAtual();
  const { data, error } = await supabase
    .from(GEOFENCE_TABLE)
    .select("*")
    .eq("tenant_id", tenantId)
    .order("escopo", { ascending: true })
    .order("updated_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => mapearGeofenceConfig(row as Record<string, unknown>));
}

export async function obterConfigTransportadora(): Promise<GeofenceConfig | null> {
  const rows = await listarDoTenant();
  return rows.find((row) => row.escopo === "transportadora") ?? null;
}

export async function obterConfigCliente(clienteId: string): Promise<GeofenceConfig | null> {
  if (!clienteId) return null;
  const rows = await listarDoTenant();
  return rows.find((row) => row.escopo === "cliente" && row.clienteId === clienteId) ?? null;
}

export async function obterConfigUnidade(
  clienteId: string | null | undefined,
  unidadeNome: string,
): Promise<GeofenceConfig | null> {
  const unidade = normalizarUnidade(unidadeNome);
  if (!unidade) return null;
  const rows = await listarDoTenant();
  const alvo = unidade.toLowerCase();
  const candidatos = rows.filter(
    (row) =>
      row.escopo === "unidade" &&
      (row.unidadeNome ?? "").toLowerCase() === alvo &&
      (!clienteId || row.clienteId === clienteId || row.clienteId === null),
  );
  candidatos.sort(
    (a, b) =>
      Number(b.clienteId === clienteId) - Number(a.clienteId === clienteId) ||
      String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")),
  );
  return candidatos[0] ?? null;
}

export async function listarConfiguracoesDoCliente(
  clienteId: string,
): Promise<GeofenceConfig[]> {
  if (!clienteId) return [];
  const rows = await listarDoTenant();
  return rows.filter(
    (row) =>
      (row.escopo === "cliente" && row.clienteId === clienteId) ||
      (row.escopo === "unidade" && row.clienteId === clienteId),
  );
}

export async function salvarGeofenceConfig(input: GeofenceConfigInput): Promise<GeofenceConfig> {
  if (input.escopo === "cliente" && !input.clienteId) {
    throw new Error("Selecione o cliente para salvar a regra de geofencing.");
  }
  if (input.escopo === "unidade" && !normalizarUnidade(input.unidadeNome)) {
    throw new Error("Informe a unidade de operação para salvar a regra de geofencing.");
  }

  const tenantId = await obterTenantIdAtual();
  const unidade = normalizarUnidade(input.unidadeNome);

  let query = supabase
    .from(GEOFENCE_TABLE)
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("escopo", input.escopo);

  if (input.escopo === "cliente") {
    query = query.eq("cliente_id", input.clienteId ?? "");
  } else if (input.escopo === "unidade") {
    query = query.eq("unidade_nome", unidade ?? "");
    query = input.clienteId
      ? query.eq("cliente_id", input.clienteId)
      : query.is("cliente_id", null);
  } else {
    query = query.is("cliente_id", null).is("unidade_nome", null);
  }

  const { data: existente, error: erroBusca } = await query.maybeSingle();
  if (erroBusca) throw new Error(erroBusca.message);

  const payload = {
    tenant_id: tenantId,
    escopo: input.escopo,
    cliente_id: input.escopo === "transportadora" ? null : input.clienteId ?? null,
    unidade_nome: input.escopo === "unidade" ? unidade : null,
    raio_coleta_metros: Math.max(1, Math.round(input.raioColetaMetros)),
    raio_entrega_metros: Math.max(1, Math.round(input.raioEntregaMetros)),
    modo_fora_raio: input.modoForaRaio,
    exigir_autorizacao_torre: input.exigirAutorizacaoTorre,
    notificar_chegada_coleta: input.notificarChegadaColeta,
    notificar_chegada_cliente: input.notificarChegadaCliente,
    notificar_proxima_entrega: input.notificarProximaEntrega,
    gps_ausente_minutos: Math.max(1, Math.round(input.gpsAusenteMinutos)),
    desvio_rota_metros: Math.max(1, Math.round(input.desvioRotaMetros)),
    atraso_tolerancia_minutos: Math.max(0, Math.round(input.atrasoToleranciaMinutos)),
    parada_prolongada_minutos: Math.max(1, Math.round(input.paradaProlongadaMinutos)),
    ativo: input.ativo,
  };

  if (existente?.id) {
    const { data, error } = await supabase
      .from(GEOFENCE_TABLE)
      .update(payload)
      .eq("id", existente.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapearGeofenceConfig(data as Record<string, unknown>);
  }

  const { data, error } = await supabase
    .from(GEOFENCE_TABLE)
    .insert([payload])
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return mapearGeofenceConfig(data as Record<string, unknown>);
}

export async function desativarGeofenceConfig(id: string): Promise<void> {
  if (!id) return;
  const { error } = await supabase
    .from(GEOFENCE_TABLE)
    .update({ ativo: false })
    .eq("id", id);
  if (error) throw new Error(error.message);
}

export async function listarUnidadesDoCliente(clienteId: string): Promise<string[]> {
  if (!clienteId) return [];

  const unidades = new Set<string>();

  const { data: osRows, error: osError } = await supabase
    .from("ordens_servico")
    .select("unidade")
    .eq("cliente", clienteId)
    .not("unidade", "is", null)
    .limit(500);

  if (!osError) {
    (osRows ?? []).forEach((row) => {
      const unidade = normalizarUnidade((row as { unidade?: string | null }).unidade);
      if (unidade) unidades.add(unidade);
    });
  }

  const configs = await listarConfiguracoesDoCliente(clienteId);
  configs.forEach((cfg) => {
    if (cfg.escopo === "unidade" && cfg.unidadeNome) {
      unidades.add(cfg.unidadeNome);
    }
  });

  return Array.from(unidades).sort((a, b) => a.localeCompare(b, "pt-BR"));
}
