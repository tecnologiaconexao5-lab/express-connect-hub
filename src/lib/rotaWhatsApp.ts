// ============================================================================
// rotaWhatsApp.ts
//
// Monta o resumo "Rota & KM" pronto para copiar e enviar ao motorista por
// WhatsApp (uso para prestadores sem App). Também concentra o cálculo simples
// de tempo médio estimado de rota (deslocamento + tempo por parada).
// ============================================================================
import type { RomaneioParada } from "@/services/operacao/romaneioImportService";
import type { OrigemCliente } from "@/services/operacao/programacaoOperacionalService";

export interface ResumoRotaWhatsAppInput {
  codigoAlocacao?: string | null;
  cliente?: string | null;
  data?: string | null;
  horario?: string | null;
  veiculoPlaca?: string | null;
  origem?: OrigemCliente | null;
  paradas: RomaneioParada[];
  kmTotal?: number | null;
  tempoMedioMin?: number | null;
}

const VELOCIDADE_URBANA_KMH = 30;
const MINUTOS_POR_PARADA = 10;

/** Tempo médio estimado: deslocamento (~30 km/h) + 10 min por parada. */
export function estimarTempoRotaMin(kmTotal: number, totalParadas: number): number {
  const km = Number(kmTotal) > 0 ? Number(kmTotal) : 0;
  const deslocamento = km > 0 ? (km / VELOCIDADE_URBANA_KMH) * 60 : 0;
  const paradas = Math.max(0, Number(totalParadas) || 0) * MINUTOS_POR_PARADA;
  return Math.round(deslocamento + paradas);
}

export function formatarTempoRotaMin(minutos: number): string {
  const total = Math.max(0, Math.round(Number(minutos) || 0));
  if (total <= 0) return "—";
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}h ${String(m).padStart(2, "0")}min`;
  if (h > 0) return `${h}h`;
  return `${m} min`;
}

function formatarDataBR(valor?: string | null): string {
  const txt = String(valor || "").trim();
  if (!txt) return "";
  const m = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(txt);
  if (Number.isNaN(d.getTime())) return txt;
  return d.toLocaleDateString("pt-BR");
}

function texto(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim();
}

export function montarResumoRotaWhatsApp(input: ResumoRotaWhatsAppInput): string {
  const linhas: string[] = [];
  const paradas = input.paradas || [];
  const origem = input.origem || null;

  linhas.push("🚚 *ROTA & KM — CONEXÃO EXPRESS*");
  const codigo = texto(input.codigoAlocacao);
  if (codigo) linhas.push(`*Código da Alocação:* ${codigo}`);
  const cliente = texto(input.cliente);
  if (cliente) linhas.push(`*Cliente:* ${cliente}`);
  const dataFmt = formatarDataBR(input.data);
  if (dataFmt) linhas.push(`*Data:* ${dataFmt}`);
  const horario = texto(input.horario);
  if (horario) linhas.push(`*Horário:* ${horario}`);
  const veiculo = texto(input.veiculoPlaca);
  if (veiculo) linhas.push(`*Veículo / Placa:* ${veiculo}`);

  linhas.push("");
  linhas.push("📍 *PONTO DE CARREGAMENTO (ORIGEM)*");
  if (origem && (origem.logradouro || origem.numero || origem.bairro || origem.cidade || origem.cep)) {
    const linha1 = [texto(origem.logradouro), texto(origem.numero)].filter(Boolean).join(", ");
    const linha2 = [
      texto(origem.bairro),
      texto(origem.cidade) && `${texto(origem.cidade)}${origem.uf ? `/${texto(origem.uf)}` : ""}`,
    ]
      .filter(Boolean)
      .join(" - ");
    const linha3 = texto(origem.cep) ? `CEP ${texto(origem.cep)}` : "";
    if (linha1) linhas.push(linha1);
    if (linha2) linhas.push(linha2);
    if (texto(origem.complemento)) linhas.push(`Complemento: ${texto(origem.complemento)}`);
    if (linha3) linhas.push(linha3);
  } else {
    linhas.push("Origem não informada.");
  }

  linhas.push("");
  linhas.push(`📦 *PARADAS (${paradas.length})*`);
  if (paradas.length === 0) {
    linhas.push("Nenhuma parada cadastrada.");
  } else {
    paradas.forEach((p, idx) => {
      linhas.push(`${idx + 1}. *${texto(p.destinatario) || "Destinatário"}*`);
      const enderecoLinha = [texto(p.endereco), texto(p.numero)].filter(Boolean).join(", ");
      if (enderecoLinha) linhas.push(`   Endereço: ${enderecoLinha}`);
      const bairroCidade = [
        texto(p.bairro),
        [texto(p.cidade), texto(p.uf)].filter(Boolean).join("/"),
      ]
        .filter(Boolean)
        .join(" - ");
      if (bairroCidade) linhas.push(`   Bairro/Cidade: ${bairroCidade}`);
      const cep = texto(p.cep);
      if (cep) linhas.push(`   CEP: ${cep}`);
      const complemento = texto(p.complemento);
      if (complemento) linhas.push(`   Complemento: ${complemento}`);
      const detalhes = [
        texto(p.numero_nota) ? `NF: ${texto(p.numero_nota)}` : null,
        `Volumes: ${Number(p.volumes) || 0}`,
      ]
        .filter(Boolean)
        .join(" · ");
      linhas.push(`   ${detalhes}`);
    });
  }

  const totalVolumes = paradas.reduce((acc, p) => acc + (Number(p.volumes) || 0), 0);
  const kmTotal = Number(input.kmTotal) > 0 ? Number(input.kmTotal) : 0;
  const tempoMedioMin =
    input.tempoMedioMin !== null && input.tempoMedioMin !== undefined
      ? Number(input.tempoMedioMin)
      : estimarTempoRotaMin(kmTotal, paradas.length);

  linhas.push("");
  linhas.push("📊 *RESUMO FINAL*");
  linhas.push(`Total de Paradas: ${paradas.length}`);
  linhas.push(`Volumes Totais: ${totalVolumes}`);
  linhas.push(`KM Total: ${kmTotal.toFixed(1)} km`);
  linhas.push(`Tempo Médio Estimado: ${formatarTempoRotaMin(tempoMedioMin)}`);
  linhas.push("");
  linhas.push("_Conexão Express — Operação_");

  return linhas.join("\n");
}
