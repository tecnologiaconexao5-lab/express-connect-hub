import { supabase } from "@/lib/supabase";
import {
  buscarUltimasPosicoes,
  type TrackingPosition,
} from "@/services/rastreamento/trackingService";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JANELA_GPS_MS = 60 * 60 * 1000;

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

function numero(valor: unknown): number | null {
  if (valor == null || valor === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function coordenadasValidas(lat: number | null, lng: number | null): boolean {
  if (lat == null || lng == null) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function timestampPos(pos: Partial<TrackingPosition>): number {
  const ts = texto(pos.captured_at || pos.updated_at || pos.created_at);
  const ms = ts ? new Date(ts).getTime() : 0;
  return Number.isFinite(ms) ? ms : 0;
}

function normalizarPosicao(row: Record<string, unknown>, origemFallback: string): TrackingPosition | null {
  const lat = numero(row.latitude ?? row.lat);
  const lng = numero(row.longitude ?? row.lng ?? row.lon);
  if (!coordenadasValidas(lat, lng)) return null;
  const captured = texto(row.captured_at || row.atualizado_em || row.updated_at || row.created_at || row.data_hora);
  return {
    latitude: lat as number,
    longitude: lng as number,
    velocidade: numero(row.velocidade ?? row.speed) ?? undefined,
    precisao: numero(row.precisao ?? row.accuracy ?? row.precisao_metros) ?? undefined,
    direcao: numero(row.direcao ?? row.heading) ?? undefined,
    bateria: numero(row.bateria ?? row.battery_level) ?? undefined,
    captured_at: captured || undefined,
    updated_at: texto(row.updated_at || row.atualizado_em) || undefined,
    created_at: texto(row.created_at) || undefined,
    alocacao_id: texto(row.alocacao_id) || undefined,
    prestador_id: texto(row.prestador_id) || undefined,
    os_id: texto(row.os_id || row.ordem_servico_id) || undefined,
    cliente_id: texto(row.cliente_id) || undefined,
    veiculo_id: texto(row.veiculo_id) || undefined,
    status: texto(row.status) || undefined,
    origem: texto(row.origem) || origemFallback,
  };
}

function posicaoDeMetadata(row: Record<string, unknown>): TrackingPosition | null {
  const meta = row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
    ? (row.metadata as Record<string, unknown>)
    : {};
  const app = meta.app_motorista && typeof meta.app_motorista === "object"
    ? (meta.app_motorista as Record<string, unknown>)
    : {};
  const candidates = [
    meta.ultima_posicao,
    meta.ultimaPosicao,
    meta.localizacao,
    meta.gps,
    app.ultima_posicao,
    app.ultimaPosicao,
    app.localizacao,
    app.gps,
  ];
  for (const candidate of candidates) {
    const obj = candidate && typeof candidate === "object" && !Array.isArray(candidate)
      ? (candidate as Record<string, unknown>)
      : null;
    if (!obj) continue;
    const pos = normalizarPosicao(
      {
        ...obj,
        alocacao_id: row.id,
        os_id: row.ordem_servico_id,
        prestador_id: row.prestador_id,
        updated_at: obj.updated_at || obj.captured_at || row.updated_at,
      },
      "alocacao_metadata",
    );
    if (pos) return pos;
  }
  return null;
}

async function buscarFonteOpcional(tabela: string): Promise<TrackingPosition[]> {
  try {
    const { data, error } = await supabase
      .from(tabela)
      .select("*")
      .limit(300);
    if (error || !Array.isArray(data)) return [];
    const agora = Date.now();
    return (data as Record<string, unknown>[])
      .map((row) => normalizarPosicao(row, tabela))
      .filter((p): p is TrackingPosition => {
        if (!p) return false;
        const ts = timestampPos(p);
        return !ts || agora - ts <= 24 * 60 * 60 * 1000;
      });
  } catch {
    return [];
  }
}

function mergePosicoes(listas: TrackingPosition[][]): TrackingPosition[] {
  const mapa = new Map<string, TrackingPosition>();
  for (const lista of listas) {
    for (const pos of lista) {
      const chave = `${texto(pos.alocacao_id)}|${texto(pos.os_id)}|${texto(pos.prestador_id)}|${timestampPos(pos)}|${pos.latitude},${pos.longitude}`;
      if (!mapa.has(chave)) mapa.set(chave, pos);
    }
  }
  return Array.from(mapa.values()).sort((a, b) => timestampPos(b) - timestampPos(a));
}

export async function buscarPosicoesTorre(): Promise<TrackingPosition[]> {
  const agora = Date.now();
  const [portal, operLocalizacao, legadoPrestador, legadoTelemetria] = await Promise.all([
    buscarUltimasPosicoes().catch(() => [] as TrackingPosition[]),
    (async () => {
      try {
        const { data, error } = await supabase
          .from("operacao_localizacao")
          .select("*")
          .order("atualizado_em", { ascending: false })
          .limit(250);
        if (error || !Array.isArray(data)) return [] as TrackingPosition[];
        return (data as Record<string, unknown>[])
          .map((row) => normalizarPosicao(row, "operacao_localizacao"))
          .filter((p): p is TrackingPosition => {
            if (!p) return false;
            const ts = timestampPos(p);
            return !ts || agora - ts <= JANELA_GPS_MS;
          });
      } catch {
        return [] as TrackingPosition[];
      }
    })(),
    buscarFonteOpcional("prestador_localizacoes"),
    buscarFonteOpcional("telemetria"),
  ]);

  let metadataPositions: TrackingPosition[] = [];
  try {
    const { data, error } = await supabase
      .from("alocacoes_escala")
      .select("id, ordem_servico_id, prestador_id, metadata, updated_at, data_escala, status")
      .order("data_escala", { ascending: false })
      .limit(200);
    if (!error && Array.isArray(data)) {
      metadataPositions = (data as Record<string, unknown>[])
        .map(posicaoDeMetadata)
        .filter((p): p is TrackingPosition => {
          if (!p) return false;
          const ts = timestampPos(p);
          return !ts || agora - ts <= JANELA_GPS_MS;
        });
    }
  } catch {
    metadataPositions = [];
  }

  return mergePosicoes([portal, operLocalizacao, legadoPrestador, legadoTelemetria, metadataPositions]);
}

export function resolverPosicaoPorChaves(
  posicoes: TrackingPosition[],
  chaves: { alocacaoId?: string | null; osId?: string | null; prestadorId?: string | null },
): TrackingPosition | null {
  const alocacaoId = texto(chaves.alocacaoId);
  const osId = texto(chaves.osId);
  const prestadorId = texto(chaves.prestadorId);
  const matches = (posicoes || []).filter((p) => {
    const pAloc = texto(p.alocacao_id);
    const pOs = texto(p.os_id);
    const pPrest = texto(p.prestador_id);
    if (alocacaoId && pAloc === alocacaoId) return true;
    if (osId && (pOs === osId || pAloc === osId)) return true;
    if (prestadorId && pPrest === prestadorId) return true;
    return false;
  });
  if (matches.length === 0) return null;
  matches.sort((a, b) => timestampPos(b) - timestampPos(a));
  return matches[0] || null;
}

export async function buscarHistoricoPosicoesOperacao(input: {
  alocacaoId?: string | null;
  osId?: string | null;
  prestadorId?: string | null;
  limit?: number;
}): Promise<TrackingPosition[]> {
  const limit = input.limit ?? 120;
  const alocacaoId = texto(input.alocacaoId);
  const osId = texto(input.osId);
  const prestadorId = texto(input.prestadorId);
  const consultas: Array<Promise<{ data: unknown; error?: unknown }>> = [];

  if (alocacaoId && UUID_RE.test(alocacaoId)) {
    consultas.push(
      Promise.resolve(
        supabase
          .from("portal_tracking_realtime")
          .select("*")
          .eq("alocacao_id", alocacaoId)
          .order("created_at", { ascending: false })
          .limit(limit),
      ),
    );
  }
  if (osId && UUID_RE.test(osId)) {
    consultas.push(
      Promise.resolve(
        supabase
          .from("portal_tracking_realtime")
          .select("*")
          .eq("os_id", osId)
          .order("created_at", { ascending: false })
          .limit(limit),
      ),
    );
  }
  if (prestadorId && UUID_RE.test(prestadorId)) {
    consultas.push(
      Promise.resolve(
        supabase
          .from("portal_tracking_realtime")
          .select("*")
          .eq("prestador_id", prestadorId)
          .order("created_at", { ascending: false })
          .limit(limit),
      ),
    );
  }

  const respostas = await Promise.all(
    consultas.map(async (p) => {
      try {
        const res = await p;
        return Array.isArray(res?.data) ? (res.data as Record<string, unknown>[]) : [];
      } catch {
        return [] as Record<string, unknown>[];
      }
    }),
  );
  const pontos = respostas.flatMap((rows) =>
    rows
      .map((row) => normalizarPosicao(row, row ? "portal_tracking_realtime" : "portal_tracking_realtime"))
      .filter((p): p is TrackingPosition => Boolean(p)),
  );
  return mergePosicoes([pontos]).sort((a, b) => timestampPos(a) - timestampPos(b));
}

export function posicaoRecenteTorre(pos: TrackingPosition | null | undefined, maxMin = 60): boolean {
  if (!pos) return false;
  const ts = timestampPos(pos);
  if (!ts) return false;
  const diffMin = (Date.now() - ts) / 60000;
  return diffMin >= 0 && diffMin <= maxMin;
}
