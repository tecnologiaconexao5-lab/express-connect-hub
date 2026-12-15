export const SENHA_NUMERICA_REGEX = /^\d{6}$/;

export function gerarSenhaNumerica6(): string {
  const limite = 900000;
  const faixa = 0x100000000;
  const maximo = Math.floor(faixa / limite) * limite;
  const buffer = new Uint32Array(1);
  const cripto = globalThis.crypto;
  if (!cripto?.getRandomValues) {
    return String(100000 + Math.floor(Math.random() * limite));
  }
  do {
    cripto.getRandomValues(buffer);
  } while (buffer[0] >= maximo);
  return String(100000 + (buffer[0] % limite));
}

export function ehSenhaNumerica6(valor: string | null | undefined): boolean {
  return SENHA_NUMERICA_REGEX.test(String(valor || "").trim());
}
