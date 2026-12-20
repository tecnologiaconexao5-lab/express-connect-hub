import type { ContatoAdicionalCliente } from "@/lib/clienteEmails";

export interface Cliente {
  id: string;
  razaoSocial: string;
  nomeFantasia?: string;
  cnpj: string;
  ie?: string;
  segmento?: string;
  porte?: string;
  status: string;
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
  /** Contatos/e-mails adicionais (Para / CC) com setor, notificações etc. */
  contatosAdicionais?: ContatoAdicionalCliente[];
  metadata?: Record<string, unknown>;
  observacoes?: string;
  origemComercial?: string;
  dataCadastro?: string | null;
  exigeAgendamento: boolean;
  exigeSla: boolean;
  exigePortal: boolean;
  aceitaApi: boolean;
  tenantId?: string;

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

  enderecos?: EnderecoCliente[];
  tabelas?: TabelaCliente[];
  contratos?: ContratoCliente[];
}

export interface EnderecoCliente {
  id?: string;
  tipo: string;
  nome: string;
  cep: string;
  rua: string;
  numero: string;
  complemento?: string;
  bairro: string;
  cidade: string;
  estado: string;
  referencia?: string;
  contatoLocal?: string;
  telefoneLocal?: string;
  instrucoes?: string;
  janelaPadrao?: string;
  restricoes?: string;
  agendamento: boolean;
}

export interface TabelaCliente {
  id?: string;
  nome: string;
  vigenciaFim?: string;
  tipoCobranca?: string;
}

export interface ContratoCliente {
  id?: string;
  numero: string;
  vigenciaInicio?: string;
  vigenciaFim?: string;
  vigencia_inicio?: string;
  vigencia_fim?: string;
  reajuste?: string;
}
