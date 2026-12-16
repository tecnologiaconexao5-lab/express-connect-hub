import { useState, useEffect, useMemo } from "react";
import {
  Package, Truck, MapPin, Clock, AlertTriangle, CheckCircle,
  DollarSign, FileText, Camera, PenTool, ClipboardList,
  Navigation, Calendar, Hash, User, Phone, Mail, Building,
  ArrowRight, ArrowLeft, Receipt, Gauge, History, XCircle, Loader2, Percent, AlertCircle,
  MessageSquare, Send, ShieldAlert, Plus, RefreshCw,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { fromOSRow, OSRow } from "@/lib/dbMappers";
import { obterPosicaoAtual, obterPosicaoAtualPorAlocacao, TrackingPosition } from "@/services/rastreamento/trackingService";
import { AlcanceRedeCard } from "@/components/operacao/AlcanceRedeCard";
import {
  buscarUltimoEnvioRastreio,
  dispararRastreioWhatsApp,
  formatarIndicadorEnvio,
  paradaQuerRastreio,
  telefoneRastreioDaParada,
  type ResultadoEnvioRastreio,
  type UltimoEnvioRastreio,
} from "@/services/rastreamento/rastreioWhatsAppService";
import { buscarPOD, PODData } from "@/services/podService";
import { resolverMidiaPod } from "@/services/comprovantes/podMediaService";
import {
  buscarComprovanteOS,
  type ComprovanteOSResumo,
  type PontoComprovanteOS,
} from "@/services/comprovantes/comprovantesService";
import { obterLabelStatus, obterClasseBadgeStatus } from "@/components/operacao/escalaStatus";
import { TimelineEvent } from "./types";
import { ActionItem, ComprovantePendente, calcularRiscoOperacional } from "@/lib/acoesPrioritarias";
import { extrairIdAlocacaoDeMarcador } from "./markerAdapter";
import { TIMELINE_LABELS, TIMELINE_ICONS, TIMELINE_COLORS, SEVERIDADE_BADGE } from "./timelineVisuals";
import { ChatOperacaoPanel } from "./ChatOperacaoPanel";
import { GeofenceAlertasPanel } from "./GeofenceAlertasPanel";
import { usePermissaoFinanceira } from "@/hooks/usePermissaoFinanceira";
import { formatarDataBR, formatarDataHoraBR } from "@/lib/formatDates";
import {
  TIPOS_OCORRENCIA_TORRE,
  atualizarStatusOcorrenciaTorre,
  criarOcorrenciaTorre,
  listarOcorrenciasOperacao,
  type OcorrenciaTorre,
} from "@/services/operacao/torreOcorridosService";

const fmtFin = (v: number | null | undefined) =>
  v != null ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "Não informado";

const fmtData = (d: string | null | undefined) =>
  formatarDataHoraBR(d) || "Não informado";

const fmtDataShort = (d: string | null | undefined) =>
  formatarDataBR(d) || "—";

const timeAgo = (timestamp: string): string => {
  const diffMs = Date.now() - new Date(timestamp).getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `${diffMin}min`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h`;
  return `${Math.floor(diffH / 24)}d`;
};

/** Rótulos das etapas do App do Motorista (usados no cabeçalho e no painel). */
const ETAPA_APP_LABEL: Record<string, string> = {
  viagem_aceita: "Viagem aceita",
  cheguei_coleta: "Chegou na coleta",
  carregamento_iniciado: "Carregamento iniciado",
  carregamento_finalizado: "Carregamento finalizado",
  romaneio_informado: "Romaneio informado",
  foto_romaneio: "Foto do romaneio",
  km_inicial_informado: "KM inicial",
  saiu_em_rota: "Saiu em rota",
  chegou_entrega: "Chegou na entrega",
  descarregamento_iniciado: "Descarga iniciada",
  descarga_finalizada: "Descarga finalizada",
  km_final_informado: "KM final",
  assinatura_capturada: "Assinatura",
  pod_registrado: "POD registrado",
  servico_finalizado: "Serviço finalizado",
};

/** Formata DD/MM HH:mm em America/Sao_Paulo. */
const dataHoraCurta = (valor?: string | null): string => {
  if (!valor) return "";
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
    .format(d)
    .replace(",", "");
};

interface AlocacaoRow {
  id: string;
  codigo_alocacao: string | null;
  status: string;
  prestador_id: string | null;
  cliente_id?: string | null;
  tipo_veiculo: string | null;
  placa: string | null;
  origem: string | null;
  destino: string | null;
  km_previstos: number | null;
  km_realizados: number | null;
  horario_inicio_real: string | null;
  horario_fim_real: string | null;
  data_escala: string | null;
  aceite_prestador: boolean | null;
  data_aceite: string | null;
  finalizada: boolean | null;
  data_finalizacao: string | null;
  valor_frete: number | null;
  valor_repasse: number | null;
  valor_pedagio: number | null;
  valor_ajudante: number | null;
  valor_adicional: number | null;
  valor_desconto: number | null;
  metadata: Record<string, any> | null;
  observacoes: string | null;
  instrucoes_operacionais: string | null;
}

interface ComposicaoFinanceiraRow {
  id: string;
  os_id: string;
  valor_cliente: number | null;
  valor_prestador: number | null;
  impostos: number | null;
  seguro: number | null;
  pedagio: number | null;
  outros: number | null;
  margem_bruta: number | null;
  margem_liquida: number | null;
  percentual_margem_bruta: number | null;
  percentual_margem_liquida: number | null;
  custos_operacionais: number | null;
}

interface DetalhesOperacaoSheetProps {
  osId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectedOSData: Record<string, any> | null;
  selectedActionItem: ActionItem | null;
  trackingPositions: Record<string, TrackingPosition>;
  contextualTimelineEvents: TimelineEvent[];
  selectedOSOcorrencia: any | null;
  selectedOSComprovante: ComprovantePendente | null;
  resolverCliente?: (id?: string | null) => string;
  resolverPrestador?: (id?: string | null) => string;
}

interface DeliveryProofRow {
  id: string;
  status?: string | null;
  receiver_name?: string | null;
  receiver_document?: string | null;
  receiver_relationship?: string | null;
  photo_url?: string | null;
  foto_canhoto_url?: string | null;
  signature_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  gps_accuracy?: number | null;
  observation?: string | null;
  delivered_at?: string | null;
  created_at?: string | null;
  pin?: string | null;
  foto_entrega_resolvida?: string | null;
  foto_canhoto_resolvida?: string | null;
  assinatura_resolvida?: string | null;
}

interface VolumeMovimentoRow {
  id: string;
  tipo_evento: string;
  foto_path?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  observacao?: string | null;
  registrado_em: string;
  foto_resolvida?: string | null;
}

interface VolumeOSRow {
  id: string;
  status_atual: string;
}

interface EvidenciasOS {
  proofs: DeliveryProofRow[];
  movimentos: VolumeMovimentoRow[];
  volumes: VolumeOSRow[];
}

interface EtapaEvidenciaProps {
  numero: number;
  titulo: string;
  descricao: string;
  concluida: boolean;
  horario?: string | null;
  fotos?: { url: string; label: string }[];
  coords?: { lat?: number | null; lng?: number | null; accuracy?: number | null } | null;
  detalhes?: { label: string; value: string }[];
}

function EtapaEvidencia({ numero, titulo, descricao, concluida, horario, fotos = [], coords, detalhes = [] }: EtapaEvidenciaProps) {
  const fotosValidas = fotos.filter((f) => f.url);
  return (
    <div className={`rounded-xl border p-3 ${concluida ? "border-emerald-200 bg-emerald-50/40" : "border-dashed border-slate-300 bg-muted/10"}`}>
      <div className="flex items-center gap-2">
        <span className={`h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0 ${concluida ? "bg-emerald-500 text-white" : "bg-slate-200 text-slate-600"}`}>
          {numero}
        </span>
        <p className="text-sm font-semibold">{titulo}</p>
        <Badge className={`ml-auto text-[9px] ${concluida ? "bg-emerald-500 text-white" : "bg-amber-400 text-amber-950"}`}>
          {concluida ? "Concluído" : "Aguardando envio pelo App"}
        </Badge>
      </div>
      <p className="text-[11px] text-muted-foreground mt-0.5">{descricao}</p>
      {concluida ? (
        <div className="mt-2 space-y-2">
          {horario && (
            <p className="text-[11px] text-muted-foreground flex items-center gap-1">
              <Clock className="w-3 h-3" /> {dataHoraCurta(horario)}
            </p>
          )}
          {detalhes.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 text-[11px]">
              {detalhes.map((d) => (
                <div key={d.label} className="min-w-0">
                  <p className="text-[9px] uppercase tracking-wider text-muted-foreground">{d.label}</p>
                  <p className="font-medium truncate">{d.value}</p>
                </div>
              ))}
            </div>
          )}
          {coords && (coords.lat != null || coords.lng != null) && (
            <p className="text-[10px] text-muted-foreground flex items-center gap-1">
              <MapPin className="w-3 h-3" />
              {coords.lat != null ? Number(coords.lat).toFixed(6) : "—"}, {coords.lng != null ? Number(coords.lng).toFixed(6) : "—"}
              {coords.accuracy != null ? ` · ±${Math.round(Number(coords.accuracy))} m` : ""}
            </p>
          )}
          {fotosValidas.length > 0 && (
            <div className="grid grid-cols-2 gap-2">
              {fotosValidas.map((f) => (
                <a key={f.label} href={f.url} target="_blank" rel="noreferrer" className="block">
                  <img src={f.url} alt={f.label} className="w-full max-h-44 object-cover rounded-lg border" loading="lazy" />
                  <span className="text-[9px] text-muted-foreground">{f.label}</span>
                </a>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="mt-2 text-[11px] text-amber-700">Aguardando envio pelo App</p>
      )}
    </div>
  );
}

export function DetalhesOperacaoSheet({
  osId,
  open,
  onOpenChange,
  selectedOSData,
  selectedActionItem,
  trackingPositions,
  contextualTimelineEvents,
  selectedOSOcorrencia,
  selectedOSComprovante,
  resolverCliente,
  resolverPrestador,
}: DetalhesOperacaoSheetProps) {
  const [tab, setTab] = useState("visao-geral");
  const [loading, setLoading] = useState(false);
  // UPGRADE-REGRAS: receita e margens restritas a admin máximo ("---" para os demais)
  const { podeVerMargem: verReceitaMargem } = usePermissaoFinanceira();
  const [alocacoes, setAlocacoes] = useState<AlocacaoRow[]>([]);
  const [pod, setPod] = useState<PODData | null>(null);
  const [tracking, setTracking] = useState<TrackingPosition | null>(null);
  const [composicao, setComposicao] = useState<ComposicaoFinanceiraRow | null>(null);
  const [osFull, setOsFull] = useState<Record<string, any> | null>(null);
  const [evidencias, setEvidencias] = useState<EvidenciasOS>({ proofs: [], movimentos: [], volumes: [] });
  const [evidenciasLoading, setEvidenciasLoading] = useState(false);
  // Visão UNIFICADA de comprovantes da OS (mesma fonte da tela/PDF de Comprovantes).
  const [comprovanteOS, setComprovanteOS] = useState<ComprovanteOSResumo | null>(null);
  // ETAPA-5 — Rastreio oficial por WhatsApp (teste + indicador de último envio).
  const [clienteWhatsappRastreio, setClienteWhatsappRastreio] = useState<string | null>(null);
  const [enviandoRastreio, setEnviandoRastreio] = useState(false);
  const [resultadoRastreio, setResultadoRastreio] = useState<ResultadoEnvioRastreio | null>(null);
  const [ultimoRastreio, setUltimoRastreio] = useState<UltimoEnvioRastreio | null>(null);
  const [ocorridosOperacao, setOcorridosOperacao] = useState<OcorrenciaTorre[]>([]);
  const [ocorridosLoading, setOcorridosLoading] = useState(false);
  const [informarProblemaOpen, setInformarProblemaOpen] = useState(false);
  const [novaOcorrencia, setNovaOcorrencia] = useState({
    tipo: "",
    descricao: "",
    severidade: "alta" as "baixa" | "media" | "alta" | "critica",
  });
  const [salvandoOcorrencia, setSalvandoOcorrencia] = useState(false);
  const [atualizandoOcorrenciaId, setAtualizandoOcorrenciaId] = useState<string | null>(null);

  const alocacaoAtiva = useMemo(
    () => alocacoes.find(a => a.status !== "cancelada" && a.status !== "recusada") || alocacoes[0] || null,
    [alocacoes]
  );

  // MISSÃO A25-L — Grupo 2 do mapa (alocação ativa SEM OS):
  // marcadores usam id "aloc-<uuid>". Deriva o uuid real da alocação para
  // resolver o painel por alocacao_id (não existe ordens_servico vinculada).
  const alocSemOSId = osId ? extrairIdAlocacaoDeMarcador(osId) : null;

  useEffect(() => {
    if (!open || !osId) return;
    // Abre sempre na aba "Geral" — evita herdar uma aba de outra operação
    // e deixa o cabeçalho/conteúdo consistentes na transição.
    setTab("visao-geral");
    setLoading(true);
    Promise.all([
      fetchAlocacoes(),
      fetchOSFull(),
    ]).finally(() => setLoading(false));
  }, [open, osId]);

  useEffect(() => {
    if (!alocacaoAtiva) return;
    Promise.all([
      fetchPOD(alocacaoAtiva.id),
      // A25-L: Grupo 2 (sem OS) resolve tracking por alocacao_id; OS normal por os_id
      alocSemOSId
        ? obterPosicaoAtualPorAlocacao(alocSemOSId)
        : obterPosicaoAtual(osId!),
    ]).then(([_, pos]) => { if (pos) setTracking(pos); });
  }, [alocacaoAtiva, alocSemOSId, osId]);

  useEffect(() => {
    if (!alocacaoAtiva) return;
    fetchComposicao();
  }, [alocacaoAtiva]);

  async function fetchAlocacoes() {
    if (!osId) return;
    let query = supabase
      .from("alocacoes_escala")
      .select("*")
      .order("data_escala", { ascending: false });
    // A25-L: id "aloc-<uuid>" → busca a alocação pelo id real
    if (alocSemOSId) query = query.eq("id", alocSemOSId);
    else query = query.eq("ordem_servico_id", osId);
    const { data } = await query;
    if (data) setAlocacoes(data as AlocacaoRow[]);
  }

  async function fetchOSFull() {
    if (!osId || alocSemOSId) return;
    const { data } = await supabase
      .from("ordens_servico")
      .select("*")
      .eq("id", osId)
      .maybeSingle();
    if (data) setOsFull(data);
  }

  async function fetchPOD(alocacaoId: string) {
    const result = await buscarPOD(alocacaoId);
    if (result) setPod(result);
  }

  async function fetchComposicao() {
    if (!osId || alocSemOSId) return;
    const { data } = await supabase
      .from("composicao_financeira_os")
      .select("*")
      .eq("os_id", osId)
      .maybeSingle();
    if (data) setComposicao(data as ComposicaoFinanceiraRow);
  }

  async function fetchOcorridosOperacao() {
    if (!osId) return;
    setOcorridosLoading(true);
    try {
      const lista = await listarOcorrenciasOperacao({
        osId: alocSemOSId ? null : osId,
        alocacaoId: alocacaoAtiva?.id || alocSemOSId,
      });
      setOcorridosOperacao(lista);
    } finally {
      setOcorridosLoading(false);
    }
  }

  // Marcos de comprovação do App (delivery_proofs + volume_movimentacoes).
  async function fetchEvidencias() {
    if (!osId) return;
    setEvidenciasLoading(true);
    try {
      const alocacaoId = alocacaoAtiva?.id;

      // delivery_proofs: tenta por operation_id (sempre existe) e por os_id (se houver).
      const proofsMap = new Map<string, DeliveryProofRow>();
      const coletarProofs = async (builder: PromiseLike<any>) => {
        try {
          const { data } = await builder;
          for (const row of ((data as DeliveryProofRow[]) || [])) {
            if (row?.id) proofsMap.set(row.id, row);
          }
        } catch {
          // Coluna/registro ausente — ignora e segue com a outra fonte.
        }
      };
      if (alocacaoId) {
        await coletarProofs(
          supabase.from("delivery_proofs").select("*").eq("operation_id", alocacaoId).order("created_at", { ascending: false }),
        );
      }
      if (!alocSemOSId) {
        await coletarProofs(
          supabase.from("delivery_proofs").select("*").eq("os_id", osId).order("created_at", { ascending: false }),
        );
      }
      const proofsRaw = Array.from(proofsMap.values());
      const proofs = await Promise.all(
        proofsRaw.map(async (r) => {
          const [foto, canhoto, assinatura] = await Promise.all([
            resolverMidiaPod(r.photo_url),
            resolverMidiaPod(r.foto_canhoto_url),
            resolverMidiaPod(r.signature_url),
          ]);
          return {
            ...r,
            foto_entrega_resolvida: foto,
            foto_canhoto_resolvida: canhoto,
            assinatura_resolvida: assinatura,
          } as DeliveryProofRow;
        }),
      );

      // volume_movimentacoes + os_volumes da OS (só quando há OS real).
      let movimentosRaw: VolumeMovimentoRow[] = [];
      let volumes: VolumeOSRow[] = [];
      if (!alocSemOSId) {
        try {
          const [movRes, volRes] = await Promise.all([
            supabase
              .from("volume_movimentacoes")
              .select("*")
              .eq("ordem_servico_id", osId)
              .order("registrado_em", { ascending: true }),
            supabase.from("os_volumes").select("id, status_atual").eq("ordem_servico_id", osId),
          ]);
          movimentosRaw = (movRes.data as VolumeMovimentoRow[]) || [];
          volumes = (volRes.data as VolumeOSRow[]) || [];
        } catch {
          // Tabelas/colunas opcionais ausentes — mantém o painel de provas.
        }
      }
      const movimentos = await Promise.all(
        movimentosRaw.map(async (m) => ({ ...m, foto_resolvida: await resolverMidiaPod(m.foto_path) })),
      );

      setEvidencias({ proofs, movimentos, volumes });
    } catch (e) {
      console.warn("[Evidências] Falha ao carregar marcos do App:", e);
    } finally {
      setEvidenciasLoading(false);
    }
  }

  // Fonte UNIFICADA de comprovantes (delivery_proofs, rota_paradas, os_historico,
  // alocacoes_escala) — a mesma usada pela tela/PDF de Comprovantes da OS.
  async function fetchComprovanteOS() {
    if (!osId || alocSemOSId) return;
    try {
      const resumo = await buscarComprovanteOS(osId);
      setComprovanteOS(resumo);
    } catch (e) {
      console.warn("[Evidências] Falha ao carregar comprovantes unificados:", e);
    }
  }

  useEffect(() => {
    if (!open || !osId) return;
    void fetchEvidencias();
    void fetchComprovanteOS();
    void fetchOcorridosOperacao();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, osId, alocacaoAtiva?.id]);

  // REALTIME + refresh 5s enquanto o painel está aberto — reflete imediatamente
  // as evidências enviadas pelo App (chegada/coleta/entrega/assinatura).
  useEffect(() => {
    if (!open || !osId) return;
    const recarregar = () => {
      void fetchEvidencias();
      void fetchComprovanteOS();
    };
    const recarregarOcorridos = () => {
      void fetchOcorridosOperacao();
    };
    const canais = [
      supabase
        .channel(`detalhes-evidencias-${osId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs" }, recarregar)
        .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas" }, recarregar)
        .on("postgres_changes", { event: "*", schema: "public", table: "os_historico" }, recarregar)
        .on("postgres_changes", { event: "*", schema: "public", table: "ordens_servico" }, recarregar)
        .on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala" }, recarregar)
        .subscribe(),
      // Canal isolado para os_evidencias (tabela opcional) — não derruba o principal.
      supabase
        .channel(`detalhes-evidencias-osev-${osId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "os_evidencias" }, recarregar)
        .subscribe(),
      supabase
        .channel(`detalhes-ocorridos-${osId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "ocorrencias" }, recarregarOcorridos)
        .subscribe(),
      // Tabela opcional do App: canal separado para não derrubar os demais.
      supabase
        .channel(`detalhes-parada-ocorridas-${osId}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "parada_ocorrencias" }, recarregarOcorridos)
        .subscribe(),
    ];
    const interval = setInterval(recarregar, 5000);
    const intervalOcorridos = setInterval(recarregarOcorridos, 30000);
    return () => {
      clearInterval(interval);
      clearInterval(intervalOcorridos);
      canais.forEach((c) => supabase.removeChannel(c));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, osId, alocacaoAtiva?.id]);

  const liveTracking = useMemo(() => {
    if (!osId) return null;
    // A25-L: Grupo 2 (alocação sem OS) — trackingPositions é indexado por alocacao_id
    if (alocSemOSId) {
      const fromMap = Object.values(trackingPositions).find(
        p => p.alocacao_id === alocSemOSId
      );
      return fromMap || tracking;
    }
    const fromMap = Object.values(trackingPositions).find(
      p => p.os_id === osId && p.alocacao_id
    );
    return fromMap || tracking;
  }, [trackingPositions, tracking, osId, alocSemOSId]);

  const osForm = useMemo(() => {
    if (osFull) {
      const base = fromOSRow(osFull as OSRow);
      return {
        ...base,
        cliente: resolverCliente?.(osFull.cliente) || base.cliente || "",
        prestador: resolverPrestador?.(osFull.prestador) || base.prestador || "",
      };
    }
    return selectedOSData || {};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [osFull, selectedOSData, resolverCliente, resolverPrestador]);

  const etapaApp = useMemo(() => {
    const meta = alocacaoAtiva?.metadata as any;
    return meta?.app_motorista?.etapa_atual || null;
  }, [alocacaoAtiva]);

  const ocorrenciaAtiva = useMemo(() => {
    const aberta = ocorridosOperacao.find((o) =>
      ["aberta", "pendente", "em_analise", "em_tratativa"].includes(String(o.status || "").toLowerCase()),
    );
    return aberta || ocorridosOperacao[0] || selectedOSOcorrencia || null;
  }, [ocorridosOperacao, selectedOSOcorrencia]);

  const pendenciaFields = useMemo(() => {
    const pendencias: { label: string; ok: boolean; severity: "alta" | "media" | "baixa" }[] = [];
    const alocAtiva = alocacaoAtiva && alocacaoAtiva.status !== "cancelada" && alocacaoAtiva.status !== "recusada";
    const exigeEvidencias = alocAtiva &&
      (alocacaoAtiva.status === "em_rota" || alocacaoAtiva.status === "ocorrencia" ||
       alocacaoAtiva.status === "concluida" || alocacaoAtiva.finalizada);
    const comprovanteObrigatorio = (osForm as any)?.comprovanteObrigatorio;

    if (exigeEvidencias && !alocacaoAtiva.finalizada) {
      if (comprovanteObrigatorio !== false) {
        pendencias.push({
          label: "Foto de entrega",
          ok: !!pod?.foto_entrega_url,
          severity: "alta",
        });
        pendencias.push({
          label: "Assinatura do recebedor",
          ok: !!pod?.assinatura_url,
          severity: "alta",
        });
      }
      pendencias.push({
        label: "Canhoto",
        ok: !!pod?.foto_canhoto_url,
        severity: "media",
      });
      pendencias.push({
        label: "Nome do recebedor",
        ok: !!pod?.nome_recebedor && pod.nome_recebedor !== "Motorista",
        severity: "media",
      });
    }
    if (alocacaoAtiva && !alocacaoAtiva.km_realizados && alocacaoAtiva.finalizada) {
      pendencias.push({ label: "KM realizado", ok: false, severity: "media" });
    }
    const ocorrResolvida = ocorrenciaAtiva &&
      ["resolvida", "concluida", "fechada", "encerrada"].includes(String((ocorrenciaAtiva as any).status || "").toLowerCase());
    if (ocorrenciaAtiva && !ocorrResolvida) {
      pendencias.push({ label: "Ocorrência aberta", ok: false, severity: "alta" });
    }
    if (alocacaoAtiva && alocacaoAtiva.status === "em_rota") {
      if (liveTracking) {
        const lastUpdate = liveTracking.captured_at || liveTracking.created_at;
        if (lastUpdate) {
          const minSince = Math.floor((Date.now() - new Date(lastUpdate).getTime()) / 60000);
          pendencias.push({
            label: `GPS (${minSince}min)`,
            ok: minSince < 30,
            severity: minSince > 60 ? "alta" : "media",
          });
        }
      } else {
        pendencias.push({ label: "GPS indisponível", ok: false, severity: "alta" });
      }
    }
    return pendencias;
  }, [alocacaoAtiva, pod, ocorrenciaAtiva, liveTracking, osForm]);

  const pendenciasCount = pendenciaFields.filter(p => !p.ok).length;
  const pendenciasResolvidas = pendenciaFields.length - pendenciasCount;

  const isAtrasada = selectedOSData?.previsaoTermino
    ? new Date(selectedOSData.previsaoTermino).getTime() < Date.now()
    : false;
  const isConcluida = selectedOSData?.status === "finalizada" || selectedOSData?.status === "concluida";

  const gpsBadgeInfo = useMemo(() => {
    if (!liveTracking) return null;
    const lastUpdate = liveTracking.captured_at || liveTracking.created_at;
    const minSince = lastUpdate ? Math.floor((Date.now() - new Date(lastUpdate).getTime()) / 60000) : null;
    if (minSince === null) return { label: "GPS Desconhecido", cls: "bg-slate-400 text-white" };
    if (minSince <= 15) return { label: "GPS Atualizado", cls: "bg-emerald-500 text-white" };
    if (minSince <= 60) return { label: "GPS Antigo", cls: "bg-amber-500 text-white" };
    return { label: "GPS Muito Antigo", cls: "bg-rose-500 text-white" };
  }, [liveTracking]);

  const slaInfo = useMemo(() => {
    if (isConcluida) return { label: "SLA Concluído", cls: "bg-blue-500 text-white" };
    if (isAtrasada) return { label: "SLA Atrasado", cls: "bg-rose-600 text-white" };
    const previsao = selectedOSData?.previsaoTermino;
    if (previsao && calcularRiscoOperacional(previsao, selectedOSData?.status)) {
      return { label: "SLA em Risco", cls: "bg-orange-500 text-white" };
    }
    if (!previsao) return { label: "SLA sem Previsão", cls: "bg-slate-400 text-white" };
    return { label: "SLA no Prazo", cls: "bg-emerald-500 text-white" };
  }, [isConcluida, isAtrasada, selectedOSData]);

  // Status exibido no cabeçalho: reflete a operação REAL (etapa do App / status
  // da programação) e nunca mostra "pendente" quando a OS já está em andamento.
  const statusExibicao = useMemo(() => {
    const osStatusRaw = String((osForm as any)?.status || "").trim();
    if (isConcluida) return { label: "Concluída", cls: "bg-emerald-500 text-white" };
    if (isAtrasada) return { label: "Atrasada", cls: "bg-rose-500 text-white" };
    if (etapaApp) return { label: ETAPA_APP_LABEL[etapaApp] || etapaApp, cls: "bg-indigo-500 text-white" };
    if (alocacaoAtiva?.status) return { label: obterLabelStatus(alocacaoAtiva.status), cls: "bg-blue-500 text-white" };
    const norm = osStatusRaw.toLowerCase();
    if (!osStatusRaw || norm === "pendente" || norm === "em_analise" || norm === "rascunho") {
      return { label: "Em andamento", cls: "bg-blue-500 text-white" };
    }
    return { label: osStatusRaw, cls: "bg-blue-500 text-white" };
  }, [isConcluida, isAtrasada, etapaApp, alocacaoAtiva, osForm]);

  const InfoRow = ({ icon, label, value, mono }: { icon: React.ReactNode; label: string; value: string; mono?: boolean }) => (
    <div className="flex items-center gap-3 py-2 border-b border-border/30 last:border-0">
      <span className="w-7 h-7 rounded-lg bg-muted/30 flex items-center justify-center text-muted-foreground shrink-0">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{label}</p>
        <p className={`text-sm font-medium text-foreground truncate ${mono ? "font-mono tabular-nums" : ""}`}>{value}</p>
      </div>
    </div>
  );

  const SectionDivider = ({ title }: { title: string }) => (
    <div className="flex items-center gap-2 py-1">
      <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/50">{title}</span>
      <div className="flex-1 h-px bg-border/30" />
    </div>
  );

  const EmptyState = ({ message }: { message: string }) => (
    <div className="flex flex-col items-center justify-center py-8 text-muted-foreground">
      <XCircle className="w-8 h-8 mb-2 opacity-30" />
      <p className="text-sm font-medium">{message}</p>
    </div>
  );

  const enderecosOS = useMemo(() => {
    const raw = (osForm as any)?.enderecos || (osFull as any)?.enderecos;
    const normalizar = (lista: unknown): Record<string, unknown>[] =>
      Array.isArray(lista)
        ? (lista.filter(Boolean) as Record<string, unknown>[])
        : [];
    if (!raw) return [];
    if (Array.isArray(raw)) return normalizar(raw);
    if (typeof raw === "string") {
      try { return normalizar(JSON.parse(raw)); } catch { return []; }
    }
    return [];
  }, [osForm, osFull]);

  // ETAPA-5 — Parada de destino + telefone para o rastreio (fallback cliente).
  const paradaRastreio = useMemo<Record<string, unknown> | null>(() => {
    if (enderecosOS.length === 0) return null;
    for (let i = enderecosOS.length - 1; i >= 0; i--) {
      const t = String((enderecosOS[i] as Record<string, unknown>)?.tipo ?? "").toLowerCase();
      if (t.includes("entrega") || t.includes("destino")) {
        return enderecosOS[i] as Record<string, unknown>;
      }
    }
    return enderecosOS[enderecosOS.length - 1] as Record<string, unknown>;
  }, [enderecosOS]);

  const telefoneRastreio = useMemo(
    () => telefoneRastreioDaParada(paradaRastreio, clienteWhatsappRastreio),
    [paradaRastreio, clienteWhatsappRastreio],
  );
  const querRastreio = useMemo(() => paradaQuerRastreio(paradaRastreio), [paradaRastreio]);

  useEffect(() => {
    if (!osId) {
      setUltimoRastreio(null);
      setClienteWhatsappRastreio(null);
      setResultadoRastreio(null);
      return;
    }
    let ativo = true;
    setResultadoRastreio(null);
    buscarUltimoEnvioRastreio(osId).then((r) => {
      if (ativo) setUltimoRastreio(r);
    });

    const clienteId = String((osFull as Record<string, unknown> | null)?.["cliente"] ?? "").trim();
    const uuidValido =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clienteId);
    if (uuidValido) {
      supabase
        .from("clientes")
        .select("whatsapp,telefone")
        .eq("id", clienteId)
        .maybeSingle()
        .then(({ data }) => {
          if (!ativo) return;
          const row = data as { whatsapp?: string | null; telefone?: string | null } | null;
          setClienteWhatsappRastreio(row?.whatsapp || row?.telefone || null);
        });
    } else {
      setClienteWhatsappRastreio(null);
    }
    return () => { ativo = false; };
  }, [osId, osFull]);

  const testarRastreioWhatsApp = async () => {
    if (!osId) return;
    if (!telefoneRastreio) {
      toast.error("Nenhum telefone de WhatsApp disponível para esta OS.");
      return;
    }
    setEnviandoRastreio(true);
    try {
      const numeroOS =
        (osForm as Record<string, unknown> | null)?.["numero"] ??
        (osFull as Record<string, unknown> | null)?.["numero"] ??
        null;
      const destino = paradaRastreio
        ? [paradaRastreio["bairro"], paradaRastreio["cidade"]].filter(Boolean).join(", ")
        : null;
      const res = await dispararRastreioWhatsApp({
        osId,
        marco: "teste",
        telefone: telefoneRastreio,
        numeroOS: numeroOS ? String(numeroOS) : null,
        destino: destino || null,
        forcar: true,
      });
      setResultadoRastreio(res);
      if (res.ok) {
        setUltimoRastreio({
          marco: "teste",
          sentAt: res.sentAt || new Date().toISOString(),
          telefone: res.telefone || null,
        });
        toast.success(`Rastreio de teste enviado${res.telefone ? ` para ${res.telefone}` : ""}.`);
      } else {
        toast.error(res.motivo || "Falha ao enviar o rastreio de teste.");
      }
    } finally {
      setEnviandoRastreio(false);
    }
  };

  // ===== Marcos de Comprovação Operacional (Evidências) =====
  const chegadaEvidencia = useMemo(
    () =>
      evidencias.movimentos.find((m) => m.tipo_evento === "conferencia_coleta") ||
      evidencias.movimentos.find((m) => m.tipo_evento === "carregamento") ||
      null,
    [evidencias.movimentos],
  );

  const retiradaEvidencia = useMemo(
    () => evidencias.movimentos.find((m) => m.tipo_evento === "carregamento") || null,
    [evidencias.movimentos],
  );

  const volumesResumo = useMemo(() => {
    const total = evidencias.volumes.length;
    const conferidos = evidencias.volumes.filter((v) => v.status_atual && v.status_atual !== "aguardando_coleta").length;
    return { total, conferidos };
  }, [evidencias.volumes]);

  const entregaEvidencia = useMemo(() => {
    const prova = evidencias.proofs.find(
      (p) => p.foto_entrega_resolvida || p.foto_canhoto_resolvida || p.assinatura_resolvida || p.delivered_at,
    );
    if (prova) {
      return {
        foto: prova.foto_entrega_resolvida || null,
        canhoto: prova.foto_canhoto_resolvida || null,
        assinatura: prova.assinatura_resolvida || null,
        recebedor: prova.receiver_name || null,
        documento: prova.receiver_document || null,
        pin: prova.pin || null,
        quando: prova.delivered_at || prova.created_at || null,
        status: prova.status || null,
        coords: { lat: prova.latitude, lng: prova.longitude, accuracy: prova.gps_accuracy },
      };
    }
    if (pod) {
      return {
        foto: pod.foto_entrega_url || null,
        canhoto: pod.foto_canhoto_url || null,
        assinatura: pod.assinatura_url || null,
        recebedor: pod.nome_recebedor || null,
        documento: pod.documento_recebedor || null,
        pin: null,
        quando: pod.data_hora_entrega || null,
        status: pod.status || null,
        coords: { lat: pod.latitude, lng: pod.longitude, accuracy: undefined },
      };
    }
    return null;
  }, [evidencias.proofs, pod]);

  const ocorrenciasEvidencia = useMemo(() => {
    const movs = evidencias.movimentos.filter((m) =>
      ["recusa", "retorno_base", "divergencia"].includes(m.tipo_evento),
    );
    const proofs = evidencias.proofs.filter((p) =>
      ["not_delivered", "delivered_with_note", "recusado", "devolucao"].includes(String(p.status || "").toLowerCase()),
    );
    return { movs, proofs };
  }, [evidencias]);

  // Pontos da execução (mesma fonte do comprovante/PDF) — coleta e entrega reais.
  const coletaPontoUnificado = useMemo<PontoComprovanteOS | null>(
    () => comprovanteOS?.pontos.find((p) => p.tipo === "coleta") ?? null,
    [comprovanteOS],
  );
  const entregaPontoUnificado = useMemo<PontoComprovanteOS | null>(() => {
    const entregas = comprovanteOS?.pontos.filter((p) => p.tipo === "entrega") ?? [];
    return entregas.find((p) => p.podId) ?? entregas[entregas.length - 1] ?? null;
  }, [comprovanteOS]);

  const fotosColetaChegada = useMemo(
    () => (coletaPontoUnificado?.evidencia ?? []).filter((e) => /chegada/i.test(e.label)),
    [coletaPontoUnificado],
  );
  const fotosColetaRetirada = useMemo(
    () => (coletaPontoUnificado?.evidencia ?? []).filter((e) => /coleta|retirada/i.test(e.label)),
    [coletaPontoUnificado],
  );

  const tituloOperacao =
    alocacaoAtiva?.codigo_alocacao ||
    selectedActionItem?.os ||
    osForm?.numero ||
    (osFull as Record<string, unknown> | null)?.["numero"] ||
    "Operação sem código";

  const numeroOsVinculada =
    osForm?.numero ||
    (osFull as Record<string, unknown> | null)?.["numero"] ||
    selectedActionItem?.os ||
    null;

  const abrirInformarProblema = () => {
    setNovaOcorrencia({ tipo: "", descricao: "", severidade: "alta" });
    setInformarProblemaOpen(true);
  };

  const salvarProblema = async () => {
    if (!novaOcorrencia.tipo || !novaOcorrencia.descricao.trim()) {
      toast.error("Informe o tipo e a descrição do problema.");
      return;
    }
    setSalvandoOcorrencia(true);
    try {
      const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const clienteRaw = String(
        (osFull as Record<string, unknown> | null)?.["cliente_id"] ||
        (osFull as Record<string, unknown> | null)?.["cliente"] ||
        (osForm as Record<string, unknown> | null)?.["clienteId"] ||
        alocacaoAtiva?.cliente_id ||
        "",
      ).trim();
      const prestadorIdRaw = String(alocacaoAtiva?.prestador_id || "").trim();
      const prestadorNome =
        selectedActionItem?.prestador && selectedActionItem.prestador !== "—"
          ? selectedActionItem.prestador
          : resolverPrestador?.(alocacaoAtiva?.prestador_id);
      const res = await criarOcorrenciaTorre({
        osId: alocSemOSId ? null : osId,
        alocacaoId: alocacaoAtiva?.id || alocSemOSId,
        prestadorId: uuidRe.test(prestadorIdRaw) ? prestadorIdRaw : null,
        prestadorNome: prestadorNome && prestadorNome !== "—" ? prestadorNome : null,
        clienteId: uuidRe.test(clienteRaw) ? clienteRaw : null,
        codigoAlocacao: alocacaoAtiva?.codigo_alocacao || null,
        osNumero: numeroOsVinculada ? String(numeroOsVinculada) : null,
        tipo: novaOcorrencia.tipo,
        descricao: novaOcorrencia.descricao.trim(),
        severidade: novaOcorrencia.severidade,
        prioridade: novaOcorrencia.severidade,
      });
      if (!res.sucesso) {
        toast.error(res.erro || "Não foi possível registrar o problema.");
        return;
      }
      toast.success("Problema registrado e enviado para a Torre.");
      setInformarProblemaOpen(false);
      setNovaOcorrencia({ tipo: "", descricao: "", severidade: "alta" });
      await fetchOcorridosOperacao();
    } finally {
      setSalvandoOcorrencia(false);
    }
  };

  const resolverOcorrido = async (id: string) => {
    setAtualizandoOcorrenciaId(id);
    try {
      const res = await atualizarStatusOcorrenciaTorre(id, "resolvida");
      if (!res.sucesso) {
        toast.error(res.erro || "Não foi possível resolver o ocorrido.");
        return;
      }
      toast.success("Ocorrido resolvido.");
      await fetchOcorridosOperacao();
    } finally {
      setAtualizandoOcorrenciaId(null);
    }
  };

  if (!osId) return null;

  return (
    <>
    <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="w-[98vw] max-w-[1720px] h-[95vh] overflow-hidden p-0 gap-0 rounded-2xl border-slate-200 bg-slate-50 shadow-2xl flex flex-col"
        >
          <div className="flex flex-col h-full">
          <DialogHeader className="sticky top-0 z-20 px-5 pt-4 pb-2 border-b bg-white/95 backdrop-blur shrink-0">
            <div className="flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1 flex-wrap">
                  <Package className="w-5 h-5 text-indigo-500 shrink-0" />
                  <DialogTitle className="text-base font-black tracking-tight truncate">
                    {tituloOperacao}
                  </DialogTitle>
                  <Badge className={`${statusExibicao.cls} text-[10px]`}>
                    {statusExibicao.label}
                  </Badge>
                  {selectedActionItem && (
                    <Badge
                      className={`text-[10px] ${
                        selectedActionItem.prioridade === "critica" ? "bg-red-600 text-white"
                        : selectedActionItem.prioridade === "alta" ? "bg-orange-500 text-white"
                        : selectedActionItem.prioridade === "media" ? "bg-yellow-500 text-white"
                        : "bg-slate-400 text-white"
                      }`}
                    >
                      {selectedActionItem.prioridade}
                    </Badge>
                  )}
                  {alocacaoAtiva?.codigo_alocacao && numeroOsVinculada && String(numeroOsVinculada) !== alocacaoAtiva.codigo_alocacao && (
                    <Badge variant="outline" className="text-[10px] font-mono">
                      OS {numeroOsVinculada}
                    </Badge>
                  )}
                </div>
                <DialogDescription className="text-xs flex items-center gap-2 flex-wrap">
                  <span>
                    {selectedActionItem?.cliente ||
                      osForm?.cliente ||
                      (alocacaoAtiva?.metadata as any)?.app_motorista?.cliente_nome ||
                      "—"}
                  </span>
                  {(() => {
                    const prestadorNome = selectedActionItem?.prestador && selectedActionItem.prestador !== "—"
                      ? selectedActionItem.prestador
                      : resolverPrestador?.(alocacaoAtiva?.prestador_id);
                    if (!prestadorNome || prestadorNome === "—") return null;
                    return (
                      <>
                        <span className="text-muted-foreground/40">•</span>
                        <span>{prestadorNome}</span>
                      </>
                    );
                  })()}
                  {alocacaoAtiva?.placa && (
                    <>
                      <span className="text-muted-foreground/40">•</span>
                      <span className="font-mono">{alocacaoAtiva.placa}</span>
                    </>
                  )}
                  {alocacaoAtiva?.tipo_veiculo && (
                    <>
                      <span className="text-muted-foreground/40">•</span>
                      <span>{alocacaoAtiva.tipo_veiculo}</span>
                    </>
                  )}
                </DialogDescription>
              </div>
              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 border-rose-200 bg-rose-50 text-[11px] font-bold text-rose-700 hover:bg-rose-100"
                  onClick={abrirInformarProblema}
                >
                  <Plus className="w-3.5 h-3.5" /> Informar problema
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 gap-1.5 text-[11px] font-bold"
                  onClick={() => onOpenChange(false)}
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Voltar ao Mapa
                </Button>
              </div>
            </div>
          </DialogHeader>

          {!loading && (
              <div className="px-5 py-2 border-b bg-muted/20 flex items-center gap-1.5 flex-wrap shrink-0">
              <Badge className={slaInfo.cls}>{slaInfo.label}</Badge>
              {alocacaoAtiva?.status === "em_rota" && (
                gpsBadgeInfo
                  ? <Badge className={gpsBadgeInfo.cls}>{gpsBadgeInfo.label}</Badge>
                  : <Badge className="bg-rose-500 text-white">GPS Offline</Badge>
              )}
              <Badge className={pendenciasCount > 0 ? "bg-amber-500 text-white" : "bg-emerald-500 text-white"}>
                {pendenciasCount > 0 ? (
                  <>
                    <AlertCircle className="w-3 h-3 mr-1" />
                    {pendenciasCount} pendência{pendenciasCount > 1 ? "s" : ""}
                  </>
                ) : "Sem pendências"}
              </Badge>
              {alocacaoAtiva?.status === "em_rota" && liveTracking && (
                <Badge className="bg-slate-500 text-white">
                  <Navigation className="w-3 h-3 mr-1" />
                  {liveTracking.velocidade != null && liveTracking.velocidade > 0 ? `${liveTracking.velocidade} km/h` : "Parado"}
                </Badge>
              )}
            </div>
          )}

          {loading ? (
            <div className="flex-1 flex items-center justify-center">
              <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
            </div>
          ) : (
            <Tabs value={tab} onValueChange={setTab} className="flex-1 flex flex-col min-h-0">
              <TabsList className="w-full justify-start rounded-none border-b bg-background px-5 py-0 h-auto gap-0 shrink-0 overflow-x-auto">
                {[
                  { value: "visao-geral", label: "Geral", icon: Package },
                  { value: "detalhes", label: "Detalhes", icon: Building },
                  { value: "alocacao", label: "Programação", icon: Truck },
                  { value: "rastreamento", label: "GPS", icon: Navigation },
                  { value: "evidencias", label: "Evidências", icon: Camera },
                  { value: "ocorridos", label: "Ocorridos", icon: AlertTriangle },
                  { value: "geofencing", label: "Geofencing", icon: ShieldAlert },
                  { value: "financeiro", label: "Financeiro", icon: DollarSign },
                  { value: "timeline", label: "Timeline", icon: History },
                  { value: "mensagens", label: "Mensagens", icon: MessageSquare },
                ].map(t => (
                  <TabsTrigger
                    key={t.value}
                    value={t.value}
                    className="rounded-none border-b-2 border-transparent px-3 py-2.5 text-[11px] font-semibold gap-1.5 shrink-0 text-slate-600 hover:text-slate-900 hover:bg-transparent data-[state=active]:border-orange-500 data-[state=active]:text-orange-700 data-[state=active]:bg-orange-50 data-[state=active]:shadow-none"
                  >
                    <t.icon className="w-3.5 h-3.5" />
                    {t.label}
                  </TabsTrigger>
                ))}
              </TabsList>

              <div className="flex-1 overflow-y-auto px-5 py-4">
                {/* TAB 1 — VISÃO GERAL */}
                <TabsContent value="visao-geral" className="mt-0 space-y-5">
                  <div>
                    <SectionDivider title="Resumo Executivo" />
                    <div className="grid grid-cols-3 gap-2 mb-3">
                      <div className="bg-muted/10 rounded-lg p-2.5 text-center">
                        <p className="text-xl font-black text-foreground tabular-nums">{pendenciasResolvidas}/{pendenciaFields.length}</p>
                        <p className="text-[9px] uppercase tracking-wider text-muted-foreground">Checklist</p>
                      </div>
                      <div className="bg-muted/10 rounded-lg p-2.5 text-center">
                        <p className={`text-xl font-black tabular-nums ${pod ? "text-emerald-500" : "text-rose-500"}`}>{pod ? "OK" : "—"}</p>
                        <p className="text-[9px] uppercase tracking-wider text-muted-foreground">POD</p>
                      </div>
                      <div className="bg-muted/10 rounded-lg p-2.5 text-center">
                        <p className={`text-xl font-black tabular-nums ${gpsBadgeInfo ? (gpsBadgeInfo.cls.includes("emerald") ? "text-emerald-500" : gpsBadgeInfo.cls.includes("amber") ? "text-amber-500" : "text-rose-500") : alocacaoAtiva?.status === "em_rota" ? "text-rose-500" : "text-slate-400"}`}>
                          {gpsBadgeInfo ? gpsBadgeInfo.label.replace("GPS ", "") : alocacaoAtiva?.status === "em_rota" ? "OFF" : "—"}
                        </p>
                        <p className="text-[9px] uppercase tracking-wider text-muted-foreground">GPS</p>
                      </div>
                    </div>
                    {pendenciaFields.length > 0 && (
                      <div className="px-1">
                        <div className="flex items-center justify-between text-[10px] text-muted-foreground mb-1">
                          <span>Itens de conformidade</span>
                          <span className="font-semibold text-foreground tabular-nums">
                            {Math.round((pendenciasResolvidas / pendenciaFields.length) * 100)}%
                          </span>
                        </div>
                        <Progress value={(pendenciasResolvidas / pendenciaFields.length) * 100} className="h-2" />
                      </div>
                    )}
                  </div>

                  <div>
                    <SectionDivider title="Status da Operação" />
                    <InfoRow icon={<Package className="w-4 h-4" />} label="OS" value={tituloOperacao} />
                    <InfoRow icon={<Gauge className="w-4 h-4" />} label="Status Operacional" value={statusExibicao.label} />
                    {alocacaoAtiva && (
                      <InfoRow icon={<CheckCircle className="w-4 h-4" />} label="Status Programação" value={obterLabelStatus(alocacaoAtiva.status)} />
                    )}
                    {etapaApp && (
                      <InfoRow icon={<ArrowRight className="w-4 h-4" />} label="Etapa no App" value={ETAPA_APP_LABEL[etapaApp] || etapaApp} />
                    )}
                    <InfoRow icon={<Hash className="w-4 h-4" />} label="Prioridade" value={osForm?.prioridade || "—"} />
                    <InfoRow icon={<User className="w-4 h-4" />} label="Responsável" value={osForm?.responsavel || "—"} />
                    {selectedOSData?.previsaoTermino && (
                      <InfoRow icon={<Clock className="w-4 h-4" />} label="Previsão de Término" value={fmtData(selectedOSData.previsaoTermino)} />
                    )}
                  </div>

                  <div>
                    <SectionDivider title="Prestador e Veículo" />
                    <InfoRow icon={<User className="w-4 h-4" />} label="Prestador" value={selectedActionItem?.prestador || resolverPrestador?.(alocacaoAtiva?.prestador_id) || "—"} />
                    <InfoRow icon={<Truck className="w-4 h-4" />} label="Tipo de Veículo" value={alocacaoAtiva?.tipo_veiculo || osForm?.veiculoTipo || "—"} />
                    <InfoRow icon={<Hash className="w-4 h-4" />} label="Placa" value={alocacaoAtiva?.placa || "—"} />
                  </div>

                  <div>
                    <SectionDivider title="Datas" />
                    <InfoRow icon={<Calendar className="w-4 h-4" />} label="Data Programada" value={fmtDataShort(osForm?.dataProgramada)} />
                    <InfoRow icon={<Calendar className="w-4 h-4" />} label="Início Real" value={alocacaoAtiva?.horario_inicio_real ? fmtData(alocacaoAtiva.horario_inicio_real) : "Não iniciado"} />
                    <InfoRow icon={<Calendar className="w-4 h-4" />} label="Fim Real" value={alocacaoAtiva?.horario_fim_real ? fmtData(alocacaoAtiva.horario_fim_real) : "—"} />
                    <InfoRow icon={<Gauge className="w-4 h-4" />} label="KM Previsto" value={alocacaoAtiva?.km_previstos != null ? `${alocacaoAtiva.km_previstos} km` : "—"} mono />
                    <InfoRow icon={<Gauge className="w-4 h-4" />} label="KM Realizado" value={alocacaoAtiva?.km_realizados != null ? `${alocacaoAtiva.km_realizados} km` : "—"} mono />
                  </div>

                  <div>
                    <SectionDivider title="Pendências Operacionais" />
                    {pendenciaFields.length === 0 ? (
                      <p className="text-sm text-muted-foreground py-2">Nenhuma pendência detectada.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {pendenciaFields.map((p, i) => (
                          <div key={i} className="flex items-center gap-2 text-sm">
                            {p.ok ? (
                              <CheckCircle className="w-4 h-4 text-emerald-500 shrink-0" />
                            ) : (
                              <XCircle className={`w-4 h-4 shrink-0 ${p.severity === "alta" ? "text-rose-500" : "text-amber-500"}`} />
                            )}
                            <span className={p.ok ? "text-muted-foreground" : "text-foreground font-medium"}>{p.label}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {osForm?.observacoesGerais && (
                    <div>
                      <SectionDivider title="Observações" />
                      <p className="text-sm text-muted-foreground bg-muted/20 rounded-lg p-3">{osForm.observacoesGerais}</p>
                    </div>
                  )}
                </TabsContent>

                {/* TAB 2 — DETALHES */}
                <TabsContent value="detalhes" className="mt-0 space-y-5">
                  <div>
                    <SectionDivider title="Origem e Destino" />
                    <InfoRow icon={<MapPin className="w-4 h-4" />} label="Origem" value={alocacaoAtiva?.origem || osForm?.unidade || "—"} />
                    <InfoRow icon={<MapPin className="w-4 h-4" />} label="Destino" value={alocacaoAtiva?.destino || "—"} />
                  </div>

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                          <MessageSquare className="h-3.5 w-3.5" /> Rastreio por WhatsApp
                        </p>
                        <p className="mt-0.5 text-[10px] text-muted-foreground">
                          {querRastreio ? "Chave ligada na parada de destino" : "Chave desligada na parada"}
                          {" · "}
                          {telefoneRastreio ? `WhatsApp: ${telefoneRastreio}` : "sem telefone/WhatsApp"}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 border-emerald-300 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                        onClick={testarRastreioWhatsApp}
                        disabled={enviandoRastreio || !telefoneRastreio}
                      >
                        {enviandoRastreio
                          ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                          : <Send className="mr-1.5 h-3.5 w-3.5" />}
                        Testar Rastreio no WhatsApp
                      </Button>
                    </div>
                    {(resultadoRastreio || ultimoRastreio) && (
                      <p className={`mt-2 flex items-center gap-1 text-[10px] font-medium ${(resultadoRastreio ? !resultadoRastreio.ok : false) ? "text-rose-600" : "text-emerald-700"}`}>
                        <CheckCircle className="h-3 w-3" />
                        {formatarIndicadorEnvio(resultadoRastreio || ultimoRastreio)}
                      </p>
                    )}
                  </div>

                  {enderecosOS.length > 0 && (
                    <div>
                      <SectionDivider title={`Endereços (${enderecosOS.length})`} />
                      <div className="space-y-2">
                        {enderecosOS.map((end: any, i: number) => (
                          <Card key={i} className="bg-muted/10 border-border/30">
                            <CardContent className="p-3">
                              <div className="flex items-center gap-2 mb-1">
                                <Badge variant="outline" className="text-[10px]">
                                  {end?.tipo || `Parada ${i + 1}`}
                                </Badge>
                                <span className="text-xs font-semibold">{end.nomeLocal || end.nome_destinatario || "—"}</span>
                              </div>
                              <p className="text-[11px] text-muted-foreground">
                                {[end.logradouro, end.numero, end.bairro, end.cidade, end.uf]
                                  .filter(Boolean).join(", ") || "Endereço não informado"}
                              </p>
                              {end.cep && <p className="text-[10px] text-muted-foreground mt-0.5">CEP: {end.cep}</p>}
                              {end.responsavel && <p className="text-[10px] text-muted-foreground">Contato: {end.responsavel}</p>}
                              {end.janelaInicio && (
                                <p className="text-[10px] text-muted-foreground">
                                  Janela: {end.janelaInicio} — {end.janelaFim || "—"}
                                </p>
                              )}
                            </CardContent>
                          </Card>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <SectionDivider title="Carga" />
                    <InfoRow icon={<Package className="w-4 h-4" />} label="Tipo de Carga" value={osForm?.cargaTipo || "—"} />
                    <InfoRow icon={<FileText className="w-4 h-4" />} label="Descrição" value={osForm?.cargaDescricao || "—"} />
                    <InfoRow icon={<Hash className="w-4 h-4" />} label="Volumes" value={osForm?.volumes != null ? String(osForm.volumes) : "—"} mono />
                    <InfoRow icon={<Gauge className="w-4 h-4" />} label="Peso (kg)" value={osForm?.peso != null ? String(osForm.peso) : "—"} mono />
                    <InfoRow icon={<Package className="w-4 h-4" />} label="Cubagem (m³)" value={osForm?.cubagem != null ? String(osForm.cubagem) : "—"} mono />
                    <InfoRow icon={<Hash className="w-4 h-4" />} label="Pallets" value={osForm?.pallets != null ? String(osForm.pallets) : "—"} mono />
                    {osForm?.qtdNotas != null && (
                      <InfoRow icon={<Receipt className="w-4 h-4" />} label="Notas Fiscais" value={String(osForm.qtdNotas)} mono />
                    )}
                    <div className="flex flex-wrap gap-1 py-2">
                      {osForm?.cargaRefrigerada && <Badge variant="outline" className="text-[10px]">Refrigerada</Badge>}
                      {osForm?.cargaAjudante && <Badge variant="outline" className="text-[10px]">Ajudante</Badge>}
                      {osForm?.cargaFragil && <Badge variant="outline" className="text-[10px]">Frágil</Badge>}
                      {osForm?.cargaEmpilhavel && <Badge variant="outline" className="text-[10px]">Empilhável</Badge>}
                      {osForm?.cargaRisco && <Badge variant="outline" className="text-[10px]">Carga de Risco</Badge>}
                    </div>
                  </div>

                  {osForm?.instrucoesOperacionaisOS && (
                    <div>
                      <SectionDivider title="Instruções Operacionais" />
                      <p className="text-sm text-muted-foreground bg-muted/20 rounded-lg p-3">{osForm.instrucoesOperacionaisOS}</p>
                    </div>
                  )}
                </TabsContent>

                {/* TAB 3 — ALOCAÇÕES / ESCALA */}
                <TabsContent value="alocacao" className="mt-0 space-y-5">
                  {!alocSemOSId && <AlcanceRedeCard osId={osId} />}
                  {alocacoes.length === 0 ? (
                    <EmptyState message="Nenhuma alocação encontrada para esta OS" />
                  ) : (
                    alocacoes.map((a) => (
                      <Card key={a.id} className="bg-muted/10 border-border/30">
                        <CardContent className="p-4 space-y-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-mono text-muted-foreground">{a.codigo_alocacao || "Alocação sem código"}</span>
                            <Badge className={`text-[10px] ${obterClasseBadgeStatus(a.status)}`}>
                              {obterLabelStatus(a.status)}
                            </Badge>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-xs">
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">Veículo</p>
                              <p className="font-medium">{a.tipo_veiculo || "—"} {a.placa ? `/ ${a.placa}` : ""}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">KM</p>
                              <p className="font-medium font-mono">{a.km_previstos ?? "—"} prev / {a.km_realizados ?? "—"} real</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">Origem</p>
                              <p className="font-medium truncate">{a.origem || "—"}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">Destino</p>
                              <p className="font-medium truncate">{a.destino || "—"}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">Data Programação</p>
                              <p className="font-medium">{fmtDataShort(a.data_escala)}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-muted-foreground uppercase">Aceite</p>
                              <p className="font-medium">{a.aceite_prestador ? "Sim" : "Não"}{a.data_aceite ? ` (${fmtDataShort(a.data_aceite)})` : ""}</p>
                            </div>
                            {a.horario_inicio_real && (
                              <div>
                                <p className="text-[10px] text-muted-foreground uppercase">Início Real</p>
                                <p className="font-medium">{fmtData(a.horario_inicio_real)}</p>
                              </div>
                            )}
                            {a.horario_fim_real && (
                              <div>
                                <p className="text-[10px] text-muted-foreground uppercase">Fim Real</p>
                                <p className="font-medium">{fmtData(a.horario_fim_real)}</p>
                              </div>
                            )}
                          </div>
                          {a.finalizada && a.data_finalizacao && (
                            <p className="text-[10px] text-emerald-600 font-semibold">Finalizada em {fmtData(a.data_finalizacao)}</p>
                          )}
                        </CardContent>
                      </Card>
                    ))
                  )}
                </TabsContent>

                {/* TAB 4 — RASTREAMENTO */}
                <TabsContent value="rastreamento" className="mt-0 space-y-5">
                  {liveTracking ? (
                    <>
                      {(() => {
                        const lastUpdate = liveTracking.captured_at || liveTracking.created_at;
                        const minSince = lastUpdate ? Math.floor((Date.now() - new Date(lastUpdate).getTime()) / 60000) : null;
                        const gpsState =
                          minSince === null ? "desconhecido"
                          : minSince <= 15 ? "atualizado"
                          : minSince <= 60 ? "antigo"
                          : "muito_antigo";

                        const gpsStateConfig = {
                          atualizado: { badge: "bg-emerald-500 text-white", label: "Atualizado", icon: CheckCircle, color: "text-emerald-500" },
                          antigo: { badge: "bg-amber-500 text-white", label: "Desatualizado", icon: Clock, color: "text-amber-500" },
                          muito_antigo: { badge: "bg-rose-500 text-white", label: "Muito antigo", icon: AlertTriangle, color: "text-rose-500" },
                          desconhecido: { badge: "bg-slate-400 text-white", label: "Status desconhecido", icon: AlertCircle, color: "text-slate-400" },
                        }[gpsState];

                        return (
                          <div className={`flex items-center gap-3 p-3 rounded-lg border ${
                            gpsState === "atualizado" ? "bg-emerald-50 border-emerald-200"
                            : gpsState === "antigo" ? "bg-amber-50 border-amber-200"
                            : gpsState === "muito_antigo" ? "bg-rose-50 border-rose-200"
                            : "bg-slate-50 border-slate-200"
                          }`}>
                            <gpsStateConfig.icon className={`w-8 h-8 ${gpsStateConfig.color}`} />
                            <div>
                              <Badge className={`text-[10px] mb-1 ${gpsStateConfig.badge}`}>{gpsStateConfig.label}</Badge>
                              <p className="text-[11px] text-muted-foreground">
                                {minSince !== null ? `Última posição há ${minSince} minutos` : "Sem dados de atualização"}
                              </p>
                            </div>
                          </div>
                        );
                      })()}
                      <div>
                        <SectionDivider title="Última Posição" />
                        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Latitude" value={liveTracking.latitude.toFixed(6)} mono />
                        <InfoRow icon={<MapPin className="w-4 h-4" />} label="Longitude" value={liveTracking.longitude.toFixed(6)} mono />
                        <InfoRow icon={<Gauge className="w-4 h-4" />} label="Velocidade" value={liveTracking.velocidade != null ? `${liveTracking.velocidade} km/h` : "—"} mono />
                        <InfoRow icon={<Navigation className="w-4 h-4" />} label="Precisão GPS" value={liveTracking.precisao != null ? `±${Math.round(liveTracking.precisao)} m` : "—"} mono />
                        <InfoRow icon={<Navigation className="w-4 h-4" />} label="Direção" value={liveTracking.direcao != null ? `${liveTracking.direcao}°` : "—"} mono />
                        <InfoRow icon={<Clock className="w-4 h-4" />} label="Capturado em" value={fmtData(liveTracking.captured_at || liveTracking.created_at)} />
                        {liveTracking.captured_at && (
                          <InfoRow icon={<Clock className="w-4 h-4" />} label="Última atualização" value={`há ${timeAgo(liveTracking.captured_at)}`} />
                        )}
                      </div>
                      <div>
                        <SectionDivider title="Dados do Dispositivo" />
                        <InfoRow icon={<Gauge className="w-4 h-4" />} label="Bateria" value={liveTracking.bateria != null && liveTracking.bateria > 0 ? `${Math.round(liveTracking.bateria)}%` : "Bateria não informada"} mono />
                        <InfoRow icon={<Navigation className="w-4 h-4" />} label="Origem dos dados" value={liveTracking.origem || "app_motorista"} />
                      </div>
                    </>
                  ) : alocacaoAtiva && alocacaoAtiva.status === "em_rota" ? (
                    <div className="flex flex-col items-center justify-center py-8">
                      <Navigation className="w-10 h-10 mb-3 text-rose-300" />
                      <p className="text-sm font-semibold text-rose-600">GPS Indisponível</p>
                      <p className="text-xs text-muted-foreground mt-1 text-center">
                        O motorista está em rota mas não há posição GPS registrada.
                      </p>
                    </div>
                  ) : (
                    <EmptyState message="Nenhuma posição GPS registrada para esta operação" />
                  )}
                </TabsContent>

                {/* TAB 5 — EVIDÊNCIAS (Comprovação Operacional — Marcos do App) */}
                <TabsContent value="evidencias" className="mt-0 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-bold">Comprovação Operacional</p>
                      <p className="text-[11px] text-muted-foreground">
                        Fonte unificada (delivery_proofs · rota_paradas · os_historico · alocacoes_escala) — atualiza em tempo real conforme o App envia.
                      </p>
                    </div>
                    {evidenciasLoading && <Loader2 className="w-4 h-4 animate-spin text-indigo-500 shrink-0" />}
                  </div>

                  {/* 1. Chegada na Coleta */}
                  <EtapaEvidencia
                    numero={1}
                    titulo="Chegada na Coleta"
                    descricao="Foto de chegada, horário e coordenadas GPS."
                    concluida={!!chegadaEvidencia || !!coletaPontoUnificado?.statusConcluido || fotosColetaChegada.length > 0}
                    horario={coletaPontoUnificado?.dataHora ?? chegadaEvidencia?.registrado_em}
                    coords={
                      chegadaEvidencia
                        ? { lat: chegadaEvidencia.latitude, lng: chegadaEvidencia.longitude }
                        : null
                    }
                    fotos={
                      fotosColetaChegada.length > 0
                        ? fotosColetaChegada
                        : chegadaEvidencia?.foto_resolvida
                          ? [{ url: chegadaEvidencia.foto_resolvida, label: "Foto de chegada" }]
                          : []
                    }
                  />

                  {/* 2. Material Retirado / Conferência */}
                  <EtapaEvidencia
                    numero={2}
                    titulo="Material Retirado / Conferência"
                    descricao="Foto da carga retirada e resumo de volumes conferidos."
                    concluida={!!retiradaEvidencia || volumesResumo.total > 0 || fotosColetaRetirada.length > 0}
                    horario={coletaPontoUnificado?.dataHora ?? retiradaEvidencia?.registrado_em}
                    detalhes={[
                      { label: "Volumes conferidos", value: `${volumesResumo.conferidos} de ${volumesResumo.total}` },
                    ]}
                    fotos={
                      fotosColetaRetirada.length > 0
                        ? fotosColetaRetirada
                        : retiradaEvidencia?.foto_resolvida
                          ? [{ url: retiradaEvidencia.foto_resolvida, label: "Foto da carga retirada" }]
                          : []
                    }
                  />

                  {/* 3. Entrega e Recebimento */}
                  <EtapaEvidencia
                    numero={3}
                    titulo="Entrega e Recebimento"
                    descricao="Foto de chegada, foto da entrega/canhoto, assinatura digital e recebedor."
                    concluida={!!entregaEvidencia || !!entregaPontoUnificado?.statusConcluido}
                    horario={entregaPontoUnificado?.dataHora ?? entregaEvidencia?.quando}
                    coords={entregaEvidencia?.coords}
                    detalhes={
                      entregaPontoUnificado || entregaEvidencia
                        ? [
                            { label: "Recebedor", value: entregaPontoUnificado?.recebedor || entregaEvidencia?.recebedor || "—" },
                            { label: "Documento", value: entregaPontoUnificado?.documentoRecebedor || entregaEvidencia?.documento || "—" },
                            { label: "PIN", value: entregaEvidencia?.pin || "—" },
                            { label: "Status", value: entregaPontoUnificado?.statusLabel || entregaEvidencia?.status || "—" },
                          ]
                        : []
                    }
                    fotos={
                      entregaPontoUnificado && entregaPontoUnificado.evidencia.length > 0
                        ? entregaPontoUnificado.evidencia
                        : entregaEvidencia
                          ? [
                              { url: entregaEvidencia.foto || "", label: "Foto da entrega" },
                              { url: entregaEvidencia.canhoto || "", label: "Canhoto" },
                              { url: entregaEvidencia.assinatura || "", label: "Assinatura" },
                            ]
                          : []
                    }
                  />

                  {/* 4. Ocorrências / Devolução (se houver) */}
                  {(ocorrenciasEvidencia.movs.length > 0 ||
                    ocorrenciasEvidencia.proofs.length > 0 ||
                    !!ocorrenciaAtiva) && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-3">
                      <div className="flex items-center gap-2">
                        <span className="h-6 w-6 rounded-full flex items-center justify-center text-[11px] font-bold bg-rose-500 text-white">4</span>
                        <p className="text-sm font-semibold">Ocorrências / Devolução</p>
                        <Badge className="ml-auto text-[9px] bg-rose-500 text-white">Registrado</Badge>
                      </div>
                      <div className="mt-2 space-y-1.5">
                        {ocorrenciasEvidencia.movs.map((m) => (
                          <p key={m.id} className="text-[11px] text-rose-800">
                            <span className="font-semibold uppercase">{m.tipo_evento.replace(/_/g, " ")}</span>
                            {m.registrado_em ? ` · ${dataHoraCurta(m.registrado_em)}` : ""}
                            {m.observacao ? ` — ${m.observacao}` : ""}
                          </p>
                        ))}
                        {ocorrenciasEvidencia.proofs.map((p) => (
                          <p key={p.id} className="text-[11px] text-rose-800">
                            <span className="font-semibold uppercase">{String(p.status || "ocorrência").replace(/_/g, " ")}</span>
                            {p.observation ? ` — ${p.observation}` : ""}
                          </p>
                        ))}
                        {ocorrenciaAtiva && (
                          <p className="text-[11px] text-rose-800">
                            <span className="font-semibold uppercase">{(ocorrenciaAtiva as any).tipo || "Ocorrência"}</span>
                            {(ocorrenciaAtiva as any).descricao ? ` — ${(ocorrenciaAtiva as any).descricao}` : ""}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </TabsContent>

                {/* TAB 6 — OCORRIDOS */}
                <TabsContent value="ocorridos" className="mt-0 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-black tracking-tight">Ocorridos da Operação</p>
                      <p className="text-[11px] text-muted-foreground">
                        Registros de ocorrências da OS/alocação e problemas reportados pelo App.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 text-[11px] font-bold"
                        onClick={() => void fetchOcorridosOperacao()}
                        disabled={ocorridosLoading}
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${ocorridosLoading ? "animate-spin" : ""}`} />
                        Atualizar
                      </Button>
                      <Button
                        size="sm"
                        className="h-8 gap-1.5 bg-rose-600 text-[11px] font-bold text-white hover:bg-rose-700"
                        onClick={abrirInformarProblema}
                      >
                        <Plus className="w-3.5 h-3.5" /> Informar problema
                      </Button>
                    </div>
                  </div>

                  {ocorridosLoading && ocorridosOperacao.length === 0 ? (
                    <div className="flex items-center justify-center py-10 text-sm text-muted-foreground">
                      <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Carregando ocorridos...
                    </div>
                  ) : ocorridosOperacao.length > 0 ? (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                      {ocorridosOperacao.map((oc) => {
                        const resolvida = ["resolvida", "concluida", "fechada", "encerrada"].includes(
                          String(oc.status || "").toLowerCase(),
                        );
                        const critica = ["critica", "crítica", "alta"].includes(
                          String(oc.severidade || "").toLowerCase(),
                        );
                        return (
                          <Card
                            key={oc.id}
                            className={`${resolvida ? "border-emerald-200 bg-emerald-50/40" : critica ? "border-rose-200 bg-rose-50/50" : "border-amber-200 bg-amber-50/40"}`}
                          >
                            <CardContent className="p-4 space-y-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <AlertTriangle className={`w-4 h-4 shrink-0 ${resolvida ? "text-emerald-500" : critica ? "text-rose-600" : "text-amber-500"}`} />
                                  <span className="truncate text-sm font-bold">{oc.tipo || "Ocorrência"}</span>
                                  {oc.parada && (
                                    <Badge variant="outline" className="text-[9px] shrink-0">{oc.parada}</Badge>
                                  )}
                                </div>
                                <Badge className={`text-[10px] shrink-0 ${resolvida ? "bg-emerald-600 text-white" : critica ? "bg-red-600 text-white" : "bg-amber-500 text-white"}`}>
                                  {oc.severidade || oc.prioridade || "media"}
                                </Badge>
                              </div>
                              <p className="text-xs text-slate-700 whitespace-pre-wrap">{oc.descricao}</p>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-muted-foreground">
                                <span>Aberta em {fmtData(oc.created_at)}</span>
                                <Badge variant="outline" className={`text-[9px] ${resolvida ? "border-emerald-300 text-emerald-700" : "border-rose-300 text-rose-700"}`}>
                                  {oc.status || "aberta"}
                                </Badge>
                              </div>
                              {!resolvida && (
                                <div className="flex justify-end">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 gap-1 text-[10px] font-bold border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                                    disabled={atualizandoOcorrenciaId === oc.id}
                                    onClick={() => void resolverOcorrido(oc.id)}
                                  >
                                    {atualizandoOcorrenciaId === oc.id ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <CheckCircle className="w-3 h-3" />
                                    )}
                                    Resolver
                                  </Button>
                                </div>
                              )}
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  ) : selectedOSOcorrencia ? (
                    <Card className="border-rose-200 bg-rose-50/50">
                      <CardContent className="p-4 space-y-3">
                        <div className="flex items-center gap-2">
                          <AlertTriangle className="w-5 h-5 text-rose-500" />
                          <span className="text-sm font-bold text-rose-700">Ocorrência Registrada</span>
                          <Badge className={`text-[10px] ${
                            (selectedOSOcorrencia as any).severidade === "critica" ? "bg-red-600 text-white" : "bg-amber-500 text-white"
                          }`}>
                            {(selectedOSOcorrencia as any).severidade || "—"}
                          </Badge>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs">
                          <div>
                            <p className="text-[10px] text-muted-foreground uppercase">Tipo</p>
                            <p className="font-semibold">{(selectedOSOcorrencia as any).tipo || "—"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] text-muted-foreground uppercase">Status</p>
                            <p className="font-semibold">{(selectedOSOcorrencia as any).status || "pendente"}</p>
                          </div>
                        </div>
                        {(selectedOSOcorrencia as any).descricao && (
                          <p className="text-xs text-muted-foreground">{(selectedOSOcorrencia as any).descricao}</p>
                        )}
                        {(selectedOSOcorrencia as any).created_at && (
                          <p className="text-[10px] text-muted-foreground">
                            Aberta em {fmtData((selectedOSOcorrencia as any).created_at)}
                          </p>
                        )}
                      </CardContent>
                    </Card>
                  ) : (
                    <EmptyState message="Nenhum ocorrido registrado para esta operação" />
                  )}
                </TabsContent>

                {/* TAB 6.1 — GEOFENCING (exceções + alertas da OS) */}
                <TabsContent value="geofencing" className="mt-0">
                  <GeofenceAlertasPanel osId={alocSemOSId ? null : osId} compact />
                </TabsContent>

                {/* TAB 7 — FINANCEIRO */}
                <TabsContent value="financeiro" className="mt-0 space-y-5">
                  <div>
                    <SectionDivider title="Valores da Operação" />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Valor Cliente (Frete)" value={verReceitaMargem ? fmtFin(osForm?.valorCliente) : "---"} mono />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Valor Prestador (Repasse)" value={fmtFin(alocacaoAtiva?.valor_repasse)} mono />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Pedágio" value={fmtFin(alocacaoAtiva?.valor_pedagio)} mono />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Ajudante" value={fmtFin(alocacaoAtiva?.valor_ajudante)} mono />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Adicional" value={fmtFin(alocacaoAtiva?.valor_adicional)} mono />
                    <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Desconto" value={fmtFin(alocacaoAtiva?.valor_desconto)} mono />
                  </div>

                  {composicao && (
                    <div>
                      <SectionDivider title="Composição Financeira" />
                      <InfoRow icon={<Percent className="w-4 h-4" />} label="Margem Bruta" value={verReceitaMargem ? (composicao.percentual_margem_bruta != null ? `${composicao.percentual_margem_bruta}%` : "—") : "---"} mono />
                      <InfoRow icon={<Percent className="w-4 h-4" />} label="Margem Líquida" value={verReceitaMargem ? (composicao.percentual_margem_liquida != null ? `${composicao.percentual_margem_liquida}%` : "—") : "---"} mono />
                      <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Impostos" value={fmtFin(composicao.impostos)} mono />
                      <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Seguro" value={fmtFin(composicao.seguro)} mono />
                      <InfoRow icon={<DollarSign className="w-4 h-4" />} label="Custos Operacionais" value={fmtFin(composicao.custos_operacionais)} mono />
                    </div>
                  )}
                </TabsContent>

                {/* TAB 8 — TIMELINE */}
                <TabsContent value="timeline" className="mt-0">
                  {contextualTimelineEvents.length === 0 ? (
                    <EmptyState message="Nenhum evento operacional registrado" />
                  ) : (
                    <div className="space-y-1.5">
                      {contextualTimelineEvents.map((event) => {
                        const IconComp = TIMELINE_ICONS[event.tipoEvento] || Clock;
                        const colors = TIMELINE_COLORS[event.tipoEvento] || TIMELINE_COLORS.os_criada;
                        // Atenção: SEVERIDADE_BADGE é uma STRING de classes Tailwind.
                        // Usar <SeveridadeBadge /> lançava InvalidCharacterError (createElement
                        // com o nome da classe). Renderizamos como <span className=...>.
                        const severidadeClasses = SEVERIDADE_BADGE[event.severidade] || SEVERIDADE_BADGE.baixa;
                        return (
                          <div
                            key={event.id}
                            className="flex items-start gap-3 rounded-lg p-2.5 border-l-[3px]"
                            style={{ borderLeftColor: colors.dot, backgroundColor: colors.bg }}
                          >
                            <div
                              className="p-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: colors.bg, color: colors.dot }}
                            >
                              <IconComp className="w-3.5 h-3.5" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-semibold truncate">{event.descricao}</span>
                                <span className="text-[10px] text-muted-foreground font-mono tabular-nums shrink-0">
                                  {timeAgo(event.timestamp)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground mt-0.5 flex-wrap">
                                <span className={`text-[9px] font-bold uppercase px-1 py-0.5 rounded ${severidadeClasses}`}>
                                  {event.severidade}
                                </span>
                                <span className="font-medium" style={{ color: colors.dot }}>
                                  {TIMELINE_LABELS[event.tipoEvento] || event.stage || "Evento"}
                                </span>
                                {event.cliente !== "—" && <span>• {event.cliente}</span>}
                                {event.prestador !== "—" && <span>• {event.prestador}</span>}
                                {event.source && event.source !== "sistema" && (
                                  <Badge variant="outline" className="text-[9px] px-1.5 py-0 h-4">
                                    {event.source === "app_motorista" ? "App Motorista" : event.source}
                                  </Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </TabsContent>
                {/* TAB 9 — MENSAGENS (Chat Operacional A22) */}
                <TabsContent value="mensagens" className="mt-0 h-full">
                  {alocacaoAtiva ? (
                    <ChatOperacaoPanel
                      alocacaoId={alocacaoAtiva.id}
                      prestadorNome={
                        resolverPrestador?.(alocacaoAtiva.prestador_id) ||
                        selectedActionItem?.prestador ||
                        "Motorista"
                      }
                      osNumero={
                        alocacaoAtiva?.codigo_alocacao ||
                        selectedActionItem?.os ||
                        osForm?.numero ||
                        (osFull as any)?.numero ||
                        undefined
                      }
                    />
                  ) : (
                    <EmptyState message="Nenhuma alocação vinculada para abrir o chat da operação" />
                  )}
                </TabsContent>
              </div>
            </Tabs>
          )}
        </div>
      </DialogContent>
    </Dialog>

    <Dialog open={informarProblemaOpen} onOpenChange={setInformarProblemaOpen}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-rose-700">
            <AlertTriangle className="w-5 h-5" /> Informar problema
          </DialogTitle>
          <DialogDescription>
            Registre um ocorrido operacional vinculado à operação {tituloOperacao}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="torre-problema-tipo">Tipo de problema *</Label>
            <Select
              value={novaOcorrencia.tipo}
              onValueChange={(value) => setNovaOcorrencia((prev) => ({ ...prev, tipo: value }))}
            >
              <SelectTrigger id="torre-problema-tipo">
                <SelectValue placeholder="Selecione o tipo" />
              </SelectTrigger>
              <SelectContent>
                {TIPOS_OCORRENCIA_TORRE.map((tipo) => (
                  <SelectItem key={tipo.value} value={tipo.value}>{tipo.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="torre-problema-severidade">Gravidade</Label>
            <Select
              value={novaOcorrencia.severidade}
              onValueChange={(value) =>
                setNovaOcorrencia((prev) => ({
                  ...prev,
                  severidade: value as "baixa" | "media" | "alta" | "critica",
                }))
              }
            >
              <SelectTrigger id="torre-problema-severidade">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="baixa">Baixa</SelectItem>
                <SelectItem value="media">Média</SelectItem>
                <SelectItem value="alta">Alta</SelectItem>
                <SelectItem value="critica">Crítica</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="torre-problema-descricao">Descrição *</Label>
            <Textarea
              id="torre-problema-descricao"
              value={novaOcorrencia.descricao}
              onChange={(e) => setNovaOcorrencia((prev) => ({ ...prev, descricao: e.target.value }))}
              placeholder="Descreva o problema identificado na operação..."
              className="min-h-[96px]"
            />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="outline"
            onClick={() => setInformarProblemaOpen(false)}
            disabled={salvandoOcorrencia}
          >
            Cancelar
          </Button>
          <Button
            className="bg-rose-600 text-white hover:bg-rose-700"
            onClick={() => void salvarProblema()}
            disabled={salvandoOcorrencia}
          >
            {salvandoOcorrencia ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Plus className="w-4 h-4 mr-2" />}
            Registrar problema
          </Button>
        </div>
      </DialogContent>
    </Dialog>
    </>
  );
}
