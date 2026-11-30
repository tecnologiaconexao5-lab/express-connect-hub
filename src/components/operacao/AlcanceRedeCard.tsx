// ============================================================
// ETAPA-4A — Card "Alcance na Rede de Oportunidades"
// Lista quem recebeu / visualizou / demonstrou interesse / aceitou
// a OS publicada na Rede. Reutilizado na OS e no Drawer da Torre.
// ============================================================
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  Network,
  RefreshCw,
  ThumbsUp,
  Users,
  type LucideIcon,
} from "lucide-react";
import {
  buscarAlcanceRede,
  type AlcanceRede,
  type AlcanceStatus,
} from "@/services/operacao/redePrestadoresService";

interface AlcanceRedeCardProps {
  osId?: string | null;
  className?: string;
}

const STATUS_INFO: Record<AlcanceStatus, { label: string; className: string; icon: LucideIcon }> = {
  notificado: { label: "Notificado", className: "bg-slate-100 text-slate-700 border-slate-200", icon: Clock },
  visualizou: { label: "Visualizou", className: "bg-blue-100 text-blue-700 border-blue-200", icon: Eye },
  interessado: {
    label: "Demonstrou interesse",
    className: "bg-purple-100 text-purple-700 border-purple-200",
    icon: ThumbsUp,
  },
  aceitou: { label: "Aceitou", className: "bg-emerald-100 text-emerald-700 border-emerald-200", icon: CheckCircle2 },
};

function formatarDataHora(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

export function AlcanceRedeCard({ osId, className }: AlcanceRedeCardProps) {
  const [alcance, setAlcance] = useState<AlcanceRede | null>(null);
  const [carregando, setCarregando] = useState(false);

  const carregar = useCallback(async () => {
    if (!osId) {
      setAlcance(null);
      return;
    }
    setCarregando(true);
    try {
      const dados = await buscarAlcanceRede(osId);
      setAlcance(dados);
    } catch (err) {
      console.warn("[AlcanceRedeCard] Falha ao carregar alcance:", err);
      setAlcance(null);
    } finally {
      setCarregando(false);
    }
  }, [osId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  // Só aparece quando a OS está publicada na Rede (oportunidade existente).
  if (!alcance) return null;

  return (
    <div className={`rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-3 ${className || ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-bold uppercase text-indigo-800 flex items-center gap-2">
          <Network className="w-4 h-4" /> Alcance na Rede de Oportunidades
        </h4>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 text-[11px] text-indigo-700 hover:bg-indigo-100"
          onClick={() => void carregar()}
          disabled={carregando}
        >
          {carregando ? (
            <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
          ) : (
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
          )}
          Atualizar alcance
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 text-[10px] font-semibold">
        <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-indigo-700 border border-indigo-100">
          <Users className="w-3 h-3" /> {alcance.total_elegiveis} elegível(is)
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-blue-700 border border-blue-100">
          <Eye className="w-3 h-3" /> {alcance.visualizados} visualizou(aram)
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-white px-2 py-1 text-purple-700 border border-purple-100">
          <ThumbsUp className="w-3 h-3" /> {alcance.interessados} interessado(s)
        </span>
      </div>

      {alcance.prestadores.length === 0 ? (
        <p className="flex items-center gap-1 text-xs text-indigo-600 italic">
          <AlertCircle className="w-3.5 h-3.5" /> Nenhum prestador compatível no momento.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-64 overflow-y-auto">
          {alcance.prestadores.map((p) => {
            const info = STATUS_INFO[p.status];
            const Icone = info.icon;
            return (
              <div
                key={p.prestador_id}
                className="flex items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-white px-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${p.online ? "bg-emerald-500" : "bg-slate-300"}`}
                      title={p.online ? "Prestador ativo/online" : "Prestador offline"}
                    />
                    <span className="truncate text-xs font-semibold text-slate-800">{p.nome_completo}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-muted-foreground">
                    {p.veiculo || "Veículo não informado"}
                    {p.placa ? ` • ${p.placa}` : ""}
                    {" · "}
                    {p.online ? "Online" : "Offline"}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Badge variant="outline" className={`gap-1 text-[9px] h-5 ${info.className}`}>
                    <Icone className="w-3 h-3" /> {info.label}
                  </Badge>
                  <span className="text-[9px] text-muted-foreground">{formatarDataHora(p.em)}</span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default AlcanceRedeCard;
