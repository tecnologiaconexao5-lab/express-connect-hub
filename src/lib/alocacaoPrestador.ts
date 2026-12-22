/**
 * Regras puras da alocação rápida de prestador (modal "Alocar Prestador").
 */

export const STATUS_PERMITEM_ALOCACAO = [
  "rascunho",
  "em_analise",
  "pendente",
  "aberta",
  "agendada",
] as const;

export type StatusPosAlocacao = "alocado" | "em_rota";

/**
 * Retorna o status que será persistido na OS ao alocar:
 *  - Alocado -> exatamente 'alocado'; Em Rota -> exatamente 'em_rota';
 *  - somente nas fases iniciais; status mais avançados são preservados.
 */
export function resolverStatusAposAlocacao(
  statusAtual: string | null | undefined,
  statusSelecionado: StatusPosAlocacao,
): string {
  const atual = String(statusAtual || "").toLowerCase().trim();
  if ((STATUS_PERMITEM_ALOCACAO as readonly string[]).includes(atual)) {
    return statusSelecionado;
  }
  return statusAtual || "";
}
