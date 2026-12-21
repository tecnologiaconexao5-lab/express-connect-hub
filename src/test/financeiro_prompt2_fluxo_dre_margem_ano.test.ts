import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  calcularFluxo,
  resolverPeriodoFluxo,
} from "@/services/financeiro/fluxoCaixaService";
import {
  calcularLinhaMargemAlocacao,
  calcularLinhaMargemComposicaoLegada,
  calcularIndicadoresMargemCanonica,
  filtrarLinhasMargemPorAno,
} from "@/services/financeiro/margemCanonicaService";
import {
  CONTA_BANCARIA_EMPRESA_PADRAO,
  obterContaBancariaEmpresa,
  resolverContaBancariaEmpresa,
  aplicarPresetContaBancariaEmpresa,
} from "@/services/financeiro/contasBancariasEmpresa";
import {
  competenciaReceber,
  competenciaPagar,
  competenciaPrestador,
  dentroJanelaCompetencia,
  periodoParaDatas,
} from "@/services/financeiro/dreService";

function lerFonte(rel: string): string {
  return fs.readFileSync(path.join(process.cwd(), rel), "utf8");
}

describe("PROMPT 2 — Fluxo de Caixa: FLUXO REALIZADO e período", () => {
  it("FLUXO REALIZADO = entradas realizadas − saídas realizadas (não é saldo inicial)", () => {
    const r = calcularFluxo(
      [
        { tipo: "entrada", valor: 1000 },
        { tipo: "saida", valor: 400 },
      ],
      [
        { titulo_tabela: "financeiro_receber", valor_baixado: 1000, estornada: false },
        { titulo_tabela: "financeiro_pagar", valor_baixado: 400, estornada: false },
      ]
    );
    expect(r.realizadoEntrada).toBe(1000);
    expect(r.realizadoSaida).toBe(400);
    expect(r.fluxoRealizado).toBe(600);
    // Saldo inicial (0,93) nunca é somado ao fluxo realizado.
    expect(r.fluxoRealizado).not.toBe(0.93);
    expect(Number((0.1 + 0.2).toFixed(2))).toBe(0.3);
  });

  it("período padrão = mês vigente completo e atalho ano = 01/01→31/12", () => {
    const hoje = new Date(2026, 11, 21);
    expect(resolverPeriodoFluxo("mes_atual", 2026, hoje)).toEqual({
      inicio: "2026-12-01",
      fim: "2026-12-31",
    });
    expect(resolverPeriodoFluxo("proximos_30", 2026, hoje)).toEqual({
      inicio: "2026-12-21",
      fim: "2027-01-20",
    });
    expect(resolverPeriodoFluxo("ano", 2027, hoje)).toEqual({
      inicio: "2027-01-01",
      fim: "2027-12-31",
    });
  });

  it("componente exibe Fluxo Realizado sem saldo inicial e carrega data_pagamento", () => {
    const fonte = lerFonte("src/components/financeiro/FluxoCaixaEnterprise.tsx");
    expect(fonte).not.toContain("saldoInicial.valor + fluxoRealizado");
    expect(fonte).toContain("fmtFin(fluxoRealizado)");
    expect(fonte).toContain("data_pagamento");
    expect(fonte).toContain("Este mês (mês vigente completo)");
    expect(fonte).toContain("Próximos 30 dias");
    expect(fonte).toContain("Ano selecionado");
  });
});

describe("PROMPT 2 — Margem canônica (Rogério: custo 250, não 210)", () => {
  const alocRogerio = {
    id: "140f6c2a-3781-48b2-b0d5-3c537bb772c3",
    codigo_alocacao: "ALOC-20261214-0002",
    data_escala: "2026-12-14T03:00:00.000Z",
    ordem_servico_id: null,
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
      faturamento: { franquia_km: 50, ajuste_manual: 47, motivo_ajuste: "Km adicional", valor_km_excedente: 0 },
      repasse: { valor_final: 250, valor_km_prestador: 40, valor_base_prestador: 210 },
      totals: {
        cliente: {
          total: 312, valorBase: 265, adicionais: 47,
          detalhes: { km: { excedente: 10.1, valorKm: 0, totalExcedente: 0 }, ajusteManual: 47 },
        },
        prestador: {
          total: 250, valorBase: 210, adicionais: 40, descontos: 0,
          detalhes: { km: { excedente: 10.1, valorKm: 40, totalExcedente: 40 } },
        },
      },
    },
  };

  it("Custo Real do Prestador = R$ 250,00 (210 base + 40 KM) e margem = receita − custos − deduções", () => {
    const linha = calcularLinhaMargemAlocacao({
      alocacao: alocRogerio,
      clienteNome: "7 Oliveiras",
      prestadorNome: "Rogerio Ferreira Da Silva",
      imposto: 14.04,
      seguro: 3.12,
    });
    expect(linha.receita).toBe(312);
    expect(linha.custoPrestador).toBe(250);
    expect(linha.custoPrestador).not.toBe(210);
    expect(linha.impostosDeducoes).toBe(17.16);
    expect(linha.margemLiquida).toBe(44.84);
    expect(linha.receitaCentavos - linha.custoPrestadorCentavos - linha.deducoesCentavos).toBe(linha.margemLiquidaCentavos);
    expect(linha.tomador).toBe("7 Oliveiras");
    expect(linha.osNumero).toBe("ALOC-20261214-0002");
    expect(linha.composicaoDivergente).toBe(true);
  });

  it("indicadores somam centavos e fecham margem total", () => {
    const a = calcularLinhaMargemAlocacao({ alocacao: alocRogerio, clienteNome: "7 Oliveiras", imposto: 14.04, seguro: 3.12 });
    const b = calcularLinhaMargemAlocacao({
      alocacao: { ...alocRogerio, id: "ab23eac8-5503-448f-abf7-7c5f882e60d5", codigo_alocacao: "ALOC-20261215-0004" },
      clienteNome: "7 Oliveiras",
      imposto: 14.04,
      seguro: 2.65,
    });
    const ind = calcularIndicadoresMargemCanonica([a, b]);
    expect(ind.receitaTotal).toBe(624);
    expect(ind.custoTotal).toBe(500);
    expect(ind.deducoesTotal).toBe(33.85);
    expect(ind.margemTotal).toBe(90.15);
    expect(Math.round(ind.receitaTotal * 100) - Math.round(ind.custoTotal * 100) - Math.round(ind.deducoesTotal * 100)).toBe(Math.round(ind.margemTotal * 100));
  });

  it("fallback de composição legada reconcilia (2000 − 1280 − 110 = 610)", () => {
    const l = calcularLinhaMargemComposicaoLegada({
      composicao: {
        id: "ea26d9c8", os_id: "c0a7ee88", valor_cliente: 2000, valor_prestador: 1100,
        imposto_valor: 90, seguro_valor: 20, pedagio_valor: 60, outros_custos: 120,
        created_at: "2026-12-16T12:52:53.755Z",
      },
      clienteNome: "Cliente X",
      osNumero: "OS-202612-0001",
    });
    expect(l.custoPrestador).toBe(1280);
    expect(l.impostosDeducoes).toBe(110);
    expect(l.margemLiquida).toBe(610);
  });

  it("filtro de ano isola 2026 e zera 2027", () => {
    const linhas = [
      { data: "2026-12-14" },
      { data: "2026-12-15" },
    ];
    expect(filtrarLinhasMargemPorAno(linhas, 2026)).toHaveLength(2);
    expect(filtrarLinhasMargemPorAno(linhas, 2027)).toHaveLength(0);
  });

  it("MargemPorOS tem Tomador, olho com modal e MargemOperacional/Rentabilidade unificados", () => {
    const comp = lerFonte("src/components/financeiro/MargemPorOS.tsx");
    expect(comp).toContain("Tomador");
    expect(comp).toContain("setDetalhe(l)");
    expect(comp).toContain("Composição da Operação");
    expect(comp).toContain("Impostos / Deduções");
    expect(comp).toContain("carregarMargensCanonicas");
    const legacy = lerFonte("src/components/financeiro/MargemOperacional.tsx");
    expect(legacy).toContain("MargemPorOS");
    const fin = lerFonte("src/pages/Financeiro.tsx");
    expect(fin).toContain('<TabsContent value="rentabilidade"');
    expect(fin).toContain("<MargemPorOS ano={anoSelecionado} />");
  });
});

describe("PROMPT 2 — Contas bancárias: Efí Empresas (364) padrão vs BTG Pactual", () => {
  it("Efí Empresas (364) é o padrão com dados corretos", () => {
    expect(CONTA_BANCARIA_EMPRESA_PADRAO).toBe("efi_empresas_364");
    const c = obterContaBancariaEmpresa();
    expect(c.banco).toBe("Efí Empresas (364)");
    expect(c.favorecido).toBe("CONEXÃO TRANSPORTES");
    expect(c.agencia).toBe("0001");
    expect(c.conta).toBe("924670");
    expect(c.digito).toBe("3");
    expect(c.contaCompleta).toBe("924670-3");
    expect(c.pix).toBe("11913254847");
    expect(c.pixTipo).toBe("Celular");
    expect(c.rntrc).toBeUndefined();
  });

  it("BTG Pactual é alternativa e preserva 0050 / 572559-5 / PIX e-mail", () => {
    const c = obterContaBancariaEmpresa("btg_pactual");
    expect(c.banco).toBe("BTG Pactual");
    expect(c.agencia).toBe("0050");
    expect(c.contaCompleta).toBe("572559-5");
    expect(c.pix).toBe("atendimento@conexaoexpress.com.br");
  });

  it("resolver e aplicar preset alternam Efí ↔ BTG sem perder dados", () => {
    expect(resolverContaBancariaEmpresa(null).id).toBe("efi_empresas_364");
    expect(resolverContaBancariaEmpresa({ contaBancariaPadrao: "btg_pactual" }).id).toBe("btg_pactual");
    const base = { banco: "", agencia: "", conta: "", digito: "", pix: "", razaoSocial: "X" };
    const efi = aplicarPresetContaBancariaEmpresa(base, "efi_empresas_364");
    expect(efi.banco).toBe("Efí Empresas (364)");
    expect(efi.pix).toBe("11913254847");
    const btg = aplicarPresetContaBancariaEmpresa(efi, "btg_pactual");
    expect(btg.banco).toBe("BTG Pactual");
    expect(btg.conta).toBe("572559");
    expect(btg.razaoSocial).toBe("X");
  });

  it("Configurações e Fatura permitem alternar a conta; SQL idempotente não destrutivo", () => {
    const cfg = lerFonte("src/components/financeiro/ConfigFinanceira.tsx");
    expect(cfg).toContain("Conta Bancária Padrão para Faturamento");
    expect(cfg).toContain("LISTA_CONTAS_BANCARIAS_EMPRESA");
    const fat = lerFonte("src/components/financeiro/FaturaPanel.tsx");
    expect(fat).toContain("Conta Bancária para Pagamento (PDF)");
    expect(fat).toContain("obterContaBancariaEmpresa(contaBancariaId)");
    const sql = lerFonte("supabase/migrations/20261221000000_conta_financeira_efi_empresas_364.sql");
    expect(sql).toContain("WHERE NOT EXISTS");
    expect(sql).toContain("Efí Empresas (364)");
    expect(sql).not.toMatch(/\bDELETE\b|\bUPDATE\b/i);
  });
});

describe("PROMPT 2 — DRE real: competência/fallback e impacto_dre", () => {
  it("competência fallback por fonte", () => {
    expect(competenciaReceber({ data_vencimento: "2026-09-04T03:00:00Z" })).toBe("2026-09-04");
    expect(competenciaReceber({ data_emissao: "2026-12-01" })).toBe("2026-12-01");
    expect(competenciaPagar({ competencia: "2026-12", data_vencimento: "2027-01-10" })).toBe("2026-12-01");
    expect(competenciaPagar({ competencia: null, data_vencimento: "2027-01-10" })).toBe("2027-01-10");
    expect(competenciaPrestador({ competencia: "2026-12-15T03:00:00Z" })).toBe("2026-12-15");
    const janela = periodoParaDatas("mensal", "2026-12");
    expect(janela.inicio).toBe("2026-12-01");
    expect(janela.fim).toBe("2026-12-31");
    expect(dentroJanelaCompetencia("2026-12-15", janela.inicio, janela.fim)).toBe(true);
    expect(dentroJanelaCompetencia("2027-01-15", janela.inicio, janela.fim)).toBe(false);
  });

  it("DRE inclui pagamentos com impacto_dre=true sem exigir classificacao_dado='real'", () => {
    const dre = lerFonte("src/components/financeiro/DREGerencial.tsx");
    expect(dre).not.toContain('classificacao_dado", "real"');
    expect(dre).toContain('eq("impacto_dre", true)');
    expect(dre).toContain("Regra de competência adotada");
    expect(dre).toContain("meses sem movimento exibem R$ 0,00");
  });
});

describe("PROMPT 2 — Contabilidade honesta e filtro de ano global", () => {
  it("6 sub-abas sem backend exibem aviso honesto e sem dados fictícios", () => {
    const cont = lerFonte("src/components/financeiro/ContabilidadeFinanceiro.tsx");
    expect(cont).toContain("Em implementação — ainda sem backend conectado");
    expect(cont).toContain("Plano de Contas");
    expect(cont).toContain("Livro Diário");
    expect(cont).toContain("DRE Societária");
    expect(cont).toContain("Conciliação OFX");
    expect(cont).toContain("Centros de Custos");
    expect(cont).toContain("Fechamento e SPED");
    expect(cont).not.toContain("Banco Itaú");
    expect(cont).not.toContain("458000");
  });

  it("Financeiro tem seletor de ano e repassa ano para todas as abas exigidas", () => {
    const fin = lerFonte("src/pages/Financeiro.tsx");
    expect(fin).toContain("anoSelecionado");
    expect(fin).toContain("<DashboardFinanceiroEnterprise ano={anoSelecionado} />");
    expect(fin).toContain("<ConferenciaFinanceira ano={anoSelecionado} />");
    expect(fin).toContain("<FaturaLista ano={anoSelecionado} />");
    expect(fin).toContain("<ContasReceberEnterprise ano={anoSelecionado} />");
    expect(fin).toContain("<ContasPagar ano={anoSelecionado} />");
    expect(fin).toContain("<PagamentoPrestadores ano={anoSelecionado} />");
    expect(fin).toContain("<FluxoCaixaEnterprise ano={anoSelecionado} />");
    expect(fin).toContain("<DREGerencial ano={anoSelecionado} />");
    expect(fin).toContain("<MargemPorOS ano={anoSelecionado} />");
  });

  it("abas respeitam ano (Conferência/Faturas/Receber/Pagar/Prestadores/Dashboard/DRE)", () => {
    expect(lerFonte("src/components/financeiro/ConferenciaFinanceira.tsx")).toContain("filtrosAno");
    expect(lerFonte("src/components/financeiro/FaturaLista.tsx")).toContain("data.startsWith(prefixo)");
    expect(lerFonte("src/components/financeiro/ContasReceberEnterprise.tsx")).toContain("Ano ${ano}");
    expect(lerFonte("src/components/financeiro/ContasPagar.tsx")).toContain("dataCompetenciaPagar");
    expect(lerFonte("src/components/financeiro/PagamentoPrestadores.tsx")).toContain("ano ?? agora.getFullYear()");
    expect(lerFonte("src/components/financeiro/DashboardFinanceiroEnterprise.tsx")).toContain("qOsMes.gte(\"data\", `${ano}-01-01`)");
    expect(lerFonte("src/components/financeiro/DREGerencial.tsx")).toContain("setCompetencia(`${ano}-");
  });
});
