import { supabase } from "@/lib/supabase";
import {
  buscarDetalhesEntregaCompleto,
  type ComprovanteResumo,
  type DetalhesEntregaCompleto,
} from "@/services/portalCliente/portalClienteService";
import { normalizarEvento, type EventoNormalizado } from "@/components/torre-controle/eventAdapter";
import { resolverMidiaPod, resolverMidiasPod, resolverMidiasPods } from "@/services/comprovantes/podMediaService";
import { listarEvidenciasManuaisOS } from "@/services/comprovantes/evidenciasManuaisService";
import { resolverCondicaoPagamento } from "@/lib/condicaoPagamentoPrestador";

/* ============================================================
 * MISSÃO A23 — FASE A — Central Profissional de Comprovantes
 * Fonte oficial única: entregas_protocolo (M108C1)
 * Fluxo: App Prestador → delivery_proofs → trigger → entregas_protocolo
 * ============================================================ */

export type SituacaoComprovante =
  | "todos"
  | "entregue"
  | "entregue_ressalva"
  | "nao_entregue"
  | "completo"
  | "incompleto";

/* ============================================================
 * MISSÃO A23 — FASE D — Integração POD ↔ Financeiro
 * Fonte oficial: entregas_protocolo.
 * Helpers puros e testáveis usados por ConferenciaFinanceira,
 * PagamentoPrestadores e receberService.
 * ============================================================ */

export type SituacaoPodFinanceiro =
  | "completo"
  | "parcial"
  | "entregue_ressalva"
  | "nao_entregue"
  | "pendente";

export interface PODInfoFinanceiro {
  situacao: SituacaoPodFinanceiro;
  temFoto: boolean;
  temCanhoto: boolean;
  temAssinatura: boolean;
  recebedor: string | null;
  podId: string | null;
}

/**
 * Deriva a situação do POD para o Financeiro a partir de uma linha
 * de entregas_protocolo (ou null). Função pura — testável sem banco.
 */
export function derivarSituacaoPodFinanceiro(pod: {
  id?: string;
  status?: string | null;
  foto_entrega_url?: string | null;
  foto_canhoto_url?: string | null;
  assinatura_url?: string | null;
  nome_recebedor?: string | null;
} | null): PODInfoFinanceiro {
  if (!pod) {
    return { situacao: "pendente", temFoto: false, temCanhoto: false, temAssinatura: false, recebedor: null, podId: null };
  }

  const temFoto = !!(pod.foto_entrega_url || pod.foto_canhoto_url);
  const temCanhoto = !!pod.foto_canhoto_url;
  const temAssinatura = !!pod.assinatura_url;
  const recebedor = pod.nome_recebedor || null;

  let situacao: SituacaoPodFinanceiro = "parcial";
  if (pod.status === "nao_entregue") situacao = "nao_entregue";
  else if (pod.status === "entregue_ressalva" || pod.status === "entregue_com_ressalva") situacao = "entregue_ressalva";
  else if (temFoto && temAssinatura && recebedor) situacao = "completo";

  return { situacao, temFoto, temCanhoto, temAssinatura, recebedor, podId: pod.id || null };
}

export const SITUACAO_POD_FINANCEIRO_LABEL: Record<SituacaoPodFinanceiro, string> = {
  completo: "POD completo",
  parcial: "POD parcial",
  entregue_ressalva: "Com ressalva",
  nao_entregue: "Não entregue",
  pendente: "POD pendente",
};

/**
 * Deriva o status binário usado por PagamentoPrestadores
 * ("enviado" quando existe POD em entregas_protocolo, senão "pendente").
 * Fonte oficial: entregas_protocolo — NÃO depende de comprovante_url.
 */
export function derivarStatusComprovanteFinanceiro(pod: unknown): "enviado" | "pendente" {
  return pod ? "enviado" : "pendente";
}

/**
 * Consulta read-only — mapa alocacao_id → linha de entregas_protocolo.
 * Usada pelo Financeiro para cruzar POD real com alocações.
 */
export async function buscarPODsDeAlocacoes(alocacaoIds: string[]): Promise<Map<string, any>> {
  const map = new Map<string, any>();
  if (!alocacaoIds.length) return map;
  try {
    const { data, error } = await supabase
      .from("entregas_protocolo")
      .select("id, alocacao_id, status, foto_entrega_url, foto_canhoto_url, assinatura_url, nome_recebedor, documento_recebedor, data_hora_entrega, observacao")
      .in("alocacao_id", alocacaoIds);
    if (error) {
      console.warn("[ComprovantesService] Erro ao buscar PODs de alocações:", error.message);
      return map;
    }
    (data || []).forEach((p: any) => {
      if (p.alocacao_id && !map.has(p.alocacao_id)) map.set(p.alocacao_id, p);
    });
  } catch (e) {
    console.error("[ComprovantesService] Exceção ao buscar PODs de alocações:", e);
  }
  return map;
}

export interface ComprovanteFiltros {
  busca?: string;
  dataInicio?: string;
  dataFim?: string;
  clienteId?: string;
  os?: string;
  prestadorId?: string;
  destinatario?: string;
  situacao?: SituacaoComprovante;
  pagina?: number;
  porPagina?: number;
}

export interface ComprovanteEntrega {
  id: string;
  alocacao_id: string | null;
  ordem_servico_id: string | null;
  numero_os: string | null;
  cliente_id: string | null;
  cliente_nome: string | null;
  prestador_id: string | null;
  prestador_nome: string | null;
  veiculo_placa: string | null;
  veiculo_tipo: string | null;
  destinatario: string | null;
  endereco: string | null;
  recebedor: string | null;
  documento_recebedor: string | null;
  relation: string | null;
  data_hora_entrega: string | null;
  situacao: string;
  situacao_label: string;
  observacao: string | null;
  foto_entrega_url: string | null;
  foto_canhoto_url: string | null;
  assinatura_url: string | null;
  latitude: number | null;
  longitude: number | null;
  gps_accuracy: number | null;
  /** ETAPA 2 — auditoria geográfica da baixa (geofencing). */
  fora_geofence: boolean;
  distancia_parada_metros: number | null;
  justificativa_geofence: string | null;
  autorizacao_geofence_id: string | null;
  status_alocacao: string | null;
  volume_previsto: number | null;
  volume_entregue: number | null;
  completo: boolean;
  criado_em: string;
}

export interface ComprovantesResultado {
  itens: ComprovanteEntrega[];
  total: number;
  pagina: number;
  porPagina: number;
}

export interface OcorrenciaComprovante {
  id: string;
  tipo: string;
  descricao: string | null;
  status: string | null;
  severidade: string | null;
  prioridade: string | null;
  created_at: string;
}

export interface DossieComprovante {
  pod: ComprovanteResumo;
  alocacao: DetalhesEntregaCompleto["alocacao"];
  ordemServico: DetalhesEntregaCompleto["ordemServico"];
  prestador: DetalhesEntregaCompleto["prestador"];
  gps: {
    latitude: number | null;
    longitude: number | null;
    gps_accuracy: number | null;
  };
  timeline: EventoNormalizado[];
  ocorrencias: OcorrenciaComprovante[];
  volumes: { previsto: number | null; entregue: number | null };
}

const SITUACAO_LABELS: Record<string, string> = {
  entregue: "Entregue",
  entregue_ressalva: "Entregue com ressalva",
  nao_entregue: "Não entregue",
  entregue_com_ressalva: "Entregue com ressalva",
  nao_entregue_devolucao: "Não entregue (devolução)",
  recusada: "Recusada",
  pendente: "Pendente",
};

export function rotularSituacao(status: string | null | undefined): string {
  if (!status) return "Pendente";
  return SITUACAO_LABELS[status] || status;
}

/** Determina se um comprovante é considerado COMPLETO (evidências obrigatórias presentes). */
export function isComprovanteCompleto(item: {
  foto_entrega_url?: string | null;
  foto_canhoto_url?: string | null;
  assinatura_url?: string | null;
  nome_recebedor?: string | null;
  data_hora_entrega?: string | null;
}): boolean {
  const temFoto = !!(item.foto_entrega_url || item.foto_canhoto_url);
  return !!(temFoto && item.assinatura_url && item.nome_recebedor && item.data_hora_entrega);
}

/**
 * ETAPA 1 — listarComprovantes
 * Consulta a fonte oficial entregas_protocolo com cruzamento de dados operacionais:
 * alocacoes_escala, ordens_servico, prestadores, clientes e rota_paradas (opcional).
 */
export async function listarComprovantes(
  filtros: ComprovanteFiltros = {}
): Promise<ComprovantesResultado> {
  const pagina = filtros.pagina || 1;
  const porPagina = filtros.porPagina || 20;

  try {
    let query = supabase
      .from("entregas_protocolo")
      .select(
        "id, alocacao_id, ordem_servico_id, prestador_id, nome_recebedor, documento_recebedor, receiver_relationship, observacao, foto_entrega_url, foto_canhoto_url, assinatura_url, data_hora_entrega, latitude, longitude, gps_accuracy, status, created_at, distancia_parada_metros, fora_geofence, justificativa_geofence, autorizacao_geofence_id"
      );

    if (filtros.dataInicio) query = query.gte("data_hora_entrega", filtros.dataInicio);
    if (filtros.dataFim) query = query.lte("data_hora_entrega", filtros.dataFim);

    const statusSituacao: SituacaoComprovante[] = ["entregue", "entregue_ressalva", "nao_entregue"];
    if (filtros.situacao && statusSituacao.includes(filtros.situacao)) {
      query = query.eq("status", filtros.situacao);
    }

    query = query.order("data_hora_entrega", { ascending: false }).limit(500);

    const { data: pods, error } = await query;
    if (error) {
      console.error("[ComprovantesService] Erro ao buscar entregas_protocolo:", error.message);
      return { itens: [], total: 0, pagina, porPagina };
    }
    if (!pods || pods.length === 0) {
      return { itens: [], total: 0, pagina, porPagina };
    }

    const alocacaoIds = [...new Set((pods as any[]).map((p) => p.alocacao_id).filter(Boolean))];
    const osIds = [...new Set((pods as any[]).map((p) => p.ordem_servico_id).filter(Boolean))];
    const prestadorIds = [...new Set((pods as any[]).map((p) => p.prestador_id).filter(Boolean))];

    const [alocacoesRes, osRes, prestadoresRes] = await Promise.all([
      alocacaoIds.length > 0
        ? supabase
            .from("alocacoes_escala")
            .select("id, ordem_servico_id, prestador_id, cliente_id, status, placa, tipo_veiculo, origem, destino")
            .in("id", alocacaoIds)
        : { data: [] as any[] },
      osIds.length > 0
        ? supabase.from("ordens_servico").select("id, numero, cliente, cliente_id, volumes").in("id", osIds)
        : { data: [] as any[] },
      prestadorIds.length > 0
        ? supabase.from("prestadores").select("id, nome_completo").in("id", prestadorIds)
        : { data: [] as any[] },
    ]);

    const alocacoesMap = new Map((alocacoesRes.data || []).map((a: any) => [a.id, a]));
    const osMap = new Map((osRes.data || []).map((o: any) => [o.id, o]));
    const prestadoresMap = new Map((prestadoresRes.data || []).map((p: any) => [p.id, p]));

    const clienteIds = [...new Set(
      [...(alocacoesRes.data || [])]
        .map((a: any) => a.cliente_id)
        .filter(Boolean)
    )];

    const clientesRes =
      clienteIds.length > 0
        ? await supabase.from("clientes").select("id, nome_fantasia, razao_social").in("id", clienteIds)
        : { data: [] as any[] };
    const clientesMap = new Map((clientesRes.data || []).map((c: any) => [c.id, c]));

    // rota_paradas — opcional: destinatário/endereço/volumes quando existirem (poucos registros reais)
    let paradasMap = new Map<string, any>();
    if (alocacaoIds.length > 0) {
      const { data: paradas } = await supabase
        .from("rota_paradas")
        .select("id, alocacao_id, destinatario, endereco, volumes, volumes_entregues, recebedor")
        .in("alocacao_id", alocacaoIds);
      (paradas || []).forEach((pa: any) => {
        if (pa.alocacao_id) paradasMap.set(pa.alocacao_id, pa);
      });
    }

    let itens: ComprovanteEntrega[] = (pods as any[]).map((p: any) => {
      const aloc = alocacaoIds.length > 0 ? alocacoesMap.get(p.alocacao_id) : undefined;
      const os = aloc?.ordem_servico_id ? osMap.get(aloc.ordem_servico_id) : undefined;
      const prest = aloc?.prestador_id ? prestadoresMap.get(aloc.prestador_id) : undefined;
      const cli = aloc?.cliente_id ? clientesMap.get(aloc.cliente_id) : undefined;
      const parada = p.alocacao_id ? paradasMap.get(p.alocacao_id) : undefined;

      const situacao = p.status || "pendente";
      const completo = isComprovanteCompleto(p);

      return {
        id: p.id,
        alocacao_id: p.alocacao_id || null,
        ordem_servico_id: p.ordem_servico_id || aloc?.ordem_servico_id || null,
        numero_os: os?.numero || null,
        cliente_id: aloc?.cliente_id || os?.cliente_id || null,
        cliente_nome: cli?.nome_fantasia || cli?.razao_social || os?.cliente || null,
        prestador_id: aloc?.prestador_id || p.prestador_id || null,
        prestador_nome: prest?.nome_completo || aloc?.prestador_nome || null,
        veiculo_placa: aloc?.placa || null,
        veiculo_tipo: aloc?.tipo_veiculo || null,
        destinatario: parada?.destinatario || aloc?.destino || os?.cliente || cli?.nome_fantasia || null,
        endereco: parada?.endereco || null,
        recebedor: p.nome_recebedor || null,
        documento_recebedor: p.documento_recebedor || null,
        relation: p.receiver_relationship || null,
        data_hora_entrega: p.data_hora_entrega || null,
        situacao,
        situacao_label: rotularSituacao(situacao),
        observacao: p.observacao || null,
        foto_entrega_url: p.foto_entrega_url || null,
        foto_canhoto_url: p.foto_canhoto_url || null,
        assinatura_url: p.assinatura_url || null,
        latitude: p.latitude ?? null,
        longitude: p.longitude ?? null,
        gps_accuracy: p.gps_accuracy ?? null,
        fora_geofence: p.fora_geofence === true,
        distancia_parada_metros: p.distancia_parada_metros != null ? Number(p.distancia_parada_metros) : null,
        justificativa_geofence: p.justificativa_geofence || null,
        autorizacao_geofence_id: p.autorizacao_geofence_id || null,
        status_alocacao: aloc?.status || null,
        volume_previsto: os?.volumes != null ? os.volumes : parada?.volumes != null ? parada.volumes : null,
        volume_entregue: parada?.volumes_entregues != null ? parada.volumes_entregues : null,
        completo,
        criado_em: p.created_at || "",
      };
    });

    // Filtros client-side (cruzamento de dados)
    const q = (filtros.busca || "").toLowerCase().trim();
    if (q) {
      itens = itens.filter((it) =>
        [it.numero_os, it.cliente_nome, it.prestador_nome, it.destinatario, it.recebedor, it.documento_recebedor, it.id]
          .some((v) => v && v.toLowerCase().includes(q))
      );
    }
    if (filtros.clienteId) itens = itens.filter((it) => it.cliente_id === filtros.clienteId);
    if (filtros.os) {
      const osQ = filtros.os.toLowerCase().trim();
      itens = itens.filter((it) => (it.numero_os || "").toLowerCase().includes(osQ));
    }
    if (filtros.prestadorId) itens = itens.filter((it) => it.prestador_id === filtros.prestadorId);
    if (filtros.destinatario) {
      const destQ = filtros.destinatario.toLowerCase().trim();
      itens = itens.filter((it) => (it.destinatario || "").toLowerCase().includes(destQ));
    }
    if (filtros.situacao === "completo") itens = itens.filter((it) => it.completo);
    if (filtros.situacao === "incompleto") itens = itens.filter((it) => !it.completo);

    const total = itens.length;
    const inicio = (pagina - 1) * porPagina;
    const paginaItens = itens.slice(inicio, inicio + porPagina);

    return { itens: paginaItens, total, pagina, porPagina };
  } catch (err) {
    console.error("[ComprovantesService] Exceção ao listar comprovantes:", err);
    return { itens: [], total: 0, pagina, porPagina };
  }
}

/**
 * ETAPA 1 — buscarDossieComprovante
 * Reaproveita buscarDetalhesEntregaCompleto (portal) e enriquece com:
 * timeline (eventos_oficiais — Event Bus), ocorrências vinculadas e volumes.
 */
export async function buscarDossieComprovante(podId: string): Promise<DossieComprovante | null> {
  try {
    const detalhes = await buscarDetalhesEntregaCompleto(podId);
    if (!detalhes) return null;

    const alocacaoId = detalhes.pod.alocacao_id || detalhes.alocacao?.id || null;
    const osId = detalhes.ordemServico?.id || null;

    let timeline: EventoNormalizado[] = [];
    let ocorrencias: OcorrenciaComprovante[] = [];

    if (alocacaoId || osId) {
      const ids = [alocacaoId, osId].filter(Boolean);
      const { data: eventos } = await supabase
        .from("eventos_oficiais")
        .select("id, event_type, entity_type, entity_id, entity_number, status, source, created_by, visibility, payload, metadata, created_at, processed_at, version, retry_count")
        .in("entity_id", ids)
        .order("created_at", { ascending: true })
        .limit(100);

      timeline = (eventos || []).map((ev: any) => normalizarEvento(ev));
    }

    if (alocacaoId || osId) {
      let ocQuery = supabase
        .from("ocorrencias")
        .select("id, tipo, descricao, status, severidade, prioridade, created_at")
        .order("created_at", { ascending: false })
        .limit(20);

      if (alocacaoId && osId) ocQuery = ocQuery.or(`alocacao_id.eq.${alocacaoId},os_id.eq.${osId}`);
      else if (alocacaoId) ocQuery = ocQuery.eq("alocacao_id", alocacaoId);
      else if (osId) ocQuery = ocQuery.eq("os_id", osId);

      const { data: ocorr } = await ocQuery;
      ocorrencias = (ocorr || []).map((o: any) => ({
        id: o.id,
        tipo: o.tipo,
        descricao: o.descricao,
        status: o.status,
        severidade: o.severidade,
        prioridade: o.prioridade,
        created_at: o.created_at,
      }));
    }

    // Volumes — apenas quando realmente existirem (rota_paradas é quase vazia em produção)
    let volumes: { previsto: number | null; entregue: number | null } = {
      previsto: detalhes.ordemServico?.volumes ?? null,
      entregue: null,
    };
    if (alocacaoId) {
      const { data: parada } = await supabase
        .from("rota_paradas")
        .select("volumes, volumes_entregues")
        .eq("alocacao_id", alocacaoId)
        .limit(1)
        .maybeSingle();
      if (parada) {
        volumes = {
          previsto: parada.volumes != null ? parada.volumes : volumes.previsto,
          entregue: parada.volumes_entregues ?? null,
        };
      }
    }

    // APP-E2E-07 — resolve mídia privada (driver-evidence) em signed URL p/ o Relatório Executivo da Operação.
    const podComMidia = await resolverMidiasPod(detalhes.pod as any);

    return {
      pod: podComMidia,
      alocacao: detalhes.alocacao,
      ordemServico: detalhes.ordemServico,
      prestador: detalhes.prestador,
      gps: {
        latitude: detalhes.gps.latitude,
        longitude: detalhes.gps.longitude,
        gps_accuracy: null,
      },
      timeline,
      ocorrencias,
      volumes,
    };
  } catch (e) {
    console.error("[ComprovantesService] Erro ao montar Relatório Executivo da Operação:", e);
    return null;
  }
}

/* ============================================================
 * MISSÃO A23 — FASE B — Métrica de POD pendente (fonte oficial)
 *
 * Regra operacional segura:
 *   Uma operação deve ser considerada POD pendente quando o
 *   comprovante JÁ deveria existir (finalizada/concluida) e NÃO
 *   existe registro correspondente na fonte oficial
 *   `entregas_protocolo`.
 *
 *   NÃO são tratadas como comprovante atrasado as operações em
 *   andamento (aceita, em_rota, aguardando_aceite, planejada),
 *   pois a entrega ainda pode estar acontecendo.
 *
 *   Fonte de verdade: entregas_protocolo. NÃO usa
 *   alocacoes_escala.comprovante_url como fonte de pendência.
 * ============================================================ */

/** Status/alocação em que o POD já deveria existir. */
export function operacaoExigePOD(aloc: { status?: string | null; finalizada?: boolean | null }): boolean {
  return !!aloc.finalizada || aloc.status === "concluida";
}

export interface PodPendente {
  id: string;
  osId: string | null;
  osNumero: string | null;
  cliente: string | null;
  prestador: string | null;
  status: string | null;
  finalizada: boolean;
}

/**
 * Função pura — filtra alocações POD pendente (testável sem banco).
 * alocacoes: array de alocações (finalizada/concluida) com id, ordem_servico_id.
 * alocacaoIdsComPod: Set de alocacao_id que POSSUEM POD em entregas_protocolo.
 */
export function filtrarPodsPendentes(
  alocacoes: Array<{
    id: string;
    ordem_servico_id?: string | null;
    status?: string | null;
    finalizada?: boolean | null;
  }>,
  alocacaoIdsComPod: Set<string>
): PodPendente[] {
  return alocacoes
    .filter((a) => operacaoExigePOD(a) && !alocacaoIdsComPod.has(a.id))
    .map((a) => ({
      id: a.id,
      osId: a.ordem_servico_id || null,
      osNumero: null,
      cliente: null,
      prestador: null,
      status: a.status || null,
      finalizada: !!a.finalizada,
    }));
}

export interface PodsPendentesResultado {
  total: number;
  itens: PodPendente[];
}

/**
 * Consulta read-only (SELECT) — conta operações concluídas/finalizadas
 * SEM POD real em entregas_protocolo. Usada pela Torre de Controle.
 */
export async function buscarPodsPendentes(): Promise<PodsPendentesResultado> {
  try {
    const { data: alocacoes, error } = await supabase
      .from("alocacoes_escala")
      .select("id, ordem_servico_id, prestador_id, cliente_id, status, finalizada")
      .or("finalizada.eq.true,status.eq.concluida")
      .limit(2000);

    if (error) {
      console.error("[ComprovantesService] Erro ao buscar alocações p/ POD pendente:", error.message);
      return { total: 0, itens: [] };
    }
    if (!alocacoes || alocacoes.length === 0) return { total: 0, itens: [] };

    const ids = alocacoes.map((a: any) => a.id);
    const { data: pods } = await supabase
      .from("entregas_protocolo")
      .select("alocacao_id")
      .in("alocacao_id", ids);

    const comPod = new Set((pods || []).map((p: any) => p.alocacao_id));
    const pendentes = filtrarPodsPendentes(alocacoes as any[], comPod);
    if (pendentes.length === 0) return { total: 0, itens: [] };

    const osIds = [...new Set(pendentes.map((p) => p.osId).filter(Boolean))] as string[];
    const prestadorIds = [...new Set((alocacoes as any[]).filter((a: any) => a.finalizada || a.status === "concluida").map((a: any) => a.prestador_id).filter(Boolean))];
    const clienteIds = [...new Set((alocacoes as any[]).filter((a: any) => a.finalizada || a.status === "concluida").map((a: any) => a.cliente_id).filter(Boolean))];

    const [osRes, prestadoresRes, clientesRes] = await Promise.all([
      osIds.length > 0
        ? supabase.from("ordens_servico").select("id, numero, cliente").in("id", osIds)
        : { data: [] as any[] },
      prestadorIds.length > 0
        ? supabase.from("prestadores").select("id, nome_completo").in("id", prestadorIds)
        : { data: [] as any[] },
      clienteIds.length > 0
        ? supabase.from("clientes").select("id, nome_fantasia, razao_social").in("id", clienteIds)
        : { data: [] as any[] },
    ]);

    const osMap = new Map((osRes.data || []).map((o: any) => [o.id, o]));
    const prestadoresMap = new Map((prestadoresRes.data || []).map((p: any) => [p.id, p]));
    const clientesMap = new Map((clientesRes.data || []).map((c: any) => [c.id, c]));

    const alocMap = new Map((alocacoes as any[]).map((a: any) => [a.id, a]));
    const enriquecidos: PodPendente[] = pendentes.map((p) => {
      const aloc = alocMap.get(p.id);
      const os = p.osId ? osMap.get(p.osId) : undefined;
      const prest = aloc?.prestador_id ? prestadoresMap.get(aloc.prestador_id) : undefined;
      const cli = aloc?.cliente_id ? clientesMap.get(aloc.cliente_id) : undefined;
      return {
        ...p,
        osNumero: os?.numero || null,
        cliente: cli?.nome_fantasia || cli?.razao_social || os?.cliente || null,
        prestador: prest?.nome_completo || null,
      };
    });

    return { total: enriquecidos.length, itens: enriquecidos };
  } catch (e) {
    console.error("[ComprovantesService] Exceção ao buscar PODs pendentes:", e);
    return { total: 0, itens: [] };
  }
}

/** Lista de clientes para o filtro (nome_fantasia/razao_social). */
export async function listarClientesComprovantes(): Promise<{ id: string; nome: string }[]> {
  try {
    const { data, error } = await supabase
      .from("clientes")
      .select("id, nome_fantasia, razao_social")
      .order("nome_fantasia", { ascending: true })
      .limit(300);
    if (error) {
      console.warn("[ComprovantesService] Erro clientes:", error.message);
      return [];
    }
    return (data || []).map((c: any) => ({
      id: c.id,
      nome: c.nome_fantasia || c.razao_social || "Cliente",
    }));
  } catch {
    return [];
  }
}

/** Lista de prestadores para o filtro. */
export async function listarPrestadoresComprovantes(): Promise<{ id: string; nome: string }[]> {
  try {
    const { data, error } = await supabase
      .from("prestadores")
      .select("id, nome_completo")
      .order("nome_completo", { ascending: true })
      .limit(300);
    if (error) {
      console.warn("[ComprovantesService] Erro prestadores:", error.message);
      return [];
    }
    return (data || []).map((p: any) => ({ id: p.id, nome: p.nome_completo || "Prestador" }));
  } catch {
    return [];
  }
}

/* ============================================================
 * MISSÃO A23 — FASE C — Entregas de uma OS (OS → alocações → POD)
 * Fonte: ordens_servico → alocacoes_escala → entregas_protocolo.
 * rota_paradas é complemento opcional (NÃO obrigatório).
 * ============================================================ */

export interface EntregaOS {
  alocacao_id: string;
  ordem_servico_id: string | null;
  pod_id: string | null;
  tem_pod: boolean;
  destinatario: string | null;
  endereco: string | null;
  prestador_id: string | null;
  prestador_nome: string | null;
  veiculo_placa: string | null;
  veiculo_tipo: string | null;
  status_operacao: string | null;
  data_hora_entrega: string | null;
  recebedor: string | null;
  documento_recebedor: string | null;
  parentesco: string | null;
  situacao_pod: string | null;
  situacao_label: string;
  tem_foto: boolean;
  tem_canhoto: boolean;
  tem_assinatura: boolean;
  volume_previsto: number | null;
  volume_entregue: number | null;
  observacao: string | null;
  sequencia: number | null;
  /** URLs das evidências do POD (já resolvidas para signed URL quando privadas). */
  foto_entrega_url: string | null;
  foto_canhoto_url: string | null;
  assinatura_url: string | null;
  /** Canhoto físico da NF — frente/verso e tipo de comprovação (fonte: delivery_proofs). */
  tipo_comprovante: string | null;
  canhoto_frente_url: string | null;
  canhoto_verso_url: string | null;
  /** Canhoto físico devolvido/arquivado na base. */
  canhoto_fisico_devolvido: boolean;
  canhoto_devolvido_por: string | null;
  canhoto_devolvido_em: string | null;
  foto_chegada_url: string | null;
  foto_coleta_url: string | null;
  /** Foto do veículo carregado / carga enviada pelo App. */
  foto_carregamento_url: string | null;
  /** Evidência de chegada no destino (entrega), quando o App enviar. */
  foto_chegada_entrega_url: string | null;
  /** Horário de chegada na parada (quando enviado pelo App/parada). */
  data_hora_chegada?: string | null;
  /** Endereço de origem (coleta) e destino (entrega) efetivos da alocação. */
  origem: string | null;
  destino: string | null;
  /** Horário em que o motorista chegou à coleta (alocacoes_escala.horario_inicio_real). */
  coleta_data_hora: string | null;
  /** Coordenadas e geofencing do POD (entregas_protocolo). */
  latitude: number | null;
  longitude: number | null;
  fora_geofence: boolean;
  distancia_parada_metros: number | null;
  justificativa_geofence: string | null;
}

/**
 * Função pura — monta a entrega de uma OS a partir de dados crus.
 * Testável sem banco. NÃO inventa volumes/destinatário quando ausentes.
 */
export function montarEntregaOS(raw: {
  alocacao: {
    id: string;
    ordem_servico_id?: string | null;
    status?: string | null;
    finalizada?: boolean | null;
    placa?: string | null;
    tipo_veiculo?: string | null;
    prestador_id?: string | null;
    origem?: string | null;
    destino?: string | null;
    horario_inicio_real?: string | null;
    metadata?: Record<string, unknown> | null;
  };
  /** Evidências de coleta já resolvidas (extraídas de metadata.app_motorista). */
  foto_chegada_url?: string | null;
  foto_coleta_url?: string | null;
  foto_carregamento_url?: string | null;
  foto_chegada_entrega_url?: string | null;
    pod?: {
    id?: string;
    nome_recebedor?: string | null;
    documento_recebedor?: string | null;
    receiver_relationship?: string | null;
    observacao?: string | null;
    foto_entrega_url?: string | null;
    foto_canhoto_url?: string | null;
    assinatura_url?: string | null;
    tipo_comprovante?: string | null;
    canhoto_frente_url?: string | null;
    canhoto_verso_url?: string | null;
    canhoto_fisico_devolvido?: boolean | null;
    canhoto_devolvido_por?: string | null;
    canhoto_devolvido_em?: string | null;
    data_hora_entrega?: string | null;
    status?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    fora_geofence?: boolean | null;
    distancia_parada_metros?: number | null;
    justificativa_geofence?: string | null;
  } | null;
  prestador_nome?: string | null;
  parada?: {
    destinatario?: string | null;
    endereco?: string | null;
    volumes?: number | null;
    volumes_entregues?: number | null;
    sequencia?: number | null;
    data_hora?: string | null;
    metadata?: Record<string, unknown> | null;
  } | null;
  data_hora_chegada?: string | null;
}): EntregaOS {
  const aloc = raw.alocacao;
  const pod = raw.pod || null;
  const parada = raw.parada || null;
  const temPod = !!pod;
  const situacao = pod?.status || null;
  const destinatario = parada?.destinatario || aloc.destino || pod?.nome_recebedor || null;
  // Canhoto físico NF — frente com fallback para foto_canhoto_url; verso opcional.
  const canhotoFrente = pod?.canhoto_frente_url || pod?.foto_canhoto_url || null;
  const canhotoVerso = pod?.canhoto_verso_url || null;
  const canhotoPrincipal = pod?.foto_canhoto_url || canhotoFrente || null;

  return {
    alocacao_id: aloc.id,
    ordem_servico_id: aloc.ordem_servico_id || null,
    pod_id: pod?.id || null,
    tem_pod: temPod,
    destinatario,
    endereco: parada?.endereco || null,
    prestador_id: aloc.prestador_id || null,
    prestador_nome: raw.prestador_nome || null,
    veiculo_placa: aloc.placa || null,
    veiculo_tipo: aloc.tipo_veiculo || null,
    status_operacao: aloc.status || null,
    data_hora_entrega: pod?.data_hora_entrega || null,
    recebedor: pod?.nome_recebedor || null,
    documento_recebedor: pod?.documento_recebedor || null,
    parentesco: pod?.receiver_relationship || null,
    situacao_pod: situacao,
    situacao_label: rotularSituacao(situacao),
    tem_foto: !!(pod?.foto_entrega_url || pod?.foto_canhoto_url || pod?.canhoto_frente_url || pod?.canhoto_verso_url),
    tem_canhoto: !!(pod?.foto_canhoto_url || pod?.canhoto_frente_url || pod?.canhoto_verso_url),
    tem_assinatura: !!pod?.assinatura_url,
    volume_previsto: parada?.volumes ?? null,
    volume_entregue: parada?.volumes_entregues ?? null,
    observacao: pod?.observacao || null,
    sequencia: parada?.sequencia ?? null,
    foto_entrega_url: pod?.foto_entrega_url || null,
    foto_canhoto_url: canhotoPrincipal,
    assinatura_url: pod?.assinatura_url || null,
    tipo_comprovante: pod?.tipo_comprovante || null,
    canhoto_frente_url: canhotoFrente,
    canhoto_verso_url: canhotoVerso,
    canhoto_fisico_devolvido: Boolean(pod?.canhoto_fisico_devolvido ?? (aloc.metadata as Record<string, unknown> | null)?.canhoto_fisico_devolvido),
    canhoto_devolvido_por:
      pod?.canhoto_devolvido_por ||
      ((aloc.metadata as Record<string, unknown> | null)?.canhoto_devolvido_por as string | undefined) ||
      null,
    canhoto_devolvido_em:
      pod?.canhoto_devolvido_em ||
      ((aloc.metadata as Record<string, unknown> | null)?.canhoto_devolvido_em as string | undefined) ||
      null,
    foto_chegada_url: raw.foto_chegada_url || null,
    foto_coleta_url: raw.foto_coleta_url || null,
    foto_carregamento_url: raw.foto_carregamento_url || null,
    foto_chegada_entrega_url: raw.foto_chegada_entrega_url || null,
    data_hora_chegada:
      raw.data_hora_chegada ||
      (parada as any)?.data_hora_chegada ||
      (parada as any)?.metadata?.chegada_em ||
      (parada as any)?.metadata?.data_hora_chegada ||
      (parada as any)?.data_hora ||
      null,
    origem: aloc.origem || null,
    destino: aloc.destino || null,
    coleta_data_hora: aloc.horario_inicio_real || null,
    latitude: pod?.latitude != null ? Number(pod.latitude) : null,
    longitude: pod?.longitude != null ? Number(pod.longitude) : null,
    fora_geofence: pod?.fora_geofence === true,
    distancia_parada_metros: pod?.distancia_parada_metros != null ? Number(pod.distancia_parada_metros) : null,
    justificativa_geofence: pod?.justificativa_geofence || null,
  };
}

/**
 * Consulta read-only — todas as entregas/alocações de uma OS, com POD
 * real de entregas_protocolo (fonte oficial) e enriquecimento opcional
 * de rota_paradas. Usada na seção "Entregas e Comprovantes" da OS.
 */
export async function buscarEntregasDaOS(osId: string): Promise<EntregaOS[]> {
  try {
    const { data: alocacoes, error } = await supabase
      .from("alocacoes_escala")
      .select("id, ordem_servico_id, prestador_id, cliente_id, status, finalizada, placa, tipo_veiculo, origem, destino, horario_inicio_real, metadata, created_at, foto_carregamento, foto_coleta, foto_chegada, foto_carga, fotos_carga")
      .eq("ordem_servico_id", osId)
      .order("created_at", { ascending: true })
      .limit(50);

    if (error) {
      console.warn("[ComprovantesService] Erro alocações da OS:", error.message);
      return [];
    }
    if (!alocacoes || alocacoes.length === 0) return [];

    const alocacaoIds = alocacoes.map((a: any) => a.id);
    const prestadorIds = [...new Set((alocacoes as any[]).map((a: any) => a.prestador_id).filter(Boolean))];

    const [podsRes, prestadoresRes, paradasRes, deliveryProofsRes] = await Promise.all([
      supabase
        .from("entregas_protocolo")
        .select("id, alocacao_id, nome_recebedor, documento_recebedor, receiver_relationship, observacao, foto_entrega_url, foto_canhoto_url, assinatura_url, data_hora_entrega, status, latitude, longitude, distancia_parada_metros, fora_geofence, justificativa_geofence, autorizacao_geofence_id")
        .in("alocacao_id", alocacaoIds),
      prestadorIds.length > 0
        ? supabase.from("prestadores").select("id, nome_completo").in("id", prestadorIds)
        : { data: [] as any[] },
      supabase
        .from("rota_paradas")
        .select("alocacao_id, destinatario, endereco, volumes, volumes_entregues, sequencia, metadata, data_hora")
        .in("alocacao_id", alocacaoIds),
      // Canhoto físico NF (frente/verso) + tipo de comprovação — fonte: delivery_proofs.
      supabase
        .from("delivery_proofs")
        .select("operation_id, os_id, tipo_comprovante, canhoto_frente_url, canhoto_verso_url, canhoto_fisico_devolvido, canhoto_devolvido_por, canhoto_devolvido_em")
        .in("operation_id", alocacaoIds),
    ]);

    // Resolve as mídias (bucket privado → signed URL; público → mantém).
    type PodResolvivel = {
      alocacao_id?: string | null;
      foto_entrega_url?: string | null;
      foto_canhoto_url?: string | null;
      assinatura_url?: string | null;
      [key: string]: unknown;
    };
    const podsResolvidos = await resolverMidiasPods(
      (podsRes.data || []) as PodResolvivel[],
    );
    const podMap = new Map<string, any>();
    (podsResolvidos || []).forEach((p) => {
      const alocacaoId = typeof p.alocacao_id === "string" ? p.alocacao_id : "";
      if (alocacaoId && !podMap.has(alocacaoId)) podMap.set(alocacaoId, p);
    });
    const prestadoresMap = new Map((prestadoresRes.data || []).map((p: any) => [p.id, p]));
    const paradasMap = new Map<string, any>();
    (paradasRes.data || []).forEach((pa: any) => {
      if (pa.alocacao_id && !paradasMap.has(pa.alocacao_id)) paradasMap.set(pa.alocacao_id, pa);
    });

    // Canhoto físico NF (delivery_proofs) por alocação — operation_id = alocacao.id.
    // Resolve as URLs privadas (driver-evidence) para signed URL.
    const canhotoMap = new Map<
      string,
      {
        tipo_comprovante: string | null;
        canhoto_frente_url: string | null;
        canhoto_verso_url: string | null;
        canhoto_fisico_devolvido: boolean;
        canhoto_devolvido_por: string | null;
        canhoto_devolvido_em: string | null;
      }
    >();
    if (!deliveryProofsRes || !("data" in deliveryProofsRes)) {
      // sem dados — segue com entregas_protocolo apenas
    } else {
      const dpRows = (deliveryProofsRes.data || []) as any[];
      await Promise.all(
        dpRows.map(async (dp: any) => {
          const key = typeof dp.operation_id === "string" ? dp.operation_id : "";
          if (!key || canhotoMap.has(key)) return;
          const [frente, verso] = await Promise.all([
            resolverMidiaPod(dp.canhoto_frente_url),
            resolverMidiaPod(dp.canhoto_verso_url),
          ]);
          canhotoMap.set(key, {
            tipo_comprovante: dp.tipo_comprovante || null,
            canhoto_frente_url: frente,
            canhoto_verso_url: verso,
            canhoto_fisico_devolvido: !!dp.canhoto_fisico_devolvido,
            canhoto_devolvido_por: dp.canhoto_devolvido_por || null,
            canhoto_devolvido_em: dp.canhoto_devolvido_em || null,
          });
        }),
      );
    }

    // Evidências das etapas de coleta (foto_chegada/foto_coleta) vivem em
    // `alocacoes_escala.metadata.app_motorista` — resolver para signed URL.
    const midiasColetaMap = new Map<
      string,
      { chegada: string | null; coleta: string | null; carregamento: string | null; chegadaEntrega: string | null }
    >();
    await Promise.all(
      (alocacoes as any[]).map(async (aloc: any) => {
        const appMotorista = (aloc.metadata as Record<string, unknown> | null)?.app_motorista as
          | Record<string, unknown>
          | undefined;
        const rawChegada =
          typeof appMotorista?.foto_chegada_url === "string"
            ? appMotorista.foto_chegada_url
            : typeof appMotorista?.foto_chegada_cd_url === "string"
              ? appMotorista.foto_chegada_cd_url
              : typeof aloc?.foto_chegada === "string"
                ? aloc.foto_chegada
                : null;
        const rawColeta =
          typeof appMotorista?.foto_coleta_url === "string" ? appMotorista.foto_coleta_url : null;
        const rawCarregamento =
          typeof appMotorista?.foto_carregamento_url === "string"
            ? appMotorista.foto_carregamento_url
            : typeof appMotorista?.foto_carga_url === "string"
              ? appMotorista.foto_carga_url
              : typeof appMotorista?.foto_veiculo_carregado_url === "string"
                ? appMotorista.foto_veiculo_carregado_url
                : typeof aloc?.foto_carregamento === "string"
                  ? aloc.foto_carregamento
                  : typeof aloc?.foto_carga === "string"
                    ? aloc.foto_carga
                    : typeof aloc?.foto_coleta === "string"
                      ? aloc.foto_coleta
                      : Array.isArray(aloc?.fotos_carga) && typeof aloc.fotos_carga[0] === "string"
                        ? aloc.fotos_carga[0]
                        : null;
        const rawChegadaEntrega =
          typeof appMotorista?.foto_chegada_entrega_url === "string"
            ? appMotorista.foto_chegada_entrega_url
            : typeof appMotorista?.foto_chegada_destino_url === "string"
              ? (appMotorista.foto_chegada_destino_url as string)
              : null;
        const [chegada, coleta, carregamento, chegadaEntrega] = await Promise.all([
          resolverMidiaPod(rawChegada),
          resolverMidiaPod(rawColeta),
          resolverMidiaPod(rawCarregamento || rawColeta),
          resolverMidiaPod(rawChegadaEntrega),
        ]);
        midiasColetaMap.set(aloc.id, { chegada, coleta, carregamento, chegadaEntrega });
      }),
    );

    return (alocacoes as any[]).map((aloc: any) => {
      const extras = midiasColetaMap.get(aloc.id);
      const podBase = podMap.get(aloc.id) || null;
      const canhotoInfo = canhotoMap.get(aloc.id) || null;
      const pod = podBase && canhotoInfo
        ? {
            ...podBase,
            tipo_comprovante: canhotoInfo.tipo_comprovante ?? podBase.tipo_comprovante ?? null,
            canhoto_frente_url: canhotoInfo.canhoto_frente_url ?? podBase.canhoto_frente_url ?? null,
            canhoto_verso_url: canhotoInfo.canhoto_verso_url ?? podBase.canhoto_verso_url ?? null,
            canhoto_fisico_devolvido: canhotoInfo.canhoto_fisico_devolvido ?? podBase.canhoto_fisico_devolvido ?? false,
            canhoto_devolvido_por: canhotoInfo.canhoto_devolvido_por ?? podBase.canhoto_devolvido_por ?? null,
            canhoto_devolvido_em: canhotoInfo.canhoto_devolvido_em ?? podBase.canhoto_devolvido_em ?? null,
          }
        : podBase;
      return montarEntregaOS({
        alocacao: aloc,
        pod,
        prestador_nome: aloc.prestador_id ? prestadoresMap.get(aloc.prestador_id)?.nome_completo || null : null,
        parada: paradasMap.get(aloc.id) || null,
        foto_chegada_url: extras?.chegada || null,
        foto_coleta_url: extras?.coleta || null,
        foto_carregamento_url: extras?.carregamento || null,
        foto_chegada_entrega_url: extras?.chegadaEntrega || null,
      });
    });
  } catch (e) {
    console.error("[ComprovantesService] Exceção ao buscar entregas da OS:", e);
    return [];
  }
}

/* ============================================================
 * MISSÃO COMPROVANTES-OS — Visão única: TODOS os pontos da rota
 * (Coleta + Entrega 1..N) com evidências por ponto + timeline.
 * Fonte: ordens_servico.enderecos (itinerário) enriquecido por
 * alocações/POD (entregas_protocolo) via buscarEntregasDaOS.
 * ============================================================ */

export interface EvidenciaPontoComprovante {
  url: string;
  label: string;
  /** Origem da evidência: POD do App ou anexo manual do TMS. */
  origem?: "app" | "manual";
  legenda?: string;
  /** Tipo/etapa escolhido na modal de evidência manual (jsonb fotos[].tipo_foto). */
  tipo_foto?: string | null;
  path?: string | null;
  id?: string | null;
}

export interface PontoComprovanteOS {
  sequencia: number;
  /** "coleta" | "entrega" | "parada" */
  tipo: string;
  rotulo: string;
  nomeLocal: string | null;
  destinatario: string | null;
  logradouro: string;
  numero: string;
  complemento?: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  enderecoCompleto: string;
  /** Campos operacionais da parada — usados no padrão [DESPACHO]. */
  contato?: string | null;
  responsavel?: string | null;
  remetente?: string | null;
  setor?: string | null;
  portaria?: string | null;
  telefone?: string | null;
  material?: string | null;
  volumes?: number | string | null;
  janelaInicio?: string | null;
  janelaFim?: string | null;
  referencia?: string | null;
  instrucoes?: string | null;
  observacaoPonto?: string | null;
  recebedorPrevisto?: string | null;
  statusConcluido: boolean;
  statusLabel: string;
  numeroNota?: string | null;
  numeroPedido?: string | null;
  recebedor: string | null;
  documentoRecebedor: string | null;
  parentesco: string | null;
  dataHora: string | null;
  /** Horário de chegada na parada (separado da baixa/entrega quando disponível). */
  dataHoraChegada?: string | null;
  /** Horário efetivo da entrega/baixa. */
  dataHoraEntrega?: string | null;
  /** Tempo de permanência na parada em minutos. */
  permanenciaMin?: number | null;
  observacao: string | null;
  evidencia: EvidenciaPontoComprovante[];
  /** Ponto concluído/evidência anexada manualmente pelo staff TMS. */
  origemManual?: boolean;
  /** ID do POD (entregas_protocolo) vinculado a este ponto, quando existir. */
  podId: string | null;
  /** Canhoto físico da NF — tipo de comprovação e fotos frente/verso. */
  tipoComprovante: string | null;
  canhotoFrenteUrl: string | null;
  canhotoVersoUrl: string | null;
  canhotoFisicoDevolvido: boolean;
  canhotoDevolvidoPor: string | null;
  canhotoDevolvidoEm: string | null;
  /** Coordenadas e geofencing do POD vinculado ao ponto. */
  latitude?: number | null;
  longitude?: number | null;
  foraGeofence?: boolean;
  distanciaMetros?: number | null;
  justificativaGeofence?: string | null;
}

export interface ComprovanteOSResumo {
  osId: string;
  numero: string;
  cliente: string;
  clienteId?: string | null;
  prestadorNome: string | null;
  /** Telefone/WhatsApp do motorista alocado (para "Abrir WhatsApp" do despacho). */
  prestadorTelefone?: string | null;
  placa: string | null;
  veiculoTipo: string | null;
  tipoServico?: string | null;
  status: string;
  /** Dados operacionais/financeiros da OS para o padrão [DESPACHO]. */
  carga?: string | null;
  distanciaKm?: number | null;
  tempoEstimado?: string | null;
  valorPrestador?: number | null;
  pagamento?: string | null;
  observacoesGerais?: string | null;
  volumes?: number | null;
  pontos: PontoComprovanteOS[];
  totalConcluidas: number;
  totalPendentes: number;
  timeline: EventoNormalizado[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ehColetaTipo = (t: string) => /coleta|retirada|origem/i.test(t);
const ehEntregaTipo = (t: string) => /entrega|destino|devolu|retorno/i.test(t);

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : v != null ? String(v).trim() : "";
}

/** Monta o endereço completo exibido no card/PDF de um ponto da rota. */
function montarEnderecoCompleto(e: Record<string, unknown>): string {
  const logradouro = texto(e.logradouro);
  const numero = texto(e.numero);
  const bairro = texto(e.bairro);
  const cidade = texto(e.cidade);
  const uf = texto(e.uf) || texto(e.estado);
  const cep = texto(e.cep);
  const linha1 = [logradouro, numero].filter(Boolean).join(", ");
  const linha2 = [bairro, [cidade, uf].filter(Boolean).join("/")].filter(Boolean).join(" - ");
  const linha3 = cep ? `CEP ${cep}` : "";
  const montado = [linha1, linha2, linha3].filter(Boolean).join(" • ");
  return montado || texto(e.endereco) || "Endereço não informado";
}

/** Normaliza texto de endereço para comparação (sem acento, minúsculo, alfanumérico). */
function normalizarEndereco(valor: unknown): string {
  return texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extrai o primeiro número (porta) relevante de um texto de endereço. */
function numeroDoEndereco(valor: unknown): string {
  const m = normalizarEndereco(valor).match(/\b\d{1,6}\b/);
  return m ? m[0] : "";
}

/** Texto completo (normalizado) de uma parada do JSONB de endereços. */
function textoEnderecoJson(e: Record<string, unknown>): string {
  return normalizarEndereco(
    [
      texto(e.endereco),
      texto(e.logradouro),
      texto(e.numero),
      texto(e.bairro),
      texto(e.cidade),
      texto(e.uf) || texto(e.estado),
      texto(e.cep),
    ]
      .filter(Boolean)
      .join(" "),
  );
}

/**
 * Casa o endereço-alvo (origem/destino da alocação executada) com uma parada do
 * JSONB `ordens_servico.enderecos`. Devolve a parada com maior pontuação, ou null.
 */
function casarEnderecoExecucao(
  alvo: unknown,
  enderecos: Record<string, unknown>[],
  tipoEsperado: "coleta" | "entrega",
): Record<string, unknown> | null {
  const alvoNorm = normalizarEndereco(alvo);
  if (!alvoNorm || enderecos.length === 0) return null;
  const alvoNum = numeroDoEndereco(alvo);
  const tokens = alvoNorm.split(" ").filter((t) => t.length >= 3);
  let melhor: Record<string, unknown> | null = null;
  let melhorScore = 0;
  for (const end of enderecos) {
    const full = textoEnderecoJson(end);
    if (!full) continue;
    let score = 0;
    if (full.includes(alvoNorm) || alvoNorm.includes(full)) score += 100;
    if (alvoNum && normalizarEndereco(end.numero) === alvoNum) score += 25;
    for (const t of tokens) if (full.includes(t)) score += 4;
    const tipoNorm = texto(end.tipo).toLowerCase();
    if (tipoEsperado === "coleta" && ehColetaTipo(tipoNorm)) score += 8;
    if (tipoEsperado === "entrega" && ehEntregaTipo(tipoNorm)) score += 8;
    if (score > melhorScore) {
      melhorScore = score;
      melhor = end;
    }
  }
  return melhorScore > 0 ? melhor : null;
}

/** Cria um ponto de comprovante a partir de uma parada do JSONB (ou endereço textual). */
function pontoDeEnderecoJson(
  e: Record<string, unknown>,
  tipo: string,
  rotulo: string,
  sequencia: number,
): PontoComprovanteOS {
  const volumesRaw = e.volumes;
  const volumes =
    typeof volumesRaw === "number"
      ? volumesRaw
      : texto(volumesRaw) || null;
  return {
    sequencia,
    tipo,
    rotulo,
    nomeLocal: texto(e.nomeLocal) || texto(e.nome_local) || null,
    destinatario: texto(e.destinatario) || texto(e.contato) || texto(e.nomeLocal) || texto(e.nome_local) || null,
    logradouro: texto(e.logradouro),
    numero: texto(e.numero),
    complemento: texto(e.complemento),
    bairro: texto(e.bairro),
    cidade: texto(e.cidade),
    uf: texto(e.uf) || texto(e.estado),
    cep: texto(e.cep),
    enderecoCompleto: montarEnderecoCompleto(e),
    contato:
      texto(e.contatoNome) ||
      texto(e.contato_nome) ||
      texto(e.contato) ||
      null,
    responsavel: texto(e.responsavel) || null,
    remetente: texto(e.remetente) || null,
    setor: texto(e.setor) || null,
    portaria: texto(e.portaria) || null,
    telefone:
      texto(e.contatoTelefone) ||
      texto(e.contato_telefone) ||
      texto(e.telefoneContato) ||
      texto(e.telefone_contato) ||
      texto(e.telefone) ||
      null,
    material: texto(e.material) || texto(e.itens) || null,
    volumes,
    janelaInicio: texto(e.janelaInicio) || texto(e.janela_inicio) || null,
    janelaFim: texto(e.janelaFim) || texto(e.janela_fim) || null,
    referencia: texto(e.referencia) || null,
    instrucoes: texto(e.instrucoes) || null,
    observacaoPonto: texto(e.observacaoPonto) || texto(e.observacao_ponto) || null,
    recebedorPrevisto: texto(e.recebedorPrevisto) || texto(e.recebedor_previsto) || null,
    statusConcluido: false,
    statusLabel: "Pendente",
    recebedor: null,
    documentoRecebedor: null,
    parentesco: null,
    dataHora: null,
    dataHoraChegada: null,
    dataHoraEntrega: null,
    permanenciaMin: null,
    observacao: texto(e.observacaoPonto) || texto(e.observacao) || null,
    evidencia: [],
    podId: null,
    tipoComprovante: null,
    canhotoFrenteUrl: null,
    canhotoVersoUrl: null,
    canhotoFisicoDevolvido: false,
    canhotoDevolvidoPor: null,
    canhotoDevolvidoEm: null,
  };
}

/**
 * Lê os pontos REAIS da execução da OS (Coleta + Entrega 1..N), casando os
 * endereços efetivos da alocação (origem → destino) com o itinerário JSONB —
 * descartando paradas órfãs/antigas que não pertencem à alocação ativa.
 * Cada ponto recebe apenas as suas próprias evidências (foto/recebedor/baixa),
 * na ordem cronológica correta. Sem alocação → usa o itinerário legado.
 */
export async function buscarComprovanteOS(
  osId: string,
  numeroOsFallback?: string | null,
): Promise<ComprovanteOSResumo | null> {
  if (!osId) return null;
  try {
    const [{ data: os }, entregas] = await Promise.all([
      supabase
        .from("ordens_servico")
        .select(
          "id, numero, cliente, cliente_id, enderecos, status, veiculo_alocado, tipo_veiculo, placa_alocada, tipo_operacao, carga, carga_tipo, distancia_km, distancia_rota, tempo_estimado, custo_prestador, condicao_repasse_prestador, periodo_repasse, data_previsao_repasse, observacoes_gerais, observacao_torre, instrucoes_operacionais_os, volumes, status_faturamento",
        )
        .eq("id", osId)
        .maybeSingle(),
      buscarEntregasDaOS(osId),
    ]);

    // Nome do cliente (coluna pode ser uuid ou texto).
    let clienteNome = texto(os?.cliente);
    const clienteIdRaw = texto(os?.cliente_id) || (UUID_RE.test(clienteNome) ? clienteNome : "");
    if (clienteIdRaw && UUID_RE.test(clienteIdRaw)) {
      const { data: cli } = await supabase
        .from("clientes")
        .select("nome_fantasia, razao_social")
        .eq("id", clienteIdRaw)
        .maybeSingle();
      if (cli) clienteNome = cli.nome_fantasia || cli.razao_social || clienteNome;
    }

    const primeiraEntrega = entregas[0];
    const prestadorNome = entregas.find((e) => e.prestador_nome)?.prestador_nome || null;
    // Telefone do motorista alocado (best-effort) para o botão "Abrir WhatsApp".
    const prestadorIdAloc = entregas.find((e) => e.prestador_id)?.prestador_id || null;
    let prestadorTelefone: string | null = null;
    if (prestadorIdAloc && UUID_RE.test(prestadorIdAloc)) {
      const { data: prest } = await supabase
        .from("prestadores")
        .select("telefone, whatsapp")
        .eq("id", prestadorIdAloc)
        .maybeSingle();
      if (prest) {
        const reg = prest as Record<string, unknown>;
        prestadorTelefone = texto(reg.telefone) || texto(reg.whatsapp) || null;
      }
    }
    const placa = texto(os?.placa_alocada) || primeiraEntrega?.veiculo_placa || null;
    const veiculoTipo = texto(os?.tipo_veiculo) || texto(os?.veiculo_alocado) || primeiraEntrega?.veiculo_tipo || null;
    const status = texto(os?.status) || primeiraEntrega?.status_operacao || "—";

    // ---- Dados operacionais/financeiros da OS (padrão [DESPACHO]) ----
    const cargaObj =
      os?.carga && typeof os.carga === "object" && !Array.isArray(os.carga)
        ? (os.carga as Record<string, unknown>)
        : null;
    const cargaTexto =
      texto(cargaObj?.tipo) ||
      texto(os?.carga_tipo) ||
      (typeof os?.carga === "string" ? texto(os.carga) : "");
    const distanciaRotaObj =
      os?.distancia_rota && typeof os.distancia_rota === "object" && !Array.isArray(os.distancia_rota)
        ? (os.distancia_rota as Record<string, unknown>)
        : null;
    const distanciaKmNum =
      [os?.distancia_km, distanciaRotaObj?.distancia_km, cargaObj?.distancia_km]
        .map((v) => Number(v))
        .find((n) => Number.isFinite(n) && n > 0) ?? null;
    const duracaoMinNum = Number(distanciaRotaObj?.duracao_min);
    const tempoEstimado =
      texto(os?.tempo_estimado) ||
      texto(distanciaRotaObj?.duracao_texto) ||
      (Number.isFinite(duracaoMinNum) && duracaoMinNum > 0 ? `${Math.round(duracaoMinNum)} min` : "");
    const valorPrestadorNum =
      [os?.custo_prestador, cargaObj?.custoPrestador, cargaObj?.custo_prestador]
        .map((v) => Number(v))
        .find((n) => Number.isFinite(n)) ?? null;
    const condPagamentoRaw =
      texto(cargaObj?.condicaoPagamentoPrestador) || texto(cargaObj?.condicao_pagamento_prestador);
    const previsaoRaw =
      texto(cargaObj?.previsaoPagamentoPrestador) || texto(cargaObj?.previsao_pagamento_prestador);
    const temDadosPagamento = Boolean(
      condPagamentoRaw ||
      texto(os?.condicao_repasse_prestador) ||
      texto(os?.periodo_repasse) ||
      previsaoRaw ||
      texto(os?.data_previsao_repasse),
    );
    const pagamentoInfo = resolverCondicaoPagamento({
      condicaoPagamentoPrestador: condPagamentoRaw || undefined,
      cargaCondicao: condPagamentoRaw || undefined,
      condicaoRepassePrestador: texto(os?.condicao_repasse_prestador) || undefined,
      periodoRepasse: texto(os?.periodo_repasse) || undefined,
      previsaoPagamentoPrestador: previsaoRaw || undefined,
      cargaPrevisao: previsaoRaw || undefined,
      dataPrevisaoRepasse: texto(os?.data_previsao_repasse) || undefined,
    });
    const pagamento = temDadosPagamento
      ? pagamentoInfo.label
      : texto(os?.status_faturamento) || null;
    const observacoesGerais =
      texto(os?.observacoes_gerais) ||
      texto(os?.observacao_torre) ||
      texto(os?.instrucoes_operacionais_os) ||
      null;
    const volumesOsRaw = os?.volumes ?? cargaObj?.volumes;
    const volumesOs =
      Number.isFinite(Number(volumesOsRaw)) && Number(volumesOsRaw) > 0
        ? Number(volumesOsRaw)
        : null;

    // ---- Itinerário (enderecos JSONB) ----
    const rawEnderecos = os?.enderecos;
    let enderecos: Record<string, unknown>[] = [];
    if (Array.isArray(rawEnderecos)) enderecos = rawEnderecos.filter(Boolean) as Record<string, unknown>[];
    else if (typeof rawEnderecos === "string") {
      try {
        const parsed = JSON.parse(rawEnderecos);
        if (Array.isArray(parsed)) enderecos = parsed.filter(Boolean) as Record<string, unknown>[];
      } catch {
        enderecos = [];
      }
    }

    // Alocações da EXECUÇÃO REAL (exclui canceladas/recusadas).
    const execucao = entregas.filter((e) => {
      const st = texto(e.status_operacao).toLowerCase();
      return st !== "cancelada" && st !== "recusada";
    });
    const execucaoReal = execucao.length > 0 ? execucao : [];

    // ---- Constrói os pontos da rota EXECUTADA (origem → destino reais) ----
    const pontos: PontoComprovanteOS[] = [];
    if (execucaoReal.length > 0) {
      // Coleta: origem efetiva da alocação, casada com o itinerário JSONB.
      const origemAlvo =
        execucaoReal.map((e) => e.origem).find((v) => texto(v)) ||
        texto((enderecos.find((e) => ehColetaTipo(texto(e.tipo).toLowerCase())) as Record<string, unknown> | undefined)?.endereco);
      const coletaJson = origemAlvo
        ? casarEnderecoExecucao(origemAlvo, enderecos, "coleta")
        : enderecos.find((e) => ehColetaTipo(texto(e.tipo).toLowerCase())) || null;
      if (coletaJson || origemAlvo) {
        const e = (coletaJson || { tipo: "coleta", endereco: texto(origemAlvo) }) as Record<string, unknown>;
        pontos.push(pontoDeEnderecoJson(e, "coleta", "Coleta", 0));
      }

      // Entregas: um ponto por destino efetivamente executado (dedup por endereço).
      const usados = new Set<string>();
      let entregaIdx = 0;
      for (const ent of execucaoReal) {
        const temEvidenciaAloc =
          ent.tem_pod || ent.foto_entrega_url || ent.foto_canhoto_url || ent.assinatura_url || ent.recebedor;
        let alvo = texto(ent.endereco) || texto(ent.destino) || texto(ent.destinatario);
        if (!alvo) {
          // Sem endereço textual: só cria ponto genérico se houver comprovante real.
          if (!temEvidenciaAloc) continue;
          alvo = "Entrega";
        }
        const chave = normalizarEndereco(alvo);
        if (!chave || usados.has(chave)) continue;
        usados.add(chave);
        const json = casarEnderecoExecucao(alvo, enderecos, "entrega");
        const e = (json || {
          tipo: "entrega",
          endereco: alvo,
          nomeLocal: ent.destinatario || "",
        }) as Record<string, unknown>;
        entregaIdx += 1;
        pontos.push(pontoDeEnderecoJson(e, "entrega", `Entrega ${entregaIdx}`, 0));
      }
    }

    // Fallback: sem alocação executável → usa o itinerário JSONB integral.
    if (pontos.length === 0) {
      let entregaCount = 0;
      for (let idx = 0; idx < enderecos.length; idx += 1) {
        const e = enderecos[idx];
        const tipoRaw = texto(e.tipo).toLowerCase();
        let tipo = "parada";
        let rotulo = texto(e.nomeLocal) || `Parada ${idx + 1}`;
        if (ehColetaTipo(tipoRaw)) {
          tipo = "coleta";
          rotulo = "Coleta";
        } else if (ehEntregaTipo(tipoRaw)) {
          entregaCount += 1;
          tipo = "entrega";
          rotulo = `Entrega ${entregaCount}`;
        }
        pontos.push(pontoDeEnderecoJson(e, tipo, rotulo, 0));
      }
    }

    // Numeração sequencial contínua (01, 02, ...).
    pontos.forEach((p, i) => {
      p.sequencia = i + 1;
    });

    const pontosColeta = pontos.filter((p) => p.tipo === "coleta");
    const pontosEntrega = pontos.filter((p) => p.tipo === "entrega");

    // ---- Evidência da COLETA — ordem obrigatória: 1º Foto de chegada, 2º Foto da coleta ----
    const entregaComColeta = execucaoReal.find((e) => e.foto_coleta_url || e.foto_chegada_url || e.foto_carregamento_url);
    const coletaPonto = pontosColeta[0];
    if (coletaPonto && entregaComColeta) {
      if (entregaComColeta.foto_chegada_url) {
        coletaPonto.evidencia.push({ url: entregaComColeta.foto_chegada_url, label: "Foto de Chegada" });
      }
      if (entregaComColeta.foto_carregamento_url) {
        coletaPonto.evidencia.push({ url: entregaComColeta.foto_carregamento_url, label: "Foto do Veículo Carregado / Carga" });
      } else if (entregaComColeta.foto_coleta_url) {
        coletaPonto.evidencia.push({ url: entregaComColeta.foto_coleta_url, label: "Foto da coleta" });
      }
    }
    const operacaoProgrediu = entregas.some(
      (e) => e.tem_pod || ["em_rota", "concluida", "ocorrencia"].includes(String(e.status_operacao || "")),
    );
    const coletaDataHora =
      entregaComColeta?.coleta_data_hora || execucaoReal.find((e) => e.coleta_data_hora)?.coleta_data_hora || null;
    if (coletaPonto && (coletaPonto.evidencia.length > 0 || operacaoProgrediu)) {
      coletaPonto.statusConcluido = true;
      coletaPonto.statusLabel = "Concluída";
      coletaPonto.dataHora = coletaPonto.dataHora || coletaDataHora || null;
    }

    // ---- Evidência das ENTREGAS (POD casado ao destino executado) ----
    if (pontosEntrega.length > 0) {
      for (const ent of execucaoReal) {
        const temEvidencia =
          ent.tem_pod ||
          ent.foto_entrega_url ||
          ent.foto_canhoto_url ||
          ent.canhoto_frente_url ||
          ent.canhoto_verso_url ||
          ent.assinatura_url ||
          ent.recebedor;
        if (!temEvidencia) continue;
        const alvoTexto = texto(ent.endereco) || texto(ent.destino) || texto(ent.destinatario);
        const chave = normalizarEndereco(alvoTexto);
        // Casamento por endereço executado; fallback: 1º ponto ainda pendente.
        let alvoPonto =
          (chave &&
            pontosEntrega.find(
              (p) => {
                const pn = normalizarEndereco(p.enderecoCompleto);
                return pn && (pn.includes(chave) || chave.includes(pn));
              },
            )) ||
          null;
        if (!alvoPonto) {
          alvoPonto = pontosEntrega.find((p) => !p.podId && !p.statusConcluido) || pontosEntrega[pontosEntrega.length - 1];
        }
        if (!alvoPonto) continue;
        alvoPonto.statusConcluido = ent.tem_pod || alvoPonto.statusConcluido;
        alvoPonto.statusLabel = ent.situacao_label || (ent.tem_pod ? "Concluída" : "Pendente");
        alvoPonto.recebedor = ent.recebedor || alvoPonto.recebedor;
        alvoPonto.documentoRecebedor = ent.documento_recebedor || alvoPonto.documentoRecebedor;
        alvoPonto.parentesco = ent.parentesco || alvoPonto.parentesco;
        alvoPonto.dataHoraChegada = ent.data_hora_chegada || (ent as any).chegada_em || alvoPonto.dataHoraChegada || null;
        alvoPonto.dataHora = ent.data_hora_entrega || alvoPonto.dataHora;
        alvoPonto.dataHoraEntrega = ent.data_hora_entrega || alvoPonto.dataHoraEntrega || null;
        if (alvoPonto.permanenciaMin == null && alvoPonto.dataHoraChegada && alvoPonto.dataHora) {
          const inicioMs = new Date(alvoPonto.dataHoraChegada).getTime();
          const fimMs = new Date(alvoPonto.dataHora).getTime();
          if (Number.isFinite(inicioMs) && Number.isFinite(fimMs) && fimMs >= inicioMs) {
            alvoPonto.permanenciaMin = Math.round((fimMs - inicioMs) / 60000);
          }
        }
        alvoPonto.observacao = ent.observacao || alvoPonto.observacao;
        alvoPonto.podId = ent.pod_id || alvoPonto.podId;
        alvoPonto.tipoComprovante = ent.tipo_comprovante || alvoPonto.tipoComprovante || null;
        alvoPonto.canhotoFrenteUrl = ent.canhoto_frente_url || alvoPonto.canhotoFrenteUrl || null;
        alvoPonto.canhotoVersoUrl = ent.canhoto_verso_url || alvoPonto.canhotoVersoUrl || null;
        alvoPonto.canhotoFisicoDevolvido = !!ent.canhoto_fisico_devolvido || alvoPonto.canhotoFisicoDevolvido;
        alvoPonto.canhotoDevolvidoPor = ent.canhoto_devolvido_por || alvoPonto.canhotoDevolvidoPor || null;
        alvoPonto.canhotoDevolvidoEm = ent.canhoto_devolvido_em || alvoPonto.canhotoDevolvidoEm || null;
        alvoPonto.latitude = ent.latitude ?? alvoPonto.latitude ?? null;
        alvoPonto.longitude = ent.longitude ?? alvoPonto.longitude ?? null;
        alvoPonto.foraGeofence = ent.fora_geofence || alvoPonto.foraGeofence || false;
        alvoPonto.distanciaMetros = ent.distancia_parada_metros ?? alvoPonto.distanciaMetros ?? null;
        alvoPonto.justificativaGeofence = ent.justificativa_geofence || alvoPonto.justificativaGeofence || null;
        const ehCanhotoFisico = ent.tipo_comprovante === "canhoto_fisico_foto";
        // Ordem obrigatória: chegada → entrega → canhoto (frente/verso) → assinatura.
        const novasEvidencias: { url: string; label: string }[] = [];
        if (ent.foto_chegada_entrega_url) novasEvidencias.push({ url: ent.foto_chegada_entrega_url, label: "Foto de Chegada" });
        if (ent.foto_entrega_url) novasEvidencias.push({ url: ent.foto_entrega_url, label: "Foto da Entrega / Mercadoria" });
        if (ent.canhoto_frente_url) {
          const label = ehCanhotoFisico
            ? ent.canhoto_fisico_devolvido
              ? "Canhoto Físico Devolvido na Base"
              : "Canhoto Fotografado (Aguardando Devolução Física)"
            : "Canhoto NF (Frente)";
          novasEvidencias.push({ url: ent.canhoto_frente_url, label });
        } else if (ent.foto_canhoto_url) {
          novasEvidencias.push({ url: ent.foto_canhoto_url, label: "Canhoto" });
        }
        if (ent.canhoto_verso_url) novasEvidencias.push({ url: ent.canhoto_verso_url, label: "Canhoto NF (Verso)" });
        if (ent.assinatura_url) {
          novasEvidencias.push({ url: ent.assinatura_url, label: ehCanhotoFisico ? "Comprovante Digital (Assinatura)" : "Assinatura Digital na Tela" });
        }
        for (const ev of novasEvidencias) {
          if (!alvoPonto.evidencia.some((x) => x.url === ev.url)) alvoPonto.evidencia.push(ev);
        }
      }
    }

    // ---- EVIDÊNCIAS MANUAIS DO TMS (convivem com o POD do App, sem sobrescrever) ----
    try {
      const manuais = await listarEvidenciasManuaisOS(osId);
      for (const manual of manuais) {
        const ponto = pontos.find((p) => p.sequencia === manual.sequencia);
        if (!ponto) continue;
        // Não sobrescreve dados já vindos do POD do App — só completa vazios.
        if (manual.destinatario && !ponto.destinatario) ponto.destinatario = manual.destinatario;
        if (manual.recebedor && !ponto.recebedor) ponto.recebedor = manual.recebedor;
        if (manual.documento && !ponto.documentoRecebedor) ponto.documentoRecebedor = manual.documento;
        if (manual.parentesco && !ponto.parentesco) ponto.parentesco = manual.parentesco;
        if (manual.data_hora_baixa) {
          if (!ponto.dataHora) ponto.dataHora = manual.data_hora_baixa;
          if (!ponto.dataHoraEntrega) ponto.dataHoraEntrega = manual.data_hora_baixa;
        }
        if (manual.concluido) {
          ponto.statusConcluido = true;
          if (!ponto.statusLabel || ponto.statusLabel === "Pendente") {
            ponto.statusLabel = "Concluída (Manual)";
          }
          ponto.origemManual = true;
        }
        (manual.fotos || []).forEach((foto, idxFoto) => {
          if (!foto.url) return;
          if (ponto.evidencia.some((ev) => ev.url === foto.url)) return;
          const tipoFoto = String(foto.tipo_foto || "").trim();
          const legendaBruta = String(foto.legenda || "").trim();
          const legenda = legendaBruta || tipoFoto || `Foto manual ${idxFoto + 1}`;
          const label =
            tipoFoto && legendaBruta && tipoFoto.toLowerCase() !== legendaBruta.toLowerCase()
              ? `${tipoFoto} · ${legendaBruta}`
              : tipoFoto || legenda;
          ponto.evidencia.push({
            url: foto.url,
            label,
            legenda,
            tipo_foto: tipoFoto || null,
            origem: "manual",
            path: foto.path || null,
            id: foto.id || null,
          });
        });
        if (manual.fotos && manual.fotos.length > 0) ponto.origemManual = true;
      }
    } catch (e) {
      console.warn("[ComprovantesService] Evidências manuais indisponíveis:", e);
    }

    // ---- Timeline (Event Bus) ----
    const idsTimeline = [...new Set([
      ...entregas.map((e) => e.alocacao_id).filter(Boolean),
      osId,
    ])] as string[];
    let timeline: EventoNormalizado[] = [];
    if (idsTimeline.length > 0) {
      const { data: eventos } = await supabase
        .from("eventos_oficiais")
        .select("id, event_type, entity_type, entity_id, entity_number, status, source, created_by, visibility, payload, metadata, created_at, processed_at, version, retry_count")
        .in("entity_id", idsTimeline)
        .order("created_at", { ascending: true })
        .limit(100);
      timeline = (eventos || []).map((ev: any) => normalizarEvento(ev));
    }

    const totalConcluidas = pontos.filter((p) => p.statusConcluido).length;
    return {
      osId,
      numero: texto(os?.numero) || texto(numeroOsFallback) || "—",
      cliente: clienteNome || "—",
      clienteId: clienteIdRaw && UUID_RE.test(clienteIdRaw) ? clienteIdRaw : null,
      prestadorNome,
      prestadorTelefone,
      placa,
      veiculoTipo,
      tipoServico: texto(os?.tipo_operacao) || null,
      status,
      carga: cargaTexto || null,
      distanciaKm: distanciaKmNum,
      tempoEstimado: tempoEstimado || null,
      valorPrestador: valorPrestadorNum,
      pagamento,
      observacoesGerais,
      volumes: volumesOs,
      pontos,
      totalConcluidas,
      totalPendentes: pontos.length - totalConcluidas,
      timeline,
    };
  } catch (e) {
    console.error("[ComprovantesService] Erro ao montar visão de comprovantes da OS:", e);
    return null;
  }
}
