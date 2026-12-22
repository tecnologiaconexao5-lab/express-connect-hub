import { supabase } from "@/lib/supabase";
import { rotuloStatusOrientacaoDespacho } from "@/lib/orientacaoDespachoTemplate";

/**
 * Diário da OS — Linha do Tempo compartilhada da equipe.
 *
 * Reutiliza `public.os_historico` (RLS staff já existente: os_historico_write_staff
 * para f_portal_is_staff(); sem triggers automáticos conflitantes). Notas manuais
 * são imutáveis e identificadas por um prefixo estável em `acao`:
 *   DIARIO_OS|<Categoria>|<fixada|normal>
 * O texto vai em `descricao` (preservando quebras de linha), o autor em `usuario`
 * e o timestamp em `created_at` (UTC no banco, exibido em BRT na tela).
 */

export const CATEGORIAS_DIARIO_OS = [
  "Atualização",
  "Motorista",
  "Cliente",
  "Atraso / Espera",
  "Acesso / Portaria",
  "Financeiro",
] as const;

export type CategoriaDiarioOS = (typeof CATEGORIAS_DIARIO_OS)[number];

export type FiltroDiarioOS = "tudo" | "equipe" | "automatico" | "fixadas";

export const FILTROS_DIARIO_OS: Array<{ value: FiltroDiarioOS; label: string }> = [
  { value: "tudo", label: "Tudo" },
  { value: "equipe", label: "Equipe" },
  { value: "automatico", label: "Automático" },
  { value: "fixadas", label: "Fixadas" },
];

export const PREFIXO_ACAO_DIARIO = "DIARIO_OS|";

export interface EventoDiarioOS {
  id: string;
  tipo: "manual" | "automatico";
  fonte: "os_historico" | "eventos_oficiais" | "historico_os" | "operation_timeline";
  categoria: string | null;
  fixada: boolean;
  autor: string | null;
  titulo: string;
  texto: string;
  createdAt: string;
  createdAtMs: number;
  statusNovo?: string | null;
}

export interface ResumoDiarioOs {
  total: number;
  fixada: boolean;
}

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

function normalizarCategoria(categoria: string | null | undefined): CategoriaDiarioOS {
  const c = texto(categoria);
  return (CATEGORIAS_DIARIO_OS as readonly string[]).includes(c)
    ? (c as CategoriaDiarioOS)
    : "Atualização";
}

export function serializarAcaoDiario(categoria: string | null | undefined, fixada: boolean): string {
  return `${PREFIXO_ACAO_DIARIO}${normalizarCategoria(categoria)}|${fixada ? "fixada" : "normal"}`;
}

export function parseAcaoDiario(acao: unknown): {
  manual: boolean;
  categoria: CategoriaDiarioOS;
  fixada: boolean;
} {
  const bruto = texto(acao);
  if (!bruto.startsWith(PREFIXO_ACAO_DIARIO)) {
    return { manual: false, categoria: "Atualização", fixada: false };
  }
  const partes = bruto.slice(PREFIXO_ACAO_DIARIO.length).split("|");
  return {
    manual: true,
    categoria: normalizarCategoria(partes[0]),
    fixada: (partes[1] || "").toLowerCase() === "fixada",
  };
}

/** Timestamp sem fuso (timestamp without time zone) é tratado como UTC no banco. */
export function parseTimestampDiario(valor: unknown): Date | null {
  const bruto = texto(valor);
  if (!bruto) return null;
  let iso = bruto;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(bruto)) {
    iso = `${bruto.replace(" ", "T")}Z`;
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Exibe UTC em America/Sao_Paulo: `dd/MM às HH:mm`. */
export function formatarDataHoraDiarioBR(valor: unknown): string {
  const d = parseTimestampDiario(valor);
  if (!d) return "—";
  try {
    const parts = new Intl.DateTimeFormat("pt-BR", {
      timeZone: "America/Sao_Paulo",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const get = (tipo: string) => parts.find((p) => p.type === tipo)?.value || "";
    return `${get("day")}/${get("month")} às ${get("hour")}:${get("minute")}`;
  } catch {
    return "—";
  }
}

export function timestampDiarioMs(valor: unknown): number {
  const d = parseTimestampDiario(valor);
  return d ? d.getTime() : 0;
}

export function ordenarEventosDiarioDesc(eventos: EventoDiarioOS[]): EventoDiarioOS[] {
  return [...eventos].sort((a, b) => {
    if (b.createdAtMs !== a.createdAtMs) return b.createdAtMs - a.createdAtMs;
    return String(b.id).localeCompare(String(a.id));
  });
}

export function filtrarEventosDiario(
  eventos: EventoDiarioOS[],
  filtro: FiltroDiarioOS,
): EventoDiarioOS[] {
  switch (filtro) {
    case "equipe":
      return eventos.filter((e) => e.tipo === "manual");
    case "automatico":
      return eventos.filter((e) => e.tipo === "automatico");
    case "fixadas":
      return eventos.filter((e) => e.tipo === "manual" && e.fixada);
    case "tudo":
    default:
      return eventos;
  }
}

export function obterNotasFixadasDiario(eventos: EventoDiarioOS[]): EventoDiarioOS[] {
  return ordenarEventosDiarioDesc(
    eventos.filter((e) => e.tipo === "manual" && e.fixada),
  );
}

function chaveDedupAutomatico(e: EventoDiarioOS): string {
  const minuto = Math.floor((e.createdAtMs || 0) / 60000);
  return `${e.tipo}|${e.titulo.toLowerCase()}|${e.texto.toLowerCase()}|${minuto}`;
}

export function deduplicarEventosDiario(eventos: EventoDiarioOS[]): EventoDiarioOS[] {
  const vistos = new Set<string>();
  const saida: EventoDiarioOS[] = [];
  for (const e of ordenarEventosDiarioDesc(eventos)) {
    const chave = e.tipo === "manual" ? `manual|${e.id}` : chaveDedupAutomatico(e);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    saida.push(e);
  }
  return saida;
}

const TITULOS_AUTOMATICOS: Record<string, string> = {
  "os.ordem_servico.criada": "OS criada",
  "os.ordem_servico.status_changed": "Mudança de status",
  "os.ordem_servico.finalizada": "OS finalizada",
  "os.ordem_servico.cancelada": "OS cancelada",
  operation_accepted: "Operação aceita",
  arrived_pickup: "Chegou na coleta",
  loading_started: "Carregamento iniciado",
  loading_finished: "Carregamento finalizado",
  route_started: "Saiu em rota",
  arrived_delivery: "Chegou na entrega",
  unloading_started: "Descarregamento iniciado",
  unloading_finished: "Descarregamento finalizado",
  pod_sent: "Comprovante registrado",
  operation_finished: "Operação finalizada",
  incident_created: "Ocorrência registrada",
  "tracking.iniciado": "Rastreamento iniciado",
};

function rotuloEventoAutomatico(tipo: string | null | undefined, fallback?: string | null): string {
  const t = texto(tipo);
  if (TITULOS_AUTOMATICOS[t]) return TITULOS_AUTOMATICOS[t];
  const fb = texto(fallback);
  if (fb) return fb;
  return t || "Evento automático";
}

function payloadSeguro(valor: unknown): Record<string, unknown> {
  if (!valor) return {};
  if (typeof valor === "object" && !Array.isArray(valor)) return valor as Record<string, unknown>;
  if (typeof valor === "string") {
    try {
      const parsed = JSON.parse(valor);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

function textoEventoStatus(payload: Record<string, unknown>): string {
  const anterior = texto(payload.status_anterior);
  const novo = texto(payload.status_novo);
  if (!novo) return "";
  if (anterior) {
    return `Status: ${rotuloStatusOrientacaoDespacho(anterior)} → ${rotuloStatusOrientacaoDespacho(novo)}`;
  }
  return `Status: ${rotuloStatusOrientacaoDespacho(novo)}`;
}

function mapearLinhaOsHistorico(row: Record<string, unknown>): EventoDiarioOS | null {
  const id = texto(row.id);
  if (!id) return null;
  const acao = texto(row.acao);
  const parsed = parseAcaoDiario(acao);
  const createdAt = texto(row.created_at);
  const createdAtMs = timestampDiarioMs(createdAt);
  if (parsed.manual) {
    return {
      id: `manual:${id}`,
      tipo: "manual",
      fonte: "os_historico",
      categoria: parsed.categoria,
      fixada: parsed.fixada,
      autor: texto(row.usuario) || "Equipe",
      titulo: parsed.categoria,
      texto: texto(row.descricao),
      createdAt,
      createdAtMs,
      statusNovo: null,
    };
  }
  const descricao = texto(row.descricao);
  return {
    id: `auto:os_historico:${id}`,
    tipo: "automatico",
    fonte: "os_historico",
    categoria: null,
    fixada: false,
    autor: texto(row.usuario) || "Sistema",
    titulo: acao || "Registro automático",
    texto: descricao,
    createdAt,
    createdAtMs,
    statusNovo: texto(row.status_novo) || null,
  };
}

function mapearEventoOficial(row: Record<string, unknown>): EventoDiarioOS | null {
  const id = texto(row.id);
  const eventType = texto(row.event_type);
  if (!id || !eventType) return null;
  const payload = payloadSeguro(row.payload);
  const createdAt = texto(row.created_at);
  return {
    id: `auto:evento:${id}`,
    tipo: "automatico",
    fonte: "eventos_oficiais",
    categoria: null,
    fixada: false,
    autor: texto(row.source) || "Sistema",
    titulo: rotuloEventoAutomatico(eventType),
    texto: textoEventoStatus(payload),
    createdAt,
    createdAtMs: timestampDiarioMs(createdAt),
    statusNovo: texto(payload.status_novo) || null,
  };
}

function mapearItemHistoricoJson(row: Record<string, unknown>, idx: number): EventoDiarioOS | null {
  const acao = texto(row.acao);
  const data = texto(row.data);
  if (!acao) return null;
  return {
    id: `auto:historico_json:${idx}`,
    tipo: "automatico",
    fonte: "historico_os",
    categoria: null,
    fixada: false,
    autor: texto(row.usuario) || "Sistema",
    titulo: acao,
    texto: texto(row.descricao),
    createdAt: data,
    createdAtMs: timestampDiarioMs(data),
    statusNovo: texto(row.status_novo) || null,
  };
}

function mapearEventoTimeline(row: Record<string, unknown>): EventoDiarioOS | null {
  const id = texto(row.id);
  const tipo = texto(row.type);
  if (!id || !tipo) return null;
  const createdAt = texto(row.created_at || row.event_time);
  const meta = payloadSeguro(row.metadata);
  return {
    id: `auto:timeline:${id}`,
    tipo: "automatico",
    fonte: "operation_timeline",
    categoria: null,
    fixada: false,
    autor: texto(meta.source) || "App",
    titulo: rotuloEventoAutomatico(tipo, texto(row.title)),
    texto: texto(row.description),
    createdAt,
    createdAtMs: timestampDiarioMs(createdAt),
    statusNovo: null,
  };
}

export async function listarDiarioOS(osId: string): Promise<EventoDiarioOS[]> {
  if (!osId) return [];
  const eventos: EventoDiarioOS[] = [];

  const [histRes, evRes, osRes] = await Promise.all([
    supabase
      .from("os_historico")
      .select("id, os_id, ordem_servico_id, acao, descricao, status_novo, usuario, created_at")
      .or(`os_id.eq.${osId},ordem_servico_id.eq.${osId}`)
      .order("created_at", { ascending: false })
      .limit(200)
      .then((r) => r, () => ({ data: [], error: null })),
    supabase
      .from("eventos_oficiais")
      .select("id, event_type, entity_id, source, payload, created_at")
      .eq("entity_id", osId)
      .order("created_at", { ascending: false })
      .limit(100)
      .then((r) => r, () => ({ data: [], error: null })),
    supabase
      .from("ordens_servico")
      .select("historico")
      .eq("id", osId)
      .maybeSingle()
      .then((r) => r, () => ({ data: null, error: null })),
  ]);

  for (const row of ((histRes.data || []) as Record<string, unknown>[])) {
    const ev = mapearLinhaOsHistorico(row);
    if (ev) eventos.push(ev);
  }
  for (const row of ((evRes.data || []) as Record<string, unknown>[])) {
    const ev = mapearEventoOficial(row);
    if (ev) eventos.push(ev);
  }
  const histJson = (osRes.data as { historico?: unknown } | null)?.historico;
  if (Array.isArray(histJson)) {
    histJson.forEach((item, idx) => {
      if (item && typeof item === "object") {
        const ev = mapearItemHistoricoJson(item as Record<string, unknown>, idx);
        if (ev) eventos.push(ev);
      }
    });
  }

  // App/timeline operacional (opcional/resiliente): alocações da OS.
  try {
    const { data: alocs } = await supabase
      .from("alocacoes_escala")
      .select("id")
      .eq("ordem_servico_id", osId)
      .limit(20);
    const alocIds = ((alocs || []) as Array<{ id?: string }>)
      .map((a) => String(a.id || ""))
      .filter(Boolean);
    if (alocIds.length > 0) {
      const { data: tl } = await supabase
        .from("operation_timeline_events")
        .select("id, operation_id, type, title, description, metadata, event_time, created_at")
        .in("operation_id", alocIds)
        .order("created_at", { ascending: false })
        .limit(100);
      for (const row of ((tl || []) as Record<string, unknown>[])) {
        const ev = mapearEventoTimeline(row);
        if (ev) eventos.push(ev);
      }
    }
  } catch {
    // leitura resiliente
  }

  return deduplicarEventosDiario(eventos);
}

async function resolverAutorAtual(): Promise<string> {
  try {
    const { data } = await supabase.auth.getUser();
    const user = data?.user;
    const meta = (user?.user_metadata || {}) as Record<string, unknown>;
    const nome = texto(meta.nome) || texto(meta.name) || texto(meta.full_name);
    if (nome) return nome;
    if (user?.email) return user.email;
  } catch {
    // fallback
  }
  return "Operador TMS";
}

export async function registrarNotaDiarioOS(input: {
  osId: string;
  texto: string;
  categoria?: string | null;
  fixada?: boolean;
}): Promise<{ ok: boolean; nota?: EventoDiarioOS; erro?: string }> {
  const osId = texto(input.osId);
  const conteudo = String(input.texto ?? "").trim();
  if (!osId) return { ok: false, erro: "OS inválida." };
  if (!conteudo) return { ok: false, erro: "Escreva uma atualização antes de registrar." };
  try {
    const autor = await resolverAutorAtual();
    const categoria = normalizarCategoria(input.categoria);
    const fixada = Boolean(input.fixada);
    const agora = new Date().toISOString();
    const payload = {
      os_id: osId,
      ordem_servico_id: osId,
      acao: serializarAcaoDiario(categoria, fixada),
      descricao: conteudo,
      status_novo: null,
      usuario: autor,
      created_at: agora,
    };
    const { data, error } = await supabase
      .from("os_historico")
      .insert([payload])
      .select("*")
      .single();
    if (error) return { ok: false, erro: error.message };
    const nota = mapearLinhaOsHistorico((data || payload) as Record<string, unknown>);
    return { ok: true, nota: nota || undefined };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Falha ao registrar nota." };
  }
}

export async function alternarFixadaNotaDiarioOS(input: {
  id: string;
  osId: string;
  fixada: boolean;
}): Promise<{ ok: boolean; fixada?: boolean; erro?: string }> {
  if (!input.id || !input.osId) return { ok: false, erro: "Nota inválida." };
  try {
    const { data: row, error: errBusca } = await supabase
      .from("os_historico")
      .select("acao")
      .eq("id", input.id)
      .eq("os_id", input.osId)
      .maybeSingle();
    if (errBusca) return { ok: false, erro: errBusca.message };
    if (!row) return { ok: false, erro: "Nota não encontrada." };
    const parsed = parseAcaoDiario((row as { acao?: string }).acao);
    if (!parsed.manual) return { ok: false, erro: "Apenas notas manuais podem ser fixadas." };
    const novaAcao = serializarAcaoDiario(parsed.categoria, input.fixada);
    const { error } = await supabase
      .from("os_historico")
      .update({ acao: novaAcao })
      .eq("id", input.id)
      .eq("os_id", input.osId);
    if (error) return { ok: false, erro: error.message };
    return { ok: true, fixada: input.fixada };
  } catch (e) {
    return { ok: false, erro: e instanceof Error ? e.message : "Falha ao atualizar fixação." };
  }
}

export async function carregarResumoDiarioPorOs(
  osIds: string[],
): Promise<Record<string, ResumoDiarioOs>> {
  const ids = Array.from(new Set((osIds || []).map((v) => texto(v)).filter(Boolean)));
  const mapa: Record<string, ResumoDiarioOs> = {};
  if (ids.length === 0) return mapa;
  try {
    const { data, error } = await supabase
      .from("os_historico")
      .select("os_id, ordem_servico_id, acao")
      .in("os_id", ids)
      .like("acao", `${PREFIXO_ACAO_DIARIO}%`);
    if (error || !Array.isArray(data)) return mapa;
    for (const row of data as Array<Record<string, unknown>>) {
      const parsed = parseAcaoDiario(row.acao);
      if (!parsed.manual) continue;
      const osId = texto(row.os_id) || texto(row.ordem_servico_id);
      if (!osId) continue;
      const atual = mapa[osId] || { total: 0, fixada: false };
      mapa[osId] = {
        total: atual.total + 1,
        fixada: atual.fixada || parsed.fixada,
      };
    }
  } catch {
    // contadores são best-effort
  }
  return mapa;
}

export function montarResumoEquipeDiario(input: {
  numeroOs?: string | null;
  cliente?: string | null;
  status?: string | null;
  notas: EventoDiarioOs[];
  limite?: number;
}): string {
  const numero = texto(input.numeroOs) || "OS";
  const cliente = texto(input.cliente);
  const status = texto(input.status)
    ? rotuloStatusOrientacaoDespacho(input.status)
    : "—";
  const limite = input.limite ?? 5;
  const notas = ordenarEventosDiarioDesc(
    (input.notas || []).filter((n) => n.tipo === "manual" && texto(n.texto)),
  ).slice(0, limite);
  const linhas = [`DIÁRIO DA OS — ${numero}`, `Status: ${status}`];
  if (cliente) linhas.push(`Cliente: ${cliente}`);
  linhas.push("", "Últimas atualizações da equipe:");
  if (notas.length === 0) {
    linhas.push("• Sem notas manuais registradas.");
  } else {
    for (const n of notas) {
      const textoNota = texto(n.texto).replace(/\s+/g, " ");
      linhas.push(
        `• ${formatarDataHoraDiarioBR(n.createdAt)}${n.fixada ? " [FIXADA]" : ""} [${n.categoria || "Atualização"}] ${n.autor || "Equipe"}: ${textoNota}`,
      );
    }
  }
  linhas.push("", "Conexão Express");
  return linhas.join("\n");
}
