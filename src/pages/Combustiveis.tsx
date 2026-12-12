import { useState, useEffect, useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { Fuel, TrendingUp, TrendingDown, Minus, Clock, Settings, Search, FileText, AlertTriangle, Info, SlidersHorizontal, Zap, CheckCircle, Sparkles, Plus, Loader2 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { usePermissaoFinanceira } from "@/hooks/usePermissaoFinanceira";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { combustiveisService, PrecoCombustivel } from "@/services/combustiveis";
import { toast } from "sonner";
import { ProgressiveBlocksLoader } from "@/components/ui/ProgressiveBlocksLoader";
import {
  listarVeiculos,
  listarAbastecimentos,
  listarHistoricoDre,
  criarDespesaOperacional,
  type VeiculoFrota,
  type DespesaOperacional,
  type DespesaReal,
} from "@/services/frota/frotaService";

const hojeISO = () => new Date().toISOString().slice(0, 10);

const fmtMoeda = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const COMB_KEY_MAP: Record<string, string> = {
  "Gasolina": "Gasolina Comum",
  "Diesel S10": "Diesel S10",
};

function getPrecoComb(comb: Record<string, any>, nome: string): number {
  const key = COMB_KEY_MAP[nome] || nome;
  return comb[key]?.preco ?? 0;
}

export default function Combustiveis() {
  const { podeVerMargem } = usePermissaoFinanceira();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTab = searchParams.get("tab") || "dashboard";
  const handleTabChange = (val: string) => setSearchParams({ tab: val });
  const [loading, setLoading] = useState(true);

  const [comb, setComb] = useState<any>(null);
  const [combError, setCombError] = useState<string | null>(null);

  const [simulacao, setSimulacao] = useState(6.20);
  const [frotaConfig, setFrotaConfig] = useState([
    { tipo: "Moto", km: 30, comb: "Gasolina" },
    { tipo: "Fiorino", km: 12, comb: "Gasolina" },
    { tipo: "HR", km: 11, comb: "Diesel S10" },
    { tipo: "Van", km: 10, comb: "Diesel S10" },
    { tipo: "VUC", km: 9, comb: "Diesel S10" },
    { tipo: "3/4", km: 8, comb: "Diesel S10" },
    { tipo: "Toco", km: 7, comb: "Diesel S10" },
    { tipo: "Truck", km: 5.5, comb: "Diesel S10" },
    { tipo: "Carreta", km: 3.5, comb: "Diesel S10" },
  ]);

  const [veiculos, setVeiculos] = useState<VeiculoFrota[]>([]);
  const [abastecimentos, setAbastecimentos] = useState<DespesaOperacional[]>([]);
  const [historico, setHistorico] = useState<DespesaReal[]>([]);
  const [carregandoFrota, setCarregandoFrota] = useState(true);
  const [modalAbast, setModalAbast] = useState(false);
  const [salvandoAbast, setSalvandoAbast] = useState(false);
  const [formAbast, setFormAbast] = useState({ veiculo_id: "", descricao: "", litros: "", valor: "", data_competencia: hojeISO(), status: "pendente", numero_documento: "" });

  const carregarFrota = useCallback(async () => {
    setCarregandoFrota(true);
    try {
      const [v, abast, hist] = await Promise.all([
        listarVeiculos().catch(() => [] as VeiculoFrota[]),
        listarAbastecimentos(50).catch(() => [] as DespesaOperacional[]),
        listarHistoricoDre(200).catch(() => [] as DespesaReal[]),
      ]);
      setVeiculos(v);
      setAbastecimentos(abast);
      setHistorico(hist);
    } finally {
      setCarregandoFrota(false);
    }
  }, []);

  useEffect(() => {
    void carregarFrota();
  }, [carregarFrota]);

  const handleSalvarAbastecimento = async () => {
    if (!formAbast.veiculo_id) { toast.error("Selecione o veículo."); return; }
    const valor = Number(formAbast.valor);
    if (!Number.isFinite(valor) || valor <= 0) { toast.error("Informe o valor do abastecimento."); return; }
    const descricao = formAbast.descricao.trim() || (formAbast.litros ? `Abastecimento — ${formAbast.litros} L` : "Abastecimento");
    setSalvandoAbast(true);
    const res = await criarDespesaOperacional({
      categoria: "combustivel",
      descricao,
      valor,
      veiculo_id: formAbast.veiculo_id,
      data_competencia: formAbast.data_competencia,
      status: formAbast.status,
      numero_documento: formAbast.numero_documento,
      observacao: formAbast.litros ? `Volume: ${formAbast.litros} L` : null,
    });
    setSalvandoAbast(false);
    if (res.success) {
      toast.success("Abastecimento lançado com sucesso!");
      setModalAbast(false);
      setFormAbast({ veiculo_id: "", descricao: "", litros: "", valor: "", data_competencia: hojeISO(), status: "pendente", numero_documento: "" });
      carregarFrota();
    } else {
      toast.error(res.error || "Erro ao lançar abastecimento.");
    }
  };

  const dreTotais = historico.reduce(
    (acc, d) => {
      if (d.categoria === "combustivel") acc.combustivel += d.valor;
      else if (d.categoria === "manutencao") acc.manutencao += d.valor;
      else if (d.categoria === "seguro") acc.seguro += d.valor;
      else acc.outros += d.valor;
      acc.total += d.valor;
      return acc;
    },
    { combustivel: 0, manutencao: 0, seguro: 0, outros: 0, total: 0 },
  );

  const carregarPrecos = useCallback(async () => {
    setLoading(true);
    setCombError(null);
    try {
      const painel = await combustiveisService.obterPainelPrecos("SP");
      setComb(painel);
      const diesel = painel["Diesel S10"];
      if (diesel?.preco) setSimulacao(Number(diesel.preco.toFixed(2)));
    } catch (erro) {
      setComb(null);
      setCombError(
        erro instanceof Error
          ? erro.message
          : "Não foi possível carregar a base de preços de combustível.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void carregarPrecos();
  }, [carregarPrecos]);

  const CardCombustivel = ({ nome, icone: Icon, data }: any) => {
    if (!data) {
      return (
        <Card className="relative overflow-hidden shadow-sm opacity-60">
          <CardContent className="p-5">
            <div className="flex items-center gap-2 mb-4">
              <div className="p-2 rounded-xl bg-slate-100 text-slate-400"><Icon className="w-5 h-5" /></div>
              <span className="font-bold text-slate-400">{nome}</span>
            </div>
            <p className="text-slate-400 text-sm">Dados indisponiveis</p>
          </CardContent>
        </Card>
      );
    }
    const isUp = data.var_dia > 0;
    const isDown = data.var_dia < 0;
    const isManual = data.fonte === 'Manual';

    return (
      <Card className="relative overflow-hidden group hover:border-slate-300 transition-colors shadow-sm">
        {isManual && (
          <div className="absolute top-0 right-0 bg-orange-100 text-orange-800 text-[9px] font-bold px-2 py-0.5 rounded-bl-lg">MANUAL</div>
        )}
        <CardContent className="p-5">
           <div className="flex justify-between items-start mb-4">
             <div className="flex items-center gap-2">
               <div className={`p-2 rounded-xl flex items-center justify-center shrink-0 ${nome.includes('Diesel') ? 'bg-amber-100 text-amber-600' : nome.includes('Gasolina') ? 'bg-blue-100 text-blue-600' : 'bg-green-100 text-green-600'}`}>
                 <Icon className="w-5 h-5" />
               </div>
               <span className="font-bold text-slate-700">{nome}</span>
             </div>
             
             {isUp && <Badge variant="outline" className="border-red-200 text-red-700 bg-red-50 gap-1"><TrendingUp className="w-3 h-3"/> SUBINDO</Badge>}
             {isDown && <Badge variant="outline" className="border-green-200 text-green-700 bg-green-50 gap-1"><TrendingDown className="w-3 h-3"/> CAINDO</Badge>}
             {!isUp && !isDown && <Badge variant="outline" className="border-slate-200 text-slate-600 bg-slate-50 gap-1"><Minus className="w-3 h-3"/> ESTÁVEL</Badge>}
           </div>

           <div className="mt-2">
             <div className="flex items-end gap-2">
               <span className="text-3xl font-black tracking-tight text-slate-800">{fmtMoeda(data.preco)}</span>
               <span className="text-sm font-semibold text-slate-400 mb-1">/ Litro</span>
             </div>
             <p className={`text-xs mt-1 font-bold flex items-center gap-1 ${isUp ? 'text-red-600' : isDown ? 'text-green-600' : 'text-slate-500'}`}>
                {isUp ? `+${fmtMoeda(data.var_dia)} hoje` : isDown ? `${fmtMoeda(data.var_dia)} hoje` : 'Sem alteração hoje'}
             </p>
           </div>
           
           <div className="mt-5 grid grid-cols-2 gap-2 text-xs border-t pt-4">
             <div><p className="text-slate-400">7 Dias</p><p className={`font-semibold ${data.var_7d > 0 ? 'text-red-500' : 'text-green-500'}`}>{data.var_7d > 0 ? '+' : ''}{fmtMoeda(data.var_7d)}</p></div>
             <div><p className="text-slate-400">30 Dias</p><p className={`font-semibold ${data.var_30d > 0 ? 'text-red-500' : 'text-green-500'}`}>{data.var_30d > 0 ? '+' : ''}{fmtMoeda(data.var_30d)}</p></div>
           </div>
           
           <div className="mt-4 pt-4 border-t flex justify-between items-center text-[10px]">
             <span className="text-slate-400 flex items-center gap-1"><Clock className="w-3 h-3"/> {new Date(data.data).toLocaleTimeString('pt-BR', {hour: '2-digit', minute:'2-digit'})}</span>
             <span className="text-slate-500 font-semibold">{data.fonte}</span>
           </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="space-y-6 w-full max-w-none pb-10">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-3">
            <Fuel className="w-8 h-8 text-amber-500" /> Inteligência de Combustível
          </h1>
          <p className="text-slate-500 text-sm mt-1">Monitoramento em tempo real dos custos de base para tomada de decisão comercial e frete.</p>
        </div>
        <div className="flex gap-2">
           <Badge variant="outline" className="gap-2 h-9 py-0 border-orange-200 text-orange-700 bg-orange-50 px-3 cursor-pointer"><AlertTriangle className="w-4 h-4"/> 1 Alerta Ativo</Badge>
           <Button variant="outline" onClick={() => void carregarPrecos()} disabled={loading}>
             {loading ? <ProgressiveBlocksLoader size="small" /> : <Clock className="w-4 h-4 mr-2" />} Sincronizar Agora
           </Button>
        </div>
      </div>

      <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="bg-white border rounded-lg h-auto p-1 shadow-sm mb-6 flex flex-wrap justify-start">
           <TabsTrigger value="dashboard" className="data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 px-4 py-2"><TrendingUp className="w-4 h-4 mr-2"/> Visão de Mercado</TabsTrigger>
           <TabsTrigger value="impacto" className="data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 px-4 py-2"><SlidersHorizontal className="w-4 h-4 mr-2"/> Impacto Operacional</TabsTrigger>
           <TabsTrigger value="abastecimentos" className="data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 px-4 py-2"><Fuel className="w-4 h-4 mr-2"/> Abastecimentos / Reembolsos</TabsTrigger>
           <TabsTrigger value="historico" className="data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 px-4 py-2"><FileText className="w-4 h-4 mr-2"/> Histórico & DRE</TabsTrigger>
           <TabsTrigger value="config" className="data-[state=active]:bg-amber-50 data-[state=active]:text-amber-800 px-4 py-2"><Settings className="w-4 h-4 mr-2"/> Config. e Alertas</TabsTrigger>
        </TabsList>

        {/* --- DASHBOARD PRINCIPAL --- */}
        <TabsContent value="dashboard" className="space-y-6">
           {combError && !comb ? (
             <Card className="border-amber-200 bg-amber-50/30">
               <CardContent className="p-8 text-center">
                 <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto mb-4" />
                 <h3 className="text-lg font-semibold text-amber-800 mb-2">Integração não configurada</h3>
                 <p className="text-amber-700 text-sm max-w-lg mx-auto">{combError}</p>
                 <Button variant="outline" className="mt-4" onClick={() => window.location.href = "/configuracoes?tab=central-integracoes"}>
                   <Settings className="w-4 h-4 mr-2" /> Ir para Integrações
                 </Button>
               </CardContent>
             </Card>
           ) : loading ? (
              <div className="flex justify-center py-12"><ProgressiveBlocksLoader size="normal" /></div>
            ) : comb ? (
              <div className="space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <CardCombustivel nome="Diesel S10" icone={Fuel} data={comb["Diesel S10"]} />
                  <CardCombustivel nome="Gasolina Comum" icone={Zap} data={comb["Gasolina Comum"]} />
                  <CardCombustivel nome="Etanol Hidratado" icone={Info} data={comb["Etanol Hidratado"]} />
                </div>
                <Card className="border-slate-200 bg-slate-50/50">
                  <CardContent className="flex flex-col gap-2 p-4 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <span className="flex items-center gap-2">
                      <Info className="h-4 w-4 text-primary" />
                      Base de preços ANP (simulada) usada pelo cálculo de custo operacional das OS e cotações.
                    </span>
                    <Button variant="outline" size="sm" className="gap-1.5" onClick={() => void carregarPrecos()}>
                      <Clock className="h-3.5 w-3.5" /> Atualizar base
                    </Button>
                  </CardContent>
                </Card>
              </div>
            ) : null}
        </TabsContent>

        {/* --- IMPACTO OPERACIONAL --- */}
        <TabsContent value="impacto" className="space-y-6">
           {!comb ? (
             <Card className="border-amber-200 bg-amber-50/30">
               <CardContent className="p-8 text-center">
                 <AlertTriangle className="w-12 h-12 text-amber-400 mx-auto mb-4" />
                 <p className="text-amber-700 text-sm">Integração de combustíveis não configurada.</p>
               </CardContent>
             </Card>
           ) : (<div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <Card>
                 <CardHeader>
                    <CardTitle>Cálculo de Consumo por Perfil (km/Litro)</CardTitle>
                    <CardDescription>A base de cálculos que a Torre usará para emitir as viagens.</CardDescription>
                 </CardHeader>
                 <CardContent>
                    <Table>
                      <TableHeader><TableRow><TableHead>Veículo</TableHead><TableHead>Combustível</TableHead><TableHead className="text-right">Rendimento Config</TableHead><TableHead className="text-right">R$/Km Hoje</TableHead></TableRow></TableHeader>
                      <TableBody>
                         {frotaConfig.map((v, i) => {
                           const pToday = getPrecoComb(comb, v.comb);
                           const custo = pToday / v.km;
                           return (
                             <TableRow key={i}>
                               <TableCell className="font-bold">{v.tipo}</TableCell>
                               <TableCell className="text-sm text-slate-500">{v.comb}</TableCell>
                               <TableCell className="text-right font-medium">{v.km} km/L</TableCell>
                               <TableCell className="text-right font-bold text-slate-800">{fmtMoeda(custo)}</TableCell>
                             </TableRow>
                           );
                         })}
                      </TableBody>
                    </Table>
                 </CardContent>
              </Card>

              {podeVerMargem && (<Card className="border-2 border-indigo-100 bg-indigo-50/20">
                 <CardHeader className="pb-4">
                    <CardTitle className="text-indigo-900 flex items-center gap-2"><SlidersHorizontal className="w-5 h-5"/> Simulador Tático de Margem</CardTitle>
                    <CardDescription>E se o Diesel subir repentinamente? Como isso afeta o mês?</CardDescription>
                 </CardHeader>
                 <CardContent className="space-y-8 mt-2">
                    <div className="space-y-4">
                       <div className="flex justify-between items-center">
                          <Label className="text-base font-bold text-indigo-900">Diesel S10 Projetado: {fmtMoeda(simulacao)}</Label>
                          <Badge variant="outline" className="bg-white">{fmtMoeda(simulacao - comb["Diesel S10"].preco)} vs. Real</Badge>
                       </div>
                       <input 
                         type="range" 
                         className="w-full accent-indigo-600" 
                         min={4.00} max={8.00} step={0.05} 
                         value={simulacao} 
                         onChange={(e) => setSimulacao(Number(e.target.value))} 
                       />
                       <div className="flex justify-between text-xs text-slate-500 px-1"><span>R$ 4.00</span><span>R$ 6.00</span><span>R$ 8.00</span></div>
                    </div>

                    <div className="bg-white p-5 rounded-2xl border border-indigo-100 grid grid-cols-2 gap-4 shadow-sm relative overflow-hidden">
                       <div className="absolute top-0 left-0 w-2 h-full bg-indigo-500" />
                       <div className="pl-2">
                          <p className="text-xs uppercase font-bold text-slate-500">Custo Extra Projet. Km (VUC)</p>
                          <p className="text-2xl font-black text-red-600 mt-1">+{fmtMoeda((simulacao / 9) - (comb["Diesel S10"].preco / 9))}</p>
                       </div>
                       <div>
                          <p className="text-xs uppercase font-bold text-slate-500">Impacto Mensal Est. Gasto</p>
                          <p className="text-2xl font-black text-red-600 mt-1">
                             R$ {(((simulacao / 9) - (comb["Diesel S10"].preco / 9)) * 125000).toLocaleString('pt-BR', {minimumFractionDigits: 2, maximumFractionDigits: 2})}
                          </p>
                       </div>
                       <div className="col-span-2 pt-4 border-t mt-2 flex flex-col items-center">
                          <p className="text-sm font-semibold text-slate-600 text-center">A margem operacional atual da rede inteira cairia de <span className="text-slate-800">18.5%</span> para <span className="text-red-600">16.1%</span>.</p>
                          <Button className="w-full max-w-sm mt-4 bg-indigo-600 hover:bg-indigo-700 font-bold tracking-wide">Gerar Sugestão de Reajuste de Tabela</Button>
                       </div>
                    </div>
                 </CardContent>
              </Card>)}
            </div>
           )}
         </TabsContent>

         {/* --- ABASTECIMENTOS E REEMBOLSOS --- */}
        <TabsContent value="abastecimentos" className="space-y-6">
           <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-4">
                 <div>
                    <CardTitle>Histórico e Reembolsos</CardTitle>
                    <CardDescription>Abastecimentos reais lançados por veículo.</CardDescription>
                 </div>
                 <Button className="bg-amber-500 hover:bg-amber-600 font-bold" onClick={() => setModalAbast(true)}><Plus className="w-4 h-4 mr-2"/> Lançar Abastecimento</Button>
              </CardHeader>
              <CardContent className="p-0">
                 {carregandoFrota ? (
                   <div className="flex justify-center py-10"><ProgressiveBlocksLoader size="normal" /></div>
                 ) : abastecimentos.length === 0 ? (
                   <div className="p-8 text-center text-muted-foreground">Nenhum abastecimento lançado. Use “Lançar Abastecimento” para registrar.</div>
                 ) : (
                   <Table>
                      <TableHeader className="bg-slate-50">
                         <TableRow><TableHead>Veículo</TableHead><TableHead>Data</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Valor</TableHead><TableHead className="text-center">Status</TableHead></TableRow>
                      </TableHeader>
                      <TableBody>
                         {abastecimentos.map((a) => (
                           <TableRow key={a.id}>
                              <TableCell className="font-bold text-slate-700">{a.placa || "N/I"}</TableCell>
                              <TableCell className="text-sm">{new Date(a.data_competencia).toLocaleDateString("pt-BR")}</TableCell>
                              <TableCell className="text-sm text-slate-600">{a.descricao}</TableCell>
                              <TableCell className="text-right text-sm font-bold">{fmtMoeda(a.valor)}</TableCell>
                              <TableCell className="text-center">
                                <Badge className={a.status === "pago" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}>{a.status}</Badge>
                              </TableCell>
                           </TableRow>
                         ))}
                      </TableBody>
                   </Table>
                 )}
              </CardContent>
           </Card>
        </TabsContent>

        {/* --- HISTÓRICO & DRE --- */}
        <TabsContent value="historico" className="space-y-6">
           <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
             <Card><CardContent className="p-4 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Combustível</p><p className="text-lg font-bold text-orange-600 mt-1">{fmtMoeda(dreTotais.combustivel)}</p></CardContent></Card>
             <Card><CardContent className="p-4 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Manutenção</p><p className="text-lg font-bold text-blue-600 mt-1">{fmtMoeda(dreTotais.manutencao)}</p></CardContent></Card>
             <Card><CardContent className="p-4 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Seguros</p><p className="text-lg font-bold text-purple-600 mt-1">{fmtMoeda(dreTotais.seguro)}</p></CardContent></Card>
             <Card><CardContent className="p-4 text-center"><p className="text-xs font-bold text-slate-500 uppercase">Outros</p><p className="text-lg font-bold text-slate-600 mt-1">{fmtMoeda(dreTotais.outros)}</p></CardContent></Card>
             <Card className="bg-red-50 border-red-200"><CardContent className="p-4 text-center"><p className="text-xs font-bold text-red-600 uppercase">DRE Total</p><p className="text-lg font-black text-red-700 mt-1">{fmtMoeda(dreTotais.total)}</p></CardContent></Card>
           </div>
           <Card>
              <CardHeader className="flex flex-row items-center justify-between pb-4">
                 <div><CardTitle>DRE Operacional da Frota</CardTitle><CardDescription>Lançamentos reais de custo por veículo.</CardDescription></div>
                 <Button variant="outline" size="sm" onClick={() => void carregarFrota()} disabled={carregandoFrota}>
                   {carregandoFrota ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />} Atualizar
                 </Button>
              </CardHeader>
              <CardContent className="p-0">
                 {carregandoFrota ? (
                   <div className="flex justify-center py-10"><ProgressiveBlocksLoader size="normal" /></div>
                 ) : historico.length === 0 ? (
                   <div className="p-8 text-center text-muted-foreground">Nenhum lançamento de custo registrado.</div>
                 ) : (
                   <Table>
                      <TableHeader className="bg-slate-50">
                         <TableRow><TableHead>Data</TableHead><TableHead>Categoria</TableHead><TableHead>Veículo</TableHead><TableHead>Descrição</TableHead><TableHead className="text-right">Valor</TableHead><TableHead className="text-center">Status</TableHead></TableRow>
                      </TableHeader>
                      <TableBody>
                         {historico.map((d) => (
                           <TableRow key={d.id}>
                              <TableCell className="text-sm">{new Date(d.data_competencia).toLocaleDateString("pt-BR")}</TableCell>
                              <TableCell><Badge variant="outline" className="capitalize">{d.categoria}</Badge></TableCell>
                              <TableCell className="font-bold">{d.placa || "—"}</TableCell>
                              <TableCell className="text-sm text-slate-600">{d.descricao}</TableCell>
                              <TableCell className="text-right font-medium text-red-600">{fmtMoeda(d.valor)}</TableCell>
                              <TableCell className="text-center"><span className={`text-xs font-bold ${d.status === "pago" ? "text-green-600" : "text-orange-600"}`}>{d.status}</span></TableCell>
                           </TableRow>
                         ))}
                      </TableBody>
                   </Table>
                 )}
              </CardContent>
           </Card>
        </TabsContent>

        {/* --- CONFIGURAÇÕES --- */}
        <TabsContent value="config">
           <Card className="max-w-4xl border-slate-200">
              <CardHeader className="bg-slate-50 border-b pb-6">
                 <CardTitle>Conexões e Gatilhos (Crawlers)</CardTitle>
                 <CardDescription>Gerencie de onde puxamos as informações para a torre.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-8 pt-6">
                 <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                    <div className="space-y-4">
                       <h4 className="font-bold text-slate-800 flex items-center gap-2 border-b pb-2"><Settings className="w-4 h-4 text-primary"/> Fontes de Preços (Cascata)</h4>
                       
                       <div className="space-y-3 p-4 rounded-xl border border-blue-100 bg-blue-50/30 relative">
                          <div className="absolute top-2 right-2 text-[10px] bg-blue-100 text-blue-800 font-bold px-2 py-0.5 rounded">FONTE PRIMÁRIA</div>
                          <Label className="font-bold">1. CombustivelAPI.com.br</Label>
                          <Input className="bg-white font-mono text-sm" type="password" placeholder="Key SECRETA" value="api_key_xxxxxxxxxxxxxxxxxx" readOnly />
                          <div className="flex justify-end"><Button size="sm" variant="ghost" className="h-7 text-xs text-blue-700">Testar Conexão</Button></div>
                       </div>
                       
                       <div className="space-y-3 p-4 rounded-xl border border-slate-200 bg-slate-50/50 relative">
                          <div className="absolute top-2 right-2 text-[10px] bg-slate-200 text-slate-600 font-bold px-2 py-0.5 rounded">BACKUP 01</div>
                          <Label className="font-bold text-slate-600">2. Raspagem ANP Governamental</Label>
                          <p className="text-xs text-slate-400">Atuador robótico configurado via Supabase Edge Function semanalmente.</p>
                       </div>
                       
                       <div className="space-y-3 p-4 rounded-xl border border-purple-100 bg-purple-50/30">
                          <div className="flex justify-between items-center w-full">
                            <Label className="font-bold text-purple-900 flex items-center gap-2"><Sparkles className="w-4 h-4"/> IA Preditiva de Preços</Label>
                            <Badge className="bg-purple-600 hover:bg-purple-700">Em Breve (n8n)</Badge>
                          </div>
                          <p className="text-xs text-purple-700">Receberá feeds de macroeconomia para plotar a chance do Diesel subir 15 dias antes (Webhook livre em /api/combustiveis/sync-externo)</p>
                       </div>
                    </div>

                    <div className="space-y-4">
                       <h4 className="font-bold text-red-800 flex items-center gap-2 border-b border-red-100 pb-2"><AlertTriangle className="w-4 h-4 text-red-600"/> Gatilhos de Alerta Automáticos</h4>
                       
                       <div className="space-y-4 bg-white p-4 rounded-xl border">
                          <div className="flex items-center justify-between">
                             <Label className="flex flex-col gap-1 cursor-pointer">
                                <span className="font-semibold text-slate-800">Alerta de Alta em 24h</span>
                                <span className="text-xs text-slate-500">Notifica a torre se o diesel subir acima dessa porcentagem.</span>
                             </Label>
                             <Switch checked={true} />
                          </div>
                          <div className="flex gap-2 items-center">
                             <Input type="number" className="w-20 rounded-lg text-center font-bold" value={2.0} />
                             <span className="text-sm font-bold text-slate-500">%  (Padrão: 2%)</span>
                          </div>
                          <hr/>
                          <div className="flex items-center justify-between">
                             <Label className="flex flex-col gap-1 cursor-pointer">
                                <span className="font-semibold text-slate-800">Push App Motorista</span>
                                <span className="text-xs text-slate-500">Comunica via push para base fixos: "Procure postos ABC, diesel subiu."</span>
                             </Label>
                             <Switch checked={false} />
                          </div>
                       </div>
                    </div>
                 </div>
              </CardContent>
           </Card>
        </TabsContent>
      </Tabs>

      <Dialog open={modalAbast} onOpenChange={setModalAbast}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Fuel className="w-5 h-5 text-amber-500" /> Lançar Abastecimento</DialogTitle>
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
            <div className="sm:col-span-2"><Label>Descrição</Label><Input value={formAbast.descricao} onChange={(e) => setFormAbast((p) => ({ ...p, descricao: e.target.value }))} placeholder="Ex.: Diesel S10 — Posto Rota 300" /></div>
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
            <Button variant="outline" onClick={() => setModalAbast(false)} disabled={salvandoAbast}>Cancelar</Button>
            <Button onClick={handleSalvarAbastecimento} disabled={salvandoAbast} className="gap-1 bg-amber-500 hover:bg-amber-600">{salvandoAbast ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />} Lançar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
