// ============================================================================
// fiscalMatriz.ts
//
// Seleção unificada da empresa matriz/prestadora para NFS-e Nacional:
// normaliza CNPJ (somente dígitos) e reconhece is_matriz / tipo = "matriz",
// empresa ativa vinculada a certificado configurado ou emitente padrão.
// ============================================================================

export const CNPJ_MATRIZ_NFSE_DIGITOS = "31227975000180";
export const CNPJ_MATRIZ_NFSE_FORMATADO = "31.227.975/0001-80";
export const RAZAO_SOCIAL_MATRIZ_NFSE = "CONEXAO TRANSPORTES LTDA";

export function somenteDigitosCnpj(valor: unknown): string {
  return String(valor ?? "").replace(/\D/g, "");
}

export function normalizarCnpjFiscal(valor: unknown): string {
  return somenteDigitosCnpj(valor);
}

export function normalizarTextoFiscal(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

export function registroEhMatrizFiscal(registro: Record<string, unknown> | null | undefined): boolean {
  if (!registro) return false;
  const cnpj = somenteDigitosCnpj(registro.cnpj ?? registro.cnpj_cnpj ?? registro.documento);
  if (cnpj === CNPJ_MATRIZ_NFSE_DIGITOS) return true;
  const flags = [
    registro.is_matriz,
    registro.isMatriz,
    registro.matriz,
    registro.eh_matriz,
  ];
  if (flags.some((v) => v === true || String(v ?? "").toLowerCase() === "true")) return true;
  const tipo = normalizarTextoFiscal(
    registro.tipo ?? registro.tipo_empresa ?? registro.tipo_estabelecimento ?? registro.tipo_unidade,
  );
  if (tipo === "MATRIZ" || tipo.includes("MATRIZ")) return true;
  const razao = normalizarTextoFiscal(registro.razao_social ?? registro.nome_fantasia ?? registro.nome);
  return razao.includes("CONEXAO TRANSPORTES");
}

export function selecionarMatrizFiscal<T extends Record<string, unknown>>(
  registros: T[] | null | undefined,
): T | null {
  const lista = (registros || []).filter(Boolean) as T[];
  if (lista.length === 0) return null;
  const ativos = lista.filter((r) => r.ativo !== false);

  const porCnpj = (arr: T[]) =>
    arr.find((r) => somenteDigitosCnpj(r.cnpj ?? r.cnpj_cnpj ?? r.documento) === CNPJ_MATRIZ_NFSE_DIGITOS) || null;

  return (
    porCnpj(ativos) ||
    ativos.find((r) => registroEhMatrizFiscal(r as Record<string, unknown>)) ||
    ativos.find((r) => r.certificado_configurado === true || r.certificadoConfigurado === true) ||
    ativos.find((r) => r.padrao === true || r.principal === true) ||
    porCnpj(lista) ||
    lista.find((r) => registroEhMatrizFiscal(r as Record<string, unknown>)) ||
    lista.find((r) => r.padrao === true) ||
    null
  );
}
