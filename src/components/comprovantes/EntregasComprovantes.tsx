import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Package, MapPin, Truck, User, Calendar, Camera, CheckCircle2,
  AlertTriangle, Eye, Loader2, FileCheck, Clock, FileDown, Copy, Check,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import { formatarDuracaoMin } from "@/services/escala/escalaTemposService";
import DossieEntregaSheet from "@/components/comprovantes/DossieEntregaSheet";
import {
  buscarEntregasDaOS,
  buscarComprovanteOS,
  type EntregaOS,
  type ComprovanteOSResumo,
  type PontoComprovanteOS,
} from "@/services/comprovantes/comprovantesService";
import { gerarFichaComprovanteOS } from "@/lib/pdf/comprovanteOSFicha";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import { eventTypeToLabel } from "@/components/torre-controle/eventAdapter";
import { formatarDataBR, formatarHoraBR } from "@/lib/formatDates";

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
 *  - Cabeçalho resumido (OS, cliente, prestador/placa, status) + Baixar PDF;
 *  - Resumo por parada (Coleta + Entrega 1..N) com recebedor, horário,
 *    observação e grade de fotos/assinatura (ampliáveis) — cada parada exibe
 *    SOMENTE as suas próprias evidências;
 *  - "Ver comprovante (POD)" por parada e Linha do Tempo em aba secundária.
 */
export default function EntregasComprovantes({ osId, numeroOs }: EntregasComprovantesProps) {
  const [entregas, setEntregas] = useState<EntregaOS[]>([]);
  const [resumo, setResumo] = useState<ComprovanteOSResumo | null>(null);
  const [loading, setLoading] = useState(true);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [galeriaUrl, setGaleriaUrl] = useState<string | null>(null);
  const [dossiePodId, setDossiePodId] = useState<string | null>(null);
  const [copiadoPontos, setCopiadoPontos] = useState(false);

  const carregar = useCallback(async () => {
    if (!osId) {
      setEntregas([]);
      setResumo(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [entregasRes, resumoRes] = await Promise.all([
        buscarEntregasDaOS(osId),
        buscarComprovanteOS(osId, numeroOs),
      ]);
      setEntregas(entregasRes);
      setResumo(resumoRes);
    } finally {
      setLoading(false);
    }
  }, [osId, numeroOs]);

  useEffect(() => {
    carregar();
  }, [carregar]);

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
                <p className="text-white font-extrabold text-sm leading-tight">OS {numero}</p>
                <p className="text-white/80 text-[11px]">
                  {resumo?.cliente || "—"}
                  {resumo?.prestadorNome ? ` • ${resumo.prestadorNome}` : ""}
                  {resumo?.placa ? ` • ${resumo.placa}` : ""}
                </p>
              </div>
            </div>
            <Button
              size="sm"
              onClick={handleBaixarPDF}
              disabled={gerandoPdf || !resumo}
              className="h-8 gap-1.5 bg-white text-[#EA580C] hover:bg-white/90 text-xs font-bold"
            >
              {gerandoPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileDown className="w-3.5 h-3.5" />}
              {gerandoPdf ? "Gerando PDF..." : "Baixar PDF Oficial"}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 bg-slate-50/60">
          {resumo?.status && (
            <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px]">
              {resumo.status}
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
        </div>
      </Card>

      <Tabs defaultValue="comprovantes" className="flex min-h-0 flex-1 flex-col">
        <TabsList className="grid w-full shrink-0 grid-cols-2">
          <TabsTrigger value="comprovantes" className="gap-1.5 text-xs">
            <Camera className="w-3.5 h-3.5" /> Comprovantes & Entrega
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
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {resumo.pontos.map((ponto) => renderPonto(ponto, setGaleriaUrl, setDossiePodId))}
              </div>
            </div>
          )}
        </TabsContent>

        <TabsContent value="timeline" className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1">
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

/** Card de um ponto da rota (Coleta + Entrega 1..N), com evidências próprias. */
function renderPonto(
  ponto: PontoComprovanteOS,
  onAbrirGaleria: (url: string) => void,
  onAbrirDossie: (podId: string) => void,
) {
  return (
    <Card key={`ponto-${ponto.sequencia}`} className="border shadow-sm overflow-hidden">
      <CardContent className="p-0">
        <div className="flex items-center justify-between gap-3 border-b bg-slate-50/60 px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="w-7 h-7 rounded-lg bg-[#F97316]/10 text-[#F97316] flex items-center justify-center text-[11px] font-black">
              {String(ponto.sequencia).padStart(2, "0")}
            </span>
            <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">{ponto.rotulo}</span>
            <Badge variant="outline" className="text-[9px] text-slate-500 bg-white uppercase">{ponto.tipo}</Badge>
          </div>
          <div className="flex items-center gap-2">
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
                onClick={() => onAbrirDossie(ponto.podId!)}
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
            </div>
          </div>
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
              <button
                key={`${ponto.sequencia}-${ev.url}`}
                type="button"
                onClick={() => onAbrirGaleria(ev.url)}
                className="group relative block overflow-hidden rounded-lg border border-slate-200 bg-white"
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
            ))}
          </div>
        ) : (
          <div className="px-4 pb-3">
            <span className="text-[10px] text-slate-400 italic flex items-center gap-1">
              <AlertTriangle className="w-3 h-3" /> Sem evidências registradas para este ponto
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
