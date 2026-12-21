// ============================================================
// SOLICITAÇÕES DE CLIENTES SITE — fonte única para card, fila e alertas
//
// O link público /cotacao-express grava em `cotacoes_publicas`. A conversão
// em OS (Fase 2 / RPC f_cotacao_detalhes_para_os) pode demorar ou falhar.
// Por isso a operação precisa enxergar a cotação desde o primeiro INSERT:
//   1) `cotacoes_publicas` (status ativos) — fonte primária;
//   2) `ordens_servico` legadas com `carga->>origem_cotacao` ainda sem
//      prestador — mantém as solicitações antigas/converted visíveis.
// Dedup por cotação: se já existe OS para a cotação, a OS prevalece.
// ============================================================
import { supabase } from "@/lib/supabase";
import { obterAgendamentoClienteOS } from "@/lib/cotacaoOS";
import { resumoRotaOS, type EnderecoResumoRota } from "@/lib/resumoRotaOS";
import {
  STATUS_LEADS_TRIAGEM,
  STATUS_LEAD_COR,
  STATUS_LEAD_LABEL,
  TABELA_COTACOES,
  normalizarCotacao,
  valorExibidoCotacao,
  type CotacaoPublica,
  type ParadaCotacao,
  type StatusCotacao,
} from "@/services/cotacoes/cotacaoPublicaService";
import { listarOSSite, osSitePendente, type OSSiteResumo } from "./osSiteService";

export const ENDERECO_NAO_INFORMADO = "Endereço não informado";
export const ROTA_FILA_SOLICITACOES = "/operacao?tab=solicitacoes";
export const ROTA_OS_SITE = "/operacao?tab=os";
export const JANELA_NOVA_SOLICITACAO_MS = 24 * 60 * 60 * 1000;

export const SOLICITACOES_SITE_VISTAS_KEY = "tms_solicitacoes_site_vistas_v1";
export const SOLICITACOES_SITE_SOM_KEY = "tms_solicitacoes_site_som_v1";

export interface SolicitacaoSiteItem {
  id: string;
  /** Chave estável: cotação mantém a mesma chave antes/depois da conversão em OS. */
  chave: string;
  tipo: "cotacao" | "os";
  origem: "cotacao_express";
  numero: string;
  cliente: string;
  telefone: string;
  coleta: string;
  destino: string;
  rotaResumo: string;
  descricao: string;
  volume: string;
  status: string;
  statusLabel: string;
  statusCss: string;
  createdAt: string;
  agendada: boolean;
  agendamento: string;
  valorEstimado: number | null;
  veiculo: string;
  osId: string | null;
  cotacaoId: string | null;
  urlAcao: string;
}

const limparTexto = (valor: unknown): string => String(valor ?? "").trim();

const textoEndereco = (parada?: ParadaCotacao | null): string => {
  if (!parada) return "";
  const detalhe = parada.enderecoDetalhado;
  const bairro = limparTexto(detalhe?.bairro);
  const cidade = limparTexto(detalhe?.cidade);
  const uf = limparTexto(detalhe?.uf);
  if (bairro && cidade) return `${bairro}, ${cidade}${uf ? ` - ${uf}` : ""}`;
  if (cidade) return `${cidade}${uf ? ` - ${uf}` : ""}`;
  const completo = limparTexto(parada.endereco);
  if (completo) return completo;
  if (detalhe) {
    return [
      detalhe.logradouro,
      detalhe.numero,
      detalhe.bairro,
      detalhe.cidade,
      detalhe.uf,
      detalhe.cep,
    ]
      .map(limparTexto)
      .filter(Boolean)
      .join(", ");
  }
  return "";
};

const enderecoParaResumo = (parada: ParadaCotacao): EnderecoResumoRota => {
  const d = parada.enderecoDetalhado;
  return {
    tipo: parada.tipo,
    bairro: d?.bairro || "",
    cidade: d?.cidade || "",
    uf: d?.uf || "",
    endereco: parada.endereco || d?.place_name || "",
    logradouro: d?.logradouro || "",
  };
};

/** Rota legível de uma cotação pública, sem flecha vazia. */
export function rotaDaCotacaoPublica(cotacao: CotacaoPublica): {
  coleta: string;
  destino: string;
  rotaResumo: string;
} {
  const paradas = (Array.isArray(cotacao.paradas) ? cotacao.paradas : []).filter(
    (p) => p && (limparTexto(p.endereco) || p.enderecoDetalhado),
  );
  if (paradas.length === 0) {
    return {
      coleta: ENDERECO_NAO_INFORMADO,
      destino: ENDERECO_NAO_INFORMADO,
      rotaResumo: ENDERECO_NAO_INFORMADO,
    };
  }
  const coleta = textoEndereco(paradas[0]) || ENDERECO_NAO_INFORMADO;
  const destino = textoEndereco(paradas[paradas.length - 1]) || ENDERECO_NAO_INFORMADO;
  const resumo = resumoRotaOS(paradas.map(enderecoParaResumo)).texto.trim();
  let rotaResumo = resumo;
  if (!rotaResumo) {
    rotaResumo =
      paradas.length === 1 ? coleta : `${coleta} ➡️ ${destino}`;
  }
  if (!rotaResumo.trim() || rotaResumo.includes("➡️") && /➡️\s*$/.test(rotaResumo)) {
    rotaResumo = `${coleta} ➡️ ${destino}`;
  }
  return { coleta, destino, rotaResumo };
}

const STATUS_OS_LABEL: Record<string, string> = {
  rascunho: "Rascunho",
  pendente: "Pendente",
  em_analise: "Em Análise",
  aguardando_programacao: "Aguardando Programação",
  agendada: "Agendada",
  em_andamento: "Em Andamento",
  em_rota: "Em Rota",
};

const statusInfoOS = (status: string): { label: string; css: string } => {
  const chave = status.toLowerCase().trim();
  return {
    label: STATUS_OS_LABEL[chave] || status || "—",
    css: "bg-amber-50 text-amber-700 border-amber-200",
  };
};

/** Converte uma linha crua de `cotacoes_publicas` em item da fila/alertas. */
export function mapearCotacaoPublica(
  row: Record<string, unknown>,
): SolicitacaoSiteItem {
  const cotacao = normalizarCotacao(row);
  const rota = rotaDaCotacaoPublica(cotacao);
  const status = cotacao.status as StatusCotacao;
  const label = STATUS_LEAD_LABEL[status] || cotacao.status || "Pendente";
  const css = STATUS_LEAD_COR[status] || "bg-slate-100 text-slate-700";
  const agendamento = obterAgendamentoClienteOS({
    carga: {
      data_desejada: cotacao.data_desejada || "",
      hora_desejada: cotacao.hora_desejada || "",
    },
  });
  const preco = cotacao.metadata?.precificacao || null;
  const veiculo =
    limparTexto(cotacao.metadata?.veiculo) ||
    limparTexto(preco?.rotulo_veiculo) ||
    limparTexto(preco?.tipo_veiculo);

  return {
    id: String(cotacao.id),
    chave: `cotacao:${cotacao.id}`,
    tipo: "cotacao",
    origem: "cotacao_express",
    numero: `COT-${String(cotacao.id).slice(0, 8).toUpperCase()}`,
    cliente: limparTexto(cotacao.nome_cliente) || "Cliente Cotação",
    telefone: limparTexto(cotacao.telefone),
    coleta: rota.coleta,
    destino: rota.destino,
    rotaResumo: rota.rotaResumo,
    descricao: limparTexto(cotacao.carga_descricao) || "—",
    volume: cotacao.carga_volumes ? `${cotacao.carga_volumes} vol` : "",
    status: cotacao.status,
    statusLabel: label,
    statusCss: css,
    createdAt: cotacao.created_at || "",
    agendada: agendamento.agendada,
    agendamento: agendamento.dataHora,
    valorEstimado: valorExibidoCotacao(cotacao),
    veiculo,
    osId: null,
    cotacaoId: cotacao.id,
    urlAcao: ROTA_FILA_SOLICITACOES,
  };
}

/** Converte uma OS legada (carga.origem_cotacao) em item da fila/alertas. */
export function converterOSSiteEmSolicitacao(os: OSSiteResumo): SolicitacaoSiteItem {
  const status = statusInfoOS(os.status);
  const rotaResumo = limparTexto(os.rotaResumo) || ENDERECO_NAO_INFORMADO;
  const origemCotacao = limparTexto(os.origemCotacao);
  const coleta = origemCotacao ? rotaResumo : rotaResumo;
  return {
    id: os.id,
    chave: origemCotacao ? `cotacao:${origemCotacao}` : `os:${os.id}`,
    tipo: "os",
    origem: "cotacao_express",
    numero: os.numero,
    cliente: os.clienteNome,
    telefone: "",
    coleta,
    destino: rotaResumo,
    rotaResumo,
    descricao: "—",
    volume: "",
    status: os.status,
    statusLabel: status.label,
    statusCss: status.css,
    createdAt: os.createdAt,
    agendada: os.agendada,
    agendamento: os.agendamento,
    valorEstimado: null,
    veiculo: "",
    osId: os.id,
    cotacaoId: origemCotacao || null,
    urlAcao: `${ROTA_OS_SITE}&os=${os.id}`,
  };
}

/** Lista unificada ordenada do mais recente para o mais antigo (sem filtro de mês). */
export async function listarSolicitacoesSite(limite = 500): Promise<SolicitacaoSiteItem[]> {
  try {
    const [{ data, error }, oss] = await Promise.all([
      supabase
        .from(TABELA_COTACOES)
        .select("*")
        .in("status", STATUS_LEADS_TRIAGEM)
        .order("created_at", { ascending: false })
        .limit(limite),
      listarOSSite(limite),
    ]);

    if (error) throw error;

    const cotacoes = ((data as Record<string, unknown>[]) || [])
      .map(mapearCotacaoPublica)
      .filter((item) => item.id.length > 0);
    const osItens = oss.filter(osSitePendente).map(converterOSSiteEmSolicitacao);

    const cotacoesComOs = new Set(
      osItens.map((item) => item.cotacaoId).filter((id): id is string => Boolean(id)),
    );
    const cotacoesSemOs = cotacoes.filter((item) => !cotacoesComOs.has(item.id));

    return [...osItens, ...cotacoesSemOs].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  } catch (erro) {
    console.error("[SolicitaçõesSite] Falha ao carregar:", erro);
    return [];
  }
}

export interface ContagemSolicitacoesSite {
  total: number;
  novas: number;
}

/** Total aguardando análise/despacho + novas (não vistas nas últimas 24h). */
export function contarSolicitacoesSite(
  itens: SolicitacaoSiteItem[],
  vistas: Set<string>,
  agoraMs: number = Date.now(),
): ContagemSolicitacoesSite {
  const total = itens.length;
  const novas = itens.filter((item) => {
    if (vistas.has(item.chave)) return false;
    const criadoMs = new Date(item.createdAt).getTime();
    if (!Number.isFinite(criadoMs)) return false;
    return agoraMs - criadoMs <= JANELA_NOVA_SOLICITACAO_MS;
  }).length;
  return { total, novas };
}

// ------------------------------------------------------------
// Ciência/leitura local (sem alterar nem apagar registros)
// ------------------------------------------------------------
export function lerVistasSolicitacoesSite(): Set<string> {
  try {
    if (typeof localStorage === "undefined") return new Set();
    const bruto = localStorage.getItem(SOLICITACOES_SITE_VISTAS_KEY);
    if (!bruto) return new Set();
    const lista = JSON.parse(bruto) as unknown;
    if (!Array.isArray(lista)) return new Set();
    return new Set(lista.map((v) => String(v)));
  } catch {
    return new Set();
  }
}

export function salvarVistasSolicitacoesSite(vistas: Set<string>): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(
      SOLICITACOES_SITE_VISTAS_KEY,
      JSON.stringify([...vistas].slice(-1000)),
    );
  } catch {
    // localStorage indisponível (modo privado etc.) — segue sem persistir
  }
}

export function lerPreferenciaSomSolicitacoesSite(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(SOLICITACOES_SITE_SOM_KEY) === "1";
  } catch {
    return false;
  }
}

export function salvarPreferenciaSomSolicitacoesSite(ativo: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(SOLICITACOES_SITE_SOM_KEY, ativo ? "1" : "0");
  } catch {
    // ignora
  }
}

// ------------------------------------------------------------
// Dedup de alertas (toast/som/notificação) entre hooks e context
// ------------------------------------------------------------
const alertasEmitidos = new Set<string>();

export function reservarAlertaSolicitacaoSite(chave: string): boolean {
  if (alertasEmitidos.has(chave)) return false;
  alertasEmitidos.add(chave);
  return true;
}

export function limparAlertasSolicitacoesSiteEmitidos(): void {
  alertasEmitidos.clear();
}
