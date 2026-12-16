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
      mapa.set(id, {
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

    // Resolve OS/cliente para as ocorrências do App.
    const osIds = [...new Set(linhasApp.map((o) => String(o.os_id || "")).filter(Boolean))];
    const clienteIds = [...new Set(linhasApp.map((o) => String(o.cliente_id || "")).filter(Boolean))];
    const [osMap, clienteMap] = await Promise.all([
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
    ]);

    for (const o of linhasApp) {
      const id = String(o.id || "");
      if (!id || mapa.has(id)) continue;
      const metadata = (o.metadata && typeof o.metadata === "object" ? o.metadata : {}) as Record<string, unknown>;
      const status = String(o.status || "aberta");
      if (filtros?.status && filtros.status !== "todos" && status !== filtros.status) continue;
      const tipo = String(o.tipo || "ocorrencia");
      const osId = o.os_id ? String(o.os_id) : null;
      const clienteId = o.cliente_id ? String(o.cliente_id) : null;
      mapa.set(id, {
        id,
        cliente_id: clienteId,
        os_id: osId,
        tipo,
        descricao: o.descricao || tipo,
        prioridade: o.prioridade || "alta",
        status,
        created_at: o.created_at,
        updated_at: o.updated_at || o.created_at,
        cliente_nome: clienteId ? clienteMap.get(clienteId) || "" : "",
        os_numero:
          (osId ? osMap.get(osId) : "") ||
          String(metadata.os_numero || metadata.numero_os || ""),
        origem: String(metadata.origem || metadata.source || "app_motorista"),
        severidade: o.severidade || null,
        protocolo: metadata.protocolo ? String(metadata.protocolo) : null,
      });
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
  } catch (err: any) {
    return { sucesso: false, erro: err.message || "Erro desconhecido" };
  }
}

export async function atualizarStatusOcorrencia(
  id: string,
  novoStatus: string,
  observacao?: string
): Promise<{ sucesso: boolean; erro?: string }> {
  try {
    const { data: ocorrencia, error: buscaErr } = await supabase
      .from("portal_ocorrencias")
      .select("os_id, status")
      .eq("id", id)
      .maybeSingle();

    if (!buscaErr && ocorrencia) {
      const { error } = await supabase
        .from("portal_ocorrencias")
        .update({ status: novoStatus, updated_at: new Date().toISOString() })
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
    if (errBuscaApp || !ocApp) {
      return { sucesso: false, erro: "Ocorrência não encontrada" };
    }
    const { error: errUpdateApp } = await supabase
      .from("ocorrencias")
      .update({ status: novoStatus, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (errUpdateApp) return { sucesso: false, erro: errUpdateApp.message };
    if (ocApp.os_id && novoStatus === "resolvida") {
      const temAbertas = await verificarOcorrenciasAbertasPorOS(ocApp.os_id, id);
      if (!temAbertas) {
        sincronizarAlocacaoPorOS(ocApp.os_id, "concluida").catch(() => {});
      }
    }
    return { sucesso: true };
  } catch (err: any) {
    return { sucesso: false, erro: err.message || "Erro desconhecido" };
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
