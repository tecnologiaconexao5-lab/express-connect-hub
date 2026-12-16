import { useState, useEffect, useCallback } from "react";
import { Search, Plus, Star, ChevronLeft, ChevronRight, Filter, Copy, Check, Eye, Trash2, AlertTriangle, CheckCircle2, Smartphone, Phone, Clock, Truck } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Prestador, VeiculoPrestador, TIPO_PARCEIRO_LABEL, TIPO_PARCEIRO_COR, STATUS_LABEL, STATUS_COR, TIPO_VEICULO_LABEL, normalizarStatusPrestador, statusAliases } from "./types";
import { formatarCpfCnpj, formatarTelefone } from "@/lib/formatacaoCadastros";
import { supabase } from "@/lib/supabase";
import { validarSenhaExclusaoAdmin } from "@/lib/adminPassword";
import { toast } from "sonner";
import { fromPrestadorRow, PrestadorRow } from "@/lib/dbMappers";
import { formatarDataBR, formatarHoraBR } from "@/lib/formatDates";
import { useAuth } from "@/contexts/AuthContext";
import { ProgressiveBlocksLoader } from "@/components/ui/ProgressiveBlocksLoader";
import { AprovarPrestadorModal } from "./AprovarPrestadorModal";
import { CONDICOES_AGUARDANDO_VALIDACAO, FILTRO_AGUARDANDO_VALIDACAO, STATUS_VALIDACAO_QUERY } from "@/lib/prestadoresPendentes";
import { obterPrestadoresCache, definirPrestadoresCache } from "@/lib/prestadoresCache";

interface Props {
  onSelect: (p: Prestador) => void;
  onNew: () => void;
  refreshKey?: number;
}

const PAGE_SIZE = 25;

const safeSplit = (value: unknown, separator: string) =>
  String(value || "").split(separator).filter(Boolean);

const getInitials = (name: string) => safeSplit(name, " ").map((n: string) => n[0]).slice(0, 2).join("");

const getVisiblePages = (current: number, total: number): (number | "...")[] => {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "...")[] = [];
  pages.push(1);
  if (current > 3) pages.push("...");
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  if (current < total - 2) pages.push("...");
  pages.push(total);
  return pages;
};

const PrestadoresLista = ({ onSelect, onNew, refreshKey }: Props) => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [busca, setBusca] = useState("");
  const [statusFilter, setStatusFilter] = useState(() =>
    searchParams.get("status") === STATUS_VALIDACAO_QUERY ? STATUS_VALIDACAO_QUERY : "todos",
  );
  const [tipoFilter, setTipoFilter] = useState("todos");
  const [regiaoFilter, setRegiaoFilter] = useState("todos");
  const [scoreFilter, setScoreFilter] = useState("todos");
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [showFilters, setShowFilters] = useState(false);
  const [prestadores, setPrestadores] = useState<Prestador[]>(() => obterPrestadoresCache() || []);
  const [ordenacao, setOrdenacao] = useState<"nome_az" | "recentes">("nome_az");
  const [isLoading, setIsLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [quickViewPrestador, setQuickViewPrestador] = useState<Prestador | null>(null);
  const [deletePrestador, setDeletePrestador] = useState<Prestador | null>(null);
  const [adminPassword, setAdminPassword] = useState("");
  // Contador de cadastros aguardando validação (regra única do Dashboard/lista).
  const [appPendingCount, setAppPendingCount] = useState(0);
  const [pendentesApp, setPendentesApp] = useState<Array<{
    id: string;
    nome: string;
    telefone: string;
    veiculo: string;
    placa: string;
    criadoEm: string;
  }>>([]);
  const [prestadorAprovar, setPrestadorAprovar] = useState<Prestador | null>(null);

  const fetchPrestadores = useCallback(async () => {
    try {
      setIsLoading(true);
      setFetchError(null);

      // 1. Build base query with search + filters for COUNT
      let countQuery = supabase.from("prestadores").select("*", { count: "exact", head: true });
      let dataQuery = supabase.from("prestadores").select("*");

      const trimmedBusca = busca.trim();
      const condicoesBusca: string[] = [];
      if (trimmedBusca) {
        const pattern = `%${trimmedBusca}%`;
        condicoesBusca.push(
          `nome_completo.ilike.${pattern}`,
          `cpf_cnpj.ilike.${pattern}`,
          `telefone.ilike.${pattern}`,
          `whatsapp.ilike.${pattern}`,
          `email.ilike.${pattern}`,
          `regiao_principal.ilike.${pattern}`,
          `tipo_parceiro.ilike.${pattern}`,
          `status.ilike.${pattern}`,
          `origem_cadastro.ilike.${pattern}`,
        );
      }

      if (statusFilter === STATUS_VALIDACAO_QUERY) {
        // Filtro unificado de "aguardando validação" — mesma regra do banner do
        // Dashboard. Combina busca + critérios de pendência numa ÚNICA chamada
        // .or() (PostgREST não aceita múltiplos parâmetros 'or').
        const grupos: string[] = [];
        if (condicoesBusca.length > 0) grupos.push(`or(${condicoesBusca.join(",")})`);
        grupos.push(`or(${CONDICOES_AGUARDANDO_VALIDACAO.join(",")})`);
        const filtroPendentes = grupos.length === 1 ? grupos[0] : `and(${grupos.join(",")})`;
        countQuery = countQuery.or(filtroPendentes);
        dataQuery = dataQuery.or(filtroPendentes);
      } else {
        if (condicoesBusca.length > 0) {
          const orFilter = condicoesBusca.join(",");
          countQuery = countQuery.or(orFilter);
          dataQuery = dataQuery.or(orFilter);
        }
        if (statusFilter === "inativos_bloqueados") {
          countQuery = countQuery.in("status", ["inativo", "bloqueado"]);
          dataQuery = dataQuery.in("status", ["inativo", "bloqueado"]);
        } else if (statusFilter !== "todos") {
          // E2E-05D — aceita aliases: 'analise' cobre 'em_analise'; 'ativo' cobre 'aprovado'.
          countQuery = countQuery.in("status", statusAliases(statusFilter));
          dataQuery = dataQuery.in("status", statusAliases(statusFilter));
        }
      }
      if (tipoFilter !== "todos") {
        countQuery = countQuery.eq("tipo_parceiro", tipoFilter);
        dataQuery = dataQuery.eq("tipo_parceiro", tipoFilter);
      }
      if (regiaoFilter !== "todos") {
        countQuery = countQuery.eq("regiao_principal", regiaoFilter);
        dataQuery = dataQuery.eq("regiao_principal", regiaoFilter);
      }
      if (scoreFilter !== "todos") {
        const minScore = Number(scoreFilter);
        countQuery = countQuery.gte("score_interno", minScore);
        dataQuery = dataQuery.gte("score_interno", minScore);
      }

      // 2. Get filtered total count
      const { count, error: countError } = await countQuery;
      if (countError) throw countError;
      const total = count ?? 0;
      setTotalCount(total);

      // Contador real (banco) de cadastros AGUARDANDO VALIDAÇÃO — regra ÚNICA
      // compartilhada com o banner do Dashboard (ver prestadoresPendentes.ts).
      // Falha aqui NÃO pode derrubar a listagem: try/catch isolado.
      try {
        const [pendentesAppRes, totalAguardando] = await Promise.all([
          supabase
            .from("prestadores")
            .select(
              "id, nome_completo, telefone, whatsapp, created_at, status, origem, origem_cadastro, auth_user_id, categoria_veiculo, placa",
            )
            .or("origem_cadastro.eq.app_motorista,origem.eq.app_prestador,auth_user_id.not.is.null")
            .in("status", ["analise", "em_analise", "aguardando_validacao", "pendente"])
            .order("created_at", { ascending: false })
            .limit(12),
          supabase
            .from("prestadores")
            .select("*", { count: "exact", head: true })
            .or(FILTRO_AGUARDANDO_VALIDACAO),
        ]);
        if (pendentesAppRes.error) throw pendentesAppRes.error;
        if (totalAguardando.error) throw totalAguardando.error;
        const rows = (pendentesAppRes.data || []) as Array<Record<string, unknown>>;
        const appCount = rows.length;
        const unifiedCount = totalAguardando.count ?? 0;
        // A regra unificada é um superconjunto da regra do App.
        setAppPendingCount(Math.max(appCount, unifiedCount));

        // Veículos dos pendentes (para exibir modelo/placa no banner).
        const ids = rows.map((r) => String(r.id));
        const veicPorPrestador = new Map<string, { tipo: string; placa: string }>();
        if (ids.length > 0) {
          const { data: veics } = await supabase
            .from("veiculos")
            .select("prestador_vinculado, tipo_veiculo, tipo, placa, principal")
            .in("prestador_vinculado", ids)
            .order("principal", { ascending: false });
          for (const v of veics || []) {
            const pid = String((v as Record<string, unknown>).prestador_vinculado || "");
            if (pid && !veicPorPrestador.has(pid)) {
              const veic = v as Record<string, unknown>;
              veicPorPrestador.set(pid, {
                tipo: String(veic.tipo_veiculo || veic.tipo || ""),
                placa: String(veic.placa || ""),
              });
            }
          }
        }

        setPendentesApp(
          rows.map((r) => {
            const id = String(r.id);
            const veic = veicPorPrestador.get(id);
            return {
              id,
              nome: String(r.nome_completo || "Nome não informado"),
              telefone: String(r.telefone || r.whatsapp || ""),
              veiculo: String(r.categoria_veiculo || veic?.tipo || ""),
              placa: String(r.placa || veic?.placa || ""),
              criadoEm: String(r.created_at || ""),
            };
          }),
        );
      } catch (contadorErro: any) {
        console.warn("Erro ao contar cadastros aguardando validação:", contadorErro?.message || contadorErro);
      }

      // 3. Ordenação padrão alfabética A–Z (pt-BR) ou mais recentes + paginação
      const from = (page - 1) * PAGE_SIZE;
      const to = from + PAGE_SIZE - 1;
      const queryOrdenada =
        ordenacao === "nome_az"
          ? dataQuery
              .order("nome_completo", { ascending: true, nullsFirst: false })
              .order("created_at", { ascending: false, nullsFirst: false })
          : dataQuery.order("created_at", { ascending: false, nullsFirst: false });
      const { data, error } = await queryOrdenada.range(from, to);

      if (error) throw error;

      // 4. Fetch vehicles for current page
      const veiculosMap: Record<string, any[]> = {};
      if (data && data.length > 0) {
        const ids = data.map((d) => d.id);
        const { data: veiculosData } = await supabase
          .from("veiculos")
          .select("*")
          .in("prestador_vinculado", ids);
        if (veiculosData) {
          for (const v of veiculosData) {
            const pid = v.prestador_vinculado;
            if (pid) {
              if (!veiculosMap[pid]) veiculosMap[pid] = [];
              veiculosMap[pid].push({
                id: v.id,
                placa: v.placa || "",
                tipoVeiculo: v.tipo_veiculo || v.tipo || "outro",
                subcategoria: v.subcategoria || "outro",
                tipoCarroceria: v.tipo_carroceria || v.tipo_carroceria_veiculo || v.tipoCarroceria || "",
                classificacaoTermica: v.classificacao_termica || v.classificacaoTermica || "seco",
                renavam: v.renavam || "",
                antt: v.antt || undefined,
                marca: v.marca || "",
                modelo: v.modelo || "",
                ano: v.ano_fabricacao ?? v.ano ?? 2024,
                cor: v.cor || "",
                capacidadeKg: Number(v.capacidade_kg || 0),
                capacidadeM3: Number(v.capacidade_m3 || 0),
                mediaConsumoKmPorL: v.media_consumo_km_l ?? undefined,
                custoManutencaoKm: v.custo_manutencao_km ?? undefined,
                tipoCombustivel: v.tipo_combustivel || undefined,
                comprimento: v.comprimento_m ?? v.comprimento ?? undefined,
                largura: v.largura_m ?? v.largura ?? undefined,
                altura: v.altura_m ?? v.altura ?? undefined,
                qtdPallets: v.qtd_pallets ?? undefined,
                proprietario: v.proprietario_nome || v.proprietario || "",
                cpfCnpjProprietario: v.proprietario_documento || v.cpf_cnpj_proprietario || "",
                rastreador: v.rastreador === true || v.rastreador === "Sim" ? "Sim" : "",
                possuiSeguro: Boolean(v.seguro ?? v.possui_seguro ?? false),
                tipoCarga: v.tipo_carga || undefined,
                tempMin: v.temperatura_min ?? v.temp_min ?? undefined,
                tempMax: v.temperatura_max ?? v.temp_max ?? undefined,
                restricoesRegiao: v.restricoes_regiao || undefined,
                observacoesOperacionais: v.observacoes_operacionais || v.observacoes || undefined,
                principal: v.principal === true || v.status === "Principal",
                status: String(v.status || "").toLowerCase() === "inativo" ? "inativo" : "ativo",
              });
            }
          }
        }
      }

      // 5. Map to Prestador objects
      const normalizados = (data as PrestadorRow[]).map((item) => {
        const mapped = fromPrestadorRow(item);
        const pid = mapped.id;
        const prestadorVeiculos = pid && veiculosMap[pid] ? veiculosMap[pid] : [];
        const docsRaw = (item as unknown as Record<string, unknown>).documentos;
        const contatosRaw = (item as unknown as Record<string, unknown>).contatos_emergencia;
        return {
          ...mapped,
          dataCadastro: item.created_at || mapped.dataCadastro || "",
          nomeCompleto: mapped.nomeCompleto || "Nome não informado",
          veiculos: prestadorVeiculos,
          documentos: docsRaw ? (typeof docsRaw === "string" ? JSON.parse(docsRaw) : docsRaw) : [],
          contatosEmergencia: contatosRaw ? (typeof contatosRaw === "string" ? JSON.parse(contatosRaw) : contatosRaw) : [],
        } as Prestador;
      });

      const listaFinal =
        ordenacao === "nome_az"
          ? [...normalizados].sort((a, b) =>
              String(a.nomeCompleto || "").localeCompare(String(b.nomeCompleto || ""), "pt-BR", {
                sensitivity: "base",
              }),
            )
          : normalizados;
      setPrestadores(listaFinal);
      definirPrestadoresCache(listaFinal);
    } catch (error: any) {
      console.error("Erro ao buscar prestadores:", error);
      setFetchError(error?.message || "Erro ao carregar prestadores");
      setPrestadores([]);
      setTotalCount(0);
    } finally {
      setIsLoading(false);
    }
  }, [busca, statusFilter, tipoFilter, regiaoFilter, scoreFilter, page, ordenacao]);

  // Aprovação de cadastro vindo do APP do Motorista → modal 1-clique
  // (ativa o prestador, libera permissões, gera credencial e monta o convite WhatsApp).
  const handleAprovarPrestador = (prestador: Prestador) => {
    if (!prestador.id) return;
    setPrestadorAprovar(prestador);
  };

  const handleAprovacaoConcluida = useCallback(async () => {
    await fetchPrestadores();
  }, [fetchPrestadores]);

  useEffect(() => {
    fetchPrestadores();
  }, [fetchPrestadores]);

  // External refresh trigger (after save/delete in parent) — ao voltar após
  // salvar, limpa filtros residuais (ex.: ?status=aguardando_validacao) e
  // exibe a aba "Todos" atualizada imediatamente.
  useEffect(() => {
    if (refreshKey !== undefined && refreshKey > 0) {
      const next = new URLSearchParams(searchParams);
      if (next.has("status")) {
        next.delete("status");
        setSearchParams(next, { replace: true });
      }
      if (statusFilter !== "todos") {
        setStatusFilter("todos");
        setPage(1);
        return;
      }
      fetchPrestadores();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // Sincroniza a pill "Aguardando Validação" quando a URL muda (?status=...).
  useEffect(() => {
    if (searchParams.get("status") === STATUS_VALIDACAO_QUERY) {
      setStatusFilter((prev) => (prev === STATUS_VALIDACAO_QUERY ? prev : STATUS_VALIDACAO_QUERY));
      setPage(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  const handleSearchChange = (value: string) => {
    setBusca(value);
    setPage(1);
  };

  const handleFilterChange = (setter: (v: string) => void) => (value: string) => {
    setter(value);
    setPage(1);
  };

  /**
   * Pills de filtro rápido. Mantém a URL sincronizada com o estado — o
   * Dashboard navega para `?status=aguardando_validacao` e esta rota ativa
   * automaticamente a pill correspondente.
   */
  const aplicarFiltroRapido = (valor: string) => {
    setStatusFilter(valor);
    setPage(1);
    const next = new URLSearchParams(searchParams);
    if (valor === STATUS_VALIDACAO_QUERY) {
      next.set("status", STATUS_VALIDACAO_QUERY);
    } else {
      next.delete("status");
    }
    setSearchParams(next, { replace: true });
  };

  const calculateAge = (birthDate?: string) => {
    if (!birthDate) return "-";
    const birth = new Date(birthDate);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const m = today.getMonth() - birth.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) age--;
    return age;
  };

  const totalPages = Math.ceil(totalCount / PAGE_SIZE) || 1;

  const copyToClipboard = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch (err) {
      console.error("Erro ao copiar:", err);
    }
  };

  const handleDelete = async () => {
    if (!deletePrestador) return;
    try {
      if (!user || (user.role !== "super_admin" && user.role !== "admin")) {
        toast.error("Apenas administradores podem excluir prestadores");
        return;
      }
      const { data: cfgData } = await supabase
        .from("configuracoes_sistema")
        .select("valor")
        .eq("chave", "senha_admin")
        .maybeSingle();
      if (!validarSenhaExclusaoAdmin(adminPassword, cfgData?.valor as string | undefined)) {
        toast.error("Senha administrativa incorreta");
        return;
      }
      // Exclusão via RPC: limpa/desvincula dependentes antes de remover o prestador.
      const { error } = await supabase.rpc("f_excluir_prestador_admin", {
        p_prestador_id: deletePrestador.id,
      });
      if (error) throw error;
      toast.success("Prestador excluído com sucesso");
      setDeletePrestador(null);
      setAdminPassword("");
      fetchPrestadores();
    } catch (err: any) {
      console.error("Erro ao excluir:", err);
      toast.error("Erro ao excluir prestador");
    }
  };

  const getVeiculoDisplay = (p: Prestador) => {
    const veiculos = p.veiculos || [];
    if (veiculos.length === 0) return "—";
    const v = veiculos[0];
    const tipo = TIPO_VEICULO_LABEL[v.tipoVeiculo as keyof typeof TIPO_VEICULO_LABEL] || v.tipoVeiculo || "Outro";
    return `${tipo} — ${v.placa || ""}`;
  };

  /**
   * Coluna "Veículo Principal" — 2 linhas profissionais:
   *  - Linha 1 (destaque): "{Tipo} • {Marca/Modelo}" (só o Tipo se não houver marca/modelo);
   *  - Linha 2 (subtexto): "{PLACA} · {Carroceria/Baú}" quando preenchidos.
   */
  const getVeiculoPrincipal = (p: Prestador): { titulo: string; subtitulo: string } | null => {
    const v = (p.veiculos || []).filter(Boolean)[0] as VeiculoPrestador | undefined;
    if (!v) return null;
    const tipo = TIPO_VEICULO_LABEL[v.tipoVeiculo as keyof typeof TIPO_VEICULO_LABEL] || v.tipoVeiculo || "Outro";
    const marcaModelo = [v.marca, v.modelo]
      .map((x) => String(x || "").trim())
      .filter(Boolean)
      .join(" ")
      .trim();
    const carroceria = String(v.tipoCarroceria || v.tipoCarga || "").trim();
    const titulo = marcaModelo ? `${tipo} • ${marcaModelo}` : tipo;
    const subtitulo = [v.placa, carroceria]
      .map((x) => String(x || "").trim())
      .filter(Boolean)
      .join(" · ");
    return { titulo, subtitulo };
  };

  const renderStars = (score?: number) => {
    const safeScore = Number(score || 0);
    return (
      <div className="flex items-center gap-0.5">
        {[1, 2, 3, 4, 5].map((s) => (
          <Star key={s} className={`w-3.5 h-3.5 ${s <= Math.round(safeScore) ? "fill-primary text-primary" : "text-muted-foreground/30"}`} />
        ))}
        <span className="text-xs text-muted-foreground ml-1">{safeScore.toFixed(1)}</span>
      </div>
    );
  };

  const visiblePages = getVisiblePages(page, totalPages);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-bold">Prestadores</h2>
          <p className="text-sm text-muted-foreground">{totalCount} parceiro(s) encontrado(s)</p>
        </div>
        <Button onClick={onNew} className="gap-2 bg-orange-500 hover:bg-orange-600 text-white shadow-lg shadow-orange-200/50">
          <Plus className="w-4 h-4" />
          Cadastrar Prestador
        </Button>
      </div>

      {/* Pills de filtro rápido — Aguardando Validação ativa via ?status= */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { key: "todos", label: "Todos" },
          {
            key: STATUS_VALIDACAO_QUERY,
            label: `Aguardando Validação${appPendingCount > 0 ? ` (${appPendingCount})` : ""}`,
          },
          { key: "ativo", label: "Ativos" },
          { key: "inativos_bloqueados", label: "Inativos/Bloqueados" },
        ].map((pill) => {
          const ativo = statusFilter === pill.key;
          return (
            <Button
              key={pill.key}
              type="button"
              size="sm"
              variant={ativo ? "default" : "outline"}
              className={`h-8 rounded-full text-xs font-semibold ${ativo ? "" : "text-muted-foreground"}`}
              onClick={() => aplicarFiltroRapido(pill.key)}
            >
              {pill.label}
            </Button>
          );
        })}
      </div>

      {/* Banner destacado — cadastros vindos do App aguardando validação */}
      {appPendingCount > 0 && (
        <Card className="overflow-hidden border-amber-300 bg-gradient-to-r from-amber-50 via-orange-50 to-white shadow-md">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-500 text-white shadow-md shadow-amber-500/30">
                  <Smartphone className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-black text-amber-950">Novos cadastros via App</p>
                  <p className="text-xs font-medium text-amber-800">
                    {appPendingCount} cadastro(s) aguardando validação — confira nome, telefone, veículo e data de envio.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                className="gap-1.5 bg-amber-600 font-semibold text-white hover:bg-amber-700"
                onClick={() => aplicarFiltroRapido(STATUS_VALIDACAO_QUERY)}
              >
                <Eye className="h-3.5 w-3.5" /> Ver todos
              </Button>
            </div>

            {pendentesApp.length > 0 && (
              <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                {pendentesApp.slice(0, 6).map((item) => {
                  const veiculoLabel =
                    TIPO_VEICULO_LABEL[item.veiculo.toLowerCase() as keyof typeof TIPO_VEICULO_LABEL] ||
                    item.veiculo ||
                    "Veículo não informado";
                  return (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-xl border border-amber-200 bg-white/95 p-2.5 shadow-sm"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="truncate text-sm font-bold text-slate-800">{item.nome}</p>
                        <p className="flex items-center gap-1 text-[11px] text-slate-600">
                          <Phone className="h-3 w-3 shrink-0 text-amber-600" />
                          {item.telefone ? formatarTelefone(item.telefone) : "Telefone não informado"}
                        </p>
                        <p className="flex items-center gap-1 text-[11px] text-slate-600">
                          <Truck className="h-3 w-3 shrink-0 text-amber-600" />
                          {veiculoLabel}
                          {item.placa ? ` • ${item.placa}` : ""}
                        </p>
                        <p className="flex items-center gap-1 text-[10px] text-slate-500">
                          <Clock className="h-3 w-3 shrink-0" />
                          {[formatarDataBR(item.criadoEm), formatarHoraBR(item.criadoEm)]
                            .filter((v) => v && v !== "—")
                            .join(" ") || "Data não informada"}
                        </p>
                      </div>
                      <Badge className="shrink-0 border border-amber-300 bg-amber-100 px-2 py-0.5 text-[9px] font-bold uppercase text-amber-900">
                        Novo Cadastro via App
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Busca + toggle filtros */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            placeholder="Buscar por nome, CPF/CNPJ, telefone, e-mail, região, tipo ou status..."
            value={busca}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select
          value={ordenacao}
          onValueChange={(value) => {
            setOrdenacao(value === "recentes" ? "recentes" : "nome_az");
            setPage(1);
          }}
        >
          <SelectTrigger className="h-9 w-[160px] text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="nome_az">Nome (A–Z)</SelectItem>
            <SelectItem value="recentes">Mais recentes</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" size="sm" onClick={() => setShowFilters(!showFilters)} className="gap-1.5">
          <Filter className="w-4 h-4" />
          Filtros
        </Button>
      </div>

      {/* Filtros expandidos */}
      {showFilters && (
        <Card className="border-muted/60 shadow-sm animate-in slide-in-from-top-2 duration-200">
          <CardContent className="p-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label className="text-[10px] uppercase font-bold text-muted-foreground">Status</label>
              <Select
                value={statusFilter}
                onValueChange={(value) => {
                  handleFilterChange(setStatusFilter)(value);
                  const next = new URLSearchParams(searchParams);
                  if (value === STATUS_VALIDACAO_QUERY) next.set("status", STATUS_VALIDACAO_QUERY);
                  else next.delete("status");
                  setSearchParams(next, { replace: true });
                }}
              >
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Status</SelectItem>
                  <SelectItem value="ativo">Ativo</SelectItem>
                  <SelectItem value="analise">Em análise</SelectItem>
                  <SelectItem value={STATUS_VALIDACAO_QUERY}>Aguardando Validação</SelectItem>
                  <SelectItem value="inativos_bloqueados">Inativos/Bloqueados</SelectItem>
                  <SelectItem value="inativo">Inativo</SelectItem>
                  <SelectItem value="bloqueado">Bloqueado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] uppercase font-bold text-muted-foreground">Tipo</label>
              <Select value={tipoFilter} onValueChange={handleFilterChange(setTipoFilter)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todos os Tipos</SelectItem>
                  <SelectItem value="autonomo">Autônomo</SelectItem>
                  <SelectItem value="agregado">Agregado</SelectItem>
                  <SelectItem value="fixo">Fixo</SelectItem>
                  <SelectItem value="esporadico">Esporádico</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] uppercase font-bold text-muted-foreground">Região</label>
              <Select value={regiaoFilter} onValueChange={handleFilterChange(setRegiaoFilter)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Todas as Regiões</SelectItem>
                  {["NORTE", "NORDESTE", "CENTRO_OESTE", "SUDESTE", "SUL"].map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-[10px] uppercase font-bold text-muted-foreground">Score mínimo</label>
              <Select value={scoreFilter} onValueChange={handleFilterChange(setScoreFilter)}>
                <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="todos">Qualquer Score</SelectItem>
                  <SelectItem value="4">4+ estrelas</SelectItem>
                  <SelectItem value="3">3+ estrelas</SelectItem>
                  <SelectItem value="2">2+ estrelas</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Error state */}
      {fetchError && (
        <Card className="border-red-200 bg-red-50">
          <CardContent className="p-4 flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-500 shrink-0" />
            <div className="flex-1">
              <p className="text-sm font-medium text-red-700">Erro ao carregar prestadores</p>
              <p className="text-xs text-red-600">{fetchError}</p>
            </div>
            <Button variant="outline" size="sm" onClick={() => fetchPrestadores()} className="shrink-0">
              Tentar novamente
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Tabela */}
      <Card className="border-muted/60 shadow-sm overflow-hidden">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="bg-muted/30">
              <TableRow>
                <TableHead className="w-12"></TableHead>
                <TableHead className="text-xs uppercase font-bold">Nome / Documento</TableHead>
                <TableHead className="text-xs uppercase font-bold">Contato</TableHead>
                <TableHead className="text-xs uppercase font-bold">Tipo</TableHead>
                <TableHead className="text-xs uppercase font-bold">Região</TableHead>
                <TableHead className="text-xs uppercase font-bold">Veículo Principal</TableHead>
                <TableHead className="text-xs uppercase font-bold">Valor Diária</TableHead>
                <TableHead className="text-xs uppercase font-bold">Cadastro</TableHead>
                <TableHead className="text-xs uppercase font-bold">Status</TableHead>
                <TableHead className="text-right text-xs uppercase font-bold">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && prestadores.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-20">
                    <ProgressiveBlocksLoader size="normal" />
                  </TableCell>
                </TableRow>
              ) : !isLoading && prestadores.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="text-center py-20">
                    <div className="flex flex-col items-center gap-2 text-muted-foreground">
                      <Search className="w-10 h-10 opacity-20" />
                      <p className="text-sm font-medium">
                        {fetchError
                          ? "Erro ao carregar prestadores."
                          : busca.trim()
                          ? "Nenhum prestador encontrado para esta busca."
                          : "Nenhum prestador cadastrado."}
                      </p>
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                prestadores.map((p) => (
                  <TableRow key={p.id} className="cursor-pointer hover:bg-muted/50 transition-colors group" onClick={() => onSelect(p)}>
                    <TableCell>
                      <Avatar className="w-9 h-9 border-2 border-background shadow-sm">
                        <AvatarImage src={p.foto || undefined} alt="Foto" className="object-cover" />
                        <AvatarFallback className="text-[10px] font-bold bg-muted">{getInitials(p.nomeCompleto || "")}</AvatarFallback>
                      </Avatar>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span className="font-bold text-sm text-foreground group-hover:text-primary transition-colors">
                          {p.nomeCompleto || "Nome não informado"}
                        </span>
                        <span className="text-[10px] text-muted-foreground font-medium">{p.cpfCnpj ? formatarCpfCnpj(p.cpfCnpj) : "—"}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-muted-foreground">{p.telefone || p.whatsapp ? formatarTelefone(p.telefone || p.whatsapp) : "—"}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className={`text-[9px] uppercase font-bold px-2 ${TIPO_PARCEIRO_COR[p.tipoParceiro as keyof typeof TIPO_PARCEIRO_COR] || "bg-gray-100 text-gray-600"}`}>
                        {TIPO_PARCEIRO_LABEL[p.tipoParceiro as keyof typeof TIPO_PARCEIRO_LABEL] || "—"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs font-medium">{p.regiaoPrincipal || "—"}</TableCell>
                    <TableCell>
                      {(() => {
                        const veic = getVeiculoPrincipal(p);
                        if (!veic) return <span className="text-xs text-muted-foreground">—</span>;
                        return (
                          <div className="flex flex-col gap-0.5">
                            <span className="text-xs font-bold text-foreground">{veic.titulo}</span>
                            {veic.subtitulo && (
                              <span className="text-[9px] uppercase text-muted-foreground font-medium">{veic.subtitulo}</span>
                            )}
                          </div>
                        );
                      })()}
                    </TableCell>
                    <TableCell className="text-xs font-bold text-emerald-600">
                      {p.valorDiaria ? `R$ ${p.valorDiaria.toFixed(2)}` : "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {[formatarDataBR(p.dataCadastro), formatarHoraBR(p.dataCadastro)].filter(Boolean).join(" ") || "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        {normalizarStatusPrestador(p.status) === "analise" && (
                          <Button
                            size="sm"
                            className="h-7 gap-1 bg-emerald-600 px-2 text-[10px] font-bold text-white hover:bg-emerald-700"
                            title="Aprovar cadastro, liberar permissões do App e gerar login/senha em 1 clique"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAprovarPrestador(p);
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Aprovar &amp; Gerar Acesso
                          </Button>
                        )}
                        <Badge className={`text-[9px] uppercase font-bold px-2 ${STATUS_COR[normalizarStatusPrestador(p.status)] || "bg-gray-100 text-gray-600"}`}>
                          {STATUS_LABEL[normalizarStatusPrestador(p.status)] || "—"}
                        </Badge>
                        {(p.origemCadastro === "app_motorista" || p.origemCadastro === "app_prestador" || Boolean(p.authUserId)) && normalizarStatusPrestador(p.status) === "analise" && (
                          <Badge className="text-[9px] uppercase font-bold px-2 bg-amber-100 text-amber-800 border border-amber-300">
                            Novo Cadastro via App
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-primary/10 hover:text-primary" onClick={(e) => { e.stopPropagation(); setQuickViewPrestador(p); }}>
                          <Eye className="w-4 h-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 hover:bg-red-50 hover:text-red-600" onClick={(e) => { e.stopPropagation(); setDeletePrestador(p); }}>
                          <Trash2 className="w-4 h-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={(e) => { e.stopPropagation(); const text = `${p.nomeCompleto}\n${formatarCpfCnpj(p.cpfCnpj)}\n${formatarTelefone(p.telefone || p.whatsapp)}\n${getVeiculoDisplay(p)}`; copyToClipboard(text, p.id); }}>
                          {copiedId === p.id ? <Check className="w-4 h-4 text-green-500" /> : <Copy className="w-4 h-4" />}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Paginacao numerada */}
      {totalCount > 0 && (
        <div className="flex items-center justify-between px-2">
          <p className="text-xs text-muted-foreground font-medium">
            Mostrando {Math.min((page - 1) * PAGE_SIZE + 1, totalCount)}–{Math.min(page * PAGE_SIZE, totalCount)} de {totalCount}
          </p>
          <div className="flex items-center gap-1">
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1"
              disabled={page <= 1 || isLoading}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft className="w-4 h-4" /> Anterior
            </Button>
            {visiblePages.map((p, i) =>
              p === "..." ? (
                <span key={`ellipsis-${i}`} className="px-1 text-muted-foreground text-xs">...</span>
              ) : (
                <Button
                  key={p}
                  variant={p === page ? "default" : "outline"}
                  size="sm"
                  className="h-8 w-8 p-0 text-xs font-bold"
                  disabled={isLoading}
                  onClick={() => setPage(p)}
                >
                  {p}
                </Button>
              )
            )}
            <Button
              variant="outline"
              size="sm"
              className="h-8 gap-1"
              disabled={page >= totalPages || isLoading}
              onClick={() => setPage(page + 1)}
            >
              Próxima <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Modal Visualização Rápida */}
      <Dialog open={!!quickViewPrestador} onOpenChange={() => setQuickViewPrestador(null)}>
        <DialogContent className="max-w-2xl p-0 overflow-hidden border-none shadow-2xl">
          {quickViewPrestador && (
            <div className="flex flex-col">
              <div className="bg-primary/5 p-6 border-b border-muted/60">
                <div className="flex items-center gap-4">
                  <Avatar className="w-16 h-16 border-4 border-background shadow-lg">
                    <AvatarFallback className="bg-muted text-xl font-bold">{getInitials(quickViewPrestador.nomeCompleto || "")}</AvatarFallback>
                  </Avatar>
                  <div className="flex-1">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xl font-bold text-foreground leading-tight">{quickViewPrestador.nomeCompleto}</h3>
                      <Badge className={`${STATUS_COR[normalizarStatusPrestador(quickViewPrestador.status)] || "bg-gray-100 text-gray-600"} px-3 py-0.5 text-[10px] uppercase`}>
                        {STATUS_LABEL[normalizarStatusPrestador(quickViewPrestador.status)] || "—"}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground font-medium mt-1">
                      {formatarCpfCnpj(quickViewPrestador.cpfCnpj) || "—"} • {quickViewPrestador.endereco?.cidade || "Cidade não inf."}/{quickViewPrestador.endereco?.estado || ""} • {calculateAge(quickViewPrestador.dataNascimento)} anos
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-6 space-y-6">
                <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                  <div className="space-y-4">
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Contatos</Label>
                      <p className="text-sm font-bold flex items-center gap-1.5">
                        {quickViewPrestador.telefone || quickViewPrestador.whatsapp ? formatarTelefone(quickViewPrestador.telefone || quickViewPrestador.whatsapp) : "Não informado"}
                      </p>
                      {quickViewPrestador.email && <p className="text-[11px] text-muted-foreground">{quickViewPrestador.email}</p>}
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Endereço Completo</Label>
                      <p className="text-xs font-medium leading-tight">
                        {quickViewPrestador.endereco?.rua ? `${quickViewPrestador.endereco.rua}, ${quickViewPrestador.endereco.numero}` : "Não informado"}<br/>
                        {quickViewPrestador.endereco?.bairro || ""}<br/>
                        {quickViewPrestador.endereco?.cidade ? `${quickViewPrestador.endereco.cidade}/${quickViewPrestador.endereco.estado}` : ""}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Região de Atuação</Label>
                      <p className="text-sm font-bold">{quickViewPrestador.regiaoPrincipal || "Não definida"}</p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Tipo de Parceiro</Label>
                      <p className="text-sm font-bold">{TIPO_PARCEIRO_LABEL[quickViewPrestador.tipoParceiro as keyof typeof TIPO_PARCEIRO_LABEL] || "—"}</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Veículo Principal</Label>
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-bold">{getVeiculoDisplay(quickViewPrestador)}</p>
                        </div>
                        {quickViewPrestador.veiculos?.[0] && (
                          <div className="flex gap-2">
                            <Badge variant="outline" className="text-[9px] uppercase">{quickViewPrestador.veiculos[0].tipoCarga || "Seco"}</Badge>
                            <Badge variant="outline" className="text-[9px] uppercase">{quickViewPrestador.veiculos[0].capacidadeKg || 0} kg</Badge>
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Score Qualidade</Label>
                      <div className="flex items-center gap-1.5">
                        {renderStars(quickViewPrestador.scoreInterno)}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Indicadores</Label>
                      <p className="text-sm"><span className="font-bold">{quickViewPrestador.qtdOperacoes || 0}</span> entregas</p>
                      <p className="text-sm"><span className="font-bold text-red-600">{quickViewPrestador.torreControle?.ocorrenciasGraves || 0}</span> ocorrências</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Documentação</Label>
                      <div className="flex gap-2 pt-1">
                        <Badge className={
                          !quickViewPrestador.documentos?.length ? "bg-yellow-100 text-yellow-700" :
                          quickViewPrestador.documentos.some((d) => d.status === "vencido") ? "bg-red-100 text-red-700" :
                          quickViewPrestador.documentos.some((d) => d.status === "pendente" || d.status === "vencendo") ? "bg-yellow-100 text-yellow-700" :
                          "bg-green-100 text-green-700"
                        }>
                          {!quickViewPrestador.documentos?.length ? "Pendente" :
                           quickViewPrestador.documentos.some((d) => d.status === "vencido") ? "Vencido" :
                           quickViewPrestador.documentos.some((d) => d.status === "pendente" || d.status === "vencendo") ? "Pendente" :
                           "Completo"}
                        </Badge>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="bg-muted/30 p-4 rounded-xl border border-muted/60 space-y-2">
                  <Label className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider">Observações da Torre</Label>
                  <p className="text-xs italic text-muted-foreground leading-relaxed">
                    {quickViewPrestador.observacoesTorre || "Nenhuma observação operacional registrada pela torre de controle."}
                  </p>
                </div>

                <div className="flex gap-3 pt-2 border-t border-muted/60">
                  <Button className="flex-1 shadow-lg shadow-primary/20" onClick={() => onSelect(quickViewPrestador)}>
                    Editar Cadastro Completo
                  </Button>
                  <Button variant="ghost" className="flex-1" onClick={() => setQuickViewPrestador(null)}>
                    Fechar
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deletePrestador} onOpenChange={() => { setDeletePrestador(null); setAdminPassword(""); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600">Excluir Prestador?</AlertDialogTitle>
            <AlertDialogDescription>
              Tem certeza que deseja remover o cadastro de <strong>{deletePrestador?.nomeCompleto}</strong>? Esta ação removerá também os vínculos de veículos e documentos.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-4 space-y-3">
            <Label className="text-xs font-bold uppercase text-muted-foreground">Senha de Segurança (Admin)</Label>
            <Input
              type="password"
              value={adminPassword}
              onChange={(e) => setAdminPassword(e.target.value)}
              placeholder="Digite a senha administrativa"
              className="focus-visible:ring-red-500"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-red-600 hover:bg-red-700 text-white">
              Confirmar Exclusão
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AprovarPrestadorModal
        prestador={prestadorAprovar}
        open={!!prestadorAprovar}
        onOpenChange={(open) => {
          if (!open) setPrestadorAprovar(null);
        }}
        onSuccess={handleAprovacaoConcluida}
      />
    </div>
  );
};

export default PrestadoresLista;
