// ============================================================
// FIX-USABILIDADE-VEICULOS-E-DUPLO-TEMPLATE-WHATSAPP
// Dois templates de WhatsApp do motoboy + template do cliente:
//   • TEMPLATE 1 — RESUMO DA ROTA (privacidade: sem número da porta)
//   • TEMPLATE 2 — ORIENTAÇÃO DE EXECUÇÃO (OS completa, endereço completo)
//   • CLIENTE — link de rastreio em tempo real
//
// Usados pelo formulário desktop (OrdemServicoForm / OrdemServicoPreview)
// e pelo /os-mobile. Ícones dinâmicos por veículo.
// ============================================================

// ---------- Tipos (aceita payload desktop e /os-mobile) ----------
import { bairroComSigla } from "@/lib/resumoRotaOS";

export interface PontoEnderecoMensagem {
  sequencia?: number;
  tipo?: string;
  nomeLocal?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  endereco?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  cep?: string;
  janelaInicio?: string;
  janelaFim?: string;
  janela_inicio?: string;
  janela_fim?: string;
  contato?: string;
  contatoNome?: string;
  nomeContato?: string;
  nome_contato?: string;
  contato_nome?: string;
  recebedor?: string;
  recebedorPrevisto?: string;
  telefone?: string;
  telefoneContato?: string;
  telefone_contato?: string;
  contatoTelefone?: string;
  contato_telefone?: string;
  material?: string;
  instrucoes?: string;
  referencia?: string;
  observacoes?: string;
  observacaoPonto?: string;
  volumes?: number | string;
  [chave: string]: unknown;
}

export interface DadosMensagemMotoboy {
  numero?: string;
  numeroOS?: string;
  osNumero?: string;
  veiculoTipo?: string;
  veiculo?: string;
  tipoVeiculo?: string;
  prestador?: string;
  prestadorNome?: string;
  nomePrestador?: string;
  nomeMotorista?: string;
  avulsoNome?: string;
  custoPrestador?: number | string | null;
  statusFaturamento?: string;
  formaPagamento?: string;
  pagamentoPrestador?: string;
  distanciaKm?: number | string | null;
  km?: number | string | null;
  distanciaRota?: { distanciaKm?: number | string | null } | null;
  /** Tempo estimado de rota (ex.: "~24 min") ou minutos numéricos. */
  tempoEstimado?: number | string | null;
  tempoEstimadoMin?: number | null;
  /** Condição de pagamento ao prestador (rótulo humano). */
  condicaoPagamento?: string | null;
  /** Previsão de pagamento/recebimento (ex.: "PIX em até 24h após baixa"). */
  previsaoPagamento?: string | null;
  /** Previsão de entrega/conclusão da OS (fallback da janela). */
  previsaoTermino?: string | null;
  previsaoEntrega?: string | null;
  volumes?: number | string;
  observacoesGerais?: string | null;
  observacaoTorre?: string | null;
  instrucoesOperacionaisOS?: string | null;
  observacoes?: string | null;
  observacao?: string | null;
  enderecos?: PontoEnderecoMensagem[];
  [chave: string]: unknown;
}

const fmtValor = (v: unknown): string => {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0,00";
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const fmtDistancia = (v: unknown): string => {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return n.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
};

const FORMA_PAGAMENTO_LABEL: Record<string, string> = {
  "a vista": "À vista",
  avista: "À vista",
  "avista mesmo dia": "À vista mesmo dia",
  avista_mesmo_dia: "À vista mesmo dia",
  faturado: "A faturar",
  "a faturar": "A faturar",
  contrato: "Contrato",
  cortesia: "Cortesia",
  faturada: "Faturada",
  paga: "Paga",
  cancelado: "Cancelado",
};

const formaPagamento = (data: DadosMensagemMotoboy): string => {
  const bruto = String(
    data?.statusFaturamento || data?.formaPagamento || data?.pagamentoPrestador || "",
  ).trim();
  if (!bruto) return "À vista";
  return FORMA_PAGAMENTO_LABEL[bruto.toLowerCase()] || bruto;
};

const semAcento = (v: unknown): string =>
  String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// ---------- Ícone dinâmico por veículo ----------
export const iconeVeiculo = (data: DadosMensagemMotoboy): string => {
  const t = semAcento(data?.veiculoTipo || data?.veiculo || data?.tipoVeiculo || "");
  if (!t.trim()) return "🚚";
  if (t.includes("moto")) return "🏍️";
  if (t.includes("carro") || t.includes("passeio") || t.includes("automovel") || t === "car") {
    return "🚗";
  }
  if (t.includes("van") || t.includes("vuc") || t.includes("kombi")) return "🚚";
  return "🚚";
};

// ---------- Pontos da rota (aceita desktop e /os-mobile) ----------
const pontosOrdenados = (data: DadosMensagemMotoboy): PontoEnderecoMensagem[] => {
  const enderecos: PontoEnderecoMensagem[] = Array.isArray(data?.enderecos) ? data.enderecos : [];
  return [...enderecos].sort((a, b) => (a?.sequencia ?? 0) - (b?.sequencia ?? 0));
};

const ehColeta = (e: PontoEnderecoMensagem): boolean =>
  ["coleta", "retirada", "origem"].includes(String(e?.tipo || "").toLowerCase());
const ehEntrega = (e: PontoEnderecoMensagem): boolean =>
  ["entrega", "destino", "devolucao"].includes(String(e?.tipo || "").toLowerCase());

const pontoOrigem = (data: DadosMensagemMotoboy): PontoEnderecoMensagem => {
  const pts = pontosOrdenados(data);
  return pts.find(ehColeta) || pts[0] || {};
};

const pontoDestino = (data: DadosMensagemMotoboy): PontoEnderecoMensagem => {
  const pts = pontosOrdenados(data);
  return [...pts].reverse().find(ehEntrega) || pts[pts.length - 1] || {};
};

// ---------- PRIVACIDADE: somente a rua, SEM número da porta ----------
const ruaSemNumero = (e: PontoEnderecoMensagem): string => {
  const logradouro = String(e?.logradouro || "").trim();
  if (logradouro) return logradouro;
  // fallback: parte antes da primeira vírgula do endereço formatado
  const formatado = String(e?.endereco || "").trim();
  if (!formatado) return "—";
  const antesDaVirgula = formatado.split(",")[0].trim();
  return antesDaVirgula || "—";
};

/**
 * Ponto da rota no formato "Bairro (SIGLA)" — ex.: "Vila Madalena (SAO)".
 * O cabeçalho usa o BAIRRO (com a sigla da cidade) e cai para a cidade
 * apenas quando o endereço não traz bairro explícito.
 */
const bairroRota = (e: PontoEnderecoMensagem): string => {
  const texto = bairroComSigla({
    cidade: e?.cidade,
    estado: e?.estado,
    bairro: e?.bairro,
    endereco: e?.endereco,
    logradouro: e?.logradouro,
  });
  return texto || "—";
};

const cepFormatado = (e: PontoEnderecoMensagem): string => {
  const digitos = String(e?.cep || "").replace(/\D/g, "");
  if (digitos.length === 8) return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
  return String(e?.cep || "").trim() || "—";
};

// Janela de horário — desktop usa janelaInicio/janelaFim,
// /os-mobile persiste janela_inicio/janela_fim (jsonb da OS).
const janela = (e: PontoEnderecoMensagem): string => {
  const inicio = String(e?.janelaInicio || e?.janela_inicio || "").trim();
  const fim = String(e?.janelaFim || e?.janela_fim || "").trim();
  if (inicio && fim) return `${inicio}–${fim}`;
  if (inicio) return inicio;
  if (fim) return fim;
  return "—";
};

// Link curto do Google Maps — SEM número da porta (privacidade).
// Formato obrigatório: https://maps.google.com/?q=Rua+Cidade
const linkMaps = (e: PontoEnderecoMensagem): string => {
  const consulta = [ruaSemNumero(e), String(e?.cidade || "").trim()]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (!consulta || consulta === "—") return "—";
  return `https://maps.google.com/?q=${consulta.replace(/\s+/g, "+")}`;
};

const distanciaKm = (data: DadosMensagemMotoboy): string => {
  const bruto = data?.distanciaRota?.distanciaKm ?? data?.distanciaKm ?? data?.km ?? null;
  return fmtDistancia(bruto);
};

/** Tempo estimado legível (ex.: "~24 min"); vazio quando não houver. */
const tempoEstimadoTexto = (data: DadosMensagemMotoboy): string => {
  const bruto = data?.tempoEstimadoMin ?? data?.tempoEstimado ?? null;
  if (bruto === null || bruto === undefined || bruto === "") return "";
  const n = Number(bruto);
  if (Number.isFinite(n) && n > 0) return `~${Math.round(n)} min`;
  const texto = String(bruto).trim();
  if (!texto || texto === "—" || texto === "-") return "";
  if (/^~?\s*\d+\s*(min)?$/i.test(texto)) {
    return `~${texto.replace(/\D/g, "")} min`;
  }
  return texto;
};

/** Condição de pagamento (rótulo humano) com fallback para a forma legada. */
const pagamentoTexto = (data: DadosMensagemMotoboy): string => {
  const condicao = String(data?.condicaoPagamento || "").trim();
  if (condicao) return condicao;
  return formaPagamento(data);
};

/** Previsão de pagamento/recebimento (texto). */
const previsaoPagamentoTexto = (data: DadosMensagemMotoboy): string =>
  String(data?.previsaoPagamento || "").trim();

/** Previsão de entrega/conclusão formatada (fallback da janela por ponto). */
const previsaoEntregaTexto = (data: DadosMensagemMotoboy): string => {
  const raw = String(data?.previsaoTermino || data?.previsaoEntrega || "").trim();
  if (!raw) return "";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
};

/** Janela do ponto; se ausente, usa a previsão da OS (nunca "—"). */
const janelaOuPrevisao = (ponto: PontoEnderecoMensagem, data: DadosMensagemMotoboy): string => {
  const j = janela(ponto);
  if (j && j !== "—" && j !== "-") return j;
  const previsao = previsaoEntregaTexto(data);
  return previsao ? `Previsão ${previsao}` : "A combinar";
};

const atencao = (data: DadosMensagemMotoboy): string => {
  const candidatos = [
    data?.observacoesGerais,
    data?.observacaoTorre,
    data?.instrucoesOperacionaisOS,
    data?.observacoes,
    data?.observacao,
  ];
  const texto = candidatos.map((v) => String(v ?? "").trim()).find((v) => v.length > 0);
  return texto || "—";
};

// ---------- Auxiliares do Template 2 (Orientação de Execução) ----------
const primeiroNaoVazio = (...valores: unknown[]): string => {
  for (const v of valores) {
    const t = String(v ?? "").trim();
    if (t) return t;
  }
  return "—";
};

/** Endereço completo (com número) — usado na orientação privada ao motoboy. */
const enderecoCompleto = (e: PontoEnderecoMensagem): string => {
  const linha1 = [
    String(e?.logradouro || "").trim(),
    String(e?.numero || "").trim(),
    String(e?.complemento || "").trim(),
  ]
    .filter(Boolean)
    .join(", ");
  const linha2 = [String(e?.bairro || "").trim(), [e?.cidade, e?.estado].filter(Boolean).join("/")]
    .filter(Boolean)
    .join(", ");
  const partes = [linha1 || String(e?.endereco || "").trim(), linha2, cepFormatado(e)]
    .filter((p) => p && p !== "—");
  return partes.join(" - ") || "—";
};

const contatoPonto = (e: PontoEnderecoMensagem): string =>
  primeiroNaoVazio(
    e?.nomeContato,
    e?.nome_contato,
    e?.contato_nome,
    e?.contato,
    e?.contatoNome,
    e?.recebedor,
    e?.recebedorPrevisto,
    e?.nomeLocal,
  );

const telefonePonto = (e: PontoEnderecoMensagem): string =>
  primeiroNaoVazio(
    e?.telefoneContato,
    e?.telefone_contato,
    e?.contatoTelefone,
    e?.contato_telefone,
    e?.telefone,
  );

const materialPonto = (e: PontoEnderecoMensagem, data: DadosMensagemMotoboy): string =>
  primeiroNaoVazio(e?.material, e?.volumes, data?.volumes);

const instrucoesPonto = (e: PontoEnderecoMensagem): string =>
  primeiroNaoVazio(
    e?.instrucoes,
    e?.referencia,
    e?.observacoes,
    e?.observacaoPonto,
  );

// ============================================================
// TEMPLATE 1 — RESUMO DA ROTA (privacidade: sem número da porta)
// ============================================================
export const gerarMensagemWhatsAppMotoboy = (data: DadosMensagemMotoboy): string => {
  const origem = pontoOrigem(data);
  const destino = pontoDestino(data);
  const pontos = pontosOrdenados(data);
  const listaPontos = pontos.length > 0 ? pontos : [origem, destino];

  // Suporta múltiplas paradas: 1ª = RET e demais = ENT.
  const blocosPontos = listaPontos
    .map((ponto, idx) => {
      const retirada = idx === 0 || ehColeta(ponto);
      return [
        `${retirada ? "🟣" : "🟠"} *【 ${idx + 1} 】 ${retirada ? "RET" : "ENT"}* • ${ruaSemNumero(ponto)} - CEP: ${cepFormatado(ponto)}`,
        `⏰ ${janelaOuPrevisao(ponto, data)}`,
        `🗺️ ${linkMaps(ponto)}`,
        "",
      ];
    })
    .flat();

  const tempo = tempoEstimadoTexto(data);
  const previsaoPagamento = previsaoPagamentoTexto(data);
  return [
    "🟠 *CONEXÃO ⚡ EXPRESS* 🟣",
    `━━━━━━━━━━━━━━━━━${iconeVeiculo(data)}`,
    "",
    `*${bairroRota(origem)} ━➤ ${bairroRota(destino)}* | *${distanciaKm(data)} km*${tempo ? ` | ⏱️ *${tempo}*` : ""}`,
    "",
    ...blocosPontos,
    "━━━━━━━━━━━━━━━━━",
    `💰 R$ ${fmtValor(data?.custoPrestador)} | ${pagamentoTexto(data)}${previsaoPagamento ? ` | 📅 ${previsaoPagamento}` : ""}`,
    "",
    `⚠️ *ATENÇÃO:* ${atencao(data)}`,
  ].join("\n");
};

// ============================================================
// TEMPLATE 2 — ORIENTAÇÃO DE EXECUÇÃO (OS completa, privada ao motoboy)
// ============================================================
export const gerarMensagemOrientacaoExecucao = (data: DadosMensagemMotoboy): string => {
  const origem = pontoOrigem(data);
  const destino = pontoDestino(data);
  const numeroOS = primeiroNaoVazio(data?.numeroOS, data?.osNumero, data?.numero);
  const pontos = pontosOrdenados(data);
  const listaPontos = pontos.length > 0 ? pontos : [origem, destino];

  // Ponto no padrão Conexão Express: `🟣 *【 1 】 RET* • Endereço...`
  const blocoPonto = (
    emoji: string,
    rotulo: string,
    ponto: PontoEnderecoMensagem,
    verbo: string,
  ): string[] => [
    "━━━━━━━━━━━━━━━━━",
    `${emoji} *【 ${rotulo}* • ${enderecoCompleto(ponto)}`,
    `🗺️ ${linkMaps(ponto)}`,
    `⏰ *JANELA:* ${janelaOuPrevisao(ponto, data)}`,
    `👤 *PROCURAR:* ${contatoPonto(ponto)}`,
    `📞 *TELEFONE:* ${telefonePonto(ponto)}`,
    `📦 *${verbo}:* ${materialPonto(ponto, data)}`,
    `⚠️ *ATENÇÃO:* ${instrucoesPonto(ponto)}`,
    "",
  ];

  // Suporta múltiplas paradas: 1ª = RET e demais = ENT.
  const blocosPontos = listaPontos
    .map((ponto, idx) => {
      const retirada = idx === 0 || ehColeta(ponto);
      return blocoPonto(
        retirada ? "🟣" : "🟠",
        `${idx + 1} 】 ${retirada ? "RET" : "ENT"}`,
        ponto,
        retirada ? "RETIRAR" : "ENTREGAR",
      );
    })
    .flat();

  const tempo = tempoEstimadoTexto(data);
  const previsaoPagamento = previsaoPagamentoTexto(data);
  return [
    "🟠 *CONEXÃO ⚡ EXPRESS* 🟣",
    `📋 *ORIENTAÇÃO DE EXECUÇÃO* — OS nº ${numeroOS}`,
    `${iconeVeiculo(data)} *VEÍCULO:* ${primeiroNaoVazio(data?.veiculoTipo, data?.veiculo, data?.tipoVeiculo)} | 💰 *VALOR:* R$ ${fmtValor(data?.custoPrestador)} | 💳 *PAGAMENTO:* ${pagamentoTexto(data)}${previsaoPagamento ? ` | 📅 *PREVISÃO:* ${previsaoPagamento}` : ""}`,
    "",
    "Olá, Parceiro! Você foi selecionado para executar esta OS.",
    "",
    `*${bairroRota(origem)} ━➤ ${bairroRota(destino)}* | *${distanciaKm(data)} km*${tempo ? ` | ⏱️ *${tempo}*` : ""}`,
    "",
    ...blocosPontos,
    "━━━━━━━━━━━━━━━━━",
    "📸 *COMPROVAÇÃO*",
    "Enviar o comprovante de entrega pelo WhatsApp após a conclusão.",
    "",
    "🤝 *CONDUTA PROFISSIONAL*",
    "Seja sempre educado e cordial, utilize trajes adequados à operação e mantenha uma postura profissional. Em caso de dúvida, dificuldade, atraso ou ocorrência, entre em contato com a Conexão Express imediatamente.",
    "",
    `⚠️ *ATENÇÃO:* ${atencao(data)}`,
    "",
    "🟠 *CONEXÃO ⚡ EXPRESS* 🟣",
  ].join("\n");
};

// ============================================================
// WHATSAPP DO CLIENTE / DESTINATÁRIO — link de rastreio
// ============================================================
export const URL_BASE_RASTREIO = "https://tms.conexaoexpress.com.br/rastreio";

export const gerarMensagemWhatsAppClienteRastreio = (data: {
  numeroOS?: string | null;
  osId?: string | null;
  idOS?: string | null;
}): string => {
  const id = String(data?.numeroOS || data?.osId || data?.idOS || "").trim() || "—";
  return (
    `Olá! 📦 Sua encomenda pela *Conexão Express* está a caminho. ` +
    `Acompanhe o status em tempo real através do link: ${URL_BASE_RASTREIO}/${id}`
  );
};

// Compatibilidade — MODELO 1 (divulgação) aponta para o RESUMO DA ROTA.
export const gerarMensagemOSGrupo = (data: DadosMensagemMotoboy): string =>
  gerarMensagemWhatsAppMotoboy(data);

// ============================================================
// TEMPLATE LIMPO — OS (sem excesso de emojis, sem linhas vazias/"—")
// Exibe TODAS as paradas com: sequência, tipo, endereço completo (com
// complemento), contato, telefone, janela e a Observação da Parada.
// ============================================================
const textoLimpo = (valor: unknown): string => {
  const t = String(valor ?? "").trim();
  return t && t !== "—" && t !== "-" ? t : "";
};

const rotuloTipoParada = (tipo?: string): string => {
  const t = semAcento(tipo);
  if (t.includes("coleta") || t.includes("retirada") || t === "origem") return "COLETA";
  if (t.includes("devolu")) return "DEVOLUÇÃO";
  if (t.includes("retorno")) return "RETORNO";
  if (t.includes("apoio")) return "APOIO OPERACIONAL";
  if (t.includes("entrega") && t.includes("retirada")) return "ENTREGA E RETIRADA";
  if (t.includes("entrega") || t === "destino") return "ENTREGA";
  return "PARADA";
};

const enderecoParadaCompleto = (e: PontoEnderecoMensagem): string => {
  const logradouro = textoLimpo(e?.logradouro) ||
    textoLimpo(String(e?.endereco || "").split(",")[0]);
  const numero = textoLimpo(e?.numero);
  const complemento = textoLimpo(e?.complemento);
  const bairro = textoLimpo(e?.bairro);
  const cidadeUf = [textoLimpo(e?.cidade), textoLimpo(e?.estado)]
    .filter(Boolean)
    .join("/");
  const cep = textoLimpo(cepFormatado(e));

  const ruaNumero = [logradouro, numero].filter(Boolean).join(", ");
  return [ruaNumero, complemento, bairro, cidadeUf, cep]
    .filter(Boolean)
    .join(" - ");
};

export const gerarMensagemOSLimpa = (data: DadosMensagemMotoboy): string => {
  const numeroOS = textoLimpo(data?.numeroOS || data?.osNumero || data?.numero);
  const veiculo = textoLimpo(data?.veiculoTipo || data?.veiculo || data?.tipoVeiculo);
  const km = distanciaKm(data);
  const pontos = pontosOrdenados(data);

  const linhas: string[] = [];
  linhas.push(`CONEXÃO EXPRESS — OS${numeroOS ? ` nº ${numeroOS}` : ""}`);

  const linhaRecursos = [
    veiculo ? `Veículo: ${veiculo}` : "",
    `Valor: R$ ${fmtValor(data?.custoPrestador)}`,
    `Pagamento: ${formaPagamento(data)}`,
  ].filter(Boolean);
  if (linhaRecursos.length) linhas.push(linhaRecursos.join(" | "));

  if (km !== "—") linhas.push(`Distância total: ${km} km`);
  linhas.push("");

  if (pontos.length === 0) {
    const endereco = textoLimpo(data?.enderecos?.[0]?.endereco);
    if (endereco) linhas.push(`Endereço: ${endereco}`);
  } else {
    pontos.forEach((ponto, idx) => {
      linhas.push(`${idx + 1}) ${rotuloTipoParada(String(ponto?.tipo || ""))}`);

      const endereco = enderecoParadaCompleto(ponto);
      const contato = textoLimpo(contatoPonto(ponto));
      const telefone = textoLimpo(telefonePonto(ponto));
      const janelaTexto = textoLimpo(janela(ponto));
      const observacao = textoLimpo(instrucoesPonto(ponto));

      if (endereco) linhas.push(`Endereço: ${endereco}`);
      if (contato) linhas.push(`Contato: ${contato}`);
      if (telefone) linhas.push(`Telefone: ${telefone}`);
      if (janelaTexto) linhas.push(`Janela: ${janelaTexto}`);
      if (observacao) linhas.push(`Observação: ${observacao}`);
      linhas.push("");
    });
  }

  const observacaoGeral = textoLimpo(atencao(data));
  if (observacaoGeral) {
    linhas.push(`Observação Geral da OS: ${observacaoGeral}`);
  }

  return linhas.join("\n").replace(/\n{3,}/g, "\n\n").trim();
};

/** Alias para uso direto no formulário desktop. */
export const gerarMensagemWhatsAppOSLimpa = gerarMensagemOSLimpa;

export default gerarMensagemWhatsAppMotoboy;
