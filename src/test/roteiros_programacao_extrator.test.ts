import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const read = (p: string) => readFileSync(path.resolve(process.cwd(), p), "utf-8");

const MIGRACAO = read("supabase/migrations/20261213000000_roteiros_programacao_extrator.sql");
const EDGE = read("supabase/functions/extrair-romaneio-ia/index.ts");
const IMPORT = read("src/services/operacao/romaneioImportService.ts");
const PROGRAMACAO = read("src/services/operacao/programacaoOperacionalService.ts");
const FAIXA = read("src/services/operacao/tabelaFaixaKmService.ts");
const IMPORTADOR = read("src/components/operacao/ImportadorRotaInteligente.tsx");
const ROTEIRO_TAB = read("src/components/operacao/RoteiroParadasTab.tsx");
const PAINEL = read("src/components/operacao/RoteirosPlanejadosPanel.tsx");
const ESCALA = read("src/components/operacao/EscalaLista.tsx");
const ROTEIRIZADOR = read("src/components/operacao/RoteirizadorWeb.tsx");
const TABELA_FORM = read("src/components/comercial/TabelaValoresForm.tsx");

describe("A) Migration — roteiros, alocacao e rota_paradas", () => {
  it("A.1 cria roteiros_planejados com RLS staff/prestador", () => {
    expect(MIGRACAO).toContain('CREATE TABLE IF NOT EXISTS public.roteiros_planejados');
    expect(MIGRACAO).toContain("f_app_is_staff()");
    expect(MIGRACAO).toContain("f_app_prestador_id()");
  });

  it("A.2 adiciona colunas de modalidade/origem/romaneio em alocacoes_escala", () => {
    expect(MIGRACAO).toContain("modalidade");
    expect(MIGRACAO).toContain("romaneio_cliente");
    expect(MIGRACAO).toContain("valor_cliente");
    expect(MIGRACAO).toContain("valor_prestador");
    expect(MIGRACAO).toContain("total_paradas");
    expect(MIGRACAO).toContain("roteiro_planejado_id");
  });

  it("A.3 expande rota_paradas (nota/pedido/valor/km/tipo) e protege RLS", () => {
    expect(MIGRACAO).toContain("numero_nota");
    expect(MIGRACAO).toContain("numero_pedido");
    expect(MIGRACAO).toContain("valor_nf");
    expect(MIGRACAO).toContain("distancia_km");
    expect(MIGRACAO).toContain("tipo");
    expect(MIGRACAO).toContain("rp_paradas_prestador_select");
  });

  it("A.4 a migration e idempotente (IF NOT EXISTS / guardas)", () => {
    expect(MIGRACAO).toContain("IF NOT EXISTS");
    expect(MIGRACAO).toContain("to_regprocedure");
    expect(MIGRACAO).toContain("NOTIFY pgrst, 'reload schema'");
  });
});

describe("B) Edge Function extrair-romaneio-ia", () => {
  it("B.1 exige JWT e aceita fotos/PDF/planilha", () => {
    expect(EDGE).toContain("auth.getUser");
    expect(EDGE).toContain("application/pdf");
    expect(EDGE).toContain("planilha_texto");
    expect(EDGE).toContain("npm:xlsx@0.18.5");
  });

  it("B.2 tem fallback de modelo e provider OpenAI", () => {
    expect(EDGE).toContain("GEMINI_API_KEY");
    expect(EDGE).toContain("OPENAI_API_KEY");
    expect(EDGE).toContain("gemini");
  });

  it("B.3 frete do cliente nunca vira repasse do motorista", () => {
    expect(EDGE).toContain("valor_frete_cliente");
    expect(EDGE).not.toContain("valor_prestador");
  });
});

describe("C) Servicos frontend", () => {
  it("C.1 exporta Excel e mapeia paradas para a rota", () => {
    expect(IMPORT).toContain("exportarRomaneioExcel");
    expect(IMPORT).toContain("mapearParadasParaPedidos");
    expect(IMPORT).toContain("baixarModeloRomaneio");
    expect(IMPORT).toContain("extrairRomaneioIA");
  });

  it("C.2 persiste rota_paradas com origem como parada 1 (coleta)", () => {
    expect(PROGRAMACAO).toContain("salvarRoteiroDaAlocacao");
    expect(PROGRAMACAO).toContain('"coleta"');
    expect(PROGRAMACAO).toContain("rota_paradas");
    expect(PROGRAMACAO).toContain("portal_notificacoes");
  });

  it("C.3 calcula faturamento do cliente por faixa de KM", () => {
    expect(FAIXA).toContain("faturamentoClientePorKm");
    expect(FAIXA).toContain("tabelas_valores");
    expect(FAIXA).toContain("km_ini");
  });
});

describe("D) Componentes — importador, aba roteiro e despacho", () => {
  it("D.1 ImportadorRotaInteligente tem IA + planilha editavel + export", () => {
    expect(IMPORTADOR).toContain("extrairRomaneioIA");
    expect(IMPORTADOR).toContain("exportarRomaneioExcel");
    expect(IMPORTADOR).toContain("Exportar Planilha");
  });

  it("D.2 aba Roteiro & Paradas bloqueia sem origem", () => {
    expect(ROTEIRO_TAB).toContain("Buscar faixa de KM");
    expect(ROTEIRO_TAB).toContain("Usar no faturamento");
    expect(ROTEIRO_TAB).toContain("geocodificarEndereco");
    expect(ESCALA).toContain('value="roteiro"');
    expect(ESCALA).toContain("RoteiroParadasTab");
    expect(ESCALA).toContain("sem origem");
  });

  it("D.3 RoteirizadorWeb tem os 3 passos e painel de roteiros salvos", () => {
    expect(ROTEIRIZADOR).toContain("Passo 1");
    expect(ROTEIRIZADOR).toContain("Passo 2");
    expect(ROTEIRIZADOR).toContain("Passo 3");
    expect(ROTEIRIZADOR).toContain("ImportadorRotaInteligente");
    expect(ROTEIRIZADOR).toContain("RoteirosPlanejadosPanel");
    expect(ROTEIRIZADOR).toContain("salvarRoteiroPlanejado");
    expect(PAINEL).toContain("despacharRotaParaApp");
    expect(PAINEL).toContain("salvarRoteiroDaAlocacao");
  });
});

describe("E) Tabela de valores por faixa de KM", () => {
  it("E.1 RegraFaixa aceita tipo de veículo e valor fixo", () => {
    const TIPOS = read("src/components/comercial/tabelaValoresTypes.ts");
    expect(TIPOS).toContain("tipoVeiculo?: string");
    expect(TIPOS).toContain("valorFixo?: number");
  });

  it("E.2 form expõe colunas Veículo e Valor Fixo nas faixas", () => {
    expect(TABELA_FORM).toContain("Valor Fixo (R$)");
    expect(TABELA_FORM).toContain("tipoVeiculo");
    expect(TABELA_FORM).toContain("valorFixo");
  });
});
