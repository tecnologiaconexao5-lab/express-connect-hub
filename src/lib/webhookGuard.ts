/**
 * Guard de webhooks no browser.
 * Impede que builds com VITE_N8N_WEBHOOK_* apontando para localhost/IP privado
 * disparem requests inúteis (ERR_CONNECTION_REFUSED) quando o app está rodando
 * fora de localhost. Loga no máximo uma vez por origem+host via console.debug.
 */

const avisosEmitidos = new Set<string>();

function normalizarHost(hostname: string): string {
  return String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
}

export function ehHostLocalOuPrivado(hostname: string): boolean {
  const h = normalizarHost(hostname);
  if (!h) return false;
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "0.0.0.0") return true;
  if (h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^(fc|fd|fe80:)/i.test(h)) return true;
  return false;
}

export function appEmLocalhost(locationLike?: { hostname?: string } | null): boolean {
  const loc = locationLike ?? (typeof window !== "undefined" ? window.location : null);
  const host = normalizarHost(loc?.hostname || "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export interface ResultadoGuardWebhook {
  permitido: boolean;
  motivo?: string;
}

export function validarUrlWebhookBrowser(
  url: string | null | undefined,
  origem: string,
  locationLike?: { hostname?: string } | null,
): ResultadoGuardWebhook {
  const bruto = String(url ?? "").trim();
  if (!bruto) return { permitido: false, motivo: "Webhook URL não configurada" };

  let parsed: URL;
  try {
    parsed = new URL(bruto);
  } catch {
    return { permitido: false, motivo: "Webhook URL inválida" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { permitido: false, motivo: "Webhook URL com protocolo não suportado" };
  }

  if (ehHostLocalOuPrivado(parsed.hostname) && !appEmLocalhost(locationLike)) {
    const chave = `${origem}|${normalizarHost(parsed.hostname)}`;
    if (!avisosEmitidos.has(chave)) {
      avisosEmitidos.add(chave);
      console.debug(
        `[webhookGuard] Disparo bloqueado para host local/privado (${origem}); configure uma URL pública HTTPS ou rode o app em localhost.`,
      );
    }
    return { permitido: false, motivo: "Webhook local/privado bloqueado no browser" };
  }

  return { permitido: true };
}

export function resetWebhookGuardAvisos(): void {
  avisosEmitidos.clear();
}
