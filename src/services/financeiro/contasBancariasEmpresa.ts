// ═══════════════════════════════════════════════════════════════════════════════
// CONTAS BANCÁRIAS DA EMPRESA PARA FATURAMENTO
// Efí Empresas (364) = padrão; BTG Pactual = alternativa.
// Presets puros — não alteram/apagam a conta existente em contas_financeiras.
// ═══════════════════════════════════════════════════════════════════════════════

export type ContaBancariaEmpresaId = "efi_empresas_364" | "btg_pactual";

export type EstiloPdfFatura =
  | "padrao_cronologico"
  | "por_prestador"
  | "analitico_comprovantes";

export const ESTILO_PDF_FATURA_PADRAO: EstiloPdfFatura = "padrao_cronologico";

export const ESTILOS_PDF_FATURA: Array<{
  id: EstiloPdfFatura;
  label: string;
  descricao: string;
}> = [
  { id: "padrao_cronologico", label: "Padrão Cronológico", descricao: "Relação cronológica com rastreabilidade, doc. fiscal, prestador, modal, rota e totais." },
  { id: "por_prestador", label: "Por Prestador", descricao: "Extrato executivo agrupado por motorista/prestador com subtotais." },
  { id: "analitico_comprovantes", label: "Analítico & Comprovantes", descricao: "Decomposição analítica por serviço + comprovantes/PODs vinculados." },
];

export function normalizarEstiloPdfFatura(valor?: string | null): EstiloPdfFatura {
  if (valor === "por_prestador") return "por_prestador";
  if (valor === "analitico_comprovantes") return "analitico_comprovantes";
  return ESTILO_PDF_FATURA_PADRAO;
}

/** Dados institucionais oficiais reutilizados nos 3 estilos de PDF de faturamento. */
export const DADOS_INSTITUCIONAIS_CONEXAO = {
  razaoSocial: "CONEXÃO TRANSPORTES LTDA",
  marca: "CONEXÃO EXPRESS",
  tagline: "Você cuida do seu negócio, nós cuidamos da sua entrega.",
  cnpj: "31.227.975/0001-80",
  ie: "119836105110",
  im: "000000060458216",
  endereco: "Rua Goitacazes, 45 – Sala 22, Centro, São Caetano do Sul – SP",
  telefone: "(11) 94980-7070",
  emailFinanceiro: "financeiro@conexaoexpress.com.br",
  /** RNTRC omitido por regra editorial (nunca exibir placeholder nem texto RNTRC). */
  rntrc: null as string | null,
} as const;

export interface ContaBancariaEmpresaPreset {
  id: ContaBancariaEmpresaId;
  label: string;
  favorecido: string;
  banco: string;
  /** Nome oficial para exibição no PDF (ex.: BTG PACTUAL). */
  bancoOficial: string;
  codigoBanco: string;
  agencia: string;
  conta: string;
  digito: string;
  contaCompleta: string;
  tipoConta: string;
  pix: string;
  pixTipo: string;
  rntrc?: string;
}

export const CONTA_BANCARIA_EMPRESA_PADRAO: ContaBancariaEmpresaId = "efi_empresas_364";

export const CONTAS_BANCARIAS_EMPRESA: Record<ContaBancariaEmpresaId, ContaBancariaEmpresaPreset> = {
  efi_empresas_364: {
    id: "efi_empresas_364",
    label: "Efí Empresas (364) — padrão",
    favorecido: "CONEXÃO TRANSPORTES",
    banco: "Efí Empresas (364)",
    bancoOficial: "Efí Empresas (364)",
    codigoBanco: "364",
    agencia: "0001",
    conta: "924670",
    digito: "3",
    contaCompleta: "924670-3",
    tipoConta: "Conta Corrente",
    pix: "11913254847",
    pixTipo: "Celular",
    rntrc: undefined,
  },
  btg_pactual: {
    id: "btg_pactual",
    label: "BTG Pactual",
    favorecido: "CONEXÃO TRANSPORTES",
    banco: "BTG Pactual",
    bancoOficial: "BTG PACTUAL",
    codigoBanco: "",
    agencia: "0050",
    conta: "572559",
    digito: "5",
    contaCompleta: "572559-5",
    tipoConta: "Conta Poupança",
    pix: "atendimento@conexaoexpress.com.br",
    pixTipo: "E-mail",
    rntrc: undefined,
  },
};

export const LISTA_CONTAS_BANCARIAS_EMPRESA: ContaBancariaEmpresaPreset[] = [
  CONTAS_BANCARIAS_EMPRESA.efi_empresas_364,
  CONTAS_BANCARIAS_EMPRESA.btg_pactual,
];

export function normalizarContaBancariaEmpresaId(id?: string | null): ContaBancariaEmpresaId {
  if (id === "btg_pactual") return "btg_pactual";
  if (id === "efi_empresas_364") return "efi_empresas_364";
  return CONTA_BANCARIA_EMPRESA_PADRAO;
}

export function obterContaBancariaEmpresa(id?: string | null): ContaBancariaEmpresaPreset {
  return CONTAS_BANCARIAS_EMPRESA[normalizarContaBancariaEmpresaId(id)];
}

export interface DadosContaBancariaEmpresa {
  id: ContaBancariaEmpresaId;
  label: string;
  favorecido: string;
  banco: string;
  codigoBanco: string;
  agencia: string;
  conta: string;
  digito: string;
  contaCompleta: string;
  tipoConta: string;
  pix: string;
  pixTipo: string;
  rntrc: string;
}

/** Dados bancários oficiais para os PDFs (Efí padrão / BTG quando selecionado). */
export interface DadosBancariosOficiaisFatura {
  contaBancariaId: ContaBancariaEmpresaId;
  favorecido: string;
  banco: string;
  agencia: string;
  conta: string;
  digito: string;
  contaCompleta: string;
  pix: string;
  pixTipo: string;
  rotuloPix: string;
}

export function obterDadosBancariosOficiaisFatura(id?: string | null): DadosBancariosOficiaisFatura {
  const contaId = normalizarContaBancariaEmpresaId(id);
  const preset = CONTAS_BANCARIAS_EMPRESA[contaId];
  const efi = contaId === "efi_empresas_364";
  const contaCompleta = preset.contaCompleta;
  return {
    contaBancariaId: contaId,
    favorecido: "CONEXÃO TRANSPORTES",
    banco: preset.bancoOficial,
    agencia: preset.agencia,
    conta: contaCompleta,
    digito: preset.digito,
    contaCompleta,
    pix: preset.pix,
    pixTipo: preset.pixTipo,
    rotuloPix: efi ? "PIX (Celular)" : "PIX",
  };
}

/** Resolve a conta de faturamento a partir da configuração (padrão Efí). */
export function resolverContaBancariaEmpresa(config?: {
  contaBancariaPadrao?: string | null;
  beneficiario?: string | null;
  rntrc?: string | null;
} | null): DadosContaBancariaEmpresa {
  const preset = obterContaBancariaEmpresa(config?.contaBancariaPadrao);
  return {
    id: preset.id,
    label: preset.label,
    favorecido: config?.beneficiario?.trim() || preset.favorecido,
    banco: preset.banco,
    codigoBanco: preset.codigoBanco,
    agencia: preset.agencia,
    conta: preset.conta,
    digito: preset.digito,
    contaCompleta: preset.contaCompleta,
    tipoConta: preset.tipoConta,
    pix: preset.pix,
    pixTipo: preset.pixTipo,
    rntrc: (config?.rntrc || preset.rntrc || "").trim(),
  };
}

/** Aplica o preset selecionado aos campos bancários do formulário de configuração. */
export function aplicarPresetContaBancariaEmpresa<T extends Record<string, unknown>>(
  config: T,
  id?: string | null
): T {
  const preset = obterContaBancariaEmpresa(id);
  return {
    ...config,
    contaBancariaPadrao: preset.id,
    banco: preset.banco,
    codigoBanco: preset.codigoBanco,
    agencia: preset.agencia,
    conta: preset.conta,
    digito: preset.digito,
    tipoConta: preset.tipoConta,
    pix: preset.pix,
    beneficiario: preset.favorecido,
    rntrc: preset.rntrc || "",
  };
}
