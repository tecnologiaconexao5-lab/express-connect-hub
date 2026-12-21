// ============================================================
// MAPEADORES CENTRALIZADOS FRONTEND â†” SUPABASE
// ============================================================
// REGRA: Frontend usa camelCase, Banco usa snake_case
// NUNCA enviar form bruto diretamente para insert/update
// ============================================================

// TMS-ORC-PDF-01 — total efetivo do orçamento (regra canônica, fonte única).
import { resolverValorFinal } from "../components/comercial/orcamentoCalculo";
import { agoraSaoPauloISO, hojeISO } from "./formatDates";
import {
  codigoDeCondicaoRepasse,
  obterOpcaoCondicaoPagamento,
} from "./condicaoPagamentoPrestador";
import {
  emailValido,
  normalizarContatosAdicionais,
  separarEmails,
  type ContatoAdicionalCliente,
} from "./clienteEmails";

// ---------------- UTILITÁRIOS ----------------
const safeString = (value: unknown, defaultValue = ""): string => {
  if (value === undefined || value === null) return defaultValue;
  return String(value);
};

const safeNumber = (value: unknown, defaultValue = 0): number => {
  if (value === undefined || value === null) return defaultValue;
  const num = Number(value);
  return isNaN(num) ? defaultValue : num;
};

const safeBoolean = (value: unknown): boolean => {
  if (value === undefined || value === null) return false;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") return value === "true" || value === "1";
  return Boolean(value);
};

const safeArray = <T>(value: unknown): T[] => {
  if (!value) return [];
  return Array.isArray(value) ? value : [];
};

const safeJsonParse = <T>(value: unknown, fallback: T): T => {
  if (!value) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return fallback as T;
};

const safeDate = (value: unknown): string | null => {
  if (value === undefined || value === null) return null;
  const str = String(value).trim();
  return str || null;
};

// ---------------- PRESTADORES ----------------

export interface PrestadorForm {
  id?: string;
  foto?: string;
  nomeCompleto?: string;
  nomeFantasia?: string;
  cpfCnpj?: string;
  rgIe?: string;
  dataNascimento?: string;
  telefone?: string;
  whatsapp?: string;
  email?: string;
  tipoParceiro?: string;
  status?: string;
  liberadoApp?: boolean;
  authUserId?: string;
  acessoEmail?: string;
  acessoSenhaDefinidaEm?: string | null;
  acessoSenhaTipo?: string | null;
  acessoSenhaDefinidaPor?: string | null;
  osAvulsa?: boolean;
  programacaoDedicada?: boolean;
  roteiroEcommerce?: boolean;
  categoriaVeiculo?: string;
  placa?: string;
  endereco?: {
    cep?: string;
    rua?: string;
    numero?: string;
    complemento?: string;
    bairro?: string;
    cidade?: string;
    estado?: string;
  };
  regiaoPrincipal?: string;
  regioesSecundarias?: string[];
  origemCadastro?: string;
  indicacao?: string;
  disponibilidade?: string;
  turnosPreferenciais?: string;
  restricoesOperacionais?: string;
  aceitaRefrigerada?: boolean;
  aceitaUrbana?: boolean;
  aceitaDedicada?: boolean;
  aceitaEsporadica?: boolean;
  banco?: string;
  agencia?: string;
  conta?: string;
  digito?: string;
  tipoConta?: string;
  favorecido?: string;
  cpfCnpjFavorecido?: string;
  chavePix?: string;
  tipoChavePix?: string;
  valorDiaria?: number;
  valorKm?: number;
  valorSaida?: number;
  fixoMensal?: number;
  valorAjudante?: number;
  valorEspera?: number;
  valorReentrega?: number;
  valorDevolucao?: number;
  periodicidadePagamento?: string;
  prazoPagamento?: string;
  formaPreferencialPagamento?: string;
  contaContabil?: string;
  centroCusto?: string;
  retencoes?: string;
  conferenciManual?: boolean;
  franquiaKm?: number;
  observacoesFinanceiras?: string;
  /** Número da CNH (campo exibido na Identificação; RNTRC foi substituído). */
  cnh?: string;
  rntrc?: string;
  antt?: string;
  scoreInterno?: number;
  avaliacaoOperacional?: string;
  qtdOperacoes?: number;
  indiceAceite?: number;
  indiceComparecimento?: number;
  indiceEntregaNoPrazo?: number;
  dataCadastro?: string;
  dataAprovacao?: string;
  ultimaAtualizacao?: string;
  ultimoUsuario?: string;
  observacoesTorre?: string;
  torreControle?: {
    ocorrenciasGraves: number;
    sinistro: number;
    extravio: number;
    desobediencia: number;
    atrasos: number;
    elogios: number;
    observacoes: string;
  };
  permissoes?: {
    podeVerOS?: boolean;
    podeAceitarServico?: boolean;
    podeVerValores?: boolean;
    podeVerHistorico?: boolean;
    podeEnviarDocumentos?: boolean;
    podeAtualizarCadastro?: boolean;
    podeReceberNotificacoes?: boolean;
  };
  metadata?: Record<string, unknown>;
}

export interface PrestadorRow {
  id: string;
  foto?: string;
  nome_completo?: string;
  nome_fantasia?: string;
  cpf_cnpj?: string;
  rg?: string;
  rg_ie?: string;
  data_nascimento?: string;
  telefone?: string;
  whatsapp?: string;
  email?: string;
  tipo_parceiro?: string;
  status?: string;
  liberado_app?: boolean;
  auth_user_id?: string | null;
  acesso_email?: string | null;
  acesso_senha_definida_em?: string | null;
  acesso_senha_tipo?: string | null;
  acesso_senha_definida_por?: string | null;
  os_avulsa?: boolean;
  programacao_dedicada?: boolean;
  roteiro_ecommerce?: boolean;
  categoria_veiculo?: string | null;
  placa?: string | null;
  endereco?: string;
  regiao_principal?: string;
  regioes_secundarias?: string[];
  origem_cadastro?: string;
  indicacao?: string;
  disponibilidade?: string;
  disponibilidade_padrao?: string;
  turnos_preferenciais?: string;
  restricoes_operacionais?: string;
  aceita_refrigerada?: boolean;
  aceita_urbana?: boolean;
  aceita_dedicada?: boolean;
  aceita_esporadica?: boolean;
  banco?: string;
  agencia?: string;
  conta?: string;
  digito?: string;
  tipo_conta?: string;
  favorecido?: string;
  cpf_cnpj_favorecido?: string;
  chave_pix?: string;
  tipo_chave_pix?: string;
  valor_diaria?: number;
  valor_km?: number;
  valor_saida?: number;
  fixo_mensal?: number;
  valor_ajudante?: number;
  valor_espera?: number;
  valor_reentrega?: number;
  valor_devolucao?: number;
  periodicidade_pagamento?: string;
  prazo_pagamento?: string;
  forma_preferencial_pagamento?: string;
  conta_contabil?: string;
  centro_custo?: string;
  retencoes?: string;
  conferencia_manual?: boolean;
  franquia_km?: number;
  observacoes_financeiras?: string;
  cnh?: string;
  rntrc?: string;
  antt?: string;
  score_interno?: number;
  avaliacao_operacional?: string;
  qtd_operacoes?: number;
  indice_aceite?: number;
  indice_comparecimento?: number;
  indice_entrega_prazo?: number;
  veiculos?: string;
  documentos?: string;
  data_cadastro?: string;
  data_aprovacao?: string;
  ultima_atualizacao?: string;
  ultimo_usuario?: string;
  observacoes_torre?: string;
  created_at?: string;
  updated_at?: string;
  metadata?: Record<string, unknown>;
}

// Colunas reais da tabela prestadores no banco:
const PRESTADOR_ALLOWLIST: string[] = [
  // Identificação
  'id', 'nome_completo', 'cpf_cnpj', 'nome_fantasia', 'rg', 'rg_ie', 'data_nascimento',
  // Contato
  'telefone', 'whatsapp', 'email',
  // Dados operacionais
  'tipo_parceiro', 'status', 'liberado_app', 'regiao_principal', 'regioes_secundarias',
  // Vínculo do App + modalidades liberadas
  'auth_user_id', 'os_avulsa', 'programacao_dedicada', 'roteiro_ecommerce',
  'categoria_veiculo', 'placa',
  // Endereço
  'endereco', 'origem_cadastro', 'indicacao', 'disponibilidade',
  'turnos_preferenciais', 'restricoes_operacionais',
  // Tipos de operação aceitos
  'aceita_refrigerada', 'aceita_urbana', 'aceita_dedicada', 'aceita_esporadica',
  // Contato emergência
  'contatos_emergencia',
  // Veículos (JSON)
  'veiculos',
  // Documentos (JSON)
  'documentos',
  // Dados bancários
  'banco', 'agencia', 'conta', 'digito', 'tipo_conta',
  'favorecido', 'cpf_cnpj_favorecido', 'chave_pix', 'tipo_chave_pix',
  // Valores financeiros
  'valor_diaria', 'valor_km', 'valor_saida', 'fixo_mensal',
  'valor_ajudante', 'valor_espera', 'valor_reentrega', 'valor_devolucao',
  // Pagamento
  'periodicidade_pagamento', 'prazo_pagamento', 'forma_preferencial_pagamento',
  'conta_contabil', 'centro_custo', 'retencoes',
  // Controle
  'conferencia_manual', 'franquia_km', 'observacoes_financeiras',
  'cnh', 'rntrc', 'antt',
  // Histórico (JSON)
  'historico_ocorrencias', 'historico_bloqueios', 'historico_alteracoes',
  // Qualidade
  'score_interno', 'avaliacao_operacional', 'qtd_operacoes',
  'indice_aceite', 'indice_comparecimento', 'indice_entrega_prazo',
  // Controle Torre
  'observacoes_torre',
  // Datas
  'data_cadastro', 'data_aprovacao', 'ultima_atualizacao', 'ultimo_usuario',
  // Timestamps
  'created_at', 'updated_at', 'metadata',
  // Foto
  'foto'
];

export const sanitizePrestadorPayload = (payload: Record<string, unknown>): Record<string, unknown> => {
  const sanitized: Record<string, unknown> = {};
  for (const key of Object.keys(payload)) {
    if (PRESTADOR_ALLOWLIST.includes(key)) {
      sanitized[key] = payload[key];
    } else {
      console.warn('[PRESTADOR REMOVIDO DO PAYLOAD] campo inexistente: ' + key);
    }
  }
  return sanitized;
};

export const toPrestadorInsert = (form: Partial<PrestadorForm>): Record<string, unknown> => {
  const has = (v: unknown) => v !== undefined && v !== null && v !== '';
  const raw: Record<string, unknown> = {};
  
  if (has(form.nomeCompleto)) raw.nome_completo = String(form.nomeCompleto);
  if (has(form.nomeFantasia)) raw.nome_fantasia = String(form.nomeFantasia);
  if (has(form.cpfCnpj)) raw.cpf_cnpj = String(form.cpfCnpj);
  if (has(form.rgIe)) { raw.rg_ie = String(form.rgIe); raw.rg = String(form.rgIe); }
  if (has(form.dataNascimento)) raw.data_nascimento = String(form.dataNascimento);
  if (has(form.telefone)) raw.telefone = String(form.telefone);
  if (has(form.whatsapp)) raw.whatsapp = String(form.whatsapp);
  if (has(form.email)) raw.email = String(form.email);
  
  if (has(form.tipoParceiro)) raw.tipo_parceiro = String(form.tipoParceiro);
  if (has(form.status)) raw.status = String(form.status);
  if (form.liberadoApp !== undefined) raw.liberado_app = Boolean(form.liberadoApp);
  if (form.osAvulsa !== undefined) raw.os_avulsa = Boolean(form.osAvulsa);
  if (form.programacaoDedicada !== undefined) raw.programacao_dedicada = Boolean(form.programacaoDedicada);
  if (form.roteiroEcommerce !== undefined) raw.roteiro_ecommerce = Boolean(form.roteiroEcommerce);
  if (has(form.categoriaVeiculo)) raw.categoria_veiculo = String(form.categoriaVeiculo);
  if (has(form.placa)) raw.placa = String(form.placa);
  if (has(form.scoreInterno)) raw.score_interno = Number(form.scoreInterno);
  
  if (has(form.regiaoPrincipal)) raw.regiao_principal = String(form.regiaoPrincipal);
  if (has(form.regioesSecundarias) && form.regioesSecundarias?.length) raw.regioes_secundarias = form.regioesSecundarias;
  if (has(form.origemCadastro)) raw.origem_cadastro = String(form.origemCadastro);
  if (has(form.indicacao)) raw.indicacao = String(form.indicacao);
  if (has(form.disponibilidade)) raw.disponibilidade = String(form.disponibilidade);
  if (has(form.turnosPreferenciais)) raw.turnos_preferenciais = String(form.turnosPreferenciais);
  if (has(form.restricoesOperacionais)) raw.restricoes_operacionais = String(form.restricoesOperacionais);
  
  if (has(form.endereco)) raw.endereco = form.endereco;
  
  if (form.aceitaRefrigerada !== undefined) raw.aceita_refrigerada = form.aceitaRefrigerada;
  if (form.aceitaUrbana !== undefined) raw.aceita_urbana = form.aceitaUrbana;
  if (form.aceitaDedicada !== undefined) raw.aceita_dedicada = form.aceitaDedicada;
  if (form.aceitaEsporadica !== undefined) raw.aceita_esporadica = form.aceitaEsporadica;
  
  // Dados bancários
  if (has(form.banco)) raw.banco = String(form.banco);
  if (has(form.agencia)) raw.agencia = String(form.agencia);
  if (has(form.conta)) raw.conta = String(form.conta);
  if (has(form.digito)) raw.digito = String(form.digito);
  if (has(form.tipoConta)) raw.tipo_conta = String(form.tipoConta);
  if (has(form.favorecido)) raw.favorecido = String(form.favorecido);
  if (has(form.cpfCnpjFavorecido)) raw.cpf_cnpj_favorecido = String(form.cpfCnpjFavorecido);
  if (has(form.chavePix)) raw.chave_pix = String(form.chavePix);
  if (has(form.tipoChavePix)) raw.tipo_chave_pix = String(form.tipoChavePix);
  
  // Valores financeiros
  if (has(form.valorDiaria)) raw.valor_diaria = Number(form.valorDiaria);
  if (has(form.valorKm)) raw.valor_km = Number(form.valorKm);
  if (has(form.valorSaida)) raw.valor_saida = Number(form.valorSaida);
  if (has(form.fixoMensal)) raw.fixo_mensal = Number(form.fixoMensal);
  if (has(form.valorAjudante)) raw.valor_ajudante = Number(form.valorAjudante);
  if (has(form.valorEspera)) raw.valor_espera = Number(form.valorEspera);
  if (has(form.valorReentrega)) raw.valor_reentrega = Number(form.valorReentrega);
  if (has(form.valorDevolucao)) raw.valor_devolucao = Number(form.valorDevolucao);
  
  // Pagamento
  if (has(form.periodicidadePagamento)) raw.periodicidade_pagamento = String(form.periodicidadePagamento);
  if (has(form.prazoPagamento)) raw.prazo_pagamento = String(form.prazoPagamento);
  if (has(form.formaPreferencialPagamento)) raw.forma_preferencial_pagamento = String(form.formaPreferencialPagamento);
  if (has(form.contaContabil)) raw.conta_contabil = String(form.contaContabil);
  if (has(form.centroCusto)) raw.centro_custo = String(form.centroCusto);
  if (has(form.retencoes)) raw.retencoes = String(form.retencoes);
  if (form.conferenciManual !== undefined) raw.conferencia_manual = form.conferenciManual;
  if (has(form.franquiaKm)) raw.franquia_km = Number(form.franquiaKm);
  if (has(form.observacoesFinanceiras)) raw.observacoes_financeiras = String(form.observacoesFinanceiras);
  if (has(form.cnh)) raw.cnh = String(form.cnh);
  if (has(form.rntrc)) raw.rntrc = String(form.rntrc);
  if (has(form.antt)) raw.antt = String(form.antt);
  
  // Foto
  if (has(form.foto)) raw.foto = String(form.foto);
  if (form.metadata || form.permissoes || has(form.cnh)) {
    raw.metadata = {
      ...(form.metadata || {}),
      ...(has(form.cnh) ? { cnh: String(form.cnh) } : {}),
      ...(form.permissoes ? { permissoes_app: form.permissoes } : {}),
    };
  }
  
  // Data de cadastro
  raw.data_cadastro = new Date().toISOString().split('T')[0];
  raw.created_at = new Date().toISOString();
  raw.updated_at = new Date().toISOString();
  
  const d = sanitizePrestadorPayload(raw);
  return d;
};

export const toPrestadorUpdate = (form: Partial<PrestadorForm>): Record<string, unknown> => {
  const has = (v: unknown) => v !== undefined && v !== null && v !== '';
  const raw: Record<string, unknown> = {};
  
  if (has(form.nomeCompleto)) raw.nome_completo = String(form.nomeCompleto);
  if (has(form.nomeFantasia)) raw.nome_fantasia = String(form.nomeFantasia);
  if (has(form.cpfCnpj)) raw.cpf_cnpj = String(form.cpfCnpj);
  if (has(form.rgIe)) { raw.rg_ie = String(form.rgIe); raw.rg = String(form.rgIe); }
  if (has(form.dataNascimento)) raw.data_nascimento = String(form.dataNascimento);
  if (has(form.telefone)) raw.telefone = String(form.telefone);
  if (has(form.whatsapp)) raw.whatsapp = String(form.whatsapp);
  if (has(form.email)) raw.email = String(form.email);
  
  if (has(form.tipoParceiro)) raw.tipo_parceiro = String(form.tipoParceiro);
  if (has(form.status)) raw.status = String(form.status);
  if (form.liberadoApp !== undefined) raw.liberado_app = Boolean(form.liberadoApp);
  if (form.osAvulsa !== undefined) raw.os_avulsa = Boolean(form.osAvulsa);
  if (form.programacaoDedicada !== undefined) raw.programacao_dedicada = Boolean(form.programacaoDedicada);
  if (form.roteiroEcommerce !== undefined) raw.roteiro_ecommerce = Boolean(form.roteiroEcommerce);
  if (has(form.categoriaVeiculo)) raw.categoria_veiculo = String(form.categoriaVeiculo);
  if (has(form.placa)) raw.placa = String(form.placa);
  if (has(form.scoreInterno)) raw.score_interno = Number(form.scoreInterno);
  
  if (has(form.regiaoPrincipal)) raw.regiao_principal = String(form.regiaoPrincipal);
  if (has(form.regioesSecundarias) && form.regioesSecundarias?.length) raw.regioes_secundarias = form.regioesSecundarias;
  if (has(form.origemCadastro)) raw.origem_cadastro = String(form.origemCadastro);
  if (has(form.indicacao)) raw.indicacao = String(form.indicacao);
  if (has(form.disponibilidade)) raw.disponibilidade = String(form.disponibilidade);
  if (has(form.turnosPreferenciais)) raw.turnos_preferenciais = String(form.turnosPreferenciais);
  if (has(form.restricoesOperacionais)) raw.restricoes_operacionais = String(form.restricoesOperacionais);
  
  if (has(form.endereco)) raw.endereco = form.endereco;
  
  if (form.aceitaRefrigerada !== undefined) raw.aceita_refrigerada = form.aceitaRefrigerada;
  if (form.aceitaUrbana !== undefined) raw.aceita_urbana = form.aceitaUrbana;
  if (form.aceitaDedicada !== undefined) raw.aceita_dedicada = form.aceitaDedicada;
  if (form.aceitaEsporadica !== undefined) raw.aceita_esporadica = form.aceitaEsporadica;
  
  // Dados bancários
  if (has(form.banco)) raw.banco = String(form.banco);
  if (has(form.agencia)) raw.agencia = String(form.agencia);
  if (has(form.conta)) raw.conta = String(form.conta);
  if (has(form.digito)) raw.digito = String(form.digito);
  if (has(form.tipoConta)) raw.tipo_conta = String(form.tipoConta);
  if (has(form.favorecido)) raw.favorecido = String(form.favorecido);
  if (has(form.cpfCnpjFavorecido)) raw.cpf_cnpj_favorecido = String(form.cpfCnpjFavorecido);
  if (has(form.chavePix)) raw.chave_pix = String(form.chavePix);
  if (has(form.tipoChavePix)) raw.tipo_chave_pix = String(form.tipoChavePix);
  
  // Valores financeiros
  if (has(form.valorDiaria)) raw.valor_diaria = Number(form.valorDiaria);
  if (has(form.valorKm)) raw.valor_km = Number(form.valorKm);
  if (has(form.valorSaida)) raw.valor_saida = Number(form.valorSaida);
  if (has(form.fixoMensal)) raw.fixo_mensal = Number(form.fixoMensal);
  if (has(form.valorAjudante)) raw.valor_ajudante = Number(form.valorAjudante);
  if (has(form.valorEspera)) raw.valor_espera = Number(form.valorEspera);
  if (has(form.valorReentrega)) raw.valor_reentrega = Number(form.valorReentrega);
  if (has(form.valorDevolucao)) raw.valor_devolucao = Number(form.valorDevolucao);
  
  // Pagamento
  if (has(form.periodicidadePagamento)) raw.periodicidade_pagamento = String(form.periodicidadePagamento);
  if (has(form.prazoPagamento)) raw.prazo_pagamento = String(form.prazoPagamento);
  if (has(form.formaPreferencialPagamento)) raw.forma_preferencial_pagamento = String(form.formaPreferencialPagamento);
  if (has(form.contaContabil)) raw.conta_contabil = String(form.contaContabil);
  if (has(form.centroCusto)) raw.centro_custo = String(form.centroCusto);
  if (has(form.retencoes)) raw.retencoes = String(form.retencoes);
  if (form.conferenciManual !== undefined) raw.conferencia_manual = form.conferenciManual;
  if (has(form.franquiaKm)) raw.franquia_km = Number(form.franquiaKm);
  if (has(form.observacoesFinanceiras)) raw.observacoes_financeiras = String(form.observacoesFinanceiras);
  if (has(form.cnh)) raw.cnh = String(form.cnh);
  if (has(form.rntrc)) raw.rntrc = String(form.rntrc);
  if (has(form.antt)) raw.antt = String(form.antt);
  
  // Foto
  if (has(form.foto)) raw.foto = String(form.foto);
  if (form.metadata || form.permissoes || has(form.cnh)) {
    raw.metadata = {
      ...(form.metadata || {}),
      ...(has(form.cnh) ? { cnh: String(form.cnh) } : {}),
      ...(form.permissoes ? { permissoes_app: form.permissoes } : {}),
    };
  }
  
  raw.updated_at = new Date().toISOString();
  
  const d = sanitizePrestadorPayload(raw);
  return d;
};


export const fromPrestadorRow = (item: PrestadorRow): PrestadorForm => {
  // Parse endereco from JSONB or observacoes
  let enderecoParsed = { cep: "", rua: "", numero: "", complemento: "", bairro: "", cidade: "", estado: "" };
  if (item.endereco) {
    try {
      const parsed = typeof item.endereco === 'string' ? JSON.parse(item.endereco) : item.endereco;
      if (parsed && typeof parsed === 'object') {
        enderecoParsed = { ...enderecoParsed, ...parsed };
      }
    } catch {
      // If not JSON, try to extract from observacoes
    }
  }

  let metadata: Record<string, unknown> = {};
  if (item.metadata && typeof item.metadata === "object") metadata = item.metadata as Record<string, unknown>;
  else if (typeof item.metadata === "string") {
    try {
      const parsed = JSON.parse(item.metadata);
      if (parsed && typeof parsed === "object") metadata = parsed as Record<string, unknown>;
    } catch {
      metadata = {};
    }
  }
  const permissoesApp = metadata.permissoes_app;
  const identificacao =
    metadata.identificacao && typeof metadata.identificacao === "object"
      ? (metadata.identificacao as Record<string, unknown>)
      : {};
  const veiculoMeta =
    metadata.veiculo && typeof metadata.veiculo === "object"
      ? (metadata.veiculo as Record<string, unknown>)
      : {};
  const financeiroMeta =
    metadata.financeiro && typeof metadata.financeiro === "object"
      ? (metadata.financeiro as Record<string, unknown>)
      : {};
  const primeiroTexto = (...valores: unknown[]): string | undefined => {
    for (const valor of valores) {
      if (valor === undefined || valor === null) continue;
      const texto = String(valor).trim();
      if (texto) return texto;
    }
    return undefined;
  };

  return {
    id: item.id,
    foto: item.foto,
    nomeCompleto: item.nome_completo || "",
    nomeFantasia: item.nome_fantasia,
    cpfCnpj: item.cpf_cnpj || "",
    rgIe: primeiroTexto(item.rg_ie, item.rg, identificacao.rg, metadata.rg),
    dataNascimento: primeiroTexto(item.data_nascimento, identificacao.data_nascimento, metadata.data_nascimento),
    telefone: item.telefone || "",
    whatsapp: primeiroTexto(item.whatsapp, identificacao.whatsapp, metadata.whatsapp),
    email: item.email || "",
    tipoParceiro: item.tipo_parceiro || primeiroTexto(metadata.tipo_parceiro, identificacao.tipo_parceiro) || "autonomo",
    status: item.status || "analise",
    liberadoApp: item.liberado_app ?? false,
    authUserId: item.auth_user_id || undefined,
    acessoEmail: item.acesso_email || undefined,
    acessoSenhaDefinidaEm: item.acesso_senha_definida_em ?? null,
    acessoSenhaTipo: item.acesso_senha_tipo ?? null,
    acessoSenhaDefinidaPor: item.acesso_senha_definida_por ?? null,
    osAvulsa: item.os_avulsa ?? false,
    programacaoDedicada: item.programacao_dedicada ?? false,
    roteiroEcommerce: item.roteiro_ecommerce ?? false,
    categoriaVeiculo: primeiroTexto(
      item.categoria_veiculo,
      veiculoMeta.tipo_veiculo,
      veiculoMeta.tipo,
      metadata.tipo_veiculo,
      metadata.categoria_veiculo,
    ),
    placa: primeiroTexto(item.placa, veiculoMeta.placa, metadata.placa),
    metadata,
    permissoes:
      permissoesApp && typeof permissoesApp === "object"
        ? (permissoesApp as PrestadorForm["permissoes"])
        : {},
    endereco: enderecoParsed,
    regiaoPrincipal: item.regiao_principal || primeiroTexto(metadata.regiao_principal) || "",
    regioesSecundarias: item.regioes_secundarias || [],
    origemCadastro: item.origem_cadastro || primeiroTexto(identificacao.origem_cadastro) || "",
    disponibilidade: primeiroTexto(item.disponibilidade, item.disponibilidade_padrao, metadata.disponibilidade),
    turnosPreferenciais: item.turnos_preferenciais,
    restricoesOperacionais: item.restricoes_operacionais,
    aceitaRefrigerada: item.aceita_refrigerada ?? false,
    aceitaUrbana: item.aceita_urbana ?? false,
    aceitaDedicada: item.aceita_dedicada ?? false,
    aceitaEsporadica: item.aceita_esporadica ?? false,
    banco: primeiroTexto(item.banco, financeiroMeta.banco),
    agencia: primeiroTexto(item.agencia, financeiroMeta.agencia),
    conta: primeiroTexto(item.conta, financeiroMeta.conta),
    digito: primeiroTexto(item.digito, financeiroMeta.digito_conta),
    tipoConta: primeiroTexto(item.tipo_conta, financeiroMeta.tipo_conta, financeiroMeta.tipo),
    favorecido: primeiroTexto(item.favorecido, financeiroMeta.favorecido, financeiroMeta.titular),
    cpfCnpjFavorecido: primeiroTexto(
      item.cpf_cnpj_favorecido,
      financeiroMeta.documento_favorecido,
      financeiroMeta.cpf_cnpj_favorecido,
      financeiroMeta.cpf_cnpj_titular,
    ),
    chavePix: primeiroTexto(item.chave_pix, financeiroMeta.chave_pix),
    tipoChavePix: primeiroTexto(item.tipo_chave_pix, financeiroMeta.tipo_chave_pix),
    valorDiaria: item.valor_diaria,
    valorKm: item.valor_km,
    valorSaida: item.valor_saida,
    fixoMensal: item.fixo_mensal,
    valorAjudante: item.valor_ajudante,
    valorEspera: item.valor_espera,
    valorReentrega: item.valor_reentrega,
    valorDevolucao: item.valor_devolucao,
    periodicidadePagamento: item.periodicidade_pagamento,
    prazoPagamento: item.prazo_pagamento,
    formaPreferencialPagamento: item.forma_preferencial_pagamento,
    contaContabil: item.conta_contabil,
    centroCusto: item.centro_custo,
    retencoes: item.retencoes,
    conferenciManual: item.conferencia_manual ?? false,
    franquiaKm: item.franquia_km,
    observacoesFinanceiras: item.observacoes_financeiras,
    cnh: primeiroTexto(
      item.cnh,
      metadata.cnh,
      identificacao.cnh,
      item.rntrc,
      identificacao.rntrc,
      metadata.rntrc,
    ),
    rntrc: primeiroTexto(item.rntrc, item.antt, identificacao.rntrc, veiculoMeta.antt, metadata.rntrc),
    antt: primeiroTexto(item.antt, identificacao.antt, veiculoMeta.antt, metadata.antt),
    scoreInterno: item.score_interno ?? 0,
    avaliacaoOperacional: item.avaliacao_operacional,
    qtdOperacoes: item.qtd_operacoes ?? 0,
    indiceAceite: item.indice_aceite ?? 0,
    indiceComparecimento: item.indice_comparecimento ?? 0,
    indiceEntregaNoPrazo: item.indice_entrega_prazo ?? 0,
    dataCadastro: item.data_cadastro,
    dataAprovacao: item.data_aprovacao,
    ultimaAtualizacao: item.ultima_atualizacao,
    ultimoUsuario: item.ultimo_usuario,
    observacoesTorre: item.observacoes_torre,
  };
};

// ---------------- CLIENTES ----------------

export interface ClienteForm {
  id?: string;
  razaoSocial?: string;
  nomeFantasia?: string;
  cnpj?: string;
  ie?: string;
  segmento?: string;
  porte?: string;
  status?: string;
  contatoPrincipal?: string;
  telefone?: string;
  whatsapp?: string;
  email?: string;
  site?: string;
  cidade?: string;
  uf?: string;
  logo?: string;
  numOsMes?: number;
  responsavelOperacional?: string;
  responsavelFinanceiro?: string;
  responsavelComercial?: string;
  contatosAdicionais?: ContatoAdicionalCliente[];
  observacoes?: string;
  origemComercial?: string;
  dataCadastro?: string | null;
  exigeAgendamento?: boolean;
  exigeSla?: boolean;
  exigePortal?: boolean;
  aceitaApi?: boolean;
  tenantId?: string;
  metadata?: Record<string, unknown>;

  // Comercial
  tipoCobranca?: string;
  cobrancaPersonalizadaPeriodicidade?: string;
  cobrancaPersonalizadaFechamento?: string;
  cobrancaPersonalizadaDescricao?: string;
  vencimentoPadrao?: number;
  agrupamentoFaturamento?: string;
  cteObrigatorio?: boolean;
  xmlObrigatorio?: boolean;
  comprovanteObrigatorio?: boolean;
  canhotoObrigatorio?: boolean;
  assinaturaLegivel?: boolean;
  protocoloObrigatorio?: boolean;
  protocoloWhatsappModo?: "desativado" | "manual" | "automatico";
  protocoloWhatsappNumero?: string;
  protocoloWhatsappExigirFoto?: boolean;
  protocoloWhatsappMensagem?: string;
  geolocalizacao?: boolean;
  tabelaValoresPadraoId?: string;

  // Fiscal
  tomador?: string;
  cnae?: string;
  cfopPadrao?: string;
  retencoes?: string;
  envioXml?: boolean;
  observacoesFiscais?: string;
  municipioPadrao?: string;
  regimeTributario?: string;
  aliquotaIss?: number;
  incentivoFiscal?: boolean;
}

export interface ClienteRow {
  id?: string;
  razao_social?: string;
  nome_fantasia?: string;
  cnpj?: string;
  ie?: string;
  segmento?: string;
  porte?: string;
  status?: string;
  contato_principal?: string;
  telefone?: string;
  whatsapp?: string;
  email?: string;
  site?: string;
  cidade?: string;
  uf?: string;
  logo?: string;
  num_os_mes?: number;
  responsavel_operacional?: string;
  responsavel_financeiro?: string;
  responsavel_comercial?: string;
  contatos_adicionais?: unknown;
  email_financeiro?: string | null;
  emails_copia?: unknown;
  metadata?: Record<string, unknown> | null;
  observacoes?: string;
  origem_comercial?: string;
  data_cadastro?: string | null;
  exige_agendamento?: boolean;
  exige_sla?: boolean;
  exige_portal?: boolean;
  aceita_api?: boolean;

  // Comercial
  tipo_cobranca?: string;
  cobranca_personalizada_periodicidade?: string;
  cobranca_personalizada_fechamento?: string;
  cobranca_personalizada_descricao?: string;
  vencimento_padrao?: number;
  agrupamento_faturamento?: string;
  cte_obrigatorio?: boolean;
  xml_obrigatorio?: boolean;
  comprovante_obrigatorio?: boolean;
  canhoto_obrigatorio?: boolean;
  assinatura_legivel?: boolean;
  protocolo_obrigatorio?: boolean;
  protocolo_whatsapp_modo?: string;
  protocolo_whatsapp_numero?: string | null;
  protocolo_whatsapp_exigir_foto?: boolean;
  protocolo_whatsapp_mensagem?: string | null;
  geolocalizacao?: boolean;
  tabela_valores_padrao_id?: string;

  // Fiscal
  tomador?: string;
  cnae?: string;
  cfop_padrao?: string;
  retencoes?: string;
  envio_xml?: boolean;
  observacoes_fiscais?: string;
  municipio_padrao?: string;
  regime_tributario?: string;
  aliquota_iss?: number;
  incentivo_fiscal?: boolean;

  created_at?: string;
  updated_at?: string;
}

function aplicarContatosAdicionaisCliente(
  d: Record<string, unknown>,
  form: Partial<ClienteForm>,
): void {
  if (form.contatosAdicionais === undefined) return;
  const contatos = normalizarContatosAdicionais(form.contatosAdicionais);
  const emailsCopia = contatos
    .filter((c) => c.tipo === "cc")
    .map((c) => String(c.email || "").trim())
    .filter((e) => emailValido(e));
  const emailsFinanceiros = contatos
    .filter((c) => {
      const setor = String(c.setor || "").toLowerCase();
      const notifs = (c.notificacoes || []).join(" ").toLowerCase();
      return /financeiro|faturamento|fiscal|nfs/.test(`${setor} ${notifs}`);
    })
    .map((c) => String(c.email || "").trim())
    .filter((e) => emailValido(e));

  const metaBase =
    form.metadata && typeof form.metadata === "object" ? { ...form.metadata } : {};
  d.contatos_adicionais = contatos;
  d.metadata = {
    ...metaBase,
    contatos_adicionais: contatos,
    emails_financeiros: emailsFinanceiros,
    emails_copia: emailsCopia,
  };
  if (emailsFinanceiros[0]) d.email_financeiro = emailsFinanceiros[0];
  d.emails_copia = emailsCopia;
}

function contatosAdicionaisDaLinha(item: ClienteRow): ContatoAdicionalCliente[] {
  const direto = normalizarContatosAdicionais(
    item.contatos_adicionais ?? item.metadata?.contatos_adicionais,
  );
  if (direto.length > 0) return direto;
  const legado: ContatoAdicionalCliente[] = [];
  const emailFinanceiro = String(item.email_financeiro || "").trim();
  if (emailFinanceiro && emailValido(emailFinanceiro)) {
    legado.push({
      nome: "Financeiro",
      setor: "Financeiro / Faturamento",
      email: emailFinanceiro,
      tipo: "para",
      notificacoes: ["faturamento"],
    });
  }
  const copias = separarEmails(
    Array.isArray(item.emails_copia) ? item.emails_copia.join(",") : item.emails_copia,
  );
  for (const email of copias) {
    if (legado.some((c) => String(c.email || "").toLowerCase() === email.toLowerCase())) continue;
    legado.push({
      nome: "Cópia",
      setor: "Outro",
      email,
      tipo: "cc",
      notificacoes: ["faturamento", "operacional", "comercial"],
    });
  }
  return legado;
}

export const toClienteInsert = (form: Partial<ClienteForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";

  if (has(form.razaoSocial)) d.razao_social = form.razaoSocial;
  if (has(form.nomeFantasia)) {
    d.nome_fantasia = form.nomeFantasia;
  } else if (has(form.razaoSocial)) {
    d.nome_fantasia = form.razaoSocial;
  }
  if (has(form.cnpj)) d.cnpj = form.cnpj;
  if (has(form.ie)) d.ie = form.ie;
  if (has(form.segmento)) d.segmento = form.segmento;
  if (has(form.porte)) d.porte = form.porte;
  d.status = has(form.status) ? form.status : "ativo";
  if (has(form.contatoPrincipal)) d.contato_principal = form.contatoPrincipal;
  if (has(form.telefone)) d.telefone = form.telefone;
  if (has(form.whatsapp)) d.whatsapp = form.whatsapp;
  if (has(form.email)) d.email = form.email;
  if (has(form.site)) d.site = form.site;
  if (has(form.cidade)) d.cidade = form.cidade;
  if (has(form.uf)) d.uf = form.uf;
  if (has(form.logo)) d.logo = form.logo;
  if (has(form.numOsMes)) d.num_os_mes = form.numOsMes;
  if (has(form.responsavelOperacional)) d.responsavel_operacional = form.responsavelOperacional;
  if (has(form.responsavelFinanceiro)) d.responsavel_financeiro = form.responsavelFinanceiro;
  if (has(form.responsavelComercial)) d.responsavel_comercial = form.responsavelComercial;
  if (has(form.observacoes)) d.observacoes = form.observacoes;
  if (has(form.origemComercial)) d.origem_comercial = form.origemComercial;
  if (form.exigeAgendamento !== undefined) d.exige_agendamento = form.exigeAgendamento;
  if (form.exigeSla !== undefined) d.exige_sla = form.exigeSla;
  if (form.exigePortal !== undefined) d.exige_portal = form.exigePortal;
  if (form.aceitaApi !== undefined) d.aceita_api = form.aceitaApi;

  // Comercial
  if (has(form.tipoCobranca)) d.tipo_cobranca = form.tipoCobranca;
  if (form.cobrancaPersonalizadaPeriodicidade !== undefined) d.cobranca_personalizada_periodicidade = form.cobrancaPersonalizadaPeriodicidade || null;
  if (form.cobrancaPersonalizadaFechamento !== undefined) d.cobranca_personalizada_fechamento = form.cobrancaPersonalizadaFechamento || null;
  if (form.cobrancaPersonalizadaDescricao !== undefined) d.cobranca_personalizada_descricao = form.cobrancaPersonalizadaDescricao || null;
  if (form.vencimentoPadrao !== undefined) d.vencimento_padrao = form.vencimentoPadrao;
  if (has(form.agrupamentoFaturamento)) d.agrupamento_faturamento = form.agrupamentoFaturamento;
  if (form.cteObrigatorio !== undefined) d.cte_obrigatorio = form.cteObrigatorio;
  if (form.xmlObrigatorio !== undefined) d.xml_obrigatorio = form.xmlObrigatorio;
  if (form.comprovanteObrigatorio !== undefined) d.comprovante_obrigatorio = form.comprovanteObrigatorio;
  if (form.canhotoObrigatorio !== undefined) d.canhoto_obrigatorio = form.canhotoObrigatorio;
  if (form.assinaturaLegivel !== undefined) d.assinatura_legivel = form.assinaturaLegivel;
  if (form.protocoloObrigatorio !== undefined) d.protocolo_obrigatorio = form.protocoloObrigatorio;
  if (form.protocoloWhatsappModo !== undefined) d.protocolo_whatsapp_modo = form.protocoloWhatsappModo || "manual";
  if (form.protocoloWhatsappNumero !== undefined) d.protocolo_whatsapp_numero = form.protocoloWhatsappNumero || null;
  if (form.protocoloWhatsappExigirFoto !== undefined) d.protocolo_whatsapp_exigir_foto = form.protocoloWhatsappExigirFoto;
  if (form.protocoloWhatsappMensagem !== undefined) d.protocolo_whatsapp_mensagem = form.protocoloWhatsappMensagem || null;
  if (form.geolocalizacao !== undefined) d.geolocalizacao = form.geolocalizacao;
  if (has(form.tabelaValoresPadraoId)) d.tabela_valores_padrao_id = form.tabelaValoresPadraoId;

  // Fiscal
  if (has(form.tomador)) d.tomador = form.tomador;
  if (has(form.cnae)) d.cnae = form.cnae;
  if (has(form.cfopPadrao)) d.cfop_padrao = form.cfopPadrao;
  if (has(form.retencoes)) d.retencoes = form.retencoes;
  if (form.envioXml !== undefined) d.envio_xml = form.envioXml;
  if (has(form.observacoesFiscais)) d.observacoes_fiscais = form.observacoesFiscais;
  if (has(form.municipioPadrao)) d.municipio_padrao = form.municipioPadrao;
  if (form.regimeTributario !== undefined) d.regime_tributario = form.regimeTributario;
  if (form.aliquotaIss !== undefined) d.aliquota_iss = form.aliquotaIss;
  if (form.incentivoFiscal !== undefined) d.incentivo_fiscal = form.incentivoFiscal;

  aplicarContatosAdicionaisCliente(d, form);

  // Data de cadastro: informada pelo usuário ou data de hoje (cliente novo)
  d.data_cadastro = has(form.dataCadastro) ? form.dataCadastro : hojeISO();

  if (form.tenantId) d.tenant_id = form.tenantId;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toClienteUpdate = (form: Partial<ClienteForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";

  if (has(form.razaoSocial)) d.razao_social = form.razaoSocial;
  if (has(form.nomeFantasia)) {
    d.nome_fantasia = form.nomeFantasia;
  } else if (has(form.razaoSocial)) {
    d.nome_fantasia = form.razaoSocial;
  }
  if (has(form.cnpj)) d.cnpj = form.cnpj;
  if (has(form.ie)) d.ie = form.ie;
  if (has(form.segmento)) d.segmento = form.segmento;
  if (has(form.porte)) d.porte = form.porte;
  d.status = has(form.status) ? form.status : "ativo";
  if (has(form.contatoPrincipal)) d.contato_principal = form.contatoPrincipal;
  if (has(form.telefone)) d.telefone = form.telefone;
  if (has(form.whatsapp)) d.whatsapp = form.whatsapp;
  if (has(form.email)) d.email = form.email;
  if (has(form.site)) d.site = form.site;
  if (has(form.cidade)) d.cidade = form.cidade;
  if (has(form.uf)) d.uf = form.uf;
  if (has(form.logo)) d.logo = form.logo;
  if (has(form.numOsMes)) d.num_os_mes = form.numOsMes;
  if (has(form.responsavelOperacional)) d.responsavel_operacional = form.responsavelOperacional;
  if (has(form.responsavelFinanceiro)) d.responsavel_financeiro = form.responsavelFinanceiro;
  if (has(form.responsavelComercial)) d.responsavel_comercial = form.responsavelComercial;
  if (has(form.observacoes)) d.observacoes = form.observacoes;
  if (has(form.origemComercial)) d.origem_comercial = form.origemComercial;
  if (form.exigeAgendamento !== undefined) d.exige_agendamento = form.exigeAgendamento;
  if (form.exigeSla !== undefined) d.exige_sla = form.exigeSla;
  if (form.exigePortal !== undefined) d.exige_portal = form.exigePortal;
  if (form.aceitaApi !== undefined) d.aceita_api = form.aceitaApi;

  // Comercial
  if (has(form.tipoCobranca)) d.tipo_cobranca = form.tipoCobranca;
  if (form.cobrancaPersonalizadaPeriodicidade !== undefined) d.cobranca_personalizada_periodicidade = form.cobrancaPersonalizadaPeriodicidade || null;
  if (form.cobrancaPersonalizadaFechamento !== undefined) d.cobranca_personalizada_fechamento = form.cobrancaPersonalizadaFechamento || null;
  if (form.cobrancaPersonalizadaDescricao !== undefined) d.cobranca_personalizada_descricao = form.cobrancaPersonalizadaDescricao || null;
  if (form.vencimentoPadrao !== undefined) d.vencimento_padrao = form.vencimentoPadrao;
  if (has(form.agrupamentoFaturamento)) d.agrupamento_faturamento = form.agrupamentoFaturamento;
  if (form.cteObrigatorio !== undefined) d.cte_obrigatorio = form.cteObrigatorio;
  if (form.xmlObrigatorio !== undefined) d.xml_obrigatorio = form.xmlObrigatorio;
  if (form.comprovanteObrigatorio !== undefined) d.comprovante_obrigatorio = form.comprovanteObrigatorio;
  if (form.canhotoObrigatorio !== undefined) d.canhoto_obrigatorio = form.canhotoObrigatorio;
  if (form.assinaturaLegivel !== undefined) d.assinatura_legivel = form.assinaturaLegivel;
  if (form.protocoloObrigatorio !== undefined) d.protocolo_obrigatorio = form.protocoloObrigatorio;
  if (form.protocoloWhatsappModo !== undefined) d.protocolo_whatsapp_modo = form.protocoloWhatsappModo || "manual";
  if (form.protocoloWhatsappNumero !== undefined) d.protocolo_whatsapp_numero = form.protocoloWhatsappNumero || null;
  if (form.protocoloWhatsappExigirFoto !== undefined) d.protocolo_whatsapp_exigir_foto = form.protocoloWhatsappExigirFoto;
  if (form.protocoloWhatsappMensagem !== undefined) d.protocolo_whatsapp_mensagem = form.protocoloWhatsappMensagem || null;
  if (form.geolocalizacao !== undefined) d.geolocalizacao = form.geolocalizacao;
  if (has(form.tabelaValoresPadraoId)) d.tabela_valores_padrao_id = form.tabelaValoresPadraoId;

  // Fiscal
  if (has(form.tomador)) d.tomador = form.tomador;
  if (has(form.cnae)) d.cnae = form.cnae;
  if (has(form.cfopPadrao)) d.cfop_padrao = form.cfopPadrao;
  if (has(form.retencoes)) d.retencoes = form.retencoes;
  if (form.envioXml !== undefined) d.envio_xml = form.envioXml;
  if (has(form.observacoesFiscais)) d.observacoes_fiscais = form.observacoesFiscais;
  if (has(form.municipioPadrao)) d.municipio_padrao = form.municipioPadrao;
  if (has(form.regimeTributario)) d.regime_tributario = form.regimeTributario;
  if (form.aliquotaIss !== undefined) d.aliquota_iss = form.aliquotaIss;
  if (form.incentivoFiscal !== undefined) d.incentivo_fiscal = form.incentivoFiscal;

  aplicarContatosAdicionaisCliente(d, form);

  // Data de cadastro: persiste o valor editado (limpar o campo grava NULL)
  if (form.dataCadastro !== undefined) d.data_cadastro = form.dataCadastro || null;

  d.updated_at = new Date().toISOString();

  return d;
};

export const fromClienteRow = (item: ClienteRow): ClienteForm => ({
  id: item.id,
  razaoSocial: item.razao_social || item.razaoSocial || "",
  nomeFantasia: item.nome_fantasia || item.nomeFantasia || "",
  cnpj: item.cnpj || "",
  ie: item.ie,
  segmento: item.segmento,
  porte: item.porte,
  status: (() => {
    const s = item.status;
    if (!s) return "ativo";
    const lower = s.toLowerCase();
    if (lower === "ativo" || lower === "active") return "Ativo";
    if (lower === "inativo" || lower === "inactive") return "Inativo";
    return s;
  })(),
  contatoPrincipal: item.contato_principal || item.contatoPrincipal,
  telefone: item.telefone || "",
  whatsapp: item.whatsapp,
  email: item.email,
  site: item.site,
  cidade: item.cidade,
  uf: item.uf,
  logo: item.logo,
  numOsMes: item.num_os_mes ?? item.numOsMes,
  responsavelOperacional: item.responsavel_operacional || item.responsavelOperacional,
  responsavelFinanceiro: item.responsavel_financeiro || item.responsavelFinanceiro,
  responsavelComercial: item.responsavel_comercial || item.responsavelComercial,
  contatosAdicionais: contatosAdicionaisDaLinha(item),
  metadata:
    item.metadata && typeof item.metadata === "object"
      ? (item.metadata as Record<string, unknown>)
      : undefined,
  observacoes: item.observacoes,
  origemComercial: item.origem_comercial || item.origemComercial,
  dataCadastro: item.data_cadastro,
  exigeAgendamento: item.exige_agendamento ?? item.exigeAgendamento ?? false,
  exigeSla: item.exige_sla ?? item.exigeSla ?? false,
  exigePortal: item.exige_portal ?? item.exigePortal ?? false,
  aceitaApi: item.aceita_api ?? item.aceitaApi ?? false,

  // Comercial
  tipoCobranca: item.tipo_cobranca,
  cobrancaPersonalizadaPeriodicidade: item.cobranca_personalizada_periodicidade,
  cobrancaPersonalizadaFechamento: item.cobranca_personalizada_fechamento,
  cobrancaPersonalizadaDescricao: item.cobranca_personalizada_descricao,
  vencimentoPadrao: item.vencimento_padrao,
  agrupamentoFaturamento: item.agrupamento_faturamento,
  cteObrigatorio: item.cte_obrigatorio ?? false,
  xmlObrigatorio: item.xml_obrigatorio ?? false,
  comprovanteObrigatorio: item.comprovante_obrigatorio ?? false,
  canhotoObrigatorio: item.canhoto_obrigatorio ?? false,
  assinaturaLegivel: item.assinatura_legivel ?? false,
  protocoloObrigatorio: item.protocolo_obrigatorio ?? false,
  protocoloWhatsappModo: (() => {
    const m = String(item.protocolo_whatsapp_modo || "").toLowerCase();
    if (m === "desativado" || m === "automatico" || m === "manual") return m as "desativado" | "automatico" | "manual";
    return "manual" as const;
  })(),
  protocoloWhatsappNumero: item.protocolo_whatsapp_numero || "",
  protocoloWhatsappExigirFoto: item.protocolo_whatsapp_exigir_foto ?? true,
  protocoloWhatsappMensagem: item.protocolo_whatsapp_mensagem || "",
  geolocalizacao: item.geolocalizacao ?? false,
  tabelaValoresPadraoId: item.tabela_valores_padrao_id,

  // Fiscal
  tomador: item.tomador,
  cnae: item.cnae,
  cfopPadrao: item.cfop_padrao,
  retencoes: item.retencoes,
  envioXml: item.envio_xml ?? false,
  observacoesFiscais: item.observacoes_fiscais,
  municipioPadrao: item.municipio_padrao,
  regimeTributario: item.regime_tributario,
  aliquotaIss: item.aliquota_iss,
  incentivoFiscal: item.incentivo_fiscal ?? false,
});

// ---------------- VEÍCULOS ----------------

export interface VeiculoForm {
  id?: string;
  placa?: string;
  tipoVeiculo?: string;
  subcategoria?: string;
  marca?: string;
  modelo?: string;
  anoFabricacao?: number;
  anoModelo?: number;
  cor?: string;
  renavam?: string;
  chassi?: string;
  capacidadeKg?: number;
  capacidadeM3?: number;
  mediaConsumoKmPorL?: number;
  custoManutencaoKm?: number;
  tipoCombustivel?: string;
  comprimento?: number;
  largura?: number;
  altura?: number;
  qtdPallets?: number;
  tipoCarroceria?: string;
  classificacaoTermica?: string;
  rastreador?: string;
  antt?: string;
  proprietario?: string;
  cpfCnpjProprietario?: string;
  tipoCarga?: string;
  tempMin?: number;
  tempMax?: number;
  possuiSeguro?: boolean;
  restricoesRegiao?: string;
  observacoesOperacionais?: string;
  status?: string;
  observacoes?: string;
  fotos?: string[];
}

export interface VeiculoRow {
  id?: string;
  placa?: string;
  tipo_veiculo?: string;
  subcategoria?: string;
  tipo_carroceria?: string;
  classificacao_termica?: string;
  tipoCarroceria?: string;
  classificacaoTermica?: string;
  marca?: string;
  modelo?: string;
  ano_fabricacao?: number;
  ano_modelo?: number;
  cor?: string;
  renavam?: string;
  chassi?: string;
  capacidade_kg?: number;
  capacidade_m3?: number;
  media_consumo_km_l?: number;
  custo_manutencao_km?: number;
  tipo_combustivel?: string;
  mediaConsumoKmPorL?: number;
  custoManutencaoKm?: number;
  tipoCombustivel?: string;
  comprimento?: number;
  largura?: number;
  altura?: number;
  qtd_pallets?: number;
  // tipo_carroceria, classificacao_termica removidos — não existem na tabela veiculos
  rastreador?: string;
  seguro_apolice?: string;
  possui_seguro?: boolean;
  validade_documental?: string;
  prestador_vinculado?: string;
  unidade?: string;
  custo_km?: number;
  custo_diaria?: number;
  antt?: string;
  cpf_cnpj_proprietario?: string;
  tipo_carga?: string;
  temp_min?: number;
  temp_max?: number;
  restricoes_regiao?: string;
  observacoes_operacionais?: string;
  status?: string;
  observacoes?: string;
  fotos?: string[];
  created_at?: string;
  updated_at?: string;
}

export const toVeiculoInsert = (form: Partial<VeiculoForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.placa)) d.placa = form.placa?.toUpperCase();
  if (has(form.tipoVeiculo)) d.tipo_veiculo = form.tipoVeiculo;
  if (has(form.tipoCarroceria)) d.tipo_carroceria = form.tipoCarroceria;
  if (has(form.classificacaoTermica)) d.classificacao_termica = form.classificacaoTermica;
  if (has(form.marca)) d.marca = form.marca;
  if (has(form.modelo)) d.modelo = form.modelo;
  if (has(form.anoFabricacao)) d.ano_fabricacao = form.anoFabricacao;
  if (has(form.anoModelo)) d.ano_modelo = form.anoModelo;
  if (has(form.cor)) d.cor = form.cor;
  if (has(form.renavam)) d.renavam = form.renavam;
  if (has(form.chassi)) d.chassi = form.chassi;
  if (has(form.capacidadeKg)) d.capacidade_kg = form.capacidadeKg;
  if (has(form.capacidadeM3)) d.capacidade_m3 = form.capacidadeM3;
  if (has(form.mediaConsumoKmPorL)) d.media_consumo_km_l = form.mediaConsumoKmPorL;
  if (has(form.custoManutencaoKm)) d.custo_manutencao_km = form.custoManutencaoKm;
  if (has(form.tipoCombustivel)) d.tipo_combustivel = form.tipoCombustivel;
  if (has(form.comprimento)) d.comprimento = form.comprimento;
  if (has(form.largura)) d.largura = form.largura;
  if (has(form.altura)) d.altura = form.altura;
  if (has(form.qtdPallets)) d.qtd_pallets = form.qtdPallets;
  if (has(form.rastreador)) d.rastreador = form.rastreador;
  if (has(form.seguroApolice)) d.seguro_apolice = form.seguroApolice;
  if (form.possuiSeguro !== undefined) d.possui_seguro = form.possuiSeguro;
  if (has(form.validadeDocumental)) d.validade_documental = form.validadeDocumental;
  if (has(form.prestadorVinculado)) d.prestador_vinculado = form.prestadorVinculado;
  if (has(form.unidade)) d.unidade = form.unidade;
  if (has(form.custoKm)) d.custo_km = form.custoKm;
  if (has(form.custoDiaria)) d.custo_diaria = form.custoDiaria;
  if (has(form.antt)) d.antt = form.antt;
  if (has(form.cpfCnpjProprietario)) d.cpf_cnpj_proprietario = form.cpfCnpjProprietario;
  if (has(form.tipoCarga)) d.tipo_carga = form.tipoCarga;
  if (has(form.tempMin)) d.temp_min = Number(form.tempMin);
  if (has(form.tempMax)) d.temp_max = Number(form.tempMax);
  if (has(form.restricoesRegiao)) d.restricoes_regiao = form.restricoesRegiao;
  if (has(form.observacoesOperacionais)) d.observacoes_operacionais = form.observacoesOperacionais;
  if (has(form.status)) d.status = form.status;
  if (has(form.observacoes)) d.observacoes = form.observacoes;
  if (form.fotos) d.fotos = JSON.stringify(form.fotos);

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toVeiculoUpdate = (form: Partial<VeiculoForm>): Record<string, unknown> => {
  const payload = toVeiculoInsert(form);
  delete payload.created_at;
  delete payload.id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromVeiculoRow = (item: VeiculoRow): VeiculoForm => ({
  id: item.id,
  placa: item.placa || "",
  tipoVeiculo: item.tipo_veiculo || item.tipoVeiculo || "",
  tipoCarroceria: item.tipo_carroceria || item.tipoCarroceria,
  classificacaoTermica: item.classificacao_termica || item.classificacaoTermica,
  marca: item.marca,
  modelo: item.modelo,
  anoFabricacao: item.ano_fabricacao ?? item.anoFabricacao,
  anoModelo: item.ano_modelo ?? item.anoModelo,
  cor: item.cor,
  renavam: item.renavam,
  chassi: item.chassi,
  capacidadeKg: item.capacidade_kg ?? item.capacidadeKg,
  capacidadeM3: item.capacidade_m3 ?? item.capacidadeM3,
  mediaConsumoKmPorL: item.media_consumo_km_l ?? item.mediaConsumoKmPorL,
  custoManutencaoKm: item.custo_manutencao_km ?? item.custoManutencaoKm,
  tipoCombustivel: item.tipo_combustivel ?? item.tipoCombustivel,
  comprimento: item.comprimento,
  largura: item.largura,
  altura: item.altura,
  qtdPallets: item.qtd_pallets ?? item.qtdPallets,
  rastreador: item.rastreador,
  seguroApolice: item.seguro_apolice || item.seguroApolice,
  possuiSeguro: !!item.possui_seguro,
  validadeDocumental: item.validade_documental || item.validadeDocumental,
  prestadorVinculado: item.prestador_vinculado || item.prestadorVinculado,
  unidade: item.unidade,
  custoKm: item.custo_km ?? item.custoKm,
  custoDiaria: item.custo_diaria ?? item.custoDiaria,
  antt: item.antt,
  cpfCnpjProprietario: item.cpf_cnpj_proprietario || item.cpf_cnpj_proprietario,
  tipoCarga: item.tipo_carga,
  tempMin: item.temp_min,
  tempMax: item.temp_max,
  restricoesRegiao: item.restricoes_regiao,
  observacoesOperacionais: item.observacoes_operacionais,
  status: item.status || "ativo",
  observacoes: item.observacoes,
  fotos: safeJsonParse(item.fotos || item.fotos, []),
});

// ---------------- ORDENS DE SERVIÇO ----------------

export interface OSForm {
  id?: string;
  numero?: string;
  data?: string;
  /** Timestamp de criação da OS (solicitação) — usado na listagem/preview. */
  createdAt?: string;
  cliente?: string;
  /** MISSÃO ENDERECOS-INTELIGENTES — UUID do cliente (cliente pode ser nome exibido) */
  clienteId?: string;
  unidade?: string;
  centroCusto?: string;
  orcamentoOrigem?: string;
  prestador?: string;
  veiculoAlocado?: string;
  tipoOperacao?: string;
  modalidade?: string;
  prioridade?: string;
  status?: string;
  responsavel?: string;
  refCliente?: string;
  pedidoInterno?: string;
  slaOperacao?: string;
  observacoesGerais?: string;
  comprovanteObrigatorio?: boolean;
  cteObrigatorio?: boolean;
  xmlObrigatorio?: boolean;
  operacaoDedicada?: boolean;
  cargaTipo?: string;
  cargaDescricao?: string;
  volumes?: number;
  peso?: number;
  cubagem?: number;
  pallets?: number;
  valorDeclarado?: number;
  qtdNotas?: number;
  cargaRefrigerada?: boolean;
  cargaAjudante?: boolean;
  cargaFragil?: boolean;
  cargaEmpilhavel?: boolean;
  cargaRisco?: boolean;
  conferenciasObrigatoria?: boolean;
  equipamentoObrigatorio?: string;
  condicaoTransporte?: string;
  veiculoTipo?: string;
  veiculoSubcategoria?: string;
  veiculoCarroceria?: string;
  veiculoTermica?: string;
  isReserva?: boolean;
  retornoObrigatorio?: boolean;
  dataProgramada?: string;
  janelaOperacional?: string;
  previsaoInicio?: string;
  previsaoTermino?: string;
  tipoEscala?: string;
  instrucoesOperacionais?: string;
  observacaoTorre?: string;
  tabelaAplicada?: string;
  valorCliente?: number;
  custoPrestador?: number;
  pedagio?: number;
  ajudante?: number;
  adicionais?: number;
  descontos?: number;
  reembolsoPrevisto?: number;
  contaContabil?: string;
  centroCustoFin?: string;
  statusFaturamento?: string;
  statusPagamento?: string;
  /** ETAPA-3 — Condição de repasse ao prestador. */
  condicaoRepassePrestador?: "avista" | "faturado";
  periodoRepasse?: string;
  dataPrevisaoRepasse?: string;
  /** Condição/previsão de pagamento granular ao prestador (persistida no jsonb carga). */
  condicaoPagamentoPrestador?: string;
  previsaoPagamentoPrestador?: string;
  emailDestinatario?: string;
  whatsappDestinatario?: string;
  notificarDestinatario?: boolean;
  eventosTracker?: string;
  distanciaRota?: { distanciaKm?: number; duracaoMin?: number; distanciaTexto?: string; duracaoTexto?: string };
  faixaAplicada?: string;
  lucroEstimado?: number;
  margemLucro?: number;
  veiculoSugerido?: string;
  instrucoesOperacionaisOS?: string;
}

export interface OSRow {
  id?: string;
  numero?: string;
  data?: string;
  cliente?: string;
  cliente_id?: string;
  unidade?: string;
  centro_custo?: string;
  orcamento_origem?: string;
  prestador?: string;
  veiculo_alocado?: string;
  tipo_operacao?: string;
  modalidade?: string;
  prioridade?: string;
  status?: string;
  responsavel?: string;
  ref_cliente?: string;
  pedido_interno?: string;
  sla_operacao?: string;
  observacoes_gerais?: string;
  comprovante_obrigatorio?: boolean;
  cte_obrigatorio?: boolean;
  xml_obrigatorio?: boolean;
  operacao_dedicada?: boolean;
  romaneio?: string;
  carga_tipo?: string;
  carga_descricao?: string;
  volumes?: number;
  peso?: number;
  cubagem?: number;
  pallets?: number;
  valor_declarado?: number;
  qtd_notas?: number;
  carga_refrigerada?: boolean;
  carga_ajudante?: boolean;
  carga_fragil?: boolean;
  carga_empilhavel?: boolean;
  carga_risco?: boolean;
  conferencia_obrigatoria?: boolean;
  equipamento_obrigatorio?: string;
  condicao_transporte?: string;
  tipo_veiculo?: string;
  veiculo_subcategoria?: string;
  veiculo_carroceria?: string;
  veiculo_termica?: string;
  is_reserva?: boolean;
  retorno_obrigatorio?: boolean;
  data_programada?: string;
  janela_operacional?: string;
  previsao_inicio?: string;
  previsao_termino?: string;
  tipo_escala?: string;
  instrucoes_operacionais?: string;
  observacao_torre?: string;
  tabela_aplicada?: string;
  valor_cliente?: number;
  custo_prestador?: number;
  pedagio?: number;
  ajudante?: number;
  adicionais?: number;
  descontos?: number;
  reembolso_previsto?: number;
  conta_contabil?: string;
  centro_custo_fin?: string;
  status_faturamento?: string;
  status_pagamento?: string;
  condicao_repasse_prestador?: string;
  periodo_repasse?: string;
  data_previsao_repasse?: string;
  email_destinatario?: string;
  whatsapp_destinatario?: string;
  notificar_destinatario?: boolean;
  eventos_tracker?: string;
  distancia_rota?: { distancia_km?: number; duracao_min?: number; distancia_texto?: string; duracao_texto?: string };
  distancia_km?: number;
  carga?: Record<string, unknown>;
  tempo_estimado?: string;
  faixa_aplicada?: string;
  lucro_estimado?: number;
  margem_lucro?: number;
  veiculo_sugerido?: string;
  instrucoes_operacionais_os?: string;
  composicao_financeira?: any;
  created_at?: string;
  updated_at?: string;
}

export const toOSInsert = (form: Partial<OSForm>): Record<string, any> => {
  const d: Record<string, any> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  // Fallbacks obrigatórios
  const s = (v: any) => v || "";
  const n = (v: any) => Number(v) || 0;
  const b = (v: any) => !!v;

    if (has(form.numero)) d.numero = s(form.numero);
    if (has(form.data)) d.data = safeDate(form.data);
    if (form.clienteId) d.cliente_id = form.clienteId;
    if (form.cliente && /^[0-9a-f-]{36}$/.test(form.cliente)) d.cliente = form.cliente;
    if (has(form.unidade)) d.unidade = s(form.unidade);
    if (has(form.centroCusto)) d.centro_custo = s(form.centroCusto);
    if (form.orcamentoOrigem) d.orcamento_origem = form.orcamentoOrigem;
    if (form.prestador && /^[0-9a-f-]{36}$/.test(form.prestador)) d.prestador = form.prestador;
    if ((form as any).prestadorId) d.prestador_id = (form as any).prestadorId;
    if (form.veiculoAlocado) d.veiculo_alocado = form.veiculoAlocado;
    if (has(form.tipoOperacao)) d.tipo_operacao = s(form.tipoOperacao);
    if (has(form.modalidade)) d.modalidade = s(form.modalidade);
    if (has(form.prioridade)) d.prioridade = s(form.prioridade);
    if (has(form.status)) d.status = s(form.status);
    // if (has(form.responsavel)) d.responsavel = s(form.responsavel); // TODO: Add column
    // if (has(form.refCliente)) d.ref_cliente = s(form.refCliente); // TODO: Add column
    // if (has(form.pedidoInterno)) d.pedido_interno = s(form.pedidoInterno); // TODO: Add column
    // if (has(form.slaOperacao)) d.sla_operacao = s(form.slaOperacao); // TODO: Add column
    if (has(form.observacoesGerais)) d.observacoes_gerais = s(form.observacoesGerais);
    if (has(form.comprovanteObrigatorio)) d.comprovante_obrigatorio = b(form.comprovanteObrigatorio);
    if (has(form.cteObrigatorio)) d.cte_obrigatorio = b(form.cteObrigatorio);
    if (has(form.xmlObrigatorio)) d.xml_obrigatorio = b(form.xmlObrigatorio);
    if (has(form.operacaoDedicada)) d.operacao_dedicada = b(form.operacaoDedicada);

    if (has(form.cargaTipo)) d.carga_tipo = s(form.cargaTipo);
  if ((form as any).carga) {
    const c = (form as any).carga;
    if (c.descricao) d.carga_descricao = c.descricao;
    d.carga = {
      tipo: c.tipo || "",
      descricao: c.descricao || "",
      volumes: c.volumes || 0,
      peso: c.peso || 0,
      cubagem: c.cubagem || 0,
      pallets: c.pallets || 0,
      valorDeclarado: c.valorDeclarado || 0,
      qtdNotas: c.qtdNotas || 0,
      refrigerada: c.refrigerada || false,
      ajudante: c.ajudante || false,
      fragil: c.fragil || false,
      empilhavel: c.empilhavel !== false,
      risco: c.risco || false,
      perigosa: c.perigosa || false,
      controlada: c.controlada || false,
      conferencia: c.conferencia || false,
      equipamento: c.equipamento || "",
      condicao: c.condicao || "",
      comprimento: c.comprimento || 0,
      largura: c.largura || 0,
      altura: c.altura || 0,
      pesoPorVolume: c.pesoPorVolume || 0,
      temperaturaMinima: c.temperaturaMinima || 0,
      temperaturaMaxima: c.temperaturaMaxima || 0,
      observacoesCarga: c.observacoesCarga || "",
      // ETAPA-1: documentos fiscais exigidos (override operacional) no jsonb de carga
      documentosFiscais: c.documentosFiscais || null,
      // ETAPA-2: Portador Externo/Avulso persistido no mesmo JSONB de carga
      portadorExterno: c.portadorExterno || null,
      // Condição/previsão de pagamento ao prestador (metadata no JSONB de carga).
      condicaoPagamentoPrestador:
        form.condicaoPagamentoPrestador ?? c.condicaoPagamentoPrestador ?? null,
      previsaoPagamentoPrestador:
        form.previsaoPagamentoPrestador ?? c.previsaoPagamentoPrestador ?? null,
      // Aliases snake_case (contrato App/legado: metadata.condicao_pagamento_prestador).
      condicao_pagamento_prestador:
        form.condicaoPagamentoPrestador ?? c.condicaoPagamentoPrestador ?? null,
      previsao_pagamento_prestador:
        form.previsaoPagamentoPrestador ?? c.previsaoPagamentoPrestador ?? null,
    };
  }

    if (form.veiculoTipo) d.tipo_veiculo = form.veiculoTipo;
    if (has(form.veiculoSubcategoria)) d.veiculo_subcategoria = s(form.veiculoSubcategoria);
    if (has(form.veiculoCarroceria)) d.veiculo_carroceria = s(form.veiculoCarroceria);
    if (has(form.veiculoTermica)) d.veiculo_termica = s(form.veiculoTermica);
    if (form.veiculoPlaca) d.placa_alocada = form.veiculoPlaca;
    if (has(form.isReserva)) d.is_reserva = b(form.isReserva);
    if (has(form.retornoObrigatorio)) d.retorno_obrigatorio = b(form.retornoObrigatorio);
  
  // Campos de agendamento - usar apenas campos que existem no banco
    if (has(form.dataAgendada)) d.data_agendada = safeDate(form.dataAgendada);
    if (has(form.observacaoAgendamento)) d.observacao_agendamento = s(form.observacaoAgendamento);

    if (has(form.dataProgramada)) d.data_programada = safeDate(form.dataProgramada);
    if (has(form.janelaOperacional)) d.janela_operacional = s(form.janelaOperacional);
    if (has(form.previsaoInicio)) d.previsao_inicio = safeDate(form.previsaoInicio);
    if (has(form.previsaoTermino)) d.previsao_termino = safeDate(form.previsaoTermino);
    if (has(form.tipoEscala)) d.tipo_escala = s(form.tipoEscala);
    if (has(form.instrucoesOperacionais)) d.instrucoes_operacionais = s(form.instrucoesOperacionais);
    if (has(form.observacaoTorre)) d.observacao_torre = s(form.observacaoTorre);

    if (has(form.tabelaAplicada)) d.tabela_aplicada = s(form.tabelaAplicada);
    if (has(form.romaneio)) d.romaneio = s(form.romaneio);
    if (has(form.valorCliente)) d.valor_cliente = n(form.valorCliente);
    if (has(form.custoPrestador)) d.custo_prestador = n(form.custoPrestador);
    if (has(form.pedagio)) d.pedagio = n(form.pedagio);
    if (has(form.ajudante)) d.ajudante = n(form.ajudante);
    if (has(form.adicionais)) d.adicionais = n(form.adicionais);
    if (has(form.descontos)) d.descontos = n(form.descontos);
    if (has(form.reembolsoPrevisto)) d.reembolso_previsto = n(form.reembolsoPrevisto);
    if (has(form.contaContabil)) d.conta_contabil = s(form.contaContabil);
    if (has(form.centroCustoFin)) d.centro_custo_fin = s(form.centroCustoFin);
    if (has(form.statusFaturamento)) d.status_faturamento = s(form.statusFaturamento);
    if (has(form.statusPagamento)) d.status_pagamento = s(form.statusPagamento);
    // ETAPA-3 — Condição de repasse ao prestador (vencimento do financeiro_pagar).
    if (has(form.condicaoRepassePrestador)) d.condicao_repasse_prestador = s(form.condicaoRepassePrestador);
    if (has(form.periodoRepasse)) d.periodo_repasse = s(form.periodoRepasse);
    if (has(form.dataPrevisaoRepasse)) d.data_previsao_repasse = s(form.dataPrevisaoRepasse) || null;

    if (has(form.emailDestinatario)) d.email_destinatario = s(form.emailDestinatario);
    if (has(form.whatsappDestinatario)) d.whatsapp_destinatario = s(form.whatsappDestinatario);
    if (has(form.notificarDestinatario)) d.notificar_destinatario = b(form.notificarDestinatario);
    if (has(form.eventosTracker)) d.eventos_tracker = s(form.eventosTracker);

    if (has(form.faixaAplicada)) d.faixa_aplicada = s(form.faixaAplicada);
    if (has(form.lucroEstimado)) d.lucro_estimado = n(form.lucroEstimado);
    if (has(form.margemLucro)) d.margem_lucro = n(form.margemLucro);
    if (has(form.veiculoSugerido)) d.veiculo_sugerido = s(form.veiculoSugerido);
    if (has(form.instrucoesOperacionaisOS)) d.instrucoes_operacionais_os = s(form.instrucoesOperacionaisOS);

    if (has(form.recebedorNome)) d.recebedor_nome = s(form.recebedorNome);
    if (has(form.recebedorDocumento)) d.recebedor_documento = s(form.recebedorDocumento);
  if (has(form.localizacaoEntregaJson)) d.localizacao_entrega_json = form.localizacaoEntregaJson;

  // Campos não mapeados no OSForm mas presentes no OrdemServico
  if ((form as any).enderecos) {
    (d as any).enderecos = ((form as any).enderecos).map((e: any, idx: number) => ({
      sequencia: idx + 1,
      ordem: idx + 1,
      tipo: e.tipo || "coleta",
      cep: e.cep || "",
      logradouro: e.logradouro || "",
      numero: e.numero || "",
      complemento: e.complemento || "",
      bairro: e.bairro || "",
      cidade: e.cidade || "",
      estado: e.estado || "",
      uf: e.estado || "",
      referencia: e.referencia || e.instrucoes || "",
      nomeLocal: e.nomeLocal || "",
      nome_local: e.nomeLocal || "",
      responsavel: e.responsavel || "",
      telefone: e.telefone || "",
      // ETAPA-5 — rastreio oficial por parada persistido no JSONB da OS.
      telefoneRastreio: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      telefone_rastreio: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      numeroWhatsApp: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      numero_whatsapp: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      contatoTelefone: e.contatoTelefone || e.telefone || "",
      contato_telefone: e.contatoTelefone || e.telefone || "",
      email: e.email || "",
      enviarWhatsApp: e.enviarWhatsApp || false,
      notificarWhatsApp: e.notificarWhatsApp || false,
      notificar_whatsapp: e.notificarWhatsApp || false,
      canal: e.enviarWhatsApp ? "whatsapp" : "email",
      janelaInicio: e.janelaInicio || "",
      janela_inicio: e.janelaInicio || "",
      janelaFim: e.janelaFim || "",
      janela_fim: e.janelaFim || "",
      observacaoPonto: e.observacaoPonto || "",
      observacao: e.observacaoPonto || "",
      setor: e.setor || "",
      ramal: e.ramal || "",
      instrucoes: e.instrucoes || e.referencia || "",
      portaria: e.portaria || "",
      doca: e.doca || "",
      procedimentoEntrada: e.procedimentoEntrada || "",
      procedimento_entrada: e.procedimentoEntrada || "",
      procedimentoSaida: e.procedimentoSaida || "",
      procedimento_saida: e.procedimentoSaida || "",
      estacionamento: e.estacionamento || "",
      documentoNecessario: e.documentoNecessario || "",
      documento_necessario: e.documentoNecessario || "",
      codigoAcesso: e.codigoAcesso || "",
      codigo_acesso: e.codigoAcesso || "",
      exigenciaEpi: e.exigenciaEpi || false,
      exigencia_epi: e.exigenciaEpi || false,
      exigeAjudante: e.exigeAjudante || false,
      exige_ajudante: e.exigeAjudante || false,
      restricaoVeiculo: e.restricaoVeiculo || "",
      restricao_veiculo: e.restricaoVeiculo || "",
      restricaoAltura: e.restricaoAltura || "",
      restricao_altura: e.restricaoAltura || "",
      outrasRestricoes: e.outrasRestricoes || "",
      outras_restricoes: e.outrasRestricoes || "",
      contatoNome: e.contatoNome || e.contato || "",
      contato_nome: e.contatoNome || e.contato || "",
      statusPonto: e.statusPonto || "pendente",
      status_ponto: e.statusPonto || "pendente",
      agendamento: e.agendamento || false,
      latitude: e.latitude || null,
      longitude: e.longitude || null,
      endereco: e.endereco || "",
      enderecoFormatado: e.enderecoFormatado || e.endereco || "",
    }));
  }
  if ((form as any).historico) (d as any).historico = (form as any).historico;
  if ((form as any).distanciaRota) {
    (d as any).distancia_rota = {
      distancia_km: (form as any).distanciaRota?.distanciaKm,
      duracao_min: (form as any).distanciaRota?.duracaoMin,
      distancia_texto: (form as any).distanciaRota?.distanciaTexto,
      duracao_texto: (form as any).distanciaRota?.duracaoTexto,
      tipo_rota: (form as any).tipoRota || undefined,
      alternativas: (form as any).distanciaAlternativas || undefined,
    };
  }
  if ((form as any).motivoAjusteManual) {
    if (!(d as any).distancia_rota) (d as any).distancia_rota = {};
    (d as any).distancia_rota.ajuste_manual = {
      motivo: (form as any).motivoAjusteManual,
      tabela_original: (form as any).tabelaOriginal || null,
      veiculo_original: (form as any).veiculoTipoOriginal || null,
      valor_cliente_original: (form as any).valorClienteOriginal ?? null,
      custo_prestador_original: (form as any).custoPrestadorOriginal ?? null,
      usuario: (form as any).usuarioAjusteManual || "Operador",
      data: (form as any).dataAjusteManual || new Date().toISOString(),
    };
  }

  // `ordens_servico.created_at`/`updated_at` são timestamp WITHOUT time zone:
  // gravar UTC (`toISOString`) somava +3h na tela. Persistimos o horário local SP.
  d.created_at = agoraSaoPauloISO();
  d.updated_at = agoraSaoPauloISO();

  return d;
};

export const toOSUpdate = (form: Partial<OSForm>): Record<string, any> => {
  const payload = toOSInsert(form);
  delete payload.created_at;
  delete payload.id;
  payload.updated_at = agoraSaoPauloISO();
  return payload;
};

/**
 * Distância (km) da OS — prioriza a coluna dedicada e cai para
 * `distancia_rota`, `carga.distancia_km` e (OS antigas) o texto das
 * observações ("Distância estimada: 22.6 km").
 */
const extrairDistanciaKmOS = (item: OSRow): number => {
  const candidatos = [
    Number(item.distancia_km),
    Number(item.distancia_rota?.distancia_km),
    Number(item.carga?.distancia_km),
  ];
  for (const n of candidatos) {
    if (Number.isFinite(n) && n > 0) return n;
  }
  const match = String(item.observacoes_gerais || "").match(
    /Dist[âa]ncia estimada:\s*([\d.,]+)\s*km/i,
  );
  if (match) {
    const n = Number(match[1].replace(",", "."));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
};

export const fromOSRow = (item: OSRow): OSForm => ({
  id: item.id,
  numero: item.numero || "",
  data: item.data || new Date().toISOString().split("T")[0],
  createdAt: item.created_at,
  distanciaKm: extrairDistanciaKmOS(item),
  tempoEstimado: item.tempo_estimado || item.distancia_rota?.duracao_texto || "",
  cliente: item.cliente || "",
  clienteId: item.cliente_id || undefined,
  unidade: item.unidade || "",
  centroCusto: item.centro_custo || item.centroCusto || "",
  orcamentoOrigem: item.orcamento_origem || item.orcamentoOrigem,
  prestador: item.prestador || "",
  veiculoAlocado: item.veiculo_alocado || item.veiculoAlocado,
  tipoOperacao: item.tipo_operacao || item.tipoOperacao,
  modalidade: item.modalidade || "",
  prioridade: item.prioridade || "normal",
  status: item.status || "em_analise",
  responsavel: item.responsavel || "",
  refCliente: item.ref_cliente || item.refCliente,
  pedidoInterno: item.pedido_interno || item.pedidoInterno,
  slaOperacao: item.sla_operacao || item.slaOperacao,
  observacoesGerais: item.observacoes_gerais || item.observacoesGerais,
  comprovanteObrigatorio: item.comprovante_obrigatorio ?? item.comprovanteObrigatorio ?? false,
  cteObrigatorio: item.cte_obrigatorio ?? item.cteObrigatorio ?? false,
  xmlObrigatorio: item.xml_obrigatorio ?? item.xmlObrigatorio ?? false,
  operacaoDedicada: item.operacao_dedicada ?? item.operacaoDedicada ?? false,
  // Priorizar objeto carga JSONB, com fallback para campos antigos
  carga: (item as any).carga || {
    tipo: item.carga_tipo || item.cargaTipo || "",
    descricao: item.carga_descricao || item.cargaDescricao || "",
    volumes: item.volumes ?? item.volumes ?? 0,
    peso: item.peso ?? item.peso ?? 0,
    cubagem: item.cubagem ?? item.cubagem ?? 0,
    pallets: item.pallets ?? item.pallets ?? 0,
    valorDeclarado: item.valor_declarado ?? item.valorDeclarado ?? 0,
    qtdNotas: item.qtd_notas ?? item.qtdNotas ?? 0,
    refrigerada: item.carga_refrigerada ?? item.cargaRefrigerada ?? false,
    ayudante: item.carga_ajudante ?? item.cargaAjudante ?? false,
    fragil: item.carga_fragil ?? item.cargaFragil ?? false,
    empilhavel: item.carga_empilhavel ?? item.cargaEmpilhavel ?? true,
    risco: item.carga_risco ?? item.cargaRisco ?? false,
    conferencia: item.conferencia_obrigatoria ?? item.conferenciasObrigatoria ?? false,
    equipamento: item.equipamento_obrigatorio || item.equipamentoObrigatorio || "",
    condicao: item.condicao_transporte || item.condicaoTransporte || "",
    comprimento: (item as any).carga?.comprimento || 0,
    largura: (item as any).carga?.largura || 0,
    altura: (item as any).carga?.altura || 0,
    pesoPorVolume: (item as any).carga?.pesoPorVolume || 0,
    temperaturaMinima: (item as any).carga?.temperaturaMinima || 0,
    temperaturaMaxima: (item as any).carga?.temperaturaMaxima || 0,
    observacoesCarga: (item as any).carga?.observacoesCarga || ""
  },
  veiculoTipo: item.tipo_veiculo || item.veiculoTipo,
  veiculoSubcategoria: item.veiculo_subcategoria || item.veiculoSubcategoria,
  veiculoCarroceria: item.veiculo_carroceria || item.veiculoCarroceria,
  veiculoTermica: item.veiculo_termica || item.veiculoTermica,
  veiculoPlaca: item.placa_alocada || item.veiculo_placa || item.veiculoPlaca,
  isReserva: item.is_reserva ?? item.isReserva ?? false,
  retornoObrigatorio: item.retorno_obrigatorio ?? item.retornoObrigatorio ?? false,
  // agendado removido - usar dataProgramada/dataAgendada para controle
  dataAgendada: item.data_agendada || item.dataAgendada,
  observacaoAgendamento: item.observacao_agendamento || item.observacaoAgendamento,
  dataProgramada: item.data_programada || item.dataProgramada,
  janelaOperacional: item.janela_operacional || item.janelaOperacional,
  previsaoInicio: item.previsao_inicio || item.previsaoInicio,
  previsaoTermino: item.previsao_termino || item.previsaoTermino,
  tipoEscala: item.tipo_escala || item.tipoEscala,
  instrucoesOperacionais: item.instrucoes_operacionais || item.instrucoesOperacionais,
  observacaoTorre: item.observacao_torre || item.observacaoTorre,
  tabelaAplicada: item.tabela_aplicada || item.tabelaAplicada,
  romaneio: item.romaneio || (item as any).romaneio,
  valorCliente: item.valor_cliente ?? item.valorCliente ?? 0,
  custoPrestador: item.custo_prestador ?? item.custoPrestador ?? (item as any).carga?.custoPrestador ?? 0,
  pedagio: item.pedagio ?? item.pedagio ?? 0,
  ajudante: item.ajudante ?? item.ajudante ?? 0,
  adicionais: item.adicionais ?? item.adicionais ?? 0,
  descontos: item.descontos ?? item.descontos ?? 0,
  reembolsoPrevisto: item.reembolso_previsto ?? item.reembolsoPrevisto ?? 0,
  contaContabil: item.conta_contabil || item.contaContabil,
  centroCustoFin: item.centro_custo_fin || item.centroCustoFin,
  statusFaturamento: item.status_faturamento || item.statusFaturamento,
  statusPagamento: item.status_pagamento || item.statusPagamento,
  // ETAPA-3 — Condição de repasse ao prestador.
  condicaoRepassePrestador: (item.condicao_repasse_prestador || item.condicaoRepassePrestador) as
    | "avista"
    | "faturado"
    | undefined,
  periodoRepasse: item.periodo_repasse || item.periodoRepasse,
  dataPrevisaoRepasse: item.data_previsao_repasse || item.dataPrevisaoRepasse,
  // Condição/previsão granular ao prestador (jsonb carga; fallback derivado).
  condicaoPagamentoPrestador:
    ((item as any).carga?.condicaoPagamentoPrestador as string | undefined) ||
    ((item as any).carga?.condicao_pagamento_prestador as string | undefined) ||
    codigoDeCondicaoRepasse(item.condicao_repasse_prestador, item.periodo_repasse),
  previsaoPagamentoPrestador:
    ((item as any).carga?.previsaoPagamentoPrestador as string | undefined) ||
    ((item as any).carga?.previsao_pagamento_prestador as string | undefined) ||
    obterOpcaoCondicaoPagamento(
      codigoDeCondicaoRepasse(item.condicao_repasse_prestador, item.periodo_repasse),
    ).previsaoTexto,
  emailDestinatario: item.email_destinatario || item.emailDestinatario,
  whatsappDestinatario: item.whatsapp_destinatario || item.whatsappDestinatario,
  notificarDestinatario: item.notificar_destinatario ?? item.notificarDestinatario ?? false,
  eventosTracker: item.eventos_tracker || item.eventosTracker,
  recebedorNome: item.recebedor_nome || item.recebedorNome,
  recebedorDocumento: item.recebedor_documento || item.recebedorDocumento,
  localizacaoEntregaJson: item.localizacao_entrega_json || item.localizacaoEntregaJson,
  faixaAplicada: item.faixa_aplicada || item.faixaAplicada,
  lucroEstimado: item.lucro_estimado || item.lucroEstimado,
  margemLucro: item.margem_lucro || item.margemLucro,
  veiculoSugerido: item.veiculo_sugerido || item.veiculoSugerido,
  instrucoesOperacionaisOS: item.instrucoes_operacionais_os || item.instrucoesOperacionaisOS,
  // P3 - Roteirizacao e ajuste manual (salvos dentro de distancia_rota JSONB existente)
  tipoRota: ((item as any).distancia_rota?.tipo_rota) || (item as any).tipo_rota_selecionada || (item as any).tipoRota || undefined,
  distanciaAlternativas: ((item as any).distancia_rota?.alternativas) || (item as any).distancia_alternativas || (item as any).distanciaAlternativas || undefined,
  veiculoTipoOriginal: ((item as any).distancia_rota?.ajuste_manual?.veiculo_original) || (item as any).ajuste_manual?.veiculo_original || undefined,
  tabelaOriginal: ((item as any).distancia_rota?.ajuste_manual?.tabela_original) || (item as any).ajuste_manual?.tabela_original || undefined,
  valorClienteOriginal: ((item as any).distancia_rota?.ajuste_manual?.valor_cliente_original) ?? (item as any).ajuste_manual?.valor_cliente_original ?? undefined,
  custoPrestadorOriginal: ((item as any).distancia_rota?.ajuste_manual?.custo_prestador_original) ?? (item as any).ajuste_manual?.custo_prestador_original ?? undefined,
  motivoAjusteManual: ((item as any).distancia_rota?.ajuste_manual?.motivo) || (item as any).ajuste_manual?.motivo || undefined,
  usuarioAjusteManual: ((item as any).distancia_rota?.ajuste_manual?.usuario) || (item as any).ajuste_manual?.usuario || undefined,
  dataAjusteManual: ((item as any).distancia_rota?.ajuste_manual?.data) || (item as any).ajuste_manual?.data || undefined,
  // Composição Financeira (pode vir via join ou separado)
  composicaoFinanceira: item.composicao_financeira || (item as any).composicaoFinanceira || undefined,
});

// ---------------- ORÇAMENTOS/PROPOSTAS ----------------

export interface OrcamentoForm {
  id?: string;
  numero?: string;
  cliente?: string;
  clienteId?: string;
  clienteCnpj?: string;
  unidade?: string;
  centroCusto?: string;
  responsavel?: string;
  dataEmissao?: string;
  validade?: string;
  tipoOperacao?: string;
  modalidade?: string;
  prioridade?: string;
  pedidoInterno?: string;
  observacoesGerais?: string;
  status?: string;
  cargaDescricao?: string;
  cargaVolumes?: number;
  cargaPeso?: number;
  cargaCubagem?: number;
  cargaPallets?: number;
  cargaValorDeclarado?: number;
  cargaRefrigerado?: boolean;
  cargaAjudante?: boolean;
  cargaObservacoes?: string;
  veiculoTipo?: string;
  veiculoSubcategoria?: string;
  veiculoCarroceria?: string;
  valorBase?: number;
  pedagio?: number;
  adicionais?: number;
  descontos?: number;
  valorFinal?: number;
  custoEstimado?: number;
  historico?: { data: string; acao: string; usuario: string }[];
}

export interface OrcamentoRow {
  id?: string;
  numero?: string;
  cliente?: string;
  cliente_id?: string;
  cliente_cnpj?: string;
  unidade?: string;
  centro_custo?: string;
  responsavel?: string;
  data_emissao?: string;
  validade?: string;
  tipo_operacao?: string;
  modalidade?: string;
  prioridade?: string;
  pedido_interno?: string;
  observacoes_gerais?: string;
  status?: string;
  carga_descricao?: string;
  carga_volumes?: number;
  carga_peso?: number;
  carga_cubagem?: number;
  carga_pallets?: number;
  carga_valor_declarado?: number;
  carga_refrigerado?: boolean;
  carga_ajudante?: boolean;
  carga_observacoes?: string;
  tipo_veiculo?: string;
  veiculo_subcategoria?: string;
  veiculo_carroceria?: string;
  valor_base?: number;
  pedagio?: number;
  adicionais?: number;
  descontos?: number;
  valor_final?: number;
  custo_estimado?: number;
  historico?: { data: string; acao: string; usuario: string }[];
  created_at?: string;
  updated_at?: string;
}

export const toOrcamentoInsert = (form: Partial<OrcamentoForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";

  if (has(form.numero)) d.numero = form.numero;
  if (has(form.cliente)) d.cliente = form.cliente;
  if (has(form.clienteId)) d.cliente_id = form.clienteId;
  if (has(form.clienteCnpj)) d.cliente_cnpj = form.clienteCnpj;
  if (has(form.unidade)) d.unidade = form.unidade;
  if (has(form.centroCusto)) d.centro_custo = form.centroCusto;
  if (has(form.responsavel)) d.responsavel = form.responsavel;
  if (has(form.dataEmissao)) d.data_emissao = form.dataEmissao;
  d.validade = has(form.validade) ? form.validade : null;
  if (has(form.tipoOperacao)) d.tipo_operacao = form.tipoOperacao;
  if (has(form.modalidade)) d.modalidade = form.modalidade;
  if (has(form.prioridade)) d.prioridade = form.prioridade;
  // pedido_interno (coluna existente em produção) — vincula o orçamento à cotação
  if (has(form.pedidoInterno)) d.pedido_interno = form.pedidoInterno;
  if (has(form.observacoesGerais)) d.observacoes_gerais = form.observacoesGerais;
  if (has(form.status)) d.status = form.status;

  if (has(form.cargaDescricao)) d.carga_descricao = form.cargaDescricao;
  if (has(form.cargaVolumes)) d.carga_volumes = form.cargaVolumes;
  if (has(form.cargaPeso)) d.carga_peso = form.cargaPeso;
  if (has(form.cargaCubagem)) d.carga_cubagem = form.cargaCubagem;
  if (has(form.cargaPallets)) d.carga_pallets = form.cargaPallets;
  if (has(form.cargaValorDeclarado)) d.carga_valor_declarado = form.cargaValorDeclarado;
  if (has(form.cargaRefrigerado)) d.carga_refrigerado = form.cargaRefrigerado;
  if (has(form.cargaAjudante)) d.carga_ajudante = form.cargaAjudante;
  if (has(form.cargaObservacoes)) d.carga_observacoes = form.cargaObservacoes;

  if (has(form.veiculoTipo)) d.tipo_veiculo = form.veiculoTipo;
  if (has(form.veiculoSubcategoria)) d.veiculo_subcategoria = form.veiculoSubcategoria;
  if (has(form.veiculoCarroceria)) d.veiculo_carroceria = form.veiculoCarroceria;

  if (has(form.valorBase)) d.valor_base = form.valorBase;
  if (has(form.pedagio)) d.pedagio = form.pedagio;
  if (has(form.adicionais)) d.adicionais = form.adicionais;
  if (has(form.descontos)) d.descontos = form.descontos;
  if (has(form.valorFinal)) d.valor_final = form.valorFinal;
  if (has(form.custoEstimado)) d.custo_estimado = form.custoEstimado;

  if (form.historico) d.historico = form.historico;

  // Campos não mapeados no OrcamentoForm mas presentes no Orcamento
  // enderecos, carga, veiculo, valores, distancia_rota, frete_sugerido, motivoReprovacao
  if ((form as any).enderecos) {
    (d as any).enderecos = ((form as any).enderecos).map((e: any, idx: number) => ({
      sequencia: idx + 1,
      ordem: idx + 1,
      tipo: e.tipo || "coleta",
      cep: e.cep || "",
      logradouro: e.logradouro || "",
      numero: e.numero || "",
      complemento: e.complemento || "",
      bairro: e.bairro || "",
      cidade: e.cidade || "",
      estado: e.estado || "",
      uf: e.estado || "",
      referencia: e.referencia || e.instrucoes || "",
      nomeLocal: e.nomeLocal || "",
      nome_local: e.nomeLocal || "",
      responsavel: e.responsavel || "",
      telefone: e.telefone || "",
      // ETAPA-5 — telefone oficial do rastreio por parada (fallback contato).
      telefoneRastreio: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      telefone_rastreio: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      numeroWhatsApp: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      numero_whatsapp: e.telefoneRastreio || e.telefone || e.contatoTelefone || "",
      email: e.email || "",
      enviarWhatsApp: e.enviarWhatsApp || false,
      notificarWhatsApp: e.notificarWhatsApp || false,
      notificar_whatsapp: e.notificarWhatsApp || false,
      canal: e.enviarWhatsApp ? "whatsapp" : "email",
      janelaInicio: e.janelaInicio || "",
      janela_inicio: e.janelaInicio || "",
      janelaFim: e.janelaFim || "",
      janela_fim: e.janelaFim || "",
      observacaoPonto: e.observacaoPonto || "",
      observacao: e.observacaoPonto || "",
      // ETAPA-4 — dados operacionais do local exigidos na tela de tarefas do App.
      setor: e.setor || "",
      ramal: e.ramal || "",
      instrucoes: e.instrucoes || e.referencia || "",
      portaria: e.portaria || "",
      doca: e.doca || "",
      procedimentoEntrada: e.procedimentoEntrada || "",
      procedimento_entrada: e.procedimentoEntrada || "",
      procedimentoSaida: e.procedimentoSaida || "",
      procedimento_saida: e.procedimentoSaida || "",
      estacionamento: e.estacionamento || "",
      documentoNecessario: e.documentoNecessario || "",
      documento_necessario: e.documentoNecessario || "",
      codigoAcesso: e.codigoAcesso || "",
      codigo_acesso: e.codigoAcesso || "",
      exigenciaEpi: e.exigenciaEpi || false,
      exigencia_epi: e.exigenciaEpi || false,
      exigeAjudante: e.exigeAjudante || false,
      exige_ajudante: e.exigeAjudante || false,
      restricaoVeiculo: e.restricaoVeiculo || "",
      restricao_veiculo: e.restricaoVeiculo || "",
      restricaoAltura: e.restricaoAltura || "",
      restricao_altura: e.restricaoAltura || "",
      outrasRestricoes: e.outrasRestricoes || "",
      outras_restricoes: e.outrasRestricoes || "",
      contatoNome: e.contatoNome || e.contato || "",
      contato_nome: e.contatoNome || e.contato || "",
      contatoTelefone: e.contatoTelefone || "",
      telefone_contato: e.contatoTelefone || "",
      statusPonto: e.statusPonto || "pendente",
      status_ponto: e.statusPonto || "pendente",
      agendamento: e.agendamento || false,
      latitude: e.latitude || null,
      longitude: e.longitude || null,
      endereco: e.endereco || ""
    }));
  }
  if ((form as any).carga) (d as any).carga = (form as any).carga;
  if ((form as any).veiculo) (d as any).veiculo = (form as any).veiculo;
  if ((form as any).valores) {
    // TMS-COM-ORC-02 — o JSONB `valores` é a fonte canônica; as colunas
    // dedicadas valor_base/valor_final ESPELHAM os valores canônicos
    // (sem segunda regra de cálculo).
    const v = (form as any).valores as Record<string, unknown>;
    (d as any).valores = v;
    if (v.valorBase !== undefined && v.valorBase !== null) (d as any).valor_base = v.valorBase;
    if (v.valorFinal !== undefined && v.valorFinal !== null) (d as any).valor_final = v.valorFinal;
  }
  if ((form as any).distancia_rota) (d as any).distancia_rota = (form as any).distancia_rota;
  if ((form as any).frete_sugerido) (d as any).frete_sugerido = (form as any).frete_sugerido;
  if ((form as any).motivoReprovacao) (d as any).motivo_reprovacao = (form as any).motivoReprovacao;
  // Vínculo OS gerada
  if ((form as any).osVinculadaId) (d as any).os_vinculada_id = (form as any).osVinculadaId;
  if ((form as any).osVinculadaNumero) (d as any).os_vinculada_numero = (form as any).osVinculadaNumero;


  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toOrcamentoUpdate = (form: Partial<OrcamentoForm>): Record<string, unknown> => {
  const payload = toOrcamentoInsert(form);
  delete payload.created_at;
  delete payload.id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromOrcamentoRow = (item: OrcamentoRow): OrcamentoForm => ({
  id: item.id,
  numero: item.numero || "",
  cliente: item.cliente || "",
  clienteId: item.cliente_id || item.clienteId,
  clienteCnpj: item.cliente_cnpj || item.clienteCnpj || "",
  unidade: item.unidade || "",
  centroCusto: item.centro_custo || item.centroCusto || "",
  responsavel: item.responsavel || "",
  dataEmissao: item.data_emissao || item.dataEmissao,
  validade: item.validade || "",
  tipoOperacao: item.tipo_operacao || item.tipoOperacao,
  modalidade: item.modalidade || "contrato",
  prioridade: item.prioridade || "normal",
  pedidoInterno: item.pedido_interno || item.pedidoInterno,
  observacoesGerais: item.observacoes_gerais || item.observacoesGerais,
  status: item.status || "rascunho",
  cargaDescricao: item.carga_descricao || item.cargaDescricao,
  cargaVolumes: item.carga_volumes ?? item.cargaVolumes ?? 0,
  cargaPeso: item.carga_peso ?? item.cargaPeso ?? 0,
  cargaCubagem: item.carga_cubagem ?? item.cargaCubagem ?? 0,
  cargaPallets: item.carga_pallets ?? item.cargaPallets ?? 0,
  cargaValorDeclarado: item.carga_valor_declarado ?? item.cargaValorDeclarado ?? 0,
  cargaRefrigerado: item.carga_refrigerado ?? item.cargaRefrigerado ?? false,
  cargaAjudante: item.carga_ajudante ?? item.cargaAjudante ?? false,
  cargaObservacoes: item.carga_observacoes || item.cargaObservacoes,
  veiculoTipo: item.tipo_veiculo || item.veiculoTipo,
  veiculoSubcategoria: item.veiculo_subcategoria || item.veiculoSubcategoria,
  veiculoCarroceria: item.veiculo_carroceria || item.veiculoCarroceria,
  valorBase: item.valor_base ?? item.valorBase ?? 0,
  pedagio: item.pedagio ?? item.pedagio ?? 0,
  adicionais: item.adicionais ?? item.adicionais ?? 0,
  descontos: item.descontos ?? item.descontos ?? 0,
  valorFinal: item.valor_final ?? item.valorFinal ?? 0,
  custoEstimado: item.custo_estimado ?? item.custoEstimado ?? 0,
  historico: item.historico || [],
  distancia_rota: (item as any).distancia_rota || undefined,
  frete_sugerido: (item as any).frete_sugerido || undefined,
  // Vínculo OS gerada
  osVinculadaId: (item as any).os_vinculada_id || undefined,
  osVinculadaNumero: (item as any).os_vinculada_numero || undefined,
});

/**
 * TMS-COM-ORC-02 — DB → DOMÍNIO (Orcamento) para a listagem/PDF.
 * Preserva o formato do domínio (valores/enderecos/carga/veiculo) e adiciona os
 * aliases camelCase que a UI/PDF consomem (dataEmissao, clienteCnpj, valorBase,
 * valorFinal, osVinculadaId, osVinculadaNumero) — contrato único de reload.
 */
export const toOrcamentoDomain = (row: Record<string, any>): any => {
  // TMS-ORC-PDF-01 — valores coerentes na leitura (linha legada pode ter
  // valorFinal=0 com valorBase>0; recalcula pela regra canônica, sem alterar o banco).
  const valoresCrus = row.valores && typeof row.valores === "object" ? { ...row.valores } : {};
  if (!(Number(valoresCrus.valorBase) > 0) && Number(row.valor_base) > 0) {
    valoresCrus.valorBase = Number(row.valor_base);
  }
  const persistido = Number(valoresCrus.valorFinal ?? row.valor_final ?? 0);
  const valores = {
    ...valoresCrus,
    valorFinal: resolverValorFinal({ ...valoresCrus, valorFinal: Number.isFinite(persistido) ? persistido : 0 }),
  };
  return {
    ...row,
    valores,
    clienteId: row.cliente_id ?? row.clienteId,
    dataEmissao: row.data_emissao ?? row.dataEmissao ?? "",
    clienteCnpj: row.cliente_cnpj ?? row.clienteCnpj ?? "",
    valorBase: valores.valorBase ?? 0,
    valorFinal: valores.valorFinal ?? 0,
    osVinculadaId: row.os_vinculada_id ?? row.osVinculadaId,
    osVinculadaNumero: row.os_vinculada_numero ?? row.osVinculadaNumero,
  };
};

// ---------------- FINANCEIRO (RECEBER) ----------------

export interface ReceberForm {
  id?: string;
  descricao?: string;
  valor?: number;
  clienteId?: string;
  clienteNome?: string;
  clienteDocumento?: string;
  documento?: string;
  serie?: string;
  osVinculadas?: string;
  os_id?: string;
  contratoVinculado?: string;
  propostaVinculada?: string;
  valorBruto?: number;
  desconto?: number;
  juros?: number;
  multa?: number;
  valorLiquido?: number;
  dataEmissao?: string;
  dataVencimento?: string;
  dataPagamento?: string;
  dataRecebimento?: string;
  status?: string;
  formaRecebimento?: string;
  contaFinanceiraId?: string;
  recorrente?: boolean;
  quantidadeParcelas?: number;
  observacoes?: string;
}

export interface ReceberRow {
  id?: string;
  descricao?: string;
  valor?: number;
  cliente_id?: string;
  cliente_nome?: string;
  cliente_documento?: string;
  documento?: string;
  serie?: string;
  os_vinculadas?: string;
  os_id?: string;
  contrato_vinculado?: string;
  proposta_vinculada?: string;
  valor_bruto?: number;
  desconto?: number;
  juros?: number;
  multa?: number;
  valor_liquido?: number;
  data_emissao?: string;
  data_vencimento?: string;
  data_pagamento?: string;
  data_recebimento?: string;
  status?: string;
  forma_recebimento?: string;
  conta_financeira_id?: string;
  recorrente?: boolean;
  quantidade_parcelas?: number;
  observacoes?: string;
  created_at?: string;
  updated_at?: string;
}

export const toReceberInsert = (form: Partial<ReceberForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.descricao)) d.descricao = form.descricao;
  if (has(form.valor)) d.valor = form.valor;
  if (has(form.clienteId)) d.cliente_id = form.clienteId;
  if (has(form.clienteNome)) d.cliente_nome = form.clienteNome;
  if (has(form.clienteDocumento)) d.cliente_documento = form.clienteDocumento;
  if (has(form.documento)) d.documento = form.documento;
  if (has(form.serie)) d.serie = form.serie;
  if (has(form.osVinculadas)) d.os_vinculadas = form.osVinculadas;
  if (has(form.os_id)) d.os_id = form.os_id;
  if (has(form.contratoVinculado)) d.contrato_vinculado = form.contratoVinculado;
  if (has(form.propostaVinculada)) d.proposta_vinculada = form.propostaVinculada;
  if (has(form.valorBruto)) d.valor_bruto = form.valorBruto;
  if (has(form.desconto)) d.desconto = form.desconto;
  if (has(form.juros)) d.juros = form.juros;
  if (has(form.multa)) d.multa = form.multa;
  if (has(form.valorLiquido)) d.valor_liquido = form.valorLiquido;
  if (has(form.dataEmissao)) d.data_emissao = form.dataEmissao;
  if (has(form.dataVencimento)) d.data_vencimento = form.dataVencimento;
  if (has(form.dataPagamento)) d.data_pagamento = form.dataPagamento;
  if (has(form.dataRecebimento)) d.data_recebimento = form.dataRecebimento;
  if (has(form.status)) d.status = form.status;
  if (has(form.formaRecebimento)) d.forma_recebimento = form.formaRecebimento;
  if (has(form.contaFinanceiraId)) d.conta_financeira_id = form.contaFinanceiraId;
  if (has(form.recorrente)) d.recorrente = form.recorrente;
  if (has(form.quantidadeParcelas)) d.quantidade_parcelas = form.quantidadeParcelas;
  if (has(form.observacoes)) d.observacoes = form.observacoes;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toReceberUpdate = (form: Partial<ReceberForm>): Record<string, unknown> => {
  const payload = toReceberInsert(form);
  delete payload.created_at;
  delete payload.cliente_id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromReceberRow = (item: ReceberRow): ReceberForm => ({
  id: item.id,
  descricao: item.descricao,
  valor: item.valor ?? 0,
  clienteId: item.cliente_id || item.clienteId,
  clienteNome: item.cliente_nome || item.clienteNome || "",
  clienteDocumento: item.cliente_documento || item.clienteDocumento,
  documento: item.documento || "",
  serie: item.serie,
  osVinculadas: item.os_vinculadas || item.osVinculadas,
  os_id: (item as any).os_id,
  contratoVinculado: item.contrato_vinculado || item.contratoVinculado,
  propostaVinculada: item.proposta_vinculada || item.propostaVinculada,
  valorBruto: item.valor_bruto ?? item.valorBruto ?? 0,
  desconto: item.desconto ?? item.desconto ?? 0,
  juros: item.juros ?? item.juros ?? 0,
  multa: item.multa ?? item.multa ?? 0,
  valorLiquido: item.valor_liquido ?? item.valorLiquido ?? 0,
  dataEmissao: item.data_emissao || item.dataEmissao,
  dataVencimento: item.data_vencimento || item.dataVencimento,
  dataPagamento: item.data_pagamento || item.dataPagamento,
  dataRecebimento: item.data_recebimento || item.dataRecebimento,
  status: item.status || "pendente",
  formaRecebimento: item.forma_recebimento || item.formaRecebimento,
  contaFinanceiraId: item.conta_financeira_id || item.contaFinanceiraId,
  recorrente: item.recorrente ?? item.recorrente ?? false,
  quantidadeParcelas: item.quantidade_parcelas ?? item.quantidadeParcelas,
  observacoes: item.observacoes,
});

// ---------------- FINANCEIRO (PAGAR) ----------------

export interface PagarForm {
  id?: string;
  descricao?: string;
  valor?: number;
  fornecedorId?: string;
  fornecedorNome?: string;
  fornecedorDocumento?: string;
  documento?: string;
  tipoDocumento?: string;
  categoriaId?: string;
  planoContaId?: string;
  centroResultadoId?: string;
  unidadeId?: string;
  valorOriginal?: number;
  juros?: number;
  multa?: number;
  desconto?: number;
  valorFinal?: number;
  dataEmissao?: string;
  dataVencimento?: string;
  dataPagamento?: string;
  contaPagadoraId?: string;
  formaPagamento?: string;
  numeroBoleto?: string;
  codigoBarras?: string;
  status?: string;
  despesaFixa?: boolean;
  recorrente?: boolean;
  quantidadeParcelas?: number;
  contratoVinculado?: string;
  osVinculada?: string;
  os_id?: string;
  prestador?: string;
  observacoes?: string;
}

export interface PagarRow {
  id?: string;
  descricao?: string;
  valor?: number;
  fornecedor_id?: string;
  fornecedor_nome?: string;
  fornecedor_documento?: string;
  documento?: string;
  tipo_documento?: string;
  categoria_id?: string;
  plano_conta_id?: string;
  centro_resultado_id?: string;
  unidade_id?: string;
  valor_original?: number;
  juros?: number;
  multa?: number;
  desconto?: number;
  valor_final?: number;
  data_emissao?: string;
  data_vencimento?: string;
  data_pagamento?: string;
  conta_pagadora_id?: string;
  forma_pagamento?: string;
  numero_boleto?: string;
  codigo_barras?: string;
  status?: string;
  despesa_fixa?: boolean;
  recorrente?: boolean;
  quantidade_parcelas?: number;
  contrato_vinculado?: string;
  os_vinculada?: string;
  os_id?: string;
  prestador?: string;
  observacoes?: string;
  created_at?: string;
  updated_at?: string;
}

export const toPagarInsert = (form: Partial<PagarForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.descricao)) d.descricao = form.descricao;
  if (has(form.valor)) d.valor = form.valor;
  if (has(form.fornecedorId)) d.fornecedor_id = form.fornecedorId;
  if (has(form.fornecedorNome)) d.fornecedor_nome = form.fornecedorNome;
  if (has(form.fornecedorDocumento)) d.fornecedor_documento = form.fornecedorDocumento;
  if (has(form.documento)) d.documento = form.documento;
  if (has(form.tipoDocumento)) d.tipo_documento = form.tipoDocumento;
  if (has(form.categoriaId)) d.categoria_id = form.categoriaId;
  if (has(form.planoContaId)) d.plano_conta_id = form.planoContaId;
  if (has(form.centroResultadoId)) d.centro_resultado_id = form.centroResultadoId;
  if (has(form.unidadeId)) d.unidade_id = form.unidadeId;
  if (has(form.valorOriginal)) d.valor_original = form.valorOriginal;
  if (has(form.juros)) d.juros = form.juros;
  if (has(form.multa)) d.multa = form.multa;
  if (has(form.desconto)) d.desconto = form.desconto;
  if (has(form.valorFinal)) d.valor_final = form.valorFinal;
  if (has(form.dataEmissao)) d.data_emissao = form.dataEmissao;
  if (has(form.dataVencimento)) d.data_vencimento = form.dataVencimento;
  if (has(form.dataPagamento)) d.data_pagamento = form.dataPagamento;
  if (has(form.contaPagadoraId)) d.conta_pagadora_id = form.contaPagadoraId;
  if (has(form.formaPagamento)) d.forma_pagamento = form.formaPagamento;
  if (has(form.numeroBoleto)) d.numero_boleto = form.numeroBoleto;
  if (has(form.codigoBarras)) d.codigo_barras = form.codigoBarras;
  if (has(form.status)) d.status = form.status;
  if (has(form.despesaFixa)) d.despesa_fixa = form.despesaFixa;
  if (has(form.recorrente)) d.recorrente = form.recorrente;
  if (has(form.quantidadeParcelas)) d.quantidade_parcelas = form.quantidadeParcelas;
  if (has(form.contratoVinculado)) d.contrato_vinculado = form.contratoVinculado;
  if (has(form.osVinculada)) d.os_vinculada = form.osVinculada;
  if (has(form.os_id)) d.os_id = form.os_id;
  if (has(form.prestador)) d.prestador = form.prestador;
  if (has(form.observacoes)) d.observacoes = form.observacoes;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toPagarUpdate = (form: Partial<PagarForm>): Record<string, unknown> => {
  const payload = toPagarInsert(form);
  delete payload.created_at;
  delete payload.fornecedor_id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromPagarRow = (item: PagarRow): PagarForm => ({
  id: item.id,
  fornecedorId: item.fornecedor_id || item.fornecedorId,
  fornecedorNome: item.fornecedor_nome || item.fornecedorNome || "",
  fornecedorDocumento: item.fornecedor_documento || item.fornecedorDocumento,
  documento: item.documento || "",
  tipoDocumento: item.tipo_documento || item.tipoDocumento,
  categoriaId: item.categoria_id || item.categoriaId,
  planoContaId: item.plano_conta_id || item.planoContaId,
  centroResultadoId: item.centro_resultado_id || item.centroResultadoId,
  unidadeId: item.unidade_id || item.unidadeId,
  valorOriginal: item.valor_original ?? item.valorOriginal ?? 0,
  juros: item.juros ?? item.juros ?? 0,
  multa: item.multa ?? item.multa ?? 0,
  desconto: item.desconto ?? item.desconto ?? 0,
  valorFinal: item.valor_final ?? item.valorFinal ?? 0,
  dataEmissao: item.data_emissao || item.dataEmissao,
  dataVencimento: item.data_vencimento || item.dataVencimento,
  dataPagamento: item.data_pagamento || item.dataPagamento,
  contaPagadoraId: item.conta_pagadora_id || item.contaPagadoraId,
  formaPagamento: item.forma_pagamento || item.formaPagamento,
  numeroBoleto: item.numero_boleto || item.numeroBoleto,
  codigoBarras: item.codigo_barras || item.codigoBarras,
  status: item.status || "pendente",
  despesaFixa: item.despesa_fixa ?? item.despesaFixa ?? false,
  recorrente: item.recorrente ?? item.recorrente ?? false,
  quantidadeParcelas: item.quantidade_parcelas ?? item.quantidadeParcelas,
  contratoVinculado: item.contrato_vinculado || item.contratoVinculado,
  osVinculada: item.os_vinculada || item.osVinculada,
  observacoes: item.observacoes,
});

// ---------------- CONTRATOS ----------------

export interface ContratoForm {
  id?: string;
  modeloId?: string;
  modeloNome?: string;
  prestadorNome?: string;
  clienteNome?: string;
  data?: string;
  status?: string;
  usuario?: string;
}

export interface ContratoRow {
  id?: string;
  modelo_id?: string;
  modelo_nome?: string;
  prestador_nome?: string;
  cliente_nome?: string;
  data?: string;
  status?: string;
  usuario?: string;
  created_at?: string;
  updated_at?: string;
}

export const toContratoInsert = (form: Partial<ContratoForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.modeloId)) d.modelo_id = form.modeloId;
  if (has(form.modeloNome)) d.modelo_nome = form.modeloNome;
  if (has(form.prestadorNome)) d.prestador_nome = form.prestadorNome;
  if (has(form.clienteNome)) d.cliente_nome = form.clienteNome;
  if (has(form.data)) d.data = form.data;
  if (has(form.status)) d.status = form.status;
  if (has(form.usuario)) d.usuario = form.usuario;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toContratoUpdate = (form: Partial<ContratoForm>): Record<string, unknown> => {
  const payload = toContratoInsert(form);
  delete payload.created_at;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromContratoRow = (item: ContratoRow): ContratoForm => ({
  id: item.id,
  modeloId: item.modelo_id || item.modeloId,
  modeloNome: item.modelo_nome || item.modeloNome,
  prestadorNome: item.prestador_nome || item.prestadorNome,
  clienteNome: item.cliente_nome || item.clienteNome,
  data: item.data || "",
  status: item.status || "Aguardando",
  usuario: item.usuario || "",
});

// ---------------- TABELA PRESTADOR ----------------

export interface TabelaPrestadorForm {
  id?: string;
  nome?: string;
  tipoVeiculo?: string;
  regiao?: string;
  valorMinimo?: number;
  kmIncluso?: number;
  valorKm?: number;
  ativo?: boolean;
  prestadorId?: string;
}

export interface TabelaPrestadorRow {
  id?: string;
  nome?: string;
  tipo_veiculo?: string;
  regiao?: string;
  valor_minimo?: number;
  km_incluso?: number;
  valor_km?: number;
  ativo?: boolean;
  prestador_id?: string;
  created_at?: string;
  updated_at?: string;
}

export const toTabelaPrestadorInsert = (form: Partial<TabelaPrestadorForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.nome)) d.nome = form.nome;
  if (has(form.tipoVeiculo)) d.tipo_veiculo = form.tipoVeiculo;
  if (has(form.regiao)) d.regiao = form.regiao;
  if (has(form.valorMinimo)) d.valor_minimo = form.valorMinimo;
  if (has(form.kmIncluso)) d.km_incluso = form.kmIncluso;
  if (has(form.valorKm)) d.valor_km = form.valorKm;
  if (has(form.ativo)) d.ativo = form.ativo;
  if (has(form.prestadorId)) d.prestador_id = form.prestadorId;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toTabelaPrestadorUpdate = (form: Partial<TabelaPrestadorForm>): Record<string, unknown> => {
  const payload = toTabelaPrestadorInsert(form);
  delete payload.created_at;
  delete payload.id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromTabelaPrestadorRow = (item: TabelaPrestadorRow): TabelaPrestadorForm => ({
  id: item.id,
  nome: item.nome || "",
  tipoVeiculo: item.tipo_veiculo || item.tipoVeiculo || "",
  regiao: item.regiao || "",
  valorMinimo: item.valor_minimo ?? item.valorMinimo ?? 0,
  kmIncluso: item.km_incluso ?? item.kmIncluso ?? 0,
  valorKm: item.valor_km ?? item.valorKm ?? 0,
  ativo: item.ativo ?? item.ativo ?? true,
  prestadorId: item.prestador_id || item.prestadorId,
});

// ---------------- COMPOSIÇÃO FINANCEIRA ----------------

export interface ComposicaoFinanceiraForm {
  id?: string;
  osId?: string;
  valorCliente?: number;
  valorPrestador?: number;
  impostos?: number;
  seguro?: number;
  pedagio?: number;
  outros?: number;
  margemBruta?: number;
  margemLiquida?: number;
  percentualMargemBruta?: number;
  percentualMargemLiquida?: number;
  custosOperacionais?: number;
}

export interface ComposicaoFinanceiraRow {
  id?: string;
  os_id?: string;
  valor_cliente?: number;
  valor_prestador?: number;
  impostos?: number;
  seguro?: number;
  pedagio?: number;
  outros?: number;
  margem_bruta?: number;
  margem_liquida?: number;
  percentual_margem_bruta?: number;
  percentual_margem_liquida?: number;
  custos_operacionais?: number;
  created_at?: string;
  updated_at?: string;
}

export const toComposicaoFinanceiraInsert = (form: Partial<ComposicaoFinanceiraForm>): Record<string, unknown> => {
  const d: Record<string, unknown> = {};
  const has = (v: unknown) => v !== undefined && v !== null;

  if (has(form.osId)) d.os_id = form.osId;
  if (has(form.valorCliente)) d.valor_cliente = form.valorCliente;
  if (has(form.valorPrestador)) d.valor_prestador = form.valorPrestador;
  if (has(form.impostos)) d.impostos = form.impostos;
  if (has(form.seguro)) d.seguro = form.seguro;
  if (has(form.pedagio)) d.pedagio = form.pedagio;
  if (has(form.outros)) d.outros = form.outros;
  if (has(form.margemBruta)) d.margem_bruta = form.margemBruta;
  if (has(form.margemLiquida)) d.margem_liquida = form.margemLiquida;
  if (has(form.percentualMargemBruta)) d.percentual_margem_bruta = form.percentualMargemBruta;
  if (has(form.percentualMargemLiquida)) d.percentual_margem_liquida = form.percentualMargemLiquida;
  if (has(form.custosOperacionais)) d.custos_operacionais = form.custosOperacionais;

  d.created_at = new Date().toISOString();
  d.updated_at = new Date().toISOString();

  return d;
};

export const toComposicaoFinanceiraUpdate = (form: Partial<ComposicaoFinanceiraForm>): Record<string, unknown> => {
  const payload = toComposicaoFinanceiraInsert(form);
  delete payload.created_at;
  delete payload.id;
  delete payload.os_id;
  payload.updated_at = new Date().toISOString();
  return payload;
};

export const fromComposicaoFinanceiraRow = (item: ComposicaoFinanceiraRow): ComposicaoFinanceiraForm => ({
  id: item.id,
  osId: item.os_id || item.osId,
  valorCliente: item.valor_cliente ?? item.valorCliente ?? 0,
  valorPrestador: item.valor_prestador ?? item.valorPrestador ?? 0,
  impostos: item.impostos ?? item.impostos ?? 0,
  seguro: item.seguro ?? item.seguro ?? 0,
  pedagio: item.pedagio ?? item.pedagio ?? 0,
  outros: item.outros ?? item.outros ?? 0,
  margemBruta: item.margem_bruta ?? item.margemBruta ?? 0,
  margemLiquida: item.margem_liquida ?? item.margemLiquida ?? 0,
  percentualMargemBruta: item.percentual_margem_bruta ?? item.percentualMargemBruta ?? 0,
  percentualMargemLiquida: item.percentual_margem_liquida ?? item.percentualMargemLiquida ?? 0,
  custosOperacionais: item.custos_operacionais ?? item.custosOperacionais ?? 0,
});
