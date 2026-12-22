/**
 * Dados de identificação do motorista para envio ao cliente/portaria.
 * Helpers puros (sem I/O) — usados no botão "Copiar p/ cliente" da lista de OS
 * e na modal "Alocar Prestador".
 */
import { rotuloStatusOrientacaoDespacho } from "@/lib/orientacaoDespachoTemplate";

export interface DadosMotoristaClienteInput {
  numeroOs?: string | null;
  nomeCompleto?: string | null;
  veiculo?: string | null;
  placa?: string | null;
  documento?: string | null;
  telefone?: string | null;
  status?: string | null;
}

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

export function formatarPlacaVeiculo(valor: string | null | undefined): string {
  const raw = String(valor ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 7);
  if (raw.length <= 3) return raw;
  const prefixo = raw.slice(0, 3);
  const resto = raw.slice(3);
  if (/^\d+$/.test(resto)) return `${prefixo}-${resto}`;
  return raw;
}

export function formatarDocumentoMotorista(valor: string | null | undefined): string {
  const bruto = String(valor ?? "").trim();
  if (!bruto) return "";
  const digitos = bruto.replace(/\D/g, "").slice(0, 14);
  if (!digitos) return bruto;
  if (digitos.length <= 11) {
    const p = digitos;
    if (p.length <= 3) return p;
    if (p.length <= 6) return `${p.slice(0, 3)}.${p.slice(3)}`;
    if (p.length <= 9) return `${p.slice(0, 3)}.${p.slice(3, 6)}.${p.slice(6)}`;
    return `${p.slice(0, 3)}.${p.slice(3, 6)}.${p.slice(6, 9)}-${p.slice(9)}`;
  }
  const p = digitos;
  if (p.length <= 5) return `${p.slice(0, 2)}.${p.slice(2)}`;
  if (p.length <= 8) return `${p.slice(0, 2)}.${p.slice(2, 5)}.${p.slice(5)}`;
  if (p.length <= 12) return `${p.slice(0, 2)}.${p.slice(2, 5)}.${p.slice(5, 8)}/${p.slice(8)}`;
  return `${p.slice(0, 2)}.${p.slice(2, 5)}.${p.slice(5, 8)}/${p.slice(8, 12)}-${p.slice(12)}`;
}

export function formatarTelefoneMotorista(valor: string | null | undefined): string {
  const digitos = String(valor ?? "").replace(/\D/g, "").slice(0, 11);
  if (!digitos) return "";
  if (digitos.length <= 2) return digitos;
  const ddd = digitos.slice(0, 2);
  const resto = digitos.slice(2);
  if (resto.length <= 4) return `(${ddd}) ${resto}`;
  if (resto.length <= 8) return `(${ddd}) ${resto.slice(0, 4)}-${resto.slice(4)}`;
  return `(${ddd}) ${resto.slice(0, 5)}-${resto.slice(5, 9)}`;
}

export function montarDadosMotoristaCliente(input: DadosMotoristaClienteInput): string {
  const numero = texto(input.numeroOs) || "—";
  const nome = texto(input.nomeCompleto) || "—";
  const veiculo = texto(input.veiculo) || "—";
  const placa = texto(input.placa) ? texto(input.placa).toUpperCase() : "—";
  const documento = texto(input.documento) || "—";
  const telefone = texto(input.telefone) || "—";
  const status = texto(input.status)
    ? rotuloStatusOrientacaoDespacho(input.status)
    : "—";
  return [
    `DADOS DO MOTORISTA — ${numero}`,
    `Motorista: ${nome}`,
    `Veículo: ${veiculo} · Placa: ${placa}`,
    `CPF/Doc.: ${documento}`,
    `Telefone: ${telefone}`,
    `Status: ${status}`,
    "",
    "Conexão Express",
  ].join("\n");
}
