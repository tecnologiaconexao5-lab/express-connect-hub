import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Plus, Filter, Edit, Eye, AlertTriangle, Truck, Bike, Car, MapPin, Trash2, Calendar, Clock, ChevronDown, CheckCircle2, LocateFixed, Loader2, FileCheck, Network, BellRing, ShieldAlert, UserPlus, History, Sparkles, X, ClipboardList, Activity, XCircle, Radar, ArrowRight, Copy, MessageCircle, type LucideIcon } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import PaginationBar from "@/components/ui/PaginationBar";
import { supabase } from "@/lib/supabase";
import { validarSenhaExclusaoAdmin } from "@/lib/adminPassword";
import { toast } from "sonner";
import { OrdemServico, obterStatusGlobalOS, statusesOSParaGlobalFiltro } from "./osTypes";
import { STATUS_GLOBAL_INFO, obterClasseBadgeGlobal, STATUS_FILTRO_OPCOES, type StatusGlobal } from "./statusGlobal";
import { obterClasseBadgeDivergencia, obterLabelDivergencia } from "@/services/escala/syncDiagnostico";
import OrdemServicoForm, { limparRascunhoNovaOS } from "./OrdemServicoForm";
import OrdemServicoPreview from "./OrdemServicoPreview";
import EntregasComprovantes from "@/components/comprovantes/EntregasComprovantes";
import EnvioProtocoloWhatsAppDialog from "@/components/comprovantes/EnvioProtocoloWhatsAppDialog";
import { rotuloNumeroOS } from "@/lib/protocoloWhatsapp";
import RastreamentoOSDialog from "@/components/operacao/RastreamentoOSDialog";
import RadarRedeDialog from "@/components/operacao/RadarRedeDialog";
import FinalizarOSDialog from "@/components/operacao/FinalizarOSDialog";
import { fromOSRow, OSRow } from "@/lib/dbMappers";
import { criarOrdemServico } from "@/services/ordemServicoService";
import { HistoricoOS } from "./HistoricoOS";
import { publicarOportunidade, reenviarAlertaRede } from "@/services/operacao/redePrestadoresService";
import { notificarBaseAgregados, classificarSlaAlocacao, emRiscoSlaPendente, type NivelSlaAlocacao } from "@/services/operacao/osAlocacaoPendenteService";
import {
  buscarSugestoesPrestadores,
  type MatchOSContext,
  type SugestaoMatch,
} from "@/services/operacao/matchPrestadoresService";
import { PERFORMANCE_CORES } from "@/lib/performancePrestador";
import { formatarDataBR, formatarDataHoraSolicitacaoBR, hojeISOSP } from "@/lib/formatDates";
import {
  STATUS_ANALISE_KPI,
  STATUS_CANCELADAS_KPI,
  STATUS_EM_ANDAMENTO_OS as STATUS_ANDAMENTO_KPI,
  STATUS_SLA_PENDENTE_KPI,
  calcularKpisOS,
  dataSP as dataSPFiltro,
  intervaloPeriodoOS,
  linhaNoPeriodo,
  montarCondicoesBuscaOS,
  montarCondicoesPeriodoOS,
  montarResumoAbertasAnteriores,
  rotuloPeriodoAtivo,
  sanitizarTermoBuscaOS,
  statusAlocacaoEmAndamento,
  type KpiExecutivoKey,
} from "@/lib/osFiltrosLista";
import { formatarDistanciaKm } from "@/lib/formatNumbers";
import { distanciaSincronaOS, calcularDistanciaOS } from "@/lib/geoDistancia";
import { clienteVeioDeCotacao } from "@/lib/clienteCotacao";
import { obterAgendamentoClienteOS } from "@/lib/cotacaoOS";
import { resumoRotaOSDetalhado, rotuloPontoRotaDetalhado } from "@/lib/resumoRotaOS";
import { buscarTabelaPrestador } from "@/services/precificacao/buscarTabelasService";
import {
  formatarDocumentoMotorista,
  formatarPlacaVeiculo,
  formatarTelefoneMotorista,
  montarDadosMotoristaCliente,
} from "@/lib/dadosMotoristaCliente";
import DiarioOsDrawer, { DiarioOsAlvoDeOrdem } from "@/components/operacao/DiarioOsDrawer";
import { carregarResumoDiarioPorOs } from "@/services/operacao/diarioOsService";
import {
  STATUS_PERMITEM_ALOCACAO,
  resolverStatusAposAlocacao,
} from "@/lib/alocacaoPrestador";

const STATUS_ENCERRADOS = ["finalizada", "cancelada"];
type OSComDataCriacao = OrdemServico & { createdAt?: string };

// ── Barra executiva de KPIs (filtros rápidos) ───────────────────────────────
type KpiExecutivo = KpiExecutivoKey;

const KPI_EXECUTIVO: Array<{ key: KpiExecutivo; label: string; badge: string; icon: LucideIcon; alerta?: boolean }> = [
  { key: "total", label: "Total de OS", badge: "No recorte", icon: ClipboardList },
  { key: "analise", label: "Em Análise", badge: "Fila", icon: Clock },
  { key: "andamento", label: "Em Andamento", badge: "Em fluxo", icon: Activity },
  { key: "sla", label: "Atrasadas / Risco SLA", badge: "Alerta", icon: AlertTriangle, alerta: true },
  { key: "finalizadas_hoje", label: "Finalizadas Hoje", badge: "Hoje", icon: CheckCircle2 },
  { key: "canceladas", label: "Canceladas", badge: "Encerradas", icon: XCircle },
];

/** Data civil (YYYY-MM-DD) em America/Sao_Paulo. */
const dataSP = (valor?: string | null): string => dataSPFiltro(valor);

const inicioHojeSPISO = (): string => new Date(`${hojeISOSP()}T00:00:00-03:00`).toISOString();
const fimHojeSPISO = (): string => new Date(`${hojeISOSP()}T23:59:59.999-03:00`).toISOString();

/** Ícone do veículo conforme o tipo (moto ≠ caminhão) na listagem. */
const IconeVeiculo = ({ tipo }: { tipo?: string | null }) => {
  const t = String(tipo || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!t) return null;
  if (t.includes("moto")) return <Bike className="w-3.5 h-3.5 text-orange-600" />;
  if (t.includes("carro") || t.includes("passeio") || t.includes("automovel")) {
    return <Car className="w-3.5 h-3.5 text-blue-600" />;
  }
  return <Truck className="w-3.5 h-3.5 text-slate-600" />;
};

/** Tempo decorrido desde a criação da OS, ex.: "2h 15m". */
const formatarTempoParada = (createdAt?: string | null): string => {
  if (!createdAt) return "";
  const criada = new Date(createdAt).getTime();
  if (Number.isNaN(criada)) return "";
  const diffMin = Math.floor((Date.now() - criada) / (1000 * 60));
  if (diffMin <= 0) return "agora";
  const dias = Math.floor(diffMin / (60 * 24));
  const horas = Math.floor((diffMin % (60 * 24)) / 60);
  const minutos = diffMin % 60;
  const partes: string[] = [];
  if (dias > 0) partes.push(`${dias}d`);
  if (horas > 0) partes.push(`${horas}h`);
  if (minutos > 0 || partes.length === 0) partes.push(`${minutos}m`);
  return partes.join(" ");
};

// LOTE 2 — farol de SLA de alocação (OS sem prestador):
// até 20 min verde · 20–40 amarelo · >40 vermelho.
const FAROL_SLA_CLASSES: Record<NivelSlaAlocacao, string> = {
  ok: "bg-emerald-600 text-white",
  atencao: "bg-amber-500 text-white",
  atrasado: "bg-red-600 text-white",
};
const FAROL_SLA_ROW: Record<NivelSlaAlocacao, string> = {
  ok: "bg-emerald-50/50 border-l-4 border-l-emerald-400 hover:bg-emerald-50",
  atencao: "bg-amber-50/60 border-l-4 border-l-amber-400 hover:bg-amber-50",
  atrasado: "bg-red-50/60 border-l-4 border-l-red-500 hover:bg-red-50",
};

const OrdensServicoLista = () => {
  const [ordens, setOrdens] = useState<OrdemServico[]>([]);
  const [busca, setBusca] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [modoForm, setModoForm] = useState<"ver" | "editar" | "novo" | null>(null);
  const [osSelecionada, setOsSelecionada] = useState<OrdemServico | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [osPreview, setOsPreview] = useState<OrdemServico | null>(null);
  // Visão DEDICADA de comprovantes/POD (não abre o formulário da OS).
  const [osComprovantes, setOsComprovantes] = useState<OrdemServico | null>(null);
  // Envio manual do Protocolo de Entrega pelo WhatsApp.
  const [osProtocolo, setOsProtocolo] = useState<OrdemServico | null>(null);
  // Radar da Rede (prestadores notificados/visualização/distância até a coleta).
  const [osRadar, setOsRadar] = useState<OrdemServico | null>(null);
  // Distância estimada (km) para OS sem `distancia_km` no banco.
  const [distanciaEstimadaPorOS, setDistanciaEstimadaPorOS] = useState<Record<string, number>>({});
  const distanciasTentadasRef = useRef<Set<string>>(new Set());
  // Histórico rápido da OS (Dialog na coluna Ações).
  const [osHistorico, setOsHistorico] = useState<OrdemServico | null>(null);
  // Diário da OS — Linha do Tempo compartilhada da equipe (Drawer lateral).
  const [osDiario, setOsDiario] = useState<OrdemServico | null>(null);
  const [diarioResumoPorOs, setDiarioResumoPorOs] = useState<
    Record<string, { total: number; fixada: boolean }>
  >({});
  const [searchParams, setSearchParams] = useSearchParams();
  
  // Filtros
  const [showFiltros, setShowFiltros] = useState(false);
  const [filtroStatus, setFiltroStatus] = useState("todos");
  const [filtroCliente, setFiltroCliente] = useState("todos");
  const [filtroTipoVeiculo, setFiltroTipoVeiculo] = useState("todos");
  const [filtroTipoCarga, setFiltroTipoCarga] = useState("todos");
  const [filtroPeriodo, setFiltroPeriodo] = useState("hoje");
  const [somenteAbertasOutrosDias, setSomenteAbertasOutrosDias] = useState(false);
  const [alertaAbertas, setAlertaAbertas] = useState({
    total: 0,
    emAnalise: 0,
    emAndamento: 0,
    riscoSla: 0,
    ids: [] as string[],
  });
  const [filtroTipo, setFiltroTipo] = useState("todos");
  const [dataInicio, setDataInicio] = useState("");
  const [dataFim, setDataFim] = useState("");
  const [kpiAtivo, setKpiAtivo] = useState<KpiExecutivo | null>("total");
  const [somenteRiscoSla, setSomenteRiscoSla] = useState(false);
  const [kpiCounts, setKpiCounts] = useState<Record<KpiExecutivo, number>>({
    total: 0, analise: 0, andamento: 0, sla: 0, finalizadas_hoje: 0, canceladas: 0,
  });
  
  // Rastreamento
  const [showRastreamento, setShowRastreamento] = useState(false);
  const [osRastreamento, setOsRastreamento] = useState<OrdemServico | null>(null);
  
  // Exclusão
  const [osParaExcluir, setOsParaExcluir] = useState<OrdemServico | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  const [vinculosCount, setVinculosCount] = useState({ escalas: 0, financeiro: 0, pagamentos: 0 });
  const [excluindo, setExcluindo] = useState(false);
  // Finalização da OS (modo rápido / detalhado por endereço)
  const [osFinalizando, setOsFinalizando] = useState<OrdemServico | null>(null);
  // Cancelamento (UPDATE para cancelada — sem deletar; libera o prestador)
  const [osParaCancelar, setOsParaCancelar] = useState<OrdemServico | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [syncStatusMap, setSyncStatusMap] = useState<Record<string, { label: string; classe: string }>>({});
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState<number | null>(null);
  // Busca aplicada (debounce) — vai para a QUERY, antes do `.range()`.
  const [buscaAplicada, setBuscaAplicada] = useState("");
  // Opções do filtro de cliente (independentes da página atual).
  const [clientesFiltro, setClientesFiltro] = useState<string[]>([]);
  // REFINAMENTO-FLUXO-ALOCACAO-TMS: foco rápido em OSs órfãs (sem prestador).
  const [somenteSemPrestador, setSomenteSemPrestador] = useState(false);
  const [acaoOrfa, setAcaoOrfa] = useState<{ osId: string; tipo: "rede" | "base" } | null>(null);
  // Status na Rede de Oportunidades por OS (para o botão "Reenviar Alerta na Rede").
  const [redePorOS, setRedePorOS] = useState<Record<string, string>>({});
  // Cooldown de 5s do botão "Notificar base/agregados" (evita duplo clique).
  const [baseCooldown, setBaseCooldown] = useState<Record<string, boolean>>({});
  const baseCooldownTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const baseCooldownAtivoRef = useRef<Set<string>>(new Set());
  // Alocação rápida de prestador para OS sem prestador (coluna Ações).
  const [osAlocando, setOsAlocando] = useState<OrdemServico | null>(null);
  const [prestadorAlocacao, setPrestadorAlocacao] = useState<string | null>(null);
  const [prestadorAlocacaoNome, setPrestadorAlocacaoNome] = useState("");
  const [motoristaAlocacao, setMotoristaAlocacao] = useState("");
  const [repasseAlocacao, setRepasseAlocacao] = useState("");
  const [abaAlocacao, setAbaAlocacao] = useState<"cadastrado" | "externo">("cadastrado");
  const [statusPosAlocacao, setStatusPosAlocacao] = useState<"alocado" | "em_rota">("alocado");
  const [externoAlocacao, setExternoAlocacao] = useState({
    nome: "",
    placa: "",
    documento: "",
    telefone: "",
    modeloCor: "",
    origem: "",
  });
  const [calculandoRepasse, setCalculandoRepasse] = useState(false);
  const [salvandoAlocacao, setSalvandoAlocacao] = useState(false);
  const [sugestoesAlocacao, setSugestoesAlocacao] = useState<SugestaoMatch[]>([]);
  const [buscandoSugestoesAlocacao, setBuscandoSugestoesAlocacao] = useState(false);
  const PAGE_SIZE = 25;

  // Debounce da busca livre (evita uma query a cada tecla).
  useEffect(() => {
    const timer = setTimeout(() => setBuscaAplicada(busca.trim()), 350);
    return () => clearTimeout(timer);
  }, [busca]);

  // Opções do filtro de cliente — vêm de `clientes`, não só da página actual.
  useEffect(() => {
    let ativo = true;
    (async () => {
      try {
        const { data } = await supabase
          .from("clientes")
          .select("nome_fantasia, razao_social")
          .limit(1000);
        if (!ativo) return;
        const nomes = Array.from(
          new Set(
            (data || [])
              .map((c) => {
                const row = c as { nome_fantasia?: string | null; razao_social?: string | null };
                return String(row.nome_fantasia || row.razao_social || "").trim();
              })
              .filter(Boolean),
          ),
        ).sort((a, b) => a.localeCompare(b, "pt-BR"));
        setClientesFiltro(nomes);
      } catch {
        // mantém opções vazias
      }
    })();
    return () => {
      ativo = false;
    };
  }, []);

  // Status na Rede de Oportunidades da página atual (para o botão "Reenviar na Rede").
  // Considera QUALQUER status (publicada/visualizada/aceita/expirada/cancelada):
  // se a OS já foi enviada alguma vez, o botão vira "Reenviar na Rede".
  useEffect(() => {
    const ids = ordens.map((o) => o.id).filter((id): id is string => Boolean(id));
    if (ids.length === 0) {
      setRedePorOS({});
      return;
    }
    let ativo = true;
    (async () => {
      try {
        const { data } = await supabase
          .from("rede_oportunidades")
          .select("os_id, status, created_at")
          .in("os_id", ids)
          .order("created_at", { ascending: false });
        if (!ativo) return;
        const mapa: Record<string, string> = {};
        for (const row of (data || []) as Array<{ os_id: string | null; status: string }>) {
          if (row.os_id && !mapa[row.os_id]) mapa[row.os_id] = row.status;
        }
        setRedePorOS(mapa);
      } catch {
        if (ativo) setRedePorOS({});
      }
    })();
    return () => {
      ativo = false;
    };
  }, [ordens]);


  // Distância das OS da página: usa coords/`distancia_km` ou geocodifica os
  // endereços (fator viário 1.35) para que nenhuma linha fique sem km.
  useEffect(() => {
    let ativo = true;
    const pendentes = ordens.filter((os) => {
      if (!os.id) return false;
      if (Number(os.distanciaKm) > 0) return false;
      if (distanciaEstimadaPorOS[os.id] != null) return false;
      if (distanciasTentadasRef.current.has(os.id)) return false;
      return true;
    });
    if (pendentes.length === 0) return;

    (async () => {
      for (const os of pendentes) {
        if (!ativo || !os.id) return;
        distanciasTentadasRef.current.add(os.id);
        const sincrona = distanciaSincronaOS(os);
        if (sincrona != null) {
          setDistanciaEstimadaPorOS((prev) => ({ ...prev, [os.id as string]: sincrona }));
          continue;
        }
        const calculada = await calcularDistanciaOS(os);
        if (!ativo) return;
        if (calculada != null) {
          setDistanciaEstimadaPorOS((prev) => ({ ...prev, [os.id as string]: calculada }));
        }
      }
    })();

    return () => {
      ativo = false;
    };
  }, [ordens, distanciaEstimadaPorOS]);

  // Diário da OS — contadores (notas manuais e indicador de fixada) por OS da página.
  useEffect(() => {
    const ids = ordens.map((o) => o.id).filter((id): id is string => Boolean(id));
    if (ids.length === 0) {
      setDiarioResumoPorOs({});
      return;
    }
    let ativo = true;
    void carregarResumoDiarioPorOs(ids).then((mapa) => {
      if (ativo) setDiarioResumoPorOs(mapa);
    });
    return () => {
      ativo = false;
    };
  }, [ordens]);

  useEffect(() => {
    if (searchParams.get("action") === "novo") {
      setOsSelecionada(null);
      limparRascunhoNovaOS();
      setModoForm("novo");
      searchParams.delete("action");
      setSearchParams(searchParams, { replace: true });
    }
    if (searchParams.get("status")) {
      setFiltroStatus(searchParams.get("status") || "todos");
      setKpiAtivo(null);
    }
    // Deep-link: abrir OS específica pelo ID (?os=<id>)
    const osId = searchParams.get("os");
    if (osId) {
      searchParams.delete("os");
      setSearchParams(searchParams, { replace: true });
      // Após carregar, abre a OS no preview
      setTimeout(async () => {
        const { data } = await supabase
          .from("ordens_servico")
          .select("*, clientes(nome_fantasia, razao_social, status, origem_comercial)")
          .eq("id", osId)
          .single();
        if (data) {
          const row = data as OSRow & {
            cliente?: string;
            cliente_id?: string;
            created_at?: string;
            clientes?: { nome_fantasia?: string; razao_social?: string };
          };
          const os = fromOSRow(row);
          const clienteUuidDeepLink =
            row.cliente_id ||
            (typeof row.cliente === "string" && /^[0-9a-f-]{36}$/i.test(row.cliente)
              ? row.cliente
              : os.clienteId);
          const osCompleta: OrdemServico = {
            ...os,
            cliente: row.clientes?.nome_fantasia || row.clientes?.razao_social || os.cliente || "",
            clienteId: clienteUuidDeepLink,
            createdAt: row.created_at,
          };
          setOsPreview(osCompleta);
          setShowPreview(true);
        }
      }, 800);
    }
  }, [searchParams]);


  /** Busca paginada (sem teto fixo de 100) de todas as OS oficiais. */
  const buscarOficiaisParaKpi = async (): Promise<Array<Record<string, unknown>>> => {
    const todas: Array<Record<string, unknown>> = [];
    const passo = 1000;
    for (let from = 0; ; from += passo) {
      const { data, error } = await supabase
        .from("ordens_servico")
        .select("id,status,data,data_programada,created_at,updated_at,previsao_termino")
        .like("numero", "OS-%")
        .not("numero", "ilike", "ALOC-%")
        .not("numero", "ilike", "OS-ALOC-%")
        .order("id", { ascending: true })
        .range(from, from + passo - 1);
      if (error) throw error;
      const lote = (data || []) as Array<Record<string, unknown>>;
      todas.push(...lote);
      if (lote.length < passo) break;
    }
    return todas;
  };

  /** Alocações para regra de período (data_escala) e "em andamento" (status ativo). */
  const buscarAlocacoesParaKpi = async (): Promise<Array<Record<string, unknown>>> => {
    const todas: Array<Record<string, unknown>> = [];
    const passo = 1000;
    for (let from = 0; ; from += passo) {
      const { data, error } = await supabase
        .from("alocacoes_escala")
        .select("id, ordem_servico_id, status, data_escala, codigo_alocacao, placa")
        .order("id", { ascending: true })
        .range(from, from + passo - 1);
      if (error) break;
      const lote = (data || []) as Array<Record<string, unknown>>;
      todas.push(...lote);
      if (lote.length < passo) break;
    }
    return todas;
  };

  /** Contadores da barra executiva — SOMENTE OS oficiais (OS-...) no recorte de período ativo. */
  const carregarKpiCounts = async () => {
    try {
      const [linhasRaw, alocsRaw] = await Promise.all([
        buscarOficiaisParaKpi(),
        buscarAlocacoesParaKpi(),
      ]);
      const hoje = hojeISOSP();
      const alocPorOs = new Map<string, string[]>();
      const osIdsAlocAtiva = new Set<string>();
      for (const a of alocsRaw) {
        const osId = String(a.ordem_servico_id || "").trim();
        if (!osId) continue;
        const dataEscala = a.data_escala ? dataSP(String(a.data_escala)) : "";
        if (dataEscala) {
          alocPorOs.set(osId, [...(alocPorOs.get(osId) || []), dataEscala]);
        }
        if (statusAlocacaoEmAndamento(String(a.status || ""))) osIdsAlocAtiva.add(osId);
      }
      const linhas = linhasRaw.map((row) => ({
        id: String(row.id || ""),
        status: row.status ? String(row.status) : null,
        created_at: row.created_at ? String(row.created_at) : null,
        updated_at: row.updated_at ? String(row.updated_at) : null,
        previsao_termino: row.previsao_termino ? String(row.previsao_termino) : null,
        data: row.data ? String(row.data).slice(0, 10) : null,
        data_programada: row.data_programada ? String(row.data_programada).slice(0, 10) : null,
      }));
      const opcoesPeriodo = { periodo: filtroPeriodo, hoje, dataInicio, dataFim };
      const linhasPeriodo = linhas.filter((l) =>
        linhaNoPeriodo(l, alocPorOs.get(l.id) || [], opcoesPeriodo),
      );
      const counts = calcularKpisOS({
        linhasPeriodo,
        todasLinhas: linhas,
        osIdsAlocacaoAtiva: osIdsAlocAtiva,
        hoje,
      });
      setKpiCounts(counts);
      setAlertaAbertas(montarResumoAbertasAnteriores(linhas, osIdsAlocAtiva, hoje));
    } catch (e) {
      console.error("[OrdensServicoLista] Erro ao carregar KPIs:", e);
    }
  };

  const fetchOrdens = async (paginaSolicitada?: number) => {
    try {
      setIsLoading(true);
      const pagina = paginaSolicitada ?? page;
      const from = (pagina - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;

      const termoBusca = sanitizarTermoBuscaOS(buscaAplicada);
      const statusFiltrados =
        kpiAtivo === "analise"
          ? STATUS_ANALISE_KPI
          : kpiAtivo === "canceladas"
            ? STATUS_CANCELADAS_KPI
            : kpiAtivo === "andamento"
              ? null
              : filtroStatus !== "todos"
                ? statusesOSParaGlobalFiltro(filtroStatus as StatusGlobal)
                : null;

      // Filtro de cliente por nome → ids (aplicado no backend).
      let clientesFiltroIds: string[] | null = null;
      if (filtroCliente !== "todos") {
        const [porFantasia, porRazao] = await Promise.all([
          supabase.from("clientes").select("id").eq("nome_fantasia", filtroCliente).limit(100),
          supabase.from("clientes").select("id").eq("razao_social", filtroCliente).limit(100),
        ]);
        clientesFiltroIds = Array.from(
          new Set(
            [...(porFantasia.data || []), ...(porRazao.data || [])]
              .map((c) => String((c as { id?: unknown }).id || ""))
              .filter(Boolean),
          ),
        );
        if (clientesFiltroIds.length === 0) {
          setOrdens([]);
          setTotalCount(0);
          return;
        }
      }

      // Busca livre → pré-busca SEGURA por ids (sem colunas inexistentes e sem
      // JSON path no .or) em clientes, prestadores, alocações, rotas e roteiros.
      let clientesBuscaIds: string[] = [];
      let prestadoresBuscaIds: string[] = [];
      let osIdsPorAlocacao: string[] = [];
      let osIdsPorRoteiro: string[] = [];
      let osIdsAlocacaoAndamento: string[] = [];
      if (kpiAtivo === "andamento") {
        try {
          const alocsAndamento = await buscarAlocacoesParaKpi();
          osIdsAlocacaoAndamento = Array.from(
            new Set(
              alocsAndamento
                .filter((a) => statusAlocacaoEmAndamento(String(a.status || "")))
                .map((a) => String(a.ordem_servico_id || "").trim())
                .filter(Boolean),
            ),
          );
        } catch {
          osIdsAlocacaoAndamento = [];
        }
      }
      if (termoBusca.length > 0) {
        const [clientesRes, prestadoresRes, alocRes, roteirosRes, rotasRes] = await Promise.all([
          supabase
            .from("clientes")
            .select("id")
            .or(`nome_fantasia.ilike.%${termoBusca}%,razao_social.ilike.%${termoBusca}%`)
            .limit(200),
          supabase
            .from("prestadores")
            .select("id")
            .ilike("nome_completo", `%${termoBusca}%`)
            .limit(200),
          supabase
            .from("alocacoes_escala")
            .select("id, ordem_servico_id, codigo_alocacao, rota, placa, prestador_id, endereco_origem, endereco_destino, roteiro_planejado_id")
            .limit(2000),
          supabase.from("roteiros_planejados").select("id, nome").limit(500),
          supabase.from("rotas").select("id, nome, os_id, alocacao_id").limit(500),
        ]);
        clientesBuscaIds = Array.from(
          new Set(
            (clientesRes.data || [])
              .map((c) => String((c as { id?: unknown }).id || ""))
              .filter(Boolean),
          ),
        );
        prestadoresBuscaIds = Array.from(
          new Set(
            (prestadoresRes.data || [])
              .map((p) => String((p as { id?: unknown }).id || ""))
              .filter(Boolean),
          ),
        );
        const termoLower = termoBusca.toLowerCase();
        const alocRows = (alocRes.data || []) as Array<Record<string, unknown>>;
        const alocById = new Map<string, Record<string, unknown>>();
        const osIdsAlocSet = new Set<string>();
        for (const a of alocRows) {
          const idAloc = String(a.id || "");
          if (idAloc) alocById.set(idAloc, a);
          const alvo = [
            a.codigo_alocacao,
            a.rota,
            a.placa,
            JSON.stringify(a.endereco_origem ?? ""),
            JSON.stringify(a.endereco_destino ?? ""),
          ]
            .join(" ")
            .toLowerCase();
          const prestadorMatch = a.prestador_id && prestadoresBuscaIds.includes(String(a.prestador_id));
          if (alvo.includes(termoLower) || prestadorMatch) {
            const osId = String(a.ordem_servico_id || "").trim();
            if (osId) osIdsAlocSet.add(osId);
          }
        }
        // Roteirização: roteiros_planejados (nome/id/4 últimos dígitos) e rotas.
        const roteiroIdsMatch = new Set<string>();
        for (const r of ((roteirosRes.data || []) as Array<Record<string, unknown>>)) {
          const alvo = `${r.nome || ""} ${r.id || ""}`.toLowerCase();
          if (alvo.includes(termoLower) || String(r.id || "").toLowerCase().endsWith(termoLower)) {
            roteiroIdsMatch.add(String(r.id || ""));
          }
        }
        if (roteiroIdsMatch.size > 0) {
          for (const a of alocRows) {
            if (roteiroIdsMatch.has(String(a.roteiro_planejado_id || ""))) {
              const osId = String(a.ordem_servico_id || "").trim();
              if (osId) osIdsAlocSet.add(osId);
            }
          }
        }
        const osIdsRoteiroSet = new Set<string>();
        for (const r of ((rotasRes.data || []) as Array<Record<string, unknown>>)) {
          const alvo = `${r.nome || ""} ${r.id || ""}`.toLowerCase();
          if (!alvo.includes(termoLower) && !String(r.id || "").toLowerCase().endsWith(termoLower)) continue;
          if (r.os_id) osIdsRoteiroSet.add(String(r.os_id));
          if (r.alocacao_id) {
            const aloc = alocById.get(String(r.alocacao_id));
            const osId = String(aloc?.ordem_servico_id || "").trim();
            if (osId) osIdsRoteiroSet.add(osId);
          }
        }
        osIdsPorAlocacao = Array.from(osIdsAlocSet);
        osIdsPorRoteiro = Array.from(osIdsRoteiroSet);
      }

      let query = supabase
        .from("ordens_servico")
        .select("*, clientes(nome_fantasia, razao_social, status, origem_comercial)", { count: "exact" })
        // ISOLAMENTO: a lista de OS exibe somente OS oficiais (OS-...).
        // Códigos de Programação Operacional (ALOC-/OS-ALOC-) nunca aparecem aqui.
        .like("numero", "OS-%")
        .not("numero", "ilike", "ALOC-%")
        .not("numero", "ilike", "OS-ALOC-%");

      if (statusFiltrados) query = query.in("status", statusFiltrados);

      // KPI/filtro EM ANDAMENTO: status reais de execução OU OS vinculada a
      // alocação ativa em andamento (mesma regra do card — KPI = lista filtrada).
      if (kpiAtivo === "andamento") {
        const condicoesAndamento = [
          `status.in.(${STATUS_ANDAMENTO_KPI.join(",")})`,
          ...(osIdsAlocacaoAndamento.length > 0 ? [`id.in.(${osIdsAlocacaoAndamento.join(",")})`] : []),
        ];
        query = query.or(condicoesAndamento.join(","));
      }

      // KPI "Finalizadas Hoje": finalizadas na data de hoje em America/Sao_Paulo.
      if (kpiAtivo === "finalizadas_hoje") {
        query = query
          .eq("status", "finalizada")
          .gte("updated_at", inicioHojeSPISO())
          .lte("updated_at", fimHojeSPISO());
      }

      // KPI "Atrasadas / Risco SLA": prazo vencido OU pendente há mais de 2h.
      if (somenteRiscoSla) {
        const agoraISO = new Date().toISOString();
        const limiteRiscoISO = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
        const condicoesSla = [
          `previsao_termino.lt.${agoraISO}`,
          ...STATUS_SLA_PENDENTE_KPI.map(
            (status) => `and(created_at.lt.${limiteRiscoISO},status.eq.${status})`,
          ),
        ];
        query = query
          .not("status", "in", "(finalizada,cancelada)")
          .or(condicoesSla.join(","));
      }

      if (clientesFiltroIds) query = query.in("cliente", clientesFiltroIds);
      if (filtroTipo !== "todos") query = query.eq("tipo_operacao", filtroTipo);
      if (filtroTipoVeiculo !== "todos") query = query.ilike("veiculo_tipo", filtroTipoVeiculo);
      if (filtroTipoCarga !== "todos") query = query.ilike("carga_tipo", filtroTipoCarga);
      if (somenteSemPrestador) {
        // "Só sem prestador": exclui prestador cadastrado (uuid/text), portador
        // externo/avulso ativo e OS já com status alocado.
        let osIdsComPortadorExterno: string[] = [];
        try {
          const { data: osExt } = await supabase
            .from("ordens_servico")
            .select("id, carga")
            .not("carga", "is", null)
            .limit(5000);
          osIdsComPortadorExterno = ((osExt || []) as Array<Record<string, unknown>>)
            .filter((row) => {
              const carga = row.carga as Record<string, unknown> | null;
              const portador = carga?.portadorExterno as Record<string, unknown> | undefined;
              return portador?.ativo === true;
            })
            .map((row) => String(row.id || ""))
            .filter(Boolean);
        } catch {
          osIdsComPortadorExterno = [];
        }
        query = query.is("prestador", null);
        query = query.is("prestador_id", null);
        query = query.or("status.is.null,status.neq.alocado");
        if (osIdsComPortadorExterno.length > 0) {
          query = query.not("id", "in", `(${osIdsComPortadorExterno.join(",")})`);
        }
      }

      if (somenteAbertasOutrosDias) {
        if (alertaAbertas.ids.length === 0) {
          setOrdens([]);
          setTotalCount(0);
          return;
        }
        query = query.in("id", alertaAbertas.ids);
      } else if (filtroPeriodo !== "todos") {
        // REGRA DO RECORTE: inclui OS cujo `data`, `data_programada`,
        // `created_at` (America/Sao_Paulo) ou `alocacoes_escala.data_escala`
        // caia no período — não esconde OS agendada para hoje criada ontem.
        const hoje = hojeISOSP();
        const opcoesPeriodo = { periodo: filtroPeriodo, hoje, dataInicio, dataFim };
        const { de, ate } = intervaloPeriodoOS(opcoesPeriodo);
        let osIdsAlocPeriodo: string[] = [];
        if (de || ate) {
          let qAloc = supabase.from("alocacoes_escala").select("ordem_servico_id");
          if (de) qAloc = qAloc.gte("data_escala", de);
          if (ate) qAloc = qAloc.lte("data_escala", ate);
          const { data: alocPeriodo } = await qAloc
            .not("ordem_servico_id", "is", null)
            .limit(5000);
          osIdsAlocPeriodo = Array.from(
            new Set(
              ((alocPeriodo || []) as Array<{ ordem_servico_id?: string | null }>)
                .map((a) => String(a.ordem_servico_id || "").trim())
                .filter(Boolean),
            ),
          );
        }
        const condicoesPeriodo = montarCondicoesPeriodoOS({
          ...opcoesPeriodo,
          osIdsPorAlocacao: osIdsAlocPeriodo,
        });
        if (condicoesPeriodo && condicoesPeriodo.length > 0) {
          query = query.or(condicoesPeriodo.join(","));
        }
        // Compatibilidade com o contrato legado de filtro de data no backend: .gte("data"
      }

      if (termoBusca.length > 0) {
        const orParts = montarCondicoesBuscaOS({
          termo: termoBusca,
          clienteIds: clientesBuscaIds,
          prestadorIds: prestadoresBuscaIds,
          osIdsPorAlocacao,
          osIdsPorRoteiro,
        });
        if (orParts.length > 0) query = query.or(orParts.join(","));
      }

      const { data, error, count } = await query
        .order("created_at", { ascending: false })
        .range(from, to);
      if (count !== null) setTotalCount(count);
      if (error) {
        if (error.code === "42P01") {
          setOrdens([]);
          return;
        }
        throw error;
      }
      if (data && data.length > 0) {
        const osIds = data.map((item: any) => item.id).filter(Boolean);
        const syncMap: Record<string, { label: string; classe: string }> = {};

        if (osIds.length > 0) {
          const { data: alocacoes } = await supabase
            .from("alocacoes_escala")
            .select("ordem_servico_id, prestador_id, tipo_veiculo")
            .in("ordem_servico_id", osIds);

          if (alocacoes) {
            alocacoes.forEach((alc: any) => {
              syncMap[alc.ordem_servico_id] = {
                label: "Sincronizada",
                classe: obterClasseBadgeDivergencia("sincronizada"),
              };
            });
          }
        }

        data.forEach((item: any) => {
          if (!syncMap[item.id]) {
            syncMap[item.id] = {
              label: "Sem Programação",
              classe: obterClasseBadgeDivergencia("os_sem_escala"),
            };
          }
        });

        setSyncStatusMap(syncMap);

        // FIX UUID — `ordens_servico.prestador` é uuid; resolve o nome para exibir
        // na lista/edição (o form usa nome_completo no select).
        const linhas = data as any[];
        const idsPrestador = Array.from(
          new Set(
            linhas
              .map((item) => item?.prestador)
              .filter((v: unknown): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/i.test(v)),
          ),
        );
        let nomesPrestador: Record<string, string> = {};
        let telefonesPrestador: Record<string, string> = {};
        if (idsPrestador.length > 0) {
          const { data: prestadoresRows } = await supabase
            .from("prestadores")
            .select("id, nome_completo, telefone, whatsapp")
            .in("id", idsPrestador);
          nomesPrestador = Object.fromEntries(
            (prestadoresRows || []).map((p) => [(p as { id: string }).id, String((p as { nome_completo?: string | null }).nome_completo || "")]),
          );
          telefonesPrestador = Object.fromEntries(
            (prestadoresRows || []).map((p) => {
              const row = p as { id: string; telefone?: string | null; whatsapp?: string | null };
              return [row.id, String(row.telefone || row.whatsapp || "")];
            }),
          );
        }

        const normalizados = linhas.map((item) => {
          const os = fromOSRow(item);
          const agendamento = obterAgendamentoClienteOS({
            carga: item.carga,
            observacoes: item.observacoes_gerais,
            observacaoAgendamento: os.observacaoAgendamento,
          });
          const prestadorUuid =
            typeof item.prestador === "string" && /^[0-9a-f-]{36}$/i.test(item.prestador) ? item.prestador : "";
          // `ordens_servico.cliente` é o uuid; a UI exibe o nome. Preserva o uuid
          // em `clienteId` para o Preview resolver o telefone/WhatsApp da cotação.
          const clienteUuidLista =
            typeof item.cliente === "string" && /^[0-9a-f-]{36}$/i.test(item.cliente)
              ? item.cliente
              : os.clienteId || "";
          return {
            ...os,
            // ETAPA-4 — preserva o itinerário (dados operacionais incluídos) ao editar.
            enderecos: Array.isArray(item.enderecos) ? item.enderecos : [],
            // Nome para exibição/edição; o uuid fica em prestadorId (gravação).
            prestador: prestadorUuid ? (nomesPrestador[prestadorUuid] || "") : (os.prestador || ""),
            prestadorId: prestadorUuid || undefined,
            prestadorTelefone: prestadorUuid ? (telefonesPrestador[prestadorUuid] || "") : undefined,
            cliente: item.clientes?.nome_fantasia || item.clientes?.razao_social || os.cliente || "Cliente não informado",
            clienteId: clienteUuidLista || undefined,
            clienteCotacao: clienteVeioDeCotacao({
              origemCotacao: item.carga?.origem_cotacao,
              clienteStatus: item.clientes?.status,
              clienteOrigemComercial: item.clientes?.origem_comercial,
            }),
            agendadaCotacao: agendamento.agendada,
            agendamentoCotacao: agendamento.dataHora,
            createdAt: item.created_at as string | undefined,
          };
        });
        setOrdens(normalizados as OrdemServico[]);
      } else {
        setOrdens([]);
        setSyncStatusMap({});
      }
    } catch (e: any) {
      if (e.code !== "42P01") toast.error("Erro ao buscar ordens de serviço.");
      setOrdens([]);
    } finally {
      setIsLoading(false);
      void carregarKpiCounts();
    }
  };

  // Chave estável de filtros: quando muda, a paginação volta para a página 1
  // e a QUERY é refeita com os filtros no backend.
  const filtrosKey = [
    filtroStatus,
    filtroCliente,
    filtroTipo,
    filtroTipoVeiculo,
    filtroTipoCarga,
    filtroPeriodo,
    dataInicio,
    dataFim,
    somenteSemPrestador ? "1" : "0",
    somenteAbertasOutrosDias ? `abertas:${alertaAbertas.ids.join(",")}` : "0",
    buscaAplicada,
    kpiAtivo ?? "",
    somenteRiscoSla ? "1" : "0",
  ].join("\u0001");
  const filtrosKeyAnterior = useRef(filtrosKey);

  useEffect(() => {
    const mudou = filtrosKeyAnterior.current !== filtrosKey;
    filtrosKeyAnterior.current = filtrosKey;
    if (mudou && page !== 1) {
      setPage(1);
      return;
    }
    void fetchOrdens();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, filtrosKey]);

  const aplicarKpiExecutivo = (key: KpiExecutivo) => {
    setKpiAtivo(key);
    setFiltroStatus("todos");
    setSomenteRiscoSla(key === "sla");
    setSomenteAbertasOutrosDias(false);
    if (key === "finalizadas_hoje") setFiltroPeriodo("hoje");
    setPage(1);
  };

  const aplicarPeriodoRapido = (periodo: string) => {
    setSomenteAbertasOutrosDias(false);
    setKpiAtivo((atual) => (atual === "finalizadas_hoje" && periodo !== "hoje" ? "total" : atual));
    setFiltroPeriodo(periodo);
    setPage(1);
  };

  const verAbertasOutrosDias = () => {
    setSomenteAbertasOutrosDias(true);
    setFiltroPeriodo("todos");
    setKpiAtivo(null);
    setFiltroStatus("todos");
    setSomenteRiscoSla(false);
    setSomenteSemPrestador(false);
    setPage(1);
  };

  const voltarParaHoje = () => {
    setSomenteAbertasOutrosDias(false);
    setFiltroPeriodo("hoje");
    setKpiAtivo("total");
    setFiltroStatus("todos");
    setPage(1);
  };

  const handleSalvar = () => {
    setModoForm(null);
    setOsSelecionada(null);
    fetchOrdens();
  };

  /** OS órfã: sem prestador (cadastrado OU externo/avulso ativo) e não encerrada. */
  const osSemPrestador = (os: OrdemServico) => {
    if (STATUS_ENCERRADOS.includes(String(os.status))) return false;
    const externoAtivo = Boolean(os.carga?.portadorExterno?.ativo);
    const prestadorUuid = String((os as unknown as { prestadorId?: string }).prestadorId || "").trim();
    const temPrestador = Boolean(
      (os.prestador || "").trim() ||
      prestadorUuid ||
      externoAtivo ||
      String(os.status || "").toLowerCase() === "alocado",
    );
    return !temPrestador;
  };

  const fecharAlocacao = () => {
    setOsAlocando(null);
    setPrestadorAlocacao(null);
    setPrestadorAlocacaoNome("");
    setMotoristaAlocacao("");
    setRepasseAlocacao("");
    setAbaAlocacao("cadastrado");
    setStatusPosAlocacao("alocado");
    setExternoAlocacao({ nome: "", placa: "", documento: "", telefone: "", modeloCor: "", origem: "" });
    setSugestoesAlocacao([]);
    setBuscandoSugestoesAlocacao(false);
    setCalculandoRepasse(false);
  };

  /**
   * Repasse sugerido pela tabela de custo do prestador (cotação/OS).
   * Fallback quando a OS não tem `custo_prestador` calculado — usa o veículo
   * e a distância da OS (preenchidos pela Cotação Express) e, quando o
   * prestador já foi escolhido, a tabela específica dele.
   */
  const calcularRepasseSugerido = async (
    os: OrdemServico,
    prestadorId?: string | null,
  ): Promise<number> => {
    const carga = (os.carga || {}) as Record<string, unknown>;
    const tipoVeiculo = String(
      os.veiculoTipo || carga.tipo_veiculo || carga.tipoVeiculo || "",
    ).trim();
    const km = Number(
      carga.distancia_km ?? carga.km ?? carga.distanciaKm ?? 0,
    );
    const paradas = Array.isArray(os.enderecos) && os.enderecos.length > 0 ? os.enderecos.length : 2;

    if (!tipoVeiculo || !Number.isFinite(km) || km <= 0) return 0;

    try {
      const { tabela } = await buscarTabelaPrestador({
        tenant_id: "",
        cliente_id: "",
        prestador_id: prestadorId || undefined,
        tipo_veiculo: tipoVeiculo,
        tipo_operacao: "fracionado",
        distancia_km: km,
        quantidade_paradas: paradas,
        origem: { cidade: "", uf: "" },
        destino: { cidade: "", uf: "" },
        modo: "preview",
        data_operacao: os.data || undefined,
      });
      if (!tabela || tabela.fonte === "nao_encontrada") return 0;

      const base = Number(tabela.valor_minimo || 0) + Number(tabela.valor_saida || 0);
      const kmIncluso = Number(tabela.km_incluso || 0);
      const kmExcedente = Math.max(0, km - kmIncluso);
      const total = base + kmExcedente * Number(tabela.valor_km || 0);
      return total > 0 ? Number(total.toFixed(2)) : 0;
    } catch {
      return 0;
    }
  };

  const abrirAlocacao = async (os: OrdemServico) => {
    setOsAlocando(os);
    setPrestadorAlocacao(null);
    setPrestadorAlocacaoNome("");
    setMotoristaAlocacao("");
    setAbaAlocacao("cadastrado");
    setStatusPosAlocacao("alocado");
    setExternoAlocacao({ nome: "", placa: "", documento: "", telefone: "", modeloCor: "", origem: "" });
    setSugestoesAlocacao([]);
    // Repasse automático: usa o custo já calculado da OS (com fallbacks legados)
    // e permanece editável manualmente no modal.
    const repasseAtual =
      Number(os.custoPrestador) ||
      Number(os.carga?.custoPrestador) ||
      Number(os.carga?.repassePrestador) ||
      0;
    setRepasseAlocacao(repasseAtual > 0 ? String(Number(repasseAtual.toFixed(2))) : "");

    // Sem custo gravado → calcula pela tabela da cotação vinculada.
    if (!(repasseAtual > 0)) {
      setCalculandoRepasse(true);
      try {
        const sugerido = await calcularRepasseSugerido(os);
        if (sugerido > 0) setRepasseAlocacao(String(sugerido));
      } finally {
        setCalculandoRepasse(false);
      }
    }
  };

  /** Ao escolher o motorista, completa o repasse pela tabela dele (se vazio). */
  const preencherRepasseAoSelecionar = async (prestadorId: string) => {
    if (!osAlocando) return;
    const atual = Number(String(repasseAlocacao).replace(",", "."));
    if (Number.isFinite(atual) && atual > 0) return;
    setCalculandoRepasse(true);
    try {
      const sugerido = await calcularRepasseSugerido(osAlocando, prestadorId);
      if (sugerido > 0) setRepasseAlocacao(String(sugerido));
    } finally {
      setCalculandoRepasse(false);
    }
  };

  const handleAlocarPrestador = async () => {
    if (!osAlocando) return;
    const modoExterno = abaAlocacao === "externo";
    if (!modoExterno && !prestadorAlocacao) {
      toast.error("Selecione o prestador.");
      return;
    }
    const externoNome = externoAlocacao.nome.trim();
    const externoPlaca = formatarPlacaVeiculo(externoAlocacao.placa);
    if (modoExterno) {
      if (!externoNome) {
        toast.error("Informe o nome completo do prestador externo.");
        return;
      }
      if (externoPlaca.replace(/[^A-Z0-9]/g, "").length < 7) {
        toast.error("Informe a placa do veículo do prestador externo.");
        return;
      }
    }
    // Repasse OPCIONAL (ambos os modos): quando vazio, preserva o custo já
    // existente da OS; nunca usa receita/margem como repasse.
    const repasseInformado = Number(String(repasseAlocacao).replace(",", "."));
    const repasse =
      Number.isFinite(repasseInformado) && repasseInformado > 0 ? repasseInformado : null;
    const repasseAnterior = Number(osAlocando.custoPrestador);
    const custoFinal =
      repasse ?? (Number.isFinite(repasseAnterior) && repasseAnterior > 0 ? repasseAnterior : null);

    // Status após alocar: só altera status em fases iniciais; preserva status
    // mais avançados (entregue/finalizada/cancelada).
    const statusAtual = String(osAlocando.status || "").toLowerCase().trim();
    const statusNovo = resolverStatusAposAlocacao(osAlocando.status, statusPosAlocacao);

    setSalvandoAlocacao(true);
    try {
      const cargaAtual =
        osAlocando.carga && typeof osAlocando.carga === "object"
          ? (osAlocando.carga as Record<string, unknown>)
          : {};

      let historicoAtual: unknown[] = [];
      try {
        const { data: histRow } = await supabase
          .from("ordens_servico")
          .select("historico")
          .eq("id", osAlocando.id)
          .maybeSingle();
        const histRaw = (histRow as { historico?: unknown } | null)?.historico;
        if (Array.isArray(histRaw)) historicoAtual = histRaw;
      } catch {
        historicoAtual = [];
      }
      let usuarioLog = "Operador TMS";
      try {
        const { data: authData } = await supabase.auth.getUser();
        usuarioLog = authData?.user?.email || authData?.user?.id || usuarioLog;
      } catch {
        // mantém usuário padrão
      }
      const entradaHistorico = {
        data: new Date().toISOString(),
        acao: modoExterno ? "Prestador externo/avulso alocado" : "Prestador alocado",
        status_novo: statusNovo,
        usuario: usuarioLog,
      };
      const historicoNovo = [...historicoAtual, entradaHistorico];

      let payloadUpdate: Record<string, unknown>;
      if (modoExterno) {
        // Persistência idêntica ao Externo/Avulso do OrdemServicoForm:
        // prestador/prestador_id ficam NULL (sem FK) e os dados vão em
        // carga.portadorExterno (ativo=true).
        const portadorExterno = {
          ativo: true,
          nome: externoNome,
          cpf: externoAlocacao.documento.trim(),
          placaMoto: externoPlaca,
          grupoOrigem: externoAlocacao.origem.trim(),
          modeloCor: externoAlocacao.modeloCor.trim(),
          telefoneWhatsapp: externoAlocacao.telefone.trim(),
          pixTipo: "CPF/CNPJ",
          pixChave: "",
          pixFavorecido: "",
          banco: "",
          agencia: "",
          conta: "",
        };
        payloadUpdate = {
          prestador: null,
          prestador_id: null,
          placa_alocada: externoPlaca,
          custo_prestador: custoFinal,
          carga: {
            ...cargaAtual,
            portadorExterno,
            ...(motoristaAlocacao.trim() ? { motorista: motoristaAlocacao.trim() } : {}),
          },
          historico: historicoNovo,
          updated_at: new Date().toISOString(),
        };
      } else {
        // `prestador` e `prestador_id` recebem o mesmo UUID (padrão OsMobile) —
        // o gatilho financeiro cria Receber/Pagar/Pagamentos no UPDATE.
        const portadorAnterior =
          cargaAtual.portadorExterno && typeof cargaAtual.portadorExterno === "object"
            ? (cargaAtual.portadorExterno as Record<string, unknown>)
            : null;
        payloadUpdate = {
          prestador: prestadorAlocacao,
          prestador_id: prestadorAlocacao,
          custo_prestador: custoFinal,
          carga: {
            ...cargaAtual,
            ...(motoristaAlocacao.trim() ? { motorista: motoristaAlocacao.trim() } : {}),
            ...(portadorAnterior ? { portadorExterno: { ...portadorAnterior, ativo: false } } : {}),
          },
          historico: historicoNovo,
          updated_at: new Date().toISOString(),
        };
      }
      if ((STATUS_PERMITEM_ALOCACAO as readonly string[]).includes(statusAtual)) {
        payloadUpdate.status = statusNovo;
      }

      const { error } = await supabase
        .from("ordens_servico")
        .update(payloadUpdate)
        .eq("id", osAlocando.id);

      if (error) throw error;

      // Externo/Avulso: sem prestador_id cadastrado o trigger não cria o
      // financeiro do prestador. A RPC SECURITY DEFINER garante, na mesma
      // transação e de forma idempotente por os_id, financeiro_pagar +
      // pagamentos_prestadores (sem abrir INSERT direto na tabela).
      if (modoExterno && custoFinal && custoFinal > 0) {
        try {
          const dataServico = osAlocando.dataProgramada || osAlocando.data || hojeISOSP();
          const dataBase = osAlocando.dataPrevisaoRepasse || osAlocando.data || hojeISOSP();
          let vencimento = dataBase;
          if (!osAlocando.dataPrevisaoRepasse && osAlocando.condicaoRepassePrestador !== "avista") {
            const d = new Date(`${hojeISOSP()}T12:00:00`);
            d.setDate(d.getDate() + 30);
            vencimento = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          }
          const { data: rpcData, error: rpcError } = await supabase.rpc(
            "f_registrar_pagamento_prestador_avulso",
            {
              p_os_id: osAlocando.id,
              p_prestador_nome: externoNome,
              p_prestador_documento: externoAlocacao.documento.trim() || null,
              p_valor_liquido: custoFinal,
              p_data_servico: dataServico,
              p_data_vencimento: vencimento,
            },
          );
          if (rpcError) throw new Error(rpcError.message);
          const retorno = (rpcData || {}) as { ok?: boolean; motivo?: string };
          if (retorno.ok === false) {
            throw new Error(retorno.motivo || "Falha ao registrar o financeiro do prestador externo.");
          }
        } catch (finErr) {
          const msg = finErr instanceof Error ? finErr.message : "Erro desconhecido";
          console.warn("[AlocarPrestador] Falha ao gerar financeiro do externo:", msg);
          toast.error("OS alocada, mas o financeiro do prestador externo não foi registrado.", {
            description: `${msg} Use "Alocar" novamente para reprocessar.`,
          });
        }
      }

      const nomeAlocado = modoExterno
        ? externoNome
        : prestadorAlocacaoNome || prestadorAlocacao || "";
      const statusLabelAlocacao = statusNovo
        ? STATUS_GLOBAL_INFO[obterStatusGlobalOS(String(statusNovo))]?.label || String(statusNovo)
        : "";
      toast.success(
        `${modoExterno ? "Prestador externo" : "Prestador"}${nomeAlocado ? ` ${nomeAlocado}` : ""} alocado na OS ${osAlocando.numero || ""}.`,
        {
          description: `${statusLabelAlocacao ? `Status: ${statusLabelAlocacao}. ` : ""}${
            custoFinal ? `Repasse: R$ ${custoFinal.toFixed(2)}` : "Sem repasse definido — pode ser informado depois."
          }`,
        },
      );
      fecharAlocacao();
      fetchOrdens();
    } catch (err) {
      toast.error(
        "Erro ao alocar prestador: " + (err instanceof Error ? err.message : String(err))
      );
    } finally {
      setSalvandoAlocacao(false);
    }
  };

  /** Copia os dados de identificação do motorista/veículo para cliente/portaria. */
  const copiarDadosMotoristaCliente = async (os: OrdemServico) => {
    try {
      const externo = os.carga?.portadorExterno;
      const externoAtivo = Boolean(externo?.ativo);
      let nome = String(os.prestador || "").trim();
      let placa = String(os.veiculoPlaca || "").trim();
      let veiculo = String(os.veiculoTipo || "").trim();
      let documento = "";
      let telefone = "";

      if (externoAtivo && externo) {
        nome = String(externo.nome || nome).trim();
        placa = String(externo.placaMoto || placa).trim();
        documento = String(externo.cpf || "").trim();
        telefone = String(externo.telefoneWhatsapp || "").trim();
        veiculo = String(externo.modeloCor || veiculo).trim();
      } else {
        const prestadorIdRaw = String((os as unknown as { prestadorId?: string }).prestadorId || "").trim();
        const prestadorEhUuid = /^[0-9a-f-]{36}$/i.test(String(os.prestador || ""));
        try {
          if (prestadorIdRaw || prestadorEhUuid) {
            const idBusca = prestadorIdRaw || String(os.prestador);
            const { data: pr } = await supabase
              .from("prestadores")
              .select("nome_completo, cpf_cnpj, telefone, whatsapp")
              .eq("id", idBusca)
              .maybeSingle();
            if (pr) {
              nome = String(pr.nome_completo || nome).trim();
              documento = String(pr.cpf_cnpj || "").trim();
              telefone = String(pr.telefone || pr.whatsapp || "").trim();
            }
          } else if (nome) {
            const { data: pr } = await supabase
              .from("prestadores")
              .select("nome_completo, cpf_cnpj, telefone, whatsapp")
              .eq("nome_completo", nome)
              .limit(1)
              .maybeSingle();
            if (pr) {
              documento = String(pr.cpf_cnpj || "").trim();
              telefone = String(pr.telefone || pr.whatsapp || "").trim();
            }
          }
        } catch {
          // dados extras opcionais; copia mesmo sem eles
        }
      }

      const texto = montarDadosMotoristaCliente({
        numeroOs: os.numero,
        nomeCompleto: nome,
        veiculo,
        placa,
        documento,
        telefone,
        status: os.status,
      });
      try {
        await navigator.clipboard.writeText(texto);
      } catch {
        const ta = document.createElement("textarea");
        ta.value = texto;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      toast.success("Dados do motorista copiados para o cliente/portaria!");
    } catch (err) {
      toast.error(
        "Não foi possível copiar os dados: " + (err instanceof Error ? err.message : String(err)),
      );
    }
  };

  const sugerirPrestadoresAlocacao = async () => {
    if (!osAlocando) return;
    setBuscandoSugestoesAlocacao(true);
    try {
      const enderecos = Array.isArray(osAlocando.enderecos) ? osAlocando.enderecos : [];
      const coleta = enderecos[0];
      const entrega = enderecos[enderecos.length - 1];
      const janela = String(osAlocando.janelaOperacional || "");
      const partes = janela.split(/[-–—]|às|as/i).map((p) => p.trim());
      const ctx: MatchOSContext = {
        tipoVeiculo: osAlocando.veiculoTipo || "",
        pesoKg: Number(osAlocando.carga?.peso || 0),
        cubagemM3: Number(osAlocando.carga?.cubagem || 0),
        temperatura: osAlocando.veiculoTermica || osAlocando.carga?.tipo || "",
        tipoCarga: osAlocando.carga?.tipo || "",
        cidadeColeta: coleta?.cidade || null,
        ufColeta: coleta?.estado || coleta?.uf || null,
        cidadeEntrega: entrega?.cidade || null,
        ufEntrega: entrega?.estado || entrega?.uf || null,
        data: osAlocando.dataProgramada || osAlocando.data || null,
        janelaInicio: coleta?.janelaInicio || partes[0] || "",
        janelaFim: coleta?.janelaFim || partes[1] || "",
        modalidade: osAlocando.modalidade || "esporadico",
        tipoOperacao: osAlocando.tipoOperacao || null,
      };
      const resultado = await buscarSugestoesPrestadores(ctx, 6);
      setSugestoesAlocacao(resultado.sugestoes);
      if (resultado.sugestoes.length === 0) {
        toast.info(
          resultado.eliminados.length > 0
            ? `Nenhum prestador passou nos requisitos eliminatórios (${resultado.eliminados.length} descartado(s)).`
            : "Nenhum prestador compatível com esta OS.",
        );
      }
    } catch (error) {
      const mensagem = error instanceof Error ? error.message : String(error);
      toast.error(`Erro ao sugerir prestadores: ${mensagem}`);
    } finally {
      setBuscandoSugestoesAlocacao(false);
    }
  };

  const handleReenviarAlertaRede = async (os: OrdemServico) => {
    if (!os.id) return;
    setAcaoOrfa({ osId: os.id, tipo: "rede" });
    try {
      const res = await reenviarAlertaRede(os.id, os.custoPrestador);
      if (res.sucesso) {
        const notificados = res.notificados ?? 0;
        toast.success(`Reenvio confirmado na Rede para ${notificados} prestador(es) ativo(s)`, {
          description: `OS ${os.numero} notificada novamente aos prestadores elegíveis.`,
        });
        setRedePorOS((prev) => ({ ...prev, [os.id as string]: "publicada" }));
      } else {
        toast.error(res.erro || "Não foi possível reenviar o alerta na Rede.");
      }
    } finally {
      setAcaoOrfa(null);
    }
  };

  /**
   * Publica a OS na Rede. Quando a OS já foi enviada alguma vez — inclusive
   * nos casos em que o serviço devolveria `MSG_REDE_JA_EXISTE` — não bloqueia:
   * converte a ação em reenvio do alerta aos prestadores elegíveis.
   */
  const handlePublicarNaRede = async (os: OrdemServico) => {
    if (!os.id) return;
    if (!(os.custoPrestador > 0)) {
      toast.error("Defina o valor de repasse (custo do prestador) antes de publicar na Rede.");
      return;
    }
    // A OS já foi enviada alguma vez → sempre reenvia (sem bloqueio).
    if (redePorOS[os.id]) {
      await handleReenviarAlertaRede(os);
      return;
    }
    setAcaoOrfa({ osId: os.id, tipo: "rede" });
    try {
      const res = await publicarOportunidade({ os_id: os.id, valor_prestador: os.custoPrestador });
      if (res.sucesso) {
        toast.success(`OS ${os.numero} publicada na Rede de Prestadores.`);
        setRedePorOS((prev) => ({ ...prev, [os.id as string]: "publicada" }));
      } else {
        const erro = res.erro || "";
        // Sem bloqueio: se já existe oportunidade, cai no reenvio do alerta.
        if (/já está na rede/i.test(erro) || /duplicate key|unique constraint|23505/i.test(erro)) {
          setAcaoOrfa(null);
          await handleReenviarAlertaRede(os);
          return;
        }
        toast.error(erro || "Não foi possível publicar na Rede.");
      }
    } catch (err) {
      const mensagem = err instanceof Error ? err.message : String(err);
      if (/já está na rede/i.test(mensagem) || /duplicate key|unique constraint|23505/i.test(mensagem)) {
        setAcaoOrfa(null);
        await handleReenviarAlertaRede(os);
        return;
      }
      toast.error(`Não foi possível publicar na Rede: ${mensagem}`);
    } finally {
      setAcaoOrfa(null);
    }
  };

  const iniciarCooldownBase = (osId: string) => {
    baseCooldownAtivoRef.current.add(osId);
    setBaseCooldown((prev) => ({ ...prev, [osId]: true }));
    const existente = baseCooldownTimers.current[osId];
    if (existente) clearTimeout(existente);
    baseCooldownTimers.current[osId] = setTimeout(() => {
      baseCooldownAtivoRef.current.delete(osId);
      setBaseCooldown((prev) => ({ ...prev, [osId]: false }));
      delete baseCooldownTimers.current[osId];
    }, 5000);
  };

  // Limpa os timers de cooldown ao desmontar a listagem.
  useEffect(() => {
    const timers = baseCooldownTimers.current;
    return () => {
      Object.values(timers).forEach((timer) => clearTimeout(timer));
    };
  }, []);

  const handleNotificarBase = async (os: OrdemServico) => {
    if (!os.id) return;
    if (baseCooldown[os.id] || baseCooldownAtivoRef.current.has(os.id)) return;
    // Desativa o botão por 5s já no clique (proteção contra duplo clique).
    iniciarCooldownBase(os.id);
    setAcaoOrfa({ osId: os.id, tipo: "base" });
    try {
      const res = await notificarBaseAgregados(os.id);
      if (!res.sucesso) {
        toast.error(res.erro || "Não foi possível notificar a base.");
      } else if (res.total === 0) {
        toast.warning("Nenhum prestador compatível elegível encontrado para notificar.");
      } else {
        toast.success("Base notificada com sucesso!");
      }
    } finally {
      setAcaoOrfa(null);
    }
  };

  const isAtrasada = (os: OrdemServico) => {
    if (os.status === "finalizada" || os.status === "cancelada") return false;
    // BUG 2 (Lote 2): NÃO usar `os.data` (coluna date, vira 00:00 e marca
    // "Atraso" horas depois da criação). O atraso real depende do prazo.
    const dateStr = os.previsaoTermino;
    if (!dateStr) return false;
    try {
      return new Date(dateStr).getTime() < new Date().getTime();
    } catch {
      return false;
    }
  };

  const safeFormatDate = (dateStr?: string) => {
    // Datas "YYYY-MM-DD" (coluna date) são formatadas por string: `new Date()`
    // interpretaria como UTC e exibiria o dia anterior em UTC-3.
    const iso = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
    return formatarDataBR(dateStr) || "—";
  };

  // Filtros, contagem e paginação são aplicados no BACKEND (antes do .range()).
  // A lista já chega filtrada — NÃO repetir o filtro no frontend (isso causava
  // páginas quase vazias quando o total absoluto era usado na paginação).
  const filtradas = ordens;

  const totalOrfas = ordens.filter(osSemPrestador).length;

  useEffect(() => {
    if (!osParaExcluir) return;
    (async () => {
      const osId = osParaExcluir.id;
      const [escalas, financeiro, pagamentos] = await Promise.all([
        supabase.from("alocacoes_escala").select("id", { count: "exact", head: true }).eq("ordem_servico_id", osId),
        supabase.from("financeiro_receber").select("id", { count: "exact", head: true }).eq("os_id", osId),
        supabase.from("pagamentos_prestadores").select("id", { count: "exact", head: true }).eq("os_id", osId),
      ]);
      setVinculosCount({
        escalas: escalas.count ?? 0,
        financeiro: financeiro.count ?? 0,
        pagamentos: pagamentos.count ?? 0,
      });
    })();
  }, [osParaExcluir]);

  const handleDelete = async () => {
    if (!osParaExcluir) return;

    // Senha administrativa centralizada (padrão oficial: admin123).
    if (!validarSenhaExclusaoAdmin(adminPassword)) {
      toast.error("Senha de administrador incorreta!");
      return;
    }

    try {
      setExcluindo(true);
      const osId = osParaExcluir.id;

      // Limpar registros vinculados antes de excluir a OS
      await Promise.allSettled([
        supabase.from("alocacoes_escala").delete().eq("ordem_servico_id", osId),
        supabase.from("financeiro_receber").delete().eq("os_id", osId),
        supabase.from("pagamentos_prestadores").delete().eq("os_id", osId),
        supabase.from("composicao_financeira_os").delete().eq("os_id", osId),
      ]);

      const { error } = await supabase.from("ordens_servico").delete().eq("id", osId);
      if (error) throw error;

      toast.success(`OS ${osParaExcluir.numero} excluída com sucesso.`);
      setOsParaExcluir(null);
      fetchOrdens();
    } catch (e: any) {
      toast.error("Erro ao excluir OS: " + e.message);
    } finally {
      setExcluindo(false);
    }
  };

  // PROMPT A — Duplicar OS: cria uma nova OS (em análise) com os mesmos dados
  // operacionais/carga/endereços da OS original, sem vínculos de execução.
  const handleDuplicarOS = async (os: OrdemServico) => {
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const clienteId = os.clienteId && UUID_RE.test(os.clienteId)
      ? os.clienteId
      : UUID_RE.test(String(os.cliente || ""))
        ? String(os.cliente)
        : "";
    if (!clienteId) {
      toast.error("OS sem cliente vinculado — não é possível duplicar.");
      return;
    }
    const pontos = Array.isArray(os.enderecos) ? os.enderecos : [];
    const enderecoTexto = (e: any) => String(e?.endereco || "").trim();
    const origem = pontos.find((e: any) => /colet|retir/i.test(String(e?.tipo || "")));
    const destino = [...pontos].reverse().find((e: any) => /entreg|destino/i.test(String(e?.tipo || "")));
    const origemTexto = enderecoTexto(origem) || enderecoTexto(pontos[0]) || "Origem a confirmar";
    const destinoTexto = enderecoTexto(destino) || enderecoTexto(pontos[pontos.length - 1]) || "Destino a confirmar";

    try {
      const resultado = await criarOrdemServico({
        cliente_id: clienteId,
        cliente: clienteId,
        status: "em_analise",
        origem: origemTexto,
        destino: destinoTexto,
        descricao: os.carga?.descricao || os.observacoesGerais || "",
        peso: Number(os.carga?.peso) || 0,
        volumes: Number(os.carga?.volumes) || 1,
        valor_declarado: Number(os.carga?.valorDeclarado) || 0,
        tipo_carga: os.carga?.tipo || "seca",
        observacoes: os.observacoesGerais || "",
        valor_cliente: Number(os.valorCliente) || 0,
        custo_prestador: Number(os.custoPrestador) || 0,
        prestador_id: UUID_RE.test(String(os.prestador || "")) ? String(os.prestador) : undefined,
        veiculo_tipo: os.veiculoTipo || undefined,
        placa: os.veiculoPlaca || undefined,
        enderecos: (os.enderecos as any) || [],
        metadata: {
          tipo_operacao: os.tipoOperacao || "fracionado",
          veiculo_sugerido: os.veiculoSugerido,
        },
      });
      if (!resultado.sucesso) {
        toast.error(`Erro ao duplicar OS: ${resultado.erro || "falha na comunicação"}`);
        return;
      }
      toast.success(`OS duplicada com sucesso${resultado.os_numero ? `: ${resultado.os_numero}` : ""}.`);
      fetchOrdens();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "erro desconhecido";
      toast.error(`Erro ao duplicar OS: ${msg}`);
    }
  };

  // Cancela a OS via UPDATE (não deleta): status → cancelada, prestador
  // liberado e alocações em aberto encerradas. O financeiro é tratado
  // pelos triggers (M109 / cancelamento de escala).
  const handleCancelarOS = async () => {
    if (!osParaCancelar) return;

    try {
      setCancelando(true);
      const osId = osParaCancelar.id;

      // 1) Alocações em aberto vinculadas → cancelada (preserva concluídas)
      const { error: errEsc } = await supabase
        .from("alocacoes_escala")
        .update({ status: "cancelada", updated_at: new Date().toISOString() })
        .eq("ordem_servico_id", osId)
        .not("status", "in", "(concluida,cancelada)");
      if (errEsc) throw errEsc;

      // 2) OS → cancelada + liberação do prestador (sem deletar)
      const { error: errOs } = await supabase
        .from("ordens_servico")
        .update({
          status: "cancelada",
          prestador: null,
          prestador_id: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", osId);
      if (errOs) throw errOs;

      toast.success(`OS ${osParaCancelar.numero} cancelada. Prestador liberado.`);
      setOsParaCancelar(null);
      fetchOrdens();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      toast.error("Erro ao cancelar OS: " + msg);
    } finally {
      setCancelando(false);
    }
  };

  const clientesDisponiveis = clientesFiltro;
  const rotaResumoAlocacao = osAlocando
    ? resumoRotaOSDetalhado(osAlocando.enderecos || []).texto ||
      osAlocando.unidade ||
      "Rota não informada"
    : "";
  const veiculoResumoAlocacao = osAlocando
    ? [osAlocando.veiculoTipo, osAlocando.veiculoPlaca].filter(Boolean).join(" · ") ||
      "Veículo não informado"
    : "";
  const repassePrevistoAlocacao =
    Number(osAlocando?.custoPrestador || 0) > 0
      ? Number(osAlocando?.custoPrestador).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
      : null;

  if (modoForm) {
    return (
      <OrdemServicoForm
        key={`${modoForm}-${osSelecionada?.id || "novo"}`}
        os={osSelecionada || undefined}
        modo={modoForm}
        onVoltar={() => { setModoForm(null); setOsSelecionada(null); fetchOrdens(); }}
        onSalvar={handleSalvar}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-bold">Ordens de Serviço</h2>
            <Badge variant="outline" className="text-[10px] font-bold">
              Recorte: {somenteAbertasOutrosDias
                ? "Abertas de outros dias"
                : rotuloPeriodoAtivo(filtroPeriodo, hojeISOSP(), dataInicio, dataFim)}
            </Badge>
          </div>
          <p className="text-sm text-muted-foreground">{totalCount ?? filtradas.length} OS encontrada(s)</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setShowFiltros(!showFiltros)} className={showFiltros ? "bg-muted" : ""}>
            <Filter className="w-4 h-4 mr-1" /> Filtros
          </Button>
          <Button
            className="bg-orange-500 hover:bg-orange-600 text-white"
            onClick={() => {
              // Isola a nova criação: sem OS anterior e sem rascunho antigo.
              setOsSelecionada(null);
              limparRascunhoNovaOS();
              setModoForm("novo");
            }}
          >
            <Plus className="w-4 h-4 mr-1" /> Nova OS
          </Button>
        </div>
      </div>

      {/* Barra executiva — 6 KPIs clicáveis (filtram a tabela imediatamente) */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6">
        {KPI_EXECUTIVO.map(({ key, label, badge, icon: Icon, alerta }) => {
          const ativo = kpiAtivo === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => aplicarKpiExecutivo(key)}
              aria-pressed={ativo}
              className={`group relative overflow-hidden rounded-xl border p-3 text-left transition-all ${
                ativo
                  ? alerta
                    ? "border-rose-300 bg-rose-50 ring-2 ring-rose-200 shadow-sm"
                    : "border-violet-400 bg-violet-50 ring-2 ring-violet-200 shadow-sm"
                  : "border-border bg-card hover:border-violet-200 hover:bg-violet-50/40"
              }`}
            >
              <span className={`absolute inset-x-0 top-0 h-0.5 ${alerta ? "bg-rose-500" : ativo ? "bg-violet-500" : "bg-violet-200"}`} />
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[10px] font-bold uppercase tracking-wide text-muted-foreground">{label}</p>
                  <p className="mt-1 text-2xl font-black leading-none text-foreground">{kpiCounts[key]}</p>
                </div>
                <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${alerta ? "bg-rose-100 text-rose-600" : "bg-violet-100 text-violet-700"}`}>
                  <Icon className="h-4 w-4" />
                </span>
              </div>
              <span className={`mt-2 inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide ${
                alerta ? "border-rose-200 bg-rose-50 text-rose-600" : "border-violet-200 bg-violet-50 text-violet-700"
              }`}>
                {badge}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Cards contam apenas OS oficiais (OS-…) no recorte de período ativo. “Finalizadas Hoje” considera o dia atual.
      </p>

      {showFiltros && (
        <Card className="border-orange-100 shadow-sm animate-in slide-in-from-top duration-200">
          <CardContent className="p-4 grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Status</Label>
              <Select value={filtroStatus} onValueChange={(v) => { setFiltroStatus(v); setKpiAtivo(v === "todos" ? "total" : null); setSomenteRiscoSla(false); }}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todos os Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Status</SelectItem>
                  {STATUS_FILTRO_OPCOES.map((op) => (
                    <SelectItem key={op.value} value={op.value}>{op.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Cliente</Label>
              <Select value={filtroCliente} onValueChange={setFiltroCliente}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todos os Clientes" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Clientes</SelectItem>
                  {clientesDisponiveis.map(c => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Tipo Veículo</Label>
              <Select value={filtroTipoVeiculo} onValueChange={setFiltroTipoVeiculo}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todos os Veículos" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Veículos</SelectItem>
                  <SelectItem value="moto">Moto</SelectItem>
                  <SelectItem value="carro_passeio">Carro Passeio</SelectItem>
                  <SelectItem value="fiorino">Fiorino</SelectItem>
                  <SelectItem value="van">Van</SelectItem>
                  <SelectItem value="hr">HR</SelectItem>
                  <SelectItem value="vuc">VUC</SelectItem>
                  <SelectItem value="tres_quartos">3/4</SelectItem>
                  <SelectItem value="toco">Toco</SelectItem>
                  <SelectItem value="truck">Truck</SelectItem>
                  <SelectItem value="carreta">Carreta</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Tipo Carga</Label>
              <Select value={filtroTipoCarga} onValueChange={setFiltroTipoCarga}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todas as Cargas" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todas as Cargas</SelectItem>
                  <SelectItem value="Seca">Seca</SelectItem>
                  <SelectItem value="Refrigerada">Refrigerada</SelectItem>
                  <SelectItem value="Congelada">Congelada</SelectItem>
                  <SelectItem value="Mista">Mista</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Tipo Operação</Label>
              <Select value={filtroTipo} onValueChange={setFiltroTipo}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todas as Operações" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todas as Operações</SelectItem>
                  <SelectItem value="Coleta e Entrega">Coleta e Entrega</SelectItem>
                  <SelectItem value="Apenas Coleta">Apenas Coleta</SelectItem>
                  <SelectItem value="Apenas Entrega">Apenas Entrega</SelectItem>
                  <SelectItem value="Transferência">Transferência</SelectItem>
                  <SelectItem value="Dedicado">Dedicado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-[10px] uppercase font-bold text-muted-foreground">Período</Label>
              <Select value={filtroPeriodo} onValueChange={setFiltroPeriodo}>
                <SelectTrigger className="h-9">
                  <SelectValue placeholder="Todo o período" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="hoje">Hoje</SelectItem>
                  <SelectItem value="ontem">Ontem</SelectItem>
                  <SelectItem value="semana">Últimos 7 dias</SelectItem>
                  <SelectItem value="todos">Todas as datas</SelectItem>
                  <SelectItem value="mes">Este mês</SelectItem>
                  <SelectItem value="personalizado">Período personalizado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {filtroPeriodo === "personalizado" && (
              <div className="md:col-span-4 grid grid-cols-2 gap-4 animate-in fade-in duration-300">
                <div className="space-y-1.5">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground">Data Inicial</Label>
                  <Input type="date" value={dataInicio} onChange={(e) => setDataInicio(e.target.value)} className="h-9 min-w-[140px] pr-2" />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground">Data Final</Label>
                  <Input type="date" value={dataFim} onChange={(e) => setDataFim(e.target.value)} className="h-9 min-w-[140px] pr-2" />
                </div>
              </div>
            )}
            <div className="flex items-end">
              <Button variant="ghost" size="sm" className="text-xs text-orange-600 h-9" onClick={() => {
                setFiltroStatus("todos");
                setKpiAtivo("total");
                setSomenteRiscoSla(false);
                setFiltroCliente("todos");
                setFiltroPeriodo("hoje");
                setSomenteAbertasOutrosDias(false);
                setFiltroTipo("todos");
                setFiltroTipoVeiculo("todos");
                setFiltroTipoCarga("todos");
                setDataInicio("");
                setDataFim("");
                setBusca("");
              }}>Limpar Filtros</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-4 space-y-3">
          {/* Seletor rápido de data: Hoje (padrão), Ontem, Últimos 7 dias, Todas e período customizado */}
          <div className="flex flex-col gap-2 rounded-lg border bg-slate-50/70 p-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              <Calendar className="w-4 h-4 text-orange-500" />
              {[
                { value: "hoje", label: "Hoje" },
                { value: "ontem", label: "Ontem" },
                { value: "semana", label: "Últimos 7 dias" },
                { value: "todos", label: "Todas as datas" },
              ].map((op) => (
                <Button
                  key={op.value}
                  type="button"
                  size="sm"
                  variant={!somenteAbertasOutrosDias && filtroPeriodo === op.value ? "default" : "outline"}
                  className="h-8 text-xs"
                  onClick={() => aplicarPeriodoRapido(op.value)}
                >
                  {op.label}
                </Button>
              ))}
              <div className="flex items-center gap-1">
                <Input
                  type="date"
                  aria-label="Data inicial"
                  value={dataInicio}
                  onChange={(e) => {
                    setDataInicio(e.target.value);
                    setFiltroPeriodo("personalizado");
                    setSomenteAbertasOutrosDias(false);
                    setPage(1);
                  }}
                  className="h-8 w-[150px] min-w-[150px] shrink-0 pr-2 text-xs"
                />
                <span className="text-[10px] text-muted-foreground">até</span>
                <Input
                  type="date"
                  aria-label="Data final"
                  value={dataFim}
                  onChange={(e) => {
                    setDataFim(e.target.value);
                    setFiltroPeriodo("personalizado");
                    setSomenteAbertasOutrosDias(false);
                    setPage(1);
                  }}
                  className="h-8 w-[150px] min-w-[150px] shrink-0 pr-2 text-xs"
                />
              </div>
            </div>
            <Badge className="w-fit border border-orange-200 bg-orange-50 text-[10px] font-bold text-orange-800">
              Recorte ativo: {somenteAbertasOutrosDias
                ? "Abertas de outros dias"
                : rotuloPeriodoAtivo(filtroPeriodo, hojeISOSP(), dataInicio, dataFim)}
            </Badge>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <Input placeholder="Buscar número/4 últimos dígitos, OS, alocação, roteiro, cliente, prestador, placa..." value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-9 h-10" />
            </div>
            {/* FILTRO RÁPIDO — OSs órfãs (sem prestador) */}
            <Button
              variant={somenteSemPrestador ? "default" : "outline"}
              size="sm"
              className={`h-10 whitespace-nowrap ${somenteSemPrestador ? "bg-red-600 hover:bg-red-700 text-white" : "border-red-200 text-red-700 hover:bg-red-50"}`}
              onClick={() => setSomenteSemPrestador((v) => !v)}
              title="Mostrar apenas OSs sem prestador (risco de atraso)"
            >
              <ShieldAlert className="w-4 h-4 mr-2" />
              Só sem prestador
              {totalOrfas > 0 && (
                <span className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${somenteSemPrestador ? "bg-white/20" : "bg-red-100 text-red-700"}`}>
                  {totalOrfas}
                </span>
              )}
            </Button>
          </div>
        </CardContent>
      </Card>

      {alertaAbertas.total > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 shadow-sm sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">
                Atenção: {alertaAbertas.total} OS de dias anteriores seguem abertas (não fechadas).
              </p>
              <p className="text-[11px] text-amber-800">
                Em análise: {alertaAbertas.emAnalise} · Em andamento: {alertaAbertas.emAndamento} · Risco SLA: {alertaAbertas.riscoSla}
              </p>
            </div>
          </div>
          {somenteAbertasOutrosDias ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 shrink-0 border-amber-400 bg-white text-xs font-bold text-amber-900 hover:bg-amber-100"
              onClick={voltarParaHoje}
            >
              Voltar para Hoje
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 shrink-0 border-amber-400 bg-white text-xs font-bold text-amber-900 hover:bg-amber-100"
              onClick={verAbertasOutrosDias}
            >
              Ver abertas de outros dias
            </Button>
          )}
        </div>
      )}

      <Card className="border-none shadow-sm overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead className="text-[10px] uppercase font-bold">Nº OS</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Cliente</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Rota</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Tipo Veículo</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Carga</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Prestador / Placa</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Sinc</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Prazo</TableHead>
                  <TableHead className="text-[10px] uppercase font-bold">Status</TableHead>
                  <TableHead className="text-right text-[10px] uppercase font-bold">Ações</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow><TableCell colSpan={10} className="text-center py-16">
                    <div className="flex flex-col items-center gap-3 text-muted-foreground">
                      <Loader2 className="w-8 h-8 animate-spin text-orange-500" />
                      <p className="font-medium">Carregando ordens de serviço...</p>
                    </div>
                  </TableCell></TableRow>
                ) : filtradas.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="text-center py-20">
                      <div className="flex flex-col items-center gap-2 text-muted-foreground">
                        <Search className="w-10 h-10 opacity-20" />
                        <p className="font-medium">Nenhuma Ordem de Serviço encontrada.</p>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : filtradas.map(os => {
                  const atrasada = isAtrasada(os);
                  const comOcorrencia = os.status === "ocorrencia";
                  const semPrestador = osSemPrestador(os);
                  const portadorExterno = os.carga?.portadorExterno;
                  const externoAtivo = Boolean(portadorExterno?.ativo);
                  const naRede = Boolean(os.id && redePorOS[os.id]);
                  const redeAceita = Boolean(os.id && redePorOS[os.id] === "aceita");
                  const farolSla = classificarSlaAlocacao((os as OSComDataCriacao).createdAt, semPrestador);
                  const riscoSlaPendente = emRiscoSlaPendente(
                    os.status,
                    (os as OSComDataCriacao).createdAt,
                  );
                  const statusAtivo = !STATUS_ENCERRADOS.includes(String(os.status)) && os.status !== "rascunho";
                  const paradaHa = statusAtivo
                    ? formatarTempoParada((os as OSComDataCriacao).createdAt)
                    : "";
                  // BUG 2 (refino): coluna Rota com bairro + cidade nas DUAS pontas
                  // (antes só a origem cabia / era truncada).
                  const resumoRota = resumoRotaOSDetalhado(os.enderecos);
                  const rotaTexto = resumoRota.texto || os.unidade || "Rota padrão";
                  // Rota legível: origem e destino em linhas separadas (sem corte confuso).
                  const listaRota = (os.enderecos || []).filter(
                    (e) => e && (e.endereco || e.bairro || e.cidade || e.logradouro),
                  );
                  const rotaOrigem = listaRota.length > 0 ? rotuloPontoRotaDetalhado(listaRota[0]) : "";
                  const rotaDestino = listaRota.length > 1 ? rotuloPontoRotaDetalhado(listaRota[listaRota.length - 1]) : "";
                  // Distância total da OS (banco → coordenadas → geocodificação).
                  const kmBanco = Number(os.distanciaKm);
                  const kmOS =
                    Number.isFinite(kmBanco) && kmBanco > 0
                      ? kmBanco
                      : os.id
                        ? distanciaEstimadaPorOS[os.id] ?? distanciaSincronaOS(os)
                        : distanciaSincronaOS(os);

                  return (
                    <TableRow
                      key={os.id}
                      className={`transition-colors group ${
                        semPrestador
                          ? FAROL_SLA_ROW[farolSla?.nivel ?? "ok"]
                          : riscoSlaPendente
                            ? "bg-red-50/60 border-l-4 border-l-red-500 hover:bg-red-50"
                            : "hover:bg-muted/30"
                      }`}
                    >
                      <TableCell className="py-4">
                        <div className="flex items-center gap-1.5 font-bold text-sm">
                          {comOcorrencia && <AlertTriangle className="w-3.5 h-3.5 text-orange-500" />}
                          {semPrestador && <ShieldAlert className="w-3.5 h-3.5 text-red-600 animate-pulse" />}
                          <span className="whitespace-nowrap tabular-nums">{os.numero}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1 text-xs text-gray-500">
                          <Calendar className="w-3 h-3" /> {safeFormatDate(os.data)}
                        </div>
                        {(os as OSComDataCriacao).createdAt && (
                          <div
                            className="mt-0.5 flex items-center gap-1 text-[11px] text-gray-400"
                            title="Data e hora exatas em que a OS foi solicitada"
                          >
                            <Clock className="w-3 h-3" /> Solicitada{" "}
                            {formatarDataHoraSolicitacaoBR((os as OSComDataCriacao).createdAt)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                         <div className="flex flex-wrap items-center gap-1.5">
                           <span className="font-semibold text-sm">{os.cliente || "—"}</span>
                           {os.clienteCotacao && (
                             <Badge className="border border-violet-200 bg-violet-100 px-1.5 py-0 text-[9px] font-bold uppercase text-violet-700">
                               Cliente Cotação
                             </Badge>
                           )}
                           {os.agendadaCotacao && (
                             <Badge
                               title={`Agendado: ${os.agendamentoCotacao || "a confirmar"}`}
                               className="gap-1 whitespace-nowrap border border-amber-300 bg-amber-100 px-1.5 py-0 text-[9px] font-bold normal-case tracking-normal text-amber-900"
                             >
                               <Clock className="h-2.5 w-2.5 shrink-0" /> Agendado:{" "}
                               {os.agendamentoCotacao || "a confirmar"}
                             </Badge>
                           )}
                         </div>
                         <div className="text-[10px] text-muted-foreground uppercase tracking-tight">{os.tipoOperacao || "Transporte"}</div>
                      </TableCell>
                       <TableCell>
                         <div className="flex max-w-[300px] flex-col gap-0.5" title={rotaTexto}>
                           <div className="flex items-start gap-1.5 text-xs font-semibold text-foreground">
                             <span className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                             <span className="min-w-0 break-words leading-snug">{rotaOrigem || rotaTexto}</span>
                           </div>
                           {rotaDestino && (
                             <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
                               <ArrowRight className="mt-0.5 h-3 w-3 shrink-0 text-primary/70" />
                               <span className="min-w-0 break-words leading-snug">{rotaDestino}</span>
                             </div>
                           )}
                            {resumoRota.multiplos && (
                              <span className="mt-0.5 w-fit rounded-full bg-violet-100 px-1.5 py-0 text-[9px] font-bold uppercase tracking-tight text-violet-700">
                                {resumoRota.paradas} paradas
                              </span>
                            )}
                            {kmOS != null && kmOS > 0 && (
                              <span
                                className="mt-1 inline-flex w-fit items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-1.5 py-0 text-[9px] font-bold text-slate-600"
                                title="Distância total estimada da OS"
                              >
                                <MapPin className="h-2.5 w-2.5 text-slate-400" />
                                {formatarDistanciaKm(kmOS)} km
                              </span>
                            )}
                         </div>
                       </TableCell>
                       <TableCell>
                          <div className="flex items-center gap-1 text-xs font-semibold">
                            <IconeVeiculo tipo={os.veiculoTipo} />
                            <span>{os.veiculoTipo || "—"}</span>
                          </div>
                       </TableCell>
                       <TableCell>
                         <div className="text-xs font-semibold">{os.carga?.tipo || "Seca"}</div>
                         <div className="text-[10px] text-muted-foreground truncate max-w-[100px]">{os.carga?.descricao || "—"}</div>
                       </TableCell>
                        <TableCell>
                         {semPrestador ? (
                           <div className="flex flex-col gap-1 rounded-lg border border-red-200/80 bg-red-50/70 p-2">
                             <Badge className="w-fit gap-1 border border-red-200 bg-red-100 px-2 py-0.5 text-[9px] font-bold uppercase text-red-700">
                               <ShieldAlert className="w-3 h-3" /> Sem prestador
                             </Badge>
                             {paradaHa ? (
                               <span className={`inline-flex w-fit items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[10px] font-bold text-white ${FAROL_SLA_CLASSES[farolSla?.nivel ?? "ok"]}`}>
                                 <Clock className="h-3 w-3" /> Em aberto há {paradaHa}
                               </span>
                             ) : (
                               <span className="text-[10px] font-medium text-red-600">
                                 Nenhum motorista alocado
                               </span>
                             )}
                             {paradaHa && farolSla && (
                               <span className="text-[9px] font-bold uppercase tracking-wide text-red-600">
                                 {farolSla.label}
                               </span>
                             )}
                           </div>
                          ) : (
                           <div className="flex flex-col gap-1">
                             <div className="flex items-center gap-2">
                               <Avatar className="w-7 h-7 border border-muted shadow-sm">
                                 <AvatarFallback className="text-[9px] font-bold bg-primary/5 text-primary">
                                   {(externoAtivo ? portadorExterno?.nome : os.prestador)?.[0] || "?"}
                                 </AvatarFallback>
                               </Avatar>
                               <div className="flex flex-col min-w-0">
                                 <span className="flex flex-wrap items-center gap-1 text-sm font-medium">
                                   <span className="truncate">
                                     {externoAtivo ? (portadorExterno?.nome || "Externo") : (os.prestador || "Pendente")}
                                   </span>
                                   {externoAtivo && (
                                     <Badge variant="outline" className="h-4 border-orange-200 bg-orange-50 px-1 text-[8px] font-bold text-orange-700">
                                       Externo / Avulso
                                     </Badge>
                                   )}
                                 </span>
                                  <span className="text-[10px] font-bold text-orange-600">
                                    {externoAtivo
                                      ? (portadorExterno?.placaMoto || os.veiculoPlaca || "—")
                                      : (os.veiculoPlaca || "—")}
                                    {(() => {
                                      const telRaw = externoAtivo
                                        ? (portadorExterno?.telefoneWhatsapp || "")
                                        : (os.prestadorTelefone || "");
                                      const tel = formatarTelefoneMotorista(telRaw) || telRaw;
                                      return tel ? (
                                        <span className="ml-1 font-medium text-slate-500">· {tel}</span>
                                      ) : null;
                                    })()}
                                  </span>
                                </div>
                              </div>
                             <Button
                               type="button"
                               variant="outline"
                               size="sm"
                               className="h-6 w-fit gap-1 px-1.5 text-[9px] font-bold text-slate-700 hover:bg-slate-50"
                               title="Copiar dados do motorista para cliente/portaria"
                               onClick={(e) => {
                                 e.stopPropagation();
                                 void copiarDadosMotoristaCliente(os);
                               }}
                             >
                               <Copy className="h-3 w-3" /> Copiar p/ cliente
                             </Button>
                           </div>
                         )}
                      </TableCell>
                      <TableCell>
                        {os.id && syncStatusMap[os.id] ? (
                          <Badge className={`${syncStatusMap[os.id].classe} text-[8px] font-bold py-0 px-1.5`}>
                            {syncStatusMap[os.id].label}
                          </Badge>
                        ) : (
                          <span className="text-[9px] text-slate-400">—</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className={`text-sm font-medium ${atrasada ? 'text-red-600' : ''}`}>
                          {os.previsaoTermino ? safeFormatDate(os.previsaoTermino) : "Sem prazo"}
                        </div>
                        {(atrasada || riscoSlaPendente) && (
                          <Badge className="mt-1 flex w-fit items-center gap-1 whitespace-nowrap border border-red-300 bg-red-600 px-1.5 py-0 text-[9px] font-bold uppercase text-white">
                            <AlertTriangle className="h-2.5 w-2.5" />
                            {atrasada ? "Atraso" : "Risco de SLA"}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge className={`${obterClasseBadgeGlobal(os.status, "preenchido")} inline-flex items-center whitespace-nowrap text-[9px] uppercase font-bold py-0.5 px-2`}>
                          {statusAtivo && (
                            <span
                              className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current animate-pulse"
                              aria-hidden="true"
                            />
                          )}
                          {STATUS_GLOBAL_INFO[obterStatusGlobalOS(os.status)].label}
                        </Badge>
                        {(os.dataProgramada || os.previsaoInicio) && (
                          <div className="mt-1 flex items-center gap-0.5 whitespace-nowrap text-[9px] font-bold uppercase text-blue-600">
                            <Clock className="w-2.5 h-2.5" /> Agendado
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {/* Ações sempre visíveis — o lápis de edição não pode
                            depender de hover (regressão reportada).
                            flex-wrap + shrink-0: em telas estreitas (ou com os
                            botões extras "sem prestador") os botões quebram para
                            uma 2ª linha em vez de serem comprimidos/cortados. */}
                        <div className="flex flex-wrap items-center justify-end gap-1 [&>button]:shrink-0">
                          {(() => {
                            const resumoDiario = os.id ? diarioResumoPorOs[os.id] : undefined;
                            const totalNotas = resumoDiario?.total || 0;
                            const temFixada = Boolean(resumoDiario?.fixada);
                            return (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className={`relative h-8 gap-1 px-2 text-[11px] font-bold ${
                                  temFixada
                                    ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                                }`}
                                title={`Diário da OS${totalNotas ? ` — ${totalNotas} nota(s) da equipe` : ""}${temFixada ? " · possui nota fixada" : ""}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setOsDiario(os);
                                }}
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                {totalNotas > 0 && <span>{totalNotas}</span>}
                                {temFixada && (
                                  <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-white" />
                                )}
                              </Button>
                            );
                          })()}
                          {semPrestador && (
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 border-orange-200 bg-orange-50 px-2 text-[11px] font-semibold text-orange-700 hover:bg-orange-100 hover:text-orange-800"
                                title="Alocar Prestador"
                                disabled={acaoOrfa?.osId === os.id}
                                onClick={(e) => { e.stopPropagation(); abrirAlocacao(os); }}
                              >
                                <UserPlus className="w-3.5 h-3.5" /> Alocar Prestador
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-8 w-8 hover:bg-amber-50 hover:text-amber-600"
                                title="Notificar base/agregados"
                                disabled={acaoOrfa?.osId === os.id || Boolean(baseCooldown[os.id])}
                                onClick={(e) => { e.stopPropagation(); handleNotificarBase(os); }}
                              >
                                {acaoOrfa?.osId === os.id && acaoOrfa?.tipo === "base" ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
                              </Button>
                              <div className="mx-1 h-6 w-px bg-border" />
                            </>
                          )}
                          {!STATUS_ENCERRADOS.includes(String(os.status)) && !redeAceita && (semPrestador || naRede) && (
                            <>
                              {naRede ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-8 gap-1 border-violet-200 bg-violet-50 px-2 text-[11px] font-semibold text-violet-700 hover:bg-violet-100 hover:text-violet-800"
                                  title="Reenviar a oferta/alerta para os prestadores elegíveis na Rede"
                                  disabled={acaoOrfa?.osId === os.id}
                                  onClick={(e) => { e.stopPropagation(); void handleReenviarAlertaRede(os); }}
                                >
                                  {acaoOrfa?.osId === os.id && acaoOrfa?.tipo === "rede" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Network className="w-3.5 h-3.5" />}
                                  Reenviar na Rede
                                </Button>
                              ) : (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-8 gap-1 border-violet-200 bg-violet-50 px-2 text-[11px] font-semibold text-violet-700 hover:bg-violet-100 hover:text-violet-800"
                                  title="Publicar na Rede de Prestadores"
                                  disabled={acaoOrfa?.osId === os.id}
                                  onClick={(e) => { e.stopPropagation(); void handlePublicarNaRede(os); }}
                                >
                                  {acaoOrfa?.osId === os.id && acaoOrfa?.tipo === "rede" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Network className="w-3.5 h-3.5" />}
                                  Publicar na Rede
                                </Button>
                              )}
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 border-violet-200 bg-white px-2 text-[11px] font-semibold text-violet-700 hover:bg-violet-50 hover:text-violet-800"
                                title="Radar da Rede — quem visualizou e distância até a coleta"
                                onClick={(e) => { e.stopPropagation(); setOsRadar(os); }}
                              >
                                <Radar className="w-3.5 h-3.5" /> Radar da Rede
                              </Button>
                              <div className="mx-1 h-6 w-px bg-border" />
                            </>
                          )}
                          {!STATUS_ENCERRADOS.includes(String(os.status)) && (
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1 border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100 hover:text-emerald-800"
                              title="Finalizar OS"
                              onClick={(e) => { e.stopPropagation(); setOsFinalizando(os); }}
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" /> Finalizar OS
                            </Button>
                          )}
                          <Button
                            size="sm"
                            className="h-8 gap-1.5 bg-[#3B1E6D] px-2.5 text-[11px] font-bold text-white hover:bg-[#2E1065]"
                            title="Ver comprovantes" onClick={(e) => { e.stopPropagation(); setOsComprovantes(os); }}
                          >
                            <FileCheck className="w-3.5 h-3.5" /> OS &amp; Comprovantes
                          </Button>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-8 gap-1 px-2 text-[11px] font-bold"
                                title="Ações"
                                onClick={(e) => e.stopPropagation()}
                              >
                                Ações <ChevronDown className="w-3.5 h-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                              <DropdownMenuItem onClick={() => { setOsPreview(os); setShowPreview(true); }}>
                                <Eye className="mr-2 h-3.5 w-3.5" /> Visualizar OS
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() => setOsProtocolo(os)}
                                className="text-emerald-700 focus:text-emerald-800"
                              >
                                <MessageCircle className="mr-2 h-3.5 w-3.5" /> Enviar Protocolo WhatsApp
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={os.status === "finalizada" || os.status === "cancelada"}
                                title={os.status === "finalizada" || os.status === "cancelada" ? "OS finalizada/cancelada não pode ser editada" : "Editar"}
                                onClick={() => { if (os.status === "finalizada" || os.status === "cancelada") return; setOsSelecionada(os); setModoForm("editar"); }}
                              >
                                <Edit className="mr-2 h-3.5 w-3.5" /> Editar OS
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => { setOsRastreamento(os); setShowRastreamento(true); }}>
                                <LocateFixed className="mr-2 h-3.5 w-3.5" /> Rastrear na Torre de Controle
                              </DropdownMenuItem>
                              <DropdownMenuItem title="Histórico da OS" onClick={() => setOsHistorico(os)}>
                                <span className="mr-2"><History className="w-4 h-4"/></span> Timeline & Histórico
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => void handleDuplicarOS(os)}>
                                <Copy className="mr-2 h-3.5 w-3.5" /> Duplicar OS
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                              {!STATUS_ENCERRADOS.includes(String(os.status)) && (
                                <DropdownMenuItem
                                  onClick={() => setOsFinalizando(os)}
                                  className="text-emerald-700 focus:text-emerald-800"
                                >
                                  <CheckCircle2 className="mr-2 h-3.5 w-3.5" /> Finalizar OS
                                </DropdownMenuItem>
                              )}
                              {!STATUS_ENCERRADOS.includes(String(os.status)) && (
                                <DropdownMenuItem onClick={() => setOsParaCancelar(os)} className="text-amber-700 focus:text-amber-800">
                                  <XCircle className="mr-2 h-3.5 w-3.5" /> Cancelar OS
                                </DropdownMenuItem>
                              )}
                              <DropdownMenuItem onClick={() => setOsParaExcluir(os)} className="text-red-600 focus:text-red-700">
                                <Trash2 className="mr-2 h-3.5 w-3.5" /> Excluir OS
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>

      <PaginationBar
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
        onPageChange={(next) => {
          setPage(next);
          window.scrollTo({ top: 0, behavior: "smooth" });
        }}
        loading={isLoading}
      />

      {/* Modal Confirmação Exclusão */}
      {/* Modal Histórico da OS */}
      <Dialog open={!!osHistorico} onOpenChange={(open) => { if (!open) setOsHistorico(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-5 w-5 text-slate-600" /> Histórico — {osHistorico?.numero || "OS"}
            </DialogTitle>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto pr-1">
            <HistoricoOS historico={osHistorico?.historico} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOsHistorico(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Diário da OS — Drawer lateral compartilhado da equipe */}
      <DiarioOsDrawer
        open={!!osDiario}
        onOpenChange={(open) => { if (!open) setOsDiario(null); }}
        os={DiarioOsAlvoDeOrdem(osDiario)}
        onAlterou={() => {
          const idAtual = osDiario?.id;
          if (!idAtual) return;
          void carregarResumoDiarioPorOs([idAtual]).then((mapa) => {
            setDiarioResumoPorOs((prev) => ({ ...prev, ...mapa }));
          });
        }}
      />

      {/* Modal Alocar Prestador */}
      <Dialog open={!!osAlocando} onOpenChange={(open) => { if (!open) fecharAlocacao(); }}>
        <DialogContent className="w-[96vw] max-w-2xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-orange-500" /> Alocar Prestador
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {osAlocando && (
              <div className="rounded-xl border border-orange-100 bg-gradient-to-r from-orange-50 via-white to-white p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-bold text-slate-800">
                    {osAlocando.numero || "OS"}
                    {osAlocando.cliente ? ` · ${osAlocando.cliente}` : ""}
                  </p>
                  <Badge className={`${obterClasseBadgeGlobal(osAlocando.status, "preenchido")} text-[10px]`}>
                    {STATUS_GLOBAL_INFO[obterStatusGlobalOS(osAlocando.status)].label}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-muted-foreground">
                  <span className="truncate"><strong className="text-slate-700">Rota:</strong> {rotaResumoAlocacao}</span>
                  <span className="truncate"><strong className="text-slate-700">Veículo:</strong> {veiculoResumoAlocacao}</span>
                  {repassePrevistoAlocacao && (
                    <span><strong className="text-slate-700">Repasse previsto:</strong> {repassePrevistoAlocacao}</span>
                  )}
                </div>
                <p className="text-muted-foreground">
                  {statusPosAlocacao === "em_rota"
                    ? "Ao alocar, o status muda para Em Rota e o financeiro do prestador (pagar e pagamentos) é gerado automaticamente."
                    : "Ao alocar, o status muda para Alocado e o financeiro do prestador (pagar e pagamentos) é gerado automaticamente."}
                </p>
              </div>
            )}

            {/* Abas Cadastrado | Externo / Avulso (padrão visual do OrdemServicoForm) */}
            <div className="grid grid-cols-2 gap-2 rounded-xl bg-muted/40 p-1">
              <button
                type="button"
                onClick={() => setAbaAlocacao("cadastrado")}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                  abaAlocacao === "cadastrado"
                    ? "bg-white text-orange-700 shadow-sm ring-1 ring-orange-200"
                    : "text-slate-600 hover:bg-white/60"
                }`}
              >
                <Truck className="h-3.5 w-3.5" /> Cadastrado
              </button>
              <button
                type="button"
                onClick={() => setAbaAlocacao("externo")}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition ${
                  abaAlocacao === "externo"
                    ? "bg-white text-orange-700 shadow-sm ring-1 ring-orange-200"
                    : "text-slate-600 hover:bg-white/60"
                }`}
              >
                <UserPlus className="h-3.5 w-3.5" /> Externo / Avulso
              </button>
            </div>

            {abaAlocacao === "cadastrado" ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-1.5 border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100"
                    onClick={() => void sugerirPrestadoresAlocacao()}
                    disabled={buscandoSugestoesAlocacao}
                  >
                    {buscandoSugestoesAlocacao ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {buscandoSugestoesAlocacao ? "Analisando..." : "Sugerir Melhores Prestadores"}
                  </Button>
                  <span className="text-[10px] text-muted-foreground">Requisitos + score (0–100)</span>
                </div>

                {sugestoesAlocacao.length > 0 && (
                  <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-indigo-100 bg-indigo-50/40 p-2">
                    {sugestoesAlocacao.map((s, i) => (
                      <div
                        key={s.prestadorId}
                        className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white p-2"
                      >
                        <span className="text-[11px] font-black text-slate-500">{i + 1}º</span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1">
                            <p className="truncate text-xs font-bold text-slate-800">{s.nome}</p>
                            <Badge
                              variant="outline"
                              className={`text-[9px] font-bold ${PERFORMANCE_CORES[s.categoriaPerformance]}`}
                            >
                              {s.categoriaPerformance}
                            </Badge>
                          </div>
                          <p className="truncate text-[10px] text-slate-500">
                            {s.veiculo?.tipo || "—"}
                            {s.veiculo?.capacidadeKg ? ` · ${s.veiculo.capacidadeKg}kg` : ""}
                            {s.regiao ? ` · ${s.regiao}` : ""}
                          </p>
                          <p className="truncate text-[10px] text-emerald-700">{s.motivos.slice(0, 3).join(" · ")}</p>
                        </div>
                        <Badge className={i === 0 ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-700"}>
                          {s.compatibilidade}%
                        </Badge>
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 bg-emerald-600 px-2 text-[11px] text-white hover:bg-emerald-700"
                          onClick={() => {
                            setPrestadorAlocacao(s.prestadorId);
                            setPrestadorAlocacaoNome(s.nome);
                            void preencherRepasseAoSelecionar(s.prestadorId);
                          }}
                        >
                          Selecionar
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <Label>Prestador *</Label>
                  <SearchableSelect
                    table="prestadores"
                    labelField="nome_completo"
                    searchFields={["nome_completo", "cpf_cnpj", "telefone", "whatsapp"]}
                    placeholder="Buscar prestador (nome, CPF/CNPJ, telefone)..."
                    value={prestadorAlocacao}
                    onChange={(value, record) => {
                      setPrestadorAlocacao(value);
                      setPrestadorAlocacaoNome(String(record?.nome_completo || ""));
                      if (value) void preencherRepasseAoSelecionar(value);
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label>Nome do motorista (opcional)</Label>
                  <Input
                    value={motoristaAlocacao}
                    onChange={(e) => setMotoristaAlocacao(e.target.value)}
                    placeholder="Ex.: João Silva"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-3 rounded-xl border border-orange-200 bg-orange-50/40 p-3">
                <p className="text-xs font-bold uppercase tracking-wider text-orange-700">
                  Identificação do prestador externo
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Nome Completo *</Label>
                    <Input
                      value={externoAlocacao.nome}
                      onChange={(e) => setExternoAlocacao((p) => ({ ...p, nome: e.target.value }))}
                      placeholder="Ex.: João da Silva"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Placa do Veículo *</Label>
                    <Input
                      value={externoAlocacao.placa}
                      onChange={(e) =>
                        setExternoAlocacao((p) => ({ ...p, placa: formatarPlacaVeiculo(e.target.value) }))
                      }
                      placeholder="ABC-1D23"
                      className="font-mono uppercase"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Documento / CPF (opcional)</Label>
                    <Input
                      value={externoAlocacao.documento}
                      onChange={(e) =>
                        setExternoAlocacao((p) => ({ ...p, documento: formatarDocumentoMotorista(e.target.value) }))
                      }
                      placeholder="000.000.000-00"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Telefone / WhatsApp (opcional)</Label>
                    <Input
                      type="tel"
                      value={externoAlocacao.telefone}
                      onChange={(e) =>
                        setExternoAlocacao((p) => ({ ...p, telefone: formatarTelefoneMotorista(e.target.value) }))
                      }
                      placeholder="(11) 99999-9999"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Modelo / Cor (opcional)</Label>
                    <Input
                      value={externoAlocacao.modeloCor}
                      onChange={(e) => setExternoAlocacao((p) => ({ ...p, modeloCor: e.target.value }))}
                      placeholder="Ex.: Honda CG 160 Preta"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Origem do Prestador (opcional)</Label>
                    <Input
                      value={externoAlocacao.origem}
                      onChange={(e) => setExternoAlocacao((p) => ({ ...p, origem: e.target.value }))}
                      placeholder="Ex.: Indicação, FreteBras, Grupo de WhatsApp"
                    />
                  </div>
                </div>

              </div>
            )}

            <div className="space-y-1.5">
              <Label>Repasse do prestador (R$) — opcional</Label>
              <div className="relative">
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={repasseAlocacao}
                  onChange={(e) => setRepasseAlocacao(e.target.value)}
                  placeholder="0,00"
                />
                {calculandoRepasse && (
                  <Loader2 className="absolute right-2.5 top-3 h-4 w-4 animate-spin text-slate-400" />
                )}
              </div>
              <p className="text-[11px] text-muted-foreground">
                {calculandoRepasse
                  ? "Calculando pela tabela da cotação vinculada..."
                  : "Se vazio, usa a tabela/cotação quando existir. Pode ficar em branco — não bloqueia a alocação. Nunca usa a receita/margem como repasse."}
              </p>
            </div>

            <div className="space-y-1.5 rounded-xl border bg-slate-50/70 p-3">
              <Label className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Status após alocar
              </Label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setStatusPosAlocacao("alocado")}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    statusPosAlocacao === "alocado"
                      ? "border-blue-400 bg-blue-50 text-blue-700 ring-2 ring-blue-100"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  Alocado
                </button>
                <button
                  type="button"
                  onClick={() => setStatusPosAlocacao("em_rota")}
                  className={`rounded-lg border px-3 py-2 text-xs font-bold transition ${
                    statusPosAlocacao === "em_rota"
                      ? "border-indigo-400 bg-indigo-50 text-indigo-700 ring-2 ring-indigo-100"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  Em Rota
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Aplica a OS em Rascunho, Em análise, Pendente, Aberta ou Agendada; status mais avançados são preservados.
              </p>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={fecharAlocacao} disabled={salvandoAlocacao}>
              Cancelar
            </Button>
            <Button
              className="gap-2 bg-orange-500 text-white hover:bg-orange-600"
              onClick={handleAlocarPrestador}
              disabled={salvandoAlocacao}
            >
              {salvandoAlocacao ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              Alocar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!osParaExcluir}
        onOpenChange={() => {
          setOsParaExcluir(null);
          setAdminPassword("");
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-red-600 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Confirmar Exclusão
            </DialogTitle>
          </DialogHeader>
          <div className="py-4 space-y-4">
            <p className="text-sm text-muted-foreground">
              Você está prestes a excluir a <strong>OS {osParaExcluir?.numero}</strong>. Esta ação é irreversível e removerá todos os históricos e vínculos financeiros.
            </p>
            {(vinculosCount.escalas > 0 || vinculosCount.financeiro > 0 || vinculosCount.pagamentos > 0) && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-3 space-y-1">
                <p className="text-xs font-bold text-red-700 uppercase">Registros vinculados encontrados</p>
                {vinculosCount.escalas > 0 && <p className="text-xs text-red-600">• {vinculosCount.escalas} programação(ões) vinculada(s)</p>}
                {vinculosCount.financeiro > 0 && <p className="text-xs text-red-600">• {vinculosCount.financeiro} registro(s) financeiro(s) a receber</p>}
                {vinculosCount.pagamentos > 0 && <p className="text-xs text-red-600">• {vinculosCount.pagamentos} pagamento(s) a prestador(es)</p>}
                <p className="text-xs text-red-700 font-semibold mt-1">Todos serão removidos permanentemente.</p>
              </div>
            )}
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-bold text-amber-800">Confirmação por senha administrativa</p>
              <p className="mt-0.5 text-[11px] text-amber-700">
                Exclusão liberada temporariamente foi substituída pela senha administrativa padrão (admin123).
              </p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="os-admin-password" className="text-xs">Senha de Administrador</Label>
              <Input
                id="os-admin-password"
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void handleDelete();
                }}
                placeholder="Digite a senha administrativa"
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setOsParaExcluir(null);
                setAdminPassword("");
              }}
            >
              Cancelar
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={excluindo}>
              {excluindo ? "Excluindo..." : "Confirmar Exclusão"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancelar OS — UPDATE para cancelada (sem deletar) + liberação do prestador */}
      <Dialog open={!!osParaCancelar} onOpenChange={() => { if (!cancelando) setOsParaCancelar(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-red-600 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Cancelar OS
            </DialogTitle>
          </DialogHeader>
          <div className="py-4 space-y-4">
            <p className="text-sm text-muted-foreground">
              Você está prestes a cancelar a <strong>OS {osParaCancelar?.numero}</strong>. A OS será marcada como <strong>cancelada</strong> (sem exclusão de registro) e o prestador alocado será liberado.
            </p>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-bold text-amber-800">O que acontece ao confirmar</p>
              <ul className="mt-1 space-y-0.5 text-[11px] text-amber-700 list-disc list-inside">
                <li>Status da OS → <strong>cancelada</strong> (histórico preservado)</li>
                <li>Prestador/motorista liberado da OS</li>
                <li>Alocações em aberto vinculadas → canceladas</li>
                <li>Financeiro tratado automaticamente pelos triggers do sistema</li>
              </ul>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOsParaCancelar(null)} disabled={cancelando}>Voltar</Button>
            <Button variant="destructive" onClick={handleCancelarOS} disabled={cancelando}>
              {cancelando ? "Cancelando..." : "Confirmar Cancelamento"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Finalizar OS — Modo Rápido (Baixa Direta) ou Detalhado por Endereço */}
      <FinalizarOSDialog
        open={!!osFinalizando}
        os={osFinalizando}
        onOpenChange={(open) => { if (!open) setOsFinalizando(null); }}
        onFinalizado={() => { void fetchOrdens(); }}
      />

      {/* Envio manual do Protocolo de Entrega pelo WhatsApp (ações rápidas da OS) */}
      <EnvioProtocoloWhatsAppDialog
        open={!!osProtocolo}
        onOpenChange={(open) => { if (!open) setOsProtocolo(null); }}
        osId={osProtocolo?.id || ""}
        numeroOs={osProtocolo?.numero}
        clienteId={osProtocolo?.clienteId || null}
        onEnviado={() => { void fetchOrdens(); }}
      />

      {/* Modal Rastreamento — telemetria real do App (portal_tracking_realtime) */}
      <RastreamentoOSDialog
        open={showRastreamento}
        onOpenChange={(open) => {
          setShowRastreamento(open);
          if (!open) setOsRastreamento(null);
        }}
        os={osRastreamento}
      />

      {/* Modal Preview OS */}
      <Dialog open={showPreview} onOpenChange={(open) => { if (!open) { setShowPreview(false); setOsPreview(null); } }}>
        <DialogContent className="w-[96vw] max-w-[1600px] max-h-[92vh] h-full overflow-hidden flex flex-col p-0">
          <DialogHeader className="px-6 py-4 border-b">
            <DialogTitle className="flex items-center gap-2">
              <Eye className="w-5 h-5 text-blue-500" /> Visualização da Ordem de Serviço
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto px-6 py-4">
            {osPreview && <OrdemServicoPreview os={osPreview} onVoltar={() => { setShowPreview(false); setOsPreview(null); }} />}
          </div>
        </DialogContent>
      </Dialog>

      {/* Modal Comprovantes / POD — visão única em quase tela cheia */}
      <Dialog open={!!osComprovantes} onOpenChange={(open) => { if (!open) setOsComprovantes(null); }}>
        <DialogContent className="w-[96vw] max-w-[1600px] h-[94vh] flex flex-col overflow-hidden">
          <DialogHeader className="border-b pb-3 shrink-0">
            <DialogTitle className="flex items-center gap-2">
              <FileCheck className="w-5 h-5 text-emerald-600" /> OS &amp; Comprovantes
            </DialogTitle>
            <p className="text-xs text-muted-foreground">
              {rotuloNumeroOS(osComprovantes?.numero)} · {osComprovantes?.cliente || "—"}
            </p>
          </DialogHeader>
          <div className="flex-1 min-h-0 overflow-hidden px-4 py-4">
            {osComprovantes && (
              <EntregasComprovantes osId={osComprovantes.id} numeroOs={osComprovantes.numero} />
            )}
          </div>
          <DialogFooter className="shrink-0">
            <Button variant="outline" onClick={() => setOsComprovantes(null)}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Radar da Rede — prestadores notificados, visualização e distância até a coleta */}
      <RadarRedeDialog
        open={!!osRadar}
        onOpenChange={(open) => { if (!open) setOsRadar(null); }}
        os={osRadar}
      />
    </div>
  );
};

export default OrdensServicoLista;
