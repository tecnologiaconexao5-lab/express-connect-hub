/**
 * Compatibilidade: delega para a validação centralizada em `adminPassword.ts`.
 * Padrão oficial: "admin123" (sempre aceito) + senha customizada explícita opcional.
 */
export {
  SENHA_EXCLUSAO_ADMIN_PADRAO as SENHA_EXCLUSAO_ADMIN,
  validarSenhaExclusaoAdmin as senhaExclusaoValida,
  validarSenhaExclusaoAdmin,
  carregarSenhaExclusaoAdminConfigurada,
} from "./adminPassword";
