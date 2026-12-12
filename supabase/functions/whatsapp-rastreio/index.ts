// ============================================================
// EDGE FUNCTION — WHATSAPP DE RASTREIO OFICIAL (Conexão Express)
//
// Envia as mensagens oficiais de rastreio (estilo Mercado Livre) ao
// destinatário de uma parada da OS, via Evolution API.
//
// Marcos suportados: saiu_para_entrega | chegou_no_local | entrega_concluida | teste
//
// DESCOBERTA UNIFICADA DA EVOLUTION API (ordem de prioridade):
//   1. Secrets da Edge: EVOLUTION_API_URL / EVOLUTION_API_KEY / EVOLUTION_INSTANCE
//      (aliases: EVOLUTION_SERVER_URL, EVOLUTION_API_INSTANCE, VITE_EVOLUTION_*)
//   2. whatsapp_instancias (server_url + api_key + nome/status)
//   3. integracoes_config   (tipo/nome ~ "evolution", base_url + api_key)
//   4. comunicacao_instancias (provedor=evolution, api_url + api_token + instance_key)
//   5. recrutamento_whatsapp_config (evolution_api_url + instance_name)
//   → prioriza sempre a instância "conectada" (open/conectado/online/ativo).
//
// AÇÕES (body.acao):
//   status_config   → inspeciona/sincroniza fontes e informa se está configurada
//   sincronizar     → copia instâncias de outras tabelas para whatsapp_instancias
//   salvar_config   → salva server_url/api_key/instance_name em whatsapp_instancias
//   testar_conexao  → valida /instance/connectionState/<instance> (não envia msg)
//   (ausente)       → envia a mensagem de rastreio
//
// Deduplicação de envio: communication_events (os_id + evento + publico +
// status_envio=enviado). Envio "teste" nunca deduplica.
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

type Marco = "saiu_para_entrega" | "chegou_no_local" | "entrega_concluida" | "proxima_entrega" | "teste";
type Acao = "status_config" | "sincronizar" | "salvar_config" | "testar_conexao";

interface Body {
  os_id?: string | null;
  alocacao_id?: string | null;
  parada_id?: string | null;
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
  // Ações de configuração
  acao?: Acao | null;
  server_url?: string | null;
  api_key?: string | null;
  instance_name?: string | null;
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
  numero?: string | null;
}

interface InstanciaInfo {
  nome: string;
  status: string | null;
  origem: string;
  tem_url: boolean;
  tem_key: boolean;
  conectada: boolean;
}

interface Descoberta {
  cfg: EvolutionConfig | null;
  instancias: InstanciaInfo[];
  erros: string[];
}

const STATUS_CONECTADO = new Set(["open", "conectado", "connected", "online", "ativo", "active"]);
const PRIORIDADE_ORIGEM: Record<string, number> = {
  secret: 0,
  whatsapp_instancias: 1,
  integracoes_config: 2,
  comunicacao_instancias: 3,
  recrutamento_whatsapp_config: 4,
  manual: 0,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function limpar(valor: unknown): string {
  return String(valor ?? "").trim();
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

function mapaStatus(status: unknown): string {
  const s = limpar(status);
  if (!s) return "pendente";
  return statusConectado(s) ? "conectado" : s.toLowerCase();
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
  if (marco === "proxima_entrega") {
    const destino = limpar(body.destino);
    const link = limpar(body.link_rastreio);
    const linhas = [
      `🚚 *Conexão Express — Sua entrega é a próxima (${numero})*`,
      `O motorista concluiu a entrega anterior e está a caminho${destino ? ` de *${destino}*` : ""}.`,
    ];
    if (link) linhas.push(`📍 Acompanhe ao vivo: ${link}`);
    return linhas.join("\n");
  }
  return [
    `🧪 *Conexão Express — Teste de rastreio (${numero})*`,
    "Esta é uma mensagem de teste do rastreio automático. Se você recebeu, o WhatsApp está configurado corretamente.",
  ].join("\n");
}

// ============================================================
// DESCOBERTA MULTI-FONTE
// ============================================================
async function coletarCandidatos(
  supabase: SupabaseClient<any, "public", any>,
): Promise<{ candidatos: Candidato[]; erros: string[] }> {
  const candidatos: Candidato[] = [];
  const erros: string[] = [];

  // 1) Secrets da Edge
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

  // 2) whatsapp_instancias
  try {
    const { data, error } = await supabase
      .from("whatsapp_instancias")
      .select("nome,server_url,api_key,status,numero,atualizado_em")
      .order("atualizado_em", { ascending: false })
      .limit(50);
    if (error) erros.push(`whatsapp_instancias: ${error.message}`);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      candidatos.push({
        nome: limpar(r.nome),
        url: limpar(r.server_url) || null,
        apiKey: limpar(r.api_key) || null,
        status: limpar(r.status) || null,
        origem: "whatsapp_instancias",
        numero: limpar(r.numero) || null,
      });
    }
  } catch (e) {
    erros.push(`whatsapp_instancias: ${e instanceof Error ? e.message : "erro"}`);
  }

  // 3) integracoes_config (Evolution)
  try {
    const { data, error } = await supabase
      .from("integracoes_config")
      .select("tipo,nome,base_url,api_key,status,ativo")
      .or("tipo.ilike.%evolution%,nome.ilike.%evolution%")
      .limit(20);
    if (error) erros.push(`integracoes_config: ${error.message}`);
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
  } catch (e) {
    erros.push(`integracoes_config: ${e instanceof Error ? e.message : "erro"}`);
  }

  // 4) comunicacao_instancias (hub de comunicação)
  try {
    const { data, error } = await supabase
      .from("comunicacao_instancias")
      .select("nome_exibicao,instance_key,api_url,api_token,status,canal,provedor")
      .ilike("provedor", "%evolution%")
      .limit(50);
    if (error) erros.push(`comunicacao_instancias: ${error.message}`);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      candidatos.push({
        nome: limpar(r.instance_key) || limpar(r.nome_exibicao),
        url: limpar(r.api_url) || null,
        apiKey: limpar(r.api_token) || null,
        status: limpar(r.status) || null,
        origem: "comunicacao_instancias",
        numero: limpar(r.telefone) || null,
      });
    }
  } catch (e) {
    erros.push(`comunicacao_instancias: ${e instanceof Error ? e.message : "erro"}`);
  }

  // 5) recrutamento_whatsapp_config
  try {
    const { data, error } = await supabase
      .from("recrutamento_whatsapp_config")
      .select("evolution_api_url,instance_name,status")
      .limit(10);
    if (error) erros.push(`recrutamento_whatsapp_config: ${error.message}`);
    for (const r of (data || []) as Array<Record<string, unknown>>) {
      const nome = limpar(r.instance_name);
      if (!nome) continue;
      candidatos.push({
        nome,
        url: limpar(r.evolution_api_url) || null,
        apiKey: null, // tabela não guarda api_key
        status: limpar(r.status) || null,
        origem: "recrutamento_whatsapp_config",
      });
    }
  } catch (e) {
    erros.push(`recrutamento_whatsapp_config: ${e instanceof Error ? e.message : "erro"}`);
  }

  return { candidatos, erros };
}

function consolidarInstancias(candidatos: Candidato[]): InstanciaInfo[] {
  const mapa = new Map<string, InstanciaInfo>();
  for (const c of candidatos) {
    const nome = c.nome || "(sem nome)";
    const atual = mapa.get(nome);
    const conectada = statusConectado(c.status);
    if (!atual) {
      mapa.set(nome, {
        nome,
        status: c.status,
        origem: c.origem,
        tem_url: Boolean(c.url),
        tem_key: Boolean(c.apiKey),
        conectada,
      });
      continue;
    }
    atual.tem_url = atual.tem_url || Boolean(c.url);
    atual.tem_key = atual.tem_key || Boolean(c.apiKey);
    if (conectada && !atual.conectada) {
      atual.conectada = true;
      atual.status = c.status;
      atual.origem = c.origem;
    }
  }
  return Array.from(mapa.values());
}

function escolherCfg(candidatos: Candidato[]): EvolutionConfig | null {
  const usaveis = candidatos.filter((c) => c.url && c.apiKey && c.nome);
  if (usaveis.length === 0) return null;
  usaveis.sort((a, b) => {
    const conA = statusConectado(a.status) ? 0 : 1;
    const conB = statusConectado(b.status) ? 0 : 1;
    if (conA !== conB) return conA - conB;
    const priA = PRIORIDADE_ORIGEM[a.origem] ?? 9;
    const priB = PRIORIDADE_ORIGEM[b.origem] ?? 9;
    return priA - priB;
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

async function descobrir(supabase: SupabaseClient<any, "public", any>): Promise<Descoberta> {
  const { candidatos, erros } = await coletarCandidatos(supabase);
  return { cfg: escolherCfg(candidatos), instancias: consolidarInstancias(candidatos), erros };
}

/**
 * Sincroniza instâncias de outras tabelas do hub para whatsapp_instancias.
 * Nunca sobrescreve URL/Key já existentes com null.
 */
async function sincronizarInstancias(
  supabase: SupabaseClient<any, "public", any>,
): Promise<{ inseridas: number; atualizadas: number; erros: string[] }> {
  const erros: string[] = [];
  let inseridas = 0;
  let atualizadas = 0;
  try {
    const { candidatos } = await coletarCandidatos(supabase);
    const fontesHub = candidatos.filter((c) =>
      c.nome && (c.origem === "comunicacao_instancias" ||
        c.origem === "integracoes_config" ||
        c.origem === "recrutamento_whatsapp_config")
    );

    const { data: existentes, error } = await supabase
      .from("whatsapp_instancias")
      .select("nome,server_url,api_key,status");
    if (error) erros.push(`leitura whatsapp_instancias: ${error.message}`);

    const porNome = new Map<string, { server_url: string | null; api_key: string | null; status: string | null }>();
    for (const r of (existentes || []) as Array<Record<string, unknown>>) {
      porNome.set(limpar(r.nome), {
        server_url: limpar(r.server_url) || null,
        api_key: limpar(r.api_key) || null,
        status: limpar(r.status) || null,
      });
    }

    const vistos = new Set<string>();
    for (const c of fontesHub) {
      if (!c.nome || vistos.has(c.nome)) continue;
      vistos.add(c.nome);
      const atual = porNome.get(c.nome);
      const statusFinal = mapaStatus(c.status || atual?.status);
      if (!atual) {
        const { error: insErr } = await supabase.from("whatsapp_instancias").insert({
          nome: c.nome,
          provider: "evolution",
          server_url: c.url || null,
          api_key: c.apiKey || null,
          numero: c.numero || null,
          status: statusFinal,
          atualizado_em: new Date().toISOString(),
        });
        if (insErr) erros.push(`insert ${c.nome}: ${insErr.message}`);
        else inseridas++;
      } else {
        const novoUrl = atual.server_url || c.url || null;
        const novaKey = atual.api_key || c.apiKey || null;
        const precisa = (atual.server_url == null && c.url) ||
          (atual.api_key == null && c.apiKey) ||
          (statusFinal && statusFinal !== atual.status);
        if (precisa) {
          const { error: upErr } = await supabase
            .from("whatsapp_instancias")
            .update({
              server_url: novoUrl,
              api_key: novaKey,
              status: statusFinal,
              atualizado_em: new Date().toISOString(),
            })
            .eq("nome", c.nome);
          if (upErr) erros.push(`update ${c.nome}: ${upErr.message}`);
          else atualizadas++;
        }
      }
    }
  } catch (e) {
    erros.push(e instanceof Error ? e.message : "erro ao sincronizar");
  }
  return { inseridas, atualizadas, erros };
}

// ============================================================
// EVOLUTION — TESTE DE CONEXÃO E ENVIO
// ============================================================
function extrairEstado(parsed: Record<string, unknown>): string {
  const inst = parsed["instance"] as Record<string, unknown> | undefined;
  const stateObj = parsed["state"] as unknown;
  if (typeof stateObj === "string") return stateObj;
  if (stateObj && typeof stateObj === "object") {
    const s = stateObj as Record<string, unknown>;
    return limpar(s["state"]) || limpar(s["connectionStatus"]) || "";
  }
  const fromInst = limpar(inst?.["state"]) || limpar(inst?.["connectionStatus"]);
  return fromInst;
}

async function testarConexao(
  cfg: EvolutionConfig,
): Promise<{ ok: boolean; estado: string; http_status: number; erro?: string }> {
  const endpoint = `${cfg.url}/instance/connectionState/${encodeURIComponent(cfg.instance)}`;
  try {
    const resp = await fetch(endpoint, {
      method: "GET",
      headers: { apikey: cfg.apiKey },
      signal: AbortSignal.timeout(12000),
    });
    const raw = await resp.text();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = raw ? JSON.parse(raw) : {};
    } catch {
      parsed = {};
    }
    const estado = extrairEstado(parsed) || (resp.ok ? "ok" : "desconhecido");
    return {
      ok: resp.ok,
      estado,
      http_status: resp.status,
      erro: resp.ok ? undefined : (limpar(parsed["message"]) || `HTTP ${resp.status}`),
    };
  } catch (err) {
    return {
      ok: false,
      estado: "erro",
      http_status: 0,
      erro: err instanceof Error ? err.message : "Falha de conexão com a Evolution API",
    };
  }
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
      if (resp.status !== 400 && resp.status !== 422) {
        return { ok: false, erro: ultimoErro, status: resp.status };
      }
    } catch (err) {
      ultimoErro = err instanceof Error ? err.message : "Erro de conexão com a Evolution API";
    }
  }
  return { ok: false, erro: ultimoErro || "Falha no envio pela Evolution API" };
}

// ============================================================
// AÇÕES DE CONFIGURAÇÃO
// ============================================================
async function acaoStatusConfig(supabase: SupabaseClient<any, "public", any>) {
  // Sincroniza instâncias do hub para whatsapp_instancias (best-effort).
  const sync = await sincronizarInstancias(supabase);
  const d = await descobrir(supabase);
  return {
    ok: Boolean(d.cfg),
    configurada: Boolean(d.cfg),
    precisa_configurar: !d.cfg,
    origem: d.cfg?.origem || null,
    instancia: d.cfg?.instance || null,
    server_url: d.cfg?.url || null,
    status: d.cfg?.status || null,
    instancias: d.instancias,
    fontes_verificadas: [
      "secrets (EVOLUTION_API_URL/EVOLUTION_API_KEY/EVOLUTION_INSTANCE)",
      "whatsapp_instancias",
      "integracoes_config",
      "comunicacao_instancias",
      "recrutamento_whatsapp_config",
    ],
    sincronizacao: sync,
    erros: d.erros,
  };
}

async function acaoSalvarConfig(supabase: SupabaseClient<any, "public", any>, body: Body) {
  const instance = limpar(body.instance_name);
  if (!instance) {
    return { ok: false, erro: "Informe o nome da instância (instance_name)." };
  }
  const urlInformada = normalizarUrl(body.server_url);
  const keyInformada = limpar(body.api_key);

  const { data: existente } = await supabase
    .from("whatsapp_instancias")
    .select("nome,server_url,api_key,status")
    .eq("nome", instance)
    .maybeSingle();

  const exist = existente as Record<string, unknown> | null;
  const urlFinal = urlInformada || limpar(exist?.server_url) || null;
  const keyFinal = keyInformada || limpar(exist?.api_key) || null;
  const statusAtual = limpar(exist?.status) || "pendente";

  const { error } = await supabase
    .from("whatsapp_instancias")
    .upsert({
      nome: instance,
      provider: "evolution",
      server_url: urlFinal,
      api_key: keyFinal,
      status: statusAtual,
      atualizado_em: new Date().toISOString(),
    }, { onConflict: "nome" });
  if (error) {
    return { ok: false, erro: `Falha ao salvar: ${error.message}` };
  }

  // Testa a conexão em seguida (se houver URL + Key).
  let teste: { ok: boolean; estado: string; http_status: number; erro?: string } | null = null;
  if (urlFinal && keyFinal) {
    teste = await testarConexao({ url: urlFinal, apiKey: keyFinal, instance, origem: "whatsapp_instancias" });
    const statusNovo = teste.ok ? mapaStatus(teste.estado) : "desconectado";
    await supabase
      .from("whatsapp_instancias")
      .update({ status: statusNovo, atualizado_em: new Date().toISOString() })
      .eq("nome", instance);
  }

  return {
    ok: true,
    instancia: instance,
    origem: "whatsapp_instancias",
    tem_url: Boolean(urlFinal),
    tem_key: Boolean(keyFinal),
    server_url: urlFinal,
    status: teste?.estado || statusAtual,
    teste,
  };
}

async function acaoTestarConexao(supabase: SupabaseClient<any, "public", any>, body: Body) {
  const instance = limpar(body.instance_name);
  const urlInformada = normalizarUrl(body.server_url);
  let cfg: EvolutionConfig | null = null;

  if (instance && urlInformada) {
    let key = limpar(body.api_key);
    if (!key) {
      const { data } = await supabase
        .from("whatsapp_instancias")
        .select("api_key")
        .eq("nome", instance)
        .maybeSingle();
      key = limpar((data as Record<string, unknown> | null)?.api_key);
    }
    if (key) cfg = { url: urlInformada, apiKey: key, instance, origem: "manual" };
  }
  if (!cfg) {
    const d = await descobrir(supabase);
    cfg = d.cfg;
  }
  if (!cfg) {
    return {
      ok: false,
      status: "falhou",
      motivo: "Evolution API não configurada. Salve server_url + api_key + instância.",
    };
  }
  const teste = await testarConexao(cfg);
  // Atualiza o status na whatsapp_instancias quando a instância existir.
  const statusNovo = teste.ok ? mapaStatus(teste.estado) : "desconectado";
  await supabase
    .from("whatsapp_instancias")
    .update({ status: statusNovo, atualizado_em: new Date().toISOString() })
    .eq("nome", cfg.instance);
  return {
    ok: teste.ok,
    status: teste.ok ? "conectado" : "falhou",
    estado: teste.estado,
    http_status: teste.http_status,
    instancia: cfg.instance,
    origem: cfg.origem,
    motivo: teste.erro,
  };
}

// ============================================================
// HANDLER
// ============================================================
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return json({ ok: false, error: "JSON inválido" }, 400);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false },
  });

  const acao = limpar(body.acao) as Acao | "";
  try {
    if (acao === "status_config") return json(await acaoStatusConfig(supabase));
    if (acao === "sincronizar") {
      const sync = await sincronizarInstancias(supabase);
      return json({ ok: true, ...sync });
    }
    if (acao === "salvar_config") {
      const r = await acaoSalvarConfig(supabase, body);
      return json(r, r.ok ? 200 : 422);
    }
    if (acao === "testar_conexao") {
      const r = await acaoTestarConexao(supabase, body);
      return json(r, r.ok ? 200 : 422);
    }
  } catch (err) {
    return json(
      { ok: false, erro: err instanceof Error ? err.message : "Falha na ação de configuração" },
      500,
    );
  }

  // ===== Fluxo de envio de rastreio =====
  const marco = (body.marco || "teste") as Marco;
  if (!["saiu_para_entrega", "chegou_no_local", "entrega_concluida", "proxima_entrega", "teste"].includes(marco)) {
    return json({ ok: false, error: "Marco inválido" }, 400);
  }

  const numero = normalizarTelefoneWhatsApp(body.telefone);
  if (!telValido(numero)) {
    return json({ ok: false, status: "falhou", motivo: "Telefone de WhatsApp inválido ou ausente." }, 422);
  }

  const osId = limpar(body.os_id) || null;
  const evento = `rastreio_${marco}`;

  // Deduplicação por marco (nunca para o teste forçado). Quando há parada_id,
  // a deduplicação é por parada (várias "próxima entrega" na mesma OS).
  if (!body.forcar && marco !== "teste" && osId) {
    const { data: jaEnviado } = await supabase
      .from("communication_events")
      .select("id,sent_at,created_at,payload")
      .eq("os_id", osId)
      .eq("evento", evento)
      .eq("publico", "destinatario")
      .eq("status_envio", "enviado")
      .order("created_at", { ascending: false })
      .limit(20);

    const paradaId = limpar(body.parada_id);
    const correspondentes = ((jaEnviado || []) as Array<Record<string, unknown>>).filter((row) => {
      if (!paradaId) return true;
      const payload = (row.payload || {}) as Record<string, unknown>;
      return limpar(payload["parada_id"]) === paradaId;
    });

    if (correspondentes.length > 0) {
      const row = correspondentes[0];
      return json({
        ok: true,
        status: "ignorado",
        motivo: "Rastreio já enviado para este marco.",
        sent_at: row.sent_at || row.created_at,
      });
    }
  }

  const mensagem = limpar(body.mensagem) || montarMensagemRastreio(marco, body);

  const descoberta = await descobrir(supabase);
  const cfg = descoberta.cfg;
  if (!cfg) {
    const fontes = descoberta.instancias.map((i) => `${i.nome || "?"}(${i.origem}${i.tem_url ? "" : ",sem URL"}${i.tem_key ? "" : ",sem KEY"})`);
    const motivo = fontes.length > 0
      ? `Evolution API não configurada. Instâncias encontradas sem URL/API Key: ${fontes.join(", ")}. Configure em Configurações → Integrações.`
      : "Evolution API não configurada (secrets EVOLUTION_* ausentes, whatsapp_instancias vacía y ninguna otra fuente del hub con URL/API Key).";
    await supabase.from("communication_events").insert({
      os_id: osId,
      alocacao_id: limpar(body.alocacao_id) || null,
      evento,
      publico: "destinatario",
      canal: "whatsapp",
      status_envio: "falhou",
      mensagem,
      destinatario_contato: numero,
      erro: motivo,
      payload: { marco, parada_id: limpar(body.parada_id) || null, origem: "edge:whatsapp-rastreio", fontes: fontes },
    });
    return json({ ok: false, status: "falhou", motivo, instancias: descoberta.instancias }, 503);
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
      parada_id: limpar(body.parada_id) || null,
      origem: `edge:whatsapp-rastreio:${cfg.origem}`,
      instancia: cfg.instance,
      provider_message_id: envio.messageId || null,
    },
  });

  if (!envio.ok) {
    // Reflete o status real da instância na tabela.
    await supabase
      .from("whatsapp_instancias")
      .update({ status: "desconectado", atualizado_em: new Date().toISOString() })
      .eq("nome", cfg.instance);
    return json({ ok: false, status: "falhou", motivo: envio.erro || "Falha no envio", instancia: cfg.instance, origem: cfg.origem }, 502);
  }

  return json({
    ok: true,
    status: "enviado",
    sent_at: sentAt,
    hora: horaSaoPaulo(sentAt),
    telefone: numero,
    message_id: envio.messageId || null,
    instancia: cfg.instance,
    origem: cfg.origem,
  });
});
