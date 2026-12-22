/**
 * Helpers puros do Protocolo de Entrega de Mercadorias (WhatsApp).
 * Sem I/O — usados pelo cadastro do cliente, pelo PDF, pelo envio e pelos testes.
 */

export type ModoProtocoloWhatsapp = "desativado" | "manual" | "automatico";

export const MODO_PROTOCOLO_PADRAO: ModoProtocoloWhatsapp = "manual";

export const MODO_PROTOCOLO_OPCOES: Array<{
  value: ModoProtocoloWhatsapp;
  label: string;
  descricao: string;
}> = [
  {
    value: "desativado",
    label: "Desativado",
    descricao: "Não envia automaticamente ao finalizar a OS. O envio manual continua disponível em OS & Comprovantes.",
  },
  {
    value: "manual",
    label: "Manual (oferecer envio)",
    descricao: "Ao finalizar a OS, oferece o envio do protocolo. Nada é disparado sem confirmação.",
  },
  {
    value: "automatico",
    label: "Automático ao finalizar OS",
    descricao: "Ao finalizar a OS, gera o PDF e envia o protocolo automaticamente pelo WhatsApp.",
  },
];

export const MENSAGEM_PROTOCOLO_PADRAO =
  "📦 CONEXÃO EXPRESS | PROTOCOLO DE ENTREGA\n\nOlá, {{cliente}}! 😊\n\nAgradecemos pela preferência e pela confiança em nossos serviços!\n\nSegue o protocolo referente à operação {{os}}, com entrega programada para {{data}}.\n\n📋 ACOMPANHAMENTO DA OPERAÇÃO:\n\n{{pontos}}\n\n🤝 A Conexão Express agradece a oportunidade de atendê-los e permanece à disposição para qualquer necessidade.\n\n🚚 Conexão Express\nAgilidade, compromisso e confiança em cada entrega!";

export const LEGENDAS_RAPIDAS_PROTOCOLO = [
  "Fachada / Portaria",
  "Pacote entregue com etiqueta",
  "Recebedor / Assinatura",
  "Comprovante",
] as const;

export function normalizarModoProtocolo(valor: unknown): ModoProtocoloWhatsapp {
  const v = String(valor ?? "").trim().toLowerCase();
  if (v === "desativado" || v === "automatico" || v === "manual") return v;
  return MODO_PROTOCOLO_PADRAO;
}

/** Normaliza para o padrão Evolution/WhatsApp: apenas dígitos com DDI 55. */
export function normalizarTelefoneWhatsApp(raw: unknown): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (!d) return "";
  d = d.replace(/^0+/, "");
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  if (d.length === 12 || d.length === 13) return d;
  return d;
}

export function telefoneWhatsAppValido(raw: unknown): boolean {
  const n = normalizarTelefoneWhatsApp(raw);
  return n.startsWith("55") && (n.length === 12 || n.length === 13);
}

/** Valida o valor digitado no cadastro do cliente (aceita DDD + número ou +55). */
export function validarNumeroProtocoloDigitado(raw: string | null | undefined): {
  valido: boolean;
  normalizado: string;
  erro?: string;
} {
  const texto = String(raw ?? "").trim();
  if (!texto) return { valido: true, normalizado: "" };
  const digitos = texto.replace(/\D/g, "");
  if (digitos.length < 10) {
    return { valido: false, normalizado: "", erro: "Informe DDD + número (ex.: 11999998888 ou +55 11 99999-8888)." };
  }
  const normalizado = normalizarTelefoneWhatsApp(texto);
  if (!telefoneWhatsAppValido(normalizado)) {
    return { valido: false, normalizado: "", erro: "Número de WhatsApp inválido. Use DDD + número ou +55." };
  }
  return { valido: true, normalizado };
}

export function formatarTelefoneWhatsApp(raw: unknown): string {
  const n = normalizarTelefoneWhatsApp(raw);
  if (!n) return "—";
  const semDdi = n.startsWith("55") ? n.slice(2) : n;
  if (semDdi.length === 11) {
    return `+55 (${semDdi.slice(0, 2)}) ${semDdi.slice(2, 7)}-${semDdi.slice(7)}`;
  }
  if (semDdi.length === 10) {
    return `+55 (${semDdi.slice(0, 2)}) ${semDdi.slice(2, 6)}-${semDdi.slice(6)}`;
  }
  return n;
}

export interface ClienteTelefoneProtocolo {
  protocoloWhatsappNumero?: string | null;
  whatsapp?: string | null;
  telefone?: string | null;
}

/** Número configurado no Protocolo tem prioridade; senão WhatsApp/telefone do cliente. */
export function resolverTelefoneProtocolo(cliente?: ClienteTelefoneProtocolo | null): string {
  if (!cliente) return "";
  const candidatos = [
    cliente.protocoloWhatsappNumero,
    cliente.whatsapp,
    cliente.telefone,
  ];
  for (const c of candidatos) {
    const n = normalizarTelefoneWhatsApp(c);
    if (telefoneWhatsAppValido(n)) return n;
  }
  const bruto = candidatos.find((c) => String(c ?? "").trim());
  return bruto ? normalizarTelefoneWhatsApp(bruto) : "";
}

export interface VariaveisMensagemProtocolo {
  cliente?: string | null;
  os?: string | null;
  data?: string | null;
  pontos?: string | null;
}

export function renderizarMensagemProtocolo(
  template: string | null | undefined,
  vars: VariaveisMensagemProtocolo,
): string {
  const base = String(template || "").trim() || MENSAGEM_PROTOCOLO_PADRAO;
  const mapa: Record<string, string> = {
    cliente: String(vars.cliente || "Cliente").trim() || "Cliente",
    os: String(vars.os || "OS").trim() || "OS",
    data: String(vars.data || "").trim() || dataHoraLegivel(new Date().toISOString()),
    pontos: String(vars.pontos || "").trim() || "Protocolo com comprovação fotográfica.",
  };
  return base.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, chave: string) => {
    const k = chave.toLowerCase();
    return k in mapa ? mapa[k] : m;
  });
}

export interface PontoResumoProtocolo {
  sequencia: number;
  rotulo: string;
  tipo?: string | null;
  statusConcluido?: boolean;
  statusLabel?: string | null;
  recebedor?: string | null;
  enderecoCompleto?: string | null;
}

function normalizarTextoStatus(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function classificarStatusPontoProtocolo(p: PontoResumoProtocolo): {
  icone: string;
  texto: string;
  concluida: boolean;
} {
  const label = normalizarTextoStatus(p.statusLabel);
  if (/ocorr|insucesso|devolu|recus|nao[\s_-]*entreg|falha|problema|extravi/.test(label)) {
    return { icone: "⚠️", texto: "Ocorrência", concluida: false };
  }
  if (p.statusConcluido || /conclu|entreg|finaliz/.test(label)) {
    return { icone: "✅", texto: "Concluída", concluida: true };
  }
  if (/andamento|em[\s_-]*rota|rota|saiu|chegou|carregando|coletando|desloc/.test(label)) {
    return { icone: "🚚", texto: "Em andamento", concluida: false };
  }
  return { icone: "⏳", texto: "Pendente", concluida: false };
}

export function montarResumoPontosTexto(pontos: PontoResumoProtocolo[]): string {
  if (!pontos || pontos.length === 0) return "Sem pontos informados.";
  return pontos
    .map((p) => {
      const numero = String(p.sequencia).padStart(2, "0");
      const rotulo = String(p.rotulo || p.tipo || "Ponto").trim();
      const status = classificarStatusPontoProtocolo(p);
      const recebedor = status.concluida ? String(p.recebedor || "").trim() : "";
      const sufixoRecebedor = recebedor ? ` (Receb.: ${recebedor})` : "";
      return `🔹 Ponto ${numero} – ${rotulo}: ${status.icone} ${status.texto}${sufixoRecebedor}`;
    })
    .join("\n");
}

export type StatusProtocoloEntrega =
  | "Entregas Concluídas (Comprovadas)"
  | "Entrega Parcial"
  | "Em andamento";

export function resolverStatusProtocolo(
  pontos: Array<{ statusConcluido?: boolean; tipo?: string | null }>,
): StatusProtocoloEntrega {
  const entregas = (pontos || []).filter((p) => {
    const tipo = String(p.tipo || "").toLowerCase();
    return !/coleta|retirada|origem/.test(tipo);
  });
  const base = entregas.length > 0 ? entregas : (pontos || []);
  if (base.length === 0) return "Em andamento";
  const concluidos = base.filter((p) => p.statusConcluido).length;
  if (concluidos === 0) return "Em andamento";
  if (concluidos === base.length) return "Entregas Concluídas (Comprovadas)";
  return "Entrega Parcial";
}

export type AcaoProtocoloPosFinalizacao =
  | "desativado"
  | "oferecer_manual"
  | "enviar_automatico"
  | "nao_enviar_sem_foto"
  | "erro_telefone";

export function decidirAcaoProtocoloPosFinalizacao(input: {
  modo: ModoProtocoloWhatsapp | string | null | undefined;
  telefone: string | null | undefined;
  temFoto: boolean;
  exigirFoto: boolean;
}): AcaoProtocoloPosFinalizacao {
  const modo = normalizarModoProtocolo(input.modo);
  if (modo === "desativado") return "desativado";
  if (modo === "manual") return "oferecer_manual";
  if (input.exigirFoto && !input.temFoto) return "nao_enviar_sem_foto";
  if (!telefoneWhatsAppValido(input.telefone)) return "erro_telefone";
  return "enviar_automatico";
}

export interface RespostaEnvioWhatsApp {
  ok?: boolean;
  status?: string;
  motivo?: string;
  message_id?: string | null;
  erro?: string;
  instancia?: string | null;
  status_http?: number | null;
  detalhe?: string | null;
}

/** Só considera "enviado" quando a Edge confirma ok=true E status="enviado". */
export function interpretarRespostaEnvioWhatsApp(resposta: RespostaEnvioWhatsApp | null | undefined): {
  status: "enviado" | "erro";
  motivo?: string;
  messageId?: string | null;
} {
  if (!resposta || resposta.ok !== true || resposta.status !== "enviado") {
    const motivo =
      resposta?.motivo ||
      resposta?.erro ||
      (resposta?.ok === true ? "Resposta sem confirmação de envio." : "Falha no envio do protocolo.");
    return { status: "erro", motivo };
  }
  return { status: "enviado", messageId: resposta.message_id ?? null };
}

export function numeroSeguroProtocolo(valor?: string | null): string {
  return String(valor || "OS").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 60);
}

/**
 * Evita o texto duplicado "OS OS-..." quando o número já vem prefixado
 * (ex.: OS-202612-1214). Retorna o número intacto com prefixo único.
 */
export function rotuloNumeroOS(numero?: string | null, fallback = "OS"): string {
  const n = String(numero ?? "").trim();
  if (!n || n === "—") return fallback;
  return /^os[\s\-_/]/i.test(n) ? n : `OS ${n}`;
}

/** Remove um eventual prefixo "OS-"/"OS " do número (para nomes de arquivo). */
export function numeroOSLimpo(numero?: string | null): string {
  return String(numero ?? "").trim().replace(/^os[\s\-_/]+/i, "");
}

export function dataHoraLegivel(valor?: string | null): string {
  if (!valor) return "—";
  const raw = String(valor).trim();
  const m = raw.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  const temFuso = /(Z|[+-]\d{2}:?\d{2})$/i.test(raw);
  if (m && !temFuso) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return "—";
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "";
  return `${get("day")}/${get("month")}/${get("year")} ${get("hour")}:${get("minute")}`;
}

export function dataBRDe(valor?: string | null): string {
  const legivel = dataHoraLegivel(valor);
  return legivel === "—" ? "—" : legivel.slice(0, 10);
}
