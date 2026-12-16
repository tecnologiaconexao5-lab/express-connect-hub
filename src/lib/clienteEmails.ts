// ============================================================================
// clienteEmails.ts
//
// Contatos adicionais do cliente (Para / CC) e resolução automática de
// destinatários para os envios de e-mail do TMS (fiscal, operacional,
// comercial ou todos).
// ============================================================================

export type ContextoEmailCliente = "fiscal" | "operacional" | "comercial" | "todos";
export type TipoDestinatarioContato = "para" | "cc";
export type NotificacaoContato = "faturamento" | "operacional" | "comercial";

export interface ContatoAdicionalCliente {
  id?: string;
  nome?: string;
  setor?: string;
  email?: string;
  telefone?: string;
  tipo?: TipoDestinatarioContato;
  notificacoes?: string[];
}

export const SETORES_CONTATO_CLIENTE: Array<{ value: string; label: string }> = [
  { value: "Operacional", label: "Operacional" },
  { value: "Financeiro / Faturamento", label: "Financeiro / Faturamento" },
  { value: "Comercial", label: "Comercial" },
  { value: "Expedição / Logística", label: "Expedição / Logística" },
  { value: "Fiscal / NFS-e", label: "Fiscal / NFS-e" },
  { value: "Diretoria", label: "Diretoria" },
  { value: "Outro", label: "Outro" },
];

export const NOTIFICACOES_CONTATO_CLIENTE: Array<{ value: NotificacaoContato; label: string }> = [
  { value: "faturamento", label: "Faturamento / NFS-e" },
  { value: "operacional", label: "Operacional / Rastreio" },
  { value: "comercial", label: "Comercial / Cotações" },
];

export const TIPOS_DESTINATARIO_CONTATO_CLIENTE: Array<{ value: TipoDestinatarioContato; label: string }> = [
  { value: "para", label: "Principal (Para)" },
  { value: "cc", label: "Em Cópia (CC)" },
];

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const EMAIL_EXTRACT_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

function texto(v: unknown): string {
  return v === null || v === undefined ? "" : String(v).trim();
}

export function emailValido(email: unknown): boolean {
  const valor = texto(email);
  return Boolean(valor) && EMAIL_REGEX.test(valor);
}

export function normalizarEmail(email: unknown): string {
  return texto(email).replace(/^mailto:/i, "").trim();
}

export function extrairEmailsDeTexto(valor: unknown): string[] {
  const bruto = texto(valor);
  if (!bruto) return [];
  const encontrados = bruto.match(EMAIL_EXTRACT_REGEX) || [];
  const vistos = new Set<string>();
  const resultado: string[] = [];
  for (const item of encontrados) {
    const normalizado = normalizarEmail(item).toLowerCase();
    if (!normalizado || vistos.has(normalizado) || !emailValido(normalizado)) continue;
    vistos.add(normalizado);
    resultado.push(normalizado);
  }
  return resultado;
}

function normalizarNotificacoes(valor: unknown): string[] {
  let lista: unknown[] = [];
  if (Array.isArray(valor)) lista = valor;
  else if (typeof valor === "string" && valor.trim()) {
    const bruto = valor.trim();
    if (bruto.startsWith("[")) {
      try {
        const parsed = JSON.parse(bruto);
        lista = Array.isArray(parsed) ? parsed : [valor];
      } catch {
        lista = bruto.split(/[,;]+/);
      }
    } else {
      lista = bruto.split(/[,;]+/);
    }
  }
  return lista
    .map((item) => {
      const v = texto(item).toLowerCase();
      if (!v) return "";
      if (v.includes("faturamento") || v.includes("fiscal") || v.includes("nfs")) return "faturamento";
      if (v.includes("operacional") || v.includes("rastreio")) return "operacional";
      if (v.includes("comercial") || v.includes("cota")) return "comercial";
      return v;
    })
    .filter(Boolean);
}

function normalizarTipoDestinatario(valor: unknown): TipoDestinatarioContato {
  const v = texto(valor).toLowerCase();
  if (v === "cc" || v.includes("copia") || v.includes("cópia") || v.includes("copy")) return "cc";
  return "para";
}

export function normalizarContatosAdicionais(valor: unknown): ContatoAdicionalCliente[] {
  let bruto = valor;
  if (typeof bruto === "string") {
    const txt = bruto.trim();
    if (!txt) return [];
    try {
      bruto = JSON.parse(txt);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(bruto)) return [];
  return bruto
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const row = item as Record<string, unknown>;
      return {
        id: texto(row.id) || undefined,
        nome: texto(row.nome ?? row.nome_responsavel ?? row.nomeResponsavel),
        setor: texto(row.setor ?? row.area ?? row.setor_area),
        email: normalizarEmail(row.email ?? row.e_mail),
        telefone: texto(row.telefone ?? row.whatsapp ?? row.telefone_whatsapp),
        tipo: normalizarTipoDestinatario(row.tipo ?? row.tipo_destinatario ?? row.tipoDestinatario),
        notificacoes: normalizarNotificacoes(row.notificacoes ?? row.notificacoes_recebe ?? row.recebe_notificacoes),
      };
    })
    .filter((c) => c.nome || c.email || c.setor || c.telefone);
}

function contatoRecebeContexto(contato: ContatoAdicionalCliente, contexto: ContextoEmailCliente): boolean {
  if (contexto === "todos") return true;
  const notificacoes = normalizarNotificacoes(contato.notificacoes);
  if (notificacoes.length === 0) return true;
  const alvo = contexto === "fiscal" ? "faturamento" : contexto;
  return notificacoes.includes(alvo);
}

export interface DestinatariosClienteResolvidos {
  para: string[];
  cc: string[];
  todos: string[];
}

function adicionarUnico(lista: string[], email: string | null | undefined): void {
  const normalizado = normalizarEmail(email);
  if (!emailValido(normalizado)) return;
  const chave = normalizado.toLowerCase();
  if (lista.some((e) => e.toLowerCase() === chave)) return;
  lista.push(normalizado);
}

/**
 * Combina o E-mail Corporativo com os contatos adicionais marcados como
 * Principal (Para) e Em Cópia (CC), respeitando o contexto informado.
 */
export function resolverDestinatariosCliente(
  cliente: unknown,
  contexto: ContextoEmailCliente = "todos",
): DestinatariosClienteResolvidos {
  const obj = (cliente && typeof cliente === "object" ? cliente : {}) as Record<string, unknown>;
  const metadata = (obj.metadata && typeof obj.metadata === "object"
    ? obj.metadata
    : {}) as Record<string, unknown>;

  const contatos = normalizarContatosAdicionais(
    obj.contatosAdicionais ??
      obj.contatos_adicionais ??
      metadata.contatos_adicionais ??
      metadata.contatosAdicionais,
  );

  const para: string[] = [];
  const cc: string[] = [];

  const emailCorporativo = normalizarEmail(
    obj.email ?? obj.email_corporativo ?? obj.emailCorporativo ?? metadata.email,
  );
  adicionarUnico(para, emailCorporativo);

  for (const contato of contatos) {
    if (!contatoRecebeContexto(contato, contexto)) continue;
    const email = normalizarEmail(contato.email);
    if (!emailValido(email)) continue;
    if (normalizarTipoDestinatario(contato.tipo) === "cc") {
      adicionarUnico(cc, email);
    } else {
      adicionarUnico(para, email);
    }
  }

  const paraChaves = new Set(para.map((e) => e.toLowerCase()));
  const ccFinal = cc.filter((e) => !paraChaves.has(e.toLowerCase()));
  const todos = [...para];
  for (const email of ccFinal) {
    if (!todos.some((e) => e.toLowerCase() === email.toLowerCase())) todos.push(email);
  }

  return { para, cc: ccFinal, todos };
}

export function juntarEmails(lista: string[]): string {
  return (lista || []).filter(Boolean).join(", ");
}

export function separarEmails(textoEmails: unknown): string[] {
  const bruto = texto(textoEmails);
  if (!bruto) return [];
  const partes = bruto.split(/[,;]+/).map((p) => normalizarEmail(p)).filter(Boolean);
  const vistos = new Set<string>();
  const resultado: string[] = [];
  for (const email of partes) {
    const chave = email.toLowerCase();
    if (vistos.has(chave)) continue;
    if (!emailValido(email)) continue;
    vistos.add(chave);
    resultado.push(email);
  }
  return resultado;
}
