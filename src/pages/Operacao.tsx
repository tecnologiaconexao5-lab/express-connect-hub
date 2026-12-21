import { useSearchParams } from "react-router-dom";
import { ClipboardList, Calendar, AlertTriangle, FileCheck, ArrowRightLeft, RotateCcw, Users, Route as MapIconSolid } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import PlaceholderPage from "@/components/PlaceholderPage";
import OrdensServicoLista from "@/components/operacao/OrdensServicoLista";
import OcorrenciasLista from "@/components/operacao/OcorrenciasLista";
import EscalaLista from "@/components/operacao/EscalaLista";
import PodLista from "@/components/operacao/PodLista";
import RoteirizadorWeb from "@/components/operacao/RoteirizadorWeb";
import SolicitacoesClienteLista from "@/components/operacao/SolicitacoesClienteLista";
import ProtocolosDivergenciaLista from "@/components/operacao/ProtocolosDivergenciaLista";

const Operacao = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTab = searchParams.get("tab") || "os";

  const handleTabChange = (value: string) => {
    setSearchParams({ tab: value });
  };

  // Renderização condicional por aba (bugfix): cada ?tab= monta APENAS o seu
  // componente. Antes, o TabsContent da aba OS era forçado a permanecer montado
  // e a lista de Ordens de Serviço aparecia em todas as abas selecionadas.
  const renderizarConteudo = () => {
    if (currentTab === "devolucoes") return <ProtocolosDivergenciaLista />;
    switch (currentTab) {
      case "solicitacoes":
        return <SolicitacoesClienteLista />;
      case "escala":
        return <EscalaLista />;
      case "roteirizacao":
        return <RoteirizadorWeb />;
      case "ocorrencias":
        return <OcorrenciasLista />;
      case "pod":
        return <PodLista />;
      case "devolucoes":
        return (
          <PlaceholderPage
            title="Logística Reversa / Devolução"
            description="Tratamento de recusas e retornos à DOCA matriz."
            icon={RotateCcw}
            subModules={[]}
          />
        );
      case "reentregas":
        return (
          <PlaceholderPage
            title="Demandas de Reentrega"
            description="Controle sistêmico de 2ª tentativa e rotas reprocessadas."
            icon={ArrowRightLeft}
            subModules={[]}
          />
        );
      case "os":
      default:
        return <OrdensServicoLista />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <ClipboardList className="w-8 h-8 text-primary" />
            Operação
          </h1>
          <p className="text-muted-foreground">Gestão completa do ciclo operacional</p>
        </div>
      </div>

      <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="bg-card border w-full justify-start h-auto min-h-11 flex-wrap overflow-visible">
          <TabsTrigger value="solicitacoes" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <Users className="w-4 h-4 mr-2" />
            Solicitações Cliente
          </TabsTrigger>
          <TabsTrigger value="os" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <ClipboardList className="w-4 h-4 mr-2" />
            Ordens de Serviço
          </TabsTrigger>
          <TabsTrigger value="escala" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <Calendar className="w-4 h-4 mr-2" />
            Programação Operacional
          </TabsTrigger>
          <TabsTrigger value="roteirizacao" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <MapIconSolid className="w-4 h-4 mr-2" />
            Roteirizador Conexão
          </TabsTrigger>
          <TabsTrigger value="ocorrencias" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <AlertTriangle className="w-4 h-4 mr-2" />
            Ocorrências Rastreio
          </TabsTrigger>
          <TabsTrigger value="pod" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <FileCheck className="w-4 h-4 mr-2" />
            Baixas e Evidências
          </TabsTrigger>
          <TabsTrigger value="devolucoes" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <RotateCcw className="w-4 h-4 mr-2" />
            Logística Reversa
          </TabsTrigger>
          <TabsTrigger value="reentregas" className="data-[state=active]:bg-primary/10 data-[state=active]:text-primary">
            <ArrowRightLeft className="w-4 h-4 mr-2" />
            Reentregas Aprovadas
          </TabsTrigger>
        </TabsList>

        <TabsContent value={currentTab}>{renderizarConteudo()}</TabsContent>
      </Tabs>
    </div>
  );
};

export default Operacao;
