import { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Settings, Building2, Users, Table as TableIcon, Link as LinkIcon, Bell, Save, AppWindow, CheckCircle2, Copy, Shield, User, ChevronDown, Upload, Image, Palette, MessageCircle, Truck } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useLogo } from "@/hooks/useLogo";
import { CentralIntegracoes } from "@/components/configuracoes/CentralIntegracoes";
import { GeofenceConfigPanel } from "@/components/configuracoes/GeofenceConfigPanel";
import VeiculoCapacidadesConfig from "@/components/comercial/VeiculoCapacidadesConfig";
import FatorCubagemConfig from "@/components/comercial/FatorCubagemConfig";
import { MonitoramentoCombustivelCard } from "@/components/financeiro/MonitoramentoCombustivel";
import { carregarConfiguracoesSistemaComFonte, salvarConfiguracoesSistemaComFonte } from "@/services/configuracoesService";

type Permissao = "ver" | "criar" | "editar" | "excluir" | "aprovar";

interface ModuloPermissao {
  modulo: string;
  ver: boolean;
  criar: boolean;
  editar: boolean;
  excluir: boolean;
  aprobar: boolean;
}

interface Usuario {
  id: string;
  nome: string;
  email: string;
  papel: string;
  unidade: string;
  status: string;
  permissoes: ModuloPermissao[];
}

interface NotificacaoRegra {
  id: string;
  label: string;
  sistema: boolean;
  email: boolean;
  wpp: boolean;
  emailDisabled?: boolean;
  wppDisabled?: boolean;
}

const DEFAULT_NOTIFICACOES: NotificacaoRegra[] = [
  { id: 'os_criada', label: 'Nova OS Caiu no Sistema (Demanda Criada)', sistema: true, email: false, wpp: true },
  { id: 'rejeicao_motorista', label: 'Motorista Rejeitou a Oferta da Viagem', sistema: true, email: false, wpp: false, emailDisabled: true, wppDisabled: true },
  { id: 'operacao_finalizada', label: 'Operação Finalizada (Entrega com POD Realizada)', sistema: true, email: true, wpp: false },
  { id: 'ocorrencia_grave', label: 'Ocorrência Grave Submetida (Avaria, Atraso)', sistema: true, email: true, wpp: false, wppDisabled: true },
  { id: 'alerta_docs', label: 'Alerta Docs: Vencimento Hab./CRLV/ANTT próx 7d', sistema: true, email: false, wpp: true },
  { id: 'orcamento_aprovado', label: 'Orçamento foi Aprovado Web pelo Cliente', sistema: true, email: true, wpp: false, wppDisabled: true },
];

const EMPRESA_PADRAO = {
  razaoSocial: "Conexão Express Transportes LTDA",
  cnpj: "12.345.678/0001-90",
  ender: "Av Paulista, 1000 - SP",
  logo: "",
  numOS: 1045,
  numOrc: 420,
};

const modulos: { nome: string; temAprovar: boolean }[] = [
  { nome: "Dashboard Executivo", temAprovar: false },
  { nome: "Dashboard Financeiro", temAprovar: false },
  { nome: "Gestão Comercial", temAprovar: true },
  { nome: "Orçamentos", temAprovar: true },
  { nome: "Tabela de Valores", temAprovar: false },
  { nome: "Ordens de Serviço", temAprovar: true },
  { nome: "Financeiro", temAprovar: true },
  { nome: "Prestadores", temAprovar: true },
  { nome: "Clientes", temAprovar: true },
  { nome: "Relatórios", temAprovar: false },
  { nome: "Configurações", temAprovar: false },
];

const perfisPredefinidos: Record<string, ModuloPermissao[]> = {
  admin: modulos.map(m => ({ modulo: m.nome, ver: true, criar: true, editar: true, excluir: true, aprobar: m.temAprovar })),
  operador: [
    { modulo: "Dashboard Executivo", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Dashboard Financeiro", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Gestão Comercial", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Orçamentos", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Tabela de Valores", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Ordens de Serviço", ver: true, criar: true, editar: true, excluir: false, aprobar: true },
    { modulo: "Financeiro", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Prestadores", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Clientes", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Relatórios", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Configurações", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
  ],
  financeiro: [
    { modulo: "Dashboard Executivo", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Dashboard Financeiro", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Gestão Comercial", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Orçamentos", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Tabela de Valores", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Ordens de Serviço", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Financeiro", ver: true, criar: true, editar: true, excluir: false, aprobar: true },
    { modulo: "Prestadores", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Clientes", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Relatórios", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Configurações", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
  ],
  comercial: [
    { modulo: "Dashboard Executivo", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Dashboard Financeiro", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Gestão Comercial", ver: true, criar: true, editar: true, excluir: true, aprobar: true },
    { modulo: "Orçamentos", ver: true, criar: true, editar: true, excluir: true, aprobar: true },
    { modulo: "Tabela de Valores", ver: true, criar: true, editar: true, excluir: true, aprobar: false },
    { modulo: "Ordens de Serviço", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Financeiro", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Prestadores", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Clientes", ver: true, criar: true, editar: true, excluir: true, aprobar: true },
    { modulo: "Relatórios", ver: true, criar: false, editar: false, excluir: false, aprobar: false },
    { modulo: "Configurações", ver: false, criar: false, editar: false, excluir: false, aprobar: false },
  ],
  visualizador: modulos.map(m => ({ modulo: m.nome, ver: true, criar: false, editar: false, excluir: false, aprobar: false })),
};

const usuariosIniciais: Usuario[] = [
  {
    id: "1",
    nome: "Diego Balbino",
    email: "diego@exemplo.com",
    papel: "Admin",
    unidade: "Matriz (SP)",
    status: "Ativo",
    permissoes: modulos.map(m => ({ modulo: m.nome, ver: true, criar: true, editar: true, excluir: true, aprobar: m.temAprovar })),
  },
  {
    id: "2",
    nome: "João Silva",
    email: "joao.op@exemplo.com",
    papel: "Operador",
    unidade: "Matriz (SP)",
    status: "Ativo",
    permissoes: perfisPredefinidos.operador,
  },
  {
    id: "3",
    nome: "Maria Santos",
    email: "maria.fin@exemplo.com",
    papel: "Financeiro",
    unidade: "Filial RJ",
    status: "Ativo",
    permissoes: perfisPredefinidos.financeiro,
  },
  {
    id: "4",
    nome: "Carlos Oliveira",
    email: "carlos.com@exemplo.com",
    papel: "Comercial",
    unidade: "Matriz (SP)",
    status: "Ativo",
    permissoes: perfisPredefinidos.comercial,
  },
];

export default function Configuracoes() {
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTab = searchParams.get("tab") || "empresa";

  const handleTabChange = (val: string) => setSearchParams({ tab: val });
  const [saving, setSaving] = useState(false);
  const [usuarios, setUsuarios] = useState<Usuario[]>(usuariosIniciais);
  const [usuarioEditando, setUsuarioEditando] = useState<string | null>(null);
  const { config: identidadeVisual, saveConfig } = useLogo();

  const [empresa, setEmpresa] = useState(EMPRESA_PADRAO);
  const [notificacoes, setNotificacoes] = useState<NotificacaoRegra[]>(DEFAULT_NOTIFICACOES);
  const [carregandoConfigs, setCarregandoConfigs] = useState(true);
  const [modoLocalStorage, setModoLocalStorage] = useState(false);
  const [logoPreview, setLogoPreview] = useState("");
  const [logoDarkPreview, setLogoDarkPreview] = useState("");

  useEffect(() => {
    setLogoPreview(identidadeVisual.logoUrl);
    setLogoDarkPreview(identidadeVisual.logoDarkUrl);
  }, [identidadeVisual.logoUrl, identidadeVisual.logoDarkUrl]);

  useEffect(() => {
    const loadSettings = async () => {
      setCarregandoConfigs(true);
      try {
        const result = await carregarConfiguracoesSistemaComFonte(["empresa", "usuarios", "notificacoes"]);
        const settings = result.data ?? {};

        setModoLocalStorage(result.source === "local");

        if (settings.empresa) {
          setEmpresa({ ...EMPRESA_PADRAO, ...settings.empresa });
        }

        if (Array.isArray(settings.usuarios) && settings.usuarios.length > 0) {
          setUsuarios(settings.usuarios);
        }

        if (Array.isArray(settings.notificacoes) && settings.notificacoes.length > 0) {
          setNotificacoes(DEFAULT_NOTIFICACOES.map((item) => {
            const saved = settings.notificacoes.find((savedItem: any) => savedItem.id === item.id);
            return saved ? { ...item, ...saved } : item;
          }));
        }
      } catch (error) {
        console.warn("Falha ao carregar configurações do Supabase:", error);
        setModoLocalStorage(true);
      }
      setCarregandoConfigs(false);
    };

    loadSettings();
  }, []);

  const onSave = async () => {
    setSaving(true);
    const result = await salvarConfiguracoesSistemaComFonte({
      empresa,
      usuarios,
      notificacoes,
    });

    setSaving(false);
    setModoLocalStorage(result.source === "local");

    if (result.success) {
      toast.success(result.source === "local" ? "Configurações salvas localmente (modo offline)." : "Configurações salvas.");
    } else {
      toast.error("Erro ao salvar configurações. Tente novamente.");
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>, isDark: boolean = false) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 2 * 1024 * 1024) {
      toast.error("Arquivo muito grande. Máximo 2MB.");
      return;
    }

    if (!file.type.match(/image\/(png|svg\+xml|jpg|jpeg)/)) {
      toast.error("Formato inválido. Use PNG, SVG ou JPG.");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const base64 = ev.target?.result as string;
      if (isDark) {
        setLogoDarkPreview(base64);
        saveConfig({ logoDarkUrl: base64 });
      } else {
        setLogoPreview(base64);
        saveConfig({ logoUrl: base64 });
      }
      toast.success("Logo carregado com sucesso!");
    };
    reader.readAsDataURL(file);
  };

  const handleCorChange = (cor: 'corPrimaria' | 'corSecundaria', value: string) => {
    saveConfig({ [cor]: value });
  };

  const handleNomeFantasiaChange = (value: string) => {
    saveConfig({ nomeFantasia: value });
  };

  const toggleLogoUso = (uso: keyof typeof identidadeVisual.logoUsos) => {
    saveConfig({
      logoUsos: {
        ...identidadeVisual.logoUsos,
        [uso]: !identidadeVisual.logoUsos[uso]
      }
    });
  };

  const togglePermissao = (usuarioId: string, modulo: string, permissao: string) => {
    setUsuarios(prev => prev.map(u => {
      if (u.id !== usuarioId) return u;
      return {
        ...u,
        permissoes: u.permissoes.map(p => {
          if (p.modulo !== modulo) return p;
          return { ...p, [permissao]: !p[permissao as keyof ModuloPermissao] };
        }),
      };
    }));
  };

  const aplicarPerfil = (usuarioId: string, perfil: string) => {
    const novoPerfil = perfisPredefinidos[perfil];
    if (!novoPerfil) return;
    
    setUsuarios(prev => prev.map(u => {
      if (u.id !== usuarioId) return u;
      return { ...u, permissoes: [...novoPerfil] };
    }));
    toast.success(`Perfil ${perfil} aplicado com sucesso.`);
  };

  interface IntegracaoCardProps {
    title: string;
    status: string;
    infos: string;
    children: React.ReactNode;
  }

  const IntegracaoCard = ({ title, status, infos, children }: IntegracaoCardProps) => (
    <Card className="relative overflow-hidden">
      <div className={`absolute top-0 right-0 py-1 px-3 rounded-bl-xl text-[10px] font-bold uppercase text-white ${status === 'connected' ? 'bg-green-500' : 'bg-slate-500'}`}>
        {status === 'connected' ? 'Conectado' : 'Desconectado'}
      </div>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription className="text-xs">{infos}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {children}
      </CardContent>
    </Card>
  );

  const usuarioAtual = usuarios.find(u => u.id === usuarioEditando);

  return (
    <div className="space-y-6 max-w-[1400px] mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <Settings className="w-8 h-8 text-primary" /> Painel de Configurações
          </h1>
          <p className="text-muted-foreground">Parâmetros gerais, integrações, usuários e notificações.</p>
          {modoLocalStorage && !carregandoConfigs ? (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span className="font-medium">Modo offline ativo</span>
              <span>As alterações serão salvas em localStorage até que o Supabase volte a responder.</span>
            </div>
          ) : null}
        </div>
        <Button className="bg-orange-500 hover:bg-orange-600 text-white" disabled={saving || carregandoConfigs} onClick={onSave}><Save className="w-4 h-4 mr-2"/> Salvar Alterações</Button>
      </div>

      <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
        <TabsList className="mb-4 justify-start overflow-x-auto flex-wrap">
           <TabsTrigger value="empresa" className="gap-2"><Building2 className="w-4 h-4"/>Dados Empresa</TabsTrigger>
           <TabsTrigger value="identidade" className="gap-2"><Palette className="w-4 h-4"/>Identidade Visual</TabsTrigger>
           <TabsTrigger value="usuarios" className="gap-2"><Users className="w-4 h-4"/>Usuários e Perfis</TabsTrigger>
           <TabsTrigger value="tabela" className="gap-2"><TableIcon className="w-4 h-4"/>Tab. de Valores</TabsTrigger>
           <TabsTrigger value="veiculos" className="gap-2"><Truck className="w-4 h-4"/>Veículos</TabsTrigger>
           <TabsTrigger value="integracoes" className="gap-2"><LinkIcon className="w-4 h-4"/>Integrações Básicas</TabsTrigger>
           <TabsTrigger value="central-integracoes" className="gap-2"><AppWindow className="w-4 h-4"/>Central de Integrações</TabsTrigger>
           <TabsTrigger value="notificacoes" className="gap-2"><Bell className="w-4 h-4"/>Notificações</TabsTrigger>
           <TabsTrigger value="geofencing" className="gap-2"><Shield className="w-4 h-4"/>Geofencing & Torre</TabsTrigger>
        </TabsList>

        {/* --- EMPRESA --- */}
        <TabsContent value="empresa" className="pt-4">
           <Card>
             <CardHeader><CardTitle className="text-lg">Dados Básicos Operacionais</CardTitle></CardHeader>
             <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1"><Label>Razão Social</Label><Input value={empresa.razaoSocial} onChange={(e)=>setEmpresa({...empresa, razaoSocial:e.target.value})} /></div>
                <div className="space-y-1"><Label>CNPJ</Label><Input value={empresa.cnpj} onChange={(e)=>setEmpresa({...empresa, cnpj:e.target.value})} /></div>
                <div className="space-y-1 md:col-span-2"><Label>Endereço Matriz</Label><Input value={empresa.ender} onChange={(e)=>setEmpresa({...empresa, ender:e.target.value})} /></div>
                
                <div className="md:col-span-2 border-t pt-4 mt-2">
                  <h4 className="text-sm font-semibold mb-4 text-primary">Numeração Automática dos Documentos</h4>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-1"><Label>Próximo Número OS</Label><Input type="number" value={empresa.numOS} onChange={(e)=>setEmpresa({...empresa, numOS:Number(e.target.value)})} /></div>
                    <div className="space-y-1"><Label>Próximo Número Orçamento</Label><Input type="number" value={empresa.numOrc} onChange={(e)=>setEmpresa({...empresa, numOrc:Number(e.target.value)})} /></div>
                  </div>
                </div>
             </CardContent>
           </Card>
        </TabsContent>

        {/* --- IDENTIDADE VISUAL --- */}
        <TabsContent value="identidade" className="pt-4 space-y-6">
           <Card>
             <CardHeader>
               <CardTitle className="text-lg flex items-center gap-2">
                 <Palette className="w-5 h-5 text-primary" />
                 Identidade Visual da Empresa
               </CardTitle>
               <CardDescription>Configure o logo, cores e nome fantasia que aparecerão nos documentos e no sistema.</CardDescription>
             </CardHeader>
             <CardContent className="space-y-6">
               
               <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                 <div className="space-y-4">
                   <Label className="text-sm font-semibold">Logo Principal (PNG/SVG, máx 2MB)</Label>
                   <div className="border-2 border-dashed rounded-lg p-4 text-center hover:bg-slate-50 transition">
                     {logoPreview ? (
                       <div className="relative">
                         <img src={logoPreview} alt="Logo Preview" className="max-h-32 mx-auto object-contain" />
                         <Button variant="outline" size="sm" className="mt-2" onClick={() => { setLogoPreview(''); saveConfig({ logoUrl: '' }); }}>
                           Remover
                         </Button>
                       </div>
                     ) : (
                       <>
                         <Image className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                         <Input 
                           type="file" 
                           accept="image/png,image/svg+xml,image/jpeg" 
                           className="hidden" 
                           id="logo-upload"
                           onChange={(e) => handleLogoUpload(e, false)}
                         />
                         <Label htmlFor="logo-upload" className="cursor-pointer text-sm text-primary hover:underline">
                           Clique para fazer upload
                         </Label>
                       </>
                     )}
                   </div>
                 </div>

                 <div className="space-y-4">
                   <Label className="text-sm font-semibold">Logo Versão Escura (para fundo escuro)</Label>
                   <div className="border-2 border-dashed rounded-lg p-4 text-center hover:bg-slate-50 transition bg-slate-900">
                     {logoDarkPreview ? (
                       <div className="relative">
                         <img src={logoDarkPreview} alt="Logo Dark Preview" className="max-h-32 mx-auto object-contain" />
                         <Button variant="outline" size="sm" className="mt-2" onClick={() => { setLogoDarkPreview(''); saveConfig({ logoDarkUrl: '' }); }}>
                           Remover
                         </Button>
                       </div>
                     ) : (
                       <>
                         <Image className="w-10 h-10 mx-auto text-slate-600 mb-2" />
                         <Input 
                           type="file" 
                           accept="image/png,image/svg+xml,image/jpeg" 
                           className="hidden" 
                           id="logo-dark-upload"
                           onChange={(e) => handleLogoUpload(e, true)}
                         />
                         <Label htmlFor="logo-dark-upload" className="cursor-pointer text-sm text-slate-300 hover:underline">
                           Clique para fazer upload
                         </Label>
                       </>
                     )}
                   </div>
                 </div>
               </div>

               <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                 <div className="space-y-2">
                   <Label>Cor Primária</Label>
                   <div className="flex gap-2">
                     <Input 
                       type="color" 
                       value={identidadeVisual.corPrimaria} 
                       onChange={(e) => handleCorChange('corPrimaria', e.target.value)}
                       className="w-12 h-10 p-1 cursor-pointer"
                     />
                     <Input 
                       value={identidadeVisual.corPrimaria} 
                       onChange={(e) => handleCorChange('corPrimaria', e.target.value)}
                       className="flex-1"
                     />
                   </div>
                 </div>
                 <div className="space-y-2">
                   <Label>Cor Secundária</Label>
                   <div className="flex gap-2">
                     <Input 
                       type="color" 
                       value={identidadeVisual.corSecundaria} 
                       onChange={(e) => handleCorChange('corSecundaria', e.target.value)}
                       className="w-12 h-10 p-1 cursor-pointer"
                     />
                     <Input 
                       value={identidadeVisual.corSecundaria} 
                       onChange={(e) => handleCorChange('corSecundaria', e.target.value)}
                       className="flex-1"
                     />
                   </div>
                 </div>
                 <div className="space-y-2">
                   <Label>Nome Fantasia</Label>
                   <Input 
                     value={identidadeVisual.nomeFantasia} 
                     onChange={(e) => handleNomeFantasiaChange(e.target.value)}
                     placeholder="Nome que aparece nos documentos"
                   />
                 </div>
               </div>

             </CardContent>
           </Card>

           <Card>
             <CardHeader>
               <CardTitle className="text-lg">Uso do Logo</CardTitle>
               <CardDescription>Selecione onde o logo da empresa deve aparecer.</CardDescription>
             </CardHeader>
             <CardContent>
               <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                 {[
                   { key: 'telaLogin', label: 'Tela de login' },
                   { key: 'sidebar', label: 'Sidebar do sistema' },
                   { key: 'relatoriosPdf', label: 'Relatórios PDF' },
                   { key: 'contratosPdf', label: 'Contratos PDF' },
                   { key: 'recibosPdf', label: 'Recibos PDF' },
                   { key: 'orcamentosPdf', label: 'Orçamentos PDF' },
                   { key: 'paginaRastreio', label: 'Página de rastreio pública' },
                   { key: 'emailsAutomaticos', label: 'Emails automáticos' },
                 ].map((uso) => (
                   <div key={uso.key} className="flex items-center gap-2 p-3 border rounded-lg">
                     <Checkbox 
                       id={uso.key}
                       checked={identidadeVisual.logoUsos[uso.key as keyof typeof identidadeVisual.logoUsos]}
                       onCheckedChange={() => toggleLogoUso(uso.key as keyof typeof identidadeVisual.logoUsos)}
                     />
                     <Label htmlFor={uso.key} className="text-sm cursor-pointer">
                       {uso.label}
                     </Label>
                   </div>
                 ))}
               </div>
             </CardContent>
           </Card>

           <Card>
             <CardHeader>
               <CardTitle className="text-lg">Preview</CardTitle>
             </CardHeader>
             <CardContent>
               <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                 <div className="p-4 border rounded-lg" style={{ backgroundColor: identidadeVisual.corSecundaria }}>
                   <p className="text-xs text-white/70 mb-2">Sidebar / Fundo Escuro</p>
                   {logoDarkPreview ? (
                     <img src={logoDarkPreview} alt="Logo" className="h-12 object-contain" />
                   ) : (
                     <p className="text-white font-bold">{identidadeVisual.nomeFantasia}</p>
                   )}
                 </div>
                 <div className="p-4 border rounded-lg bg-white">
                   <p className="text-xs text-muted-foreground mb-2">Documentos / Fundo Claro</p>
                   {logoPreview ? (
                     <img src={logoPreview} alt="Logo" className="h-12 object-contain" />
                   ) : (
                     <p className="text-slate-900 font-bold">{identidadeVisual.nomeFantasia}</p>
                   )}
                 </div>
                 <div className="p-4 border rounded-lg" style={{ backgroundColor: identidadeVisual.corPrimaria }}>
                   <p className="text-xs text-white/70 mb-2">Destaque / Botões</p>
                   <Button style={{ backgroundColor: identidadeVisual.corPrimaria }}>Botão Primário</Button>
                 </div>
               </div>
             </CardContent>
           </Card>
        </TabsContent>

        {/* --- USUARIOS E PERFIS --- */}
        <TabsContent value="usuarios" className="pt-4 space-y-4">
           <Card>
             <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg">Equipe Conectada</CardTitle>
                  <CardDescription>Gerencie quem tem acesso ao ERP e aos escopos.</CardDescription>
                </div>
                <Button variant="outline" onClick={() => toast("Convite disparado por e-mail via Supabase Auth.")}>Convidar Usuário</Button>
             </CardHeader>
             <CardContent>
               <Table>
                 <TableHeader><TableRow><TableHead>Nome</TableHead><TableHead>Papel Funcional</TableHead><TableHead>Unidade</TableHead><TableHead>Status</TableHead><TableHead className="w-[100px]">Ações</TableHead></TableRow></TableHeader>
                 <TableBody>
                   {usuarios.map((u) => (
                     <TableRow key={u.id}>
                       <TableCell>
                         <div className="font-medium">{u.nome}</div>
                         <div className="text-xs text-muted-foreground">{u.email}</div>
                       </TableCell>
                       <TableCell><Badge>{u.papel}</Badge></TableCell>
                       <TableCell>{u.unidade}</TableCell>
                       <TableCell><span className="text-xs text-green-600 font-bold">{u.status}</span></TableCell>
                       <TableCell>
                         <Button variant="ghost" size="sm" onClick={() => setUsuarioEditando(usuarioEditando === u.id ? null : u.id)}>
                           <Shield className="w-4 h-4" />
                         </Button>
                       </TableCell>
                     </TableRow>
                   ))}
                 </TableBody>
               </Table>
             </CardContent>
           </Card>
           
           {/* Controle de Acesso por Módulo */}
           <Card>
             <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-lg flex items-center gap-2">
                    <Shield className="w-5 h-5 text-primary" />
                    Controle de Acesso por Módulo
                  </CardTitle>
                  <CardDescription>Gerencie permissões específicas para cada usuário.</CardDescription>
                </div>
                {usuarioEditando && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline" size="sm">
                        Aplicar perfil padrão <ChevronDown className="w-4 h-4 ml-2" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      <DropdownMenuItem onClick={() => aplicarPerfil(usuarioEditando, "admin")}>
                        Admin - Acesso total
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => aplicarPerfil(usuarioEditando, "operador")}>
                        Operador - Operação + OS + Programação Operacional
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => aplicarPerfil(usuarioEditando, "financeiro")}>
                        Financeiro - Financeiro + Relatórios
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => aplicarPerfil(usuarioEditando, "comercial")}>
                        Comercial - Comercial + Clientes
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => aplicarPerfil(usuarioEditando, "visualizador")}>
                        Visualizador - Somente leitura
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
             </CardHeader>
             <CardContent className="overflow-x-auto">
                {usuarioEditando ? (
                  <div>
                    <div className="flex items-center gap-2 mb-4 p-3 bg-muted rounded-lg">
                      <User className="w-5 h-5" />
                      <span className="font-medium">{usuarioAtual?.nome}</span>
                      <Badge variant="outline">{usuarioAtual?.papel}</Badge>
                    </div>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-[200px]">Módulo</TableHead>
                          <TableHead className="text-center w-[80px]">Ver</TableHead>
                          <TableHead className="text-center w-[80px]">Criar</TableHead>
                          <TableHead className="text-center w-[80px]">Editar</TableHead>
                          <TableHead className="text-center w-[80px]">Excluir</TableHead>
                          <TableHead className="text-center w-[80px]">Aprovar</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {usuarioAtual?.permissoes.map((p) => {
                          const moduloInfo = modulos.find(m => m.nome === p.modulo);
                          return (
                            <TableRow key={p.modulo}>
                              <TableCell className="font-medium">{p.modulo}</TableCell>
                              <TableCell className="text-center">
                                <Checkbox 
                                  checked={p.ver} 
                                  onCheckedChange={() => togglePermissao(usuarioEditando, p.modulo, "ver")} 
                                />
                              </TableCell>
                              <TableCell className="text-center">
                                <Checkbox 
                                  checked={p.criar} 
                                  onCheckedChange={() => togglePermissao(usuarioEditando, p.modulo, "criar")} 
                                />
                              </TableCell>
                              <TableCell className="text-center">
                                <Checkbox 
                                  checked={p.editar} 
                                  onCheckedChange={() => togglePermissao(usuarioEditando, p.modulo, "editar")} 
                                />
                              </TableCell>
                              <TableCell className="text-center">
                                <Checkbox 
                                  checked={p.excluir} 
                                  onCheckedChange={() => togglePermissao(usuarioEditando, p.modulo, "excluir")} 
                                />
                              </TableCell>
                              <TableCell className="text-center">
                                {moduloInfo?.temAprovar ? (
                                  <Checkbox 
                                    checked={p.aprobar} 
                                    onCheckedChange={() => togglePermissao(usuarioEditando, p.modulo, "aprobar" as Permissao)} 
                                  />
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                ) : (
                  <div className="text-center py-10 text-muted-foreground">
                    <Shield className="w-12 h-12 mx-auto mb-3 opacity-50" />
                    <p>Selecione um usuário na tabela acima para editar suas permissões.</p>
                  </div>
                )}
             </CardContent>
           </Card>
        </TabsContent>

        {/* --- TABELA DE VALORES --- */}
        <TabsContent value="tabela" className="pt-4 space-y-4">
           <MonitoramentoCombustivelCard />
           
           <Card>
             <CardHeader>
                <CardTitle className="text-lg">Tabelas Ativas para Cálculo Automático</CardTitle>
                <CardDescription>Para criar e editar as tabelas e regras de frete e pedágio, utilize o módulo Comercial {">"} Tabela de Valores.</CardDescription>
             </CardHeader>
             <CardContent>
                <div className="text-center py-10 border-dashed border-2 rounded-xl text-muted-foreground bg-muted/10">
                   Você pode mapear regras condicionalmente dentro do módulo Comercial. Suas tabelas cadastradas ativam diretamente os cálculos de viagem e repasse.
                </div>
             </CardContent>
           </Card>
        </TabsContent>

        {/* --- INTEGRACOES --- */}
        <TabsContent value="integracoes" className="pt-4">
           <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <IntegracaoCard title="Supabase & Realtime" infos="Banco de dados, auth e storage PWA" status="connected">
                 <div className="flex items-center gap-2 text-sm text-green-700 bg-green-50 p-2 rounded">
                    <CheckCircle2 className="w-4 h-4"/> Sincronizado dinamicamente via WebSockets.
                 </div>
              </IntegracaoCard>
              <IntegracaoCard title="DreamFlow App Motorista" infos="Sincronia das viagens do App PWA com a Torre" status="disconnected">
                 <div className="space-y-2">
                    <div className="space-y-1"><Label className="text-xs">Chave de API (Secret)</Label><Input type="password" placeholder="df_live_xxxxxxxxxx" /></div>
                    <div className="space-y-1"><Label className="text-xs">Webhook URL</Label><Input placeholder="https://api.supabase.co/..." /></div>
                 </div>
              </IntegracaoCard>
              <IntegracaoCard title="WhatsApp Business" infos="Disparos massivos de status pros clientes API Meta" status="disconnected">
                 <div className="space-y-2">
                    <div className="space-y-1"><Label className="text-xs">Token de Acesso Mínimo</Label><Input type="password" placeholder="EAAB..." /></div>
                 </div>
              </IntegracaoCard>
              <IntegracaoCard title="SEFAZ e Prefeituras Integradas" infos="Emissão autônoma a partir do botão 'Gerar da OS'" status="disconnected">
                 <div className="space-y-2 text-center py-4 bg-muted/20 border-dashed border rounded">
                    <Badge variant="secondary" className="mb-2">Em Breve</Badge>
                    <p className="text-xs text-muted-foreground">Módulo de assinatura A1 / A3 digital a ser homologado na API Sefaz/Cidades correspondente.</p>
                 </div>
              </IntegracaoCard>
              
              <Card className="md:col-span-2 border-primary/20 bg-primary/5">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2"><AppWindow className="w-5 h-5 text-primary"/> Portal do Cliente White-Label</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2">
                    <Input readOnly value="https://express-hub.web.app/portal-cliente" className="bg-white" />
                    <Button variant="outline" className="shrink-0"><Copy className="w-4 h-4 mr-2"/> Copiar Link</Button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-2">Os clientes farão login neste endereço exclusivamente com os e-mails liberados lá no /cadastros/clientes.</p>
                </CardContent>
              </Card>
           </div>
        </TabsContent>

        {/* --- CENTRAL DE INTEGRAÇÕES --- */}
        <TabsContent value="central-integracoes" className="pt-4">
           <CentralIntegracoes />
        </TabsContent>

        {/* --- VEÍCULOS (capacidades + fator de cubagem — COM-CARGA-03/04) --- */}
        <TabsContent value="veiculos" className="pt-4 space-y-6">
           <VeiculoCapacidadesConfig />
           <FatorCubagemConfig />
        </TabsContent>

        {/* --- NOTIFICAÇÕES --- */}
        <TabsContent value="notificacoes" className="pt-4">
           <Card>
             <CardHeader>
               <CardTitle>Regras do Sino e Notificações</CardTitle>
               <CardDescription>Quais eventos alertarão a Torre via banco Realtime e quais disparam externamente?</CardDescription>
             </CardHeader>
             <CardContent>
                <Table>
                   <TableHeader><TableRow><TableHead>Evento Crítico</TableHead><TableHead className="text-center">Sino (Sistema)</TableHead><TableHead className="text-center">E-Mail (Cliente)</TableHead><TableHead className="text-center">WPP (Motorista)</TableHead></TableRow></TableHeader>
                   <TableBody>
                     {notificacoes.map((item) => (
                       <TableRow key={item.id}>
                         <TableCell className="font-medium text-sm">{item.label}</TableCell>
                         <TableCell className="text-center">
                           <Switch
                             checked={item.sistema}
                             onCheckedChange={(value) => setNotificacoes((prev) => prev.map((row) => row.id === item.id ? { ...row, sistema: value as boolean } : row))}
                           />
                         </TableCell>
                         <TableCell className="text-center">
                           <Switch
                             checked={item.email}
                             disabled={item.emailDisabled}
                             onCheckedChange={(value) => setNotificacoes((prev) => prev.map((row) => row.id === item.id ? { ...row, email: value as boolean } : row))}
                           />
                         </TableCell>
                         <TableCell className="text-center">
                           <Switch
                             checked={item.wpp}
                             disabled={item.wppDisabled}
                             onCheckedChange={(value) => setNotificacoes((prev) => prev.map((row) => row.id === item.id ? { ...row, wpp: value as boolean } : row))}
                           />
                         </TableCell>
                       </TableRow>
                     ))}
                   </TableBody>
                </Table>
             </CardContent>
           </Card>
         </TabsContent>

        {/* --- GEOFENCING & TORRE --- */}
        <TabsContent value="geofencing" className="pt-4">
          <GeofenceConfigPanel escopo="transportadora" />
        </TabsContent>

      </Tabs>
    </div>
  );
}
