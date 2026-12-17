import { useEffect, useMemo, useState } from "react";
import { Loader2, Navigation, ShieldAlert } from "lucide-react";
import MapboxMap, { type MapLocation } from "@/components/MapboxMap";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { computeGpsState } from "./markerAdapter";
import { GeofenceAlertasPanel } from "./GeofenceAlertasPanel";
import {
  DEFAULT_GEOFENCE_CONFIG,
  resolverGeofenceConfig,
  type GeofenceConfig,
} from "@/services/operacao/geofenceConfigService";
import {
  buscarHistoricoPosicoesOperacao,
  resolverPosicaoPorChaves,
} from "@/services/operacao/torreGpsService";
import type { OperacaoTorreUnificada } from "@/services/operacao/torreOperacaoUnificadaService";
import type { TrackingPosition } from "@/services/rastreamento/trackingService";

interface GeofencingOperacaoMapProps {
  operacao: OperacaoTorreUnificada | null;
  liveTracking: TrackingPosition | null;
  trackingPositions: Record<string, TrackingPosition>;
}

interface PontoMapa {
  sequencia: number;
  nome: string;
  latitude: number;
  longitude: number;
  tipo: string;
  status: string;
  endereco: string;
}

function coordenadasValidas(lat?: number | null, lng?: number | null): boolean {
  if (lat == null || lng == null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat === 0 && lng === 0) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

function criarPoligonoRaio(lat: number, lng: number, raioMetros: number, pontos = 36): [number, number][] {
  const raioTerra = 6378137;
  const latRad = (lat * Math.PI) / 180;
  const lngRad = (lng * Math.PI) / 180;
  const distanciaAngular = Math.max(1, raioMetros) / raioTerra;
  const coords: [number, number][] = [];
  for (let i = 0; i <= pontos; i++) {
    const rumo = (i * 2 * Math.PI) / pontos;
    const latDest = Math.asin(
      Math.sin(latRad) * Math.cos(distanciaAngular) +
      Math.cos(latRad) * Math.sin(distanciaAngular) * Math.cos(rumo),
    );
    const lngDest =
      lngRad +
      Math.atan2(
        Math.sin(rumo) * Math.sin(distanciaAngular) * Math.cos(latRad),
        Math.cos(distanciaAngular) - Math.sin(latRad) * Math.sin(latDest),
      );
    coords.push([(lngDest * 180) / Math.PI, (latDest * 180) / Math.PI]);
  }
  return coords;
}

function statusMarcadorParada(p: PontoMapa): MapLocation["status"] {
  const texto = String(p.status || "").toLowerCase();
  if (/devolu|nao_entregue|não_entregue|recus|insucesso/.test(texto)) return "ocorrencia";
  if (/entreg|conclu|baixa|finaliz/.test(texto)) return "concluida";
  if (/chegou|cheguei|no_local/.test(texto)) return p.tipo === "coleta" ? "em_coleta" : "em_entrega";
  return "aguardando";
}

export function GeofencingOperacaoMap({
  operacao,
  liveTracking,
  trackingPositions,
}: GeofencingOperacaoMapProps) {
  const [config, setConfig] = useState<GeofenceConfig>(DEFAULT_GEOFENCE_CONFIG);
  const [historico, setHistorico] = useState<TrackingPosition[]>([]);
  const [carregando, setCarregando] = useState(false);

  const alocacaoId = operacao?.alocacaoId || null;
  const osId = operacao?.osId || null;
  const prestadorId = operacao?.prestadorId || null;
  const clienteId = operacao?.clienteId || null;
  const unidade = String(operacao?.os?.unidade || operacao?.alocacao?.unidade || "").trim() || null;

  useEffect(() => {
    let ativo = true;
    let emVoo = false;
    const alocacaoIdAtual = operacao?.alocacaoId || alocacaoId;
    const osIdAtual = operacao?.osId || osId;
    const prestadorIdAtual = operacao?.prestadorId || prestadorId;
    const clienteIdAtual = operacao?.clienteId || clienteId;
    const unidadeAtual =
      String(operacao?.os?.unidade || operacao?.alocacao?.unidade || "").trim() ||
      unidade;

    const carregar = async (respeitarVisibilidade = true) => {
      if (emVoo) return;
      if (
        respeitarVisibilidade &&
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      emVoo = true;
      setCarregando(true);
      try {
        const [cfg, hist] = await Promise.all([
          resolverGeofenceConfig({
            osId: osIdAtual,
            alocacaoId: alocacaoIdAtual,
            clienteId: clienteIdAtual,
            unidade: unidadeAtual,
          }).catch(() => DEFAULT_GEOFENCE_CONFIG),
          buscarHistoricoPosicoesOperacao({
            alocacaoId: alocacaoIdAtual,
            osId: osIdAtual,
            prestadorId: prestadorIdAtual,
            limit: 120,
          }).catch(() => []),
        ]);
        if (!ativo) return;
        setConfig(cfg || DEFAULT_GEOFENCE_CONFIG);
        setHistorico(hist || []);
      } finally {
        emVoo = false;
        if (ativo) setCarregando(false);
      }
    };

    void carregar(false);
    const interval = setInterval(() => {
      void carregar(true);
    }, 15000);
    const onVisibility = () => {
      if (document.visibilityState === "visible") void carregar(true);
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      ativo = false;
      clearInterval(interval);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [alocacaoId, osId, prestadorId, clienteId, unidade, operacao]);

  const posicoesAtuais = useMemo(() => {
    const mapa = new Map<string, TrackingPosition>();
    for (const p of Object.values(trackingPositions || {})) {
      const key = `${p.alocacao_id || ""}|${p.os_id || ""}|${p.prestador_id || ""}|${p.captured_at || p.created_at || ""}`;
      mapa.set(key, p);
    }
    if (liveTracking) {
      const key = `${liveTracking.alocacao_id || ""}|${liveTracking.os_id || ""}|${liveTracking.prestador_id || ""}|${liveTracking.captured_at || liveTracking.created_at || ""}`;
      mapa.set(key, liveTracking);
    }
    return Array.from(mapa.values());
  }, [trackingPositions, liveTracking]);

  const posicaoAtual = useMemo(
    () =>
      resolverPosicaoPorChaves(posicoesAtuais, { alocacaoId, osId, prestadorId }) ||
      resolverPosicaoPorChaves(historico, { alocacaoId, osId, prestadorId }),
    [posicoesAtuais, historico, alocacaoId, osId, prestadorId],
  );

  const pontos = useMemo<PontoMapa[]>(() => {
    const out: PontoMapa[] = [];
    for (const p of operacao?.paradas || []) {
      const lat = Number(p.latitude);
      const lng = Number(p.longitude);
      if (!coordenadasValidas(lat, lng)) continue;
      out.push({
        sequencia: p.sequencia || out.length + 1,
        nome: p.nomeLocal || p.rotulo || `Parada ${out.length + 1}`,
        latitude: lat,
        longitude: lng,
        tipo: p.tipo || "entrega",
        status: p.statusLabel || "Aguardando",
        endereco: p.enderecoCompleto || "",
      });
    }
    return out;
  }, [operacao]);

  const locais = useMemo<MapLocation[]>(() => {
    const lista: MapLocation[] = [];
    for (const p of pontos) {
      const coleta = /coleta|retirada|origem/i.test(`${p.tipo} ${p.nome}`);
      lista.push({
        id: `parada-${p.sequencia}`,
        numero: `${coleta ? "CD" : "P"}${p.sequencia}`,
        codigoAlocacao: operacao?.codigoAlocacao || undefined,
        latitude: p.latitude,
        longitude: p.longitude,
        status: statusMarcadorParada(p),
        cliente: operacao?.clienteNome || undefined,
        prestador: operacao?.prestadorNome || undefined,
        sequencia: p.sequencia,
        driverName: operacao?.prestadorNome || undefined,
        plate: operacao?.placa || undefined,
        vehicleType: operacao?.veiculoTipo || undefined,
        origin: coleta ? p.endereco : undefined,
        destination: !coleta ? p.endereco : undefined,
        destinatario: p.nome,
        endereco: p.endereco,
        currentStage: p.status,
      });
    }
    if (posicaoAtual && coordenadasValidas(posicaoAtual.latitude, posicaoAtual.longitude)) {
      const alocStatus = String(operacao?.status || "").toLowerCase();
      const statusMapa: MapLocation["status"] =
        alocStatus === "concluida" || alocStatus === "finalizada"
          ? "concluida"
          : alocStatus === "ocorrencia"
            ? "ocorrencia"
            : alocStatus === "chegou" || alocStatus === "carregando"
              ? "em_coleta"
              : alocStatus === "em_rota"
                ? "em_rota"
                : "parado";
      lista.unshift({
        id: `motorista-${alocacaoId || osId || prestadorId || "operacao"}`,
        numero: operacao?.codigoAlocacao || (operacao?.os?.numero ? String(operacao.os.numero) : "Operação"),
        codigoAlocacao: operacao?.codigoAlocacao || undefined,
        latitude: Number(posicaoAtual.latitude),
        longitude: Number(posicaoAtual.longitude),
        status: statusMapa,
        cliente: operacao?.clienteNome || undefined,
        prestador: operacao?.prestadorNome || undefined,
        sla: undefined,
        vehicleType: operacao?.veiculoTipo || undefined,
        plate: operacao?.placa || undefined,
        driverName: operacao?.prestadorNome || undefined,
        gpsState: computeGpsState(posicaoAtual, alocStatus || null),
        speed: posicaoAtual.velocidade ?? undefined,
        accuracy: posicaoAtual.precisao ?? undefined,
        bateria: posicaoAtual.bateria ?? undefined,
        lastLocationAt: posicaoAtual.captured_at || posicaoAtual.created_at || null,
        emRota: statusMapa === "em_rota" || statusMapa === "em_coleta" || statusMapa === "em_entrega",
      });
    }
    return lista;
  }, [pontos, posicaoAtual, operacao, alocacaoId, osId, prestadorId]);

  const trajetoria = useMemo(() => {
    const ordenadas = (historico.length ? historico : posicoesAtuais)
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.captured_at || a.created_at || 0).getTime();
        const tb = new Date(b.captured_at || b.created_at || 0).getTime();
        return ta - tb;
      });
    const coords: [number, number][] = [];
    for (const p of ordenadas) {
      if (!coordenadasValidas(p.latitude, p.longitude)) continue;
      const ultima = coords[coords.length - 1];
      if (ultima && ultima[0] === p.longitude && ultima[1] === p.latitude) continue;
      coords.push([p.longitude, p.latitude]);
    }
    if (posicaoAtual && coordenadasValidas(posicaoAtual.latitude, posicaoAtual.longitude)) {
      const ultima = coords[coords.length - 1];
      if (!ultima || ultima[0] !== posicaoAtual.longitude || ultima[1] !== posicaoAtual.latitude) {
        coords.push([posicaoAtual.longitude, posicaoAtual.latitude]);
      }
    }
    return coords;
  }, [historico, posicoesAtuais, posicaoAtual]);

  const routeLines = useMemo(() => {
    const linhas: Array<{ id: string; color: string; coordinates: [number, number][] }> = [];
    if (trajetoria.length >= 2) {
      linhas.push({ id: "trajeto-motorista", color: "#6366f1", coordinates: trajetoria });
    }
    if (pontos.length >= 1) {
      const planejada: [number, number][] = pontos.map((p) => [p.longitude, p.latitude]);
      if (planejada.length >= 2) {
        linhas.push({ id: "rota-planejada", color: "#f97316", coordinates: planejada });
      }
    }
    return linhas;
  }, [trajetoria, pontos]);

  const geofencePolygons = useMemo(() => {
    return pontos.map((p) => {
      const coleta = /coleta|retirada|origem/i.test(`${p.tipo} ${p.nome}`);
      const raio = coleta ? config.raioColetaMetros : config.raioEntregaMetros;
      return {
        id: `geofence-${p.sequencia}`,
        color: coleta ? "#0ea5e9" : "#f97316",
        coordinates: criarPoligonoRaio(p.latitude, p.longitude, raio),
        label: `P${p.sequencia} • ${Math.round(raio)}m`,
      };
    });
  }, [pontos, config]);

  const driverMarkerId = posicaoAtual ? locais[0]?.id : undefined;

  return (
    <div className="space-y-3">
      <Card className="border-indigo-200 shadow-sm">
        <CardHeader className="py-3 px-4 border-b">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 text-indigo-600">
                <Navigation className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <CardTitle className="text-sm font-bold truncate">
                  Mapa do Motorista em Tempo Real
                </CardTitle>
                <p className="text-[10px] text-muted-foreground truncate">
                  {operacao?.prestadorNome || "Motorista"} • {operacao?.placa || "sem placa"} • {operacao?.codigoAlocacao || "Operação"}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              {carregando && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />}
              {posicaoAtual ? (
                <Badge className="bg-emerald-600 text-white text-[9px]">
                  GPS {computeGpsState(posicaoAtual, operacao?.status || null)}
                </Badge>
              ) : (
                <Badge variant="outline" className="text-[9px] text-rose-700 border-rose-300">
                  Sem GPS recente
                </Badge>
              )}
              <Badge variant="outline" className="text-[9px]">
                {pontos.length} parada(s) • raio {config.raioColetaMetros}/{config.raioEntregaMetros}m
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-2">
          {!posicaoAtual && pontos.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-8 text-center text-xs text-muted-foreground">
              <ShieldAlert className="h-7 w-7 opacity-40" />
              Sem posição GPS e sem coordenadas de paradas para exibir no mapa desta operação.
            </div>
          ) : (
            <MapboxMap
              locations={locais}
              style="light"
              height="430px"
              showControls
              showClustering={false}
              title={`Operação ${operacao?.codigoAlocacao || ""}`}
              selectedLocationId={driverMarkerId}
              routeLines={routeLines}
              regionPolygons={geofencePolygons}
              onOpenDetails={undefined}
            />
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-2 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-indigo-500" /> Trajeto GPS
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-orange-500" /> Rota / raios de geofencing
            </span>
            {posicaoAtual?.captured_at && (
              <span>
                Última posição: {new Date(posicaoAtual.captured_at).toLocaleString("pt-BR")}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <GeofenceAlertasPanel
        osId={osId}
        alocacaoId={alocacaoId}
        compact
      />
    </div>
  );
}
