import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  Save,
  Upload,
  X,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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
import {
  TIPOS_FOTO_EVIDENCIA_MANUAL,
  extrairImagensDeClipboard,
  extensaoDeMime,
  fotoTemIdentificacao,
  normalizarArquivoColado,
  type ClipboardDataLike,
} from "@/lib/fotosEvidenciaManual";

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
  tipoFoto: string;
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

interface ClipboardReadItemLike {
  types?: string[];
  getType?: (tipo: string) => Promise<Blob>;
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
  const [colando, setColando] = useState(false);
  const [arrastando, setArrastando] = useState(false);

  const [destinatario, setDestinatario] = useState("");
  const [recebedor, setRecebedor] = useState("");
  const [documento, setDocumento] = useState("");
  const [parentesco, setParentesco] = useState("");
  const [dataHoraBaixa, setDataHoraBaixa] = useState("");
  const [concluido, setConcluido] = useState(false);
  const [fotosExistentes, setFotosExistentes] = useState<FotoEvidenciaManual[]>([]);
  const [fotosRemovidas, setFotosRemovidas] = useState<FotoEvidenciaManual[]>([]);
  const [novosArquivos, setNovosArquivos] = useState<NovoArquivo[]>([]);
  const [erroIdentificacaoIds, setErroIdentificacaoIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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
    setErroIdentificacaoIds({});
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
    setErroIdentificacaoIds({});
    setArrastando(false);
  }, [open, limparNovosPreviews]);

  const adicionarArquivos = useCallback(
    (files: FileList | File[] | null, origem: "input" | "clipboard" | "drop" = "input") => {
      if (!files) return;
      const lista = Array.from(files);
      const aceitos: NovoArquivo[] = [];
      lista.forEach((original, idx) => {
        const file =
          origem === "clipboard" || !original.name || !/\.[a-z0-9]{2,5}$/i.test(original.name)
            ? normalizarArquivoColado(original, idx)
            : original;
        const erro = validarArquivoImagem(file);
        if (erro) {
          toast.error(`${file.name || "Imagem"}: ${erro}`);
          return;
        }
        aceitos.push({
          id: `novo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          file,
          previewUrl: URL.createObjectURL(file),
          legenda: "",
          tipoFoto: "",
        });
      });
      if (aceitos.length > 0) {
        setNovosArquivos((prev) => [...prev, ...aceitos]);
        if (origem === "clipboard") {
          toast.success(`${aceitos.length} imagem(ns) colada(s). Informe o tipo ou a legenda de cada foto.`);
        }
      }
    },
    [],
  );

  const tratarPaste = useCallback(
    (e: { clipboardData: ClipboardDataLike | null; preventDefault: () => void }): boolean => {
      const arquivos = extrairImagensDeClipboard(e.clipboardData);
      if (arquivos.length === 0) return false;
      e.preventDefault();
      adicionarArquivos(arquivos, "clipboard");
      return true;
    },
    [adicionarArquivos],
  );

  // Escuta global de Ctrl+V enquanto a modal estiver aberta (evita precisar de foco).
  useEffect(() => {
    if (!open) return;
    const onWindowPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return;
      tratarPaste(event);
    };
    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [open, tratarPaste]);

  const colarImagemClipboard = useCallback(async () => {
    setColando(true);
    try {
      const clipboard = (navigator as Navigator & {
        clipboard?: { read?: () => Promise<ClipboardReadItemLike[]> };
      }).clipboard;
      if (!clipboard || typeof clipboard.read !== "function") {
        toast.error(
          "Seu navegador não permitiu ler a área de transferência. Use Ctrl+V ou clique em Selecionar imagens.",
        );
        return;
      }
      const itens = await clipboard.read();
      const arquivos: File[] = [];
      for (const item of itens || []) {
        const tipo = (item.types || []).find((t) => String(t).toLowerCase().startsWith("image/"));
        if (!tipo || typeof item.getType !== "function") continue;
        const blob = await item.getType(tipo);
        const ext = extensaoDeMime(tipo);
        arquivos.push(new File([blob], `colada-${Date.now()}-${arquivos.length}.${ext}`, { type: tipo }));
      }
      if (arquivos.length === 0) {
        toast.info("Nenhuma imagem encontrada na área de transferência.");
        return;
      }
      adicionarArquivos(arquivos, "clipboard");
    } catch {
      toast.error(
        "Não foi possível acessar a área de transferência. Use Ctrl+V (colar) ou clique em Selecionar imagens.",
      );
    } finally {
      setColando(false);
    }
  }, [adicionarArquivos]);

  const limparErroId = (id: string) => {
    setErroIdentificacaoIds((prev) => {
      if (!prev[id]) return prev;
      const copia = { ...prev };
      delete copia[id];
      return copia;
    });
  };

  const atualizarLegendaNovo = (id: string, legenda: string) => {
    setNovosArquivos((prev) => prev.map((n) => (n.id === id ? { ...n, legenda } : n)));
    limparErroId(id);
  };

  const atualizarTipoNovo = (id: string, tipoFoto: string) => {
    setNovosArquivos((prev) => prev.map((n) => (n.id === id ? { ...n, tipoFoto } : n)));
    limparErroId(id);
  };

  const removerNovo = (id: string) => {
    setNovosArquivos((prev) => {
      const alvo = prev.find((n) => n.id === id);
      if (alvo) URL.revokeObjectURL(alvo.previewUrl);
      return prev.filter((n) => n.id !== id);
    });
    limparErroId(id);
  };

  const atualizarLegendaExistente = (id: string, legenda: string) => {
    setFotosExistentes((prev) => prev.map((f) => (f.id === id ? { ...f, legenda } : f)));
    limparErroId(id);
  };

  const atualizarTipoExistente = (id: string, tipoFoto: string) => {
    setFotosExistentes((prev) => prev.map((f) => (f.id === id ? { ...f, tipo_foto: tipoFoto } : f)));
    limparErroId(id);
  };

  const removerExistente = (foto: FotoEvidenciaManual) => {
    setFotosExistentes((prev) => prev.filter((f) => f.id !== foto.id));
    setFotosRemovidas((prev) => [...prev, foto]);
    limparErroId(foto.id);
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

    // Regra por foto: tipo/etapa OU legenda/escrita é obrigatório. Destaca apenas
    // os cards pendentes sem apagar as demais fotos nem os campos da baixa.
    const faltantes = [
      ...fotosExistentes
        .filter((f) => !fotoTemIdentificacao({ tipo_foto: f.tipo_foto, legenda: f.legenda }))
        .map((f) => f.id),
      ...novosArquivos
        .filter((n) => !fotoTemIdentificacao({ tipo_foto: n.tipoFoto, legenda: n.legenda }))
        .map((n) => n.id),
    ];
    if (faltantes.length > 0) {
      setErroIdentificacaoIds(Object.fromEntries(faltantes.map((id) => [id, true])));
      toast.error(
        "Identifique cada foto: selecione o tipo/etapa ou escreva uma legenda. Os demais campos foram preservados.",
      );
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
          tipoFoto: novo.tipoFoto.trim() || null,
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
      <DialogContent
        className="w-[96vw] max-w-[820px] max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0"
        onPaste={(e) => {
          if (tratarPaste(e)) e.stopPropagation();
        }}
      >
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

              <div
                className={`space-y-2 rounded-lg border border-dashed p-4 transition-colors ${
                  arrastando
                    ? "border-[#F97316] bg-orange-100/70"
                    : "border-[#F97316]/50 bg-orange-50/40"
                }`}
                onPaste={(e) => {
                  if (tratarPaste(e)) e.stopPropagation();
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setArrastando(true);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) setArrastando(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setArrastando(false);
                  if (e.dataTransfer?.files?.length) adicionarArquivos(e.dataTransfer.files, "drop");
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                    <ImagePlus className="h-4 w-4 text-[#F97316]" /> Fotos do ponto
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 border-[#F97316]/50 bg-white text-xs font-bold text-[#EA580C] hover:bg-orange-50"
                      onClick={() => void colarImagemClipboard()}
                      disabled={colando || salvando}
                      title="Colar imagem da área de transferência (Ctrl+V)"
                    >
                      {colando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ClipboardPaste className="h-3.5 w-3.5" />}
                      Colar imagem
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={salvando}
                    >
                      <Upload className="h-3.5 w-3.5" /> Selecionar imagens
                    </Button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        adicionarArquivos(e.target.files, "input");
                        e.target.value = "";
                      }}
                    />
                  </div>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Cole uma foto com Ctrl+V (ex.: direto do WhatsApp), arraste aqui ou clique em Selecionar imagens.
                  JPG, PNG ou WEBP. Imagens acima de 2 MB são comprimidas automaticamente antes do upload.
                </p>

                {(fotosExistentes.length > 0 || novosArquivos.length > 0) && (
                  <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                    {fotosExistentes.map((foto) => {
                      const invalida = Boolean(erroIdentificacaoIds[foto.id]);
                      return (
                        <div
                          key={foto.id}
                          data-foto-id={foto.id}
                          className={`rounded-lg border bg-white p-2 space-y-2 ${invalida ? "border-red-400 ring-2 ring-red-100" : "border-slate-200"}`}
                        >
                          <div className="flex gap-2">
                            <div className="relative shrink-0">
                              <img src={foto.url} alt={foto.legenda || "Foto manual"} className="h-20 w-24 rounded object-cover bg-slate-100" />
                              <button
                                type="button"
                                onClick={() => removerExistente(foto)}
                                className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-1 text-red-600 shadow border hover:bg-red-50"
                                title="Excluir foto manual"
                                aria-label="Excluir foto manual"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <Select
                                value={String(foto.tipo_foto || "").trim() || undefined}
                                onValueChange={(v) => atualizarTipoExistente(foto.id, v)}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="Tipo / etapa da foto" />
                                </SelectTrigger>
                                <SelectContent>
                                  {TIPOS_FOTO_EVIDENCIA_MANUAL.map((tipo) => (
                                    <SelectItem key={tipo} value={tipo}>{tipo}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Input
                                value={foto.legenda}
                                onChange={(e) => atualizarLegendaExistente(foto.id, e.target.value)}
                                placeholder="Legenda / escrita (ex.: Lais Simões - Recepção)"
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>
                          {invalida && (
                            <p className="text-[10px] font-semibold text-red-600">
                              Selecione o tipo/etapa ou escreva uma legenda para esta foto.
                            </p>
                          )}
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
                      );
                    })}
                    {novosArquivos.map((novo) => {
                      const invalida = Boolean(erroIdentificacaoIds[novo.id]);
                      return (
                        <div
                          key={novo.id}
                          data-foto-id={novo.id}
                          className={`rounded-lg border bg-white p-2 space-y-2 ${invalida ? "border-red-400 ring-2 ring-red-100" : "border-slate-200"}`}
                        >
                          <div className="flex gap-2">
                            <div className="relative shrink-0">
                              <img src={novo.previewUrl} alt={novo.file.name} className="h-20 w-24 rounded object-cover bg-slate-100" />
                              <button
                                type="button"
                                onClick={() => removerNovo(novo.id)}
                                className="absolute -right-1.5 -top-1.5 rounded-full bg-white p-1 text-red-600 shadow border hover:bg-red-50"
                                title="Remover foto"
                                aria-label="Remover foto"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <Select
                                value={novo.tipoFoto || undefined}
                                onValueChange={(v) => atualizarTipoNovo(novo.id, v)}
                              >
                                <SelectTrigger className="h-8 text-xs">
                                  <SelectValue placeholder="Tipo / etapa da foto" />
                                </SelectTrigger>
                                <SelectContent>
                                  {TIPOS_FOTO_EVIDENCIA_MANUAL.map((tipo) => (
                                    <SelectItem key={tipo} value={tipo}>{tipo}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <Input
                                value={novo.legenda}
                                onChange={(e) => atualizarLegendaNovo(novo.id, e.target.value)}
                                placeholder="Legenda / escrita (ex.: Número 880)"
                                className="h-8 text-xs"
                              />
                            </div>
                          </div>
                          {invalida && (
                            <p className="text-[10px] font-semibold text-red-600">
                              Selecione o tipo/etapa ou escreva uma legenda para esta foto.
                            </p>
                          )}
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
                      );
                    })}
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
