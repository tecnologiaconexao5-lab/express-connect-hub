import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ShieldAlert,
  CheckCircle2,
  XCircle,
  MapPin,
  Clock,
  User,
  Truck,
  Loader2,
  Ruler,
  MessageSquareWarning,
  Crosshair,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  assinarEventosGeofence,
  carregarPainelGeofence,
  aprovarExcecaoGeofence,
  negarExcecaoGeofence,
  resolverAlertaGeofence,
  TIPO_ALERTA_LABEL,
  TIPO_EVENTO_LABEL,
  SEVERIDADE_LABEL,
  STATUS_ALERTA_LABEL,
  type GeofenceAutorizacao,
  type OperacaoAlerta,
} from "@/services/operacao/geofenceAlertService";
import { acionarGeofenceWatchdog } from "@/services/operacao/geofenceNotificacaoService";

interface GeofenceAlertasPanelProps {
  /** Quando informado, restringe os alertas/exceções à OS. */
  osId?: string | null;
  /** Quando informado, restringe também pela alocação (operações sem OS). */
  alocacaoId?: string | null;
  /** Modo compacto para uso dentro de sheets. */
  compact?: boolean;
  /** Abre o painel operacional da OS ao clicar. */
  onOpenOS?: (osId: string) => void;
  /** Notifica o pai com os dados carregados (fila prioritária da Torre). */
  onData?: (data: { alertas: OperacaoAlerta[]; autorizacoes: GeofenceAutorizacao[] }) => void;
}

const dataHora = (valor?: string | null): string => {
  if (!valor) return "—";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
};

const metros = (valor: number | null | undefined): string =>
  valor == null ? "—" : `${Math.round(valor)} m`;

const coords = (lat: number | null, lng: number | null): string => {
  if (lat == null && lng == null) return "Sem coordenadas";
  return `${lat != null ? lat.toFixed(5) : "—"}, ${lng != null ? lng.toFixed(5) : "—"}`;
};

const SEV_CLASS: Record<string, string> = {
  critica: "bg-red-600 text-white",
  alta: "bg-orange-500 text-white",
  media: "bg-amber-500 text-white",
  baixa: "bg-slate-400 text-white",
};

const STATUS_CLASS: Record<string, string> = {
  aberto: "bg-rose-50 text-rose-700 border-rose-200",
  em_tratativa: "bg-amber-50 text-amber-700 border-amber-200",
  resolvido: "bg-emerald-50 text-emerald-700 border-emerald-200",
  ignorado: "bg-slate-50 text-slate-600 border-slate-200",
};

interface DecisaoPendente {
  autorizacaoId: string;
  acao: "aprovar" | "negar";
  resumo: string;
}

export function GeofenceAlertasPanel({ osId, alocacaoId, compact, onOpenOS, onData }: GeofenceAlertasPanelProps) {
  const [alertas, setAlertas] = useState<OperacaoAlerta[]>([]);
  const [autorizacoes, setAutorizacoes] = useState<GeofenceAutorizacao[]>([]);
  const [loading, setLoading] = useState(true);
  const [processandoId, setProcessandoId] = useState<string | null>(null);
  const [verificando, setVerificando] = useState(false);
  const [decisao, setDecisao] = useState<DecisaoPendente | null>(null);
  const [parecer, setParecer] = useState("");
  const montadoRef = useRef(true);

  const carregar = useCallback(async () => {
    try {
      const data = await carregarPainelGeofence({
        osId: osId ?? undefined,
        alocacaoId: alocacaoId ?? undefined,
      });
      if (!montadoRef.current) return;
      setAlertas(data.alertas);
      setAutorizacoes(data.autorizacoes);
      onData?.(data);
    } catch (e) {
      console.error("[GeofenceAlertasPanel] Falha ao carregar:", e);
    } finally {
      if (montadoRef.current) setLoading(false);
    }
  }, [osId, alocacaoId, onData]);

  useEffect(() => {
    montadoRef.current = true;
    setLoading(true);
    void carregar();
    return () => {
      montadoRef.current = false;
    };
  }, [carregar]);

  // Realtime com debounce curto (evita rajadas de reload em transações).
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsub = assinarEventosGeofence(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void carregar(), 350);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [carregar]);

  const resumo = useMemo(() => {
    const alertasAtivos = alertas.filter((a) => a.status === "aberto" || a.status === "em_tratativa").length;
    return { excecoes: autorizacoes.length, alertas: alertasAtivos, total: autorizacoes.length + alertasAtivos };
  }, [alertas, autorizacoes]);

  const abrirDecisao = (autorizacao: GeofenceAutorizacao, acao: "aprovar" | "negar") => {
    setParecer("");
    setDecisao({
      autorizacaoId: autorizacao.id,
      acao,
      resumo: `${autorizacao.osNumero || "OS"} · ${autorizacao.prestadorNome || "Prestador"}`,
    });
  };

  const confirmarDecisao = async () => {
    if (!decisao) return;
    setProcessandoId(decisao.autorizacaoId);
    const fn = decisao.acao === "aprovar" ? aprovarExcecaoGeofence : negarExcecaoGeofence;
    const res = await fn(decisao.autorizacaoId, parecer.trim() || undefined);
    setProcessandoId(null);
    if (res.ok) {
      setDecisao(null);
      setParecer("");
      await carregar();
    }
  };

  const tratar = async (
    alertaId: string,
    status: "em_tratativa" | "resolvido" | "ignorado",
  ) => {
    setProcessandoId(alertaId);
    const res = await resolverAlertaGeofence(alertaId, status, status === "resolvido" ? "Resolvido na Torre" : undefined);
    setProcessandoId(null);
    if (res.ok) await carregar();
  };

  const verificarAgora = async () => {
    setVerificando(true);
    try {
      const res = await acionarGeofenceWatchdog();
      const wd = res.watchdog;
      if (!wd.ok) {
        toast.error("Não foi possível executar os watchdogs de geofencing.");
      } else if (wd.alertas > 0) {
        toast.success(
          `Watchdogs executados: ${wd.alertas} alerta(s) na janela (${wd.operacoes_avaliadas} operação(ões)).`,
        );
      } else {
        toast.success("Watchdogs executados. Nenhum alerta novo.");
      }
      if (res.aviso) toast.info(res.aviso);
      await carregar();
    } finally {
      setVerificando(false);
    }
  };

  const cardPadding = compact ? "p-2.5" : "p-3";

  const vazio = autorizacoes.length === 0 && alertas.length === 0;

  return (
    <Card className="border-indigo-200 dark:border-indigo-800/60 shadow-sm">
      <CardHeader className="py-3 px-4 border-b bg-card">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="bg-indigo-100 dark:bg-indigo-900/40 p-1.5 rounded-lg shrink-0">
              <ShieldAlert className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
            </div>
            <div className="min-w-0">
              <CardTitle className="text-sm font-bold truncate">Alertas de Geofencing</CardTitle>
              <CardDescription className="text-[10px] truncate">
                Exceções e alertas emitidos pelo App do motorista (fora do raio permitido).
              </CardDescription>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[10px] gap-1 border-indigo-300 text-indigo-700 hover:bg-indigo-50"
              onClick={verificarAgora}
              disabled={verificando}
              title="Executa os watchdogs (GPS, desvio, SLA, parada) e dispara notificações pendentes"
            >
              {verificando ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
              Verificar Alertas Agora
            </Button>
            {resumo.excecoes > 0 && (
              <Badge className="bg-orange-500 text-white text-[9px]">Exceções: {resumo.excecoes}</Badge>
            )}
            {resumo.alertas > 0 && (
              <Badge className="bg-rose-600 text-white text-[9px]">Alertas: {resumo.alertas}</Badge>
            )}
            <Badge variant="outline" className="text-[9px] font-mono bg-indigo-50 dark:bg-indigo-950/30 text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-700">
              AO VIVO
            </Badge>
          </div>
        </div>
      </CardHeader>

      <CardContent className={compact ? "p-2.5 space-y-2" : "p-3 space-y-3"}>
        {loading ? (
          <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
            <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Carregando alertas de geofencing...
          </div>
        ) : vazio ? (
          <div className="flex flex-col items-center justify-center py-6 text-center">
            <CheckCircle2 className="w-8 h-8 text-emerald-400 mb-2 opacity-60" />
            <p className="text-sm font-medium text-muted-foreground">Operação normalizada</p>
            <p className="text-[10px] text-muted-foreground/70">Nenhuma exceção ou alerta de geofencing no momento.</p>
          </div>
        ) : (
          <>
            {/* EXCEÇÕES DE GEOFENCING PENDENTES */}
            {autorizacoes.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-orange-600">
                  Exceções pendentes de autorização ({autorizacoes.length})
                </p>
                {autorizacoes.map((a) => {
                  const busy = processandoId === a.id;
                  return (
                    <div key={a.id} className={`rounded-lg border border-orange-200 bg-orange-50/60 dark:bg-orange-950/20 ${cardPadding}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge className="bg-orange-500 text-white text-[9px]">
                              {TIPO_EVENTO_LABEL[a.tipoEvento] || a.tipoEvento}
                            </Badge>
                            <span className="text-[11px] font-bold truncate">
                              {a.osNumero || (a.osId ? "Operação sem código" : "Sem OS")}
                            </span>
                            {onOpenOS && a.osId && (
                              <button
                                type="button"
                                onClick={() => onOpenOS(a.osId!)}
                                className="text-[10px] font-semibold text-indigo-600 hover:underline"
                              >
                                Abrir Operação Completa
                              </button>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
                            <span className="inline-flex items-center gap-1"><User className="w-3 h-3" />{a.prestadorNome || "Prestador"}</span>
                            <span className="inline-flex items-center gap-1"><Ruler className="w-3 h-3" />{metros(a.distanciaMetros)} (raio {metros(a.raioConfiguradoMetros)})</span>
                            <span className="inline-flex items-center gap-1"><Crosshair className="w-3 h-3" />{coords(a.latitude, a.longitude)}</span>
                            <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />{dataHora(a.solicitadoEm)}</span>
                          </div>
                          <p className="mt-1 flex items-start gap-1 text-[11px] text-slate-700 dark:text-slate-200">
                            <MessageSquareWarning className="w-3 h-3 mt-0.5 shrink-0 text-orange-500" />
                            <span className="line-clamp-3">{a.justificativaMotorista || "Sem justificativa."}</span>
                          </p>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-end gap-1.5">
                        <Button
                          size="sm"
                          className="h-7 text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white"
                          disabled={busy}
                          onClick={() => abrirDecisao(a, "aprovar")}
                        >
                          {busy ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle2 className="w-3 h-3 mr-1" />}
                          Aprovar Exceção
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 text-[10px] border-rose-300 text-rose-700 hover:bg-rose-50"
                          disabled={busy}
                          onClick={() => abrirDecisao(a, "negar")}
                        >
                          {busy ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <XCircle className="w-3 h-3 mr-1" />}
                          Negar Exceção
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* ALERTAS OPERACIONAIS DE GEOFENCING */}
            {alertas.filter((a) => a.tipo !== "excecao_solicitada").length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-600">
                  Alertas operacionais ({alertas.filter((a) => a.tipo !== "excecao_solicitada").length})
                </p>
                {alertas
                  .filter((a) => a.tipo !== "excecao_solicitada")
                  .map((a) => {
                    const busy = processandoId === a.id;
                    return (
                      <div key={a.id} className={`rounded-lg border border-rose-200 bg-rose-50/50 dark:bg-rose-950/20 ${cardPadding}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Badge className={`text-[9px] ${SEV_CLASS[a.severidade] || "bg-slate-400 text-white"}`}>
                                {SEVERIDADE_LABEL[a.severidade] || a.severidade}
                              </Badge>
                              <Badge variant="outline" className={`text-[9px] ${STATUS_CLASS[a.status] || ""}`}>
                                {STATUS_ALERTA_LABEL[a.status] || a.status}
                              </Badge>
                              <span className="text-[11px] font-bold truncate">
                                {TIPO_ALERTA_LABEL[a.tipo] || a.titulo}
                              </span>
                            </div>
                            <div className="mt-1 flex items-center gap-2 flex-wrap text-[10px] text-muted-foreground">
                              {a.osNumero && (
                                <button
                                  type="button"
                                  disabled={!onOpenOS || !a.osId}
                                  onClick={() => a.osId && onOpenOS?.(a.osId)}
                                  className="inline-flex items-center gap-1 font-semibold text-foreground/80 enabled:hover:underline disabled:cursor-default"
                                >
                                  <Truck className="w-3 h-3" />{a.osNumero}
                                </button>
                              )}
                              <span className="inline-flex items-center gap-1"><User className="w-3 h-3" />{a.prestadorNome || "—"}</span>
                              {a.distanciaMetros != null && (
                                <span className="inline-flex items-center gap-1"><Ruler className="w-3 h-3" />{metros(a.distanciaMetros)}{a.raioMetros != null ? ` (raio ${metros(a.raioMetros)})` : ""}</span>
                              )}
                              <span className="inline-flex items-center gap-1"><Crosshair className="w-3 h-3" />{coords(a.latitude, a.longitude)}</span>
                              <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />{dataHora(a.createdAt)}</span>
                            </div>
                            {a.descricao && (
                              <p className="mt-1 flex items-start gap-1 text-[11px] text-slate-700 dark:text-slate-200">
                                <MapPin className="w-3 h-3 mt-0.5 shrink-0 text-rose-500" />
                                <span className="line-clamp-3">{a.descricao}</span>
                              </p>
                            )}
                            {a.operadorResponsavel && (
                              <p className="mt-0.5 text-[9px] text-muted-foreground">Tratativa: {a.operadorResponsavel}</p>
                            )}
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-end gap-1.5">
                          {a.status === "aberto" && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-[10px] border-amber-300 text-amber-700 hover:bg-amber-50"
                              disabled={busy}
                              onClick={() => tratar(a.id, "em_tratativa")}
                            >
                              {busy ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Clock className="w-3 h-3 mr-1" />}
                              Assumir
                            </Button>
                          )}
                          <Button
                            size="sm"
                            className="h-7 text-[10px] bg-emerald-600 hover:bg-emerald-700 text-white"
                            disabled={busy}
                            onClick={() => tratar(a.id, "resolvido")}
                          >
                            {busy ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <CheckCircle2 className="w-3 h-3 mr-1" />}
                            Marcar Resolvido
                          </Button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}
          </>
        )}
      </CardContent>

      {/* PARECER DA TORRE */}
      <Dialog open={!!decisao} onOpenChange={(o) => { if (!o) { setDecisao(null); setParecer(""); } }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-indigo-600" />
              {decisao?.acao === "aprovar" ? "Aprovar Exceção de Geofencing" : "Negar Exceção de Geofencing"}
            </DialogTitle>
            <DialogDescription>
              {decisao?.resumo}. Informe o parecer da Torre (opcional, registrado na auditoria).
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={parecer}
            onChange={(e) => setParecer(e.target.value)}
            placeholder="Parecer da Torre (opcional)..."
            className="min-h-[88px]"
          />
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { setDecisao(null); setParecer(""); }}>
              Cancelar
            </Button>
            <Button
              className={decisao?.acao === "aprovar" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : "bg-rose-600 hover:bg-rose-700 text-white"}
              disabled={!!processandoId}
              onClick={confirmarDecisao}
            >
              {processandoId ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
              {decisao?.acao === "aprovar" ? "Confirmar Aprovação" : "Confirmar Negação"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export default GeofenceAlertasPanel;
