import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fromPrestadorRow, toPrestadorUpdate } from "@/lib/dbMappers";

const raiz = resolve(__dirname, "../..");
const ler = (path: string) => readFileSync(resolve(raiz, path), "utf8");

describe("SETOR 5 — persistência da conta e cofre de senha do prestador", () => {
  it("mapeia os metadados de acesso persistidos no prestador no reload", () => {
    const form = fromPrestadorRow({
      id: "p-lara",
      nome_completo: "Lara",
      auth_user_id: "auth-1",
      acesso_email: "lara@gmail.com",
      acesso_senha_definida_em: "2026-12-16T18:30:00.000Z",
      acesso_senha_tipo: "PIN 6 dígitos",
      acesso_senha_definida_por: "Tamiris Castilho",
    } as never);
    expect(form.acessoEmail).toBe("lara@gmail.com");
    expect(form.acessoSenhaDefinidaEm).toBe("2026-12-16T18:30:00.000Z");
    expect(form.acessoSenhaTipo).toBe("PIN 6 dígitos");
    expect(form.acessoSenhaDefinidaPor).toBe("Tamiris Castilho");
  });

  it("não sobrescreve os metadados de acesso no save normal do cadastro", () => {
    const payload = toPrestadorUpdate({
      nomeCompleto: "Lara",
      acessoEmail: "outro@email.com",
      acessoSenhaTipo: "Link de redefinição",
    } as never);
    expect(payload).not.toHaveProperty("acesso_email");
    expect(payload).not.toHaveProperty("acesso_senha_tipo");
  });

  it("exibe resumo persistente, botão Mostrar / Ocultar e aviso de cofre na UI", () => {
    const detalhe = ler("src/components/prestadores/PrestadorDetalhe.tsx");
    expect(detalhe).toContain("Acesso ativo");
    expect(detalhe).toContain("Senha definida em");
    expect(detalhe).toContain("Mostrar / Ocultar");
    expect(detalhe).toContain("Senha criptografada ativa — gere nova senha apenas se precisar substituir");
    expect(detalhe).toContain("formatarDataBR(acessoSenhaDefinidaEm)");
    expect(detalhe).toContain("formatarHoraBR(acessoSenhaDefinidaEm)");
    expect(detalhe).toContain("obterSenhaDoCofre");
    expect(detalhe).toContain("Copiar Acesso para WhatsApp");
    expect(detalhe).not.toContain('supabase.rpc("f_definir_senha_prestador"');
    expect(detalhe).not.toContain("supabase.auth.resetPasswordForEmail");
  });

  it("serviço administrativo envia senha/novas ações somente para a Edge Function", () => {
    const svc = ler("src/services/prestadores/gestaoAcessoPrestadorService.ts");
    expect(svc).toContain('"definir_senha_manual"');
    expect(svc).toContain('"revelar_senha"');
    expect(svc).toContain("senha: input.senha");
    expect(svc).toContain("cofreDisponivel");
    expect(svc).toContain("cofreChaveConfigurada");
  });

  it("Edge Function criptografa PIN, grava metadados e valida role admin/staff", () => {
    const edge = ler("supabase/functions/gestao-acesso-prestador/index.ts");
    expect(edge).toContain("criptografarPin");
    expect(edge).toContain("descriptografarPin");
    expect(edge).toContain("PAPEIS_GESTAO_ACESSO");
    expect(edge).toContain("prestador_acesso_credenciais");
    expect(edge).toContain("acesso_email");
    expect(edge).toContain("acesso_senha_definida_em");
    expect(edge).toContain("acesso_senha_tipo");
    expect(edge).toContain("acesso_senha_definida_por");
    expect(edge).toContain('input.acao === "revelar_senha"');
    expect(edge).toContain('input.acao === "definir_senha_manual"');
    expect(edge).toContain("limparCofreERegistrarLink");
    expect(edge).toContain("Seu perfil não pode gerenciar acessos de prestadores.");
    expect(edge).toContain("senhaTemporaria: senha");
    expect(edge).not.toMatch(/senha_cifrada:\s*params\.senha\b/);
  });

  it("módulo de criptografia usa AES-GCM e Secret sem chave hardcoded", () => {
    const crypto = ler("supabase/functions/_shared/prestadorAcessoCrypto.ts");
    expect(crypto).toContain("AES-GCM");
    expect(crypto).toContain("PRESTADOR_ACESSO_CRYPTO_KEY");
    expect(crypto).toContain("Deno.env.get(NOME_SECRET)");
    expect(crypto).toContain("criptografarPin");
    expect(crypto).toContain("descriptografarPin");
    expect(crypto).not.toMatch(/const\s+\w*KEY\w*\s*=\s*["'][A-Za-z0-9+/]{16,}/);
  });

  it("migration persiste metadados, tranca cofre para anon/authenticated e invalida ao trocar senha", () => {
    const sql = ler("supabase/migrations/20261217000000_prestador_acesso_cofre_metadados.sql");
    for (const termo of [
      "acesso_email",
      "acesso_senha_definida_em",
      "acesso_senha_tipo",
      "acesso_senha_definida_por",
      "acesso_senha_definida_por_id",
      "prestador_acesso_credenciais",
      "senha_cifrada",
      "ENABLE ROW LEVEL SECURITY",
      "REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM PUBLIC",
      "REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM anon",
      "REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM authenticated",
      "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prestador_acesso_credenciais TO service_role",
      "trg_prestador_invalidar_cofre_senha",
      "AFTER UPDATE OF encrypted_password ON auth.users",
      "DELETE FROM public.prestador_acesso_credenciais",
      "Link de redefinição",
    ]) {
      expect(sql, termo).toContain(termo);
    }
    expect(sql).not.toMatch(/CREATE POLICY[\s\S]{0,120}prestador_acesso_credenciais/);
  });
});
