// ============================================================
// EDGE FUNCTION — WHATSAPP DE RASTREIO OFICIAL (Conexão Express)
//
// Envia as mensagens oficiais de rastreio (estilo Mercado Livre) ao
// destinatário de uma parada da OS, via Evolution API.
//
// Marcos suportados:
//   saiu_para_entrega | chegou_no_local | entrega_concluida | teste
//
// Segredos (Supabase > Settings > Edge Functions > Secrets):
//   EVOLUTION_API_URL      (ex.: https://evolution.suaempresa.com)
//   EVOLUTION_API_KEY      (apikey global da Evolution)
//   EVOLUTION_INSTANCE     (nome da instância conectada)
//
// Fallback: tabela public.whatsapp_instancias (server_url/api_key/status).
//
// Deduplicação: usa public.communication_events (os_id + evento + publico
// = destinatario + status_envio = enviado). Envio "teste" nunca deduplica.
// ============================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

type Marco = "saiu_para_entrega" | "chegou_no_local" | "entrega_concluida" | "teste";

interface Body {
  os_id?: string | null;
  alocacao_id?: string | null;
  marco?: Marco;
  telefone?: string | null;
  numero_os?: string | null;
  destino?: string | null;
  janela?: string | null;
  recebedor?: string | null;
  hora?: string | null;
  link_rastreio?: string | null;
  mensagem?: string | null;
  forcar?: boolean;
}

interface EvolutionConfig {
  url: string;
  apiKey: string;
  instance: string;
  origem: string;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function limpar(valor: unknown): string {
  return String(valor ?? "").trim();
}

/** Normaliza para o padrão Evolution/WhatsApp: apenas dígitos com DDI 55. */
export function normalizarTelefoneWhatsApp(raw: unknown): string {
  let d = limpar(raw).replace(/\D/g, "");
  if (!d) return "";
  d = d.replace(/^0+/, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d;
  return d;
}

function telValido(numero: string): boolean {
  return numero.startsWith("55") && (numero.length === 12 || numero.length === 13);
}

function horaSaoPaulo(iso?: string | null): string {
  const d = iso ? new Date(iso) : new Date();
  const base = Number.isNaN(d.getTime()) ? new Date() : d;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(base);
}

export function montarMensagemRastreio(marco: Marco, body: Body): string {
  const numero = limpar(body.numero_os) || "—";
  if (marco === "saiu_para_entrega") {
    const destino = limpar(body.destino);
    const janela = limpar(body.janela);
    const link = limpar(body.link_rastreio);
    const linhas = [
      `🚚 *Conexão Express — Atualização do seu pedido (${numero})*`,
      `Sua encomenda${destino ? ` com destino a *${destino}*` : ""} saiu para entrega!`,
    ];
    if (janela) linhas.push(`⏰ Previsão de chegada: até às ${janela}`);
    if (link) linhas.push(`📍 Acompanhe ao vivo: ${link}`);
    return linhas.join("\n");
  }
  if (marco === "chegou_no_local") {
    return [
      `📍 *Conexão Express — Chegamos no endereço (${numero})*`,
      "Nosso parceiro logístico acabou de chegar no local para realizar o atendimento.",
    ].join("\n");
  }
  if (marco === "entrega_concluida") {
    const recebedor = limpar(body.recebedor);
    const hora = limpar(body.hora) || horaSaoPaulo();
    return [
      `✅ *Conexão Express — Entrega concluída (${numero})*`,
      `Sua encomenda foi entregue com sucesso${recebedor ? ` para *${recebedor}*` : ""} às ${hora}.`,
    ].join("\n");
  }
  return [
    `🧪 *Conexão Express — Teste de rastreio (${numero})*`,
    "Esta é uma mensagem de teste do rastreio automático. Se você recebeu, o WhatsApp está configurado corretamente.",
  ].join("\n");
}

async function resolverEvolution(
  supabase: SupabaseClient<any, "public", any>,
): Promise<EvolutionConfig | { erro: string }> {
  const url = (Deno.env.get("EVOLUTION_API_URL") || "").trim();
  const apiKey = (Deno.env.get("EVOLUTION_API_KEY") || "").trim();
  const instance = (Deno.env.get("EVOLUTION_INSTANCE") || Deno.env.get("EVOLUTION_API_INSTANCE") || "").trim();
  if (url && apiKey && instance) {
    return { url: url.replace(/\/+$/, ""), apiKey, instance, origem: "secret" };
  }

  const { data, error } = await supabase
    .from("whatsapp_instancias")
    .select("id,nome,server_url,api_key,status")
    .not("api_key", "is", null)
    .order("atualizado_em", { ascending: false })
    .limit(10);

  if (error) return { erro: `Falha ao ler whatsapp_instancias: ${error.message}` };
  const rows = (data || []) as Array<{ nome: string; server_url: string | null; api_key: string | null; status: string | null }>;
  if (rows.length === 0) return { erro: "Evolution API não configurada (secrets ausentes e whatsapp_instancias vazia)." };

  const conectada = rows.find((r) =>
    ["connected", "conectado", "open", "online"].includes(String(r.status || "").toLowerCase())
  );
  const escolhida = conectada || rows.find((r) => r.server_url && r.api_key);
  if (!escolhida?.server_url || !escolhida?.api_key) {
    return { erro: "Nenhuma instância Evolution ativa (server_url/api_key)." };
  }
  return {
    url: escolhida.server_url.replace(/\/+$/, ""),
    apiKey: escolhida.api_key,
    instance: escolhida.nome,
    origem: "whatsapp_instancias",
  };
}

async function enviarEvolution(
  cfg: EvolutionConfig,
  numero: string,
  texto: string,
): Promise<{ ok: boolean; messageId?: string; erro?: string; status?: number }> {
  const endpoint = `${cfg.url}/message/sendText/${encodeURIComponent(cfg.instance)}`;
  const tentativas: Array<Record<string, unknown>> = [
    { number: numero, text: texto },
    { number: numero, textMessage: { text: texto } },
  ];

  let ultimoErro = "";
  for (const payload of tentativas) {
    try {
      const resp = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: cfg.apiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      const raw = await resp.text();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = raw ? JSON.parse(raw) : {};
      } catch {
        parsed = {};
      }
      if (resp.ok) {
        const key = parsed["key"] as Record<string, unknown> | undefined;
        const messageId = limpar(key?.["id"]) || limpar(parsed["messageId"]) || undefined;
        return { ok: true, messageId, status: resp.status };
      }
      ultimoErro = limpar(parsed["message"]) || `HTTP ${resp.status}`;
      // 4xx de validação de payload → tenta o próximo formato; outros erros encerram.
      if (resp.status !== 400 && resp.status !== 422) {
        return { ok: false, erro: ultimoErro, status: resp.status };
      }
    } catch (err) {
      ultimoErro = err instanceof Error ? err.message : "Erro de conexão com a Evolution API";
    }
  }
  return { ok: false, erro: ultimoErro || "Falha no envio pela Evolution API" };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return json({ ok: false, error: "JSON inválido" }, 400);
  }

  const marco = (body.marco || "teste") as Marco;
  if (!["saiu_para_entrega", "chegou_no_local", "entrega_concluida", "teste"].includes(marco)) {
    return json({ ok: false, error: "Marco inválido" }, 400);
  }

  const numero = normalizarTelefoneWhatsApp(body.telefone);
  if (!telValido(numero)) {
    return json({ ok: false, status: "falhou", motivo: "Telefone de WhatsApp inválido ou ausente." }, 422);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  const osId = limpar(body.os_id) || null;
  const evento = `rastreio_${marco}`;

  // Deduplicação por marco (nunca para o teste forçado).
  if (!body.forcar && marco !== "teste" && osId) {
    const { data: jaEnviado } = await supabase
      .from("communication_events")
      .select("id,sent_at,created_at")
      .eq("os_id", osId)
      .eq("evento", evento)
      .eq("publico", "destinatario")
      .eq("status_envio", "enviado")
      .order("created_at", { ascending: false })
      .limit(1);
    if (jaEnviado && jaEnviado.length > 0) {
      return json({
        ok: true,
        status: "ignorado",
        motivo: "Rastreio já enviado para este marco.",
        sent_at: jaEnviado[0].sent_at || jaEnviado[0].created_at,
      });
    }
  }

  const mensagem = limpar(body.mensagem) || montarMensagemRastreio(marco, body);

  const cfg = await resolverEvolution(supabase);
  if ("erro" in cfg) {
    await supabase.from("communication_events").insert({
      os_id: osId,
      alocacao_id: limpar(body.alocacao_id) || null,
      evento,
      publico: "destinatario",
      canal: "whatsapp",
      status_envio: "falhou",
      mensagem,
      destinatario_contato: numero,
      erro: cfg.erro,
      payload: { marco, origem: "edge:whatsapp-rastreio" },
    });
    return json({ ok: false, status: "falhou", motivo: cfg.erro }, 503);
  }

  const envio = await enviarEvolution(cfg, numero, mensagem);
  const sentAt = new Date().toISOString();

  await supabase.from("communication_events").insert({
    os_id: osId,
    alocacao_id: limpar(body.alocacao_id) || null,
    evento,
    publico: "destinatario",
    canal: "whatsapp",
    status_envio: envio.ok ? "enviado" : "falhou",
    mensagem,
    destinatario_contato: numero,
    erro: envio.ok ? null : (envio.erro || "Falha no envio"),
    sent_at: envio.ok ? sentAt : null,
    payload: {
      marco,
      origem: `edge:whatsapp-rastreio:${cfg.origem}`,
      instancia: cfg.instance,
      provider_message_id: envio.messageId || null,
    },
  });

  if (!envio.ok) {
    return json({ ok: false, status: "falhou", motivo: envio.erro || "Falha no envio" }, 502);
  }

  return json({
    ok: true,
    status: "enviado",
    sent_at: sentAt,
    hora: horaSaoPaulo(sentAt),
    telefone: numero,
    message_id: envio.messageId || null,
    instancia: cfg.instance,
  });
});
