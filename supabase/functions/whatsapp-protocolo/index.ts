// ============================================================
// EDGE FUNCTION — WHATSAPP PROTOCOLO DE ENTREGA (Conexão Express)
//
// Envia o PDF oficial "Protocolo de Entrega de Mercadorias" (e a
// mensagem de acompanhamento) ao cliente via Evolution API
// (/message/sendMedia/<instancia>).
//
// Descoberta da Evolution API (mesma ordem do whatsapp-rastreio):
//   1. Secrets da Edge: EVOLUTION_API_URL / EVOLUTION_API_KEY / EVOLUTION_INSTANCE
//      (aliases EVOLUTION_SERVER_URL, EVOLUTION_API_INSTANCE, VITE_EVOLUTION_*)
//   2. whatsapp_instancias
//   3. integracoes_config
//   4. comunicacao_instancias
//   5. recrutamento_whatsapp_config
//
// Body: { telefone, mensagem?, pdf_url?, pdf_base64?, filename?, os_id? }
// Retorna ok=true/status="enviado" SOMENTE quando a Evolution confirma o envio.
// ============================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

interface Body {
  telefone?: string | null;
  mensagem?: string | null;
  pdf_url?: string | null;
  pdf_base64?: string | null;
  filename?: string | null;
  os_id?: string | null;
}

interface EvolutionConfig {
  url: string;
  apiKey: string;
  instance: string;
  origem: string;
  status?: string | null;
}

interface Candidato {
  nome: string;
  url: string | null;
  apiKey: string | null;
  status: string | null;
  origem: string;
}

const STATUS_CONECTADO = new Set(["open", "conectado", "connected", "online", "ativo", "active"]);
const PRIORIDADE_ORIGEM: Record<string, number> = {
  secret: 0,
  whatsapp_instancias: 1,
  integracoes_config: 2,
  comunicacao_instancias: 3,
  recrutamento_whatsapp_config: 4,
};

const MAX_PDF_BYTES = 10 * 1024 * 1024;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function falha(
  motivo: string,
  statusHttp: number,
  detalhe?: string | null,
  instancia?: string | null,
): Response {
  return json({
    ok: false,
    status: "falhou",
    motivo,
    instancia: instancia ?? null,
    status_http: statusHttp,
    detalhe: detalhe ?? motivo,
  }, statusHttp);
}

function limpar(valor: unknown): string {
  return String(valor ?? "").trim();
}

function extrairBearer(req: Request): string {
  const authorization = req.headers.get("Authorization") || req.headers.get("authorization") || "";
  if (!authorization.toLowerCase().startsWith("bearer ")) return "";
  return authorization.slice(7).trim();
}

const PAPEIS_NAO_STAFF = new Set(["cliente", "prestador", "motorista"]);

/**
 * Exige JWT válido de usuário STAFF do TMS (mesma regra de f_app_is_staff():
 * tenant_usuarios ativo e papel fora de cliente/prestador/motorista).
 */
async function validarStaff(
  supabase: SupabaseClient<any, "public", any>,
  req: Request,
): Promise<{ ok: boolean; userId?: string; erro?: string; httpStatus?: number }> {
  const token = extrairBearer(req);
  if (!token) return { ok: false, erro: "Sessão não autenticada.", httpStatus: 401 };

  let user: { id: string; app_metadata?: Record<string, unknown> } | null = null;
  try {
    const { data, error } = await supabase.auth.getUser(token);
    if (!error && data?.user) user = data.user as { id: string; app_metadata?: Record<string, unknown> };
  } catch (_e) {
    user = null;
  }
  if (!user) return { ok: false, erro: "Sessão inválida ou expirada.", httpStatus: 401 };

  const { data: memberships, error: membershipError } = await supabase
    .from("tenant_usuarios")
    .select("papel, status")
    .eq("user_id", user.id)
    .eq("status", "ativo");
  if (membershipError) {
    return { ok: false, erro: "Falha ao validar permissões.", httpStatus: 500 };
  }
  const staff = (memberships || []).some(
    (row: Record<string, unknown>) => !PAPEIS_NAO_STAFF.has(limpar(row.papel).toLowerCase()),
  );
  if (staff) return { ok: true, userId: user.id };

  const papelMeta = limpar(user.app_metadata?.papel ?? user.app_metadata?.role).toLowerCase();
  if (papelMeta === "super_admin" || papelMeta === "admin_master") {
    return { ok: true, userId: user.id };
  }
  return { ok: false, erro: "Usuário sem permissão de staff para enviar protocolos.", httpStatus: 403 };
}

function primeiro(...valores: Array<string | null | undefined>): string {
  for (const v of valores) {
    const t = limpar(v);
    if (t) return t;
  }
  return "";
}

function normalizarUrl(valor: unknown): string {
  return limpar(valor).replace(/\/+$/, "");
}

function statusConectado(status: unknown): boolean {
  return STATUS_CONECTADO.has(limpar(status).toLowerCase());
}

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

async function coletarCandidatos(supabase: SupabaseClient<any, "public", any>): Promise<Candidato[]> {
  const candidatos: Candidato[] = [];

  const envUrl = primeiro(
    Deno.env.get("EVOLUTION_API_URL"),
    Deno.env.get("EVOLUTION_SERVER_URL"),
    Deno.env.get("VITE_EVOLUTION_API_URL"),
    Deno.env.get("VITE_EVOLUTION_SERVER_URL"),
  );
  const envKey = primeiro(Deno.env.get("EVOLUTION_API_KEY"), Deno.env.get("VITE_EVOLUTION_API_KEY"));
  const envInst = primeiro(
    Deno.env.get("EVOLUTION_INSTANCE"),
    Deno.env.get("EVOLUTION_API_INSTANCE"),
    Deno.env.get("VITE_EVOLUTION_INSTANCE"),
    Deno.env.get("VITE_EVOLUTION_INSTANCE_NAME"),
  );
  if (envUrl || envKey || envInst) {
    candidatos.push({ nome: envInst, url: envUrl || null, apiKey: envKey || null, status: null, origem: "secret" });
  }

  try {
    const { data } = await supabase
      .from("whatsapp_instancias")
      .select("nome,server_url,api_key,status")
      .order("atualizado_em", { ascending: false })
      .limit(50);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      candidatos.push({
        nome: limpar(r.nome),
        url: limpar(r.server_url) || null,
        apiKey: limpar(r.api_key) || null,
        status: limpar(r.status) || null,
        origem: "whatsapp_instancias",
      });
    }
  } catch (_e) { /* segue */ }

  try {
    const { data } = await supabase
      .from("integracoes_config")
      .select("tipo,nome,base_url,api_key,status,ativo")
      .or("tipo.ilike.%evolution%,nome.ilike.%evolution%")
      .limit(20);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      if (r.ativo === false) continue;
      candidatos.push({
        nome: limpar(r.nome),
        url: limpar(r.base_url) || null,
        apiKey: limpar(r.api_key) || null,
        status: limpar(r.status) || null,
        origem: "integracoes_config",
      });
    }
  } catch (_e) { /* segue */ }

  try {
    const { data } = await supabase
      .from("comunicacao_instancias")
      .select("nome_exibicao,instance_key,api_url,api_token,status,provedor")
      .ilike("provedor", "%evolution%")
      .limit(50);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      candidatos.push({
        nome: limpar(r.instance_key) || limpar(r.nome_exibicao),
        url: limpar(r.api_url) || null,
        apiKey: limpar(r.api_token) || null,
        status: limpar(r.status) || null,
        origem: "comunicacao_instancias",
      });
    }
  } catch (_e) { /* segue */ }

  try {
    const { data } = await supabase
      .from("recrutamento_whatsapp_config")
      .select("evolution_api_url,instance_name,status")
      .limit(10);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      const nome = limpar(r.instance_name);
      if (!nome) continue;
      candidatos.push({
        nome,
        url: limpar(r.evolution_api_url) || null,
        apiKey: null,
        status: limpar(r.status) || null,
        origem: "recrutamento_whatsapp_config",
      });
    }
  } catch (_e) { /* segue */ }

  return candidatos;
}

function escolherCfg(candidatos: Candidato[]): EvolutionConfig | null {
  const usaveis = candidatos.filter((c) => c.url && c.apiKey && c.nome);
  if (usaveis.length === 0) return null;
  usaveis.sort((a, b) => {
    const conA = statusConectado(a.status) ? 0 : 1;
    const conB = statusConectado(b.status) ? 0 : 1;
    if (conA !== conB) return conA - conB;
    return (PRIORIDADE_ORIGEM[a.origem] ?? 9) - (PRIORIDADE_ORIGEM[b.origem] ?? 9);
  });
  const c = usaveis[0];
  return {
    url: normalizarUrl(c.url),
    apiKey: c.apiKey!,
    instance: c.nome,
    origem: c.origem,
    status: c.status,
  };
}

function arrayBufferParaBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64DeDataUrl(valor: string): string {
  const idx = valor.indexOf("base64,");
  const bruto = idx >= 0 ? valor.slice(idx + 7) : valor;
  return bruto.replace(/\s+/g, "");
}

function tamanhoBytesBase64(b64: string): number {
  const padding = (b64.match(/=+$/) || [""])[0].length;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function erroPdfGrande(bytes: number): string {
  const mb = (bytes / (1024 * 1024)).toFixed(1).replace(".", ",");
  return `PDF muito grande (${mb} MB; limite de 10 MB). Baixe o PDF e envie manualmente pelo WhatsApp Web ou reduza as fotos do protocolo.`;
}

async function obterPdfBase64(
  body: Body,
): Promise<{ ok: boolean; base64?: string; erro?: string; statusHttp?: number }> {
  const b64Body = limpar(body.pdf_base64);
  if (b64Body) {
    const b64 = base64DeDataUrl(b64Body);
    const bytes = tamanhoBytesBase64(b64);
    if (bytes > MAX_PDF_BYTES) {
      return { ok: false, erro: erroPdfGrande(bytes), statusHttp: 413 };
    }
    if (!b64.startsWith("JVBER")) return { ok: false, erro: "Conteúdo recebido não é um PDF válido.", statusHttp: 400 };
    return { ok: true, base64: b64 };
  }
  const pdfUrl = limpar(body.pdf_url);
  if (!pdfUrl) return { ok: false, erro: "Informe pdf_url ou pdf_base64.", statusHttp: 400 };
  try {
    const resp = await fetch(pdfUrl, { signal: AbortSignal.timeout(20000) });
    if (!resp.ok) {
      return { ok: false, erro: `Falha ao baixar o PDF (HTTP ${resp.status}).`, statusHttp: 400 };
    }
    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.length > MAX_PDF_BYTES) {
      return { ok: false, erro: erroPdfGrande(bytes.length), statusHttp: 413 };
    }
    if (bytes.length < 4 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46) {
      return { ok: false, erro: "Arquivo baixado não é um PDF válido.", statusHttp: 400 };
    }
    return { ok: true, base64: arrayBufferParaBase64(buf) };
  } catch (err) {
    return {
      ok: false,
      erro: err instanceof Error ? err.message : "Falha ao baixar o PDF.",
      statusHttp: 400,
    };
  }
}

async function enviarMediaEvolution(
  cfg: EvolutionConfig,
  numero: string,
  base64: string,
  filename: string,
  caption: string,
): Promise<{ ok: boolean; messageId?: string; erro?: string; status?: number }> {
  const endpoint = `${cfg.url}/message/sendMedia/${encodeURIComponent(cfg.instance)}`;
  // No máximo 2 tentativas e 15s por tentativa (evita estourar o timeout da função).
  const tentativas: Array<Record<string, unknown>> = [
    { number: numero, mediatype: "document", mimetype: "application/pdf", caption, media: base64, fileName: filename },
    { number: numero, media: base64, fileName: filename, mediatype: "document", mimetype: "application/pdf", caption },
  ];

  let ultimoErro = "";
  let ultimoStatus: number | undefined;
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
      ultimoStatus = resp.status;
      if (resp.status !== 400 && resp.status !== 422) {
        return { ok: false, erro: ultimoErro, status: resp.status };
      }
    } catch (err) {
      ultimoErro = err instanceof Error ? err.message : "Erro de conexão com a Evolution API";
    }
  }
  return { ok: false, erro: ultimoErro || "Falha no envio pela Evolution API", status: ultimoStatus };
}

const ESTADOS_EVOLUTION_DESCONECTADOS = new Set([
  "close",
  "closed",
  "disconnected",
  "desconectado",
  "offline",
  "logout",
]);

async function evolutionConfirmaDesconectado(
  cfg: EvolutionConfig,
): Promise<{ confirmado: boolean; estado: string | null; detalhe?: string }> {
  const url = `${cfg.url}/instance/connectionState/${encodeURIComponent(cfg.instance)}`;
  try {
    const resp = await fetch(url, {
      method: "GET",
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(8000),
    });
    const raw = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }
    if (!resp.ok) {
      return { confirmado: false, estado: null, detalhe: `connectionState HTTP ${resp.status}` };
    }
    const instance = parsed["instance"] as Record<string, unknown> | undefined;
    const estadoBruto =
      instance?.["state"] ??
      parsed["state"] ??
      parsed["connectionState"] ??
      parsed["status"];
    const estado = limpar(estadoBruto).toLowerCase() || null;
    return {
      confirmado: !!estado && ESTADOS_EVOLUTION_DESCONECTADOS.has(estado),
      estado,
    };
  } catch (err) {
    return {
      confirmado: false,
      estado: null,
      detalhe: err instanceof Error ? err.message : "Falha ao consultar connectionState",
    };
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return falha("Método não permitido", 405, "Use POST.");
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });

  // Somente usuário autenticado com perfil STAFF do TMS pode enviar protocolos.
  const auth = await validarStaff(supabase, req);
  if (!auth.ok) {
    return falha(auth.erro || "Acesso negado.", auth.httpStatus || 401);
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return falha("JSON inválido", 400, "Corpo da requisição não é um JSON válido.");
  }

  const numero = normalizarTelefoneWhatsApp(body.telefone);
  if (!telValido(numero)) {
    return falha("Telefone de WhatsApp inválido ou ausente.", 422);
  }

  const pdf = await obterPdfBase64(body);
  if (!pdf.ok || !pdf.base64) {
    return falha(
      pdf.erro || "PDF de protocolo ausente.",
      pdf.statusHttp || 400,
      pdf.erro || "PDF de protocolo ausente.",
    );
  }

  const candidatos = await coletarCandidatos(supabase);
  const cfg = escolherCfg(candidatos);
  if (!cfg) {
    return falha(
      "Evolution API não configurada (secrets EVOLUTION_* ausentes e nenhuma instância com URL/API Key).",
      503,
    );
  }

  const filename = limpar(body.filename) || "Protocolo_Entrega.pdf";
  const caption = limpar(body.mensagem);
  const envio = await enviarMediaEvolution(cfg, numero, pdf.base64, filename, caption);

  if (!envio.ok) {
    const motivo = envio.erro || "Falha no envio do protocolo.";
    let instanciaMarcada = false;
    let estadoInstancia: string | null = null;
    // Não derrubar o status por timeout/5xx genérico: só marca "desconectado"
    // quando a própria Evolution confirma estado fechado/desconectado.
    const conexao = await evolutionConfirmaDesconectado(cfg);
    estadoInstancia = conexao.estado;
    if (conexao.confirmado) {
      try {
        await supabase
          .from("whatsapp_instancias")
          .update({ status: "desconectado", atualizado_em: new Date().toISOString() })
          .eq("nome", cfg.instance);
        instanciaMarcada = true;
      } catch (_e) { /* best-effort */ }
    }
    const detalhe = [
      motivo,
      envio.status != null ? `Evolution HTTP ${envio.status}` : "",
      conexao.estado ? `connectionState=${conexao.estado}` : conexao.detalhe || "",
    ].filter(Boolean).join(" | ");
    return json({
      ok: false,
      status: "falhou",
      motivo,
      instancia: cfg.instance,
      status_http: 502,
      detalhe,
      origem: cfg.origem,
      evolution_status: envio.status ?? null,
      estado_instancia: estadoInstancia,
      instancia_marcada_desconectada: instanciaMarcada,
    }, 502);
  }

  return json({
    ok: true,
    status: "enviado",
    sent_at: new Date().toISOString(),
    telefone: numero,
    message_id: envio.messageId || null,
    filename,
    instancia: cfg.instance,
    origem: cfg.origem,
  });
});
