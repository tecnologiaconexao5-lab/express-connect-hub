import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";
import {
  criptografarPin,
  descriptografarPin,
  NOME_SECRET,
  secretCofreConfigurado,
} from "../_shared/prestadorAcessoCrypto.ts";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PAPEIS_GESTAO_ACESSO = new Set(["super_admin", "admin_tenant", "gestor", "operacional"]);
const TABELA_COFRE = "prestador_acesso_credenciais";
const TIPO_PIN = "PIN 6 dígitos";
const TIPO_LINK = "Link de redefinição";

interface Input {
  acao:
    | "consultar"
    | "gerar_credenciais"
    | "ativar_e_gerar_credenciais"
    | "bloquear"
    | "desbloquear"
    | "reenviar_credenciais"
    | "definir_senha_manual"
    | "revelar_senha";
  prestador_id: string;
  email?: string;
  senha?: string;
}

interface OperadorInfo {
  id: string;
  nome: string;
  email: string | null;
}

type AuthUser = {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
    },
  });
}

function gerarSenhaTemporaria(): string {
  const limite = 900000;
  const faixa = 0x100000000;
  const maximo = Math.floor(faixa / limite) * limite;
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= maximo);
  return String(100000 + (buffer[0] % limite));
}

function habilitarPermissoesApp(metadata: unknown): Record<string, unknown> {
  const metadataAtual =
    metadata && typeof metadata === "object" && !Array.isArray(metadata)
      ? metadata as Record<string, unknown>
      : {};
  const permissoesAtuais =
    metadataAtual.permissoes_app &&
    typeof metadataAtual.permissoes_app === "object" &&
    !Array.isArray(metadataAtual.permissoes_app)
      ? metadataAtual.permissoes_app as Record<string, unknown>
      : {};

  return {
    ...metadataAtual,
    permissoes_app: {
      ...permissoesAtuais,
      podeVerOS: true,
      podeAceitarServico: true,
      podeVerValores: true,
      podeVerHistorico: true,
      podeEnviarDocumentos: true,
      podeAtualizarCadastro: true,
      podeReceberNotificacoes: true,
    },
  };
}

function nomeDoOperador(user: AuthUser): string {
  const meta = user.user_metadata ?? {};
  const candidatos = [meta.full_name, meta.name, meta.nome, user.email];
  for (const valor of candidatos) {
    if (typeof valor === "string" && valor.trim()) return valor.trim();
  }
  return "Administrador";
}

function metadadosAcesso(
  prestador: Record<string, unknown>,
  emailFallback: string | null,
): Record<string, unknown> {
  return {
    acessoEmail: (typeof prestador.acesso_email === "string" && prestador.acesso_email) ||
      emailFallback || null,
    acessoSenhaDefinidaEm: prestador.acesso_senha_definida_em ?? null,
    acessoSenhaTipo: prestador.acesso_senha_tipo ?? null,
    acessoSenhaDefinidaPor: prestador.acesso_senha_definida_por ?? null,
  };
}

async function registrarAcessoPrestador(
  admin: SupabaseClient,
  params: {
    prestadorId: string;
    email: string;
    tipo: string;
    senha?: string;
    operador: OperadorInfo;
  },
): Promise<{ cofreDisponivel: boolean; avisoCofre: string | null; definidaEm: string }> {
  const definidaEm = new Date().toISOString();
  let cofreDisponivel = false;
  let avisoCofre: string | null = null;

  if (params.tipo === TIPO_PIN && params.senha) {
    if (!secretCofreConfigurado()) {
      avisoCofre =
        `Secret ${NOME_SECRET} não configurado no Supabase: a senha não foi guardada no cofre criptografado.`;
    } else {
      try {
        const senhaCifrada = await criptografarPin(params.senha);
        const { error: cofreError } = await admin
          .from(TABELA_COFRE)
          .upsert(
            {
              prestador_id: params.prestadorId,
              senha_cifrada: senhaCifrada,
              senha_tipo: TIPO_PIN,
              definida_em: definidaEm,
              definida_por: params.operador.nome,
              definida_por_id: params.operador.id,
              updated_at: definidaEm,
            },
            { onConflict: "prestador_id" },
          );
        if (cofreError) throw cofreError;
        cofreDisponivel = true;
      } catch (error) {
        console.error("Falha ao gravar senha do prestador no cofre criptografado:", error);
        avisoCofre = "Não foi possível guardar a senha no cofre criptografado.";
      }
    }
  }

  const { error: metaError } = await admin
    .from("prestadores")
    .update({
      acesso_email: params.email,
      acesso_senha_definida_em: definidaEm,
      acesso_senha_tipo: params.tipo,
      acesso_senha_definida_por: params.operador.nome,
      acesso_senha_definida_por_id: params.operador.id,
    })
    .eq("id", params.prestadorId);
  if (metaError) {
    throw new HttpError(500, "Não foi possível registrar os metadados de acesso do prestador.");
  }

  return { cofreDisponivel, avisoCofre, definidaEm };
}

async function limparCofreERegistrarLink(
  admin: SupabaseClient,
  params: {
    prestadorId: string;
    email: string;
    operador: OperadorInfo;
  },
): Promise<{ cofreDisponivel: boolean; avisoCofre: string | null; definidaEm: string }> {
  const { error: deleteError } = await admin
    .from(TABELA_COFRE)
    .delete()
    .eq("prestador_id", params.prestadorId);
  if (deleteError) {
    throw new HttpError(500, "Não foi possível invalidar a senha guardada no cofre.");
  }
  return registrarAcessoPrestador(admin, {
    prestadorId: params.prestadorId,
    email: params.email,
    tipo: TIPO_LINK,
    operador: params.operador,
  });
}

async function obterPrestador(
  admin: SupabaseClient,
  prestadorId: string,
  tenantIds: string[],
  superAdmin: boolean,
) {
  const { data, error } = await admin.from("prestadores").select("*").eq("id", prestadorId).maybeSingle();
  if (error) throw new HttpError(500, "Não foi possível consultar o prestador.");
  if (!data) throw new HttpError(404, "Prestador não encontrado.");
  const tenantId = typeof data.tenant_id === "string" ? data.tenant_id : null;
  if (tenantId && !superAdmin && !tenantIds.includes(tenantId)) {
    throw new HttpError(403, "Você não tem acesso a este prestador.");
  }
  return data as Record<string, unknown>;
}

async function autorizarOperador(
  req: Request,
  url: string,
  anonKey: string,
  admin: SupabaseClient,
): Promise<{ tenantIds: string[]; superAdmin: boolean; operador: OperadorInfo }> {
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) throw new HttpError(401, "Sessão não autenticada.");
  const token = authorization.slice("Bearer ".length).trim();
  if (!token) throw new HttpError(401, "Sessão não autenticada.");

  // Valida o JWT de forma autoritativa com o service role. Isto evita falsos
  // 401 "Sessão inválida ou expirada" quando o cliente do usuário não repassa
  // o header corretamente. Fallback: validação via cliente anon com o token.
  let user: AuthUser | null = null;
  try {
    const { data, error } = await admin.auth.getUser(token);
    if (!error && data.user) user = data.user as AuthUser;
  } catch {
    // segue para o fallback
  }
  if (!user) {
    try {
      const userClient = createClient(url, anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false },
      });
      const { data, error } = await userClient.auth.getUser(token);
      if (!error && data.user) user = data.user as AuthUser;
    } catch {
      // sem sessão válida
    }
  }
  if (!user) throw new HttpError(401, "Sessão inválida ou expirada.");

  const { data: memberships, error: membershipError } = await admin
    .from("tenant_usuarios")
    .select("tenant_id, papel")
    .eq("user_id", user.id)
    .eq("status", "ativo");
  if (membershipError) throw new HttpError(500, "Não foi possível validar as permissões do operador.");

  const permitted = (memberships || []).filter((row) =>
    PAPEIS_GESTAO_ACESSO.has(String(row.papel))
  );
  const operadorInfo: OperadorInfo = {
    id: user.id,
    nome: nomeDoOperador(user),
    email: user.email ?? null,
  };
  if (permitted.length > 0) {
    return {
      tenantIds: permitted.map((row) => String(row.tenant_id)),
      superAdmin: permitted.some((row) => String(row.papel) === "super_admin"),
      operador: operadorInfo,
    };
  }

  // Fallback para sessões válidas de administradores sem vínculo em
  // tenant_usuarios (ex.: usuário master criado diretamente no Auth). Usa
  // apenas app_metadata (controlado pelo servidor) — nunca user_metadata.
  const papelMeta = String(
    (user.app_metadata?.papel ?? user.app_metadata?.role ?? "") as unknown,
  ).toLowerCase();
  if (papelMeta === "super_admin" || papelMeta === "admin_master") {
    return { tenantIds: [], superAdmin: true, operador: operadorInfo };
  }

  throw new HttpError(403, "Seu perfil não pode gerenciar acessos de prestadores.");
}

function normalizarEmail(input: unknown): string {
  const email = typeof input === "string" ? input.trim().toLowerCase() : "";
  if (!EMAIL_REGEX.test(email) || email.length > 254) throw new HttpError(400, "Informe um e-mail de acesso válido.");
  return email;
}

function validarInput(value: unknown): Input {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(400, "Corpo da requisição inválido.");
  }
  const input = value as Record<string, unknown>;
  const acoes = [
    "consultar",
    "gerar_credenciais",
    "ativar_e_gerar_credenciais",
    "bloquear",
    "desbloquear",
    "reenviar_credenciais",
    "definir_senha_manual",
    "revelar_senha",
  ];
  if (typeof input.prestador_id !== "string" || !UUID_REGEX.test(input.prestador_id)) {
    throw new HttpError(400, "Identificador do prestador inválido.");
  }
  if (typeof input.acao !== "string" || !acoes.includes(input.acao)) {
    throw new HttpError(400, "Ação de acesso inválida.");
  }
  if (input.email !== undefined && typeof input.email !== "string") {
    throw new HttpError(400, "E-mail de acesso inválido.");
  }
  if (input.senha !== undefined && typeof input.senha !== "string") {
    throw new HttpError(400, "Senha inválida.");
  }
  return input as unknown as Input;
}

serve(async (req) => {
  if (req.method === "OPTIONS") return json(200, { ok: true });
  if (req.method !== "POST") return json(405, { error: "Método não permitido." });

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !serviceKey || !anonKey) {
      throw new HttpError(500, "A Edge Function não está configurada corretamente.");
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const operador = await autorizarOperador(req, url, anonKey, admin);
    const input = validarInput(await req.json());
    const prestador = await obterPrestador(admin, input.prestador_id, operador.tenantIds, operador.superAdmin);
    const authUserId = typeof prestador.auth_user_id === "string" ? prestador.auth_user_id : null;

    if (input.acao === "consultar") {
      const metaAcesso = metadadosAcesso(prestador, null);
      if (!authUserId) {
        return json(200, {
          ok: true,
          mensagem: "Conta não vinculada.",
          email: null,
          contaExiste: false,
          status: String(prestador.status || "em_analise"),
          liberadoApp: prestador.liberado_app === true,
          ...metaAcesso,
          cofreDisponivel: false,
          cofreChaveConfigurada: secretCofreConfigurado(),
        });
      }
      const { data, error } = await admin.auth.admin.getUserById(authUserId);
      if (error) throw new HttpError(500, "Não foi possível consultar a conta do aplicativo.");
      const emailAuth = data.user.email || null;
      let cofreExiste = false;
      try {
        const { data: cofre } = await admin
          .from(TABELA_COFRE)
          .select("prestador_id")
          .eq("prestador_id", input.prestador_id)
          .maybeSingle();
        cofreExiste = Boolean(cofre);
      } catch {
        cofreExiste = false;
      }
      return json(200, {
        ok: true,
        mensagem: "Acesso consultado.",
        email: emailAuth,
        contaExiste: true,
        status: String(prestador.status || "em_analise"),
        liberadoApp: prestador.liberado_app === true,
        ...metadadosAcesso(prestador, emailAuth),
        cofreDisponivel: cofreExiste && secretCofreConfigurado(),
        cofreChaveConfigurada: secretCofreConfigurado(),
      });
    }

    if (input.acao === "bloquear") {
      const { error: blockError } = await admin.from("prestadores")
        .update({ status: "bloqueado", liberado_app: false })
        .eq("id", input.prestador_id);
      if (blockError) throw new HttpError(500, "Não foi possível bloquear o acesso do prestador.");

      if (authUserId) {
        const { error: authError } = await admin.auth.admin.updateUserById(authUserId, {
          ban_duration: "876000h",
        });
        if (authError) {
          const { error: rollbackError } = await admin.from("prestadores")
            .update({
              status: String(prestador.status || "em_analise"),
              liberado_app: prestador.liberado_app === true,
              metadata: prestador.metadata ?? null,
            })
            .eq("id", input.prestador_id);
          if (rollbackError) {
            throw new HttpError(500, "O bloqueio da conta falhou e o status não pôde ser restaurado. Verifique o cadastro.");
          }
          throw new HttpError(500, "Não foi possível bloquear a conta. O status anterior foi restaurado.");
        }
      }

      return json(200, {
        ok: true,
        mensagem: "Acesso do motorista bloqueado.",
        email: null,
        contaExiste: Boolean(authUserId),
        status: "bloqueado",
        liberadoApp: false,
      });
    }

    if (input.acao === "desbloquear") {
      if (!authUserId) throw new HttpError(409, "Este prestador ainda não possui uma conta vinculada.");
      const { error } = await admin.auth.admin.updateUserById(authUserId, { ban_duration: "none" });
      if (error) throw new HttpError(500, "Não foi possível desbloquear a conta.");
      return json(200, {
        ok: true,
        mensagem: "Acesso desbloqueado.",
        email: null,
        contaExiste: true,
      });
    }

    if (input.acao === "revelar_senha") {
      if (!authUserId) throw new HttpError(409, "Este prestador ainda não possui uma conta vinculada.");
      if (!secretCofreConfigurado()) {
        return json(200, {
          ok: true,
          mensagem: "Cofre criptografado não configurado.",
          senha: null,
          email: (prestador.acesso_email as string | null) || null,
          contaExiste: true,
          ...metadadosAcesso(prestador, null),
          cofreDisponivel: false,
          cofreChaveConfigurada: false,
          avisoCofre:
            `Configure o Secret ${NOME_SECRET} no Supabase para recuperar a senha em outro dia.`,
        });
      }
      const { data: cofre, error: cofreError } = await admin
        .from(TABELA_COFRE)
        .select("senha_cifrada, senha_tipo, definida_em")
        .eq("prestador_id", input.prestador_id)
        .maybeSingle();
      if (cofreError) throw new HttpError(500, "Não foi possível consultar o cofre de senha.");
      if (!cofre) {
        throw new HttpError(404, "Nenhuma senha recuperável no cofre. Gere uma nova senha.");
      }
      let senha: string;
      try {
        senha = await descriptografarPin(String(cofre.senha_cifrada));
      } catch {
        throw new HttpError(500, "Não foi possível abrir a senha criptografada. Gere uma nova senha.");
      }
      return json(200, {
        ok: true,
        mensagem: "Senha recuperada do cofre criptografado.",
        senha,
        email: (prestador.acesso_email as string | null) || null,
        contaExiste: true,
        status: String(prestador.status || "em_analise"),
        liberadoApp: prestador.liberado_app === true,
        ...metadadosAcesso(prestador, null),
        cofreDisponivel: true,
        cofreChaveConfigurada: true,
      });
    }

    if (input.acao === "definir_senha_manual") {
      if (!authUserId) throw new HttpError(409, "Gere o login antes de definir a senha.");
      const senha = String(input.senha || "").trim();
      if (!/^[0-9]{6}$/.test(senha)) {
        throw new HttpError(400, "A senha deve ter exatamente 6 dígitos numéricos.");
      }
      let email = typeof input.email === "string" && input.email.trim()
        ? normalizarEmail(input.email)
        : "";
      if (!email) {
        const { data: authAtual, error: authAtualError } = await admin.auth.admin.getUserById(authUserId);
        if (authAtualError) throw new HttpError(500, "Não foi possível consultar a conta do aplicativo.");
        email = normalizarEmail(
          authAtual.user?.email || (prestador.acesso_email as string | null) || "",
        );
      }
      const { error: senhaError } = await admin.auth.admin.updateUserById(authUserId, {
        password: senha,
      });
      if (senhaError) throw new HttpError(500, "Não foi possível definir a nova senha.");
      const registro = await registrarAcessoPrestador(admin, {
        prestadorId: input.prestador_id,
        email,
        tipo: TIPO_PIN,
        senha,
        operador: operador.operador,
      });
      return json(200, {
        ok: true,
        mensagem: registro.cofreDisponivel
          ? "Nova senha definida e guardada no cofre criptografado."
          : "Nova senha definida.",
        email,
        contaExiste: true,
        senhaTemporaria: senha,
        status: String(prestador.status || "em_analise"),
        liberadoApp: prestador.liberado_app === true,
        acessoEmail: email,
        acessoSenhaDefinidaEm: registro.definidaEm,
        acessoSenhaTipo: TIPO_PIN,
        acessoSenhaDefinidaPor: operador.operador.nome,
        cofreDisponivel: registro.cofreDisponivel,
        cofreChaveConfigurada: secretCofreConfigurado(),
        avisoCofre: registro.avisoCofre,
      });
    }

    const email = normalizarEmail(input.email);
    const redirectTo = `${(Deno.env.get("TMS_SITE_URL") || "https://tms.conexaoexpress.com.br").replace(/\/+$/, "")}/reset-password`;

    if (input.acao === "ativar_e_gerar_credenciais") {
      const senha = gerarSenhaTemporaria();
      let novoAuthUserId: string | null = null;

      if (authUserId) {
        const { error: activationError } = await admin.from("prestadores")
          .update({
            status: "ativo",
            status_aprovacao: "aprovado",
            data_aprovacao: new Date().toISOString().slice(0, 10),
            liberado_app: true,
            metadata: habilitarPermissoesApp(prestador.metadata),
          })
          .eq("id", input.prestador_id);
        if (activationError) throw new HttpError(500, "Não foi possível ativar o prestador.");

        const { error: authError } = await admin.auth.admin.updateUserById(authUserId, {
          email,
          email_confirm: true,
          password: senha,
          ban_duration: "none",
        });
        if (authError) {
          const { error: rollbackError } = await admin.from("prestadores")
            .update({
              status: String(prestador.status || "em_analise"),
              status_aprovacao: (prestador.status_aprovacao as string | null) ?? null,
              liberado_app: prestador.liberado_app === true,
            })
            .eq("id", input.prestador_id);
          if (rollbackError) {
            throw new HttpError(500, "A credencial falhou e o status anterior não pôde ser restaurado. Verifique o cadastro.");
          }
          throw new HttpError(409, "Não foi possível atualizar a credencial. O status anterior foi restaurado.");
        }
      } else {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password: senha,
          email_confirm: true,
          user_metadata: { prestador_id: input.prestador_id },
        });
        if (error || !data.user) throw new HttpError(409, "Não foi possível criar a conta. Verifique se o e-mail já está em uso.");
        novoAuthUserId = data.user.id;

        const { error: activationError } = await admin.from("prestadores")
          .update({
            status: "ativo",
            status_aprovacao: "aprovado",
            data_aprovacao: new Date().toISOString().slice(0, 10),
            liberado_app: true,
            auth_user_id: novoAuthUserId,
            metadata: habilitarPermissoesApp(prestador.metadata),
          })
          .eq("id", input.prestador_id);
        if (activationError) {
          const { error: cleanupError } = await admin.auth.admin.deleteUser(novoAuthUserId);
          if (cleanupError) {
            throw new HttpError(500, "A conta foi criada, mas a ativação falhou e a conta não pôde ser removida. A equipe técnica precisa verificar o acesso.");
          }
          throw new HttpError(500, "A conta foi criada, mas não foi possível ativar o prestador. A conta temporária foi removida.");
        }
      }

      const registro = await registrarAcessoPrestador(admin, {
        prestadorId: input.prestador_id,
        email,
        tipo: TIPO_PIN,
        senha,
        operador: operador.operador,
      });

      return json(200, {
        ok: true,
        mensagem: "Motorista ativado e credencial gerada com sucesso.",
        email,
        contaExiste: true,
        senhaTemporaria: senha,
        status: "ativo",
        liberadoApp: true,
        acessoEmail: email,
        acessoSenhaDefinidaEm: registro.definidaEm,
        acessoSenhaTipo: TIPO_PIN,
        acessoSenhaDefinidaPor: operador.operador.nome,
        cofreDisponivel: registro.cofreDisponivel,
        cofreChaveConfigurada: secretCofreConfigurado(),
        avisoCofre: registro.avisoCofre,
      });
    }

    if (input.acao === "gerar_credenciais") {
      const senha = gerarSenhaTemporaria();
      if (authUserId) {
        const { error } = await admin.auth.admin.updateUserById(authUserId, {
          email,
          email_confirm: true,
          password: senha,
          ban_duration: "none",
        });
        if (error) throw new HttpError(409, "Não foi possível atualizar a conta. Verifique se o e-mail já está em uso.");
      } else {
        const { data, error } = await admin.auth.admin.createUser({
          email,
          password: senha,
          email_confirm: true,
          user_metadata: { prestador_id: input.prestador_id },
        });
        if (error || !data.user) throw new HttpError(409, "Não foi possível criar a conta. Verifique se o e-mail já está em uso.");
        const { error: linkError } = await admin
          .from("prestadores")
          .update({ auth_user_id: data.user.id })
          .eq("id", input.prestador_id);
        if (linkError) {
          const { error: cleanupError } = await admin.auth.admin.deleteUser(data.user.id);
          if (cleanupError) {
            throw new HttpError(
              500,
              "A conta foi criada, mas não pôde ser vinculada nem removida. A equipe técnica precisa verificar a conta.",
            );
          }
          throw new HttpError(500, "A conta foi criada, mas não pôde ser vinculada ao prestador.");
        }
      }
      const registro = await registrarAcessoPrestador(admin, {
        prestadorId: input.prestador_id,
        email,
        tipo: TIPO_PIN,
        senha,
        operador: operador.operador,
      });

      return json(200, {
        ok: true,
        mensagem: "Login atualizado. A senha temporária é exibida e fica disponível no cofre criptografado.",
        email,
        contaExiste: true,
        senhaTemporaria: senha,
        acessoEmail: email,
        acessoSenhaDefinidaEm: registro.definidaEm,
        acessoSenhaTipo: TIPO_PIN,
        acessoSenhaDefinidaPor: operador.operador.nome,
        cofreDisponivel: registro.cofreDisponivel,
        cofreChaveConfigurada: secretCofreConfigurado(),
        avisoCofre: registro.avisoCofre,
      });
    }

    if (!authUserId) throw new HttpError(409, "Gere o login antes de reenviar as credenciais.");
    const { error: updateError } = await admin.auth.admin.updateUserById(authUserId, {
      email,
      email_confirm: true,
    });
    if (updateError) throw new HttpError(409, "Não foi possível atualizar o e-mail. Verifique se ele já está em uso.");

    const emailClient = createClient(url, anonKey, { auth: { persistSession: false } });
    const { error: emailError } = await emailClient.auth.resetPasswordForEmail(email, { redirectTo });
    if (emailError) throw new HttpError(502, "O e-mail foi atualizado, mas não foi possível enviar o link de redefinição.");
    const registroLink = await limparCofreERegistrarLink(admin, {
      prestadorId: input.prestador_id,
      email,
      operador: operador.operador,
    });
    return json(200, {
      ok: true,
      mensagem: "E-mail de redefinição enviado ao endereço de acesso. A senha anterior foi invalidada no cofre.",
      email,
      contaExiste: true,
      acessoEmail: email,
      acessoSenhaDefinidaEm: registroLink.definidaEm,
      acessoSenhaTipo: TIPO_LINK,
      acessoSenhaDefinidaPor: operador.operador.nome,
      cofreDisponivel: false,
      cofreChaveConfigurada: secretCofreConfigurado(),
      avisoCofre: null,
    });
  } catch (error) {
    if (error instanceof HttpError) return json(error.status, { error: error.message });
    console.error("Erro não tratado na gestão de acesso do prestador.");
    return json(500, { error: "Erro interno ao gerenciar o acesso do prestador." });
  }
});
