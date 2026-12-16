export interface OSData {
  id: string;
  numero: string;
  codigoAlocacao?: string | null;
  cliente: string;
  prestador: string;
  status: string;
  previsaoTermino?: string | null;
  enderecos?: any[];
  localizacaoEntregaJson?: any;
  created_at?: string;
  updated_at?: string;
  /** Status operacional já classificado (etapa do App / programação). */
  statusOperacional?: string;
}

export type TipoAcao =
  | "atraso"
  | "ocorrencia"
  | "risco"
  | "sem_previsao"
  | "comprovante"
  | "sem_coordenada"
  | "comprovante_orfao"
  | "geofence_excecao"
  | "geofence_critico";

export interface ActionItem {
  id: string;
  prioridade: "critica" | "alta" | "media" | "baixa";
  motivo: string;
  os: string;
  cliente: string;
  prestador: string;
  acaoSugerida: string;
  osId?: string;
  tipo: TipoAcao;
  /** Data/hora de referência do alerta (ISO). */
  timestamp?: string;
  /** Status operacional atual da OS (etapa do App / programação). */
  statusOperacional?: string;
}

export const PESO_PRIORIDADE: Record<string, number> = { critica: 0, alta: 1, media: 2, baixa: 3 };

export const STATUS_CONCLUIDO = ["finalizada", "entregue", "cancelada"];

export const isOSConcluida = (status: string): boolean =>
  STATUS_CONCLUIDO.includes(status);

export const calcularRiscoOperacional = (previsaoTermino: string | undefined | null, status: string): boolean => {
  if (!previsaoTermino || isOSConcluida(status)) return false;
  const diffMs = new Date(previsaoTermino).getTime() - Date.now();
  const diffMin = diffMs / 60000;
  return diffMin > 0 && diffMin <= 60;
};

export const extrairCoordenadasOS = (os: OSData): { lat: number; lng: number } | null => {
  const locJson = (os as any).localizacaoEntregaJson;
  if (locJson && typeof locJson === 'object') {
    const lat = locJson.lat ?? locJson.latitude;
    const lng = locJson.lng ?? locJson.longitude ?? locJson.long;
    if (typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng)) {
      return { lat, lng };
    }
  }
  const enderecos = (os as any).enderecos;
  if (Array.isArray(enderecos)) {
    for (const end of enderecos) {
      const lat = end.latitude ?? end.lat;
      const lng = end.longitude ?? end.lng;
      if (typeof lat === 'number' && typeof lng === 'number' && isFinite(lat) && isFinite(lng)) {
        return { lat, lng };
      }
    }
  }
  return null;
};

export interface ComprovantePendente {
  id: string;
  osId: string;
  osNumero: string;
  cliente: string;
  prestador: string;
}

/**
 * Ação prioritária derivada do ledger de geofencing (Etapa 2):
 * exceções pendentes de autorização e alertas críticos de geofencing.
 */
export interface GeofenceAcao {
  id: string;
  osId?: string | null;
  osNumero: string;
  cliente: string;
  prestador: string;
  tipo: "geofence_excecao" | "geofence_critico";
  motivo: string;
  prioridade: "critica" | "alta" | "media" | "baixa";
  timestamp?: string;
  distanciaMetros?: number | null;
  raioMetros?: number | null;
  justificativa?: string | null;
  acaoSugerida: string;
}

export function gerarAcoesPrioritarias(
  osAtivas: OSData[],
  semComprovanteCount: number,
  comprovantesPendentes?: ComprovantePendente[],
  geofenceAcoes?: GeofenceAcao[],
): ActionItem[] {
  const items: ActionItem[] = [];
  let counter = 0;
  const push = (item: Omit<ActionItem, "id">) => {
    items.push({ id: `acao-${counter++}`, ...item });
  };

  for (const os of osAtivas) {
    const atrasada = !isOSConcluida(os.status) && !!os.previsaoTermino && new Date(os.previsaoTermino).getTime() < Date.now();
    const emRisco = calcularRiscoOperacional(os.previsaoTermino, os.status);
    const semPrevisao = !os.previsaoTermino && !isOSConcluida(os.status);
    const semCoord = !extrairCoordenadasOS(os);
    const comOcorrencia = ["com ocorrencia", "com ocorrência", "ocorrencia"].includes(String(os.status || "").toLowerCase());
    const numeroOficial = os.numero || os.codigoAlocacao || "Operação sem código";

    if (atrasada) {
      push({
        prioridade: "critica", motivo: "OS atrasada — prazo vencido",
        os: numeroOficial, cliente: os.cliente || "—", prestador: os.prestador || "—",
        acaoSugerida: "Acionar prestador", osId: os.id, tipo: "atraso",
      });
    }
    if (comOcorrencia) {
      push({
        prioridade: "critica", motivo: "OS com ocorrência registrada",
        os: numeroOficial, cliente: os.cliente || "—", prestador: os.prestador || "—",
        acaoSugerida: "Verificar ocorrência", osId: os.id, tipo: "ocorrencia",
      });
    }
    if (emRisco) {
      push({
        prioridade: "alta", motivo: "OS em risco operacional — prazo próximo",
        os: numeroOficial, cliente: os.cliente || "—", prestador: os.prestador || "—",
        acaoSugerida: "Acionar prestador", osId: os.id, tipo: "risco",
      });
    }
    if (semPrevisao) {
      push({
        prioridade: "alta", motivo: "OS sem previsão de conclusão",
        os: numeroOficial, cliente: os.cliente || "—", prestador: os.prestador || "—",
        acaoSugerida: "Atualizar previsão", osId: os.id, tipo: "sem_previsao",
      });
    }
    if (semCoord) {
      push({
        prioridade: "baixa", motivo: "OS sem coordenadas de entrega",
        os: numeroOficial, cliente: os.cliente || "—", prestador: os.prestador || "—",
        acaoSugerida: "Contatar cliente", osId: os.id, tipo: "sem_coordenada",
      });
    }
  }

  if (comprovantesPendentes && comprovantesPendentes.length > 0) {
    for (const cp of comprovantesPendentes) {
      push({
        prioridade: "media", motivo: "Comprovante de alocação pendente",
        os: cp.osNumero, cliente: cp.cliente, prestador: cp.prestador,
        acaoSugerida: "Validar comprovante", osId: cp.osId, tipo: "comprovante",
      });
    }
    const orfaos = semComprovanteCount - comprovantesPendentes.length;
    if (orfaos > 0) {
      push({
        prioridade: "media", motivo: "Comprovantes pendentes sem vínculo de OS",
        os: `${orfaos} registro(s)`, cliente: "—", prestador: "—",
        acaoSugerida: "Validar comprovante", tipo: "comprovante_orfao",
      });
    }
  } else if (semComprovanteCount > 0) {
    push({
      prioridade: "media", motivo: `${semComprovanteCount} OS pendente(s) de comprovante`,
      os: "—", cliente: "—", prestador: "—",
      acaoSugerida: "Validar comprovante", tipo: "comprovante_orfao",
    });
  }

  // Ledger de geofencing (Etapa 2): exceções pendentes e alertas críticos
  // entram na mesma fila prioritária da Torre, ordenados por severidade.
  if (geofenceAcoes && geofenceAcoes.length > 0) {
    for (const gf of geofenceAcoes) {
      const distancia =
        gf.distanciaMetros != null && gf.raioMetros != null
          ? ` (${Math.round(gf.distanciaMetros)}m > ${Math.round(gf.raioMetros)}m)`
          : "";
      push({
        prioridade: gf.prioridade,
        motivo: `${gf.motivo}${distancia}`,
        os: gf.osNumero || "—",
        cliente: gf.cliente || "—",
        prestador: gf.prestador || "—",
        acaoSugerida: gf.acaoSugerida,
        osId: gf.osId ?? undefined,
        tipo: gf.tipo,
        timestamp: gf.timestamp,
      });
    }
  }

  // Enriquece cada alerta com data/hora e status operacional da OS correspondente.
  const osPorId = new Map(osAtivas.map((o) => [o.id, o]));
  for (const item of items) {
    if (!item.osId) continue;
    const os = osPorId.get(item.osId);
    if (!os) continue;
    item.timestamp = os.updated_at || os.created_at;
    item.statusOperacional = os.statusOperacional;
  }

  items.sort((a, b) => PESO_PRIORIDADE[a.prioridade] - PESO_PRIORIDADE[b.prioridade]);
  return items.slice(0, 10);
}