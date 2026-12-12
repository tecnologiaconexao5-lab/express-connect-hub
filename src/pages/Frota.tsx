import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Car, Wrench, Fuel, FileText, Shield, PieChart, Plus, CheckCircle, XCircle, Loader2, AlertTriangle, ArrowLeft, ExternalLink } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from "sonner";
import {
  listarVeiculos,
  listarManutencoes,
  listarAbastecimentos,
  obterMetricasFrota,
  listarCustosVeiculo,
  criarDespesaOperacional,
  atualizarDocumentoVeiculo,
  atualizarSeguroVeiculo,
  type VeiculoFrota,
  type DespesaOperacional,
  type MetricasFrota,
  type CustoVeiculo,
} from "@/services/frota/frotaService";
import { ProgressiveBlocksLoader } from "@/components/ui/ProgressiveBlocksLoader";

const fmtFin = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hojeISO = () => new Date().toISOString().slice(0, 10);

const STATUS_VEICULO_MAP: Record<string, { label: string; color: string }> = {
  ativo: { label: "Ativo", color: "text-green-600" },
  inativo: { label: "Inativo", color: "text-gray-500" },
  manutencao: { label: "Em Manutenção", color: "text-orange-600" },
  bloqueado: { label: "Bloqueado", color: "text-red-600" },
};

type FormOS = { veiculo_id: string; subcategoria: string; descricao: string; valor: string; data_competencia: string; status: string; numero_documento: string };
type FormAbast = { veiculo_id: string; descricao: string; litros: string; valor: string; data_competencia: string; status: string; numero_documento: string };
type FormDoc = { veiculo_id: string; validade_documental: string; observacoes: string };
type FormApolice = { veiculo_id: string; seguro_apolice: string; rastreador: string; valor_seguro: string };

const FORM_OS_INICIAL: FormOS = { veiculo_id: "", subcategoria: "Preventiva", descricao: "", valor: "", data_competencia: hojeISO(), status: "pendente", numero_documento: "" };
const FORM_ABAST_INICIAL: FormAbast = { veiculo_id: "", descricao: "", litros: "", valor: "", data_competencia: hojeISO(), status: "pendente", numero_documento: "" };
const FORM_DOC_INICIAL: FormDoc = { veiculo_id: "", validade_documental: "", observacoes: "" };
const FORM_APOLICE_INICIAL: FormApolice = { veiculo_id: "", seguro_apolice: "", rastreador: "", valor_seguro: "" };

export default function Frota() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTab = searchParams.get("tab") || "veiculos";
  const handleTabChange = (val: string) => setSearchParams({ tab: val });

  const [veiculos, setVeiculos] = useState<VeiculoFrota[]>([]);
  const [manutencoes, setManutencoes] = useState<DespesaOperacional[]>([]);
  const [abastecimentos, setAbastecimentos] = useState<DespesaOperacional[]>([]);
  const [metricas, setMetricas] = useState<MetricasFrota | null>(null);
  const [custos, setCustos] = useState<CustoVeiculo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [modalOS, setModalOS] = useState(false);
  const [modalAbast, setModalAbast] = useState(false);
  const [modalDoc, setModalDoc] = useState(false);
  const [modalApolice, setModalApolice] = useState(false);

  const [formOS, setFormOS] = useState<FormOS>({ ...FORM_OS_INICIAL });
  const [formAbast, setFormAbast] = useState<FormAbast>({ ...FORM_ABAST_INICIAL });
  const [formDoc, setFormDoc] = useState<FormDoc>({ ...FORM_DOC_INICIAL });
  const [formApolice, setFormApolice] = useState<FormApolice>({ ...FORM_APOLICE_INICIAL });

  useEffect(() => {
    carregarDados();
  }, []);

  async function carregarDados() {
    setLoading(true);
    setError(null);
    try {
      const [v, manut, abast, metr, cust] = await Promise.all([
        listarVeiculos().catch(() => [] as VeiculoFrota[]),
        listarManutencoes().catch(() => [] as DespesaOperacional[]),
        listarAbastecimentos().catch(() => [] as DespesaOperacional[]),
        obterMetricasFrota().catch(() => null),
        listarCustosVeiculo().catch(() => [] as CustoVeiculo[]),
      ]);
      setVeiculos(v);
      setManutencoes(manut);
      setAbastecimentos(abast);
      setMetricas(metr);
      setCustos(cust);
    } catch {
      setError("Erro ao carregar dados da frota");
    } finally {
      setLoading(false);
    }
  }

  const handleSalvarOS = async () => {
    if (!formOS.veiculo_id) { toast.error("Selecione o veículo."); return; }
    if (!formOS.descricao.trim()) { toast.error("Informe a descrição do serviço."); return; }
    const valor = Number(formOS.valor);
    if (!Number.isFinite(valor) || valor <= 0) { toast.error("Informe o valor da OS."); return; }
    setSaving(true);
    const res = await criarDespesaOperacional({
      categoria: "manutencao",
      subcategoria: formOS.subcategoria || "Geral",
      descricao: formOS.descricao,
      valor,
      veiculo_id: formOS.veiculo_id,
      data_competencia: formOS.data_competencia,
      status: formOS.status,
      numero_documento: formOS.numero_documento,
    });
    setSaving(false);
    if (res.success) {
      toast.success("OS de oficina registrada com sucesso!");
      setModalOS(false);
      setFormOS({ ...FORM_OS_INICIAL });
      carregarDados();
    } else {
      toast.error(res.error || "Erro ao registrar OS.");
    }
  };

  const handleSalvarAbastecimento = async () => {
    if (!formAbast.veiculo_id) { toast.error("Selecione o veículo."); return; }
    const valor = Number(formAbast.valor);
    if (!Number.isFinite(valor) || valor <= 0) { toast.error("Informe o valor do abastecimento."); return; }
    const descricao = formAbast.descricao.trim() || (formAbast.litros ? `Abastecimento — ${formAbast.litros} L` : "Abastecimento");
    const obs = formAbast.litros ? `Volume: ${formAbast.litros} L` : null;
    setSaving(true);
    const res = await criarDespesaOperacional({
      categoria: "combustivel",
      descricao,
      valor,
      veiculo_id: formAbast.veiculo_id,
      data_competencia: formAbast.data_competencia,
      status: formAbast.status,
      numero_documento: formAbast.numero_documento,
      observacao: obs,
    });
    setSaving(false);
    if (res.success) {
      toast.success("Abastecimento lançado com sucesso!");
      setModalAbast(false);
      setFormAbast({ ...FORM_ABAST_INICIAL });
      carregarDados();
    } else {
      toast.error(res.error || "Erro ao lançar abastecimento.");
    }
  };

  const handleSalvarDocumento = async () => {
    if (!formDoc.veiculo_id) { toast.error("Selecione o veículo."); return; }
    if (!formDoc.validade_documental) { toast.error("Informe a validade do documento (CRLV)."); return; }
    setSaving(true);
    const res = await atualizarDocumentoVeiculo(formDoc.veiculo_id, {
      validade_documental: formDoc.validade_documental,
      observacoes: formDoc.observacoes || null,
    });
    setSaving(false);
    if (res.success) {
      toast.success("Documento do veículo atualizado!");
      setModalDoc(false);
      setFormDoc({ ...FORM_DOC_INICIAL });
      carregarDados();
    } else {
      toast.error(res.error || "Erro ao salvar documento.");
    }
  };

  const handleSalvarApolice = async () => {
    if (!formApolice.veiculo_id) { toast.error("Selecione o veículo."); return; }
    if (!formApolice.seguro_apolice.trim()) { toast.error("Informe o número da apólice."); return; }
    setSaving(true);
    const res = await atualizarSeguroVeiculo(formApolice.veiculo_id, {
      seguro_apolice: formApolice.seguro_apolice,
      rastreador: formApolice.rastreador || null,
    });
    if (res.success) {
      const valorSeguro = Number(formApolice.valor_seguro);
      if (Number.isFinite(valorSeguro) && valorSeguro > 0) {
        await criarDespesaOperacional({
          categoria: "seguro",
          descricao: `Apólice ${formApolice.seguro_apolice}`,
          valor: valorSeguro,
          veiculo_id: formApolice.veiculo_id,
          data_competencia: hojeISO(),
          status: "pendente",
          numero_documento: formApolice.seguro_apolice,
          observacao: formApolice.rastreador ? `Rastreador: ${formApolice.rastreador}` : null,
        });
      }
      toast.success("Apólice registrada com sucesso!");
      setModalApolice(false);
      setFormApolice({ ...FORM_APOLICE_INICIAL });
      carregarDados();
    } else {
      toast.error(res.error || "Erro ao salvar apólice.");
    }
    setSaving(false);
  };

  const VoltarButton = (
    <Button variant="outline" size="sm" className="gap-1" onClick={() => navigate(-1)}>
      <ArrowLeft className="w-4 h-4" /> Voltar
    </Button>
  );

  if (loading) {
    return <ProgressiveBlocksLoader size="page" />;
  }

  return (
    <div className="space-y-6 w-full max-w-none">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          {VoltarButton}
          <div>
            <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
              <Car className="w-8 h-8 text-primary" /> Gestão de Frota e Veículos
            </h1>
            <p className="text-muted-foreground">Controle, custos e abastecimento da frota.</p>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={carregarDados}>
          Atualizar Dados
        </Button>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm">
          {error}
        </div>
      )}

      {metricas && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <Card><CardContent className="p-3 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Veículos</p><p className="text-xl font-bold mt-0.5">{metricas.total_veiculos}</p><p className="text-[10px] text-green-600">{metricas.veiculos_ativos} ativos</p></CardContent></Card>
          <Card><CardContent className="p-3 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Em Manutenção</p><p className="text-xl font-bold mt-0.5 text-orange-600">{metricas.veiculos_manutencao}</p></CardContent></Card>
          <Card><CardContent className="p-3 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Combustível (mês)</p><p className="text-lg font-bold mt-0.5 text-orange-600">{fmtFin(metricas.gasto_combustivel_mes)}</p></CardContent></Card>
          <Card><CardContent className="p-3 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Manutenção (mês)</p><p className="text-lg font-bold mt-0.5 text-blue-600">{fmtFin(metricas.gasto_manutencao_mes)}</p></CardContent></Card>
          <Card><CardContent className="p-3 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Gasto Total (mês)</p><p className="text-lg font-bold mt-0.5 text-red-600">{fmtFin(metricas.gasto_total_mes)}</p></CardContent></Card>
        </div>
      )}

      <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="mb-4 justify-start overflow-x-auto flex-wrap">
          <TabsTrigger value="veiculos" className="gap-2"><Car className="w-4 h-4"/>Veículos</TabsTrigger>
          <TabsTrigger value="manutencao" className="gap-2"><Wrench className="w-4 h-4"/>Manutenção</TabsTrigger>
          <TabsTrigger value="abastecimento" className="gap-2"><Fuel className="w-4 h-4"/>Abastecimento</TabsTrigger>
          <TabsTrigger value="combustiveis" className="gap-2"><Fuel className="w-4 h-4"/>Combustíveis</TabsTrigger>
          <TabsTrigger value="documentos" className="gap-2"><FileText className="w-4 h-4"/>Documentos</TabsTrigger>
          <TabsTrigger value="seguros" className="gap-2"><Shield className="w-4 h-4"/>Seguros</TabsTrigger>
          <TabsTrigger value="custos" className="gap-2"><PieChart className="w-4 h-4"/>Custos por Veículo</TabsTrigger>
        </TabsList>

        {/* VEÍCULOS */}
        <TabsContent value="veiculos" className="pt-2">
          <Card>
            <CardHeader className="flex flex-row justify-between items-center py-4">
              <div><CardTitle>Veículos da Frota</CardTitle><CardDescription>Cadastro consolidado de veículos e cavalos.</CardDescription></div>
              <Button variant="outline" className="gap-1" onClick={() => navigate("/cadastros/veiculos")}>
                <ExternalLink className="w-4 h-4" /> Gerenciar Cadastro
              </Button>
            </CardHeader>
            <CardContent className="p-0">
              {veiculos.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhum veículo cadastrado.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Placa</TableHead><TableHead>Veículo</TableHead><TableHead>Tipo</TableHead><TableHead>Status</TableHead><TableHead>Vencimento Doc.</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {veiculos.map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="font-bold">{v.placa || "N/I"}</TableCell>
                        <TableCell>{[v.marca, v.modelo].filter(Boolean).join(" ") || "—"}</TableCell>
                        <TableCell className="text-sm">{v.tipo || "—"}</TableCell>
                        <TableCell>
                          <span className={`text-sm font-bold ${STATUS_VEICULO_MAP[v.status]?.color || ""}`}>{STATUS_VEICULO_MAP[v.status]?.label || v.status}</span>
                        </TableCell>
                        <TableCell>{v.validade_documental ? new Date(v.validade_documental).toLocaleDateString("pt-BR") : "—"}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* MANUTENCAO */}
        <TabsContent value="manutencao" className="pt-2">
          <Card>
            <CardHeader className="flex flex-row justify-between items-center py-4">
              <div><CardTitle>Histórico de Manutenções</CardTitle><CardDescription>Registros de despesas de manutenção da frota.</CardDescription></div>
              <Button className="bg-blue-600 gap-1" onClick={() => setModalOS(true)}><Plus className="w-4 h-4"/> Nova OS Oficina</Button>
            </CardHeader>
            <CardContent className="p-0">
              {manutencoes.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhum registro de manutenção encontrado.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Tipo</TableHead><TableHead>Descrição</TableHead><TableHead>Data</TableHead><TableHead>Valor</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {manutencoes.map((m) => (
                      <TableRow key={m.id}>
                        <TableCell className="font-bold">{m.placa || "N/I"}</TableCell>
                        <TableCell><Badge variant="outline" className="border-blue-200 text-blue-700">{m.subcategoria || "Geral"}</Badge></TableCell>
                        <TableCell className="text-sm">{m.descricao}</TableCell>
                        <TableCell>{new Date(m.data_competencia).toLocaleDateString("pt-BR")}</TableCell>
                        <TableCell className="font-medium text-red-600">{fmtFin(m.valor)}</TableCell>
                        <TableCell>
                          <span className={`text-sm font-bold flex items-center gap-1 ${m.status === "pago" ? "text-green-600" : "text-orange-600"}`}>
                            {m.status === "pago" ? <><CheckCircle className="w-3 h-3"/> Pago</> : <><AlertTriangle className="w-3 h-3"/> {m.status}</>}
                          </span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* ABASTECIMENTO */}
        <TabsContent value="abastecimento" className="pt-2">
          {metricas && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
              <Card className="border-l-4 border-l-orange-500"><CardContent className="p-4"><p className="text-sm font-bold text-slate-500 uppercase">Gasto em Abastecimento (Mês)</p><p className="text-2xl font-bold mt-1 text-orange-600">{fmtFin(metricas.gasto_combustivel_mes)}</p></CardContent></Card>
              <Card className="border-l-4 border-l-blue-500"><CardContent className="p-4"><p className="text-sm font-bold text-slate-500 uppercase">Veículos Ativos</p><p className="text-2xl font-bold mt-1 text-blue-600">{metricas.veiculos_ativos}</p></CardContent></Card>
              <Card className="border-l-4 border-l-green-500"><CardContent className="p-4"><p className="text-sm font-bold text-slate-500 uppercase">Gasto Total (Mês)</p><p className="text-2xl font-bold mt-1 text-green-600">{fmtFin(metricas.gasto_total_mes)}</p></CardContent></Card>
            </div>
          )}
          <Card>
            <CardHeader className="flex flex-row justify-between items-center py-4">
              <div><CardTitle>Registros de Abastecimento</CardTitle></div>
              <Button variant="outline" className="gap-1" onClick={() => setModalAbast(true)}><Plus className="w-4 h-4"/> Lançar Cupom Fiscal</Button>
            </CardHeader>
            <CardContent className="p-0">
              {abastecimentos.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhum registro de abastecimento encontrado. Use “Lançar Cupom Fiscal” para adicionar.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Data</TableHead><TableHead>Veículo</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {abastecimentos.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell>{new Date(a.data_competencia).toLocaleDateString("pt-BR")}</TableCell>
                        <TableCell className="font-bold">{a.placa || "N/I"}</TableCell>
                        <TableCell className="text-sm">{a.descricao}</TableCell>
                        <TableCell className="text-right font-medium text-red-600">{fmtFin(a.valor)}</TableCell>
                        <TableCell>
                          <span className={`text-sm font-bold ${a.status === "pago" ? "text-green-600" : "text-orange-600"}`}>{a.status}</span>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* COMBUSTIVEIS (acesso direto ao módulo) */}
        <TabsContent value="combustiveis" className="pt-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Fuel className="w-5 h-5 text-amber-500" /> Inteligência de Combustível</CardTitle>
              <CardDescription>Monitoramento de preços de mercado, impacto operacional e simulação de margem.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {metricas && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-4 border rounded-lg"><p className="text-xs text-slate-500 uppercase font-bold">Gasto Combustível (Mês)</p><p className="text-2xl font-bold text-orange-600 mt-1">{fmtFin(metricas.gasto_combustivel_mes)}</p></div>
                  <div className="p-4 border rounded-lg"><p className="text-xs text-slate-500 uppercase font-bold">Gasto Total (Mês)</p><p className="text-2xl font-bold text-red-600 mt-1">{fmtFin(metricas.gasto_total_mes)}</p></div>
                </div>
              )}
              <Button className="bg-amber-500 hover:bg-amber-600 gap-1" onClick={() => navigate("/combustiveis")}>
                <ExternalLink className="w-4 h-4" /> Abrir Painel de Combustíveis
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        {/* DOCUMENTOS */}
        <TabsContent value="documentos" className="pt-2">
          <Card>
            <CardHeader className="flex flex-row justify-between items-center py-4">
              <div><CardTitle>Vencimentos Centralizados e CRLV</CardTitle><CardDescription>Documentos dos veículos da frota.</CardDescription></div>
              <Button className="bg-blue-600 gap-1" onClick={() => setModalDoc(true)}><Plus className="w-4 h-4"/> Novo Documento / CRLV</Button>
            </CardHeader>
            <CardContent className="p-0">
              {veiculos.filter(v => v.validade_documental).length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhum documento registrado para os veículos.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Placa</TableHead><TableHead>Vencimento</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {veiculos.filter(v => v.validade_documental).map((v) => {
                      const venc = new Date(v.validade_documental!);
                      const hoje = new Date();
                      const diasRestantes = Math.ceil((venc.getTime() - hoje.getTime()) / (1000 * 60 * 60 * 24));
                      const statusDoc = diasRestantes < 0 ? "vencido" : diasRestantes < 30 ? "proximo" : "em_dia";
                      return (
                        <TableRow key={v.id} className={statusDoc === "proximo" ? "bg-orange-50/50" : ""}>
                          <TableCell className="font-bold">{v.marca} {v.modelo}</TableCell>
                          <TableCell>{v.placa}</TableCell>
                          <TableCell className={statusDoc === "vencido" ? "text-red-600 font-bold" : ""}>
                            {venc.toLocaleDateString("pt-BR")}
                            {statusDoc === "proximo" && <span className="ml-2 text-xs text-orange-600">({diasRestantes}d)</span>}
                          </TableCell>
                          <TableCell>
                            {statusDoc === "em_dia" && <Badge variant="outline" className="bg-green-50 text-green-700 border-green-200">Em dia</Badge>}
                            {statusDoc === "proximo" && <Badge variant="outline" className="bg-orange-100 text-orange-800 border-orange-300"><AlertTriangle className="w-3 h-3 mr-1"/>Vence em {diasRestantes}d</Badge>}
                            {statusDoc === "vencido" && <Badge variant="outline" className="bg-red-100 text-red-700 border-red-200"><XCircle className="w-3 h-3 mr-1"/>Vencido</Badge>}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* SEGUROS */}
        <TabsContent value="seguros" className="pt-2">
          <Card>
            <CardHeader className="py-4 justify-between flex flex-row">
              <div><CardTitle>Apólices de Seguro</CardTitle><CardDescription>Seguros registrados por veículo.</CardDescription></div>
              <Button className="bg-blue-600 gap-1" onClick={() => setModalApolice(true)}><Plus className="w-4 h-4"/> Adicionar Apólice</Button>
            </CardHeader>
            <CardContent className="p-0">
              {veiculos.filter(v => v.seguro_apolice).length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhuma apólice de seguro registrada.</div>
              ) : (
                <Table>
                  <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Placa</TableHead><TableHead>Apólice</TableHead><TableHead>Rastreador</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                  <TableBody>
                    {veiculos.filter(v => v.seguro_apolice).map((v) => (
                      <TableRow key={v.id}>
                        <TableCell className="font-bold">{v.marca} {v.modelo}</TableCell>
                        <TableCell>{v.placa}</TableCell>
                        <TableCell className="font-mono text-sm">{v.seguro_apolice}</TableCell>
                        <TableCell>{v.rastreador || "N/I"}</TableCell>
                        <TableCell><span className={`text-sm font-bold flex items-center gap-1 ${STATUS_VEICULO_MAP[v.status]?.color || ""}`}>{STATUS_VEICULO_MAP[v.status]?.label || v.status}</span></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* CUSTOS */}
        <TabsContent value="custos" className="pt-2">
          <Card className="w-full">
            <CardHeader className="py-6">
              <CardTitle className="text-xl flex items-center gap-2"><PieChart className="w-5 h-5 text-purple-600" /> Custos por Veículo</CardTitle>
              <CardDescription>Manutenção, abastecimento e seguros consolidados por veículo.</CardDescription>
            </CardHeader>
            <CardContent>
              {custos.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground">Nenhum custo registrado para os veículos.</div>
              ) : (
                <Table>
                  <TableHeader className="bg-slate-50"><TableRow>
                    <TableHead>Placa</TableHead><TableHead className="text-right">Combustível</TableHead>
                    <TableHead className="text-right">Manutenções</TableHead><TableHead className="text-right">Seguros</TableHead>
                    <TableHead className="text-right">Outros</TableHead>
                    <TableHead className="text-right bg-red-50 font-bold">CUSTO TOTAL</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {custos.map((c) => (
                      <TableRow key={c.veiculo_id}>
                        <TableCell className="font-bold text-slate-700">{c.placa}</TableCell>
                        <TableCell className="text-right">{fmtFin(c.total_combustivel)}</TableCell>
                        <TableCell className="text-right">{fmtFin(c.total_manutencao)}</TableCell>
                        <TableCell className="text-right">{fmtFin(c.total_seguro)}</TableCell>
                        <TableCell className="text-right">{fmtFin(c.total_outros)}</TableCell>
                        <TableCell className="text-right bg-red-50 text-red-600 font-black">{fmtFin(c.total_geral)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* MODAL NOVA OS OFICINA */}
      <Dialog open={modalOS} onOpenChange={setModalOS}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Wrench className="w-5 h-5 text-blue-600" /> Nova OS de Oficina</DialogTitle>
            <DialogDescription>Registre a manutenção no custo real do veículo.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="sm:col-span-2">
              <Label>Veículo *</Label>
              <Select value={formOS.veiculo_id || undefined} onValueChange={(v) => setFormOS((p) => ({ ...p, veiculo_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{veiculos.map((v) => <SelectItem key={v.id} value={v.id}>{v.placa} — {v.marca} {v.modelo}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div>
              <Label>Tipo</Label>
              <Select value={formOS.subcategoria} onValueChange={(v) => setFormOS((p) => ({ ...p, subcategoria: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["Preventiva", "Corretiva", "Pneus", "Óleo", "Freios", "Elétrica", "Funilaria", "Geral"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div><Label>Data</Label><Input type="date" value={formOS.data_competencia} onChange={(e) => setFormOS((p) => ({ ...p, data_competencia: e.target.value }))} /></div>
            <div className="sm:col-span-2"><Label>Descrição do serviço *</Label><Input value={formOS.descricao} onChange={(e) => setFormOS((p) => ({ ...p, descricao: e.target.value }))} placeholder="Ex.: Troca de óleo e filtros" /></div>
            <div><Label>Valor (R$) *</Label><Input type="number" inputMode="decimal" value={formOS.valor} onChange={(e) => setFormOS((p) => ({ ...p, valor: e.target.value }))} placeholder="0,00" /></div>
            <div><Label>Nº Documento / NF</Label><Input value={formOS.numero_documento} onChange={(e) => setFormOS((p) => ({ ...p, numero_documento: e.target.value }))} placeholder="Opcional" /></div>
            <div>
              <Label>Status</Label>
              <Select value={formOS.status} onValueChange={(v) => setFormOS((p) => ({ ...p, status: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="pendente">Pendente</SelectItem><SelectItem value="pago">Pago</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalOS(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={handleSalvarOS} disabled={saving} className="gap-1">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Salvar OS</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL ABASTECIMENTO */}
      <Dialog open={modalAbast} onOpenChange={setModalAbast}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Fuel className="w-5 h-5 text-amber-500" /> Lançar Abastecimento / Cupom Fiscal</DialogTitle>
            <DialogDescription>Registre o abastecimento no custo real do veículo.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="sm:col-span-2">
              <Label>Veículo *</Label>
              <Select value={formAbast.veiculo_id || undefined} onValueChange={(v) => setFormAbast((p) => ({ ...p, veiculo_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{veiculos.map((v) => <SelectItem key={v.id} value={v.id}>{v.placa} — {v.marca} {v.modelo}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Data</Label><Input type="date" value={formAbast.data_competencia} onChange={(e) => setFormAbast((p) => ({ ...p, data_competencia: e.target.value }))} /></div>
            <div><Label>Volume (L)</Label><Input type="number" inputMode="decimal" value={formAbast.litros} onChange={(e) => setFormAbast((p) => ({ ...p, litros: e.target.value }))} placeholder="Opcional" /></div>
            <div className="sm:col-span-2"><Label>Descrição</Label><Input value={formAbast.descricao} onChange={(e) => setFormAbast((p) => ({ ...p, descricao: e.target.value }))} placeholder="Ex.: Diesel S10 — Posto Frango Assado" /></div>
            <div><Label>Valor (R$) *</Label><Input type="number" inputMode="decimal" value={formAbast.valor} onChange={(e) => setFormAbast((p) => ({ ...p, valor: e.target.value }))} placeholder="0,00" /></div>
            <div><Label>Nº Cupom / NF</Label><Input value={formAbast.numero_documento} onChange={(e) => setFormAbast((p) => ({ ...p, numero_documento: e.target.value }))} placeholder="Opcional" /></div>
            <div>
              <Label>Status</Label>
              <Select value={formAbast.status} onValueChange={(v) => setFormAbast((p) => ({ ...p, status: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="pendente">Pendente</SelectItem><SelectItem value="pago">Pago</SelectItem></SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalAbast(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={handleSalvarAbastecimento} disabled={saving} className="gap-1 bg-amber-500 hover:bg-amber-600">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Lançar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL DOCUMENTO */}
      <Dialog open={modalDoc} onOpenChange={setModalDoc}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FileText className="w-5 h-5 text-blue-600" /> Novo Documento / CRLV</DialogTitle>
            <DialogDescription>Atualize o vencimento documental do veículo.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div>
              <Label>Veículo *</Label>
              <Select value={formDoc.veiculo_id || undefined} onValueChange={(v) => setFormDoc((p) => ({ ...p, veiculo_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{veiculos.map((v) => <SelectItem key={v.id} value={v.id}>{v.placa} — {v.marca} {v.modelo}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div><Label>Vencimento (CRLV / Licenciamento) *</Label><Input type="date" value={formDoc.validade_documental} onChange={(e) => setFormDoc((p) => ({ ...p, validade_documental: e.target.value }))} /></div>
            <div><Label>Observações</Label><Input value={formDoc.observacoes} onChange={(e) => setFormDoc((p) => ({ ...p, observacoes: e.target.value }))} placeholder="Opcional" /></div>
            <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" /> Veículos com vencimento em até 30 dias ficam destacados como alerta na aba Documentos.
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalDoc(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={handleSalvarDocumento} disabled={saving} className="gap-1">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Salvar Documento</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* MODAL APOLICE */}
      <Dialog open={modalApolice} onOpenChange={setModalApolice}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Shield className="w-5 h-5 text-blue-600" /> Adicionar Apólice de Seguro</DialogTitle>
            <DialogDescription>Vincule a apólice ao veículo e, opcionalmente, lance o custo.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 py-2">
            <div className="sm:col-span-2">
              <Label>Veículo *</Label>
              <Select value={formApolice.veiculo_id || undefined} onValueChange={(v) => setFormApolice((p) => ({ ...p, veiculo_id: v }))}>
                <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                <SelectContent>{veiculos.map((v) => <SelectItem key={v.id} value={v.id}>{v.placa} — {v.marca} {v.modelo}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="sm:col-span-2"><Label>Nº da Apólice *</Label><Input value={formApolice.seguro_apolice} onChange={(e) => setFormApolice((p) => ({ ...p, seguro_apolice: e.target.value }))} placeholder="Ex.: 0123456789" /></div>
            <div><Label>Rastreador</Label><Input value={formApolice.rastreador} onChange={(e) => setFormApolice((p) => ({ ...p, rastreador: e.target.value }))} placeholder="Opcional" /></div>
            <div><Label>Valor do Prêmio (R$)</Label><Input type="number" inputMode="decimal" value={formApolice.valor_seguro} onChange={(e) => setFormApolice((p) => ({ ...p, valor_seguro: e.target.value }))} placeholder="Opcional" /></div>
            <div className="sm:col-span-2 text-xs text-slate-500">Ao informar o valor, ele também é lançado em Custos por Veículo (categoria Seguro).</div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setModalApolice(false)} disabled={saving}>Cancelar</Button>
            <Button onClick={handleSalvarApolice} disabled={saving} className="gap-1">{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Salvar Apólice</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
