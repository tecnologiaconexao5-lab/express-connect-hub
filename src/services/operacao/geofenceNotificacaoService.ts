/**
 * geofenceNotificacaoService.ts — ETAPA 4
 *
 * Orquestra no TMS:
 *  - execução dos watchdogs server-side de geofencing (RPC);
 *  - acionamento do Edge `geofence-watchdog` (watchdogs + WhatsApp + push);
 *  - persistência da geometria planejada da rota (rota_polyline).
 */
import { supabase } from "@/lib/supabase";
import { toast } from "sonner";

export interface WatchdogResultado {
  ok: boolean;
  operacoes_avaliadas: number;
  alertas: number;
  gps_ausente: number;
  desvio_rota: number;
  atraso_sla: number;
  parada_prolongada: number;
  janela?: string;
}

const ZERO: WatchdogResultado = {
  ok: true,
  operacoes_avaliadas: 0,
  alertas: 0,
  gps_ausente: 0,
  desvio_rota: 0,
  atraso_sla: 0,
  parada_prolongada: 0,
};

const n = (v: unknown): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

/** Executa apenas a RPC de watchdogs (leve; usado no heartbeat da Torre). */
export async function executarWatchdogsGeofence(): Promise<WatchdogResultado> {
  const { data, error } = await supabase.rpc("f_executar_watchdogs_geofence");
  if (error) {
    console.warn("[GeofenceNotificacao] watchdog RPC:", error.message);
    return { ...ZERO, ok: false };
  }
  const row = (data || {}) as Record<string, unknown>;
  return {
    ok: row.ok !== false,
    operacoes_avaliadas: n(row.operacoes_avaliadas),
    alertas: n(row.alertas),
    gps_ausente: n(row.gps_ausente),
    desvio_rota: n(row.desvio_rota),
    atraso_sla: n(row.atraso_sla),
    parada_prolongada: n(row.parada_prolongada),
    janela: row.janela ? String(row.janela) : undefined,
  };
}

/**
 * Aciona o Edge `geofence-watchdog` (watchdogs + fila WhatsApp + push).
 * Se a Edge não estiver disponível, cai para a RPC (sem envios externos).
 */
export async function acionarGeofenceWatchdog(): Promise<{
  ok: boolean;
  watchdog: WatchdogResultado;
  whatsapp?: unknown;
  push?: unknown;
  aviso?: string;
}> {
  try {
    const { data, error } = await supabase.functions.invoke("geofence-watchdog", {
      body: { origem: "torre_manual" },
    });
    if (error) throw error;
    const payload = (data || {}) as Record<string, unknown>;
    const wd = (payload.watchdog || {}) as Record<string, unknown>;
    return {
      ok: payload.ok !== false,
      watchdog: {
        ok: wd.ok !== false,
        operacoes_avaliadas: n(wd.operacoes_avaliadas),
        alertas: n(wd.alertas),
        gps_ausente: n(wd.gps_ausente),
        desvio_rota: n(wd.desvio_rota),
        atraso_sla: n(wd.atraso_sla),
        parada_prolongada: n(wd.parada_prolongada),
        janela: wd.janela ? String(wd.janela) : undefined,
      },
      whatsapp: payload.whatsapp,
      push: payload.push,
    };
  } catch (e) {
    const wd = await executarWatchdogsGeofence();
    return {
      ok: wd.ok,
      watchdog: wd,
      aviso: "Edge geofence-watchdog indisponível; watchdogs executados direto no banco (sem envios externos).",
    };
  }
}

export interface PersistirRotaPolylineParams {
  osId?: string | null;
  alocacaoIds?: string[] | null;
  pontos: unknown;
}

export interface PersistirRotaPolylineResultado {
  ok: boolean;
  atualizadosOs: number;
  atualizadasAlocacoes: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Persiste a geometria planejada da rota em `ordens_servico.rota_polyline` e
 * `alocacoes_escala.rota_polyline`. Aceita [[lng,lat],...] ou [{lat,lng},...].
 * Nunca lança — devolve contadores do que foi atualizado.
 */
export async function persistirRotaPolyline(
  params: PersistirRotaPolylineParams,
): Promise<PersistirRotaPolylineResultado> {
  const pontos = Array.isArray(params.pontos) ? params.pontos : [];
  if (pontos.length === 0) {
    return { ok: false, atualizadosOs: 0, atualizadasAlocacoes: 0 };
  }

  let atualizadosOs = 0;
  let atualizadasAlocacoes = 0;

  try {
    if (params.osId && UUID_RE.test(params.osId)) {
      const { error } = await supabase
        .from("ordens_servico")
        .update({ rota_polyline: pontos })
        .eq("id", params.osId);
      if (!error) atualizadosOs = 1;
    }

    const alocacaoIds = (params.alocacaoIds || []).filter((id) => id && UUID_RE.test(id));
    if (alocacaoIds.length > 0) {
      const { error } = await supabase
        .from("alocacoes_escala")
        .update({ rota_polyline: pontos })
        .in("id", alocacaoIds);
      if (!error) atualizadasAlocacoes = alocacaoIds.length;
    } else if (params.osId && UUID_RE.test(params.osId)) {
      // Atualiza as alocações da OS (geometria planejada do veículo).
      const { data, error } = await supabase
        .from("alocacoes_escala")
        .update({ rota_polyline: pontos })
        .eq("ordem_servico_id", params.osId)
        .select("id");
      if (!error) atualizadasAlocacoes = (data || []).length;
    }

    if (atualizadosOs > 0 || atualizadasAlocacoes > 0) {
      toast.success("Geometria da rota salva para os watchdogs de geofencing.");
    }
    return { ok: atualizadosOs > 0 || atualizadasAlocacoes > 0, atualizadosOs, atualizadasAlocacoes };
  } catch (e) {
    console.warn("[GeofenceNotificacao] persistir rota_polyline:", e);
    return { ok: false, atualizadosOs, atualizadasAlocacoes };
  }
}
