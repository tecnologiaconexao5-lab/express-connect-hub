import { supabase, supabaseAnonKey, supabaseUrl } from "@/lib/supabase";

const BUCKET_CERTIFICADOS = "certificados-fiscais";
const CNPJ_MATRIZ_NFSE = "31227975000180";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const EVENTO_CERTIFICADO_A1_ATUALIZADO = "certificado-a1-atualizado";

export interface EmitenteCertificadoA1 {
  id: string;
  razao_social: string | null;
  nome_fantasia: string | null;
  cnpj: string | null;
  ambiente_fiscal: string | null;
  padrao: boolean | null;
  metadata?: Record<string, unknown> | null;
}

export interface StatusCertificadoA1 {
  emitenteId: string | null;
  cnpj: string | null;
  razaoSocial: string | null;
  certificadoId: string | null;
  statusRegistro: string | null;
  nomeArquivo: string | null;
  storagePath: string | null;
  validadeFim: string | null;
  ativo: boolean;
  vencido: boolean;
  arquivoExiste: boolean;
  temSenha: boolean;
  valido: boolean;
  situacao: "ativo" | "vencido" | "sem_arquivo" | "sem_senha" | "ausente" | "sem_emitente";
  motivo: string | null;
}

export interface RespostaUploadCertificadoA1 {
  success?: boolean;
  message?: string;
  error?: string;
  detalhe?: string;
  certificado?: {
    id?: string;
    emitente_id?: string;
    nome_arquivo?: string;
    storage_path?: string;
    cnpj?: string;
    razao_social?: string;
    validade_fim?: string | null;
    validade?: string | null;
    status?: string;
    ativo?: boolean;
  };
}

export function somenteDigitosCertificado(valor?: string | null): string {
  return String(valor ?? "").replace(/\D/g, "");
}

export function formatarCnpjCertificado(valor?: string | null): string {
  const d = somenteDigitosCertificado(valor);
  if (d.length !== 14) return String(valor ?? "").trim() || "—";
  return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
}

function emitentePareceMatriz(emitente: EmitenteCertificadoA1): boolean {
  if (somenteDigitosCertificado(emitente.cnpj) === CNPJ_MATRIZ_NFSE) return true;
  if (emitente.padrao === true) return true;
  const razao = String(emitente.razao_social || emitente.nome_fantasia || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
  return razao.includes("CONEXAO TRANSPORTES");
}

export async function obterEmitenteMatrizFiscal(): Promise<EmitenteCertificadoA1 | null> {
  const selecionar = async (apenasAtivos: boolean) => {
    let query = supabase
      .from("configuracoes_fiscais")
      .select("id, razao_social, nome_fantasia, cnpj, ambiente_fiscal, padrao, metadata")
      .order("padrao", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(100);
    if (apenasAtivos) query = query.eq("ativo", true);
    const { data, error } = await query;
    if (error) throw error;
    const lista = (data || []) as unknown as EmitenteCertificadoA1[];
    return (
      lista.find((e) => somenteDigitosCertificado(e.cnpj) === CNPJ_MATRIZ_NFSE) ||
      lista.find((e) => e.padrao === true) ||
      lista.find((e) => emitentePareceMatriz(e)) ||
      lista[0] ||
      null
    );
  };

  try {
    const ativo = await selecionar(true);
    if (ativo) return ativo;
  } catch {
    // fallback abaixo
  }
  try {
    return await selecionar(false);
  } catch {
    return null;
  }
}

export async function obterEmitenteFiscalPorId(emitenteId: string): Promise<EmitenteCertificadoA1 | null> {
  if (!UUID_RE.test(emitenteId)) return null;
  const { data, error } = await supabase
    .from("configuracoes_fiscais")
    .select("id, razao_social, nome_fantasia, cnpj, ambiente_fiscal, padrao, metadata")
    .eq("id", emitenteId)
    .maybeSingle();
  if (error) return null;
  return (data as unknown as EmitenteCertificadoA1 | null) || null;
}

function fimDoDiaValidade(validade?: string | null): Date | null {
  if (!validade) return null;
  const texto = String(validade).trim();
  if (!texto) return null;
  const data = new Date(texto);
  if (Number.isNaN(data.getTime())) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) {
    data.setHours(23, 59, 59, 999);
  }
  return data;
}

async function verificarArquivoNoStorage(storagePath: string): Promise<boolean> {
  const caminho = String(storagePath || "").replace(/^certificados-fiscais\//, "").replace(/^\/+/, "").trim();
  if (!caminho) return false;
  const partes = caminho.split("/").filter(Boolean);
  const nomeArquivo = partes[partes.length - 1] || "";
  const pasta = partes.length > 1 ? partes.slice(0, -1).join("/") : "";

  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_CERTIFICADOS)
      .list(pasta, { limit: 100, search: nomeArquivo });
    if (!error && Array.isArray(data)) {
      if (data.some((item) => item.name === nomeArquivo)) return true;
      if (!pasta && data.some((item) => item.name === nomeArquivo)) return true;
    }
  } catch {
    // tenta URL assinada abaixo
  }

  try {
    const { data, error } = await supabase.storage
      .from(BUCKET_CERTIFICADOS)
      .createSignedUrl(caminho, 60);
    return !error && Boolean(data?.signedUrl);
  } catch {
    return false;
  }
}

export function certificadoVencido(validadeFim?: string | null): boolean {
  const fim = fimDoDiaValidade(validadeFim);
  if (!fim) return false;
  return fim.getTime() < Date.now();
}

export async function consultarStatusCertificadoA1(
  emitenteId?: string | null,
): Promise<StatusCertificadoA1> {
  const emitente = emitenteId
    ? await obterEmitenteFiscalPorId(emitenteId)
    : await obterEmitenteMatrizFiscal();

  if (!emitente) {
    return {
      emitenteId: emitenteId || null,
      cnpj: null,
      razaoSocial: null,
      certificadoId: null,
      statusRegistro: null,
      nomeArquivo: null,
      storagePath: null,
      validadeFim: null,
      ativo: false,
      vencido: false,
      arquivoExiste: false,
      temSenha: false,
      valido: false,
      situacao: "sem_emitente",
      motivo: "Emitente fiscal não encontrado em configuracoes_fiscais.",
    };
  }

  const { data: certs, error } = await supabase
    .from("certificados_fiscais")
    .select("*")
    .eq("emitente_id", emitente.id)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    return {
      emitenteId: emitente.id,
      cnpj: emitente.cnpj,
      razaoSocial: emitente.razao_social,
      certificadoId: null,
      statusRegistro: null,
      nomeArquivo: null,
      storagePath: null,
      validadeFim: null,
      ativo: false,
      vencido: false,
      arquivoExiste: false,
      temSenha: false,
      valido: false,
      situacao: "ausente",
      motivo: "Falha ao consultar certificados_fiscais: " + error.message,
    };
  }

  const lista = (certs || []) as Array<Record<string, unknown>>;
  const ativos = lista.filter((c) => c.ativo === true);
  const registro = ativos[0] || lista.find((c) => c.ativo !== false && Boolean(c.storage_path)) || null;

  if (!registro) {
    return {
      emitenteId: emitente.id,
      cnpj: emitente.cnpj,
      razaoSocial: emitente.razao_social,
      certificadoId: null,
      statusRegistro: null,
      nomeArquivo: null,
      storagePath: null,
      validadeFim: null,
      ativo: false,
      vencido: false,
      arquivoExiste: false,
      temSenha: false,
      valido: false,
      situacao: "ausente",
      motivo: "Nenhum registro ativo de certificado A1 em certificados_fiscais.",
    };
  }

  const metadata = (registro.metadata && typeof registro.metadata === "object"
    ? registro.metadata
    : {}) as Record<string, unknown>;
  const storagePath = String(registro.storage_path || "").trim() || null;
  const validadeFim = String(
    registro.validade_fim ||
      registro.validade ||
      metadata.validade_fim ||
      metadata.validade ||
      "",
  ).trim() || null;
  const senha = String(registro.senha_hash || registro.senha_criptografada || "").trim();
  const temSenha = senha.length > 0;
  const ativo = registro.ativo === true;
  const vencido = certificadoVencido(validadeFim);
  const arquivoExiste = storagePath ? await verificarArquivoNoStorage(storagePath) : false;

  let situacao: StatusCertificadoA1["situacao"] = "ativo";
  let motivo: string | null = null;
  if (!ativo) {
    situacao = "ausente";
    motivo = "O certificado não está marcado como ativo.";
  } else if (!storagePath || !arquivoExiste) {
    situacao = "sem_arquivo";
    motivo = "O arquivo do certificado A1 não foi encontrado no Storage.";
  } else if (!temSenha) {
    situacao = "sem_senha";
    motivo = "Certificado sem senha criptografada cadastrada.";
  } else if (vencido) {
    situacao = "vencido";
    motivo = "O certificado A1 está vencido.";
  }

  return {
    emitenteId: emitente.id,
    cnpj: String(registro.cnpj || emitente.cnpj || "") || null,
    razaoSocial: String(registro.razao_social || emitente.razao_social || "") || null,
    certificadoId: String(registro.id || "") || null,
    statusRegistro: String(registro.status || "") || null,
    nomeArquivo: String(registro.nome_arquivo || "") || null,
    storagePath,
    validadeFim,
    ativo,
    vencido,
    arquivoExiste,
    temSenha,
    valido: situacao === "ativo",
    situacao,
    motivo,
  };
}

export async function enviarCertificadoA1(input: {
  emitenteId: string;
  file: File;
  password: string;
}): Promise<RespostaUploadCertificadoA1> {
  const { emitenteId, file, password } = input;
  if (!emitenteId) throw new Error("Emitente matriz não encontrado. Cadastre o emitente na aba Emitente.");
  if (!file) throw new Error("Selecione o arquivo do certificado (.pfx ou .p12).");
  const nome = file.name.toLowerCase();
  if (!nome.endsWith(".pfx") && !nome.endsWith(".p12")) {
    throw new Error("Formato inválido. Envie um arquivo .pfx ou .p12.");
  }
  if (file.size <= 0) throw new Error("O arquivo selecionado está vazio.");
  if (file.size > 10 * 1024 * 1024) throw new Error("O arquivo excede o limite de 10 MB.");
  if (!password) throw new Error("Informe a senha do certificado.");

  const { data: sessao, error: sessaoError } = await supabase.auth.getSession();
  const token = sessao?.session?.access_token;
  if (sessaoError || !token) throw new Error("Sessão expirada. Faça login novamente.");

  const formData = new FormData();
  formData.append("file", file);
  formData.append("password", password);
  formData.append("emitente_id", emitenteId);

  let resposta: Response;
  try {
    resposta = await fetch(`${supabaseUrl}/functions/v1/nfse-upload-certificado`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: supabaseAnonKey,
      },
      body: formData,
    });
  } catch (err: unknown) {
    const detalhe = err instanceof Error ? err.message : String(err);
    throw new Error("Erro de rede ao enviar o certificado: " + detalhe);
  }

  const textoResposta = await resposta.text().catch(() => "");
  let json: RespostaUploadCertificadoA1 = {};
  if (textoResposta) {
    try {
      json = JSON.parse(textoResposta) as RespostaUploadCertificadoA1;
    } catch {
      json = { error: textoResposta.slice(0, 500) };
    }
  }

  if (!resposta.ok || !json.success) {
    const partes = [
      json.error || "Não foi possível enviar o certificado.",
      json.detalhe ? `(${json.detalhe})` : "",
    ].filter(Boolean);
    throw new Error(partes.join(" "));
  }

  return json;
}

export function notificarCertificadoA1Atualizado(): void {
  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent(EVENTO_CERTIFICADO_A1_ATUALIZADO));
    }
  } catch {
    // evento opcional
  }
}
