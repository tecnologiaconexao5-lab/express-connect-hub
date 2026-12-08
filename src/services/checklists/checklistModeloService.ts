import { supabase } from "@/lib/supabase";

export type ChecklistEtapa =
  | "chegada"
  | "identificacao"
  | "veiculo"
  | "conservacao"
  | "seguranca"
  | "carregamento"
  | "documentacao"
  | "saida"
  | "execucao"
  | "finalizacao"
  | "retorno"
  | "encerramento";

export type ChecklistRigor = "obrigatorio" | "condicional" | "informativo";

export const CHECKLIST_ETAPAS: Array<{ value: ChecklistEtapa; label: string }> = [
  { value: "chegada", label: "Chegada" },
  { value: "identificacao", label: "Identificação" },
  { value: "veiculo", label: "Veículo" },
  { value: "conservacao", label: "Conservação" },
  { value: "seguranca", label: "Segurança" },
  { value: "carregamento", label: "Carregamento" },
  { value: "documentacao", label: "Documentação" },
  { value: "saida", label: "Saída" },
  { value: "execucao", label: "Execução" },
  { value: "finalizacao", label: "Finalização" },
  { value: "retorno", label: "Retorno" },
  { value: "encerramento", label: "Encerramento" },
];

export const CHECKLIST_RIGORES: Array<{ value: ChecklistRigor; label: string; tone: string }> = [
  { value: "obrigatorio", label: "Obrigatório", tone: "bg-rose-100 text-rose-700 border-rose-200" },
  { value: "condicional", label: "Condicional", tone: "bg-amber-100 text-amber-700 border-amber-200" },
  { value: "informativo", label: "Informativo", tone: "bg-slate-100 text-slate-700 border-slate-200" },
];

export interface ChecklistRegrasCliente {
  exige_uniforme?: boolean;
  exige_foto_bau?: boolean;
  exige_canhoto_nf?: boolean;
  exige_codigo_barras?: boolean;
  exige_temperatura?: boolean;
  orientacoes_operacionais?: string;
}

export interface ChecklistModelo {
  id: string;
  nome: string;
  cliente_id: string | null;
  unidade: string | null;
  tipo_veiculo: string | null;
  versao: number;
  ativo: boolean;
  regras_cliente: ChecklistRegrasCliente;
  created_at?: string | null;
  updated_at?: string | null;
  cliente_nome?: string | null;
}

export interface ChecklistModeloItem {
  id?: string;
  modelo_id?: string;
  etapa: ChecklistEtapa;
  titulo: string;
  descricao?: string | null;
  rigor: ChecklistRigor;
  condicao_gatilho?: string | null;
  exige_foto: boolean;
  ordem: number;
}

export interface ChecklistModeloComItens {
  modelo: ChecklistModelo;
  itens: ChecklistModeloItem[];
}

export async function listarModelosChecklist(): Promise<ChecklistModelo[]> {
  const { data, error } = await supabase
    .from("checklist_modelos")
    .select("*, clientes:cliente_id (nome_fantasia, razao_social)")
    .order("created_at", { ascending: false });
  if (error) {
    console.warn("[checklistModeloService] listarModelos:", error.message);
    return [];
  }
  return (data || []).map((m: any) => ({
    ...m,
    regras_cliente: m.regras_cliente || {},
    cliente_nome: m.clientes?.nome_fantasia || m.clientes?.razao_social || null,
  })) as ChecklistModelo[];
}

export async function listarItensModelo(modeloId: string): Promise<ChecklistModeloItem[]> {
  if (!modeloId) return [];
  const { data, error } = await supabase
    .from("checklist_modelo_itens")
    .select("*")
    .eq("modelo_id", modeloId)
    .order("ordem", { ascending: true });
  if (error) {
    console.warn("[checklistModeloService] listarItensModelo:", error.message);
    return [];
  }
  return (data || []) as ChecklistModeloItem[];
}

export async function salvarModeloChecklist(input: {
  id?: string;
  nome: string;
  cliente_id?: string | null;
  unidade?: string | null;
  tipo_veiculo?: string | null;
  versao?: number;
  ativo?: boolean;
  regras_cliente?: ChecklistRegrasCliente;
}): Promise<ChecklistModelo> {
  const payload: Record<string, unknown> = {
    nome: input.nome,
    cliente_id: input.cliente_id || null,
    unidade: input.unidade || null,
    tipo_veiculo: input.tipo_veiculo || null,
    versao: input.versao ?? 1,
    ativo: input.ativo ?? true,
    regras_cliente: input.regras_cliente ?? {},
    updated_at: new Date().toISOString(),
  };
  if (input.id) {
    const { data, error } = await supabase
      .from("checklist_modelos")
      .update(payload)
      .eq("id", input.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return data as ChecklistModelo;
  }
  const { data, error } = await supabase
    .from("checklist_modelos")
    .insert(payload)
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  return data as ChecklistModelo;
}

export async function excluirModeloChecklist(id: string): Promise<void> {
  const { error } = await supabase.from("checklist_modelos").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

/** Substitui integralmente os itens do modelo (delete + insert). */
export async function substituirItensModelo(modeloId: string, itens: ChecklistModeloItem[]): Promise<void> {
  const { error: delErr } = await supabase.from("checklist_modelo_itens").delete().eq("modelo_id", modeloId);
  if (delErr) throw new Error(delErr.message);
  if (itens.length === 0) return;
  const rows = itens.map((it, idx) => ({
    modelo_id: modeloId,
    etapa: it.etapa,
    titulo: it.titulo,
    descricao: it.descricao || null,
    rigor: it.rigor,
    condicao_gatilho: it.condicao_gatilho || null,
    exige_foto: !!it.exige_foto,
    ordem: Number.isFinite(it.ordem) ? it.ordem : idx,
  }));
  const { error } = await supabase.from("checklist_modelo_itens").insert(rows);
  if (error) throw new Error(error.message);
}

/** Cria uma nova versão (versao+1) clonando regras e itens; mantém o original. */
export async function versionarModeloChecklist(modeloId: string): Promise<ChecklistModelo> {
  const { data: modelo, error } = await supabase.from("checklist_modelos").select("*").eq("id", modeloId).single();
  if (error) throw new Error(error.message);
  const itens = await listarItensModelo(modeloId);
  const novo = await salvarModeloChecklist({
    nome: modelo.nome,
    cliente_id: modelo.cliente_id,
    unidade: modelo.unidade,
    tipo_veiculo: modelo.tipo_veiculo,
    versao: Number(modelo.versao || 1) + 1,
    ativo: true,
    regras_cliente: modelo.regras_cliente || {},
  });
  await substituirItensModelo(novo.id, itens);
  return novo;
}

/**
 * Busca o modelo de checklist VIGENTE para o cliente/unidade/tipo de veículo.
 * Prioriza cliente específico sobre modelo geral (cliente_id null), depois unidade,
 * depois tipo de veículo, e por fim a maior versão ativa.
 */
export async function buscarModeloVigente(
  clienteId: string,
  unidade?: string | null,
  tipoVeiculo?: string | null
): Promise<ChecklistModeloComItens | null> {
  if (!clienteId) return null;
  const { data, error } = await supabase
    .from("checklist_modelos")
    .select("*")
    .eq("ativo", true)
    .or(`cliente_id.eq.${clienteId},cliente_id.is.null`);
  if (error) {
    console.warn("[checklistModeloService] buscarModeloVigente:", error.message);
    return null;
  }
  const candidatos = (data || []) as ChecklistModelo[];
  const uni = (unidade || "").trim().toLowerCase();
  const tipo = (tipoVeiculo || "").trim().toLowerCase();

  const pontuar = (m: ChecklistModelo) => {
    let p = 0;
    if (m.cliente_id === clienteId) p += 100;
    else if (m.cliente_id === null) p += 10;
    else return -1; // outro cliente
    if (uni) {
      const mu = (m.unidade || "").trim().toLowerCase();
      if (mu && mu === uni) p += 20;
      else if (mu) return -1;
    }
    if (tipo) {
      const mt = (m.tipo_veiculo || "").trim().toLowerCase();
      if (mt && mt === tipo) p += 20;
      else if (mt) return -1;
    }
    return p;
  };

  const ordenados = candidatos
    .map((m) => ({ m, p: pontuar(m) }))
    .filter((x) => x.p >= 0)
    .sort((a, b) => b.p - a.p || Number(b.m.versao || 1) - Number(a.m.versao || 1) || Number(b.m.created_at ? Date.parse(b.m.created_at) : 0) - Number(a.m.created_at ? Date.parse(a.m.created_at) : 0));

  if (ordenados.length === 0) return null;
  const modelo = ordenados[0].m;
  const itens = await listarItensModelo(modelo.id);
  return { modelo, itens };
}
