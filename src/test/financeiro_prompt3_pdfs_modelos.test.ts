import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  gerarPDFFatura,
  calcularTotaisFaturaPDF,
  calcularDecomposicaoItemFaturaPDF,
  agruparItensFaturaPorPrestador,
  selecionarEvidenciasDoItem,
  calcularLayoutCabecalhoFatura,
  retangulosSobrepostos,
  type PdfFaturaInput,
  type EvidenciaFaturaPDF,
} from "@/utils/pdfFatura";
import {
  DADOS_INSTITUCIONAIS_CONEXAO,
  ESTILOS_PDF_FATURA,
  obterContaBancariaEmpresa,
  obterDadosBancariosOficiaisFatura,
} from "@/services/financeiro/contasBancariasEmpresa";
import { redimensionarDimensoes } from "@/lib/pdf/imagemPdf";
import type { DadosEmpresaFatura } from "@/services/financeiro/faturaService";

function lerFonte(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

function extrairTexto(buffer: Buffer): string {
  let texto: string;
  try {
    texto = new TextDecoder("windows-1252").decode(buffer);
  } catch {
    texto = buffer.toString("latin1");
  }
  // jsPDF escapa parênteses/contrabarras em strings do content stream.
  return texto
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\n/g, "\n");
}

const EMPRESA_EFI: DadosEmpresaFatura = {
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
  contaCompleta: "924670-3",
  digito: "3",
  beneficiario: "CONEXÃO TRANSPORTES",
  estiloPdfPadrao: "padrao_cronologico",
};

const INPUT_BASE: PdfFaturaInput = {
  modelo: "conexao_express",
  estiloPdf: "padrao_cronologico",
  numero: "FAT-2026-000031",
  descricao: "Fatura 7 Oliveiras — teste Prompt 3",
  cliente: " 7 Oliveiras",
  clienteCnpj: "11.222.333/0001-81",
  clienteIe: null,
  data: "2026-12-21",
  vencimento: "2027-01-20",
  competenciaInicio: "2026-12-14",
  competenciaFim: "2026-12-15",
  statusComercial: "Aguardando aprovação",
  itens: [
    {
      data: "2026-12-14",
      os: "ALOC-20261214-0002",
      romaneio: "050.757",
      descricao: "ALOC-20261214-0002 — Cidade Centenário → Santo André",
      valor: 312,
      numeroOS: "ALOC-20261214-0002",
      servicoTrajeto: "Cidade Centenário › Santo André",
      valorBase: 265,
      valorAdicionais: 0,
      valorDescontos: 0,
      kmExcedente: 47,
      pedagioCliente: 0,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      prestadorId: "p1",
      prestadorNome: "Rogerio Ferreira Da Silva",
      modal: "Fiorino",
      regiaoRota: "Cidade Centenário / Santo André",
      paradasQtd: 3,
      documentoFiscal: "NF-e 12345",
      statusRecebedor: "entregue · João",
      alocacaoId: "aloc-a",
    },
    {
      data: "2026-12-15",
      os: "OS-202612-0001",
      romaneio: "050.858",
      descricao: "OS-202612-0001 — Centro → ABC",
      valor: 120,
      numeroOS: "OS-202612-0001",
      servicoTrajeto: "Centro › ABC",
      valorBase: 100,
      valorAdicionais: 20,
      valorDescontos: 0,
      kmExcedente: 0,
      pedagioCliente: 20,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      prestadorId: "p2",
      prestadorNome: "Alice Souza",
      modal: "VUC",
      regiaoRota: "Centro / ABC",
      paradasQtd: 2,
      documentoFiscal: "—",
      statusRecebedor: "entregue · Maria",
      alocacaoId: "aloc-b",
    },
    {
      data: "2026-12-15",
      os: "ALOC-20261215-0009",
      romaneio: "050.900",
      descricao: "ALOC-20261215-0009 — Leste → Oeste",
      valor: 190,
      numeroOS: "ALOC-20261215-0009",
      servicoTrajeto: "Leste › Oeste",
      valorBase: 180,
      valorAdicionais: 0,
      valorDescontos: 10,
      kmExcedente: 20,
      pedagioCliente: 0,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      prestadorId: "p1",
      prestadorNome: "Rogerio Ferreira Da Silva",
      modal: "Fiorino",
      regiaoRota: "Leste / Oeste",
      paradasQtd: 1,
      documentoFiscal: "CT-e 9988",
      statusRecebedor: "entregue · Ana",
      alocacaoId: "aloc-c",
    },
  ],
  subtotal: 545,
  acrescimos: 87,
  descontos: 10,
  total: 622,
  observacao: "",
  empresa: EMPRESA_EFI,
  dadosCliente: {
    razaoSocial: " 7 Oliveiras Comercio LTDA",
    nomeFantasia: " 7 Oliveiras",
    cnpj: "11.222.333/0001-81",
    ie: null,
    inscricaoMunicipal: null,
    endereco: "Rua Córrego do Bom Jesus, 307",
    cidade: "São Paulo",
    uf: "SP",
    vencimentoPadraoDias: 30,
    tipoCobranca: null,
    tabelaValoresPadraoId: null,
  },
} as PdfFaturaInput;

const EVIDENCIAS_MISTURADAS: EvidenciaFaturaPDF[] = [
  { url: "https://cdn/foto-a.jpg", label: "Foto Fachada", alocacaoId: "aloc-a", paradaId: "par-1" },
  { url: "https://cdn/foto-a-entrega.jpg", label: "Foto Entrega", alocacaoId: "aloc-a", paradaId: "par-1" },
  { url: "https://cdn/foto-b.jpg", label: "Foto Fachada", alocacaoId: "aloc-b", paradaId: "par-2" },
  { url: "https://cdn/foto-a-outra-parada.jpg", label: "Foto Entrega", alocacaoId: "aloc-a", paradaId: "par-9" },
  { url: "https://cdn/sem-aloc.jpg", label: "Assinatura", alocacaoId: null, paradaId: null },
];

async function gerarTexto(input: PdfFaturaInput): Promise<string> {
  const doc = await gerarPDFFatura(input);
  return extrairTexto(Buffer.from(doc.output("arraybuffer")));
}

describe("PROMPT 3 — dados institucionais e bancários oficiais", () => {
  it("centraliza dados institucionais (sem RNTRC e endereço oficial)", () => {
    expect(DADOS_INSTITUCIONAIS_CONEXAO.razaoSocial).toBe("CONEXÃO TRANSPORTES LTDA");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.marca).toBe("CONEXÃO EXPRESS");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.tagline).toBe("Você cuida do seu negócio, nós cuidamos da sua entrega.");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.cnpj).toBe("31.227.975/0001-80");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.ie).toBe("119836105110");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.im).toBe("000000060458216");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.endereco).toBe("Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.telefone).toBe("(11) 94980-7070");
    expect(DADOS_INSTITUCIONAIS_CONEXAO.rntrc).toBeNull();
    const fonte = lerFonte("src/services/financeiro/contasBancariasEmpresa.ts");
    expect(fonte).toContain("Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP");
    expect(fonte).not.toMatch(/Rntrc:\s*["'][0-9]/);
  });

  it("Efí Empresas (364) é o padrão e BTG Pactual é alternativa oficial", () => {
    const efi = obterDadosBancariosOficiaisFatura();
    expect(efi.banco).toBe("Efí Empresas (364)");
    expect(efi.favorecido).toBe("CONEXÃO TRANSPORTES");
    expect(efi.agencia).toBe("0001");
    expect(efi.contaCompleta).toBe("924670-3");
    expect(efi.pix).toBe("11913254847");
    const btg = obterDadosBancariosOficiaisFatura("btg_pactual");
    expect(btg.banco).toBe("BTG PACTUAL");
    expect(btg.agencia).toBe("0050");
    expect(btg.contaCompleta).toBe("572559-5");
    expect(btg.pix).toBe("atendimento@conexaoexpress.com.br");
    // Compatibilidade Prompt 2 preservada
    expect(obterContaBancariaEmpresa("btg_pactual").banco).toBe("BTG Pactual");
  });

  it("3 estilos oficiais listados no seletor", () => {
    expect(ESTILOS_PDF_FATURA.map((e) => e.id)).toEqual([
      "padrao_cronologico",
      "por_prestador",
      "analitico_comprovantes",
    ]);
  });
});

describe("PROMPT 3 — os 3 modelos de PDF", () => {
  it("todos os 3 modelos: dados oficiais, sem RNTRC, sem inglês e Efí padrão", async () => {
    for (const estilo of ["padrao_cronologico", "por_prestador", "analitico_comprovantes"] as const) {
      const texto = await gerarTexto({ ...INPUT_BASE, estiloPdf: estilo });
      expect(texto).toContain("31.227.975/0001-80");
      expect(texto).toContain("119836105110");
      expect(texto).toContain("000000060458216");
      expect(texto).toContain("Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP");
      expect(texto).toContain("(11) 94980-7070");
      expect(texto.toUpperCase()).not.toContain("RNTRC");
      expect(texto).not.toContain("Page ");
      expect(texto).toMatch(/Página 1 de \d+/);
      expect(texto).toContain("Efí Empresas (364)");
      expect(texto).toContain("0001");
      expect(texto).toContain("924670-3");
      expect(texto).toContain("11913254847");
    }
  });

  it("padrao_cronologico: 7 colunas, totais em centavos, 2 assinaturas", async () => {
    const texto = await gerarTexto({ ...INPUT_BASE, estiloPdf: "padrao_cronologico" });
    expect(texto).toContain("RELAÇÃO CRONOLÓGICA");
    expect(texto).toContain("RASTREABILIDADE");
    expect(texto).toContain("DOC. FISCAL");
    expect(texto).toContain("NOME DO PRESTADOR");
    expect(texto).toContain("MODAL");
    expect(texto).toContain("ROTA");
    expect(texto).toContain("Subtotal dos Serviços");
    expect(texto).toContain("Adicionais (KM / Pedágio / Espera / Taxas)");
    expect(texto).toContain("Descontos");
    expect(texto).toContain("TOTAL LÍQUIDO A PAGAR");
    expect(texto).toContain("Conexão Express — Financeiro");
    expect(texto).toContain("Aceite / Conferência do Cliente");
    expect(texto).toContain("ALOC-20261214-0002");
    expect(texto).toContain("NF-e 12345");
    expect(texto).toContain("Rogerio Ferreira Da Silva");

    const totais = calcularTotaisFaturaPDF(INPUT_BASE);
    expect(totais.subtotalCentavos).toBe(54500);
    expect(totais.adicionaisCentavos).toBe(8700);
    expect(totais.descontosCentavos).toBe(1000);
    expect(totais.totalCentavos).toBe(62200);
    expect(totais.subtotalCentavos + totais.adicionaisCentavos - totais.descontosCentavos).toBe(totais.totalCentavos);
    expect(texto).toContain("R$ 622,00");
  });

  it("por_prestador: agrupa por prestador, subtotais individuais e total geral", async () => {
    const texto = await gerarTexto({ ...INPUT_BASE, estiloPdf: "por_prestador" });
    expect(texto).toContain("EXTRATO EXECUTIVO POR PRESTADOR");
    expect(texto).toContain("DETALHAMENTO AGRUPADO POR PRESTADOR");
    expect(texto).toContain("PRESTADOR: Rogerio Ferreira Da Silva");
    expect(texto).toContain("PRESTADOR: Alice Souza");
    expect(texto).toContain("Subtotal — Rogerio Ferreira Da Silva");
    expect(texto).toContain("Subtotal — Alice Souza");
    expect(texto).toContain("TOTAL GERAL DA FATURA (3 OS / OC Aloc)");
    expect(texto).toContain("TRANSFERÊNCIA BANCÁRIA");
    expect(texto).toContain("PIX INSTANTÂNEO");

    const grupos = agruparItensFaturaPorPrestador(INPUT_BASE.itens);
    expect(grupos).toHaveLength(2);
    const p1 = grupos.find((g) => g.prestadorId === "p1");
    const p2 = grupos.find((g) => g.prestadorId === "p2");
    expect(p1?.itens).toHaveLength(2);
    expect(p1?.subtotalCentavos).toBe(50200);
    expect(p2?.itens).toHaveLength(1);
    expect(p2?.subtotalCentavos).toBe(12000);
    const somaSubtotais = grupos.reduce((s, g) => s + g.subtotalCentavos, 0);
    expect(somaSubtotais).toBe(calcularTotaisFaturaPDF(INPUT_BASE).totalCentavos);
  });

  it("analitico_comprovantes: decomposição exata por rubrica e nota sem comprovante", async () => {
    const texto = await gerarTexto({ ...INPUT_BASE, estiloPdf: "analitico_comprovantes" });
    expect(texto).toContain("DEMONSTRATIVO ANALÍTICO & COMPROVANTES");
    expect(texto).toContain("Frete / Base");
    expect(texto).toContain("KM excedente");
    expect(texto).toContain("Pedágio");
    expect(texto).toContain("Ajudante");
    expect(texto).toContain("Diária");
    expect(texto).toContain("Saídas adicionais");
    expect(texto).toContain("Outros adicionais");
    expect(texto).toContain("Descontos");
    expect(texto).toContain("Total do Serviço");
    expect(texto).toContain("Nenhum comprovante anexado para este serviço.");

    const d1 = calcularDecomposicaoItemFaturaPDF(INPUT_BASE.itens[0]);
    expect(d1.freteBase).toBe(265);
    expect(d1.kmExcedente).toBe(47);
    expect(d1.pedagio).toBe(0);
    expect(d1.outrosAdicionais).toBe(0);
    expect(d1.total).toBe(312);
    expect(
      Math.round(d1.freteBase * 100) + Math.round(d1.kmExcedente * 100) +
      Math.round(d1.pedagio * 100) + Math.round(d1.ajudante * 100) +
      Math.round(d1.diaria * 100) + Math.round(d1.saidasAdicionais * 100) +
      Math.round(d1.outrosAdicionais * 100) - Math.round(d1.descontos * 100)
    ).toBe(d1.totalCentavos);

    const d2 = calcularDecomposicaoItemFaturaPDF(INPUT_BASE.itens[1]);
    expect(d2.freteBase).toBe(100);
    expect(d2.pedagio).toBe(20);
    expect(d2.outrosAdicionais).toBe(0); // não duplica pedagio em outros
    expect(d2.total).toBe(120);
  });

  it("analitico_comprovantes: isolamento estrito por alocacao_id/parada_id (sem vazar foto)", () => {
    const evItemA = selecionarEvidenciasDoItem(EVIDENCIAS_MISTURADAS, { alocacaoId: "aloc-a", paradaId: "par-1" });
    expect(evItemA.map((e) => e.url)).toEqual([
      "https://cdn/foto-a.jpg",
      "https://cdn/foto-a-entrega.jpg",
    ]);
    const evItemB = selecionarEvidenciasDoItem(EVIDENCIAS_MISTURADAS, { alocacaoId: "aloc-b" });
    expect(evItemB.map((e) => e.url)).toEqual(["https://cdn/foto-b.jpg"]);
    const evDesconhecido = selecionarEvidenciasDoItem(EVIDENCIAS_MISTURADAS, { alocacaoId: "aloc-x" });
    expect(evDesconhecido).toHaveLength(0);
    const evSemAloc = selecionarEvidenciasDoItem(EVIDENCIAS_MISTURADAS, { alocacaoId: "aloc-a", paradaId: "par-9" });
    expect(evSemAloc.map((e) => e.url)).toEqual(["https://cdn/foto-a-outra-parada.jpg"]);
  });

  it("troca limpa para BTG Pactual no PDF", async () => {
    const texto = await gerarTexto({
      ...INPUT_BASE,
      estiloPdf: "padrao_cronologico",
      empresa: {
        ...EMPRESA_EFI,
        banco: "BTG PACTUAL",
        agencia: "0050",
        conta: "572559-5",
        pix: "atendimento@conexaoexpress.com.br",
        contaBancariaId: "btg_pactual",
        contaCompleta: "572559-5",
        digito: "5",
      },
    });
    expect(texto).toContain("BTG PACTUAL");
    expect(texto).toContain("0050");
    expect(texto).toContain("572559-5");
    expect(texto).toContain("atendimento@conexaoexpress.com.br");
    expect(texto).not.toContain("11913254847");
  });

  it("status AGUARDANDO APROVAÇÃO fica em área isolada do título (sem colisão)", async () => {
    const pageWidth = 595;
    const margin = 40;
    const layout = calcularLayoutCabecalhoFatura(pageWidth, margin);
    expect(retangulosSobrepostos(layout.titulo, layout.badgeStatus)).toBe(false);
    expect(retangulosSobrepostos(layout.numero, layout.badgeStatus)).toBe(false);
    expect(retangulosSobrepostos(layout.emissao, layout.badgeStatus)).toBe(false);

    const texto = await gerarTexto({
      ...INPUT_BASE,
      estiloPdf: "padrao_cronologico",
      statusComercial: "Aguardando aprovação",
      numero: "Rascunho",
    });
    // Prompt 6: pré-emissão nunca imprime RASCUNHO/APROVADA no documento do cliente
    expect(texto).toContain("PRÉ-FATURA Nº");
    expect(texto).toContain("AGUARDANDO APROVAÇÃO");
    expect(texto).not.toContain("FATURA Nº RASCUNHO");
    expect(texto).not.toContain("APROVADA");
  });
});

describe("PROMPT 3 — logo/imagens otimizados e seletores de UI", () => {
  it("redimensiona logo para largura máxima ~640px e comprovantes ~1000px/0.72", () => {
    const dims = redimensionarDimensoes(1536, 1024, 640, 640);
    expect(dims.largura).toBe(640);
    expect(dims.altura).toBe(427);
    const evid = redimensionarDimensoes(2000, 1500, 1000, 1000);
    expect(evid.largura).toBe(1000);
    expect(evid.altura).toBe(750);

    const imgSrc = lerFonte("src/lib/pdf/imagemPdf.ts");
    expect(imgSrc).toContain("LOGO_PDF_MAX_WIDTH = 640");
    expect(imgSrc).toContain("EVIDENCIA_PDF_MAX_WIDTH = 1000");
    expect(imgSrc).toContain("EVIDENCIA_PDF_QUALITY = 0.72");
    expect(imgSrc).toContain("Promise.all");
    expect(imgSrc).toContain("canvas.toBlob");
  });

  it("UI oferece os 3 estilos em FaturaPanel, Prévia, FaturaLista e FaturaManual", () => {
    const fontes = [
      "src/components/financeiro/FaturaPanel.tsx",
      "src/components/financeiro/FaturaLista.tsx",
      "src/components/financeiro/FaturaManualDialog.tsx",
    ].map(lerFonte);
    for (const fonte of fontes) {
      expect(fonte).toContain("ESTILOS_PDF_FATURA");
      expect(fonte).toContain("Estilo do PDF");
    }
  });
});
