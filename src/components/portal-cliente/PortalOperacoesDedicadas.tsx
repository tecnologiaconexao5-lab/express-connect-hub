import { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileText,
  Loader2,
  Truck,
  Calendar,
  MapPin,
  ExternalLink,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ClipboardCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/hooks/use-toast";
import {
  buscarEscalaCliente,
  type AlocacaoClienteResumo,
} from "@/services/portalCliente/portalClienteService";

interface Props {
  clienteId?: string;
  clienteNome?: string;
}

const STATUS_TONE: Record<string, string> = {
  concluida: "bg-emerald-100 text-emerald-700 border-emerald-200",
  concluido: "bg-emerald-100 text-emerald-700 border-emerald-200",
  finalizada: "bg-emerald-100 text-emerald-700 border-emerald-200",
  finalizado: "bg-emerald-100 text-emerald-700 border-emerald-200",
  em_rota: "bg-blue-100 text-blue-700 border-blue-200",
  operacao: "bg-blue-100 text-blue-700 border-blue-200",
  aceita: "bg-indigo-100 text-indigo-700 border-indigo-200",
  confirmado: "bg-indigo-100 text-indigo-700 border-indigo-200",
  aguardando_aceite: "bg-amber-100 text-amber-700 border-amber-200",
  planejada: "bg-slate-100 text-slate-600 border-slate-200",
  ocorrencia: "bg-rose-100 text-rose-700 border-rose-200",
  cancelada: "bg-slate-100 text-slate-500 border-slate-200",
};

const STATUS_LABEL: Record<string, string> = {
  concluida: "Concluída",
  concluido: "Concluída",
  finalizada: "Finalizada",
  finalizado: "Finalizada",
  em_rota: "Em rota",
  operacao: "Em operação",
  aceita: "Aceita",
  confirmado: "Confirmada",
  aguardando_aceite: "Aguardando aceite",
  planejada: "Planejada",
  ocorrencia: "Com ocorrência",
  cancelada: "Cancelada",
};

const FILTROS = [
  { id: "todas", label: "Todas" },
  { id: "concluidas", label: "Concluídas" },
  { id: "andamento", label: "Em andamento" },
];

function dataBR(v?: string | null): string {
  if (!v) return "—";
  const d = new Date(v.includes("T") ? v : `${v}T12:00:00`);
  if (isNaN(d.getTime())) return v;
  return d.toLocaleDateString("pt-BR");
}

export function PortalOperacoesDedicadas({ clienteId, clienteNome }: Props) {
  const { toast } = useToast();
  const [carregando, setCarregando] = useState(false);
  const [abrindoId, setAbrindoId] = useState<string | null>(null);
  const [operacoes, setOperacoes] = useState<AlocacaoClienteResumo[]>([]);
  const [filtro, setFiltro] = useState("todas");

  const carregar = useCallback(async () => {
    if (!clienteId) {
      setOperacoes([]);
      return;
    }
    setCarregando(true);
    try {
      const lista = await buscarEscalaCliente(clienteId, { periodo: "30dias" });
      // Rotinas dedicadas: sem registros técnicos de teste.
      const limpa = (lista || []).filter((a) => {
        const txt = `${a.origem} ${a.destino} ${a.motorista_nome} ${a.os_numero}`.toUpperCase();
        return !["M48_", "REC08 E2E"].some((p) => txt.includes(p));
      });
      setOperacoes(limpa);
    } catch (e) {
      console.error("[PortalOperacoesDedicadas] erro:", e);
      toast({
        title: "Não foi possível carregar as operações",
        description: "Tente novamente em instantes.",
        variant: "destructive",
      });
    } finally {
      setCarregando(false);
    }
  }, [clienteId, toast]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const filtradas = useMemo(() => {
    if (filtro === "todas") return operacoes;
    return operacoes.filter((a) => {
      const st = String(a.status || "").toLowerCase();
      const concluida = ["concluida", "concluido", "finalizada", "finalizado"].includes(st) || a.finalizada;
      if (filtro === "concluidas") return concluida;
      return !concluida && !["cancelada", "cancelado", "recusada"].includes(st);
    });
  }, [operacoes, filtro]);

  const abrirDossie = useCallback(
    async (alocacaoId: string) => {
      setAbrindoId(alocacaoId);
      try {
        const { data, error } = await supabase.rpc("f_gerar_token_acompanhamento_cliente", {
          p_alocacao_id: alocacaoId,
        });
        if (error) throw error;
        const token = typeof data === "string" ? data : "";
        if (!token) {
          toast({
            title: "Link indisponível",
            description: "Não foi possível gerar o link de acompanhamento para esta operação.",
            variant: "destructive",
          });
          return;
        }
        const url = `${window.location.origin}/acompanhamento-cliente/${token}`;
        window.open(url, "_blank", "noopener,noreferrer");
      } catch (e) {
        console.error("[PortalOperacoesDedicadas] token:", e);
        toast({
          title: "Erro ao abrir o Relatório Executivo da Operação",
          description: "Tente novamente em instantes.",
          variant: "destructive",
        });
      } finally {
        setAbrindoId(null);
      }
    },
    [toast],
  );

  const totalConcluidas = operacoes.filter(
    (a) => ["concluida", "concluido", "finalizada", "finalizado"].includes(String(a.status || "").toLowerCase()) || a.finalizada,
  ).length;

  return (
    <div className="space-y-4">
      {/* Cabeçalho executivo */}
      <div className="rounded-2xl bg-gradient-to-r from-[#2E1065] via-[#3B1E6D] to-[#4C1D95] text-white p-4 border-b-4 border-orange-500 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-white/15 p-2"><ClipboardCheck className="w-6 h-6 text-orange-300" /></div>
          <div>
            <h2 className="text-base font-black tracking-tight">Operações Dedicadas &amp; Rotinas</h2>
            <p className="text-[11px] text-white/80 font-semibold">
              {clienteNome || "Cliente"} · auditoria de execução das rotinas finalizadas
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge className="bg-white/15 text-white border-white/20 text-[10px] font-bold">{operacoes.length} operações</Badge>
          <Badge className="bg-emerald-500/90 text-white border-emerald-400/40 text-[10px] font-bold">{totalConcluidas} concluídas</Badge>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex items-center gap-1.5 flex-wrap">
        {FILTROS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFiltro(f.id)}
            className={`rounded-full border px-3 py-1 text-[11px] font-bold transition ${
              filtro === f.id
                ? "bg-[#3B1E6D] text-white border-[#3B1E6D]"
                : "bg-white text-slate-600 border-slate-200 hover:border-slate-300"
            }`}
          >
            {f.label}
          </button>
        ))}
        <button
          type="button"
          onClick={carregar}
          className="ml-auto inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-bold text-slate-600 hover:border-slate-300"
        >
          <Clock className="w-3 h-3" /> Atualizar
        </button>
      </div>

      {carregando ? (
        <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin" />
          <span className="text-xs font-semibold">Carregando operações dedicadas...</span>
        </div>
      ) : filtradas.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-10 text-center">
          <Truck className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-bold text-slate-600">Nenhuma operação dedicada encontrada</p>
          <p className="text-xs text-slate-400 mt-1">As rotinas aparecerão aqui assim que forem programadas/concluídas.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filtradas.map((a) => {
            const st = String(a.status || "").toLowerCase();
            const tone = STATUS_TONE[st] || "bg-slate-100 text-slate-600 border-slate-200";
            const label = STATUS_LABEL[st] || (st ? st.replace(/_/g, " ") : "—");
            const concluida = ["concluida", "concluido", "finalizada", "finalizado"].includes(st) || a.finalizada;
            return (
              <div key={a.id} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm hover:shadow-md transition">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[12px] font-black text-slate-800 flex items-center gap-1">
                        <FileText className="w-3.5 h-3.5 text-[#3B1E6D]" /> OS {a.os_numero || "—"}
                      </span>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${tone}`}>{label}</span>
                      {concluida && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />}
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1">
                      <Calendar className="w-3 h-3" /> {dataBR(a.data_escala)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    className="h-8 text-[11px] font-bold gap-1.5 bg-orange-500 hover:bg-orange-600 text-white shrink-0"
                    onClick={() => abrirDossie(a.id)}
                    disabled={abrindoId === a.id}
                  >
                    {abrindoId === a.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ExternalLink className="w-3.5 h-3.5" />}
                    Ver Relatório Executivo da Operação
                  </Button>
                </div>

                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                    <p className="text-[9px] font-black uppercase text-slate-400 flex items-center gap-1"><Truck className="w-3 h-3" /> Motorista / Veículo</p>
                    <p className="text-[11px] font-semibold text-slate-700 leading-tight">{a.motorista_nome || "—"}</p>
                    <p className="text-[10px] text-slate-500">{a.veiculo_tipo || "—"} · {a.veiculo_placa || "—"}</p>
                  </div>
                  <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                    <p className="text-[9px] font-black uppercase text-slate-400 flex items-center gap-1"><MapPin className="w-3 h-3" /> Rota</p>
                    <p className="text-[11px] text-slate-600 truncate" title={a.origem || undefined}>{a.origem || "—"}</p>
                    <p className="text-[10px] text-slate-500 truncate" title={a.destino || undefined}>→ {a.destino || "—"}</p>
                  </div>
                </div>

                <div className="mt-2 flex items-center justify-between text-[10px] font-semibold text-slate-400">
                  <span className="flex items-center gap-1"><Clock className="w-3 h-3" /> Janela: {a.janela_inicio || "—"} {a.janela_fim ? `– ${a.janela_fim}` : ""}</span>
                  {a.tem_pod ? (
                    <span className="flex items-center gap-1 text-emerald-600"><CheckCircle2 className="w-3 h-3" /> Comprovantes enviados</span>
                  ) : (
                    <span className="flex items-center gap-1 text-amber-600"><AlertTriangle className="w-3 h-3" /> Sem comprovantes</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default PortalOperacoesDedicadas;
