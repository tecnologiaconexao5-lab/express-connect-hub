import { supabase } from "@/lib/supabase";

export interface OcorrenciaTorre {
  id: string;
  os_id: string | null;
  alocacao_id: string | null;
  prestador_id: string | null;
  prestador: string | null;
  cliente_id: string | null;
  tipo: string;
  descricao: string;
  status: string;
  severidade: string | null;
  prioridade: string | null;
  created_at: string;
  updated_at?: string | null;
  resolvida_em?: string | null;
  origem: string | null;
  parada?: string | null;
  evidencias: unknown[];
  metadata: Record<string, unknown>;
  codigo_alocacao?: string | null;
  os_numero?: string | null;
  cliente_nome?: string | null;
  prestador_nome?: string | null;
  ordens_servico?: {
    id: string | null;
    numero: string | null;
    cliente: string | null;
    prestador: string | null;
  } | null;
}

export interface OperacaoOcorrenciaRef {
  osId?: string | null;
  alocacaoId?: string | null;
  prestadorId?: string | null;
  prestadorNome?: string | null;
  clienteId?: string | null;
  codigoAlocacao?: string | null;
  osNumero?: string | null;
}

export interface CriarOcorrenciaTorreInput extends OperacaoOcorrenciaRef {
  tipo: string;
  descricao: string;
  severidade?: "baixa" | "media" | "alta" | "critica";
  prioridade?: "baixa" | "media" | "alta" | "critica";
  status?: string;
}

export const TIPOS_OCORRENCIA_TORRE = [
  { value: "atraso", label: "Atraso na entrega" },
  { value: "mecanico", label: "Problema mecânico" },
  { value: "avaria", label: "Avaria na carga" },
  { value: "falta_volume", label: "Falta de volume" },
  { value: "recusa", label: "Recusa do destinatário" },
  { value: "endereco_nao_localizado", label: "Endereço não localizado" },
  { value: "ausencia_cliente", label: "Ausência do cliente" },
  { value: "problema_parada", label: "Problema na parada" },
  { value: "entrega_parcial", label: "Entrega parcial / insucesso" },
  { value: "devolucao", label: "Devolução" },
  { value: "documental", label: "Problema documental" },
  { value: "outro", label: "Outro" },
] as const;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LINK_SUSPEITO_RE = /(https?:\/\/|\.onion\b|visit\s+https?)/i;

export function ocorrenciaSuspeitaOuOrfa(oc: Partial<OcorrenciaTorre> | Record<string, unknown> | null | undefined): boolean {
  if (!oc) return true;
  const row = oc as Record<string, unknown>;
  const osId = texto(row.os_id ?? oc.os_id);
  const alocacaoId = texto(row.alocacao_id ?? oc.alocacao_id);
  if (!osId && !alocacaoId) return true;
  if (osId && !UUID_RE.test(osId) && !alocacaoId) return true;
  if (alocacaoId && !UUID_RE.test(alocacaoId) && !osId) return true;
  const conteudo = [
    texto(row.tipo ?? oc.tipo),
    texto(row.descricao ?? oc.descricao),
    texto(row.status ?? oc.status),
    serializarSeguro(row.metadata ?? oc.metadata),
  ].join(" ");
  return LINK_SUSPEITO_RE.test(conteudo);
}

function serializarSeguro(valor: unknown): string {
  if (valor == null) return "";
  if (typeof valor === "string") return valor;
  try {
    return JSON.stringify(valor);
  } catch {
    return String(valor);
  }
}

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

function objeto(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : {};
}

function normalizarEvidencias(valor: unknown): unknown[] {
  if (Array.isArray(valor)) return valor;
  if (typeof valor === "string" && valor.trim()) return [valor.trim()];
  return [];
}

function normalizarOcorrencia(row: Record<string, unknown>): OcorrenciaTorre {
  const metadata = objeto(row.metadata);
  const paradaSeq = texto(metadata.sequencia || metadata.parada);
  return {
    id: texto(row.id),
    os_id: texto(row.os_id) || null,
    alocacao_id: texto(row.alocacao_id) || null,
    prestador_id: texto(row.prestador_id) || null,
    prestador: texto(row.prestador) || null,
    cliente_id: texto(row.cliente_id) || null,
    tipo: texto(row.tipo) || "ocorrencia",
    descricao: texto(row.descricao) || texto(row.tipo) || "Ocorrência registrada",
    status: texto(row.status) || "aberta",
    severidade: texto(row.severidade) || null,
    prioridade: texto(row.prioridade) || null,
    created_at: texto(row.created_at) || new Date().toISOString(),
    updated_at: texto(row.updated_at) || null,
    resolvida_em: texto(row.resolvida_em) || null,
    origem: texto(row.origem || row.source || metadata.origem || metadata.source) || "torre_controle",
    parada: texto(row.parada) || (paradaSeq ? `Parada ${paradaSeq}` : null),
    evidencias: normalizarEvidencias(row.evidencias),
    metadata,
    codigo_alocacao: texto(metadata.codigo_alocacao || row.codigo_alocacao) || null,
    os_numero: texto(metadata.os_numero || metadata.numero_os || row.os_numero) || null,
    cliente_nome: texto(metadata.cliente_nome || row.cliente_nome) || null,
    prestador_nome: texto(metadata.prestador_nome || row.prestador_nome) || null,
    ordens_servico: row.ordens_servico && typeof row.ordens_servico === "object"
      ? (row.ordens_servico as OcorrenciaTorre["ordens_servico"])
      : null,
  };
}

function normalizarParadaOcorrencia(row: Record<string, unknown>): OcorrenciaTorre {
  const metadata = objeto(row.metadata);
  const paradaSeq = texto(row.sequencia || row.parada_seq || row.numero_parada || metadata.sequencia);
  const descricao =
    texto(row.descricao || row.observacao || row.motivo || row.problema || row.tipo) ||
    "Ocorrência registrada na parada";
  return {
    id: texto(row.id) || `parada-${texto(row.created_at || row.registrado_em)}`,
    os_id: texto(row.os_id || row.ordem_servico_id) || null,
    alocacao_id: texto(row.alocacao_id) || null,
    prestador_id: texto(row.prestador_id) || null,
    prestador: texto(row.prestador) || null,
    cliente_id: null,
    tipo: texto(row.tipo || row.categoria || "problema_parada"),
    descricao,
    status: texto(row.status) || "aberta",
    severidade: texto(row.severidade || row.gravidade) || "media",
    prioridade: texto(row.prioridade) || "alta",
    created_at: texto(row.created_at || row.registrado_em || row.data_hora) || new Date().toISOString(),
    updated_at: texto(row.updated_at) || null,
    resolvida_em: texto(row.resolvida_em) || null,
    origem: "app_motorista",
    parada: paradaSeq ? `Parada ${paradaSeq}` : texto(row.parada || row.destinatario) || null,
    evidencias: normalizarEvidencias(row.evidencias || row.fotos || row.foto_url || row.foto_path),
    metadata: { ...metadata, table: "parada_ocorrencias" },
  };
}

export async function listarOcorrenciasOperacao(input: {
  osId?: string | null;
  alocacaoId?: string | null;
  limit?: number;
}): Promise<OcorrenciaTorre[]> {
  const limit = input.limit ?? 100;
  const osId = texto(input.osId) || null;
  const alocacaoId = texto(input.alocacaoId) || null;
  if (!osId && !alocacaoId) return [];

  const lista: OcorrenciaTorre[] = [];

  try {
    let query = supabase.from("ocorrencias").select("*").order("created_at", { ascending: false }).limit(limit);
    const osValido = osId && UUID_RE.test(osId) ? osId : null;
    const alocValido = alocacaoId && UUID_RE.test(alocacaoId) ? alocacaoId : null;
    if (osValido && alocValido) query = query.or(`os_id.eq.${osValido},alocacao_id.eq.${alocValido}`);
    else if (alocValido) query = query.eq("alocacao_id", alocValido);
    else if (osValido) query = query.eq("os_id", osValido);
    else return [];
    const { data, error } = await query;
    if (!error && Array.isArray(data)) {
      for (const row of data as Record<string, unknown>[]) {
        const oc = normalizarOcorrencia(row);
        if (!ocorrenciaSuspeitaOuOrfa(oc)) lista.push(oc);
      }
    }
  } catch {
    // leitura resiliente: a tabela canônica pode falhar sem derrubar o painel
  }

  try {
    const osValido = osId && UUID_RE.test(osId) ? osId : null;
    const alocValido = alocacaoId && UUID_RE.test(alocacaoId) ? alocacaoId : null;
    const filtros: string[] = [];
    if (!osValido && !alocValido) return lista;
    if (osValido) filtros.push(`os_id.eq.${osValido}`);
    if (alocValido) filtros.push(`alocacao_id.eq.${alocValido}`);
    const { data, error } = await supabase
      .from("parada_ocorrencias")
      .select("*")
      .or(filtros.join(","))
      .limit(limit);
    if (!error && Array.isArray(data)) {
      for (const row of data as Record<string, unknown>[]) {
        const oc = normalizarParadaOcorrencia(row);
        if (!ocorrenciaSuspeitaOuOrfa(oc)) lista.push(oc);
      }
    }
  } catch {
    // tabela opcional (App): ausência não interrompe a aba Ocorridos
  }

  return lista.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
}

export async function listarOcorrenciasTorreRecentes(limit: number = 30): Promise<OcorrenciaTorre[]> {
  try {
    const { data, error } = await supabase
      .from("ocorrencias")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error || !Array.isArray(data)) return [];

    const base = (data as Record<string, unknown>[])
      .map(normalizarOcorrencia)
      .filter((oc) => !ocorrenciaSuspeitaOuOrfa(oc));
    const osIds = [...new Set(base.map((o) => o.os_id).filter((id): id is string => !!id && UUID_RE.test(id)))];
    const alocIds = [...new Set(base.map((o) => o.alocacao_id).filter((id): id is string => !!id && UUID_RE.test(id)))];

    const [osRes, alocRes] = await Promise.all([
      osIds.length
        ? supabase.from("ordens_servico").select("id, numero, cliente, prestador").in("id", osIds)
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      alocIds.length
        ? supabase.from("alocacoes_escala").select("id, codigo_alocacao, ordem_servico_id, cliente_id, prestador_id").in("id", alocIds)
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ]);

    const osMap = new Map<string, Record<string, unknown>>();
    for (const row of (osRes.data || []) as Record<string, unknown>[]) {
      osMap.set(texto(row.id), row);
    }
    const alocMap = new Map<string, Record<string, unknown>>();
    for (const row of (alocRes.data || []) as Record<string, unknown>[]) {
      alocMap.set(texto(row.id), row);
    }

    const clienteIds = new Set<string>();
    const prestadorIds = new Set<string>();
    const addId = (set: Set<string>, valor: unknown) => {
      const id = texto(valor);
      if (UUID_RE.test(id)) set.add(id);
    };
    for (const oc of base) {
      addId(clienteIds, oc.cliente_id);
      addId(prestadorIds, oc.prestador_id);
      if (oc.prestador) addId(prestadorIds, oc.prestador);
      const os = oc.os_id ? osMap.get(oc.os_id) : null;
      const aloc = oc.alocacao_id ? alocMap.get(oc.alocacao_id) : null;
      addId(clienteIds, os?.cliente);
      addId(prestadorIds, os?.prestador);
      addId(clienteIds, aloc?.cliente_id);
      addId(prestadorIds, aloc?.prestador_id);
    }

    const [clientesRes, prestadoresRes] = await Promise.all([
      clienteIds.size
        ? supabase.from("clientes").select("id, nome_fantasia, razao_social").in("id", [...clienteIds])
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      prestadorIds.size
        ? supabase.from("prestadores").select("id, nome_completo").in("id", [...prestadorIds])
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ]);
    const clienteNomeMap = new Map<string, string>();
    for (const row of (clientesRes.data || []) as Record<string, unknown>[]) {
      const nome = texto(row.nome_fantasia) || texto(row.razao_social);
      if (nome) clienteNomeMap.set(texto(row.id), nome);
    }
    const prestadorNomeMap = new Map<string, string>();
    for (const row of (prestadoresRes.data || []) as Record<string, unknown>[]) {
      const nome = texto(row.nome_completo);
      if (nome) prestadorNomeMap.set(texto(row.id), nome);
    }

    return base.map((oc) => {
      const os = oc.os_id ? osMap.get(oc.os_id) || null : null;
      const aloc = oc.alocacao_id ? alocMap.get(oc.alocacao_id) || null : null;
      const codigo = texto(aloc?.codigo_alocacao) || oc.codigo_alocacao || null;
      const numeroOS = texto(os?.numero) || oc.os_numero || null;
      const clienteId = oc.cliente_id || texto(os?.cliente) || texto(aloc?.cliente_id) || null;
      const prestadorId = oc.prestador_id || texto(os?.prestador) || texto(aloc?.prestador_id) || null;
      return {
        ...oc,
        codigo_alocacao: codigo,
        os_numero: numeroOS,
        cliente_id: clienteId,
        prestador_id: prestadorId,
        cliente_nome: oc.cliente_nome || clienteNomeMap.get(texto(clienteId)) || null,
        prestador_nome:
          oc.prestador_nome ||
          prestadorNomeMap.get(texto(prestadorId)) ||
          prestadorNomeMap.get(texto(oc.prestador)) ||
          null,
        ordens_servico: {
          id: oc.os_id,
          numero: codigo || numeroOS || "—",
          cliente: texto(os?.cliente) || clienteId || null,
          prestador: texto(os?.prestador) || prestadorId || null,
        },
      };
    });
  } catch {
    return [];
  }
}

export async function criarOcorrenciaTorre(
  input: CriarOcorrenciaTorreInput
): Promise<{ sucesso: boolean; id?: string; erro?: string }> {
  const tipo = texto(input.tipo);
  const descricao = texto(input.descricao);
  if (!tipo || !descricao) return { sucesso: false, erro: "Tipo e descrição são obrigatórios." };

  const agora = new Date().toISOString();
  const osId = texto(input.osId) && UUID_RE.test(texto(input.osId)) ? texto(input.osId) : null;
  const alocacaoId = texto(input.alocacaoId) && UUID_RE.test(texto(input.alocacaoId)) ? texto(input.alocacaoId) : null;
  const prestadorId = texto(input.prestadorId) && UUID_RE.test(texto(input.prestadorId)) ? texto(input.prestadorId) : null;
  const clienteId = texto(input.clienteId) && UUID_RE.test(texto(input.clienteId)) ? texto(input.clienteId) : null;

  const payload: Record<string, unknown> = {
    os_id: osId,
    alocacao_id: alocacaoId,
    prestador_id: prestadorId,
    prestador: texto(input.prestadorNome) || null,
    cliente_id: clienteId,
    tipo,
    descricao,
    status: input.status || "aberta",
    severidade: input.severidade || "alta",
    prioridade: input.prioridade || input.severidade || "alta",
    visivel_cliente: false,
    evidencias: [],
    metadata: {
      origem: "torre_controle",
      codigo_alocacao: texto(input.codigoAlocacao) || null,
      os_numero: texto(input.osNumero) || null,
      prestador_nome: texto(input.prestadorNome) || null,
      registrado_em: agora,
    },
    created_at: agora,
    updated_at: agora,
  };

  try {
    const { data, error } = await supabase.from("ocorrencias").insert(payload).select("id").maybeSingle();
    if (error) return { sucesso: false, erro: error.message };
    const id = texto((data as Record<string, unknown> | null)?.id) || undefined;

    if (alocacaoId) {
      try {
        await supabase
          .from("alocacoes_escala")
          .update({
            status: "ocorrencia",
            ocorrencias_descricao: descricao,
            updated_at: agora,
          })
          .eq("id", alocacaoId)
          .not("status", "in", "(concluida,cancelada,recusada)");
      } catch {
        // atualização operacional best-effort; a ocorrência já foi persistida
      }
    }

    return { sucesso: true, id };
  } catch (err: unknown) {
    return { sucesso: false, erro: err instanceof Error ? err.message : "Erro desconhecido" };
  }
}

export async function atualizarStatusOcorrenciaTorre(
  id: string,
  status: string
): Promise<{ sucesso: boolean; erro?: string }> {
  if (!id) return { sucesso: false, erro: "Ocorrência inválida." };
  try {
    const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
    if (["resolvida", "concluida", "fechada", "encerrada"].includes(status)) {
      patch.resolvida_em = new Date().toISOString();
    }
    const { error } = await supabase.from("ocorrencias").update(patch).eq("id", id);
    if (error) return { sucesso: false, erro: error.message };
    return { sucesso: true };
  } catch (err: unknown) {
    return { sucesso: false, erro: err instanceof Error ? err.message : "Erro desconhecido" };
  }
}
