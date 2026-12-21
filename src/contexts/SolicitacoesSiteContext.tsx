// ============================================================
// SOLICITAÇÕES DE CLIENTES SITE — estado global + alertas
//
// Fonte: `listarSolicitacoesSite()` (cotacoes_publicas + OS legadas).
// - Realtime em cotacoes_publicas/ordens_servico + polling de 30s;
// - Banner/sino/menu compartilham os mesmos contadores;
// - Toast de destaque (cliente, rota, horário, "Ver agora"), som opcional
//   (localStorage) e notificação nativa (quando o navegador autorizar);
// - Ciência/leitura local (localStorage), sem alterar/apagar a solicitação.
// ============================================================
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  ROTA_FILA_SOLICITACOES,
  contarSolicitacoesSite,
  lerPreferenciaSomSolicitacoesSite,
  lerVistasSolicitacoesSite,
  listarSolicitacoesSite,
  reservarAlertaSolicitacaoSite,
  salvarPreferenciaSomSolicitacoesSite,
  salvarVistasSolicitacoesSite,
  type SolicitacaoSiteItem,
} from "@/services/operacao/solicitacoesSiteService";

const INTERVALO_POLLING_MS = 30_000;

export type PermissaoNotificacao = NotificationPermission | "indisponivel";

export interface SolicitacoesSiteContextValue {
  solicitacoes: SolicitacaoSiteItem[];
  total: number;
  novas: number;
  carregando: boolean;
  somAtivo: boolean;
  alternarSom: () => void;
  notificacoesPermissao: PermissaoNotificacao;
  ativarNotificacoes: () => Promise<void>;
  marcarVista: (chave: string) => void;
  marcarTodasVistas: () => void;
  recarregar: () => Promise<void>;
}

const SolicitacoesSiteContext = createContext<SolicitacoesSiteContextValue | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useSolicitacoesSite(): SolicitacoesSiteContextValue | null {
  return useContext(SolicitacoesSiteContext);
}

const permissaoAtual = (): PermissaoNotificacao => {
  try {
    if (typeof Notification === "undefined") return "indisponivel";
    return Notification.permission;
  } catch {
    return "indisponivel";
  }
};

const tocarSomAlerta = (): void => {
  try {
    if (typeof window === "undefined") return;
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.04;
    osc.connect(gain);
    gain.connect(ctx.destination);
    const agora = ctx.currentTime;
    osc.start(agora);
    gain.gain.exponentialRampToValueAtTime(0.0001, agora + 0.35);
    osc.stop(agora + 0.36);
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // Autoplay bloqueado pelo navegador — silencioso por design.
  }
};

const notificarNavegador = (item: SolicitacaoSiteItem): void => {
  try {
    if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
    const corpo = [item.cliente, item.rotaResumo, item.agendamento].filter(Boolean).join(" · ");
    new Notification("Nova solicitação de cliente", { body: corpo });
  } catch {
    // Notificação nativa indisponível — segue sem ela.
  }
};

interface ProviderProps {
  habilitado?: boolean;
  children: ReactNode;
}

export function SolicitacoesSiteProvider({ habilitado = true, children }: ProviderProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const [solicitacoes, setSolicitacoes] = useState<SolicitacaoSiteItem[]>([]);
  const [vistas, setVistas] = useState<Set<string>>(() => lerVistasSolicitacoesSite());
  const [carregando, setCarregando] = useState(true);
  const [somAtivo, setSomAtivo] = useState<boolean>(() => lerPreferenciaSomSolicitacoesSite());
  const [notificacoesPermissao, setNotificacoesPermissao] = useState<PermissaoNotificacao>(() =>
    permissaoAtual(),
  );

  const inicializadoRef = useRef(false);
  const chavesRef = useRef<Set<string>>(new Set());
  const ativoRef = useRef(true);
  const somRef = useRef(somAtivo);
  somRef.current = somAtivo;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const solicitacoesRef = useRef<SolicitacaoSiteItem[]>(solicitacoes);
  solicitacoesRef.current = solicitacoes;
  const recarregarRef = useRef<() => Promise<void>>(async () => undefined);

  const abrirItem = useCallback((item: SolicitacaoSiteItem) => {
    if (item.tipo === "os" && item.osId) {
      navigateRef.current(`/operacao?tab=os&os=${item.osId}`);
    } else {
      navigateRef.current(ROTA_FILA_SOLICITACOES);
    }
  }, []);

  const dispararAlertaNovo = useCallback((item: SolicitacaoSiteItem) => {
    const chaveAlerta =
      item.tipo === "cotacao" ? `cotacao:${item.id}` : `os:${item.id}`;
    if (reservarAlertaSolicitacaoSite(chaveAlerta)) {
      const descricao = [
        item.cliente,
        item.rotaResumo,
        item.agendamento ? `Horário: ${item.agendamento}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      toast.warning("🚨 Nova solicitação de cliente!", {
        id: item.tipo === "cotacao" ? `nova:${item.id}` : `os-site-${item.id}`,
        description: descricao,
        duration: 60_000,
        action: {
          label: "Ver agora",
          onClick: () => abrirItem(item),
        },
        onClick: () => abrirItem(item),
      });
    }
    if (somRef.current) tocarSomAlerta();
    notificarNavegador(item);
  }, [abrirItem]);

  const carregar = useCallback(async () => {
    if (!habilitado) return;
    const lista = await listarSolicitacoesSite();
    if (!ativoRef.current) return;

    if (inicializadoRef.current) {
      for (const item of lista) {
        if (!chavesRef.current.has(item.chave)) dispararAlertaNovo(item);
      }
    }
    chavesRef.current = new Set(lista.map((item) => item.chave));
    inicializadoRef.current = true;
    setSolicitacoes(lista);
    setVistas(lerVistasSolicitacoesSite());
    setCarregando(false);
  }, [dispararAlertaNovo, habilitado]);

  recarregarRef.current = carregar;

  const marcarVista = useCallback((chave: string) => {
    setVistas((prev) => {
      if (prev.has(chave)) return prev;
      const proximo = new Set(prev);
      proximo.add(chave);
      salvarVistasSolicitacoesSite(proximo);
      return proximo;
    });
  }, []);

  const marcarTodasVistas = useCallback(() => {
    const proximo = new Set(lerVistasSolicitacoesSite());
    for (const item of solicitacoesRef.current) proximo.add(item.chave);
    salvarVistasSolicitacoesSite(proximo);
    setVistas(proximo);
  }, []);

  const alternarSom = useCallback(() => {
    setSomAtivo((prev) => {
      const proximo = !prev;
      salvarPreferenciaSomSolicitacoesSite(proximo);
      if (proximo) tocarSomAlerta();
      return proximo;
    });
  }, []);

  const ativarNotificacoes = useCallback(async () => {
    try {
      if (typeof Notification === "undefined") {
        setNotificacoesPermissao("indisponivel");
        return;
      }
      const perm = await Notification.requestPermission();
      setNotificacoesPermissao(perm);
    } catch {
      setNotificacoesPermissao(permissaoAtual());
    }
  }, []);

  useEffect(() => {
    ativoRef.current = true;
    if (!habilitado) return;

    let timerDebounce: ReturnType<typeof setTimeout> | null = null;
    const agendarRecarga = () => {
      if (timerDebounce) clearTimeout(timerDebounce);
      timerDebounce = setTimeout(() => {
        void recarregarRef.current();
      }, 700);
    };

    void recarregarRef.current();
    const polling = setInterval(() => void recarregarRef.current(), INTERVALO_POLLING_MS);

    const nomeCanal = `solicitacoes-site-global-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const canal = supabase
      .channel(nomeCanal)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "cotacoes_publicas" },
        agendarRecarga,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ordens_servico" },
        agendarRecarga,
      )
      .subscribe();

    const aoFocar = () => void recarregarRef.current();
    window.addEventListener("focus", aoFocar);
    const aoAtualizarVistas = () => setVistas(lerVistasSolicitacoesSite());
    window.addEventListener("solicitacoes-site:vistas", aoAtualizarVistas);

    return () => {
      ativoRef.current = false;
      if (timerDebounce) clearTimeout(timerDebounce);
      clearInterval(polling);
      window.removeEventListener("focus", aoFocar);
      window.removeEventListener("solicitacoes-site:vistas", aoAtualizarVistas);
      void supabase.removeChannel(canal);
    };
  }, [habilitado]);

  // Ao abrir a fila de Solicitações Cliente, as solicitações listadas passam
  // a ser consideradas vistas (sem alterar os registros no banco).
  const naFilaSolicitacoes =
    location.pathname === "/operacao" && location.search.includes("tab=solicitacoes");
  useEffect(() => {
    if (!habilitado || !naFilaSolicitacoes || solicitacoes.length === 0) return;
    marcarTodasVistas();
  }, [habilitado, naFilaSolicitacoes, solicitacoes, marcarTodasVistas]);

  const contagem = useMemo(
    () => contarSolicitacoesSite(solicitacoes, vistas),
    [solicitacoes, vistas],
  );

  const valor = useMemo<SolicitacoesSiteContextValue>(
    () => ({
      solicitacoes,
      total: contagem.total,
      novas: contagem.novas,
      carregando,
      somAtivo,
      alternarSom,
      notificacoesPermissao,
      ativarNotificacoes,
      marcarVista,
      marcarTodasVistas,
      recarregar: async () => {
        await recarregarRef.current();
      },
    }),
    [
      solicitacoes,
      contagem.total,
      contagem.novas,
      carregando,
      somAtivo,
      alternarSom,
      notificacoesPermissao,
      ativarNotificacoes,
      marcarVista,
      marcarTodasVistas,
    ],
  );

  return (
    <SolicitacoesSiteContext.Provider value={valor}>
      {children}
    </SolicitacoesSiteContext.Provider>
  );
}
