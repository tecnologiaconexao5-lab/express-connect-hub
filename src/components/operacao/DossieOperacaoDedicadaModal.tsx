/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  FileText,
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
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { obterLabelStatus } from "./escalaStatus";
import {
  buscarTemposReaisAlocacao,
  formatarDuracaoMin,
  type TemposOperacionaisReais,
} from "@/services/escala/escalaTemposService";
import {
  buscarComprovanteOS,
  type ComprovanteOSResumo,
  type PontoComprovanteOS,
} from "@/services/comprovantes/comprovantesService";

/**
 * Dossiê Executivo da Operação Dedicada.
 * Substitui o antigo modal "Protocolo de Entrega" por uma visão completa da
 * rotina: cabeçalho executivo, métricas reais da jornada, checklists executados
 * e entregas/POD parada a parada (fotos, canhotos, assinatura e devoluções).
 * Nenhuma escrita em dados é feita aqui, exceto o token de acompanhamento.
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
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alocacao: AlocacaoDossie | null;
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
  if (!v) return "—";
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function fmtHora(v: string | null | undefined): string {
  if (!v) return "—";
  // Aceita "HH:mm" ou ISO timestamp.
  const m = String(v).match(/(\d{2}):(\d{2})/);
  if (m) return `${m[1]}:${m[2]}`;
  const d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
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

export default function DossieOperacaoDedicadaModal({ open, onOpenChange, alocacao }: Props) {
  const [carregando, setCarregando] = useState(false);
  const [copiandoLink, setCopiandoLink] = useState(false);
  const [detalhe, setDetalhe] = useState<DossieDetalhe | null>(null);
  // PROMPT B — avaliação do gestor e devolução do canhoto físico.
  const [avaliacaoNota, setAvaliacaoNota] = useState(0);
  const [avaliacaoComentario, setAvaliacaoComentario] = useState("");
  const [salvandoAvaliacao, setSalvandoAvaliacao] = useState(false);
  const [confirmandoCanhoto, setConfirmandoCanhoto] = useState(false);

  const carregar = useCallback(async () => {
    if (!alocacao?.id) return;
    setCarregando(true);
    try {
      const [alocRes, tempos] = await Promise.all([
        supabase.from("alocacoes_escala").select("*").eq("id", alocacao.id).maybeSingle(),
        buscarTemposReaisAlocacao(alocacao.id),
      ]);
      const alocRow: Record<string, any> = (alocRes.data as any) || {};
      const meta: Record<string, any> = { ...(alocacao.metadata || {}), ...(alocRow.metadata || {}) };
      const osId = String(alocacao.osId || alocRow.ordem_servico_id || "").trim();

      const [osRes, respRes, paradasRes] = await Promise.all([
        osId
          ? supabase
              .from("ordens_servico")
              .select("id, numero, cliente, cliente_id, unidade, status, enderecos, veiculo_alocado, tipo_veiculo, placa_alocada, volumes, valor_cliente, custo_prestador, data, created_at")
              .eq("id", osId)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        supabase
          .from("alocacao_checklist_respostas")
          .select("id, modelo_id, item_id, etapa, concluido, valor_resposta, foto_url, protocolo, respondido_por, respondido_em, created_at")
          .eq("alocacao_id", alocacao.id)
          .order("created_at", { ascending: true }),
        supabase
          .from("rota_paradas")
          .select("id, sequencia, endereco, numero, bairro, cidade, uf, ocorrencia, status, nota_fiscal, destinatario, data_hora")
          .eq("alocacao_id", alocacao.id)
          .order("sequencia", { ascending: true }),
      ]);

      const respostas = (respRes.data || []) as any[];
      const itemIds = [...new Set(respostas.map((r) => r.item_id).filter(Boolean))];
      let itensMap = new Map<string, any>();
      if (itemIds.length > 0) {
        const { data: itens } = await supabase
          .from("checklist_modelo_itens")
          .select("id, etapa, titulo, rigor, exige_foto, ordem")
          .in("id", itemIds);
        itensMap = new Map((itens || []).map((it: any) => [it.id, it]));
      }

      const checklist: ChecklistRespostaView[] = respostas.map((r) => {
        const item = itensMap.get(r.item_id) || {};
        return {
          id: r.id,
          etapa: item.etapa || r.etapa || "execucao",
          titulo: item.titulo || "Item de checklist",
          rigor: item.rigor || "informativo",
          concluido: !!r.concluido,
          horario: r.respondido_em || r.created_at || null,
          fotoUrl: r.foto_url || null,
          valor: r.valor_resposta || null,
        };
      });

      const comprovante = osId ? await buscarComprovanteOS(osId, alocacao.osNumero || alocacao.os) : null;

      const ocorrencias: OcorrenciaRota[] = ((paradasRes.data || []) as any[])
        .filter((p) => p.ocorrencia || /devolu|ocorr|falha|recus/i.test(String(p.status || "")))
        .map((p) => ({
          id: p.id,
          descricao: p.ocorrencia || `Status da parada: ${p.status}`,
          status: p.status || null,
          protocolo: p.nota_fiscal || null,
          dataHora: p.data_hora || null,
        }));

      // Fallback de pontos quando a OS não tem itinerário casável.
      const pontosFallback: PontoComprovanteOS[] = ((paradasRes.data || []) as any[]).map((p, idx) => {
        const endereco = [p.endereco, p.numero, p.bairro, p.cidade, p.uf].filter(Boolean).join(", ");
        return {
          sequencia: Number(p.sequencia) || idx + 1,
          tipo: /colet|retir|origem/i.test(String(p.status || "")) ? "coleta" : "entrega",
          rotulo: `Parada ${Number(p.sequencia) || idx + 1}`,
          nomeLocal: p.destinatario || null,
          logradouro: p.endereco || "",
          numero: p.numero || "",
          bairro: p.bairro || "",
          cidade: p.cidade || "",
          uf: p.uf || "",
          cep: "",
          enderecoCompleto: endereco || "Endereço não informado",
          statusConcluido: /conclu|entreg|baixa/i.test(String(p.status || "")),
          statusLabel: p.status || "Pendente",
          recebedor: p.destinatario || null,
          documentoRecebedor: null,
          parentesco: null,
          dataHora: p.data_hora || null,
          observacao: p.ocorrencia || null,
          evidencia: [],
          podId: null,
          tipoComprovante: null,
          canhotoFrenteUrl: null,
          canhotoVersoUrl: null,
          canhotoFisicoDevolvido: false,
          canhotoDevolvidoPor: null,
          canhotoDevolvidoEm: null,
        };
      });

      setDetalhe({
        alocacao: { ...alocacao, ...alocRow, metadata: meta },
        os: (osRes.data as Record<string, any>) || null,
        tempos,
        checklist,
        comprovante,
        pontosFallback,
        ocorrencias,
      });
    } catch (e) {
      console.error("[DossieOperacaoDedicada] Erro ao carregar dossiê:", e);
      toast.error("Não foi possível carregar o dossiê desta operação.");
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
      await supabase.from("portal_avaliacoes").insert({
        cliente_id: aloc.clienteId || null,
        os_id: aloc.osId || null,
        prestador_id: aloc.prestadorId || null,
        nota: avaliacaoNota,
        comentario: avaliacaoComentario.trim(),
        canal: "gestor_tms",
        metadata: { alocacao_id: aloc.id, origem: "gestor_operacional" },
      });
      toast.success("Avaliação registrada com sucesso.");
      setAvaliacaoComentario("");
      await carregar();
    } catch (e) {
      console.error("[DossieOperacaoDedicada] Erro ao avaliar:", e);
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
      console.error("[DossieOperacaoDedicada] Erro ao confirmar canhoto:", e);
      toast.error("Não foi possível confirmar a devolução do canhoto.");
    } finally {
      setConfirmandoCanhoto(false);
    }
  }, [aloc, carregar]);

  const header = useMemo(() => {
    const meta = aloc?.metadata || {};
    const osNumero = os?.numero || aloc?.osNumero || aloc?.os || "—";
    const oc = meta.numeroOC || meta.romaneio || meta.numero_oc || null;
    const cliente = aloc?.clienteNome || os?.cliente || "—";
    const unidade = os?.unidade || meta.unidade || "—";
    const prestador = aloc?.prestadorNome || meta.prestadorNome || "—";
    const tipoVeiculo = aloc?.prestadorVeiculo?.tipo_veiculo || os?.tipo_veiculo || os?.veiculo_alocado || "—";
    const placa = aloc?.prestadorVeiculo?.placa || os?.placa_alocada || "—";
    const status = obterLabelStatus(aloc?.status || os?.status || "");
    return { osNumero, oc, cliente, unidade, prestador, tipoVeiculo, placa, status };
  }, [aloc, os]);

  const metricas = useMemo(() => {
    const meta = aloc?.metadata || {};
    const scheduled = montarScheduled(aloc);
    const chegadaRealRaw = meta.tempoChegadaPatio || tempos?.chegadaOrigem || null;
    const chegadaReal = chegadaRealRaw ? new Date(chegadaRealRaw) : null;

    let atrasoMin: number | null = null;
    if (scheduled && chegadaRealRaw) {
      const chegadaMin = fmtHora(chegadaRealRaw);
      const diff = minutosEntreHora(aloc?.horarioInicio, chegadaMin);
      if (diff !== null) atrasoMin = diff;
    } else if (scheduled && !chegadaRealRaw) {
      const diff = Math.floor((Date.now() - scheduled.getTime()) / 60000);
      atrasoMin = diff > 0 ? diff : 0;
    }

    const aguardeMin =
      tempos?.tempoAguardandoMin ??
      minutosEntreHora(meta.tempoChegadaPatio, meta.tempoInicioCarregamento);
    const carregamentoMin =
      tempos?.tempoCarregamentoMin ??
      minutosEntreHora(meta.tempoInicioCarregamento, meta.tempoFimCarregamento);
    const saidaRota = meta.tempoSaidaRua || tempos?.saidaRota || null;
    const encerramento =
      meta.tempoFinalizacaoEntregas || tempos?.finalizacao || aloc?.data_finalizacao || null;

    const kmInicial = Number(meta.kmInicial ?? aloc?.kmInicial ?? 0) || 0;
    const kmFinal = Number(meta.kmFinal ?? aloc?.kmFinal ?? 0) || 0;
    const kmRodado = Number(aloc?.kmRodados ?? (kmFinal - kmInicial > 0 ? kmFinal - kmInicial : 0)) || 0;

    const receita = Number(aloc?.receitaCliente ?? meta?.totals?.cliente?.total ?? 0) || 0;
    const repasse = Number(aloc?.repasse ?? meta?.totals?.prestador?.total ?? aloc?.totals?.total ?? 0) || 0;
    const margem = receita - repasse;

    return {
      agendado: aloc?.horarioInicio || "—",
      chegadaReal: chegadaRealRaw ? fmtHora(chegadaRealRaw) : "—",
      atrasoMin,
      aguardeMin,
      carregamentoMin,
      saidaRota,
      encerramento,
      kmInicial,
      kmFinal,
      kmRodado,
      receita,
      repasse,
      margem,
    };
  }, [aloc, tempos]);

  const pontos: PontoComprovanteOS[] = useMemo(() => {
    if (detalhe?.comprovante && detalhe.comprovante.pontos.length > 0) return detalhe.comprovante.pontos;
    return detalhe?.pontosFallback || [];
  }, [detalhe]);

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
      console.error("[DossieOperacaoDedicada] Erro ao gerar link:", e);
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
      doc.text("DOSSIÊ EXECUTIVO DA OPERAÇÃO DEDICADA", margin, 12);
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
      linha(`Tempo de aguarde no pátio: ${metricas.aguardeMin === null ? "—" : formatarDuracaoMin(metricas.aguardeMin)}`);
      linha(`Tempo de carregamento: ${metricas.carregamentoMin === null ? "—" : formatarDuracaoMin(metricas.carregamentoMin)}`);
      linha(`Saída para rota: ${fmtHora(metricas.saidaRota)}   ·   Encerramento: ${fmtHora(metricas.encerramento)}`);
      linha(`KM inicial: ${metricas.kmInicial || "—"}   ·   KM final: ${metricas.kmFinal || "—"}   ·   KM rodado: ${metricas.kmRodado || "—"}`);
      linha(`Receita: ${fmtBRL(metricas.receita)}   ·   Repasse: ${fmtBRL(metricas.repasse)}   ·   Margem: ${fmtBRL(metricas.margem)}`);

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
      doc.text(`Dossiê gerado em ${new Date().toLocaleString("pt-BR")} · Conexão Express`, margin, pageH - 8);

      const nome = `Dossie-Operacao-${String(header.osNumero).replace(/[^\w-]+/g, "_")}.pdf`;
      doc.save(nome);
      toast.success("Dossiê PDF gerado com sucesso.");
    } catch (e) {
      console.error("[DossieOperacaoDedicada] Erro ao gerar PDF:", e);
      toast.error("Não foi possível gerar o PDF do dossiê.");
    }
  }, [header, metricas, detalhe, pontos]);

  if (!alocacao) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] max-w-[1500px] h-[92vh] flex flex-col gap-0 overflow-hidden p-0 bg-slate-50">
        <DialogTitle className="sr-only">Dossiê Executivo da Operação Dedicada</DialogTitle>
        <DialogDescription className="sr-only">
          Visão completa da rotina: métricas, checklists e entregas.
        </DialogDescription>

        {/* Cabeçalho executivo */}
        <div className="shrink-0 bg-[#3B1E6D] text-white px-5 py-3 border-b-2 border-orange-500">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-orange-300 shrink-0" />
                <h2 className="text-base font-black tracking-tight">Dossiê Executivo da Operação Dedicada</h2>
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
            <div className="flex items-center gap-2 shrink-0">
              <Button size="sm" variant="secondary" className="gap-1.5 h-8 text-xs" onClick={baixarPdf}>
                <Download className="w-3.5 h-3.5" /> Baixar Dossiê PDF
              </Button>
              <Button size="sm" className="gap-1.5 h-8 text-xs bg-orange-500 hover:bg-orange-600 text-white" onClick={copiarLinkCliente} disabled={copiandoLink}>
                {copiandoLink ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />} Copiar Link do Cliente
              </Button>
            </div>
          </div>
        </div>

        {/* Corpo */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar">
          {carregando ? (
            <div className="flex flex-col items-center justify-center h-full gap-2 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin" />
              <span className="text-xs font-semibold">Carregando dossiê da operação...</span>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {/* Bloco 1 — Métricas */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/60 rounded-t-xl">
                  <Gauge className="w-4 h-4 text-primary" />
                  <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Métricas Reais da Jornada</h3>
                </div>
                <div className="p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2">
                  <MetricCard icon={<Clock className="w-3.5 h-3.5" />} label="Agendado" value={metricas.agendado} />
                  <MetricCard
                    icon={<Navigation className="w-3.5 h-3.5" />}
                    label="Chegada real"
                    value={metricas.chegadaReal}
                    badge={
                      metricas.atrasoMin === null
                        ? null
                        : metricas.atrasoMin > 0
                          ? { label: `Atraso ${metricas.atrasoMin} min`, tone: "rose" }
                          : { label: "No Prazo", tone: "emerald" }
                    }
                  />
                  <MetricCard icon={<Clock className="w-3.5 h-3.5" />} label="Aguarde no pátio" value={metricas.aguardeMin === null ? "—" : formatarDuracaoMin(metricas.aguardeMin)} />
                  <MetricCard icon={<Package className="w-3.5 h-3.5" />} label="Carregamento" value={metricas.carregamentoMin === null ? "—" : formatarDuracaoMin(metricas.carregamentoMin)} />
                  <MetricCard icon={<Truck className="w-3.5 h-3.5" />} label="Saída para rota" value={fmtHora(metricas.saidaRota)} />
                  <MetricCard icon={<CheckCircle2 className="w-3.5 h-3.5" />} label="Encerramento" value={fmtHora(metricas.encerramento)} />
                  <MetricCard icon={<MapPin className="w-3.5 h-3.5" />} label="KM inicial" value={metricas.kmInicial || "—"} />
                  <MetricCard icon={<MapPin className="w-3.5 h-3.5" />} label="KM final" value={metricas.kmFinal || "—"} />
                  <MetricCard icon={<Gauge className="w-3.5 h-3.5" />} label="KM rodado" value={metricas.kmRodado || "—"} />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Receita cliente" value={fmtBRL(metricas.receita)} tone="blue" />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Repasse prestador" value={fmtBRL(metricas.repasse)} tone="emerald" />
                  <MetricCard icon={<Wallet className="w-3.5 h-3.5" />} label="Margem" value={fmtBRL(metricas.margem)} tone={metricas.margem >= 0 ? "slate" : "rose"} />
                </div>
              </section>

              {/* Bloco 2 — Checklists */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="w-4 h-4 text-primary" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Checklists Executados na Rotina</h3>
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
                            <p className="text-[12px] font-semibold text-slate-800 leading-tight mt-0.5">{item.titulo}</p>
                            <div className="flex items-center gap-2 mt-1">
                              <span className="text-[10px] text-slate-500">{fmtDataHora(item.horario)}</span>
                              {item.valor && <span className="text-[10px] text-slate-600 bg-slate-100 px-1.5 rounded">{item.valor}</span>}
                              {item.fotoUrl && (
                                <a href={item.fotoUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                                  <img src={item.fotoUrl} alt="Evidência" className="w-10 h-10 object-cover rounded border hover:opacity-80" loading="lazy" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              {/* Bloco 3 — Entregas, material, canhotos e devoluções */}
              <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <Package className="w-4 h-4 text-primary" />
                    <h3 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Entregas, Material, Canhotos &amp; Devoluções</h3>
                  </div>
                  <span className="text-[10px] font-bold text-slate-500">{pontos.length} parada(s)</span>
                </div>
                <div className="p-3 space-y-2">
                  {pontos.length === 0 ? (
                    <p className="text-xs text-slate-500 font-medium py-3 text-center">Nenhuma parada de entrega registrada para esta operação.</p>
                  ) : (
                    pontos.map((p) => {
                      const fotosMercadoria = p.evidencia.filter((e) => /entrega|coleta|mercador|chegada/i.test(e.label));
                      const canhotos = p.evidencia.filter((e) => /canhoto/i.test(e.label));
                      const assinaturas = p.evidencia.filter((e) => /assinatura/i.test(e.label));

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

                      const temEvidencias =
                        fotosMercadoria.length > 0 ||
                        frenteRender.length > 0 ||
                        fotosVerso.length > 0 ||
                        assinaturas.length > 0;

                      return (
                        <div key={`${p.sequencia}-${p.rotulo}`} className="rounded-lg border border-slate-200 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-[10px] font-black bg-[#3B1E6D] text-white px-1.5 py-0.5 rounded">{String(p.sequencia).padStart(2, "0")}</span>
                                <span className="text-[12px] font-black text-slate-800">{p.rotulo}</span>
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
                              <p className="text-[11px] font-bold text-slate-700">{fmtDataHora(p.dataHora)}</p>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                            <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                              <p className="text-[9px] font-black uppercase text-slate-400">Recebedor</p>
                              <p className="text-[12px] font-semibold text-slate-800">{p.recebedor || "—"}</p>
                              {p.documentoRecebedor && <p className="text-[10px] text-slate-500">Doc: {p.documentoRecebedor}</p>}
                            </div>
                            {p.observacao && (
                              <div className="rounded-md bg-amber-50 border border-amber-100 p-2">
                                <p className="text-[9px] font-black uppercase text-amber-500">Observação / Ocorrência</p>
                                <p className="text-[11px] text-amber-800">{p.observacao}</p>
                              </div>
                            )}
                          </div>

                          {temEvidencias && (
                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 mt-2">
                              <FotoGrupo titulo="Foto da Mercadoria Entregue" icon={<Camera className="w-3 h-3" />} fotos={fotosMercadoria} />
                              {frenteRender.length > 0 && (
                                <FotoGrupo titulo="Canhoto NF — Frente" icon={<FileText className="w-3 h-3" />} fotos={frenteRender} />
                              )}
                              {fotosVerso.length > 0 && (
                                <FotoGrupo titulo="Canhoto NF — Verso" icon={<FileText className="w-3 h-3" />} fotos={fotosVerso} />
                              )}
                              <FotoGrupo titulo="Assinatura" icon={<CheckCircle2 className="w-3 h-3" />} fotos={assinaturas} />
                            </div>
                          )}
                          {!temEvidencias && (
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
  tone?: "blue" | "emerald" | "rose" | "slate";
}) {
  const toneClass =
    tone === "blue"
      ? "text-blue-700"
      : tone === "emerald"
        ? "text-emerald-700"
        : tone === "rose"
          ? "text-rose-700"
          : "text-slate-800";
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-2">
      <div className="flex items-center gap-1 text-[9px] font-bold uppercase text-slate-400">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className={`text-[14px] font-black leading-tight mt-0.5 ${toneClass}`}>{value}</p>
      {badge && (
        <span
          className={`inline-block mt-1 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
            badge.tone === "rose" ? "bg-rose-100 text-rose-700" : "bg-emerald-100 text-emerald-700"
          }`}
        >
          {badge.label}
        </span>
      )}
    </div>
  );
}

function FotoGrupo({ titulo, icon, fotos }: { titulo: string; icon: React.ReactNode; fotos: { url: string; label: string }[] }) {
  return (
    <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
      <p className="text-[9px] font-black uppercase text-slate-400 flex items-center gap-1">{icon} {titulo}</p>
      {fotos.length === 0 ? (
        <p className="text-[10px] text-slate-400 font-semibold mt-1">NÃO ENVIADA</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 mt-1">
          {fotos.map((f) => (
            <a key={f.url} href={f.url} target="_blank" rel="noopener noreferrer" title={f.label}>
              <img src={f.url} alt={f.label} className="w-14 h-14 object-cover rounded border border-slate-200 hover:opacity-80 transition" loading="lazy" />
            </a>
          ))}
        </div>
      )}
    </div>
  );
}
