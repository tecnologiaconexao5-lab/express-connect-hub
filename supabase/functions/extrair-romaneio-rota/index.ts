// ============================================================================
// Edge Function: extrair-romaneio-rota
//
// Recebe { imagens: string[] } (URLs assinadas, data URIs ou base64) de fotos
// de romaneios / notas fiscais / canhotos tirados pelo motorista na doca e
// devolve as paradas estruturadas via IA multimodal (Gemini ou OpenAI).
//
// Contrato de saída:
// {
//   paradas: [{
//     ordem, destinatario, logradouro, numero, complemento, bairro, cidade, uf,
//     cep, numero_pedido_nf, volumes, observacao, confianca_leitura,
//     campos_pendentes
//   }]
// }
//
// Segurança: valida o JWT do usuário via supabase.auth.getUser(token).
// Segredos: GEMINI_API_KEY (preferencial) ou OPENAI_API_KEY.
// ============================================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_IMAGENS = 10;
const TIMEOUT_MS = 40000;

interface ImagemNormalizada {
  mime: string;
  data: string;
  fonte: "url" | "data_uri" | "base64";
}

interface ParadaExtraida {
  ordem: number;
  destinatario: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  numero_pedido_nf: string;
  volumes: number;
  observacao: string;
  confianca_leitura: "alta" | "media" | "baixa";
  campos_pendentes: string[];
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function bytesParaBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function normalizarImagem(entrada: string): Promise<ImagemNormalizada | null> {
  const raw = (entrada || "").trim();
  if (!raw) return null;

  const dataUri = raw.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (dataUri) {
    return { mime: dataUri[1], data: dataUri[2].replace(/\s/g, ""), fonte: "data_uri" };
  }

  if (/^https?:\/\//i.test(raw)) {
    const resp = await fetch(raw);
    if (!resp.ok) throw new Error(`Falha ao baixar imagem (HTTP ${resp.status}).`);
    const contentType = (resp.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    const buf = new Uint8Array(await resp.arrayBuffer());
    return { mime: contentType, data: bytesParaBase64(buf), fonte: "url" };
  }

  // Base64 puro (heurística: só caracteres base64 e tamanho relevante).
  if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.length > 100) {
    return { mime: "image/jpeg", data: raw.replace(/\s/g, ""), fonte: "base64" };
  }
  return null;
}

const PROMPT = `Você é um especialista sênior em operações logísticas de transporte.
Analise as imagens fornecidas (romaneios, notas fiscais, canhotos, ordens de coleta/entrega)
e extraia TODAS as paradas de entrega/coleta legíveis.

Responda APENAS com JSON válido, sem markdown, no formato exato:
{
  "paradas": [
    {
      "ordem": 1,
      "destinatario": "string",
      "logradouro": "string",
      "numero": "string",
      "complemento": "string",
      "bairro": "string",
      "cidade": "string",
      "uf": "SP",
      "cep": "string",
      "numero_pedido_nf": "string",
      "volumes": 1,
      "observacao": "string",
      "confianca_leitura": "alta | media | baixa",
      "campos_pendentes": ["numero", "cep"]
    }
  ]
}

Regras obrigatórias:
- ordene as paradas na sequência do documento (1..N).
- "uf" com 2 letras maiúsculas; "cep" com dígitos (mantenha o formato lido, ex.: 05016-000).
- "volumes" é inteiro (0 quando não legível).
- "numero_pedido_nf": pedido, romaneio, nota fiscal ou documento correlato.
- "complemento" e "observacao": string vazia quando não houver.
- "confianca_leitura": "alta" quando tudo legível, "media" parcial, "baixa" quando ilegível.
- "campos_pendentes": liste os campos que NÃO foram lidos com segurança.
- NUNCA invente dados: deixe vazio e marque em "campos_pendentes".
- Se não houver nenhuma parada legível, retorne { "paradas": [] }.`;

function limparFences(texto: string): string {
  return texto
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function extrairJson(texto: string): unknown | null {
  if (!texto) return null;
  const limpo = limparFences(texto);
  try {
    return JSON.parse(limpo);
  } catch {
    // tenta recortar entre a primeira "{"/"[" e a última "}"/"]".
    const inicioObj = limpo.indexOf("{");
    const fimObj = limpo.lastIndexOf("}");
    if (inicioObj >= 0 && fimObj > inicioObj) {
      try {
        return JSON.parse(limpo.slice(inicioObj, fimObj + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function chamarGeminiModelo(
  model: string,
  imagens: ImagemNormalizada[],
  prompt: string,
  key: string,
  timeoutMs: number,
): Promise<string> {
  const parts: Record<string, unknown>[] = [{ text: prompt }];
  for (const img of imagens) {
    parts.push({ inline_data: { mime_type: img.mime, data: img.data } });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 4096,
            responseMimeType: "application/json",
            // Modelos "flash" recentes usam raciocínio por padrão; desliga para
            // OCR/extração (reduz latência e evita timeouts) quando suportado.
            thinkingConfig: { thinkingBudget: 0 },
          },
        }),
        signal: controller.signal,
      },
    );
    if (!resp.ok) {
      const err = await resp.text();
      const erro = new Error(`Gemini HTTP ${resp.status}: ${err.slice(0, 400)}`) as Error & {
        status?: number;
      };
      erro.status = resp.status;
      throw erro;
    }
    const data = await resp.json();
    const candidates = data?.candidates as Array<Record<string, unknown>> | undefined;
    const contentParts = candidates?.[0]?.content as Record<string, unknown> | undefined;
    const textoParts = (contentParts?.parts as Array<Record<string, unknown>> | undefined) || [];
    return textoParts.map((p) => String(p?.text || "")).join("").trim();
  } finally {
    clearTimeout(timeout);
  }
}

async function chamarGemini(imagens: ImagemNormalizada[], prompt: string): Promise<string> {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) throw new Error("GEMINI_API_KEY não configurada.");

  // Modelo configurável + fallback resiliente a descontinuações/latência da Google.
  const modelEnv = (Deno.env.get("GEMINI_MODEL") || "").replace(/^models\//, "").trim();
  const candidatos = [
    modelEnv,
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-2.0-flash",
  ].filter((m, idx, arr) => !!m && arr.indexOf(m) === idx);

  const erros: string[] = [];
  const deadline = Date.now() + 115000; // orçamento total (margem p/ limite da Edge)
  for (const modelo of candidatos) {
    const restante = deadline - Date.now();
    if (restante <= 5000) {
      erros.push("orçamento de tempo esgotado");
      break;
    }
    try {
      const texto = await chamarGeminiModelo(modelo, imagens, prompt, key, Math.min(TIMEOUT_MS, restante));
      if (texto) return texto;
      erros.push(`${modelo}: conteúdo vazio`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      erros.push(`${modelo}: ${msg}`);
      console.warn(`[extrair-romaneio-rota] Modelo Gemini falhou (${modelo}); tentando próximo.`);
    }
  }
  throw new Error(erros.join(" | ") || "Nenhum modelo Gemini disponível.");
}

async function chamarOpenAI(imagens: ImagemNormalizada[], prompt: string): Promise<string> {
  const key = Deno.env.get("OPENAI_API_KEY") || "";
  if (!key) throw new Error("OPENAI_API_KEY não configurada.");
  const model = Deno.env.get("OPENAI_MODEL") || "gpt-4o-mini";

  const content: Record<string, unknown>[] = [{ type: "text", text: prompt }];
  for (const img of imagens) {
    content.push({
      type: "image_url",
      image_url: { url: `data:${img.mime};base64,${img.data}` },
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [{ role: "user", content }],
      }),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const err = await resp.text();
      throw new Error(`OpenAI HTTP ${resp.status}: ${err.slice(0, 400)}`);
    }
    const data = await resp.json();
    const choices = data?.choices as Array<Record<string, unknown>> | undefined;
    const message = choices?.[0]?.message as Record<string, unknown> | undefined;
    return String(message?.content || "").trim();
  } finally {
    clearTimeout(timeout);
  }
}

function texto(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function inteiro(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function normalizarParada(raw: Record<string, unknown>, idx: number): ParadaExtraida {
  const confRaw = texto(raw?.confianca_leitura).toLowerCase();
  const confianca: "alta" | "media" | "baixa" =
    confRaw === "alta" || confRaw === "media" || confRaw === "baixa" ? confRaw : "baixa";
  const ordemNum = Number(raw?.ordem);
  const camposPendentesRaw = Array.isArray(raw?.campos_pendentes)
    ? (raw.campos_pendentes as unknown[]).map((c) => texto(c)).filter(Boolean)
    : [];

  const parada: ParadaExtraida = {
    ordem: Number.isFinite(ordemNum) && ordemNum > 0 ? Math.floor(ordemNum) : idx + 1,
    destinatario: texto(raw?.destinatario),
    logradouro: texto(raw?.logradouro),
    numero: texto(raw?.numero),
    complemento: texto(raw?.complemento),
    bairro: texto(raw?.bairro),
    cidade: texto(raw?.cidade),
    uf: texto(raw?.uf).toUpperCase().slice(0, 2),
    cep: texto(raw?.cep),
    numero_pedido_nf: texto(raw?.numero_pedido_nf ?? raw?.numero_nf ?? raw?.pedido),
    volumes: inteiro(raw?.volumes),
    observacao: texto(raw?.observacao),
    confianca_leitura: confianca,
    campos_pendentes: camposPendentesRaw,
  };

  // Reconcilia campos_pendentes com os campos efetivamente vazios.
  const obrigatorios = ["destinatario", "logradouro", "numero", "bairro", "cidade", "uf", "cep"];
  for (const campo of obrigatorios) {
    const valor = parada[campo as keyof ParadaExtraida] as unknown;
    if (!valor && !parada.campos_pendentes.includes(campo)) {
      parada.campos_pendentes.push(campo);
    }
    if (valor && parada.campos_pendentes.includes(campo)) {
      parada.campos_pendentes = parada.campos_pendentes.filter((c) => c !== campo);
    }
  }

  return parada;
}

function normalizarParadas(payload: unknown): ParadaExtraida[] {
  if (!payload) return [];
  const obj = payload as Record<string, unknown>;
  const lista = Array.isArray(obj?.paradas)
    ? (obj.paradas as unknown[])
    : Array.isArray(payload)
      ? (payload as unknown[])
      : [];
  return lista
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p, idx) => normalizarParada(p, idx))
    .sort((a, b) => a.ordem - b.ordem);
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "Método não permitido. Use POST." }, 405);
  }

  // ---- Autenticação (JWT do usuário) ----
  const authHeader = req.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ ok: false, error: "Token de autenticação ausente." }, 401);
  }
  const token = authHeader.slice("Bearer ".length).trim();

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!supabaseUrl || !supabaseAnon) {
    return json({ ok: false, error: "SUPABASE_URL/SUPABASE_ANON_KEY não configurados." }, 500);
  }

  try {
    const supabase = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await supabase.auth.getUser(token);
    if (userErr || !userData?.user) {
      return json({ ok: false, error: "Token inválido ou expirado." }, 401);
    }

    // ---- Body ----
    let body: { imagens?: unknown };
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "JSON inválido." }, 400);
    }

    const imagensRaw = Array.isArray(body?.imagens) ? (body.imagens as unknown[]) : [];
    if (imagensRaw.length === 0) {
      return json({ ok: false, error: "Envie ao menos uma imagem em 'imagens'." }, 400);
    }

    const truncado = imagensRaw.length > MAX_IMAGENS;
    const selecionadas = imagensRaw.slice(0, MAX_IMAGENS).map((i) => texto(i)).filter(Boolean);

    const imagens: ImagemNormalizada[] = [];
    for (const entrada of selecionadas) {
      const normalizada = await normalizarImagem(entrada);
      if (normalizada) imagens.push(normalizada);
    }

    if (imagens.length === 0) {
      return json({ ok: false, error: "Nenhuma imagem válida foi recebida (URL, data URI ou base64)." }, 400);
    }

    // ---- Provedor de IA ----
    const temGemini = !!Deno.env.get("GEMINI_API_KEY");
    const temOpenAI = !!Deno.env.get("OPENAI_API_KEY");
    if (!temGemini && !temOpenAI) {
      return json(
        { ok: false, error: "Nenhum provedor de IA configurado (GEMINI_API_KEY/OPENAI_API_KEY)." },
        503,
      );
    }

    const prompt = `${PROMPT}\n\nTotal de imagens recebidas: ${imagens.length}.`;
    let provider = "gemini";
    let textoResposta = "";
    let erroGemini = "";

    if (temGemini) {
      try {
        textoResposta = await chamarGemini(imagens, prompt);
      } catch (e) {
        erroGemini = e instanceof Error ? e.message : String(e);
        console.warn("[extrair-romaneio-rota] Gemini falhou:", erroGemini);
      }
    }
    if (!textoResposta && temOpenAI) {
      provider = "openai";
      textoResposta = await chamarOpenAI(imagens, prompt);
    }
    if (!textoResposta) {
      return json(
        { ok: false, error: "A IA não retornou conteúdo.", detalhe: erroGemini || null },
        502,
      );
    }

    const payload = extrairJson(textoResposta);
    if (!payload) {
      return json(
        {
          ok: false,
          error: "A IA não retornou JSON válido.",
          bruto: textoResposta.slice(0, 600),
        },
        502,
      );
    }

    const paradas = normalizarParadas(payload);
    return json({
      ok: true,
      paradas,
      total: paradas.length,
      provider,
      imagens_processadas: imagens.length,
      truncado,
      gerado_em: new Date().toISOString(),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro interno.";
    console.error("[extrair-romaneio-rota] Erro:", msg);
    return json({ ok: false, error: msg }, 500);
  }
});
