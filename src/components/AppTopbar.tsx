import { useState, useEffect, useCallback } from "react";
import {
  Bell, Search, LogOut, Radio, Truck, Clock,
  Megaphone, Inbox, Sun, Moon, X, Command, ChevronRight, Home,
  FileText, BarChart3, Settings,
  // Ícones adicionados para ROTA_TITULOS completo
  LayoutDashboard, ClipboardList, Database, Car, DollarSign,
  FileSignature, UserPlus, BrainCircuit, Library, Award,
  Umbrella, MessageSquare, Users, Smartphone, ShieldCheck,
  Network, Zap, type LucideIcon
} from "lucide-react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme } from "@/hooks/useTheme";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { contarNaoLidasTorre, inscreverMensagensTorre } from "@/services/operacaoChatService";
import { useOSSiteAlerts } from "@/hooks/useOSSiteAlerts";
import { useSolicitacoesSite } from "@/contexts/SolicitacoesSiteContext";

// Mapeamento completo de rotas reais (validadas em App.tsx) → título + ícone para o breadcrumb
const ROTA_TITULOS: Record<string, { titulo: string; icone: LucideIcon }> = {
  "/":                          { titulo: "Dashboard",                 icone: LayoutDashboard },
  "/dashboard":                 { titulo: "Dashboard Executivo",       icone: LayoutDashboard },
  "/torre-controle":            { titulo: "Torre de Controle",         icone: Radio },
  "/comercial":                 { titulo: "Gestão Comercial",          icone: FileText },
  "/cadastros":                 { titulo: "Cadastros Base",            icone: Database },
  "/operacao":                  { titulo: "Apoio Operacional",         icone: ClipboardList },
  "/os-mobile":                 { titulo: "OS Mobile (Campo)",         icone: Smartphone },
  "/controle-patio":            { titulo: "Controle de Pátio",         icone: ClipboardList },
  "/frota":                     { titulo: "Gestão de Frota",           icone: Car },
  "/combustiveis":              { titulo: "Combustíveis",              icone: Car },
  "/financeiro":                { titulo: "Gestão Financeira",         icone: DollarSign },
  "/fiscal":                    { titulo: "Fiscal & Faturamento",      icone: FileText },
  "/contratos":                 { titulo: "Contratos Automáticos",     icone: FileSignature },
  "/recrutamento":              { titulo: "Recrutamento Inteligente",  icone: UserPlus },
  "/robo-recrutamento-monitor": { titulo: "Monitor Robô Recrutamento", icone: BrainCircuit },
  "/central-ia":                { titulo: "Central de Robôs IA",       icone: BrainCircuit },
  "/ia-automacoes":             { titulo: "IA & Automações",           icone: BrainCircuit },
  "/ia-central-automacao":      { titulo: "Central de Automação",      icone: BrainCircuit },
  "/biblioteca":                { titulo: "Biblioteca Global",         icone: Library },
  "/sla":                       { titulo: "SLA e Qualidade",           icone: Award },
  "/seguros":                   { titulo: "Seguros e Risco",           icone: Umbrella },
  "/relatorios":                { titulo: "Relatórios Operacionais",   icone: BarChart3 },
  "/central-comunicacao":       { titulo: "Comunicação Inteligente",   icone: MessageSquare },
  "/comunicacao":               { titulo: "Comunicação",               icone: Megaphone },
  "/mensagens-whatsapp":        { titulo: "Mensagens WhatsApp",        icone: MessageSquare },
  "/portal-cliente":            { titulo: "Painel do Cliente",         icone: Users },
  "/app-prestador":             { titulo: "App Prestador",             icone: Smartphone },
  "/governanca":                { titulo: "Governança e TI",           icone: ShieldCheck },
  "/admin":                     { titulo: "Administração",             icone: ShieldCheck },
  "/integracoes":               { titulo: "Integrações TMS",           icone: Zap },
  "/monitor-api":               { titulo: "API e Integrações",         icone: Network },
  "/configuracoes":             { titulo: "Configurações",             icone: Settings },
  "/roteirizador":              { titulo: "Roteirizador",              icone: Truck },
};

function getBreadcrumb(path: string): { titulo: string; icone: LucideIcon }[] {
  const parts = path.split("/").filter(Boolean);
  const items: { titulo: string; icone: LucideIcon }[] = [{ titulo: "Home", icone: Home }];
  if (parts.length > 0) {
    const base = "/" + parts[0];
    const info = ROTA_TITULOS[base] || { titulo: parts[0], icone: FileText };
    items.push(info);
  }
  return items;
}

const AppTopbar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const podeOsMobile = Boolean(
    user && ["super_admin", "admin", "operador"].includes(user.role),
  );
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [searchResults, setSearchResults] = useState<
    { tipo: string; titulo: string; sub: string; path: string }[]
  >([]);
  // ALERTAS REAIS — novas OS criadas pela Cotação Express (Realtime + polling).
  const abrirOSSite = useCallback(
    (osId: string) => navigate(`/operacao?tab=os&os=${osId}`),
    [navigate],
  );
  const { notificacoes: notifs, naoLidas, marcarLida, marcarLidas } = useOSSiteAlerts({
    onAbrirOS: abrirOSSite,
    habilitado: Boolean(user),
  });
  const solicitacoesSite = useSolicitacoesSite();
  const totalSolicitacoesSite = solicitacoesSite?.total ?? 0;
  const novasSolicitacoesSite = solicitacoesSite?.novas ?? 0;
  const badgeNotificacoes = totalSolicitacoesSite + naoLidas;
  // A22 — badge real de mensagens operacionais não lidas (motorista → Torre)
  const [mensagensNaoLidas, setMensagensNaoLidas] = useState(0);

  const breadcrumb = getBreadcrumb(location.pathname);
  const paginaAtual = breadcrumb[breadcrumb.length - 1];

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "k") {
      e.preventDefault();
      setShowSearch(true);
    }
    if (e.key === "Escape") {
      setShowSearch(false);
    }
  }, []);

  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [handleKeyDown]);

  // A22 — contagem REAL de mensagens do motorista para a Torre (badge, sem mock)
  useEffect(() => {
    let active = true;
    const refresh = () => {
      contarNaoLidasTorre().then((n) => { if (active) setMensagensNaoLidas(n); });
    };
    refresh();
    const cleanup = inscreverMensagensTorre(() => refresh());
    const interval = setInterval(refresh, 30000);
    return () => { active = false; cleanup(); clearInterval(interval); };
  }, []);

  useEffect(() => {
    if (searchQuery.length < 2) { setSearchResults([]); return; }
    const q = searchQuery.toLowerCase();
    const mockDb = [
      { tipo: "OS", titulo: "OS-9982", sub: "Cliente: Votorantim", path: "/operacao?tab=os&id=OS-9982" },
      { tipo: "OS", titulo: "OS-1240", sub: "Status: Atrasada", path: "/operacao?tab=os&id=OS-1240" },
      { tipo: "Orcamento", titulo: "ORC-5541", sub: "Logistica Alpha - R$ 15.000", path: "/comercial?tab=orcamentos&id=ORC-5541" },
      { tipo: "Cliente", titulo: "Ambev S.A (Matriz)", sub: "CNPJ: 07.526.557/0001-00", path: "/comercial?tab=clientes" },
      { tipo: "Prestador", titulo: "Diego Balbino", sub: "CPF: 123.456.789-00", path: "/cadastros?tab=prestadores" },
    ];
    setSearchResults(mockDb.filter(m => m.titulo.toLowerCase().includes(q) || m.sub.toLowerCase().includes(q)));
  }, [searchQuery]);

  const handleNav = (path: string) => { setShowSearch(false); navigate(path); };
  const handleLogout = async () => { await logout(); navigate("/login"); };

  return (
    <header className="h-16 flex items-center px-6 gap-4 shrink-0 border-b border-slate-200/60 bg-white/80 backdrop-blur-sm shadow-sm">
      {/* Breadcrumb */}
      <div className="hidden md:flex items-center gap-2 text-sm min-w-0">
        {breadcrumb.map((item, i) => (
          <div key={i} className="flex items-center gap-2 shrink-0">
            {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-slate-300" />}
            {i === breadcrumb.length - 1 ? (
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-primary/10 flex items-center justify-center">
                  <item.icone className="w-3.5 h-3.5 text-primary" />
                </div>
                <span className="font-bold text-slate-800">{item.titulo}</span>
              </div>
            ) : (
              <span className="text-slate-400 hover:text-slate-600 cursor-pointer" onClick={() => i === 0 && navigate("/")}>{item.titulo}</span>
            )}
          </div>
        ))}
      </div>

      {/* Search */}
      <div className="flex-1 max-w-md relative flex items-center gap-4 ml-auto">
        <div className="relative w-full">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onFocus={() => setShowSearch(true)}
            placeholder="Buscar..."
            className="w-full pl-10 pr-16 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/30 transition-colors duration-150 ease-out"
          />
          <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1 text-[10px] text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-md border border-slate-200/60">
            <Command className="w-3 h-3" />K
          </div>
        </div>

        {showSearch && (
          <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/50" onClick={() => setShowSearch(false)}>
            <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center gap-3 p-4 border-b border-slate-100">
                <Search className="w-5 h-5 text-slate-400" />
                <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Buscar OS, cliente, prestador..." className="flex-1 bg-transparent outline-none text-slate-800" autoFocus />
                <button onClick={() => setShowSearch(false)} className="p-1 hover:bg-slate-100 rounded"><X className="w-4 h-4" /></button>
              </div>
              <div className="max-h-96 overflow-y-auto p-2">
                {searchQuery.length < 2 ? (
                  <p className="p-4 text-sm text-center text-slate-400">Digite pelo menos 2 caracteres</p>
                ) : searchResults.length === 0 ? (
                  <p className="p-4 text-sm text-center text-slate-400">Nenhum resultado</p>
                ) : (
                  searchResults.map((res, idx) => (
                    <div key={idx} className="p-3 hover:bg-slate-50 rounded-xl cursor-pointer transition" onClick={() => handleNav(res.path)}>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{res.tipo}</span>
                        <p className="text-sm font-semibold text-slate-800">{res.titulo}</p>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 truncate">{res.sub}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center gap-1">
        {/* Torre de Controle badge */}
        {location.pathname === "/torre-controle" && (
          <div className="hidden lg:flex items-center gap-1.5 bg-red-50 border border-red-200 text-red-600 px-2.5 py-1 rounded-full animate-pulse whitespace-nowrap mr-2">
            <Radio className="w-3.5 h-3.5" />
            <span className="text-[10px] font-bold uppercase tracking-wider">Ao Vivo</span>
          </div>
        )}

        {/* Acesso rápido ao módulo de campo */}
        {podeOsMobile && (
          <button
            onClick={() => navigate("/os-mobile")}
            className="hidden sm:flex items-center gap-1.5 mr-1 px-2.5 py-1.5 rounded-xl bg-orange-50 border border-orange-200 text-orange-700 hover:bg-orange-100 transition-colors duration-150 ease-out"
            title="Abrir 📱 OS Mobile (Campo)"
            aria-label="Abrir OS Mobile (Campo)"
          >
            <Smartphone className="w-4 h-4" />
            <span className="text-[11px] font-bold whitespace-nowrap">OS Mobile</span>
          </button>
        )}

        {/* Theme Toggle */}
        <button onClick={toggleTheme} className="p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors duration-150 ease-out" title={theme === "dark" ? "Modo claro" : "Modo escuro"}>
          {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Inbox — badge REAL de mensagens operacionais não lidas (A22) */}
        <button onClick={() => navigate('/torre-controle')} className="relative p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors duration-150 ease-out" title="Mensagens da Torre">
          <Inbox className="w-4 h-4" />
          {mensagensNaoLidas > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-4 h-4 flex items-center justify-center px-1 text-[9px] font-bold text-white bg-primary rounded-full">
              {mensagensNaoLidas > 99 ? "99+" : mensagensNaoLidas}
            </span>
          )}
        </button>

        {/* Comunicacao */}
        <button onClick={() => navigate('/comunicacao')} className="p-2 rounded-xl hover:bg-primary/10 text-primary transition-colors duration-150 ease-out" title="Central de Comunicação">
          <Megaphone className="w-4 h-4" />
        </button>

        {/* Notifications */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="relative p-2 rounded-xl hover:bg-slate-100 text-slate-400 hover:text-slate-600 transition-colors duration-150 ease-out"
              title={
                totalSolicitacoesSite > 0
                  ? `${totalSolicitacoesSite} solicitação(ões) de cliente aguardando`
                  : "Notificações"
              }
            >
              <Bell className="w-4 h-4" />
              {badgeNotificacoes > 0 && (
                <span className="absolute top-0.5 right-0.5 min-w-4 h-4 flex items-center justify-center px-1 text-[9px] font-bold text-white bg-red-500 rounded-full">
                  {badgeNotificacoes > 99 ? "99+" : badgeNotificacoes}
                </span>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80 rounded-2xl border-slate-200 shadow-xl">
            <DropdownMenuLabel className="flex justify-between items-center">
              <span className="text-sm font-semibold">Notificações</span>
              {naoLidas > 0 && <Button variant="ghost" size="sm" onClick={marcarLidas} className="h-6 text-[10px] font-medium">Marcar lidas</Button>}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {totalSolicitacoesSite > 0 && (
              <>
                <DropdownMenuItem
                  className="cursor-pointer items-center gap-2 bg-orange-50/70 p-3"
                  onClick={() => {
                    solicitacoesSite?.marcarTodasVistas();
                    navigate("/operacao?tab=solicitacoes");
                  }}
                >
                  <Bell className="w-4 h-4 text-orange-600" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-bold text-orange-900">
                      Abrir fila de solicitações
                    </p>
                    <p className="text-[11px] text-orange-700">
                      {totalSolicitacoesSite} aguardando despacho
                      {novasSolicitacoesSite > 0
                        ? ` · ${novasSolicitacoesSite} nova(s)`
                        : ""}
                    </p>
                  </div>
                  <ChevronRight className="w-4 h-4 text-orange-500" />
                </DropdownMenuItem>
                {(solicitacoesSite?.solicitacoes || []).slice(0, 5).map((s) => (
                  <DropdownMenuItem
                    key={s.chave}
                    className="p-3 border-b border-slate-50 cursor-pointer items-start"
                    onClick={() => {
                      solicitacoesSite?.marcarVista(s.chave);
                      if (s.tipo === "os" && s.osId) navigate(`/operacao?tab=os&os=${s.osId}`);
                      else navigate("/operacao?tab=solicitacoes");
                    }}
                  >
                    <div className="flex items-start gap-3 w-full">
                      <Truck className="mt-0.5 w-4 h-4 text-orange-500" />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold leading-tight text-slate-800 truncate">
                          {s.cliente}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500">
                          {s.rotaResumo || "Endereço não informado"}
                        </p>
                        <span className="text-[10px] text-slate-400 font-medium uppercase">
                          {s.statusLabel}
                        </span>
                      </div>
                    </div>
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            )}
            <div className="max-h-[300px] overflow-y-auto">
              {notifs.length === 0 && totalSolicitacoesSite === 0 && (
                <p className="p-6 text-center text-xs text-slate-400">Nenhuma nova OS de cliente no momento.</p>
              )}
              {notifs.map(n => (
                <DropdownMenuItem
                  key={n.id}
                  className={`p-3 border-b border-slate-50 cursor-pointer items-start ${n.lida ? 'opacity-60' : 'bg-slate-50/50'}`}
                  onClick={() => { marcarLida(n.id); navigate(`/operacao?tab=os&os=${n.osId}`); }}
                >
                  <div className="flex items-start gap-3 w-full">
                    <div className="mt-0.5">
                      {n.agendada
                        ? <Clock className="w-4 h-4 text-amber-500" />
                        : <Bell className="w-4 h-4 text-emerald-500" />}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-sm leading-tight ${n.lida ? 'font-medium' : 'font-semibold'} ${n.agendada ? 'text-amber-700' : 'text-slate-800'}`}>
                        {n.mensagem}
                      </p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-500">{n.detalhe}</p>
                      <span className="text-[10px] text-slate-400 font-medium uppercase">{n.tempo}</span>
                    </div>
                  </div>
                </DropdownMenuItem>
              ))}
            </div>
            <div className="p-2 text-center border-t border-slate-100">
              <Button variant="ghost" className="w-full text-xs h-7 text-primary">Ver Historico</Button>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* User */}
        {user && (
          <div className="flex items-center gap-2 ml-2 pl-2 border-l border-slate-200">
            <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center text-sm font-bold text-primary">
              {user.name?.charAt(0) ?? "U"}
            </div>
            <span className="text-sm font-medium text-slate-700 hidden md:block">{user.name || "Usuario"}</span>
          </div>
        )}

        {/* Logout */}
        <button onClick={handleLogout} className="p-2 rounded-xl hover:bg-red-50 text-slate-400 hover:text-red-500 transition-colors duration-150 ease-out ml-1" title="Sair">
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};

export default AppTopbar;
