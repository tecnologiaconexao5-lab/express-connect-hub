import { useState, useEffect, useCallback, useMemo } from "react";
import {
  Package, MapPin, Truck, User, Calendar, Camera, FileText,
  Signature, CheckCircle2, AlertTriangle, XCircle, Eye, Loader2,
  FileCheck, Clock, FileDown, type LucideIcon,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { toast } from "sonner";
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

const SITUACAO_BADGE: Record<string, string> = {
  entregue: "bg-emerald-50 text-emerald-700 border-emerald-200",
  entregue_ressalva: "bg-amber-50 text-amber-700 border-amber-200",
  nao_entregue: "bg-red-50 text-red-700 border-red-200",
  pendente: "bg-slate-100 text-slate-600 border-slate-200",
};

const STATUS_OPERACAO_LABEL: Record<string, string> = {
  planejada: "Planejada",
  aguardando_aceite: "Aguardando Aceite",
  aceita: "Aceita",
  recusada: "Recusada",
  em_rota: "Em Rota",
  concluida: "Concluída",
  cancelada: "Cancelada",
  ocorrencia: "Ocorrência",
};

/**
 * Visão ÚNICA e profissional de "Comprovantes e Dossiê da OS".
 *  - Cabeçalho resumido (OS, cliente, prestador/placa, status) + Baixar PDF;
 *  - Resumo por parada (Coleta + Entrega 1..N) com recebedor, horário,
 *    observação e grade de fotos/assinatura (ampliáveis);
 *  - Comprovantes por alocação (POD) e Linha do Tempo em aba secundária.
 */
export default function EntregasComprovantes({ osId, numeroOs }: EntregasComprovantesProps) {
  const [entregas, setEntregas] = useState<EntregaOS[]>([]);
  const [resumo, setResumo] = useState<ComprovanteOSResumo | null>(null);
  const [loading, setLoading] = useState(true);
  const [gerandoPdf, setGerandoPdf] = useState(false);
  const [galeriaUrl, setGaleriaUrl] = useState<string | null>(null);
  const [dossiePodId, setDossiePodId] = useState<string | null>(null);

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

  const temPod = entregas.some((e) => e.tem_pod);
  const totalCompleto = entregas.filter(
    (e) => e.tem_pod && e.tem_foto && e.tem_assinatura && e.recebedor
  ).length;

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
    return lista;
  }, [resumo]);

  const handleBaixarPDF = useCallback(async () => {
    if (!resumo || !osId) return;
    setGerandoPdf(true);
    try {
      await gerarFichaComprovanteOS({
        numero: resumo.numero || numeroOs || "OS",
        cliente: resumo.cliente || "—",
        prestador: resumo.prestadorNome,
        placa: resumo.placa,
        veiculoTipo: resumo.veiculoTipo,
        status: resumo.status,
        pontos: resumo.pontos.map((p) => ({
          rotulo: p.rotulo,
          enderecoCompleto: p.enderecoCompleto,
          statusLabel: p.statusLabel,
          statusConcluido: p.statusConcluido,
          recebedor: p.recebedor,
          documentoRecebedor: p.documentoRecebedor,
          parentesco: p.parentesco,
          dataHora: p.dataHora,
          observacao: p.observacao,
          evidencia: p.evidencia,
        })),
      });
      toast.success(`PDF gerado: Comprovante_${resumo.numero || numeroOs || "OS"}.pdf`);
    } catch (err) {
      console.error("Erro ao gerar PDF do comprovante:", err);
      toast.error("Não foi possível gerar o PDF do comprovante.");
    } finally {
      setGerandoPdf(false);
    }
  }, [resumo, osId, numeroOs]);

  const renderEvidencia = (ok: boolean, Icon: LucideIcon, label: string) => {
    if (!ok) return null;
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold" title={label}>
        <Icon className="w-3 h-3" /> {label}
      </span>
    );
  };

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
              {gerandoPdf ? "Gerando PDF..." : "Baixar PDF"}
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
            <Camera className="w-3.5 h-3.5" /> Comprovantes & Dossiê
          </TabsTrigger>
          <TabsTrigger value="timeline" className="gap-1.5 text-xs">
            <Clock className="w-3.5 h-3.5" /> Linha do Tempo
          </TabsTrigger>
        </TabsList>

        <TabsContent value="comprovantes" className="mt-3 min-h-0 flex-1 space-y-5 overflow-y-auto pr-1">
          {/* PONTOS DA ROTA — Coleta + Entrega 1..N (grid 2 colunas no desktop) */}
          {resumo && resumo.pontos.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#F97316]" />
                <h3 className="text-xs font-black text-slate-600 uppercase tracking-widest">
                  Pontos da Rota ({resumo.pontos.length})
                </h3>
              </div>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                {resumo.pontos.map((ponto) => renderPonto(ponto, setGaleriaUrl))}
              </div>
            </div>
          )}

          {/* COMPROVANTES POR ALOCAÇÃO (POD) — detalhe por entrega */}
          {entregas.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-black text-slate-600 uppercase tracking-widest">
                  Comprovantes por Alocação (POD)
                </h3>
                <Badge variant="outline" className="bg-slate-50 text-slate-600 border-slate-200 text-[10px]">
                  <Package className="w-3 h-3 mr-1" /> {entregas.length} alocação(ões) · {temPod ? "com POD" : "sem POD"} · {totalCompleto} completa(s)
                </Badge>
              </div>

              {entregas.map((entrega, idx) => {
                const badgeCls = entrega.situacao_pod
                  ? SITUACAO_BADGE[entrega.situacao_pod] || "bg-slate-100 text-slate-600 border-slate-200"
                  : "bg-slate-100 text-slate-600 border-slate-200";
                return (
                  <Card key={entrega.alocacao_id} className="border shadow-sm overflow-hidden">
                    <CardContent className="p-0">
                      <div className="flex items-center justify-between gap-3 border-b bg-slate-50/60 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-[#F97316]/10 text-[#F97316] flex items-center justify-center text-[11px] font-black">
                            {String(idx + 1).padStart(2, "0")}
                          </span>
                          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider">Entrega {idx + 1}</span>
                          {entrega.sequencia != null && (
                            <Badge variant="outline" className="text-[9px] text-slate-500 bg-white">Parada #{entrega.sequencia}</Badge>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {entrega.situacao_pod ? (
                            <Badge variant="outline" className={badgeCls}>
                              {entrega.situacao_pod === "entregue" ? <CheckCircle2 className="w-3 h-3 mr-1" />
                                : entrega.situacao_pod === "nao_entregue" ? <XCircle className="w-3 h-3 mr-1" />
                                : <AlertTriangle className="w-3 h-3 mr-1" />}
                              {entrega.situacao_label}
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                              <AlertTriangle className="w-3 h-3 mr-1" /> Comprovante pendente
                            </Badge>
                          )}
                          {entrega.status_operacao && (
                            <Badge variant="outline" className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px]">
                              {STATUS_OPERACAO_LABEL[entrega.status_operacao] || entrega.status_operacao}
                            </Badge>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2.5 p-4">
                        {entrega.destinatario && (
                          <div className="flex items-start gap-2">
                            <MapPin className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Destinatário</p>
                              <p className="text-xs font-bold text-slate-800 truncate">{entrega.destinatario}</p>
                              {entrega.endereco && <p className="text-[10px] text-slate-500 truncate">{entrega.endereco}</p>}
                            </div>
                          </div>
                        )}
                        {entrega.prestador_nome && (
                          <div className="flex items-start gap-2">
                            <Truck className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Prestador</p>
                              <p className="text-xs font-bold text-slate-800 truncate">{entrega.prestador_nome}</p>
                              <p className="text-[10px] text-slate-500 font-mono">{entrega.veiculo_placa || ""} {entrega.veiculo_tipo ? `· ${entrega.veiculo_tipo}` : ""}</p>
                            </div>
                          </div>
                        )}
                        {entrega.data_hora_entrega && (
                          <div className="flex items-start gap-2">
                            <Calendar className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Data/Hora</p>
                              <p className="text-xs font-bold text-slate-800">
                                {formatarDataBR(entrega.data_hora_entrega)}
                              </p>
                              <p className="text-[10px] text-slate-500">
                                {formatarHoraBR(entrega.data_hora_entrega)}
                              </p>
                            </div>
                          </div>
                        )}
                        <div className="flex items-start gap-2">
                          <User className="w-3.5 h-3.5 text-[#F97316] mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Recebedor</p>
                            <p className="text-xs font-bold text-slate-800 truncate">{entrega.recebedor || "—"}</p>
                            {entrega.documento_recebedor && (
                              <p className="text-[10px] text-slate-500 truncate">{entrega.documento_recebedor}</p>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Evidências do POD — coleta, chegada, entrega, canhoto e assinatura */}
                      {(entrega.foto_coleta_url ||
                        entrega.foto_chegada_url ||
                        entrega.foto_entrega_url ||
                        entrega.foto_canhoto_url ||
                        entrega.assinatura_url) && (
                        <div className="flex flex-wrap gap-2 px-4 pb-3">
                          {[
                            { url: entrega.foto_coleta_url, label: "Foto da coleta" },
                            { url: entrega.foto_chegada_url, label: "Foto de chegada" },
                            { url: entrega.foto_entrega_url, label: "Foto da entrega" },
                            { url: entrega.foto_canhoto_url, label: "Canhoto" },
                            { url: entrega.assinatura_url, label: "Assinatura" },
                          ]
                            .filter((m) => Boolean(m.url))
                            .map((m) => (
                              <a
                                key={m.label}
                                href={m.url!}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group relative block overflow-hidden rounded-lg border border-slate-200 bg-white"
                                title={`Abrir ${m.label}`}
                              >
                                <img
                                  src={m.url!}
                                  alt={m.label}
                                  loading="lazy"
                                  className="h-24 w-32 object-cover transition group-hover:opacity-90"
                                />
                                <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-bold text-white">
                                  {m.label}
                                </span>
                              </a>
                            ))}
                        </div>
                      )}

                      {(entrega.volume_previsto != null || entrega.volume_entregue != null) && (
                        <div className="flex items-center gap-2 px-4 pb-2">
                          <Badge variant="outline" className="bg-white text-slate-600 border-slate-200 text-[10px]">
                            <Package className="w-3 h-3 mr-1" />
                            Volumes: {entrega.volume_entregue ?? "—"} entregue(s)
                            {entrega.volume_previsto != null ? ` / ${entrega.volume_previsto} previsto(s)` : ""}
                          </Badge>
                        </div>
                      )}

                      {entrega.observacao && (
                        <div className="mx-4 mb-3 p-2.5 bg-amber-50 border border-amber-200 rounded-lg">
                          <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider mb-0.5 flex items-center gap-1">
                            <AlertTriangle className="w-3 h-3" /> Observação / Ressalva
                          </p>
                          <p className="text-xs text-amber-900">{entrega.observacao}</p>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 px-4 py-3 border-t bg-slate-50/40">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {entrega.tem_pod ? (
                            <>
                              {renderEvidencia(entrega.tem_foto, Camera, "Foto")}
                              {renderEvidencia(entrega.tem_canhoto, FileText, "Canhoto")}
                              {renderEvidencia(entrega.tem_assinatura, Signature, "Assinatura")}
                            </>
                          ) : (
                            <span className="text-[10px] text-slate-400 italic flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Comprovante pendente — evidência não enviada pelo App
                            </span>
                          )}
                        </div>
                        {entrega.tem_pod && entrega.pod_id && (
                          <Button
                            size="sm"
                            className="h-8 bg-[#F97316] hover:bg-[#EA580C] text-white text-xs"
                            onClick={() => setDossiePodId(entrega.pod_id!)}
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" /> Ver comprovante (POD)
                          </Button>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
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
            <div className="min-w-0">
              <p className="text-[9px] text-slate-400 font-bold uppercase tracking-wider">Baixa</p>
              <p className="text-xs font-bold text-slate-800">
                {ponto.dataHora ? `${formatarDataBR(ponto.dataHora)} ${formatarHoraBR(ponto.dataHora)}` : "—"}
              </p>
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
