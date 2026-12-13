// ============================================================================
// Edge Function: extrair-romaneio-ia
//
// Leitura UNIVERSAL de romaneios / autorizações de carregamento / rotas:
//   - FOTO / PRINT: JPG, PNG, WEBP (multimodal)
//   - PDF: enviado ao Gemini como application/pdf (multimodal)
//   - PLANILHA: XLSX/XLS/CSV (parse local via xlsx; CSV puro)
//
// Entrada:
// {
//   arquivos?: [{ nome: string, mime: string, base64: string }],
//   imagens?: string[],            // compat: URL, data URI ou base64
//   planilha_texto?: string        // CSV/TSV já extraído no cliente (fallback)
// }
//
// Saída:
// {
//   ok: true,
//   cabecalho: { numero_romaneio, data, veiculo_placa, km_total, valor_frete_cliente },
//   paradas: [{ sequencia, numero_nota, numero_pedido, destinatario, endereco,
//               numero, complemento, bairro, cep, cidade, uf, volumes, peso_kg,
//               valor_nf, distancia_km, frete_item, ... }],
//   total, provider, ...
// }
//
// Segurança: JWT do usuário via supabase.auth.getUser(token).
// Segredos: GEMINI_API_KEY (preferencial) ou OPENAI_API_KEY.
// ============================================================================
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
// @ts-ignore — dependência npm resolvida pelo runtime da Edge (Deno).
import * as XLSX from "npm:xlsx@0.18.5";

const CORS_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const MAX_ARQUIVOS = 10;
const MAX_CHARS_TEXTO = 40000;
const TIMEOUT_MS = 40000;

interface ArquivoNormalizado {
  mime: string;
  data: string; // base64
  nome: string;
}

interface ParadaExtraida {
  sequencia: number;
  numero_nota: string;
  numero_pedido: string;
  destinatario: string;
  endereco: string;
  numero: string;
  complemento: string;
  bairro: string;
  cep: string;
  cidade: string;
  uf: string;
  volumes: number;
  peso_kg: number;
  valor_nf: number;
  distancia_km: number;
  frete_item: number;
  observacao: string;
  confianca_leitura: "alta" | "media" | "baixa";
  campos_pendentes: string[];
}

interface CabecalhoExtraido {
  numero_romaneio: string;
  data: string;
  veiculo_placa: string;
  km_total: number;
  valor_frete_cliente: number;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: CORS_HEADERS });
}

function texto(v: unknown): string {
  if (v == null) return "";
  return String(v).trim();
}

function inteiro(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0;
}

function numero(v: unknown): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const bruto = texto(v).replace(/[^\d,.-]/g, "");
  if (!bruto) return 0;
  // 1.234,56 -> 1234.56 | 1234.56 -> 1234.56
  const normalizado = bruto.includes(",")
    ? bruto.replace(/\./g, "").replace(",", ".")
    : bruto;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : 0;
}

function bytesParaBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ParaBytes(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function ehPlanilha(mime: string, nome: string): boolean {
  const m = mime.toLowerCase();
  const n = nome.toLowerCase();
  return (
    m.includes("spreadsheetml") ||
    m.includes("ms-excel") ||
    m === "text/csv" ||
    m === "application/csv" ||
    n.endsWith(".xlsx") ||
    n.endsWith(".xls") ||
    n.endsWith(".csv")
  );
}

function ehCsv(mime: string, nome: string): boolean {
  const m = mime.toLowerCase();
  return m === "text/csv" || m === "application/csv" || nome.toLowerCase().endsWith(".csv");
}

function planilhaParaTexto(arquivo: ArquivoNormalizado): string {
  const bytes = base64ParaBytes(arquivo.data);
  if (ehCsv(arquivo.mime, arquivo.nome)) {
    return new TextDecoder("utf-8").decode(bytes);
  }
  const wb = XLSX.read(bytes, { type: "array", dense: true });
  const partes: string[] = [];
  for (const nomeAba of wb.SheetNames) {
    const ws = wb.Sheets[nomeAba];
    if (!ws) continue;
    const csv = XLSX.utils.sheet_to_csv(ws, { FS: ";", RS: "\n", blankrows: false });
    partes.push(`### ABA: ${nomeAba}\n${csv}`);
  }
  return partes.join("\n\n");
}

async function normalizarArquivo(entrada: {
  nome?: unknown;
  mime?: unknown;
  base64?: unknown;
  conteudo?: unknown;
}): Promise<ArquivoNormalizado | null> {
  const nome = texto(entrada.nome) || "arquivo";
  const raw = texto(entrada.base64 ?? entrada.conteudo);
  if (!raw) return null;
  const dataUri = raw.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (dataUri) {
    return {
      nome,
      mime: texto(entrada.mime) || dataUri[1],
      data: dataUri[2].replace(/\s/g, ""),
    };
  }
  return {
    nome,
    mime: texto(entrada.mime) || "application/octet-stream",
    data: raw.replace(/\s/g, ""),
  };
}

async function normalizarImagemUrl(entrada: string): Promise<ArquivoNormalizado | null> {
  const raw = (entrada || "").trim();
  if (!raw) return null;

  const dataUri = raw.match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (dataUri) {
    return { nome: "imagem", mime: dataUri[1], data: dataUri[2].replace(/\s/g, "") };
  }

  if (/^https?:\/\//i.test(raw)) {
    const resp = await fetch(raw);
    if (!resp.ok) throw new Error(`Falha ao baixar imagem (HTTP ${resp.status}).`);
    const mime = (resp.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    const buf = new Uint8Array(await resp.arrayBuffer());
    return { nome: "imagem", mime, data: bytesParaBase64(buf) };
  }

  if (/^[A-Za-z0-9+/=\s]+$/.test(raw) && raw.length > 100) {
    return { nome: "imagem", mime: "image/jpeg", data: raw.replace(/\s/g, "") };
  }
  return null;
}

const PROMPT = `Você é um especialista sênior em operações logísticas de transporte.
Analise o documento fornecido (foto/print de romaneio, autorização de carregamento,
nota fiscal, canhoto, PDF ou planilha de entregas) e extraia o CABEÇALHO e TODAS as
paradas de entrega/coleta legíveis.

Responda APENAS com JSON válido, sem markdown, neste formato exato:
{
  "cabecalho": {
    "numero_romaneio": "string (romaneio/OC)",
    "data": "YYYY-MM-DD ou string vazia",
    "veiculo_placa": "string",
    "km_total": 0,
    "valor_frete_cliente": 0
  },
  "paradas": [
    {
      "sequencia": 1,
      "numero_nota": "string",
      "numero_pedido": "string",
      "destinatario": "string",
      "endereco": "logradouro/rua",
      "numero": "string",
      "complemento": "string",
      "bairro": "string",
      "cep": "00000-000",
      "cidade": "string",
      "uf": "SP",
      "volumes": 0,
      "peso_kg": 0,
      "valor_nf": 0,
      "distancia_km": 0,
      "frete_item": 0,
      "observacao": "string",
      "confianca_leitura": "alta | media | baixa",
      "campos_pendentes": []
    }
  ]
}

Regras obrigatórias:
- "valor_frete_cliente" é a RECEITA cobrada do CLIENTE (frete total do romaneio) e NUNCA o repasse do motorista.
- NUNCA invente dados. Deixe vazio/0 e liste o campo em "campos_pendentes".
- "uf" com 2 letras maiúsculas; "cep" mantendo o formato lido (ex.: 05016-000).
- "peso_kg"/"volumes"/"valor_nf"/"distancia_km"/"frete_item"/"km_total" numéricos (0 quando ausente).
- Se o documento for uma planilha em texto, use os cabeçalhos das colunas para mapear os campos.
- Ordene as paradas na sequência do documento (1..N).
- Se não houver nenhuma parada legível, retorne { "cabecalho": {...}, "paradas": [] }.`;

function limparFences(t: string): string {
  return t
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function extrairJson(t: string): unknown | null {
  if (!t) return null;
  const limpo = limparFences(t);
  try {
    return JSON.parse(limpo);
  } catch {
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
  arquivos: Array<{ mime: string; data: string }>,
  prompt: string,
  key: string,
  timeoutMs: number,
): Promise<string> {
  const parts: Record<string, unknown>[] = [{ text: prompt }];
  for (const a of arquivos) {
    parts.push({ inline_data: { mime_type: a.mime, data: a.data } });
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
            maxOutputTokens: 8192,
            responseMimeType: "application/json",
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

async function chamarGemini(
  arquivos: Array<{ mime: string; data: string }>,
  prompt: string,
): Promise<string> {
  const key = Deno.env.get("GEMINI_API_KEY") || "";
  if (!key) throw new Error("GEMINI_API_KEY não configurada.");

  const modelEnv = (Deno.env.get("GEMINI_MODEL") || "").replace(/^models\//, "").trim();
  const candidatos = [
    modelEnv,
    "gemini-2.5-flash",
    "gemini-flash-latest",
    "gemini-2.0-flash",
  ].filter((m, idx, arr) => !!m && arr.indexOf(m) === idx);

  const erros: string[] = [];
  const deadline = Date.now() + 115000;
  for (const modelo of candidatos) {
    const restante = deadline - Date.now();
    if (restante <= 5000) {
      erros.push("orçamento de tempo esgotado");
      break;
    }
    try {
      const t = await chamarGeminiModelo(modelo, arquivos, prompt, key, Math.min(TIMEOUT_MS, restante));
      if (t) return t;
      erros.push(`${modelo}: conteúdo vazio`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      erros.push(`${modelo}: ${msg}`);
      console.warn(`[extrair-romaneio-ia] Modelo Gemini falhou (${modelo}); tentando próximo.`);
    }
  }
  throw new Error(erros.join(" | ") || "Nenhum modelo Gemini disponível.");
}

async function chamarOpenAI(
  arquivos: Array<{ mime: string; data: string }>,
  prompt: string,
): Promise<string> {
  const key = Deno.env.get("OPENAI_API_KEY") || "";
  if (!key) throw new Error("OPENAI_API_KEY não configurada.");
  const model = Deno.env.get("OPENAI_MODEL") || "gpt-4o-mini";

  const content: Record<string, unknown>[] = [{ type: "text", text: prompt }];
  for (const a of arquivos) {
    if (!a.mime.startsWith("image/")) continue;
    content.push({
      type: "image_url",
      image_url: { url: `data:${a.mime};base64,${a.data}` },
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

function normalizarCabecalho(raw: Record<string, unknown> | null): CabecalhoExtraido {
  const c = (raw || {}) as Record<string, unknown>;
  return {
    numero_romaneio: texto(c.numero_romaneio ?? c.romaneio ?? c.oc),
    data: texto(c.data),
    veiculo_placa: texto(c.veiculo_placa ?? c.placa),
    km_total: numero(c.km_total ?? c.km),
    valor_frete_cliente: numero(c.valor_frete_cliente ?? c.valor_frete ?? c.frete_total ?? c.valor_total),
  };
}

function normalizarParada(raw: Record<string, unknown>, idx: number): ParadaExtraida {
  const confRaw = texto(raw?.confianca_leitura).toLowerCase();
  const confianca: "alta" | "media" | "baixa" =
    confRaw === "alta" || confRaw === "media" || confRaw === "baixa" ? confRaw : "baixa";

  const ordemNum = Number(raw?.sequencia ?? raw?.ordem);
  const parada: ParadaExtraida = {
    sequencia: Number.isFinite(ordemNum) && ordemNum > 0 ? Math.floor(ordemNum) : idx + 1,
    numero_nota: texto(raw?.numero_nota ?? raw?.nota_fiscal ?? raw?.nf),
    numero_pedido: texto(raw?.numero_pedido ?? raw?.pedido),
    destinatario: texto(raw?.destinatario ?? raw?.cliente),
    endereco: texto(raw?.endereco ?? raw?.logradouro),
    numero: texto(raw?.numero),
    complemento: texto(raw?.complemento),
    bairro: texto(raw?.bairro),
    cep: texto(raw?.cep),
    cidade: texto(raw?.cidade ?? raw?.municipio),
    uf: texto(raw?.uf ?? raw?.estado).toUpperCase().slice(0, 2),
    volumes: inteiro(raw?.volumes),
    peso_kg: numero(raw?.peso_kg ?? raw?.peso),
    valor_nf: numero(raw?.valor_nf ?? raw?.valor_nota),
    distancia_km: numero(raw?.distancia_km ?? raw?.km),
    frete_item: numero(raw?.frete_item ?? raw?.frete),
    observacao: texto(raw?.observacao ?? raw?.observacoes),
    confianca_leitura: confianca,
    campos_pendentes: Array.isArray(raw?.campos_pendentes)
      ? (raw.campos_pendentes as unknown[]).map((c) => texto(c)).filter(Boolean)
      : [],
  };

  const obrigatorios = ["destinatario", "endereco", "numero", "bairro", "cidade", "uf", "cep"];
  for (const campo of obrigatorios) {
    const valor = parada[campo as keyof ParadaExtraida] as unknown;
    if (!valor && !parada.campos_pendentes.includes(campo)) {
      parada.campos_pendentes.push(campo);
    }
    if (valor) {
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
    .sort((a, b) => a.sequencia - b.sequencia);
}

serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido. Use POST." }, 405);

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

    let body: {
      arquivos?: unknown;
      imagens?: unknown;
      planilha_texto?: unknown;
    };
    try {
      body = await req.json();
    } catch {
      return json({ ok: false, error: "JSON inválido." }, 400);
    }

    const arquivosRaw = Array.isArray(body?.arquivos) ? (body.arquivos as unknown[]) : [];
    const imagensRaw = Array.isArray(body?.imagens) ? (body.imagens as unknown[]) : [];
    const planilhaTexto = texto(body?.planilha_texto);

    const arquivos: ArquivoNormalizado[] = [];
    for (const entrada of arquivosRaw.slice(0, MAX_ARQUIVOS)) {
      if (!entrada || typeof entrada !== "object") continue;
      const normalizado = await normalizarArquivo(entrada as Record<string, unknown>);
      if (normalizado) arquivos.push(normalizado);
    }
    for (const entrada of imagensRaw.slice(0, MAX_ARQUIVOS)) {
      const normalizado = await normalizarImagemUrl(texto(entrada));
      if (normalizado) arquivos.push(normalizado);
    }

    // Extrai texto de planilhas e mantém imagens/PDF para o multimodal.
    const textosPlanilha: string[] = [];
    if (planilhaTexto) textosPlanilha.push(planilhaTexto);
    const arquivosMultimodal: Array<{ mime: string; data: string }> = [];
    for (const a of arquivos) {
      if (ehPlanilha(a.mime, a.nome)) {
        try {
          textosPlanilha.push(planilhaParaTexto(a));
        } catch (e) {
          console.warn("[extrair-romaneio-ia] Falha ao parsear planilha:", e instanceof Error ? e.message : e);
        }
      } else {
        arquivosMultimodal.push({ mime: a.mime, data: a.data });
      }
    }

    if (arquivosMultimodal.length === 0 && textosPlanilha.length === 0) {
      return json(
        { ok: false, error: "Envie ao menos uma foto, PDF ou planilha em 'arquivos'." },
        400,
      );
    }

    const temGemini = !!Deno.env.get("GEMINI_API_KEY");
    const temOpenAI = !!Deno.env.get("OPENAI_API_KEY");
    if (!temGemini && !temOpenAI) {
      return json(
        { ok: false, error: "Nenhum provedor de IA configurado (GEMINI_API_KEY/OPENAI_API_KEY)." },
        503,
      );
    }

    let conteudoTexto = textosPlanilha.join("\n\n").slice(0, MAX_CHARS_TEXTO);
    const prompt = `${PROMPT}

Total de arquivos multimodais: ${arquivosMultimodal.length}.
${conteudoTexto ? `\nConteúdo textual das planilhas:\n${conteudoTexto}` : ""}`;

    let provider = "gemini";
    let textoResposta = "";
    let erroGemini = "";

    if (temGemini) {
      try {
        textoResposta = await chamarGemini(arquivosMultimodal, prompt);
      } catch (e) {
        erroGemini = e instanceof Error ? e.message : String(e);
        console.warn("[extrair-romaneio-ia] Gemini falhou:", erroGemini);
        // Se só havia planilha (sem multimodal), tenta só texto como fallback.
        if (arquivosMultimodal.length === 0 && conteudoTexto) {
          try {
            textoResposta = await chamarGemini([], prompt);
          } catch (e2) {
            erroGemini += " | " + (e2 instanceof Error ? e2.message : String(e2));
          }
        }
      }
    }
    if (!textoResposta && temOpenAI) {
      provider = "openai";
      textoResposta = await chamarOpenAI(arquivosMultimodal, prompt);
    }
    if (!textoResposta) {
      return json({ ok: false, error: "A IA não retornou conteúdo.", detalhe: erroGemini || null }, 502);
    }

    const payload = extrairJson(textoResposta);
    if (!payload) {
      return json(
        { ok: false, error: "A IA não retornou JSON válido.", bruto: textoResposta.slice(0, 600) },
        502,
      );
    }

    const obj = payload as Record<string, unknown>;
    const cabecalho = normalizarCabecalho(
      obj?.cabecalho && typeof obj.cabecalho === "object"
        ? (obj.cabecalho as Record<string, unknown>)
        : null,
    );
    const paradas = normalizarParadas(payload);

    return json({
      ok: true,
      cabecalho,
      paradas,
      total: paradas.length,
      provider,
      arquivos_processados: arquivos.length,
      planilhas_processadas: textosPlanilha.length,
      gerado_em: new Date().toISOString(),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro interno.";
    console.error("[extrair-romaneio-ia] Erro:", msg);
    return json({ ok: false, error: msg }, 500);
  }
});
