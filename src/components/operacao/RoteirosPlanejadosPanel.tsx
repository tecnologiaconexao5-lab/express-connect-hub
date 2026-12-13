import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Route, Send, Trash2, RefreshCw, Loader2, MapPin } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { supabase } from "@/lib/supabase";
import { despacharRotaParaApp } from "@/services/roteirizacaoDespachoService";
import { mapearParadasParaPedidos, type RomaneioParada } from "@/services/operacao/romaneioImportService";
import {
  listarRoteirosPlanejados,
  excluirRoteiroPlanejado,
  salvarRoteiroDaAlocacao,
  type OrigemCliente,
  type RoteiroPlanejado,
} from "@/services/operacao/programacaoOperacionalService";
import type { TipoVeiculo } from "@/types/roteirizacao";

const TIPOS_VEICULO: TipoVeiculo[] = [
  "Moto", "Fiorino", "HR_Bongo", "Van_VUC",
  "Caminhao_34", "Caminhao_Toco", "Caminhao_Truck", "Carreta",
];

function mapearTipoVeiculo(v: string | null | undefined): TipoVeiculo {
  if (!v) return "Van_VUC";
  const encontrado = TIPOS_VEICULO.find((t) => t.toLowerCase() === String(v).toLowerCase());
  return encontrado || "Van_VUC";
}

export default function RoteirosPlanejadosPanel({ onChange }: { onChange?: () => void }) {
  const [roteiros, setRoteiros] = useState<RoteiroPlanejado[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [prestadores, setPrestadores] = useState<Array<{ id: string; nome_completo: string }>>([]);
  const [prestadorPorRoteiro, setPrestadorPorRoteiro] = useState<Record<string, string>>({});
  const [despachando, setDespachando] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const lista = await listarRoteirosPlanejados();
      setRoteiros(lista);
      const map: Record<string, string> = {};
      for (const r of lista) if (r.prestador_id) map[r.id] = r.prestador_id;
      setPrestadorPorRoteiro((prev) => ({ ...map, ...prev }));
    } finally {
      setCarregando(false);
    }
  }, []);

  useEffect(() => {
    void carregar();
    (async () => {
      const { data } = await supabase
        .from("prestadores")
        .select("id, nome_completo")
        .order("nome_completo", { ascending: true })
        .limit(500);
      setPrestadores((data || []) as Array<{ id: string; nome_completo: string }>);
    })();
  }, [carregar]);

  const despachar = async (r: RoteiroPlanejado) => {
    const prestadorId = r.prestador_id || prestadorPorRoteiro[r.id] || "";
    if (!prestadorId) {
      toast.error("Selecione o prestador/motorista no card antes de despachar.");
      return;
    }
    const paradas = (Array.isArray(r.paradas) ? r.paradas : []) as RomaneioParada[];
    if (paradas.length === 0) {
      toast.error("Este roteiro não possui paradas.");
      return;
    }
    setDespachando(r.id);
    try {
      const pedidos = mapearParadasParaPedidos(paradas, {
        numero_romaneio: r.romaneio_cliente || "",
        data: r.data_roteiro || "",
        veiculo_placa: r.placa || "",
        km_total: r.distancia_km || 0,
        valor_frete_cliente: r.valor_cliente || 0,
      });
      const resultado = await despacharRotaParaApp({
        pedidos,
        prestadorId,
        placa: r.placa || null,
        tipoVeiculo: mapearTipoVeiculo(r.veiculo_tipo),
        regiao: null,
        distanciaKm: r.distancia_km || 0,
        dataRota: r.data_roteiro || undefined,
        rotaNome: r.nome,
        origem: (r.origem || null) as OrigemCliente | null,
        valorPrestador: r.valor_prestador || 0,
        tipoOperacao: "roteiro_ecommerce",
      });

      await salvarRoteiroDaAlocacao({
        alocacaoId: resultado.alocacaoId,
        osId: resultado.osId,
        clienteId: r.cliente_id,
        prestadorId,
        paradas,
        origem: (r.origem || null) as OrigemCliente | null,
        romaneio: r.romaneio_cliente,
        modalidade: "roteiro_ecommerce",
        valorCliente: r.valor_cliente,
        valorPrestador: r.valor_prestador,
        roteiroPlanejadoId: r.id,
        notificarMotorista: true,
      });

      toast.success("Roteiro enviado para a Programação Operacional e para o App do motorista!");
      await carregar();
      onChange?.();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao despachar o roteiro.");
    } finally {
      setDespachando(null);
    }
  };

  const excluir = async (r: RoteiroPlanejado) => {
    const ok = await excluirRoteiroPlanejado(r.id);
    if (ok) {
      toast.success("Roteiro excluído.");
      setRoteiros((prev) => prev.filter((x) => x.id !== r.id));
    } else {
      toast.error("Não foi possível excluir o roteiro.");
    }
  };

  return (
    <Card className="w-full">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <Route className="w-4 h-4 text-indigo-600" /> Roteiros Salvos & Despacho
            </CardTitle>
            <CardDescription className="text-xs">
              Roteiros persistidos no banco. Envie direto para a Programação Operacional e para o App.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={() => void carregar()} disabled={carregando}>
            {carregando ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 mr-1" />}
            Atualizar
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {carregando ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            <Loader2 className="w-5 h-5 mx-auto mb-2 animate-spin" /> Carregando roteiros...
          </div>
        ) : roteiros.length === 0 ? (
          <div className="py-8 text-center text-sm text-muted-foreground">
            <MapPin className="w-6 h-6 mx-auto mb-2 text-slate-300" />
            Nenhum roteiro salvo ainda. Gere e salve um roteiro no Passo 2 para vê-lo aqui.
          </div>
        ) : (
          roteiros.map((r) => {
            const prestadorId = r.prestador_id || prestadorPorRoteiro[r.id] || "";
            const totalParadas = r.total_paradas || (Array.isArray(r.paradas) ? r.paradas.length : 0);
            return (
              <div key={r.id} className="rounded-xl border bg-white p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-bold text-slate-800">{r.nome}</p>
                      <Badge variant="outline" className="text-[10px] uppercase">{r.status}</Badge>
                      <Badge variant="secondary" className="text-[10px]">{totalParadas} parada(s)</Badge>
                      {r.romaneio_cliente && (
                        <Badge variant="outline" className="text-[10px]">Romaneio {r.romaneio_cliente}</Badge>
                      )}
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {r.data_roteiro || "—"} · {r.veiculo_tipo || "veículo?"} · {r.placa || "sem placa"} ·{" "}
                      {Number(r.distancia_km || 0).toFixed(1)} km · Cliente R$ {Number(r.valor_cliente || 0).toFixed(2)} · Prestador R$ {Number(r.valor_prestador || 0).toFixed(2)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-rose-500" onClick={() => void excluir(r)}>
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <div className="w-64">
                    <Select
                      value={prestadorId || undefined}
                      onValueChange={(v) => setPrestadorPorRoteiro((prev) => ({ ...prev, [r.id]: v }))}
                    >
                      <SelectTrigger className="h-8 text-xs">
                        <SelectValue placeholder="Selecionar prestador/motorista" />
                      </SelectTrigger>
                      <SelectContent>
                        {prestadores.map((p) => (
                          <SelectItem key={p.id} value={p.id}>{p.nome_completo}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    size="sm"
                    className="bg-indigo-600 hover:bg-indigo-700 text-white"
                    disabled={despachando === r.id}
                    onClick={() => void despachar(r)}
                  >
                    {despachando === r.id ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5 mr-1" />
                    )}
                    Enviar para Programação Operacional & App
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </CardContent>
    </Card>
  );
}
