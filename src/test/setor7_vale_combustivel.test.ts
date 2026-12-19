import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  type PostoConveniadoRow,
  type ValeCombustivelRow,
  enderecoPosto,
  filtrarVales,
  nomePosto,
  postoCompativelCombustivel,
  statusEfetivoVale,
} from "@/helpers/valeCombustivelHelper";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const MIG = "supabase/migrations/20261220000000_vale_combustivel_posto_conveniado.sql";
const PANEL = "src/components/financeiro/ValesCombustivel.tsx";
const FORN_DETALHE = "src/components/fornecedores/FornecedorDetalhe.tsx";
const FORN_TYPES = "src/components/fornecedores/types.ts";
const NAV = "src/components/financeiro/financeiroNav.ts";
const FIN_PAGE = "src/pages/Financeiro.tsx";

function vale(overrides: Partial<ValeCombustivelRow> = {}): ValeCombustivelRow {
  return {
    id: "v-1",
    codigo: null,
    prestador_id: "p-1",
    fornecedor_posto_id: "posto-1",
    tipo_combustivel: "Diesel S10",
    valor_solicitado: 150,
    valor_aprovado: null,
    km_atual: 1000,
    status: "SOLICITADO",
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("SETOR 7 - helpers de Vale-Combustivel", () => {
  it("status efetivo vira EXPIRADO quando AUTORIZADO com valido_ate no passado", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    const expirado = vale({
      status: "AUTORIZADO",
      codigo: "VC-20261217-001",
      valido_ate: "2026-12-16T12:00:00Z",
    });
    const valido = vale({
      status: "AUTORIZADO",
      codigo: "VC-20261217-002",
      valido_ate: "2026-12-18T12:00:00Z",
    });
    expect(statusEfetivoVale(expirado, now)).toBe("EXPIRADO");
    expect(statusEfetivoVale(valido, now)).toBe("AUTORIZADO");
  });

  it("filtra vales por status efetivo e busca", () => {
    const rows = [
      vale({ id: "1", status: "SOLICITADO" }),
      vale({
        id: "2",
        status: "AUTORIZADO",
        codigo: "VC-20261217-001",
        valido_ate: "2026-12-10T12:00:00Z",
      }),
      vale({ id: "3", status: "RECUSADO", motivo_recusa: "Sem convênio" }),
    ];
    const now = new Date("2026-12-17T12:00:00Z");
    expect(filtrarVales(rows, { status: "EXPIRADO" }, now)).toHaveLength(1);
    expect(filtrarVales(rows, { status: "SOLICITADO" }, now)).toHaveLength(1);
    expect(filtrarVales(rows, { busca: "VC-20261217" }, now)).toHaveLength(1);
  });

  it("posto com lista vazia aceita qualquer combustível; com lista filtra compatíveis", () => {
    const base: PostoConveniadoRow = {
      id: "posto-1",
      nome_fantasia: "Posto X",
      razao_social: "Posto Conveniado X LTDA",
      logradouro: "Av. Paulista",
      numero: "100",
      bairro: "Bela Vista",
      cidade: "São Paulo",
      uf: "SP",
      combustiveis_aceitos: ["Diesel S10"],
    };
    expect(postoCompativelCombustivel(base, "Diesel S10")).toBe(true);
    expect(postoCompativelCombustivel(base, "Etanol")).toBe(false);
    expect(postoCompativelCombustivel({ ...base, combustiveis_aceitos: [] }, "Etanol")).toBe(true);
    expect(nomePosto(base)).toBe("Posto X");
    expect(enderecoPosto(base)).toContain("Av. Paulista, 100");
  });
});

describe("SETOR 7 - migration e RLS do Vale-Combustivel", () => {
  const mig = read(MIG);

  it("reutiliza fornecedores adicionando campos de posto conveniado", () => {
    expect(mig).toMatch(/ALTER TABLE public\.fornecedores/i);
    expect(mig).toContain("posto_conveniado boolean NOT NULL DEFAULT false");
    expect(mig).toContain("bandeira text");
    expect(mig).toContain("combustiveis_aceitos text[]");
    expect(mig).toContain("latitude");
    expect(mig).toContain("longitude");
  });

  it("cria vales_combustivel com codigo unico, status e sequencia VC", () => {
    expect(mig).toMatch(/CREATE TABLE IF NOT EXISTS public\.vales_combustivel/i);
    expect(mig).toContain("codigo text UNIQUE");
    expect(mig).toContain("status IN ('SOLICITADO', 'AUTORIZADO', 'UTILIZADO', 'RECUSADO', 'EXPIRADO', 'CANCELADO')");
    expect(mig).toContain("CREATE SEQUENCE IF NOT EXISTS public.vale_combustivel_codigo_seq");
    expect(mig).toContain("'VC-'");
    expect(mig).toContain("lpad(nextval('public.vale_combustivel_codigo_seq')::text, 3, '0')");
    expect(mig).toContain("status = 'AUTORIZADO'");
  });

  it("view de postos conveniados expoe so dados seguros", () => {
    expect(mig).toMatch(/CREATE OR REPLACE VIEW public\.vw_app_postos_conveniados/i);
    expect(mig).toMatch(/WHERE f\.posto_conveniado = true\s+AND f\.status = 'ativo'/i);
    expect(mig).toContain("combustiveis_aceitos");
    expect(mig).toContain("latitude");
    expect(mig).toContain("longitude");
    const viewPart = mig.slice(
      mig.indexOf("CREATE OR REPLACE VIEW public.vw_app_postos_conveniados"),
      mig.indexOf("-- 4. RLS de vales_combustivel"),
    );
    expect(viewPart).not.toContain("cpf_cnpj");
    expect(viewPart).not.toContain("chave_pix");
    expect(viewPart).not.toContain("banco");
    expect(viewPart).not.toContain("observacoes");
    expect(viewPart).not.toContain("email");
    expect(mig).toMatch(/REVOKE ALL ON public\.vw_app_postos_conveniados FROM PUBLIC, anon/i);
    expect(mig).toMatch(/GRANT SELECT ON public\.vw_app_postos_conveniados TO authenticated/i);
  });

  it("RLS impede prestador de auto-aprovar ou definir valor aprovado/codigo", () => {
    expect(mig).toMatch(/ALTER TABLE public\.vales_combustivel ENABLE ROW LEVEL SECURITY/i);
    expect(mig).toMatch(/CREATE POLICY vc_select_own ON public\.vales_combustivel[\s\S]*prestador_id = public\.f_app_prestador_id\(\)/i);
    expect(mig).toMatch(/CREATE POLICY vc_insert_own ON public\.vales_combustivel[\s\S]*status = 'SOLICITADO'[\s\S]*valor_aprovado IS NULL[\s\S]*codigo IS NULL/i);
    expect(mig).toMatch(/CREATE POLICY vc_select_staff ON public\.vales_combustivel[\s\S]*public\.f_app_is_staff\(\)/i);
    expect(mig).toMatch(/REVOKE UPDATE, DELETE ON public\.vales_combustivel FROM authenticated/i);
  });

  it("RPCs exigem staff, motivo obrigatorio, validade e nao duplicam pagamentos_prestadores", () => {
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.f_vale_combustivel_aprovar/i);
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.f_vale_combustivel_recusar/i);
    expect(mig).toMatch(/CREATE OR REPLACE FUNCTION public\.f_vale_combustivel_utilizar/i);
    expect(mig).toMatch(/IF NOT public\.f_app_is_staff\(\) THEN[\s\S]*NAO_AUTORIZADO/i);
    expect(mig).toContain("MOTIVO_OBRIGATORIO");
    expect(mig).toContain("EXPIRADO");
    expect(mig).toContain("p_gerar_financeiro_pagar");
    expect(mig).toMatch(/INSERT INTO public\.financeiro_pagar/i);
    expect(mig).toContain("fornecedor_cadastro_id");
    expect(mig).not.toMatch(/INSERT INTO public\.pagamentos_prestadores/i);
    expect(mig).not.toMatch(/UPDATE public\.pagamentos_prestadores/i);
    expect(mig).not.toMatch(/DELETE FROM public\.pagamentos_prestadores/i);
    expect(mig).toMatch(/REVOKE ALL ON FUNCTION public\.f_vale_combustivel_aprovar[\s\S]*FROM PUBLIC, anon/i);
  });
});

describe("SETOR 7 - TMS Web (Fornecedores + painel + menu)", () => {
  const detalhe = read(FORN_DETALHE);
  const types = read(FORN_TYPES);
  const panel = read(PANEL);
  const nav = read(NAV);
  const page = read(FIN_PAGE);

  it("cadastro de Fornecedores tem Posto conveniado, Bandeira e combustiveis aceitos", () => {
    expect(types).toContain("posto_conveniado");
    expect(types).toContain("bandeira");
    expect(types).toContain("combustiveis_aceitos");
    expect(types).toContain("COMBUSTIVEIS_OPCOES");
    expect(detalhe).toContain("Posto conveniado");
    expect(detalhe).toContain("Posto Conveniado");
    expect(detalhe).toContain("Bandeira");
    expect(detalhe).toContain("Combustíveis aceitos");
    expect(detalhe).toContain("posto_conveniado: form.posto_conveniado");
    expect(detalhe).toContain("combustiveis_aceitos: form.combustiveis_aceitos");
  });

  it("painel Vales-Combustivel lista, aprova, recusa e marca utilizado via RPC", () => {
    expect(panel).toContain("Vales-Combustível");
    expect(panel).toContain('from("vales_combustivel")');
    expect(panel).toContain("f_vale_combustivel_aprovar");
    expect(panel).toContain("chamarRpc");
    expect(panel).toContain("f_vale_combustivel_recusar");
    expect(panel).toContain("f_vale_combustivel_utilizar");
    expect(panel).toContain("Gerar conta a pagar");
    expect(panel).toContain("financeiro_pagar");
    expect(panel).toContain("pagamentos_prestadores");
    expect(panel).toContain("Motivo da recusa");
    expect(panel).toContain("Validade");
  });

  it("menu Financeiro expoe a aba Vales-Combustivel", () => {
    expect(nav).toContain('vale-combustivel');
    expect(nav).toContain("Vales-Combustível");
    expect(page).toContain("ValesCombustivel");
    expect(page).toContain('value="vale-combustivel"');
  });
});
