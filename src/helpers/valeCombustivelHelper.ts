export type ValeCombustivelStatus =
  | "SOLICITADO"
  | "AUTORIZADO"
  | "UTILIZADO"
  | "RECUSADO"
  | "EXPIRADO"
  | "CANCELADO";

export interface ValeCombustivelRow {
  id: string;
  codigo: string | null;
  prestador_id: string;
  alocacao_id?: string | null;
  ordem_servico_id?: string | null;
  fornecedor_posto_id: string;
  tipo_combustivel: string;
  valor_solicitado: number;
  valor_aprovado?: number | null;
  km_atual: number;
  observacao?: string | null;
  status: ValeCombustivelStatus;
  motivo_recusa?: string | null;
  valido_ate?: string | null;
  aprovado_por?: string | null;
  aprovado_em?: string | null;
  utilizado_em?: string | null;
  financeiro_pagar_id?: string | null;
  created_at: string;
  updated_at?: string;
}

export interface PostoConveniadoRow {
  id: string;
  razao_social?: string | null;
  nome_fantasia?: string | null;
  bandeira?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  combustiveis_aceitos?: string[] | null;
  posto_conveniado?: boolean | null;
  status?: string | null;
}

export const VALE_COMBUSTIVEL_STATUS: ValeCombustivelStatus[] = [
  "SOLICITADO",
  "AUTORIZADO",
  "UTILIZADO",
  "RECUSADO",
  "EXPIRADO",
  "CANCELADO",
];

export function statusEfetivoVale(
  vale: Pick<ValeCombustivelRow, "status" | "valido_ate">,
  now: Date = new Date(),
): ValeCombustivelStatus {
  if (vale.status === "AUTORIZADO" && vale.valido_ate) {
    const validade = new Date(vale.valido_ate);
    if (!Number.isNaN(validade.getTime()) && validade.getTime() < now.getTime()) {
      return "EXPIRADO";
    }
  }
  return vale.status;
}

export function nomePosto(posto?: PostoConveniadoRow | null): string {
  if (!posto) return "Posto não informado";
  const fantasia = (posto.nome_fantasia || "").trim();
  const razao = (posto.razao_social || "").trim();
  return fantasia || razao || "Posto não informado";
}

export function enderecoPosto(posto?: PostoConveniadoRow | null): string {
  if (!posto) return "";
  const linha1 = [posto.logradouro, posto.numero].filter(Boolean).join(", ");
  const cidadeUf = [posto.cidade, posto.uf].filter(Boolean).join("/");
  return [linha1, posto.bairro, cidadeUf].filter(Boolean).join(" - ");
}

export function postoCompativelCombustivel(
  posto: PostoConveniadoRow,
  tipoCombustivel: string,
): boolean {
  const aceitos = Array.isArray(posto.combustiveis_aceitos)
    ? posto.combustiveis_aceitos.filter(Boolean)
    : [];
  if (aceitos.length === 0) return true;
  return aceitos.includes(tipoCombustivel);
}

export function filtrarVales(
  vales: ValeCombustivelRow[],
  filtros: { status?: string; busca?: string; prestadorNome?: (id: string) => string },
  now: Date = new Date(),
): ValeCombustivelRow[] {
  const statusFiltro = (filtros.status || "todos").toUpperCase();
  const q = (filtros.busca || "").trim().toLowerCase();
  return vales.filter((vale) => {
    const efetivo = statusEfetivoVale(vale, now);
    if (statusFiltro !== "TODOS" && efetivo !== statusFiltro) return false;
    if (!q) return true;
    const texto = [
      vale.codigo || "",
      vale.tipo_combustivel,
      vale.id,
      filtros.prestadorNome?.(vale.prestador_id) || "",
    ]
      .join(" ")
      .toLowerCase();
    return texto.includes(q);
  });
}
