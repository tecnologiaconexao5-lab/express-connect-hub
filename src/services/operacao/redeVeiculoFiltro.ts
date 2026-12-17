// ============================================================
// Filtro rigoroso de veículo — Rede de Oportunidades
//
// Mapa canônico compartilhado com o App (conexao_prestador):
// moto, passeio, fiorino, kangoo, kombi, van, hr, vuc, tres_quartos,
// toco, truck, bitruck, carreta, bitrem.
// ============================================================

const SINONIMOS: Record<string, string> = {
  // Moto / motofrete
  moto: "moto",
  motos: "moto",
  motocicleta: "moto",
  motocicletas: "moto",
  motoboy: "moto",
  moto_boy: "moto",
  motofrete: "moto",
  moto_frete: "moto",
  motorcycle: "moto",
  // Passeio
  carro: "passeio",
  carro_passeio: "passeio",
  carro_de_passeio: "passeio",
  passeio: "passeio",
  veiculo_passeio: "passeio",
  veiculo_de_passeio: "passeio",
  // Fiorino / utilitário pequeno
  fiorino: "fiorino",
  utilitario: "fiorino",
  utilitario_leve: "fiorino",
  utilitario_pequeno: "fiorino",
  veiculo_utilitario: "fiorino",
  furgao: "fiorino",
  furgao_pequeno: "fiorino",
  // Demais categorias
  kangoo: "kangoo",
  kombi: "kombi",
  van: "van",
  hr: "hr",
  vuc: "vuc",
  "3_4": "tres_quartos",
  "3/4": "tres_quartos",
  "34": "tres_quartos",
  tres_quartos: "tres_quartos",
  tresquartos: "tres_quartos",
  toco: "toco",
  caminhao_toco: "toco",
  caminhao_pequeno: "toco",
  truck: "truck",
  caminhao_truck: "truck",
  caminhao: "truck",
  bitruck: "bitruck",
  bi_truck: "bitruck",
  carreta: "carreta",
  bitrem: "bitrem",
  bi_trem: "bitrem",
};

export const CATEGORIAS_VEICULO_CANONICAS = new Set([
  "moto",
  "passeio",
  "fiorino",
  "kangoo",
  "kombi",
  "van",
  "hr",
  "vuc",
  "tres_quartos",
  "toco",
  "truck",
  "bitruck",
  "carreta",
  "bitrem",
]);

const STATUS_VEICULO_ATIVOS = new Set([
  "ativo",
  "aprovado",
  "homologado",
  "homologado_app",
  "disponivel",
  "active",
  "approved",
]);

export function statusVeiculoOperacional(status?: string | null): boolean {
  if (!status) return false;
  return STATUS_VEICULO_ATIVOS.has(String(status).trim().toLowerCase());
}

/**
 * Normaliza o tipo de veículo para a chave canônica.
 * - minúsculas, sem acentos e sem espaços/underscores
 * - resolve sinônimos (motoboy → moto, utilitario_pequeno → fiorino etc.)
 */
export function normalizarTipoVeiculo(valor?: string | null): string {
  if (!valor) return "";
  const base = String(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (SINONIMOS[base]) return SINONIMOS[base];
  const espacos = base.replace(/_+/g, " ");
  if (SINONIMOS[espacos]) return SINONIMOS[espacos];

  const tokens = espacos.split(" ").filter(Boolean);
  if (tokens.length > 0) {
    if (["moto", "motocicleta", "motoboy", "motofrete"].includes(tokens[0])) return "moto";
    if (["fiorino", "utilitario", "furgao"].includes(tokens[0])) return "fiorino";
    if (tokens[0] === "carro" || tokens[0] === "passeio") return "passeio";
    if (tokens[0] === "kangoo") return "kangoo";
    if (tokens[0] === "kombi") return "kombi";
    if (tokens[0] === "van") return "van";
    if (tokens[0] === "hr") return "hr";
    if (tokens[0] === "vuc") return "vuc";
    if (tokens.includes("3") && tokens.includes("4")) return "tres_quartos";
    if (tokens[0] === "toco") return "toco";
    if (tokens[0] === "truck") return "truck";
    if (tokens[0] === "bitruck") return "bitruck";
    if (tokens[0] === "carreta") return "carreta";
    if (tokens[0] === "bitrem") return "bitrem";
    if (tokens[0] === "caminhao") {
      if (tokens.includes("toco")) return "toco";
      if (tokens.includes("bitruck")) return "bitruck";
      return "truck";
    }
    if (tokens.includes("3") && tokens.includes("4")) return "tres_quartos";
  }
  return base;
}

export function categoriaVeiculoValida(tipo?: string | null): boolean {
  const normalizado = normalizarTipoVeiculo(tipo);
  return CATEGORIAS_VEICULO_CANONICAS.has(normalizado);
}

/**
 * Extrai a lista normalizada de tipos de veículo de um prestador.
 * Considera o campo único `veiculo_tipo` e/ou a coleção `veiculos`.
 * Veículos com status explicitamente inativo/manutenção/etc. são ignorados.
 */
export function tiposVeiculoDoPrestador(prestador: {
  veiculo_tipo?: string | null;
  veiculos?: unknown;
} | null | undefined): string[] {
  const tipos = new Set<string>();

  if (prestador?.veiculo_tipo) {
    const t = normalizarTipoVeiculo(prestador.veiculo_tipo);
    if (t) tipos.add(t);
  }

  const lista = Array.isArray(prestador?.veiculos) ? (prestador!.veiculos as any[]) : [];
  for (const v of lista) {
    const status = v?.status;
    if (status !== undefined && status !== null && String(status).trim() !== "") {
      if (!statusVeiculoOperacional(String(status))) continue;
    }
    const bruto = v?.tipo_veiculo || v?.tipo || v?.categoria || v?.veiculo_tipo;
    const t = normalizarTipoVeiculo(bruto);
    if (t) tipos.add(t);
  }

  return [...tipos];
}

/**
 * Verificação rigorosa de compatibilidade de veículo.
 *
 * - Sem tipo exigido pela OS → compatível (nada a restringir no match TMS).
 * - Com tipo exigido → o prestador precisa declarar o MESMO tipo normalizado.
 *   Prestador sem veículo declarado NÃO é considerado compatível.
 */
export function veiculoCompativel(
  tipoNecessario?: string | null,
  tiposPrestador: string[] = []
): boolean {
  const necessario = normalizarTipoVeiculo(tipoNecessario);
  if (!necessario) return true;
  const normalizados = new Set(tiposPrestador.map((t) => normalizarTipoVeiculo(t)).filter(Boolean));
  return normalizados.has(necessario);
}

/**
 * Filtro fail-closed usado exclusivamente pela Rede de Oportunidades:
 * categoria ausente/desconhecida NÃO vaza para todos os veículos.
 */
export function veiculoCompativelRede(
  tipoNecessario?: string | null,
  tiposPrestador: string[] = []
): boolean {
  const necessario = normalizarTipoVeiculo(tipoNecessario);
  if (!necessario || !CATEGORIAS_VEICULO_CANONICAS.has(necessario)) return false;
  const normalizados = new Set(
    tiposPrestador.map((t) => normalizarTipoVeiculo(t)).filter(Boolean),
  );
  return normalizados.has(necessario);
}

/**
 * Atalho: verifica um prestador (objeto) contra o tipo exigido.
 */
export function prestadorCompativelComVeiculo(
  tipoNecessario?: string | null,
  prestador?: { veiculo_tipo?: string | null; veiculos?: unknown } | null
): boolean {
  return veiculoCompativel(tipoNecessario, tiposVeiculoDoPrestador(prestador));
}
