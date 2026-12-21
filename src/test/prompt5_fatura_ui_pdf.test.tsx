import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import fs from "node:fs";
import path from "node:path";
import { gerarPDFFatura, type PdfFaturaInput } from "@/utils/pdfFatura";
import type { DadosEmpresaFatura, DadosClienteFatura } from "@/services/financeiro/faturaService";

const EMPRESA: DadosEmpresaFatura = {
  razaoSocial: "CONEXÃO TRANSPORTES LTDA",
  nomeFantasia: "CONEXÃO EXPRESS",
  cnpj: "31.227.975/0001-80",
  ie: "119836105110",
  inscricaoMunicipal: "000000060458216",
  endereco: "Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP",
  cidade: "São Caetano do Sul",
  uf: "SP",
  cep: "09510-000",
  telefone: "(11) 94980-7070",
  email: "financeiro@conexaoexpress.com.br",
  emailFinanceiro: "financeiro@conexaoexpress.com.br",
  banco: "Efí Empresas (364)",
  agencia: "0001",
  conta: "924670-3",
  pix: "11913254847",
  logoPath: "/logos/logo-conexao-colorido.png",
  contaBancariaId: "efi_empresas_364",
  contaBancariaLabel: "Efí Empresas (364) — padrão",
  contaCompleta: "924670-3",
  digito: "3",
  beneficiario: "CONEXÃO TRANSPORTES",
  estiloPdfPadrao: "padrao_cronologico",
};

const CLIENTE: DadosClienteFatura = {
  razaoSocial: "7 Oliveiras Comercio LTDA",
  nomeFantasia: "7 Oliveiras",
  cnpj: "25.048.171/0001-11",
  ie: "140.961.155.115",
  inscricaoMunicipal: null,
  endereco: "",
  cidade: "São Paulo",
  uf: "SP",
  vencimentoPadraoDias: 15,
  tipoCobranca: "personalizada",
  tabelaValoresPadraoId: null,
  enderecoCompleto: "Rua Córrego do Bom Jesus, 307 - Cidade Centenário - CEP: 03933-030 - São Paulo/SP",
  email: "iuri.dias@7oliveiras.com.br",
  emailFinanceiro: null,
  emailsPara: ["iuri.dias@7oliveiras.com.br"],
  emailsCopia: [],
  todosEmails: ["iuri.dias@7oliveiras.com.br"],
};

const item = (id: string, romaneio: string, valor: number, alocacaoId: string) => ({
  id,
  fatura_id: "f1",
  os_id: null,
  alocacao_id: alocacaoId,
  cliente_id: "c1",
  romaneio,
  descricao: `ALOC — ${romaneio}`,
  data_servico: "2026-12-14",
  valor_base: valor,
  valor_adicionais: 0,
  valor_descontos: 0,
  valor_total: valor,
  km_excedente: 0,
  pedagio_cliente: 0,
  ajudante_cliente: 0,
  diaria_cliente: 0,
  saidas_adicionais_cliente: 0,
  status: "ativo",
  criado_por: null,
  criado_em: "2026-12-21T00:00:00Z",
  atualizado_em: "2026-12-21T00:00:00Z",
});

const FATURA = {
  id: "f1",
  tenant_id: "t1",
  numero: null,
  numero_cliente: null,
  cliente_id: "c1",
  modelo: "conexao_express",
  descricao: "",
  data_emissao: "2026-12-21",
  competencia_inicio: null,
  competencia_fim: null,
  vencimento: "2027-01-20",
  valor_bruto: 889,
  descontos: 0,
  acrescimos: 0,
  valor_total: 889,
  status: "aprovada",
  observacao: "Referente aos romaneios nº 050.757 e 050.858.",
  observacao_fiscal: null,
  conta_receber_id: null,
  criado_por: null,
  criado_em: "2026-12-21T00:00:00Z",
  atualizado_por: null,
  atualizado_em: "2026-12-21T00:00:00Z",
  cancelado_em: null,
  cancelado_por: null,
  motivo_cancelamento: null,
  metadata: { numeroManual: "OC-7OL-21" },
  itens: [
    item("i1", "050.757", 312, "a1"),
    item("i2", "050.858", 265, "a2"),
    item("i3", "050.757", 312, "a3"),
  ],
};

const FATURA_VAZIA = {
  ...FATURA,
  id: "f-vazia",
  valor_bruto: 0,
  valor_total: 0,
  itens: [],
  status: "aprovada",
};

vi.mock("@/services/financeiro/faturaService", () => ({
  buscarFaturaComItens: vi.fn(async (id: string) => (id === "f-vazia" ? FATURA_VAZIA : FATURA)),
  atualizarFatura: vi.fn(async () => ({ success: true, fatura: FATURA })),
  emitirFatura: vi.fn(async () => ({ success: true, numero: "FAT-2026-000031" })),
  cancelarFatura: vi.fn(async () => ({ success: true })),
  removerItemFatura: vi.fn(async () => ({ success: true })),
  buscarDadosEmpresaParaFatura: vi.fn(async () => EMPRESA),
  buscarClienteParaFatura: vi.fn(async () => CLIENTE),
  montarPreviaFatura: vi.fn(() => ({
    numero: "Rascunho",
    descricao: "",
    cliente: CLIENTE.razaoSocial,
    data: "2026-12-21",
    vencimento: "2027-01-20",
    itens: [],
    subtotal: 889,
    acrescimos: 0,
    descontos: 0,
    total: 889,
    observacao: "",
    empresa: EMPRESA,
    dadosCliente: CLIENTE,
    competenciaInicio: null,
    competenciaFim: null,
    statusComercial: "Aprovada",
  })),
  montarInputPdfFatura: vi.fn(() => ({
    modelo: "conexao_express",
    numero: "Rascunho",
    descricao: "",
    cliente: CLIENTE.razaoSocial,
    clienteCnpj: CLIENTE.cnpj,
    clienteIe: CLIENTE.ie,
    data: "2026-12-21",
    vencimento: "2027-01-20",
    itens: [],
    subtotal: 889,
    acrescimos: 0,
    descontos: 0,
    total: 889,
    observacao: "",
    empresa: EMPRESA,
    dadosCliente: CLIENTE,
  })),
  sugerirModeloFaturaParaCliente: vi.fn(async () => "conexao_express"),
  sugerirVencimentoParaCliente: vi.fn(async () => "2027-01-20"),
  montarDescricaoCalvo: vi.fn(() => ""),
  montarObservacaoRomaneios: vi.fn(() => "Referente aos romaneios nº 050.757 e 050.858."),
  enviarFaturaParaValidacao: vi.fn(async () => ({ success: true })),
  aprovarFatura: vi.fn(async () => ({ success: true })),
  devolverFaturaParaRascunho: vi.fn(async () => ({ success: true })),
  verificarNumeroFaturaManualDisponivel: vi.fn(async () => ({ disponivel: true })),
  criarFaturaComItens: vi.fn(),
}));

vi.mock("@/services/financeiro/composicaoOperacaoService", () => ({
  buscarComposicaoOperacaoAlocacao: vi.fn(async () => null),
  buscarIdentificadoresConexaoItens: vi.fn(async () => ({})),
}));

import { FaturaPanel } from "@/components/financeiro/FaturaPanel";

function extrairTextoPdf(buffer: Buffer): string {
  const texto = new TextDecoder("windows-1252").decode(buffer);
  return texto.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n");
}

async function renderPanel(faturaId = "f1") {
  render(
    <MemoryRouter>
      <FaturaPanel
        open
        onOpenChange={() => {}}
        itens={[]}
        clienteNome="7 Oliveiras"
        onEmitida={() => {}}
        faturaId={faturaId}
      />
    </MemoryRouter>
  );
  await waitFor(() => expect(screen.queryByText(/carregando/)).toBeNull());
  await waitFor(() => expect(screen.getAllByText("Nº Conexão").length).toBeGreaterThan(0));
}

afterEach(() => {
  cleanup();
});

describe("PROMPT 5 — modal Emitir Fatura e trava visual", () => {
  it("exibe Razão Social, Nome Fantasia, CNPJ, IE, Endereço, E-mail, conta bancária e totais em centavos", async () => {
    await renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /Emitir Fatura/i }));
    await waitFor(() => expect(screen.getByText("Dados do Tomador / Cliente")).toBeTruthy());

    expect(screen.getByText("Razão Social")).toBeTruthy();
    expect(screen.getByText("7 Oliveiras Comercio LTDA")).toBeTruthy();
    expect(screen.getByText(/Nome Fantasia: 7 Oliveiras/)).toBeTruthy();
    expect(screen.getByText("CNPJ/CPF")).toBeTruthy();
    expect(screen.getByText("25.048.171/0001-11")).toBeTruthy();
    expect(screen.getByText("Inscrição Estadual (IE)")).toBeTruthy();
    expect(screen.getByText("140.961.155.115")).toBeTruthy();
    expect(screen.getByText("Endereço completo")).toBeTruthy();
    expect(screen.getByText(CLIENTE.enderecoCompleto as string)).toBeTruthy();
    expect(screen.getByText("E-mail de faturamento")).toBeTruthy();
    expect(screen.getByText("iuri.dias@7oliveiras.com.br")).toBeTruthy();

    expect(screen.getByText("Dados da Fatura & Recebimento")).toBeTruthy();
    expect(screen.getByText("OC-7OL-21")).toBeTruthy();
    expect(screen.getByText("Romaneios/OC")).toBeTruthy();
    expect(screen.getByText("050.757, 050.858")).toBeTruthy();
    expect(screen.getByText("Qtd. de serviços")).toBeTruthy();
    expect(screen.getByText("Estilo do PDF")).toBeTruthy();
    expect(screen.getByText("Conta bancária")).toBeTruthy();
    expect(screen.getAllByText(/Efí Empresas \(364\)/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Ag\. 0001 · CC 924670-3 · PIX 11913254847/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Valor total").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/R\$ 889,00/).length).toBeGreaterThan(0);
  });

  it("desabilita Emitir Fatura e exibe aviso quando não há itens/valor R$ 0,00", async () => {
    await renderPanel("f-vazia");
    const botao = screen.getByRole("button", { name: /Emitir Fatura/i }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    expect(screen.getByText("Não é possível emitir fatura sem itens ou com valor R$ 0,00")).toBeTruthy();
    const src = fs.readFileSync(path.join(process.cwd(), "src/components/financeiro/FaturaPanel.tsx"), "utf8");
    expect(src).toContain("disabled={emitindo || !podeEmitir}");
    expect(src).toContain("disabled={!clienteNome || emitindo || !podeEmitir}");
    expect(src).toContain("criarFaturaComItens({");
    expect(src).toContain("setErro(res.error || \"Erro ao criar rascunho\")");
  });
});

const INPUT_PDF: PdfFaturaInput = {
  modelo: "conexao_express",
  estiloPdf: "padrao_cronologico",
  numero: "FAT-2026-000031",
  cliente: "7 Oliveiras Comercio LTDA",
  clienteCnpj: "25.048.171/0001-11",
  clienteIe: "140.961.155.115",
  data: "2026-12-21",
  vencimento: "2027-01-20",
  itens: [
    {
      data: "2026-12-14",
      os: "ALOC-20261214-0002",
      romaneio: "050.757",
      descricao: "ALOC-20261214-0002 — Origem › Destino",
      valor: 312,
      numeroOS: "ALOC-20261214-0002",
      servicoTrajeto: "Origem › Destino",
      valorBase: 312,
      valorAdicionais: 0,
      valorDescontos: 0,
      prestadorNome: "Rogerio Ferreira Da Silva",
      modal: "Fiorino",
      regiaoRota: "São Paulo / ABC",
      paradasQtd: 2,
      documentoFiscal: "NF-e 123",
      statusRecebedor: "entregue",
      alocacaoId: "a1",
    },
  ],
  subtotal: 312,
  acrescimos: 0,
  descontos: 0,
  total: 312,
  observacao: "",
  empresa: EMPRESA,
  dadosCliente: CLIENTE,
};

describe("PROMPT 5 — PDF institucional e bloco CLIENTE / TOMADOR nos 3 estilos", () => {
  it("cabeçalho em 2+ linhas sem RNTRC e cliente estruturado nos 3 estilos", async () => {
    for (const estilo of ["padrao_cronologico", "por_prestador", "analitico_comprovantes"] as const) {
      const doc = await gerarPDFFatura({ ...INPUT_PDF, estiloPdf: estilo });
      const texto = extrairTextoPdf(Buffer.from(doc.output("arraybuffer")));
      expect(texto).toContain("CNPJ: 31.227.975/0001-80");
      expect(texto).toContain("IE: 119836105110");
      expect(texto).toContain("IM: 000000060458216");
      expect(texto).toContain("Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP");
      expect(texto).toContain("(11) 94980-7070");
      expect(texto.toUpperCase()).not.toContain("RNTRC");
      expect(texto).toContain("CLIENTE / TOMADOR");
      expect(texto).toContain("RAZÃO SOCIAL");
      expect(texto).toContain("7 Oliveiras Comercio LTDA");
      expect(texto).toContain("NOME FANTASIA");
      expect(texto).toContain("CNPJ/CPF");
      expect(texto).toContain("25.048.171/0001-11");
      expect(texto).toContain("INSCRIÇÃO ESTADUAL");
      expect(texto).toContain("140.961.155.115");
      expect(texto).toContain("ENDEREÇO COMPLETO");
      expect(texto).toContain("Rua Córrego do Bom Jesus");
      expect(texto).toContain("E-MAIL");
      expect(texto).toContain("iuri.dias@7oliveiras.com.br");
      expect(texto).toMatch(/Página 1 de \d+/);
    }
  });

  it("código do cabeçalho usa linhas separadas com • e não a linha única com |", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/utils/pdfFatura.ts"), "utf8");
    expect(src).toContain('join("   •   ")');
    expect(src).not.toContain('].join(" | ")');
    expect(src).toContain('"CLIENTE / TOMADOR"');
    expect(src).toContain("drawBlocoClienteTomadorFatura(doc, input, y)");
  });
});
