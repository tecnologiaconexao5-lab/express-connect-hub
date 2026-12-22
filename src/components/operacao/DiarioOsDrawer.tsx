import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clock,
  Copy,
  History,
  Loader2,
  Pin,
  PinOff,
  RefreshCw,
  Send,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { useRealtimeTabelas } from "@/hooks/useRealtimeTabelas";
import {
  CATEGORIAS_DIARIO_OS,
  FILTROS_DIARIO_OS,
  formatarDataHoraDiarioBR,
  alternarFixadaNotaDiarioOS,
  filtrarEventosDiario,
  listarDiarioOS,
  montarResumoEquipeDiario,
  obterNotasFixadasDiario,
  registrarNotaDiarioOS,
  type EventoDiarioOS,
  type FiltroDiarioOS,
} from "@/services/operacao/diarioOsService";
import { STATUS_GLOBAL_INFO, obterClasseBadgeGlobal } from "@/components/operacao/statusGlobal";
import { obterStatusGlobalOS } from "@/components/operacao/osTypes";

export interface DiarioOsAlvo {
  id: string;
  numero?: string | null;
  cliente?: string | null;
  status?: string | null;
  prestador?: string | null;
  placa?: string | null;
  telefone?: string | null;
  portadorExterno?: {
    nome?: string | null;
    placaMoto?: string | null;
    telefoneWhatsapp?: string | null;
  } | null;
}

interface DiarioOsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  os: DiarioOsAlvo | null;
  onAlterou?: () => void;
}

const PLACEHOLDER_NOTA =
  "Registre uma atualização para a equipe (ex.: motorista saiu, cliente mudou portaria, espera no local)...";

async function copiarTexto(texto: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(texto);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = texto;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      return true;
    } catch {
      return false;
    }
  }
}

export default function DiarioOsDrawer({
  open,
  onOpenChange,
  os,
  onAlterou,
}: DiarioOsDrawerProps) {
  const [eventos, setEventos] = useState<EventoDiarioOS[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [filtro, setFiltro] = useState<FiltroDiarioOS>("tudo");
  const [textoNota, setTextoNota] = useState("");
  const [categoria, setCategoria] = useState<string>("Atualização");
  const [fixarAviso, setFixarAviso] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [atualizandoId, setAtualizandoId] = useState<string | null>(null);
  const seqRef = useRef(0);

  const osId = os?.id || "";

  const carregar = useCallback(
    async (silencioso = false) => {
      if (!osId) {
        setEventos([]);
        return;
      }
      const seq = ++seqRef.current;
      if (!silencioso) setCarregando(true);
      try {
        const lista = await listarDiarioOS(osId);
        if (seq !== seqRef.current) return;
        setEventos(lista);
      } catch (e) {
        console.warn("[DiarioOsDrawer] Falha ao carregar diário:", e);
      } finally {
        if (seq === seqRef.current && !silencioso) setCarregando(false);
      }
    },
    [osId],
  );

  useEffect(() => {
    if (!open || !osId) return;
    setFiltro("tudo");
    setTextoNota("");
    setCategoria("Atualização");
    setFixarAviso(false);
    void carregar();
  }, [open, osId, carregar]);

  useRealtimeTabelas({
    canal: `diario-os-${osId || "none"}`,
    tabelas: osId
      ? [
          { table: "os_historico", filter: `os_id=eq.${osId}` },
          { table: "eventos_oficiais", filter: `entity_id=eq.${osId}` },
          { table: "ordens_servico", filter: `id=eq.${osId}` },
        ]
      : [],
    onChange: () => carregar(true),
    intervaloPollingMs: 15000,
    enabled: open && Boolean(osId),
  });

  const fixadas = useMemo(() => obterNotasFixadasDiario(eventos), [eventos]);
  const eventosFiltrados = useMemo(
    () => filtrarEventosDiario(eventos, filtro),
    [eventos, filtro],
  );

  const salvarNota = async () => {
    if (!osId || enviando) return;
    const conteudo = textoNota.trim();
    if (!conteudo) {
      toast.error("Escreva uma atualização antes de registrar.");
      return;
    }
    setEnviando(true);
    try {
      const res = await registrarNotaDiarioOS({
        osId,
        texto: conteudo,
        categoria,
        fixada: fixarAviso,
      });
      if (!res.ok) {
        toast.error(res.erro || "Não foi possível registrar a nota.");
        return;
      }
      setTextoNota("");
      setFixarAviso(false);
      toast.success("Atualização registrada no Diário da OS.");
      await carregar(true);
      onAlterou?.();
    } finally {
      setEnviando(false);
    }
  };

  const alternarFixada = async (nota: EventoDiarioOS) => {
    if (!osId || !nota.id.startsWith("manual:")) return;
    const idReal = nota.id.replace(/^manual:/, "");
    setAtualizandoId(nota.id);
    try {
      const res = await alternarFixadaNotaDiarioOS({
        id: idReal,
        osId,
        fixada: !nota.fixada,
      });
      if (!res.ok) {
        toast.error(res.erro || "Não foi possível atualizar a fixação.");
        return;
      }
      toast.success(res.fixada ? "Nota fixada no topo." : "Nota desafixada.");
      await carregar(true);
      onAlterou?.();
    } finally {
      setAtualizandoId(null);
    }
  };

  const copiarNota = async (nota: EventoDiarioOS) => {
    const ok = await copiarTexto(nota.texto || "");
    if (ok) toast.success("Nota copiada.");
    else toast.error("Não foi possível copiar a nota.");
  };

  const copiarResumoEquipe = async () => {
    if (!os) return;
    const resumo = montarResumoEquipeDiario({
      numeroOs: os.numero,
      cliente: os.cliente,
      status: os.status,
      notas: eventos,
    });
    const ok = await copiarTexto(resumo);
    if (ok) toast.success("Resumo da equipe copiado!");
    else toast.error("Não foi possível copiar o resumo.");
  };

  const externo = os?.portadorExterno;
  const nomeMotorista = externo?.nome || os?.prestador || "";
  const placaMotorista = externo?.placaMoto || os?.placa || "";
  const statusLabel = os?.status
    ? STATUS_GLOBAL_INFO[obterStatusGlobalOS(os.status)]?.label || os.status
    : "—";

  const renderNotaManual = (nota: EventoDiarioOS) => {
    const autor = nota.autor || "Equipe";
    return (
      <div
        key={nota.id}
        className={`rounded-xl border bg-white p-3 shadow-sm space-y-2 ${
          nota.fixada ? "border-amber-300 ring-1 ring-amber-100" : "border-slate-200"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#3B1E6D] text-[10px] font-bold text-white">
              {autor.slice(0, 1).toUpperCase()}
            </span>
            <span className="truncate text-xs font-bold text-slate-800">{autor}</span>
            <span className="text-[10px] text-muted-foreground">{formatarDataHoraDiarioBR(nota.createdAt)}</span>
          </div>
          <div className="flex items-center gap-1">
            {nota.fixada && (
              <Badge className="gap-1 border border-amber-200 bg-amber-50 text-[9px] font-bold text-amber-700">
                <Pin className="h-2.5 w-2.5" /> Fixada
              </Badge>
            )}
            <Badge variant="outline" className="text-[9px] font-bold">
              {nota.categoria || "Atualização"}
            </Badge>
          </div>
        </div>
        <p className="whitespace-pre-wrap break-words text-sm text-slate-700">{nota.texto}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-7 gap-1 text-[10px] font-bold"
            onClick={() => void alternarFixada(nota)}
            disabled={atualizandoId === nota.id}
          >
            {atualizandoId === nota.id ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : nota.fixada ? (
              <PinOff className="h-3 w-3" />
            ) : (
              <Pin className="h-3 w-3" />
            )}
            {nota.fixada ? "Desafixar" : "Fixar"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 gap-1 text-[10px] font-bold text-slate-600"
            onClick={() => void copiarNota(nota)}
          >
            <Copy className="h-3 w-3" /> Copiar nota
          </Button>
        </div>
      </div>
    );
  };

  const renderEventoAutomatico = (ev: EventoDiarioOS) => (
    <div
      key={ev.id}
      className="rounded-lg border border-slate-200/80 bg-slate-50/60 px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <History className="h-3 w-3 text-slate-400 shrink-0" />
        <span className="text-xs font-semibold text-slate-600">{ev.titulo}</span>
        <span className="text-[10px] text-slate-400">{formatarDataHoraDiarioBR(ev.createdAt)}</span>
      </div>
      {ev.texto && ev.texto !== ev.titulo && (
        <p className="mt-0.5 text-[11px] text-slate-500 whitespace-pre-wrap break-words">{ev.texto}</p>
      )}
      {ev.autor && (
        <p className="mt-0.5 text-[9px] uppercase tracking-wide text-slate-400">Origem: {ev.autor}</p>
      )}
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-xl p-0 flex flex-col gap-0 overflow-hidden"
      >
        <SheetHeader className="shrink-0 border-b bg-gradient-to-r from-orange-50 via-white to-white px-5 py-4 pr-12 space-y-1">
          <SheetTitle className="flex flex-wrap items-center gap-2 text-sm font-black text-slate-800">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#3B1E6D] text-white">
              <History className="h-4 w-4" />
            </span>
            Diário da OS — {os?.numero || "OS"}
            {os?.status && (
              <Badge className={`${obterClasseBadgeGlobal(os.status, "preenchido")} text-[9px]`}>
                {statusLabel}
              </Badge>
            )}
          </SheetTitle>
          <SheetDescription asChild>
            <div className="space-y-1 text-[11px] text-muted-foreground">
              <p className="font-semibold text-slate-600">{os?.cliente || "Cliente não informado"}</p>
              {(nomeMotorista || placaMotorista) && (
                <p>
                  Motorista: <span className="font-semibold text-slate-700">{nomeMotorista || "—"}</span>
                  {placaMotorista ? ` · Placa: ${placaMotorista}` : ""}
                </p>
              )}
              <p className="text-[10px] text-slate-400">Notas internas da equipe — não saem em PDF/Protocolo/WhatsApp do cliente.</p>
            </div>
          </SheetDescription>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-[11px] font-bold"
              onClick={() => void copiarResumoEquipe()}
            >
              <Copy className="h-3.5 w-3.5" /> Copiar resumo p/ equipe
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-8 gap-1.5 text-[11px] font-bold text-slate-600"
              onClick={() => void carregar(true)}
              title="Atualizar diário"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${carregando ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </SheetHeader>

        {fixadas.length > 0 && (
          <div className="shrink-0 border-b border-amber-200 bg-amber-50/70 px-5 py-3 space-y-2">
            <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wide text-amber-800">
              <Pin className="h-3 w-3" /> Notas fixadas — passagem de turno
            </p>
            <div className="max-h-40 space-y-2 overflow-y-auto pr-1">
              {fixadas.map((nota) => (
                <div key={`fix-${nota.id}`} className="rounded-lg border border-amber-200 bg-white p-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-amber-900">
                    <Badge variant="outline" className="text-[9px] font-bold border-amber-300 text-amber-800">
                      {nota.categoria || "Atualização"}
                    </Badge>
                    <span className="font-bold">{nota.autor || "Equipe"}</span>
                    <span className="text-amber-700">{formatarDataHoraDiarioBR(nota.createdAt)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap break-words text-xs text-slate-700">{nota.texto}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="shrink-0 border-b px-5 py-2">
          <div className="flex flex-wrap gap-1.5">
            {FILTROS_DIARIO_OS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => setFiltro(f.value)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-bold transition ${
                  filtro === f.value
                    ? "border-[#3B1E6D] bg-[#3B1E6D] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3 space-y-2.5 bg-slate-50/30">
          {carregando && eventos.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando diário...
            </div>
          ) : eventosFiltrados.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white/60 p-6 text-center text-xs text-muted-foreground">
              Nenhum registro para este filtro.
            </div>
          ) : (
            eventosFiltrados.map((ev) =>
              ev.tipo === "manual" ? renderNotaManual(ev) : renderEventoAutomatico(ev),
            )
          )}
        </div>

        <div className="shrink-0 border-t bg-white px-5 py-3 space-y-2.5">
          <Textarea
            value={textoNota}
            onChange={(e) => setTextoNota(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void salvarNota();
              }
            }}
            placeholder={PLACEHOLDER_NOTA}
            rows={3}
            className="text-sm resize-none"
            disabled={enviando}
          />
          <div className="flex flex-wrap gap-1.5">
            {CATEGORIAS_DIARIO_OS.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoria(cat)}
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold transition ${
                  categoria === cat
                    ? "border-orange-400 bg-orange-50 text-orange-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-[11px] font-semibold text-slate-600 cursor-pointer">
              <Switch checked={fixarAviso} onCheckedChange={setFixarAviso} />
              Fixar aviso no topo
            </label>
            <Button
              type="button"
              size="sm"
              className="h-8 gap-1.5 bg-[#3B1E6D] text-white hover:bg-[#2E1065]"
              onClick={() => void salvarNota()}
              disabled={enviando || !textoNota.trim()}
            >
              {enviando ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Registrar
            </Button>
          </div>
          <p className="text-[10px] text-muted-foreground">
            Ctrl + Enter para registrar · autor e data/hora são capturados automaticamente (UTC no banco, BRT na tela).
          </p>
        </div>
      </SheetContent>
    </Sheet>
  );
}

export function DiarioOsAlvoDeOrdem(os: {
  id?: string;
  numero?: string | null;
  cliente?: string | null;
  status?: string | null;
  prestador?: string | null;
  veiculoPlaca?: string | null;
  carga?: { portadorExterno?: DiarioOsAlvo["portadorExterno"] } | null;
} | null | undefined): DiarioOsAlvo | null {
  if (!os?.id) return null;
  return {
    id: os.id,
    numero: os.numero || null,
    cliente: os.cliente || null,
    status: os.status || null,
    prestador: os.prestador || null,
    placa: os.veiculoPlaca || null,
    portadorExterno: os.carga?.portadorExterno || null,
  };
}
