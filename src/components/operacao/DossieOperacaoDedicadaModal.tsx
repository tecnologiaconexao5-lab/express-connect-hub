/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogCloseButton,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import {
  FileText,
  FileCheck2,
  Download,
  Link2,
  Loader2,
  Truck,
  Clock,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Camera,
  Package,
  Gauge,
  Wallet,
  ClipboardList,
  Navigation,
  UserRound,
  Star,
  History,
  Timer,
  ListChecks,
  Image as ImageIcon,
  Flag,
  CircleDot,
  ShieldAlert,
  Maximize2,
} from "lucide-react";
import { Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { juntarEmails, resolverDestinatariosCliente } from "@/lib/clienteEmails";
import { enviarEmailCliente } from "@/services/email/zohoEmailService";
import { obterLabelStatus } from "./escalaStatus";
import {
  buscarTemposReaisAlocacao,
  formatarDuracaoMin,
  type TemposOperacionaisReais,
} from "@/services/escala/escalaTemposService";
import {
  type ComprovanteOSResumo,
  type PontoComprovanteOS,
} from "@/services/comprovantes/comprovantesService";
import {
  buscarRelatorioExecutivoOperacao,
  formatarDataHoraOperacao,
  formatarHoraOperacao,
  minutosEntreOperacao,
  parseInstanteOperacao,
  type RelatorioExecutivoJornada,
  type RelatorioExecutivoMidia,
  type RelatorioExecutivoTimelineItem,
} from "@/services/operacao/programacaoOperacionalService";
import { formatarDataHoraChecklistSP } from "@/lib/operacaoTempo";

/**
 * Relatório Executivo da Operação.
 * Visão completa e em tempo real da rotina: cabeçalho executivo (cliente e
 * unidade reais), métricas da jornada, checklist diário, fotos da carga/veículo
 * e entregas/POD parada a parada (fotos, canhotos, assinatura e devoluções).
 * Também registra a avaliação da operação e recalcula a nota média do prestador.
 */

export interface AlocacaoDossie {
  id: string;
  osId?: string;
  osNumero?: string;
  os?: string;
  clienteId?: string;
  clienteNome?: string;
  prestadorId?: string;
  prestadorNome?: string;
  data?: string;
  turno?: string;
  status?: string;
  horarioInicio?: string;
  horarioFim?: string;
  origem?: string;
  destino?: string;
  kmInicial?: number;
  kmFinal?: number;
  kmRodados?: number;
  receitaCliente?: number;
  repasse?: number;
  totals?: { total?: number };
  prestadorVeiculo?: { tipo_veiculo?: string; placa?: string };
  metadata?: Record<string, any>;
  [key: string]: any;
}

interface ChecklistRespostaView {
  id: string;
  etapa: string;
  titulo: string;
  rigor: string;
  concluido: boolean;
  horario: string | null;
  fotoUrl: string | null;
  valor: string | null;
}

interface OcorrenciaRota {
  id: string;
  descricao: string;
  status: string | null;
  protocolo: string | null;
  dataHora: string | null;
}

interface DossieDetalhe {
  alocacao: AlocacaoDossie | null;
  os: Record<string, any> | null;
  tempos: TemposOperacionaisReais | null;
  checklist: ChecklistRespostaView[];
  comprovante: ComprovanteOSResumo | null;
  pontosFallback: PontoComprovanteOS[];
  ocorrencias: OcorrenciaRota[];
  timeline: RelatorioExecutivoTimelineItem[];
  jornada: RelatorioExecutivoJornada | null;
  midiasExtras: RelatorioExecutivoMidia[];
  fotosCarga: RelatorioExecutivoMidia[];
  codigoAlocacao: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alocacao: AlocacaoDossie | null;
  onAbrirDossieParadas?: () => void;
}

const RIGOR_LABEL: Record<string, string> = {
  obrigatorio: "Obrigatório",
  condicional: "Condicional",
  informativo: "Informativo",
};

const RIGOR_TONE: Record<string, string> = {
  obrigatorio: "bg-rose-100 text-rose-700 border-rose-200",
  condicional: "bg-amber-100 text-amber-700 border-amber-200",
  informativo: "bg-slate-100 text-slate-700 border-slate-200",
};

const ETAPA_LABEL: Record<string, string> = {
  chegada: "Chegada",
  identificacao: "Identificação",
  veiculo: "Veículo",
  conservacao: "Conservação",
  seguranca: "Segurança",
  carregamento: "Carregamento",
  documentacao: "Documentação",
  saida: "Saída",
  execucao: "Execução",
  finalizacao: "Finalização",
  retorno: "Retorno",
  encerramento: "Encerramento",
};

function fmtBRL(v: number | null | undefined): string {
  const n = Number(v || 0);
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function fmtDataHora(v: string | null | undefined): string {
  return formatarDataHoraOperacao(v);
}

function fmtHora(v: string | null | undefined): string {
  return formatarHoraOperacao(v);
}

function fmtDataHoraChecklist(v: string | null | undefined): string {
  return formatarDataHoraChecklistSP(v);
}

function formatarCronometro(segundos: number): string {
  const total = Math.max(0, Math.floor(segundos));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

function minutosEntreHora(inicio: string | null | undefined, fim: string | null | undefined): number | null {
  const parse = (v?: string | null): number | null => {
    if (!v) return null;
    const m = String(v).match(/(\d{2}):(\d{2})/);
    if (!m) {
      const d = new Date(v);
      if (isNaN(d.getTime())) return null;
      return d.getHours() * 60 + d.getMinutes();
    }
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const a = parse(inicio);
  const b = parse(fim);
  if (a === null || b === null) return null;
  return b - a;
}

function ehPontoOrigem(p: PontoComprovanteOS): boolean {
  const tipo = String(p.tipo || "").toLowerCase();
  if (/coleta|origem|retirada/.test(tipo)) return true;
  return /origem do cliente|ponto de carregamento|^origem/i.test(`${p.rotulo || ""} ${p.nomeLocal || ""}`);
}

function enderecoOrigemAlocacao(aloc: Record<string, any> | null | undefined, os: Record<string, any> | null | undefined): string {
  const origem = aloc?.enderecoOrigem || aloc?.endereco_origem || aloc?.metadata?.endereco_origem;
  if (origem && typeof origem === "object") {
    const linha1 = [origem.logradouro, origem.numero].filter(Boolean).join(", ");
    const linha2 = [
      origem.bairro,
      origem.cidade && `${origem.cidade}${origem.uf ? `/${origem.uf}` : ""}`,
    ]
      .filter(Boolean)
      .join(" - ");
    const cep = origem.cep ? `CEP ${origem.cep}` : "";
    const montado = [linha1, linha2, cep].filter(Boolean).join(" • ");
    if (montado) return montado;
  }
  return (
    String(aloc?.origem || os?.endereco_origem || os?.origem || "").trim() ||
    "Endereço de origem não informado"
  );
}

function dataBaseAlocacao(alocacao: AlocacaoDossie | null): Date | null {
  if (!alocacao?.data) return null;
  const iso = String(alocacao.data);
  const d = new Date(iso.includes("T") ? iso : `${iso}T12:00:00`);
  return isNaN(d.getTime()) ? null : d;
}

function montarScheduled(alocacao: AlocacaoDossie | null): Date | null {
  const base = dataBaseAlocacao(alocacao);
  if (!base || !alocacao?.horarioInicio) return null;
  const m = String(alocacao.horarioInicio).match(/(\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(base);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d;
}

export default function DossieOperacaoDedicadaModal({ open, onOpenChange, alocacao, onAbrirDossieParadas }: Props) {
  const [carregando, setCarregando] = useState(false);
  const [copiandoLink, setCopiandoLink] = useState(false);
  const [detalhe, setDetalhe] = useState<DossieDetalhe | null>(null);
  // PROMPT B — avaliação do gestor e devolução do canhoto físico.
  const [avaliacaoNota, setAvaliacaoNota] = useState(0);
  const [avaliacaoComentario, setAvaliacaoComentario] = useState("");
  const [salvandoAvaliacao, setSalvandoAvaliacao] = useState(false);
  const [confirmandoCanhoto, setConfirmandoCanhoto] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [agoraMs, setAgoraMs] = useState(() => Date.now());

  const carregar = useCallback(async () => {
    if (!alocacao?.id) return;
    setCarregando(true);
    try {
      const dados = await buscarRelatorioExecutivoOperacao({
        alocacaoId: alocacao.id,
        osId: alocacao.osId || null,
        osNumero: alocacao.osNumero || alocacao.os || null,
        codigoAlocacao: undefined,
      });
      const alocRow = (dados.alocacao || {}) as Record<string, any>;
      const meta: Record<string, any> = {
        ...(alocacao.metadata || {}),
        ...((alocRow.metadata as Record<string, any> | undefined) || {}),
      };
      const osRes = dados.os;

      // Resolve o nome REAL do cliente via cliente_id (nunca "Cliente: —").
      let clienteNomeResolvido = String(alocacao.clienteNome || alocRow.cliente_nome || "").trim();
      const clienteIdResolvido = String(alocRow.cliente_id || alocacao.clienteId || "").trim();
      if (clienteIdResolvido && (!clienteNomeResolvido || clienteNomeResolvido === "—")) {
        const { data: cliRow } = await supabase
          .from("clientes")
          .select("nome_fantasia, razao_social")
          .eq("id", clienteIdResolvido)
          .maybeSingle();
        const nomeCli = (cliRow as any)?.nome_fantasia || (cliRow as any)?.razao_social;
        if (nomeCli) clienteNomeResolvido = String(nomeCli);
      }

      const unidadeResolvida =
        (osRes as any)?.unidade || meta?.unidade || meta?.unidade_carregamento || alocacao?.unidade || "—";

      const checklist: ChecklistRespostaView[] = dados.checklist.map((item) => ({
        id: item.id,
        etapa: item.etapa,
        titulo: item.titulo,
        rigor: item.rigor,
        concluido: item.concluido,
        horario: item.horario,
        fotoUrl: item.fotoUrl,
        valor: item.valor,
      }));

      setDetalhe({
        alocacao: {
          ...alocacao,
          ...alocRow,
          clienteNome: clienteNomeResolvido || alocacao.clienteNome || "—",
          unidade: unidadeResolvida,
          metadata: meta,
        },
        os: (osRes as Record<string, any>) || null,
        tempos: dados.tempos,
        checklist,
        comprovante: dados.comprovante,
        pontosFallback: dados.pontosFallback,
        ocorrencias: dados.ocorrencias,
        timeline: dados.timeline,
        jornada: dados.jornada,
        midiasExtras: dados.midiasExtras,
        fotosCarga: dados.fotosCarga || [],
        codigoAlocacao: dados.codigoAlocacao,
      });
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao carregar relatório executivo:", e);
      toast.error("Não foi possível carregar o relatório executivo desta operação.");
      setDetalhe(null);
    } finally {
      setCarregando(false);
    }
  }, [alocacao]);

  useEffect(() => {
    if (open && alocacao?.id) {
      carregar();
    } else if (!open) {
      setDetalhe(null);
    }
  }, [open, alocacao?.id, carregar]);

  // Cronômetro ao vivo (1s) — espera no CD / linha do tempo.
  useEffect(() => {
    if (!open) return;
    setAgoraMs(Date.now());
    const timer = setInterval(() => setAgoraMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  // Tempo real: qualquer atualização do App/TMS recarrega o relatório aberto.
  // Consolida vínculos por alocacao_id/codigo_alocacao e os_id/numero_os.
  useEffect(() => {
    if (!open || !alocacao?.id) return;
    const alocacaoId = alocacao.id;
    const osId = String(alocacao.osId || "").trim();
    const codigoAlocacao = String((alocacao as any).codigo_alocacao || (alocacao as any).codigoAlocacao || "").trim();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const agendar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void carregar(), 400);
    };
    let channel = supabase
      .channel(`relatorio-executivo-operacao-${alocacaoId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala", filter: `id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "entregas_protocolo", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs", filter: `operation_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "alocacao_checklist_respostas", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "eventos_oficiais", filter: `entity_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "ocorrencias", filter: `alocacao_id=eq.${alocacaoId}` }, agendar);
    if (codigoAlocacao) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala", filter: `codigo_alocacao=eq.${codigoAlocacao}` }, agendar);
    }
    if (osId) {
      channel = channel
        .on("postgres_changes", { event: "*", schema: "public", table: "ordens_servico", filter: `id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas", filter: `os_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "os_paradas", filter: `os_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "entregas_protocolo", filter: `ordem_servico_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs", filter: `os_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "eventos_oficiais", filter: `entity_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "ocorrencias", filter: `os_id=eq.${osId}` }, agendar)
        .on("postgres_changes", { event: "*", schema: "public", table: "portal_ocorrencias", filter: `os_id=eq.${osId}` }, agendar);
    }
    channel.subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [open, alocacao?.id, carregar]);

  const aloc = detalhe?.alocacao || alocacao;
  const os = detalhe?.os || null;
  const tempos = detalhe?.tempos || null;

  const auditoria = useMemo(() => {
    const a = aloc?.metadata?.auditoria;
    return Array.isArray(a) ? (a as Array<Record<string, unknown>>) : [];
  }, [aloc?.metadata]);

  const avaliacaoAtual = useMemo(() => {
    const av = aloc?.metadata?.avaliacao_operacao as Record<string, unknown> | undefined;
    return av && typeof av === "object" ? av : null;
  }, [aloc?.metadata]);

  const salvarAvaliacaoGestor = useCallback(async () => {
    if (!aloc?.id || avaliacaoNota < 1 || avaliacaoNota > 5) {
      toast.error("Selecione uma nota de 1 a 5 estrelas.");
      return;
    }
    setSalvandoAvaliacao(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const usuario = authData?.user?.email || authData?.user?.id || "gestor_operacional";
      const agora = new Date().toISOString();
      const metaAtual = (aloc.metadata || {}) as Record<string, unknown>;
      const prestadorId = String(aloc.prestadorId || aloc.prestador_id || "").trim() || null;
      const avaliacao = {
        nota: avaliacaoNota,
        comentario: avaliacaoComentario.trim(),
        data_hora: agora,
        origem: "gestor_operacional",
        usuario,
      };
      const historico = Array.isArray(metaAtual.auditoria) ? [...(metaAtual.auditoria as unknown[])] : [];
      historico.push({
        usuario,
        data_hora: agora,
        acao: "avaliacao",
        campo: "avaliacao_operacao",
        valor_anterior: metaAtual.avaliacao_operacao ?? null,
        valor_novo: avaliacao,
      });
      const { error } = await supabase
        .from("alocacoes_escala")
        .update({
          metadata: { ...metaAtual, avaliacao_operacao: avaliacao, auditoria: historico },
          updated_at: agora,
        })
        .eq("id", aloc.id);
      if (error) throw error;

      const { error: avaliacaoErr } = await supabase.from("portal_avaliacoes").insert({
        cliente_id: aloc.clienteId || aloc.cliente_id || null,
        os_id: aloc.osId || aloc.os_id || null,
        prestador_id: prestadorId,
        nota: avaliacaoNota,
        comentario: avaliacaoComentario.trim(),
        canal: "gestor_tms",
        metadata: { alocacao_id: aloc.id, origem: "gestor_operacional" },
      });
      if (avaliacaoErr) {
        console.warn("[RelatorioExecutivo] Falha ao inserir portal_avaliacoes:", avaliacaoErr.message);
      }

      // Recalcula automaticamente prestadores.nota_media com base nas avaliações.
      if (prestadorId) {
        const { error: rpcErr } = await supabase.rpc("f_recalcular_nota_media_prestador", {
          p_prestador_id: prestadorId,
        });
        if (rpcErr) {
          const { data: avaliacoes } = await supabase
            .from("portal_avaliacoes")
            .select("nota")
            .eq("prestador_id", prestadorId)
            .not("nota", "is", null);
          const notas = (avaliacoes || [])
            .map((r: any) => Number(r.nota))
            .filter((n: number) => Number.isFinite(n));
          const notaMedia =
            notas.length > 0
              ? Number((notas.reduce((s: number, n: number) => s + n, 0) / notas.length).toFixed(2))
              : null;
          await supabase.from("prestadores").update({ nota_media: notaMedia }).eq("id", prestadorId);
        }
      }

      toast.success("Avaliação registrada e Nota Média do prestador atualizada.");
      setAvaliacaoComentario("");
      await carregar();
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao avaliar:", e);
      toast.error("Não foi possível registrar a avaliação.");
    } finally {
      setSalvandoAvaliacao(false);
    }
  }, [aloc, avaliacaoNota, avaliacaoComentario, carregar]);

  const confirmarDevolucaoCanhoto = useCallback(async () => {
    if (!aloc?.id) return;
    const recebedor = window.prompt("Nome do recebedor interno na base:")?.trim();
    if (!recebedor) return;
    setConfirmandoCanhoto(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const usuario = authData?.user?.email || authData?.user?.id || "base";
      const agora = new Date().toISOString();
      const metaAtual = (aloc.metadata || {}) as Record<string, unknown>;
      const historico = Array.isArray(metaAtual.auditoria) ? [...(metaAtual.auditoria as unknown[])] : [];
      historico.push({
        usuario,
        data_hora: agora,
        acao: "canhoto_devolucao",
        campo: "canhoto_fisico_devolvido",
        valor_anterior: !!metaAtual.canhoto_fisico_devolvido,
        valor_novo: true,
      });
      const { error } = await supabase
        .from("alocacoes_escala")
        .update({
          metadata: {
            ...metaAtual,
            canhoto_fisico_devolvido: true,
            canhoto_devolvido_por: recebedor,
            canhoto_devolvido_em: agora,
            auditoria: historico,
          },
          updated_at: agora,
        })
        .eq("id", aloc.id);
      if (error) throw error;
      // Atualiza também o POD físico (best effort).
      await supabase
        .from("delivery_proofs")
        .update({
          canhoto_fisico_devolvido: true,
          canhoto_devolvido_por: recebedor,
          canhoto_devolvido_em: agora,
        })
        .eq("operation_id", aloc.id);
      toast.success("Devolução do canhoto físico confirmada.");
      await carregar();
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao confirmar canhoto:", e);
      toast.error("Não foi possível confirmar a devolução do canhoto.");
    } finally {
      setConfirmandoCanhoto(false);
    }
  }, [aloc, carregar]);

  const header = useMemo(() => {
    const meta = aloc?.metadata || {};
    const osNumero = os?.numero || aloc?.osNumero || aloc?.os || "—";
    const oc = meta.numeroOC || meta.romaneio || meta.numero_oc || null;
    const cliente = aloc?.clienteNome || meta.clienteNome || os?.cliente || "—";
    const unidade = aloc?.unidade || os?.unidade || meta.unidade || meta.unidade_carregamento || "—";
    const prestador = aloc?.prestadorNome || meta.prestadorNome || "—";
    const tipoVeiculo = aloc?.prestadorVeiculo?.tipo_veiculo || os?.tipo_veiculo || os?.veiculo_alocado || "—";
    const placa = aloc?.prestadorVeiculo?.placa || os?.placa_alocada || "—";
    const status = obterLabelStatus(aloc?.status || os?.status || "");
    return { osNumero, oc, cliente, unidade, prestador, tipoVeiculo, placa, status };
  }, [aloc, os]);

  const metricas = useMemo(() => {
    const meta = aloc?.metadata || {};
    const appMeta = ((meta.app_motorista as Record<string, any> | undefined) || {}) as Record<string, any>;
    const jornada = detalhe?.jornada || null;
    const scheduled = montarScheduled(aloc);
    const chegadaRealRaw =
      jornada?.chegadaReal ||
      appMeta.chegada_origem_em ||
      meta.chegada_origem_em ||
      appMeta.cheguei_coleta_em ||
      meta.tempoChegadaPatio ||
      tempos?.chegadaOrigem ||
      null;
    const chegadaReal = chegadaRealRaw ? new Date(chegadaRealRaw) : null;

    let atrasoMin: number | null = null;
    if (scheduled && chegadaRealRaw) {
      const diff = minutosEntreHora(aloc?.horarioInicio, fmtHora(chegadaRealRaw));
      if (diff !== null) atrasoMin = diff;
    } else if (scheduled && !chegadaRealRaw) {
      const diff = Math.floor((Date.now() - scheduled.getTime()) / 60000);
      atrasoMin = diff > 0 ? diff : 0;
    }

    const inicioCarregamento =
      jornada?.inicioCarregamento ||
      appMeta.carregamento_iniciado_em ||
      appMeta.inicio_carregamento_em ||
      meta.tempoInicioCarregamento ||
      tempos?.inicioCarregamento ||
      null;
    const fimCarregamento =
      jornada?.fimCarregamento ||
      appMeta.carregamento_finalizado_em ||
      appMeta.fim_carregamento_em ||
      meta.tempoFimCarregamento ||
      tempos?.fimCarregamento ||
      null;
    const aguardeMin =
      minutosEntreOperacao(chegadaRealRaw, inicioCarregamento) ??
      tempos?.tempoAguardandoMin ??
      minutosEntreOperacao(meta.tempoChegadaPatio, meta.tempoInicioCarregamento);
    const carregamentoMin =
      minutosEntreOperacao(inicioCarregamento, fimCarregamento) ??
      tempos?.tempoCarregamentoMin ??
      minutosEntreOperacao(meta.tempoInicioCarregamento, meta.tempoFimCarregamento);
    const saidaRota =
      jornada?.saidaRota ||
      appMeta.saida_origem_em ||
      meta.saida_origem_em ||
      appMeta.saiu_rota_em ||
      meta.tempoSaidaRua ||
      tempos?.saidaRota ||
      null;
    const encerramento =
      jornada?.encerramento ||
      meta.tempoFinalizacaoEntregas ||
      tempos?.finalizacao ||
      aloc?.data_finalizacao ||
      null;

    const kmInicial =
      jornada?.kmInicial ??
      (meta.kmInicial !== undefined ? Number(meta.kmInicial) : null) ??
      (aloc?.kmInicial !== undefined ? Number(aloc?.kmInicial) : null);
    const kmFinal =
      jornada?.kmFinal ??
      (meta.kmFinal !== undefined ? Number(meta.kmFinal) : null) ??
      (aloc?.kmFinal !== undefined ? Number(aloc?.kmFinal) : null);
    const kmRodado =
      jornada?.kmRodado ??
      (aloc?.kmRodados !== undefined ? Number(aloc?.kmRodados) : null) ??
      (kmFinal !== null && kmInicial !== null && kmFinal >= kmInicial ? kmFinal - kmInicial : null);

    const receita = Number(aloc?.receitaCliente ?? meta?.totals?.cliente?.total ?? 0) || 0;
    const repasse = Number(aloc?.repasse ?? meta?.totals?.prestador?.total ?? aloc?.totals?.total ?? 0) || 0;
    const margem = receita - repasse;

    // Cronômetro ao vivo SOMENTE enquanto aguarda o carregamento.
    // Encerra ao iniciar carregamento/sair para rota ou quando a operação já
    // está em rota/concluída/finalizada (não conta eternamente).
    const statusAlocNorm = String(aloc?.status || os?.status || "").toLowerCase();
    const saiuDaEspera =
      Boolean(saidaRota) ||
      Boolean(inicioCarregamento) ||
      Boolean(fimCarregamento) ||
      Boolean(aloc?.finalizada) ||
      ["em_rota", "operacao", "concluida", "concluido", "finalizada", "finalizado", "entregue"].includes(
        statusAlocNorm,
      );
    const chegadaTs = chegadaRealRaw ? parseInstanteOperacao(chegadaRealRaw)?.getTime() ?? NaN : NaN;
    const aguardandoAtivo =
      Boolean(chegadaRealRaw) &&
      !saiuDaEspera &&
      Number.isFinite(chegadaTs);
    const segundosAguardando = aguardandoAtivo
      ? Math.max(0, Math.floor((agoraMs - chegadaTs) / 1000))
      : null;
    const cronometroAguardando =
      segundosAguardando !== null ? formatarCronometro(segundosAguardando) : null;
    const aguardeConcluido = !aguardandoAtivo && (aguardeMin !== null || saiuDaEspera);

    return {
      agendado: fmtHora(jornada?.agendado || aloc?.horarioInicio) || "—",
      chegadaReal: chegadaRealRaw ? fmtHora(chegadaRealRaw) : "—",
      chegadaRealTimestamp: chegadaRealRaw,
      atrasoMin,
      aguardeMin,
      carregamentoMin,
      inicioCarregamento,
      fimCarregamento,
      saidaRota,
      encerramento,
      kmInicial,
      kmFinal,
      kmRodado,
      receita,
      repasse,
      margem,
      aguardandoAtivo,
      segundosAguardando,
      cronometroAguardando,
      aguardeConcluido,
      saiuDaEspera,
    };
  }, [aloc, os, tempos, detalhe?.jornada, agoraMs]);

  // Prefere as paradas REAIS de rota_paradas (pontosFallback, já enriquecidos
  // e vinculados por parada_id); o comprovante só é usado se não houver paradas.
  const pontos: PontoComprovanteOS[] = useMemo(() => {
    const fallback = detalhe?.pontosFallback || [];
    if (fallback.length > 0) return fallback;
    if (detalhe?.comprovante && detalhe.comprovante.pontos.length > 0) return detalhe.comprovante.pontos;
    return [];
  }, [detalhe]);

  const midiasRelatorio = useMemo<LightboxMedia[]>(() => {
    const lista: LightboxMedia[] = [];
    const push = (url?: string | null, label?: string) => {
      if (url) lista.push({ url, label: label || "Evidência" });
    };
    for (const item of detalhe?.checklist || []) {
      push(item.fotoUrl, `Checklist — ${item.titulo}`);
    }
    for (const midia of detalhe?.fotosCarga || []) {
      push(midia.url, midia.label || "Foto do Veículo Carregado / Carga");
    }
    for (const midia of detalhe?.midiasExtras || []) {
      push(midia.url, midia.label);
    }
    for (const p of pontos) {
      for (const ev of p.evidencia || []) push(ev.url, ev.label);
      push(p.canhotoFrenteUrl, "Canhoto / NF Assinada — Frente");
      push(p.canhotoVersoUrl, "Canhoto / NF Assinada — Verso");
    }
    const vistos = new Set<string>();
    return lista.filter((m) => {
      if (vistos.has(m.url)) return false;
      vistos.add(m.url);
      return true;
    });
  }, [detalhe, pontos, aloc]);

  const fotosCarga = detalhe?.fotosCarga || [];

  const pontoOrigem = useMemo(() => pontos.find(ehPontoOrigem) || null, [pontos]);
  const paradasEntrega = useMemo(() => pontos.filter((p) => !ehPontoOrigem(p)), [pontos]);
  const cdConcluido = Boolean(
    metricas.fimCarregamento || metricas.saidaRota || metricas.saiuDaEspera,
  );

  const origemEndereco = useMemo(
    () => pontoOrigem?.enderecoCompleto || enderecoOrigemAlocacao(aloc, os),
    [pontoOrigem, aloc, os],
  );

  const fotosCd = useMemo(() => {
    const lista: Array<{ url: string; label: string; dataHora?: string | null }> = [];
    const push = (url?: string | null, label?: string, dataHora?: string | null) => {
      if (url) lista.push({ url, label: label || "Evidência do CD", dataHora: dataHora || null });
    };
    for (const m of detalhe?.midiasExtras || []) {
      const cat = String(m.categoria || "").toLowerCase();
      const label = String(m.label || "");
      if (cat === "chegada" || cat === "carga" || cat === "checklist" || /chegada|carreg|carga|checklist/i.test(label)) {
        push(m.url, m.label, m.dataHora);
      }
    }
    for (const m of detalhe?.fotosCarga || []) {
      push(m.url, m.label || "Foto do Veículo Carregado / Carga", m.dataHora);
    }
    for (const ev of pontoOrigem?.evidencia || []) {
      push(ev.url, ev.label || "Evidência do CD");
    }
    const vistos = new Set<string>();
    return lista.filter((f) => {
      if (vistos.has(f.url)) return false;
      vistos.add(f.url);
      return true;
    });
  }, [detalhe, pontoOrigem]);

  const alertasOperacionais = useMemo(() => detalhe?.ocorrencias || [], [detalhe]);

  const etapasTimeline = useMemo(() => {
    const totalParadas = pontos.length;
    const concluidas = pontos.filter((p) => p.statusConcluido).length;
    const devolucoes = pontos.filter((p) =>
      /devolu|nao_entregue|não_entregue|insucesso/i.test(`${p.statusLabel} ${p.observacao || ""}`),
    ).length;
    const entregues = Math.max(0, concluidas - devolucoes);
    const checklistTotal = detalhe?.checklist.length || 0;
    const checklistOk = detalhe?.checklist.filter((c) => c.concluido).length || 0;
    const checklistHorario =
      detalhe?.checklist.find((c) => c.concluido && c.horario)?.horario ||
      detalhe?.checklist.find((c) => c.horario)?.horario ||
      null;
    const checklistTitulos = (detalhe?.checklist || [])
      .filter((c) => c.concluido)
      .slice(0, 4)
      .map((c) => c.titulo)
      .join(" · ");
    const horarioFotoCarga = fotosCarga.find((f) => f.dataHora)?.dataHora || null;
    const protocoloDevolucao =
      detalhe?.ocorrencias.find((o) => o.protocolo)?.protocolo ||
      (devolucoes > 0 ? "—" : null);
    const ultimaBaixaParada =
      pontos
        .map((p) => p.dataHora)
        .filter(Boolean)
        .sort((a, b) => (new Date(String(b)).getTime() || 0) - (new Date(String(a)).getTime() || 0))[0] || null;

    const statusChegada = metricas.chegadaRealTimestamp ? "concluido" : "pendente";
    const pontualidade =
      metricas.atrasoMin === null
        ? null
        : metricas.atrasoMin > 0
          ? `Atraso de ${metricas.atrasoMin} min`
          : "No Prazo";

    return [
      {
        id: "chegada",
        titulo: "Chegada no CD / Origem",
        icone: <MapPin className="w-4 h-4" />,
        dataHora: metricas.chegadaRealTimestamp,
        status: statusChegada as "concluido" | "ativo" | "pendente",
        descricao: metricas.chegadaRealTimestamp
          ? `Chegada registrada às ${fmtHora(metricas.chegadaRealTimestamp)}${pontualidade ? ` · Pontualidade: ${pontualidade}` : ""}`
          : "Aguardando registro de chegada pelo App do motorista.",
        didatica: "Primeira etapa executada pelo App ao chegar no CD/origem.",
      },
      {
        id: "aguardando-carregamento",
        titulo: "Tempo Aguardando Carregamento",
        icone: <Timer className="w-4 h-4" />,
        dataHora: metricas.inicioCarregamento || metricas.saidaRota || metricas.chegadaRealTimestamp,
        status: metricas.aguardandoAtivo
          ? ("ativo" as const)
          : metricas.aguardeMin !== null
            ? ("concluido" as const)
            : ("pendente" as const),
        descricao: metricas.aguardandoAtivo
          ? `Aguardando carregamento há ${metricas.cronometroAguardando}`
          : metricas.aguardeMin !== null
            ? `Tempo aguardando concluído: ${formatarDuracaoMin(metricas.aguardeMin)}`
            : metricas.aguardeConcluido
              ? "Aguardando carregamento: concluído."
              : metricas.chegadaRealTimestamp
                ? "Sem registro de início de carregamento/saída para rota."
                : "Aguardando registro de chegada pelo App do motorista.",
        didatica: "Tempo entre a chegada no CD e o início do carregamento/saída para a rota.",
      },
      {
        id: "checklist",
        titulo: "Checklist Diário Pré-Rota",
        icone: <ListChecks className="w-4 h-4" />,
        dataHora: checklistHorario,
        status:
          checklistTotal > 0 && checklistOk > 0
            ? ("concluido" as const)
            : checklistTotal > 0
              ? ("ativo" as const)
              : ("pendente" as const),
        descricao:
          checklistTotal > 0
            ? `${checklistOk}/${checklistTotal} itens verificados${checklistTitulos ? ` · ${checklistTitulos}` : ""}`
            : "Nenhum checklist diário registrado ainda.",
        didatica: "Verificações obrigatórias do veículo e da carga antes de sair do CD.",
      },
      {
        id: "veiculo-carregado",
        titulo: "Veículo Carregado",
        icone: <ImageIcon className="w-4 h-4" />,
        dataHora: horarioFotoCarga || metricas.fimCarregamento || metricas.inicioCarregamento,
        status:
          fotosCarga.length > 0
            ? ("concluido" as const)
            : metricas.fimCarregamento || metricas.inicioCarregamento
              ? ("ativo" as const)
              : ("pendente" as const),
        descricao:
          fotosCarga.length > 0
            ? `${fotosCarga.length} foto(s) da carga registrada(s)${horarioFotoCarga ? ` às ${fmtHora(horarioFotoCarga)}` : ""}`
            : "Aguardando envio do motorista (foto do veículo carregado).",
        didatica: "Registro fotográfico da carga/veículo carregado antes da saída.",
      },
      {
        id: "km-inicial-saida",
        titulo: "KM Inicial & Início da Rota",
        icone: <Flag className="w-4 h-4" />,
        dataHora: metricas.saidaRota,
        status: metricas.saidaRota ? ("concluido" as const) : ("pendente" as const),
        descricao: metricas.saidaRota
          ? `KM inicial: ${metricas.kmInicial !== null ? `${metricas.kmInicial} km` : "0 km (roteiro calculado pelo sistema)"} · Saída às ${fmtHora(metricas.saidaRota)}`
          : "Aguardando registro de KM inicial e início da rota.",
        didatica: "Odômetro inicial e horário em que o motorista saiu para a rua.",
      },
      {
        id: "execucao-paradas",
        titulo: "Execução das Paradas",
        icone: <CircleDot className="w-4 h-4" />,
        dataHora: ultimaBaixaParada,
        status:
          totalParadas > 0 && concluidas >= totalParadas
            ? ("concluido" as const)
            : totalParadas > 0
              ? ("ativo" as const)
              : ("pendente" as const),
        descricao:
          totalParadas > 0
            ? `${concluidas} de ${totalParadas} parada(s) concluída(s) · ${entregues} entregue(s) · ${devolucoes} devolução(ões)/insucesso(s)`
            : "Nenhuma parada registrada para esta operação.",
        didatica: "Progresso em tempo real das entregas/coletas com recebedor e horário.",
      },
      {
        id: "encerramento",
        titulo: "Encerramento & Eventuais Devoluções",
        icone: <CheckCircle2 className="w-4 h-4" />,
        dataHora: metricas.encerramento,
        status: metricas.encerramento
          ? ("concluido" as const)
          : devolucoes > 0
            ? ("ativo" as const)
            : ("pendente" as const),
        descricao: `KM final: ${metricas.kmFinal ?? "—"} · KM rodado: ${metricas.kmRodado ?? "—"}${
          devolucoes > 0 ? ` · ${devolucoes} devolução(ões) · Protocolo: ${protocoloDevolucao || "—"}` : ""
        }`,
        didatica: "Fechamento da operação: odômetro final, quilometragem rodada e devoluções.",
      },
    ];
  }, [metricas, pontos, detalhe, fotosCarga]);

  const copiarLinkCliente = useCallback(async () => {
    if (!aloc?.id) return;
    setCopiandoLink(true);
    try {
      const metaAtual = (detalhe?.alocacao?.metadata || aloc?.metadata || {}) as Record<string, any>;
      let token = metaAtual.token_acompanhamento as string | undefined;
      if (!token) {
        token =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID().replace(/-/g, "")
            : `${Date.now()}${Math.random().toString(36).slice(2)}`;
        const { error } = await supabase
          .from("alocacoes_escala")
          .update({
            metadata: {
              ...metaAtual,
              token_acompanhamento: token,
              token_acompanhamento_gerado_em: new Date().toISOString(),
            },
            updated_at: new Date().toISOString(),
          })
          .eq("id", aloc.id);
        if (error) throw error;
        setDetalhe((prev) =>
          prev
            ? {
                ...prev,
                alocacao: prev.alocacao
                  ? { ...prev.alocacao, metadata: { ...metaAtual, token_acompanhamento: token } }
                  : prev.alocacao,
              }
            : prev,
        );
      }
      const link = `${window.location.origin}/acompanhamento-cliente/${token}`;
      await navigator.clipboard.writeText(link);
      toast.success("Link do cliente copiado para a área de transferência.");
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao gerar link:", e);
      toast.error("Não foi possível gerar/copiar o link do cliente.");
    } finally {
      setCopiandoLink(false);
    }
  }, [aloc, detalhe]);

  const baixarPdf = useCallback(() => {
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 14;
      let y = 18;

      const garantirEspaco = (altura: number) => {
        if (y + altura > pageH - 14) {
          doc.addPage();
          y = 18;
        }
      };
      const linha = (texto: string, opts?: { size?: number; bold?: boolean; color?: [number, number, number] }) => {
        doc.setFontSize(opts?.size ?? 9);
        doc.setFont("helvetica", opts?.bold ? "bold" : "normal");
        if (opts?.color) doc.setTextColor(...opts.color);
        else doc.setTextColor(30, 41, 59);
        const partes = doc.splitTextToSize(texto, pageW - margin * 2);
        for (const parte of partes) {
          garantirEspaco(6);
          doc.text(parte, margin, y);
          y += 5;
        }
      };
      const tituloBloco = (texto: string) => {
        garantirEspaco(12);
        y += 3;
        doc.setFillColor(59, 30, 109);
        doc.roundedRect(margin, y - 4, pageW - margin * 2, 8, 1.5, 1.5, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.text(texto, margin + 3, y + 1.5);
        y += 9;
      };

      doc.setFillColor(59, 30, 109);
      doc.rect(0, 0, pageW, 26, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(15);
      doc.setFont("helvetica", "bold");
      doc.text("PAINEL AO VIVO & EXECUTIVO", margin, 12);
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.text(`OS ${header.osNumero}${header.oc ? `  ·  OC ${header.oc}` : ""}`, margin, 19);
      y = 34;

      tituloBloco("CABEÇALHO EXECUTIVO");
      linha(`OS / OC: ${header.osNumero}${header.oc ? ` / ${header.oc}` : ""}`, { bold: true });
      linha(`Cliente: ${header.cliente}`);
      linha(`Unidade: ${header.unidade}`);
      linha(`Prestador: ${header.prestador}`);
      linha(`Veículo / Placa: ${header.tipoVeiculo} · ${header.placa}`);
      linha(`Status: ${header.status}`);

      tituloBloco("MÉTRICAS REAIS DA JORNADA");
      linha(`Horário agendado: ${metricas.agendado}   ·   Chegada real: ${metricas.chegadaReal}`);
      linha(
        metricas.atrasoMin === null
          ? "Pontualidade: —"
          : metricas.atrasoMin > 0
            ? `Pontualidade: ATRASO DE ${metricas.atrasoMin} min`
            : "Pontualidade: NO PRAZO",
      );
      linha(
        `Tempo de aguarde no pátio: ${
          metricas.aguardandoAtivo
            ? `Aguardando carregamento há ${metricas.cronometroAguardando}`
            : metricas.aguardeMin !== null
              ? formatarDuracaoMin(metricas.aguardeMin)
              : metricas.aguardeConcluido
                ? "Concluído"
                : "Não registrado"
        }`,
      );
      linha(`Tempo de carregamento: ${metricas.carregamentoMin === null ? "—" : formatarDuracaoMin(metricas.carregamentoMin)}`);
      linha(`Saída para rota: ${fmtHora(metricas.saidaRota)}   ·   Encerramento: ${fmtHora(metricas.encerramento)}`);
      linha(`KM inicial: ${metricas.kmInicial ?? "—"}   ·   KM final: ${metricas.kmFinal ?? "—"}   ·   KM rodado: ${metricas.kmRodado ?? "—"}`);
      linha(`Receita: ${fmtBRL(metricas.receita)}   ·   Repasse: ${fmtBRL(metricas.repasse)}   ·   Margem: ${fmtBRL(metricas.margem)}`);

      tituloBloco("FOTO DO VEÍCULO CARREGADO / CARGA");
      linha(
        fotosCarga.length > 0
          ? `Registrada às ${fmtHora(fotosCarga.find((f) => f.dataHora)?.dataHora)} · ${fotosCarga.length} foto(s)`
          : "Aguardando envio do motorista",
      );

      tituloBloco("LINHA DO TEMPO DA OPERAÇÃO");
      for (const etapa of etapasTimeline) {
        const statusTxt = etapa.status === "concluido" ? "[OK]" : etapa.status === "ativo" ? "[AO VIVO]" : "[--]";
        linha(`${statusTxt} ${etapa.titulo} · ${etapa.dataHora ? fmtHora(etapa.dataHora) : "--:--"} — ${etapa.descricao}`);
      }

      tituloBloco("CHECKLISTS EXECUTADOS NA ROTINA");
      if (!detalhe?.checklist || detalhe.checklist.length === 0) {
        linha("Nenhuma resposta de checklist registrada para esta operação.");
      } else {
        for (const item of detalhe.checklist) {
          linha(
            `${item.concluido ? "[OK]" : "[--]"} ${ETAPA_LABEL[item.etapa] || item.etapa} · ${item.titulo} (${RIGOR_LABEL[item.rigor] || item.rigor}) — ${fmtHora(item.horario)}`,
          );
        }
      }

      tituloBloco("ENTREGAS, MATERIAL, CANHOTOS & DEVOLUÇÕES");
      if (pontos.length === 0) {
        linha("Nenhuma parada de entrega registrada para esta operação.");
      } else {
        for (const p of pontos) {
          linha(`${String(p.sequencia).padStart(2, "0")} · ${p.rotulo} — ${p.statusLabel}`, { bold: true });
          linha(`Endereço: ${p.enderecoCompleto}`);
          linha(`Recebedor: ${p.recebedor || "—"}${p.documentoRecebedor ? ` (${p.documentoRecebedor})` : ""}  ·  Baixa: ${fmtDataHora(p.dataHora)}`);
          if (p.observacao) linha(`Observação: ${p.observacao}`);
          if (p.evidencia.length > 0) {
            linha(`Evidências: ${p.evidencia.map((e) => e.label).join(", ")}`);
          }
        }
      }

      if (detalhe?.ocorrencias && detalhe.ocorrencias.length > 0) {
        tituloBloco("OCORRÊNCIAS / DEVOLUÇÕES");
        for (const o of detalhe.ocorrencias) {
          linha(`${o.descricao}${o.protocolo ? ` · Protocolo: ${o.protocolo}` : ""} — ${fmtDataHora(o.dataHora)}`);
        }
      }

      garantirEspaco(10);
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      doc.text(`Relatório gerado em ${new Date().toLocaleString("pt-BR")} · Conexão Express`, margin, pageH - 8);

      const nome = `Relatorio-Executivo-Operacao-${String(header.osNumero).replace(/[^\w-]+/g, "_")}.pdf`;
      doc.save(nome);
      toast.success("Relatório PDF gerado com sucesso.");
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao gerar PDF:", e);
      toast.error("Não foi possível gerar o PDF do relatório.");
    }
  }, [header, metricas, detalhe, pontos, etapasTimeline, fotosCarga]);

  const [enviandoEmail, setEnviandoEmail] = useState(false);

  const enviarRelatorioEmail = useCallback(async () => {
    if (!alocacao || enviandoEmail) return;
    setEnviandoEmail(true);
    try {
      const clienteId = String(aloc?.clienteId || aloc?.cliente_id || os?.cliente_id || "").trim();
      const clienteNome = String(header.cliente || "").trim();
      let cli: Record<string, unknown> | null = null;
      if (clienteId) {
        const { data } = await supabase.from("clientes").select("*").eq("id", clienteId).maybeSingle();
        if (data) cli = data as Record<string, unknown>;
      }
      if (!cli && clienteNome && clienteNome !== "—") {
        const { data } = await supabase
          .from("clientes")
          .select("*")
          .or(`razao_social.ilike.${clienteNome},nome_fantasia.ilike.${clienteNome}`)
          .limit(1)
          .maybeSingle();
        if (data) cli = data as Record<string, unknown>;
      }
      const dest = resolverDestinatariosCliente(cli || {}, "operacional");
      const para = dest.para[0];
      if (!para) {
        toast.error("Cliente sem e-mail cadastrado para envio do relatório.");
        return;
      }
      const resposta = await enviarEmailCliente(
        para,
        clienteNome || "Cliente",
        "geral",
        {
          assunto: `Relatório Executivo da Operação — ${header.osNumero || ""}`,
          mensagem: `Segue o Relatório Executivo da Operação ${header.osNumero || ""} — cliente ${clienteNome || ""} — unidade ${header.unidade || ""}.`,
          cliente: clienteNome,
          unidade: header.unidade,
          os: header.osNumero,
          paradas: pontos.length,
        },
        juntarEmails([...dest.para.slice(1), ...dest.cc]),
      );
      if (resposta.success) {
        toast.success(dest.cc.length > 0 ? `Relatório enviado com ${dest.cc.length} e-mail(s) em cópia.` : "Relatório enviado por e-mail.");
      } else {
        toast.error(resposta.error || resposta.reason || "Não foi possível enviar o e-mail.");
      }
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao enviar e-mail:", e);
      toast.error("Não foi possível enviar o Relatório Executivo por e-mail.");
    } finally {
      setEnviandoEmail(false);
    }
  }, [alocacao, aloc, os, header, pontos.length, enviandoEmail]);

  if (!alocacao) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[98vw] max-w-none h-[96vh] flex flex-col gap-0 overflow-hidden p-0 bg-slate-50">
        <DialogTitle className="sr-only">Painel Ao Vivo &amp; Executivo</DialogTitle>
        <DialogDescription className="sr-only">
          Visão completa da rotina: métricas, checklist diário, evidências e entregas.
        </DialogDescription>

        {/* Cabeçalho executivo */}
        <div className="shrink-0 bg-[#3B1E6D] text-white px-5 py-3 border-b-2 border-orange-500">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-orange-300 shrink-0" />
                <h2 className="text-base font-black tracking-tight">Painel Ao Vivo &amp; Executivo</h2>
                <span className="text-[10px] font-bold bg-white/15 px-2 py-0.5 rounded-full uppercase">{header.status}</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/85 font-semibold">
                <span>OS: <b className="text-white">{header.osNumero}</b>{header.oc ? ` · OC: ${header.oc}` : ""}</span>
                <span>Cliente: <b className="text-white">{header.cliente}</b></span>
                <span>Unidade: <b className="text-white">{header.unidade}</b></span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/85 font-semibold">
                <span className="flex items-center gap-1"><UserRound className="w-3 h-3" /> {header.prestador}</span>
                <span className="flex items-center gap-1"><Truck className="w-3 h-3" /> {header.tipoVeiculo} · <span className="font-mono uppercase">{header.placa}</span></span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onAbrirDossieParadas && (
                <Button size="sm" variant="secondary" className="gap-1.5 h-8 text-xs" onClick={onAbrirDossieParadas}>
                  <FileCheck2 className="w-3.5 h-3.5" /> Ver Paradas &amp; Evidências
                </Button>
              )}
              <a
                href="/torre-controle"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/25 bg-white/10 px-3 text-xs font-semibold text-white hover:bg-white/20"
              >
                <Navigation className="w-3.5 h-3.5" /> Acompanhar no Mapa
              </a>
              <Button size="sm" variant="secondary" className="gap-1.5 h-8 text-xs" onClick={() => void enviarRelatorioEmail()} disabled={enviandoEmail}>
                {enviandoEmail ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />} Enviar por E-mail (Para/CC)
              </Button>
              <Button size="sm" variant="secondary" className="gap-1.5 h-8 text-xs" onClick={baixarPdf}>
                <Download className="w-3.5 h-3.5" /> Exportar Relatório PDF
              </Button>
              <Button size="sm" className="gap-1.5 h-8 text-xs bg-orange-500 hover:bg-orange-600 text-white" onClick={copiarLinkCliente} disabled={copiandoLink}>
                {copiandoLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} Copiar Link do Cliente
              </Button>
              <DialogCloseButton className="text-white/85 hover:bg-white/15 hover:text-white" />
            </div>
          </div>
        </div>

        {/* Corpo */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {carregando ? (
            <div className="flex flex-col items-center justify-center h-full gap-2 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin" />
              <span className="text-xs font-semibold">Carregando painel ao vivo &amp; executivo...</span>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {/* Alerta Operacional — ocorrências/problemas reportados pelo motorista no App */}
              {alertasOperacionais.length > 0 && (
                <section className="rounded-xl border-2 border-rose-300 bg-rose-50 shadow-sm">
                  <div className="px-4 py-2.5 border-b border-rose-200 flex items-center justify-between gap-2 bg-rose-100/70 rounded-t-xl">
                    <div className="flex items-center gap-2">
                      <ShieldAlert className="w-4 h-4 text-rose-700" />
                      <h3 className="text-[12px] font-black uppercase text-rose-800 tracking-wide">
                        Alerta Operacional — Ocorrência reportada pelo motorista
                      </h3>
                    </div>
                    <span className="text-[10px] font-black text-rose-700 bg-white/70 rounded-full px-2 py-0.5">
                      {alertasOperacionais.length} alerta(s)
                    </span>
                  </div>
                  <div className="p-3 space-y-2">
                    {alertasOperacionais.slice(0, 6).map((o) => (
                      <div key={o.id} className="rounded-lg border border-rose-200 bg-white p-2.5 shadow-sm">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded bg-rose-600 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                            <AlertTriangle className="w-3 h-3" />
                            {/parcial/i.test(`${o.tipo || ""} ${o.descricao}`)
                              ? "Entrega parcial / insucesso"
                              : /problema/i.test(`${o.tipo || ""} ${o.descricao}`)
                                ? "Problema na parada"
                                : /devolu/i.test(`${o.tipo || ""} ${o.descricao}`)
                                  ? "Devolução / insucesso"
                                  : "Ocorrência reportada"}
                          </span>
                          {o.parada && (
                            <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">
                              {o.parada}
                            </span>
                          )}
                          {o.severidade && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-700">
                              {o.severidade}
                            </span>
                          )}
                          {o.origem && (
                            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-slate-500">
                              {o.origem}
                            </span>
                          )}
                          <span className="ml-auto text-[10px] font-bold text-slate-500">{fmtDataHora(o.dataHora)}</span>
                        </div>
                        <p className="mt-1.5 text-[12px] font-semibold text-rose-900">{o.descricao}</p>
                        <p className="mt-0.5 text-[10px] text-slate-500">
                          {o.status ? `Status: ${o.status}` : ""}
                          {o.protocolo ? ` · Protocolo: ${o.protocolo}` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Bloco 1 — Métricas */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-gradient-to-r from-indigo-50 via-blue-50 to-emerald-50 rounded-t-xl">
                  <Gauge className="w-4 h-4 text-indigo-600" />
                  <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Métricas Reais da Jornada</h3>
                </div>
                <div className="p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2">
                  <MetricCard icon={<FileText className="w-3.5 h-3.5" />} label="Cliente" value={header.cliente} tone="indigo" />
                  <MetricCard icon={<Truck className="w-3.5 h-3.5" />} label="OS / OC" value={header.oc ? `${header.osNumero} · ${header.oc}` : header.osNumero} tone="indigo" />
                  <MetricCard icon={<Clock className="w-3.5 h-3.5" />} label="Agendado" value={metricas.agendado} tone="amber" />
                  <MetricCard
                    icon={<Navigation className="w-3.5 h-3.5" />}
                    label="Chegada real"
                    value={metricas.chegadaReal}
                    tone="amber"
                    badge={
                      metricas.atrasoMin === null
                        ? null
                        : metricas.atrasoMin > 0
                          ? { label: `Atraso ${metricas.atrasoMin} min`, tone: "rose" }
                          : { label: "No Prazo", tone: "emerald" }
                    }
                  />
                  <MetricCard
                    icon={<Timer className="w-3.5 h-3.5" />}
                    label={metricas.aguardandoAtivo ? "Aguardando carregamento" : "Aguarde no pátio"}
                    value={
                      metricas.aguardandoAtivo
                        ? `Aguardando carregamento há ${metricas.cronometroAguardando}`
                        : metricas.aguardeMin !== null
                          ? formatarDuracaoMin(metricas.aguardeMin)
                          : metricas.aguardeConcluido
                            ? "Concluído"
                            : "Não registrado"
                    }
                    tone={metricas.aguardandoAtivo ? "amber" : "slate"}
                    badge={metricas.aguardandoAtivo ? { label: "Ao vivo", tone: "emerald" } : null}
                  />
                  <MetricCard icon={<Package className="w-3.5 h-3.5" />} label="Carregamento" value={metricas.carregamentoMin === null ? "—" : formatarDuracaoMin(metricas.carregamentoMin)} tone="amber" />
                  <MetricCard icon={<Truck className="w-3.5 h-3.5" />} label="Saída para rota" value={fmtHora(metricas.saidaRota)} tone="blue" />
                  <MetricCard icon={<CheckCircle2 className="w-3.5 h-3.5" />} label="Encerramento" value={fmtHora(metricas.encerramento)} tone="amber" />
                  <MetricCard icon={<MapPin className="w-3.5 h-3.5" />} label="KM inicial" value={metricas.kmInicial ?? "—"} tone="blue" />
                  <MetricCard icon={<MapPin className="w-3.5 h-3.5" />} label="KM final" value={metricas.kmFinal ?? "—"} tone="blue" />
                  <MetricCard icon={<Gauge className="w-3.5 h-3.5" />} label="KM rodado" value={metricas.kmRodado ?? "—"} tone="blue" />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Receita cliente" value={fmtBRL(metricas.receita)} tone="emerald" />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Repasse prestador" value={fmtBRL(metricas.repasse)} tone="emerald" />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Margem" value={fmtBRL(metricas.margem)} tone={metricas.margem >= 0 ? "emerald" : "rose"} />
                </div>
              </section>

              {/* Linha do Tempo da Operação — didática, em tempo real */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-indigo-600" />
                    <div>
                      <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Linha do Tempo da Operação</h3>
                      <p className="text-[9px] font-semibold text-slate-400">Linha do Tempo Cronológica em Tempo Real</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">
                    {etapasTimeline.filter((e) => e.status === "concluido").length}/{etapasTimeline.length} etapas concluídas
                  </span>
                </div>
                <div className="p-3">
                  <ol className="relative border-l-2 border-slate-200 ml-2 space-y-2.5">
                    {etapasTimeline.map((step) => {
                      const tone =
                        step.status === "concluido"
                          ? "border-emerald-200 bg-emerald-50/60"
                          : step.status === "ativo"
                            ? "border-amber-300 bg-amber-50/70"
                            : "border-slate-200 bg-slate-50/50";
                      const iconTone =
                        step.status === "concluido"
                          ? "bg-emerald-600 text-white"
                          : step.status === "ativo"
                            ? "bg-amber-500 text-white animate-pulse"
                            : "bg-slate-300 text-slate-600";
                      return (
                        <li key={step.id} className="ml-5 relative">
                          <span className={`absolute -left-[30px] top-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white shadow ${iconTone}`}>
                            {step.icone}
                          </span>
                          <div className={`rounded-lg border p-2.5 ${tone}`}>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-[#3B1E6D] px-1.5 py-0.5 font-mono text-[10px] font-black text-white">
                                {step.dataHora ? fmtHora(step.dataHora) : "--:--"}
                              </span>
                              <span className="text-[12px] font-black text-slate-800">{step.titulo}</span>
                              <span
                                className={`rounded-full px-1.5 py-0.5 text-[9px] font-black uppercase ${
                                  step.status === "concluido"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : step.status === "ativo"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-slate-200 text-slate-600"
                                }`}
                              >
                                {step.status === "concluido" ? "Concluído" : step.status === "ativo" ? "Ao vivo" : "Aguardando"}
                              </span>
                            </div>
                            <p
                              className={`mt-1 text-[11px] font-semibold ${
                                step.id === "aguardando-carregamento" && metricas.aguardandoAtivo
                                  ? "text-amber-800"
                                  : "text-slate-700"
                              }`}
                            >
                              {step.descricao}
                            </p>
                            <p className="mt-0.5 text-[10px] text-slate-500">{step.didatica}</p>
                            {step.dataHora && (
                              <p className="mt-0.5 text-[9px] text-slate-400">{fmtDataHora(step.dataHora)}</p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </section>

              {/* Bloco 2 — Checklists */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-primary" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Checklist Diário / Rotina Executada</h3>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">
                    {detalhe?.checklist.filter((c) => c.concluido).length || 0}/{detalhe?.checklist.length || 0} concluídos
                  </span>
                </div>
                <div className="p-3">
                  {!detalhe?.checklist || detalhe.checklist.length === 0 ? (
                    <p className="text-xs text-slate-500 font-medium py-3 text-center">Nenhuma resposta de checklist registrada para esta operação.</p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      {detalhe.checklist.map((item) => (
                        <div key={item.id} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 hover:bg-slate-50">
                          {item.concluido ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[9px] font-black uppercase text-slate-400">{ETAPA_LABEL[item.etapa] || item.etapa}</span>
                              <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${RIGOR_TONE[item.rigor] || RIGOR_TONE.informativo}`}>
                                {RIGOR_LABEL[item.rigor] || item.rigor}
                              </span>
                              <span className={`text-[9px] font-bold ${item.concluido ? "text-emerald-600" : "text-amber-600"}`}>
                                {item.concluido ? "Concluído" : "Pendente"}
                              </span>
                            </div>
                            <p className="text-[12px] font-semibold text-slate-800 leading-tight mt-0.5">
                              {item.titulo}{item.valor ? `: ${item.valor}` : ""}
                            </p>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-slate-500">{fmtDataHoraChecklist(item.horario)}</span>
                              {item.fotoUrl && (
                                <button
                                  type="button"
                                  onClick={() => setLightboxUrl(item.fotoUrl)}
                                  className="shrink-0"
                                  title="Ampliar foto do veículo/checklist"
                                >
                                  <img src={item.fotoUrl} alt="Evidência" className="w-10 h-10 object-cover rounded border hover:opacity-80" loading="lazy" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Ponto de Carregamento (CD) • Origem — endereço + fotos de chegada/carga */}
              <section className="rounded-xl border-2 border-sky-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-sky-100 flex items-center justify-between gap-2 bg-gradient-to-r from-sky-50 to-indigo-50 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-sky-700" />
                    <div>
                      <h3 className="text-[12px] font-black uppercase text-slate-800 tracking-wide">
                        Ponto de Carregamento (CD) • Origem
                      </h3>
                      {pontoOrigem?.rotulo && (
                        <p className="text-[9px] font-semibold text-sky-700">{pontoOrigem.rotulo}</p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase text-white ${cdConcluido ? "bg-emerald-600" : "bg-sky-600"}`}>
                      {cdConcluido ? "Concluído" : "Aguardando carregamento"}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-0.5 text-[10px] font-black uppercase text-sky-800">
                      Origem
                    </span>
                  </div>
                </div>
                <div className="p-3 space-y-3">
                  <div className="rounded-lg border border-sky-100 bg-sky-50/50 p-3 flex flex-col gap-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[9px] font-black uppercase text-sky-700">Endereço de carregamento</p>
                        <p className="text-[12px] font-semibold text-slate-800 mt-0.5 flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-sky-600" /> {origemEndereco}
                        </p>
                      </div>
                      {pontoOrigem && (
                        <div className="shrink-0 sm:text-right">
                          <p className="text-[9px] font-black uppercase text-slate-400">Chegada / Baixa</p>
                          <p className="text-[11px] font-bold text-slate-700">{fmtDataHora(pontoOrigem.dataHora)}</p>
                          <span
                            className={`inline-block mt-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded border ${
                              cdConcluido || pontoOrigem.statusConcluido
                                ? "bg-emerald-100 text-emerald-700 border-emerald-200"
                                : "bg-amber-100 text-amber-700 border-amber-200"
                            }`}
                          >
                            {cdConcluido ? "Concluído" : pontoOrigem.statusLabel}
                          </span>
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="rounded-md border border-sky-100 bg-white/80 px-2 py-1.5">
                        <p className="text-[9px] font-black uppercase text-sky-700">Chegada no CD</p>
                        <p className="text-[11px] font-bold text-slate-700">{fmtHora(metricas.chegadaReal)}</p>
                      </div>
                      <div className="rounded-md border border-sky-100 bg-white/80 px-2 py-1.5">
                        <p className="text-[9px] font-black uppercase text-sky-700">Início do carregamento</p>
                        <p className="text-[11px] font-bold text-slate-700">{fmtHora(metricas.inicioCarregamento)}</p>
                      </div>
                      <div className="rounded-md border border-sky-100 bg-white/80 px-2 py-1.5">
                        <p className="text-[9px] font-black uppercase text-sky-700">Fim do carregamento</p>
                        <p className="text-[11px] font-bold text-slate-700">{fmtHora(metricas.fimCarregamento)}</p>
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                      <p className="text-[10px] font-black uppercase text-sky-700 flex items-center gap-1">
                        <Camera className="w-3.5 h-3.5" /> Fotos de chegada no CD e carregamento / veículo carregado
                      </p>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-black ${
                          fotosCd.length > 0 ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {fotosCd.length > 0 ? `${fotosCd.length} foto(s)` : "Aguardando envio do motorista"}
                      </span>
                    </div>
                    {fotosCd.length === 0 ? (
                      <div className="flex flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-sky-200 bg-sky-50/40 py-6 text-center">
                        <Camera className="h-6 w-6 text-sky-300" />
                        <p className="text-[11px] font-black uppercase text-sky-700">Aguardando envio do motorista</p>
                        <p className="text-[10px] text-slate-500">
                          Fotos de chegada no CD e do veículo carregado/carga enviadas pelo App aparecerão aqui.
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                        {fotosCd.map((foto) => (
                          <div key={foto.url} className="group overflow-hidden rounded-xl border border-sky-200 bg-sky-50/30 shadow-sm">
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(foto.url)}
                              className="relative block w-full"
                              title={`Ampliar: ${foto.label || "Foto do CD"}`}
                            >
                              <img
                                src={foto.url}
                                alt={foto.label || "Foto do Veículo Carregado / Carga"}
                                className="h-36 w-full object-cover transition group-hover:opacity-85"
                                loading="lazy"
                              />
                              <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                <Maximize2 className="w-3 h-3" /> Ampliar
                              </span>
                              <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-2 py-1 text-[9px] font-semibold text-white">
                                {foto.label || "Foto do Veículo Carregado / Carga"}
                              </span>
                            </button>
                            <div className="flex items-center justify-between gap-2 px-2 py-1.5">
                              <span className="text-[10px] font-bold text-slate-600">
                                {foto.dataHora ? `Capturada às ${fmtHora(foto.dataHora)}` : "Foto do CD / Carga"}
                              </span>
                              {foto.dataHora && (
                                <span className="text-[9px] text-slate-400">{fmtDataHora(foto.dataHora)}</span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </section>

              {/* Bloco 3 — Entregas, material, canhotos e devoluções */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <Package className="w-4 h-4 text-primary" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Entregas, Material, Canhotos &amp; Devoluções</h3>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{paradasEntrega.length} parada(s)</span>
                </div>
                <div className="p-3 space-y-2">
                  {paradasEntrega.length === 0 ? (
                    <p className="text-xs text-slate-500 font-medium py-3 text-center">Nenhuma parada de entrega registrada para esta operação.</p>
                  ) : (
                    paradasEntrega.map((p, idxParada) => {
                      const fotosChegada = p.evidencia.filter((e) => /chegada/i.test(e.label));
                      const fotosMercadoria = p.evidencia.filter(
                        (e) => !/chegada|canhoto|assinatura/i.test(e.label) && /entrega|coleta|mercador|local/i.test(e.label),
                      );
                      const canhotos = p.evidencia.filter((e) => /canhoto/i.test(e.label));
                      const assinaturas = p.evidencia.filter((e) => /assinatura/i.test(e.label));
                      const rotuloSemNumero =
                        p.rotulo.replace(/^Entrega\s*\d+\s*[:.\-–]?\s*/i, "").trim() || p.rotulo || "Entrega";

                      const fotosFrente = p.canhotoFrenteUrl
                        ? [{ url: p.canhotoFrenteUrl, label: "Frente" }]
                        : canhotos.filter((e) => /frente/i.test(e.label));
                      const fotosVerso = p.canhotoVersoUrl
                        ? [{ url: p.canhotoVersoUrl, label: "Verso" }]
                        : canhotos.filter((e) => /verso/i.test(e.label));
                      const canhotosLegado = canhotos.filter((e) => !/frente|verso/i.test(e.label));
                      const frenteRender = fotosFrente.length > 0 ? fotosFrente : canhotosLegado;

                      const tipoNorm = (p.tipoComprovante || "").toLowerCase();
                      const tipoComprovanteLabel =
                        tipoNorm === "assinatura_digital"
                          ? "Assinatura Digital"
                          : tipoNorm === "canhoto_fisico_foto"
                            ? "Canhoto Físico NF"
                            : p.canhotoFrenteUrl || p.canhotoVersoUrl
                              ? "Canhoto Físico NF"
                              : assinaturas.length > 0
                                ? "Assinatura Digital"
                                : null;

                      const ehDevolucao = /devolu|insucesso|nao_entregue|não_entregue|not_delivered/i.test(
                        `${p.tipo} ${p.statusLabel} ${p.observacao || ""}`,
                      );
                      const fotosDevolucao = ehDevolucao
                        ? p.evidencia.filter((e) => !/assinatura/i.test(e.label))
                        : [];
                      const assinaturasDevolucao = ehDevolucao
                        ? p.evidencia.filter((e) => /assinatura/i.test(e.label))
                        : [];

                      const temEvidencias =
                        fotosChegada.length > 0 ||
                        fotosMercadoria.length > 0 ||
                        frenteRender.length > 0 ||
                        fotosVerso.length > 0 ||
                        assinaturas.length > 0 ||
                        fotosDevolucao.length > 0;

                      return (
                        <div key={`${p.tipo}-${idxParada}-${p.rotulo}`} className="rounded-lg border border-slate-200 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] font-black bg-[#3B1E6D] text-white px-2 py-0.5 rounded">{idxParada + 1}.</span>
                                <span className="text-[12px] font-black text-slate-800">{rotuloSemNumero}</span>
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${p.statusConcluido ? "bg-emerald-100 text-emerald-700 border-emerald-200" : "bg-amber-100 text-amber-700 border-amber-200"}`}>
                                  {p.statusLabel}
                                </span>
                                {tipoComprovanteLabel && (
                                  <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${tipoComprovanteLabel === "Canhoto Físico NF" ? "bg-indigo-100 text-indigo-700 border-indigo-200" : "bg-sky-100 text-sky-700 border-sky-200"}`}>
                                    {tipoComprovanteLabel}
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-600 mt-1 flex items-start gap-1"><MapPin className="w-3 h-3 mt-0.5 shrink-0" /> {p.enderecoCompleto}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-[10px] text-slate-500">Baixa</p>
                              <p className="text-[11px] font-bold text-slate-700">{fmtDataHora(p.dataHoraEntrega || p.dataHora)}</p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-2">
                            <div className="rounded-md bg-white border border-slate-100 p-2">
                              <p className="text-[9px] font-black uppercase text-slate-400">Chegada na parada</p>
                              <p className="text-[11px] font-bold text-slate-700">{p.dataHoraChegada ? fmtDataHora(p.dataHoraChegada) : "—"}</p>
                            </div>
                            <div className="rounded-md bg-white border border-slate-100 p-2">
                              <p className="text-[9px] font-black uppercase text-slate-400">Entrega / Baixa</p>
                              <p className="text-[11px] font-bold text-slate-700">{fmtDataHora(p.dataHoraEntrega || p.dataHora)}</p>
                            </div>
                            <div className="rounded-md bg-white border border-slate-100 p-2">
                              <p className="text-[9px] font-black uppercase text-slate-400">Permanência</p>
                              <p className="text-[11px] font-bold text-slate-700">
                                {p.permanenciaMin != null ? formatarDuracaoMin(p.permanenciaMin) : "—"}
                              </p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                            <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                              <p className="text-[9px] font-black uppercase text-slate-400">Recebedor</p>
                              <p className="text-[12px] font-semibold text-slate-800">{p.recebedor || "—"}</p>
                              {p.documentoRecebedor && <p className="text-[10px] text-slate-500">Doc: {p.documentoRecebedor}</p>}
                              {p.parentesco && <p className="text-[10px] text-slate-500">Vínculo: {p.parentesco}</p>}
                              <p className="text-[10px] text-slate-500">
                                GPS:{" "}
                                {p.latitude != null && p.longitude != null
                                  ? `${Number(p.latitude).toFixed(6)}, ${Number(p.longitude).toFixed(6)}`
                                  : "—"}
                              </p>
                            </div>
                            {p.observacao && (
                              <div className="rounded-md bg-amber-50 border border-amber-100 p-2">
                                <p className="text-[9px] font-black uppercase text-amber-500">Observação / Ocorrência</p>
                                <p className="text-[11px] text-amber-800">{p.observacao}</p>
                              </div>
                            )}
                          </div>

                          {temEvidencias && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 mt-2">
                              {fotosChegada.length > 0 && (
                                <FotoGrupo
                                  titulo="Foto de Chegada"
                                  icon={<Camera className="w-3 h-3" />}
                                  fotos={fotosChegada}
                                  onPreview={setLightboxUrl}
                                  badgeClass="bg-sky-100 text-sky-800 border-sky-200"
                                />
                              )}
                              <FotoGrupo
                                   titulo="Foto da Entrega / Local"
                                icon={<Camera className="w-3 h-3" />}
                                fotos={fotosMercadoria}
                                onPreview={setLightboxUrl}
                                badgeClass="bg-emerald-100 text-emerald-800 border-emerald-200"
                              />
                              {frenteRender.length > 0 && (
                                <FotoGrupo
                                  titulo="Foto do Canhoto / NF Assinada — Frente"
                                  icon={<FileText className="w-3 h-3" />}
                                  fotos={frenteRender}
                                  onPreview={setLightboxUrl}
                                  badgeClass="bg-indigo-100 text-indigo-800 border-indigo-200"
                                />
                              )}
                              {fotosVerso.length > 0 && (
                                <FotoGrupo
                                  titulo="Foto do Canhoto / NF Assinada — Verso"
                                  icon={<FileText className="w-3 h-3" />}
                                  fotos={fotosVerso}
                                  onPreview={setLightboxUrl}
                                  badgeClass="bg-indigo-100 text-indigo-800 border-indigo-200"
                                />
                              )}
                              {assinaturas.length > 0 && (
                                <div className="rounded-md bg-white border border-sky-200 p-2">
                                  <p className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-100 px-1.5 py-0.5 text-[9px] font-black uppercase text-sky-800">
                                    <CheckCircle2 className="w-3 h-3" /> Assinatura Digital do Recebedor
                                  </p>
                                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                                    {assinaturas.map((f) => (
                                      <button
                                        key={f.url}
                                        type="button"
                                        onClick={() => setLightboxUrl(f.url)}
                                        className="rounded-lg border border-slate-200 bg-white p-1.5 text-left shadow-sm hover:opacity-85 transition"
                                        title={f.label}
                                      >
                                        <img src={f.url} alt={f.label} className="w-40 h-24 object-contain bg-white rounded" loading="lazy" />
                                        <div className="mt-1 flex items-center justify-between gap-1 text-[8px] font-semibold text-slate-500">
                                          <span>{p.dataHora ? fmtDataHora(p.dataHora) : "—"}</span>
                                          <span className="font-mono">
                                            {p.latitude != null && p.longitude != null
                                              ? `${Number(p.latitude).toFixed(4)}, ${Number(p.longitude).toFixed(4)}`
                                              : "GPS —"}
                                          </span>
                                        </div>
                                      </button>
                                    ))}
                                  </div>
                                  {p.recebedor && (
                                    <p className="mt-1 text-[9px] font-semibold text-slate-500">
                                      Assinado por: {p.recebedor}
                                      {p.documentoRecebedor ? ` (${p.documentoRecebedor})` : ""}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                          {ehDevolucao && (
                            <div className="mt-2 rounded-lg border-2 border-amber-300 bg-amber-50 p-2.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-200 px-1.5 py-0.5 text-[9px] font-black uppercase text-amber-900">
                                  <AlertTriangle className="w-3 h-3" /> Comprovante de Devolução
                                </span>
                                <span className="text-[10px] font-bold text-amber-800">
                                  Motivo: {p.observacao || p.statusLabel || "Devolução registrada"}
                                </span>
                              </div>
                              <div className="mt-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div className="rounded-md border border-amber-200 bg-white/70 p-2">
                                  <p className="text-[9px] font-black uppercase text-amber-700">Quem recebeu / assinou</p>
                                  <p className="text-[11px] font-semibold text-slate-800">
                                    {p.recebedor || "—"}
                                    {p.documentoRecebedor ? ` · ${p.documentoRecebedor}` : ""}
                                  </p>
                                  <p className="mt-0.5 text-[10px] text-slate-500">
                                    Horário: {fmtDataHora(p.dataHora)}
                                  </p>
                                </div>
                                <div className="rounded-md border border-amber-200 bg-white/70 p-2">
                                  <p className="text-[9px] font-black uppercase text-amber-700">Mercadoria devolvida</p>
                                  {fotosDevolucao.length === 0 ? (
                                    <p className="text-[10px] font-semibold text-rose-600">Foto da mercadoria devolvida não enviada.</p>
                                  ) : (
                                    <div className="flex flex-wrap gap-1.5 mt-1">
                                      {fotosDevolucao.map((f) => (
                                        <button key={f.url} type="button" onClick={() => setLightboxUrl(f.url)} title={`${f.label} — ampliar`} className="group relative">
                                          <img src={f.url} alt={f.label} className="w-16 h-16 object-cover rounded border border-amber-200 bg-white hover:opacity-85" loading="lazy" />
                                          <Maximize2 className="absolute right-0.5 top-0.5 h-3 w-3 text-white drop-shadow" />
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </div>
                              {assinaturasDevolucao.length > 0 && (
                                <div className="mt-2 rounded-md border border-amber-200 bg-white p-2">
                                  <p className="text-[9px] font-black uppercase text-amber-700">Assinatura de quem recebeu</p>
                                  <div className="flex flex-wrap gap-1.5 mt-1">
                                    {assinaturasDevolucao.map((f) => (
                                      <button key={f.url} type="button" onClick={() => setLightboxUrl(f.url)} title={f.label} className="rounded border border-amber-200 bg-white p-1">
                                        <img src={f.url} alt={f.label} className="w-32 h-16 object-contain bg-white rounded" loading="lazy" />
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                          {!temEvidencias && !ehDevolucao && (
                            <p className="text-[10px] font-semibold text-rose-600 mt-2 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Sem evidências (foto/canhoto/assinatura) para esta parada.</p>
                          )}
                          {tipoNorm === "canhoto_fisico_foto" && (
                            <div className="mt-2 rounded-md border border-indigo-200 bg-indigo-50/60 p-2 space-y-1.5">
                              <p className="text-[10px] font-black uppercase text-indigo-700">Controle do Canhoto Físico</p>
                              <div className="flex flex-wrap gap-1.5">
                                <span className="text-[9px] font-bold px-1.5 py-0.5 rounded border bg-sky-100 text-sky-700 border-sky-200">Comprovante Digital (Assinatura)</span>
                                <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${p.canhotoFisicoDevolvido ? "bg-emerald-100 text-emerald-700 border-emerald-200" : "bg-amber-100 text-amber-700 border-amber-200"}`}>
                                  {p.canhotoFisicoDevolvido ? "Canhoto Físico Devolvido na Base" : "Canhoto Fotografado (Aguardando Devolução Física)"}
                                </span>
                              </div>
                              {p.canhotoFisicoDevolvido ? (
                                <p className="text-[10px] text-emerald-700">
                                  Devolvido por <b>{p.canhotoDevolvidoPor || "—"}</b> em {fmtDataHora(p.canhotoDevolvidoEm)}
                                </p>
                              ) : (
                                <Button
                                  size="sm"
                                  className="h-7 text-[10px] font-bold gap-1 bg-indigo-600 hover:bg-indigo-700 text-white"
                                  onClick={confirmarDevolucaoCanhoto}
                                  disabled={confirmandoCanhoto}
                                >
                                  {confirmandoCanhoto ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                                  Confirmar Devolução do Canhoto Físico
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Ocorrências / devoluções */}
              {detalhe?.ocorrencias && detalhe.ocorrencias.length > 0 && (
                <section className="rounded-xl border border-rose-200 bg-white shadow-sm">
                  <div className="px-4 py-2.5 border-b border-rose-100 flex items-center gap-2 bg-rose-50/60 rounded-t-xl">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    <h3 className="text-[12px] font-black uppercase text-rose-700 tracking-wide">Ocorrências / Devoluções</h3>
                  </div>
                  <div className="p-3 space-y-2">
                    {detalhe.ocorrencias.map((o) => (
                      <div key={o.id} className="rounded-md bg-rose-50 border border-rose-100 p-2">
                        <p className="text-[11px] font-semibold text-rose-800">{o.descricao}</p>
                        <p className="text-[10px] text-rose-600">
                          {o.status ? `Status: ${o.status}` : ""}{o.protocolo ? ` · Protocolo: ${o.protocolo}` : ""}
                          {o.dataHora ? ` · ${fmtDataHora(o.dataHora)}` : ""}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Avaliação da Operação (gestor) */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/60 rounded-t-xl">
                  <Star className="w-4 h-4 text-amber-500" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Avaliação da Operação</h3>
                </div>
                <div className="p-3 space-y-2">
                  <p className="text-[10px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5">
                    Salva no cadastro do prestador — atualiza automaticamente a Nota Média no TMS e a pontuação exibida no App do Motorista
                  </p>
                  {avaliacaoAtual && (
                    <p className="text-[11px] text-slate-600">
                      Última avaliação: <b className="text-amber-600">{"★".repeat(Number(avaliacaoAtual.nota) || 0)}</b>{" "}
                      ({String(avaliacaoAtual.nota || "—")}/5)
                      {avaliacaoAtual.comentario ? ` — ${String(avaliacaoAtual.comentario)}` : ""}
                    </p>
                  )}
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        type="button"
                        onClick={() => setAvaliacaoNota(n)}
                        title={`${n} estrela(s)`}
                        className="p-0.5"
                      >
                        <Star className={`w-5 h-5 ${n <= avaliacaoNota ? "text-amber-500 fill-amber-400" : "text-slate-300"}`} />
                      </button>
                    ))}
                    <span className="ml-1 text-[11px] font-semibold text-slate-500">{avaliacaoNota > 0 ? `${avaliacaoNota}/5` : "Sem nota"}</span>
                  </div>
                  <textarea
                    value={avaliacaoComentario}
                    onChange={(e) => setAvaliacaoComentario(e.target.value)}
                    placeholder="Comentário da avaliação (opcional)"
                    className="w-full min-h-[56px] rounded-md border border-slate-200 p-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/20"
                  />
                  <Button
                    size="sm"
                    className="h-8 gap-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold"
                    onClick={salvarAvaliacaoGestor}
                    disabled={salvandoAvaliacao || avaliacaoNota < 1}
                  >
                    {salvandoAvaliacao ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Star className="w-3.5 h-3.5" />}
                    Registrar Avaliação
                  </Button>
                </div>
              </section>

              {/* Histórico de Auditoria (Antes × Depois) */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <History className="w-4 h-4 text-primary" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Histórico de Auditoria (Antes × Depois)</h3>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{auditoria.length} registro(s)</span>
                </div>
                <div className="p-3">
                  {auditoria.length === 0 ? (
                    <p className="text-xs text-slate-500 font-medium py-2 text-center">Nenhuma alteração registrada nesta alocação.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px]">
                        <thead>
                          <tr className="text-left text-slate-400 uppercase text-[9px] border-b">
                            <th className="py-1.5 pr-2">Data</th>
                            <th className="py-1.5 pr-2">Usuário</th>
                            <th className="py-1.5 pr-2">Ação</th>
                            <th className="py-1.5 pr-2">Campo</th>
                            <th className="py-1.5 pr-2">Antes</th>
                            <th className="py-1.5">Depois</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {auditoria.slice().reverse().map((a, i) => (
                            <tr key={i} className="hover:bg-slate-50/60">
                              <td className="py-1.5 pr-2 text-slate-500 whitespace-nowrap">{fmtDataHora(String(a.data_hora || ""))}</td>
                              <td className="py-1.5 pr-2 font-semibold text-slate-700">{String(a.usuario || "—")}</td>
                              <td className="py-1.5 pr-2 text-slate-600">{String(a.acao || "—")}</td>
                              <td className="py-1.5 pr-2 font-mono text-slate-600">{String(a.campo || "—")}</td>
                              <td className="py-1.5 pr-2 text-rose-600 max-w-[180px] truncate" title={String((a as Record<string, unknown>).valor_anterior ?? "—")}>{String((a as Record<string, unknown>).valor_anterior ?? "—")}</td>
                              <td className="py-1.5 text-emerald-600 max-w-[180px] truncate" title={String((a as Record<string, unknown>).valor_novo ?? "—")}>{String((a as Record<string, unknown>).valor_novo ?? "—")}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
        <Lightbox
          open={Boolean(lightboxUrl)}
          media={midiasRelatorio}
          currentUrl={lightboxUrl}
          onUrlChange={setLightboxUrl}
        />
      </DialogContent>
    </Dialog>
  );
}

function MetricCard({
  icon,
  label,
  value,
  badge,
  tone,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  badge?: { label: string; tone: "rose" | "emerald" } | null;
  tone?: "indigo" | "blue" | "emerald" | "amber" | "rose" | "slate";
}) {
  const boxClass =
    tone === "indigo"
      ? "border-indigo-200 bg-indigo-50/80"
      : tone === "blue"
        ? "border-blue-200 bg-blue-50/80"
        : tone === "emerald"
          ? "border-emerald-200 bg-emerald-50/80"
          : tone === "amber"
            ? "border-amber-200 bg-amber-50/80"
            : tone === "rose"
              ? "border-rose-200 bg-rose-50/80"
              : "border-slate-200 bg-slate-50/70";
  const labelClass =
    tone === "indigo"
      ? "text-indigo-600"
      : tone === "blue"
        ? "text-blue-600"
        : tone === "emerald"
          ? "text-emerald-600"
          : tone === "amber"
            ? "text-amber-700"
            : tone === "rose"
              ? "text-rose-600"
              : "text-slate-400";
  const valueClass =
    tone === "indigo"
      ? "text-indigo-900"
      : tone === "blue"
        ? "text-blue-800"
        : tone === "emerald"
          ? "text-emerald-800"
          : tone === "amber"
            ? "text-amber-900"
            : tone === "rose"
              ? "text-rose-800"
              : "text-slate-800";
  return (
    <div className={`rounded-lg border p-2 shadow-sm ${boxClass}`}>
      <div className={`flex items-center gap-1 text-[9px] font-black uppercase ${labelClass}`}>
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className={`text-[14px] font-black leading-tight mt-0.5 ${valueClass}`}>{value}</p>
      {badge && (
        <span
          className={`inline-block mt-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
            badge.tone === "rose" ? "bg-rose-600 text-white" : "bg-emerald-600 text-white"
          }`}
        >
          {badge.label}
        </span>
      )}
    </div>
  );
}

function FotoGrupo({
  titulo,
  icon,
  fotos,
  onPreview,
  badgeClass,
}: {
  titulo: string;
  icon: React.ReactNode;
  fotos: { url: string; label: string }[];
  onPreview?: (url: string) => void;
  badgeClass?: string;
}) {
  return (
    <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
      <p
        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${
          badgeClass || "border-slate-200 bg-slate-100 text-slate-600"
        }`}
      >
        {icon} {titulo}
      </p>
      {fotos.length === 0 ? (
        <p className="text-[10px] text-slate-400 font-semibold mt-1.5">NÃO ENVIADA</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 mt-1.5">
          {fotos.map((f) => (
            <button
              key={f.url}
              type="button"
              title={`${f.label} — ampliar`}
              onClick={() => (onPreview ? onPreview(f.url) : window.open(f.url, "_blank"))}
              className="group relative"
            >
              <img src={f.url} alt={f.label} className="w-16 h-16 object-cover rounded border border-slate-200 hover:opacity-80 transition" loading="lazy" />
              <Maximize2 className="absolute right-0.5 top-0.5 h-3 w-3 text-white drop-shadow" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
