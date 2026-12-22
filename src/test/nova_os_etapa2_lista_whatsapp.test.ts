// ============================================================
// ETAPA 2 — Lista de OS (filtro Hoje por data local, colunas e histórico)
// + Template 2 do WhatsApp no padrão Conexão Express.
// ============================================================
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gerarMensagemOrientacaoExecucao, iconeVeiculo } from "@/lib/osWhatsAppMessage";

const raiz = join(__dirname, "..", "..");
const readSrc = (rel: string): string => readFileSync(join(raiz, rel), "utf8");

const listaSrc = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const previewSrc = readSrc("src/components/operacao/OrdemServicoPreview.tsx");
const historicoSrc = readSrc("src/components/operacao/HistoricoOS.tsx");

const ORIGEM = {
  sequencia: 0,
  tipo: "coleta",
  logradouro: "Rua das Flores",
  numero: "1234",
  bairro: "Vila Madalena",
  cidade: "São Paulo",
  estado: "SP",
  cep: "01310-100",
  instrucoes: "Entrar pela doca 2",
};
const DESTINO = {
  sequencia: 1,
  tipo: "entrega",
  logradouro: "Av. Paulista",
  numero: "1000",
  bairro: "Bela Vista",
  cidade: "São Paulo",
  estado: "SP",
  cep: "01310-100",
  instrucoes: "Ligar ao chegar",
};

describe("A) Filtro de período — timezone (aplicado na query antes da paginação)", () => {
  it("A.1 período usa regra segura em America/Sao_Paulo (helpers puros do Prompt 4)", () => {
    const filtrosLib = readSrc("src/lib/osFiltrosLista.ts");
    expect(listaSrc).toContain("intervaloPeriodoOS");
    expect(listaSrc).toContain("montarCondicoesPeriodoOS");
    expect(listaSrc).toContain("linhaNoPeriodo");
    expect(listaSrc).toContain('hojeISOSP');
    expect(filtrosLib).toContain("const hoje = opts.hoje;");
    expect(filtrosLib).toContain("dataSP(linha.data)");
    expect(filtrosLib).toContain("dataSP(linha.data_programada)");
    expect(filtrosLib).toContain("dataSP(linha.created_at)");
    expect(listaSrc).not.toContain("toISOString().slice(0, 10)");
  });

  it("A.2 filtro de período aplicado na query (OR data/data_programada/created_at/alocação) antes do range", () => {
    expect(listaSrc).toContain('query = query.or(condicoesPeriodo.join(","));');
    expect(listaSrc).toContain('.range(from, to)');
    expect(listaSrc.indexOf('query = query.or(condicoesPeriodo.join(","));')).toBeLessThan(
      listaSrc.indexOf('.range(from, to)'),
    );
    expect(listaSrc).not.toContain("const dataOSStr = normalizarDataOS(os.data);");
    expect(listaSrc).not.toContain("matchPeriodo");
  });

  it("A.3 safeFormatDate formata YYYY-MM-DD por string (sem deslocar o dia)", () => {
    expect(listaSrc).toContain("const iso = String(dateStr).match(/^(\\d{4})-(\\d{2})-(\\d{2})/);");
    expect(listaSrc).toContain("return `${iso[3]}/${iso[2]}/${iso[1]}`;");
  });
});

describe("B) Lista de OS — UI/UX (data, prestador, status, histórico)", () => {
  it("B.1 data de emissão abaixo do número em text-xs text-gray-500", () => {
    expect(listaSrc).toContain('className="mt-0.5 flex items-center gap-1 text-xs text-gray-500"');
    expect(listaSrc).toContain("{safeFormatDate(os.data)}");
  });

  it("B.2 tag 'Sem prestador' em bg-red-100 text-red-700", () => {
    expect(listaSrc).toContain("border border-red-200 bg-red-100");
    expect(listaSrc).toContain("text-red-700");
    expect(listaSrc).toContain("Sem prestador");
  });

  it("B.3 dot pulsante na badge de status ativo", () => {
    expect(listaSrc).toContain('const statusAtivo = !STATUS_ENCERRADOS.includes(String(os.status)) && os.status !== "rascunho";');
    expect(listaSrc).toContain('className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current animate-pulse"');
  });

  it("B.4 botão de histórico na coluna Ações + Dialog rápido", () => {
    expect(listaSrc).toContain("title=\"Histórico da OS\"");
    expect(listaSrc).toContain("<History className=\"w-4 h-4\"/>");
    expect(listaSrc).toContain("<HistoricoOS historico={osHistorico?.historico} />");
    expect(listaSrc).toContain("Histórico — {osHistorico?.numero || \"OS\"}");
  });

  it("B.5 componente de histórico é compartilhado com o Preview", () => {
    expect(historicoSrc).toContain("export function HistoricoOS");
    expect(historicoSrc).toContain("export interface HistoricoOSItem");
    expect(previewSrc).toContain('import { HistoricoOS, type HistoricoOSItem } from "./HistoricoOS";');
    expect(previewSrc).toContain("<HistoricoOS historico={os.historico as HistoricoOSItem[] | undefined} />");
  });
});

describe("C) Template 2 — WhatsApp padrão [DESPACHO] (Torre de Controle)", () => {
  const msg = gerarMensagemOrientacaoExecucao({
    numero: "OS-202610-998877",
    veiculoTipo: "VUC",
    custoPrestador: 250,
    formaPagamento: "fatura",
    distanciaKm: 18.3,
    observacoesGerais: "Não subir no dock antes das 8h",
    enderecos: [ORIGEM, DESTINO],
  });

  it("C.1 cabeçalho [DESPACHO] e resumo operacional", () => {
    expect(msg.split("\n")[0]).toBe("[DESPACHO] OS-202610-998877");
    expect(msg).toContain("MOD: VUC | CARGA: — | DIST: 18,3 (~51 min)");
    expect(msg).toContain("FRETE: R$ 250,00 | PGTO: A faturar | STATUS: —");
  });

  it("C.2 paradas com endereço completo, número e CEP", () => {
    expect(msg).toContain("PARADA 01 — COLETA");
    expect(msg).toContain("Local: Rua das Flores, 1234 — —");
    expect(msg).toContain("Bairro/UF: Vila Madalena, São Paulo/SP · 01310-100");
    expect(msg).toContain("PARADA 02 — ENTREGA");
    expect(msg).toContain("Local: Av. Paulista, 1000 — —");
    expect(msg).toContain("Bairro/UF: Bela Vista, São Paulo/SP · 01310-100");
  });

  it("C.3 links do Google Maps incluem número, bairro, cidade, UF e CEP", () => {
    expect(msg).toContain(
      "Rota: https://maps.google.com/?q=Rua%20das%20Flores%201234%20Vila%20Madalena%20S%C3%A3o%20Paulo%20SP%2001310-100",
    );
    expect(msg).toContain(
      "Rota: https://maps.google.com/?q=Av.%20Paulista%201000%20Bela%20Vista%20S%C3%A3o%20Paulo%20SP%2001310-100",
    );
  });

  it("C.4 observações da parada e observação geral da OS", () => {
    expect(msg).toContain("Obs.: Entrar pela doca 2");
    expect(msg).toContain("Obs.: Ligar ao chegar");
    expect(msg).toContain("OBS. GERAL: Não subir no dock antes das 8h");
  });

  it("C.5 ícone dinâmico do veículo (Moto/Carro/VUC) preservado", () => {
    expect(iconeVeiculo({ veiculoTipo: "Moto" })).toBe("🏍️");
    expect(iconeVeiculo({ veiculoTipo: "Carro de Passeio" })).toBe("🚗");
    expect(iconeVeiculo({ veiculoTipo: "VUC" })).toBe("🚚");
    expect(iconeVeiculo({ veiculoTipo: "Truck" })).toBe("🚚");
  });
});
