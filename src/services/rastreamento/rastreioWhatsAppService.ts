/**
 * rastreioWhatsAppService.ts
 * Serviço cliente do RASTREIO OFICIAL POR WHATSAPP (estilo Mercado Livre).
 *
 * Centraliza:
 *  - templates oficiais da Conexão Express por marco da OS;
 *  - normalização do telefone (DDI 55);
 *  - resolução do telefone da parada (telefone da parada → WhatsApp do cliente);
 *  - disparo real via Edge Function `whatsapp-rastreio` (Evolution API);
 *  - leitura do último envio registrado em `communication_events`.
 */
import { supabase } from "@/lib/supabase";
import { gerarLinkRastreio } from "@/services/rastreamento/trackingService";

export type MarcoRastreio =
  | "saiu_para_entrega"
  | "chegou_no_local"
  | "entrega_concluida"
  | "teste";

export interface DadosMensagemRastreio {
  numeroOS?: string | null;
  destino?: string | null;
  janela?: string | null;
  recebedor?: string | null;
  hora?: string | null;
  linkRastreio?: string | null;
}

export interface ResultadoEnvioRastreio {
  ok: boolean;
  status: "enviado" | "falhou" | "ignorado";
  motivo?: string;
  sentAt?: string | null;
  hora?: string;
  telefone?: string;
}

export interface UltimoEnvioRastreio {
  marco: string;
  sentAt: string;
  telefone?: string | null;
  motivo?: string | null;
}

/** Normaliza para o padrão WhatsApp/Evolution: apenas dígitos com DDI 55. */
export function normalizarTelefoneWhatsApp(raw?: string | null): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return "";
  d = d.replace(/^0+/, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d;
  return d;
}

/** Telefone da parada com fallback para o WhatsApp do cliente. */
export function telefoneRastreioDaParada(
  parada: Record<string, unknown> | null | undefined,
  whatsappCliente?: string | null,
): string {
  const p = parada || {};
  const candidatos = [
    p.telefone,
    p.telefoneRastreio,
    p.telefone_rastreio,
    p.contatoTelefone,
    p.contato_telefone,
    p.telefone_contato,
    whatsappCliente,
  ];
  for (const c of candidatos) {
    const normalizado = normalizarTelefoneWhatsApp(c as string | null | undefined);
    if (normalizado && (normalizado.length === 12 || normalizado.length === 13)) return normalizado;
  }
  return "";
}

/** Indica se a parada optou por receber rastreio por WhatsApp. */
export function paradaQuerRastreio(parada: Record<string, unknown> | null | undefined): boolean {
  const p = parada || {};
  return Boolean(p.notificarWhatsApp ?? p.notificar_whatsapp);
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

/** Templates oficiais de rastreio da Conexão Express. */
export function gerarMensagemRastreio(marco: MarcoRastreio, dados: DadosMensagemRastreio): string {
  const numero = String(dados.numeroOS || "").trim() || "—";
  if (marco === "saiu_para_entrega") {
    const destino = String(dados.destino || "").trim();
    const janela = String(dados.janela || "").trim();
    const link = String(dados.linkRastreio || "").trim();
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
    const recebedor = String(dados.recebedor || "").trim();
    const hora = String(dados.hora || "").trim() || horaSaoPaulo();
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

function marcoDoEventoLabel(marco: string): string {
  switch (marco) {
    case "saiu_para_entrega":
      return "Saiu para entrega";
    case "chegou_no_local":
      return "Chegou no local";
    case "entrega_concluida":
      return "Entrega concluída";
    case "teste":
      return "Teste";
    default:
      return marco;
  }
}

/** Mapeia event_type do App do Motorista → marco de rastreio. */
export function marcoDoEventoApp(eventType?: string | null): MarcoRastreio | null {
  const t = String(eventType || "").trim();
  if (t === "route_started") return "saiu_para_entrega";
  if (t === "arrived_delivery") return "chegou_no_local";
  if (t === "pod_sent" || t === "operation_finished") return "entrega_concluida";
  return null;
}

function formatarJanela(parada: Record<string, unknown> | null | undefined): string | null {
  const p = parada || {};
  const inicio = String(p.janelaInicio ?? p.janela_inicio ?? "").trim();
  const fim = String(p.janelaFim ?? p.janela_fim ?? "").trim();
  if (inicio && fim) return `${inicio} às ${fim}`;
  return inicio || fim || null;
}

export interface DispararRastreioParams {
  osId?: string | null;
  alocacaoId?: string | null;
  marco: MarcoRastreio;
  telefone?: string | null;
  numeroOS?: string | null;
  destino?: string | null;
  janela?: string | null;
  recebedor?: string | null;
  hora?: string | null;
  /** Cria/reaproveita o link público de rastreio (marcos de deslocamento). */
  gerarLink?: boolean;
  /** Ignora deduplicação (usado pelo botão de teste). */
  forcar?: boolean;
}

/**
 * Dispara o rastreio via Edge Function `whatsapp-rastreio`.
 * Nunca lança — devolve sempre um resultado tipado.
 */
export async function dispararRastreioWhatsApp(
  params: DispararRastreioParams,
): Promise<ResultadoEnvioRastreio> {
  const telefone = normalizarTelefoneWhatsApp(params.telefone);
  if (!telefone || (telefone.length !== 12 && telefone.length !== 13)) {
    return { ok: false, status: "falhou", motivo: "Telefone de WhatsApp inválido ou ausente." };
  }

  let linkRastreio: string | null = null;
  if (params.gerarLink && params.osId) {
    try {
      const link = await gerarLinkRastreio(params.osId);
      linkRastreio = link?.link || null;
    } catch {
      linkRastreio = null;
    }
  }

  const body = {
    os_id: params.osId || null,
    alocacao_id: params.alocacaoId || null,
    marco: params.marco,
    telefone,
    numero_os: params.numeroOS || null,
    destino: params.destino || null,
    janela: params.janela || null,
    recebedor: params.recebedor || null,
    hora: params.hora || null,
    link_rastreio: linkRastreio,
    forcar: params.forcar ?? params.marco === "teste",
  };

  try {
    const { data, error } = await supabase.functions.invoke("whatsapp-rastreio", { body });
    let payload = data as Record<string, unknown> | null;
    if (error) {
      const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
      if (ctx?.json) {
        try {
          payload = (await ctx.json()) as Record<string, unknown>;
        } catch {
          payload = null;
        }
      }
    }
    const ok = Boolean(payload?.["ok"]);
    const statusRaw = String(payload?.["status"] || (ok ? "enviado" : "falhou"));
    const status: ResultadoEnvioRastreio["status"] =
      statusRaw === "enviado" || statusRaw === "ignorado" || statusRaw === "falhou"
        ? statusRaw
        : ok
          ? "enviado"
          : "falhou";
    return {
      ok: ok || status === "ignorado",
      status,
      motivo: (payload?.["motivo"] as string) || error?.message || undefined,
      sentAt: (payload?.["sent_at"] as string) || null,
      hora: (payload?.["hora"] as string) || undefined,
      telefone,
    };
  } catch (err) {
    return {
      ok: false,
      status: "falhou",
      motivo: err instanceof Error ? err.message : "Falha ao chamar a função de rastreio.",
    };
  }
}

/** Último envio de rastreio registrado para a OS (para o indicador de UI). */
export async function buscarUltimoEnvioRastreio(
  osId: string,
  marco?: MarcoRastreio,
): Promise<UltimoEnvioRastreio | null> {
  if (!osId) return null;
  let query = supabase
    .from("communication_events")
    .select("evento,status_envio,sent_at,created_at,destinatario_contato,erro")
    .eq("os_id", osId)
    .eq("publico", "destinatario")
    .like("evento", "rastreio_%")
    .order("created_at", { ascending: false })
    .limit(1);
  if (marco) query = query.eq("evento", `rastreio_${marco}`);

  const { data, error } = await query;
  if (error || !data || data.length === 0) return null;
  const row = data[0] as Record<string, unknown>;
  return {
    marco: String(row.evento || "").replace(/^rastreio_/, ""),
    sentAt: String(row.sent_at || row.created_at || ""),
    telefone: (row.destinatario_contato as string) || null,
    motivo: (row.erro as string) || null,
  };
}

export function formatarIndicadorEnvio(
  resultado: ResultadoEnvioRastreio | UltimoEnvioRastreio | null | undefined,
): string {
  if (!resultado) return "";
  const enviado = "ok" in resultado ? resultado.ok && resultado.status !== "falhou" : true;
  if (!enviado) {
    const motivo = "motivo" in resultado ? resultado.motivo : undefined;
    return motivo ? `Falha no envio: ${motivo}` : "Falha no envio";
  }
  const sentAt = "sentAt" in resultado ? resultado.sentAt : resultado.sentAt;
  const hora = sentAt ? horaSaoPaulo(sentAt) : ("hora" in resultado ? resultado.hora : undefined);
  const marco = "marco" in resultado ? resultado.marco : "";
  const label = marco ? `${marcoDoEventoLabel(marco)} · ` : "";
  return `${label}Enviado às ${hora || horaSaoPaulo()}`;
}
