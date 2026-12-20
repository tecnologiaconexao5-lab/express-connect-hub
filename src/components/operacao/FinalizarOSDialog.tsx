import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Loader2, MapPin, AlertTriangle, Clock, ClipboardCheck, MessageCircle, Send } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import type { OrdemServico } from "./osTypes";
import {
  buscarParadasParaFinalizacao,
  finalizarOSModoDetalhado,
  finalizarOSModoRapido,
  type ParadaBaixaInput,
  type ParadaFinalizacaoOS,
  type StatusBaixaParada,
} from "@/services/operacao/finalizacaoOSService";
import {
  processarProtocoloAposFinalizacao,
  type ResultadoProtocoloPosFinalizacao,
} from "@/services/protocolo/protocoloEntregaService";
import EnvioProtocoloWhatsAppDialog from "@/components/comprovantes/EnvioProtocoloWhatsAppDialog";
import { rotuloNumeroOS } from "@/lib/protocoloWhatsapp";

interface FinalizarOSDialogProps {
  open: boolean;
  os: OrdemServico | null;
  onOpenChange: (open: boolean) => void;
  onFinalizado?: () => void;
}

interface FormParada {
  status: StatusBaixaParada;
  recebedor: string;
  documento: string;
  horario: string;
  motivo: string;
}

const agoraLocalInput = (): string => {
  const agora = new Date();
  return new Date(agora.getTime() - agora.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
};

const chaveParada = (p: ParadaFinalizacaoOS): string =>
  p.id ? `id:${p.id}` : `seq:${p.sequencia}:${p.tipo}`;

const rotuloTipoParada = (tipo: string): string =>
  /coleta|retirada|origem/i.test(tipo) ? "Coleta" : "Entrega";

export default function FinalizarOSDialog({
  open,
  os,
  onOpenChange,
  onFinalizado,
}: FinalizarOSDialogProps) {
  const { user } = useAuth();
  const operadorNome = user?.name || user?.email || "Operador TMS";

  const [modo, setModo] = useState<"rapida" | "detalhada">("rapida");
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [paradas, setParadas] = useState<ParadaFinalizacaoOS[]>([]);
  const [formParadas, setFormParadas] = useState<Record<string, FormParada>>({});

  const [dataHoraConclusao, setDataHoraConclusao] = useState(agoraLocalInput());
  const [recebedorGeral, setRecebedorGeral] = useState("");
  const [kmFinal, setKmFinal] = useState("");
  const [observacaoEncerramento, setObservacaoEncerramento] = useState("");
  const [posProtocolo, setPosProtocolo] = useState<{
    resultado: ResultadoProtocoloPosFinalizacao;
    osId: string;
    numeroOs?: string | null;
    clienteId?: string | null;
    clienteNome?: string;
  } | null>(null);
  const [envioDialogOpen, setEnvioDialogOpen] = useState(false);

  useEffect(() => {
    if (!open || !os?.id) return;
    let ativo = true;
    setCarregando(true);
    setParadas([]);
    setFormParadas({});
    setModo("rapida");
    setDataHoraConclusao(agoraLocalInput());
    setRecebedorGeral("");
    setKmFinal("");
    setObservacaoEncerramento("");
    setPosProtocolo(null);
    setEnvioDialogOpen(false);

    (async () => {
      try {
        const lista = await buscarParadasParaFinalizacao(os.id);
        if (!ativo) return;
        setParadas(lista);
        const inicial: Record<string, FormParada> = {};
        for (const p of lista) {
          const devolucao = /devolu|nao_entregue|não_entregue|not_delivered|recus/i.test(
            String(p.statusAtual || ""),
          );
          inicial[chaveParada(p)] = {
            status: devolucao ? "devolucao" : "entregue",
            recebedor: p.recebedorAtual || "",
            documento: "",
            horario: agoraLocalInput(),
            motivo: "",
          };
        }
        setFormParadas(inicial);
      } catch (e) {
        if (ativo) {
          toast.error(e instanceof Error ? e.message : "Falha ao carregar as paradas da OS.");
        }
      } finally {
        if (ativo) setCarregando(false);
      }
    })();

    return () => {
      ativo = false;
    };
  }, [open, os?.id]);

  const totalDevolucoes = useMemo(
    () => Object.values(formParadas).filter((f) => f.status === "devolucao").length,
    [formParadas],
  );

  const atualizarParada = (chave: string, patch: Partial<FormParada>) => {
    setFormParadas((atual) => ({
      ...atual,
      [chave]: {
        ...(atual[chave] || {
          status: "entregue",
          recebedor: "",
          documento: "",
          horario: agoraLocalInput(),
          motivo: "",
        }),
        ...patch,
      },
    }));
  };

  const confirmar = async () => {
    if (!os?.id) return;
    const osSnapshot = os;
    setSalvando(true);
    let finalizou = false;
    try {
      if (modo === "rapida") {
        if (!dataHoraConclusao) {
          toast.error("Informe a Data/Hora de Conclusão.");
          return;
        }
        const km = kmFinal.trim() === "" ? null : Number(kmFinal.replace(",", "."));
        if (km !== null && !Number.isFinite(km)) {
          toast.error("KM Final inválido.");
          return;
        }
        const resultado = await finalizarOSModoRapido({
          osId: os.id,
          dataHoraConclusao,
          recebedorGeral,
          kmFinal: km,
          observacaoEncerramento,
          operadorNome,
        });
        toast.success(
          `${rotuloNumeroOS(os.numero)} finalizada (baixa rápida)${
            resultado.paradasProcessadas > 0
              ? ` · ${resultado.paradasProcessadas} parada(s) baixada(s)`
              : ""
          }.`,
        );
      } else {
        if (paradas.length === 0) {
          toast.error("Nenhuma parada/endereço encontrado para finalização detalhada.");
          return;
        }
        const baixas: ParadaBaixaInput[] = [];
        for (const p of paradas) {
          const chave = chaveParada(p);
          const form = formParadas[chave];
          if (!form) continue;
          if (form.status === "entregue" && !form.recebedor.trim()) {
            toast.error(`Informe o nome de quem recebeu na parada ${p.sequencia}.`);
            return;
          }
          if (form.status === "devolucao" && !form.motivo.trim()) {
            toast.error(`Informe o motivo da devolução/insucesso na parada ${p.sequencia}.`);
            return;
          }
          if (!form.horario) {
            toast.error(`Informe o horário da baixa na parada ${p.sequencia}.`);
            return;
          }
          baixas.push({
            paradaId: p.id,
            sequencia: p.sequencia,
            tipo: p.tipo,
            endereco: p.endereco,
            destinatario: p.destinatario,
            status: form.status,
            recebedor: form.recebedor.trim(),
            documento: form.documento.trim(),
            horario: form.horario,
            motivo: form.motivo.trim(),
          });
        }
        const resultado = await finalizarOSModoDetalhado({
          osId: os.id,
          paradas: baixas,
          observacaoEncerramento,
          operadorNome,
        });
        toast.success(
          `${rotuloNumeroOS(os.numero)} finalizada (detalhada) · ${resultado.paradasProcessadas} parada(s) processada(s).`,
        );
      }
      finalizou = true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao finalizar a OS.");
      return;
    } finally {
      if (!finalizou) setSalvando(false);
    }

    // Pós-finalização: lê a preferência do cliente e envia/oferece o Protocolo.
    // NUNCA bloqueia a finalização (processar... já é à prova de exceção).
    let resultadoProtocolo: ResultadoProtocoloPosFinalizacao | null = null;
    try {
      resultadoProtocolo = await processarProtocoloAposFinalizacao({
        osId: osSnapshot.id || "",
        numeroOs: osSnapshot.numero,
        clienteId: osSnapshot.clienteId || null,
        operadorNome,
        operadorId: (user as { id?: string } | null)?.id || null,
      });
    } catch (e) {
      resultadoProtocolo = {
        acao: "erro",
        motivo: e instanceof Error ? e.message : "Falha ao processar o protocolo.",
        totalFotos: 0,
      };
    }

    if (resultadoProtocolo.acao === "enviado") {
      toast.success("Protocolo de Entrega enviado automaticamente pelo WhatsApp.");
    } else if (resultadoProtocolo.acao === "erro") {
      toast.error(`OS finalizada, mas o protocolo não foi enviado: ${resultadoProtocolo.motivo || "falha no envio"}`);
    } else if (resultadoProtocolo.acao === "nao_enviar_sem_foto") {
      toast.info("OS finalizada. Envio automático do protocolo não realizado: sem fotos anexadas.");
    }

    if (resultadoProtocolo.acao !== "desativado") {
      setPosProtocolo({
        resultado: resultadoProtocolo,
        osId: osSnapshot.id || "",
        numeroOs: osSnapshot.numero,
        clienteId: osSnapshot.clienteId || null,
        clienteNome: osSnapshot.cliente || undefined,
      });
    } else {
      setPosProtocolo(null);
    }

    setSalvando(false);
    onOpenChange(false);
    onFinalizado?.();
  };

  return (
    <>
    <Dialog open={open} onOpenChange={(abrir) => { if (!salvando) onOpenChange(abrir); }}>
      <DialogContent className="w-[96vw] max-w-[980px] max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b bg-gradient-to-r from-emerald-50 via-white to-white px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-emerald-800">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <CheckCircle2 className="h-5 w-5" />
            </span>
            <span className="flex flex-col">
              <span className="text-base font-black">Finalizar OS</span>
              <span className="text-xs font-medium text-slate-500">
                {os?.numero || "OS"} {os?.cliente ? `· ${os.cliente}` : ""}
              </span>
            </span>
          </DialogTitle>
        </DialogHeader>

        <div className="shrink-0 border-b bg-slate-50/70 px-6 py-3">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setModo("rapida")}
              className={`flex items-start gap-2 rounded-xl border p-3 text-left transition ${
                modo === "rapida"
                  ? "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-200"
                  : "border-slate-200 bg-white hover:border-emerald-300"
              }`}
            >
              <ClipboardCheck className={`mt-0.5 h-4 w-4 shrink-0 ${modo === "rapida" ? "text-emerald-600" : "text-slate-400"}`} />
              <span>
                <span className={`block text-xs font-black ${modo === "rapida" ? "text-emerald-800" : "text-slate-700"}`}>
                  Finalização Rápida (Baixa Direta)
                </span>
                <span className="mt-0.5 block text-[11px] text-slate-500">
                  Conclui a OS e a alocação vinculada em um clique.
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => setModo("detalhada")}
              className={`flex items-start gap-2 rounded-xl border p-3 text-left transition ${
                modo === "detalhada"
                  ? "border-emerald-500 bg-emerald-50 ring-1 ring-emerald-200"
                  : "border-slate-200 bg-white hover:border-emerald-300"
              }`}
            >
              <MapPin className={`mt-0.5 h-4 w-4 shrink-0 ${modo === "detalhada" ? "text-emerald-600" : "text-slate-400"}`} />
              <span>
                <span className={`block text-xs font-black ${modo === "detalhada" ? "text-emerald-800" : "text-slate-700"}`}>
                  Finalização Detalhada por Endereço
                </span>
                <span className="mt-0.5 block text-[11px] text-slate-500">
                  Baixa individual de cada parada (recebedor, documento, horário e motivo).
                </span>
              </span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4">
          {carregando ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando paradas da OS...
            </div>
          ) : modo === "rapida" ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="fin-data-hora">Data/Hora de Conclusão</Label>
                  <Input
                    id="fin-data-hora"
                    type="datetime-local"
                    value={dataHoraConclusao}
                    onChange={(e) => setDataHoraConclusao(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="fin-km-final">KM Final (opcional)</Label>
                  <Input
                    id="fin-km-final"
                    type="number"
                    min="0"
                    step="0.1"
                    value={kmFinal}
                    onChange={(e) => setKmFinal(e.target.value)}
                    placeholder="Ex.: 1250,5"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fin-recebedor-geral">Nome do Recebedor Geral (opcional)</Label>
                <Input
                  id="fin-recebedor-geral"
                  value={recebedorGeral}
                  onChange={(e) => setRecebedorGeral(e.target.value)}
                  placeholder="Ex.: João da Silva"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="fin-obs-rapida">Observação de Encerramento</Label>
                <Textarea
                  id="fin-obs-rapida"
                  value={observacaoEncerramento}
                  onChange={(e) => setObservacaoEncerramento(e.target.value)}
                  placeholder="Informações complementares da conclusão (opcional)"
                  rows={3}
                />
              </div>
              {paradas.length > 0 && (
                <div className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-3 text-[11px] text-emerald-800">
                  <p className="font-bold">
                    {paradas.filter((p) => !/coleta|retirada|origem/i.test(p.tipo)).length || paradas.length} parada(s) de entrega
                    serão baixadas como <strong>Entregue</strong> com o recebedor geral (ou &quot;Baixa operacional TMS&quot;) e o
                    horário informado.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {paradas.length === 0 ? (
                <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 py-10 text-center text-sm text-slate-500">
                  <AlertTriangle className="h-6 w-6 opacity-40" />
                  Nenhuma parada/endereço encontrado para esta OS.
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {paradas.length} parada(s) · {totalDevolucoes} devolução(ões)/insucesso(s)
                    </span>
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3" /> Horário padrão: {agoraLocalInput().replace("T", " ")}
                    </span>
                  </div>
                  {paradas.map((p) => {
                    const chave = chaveParada(p);
                    const form = formParadas[chave] || {
                      status: "entregue" as StatusBaixaParada,
                      recebedor: "",
                      documento: "",
                      horario: agoraLocalInput(),
                      motivo: "",
                    };
                    const devolucao = form.status === "devolucao";
                    return (
                      <div
                        key={chave}
                        className={`rounded-xl border p-4 shadow-sm ${
                          devolucao ? "border-amber-300 bg-amber-50/40" : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 border-b pb-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge className="bg-slate-800 text-[10px] font-bold text-white">
                                Parada {p.sequencia}
                              </Badge>
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-bold ${
                                  rotuloTipoParada(p.tipo) === "Coleta"
                                    ? "border-indigo-200 bg-indigo-50 text-indigo-700"
                                    : "border-emerald-200 bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {rotuloTipoParada(p.tipo)}
                              </Badge>
                              {p.virtual && (
                                <Badge variant="outline" className="text-[10px] text-slate-500">
                                  endereço da OS
                                </Badge>
                              )}
                            </div>
                            <p className="mt-1.5 flex items-start gap-1 text-xs font-semibold text-slate-800">
                              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                              <span>{p.endereco}</span>
                            </p>
                            {p.destinatario && (
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                Destinatário: {p.destinatario}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div className="space-y-1.5">
                            <Label className="text-xs">Status da parada</Label>
                            <select
                              className="flex h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                              value={form.status}
                              onChange={(e) =>
                                atualizarParada(chave, { status: e.target.value as StatusBaixaParada })
                              }
                            >
                              <option value="entregue">Entregue</option>
                              <option value="devolucao">Devolução / Insucesso</option>
                            </select>
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">Horário da baixa</Label>
                            <Input
                              type="datetime-local"
                              className="h-9"
                              value={form.horario}
                              onChange={(e) => atualizarParada(chave, { horario: e.target.value })}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">
                              Nome de quem recebeu {!devolucao && <span className="text-red-500">*</span>}
                            </Label>
                            <Input
                              className="h-9"
                              value={form.recebedor}
                              onChange={(e) => atualizarParada(chave, { recebedor: e.target.value })}
                              placeholder="Ex.: Maria Souza"
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">Documento (RG/CPF) (opcional)</Label>
                            <Input
                              className="h-9"
                              value={form.documento}
                              onChange={(e) => atualizarParada(chave, { documento: e.target.value })}
                              placeholder="Ex.: 12.345.678-9"
                            />
                          </div>
                          <div className="space-y-1.5 sm:col-span-2">
                            <Label className="text-xs">
                              Motivo {devolucao && <span className="text-red-500">* (obrigatório em devolução/insucesso)</span>}
                            </Label>
                            <Textarea
                              rows={2}
                              value={form.motivo}
                              onChange={(e) => atualizarParada(chave, { motivo: e.target.value })}
                              placeholder={
                                devolucao
                                  ? "Descreva o motivo da devolução/insucesso"
                                  : "Observação (opcional)"
                              }
                              className={devolucao && !form.motivo.trim() ? "border-amber-400 bg-amber-50/50" : ""}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  <div className="space-y-1.5">
                    <Label htmlFor="fin-obs-detalhada">Observação de Encerramento (opcional)</Label>
                    <Textarea
                      id="fin-obs-detalhada"
                      value={observacaoEncerramento}
                      onChange={(e) => setObservacaoEncerramento(e.target.value)}
                      placeholder="Informações complementares da conclusão"
                      rows={2}
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t bg-white px-6 py-3">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={salvando}
          >
            Cancelar
          </Button>
          <Button
            className="gap-2 bg-emerald-600 text-white hover:bg-emerald-700"
            onClick={() => void confirmar()}
            disabled={salvando || carregando || (modo === "detalhada" && paradas.length === 0)}
          >
            {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            {salvando ? "Finalizando..." : "Confirmar Finalização"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    {/* Pós-finalização — resultado do Protocolo de Entrega (não bloqueia a finalização) */}
    <Dialog open={!!posProtocolo} onOpenChange={(abrir) => { if (!abrir) setPosProtocolo(null); }}>
      <DialogContent className="w-[96vw] max-w-[560px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-emerald-800">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            {posProtocolo?.resultado.acao === "erro"
              ? "OS finalizada — falha no envio do protocolo"
              : "OS finalizada"
            }
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-2 py-1 text-sm text-slate-700">
          {posProtocolo?.resultado.acao === "oferecer_manual" && (
            <p>
              A OS <strong>{posProtocolo.numeroOs || ""}</strong> foi finalizada. Deseja enviar o
              <strong> Protocolo de Entrega de Mercadorias</strong> ao cliente pelo WhatsApp agora?
            </p>
          )}
          {posProtocolo?.resultado.acao === "erro" && (
            <>
              <p>A OS foi finalizada normalmente, mas o protocolo não foi enviado pelo WhatsApp:</p>
              <p className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                {posProtocolo.resultado.motivo || "Falha no envio do protocolo."}
              </p>
              <p className="text-xs text-muted-foreground">
                Você pode tentar reenviar agora ou depois pelo botão em OS &amp; Comprovantes.
              </p>
            </>
          )}
          {posProtocolo?.resultado.acao === "nao_enviar_sem_foto" && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
              Envio automático não realizado: {posProtocolo.resultado.motivo || "o cliente exige ao menos 1 foto."}
              {" "}Anexe fotos no ponto em <strong>OS &amp; Comprovantes</strong> ou faça o envio manual.
            </p>
          )}
          {posProtocolo?.resultado.acao === "enviado" && (
            <p className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
              Protocolo de Entrega enviado automaticamente pelo WhatsApp para o cliente.
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setPosProtocolo(null)}>
            Fechar
          </Button>
          {posProtocolo?.resultado.acao === "oferecer_manual" && (
            <Button
              className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => setEnvioDialogOpen(true)}
            >
              <Send className="h-4 w-4" /> Enviar Protocolo no WhatsApp agora
            </Button>
          )}
          {posProtocolo?.resultado.acao === "erro" && (
            <Button
              className="gap-1.5 bg-red-600 text-white hover:bg-red-700"
              onClick={() => setEnvioDialogOpen(true)}
            >
              <MessageCircle className="h-4 w-4" /> Tentar reenviar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <EnvioProtocoloWhatsAppDialog
      open={envioDialogOpen}
      onOpenChange={setEnvioDialogOpen}
      osId={posProtocolo?.osId || ""}
      numeroOs={posProtocolo?.numeroOs}
      clienteId={posProtocolo?.clienteId || null}
      onEnviado={() => {
        setPosProtocolo((atual) => atual ? {
          ...atual,
          resultado: { ...atual.resultado, acao: "enviado", motivo: undefined },
        } : atual);
      }}
    />
    </>
  );
}
