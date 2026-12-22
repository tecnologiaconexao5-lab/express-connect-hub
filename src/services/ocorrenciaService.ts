import { supabase } from "@/lib/supabase";
import { atualizarAlocacao } from "@/services/escala/escalaService";

export interface OcorrenciaTMS {
  id: string;
  cliente_id: string | null;
  os_id: string | null;
  tipo: string;
  descricao: string | null;
  prioridade: string;
  status: string;
  created_at: string;
  updated_at: string;
  cliente_nome?: string;
  os_numero?: string;
  origem?: string;
  severidade?: string | null;
  protocolo?: string | null;
  alocacao_id?: string | null;
  codigo_alocacao?: string | null;
  prestador_nome?: string | null;
  parada?: string | null;
  parada_id?: string | null;
  stop_id?: string | null;
  motivo?: string | null;
  foto_url?: string | null;
  photo_url?: string | null;
  audio_url?: string | null;
  foto_devolucao_url?: string | null;
  assinatura_url?: string | null;
  metadata?: Record<string, unknown> | null;
  evidencias?: unknown[];
  fonte?: "portal_ocorrencias" | "ocorrencias" | "driver_incidents" | "operation_timeline_events";
}

export interface OcorrenciaFiltros {
  busca?: string;
  tipo?: string;
  status?: string;
  dataInicio?: string;
  dataFim?: string;
}

export async function listarOcorrencias(filtros?: OcorrenciaFiltros): Promise<OcorrenciaTMS[]> {
  try {
    const mapa = new Map<string, OcorrenciaTMS>();
    const brutos: Array<{ prioridade: number; item: OcorrenciaTMS }> = [];

    // 1) Portal do cliente (portal_ocorrencias)
    let query = supabase
      .from("portal_ocorrencias")
      .select(`
        *,
        clientes:cliente_id (nome_fantasia, razao_social),
        ordens_servico!os_id (numero_os)
      `)
      .order("created_at", { ascending: false });

    if (filtros?.busca) {
      query = query.or(`descricao.ilike.%${filtros.busca}%,os_id.ilike.%${filtros.busca}%`);
    }
    if (filtros?.tipo && filtros.tipo !== "todos") {
      query = query.eq("tipo", filtros.tipo);
    }
    if (filtros?.status && filtros.status !== "todos") {
      query = query.eq("status", filtros.status);
    }

    const { data, error } = await query.limit(100);
    if (error) {
      console.warn("[OcorrenciaService] Erro ao listar portal:", error.message);
    }
    for (const o of ((data || []) as any[])) {
      const id = String(o.id || "");
      if (!id) continue;
      brutos.push({
        prioridade: 0,
        item: {
          id,
          cliente_id: o.cliente_id || null,
          os_id: o.os_id || null,
          tipo: o.tipo || "outro",
          descricao: o.descricao || "",
          prioridade: o.prioridade || "media",
          status: o.status || "aberta",
          created_at: o.created_at,
          updated_at: o.updated_at || o.created_at,
          cliente_nome: o.clientes?.nome_fantasia || o.clientes?.razao_social || "",
          os_numero: o.ordens_servico?.numero_os || "",
          origem: "portal_cliente",
          fonte: "portal_ocorrencias",
        },
      });
    }

    // 2) Ocorrências operacionais / App Motorista (ocorrencias)
    let qApp = supabase
      .from("ocorrencias")
      .select("*")
      .order("created_at", { ascending: false });
    if (filtros?.busca) {
      qApp = qApp.or(`descricao.ilike.%${filtros.busca}%,tipo.ilike.%${filtros.busca}%`);
    }
    if (filtros?.tipo && filtros.tipo !== "todos") {
      qApp = qApp.eq("tipo", filtros.tipo);
    }
    const { data: appData, error: appError } = await qApp.limit(100);
    if (appError) {
      console.warn("[OcorrenciaService] Erro ao listar ocorrências App:", appError.message);
    }
    const linhasApp = (appData || []) as any[];

    for (const o of linhasApp) {
      const id = String(o.id || "");
      if (!id) continue;
      const metadata = (o.metadata && typeof o.metadata === "object" ? o.metadata : {}) as Record<string, unknown>;
      const tipo = String(o.tipo || "ocorrencia");
      const osId = o.os_id ? String(o.os_id) : null;
      const clienteId = o.cliente_id ? String(o.cliente_id) : null;
      const fotoUrl = String(o.foto_url || metadata.foto_url || metadata.photo_url || o.photo_url || "");
      const audioUrl = String(o.audio_url || metadata.audio_url || metadata.audio || metadata.audio_path || "");
      brutos.push({
        prioridade: 1,
        item: {
          id,
          cliente_id: clienteId,
          os_id: osId,
          alocacao_id: o.alocacao_id ? String(o.alocacao_id) : metadata.alocacao_id ? String(metadata.alocacao_id) : null,
          tipo,
          descricao: o.descricao || tipo,
          prioridade: o.prioridade || "alta",
          status: String(o.status || "aberta"),
          created_at: o.created_at,
          updated_at: o.updated_at || o.created_at,
          origem: String(metadata.origem || metadata.source || "app_motorista"),
          severidade: o.severidade || null,
          protocolo: metadata.protocolo ? String(metadata.protocolo) : null,
          codigo_alocacao: metadata.codigo_alocacao ? String(metadata.codigo_alocacao) : null,
          prestador_nome: metadata.prestador_nome || metadata.motorista_nome ? String(metadata.prestador_nome || metadata.motorista_nome) : null,
          parada: metadata.parada_sequencia
            ? `Parada ${metadata.parada_sequencia}`
            : metadata.sequencia
              ? `Parada ${metadata.sequencia}`
              : metadata.destinatario
                ? String(metadata.destinatario)
                : null,
          parada_id: metadata.parada_id ? String(metadata.parada_id) : o.parada_id ? String(o.parada_id) : null,
          stop_id: metadata.stop_id ? String(metadata.stop_id) : o.stop_id ? String(o.stop_id) : null,
          motivo: metadata.motivo || metadata.categoria ? String(metadata.motivo || metadata.categoria) : tipo,
          foto_url: fotoUrl || null,
          photo_url: fotoUrl || null,
          audio_url: audioUrl || null,
          foto_devolucao_url: metadata.foto_devolucao_url ? String(metadata.foto_devolucao_url) : null,
          assinatura_url: metadata.assinatura_url ? String(metadata.assinatura_url) : null,
          metadata,
          evidencias: Array.isArray(o.evidencias) ? o.evidencias : [],
          fonte: "ocorrencias",
        },
      });
    }

    // 3) driver_incidents — fonte canônica de foto/áudio do App.
    try {
      const { data: incidents } = await supabase
        .from("driver_incidents")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(100);
      for (const o of ((incidents || []) as Record<string, unknown>[])) {
        const id = String(o.id || "");
        if (!id) continue;
        const categoria = String(o.category || "ocorrencia");
        const operationId = o.operation_id ? String(o.operation_id) : null;
        const stopId = o.stop_id ? String(o.stop_id) : null;
        const metadata: Record<string, unknown> = {
          origem: "app_motorista",
          source: "driver_incidents",
          table: "driver_incidents",
          categoria,
          motivo: categoria,
          category: categoria,
          alocacao_id: operationId,
          operation_id: operationId,
          stop_id: stopId,
          parada_id: stopId,
          driver_id: o.driver_id ? String(o.driver_id) : null,
          foto_url: o.photo_url || null,
          photo_url: o.photo_url || null,
          audio_url: o.audio_url || null,
        };
        brutos.push({
          prioridade: 2,
          item: {
            id,
            cliente_id: null,
            os_id: null,
            alocacao_id: operationId,
            tipo: categoria,
            descricao: String(o.description || categoria),
            prioridade: "alta",
            status: String(o.status || "aberto"),
            created_at: String(o.created_at || new Date().toISOString()),
            updated_at: String(o.updated_at || o.created_at || new Date().toISOString()),
            origem: "app_motorista",
            severidade: "alta",
            parada_id: stopId,
            stop_id: stopId,
            motivo: categoria,
            foto_url: o.photo_url ? String(o.photo_url) : null,
            photo_url: o.photo_url ? String(o.photo_url) : null,
            audio_url: o.audio_url ? String(o.audio_url) : null,
            metadata,
            evidencias: o.photo_url ? [String(o.photo_url)] : [],
            fonte: "driver_incidents",
          },
        });
      }
    } catch {
      // leitura resiliente
    }

    // 4) operation_timeline_events (incident_created) — cobre "Insucesso / Devolução"
    // gravado apenas na timeline pelo App.
    try {
      const { data: timeline } = await supabase
        .from("operation_timeline_events")
        .select("*")
        .eq("type", "incident_created")
        .order("created_at", { ascending: false })
        .limit(100);
      for (const o of ((timeline || []) as Record<string, unknown>[])) {
        const id = String(o.id || "");
        if (!id) continue;
        const metadataOriginal = (o.metadata && typeof o.metadata === "object" ? o.metadata : {}) as Record<string, unknown>;
        const titulo = String(o.title || "");
        const categoria =
          String(metadataOriginal.category || metadataOriginal.categoria || metadataOriginal.motivo || "") ||
          titulo.replace(/^Ocorrência Registrada:\s*/i, "").trim() ||
          "ocorrencia";
        const operationId = o.operation_id ? String(o.operation_id) : null;
        const paradaId = metadataOriginal.parada_id || metadataOriginal.stop_id || null;
        const fotoUrl = String(
          metadataOriginal.foto_url || metadataOriginal.photo_url || metadataOriginal.foto_devolucao_url || "",
        );
        const audioUrl = String(metadataOriginal.audio_url || "");
        const metadata: Record<string, unknown> = {
          ...metadataOriginal,
          origem: metadataOriginal.source || "app_motorista",
          source: metadataOriginal.source || "app_motorista",
          table: "operation_timeline_events",
          timeline_event_id: id,
          categoria,
          motivo: metadataOriginal.motivo || categoria,
          alocacao_id: metadataOriginal.alocacao_id || operationId,
          operation_id: operationId,
          parada_id: paradaId,
          stop_id: metadataOriginal.stop_id || paradaId,
          foto_url: fotoUrl || null,
          photo_url: fotoUrl || null,
          audio_url: audioUrl || null,
        };
        brutos.push({
          prioridade: 3,
          item: {
            id,
            cliente_id: null,
            os_id: metadataOriginal.ordem_servico_id ? String(metadataOriginal.ordem_servico_id) : metadataOriginal.os_id ? String(metadataOriginal.os_id) : null,
            alocacao_id: operationId,
            tipo: categoria,
            descricao: String(o.description || metadataOriginal.incident_description || metadataOriginal.motivo || categoria),
            prioridade: "alta",
            status: "aberto",
            created_at: String(o.created_at || o.event_time || new Date().toISOString()),
            updated_at: String(o.created_at || o.event_time || new Date().toISOString()),
            origem: String(metadataOriginal.source || "app_motorista"),
            severidade: "alta",
            codigo_alocacao: metadataOriginal.codigo_alocacao ? String(metadataOriginal.codigo_alocacao) : null,
            prestador_nome: metadataOriginal.motorista_nome ? String(metadataOriginal.motorista_nome) : null,
            parada: metadataOriginal.parada_sequencia ? `Parada ${metadataOriginal.parada_sequencia}` : null,
            parada_id: paradaId ? String(paradaId) : null,
            stop_id: paradaId ? String(paradaId) : null,
            motivo: String(metadataOriginal.motivo || categoria),
            foto_url: fotoUrl || null,
            photo_url: fotoUrl || null,
            audio_url: audioUrl || null,
            foto_devolucao_url: metadataOriginal.foto_devolucao_url ? String(metadataOriginal.foto_devolucao_url) : null,
            assinatura_url: metadataOriginal.assinatura_url ? String(metadataOriginal.assinatura_url) : null,
            metadata,
            evidencias: fotoUrl ? [fotoUrl] : [],
            fonte: "operation_timeline_events",
          },
        });
      }
    } catch {
      // leitura resiliente
    }

    // Resolve OS/cliente/alocação/prestador para todas as fontes.
    const osIds = [...new Set(brutos.map((b) => String(b.item.os_id || "")).filter(Boolean))];
    const clienteIds = [...new Set(brutos.map((b) => String(b.item.cliente_id || "")).filter(Boolean))];
    const alocIds = [...new Set(brutos.map((b) => String(b.item.alocacao_id || "")).filter(Boolean))];

    const [osMap, clienteMap, alocMap] = await Promise.all([
      (async () => {
        const m = new Map<string, string>();
        if (osIds.length === 0) return m;
        const { data: oss } = await supabase.from("ordens_servico").select("id, numero").in("id", osIds);
        for (const os of ((oss || []) as any[])) m.set(String(os.id), String(os.numero || ""));
        return m;
      })(),
      (async () => {
        const m = new Map<string, string>();
        if (clienteIds.length === 0) return m;
        const { data: cls } = await supabase
          .from("clientes")
          .select("id, nome_fantasia, razao_social")
          .in("id", clienteIds);
        for (const c of ((cls || []) as any[])) {
          m.set(String(c.id), String(c.nome_fantasia || c.razao_social || ""));
        }
        return m;
      })(),
      (async () => {
        const m = new Map<string, { codigo_alocacao?: string | null; ordem_servico_id?: string | null; cliente_id?: string | null; prestador_id?: string | null }>();
        if (alocIds.length === 0) return m;
        const { data: alocs } = await supabase
          .from("alocacoes_escala")
          .select("id, codigo_alocacao, ordem_servico_id, cliente_id, prestador_id")
          .in("id", alocIds);
        for (const a of ((alocs || []) as Record<string, unknown>[])) {
          m.set(String(a.id), {
            codigo_alocacao: a.codigo_alocacao ? String(a.codigo_alocacao) : null,
            ordem_servico_id: a.ordem_servico_id ? String(a.ordem_servico_id) : null,
            cliente_id: a.cliente_id ? String(a.cliente_id) : null,
            prestador_id: a.prestador_id ? String(a.prestador_id) : null,
          });
        }
        return m;
      })(),
    ]);

    const clienteIdsExtra = new Set<string>();
    const prestadorIdsExtra = new Set<string>();
    for (const b of brutos) {
      const aloc = b.item.alocacao_id ? alocMap.get(String(b.item.alocacao_id)) : null;
      if (aloc?.cliente_id) clienteIdsExtra.add(String(aloc.cliente_id));
      if (aloc?.prestador_id) prestadorIdsExtra.add(String(aloc.prestador_id));
    }
    const [clientesExtra, prestadoresExtra] = await Promise.all([
      clienteIdsExtra.size
        ? supabase.from("clientes").select("id, nome_fantasia, razao_social").in("id", [...clienteIdsExtra])
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
      prestadorIdsExtra.size
        ? supabase.from("prestadores").select("id, nome_completo").in("id", [...prestadorIdsExtra])
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ]);
    const clienteExtraMap = new Map<string, string>();
    for (const c of ((clientesExtra.data || []) as Record<string, unknown>[])) {
      clienteExtraMap.set(String(c.id), String(c.nome_fantasia || c.razao_social || ""));
    }
    const prestadorExtraMap = new Map<string, string>();
    for (const p of ((prestadoresExtra.data || []) as Record<string, unknown>[])) {
      prestadorExtraMap.set(String(p.id), String(p.nome_completo || ""));
    }

    const enriquecidos = brutos.map(({ prioridade, item }) => {
      const aloc = item.alocacao_id ? alocMap.get(String(item.alocacao_id)) : null;
      const osIdEfetivo = item.os_id || (aloc?.ordem_servico_id ? String(aloc.ordem_servico_id) : null);
      const clienteIdEfetivo = item.cliente_id || (aloc?.cliente_id ? String(aloc.cliente_id) : null);
      return {
        prioridade,
        item: {
          ...item,
          os_id: osIdEfetivo,
          cliente_id: clienteIdEfetivo,
          codigo_alocacao: item.codigo_alocacao || (aloc?.codigo_alocacao ? String(aloc.codigo_alocacao) : null),
          os_numero:
            item.os_numero ||
            (osIdEfetivo ? osMap.get(osIdEfetivo) || "" : "") ||
            String(item.metadata?.os_numero || item.metadata?.numero_os || ""),
          cliente_nome:
            item.cliente_nome ||
            (clienteIdEfetivo ? clienteMap.get(clienteIdEfetivo) || clienteExtraMap.get(clienteIdEfetivo) || "" : ""),
          prestador_nome:
            item.prestador_nome ||
            (aloc?.prestador_id ? prestadorExtraMap.get(String(aloc.prestador_id)) || null : null),
        } as OcorrenciaTMS,
      };
    });

    const filtroBusca = (filtros?.busca || "").trim().toLowerCase();
    const filtroTipo = filtros?.tipo && filtros.tipo !== "todos" ? filtros.tipo : "";
    const filtroStatus = filtros?.status && filtros.status !== "todos" ? filtros.status : "";

    for (const { prioridade, item } of enriquecidos.sort((a, b) => a.prioridade - b.prioridade)) {
      if (filtroStatus && item.status !== filtroStatus) continue;
      if (filtroTipo && item.tipo !== filtroTipo) continue;
      if (filtroBusca) {
        const alvo = [item.os_numero, item.descricao, item.tipo, item.cliente_nome, item.prestador_nome, item.codigo_alocacao, item.motivo]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!alvo.includes(filtroBusca)) continue;
      }
      // dedup por id e por conteúdo (alocação/parada/categoria/descrição)
      const alvoConteudo = `${item.alocacao_id || item.os_id || ""}|${item.parada_id || item.stop_id || item.parada || ""}|${String(item.motivo || item.tipo || "").toLowerCase()}|${String(item.descricao || "").toLowerCase()}`;
      if (mapa.has(item.id)) {
        const existente = mapa.get(item.id)!;
        if (!existente.foto_url && item.foto_url) existente.foto_url = item.foto_url;
        if (!existente.photo_url && item.photo_url) existente.photo_url = item.photo_url;
        if (!existente.audio_url && item.audio_url) existente.audio_url = item.audio_url;
        continue;
      }
      const duplicadoConteudo = Array.from(mapa.values()).some((existente) => {
        const chaveExistente = `${existente.alocacao_id || existente.os_id || ""}|${existente.parada_id || existente.stop_id || existente.parada || ""}|${String(existente.motivo || existente.tipo || "").toLowerCase()}|${String(existente.descricao || "").toLowerCase()}`;
        return chaveExistente === alvoConteudo;
      });
      if (duplicadoConteudo) {
        const existente = Array.from(mapa.values()).find((e) => {
          const chaveExistente = `${e.alocacao_id || e.os_id || ""}|${e.parada_id || e.stop_id || e.parada || ""}|${String(e.motivo || e.tipo || "").toLowerCase()}|${String(e.descricao || "").toLowerCase()}`;
          return chaveExistente === alvoConteudo;
        });
        if (existente) {
          if (!existente.foto_url && item.foto_url) existente.foto_url = item.foto_url;
          if (!existente.photo_url && item.photo_url) existente.photo_url = item.photo_url;
          if (!existente.audio_url && item.audio_url) existente.audio_url = item.audio_url;
        }
        continue;
      }
      mapa.set(item.id, item);
    }

    return Array.from(mapa.values()).sort((a, b) => {
      const da = new Date(a.created_at).getTime() || 0;
      const db = new Date(b.created_at).getTime() || 0;
      return db - da;
    });
  } catch (err) {
    console.warn("[OcorrenciaService] Exceção ao listar:", err);
    return [];
  }
}

export async function criarOcorrencia(
  dados: {
    tipo: string;
    descricao: string;
    prioridade?: string;
    os_id?: string;
    cliente_id?: string;
  }
): Promise<{ sucesso: boolean; id?: string; erro?: string }> {
  try {
    if (!dados.tipo || !dados.descricao) {
      return { sucesso: false, erro: "Tipo e descrição são obrigatórios" };
    }

    const { data, error } = await supabase
      .from("portal_ocorrencias")
      .insert([{
        tipo: dados.tipo,
        descricao: dados.descricao,
        prioridade: dados.prioridade || "media",
        os_id: dados.os_id || null,
        cliente_id: dados.cliente_id || null,
        status: "aberta",
      }])
      .select("id")
      .single();

    if (error) {
      return { sucesso: false, erro: error.message };
    }
    if (!data) {
      return { sucesso: false, erro: "Erro ao criar ocorrência" };
    }

    const ocorrenciaId = data.id;

    if (dados.os_id) {
      sincronizarAlocacaoPorOS(dados.os_id, "ocorrencia", dados.descricao).catch(() => {});
    }

    return { sucesso: true, id: ocorrenciaId };
  } catch (err: unknown) {
    return { sucesso: false, erro: err instanceof Error ? err.message : "Erro desconhecido" };
  }
}

export async function atualizarStatusOcorrencia(
  id: string,
  novoStatus: string,
  observacao?: string,
  original?: OcorrenciaTMS
): Promise<{ sucesso: boolean; erro?: string }> {
  try {
    const agora = new Date().toISOString();
    const { data: ocorrencia, error: buscaErr } = await supabase
      .from("portal_ocorrencias")
      .select("os_id, status")
      .eq("id", id)
      .maybeSingle();

    if (!buscaErr && ocorrencia) {
      const { error } = await supabase
        .from("portal_ocorrencias")
        .update({ status: novoStatus, updated_at: agora })
        .eq("id", id);

      if (error) return { sucesso: false, erro: error.message };

      if (ocorrencia.os_id && novoStatus === "resolvida") {
        const temAbertas = await verificarOcorrenciasAbertasPorOS(ocorrencia.os_id, id);
        if (!temAbertas) {
          sincronizarAlocacaoPorOS(ocorrencia.os_id, "concluida").catch(() => {});
        }
      }
      return { sucesso: true };
    }

    // Fallback: ocorrências operacionais/App (tabela ocorrencias).
    const { data: ocApp, error: errBuscaApp } = await supabase
      .from("ocorrencias")
      .select("os_id, status")
      .eq("id", id)
      .maybeSingle();
    if (!errBuscaApp && ocApp) {
      const { error: errUpdateApp } = await supabase
        .from("ocorrencias")
        .update({ status: novoStatus, updated_at: agora })
        .eq("id", id);
      if (errUpdateApp) return { sucesso: false, erro: errUpdateApp.message };
      if (ocApp.os_id && novoStatus === "resolvida") {
        const temAbertas = await verificarOcorrenciasAbertasPorOS(ocApp.os_id, id);
        if (!temAbertas) {
          sincronizarAlocacaoPorOS(ocApp.os_id, "concluida").catch(() => {});
        }
      }
      return { sucesso: true };
    }

    // Fonte driver_incidents (mesma id) — mantém foto/áudio/relato intactos.
    if (original?.fonte === "driver_incidents" || original?.fonte === "operation_timeline_events") {
      const payload = {
        os_id: original.os_id || null,
        alocacao_id: original.alocacao_id || null,
        tipo: original.tipo,
        descricao: original.descricao || original.tipo,
        status: novoStatus,
        prioridade: original.prioridade || "alta",
        severidade: original.severidade || "alta",
        visivel_cliente: false,
        evidencias: original.evidencias || [],
        metadata: {
          ...(original.metadata || {}),
          origem: original.origem || "app_motorista",
          tratativa_em: agora,
          tratativa_status: novoStatus,
          tratativa_observacao: observacao || null,
          relato_original_preservado: true,
          fonte_original: original.fonte,
          timeline_event_id: original.fonte === "operation_timeline_events" ? original.id : (original.metadata?.timeline_event_id ?? null),
        },
        created_at: original.created_at || agora,
        updated_at: agora,
      };
      const { error: insErr } = await supabase.from("ocorrencias").insert(payload);
      if (insErr) return { sucesso: false, erro: insErr.message };
      return { sucesso: true };
    }

    return { sucesso: false, erro: "Ocorrência não encontrada" };
  } catch (err: unknown) {
    return { sucesso: false, erro: err instanceof Error ? err.message : "Erro desconhecido" };
  }
}

async function verificarOcorrenciasAbertasPorOS(osId: string, excluirId?: string): Promise<boolean> {
  try {
    let query = supabase
      .from("portal_ocorrencias")
      .select("id", { count: "exact", head: true })
      .eq("os_id", osId)
      .in("status", ["aberta", "pendente", "em_analise"]);

    if (excluirId) {
      query = query.neq("id", excluirId);
    }

    const { count } = await query;
    return (count || 0) > 0;
  } catch {
    return false;
  }
}

async function sincronizarAlocacaoPorOS(
  osId: string,
  status: "ocorrencia" | "concluida",
  descricao?: string
): Promise<void> {
  try {
    const { data: alocacoes } = await supabase
      .from("alocacoes_escala")
      .select("id, status")
      .eq("ordem_servico_id", osId)
      .not("status", "in", '("concluida","cancelada")');

    if (!alocacoes || alocacoes.length === 0) return;

    for (const aloc of alocacoes) {
      if (status === "ocorrencia") {
        await supabase
          .from("alocacoes_escala")
          .update({
            status: "ocorrencia",
            ocorrencias_descricao: descricao || "",
            updated_at: new Date().toISOString(),
          })
          .eq("id", aloc.id);
      } else if (status === "concluida" && aloc.status === "ocorrencia") {
        await supabase
          .from("alocacoes_escala")
          .update({
            status: "concluida",
            finalizada: true,
            updated_at: new Date().toISOString(),
          })
          .eq("id", aloc.id);
      }
    }
  } catch (err) {
    console.warn("[OcorrenciaService] Erro ao sincronizar alocação:", err);
  }
}
