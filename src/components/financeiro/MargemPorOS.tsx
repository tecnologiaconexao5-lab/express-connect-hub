import { useState, useEffect, useCallback, useMemo } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { usePermissaoFinanceira } from "@/hooks/usePermissaoFinanceira";
import { MargemGate } from "@/components/auth/MargemGate";
import {
  DollarSign, TrendingUp, TrendingDown, Percent, FileText,
  RefreshCw, SlidersHorizontal, Printer, Eye, AlertTriangle
} from "lucide-react";
import { toast } from "sonner";
import { gerarPDFProfissional } from "@/utils/pdfGenerator";
import {
  carregarMargensCanonicas,
  calcularIndicadoresMargemCanonica,
  type LinhaMargemCanonica,
} from "@/services/financeiro/margemCanonicaService";

// ============================================================================
// PROMPT 2 — Margem por OS/ALOCAÇÃO unificada (motor canônico Prompt 1).
//   Receita Real       = composição canônica CLIENTE (base + KM + adicionais − descontos)
//   Custo Real         = composição canônica PRESTADOR (base + adicionais/KM)
//   Impostos/Deduções  = imposto_valor + seguro_valor explícitos (se existirem)
//   Margem Líquida     = Receita − Custo Prestador − Deduções
// ============================================================================

const fmtBRL = (v: number) => (v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const fmtPct = (v: number) => `${(v || 0).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
const fmtData = (d?: string | null) => d ? new Date(d + "T12:00:00").toLocaleDateString("pt-BR") : "-";

export default function MargemPorOS({ ano }: { ano?: number }) {
  const { podeVerMargem } = usePermissaoFinanceira();
  const [linhas, setLinhas] = useState<LinhaMargemCanonica[]>([]);
  const [loading, setLoading] = useState(false);
  const [showFiltros, setShowFiltros] = useState(false);
  const [detalhe, setDetalhe] = useState<LinhaMargemCanonica | null>(null);
  const [filtros, setFiltros] = useState({
    dataInicial: "",
    dataFinal: "",
    cliente: "todos",
    prestador: "todos",
    busca: "",
    margem: "todas",
  });

  const carregarDados = useCallback(async () => {
    setLoading(true);
    try {
      const dados = await carregarMargensCanonicas(ano);
      setLinhas(dados);
    } catch (err: unknown) {
      console.error("Erro carregar margem canônica:", err);
      toast.error("Erro ao carregar dados");
      setLinhas([]);
    } finally {
      setLoading(false);
    }
  }, [ano]);

  useEffect(() => {
    carregarDados();
  }, [carregarDados]);

  const clientes = useMemo(
    () => Array.from(new Set(linhas.map((l) => l.tomador).filter((c) => c && c !== "—"))),
    [linhas]
  );
  const prestadores = useMemo(
    () => Array.from(new Set(linhas.map((l) => l.prestador).filter((p) => p && p !== "—"))),
    [linhas]
  );

  const filtradas = useMemo(() => {
    return linhas.filter((l) => {
      if (filtros.dataInicial && (!l.data || l.data < filtros.dataInicial)) return false;
      if (filtros.dataFinal && (!l.data || l.data > filtros.dataFinal)) return false;
      if (filtros.cliente !== "todos" && l.tomador !== filtros.cliente) return false;
      if (filtros.prestador !== "todos" && l.prestador !== filtros.prestador) return false;
      if (filtros.margem === "positiva" && l.margemLiquida < 0) return false;
      if (filtros.margem === "negativa" && l.margemLiquida >= 0) return false;
      if (filtros.busca) {
        const b = filtros.busca.toLowerCase();
        const alvo = `${l.osNumero} ${l.codigoAlocacao || ""} ${l.tomador} ${l.prestador}`.toLowerCase();
        if (!alvo.includes(b)) return false;
      }
      return true;
    });
  }, [linhas, filtros]);

  const indicadores = useMemo(() => calcularIndicadoresMargemCanonica(filtradas), [filtradas]);

  const setFiltro = (k: keyof typeof filtros, v: string) => setFiltros((p) => ({ ...p, [k]: v }));

  const exportarCSV = () => {
    if (filtradas.length === 0) { toast.error("Sem dados para exportar"); return; }
    const headers = ["OS/ALOC", "Data", "Tomador", "Prestador", "Receita", "Custo Prestador", "Impostos/Deduções", "Margem Líquida", "%"];
    const rows = filtradas.map((l) => [
      l.osNumero,
      l.data || "-",
      l.tomador,
      l.prestador,
      l.receita.toFixed(2),
      l.custoPrestador.toFixed(2),
      l.impostosDeducoes.toFixed(2),
      l.margemLiquida.toFixed(2),
      `${l.percentualMargem.toFixed(2)}%`,
    ]);
    const csv = [headers.join(";"), ...rows.map((r) => r.join(";"))].join("\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `margem_por_os_${ano ?? new Date().getFullYear()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
    toast.success(`${filtradas.length} registros exportados`);
  };

  const exportarPDF = () => {
    if (filtradas.length === 0) { toast.error("Sem dados para exportar"); return; }
    gerarPDFProfissional({
      titulo: "Relatório de Margem por OS",
      subtitulo: "Motor canônico (centavos) — alocacoes_escala + composicao_financeira_os",
      orientacao: "landscape",
      colunas: ["OS/ALOC", "Data", "Tomador", "Prestador", "Receita", "Custo", "Deduções", "Margem", "%"],
      linhas: filtradas.map((l) => [
        l.osNumero,
        fmtData(l.data),
        l.tomador,
        l.prestador,
        l.receita.toFixed(2),
        l.custoPrestador.toFixed(2),
        l.impostosDeducoes.toFixed(2),
        l.margemLiquida.toFixed(2),
        `${l.percentualMargem.toFixed(2)}%`,
      ]),
      totais: [
        { label: "Receita Total:", valor: fmtBRL(indicadores.receitaTotal) },
        { label: "Custo Total:", valor: fmtBRL(indicadores.custoTotal) },
        { label: "Deduções:", valor: fmtBRL(indicadores.deducoesTotal) },
        { label: "Margem Total:", valor: fmtBRL(indicadores.margemTotal) },
        { label: "Margem Média:", valor: fmtPct(indicadores.margemMediaPct) },
      ],
    });
    toast.success("PDF gerado com sucesso");
  };

  const getMargemBadge = (pct: number) => {
    if (pct < 0) return "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300";
    if (pct < 8) return "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300";
    return "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300";
  };

  const filtrosAtivosCount = [
    filtros.dataInicial, filtros.dataFinal,
    filtros.cliente !== "todos" ? filtros.cliente : "",
    filtros.prestador !== "todos" ? filtros.prestador : "",
    filtros.busca,
    filtros.margem !== "todas" ? filtros.margem : "",
  ].filter(Boolean).length;

  const KPIS = [
    { label: "Receita Total", value: fmtBRL(indicadores.receitaTotal), icon: DollarSign, accent: "bg-emerald-500", color: "text-emerald-500" },
    { label: "Custo Prestador", value: fmtBRL(indicadores.custoTotal), icon: TrendingDown, accent: "bg-rose-500", color: "text-rose-500" },
    { label: "Impostos/Deduções", value: fmtBRL(indicadores.deducoesTotal), icon: Percent, accent: "bg-amber-500", color: "text-amber-500" },
    { label: "Margem Líquida Total", value: fmtBRL(indicadores.margemTotal), icon: TrendingUp, accent: (indicadores.margemTotal ?? 0) >= 0 ? "bg-indigo-500" : "bg-red-500", color: (indicadores.margemTotal ?? 0) >= 0 ? "text-indigo-500" : "text-red-500" },
    { label: "Margem Média %", value: fmtPct(indicadores.margemMediaPct), icon: Percent, accent: (indicadores.margemMediaPct ?? 0) >= 0 ? "bg-green-500" : "bg-red-500", color: (indicadores.margemMediaPct ?? 0) >= 0 ? "text-green-500" : "text-red-500" },
    { label: "OS/ALOC (negativas)", value: `${indicadores.quantidade} (${indicadores.osNegativas})`, icon: FileText, accent: "bg-blue-500", color: "text-blue-500" },
  ];

  if (!podeVerMargem) {
    return <MargemGate titulo="Margem por OS" />;
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-primary" />
            Margem por OS / ALOC
          </h2>
          <p className="text-sm text-muted-foreground">
            Rentabilidade real por operação — motor canônico em centavos (cliente × prestador × deduções){ano ? ` · Ano ${ano}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={carregarDados} disabled={loading} className="gap-1.5">
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} /> Atualizar
          </Button>
          <Button variant="outline" size="sm" className={`gap-1.5 relative ${filtrosAtivosCount > 0 ? "border-primary text-primary" : ""}`} onClick={() => setShowFiltros(v => !v)}>
            <SlidersHorizontal className="w-4 h-4" /> Filtros
            {filtrosAtivosCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-primary rounded-full text-[9px] text-primary-foreground flex items-center justify-center font-bold">{filtrosAtivosCount}</span>
            )}
          </Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={exportarCSV}><FileText className="w-4 h-4" /> CSV</Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={exportarPDF}><FileText className="w-4 h-4" /> PDF</Button>
          <Button variant="outline" size="sm" className="gap-1.5" onClick={() => window.print()}><Printer className="w-4 h-4" /> Imprimir</Button>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {KPIS.map(k => (
          <Card key={k.label} className="relative overflow-hidden bg-card border-border shadow-sm">
            <div className={`absolute top-0 left-0 right-0 h-0.5 ${k.accent}`} />
            <CardContent className="p-3">
              <p className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider leading-tight">{k.label}</p>
              <p className={`text-base font-extrabold mt-1 ${k.color} leading-tight`}>{k.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {showFiltros && (
        <Card className="bg-muted/30 border-border">
          <CardContent className="p-4">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
              <div className="space-y-1"><Label className="text-xs">Data Inicial</Label><Input type="date" value={filtros.dataInicial} onChange={e => setFiltro("dataInicial", e.target.value)} className="h-9" /></div>
              <div className="space-y-1"><Label className="text-xs">Data Final</Label><Input type="date" value={filtros.dataFinal} onChange={e => setFiltro("dataFinal", e.target.value)} className="h-9" /></div>
              <div className="space-y-1">
                <Label className="text-xs">Tomador</Label>
                <Select value={filtros.cliente} onValueChange={v => setFiltro("cliente", v)}>
                  <SelectTrigger className="h-9"><SelectValue placeholder="Todos" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos</SelectItem>
                    {clientes.map(c => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Prestador</Label>
                <Select value={filtros.prestador} onValueChange={v => setFiltro("prestador", v)}>
                  <SelectTrigger className="h-9"><SelectValue placeholder="Todos" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos</SelectItem>
                    {prestadores.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Margem</Label>
                <Select value={filtros.margem} onValueChange={v => setFiltro("margem", v)}>
                  <SelectTrigger className="h-9"><SelectValue placeholder="Todas" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todas">Todas</SelectItem>
                    <SelectItem value="positiva">Positiva</SelectItem>
                    <SelectItem value="negativa">Negativa</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1"><Label className="text-xs">Busca</Label><Input value={filtros.busca} onChange={e => setFiltro("busca", e.target.value)} placeholder="OS/ALOC, tomador..." className="h-9" /></div>
            </div>
            <div className="flex justify-end mt-3">
              <Button size="sm" variant="ghost" className="h-9" onClick={() => setFiltros({ dataInicial: "", dataFinal: "", cliente: "todos", prestador: "todos", busca: "", margem: "todas" })}>Limpar</Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>OS / ALOC</TableHead>
                <TableHead>Data</TableHead>
                <TableHead>Tomador</TableHead>
                <TableHead>Prestador</TableHead>
                <TableHead className="text-right">Receita</TableHead>
                <TableHead className="text-right">Custo Prestador</TableHead>
                <TableHead className="text-right">Impostos/Deduções</TableHead>
                <TableHead className="text-right">Margem Líquida</TableHead>
                <TableHead className="text-center">%</TableHead>
                <TableHead></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-10 text-muted-foreground">Carregando...</TableCell>
                </TableRow>
              ) : filtradas.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-10 text-muted-foreground">Nenhuma operação encontrada no período/ano.</TableCell>
                </TableRow>
              ) : filtradas.map((l) => (
                <TableRow key={l.key}>
                  <TableCell className="font-mono text-xs font-bold text-indigo-700">
                    {l.osNumero}
                    {l.identificador.secundario && (
                      <span className="block text-[9px] text-slate-400">{l.identificador.secundario}</span>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">{fmtData(l.data)}</TableCell>
                  <TableCell className="text-xs font-semibold text-slate-800">{l.tomador}</TableCell>
                  <TableCell className="text-xs">{l.prestador}</TableCell>
                  <TableCell className="text-xs text-right text-emerald-600 dark:text-emerald-400 font-semibold">{fmtBRL(l.receita)}</TableCell>
                  <TableCell className="text-xs text-right text-rose-500">-{fmtBRL(l.custoPrestador)}</TableCell>
                  <TableCell className="text-xs text-right text-amber-600">-{fmtBRL(l.impostosDeducoes)}</TableCell>
                  <TableCell className={`text-xs text-right font-bold ${l.margemLiquida < 0 ? "text-rose-500" : "text-emerald-600 dark:text-emerald-400"}`}>{fmtBRL(l.margemLiquida)}</TableCell>
                  <TableCell className="text-center">
                    <Badge className={`text-xs font-mono font-bold border-0 ${getMargemBadge(l.percentualMargem)}`}>{fmtPct(l.percentualMargem)}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" className="h-8 w-8 p-0" title="Ver detalhe da composição" onClick={() => setDetalhe(l)}>
                      <Eye className="w-4 h-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">
        Fonte: alocacoes_escala (composição canônica em centavos) + composicao_financeira_os (imposto/seguro explícitos).
        Custo do prestador inclui adicionais/KM (ex.: Rogerio = R$ 250,00). Margem Líquida = Receita − Custo − Deduções.
      </p>

      <Dialog open={!!detalhe} onOpenChange={(o) => { if (!o) setDetalhe(null); }}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          {detalhe && (
            <>
              <DialogHeader className="pr-10">
                <DialogTitle className="text-sm font-bold">Composição da Operação — {detalhe.osNumero}</DialogTitle>
                <DialogDescription className="text-[11px]">
                  {detalhe.tomador} · {detalhe.prestador} · {fmtData(detalhe.data)}
                  {detalhe.identificador.secundario ? ` · ${detalhe.identificador.secundario}` : ""}
                </DialogDescription>
              </DialogHeader>

              {detalhe.composicaoDivergente && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
                  <p className="font-bold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Divergências para conferência</p>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5">
                    {detalhe.divergencias.map((d, i) => <li key={i}>{d}</li>)}
                  </ul>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="rounded-lg border p-3 space-y-1">
                  <p className="font-bold text-emerald-700 mb-2">Receita (Cliente)</p>
                  <div className="flex justify-between"><span>Frete / Base</span><span>{fmtBRL(detalhe.compReceita.freteBase)}</span></div>
                  <div className="flex justify-between"><span>KM excedente</span><span>{fmtBRL(detalhe.compReceita.kmExcedente)}</span></div>
                  <div className="flex justify-between"><span>Pedágio</span><span>{fmtBRL(detalhe.compReceita.pedagio)}</span></div>
                  <div className="flex justify-between"><span>Ajudante</span><span>{fmtBRL(detalhe.compReceita.ajudante)}</span></div>
                  <div className="flex justify-between"><span>Diária</span><span>{fmtBRL(detalhe.compReceita.diaria)}</span></div>
                  <div className="flex justify-between"><span>Saídas adicionais</span><span>{fmtBRL(detalhe.compReceita.saidasAdicionais)}</span></div>
                  <div className="flex justify-between"><span>Outros adicionais</span><span>{fmtBRL(detalhe.compReceita.outrosAdicionais)}</span></div>
                  <div className="flex justify-between text-red-600"><span>Descontos</span><span>- {fmtBRL(detalhe.compReceita.descontos)}</span></div>
                  <Separator />
                  <div className="flex justify-between font-bold"><span>Total Receita</span><span>{fmtBRL(detalhe.receita)}</span></div>
                </div>

                <div className="rounded-lg border p-3 space-y-1">
                  <p className="font-bold text-rose-700 mb-2">Custo Real do Prestador</p>
                  <div className="flex justify-between"><span>Frete / Base</span><span>{fmtBRL(detalhe.compPrestador.freteBase)}</span></div>
                  <div className="flex justify-between"><span>KM excedente</span><span>{fmtBRL(detalhe.compPrestador.kmExcedente)}</span></div>
                  <div className="flex justify-between"><span>Pedágio</span><span>{fmtBRL(detalhe.compPrestador.pedagio)}</span></div>
                  <div className="flex justify-between"><span>Ajudante</span><span>{fmtBRL(detalhe.compPrestador.ajudante)}</span></div>
                  <div className="flex justify-between"><span>Diária</span><span>{fmtBRL(detalhe.compPrestador.diaria)}</span></div>
                  <div className="flex justify-between"><span>Saídas adicionais</span><span>{fmtBRL(detalhe.compPrestador.saidasAdicionais)}</span></div>
                  <div className="flex justify-between"><span>Combustível/Reembolsos/Outros</span><span>{fmtBRL(detalhe.compPrestador.outrosAdicionais)}</span></div>
                  <div className="flex justify-between text-red-600"><span>Descontos</span><span>- {fmtBRL(detalhe.compPrestador.descontos)}</span></div>
                  <Separator />
                  <div className="flex justify-between font-bold"><span>Total Custo</span><span>{fmtBRL(detalhe.custoPrestador)}</span></div>
                </div>
              </div>

              <div className="rounded-lg border p-3 text-xs space-y-1">
                <p className="font-bold text-amber-700 mb-2">Impostos / Deduções</p>
                <div className="flex justify-between"><span>Imposto</span><span>{fmtBRL(detalhe.detalheDeducoes.imposto)}</span></div>
                <div className="flex justify-between"><span>Seguro</span><span>{fmtBRL(detalhe.detalheDeducoes.seguro)}</span></div>
                <div className="flex justify-between"><span>Outros</span><span>{fmtBRL(detalhe.detalheDeducoes.outros)}</span></div>
                <div className="flex justify-between font-bold"><span>Total Deduções</span><span>{fmtBRL(detalhe.impostosDeducoes)}</span></div>
              </div>

              <div className="rounded-lg border bg-slate-50 p-3 text-sm flex items-center justify-between">
                <span className="font-bold text-slate-700">Margem Líquida</span>
                <span className={`font-extrabold ${detalhe.margemLiquida < 0 ? "text-rose-600" : "text-emerald-600"}`}>
                  {fmtBRL(detalhe.margemLiquida)} ({fmtPct(detalhe.percentualMargem)})
                </span>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Reconciliação: Receita {fmtBRL(detalhe.receita)} − Custo {fmtBRL(detalhe.custoPrestador)} − Deduções {fmtBRL(detalhe.impostosDeducoes)} = {fmtBRL(detalhe.margemLiquida)}.
              </p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
