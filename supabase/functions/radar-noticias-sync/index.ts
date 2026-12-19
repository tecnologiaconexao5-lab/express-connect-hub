// ============================================================================
// Edge Function: radar-noticias-sync (SETOR 8)
// ----------------------------------------------------------------------------
// Sincroniza notícias/utilidades reais para public.radar_noticias.
// Fontes integradas:
//   - Rodízio Municipal de SP: regra oficial determinística CET-SP
//   - Feriados: BrasilAPI (https://brasilapi.com.br/api/feriados/v1/<ANO>)
// Fontes sem API/feed público gratuito estável ficam aguardando_integracao,
// sem dados fictícios.
//
// Somente em disco: NÃO deployar sem autorização.
// ============================================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  FONTE_BRASILAPI,
  FONTE_CET_SP,
  STATUS_AGUARDANDO_INTEGRACAO,
  aplicarUpsertLogico,
  dataSpIso,
  feriadosMunicipaisSpFixos,
  feriadosNacionaisComputados,
  gerarNoticiaFeriado,
  gerarNoticiaRodizio,
  normalizarFeriadosBrasilApi,
  type Feriado,
  type NoticiaRadarInsert,
  type StatusCategoriaSync,
  urlFeriadosBrasilApi,
} from "./logic.ts";

const TIMEOUT_MS = 12000;
const USER_AGENT = "ConexaoExpress-RadarNoticias/1.0";

function corsHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  };
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(),
  });
}

async function fetchComTimeout(url: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function buscarFeriadosBrasilApi(
  ano: number,
): Promise<{ ok: boolean; feriados: Feriado[]; erro?: string }> {
  const url = urlFeriadosBrasilApi(ano);
  try {
    const resp = await fetchComTimeout(url);
    if (!resp.ok) {
      return { ok: false, feriados: [], erro: `HTTP ${resp.status}` };
    }
    const data = await resp.json();
    const feriados = normalizarFeriadosBrasilApi(data);
    if (feriados.length === 0) {
      return { ok: false, feriados: [], erro: "resposta vazia/invalida" };
    }
    return { ok: true, feriados };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, feriados: [], erro: msg.slice(0, 180) };
  }
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders() });
  }
  if (req.method !== "GET" && req.method !== "POST") {
    return json(405, { ok: false, erro: "METODO_NAO_PERMITIDO" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) {
    return json(500, {
      ok: false,
      erro: "SUPABASE_URL/SERVICE_ROLE_KEY ausentes no runtime",
    });
  }

  const agora = new Date();
  const dataSp = dataSpIso(agora);
  const ano = Number(dataSp.slice(0, 4));

  const categorias: Record<string, StatusCategoriaSync> = {
    rodizio: {
      status: "sem_publicacao",
      fonte_nome: FONTE_CET_SP.nome,
      fonte_url: FONTE_CET_SP.url,
    },
    feriado: {
      status: "sem_publicacao",
      fonte_nome: FONTE_BRASILAPI.nome,
      fonte_url: urlFeriadosBrasilApi(ano),
    },
    ...STATUS_AGUARDANDO_INTEGRACAO,
  };

  const feriadosApi = await buscarFeriadosBrasilApi(ano);
  const feriadosSeguranca = [
    ...feriadosNacionaisComputados(ano),
    ...feriadosMunicipaisSpFixos(ano),
  ];
  // Se a BrasilAPI responder, usa a lista oficial retornada + municipais SP.
  // Se falhar, usa o calendário civil determinístico local como salvaguarda
  // para não publicar rodízio incorreto em feriado, e marca feriados como
  // aguardando_integracao (não inventa notícia de feriado).
  const feriadosParaRodizio: Feriado[] = feriadosApi.ok
    ? [...feriadosApi.feriados, ...feriadosMunicipaisSpFixos(ano)]
    : feriadosSeguranca;

  const noticias: NoticiaRadarInsert[] = [];

  // 1) Rodízio SP (regra determinística oficial)
  try {
    const noticiaRodizio = await gerarNoticiaRodizio(agora, feriadosParaRodizio);
    noticias.push(noticiaRodizio);
    categorias.rodizio = {
      status: "ativo",
      fonte_nome: FONTE_CET_SP.nome,
      fonte_url: FONTE_CET_SP.url,
      detalhe: feriadosApi.ok
        ? "Regra determinística CET-SP + feriados BrasilAPI"
        : "Regra determinística CET-SP + calendário civil local (BrasilAPI indisponível)",
    };
  } catch (err) {
    categorias.rodizio = {
      status: "aguardando_integracao",
      fonte_nome: FONTE_CET_SP.nome,
      fonte_url: FONTE_CET_SP.url,
      detalhe: `Falha ao gerar rodízio: ${
        (err instanceof Error ? err.message : String(err)).slice(0, 160)
      }`,
    };
  }

  // 2) Feriados nacionais/municipais — somente com resposta real da BrasilAPI
  if (feriadosApi.ok) {
    const feriadoHoje = feriadosParaRodizio.find((f) => f.date === dataSp) || null;
    if (feriadoHoje) {
      const n = await gerarNoticiaFeriado(agora, [feriadoHoje]);
      if (n) noticias.push(n);
      categorias.feriado = {
        status: "ativo",
        fonte_nome: FONTE_BRASILAPI.nome,
        fonte_url: urlFeriadosBrasilApi(ano),
        detalhe: "Feriado de hoje retornado pela BrasilAPI",
      };
    } else {
      categorias.feriado = {
        status: "sem_publicacao",
        fonte_nome: FONTE_BRASILAPI.nome,
        fonte_url: urlFeriadosBrasilApi(ano),
        detalhe: "Sem feriado na data atual (lista oficial consultada)",
      };
    }
  } else {
    categorias.feriado = {
      status: "aguardando_integracao",
      fonte_nome: FONTE_BRASILAPI.nome,
      fonte_url: urlFeriadosBrasilApi(ano),
      detalhe: `BrasilAPI indisponível agora: ${feriadosApi.erro || "erro"}`,
    };
  }

  // 3) Persistência idempotente via upsert onConflict: 'hash_dedup'
  let upsertOk = true;
  let upsertErro: string | null = null;
  let totalBanco: number | null = null;

  try {
    const sb = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    if (noticias.length > 0) {
      // Deduplicação lógica interna (mesmo hash não é enviado 2x no lote).
      const loteUnico = aplicarUpsertLogico([], noticias);
      const { error } = await sb
        .from("radar_noticias")
        .upsert(loteUnico, { onConflict: "hash_dedup", ignoreDuplicates: false });
      if (error) throw new Error(error.message || "erro no upsert");
    }

    const { count, error: countErr } = await sb
      .from("radar_noticias")
      .select("id", { count: "exact", head: true })
      .eq("ativo", true);
    if (!countErr) totalBanco = count ?? 0;
  } catch (err) {
    upsertOk = false;
    upsertErro = (err instanceof Error ? err.message : String(err)).slice(0, 200);
  }

  return json(upsertOk ? 200 : 500, {
    ok: upsertOk,
    executed_at: agora.toISOString(),
    data_sp: dataSp,
    categorias,
    noticias_geradas: noticias.map((n) => ({
      categoria: n.categoria,
      titulo: n.titulo,
      fonte_nome: n.fonte_nome,
      fonte_url: n.fonte_url,
      hash_dedup: n.hash_dedup,
      publicado_em: n.publicado_em,
      valido_ate: n.valido_ate,
    })),
    upsert: {
      ok: upsertOk,
      erro: upsertErro,
      total_ativos_banco: totalBanco,
    },
  });
});
