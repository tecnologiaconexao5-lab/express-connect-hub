// ============================================================================
// SETOR 8 — Radar de Notícias: regra pura testável (Rodízio SP + dedup + fontes)
// ----------------------------------------------------------------------------
// Módulo sem dependência de Deno/Supabase para permitir testes unitários
// (Deno test, tsx, Vitest). Nenhum dado fictício é gerado.
// ============================================================================

export type CategoriaNoticia =
  | "rodizio"
  | "transito_alagamento"
  | "combustivel"
  | "pedagio"
  | "feriado"
  | "aviso_operacional";

export interface Feriado {
  date: string; // YYYY-MM-DD
  name: string;
  type?: string;
  weekday?: string;
}

export interface NoticiaRadarInsert {
  categoria: CategoriaNoticia;
  titulo: string;
  resumo: string;
  regiao: string;
  fonte_nome: string;
  fonte_url: string;
  publicado_em: string;
  valido_ate: string | null;
  dados_json: Record<string, unknown>;
  hash_dedup: string;
  ativo: boolean;
}

export interface RodizioSpResultado {
  dataSp: string; // YYYY-MM-DD
  diaSemana: number; // 0=domingo ... 6=sábado
  diaSemanaNome: string;
  suspenso: boolean;
  motivoSuspensao: string | null;
  finaisPlaca: string[];
  horarios: string[];
  regiao: string;
  titulo: string;
  resumo: string;
}

export interface StatusCategoriaSync {
  status: "ativo" | "sem_publicacao" | "aguardando_integracao";
  fonte_nome: string;
  fonte_url: string;
  detalhe?: string;
}

export const FONTE_CET_SP = {
  nome: "CET-SP",
  url: "https://www.cetsp.com.br/",
};
export const FONTE_BRASILAPI = {
  nome: "BrasilAPI",
  url: "https://brasilapi.com.br/docs#tag/Feriados",
};
export const FONTE_CGESP = {
  nome: "CGE-SP",
  url: "https://www.cgesp.org/v3/alagamentos.jsp",
};
export const FONTE_CET_TRANSITO = {
  nome: "CET-SP Trânsito Agora",
  url: "https://www.cetsp.com.br/transito-agora/transito-nas-principais-vias.aspx",
};
export const FONTE_ANP = {
  nome: "ANP",
  url: "https://www.gov.br/anp/pt-br/centrais-de-conteudo/dados-abertos",
};
export const FONTE_ARTESP = {
  nome: "ARTESP",
  url: "https://www.artesp.sp.gov.br/",
};

export const RODIZIO_HORARIOS = ["07:00-10:00", "17:00-20:00"];
export const RODIZIO_REGIAO = "São Paulo - Centro Expandido";

const DIA_SEMANA_NOME = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];

const FINAIS_POR_DIA: Record<number, string[]> = {
  1: ["1", "2"],
  2: ["3", "4"],
  3: ["5", "6"],
  4: ["7", "8"],
  5: ["9", "0"],
};

// Feriados municipais/estaduais fixos relevantes para a cidade de São Paulo.
const FERIADOS_SP_FIXOS: Record<string, string> = {
  "01-25": "Aniversário da Cidade de São Paulo",
  "07-09": "Revolução Constitucionalista (feriado estadual SP)",
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function partesDataSp(data: Date): {
  ano: number;
  mes: number;
  dia: number;
  diaSemana: number;
} {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const partes = fmt.formatToParts(data);
  const get = (tipo: string) =>
    partes.find((p) => p.type === tipo)?.value ?? "";
  const mapa: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    ano: Number(get("year")),
    mes: Number(get("month")),
    dia: Number(get("day")),
    diaSemana: mapa[get("weekday")] ?? 0,
  };
}

export function dataSpIso(data: Date): string {
  const { ano, mes, dia } = partesDataSp(data);
  return `${ano}-${pad2(mes)}-${pad2(dia)}`;
}

// Cálculo gregoriano da Páscoa (algoritmo de Meeus/Jones/Butcher).
function pascoa(ano: number): Date {
  const a = ano % 19;
  const b = Math.floor(ano / 100);
  const c = ano % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(ano, mes - 1, dia));
}

function somarDias(data: Date, dias: number): Date {
  const d = new Date(data.getTime());
  d.setUTCDate(d.getUTCDate() + dias);
  return d;
}

function ymdUtc(data: Date): string {
  return `${data.getUTCFullYear()}-${pad2(data.getUTCMonth() + 1)}-${pad2(data.getUTCDate())}`;
}

/**
 * Feriados nacionais brasileiros calculados localmente (regra civil oficial),
 * usados como salvaguarda determinística quando a BrasilAPI não responde.
 * Inclui os mesmos feriados retornados pela BrasilAPI (Carnaval, Sexta-feira
 * Santa, Páscoa, Corpus Christi e datas fixas).
 */
export function feriadosNacionaisComputados(ano: number): Feriado[] {
  const p = pascoa(ano);
  const lista: Feriado[] = [
    { date: `${ano}-01-01`, name: "Confraternização mundial", type: "national" },
    { date: ymdUtc(somarDias(p, -48)), name: "Carnaval", type: "national" },
    { date: ymdUtc(somarDias(p, -47)), name: "Carnaval", type: "national" },
    { date: ymdUtc(somarDias(p, -2)), name: "Sexta-feira Santa", type: "national" },
    { date: ymdUtc(p), name: "Páscoa", type: "national" },
    { date: `${ano}-04-21`, name: "Tiradentes", type: "national" },
    { date: `${ano}-05-01`, name: "Dia do trabalho", type: "national" },
    { date: ymdUtc(somarDias(p, 60)), name: "Corpus Christi", type: "national" },
    { date: `${ano}-09-07`, name: "Independência do Brasil", type: "national" },
    { date: `${ano}-10-12`, name: "Nossa Senhora Aparecida", type: "national" },
    { date: `${ano}-11-02`, name: "Finados", type: "national" },
    { date: `${ano}-11-15`, name: "Proclamação da República", type: "national" },
    { date: `${ano}-11-20`, name: "Dia Nacional de Zumbi e da Consciência Negra", type: "national" },
    { date: `${ano}-12-25`, name: "Natal", type: "national" },
  ];
  return lista;
}

export function feriadosMunicipaisSpFixos(ano: number): Feriado[] {
  return Object.entries(FERIADOS_SP_FIXOS).map(([mmdd, name]) => {
    const [mm, dd] = mmdd.split("-");
    return {
      date: `${ano}-${mm}-${dd}`,
      name,
      type: "municipal/estadual",
    };
  });
}

function normalizarFeriados(feriados: Feriado[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const f of feriados) {
    const data = String(f?.date || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) continue;
    if (!map.has(data)) map.set(data, String(f?.name || "Feriado").trim());
  }
  return map;
}

/**
 * Regra oficial determinística do Rodízio Municipal de SP:
 *   seg -> 1 e 2 | ter -> 3 e 4 | qua -> 5 e 6 | qui -> 7 e 8 | sex -> 9 e 0
 *   sábado, domingo ou feriado nacional/municipal/estadual SP -> suspenso
 *   horários de pico: 07h–10h e 17h–20h no Centro Expandido.
 */
export function calcularRodizioSp(
  data: Date,
  feriados: Feriado[] = [],
): RodizioSpResultado {
  const { ano, mes, dia, diaSemana } = partesDataSp(data);
  const dataSp = `${ano}-${pad2(mes)}-${pad2(dia)}`;
  const diaSemanaNome = DIA_SEMANA_NOME[diaSemana] ?? "domingo";

  const feriadosMap = normalizarFeriados([
    ...feriadosNacionaisComputados(ano),
    ...feriadosMunicipaisSpFixos(ano),
    ...feriados,
  ]);

  let suspenso = false;
  let motivoSuspensao: string | null = null;

  if (diaSemana === 0 || diaSemana === 6) {
    suspenso = true;
    motivoSuspensao = diaSemana === 0 ? "domingo" : "sábado";
  } else if (feriadosMap.has(dataSp)) {
    suspenso = true;
    motivoSuspensao = feriadosMap.get(dataSp) || "feriado";
  }

  const finaisPlaca = suspenso ? [] : [...(FINAIS_POR_DIA[diaSemana] ?? [])];
  const dataBr = `${pad2(dia)}/${pad2(mes)}/${ano}`;

  if (suspenso) {
    const motivoTxt = motivoSuspensao === "sábado" || motivoSuspensao === "domingo"
      ? motivoSuspensao
      : `feriado (${motivoSuspensao})`;
    return {
      dataSp,
      diaSemana,
      diaSemanaNome,
      suspenso: true,
      motivoSuspensao,
      finaisPlaca: [],
      horarios: [...RODIZIO_HORARIOS],
      regiao: RODIZIO_REGIAO,
      titulo: "Rodízio SP suspenso hoje",
      resumo:
        `Rodízio Municipal de SP suspenso em ${dataBr} (${diaSemanaNome}) por ${motivoTxt}.`,
    };
  }

  const finaisTxt = finaisPlaca.join(" e ");
  return {
    dataSp,
    diaSemana,
    diaSemanaNome,
    suspenso: false,
    motivoSuspensao: null,
    finaisPlaca,
    horarios: [...RODIZIO_HORARIOS],
    regiao: RODIZIO_REGIAO,
    titulo: `Rodízio SP hoje: finais ${finaisTxt}`,
    resumo:
      `Em ${dataBr} (${diaSemanaNome}), placas com final ${finaisTxt} não circulam no Centro Expandido de São Paulo das 07h às 10h e das 17h às 20h.`,
  };
}

export async function sha256Hex(texto: string): Promise<string> {
  const bytes = new TextEncoder().encode(texto);
  const hash = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function gerarNoticiaRodizio(
  data: Date,
  feriados: Feriado[] = [],
): Promise<NoticiaRadarInsert> {
  const r = calcularRodizioSp(data, feriados);
  const { ano, mes, dia } = partesDataSp(data);
  // Validade até o fim do dia em SP (03:00 UTC do dia seguinte cobre -03).
  const fimDoDia = new Date(Date.UTC(ano, mes - 1, dia + 1, 3, 0, 0));
  const hash = await sha256Hex(`rodizio:${r.dataSp}:v1`);
  return {
    categoria: "rodizio",
    titulo: r.titulo,
    resumo: r.resumo,
    regiao: r.regiao,
    fonte_nome: FONTE_CET_SP.nome,
    fonte_url: FONTE_CET_SP.url,
    publicado_em: data.toISOString(),
    valido_ate: fimDoDia.toISOString(),
    dados_json: {
      data_sp: r.dataSp,
      dia_semana: r.diaSemana,
      dia_semana_nome: r.diaSemanaNome,
      suspenso: r.suspenso,
      motivo_suspensao: r.motivoSuspensao,
      finais_placa: r.finaisPlaca,
      horarios: r.horarios,
      regiao: r.regiao,
      regra: "CET-SP Rodízio Municipal determinístico",
    },
    hash_dedup: hash,
    ativo: true,
  };
}

export async function gerarNoticiaFeriado(
  data: Date,
  feriados: Feriado[],
): Promise<NoticiaRadarInsert | null> {
  const dataSp = dataSpIso(data);
  const feriado = feriados.find((f) => String(f.date || "").trim() === dataSp);
  if (!feriado) return null;
  const { ano, mes, dia } = partesDataSp(data);
  const fimDoDia = new Date(Date.UTC(ano, mes - 1, dia + 1, 3, 0, 0));
  const nome = String(feriado.name || "Feriado").trim();
  const hash = await sha256Hex(`feriado:${dataSp}:${nome}`).catch(() => "");
  return {
    categoria: "feriado",
    titulo: `Feriado hoje: ${nome}`,
    resumo: `${dataSp.split("-").reverse().join("/")} é feriado (${feriado.type || "nacional"}): ${nome}.`,
    regiao: "Brasil",
    fonte_nome: FONTE_BRASILAPI.nome,
    fonte_url: "https://brasilapi.com.br/api/feriados/v1/" + ano,
    publicado_em: data.toISOString(),
    valido_ate: fimDoDia.toISOString(),
    dados_json: {
      data: dataSp,
      nome,
      tipo: feriado.type || "national",
      fonte_original: "BrasilAPI / feriados oficiais",
    },
    hash_dedup: hash || `feriado:${dataSp}:${nome}`,
    ativo: true,
  };
}

/**
 * Upsert lógico idempotente por `hash_dedup` (mesma semântica do
 * upsert(..., { onConflict: "hash_dedup" }) no Supabase).
 */
export function aplicarUpsertLogico(
  existentes: NoticiaRadarInsert[],
  recebidas: NoticiaRadarInsert[],
): NoticiaRadarInsert[] {
  const porHash = new Map<string, NoticiaRadarInsert>();
  for (const item of existentes) porHash.set(item.hash_dedup, item);
  for (const item of recebidas) porHash.set(item.hash_dedup, item);
  return Array.from(porHash.values());
}

export const STATUS_AGUARDANDO_INTEGRACAO: Record<
  "transito_alagamento" | "combustivel" | "pedagio",
  StatusCategoriaSync
> = {
  transito_alagamento: {
    status: "aguardando_integracao",
    fonte_nome: "CET-SP / CGE-SP",
    fonte_url: FONTE_CGESP.url,
    detalhe:
      "Portais oficiais CET-SP (trânsito) e CGE-SP (alagamentos) respondem em HTML público, sem API/feed JSON público gratuito estável. Não há publicação automática até integração oficial.",
  },
  combustivel: {
    status: "aguardando_integracao",
    fonte_nome: "ANP",
    fonte_url: FONTE_ANP.url,
    detalhe:
      "ANP disponibiliza dados abertos em planilhas mensais (sem API pública gratuita de preço médio em tempo real configurada). Preços não são estimados nem inventados.",
  },
  pedagio: {
    status: "aguardando_integracao",
    fonte_nome: "ARTESP",
    fonte_url: FONTE_ARTESP.url,
    detalhe:
      "ARTESP/concessionárias não oferecem API pública gratuita homologada para tarifas/interdições em tempo real. Sem publicação automática.",
  },
};

export function normalizarFeriadosBrasilApi(json: unknown): Feriado[] {
  if (!Array.isArray(json)) return [];
  const out: Feriado[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const date = String(obj.date || "").trim();
    const name = String(obj.name || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !name) continue;
    out.push({
      date,
      name,
      type: typeof obj.type === "string" ? obj.type : "national",
      weekday: typeof obj.weekday === "string" ? obj.weekday : undefined,
    });
  }
  return out;
}

export function urlFeriadosBrasilApi(ano: number): string {
  return `https://brasilapi.com.br/api/feriados/v1/${ano}`;
}
