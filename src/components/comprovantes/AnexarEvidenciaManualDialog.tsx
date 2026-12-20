import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Camera,
  ImagePlus,
  Loader2,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import type { PontoComprovanteOS } from "@/services/comprovantes/comprovantesService";
import {
  listarEvidenciasManuaisOS,
  removerArquivoFotoManual,
  salvarEvidenciaManualPonto,
  uploadFotoManualOS,
  validarArquivoImagem,
  type FotoEvidenciaManual,
} from "@/services/comprovantes/evidenciasManuaisService";
import { LEGENDAS_RAPIDAS_PROTOCOLO } from "@/lib/protocoloWhatsapp";

interface AnexarEvidenciaManualDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  osId: string;
  ponto: PontoComprovanteOS | null;
  onSaved?: () => void;
}

interface NovoArquivo {
  id: string;
  file: File;
  previewUrl: string;
  legenda: string;
}

function isoParaInputLocal(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function agoraInputLocal(): string {
  return isoParaInputLocal(new Date().toISOString());
}

export default function AnexarEvidenciaManualDialog({
  open,
  onOpenChange,
  osId,
  ponto,
  onSaved,
}: AnexarEvidenciaManualDialogProps) {
  const { user } = useAuth();
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const [destinatario, setDestinatario] = useState("");
  const [recebedor, setRecebedor] = useState("");
  const [documento, setDocumento] = useState("");
  const [parentesco, setParentesco] = useState("");
  const [dataHoraBaixa, setDataHoraBaixa] = useState("");
  const [concluido, setConcluido] = useState(false);
  const [fotosExistentes, setFotosExistentes] = useState<FotoEvidenciaManual[]>([]);
  const [fotosRemovidas, setFotosRemovidas] = useState<FotoEvidenciaManual[]>([]);
  const [novosArquivos, setNovosArquivos] = useState<NovoArquivo[]>([]);

  const limparNovosPreviews = useCallback((lista: NovoArquivo[]) => {
    lista.forEach((n) => {
      try {
        URL.revokeObjectURL(n.previewUrl);
      } catch {
        // noop
      }
    });
  }, []);

  useEffect(() => {
    if (!open || !ponto) return;
    let ativo = true;
    setFotosRemovidas([]);
    setNovosArquivos((anteriores) => {
      limparNovosPreviews(anteriores);
      return [];
    });
    setCarregando(true);
    (async () => {
      const lista = await listarEvidenciasManuaisOS(osId);
      const atual = lista.find((m) => m.sequencia === ponto.sequencia) || null;
      if (!ativo) return;
      setDestinatario(atual?.destinatario || ponto.destinatario || ponto.nomeLocal || "");
      setRecebedor(atual?.recebedor || ponto.recebedor || "");
      setDocumento(atual?.documento || ponto.documentoRecebedor || "");
      setParentesco(atual?.parentesco || ponto.parentesco || "");
      setDataHoraBaixa(
        isoParaInputLocal(atual?.data_hora_baixa || ponto.dataHoraEntrega || ponto.dataHora) ||
          agoraInputLocal(),
      );
      setConcluido(atual?.concluido ?? false);
      setFotosExistentes(atual?.fotos || []);
      setCarregando(false);
    })();
    return () => {
      ativo = false;
    };
  }, [open, osId, ponto, limparNovosPreviews]);

  useEffect(() => {
    if (open) return;
    setNovosArquivos((anteriores) => {
      limparNovosPreviews(anteriores);
      return [];
    });
  }, [open, limparNovosPreviews]);

  const adicionarArquivos = (files: FileList | File[] | null) => {
    if (!files) return;
    const lista = Array.from(files);
    const aceitos: NovoArquivo[] = [];
    for (const file of lista) {
      const erro = validarArquivoImagem(file);
      if (erro) {
        toast.error(`${file.name}: ${erro}`);
        continue;
      }
      aceitos.push({
        id: `novo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl: URL.createObjectURL(file),
        legenda: "",
      });
    }
    if (aceitos.length > 0) setNovosArquivos((prev) => [...prev, ...aceitos]);
  };

  const atualizarLegendaNovo = (id: string, legenda: string) => {
    setNovosArquivos((prev) => prev.map((n) => (n.id === id ? { ...n, legenda } : n)));
  };

  const removerNovo = (id: string) => {
    setNovosArquivos((prev) => {
      const alvo = prev.find((n) => n.id === id);
      if (alvo) URL.revokeObjectURL(alvo.previewUrl);
      return prev.filter((n) => n.id !== id);
    });
  };

  const atualizarLegendaExistente = (id: string, legenda: string) => {
    setFotosExistentes((prev) => prev.map((f) => (f.id === id ? { ...f, legenda } : f)));
  };

  const removerExistente = (foto: FotoEvidenciaManual) => {
    setFotosExistentes((prev) => prev.filter((f) => f.id !== foto.id));
    setFotosRemovidas((prev) => [...prev, foto]);
  };

  const salvar = async () => {
    if (!ponto || !osId) return;
    const temAlgo =
      fotosExistentes.length > 0 ||
      novosArquivos.length > 0 ||
      concluido ||
      recebedor.trim() ||
      documento.trim() ||
      parentesco.trim() ||
      destinatario.trim();
    if (!temAlgo) {
      toast.error("Adicione ao menos uma foto ou preencha os dados da baixa manual.");
      return;
    }
    setSalvando(true);
    try {
      const uploaded: FotoEvidenciaManual[] = [];
      const falhas: string[] = [];
      const operador = user?.name || user?.email || "Operador TMS";
      for (const novo of novosArquivos) {
        const res = await uploadFotoManualOS({
          osId,
          sequencia: ponto.sequencia,
          file: novo.file,
          legenda: novo.legenda.trim(),
          uploadedBy: operador,
        });
        if (res.ok && res.foto) uploaded.push(res.foto);
        else falhas.push(`${novo.file.name}: ${res.erro || "falha no upload"}`);
      }
      if (falhas.length > 0) toast.warning(`${falhas.length} foto(s) falharam no upload.`);
      if (novosArquivos.length > 0 && uploaded.length === 0) {
        toast.error(falhas[0] || "Não foi possível enviar as fotos.");
        return;
      }

      await Promise.all(fotosRemovidas.map((f) => removerArquivoFotoManual(f.path)));

      const fotosFinal = [...fotosExistentes, ...uploaded];
      const dataHoraISO = dataHoraBaixa ? new Date(dataHoraBaixa).toISOString() : null;
      const { error } = await salvarEvidenciaManualPonto({
        osId,
        sequencia: ponto.sequencia,
        tipo: ponto.tipo,
        rotulo: ponto.rotulo,
        endereco: ponto.enderecoCompleto,
        destinatario: destinatario.trim() || null,
        recebedor: recebedor.trim() || null,
        documento: documento.trim() || null,
        parentesco: parentesco.trim() || null,
        dataHoraBaixa: dataHoraISO,
        concluido,
        fotos: fotosFinal,
        criadoPor: operador,
        criadoPorId: (user as { id?: string } | null)?.id || null,
      });
      if (error) {
        toast.error(`Falha ao salvar evidência manual: ${error}`);
        return;
      }
      toast.success("Evidência manual salva no ponto.");
      onSaved?.();
      onOpenChange(false);
    } finally {
      setSalvando(false);
    }
  };

  const tituloPonto = useMemo(() => {
    if (!ponto) return "";
    return `${String(ponto.sequencia).padStart(2, "0")} • ${ponto.rotulo}`;
  }, [ponto]);

  return (
    <Dialog open={open} onOpenChange={(abrir) => { if (!salvando) onOpenChange(abrir); }}>
      <DialogContent className="w-[96vw] max-w-[820px] max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b bg-gradient-to-r from-orange-50 via-white to-white px-6 py-4">
          <DialogTitle className="flex items-center gap-2 text-orange-800">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F97316] text-white shadow-sm">
              <Camera className="h-5 w-5" />
            </span>
            <span className="flex flex-col">
              <span className="text-base font-black">Anexar fotos / baixa manual</span>
              <span className="text-xs font-medium text-slate-500">{tituloPonto}</span>
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">
            Anexe fotos com legenda e registre os dados de recebimento manualmente para este ponto da OS.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-4">
          {carregando ? (
            <div className="flex items-center gap-2 py-8 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando evidências do ponto...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label>Destinatário</Label>
                  <Input value={destinatario} onChange={(e) => setDestinatario(e.target.value)} placeholder="Ex.: Maria Souza / Empresa X" />
                </div>
                <div className="space-y-1.5">
                  <Label>Recebedor / Portaria</Label>
                  <Input value={recebedor} onChange={(e) => setRecebedor(e.target.value)} placeholder="Ex.: João (Portaria)" />
                </div>
                <div className="space-y-1.5">
                  <Label>Documento (RG/CPF)</Label>
                  <Input value={documento} onChange={(e) => setDocumento(e.target.value)} placeholder="Ex.: 12.345.678-9" />
                </div>
                <div className="space-y-1.5">
                  <Label>Parentesco / Função</Label>
                  <Input value={parentesco} onChange={(e) => setParentesco(e.target.value)} placeholder="Ex.: Recebedor autorizado" />
                </div>
                <div className="space-y-1.5">
                  <Label>Data/Hora da baixa</Label>
                  <Input type="datetime-local" value={dataHoraBaixa} onChange={(e) => setDataHoraBaixa(e.target.value)} />
                </div>
                <div className="flex items-center gap-3 rounded-lg border bg-muted/30 px-3 py-2 md:mt-6">
                  <Switch checked={concluido} onCheckedChange={setConcluido} className="shrink-0" />
                  <div>
                    <Label className="text-sm">Marcar ponto como concluído manualmente</Label>
                    <p className="text-[11px] text-muted-foreground">Registra origem manual_tms e o usuário staff.</p>
                  </div>
                </div>
              </div>

              <div className="space-y-2 rounded-lg border border-dashed border-[#F97316]/50 bg-orange-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <ImagePlus className="h-4 w-4 text-[#F97316]" /> Fotos do ponto
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border bg-white px-3 py-2 text-xs font-bold text-[#EA580C] hover:bg-orange-50">
                    <Upload className="h-3.5 w-3.5" /> Selecionar imagens
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        adicionarArquivos(e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  JPG, PNG ou WEBP. Imagens acima de 2 MB são comprimidas automaticamente antes do upload.
                </p>

                {(fotosExistentes.length > 0 || novosArquivos.length > 0) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {fotosExistentes.map((foto) => (
                      <div key={foto.id} className="rounded-lg border bg-white p-2 space-y-2">
                        <div className="relative">
                          <img src={foto.url} alt={foto.legenda || "Foto manual"} className="h-32 w-full rounded object-cover bg-slate-100" />
                          <button
                            type="button"
                            onClick={() => removerExistente(foto)}
                            className="absolute top-1 right-1 rounded bg-white/90 p-1 text-red-600 shadow hover:bg-red-50"
                            title="Excluir foto manual"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <Input
                          value={foto.legenda}
                          onChange={(e) => atualizarLegendaExistente(foto.id, e.target.value)}
                          placeholder="Legenda da foto"
                          className="h-8 text-xs"
                        />
                        <div className="flex flex-wrap gap-1">
                          {LEGENDAS_RAPIDAS_PROTOCOLO.map((chip) => (
                            <button
                              key={`${foto.id}-${chip}`}
                              type="button"
                              onClick={() => atualizarLegendaExistente(foto.id, chip)}
                              className="rounded-full border px-2 py-0.5 text-[10px] text-slate-600 hover:border-[#F97316] hover:text-[#EA580C]"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                    {novosArquivos.map((novo) => (
                      <div key={novo.id} className="rounded-lg border bg-white p-2 space-y-2">
                        <div className="relative">
                          <img src={novo.previewUrl} alt={novo.file.name} className="h-32 w-full rounded object-cover bg-slate-100" />
                          <button
                            type="button"
                            onClick={() => removerNovo(novo.id)}
                            className="absolute top-1 right-1 rounded bg-white/90 p-1 text-red-600 shadow hover:bg-red-50"
                            title="Remover foto"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <Input
                          value={novo.legenda}
                          onChange={(e) => atualizarLegendaNovo(novo.id, e.target.value)}
                          placeholder="Legenda da foto (opcional)"
                          className="h-8 text-xs"
                        />
                        <div className="flex flex-wrap gap-1">
                          {LEGENDAS_RAPIDAS_PROTOCOLO.map((chip) => (
                            <button
                              key={`${novo.id}-${chip}`}
                              type="button"
                              onClick={() => atualizarLegendaNovo(novo.id, chip)}
                              className="rounded-full border px-2 py-0.5 text-[10px] text-slate-600 hover:border-[#F97316] hover:text-[#EA580C]"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <DialogFooter className="shrink-0 gap-2 border-t bg-white px-6 py-3">
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={salvando}>
            Cancelar
          </Button>
          <Button
            className="gap-1.5 bg-[#F97316] text-white hover:bg-[#EA580C]"
            onClick={() => void salvar()}
            disabled={salvando || carregando || !ponto}
          >
            {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {salvando ? "Salvando..." : "Salvar evidência"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
