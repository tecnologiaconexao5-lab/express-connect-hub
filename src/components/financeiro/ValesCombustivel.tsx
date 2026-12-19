import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Clock, CreditCard, RefreshCw, Search, X } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  type PostoConveniadoRow,
  type ValeCombustivelRow,
  VALE_COMBUSTIVEL_STATUS,
  enderecoPosto,
  filtrarVales,
  nomePosto,
  statusEfetivoVale,
} from "@/helpers/valeCombustivelHelper";

const sb = supabase as any;

const STATUS_CLASS: Record<string, string> = {
  SOLICITADO: "bg-amber-100 text-amber-800 border-amber-200",
  AUTORIZADO: "bg-emerald-100 text-emerald-800 border-emerald-200",
  UTILIZADO: "bg-blue-100 text-blue-800 border-blue-200",
  RECUSADO: "bg-red-100 text-red-800 border-red-200",
  EXPIRADO: "bg-slate-200 text-slate-700 border-slate-300",
  CANCELADO: "bg-slate-100 text-slate-500 border-slate-200",
};

function fmtMoeda(v: number | null | undefined): string {
  return (Number(v) || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function fmtDataHora(value?: string | null): string {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function toDatetimeLocal(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function ValesCombustivel() {
  const [vales, setVales] = useState<ValeCombustivelRow[]>([]);
  const [postos, setPostos] = useState<PostoConveniadoRow[]>([]);
  const [postosMap, setPostosMap] = useState<Record<string, PostoConveniadoRow>>({});
  const [prestadorNomes, setPrestadorNomes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("todos");
  const [busca, setBusca] = useState("");

  const [aprovando, setAprovando] = useState<ValeCombustivelRow | null>(null);
  const [aprovarValor, setAprovarValor] = useState("");
  const [aprovarPostoId, setAprovarPostoId] = useState("");
  const [aprovarValidade, setAprovarValidade] = useState("");
  const [salvando, setSalvando] = useState(false);

  const [recusando, setRecusando] = useState<ValeCombustivelRow | null>(null);
  const [motivoRecusa, setMotivoRecusa] = useState("");

  const [utilizando, setUtilizando] = useState<ValeCombustivelRow | null>(null);
  const [gerarFinanceiroPagar, setGerarFinanceiroPagar] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: valesData, error } = await sb
        .from("vales_combustivel")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;

      const rows = (valesData || []) as ValeCombustivelRow[];
      const pids = Array.from(new Set(rows.map((r) => r.prestador_id).filter(Boolean)));
      const fids = Array.from(new Set(rows.map((r) => r.fornecedor_posto_id).filter(Boolean)));

      const [pRes, fRes, postosRes] = await Promise.all([
        pids.length
          ? sb.from("prestadores").select("id,nome_completo").in("id", pids)
          : Promise.resolve({ data: [], error: null }),
        fids.length
          ? sb
              .from("fornecedores")
              .select(
                "id,razao_social,nome_fantasia,bandeira,logradouro,numero,bairro,cidade,uf,combustiveis_aceitos,posto_conveniado,status",
              )
              .in("id", fids)
          : Promise.resolve({ data: [], error: null }),
        sb
          .from("fornecedores")
          .select(
            "id,razao_social,nome_fantasia,bandeira,logradouro,numero,bairro,cidade,uf,combustiveis_aceitos,posto_conveniado,status",
          )
          .eq("posto_conveniado", true)
          .eq("status", "ativo")
          .order("razao_social"),
      ]);

      const mapP: Record<string, string> = {};
      for (const p of (pRes.data || []) as any[]) {
        mapP[p.id] = p.nome_completo || "Prestador";
      }
      const mapF: Record<string, PostoConveniadoRow> = {};
      for (const f of (fRes.data || []) as PostoConveniadoRow[]) {
        mapF[f.id] = f;
      }

      setPrestadorNomes(mapP);
      setPostosMap(mapF);
      setPostos(((postosRes.data || []) as PostoConveniadoRow[]));
      setVales(rows);
    } catch (err: any) {
      toast.error(`Erro ao carregar Vales-Combustível: ${err?.message || err}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const filtrados = useMemo(
    () =>
      filtrarVales(vales, {
        status: statusFilter,
        busca,
        prestadorNome: (id) => prestadorNomes[id] || "",
      }),
    [vales, statusFilter, busca, prestadorNomes],
  );

  const pendentes = useMemo(
    () => vales.filter((v) => statusEfetivoVale(v) === "SOLICITADO").length,
    [vales],
  );

  const chamarRpc = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw new Error(error.message || `Erro ao executar ${fn}`);
    const r = Array.isArray(data) ? data[0] : data;
    if (!r?.sucesso) throw new Error(r?.mensagem || "Operação não autorizada");
    return r;
  };

  const abrirAprovar = (v: ValeCombustivelRow) => {
    const validade = new Date();
    validade.setDate(validade.getDate() + 7);
    setAprovando(v);
    setAprovarValor(String(v.valor_solicitado ?? ""));
    setAprovarPostoId(v.fornecedor_posto_id || "");
    setAprovarValidade(toDatetimeLocal(validade));
  };

  const confirmarAprovar = async () => {
    if (!aprovando) return;
    const valor = Number(String(aprovarValor).replace(",", "."));
    if (!Number.isFinite(valor) || valor <= 0) {
      toast.error("Informe um valor aprovado válido.");
      return;
    }
    if (!aprovarPostoId) {
      toast.error("Selecione o posto conveniado.");
      return;
    }
    if (!aprovarValidade) {
      toast.error("Defina a validade do voucher.");
      return;
    }
    setSalvando(true);
    try {
      const r = await chamarRpc("f_vale_combustivel_aprovar", {
        p_vale_id: aprovando.id,
        p_valor_aprovado: valor,
        p_fornecedor_posto_id: aprovarPostoId,
        p_valido_ate: new Date(aprovarValidade).toISOString(),
      });
      toast.success(`Vale aprovado: ${r.codigo || ""}`);
      setAprovando(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err?.message || "Erro ao aprovar vale.");
    } finally {
      setSalvando(false);
    }
  };

  const abrirRecusar = (v: ValeCombustivelRow) => {
    setRecusando(v);
    setMotivoRecusa("");
  };

  const confirmarRecusar = async () => {
    if (!recusando) return;
    if (!motivoRecusa.trim()) {
      toast.error("Informe o motivo da recusa.");
      return;
    }
    setSalvando(true);
    try {
      await chamarRpc("f_vale_combustivel_recusar", {
        p_vale_id: recusando.id,
        p_motivo: motivoRecusa.trim(),
      });
      toast.success("Vale recusado.");
      setRecusando(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err?.message || "Erro ao recusar vale.");
    } finally {
      setSalvando(false);
    }
  };

  const abrirUtilizar = (v: ValeCombustivelRow) => {
    setUtilizando(v);
    setGerarFinanceiroPagar(false);
  };

  const confirmarUtilizar = async () => {
    if (!utilizando) return;
    setSalvando(true);
    try {
      await chamarRpc("f_vale_combustivel_utilizar", {
        p_vale_id: utilizando.id,
        p_gerar_financeiro_pagar: gerarFinanceiroPagar,
      });
      toast.success(
        gerarFinanceiroPagar
          ? "Vale marcado como UTILIZADO e conta a pagar gerada ao posto."
          : "Vale marcado como UTILIZADO.",
      );
      setUtilizando(null);
      await fetchData();
    } catch (err: any) {
      toast.error(err?.message || "Erro ao marcar vale como utilizado.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <CreditCard className="w-5 h-5 text-primary" /> Vales-Combustível
          </h2>
          <p className="text-sm text-muted-foreground">
            Solicitações do App dos prestadores em postos conveniados. {pendentes} aguardando aprovação.
          </p>
        </div>
        <Button variant="outline" onClick={fetchData} disabled={loading}>
          <RefreshCw className={`w-4 h-4 mr-2 ${loading ? "animate-spin" : ""}`} /> Atualizar
        </Button>
      </div>

      <Card>
        <CardContent className="p-4 flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-muted-foreground" />
            <Input
              className="pl-9"
              placeholder="Buscar por código, prestador ou combustível..."
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
            />
          </div>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-full sm:w-56">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="todos">Todos os status</SelectItem>
              {VALE_COMBUSTIVEL_STATUS.map((s) => (
                <SelectItem key={s} value={s}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="py-3">
          <CardTitle className="text-sm">Fila / Histórico de Vales</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Vale</TableHead>
                <TableHead>Prestador</TableHead>
                <TableHead>Combustível</TableHead>
                <TableHead>Posto</TableHead>
                <TableHead>Solicitado</TableHead>
                <TableHead>Aprovado</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    Carregando vales...
                  </TableCell>
                </TableRow>
              ) : filtrados.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    Nenhum vale-combustível encontrado.
                  </TableCell>
                </TableRow>
              ) : (
                filtrados.map((v) => {
                  const efetivo = statusEfetivoVale(v);
                  const posto = postosMap[v.fornecedor_posto_id];
                  return (
                    <TableRow key={v.id}>
                      <TableCell>
                        <div className="font-mono text-xs font-bold">{v.codigo || "Aguardando aprovação"}</div>
                        <div className="text-[10px] text-muted-foreground">
                          KM {Number(v.km_atual || 0).toLocaleString("pt-BR")}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm">
                        {prestadorNomes[v.prestador_id] || v.prestador_id.slice(0, 8)}
                      </TableCell>
                      <TableCell className="text-sm">{v.tipo_combustivel}</TableCell>
                      <TableCell className="text-sm">
                        <div>{nomePosto(posto)}</div>
                        {posto && <div className="text-[10px] text-muted-foreground">{enderecoPosto(posto)}</div>}
                      </TableCell>
                      <TableCell className="text-sm">{fmtMoeda(v.valor_solicitado)}</TableCell>
                      <TableCell className="text-sm">
                        {v.valor_aprovado != null ? fmtMoeda(v.valor_aprovado) : "-"}
                        {v.valido_ate && (
                          <div className="text-[10px] text-muted-foreground">Validade: {fmtDataHora(v.valido_ate)}</div>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATUS_CLASS[efetivo] || ""}>
                          {efetivo}
                        </Badge>
                        {efetivo === "RECUSADO" && v.motivo_recusa && (
                          <div className="text-[10px] text-red-600 mt-1 max-w-[160px]">{v.motivo_recusa}</div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          {efetivo === "SOLICITADO" && (
                            <>
                              <Button size="sm" onClick={() => abrirAprovar(v)} className="bg-emerald-600 hover:bg-emerald-700">
                                <Check className="w-3.5 h-3.5 mr-1" /> Aprovar
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => abrirRecusar(v)}>
                                <X className="w-3.5 h-3.5 mr-1" /> Recusar
                              </Button>
                            </>
                          )}
                          {efetivo === "AUTORIZADO" && (
                            <Button size="sm" variant="outline" onClick={() => abrirUtilizar(v)}>
                              <Clock className="w-3.5 h-3.5 mr-1" /> Marcar utilizado
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Aprovar */}
      <Dialog open={!!aprovando} onOpenChange={(open) => !open && setAprovando(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Aprovar Vale-Combustível</DialogTitle>
            <DialogDescription>
              Ajuste o valor, confirme o posto conveniado e defina a validade do voucher.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <Label>Valor aprovado (R$)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                value={aprovarValor}
                onChange={(e) => setAprovarValor(e.target.value)}
              />
            </div>
            <div>
              <Label>Posto conveniado</Label>
              <Select value={aprovarPostoId} onValueChange={setAprovarPostoId}>
                <SelectTrigger>
                  <SelectValue placeholder="Selecione o posto" />
                </SelectTrigger>
                <SelectContent>
                  {postos.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {nomePosto(p)} {p.bandeira ? `(${p.bandeira})` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Validade</Label>
              <Input
                type="datetime-local"
                value={aprovarValidade}
                onChange={(e) => setAprovarValidade(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAprovando(null)} disabled={salvando}>
              Cancelar
            </Button>
            <Button onClick={confirmarAprovar} disabled={salvando} className="bg-emerald-600 hover:bg-emerald-700">
              <Check className="w-4 h-4 mr-1" /> Aprovar e gerar voucher
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Recusar */}
      <Dialog open={!!recusando} onOpenChange={(open) => !open && setRecusando(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Recusar Vale-Combustível</DialogTitle>
            <DialogDescription>O motivo é obrigatório e aparecerá no App do prestador.</DialogDescription>
          </DialogHeader>
          <div>
            <Label>Motivo da recusa *</Label>
            <Textarea
              rows={3}
              value={motivoRecusa}
              onChange={(e) => setMotivoRecusa(e.target.value)}
              placeholder="Ex: posto sem convênio para o combustível solicitado."
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRecusando(null)} disabled={salvando}>
              Cancelar
            </Button>
            <Button variant="destructive" onClick={confirmarRecusar} disabled={salvando}>
              <X className="w-4 h-4 mr-1" /> Confirmar recusa
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Marcar utilizado */}
      <Dialog open={!!utilizando} onOpenChange={(open) => !open && setUtilizando(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Marcar vale como UTILIZADO</DialogTitle>
            <DialogDescription>
              Confirme o abastecimento no posto conveniado. A geração da conta a pagar é opcional e explícita.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-start gap-2 text-sm cursor-pointer rounded-md border p-3">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={gerarFinanceiroPagar}
              onChange={(e) => setGerarFinanceiroPagar(e.target.checked)}
            />
            <span>
              Gerar conta a pagar em <strong>financeiro_pagar</strong> contra o posto conveniado
              <span className="block text-xs text-muted-foreground mt-1">
                Não altera nem duplica pagamentos_prestadores. Sem marcar, apenas registra a utilização.
              </span>
            </span>
          </label>
          {!gerarFinanceiroPagar && (
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <AlertTriangle className="w-3.5 h-3.5" /> Nenhum lançamento financeiro será criado.
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setUtilizando(null)} disabled={salvando}>
              Cancelar
            </Button>
            <Button onClick={confirmarUtilizar} disabled={salvando}>
              <Check className="w-4 h-4 mr-1" /> Confirmar utilização
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
