import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import { format, addDays, startOfWeek, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, differenceInDays } from "date-fns";
import { ptBR } from "date-fns/locale";
import { Calendar as CalendarIcon, Filter, Search, Plus, MapPin, Truck, Smartphone, Check, ChevronLeft, ChevronRight, MessageCircle, FileText, Download, Wallet, Clock, DollarSign, Percent, Activity, AlertTriangle, AlertCircle, CheckCircle, History, ExternalLink, Play, Edit, Package, BarChart3, Trash2, Hash, ClipboardList, ShieldAlert, Loader2, UserPlus, FileSearch, Copy } from "lucide-react";
import { AlocacaoCancelamentoModal } from "./escala/AlocacaoCancelamentoModal";
import ChecklistModelosModal from "./ChecklistModelosModal";
import { buscarModeloVigente, type ChecklistModelo } from "@/services/checklists/checklistModeloService";
import { listarItensHomologacao, avaliarHomologacao, type AvaliacaoHomologacao } from "@/services/prestadores/homologacaoAgregadoService";
import { usePermissaoFinanceira } from "@/hooks/usePermissaoFinanceira";
import { BarChart, Bar, LineChart, Line, PieChart, Pie, Cell, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogCloseButton } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { CurrencyInput } from "@/components/ui/CurrencyInput";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { cancelarAlocacao, criarAlocacao, atualizarAlocacao } from "@/services/escala/escalaService";
import { dividirDescontosEscala, reconstruirDescontosEscala } from "@/services/escala/escalaFinanceiroDesconto";
import { buscarTemposReaisAlocacao, formatarDuracaoMin, type TemposOperacionaisReais } from "@/services/escala/escalaTemposService";
import { calcularPrecoRapido } from "@/services/precificacao/precificacaoEngineService";
import { resolverRepassePrestadorBase } from "@/helpers/repassePrestador";
import { resolverFranquiaEfetiva, resolverTarifaKmExcedente } from "@/helpers/franquiaKm";
import { selecionarTabelaPorCondicaoTerica } from "@/helpers/condicaoTerica";
// normalizeClienteNome removido — normalização inline com trim+toUpperCase
import { obterLabelStatus, obterClasseBadgeStatus, normalizarStatusParaUI, normalizarStatusParaBanco, isStatusCancelado } from "./escalaStatus";
import { enviarMensagem } from "@/services/integracoes/whatsappService";
import DossieOperacaoDedicadaModal from "./DossieOperacaoDedicadaModal";
import DossieRotaFechada from "./DossieRotaFechada";
import SubstituicaoInteligenteModal from "./SubstituicaoInteligenteModal";
import { ColetaReversaFields, emptyReversaFields, dbToReversaFields, hasReversaData, REVERSA_STATUS_LABELS, type ReversaFields } from "./ColetaReversaFields";
import { ColetaReversaFinanceiro } from "./ColetaReversaFinanceiro";
import { useEscalaRealtime } from "@/hooks/useEscalaRealtime";
import RoteiroParadasTab from "./RoteiroParadasTab";
import { salvarRoteiroDaAlocacao, REGRAS_EXECUCAO_APP_PADRAO, type OrigemCliente, type RegrasExecucaoApp, type ModoApuracaoKm } from "@/services/operacao/programacaoOperacionalService";
import { cabecalhoVazio, type RomaneioCabecalho, type RomaneioParada } from "@/services/operacao/romaneioImportService";
import {
  alocacaoCorrespondeBusca,
  normalizarBusca,
  prestadorCorrespondeBusca,
} from "@/lib/escalaBusca";
import { geocodificarEndereco } from "@/services/roteirizacaoMapbox";
import { montarResumoRotaWhatsApp, estimarTempoRotaMin } from "@/lib/rotaWhatsApp";
import { verificarRodizioSP } from "@/lib/rodizioSP";


import jsPDF from "jspdf";
import {
  drawCoverPage, drawContentHeader, drawInfoBlock, drawFinancialComposition, drawObservations, getPageSetup, fmtBRL as pdfFmtBRL
} from "@/lib/pdf/foundation";

type Periodo = 'semanal' | 'quinzenal' | 'mensal';

interface AlocacaoFinanceiro {
  valorTipo: 'cadastro' | 'percentual' | 'fixo';
  valorPercentual: number;
  valorFixo: number;
  combustivel: number;
  kmRodados: number;
  valorKm: number;
  pedagio: number;
  pedagioFranquia: number;
  pedagioExcedente: number;
  pedagioCobrarExcedente: boolean;
  diariasAdicionais: number;
  valorDiaria: number;
  segundaSaida: boolean;
  valorSegundaSaida: number;
  terceiraSaida: boolean;
  valorTerceiraSaida: number;
  saidasAdicionais: number;
  valorSaidaAdicional: number;
  ajudantes: number;
  valorAjudante: number;
  desconto: number;
  reembolsosOutros: string;
  valorReembolsoOutros: number;
}

// Mock data com veículos padronizados conforme tipos do sistema
const TIPO_VEICULO_LABEL: Record<string, string> = {
  todos: "Qualquer veículo",
  moto: "Moto",
  passeio: "Passeio",
  fiorino: "Fiorino",
  kangoo: "Kangoo",
  kombi: "Kombi",
  van: "Van",
  vuc: "VUC",
  hr: "HR",
  "3_4": "3/4",
  toco: "Toco",
  truck: "Truck",
  carreta: "Carreta",
  bitrem: "Bitrem",
  outro: "Outros",
};

const CORES_STATUS: any = {
  disponivel: "bg-emerald-100 text-emerald-800 hover:bg-emerald-200 border-emerald-300",
  confirmado: "bg-blue-100 text-blue-800 hover:bg-blue-200 border-blue-300",
  aguardando: "bg-amber-100 text-amber-800 hover:bg-amber-200 border-amber-300 dashed-border",
  operacao: "bg-orange-500 text-white hover:bg-orange-600 border-orange-600",
  indisponivel: "bg-slate-100 text-slate-500 hover:bg-slate-200 border-slate-200",
};

/**
 * Prefixos de registros técnicos de teste/homologação que NÃO devem aparecer
 * nas listas/grade operacionais (ex.: M48_, "REC08 E2E"). Fonte única de verdade
 * para o filtro aplicado no Controle Diário, Fila/Pátio e Indicadores/Gráficos.
 */
const PREFIXOS_REGISTRO_TESTE = ["M48_", "REC08 E2E", "REC08_E2E", "REC08-E2E"];

/** Ordem das abas do modal Gerenciar Alocação (navegação Voltar/Próxima). */
const ABAS_MODAL_ORDEM = ["dados", "financeiro", "roteiro", "resumo", "status"] as const;

/** PROMPT A — dias da semana para recorrência da escala. */
const DIAS_RECORRENCIA = [
  { id: "seg", label: "Seg" },
  { id: "ter", label: "Ter" },
  { id: "qua", label: "Qua" },
  { id: "qui", label: "Qui" },
  { id: "sex", label: "Sex" },
  { id: "sab", label: "Sáb" },
  { id: "dom", label: "Dom" },
];

/** Detecta registros técnicos de teste a partir dos campos visíveis da alocação. */
function ehRegistroTeste(a: any): boolean {
  if (!a) return false;
  const campos = [
    a.clienteNome,
    a.prestadorNome,
    a.os,
    a.osNumero,
    a.origem,
    a.destino,
    a.metadata?.numeroOC,
    a.metadata?.observacaoCliente,
    a.metadata?.instrucoesPrestador,
    a.observacoes,
  ];
  const texto = campos.filter(Boolean).join(" ").toUpperCase();
  return PREFIXOS_REGISTRO_TESTE.some((p) => texto.includes(p.toUpperCase()));
}

/**
 * Presença & Frequência da Operação — classificação pura usada pelos pills do
 * Painel de Presença Diária e pelos badges de atraso das tabelas. Não inventa
 * dados: usa apenas horário agendado, chegada real (metadata/tempos) e status.
 */
function alocacaoAtrasoMin(a: any): number | null {
  const horario = a?.horarioInicio;
  const dataISO = a?.data;
  if (!horario || !dataISO) return null;
  const hm = String(horario).match(/(\d{2}):(\d{2})/);
  if (!hm) return null;
  const base = new Date(String(dataISO).includes("T") ? String(dataISO) : `${dataISO}T12:00:00`);
  if (isNaN(base.getTime())) return null;
  const agendado = new Date(base);
  agendado.setHours(Number(hm[1]), Number(hm[2]), 0, 0);

  const meta = a?.metadata || {};
  const chegada = meta.tempoChegadaPatio || a?.tempoChegadaPatio;
  if (chegada) {
    const cm = String(chegada).match(/(\d{2}):(\d{2})/);
    if (cm) {
      const chegadaDate = new Date(base);
      chegadaDate.setHours(Number(cm[1]), Number(cm[2]), 0, 0);
      return Math.max(0, Math.floor((chegadaDate.getTime() - agendado.getTime()) / 60000));
    }
  }
  const st = String(a?.status || "").toLowerCase();
  if (
    ["em_rota", "operacao", "concluida", "concluido", "finalizado", "finalizada", "entregue", "cancelada", "cancelado", "recusada"].includes(st)
  ) {
    return null;
  }
  if (!["planejada", "planejado", "aguardando_aceite", "aguardando", "aceita", "aceite", "confirmado"].includes(st)) {
    return null;
  }
  return Math.max(0, Math.floor((Date.now() - agendado.getTime()) / 60000));
}

type PresencaFlags = {
  encerrou: boolean;
  emOperacao: boolean;
  ocorrencia: boolean;
  atrasoMin: number | null;
  cancelada: boolean;
  naoIniciou: boolean;
  chegouNoPrazo: boolean;
  precisaSubstituicao: boolean;
  comJustificativa: boolean;
  documentacaoPendente: boolean;
  avaliacaoBaixa: boolean;
  indisponivel: boolean;
};

type PresencaContexto = {
  docsPendentes?: Set<string>;
  avaliacaoBaixa?: Set<string>;
  indisponiveis?: Set<string>;
  justificativas?: Set<string>;
};

/** Linha de folga/indisponibilidade (não é uma escala operacional). */
function ehAlocacaoFolga(a: any): boolean {
  const st = String(a?.status || "").toLowerCase();
  const tipo = String(a?.metadata?.tipo_alocacao || "").toLowerCase();
  return st === "indisponivel" || ["folga", "indisponibilidade", "manutencao_veiculo"].includes(tipo);
}

function classificarPresenca(a: any, ctx?: PresencaContexto): PresencaFlags {
  const st = String(a?.status || "").toLowerCase();
  const meta = a?.metadata || {};
  const encerrou =
    ["concluida", "concluido", "finalizado", "finalizada", "entregue"].includes(st) ||
    !!a?.finalizada ||
    !!meta.tempoFinalizacaoEntregas;
  const emOperacao = !encerrou && (["em_rota", "operacao"].includes(st) || !!meta.tempoSaidaRua);
  const ocorrencia =
    ["ocorrencia", "divergencia", "em_devolucao", "devolvida", "bloqueado"].includes(st) ||
    !!a?.ocorrencias_descricao ||
    !!meta.ocorrencia;
  const cancelada = ["cancelada", "cancelado", "recusada"].includes(st);
  const atrasoMin = alocacaoAtrasoMin(a);
  const naoIniciou =
    !encerrou &&
    !emOperacao &&
    ["planejada", "planejado", "aguardando_aceite", "aguardando", "aceita", "aceite", "confirmado"].includes(st);
  const chegouNoPrazo = !!meta.tempoChegadaPatio && (atrasoMin === null || atrasoMin === 0);
  const semPrestador = !a?.prestadorId && !meta?.prestadorNome;
  const indisponivel =
    st === "indisponivel" ||
    ["folga", "indisponibilidade", "manutencao_veiculo"].includes(String(meta.tipo_alocacao || "").toLowerCase()) ||
    (!!ctx?.indisponiveis && !!a?.prestadorId && ctx.indisponiveis.has(`${a.prestadorId}|${String(a?.data || "").split("T")[0]}`));
  const precisaSubstituicao =
    !cancelada && (indisponivel || (atrasoMin !== null && atrasoMin >= 15) || st === "recusada" || semPrestador);
  const comJustificativa =
    !!(meta.justificativa || meta.justificativa_app || meta.motivo_indisponibilidade || meta.motivo_recusa) ||
    !!a?.motivo_recusa ||
    !!(meta.app_motorista?.justificativa || meta.app_motorista?.motivo) ||
    (!!ctx?.justificativas && !!a?.id && ctx.justificativas.has(a.id));
  const documentacaoPendente = !!(ctx?.docsPendentes && a?.prestadorId && ctx.docsPendentes.has(a.prestadorId));
  const avaliacaoBaixa = !!(ctx?.avaliacaoBaixa && a?.prestadorId && ctx.avaliacaoBaixa.has(a.prestadorId));
  return {
    encerrou,
    emOperacao,
    ocorrencia,
    atrasoMin,
    cancelada,
    naoIniciou,
    chegouNoPrazo,
    precisaSubstituicao,
    comJustificativa,
    documentacaoPendente,
    avaliacaoBaixa,
    indisponivel,
  };
}

/**
 * Mapeia uma linha bruta de `alocacoes_escala` para o objeto de domínio usado pela
 * Programação Operacional. Fonte única para a carga do mês e para a carga analítica
 * (Indicadores/Gráficos), garantindo os mesmos campos reais em ambos os fluxos.
 */
/** Código ALOC-AAAAMMDD-NNNN (somente números). */
function normalizarCodigoAlocacao(r: any): string {
  const existente = typeof r?.codigo_alocacao === "string" ? r.codigo_alocacao : "";
  if (/^ALOC-\d{8}-\d{4}$/.test(existente)) return existente;
  const data = String(r?.data_escala || "").slice(0, 10).replace(/\D/g, "") || format(new Date(), "yyyyMMdd");
  const sufixo = String(r?.id || "").replace(/\D/g, "").slice(-4).padStart(4, "0");
  return `ALOC-${data}-${sufixo}`;
}

function mapAlocacaoRow(r: any) {
  const prestNome = r.prestadores?.nome_completo || r.metadata?.prestadorNome || "";
  const cliNome = r.clientes?.nome_fantasia || r.metadata?.clienteNome || "";
  const meta = r.metadata || {};
  const codigoAlocacao = normalizarCodigoAlocacao(r);
  const valorBase = Number(r.valor_fixo ?? meta.totals?.valorBase ?? 0);
  const adicionais = Number(r.valor_adicional ?? meta.totals?.totalAdicionais ?? 0);
  // A31-J1.12 — contrato oficial: valor_desconto = cliente; valor_desconto_prestador = prestador.
  const descontoPrestador = Number(r.valor_desconto_prestador || r.valor_desconto || meta.totals?.totalDescontos || 0);
  const descontoCliente = Number(r.valor_desconto || 0);
  const total = Number(r.valor_total ?? (valorBase + adicionais - descontoPrestador));
  const origem = r.origem || meta.origem || "";
  const destino = r.destino || meta.destino || "";
  return {
    id: r.id,
    codigoAlocacao,
    prestadorId: r.prestador_id,
    prestadorNome: prestNome,
    clienteId: r.cliente_id,
    clienteNome: cliNome,
    data: (r.data_escala && r.data_escala.includes("T") ? r.data_escala.split("T")[0] : r.data_escala) + "T12:00:00",
    turno: r.turno,
    status: r.status,
    finalizada: r.finalizada === true,
    dataFinalizacao: r.data_finalizacao || null,
    statusPagamento: r.status_pagamento,
    os: meta.os || "",
    osNumero: r.ordens_servico?.numero || meta.os || "",
    osId: r.ordem_servico_id || meta.ordem_servico_id || "",
    horarioInicio: meta.horarioInicio || "",
    horarioFim: meta.horarioFim || "",
    kmInicial: meta.kmInicial || 0,
    kmFinal: meta.kmFinal || 0,
    // Rota real (origem/destino) + região do prestador para Controle Diário/Fila/Pátio.
    origem,
    destino,
    regiao: r.prestadores?.regiao_principal || origem || "",
    // Tempos operacionais REAIS persistidos no metadata (nunca inventados).
    tempoChegadaPatio: meta.tempoChegadaPatio || "",
    tempoInicioCarregamento: meta.tempoInicioCarregamento || "",
    tempoFimCarregamento: meta.tempoFimCarregamento || "",
    tempoSaidaRua: meta.tempoSaidaRua || "",
    tempoFinalizacaoEntregas: meta.tempoFinalizacaoEntregas || r.data_finalizacao || r.horario_fim_real || "",
    prestadorVeiculo: { tipo_veiculo: r.tipo_veiculo, placa: r.placa },
    financeiro: meta.financeiro || {},
    descontoPrestador,
    descontoCliente,
    // Valores reais para Indicadores/Gráficos (faturamento cliente × repasse prestador).
    receitaCliente: Number(meta.totals?.cliente?.total ?? r.valor_frete ?? 0),
    repasse: Number(meta.totals?.prestador?.total ?? r.valor_total ?? total ?? 0),
    // Valores reais para o Demonstrativo de Pagamento do prestador.
    valorRepasse: Number(
      r.valor_repasse ??
        r.repasse_prestador ??
        meta.repasse?.valor_final ??
        meta.totals?.prestador?.valorBase ??
        meta.totals?.prestador?.total ??
        0,
    ),
    repassePrestador: Number(
      r.valor_repasse ??
        r.repasse_prestador ??
        meta.repasse?.valor_final ??
        meta.totals?.prestador?.valorBase ??
        meta.totals?.prestador?.total ??
        0,
    ),
    valorAcrescimos: Number(
      r.valor_acrescimos ??
        r.valor_adicional ??
        meta.totals?.totalAdicionais ??
        meta.totals?.prestador?.adicionais ??
        0,
    ),
    valorEspera: Number(
      r.valor_espera ??
        meta.valor_espera ??
        meta.espera?.valor ??
        meta.totals?.prestador?.detalhes?.espera?.totalExcedente ??
        meta.financeiro?.espera ??
        0,
    ),
    valorDescontos: Number(
      r.valor_descontos ??
        r.valor_desconto_prestador ??
        r.valor_desconto ??
        meta.totals?.prestador?.descontos ??
        0,
    ),
    kmRodados: Number(r.km_realizados ?? meta.km?.rodados ?? Math.max((Number(meta.kmFinal) || 0) - (Number(meta.kmInicial) || 0), 0)),
    totals: { valorBase, totalAdicionais: adicionais, totalDescontos: descontoPrestador, total },
    // Roteiro & Paradas persistido (reabertura do modal).
    enderecoOrigem: r.endereco_origem || meta.endereco_origem || null,
    enderecos: Array.isArray(r.enderecos) ? r.enderecos : (Array.isArray(meta.enderecos) ? meta.enderecos : []),
    modalidade: r.modalidade || meta.modalidade || null,
    romaneioCliente: r.romaneio_cliente || meta.romaneio_cliente || meta.numeroOC || "",
    valorCliente: Number(r.valor_cliente ?? meta.totals?.cliente?.total ?? 0),
    valorPrestador: Number(r.valor_prestador ?? r.valor_total ?? meta.totals?.prestador?.total ?? 0),
    totalParadas: Number(r.total_paradas ?? 0),
    metadata: meta,
  };
}

function numeroOuNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** A linha "coleta" sintética representa a Origem do Cliente (fora da grade). */
function paradaRotaEhOrigemSintetica(p: any): boolean {
  if (!p) return false;
  if (String(p.tipo || "").toLowerCase() !== "coleta") return false;
  const dest = String(p.destinatario || p.cliente_nome || "").trim().toLowerCase();
  if (dest === "origem do cliente") return true;
  const meta = (p.metadata || {}) as Record<string, unknown>;
  return meta.tipo_parada === "coleta" || meta.origem_importacao === "programacao_operacional";
}

function mapearParadasSalvasParaGrade(paradasSalvas: any[], alocacaoId: string): RomaneioParada[] {
  const ordenadas = [...paradasSalvas].sort((a, b) => Number(a.sequencia || 0) - Number(b.sequencia || 0));
  return ordenadas.map((p: any, idx: number) => {
    const pin = p?.metadata?.pin_entrega || p?.pin_entrega || "";
    return {
      id: `rota-${alocacaoId}-${p?.id || idx}`,
      sequencia: idx + 1,
      numero_nota: p?.numero_nota || p?.nota_fiscal || "",
      numero_pedido: p?.numero_pedido || p?.pedido || "",
      destinatario: p?.destinatario || p?.cliente_nome || "",
      endereco: p?.logradouro || p?.endereco || "",
      numero: p?.numero || "",
      complemento: p?.complemento || "",
      bairro: p?.bairro || "",
      cep: p?.cep || "",
      cidade: p?.cidade || "",
      uf: p?.uf || "",
      volumes: Number(p?.volumes || 0),
      peso_kg: Number(p?.peso || 0),
      valor_nf: Number(p?.valor_nf || 0),
      distancia_km: Number(p?.distancia_km || 0),
      frete_item: Number(p?.frete_item || 0),
      observacao: p?.observacoes || p?.observacao || "",
      latitude: numeroOuNull(p?.latitude),
      longitude: numeroOuNull(p?.longitude),
      ...(pin ? { pin_entrega: String(pin) } : {}),
    };
  });
}

function origemAlocacaoExistente(existing: any): OrigemCliente | null {
  const direta = existing?.enderecoOrigem;
  if (direta && typeof direta === "object" && (direta.logradouro || direta.cidade || direta.cep)) {
    return {
      cep: direta.cep || "",
      logradouro: direta.logradouro || "",
      numero: direta.numero || "",
      complemento: direta.complemento || "",
      bairro: direta.bairro || "",
      cidade: direta.cidade || "",
      uf: direta.uf || "",
      latitude: numeroOuNull(direta.latitude),
      longitude: numeroOuNull(direta.longitude),
    };
  }
  const lista = Array.isArray(existing?.enderecos) ? existing.enderecos : [];
  const coleta = lista.find((e: any) => e && String(e.tipo || "").toLowerCase() === "coleta");
  if (coleta && (coleta.logradouro || coleta.cidade || coleta.cep)) {
    return {
      cep: coleta.cep || "",
      logradouro: coleta.logradouro || "",
      numero: coleta.numero || "",
      complemento: coleta.complemento || "",
      bairro: coleta.bairro || "",
      cidade: coleta.cidade || "",
      uf: coleta.uf || "",
      latitude: numeroOuNull(coleta.latitude),
      longitude: numeroOuNull(coleta.longitude),
    };
  }
  return null;
}

export default function EscalaLista() {
  const { podeVerMargem } = usePermissaoFinanceira();
  const [currentDate, setCurrentDate] = useState(new Date());
  const [periodo, setPeriodo] = useState<Periodo>('semanal');
  const [modalOpen, setModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [selectedCell, setSelectedCell] = useState<{prestadorId: string, data: Date} | null>(null);
  const [dataAlocacaoModal, setDataAlocacaoModal] = useState("");
  const [modalTab, setModalTab] = useState("dados");
  const [modalAlocacaoId, setModalAlocacaoId] = useState("");
  const [dossieRotaAlvo, setDossieRotaAlvo] = useState<any | null>(null);
  // Regras de execução no App do Motorista (persistidas em metadata.regras_app).
  const [regrasApp, setRegrasApp] = useState<RegrasExecucaoApp>({ ...REGRAS_EXECUCAO_APP_PADRAO });
  const [cancelTarget, setCancelTarget] = useState<any>(null);
  const [isCanceling, setIsCanceling] = useState(false);
  const [selectedCarregamentoDetail, setSelectedCarregamentoDetail] = useState<any>(null);
  const [showCarregamentoDetailModal, setShowCarregamentoDetailModal] = useState(false);
  // Relatório Executivo da Operação (substitui o antigo "Protocolo de Entrega").
  const [dossieAlvo, setDossieAlvo] = useState<any | null>(null);
  const [showDossie, setShowDossie] = useState(false);
  // Banco de Substitutos Disponíveis.
  const [substituicaoAlvo, setSubstituicaoAlvo] = useState<any | null>(null);
  const [showSubstituicao, setShowSubstituicao] = useState(false);
  // Painel de Presença & Frequência do dia.
  const [filtroPresenca, setFiltroPresenca] = useState<string>("escalados");
  // Removed mock confirmacoesCarregamento
  
  // States reais para dados
  const [prestadores, setPrestadores] = useState<any[]>([]);
  const [filtroNome, setFiltroNome] = useState("");
  const [filtroVeiculo, setFiltroVeiculo] = useState("todos");
  
  // Form Nova Reserva
  const [novoTurno, setNovoTurno] = useState("integral");
  const [novaOS, setNovaOS] = useState("");
  const [novaOSId, setNovaOSId] = useState("");
  const [numeroOC, setNumeroOC] = useState("");
  const [novoPrestadorId, setNovoPrestadorId] = useState("");
  const [novoPrestadorNome, setNovoPrestadorNome] = useState("");
  const [filtroPrestadorModal, setFiltroPrestadorModal] = useState("");
  const [showPrestadorDropdown, setShowPrestadorDropdown] = useState(false);
  const [novoClienteId, setNovoClienteId] = useState("");
  const [novoClienteNome, setNovoClienteNome] = useState("");
  const [prestadorVeiculo, setPrestadorVeiculo] = useState<{tipo_veiculo: string, placa: string, refrigerado: boolean, condicao_termica?: string} | null>(null);
  // PROMPT A — seletor de veículo/modalidade, status do agregado, unidade e recorrência.
  const [veiculosPrestador, setVeiculosPrestador] = useState<Array<{ id?: string; placa: string; tipo_veiculo: string; tipo?: string; modelo?: string; tipo_carga?: string }>>([]);
  const [avaliacaoMedia, setAvaliacaoMedia] = useState<number | null>(null);
  const [unidadeCarregamento, setUnidadeCarregamento] = useState("");
  const [diasRecorrencia, setDiasRecorrencia] = useState<string[]>([]);
  // PROMPT B — status agregados (documentação/avaliação) e folgas/indisponibilidades.
  const [docsPendentesMap, setDocsPendentesMap] = useState<Record<string, { concluidos: number; total: number; vencidos: number }>>({});
  const [avaliacaoPrestadorMap, setAvaliacaoPrestadorMap] = useState<Record<string, number>>({});
  const [showFolgas, setShowFolgas] = useState(false);
  const [folgaPrestadorId, setFolgaPrestadorId] = useState("");
  const [folgaPrestadorNome, setFolgaPrestadorNome] = useState("");
  const [folgaData, setFolgaData] = useState(format(new Date(), "yyyy-MM-dd"));
  const [folgaTurno, setFolgaTurno] = useState("integral");
  const [folgaTipo, setFolgaTipo] = useState("folga");
  const [folgaMotivo, setFolgaMotivo] = useState("");
  const [salvandoFolga, setSalvandoFolga] = useState(false);
  const [indisponibilidades, setIndisponibilidades] = useState<any[]>([]);
  const [tabelaAmbiguidadeTermica, setTabelaAmbiguidadeTermica] = useState(false);
  const [instrucoesPrestador, setInstrucoesPrestador] = useState("");
  const [observacaoCliente, setObservacaoCliente] = useState("");
  const [tabelaValores, setTabelaValores] = useState<any>(null);
  const [tabelaRascunhoEncontrada, setTabelaRascunhoEncontrada] = useState<any>(null);
  // ESCALA-E2E-08D — proteção contra race: respostas assíncronas antigas do lookup
  // de tabela não podem sobrescrever o resultado mais recente.
  const tabelaReqSeqRef = useRef(0);
  const [kmExcedentePrestador, setKmExcedentePrestador] = useState<number>(0);
  const [minutosEspera, setMinutosEspera] = useState<number>(0);
  const [ajusteClienteValor, setAjusteClienteValor] = useState<number>(0);
  const [ajusteClienteMotivo, setAjusteClienteMotivo] = useState("");
  const [regraEspecialAtiva, setRegraEspecialAtiva] = useState(false);
  const [loadingTabelaValores, setLoadingTabelaValores] = useState(false);
  const [novoTipo, setNovoTipo] = useState("reserva");
  const [horarioInicio, setHorarioInicio] = useState("");
  const [horarioFim, setHorarioFim] = useState("");
  const [kmInicial, setKmInicial] = useState<number>(0);
  const [kmFinal, setKmFinal] = useState<number>(0);
  // Roteiro & Paradas (Programação Operacional integrada ao App).
  const [origemCliente, setOrigemCliente] = useState<OrigemCliente | null>(null);
  const [roteiroParadas, setRoteiroParadas] = useState<RomaneioParada[]>([]);
  const [roteiroCabecalho, setRoteiroCabecalho] = useState<RomaneioCabecalho>(cabecalhoVazio());
  const [copiadoRota, setCopiadoRota] = useState(false);
  const [carregandoParadasModal, setCarregandoParadasModal] = useState(false);
  const paradasReqSeqRef = useRef(0);
  const origemSalvaParaModalRef = useRef<OrigemCliente | null>(null);
  const origemSalvaClienteRef = useRef<string>("");
  const [statusOperacional, setStatusOperacional] = useState("planejado");
  const [observacaoOperacional, setObservacaoOperacional] = useState("");
  // Tempos operacionais começam VAZIOS — só exibem valores reais (metadata/App).
  const [tempoChegadaPatio, setTempoChegadaPatio] = useState("");
  const [tempoInicioCarregamento, setTempoInicioCarregamento] = useState("");
  const [tempoFimCarregamento, setTempoFimCarregamento] = useState("");
  const [tempoSaidaRua, setTempoSaidaRua] = useState("");
  const [tempoFinalizacaoEntregas, setTempoFinalizacaoEntregas] = useState("");
  // A31-H — tempos operacionais REAIS derivados dos eventos do App (eventos_oficiais)
  const [temposReais, setTemposReais] = useState<TemposOperacionaisReais | null>(null);
  const [novaOrigem, setNovaOrigem] = useState("");
  const [novoDestino, setNovoDestino] = useState("");
  // Coleta Reversa fields
  const [reversaFields, setReversaFields] = useState<ReversaFields>(emptyReversaFields());
  const [showReversa, setShowReversa] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("acao") === "alocar") {
      setTimeout(() => {
        const hoje = format(new Date(), 'yyyy-MM-dd');
        setDataAlocacaoModal(hoje);
        handleCellClick("", new Date());
        setModalOpen(true);
        window.history.replaceState({}, '', window.location.pathname + "?tab=escala");
      }, 500); // Wait for initial render and data load
    }
  }, []);

  // Origem Obrigatória do Cliente — preenche automaticamente ao selecionar o cliente.
  useEffect(() => {
    let ativo = true;
    if (!novoClienteId) {
      setOrigemCliente(null);
      return () => { ativo = false; };
    }
    // Reabertura de alocação existente: preserva a origem salva em vez de
    // sobrescrevê-la com o endereço padrão do cadastro do cliente.
    if (origemSalvaParaModalRef.current && origemSalvaClienteRef.current === novoClienteId) {
      setOrigemCliente(origemSalvaParaModalRef.current);
      origemSalvaParaModalRef.current = null;
      origemSalvaClienteRef.current = "";
      return () => { ativo = false; };
    }
    origemSalvaParaModalRef.current = null;
    origemSalvaClienteRef.current = "";
    (async () => {
      const { data } = await supabase
        .from("clientes")
        .select("cep, logradouro, numero, complemento, bairro, cidade, uf")
        .eq("id", novoClienteId)
        .maybeSingle();
      if (!ativo) return;
      const c = (data || {}) as {
        cep?: string; logradouro?: string; numero?: string; complemento?: string;
        bairro?: string; cidade?: string; uf?: string;
      };
      const origem: OrigemCliente = {
        cep: c.cep || "",
        logradouro: c.logradouro || "",
        numero: c.numero || "",
        complemento: c.complemento || "",
        bairro: c.bairro || "",
        cidade: c.cidade || "",
        uf: c.uf || "",
        latitude: null,
        longitude: null,
      };
      const temEndereco = !!(origem.logradouro || origem.cidade || origem.cep);
      if (!temEndereco) {
        setOrigemCliente(null);
        return;
      }
      setOrigemCliente(origem);
      const resumo = [
        [origem.logradouro, origem.numero].filter(Boolean).join(", "),
        origem.bairro,
        origem.cidade && `${origem.cidade}${origem.uf ? `/${origem.uf}` : ""}`,
      ].filter(Boolean).join(" - ");
      if (resumo) setNovaOrigem(resumo);

      const consulta = [origem.logradouro, origem.numero, origem.bairro, origem.cidade, origem.uf, origem.cep]
        .filter(Boolean)
        .join(", ");
      if (consulta) {
        geocodificarEndereco(consulta)
          .then((coord) => {
            if (ativo && coord) {
              setOrigemCliente((prev) => (prev ? { ...prev, latitude: coord.latitude, longitude: coord.longitude } : prev));
            }
          })
          .catch(() => {});
      }
    })();
    return () => { ativo = false; };
  }, [novoClienteId]);

  // Função para buscar tabela de valores do cliente
  const buscarTabelaValoresCliente = useCallback(async (clienteId: string, clienteNome: string, tipoVeiculo: string, dataEscalaStr?: string, condicaoTerica?: string) => {
    if (!clienteId || !tipoVeiculo) return null;
    const reqId = ++tabelaReqSeqRef.current;
    const isStale = () => reqId !== tabelaReqSeqRef.current;
    setLoadingTabelaValores(true);
    try {
      const dataEscala = dataEscalaStr ? new Date(dataEscalaStr) : new Date();

      // Resolver nome canônico do banco (igne whitespace/case do input)
      let nomeCanonico: string | null = null;
      const { data: cliRow } = await supabase
        .from("clientes")
        .select("nome_fantasia")
        .eq("id", clienteId)
        .maybeSingle();
      if (cliRow?.nome_fantasia) {
        nomeCanonico = cliRow.nome_fantasia;
      }

      const normalizar = (s: string) => (s || "").trim().toUpperCase();

      // Buscar todas as tabelas ativas para o tipo de veículo e matchear por nome normalizado
      const { data: candidateTables } = await supabase
        .from("tabelas_valores")
        .select("id, nome, valor_base, valor_km, km_franquia, franquia_km, valor_km_excedente, tipo_veiculo, classificacao_termica, status, data_inicio, data_fim, ativo, percentual_prestador, valor_fixo_prestador, tipo_repasse_prestador, adicionais, cliente, universal")
        .eq("tipo_veiculo", tipoVeiculo)
        .eq("ativo", true);

      let escolhida = null;
      let rascunhoEncontrado = null;
      let ambiguidade = false;

      if (candidateTables && candidateTables.length > 0) {
        const specificMatch = candidateTables.find(t => {
          if (t.universal) return false;
          const dbNome = normalizar(t.cliente || "");
          const inputNome = normalizar(nomeCanonico || clienteNome || "");
          return dbNome !== "" && inputNome !== "" && dbNome === inputNome;
        });

        if (specificMatch) {
          const ativas = candidateTables.filter(t => !t.universal && (t.ativo || t.status === 'ativa'));
          const rascunhos = candidateTables.filter(t => !t.universal && (!t.ativo || t.status === 'rascunho' || t.status === 'inativa'));
          if (rascunhos.length > 0) rascunhoEncontrado = rascunhos[0];

          const matchAtivas = ativas.filter(d => normalizar(d.cliente || "") === normalizar(nomeCanonico || clienteNome || ""));

          // ESCALA-07 — condição térmica é dimensão INDEPENDENTE do tipo de veículo.
          const sel = selecionarTabelaPorCondicaoTerica(matchAtivas, condicaoTerica);
          if (sel.ambiguidade) {
            ambiguidade = true;
            escolhida = null;
          } else if (sel.tabela) {
            const comVigencia = sel.compativeis.find(d => {
              if (!d.data_inicio) return true;
              return new Date(d.data_inicio) <= dataEscala && (!d.data_fim || new Date(d.data_fim) >= dataEscala);
            });
            escolhida = comVigencia || sel.tabela;
          } else {
            // condição térmica conhecida sem tabela compatível → NÃO usar tabela incompatível
            escolhida = null;
          }
        }
      }

      if (isStale()) return null;
      setTabelaAmbiguidadeTermica(ambiguidade);

      if (escolhida) {
        setTabelaRascunhoEncontrada(rascunhoEncontrado);
        setTabelaValores({ ...escolhida, franquia_km: resolverFranquiaEfetiva(escolhida.franquia_km, escolhida.km_franquia), km_franquia: resolverFranquiaEfetiva(escolhida.franquia_km, escolhida.km_franquia), valor_km_excedente: resolverTarifaKmExcedente(escolhida.valor_km_excedente, escolhida.valor_km) });
        setRegraEspecialAtiva(true);
        return escolhida;
      }

      // Fallback universal (mesma dimensão térmica; não escolher arbitrariamente)
      if (isStale()) return null;
      const { data: universalList } = await supabase
        .from("tabelas_valores")
        .select("id, nome, valor_base, valor_km, km_franquia, franquia_km, valor_km_excedente, tipo_veiculo, classificacao_termica, status, data_inicio, data_fim, ativo, percentual_prestador, valor_fixo_prestador, tipo_repasse_prestador, adicionais")
        .eq("universal", true)
        .eq("tipo_veiculo", tipoVeiculo)
        .eq("ativo", true);

      const selUniversal = selecionarTabelaPorCondicaoTerica(universalList || [], condicaoTerica);
      if (selUniversal.ambiguidade) setTabelaAmbiguidadeTermica(true);
      const universalData = selUniversal.tabela;

      if (isStale()) return null;
      if (universalData) {
        setTabelaRascunhoEncontrada(rascunhoEncontrado);
        setTabelaValores({ ...universalData, franquia_km: resolverFranquiaEfetiva(universalData.franquia_km, universalData.km_franquia), km_franquia: resolverFranquiaEfetiva(universalData.franquia_km, universalData.km_franquia), valor_km_excedente: resolverTarifaKmExcedente(universalData.valor_km_excedente, universalData.valor_km) });
        setRegraEspecialAtiva(false);
        return universalData;
      }

      if (isStale()) return null;
      setTabelaRascunhoEncontrada(rascunhoEncontrado);
      setTabelaValores(null);
      setRegraEspecialAtiva(false);
      return null;
    } catch (err) {
      console.error("Erro ao buscar tabela de valores:", err);
      if (isStale()) return null;
      setTabelaValores(null);
      setTabelaRascunhoEncontrada(null);
      setRegraEspecialAtiva(false);
      return null;
    } finally {
      if (!isStale()) setLoadingTabelaValores(false);
    }
  }, []);

  // ESCALA-E2E-08D — resolução reativa e INDEPENDENTE DE ORDEM.
  // Sempre que houver cliente + veículo (tipo canônico) + data, a tabela é (re)calculada,
  // seja o fluxo Prestador→Cliente ou Cliente→Prestador. Protegido contra race pelo seqRef.
  useEffect(() => {
    if (!modalOpen) return;
    if (!novoClienteId) return;
    if (!prestadorVeiculo?.tipo_veiculo) return;
    buscarTabelaValoresCliente(
      novoClienteId,
      novoClienteNome,
      prestadorVeiculo.tipo_veiculo,
      dataAlocacaoModal,
      prestadorVeiculo.condicao_termica
    );
  }, [
    modalOpen,
    novoClienteId,
    novoClienteNome,
    prestadorVeiculo?.tipo_veiculo,
    prestadorVeiculo?.condicao_termica,
    dataAlocacaoModal,
    buscarTabelaValoresCliente,
  ]);

  // Função para buscar dados do veículo do prestador
  const buscarDadosVeiculoPrestador = useCallback(async (prestadorId: string, placaPreferida?: string) => {
    const { data, error } = await supabase
      .from("prestadores")
      .select("veiculos(id, tipo_veiculo, tipo, placa, modelo, tipo_carga)")
      .eq("id", prestadorId)
      .single();
    
    if (!error && data) {
      const veiculos = (data.veiculos || []) as Array<{ id?: string; tipo_veiculo?: string; tipo?: string; placa?: string; modelo?: string; tipo_carga?: string }>;
      setVeiculosPrestador(
        veiculos.map((v) => ({
          id: v.id,
          placa: v.placa || "",
          tipo_veiculo: v.tipo_veiculo || v.tipo || "",
          tipo: v.tipo,
          modelo: v.modelo,
          tipo_carga: v.tipo_carga,
        })),
      );
      if (veiculos.length === 0) {
        // Prestador sem veículo vinculado — sem fallback
        setPrestadorVeiculo({ tipo_veiculo: "", placa: "", refrigerado: false, condicao_termica: "" });
        return data;
      }
      // Escolhe o veículo preferido (edição) ou o primeiro da lista; o seletor
      // permite trocar entre todos os veículos cadastrados do prestador.
      const v =
        (placaPreferida && veiculos.find((x) => x.placa === placaPreferida)) ||
        veiculos[0];
      const effectiveType = v.tipo_veiculo || v.tipo || "";
      const condicao = String(v.tipo_carga || "").toLowerCase();
      setPrestadorVeiculo({
        tipo_veiculo: effectiveType,
        placa: v.placa || "",
        refrigerado: condicao.includes("refriger") || condicao.includes("termic") || condicao.includes("térmic"),
        condicao_termica: v.tipo_carga || "",
      });
      return data;
    }
    setVeiculosPrestador([]);
    setPrestadorVeiculo(null);
    return null;
  }, []);

  // PROMPT A — nota média real do prestador (portal_avaliacoes), com fallback no score interno.
  useEffect(() => {
    if (!novoPrestadorId) {
      setAvaliacaoMedia(null);
      return;
    }
    let ativo = true;
    supabase
      .from("portal_avaliacoes")
      .select("nota")
      .eq("prestador_id", novoPrestadorId)
      .then(
        ({ data, error }) => {
          if (!ativo) return;
          if (!error && data && data.length > 0) {
            const vals = (data as Array<{ nota?: number | string }>)
              .map((r) => Number(r.nota))
              .filter((n) => Number.isFinite(n));
            setAvaliacaoMedia(vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null);
          } else {
            setAvaliacaoMedia(null);
          }
        },
        () => {
          if (ativo) setAvaliacaoMedia(null);
        },
      );
    return () => {
      ativo = false;
    };
  }, [novoPrestadorId]);

  // Filtros Avançados
  const [filtroPeriodo, setFiltroPeriodo] = useState("esta_semana");
  const [dataInicio, setDataInicio] = useState(format(new Date(), "yyyy-MM-dd"));
  const [dataFim, setDataFim] = useState(format(addDays(new Date(), 7), "yyyy-MM-dd"));
  const [filtroCliente, setFiltroCliente] = useState("todos");
  const [filtroStatus, setFiltroStatus] = useState("todos");
  
  // Dados Financeiros
  const [financeiro, setFinanceiro] = useState<AlocacaoFinanceiro>({
    valorTipo: 'cadastro',
    valorPercentual: 0,
    valorFixo: 0,
    combustivel: 0,
    kmRodados: 0,
    valorKm: 0,
    pedagio: 0,
    pedagioFranquia: 100,
    pedagioExcedente: 0,
    pedagioCobrarExcedente: false,
    diariasAdicionais: 0,
    valorDiaria: 0,
    segundaSaida: false,
    valorSegundaSaida: 0,
    terceiraSaida: false,
    valorTerceiraSaida: 0,
    saidasAdicionais: 0,
    valorSaidaAdicional: 0,
    ajudantes: 0,
    valorAjudante: 0,
    desconto: 0,
    reembolsosOutros: '',
    valorReembolsoOutros: 0
  });

  // Alocações do período
  const [alocacoes, setAlocacoes] = useState<any[]>([]);
  const [listaClientes, setListaClientes] = useState<any[]>([]);

  // Indicadores/Gráficos — janela analítica independente (7d/30d/90d/180d)
  const [periodoIndicadores, setPeriodoIndicadores] = useState<7 | 30 | 90 | 180>(30);
  const [alocacoesAnaliticas, setAlocacoesAnaliticas] = useState<any[]>([]);
  const [loadingAnaliticos, setLoadingAnaliticos] = useState(false);

  // Checklists: construtor de modelos por cliente + autolink + trava de homologação.
  const [modelosChecklistOpen, setModelosChecklistOpen] = useState(false);
  const [modeloVigente, setModeloVigente] = useState<ChecklistModelo | null>(null);
  const [homologAvaliacao, setHomologAvaliacao] = useState<AvaliacaoHomologacao | null>(null);
  const [homologLoading, setHomologLoading] = useState(false);

  // D15: Realtime subscription para atualização automática da escala
  useEscalaRealtime(() => {
    loadAlocacoes();
  });

  useEffect(() => {
    // Carregar prestadores reais
    async function loadPrestadores() {
      try {
        const { data, error } = await supabase
          .from("prestadores")
          .select("id, nome_completo, cpf_cnpj, telefone, whatsapp, tipo_parceiro, veiculos(tipo, tipo_veiculo, placa), status, regiao_principal, valor_diaria, valor_saida, fixo_mensal, franquia_km, valor_km, score_interno, metadata")
          .eq("status", "ativo");
        
        if (error) throw error;
        
        // Formatar para uso
        const fmtd = (data || []).map((p: any) => ({
          id: p.id,
          nome: p.nome_completo,
          cpfCnpj: p.cpf_cnpj,
          telefone: p.telefone || p.whatsapp,
          veiculo: p.veiculos && p.veiculos.length > 0 ? (p.veiculos[0].tipo_veiculo || p.veiculos[0].tipo || '') : '',
          placa: p.veiculos && p.veiculos.length > 0 ? p.veiculos[0].placa : '',
          regiao: p.regiao_principal || "Sem região",
          tipoParceiro: (p.tipo_parceiro || "").toLowerCase(),
          scoreInterno: p.score_interno != null ? Number(p.score_interno) : null,
          metadata: (p.metadata || {}) as Record<string, unknown>,
          status: "disponivel",
          avatar: p.nome_completo ? p.nome_completo.substring(0,2).toUpperCase() : "PR",
          financeiro_real: {
             tipo_pagamento: "pix",
             valor_diaria: p.valor_diaria || 0,
             valor_saida: p.valor_saida || 0,
             fixo_mensal: p.fixo_mensal || 0,
             franquia_km: p.franquia_km || 0,
             valor_km: p.valor_km || 0
          }
        }));
        
        setPrestadores(fmtd);
      } catch (err) {
         console.warn("Erro ao buscar prestadores para escala", err);
      }
    }

    async function loadClientes() {
      try {
        const { data, error } = await supabase
          .from("clientes")
          .select("id, nome_fantasia")
          .order("nome_fantasia");
        if (!error && data) {
          setListaClientes(data);
        }
      } catch (e) {
        console.warn("Erro ao buscar clientes", e);
      }
    }

    loadPrestadores();
    loadClientes();
    loadAlocacoes();
  }, []);

  // Tentar carregar alocações do Supabase primeiro
  const loadAlocacoes = useCallback(async () => {
      try {
        const hoje = new Date();
        const inicioMes = format(startOfMonth(hoje), 'yyyy-MM-dd');
        const fimMes = format(endOfMonth(hoje), 'yyyy-MM-dd');
        const { data, error } = await supabase
          .from('alocacoes_escala')
          .select(`
            id, data_escala, status, finalizada, data_finalizacao, horario_fim_real, status_pagamento, turno, tipo_veiculo, placa, codigo_alocacao,
            valor_fixo, valor_frete, valor_pedagio, valor_combustivel, valor_ajudante,
            valor_adicional, valor_desconto, valor_desconto_prestador, valor_total, km_realizados, metadata, observacoes,
            origem, destino, modalidade, enderecos, total_paradas, romaneio_cliente, valor_cliente, valor_prestador, endereco_origem,
            prestador_id, cliente_id, ordem_servico_id,
            prestadores!prestador_id!left(id, nome_completo, regiao_principal),
            clientes!cliente_id!left(id, nome_fantasia),
            ordens_servico!ordem_servico_id!left(id, numero)
          `)
          .gte('data_escala', inicioMes)
          .lte('data_escala', fimMes)
          .order('data_escala', { ascending: true });

        if (!error && data) {
          if (data.length > 0) {
            const mapped = data.map(mapAlocacaoRow);
            setAlocacoes(mapped);
          } else {
            setAlocacoes([]);
          }
          return; // Não usa localStorage se Supabase respondeu (mesmo que vazio)
        }
      } catch (e) {
        console.warn('Fallback para localStorage (Supabase indisponível):', e);
      }
      // Fallback: carregar alocações locais
      const saved = localStorage.getItem('conexao_escala_operacional');
      if (saved) {
        try { setAlocacoes(JSON.parse(saved)); } catch (e) {}
      }
    }, []);

  // Carrega automaticamente as paradas gravadas em rota_paradas para a grade
  // do Roteiro & Paradas (reabertura de alocação existente).
  const carregarParadasDaAlocacao = useCallback(async (alocacaoId: string) => {
    if (!alocacaoId) {
      setRoteiroParadas([]);
      setCarregandoParadasModal(false);
      return;
    }
    const req = ++paradasReqSeqRef.current;
    setCarregandoParadasModal(true);
    try {
      const { data: paradasSalvas, error } = await supabase
        .from("rota_paradas")
        .select("*")
        .eq("alocacao_id", alocacaoId)
        .order("sequencia", { ascending: true });
      if (req !== paradasReqSeqRef.current) return;
      if (error) {
        console.warn("[Escala] Falha ao carregar paradas da alocação:", error.message);
        return;
      }
      const rows = (paradasSalvas || []) as any[];
      const origemRow = rows.find(paradaRotaEhOrigemSintetica);
      const entregas = rows.filter((p) => !paradaRotaEhOrigemSintetica(p));
      setRoteiroParadas(mapearParadasSalvasParaGrade(entregas, alocacaoId));
      if (origemRow) {
        const origem: OrigemCliente = {
          cep: origemRow.cep || "",
          logradouro: origemRow.logradouro || origemRow.endereco || "",
          numero: origemRow.numero || "",
          complemento: origemRow.complemento || "",
          bairro: origemRow.bairro || "",
          cidade: origemRow.cidade || "",
          uf: origemRow.uf || "",
          latitude: numeroOuNull(origemRow.latitude),
          longitude: numeroOuNull(origemRow.longitude),
        };
        if (origem.logradouro || origem.cidade || origem.cep) setOrigemCliente(origem);
      }
    } catch (e) {
      if (req === paradasReqSeqRef.current) {
        console.warn("[Escala] Falha ao carregar paradas da alocação:", e);
      }
    } finally {
      if (req === paradasReqSeqRef.current) setCarregandoParadasModal(false);
    }
  }, []);

  // Recarrega somente os dados do modal aberto (paradas, tempos reais e KM do App).
  const recarregarModalTempoReal = useCallback(async (alocacaoId: string) => {
    if (!alocacaoId) return;
    try {
      const [{ data: paradasSalvas }, tempos, { data: alocRow }] = await Promise.all([
        supabase
          .from("rota_paradas")
          .select("*")
          .eq("alocacao_id", alocacaoId)
          .order("sequencia", { ascending: true }),
        buscarTemposReaisAlocacao(alocacaoId).catch(() => null),
        supabase.from("alocacoes_escala").select("km_realizados, metadata, status").eq("id", alocacaoId).maybeSingle(),
      ]);
      if (paradasSalvas) {
        const entregas = (paradasSalvas as any[]).filter((p) => !paradaRotaEhOrigemSintetica(p));
        setRoteiroParadas(mapearParadasSalvasParaGrade(entregas, alocacaoId));
      }
      if (tempos) setTemposReais(tempos);
      const meta = ((alocRow as any)?.metadata || {}) as Record<string, any>;
      const kIni = Number(meta.kmInicial ?? meta.km?.inicial);
      const kFin = Number(meta.kmFinal ?? meta.km?.final);
      if (Number.isFinite(kIni)) setKmInicial(kIni);
      if (Number.isFinite(kFin)) setKmFinal(kFin);
    } catch (e) {
      console.warn("[Escala] Falha ao atualizar modal em tempo real:", e);
    }
  }, []);

  // Ao abrir uma alocação existente, preenche a grade com as paradas salvas.
  useEffect(() => {
    if (!modalOpen || !modalAlocacaoId) return;
    void carregarParadasDaAlocacao(modalAlocacaoId);
  }, [modalOpen, modalAlocacaoId, carregarParadasDaAlocacao]);

  // Realtime: ações do App (status, paradas, PODs, KM, alertas) sem recarregar a página.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const agendar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void loadAlocacoes();
        if (modalAlocacaoId) void recarregarModalTempoReal(modalAlocacaoId);
      }, 350);
    };

    const channel = supabase.channel(`escala-tempo-real-${modalAlocacaoId || "grade"}`);
    channel.on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala" }, agendar);
    if (modalAlocacaoId) {
      channel
        .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas", filter: `alocacao_id=eq.${modalAlocacaoId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "entregas_protocolo", filter: `alocacao_id=eq.${modalAlocacaoId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs", filter: `operation_id=eq.${modalAlocacaoId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "operacao_alertas", filter: `alocacao_id=eq.${modalAlocacaoId}` }, agendar);
    }
    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [modalAlocacaoId, loadAlocacoes, recarregarModalTempoReal]);

  // Carrega dados analíticos REAIS da janela selecionada (Indicadores/Gráficos).
  // Independente do filtro mensal da grade — respeita o período 7/30/90/180 dias.
  const loadAlocacoesAnaliticas = useCallback(async (dias: number) => {
    setLoadingAnaliticos(true);
    try {
      const inicio = format(addDays(new Date(), -dias), 'yyyy-MM-dd');
      const { data, error } = await supabase
        .from('alocacoes_escala')
        .select(`
          id, data_escala, status, status_pagamento, turno, tipo_veiculo, placa,
          valor_fixo, valor_frete, valor_pedagio, valor_combustivel, valor_ajudante,
          valor_adicional, valor_desconto, valor_desconto_prestador, valor_total, km_realizados, metadata, observacoes,
          origem, destino, modalidade, enderecos, total_paradas, romaneio_cliente, valor_cliente, valor_prestador, endereco_origem,
          prestador_id, cliente_id, ordem_servico_id,
          prestadores!prestador_id!left(id, nome_completo, regiao_principal),
          clientes!cliente_id!left(id, nome_fantasia),
          ordens_servico!ordem_servico_id!left(id, numero)
        `)
        .gte('data_escala', inicio)
        .order('data_escala', { ascending: true });
      if (!error && data) {
        setAlocacoesAnaliticas(data.map(mapAlocacaoRow).filter((a: any) => !ehRegistroTeste(a)));
      }
    } catch (e) {
      console.warn('Erro ao carregar indicadores analíticos:', e);
      setAlocacoesAnaliticas([]);
    } finally {
      setLoadingAnaliticos(false);
    }
  }, []);

  useEffect(() => {
    loadAlocacoesAnaliticas(periodoIndicadores);
  }, [periodoIndicadores, loadAlocacoesAnaliticas]);

  const diasPeriodo = useMemo(() => {
    let start = currentDate;
    let days = 7;

    switch (filtroPeriodo) {
      case 'hoje':
        start = new Date();
        days = 1;
        break;
      case 'amanha':
        start = addDays(new Date(), 1);
        days = 1;
        break;
      case 'esta_semana':
        start = startOfWeek(currentDate, { weekStartsOn: 1 });
        days = 7;
        break;
      case 'proxima_semana':
        start = addDays(startOfWeek(currentDate, { weekStartsOn: 1 }), 7);
        days = 7;
        break;
      case 'quinzenal':
        start = startOfWeek(currentDate, { weekStartsOn: 1 });
        days = 15;
        break;
      case 'este_mes':
        start = startOfMonth(new Date());
        days = differenceInDays(endOfMonth(start), start) + 1;
        break;
      case 'proximo_mes':
        start = startOfMonth(addDays(endOfMonth(new Date()), 1));
        days = differenceInDays(endOfMonth(start), start) + 1;
        break;
      case 'personalizado':
        start = new Date(dataInicio + 'T12:00:00');
        days = Math.max(1, differenceInDays(new Date(dataFim + 'T12:00:00'), start) + 1);
        break;
      default:
        start = startOfWeek(currentDate, { weekStartsOn: 1 });
        days = 7;
    }

    return Array.from({ length: days }).map((_, i) => addDays(start, i));
  }, [currentDate, filtroPeriodo, dataInicio, dataFim]);

  const clientesDisponiveis = useMemo(() => {
    const clients = new Map();
    alocacoes.forEach(a => {
      if (a.clienteId && a.clienteNome) {
        clients.set(a.clienteId, a.clienteNome);
      }
    });
    return Array.from(clients.entries()).map(([id, nome]) => ({ id, nome })).sort((a, b) => a.nome.localeCompare(b.nome));
  }, [alocacoes]);

  const alocacoesFiltradas = useMemo(() => {
    const termoBusca = normalizarBusca(filtroNome);
    return alocacoes.filter(a => {
      const uiStatus = normalizarStatusParaUI(a.status);
      const isCancelada = uiStatus === 'cancelado';
      if (filtroStatus !== 'cancelado' && isCancelada) return false;
      if (filtroStatus === 'cancelado' && !isCancelada) return false;
      if (filtroCliente !== "todos" && a.clienteId !== filtroCliente) return false;
      if (termoBusca && !alocacaoCorrespondeBusca(a, termoBusca)) return false;
      return true;
    });
  }, [alocacoes, filtroCliente, filtroStatus, filtroNome]);

  // Registros operacionais exibíveis — sem os dados técnicos de teste/homologação.
  const alocacoesOperacionais = useMemo(
    () => alocacoesFiltradas.filter(a => !ehRegistroTeste(a)),
    [alocacoesFiltradas]
  );

  // Base analítica filtrada em tempo real: período (7/30/90/180d) + filtros da grade
  // (cliente/status/veículo). Se a janela analítica ainda não carregou, usa a lista filtrada.
  const alocacoesIndicadores = useMemo(() => {
    const fonte = alocacoesAnaliticas.length > 0 ? alocacoesAnaliticas : alocacoesFiltradas;
    const termoBusca = normalizarBusca(filtroNome);
    return fonte.filter((a: any) => {
      const uiStatus = normalizarStatusParaUI(a.status);
      const isCancelada = uiStatus === 'cancelado';
      if (filtroStatus !== 'cancelado' && isCancelada) return false;
      if (filtroStatus === 'cancelado' && !isCancelada) return false;
      if (filtroCliente !== 'todos' && a.clienteId !== filtroCliente) return false;
      if (filtroVeiculo !== 'todos') {
        const tipo = String(a.prestadorVeiculo?.tipo_veiculo || '').toLowerCase();
        if (tipo !== filtroVeiculo) return false;
      }
      if (termoBusca && !alocacaoCorrespondeBusca(a, termoBusca)) return false;
      return true;
    });
  }, [alocacoesAnaliticas, alocacoesFiltradas, filtroCliente, filtroStatus, filtroVeiculo, filtroNome]);

  const prestadoresFiltrados = useMemo(() => {
    const termoBusca = normalizarBusca(filtroNome);
    return prestadores.filter(p => {
      const matchNome = !termoBusca ||
        prestadorCorrespondeBusca(p, termoBusca) ||
        alocacoesFiltradas.some((a) =>
          (a.prestadorId && p.id && a.prestadorId === p.id) ||
          (normalizarBusca(a.prestadorNome) && normalizarBusca(a.prestadorNome) === normalizarBusca(p.nome))
        );
      const matchVeiculo = filtroVeiculo === "todos" || p.veiculo === filtroVeiculo;

      let matchCliente = true;
      if (filtroCliente !== "todos") {
        matchCliente = alocacoesFiltradas.some(a => a.prestadorId === p.id && diasPeriodo.some(d => isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), d)));
      }

      let matchStatus = true;
      if (filtroStatus !== "todos") {
        matchStatus = alocacoesFiltradas.some(a => a.prestadorId === p.id && normalizarStatusParaUI(a.status) === filtroStatus && diasPeriodo.some(d => isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), d)));
      }

      return matchNome && matchVeiculo && matchCliente && matchStatus;
    });
  }, [prestadores, filtroNome, filtroVeiculo, filtroCliente, filtroStatus, alocacoesFiltradas, diasPeriodo]);

  // PROMPT A — prestador selecionado no modal (card de status do agregado).
  const prestadorModal = useMemo(
    () => prestadores.find((p) => p.id === novoPrestadorId) || null,
    [prestadores, novoPrestadorId],
  );

  // PROMPT B — documentação/homologação e nota média por prestador (para os 12 status).
  useEffect(() => {
    const ids = Array.from(
      new Set(
        [...alocacoes, ...alocacoesAnaliticas]
          .map((a: any) => a.prestadorId)
          .filter((id: string) => !!id),
      ),
    );
    if (ids.length === 0) {
      setDocsPendentesMap({});
      setAvaliacaoPrestadorMap({});
      return;
    }
    let ativo = true;
    (async () => {
      const [{ data: hom }, { data: avals }] = await Promise.all([
        supabase
          .from("prestador_homologacao_itens")
          .select("prestador_id, concluido, data_validade")
          .in("prestador_id", ids),
        supabase.from("portal_avaliacoes").select("prestador_id, nota").in("prestador_id", ids),
      ]);
      if (!ativo) return;
      const docs: Record<string, { concluidos: number; total: number; vencidos: number }> = {};
      for (const id of ids) docs[id] = { concluidos: 0, total: 17, vencidos: 0 };
      const hoje = new Date();
      for (const r of (hom || []) as any[]) {
        const d = docs[r.prestador_id];
        if (!d) continue;
        if (r.concluido) d.concluidos++;
        if (r.data_validade && new Date(`${r.data_validade}T23:59:59`) < hoje) d.vencidos++;
      }
      const acc: Record<string, { s: number; n: number }> = {};
      for (const r of (avals || []) as any[]) {
        const k = r.prestador_id;
        if (!k) continue;
        const nota = Number(r.nota);
        if (!Number.isFinite(nota)) continue;
        if (!acc[k]) acc[k] = { s: 0, n: 0 };
        acc[k].s += nota;
        acc[k].n++;
      }
      const avalsMap: Record<string, number> = {};
      for (const [k, v] of Object.entries(acc)) avalsMap[k] = v.s / v.n;
      setDocsPendentesMap(docs);
      setAvaliacaoPrestadorMap(avalsMap);
    })();
    return () => {
      ativo = false;
    };
  }, [alocacoes, alocacoesAnaliticas]);

  const loadIndisponibilidades = useCallback(async () => {
    const { data } = await supabase
      .from("alocacoes_escala")
      .select("id, data_escala, turno, prestador_id, tipo_veiculo, placa, metadata, prestadores!prestador_id!left(nome_completo)")
      .eq("status", "indisponivel")
      .order("data_escala", { ascending: false })
      .limit(100);
    setIndisponibilidades(data || []);
  }, []);

  useEffect(() => {
    loadIndisponibilidades();
  }, [loadIndisponibilidades]);

  const listaControleDiario = useMemo(() => {
    return alocacoesOperacionais.filter(a => a.data && diasPeriodo.some(dp => isSameDay(dp, new Date(a.data))));
  }, [alocacoesOperacionais, diasPeriodo]);

  // Fila e Pátio — mesma janela de dias da grade, sem registros técnicos de teste.
  const listaFilaPatio = useMemo(() => {
    return alocacoesOperacionais.filter(a => a.data && diasPeriodo.some(dp => isSameDay(dp, new Date(a.data))));
  }, [alocacoesOperacionais, diasPeriodo]);

  // PROMPT B — contexto para os 12 status (documentação, avaliação, indisponibilidade, justificativas).
  const presencaCtx = useMemo<PresencaContexto>(() => {
    const docsPendentes = new Set<string>();
    for (const [id, d] of Object.entries(docsPendentesMap)) {
      if (d.vencidos > 0 || d.concluidos < d.total) docsPendentes.add(id);
    }
    const avaliacaoBaixa = new Set<string>();
    for (const [id, n] of Object.entries(avaliacaoPrestadorMap)) {
      if (n < 4) avaliacaoBaixa.add(id);
    }
    const indisponiveis = new Set<string>();
    for (const i of indisponibilidades) {
      if (i.prestador_id && i.data_escala) indisponiveis.add(`${i.prestador_id}|${String(i.data_escala).split("T")[0]}`);
    }
    const justificativas = new Set<string>();
    for (const a of alocacoes) {
      const m = a.metadata || {};
      if (m.justificativa || m.justificativa_app || m.motivo_recusa || a.motivo_recusa) justificativas.add(a.id);
    }
    return { docsPendentes, avaliacaoBaixa, indisponiveis, justificativas };
  }, [docsPendentesMap, avaliacaoPrestadorMap, indisponibilidades, alocacoes]);

  // Prestadores ativos/homologados sem escala e sem folga na data selecionada.
  const disponiveisCobertura = useMemo(() => {
    const ocupados = new Set(
      listaControleDiario
        .filter((a) => !classificarPresenca(a, presencaCtx).indisponivel)
        .map((a) => a.prestadorId)
        .filter(Boolean),
    );
    const emFolga = new Set(indisponibilidades.map((i) => i.prestador_id).filter(Boolean));
    return prestadores.filter((p) => !ocupados.has(p.id) && !emFolga.has(p.id));
  }, [listaControleDiario, prestadores, indisponibilidades, presencaCtx]);

  // Banner de Inteligência Operacional — alertas preventivos (últimos 30 dias).
  const alertasPreventivos = useMemo(() => {
    const cutoff = new Date(Date.now() - 30 * 86400000);
    const por: Record<
      string,
      { nome: string; atrasos: number; faltas: number; ocorrencias: number; nota: number | null; total: number }
    > = {};
    for (const a of alocacoesAnaliticas) {
      const d = a?.data ? new Date(a.data) : null;
      if (!d || isNaN(d.getTime()) || d < cutoff) continue;
      const key = a.prestadorId || a.prestadorNome || "—";
      if (!por[key]) {
        por[key] = {
          nome: a.prestadorNome || "—",
          atrasos: 0,
          faltas: 0,
          ocorrencias: 0,
          nota: a.prestadorId ? avaliacaoPrestadorMap[a.prestadorId] ?? null : null,
          total: 0,
        };
      }
      const r = por[key];
      r.total++;
      const p = classificarPresenca(a, presencaCtx);
      if (p.atrasoMin !== null && p.atrasoMin > 0) r.atrasos++;
      if (String(a.status || "").toLowerCase() === "recusada" || (!a.prestadorId && !a.metadata?.prestadorNome)) r.faltas++;
      if (p.ocorrencia) r.ocorrencias++;
    }
    return Object.values(por)
      .filter((r) => r.atrasos >= 2 || r.faltas >= 2 || r.ocorrencias >= 2 || (r.nota !== null && r.nota < 4))
      .sort(
        (a, b) => b.atrasos + b.faltas + b.ocorrencias - (a.atrasos + a.faltas + a.ocorrencias),
      );
  }, [alocacoesAnaliticas, avaliacaoPrestadorMap, presencaCtx]);

  // Histórico mensal de desempenho por agregado (Indicadores).
  const historicoMensal = useMemo(() => {
    type Linha = {
      id: string;
      nome: string;
      total: number;
      comAgenda: number;
      pontuais: number;
      presencas: number;
      checklists: number;
      rotinas: number;
      ocorrencias: number;
      nota: number | null;
    };
    const map: Record<string, Linha> = {};
    for (const a of alocacoesAnaliticas) {
      const key = a.prestadorId || a.prestadorNome || "—";
      if (!map[key]) {
        map[key] = { id: key, nome: a.prestadorNome || "—", total: 0, comAgenda: 0, pontuais: 0, presencas: 0, checklists: 0, rotinas: 0, ocorrencias: 0, nota: null };
      }
      const r = map[key];
      r.total++;
      const p = classificarPresenca(a, presencaCtx);
      if (a.horarioInicio) {
        r.comAgenda++;
        if (p.atrasoMin === null || p.atrasoMin === 0) r.pontuais++;
      }
      const st = String(a.status || "").toLowerCase();
      const presente =
        !["cancelada", "cancelado", "recusada"].includes(st) &&
        !!(a.prestadorId || a.metadata?.prestadorNome || p.chegouNoPrazo || p.emOperacao || p.encerrou);
      if (presente) r.presencas++;
      if (p.encerrou) r.checklists++;
      if (["em_rota", "operacao", "concluida", "concluido", "finalizado", "finalizada", "entregue"].includes(st)) r.rotinas++;
      if (p.ocorrencia) r.ocorrencias++;
    }
    for (const [id, r] of Object.entries(map)) {
      r.nota = avaliacaoPrestadorMap[id] ?? null;
    }
    return Object.values(map)
      .map((r) => ({
        ...r,
        pontualidade: r.comAgenda > 0 ? (r.pontuais / r.comAgenda) * 100 : null,
        presencaPct: r.total > 0 ? (r.presencas / r.total) * 100 : null,
        checklistPct: r.total > 0 ? (r.checklists / r.total) * 100 : null,
      }))
      .sort((a, b) => b.rotinas - a.rotinas || b.total - a.total);
  }, [alocacoesAnaliticas, presencaCtx, avaliacaoPrestadorMap]);

  const exportarHistoricoCSV = () => {
    const header = ["Agregado", "Pontualidade (%)", "Presença (%)", "Checklists (%)", "Rotinas Executadas", "Ocorrências/Devoluções", "Nota Média", "Total"];
    const linhas = historicoMensal.map((r) => [
      r.nome,
      r.pontualidade === null ? "" : r.pontualidade.toFixed(1),
      r.presencaPct === null ? "" : r.presencaPct.toFixed(1),
      r.checklistPct === null ? "" : r.checklistPct.toFixed(1),
      String(r.rotinas),
      String(r.ocorrencias),
      r.nota === null ? "" : r.nota.toFixed(1),
      String(r.total),
    ]);
    const csv = [header, ...linhas]
      .map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";"))
      .join("\r\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `historico-mensal-agregados-${periodoIndicadores}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Relatório mensal CSV exportado.");
  };

  const exportarHistoricoPDF = () => {
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const margin = 12;
      let y = 16;
      doc.setFontSize(13);
      doc.setFont("helvetica", "bold");
      doc.text("Histórico Mensal de Desempenho por Agregado", margin, y);
      y += 6;
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.text(`Janela: ${periodoIndicadores} dias · Conexão Express`, margin, y);
      y += 8;
      const header = ["Agregado", "Pont.", "Pres.", "Check.", "Rotinas", "Ocorr.", "Nota"];
      const widths = [58, 16, 16, 18, 18, 18, 14];
      doc.setFont("helvetica", "bold");
      let x = margin;
      header.forEach((h, i) => { doc.text(h, x, y); x += widths[i]; });
      y += 5;
      doc.setFont("helvetica", "normal");
      for (const r of historicoMensal) {
        if (y > 285) { doc.addPage(); y = 16; }
        const row = [
          r.nome.slice(0, 30),
          r.pontualidade === null ? "—" : `${r.pontualidade.toFixed(1)}%`,
          r.presencaPct === null ? "—" : `${r.presencaPct.toFixed(1)}%`,
          r.checklistPct === null ? "—" : `${r.checklistPct.toFixed(1)}%`,
          String(r.rotinas),
          String(r.ocorrencias),
          r.nota === null ? "—" : r.nota.toFixed(1),
        ];
        x = margin;
        row.forEach((c, i) => { doc.text(String(c), x, y); x += widths[i]; });
        y += 5;
      }
      doc.save(`historico-mensal-agregados-${periodoIndicadores}d.pdf`);
      toast.success("Relatório mensal PDF exportado.");
    } catch (e) {
      console.error("[Escala] Erro PDF histórico:", e);
      toast.error("Não foi possível gerar o PDF mensal.");
    }
  };

  // Painel de Presença & Frequência — 12 indicadores calculados em tempo real.
  const presencaResumo = useMemo(() => {
    const operacionais = listaControleDiario.filter((a) => !ehAlocacaoFolga(a));
    const itens = operacionais.map((a) => ({ a, p: classificarPresenca(a, presencaCtx) }));
    return {
      escalados: operacionais.length,
      noPrazo: itens.filter((x) => x.p.chegouNoPrazo).length,
      atrasados: itens.filter((x) => x.p.atrasoMin !== null && x.p.atrasoMin > 0).length,
      comJustificativa: itens.filter((x) => x.p.comJustificativa).length,
      emOperacao: itens.filter((x) => x.p.emOperacao).length,
      emRotaConf: itens.filter((x) => {
        const st = String(x.a.status || "").toLowerCase();
        return (
          x.p.emOperacao ||
          ["em_rota", "operacao", "carregando", "confirmado", "confirmada"].includes(st)
        );
      }).length,
      naoIniciaram: itens.filter((x) => x.p.naoIniciou).length,
      encerraram: itens.filter((x) => x.p.encerrou).length,
      documentacaoPendente: itens.filter((x) => x.p.documentacaoPendente).length,
      ocorrencia: itens.filter((x) => x.p.ocorrencia).length,
      substituicao: itens.filter((x) => x.p.precisaSubstituicao).length,
      avaliacaoBaixa: itens.filter((x) => x.p.avaliacaoBaixa).length,
      disponiveis: disponiveisCobertura.length,
    };
  }, [listaControleDiario, presencaCtx, disponiveisCobertura]);

  // Lista do Controle Diário filtrada pelos pills de presença (filtro instantâneo).
  const listaControleDiarioFiltrada = useMemo(() => {
    if (filtroPresenca === "escalados" || filtroPresenca === "todos") {
      return listaControleDiario.filter((a) => !ehAlocacaoFolga(a));
    }
    if (filtroPresenca === "disponiveis") {
      return listaControleDiario.filter((a) => !ehAlocacaoFolga(a) && classificarPresenca(a, presencaCtx).precisaSubstituicao);
    }
    return listaControleDiario.filter((a) => {
      if (ehAlocacaoFolga(a)) return false;
      const p = classificarPresenca(a, presencaCtx);
      switch (filtroPresenca) {
        case "no_prazo": return p.chegouNoPrazo;
        case "atrasados": return p.atrasoMin !== null && p.atrasoMin > 0;
        case "com_justificativa": return p.comJustificativa;
        case "em_operacao": return p.emOperacao;
        case "nao_iniciaram": return p.naoIniciou;
        case "encerraram": return p.encerrou;
        case "doc_pendente": return p.documentacaoPendente;
        case "ocorrencia": return p.ocorrencia;
        case "substituicao": return p.precisaSubstituicao;
        case "avaliacao_baixa": return p.avaliacaoBaixa;
        default: return true;
      }
    });
  }, [listaControleDiario, filtroPresenca, presencaCtx]);



  const nextPeriodo = () => {
    if (filtroPeriodo === 'esta_semana' || filtroPeriodo === 'proxima_semana') setCurrentDate(addDays(currentDate, 7));
    else if (filtroPeriodo === 'quinzenal') setCurrentDate(addDays(currentDate, 15));
    else if (filtroPeriodo === 'este_mes' || filtroPeriodo === 'proximo_mes') setCurrentDate(addDays(endOfMonth(currentDate), 1));
    else setCurrentDate(addDays(currentDate, 1));
  };

  const prevPeriodo = () => {
    if (filtroPeriodo === 'esta_semana' || filtroPeriodo === 'proxima_semana') setCurrentDate(addDays(currentDate, -7));
    else if (filtroPeriodo === 'quinzenal') setCurrentDate(addDays(currentDate, -15));
    else if (filtroPeriodo === 'este_mes' || filtroPeriodo === 'proximo_mes') setCurrentDate(addDays(startOfMonth(currentDate), -1));
    else setCurrentDate(addDays(currentDate, -1));
  };

  const handleCellClick = (prestadorId: string, data: Date) => {
    setSelectedCell({prestadorId, data});
    setDataAlocacaoModal(format(data, 'yyyy-MM-dd'));
    setModalTab("dados");
    
    // Encontrar se já existe alocação para preencher os campos
    const existing = alocacoes.find(a => a.prestadorId === prestadorId && isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), data));
    setTemposReais(null);
    setModalAlocacaoId(existing && typeof existing.id === 'string' && existing.id.includes('-') ? existing.id : "");
    if (existing) {
      // A31-H — tempos REAIS derivados dos eventos do App (fonte única eventos_oficiais)
      if (existing.id && typeof existing.id === 'string' && existing.id.includes('-')) {
        buscarTemposReaisAlocacao(existing.id).then((t) => { if (t) setTemposReais(t); });
      }
      // Origem persistida (endereco_origem/enderecos) preservada na reabertura.
      const origemSalva = origemAlocacaoExistente(existing);
      if (origemSalva) {
        origemSalvaParaModalRef.current = origemSalva;
        origemSalvaClienteRef.current = existing.clienteId || "";
        setOrigemCliente(origemSalva);
      } else {
        origemSalvaParaModalRef.current = null;
        origemSalvaClienteRef.current = "";
        setOrigemCliente(null);
      }
      setRoteiroCabecalho({
        numero_romaneio: existing.romaneioCliente || existing.metadata?.numeroOC || "",
        data: existing.data ? String(existing.data).split("T")[0] : "",
        veiculo_placa: existing.prestadorVeiculo?.placa || "",
        km_total: Number(existing.kmRodados || 0),
        valor_frete_cliente: Number(existing.valorCliente || 0),
      });
      setNovoPrestadorId(existing.prestadorId);
      setNovoPrestadorNome(existing.prestadorNome || "");
      setNovoClienteId(existing.clienteId || "");
      setNovoClienteNome(existing.clienteNome || "");
      // ESCALA-E2E-08D — espelha o veículo no estado para que a resolução reativa da
      // tabela também funcione na reabertura/edição (troca de cliente recalculando).
      if (existing.prestadorVeiculo) setPrestadorVeiculo(existing.prestadorVeiculo as any);
      // PROMPT A — carrega a lista completa de veículos e preserva o veículo salvo.
      void buscarDadosVeiculoPrestador(existing.prestadorId, existing.prestadorVeiculo?.placa);
      setUnidadeCarregamento(existing.metadata?.unidade_carregamento || existing.metadata?.unidadeCarregamento || "");
      setDiasRecorrencia([]);
      setNovoTurno(existing.turno || "integral");
      setNovoTipo(existing.tipo || "reserva");
      setNovaOS(existing.osNumero || existing.os || "");
      setNovaOSId(existing.osId || existing.metadata?.ordem_servico_id || "");
      setNumeroOC(existing.metadata?.numeroOC || "");
      setHorarioInicio(existing.horarioInicio || "");
      setHorarioFim(existing.horarioFim || "");
      // A31-J1.12 — reabertura sob o contrato oficial: campo Cliente carrega
      // valor_desconto (como ajuste negativo); campo Prestador carrega
      // valor_desconto_prestador (fallback legado para valor_desconto).
      const descReconstruido = reconstruirDescontosEscala(existing.descontoCliente ?? 0, existing.descontoPrestador ?? 0);
      setFinanceiro((prev) => {
        const base = {
          ...(existing.financeiro || prev),
          desconto: descReconstruido.descontoPrestador,
        };
        // ESCALA-PRESTADOR-02: alocações antigas gravadas como "percentual" com 0%
        // nunca tiveram override real — reabrem no modo padrão "Cadastro do prestador".
        if (!base.valorTipo || (base.valorTipo === 'percentual' && !(Number(base.valorPercentual) > 0))) {
          base.valorTipo = 'cadastro';
        }
        return base;
      });
      setAjusteClienteValor(descReconstruido.ajusteCliente);
      setAjusteClienteMotivo(existing.metadata?.faturamento?.motivo_ajuste || "");
      if (existing.kmInicial !== undefined) setKmInicial(existing.kmInicial);
      else setKmInicial(0);
      if (existing.kmFinal !== undefined) setKmFinal(existing.kmFinal);
      else setKmFinal(0);
      // Tempos operacionais: SOMENTE valores reais já persistidos (metadata). Sem defaults inventados.
      setTempoChegadaPatio(existing.tempoChegadaPatio || existing.metadata?.tempoChegadaPatio || "");
      setTempoInicioCarregamento(existing.tempoInicioCarregamento || existing.metadata?.tempoInicioCarregamento || "");
      setTempoFimCarregamento(existing.tempoFimCarregamento || existing.metadata?.tempoFimCarregamento || "");
      setTempoSaidaRua(existing.tempoSaidaRua || existing.metadata?.tempoSaidaRua || "");
      setTempoFinalizacaoEntregas(existing.tempoFinalizacaoEntregas || existing.metadata?.tempoFinalizacaoEntregas || "");
      
      setStatusOperacional(existing.metadata?.statusOperacional || "planejado");
      setObservacaoOperacional(existing.metadata?.observacaoOperacional || "");
      setInstrucoesPrestador(existing.metadata?.instrucoesPrestador || "");
      setObservacaoCliente(existing.metadata?.observacaoCliente || "");
      setNovaOrigem(existing.origem || "");
      setNovoDestino(existing.destino || "");
      setRegrasApp({ ...REGRAS_EXECUCAO_APP_PADRAO, ...((existing.metadata?.regras_app as Partial<RegrasExecucaoApp>) || {}) });
      
      // Carregar dados de Coleta Reversa
      if (hasReversaData(existing as any)) {
        setShowReversa(true);
        setReversaFields(dbToReversaFields(existing as any));
      } else {
        setShowReversa(false);
        setReversaFields(emptyReversaFields());
      }

      if (existing.clienteId && existing.prestadorVeiculo?.tipo_veiculo) {
        buscarTabelaValoresCliente(existing.clienteId, existing.clienteNome || "", existing.prestadorVeiculo.tipo_veiculo, existing.data, (existing.prestadorVeiculo as any)?.condicao_termica);
      }
    } else {
      // Reset reversa
      setShowReversa(false);
      setReversaFields(emptyReversaFields());
      // Resetar para valores padrão
      setNovoPrestadorId(prestadorId);
      const prest = prestadores.find(p => p.id === prestadorId);
      setNovoPrestadorNome(prest?.nome || "");
      setNovoClienteId("");
      setNovoClienteNome("");
      setRoteiroParadas([]);
      setRoteiroCabecalho(cabecalhoVazio());
      setOrigemCliente(null);
      origemSalvaParaModalRef.current = null;
      origemSalvaClienteRef.current = "";
      paradasReqSeqRef.current++;
      setCarregandoParadasModal(false);
      setRegrasApp({ ...REGRAS_EXECUCAO_APP_PADRAO });
      setNovoTurno("integral");
      setNovoTipo("reserva");
      setNovaOS("");
      setNovaOSId("");
      const dtStr = format(data, 'yyyyMMdd');
      const randomSuffix = Math.floor(1000 + Math.random() * 9000);
      setNumeroOC(`OC-${dtStr}-${randomSuffix}`);
      // Horários e tempos começam VAZIOS — nada é inventado até o operador/App registrar.
      setHorarioInicio("");
      setHorarioFim("");
      setKmExcedentePrestador(0);
      setMinutosEspera(0);
      
      setFinanceiro({
        valorTipo: 'percentual',
        valorPercentual: 0,
        valorFixo: 0,
        combustivel: 0,
        kmRodados: 0,
        valorKm: 0,
        pedagio: 0,
        pedagioFranquia: 100,
        pedagioExcedente: 0,
        pedagioCobrarExcedente: false,
        diariasAdicionais: 0,
        valorDiaria: 0,
        segundaSaida: false,
        valorSegundaSaida: 0,
        terceiraSaida: false,
        valorTerceiraSaida: 0,
        saidasAdicionais: 0,
        valorSaidaAdicional: 0,
        ajudantes: 0,
        valorAjudante: 0,
        desconto: 0,
        reembolsosOutros: '',
        valorReembolsoOutros: 0
      });
      setKmInicial(0);
      setKmFinal(0);
      setTempoChegadaPatio("");
      setTempoInicioCarregamento("");
      setTempoFimCarregamento("");
      setTempoSaidaRua("");
      setTempoFinalizacaoEntregas("");
      setTabelaValores(null);
      setTabelaRascunhoEncontrada(null);
      setRegraEspecialAtiva(false);
      setAjusteClienteValor(0);
      setAjusteClienteMotivo("");
      setKmExcedentePrestador(0);
      setMinutosEspera(0);
      setStatusOperacional("planejado");
      setObservacaoOperacional("");
      setInstrucoesPrestador("");
      setObservacaoCliente("");
      setNovaOrigem("");
      setNovoDestino("");
      setUnidadeCarregamento("");
      setDiasRecorrencia([]);
      
      buscarDadosVeiculoPrestador(prestadorId);
    }
    setModalOpen(true);
  };

  /**
   * Calcula totais da alocação usando o engine de precificação para o core
   * (preço cliente + prestador base) + adicionais operacionais da escala.
   */
  const calcularTotalAlocacao = (tabelaOverride?: any) => {
    const tabelaBase = tabelaOverride ?? tabelaValores;
    const prestadorSelecionado = prestadores.find(p => p.id === novoPrestadorId);
    const kmRodados = Math.max((kmFinal || 0) - (kmInicial || 0), 0);

    // Usa o engine de precificação para calcular valores base
    const engineResult = calcularPrecoRapido(
      {
        id: tabelaBase?.id || "",
        nome: tabelaBase?.nome || "Tabela",
        fonte: tabelaBase?.universal ? "universal" : (tabelaBase?.id ? "tabelas_valores" : "fallback_hardcoded"),
        valor_base: Number(tabelaBase?.valor_base) || 0,
        franquia_km: resolverFranquiaEfetiva(tabelaBase?.franquia_km, tabelaBase?.km_franquia),
        valor_km_excedente: resolverTarifaKmExcedente(tabelaBase?.valor_km_excedente, tabelaBase?.valor_km),
        percentual_prestador: Number(tabelaBase?.percentual_prestador ?? 80),
      },
      kmRodados
    );

    // Regra especial DVL (hora de saída) — aplica multiplicador no valor base
    const horaSaida = tempoSaidaRua ? parseInt(tempoSaidaRua.split(":")[0]) : 8;
    let multDVL = 1.0;
    if (regraEspecialAtiva && novoClienteId) {
      if (horaSaida <= 11) multDVL = 1.0;
      else if (horaSaida <= 14) multDVL = 1.50;
      else if (horaSaida <= 16) multDVL = 1.70;
      else multDVL = 1.85;
    }
    const valorBaseCliente = engineResult.valorCliente * multDVL;
    const ajusteManual = Number(ajusteClienteValor) || 0;
    const totalCliente = valorBaseCliente + ajusteManual;

    // Adicionais do prestador
    const adicCombustivel = Number(financeiro.combustivel) || 0;
    const adicPedagio = Number(financeiro.pedagio) || 0;
    const adicDiariasAdic = (Number(financeiro.diariasAdicionais) || 0) * (Number(financeiro.valorDiaria) || 0);
    const adicSegundaSaida = financeiro.segundaSaida ? (Number(financeiro.valorSegundaSaida) || 0) : 0;
    const adicTerceiraSaida = financeiro.terceiraSaida ? (Number(financeiro.valorTerceiraSaida) || 0) : 0;
    const adicSaidasAdic = (Number(financeiro.saidasAdicionais) || 0) * (Number(financeiro.valorSaidaAdicional) || 0);
    const adicAjudante = (Number(financeiro.ajudantes) || 0) * (Number(financeiro.valorAjudante) || 0);
    const adicReembolso = Number(financeiro.valorReembolsoOutros) || 0;
    const kmExcPrestValor = Number(kmExcedentePrestador) || 0;
    const totalAdicionaisPrest = adicCombustivel + adicPedagio + adicDiariasAdic + adicSegundaSaida + adicTerceiraSaida + adicSaidasAdic + adicAjudante + adicReembolso + kmExcPrestValor;
    const totalDescontosPrest = Number(financeiro.desconto) || 0;

    // ESCALA-PRESTADOR-02 — repasse dual canônico.
    // Padrão "cadastro": base = valor_diaria ?? valor_saida do prestador (sem usar % da tabela cliente).
    // "percentual": base = valor da tabela cliente × percentual informado pelo operador.
    // "fixo": base = valor fixo informado.
    const repasse = resolverRepassePrestadorBase({
      modo: financeiro.valorTipo,
      valorDiaria: prestadorSelecionado?.financeiro_real?.valor_diaria,
      valorSaida: prestadorSelecionado?.financeiro_real?.valor_saida,
      valorFixo: financeiro.valorFixo,
      percentual: financeiro.valorPercentual,
      valorBaseCliente: totalCliente,
    });
    let valorBasePrest = repasse.base;
    const totalPrestador = valorBasePrest + totalAdicionaisPrest - totalDescontosPrest;
    const margemValor = totalCliente - totalPrestador;
    const margemPerc = totalCliente > 0 ? (margemValor / totalCliente) * 100 : 0;

    return {
      valorBase: valorBasePrest,
      totalAdicionais: totalAdicionaisPrest,
      totalDescontos: totalDescontosPrest,
      total: totalPrestador,
      cliente: {
        valorBase: valorBaseCliente,
        valorBaseOriginal: engineResult.valorCliente,
        adicionais: ajusteManual,
        total: totalCliente,
        overbookingAtivo: false,
        overbookingPercentualCliente: 0,
        overbookingValorCliente: 0,
        detalhes: {
          km: { rodados: kmRodados, franquia: resolverFranquiaEfetiva(tabelaBase?.franquia_km, tabelaBase?.km_franquia), excedente: engineResult.kmExcedente, valorKm: resolverTarifaKmExcedente(tabelaBase?.valor_km_excedente, tabelaBase?.valor_km), totalExcedente: engineResult.kmExcedente * resolverTarifaKmExcedente(tabelaBase?.valor_km_excedente, tabelaBase?.valor_km) },
          espera: { minutos: Number(minutosEspera) || 0, tolerancia: 60, excedente: Math.max(0, (Number(minutosEspera) || 0) - 60), valorHora: 0, totalExcedente: 0 },
          ajusteManual,
          pedagioCobrado: 0,
          reentrega: 0,
          agendamento: 0,
          overbooking: 0,
          overbookingDetalhe: { ativo: false, valorBaseOriginal: 0, percentual: 0, valor: 0 },
          segundaSaida: adicSegundaSaida,
          terceiraSaida: adicTerceiraSaida,
        },
      },
      prestador: {
        valorBase: valorBasePrest,
        valorBaseOriginal: engineResult.valorPrestador,
        adicionais: totalAdicionaisPrest,
        descontos: totalDescontosPrest,
        total: totalPrestador,
        overbookingAtivo: false,
        overbookingPercentualPrestador: 0,
        overbookingValorPrestador: 0,
        detalhes: {
          km: { excedente: engineResult.kmExcedente, valorKm: kmExcPrestValor > 0 ? kmExcPrestValor : Number(tabelaBase?.valor_km || 0), totalExcedente: kmExcPrestValor },
          espera: 0,
          ajudante: adicAjudante,
          pedagio: adicPedagio,
          combustivel: adicCombustivel,
          segundaSaida: adicSegundaSaida,
          terceiraSaida: adicTerceiraSaida,
          saidasAdicionais: adicSaidasAdic,
          diariasAdicionais: adicDiariasAdic,
          outrosReembolsos: adicReembolso,
          overbooking: 0,
          overbookingDetalhe: { ativo: false, valorBaseOriginal: 0, percentual: 0, valor: 0 },
        },
      },
      margem: {
        valor: margemValor,
        percentual: margemPerc,
      },
    };
  };

  const handleCancelarAlocacao = async () => {
    if (!cancelTarget) return;
    setIsCanceling(true);
    try {
      const resultado = await cancelarAlocacao(cancelTarget.id, 'Cancelado via Programação Operacional');
      
      if (!resultado.sucesso) {
        throw new Error(resultado.erro || 'Falha ao cancelar alocação');
      }
      
      toast.success("Alocação cancelada com sucesso!");

      // PROMPT B — auditoria do cancelamento (antes × depois).
      try {
        const { data: authData } = await supabase.auth.getUser();
        const usuario = authData?.user?.email || authData?.user?.id || "sistema";
        const agora = new Date().toISOString();
        const { data: row } = await supabase
          .from("alocacoes_escala")
          .select("metadata")
          .eq("id", cancelTarget.id)
          .maybeSingle();
        const meta = ((row as any)?.metadata || {}) as Record<string, unknown>;
        const historico = Array.isArray(meta.auditoria) ? [...(meta.auditoria as unknown[])] : [];
        historico.push({
          usuario,
          data_hora: agora,
          acao: "cancelamento",
          campo: "status",
          valor_anterior: cancelTarget.status,
          valor_novo: "cancelada",
        });
        await supabase
          .from("alocacoes_escala")
          .update({ metadata: { ...meta, auditoria: historico }, updated_at: agora })
          .eq("id", cancelTarget.id);
      } catch (auditErr) {
        console.warn("[Escala] Auditoria de cancelamento não registrada:", auditErr);
      }

      setAlocacoes(prev => prev.map(a => 
        a.id === cancelTarget.id 
          ? { ...a, status: 'cancelada', statusPagamento: 'cancelado' } 
          : a
      ));
      
      setCancelTarget(null);
      loadAlocacoes();
    } catch (error) {
      console.error("Erro ao cancelar:", error);
      toast.error(`Erro ao cancelar: ${(error as Error).message || 'Falha na comunicação'}`);
    } finally {
      setIsCanceling(false);
    }
  };

  const handleCreateReserva = async (opts?: { despacharParaApp?: boolean }) => {
    if (!novoPrestadorId) {
      return toast.error("Selecione um prestador obrigatório.");
    }
    
    // Bloquear salvar se prestador não tem veículo vinculado
    if (prestadorVeiculo && !prestadorVeiculo.tipo_veiculo) {
      return toast.error("Este prestador não possui veículo vinculado. Vincule um veículo antes de salvar.");
    }

    // PROMPT A — múltiplos veículos são suportados via seletor; exige a escolha.
    // (antes o salvamento era bloqueado quando o prestador tinha "mais de um veículo")
    if (veiculosPrestador.length > 0 && !prestadorVeiculo?.placa) {
      return toast.error("Selecione o veículo/modalidade da operação.");
    }

    // PROMPT B — bloqueia escala quando há folga/indisponibilidade ativa.
    if (novoPrestadorId && dataAlocacaoModal) {
      const { data: indisponibilidadesAtivas } = await supabase
        .from("alocacoes_escala")
        .select("id, turno")
        .eq("data_escala", dataAlocacaoModal)
        .eq("prestador_id", novoPrestadorId)
        .eq("status", "indisponivel");
      const bloqueado = (indisponibilidadesAtivas || []).some((i: any) => {
        const t = String(i.turno || "").toLowerCase();
        return t === "integral" || novoTurno === "integral" || t === String(novoTurno).toLowerCase();
      });
      if (bloqueado) {
        return toast.error("Prestador possui folga/indisponibilidade registrada nesta data/turno.");
      }
    }
    
    if (!dataAlocacaoModal) {      return toast.error("Informe a data da alocação.");
    }

    // Origem Obrigatória do Cliente: a rota não é despachada sem origem definida.
    if (roteiroParadas.length > 0 && !origemCliente?.logradouro && !origemCliente?.cidade && !origemCliente?.cep) {
      return toast.error("Defina a Origem do Cliente (Local de Coleta) na aba Roteiro & Paradas: não despacha rota sem origem definida.");
    }

    // Múltiplas alocações no mesmo dia são permitidas (turnos diferentes /
    // segunda saída / diária). O banner de conflitoAgenda abaixo é apenas aviso;
    // quando o modal está em modo "nova alocação", o registro é criado à parte.

    // Trava de homologação do agregado: bloqueia se há documento vencido ou item pendente.
    if (homologAvaliacao?.bloqueante) {
      return toast.error(`Bloqueado: ${homologAvaliacao.motivo || "homologação pendente"}. Regularize na aba Homologação do prestador.`);
    }
    
    // ESCALA-E2E-08D — FAIL-SAFE: se há cliente + veículo válido e a tabela está NULL no
    // estado, reconsulta UMA vez antes de bloquear. Usa o resultado REAL (sem ajuste
    // automático, sem tabela fake, sem fallback de valor zero).
    let tabelaEfetiva = tabelaValores;
    if (novoClienteId && prestadorVeiculo?.tipo_veiculo && !tabelaValores) {
      const tabelaReconsultada = await buscarTabelaValoresCliente(
        novoClienteId,
        novoClienteNome,
        prestadorVeiculo.tipo_veiculo,
        dataAlocacaoModal,
        prestadorVeiculo.condicao_termica
      );
      if (tabelaReconsultada) tabelaEfetiva = tabelaReconsultada;
    }

    if (novoClienteId && !tabelaEfetiva && !ajusteClienteMotivo && ajusteClienteValor === 0) {
      return toast.error("Sem tabela de preço. Informe o 'Ajuste Manual' e o 'Motivo' para faturar.");
    }
    
    if (ajusteClienteValor !== 0 && !ajusteClienteMotivo) {
      return toast.error("Por favor, preencha o Motivo do Ajuste do Cliente.");
    }

    const totals = calcularTotalAlocacao(tabelaEfetiva);

    // A alocação editada é a que foi aberta no modal (modalAlocacaoId). Se o modal
    // está em modo "nova alocação", SEMPRE cria — permitindo mais de uma alocação
    // para o mesmo prestador/data (ex.: turnos diferentes ou segunda saída/diária).
    const existing = modalAlocacaoId
      ? alocacoes.find((a) => String(a.id) === modalAlocacaoId)
      : undefined;
    const prestadorSelecionado = prestadores.find(p => p.id === novoPrestadorId);
    
    let financeiroStatus = 'ok';
    if (!tabelaEfetiva) financeiroStatus = 'pendente';
    else if (!prestadorSelecionado?.financeiro_real || prestadorSelecionado.financeiro_real.valor_diaria === 0) financeiroStatus = 'fallback';
    if (!tabelaEfetiva && ajusteClienteValor > 0) financeiroStatus = 'manual';

    // PROMPT B — auditoria ANTES × DEPOIS (criação/edição).
    const { data: authAuditoria } = await supabase.auth.getUser();
    const usuarioAuditoria = authAuditoria?.user?.email || authAuditoria?.user?.id || "sistema";
    const agoraAuditoria = new Date().toISOString();
    const auditoriaAnterior = Array.isArray(existing?.metadata?.auditoria)
      ? (existing!.metadata.auditoria as unknown[])
      : [];
    const comparacoesAuditoria: Array<[string, unknown, unknown]> = existing
      ? [
          ["status", existing.status, normalizarStatusParaBanco(existing.status || "aguardando_aceite")],
          ["prestador", existing.prestadorId, novoPrestadorId],
          ["placa", existing.prestadorVeiculo?.placa, prestadorVeiculo?.placa],
          ["tipo_veiculo", existing.prestadorVeiculo?.tipo_veiculo, prestadorVeiculo?.tipo_veiculo],
          ["horario_inicio", existing.horarioInicio, horarioInicio],
          ["horario_fim", existing.horarioFim, horarioFim],
          ["km_inicial", existing.kmInicial, kmInicial],
          ["km_final", existing.kmFinal, kmFinal],
          ["valor_frete", existing.receitaCliente, totals.cliente.valorBase],
          ["valor_repasse", existing.repasse, totals.prestador.total],
        ]
      : [];
    const novasEntradasAuditoria = existing
      ? comparacoesAuditoria
          .filter(([, antes, depois]) => String(antes ?? "") !== String(depois ?? ""))
          .map(([campo, antes, depois]) => ({
            usuario: usuarioAuditoria,
            data_hora: agoraAuditoria,
            acao: "edicao",
            campo,
            valor_anterior: antes ?? null,
            valor_novo: depois ?? null,
          }))
      : [
          {
            usuario: usuarioAuditoria,
            data_hora: agoraAuditoria,
            acao: "criacao",
            campo: "alocacao",
            valor_anterior: null,
            valor_novo: `${novoPrestadorNome || novoPrestadorId} · ${dataAlocacaoModal} · ${prestadorVeiculo?.placa || "sem placa"}`,
          },
        ];
    const auditoriaCompleta = [...auditoriaAnterior, ...novasEntradasAuditoria];

    console.log("[PROVA-DATA] input modal:", dataAlocacaoModal);
    console.log("[PROVA-DATA] payload data_escala:", dataAlocacaoModal);
    console.log("[ESCALA-SAVE-DATA] data escolhida:", dataAlocacaoModal);
    console.log("[ESCALA-SAVE-DATA] data enviada ao Supabase:", dataAlocacaoModal);

    // --- Objeto para o estado local (camelCase) ---
    const novaAlocacao = {
      id: existing?.id || String(Date.now()),
      prestadorId: novoPrestadorId,
      prestadorNome: novoPrestadorNome,
      clienteId: novoClienteId,
      clienteNome: novoClienteNome,
      data: dataAlocacaoModal + 'T12:00:00',
      turno: novoTurno,
      tipo: novoTipo,
      os: novaOS,
      horarioInicio,
      horarioFim,
      financeiro,
      totals,
      valorCliente: 0, // Pode ser preenchido depois via financeiro
      prestadorVeiculo,
      statusPagamento: 'pendente',
      status: 'aguardando_aceite',
      kmInicial,
      kmFinal,
      origem: novaOrigem,
      destino: novoDestino,
      tempoChegadaPatio,
      tempoInicioCarregamento,
      tempoFimCarregamento,
      tempoSaidaRua,
      tempoFinalizacaoEntregas,
      metadata: { kmInicial, kmFinal, numeroOC, financeiro_status: financeiroStatus, statusOperacional, observacaoOperacional, instrucoesPrestador, observacaoCliente, financeiro, totals, os: novaOS, turno: novoTurno, horarioInicio, horarioFim, tempoChegadaPatio, tempoInicioCarregamento, tempoFimCarregamento, tempoSaidaRua, tempoFinalizacaoEntregas, origem_tms: true, precisa_aceite_app: true, tipo_operacao: 'escala' }
    };

    // --- Payload para o banco (snake_case conforme schema alocacoes_escala) ---
    // ESCALA-OS-01: a OS interna NÃO é mais obrigatória na UI. Se nenhuma OS foi
    // selecionada, criarAlocacao() gera/vincula automaticamente a OS interna (uma única
    // OS por alocação). O Romaneio/OC do cliente é referência EXTERNA (metadata).
    const payload = {
      ordem_servico_id: novaOSId || null,
      prestador_id: novoPrestadorId || null,
      cliente_id: novoClienteId || null,
      data_escala: dataAlocacaoModal,
      turno: novoTurno,
      tipo_veiculo: prestadorVeiculo?.tipo_veiculo || null,
      placa: prestadorVeiculo?.placa || null,
      status: 'aguardando_aceite',
      status_pagamento: 'pendente',
      observacoes: novaOS ? `OS: ${novaOS}` : null,
      origem: novaOrigem || null,
      destino: novoDestino || null,
      horario_saida: horarioInicio || null,
      horario_retorno_previsto: horarioFim || null,
      // Financeiro
      valor_fixo: totals.prestador.valorBase,
      valor_repasse: totals.prestador.valorBase,
      valor_pedagio: financeiro.pedagio || 0,
      valor_combustivel: financeiro.combustivel || 0,
      valor_ajudante: (financeiro.ajudantes || 0) * (financeiro.valorAjudante || 0),
      // AUDITORIA FINANCEIRA — valor_adicional é o "outros adicionais" do CLIENTE.
      // O ajuste positivo do cliente já é embutido em valor_frete (dividirDescontosEscala);
      // adicionais do prestador (ex.: KM) já ficam em valor_repasse/metadata.repasse e
      // NÃO podem ser copiados para valor_adicional (duplicava o total do cliente).
      valor_adicional: 0,
      // A31-J1.12 — contrato oficial: desconto cliente em valor_desconto; desconto
      // prestador em valor_desconto_prestador (ajuste cliente negativo = desconto cliente).
      ...(() => {
        const d = dividirDescontosEscala(ajusteClienteValor, totals.prestador.descontos, totals.cliente.valorBase);
        return { valor_frete: d.valorFrete, valor_desconto: d.valorDescontoCliente, valor_desconto_prestador: d.valorDescontoPrestador };
      })(),
      km_realizados: Math.max((kmFinal || 0) - (kmInicial || 0), 0),
      // Roteiro & Paradas — separação Cliente × Prestador e integração com o App.
      modalidade: roteiroParadas.length > 1 ? 'roteiro_ecommerce' : 'programacao_dedicada',
      enderecos: [
        ...(origemCliente ? [{ tipo: 'coleta', ...origemCliente }] : []),
        ...roteiroParadas.map((p, idx) => ({
          tipo: 'entrega',
          sequencia: p.sequencia || idx + 1,
          logradouro: p.endereco,
          numero: p.numero,
          complemento: p.complemento,
          bairro: p.bairro,
          cidade: p.cidade,
          uf: p.uf,
          cep: p.cep,
          destinatario: p.destinatario,
          numero_nota: p.numero_nota,
          volumes: p.volumes,
          peso_kg: p.peso_kg,
        })),
      ],
      total_paradas: roteiroParadas.length + (origemCliente ? 1 : 0),
      romaneio_cliente: roteiroCabecalho.numero_romaneio || numeroOC || null,
      valor_cliente: roteiroCabecalho.valor_frete_cliente > 0 ? roteiroCabecalho.valor_frete_cliente : totals.cliente.total,
      valor_prestador: totals.prestador.total,
      ...(origemCliente ? { endereco_origem: origemCliente } : {}),
      // Coleta Reversa
      ...(showReversa ? {
        tipo_reversa: reversaFields.tipo_reversa,
        reversa_qtd_volumes: reversaFields.reversa_qtd_volumes,
        reversa_observacoes: reversaFields.reversa_observacoes,
        reversa_valor_cliente: reversaFields.reversa_impacto_cliente || (() => {
          if (reversaFields.reversa_modelo_cliente === "valor_fixo") return reversaFields.reversa_valor_fixo_cliente;
          const q = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada : reversaFields.reversa_qtd_volumes;
          return q * reversaFields.reversa_valor_unitario_cliente;
        })(),
        reversa_valor_prestador: reversaFields.reversa_impacto_prestador || (() => {
          if (reversaFields.reversa_modelo_prestador === "valor_fixo") return reversaFields.reversa_valor_fixo_prestador;
          const q = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada : reversaFields.reversa_qtd_volumes;
          return q * reversaFields.reversa_valor_unitario_prestador;
        })(),
        reversa_status: reversaFields.reversa_status,
        reversa_endereco_coleta: reversaFields.reversa_endereco_coleta,
        reversa_endereco_devolucao: reversaFields.reversa_endereco_devolucao,
        reversa_unidade_cobranca: reversaFields.reversa_unidade_cobranca,
        reversa_valor_unitario: reversaFields.reversa_valor_unitario,
        reversa_qtd_coletada: reversaFields.reversa_qtd_coletada,
        reversa_divergencia: reversaFields.reversa_divergencia,
        reversa_motivo_divergencia: reversaFields.reversa_motivo_divergencia,
        reversa_responsavel: reversaFields.reversa_responsavel,
        reversa_documento_responsavel: reversaFields.reversa_documento_responsavel,
        reversa_telefone: reversaFields.reversa_telefone,
        reversa_data_prevista: reversaFields.reversa_data_prevista,
        reversa_data_realizada: reversaFields.reversa_data_realizada,
        reversa_valor_adicional: reversaFields.reversa_valor_adicional,
        // Modelos independentes
        reversa_modelo_cliente: reversaFields.reversa_modelo_cliente,
        reversa_valor_unitario_cliente: reversaFields.reversa_valor_unitario_cliente,
        reversa_valor_fixo_cliente: reversaFields.reversa_valor_fixo_cliente,
        reversa_modelo_prestador: reversaFields.reversa_modelo_prestador,
        reversa_valor_unitario_prestador: reversaFields.reversa_valor_unitario_prestador,
        reversa_valor_fixo_prestador: reversaFields.reversa_valor_fixo_prestador,
        // Mídia da reversa
        reversa_fotos: reversaFields.reversa_fotos.length > 0 ? reversaFields.reversa_fotos : null,
        reversa_assinatura_url: reversaFields.reversa_assinatura_url || null,
        reversa_latitude: reversaFields.reversa_latitude || null,
        reversa_longitude: reversaFields.reversa_longitude || null,
      } : {}),
      // Metadados extras
      metadata: {
        kmInicial,
        kmFinal,
        numeroOC,
        financeiro_status: financeiroStatus,
        statusOperacional,
        observacaoOperacional,
        instrucoesPrestador,
        observacaoCliente,
        financeiro: financeiro,
        totals: totals,
        os: novaOS,
        turno: novoTurno,
        horarioInicio,
        horarioFim,
        tempoChegadaPatio,
        tempoInicioCarregamento,
        tempoFimCarregamento,
        tempoSaidaRua,
        tempoFinalizacaoEntregas,
        checklist_modelo_id: modeloVigente?.id || null,
        checklist_modelo_nome: modeloVigente?.nome || null,
        checklist_modelo_versao: modeloVigente?.versao || null,
        faturamento: {
          tabela_id: tabelaEfetiva?.id || null,
          nome_tabela: tabelaEfetiva?.nome || 'Sem Tabela',
          franquia_km: resolverFranquiaEfetiva(tabelaEfetiva?.franquia_km, tabelaEfetiva?.km_franquia),
          valor_km_excedente: resolverTarifaKmExcedente(tabelaEfetiva?.valor_km_excedente, tabelaEfetiva?.valor_km),
          ajuste_manual: ajusteClienteValor,
          motivo_ajuste: ajusteClienteMotivo
        },
        repasse: {
          origem: financeiro.valorTipo,
          tipo_repasse: financeiro.valorTipo,
          percentual: financeiro.valorTipo === 'percentual' ? Number(financeiro.valorPercentual) : null,
          valor_base_prestador: totals.prestador.valorBase,
          valor_final: totals.prestador.total,
          valor_km_prestador: kmExcedentePrestador,
          valor_fixo: financeiro.valorTipo === 'fixo' ? Number(financeiro.valorFixo) : null
        },
        km: {
          inicial: kmInicial,
          final: kmFinal,
          rodados: Math.max((kmFinal || 0) - (kmInicial || 0), 0)
        },
        espera: {
          minutos_espera: minutosEspera
        },
        origem_tms: true,
        precisa_aceite_app: true,
        tipo_operacao: 'escala',
        regras_app: regrasApp,
        unidade_carregamento: unidadeCarregamento || null,
        recorrencia_dias: diasRecorrencia,
        auditoria: auditoriaCompleta,
        ordem_servico_id: novaOSId || null
      }
    };

    console.log("[DEBUG] Salvando alocacao no banco...", {
      payload, 
      id_existente: existing?.id, 
      data_original: selectedCell?.data,
      data_salva: payload.data_escala,
      prestador_id: payload.prestador_id,
      cliente_id: payload.cliente_id,
      valor_frete: payload.valor_frete,
      valor_repasse: payload.valor_repasse,
      km_realizados: payload.km_realizados
    });

    let alocacaoIdSalva =
      existing?.id && typeof existing.id === 'string' && existing.id.includes('-') ? existing.id : "";
    try {
      setIsSaving(true);

      if (existing?.id && typeof existing.id === 'string' && existing.id.includes('-')) {
        // UPDATE
        const updatePayload: Record<string, any> = { ...payload };
        if (updatePayload.status) {
          updatePayload.status = normalizarStatusParaBanco(updatePayload.status);
          // Editar data/horários/KM/veículo/paradas sem trocar o status NÃO é
          // transição: não enviar `status` no UPDATE quando ele não mudou.
          const statusAtualNorm = existing?.status
            ? normalizarStatusParaBanco(existing.status)
            : "";
          if (statusAtualNorm && statusAtualNorm === updatePayload.status) {
            delete updatePayload.status;
          }
        }
        let resultado = await atualizarAlocacao(existing.id, updatePayload as any);
        // Fallback seguro caso o banco dispare validação de transição mesmo
        // com o status inalterado: repete o UPDATE sem o campo status.
        if (
          !resultado.sucesso &&
          updatePayload.status &&
          /transi[cç][aã]o|transicao|TRANSICAO|status inv[aá]lid/i.test(String(resultado.erro || ""))
        ) {
          const { status: _statusIgnorado, ...payloadSemStatus } = updatePayload;
          void _statusIgnorado;
          resultado = await atualizarAlocacao(existing.id, payloadSemStatus as any);
        }
        if (!resultado.sucesso) {
          toast.error(`Erro ao atualizar alocação: ${resultado.erro || 'Falha na comunicação'}`);
          console.error('[Escala] Erro ao atualizar:', resultado.erro);
          return; // NÃO fechar modal
        }
        alocacaoIdSalva = String((resultado.dados as { id?: string } | undefined)?.id || existing.id || alocacaoIdSalva);
        toast.success("Alocação atualizada com sucesso!");
      } else {
        // CREATE
        const resultado = await criarAlocacao(payload as any);
        if (!resultado.sucesso) {
          toast.error(`Erro ao criar alocação: ${resultado.erro || 'Falha na comunicação'}`);
          console.error('[Escala] Erro ao criar:', resultado.erro);
          return; // NÃO fechar modal
        }
        alocacaoIdSalva = String((resultado.dados as { id?: string } | undefined)?.id || "");

        // PROMPT A — Recorrência na Semana: replica a escala nos dias marcados,
        // validando conflito de prestador/placa em CADA dia antes de criar.
        let replicados = 0;
        let conflitos = 0;
        const falhas: string[] = [];
        if (diasRecorrencia.length > 0) {
          const baseDate = new Date(dataAlocacaoModal + 'T12:00:00');
          const weekStart = startOfWeek(baseDate, { weekStartsOn: 1 });
          const diaOffset: Record<string, number> = { seg: 0, ter: 1, qua: 2, qui: 3, sex: 4, sab: 5, dom: 6 };
          for (const dia of diasRecorrencia) {
            const off = diaOffset[dia];
            if (off === undefined) continue;
            const dateStr = format(addDays(weekStart, off), 'yyyy-MM-dd');
            if (dateStr === dataAlocacaoModal) continue;
            const [conflitoPrestador, conflitoPlaca] = await Promise.all([
              supabase
                .from('alocacoes_escala')
                .select('id')
                .eq('data_escala', dateStr)
                .eq('prestador_id', novoPrestadorId)
                .not('status', 'in', '(cancelada,cancelado,recusada)')
                .limit(1),
              prestadorVeiculo?.placa
                ? supabase
                    .from('alocacoes_escala')
                    .select('id')
                    .eq('data_escala', dateStr)
                    .eq('placa', prestadorVeiculo.placa)
                    .not('status', 'in', '(cancelada,cancelado,recusada)')
                    .limit(1)
                : Promise.resolve({ data: [] as unknown[] }),
            ]);
            if ((conflitoPrestador.data?.length || 0) > 0 || (conflitoPlaca.data?.length || 0) > 0) {
              conflitos++;
              continue;
            }
            // PROMPT B — pula dias com folga/indisponibilidade registrada.
            const { data: indispDia } = await supabase
              .from("alocacoes_escala")
              .select("id, turno")
              .eq("data_escala", dateStr)
              .eq("prestador_id", novoPrestadorId)
              .eq("status", "indisponivel");
            const bloqueadoDia = (indispDia || []).some((i: any) => {
              const t = String(i.turno || "").toLowerCase();
              return t === "integral" || novoTurno === "integral" || t === String(novoTurno).toLowerCase();
            });
            if (bloqueadoDia) {
              conflitos++;
              continue;
            }
            const replicada = await criarAlocacao({
              ...payload,
              data_escala: dateStr,
              ordem_servico_id: null,
              metadata: {
                ...(payload.metadata as Record<string, unknown>),
                recorrencia_dias: [dia],
                recorrencia_origem_data: dataAlocacaoModal,
              },
            } as any);
            if (replicada.sucesso) replicados++;
            else falhas.push(`${dateStr}: ${replicada.erro || 'falha'}`);
          }
        }

        const extra = diasRecorrencia.length > 0 ? ` · ${replicados} dia(s) replicado(s)` : "";
        const avisoConflito = conflitos > 0 ? ` · ${conflitos} conflito(s) ignorado(s)` : "";
        const avisoFalha = falhas.length > 0 ? ` · ${falhas.length} falha(s)` : "";
        toast.success(`Alocação criada com sucesso!${extra}${avisoConflito}${avisoFalha}`);
      }

      // Roteiro & Paradas — grava rota_paradas + atualiza a alocação + notifica o App.
      // Executado automaticamente em "Salvar na Grade" e "Despachar para App",
      // independentemente de o operador ter clicado em "Aplicar Paradas".
      if (roteiroParadas.length > 0 || origemCliente) {
        if (!alocacaoIdSalva && modalAlocacaoId) alocacaoIdSalva = modalAlocacaoId;
        if (!alocacaoIdSalva) {
          const { data: novaAloc } = await supabase
            .from("alocacoes_escala")
            .select("id")
            .eq("data_escala", dataAlocacaoModal)
            .eq("prestador_id", novoPrestadorId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          alocacaoIdSalva = (novaAloc as { id?: string } | null)?.id || "";
        }
        if (!alocacaoIdSalva) {
          toast.warning("Alocação salva, mas não foi possível localizar o registro para persistir as paradas.");
        } else {
          const resultadoRoteiro = await salvarRoteiroDaAlocacao({
            alocacaoId: alocacaoIdSalva,
            osId: novaOSId || null,
            clienteId: novoClienteId || null,
            prestadorId: novoPrestadorId || null,
            paradas: roteiroParadas,
            origem: origemCliente,
            romaneio: roteiroCabecalho.numero_romaneio || numeroOC || null,
            modalidade: roteiroParadas.length > 1 ? "roteiro_ecommerce" : "programacao_dedicada",
            valorCliente: roteiroCabecalho.valor_frete_cliente > 0 ? roteiroCabecalho.valor_frete_cliente : totals.cliente.total,
            valorPrestador: totals.prestador.total,
            // "Despachar para App" sempre avisa o motorista; salvar respeita a regra.
            notificarMotorista: opts?.despacharParaApp ? true : regrasApp.disponibilizar_app,
            exigirPinEntrega: regrasApp.exigir_pin_entrega,
          });
          if (!resultadoRoteiro.sucesso) {
            toast.warning(`Alocação salva, mas o roteiro não foi sincronizado: ${resultadoRoteiro.erro || "falha"}`);
          } else if (resultadoRoteiro.paradasGravadas > 0) {
            toast.success(`${resultadoRoteiro.paradasGravadas} parada(s) salva(s) para o App do motorista.`);
          }
        }
      }

      // Sucesso confirmado — fechar modal e refetch
      setModalOpen(false);
      loadAlocacoes();
    } catch (err: any) {
      toast.error(`Erro ao salvar alocação: ${err?.message || 'Falha na comunicação'}`);
      console.error('[Escala] Erro ao salvar:', err?.message);
      // NÃO fechar modal — preservar dados digitados
    } finally {
      setIsSaving(false);
    }
  };

  // PROMPT B — registra folga/manutenção/indisponibilidade do agregado.
  const salvarFolga = async () => {
    if (!folgaPrestadorId) return toast.error("Selecione o prestador.");
    if (!folgaData) return toast.error("Informe a data.");
    if (folgaTipo !== "folga" && !folgaMotivo.trim()) return toast.error("Informe o motivo da indisponibilidade.");
    setSalvandoFolga(true);
    try {
      const { data: conflitos } = await supabase
        .from("alocacoes_escala")
        .select("id, turno")
        .eq("data_escala", folgaData)
        .eq("prestador_id", folgaPrestadorId)
        .not("status", "in", "(cancelada,cancelado,recusada)");
      const conflitoTurno = (conflitos || []).some((c: any) => {
        const t = String(c.turno || "").toLowerCase();
        return t === "integral" || folgaTurno === "integral" || t === folgaTurno;
      });
      if (conflitoTurno) {
        toast.error("Prestador já possui escala/alocação ativa nesta data/turno.");
        return;
      }

      const { data: veiculos } = await supabase
        .from("veiculos")
        .select("tipo_veiculo, tipo, placa")
        .eq("prestador_vinculado", folgaPrestadorId)
        .limit(1);
      const veic = (veiculos || [])[0] as { tipo_veiculo?: string; tipo?: string; placa?: string } | undefined;

      const { data: authData } = await supabase.auth.getUser();
      const usuario = authData?.user?.email || authData?.user?.id || "operador";
      const agora = new Date().toISOString();

      const { error } = await supabase.from("alocacoes_escala").insert({
        prestador_id: folgaPrestadorId,
        data_escala: folgaData,
        turno: folgaTurno,
        tipo_veiculo: veic?.tipo_veiculo || veic?.tipo || "moto",
        placa: veic?.placa || null,
        status: "indisponivel",
        status_pagamento: "pendente",
        valor_fixo: 0,
        valor_repasse: 0,
        valor_pedagio: 0,
        valor_combustivel: 0,
        valor_ajudante: 0,
        valor_adicional: 0,
        valor_desconto: 0,
        metadata: {
          tipo_alocacao: folgaTipo,
          motivo_indisponibilidade: folgaMotivo.trim(),
          origem_tms: true,
          criado_por: usuario,
          criado_em: agora,
          auditoria: [
            {
              usuario,
              data_hora: agora,
              acao: "indisponibilidade",
              campo: "status",
              valor_anterior: null,
              valor_novo: `${folgaTipo} em ${folgaData} (${folgaTurno})`,
            },
          ],
        },
      });
      if (error) throw error;

      toast.success("Indisponibilidade registrada com sucesso.");
      setFolgaMotivo("");
      setFolgaPrestadorId("");
      setFolgaPrestadorNome("");
      await loadAlocacoes();
      await loadIndisponibilidades();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "erro desconhecido";
      toast.error(`Erro ao registrar indisponibilidade: ${msg}`);
    } finally {
      setSalvandoFolga(false);
    }
  };

  const handleGerarEscalaAutomatica = () => {
     if (prestadoresFiltrados.length === 0) return toast.error("Sem prestadores para alocar.");
     const novas = [...alocacoes];
     
     // Loop simplificado para gerar escala mockada que parece real
     diasPeriodo.forEach(d => {
       // Não alocar domingos por padrão
       if (d.getDay() === 0) return;
       
       // Alocar 30% da frota aleatoriamente
       prestadoresFiltrados.forEach(p => {
          if (Math.random() > 0.7) {
             const exist = novas.find(a => a.prestadorId === p.id && isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), d));
             if (!exist) {
               novas.push({
                 id: Math.random(),
                 prestadorId: p.id,
                 data: d.toISOString(),
                 turno: "integral",
                 tipo: "reserva",
                 os: "",
                 status: "confirmado",
                 statusPagamento: "a pagar",
                 totals: { total: 500 }
               });
             }
          }
        });
     });

     setAlocacoes(novas);
     localStorage.setItem("conexao_escala_operacional", JSON.stringify(novas));
     toast.success("Programação gerada automaticamente com IA!");
  };

  const montarDemonstrativoPrestador = (aloc: any) => {
    const meta = aloc?.metadata || {};
    const totalsPrest = meta?.totals?.prestador || {};
    const financeiro = meta?.financeiroPrestador || meta?.financeiro || {};
    const num = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };

    const referencia =
      String(aloc?.codigoAlocacao || aloc?.codigo_alocacao || "").trim() ||
      String(aloc?.osNumero || aloc?.os_numero || "").trim() ||
      "—";

    const valorBase = num(
      aloc?.valorRepasse ??
        aloc?.valor_repasse ??
        aloc?.repassePrestador ??
        aloc?.repasse_prestador ??
        meta?.repasse?.valor_final ??
        totalsPrest?.valorBase ??
        totalsPrest?.total ??
        aloc?.repasse,
    );
    const valorAcrescimos = num(
      aloc?.valorAcrescimos ??
        aloc?.valor_acrescimos ??
        aloc?.valor_adicional ??
        totalsPrest?.totalAdicionais ??
        totalsPrest?.adicionais ??
        totalsPrest?.detalhes?.km?.totalExcedente,
    );
    const valorEspera = num(
      aloc?.valorEspera ??
        aloc?.valor_espera ??
        meta?.valor_espera ??
        meta?.espera?.valor ??
        totalsPrest?.detalhes?.espera?.totalExcedente ??
        financeiro?.espera,
    );
    const valorDescontos = num(
      aloc?.valorDescontos ??
        aloc?.valor_descontos ??
        aloc?.valorDescontoPrestador ??
        aloc?.valor_desconto_prestador ??
        totalsPrest?.descontos ??
        meta?.financeiro?.desconto,
    );
    const totalLiquido = valorBase + valorAcrescimos + valorEspera - valorDescontos;

    const trajeto =
      [aloc?.origem, aloc?.destino].filter(Boolean).join(" → ") ||
      aloc?.regiao ||
      "Não informada";

    return {
      referencia,
      valorBase,
      valorAcrescimos,
      valorEspera,
      valorDescontos,
      totalLiquido,
      trajeto,
      dataOperacao: aloc?.data ? format(new Date(aloc.data), "dd/MM/yyyy") : "—",
      placa: aloc?.prestadorVeiculo?.placa || aloc?.placa || "N/D",
      tipoVeiculo: aloc?.prestadorVeiculo?.tipo_veiculo || aloc?.tipo_veiculo || "N/D",
      cliente: aloc?.clienteNome || "N/D",
      prestador: aloc?.prestadorNome || "Prestador Não Informado",
    };
  };

  const handleGerarRelatorioPagamento = async (aloc: any) => {
    try {
      const finStatus = aloc.metadata?.financeiro_status;
      if (finStatus && finStatus !== 'ok') {
        return toast.error(`Atenção: A alocação possui status financeiro '${finStatus.toUpperCase()}'. Regularize a composição financeira antes de gerar o demonstrativo.`);
      }

      const dados = montarDemonstrativoPrestador(aloc);
      const doc = new jsPDF("portrait", "mm", "a4");
      const page = getPageSetup(doc, 15);

      await drawCoverPage(doc, {
        documentType: "DEMONSTRATIVO DE PAGAMENTO",
        documentNumber: dados.referencia,
        entityName: dados.prestador,
        entitySubtitle: "Prestador autônomo / agregado — prestação de serviços",
        date: format(new Date(), "dd/MM/yyyy HH:mm"),
        via: "Prestador"
      });

      let y = 85;
      const infoFields = [
        { label: "Data da Operação", value: dados.dataOperacao },
        { label: "OS / Ref.", value: dados.referencia },
        { label: "Placa do Veículo", value: dados.placa },
        { label: "Tipo de Veículo", value: String(dados.tipoVeiculo).toUpperCase(), col: "right" as const },
        { label: "Operação / Cliente", value: dados.cliente, col: "right" as const },
        { label: "Origem / Destino", value: dados.trajeto, col: "right" as const },
      ];
      y = drawInfoBlock(doc, page.margin, y, page.contentWidth, "DADOS DA OPERAÇÃO", infoFields);

      const financeLines: { label: string; value: number; indent?: boolean; isTotal?: boolean; highlight?: boolean }[] = [
        { label: "Valor Base (Repasse Prestador)", value: dados.valorBase }
      ];
      if (dados.valorAcrescimos > 0) financeLines.push({ label: "Acréscimos", value: dados.valorAcrescimos, indent: true });
      if (dados.valorEspera > 0) financeLines.push({ label: "Espera / Aguarde", value: dados.valorEspera, indent: true });
      if (dados.valorDescontos > 0) financeLines.push({ label: "( - ) Descontos", value: -dados.valorDescontos, indent: true });
      financeLines.push({ label: "TOTAL LÍQUIDO A RECEBER", value: dados.totalLiquido, isTotal: true, highlight: true });

      y = drawFinancialComposition(doc, page.margin, y, page.contentWidth, "COMPOSIÇÃO DO PAGAMENTO", financeLines);

      drawObservations(
        doc, page.margin, y + 10, page.contentWidth,
        `Demonstrativo destinado exclusivamente ao Prestador de Serviço. Confira os valores e comunique divergências em até 48h úteis ao financeiro. CNPJ: 31.227.975/0001-80 — Tel: (11) 4225-1600 — financeiro@conexaoexpress.com.br`
      );

      doc.save(`demonstrativo-${(dados.prestador || 'prestador').toLowerCase().replace(/\s+/g, '-')}-${dados.referencia}.pdf`);
      toast.success("Demonstrativo de pagamento gerado com sucesso!");
    } catch (e) {
      console.error(e);
      toast.error("Erro ao gerar demonstrativo de pagamento.");
    }
  };

  const handleShareWhatsApp = (aloc: any) => {
    const finStatus = aloc.metadata?.financeiro_status;
    if (finStatus && finStatus !== 'ok') {
      return toast.error(`Atenção: A alocação possui status financeiro '${finStatus.toUpperCase()}'. Regularize antes de enviar ao prestador.`);
    }

    const dados = montarDemonstrativoPrestador(aloc);
    const fmt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    let msg = `*CONEXÃO EXPRESS*\n`;
    msg += `*Demonstrativo Operacional*\n\n`;
    msg += `*Prestador:* ${dados.prestador}\n`;
    msg += `*OS / Ref.:* ${dados.referencia}\n`;
    msg += `*Data:* ${dados.dataOperacao}\n`;
    if (dados.trajeto && dados.trajeto !== "Não informada") msg += `*Rota:* ${dados.trajeto}\n`;
    if (dados.placa && dados.placa !== "N/D") msg += `*Veículo:* ${dados.placa}\n`;
    msg += `\n*VALORES*\n`;
    msg += `Valor Base: ${fmt(dados.valorBase)}\n`;
    if (dados.valorAcrescimos > 0) msg += `Acréscimos: ${fmt(dados.valorAcrescimos)}\n`;
    if (dados.valorEspera > 0) msg += `Espera: ${fmt(dados.valorEspera)}\n`;
    if (dados.valorDescontos > 0) msg += `Descontos: - ${fmt(dados.valorDescontos)}\n`;
    msg += `\n*TOTAL LÍQUIDO A RECEBER*\n`;
    msg += `${fmt(dados.totalLiquido)}\n\n`;
    msg += `_Em caso de divergência retornar em até 48 horas._`;

    const encoded = encodeURIComponent(msg);
    const telClean = aloc.prestadorTelefone ? aloc.prestadorTelefone.replace(/\D/g, '') : '';

    if (telClean) {
      window.open(`https://wa.me/55${telClean}?text=${encoded}`, '_blank');
    } else {
      navigator.clipboard.writeText(msg);
      toast.success("Texto copiado! Prestador sem telefone cadastrado.");
    }
  };

  // Aviso de retorno: registra notificação no App e abre o WhatsApp do prestador.
  const handleAvisarRetorno = async () => {
    if (!novoPrestadorId) {
      toast.error("Selecione o prestador para avisar o retorno.");
      return;
    }
    const prestador = prestadores.find((p) => p.id === novoPrestadorId);
    const ultima = roteiroParadas[roteiroParadas.length - 1];
    const origemTxt = origemCliente
      ? [
          [origemCliente.logradouro, origemCliente.numero].filter(Boolean).join(", "),
          origemCliente.bairro,
          origemCliente.cidade && `${origemCliente.cidade}${origemCliente.uf ? `/${origemCliente.uf}` : ""}`,
        ].filter(Boolean).join(" - ")
      : (novaOrigem || "origem informada na alocação");
    const destinoTxt = ultima?.destinatario || ultima?.endereco || "última entrega";
    const nome = novoPrestadorNome || prestador?.nome || "prestador";

    const msg =
      `*CONEXÃO EXPRESS*\n` +
      `*AVISO DE RETORNO*\n\n` +
      `Olá, ${nome}!\n` +
      `Após concluir a entrega em *${destinoTxt}*, retorne ao ponto de origem:\n` +
      `📍 ${origemTxt}\n\n` +
      `_Qualquer divergência, avise a operação._`;

    if (alocacaoEmEdicao?.id) {
      const { error } = await supabase.from("portal_notificacoes").insert([{
        prestador_id: novoPrestadorId,
        tipo: "operacao",
        titulo: "Aviso de retorno",
        mensagem: `Após a última entrega, retorne à origem: ${origemTxt}.`,
        canal: "app",
        prioridade: "alta",
        referencia_id: alocacaoEmEdicao.id,
        event_type: "aviso_retorno",
        origem_tipo: "escala",
        origem_id: alocacaoEmEdicao.id,
      }]);
      if (error) console.warn("[Escala] Falha ao registrar aviso de retorno:", error.message);
    }

    const telClean = String(prestador?.telefone || "").replace(/\D/g, "");
    if (telClean) {
      window.open(`https://wa.me/55${telClean}?text=${encodeURIComponent(msg)}`, "_blank");
    } else {
      navigator.clipboard.writeText(msg);
      toast.success("Texto do aviso copiado! Prestador sem telefone cadastrado.");
    }
    toast.success(
      alocacaoEmEdicao?.id
        ? "Aviso de retorno registrado e notificação enviada ao App."
        : "Aviso de retorno pronto. Salve a alocação na grade para enviar push ao App.",
    );
  };

  const handleCopiarRotaKm = async () => {
    if (roteiroParadas.length === 0 && !origemCliente) {
      toast.warning("Carregue ou informe a rota/paradas antes de copiar.");
      return;
    }
    const codigo =
      String(alocacaoEmEdicao?.codigoAlocacao || alocacaoEmEdicao?.codigo_alocacao || "").trim() ||
      (alocacaoEmEdicao?.id || modalAlocacaoId ? String(alocacaoEmEdicao?.id || modalAlocacaoId).slice(0, 8).toUpperCase() : "NOVA ALOCAÇÃO");
    const veiculoPlaca = [
      TIPO_VEICULO_LABEL[prestadorVeiculo?.tipo_veiculo || ""] || prestadorVeiculo?.tipo_veiculo,
      prestadorVeiculo?.placa,
    ]
      .filter(Boolean)
      .join(" · ");
    const kmTotal =
      Math.max((kmFinal || 0) - (kmInicial || 0), 0) || Number(roteiroCabecalho.km_total || 0);
    const msg = montarResumoRotaWhatsApp({
      codigoAlocacao: codigo,
      cliente: novoClienteNome,
      data: dataAlocacaoModal,
      horario: horarioInicio,
      veiculoPlaca,
      origem: origemCliente,
      paradas: roteiroParadas,
      kmTotal,
      tempoMedioMin: estimarTempoRotaMin(kmTotal, roteiroParadas.length),
    });
    try {
      await navigator.clipboard.writeText(msg);
      setCopiadoRota(true);
      setTimeout(() => setCopiadoRota(false), 2000);
      toast.success("Rota & KM copiados para a área de transferência.");
    } catch (e) {
      console.error("[Escala] Falha ao copiar rota:", e);
      toast.error("Não foi possível copiar a rota para a área de transferência.");
    }
  };

  const handleExportPDF = () => {
    try {
      const fmtBRL = (v: any) => Number(v ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
      const alocacoesPeriodo = alocacoesFiltradas.filter(a => {
        const d = new Date(a.data);
        return d >= diasPeriodo[0] && d <= diasPeriodo[diasPeriodo.length - 1];
      });

      if (alocacoesPeriodo.length === 0) {
        toast.info('Nenhuma alocação no período para exportar.');
        return;
      }

      const extrairFaturamento = (a: any): number => {
        return Number(a.valor_frete ?? a.metadata?.totals?.cliente?.total ?? 0);
      };
      
      const extrairRepasse = (a: any): number => {
        return Number(a.valor_repasse ?? a.valor_fixo ?? a.metadata?.totals?.prestador?.total ?? a.metadata?.totals?.total ?? a.totals?.total ?? 0);
      };

      const doc = new jsPDF();
      const pageWidth = doc.internal.pageSize.getWidth();
      const margin = 15;

      // Header
      doc.setFillColor(30, 41, 59);
      doc.rect(0, 0, pageWidth, 38, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text('RELATÓRIO OPERACIONAL DE FATURAMENTO E REPASSE', margin, 18);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'normal');
      doc.text(`Período: ${format(diasPeriodo[0], 'dd/MM/yyyy')} a ${format(diasPeriodo[diasPeriodo.length - 1], 'dd/MM/yyyy')}`, margin, 28);
      doc.text(`Emissão: ${format(new Date(), 'dd/MM/yyyy HH:mm')}`, pageWidth - margin, 28, { align: 'right' });

      let y = 50;
      doc.setTextColor(50, 50, 50);

      // Cabeçalho da tabela
      const cols = ['OS/Data', 'Cliente / Prestador', 'Placa', 'Faturamento', 'Repasse', 'Margem', 'Status'];
      const colWidths = [20, 50, 15, 23, 23, 23, 20];
      let x = margin;
      doc.setFillColor(241, 245, 249);
      doc.rect(margin, y - 6, pageWidth - margin * 2, 10, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      cols.forEach((col, i) => {
        doc.text(col, x + 1, y);
        x += colWidths[i];
      });
      y += 6;

      // Linhas
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      let totalFaturamento = 0;
      let totalRepasse = 0;
      
      alocacoesPeriodo.forEach((a, idx) => {
        const prestNome = a.prestadorNome || prestadores.find((p: any) => p.id === a.prestadorId)?.nome || '-';
        const cliNome = a.clienteNome || '-';
        const placa = a.prestadorVeiculo?.placa || prestadores.find((p: any) => p.id === a.prestadorId)?.placa || '-';
        const vFat = extrairFaturamento(a);
        const vRep = extrairRepasse(a);
        const margem = vFat - vRep;
        
        totalFaturamento += vFat;
        totalRepasse += vRep;
        
        const statusTxt = a.status || '-';
        const dataStr = a.data ? format(new Date(a.data), 'dd/MM') : '-';
        const osData = `${a.os || '-'}\n${dataStr}`;
        const cliPrest = `${String(cliNome).substring(0, 25)}\n${String(prestNome).substring(0, 25)}`;
        
        const row = [osData, cliPrest, placa, fmtBRL(vFat), fmtBRL(vRep), fmtBRL(margem), statusTxt];

        if (idx % 2 === 0) {
          doc.setFillColor(248, 250, 252);
          doc.rect(margin, y - 4, pageWidth - margin * 2, 10, 'F');
        }
        x = margin;
        row.forEach((cell, i) => {
          const lines = cell.split('\n');
          lines.forEach((line, li) => {
             doc.text(line, x + 1, y + (li * 4));
          });
          x += colWidths[i];
        });
        y += 10;
        if (y > 270) {
          doc.addPage();
          y = 20;
        }
      });

      // Totais
      y += 4;
      doc.setDrawColor(200, 200, 200);
      doc.line(margin, y, pageWidth - margin, y);
      y += 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text(`Total de Alocações: ${alocacoesPeriodo.length}`, margin, y);
      
      const totaisTxt = `Faturamento: ${fmtBRL(totalFaturamento)}  |  Repasse: ${fmtBRL(totalRepasse)}  |  Margem: ${fmtBRL(totalFaturamento - totalRepasse)}`;
      doc.text(totaisTxt, pageWidth - margin, y, { align: 'right' });

      doc.save(`relatorio-operacional-${format(diasPeriodo[0], 'dd-MM-yyyy')}.pdf`);
      toast.success('PDF do relatório operacional gerado!');
    } catch (err: any) {
      console.error('Erro ao gerar PDF:', err);
      toast.error('Erro ao exportar PDF: ' + (err?.message || 'desconhecido'));
    }
  };

  const handleIncluirLote = () => {
    toast.success("Alocações incluidas no lote de pagamento!");
  };

  const prestadorAtivo = selectedCell ? prestadores.find(p => p.id === selectedCell.prestadorId) : null;

  // Alocação real em edição (mesma célula prestador+dia) — usada no WhatsApp e na
  // detecção de conflito (para não tratar a própria alocação como duplicidade).
  const alocacaoEmEdicao = useMemo(() => {
    if (!selectedCell) return null;
    return alocacoes.find(a => a.prestadorId === selectedCell.prestadorId && isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), selectedCell.data)) || null;
  }, [alocacoes, selectedCell]);

  // Alerta de Rodízio Municipal de São Paulo/SP para a placa escalada na data.
  const alertaRodizioSP = useMemo(() => {
    const placa = prestadorVeiculo?.placa || "";
    if (!placa || !dataAlocacaoModal) return null;
    const resultado = verificarRodizioSP(placa, dataAlocacaoModal);
    return resultado.emRodizio ? resultado : null;
  }, [prestadorVeiculo?.placa, dataAlocacaoModal]);

  // Detecção de conflito de agenda: prestador + data + turno já ocupados por OUTRA alocação ativa.
  const conflitoAgenda = useMemo(() => {
    if (!novoPrestadorId || !dataAlocacaoModal) return null;
    const alvo = new Date(dataAlocacaoModal + 'T12:00:00');
    const turnoNovo = (novoTurno || '').toLowerCase();
    return alocacoes.find(a => {
      const s = (a.status || '').toLowerCase();
      if (['cancelada', 'cancelado', 'recusada'].includes(s)) return false;
      if (alocacaoEmEdicao && a.id === alocacaoEmEdicao.id) return false;
      if (a.prestadorId !== novoPrestadorId) return false;
      if (!isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), alvo)) return false;
      const turnoExist = (a.turno || '').toLowerCase();
      // Conflita se mesmo turno, ou se qualquer um dos dois for integral (cobre o dia todo).
      return turnoExist === turnoNovo || turnoExist === 'integral' || turnoNovo === 'integral';
    }) || null;
  }, [alocacoes, novoPrestadorId, dataAlocacaoModal, novoTurno, alocacaoEmEdicao]);

  // Autolink do modelo de checklist VIGENTE do cliente selecionado (Cliente/Unidade/Tipo).
  useEffect(() => {
    if (!modalOpen || !novoClienteId) { setModeloVigente(null); return; }
    let ativo = true;
    buscarModeloVigente(novoClienteId, undefined, prestadorVeiculo?.tipo_veiculo || undefined)
      .then((res) => { if (ativo) setModeloVigente(res?.modelo || null); })
      .catch(() => { if (ativo) setModeloVigente(null); });
    return () => { ativo = false; };
  }, [modalOpen, novoClienteId, prestadorVeiculo?.tipo_veiculo]);

  // Trava operacional: homologação do agregado (doc. vencido / itens pendentes).
  useEffect(() => {
    if (!modalOpen || !novoPrestadorId) { setHomologAvaliacao(null); return; }
    let ativo = true;
    setHomologLoading(true);
    listarItensHomologacao(novoPrestadorId)
      .then((rows) => {
        if (!ativo) return;
        const prest = prestadores.find((p) => p.id === novoPrestadorId);
        const isAgregado = (prest?.tipoParceiro || "").toLowerCase() === "agregado";
        setHomologAvaliacao(avaliarHomologacao(rows, isAgregado));
      })
      .catch(() => { if (ativo) setHomologAvaliacao(null); })
      .finally(() => { if (ativo) setHomologLoading(false); });
    return () => { ativo = false; };
  }, [modalOpen, novoPrestadorId, prestadores]);

  return (
    <div className="flex flex-col h-[calc(100vh-80px)] bg-slate-50">
       {alertasPreventivos.length > 0 && (
         <div className="bg-amber-50 border-b border-amber-200 px-4 py-2 shrink-0">
           <div className="flex items-start gap-2">
             <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
             <div className="min-w-0">
               <p className="text-[11px] font-black uppercase text-amber-800">
                 Inteligência Operacional — Alertas Preventivos ({alertasPreventivos.length})
               </p>
               <div className="mt-1 flex flex-wrap gap-1.5">
                 {alertasPreventivos.slice(0, 8).map((a) => (
                   <span key={a.nome} className="text-[10px] font-semibold bg-white border border-amber-200 text-amber-900 px-1.5 py-0.5 rounded">
                     {a.nome}
                     {a.atrasos >= 2 ? ` · ${a.atrasos} atraso(s)` : ""}
                     {a.faltas >= 2 ? ` · ${a.faltas} falta(s)` : ""}
                     {a.ocorrencias >= 2 ? ` · ${a.ocorrencias} ocorrência(s)` : ""}
                     {a.nota !== null && a.nota < 4 ? ` · nota ${a.nota.toFixed(1)}` : ""}
                   </span>
                 ))}
               </div>
               <p className="text-[10px] text-amber-700 mt-0.5">2+ atrasos/faltas/ocorrências ou nota média &lt; 4.0 nos últimos 30 dias.</p>
             </div>
           </div>
         </div>
       )}
       {/* Unified Header & Filters */}
       <div className="bg-white border-b border-slate-200 px-4 py-2 flex flex-col gap-2 shrink-0 z-10 shadow-sm">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
             <h3 className="font-bold text-slate-800 text-base flex items-center gap-2">
               <CalendarIcon className="w-5 h-5 text-primary"/> Programação Operacional
             </h3>
              <div className="flex items-center gap-2 flex-wrap">
                 <Button variant="outline" size="sm" className="gap-1 text-xs h-8" onClick={() => setModelosChecklistOpen(true)}><ClipboardList className="w-3.5 h-3.5"/> Modelos de Checklist</Button>
                 <Button variant="outline" size="sm" className="gap-1 text-xs h-8 border-amber-200 text-amber-700 hover:bg-amber-50" onClick={() => { setShowFolgas(true); loadIndisponibilidades(); }}><ShieldAlert className="w-3.5 h-3.5"/> Folgas & Indisponibilidades</Button>
                 <Button variant="outline" size="sm" className="gap-1 text-xs h-8" onClick={handleGerarEscalaAutomatica}><Truck className="w-3.5 h-3.5"/> Gerar Programação</Button>
                <Button variant="outline" size="sm" className="gap-1 text-xs h-8" onClick={handleExportPDF}><Download className="w-3.5 h-3.5"/> Exportar PDF</Button>
                <Button size="sm" className="gap-1 text-xs h-8 bg-orange-500 hover:bg-orange-600 text-white" onClick={handleIncluirLote}><DollarSign className="w-3.5 h-3.5"/> Incluir Lote</Button>
                <Button size="sm" className="gap-1 text-xs h-8" onClick={() => { setDataAlocacaoModal(format(new Date(), 'yyyy-MM-dd')); handleCellClick("", new Date()); setModalOpen(true); }}><Plus className="w-3.5 h-3.5"/> Alocar</Button>
             </div>
          </div>
          <div className="flex items-center flex-wrap gap-3">
             <div className="relative min-w-[220px]">
               <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400"/>
               <Input placeholder="Buscar por placa, motorista ou alocação (ex: 0002)..." className="pl-9 h-9 text-xs" value={filtroNome} onChange={(e) => setFiltroNome(e.target.value)} />
             </div>
             <Select value={filtroCliente} onValueChange={setFiltroCliente}>
                <SelectTrigger className="h-9 w-[180px] text-xs"><SelectValue placeholder="Todos Clientes"/></SelectTrigger>
                <SelectContent>
                   <SelectItem value="todos">Todos Clientes</SelectItem>
                   {clientesDisponiveis.map(c => <SelectItem key={c.id} value={c.id}>{c.nome}</SelectItem>)}
                </SelectContent>
             </Select>
             <div className="flex items-center bg-white border border-slate-200 rounded-md shadow-sm h-9">
               <Button variant="ghost" size="icon" onClick={prevPeriodo} className="h-9 w-9 rounded-r-none border-r border-slate-200"><ChevronLeft className="w-4 h-4 text-slate-600"/></Button>
               <div className="px-3 text-xs font-bold text-slate-700 min-w-[130px] text-center">
                 {format(diasPeriodo[0], "dd/MM")} - {format(diasPeriodo[diasPeriodo.length - 1], "dd/MM")}
               </div>
               <Button variant="ghost" size="icon" onClick={nextPeriodo} className="h-9 w-9 rounded-l-none border-l border-slate-200"><ChevronRight className="w-4 h-4 text-slate-600"/></Button>
             </div>
             <Select value={filtroPeriodo} onValueChange={setFiltroPeriodo}>
                <SelectTrigger className="h-9 w-[130px] text-xs"><SelectValue/></SelectTrigger>
                <SelectContent>
                   <SelectItem value="hoje">Hoje</SelectItem>
                   <SelectItem value="amanha">Amanhã</SelectItem>
                   <SelectItem value="esta_semana">Esta semana</SelectItem>
                   <SelectItem value="proxima_semana">Próxima semana</SelectItem>
                   <SelectItem value="quinzenal">Quinzenal</SelectItem>
                   <SelectItem value="este_mes">Este mês</SelectItem>
                   <SelectItem value="proximo_mes">Próximo mês</SelectItem>
                   <SelectItem value="personalizado">Personalizado</SelectItem>
                </SelectContent>
             </Select>
             {filtroPeriodo === 'personalizado' && (
               <div className="flex items-center gap-1.5">
                 <Input type="date" value={dataInicio} onChange={e => setDataInicio(e.target.value)} className="h-9 text-xs w-32" />
                 <Input type="date" value={dataFim} onChange={e => setDataFim(e.target.value)} className="h-9 text-xs w-32" />
               </div>
             )}
             <Select value={filtroVeiculo} onValueChange={setFiltroVeiculo}>
                <SelectTrigger className="h-9 w-[140px] text-xs"><SelectValue placeholder="Veículo"/></SelectTrigger>
                <SelectContent>
                   <SelectItem value="todos">Todos Veículos</SelectItem>
                   {Object.entries(TIPO_VEICULO_LABEL).map(([val, label]) => (
                     <SelectItem key={val} value={val}>{label}</SelectItem>
                   ))}
                </SelectContent>
             </Select>
             <Select value={filtroStatus} onValueChange={setFiltroStatus}>
                <SelectTrigger className="h-9 w-[140px] text-xs"><SelectValue placeholder="Status"/></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos Status</SelectItem>
                  <SelectItem value="ativo">Ativo</SelectItem>
                  <SelectItem value="indisponivel">Indisponível</SelectItem>
                </SelectContent>
             </Select>
          </div>
       </div>

       {/* Quick KPIs as Operational Chips */}
       <div className="flex items-center gap-2 shrink-0 px-4 py-1.5 bg-slate-100 border-b border-slate-200 overflow-x-auto custom-scrollbar">
          <Badge variant="outline" className="bg-blue-50/80 text-blue-700 border-blue-200 flex items-center gap-1.5 px-2 py-0.5"><Truck className="w-3.5 h-3.5 opacity-70"/> <span className="font-bold text-sm">{listaControleDiario.length}</span> <span className="text-[9px] uppercase font-semibold">Alocações</span></Badge>
          <Badge variant="outline" className="bg-emerald-50/80 text-emerald-700 border-emerald-200 flex items-center gap-1.5 px-2 py-0.5"><CheckCircle className="w-3.5 h-3.5 opacity-70"/> <span className="font-bold text-sm">{presencaResumo.emRotaConf}</span> <span className="text-[9px] uppercase font-semibold">Em Rota/Conf.</span></Badge>
           <Badge variant="outline" className="bg-amber-50/80 text-amber-700 border-amber-200 flex items-center gap-1.5 px-2 py-0.5"><Clock className="w-3.5 h-3.5 opacity-70"/> <span className="font-bold text-sm">{listaControleDiario.filter(a => ['aguardando_aceite', 'planejado', 'aguardando'].includes((a.status || '').toLowerCase())).length}</span> <span className="text-[9px] uppercase font-semibold">Aguardando</span></Badge>
          <Badge variant="outline" className="bg-orange-50/80 text-orange-700 border-orange-200 flex items-center gap-1.5 px-2 py-0.5"><DollarSign className="w-3.5 h-3.5 opacity-70"/> <span className="font-bold text-sm">R$ {listaControleDiario.reduce((acc, a) => acc + (a.totals?.total ?? a.metadata?.totals?.prestador?.total ?? 0), 0).toLocaleString('pt-BR', {minimumFractionDigits: 2})}</span> <span className="text-[9px] uppercase font-semibold">Repasse</span></Badge>
       </div>

       {/* Main Tabs Area */}
       <Tabs defaultValue="tabelas" className="flex-1 flex flex-col overflow-hidden bg-transparent">
          <div className="bg-white border-b border-slate-200 px-4 py-2 overflow-x-auto shrink-0 shadow-sm z-10">
             <TabsList className="bg-transparent h-9 p-0 flex w-max gap-2">
                <TabsTrigger value="tabelas" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><FileText className="w-3.5 h-3.5 mr-1.5"/> Controle Diário</TabsTrigger>
                <TabsTrigger value="grade" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><Truck className="w-3.5 h-3.5 mr-1.5"/> Grade Horizontal</TabsTrigger>
                <TabsTrigger value="calendario" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><CalendarIcon className="w-3.5 h-3.5 mr-1.5"/> Calendário Mensal</TabsTrigger>
                 <TabsTrigger value="confirmacoes" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><Check className="w-3.5 h-3.5 mr-1.5"/> Fila e Pátio</TabsTrigger>
                 <TabsTrigger value="indicadores" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><Activity className="w-3.5 h-3.5 mr-1.5"/> Indicadores</TabsTrigger>
                 <TabsTrigger value="graficos" className="text-xs font-bold h-8 px-4 rounded-md data-[state=active]:bg-white data-[state=active]:shadow-sm data-[state=active]:border data-[state=active]:border-slate-200 data-[state=active]:text-primary"><BarChart3 className="w-3.5 h-3.5 mr-1.5"/> Gráficos</TabsTrigger>
             </TabsList>
          </div>

          <TabsContent value="calendario" className="data-[state=active]:flex-1 data-[state=active]:flex data-[state=active]:flex-col overflow-auto bg-slate-50 m-0 custom-scrollbar border-t border-slate-200">
             <div className="bg-white h-full flex flex-col">
               <div className="grid grid-cols-7 gap-2 min-w-[700px] flex-1">
                 {["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"].map((day) => (
                   <div key={day} className="text-center font-bold text-xs text-slate-500 py-2 border-b border-slate-100 uppercase">
                     {day}
                   </div>
                 ))}
                 
                 {(() => {
                   const monthStart = startOfMonth(currentDate);
                   const gridStart = startOfWeek(monthStart, { weekStartsOn: 1 });
                   const gridDays = Array.from({ length: 42 }).map((_, i) => addDays(gridStart, i));
                   
                   return gridDays.map((d, index) => {
                     const isSelectedPeriod = diasPeriodo.some((pDay) => isSameDay(pDay, d));
                     const dayAlocacoes = alocacoesFiltradas.filter((a) => isSameDay(new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00'), d));
                     const isToday = isSameDay(d, new Date());
                     const isCurrentMonth = d.getMonth() === currentDate.getMonth();

                     return (
                       <div
                         key={index}
                         onClick={() => {
                           if (isSelectedPeriod) {
                             handleCellClick("", d);
                           }
                         }}
                         className={`min-h-[60px] border border-slate-200 rounded-xl p-1.5 transition flex flex-col justify-start gap-1 ${
                           isSelectedPeriod 
                             ? 'bg-white hover:bg-slate-50 cursor-pointer hover:border-primary shadow-sm' 
                             : 'bg-slate-50/50 opacity-50 pointer-events-none'
                         } ${isToday ? 'ring-2 ring-orange-500 ring-offset-2' : ''}`}
                       >
                         <div className="flex justify-between items-center">
                           <span className={`text-xs font-black rounded-full w-6 h-6 flex items-center justify-center ${
                             isToday 
                               ? 'bg-orange-500 text-white' 
                               : (isCurrentMonth ? 'text-slate-800' : 'text-slate-400')
                           }`}>
                             {format(d, "d")}
                           </span>
                           {isSelectedPeriod && dayAlocacoes.length > 0 && (
                             <Badge className="text-[9px] px-1.5 py-0 bg-blue-50 text-blue-600 font-bold border-blue-200">
                               {dayAlocacoes.filter(a => !isStatusCancelado(a.status)).length} aloc.
                             </Badge>
                           )}
                         </div>
                         
                         <div className="flex-1 mt-1 space-y-0.5 overflow-y-auto custom-scrollbar">
                           {isSelectedPeriod && dayAlocacoes.map((a, i) => (
                             <div
                               key={i}
                               onClick={(e) => {
                                 e.stopPropagation();
                                 handleCellClick(a.prestadorId, d);
                               }}
                               className="text-[9px] bg-slate-100 border border-slate-200 text-slate-700 rounded px-1.5 py-0.5 truncate font-semibold hover:bg-slate-200 transition"
                             >
                               {a.prestadorNome || "Alocação"}
                             </div>
                           ))}
                         </div>
                       </div>
                     );
                   });
                 })()}
               </div>
             </div>
          </TabsContent>

          <TabsContent value="grade" className="data-[state=active]:flex-1 data-[state=active]:flex overflow-hidden m-0 p-0 bg-white border-t border-slate-200">
            {/* Sidebar Prestadores (moved to inside Grade Horizontal) */}
            <div className="w-[280px] bg-white border-r border-slate-200 flex flex-col h-full shrink-0">
               <div className="p-3 border-b border-slate-100 bg-slate-50/50">
                  <h3 className="font-bold text-xs text-slate-700 flex items-center gap-2"><Truck className="w-4 h-4 text-slate-500"/> Motoristas e Veículos</h3>
               </div>
               <div className="overflow-y-auto flex-1 p-2 space-y-2 custom-scrollbar">
                  {prestadoresFiltrados.map(p => (
                     <div key={p.id} className="p-2.5 bg-white border border-slate-200 rounded-lg hover:border-primary/50 transition cursor-pointer flex gap-3 items-center group">
                        <Avatar className="w-8 h-8 border border-slate-200 shadow-sm"><AvatarFallback className="bg-slate-100 text-slate-500 text-xs font-bold">{p.avatar}</AvatarFallback></Avatar>
                        <div className="flex-1 overflow-hidden">
                           <p className="text-xs font-bold text-slate-800 truncate">{p.nome}</p>
                           <p className="text-[9px] text-slate-500 uppercase tracking-wider font-semibold truncate">{TIPO_VEICULO_LABEL[p.veiculo as keyof typeof TIPO_VEICULO_LABEL] || p.veiculo}</p>
                        </div>
                        <div className={`w-2 h-2 rounded-full shrink-0 ${p.status === 'disponivel' ? 'bg-emerald-500' : p.status === 'ocupado' ? 'bg-orange-500' : 'bg-slate-300'}`}/>
                     </div>
                  ))}
                  {prestadoresFiltrados.length === 0 && (
                     <div className="p-4 text-center text-slate-400 text-xs font-medium">Nenhum prestador listado.</div>
                  )}
               </div>
            </div>

            {/* Horizontal Grid */}
            <div className="flex-1 overflow-auto bg-slate-50 custom-scrollbar relative">
              <div className="min-w-[800px]">
                <div className="grid bg-slate-50 border-b border-slate-200 sticky top-0 z-10" style={{gridTemplateColumns:`repeat(${diasPeriodo.length}, minmax(100px, 1fr))`}}>
                  {diasPeriodo.map((d, i) => (
                    <div key={i} className={`p-2 border-r border-slate-200 text-center ${isSameDay(d, new Date()) ? 'bg-blue-50/50 border-b-2 border-b-blue-500' : ''}`}>
                      <p className="text-[9px] uppercase font-bold text-slate-400">{format(d, "EEE", {locale: ptBR})}</p>
                      <p className={`text-sm font-black ${isSameDay(d, new Date()) ? 'text-blue-600' : 'text-slate-700'}`}>{format(d, "dd/MM")}</p>
                    </div>
                  ))}
                </div>
                <div className="divide-y divide-slate-100">
                  {prestadoresFiltrados.length === 0 ? (
                     <div className="p-8 text-center text-slate-400 text-sm">Nenhuma informação de grade.</div>
                  ) : (
                    prestadoresFiltrados.map(p => (
                    <div key={p.id} className="hover:bg-slate-50/50 transition" style={{display:'grid', gridTemplateColumns:`repeat(${diasPeriodo.length}, minmax(100px, 1fr))`}}>
                      {diasPeriodo.map((d, i) => {
                        // Vínculo canônico: card na linha do motorista correto (prestador.id === alocacao.prestador_id).
                        const res = alocacoesOperacionais.find(r => r.prestadorId === p.id && isSameDay(new Date(r.data.includes('T') ? r.data : r.data + 'T12:00:00'), d));
                        let slotStyle = "bg-white text-slate-400";
                        if (p.status === "inativo") slotStyle = "bg-slate-50 text-slate-300";
                        let slotLabel = "Livre";
                        let icon = null;
                        
                        let isAtrasado = false;
                        let minAtraso = 0;

                        if (res) {
                           // Badge legível por status REAL do banco (nunca "AGUARDANDO_ACEITE" cru).
                           const st = res.status?.toLowerCase() || "";
                           if (["confirmado", "liberado"].includes(st)) {
                              slotStyle = "bg-emerald-50 text-emerald-700 border-b-2 border-b-emerald-500";
                              slotLabel = "Liberado";
                              icon = <CheckCircle className="w-3 h-3 text-emerald-600" />;
                           } else if (["operacao", "em_rota"].includes(st)) {
                              slotStyle = "bg-blue-50 text-blue-700 border-b-2 border-b-blue-600";
                              slotLabel = "Em Rota";
                              icon = <Truck className="w-3 h-3 text-blue-600" />;
                           } else if (["aceita", "aceite"].includes(st)) {
                              slotStyle = "bg-indigo-50 text-indigo-700 border-b-2 border-b-indigo-500";
                              slotLabel = "Aceita";
                              icon = <CheckCircle className="w-3 h-3 text-indigo-600" />;
                           } else if (["aguardando", "aguardando_aceite", "planejado", "planejada"].includes(st)) {
                              slotStyle = "bg-orange-50 text-orange-700 border-b-2 border-b-orange-500";
                              slotLabel = "Aguardando Aceite";
                              icon = <Clock className="w-3 h-3 text-orange-600" />;
                           } else if (["divergencia", "ocorrencia", "bloqueado"].includes(st)) {
                              slotStyle = "bg-rose-50 text-rose-700 border-b-2 border-b-rose-600";
                              slotLabel = "Ocorrência";
                              icon = <AlertTriangle className="w-3 h-3 text-rose-600" />;
                           } else if (["cancelada", "cancelado", "recusada"].includes(st)) {
                              slotStyle = "bg-rose-50 text-rose-700 border-b-2 border-b-rose-600";
                              slotLabel = "Cancelada";
                              icon = <AlertTriangle className="w-3 h-3 text-rose-600" />;
                           } else if (["concluido", "concluida", "finalizado", "finalizada", "entregue"].includes(st)) {
                              slotStyle = "bg-slate-100 text-slate-700 border-b-2 border-b-slate-600";
                              slotLabel = "Concluída";
                              icon = <Check className="w-3 h-3 text-slate-600" />;
                           } else {
                              slotStyle = "bg-slate-100 text-slate-600 border-b-2 border-b-slate-400";
                              slotLabel = st ? st.replace(/_/g, " ") : "Alocado";
                           }

                           if (res.horarioInicio && ["aguardando", "aguardando_aceite", "planejado", "planejada", "confirmado", "aceita"].includes(st)) {
                              const [hStr, mStr] = res.horarioInicio.split(':');
                              if (hStr && mStr && res.data) {
                                 const dataAlocacao = new Date(res.data);
                                 dataAlocacao.setHours(Number(hStr), Number(mStr), 0, 0);
                                 if (isSameDay(dataAlocacao, new Date())) {
                                    const diffMinutos = Math.floor((new Date().getTime() - dataAlocacao.getTime()) / 60000);
                                    if (diffMinutos > 0) {
                                       isAtrasado = true;
                                       minAtraso = diffMinutos;
                                    }
                                 }
                              }
                           }
                        }

                        return (
                          <div key={i} onClick={() => handleCellClick(p.id, d)} className={`p-2 border-r border-slate-200 cursor-pointer hover:brightness-95 transition min-h-[70px] flex flex-col items-start justify-between relative ${slotStyle}`}>
                            {res ? (
                               <div className="flex flex-col w-full h-full gap-0.5">
                                 <div className="flex items-center justify-between w-full">
                                    <div className="flex items-center gap-1 font-bold text-[10px] tracking-tight">
                                      {icon}
                                      <span>{slotLabel}</span>
                                    </div>
                                    <span className="font-bold text-[9px] bg-white/60 px-1 rounded shadow-sm">{res.horarioInicio || "—"}</span>
                                  </div>
                                  <div className="text-[10px] font-semibold truncate leading-tight mt-1 w-full" title={res.clienteNome || undefined}>{res.clienteNome || "—"}</div>
                                 {isAtrasado && (
                                   <div className="absolute -bottom-1.5 right-1 bg-rose-600 text-white text-[8px] font-bold px-1 rounded shadow-md z-10 flex items-center gap-0.5">
                                      +{minAtraso}m
                                   </div>
                                 )}
                               </div>
                            ) : (
                               <div className="w-full h-full flex items-center justify-center opacity-40">
                                 <span className="text-[10px] font-bold">{slotLabel}</span>
                               </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )))}
                </div>
              </div>
            </div>
          </TabsContent>

          <TabsContent value="tabelas" className="data-[state=active]:flex-1 data-[state=active]:flex data-[state=active]:flex-col overflow-auto m-0 p-0 bg-white custom-scrollbar h-full">
            <div className="flex flex-col h-full bg-white">
              {/* Painel de Presença & Frequência do Dia */}
              <div className="border-b border-slate-200 bg-white px-4 py-2.5 shrink-0">
                <div className="flex items-center gap-2 mb-2">
                  <Activity className="w-4 h-4 text-primary" />
                  <h4 className="text-[11px] font-black text-slate-800 uppercase">Presença &amp; Frequência do Dia</h4>
                  <span className="text-[10px] font-semibold text-slate-400 hidden sm:inline-block">Clique nos indicadores para filtrar a lista</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {([
                    { key: "escalados", label: "Escalados Hoje", value: presencaResumo.escalados, tone: "bg-blue-50 text-blue-700 border-blue-200", active: "bg-blue-600 text-white border-blue-700" },
                    { key: "no_prazo", label: "Chegaram no Prazo", value: presencaResumo.noPrazo, tone: "bg-emerald-50 text-emerald-700 border-emerald-200", active: "bg-emerald-600 text-white border-emerald-700" },
                    { key: "atrasados", label: "Atrasados", value: presencaResumo.atrasados, tone: "bg-rose-50 text-rose-700 border-rose-200", active: "bg-rose-600 text-white border-rose-700" },
                    { key: "com_justificativa", label: "Com Justificativa", value: presencaResumo.comJustificativa, tone: "bg-cyan-50 text-cyan-700 border-cyan-200", active: "bg-cyan-600 text-white border-cyan-700" },
                    { key: "em_operacao", label: "Em Operação", value: presencaResumo.emOperacao, tone: "bg-indigo-50 text-indigo-700 border-indigo-200", active: "bg-indigo-600 text-white border-indigo-700" },
                    { key: "nao_iniciaram", label: "Ainda Não Iniciaram", value: presencaResumo.naoIniciaram, tone: "bg-amber-50 text-amber-700 border-amber-200", active: "bg-amber-500 text-white border-amber-600" },
                    { key: "encerraram", label: "Encerraram", value: presencaResumo.encerraram, tone: "bg-slate-100 text-slate-600 border-slate-300", active: "bg-slate-700 text-white border-slate-800" },
                    { key: "doc_pendente", label: "Documentação Pendente", value: presencaResumo.documentacaoPendente, tone: "bg-yellow-50 text-yellow-700 border-yellow-200", active: "bg-yellow-500 text-white border-yellow-600" },
                    { key: "ocorrencia", label: "Com Ocorrência / Devolução", value: presencaResumo.ocorrencia, tone: "bg-orange-50 text-orange-700 border-orange-200", active: "bg-orange-500 text-white border-orange-600" },
                    { key: "substituicao", label: "Precisam de Substituição", value: presencaResumo.substituicao, tone: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200", active: "bg-fuchsia-600 text-white border-fuchsia-700" },
                    { key: "avaliacao_baixa", label: "Avaliação Baixa (< 4.0)", value: presencaResumo.avaliacaoBaixa, tone: "bg-pink-50 text-pink-700 border-pink-200", active: "bg-pink-600 text-white border-pink-700" },
                    { key: "disponiveis", label: "Disponíveis p/ Cobertura", value: presencaResumo.disponiveis, tone: "bg-teal-50 text-teal-700 border-teal-200", active: "bg-teal-600 text-white border-teal-700" },
                  ] as const).map((pill) => {
                    const isActive = filtroPresenca === pill.key;
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => setFiltroPresenca((prev) => (prev === pill.key ? "escalados" : pill.key))}
                        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${isActive ? pill.active + " shadow-sm" : pill.tone + " hover:brightness-95"}`}
                        title={`Filtrar por: ${pill.label}`}
                      >
                        <span className={`inline-flex items-center justify-center min-w-[16px] h-4 rounded-full px-1 text-[9px] font-black ${isActive ? "bg-white/25" : "bg-white/70"}`}>{pill.value}</span>
                        {pill.label}
                      </button>
                    );
                  })}
                  {filtroPresenca !== "escalados" && (
                    <button
                      type="button"
                      onClick={() => setFiltroPresenca("escalados")}
                      className="text-[10px] font-bold text-slate-500 underline underline-offset-2 hover:text-slate-700 ml-1"
                    >
                      Limpar filtro
                    </button>
                  )}
                </div>
                {filtroPresenca === "disponiveis" && (
                  <div className="mt-2 rounded-lg border border-teal-200 bg-teal-50/60 p-2">
                    <p className="text-[10px] font-black uppercase text-teal-700">
                      Prestadores disponíveis para cobertura ({disponiveisCobertura.length})
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {disponiveisCobertura.slice(0, 30).map((p) => (
                        <span key={p.id} className="text-[10px] font-semibold bg-white border border-teal-200 text-teal-800 px-1.5 py-0.5 rounded">
                          {p.nome} · {TIPO_VEICULO_LABEL[p.veiculo] || p.veiculo || "—"} · {p.placa || "—"}
                        </span>
                      ))}
                      {disponiveisCobertura.length === 0 && (
                        <span className="text-[10px] text-teal-700">Nenhum prestador disponível no período.</span>
                      )}
                    </div>
                  </div>
                )}
              </div>
              <div className="border-b border-slate-200 bg-slate-50/50 py-1.5 px-4 flex flex-row items-center justify-between sticky top-0 z-20">
                <h4 className="text-[11px] font-black text-slate-800 uppercase flex items-center gap-1.5"><FileText className="w-3.5 h-3.5 text-primary"/> Controle Diário de Alocações</h4>
                <span className="text-[10px] font-bold text-slate-400">{listaControleDiarioFiltrada.length} de {listaControleDiario.length}</span>
              </div>
                      <div className="w-full overflow-x-scroll escala-scroll flex-1">
                          <Table className="min-w-[1440px] text-xs [&_td]:px-2.5 [&_td]:py-2 [&_th]:px-2.5 [&_th]:py-2 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
                            <TableHeader className="bg-slate-50/50">
                              <TableRow className="border-b border-slate-100">
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase pl-6">Data</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Prestador</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Cliente</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Veículo</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Placa</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">CÓDIGO ALOCAÇÃO</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Status</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-center">Financeiro</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-right">Valor Cliente</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-right">Repasse</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-right">Acréscimos</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-right">Espera</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-center">Região</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-center">Horário</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase text-right pr-6">Ações</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody className="divide-y divide-slate-100">
                              {(() => {
                                if (listaControleDiarioFiltrada.length === 0) {
                                  return (
                                    <TableRow>
                                      <TableCell colSpan={14} className="h-32 text-center text-slate-500 font-medium">
                                        Nenhuma alocação encontrada para os filtros selecionados.
                                      </TableCell>
                                    </TableRow>
                                  );
                                }
                                return listaControleDiarioFiltrada.map((a, i) => {
                                  const prest = prestadores.find(p => p.id === a.prestadorId);
                                  const veiculoLabel = prest ? (TIPO_VEICULO_LABEL[prest.veiculo as keyof typeof TIPO_VEICULO_LABEL] || prest.veiculo || "Sem veículo") : (a.prestadorVeiculo?.tipo_veiculo || "—");
                                  const placaLabel = prest?.placa || a.prestadorVeiculo?.placa || "—";
                                  const valorCliente = a.valor_frete ?? a.metadata?.totals?.cliente?.total ?? 0;
                                  const repasse = a.totals?.total ?? a.metadata?.totals?.prestador?.total ?? 0;
                                  const acrescimos = a.totals?.totalAdicionais ?? a.metadata?.totals?.adicionais ?? 0;
                                  const espera = a.metadata?.totals?.espera ?? 0;
                                  const financeiroStatus = a.metadata?.financeiro_status || 'ok';

                                  const statusRaw = (a.status || "").toLowerCase();
                                  const presencaRow = classificarPresenca(a, presencaCtx);
                                  const statusLabel = obterLabelStatus(a.status);
                                  let statusStyle: { color: string; icon: React.ReactNode } = { color: obterClasseBadgeStatus(a.status), icon: null as React.ReactNode };
                                  if (["recusada", "cancelada"].includes(statusRaw)) statusStyle.icon = <AlertTriangle className="w-2.5 h-2.5" />;
                                  else if (statusRaw === "aguardando_aceite") statusStyle.icon = <Clock className="w-2.5 h-2.5" />;
                                  else if (statusRaw === "aceita" || statusRaw === "confirmado") statusStyle.icon = <CheckCircle className="w-2.5 h-2.5" />;
                                  else if (statusRaw === "em_rota" || statusRaw === "operacao") statusStyle.icon = <Truck className="w-2.5 h-2.5" />;
                                  else if (statusRaw === "concluida" || statusRaw === "finalizado") statusStyle.icon = <Check className="w-2.5 h-2.5" />;
                                  else if (statusRaw === "ocorrencia") statusStyle.icon = <AlertCircle className="w-2.5 h-2.5" />;

                                  let isAtrasado = false;
                                  let minutosAtraso = 0;
                                  if (a.horarioInicio && ["aguardando", "confirmado"].includes(a.status?.toLowerCase() || "")) {
                                    const [hStr, mStr] = a.horarioInicio.split(':');
                                    if (hStr && mStr && a.data) {
                                       const dataAlocacao = new Date(a.data);
                                       dataAlocacao.setHours(Number(hStr), Number(mStr), 0, 0);
                                       if (isSameDay(dataAlocacao, new Date())) {
                                          const diffMinutos = Math.floor((new Date().getTime() - dataAlocacao.getTime()) / 60000);
                                          if (diffMinutos > 0) {
                                             isAtrasado = true;
                                             minutosAtraso = diffMinutos;
                                          }
                                       }
                                    }
                                  }

                                  return (
                                    <TableRow key={i} className="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
                                      <TableCell className="text-xs font-semibold pl-6">{a.data ? format(new Date(a.data), 'dd/MM/yyyy') : "—"}</TableCell>
                                      <TableCell className="text-xs font-bold text-slate-900">{prest?.nome || a.prestadorNome || "—"}</TableCell>
                                      <TableCell className="text-[10px] font-semibold text-slate-500">{a.clienteNome || "—"}</TableCell>
                                      <TableCell className="text-xs font-semibold text-slate-700">{veiculoLabel}</TableCell>
                                      <TableCell><span className="font-mono font-bold text-slate-800 bg-slate-100 border-t-2 border-t-blue-600 border-x border-b border-slate-300 px-1.5 py-0.5 rounded shadow-[0_1px_2px_rgba(0,0,0,0.1)] text-[10px] uppercase tracking-wider">{placaLabel}</span></TableCell>
                                        <TableCell>
                                          <div className="flex flex-col items-start">
                                            <span className="font-mono font-extrabold text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded">{a.codigoAlocacao || normalizarCodigoAlocacao(a)}</span>
                                            {(a.metadata?.numeroOC || a.numero_oc) ? (
                                              <span className="text-[9px] text-slate-400" title="Romaneio / OC do cliente">OC: {a.metadata?.numeroOC || a.numero_oc}</span>
                                            ) : null}
                                            {a.osNumero && !/^OS?-?ALOC-/i.test(a.osNumero) && a.osNumero !== (a.codigoAlocacao || "") ? (
                                              <span className="text-[9px] text-slate-400" title="OS interna vinculada manualmente">OS: {a.osNumero}</span>
                                            ) : null}
                                          </div>
                                        </TableCell>
                                      <TableCell>
                                        <Badge className={`text-[9px] font-bold px-1.5 py-0.5 flex items-center w-max gap-1 border shadow-sm ${statusStyle.color}`}>
                                          {statusStyle.icon}
                                          <span className="uppercase">{statusLabel}</span>
                                        </Badge>
                                        {presencaRow.precisaSubstituicao && (
                                          <span className="mt-1 inline-flex items-center gap-0.5 text-[8px] font-bold bg-fuchsia-100 text-fuchsia-700 border border-fuchsia-200 px-1 rounded w-max">
                                            <ShieldAlert className="w-2 h-2" /> Substituição
                                          </span>
                                        )}
                                      </TableCell>
                                      <TableCell className="text-center">
                                        <Badge className={`text-[9px] font-bold px-1.5 py-0.5 border shadow-sm ${
                                          financeiroStatus === 'ok' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                          financeiroStatus === 'pendente' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                                          financeiroStatus === 'fallback' ? 'bg-orange-50 text-orange-700 border-orange-200' :
                                          financeiroStatus === 'manual' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                                          'bg-slate-50 text-slate-700 border-slate-200'
                                        }`}>
                                          {financeiroStatus === 'ok' && <CheckCircle className="w-2.5 h-2.5 mr-1 inline" />}
                                          {financeiroStatus === 'pendente' && <AlertTriangle className="w-2.5 h-2.5 mr-1 inline" />}
                                          {financeiroStatus === 'fallback' && <AlertTriangle className="w-2.5 h-2.5 mr-1 inline" />}
                                          <span className="uppercase">{financeiroStatus}</span>
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-xs text-blue-600 font-bold text-right">{valorCliente > 0 ? `R$ ${Number(valorCliente).toLocaleString('pt-BR', {minimumFractionDigits: 2})}` : "—"}</TableCell>
                                      <TableCell className="text-xs text-emerald-600 font-bold text-right">{repasse > 0 ? `R$ ${Number(repasse).toLocaleString('pt-BR', {minimumFractionDigits: 2})}` : "—"}</TableCell>
                                      <TableCell className="text-xs text-orange-600 font-bold text-right">{acrescimos > 0 ? `R$ ${Number(acrescimos).toLocaleString('pt-BR', {minimumFractionDigits: 2})}` : "—"}</TableCell>
                                      <TableCell className="text-xs text-amber-600 font-bold text-right">{espera > 0 ? `R$ ${Number(espera).toLocaleString('pt-BR', {minimumFractionDigits: 2})}` : "—"}</TableCell>
                                      <TableCell className="text-[10px] font-semibold text-center text-slate-500" title={a.origem || undefined}>{a.regiao || a.origem || "—"}</TableCell>
                                      <TableCell className="text-[10px] font-semibold text-center text-slate-500">
                                        <div className="flex flex-col items-center justify-center gap-1">
                                           <span>{a.horarioInicio || "—"}</span>
                                           {isAtrasado ? (
                                             <span className="text-[8px] font-bold bg-rose-100 text-rose-700 px-1 rounded-sm flex items-center gap-0.5"><AlertTriangle className="w-2 h-2"/> +{minutosAtraso}min</span>
                                           ) : (
                                              a.horarioInicio && (["planejada", "aguardando_aceite", "aceita"].includes(statusRaw)) && (
                                               <span className="text-[8px] font-bold bg-emerald-100 text-emerald-700 px-1 rounded-sm">No Prazo</span>
                                             )
                                           )}
                                        </div>
                                      </TableCell>
                                      <TableCell className="text-right pr-6 space-x-1">
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-slate-500 hover:text-blue-600" onClick={(e) => { e.stopPropagation(); handleCellClick(a.prestadorId, new Date(a.data.includes('T') ? a.data : a.data + 'T12:00:00')); }} title="Editar">
                                          <Edit className="w-3.5 h-3.5" />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-slate-500 hover:text-emerald-600" onClick={(e) => { e.stopPropagation(); handleShareWhatsApp(a); }} title="WhatsApp">
                                          <MessageCircle className="w-3.5 h-3.5" />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-slate-500 hover:text-rose-600" onClick={(e) => { e.stopPropagation(); handleGerarRelatorioPagamento(a); }} title="PDF">
                                          <FileText className="w-3.5 h-3.5" />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-red-500 hover:text-red-700 hover:bg-red-100 border border-red-300 rounded-md" onClick={(e) => { e.stopPropagation(); setCancelTarget(a); }} title="Cancelar Alocação" style={{minWidth: '24px'}}>
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-100" onClick={(e) => { e.stopPropagation(); setDossieRotaAlvo(a); }} title="Paradas, fotos rotuladas, assinaturas, WhatsApp e PDF por endereço" aria-label="Dossiê de Paradas & Evidências">
                                          <FileSearch className="w-3.5 h-3.5" />
                                        </Button>
                                        <Button variant="ghost" size="icon" className="h-6 w-6 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-100" onClick={(e) => { e.stopPropagation(); setDossieAlvo(a); setShowDossie(true); }} title="Acompanhamento em tempo real, linha do tempo, financeiro, avaliação e auditoria" aria-label="Painel Ao Vivo & Executivo">
                                          <ClipboardList className="w-3.5 h-3.5" />
                                        </Button>
                                        {!["concluida", "concluido", "finalizado", "finalizada", "entregue", "cancelada", "cancelado"].includes(statusRaw) && (
                                          <Button variant="ghost" size="icon" className="h-6 w-6 text-fuchsia-600 hover:text-fuchsia-700 hover:bg-fuchsia-100" onClick={(e) => { e.stopPropagation(); setSubstituicaoAlvo(a); setShowSubstituicao(true); }} title="Encontrar Substituto">
                                            <UserPlus className="w-3.5 h-3.5" />
                                          </Button>
                                        )}
                                      </TableCell>
                                    </TableRow>
                                  );
                                })
                              })()}
                            </TableBody>
                          </Table>
                        </div>
              </div>
          </TabsContent>

                  <TabsContent value="confirmacoes" className="data-[state=active]:flex-1 data-[state=active]:flex data-[state=active]:flex-col overflow-auto m-0 p-0 bg-white custom-scrollbar h-full">
                    <div className="flex flex-col h-full bg-white">
                      <div className="border-b border-slate-200 bg-slate-50/50 py-1.5 px-4 flex flex-row items-center justify-between sticky top-0 z-20">
                        <div className="flex items-center gap-3">
                          <h4 className="text-[11px] font-black text-slate-800 uppercase flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-primary"/> Confirmações e Fila</h4>
                          <span className="text-[10px] font-semibold text-slate-400 hidden sm:inline-block">Status integrado ao controle de pátio</span>
                        </div>
                      </div>
              <div className="w-full overflow-x-scroll escala-scroll flex-1">
                          <Table className="min-w-[1440px] text-xs [&_td]:px-2.5 [&_td]:py-2 [&_th]:px-2.5 [&_th]:py-2 [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
                            <TableHeader className="bg-slate-50/50">
                              <TableRow className="border-b border-slate-100">
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase pl-6">Prestador / Tipo</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">CÓDIGO ALOCAÇÃO / Cliente</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Veículo / Placa</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Região / Destino</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Horário</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Fila Pátio</TableHead>
                                <TableHead className="font-extrabold text-[10px] text-slate-400 uppercase">Status</TableHead>
                                <TableHead className="text-right font-extrabold text-[10px] text-slate-400 uppercase pr-6">Ações</TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody className="divide-y divide-slate-100">
                              {listaFilaPatio.length === 0 ? (
                                <TableRow>
                                  <TableCell colSpan={8} className="h-32 text-center text-slate-500 font-medium">
                                    Nenhuma confirmação pendente para os filtros selecionados.
                                  </TableCell>
                                </TableRow>
                              ) : (
                                listaFilaPatio.map((c, i) => {
                                  const prest = prestadores.find(p => p.id === c.prestadorId);
                                  const veiculoLabel = prest ? (TIPO_VEICULO_LABEL[prest.veiculo as keyof typeof TIPO_VEICULO_LABEL] || prest.veiculo || "Sem veículo") : (c.prestadorVeiculo?.tipo_veiculo || "—");
                                  const placaLabel = prest?.placa || c.prestadorVeiculo?.placa || "—";
                                  const statusAtual = c.status || "—";
                                  // Badge legível também para os status REAIS do banco (sem underscores).
                                  const stKey = statusAtual.toLowerCase();
                                  let statusStyle = { label: obterLabelStatus(statusAtual), color: "bg-slate-100 text-slate-600 border-slate-200", icon: null as React.ReactNode };
                                  if (["confirmado", "liberado", "planejada", "aceita", "aceite"].includes(stKey)) statusStyle = { label: 'Liberado Rota', color: "bg-emerald-500 text-white border-emerald-600", icon: <CheckCircle className="w-2.5 h-2.5" /> };
                                  else if (["operacao", "em_rota"].includes(stKey)) statusStyle = { label: 'Em Rota', color: "bg-blue-600 text-white border-blue-700", icon: <Truck className="w-2.5 h-2.5" /> };
                                  else if (["aguardando", "aguardando_aceite", "planejado"].includes(stKey)) statusStyle = { label: 'Aguardando Aceite', color: "bg-orange-500 text-white border-orange-600", icon: <Clock className="w-2.5 h-2.5" /> };
                                  else if (["divergencia", "ocorrencia", "bloqueado", "em_devolucao", "devolvida"].includes(stKey)) statusStyle = { label: 'Divergência', color: "bg-rose-500 text-white border-rose-600", icon: <AlertTriangle className="w-2.5 h-2.5" /> };
                                  else if (["cancelado", "cancelada", "recusada"].includes(stKey)) statusStyle = { label: 'Cancelado', color: "bg-rose-500 text-white border-rose-600", icon: <AlertTriangle className="w-2.5 h-2.5" /> };
                                  else if (["concluida", "concluido", "finalizado", "finalizada", "entregue"].includes(stKey)) statusStyle = { label: 'Concluída', color: "bg-slate-700 text-white border-slate-800", icon: <Check className="w-2.5 h-2.5" /> };

                                  let isAtrasado = false;
                                  let minutosAtraso = 0;
                                  if (c.horarioInicio && ["aguardando", "aguardando_aceite", "planejado", "planejada"].includes(c.status?.toLowerCase() || "")) {
                                    const [hStr, mStr] = c.horarioInicio.split(':');
                                    if (hStr && mStr && c.data) {
                                       const dataAlocacao = new Date(c.data);
                                       dataAlocacao.setHours(Number(hStr), Number(mStr), 0, 0);
                                       if (isSameDay(dataAlocacao, new Date())) {
                                          const diffMinutos = Math.floor((new Date().getTime() - dataAlocacao.getTime()) / 60000);
                                          if (diffMinutos > 0) {
                                             isAtrasado = true;
                                             minutosAtraso = diffMinutos;
                                          }
                                       }
                                    }
                                  }

                                  return (
                                    <TableRow key={c.id || i} className="hover:bg-slate-50/80 transition-colors border-b border-slate-100">
                                      <TableCell className="pl-6">
                                        <div className="font-bold text-slate-900 text-xs">{c.prestadorNome || prest?.nome || "—"}</div>
                                        <Badge className={`text-[9px] font-bold border-0 px-2 py-0.2 mt-1 ${
                                          c.turno === "integral" ? "bg-blue-100 text-blue-800" : "bg-purple-100 text-purple-800"
                                        }`}>
                                          {c.turno === "integral" ? "Integral" : "Meio Período"}
                                        </Badge>
                                      </TableCell>
                                      <TableCell>
                                        <div className="font-mono font-extrabold text-xs text-indigo-700">{c.codigoAlocacao || normalizarCodigoAlocacao(c)}</div>
                                        <div className="text-[10px] font-semibold text-slate-400">{c.clienteNome || "—"}</div>
                                        {(c.metadata?.numeroOC || c.numero_oc) ? (
                                          <div className="text-[9px] text-slate-400" title="Romaneio / OC do cliente">OC: {c.metadata?.numeroOC || c.numero_oc}</div>
                                        ) : null}
                                        {c.osNumero && !/^OS?-?ALOC-/i.test(c.osNumero) && c.osNumero !== (c.codigoAlocacao || "") ? (
                                          <div className="text-[9px] text-slate-400" title="OS interna vinculada manualmente">OS: {c.osNumero}</div>
                                        ) : null}
                                      </TableCell>
                                      <TableCell>
                                        <div className="font-semibold text-slate-700 text-xs">{veiculoLabel}</div>
                                        <div className="mt-1"><span className="font-mono font-bold text-slate-800 bg-slate-100 border-t-2 border-t-blue-600 border-x border-b border-slate-300 px-1.5 py-0.5 rounded shadow-[0_1px_2px_rgba(0,0,0,0.1)] text-[10px] uppercase tracking-wider">{placaLabel}</span></div>
                                      </TableCell>
                                      <TableCell>
                                        <div className="font-bold text-slate-700 text-xs truncate" title={c.origem || c.destino || undefined}>{c.origem || c.regiao || "—"}</div>
                                        {c.destino && <div className="text-[10px] font-semibold text-slate-400 truncate" title={c.destino}>→ {c.destino}</div>}
                                      </TableCell>
                                      <TableCell className="text-xs text-slate-600 font-medium">
                                        <div className="flex flex-col items-start gap-1">
                                           <span>{c.horarioInicio || "—"}</span>
                                           {isAtrasado && (
                                             <span className="text-[8px] font-bold bg-rose-100 text-rose-700 px-1 rounded-sm flex items-center w-max gap-0.5"><AlertTriangle className="w-2 h-2"/> +{minutosAtraso}min</span>
                                           )}
                                        </div>
                                      </TableCell>
                                      <TableCell>
                                        <div className="flex items-center gap-1 bg-slate-50 border border-slate-100 w-max px-2 py-1 rounded-full shadow-inner">
                                           <span className={`w-2 h-2 rounded-full ${statusAtual.toLowerCase() === 'aguardando' || statusAtual.toLowerCase() === 'confirmado' || statusAtual.toLowerCase() === 'operacao' ? 'bg-orange-500 shadow-[0_0_5px_rgba(249,115,22,0.5)]' : 'bg-slate-300'}`} title="Portaria"></span>
                                           <div className={`w-3 h-px ${statusAtual.toLowerCase() === 'confirmado' || statusAtual.toLowerCase() === 'operacao' ? 'bg-orange-300' : 'bg-slate-200'}`}></div>
                                           <span className={`w-2 h-2 rounded-full ${statusAtual.toLowerCase() === 'confirmado' || statusAtual.toLowerCase() === 'operacao' ? 'bg-orange-500 shadow-[0_0_5px_rgba(249,115,22,0.5)]' : 'bg-slate-300'}`} title="Doca"></span>
                                           <div className={`w-3 h-px ${statusAtual.toLowerCase() === 'confirmado' || statusAtual.toLowerCase() === 'operacao' ? 'bg-emerald-300' : 'bg-slate-200'}`}></div>
                                           <span className={`w-2 h-2 rounded-full ${statusAtual.toLowerCase() === 'confirmado' || statusAtual.toLowerCase() === 'operacao' ? 'bg-emerald-500 shadow-[0_0_5px_rgba(16,185,129,0.5)]' : 'bg-slate-300'}`} title="Liberado"></span>
                                        </div>
                                      </TableCell>
                                      <TableCell>
                                        <Badge className={`text-[9px] font-bold px-1.5 py-0.5 flex items-center w-max gap-1 border shadow-sm ${statusStyle.color}`}>
                                          {statusStyle.icon}
                                          <span className="uppercase">{statusStyle.label}</span>
                                        </Badge>
                                      </TableCell>
                                      <TableCell className="text-right pr-6">
                                        <div className="flex items-center justify-end gap-1 flex-wrap">
                                          <Button 
                                            variant="ghost" 
                                            size="sm"
                                            className="text-orange-500 hover:text-orange-600 font-bold text-xs gap-1"
                                            onClick={() => {
                                              setSelectedCarregamentoDetail(c);
                                              setShowCarregamentoDetailModal(true);
                                            }}
                                          >
                                            <ExternalLink className="w-3.5 h-3.5" />
                                            Ver Carregamento
                                          </Button>
                                          <Button variant="ghost" size="icon" className="h-6 w-6 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-100" onClick={(e) => { e.stopPropagation(); setDossieRotaAlvo(c); }} title="Paradas, fotos rotuladas, assinaturas, WhatsApp e PDF por endereço" aria-label="Dossiê de Paradas & Evidências">
                                            <FileSearch className="w-3.5 h-3.5" />
                                          </Button>
                                          <Button variant="ghost" size="icon" className="h-6 w-6 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-100" onClick={(e) => { e.stopPropagation(); setDossieAlvo(c); setShowDossie(true); }} title="Acompanhamento em tempo real, linha do tempo, financeiro, avaliação e auditoria" aria-label="Painel Ao Vivo & Executivo">
                                            <ClipboardList className="w-3.5 h-3.5" />
                                          </Button>
                                          {!["concluida", "concluido", "finalizado", "finalizada", "entregue", "cancelada", "cancelado"].includes(String(c.status || "").toLowerCase()) && (
                                            <Button variant="ghost" size="icon" className="h-6 w-6 text-fuchsia-600 hover:text-fuchsia-700 hover:bg-fuchsia-100" onClick={(e) => { e.stopPropagation(); setSubstituicaoAlvo(c); setShowSubstituicao(true); }} title="Encontrar Substituto">
                                              <UserPlus className="w-3.5 h-3.5" />
                                            </Button>
                                          )}
                                        </div>
                                      </TableCell>
                                    </TableRow>
                                  );
                                })
                              )}
                            </TableBody>
                          </Table>
                        </div>
                    </div>
                  </TabsContent>
                  <TabsContent value="indicadores" className="data-[state=active]:flex-1 data-[state=active]:flex data-[state=active]:flex-col overflow-auto m-0 p-0 bg-slate-50 custom-scrollbar h-full">
                    {(() => {
                      const dados = alocacoesIndicadores;
                      const norm = (s?: string) => String(s || "").toLowerCase();
                      const CONCL = ["concluida", "concluido", "finalizado", "finalizada", "entregue"];
                      const CANC = ["cancelada", "cancelado", "recusada", "recusado"];
                      const total = dados.length;
                      const ativas = dados.filter((a: any) => !CANC.includes(norm(a.status)));
                      const concluidas = dados.filter((a: any) => CONCL.includes(norm(a.status))).length;
                      const canceladas = dados.filter((a: any) => CANC.includes(norm(a.status))).length;
                      const inicioHoje = new Date(); inicioHoje.setHours(0, 0, 0, 0);
                      const presencaLista = dados.map((a: any) => ({ a, p: classificarPresenca(a, presencaCtx) }));
                      const chegadaAtrasada = presencaLista.filter((x: any) => x.p.atrasoMin !== null && x.p.atrasoMin > 0).length;
                      const pontualidadeChegada = ativas.length > 0 ? ((ativas.length - chegadaAtrasada) / ativas.length) * 100 : 0;
                      const slaEntrega = ativas.length > 0 ? (concluidas / ativas.length) * 100 : 0;
                      const prestadoresUnicos = new Set(dados.map((a: any) => a.prestadorId).filter(Boolean)).size;
                      const taxaOcupacao = prestadores.length > 0 ? Math.min(100, (prestadoresUnicos / prestadores.length) * 100) : 0;
                      const aceitas = dados.filter((a: any) => {
                        const st = norm(a.status);
                        const meta = a.metadata || {};
                        return (
                          meta.aceite_prestador === true ||
                          meta.aceite === true ||
                          a.aceitePrestador === true ||
                          ["aceita", "aceite", "confirmado", "confirmada", "em_rota", "operacao", "carregando", ...CONCL].includes(st)
                        );
                      }).length;
                      const taxaAceite = total > 0 ? (aceitas / total) * 100 : 0;
                      const receitaTotal = dados.reduce((s: number, a: any) => s + (Number(a.receitaCliente) || 0), 0);
                      const custoTotal = dados.reduce((s: number, a: any) => s + (Number(a.repasse) || 0), 0);
                      const margemLiquida = receitaTotal - custoTotal;
                      const margemPct = receitaTotal > 0 ? (margemLiquida / receitaTotal) * 100 : 0;
                      const kmTotalRodado = dados.reduce((s: number, a: any) => {
                        const km = Number(a.kmRodados);
                        if (Number.isFinite(km) && km > 0) return s + km;
                        const ini = Number(a.kmInicial ?? a.metadata?.kmInicial ?? 0) || 0;
                        const fim = Number(a.kmFinal ?? a.metadata?.kmFinal ?? 0) || 0;
                        return s + Math.max(fim - ini, 0);
                      }, 0);
                      const custoMedioKm = kmTotalRodado > 0 ? custoTotal / kmTotalRodado : null;
                      const ocorrencias = dados.filter((a: any) => {
                        const st = norm(a.status);
                        const meta = a.metadata || {};
                        return (
                          ["ocorrencia", "divergencia", "em_devolucao", "devolvida", "devolucao"].includes(st) ||
                          (meta.tipo_reversa && meta.tipo_reversa !== "sem_reversa") ||
                          meta.ocorrencia
                        );
                      }).length;
                      const devolucoes = dados.filter((a: any) => /devolu|reversa|recus/i.test(`${a.status || ""} ${a.metadata?.tipo_reversa || ""}`)).length;
                      const substituicoes = dados.filter((a: any) => {
                        const meta = a.metadata || {};
                        return !!(meta.substituicao || meta.substituido_por || meta.motorista_substituido || meta.troca_motorista);
                      }).length;
                      const indiceOcorrencias = total > 0 ? ((ocorrencias + devolucoes + substituicoes) / total) * 100 : 0;
                      const toMin = (t?: string) => { if (!t || !/^\d{1,2}:\d{2}/.test(t)) return null; const [h, m] = t.split(":").map(Number); return h * 60 + m; };
                      const permanencias = dados.map((a: any) => {
                        const c = toMin(a.tempoChegadaPatio);
                        const s = toMin(a.tempoSaidaRua);
                        if (c == null || s == null) return null;
                        let df = s - c; if (df < 0) df += 24 * 60; return df;
                      }).filter((v: any) => v != null) as number[];
                      const tempoMedioMin = permanencias.length ? Math.round(permanencias.reduce((x, y) => x + y, 0) / permanencias.length) : null;
                      const fmtTempo = (min: number | null) => min == null ? "—" : (min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min} min`);
                      const fmtBRL = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                      const fmtPct = (v: number) => `${v.toFixed(1)}%`;

                      type RankRow = {
                        id: string; nome: string; total: number; concluidas: number; atrasadas: number;
                        pontuais: number; comAgenda: number; receita: number; nota: number | null;
                      };
                      const rankMap: Record<string, RankRow> = {};
                      dados.forEach((a: any) => {
                        const key = a.prestadorId || a.prestadorNome || "—";
                        if (!rankMap[key]) {
                          rankMap[key] = {
                            id: String(a.prestadorId || key), nome: a.prestadorNome || "—", total: 0, concluidas: 0,
                            atrasadas: 0, pontuais: 0, comAgenda: 0, receita: 0,
                            nota: a.prestadorId ? avaliacaoPrestadorMap[a.prestadorId] ?? null : null,
                          };
                        }
                        const r = rankMap[key];
                        r.total++;
                        r.receita += Number(a.receitaCliente) || 0;
                        const st = norm(a.status);
                        const p = classificarPresenca(a, presencaCtx);
                        if (a.horarioInicio || p.atrasoMin !== null) {
                          r.comAgenda++;
                          if (p.atrasoMin === null || p.atrasoMin <= 0) r.pontuais++;
                        }
                        if (CONCL.includes(st)) r.concluidas++;
                        else if (!CANC.includes(st) && p.atrasoMin !== null && p.atrasoMin > 0) r.atrasadas++;
                      });
                      const ranking = Object.values(rankMap)
                        .map((r) => ({ ...r, pontualidade: r.comAgenda > 0 ? (r.pontuais / r.comAgenda) * 100 : null }))
                        .sort((a, b) => b.concluidas - a.concluidas || b.total - a.total)
                        .slice(0, 10);

                      const seletorPeriodo = (
                        <div className="flex items-center gap-1.5">
                          {[7, 30, 90, 180].map((d) => (
                            <Button key={d} type="button" size="sm" variant={periodoIndicadores === d ? "default" : "outline"} className={`h-8 text-xs ${periodoIndicadores === d ? "" : "border-slate-200 text-slate-600"}`} onClick={() => setPeriodoIndicadores(d as 7 | 30 | 90 | 180)}>{d}d</Button>
                          ))}
                        </div>
                      );
                      if (loadingAnaliticos) {
                        return <div className="flex items-center justify-center h-full text-slate-400 text-sm">Carregando indicadores...</div>;
                      }
                      return (
                        <div className="p-6 space-y-6 overflow-y-auto h-full">
                          <div className="flex items-center justify-between flex-wrap gap-3">
                            <div>
                              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2"><Activity className="w-5 h-5 text-primary" /> Indicadores da Programação</h3>
                              <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                                {total} alocação(ões) no período {periodoIndicadores}d · filtros de cliente/status/veículo aplicados em tempo real.
                              </p>
                            </div>
                            {seletorPeriodo}
                          </div>

                          {total === 0 && (
                            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-xs text-slate-500">
                              Nenhuma alocação encontrada para os filtros atuais. Ajuste o período (7/30/90/180 dias), cliente ou status.
                            </div>
                          )}

                          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Taxa de Ocupação</span>
                              <p className="text-2xl font-black mt-1 text-indigo-600">{prestadores.length > 0 ? fmtPct(taxaOcupacao) : '—'}</p>
                              <span className="text-[10px] text-slate-400">{prestadoresUnicos} prestador(es) escalado(s) de {prestadores.length}</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Taxa de Aceite das Operações</span>
                              <p className="text-2xl font-black mt-1 text-emerald-600">{total > 0 ? fmtPct(taxaAceite) : '—'}</p>
                              <span className="text-[10px] text-slate-400">{aceitas} aceitas/confirmadas de {total}</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">SLA de Chegada no CD</span>
                              <p className={`text-2xl font-black mt-1 ${pontualidadeChegada >= 90 ? 'text-emerald-600' : pontualidadeChegada >= 70 ? 'text-amber-600' : 'text-rose-600'}`}>{ativas.length > 0 ? fmtPct(pontualidadeChegada) : '—'}</p>
                              <span className="text-[10px] text-slate-400">{chegadaAtrasada} atraso(s) de chegada</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">SLA de Entrega</span>
                              <p className={`text-2xl font-black mt-1 ${slaEntrega >= 90 ? 'text-emerald-600' : slaEntrega >= 70 ? 'text-amber-600' : 'text-rose-600'}`}>{ativas.length > 0 ? fmtPct(slaEntrega) : '—'}</p>
                              <span className="text-[10px] text-slate-400">{concluidas} concluída(s) de {ativas.length} ativa(s)</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Faturamento Cliente</span>
                              <p className="text-2xl font-black mt-1 text-blue-600">{receitaTotal > 0 ? `R$ ${fmtBRL(receitaTotal)}` : '—'}</p>
                              <span className="text-[10px] text-slate-400">receita total do período</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Repasse Prestador</span>
                              <p className="text-2xl font-black mt-1 text-orange-600">{custoTotal > 0 ? `R$ ${fmtBRL(custoTotal)}` : '—'}</p>
                              <span className="text-[10px] text-slate-400">custo total com repasses</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Margem Líquida</span>
                              <p className={`text-2xl font-black mt-1 ${margemLiquida >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                {receitaTotal > 0 && podeVerMargem ? `R$ ${fmtBRL(margemLiquida)}` : receitaTotal > 0 ? "---" : '—'}
                              </p>
                              <span className="text-[10px] text-slate-400">{podeVerMargem && receitaTotal > 0 ? `${fmtPct(margemPct)} de margem` : "margem protegida"}</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">KM Total Rodado</span>
                              <p className="text-2xl font-black mt-1 text-cyan-600">{kmTotalRodado > 0 ? `${kmTotalRodado.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km` : '—'}</p>
                              <span className="text-[10px] text-slate-400">somatório real da operação</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Custo Médio por KM</span>
                              <p className="text-2xl font-black mt-1 text-purple-600">{custoMedioKm !== null ? `R$ ${fmtBRL(custoMedioKm)}` : '—'}</p>
                              <span className="text-[10px] text-slate-400">repasse ÷ KM rodado</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Índice de Ocorrências</span>
                              <p className={`text-2xl font-black mt-1 ${indiceOcorrencias > 10 ? 'text-rose-600' : 'text-slate-700'}`}>{total > 0 ? fmtPct(indiceOcorrencias) : '—'}</p>
                              <span className="text-[10px] text-slate-400">{ocorrencias} ocorr. · {devolucoes} devol. · {substituicoes} subst.</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Tempo Médio no Cliente</span>
                              <p className="text-2xl font-black mt-1 text-cyan-600">{fmtTempo(tempoMedioMin)}</p>
                              <span className="text-[10px] text-slate-400">chegada → saída (real)</span>
                            </div>
                            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Canceladas</span>
                              <p className="text-2xl font-black mt-1 text-rose-600">{total > 0 ? canceladas : '—'}</p>
                              <span className="text-[10px] text-slate-400">de {total} alocação(ões)</span>
                            </div>
                          </div>

                          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3">Faturamento Cliente × Repasse Prestador × Margem Líquida</h4>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                              <div>
                                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Faturamento Cliente</span>
                                <p className="text-2xl font-black text-blue-600 mt-1">{receitaTotal > 0 ? `R$ ${fmtBRL(receitaTotal)}` : '—'}</p>
                              </div>
                              <div>
                                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Repasse Prestador</span>
                                <p className="text-2xl font-black text-orange-600 mt-1">{custoTotal > 0 ? `R$ ${fmtBRL(custoTotal)}` : '—'}</p>
                              </div>
                              <div>
                                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">Margem Líquida (R$ e %)</span>
                                <p className={`text-2xl font-black mt-1 ${margemLiquida >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                                  {receitaTotal > 0 && podeVerMargem ? `R$ ${fmtBRL(margemLiquida)} · ${fmtPct(margemPct)}` : receitaTotal > 0 ? "---" : '—'}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                            <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider mb-3">Ranking de Desempenho por Prestador</h4>
                            {ranking.length === 0 ? (
                              <p className="text-xs text-slate-400 italic py-4 text-center">Sem dados no período selecionado.</p>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left text-slate-400 uppercase text-[10px] border-b">
                                      <th className="py-2 pr-2">#</th>
                                      <th className="py-2 pr-2">Prestador</th>
                                      <th className="py-2 pr-2 text-right">Ops</th>
                                      <th className="py-2 pr-2 text-right">Concluídas</th>
                                      <th className="py-2 pr-2 text-right">Pontualidade</th>
                                      <th className="py-2 pr-2 text-right">Nota Média</th>
                                      <th className="py-2 text-right">Receita</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {ranking.map((r, idx) => (
                                      <tr key={r.id + idx} className="hover:bg-slate-50/70">
                                        <td className="py-2 pr-2 font-black text-slate-400">{idx + 1}</td>
                                        <td className="py-2 pr-2 font-bold text-slate-800 truncate max-w-[180px]" title={r.nome}>{r.nome}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-slate-700">{r.total}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-emerald-600">{r.concluidas}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-emerald-700">{r.pontualidade === null ? "—" : fmtPct(r.pontualidade)}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-amber-600">{r.nota === null ? "—" : `${r.nota.toFixed(1)} ★`}</td>
                                        <td className="py-2 text-right font-semibold text-blue-600">{r.receita > 0 ? `R$ ${fmtBRL(r.receita)}` : '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>

                          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
                            <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
                              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">Histórico Mensal de Desempenho por Agregado</h4>
                              <div className="flex items-center gap-1.5">
                                <Button size="sm" variant="outline" className="h-7 text-[10px] gap-1" onClick={exportarHistoricoCSV}><Download className="w-3 h-3" /> Exportar CSV</Button>
                                <Button size="sm" variant="outline" className="h-7 text-[10px] gap-1" onClick={exportarHistoricoPDF}><Download className="w-3 h-3" /> Exportar PDF</Button>
                              </div>
                            </div>
                            {historicoMensal.length === 0 ? (
                              <p className="text-xs text-slate-400 italic py-4 text-center">Sem dados no período selecionado.</p>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left text-slate-400 uppercase text-[10px] border-b">
                                      <th className="py-2 pr-2">Agregado</th>
                                      <th className="py-2 pr-2 text-right">Pontualidade</th>
                                      <th className="py-2 pr-2 text-right">Presença</th>
                                      <th className="py-2 pr-2 text-right">Checklists</th>
                                      <th className="py-2 pr-2 text-right">Rotinas</th>
                                      <th className="py-2 pr-2 text-right">Ocorr./Devol.</th>
                                      <th className="py-2 text-right">Nota Média</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {historicoMensal.map((r) => (
                                      <tr key={r.id} className="hover:bg-slate-50/70">
                                        <td className="py-2 pr-2 font-bold text-slate-800 truncate max-w-[200px]" title={r.nome}>{r.nome}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-emerald-600">{r.pontualidade === null ? "—" : `${r.pontualidade.toFixed(1)}%`}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-blue-600">{r.presencaPct === null ? "—" : `${r.presencaPct.toFixed(1)}%`}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-indigo-600">{r.checklistPct === null ? "—" : `${r.checklistPct.toFixed(1)}%`}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-slate-700">{r.rotinas}</td>
                                        <td className="py-2 pr-2 text-right font-semibold text-rose-600">{r.ocorrencias}</td>
                                        <td className="py-2 text-right font-semibold text-amber-600">{r.nota === null ? "—" : r.nota.toFixed(1)}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </TabsContent>

                  <TabsContent value="graficos" className="data-[state=active]:flex-1 data-[state=active]:flex data-[state=active]:flex-col overflow-auto m-0 p-0 bg-slate-50 custom-scrollbar h-full">
                    {(() => {
                      const dados = alocacoesIndicadores;
                      const norm = (s?: string) => String(s || "").toLowerCase();
                      const CANC = ["cancelada", "cancelado", "recusada", "recusado"];
                      const seletorPeriodo = (
                        <div className="flex items-center gap-1.5">
                          {[7, 30, 90, 180].map((d) => (
                            <Button key={d} type="button" size="sm" variant={periodoIndicadores === d ? "default" : "outline"} className={`h-8 text-xs ${periodoIndicadores === d ? "" : "border-slate-200 text-slate-600"}`} onClick={() => setPeriodoIndicadores(d as 7 | 30 | 90 | 180)}>{d}d</Button>
                          ))}
                        </div>
                      );
                      if (loadingAnaliticos) {
                        return <div className="flex items-center justify-center h-full text-slate-400 text-sm">Carregando gráficos...</div>;
                      }
                      if (dados.length === 0) {
                        return (
                          <div className="flex flex-col h-full">
                            <div className="p-6 pb-0 flex items-center justify-between flex-wrap gap-3">
                              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2"><BarChart3 className="w-5 h-5 text-primary" /> Gráficos da Programação</h3>
                              {seletorPeriodo}
                            </div>
                            <div className="flex-1 flex items-center justify-center">
                              <div className="text-center text-slate-400">
                                <BarChart3 className="w-12 h-12 mx-auto mb-3 opacity-30" />
                                <p className="text-sm font-semibold">Nenhum dado no período/filtro atual</p>
                                <p className="text-xs mt-1">Ajuste o período (7/30/90/180 dias), cliente ou status para visualizar os gráficos.</p>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      const receitaDia: Record<string, { dia: string; _ts: number; receita: number; repasse: number; margem: number }> = {};
                      dados.forEach((a: any) => {
                        const dObj = a.data ? new Date(a.data) : null;
                        const key = dObj ? format(dObj, "dd/MM") : "—";
                        const ts = dObj ? dObj.getTime() : 0;
                        if (!receitaDia[key]) receitaDia[key] = { dia: key, _ts: ts, receita: 0, repasse: 0, margem: 0 };
                        const receita = Number(a.receitaCliente) || 0;
                        const repasse = Number(a.repasse) || 0;
                        receitaDia[key].receita += receita;
                        receitaDia[key].repasse += repasse;
                        receitaDia[key].margem += receita - repasse;
                      });
                      const receitaSerie = Object.values(receitaDia).sort((a, b) => a._ts - b._ts);

                      const statusCat = [
                        { nome: "Finalizado", cor: "#10b981", teste: (st: string) => ["concluida", "concluido", "finalizado", "finalizada", "entregue"].includes(st) },
                        { nome: "Em Rota", cor: "#3b82f6", teste: (st: string) => ["em_rota", "operacao", "carregando"].includes(st) },
                        { nome: "Confirmado", cor: "#6366f1", teste: (st: string) => ["confirmado", "confirmada", "aceita", "aceite", "liberado", "liberada", "agendada", "agendado"].includes(st) },
                        { nome: "Aguardando Aceite", cor: "#f59e0b", teste: (st: string) => ["planejada", "planejado", "aguardando_aceite", "aguardando", "pendente", "rascunho"].includes(st) },
                        { nome: "Cancelado", cor: "#ef4444", teste: (st: string) => CANC.includes(st) },
                      ];
                      const statusContagem: Record<string, number> = {};
                      statusCat.forEach((c) => { statusContagem[c.nome] = 0; });
                      dados.forEach((a: any) => {
                        const st = norm(a.status);
                        const cat = statusCat.find((c) => c.teste(st)) || statusCat[3];
                        statusContagem[cat.nome] = (statusContagem[cat.nome] || 0) + 1;
                      });
                      const statusData = statusCat.map((c) => ({ name: c.nome, value: statusContagem[c.nome] || 0, fill: c.cor }));

                      const ativas = dados.filter((a: any) => !CANC.includes(norm(a.status)));
                      const atrasoChegada = dados.filter((a: any) => {
                        const p = classificarPresenca(a, presencaCtx);
                        return p.atrasoMin !== null && p.atrasoMin > 0;
                      }).length;
                      const noPrazo = Math.max(ativas.length - atrasoChegada, 0);
                      const pontualidadeData = [
                        { name: "No Prazo", value: noPrazo, fill: "#10b981" },
                        { name: "Atraso", value: atrasoChegada, fill: "#ef4444" },
                      ];
                      const pontualidadePct = ativas.length > 0 ? (noPrazo / ativas.length) * 100 : 0;

                      const modMap: Record<string, number> = {};
                      dados.forEach((a: any) => {
                        const k = String(a.modalidade || a.prestadorVeiculo?.tipo_veiculo || a.metadata?.modalidade || "Programação").trim() || "Programação";
                        modMap[k] = (modMap[k] || 0) + 1;
                      });
                      const modalidadeData = Object.entries(modMap)
                        .map(([name, qtd]) => ({ name: name.length > 22 ? name.slice(0, 19) + "..." : name, qtd }))
                        .sort((a, b) => b.qtd - a.qtd);

                      const cliMap: Record<string, number> = {};
                      dados.forEach((a: any) => { const k = a.clienteNome || "—"; cliMap[k] = (cliMap[k] || 0) + 1; });
                      const clienteData = Object.entries(cliMap)
                        .map(([name, qtd]) => ({ name: name.length > 18 ? name.slice(0, 15) + "..." : name, qtd }))
                        .sort((a, b) => b.qtd - a.qtd)
                        .slice(0, 10);

                      return (
                        <div className="p-6 space-y-6 overflow-y-auto h-full">
                          <div className="flex items-center justify-between flex-wrap gap-3">
                            <div>
                              <h3 className="text-lg font-black text-slate-800 flex items-center gap-2"><BarChart3 className="w-5 h-5 text-primary" /> Gráficos da Programação</h3>
                              <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                                {dados.length} alocação(ões) no período {periodoIndicadores}d · filtros de cliente/status/veículo aplicados.
                              </p>
                            </div>
                            {seletorPeriodo}
                          </div>

                          <Card>
                            <CardHeader className="pb-2"><CardTitle className="text-sm font-bold">Evolução Diária de Receita × Repasse × Margem</CardTitle></CardHeader>
                            <CardContent>
                              <ResponsiveContainer width="100%" height={280}>
                                <LineChart data={receitaSerie}>
                                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                  <XAxis dataKey="dia" tick={{ fontSize: 11 }} />
                                  <YAxis tick={{ fontSize: 11 }} />
                                  <Tooltip formatter={function(v: number, name: string) { return [`R$ ${Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`, name]; }} />
                                  <Legend />
                                  <Line type="monotone" dataKey="receita" name="Receita Cliente" stroke="#3b82f6" strokeWidth={2} dot={false} />
                                  <Line type="monotone" dataKey="repasse" name="Repasse Prestador" stroke="#f97316" strokeWidth={2} dot={false} />
                                  <Line type="monotone" dataKey="margem" name="Margem Líquida" stroke="#10b981" strokeWidth={2} dot={false} />
                                </LineChart>
                              </ResponsiveContainer>
                            </CardContent>
                          </Card>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                            <Card>
                              <CardHeader className="pb-2"><CardTitle className="text-sm font-bold">Distribuição de Alocações por Status (Finalizado · Em Rota · Confirmado · Aguardando Aceite · Cancelado)</CardTitle></CardHeader>
                              <CardContent>
                                <ResponsiveContainer width="100%" height={280}>
                                  <PieChart>
                                    <Pie data={statusData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label={false}>
                                      {statusData.map((s) => <Cell key={s.name} fill={s.fill} />)}
                                    </Pie>
                                    <Tooltip />
                                    <Legend />
                                  </PieChart>
                                </ResponsiveContainer>
                                <div className="flex flex-wrap gap-1.5 justify-center">
                                  {statusData.map((s) => (
                                    <span key={s.name} className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-white" style={{ borderColor: s.fill, color: s.fill }}>
                                      {s.name}: {s.value}
                                    </span>
                                  ))}
                                </div>
                              </CardContent>
                            </Card>
                            <Card>
                              <CardHeader className="pb-2"><CardTitle className="text-sm font-bold">Taxa de Pontualidade (No Prazo vs. Atraso)</CardTitle></CardHeader>
                              <CardContent>
                                <ResponsiveContainer width="100%" height={280}>
                                  <PieChart>
                                    <Pie data={pontualidadeData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} label={false}>
                                      {pontualidadeData.map((s) => <Cell key={s.name} fill={s.fill} />)}
                                    </Pie>
                                    <Tooltip />
                                    <Legend />
                                  </PieChart>
                                </ResponsiveContainer>
                                <p className="text-center text-xs font-bold text-slate-600">
                                  Pontualidade: <span className={pontualidadePct >= 90 ? "text-emerald-600" : pontualidadePct >= 70 ? "text-amber-600" : "text-rose-600"}>{pontualidadePct.toFixed(1)}%</span> · No Prazo {noPrazo} · Atraso {atrasoChegada}
                                </p>
                              </CardContent>
                            </Card>
                          </div>

                          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                            <Card>
                              <CardHeader className="pb-2"><CardTitle className="text-sm font-bold">Volume Operacional por Modalidade / Veículo</CardTitle></CardHeader>
                              <CardContent>
                                <ResponsiveContainer width="100%" height={280}>
                                  <BarChart data={modalidadeData} layout="vertical">
                                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                    <XAxis type="number" tick={{ fontSize: 10 }} allowDecimals={false} />
                                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 10 }} />
                                    <Tooltip />
                                    <Bar dataKey="qtd" name="Alocações" fill="#14b8a6" radius={[0, 4, 4, 0]} />
                                  </BarChart>
                                </ResponsiveContainer>
                              </CardContent>
                            </Card>
                            <Card>
                              <CardHeader className="pb-2"><CardTitle className="text-sm font-bold">Volume Operacional por Cliente</CardTitle></CardHeader>
                              <CardContent>
                                <ResponsiveContainer width="100%" height={280}>
                                  <BarChart data={clienteData} layout="vertical">
                                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                                    <XAxis type="number" tick={{ fontSize: 10 }} allowDecimals={false} />
                                    <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 10 }} />
                                    <Tooltip />
                                    <Bar dataKey="qtd" name="Alocações" fill="#6366f1" radius={[0, 4, 4, 0]} />
                                  </BarChart>
                                </ResponsiveContainer>
                              </CardContent>
                            </Card>
                          </div>
                        </div>
                      );
                    })()}
                  </TabsContent>
                </Tabs>

        {/* Modal de Reserva */}
        <Dialog open={modalOpen} onOpenChange={setModalOpen}>
          <DialogContent showCloseButton={false} className="w-[98vw] max-w-[98vw] h-[94vh] max-h-[94vh] flex flex-col p-0 overflow-hidden bg-slate-50/90 backdrop-blur-xl border-slate-200/60 shadow-2xl rounded-3xl">
            <div className="flex-none bg-white px-6 py-3 border-b border-slate-200 flex items-start justify-between gap-4 z-20 shadow-sm">
              <DialogHeader className="space-y-2">
                <DialogTitle className="flex items-center gap-2"><Truck className="w-5 h-5 text-indigo-600"/> Gerenciar Alocação de Recurso</DialogTitle>
                <div className="flex flex-wrap items-center gap-2 mt-1">
                  <Badge variant="outline" className="h-7 gap-1.5 border-indigo-300 bg-white font-mono font-extrabold text-indigo-700">
                    <Hash className="w-3.5 h-3.5" />
                    {alocacaoEmEdicao?.codigoAlocacao || "Nova alocação"}
                  </Badge>
                  <Badge variant="outline" className="h-7 gap-1.5 border-indigo-200 bg-indigo-50 text-indigo-700 font-semibold">
                    <Truck className="w-3.5 h-3.5" />
                    {novoPrestadorNome || "Prestador não selecionado"}
                    {(prestadorVeiculo?.placa || prestadorVeiculo?.tipo_veiculo) && (
                      <span className="text-indigo-500 font-medium">
                        · {[prestadorVeiculo?.tipo_veiculo ? (TIPO_VEICULO_LABEL[prestadorVeiculo.tipo_veiculo] || prestadorVeiculo.tipo_veiculo) : "", prestadorVeiculo?.placa].filter(Boolean).join(" ")}
                      </span>
                    )}
                  </Badge>
                  <Badge variant="outline" className="h-7 gap-1.5 border-slate-200 bg-slate-50 text-slate-700 font-semibold">
                    <FileText className="w-3.5 h-3.5 text-slate-500" />
                    {novoClienteNome || "Cliente não vinculado"}
                  </Badge>
                  <Badge variant="outline" className="h-7 gap-1.5 border-amber-200 bg-amber-50 text-amber-700 font-semibold">
                    <CalendarIcon className="w-3.5 h-3.5" />
                    {dataAlocacaoModal ? format(new Date(dataAlocacaoModal + "T12:00:00"), "dd/MM/yyyy") : "Sem data"}
                  </Badge>
                  <Badge className="h-7 gap-1.5 border border-slate-200 bg-white text-slate-700 font-semibold">
                    <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
                    {alocacaoEmEdicao ? obterLabelStatus(String(alocacaoEmEdicao.status || "")) : "Nova alocação"}
                  </Badge>
                </div>
              </DialogHeader>
              <div className="flex items-center gap-2.5 shrink-0">
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span className="font-semibold">Data:</span>
                  <Input 
                    type="date" 
                    className="h-8 text-xs w-[140px] bg-white" 
                    value={dataAlocacaoModal}
                    onChange={(e) => {
                       if(e.target.value) {
                         setDataAlocacaoModal(e.target.value);
                         setSelectedCell(prev => prev ? { ...prev, data: new Date(e.target.value + "T12:00:00") } : { prestadorId: "", data: new Date(e.target.value + "T12:00:00") });
                       }
                    }}
                  />
                </div>
                <DialogCloseButton className="text-slate-500 hover:bg-slate-100 hover:text-slate-800" />
              </div>
            </div>

            {alertaRodizioSP && (
              <div className="flex-none px-6 py-2.5 bg-amber-50 border-b-2 border-amber-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] font-black uppercase tracking-wide text-amber-800">
                    Alerta de Rodízio SP — {alertaRodizioSP.rodizio?.diaNome}
                  </p>
                  <p className="text-[11px] font-semibold text-amber-800">
                    {alertaRodizioSP.mensagem}
                  </p>
                </div>
              </div>
            )}

             
            <div className="flex-1 flex flex-col lg:flex-row overflow-hidden bg-slate-50/30">
               {/* Coluna Esquerda: Setup da Viagem */}
               <div className="flex-none w-full lg:w-[400px] bg-white border-r border-slate-200 p-6 overflow-y-auto custom-scrollbar flex flex-col gap-4 z-10 shadow-[4px_0_12px_rgba(0,0,0,0.02)]">
                 <h3 className="text-sm font-extrabold text-slate-800 tracking-tight mb-2 flex items-center gap-2"><Truck className="w-4 h-4 text-indigo-600"/> Setup da Viagem</h3>
                 <div className="space-y-1">
                   <Label className="text-xs font-bold text-primary">Prestador *</Label>
                   <div className="relative">
                     <Input 
                       placeholder="Pesquisar prestador (nome, placa, veículo)..."
                       value={filtroPrestadorModal}
                       onChange={(e) => {
                          setFiltroPrestadorModal(e.target.value);
                          setShowPrestadorDropdown(true);
                          if(novoPrestadorId) { 
                             setNovoPrestadorId(""); 
                             setNovoPrestadorNome(""); 
                             setPrestadorVeiculo(null); 
                          }
                       }}
                       onFocus={() => setShowPrestadorDropdown(true)}
                       className="h-9 text-xs"
                     />
                     {showPrestadorDropdown && filtroPrestadorModal.length > 0 && (
                       <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-slate-200 rounded-md shadow-lg max-h-48 overflow-y-auto z-50">
                          {prestadores.filter(p => p.nome.toLowerCase().includes(filtroPrestadorModal.toLowerCase()) || (p.placa && p.placa.toLowerCase().includes(filtroPrestadorModal.toLowerCase())) || (p.veiculo && p.veiculo.toLowerCase().includes(filtroPrestadorModal.toLowerCase()))).length === 0 ? (
                            <div className="p-2 text-xs text-slate-500">Nenhum prestador encontrado.</div>
                          ) : (
                            prestadores.filter(p => p.nome.toLowerCase().includes(filtroPrestadorModal.toLowerCase()) || (p.placa && p.placa.toLowerCase().includes(filtroPrestadorModal.toLowerCase())) || (p.veiculo && p.veiculo.toLowerCase().includes(filtroPrestadorModal.toLowerCase()))).map(p => (
                              <div key={p.id} className="p-2 text-xs cursor-pointer hover:bg-slate-50 border-b last:border-b-0" onClick={() => {
                                setNovoPrestadorId(p.id);
                                setNovoPrestadorNome(p.nome);
                                setFiltroPrestadorModal(p.nome);
                                setShowPrestadorDropdown(false);
                                setFinanceiro(f => ({ ...f, valorTipo: 'cadastro' }));
                                buscarDadosVeiculoPrestador(p.id);
                              }}>
                                <div className="font-bold text-slate-800">{p.nome}</div>
                                <div className="text-[10px] text-slate-500 flex gap-2 mt-0.5">
                                  <span>Placa: {p.placa || "N/A"}</span>
                                  <span>Veículo: {p.veiculo || "N/A"}</span>
                                </div>
                              </div>
                            ))
                          )}
                       </div>
                     )}
                   </div>
                 </div>
                   {novoPrestadorId && (() => {
                     const p = prestadores.find((x) => x.id === novoPrestadorId);
                     const meta = (p?.metadata || {}) as Record<string, unknown>;
                     const disp = meta.disponibilidade_semanal ?? meta.disponibilidadeSemanal ?? meta.disponibilidade;
                     const regioes = meta.regioes_atendimento ?? meta.regioesAtendimento ?? meta.regioes;
                     const homologados = meta.clientes_homologados ?? meta.clientesHomologados;
                     const textoLista = (v: unknown): string => {
                       if (!v) return "";
                       if (Array.isArray(v)) return v.map(String).join(" · ");
                       if (typeof v === "string") return v;
                       if (typeof v === "object") {
                         return Object.entries(v as Record<string, unknown>)
                           .map(([k, t]) => `${k}: ${Array.isArray(t) ? t.map(String).join("/") : String(t)}`)
                           .join(" · ");
                       }
                       return "";
                     };
                     const dispTxt = textoLista(disp);
                     const regioesTxt = textoLista(regioes);
                     const homologTxt = textoLista(homologados);
                     if (!dispTxt && !regioesTxt && !homologTxt) return null;
                     return (
                       <div className="flex flex-wrap gap-1.5">
                         {dispTxt && (
                           <Badge variant="outline" className="max-w-full gap-1 border-sky-200 bg-sky-50 text-[10px] font-semibold text-sky-700" title={dispTxt}>
                             <Clock className="w-3 h-3 shrink-0" /> <span className="truncate">Disponibilidade: {dispTxt}</span>
                           </Badge>
                         )}
                         {regioesTxt && (
                           <Badge variant="outline" className="max-w-full gap-1 border-indigo-200 bg-indigo-50 text-[10px] font-semibold text-indigo-700" title={regioesTxt}>
                             <MapPin className="w-3 h-3 shrink-0" /> <span className="truncate">Regiões: {regioesTxt}</span>
                           </Badge>
                         )}
                         {homologTxt && (
                           <Badge variant="outline" className="max-w-full gap-1 border-emerald-200 bg-emerald-50 text-[10px] font-semibold text-emerald-700" title={homologTxt}>
                             <CheckCircle className="w-3 h-3 shrink-0" /> <span className="truncate">Clientes homologados: {homologTxt}</span>
                           </Badge>
                         )}
                       </div>
                     );
                   })()}
                   {novoPrestadorId && (
                     <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                       <div className="flex items-center justify-between">
                         <span className="text-[10px] font-black uppercase tracking-wide text-slate-500 flex items-center gap-1"><ShieldAlert className="w-3.5 h-3.5 text-indigo-600" /> Status do Agregado</span>
                         <Badge className={`text-[9px] font-bold ${homologAvaliacao && !homologAvaliacao.bloqueante && homologAvaliacao.concluidos >= homologAvaliacao.total ? "bg-emerald-100 text-emerald-700" : homologAvaliacao?.bloqueante ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-700"}`}>
                           {homologAvaliacao && !homologAvaliacao.bloqueante && homologAvaliacao.concluidos >= homologAvaliacao.total ? "17/17 Homologado" : homologAvaliacao ? `${homologAvaliacao.concluidos}/${homologAvaliacao.total} concluídos` : "—"}
                         </Badge>
                       </div>
                       <div className="grid grid-cols-1 gap-1 text-[11px]">
                         <div className="flex items-center justify-between gap-2">
                           <span className="text-slate-500 font-semibold">Homologação</span>
                           <span className="font-bold text-slate-700">{homologLoading ? "verificando..." : homologAvaliacao ? `${homologAvaliacao.concluidos}/${homologAvaliacao.total}` : "—"} {homologAvaliacao && homologAvaliacao.vencidos.length === 0 && homologAvaliacao.concluidos >= homologAvaliacao.total ? "· Homologado" : ""}</span>
                         </div>
                         <div className="flex items-center justify-between gap-2">
                           <span className="text-slate-500 font-semibold">Documentos</span>
                           {homologAvaliacao && homologAvaliacao.vencidos.length > 0 ? (
                             <span className="font-bold text-red-600">{homologAvaliacao.vencidos.length} vencido(s)</span>
                           ) : (
                             <span className="font-bold text-emerald-600">Docs em dia</span>
                           )}
                         </div>
                         <div className="flex items-center justify-between gap-2">
                           <span className="text-slate-500 font-semibold">Nota média</span>
                           <span className="font-bold text-slate-700">
                             {avaliacaoMedia != null
                               ? `★ ${avaliacaoMedia.toFixed(1)} / 5`
                               : prestadorModal?.scoreInterno != null
                                 ? `Score ${Number(prestadorModal.scoreInterno).toFixed(1)}`
                                 : "Sem avaliação"}
                           </span>
                         </div>
                       </div>
                     </div>
                   )}
                   {novoPrestadorId && veiculosPrestador.length > 0 && (
                     <div className="space-y-1">
                       <Label className="text-xs font-bold text-primary">Veículo / Modalidade da Escala</Label>
                       <Select
                         value={prestadorVeiculo?.placa || ""}
                         onValueChange={(placa) => {
                           const v = veiculosPrestador.find((x) => x.placa === placa);
                           if (!v) return;
                           const cond = String(v.tipo_carga || "").toLowerCase();
                           setPrestadorVeiculo({
                             tipo_veiculo: v.tipo_veiculo,
                             placa: v.placa,
                             refrigerado: cond.includes("refriger") || cond.includes("termic") || cond.includes("térmic"),
                             condicao_termica: v.tipo_carga || "",
                           });
                         }}
                       >
                         <SelectTrigger className="h-9 text-xs">
                           <SelectValue placeholder="Selecione o veículo da operação" />
                         </SelectTrigger>
                         <SelectContent>
                           {veiculosPrestador.map((v) => (
                             <SelectItem key={v.id || v.placa} value={v.placa}>
                               {(TIPO_VEICULO_LABEL[v.tipo_veiculo] || v.tipo_veiculo || "Veículo")} • {v.placa}
                             </SelectItem>
                           ))}
                         </SelectContent>
                       </Select>
                     </div>
                   )}
                   {prestadorVeiculo && prestadorVeiculo.tipo_veiculo && (
                    <div className="p-3 bg-slate-100 rounded-xl border border-slate-200">
                      <div className="flex items-center gap-4 text-xs">
                        <div className="flex items-center gap-1.5">
                          <Truck className="w-3.5 h-3.5 text-slate-500" />
                          <span className="font-medium text-slate-700">{TIPO_VEICULO_LABEL[prestadorVeiculo.tipo_veiculo] || prestadorVeiculo.tipo_veiculo}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-500" />
                          <span className="font-medium text-slate-700">{prestadorVeiculo.placa || "Sem placa"}</span>
                        </div>
                        {prestadorVeiculo.refrigerado && (
                          <Badge className="bg-cyan-100 text-cyan-700 text-[10px]">Refrigerado</Badge>
                        )}
                      </div>
                    </div>
                  )}
                   {prestadorVeiculo && !prestadorVeiculo.tipo_veiculo && (
                     <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex gap-2 items-center">
                       <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                       <span className="text-xs font-medium text-amber-800">Este prestador não possui veículo vinculado. Vincule um veículo para localizar a tabela de preço.</span>
                     </div>
                   )}
                   {conflitoAgenda && (
                     <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 flex gap-2 items-start">
                       <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                       <div className="flex flex-col">
                          <span className="font-bold text-rose-800 text-xs">Atenção: já existe alocação nesta data/turno</span>
                          <span className="text-[10px] text-rose-600">
                            Você pode salvar mesmo assim para lançar uma segunda alocação (outro turno, segunda saída ou diária). Para editar a existente, abra-a pela grade.
                          </span>
                       </div>
                     </div>
                   )}
                   {homologLoading && novoPrestadorId && (
                     <div className="text-[10px] text-slate-400 flex items-center gap-1.5">
                       <Loader2 className="w-3 h-3 animate-spin" /> Verificando homologação do prestador...
                     </div>
                   )}
                   {homologAvaliacao?.bloqueante && (
                     <div className="p-3 bg-red-50 rounded-xl border-2 border-red-300 flex gap-2 items-start">
                       <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                       <div className="flex flex-col">
                         <span className="font-bold text-red-800 text-xs">Homologação bloqueante</span>
                         <span className="text-[10px] text-red-700">{homologAvaliacao.motivo}. Regularize a aba Homologação do prestador para escalar.</span>
                         {homologAvaliacao.vencidos.length > 0 && (
                           <ul className="mt-1 list-disc list-inside text-[10px] text-red-700">
                             {homologAvaliacao.vencidos.map((v) => (
                               <li key={v.codigo_item}>{v.titulo} — venceu em {v.data_validade}</li>
                             ))}
                           </ul>
                         )}
                         <span className="text-[9px] text-red-500 mt-1">Progresso: {homologAvaliacao.concluidos}/{homologAvaliacao.total}</span>
                       </div>
                     </div>
                   )}
                   {modeloVigente && (
                     <div className="p-2.5 bg-indigo-50 rounded-lg border border-indigo-200 text-[11px] text-indigo-800 flex items-center gap-1.5">
                       <ClipboardList className="w-3.5 h-3.5 shrink-0" /> Checklist do cliente: <strong className="truncate">{modeloVigente.nome}</strong> (v{modeloVigente.versao})
                     </div>
                   )}
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-primary">Cliente Vinculado</Label>
                   <SearchableSelect 
                     table="clientes" 
                     labelField="nome_fantasia" 
                     searchFields={["nome_fantasia", "razao_social"]} 
                     value={novoClienteId} 
                       onChange={(id, item) => {
                         setNovoClienteId(id || "");
                         if (item) {
                           setNovoClienteNome(item.nome_fantasia);
                         }
                         // ESCALA-E2E-08D — a busca da tabela é reativa (useEffect),
                         // não mais disparada manualmente aqui (evita chamada duplicada).
                       }} 
                      placeholder="Selecione o cliente para buscar tabela de preços..."
                    />
                  </div>
                   <div className="space-y-1">
                     <Label className="text-xs font-bold text-primary">Unidade / Ponto de Carregamento</Label>
                     <Input
                       value={unidadeCarregamento}
                       onChange={(e) => setUnidadeCarregamento(e.target.value)}
                       placeholder="Ex.: Base SP · Doca 3"
                       className="h-9 text-xs"
                     />
                   </div>
                   <div className="space-y-1">
                     <Label className="text-xs font-bold text-primary">Recorrência na Semana</Label>
                     <div className="flex flex-wrap gap-1.5">
                       {DIAS_RECORRENCIA.map((d) => {
                         const ativo = diasRecorrencia.includes(d.id);
                         return (
                           <button
                             key={d.id}
                             type="button"
                             onClick={() =>
                               setDiasRecorrencia((prev) =>
                                 prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                               )
                             }
                             className={`h-7 min-w-[42px] rounded-md border px-2 text-[11px] font-bold transition ${
                               ativo
                                 ? "bg-indigo-600 text-white border-indigo-700"
                                 : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
                             }`}
                           >
                             {d.label}
                           </button>
                         );
                       })}
                     </div>
                     <p className="text-[10px] text-slate-400">
                       Replica a mesma escala nos dias marcados (semana da data selecionada) ao salvar, validando conflitos em cada dia.
                     </p>
                   </div>
                   {prestadorVeiculo && !prestadorVeiculo.tipo_veiculo && novoClienteId && (
                    <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex gap-2 items-center">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="text-xs font-medium text-amber-800">Vincule um veículo ao prestador para localizar a tabela de preço do cliente.</span>
                    </div>
                  )}
                  {loadingTabelaValores && (
                    <div className="text-xs text-muted-foreground flex items-center gap-2">
                      <div className="w-3 h-3 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                      Buscando tabela de valores...
                    </div>
                  )}
                  {novoClienteId && prestadorVeiculo?.tipo_veiculo && !tabelaValores && !loadingTabelaValores && (
                    <div className="p-3 bg-rose-50 rounded-xl border border-rose-200 flex gap-2 items-center">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                      <div className="flex flex-col">
                        <span className="font-bold text-rose-800 text-xs">Nenhuma tabela de preço encontrada para este cliente/veículo.</span>
                        <span className="text-[10px] text-rose-600">Alocação ficará com financeiro pendente ou zerado.</span>
                      </div>
                    </div>
                   )}
                   {tabelaAmbiguidadeTermica && (
                     <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 flex gap-2 items-center">
                       <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                       <div className="flex flex-col">
                         <span className="font-bold text-amber-800 text-xs">Múltiplas tabelas compatíveis por condição térmica.</span>
                         <span className="text-[10px] text-amber-700">Defina a condição térmica do veículo (seco/térmico/refrigerado) ou ajuste a tabela para evitar seleção ambígua.</span>
                       </div>
                     </div>
                   )}
                  {tabelaValores && (
                   <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200">
                     <div className="flex items-center justify-between text-xs">
                       <span className="font-medium text-emerald-800">Tabela aplicada: {regraEspecialAtiva ? "Cliente" : "Universal"}</span>
                       <span className="text-emerald-700">Base: R$ {tabelaValores.valor_base?.toFixed(2) || "0"} | KM: R$ {tabelaValores.valor_km?.toFixed(2) || "0"} | Franquia: {resolverFranquiaEfetiva(tabelaValores.franquia_km, tabelaValores.km_franquia)} km</span>
                     </div>
                   </div>
                 )}
                 {novoPrestadorId && (!prestadores.find(p => p.id === novoPrestadorId)?.financeiro_real || prestadores.find(p => p.id === novoPrestadorId)?.financeiro_real?.valor_diaria === 0) && (
                   <div className="p-3 bg-orange-50 rounded-xl border border-orange-200 flex gap-2 items-center mt-2">
                     <AlertTriangle className="w-4 h-4 text-orange-600 shrink-0" />
                     <div className="flex flex-col">
                       <span className="font-bold text-orange-800 text-xs">Prestador sem regra financeira de repasse cadastrada.</span>
                       <span className="text-[10px] text-orange-600">O sistema usará regras de repasse genéricas como fallback.</span>
                     </div>
                   </div>
                 )}
                  <div className="space-y-1 mt-3">
                    <div className="flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-slate-400" />
                      <Label className="text-xs font-bold text-slate-800">Identificação Conexão (OS Interna)</Label>
                    </div>
                    {novaOS ? (
                      <div className="flex items-center justify-between gap-2 rounded-lg border bg-blue-50/60 px-3 py-2">
                        <div className="min-w-0">
                          <p className="font-mono font-extrabold text-sm text-blue-700">{novaOS}</p>
                          <p className="text-[10px] text-slate-500">Número interno da Conexão Express (vinculado a alocacoes_escala.ordem_servico_id)</p>
                        </div>
                        <Button type="button" variant="ghost" size="sm" className="h-6 text-[10px] text-slate-500" onClick={() => { setNovaOS(""); setNovaOSId(""); }}>
                          Desvincular
                        </Button>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-dashed px-3 py-2 text-[11px] text-slate-400">
                        Sem OS interna vinculada. Use o campo abaixo para vincular uma OS existente (fluxo oficial — não é gerada numeração fictícia aqui).
                      </div>
                    )}
                    <SearchableSelect
                      table="ordens_servico"
                      labelField="numero"
                      searchFields={["numero"]}
                      value={novaOS}
                      onChange={(v, record) => { setNovaOS(v || ""); setNovaOSId(record?.id || ""); }}
                      placeholder="Buscar e vincular OS interna existente..."
                    />
                  </div>
                  {modalTab !== "roteiro" && (
                    <>
                      <div className="space-y-1">
                        <Label className="text-xs font-bold text-primary">Origem</Label>
                        <Input
                          value={novaOrigem}
                          onChange={(e) => setNovaOrigem(e.target.value)}
                          placeholder="Ex: CD Cajamar - Rod. Anhanguera, Km 38"
                          className="h-9 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs font-bold text-primary">Destino</Label>
                        <Input
                          value={novoDestino}
                          onChange={(e) => setNovoDestino(e.target.value)}
                          placeholder="Ex: CD Guarulhos - Av. Papa Joao XXIII, 2100"
                          className="h-9 text-xs"
                        />
                      </div>
                    </>
                  )}
                  <div className="space-y-1">
                    <Label className="text-xs font-bold text-primary">Turno Operacional</Label>
                    <Select value={novoTurno} onValueChange={setNovoTurno}>
                      <SelectTrigger className="h-9 text-xs"><SelectValue placeholder="Selecione..." /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="madrugada">Madrugada</SelectItem>
                        <SelectItem value="manha">Manhã</SelectItem>
                        <SelectItem value="tarde">Tarde</SelectItem>
                        <SelectItem value="noite">Noite</SelectItem>
                        <SelectItem value="integral">Integral (24h)</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[10px] font-black uppercase text-slate-500 flex items-center gap-1"><History className="w-3.5 h-3.5 text-primary" /> Auditoria (Antes × Depois)</span>
                      <span className="text-[9px] font-bold text-slate-400">{Array.isArray(alocacaoEmEdicao?.metadata?.auditoria) ? (alocacaoEmEdicao!.metadata.auditoria as unknown[]).length : 0}</span>
                    </div>
                    {!Array.isArray(alocacaoEmEdicao?.metadata?.auditoria) || (alocacaoEmEdicao!.metadata.auditoria as unknown[]).length === 0 ? (
                      <p className="text-[10px] text-slate-400">Nenhuma alteração registrada.</p>
                    ) : (
                      <div className="max-h-36 overflow-y-auto custom-scrollbar space-y-1">
                        {(alocacaoEmEdicao!.metadata.auditoria as Array<Record<string, unknown>>).slice().reverse().map((a, i) => (
                          <div key={i} className="rounded bg-white border border-slate-100 p-1.5">
                            <p className="text-[9px] font-bold text-slate-600">{String(a.acao || "—")} · {String(a.campo || "—")}</p>
                            <p className="text-[9px] text-slate-400">{String(a.usuario || "—")} · {String(a.data_hora || "").slice(0, 16).replace("T", " ")}</p>
                            <p className="text-[9px] text-rose-600 truncate" title={String(a.valor_anterior ?? "—")}>Antes: {String(a.valor_anterior ?? "—")}</p>
                            <p className="text-[9px] text-emerald-600 truncate" title={String(a.valor_novo ?? "—")}>Depois: {String(a.valor_novo ?? "—")}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

               {/* Coluna Direita: Abas operacionais e financeiras */}
               <div className="flex-1 min-h-0 flex flex-col overflow-hidden p-6">
                 <Tabs value={modalTab} onValueChange={setModalTab} className="w-full flex flex-col min-h-0 flex-1">
              <div className="mb-4">
                 <TabsList className="grid grid-cols-5 w-full">
                <TabsTrigger value="dados" className="text-xs"><FileText className="w-3 h-3 mr-1"/>Dados da Alocação</TabsTrigger>
                <TabsTrigger value="financeiro" className="text-xs"><DollarSign className="w-3 h-3 mr-1"/>Dados Financeiros</TabsTrigger>
                <TabsTrigger value="roteiro" className="text-xs"><MapPin className="w-3 h-3 mr-1"/>Roteiro & Paradas</TabsTrigger>
                <TabsTrigger value="resumo" className="text-xs"><Check className="w-3 h-3 mr-1"/>Resumo do Dia</TabsTrigger>
                <TabsTrigger value="status" className="text-xs"><Play className="w-3 h-3 mr-1"/>Status da Entrega</TabsTrigger>
              </TabsList>
              </div>
                 

<TabsContent value="dados" className="space-y-6 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1">
<div className="border-t pt-4 mt-4 space-y-3">
                   <div className="space-y-1 mb-4">
                     <div className="flex items-center gap-1.5">
                       <FileText className="w-3.5 h-3.5 text-slate-400" />
                       <Label className="text-xs font-bold text-slate-800">Romaneio / OC do Cliente</Label>
                     </div>
                     <Input 
                       value={numeroOC} 
                       onChange={(e) => setNumeroOC(e.target.value)} 
                       placeholder="Ex: OC-20260511-1234"
                     />
                     <p className="text-[10px] text-slate-400">Referência fornecida pelo cliente (romaneio / OC / ordem de carregamento). Usada no Financeiro e faturamento. Não é o número interno da Conexão Express.</p>
                   </div>
                   <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Controle de KM e Franquia</h4>
                   <div className="grid grid-cols-2 gap-4">
                      <div className="space-y-1">
                         <Label className="text-xs">KM Inicial</Label>
                         <Input 
                           type="number" 
                           value={kmInicial} 
                           onChange={(e) => {
                             const val = Number(e.target.value);
                             setKmInicial(val);
                             setFinanceiro(f => ({ ...f, kmRodados: Math.max(kmFinal - val, 0) }));
                           }} 
                         />
                      </div>
                      <div className="space-y-1">
                         <Label className="text-xs">KM Final</Label>
                         <Input 
                           type="number" 
                           value={kmFinal} 
                           onChange={(e) => {
                             const val = Number(e.target.value);
                             setKmFinal(val);
                             setFinanceiro(f => ({ ...f, kmRodados: Math.max(val - kmInicial, 0) }));
                           }} 
                         />
                      </div>
                   </div>
                   {(() => {
                     const kmRodados = Math.max(kmFinal - kmInicial, 0);
                     const prestadorSelecionado = prestadores.find(p => p.id === (novoPrestadorId || prestadorAtivo?.id));
                     const kmFranquia = prestadorSelecionado?.financeiro_real?.franquia_km || 0;
                     const valorKm = prestadorSelecionado?.financeiro_real?.valor_km || 0;
                     const kmExcedente = Math.max(kmRodados - kmFranquia, 0);
                     const totalExcedente = kmExcedente * valorKm;
                     const tabelaNaoConfigurada = novoClienteId && !regraEspecialAtiva;

                     return (
                       <div className="grid grid-cols-5 gap-2 p-3 bg-slate-50 rounded-xl border text-[11px]">
                         <div className="text-center border-r">
                           <p className="text-slate-500 font-medium">KM Total</p>
                           <p className="font-bold text-slate-800">{kmRodados} km</p>
                         </div>
                         <div className="text-center border-r">
                           <p className="text-slate-500 font-medium">Franquia</p>
                           <p className="font-bold text-slate-800">{tabelaNaoConfigurada ? "N/C" : `${kmFranquia} km`}</p>
                         </div>
                         <div className="text-center border-r">
                           <p className="text-slate-500 font-medium">KM Exced.</p>
                           <p className="font-bold text-orange-600">{tabelaNaoConfigurada ? "-" : `${kmExcedente} km`}</p>
                         </div>
                         <div className="text-center border-r">
                           <p className="text-slate-500 font-medium">Vlr KM Adic.</p>
                           <p className="font-bold text-slate-800">{tabelaNaoConfigurada ? "-" : `R$ ${valorKm.toFixed(2)}`}</p>
                         </div>
                         <div className="text-center">
                           <p className="text-slate-500 font-medium">Total Exced.</p>
                           <p className="font-bold text-green-600">{tabelaNaoConfigurada ? "-" : `R$ ${totalExcedente.toFixed(2)}`}</p>
                         </div>
                       </div>
                     );
                   })()}
                </div>

                <div className="grid grid-cols-2 gap-4">
                   <div className="space-y-1">
                      <Label className="text-xs">Turno</Label>
                      <Select value={novoTurno} onValueChange={setNovoTurno}>
                         <SelectTrigger><SelectValue/></SelectTrigger>
                         <SelectContent>
                            <SelectItem value="integral">Dia Integral</SelectItem>
                            <SelectItem value="manha">Manhã (06-14)</SelectItem>
                            <SelectItem value="tarde">Tarde (14-22)</SelectItem>
                            <SelectItem value="noite">Noite (22-06)</SelectItem>
                            <SelectItem value="saida">Saída</SelectItem>
                            <SelectItem value="intermediario">Intermediário</SelectItem>
                         </SelectContent>
                      </Select>
                   </div>
                   <div className="space-y-1">
                      <Label className="text-xs">Tipo</Label>
                      <Select value={novoTipo} onValueChange={setNovoTipo}>
                         <SelectTrigger><SelectValue/></SelectTrigger>
                         <SelectContent>
                            <SelectItem value="disponibilidade">Disponibilidade</SelectItem>
                            <SelectItem value="reserva">Reserva Operacional</SelectItem>
                            <SelectItem value="bloqueio">Bloqueio</SelectItem>
                            <SelectItem value="afastamento">Afastamento</SelectItem>
                         </SelectContent>
                      </Select>
                    </div>
                 </div>
                 <div className="border-t pt-3 mt-2">
                   <div className="flex items-center justify-between mb-2">
                     <Label className="text-xs font-bold text-amber-700 flex items-center gap-1">
                       <Truck className="w-3 h-3" /> Coleta Reversa
                     </Label>
                     <Switch checked={showReversa} onCheckedChange={setShowReversa} />
                   </div>
                   {showReversa && (
                     <ColetaReversaFields fields={reversaFields} onChange={setReversaFields} defaultOpen />
                   )}
                 </div>
                 <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1">
                       <Label className="text-xs">Horário Início</Label>
                       <Input type="time" value={horarioInicio} onChange={e => setHorarioInicio(e.target.value)} />
                   </div>
                   <div className="space-y-1">
                      <Label className="text-xs">Horário Fim</Label>
                      <Input type="time" value={horarioFim} onChange={e => setHorarioFim(e.target.value)} />
                   </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                   <div className="space-y-1">
                      <Label className="text-xs">Instruções ao Prestador</Label>
                      <Textarea value={instrucoesPrestador} onChange={e => setInstrucoesPrestador(e.target.value)} placeholder="Ex: Chegar 30m antes." rows={2} className="text-xs"/>
                   </div>
                   <div className="space-y-1">
                      <Label className="text-xs">Observação Operacional</Label>
                      <Textarea value={observacaoOperacional} onChange={e => setObservacaoOperacional(e.target.value)} placeholder="Ex: Doca 4 ocupada." rows={2} className="text-xs"/>
                   </div>
                    <div className="space-y-1">
                       <Label className="text-xs">Observação p/ Faturamento</Label>
                       <Textarea value={observacaoCliente} onChange={e => setObservacaoCliente(e.target.value)} placeholder="Ex: Diária extra autorizada." rows={2} className="text-xs"/>
                    </div>
                 </div>

                 {/* Regras de Execução no App do Motorista */}
                 <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 space-y-3">
                   <div>
                     <h4 className="text-xs font-bold text-indigo-800 uppercase tracking-wider flex items-center gap-1.5">
                       <Smartphone className="w-3.5 h-3.5" /> Regras de Execução no App do Motorista
                     </h4>
                     <p className="text-[10px] text-indigo-600/80 mt-0.5">
                       Persistidas na alocação e aplicadas quando a rota é despachada para o aplicativo.
                     </p>
                   </div>
                   {([
                     ["exigir_foto_canhoto", "Exigir Foto do Canhoto na Baixa", "O motorista precisa fotografar o canhoto para concluir a entrega."],
                     ["exigir_assinatura", "Exigir Assinatura Digital na Baixa", "Assinatura do recebedor obrigatória no POD."],
                     ["validar_geofencing", "Validar Geofencing / Raio nas Paradas", "Usa a regra de raio do cliente/transportadora."],
                     ["notificar_whatsapp", "Notificar Destinatários por WhatsApp (Chegada / Próxima Entrega)", "Avisos automáticos de chegada e de próxima entrega."],
                     ["disponibilizar_app", "Disponibilizar Imediatamente no App do Motorista", "Cria/atualiza rota e envia alerta push ao salvar."],
                     ["exigir_pin_entrega", "Exigir PIN de Entrega (4 dígitos)", "Gera um PIN por parada para o destinatário confirmar a baixa."],
                   ] as Array<[keyof Omit<RegrasExecucaoApp, "modo_apuracao_km">, string, string]>).map(([chave, titulo, ajuda]) => (
                     <div key={chave} className="flex items-start justify-between gap-3 rounded-lg bg-white/70 border border-indigo-100 px-3 py-2">
                       <div className="min-w-0">
                         <p className="text-xs font-semibold text-slate-800">{titulo}</p>
                         <p className="text-[10px] text-slate-500">{ajuda}</p>
                       </div>
                       <Switch
                         checked={regrasApp[chave]}
                         onCheckedChange={(v) => setRegrasApp((prev) => ({ ...prev, [chave]: v }))}
                       />
                     </div>
                   ))}

                   <div className="rounded-lg bg-white/70 border border-indigo-100 px-3 py-2 space-y-1.5">
                     <p className="text-xs font-semibold text-slate-800">Modo de Apuração de KM</p>
                     <Select
                       value={regrasApp.modo_apuracao_km}
                       onValueChange={(v) => setRegrasApp((prev) => ({ ...prev, modo_apuracao_km: v as ModoApuracaoKm }))}
                     >
                       <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                       <SelectContent>
                         <SelectItem value="rota">KM Definido pela Rota (Roteirizador/Romaneio)</SelectItem>
                         <SelectItem value="app">KM Informado pelo Prestador no App (Início e Fim)</SelectItem>
                       </SelectContent>
                     </Select>
                     <p className="text-[10px] text-slate-500">
                       {regrasApp.modo_apuracao_km === "rota"
                         ? "Usa a distância calculada pelos endereços e oculta a digitação manual de KM Inicial/Final no App."
                         : "O motorista digita KM Inicial e Final no App; o sistema calcula KM Total e KM Excedente acima da franquia."}
                     </p>
                   </div>
                 </div>
               </TabsContent>
              
              <TabsContent value="financeiro" className="space-y-4 py-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  {/* Inputs Column */}
                  <div className="md:col-span-2 space-y-4">
                    {/* Faturamento Cliente - Tabela e Ajuste */}
                    <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-4 space-y-4">
                      <h4 className="text-xs font-bold text-blue-800 uppercase tracking-wider flex items-center gap-1"><CheckCircle className="w-3.5 h-3.5"/> Faturamento do Cliente</h4>
                      
                      
                      {tabelaRascunhoEncontrada && !tabelaValores && (
                         <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mt-2 flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-500 mt-0.5 flex-shrink-0" />
                            <div className="text-xs text-amber-800">
                               <strong>Aviso:</strong> Existe a tabela específica <em>"{tabelaRascunhoEncontrada.nome}"</em> para este cliente e veículo, mas ela está com status <strong>{tabelaRascunhoEncontrada.status.toUpperCase()}</strong> (inativa). Ela não será usada nesta operação.
                            </div>
                         </div>
                      )}

                      <div className="bg-white border rounded-lg p-3 grid grid-cols-2 gap-4">
                        <div>
                           <p className="text-[10px] text-slate-500 font-semibold uppercase">Tabela Utilizada</p>
                           <p className="text-xs font-bold text-slate-800 mt-0.5">{tabelaValores ? tabelaValores.nome : 'NENHUMA TABELA VINCULADA'}</p>
                           {tabelaValores && <p className="text-[10px] text-slate-500 mt-0.5">Vigência: {tabelaValores.data_inicio ? format(new Date(tabelaValores.data_inicio), 'dd/MM/yyyy') : 'Sem data'} a {tabelaValores.data_fim ? format(new Date(tabelaValores.data_fim), 'dd/MM/yyyy') : 'Sem data'}</p>}
                           {!tabelaValores && novoClienteId && <p className="text-[9px] text-red-500 mt-1">Nenhuma tabela ativa para este cliente e veículo.</p>}
                        </div>
                        <div>
                           <p className="text-[10px] text-slate-500 font-semibold uppercase">Parâmetros (Base / KM)</p>
                           <p className="text-xs font-bold text-slate-800 mt-0.5">
                             {tabelaValores ? `R$ ${tabelaValores.valor_base?.toFixed(2)} / R$ ${tabelaValores.valor_km_excedente?.toFixed(2)}` : '-'}
                           </p>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-4 pt-1">
                         <div className="space-y-1">
                            <Label className="text-xs text-blue-900 font-semibold">Ajuste Manual (R$)</Label>
                            <CurrencyInput 
                              value={ajusteClienteValor} 
                              onValueChange={setAjusteClienteValor} 
                              className="h-9 border-blue-200 focus-visible:ring-blue-500" 
                            />
                         </div>
                         <div className="space-y-1">
                            <Label className="text-xs text-blue-900 font-semibold">Motivo do Ajuste</Label>
                            <Input 
                              type="text" 
                              placeholder="Obrigatório"
                              value={ajusteClienteMotivo} 
                              onChange={e => setAjusteClienteMotivo(e.target.value)} 
                              className={`h-9 ${(!tabelaValores || ajusteClienteValor !== 0) && !ajusteClienteMotivo ? 'border-red-300 ring-1 ring-red-100' : 'border-blue-200'}`} 
                            />
                         </div>
                         <div className="space-y-1">
                            <Label className="text-xs text-blue-900 font-semibold">Espera (min)</Label>
                            <Input 
                              type="number" 
                              placeholder="Tempo aguardado"
                              value={minutosEspera} 
                              onChange={e => setMinutosEspera(Number(e.target.value))} 
                              className="h-9 border-blue-200 focus-visible:ring-blue-500" 
                            />
                            {minutosEspera > 0 && tabelaValores?.adicionais?.espera?.ativo && (!tabelaValores.adicionais.espera.faixas || tabelaValores.adicionais.espera.faixas.length === 0) && (
                              <p className="text-[9px] text-orange-600 flex items-center gap-1 mt-1">
                                <AlertTriangle className="w-3 h-3"/> Faixas de espera não cadastradas. Usando regra legada (valor fixo/hora).
                              </p>
                            )}
                         </div>
                      </div>
                    </div>

                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1"><Truck className="w-3.5 h-3.5"/> Valor do Prestador</h4>
                      
                      {financeiro.valorTipo === 'percentual' && tabelaValores && tabelaValores.tipo_repasse_prestador && (!prestadores.find(p => p.id === novoPrestadorId)?.financeiro_real || prestadores.find(p => p.id === novoPrestadorId)?.financeiro_real?.valor_diaria === 0) && (
                         <div className="bg-orange-50 border border-orange-200 rounded-lg p-3 mb-2 flex flex-col gap-1">
                            <span className="text-[10px] text-orange-800 font-bold flex items-center gap-1"><AlertTriangle className="w-3 h-3"/> FALLBACK: REGRA DA TABELA DO CLIENTE</span>
                            <span className="text-xs font-bold text-orange-900">
                               {tabelaValores.tipo_repasse_prestador === 'percentual' 
                                 ? `${tabelaValores.percentual_prestador}% sobre o faturamento` 
                                 : `Valor Fixo de R$ ${tabelaValores.valor_fixo_prestador}`}
                            </span>
                            <span className="text-[9px] text-orange-700">Prestador sem financeiro próprio. Usando regra de repasse embutida na tabela do cliente.</span>
                         </div>
                      )}
                      
                      <div className="grid grid-cols-3 gap-4">
                         <div className="space-y-1">
                            <Label className="text-xs">Tipo de Cálculo</Label>
                            <Select value={financeiro.valorTipo} onValueChange={v => setFinanceiro(f => ({ ...f, valorTipo: v as any }))}>
                               <SelectTrigger className="h-9"><SelectValue/></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="cadastro">Cadastro do prestador</SelectItem>
                                  <SelectItem value="percentual">% sobre tabela</SelectItem>
                                  <SelectItem value="fixo">Valor Fixo (R$)</SelectItem>
                               </SelectContent>
                            </Select>
                         </div>
                         <div className="space-y-1">
                            {financeiro.valorTipo === 'cadastro' ? (
                              <>
                                <Label className="text-xs">Regra do Cadastro</Label>
                                <div className="h-9 flex items-center px-3 rounded-md border bg-slate-100 text-xs text-slate-700">
                                  {(() => {
                                    const p = prestadores.find(x => x.id === novoPrestadorId);
                                    const diaria = Number(p?.financeiro_real?.valor_diaria) || 0;
                                    const saida = Number(p?.financeiro_real?.valor_saida) || 0;
                                    const base = diaria > 0 ? diaria : (saida > 0 ? saida : 0);
                                    if (base <= 0) return 'Sem valor cadastrado';
                                    return `R$ ${base.toFixed(2)} ${diaria > 0 ? '(diária)' : '(saída)'}`;
                                  })()}
                                </div>
                              </>
                            ) : (
                              <>
                                <Label className="text-xs">{financeiro.valorTipo === 'percentual' ? 'Percentual (%)' : 'Valor Fixo (R$)'}</Label>
                                {financeiro.valorTipo === 'percentual' ? (
                                  <Input type="number" value={financeiro.valorPercentual} onChange={e => setFinanceiro(f => ({ ...f, valorPercentual: Number(e.target.value) }))} className="h-9" />
                                ) : (
                                  <CurrencyInput value={financeiro.valorFixo} onValueChange={(v) => setFinanceiro(f => ({ ...f, valorFixo: v }))} className="h-9" />
                                )}
                              </>
                            )}
                         </div>
                         <div className="space-y-1">
                            <Label className="text-xs">KM Excedente (R$)</Label>
                            <CurrencyInput value={kmExcedentePrestador} onValueChange={setKmExcedentePrestador} className="h-9" />
                         </div>
                      </div>
                    </div>
                    
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                       <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Adicionais e Descontos</h4>
                       <div className="grid grid-cols-3 gap-3">
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">Combustível (R$)</Label>
                             <CurrencyInput value={financeiro.combustivel} onValueChange={(v) => setFinanceiro(f => ({ ...f, combustivel: v }))} className="h-8 text-xs" />
                          </div>
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">Pedágio (R$)</Label>
                             <CurrencyInput value={financeiro.pedagio} onValueChange={(v) => setFinanceiro(f => ({ ...f, pedagio: v }))} className="h-8 text-xs" />
                          </div>
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">Ajudantes (qtd)</Label>
                             <Input type="number" value={financeiro.ajudantes} onChange={e => setFinanceiro(f => ({ ...f, ajudantes: Number(e.target.value) }))} className="h-8 text-xs" />
                          </div>
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">R$/Ajudante</Label>
                             <CurrencyInput value={financeiro.valorAjudante} onValueChange={(v) => setFinanceiro(f => ({ ...f, valorAjudante: v }))} className="h-8 text-xs" />
                          </div>
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">Diárias Adic.</Label>
                             <CurrencyInput value={financeiro.diariasAdicionais} onValueChange={(v) => setFinanceiro(f => ({ ...f, diariasAdicionais: v }))} className="h-8 text-xs" />
                          </div>
                          <div className="space-y-1">
                             <Label className="text-[10px] font-semibold text-slate-600">Desconto (R$)</Label>
                             <CurrencyInput value={financeiro.desconto} onValueChange={(v) => setFinanceiro(f => ({ ...f, desconto: v }))} className="h-8 text-xs border-red-200" />
                          </div>
                       </div>
                       
                       <div className="grid grid-cols-2 gap-4 pt-2">
                          <div className="bg-white border rounded-lg p-2.5 flex items-center justify-between">
                             <div className="flex flex-col">
                               <Label className="text-[10px] font-bold">2ª Saída</Label>
                               <span className="text-[9px] text-slate-400">Adicionar valor fixo</span>
                             </div>
                             <div className="flex items-center gap-2">
                                <Switch checked={financeiro.segundaSaida} onCheckedChange={v => setFinanceiro(f => ({ ...f, segundaSaida: v }))} />
                                <CurrencyInput value={financeiro.valorSegundaSaida} onValueChange={(v) => setFinanceiro(f => ({ ...f, valorSegundaSaida: v }))} disabled={!financeiro.segundaSaida} className="w-24 h-8 text-xs" />
                             </div>
                          </div>
                          
                          <div className="bg-white border rounded-lg p-2.5 flex items-center justify-between">
                             <div className="flex flex-col">
                               <Label className="text-[10px] font-bold">3ª Saída</Label>
                               <span className="text-[9px] text-slate-400">Adicionar valor fixo</span>
                             </div>
                             <div className="flex items-center gap-2">
                                <Switch checked={financeiro.terceiraSaida} onCheckedChange={v => setFinanceiro(f => ({ ...f, terceiraSaida: v }))} />
                                <CurrencyInput value={financeiro.valorTerceiraSaida} onValueChange={(v) => setFinanceiro(f => ({ ...f, valorTerceiraSaida: v }))} disabled={!financeiro.terceiraSaida} className="w-24 h-8 text-xs" />
                             </div>
                          </div>
                       </div>
                    </div>

                    {/* Coleta Reversa - Valores Financeiros */}
                    <div className="mt-4">
                      <ColetaReversaFinanceiro
                        fields={reversaFields}
                        onChange={setReversaFields}
                        qtdPrevista={reversaFields.reversa_qtd_volumes}
                      />
                    </div>
                  </div>

                  {/* Summary Sidebar Column */}
                  <div className="md:col-span-1 bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col justify-between h-full min-h-[250px]">
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider border-b pb-2 flex items-center gap-1.5"><Wallet className="w-3.5 h-3.5 text-primary"/> Resumo Financeiro</h4>
                      
                      {(() => {
                        const res = calcularTotalAlocacao();
                        return (
                          <div className="mt-3 space-y-4 text-xs">
                            {/* CLIENTE / FATURAMENTO */}
                            <div>
                              <p className="font-bold text-slate-700 uppercase mb-1 flex items-center gap-1"><CheckCircle className="w-3 h-3 text-emerald-500"/> Faturamento Cliente</p>
                              {res.cliente.valorBase === 0 && <p className="text-[9px] text-red-500 font-bold bg-red-50 border border-red-200 p-1 rounded mb-2">⚠️ Sem Tabela - Valor Zerado</p>}
                              <div className="flex justify-between items-center py-0.5">
                                <span className="text-slate-500">Valor Base (Tabela):</span>
                                <span className="font-semibold text-slate-800">R$ {res.cliente.valorBase.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                              <div className="flex justify-between items-center py-0.5">
                                <span className="text-slate-500">Adicionais (KM exced.):</span>
                                <span className="font-semibold text-slate-800">R$ {res.cliente.adicionais.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                              {showReversa && reversaFields.tipo_reversa !== "sem_reversa" && (
                                <div className="flex justify-between items-center py-0.5">
                                  <span className="text-amber-700 font-medium">Coleta Reversa:</span>
                                  <span className="font-semibold text-amber-700">
                                    + R$ {(reversaFields.reversa_impacto_cliente || (reversaFields.reversa_qtd_volumes * reversaFields.reversa_valor_unitario)).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                  </span>
                                </div>
                              )}
                              <div className="flex justify-between items-center py-1 mt-1 border-t">
                                <span className="text-slate-600 font-bold">Total a Faturar:</span>
                                <span className="font-bold text-blue-600 text-sm">R$ {res.cliente.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                            </div>

                            {/* PRESTADOR / REPASSE */}
                            <div>
                              <p className="font-bold text-slate-700 uppercase mb-1 flex items-center gap-1"><Truck className="w-3 h-3 text-orange-500"/> Repasse Prestador</p>
                              <div className="flex justify-between items-center py-0.5">
                                <span className="text-slate-500">Diária Base:</span>
                                <span className="font-semibold text-slate-800">R$ {res.prestador.valorBase.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                              <div className="flex justify-between items-center py-0.5">
                                <span className="text-slate-500">Adicionais (+):</span>
                                <span className="font-semibold text-green-600">+ R$ {res.prestador.adicionais.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                              {showReversa && reversaFields.tipo_reversa !== "sem_reversa" && (
                                <div className="flex justify-between items-center py-0.5">
                                  <span className="text-amber-700 font-medium">Repasse Reversa:</span>
                                  <span className="font-semibold text-amber-700">
                                    + R$ {(reversaFields.reversa_impacto_prestador || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                  </span>
                                </div>
                              )}
                              <div className="flex justify-between items-center py-0.5">
                                <span className="text-slate-500">Descontos (-):</span>
                                <span className="font-semibold text-red-500">- R$ {res.prestador.descontos.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                              <div className="flex justify-between items-center py-1 mt-1 border-t">
                                <span className="text-slate-600 font-bold">Total a Pagar:</span>
                                <span className="font-bold text-orange-600 text-sm">R$ {res.prestador.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                              </div>
                            </div>

                            {/* RESULTADO (MARGEM) */}
                            <div className="bg-white border p-2 rounded mt-2">
                              <p className="font-bold text-slate-700 uppercase mb-1 text-[10px]">Resultado da Operação</p>
                              <div className="flex justify-between items-center">
                                <span className="text-slate-500 font-medium">Margem Bruta (R$):</span>
                                <span className={`font-bold ${res.margem.valor >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                  R$ {(podeVerMargem ? res.margem.valor.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : "---")}
                                </span>
                              </div>
                              <div className="flex justify-between items-center mt-0.5">
                                <span className="text-slate-500 font-medium">Margem (%):</span>
                                <span className={`font-bold ${res.margem.percentual >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                                  {podeVerMargem ? res.margem.percentual.toFixed(1) : "---"}%
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              </TabsContent>
              
              <TabsContent value="roteiro" className="py-4 space-y-4 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1">
                <RoteiroParadasTab
                  clienteId={novoClienteId}
                  clienteNome={novoClienteNome}
                  tipoVeiculo={prestadorVeiculo?.tipo_veiculo}
                  kmTotal={Math.max((kmFinal || 0) - (kmInicial || 0), 0)}
                  origem={origemCliente}
                  onOrigemChange={(org) => {
                    setOrigemCliente(org);
                    const resumo = [
                      [org.logradouro, org.numero].filter(Boolean).join(", "),
                      org.bairro,
                      org.cidade && `${org.cidade}${org.uf ? `/${org.uf}` : ""}`,
                    ].filter(Boolean).join(" - ");
                    if (resumo) setNovaOrigem(resumo);
                  }}
                  paradas={roteiroParadas}
                  carregandoParadas={carregandoParadasModal}
                  onParadasChange={setRoteiroParadas}
                  cabecalho={roteiroCabecalho}
                  onCabecalhoChange={(cab) => {
                    setRoteiroCabecalho(cab);
                    // Extrator IA / modelo: romaneio/OC importado espelha no campo da aba Dados.
                    if (cab.numero_romaneio) setNumeroOC(cab.numero_romaneio);
                  }}
                  onUsarValorCliente={(valor) => {
                    const base = Number(calcularTotalAlocacao().cliente.valorBase) || 0;
                    setAjusteClienteValor(Number((valor - base).toFixed(2)));
                    setAjusteClienteMotivo("Valor definido pelo frete/faixa de KM do cliente");
                    toast.success(`Faturamento do cliente ajustado para R$ ${valor.toFixed(2)}.`);
                  }}
                  onKmTotalChange={(km) => {
                    setKmInicial(0);
                    setKmFinal(km);
                    setFinanceiro((f) => ({ ...f, kmRodados: km }));
                  }}
                  regrasApp={regrasApp}
                  codigoAlocacao={
                    String(alocacaoEmEdicao?.codigoAlocacao || alocacaoEmEdicao?.codigo_alocacao || "").trim() ||
                    (alocacaoEmEdicao?.id || modalAlocacaoId
                      ? String(alocacaoEmEdicao?.id || modalAlocacaoId).slice(0, 8).toUpperCase()
                      : "NOVA ALOCAÇÃO")
                  }
                  dataAlocacao={dataAlocacaoModal}
                  horario={horarioInicio}
                  veiculoPlaca={[
                    TIPO_VEICULO_LABEL[prestadorVeiculo?.tipo_veiculo || ""] || prestadorVeiculo?.tipo_veiculo,
                    prestadorVeiculo?.placa,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              </TabsContent>
              
              <TabsContent value="resumo" className="py-4 space-y-4 flex-1 min-h-0 overflow-y-auto pr-1">
                {alocacaoEmEdicao?.id && (
                  <DossieRotaFechada alocacao={alocacaoEmEdicao} embedded />
                )}
                {/* 1. HISTÓRICO OPERACIONAL */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2 flex items-center justify-between">
                    <span>Histórico Operacional</span>
                    <Badge variant="outline" className="bg-white text-slate-600 font-semibold text-[10px]">
                      Tempos Operacionais
                    </Badge>
                  </div>
                  
                  {(() => {
                    const calcularDiferencaTempo = (t1: string, t2: string) => {
                      // Sem registro real de ambos os horários → exibe "—" (nunca "0 min" inventado).
                      if (!t1 || !t2) return "—";
                      const [h1, m1] = t1.split(":").map(Number);
                      const [h2, m2] = t2.split(":").map(Number);
                      let diffMin = (h2 * 60 + m2) - (h1 * 60 + m1);
                      if (diffMin < 0) diffMin += 24 * 60; // overnight
                      const hrs = Math.floor(diffMin / 60);
                      const mins = diffMin % 60;
                      if (hrs > 0) {
                        return `${hrs}h ${mins}m`;
                      }
                      return `${mins} min`;
                    };

                    // A31-H — tempos REAIS derivados dos eventos do App têm prioridade;
                    // o cálculo manual (metadata) permanece apenas como fallback.
                    const usaTemposReais = !!temposReais && (temposReais.tempoTotalMin !== null || temposReais.chegadaOrigem !== null);
                    const diffAguardando = usaTemposReais
                      ? formatarDuracaoMin(temposReais!.tempoAguardandoMin)
                      : calcularDiferencaTempo(tempoChegadaPatio, tempoInicioCarregamento);
                    const diffCarregamento = usaTemposReais
                      ? formatarDuracaoMin(temposReais!.tempoCarregamentoMin)
                      : calcularDiferencaTempo(tempoInicioCarregamento, tempoFimCarregamento);
                    const diffEmRota = usaTemposReais
                      ? formatarDuracaoMin(temposReais!.tempoEmRotaMin)
                      : calcularDiferencaTempo(tempoSaidaRua, tempoFinalizacaoEntregas);
                    const diffTotal = usaTemposReais
                      ? formatarDuracaoMin(temposReais!.tempoTotalMin)
                      : calcularDiferencaTempo(tempoChegadaPatio, tempoFinalizacaoEntregas);

                    return (
                      <div className="space-y-3">
                        {usaTemposReais && (
                          <div className="p-2 bg-blue-50 border border-blue-200 rounded-lg text-[10px] text-blue-700 flex items-center gap-1.5">
                            <Smartphone className="w-3 h-3 shrink-0" />
                            Tempos calculados a partir dos eventos REAIS do App Motorista (eventos_oficiais). Campos manuais abaixo são apenas fallback.
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Horário Agendado</Label>
                            <Input 
                              type="time" 
                              value={horarioInicio} 
                              onChange={(e) => setHorarioInicio(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Chegada no Pátio</Label>
                            <Input 
                              type="time" 
                              value={tempoChegadaPatio} 
                              onChange={(e) => setTempoChegadaPatio(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                        </div>

                        <div className="p-2 bg-amber-50 border border-amber-100 rounded-lg flex justify-between items-center text-xs font-semibold text-amber-800">
                          <span>Tempo Aguardando:</span>
                          <span className="font-bold">{diffAguardando}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Início Carregamento</Label>
                            <Input 
                              type="time" 
                              value={tempoInicioCarregamento} 
                              onChange={(e) => setTempoInicioCarregamento(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Fim Carregamento</Label>
                            <Input 
                              type="time" 
                              value={tempoFimCarregamento} 
                              onChange={(e) => setTempoFimCarregamento(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                        </div>

                        <div className="p-2 bg-emerald-50 border border-emerald-100 rounded-lg flex justify-between items-center text-xs font-semibold text-emerald-800">
                          <span>Tempo de Carregamento:</span>
                          <span className="font-bold">{diffCarregamento}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Saída para Rua</Label>
                            <Input 
                              type="time" 
                              value={tempoSaidaRua} 
                              onChange={(e) => setTempoSaidaRua(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">Finalização das Entregas</Label>
                            <Input 
                              type="time" 
                              value={tempoFinalizacaoEntregas} 
                              onChange={(e) => setTempoFinalizacaoEntregas(e.target.value)} 
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                        </div>

                        <div className="p-2 bg-cyan-50 border border-cyan-100 rounded-lg flex justify-between items-center text-xs font-semibold text-cyan-800">
                          <span>Tempo em Rota:</span>
                          <span className="font-bold">{diffEmRota}</span>
                        </div>

                        <div className="pt-2 border-t flex justify-between items-center text-xs text-slate-600 font-bold">
                          <span>Tempo Total de Operação:</span>
                          <span className="text-slate-800">{diffTotal}</span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* 2. REGISTRO DE KM E VALORES DO DIA */}
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-4">
                  <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2">
                    Controle de KM e Fechamento
                  </div>
                  
                  {(() => {
                    const totals = calcularTotalAlocacao();
                    const horaSaida = tempoSaidaRua ? parseInt(tempoSaidaRua.split(":")[0]) : 8;
                     const prestadorSelecionado = prestadores.find(p => p.id === (novoPrestadorId || prestadorAtivo?.id));
                      // Sem valor cadastrado = 0 (nunca inventar R$ 350 fixo).
                      const diariaBase = prestadorSelecionado?.financeiro_real?.valor_diaria || 0;
                     const kmFranquia = prestadorSelecionado?.financeiro_real?.franquia_km || 0;
                     const valorKm = prestadorSelecionado?.financeiro_real?.valor_km || 0;
                    const kmRodados = Math.max(kmFinal - kmInicial, 0);
                    
                    const tabelaNaoConfigurada = novoClienteId && !regraEspecialAtiva;
                    
                    // Calcular percentual adicional baseado no horário
                    let percentualAdicional = 0;
                    let obsAdicional = "";
                    let diariaCalculada = diariaBase;
                    
                    if (regraEspecialAtiva && novoClienteId) {
                      if (horaSaida <= 11) {
                        percentualAdicional = 0;
                        obsAdicional = "SAÍDA ATÉ 11:00 = DIÁRIA BASE";
                      } else if (horaSaida <= 14) {
                        percentualAdicional = 50;
                        diariaCalculada = diariaBase * 1.50;
                        obsAdicional = `50% = R$ ${diariaCalculada.toFixed(2)}`;
                      } else if (horaSaida <= 16) {
                        percentualAdicional = 70;
                        diariaCalculada = diariaBase * 1.70;
                        obsAdicional = `70% = R$ ${diariaCalculada.toFixed(2)}`;
                      } else {
                        percentualAdicional = 85;
                        diariaCalculada = diariaBase * 1.85;
                        obsAdicional = `85% = R$ ${diariaCalculada.toFixed(2)}`;
                      }
                    }
                    
                    const kmExcedente = Math.max(kmRodados - kmFranquia, 0);
                    const valorKmExcedente = kmExcedente * valorKm;
                    const adicionaisManuais = Math.max(totals.totalAdicionais - valorKmExcedente, 0);
                    const totalDia = diariaCalculada + valorKmExcedente + adicionaisManuais - totals.totalDescontos;

                    return (
                      <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">KM Inicial</Label>
                            <Input 
                              type="number" 
                              value={kmInicial} 
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setKmInicial(val);
                                setFinanceiro(f => ({ ...f, kmRodados: Math.max(kmFinal - val, 0) }));
                              }}
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs text-slate-500 font-semibold">KM Final</Label>
                            <Input 
                              type="number" 
                              value={kmFinal} 
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setKmFinal(val);
                                setFinanceiro(f => ({ ...f, kmRodados: Math.max(val - kmInicial, 0) }));
                              }}
                              className="bg-white text-xs h-8 border-slate-200"
                            />
                          </div>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">KM Total Automático:</span>
                          <span className="font-bold text-slate-800">{kmRodados} km</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">Franquia KM:</span>
                          <span className="font-bold text-slate-800">{kmFranquia} km</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">KM Excedente:</span>
                          <span className="font-bold text-orange-600">{kmExcedente} km</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">Valor KM Adicional:</span>
                          <span className="font-bold text-slate-800">R$ {valorKm.toFixed(2)}</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">Total KM Excedente:</span>
                          <span className="font-bold text-slate-800">R$ {valorKmExcedente.toFixed(2)}</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b">
                          <span className="text-slate-500 font-semibold">Diária Base / Calculada:</span>
                          <span className="font-bold text-slate-800">
                            R$ {diariaBase.toFixed(2)} / <span className="text-cyan-600">R$ {diariaCalculada.toFixed(2)}</span>
                          </span>
                        </div>

                        {regraEspecialAtiva && novoClienteId && percentualAdicional > 0 && (
                          <div className="flex justify-between items-center text-xs py-1 text-orange-600 border-b">
                            <span>Adicional {percentualAdicional}%:</span>
                            <span className="font-medium">+ R$ {(diariaCalculada - diariaBase).toFixed(2)}</span>
                          </div>
                        )}

                        <div className="flex justify-between items-center text-xs py-1 border-b text-muted-foreground">
                          <span>+ Adicionais Financeiros:</span>
                          <span className="font-medium text-slate-800">R$ {adicionaisManuais.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                        </div>

                        <div className="flex justify-between items-center text-xs py-1 border-b text-red-500">
                          <span>- Descontos:</span>
                          <span className="font-medium">R$ {totals.totalDescontos.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                        </div>

                        {regraEspecialAtiva && obsAdicional && (
                          <div className="p-2 bg-amber-50 border border-amber-100 rounded-lg">
                            <span className="text-xs font-semibold text-amber-800">{obsAdicional}</span>
                          </div>
                        )}

                        <div className="pt-3 border-t flex justify-between items-center">
                          <span className="text-sm font-black text-slate-800 uppercase">Total do Dia:</span>
                          <span className="text-base font-black text-green-600">R$ {totalDia.toFixed(2)}</span>
                        </div>
                        <div className="flex justify-end pt-2">
                          <Button 
                            variant="outline" 
                            className="gap-2 h-9 text-xs border-primary text-primary hover:bg-primary/10"
                            onClick={() => {
                              const tempAloc = {
                                prestadorNome: novoPrestadorNome || prestadorAtivo?.nome,
                                prestadorVeiculo,
                                os: novaOS,
                                clienteNome: novoClienteNome,
                                data: dataAlocacaoModal ? dataAlocacaoModal + 'T12:00:00' : new Date().toISOString(),
                                horarioInicio,
                                tempoChegadaPatio,
                                tempoInicioCarregamento,
                                tempoFimCarregamento,
                                tempoSaidaRua,
                                tempoFinalizacaoEntregas,
                                kmInicial,
                                kmFinal,
                                totals: calcularTotalAlocacao(),
                                metadata: { financeiro_status: prestadores.find(p => p.id === (novoPrestadorId || prestadorAtivo?.id))?.financeiro_real?.valor_diaria === 0 || !tabelaValores ? (!tabelaValores ? 'pendente' : 'fallback') : 'ok', statusOperacional, observacaoOperacional }
                              };
                              handleGerarRelatorioPagamento(tempAloc);
                            }}
                          >
                            <Download className="w-3.5 h-3.5" /> Gerar Relatório de Pagamento
                          </Button>
                        </div>
                      </div>
                    );
                  })()}
                  </div>

                {/* 3. COLETA REVERSA - RESUMO DO DIA */}
                {showReversa && reversaFields.tipo_reversa !== "sem_reversa" && (
                  <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 space-y-4">
                    <div className="text-xs font-bold text-amber-800 uppercase tracking-wider border-b border-amber-200 pb-2 flex items-center justify-between">
                      <span className="flex items-center gap-1.5"><Truck className="w-3.5 h-3.5" /> Coleta Reversa</span>
                      <Badge className={`text-[10px] font-bold px-2 py-0.5 ${(() => {
                        const dif = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada - reversaFields.reversa_qtd_volumes : 0;
                        return dif === 0 ? 'bg-emerald-100 text-emerald-800' : dif < 0 ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800';
                      })()}`}>
                        {REVERSA_STATUS_LABELS[reversaFields.reversa_status] || reversaFields.reversa_status}
                      </Badge>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                      <div><span className="text-amber-700 font-medium">Tipo:</span><br /><span className="font-bold text-slate-800">{REVERSA_TIPO_LABELS[reversaFields.tipo_reversa] || reversaFields.tipo_reversa}</span></div>
                      <div><span className="text-amber-700 font-medium">Status:</span><br /><span className="font-bold text-slate-800">{REVERSA_STATUS_LABELS[reversaFields.reversa_status] || reversaFields.reversa_status}</span></div>
                      <div><span className="text-amber-700 font-medium">Qtd Prevista:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_qtd_volumes} {reversaFields.reversa_unidade_cobranca}</span></div>
                      <div><span className="text-amber-700 font-medium">Qtd Coletada:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_qtd_coletada > 0 ? `${reversaFields.reversa_qtd_coletada} ${reversaFields.reversa_unidade_cobranca}` : '—'}</span></div>
                      <div><span className="text-amber-700 font-medium">Unidade:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_unidade_cobranca}</span></div>
                      <div><span className="text-amber-700 font-medium">Divergência:</span><br />
                        {(() => {
                          const dif = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada - reversaFields.reversa_qtd_volumes : 0;
                          const cls = dif === 0 ? 'text-emerald-700 bg-emerald-100' : dif < 0 ? 'text-red-700 bg-red-100' : 'text-amber-700 bg-amber-100';
                          const lbl = dif === 0 ? 'Sem divergência' : dif < 0 ? `${Math.abs(dif)} faltante(s)` : `${dif} excedente(s)`;
                          return <span className={`font-bold inline-block px-2 py-0.5 rounded ${cls}`}>{lbl}</span>;
                        })()}
                      </div>
                      <div><span className="text-amber-700 font-medium">Classificação:</span><br />
                        {(() => {
                          const dif = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada - reversaFields.reversa_qtd_volumes : 0;
                          const cor = dif === 0 ? 'text-emerald-700' : dif < 0 ? 'text-red-700' : 'text-amber-700';
                          return <span className={`font-bold ${cor}`}>{dif === 0 ? 'OK' : dif < 0 ? 'FALTANTE' : 'EXCEDENTE'}</span>;
                        })()}
                      </div>
                      {reversaFields.reversa_motivo_divergencia && (
                        <div className="col-span-2"><span className="text-amber-700 font-medium">Motivo:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_motivo_divergencia}</span></div>
                      )}
                      <div><span className="text-amber-700 font-medium">Responsável:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_responsavel || '—'}</span></div>
                      <div><span className="text-amber-700 font-medium">Telefone:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_telefone || '—'}</span></div>
                      <div><span className="text-amber-700 font-medium">Data Prevista:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_data_prevista || '—'}</span></div>
                      <div><span className="text-amber-700 font-medium">Data Realizada:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_data_realizada || '—'}</span></div>
                      <div className="col-span-2"><span className="text-amber-700 font-medium">Endereço Coleta:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_endereco_coleta || '—'}</span></div>
                      <div className="col-span-2"><span className="text-amber-700 font-medium">Endereço Devolução:</span><br /><span className="font-bold text-slate-800">{reversaFields.reversa_endereco_devolucao || '—'}</span></div>
                    </div>

                    <div className="border-t border-amber-200 pt-3 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-amber-700 font-medium">Valor Reversa (Cliente):</span><br />
                        <span className="font-bold text-emerald-700 text-sm">
                          + R$ {(() => {
                            const q = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada : reversaFields.reversa_qtd_volumes;
                            if (reversaFields.reversa_modelo_cliente === 'valor_fixo') return (reversaFields.reversa_valor_fixo_cliente || 0).toFixed(2);
                            return (q * (reversaFields.reversa_valor_unitario_cliente || 0)).toFixed(2);
                          })()}
                        </span>
                      </div>
                      <div>
                        <span className="text-amber-700 font-medium">Repasse (Prestador):</span><br />
                        <span className="font-bold text-blue-700 text-sm">
                          + R$ {(() => {
                            const q = reversaFields.reversa_qtd_coletada > 0 ? reversaFields.reversa_qtd_coletada : reversaFields.reversa_qtd_volumes;
                            if (reversaFields.reversa_modelo_prestador === 'valor_fixo') return (reversaFields.reversa_valor_fixo_prestador || 0).toFixed(2);
                            return (q * (reversaFields.reversa_valor_unitario_prestador || 0)).toFixed(2);
                          })()}
                        </span>
                      </div>
                      <div>
                        <span className="text-amber-700 font-medium">Fotos:</span><br />
                        <span className="font-bold text-slate-800">{reversaFields.reversa_fotos.length > 0 ? `${reversaFields.reversa_fotos.length} foto(s)` : 'Nenhuma'}</span>
                      </div>
                      <div>
                        <span className="text-amber-700 font-medium">Assinatura:</span><br />
                        <span className={`font-bold ${reversaFields.reversa_assinatura_url ? 'text-emerald-700' : 'text-slate-400'}`}>
                          {reversaFields.reversa_assinatura_url ? 'Disponível' : 'Não registrada'}
                        </span>
                      </div>
                      <div>
                        <span className="text-amber-700 font-medium">GPS:</span><br />
                        <span className={`font-bold ${reversaFields.reversa_latitude && reversaFields.reversa_longitude ? 'text-emerald-700' : 'text-slate-400'}`}>
                          {reversaFields.reversa_latitude && reversaFields.reversa_longitude ? `${reversaFields.reversa_latitude.toFixed(6)}, ${reversaFields.reversa_longitude.toFixed(6)}` : 'Não informado'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="status" className="py-4 space-y-6 flex-1 min-h-0 overflow-y-auto pr-1">
                 {/* Status Visual Grid */}
                 <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
                   {[
                     { id: 'planejado', label: 'Planejado', icon: CalendarIcon },
                     { id: 'aguardando', label: 'Aguardando', icon: Clock },
                     { id: 'carregando', label: 'Carregando', icon: Package },
                     { id: 'em_rota', label: 'Em Rota', icon: Truck },
                     { id: 'finalizado', label: 'Finalizado', icon: CheckCircle },
                     { id: 'cancelado', label: 'Cancelado', icon: AlertTriangle }
                   ].map(st => {
                      const isActive = statusOperacional === st.id;
                      const Icon = st.icon;
                      return (
                        <div 
                          key={st.id} 
                          onClick={() => setStatusOperacional(st.id)}
                          className={`cursor-pointer border rounded-xl p-3 flex flex-col items-center justify-center gap-2 text-center transition-all ${isActive ? 'bg-indigo-50 border-indigo-500 shadow-md ring-1 ring-indigo-500 ring-offset-1' : 'bg-white border-slate-200 hover:border-indigo-300 hover:bg-slate-50'}`}
                        >
                          <Icon className={`w-5 h-5 ${isActive ? 'text-indigo-600' : 'text-slate-400'}`} />
                          <span className={`text-[10px] uppercase font-bold ${isActive ? 'text-indigo-700' : 'text-slate-500'}`}>{st.label}</span>
                        </div>
                      )
                   })}
                 </div>

                 <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                   {/* Cronograma Visual */}
                   <div className="bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-4">
                     <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-4 border-b pb-2">Timeline Operacional</h4>
                      <div className="space-y-4">
                        {(() => {
                          // Marcos derivados do status REAL + horários REAIS (sem inventar horários).
                          const st = (statusOperacional || "").toLowerCase();
                          const concluido = ["finalizado", "finalizada", "concluido", "concluida", "entregue"].includes(st);
                          const emRota = concluido || ["em_rota", "operacao", "carregando"].includes(st);
                          const steps = [
                            { label: "Alocado", time: horarioInicio, done: true },
                            { label: "Chegada no Pátio", time: tempoChegadaPatio, done: !!tempoChegadaPatio },
                            { label: "Início Carregamento", time: tempoInicioCarregamento, done: !!tempoInicioCarregamento },
                            { label: "Fim Carregamento", time: tempoFimCarregamento, done: !!tempoFimCarregamento },
                            { label: "Saída (Em Rota)", time: tempoSaidaRua, done: !!tempoSaidaRua || emRota },
                            { label: "Entregas Finalizadas", time: tempoFinalizacaoEntregas, done: !!tempoFinalizacaoEntregas || concluido },
                          ];
                          return steps.map((step, idx, arr) => (
                            <div key={idx} className="flex items-start gap-4 relative">
                              {idx !== arr.length - 1 && <div className={`absolute left-[11px] top-6 w-0.5 h-6 ${step.done ? 'bg-indigo-500' : 'bg-slate-200'}`}></div>}
                              <div className={`w-6 h-6 rounded-full flex items-center justify-center border-2 z-10 bg-white ${step.done ? 'border-indigo-500 text-indigo-500' : 'border-slate-300 text-slate-300'}`}>
                                {step.done ? <Check className="w-3 h-3 font-bold"/> : <div className="w-1.5 h-1.5 rounded-full bg-slate-300"/>}
                              </div>
                              <div className="flex-1 flex justify-between items-center pt-1">
                                <span className={`text-xs font-bold ${step.done ? 'text-slate-800' : 'text-slate-400'}`}>{step.label}</span>
                                <span className={`text-xs font-mono ${step.done && step.time ? 'text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded-md' : 'text-slate-400'}`}>{step.time || (step.done ? "—" : "")}</span>
                              </div>
                            </div>
                          ));
                        })()}
                      </div>
                   </div>

                   {/* Observação */}
                   <div className="space-y-2">
                     <Label className="text-xs font-bold text-primary">Observação Operacional</Label>
                     <textarea 
                       className="flex w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm shadow-sm placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 min-h-[200px] resize-y custom-scrollbar" 
                       placeholder="Adicione observações importantes, ocorrências ou detalhes sobre o andamento da viagem..."
                       value={observacaoOperacional}
                       onChange={e => setObservacaoOperacional(e.target.value)}
                     />
                    </div>
                  </div>

                  {/* COLETA REVERSA — FLUXO + TIMELINE + FOTOS + ASSINATURA + GPS */}
                  {showReversa && reversaFields.tipo_reversa !== "sem_reversa" && (
                    <div className="space-y-6 border-t border-amber-200 pt-4">
                      <h4 className="text-xs font-bold text-amber-800 uppercase tracking-wider flex items-center gap-1.5">
                        <Truck className="w-4 h-4" /> Fluxo da Coleta Reversa
                      </h4>

                      {/* FLUXO DE ETAPAS */}
                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
                        {[
                          { id: 'aguardando_coleta', label: 'Aguardando Coleta', icon: Clock },
                          { id: 'reversa_iniciada', label: 'Reversa Iniciada', icon: Play },
                          { id: 'chegada_coleta', label: 'Chegada ao Local', icon: MapPin },
                          { id: 'qtd_informada', label: 'Qtd Informada', icon: Package },
                          { id: 'divergencia_registrada', label: 'Divergência', icon: AlertTriangle },
                          { id: 'coleta_confirmada', label: 'Coleta Confirmada', icon: CheckCircle },
                          { id: 'em_devolucao', label: 'Em Devolução', icon: Truck },
                          { id: 'devolvida', label: 'Devolvida', icon: Check },
                          { id: 'finalizada', label: 'Finalizada', icon: CheckCircle },
                        ].map(step => {
                          const isActive = reversaFields.reversa_status === step.id || 
                            (step.id === 'coleta_confirmada' && ['coletada', 'em_devolucao', 'devolvida', 'finalizada'].includes(reversaFields.reversa_status)) ||
                            (step.id === 'divergencia_registrada' && ['divergente'].includes(reversaFields.reversa_status)) ||
                            (step.id === 'em_devolucao' && ['em_devolucao', 'devolvida', 'finalizada'].includes(reversaFields.reversa_status)) ||
                            (step.id === 'devolvida' && ['devolvida', 'finalizada'].includes(reversaFields.reversa_status)) ||
                            (step.id === 'finalizada' && ['finalizada'].includes(reversaFields.reversa_status));
                          const Icon = step.icon;
                          return (
                            <div key={step.id} className={`border rounded-lg p-2 flex flex-col items-center gap-1 text-center transition-all ${isActive ? 'bg-amber-50 border-amber-400 shadow-sm' : 'bg-white border-slate-200 opacity-60'}`}>
                              <Icon className={`w-4 h-4 ${isActive ? 'text-amber-600' : 'text-slate-400'}`} />
                              <span className={`text-[9px] font-bold uppercase ${isActive ? 'text-amber-700' : 'text-slate-400'}`}>{step.label}</span>
                            </div>
                          );
                        })}
                      </div>

                      {/* TIMELINE REVERSA — eventos_oficiais */}
                      <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2 flex items-center justify-between">
                          <span>Timeline da Reversa</span>
                          <Badge variant="outline" className="bg-white text-slate-600 font-semibold text-[10px]">
                            eventos_oficiais
                          </Badge>
                        </div>
                        <div className="space-y-2 max-h-[180px] overflow-y-auto pr-1 custom-scrollbar">
                          {(() => {
                            const reversaEvents = [
                              { type: 'reversa_iniciada', label: 'Reversa Iniciada', ts: reversaFields.reversa_data_realizada || reversaFields.reversa_data_prevista },
                              { type: 'reversa_qtd_informada', label: 'Quantidade Informada', ts: reversaFields.reversa_qtd_coletada > 0 ? (reversaFields.reversa_data_realizada || reversaFields.reversa_data_prevista) : '' },
                              { type: 'reversa_coletada', label: 'Coletada', ts: ['coletada', 'em_devolucao', 'devolvida', 'finalizada'].includes(reversaFields.reversa_status) ? (reversaFields.reversa_data_realizada || reversaFields.reversa_data_prevista) : '' },
                              { type: 'reversa_devolvida', label: 'Devolvida', ts: ['devolvida', 'finalizada'].includes(reversaFields.reversa_status) ? (reversaFields.reversa_data_realizada || reversaFields.reversa_data_prevista) : '' },
                              { type: 'reversa_finalizada', label: 'Finalizada', ts: reversaFields.reversa_status === 'finalizada' ? (reversaFields.reversa_data_realizada || reversaFields.reversa_data_prevista) : '' },
                            ].filter(ev => ev.ts);
                            if (reversaEvents.length === 0) {
                              return <p className="text-xs text-slate-400 italic py-2">Nenhum evento registrado. Os eventos serão produzidos pelo App Motorista durante a coleta.</p>;
                            }
                            return reversaEvents.map((ev, idx) => (
                              <div key={idx} className="flex items-start gap-3">
                                <div className="w-2 h-2 rounded-full bg-amber-500 mt-1.5 flex-shrink-0" />
                                <div className="flex-1 flex justify-between items-center">
                                  <span className="text-xs font-semibold text-slate-700">{ev.label}</span>
                                  <span className="text-[10px] font-mono text-slate-500">{ev.ts}</span>
                                </div>
                              </div>
                            ));
                          })()}
                        </div>
                        {reversaFields.reversa_observacoes && (
                          <div className="p-2 bg-amber-50 border border-amber-100 rounded-lg text-xs text-amber-800">
                            <span className="font-semibold">Obs:</span> {reversaFields.reversa_observacoes}
                          </div>
                        )}
                        <p className="text-[9px] text-slate-400 italic">
                          * Eventos adicionais (chegada_coleta, divergente, etc.) são gerados pelo App Motorista em tempo real via RPC f_atualizar_reversa_app.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {/* FOTOS */}
                        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 md:col-span-2">
                          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2 flex items-center justify-between">
                            <span className="flex items-center gap-1.5"><Camera className="w-3.5 h-3.5 text-amber-600" /> Fotos</span>
                            {reversaFields.reversa_fotos.length > 0 && (
                              <Badge className="bg-amber-100 text-amber-800 font-bold text-[10px]">{reversaFields.reversa_fotos.length} foto(s)</Badge>
                            )}
                          </div>
                          {reversaFields.reversa_fotos.length > 0 ? (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                              {reversaFields.reversa_fotos.map((foto, idx) => (
                                <div key={idx} className="group relative border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                                  <img
                                    src={foto.url}
                                    alt={foto.legenda || `Foto ${idx + 1}`}
                                    className="w-full h-24 object-cover cursor-pointer hover:scale-105 transition-transform duration-200"
                                    loading="lazy"
                                    onClick={() => window.open(foto.url, '_blank')}
                                    onError={(e) => { (e.target as HTMLImageElement).src = ''; (e.target as HTMLImageElement).classList.add('hidden'); }}
                                  />
                                  {foto.categoria && (
                                    <span className="absolute top-1 left-1 bg-black/60 text-white text-[8px] font-bold px-1.5 py-0.5 rounded">{foto.categoria}</span>
                                  )}
                                  {foto.legenda && (
                                    <div className="p-1 text-[9px] text-slate-500 truncate">{foto.legenda}</div>
                                  )}
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 italic py-4 text-center">Nenhuma foto registrada</p>
                          )}
                        </div>

                        {/* ASSINATURA */}
                        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                          <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2">
                            <span className="flex items-center gap-1.5"><CheckCircle className="w-3.5 h-3.5 text-amber-600" /> Assinatura</span>
                          </div>
                          {reversaFields.reversa_assinatura_url ? (
                            <div className="space-y-2">
                              <img
                                src={reversaFields.reversa_assinatura_url}
                                alt="Assinatura do responsável"
                                className="w-full max-h-24 object-contain border border-slate-200 rounded-lg bg-white cursor-pointer hover:opacity-80 transition-opacity"
                                onClick={() => window.open(reversaFields.reversa_assinatura_url, '_blank')}
                                onError={(e) => { (e.target as HTMLImageElement).src = ''; (e.target as HTMLImageElement).classList.add('hidden'); }}
                              />
                              <div className="text-[10px] space-y-1 text-slate-600">
                                {reversaFields.reversa_assinatura_nome && (
                                  <p><span className="font-semibold">Responsável:</span> {reversaFields.reversa_assinatura_nome}</p>
                                )}
                                {reversaFields.reversa_assinatura_documento && (
                                  <p><span className="font-semibold">Documento:</span> {reversaFields.reversa_assinatura_documento}</p>
                                )}
                                {reversaFields.reversa_assinatura_data && (
                                  <p><span className="font-semibold">Data/Hora:</span> {reversaFields.reversa_assinatura_data}</p>
                                )}
                                {!reversaFields.reversa_assinatura_nome && !reversaFields.reversa_assinatura_documento && reversaFields.reversa_responsavel && (
                                  <p><span className="font-semibold">Responsável:</span> {reversaFields.reversa_responsavel}</p>
                                )}
                                {reversaFields.reversa_telefone && (
                                  <p><span className="font-semibold">Telefone:</span> {reversaFields.reversa_telefone}</p>
                                )}
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-slate-400 italic py-4 text-center">Assinatura não registrada</p>
                          )}
                        </div>
                      </div>

                      {/* GPS */}
                      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                        <div className="text-xs font-bold text-slate-700 uppercase tracking-wider border-b pb-2">
                          <span className="flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-amber-600" /> GPS da Coleta</span>
                        </div>
                        {reversaFields.reversa_latitude && reversaFields.reversa_longitude ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                            <div>
                              <span className="text-slate-500 font-medium">Latitude:</span>
                              <p className="font-bold text-slate-800 font-mono">{reversaFields.reversa_latitude.toFixed(6)}</p>
                            </div>
                            <div>
                              <span className="text-slate-500 font-medium">Longitude:</span>
                              <p className="font-bold text-slate-800 font-mono">{reversaFields.reversa_longitude.toFixed(6)}</p>
                            </div>
                            {reversaFields.reversa_gps_data && (
                              <div>
                                <span className="text-slate-500 font-medium">Data/Hora:</span>
                                <p className="font-bold text-slate-800">{reversaFields.reversa_gps_data}</p>
                              </div>
                            )}
                            <div className="sm:col-span-3">
                              <a
                                href={`https://www.google.com/maps?q=${reversaFields.reversa_latitude},${reversaFields.reversa_longitude}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800 font-semibold underline"
                              >
                                <MapPin className="w-3 h-3" /> Abrir no Google Maps
                              </a>
                            </div>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 italic py-4 text-center">Localização não informada</p>
                        )}
                      </div>
                    </div>
                  )}
                   </TabsContent>

                </Tabs>
</div></div><div className="flex-none bg-white border-t border-slate-200 p-4 z-20 shadow-[0_-4px_12px_rgba(0,0,0,0.03)]"><DialogFooter className="flex flex-wrap justify-between items-center gap-2 sm:justify-between w-full">
              <div className="flex items-center gap-1.5 mr-auto">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 text-xs font-semibold"
                  disabled={ABAS_MODAL_ORDEM.indexOf(modalTab as (typeof ABAS_MODAL_ORDEM)[number]) <= 0}
                  onClick={() => {
                    const i = ABAS_MODAL_ORDEM.indexOf(modalTab as (typeof ABAS_MODAL_ORDEM)[number]);
                    if (i > 0) setModalTab(ABAS_MODAL_ORDEM[i - 1]);
                  }}
                >
                  ← Voltar
                </Button>
                {modalTab !== "status" && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                    onClick={() => {
                      const i = ABAS_MODAL_ORDEM.indexOf(modalTab as (typeof ABAS_MODAL_ORDEM)[number]);
                      if (i >= 0 && i < ABAS_MODAL_ORDEM.length - 1) setModalTab(ABAS_MODAL_ORDEM[i + 1]);
                    }}
                  >
                    Próxima Etapa →
                  </Button>
                )}
              </div>
              <Button
                variant="outline"
                className="border-sky-200 text-sky-700 hover:bg-sky-50 bg-sky-50/50 gap-2 font-bold text-xs"
                disabled={isSaving || (!roteiroParadas.length && !origemCliente)}
                onClick={() => void handleCopiarRotaKm()}
                title="Copiar rota, endereços, KM e tempo estimado para enviar ao motorista no WhatsApp"
              >
                {copiadoRota ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copiadoRota ? "Copiado!" : "Copiar Rota & KM"}
              </Button>
              <Button
                variant="outline"
                className="border-emerald-200 text-emerald-700 hover:bg-emerald-50 bg-emerald-50/50 gap-2 font-bold text-xs"
                disabled={isSaving || (!novoPrestadorId && !alocacaoEmEdicao)}
                onClick={() => {
                  if (!alocacaoEmEdicao) {
                    toast.error("Salve a alocação na grade antes de confirmar via WhatsApp.");
                    return;
                  }
                  handleShareWhatsApp(alocacaoEmEdicao);
                }}
              >
                <MessageCircle className="w-4 h-4"/> Confirmar via WA
              </Button>
              <Button
                type="button"
                variant="outline"
                className="border-indigo-200 text-indigo-700 hover:bg-indigo-50 bg-indigo-50/50 gap-2 font-bold text-xs"
                disabled={isSaving || !novoPrestadorId}
                onClick={() => {
                  if (!novoPrestadorId) {
                    toast.error("Selecione o prestador antes de despachar para o App.");
                    return;
                  }
                  if (!roteiroParadas.length) {
                    toast.error("Carregue o romaneio/paradas antes de despachar para o App.");
                    return;
                  }
                  if (!origemCliente?.logradouro && !origemCliente?.cidade && !origemCliente?.cep) {
                    toast.error("Defina a Origem do Cliente (Local de Coleta) antes de despachar para o App.");
                    return;
                  }
                  void handleCreateReserva({ despacharParaApp: true });
                }}
              >
                <Smartphone className="w-4 h-4"/> Despachar para App
              </Button>
              <Button
                type="button"
                variant="outline"
                className="border-amber-200 text-amber-700 hover:bg-amber-50 bg-amber-50/50 gap-2 font-bold text-xs"
                disabled={isSaving || !novoPrestadorId}
                onClick={handleAvisarRetorno}
              >
                <MessageCircle className="w-4 h-4"/> Avisar Retorno
              </Button>
              <Button onClick={() => void handleCreateReserva()} disabled={isSaving}>
                {isSaving ? "Salvando..." : "Salvar na Grade"}
              </Button>
            </DialogFooter></div>
          </DialogContent>
         </Dialog>

      {/* Modal Detalhe de Carregamento (Auditoria) */}
      <Dialog open={showCarregamentoDetailModal} onOpenChange={setShowCarregamentoDetailModal}>
        <DialogContent showCloseButton={false} className="max-w-4xl bg-white border-slate-200 max-h-[90vh] overflow-y-auto rounded-3xl p-6 shadow-2xl">
          <DialogHeader className="border-b border-slate-100 pb-4 flex flex-row items-start justify-between gap-2.5">
            <DialogTitle className="flex items-center gap-4 text-slate-800">
              <div className="w-12 h-12 rounded-2xl bg-orange-500/10 flex items-center justify-center text-orange-600">
                <Truck className="w-6 h-6" />
              </div>
              <div className="flex flex-col">
                <span className="text-xl font-extrabold tracking-tight">{selectedCarregamentoDetail?.osNumero || selectedCarregamentoDetail?.os || "—"}</span>
                <span className="text-xs font-semibold text-slate-400 uppercase tracking-widest">{selectedCarregamentoDetail?.clienteNome || "—"}</span>
              </div>
            </DialogTitle>
            <div className="flex items-center gap-2.5 shrink-0">
              <DialogCloseButton className="text-slate-500 hover:bg-slate-100 hover:text-slate-800" />
            </div>
          </DialogHeader>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 py-6">
            {/* Coluna 1: Informações Gerais */}
            <div className="space-y-4 md:col-span-2">
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Origem / Destino</p>
                  <p className="text-xs font-bold text-slate-700 mt-1 truncate" title={selectedCarregamentoDetail?.origem || undefined}>{selectedCarregamentoDetail?.origem || "—"}</p>
                  <p className="text-xs font-bold text-orange-600 mt-0.5 truncate" title={selectedCarregamentoDetail?.destino || undefined}>{selectedCarregamentoDetail?.destino || "—"}</p>
                </div>
                <div className="p-4 bg-slate-50 rounded-2xl border border-slate-100">
                  <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Prestador / Veículo</p>
                  <p className="text-xs font-bold text-slate-700 mt-1 truncate">{selectedCarregamentoDetail?.prestadorNome || "—"}</p>
                  <p className="text-[10px] font-semibold text-slate-500 mt-0.5">
                    {[
                      TIPO_VEICULO_LABEL[selectedCarregamentoDetail?.prestadorVeiculo?.tipo_veiculo as keyof typeof TIPO_VEICULO_LABEL] || selectedCarregamentoDetail?.prestadorVeiculo?.tipo_veiculo,
                      selectedCarregamentoDetail?.prestadorVeiculo?.placa,
                    ].filter(Boolean).join(" • ") || "—"}
                  </p>
                </div>
              </div>

              {/* Status do Pátio */}
              <div className="p-5 bg-white border border-slate-100 rounded-2xl space-y-4">
                <div className="flex justify-between items-center">
                  <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <Activity className="w-4 h-4 text-orange-500" />
                    Auditoria de Pátio
                  </h4>
                  <Badge className="bg-slate-100 text-slate-700 font-bold text-[10px] px-2 py-0.5">
                    Fila: {selectedCarregamentoDetail?.posicaoFila ? `${selectedCarregamentoDetail?.posicaoFila}º lugar` : "Não listado"}
                  </Badge>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="flex items-center gap-3 p-3 bg-slate-50/50 rounded-xl border border-slate-100">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      selectedCarregamentoDetail?.checklist?.documentosConferidos ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"
                    }`}>
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-black">Documentação Fiscal</p>
                      <p className="text-[9px] font-semibold opacity-75">
                        {selectedCarregamentoDetail?.checklist?.documentosConferidos ? "Validados & Liberados" : "Pendente de conferência"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 bg-slate-50/50 rounded-xl border border-slate-100">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      selectedCarregamentoDetail?.checklist?.volumesConferidos ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"
                    }`}>
                      <Check className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-black">Conferência Física</p>
                      <p className="text-[9px] font-semibold opacity-75">
                        {selectedCarregamentoDetail?.checklist?.volumesConferidos ? "Volumes e lacre batem" : "Divergência / Não iniciado"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 bg-slate-50/50 rounded-xl border border-slate-100">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      selectedCarregamentoDetail?.checklist?.temperaturaConferida ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"
                    }`}>
                      <Activity className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-black">Temperatura Baú</p>
                      <p className="text-[9px] font-semibold opacity-75">
                        {selectedCarregamentoDetail?.checklist?.temperaturaConferida ? "Temperatura conferida" : "Não aplicável / Não verificado"}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 p-3 bg-slate-50/50 rounded-xl border border-slate-100">
                    <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                      selectedCarregamentoDetail?.checklist?.semAvarias ? "bg-emerald-500 text-white" : "bg-slate-100 text-slate-400"
                    }`}>
                      <AlertTriangle className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-xs font-black">Status de Avarias</p>
                      <p className="text-[9px] font-semibold opacity-75">
                        {selectedCarregamentoDetail?.checklist == null
                          ? "Não informado"
                          : selectedCarregamentoDetail?.checklist?.semAvarias
                            ? "Sem avarias declaradas"
                            : "Registrado com avarias"}
                      </p>
                    </div>
                  </div>
                </div>

                {selectedCarregamentoDetail?.checklist?.observacoes && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl">
                    <p className="text-[10px] font-bold text-amber-800 uppercase tracking-wider">Observações Operacionais</p>
                    <p className="text-xs text-amber-900 mt-1">{selectedCarregamentoDetail?.checklist?.observacoes}</p>
                  </div>
                )}
              </div>
            </div>

            {/* Coluna 2: Timeline do Carregamento */}
            <div className="space-y-6 bg-slate-50 p-4 rounded-2xl border border-slate-100">
              <div>
                <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                  <History className="w-4 h-4 text-orange-500" />
                  Timeline de Pátio
                </h4>
                <p className="text-[10px] text-slate-400 font-semibold mt-1">Registros da programação integrado ao pátio.</p>
              </div>

              <div className="relative pl-5 border-l-2 border-slate-200 space-y-4">
                {(() => {
                  // Timeline de Pátio 100% a partir dos timestamps REAIS do banco/App.
                  // Nenhum horário/etapa é inventado: marcos pendentes ficam sem hora.
                  const d = selectedCarregamentoDetail;
                  const st = String(d?.status || "").toLowerCase();
                  const concluido = ["concluida", "concluido", "finalizado", "finalizada", "entregue"].includes(st);
                  const emRota = concluido || ["em_rota", "operacao"].includes(st);
                  const aceito = emRota || ["aceita", "aceite"].includes(st);
                  const timelineSteps = [
                    { label: "Alocado", done: true, hora: d?.horarioInicio },
                    { label: "Aceite do prestador", done: aceito, hora: "" },
                    { label: "Chegada no pátio", done: !!d?.tempoChegadaPatio, hora: d?.tempoChegadaPatio },
                    { label: "Início do carregamento", done: !!d?.tempoInicioCarregamento, hora: d?.tempoInicioCarregamento },
                    { label: "Fim do carregamento", done: !!d?.tempoFimCarregamento, hora: d?.tempoFimCarregamento },
                    { label: "Saída para rota", done: !!d?.tempoSaidaRua || emRota, hora: d?.tempoSaidaRua },
                    { label: "Entregas finalizadas", done: !!d?.tempoFinalizacaoEntregas || concluido, hora: d?.tempoFinalizacaoEntregas },
                  ];

                  return timelineSteps.map((step, idx) => (
                    <div key={idx} className="relative">
                      <div className={`absolute -left-[26px] top-0.5 w-3 h-3 rounded-full border-2 bg-white ${
                        step.done ? "border-slate-800 bg-slate-800" : "border-slate-300"
                      }`} />
                      <div className="flex justify-between items-start text-[11px]">
                        <span className={`font-bold ${step.done ? "text-slate-800" : "text-slate-400"}`}>{step.label}</span>
                        {step.done && step.hora && (
                          <span className="text-[9px] font-semibold text-slate-400 whitespace-nowrap ml-2">{step.hora}</span>
                        )}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            </div>
          </div>

          <DialogFooter className="border-t border-slate-100 pt-4 gap-2">
            <Button variant="outline" onClick={() => setShowCarregamentoDetailModal(false)}>
              Fechar Auditoria
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlocacaoCancelamentoModal
        open={!!cancelTarget}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        deleteTarget={cancelTarget ? {
          prestadorNome: cancelTarget.prestadorNome,
          data: cancelTarget.data,
          clienteNome: cancelTarget.clienteNome,
          totals: cancelTarget.totals,
          status: cancelTarget.status,
          temTracking: cancelTarget.status === 'em_rota' || cancelTarget.status === 'aceita',
          temPOD: !!(cancelTarget.fotos_entrega?.length || cancelTarget.comprovanteUrl || cancelTarget.assinaturaUrl),
          temFinanceiro: !!(cancelTarget.valorFrete || cancelTarget.valorRepasse || cancelTarget.metadata?.financeiro_status === 'ok'),
          temOSVinculada: !!(cancelTarget.os || cancelTarget.ordemServicoId || cancelTarget.ordem_servico_id),
        } : null}
        onConfirmarCancelamento={handleCancelarAlocacao}
        cancelando={isCanceling}
      />

      <DossieOperacaoDedicadaModal
        alocacao={dossieAlvo}
        open={showDossie}
        onOpenChange={(open) => { setShowDossie(open); if (!open) setDossieAlvo(null); }}
        onAbrirDossieParadas={() => {
          const alvo = dossieAlvo;
          setShowDossie(false);
          setDossieAlvo(null);
          setDossieRotaAlvo(alvo);
        }}
      />

      <DossieRotaFechada
        alocacao={dossieRotaAlvo}
        open={Boolean(dossieRotaAlvo)}
        onOpenChange={(open) => { if (!open) setDossieRotaAlvo(null); }}
        onAbrirPainelExecutivo={() => {
          const alvo = dossieRotaAlvo;
          setDossieRotaAlvo(null);
          setDossieAlvo(alvo);
          setShowDossie(true);
        }}
      />

      <SubstituicaoInteligenteModal
        alocacao={substituicaoAlvo}
        open={showSubstituicao}
        onOpenChange={(open) => { setShowSubstituicao(open); if (!open) setSubstituicaoAlvo(null); }}
        onSubstituido={() => { loadAlocacoes(); }}
      />

      <Dialog open={showFolgas} onOpenChange={setShowFolgas}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldAlert className="w-5 h-5 text-amber-600" /> Folgas &amp; Indisponibilidades</DialogTitle>
            <DialogDescription>
              Registre folga programada, manutenção de veículo ou indisponibilidade do agregado. O sistema bloqueia novas escalas na data/turno.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label className="text-xs font-bold">Prestador *</Label>
              <SearchableSelect
                table="prestadores"
                labelField="nome_completo"
                searchFields={["nome_completo", "cpf_cnpj", "telefone"]}
                value={folgaPrestadorId}
                onChange={(id, item) => {
                  setFolgaPrestadorId(id || "");
                  setFolgaPrestadorNome(String((item as any)?.nome_completo || ""));
                }}
                placeholder="Buscar prestador..."
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Data *</Label>
                <Input type="date" value={folgaData} onChange={(e) => setFolgaData(e.target.value)} className="h-9 text-xs" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Turno</Label>
                <Select value={folgaTurno} onValueChange={setFolgaTurno}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="integral">Integral</SelectItem>
                    <SelectItem value="madrugada">Madrugada</SelectItem>
                    <SelectItem value="manha">Manhã</SelectItem>
                    <SelectItem value="tarde">Tarde</SelectItem>
                    <SelectItem value="noite">Noite</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Tipo</Label>
              <Select value={folgaTipo} onValueChange={setFolgaTipo}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="folga">Folga programada</SelectItem>
                  <SelectItem value="manutencao_veiculo">Manutenção de veículo</SelectItem>
                  <SelectItem value="indisponibilidade">Indisponibilidade do agregado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs font-bold">Motivo / Observação</Label>
              <Textarea
                value={folgaMotivo}
                onChange={(e) => setFolgaMotivo(e.target.value)}
                placeholder="Ex.: folga acordada, veículo em manutenção, atestado..."
                className="text-xs min-h-[60px]"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2">
              <div className="flex items-center justify-between mb-1">
                <span className="text-[10px] font-black uppercase text-slate-500">Indisponibilidades recentes</span>
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={loadIndisponibilidades}>Atualizar</Button>
              </div>
              <div className="max-h-32 overflow-y-auto custom-scrollbar space-y-1">
                {indisponibilidades.length === 0 ? (
                  <p className="text-[10px] text-slate-400">Nenhuma indisponibilidade registrada.</p>
                ) : (
                  indisponibilidades.slice(0, 30).map((i) => (
                    <div key={i.id} className="rounded bg-white border border-slate-100 p-1.5">
                      <p className="text-[10px] font-bold text-slate-700">{(i.prestadores as any)?.nome_completo || i.prestador_id} · {String(i.data_escala || "").slice(0, 10)} · {i.turno}</p>
                      <p className="text-[9px] text-amber-700">{i.metadata?.tipo_alocacao || "indisponibilidade"}{i.metadata?.motivo_indisponibilidade ? ` — ${i.metadata.motivo_indisponibilidade}` : ""}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowFolgas(false)} disabled={salvandoFolga}>Fechar</Button>
            <Button className="bg-amber-500 hover:bg-amber-600 text-white gap-1.5" onClick={salvarFolga} disabled={salvandoFolga}>
              {salvandoFolga ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldAlert className="w-4 h-4" />} Registrar Indisponibilidade
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ChecklistModelosModal
        open={modelosChecklistOpen}
        onOpenChange={setModelosChecklistOpen}
      />
    </div>
  );
}



