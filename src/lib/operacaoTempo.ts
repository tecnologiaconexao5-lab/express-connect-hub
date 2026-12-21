/**
 * Tempo operacional — tratamento único de fusos para relatório executivo.
 *
 * - Timestamp com offset/Z: instante real convertido para America/Sao_Paulo.
 * - Timestamp sem offset: horário local legado de São Paulo (nunca deslocar -3h).
 * - Timestamp com Z gravado com relógio local (legado App): quando a referência
 *   (parada/created_at) está ~3h à frente, o relógio gravado é local BRT e é
 *   interpretado como São Paulo (evita o desvio de -3h duas vezes).
 */
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

export const FUSO_OPERACAO = "America/Sao_Paulo";

const COMPONENTES_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:Z|[+-]\d{2}:?\d{2})?$/i;
const TZ_RE = /(Z|[+-]\d{2}:?\d{2})$/i;
const LEGADO_MIN_MINUTOS = 150; // 2h30
const LEGADO_MAX_MINUTOS = 210; // 3h30

function montarWallClockISO(texto: string): string | null {
  const m = COMPONENTES_RE.exec(texto.trim());
  if (!m) return null;
  const ms = m[7] ? `.${m[7].slice(0, 3).padEnd(3, "0")}` : "";
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6] || "00"}${ms}`;
}

function parseBase(texto: string): Date | null {
  const t = texto.trim();
  if (!t) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const d = fromZonedTime(`${t}T12:00:00`, FUSO_OPERACAO);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (!TZ_RE.test(t)) {
    const wall = montarWallClockISO(t);
    if (!wall) return null;
    const d = fromZonedTime(wall, FUSO_OPERACAO);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseOperacaoTimestamp(
  valor: string | null | undefined,
  referencia?: string | null,
): Date | null {
  const texto = String(valor ?? "").trim();
  if (!texto) return null;
  const d = parseBase(texto);
  if (!d) return null;
  if (!referencia || !TZ_RE.test(texto)) return d;

  const ref = parseBase(String(referencia ?? "").trim());
  if (!ref) return d;
  const diffMin = (ref.getTime() - d.getTime()) / 60000;
  if (diffMin >= LEGADO_MIN_MINUTOS && diffMin <= LEGADO_MAX_MINUTOS) {
    const wall = montarWallClockISO(texto);
    if (wall) {
      const corrigido = fromZonedTime(wall, FUSO_OPERACAO);
      if (!Number.isNaN(corrigido.getTime())) return corrigido;
    }
  }
  return d;
}

/**
 * Normaliza um timestamp para ISO UTC consistente. Se o valor for um timestamp
 * com Z/offset gravado com relógio local (legado App) e alguma referência
 * (parada/created_at) estiver ~3h à frente, corrige para o instante real.
 */
export function normalizarTimestampOperacao(
  valor: string | null | undefined,
  referencias: Array<string | null | undefined> = [],
): string | null {
  const texto = String(valor ?? "").trim();
  if (!texto) return null;
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(texto)) return texto;
  const base = parseBase(texto);
  if (!base) return null;
  for (const ref of referencias) {
    const refTxt = String(ref ?? "").trim();
    if (!refTxt) continue;
    const comRef = parseOperacaoTimestamp(texto, refTxt);
    if (comRef && comRef.getTime() !== base.getTime()) return comRef.toISOString();
  }
  return base.toISOString();
}

export function formatarHoraOperacaoSP(
  valor: string | null | undefined,
  referencia?: string | null,
): string {
  const bruto = String(valor ?? "").trim();
  if (!bruto) return "—";
  if (/^\d{2}:\d{2}/.test(bruto)) return bruto.slice(0, 5);
  const d = parseOperacaoTimestamp(bruto, referencia);
  if (!d) return "—";
  return formatInTimeZone(d, FUSO_OPERACAO, "HH:mm");
}

export function formatarDataHoraOperacaoSP(
  valor: string | null | undefined,
  referencia?: string | null,
): string {
  const d = parseOperacaoTimestamp(String(valor ?? "").trim(), referencia);
  if (!d) return "—";
  return formatInTimeZone(d, FUSO_OPERACAO, "dd/MM/yyyy, HH:mm");
}

export function formatarDataHoraChecklistSP(valor: string | null | undefined): string {
  const d = parseOperacaoTimestamp(String(valor ?? "").trim());
  if (!d) return "—";
  return formatInTimeZone(d, FUSO_OPERACAO, "dd/MM/yyyy 'às' HH:mm");
}
