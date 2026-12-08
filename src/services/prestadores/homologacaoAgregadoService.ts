import { supabase } from "@/lib/supabase";

export const HOMOLOGACAO_BUCKET = "homologacao-prestador";

export type HomologCategoria = "identificacao" | "documentacao" | "veiculo" | "integracao";

export interface HomologItemDefinicao {
  categoria: HomologCategoria;
  codigo_item: string;
  titulo: string;
}

export interface HomologItemRow {
  id: string;
  prestador_id: string;
  categoria: HomologCategoria;
  codigo_item: string;
  titulo: string;
  concluido: boolean;
  anexo_url: string | null;
  data_validade: string | null;
  conferido_por: string | null;
  conferido_em: string | null;
  observacao: string | null;
}

export const CATEGORIA_HOMOLOG_LABEL: Record<HomologCategoria, string> = {
  identificacao: "Identificação",
  documentacao: "Documentação",
  veiculo: "Veículo",
  integracao: "Integração",
};

/**
 * Baseline oficial do Checklist de Homologação do Agregado — 17 itens em 4 grupos.
 */
export const CHECKLIST_HOMOLOGACAO_17: HomologItemDefinicao[] = [
  // Identificação (4)
  { categoria: "identificacao", codigo_item: "ident_cadastro_completo", titulo: "Cadastro pessoal completo" },
  { categoria: "identificacao", codigo_item: "ident_cpf_cnpj_validado", titulo: "CPF ou CNPJ validado" },
  { categoria: "identificacao", codigo_item: "ident_telefone_emergencia", titulo: "Telefone e contato de emergência" },
  { categoria: "identificacao", codigo_item: "ident_endereco_atualizado", titulo: "Endereço atualizado" },
  // Documentação (4)
  { categoria: "documentacao", codigo_item: "doc_cnh_valida", titulo: "CNH válida e categoria compatível" },
  { categoria: "documentacao", codigo_item: "doc_crlv", titulo: "CRLV do veículo" },
  { categoria: "documentacao", codigo_item: "doc_exigida_cliente", titulo: "Documentação exigida pelo cliente" },
  { categoria: "documentacao", codigo_item: "doc_contrato_assinado", titulo: "Contrato ou termo de prestação assinado" },
  // Veículo (5)
  { categoria: "veiculo", codigo_item: "veic_fotos_externas", titulo: "Fotos externas do veículo" },
  { categoria: "veiculo", codigo_item: "veic_fotos_internas", titulo: "Fotos internas do compartimento de carga" },
  { categoria: "veiculo", codigo_item: "veic_placa_modelo", titulo: "Placa e modelo conferidos" },
  { categoria: "veiculo", codigo_item: "veic_capacidade", titulo: "Capacidade de carga compatível" },
  { categoria: "veiculo", codigo_item: "veic_inspecao", titulo: "Inspeção de conservação" },
  // Integração (4)
  { categoria: "integracao", codigo_item: "int_treinamento", titulo: "Treinamento operacional concluído" },
  { categoria: "integracao", codigo_item: "int_orientacoes", titulo: "Orientações do cliente recebidas" },
  { categoria: "integracao", codigo_item: "int_seguranca", titulo: "Regras de segurança apresentadas" },
  { categoria: "integracao", codigo_item: "int_app", titulo: "Acesso ao aplicativo liberado" },
];

export const HOMOLOGACAO_TOTAL_ITENS = CHECKLIST_HOMOLOGACAO_17.length;

export async function listarItensHomologacao(prestadorId: string): Promise<HomologItemRow[]> {
  if (!prestadorId) return [];
  const { data, error } = await supabase
    .from("prestador_homologacao_itens")
    .select("*")
    .eq("prestador_id", prestadorId)
    .order("categoria", { ascending: true });
  if (error) {
    console.warn("[homologacaoAgregadoService] listarItens:", error.message);
    return [];
  }
  return (data || []) as HomologItemRow[];
}

/**
 * Garante que os 17 itens-base existam para o prestador (idempotente).
 * Não sobrescreve itens já existentes; apenas cria os ausentes.
 */
export async function garantirItensHomologacao(prestadorId: string): Promise<HomologItemRow[]> {
  if (!prestadorId) return [];
  const existentes = await listarItensHomologacao(prestadorId);
  const codigos = new Set(existentes.map((i) => i.codigo_item));
  const faltantes = CHECKLIST_HOMOLOGACAO_17.filter((d) => !codigos.has(d.codigo_item));
  if (faltantes.length > 0) {
    const rows = faltantes.map((d) => ({
      prestador_id: prestadorId,
      categoria: d.categoria,
      codigo_item: d.codigo_item,
      titulo: d.titulo,
      concluido: false,
    }));
    const { error } = await supabase
      .from("prestador_homologacao_itens")
      .upsert(rows, { onConflict: "prestador_id,codigo_item", ignoreDuplicates: true });
    if (error) console.warn("[homologacaoAgregadoService] garantirItens:", error.message);
    return listarItensHomologacao(prestadorId);
  }
  return existentes;
}

export async function salvarItemHomologacao(input: {
  id?: string;
  prestador_id: string;
  categoria: HomologCategoria;
  codigo_item: string;
  titulo: string;
  concluido: boolean;
  anexo_url?: string | null;
  data_validade?: string | null;
  conferido_por?: string | null;
  conferido_em?: string | null;
  observacao?: string | null;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    prestador_id: input.prestador_id,
    categoria: input.categoria,
    codigo_item: input.codigo_item,
    titulo: input.titulo,
    concluido: input.concluido,
    anexo_url: input.anexo_url ?? null,
    data_validade: input.data_validade || null,
    conferido_por: input.conferido_por ?? null,
    conferido_em: input.concluido ? input.conferido_em || new Date().toISOString() : null,
    observacao: input.observacao ?? null,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from("prestador_homologacao_itens")
    .upsert(payload, { onConflict: "prestador_id,codigo_item" });
  if (error) throw new Error(error.message);
}

export async function uploadAnexoHomologacao(prestadorId: string, codigoItem: string, file: File): Promise<string> {
  const safeName = file.name.replace(/[^\w.\-]+/g, "_");
  const path = `${prestadorId}/${codigoItem}/${Date.now()}-${safeName}`;
  const { error } = await supabase.storage.from(HOMOLOGACAO_BUCKET).upload(path, file, {
    upsert: false,
    contentType: file.type || undefined,
  });
  if (error) throw new Error(error.message);
  return path;
}

export async function urlAssinadaHomologacao(path: string | null | undefined): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await supabase.storage.from(HOMOLOGACAO_BUCKET).createSignedUrl(path, 3600);
  if (error) return null;
  return data?.signedUrl || null;
}

export interface AvaliacaoHomologacao {
  total: number;
  concluidos: number;
  pendentes: number;
  vencidos: Array<{ codigo_item: string; titulo: string; data_validade: string }>;
  bloqueante: boolean;
  motivo: string | null;
}

/**
 * Avalia o checklist do agregado. Só é BLOQUEANTE quando o prestador é agregado
 * e há item obrigatório pendente (dos 17) ou documento com validade vencida.
 */
export function avaliarHomologacao(rows: HomologItemRow[], isAgregado: boolean): AvaliacaoHomologacao {
  const porCodigo = new Map(rows.map((r) => [r.codigo_item, r]));
  const hoje = new Date();
  const vencidos = rows
    .filter((r) => r.data_validade && new Date(`${r.data_validade}T23:59:59`) < hoje)
    .map((r) => ({ codigo_item: r.codigo_item, titulo: r.titulo, data_validade: r.data_validade as string }));
  const concluidos = CHECKLIST_HOMOLOGACAO_17.filter((d) => porCodigo.get(d.codigo_item)?.concluido === true).length;
  const pendentes = HOMOLOGACAO_TOTAL_ITENS - concluidos;
  const bloqueante = isAgregado && (vencidos.length > 0 || pendentes > 0);
  let motivo: string | null = null;
  if (bloqueante) {
    if (vencidos.length > 0) motivo = `${vencidos.length} documento(s) vencido(s)`;
    else motivo = `${pendentes} item(ns) obrigatório(s) pendente(s) de homologação`;
  }
  return { total: HOMOLOGACAO_TOTAL_ITENS, concluidos, pendentes, vencidos, bloqueante, motivo };
}
