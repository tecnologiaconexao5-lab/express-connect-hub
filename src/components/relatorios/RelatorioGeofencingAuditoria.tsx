import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react";
import {
  ShieldAlert,
  RefreshCw,
  FileSpreadsheet,
  FileText,
  Loader2,
  MapPin,
  Clock,
  CheckCircle2,
  Filter,
  AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { exportToExcel } from "@/utils/excelExport";
import { gerarPDFRelatorioOperacional } from "@/utils/pdfRelatorioOperacional";
import {
  listarClientesComprovantes,
  listarPrestadoresComprovantes,
} from "@/services/comprovantes/comprovantesService";
import {
  consultarAuditoriaGeofencing,
  montarLinhasAuditoriaGeofence,
  montarLinhasPdfAuditoriaGeofence,
  COLUNAS_EXCEL_AUDITORIA_GEOFENCE,
  TIPO_ALERTA_LABEL,
  SEVERIDADE_LABEL,
  STATUS_ALERTA_LABEL,
  type GeofenceAuditoriaFiltros,
  type GeofenceAuditoriaItem,
  type GeofenceAuditoriaResumo,
  type OperacaoAlertaSeveridade,
  type OperacaoAlertaStatus,
} from "@/services/operacao/geofenceAlertService";

const TIPOS_AUDITORIA = [
  "baixa_fora_raio",
  "chegada_fora_raio",
  "excecao_solicitada",
  "gps_ausente",
  "desvio_rota",
  "atraso_sla",
  "parada_prolongada",
];

const SEVERIDADES: OperacaoAlertaSeveridade[] = ["baixa", "media", "alta", "critica"];
const STATUSES: OperacaoAlertaStatus[] = ["aberto", "em_tratativa", "resolvido", "ignorado"];

const hojeISO = (): string => {
  const d = new Date();
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
};

const diasAtrasISO = (dias: number): string => {
  const d = new Date(Date.now() - dias * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
};

const dataHoraBR = (valor?: string | null): string => {
  if (!valor) return "—";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "—";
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

const fmtDistanciaRaio = (it: GeofenceAuditoriaItem): string => {
  if (it.distanciaMetros == null && it.raioMetros == null) return "—";
  const dist = it.distanciaMetros != null ? `${Math.round(it.distanciaMetros)} m` : "—";
  const raio = it.raioMetros != null ? `${Math.round(it.raioMetros)} m` : "—";
  return `${dist} / ${raio}`;
};

const fmtCoords = (it: GeofenceAuditoriaItem): string => {
  if (it.latitude == null && it.longitude == null) return "—";
  const lat = it.latitude != null ? it.latitude.toFixed(5) : "—";
  const lng = it.longitude != null ? it.longitude.toFixed(5) : "—";
  return `${lat}, ${lng}`;
};

interface KpiCardProps {
  titulo: string;
  valor: string | number;
  sub?: string;
  icon: ComponentType<{ className?: string }>;
  tone: string;
}

function KpiCard({ titulo, valor, sub, icon: Icon, tone }: KpiCardProps) {
  return (
    <Card className="border-muted shadow-sm">
      <CardContent className="p-4 flex items-center gap-3">
        <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
          <Icon className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wider text-muted-foreground truncate">{titulo}</p>
          <p className="text-xl font-black tabular-nums text-foreground leading-tight">{valor}</p>
          {sub && <p className="text-[10px] text-muted-foreground truncate">{sub}</p>}
        </div>
      </CardContent>
    </Card>
  );
}

const RESUMO_INICIAL: GeofenceAuditoriaResumo = {
  totalAlertas: 0,
  totalExcecoes: 0,
  totalGeral: 0,
  baixasForaRaio: 0,
  chegadasForaRaio: 0,
  foraDoRaio: 0,
  totalEntregasAuditadas: 0,
  percentualForaRaio: 0,
  excecoesAprovadas: 0,
  excecoesNegadas: 0,
  excecoesPendentes: 0,
  slaMedioMinutos: null,
  porTipo: {},
  porSeveridade: {},
};

export default function RelatorioGeofencingAuditoria() {
  const [filtros, setFiltros] = useState<GeofenceAuditoriaFiltros>({
    dataInicio: diasAtrasISO(30),
    dataFim: hojeISO(),
    clienteId: null,
    unidade: "",
    prestadorId: null,
    tipo: null,
    severidade: null,
    status: null,
  });
  const [itens, setItens] = useState<GeofenceAuditoriaItem[]>([]);
  const [resumo, setResumo] = useState<GeofenceAuditoriaResumo>(RESUMO_INICIAL);
  const [carregando, setCarregando] = useState(true);
  const [exportando, setExportando] = useState(false);
  const [clientes, setClientes] = useState<{ id: string; nome: string }[]>([]);
  const [prestadores, setPrestadores] = useState<{ id: string; nome: string }[]>([]);

  useEffect(() => {
    listarClientesComprovantes().then(setClientes).catch(() => setClientes([]));
    listarPrestadoresComprovantes().then(setPrestadores).catch(() => setPrestadores([]));
  }, []);

  const carregar = useCallback(async (f: GeofenceAuditoriaFiltros) => {
    setCarregando(true);
    try {
      const res = await consultarAuditoriaGeofencing(f);
      setItens(res.itens);
      setResumo(res.resumo);
    } catch (e) {
      console.error("[RelatorioGeofencing] falha:", e);
      toast.error("Não foi possível carregar a auditoria de geofencing.");
      setItens([]);
      setResumo(RESUMO_INICIAL);
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar(filtros);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const periodoLabel = useMemo(() => {
    const ini = filtros.dataInicio ? filtros.dataInicio.split("-").reverse().join("/") : "—";
    const fim = filtros.dataFim ? filtros.dataFim.split("-").reverse().join("/") : "—";
    return `${ini} a ${fim}`;
  }, [filtros.dataInicio, filtros.dataFim]);

  const limpar = () => {
    const limpos: GeofenceAuditoriaFiltros = {
      dataInicio: diasAtrasISO(30),
      dataFim: hojeISO(),
      clienteId: null,
      unidade: "",
      prestadorId: null,
      tipo: null,
      severidade: null,
      status: null,
    };
    setFiltros(limpos);
    void carregar(limpos);
  };

  const aplicar = () => void carregar(filtros);

  const linhas = useMemo(() => montarLinhasAuditoriaGeofence(itens), [itens]);

  const exportarExcel = () => {
    if (itens.length === 0) {
      toast.info("Nenhum registro para exportar no período filtrado.");
      return;
    }
    setExportando(true);
    try {
      exportToExcel(
        linhas as unknown as Record<string, unknown>[],
        [...COLUNAS_EXCEL_AUDITORIA_GEOFENCE],
        "auditoria-geofencing",
        `Auditoria de Geofencing — ${periodoLabel}`,
      );
      toast.success("Excel gerado com sucesso.");
    } catch (e) {
      toast.error(`Falha ao gerar Excel: ${e instanceof Error ? e.message : "erro"}`);
    } finally {
      setExportando(false);
    }
  };

  const exportarPdf = async () => {
    if (itens.length === 0) {
      toast.info("Nenhum registro para exportar no período filtrado.");
      return;
    }
    setExportando(true);
    try {
      const totais = [
        { label: "Total de alertas/exceções", valor: String(resumo.totalGeral), moeda: false },
        { label: "Fora do raio", valor: String(resumo.foraDoRaio), moeda: false },
        {
          label: "Exceções (aprovadas / negadas)",
          valor: `${resumo.excecoesAprovadas} / ${resumo.excecoesNegadas}`,
          moeda: false,
        },
        {
          label: "SLA médio de tratativa",
          valor: resumo.slaMedioMinutos != null ? `${resumo.slaMedioMinutos} min` : "—",
          moeda: false,
        },
      ];

      await gerarPDFRelatorioOperacional({
        titulo: "Auditoria de Geofencing",
        subtitulo: periodoLabel,
        periodo: periodoLabel,
        colunas: COLUNAS_EXCEL_AUDITORIA_GEOFENCE.map((c) => c.header),
        linhas: montarLinhasPdfAuditoriaGeofence(itens),
        totais,
        orientacao: "landscape",
      });
      toast.success("PDF gerado com sucesso.");
    } catch (e) {
      toast.error(`Falha ao gerar PDF: ${e instanceof Error ? e.message : "erro"}`);
    } finally {
      setExportando(false);
    }
  };

  const slaLabel = resumo.slaMedioMinutos != null
    ? `${resumo.slaMedioMinutos} min`
    : "—";

  return (
    <div className="w-full max-w-none space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          titulo="Alertas no Período"
          valor={resumo.totalGeral}
          sub={`${resumo.totalAlertas} alerta(s) · ${resumo.totalExcecoes} exceção(ões)`}
          icon={ShieldAlert}
          tone="bg-indigo-100 text-indigo-700"
        />
        <KpiCard
          titulo="Fora do Raio"
          valor={resumo.foraDoRaio}
          sub={`${resumo.percentualForaRaio}% de ${resumo.totalEntregasAuditadas} entrega(s) auditada(s)`}
          icon={MapPin}
          tone="bg-rose-100 text-rose-700"
        />
        <KpiCard
          titulo="Exceções da Torre"
          valor={`${resumo.excecoesAprovadas} / ${resumo.excecoesNegadas}`}
          sub={`${resumo.excecoesPendentes} pendente(s) de autorização`}
          icon={CheckCircle2}
          tone="bg-emerald-100 text-emerald-700"
        />
        <KpiCard
          titulo="Tempo Médio de Tratativa"
          valor={slaLabel}
          sub="SLA médio entre evento e resposta/resolução"
          icon={Clock}
          tone="bg-amber-100 text-amber-700"
        />
      </div>

      {/* FILTROS */}
      <Card className="border shadow-sm">
        <CardHeader className="py-3 px-4">
          <CardTitle className="text-sm flex items-center gap-2">
            <Filter className="w-4 h-4" /> Filtros de Auditoria
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            <div>
              <label className="text-[11px] text-muted-foreground">Data Início</label>
              <Input
                type="date"
                className="mt-1"
                value={filtros.dataInicio ?? ""}
                onChange={(e) => setFiltros({ ...filtros, dataInicio: e.target.value || null })}
              />
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Data Fim</label>
              <Input
                type="date"
                className="mt-1"
                value={filtros.dataFim ?? ""}
                onChange={(e) => setFiltros({ ...filtros, dataFim: e.target.value || null })}
              />
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Cliente</label>
              <Select
                value={filtros.clienteId ?? "todos"}
                onValueChange={(v) => setFiltros({ ...filtros, clienteId: v === "todos" ? null : v })}
              >
                <SelectTrigger className="mt-1"><SelectValue placeholder="Cliente" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os clientes</SelectItem>
                  {clientes.map((c) => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Unidade de Operação</label>
              <Input
                className="mt-1"
                placeholder="Ex.: Guarulhos"
                value={filtros.unidade ?? ""}
                onChange={(e) => setFiltros({ ...filtros, unidade: e.target.value })}
              />
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Prestador</label>
              <Select
                value={filtros.prestadorId ?? "todos"}
                onValueChange={(v) => setFiltros({ ...filtros, prestadorId: v === "todos" ? null : v })}
              >
                <SelectTrigger className="mt-1"><SelectValue placeholder="Prestador" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os prestadores</SelectItem>
                  {prestadores.map((p) => <SelectItem key={p.id} value={p.id}>{p.nome}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Tipo de Alerta</label>
              <Select
                value={filtros.tipo ?? "todos"}
                onValueChange={(v) => setFiltros({ ...filtros, tipo: v === "todos" ? null : v })}
              >
                <SelectTrigger className="mt-1"><SelectValue placeholder="Tipo" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os tipos</SelectItem>
                  {TIPOS_AUDITORIA.map((t) => (
                    <SelectItem key={t} value={t}>{TIPO_ALERTA_LABEL[t] || t}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Severidade</label>
              <Select
                value={filtros.severidade ?? "todas"}
                onValueChange={(v) => setFiltros({ ...filtros, severidade: v === "todas" ? null : (v as OperacaoAlertaSeveridade) })}
              >
                <SelectTrigger className="mt-1"><SelectValue placeholder="Severidade" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todas">Todas</SelectItem>
                  {SEVERIDADES.map((s) => (
                    <SelectItem key={s} value={s}>{SEVERIDADE_LABEL[s] || s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="text-[11px] text-muted-foreground">Status</label>
              <Select
                value={filtros.status ?? "todos"}
                onValueChange={(v) => setFiltros({ ...filtros, status: v === "todos" ? null : (v as OperacaoAlertaStatus) })}
              >
                <SelectTrigger className="mt-1"><SelectValue placeholder="Status" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos</SelectItem>
                  {STATUSES.map((s) => (
                    <SelectItem key={s} value={s}>{STATUS_ALERTA_LABEL[s] || s}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 mt-4">
            <Button variant="outline" onClick={limpar}>Limpar</Button>
            <Button onClick={aplicar} disabled={carregando} className="gap-2">
              {carregando ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              Aplicar Filtros
            </Button>
            <Button variant="outline" onClick={exportarExcel} disabled={exportando || carregando} className="gap-2">
              <FileSpreadsheet className="w-4 h-4" /> Excel
            </Button>
            <Button variant="outline" onClick={exportarPdf} disabled={exportando || carregando} className="gap-2">
              <FileText className="w-4 h-4" /> PDF
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* TABELA AUDITÁVEL */}
      <Card className="border shadow-sm">
        <CardHeader className="py-3 px-4 flex flex-row items-center justify-between">
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-orange-500" />
            Registros Auditáveis ({itens.length})
          </CardTitle>
          <span className="text-[11px] text-muted-foreground">Período: {periodoLabel}</span>
        </CardHeader>
        <CardContent className="p-0">
          {carregando ? (
            <div className="flex items-center justify-center h-40 text-sm text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin mr-2" /> Carregando auditoria...
            </div>
          ) : itens.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              Nenhum alerta, exceção ou baixa fora do raio no período filtrado.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50 hover:bg-slate-50">
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Data/Hora</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">OS / Escala</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Cliente / Unidade</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Prestador</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Tipo / Severidade</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Distância / Raio (m)</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Coordenadas</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Justificativa</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Operador</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Parecer / Tratativa</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Tempo (min)</TableHead>
                    <TableHead className="text-[10px] uppercase tracking-wider text-slate-500">Status</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {itens.map((it) => (
                    <TableRow key={it.id} className="hover:bg-slate-50/70 align-top">
                      <TableCell className="text-[11px] whitespace-nowrap text-slate-700">{dataHoraBR(it.dataHora)}</TableCell>
                      <TableCell className="text-[11px] font-semibold whitespace-nowrap">{it.osNumero || "—"}</TableCell>
                      <TableCell className="text-[11px] text-slate-700 max-w-[180px]">
                        <p className="truncate" title={it.clienteNome}>{it.clienteNome || "—"}</p>
                        {it.unidade && <p className="text-[10px] text-slate-400 truncate">{it.unidade}</p>}
                      </TableCell>
                      <TableCell className="text-[11px] text-slate-700 max-w-[160px] truncate" title={it.prestadorNome}>
                        {it.prestadorNome || "—"}
                      </TableCell>
                      <TableCell className="text-[11px]">
                        <p className="font-semibold text-slate-800">{TIPO_ALERTA_LABEL[it.tipo] || it.tipo}</p>
                        <Badge className={`mt-0.5 text-[9px] ${SEV_CLASS[it.severidade] || "bg-slate-400 text-white"}`}>
                          {SEVERIDADE_LABEL[it.severidade] || it.severidade}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-[11px] font-mono whitespace-nowrap text-slate-700">{fmtDistanciaRaio(it)}</TableCell>
                      <TableCell className="text-[10px] font-mono whitespace-nowrap text-slate-600">{fmtCoords(it)}</TableCell>
                      <TableCell className="text-[11px] text-slate-700 max-w-[240px]">
                        <span className="line-clamp-2" title={it.justificativa || undefined}>{it.justificativa || "—"}</span>
                      </TableCell>
                      <TableCell className="text-[11px] text-slate-700 max-w-[140px] truncate" title={it.operadorResponsavel || undefined}>
                        {it.operadorResponsavel || "—"}
                      </TableCell>
                      <TableCell className="text-[11px] text-slate-700 max-w-[220px]">
                        <span className="line-clamp-2" title={it.parecerTratativa || undefined}>{it.parecerTratativa || "—"}</span>
                      </TableCell>
                      <TableCell className="text-[11px] font-mono whitespace-nowrap text-slate-700">
                        {it.tempoRespostaMin != null ? it.tempoRespostaMin : "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`text-[9px] ${STATUS_CLASS[it.status] || ""}`}>
                          {STATUS_ALERTA_LABEL[it.status] || it.status}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
