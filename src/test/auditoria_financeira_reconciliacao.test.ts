import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  paraCentavos,
  deCentavos,
  comporRubricas,
  comporAlocacaoCliente,
  comporAlocacaoPrestador,
  montarCamposItemFaturaCliente,
  decomporItemFatura,
  resolverIdentificadorConexao,
  selecionarRepasseAlocacao,
  type AlocacaoFinanceiraLike,
} from "@/services/financeiro/composicaoFinanceiraCanonica";

function lerFonte(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

// Caso real Rogério Ferreira da Silva — Romaneio 050.757 (7 Oliveiras)
const ALOC_ROGERIO_14: AlocacaoFinanceiraLike = {
  id: "140f6c2a-3781-48b2-b0d5-3c537bb772c3",
  codigo_alocacao: "ALOC-20261214-0002",
  valor_frete: 312,
  valor_repasse: 210,
  valor_pedagio: 0,
  pedagio_cobrar_excedente: false,
  valor_combustivel: 0,
  valor_ajudante: 0,
  diarias_adicionais: 0,
  valor_diaria: 0,
  valor_segunda_saida: 0,
  valor_terceira_saida: 0,
  valor_saida_adicional: 0,
  valor_adicional: 40,
  valor_desconto: 0,
  valor_desconto_prestador: 0,
  valor_reembolso_outros: 0,
  reversa_valor_cliente: 0,
  reversa_valor_prestador: 0,
  km_realizados: 60.1,
  metadata: {
    faturamento: {
      franquia_km: 50,
      ajuste_manual: 47,
      motivo_ajuste: "Km adicional",
      valor_km_excedente: 0,
    },
    repasse: {
      valor_final: 250,
      valor_km_prestador: 40,
      valor_base_prestador: 210,
    },
    totals: {
      cliente: {
        total: 312,
        valorBase: 265,
        adicionais: 47,
        detalhes: {
          km: { rodados: 60.1, franquia: 50, excedente: 10.1, valorKm: 0, totalExcedente: 0 },
          ajusteManual: 47,
        },
      },
      prestador: {
        total: 250,
        valorBase: 210,
        adicionais: 40,
        descontos: 0,
        detalhes: {
          km: { excedente: 10.1, valorKm: 40, totalExcedente: 40 },
          pedagio: 0,
          ajudante: 0,
          combustivel: 0,
        },
      },
    },
  },
};

const ALOC_ROGERIO_15: AlocacaoFinanceiraLike = {
  ...ALOC_ROGERIO_14,
  id: "ab23eac8-5503-448f-abf7-7c5f882e60d5",
  codigo_alocacao: "ALOC-20261215-0004",
  km_realizados: 61,
  metadata: {
    ...(ALOC_ROGERIO_14.metadata || {}),
    totals: {
      cliente: {
        total: 312,
        valorBase: 265,
        adicionais: 47,
        detalhes: {
          km: { rodados: 60.1, franquia: 50, excedente: 10.1, valorKm: 0, totalExcedente: 0 },
          ajusteManual: 47,
        },
      },
      prestador: {
        total: 250,
        valorBase: 210,
        adicionais: 40,
        descontos: 0,
        detalhes: {
          km: { excedente: 10.1, valorKm: 40, totalExcedente: 40 },
          pedagio: 0,
          ajudante: 0,
          combustivel: 0,
        },
      },
    },
  },
};

describe("AUDITORIA FINANCEIRA — precisão em centavos inteiros", () => {
  it("converte valores para centavos sem erro de ponto flutuante (0,01)", () => {
    expect(paraCentavos(0.1) + paraCentavos(0.2)).toBe(30);
    expect(deCentavos(paraCentavos(0.1) + paraCentavos(0.2))).toBe(0.3);
    expect(paraCentavos(312.09999999999997)).toBe(31210);
    expect(paraCentavos(40.0)).toBe(4000);
    expect(deCentavos(paraCentavos(10.1) + paraCentavos(40))).toBe(50.1);
  });

  it("comporRubricas fecha a invariante em centavos (0,01)", () => {
    const comp = comporRubricas({
      freteBase: 265,
      kmExcedente: 40,
      pedagio: 0.1,
      ajudante: 0.2,
      diaria: 0,
      saidasAdicionais: 0,
      outrosAdicionais: 0,
      descontos: 0,
    });
    expect(comp.somaRubricasCentavos).toBe(comp.totalCentavos);
    expect(comp.total).toBe(305.3);
    expect(comp.invarianteOk).toBe(true);
  });
});

describe("AUDITORIA FINANCEIRA — Rogério (050.757): TOTAL PRESTADOR 250 e TOTAL CLIENTE 312", () => {
  it("prestador 14/12: 210 base + 40 KM = 250 (nunca 614)", () => {
    const comp = comporAlocacaoPrestador(ALOC_ROGERIO_14);
    expect(comp.freteBase).toBe(210);
    expect(comp.kmExcedente).toBe(40);
    expect(comp.total).toBe(250);
    expect(comp.total).not.toBe(614);
    expect(comp.invarianteOk).toBe(true);
  });

  it("prestador 15/12: 210 base + 40 KM = 250 (nunca 650)", () => {
    const comp = comporAlocacaoPrestador(ALOC_ROGERIO_15);
    expect(comp.freteBase).toBe(210);
    expect(comp.kmExcedente).toBe(40);
    expect(comp.total).toBe(250);
    expect(comp.total).not.toBe(650);
    expect(comp.invarianteOk).toBe(true);
  });

  it("cliente: normaliza base 265 + KM 47 = 312 (sem duplicar valor_adicional legado 40)", () => {
    const comp = comporAlocacaoCliente(ALOC_ROGERIO_14);
    expect(comp.freteBase).toBe(265);
    expect(comp.kmExcedente).toBe(47);
    expect(comp.pedagio).toBe(0);
    expect(comp.outrosAdicionais).toBe(0);
    expect(comp.total).toBe(312);
    expect(comp.somaRubricas).toBe(comp.total);
    expect(comp.divergente).toBe(true);
    expect(comp.motivosDivergencia.length).toBeGreaterThan(0);
  });

  it("montarCamposItemFaturaCliente mantém KM em kmExcedente e zera adicionais não-KM", () => {
    const comp = comporAlocacaoCliente(ALOC_ROGERIO_14);
    const campos = montarCamposItemFaturaCliente(comp);
    expect(campos.valorBase).toBe(265);
    expect(campos.kmExcedente).toBe(47);
    expect(campos.valorAdicionais).toBe(0);
    expect(campos.pedagioCliente).toBe(0);
    expect(campos.valorTotal).toBe(312);
    // invariante do item: base + km + adicionais - descontos === total
    expect(
      paraCentavos(campos.valorBase) +
        paraCentavos(campos.kmExcedente) +
        paraCentavos(campos.valorAdicionais) -
        paraCentavos(campos.valorDescontos)
    ).toBe(paraCentavos(campos.valorTotal));
  });

  it("adicional de KM R$40 vai exclusivamente para KM excedente (nunca Pedágio/Outros)", () => {
    const comp = comporRubricas({
      freteBase: 210,
      kmExcedente: 40,
      pedagio: 0,
      ajudante: 0,
      diaria: 0,
      saidasAdicionais: 0,
      outrosAdicionais: 0,
      descontos: 0,
      totalInformado: 250,
    });
    const campos = montarCamposItemFaturaCliente(comp);
    expect(campos.kmExcedente).toBe(40);
    expect(campos.pedagioCliente).toBe(0);
    expect(campos.valorAdicionais).toBe(0);
    expect(campos.valorTotal).toBe(250);

    // Decomposição do item: KM aparece só em KM excedente, sem duplicar em Outros.
    const decomp = decomporItemFatura({
      valorBase: 210,
      kmExcedente: 40,
      pedagioCliente: 0,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      valorAdicionais: 0,
      valorDescontos: 0,
      valorTotal: 250,
    });
    expect(decomp.kmExcedente).toBe(40);
    expect(decomp.pedagio).toBe(0);
    expect(decomp.outrosAdicionais).toBe(0);
    expect(decomp.total).toBe(250);
    expect(decomp.invarianteOk).toBe(true);
  });

  it("Detalhe do valor faturado: soma das rubricas === total (legado sem duplicar)", () => {
    // Item legado 050.757 gravado com base 312 + adicionais 40 + pedagio_cliente 40 = total 352.
    const decomp = decomporItemFatura({
      valorBase: 312,
      kmExcedente: 0,
      pedagioCliente: 40,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      valorAdicionais: 40,
      valorDescontos: 0,
      valorTotal: 352,
    });
    expect(decomp.pedagio).toBe(40);
    expect(decomp.outrosAdicionais).toBe(0);
    expect(decomp.somaRubricas).toBe(352);
    expect(decomp.total).toBe(352);
    expect(decomp.invarianteOk).toBe(true);
    expect(decomp.divergente).toBe(false);
  });

  it("Detalhe do valor faturado sinaliza divergência quando rubricas não fecham o total", () => {
    const decomp = decomporItemFatura({
      valorBase: 312,
      kmExcedente: 0,
      pedagioCliente: 40,
      ajudanteCliente: 0,
      diariaCliente: 0,
      saidasAdicionaisCliente: 0,
      valorAdicionais: 40,
      valorDescontos: 0,
      valorTotal: 300,
    });
    expect(decomp.invarianteOk).toBe(false);
    expect(decomp.divergente).toBe(true);
  });
});

describe("AUDITORIA FINANCEIRA — isolamento estrito por alocacao_id no TOTAL PRESTADOR", () => {
  const pagamentos = [
    {
      id: "pag-15",
      os_id: "ab23eac8-5503-448f-abf7-7c5f882e60d5",
      valor_liquido: 250,
      status: "pendente",
      status_pagamento: "pendente",
      updated_at: "2026-12-21T00:56:42.175Z",
    },
    {
      id: "pag-14",
      os_id: "140f6c2a-3781-48b2-b0d5-3c537bb772c3",
      valor_liquido: 250,
      status: "pendente",
      status_pagamento: "pendente",
      updated_at: "2026-12-20T19:39:50.684Z",
    },
  ];

  it("seleciona apenas o repasse da alocação pedida (nunca soma o outro dia do romaneio)", () => {
    const p14 = selecionarRepasseAlocacao(
      pagamentos,
      "140f6c2a-3781-48b2-b0d5-3c537bb772c3",
      null
    );
    expect(p14?.id).toBe("pag-14");
    expect(p14?.valor_liquido).toBe(250);

    const p15 = selecionarRepasseAlocacao(
      pagamentos,
      "ab23eac8-5503-448f-abf7-7c5f882e60d5",
      null
    );
    expect(p15?.id).toBe("pag-15");
    expect(p15?.valor_liquido).toBe(250);
  });

  it("não cruza romaneio compartilhado e não retorna pagamento de outra alocação", () => {
    const p = selecionarRepasseAlocacao(pagamentos, "outra-alocacao", null);
    expect(p).toBeNull();
  });

  it("prefere o vínculo pela alocação quando há duas linhas para a mesma OS", () => {
    const duplicado = [
      { id: "dup", os_id: "os-1", valor_liquido: 250, status_pagamento: "pendente" },
      { id: "aloc", os_id: "aloc-1", valor_liquido: 250, status_pagamento: "pendente" },
    ];
    const escolhido = selecionarRepasseAlocacao(duplicado, "aloc-1", "os-1");
    expect(escolhido?.id).toBe("aloc");
    expect(escolhido?.valor_liquido).toBe(250);
  });

  it("centralFinanceiroService usa selecionarRepasseAlocacao e não soma por romaneio", () => {
    const fonte = lerFonte("src/services/financeiro/centralFinanceiroService.ts");
    expect(fonte).toContain("selecionarRepasseAlocacao(pagamentosLista, a.id, osId)");
    expect(fonte).not.toContain("pagtoMap");
    expect(fonte).not.toContain("romaneio.*valor_liquido");
  });
});

describe("AUDITORIA FINANCEIRA — OS Conexão / ALOC", () => {
  it("prioriza número oficial da OS quando existir", () => {
    const id = resolverIdentificadorConexao({ numeroOs: "OS-202612-0001", codigoAlocacao: "ALOC-20261214-0002" });
    expect(id.principal).toBe("OS-202612-0001");
    expect(id.secundario).toBe("ALOC-20261214-0002");
    expect(id.tipo).toBe("os");
    expect(id.temIdentificador).toBe(true);
  });

  it("usa codigo_alocacao (ALOC-...) quando não houver OS", () => {
    const id = resolverIdentificadorConexao({ numeroOs: null, codigoAlocacao: "ALOC-20261214-0002" });
    expect(id.principal).toBe("ALOC-20261214-0002");
    expect(id.secundario).toBeNull();
    expect(id.tipo).toBe("alocacao");
    expect(id.temIdentificador).toBe(true);
  });

  it("retorna Sem OS quando não há OS nem ALOC", () => {
    const id = resolverIdentificadorConexao({ numeroOs: "", codigoAlocacao: "" });
    expect(id.principal).toBe("Sem OS");
    expect(id.temIdentificador).toBe(false);
    expect(id.tipo).toBe("nenhum");
  });

  it("Conferência e modal Fatura exibem o identificador canônico", () => {
    const conf = lerFonte("src/components/financeiro/ConferenciaFinanceira.tsx");
    expect(conf).toContain("identificadorConexao");
    expect(conf).toContain("Identificador Conexão");
    const fatura = lerFonte("src/components/financeiro/FaturaPanel.tsx");
    expect(fatura).toContain("buscarIdentificadoresConexaoItens");
    expect(fatura).toContain("OS Conexão");
  });
});

describe("AUDITORIA FINANCEIRA — correções de fonte (mapeamento e modal)", () => {
  it("Conferência não usa mais valorClienteAdicionais como pedagio", () => {
    const conf = lerFonte("src/components/financeiro/ConferenciaFinanceira.tsx");
    expect(conf).not.toContain("pedagioCliente: i.valorClienteAdicionais");
    expect(conf).toContain("montarCamposItemFaturaCliente");
    expect(conf).toContain("i.detalhe?.pedagioCliente");
  });

  it("FaturaPanel: Detalhe do valor usa decomposição canônica e composição da operação", () => {
    const fatura = lerFonte("src/components/financeiro/FaturaPanel.tsx");
    expect(fatura).toContain("decomporItemFatura");
    expect(fatura).toContain("buscarComposicaoOperacaoAlocacao");
    expect(fatura).not.toContain('label="Outros adicionais" valor={fmtM(item.valorAdicionais)}');
  });

  it("FaturaPanel: cabeçalho com pr-10 (X não cobre badge) e separador antes do total", () => {
    const fatura = lerFonte("src/components/financeiro/FaturaPanel.tsx");
    expect(fatura).toContain('<DialogHeader className="pr-10">');
    expect(fatura).toContain('{" · "}<span className="font-semibold text-slate-600">{fmtM(total)}</span>');
  });

  it("EscalaLista não copia adicionais do prestador para valor_adicional (cliente)", () => {
    const escala = lerFonte("src/components/operacao/EscalaLista.tsx");
    expect(escala).not.toContain("valor_adicional: totals.prestador.adicionais");
    expect(escala).toContain("valor_adicional: 0");
  });
});
