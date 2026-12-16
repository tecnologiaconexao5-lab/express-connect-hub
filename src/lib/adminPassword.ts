// ============================================================================
// adminPassword.ts
//
// Validação centralizada da senha de exclusão/inativação administrativa.
// Padrão oficial: "admin123" (sempre aceito). Mantém compatibilidade com uma
// senha customizada explícita configurada no sistema, quando existir.
// ============================================================================
import { supabase } from "@/lib/supabase";

export const SENHA_EXCLUSAO_ADMIN_PADRAO = "admin123";
export const ADMIN_PASSWORD_DEFAULT = SENHA_EXCLUSAO_ADMIN_PADRAO;

let senhaCustomizadaCache: string | null = null;

/** Define em memória uma senha customizada explícita (opcional). */
export function configurarSenhaAdminCustomizada(valor?: string | null): void {
  const limpo = String(valor ?? "").trim();
  senhaCustomizadaCache = limpo || null;
}

/** Retorna a senha customizada explicitamente configurada, se houver. */
export function obterSenhaAdminCustomizada(): string | null {
  return senhaCustomizadaCache;
}

/**
 * Valida a senha digitada para exclusão/inativação administrativa.
 * - Sempre aceita "admin123" (padrão oficial), com `.trim()` na entrada.
 * - Aceita também uma senha customizada explícita, se informada/ configurada.
 */
export function validarSenhaExclusaoAdmin(
  senhaDigitada: string,
  senhaCustomizadaExplicita?: string | null,
): boolean {
  const senha = String(senhaDigitada ?? "").trim();
  if (!senha) return false;
  if (senha === SENHA_EXCLUSAO_ADMIN_PADRAO) return true;
  const custom = String(senhaCustomizadaExplicita ?? senhaCustomizadaCache ?? "").trim();
  if (custom && senha === custom) return true;
  return false;
}

/** Carrega a senha customizada explícita (configuracoes_sistema / parametros_sistema). */
export async function carregarSenhaExclusaoAdminConfigurada(): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from("configuracoes_sistema")
      .select("valor")
      .eq("chave", "senha_admin")
      .maybeSingle();
    if (!error && data?.valor != null) {
      const valor = typeof data.valor === "string" ? data.valor : String(data.valor);
      if (valor.trim()) {
        configurarSenhaAdminCustomizada(valor);
        return valor.trim();
      }
    }
  } catch {
    // tabela/coluna pode não existir em algum ambiente — ignora (padrão segue admin123)
  }
  try {
    const { data, error } = await supabase
      .from("parametros_sistema")
      .select("*")
      .limit(100);
    if (!error && Array.isArray(data)) {
      const linha = data.find((row: Record<string, unknown>) => {
        const chave = String(row.chave ?? row.nome ?? row.key ?? "").toLowerCase();
        return chave === "senha_admin" || chave === "senha_exclusao_admin" || chave === "admin_password";
      });
      if (linha) {
        const valor = linha.valor ?? linha.conteudo ?? linha.value ?? linha.descricao;
        if (valor != null && String(valor).trim()) {
          const custom = String(valor).trim();
          configurarSenhaAdminCustomizada(custom);
          return custom;
        }
      }
    }
  } catch {
    // tabela opcional — ignora
  }
  return null;
}

/** Compatibilidade: alias booleano simples usado em payloads de exclusão. */
export function validarSenhaAdmin(senhaDigitada: string): boolean {
  return validarSenhaExclusaoAdmin(senhaDigitada);
}
