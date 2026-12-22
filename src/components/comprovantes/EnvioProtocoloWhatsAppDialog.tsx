import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileDown,
  Loader2,
  MessageCircle,
  Phone,
  Send,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import {
  carregarContextoProtocoloOS,
  enviarProtocoloWhatsApp,
  montarInputProtocolo,
  montarMensagemProtocolo,
  type ContextoProtocoloOS,
} from "@/services/protocolo/protocoloEntregaService";
import { gerarProtocoloEntregaPdfBlob } from "@/lib/pdf/protocoloClientePdf";
import {
  dataHoraLegivel,
  formatarTelefoneWhatsApp,
  rotuloNumeroOS,
  telefoneWhatsAppValido,
} from "@/lib/protocoloWhatsapp";

interface EnvioProtocoloWhatsAppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  osId: string;
  numeroOs?: string | null;
  clienteId?: string | null;
  onEnviado?: () => void;
}

export default function EnvioProtocoloWhatsAppDialog({
  open,
  onOpenChange,
  osId,
  numeroOs,
  clienteId,
  onEnviado,
}: EnvioProtocoloWhatsAppDialogProps) {
  const { user } = useAuth();
  const operadorNome = user?.name || user?.email || "Operador TMS";
  const operadorId = (user as { id?: string } | null)?.id || null;

  const [carregando, setCarregando] = useState(false);
  const [contexto, setContexto] = useState<ContextoProtocoloOS | null>(null);
  const [telefone, setTelefone] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [etapaEnvio, setEtapaEnvio] = useState<"ocioso" | "gerando_pdf" | "enviando">("ocioso");
  const [baixando, setBaixando] = useState(false);
  const [resultado, setResultado] = useState<{
    status: "enviado" | "erro";
    motivo?: string;
    protocoloUrl?: string | null;
    instancia?: string | null;
    statusHttp?: number | null;
  } | null>(null);

  const carregar = useCallback(async () => {
    if (!osId) return;
    setCarregando(true);
    try {
      const ctx = await carregarContextoProtocoloOS(osId, numeroOs, clienteId);
      setContexto(ctx);
      setTelefone(ctx?.telefone || "");
    } finally {
      setCarregando(false);
    }
  }, [osId, numeroOs, clienteId]);

  useEffect(() => {
    if (!open) return;
    setResultado(null);
    void carregar();
  }, [open, carregar]);

  const mensagem = useMemo(() => {
    if (!contexto) return "";
    return montarMensagemProtocolo(contexto.resumo, contexto.config);
  }, [contexto]);

  const enviarAgora = async () => {
    if (!contexto) return;
    if (!telefoneWhatsAppValido(telefone)) {
      toast.error("Informe um WhatsApp válido (DDD + número ou +55).");
      return;
    }
    setEnviando(true);
    setEtapaEnvio("gerando_pdf");
    setResultado(null);
    try {
      const res = await enviarProtocoloWhatsApp({
        osId,
        numeroOs: contexto.resumo.numero,
        clienteId: contexto.config.clienteId || contexto.resumo.clienteId || null,
        telefoneDestino: telefone,
        modo: "manual",
        operadorNome,
        operadorId,
        config: contexto.config,
        resumo: contexto.resumo,
        onEtapa: (etapa) => setEtapaEnvio(etapa === "gerando_pdf" ? "gerando_pdf" : "enviando"),
      });
      if (res.ok) {
        setResultado({ status: "enviado", protocoloUrl: res.protocoloUrl });
        toast.success("Protocolo enviado pelo WhatsApp.");
        onEnviado?.();
        void carregar();
      } else {
        setResultado({
          status: "erro",
          motivo: res.motivo || "Falha no envio do protocolo.",
          instancia: res.instancia ?? null,
          statusHttp: res.statusHttp ?? null,
        });
        toast.error(res.motivo || "Falha no envio do protocolo.");
      }
    } catch (e) {
      const motivo = e instanceof Error ? e.message : "Falha no envio do protocolo.";
      setResultado({ status: "erro", motivo });
      toast.error(motivo);
    } finally {
      setEnviando(false);
      setEtapaEnvio("ocioso");
    }
  };

  const baixarEAbrirWhatsapp = async () => {
    if (!contexto) return;
    if (!telefoneWhatsAppValido(telefone)) {
      toast.error("Informe um WhatsApp válido (DDD + número ou +55).");
      return;
    }
    setBaixando(true);
    try {
      const input = montarInputProtocolo(contexto.resumo);
      const { blob, filename } = await gerarProtocoloEntregaPdfBlob(input);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 3000);
      const numero = telefone.replace(/\D/g, "");
      window.open(`https://wa.me/${numero}?text=${encodeURIComponent(mensagem)}`, "_blank", "noopener");
      toast.info("PDF baixado. Anexe-o na conversa do WhatsApp Web.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar o PDF do protocolo.");
    } finally {
      setBaixando(false);
    }
  };

  const ultimo = contexto?.ultimoEnvio || null;

  return (
    <Dialog open={open} onOpenChange={(abrir) => { if (!enviando && !baixando) onOpenChange(abrir); }}>
      <DialogContent
        aria-describedby="protocolo-whatsapp-dialog-descricao"
        className="w-[96vw] max-w-[640px] max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0"
      >
        <DialogHeader className="shrink-0 border-b bg-gradient-to-r from-emerald-50 via-white to-white px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-emerald-800">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-sm">
              <MessageCircle className="h-5 w-5" />
            </span>
            <span className="flex flex-col">
              <span className="text-base font-black">Enviar Protocolo pelo WhatsApp</span>
              <span className="text-xs font-medium text-slate-500">
                {rotuloNumeroOS(numeroOs || contexto?.resumo.numero, "OS")} {contexto?.resumo.cliente ? `· ${contexto.resumo.cliente}` : ""}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription id="protocolo-whatsapp-dialog-descricao" className="sr-only">
            Confirme o número, revise a mensagem e envie o PDF oficial do Protocolo de Entrega de Mercadorias.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
          {carregando || !contexto ? (
            <div className="space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-24 w-full" />
              <Skeleton className="h-9 w-40" />
            </div>
          ) : (
            <>
              {ultimo && (
                <div className="flex flex-wrap items-center gap-2">
                  {ultimo.status === "enviado" ? (
                    <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Enviado em {dataHoraLegivel(ultimo.enviado_em)}
                    </Badge>
                  ) : (
                    <Badge className="bg-red-100 text-red-700 border-red-200 gap-1">
                      <AlertTriangle className="w-3 h-3" /> Falha no envio — Reenviar
                    </Badge>
                  )}
                  {ultimo.modo === "automatico" && (
                    <Badge variant="outline" className="text-[10px]">Automático</Badge>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="protocolo-whatsapp-numero" className="flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5" /> WhatsApp de destino (editável só para este envio)
                </Label>
                <Input
                  id="protocolo-whatsapp-numero"
                  value={telefone}
                  onChange={(e) => setTelefone(e.target.value)}
                  placeholder="Ex.: 5511999998888"
                />
                {telefoneWhatsAppValido(telefone) && (
                  <p className="text-xs text-muted-foreground">{formatarTelefoneWhatsApp(telefone)}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {contexto.totalFotos > 0 ? (
                  <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200">
                    <CheckCircle2 className="w-3 h-3 mr-1" /> {contexto.totalFotos} foto(s) anexada(s)
                  </Badge>
                ) : (
                  <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
                    <AlertTriangle className="w-3 h-3 mr-1" /> Sem fotos — o protocolo será enviado sem comprovação fotográfica
                  </Badge>
                )}
              </div>

              <div className="space-y-1.5">
                <Label>Pré-visualização da mensagem</Label>
                <pre className="whitespace-pre-wrap rounded-lg border bg-slate-50 p-3 text-xs text-slate-700 font-sans max-h-56 overflow-y-auto">
                  {mensagem}
                </pre>
              </div>

              {resultado?.status === "erro" && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Falha no envio
                  </p>
                  <p className="mt-0.5">{resultado.motivo || "Tente novamente."}</p>
                  {(resultado.instancia || resultado.statusHttp) && (
                    <p className="mt-1 text-[11px] text-red-700/80">
                      {[
                        resultado.instancia ? `Instância: ${resultado.instancia}` : "",
                        resultado.statusHttp ? `HTTP ${resultado.statusHttp}` : "",
                      ].filter(Boolean).join(" · ")}
                    </p>
                  )}
                </div>
              )}
              {resultado?.status === "enviado" && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Protocolo enviado via WhatsApp.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t bg-white px-6 py-3 sm:justify-between">
          <Button
            variant="outline"
            onClick={() => void baixarEAbrirWhatsapp()}
            disabled={enviando || baixando || carregando || !contexto}
            className="gap-1.5"
          >
            {baixando ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
            Baixar PDF + abrir WhatsApp Web
          </Button>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={enviando || baixando}>
              Fechar
            </Button>
            <Button
              className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
              onClick={() => void enviarAgora()}
              disabled={enviando || baixando || carregando || !contexto}
            >
              {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              {enviando
                ? etapaEnvio === "gerando_pdf"
                  ? "Gerando PDF..."
                  : "Enviando..."
                : resultado?.status === "erro"
                  ? "Reenviar"
                  : "Enviar agora"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
