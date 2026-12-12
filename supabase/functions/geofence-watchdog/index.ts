// ============================================================
// EDGE FUNCTION — GEOFENCE WATCHDOG (Conexão Express)
//
// 1) Executa public.f_executar_watchdogs_geofence() (gps_ausente,
//    desvio_rota, atraso_sla, parada_prolongada) — ledger operacao_alertas.
// 2) Dispara os envios pendentes de whatsapp-rastreio (communication_events
//    status_envio = 'pendente', evento LIKE 'rastreio_%').
// 3) Dispara best-effort o enviar-push (drena push_notificacoes_fila).
//
// Invocável por Cron externo (Authorization: Bearer <SERVICE_ROLE_KEY>) ou
// por chamada autenticada da Torre (heartbeat/botão "Verificar Alertas Agora").
// ============================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-internal-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function limpar(v: unknown): string {
  return String(v ?? "").trim();
}

interface PendenteRow {
  id: string;
  os_id: string | null;
  alocacao_id: string | null;
  prestador_id: string | null;
  evento: string;
  mensagem: string | null;
  destinatario_contato: string | null;
  payload: Record<string, unknown> | null;
}

async function chamarWhatsappRastreio(
  url: string,
  serviceKey: string,
  row: PendenteRow,
): Promise<{ ok: boolean; status: string; motivo?: string }> {
  const marco = limpar(row.evento).replace(/^rastreio_/, "");
  const payload = row.payload || {};
  const body = {
    os_id: row.os_id,
    alocacao_id: row.alocacao_id,
    parada_id: limpar(payload["parada_id"]) || null,
    marco,
    telefone: row.destinatario_contato,
    numero_os: limpar(payload["numero_os"]) || null,
    destino: limpar(payload["destino"]) || null,
    janela: limpar(payload["janela"]) || null,
    link_rastreio: limpar(payload["link_rastreio"]) || null,
    mensagem: row.mensagem,
    forcar: false,
  };

  try {
    const resp = await fetch(`${url}/functions/v1/whatsapp-rastreio`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${serviceKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const raw = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }
    const status = limpar(parsed["status"]) || (resp.ok ? "enviado" : "falhou");
    const ok = Boolean(parsed["ok"]) || status === "ignorado";
    return { ok, status, motivo: limpar(parsed["motivo"]) || (ok ? undefined : `HTTP ${resp.status}`) };
  } catch (err) {
    return { ok: false, status: "falhou", motivo: err instanceof Error ? err.message : "Falha de rede" };
  }
}

async function processarFilaWhatsApp(
  supabase: SupabaseClient,
  url: string,
  serviceKey: string,
): Promise<{ processados: number; enviados: number; ignorados: number; falhas: number }> {
  const desde = new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString();
  const { data, error } = await supabase
    .from("communication_events")
    .select("id, os_id, alocacao_id, prestador_id, evento, mensagem, destinatario_contato, payload")
    .eq("status_envio", "pendente")
    .like("evento", "rastreio_%")
    .gte("created_at", desde)
    .order("created_at", { ascending: true })
    .limit(20);

  if (error) {
    return { processados: 0, enviados: 0, ignorados: 0, falhas: 0 };
  }

  const rows = (data || []) as PendenteRow[];
  let enviados = 0;
  let ignorados = 0;
  let falhas = 0;

  for (const row of rows) {
    if (!limpar(row.destinatario_contato)) {
      await supabase
        .from("communication_events")
        .update({ status_envio: "falhou", erro: "Telefone de WhatsApp ausente." })
        .eq("id", row.id);
      falhas++;
      continue;
    }

    const res = await chamarWhatsappRastreio(url, serviceKey, row);
    if (res.ok && res.status === "ignorado") {
      ignorados++;
      await supabase
        .from("communication_events")
        .update({
          status_envio: "enviado",
          sent_at: new Date().toISOString(),
          erro: null,
        })
        .eq("id", row.id);
    } else if (res.ok) {
      enviados++;
      await supabase
        .from("communication_events")
        .update({
          status_envio: "enviado",
          sent_at: new Date().toISOString(),
          erro: null,
        })
        .eq("id", row.id);
    } else {
      falhas++;
      await supabase
        .from("communication_events")
        .update({ status_envio: "falhou", erro: res.motivo || "Falha no envio" })
        .eq("id", row.id);
    }
  }

  return { processados: rows.length, enviados, ignorados, falhas };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const internalToken = Deno.env.get("TMS_EDGE_INTERNAL_TOKEN") || "";
  const authHeader = req.headers.get("authorization") || "";
  const tokenHeader = req.headers.get("x-internal-token") || "";

  if (!authHeader && !(internalToken && tokenHeader === internalToken)) {
    return json({ ok: false, error: "Não autenticado." }, 401);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  try {
    const { data: watchdog, error: watchdogError } = await supabase.rpc(
      "f_executar_watchdogs_geofence",
    );
    if (watchdogError) {
      return json({ ok: false, error: watchdogError.message }, 500);
    }

    const whatsapp = await processarFilaWhatsApp(supabase, supabaseUrl, serviceKey);

    // Drena a fila de push (best-effort). Nunca falha a resposta.
    let push: { ok: boolean; detalhe?: string } = { ok: false };
    try {
      const resp = await fetch(`${supabaseUrl}/functions/v1/enviar-push`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${serviceKey}` },
        body: JSON.stringify({}),
        signal: AbortSignal.timeout(20000),
      });
      push = { ok: resp.ok, detalhe: `HTTP ${resp.status}` };
    } catch (err) {
      push = { ok: false, detalhe: err instanceof Error ? err.message : "falha ao invocar enviar-push" };
    }

    return json({ ok: true, watchdog, whatsapp, push });
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : "Falha no watchdog de geofencing." },
      500,
    );
  }
});
