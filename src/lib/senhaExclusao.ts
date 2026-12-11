/**
 * Senha padronizada de exclusão administrativa.
 *
 * A exclusão de cadastros (Prestadores, Clientes, etc.) aceita:
 *  - a senha fixa abaixo (`SENHA_EXCLUSAO_ADMIN`), padronizada pela operação; ou
 *  - o valor configurado em `configuracoes_sistema.senha_admin` (quando existir).
 *
 * O comportamento é "fail-closed": sem senha válida, a exclusão é bloqueada.
 */
export const SENHA_EXCLUSAO_ADMIN = "Jususnossocaminho";

export function senhaExclusaoValida(
  entrada: string,
  senhaConfigurada?: string | null
): boolean {
  const senha = (entrada || "").trim();
  if (!senha) return false;
  if (senha === SENHA_EXCLUSAO_ADMIN) return true;
  if (senhaConfigurada && senha === String(senhaConfigurada)) return true;
  return false;
}
