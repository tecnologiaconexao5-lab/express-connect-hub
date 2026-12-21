/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import jsPDF from "jspdf";
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCheck2,
  FileDown,
  Gauge,
  Loader2,
  Mail,
  MapPin,
  Navigation,
  Package,
  Send,
  ShieldAlert,
  ShieldCheck,
  Signature,
  Truck,
  Wallet,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogCloseButton, DialogHeader, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  juntarEmails,
  resolverDestinatariosCliente,
  separarEmails,
} from "@/lib/clienteEmails";
import { enviarEmailCliente } from "@/services/email/zohoEmailService";
import { Badge } from "@/components/ui/badge";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { resolverMidiaPod } from "@/services/comprovantes/podMediaService";
import {
  buscarKmEvidenciasDaOS,
  type AlocacaoKmEvidencias,
} from "@/services/operacao/kmEvidenciasService";
import {
  buscarTemposReaisAlocacao,
  formatarDuracaoMin,
  type TemposOperacionaisReais,
} from "@/services/escala/escalaTemposService";
import { obterLabelStatus } from "./escalaStatus";
import {
  formatarDataHoraChecklistSP,
  formatarDataHoraOperacaoSP,
  formatarHoraOperacaoSP,
} from "@/lib/operacaoTempo";
import {
  montarEnderecoParada,
  normalizarStatusParadaChave,
  ordenarParadasOperacao,
  podTemRegistroRaio,
  rotuloStatusParada,
  vincularPodsPorParada,
} from "@/lib/operacaoParadas";
import {
  linkGoogleMapsParada,
  montarFotosParada,
  montarMensagemParadaWhatsApp,
  type DadosParadaIndividual,
  type FotoParadaIndividual,
} from "@/lib/paradaIndividual";
import { baixarPdfParadaIndividual } from "@/lib/pdf/paradaIndividualPdf";
import { lerChecklistVeiculo } from "@/lib/checklistVeiculo";

interface ParadaRota {
  id: string;
  sequencia: number;
  tipo: string | null;
  status: string | null;
  destinatario: string | null;
  endereco: string | null;
  numero: string | null;
  bairro: string | null;
  cidade: string | null;
  uf: string | null;
  numero_nota: string | null;
  volumes: number | null;
  data_hora: string | null;
  ocorrencia: string | null;
  latitude: number | null;
  longitude: number | null;
  metadata: Record<string, any> | null;
}

interface PodRota {
  id: string;
  parada_id: string | null;
  nome_recebedor: string | null;
  documento_recebedor: string | null;
  receiver_relationship: string | null;
  data_hora_entrega: string | null;
  created_at: string | null;
  status: string | null;
  observacao: string | null;
  foto_entrega_url: string | null;
  foto_canhoto_url: string | null;
  foto_fachada_url?: string | null;
  canhoto_frente_url?: string | null;
  canhoto_verso_url?: string | null;
  assinatura_url: string | null;
  tipo_comprovante?: string | null;
  latitude: number | null;
  longitude: number | null;
  fora_geofence: boolean;
  distancia_parada_metros: number | null;
  justificativa_geofence: string | null;
}

interface AlertaOperacao {
  id: string;
  tipo: string | null;
  severidade: string | null;
  mensagem: string | null;
  status: string | null;
  created_at: string | null;
}

interface DadosDossie {
  aloc: Record<string, any>;
  paradas: ParadaRota[];
  pods: PodRota[];
  km: AlocacaoKmEvidencias | null;
  tempos: TemposOperacionaisReais | null;
  alertas: AlertaOperacao[];
  midiasExtras: { chegada: string | null; coleta: string | null; veiculo: string | null };
}

export interface DossieRotaFechadaProps {
  alocacao: any | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  embedded?: boolean;
  onAbrirPainelExecutivo?: () => void;
}

const STATUS_PARADA_BADGE: Record<string, string> = {
  entregue: "border-emerald-200 bg-emerald-50 text-emerald-700",
  concluida: "border-emerald-200 bg-emerald-50 text-emerald-700",
  chegou: "border-blue-200 bg-blue-50 text-blue-700",
  no_local: "border-blue-200 bg-blue-50 text-blue-700",
  devolvida: "border-amber-200 bg-amber-50 text-amber-700",
  ocorrencia: "border-rose-200 bg-rose-50 text-rose-700",
  em_rota: "border-indigo-200 bg-indigo-50 text-indigo-700",
  pendente: "border-slate-200 bg-slate-50 text-slate-600",
};

const fmtDataHora = (d?: string | null, ref?: string | null) =>
  formatarDataHoraOperacaoSP(d, ref) || "—";
const fmtHora = (d?: string | null, ref?: string | null) =>
  formatarHoraOperacaoSP(d, ref) || "—";
const money = (v: unknown) => {
  const n = Number(v);
  return (Number.isFinite(n) ? n : 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
};

function normalizarStatusParada(status: string | null | undefined): string {
  return normalizarStatusParadaChave(status);
}

/** Se existe POD válido vinculado, o status real da parada é o da entrega (nunca "chegou"). */
function statusEfetivoParada(p: ParadaRota, pod: PodRota | undefined): string | null {
  if (pod && (pod.data_hora_entrega || /entreg|deliver/i.test(String(pod.status || "")))) {
    return pod.status || "entregue";
  }
  return p.status;
}

interface ResumoParadaCtx {
  cliente: string;
  prestador: string;
  placa: string;
  veiculo?: string | null;
  romaneio: string;
  status: string;
}

function montarDadosParadaIndividual(
  p: ParadaRota,
  pod: PodRota | undefined,
  numeroParada: number,
  ctx: {
    resumo: ResumoParadaCtx;
    codigoAlocacao: string;
    dataOperacao?: string | null;
    fotos: FotoParadaIndividual[];
  },
): DadosParadaIndividual {
  const latitude = p.latitude ?? pod?.latitude ?? null;
  const longitude = p.longitude ?? pod?.longitude ?? null;
  const geofencing =
    pod && podTemRegistroRaio(pod)
      ? pod.fora_geofence
        ? `Fora do Raio${pod.distancia_parada_metros != null ? ` • ${Math.round(pod.distancia_parada_metros)}m` : ""}${pod.justificativa_geofence ? ` · ${pod.justificativa_geofence}` : ""}`
        : "Dentro do Raio"
      : null;
  return {
    numeroParada,
    destinatario: p.destinatario || p.endereco || "Parada",
    operacao: ctx.codigoAlocacao || ctx.resumo.romaneio || "Operação",
    codigoAlocacao: ctx.codigoAlocacao || null,
    romaneio: ctx.resumo.romaneio,
    cliente: ctx.resumo.cliente,
    prestador: ctx.resumo.prestador,
    placa: ctx.resumo.placa,
    veiculo: ctx.resumo.veiculo,
    dataOperacao: ctx.dataOperacao || null,
    status: rotuloStatusParada(statusEfetivoParada(p, pod)),
    endereco: montarEnderecoParada(p),
    numeroNota: p.numero_nota,
    volumes: p.volumes,
    recebedor: pod?.nome_recebedor || null,
    documentoRecebedor: pod?.documento_recebedor || null,
    vinculo: pod?.receiver_relationship || null,
    dataHora: pod?.data_hora_entrega || p.data_hora || null,
    referenciaDataHora: p.data_hora,
    geofencing,
    observacao: pod?.observacao || p.ocorrencia || null,
    latitude,
    longitude,
    fotos: ctx.fotos,
    assinaturaUrl: pod?.assinatura_url || null,
  };
}

interface BipagemView {
  bipados: number | null;
  esperados: number | null;
  falta: number;
  sobra: number;
  avaria: boolean;
  divergente: boolean;
  observacao: string | null;
}

function lerBipagem(meta: Record<string, any> | null | undefined, volumesParada: number | null): BipagemView | null {
  const b = meta?.bipagem ?? meta?.conferencia_bipagem;
  if (!b || typeof b !== "object") return null;
  const num = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const bipados = num(b.bipados ?? b.volumes_bipados ?? b.lidos ?? b.qtd_bipada);
  const esperados = num(b.esperados ?? b.volumes_esperados ?? b.qtd_esperada ?? volumesParada);
  const falta = num(b.falta ?? b.faltando) ?? (esperados != null && bipados != null ? Math.max(esperados - bipados, 0) : 0);
  const sobra = num(b.sobra ?? b.adicionais) ?? (esperados != null && bipados != null ? Math.max(bipados - esperados, 0) : 0);
  const avaria = b.avaria === true || /avaria/i.test(String(b.ocorrencia || b.status || ""));
  const divergente =
    b.divergencia === true || falta > 0 || sobra > 0 || avaria || /diverg/i.test(String(b.status || ""));
  return { bipados, esperados, falta, sobra, avaria, divergente, observacao: b.observacao || b.motivo || null };
}

interface ReordenacaoView {
  anterior: unknown;
  nova: unknown;
  motivo: string | null;
  horario: string | null;
}

function lerReordenacao(meta: Record<string, any> | null | undefined): ReordenacaoView[] {
  const r = meta?.reordenacao;
  if (!r) return [];
  const lista = Array.isArray(r) ? r : [r];
  return lista
    .map((x: any) => ({
      anterior: x?.sequencia_anterior ?? x?.de ?? x?.antes ?? null,
      nova: x?.sequencia_nova ?? x?.para ?? x?.depois ?? null,
      motivo: x?.motivo ?? x?.justificativa ?? x?.observacao ?? null,
      horario: x?.data_hora ?? x?.horario ?? null,
    }))
    .filter((x) => x.anterior != null || x.nova != null || x.motivo);
}

async function urlParaDataUrl(url: string): Promise<string | null> {
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Falha ao ler imagem"));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export default function DossieRotaFechada({
  alocacao,
  open = true,
  onOpenChange,
  embedded = false,
  onAbrirPainelExecutivo,
}: DossieRotaFechadaProps) {
  const alocacaoId = String(alocacao?.id || "");
  const osIdInicial = String(alocacao?.osId || alocacao?.metadata?.ordem_servico_id || "").trim();
  const [carregando, setCarregando] = useState(false);
  const [dados, setDados] = useState<DadosDossie | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [copiadoParadaId, setCopiadoParadaId] = useState<string | null>(null);
  const [gerandoPdfParadaId, setGerandoPdfParadaId] = useState<string | null>(null);
  const [emailOpen, setEmailOpen] = useState(false);
  const [emailPara, setEmailPara] = useState("");
  const [emailCc, setEmailCc] = useState("");
  const [enviandoEmail, setEnviandoEmail] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alocacaoRef = useRef(alocacao);
  alocacaoRef.current = alocacao;

  const carregar = useCallback(async () => {
    if (!alocacaoId) return;
    setCarregando(true);
    try {
      const [alocRes, paradasRes, podsRes, proofsRes, alertasRes] = await Promise.all([
        supabase.from("alocacoes_escala").select("*").eq("id", alocacaoId).maybeSingle(),
        supabase
          .from("rota_paradas")
          .select("id, sequencia, tipo, status, destinatario, endereco, numero, bairro, cidade, uf, numero_nota, volumes, data_hora, ocorrencia, latitude, longitude, metadata")
          .eq("alocacao_id", alocacaoId)
          .order("sequencia", { ascending: true }),
        supabase
          .from("entregas_protocolo")
          .select("id, parada_id, nome_recebedor, documento_recebedor, receiver_relationship, data_hora_entrega, created_at, status, observacao, foto_entrega_url, foto_canhoto_url, assinatura_url, latitude, longitude, fora_geofence, distancia_parada_metros, justificativa_geofence")
          .eq("alocacao_id", alocacaoId)
          .order("data_hora_entrega", { ascending: true }),
        supabase
          .from("delivery_proofs")
          .select("id, parada_id, status, receiver_name, receiver_document, receiver_relationship, delivered_at, created_at, photo_url, foto_canhoto_url, canhoto_frente_url, canhoto_verso_url, signature_url, latitude, longitude, tipo_comprovante, observation")
          .eq("operation_id", alocacaoId)
          .order("created_at", { ascending: true }),
        supabase
          .from("operacao_alertas")
          .select("id, tipo, severidade, mensagem, status, created_at")
          .eq("alocacao_id", alocacaoId)
          .order("created_at", { ascending: false })
          .limit(20),
      ]);

      const alocRow = (alocRes.data || {}) as Record<string, any>;
      const osId = String(osIdInicial || alocRow.ordem_servico_id || "").trim();

      const [kmRes, tempos, osRes] = await Promise.all([
        osId ? buscarKmEvidenciasDaOS(osId).catch(() => null) : Promise.resolve(null),
        buscarTemposReaisAlocacao(alocacaoId).catch(() => null),
        osId
          ? supabase.from("ordens_servico").select("id, numero, cliente, cliente_id, unidade, status").eq("id", osId).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const osRow = (osRes?.data || {}) as Record<string, any>;

      // Nome real do Cliente (clientes.nome_fantasia / razao_social) e Unidade.
      let clienteNome = String(alocRow.cliente_nome || alocacaoRef.current?.clienteNome || alocacaoRef.current?.cliente_nome || "").trim();
      const clienteId = String(alocRow.cliente_id || alocacaoRef.current?.clienteId || osRow.cliente_id || "").trim();
      if (clienteId && (!clienteNome || clienteNome === "—")) {
        const { data: cliRow } = await supabase
          .from("clientes")
          .select("nome_fantasia, razao_social")
          .eq("id", clienteId)
          .maybeSingle();
        const nomeCli = (cliRow as any)?.nome_fantasia || (cliRow as any)?.razao_social;
        if (nomeCli) clienteNome = String(nomeCli);
      }
      if (!clienteNome) clienteNome = String(osRow.cliente || "—");
      const unidade = String(
        osRow.unidade || alocRow.metadata?.unidade || alocRow.metadata?.unidade_carregamento || alocacaoRef.current?.unidade || "—",
      );

      const kmAloc = (kmRes?.alocacoes || []).find((a) => a.alocacao_id === alocacaoId) || kmRes?.alocacoes?.[0] || null;

      // Consolida entregas_protocolo + delivery_proofs por parada_id (vínculo
      // estrito da parada; nunca por índice/sequência). Campos de canhoto
      // frente/verso e foto_url vêm do delivery_proofs quando disponíveis.
      const podPorParadaBruto = new Map<string, Record<string, any>>();
      for (const raw of (podsRes.data || []) as Record<string, unknown>[]) {
        const pid = String(raw.parada_id || "").trim();
        if (!pid) continue;
        podPorParadaBruto.set(pid, { ...raw });
      }
      for (const raw of (proofsRes.data || []) as Record<string, unknown>[]) {
        const pid = String(raw.parada_id || "").trim();
        if (!pid) continue;
        const atual = podPorParadaBruto.get(pid);
        if (!atual) {
          podPorParadaBruto.set(pid, {
            ...raw,
            foto_entrega_url: raw.photo_url ?? null,
            assinatura_url: raw.signature_url ?? null,
            nome_recebedor: raw.receiver_name ?? null,
            documento_recebedor: raw.receiver_document ?? null,
            data_hora_entrega: raw.delivered_at ?? null,
            observacao: raw.observation ?? null,
          });
          continue;
        }
        podPorParadaBruto.set(pid, {
          ...raw,
          ...atual,
          nome_recebedor: atual.nome_recebedor ?? raw.receiver_name ?? null,
          documento_recebedor: atual.documento_recebedor ?? raw.receiver_document ?? null,
          receiver_relationship: atual.receiver_relationship ?? raw.receiver_relationship ?? null,
          data_hora_entrega: atual.data_hora_entrega ?? raw.delivered_at ?? null,
          observacao: atual.observacao ?? raw.observation ?? null,
          foto_entrega_url: atual.foto_entrega_url ?? raw.photo_url ?? null,
          foto_canhoto_url: atual.foto_canhoto_url ?? raw.foto_canhoto_url ?? null,
          canhoto_frente_url: raw.canhoto_frente_url ?? atual.canhoto_frente_url ?? null,
          canhoto_verso_url: raw.canhoto_verso_url ?? atual.canhoto_verso_url ?? null,
          assinatura_url: atual.assinatura_url ?? raw.signature_url ?? null,
        });
      }
      const resolverSe = async (valor: unknown): Promise<string | null> => {
        const txt = String(valor ?? "").trim();
        return txt ? resolverMidiaPod(txt) : null;
      };
      const pods: PodRota[] = await Promise.all(
        Array.from(podPorParadaBruto.values()).map(async (p) => ({
          id: String(p.id || ""),
          parada_id: (p.parada_id as string) || null,
          nome_recebedor: (p.nome_recebedor as string) || null,
          documento_recebedor: (p.documento_recebedor as string) || null,
          receiver_relationship: (p.receiver_relationship as string) || null,
          data_hora_entrega: (p.data_hora_entrega as string) || null,
          created_at: (p.created_at as string) || null,
          status: (p.status as string) || null,
          observacao: (p.observacao as string) || null,
          foto_entrega_url: await resolverSe(p.foto_entrega_url ?? p.photo_url),
          foto_canhoto_url: await resolverSe(p.foto_canhoto_url),
          foto_fachada_url: await resolverSe(p.foto_fachada_url ?? p.foto_chegada_url),
          canhoto_frente_url: await resolverSe(p.canhoto_frente_url),
          canhoto_verso_url: await resolverSe(p.canhoto_verso_url),
          assinatura_url: await resolverSe(p.assinatura_url ?? p.signature_url),
          tipo_comprovante: (p.tipo_comprovante as string) || null,
          latitude: p.latitude != null ? Number(p.latitude) : null,
          longitude: p.longitude != null ? Number(p.longitude) : null,
          fora_geofence: p.fora_geofence === true,
          distancia_parada_metros: p.distancia_parada_metros != null ? Number(p.distancia_parada_metros) : null,
          justificativa_geofence: (p.justificativa_geofence as string) || null,
        })),
      );

      const appMotorista = ((alocRow.metadata || {}) as Record<string, any>)?.app_motorista || {};
      const checklistMeta = ((alocRow.metadata || {}) as Record<string, any>)?.checklist_veiculo
        || ((alocRow.metadata || {}) as Record<string, any>)?.checklistVeiculo || {};
      const fotoVeiculoRaw = checklistMeta?.foto_url || checklistMeta?.foto_veiculo_url || null;
      const [chegadaResolvida, coletaResolvida, veiculoResolvido] = await Promise.all([
        resolverMidiaPod(typeof appMotorista.foto_chegada_url === "string" ? appMotorista.foto_chegada_url : null),
        resolverMidiaPod(typeof appMotorista.foto_coleta_url === "string" ? appMotorista.foto_coleta_url : null),
        resolverMidiaPod(typeof fotoVeiculoRaw === "string" ? fotoVeiculoRaw : null),
      ]);

      setDados({
        aloc: { ...(alocacaoRef.current || {}), ...alocRow, clienteNome, unidade },
        paradas: ordenarParadasOperacao(
          ((paradasRes.data || []) as Record<string, unknown>[]).map((p) => ({
            id: String(p.id),
            sequencia: Number(p.sequencia) || 0,
            tipo: (p.tipo as string) || null,
            status: (p.status as string) || null,
            destinatario: (p.destinatario as string) || null,
            endereco: (p.endereco as string) || null,
            numero: (p.numero as string) || null,
            bairro: (p.bairro as string) || null,
            cidade: (p.cidade as string) || null,
            uf: (p.uf as string) || null,
            numero_nota: (p.numero_nota as string) || null,
            volumes: p.volumes != null ? Number(p.volumes) : null,
            data_hora: (p.data_hora as string) || null,
            ocorrencia: (p.ocorrencia as string) || null,
            latitude: p.latitude != null ? Number(p.latitude) : null,
            longitude: p.longitude != null ? Number(p.longitude) : null,
            metadata: (p.metadata as Record<string, any>) || null,
          })),
        ),
        pods,
        km: kmAloc,
        tempos: tempos || null,
        alertas: (alertasRes.data || []) as AlertaOperacao[],
        midiasExtras: { chegada: chegadaResolvida, coleta: coletaResolvida, veiculo: veiculoResolvido },
      });
    } catch (e) {
      console.error("[RelatorioExecutivo] Falha ao carregar relatório executivo:", e);
    } finally {
      setCarregando(false);
    }
  }, [alocacaoId, osIdInicial]);

  useEffect(() => {
    if (!alocacaoId) {
      setDados(null);
      return;
    }
    void carregar();
  }, [alocacaoId, carregar]);

  // Realtime: qualquer ação do App atualiza o Relatório Executivo aberto.
  useEffect(() => {
    if (!alocacaoId || (!embedded && !open)) return;
    const agendar = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => void carregar(), 400);
    };
    const channel = supabase
      .channel(`dossie-rota-${alocacaoId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala", filter: `id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "entregas_protocolo", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs", filter: `operation_id=eq.${alocacaoId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "operacao_alertas", filter: `alocacao_id=eq.${alocacaoId}` }, agendar)
      .subscribe();
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      supabase.removeChannel(channel);
    };
  }, [alocacaoId, embedded, open, carregar]);

  const resumo = useMemo(() => {
    const aloc = dados?.aloc || {};
    const meta = (aloc.metadata || {}) as Record<string, any>;
    const tempos = dados?.tempos;
    const kmMeta = (meta.km || {}) as Record<string, unknown>;
    const kmInicial = Number(meta.kmInicial ?? kmMeta.inicial ?? dados?.km?.km?.km_inicial ?? 0) || 0;
    const kmFinal = Number(meta.kmFinal ?? kmMeta.final ?? dados?.km?.km?.km_final ?? 0) || 0;
    const kmTotal = Math.max(
      Number(dados?.km?.km?.km_rodado ?? aloc.km_realizados ?? kmFinal - kmInicial) || 0,
      0,
    );
    const franquia = Number(meta.faturamento?.franquia_km ?? 0) || 0;
    const kmExcedente = Math.max(kmTotal - franquia, 0);
    const paradas = dados?.paradas || [];
    const entregues = paradas.filter((p) => {
      const st = normalizarStatusParada(p.status);
      return st === "entregue" || st === "concluida";
    }).length;
    const devolvidas = paradas.filter((p) => normalizarStatusParada(p.status) === "devolvida").length;
    const pendentes = paradas.length - entregues - devolvidas;
    const valorCliente =
      Number(aloc.valor_cliente ?? meta.totals?.cliente?.total ?? 0) ||
      Number(meta.faturamento?.ajuste_manual ?? 0);
    const valorPrestador =
      Number(aloc.valor_prestador ?? meta.totals?.prestador?.total ?? aloc.valor_repasse ?? 0) || 0;
    return {
      cliente: aloc.clienteNome || aloc.cliente_nome || meta.clienteNome || "—",
      unidade: aloc.unidade || meta.unidade || meta.unidade_carregamento || "—",
      prestador: aloc.prestadorNome || meta.prestadorNome || "—",
      placa: aloc.placa || aloc.prestadorVeiculo?.placa || "—",
      veiculo: aloc.tipo_veiculo || aloc.prestadorVeiculo?.tipo_veiculo || null,
      romaneio: aloc.romaneio_cliente || meta.numeroOC || "—",
      origem:
        aloc.origem ||
        [aloc.endereco_origem?.logradouro, aloc.endereco_origem?.numero, aloc.endereco_origem?.cidade]
          .filter(Boolean)
          .join(", ") ||
        "—",
      status: aloc.status || "",
      kmInicial,
      kmFinal,
      kmTotal,
      franquia,
      kmExcedente,
      valorCliente,
      valorPrestador,
      entregues,
      devolvidas,
      pendentes,
      totalParadas: paradas.length,
      tempos,
    };
  }, [dados]);

  const checklistVeiculo = useMemo(() => lerChecklistVeiculo(dados?.aloc?.metadata), [dados]);
  const podPorParada = useMemo(
    () => vincularPodsPorParada(dados?.paradas || [], dados?.pods || []),
    [dados],
  );
  const codigoAlocacao = String(dados?.aloc?.codigo_alocacao || alocacao?.codigoAlocacao || "");

  const midias = useMemo<LightboxMedia[]>(() => {
    const lista: LightboxMedia[] = [];
    const aloc = dados?.aloc || {};
    const meta = (aloc.metadata || {}) as Record<string, any>;
    const app = (meta.app_motorista || {}) as Record<string, unknown>;
    const vistos = new Set<string>();
    const push = (url?: string | null, label?: string) => {
      const u = String(url || "").trim();
      if (!u || vistos.has(u)) return;
      vistos.add(u);
      lista.push({ url: u, label: label || "Evidência" });
    };
    push(dados?.midiasExtras?.chegada || (typeof app.foto_chegada_url === "string" ? app.foto_chegada_url : null), "Chegada no Pátio / CD");
    push(dados?.midiasExtras?.coleta || (typeof app.foto_coleta_url === "string" ? app.foto_coleta_url : null), "Foto do Veículo Carregado / Carga");
    push(dados?.km?.km?.foto_km_inicial_url, "Hodômetro — KM Inicial");
    push(dados?.km?.km?.foto_km_final_url, "Hodômetro — KM Final");
    push(dados?.midiasExtras?.veiculo, "Foto do Veículo (Checklist)");
    (dados?.paradas || []).forEach((p, idx) => {
      const pod = podPorParada.get(p.id);
      const rotulo = `${idx + 1}. ${p.destinatario || "Parada"}`;
      for (const foto of montarFotosParada(pod, p.metadata)) {
        push(foto.url, `${rotulo} — ${foto.label}`);
      }
      push(pod?.assinatura_url, `${rotulo} — Assinatura`);
    });
    return lista;
  }, [dados, podPorParada]);

  const midiasCd = useMemo(() => {
    const lista: Array<{ url: string; label: string }> = [];
    const push = (url?: string | null, label?: string) => {
      const u = String(url || "").trim();
      if (!u || lista.some((m) => m.url === u)) return;
      lista.push({ url: u, label: label || "Foto da Operação" });
    };
    push(dados?.midiasExtras?.chegada, "Chegada no CD");
    push(dados?.midiasExtras?.coleta, "Foto do Veículo Carregado / Carga");
    push(dados?.midiasExtras?.veiculo, "Foto do Veículo (Checklist)");
    return lista;
  }, [dados]);

  const gerarPdf = useCallback(async () => {
    if (!dados) return;
    setGerandoPdf(true);
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      let y = 18;

      doc.setFillColor(46, 16, 101);
      doc.rect(0, 0, pageW, 24, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(14);
      doc.text("CONEXÃO EXPRESS — Dossiê de Paradas & Evidências", 14, 12);
      doc.setFontSize(9);
      doc.text(`Gerado em ${new Date().toLocaleString("pt-BR")}`, 14, 18);
      doc.setTextColor(30, 41, 59);
      y = 34;

      const linha = (texto: string, size = 10, bold = false) => {
        if (y > 282) {
          doc.addPage();
          y = 18;
        }
        doc.setFontSize(size);
        doc.setFont("helvetica", bold ? "bold" : "normal");
        doc.text(texto, 14, y);
        y += size <= 9 ? 5 : 6;
      };

      linha("RESUMO OPERACIONAL E FINANCEIRO", 12, true);
      if (codigoAlocacao) linha(`Código da Alocação: ${codigoAlocacao}`);
      linha(`Cliente: ${resumo.cliente}   ·   Unidade: ${resumo.unidade}`);
      linha(`Prestador: ${resumo.prestador}   ·   Placa: ${resumo.placa}`);
      linha(`Romaneio/OC: ${resumo.romaneio}   ·   Status: ${obterLabelStatus(resumo.status)}`);
      linha(`Origem: ${resumo.origem}`);
      linha(`Paradas: ${resumo.totalParadas} (entregues ${resumo.entregues}, pendentes ${resumo.pendentes}, devolvidas ${resumo.devolvidas})`);
      linha(`KM: inicial ${resumo.kmInicial} · final ${resumo.kmFinal} · total ${resumo.kmTotal} · franquia ${resumo.franquia} · excedente ${resumo.kmExcedente}`);
      linha(`Faturamento do Cliente: ${money(resumo.valorCliente)}`);
      linha(`Repasse Líquido do Prestador: ${money(resumo.valorPrestador)}`);
      y += 3;

      linha("MARCOS DA VIAGEM", 12, true);
      linha(`Chegada no Pátio: ${fmtHora(resumo.tempos?.chegadaOrigem)}`);
      linha(`Início Carregamento: ${fmtHora(resumo.tempos?.inicioCarregamento)}`);
      linha(`Fim Carregamento: ${fmtHora(resumo.tempos?.fimCarregamento)}`);
      linha(`Saída para Rua: ${fmtHora(resumo.tempos?.saidaRota)}`);
      linha(`Finalização das Entregas: ${fmtHora(resumo.tempos?.finalizacao)}`);
      y += 3;

      if (checklistVeiculo.itens.length > 0 || checklistVeiculo.horario) {
        linha("CHECKLIST DIÁRIO DO VEÍCULO", 12, true);
        if (checklistVeiculo.horario) linha(`Preenchido em: ${formatarDataHoraChecklistSP(checklistVeiculo.horario)}`, 9);
        checklistVeiculo.itens.forEach((it) => linha(`• ${it.titulo}: ${it.status}${it.horario ? ` (${fmtHora(it.horario)})` : ""}`, 8));
        y += 3;
      }

      linha("PARADAS / PROTOCOLOS", 12, true);
      ordenarParadasOperacao(dados.paradas || []).forEach((p, i) => {
        const pod = podPorParada.get(p.id);
        const metaParada = p.metadata || {};
        const pin = metaParada.pin_entrega != null ? String(metaParada.pin_entrega) : "";
        const bipagem = lerBipagem(metaParada, p.volumes);
        const reordenacoes = lerReordenacao(metaParada);
        linha(
          `${i + 1}. ${p.destinatario || "Parada"} — ${rotuloStatusParada(statusEfetivoParada(p, pod))}` +
            (pod?.nome_recebedor ? ` · Recebedor: ${pod.nome_recebedor}` : "") +
            (pod?.data_hora_entrega ? ` · ${fmtDataHora(pod.data_hora_entrega, p.data_hora)}` : "") +
            (pin ? ` · PIN: ${pin}` : ""),
          9,
        );
        if (podTemRegistroRaio(pod)) {
          linha(
            `   Geofencing: ${pod?.fora_geofence ? `FORA DO RAIO${pod.distancia_parada_metros != null ? ` (${Math.round(pod.distancia_parada_metros)}m)` : ""}` : "Dentro do raio"}` +
              (pod?.justificativa_geofence ? ` · Justificativa: ${pod.justificativa_geofence}` : ""),
            8,
          );
        }
        if (bipagem) {
          linha(
            `   Bipagem: ${bipagem.bipados ?? "—"}${bipagem.esperados != null ? ` / ${bipagem.esperados}` : ""} vol` +
              (bipagem.falta > 0 ? ` · Falta ${bipagem.falta}` : "") +
              (bipagem.sobra > 0 ? ` · Sobra ${bipagem.sobra}` : "") +
              (bipagem.avaria ? " · Avaria" : "") +
              (bipagem.divergente ? " · DIVERGÊNCIA" : " · Conferido"),
            8,
          );
        }
        reordenacoes.forEach((r) => {
          linha(
            `   Reordenação autorizada: ${r.anterior != null ? `${r.anterior} → ` : ""}${r.nova ?? ""}` +
              (r.motivo ? ` · Motivo: ${r.motivo}` : ""),
            8,
          );
        });
      });
      y += 3;

      if (midias.length > 0) {
        linha("EVIDÊNCIAS FOTOGRÁFICAS", 12, true);
        let fotosInseridas = 0;
        for (const m of midias.slice(0, 8)) {
          if (fotosInseridas >= 6) break;
          const dataUrl = await urlParaDataUrl(m.url);
          if (!dataUrl) {
            linha(`${m.label || "Evidência"}: ${m.url}`, 7);
            continue;
          }
          if (y > 230) {
            doc.addPage();
            y = 18;
          }
          try {
            const formato = dataUrl.includes("image/png") ? "PNG" : "JPEG";
            doc.addImage(dataUrl, formato, 14, y, 58, 40);
            doc.setFontSize(7);
            doc.text(m.label || "Evidência", 76, y + 6);
            y += 44;
            fotosInseridas++;
          } catch {
            linha(`${m.label || "Evidência"}: ${m.url}`, 7);
          }
        }
      }

      doc.save(`dossie-paradas-evidencias-${String(resumo.romaneio || codigoAlocacao || alocacaoId).replace(/[^\w.-]+/g, "-")}.pdf`);
      toast.success("Dossiê de Paradas PDF gerado.");
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao gerar PDF:", e);
      toast.error("Não foi possível gerar o Relatório Executivo PDF.");
    } finally {
      setGerandoPdf(false);
    }
  }, [dados, resumo, midias, alocacaoId, checklistVeiculo, codigoAlocacao, podPorParada]);

  const abrirEmailRelatorio = useCallback(async () => {
    if (!dados) return;
    const aloc = (dados.aloc || {}) as Record<string, any>;
    const clienteId = String(aloc.cliente_id || aloc.clienteId || "").trim();
    const clienteNome = String(resumo.cliente || "").trim();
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
    setEmailPara(juntarEmails(dest.para));
    setEmailCc(juntarEmails(dest.cc));
    setEmailOpen(true);
  }, [dados, resumo.cliente]);

  const enviarEmailRelatorio = useCallback(async () => {
    const para = separarEmails(emailPara);
    if (para.length === 0) {
      toast.error("Informe ao menos um destinatário em Para.");
      return;
    }
    const cc = separarEmails(emailCc);
    setEnviandoEmail(true);
    try {
      const resposta = await enviarEmailCliente(
        para[0],
        resumo.cliente || "Cliente",
        "geral",
        {
          assunto: `Dossiê de Paradas & Evidências — ${resumo.romaneio || codigoAlocacao || "Conexão Express"}`,
          mensagem: `Segue o Dossiê de Paradas & Evidências ${codigoAlocacao || resumo.romaneio || ""} — cliente ${resumo.cliente || ""} — unidade ${resumo.unidade || ""}.`,
          cliente: resumo.cliente,
          unidade: resumo.unidade,
          romaneio: resumo.romaneio,
          codigo_alocacao: codigoAlocacao,
          paradas: resumo.totalParadas,
          entregues: resumo.entregues,
          pendentes: resumo.pendentes,
          devolvidas: resumo.devolvidas,
        },
        juntarEmails([...para.slice(1), ...cc]),
      );
      if (resposta.success) {
        toast.success(cc.length > 0 ? `Relatório enviado com ${cc.length} e-mail(s) em cópia.` : "Relatório enviado por e-mail.");
        setEmailOpen(false);
      } else {
        toast.error(resposta.error || resposta.reason || "Não foi possível enviar o e-mail.");
      }
    } catch (e) {
      console.error("[RelatorioExecutivo] Erro ao enviar e-mail:", e);
      toast.error("Não foi possível enviar o Relatório Executivo por e-mail.");
    } finally {
      setEnviandoEmail(false);
    }
  }, [emailPara, emailCc, resumo, codigoAlocacao]);

  const construirInfoParada = useCallback(
    (p: ParadaRota, pod: PodRota | undefined, numeroParada: number): DadosParadaIndividual => {
      const fotos = montarFotosParada(pod, p.metadata);
      return montarDadosParadaIndividual(p, pod, numeroParada, {
        resumo,
        codigoAlocacao,
        dataOperacao: dados?.aloc?.data_escala || dados?.aloc?.data || null,
        fotos,
      });
    },
    [resumo, codigoAlocacao, dados],
  );

  const copiarWhatsAppParada = useCallback(
    async (p: ParadaRota, pod: PodRota | undefined, numeroParada: number) => {
      try {
        const info = construirInfoParada(p, pod, numeroParada);
        const mensagem = montarMensagemParadaWhatsApp(info);
        await navigator.clipboard.writeText(mensagem);
        setCopiadoParadaId(p.id);
        toast.success("Copiado!");
        setTimeout(() => setCopiadoParadaId((atual) => (atual === p.id ? null : atual)), 2000);
      } catch (e) {
        console.error("[DossieParadas] Erro ao copiar WhatsApp:", e);
        toast.error("Não foi possível copiar a mensagem da parada.");
      }
    },
    [construirInfoParada],
  );

  const gerarPdfDaParada = useCallback(
    async (p: ParadaRota, pod: PodRota | undefined, numeroParada: number) => {
      try {
        setGerandoPdfParadaId(p.id);
        const info = construirInfoParada(p, pod, numeroParada);
        await baixarPdfParadaIndividual(info);
        toast.success("PDF da parada gerado.");
      } catch (e) {
        console.error("[DossieParadas] Erro ao gerar PDF individual:", e);
        toast.error("Não foi possível gerar o PDF da parada.");
      } finally {
        setGerandoPdfParadaId(null);
      }
    },
    [construirInfoParada],
  );

  const conteudo = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#4A148C] text-white">
            <FileCheck2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-extrabold text-slate-800">Dossiê de Paradas &amp; Evidências</p>
            <p className="text-[11px] text-slate-500">
              {codigoAlocacao ? `${codigoAlocacao} · ` : ""}{resumo.cliente} · Unidade {resumo.unidade} · {resumo.placa} · {obterLabelStatus(resumo.status)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onAbrirPainelExecutivo && (
            <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={onAbrirPainelExecutivo}>
              <Activity className="h-3.5 w-3.5" /> Ver Painel Ao Vivo
            </Button>
          )}
          <a
            href="/torre-controle"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Navigation className="h-3.5 w-3.5" /> Acompanhar no Mapa
          </a>
          <Button size="sm" variant="outline" className="h-8 gap-1.5" onClick={() => void abrirEmailRelatorio()} disabled={!dados}>
            <Mail className="h-3.5 w-3.5" /> Enviar por E-mail
          </Button>
          <Button size="sm" className="h-8 gap-1.5 bg-[#4A148C] text-white hover:bg-[#3B1070]" onClick={gerarPdf} disabled={gerandoPdf || !dados}>
            {gerandoPdf ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Exportar Dossiê PDF
          </Button>
          {!embedded && <DialogCloseButton className="text-slate-500 hover:bg-slate-100 hover:text-slate-800" />}
        </div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-4 bg-slate-50 p-5">
        {carregando && !dados ? (
          <div className="flex items-center justify-center py-16 text-slate-500">
            <Loader2 className="mr-2 h-5 w-5 animate-spin" /> Carregando dossiê de paradas...
          </div>
        ) : !dados ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
            Salve a alocação para visualizar o Dossiê de Paradas &amp; Evidências.
          </div>
        ) : (
          <>
            {/* Resumo operacional e financeiro */}
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
              <CardResumo titulo="Cliente / Unidade" valor={`${resumo.cliente} · ${resumo.unidade}`} icone={<Truck className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Romaneio / OC" valor={String(resumo.romaneio)} icone={<FileCheck2 className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Paradas" valor={`${resumo.entregues} entregues · ${resumo.pendentes} pendentes · ${resumo.devolvidas} devolvidas`} icone={<Package className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Status" valor={obterLabelStatus(resumo.status)} icone={<CheckCircle2 className="h-3.5 w-3.5" />} />
              <CardResumo titulo="KM Inicial" valor={String(resumo.kmInicial)} icone={<Gauge className="h-3.5 w-3.5" />} />
              <CardResumo titulo="KM Final" valor={String(resumo.kmFinal)} icone={<Gauge className="h-3.5 w-3.5" />} />
              <CardResumo titulo="KM Total / Excedente" valor={`${resumo.kmTotal} km · exc. ${resumo.kmExcedente} km`} icone={<Activity className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Franquia" valor={`${resumo.franquia} km`} icone={<ShieldCheck className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Faturamento do Cliente" valor={money(resumo.valorCliente)} icone={<Wallet className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Repasse Líquido do Prestador" valor={money(resumo.valorPrestador)} icone={<Wallet className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Origem" valor={String(resumo.origem)} icone={<MapPin className="h-3.5 w-3.5" />} />
              <CardResumo titulo="Prestador / Placa" valor={`${resumo.prestador} · ${resumo.placa}`} icone={<Truck className="h-3.5 w-3.5" />} />
            </div>

            {/* Marcos da viagem */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-700">Marcos Reais da Viagem</p>
              <div className="grid grid-cols-2 gap-2 text-[11px] md:grid-cols-5">
                <Marco label="Chegada no Pátio" hora={resumo.tempos?.chegadaOrigem} />
                <Marco label="Início Carregamento" hora={resumo.tempos?.inicioCarregamento} />
                <Marco label="Fim Carregamento" hora={resumo.tempos?.fimCarregamento} />
                <Marco label="Saída para Rua" hora={resumo.tempos?.saidaRota} />
                <Marco label="Finalização das Entregas" hora={resumo.tempos?.finalizacao} />
              </div>
              <p className="mt-2 text-[10px] text-slate-400">
                Tempo total: {formatarDuracaoMin(resumo.tempos?.tempoTotalMin ?? null)}
              </p>
            </div>

            {/* Checklist diário do veículo */}
            {(checklistVeiculo.itens.length > 0 || checklistVeiculo.horario || checklistVeiculo.foto) && (
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                  <ShieldCheck className="h-3.5 w-3.5" /> Checklist Diário do Veículo
                  {checklistVeiculo.horario && <span className="ml-2 text-[10px] font-medium normal-case text-slate-500">· {formatarDataHoraChecklistSP(checklistVeiculo.horario)}</span>}
                </p>
                {checklistVeiculo.itens.length > 0 && (
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                    {checklistVeiculo.itens.map((it) => (
                      <div
                        key={it.titulo}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
                      >
                        <span className="min-w-0 truncate" title={it.titulo}>
                          {it.titulo}
                          {it.horario ? <span className="ml-1 text-[10px] font-normal text-slate-400">({fmtHora(it.horario)})</span> : null}
                        </span>
                        <Badge
                          variant="outline"
                          className={`shrink-0 text-[10px] ${it.ok === true ? "border-emerald-200 bg-emerald-50 text-emerald-700" : it.ok === false ? "border-rose-200 bg-rose-50 text-rose-700" : "border-slate-200 bg-slate-100 text-slate-600"}`}
                        >
                          {it.status}
                        </Badge>
                      </div>
                    ))}
                  </div>
                )}
                {checklistVeiculo.foto && (
                  <Button size="sm" variant="outline" className="mt-2 h-7 gap-1 text-[10px]" onClick={() => setLightboxUrl(checklistVeiculo.foto!)}>
                    <Camera className="h-3 w-3" /> Ver foto do veículo
                  </Button>
                )}
              </div>
            )}

            {/* Fotos da operação (CD / veículo carregado) — bloco próprio, separado das paradas */}
            {midiasCd.length > 0 && (
              <div className="rounded-xl border border-sky-200 bg-white p-4">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-sky-800">
                  <Camera className="h-3.5 w-3.5" /> Fotos da Operação — Chegada no CD / Veículo Carregado
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                  {midiasCd.map((m) => (
                    <button
                      key={m.url}
                      type="button"
                      onClick={() => setLightboxUrl(m.url)}
                      className="group overflow-hidden rounded-lg border border-sky-100 bg-sky-50/40 text-left shadow-sm hover:opacity-90"
                      title={`Ampliar: ${m.label}`}
                    >
                      <img src={m.url} alt={m.label} loading="lazy" className="h-24 w-full object-cover" />
                      <span className="block truncate bg-sky-900/85 px-2 py-1 text-[9px] font-black uppercase tracking-wide text-white">
                        {m.label}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Paradas / protocolos */}
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-slate-700">
                <Package className="h-3.5 w-3.5" /> Paradas & Protocolos ({dados.paradas.length})
              </p>
              {dados.paradas.length === 0 ? (
                <p className="text-[11px] text-slate-400">Nenhuma parada registrada.</p>
              ) : (
                <div className="space-y-2">
                  {dados.paradas.map((p, idx) => {
                    const pod = podPorParada.get(p.id);
                    const statusEfetivo = statusEfetivoParada(p, pod);
                    const st = normalizarStatusParada(statusEfetivo);
                    const metaParada = p.metadata || {};
                    const pin = metaParada.pin_entrega != null ? String(metaParada.pin_entrega) : "";
                    const bipagem = lerBipagem(metaParada, p.volumes);
                    const reordenacoes = lerReordenacao(metaParada);
                    const fotosParada = montarFotosParada(pod, metaParada);
                    const linkMapa = linkGoogleMapsParada(p.latitude ?? pod?.latitude, p.longitude ?? pod?.longitude);
                    const temEvidencias = fotosParada.length > 0 || Boolean(pod?.assinatura_url);
                    return (
                      <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-slate-800">
                              {idx + 1}. {p.destinatario || p.endereco || "Parada"}
                              {p.numero_nota ? <span className="ml-2 text-[10px] font-semibold text-slate-500">NF {p.numero_nota}</span> : null}
                            </p>
                            <p className="truncate text-[10px] text-slate-500">
                              {montarEnderecoParada(p)}
                            </p>
                          </div>
                          <Badge variant="outline" className={`text-[10px] ${STATUS_PARADA_BADGE[st] || STATUS_PARADA_BADGE.pendente}`}>
                            {rotuloStatusParada(statusEfetivo)}
                          </Badge>
                        </div>

                        {p.ocorrencia && (
                          <p className="mt-1 flex items-start gap-1 text-[10px] text-rose-600">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> {p.ocorrencia}
                          </p>
                        )}

                        <div className="mt-2 grid grid-cols-2 gap-2 text-[10px] md:grid-cols-5">
                          <InfoPequena label="Recebedor" valor={pod?.nome_recebedor || "—"} />
                          <InfoPequena label="RG/CPF" valor={pod?.documento_recebedor || "—"} />
                          {pod?.receiver_relationship ? (
                            <InfoPequena label="Vínculo" valor={pod.receiver_relationship} />
                          ) : null}
                          <InfoPequena label="Data/Hora" valor={pod?.data_hora_entrega ? fmtDataHora(pod.data_hora_entrega, p.data_hora) : (p.data_hora ? fmtDataHora(p.data_hora) : "—")} />
                          <InfoPequena
                            label="Coordenadas"
                            valor={
                              pod?.latitude != null && pod?.longitude != null
                                ? `${Number(pod.latitude).toFixed(5)}, ${Number(pod.longitude).toFixed(5)}`
                                : p.latitude != null && p.longitude != null
                                  ? `${Number(p.latitude).toFixed(5)}, ${Number(p.longitude).toFixed(5)}`
                                  : "—"
                            }
                          />
                        </div>

                        {bipagem && (
                          <div className={`mt-2 rounded-lg border px-2 py-1.5 text-[10px] ${bipagem.divergente ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
                            <span className="font-bold">Bipagem:</span>{" "}
                            {bipagem.bipados != null ? `${bipagem.bipados}` : "—"}
                            {bipagem.esperados != null ? ` / ${bipagem.esperados}` : ""} volumes
                            {bipagem.falta > 0 ? ` · Falta ${bipagem.falta}` : ""}
                            {bipagem.sobra > 0 ? ` · Sobra ${bipagem.sobra}` : ""}
                            {bipagem.avaria ? " · Avaria" : ""}
                            {!bipagem.divergente ? " · Conferido" : " · DIVERGÊNCIA"}
                            {bipagem.observacao ? ` · ${bipagem.observacao}` : ""}
                          </div>
                        )}
                        {reordenacoes.length > 0 && (
                          <div className="mt-1 space-y-0.5">
                            {reordenacoes.map((r, i) => (
                              <p key={i} className="text-[10px] text-amber-700">
                                <span className="font-bold">Reordenação autorizada:</span>{" "}
                                {r.anterior != null ? `${r.anterior} → ` : ""}{r.nova != null ? `${r.nova}` : ""}
                                {r.motivo ? ` · Motivo: ${r.motivo}` : ""}
                                {r.horario ? ` · ${fmtDataHora(r.horario)}` : ""}
                              </p>
                            ))}
                          </div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {pin && (
                            <Badge className="gap-1 border border-amber-200 bg-amber-50 text-[10px] text-amber-800">
                              <ShieldCheck className="h-3 w-3" /> PIN de entrega: {pin}
                            </Badge>
                          )}
                          {podTemRegistroRaio(pod) && (
                            pod?.fora_geofence ? (
                              <Badge className="gap-1 border border-rose-200 bg-rose-50 text-[10px] text-rose-700">
                                <ShieldAlert className="h-3 w-3" />
                                Fora do Raio{pod.distancia_parada_metros != null ? ` • ${Math.round(pod.distancia_parada_metros)}m` : ""}
                                {pod.justificativa_geofence ? ` · ${pod.justificativa_geofence}` : ""}
                              </Badge>
                            ) : (
                              <Badge className="gap-1 border border-emerald-200 bg-emerald-50 text-[10px] text-emerald-700">
                                <ShieldCheck className="h-3 w-3" /> Dentro do Raio
                              </Badge>
                            )
                          )}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-[10px] font-bold"
                            onClick={() => void copiarWhatsAppParada(p, pod, idx + 1)}
                          >
                            {copiadoParadaId === p.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            {copiadoParadaId === p.id ? "Copiado!" : "Copiar p/ WhatsApp"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 gap-1.5 text-[10px] font-bold"
                            onClick={() => void gerarPdfDaParada(p, pod, idx + 1)}
                            disabled={gerandoPdfParadaId === p.id}
                          >
                            {gerandoPdfParadaId === p.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileDown className="w-3 h-3" />}
                            {gerandoPdfParadaId === p.id ? "Gerando..." : "PDF da Parada"}
                          </Button>
                          {linkMapa ? (
                            <a
                              href={linkMapa}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-[10px] font-bold text-slate-700 hover:bg-slate-50"
                            >
                              <Navigation className="w-3 h-3" /> Ver no Mapa
                            </a>
                          ) : (
                            <span
                              className="inline-flex h-7 items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 text-[10px] font-semibold text-slate-400"
                              title="Parada sem coordenadas"
                            >
                              <Navigation className="w-3 h-3" /> Sem coordenadas
                            </span>
                          )}
                        </div>

                        {fotosParada.length > 0 && (
                          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                            {fotosParada.map((foto) => (
                              <button
                                key={`${foto.label}-${foto.url}`}
                                type="button"
                                onClick={() => setLightboxUrl(foto.url)}
                                className="group overflow-hidden rounded-lg border border-slate-200 bg-white text-left shadow-sm hover:border-[#4A148C]/40"
                                title={`Ampliar: ${foto.label}`}
                              >
                                <img
                                  src={foto.url}
                                  alt={foto.label}
                                  className="h-24 w-full object-cover transition group-hover:opacity-85"
                                  loading="lazy"
                                />
                                <span className="block truncate bg-[#4A148C] px-2 py-1 text-[9px] font-black uppercase tracking-wide text-white">
                                  {foto.label}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}

                        {pod?.assinatura_url && (
                          <div className="mt-3 rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                            <p className="mb-1.5 flex items-center gap-1 text-[9px] font-black uppercase tracking-wide text-[#4A148C]">
                              <Signature className="h-3 w-3" /> Assinatura
                            </p>
                            <button
                              type="button"
                              onClick={() => setLightboxUrl(pod.assinatura_url!)}
                              title="Ampliar assinatura"
                              className="block w-full"
                            >
                              <img
                                src={pod.assinatura_url}
                                alt="Assinatura do recebedor"
                                className="mx-auto h-28 max-w-[260px] object-contain rounded bg-white"
                                loading="lazy"
                              />
                            </button>
                          </div>
                        )}

                        {!temEvidencias && (
                          <p className="mt-3 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-[10px] font-semibold text-slate-400">
                            Sem evidências registradas para esta parada.
                          </p>
                        )}
                        {st === "devolvida" && (
                          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-[10px] text-amber-800">
                            <p className="font-black uppercase text-amber-700">Comprovante de Devolução</p>
                            <p className="mt-0.5">Motivo: {pod?.observacao || p.ocorrencia || p.status || "Devolução registrada"}</p>
                          </div>
                        )}
                        {pod?.observacao && st !== "devolvida" && <p className="mt-1 text-[10px] text-slate-500">{pod.observacao}</p>}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Alertas da operação */}
            {dados.alertas.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-amber-800">
                  <AlertTriangle className="h-3.5 w-3.5" /> Alertas de Geofencing / Operação
                </p>
                <div className="space-y-1">
                  {dados.alertas.map((a) => (
                    <p key={a.id} className="text-[10px] text-amber-800">
                      {fmtDataHora(a.created_at)} · {a.tipo || "alerta"} · {a.severidade || "—"} · {a.mensagem || ""} ({a.status || "aberto"})
                    </p>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <Lightbox open={Boolean(lightboxUrl)} media={midias} currentUrl={lightboxUrl} onUrlChange={setLightboxUrl} />

      <Dialog open={emailOpen} onOpenChange={setEmailOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5 text-[#4A148C]" /> Enviar Dossiê de Paradas por E-mail
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <p className="text-xs text-muted-foreground">
              Destinatários preenchidos automaticamente pelo cadastro do cliente (E-mail Corporativo + responsáveis Para / CC).
            </p>
            <div className="space-y-1">
              <Label className="text-xs">Para</Label>
              <Input
                value={emailPara}
                onChange={(e) => setEmailPara(e.target.value)}
                placeholder="cliente@exemplo.com, financeiro@exemplo.com"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Em Cópia (CC)</Label>
              <Input
                value={emailCc}
                onChange={(e) => setEmailCc(e.target.value)}
                placeholder="copia@exemplo.com"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEmailOpen(false)} disabled={enviandoEmail}>Cancelar</Button>
            <Button onClick={() => void enviarEmailRelatorio()} disabled={enviandoEmail} className="gap-1.5">
              {enviandoEmail ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {enviandoEmail ? "Enviando..." : "Enviar Dossiê"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );

  if (embedded) return conteudo;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="flex h-[96vh] w-[98vw] max-w-none flex-col overflow-hidden rounded-2xl p-0" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Dossiê de Paradas &amp; Evidências</DialogTitle>
        {conteudo}
      </DialogContent>
    </Dialog>
  );
}

function CardResumo({ titulo, valor, icone }: { titulo: string; valor: string; icone: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wide text-slate-500">
        {icone} {titulo}
      </p>
      <p className="mt-1 truncate text-xs font-bold text-slate-800" title={valor}>
        {valor}
      </p>
    </div>
  );
}

function InfoPequena({ label, valor }: { label: string; valor: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[9px] font-semibold uppercase text-slate-400">{label}</p>
      <p className="truncate text-slate-700" title={valor}>{valor}</p>
    </div>
  );
}

function Marco({ label, hora }: { label: string; hora?: string | null }) {
  const feito = Boolean(hora);
  return (
    <div className={`rounded-lg border px-2 py-1.5 ${feito ? "border-emerald-200 bg-emerald-50" : "border-slate-200 bg-slate-50"}`}>
      <p className="text-[9px] font-bold text-slate-500">{label}</p>
      <p className={`text-[11px] font-bold ${feito ? "text-emerald-700" : "text-slate-400"}`}>{feito ? fmtHora(hora) : "—"}</p>
    </div>
  );
}
