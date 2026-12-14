/**
 * PROMPT 6 — Acompanhamento público auditável de rotinas dedicadas.
 * Cobre: RPC segura (zero custos internos), rota pública, página executiva
 * e aba no Portal do Cliente.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const MIGRATION = read("supabase/migrations/20261208000002_acompanhamento_cliente_publico.sql");
const APP = read("src/App.tsx");
const PAGE = read("src/pages/AcompanhamentoClienteOperacao.tsx");
const PORTAL = read("src/pages/PortalCliente.tsx");
const PORTAL_TAB = read("src/components/portal-cliente/PortalOperacoesDedicadas.tsx");

describe("PROMPT 6 — RPC pública de acompanhamento", () => {
  it("define f_consultar_acompanhamento_cliente com SECURITY DEFINER e search_path", () => {
    expect(MIGRATION).toContain("f_consultar_acompanhamento_cliente(p_token text)");
    expect(MIGRATION).toContain("SECURITY DEFINER");
    expect(MIGRATION).toContain("SET search_path = public, pg_temp");
  });

  it("concede EXECUTE a anon e authenticated", () => {
    expect(MIGRATION).toMatch(/GRANT EXECUTE ON FUNCTION public\.f_consultar_acompanhamento_cliente\(text\) TO anon, authenticated/);
  });

  it("não retorna campos internos de custo/repasse/margem", () => {
    for (const proibido of ["valor_repasse", "valor_frete", "valor_total", "margem", "custo_prestador", "valor_pedagio"]) {
      expect(MIGRATION).not.toContain(proibido);
    }
  });

  it("retorna os campos operacionais exigidos", () => {
    for (const campo of [
      "numero_os", "oc_cliente", "cliente_nome", "unidade", "prestador_nome",
      "veiculo_tipo", "veiculo_placa", "horario_agendado", "chegada_real",
      "inicio_carregamento", "fim_carregamento", "saida_rota", "conclusao_real",
      "km_inicial", "km_final", "km_rodado", "status_pontualidade",
      "checklists", "paradas", "tipo_comprovante", "canhoto_frente_url", "canhoto_verso_url",
    ]) {
      expect(MIGRATION).toContain(campo);
    }
  });

  it("token inválido retorna { ok:false, error }", () => {
    expect(MIGRATION).toContain("'Token inválido ou expirado'");
  });

  it("helper autenticado valida vínculo usuarios_cliente e não expõe metadata", () => {
    expect(MIGRATION).toContain("f_gerar_token_acompanhamento_cliente(p_alocacao_id uuid)");
    expect(MIGRATION).toContain("usuarios_cliente");
    expect(MIGRATION).toContain("auth.uid()");
    expect(MIGRATION).not.toMatch(/RETURNS .*metadata\b/);
  });
});

describe("PROMPT 6 — rota pública e página executiva", () => {
  it("registra /acompanhamento-cliente/:token no roteador sem ProtectedRoute", () => {
    expect(APP).toContain('path="/acompanhamento-cliente/:token"');
    const rota = APP.slice(APP.indexOf('path="/acompanhamento-cliente/:token"'));
    expect(rota.slice(0, 160)).toContain("AcompanhamentoClienteOperacao");
  });

  it("a página consome a RPC pública e oferece exportação PDF", () => {
    expect(PAGE).toContain('rpc("f_consultar_acompanhamento_cliente"');
    expect(PAGE).toContain("Exportar Relatório PDF");
    expect(PAGE).toContain("jsPDF");
    expect(PAGE).toContain("Canhoto NF — Frente");
    expect(PAGE).toContain("Canhoto NF — Verso");
  });

  it("não renderiza valores internos de custo/repasse", () => {
    expect(PAGE).not.toContain("valor_repasse");
    expect(PAGE).not.toContain("Repasse");
    expect(PAGE).not.toContain("Margem");
  });
});

describe("PROMPT 6 — aba no Portal do Cliente", () => {
  it("adiciona a aba Operações Dedicadas no menu e no conteúdo", () => {
    expect(PORTAL).toContain('id: "operacoes_dedicadas"');
    expect(PORTAL).toContain("PortalOperacoesDedicadas");
    expect(PORTAL).toContain('activeTab === "operacoes_dedicadas"');
  });

  it("o botão Ver Relatório Executivo da Operação gera/abre o token de acompanhamento", () => {
    expect(PORTAL_TAB).toContain("Ver Relatório Executivo da Operação");
    expect(PORTAL_TAB).toContain('rpc("f_gerar_token_acompanhamento_cliente"');
    expect(PORTAL_TAB).toContain("/acompanhamento-cliente/");
  });
});
