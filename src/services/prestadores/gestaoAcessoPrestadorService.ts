import { supabase } from "@/lib/supabase";

export type AcaoGestaoAcessoPrestador =
  | "consultar"
  | "gerar_credenciais"
  | "ativar_e_gerar_credenciais"
  | "bloquear"
  | "desbloquear"
  | "reenviar_credenciais"
  | "definir_senha_manual"
  | "revelar_senha";

interface GestaoAcessoPrestadorInput {
  acao: AcaoGestaoAcessoPrestador;
  prestadorId: string;
  email?: string;
  senha?: string;
}

interface GestaoAcessoPrestadorResult {
  ok: true;
  mensagem: string;
  email: string | null;
  contaExiste: boolean;
  senhaTemporaria?: string;
  senha?: string | null;
  status?: string;
  liberadoApp?: boolean;
  acessoEmail?: string | null;
  acessoSenhaDefinidaEm?: string | null;
  acessoSenhaTipo?: string | null;
  acessoSenhaDefinidaPor?: string | null;
  cofreDisponivel?: boolean;
  cofreChaveConfigurada?: boolean;
  avisoCofre?: string | null;
}

interface GestaoAcessoPrestadorError {
  error?: string;
}

/**
 * Obtém um access token válido, tentando renovar a sessão antes de cair
 * para a sessão em memória.
 */
async function obterAccessTokenAtual(): Promise<string | null> {
  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (!error && data.session?.access_token) return data.session.access_token;
  } catch {
    // Sem refresh token válido — tenta a sessão corrente abaixo.
  }
  try {
    const { data } = await supabase.auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

function invocarEdge<T>(input: GestaoAcessoPrestadorInput, accessToken: string | null) {
  return supabase.functions.invoke<T>("gestao-acesso-prestador", {
    body: {
      acao: input.acao,
      prestador_id: input.prestadorId,
      email: input.email,
      senha: input.senha,
    },
    ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}),
  });
}

/** Detecta 401 (sessão inválida/expirada) para forçar refresh + retry. */
function ehNaoAutorizado(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const ctx = (error as { context?: unknown }).context;
  if (ctx instanceof Response) return ctx.status === 401;
  const msg = (error as { message?: string }).message || "";
  return /\b401\b|sess[ãa]o inv[áa]lida|expirad/i.test(msg);
}

export async function gerirAcessoPrestador(
  input: GestaoAcessoPrestadorInput,
): Promise<GestaoAcessoPrestadorResult> {
  // Garante um token fresco: o token em memória pode ter expirado e a Edge Function
  // valida o JWT do usuário (autorizarOperador). Sem isto o invoke devolve 401
  // "Sessão inválida ou expirada.".
  let accessToken = await obterAccessTokenAtual();
  type Resposta = GestaoAcessoPrestadorResult | GestaoAcessoPrestadorError;
  let { data, error } = await invocarEdge<Resposta>(input, accessToken);

  // Retry único: renova a sessão e reenvia com o novo bearer token.
  if (error && ehNaoAutorizado(error)) {
    try {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed.session?.access_token) accessToken = refreshed.session.access_token;
    } catch {
      // mantém o token atual
    }
    ({ data, error } = await invocarEdge<Resposta>(input, accessToken));
  }

  if (error) {
    let responseError = data && "error" in data ? data.error : undefined;
    const context = "context" in error ? error.context : undefined;
    if (!responseError && context instanceof Response) {
      try {
        const body = await context.clone().json() as GestaoAcessoPrestadorError;
        responseError = body.error;
      } catch {
        responseError = undefined;
      }
    }
    throw new Error(responseError || error.message || "Falha na gestão de acesso do prestador.");
  }
  if (!data || !("ok" in data) || data.ok !== true) {
    throw new Error((data && "error" in data && data.error) || "A Edge Function não confirmou a operação.");
  }
  return data;
}
