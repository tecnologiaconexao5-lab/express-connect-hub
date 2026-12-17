import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const MIG = "supabase/migrations/20261219000000_app_financeiro_fonte_unica.sql";

describe("SETOR 6 - financeiro fonte unica TMS <-> Supabase <-> App", () => {
  const mig = read(MIG);

  it("cria view unica com security_invoker e isolamento pelo prestador autenticado", () => {
    expect(mig).toMatch(/CREATE OR REPLACE VIEW public\.vw_app_financeiro_prestador/i);
    expect(mig).toMatch(/WITH \(security_invoker = true\)/i);
    expect(mig).toContain("pr.auth_user_id = auth.uid()");
    expect(mig).toContain("pagamentos_prestadores");
    expect(mig).toMatch(/REVOKE ALL ON public\.vw_app_financeiro_prestador FROM PUBLIC, anon/i);
  });

  it("bucket canonico cobre pendente/disponivel/previsto/pago/excluido", () => {
    expect(mig).toContain("THEN 'excluido'");
    expect(mig).toContain("THEN 'pago'");
    expect(mig).toContain("THEN 'previsto'");
    expect(mig).toContain("THEN 'disponivel'");
    expect(mig).toContain("ELSE 'pendente'");
    expect(mig).toMatch(/status_conferencia[^\n]*= 'conferido'[\s\S]{0,120}status_aprovacao[^\n]*= 'aprovado'[\s\S]{0,80}THEN 'disponivel'/i);
    expect(mig).toMatch(/status_pagamento[^\n]*= 'pago'[\s\S]{0,80}THEN 'pago'/i);
  });

  it("RLS dos itens deixa de ser publica e mantem leitura apenas do proprio prestador/TMS", () => {
    expect(mig).toMatch(/DROP POLICY IF EXISTS "Allow all pagamentos_prestadores_itens"/i);
    expect(mig).toMatch(/CREATE POLICY ppi_select_own ON public\.pagamentos_prestadores_itens/i);
    expect(mig).toContain("pr.auth_user_id = auth.uid()");
    expect(mig).toMatch(/CREATE POLICY ppi_select_tms ON public\.pagamentos_prestadores_itens/i);
    expect(mig).toMatch(/tenant_usuarios tu[\s\S]{0,80}tu\.user_id = auth\.uid\(\)[\s\S]{0,80}tu\.status = 'ativo'/i);
    expect(mig).toMatch(/REVOKE INSERT, UPDATE, DELETE ON public\.pagamentos_prestadores_itens FROM anon/i);
    expect(mig).not.toMatch(/USING \(true\)/i);
    expect(mig).not.toMatch(/WITH CHECK \(true\)/i);
  });

  it("nao altera RPCs nem grava dados financeiros", () => {
    expect(mig).not.toMatch(/CREATE OR REPLACE FUNCTION/i);
    expect(mig).not.toMatch(/INSERT INTO public\.pagamentos_prestadores/i);
    expect(mig).not.toMatch(/UPDATE public\.pagamentos_prestadores/i);
    expect(mig).not.toMatch(/DELETE FROM public\.pagamentos_prestadores/i);
    expect(mig).not.toMatch(/DELETE FROM public\.pagamentos_prestadores_itens/i);
  });

  it("preserva RLS homologada pp_select_own em pagamentos_prestadores", () => {
    const prev = read("supabase/migrations/20260725000001_missao_rls_fix_priority_tables.sql");
    expect(prev).toContain("CREATE POLICY \"pp_select_own\" ON public.pagamentos_prestadores");
    expect(prev).toContain("prestadores.auth_user_id = auth.uid()");
    expect(mig).not.toMatch(/DROP POLICY IF EXISTS pp_select_own/i);
  });
});
