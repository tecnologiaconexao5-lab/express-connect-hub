import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Upload,
  Sparkles,
  FileSpreadsheet,
  Trash2,
  Plus,
  Loader2,
  Download,
  Route,
  Image as ImageIcon,
  ChevronUp,
  ChevronDown,
  Navigation,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  exportarRomaneioExcel,
  extrairRomaneioIA,
  autoRoteirizarParadas,
  calcularKmRetornoAteOrigem,
  arquivoSuportaLeituraLocal,
  baixarModeloRomaneio,
  paradaVazia,
  cabecalhoVazio,
  aceitaArquivo,
  type PontoOrigemRoteirizacao,
  type RomaneioCabecalho,
  type RomaneioExtraido,
  type RomaneioParada,
} from "@/services/operacao/romaneioImportService";
import { estimarTempoRotaMin, formatarTempoRotaMin } from "@/lib/rotaWhatsApp";

const TIMEOUT_EXTRACAO_MS = 15000;

export interface ImportadorRotaInteligenteProps {
  onAplicar: (dados: RomaneioExtraido) => void;
  valor?: RomaneioParada[];
  carregando?: boolean;
  onChangeParadas?: (paradas: RomaneioParada[]) => void;
  valorCabecalho?: RomaneioCabecalho;
  onChangeCabecalho?: (cabecalho: RomaneioCabecalho) => void;
  /** Origem do Cliente — ponto de partida da auto-roteirização (vizinho mais próximo). */
  origem?: PontoOrigemRoteirizacao | null;
  onKmTotalChange?: (km: number) => void;
  compacto?: boolean;
  titulo?: string;
  descricao?: string;
}

function money(v: number): string {
  return (Number.isFinite(v) ? v : 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const COLUNAS: Array<{ key: keyof RomaneioParada; label: string; type?: string; width?: string }> = [
  { key: "numero_nota", label: "NF", width: "w-24" },
  { key: "numero_pedido", label: "Pedido", width: "w-28" },
  { key: "destinatario", label: "Destinatário", width: "w-44" },
  { key: "endereco", label: "Endereço", width: "w-52" },
  { key: "numero", label: "Nº", width: "w-16" },
  { key: "bairro", label: "Bairro", width: "w-32" },
  { key: "cidade", label: "Cidade", width: "w-32" },
  { key: "uf", label: "UF", width: "w-14" },
  { key: "cep", label: "CEP", width: "w-24" },
  { key: "volumes", label: "Vol.", type: "number", width: "w-16" },
  { key: "peso_kg", label: "Peso", type: "number", width: "w-20" },
  { key: "valor_nf", label: "Vlr NF", type: "number", width: "w-24" },
  { key: "distancia_km", label: "KM", type: "number", width: "w-18" },
  { key: "frete_item", label: "Frete", type: "number", width: "w-24" },
];

export default function ImportadorRotaInteligente({
  onAplicar,
  valor,
  carregando = false,
  onChangeParadas,
  valorCabecalho,
  onChangeCabecalho,
  origem,
  onKmTotalChange,
  compacto = false,
  titulo = "Importar Romaneio / Rota (Foto, PDF ou Planilha)",
  descricao = "Envie a autorização de carregamento, romaneio ou planilha. A IA lê e monta a grade editável.",
}: ImportadorRotaInteligenteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [paradas, setParadas] = useState<RomaneioParada[]>(valor || []);
  const [cabecalho, setCabecalho] = useState<RomaneioCabecalho>(valorCabecalho || cabecalhoVazio());
  const [processando, setProcessando] = useState(false);
  const [mensagemProcessando, setMensagemProcessando] = useState("Lendo com IA...");
  const [arrastando, setArrastando] = useState(false);
  const [arquivosNomes, setArquivosNomes] = useState<string[]>([]);
  const [statusRoteirizacao, setStatusRoteirizacao] = useState<"roteirizada" | "manual">("manual");
  const [incluirRetornoCd, setIncluirRetornoCd] = useState(false);
  const [roteirizando, setRoteirizando] = useState(false);
  const ordemPlanilhaIdsRef = useRef<string[]>([]);
  const onKmTotalChangeRef = useRef(onKmTotalChange);
  onKmTotalChangeRef.current = onKmTotalChange;
  const ultimoKmSincronizadoRef = useRef<number | null>(null);
  const interagiuKmRef = useRef(false);

  useEffect(() => {
    if (valor) setParadas(valor);
  }, [valor]);

  useEffect(() => {
    if (valorCabecalho) setCabecalho(valorCabecalho);
  }, [valorCabecalho]);

  const aplicarParadas = (lista: RomaneioParada[]) => {
    setParadas(lista);
    onChangeParadas?.(lista);
  };

  const aplicarCabecalho = (c: RomaneioCabecalho) => {
    setCabecalho(c);
    onChangeCabecalho?.(c);
  };

  const totais = useMemo(() => {
    return paradas.reduce(
      (acc, p) => {
        acc.volumes += Number(p.volumes) || 0;
        acc.peso += Number(p.peso_kg) || 0;
        acc.valorNf += Number(p.valor_nf) || 0;
        acc.frete += Number(p.frete_item) || 0;
        acc.km += Number(p.distancia_km) || 0;
        return acc;
      },
      { volumes: 0, peso: 0, valorNf: 0, frete: 0, km: 0 },
    );
  }, [paradas]);

  const kmBaseRota = useMemo(() => {
    const doCabecalho = Number(cabecalho.km_total) || 0;
    if (doCabecalho > 0) return doCabecalho;
    return Math.round(totais.km * 10) / 10;
  }, [cabecalho.km_total, totais.km]);

  const kmRetornoCd = useMemo(
    () => (incluirRetornoCd ? calcularKmRetornoAteOrigem(paradas, origem || null) : 0),
    [incluirRetornoCd, paradas, origem],
  );
  const kmTotalEstimado = Math.round((kmBaseRota + kmRetornoCd) * 10) / 10;
  const tempoMedioRotaMin = estimarTempoRotaMin(kmTotalEstimado, paradas.length);

  // Sincroniza o KM Total Estimado com o campo KM TOTAL da alocação
  // (somente após interação do usuário/importação — não sobrescreve KM
  // existente apenas por abrir a alocação).
  useEffect(() => {
    const cb = onKmTotalChangeRef.current;
    if (!cb || !interagiuKmRef.current) return;
    if (ultimoKmSincronizadoRef.current === kmTotalEstimado) return;
    ultimoKmSincronizadoRef.current = kmTotalEstimado;
    cb(kmTotalEstimado);
  }, [kmTotalEstimado]);

  const reordenarParadas = (lista: RomaneioParada[]): RomaneioParada[] =>
    lista.map((p, idx) => ({ ...p, sequencia: idx + 1 }));

  const moverParaPosicao = (id: string, posicao: number) => {
    const atual = paradas.findIndex((p) => p.id === id);
    if (atual < 0) return;
    const destino = Math.max(0, Math.min(paradas.length - 1, posicao - 1));
    if (destino === atual) return;
    const lista = [...paradas];
    const [item] = lista.splice(atual, 1);
    lista.splice(destino, 0, item);
    aplicarParadas(reordenarParadas(lista));
    setStatusRoteirizacao("manual");
  };

  const moverPasso = (id: string, delta: number) => {
    const atual = paradas.findIndex((p) => p.id === id);
    if (atual < 0) return;
    moverParaPosicao(id, atual + 1 + delta);
  };

  const otimizarMenorRota = async () => {
    if (!paradas.length) {
      toast.warning("Adicione ou importe paradas antes de otimizar.");
      return;
    }
    setRoteirizando(true);
    try {
      const roteirizado = await autoRoteirizarParadas(paradas, origem, cabecalho);
      const cabecalhoAtualizado: RomaneioCabecalho = {
        ...cabecalho,
        km_total: roteirizado.kmTotal > 0 ? roteirizado.kmTotal : cabecalho.km_total,
      };
      aplicarParadas(reordenarParadas(roteirizado.paradas));
      aplicarCabecalho(cabecalhoAtualizado);
      setStatusRoteirizacao("roteirizada");
      interagiuKmRef.current = true;
      const totalEstimado = Math.round(
        ((roteirizado.kmTotal > 0 ? roteirizado.kmTotal : Number(cabecalho.km_total) || 0) +
          (incluirRetornoCd ? calcularKmRetornoAteOrigem(roteirizado.paradas, origem || null) : 0)) * 10,
      ) / 10;
      onKmTotalChange?.(totalEstimado);
      toast.success("Rota otimizada pelo menor caminho a partir da origem.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não foi possível otimizar a rota.");
    } finally {
      setRoteirizando(false);
    }
  };

  const manterOrdemPlanilha = () => {
    if (!paradas.length) {
      toast.warning("Adicione ou importe paradas antes de manter a ordem.");
      return;
    }
    const ordemOriginal = ordemPlanilhaIdsRef.current;
    let lista = [...paradas];
    if (ordemOriginal.length > 0) {
      const mapa = new Map(paradas.map((p) => [p.id, p]));
      const naOrdem = ordemOriginal
        .map((id) => mapa.get(id))
        .filter((p): p is RomaneioParada => Boolean(p));
      const extras = paradas.filter((p) => !ordemOriginal.includes(p.id));
      lista = [...naOrdem, ...extras];
    }
    aplicarParadas(reordenarParadas(lista));
    setStatusRoteirizacao("manual");
    toast.success("Ordem original da planilha mantida (sequência manual).");
  };

  const processarArquivos = async (files: File[]) => {
    if (!files.length) return;
    const leituraLocal = files.every((f) => arquivoSuportaLeituraLocal(f));
    setProcessando(true);
    setMensagemProcessando(leituraLocal ? "Lendo planilha localmente..." : "Lendo com IA...");
    setArquivosNomes(files.map((f) => f.name));

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_EXTRACAO_MS);
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      // Garante que o loading sempre encerra mesmo se a promise travar.
      const resultado = await Promise.race([
        extrairRomaneioIA(files, { signal: controller.signal, timeoutMs: TIMEOUT_EXTRACAO_MS }),
        new Promise<Awaited<ReturnType<typeof extrairRomaneioIA>>>((resolve) => {
          fallbackTimer = setTimeout(
            () =>
              resolve({
                ok: false,
                erro: "Tempo esgotado (15s) ao ler o arquivo. Tente novamente ou use planilha (XLSX/CSV).",
              }),
            TIMEOUT_EXTRACAO_MS + 250,
          );
        }),
      ]);
      clearTimeout(timeoutId);
      if (fallbackTimer) clearTimeout(fallbackTimer);

      if (!resultado.ok || !resultado.dados) {
        toast.error(resultado.erro || "Não foi possível ler o arquivo.");
        return;
      }
      const dados = resultado.dados;
      if (dados.paradas.length === 0) {
        toast.warning("Nenhuma parada legível encontrada. Adicione manualmente ou tente outro arquivo.");
        return;
      }

      // Guarda a ordem original da planilha para a opção "Manter Ordem da Planilha".
      ordemPlanilhaIdsRef.current = dados.paradas.map((p) => p.id);

      // Auto-roteirização imediata: geocodifica, ordena pelo vizinho mais próximo
      // a partir da Origem do Cliente e calcula o KM total da rota.
      setMensagemProcessando("Roteirizando paradas...");
      const roteirizado = await autoRoteirizarParadas(dados.paradas, origem, dados.cabecalho);
      const cabecalhoAtualizado: RomaneioCabecalho = {
        ...dados.cabecalho,
        km_total: roteirizado.kmTotal > 0 ? roteirizado.kmTotal : dados.cabecalho.km_total,
      };
      const dadosAtualizados: RomaneioExtraido = {
        ...dados,
        paradas: roteirizado.paradas,
        cabecalho: cabecalhoAtualizado,
      };

      aplicarParadas(dadosAtualizados.paradas);
      aplicarCabecalho(dadosAtualizados.cabecalho);
      setStatusRoteirizacao("roteirizada");
      interagiuKmRef.current = true;
      onKmTotalChange?.(dadosAtualizados.cabecalho.km_total);
      onAplicar(dadosAtualizados);

      const kmTxt = dadosAtualizados.cabecalho.km_total > 0
        ? ` · KM total ${dadosAtualizados.cabecalho.km_total.toFixed(1)} km`
        : "";
      const origemTxt = leituraLocal ? "da planilha local" : "pela IA";
      toast.success(
        `${dadosAtualizados.paradas.length} parada(s) lida(s) ${origemTxt}, rota ordenada e pronta${kmTxt}.`,
      );
    } catch (e) {
      const aborted = controller.signal.aborted;
      toast.error(
        aborted
          ? "Tempo esgotado (15s) ao ler o arquivo. Tente novamente ou use planilha (XLSX/CSV)."
          : e instanceof Error
            ? e.message
            : "Falha ao processar os arquivos.",
      );
    } finally {
      clearTimeout(timeoutId);
      if (fallbackTimer) clearTimeout(fallbackTimer);
      setProcessando(false);
      setMensagemProcessando("Lendo com IA...");
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const onSelecionarArquivos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const invalidos = files.filter((f) => !aceitaArquivo(f));
    if (invalidos.length) {
      toast.error(`Formato não suportado: ${invalidos.map((f) => f.name).join(", ")}`);
    }
    const validos = files.filter((f) => aceitaArquivo(f));
    if (validos.length) void processarArquivos(validos);
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setArrastando(false);
    const files = Array.from(e.dataTransfer.files || []).filter((f) => aceitaArquivo(f));
    if (files.length) void processarArquivos(files);
    else toast.error("Arraste uma foto, PDF, planilha ou DOCX válido.");
  };

  const atualizar = (id: string, key: keyof RomaneioParada, raw: string) => {
    const numericos: Array<keyof RomaneioParada> = ["volumes", "peso_kg", "valor_nf", "distancia_km", "frete_item", "sequencia"];
    const valorConvertido = numericos.includes(key) ? Number(raw) || 0 : raw;
    const lista = paradas.map((p) => (p.id === id ? { ...p, [key]: valorConvertido } : p));
    aplicarParadas(lista);
  };

  const atualizarCabecalho = (key: keyof RomaneioCabecalho, raw: string) => {
    const numericos: Array<keyof RomaneioCabecalho> = ["km_total", "valor_frete_cliente"];
    const valorConvertido = numericos.includes(key) ? Number(raw) || 0 : raw;
    if (key === "km_total") interagiuKmRef.current = true;
    aplicarCabecalho({ ...cabecalho, [key]: valorConvertido });
  };

  const adicionarLinha = () => {
    aplicarParadas([...paradas, paradaVazia(paradas.length + 1)]);
    setStatusRoteirizacao("manual");
  };

  const removerLinha = (id: string) => {
    aplicarParadas(paradas.filter((p) => p.id !== id).map((p, idx) => ({ ...p, sequencia: idx + 1 })));
    setStatusRoteirizacao("manual");
  };

  const exportar = () => {
    const lista = paradas.length > 0 ? paradas : (valor || []);
    if (!lista.length) {
      toast.warning("Nada para exportar.");
      return;
    }
    try {
      exportarRomaneioExcel(lista, cabecalho || valorCabecalho || cabecalhoVazio());
      toast.success("Planilha .xlsx gerada.");
    } catch (e) {
      console.error("[ImportadorRotaInteligente] Falha ao exportar planilha:", e);
      toast.error(e instanceof Error ? e.message : "Não foi possível gerar a planilha .xlsx.");
    }
  };

  return (
    <Card className="w-full border-dashed">
      <CardHeader className={compacto ? "pb-2" : undefined}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600" />
              {titulo}
            </CardTitle>
            <CardDescription className="text-xs">{descricao}</CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={baixarModeloRomaneio}>
              <Download className="w-3.5 h-3.5 mr-1" /> Modelo
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={exportar} disabled={!paradas.length}>
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Exportar Planilha
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div
          onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
          onDragLeave={() => setArrastando(false)}
          onDrop={onDrop}
          className={`relative rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
            arrastando ? "border-indigo-500 bg-indigo-50" : "border-slate-300 bg-slate-50"
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,.pdf,.xlsx,.xls,.csv,.tsv,.txt,.docx,image/*,application/pdf,text/csv,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            onChange={onSelecionarArquivos}
            disabled={processando}
          />
          <div className="flex flex-col items-center gap-1">
            {processando ? (
              <Loader2 className="w-10 h-10 text-indigo-500 animate-spin" />
            ) : (
              <div className="flex items-center gap-2 text-slate-500">
                <ImageIcon className="w-7 h-7" />
                <Upload className="w-7 h-7" />
                <FileSpreadsheet className="w-7 h-7" />
              </div>
            )}
            <p className="text-sm font-semibold text-slate-700">
              {processando ? mensagemProcessando : "Arraste aqui ou clique para enviar"}
            </p>
            <p className="text-[11px] text-slate-500">
              Foto/print (JPG, PNG, WEBP), PDF, planilha (XLSX, XLS, CSV, TSV), texto (TXT) ou Word (DOCX) · até 10 arquivos · 20 MB cada
            </p>
            {arquivosNomes.length > 0 && !processando && (
              <div className="mt-1 flex flex-wrap justify-center gap-1">
                {arquivosNomes.map((n) => (
                  <Badge key={n} variant="secondary" className="text-[10px]">{n}</Badge>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-slate-500">Romaneio / OC</label>
            <Input
              value={cabecalho.numero_romaneio}
              onChange={(e) => atualizarCabecalho("numero_romaneio", e.target.value)}
              placeholder="Ex.: OC-2026-001"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-slate-500">Data</label>
            <Input
              type="date"
              value={cabecalho.data}
              onChange={(e) => atualizarCabecalho("data", e.target.value)}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase text-slate-500">Veículo / Placa</label>
            <Input
              value={cabecalho.veiculo_placa}
              onChange={(e) => atualizarCabecalho("veiculo_placa", e.target.value)}
              placeholder="Ex.: Fiorino · ABC1D23"
              className="h-8 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-slate-500">KM total</label>
              <Input
                type="number"
                value={cabecalho.km_total}
                onChange={(e) => atualizarCabecalho("km_total", e.target.value)}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-emerald-600">Frete cliente (R$)</label>
              <Input
                type="number"
                value={cabecalho.valor_frete_cliente}
                onChange={(e) => atualizarCabecalho("valor_frete_cliente", e.target.value)}
                className="h-8 text-xs border-emerald-200"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-black uppercase tracking-wide text-slate-500">Roteirização:</span>
            <Badge
              className={
                statusRoteirizacao === "roteirizada"
                  ? "bg-emerald-100 text-emerald-800 border border-emerald-300"
                  : "bg-amber-100 text-amber-800 border border-amber-300"
              }
            >
              {statusRoteirizacao === "roteirizada" ? "Roteirizada" : "Sequência Manual (Não Roteirizada)"}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-[11px] border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50"
              onClick={() => void otimizarMenorRota()}
              disabled={roteirizando || paradas.length === 0}
            >
              {roteirizando ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Navigation className="w-3.5 h-3.5 mr-1" />}
              Otimizar Menor Rota
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-[11px]"
              onClick={manterOrdemPlanilha}
              disabled={paradas.length === 0}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
              Manter Ordem da Planilha
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className={`h-7 text-[11px] ${
                incluirRetornoCd
                  ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                  : "bg-white"
              }`}
              onClick={() => {
                interagiuKmRef.current = true;
                setIncluirRetornoCd((v) => !v);
              }}
              title="Somar no KM total o trajeto de volta da última parada até o CD/Origem"
            >
              <Undo2 className="w-3.5 h-3.5 mr-1" />
              Incluir Retorno ao CD{incluirRetornoCd ? " ✓" : ""}
              {incluirRetornoCd && kmRetornoCd > 0 ? ` (+${kmRetornoCd.toFixed(1)} km)` : ""}
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-[11px]">
            <thead className="bg-slate-100 text-slate-600">
              <tr>
                <th className="px-1 py-1 text-left">#</th>
                {COLUNAS.map((c) => (
                  <th key={c.key} className="px-1 py-1 text-left whitespace-nowrap">{c.label}</th>
                ))}
                <th className="px-1 py-1" />
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <tr>
                  <td colSpan={COLUNAS.length + 2} className="px-3 py-6 text-center text-slate-500">
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Carregando paradas salvas...
                    </span>
                  </td>
                </tr>
              ) : paradas.length === 0 ? (
                <tr>
                  <td colSpan={COLUNAS.length + 2} className="px-3 py-6 text-center text-slate-400">
                    Nenhuma parada. Importe um arquivo ou adicione linhas manualmente.
                  </td>
                </tr>
              ) : (
                paradas.map((p, idx) => (
                  <tr key={p.id} className="border-t hover:bg-slate-50">
                    <td className="px-1 py-1">
                      <div className="flex items-center gap-1">
                        <select
                          aria-label={`Posição da parada ${idx + 1}`}
                          value={idx + 1}
                          onChange={(e) => moverParaPosicao(p.id, Number(e.target.value))}
                          className="h-7 w-11 rounded border border-slate-200 bg-white px-1 text-[11px] font-bold text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                          title="Mover para posição"
                        >
                          {paradas.map((_, i) => (
                            <option key={i + 1} value={i + 1}>{i + 1}</option>
                          ))}
                        </select>
                        <div className="flex flex-col">
                          <button
                            type="button"
                            aria-label="Subir parada"
                            title="Subir"
                            className="flex h-3.5 w-4 items-center justify-center rounded text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-30"
                            disabled={idx === 0}
                            onClick={() => moverPasso(p.id, -1)}
                          >
                            <ChevronUp className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Descer parada"
                            title="Descer"
                            className="flex h-3.5 w-4 items-center justify-center rounded text-slate-500 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-30"
                            disabled={idx === paradas.length - 1}
                            onClick={() => moverPasso(p.id, 1)}
                          >
                            <ChevronDown className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </td>
                    {COLUNAS.map((c) => (
                      <td key={c.key} className="px-1 py-1">
                        <Input
                          type={c.type || "text"}
                          value={String(p[c.key] ?? "")}
                          onChange={(e) => atualizar(p.id, c.key, e.target.value)}
                          className={`h-7 px-1 py-0 text-[11px] ${c.width || ""}`}
                        />
                      </td>
                    ))}
                    <td className="px-1 py-1">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7 text-rose-500"
                        onClick={() => removerLinha(p.id)}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <Badge variant="outline">{paradas.length} parada(s)</Badge>
            <Badge variant="outline">{totais.volumes} vol.</Badge>
            <Badge variant="outline">{totais.peso.toFixed(1)} kg</Badge>
            <Badge variant="outline">NF R$ {money(totais.valorNf)}</Badge>
            <Badge variant="outline">Frete itens R$ {money(totais.frete)}</Badge>
            <Badge className="border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-50">
              KM Total Estimado: {kmTotalEstimado.toFixed(1)} km
            </Badge>
            <Badge
              className="border border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-50"
              title="Deslocamento estimado a ~30 km/h + 10 min por parada"
            >
              Tempo Médio de Rota: {paradas.length > 0 ? formatarTempoRotaMin(tempoMedioRotaMin) : "—"}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={adicionarLinha}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar linha
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              disabled={paradas.length === 0}
              onClick={() => {
                if (!paradas.length) {
                  toast.warning("Adicione ou importe paradas antes de aplicar.");
                  return;
                }
                onAplicar({
                  cabecalho,
                  paradas: reordenarParadas(paradas),
                  provider: "manual",
                  arquivos_processados: 0,
                  planilhas_processadas: 0,
                  gerado_em: new Date().toISOString(),
                });
                toast.success("Paradas aplicadas na rota/alocação.");
              }}
            >
              <Route className="w-3.5 h-3.5 mr-1" /> Aplicar Paradas na Rota / Alocação
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
