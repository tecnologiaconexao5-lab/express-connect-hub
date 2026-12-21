// ═══════════════════════════════════════════════════════════════════════════════
// AUDITORIA FINANCEIRA — MOTOR ÚNICO DE COMPOSIÇÃO FINANCEIRA (CENTAVOS INTEIROS)
// Fonte canônica para decompor valores Cliente e Prestador sem misturar rubricas,
// sem duplicar adicionais e sem erro de ponto flutuante.
//
// Invariante obrigatória:
//   freteBase + kmExcedente + pedagio + ajudante + diaria
//   + saidasAdicionais + outrosAdicionais - descontos === total
// ═══════════════════════════════════════════════════════════════════════════════

export interface RubricasFinanceiras {
  freteBase: number;
  kmExcedente: number;
  pedagio: number;
  ajudante: number;
  diaria: number;
  saidasAdicionais: number;
  outrosAdicionais: number;
  descontos: number;
}

export interface ComposicaoFinanceira extends RubricasFinanceiras {
  total: number;
  totalCentavos: number;
  somaRubricas: number;
  somaRubricasCentavos: number;
  invarianteOk: boolean;
  divergente: boolean;
  motivosDivergencia: string[];
}

export interface IdentificadorConexao {
  principal: string;
  secundario: string | null;
  tipo: "os" | "alocacao" | "nenhum";
  temIdentificador: boolean;
}

/** Converte qualquer valor monetário para centavos inteiros (evita 0.1+0.2). */
export function paraCentavos(valor: unknown): number {
  const n = typeof valor === "number" ? valor : Number(valor ?? 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/** Converte centavos inteiros de volta para reais. */
export function deCentavos(centavos: number): number {
  return Math.round(centavos) / 100;
}

function num(valor: unknown): number {
  const n = typeof valor === "number" ? valor : Number(valor ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : "";
}

/**
 * Compõe a composição financeira a partir das rubricas, em centavos inteiros.
 * Quando `totalInformado` é fornecido, o total oficial é preservado e a
 * invariante é validada contra ele (sinalizando divergência se não fechar).
 */
export function comporRubricas(
  rubricas: Partial<RubricasFinanceiras>,
  opcoes: { totalInformado?: number | null; divergente?: boolean; motivosDivergencia?: string[] } = {}
): ComposicaoFinanceira {
  const freteBaseC = paraCentavos(rubricas.freteBase);
  const kmExcedenteC = paraCentavos(rubricas.kmExcedente);
  const pedagioC = paraCentavos(rubricas.pedagio);
  const ajudanteC = paraCentavos(rubricas.ajudante);
  const diariaC = paraCentavos(rubricas.diaria);
  const saidasC = paraCentavos(rubricas.saidasAdicionais);
  const outrosC = paraCentavos(rubricas.outrosAdicionais);
  const descontosC = paraCentavos(rubricas.descontos);

  const somaC =
    freteBaseC + kmExcedenteC + pedagioC + ajudanteC + diariaC + saidasC + outrosC - descontosC;
  const totalC =
    opcoes.totalInformado !== undefined && opcoes.totalInformado !== null
      ? paraCentavos(opcoes.totalInformado)
      : somaC;

  const motivos = [...(opcoes.motivosDivergencia || [])];
  const invarianteOk = somaC === totalC;
  if (!invarianteOk) {
    motivos.push(
      `Soma das rubricas (${(somaC / 100).toFixed(2)}) difere do total (${(totalC / 100).toFixed(2)})`
    );
  }

  return {
    freteBase: deCentavos(freteBaseC),
    kmExcedente: deCentavos(kmExcedenteC),
    pedagio: deCentavos(pedagioC),
    ajudante: deCentavos(ajudanteC),
    diaria: deCentavos(diariaC),
    saidasAdicionais: deCentavos(saidasC),
    outrosAdicionais: deCentavos(outrosC),
    descontos: deCentavos(descontosC),
    total: deCentavos(totalC),
    totalCentavos: totalC,
    somaRubricas: deCentavos(somaC),
    somaRubricasCentavos: somaC,
    invarianteOk,
    divergente: !!opcoes.divergente || !invarianteOk,
    motivosDivergencia: motivos,
  };
}

/** Campos financeiros de alocacoes_escala relevantes para a composição. */
export interface AlocacaoFinanceiraLike {
  id?: string;
  codigo_alocacao?: string | null;
  valor_frete?: number | string | null;
  valor_repasse?: number | string | null;
  valor_pedagio?: number | string | null;
  pedagio_cobrar_excedente?: boolean | null;
  valor_combustivel?: number | string | null;
  valor_ajudante?: number | string | null;
  diarias_adicionais?: number | string | null;
  valor_diaria?: number | string | null;
  valor_segunda_saida?: number | string | null;
  valor_terceira_saida?: number | string | null;
  valor_saida_adicional?: number | string | null;
  valor_adicional?: number | string | null;
  valor_desconto?: number | string | null;
  valor_desconto_prestador?: number | string | null;
  valor_reembolso_outros?: number | string | null;
  reversa_valor_cliente?: number | string | null;
  reversa_valor_prestador?: number | string | null;
  km_realizados?: number | string | null;
  km_rodados?: number | string | null;
  metadata?: Record<string, unknown> | null;
}

function lerBloco(metadata: Record<string, unknown> | null | undefined, chave: string): Record<string, unknown> | null {
  const m = metadata?.[chave];
  return m && typeof m === "object" ? (m as Record<string, unknown>) : null;
}

function lerDetalhes(bloco: Record<string, unknown> | null): Record<string, unknown> | null {
  return lerBloco(bloco, "detalhes");
}

function calcKmExcedenteQtd(kmRealizados: number, franquia: number): number {
  return franquia > 0 ? Math.max(kmRealizados - franquia, 0) : 0;
}

/**
 * Composição canônica da perna CLIENTE de uma alocação.
 * Quando `metadata.totals.cliente` existe (fonte de verdade da Escala), a base
 * oficial (`valorBase`) é usada e o residual de adicionais (ex.: ajuste manual
 * de KM) é classificado como KM excedente — nunca como Pedágio/Outros.
 * Registros legados ambíguos (valor_frete já com adicional embutido + valor_adicional
 * solto do prestador) são normalizados na leitura e sinalizados como divergência.
 */
export function comporAlocacaoCliente(a: AlocacaoFinanceiraLike): ComposicaoFinanceira {
  const metadata = a.metadata || {};
  const faturamento = lerBloco(metadata, "faturamento") || {};
  const totais = lerBloco(lerBloco(metadata, "totals"), "cliente");

  const kmRealizados = num(a.km_realizados) || num(a.km_rodados);
  const kmQtd = calcKmExcedenteQtd(kmRealizados, num(faturamento.franquia_km));
  const kmValorRate = num(faturamento.valor_km_excedente);
  const kmPorTarifa = kmQtd * kmValorRate;

  const pedagio = a.pedagio_cobrar_excedente ? num(a.valor_pedagio) : 0;
  const ajudante = num(a.valor_ajudante);
  const diaria = num(a.diarias_adicionais) * num(a.valor_diaria);
  const saidasAdicionais =
    num(a.valor_segunda_saida) + num(a.valor_terceira_saida) + num(a.valor_saida_adicional);
  const descontos = num(a.valor_desconto);

  // ── Caminho oficial: metadata.totals.cliente (Escala) ──────────────────────
  if (totais && totais.total !== undefined && totais.total !== null) {
    const motivos: string[] = [];
    const detalhes = lerDetalhes(totais);
    const baseMetaC = paraCentavos(totais.valorBase ?? totais.valorBaseOriginal ?? a.valor_frete);
    const totalMetaC = paraCentavos(totais.total);
    const pedagioC = paraCentavos(pedagio);
    const ajudanteC = paraCentavos(ajudante);
    const diariaC = paraCentavos(diaria);
    const saidasC = paraCentavos(saidasAdicionais);
    const descontosC = paraCentavos(descontos);

    const conhecidosC = baseMetaC + pedagioC + ajudanteC + diariaC + saidasC - descontosC;
    const residualC = Math.max(totalMetaC - conhecidosC, 0);

    const motivoAjuste = texto(faturamento.motivo_ajuste).toLowerCase();
    const ajusteManualC = paraCentavos(detalhes?.ajusteManual ?? faturamento.ajuste_manual);
    const kmDetalheC = paraCentavos(
      (lerBloco(detalhes, "km") as Record<string, unknown> | null)?.totalExcedente
    );

    let kmC = kmPorTarifa !== 0 ? paraCentavos(kmPorTarifa) : 0;
    if (kmDetalheC > 0) kmC = kmDetalheC;
    if (motivoAjuste.includes("km") && ajusteManualC > 0) kmC = ajusteManualC;
    if (kmC > residualC) kmC = residualC;
    const outrosC = Math.max(residualC - kmC, 0);

    const valorFreteC = paraCentavos(a.valor_frete);
    const valorAdicionalLegadoC = paraCentavos(a.valor_adicional);
    if (valorFreteC !== baseMetaC) {
      motivos.push(
        `valor_frete legado (${(valorFreteC / 100).toFixed(2)}) já embutia adicionais; base normalizada para ${(baseMetaC / 100).toFixed(2)} via metadata.totals`
      );
    }
    if (valorAdicionalLegadoC > 0 && valorAdicionalLegadoC !== outrosC) {
      motivos.push(
        `valor_adicional legado (${(valorAdicionalLegadoC / 100).toFixed(2)}) não somado: já contemplado no total oficial da operação`
      );
    }

    return comporRubricas(
      {
        freteBase: deCentavos(baseMetaC),
        kmExcedente: deCentavos(kmC),
        pedagio,
        ajudante,
        diaria,
        saidasAdicionais,
        outrosAdicionais: deCentavos(outrosC),
        descontos,
      },
      {
        totalInformado: deCentavos(totalMetaC),
        divergente: motivos.length > 0,
        motivosDivergencia: motivos,
      }
    );
  }

  // ── Caminho legado: colunas diretas ─────────────────────────────────────────
  const freteBase = num(a.valor_frete) + num(a.reversa_valor_cliente);
  const outrosAdicionais = num(a.valor_adicional);
  return comporRubricas({
    freteBase,
    kmExcedente: kmPorTarifa,
    pedagio,
    ajudante,
    diaria,
    saidasAdicionais,
    outrosAdicionais,
    descontos,
  });
}

/**
 * Composição canônica da perna PRESTADOR de uma alocação.
 * Quando `metadata.totals.prestador` existe, o adicional de KM já vem como valor
 * fechado (`detalhes.km.totalExcedente`) — NUNCA multiplicar `valor_km_prestador`
 * pela quantidade de km (era a causa dos R$ 650/614 no caso Rogério).
 */
export function comporAlocacaoPrestador(a: AlocacaoFinanceiraLike): ComposicaoFinanceira {
  const metadata = a.metadata || {};
  const faturamento = lerBloco(metadata, "faturamento") || {};
  const repasse = lerBloco(metadata, "repasse") || {};
  const totais = lerBloco(lerBloco(metadata, "totals"), "prestador");

  const kmRealizados = num(a.km_realizados) || num(a.km_rodados);

  const pedagio = num(a.valor_pedagio);
  const combustivel = num(a.valor_combustivel);
  const ajudante = num(a.valor_ajudante);
  const diaria = num(a.diarias_adicionais) * num(a.valor_diaria);
  const saidasAdicionais =
    num(a.valor_segunda_saida) + num(a.valor_terceira_saida) + num(a.valor_saida_adicional);
  const reembolsoOutros = num(a.valor_reembolso_outros);
  const descontos = num(a.valor_desconto_prestador);

  // ── Caminho oficial: metadata.totals.prestador (Escala) ─────────────────────
  if (totais && totais.total !== undefined && totais.total !== null) {
    const detalhes = lerDetalhes(totais);
    const kmDetalhes = lerBloco(detalhes, "km") || {};
    const baseC = paraCentavos(
      totais.valorBase ?? repasse.valor_base_prestador ?? a.valor_repasse ?? 0
    );
    const totalC = paraCentavos(totais.total);
    const pedagioC = paraCentavos(pedagio);
    const combustivelC = paraCentavos(combustivel);
    const ajudanteC = paraCentavos(ajudante);
    const diariaC = paraCentavos(diaria);
    const saidasC = paraCentavos(saidasAdicionais);
    const reembolsoC = paraCentavos(reembolsoOutros);
    const descontosC = paraCentavos(descontos);

    const conhecidosC =
      baseC + pedagioC + combustivelC + ajudanteC + diariaC + saidasC + reembolsoC - descontosC;
    const residualC = Math.max(totalC - conhecidosC, 0);
    const kmDetalheC = paraCentavos(kmDetalhes.totalExcedente);

    // O adicional de KM é o residual (valor fechado) — nunca taxa × km.
    const kmC = kmDetalheC > 0 ? Math.min(kmDetalheC, residualC) : residualC;
    const outrosResidualC = Math.max(residualC - kmC, 0);

    return comporRubricas(
      {
        freteBase: deCentavos(baseC),
        kmExcedente: deCentavos(kmC),
        pedagio,
        ajudante,
        diaria,
        saidasAdicionais,
        outrosAdicionais: deCentavos(combustivelC + reembolsoC + outrosResidualC),
        descontos,
      },
      { totalInformado: deCentavos(totalC) }
    );
  }

  // ── Caminho legado: franquia/preço como taxa por km ─────────────────────────
  const franquiaPrestador = num(
    repasse.franquia_km_prestador ?? faturamento.franquia_km
  );
  const kmExcedenteQtd = calcKmExcedenteQtd(kmRealizados, franquiaPrestador);
  const valorKmPrestador = num(repasse.valor_km_prestador);
  const kmExcedenteValor = kmExcedenteQtd * valorKmPrestador;
  const freteBase = num(a.valor_repasse) + num(a.reversa_valor_prestador);

  return comporRubricas({
    freteBase,
    kmExcedente: kmExcedenteValor,
    pedagio,
    ajudante,
    diaria,
    saidasAdicionais,
    outrosAdicionais: combustivel + reembolsoOutros,
    descontos,
  });
}

/** Quantidade de KM excedente (informativa) — perna cliente. */
export function calcularKmExcedenteClienteQtd(a: AlocacaoFinanceiraLike): number {
  const metadata = a.metadata || {};
  const faturamento = lerBloco(metadata, "faturamento") || {};
  const kmRealizados = num(a.km_realizados) || num(a.km_rodados);
  return calcKmExcedenteQtd(kmRealizados, num(faturamento.franquia_km));
}

/** Quantidade de KM excedente (informativa) — perna prestador. */
export function calcularKmExcedentePrestadorQtd(a: AlocacaoFinanceiraLike): number {
  const metadata = a.metadata || {};
  const faturamento = lerBloco(metadata, "faturamento") || {};
  const repasse = lerBloco(metadata, "repasse") || {};
  const kmRealizados = num(a.km_realizados) || num(a.km_rodados);
  const franquia = num(repasse.franquia_km_prestador ?? faturamento.franquia_km);
  return calcKmExcedenteQtd(kmRealizados, franquia);
}

// ═══════════════════════════════════════════════════════════════════════════════
// IDENTIFICADOR CONEXÃO (OS Interna / ALOC)
// Prioriza o número oficial da OS (OS-...); sem OS usa o código da alocação
// (ALOC-AAAAMMDD-NNNN); se ambos existirem, preserva ambos.
// ═══════════════════════════════════════════════════════════════════════════════

export function resolverIdentificadorConexao(input: {
  numeroOs?: string | null;
  codigoAlocacao?: string | null;
}): IdentificadorConexao {
  const numeroOs = texto(input.numeroOs);
  const codigoAlocacao = texto(input.codigoAlocacao);

  if (numeroOs) {
    return {
      principal: numeroOs,
      secundario: codigoAlocacao || null,
      tipo: "os",
      temIdentificador: true,
    };
  }
  if (codigoAlocacao) {
    return {
      principal: codigoAlocacao,
      secundario: null,
      tipo: "alocacao",
      temIdentificador: true,
    };
  }
  return { principal: "Sem OS", secundario: null, tipo: "nenhum", temIdentificador: false };
}

// ═══════════════════════════════════════════════════════════════════════════════
// ITEM DE FATURA — MAPEAMENTO CANÔNICO E DECOMPOSIÇÃO
// ═══════════════════════════════════════════════════════════════════════════════

export interface CamposItemFaturaCliente {
  valorBase: number;
  valorAdicionais: number;
  valorDescontos: number;
  valorTotal: number;
  kmExcedente: number;
  pedagioCliente: number;
  ajudanteCliente: number;
  diariaCliente: number;
  saidasAdicionaisCliente: number;
}

/**
 * Monta os campos de `fatura_itens` a partir da composição canônica do cliente.
 * `valor_adicionais` = soma dos adicionais NÃO-KM (pedágio + ajudante + diária +
 * saídas + outros). O KM excedente vai exclusivamente em `km_excedente`.
 */
export function montarCamposItemFaturaCliente(c: ComposicaoFinanceira): CamposItemFaturaCliente {
  const adicionaisNaoKm =
    paraCentavos(c.pedagio) +
    paraCentavos(c.ajudante) +
    paraCentavos(c.diaria) +
    paraCentavos(c.saidasAdicionais) +
    paraCentavos(c.outrosAdicionais);
  return {
    valorBase: c.freteBase,
    valorAdicionais: deCentavos(adicionaisNaoKm),
    valorDescontos: c.descontos,
    valorTotal: c.total,
    kmExcedente: c.kmExcedente,
    pedagioCliente: c.pedagio,
    ajudanteCliente: c.ajudante,
    diariaCliente: c.diaria,
    saidasAdicionaisCliente: c.saidasAdicionais,
  };
}

export interface ItemFaturaDetalheInput {
  valorBase: number;
  valorAdicionais: number;
  valorDescontos: number;
  valorTotal: number;
  kmExcedente: number;
  pedagioCliente: number;
  ajudanteCliente: number;
  diariaCliente: number;
  saidasAdicionaisCliente: number;
}

/**
 * Decomposição canônica de um item de fatura para exibição no modal
 * "Detalhe do valor faturado". `valor_adicionais` guarda o total de adicionais
 * não-KM; "Outros adicionais" é o resíduo após descontar as rubricas detalhadas.
 * Garante a invariante soma das rubricas === total quando o item é consistente.
 */
export function decomporItemFatura(item: ItemFaturaDetalheInput): ComposicaoFinanceira {
  const adicionaisC = paraCentavos(item.valorAdicionais);
  const pedagioC = paraCentavos(item.pedagioCliente);
  const ajudanteC = paraCentavos(item.ajudanteCliente);
  const diariaC = paraCentavos(item.diariaCliente);
  const saidasC = paraCentavos(item.saidasAdicionaisCliente);
  const detalhadosC = pedagioC + ajudanteC + diariaC + saidasC;
  const outrosC = adicionaisC - detalhadosC;
  const motivos: string[] = [];
  if (outrosC < 0) {
    motivos.push("Rubricas detalhadas excedem o valor de adicionais do item");
  }
  return comporRubricas(
    {
      freteBase: item.valorBase,
      kmExcedente: item.kmExcedente,
      pedagio: deCentavos(pedagioC),
      ajudante: deCentavos(ajudanteC),
      diaria: deCentavos(diariaC),
      saidasAdicionais: deCentavos(saidasC),
      outrosAdicionais: deCentavos(Math.max(outrosC, 0)),
      descontos: item.valorDescontos,
    },
    {
      totalInformado: item.valorTotal,
      divergente: motivos.length > 0,
      motivosDivergencia: motivos,
    }
  );
}

// ═══════════════════════════════════════════════════════════════════════════════
// REPASSE DO PRESTADOR — VÍNCULO ESTRITO POR ALOCAÇÃO / OS (NUNCA POR ROMANEIO)
// ═══════════════════════════════════════════════════════════════════════════════

export interface PagamentoPrestadorLike {
  id?: string;
  os_id?: string | null;
  valor_liquido?: number | string | null;
  status?: string | null;
  status_pagamento?: string | null;
  updated_at?: string | null;
}

/**
 * Seleciona UM único pagamento do prestador estritamente vinculado à alocação
 * (os_id === alocacaoId) ou, na ausência, à OS (os_id === osId). Nunca soma
 * linhas e nunca cruza o mesmo romaneio entre datas diferentes.
 */
export function selecionarRepasseAlocacao(
  pagamentos: PagamentoPrestadorLike[],
  alocacaoId: string | null | undefined,
  osId: string | null | undefined
): PagamentoPrestadorLike | null {
  const aloc = texto(alocacaoId);
  const os = texto(osId);
  if (!aloc && !os) return null;

  const porAlocacao = aloc
    ? pagamentos.filter((p) => texto(p.os_id) === aloc)
    : [];
  const candidatos = porAlocacao.length > 0
    ? porAlocacao
    : os
      ? pagamentos.filter((p) => texto(p.os_id) === os)
      : [];
  if (candidatos.length === 0) return null;

  const naoCancelados = candidatos.filter((p) => {
    const status = texto(p.status_pagamento).toLowerCase();
    const statusBase = texto(p.status).toLowerCase();
    return status !== "cancelado" && status !== "cancelada" && statusBase !== "cancelado" && statusBase !== "cancelada";
  });
  const lista = naoCancelados.length > 0 ? naoCancelados : candidatos;

  return [...lista].sort((a, b) => {
    const da = texto(a.updated_at);
    const dbb = texto(b.updated_at);
    if (da !== dbb) return dbb.localeCompare(da);
    return texto(b.id).localeCompare(texto(a.id));
  })[0] || null;
}
