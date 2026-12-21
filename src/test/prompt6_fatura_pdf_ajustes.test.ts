import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  gerarPDFFatura,
  validarConteudoPdfFatura,
  resolverNumeracaoFaturaPdf,
  textoStatusFaturaPdf,
  periodoFaturaTexto,
  geometriaTotalLiquidoFatura,
  montarNomeArquivoFaturaPdf,
  MENSAGEM_FATURA_VAZIA_PDF,
  type PdfFaturaInput,
} from "@/utils/pdfFatura";
import {
  LOGO_FATURA_PDF_MAX_WIDTH,
  LOGO_FATURA_PDF_LARGURAS_FALLBACK,
  detectarCaixaConteudoRgba,
  redimensionarDimensoes,
} from "@/lib/pdf/imagemPdf";
import { enriquecerPdfFaturaInput } from "@/services/financeiro/faturaPdfEnriquecimentoService";
import { montarInputPdfFatura } from "@/services/financeiro/faturaService";
import type {
  DadosClienteFatura,
  DadosEmpresaFatura,
} from "@/services/financeiro/faturaService";
import type { FaturaComItens, FaturaItem } from "@/services/financeiro/faturaTypes";

const supabaseState = vi.hoisted(() => ({
  rows: {} as Record<string, Array<Record<string, unknown>>>,
  calls: [] as Array<{ tabela: string; colunas: string; filtro?: { coluna: string; valores: string[] } }>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (tabela: string) => ({
      select: (colunas: string) => {
        const executar = (filtro?: { coluna: string; valores: string[] }) => {
          supabaseState.calls.push({ tabela, colunas, filtro });
          let rows = supabaseState.rows[tabela] || [];
          if (filtro) {
            const valores = new Set(filtro.valores.map(String));
            rows = rows.filter((r) => valores.has(String(r[filtro.coluna] ?? "")));
          }
          return Promise.resolve({ data: rows, error: null });
        };
        return {
          in: (coluna: string, valores: string[]) => executar({ coluna, valores }),
          then: (
            resolve: (v: unknown) => void,
            reject?: (e: unknown) => void,
          ) => executar().then(resolve, reject),
        };
      },
    }),
  },
}));

const readSrc = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

function extrairTextoPdf(buffer: Buffer): string {
  const texto = new TextDecoder("windows-1252").decode(buffer);
  return texto.replace(/\\([()\\])/g, "$1").replace(/\\n/g, "\n");
}

const EMPRESA = {
  razaoSocial: "CONEXÃO TRANSPORTES LTDA",
  nomeFantasia: "Conexão Express",
  cnpj: "31.227.975/0001-80",
  ie: "119836105110",
  inscricaoMunicipal: "000000060458216",
  endereco: "Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP",
  cidade: "São Caetano do Sul",
  uf: "SP",
  cep: "09510-000",
  email: "financeiro@conexaoexpress.com.br",
  emailFinanceiro: "financeiro@conexaoexpress.com.br",
  telefone: "(11) 94980-7070",
  banco: "Efí Empresas (364)",
  agencia: "0001",
  conta: "924670-3",
  pix: "11913254847",
  logoPath: "/logos/logo-conexao-colorido.png",
} as unknown as DadosEmpresaFatura;

const CLIENTE = {
  razaoSocial: "7 Oliveiras Comercio LTDA",
  nomeFantasia: "7 Oliveiras",
  cnpj: "25.048.171/0001-11",
  ie: "140.961.155.115",
  inscricaoMunicipal: null,
  endereco: "Rua Córrego do Bom Jesus, 307",
  enderecoCompleto: "Rua Córrego do Bom Jesus, 307 - Cidade Centenário - São Paulo/SP",
  cidade: "São Paulo",
  uf: "SP",
  cep: "03933-030",
  email: "iuri.dias@7oliveiras.com.br",
  emailFinanceiro: "iuri.dias@7oliveiras.com.br",
  emailsPara: ["iuri.dias@7oliveiras.com.br"],
  emailsCopia: [],
  vencimentoPadraoDias: 30,
  tipoCobranca: null,
  tabelaValoresPadraoId: null,
} as unknown as DadosClienteFatura;

const ENTREGA_VAZIA = {
  foto_fachada_url: null,
  foto_entrega_url: null,
  foto_canhoto_url: null,
  assinatura_url: null,
  status: "entregue",
  nome_recebedor: "Recebedor",
};

function prepararMockBanco() {
  supabaseState.calls = [];
  supabaseState.rows = {
    alocacoes_escala: [
      {
        id: "aloc-1",
        codigo_alocacao: "ALOC-20261214-0002",
        ordem_servico_id: null,
        prestador_id: "p1",
        data_escala: "2026-12-14T03:00:00.000Z",
        tipo_veiculo: "fiorino",
        total_paradas: 10,
        metadata: {
          origem_bairro: "Cidade Centenário",
          destino_bairro: "Cidade Centenário",
          origem_cidade: "São Paulo",
          destino_cidade: "São Paulo",
        },
      },
      {
        id: "aloc-2",
        codigo_alocacao: "ALOC-20261215-0003",
        ordem_servico_id: null,
        prestador_id: "p2",
        data_escala: "2026-12-15T03:00:00.000Z",
        tipo_veiculo: "fiorino",
        total_paradas: 7,
        metadata: {
          origem_bairro: "Cidade Centenário",
          destino_bairro: "Cidade Centenário",
          origem_cidade: "São Paulo",
          destino_cidade: "São Paulo",
        },
      },
      {
        id: "aloc-3",
        codigo_alocacao: "ALOC-20261215-0004",
        ordem_servico_id: null,
        prestador_id: "p1",
        data_escala: "2026-12-15T03:00:00.000Z",
        tipo_veiculo: "fiorino",
        total_paradas: 10,
        metadata: {
          origem_bairro: "Cidade Centenário",
          destino_bairro: "Cidade Centenário",
          origem_cidade: "São Paulo",
          destino_cidade: "São Paulo",
        },
      },
    ],
    ordens_servico: [],
    prestadores: [
      { id: "p1", nome_completo: "Rogerio Ferreira Da Silva" },
      { id: "p2", nome_completo: "Lara Gabriela dos Santos Garcia" },
    ],
    fiscal_documentos_vinculados: [],
    fiscal_nfse: [],
    fiscal_ctes: [],
    entregas_protocolo: [],
    rota_paradas: [
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `rp-1-${i}`,
        alocacao_id: "aloc-1",
        os_id: null,
      })),
      ...Array.from({ length: 7 }, (_, i) => ({
        id: `rp-2-${i}`,
        alocacao_id: "aloc-2",
        os_id: null,
      })),
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `rp-3-${i}`,
        alocacao_id: "aloc-3",
        os_id: null,
      })),
    ],
  };
}

function itemFatura(
  id: string,
  alocacaoId: string,
  dataServico: string,
  valorBase: number,
  valorAdicionais: number,
  romaneio: string
): FaturaItem {
  return {
    id,
    fatura_id: "FATURA",
    os_id: null,
    alocacao_id: alocacaoId,
    cliente_id: "c1",
    romaneio,
    descricao: `Serviço — Romaneio ${romaneio}`,
    data_servico: dataServico,
    valor_base: valorBase,
    valor_adicionais: valorAdicionais,
    valor_descontos: 0,
    valor_total: valorBase + valorAdicionais,
    km_excedente: 0,
    pedagio_cliente: valorAdicionais,
    ajudante_cliente: 0,
    diaria_cliente: 0,
    saidas_adicionais_cliente: 0,
    status: "ativo",
    criado_por: null,
    criado_em: "2026-12-21T01:05:40.942Z",
    atualizado_em: "2026-12-21T01:05:40.942Z",
  };
}

function faturaMock4b(): FaturaComItens {
  const itens = [
    itemFatura("fi-1", "aloc-1", "2026-12-14", 312, 40, "050.757"),
    itemFatura("fi-2", "aloc-2", "2026-12-15", 265, 0, "050.858"),
  ];
  return {
    id: "4b00d1de-3ef0-4255-83b7-b53bda16b98c",
    tenant_id: "tenant-1",
    numero: null,
    numero_cliente: null,
    cliente_id: "c1",
    modelo: "conexao_express",
    descricao: "",
    data_emissao: "2026-12-21",
    competencia_inicio: null,
    competencia_fim: null,
    vencimento: "2027-01-20",
    valor_bruto: 577,
    descontos: 0,
    acrescimos: 0,
    valor_total: 617,
    status: "aguardando_aprovacao",
    observacao: "Referente aos romaneios nº 050.757 e 050.858.",
    observacao_fiscal: null,
    conta_receber_id: null,
    criado_por: null,
    criado_em: "2026-12-21T01:05:40.789Z",
    atualizado_por: null,
    atualizado_em: "2026-12-21T01:06:20.426Z",
    cancelado_em: null,
    cancelado_por: null,
    motivo_cancelamento: null,
    metadata: { modelo: "conexao_express", descricao: "" },
    itens,
  };
}

function faturaMock3a(): FaturaComItens {
  const itens = [itemFatura("fi-3", "aloc-3", "2026-12-15", 312, 40, "050.757")];
  return {
    ...faturaMock4b(),
    id: "3a6cfb06-de95-41f4-a16d-5c83b5f69071",
    valor_bruto: 312,
    valor_total: 352,
    status: "rascunho",
    itens,
  };
}

async function inputEnriquecidoMock() {
  prepararMockBanco();
  const base = montarInputPdfFatura(faturaMock4b(), EMPRESA, CLIENTE);
  return enriquecerPdfFaturaInput(base);
}

describe("1) Cabeçalho clean, logo auto-trim PNG e dados institucionais", () => {
  it("1.1 auto-trim ignora bordas transparentes/brancas e mantém aspect ratio", () => {
    const w = 8;
    const h = 6;
    const rgba = new Uint8ClampedArray(w * h * 4);
    const setPx = (x: number, y: number, r: number, g: number, b: number, a: number) => {
      const i = (y * w + x) * 4;
      rgba[i] = r;
      rgba[i + 1] = g;
      rgba[i + 2] = b;
      rgba[i + 3] = a;
    };
    // borda branca opaca e transparente
    for (let x = 0; x < w; x++) {
      setPx(x, 0, 255, 255, 255, 255);
      setPx(x, h - 1, 255, 255, 255, 255);
    }
    // conteúdo colorido em x=2..5, y=1..4
    for (let y = 1; y <= 4; y++) {
      for (let x = 2; x <= 5; x++) setPx(x, y, 59, 30, 109, 255);
    }
    const caixa = detectarCaixaConteudoRgba(rgba, w, h);
    expect(caixa).toEqual({ x: 2, y: 1, largura: 4, altura: 4 });

    const dims = redimensionarDimensoes(1468, 384, LOGO_FATURA_PDF_MAX_WIDTH, 900);
    expect(dims.largura).toBe(900);
    expect(dims.altura).toBe(235);
    expect(Math.abs(dims.largura / dims.altura - 1468 / 384)).toBeLessThan(0.02);
  });

  it("1.2 logo da fatura usa auto-trim, PNG otimizado ~900px e fallback 720/640", () => {
    const imgSrc = readSrc("src/lib/pdf/imagemPdf.ts");
    expect(LOGO_FATURA_PDF_MAX_WIDTH).toBe(900);
    expect([...LOGO_FATURA_PDF_LARGURAS_FALLBACK]).toEqual([900, 720, 640]);
    expect(imgSrc).toContain("LOGO_FATURA_PDF_MAX_WIDTH = 900");
    expect(imgSrc).toContain("LOGO_FATURA_PDF_ALVO_BYTES = 80 * 1024");
    expect(imgSrc).toContain("detectarCaixaConteudoRgba");
    expect(imgSrc).toContain("otimizarDataUrlLogo");
    expect(imgSrc).toContain('canvas.toBlob(resolve, "image/png")');
    expect(imgSrc).toContain("carregarImagemUrlLogoOtimizada");
    expect(imgSrc).toContain("otimizarDataUrlLogo(input.logoBase64");
    // comprovantes continuam em JPEG 0.72
    expect(imgSrc).toContain("EVIDENCIA_PDF_QUALITY = 0.72");
    // constante legada preservada (compatibilidade Prompt 3)
    expect(imgSrc).toContain("LOGO_PDF_MAX_WIDTH = 640");
  });

  it("1.3 cabeçalho sem texto redundante e com e-mail institucional exatamente 1 vez", async () => {
    const input = await inputEnriquecidoMock();
    const src = readSrc("src/utils/pdfFatura.ts");
    const inicioHeader = src.indexOf("function drawCabecalhoOficialFatura");
    const fimHeader = src.indexOf("function drawCabecalhoContinuacaoFatura");
    const blocoHeader = src.slice(inicioHeader, fimHeader);
    expect(blocoHeader).not.toContain("DADOS_INSTITUCIONAIS_CONEXAO.marca");
    expect(blocoHeader).not.toContain("CONEXÃO EXPRESS");
    expect(blocoHeader).toContain("join(\"   •   \")");
    expect(blocoHeader).toContain("drawFileteTopoFatura");
    expect(blocoHeader).toContain("setLineWidth(0.7)");
    expect(blocoHeader).not.toContain("setLineWidth(1.1)");

    for (const estilo of ["padrao_cronologico", "por_prestador", "analitico_comprovantes"] as const) {
      const doc = await gerarPDFFatura({ ...input, estiloPdf: estilo });
      const texto = extrairTextoPdf(Buffer.from(doc.output("arraybuffer")));
      const header = texto.slice(0, texto.indexOf("CLIENTE / TOMADOR"));
      expect(header.toUpperCase()).not.toContain("RNTRC");
      expect(header).not.toContain("CONEXÃO EXPRESS");
      expect(header).toContain("Você cuida do seu negócio, nós cuidamos da sua entrega.");
      const ocorrenciasEmail = (header.match(/financeiro@conexaoexpress\.com\.br/g) || []).length;
      expect(ocorrenciasEmail).toBe(1);
      expect(header).toContain("CNPJ: 31.227.975/0001-80");
      expect(header).toContain("IE: 119836105110");
      expect(header).toContain("IM: 000000060458216");
      expect(header).toContain("Rua Goitacazes, 45");
      expect(header).toContain("(11) 94980-7070");
    }
  });
});

describe("2) Status, numeração, pré-fatura e nome de arquivo", () => {
  it("2.1 selo voltado ao cliente: nunca APROVADA/RASCUNHO em pré-emissão", async () => {
    const input = await inputEnriquecidoMock();
    const mapa = (status: string) =>
      textoStatusFaturaPdf({ ...input, statusComercial: status });
    expect(mapa("Rascunho")).toBe("AGUARDANDO APROVAÇÃO");
    expect(mapa("Aguardando aprovação")).toBe("AGUARDANDO APROVAÇÃO");
    expect(mapa("Aprovada")).toBe("AGUARDANDO APROVAÇÃO");
    expect(mapa("Emitida")).toBe("EMITIDA");
    expect(mapa("Pendente")).toBe("EMITIDA");
    expect(mapa("Paga")).toBe("PAGA");
    expect(mapa("Cancelada")).toBe("CANCELADA");

    for (const estilo of ["padrao_cronologico", "por_prestador", "analitico_comprovantes"] as const) {
      const doc = await gerarPDFFatura({
        ...input,
        estiloPdf: estilo,
        numero: "Rascunho",
        statusComercial: "Aprovada",
      });
      const texto = extrairTextoPdf(Buffer.from(doc.output("arraybuffer")));
      expect(texto).toContain("PRÉ-FATURA Nº PF-2026-");
      expect(texto).toContain("AGUARDANDO APROVAÇÃO");
      expect(texto).not.toContain("RASCUNHO");
      expect(texto).not.toContain("APROVADA");
    }
  });

  it("2.2 número oficial FAT-AAAA-XXXXXX aparece em destaque e status EMITIDA/PAGA/CANCELADA", async () => {
    const input = await inputEnriquecidoMock();
    expect(resolverNumeracaoFaturaPdf({ ...input, numero: "FAT-2026-000031" }).titulo).toBe(
      "FATURA Nº FAT-2026-000031",
    );
    const doc = await gerarPDFFatura({
      ...input,
      estiloPdf: "padrao_cronologico",
      numero: "FAT-2026-000031",
      numeroPreFatura: null,
      statusComercial: "Emitida",
    });
    const texto = extrairTextoPdf(Buffer.from(doc.output("arraybuffer")));
    expect(texto).toContain("FATURA Nº FAT-2026-000031");
    expect(texto).toContain("EMITIDA");
    expect(texto).not.toContain("PRÉ-FATURA Nº");
  });

  it("2.3 número estável PF-AAAA-NNNNNN e nome de arquivo sem 'rascunho'", async () => {
    const input = await inputEnriquecidoMock();
    const numeracao = resolverNumeracaoFaturaPdf(input);
    expect(numeracao.tipo).toBe("PRE_FATURA");
    expect(numeracao.numero).toMatch(/^PF-2026-\d{6}$/);
    expect(numeracao.titulo).toBe(`PRÉ-FATURA Nº ${numeracao.numero}`);

    const nome = montarNomeArquivoFaturaPdf(input);
    expect(nome).toMatch(/^Fatura_PF-2026-\d{6}_7_Oliveiras.*\.pdf$/);
    expect(nome.toLowerCase()).not.toContain("rascunho");
    const nomeEmitida = montarNomeArquivoFaturaPdf({
      ...input,
      numero: "FAT-2026-000031",
      numeroPreFatura: null,
    });
    expect(nomeEmitida).toContain("Fatura_FAT-2026-000031_");
    const pdfSrc = readSrc("src/utils/pdfFatura.ts");
    expect(pdfSrc).not.toContain("Fatura_rascunho");
    expect(pdfSrc).toContain("montarNomeArquivoFaturaPdf(input)");
  });

  it("2.4 montarPreviaFatura devolve numeroPreFatura estável e status comercial de pré-emissão", () => {
    const base = montarInputPdfFatura(faturaMock4b(), EMPRESA, CLIENTE);
    expect(base.numero).toBe("Rascunho");
    expect(base.numeroPreFatura).toMatch(/^PF-2026-\d{6}$/);
    expect(base.statusComercial).toBe("Aguardando aprovação");
    expect(base.numeroPreFatura).toBe(
      montarInputPdfFatura(faturaMock4b(), EMPRESA, CLIENTE).numeroPreFatura,
    );
  });
});

describe("3) Trava de PDF/preview para fatura vazia", () => {
  it("3.1 validarConteudoPdfFatura e gerarPDFFatura bloqueiam 0 itens / R$ 0,00", async () => {
    const input = await inputEnriquecidoMock();
    const vazia = { ...input, itens: [], subtotal: 0, acrescimos: 0, descontos: 0, total: 0 };
    expect(validarConteudoPdfFatura(vazia)).toBe(MENSAGEM_FATURA_VAZIA_PDF);
    expect(validarConteudoPdfFatura({ ...input, total: 0 })).toBe(MENSAGEM_FATURA_VAZIA_PDF);
    await expect(gerarPDFFatura(vazia)).rejects.toThrow(/Fatura sem itens/);
    expect(MENSAGEM_FATURA_VAZIA_PDF).toContain("Fatura sem itens (R$ 0,00)");

    const panel = readSrc("src/components/financeiro/FaturaPanel.tsx");
    expect(panel).toContain("faturaVaziaPdf");
    expect(panel).toContain("disabled={processandoStatus || faturaVaziaPdf}");
    expect(panel).toContain("disabled={emitindo || faturaVaziaPdf}");
    expect(panel).toContain("disabled={faturaVaziaPdf}");
    expect(panel).toContain("Fatura sem itens (R$ 0,00)");

    const lista = readSrc("src/components/financeiro/FaturaLista.tsx");
    expect(lista).toContain("MENSAGEM_FATURA_VAZIA_PDF");
    expect(lista).toContain("vaziaPdf");
    expect(lista).toContain("disabled={vaziaPdf}");
    expect(lista).toContain("detalhe.itens.length === 0");
  });
});

describe("4) Padding direito do TOTAL LÍQUIDO A PAGAR", () => {
  it("4.1 valor fica dentro da largura útil sem encostar na borda laranja", () => {
    const geo = geometriaTotalLiquidoFatura(595.28, 40);
    expect(geo.boxRight).toBeCloseTo(555.28, 2);
    expect(geo.paddingDireito).toBe(11);
    expect(geo.paddingDireito).toBeGreaterThanOrEqual(9); // >= ~3 mm
    expect(geo.valorX).toBeLessThan(geo.boxRight - 8);
    expect(geo.boxLeft).toBeLessThan(geo.valorX);

    const pdfSrc = readSrc("src/utils/pdfFatura.ts");
    expect(pdfSrc).toContain("PADDING_DIREITO_TOTAL_FATURA = 11");
    expect(pdfSrc).toContain("geometriaTotalLiquidoFatura(pageWidth, margin)");
    expect(pdfSrc).toContain("doc.text(l.valor, geo.valorX");
  });
});

describe("5) Enriquecimento real das colunas cronológicas e PERÍODO DE APURAÇÃO", () => {
  it("5.1 itens de 4b00d1de… trazem data, ALOC, doc fiscal, prestador, modal, rota/paradas e valor", async () => {
    const preparado = prepararMockBanco();
    void preparado;
    const input = await inputEnriquecidoMock();
    expect(input.itens).toHaveLength(2);

    const [i1, i2] = input.itens;
    expect(i1.data).toBe("2026-12-14");
    expect(i1.identificador).toBe("ALOC-20261214-0002");
    expect(i1.documentoFiscal).toBe("—");
    expect(i1.prestadorNome).toBe("Rogerio Ferreira Da Silva");
    expect(i1.modal).toBe("Fiorino");
    expect(i1.regiaoRota).toBe("Cidade Centenário");
    expect(i1.paradasQtd).toBe(10);
    expect(i1.valor).toBe(352);

    expect(i2.data).toBe("2026-12-15");
    expect(i2.identificador).toBe("ALOC-20261215-0003");
    expect(i2.documentoFiscal).toBe("—");
    expect(i2.prestadorNome).toBe("Lara Gabriela dos Santos Garcia");
    expect(i2.modal).toBe("Fiorino");
    expect(i2.regiaoRota).toBe("Cidade Centenário");
    expect(i2.paradasQtd).toBe(7);
    expect(i2.valor).toBe(265);

    expect(periodoFaturaTexto(input)).toBe("14/12 a 15/12/2026");

    // consultas feitas por alocacao_id / os_id (sem mapear por índice)
    expect(
      supabaseState.calls.some(
        (c) => c.tabela === "alocacoes_escala" && c.filtro?.coluna === "id",
      ),
    ).toBe(true);
    expect(
      supabaseState.calls.some(
        (c) => c.tabela === "rota_paradas" && c.filtro?.coluna === "alocacao_id",
      ),
    ).toBe(true);
    expect(
      supabaseState.calls.some(
        (c) => c.tabela === "entregas_protocolo" && c.filtro?.coluna === "alocacao_id",
      ),
    ).toBe(true);
  });

  it("5.2 itens de 3a6cfb06… (alocação 0004) e período vem dos itens", async () => {
    prepararMockBanco();
    const base = montarInputPdfFatura(faturaMock3a(), EMPRESA, CLIENTE);
    expect(base.numero).toBe("Rascunho");
    expect(base.numeroPreFatura).toMatch(/^PF-2026-\d{6}$/);
    const input = await enriquecerPdfFaturaInput(base);
    const item = input.itens[0];
    expect(item.data).toBe("2026-12-15");
    expect(item.identificador).toBe("ALOC-20261215-0004");
    expect(item.prestadorNome).toBe("Rogerio Ferreira Da Silva");
    expect(item.modal).toBe("Fiorino");
    expect(item.paradasQtd).toBe(10);
    expect(item.valor).toBe(352);
    expect(item.documentoFiscal).toBe("—");
    expect(periodoFaturaTexto(input)).toBe("15/12 a 15/12/2026");
  });

  it("5.3 fallback do período usa competência/data somente quando não há data nas linhas", () => {
    const input = {
      ...({} as PdfFaturaInput),
      modelo: "conexao_express",
      numero: "FAT-2026-000001",
      descricao: "",
      cliente: "7 Oliveiras",
      clienteCnpj: null,
      clienteIe: null,
      data: "2026-12-21",
      vencimento: "",
      itens: [],
      subtotal: 0,
      acrescimos: 0,
      descontos: 0,
      total: 0,
      observacao: "",
      empresa: EMPRESA,
      dadosCliente: null,
      competenciaInicio: "2026-12-01",
      competenciaFim: "2026-12-31",
    } as PdfFaturaInput;
    expect(periodoFaturaTexto(input)).toBe("01/12 a 31/12/2026");
  });
});
