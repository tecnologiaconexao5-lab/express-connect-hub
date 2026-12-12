import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Radar,
  Loader2,
  MapPin,
  Wifi,
  WifiOff,
  RefreshCw,
  Eye,
  CheckCircle2,
  Hand,
  UserX,
  Navigation,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { OrdemServico, OSEndereco } from "./osTypes";
import {
  buscarAlcanceRede,
  type AlcancePrestadorRede,
  type AlcanceStatus,
} from "@/services/operacao/redePrestadoresService";
import {
  estimarDistanciaViariaKm,
  normalizarCoordenada,
  resolverCoordenadaEndereco,
  type Coordenada,
} from "@/lib/geoDistancia";
import { formatarDistanciaKm } from "@/lib/formatNumbers";
import { formatarHoraBR } from "@/lib/formatDates";

interface RadarRedeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  os: OrdemServico | null;
}

const STATUS_INFO: Record<AlcanceStatus, { label: string; className: string }> = {
  notificado: {
    label: "Aguardando visualização",
    className: "border-slate-200 bg-slate-100 text-slate-600",
  },
  visualizou: {
    label: "Visualizou",
    className: "border-indigo-200 bg-indigo-50 text-indigo-700",
  },
  interessado: {
    label: "Demonstrou interesse",
    className: "border-violet-200 bg-violet-50 text-violet-700",
  },
  aceitou: {
    label: "Aceitou a OS",
    className: "border-emerald-200 bg-emerald-50 text-emerald-700",
  },
};

const iniciais = (nome: string): string =>
  nome
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || "")
    .join("") || "?";

const pontoColeta = (os: OrdemServico | null): OSEndereco | null => {
  if (!os) return null;
  const pontos = (os.enderecos || []).filter((e) => e && (e.endereco || e.bairro || e.cidade));
  if (pontos.length === 0) return null;
  return (
    pontos.find((e) => String(e.tipo || "").includes("coleta") || e.tipo === "origem") ||
    pontos[0]
  );
};

const distanciaAteColeta = (
  prestador: AlcancePrestadorRede,
  coleta: Coordenada | null,
): number | null => {
  const coordPrestador = normalizarCoordenada(prestador.latitude, prestador.longitude);
  if (!coordPrestador || !coleta) return null;
  return estimarDistanciaViariaKm(coordPrestador, coleta);
};

export default function RadarRedeDialog({ open, onOpenChange, os }: RadarRedeDialogProps) {
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [prestadores, setPrestadores] = useState<AlcancePrestadorRede[]>([]);
  const [oportunidadeStatus, setOportunidadeStatus] = useState<string | null>(null);
  const [publicadaEm, setPublicadaEm] = useState<string | null>(null);
  const [reenviadoEm, setReenviadoEm] = useState<string | null>(null);
  const [coletaCoord, setColetaCoord] = useState<Coordenada | null>(null);
  const [resolvendoColeta, setResolvendoColeta] = useState(false);

  const coleta = useMemo(() => pontoColeta(os), [os]);

  const carregar = useCallback(async () => {
    if (!os?.id) return;
    setCarregando(true);
    setErro(null);
    try {
      const alcance = await buscarAlcanceRede(os.id);
      setPrestadores(alcance?.prestadores || []);
      setOportunidadeStatus(alcance?.status_oportunidade || null);
      setPublicadaEm(alcance?.publicada_em || null);
      setReenviadoEm(alcance?.reenviado_em || null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar o Radar da Rede.");
      setPrestadores([]);
    } finally {
      setCarregando(false);
    }
  }, [os?.id]);

  useEffect(() => {
    if (!open) return;
    void carregar();
  }, [open, carregar]);

  // Resolve a coordenada do ponto de coleta (usa lat/lng ou geocodifica).
  useEffect(() => {
    if (!open || !coleta) {
      setColetaCoord(null);
      return;
    }
    const direta = normalizarCoordenada(coleta.latitude, coleta.longitude);
    if (direta) {
      setColetaCoord(direta);
      return;
    }
    let ativo = true;
    setResolvendoColeta(true);
    resolverCoordenadaEndereco(coleta)
      .then((coord) => {
        if (ativo) setColetaCoord(coord);
      })
      .finally(() => {
        if (ativo) setResolvendoColeta(false);
      });
    return () => {
      ativo = false;
    };
  }, [open, coleta]);

  const visualizados = prestadores.filter((p) =>
    ["visualizou", "interessado", "aceitou"].includes(p.status),
  ).length;
  const interessados = prestadores.filter((p) =>
    ["interessado", "aceitou"].includes(p.status),
  ).length;

  const publicadoLabel = reenviadoEm || publicadaEm;
  const semRede = !carregando && !erro && !oportunidadeStatus;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-100 text-violet-700">
              <Radar className="h-4 w-4" />
            </span>
            Radar da Rede
          </DialogTitle>
          <DialogDescription>
            Prestadores elegíveis notificados, visualizações e distância até a coleta
            {os?.numero ? ` — OS ${os.numero}` : ""}.
          </DialogDescription>
        </DialogHeader>

        {carregando ? (
          <div className="flex flex-col items-center justify-center gap-3 py-14 text-muted-foreground">
            <Loader2 className="h-8 w-8 animate-spin text-violet-500" />
            <p className="text-sm font-medium">Lendo o alcance na Rede...</p>
          </div>
        ) : erro ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <UserX className="h-9 w-9 text-red-400" />
            <p className="text-sm font-medium text-red-600">{erro}</p>
            <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void carregar()}>
              <RefreshCw className="h-4 w-4" /> Tentar novamente
            </Button>
          </div>
        ) : semRede ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <Radar className="h-9 w-9 text-slate-300" />
            <p className="text-sm font-semibold text-slate-700">
              Esta OS ainda não foi publicada na Rede de Prestadores.
            </p>
            <p className="text-xs text-muted-foreground">
              Use o botão “Publicar na Rede” para notificar os prestadores elegíveis.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Elegíveis
                </p>
                <p className="text-lg font-black text-slate-800">{prestadores.length}</p>
              </div>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-indigo-600">
                  Visualizaram
                </p>
                <p className="text-lg font-black text-indigo-700">{visualizados}</p>
              </div>
              <div className="rounded-xl border border-violet-200 bg-violet-50 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-violet-600">
                  Interessados
                </p>
                <p className="text-lg font-black text-violet-700">{interessados}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-600">
                  Status
                </p>
                <p className="truncate text-sm font-black capitalize text-emerald-700">
                  {oportunidadeStatus}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3" /> Coleta:{" "}
                {coleta?.bairro || coleta?.cidade || coleta?.endereco || "—"}
              </span>
              {publicadoLabel && (
                <span className="inline-flex items-center gap-1">
                  <Radar className="h-3 w-3" /> Na Rede desde {formatarHoraBR(publicadoLabel)}
                </span>
              )}
              {resolvendoColeta && (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="h-3 w-3 animate-spin" /> Localizando coleta...
                </span>
              )}
            </div>

            <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1">
              {prestadores.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-muted-foreground">
                  <UserX className="h-8 w-8 opacity-40" />
                  <p className="text-sm font-medium">
                    Nenhum prestador elegível encontrado para o veículo desta OS.
                  </p>
                </div>
              ) : (
                prestadores.map((p) => {
                  const info = STATUS_INFO[p.status];
                  const km = distanciaAteColeta(p, coletaCoord);
                  const temGps = Boolean(normalizarCoordenada(p.latitude, p.longitude));
                  return (
                    <div
                      key={p.prestador_id}
                      className="flex items-center gap-3 rounded-xl border border-slate-200 p-2.5 transition-colors hover:bg-slate-50"
                    >
                      <Avatar className="h-9 w-9 border border-slate-200">
                        <AvatarFallback className="bg-violet-50 text-[11px] font-bold text-violet-700">
                          {iniciais(p.nome_completo)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-semibold text-slate-800">
                            {p.nome_completo}
                          </p>
                          <Badge
                            className={`inline-flex items-center gap-1 border px-1.5 py-0 text-[9px] font-bold uppercase ${
                              p.online
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-100 text-slate-500"
                            }`}
                          >
                            {p.online ? (
                              <Wifi className="h-2.5 w-2.5" />
                            ) : (
                              <WifiOff className="h-2.5 w-2.5" />
                            )}
                            {p.online ? "Online" : "Offline"}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {p.veiculo || "Veículo não informado"}
                          {p.placa ? ` · ${p.placa}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge className={`inline-flex items-center gap-1 border px-2 py-0.5 text-[10px] font-semibold ${info.className}`}>
                          {p.status === "aceitou" ? (
                            <CheckCircle2 className="h-3 w-3" />
                          ) : p.status === "interessado" ? (
                            <Hand className="h-3 w-3" />
                          ) : p.status === "visualizou" ? (
                            <Eye className="h-3 w-3" />
                          ) : null}
                          {p.status === "visualizou" && p.em
                            ? `Visualizou às ${formatarHoraBR(p.em)}`
                            : info.label}
                        </Badge>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
                          <Navigation className="h-2.5 w-2.5" />
                          {!temGps
                            ? "GPS não informado"
                            : km != null
                              ? `${formatarDistanciaKm(km)} km`
                              : "Coleta sem localização"}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            className="gap-1.5"
            onClick={() => void carregar()}
            disabled={carregando}
          >
            <RefreshCw className={`h-4 w-4 ${carregando ? "animate-spin" : ""}`} /> Atualizar
          </Button>
          <Button onClick={() => onOpenChange(false)}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
