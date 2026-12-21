// ═══════════════════════════════════════════════════════════════════════════════
// CONTAS BANCÁRIAS DA EMPRESA PARA FATURAMENTO
// Efí Empresas (364) = padrão; BTG Pactual = alternativa.
// Presets puros — não alteram/apagam a conta existente em contas_financeiras.
// ═══════════════════════════════════════════════════════════════════════════════

export type ContaBancariaEmpresaId = "efi_empresas_364" | "btg_pactual";

export interface ContaBancariaEmpresaPreset {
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
  rntrc?: string;
}

export const CONTA_BANCARIA_EMPRESA_PADRAO: ContaBancariaEmpresaId = "efi_empresas_364";

export const CONTAS_BANCARIAS_EMPRESA: Record<ContaBancariaEmpresaId, ContaBancariaEmpresaPreset> = {
  efi_empresas_364: {
    id: "efi_empresas_364",
    label: "Efí Empresas (364) — padrão",
    favorecido: "CONEXÃO TRANSPORTES",
    banco: "Efí Empresas (364)",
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
