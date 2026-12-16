import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Loader2, MapPin, Siren } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { resolverAlertaGeofence } from "@/services/operacao/geofenceAlertService";
import { formatarDataHoraBR } from "@/lib/formatDates";

interface AlertaCritico {
  id: string;
  tipo: string;
  severidade: string | null;
  titulo: string | null;
  descricao: string | null;
  status: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string | null;
  alocacao_id: string | null;
  prestador_nome?: string | null;
}

const TIPOS_CRITICOS = ["sos_emergencia", "divergencia_bipagem"];

function beepSos() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
    setTimeout(() => void ctx.close(), 500);
  } catch {
    // áudio indisponível — ignora
  }
}

interface AlertaCriticoOperacaoBannerProps {
  onOpenOperation?: (alocacaoId?: string | null) => void;
}

/**
 * Banner de prioridade máxima da Torre de Controle: SOS emergência e
 * divergência de bipagem vindos de public.operacao_alertas em tempo real.
 */
export default function AlertaCriticoOperacaoBanner({ onOpenOperation }: AlertaCriticoOperacaoBannerProps = {}) {
  const [alertas, setAlertas] = useState<AlertaCritico[]>([]);
  const [tratando, setTratando] = useState<string | null>(null);
  const idsConhecidos = useRef<Set<string>>(new Set());

  const carregar = useCallback(async () => {
    const { data, error } = await supabase
      .from("operacao_alertas")
      .select("id, tipo, severidade, titulo, descricao, status, latitude, longitude, created_at, alocacao_id")
      .in("tipo", TIPOS_CRITICOS)
      .eq("status", "aberto")
      .order("created_at", { ascending: false })
      .limit(20);
    if (error) {
      console.warn("[Torre] Falha ao carregar alertas críticos:", error.message);
      return;
    }
    const lista = (data || []) as AlertaCritico[];
    lista.forEach((a) => idsConhecidos.current.add(a.id));
    setAlertas(lista);
  }, []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  useEffect(() => {
    const channel = supabase
      .channel("torre-alertas-criticos-operacao")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "operacao_alertas" },
        (payload) => {
          const novo = payload.new as Record<string, unknown> | undefined;
          if (!novo) {
            void carregar();
            return;
          }
          const tipo = String(novo.tipo || "");
          const status = String(novo.status || "");
          if (!TIPOS_CRITICOS.includes(tipo) || status !== "aberto") {
            setAlertas((prev) => prev.filter((a) => a.id !== String(novo.id)));
            return;
          }
          const item: AlertaCritico = {
            id: String(novo.id),
            tipo,
            severidade: (novo.severidade as string) || null,
            titulo: (novo.titulo as string) || null,
            descricao: (novo.descricao as string) || null,
            status,
            latitude: novo.latitude != null ? Number(novo.latitude) : null,
            longitude: novo.longitude != null ? Number(novo.longitude) : null,
            created_at: (novo.created_at as string) || null,
            alocacao_id: (novo.alocacao_id as string) || null,
          };
          const ehNovo = !idsConhecidos.current.has(item.id);
          idsConhecidos.current.add(item.id);
          if (ehNovo) {
            beepSos();
            toast.error(
              tipo === "sos_emergencia"
                ? "SOS EMERGÊNCIA acionado por um motorista."
                : "Divergência de bipagem reportada pelo App.",
              { duration: 15000 },
            );
          }
          setAlertas((prev) => {
            const semAtual = prev.filter((a) => a.id !== item.id);
            return [item, ...semAtual];
          });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [carregar]);

  // Fallback de polling quando a tabela não está na publicação realtime.
  useEffect(() => {
    const timer = setInterval(() => void carregar(), 30000);
    return () => clearInterval(timer);
  }, [carregar]);

  if (alertas.length === 0) return null;

  const assumir = async (a: AlertaCritico) => {
    setTratando(a.id);
    try {
      const res = await resolverAlertaGeofence(a.id, "em_tratativa", "Assumido pela Torre de Controle");
      if (res.ok) setAlertas((prev) => prev.filter((x) => x.id !== a.id));
    } finally {
      setTratando(null);
    }
  };

  const abrirMapa = (a: AlertaCritico) => {
    if (a.latitude == null || a.longitude == null) {
      toast.warning("Alerta sem coordenadas de localização.");
      return;
    }
    window.open(
      `https://www.google.com/maps/search/?api=1&query=${a.latitude},${a.longitude}`,
      "_blank",
      "noopener,noreferrer",
    );
  };

  return (
    <div className="space-y-2">
      {alertas.map((a) => {
        const sos = a.tipo === "sos_emergencia";
        const critico = sos && String(a.severidade || "").toLowerCase() === "critica";
        return (
          <div
            key={a.id}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 shadow-sm ${
              sos
                ? critico
                  ? "border-red-300 bg-red-50"
                  : "border-rose-200 bg-rose-50"
                : "border-amber-200 bg-amber-50"
            }`}
          >
            <div className="flex min-w-0 items-start gap-3">
              <div
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-white ${
                  sos ? "bg-red-600 animate-pulse" : "bg-amber-500"
                }`}
              >
                {sos ? <Siren className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
              </div>
              <div className="min-w-0">
                <p className={`text-sm font-extrabold ${sos ? "text-red-800" : "text-amber-800"}`}>
                  {sos ? "SOS EMERGÊNCIA" : "DIVERGÊNCIA DE BIPAGEM"}
                  <Badge className={`ml-2 border text-[9px] ${sos ? "border-red-300 bg-white text-red-700" : "border-amber-300 bg-white text-amber-700"}`}>
                    {a.severidade || (sos ? "critica" : "aviso")}
                  </Badge>
                </p>
                <p className="truncate text-xs font-semibold text-slate-700">
                  {a.titulo || a.descricao || "Ocorrência reportada pelo App"}
                </p>
                <p className="text-[10px] text-slate-500">
                  {formatarDataHoraBR(a.created_at) || "—"}
                  {a.latitude != null && a.longitude != null
                    ? ` · ${Number(a.latitude).toFixed(5)}, ${Number(a.longitude).toFixed(5)}`
                    : " · sem coordenadas"}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenOperation && a.alocacao_id && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1 text-xs"
                  onClick={() => onOpenOperation(a.alocacao_id)}
                >
                  <ArrowRight className="h-3.5 w-3.5" /> Abrir Operação Completa
                </Button>
              )}
              <Button size="sm" variant="outline" className="h-8 gap-1 text-xs" onClick={() => abrirMapa(a)}>
                <MapPin className="h-3.5 w-3.5" /> Abrir Localização no Mapa
              </Button>
              <Button
                size="sm"
                className={`h-8 gap-1 text-xs text-white ${sos ? "bg-red-600 hover:bg-red-700" : "bg-amber-600 hover:bg-amber-700"}`}
                onClick={() => void assumir(a)}
                disabled={tratando === a.id}
              >
                {tratando === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldCheckIcon />}
                Assumir / Tratar Ocorrência
              </Button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ShieldCheckIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}
