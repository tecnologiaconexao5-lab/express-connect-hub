import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Package, MapPin, Truck, User, Calendar, Camera, CheckCircle2,
  AlertTriangle, Eye, Loader2, FileCheck, Clock, FileDown, Copy, Check,
  Download, ImagePlus, MessageCircle, Pencil, Trash2, FileText,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { formatarDuracaoMin } from "@/services/escala/escalaTemposService";
import DossieEntregaSheet from "@/components/comprovantes/DossieEntregaSheet";
import AnexarEvidenciaManualDialog from "@/components/comprovantes/AnexarEvidenciaManualDialog";
import EnvioProtocoloWhatsAppDialog from "@/components/comprovantes/EnvioProtocoloWhatsAppDialog";
import {
  buscarEntregasDaOS,
  buscarComprovanteOS,
  type EntregaOS,
  type ComprovanteOSResumo,
  type PontoComprovanteOS,
  type EvidenciaPontoComprovante,
} from "@/services/comprovantes/comprovantesService";
import {
  baixarArquivoDeUrl,
  listarEnviosProtocoloOS,
  listarEvidenciasManuaisOS,
  removerArquivoFotoManual,
  salvarEvidenciaManualPonto,
  type EnvioProtocoloRegistro,
} from "@/services/comprovantes/evidenciasManuaisService";
import { montarInputProtocolo } from "@/services/protocolo/protocoloEntregaService";
import { numeroOSLimpo, rotuloNumeroOS } from "@/lib/protocoloWhatsapp";
import { gerarFichaComprovanteOS } from "@/lib/pdf/comprovanteOSFicha";
import {
  gerarProtocoloEntregaCliente,
  gerarProtocoloEntregaPdfBlob,
} from "@/lib/pdf/protocoloClientePdf";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import { eventTypeToLabel } from "@/components/torre-controle/eventAdapter";
import { formatarDataBR, formatarHoraBR } from "@/lib/formatDates";
import { gerarOrientacaoDespacho } from "@/lib/orientacaoDespachoTemplate";
import { obterInfoGlobal, obterClasseBadgeGlobal } from "@/components/operacao/statusGlobal";
import DiarioOsDrawer from "@/components/operacao/DiarioOsDrawer";
import {
  filtrarEventosDiario,
  formatarDataHoraDiarioBR,
  listarDiarioOS,
  obterNotasFixadasDiario,
  type EventoDiarioOS,
} from "@/services/operacao/diarioOsService";
import { useRealtimeTabelas } from "@/hooks/useRealtimeTabelas";

interface EntregasComprovantesProps {
  osId: string;
  numeroOs?: string | null;
}

/** Evidências de uma entrega (POD), na ordem cronológica coleta → entrega. */
function evidenciasDaEntrega(entrega: EntregaOS): { url: string; label: string }[] {
  const ehCanhotoFisico = entrega.tipo_comprovante === "canhoto_fisico_foto";
  const canhotoLabel = ehCanhotoFisico
    ? entrega.canhoto_fisico_devolvido
      ? "Canhoto Físico Devolvido na Base"
      : "Canhoto Fotografado (Aguardando Devolução Física)"
    : "Canhoto";
  return [
    { url: entrega.foto_chegada_url || "", label: "Foto de chegada" },
    { url: entrega.foto_carregamento_url || "", label: "Foto do Veículo Carregado / Carga" },
    { url: entrega.foto_coleta_url || "", label: "Foto da coleta" },
    { url: entrega.foto_chegada_entrega_url || "", label: "Foto de chegada (entrega)" },
    { url: entrega.foto_entrega_url || "", label: "Foto da entrega" },
    { url: entrega.canhoto_frente_url || entrega.foto_canhoto_url || "", label: canhotoLabel },
    { url: entrega.canhoto_verso_url || "", label: "Canhoto (Verso)" },
    { url: entrega.assinatura_url || "", label: ehCanhotoFisico ? "Comprovante Digital (Assinatura)" : "Assinatura" },
  ].filter((m) => Boolean(m.url));
}

/**
 * Visão ÚNICA e profissional de "Comprovantes e Entrega da OS".
 *  - Cabeçalho resumido (OS, cliente, prestador/placa, status) + PDFs;
 *  - Resumo por parada (Coleta + Entrega 1..N) com recebedor, horário,
 *    observação e grade de fotos/assinatura (ampliáveis) — cada parada exibe
 *    SOMENTE as suas próprias evidências;
 *  - Anexo manual de fotos/baixa por ponto (staff) convivendo com o POD do App;
 *  - Envio do Protocolo de Entrega pelo WhatsApp;
 *  - "Ver comprovante (POD)" por parada e Linha do Tempo em aba secundária.
 */
export default function EntregasComprovantes({ osId, numeroOs }: EntregasComprovantesProps) {
  const [entregas, setEntregas] = useState<EntregaOS[]>([]);
  const [resumo, setResumo] = useState<ComprovanteOSResumo | null>(null);
  const [envios, setEnvios] = useState<EnvioProtocoloRegistro[]>([]);
  const [loading, setLoading] = useState(true);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [gerandoProtocolo, setGerandoProtocolo] = useState(false);
  const [exportandoFotos, setExportandoFotos] = useState(false);
  const [galeriaUrl, setGaleriaUrl] = useState<string | null>(null);
  const [dossiePodId, setDossiePodId] = useState<string | null>(null);
  const [copiadoPontos, setCopiadoPontos] = useState(false);
  const [textoDespacho, setTextoDespacho] = useState("");
  const [despachoEditado, setDespachoEditado] = useState(false);
  const [copiadoDespacho, setCopiadoDespacho] = useState(false);
  const [modoDespacho, setModoDespacho] = useState<"previa" | "editar">("previa");
  const [pontoManual, setPontoManual] = useState<PontoComprovanteOS | null>(null);
  const [dialogEnvioOpen, setDialogEnvioOpen] = useState(false);
  const [previewPdf, setPreviewPdf] = useState<{ url: string; filename: string } | null>(null);
  const [diarioEventos, setDiarioEventos] = useState<EventoDiarioOS[]>([]);
  const [diarioOpen, setDiarioOpen] = useState(false);

  const carregarDiario = useCallback(async () => {
    if (!osId) {
      setDiarioEventos([]);
      return;
    }
    try {
      const lista = await listarDiarioOS(osId);
      setDiarioEventos(lista);
    } catch {
      // leitura resiliente do diário
    }
  }, [osId]);

  useEffect(() => {
    void carregarDiario();
  }, [carregarDiario]);

  useRealtimeTabelas({
    canal: `entregas-diario-os-${osId || "none"}`,
    tabelas: osId
      ? [
          { table: "os_historico", filter: `os_id=eq.${osId}` },
          { table: "eventos_oficiais", filter: `entity_id=eq.${osId}` },
          { table: "ordens_servico", filter: `id=eq.${osId}` },
        ]
      : [],
    onChange: () => carregarDiario(),
    intervaloPollingMs: 20000,
    enabled: Boolean(osId),
  });

  const carregar = useCallback(async () => {
    if (!osId) {
      setEntregas([]);
      setResumo(null);
      setEnvios([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [entregasRes, resumoRes, enviosRes] = await Promise.all([
        buscarEntregasDaOS(osId),
        buscarComprovanteOS(osId, numeroOs),
        listarEnviosProtocoloOS(osId),
      ]);
      setEntregas(entregasRes);
      setResumo(resumoRes);
      setEnvios(enviosRes);
    } finally {
      setLoading(false);
    }
  }, [osId, numeroOs]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  // Libera o Blob URL da pré-visualização do protocolo.
  useEffect(() => {
    const atual = previewPdf;
    return () => {
      if (atual?.url) URL.revokeObjectURL(atual.url);
    };
  }, [previewPdf]);

  // Tempo real: mantém a OS aberta sincronizada com App/TMS enquanto o usuário visualiza.
  useEffect(() => {
    if (!osId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const agendar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void carregar(), 400);
    };
    const channel = supabase
      .channel(`entregas-comprovantes-os-${osId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "ordens_servico", filter: `id=eq.${osId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "alocacoes_escala", filter: `ordem_servico_id=eq.${osId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "rota_paradas", filter: `os_id=eq.${osId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "os_paradas", filter: `os_id=eq.${osId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "entregas_protocolo", filter: `ordem_servico_id=eq.${osId}` }, agendar)
      .on("postgres_changes", { event: "*", schema: "public", table: "delivery_proofs", filter: `os_id=eq.${osId}` }, agendar)
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      supabase.removeChannel(channel);
    };
  }, [osId, carregar]);

  // Galeria (lightbox) com todas as evidências dos pontos da rota.
  const galeriaMedia: LightboxMedia[] = useMemo(() => {
    const lista: LightboxMedia[] = [];
    for (const ponto of resumo?.pontos || []) {
      for (const ev of ponto.evidencia) {
        if (!lista.some((m) => m.url === ev.url)) {
          lista.push({ url: ev.url, label: `${ponto.rotulo} • ${ev.label}` });
        }
      }
    }
    // Inclui eventuais evidências por alocação que não tenham sido associadas a
    // um ponto (pool unificado), sem duplicar URLs já listadas.
    for (const entrega of entregas) {
      for (const ev of evidenciasDaEntrega(entrega)) {
        if (ev.url && !lista.some((m) => m.url === ev.url)) {
          lista.push({ url: ev.url, label: ev.label });
        }
      }
    }
    return lista;
  }, [resumo, entregas]);

  // PADRÃO [DESPACHO] (Torre de Controle) — texto base gerado a partir da OS/paradas.
  const mensagemDespachoPadrao = useMemo(() => {
    if (!resumo) return "";
    return gerarOrientacaoDespacho({
      numero: resumo.numero,
      veiculoTipo: resumo.veiculoTipo,
      carga: resumo.carga,
      distanciaKm: resumo.distanciaKm,
      tempoEstimado: resumo.tempoEstimado,
      custoPrestador: resumo.valorPrestador,
      pagamento: resumo.pagamento,
      status: resumo.status,
      volumes: resumo.volumes,
      observacoesGerais: resumo.observacoesGerais,
      enderecos: resumo.pontos.map((p) => ({
        sequencia: p.sequencia,
        tipo: p.tipo,
        rotulo: p.rotulo,
        nomeLocal: p.nomeLocal,
        logradouro: p.logradouro,
        numero: p.numero,
        complemento: p.complemento,
        endereco: p.enderecoCompleto,
        bairro: p.bairro,
        cidade: p.cidade,
        uf: p.uf,
        estado: p.uf,
        cep: p.cep,
        contato: p.contato,
        responsavel: p.responsavel,
        remetente: p.remetente,
        destinatario: p.destinatario,
        setor: p.setor,
        portaria: p.portaria,
        telefone: p.telefone,
        material: p.material,
        volumes: p.volumes,
        janelaInicio: p.janelaInicio,
        janelaFim: p.janelaFim,
        referencia: p.referencia,
        instrucoes: p.instrucoes,
        observacaoPonto: p.observacaoPonto,
        observacao: p.observacao,
        recebedorPrevisto: p.recebedorPrevisto,
      })),
    });
  }, [resumo]);

  useEffect(() => {
    if (!despachoEditado) setTextoDespacho(mensagemDespachoPadrao);
  }, [mensagemDespachoPadrao, despachoEditado]);

  useEffect(() => {
    if (!resumo) {
      setDespachoEditado(false);
      setTextoDespacho("");
    }
  }, [resumo]);

  const copiarDespacho = useCallback(async () => {
    const textoAtual = textoDespacho || mensagemDespachoPadrao;
    if (!textoAtual) return;
    try {
      await navigator.clipboard.writeText(textoAtual);
      setCopiadoDespacho(true);
      toast.success("Despacho copiado!");
      setTimeout(() => setCopiadoDespacho(false), 2000);
    } catch {
      toast.error("Não foi possível copiar a mensagem.");
    }
  }, [textoDespacho, mensagemDespachoPadrao]);

  const regerarDespacho = useCallback(() => {
    setDespachoEditado(false);
    setTextoDespacho(mensagemDespachoPadrao);
  }, [mensagemDespachoPadrao]);

  const abrirWhatsAppDespacho = useCallback(() => {
    const textoAtual = textoDespacho || mensagemDespachoPadrao;
    if (!textoAtual) return;
    const telefone = String(resumo?.prestadorTelefone || "").replace(/\D/g, "");
    const url = telefone
      ? `https://wa.me/${telefone}?text=${encodeURIComponent(textoAtual)}`
      : `https://wa.me/?text=${encodeURIComponent(textoAtual)}`;
    if (typeof window !== "undefined") {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }, [textoDespacho, mensagemDespachoPadrao, resumo]);

  // Dados críticos pendentes no despacho (endereço/contato/CEP em falta).
  const despachoPendente = useMemo(() => {
    const atual = textoDespacho || mensagemDespachoPadrao;
    if (!atual) return false;
    if (atual.includes("A confirmar") || atual.includes("Aguardando endereço")) return true;
    return (resumo?.pontos || []).some(
      (p) => !p.cep || !String(p.cep).replace(/\D/g, ""),
    );
  }, [textoDespacho, mensagemDespachoPadrao, resumo]);

  const handleBaixarPDF = useCallback(async () => {
    if (!resumo || !osId) return;
    setGerandoPdf(true);
    try {
      // Tela e PDF usam EXATAMENTE o mesmo objeto `ComprovanteOSResumo.pontos`
      // (mesmos pontos, horários, recebedores e ordem das fotos).
      await gerarFichaComprovanteOS({
        numero: resumo.numero || numeroOs || "OS",
        cliente: resumo.cliente || "—",
        prestador: resumo.prestadorNome,
        placa: resumo.placa,
        veiculoTipo: resumo.veiculoTipo,
        status: resumo.status,
        pontos: resumo.pontos,
      });
      toast.success(`PDF gerado: Comprovante_${resumo.numero || numeroOs || "OS"}.pdf`);
    } catch (err) {
      console.error("Erro ao gerar PDF do comprovante:", err);
      toast.error("Não foi possível gerar o PDF do comprovante.");
    } finally {
      setGerandoPdf(false);
    }
  }, [resumo, osId, numeroOs]);

  const handleBaixarProtocoloCliente = useCallback(async () => {
    if (!resumo) return;
    setGerandoProtocolo(true);
    try {
      await gerarProtocoloEntregaCliente(montarInputProtocolo(resumo));
      toast.success(`PDF gerado: Protocolo de Entrega da ${rotuloNumeroOS(resumo.numero || numeroOs)}.`);
    } catch (err) {
      console.error("Erro ao gerar Protocolo de Entrega:", err);
      toast.error("Não foi possível gerar o Protocolo de Entrega.");
    } finally {
      setGerandoProtocolo(false);
    }
  }, [resumo, numeroOs]);

  const handlePrevisualizarProtocolo = useCallback(async () => {
    if (!resumo) return;
    setGerandoProtocolo(true);
    try {
      const { blob, filename } = await gerarProtocoloEntregaPdfBlob(montarInputProtocolo(resumo));
      const url = URL.createObjectURL(blob);
      setPreviewPdf((anterior) => {
        if (anterior?.url) URL.revokeObjectURL(anterior.url);
        return { url, filename };
      });
    } catch (err) {
      console.error("Erro ao pré-visualizar Protocolo de Entrega:", err);
      toast.error("Não foi possível pré-visualizar o Protocolo de Entrega.");
    } finally {
      setGerandoProtocolo(false);
    }
  }, [resumo]);

  const exportarFotos = useCallback(async (pontos: PontoComprovanteOS[], rotuloArquivo?: string) => {
    const fotos: Array<{ url: string; filename: string }> = [];
    for (const ponto of pontos) {
      (ponto.evidencia || []).forEach((ev, idx) => {
        if (!ev.url) return;
        const ext = ev.url.split("?")[0].split(".").pop()?.toLowerCase() || "jpg";
        const rotuloFoto = String(ev.tipo_foto || ev.label || "foto")
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-zA-Z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")
          .slice(0, 30);
        fotos.push({
          url: ev.url,
          filename: `${numeroOSLimpo(rotuloArquivo || "OS") || "OS"}-ponto-${String(ponto.sequencia).padStart(2, "0")}-foto-${idx + 1}${rotuloFoto ? `-${rotuloFoto}` : ""}.${ext}`,
        });
      });
    }
    if (fotos.length === 0) {
      toast.info("Não há fotos para exportar.");
      return;
    }
    setExportandoFotos(true);
    try {
      let ok = 0;
      for (const foto of fotos) {
        const baixou = await baixarArquivoDeUrl(foto.url, foto.filename);
        if (baixou) ok += 1;
      }
      toast.success(
        ok > 0
          ? `${ok} foto(s) exportada(s).`
          : "Não foi possível baixar automaticamente; as fotos foram abertas em nova aba.",
      );
    } finally {
      setExportandoFotos(false);
    }
  }, [resumo]);

  const handleExcluirFotoManual = useCallback(async (ponto: PontoComprovanteOS, ev: EvidenciaPontoComprovante) => {
    if (ev.origem !== "manual") return;
    const confirmado = typeof window === "undefined" ? true : window.confirm("Excluir esta foto anexada manualmente?");
    if (!confirmado) return;
    try {
      const manuais = await listarEvidenciasManuaisOS(osId);
      const atual = manuais.find((m) => m.sequencia === ponto.sequencia);
      if (!atual) {
        toast.error("Registro manual não encontrado para este ponto.");
        return;
      }
      const removidas = atual.fotos.filter((f) => f.url === ev.url || (ev.id && f.id === ev.id));
      const restantes = atual.fotos.filter((f) => !(f.url === ev.url || (ev.id && f.id === ev.id)));
      await Promise.all(removidas.map((f) => removerArquivoFotoManual(f.path)));
      const { error } = await salvarEvidenciaManualPonto({
        osId,
        sequencia: atual.sequencia,
        tipo: atual.tipo,
        rotulo: atual.rotulo,
        endereco: atual.endereco,
        destinatario: atual.destinatario,
        recebedor: atual.recebedor,
        documento: atual.documento,
        parentesco: atual.parentesco,
        dataHoraBaixa: atual.data_hora_baixa,
        concluido: atual.concluido,
        fotos: restantes,
        criadoPor: atual.criado_por,
        criadoPorId: atual.criado_por_id,
      });
      if (error) {
        toast.error(`Falha ao excluir foto: ${error}`);
        return;
      }
      toast.success("Foto manual excluída.");
      await carregar();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao excluir foto manual.");
    }
  }, [osId, carregar]);

  // PROMPT 3 — "Copiar Pontos": exporta a rota em texto limpo (ordem real).
  const copiarPontos = useCallback(async () => {
    if (!resumo || resumo.pontos.length === 0) return;
    const linhas: string[] = [];
    for (const ponto of resumo.pontos) {
      const numero = String(ponto.sequencia).padStart(2, "0");
      const baixa = ponto.dataHora
        ? [formatarDataBR(ponto.dataHora), formatarHoraBR(ponto.dataHora)]
            .filter((v) => v && v !== "—")
            .join(" ") || "—"
        : "—";
      linhas.push(`Ponto ${numero} • ${ponto.rotulo} (${ponto.statusLabel})`);
      linhas.push(`Endereço: ${ponto.enderecoCompleto || "—"}`);
      linhas.push(`Baixa: ${baixa} | Recebedor: ${ponto.recebedor || "—"}`);
      linhas.push("");
    }
    try {
      await navigator.clipboard.writeText(linhas.join("\n").trim());
      setCopiadoPontos(true);
      toast.success("Pontos da rota copiados!");
      setTimeout(() => setCopiadoPontos(false), 2000);
    } catch {
      toast.error("Não foi possível copiar os pontos.");
    }
  }, [resumo]);

  if (loading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-24 w-full rounded-2xl" />
        <Skeleton className="h-24 w-full rounded-2xl" />
      </div>
    );
  }

  const semNada = entregas.length === 0 && (!resumo || resumo.pontos.length === 0);
  if (semNada) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-8 text-center">
        <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" />
        <p className="text-sm font-bold text-slate-500">Nenhuma entrega vinculada a esta OS</p>
        <p className="text-[10px] text-slate-400 mt-0.5">
          As entregas aparecerão aqui quando houver alocações/programação vinculadas a este romaneio.
        </p>
      </div>
    );
  }

  const numero = resumo?.numero || numeroOs || "—";
  const ultimoEnvio = envios[0] || null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      {/* CABEÇALHO RESUMIDO — visão única (fixo no topo) */}
      <Card className="shrink-0 border shadow-sm overflow-hidden">
        <div className="bg-gradient-to-r from-[#F97316] to-[#EA580C] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center">
                <FileCheck className="w-5 h-5 text-white" />
              </div>
              <div>
                <p className="text-white font-extrabold text-sm leading-tight">{rotuloNumeroOS(numero)}</p>
                <p className="text-white/80 text-[11px]">
                  {resumo?.cliente || "—"}
                  {resumo?.prestadorNome ? ` • ${resumo.prestadorNome}` : ""}
                  {resumo?.placa ? ` • ${resumo.placa}` : ""}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={handleBaixarPDF}
                disabled={gerandoPdf || !resumo}
                className="h-8 gap-1.5 bg-white text-[#EA580C] hover:bg-white/90 text-xs font-bold"
              >
                {gerandoPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
                {gerandoPdf ? "Gerando PDF..." : "Baixar PDF Oficial"}
              </Button>
              <Button
                size="sm"
                onClick={() => void handlePrevisualizarProtocolo()}
                disabled={gerandoProtocolo || !resumo}
                className="h-8 gap-1.5 bg-white/95 text-[#EA580C] hover:bg-white text-xs font-bold"
              >
                {gerandoProtocolo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Eye className="w-3.5 h-3.5" />}
                Pré-visualizar
              </Button>
              <Button
                size="sm"
                onClick={() => void handleBaixarProtocoloCliente()}
                disabled={gerandoProtocolo || !resumo}
                className="h-8 gap-1.5 bg-[#2E1065] text-white hover:bg-[#24104f] text-xs font-bold"
              >
                {gerandoProtocolo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                Baixar Protocolo Cliente
              </Button>
              <Button
                size="sm"
                onClick={() => setDialogEnvioOpen(true)}
                disabled={!resumo}
                className="h-8 gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700 text-xs font-bold"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                Enviar Protocolo WhatsApp
              </Button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-slate-50/60">
          {resumo?.status && (
            <Badge
              variant="outline"
              className={`text-[10px] ${obterClasseBadgeGlobal(resumo.status, "suave")}`}
            >
              {obterInfoGlobal(resumo.status).label}
            </Badge>
          )}
          <Badge variant="outline" className="bg-slate-50 text-slate-600 border-slate-200 text-[10px]">
            <Package className="w-3 h-3 mr-1" /> {resumo?.pontos.length ?? entregas.length} ponto(s)
          </Badge>
          {resumo && (
            <>
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                <CheckCircle2 className="w-3 h-3 mr-1" /> {resumo.totalConcluidas} concluída(s)
              </Badge>
              <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200 text-[10px]">
                <AlertTriangle className="w-3 h-3 mr-1" /> {resumo.totalPendentes} pendente(s)
              </Badge>
            </>
          )}
          {ultimoEnvio && (
            ultimoEnvio.status === "enviado" ? (
              <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]">
                <CheckCircle2 className="w-3 h-3 mr-1" />
                Protocolo enviado em {formatarDataBR(ultimoEnvio.enviado_em)} às {formatarHoraBR(ultimoEnvio.enviado_em)}
              </Badge>
            ) : (
              <button type="button" onClick={() => setDialogEnvioOpen(true)} title={ultimoEnvio.motivo || "Falha no envio"}>
                <Badge variant="outline" className="bg-red-50 text-red-700 border-red-200 text-[10px] cursor-pointer hover:bg-red-100">
                  <AlertTriangle className="w-3 h-3 mr-1" /> Falha no envio — Reenviar
                </Badge>
              </button>
            )
          )}
        </div>
      </Card>

      <Tabs defaultValue="comprovantes" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="grid w-full shrink-0 grid-cols-3">
          <TabsTrigger value="comprovantes" className="gap-1.5 text-xs">
            <Camera className="w-3.5 h-3.5" /> Comprovantes & Entrega
          </TabsTrigger>
          <TabsTrigger value="despacho" className="gap-1.5 text-xs">
            <MessageCircle className="w-3.5 h-3.5" /> Despacho (WhatsApp)
          </TabsTrigger>
          <TabsTrigger value="timeline" className="gap-1.5 text-xs">
            <Clock className="w-3.5 h-3.5" /> Linha do Tempo
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comprovantes" className="mt-3 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {/* PONTOS DA ROTA — Coleta + Entrega 1..N (grid 2 colunas no desktop) */}
          {resumo && resumo.pontos.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[#F97316]" />
                  <h3 className="text-xs font-black text-slate-600 uppercase tracking-widest">
                    Pontos da Rota ({resumo.pontos.length})
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-[11px] font-semibold border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10"
                    onClick={() => void exportarFotos(resumo.pontos)}
                    disabled={exportandoFotos}
                    title="Exportar todas as fotos da OS"
                  >
                    {exportandoFotos ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                    Exportar fotos da OS
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-[11px] font-semibold border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10"
                    onClick={() => void copiarPontos()}
                    title="Copiar todos os pontos da rota em texto"
                  >
                    {copiadoPontos ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiadoPontos ? "Copiado!" : "Copiar Pontos"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1.5 text-[11px] font-semibold border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10"
                    onClick={() => void copiarDespacho()}
                    title="Copiar o despacho [DESPACHO] para o WhatsApp"
                  >
                    {copiadoDespacho ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiadoDespacho ? "Copiado!" : "Copiar Despacho"}
                  </Button>
                </div>
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {resumo.pontos.map((ponto) => renderPonto(ponto, {
                  onAbrirGaleria: setGaleriaUrl,
                  onAbrirDossie: setDossiePodId,
                  onAnexarManual: setPontoManual,
                  onExcluirFotoManual: (p, ev) => void handleExcluirFotoManual(p, ev),
                  onExportarFotosPonto: (p) => void exportarFotos([p], rotuloNumeroOS(resumo.numero)),
                }))}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="despacho" className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          {resumo ? (
            <Card className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <CardHeader className="border-b border-slate-100 bg-white px-4 py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-slate-500" />
                    <div>
                      <CardTitle className="text-xs font-black uppercase tracking-widest text-slate-700">
                        [DESPACHO] — WhatsApp
                      </CardTitle>
                      <CardDescription className="text-[11px] text-slate-500">
                        Ajuste o texto se necessário e envie ao motorista.
                      </CardDescription>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      className="h-7 gap-1 bg-[#2E1065] text-[11px] font-semibold text-white hover:bg-[#24104f]"
                      onClick={() => void copiarDespacho()}
                    >
                      {copiadoDespacho ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiadoDespacho ? "Copiado!" : "Copiar Despacho"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 text-[11px] font-semibold border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                      onClick={abrirWhatsAppDespacho}
                      title="Abrir o WhatsApp com o despacho (motorista alocado quando houver)"
                    >
                      <MessageCircle className="w-3.5 h-3.5" /> Abrir WhatsApp
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px] font-semibold"
                      onClick={regerarDespacho}
                      title="Regerar o texto a partir dos dados atuais da OS"
                    >
                      Regerar
                    </Button>
                    <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => setModoDespacho("previa")}
                        className={`h-6 rounded px-2 text-[11px] font-semibold transition ${
                          modoDespacho === "previa"
                            ? "bg-white text-slate-800 shadow-sm"
                            : "text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        Prévia
                      </button>
                      <button
                        type="button"
                        onClick={() => setModoDespacho("editar")}
                        className={`h-6 rounded px-2 text-[11px] font-semibold transition ${
                          modoDespacho === "editar"
                            ? "bg-white text-slate-800 shadow-sm"
                            : "text-slate-500 hover:text-slate-700"
                        }`}
                      >
                        Editar texto
                      </button>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3 p-3">
                {despachoPendente && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    Complete endereço/contato antes de enviar ao motorista.
                  </div>
                )}
                {modoDespacho === "previa" ? (
                  <div className="min-h-[300px] whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50/60 p-4 font-mono text-xs leading-relaxed text-slate-800">
                    {textoDespacho || mensagemDespachoPadrao || "Sem dados para gerar o despacho."}
                  </div>
                ) : (
                  <Textarea
                    value={textoDespacho}
                    onChange={(e) => {
                      setTextoDespacho(e.target.value);
                      setDespachoEditado(true);
                    }}
                    aria-label="Mensagem de despacho da OS"
                    className="min-h-[300px] bg-white font-mono text-xs leading-relaxed"
                  />
                )}
                <p className="text-[10px] text-slate-400">
                  Exibe apenas o repasse do prestador (sem receita ou margem).
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-8 text-center">
              <p className="text-sm font-bold text-slate-500">Sem dados para o despacho</p>
            </div>
          )}
        </TabsContent>

        <TabsContent value="timeline" className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
          {/* Diário da OS — notas internas da equipe (mesmo serviço/feed do Drawer) */}
          {(() => {
            const fixadas = obterNotasFixadasDiario(diarioEventos);
            const manuais = filtrarEventosDiario(diarioEventos, "equipe");
            return (
              <div className="mb-4 rounded-2xl border border-orange-100 bg-orange-50/40 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-orange-800">
                    <MessageCircle className="w-3.5 h-3.5" /> Diário da Equipe
                    {manuais.length > 0 && (
                      <Badge variant="outline" className="text-[9px] border-orange-200 text-orange-700">
                        {manuais.length} nota{manuais.length > 1 ? "s" : ""}
                      </Badge>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 gap-1 border-orange-300 bg-white text-[10px] font-bold text-orange-800 hover:bg-orange-100"
                    onClick={() => setDiarioOpen(true)}
                  >
                    <MessageCircle className="h-3 w-3" /> Abrir registro rápido / notas fixadas
                  </Button>
                </div>
                {fixadas.length > 0 && (
                  <div className="space-y-1.5">
                    {fixadas.map((n) => (
                      <div key={`tl-fix-${n.id}`} className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5">
                        <p className="text-[10px] font-bold text-amber-900">
                          📌 {n.categoria || "Atualização"} · {n.autor || "Equipe"} · {formatarDataHoraDiarioBR(n.createdAt)}
                        </p>
                        <p className="text-[11px] text-slate-700 whitespace-pre-wrap">{n.texto}</p>
                      </div>
                    ))}
                  </div>
                )}
                {manuais.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">
                    Nenhuma nota manual da equipe registrada. Use o Diário para passar informações do turno.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {manuais.slice(0, 5).map((n) => (
                      <div key={`tl-nota-${n.id}`} className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                        <p className="text-[10px] font-bold text-slate-600">
                          {n.categoria || "Atualização"} · {n.autor || "Equipe"} · {formatarDataHoraDiarioBR(n.createdAt)}
                        </p>
                        <p className="text-[11px] text-slate-700 whitespace-pre-wrap">{n.texto}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {!resumo || resumo.timeline.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/50 p-8 text-center">
              <Clock className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-bold text-slate-500">Nenhum evento oficial registrado</p>
            </div>
          ) : (
            <div className="relative pl-8 space-y-0 py-2">
              {resumo.timeline.map((event, i) => (
                <div key={event.id || i} className="relative pb-5 last:pb-0">
                  <div className="absolute left-[-24px] top-0 w-5 h-5 rounded-full flex items-center justify-center border-2 bg-emerald-50 border-emerald-400 text-emerald-600">
                    <CheckCircle2 className="w-2.5 h-2.5" />
                  </div>
                  {i < resumo.timeline.length - 1 && <div className="absolute left-[-16px] top-5 w-0.5 h-full bg-slate-200" />}
                  <p className="text-sm font-bold text-[#111827]">
                    {event.title || eventTypeToLabel(event.eventType)}
                  </p>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="text-[10px] text-[#64748B] font-medium">
                      {formatarDataBR(event.occurredAt)} {formatarHoraBR(event.occurredAt)}
                    </span>
                    <span className="text-[8px] font-bold px-1.5 py-0 rounded-full uppercase tracking-wider bg-slate-100 text-slate-400">
                      {event.source}
                    </span>
                  </div>
                  {event.description && event.description !== event.title && (
                    <p className="text-[11px] text-[#94A3B8] mt-0.5">{event.description}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      <DossieEntregaSheet
        open={!!dossiePodId}
        onOpenChange={(o) => { if (!o) setDossiePodId(null); }}
        podId={dossiePodId || ""}
        numeroOs={numeroOs}
      />

      <AnexarEvidenciaManualDialog
        open={!!pontoManual}
        onOpenChange={(o) => { if (!o) setPontoManual(null); }}
        osId={osId}
        ponto={pontoManual}
        onSaved={() => void carregar()}
      />

      <EnvioProtocoloWhatsAppDialog
        open={dialogEnvioOpen}
        onOpenChange={setDialogEnvioOpen}
        osId={osId}
        numeroOs={resumo?.numero || numeroOs}
        clienteId={resumo?.clienteId || null}
        onEnviado={() => void carregar()}
      />

      <DiarioOsDrawer
        open={diarioOpen}
        onOpenChange={setDiarioOpen}
        os={{
          id: osId,
          numero: resumo?.numero || numeroOs || null,
          cliente: resumo?.cliente || null,
          status: resumo?.status || null,
          prestador: resumo?.prestadorNome || null,
          placa: resumo?.placa || null,
        }}
        onAlterou={() => void carregarDiario()}
      />

      <Dialog
        open={!!previewPdf}
        onOpenChange={(o) => {
          if (!o) {
            setPreviewPdf((atual) => {
              if (atual?.url) URL.revokeObjectURL(atual.url);
              return null;
            });
          }
        }}
      >
        <DialogContent className="w-[96vw] max-w-[1100px] h-[92vh] flex flex-col overflow-hidden p-0 gap-0">
          <DialogHeader className="shrink-0 border-b px-6 py-3">
            <DialogTitle className="flex items-center gap-2 text-sm">
              <FileText className="w-4 h-4 text-[#2E1065]" />
              Pré-visualização — Protocolo de Entrega de Mercadorias
            </DialogTitle>
          </DialogHeader>
          <div className="flex-1 min-h-0 bg-slate-100 p-3">
            {previewPdf && (
              <iframe
                title="Pré-visualização do Protocolo de Entrega"
                src={previewPdf.url}
                className="w-full h-full rounded border bg-white"
              />
            )}
          </div>
          <div className="shrink-0 flex items-center justify-end gap-2 border-t bg-white px-6 py-3">
            <Button variant="outline" onClick={() => {
              setPreviewPdf((atual) => {
                if (atual?.url) URL.revokeObjectURL(atual.url);
                return null;
              });
            }}>
              Fechar
            </Button>
            {previewPdf && (
              <Button asChild className="gap-1.5 bg-[#2E1065] text-white hover:bg-[#24104f]">
                <a href={previewPdf.url} download={previewPdf.filename}>
                  <FileDown className="w-4 h-4" /> Baixar PDF
                </a>
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Lightbox
        open={!!galeriaUrl}
        media={galeriaMedia}
        currentUrl={galeriaUrl}
        onUrlChange={setGaleriaUrl}
        onDownload={(url, filename) => {
          const a = document.createElement("a");
          a.href = url;
          a.download = filename;
          a.target = "_blank";
          a.click();
        }}
        getFilename={(url) => (url.split("?")[0].split("/").pop() || "comprovante.jpg")}
      />
    </div>
  );
}

interface HandlersPonto {
  onAbrirGaleria: (url: string) => void;
  onAbrirDossie: (podId: string) => void;
  onAnexarManual: (ponto: PontoComprovanteOS) => void;
  onExcluirFotoManual: (ponto: PontoComprovanteOS, ev: EvidenciaPontoComprovante) => void;
  onExportarFotosPonto: (ponto: PontoComprovanteOS) => void;
}

/** Card de um ponto da rota (Coleta + Entrega 1..N), com evidências próprias. */
function renderPonto(ponto: PontoComprovanteOS, handlers: HandlersPonto) {
  return (
    <Card key={`ponto-${ponto.sequencia}`} className="border shadow-sm overflow-hidden">
      <CardContent className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-slate-50/60 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-[#F97316]/10 text-[#F97316] flex items-center justify-center text-[11px] font-black">
              {String(ponto.sequencia).padStart(2, "0")}
            </span>
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">{ponto.rotulo}</span>
            <Badge variant="outline" className="text-[9px] text-slate-500 bg-white uppercase">{ponto.tipo}</Badge>
            {ponto.origemManual && (
              <Badge variant="outline" className="text-[9px] text-orange-700 bg-orange-50 border-orange-200 uppercase">
                Manual TMS
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 gap-1 border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10 text-[10px] font-bold"
              onClick={() => handlers.onAnexarManual(ponto)}
            >
              <ImagePlus className="w-3 h-3" /> Anexar fotos / baixa manual
            </Button>
            {ponto.evidencia.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 border-slate-300 text-slate-600 hover:bg-slate-50 text-[10px] font-bold"
                onClick={() => handlers.onExportarFotosPonto(ponto)}
                title="Exportar fotos do ponto"
              >
                <Download className="w-3 h-3" /> Exportar fotos
              </Button>
            )}
            <Badge
              variant="outline"
              className={ponto.statusConcluido
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : "bg-amber-50 text-amber-700 border-amber-200"}
            >
              {ponto.statusConcluido
                ? <CheckCircle2 className="w-3 h-3 mr-1" />
                : <Clock className="w-3 h-3 mr-1" />}
              {ponto.statusLabel}
            </Badge>
            {ponto.podId && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10 text-[10px] font-bold"
                onClick={() => handlers.onAbrirDossie(ponto.podId!)}
              >
                <Eye className="w-3 h-3" /> Ver comprovante (POD)
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2.5 p-4">
          <div className="col-span-2 flex items-start gap-2">
            <MapPin className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Endereço</p>
              <p className="text-xs font-bold text-slate-800">{ponto.enderecoCompleto}</p>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Calendar className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Chegada / Entrega</p>
              <p className="text-xs font-bold text-slate-800">
                {ponto.dataHoraChegada ? `${formatarDataBR(ponto.dataHoraChegada)} ${formatarHoraBR(ponto.dataHoraChegada)}` : "—"}
              </p>
              <p className="text-[11px] font-semibold text-slate-600">
                Entrega: {ponto.dataHoraEntrega || ponto.dataHora ? `${formatarDataBR(ponto.dataHoraEntrega || ponto.dataHora)} ${formatarHoraBR(ponto.dataHoraEntrega || ponto.dataHora)}` : "—"}
              </p>
              {ponto.permanenciaMin != null && (
                <p className="text-[10px] text-slate-500">Permanência: {formatarDuracaoMin(ponto.permanenciaMin)}</p>
              )}
            </div>
          </div>
          <div className="flex items-start gap-2">
            <User className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Recebedor</p>
              <p className="text-xs font-bold text-slate-800 truncate">{ponto.recebedor || "—"}</p>
              {ponto.documentoRecebedor && (
                <p className="text-[10px] text-slate-500 truncate">{ponto.documentoRecebedor}</p>
              )}
              {ponto.parentesco && (
                <p className="text-[10px] text-slate-500 truncate">{ponto.parentesco}</p>
              )}
            </div>
          </div>
          {ponto.destinatario && (
            <div className="col-span-2 md:col-span-4 flex items-start gap-2">
              <Truck className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Destinatário</p>
                <p className="text-xs font-bold text-slate-800">{ponto.destinatario}</p>
              </div>
            </div>
          )}
        </div>

        {ponto.observacao && (
          <div className="mx-4 mb-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
            <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider mb-0.5 flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Observação
            </p>
            <p className="text-xs text-amber-900">{ponto.observacao}</p>
          </div>
        )}

        {ponto.evidencia.length > 0 ? (
          <div className="flex flex-wrap gap-2 px-4 pb-4">
            {ponto.evidencia.map((ev) => (
              <div
                key={`${ponto.sequencia}-${ev.url}`}
                className="group relative block overflow-hidden rounded-lg border border-slate-200 bg-white"
              >
                <button
                  type="button"
                  onClick={() => handlers.onAbrirGaleria(ev.url)}
                  className="block"
                  title={`Ampliar ${ev.label}`}
                >
                  <img
                    src={ev.url}
                    alt={ev.label}
                    loading="lazy"
                    className="h-24 w-32 object-cover transition group-hover:opacity-90"
                  />
                  <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                    {ev.label}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void baixarArquivoDeUrl(ev.url, ev.label || "foto.jpg");
                  }}
                  className="absolute top-1 left-1 rounded bg-black/55 p-1 text-white hover:bg-black/75"
                  title="Baixar foto"
                >
                  <Download className="w-3 h-3" />
                </button>
                {ev.origem === "manual" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlers.onExcluirFotoManual(ponto, ev);
                    }}
                    className="absolute top-1 right-1 rounded bg-red-600/85 p-1 text-white hover:bg-red-700"
                    title="Excluir foto manual"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="px-4 pb-3 flex items-center justify-between gap-2">
            <span className="text-[10px] text-slate-400 italic flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Sem evidências registradas para este ponto
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-[10px] font-bold border-[#F97316]/40 text-[#EA580C] hover:bg-[#F97316]/10"
              onClick={() => handlers.onAnexarManual(ponto)}
            >
              <Pencil className="w-3 h-3" /> Anexar fotos / baixa manual
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
