import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { listarOcorrenciasAtivasPrestador } from "@/services/operacao/segurancaAppService";
import { ArrowLeft, Star, FileSignature, FileText, Upload, Plus, Trash2, Edit, Camera, Sparkles, Loader2, Truck, CreditCard, Users, List, ShieldAlert, ShieldCheck, CalendarDays, ClipboardCheck, MessageCircle, BellRing, RefreshCw, Gauge, KeyRound, Mail, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import PrestadorHomologacaoTab from "@/components/cadastros/PrestadorHomologacaoTab";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  Prestador, TIPO_PARCEIRO_LABEL, TIPO_PARCEIRO_COR, STATUS_LABEL, STATUS_COR,
  TIPO_VEICULO_LABEL, TipoParceiro, StatusPrestador, TipoVeiculo, StatusDocumento,
  VeiculoPrestador, PermissoesPrestador, DocumentoPrestador, normalizarStatusPrestador, STATUS_OPCOES_CANONICAS,
} from "./types";
import { DocumentoIAReportModal } from "@/components/documentos/DocumentoIAReportModal";
import { DocumentoAcoesDropdown } from "@/components/documentos/DocumentoAcoesDropdown";
import { DocumentoHistoricoModal } from "@/components/documentos/DocumentoHistoricoModal";
import { DocumentoCompartilharModal } from "@/components/documentos/DocumentoCompartilharModal";
import { DocumentoNovaVersaoDialog } from "@/components/documentos/DocumentoNovaVersaoDialog";
import { resolverUrlDocumento, referenciaEstavelDocumento } from "@/services/documentos/documentoStorageService";
import { validarArquivoAnexo } from "@/lib/anexoDocumento";
import {
  analisarDocumentoComIA,
  atualizarAnaliseDocumentoMetadata,
  enviarDocumentoOperacionalPrestador,
  listarDocumentosMetadata,
  statusIAParaStatusDocumento,
  statusRelatorioIAParaStatusDocumento,
  urlAssinadaDocumentoMetadata,
  type DocumentoMetadata,
  type RelatorioIA,
} from "@/services/documentos/documentosMetadataService";
import ContratoPrestadorModal from "./ContratoPrestadorModal";
import { toPrestadorInsert, toPrestadorUpdate, sanitizePrestadorPayload, fromPrestadorRow, type PrestadorRow } from "@/lib/dbMappers";
import { formatarDataBR, formatarHoraBR } from "@/lib/formatDates";
import { sanitizeVeiculoPayload, camposTipoVeiculo } from "@/helpers/veiculoPayload";
import { buscarCEP } from "@/services/cepService";
import { MODALIDADE_LABEL } from "@/lib/talentResumo";
import { ConexaoTalentAIProfile } from "./ConexaoTalentAIProfile";
import { useAuth } from "@/contexts/AuthContext";
import { podeVerAvaliacaoSituacional } from "@/lib/permissoes";
import {
  descartarRascunhoForm,
  liberarRascunhoForm,
  lerRascunhoForm,
  useAutoSaveFormDraft,
} from "@/lib/formDraft";
import {
  enviarWhatsAppTalent,
  montarTemplateReativacao,
  notificarAppTalent,
  reativarCandidatoTalent,
} from "@/services/recrutamento/talentComunicacaoService";
import { gerirAcessoPrestador, type AcaoGestaoAcessoPrestador } from "@/services/prestadores/gestaoAcessoPrestadorService";
import { AprovarPrestadorModal } from "./AprovarPrestadorModal";
import { ehSenhaNumerica6, gerarSenhaNumerica6 } from "@/lib/senhaPrestador";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import { ultimoDigitoPlaca, RODIZIO_SP_DIGITOS } from "@/lib/rodizioSP";
import { upsertPrestadorCache } from "@/lib/prestadoresCache";

const BUCKET_PRESTADORES = "documentos_prestadores";
const DRAFT_KEY = "conexao_prestador_draft";
const PERMISSOES_APP: Array<{ label: string; field: keyof PermissoesPrestador; icon: typeof List }> = [
  { label: "Ver Ordens de Serviço pertinentes", field: "podeVerOS", icon: List },
  { label: "Aceitar serviços disponíveis", field: "podeAceitarServico", icon: Sparkles },
  { label: "Ver valores e ganhos próprios", field: "podeVerValores", icon: CreditCard },
  { label: "Ver histórico de viagens", field: "podeVerHistorico", icon: Truck },
  { label: "Enviar documentos via app", field: "podeEnviarDocumentos", icon: Upload },
  { label: "Atualizar dados cadastrais", field: "podeAtualizarCadastro", icon: Users },
  { label: "Receber notificações push", field: "podeReceberNotificacoes", icon: Star },
];

interface Props {
  prestador?: Prestador;
  onBack: () => void;
}

/** Serializable form fields only; uploaded files, passwords, and tokens are excluded. */
const DRAFT_FIELDS: readonly (keyof Prestador)[] = [
  "nomeCompleto", "nomeFantasia", "cpfCnpj", "rgIe", "dataNascimento",
  "telefone", "whatsapp", "email", "cnh", "rntrc", "antt",
  "tipoParceiro", "status", "liberadoApp",
  "regiaoPrincipal", "origemCadastro", "indicacao", "disponibilidade",
  "turnosPreferenciais", "restricoesOperacionais",
  "banco", "agencia", "conta", "digito", "tipoConta", "favorecido",
  "cpfCnpjFavorecido", "chavePix", "tipoChavePix",
  "valorDiaria", "valorKm", "valorSaida", "fixoMensal",
  "valorAjudante", "valorEspera", "valorReentrega", "valorDevolucao", "franquiaKm",
  "periodicidadePagamento", "prazoPagamento", "formaPreferencialPagamento",
  "contaContabil", "centroCusto", "retencoes", "conferenciManual",
  "observacoesFinanceiras",
  "aceitaRefrigerada", "aceitaUrbana", "aceitaDedicada", "aceitaEsporadica",
  "veiculos", "contatosEmergencia", "permissoes",
] as const;

function toPrestadorDraft(data: Partial<Prestador>): Partial<Prestador> {
  const draft: Partial<Prestador> = {};
  for (const field of DRAFT_FIELDS) {
    const value = data[field];
    if (value !== undefined && value !== null) Object.assign(draft, { [field]: value });
  }
  if (data.endereco) draft.endereco = { ...data.endereco };
  return draft;
}

function loadDraft(key: string): Partial<Prestador> | null {
  return lerRascunhoForm<Partial<Prestador>>(key);
}

const DOC_STATUS_STYLE: Record<StatusDocumento, string> = {
  valido: "bg-green-100 text-green-700",
  vencendo: "bg-yellow-100 text-yellow-700",
  vencido: "bg-red-100 text-red-700",
  pendente: "bg-gray-100 text-gray-600",
  aprovado: "bg-emerald-100 text-emerald-700",
  reprovado: "bg-rose-100 text-rose-700",
  em_analise: "bg-blue-100 text-blue-700",
};
const DOC_STATUS_LABEL: Record<StatusDocumento, string> = {
  valido: "Válido", vencendo: "Vencendo", vencido: "Vencido", pendente: "Pendente",
  aprovado: "Aprovado", reprovado: "Reprovado", em_analise: "Em análise",
};

const calculateAge = (birthDate?: string) => {
  if (!birthDate) return "-";
  const birth = new Date(birthDate);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const m = today.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age;
};

const DOCS_TIPOS = [
  "CNH Frente", "CNH Verso", "Documento Pessoal", "Comprovante de Residência",
  "Comprovante Bancário", "Contrato", "CRLV", "Documento do Veículo",
  "Foto do Veículo", "ANTT", "Apólice de Seguro", "Outros",
];

function normalizarTipoDocumentoExibicao(tipoRaw: unknown, jaExistentes?: Set<string>): string {
  const original = String(tipoRaw || "").trim();
  const norm = original
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (!norm) return "Outros";
  if (norm.includes("cnh frente")) return "CNH Frente";
  if (norm.includes("cnh verso")) return "CNH Verso";
  if (norm === "cnh" || norm.includes("habilitacao")) {
    if (jaExistentes && !jaExistentes.has("CNH Frente")) return "CNH Frente";
    if (jaExistentes && !jaExistentes.has("CNH Verso")) return "CNH Verso";
    return "CNH Frente";
  }
  if (norm.includes("crlv")) return "CRLV";
  if (norm.includes("foto") && (norm.includes("veiculo") || norm.includes("placa"))) return "Foto do Veículo";
  if (norm.includes("placa")) return "Foto do Veículo";
  if (
    norm.includes("documento do veiculo") ||
    norm.includes("veiculo frente") ||
    norm.includes("veiculo traseira") ||
    norm.includes("lateral do veiculo") ||
    norm.includes("interna do bau") ||
    norm.includes("doc. veiculo") ||
    norm.includes("doc veiculo")
  ) {
    return "Documento do Veículo";
  }
  if (norm.includes("selfie") || norm.includes("documento pessoal") || norm.includes("rg") || norm.includes("cpf")) {
    return "Documento Pessoal";
  }
  if (norm.includes("resid") || norm.includes("endereco")) return "Comprovante de Residência";
  if (norm.includes("banc")) return "Comprovante Bancário";
  if (norm.includes("antt") || norm.includes("rntrc")) return "ANTT";
  if (norm.includes("seguro") || norm.includes("apolice")) return "Apólice de Seguro";
  if (norm.includes("contrato")) return "Contrato";
  if (DOCS_TIPOS.includes(original)) return original;
  return "Outros";
}

const urlDocumentoEhPdf = (url?: string | null): boolean =>
  /\.pdf(?:$|\?)/i.test(String(url || ""));

const nomeArquivoDeUrl = (url?: string | null, padrao?: string): string => {
  const semQuery = String(url || "").split("?")[0];
  const ultimo = semQuery.split("/").filter(Boolean).pop();
  return ultimo || padrao || "documento";
};

const documentoAcoesFallback = (
  tipo: string,
  url: string | undefined,
  prestadorId: string | undefined,
  entidadeNome: string | undefined,
): DocumentoMetadata => ({
  id: "",
  url: url || "",
  nome: tipo,
  tipo,
  modulo_origem: "prestadores",
  entidade_id: prestadorId ?? null,
  entidade_nome: entidadeNome ?? null,
  status_ia: "pendente",
  relatorio_ia: null,
  data_inclusao: new Date().toISOString(),
  categoria: "Recrutamento",
  departamento: "Operações",
  responsavel: "TMS",
  responsavel_id: null,
  cliente_id: null,
  descricao: null,
  mime_type: null,
  tamanho_bytes: null,
  versao: 1,
  documento_pai_id: null,
  ativo: true,
  historico: [],
});

const MODALIDADES_TALENT = [
  "esporadico",
  "contrato",
  "rota_fixa",
  "dedicado_exclusivo",
  "transferencia_viagem",
  "distribuicao_urbana",
  "carga_fracionada",
  "entrega_expressa_moto",
] as const;

const TIPOS_CARROCERIA_VEICULO: Array<{ value: string; label: string }> = [
  { value: "bau", label: "Baú Fechado" },
  { value: "bau_refrigerado", label: "Baú Frigorífico" },
  { value: "bau_isotermico", label: "Baú Térmico / Isotérmico" },
  { value: "sider", label: "Sider" },
  { value: "grade_baixa", label: "Grade Baixa" },
  { value: "plataforma", label: "Plataforma / Prancha" },
  { value: "carroceria_aberta", label: "Carroceria Aberta" },
  { value: "furgao", label: "Utilitário / Furgão" },
  { value: "cacamba", label: "Caçamba" },
  { value: "outro", label: "Outro / Não especificado" },
];

const OPCOES_COMBUSTIVEL_VEICULO: Array<{ value: string; label: string }> = [
  { value: "diesel", label: "Diesel S10" },
  { value: "diesel_s500", label: "Diesel S500" },
  { value: "gasolina", label: "Gasolina Comum" },
  { value: "etanol", label: "Etanol Hidratado" },
  { value: "flex", label: "Flex (Álcool / Gasolina)" },
  { value: "gnv", label: "GNV" },
  { value: "eletrico_hibrido", label: "Elétrico / Híbrido" },
];

const OPCOES_TIPO_CARGA_VEICULO: Array<{ value: string; label: string }> = [
  { value: "seco", label: "Seco" },
  { value: "refrigerado", label: "Refrigerado" },
  { value: "congelado", label: "Congelado" },
  { value: "termico", label: "Térmico" },
  { value: "misto", label: "Misto" },
];

const DIAS_RESTRICAO_CHIPS = [
  { value: "seg", label: "Seg" },
  { value: "ter", label: "Ter" },
  { value: "qua", label: "Qua" },
  { value: "qui", label: "Qui" },
  { value: "sex", label: "Sex" },
  { value: "sab", label: "Sáb" },
  { value: "dom", label: "Dom" },
];

const RESTRICOES_FLAGS_CHIPS = [
  { key: "nao_aceita_carga_perigosa", label: "Não carrega carga perigosa" },
  { key: "nao_entra_area_risco", label: "Não entra em área de risco" },
  { key: "nao_faz_descarga_manual", label: "Não faz descarga manual / sem ajudante" },
  { key: "exige_agendamento_previo", label: "Exige agendamento prévio" },
  { key: "apenas_carga_paletizada", label: "Apenas carga paletizada" },
  { key: "nao_roda_noturno", label: "Não roda noturno" },
] as const;

const AVALIACAO_RAPIDA_VAZIA = {
  notaGeral: 5,
  pontualidade: 5,
  apresentacao: 5,
  cuidadoCarga: 5,
  parecer: "",
  recomendacao: "Recomendado",
};

function parseRestricoesJson(texto: string | null | undefined): Record<string, unknown> {
  const raw = String(texto || "").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function derivarOrigemOcorrencia(o: Record<string, unknown>): "App" | "Torre" | "Cadastro" {
  const meta = (o.metadata || {}) as Record<string, unknown>;
  const bruto = String(
    meta.origem ||
      meta.source ||
      meta.registrado_por ||
      o.origem ||
      o.source ||
      o.registrado_por ||
      o._fonte_tabela ||
      "",
  ).toLowerCase();
  if (bruto.includes("app") || bruto.includes("motorista")) return "App";
  if (bruto.includes("torre")) return "Torre";
  if (bruto.includes("cadastro") || bruto.includes("manual") || bruto.includes("prestador")) return "Cadastro";
  if (String(o._fonte_tabela || "") === "prestador_ocorrencias") return "Cadastro";
  return "Cadastro";
}

function extrairColunaInexistente(mensagem?: string | null, detalhe?: string | null): string | null {
  const texto = `${String(mensagem || "")} ${String(detalhe || "")}`;
  const m =
    texto.match(/Could not find the '([^']+)' column/i) ||
    texto.match(/column "?([a-zA-Z0-9_]+)"? of relation/i) ||
    texto.match(/(?:column|coluna)\s+(?:[a-zA-Z0-9_]+\.)?["']?([a-zA-Z0-9_]+)["']?\s+does not exist/i) ||
    texto.match(/'([^']+)' column/i);
  return m ? m[1] : null;
}

interface RetornoInsertTabela {
  data: Record<string, unknown>[] | null;
  error: { message?: string; details?: string | null; code?: string } | null;
}

async function insertComRetryColunasOpcionais(
  tabela: string,
  payloadInicial: Record<string, unknown>,
  maxTentativas = 12,
): Promise<RetornoInsertTabela> {
  let payload = { ...payloadInicial };
  let ultimoErro: RetornoInsertTabela["error"] = null;
  for (let tentativa = 0; tentativa < maxTentativas; tentativa++) {
    const resultado = await supabase.from(tabela).insert([payload]).select();
    if (!resultado.error) {
      return { data: (resultado.data || []) as Record<string, unknown>[], error: null };
    }
    ultimoErro = resultado.error;
    const coluna = extrairColunaInexistente(resultado.error.message, resultado.error.details);
    if (!coluna || !Object.prototype.hasOwnProperty.call(payload, coluna)) {
      return { data: null, error: ultimoErro };
    }
    console.warn(`[${tabela}] coluna opcional inexistente removida do payload: ${coluna}`);
    const copia = { ...payload };
    delete copia[coluna];
    payload = copia;
  }
  return { data: null, error: ultimoErro };
}

interface PerfilTalentoForm {
  modalidadePreferencial: string[];
  distanciaMaxColetaKm: string;
  aceitaViagens: boolean;
  restricoesOperacionais: string;
  statusDisponibilidade: "disponivel" | "indisponivel" | "em_operacao";
}

interface DisponibilidadeTalentoForm {
  key: string;
  diaSemana: string;
  horaInicio: string;
  horaFim: string;
  disponivel: boolean;
}

interface AvaliacaoTalentItem {
  id: string;
  cenarioTitulo: string;
  competencia: string;
  descricaoSituacao: string;
  resposta: string;
  pontuacao: number | null;
  analise: unknown;
  createdAt: string;
  origemRapida?: boolean;
  notaGeral?: number;
  pontualidade?: number;
  apresentacao?: number;
  cuidadoCarga?: number;
  parecer?: string;
  recomendacao?: string;
}

async function buscarAvaliacoesSituacionaisPrestador(prestadorId: string): Promise<AvaliacaoTalentItem[]> {
  const [avaliacoesRes, portalRes] = await Promise.all([
    supabase
      .from("recrutamento_avaliacoes")
      .select("*, recrutamento_cenarios(titulo, descricao_situacao, competencia_alvo)")
      .eq("prestador_id", prestadorId)
      .order("created_at", { ascending: false }),
    supabase
      .from("portal_avaliacoes")
      .select("*")
      .eq("prestador_id", prestadorId)
      .order("created_at", { ascending: false }),
  ]);

  const avaliacoesRows = (avaliacoesRes.data as Record<string, unknown>[]) || [];
  const itens: AvaliacaoTalentItem[] = avaliacoesRows.map((row) => {
    const cenario = (row.recrutamento_cenarios || {}) as Record<string, unknown>;
    return {
      id: String(row.id),
      cenarioTitulo: String(cenario.titulo || "Cenário situacional"),
      competencia: String(cenario.competencia_alvo || ""),
      descricaoSituacao: String(cenario.descricao_situacao || ""),
      resposta: String(row.resposta_candidato || ""),
      pontuacao: row.pontuacao === null || row.pontuacao === undefined ? null : Number(row.pontuacao),
      analise: row.analise_ia_jsonb ?? null,
      createdAt: String(row.created_at || ""),
    };
  });

  const portalRows = (portalRes.data as Record<string, unknown>[]) || [];
  for (const row of portalRows) {
    const meta = (row.metadata || {}) as Record<string, unknown>;
    const ehAvaliacaoRapida =
      String(row.canal || "") === "avaliacao_situacional" ||
      String(meta.tipo || "") === "avaliacao_situacional";
    if (!ehAvaliacaoRapida) continue;
    const rap = (meta.avaliacao_rapida || {}) as Record<string, unknown>;
    const notaGeral = Number(rap.nota_geral ?? row.nota) || 0;
    itens.push({
      id: String(row.id),
      cenarioTitulo: "Avaliação Situacional Rápida",
      competencia: "Avaliação Geral",
      descricaoSituacao: "",
      resposta: String(meta.parecer || row.comentario || ""),
      pontuacao: notaGeral > 0 ? Math.min(10, notaGeral * 2) : null,
      analise: null,
      createdAt: String(row.created_at || ""),
      origemRapida: true,
      notaGeral,
      pontualidade: Number(rap.pontualidade) || undefined,
      apresentacao: Number(rap.apresentacao) || undefined,
      cuidadoCarga: Number(rap.cuidado_carga) || undefined,
      parecer: String(meta.parecer || row.comentario || ""),
      recomendacao: String(meta.recomendacao || ""),
    });
  }

  return itens.sort((a, b) => {
    const da = new Date(a.createdAt).getTime() || 0;
    const db = new Date(b.createdAt).getTime() || 0;
    return db - da;
  });
}

interface TreinamentoTalentItem {
  id: string;
  curso: string;
  dataConclusao: string;
  validade: string;
}

const perfilTalentoVazio = (): PerfilTalentoForm => ({
  modalidadePreferencial: [],
  distanciaMaxColetaKm: "",
  aceitaViagens: true,
  restricoesOperacionais: "",
  statusDisponibilidade: "disponivel",
});

const DIAS_SEMANA_TALENT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const renderStars = (score: number, size = "w-5 h-5") => (
  <div className="flex items-center gap-0.5">
    {[1, 2, 3, 4, 5].map((s) => (
      <Star key={s} className={`${size} ${s <= Math.round(score) ? "fill-primary text-primary" : "text-muted-foreground/30"}`} />
    ))}
  </div>
);

const fmt = (v?: number) => v != null ? `R$ ${v.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}` : "—";

function getDefaultPrestador(): Partial<Prestador> {
  return {
    status: "analise",
    liberadoApp: false,
    tipoParceiro: "autonomo",
    scoreInterno: 0,
    qtdOperacoes: 0,
    indiceAceite: 0,
    indiceComparecimento: 0,
    indiceEntregaNoPrazo: 0,
    aceitaRefrigerada: false,
    aceitaUrbana: false,
    aceitaDedicada: false,
    aceitaEsporadica: false,
    conferenciManual: false,
    documentos: [],
    veiculos: [],
    contatosEmergencia: [{}, {}, {}] as any,
  } as Partial<Prestador>;
}

const PrestadorDetalhe = ({ prestador: initial, onBack }: Props) => {
  const isNew = !initial;
  const { user } = useAuth();
  const podeVerAvaliacao = podeVerAvaliacaoSituacional(user?.role);
  const draftKey = initial?.id
    ? `${DRAFT_KEY}:${user?.id || "session"}:${initial.id}`
    : DRAFT_KEY;

  // Restore an unexpired draft for this prestador, or start from database data.
  const getInitialState = useCallback((): Partial<Prestador> => {
    const base = initial || getDefaultPrestador();
    const draft = loadDraft(draftKey);
    if (!draft) return base;
    return {
      ...base,
      ...draft,
      endereco: draft.endereco ? { ...base.endereco, ...draft.endereco } : base.endereco,
    };
  }, [initial, draftKey]);

  const [p, setP] = useState<Partial<Prestador>>(getInitialState);
  const [isLoading, setIsLoading] = useState(false);
  const [emailAcesso, setEmailAcesso] = useState((initial?.acessoEmail || initial?.email || "").trim());
  const [acessoSenhaDefinidaEm, setAcessoSenhaDefinidaEm] = useState<string | null>(
    initial?.acessoSenhaDefinidaEm ?? null,
  );
  const [acessoSenhaTipo, setAcessoSenhaTipo] = useState<string | null>(
    initial?.acessoSenhaTipo ?? null,
  );
  const [acessoSenhaDefinidaPor, setAcessoSenhaDefinidaPor] = useState<string | null>(
    initial?.acessoSenhaDefinidaPor ?? null,
  );
  const [cofreDisponivel, setCofreDisponivel] = useState(false);
  const [cofreChaveConfigurada, setCofreChaveConfigurada] = useState(true);
  const [senhaRevelada, setSenhaRevelada] = useState<string | null>(null);
  const [senhaVisivel, setSenhaVisivel] = useState(false);
  const [revelandoSenha, setRevelandoSenha] = useState(false);
  const [contaAcessoExiste, setContaAcessoExiste] = useState<boolean | null>(null);
  const [consultandoContaAcesso, setConsultandoContaAcesso] = useState(false);
  const [acaoAcessoEmCurso, setAcaoAcessoEmCurso] = useState<AcaoGestaoAcessoPrestador | null>(null);
  const [senhaTemporaria, setSenhaTemporaria] = useState<string | null>(null);
  const [novaSenhaManual, setNovaSenhaManual] = useState("");
  const [salvandoSenhaManual, setSalvandoSenhaManual] = useState(false);
  const [enviandoLinkSenha, setEnviandoLinkSenha] = useState(false);
  const [modalAprovarOpen, setModalAprovarOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [showDiscardDialog, setShowDiscardDialog] = useState(false);
  const initialStateRef = useRef<string>(JSON.stringify(initial || getDefaultPrestador()));
  const draftData = useMemo(() => toPrestadorDraft(p), [p]);

  // === INDICADORES REAIS (do banco) ===
  const [qtdEntregasReais, setQtdEntregasReais] = useState<number | null>(null);
  const [ocorrenciasReais, setOcorrenciasReais] = useState<any[]>([]);
  const [sosAtivos, setSosAtivos] = useState<any[]>([]);
  const [documentosMetadata, setDocumentosMetadata] = useState<DocumentoMetadata[]>([]);
  const [docIAAtual, setDocIAAtual] = useState<{ tipo: string; nome?: string | null } | null>(null);
  const [resultadoIA, setResultadoIA] = useState<RelatorioIA | null>(null);
  const [iaModalOpen, setIaModalOpen] = useState(false);
  const [analisandoIATipo, setAnalisandoIATipo] = useState<string | null>(null);
  const [historyDoc, setHistoryDoc] = useState<DocumentoMetadata | null>(null);
  const [shareDoc, setShareDoc] = useState<DocumentoMetadata | null>(null);
  const [versionDoc, setVersionDoc] = useState<DocumentoMetadata | null>(null);
  const [versionModo, setVersionModo] = useState<"nova" | "atualizar">("nova");
  const [versionOpen, setVersionOpen] = useState(false);
  const [modalContratoOpen, setModalContratoOpen] = useState(false);
  const [modalVeiculoOpen, setModalVeiculoOpen] = useState(false);
  const [modalOcorrenciaOpen, setModalOcorrenciaOpen] = useState(false);
  const [novaOcorrencia, setNovaOcorrencia] = useState<any>({
    tipo: "Atraso",
    gravidade: "media",
    status: "Aberta",
    data: new Date().toISOString().split("T")[0],
    descricao: "",
    registradoPor: "Sistema"
  });
  const [novoVeiculo, setNovoVeiculo] = useState<Partial<VeiculoPrestador>>({
    status: "ativo"
  });
  const [modoEdicaoVeiculo, setModoEdicaoVeiculo] = useState<"adicionar" | "editar">("adicionar");
  const [isUploading, setIsUploading] = useState(false);
  const [docUploadProgress, setDocUploadProgress] = useState<Record<string, boolean>>({});
  const [dragOverDoc, setDragOverDoc] = useState<string | null>(null);
  const [fotoRef, setFotoRef] = useState<string | null>(initial?.foto || null);
  const [fotoPreview, setFotoPreview] = useState<string | null>(null);
  const [documentosPendentes, setDocumentosPendentes] = useState<Array<{tipo: string, file: File}>>([]);
  const [docLightboxUrl, setDocLightboxUrl] = useState<string | null>(null);

  const aplicarMetadadosAcesso = (resultado: {
    email?: string | null;
    acessoEmail?: string | null;
    acessoSenhaDefinidaEm?: string | null;
    acessoSenhaTipo?: string | null;
    acessoSenhaDefinidaPor?: string | null;
    cofreDisponivel?: boolean;
    cofreChaveConfigurada?: boolean;
    avisoCofre?: string | null;
  }) => {
    const emailResolvido = resultado.email || resultado.acessoEmail;
    if (emailResolvido) setEmailAcesso(emailResolvido);
    if (resultado.acessoSenhaDefinidaEm !== undefined) {
      setAcessoSenhaDefinidaEm(resultado.acessoSenhaDefinidaEm ?? null);
    }
    if (resultado.acessoSenhaTipo !== undefined) {
      setAcessoSenhaTipo(resultado.acessoSenhaTipo ?? null);
    }
    if (resultado.acessoSenhaDefinidaPor !== undefined) {
      setAcessoSenhaDefinidaPor(resultado.acessoSenhaDefinidaPor ?? null);
    }
    if (resultado.cofreDisponivel !== undefined) {
      setCofreDisponivel(Boolean(resultado.cofreDisponivel));
    }
    if (resultado.cofreChaveConfigurada !== undefined) {
      setCofreChaveConfigurada(Boolean(resultado.cofreChaveConfigurada));
    }
    if (resultado.avisoCofre) {
      toast.warning(resultado.avisoCofre);
    }
  };

  useEffect(() => {
    if (!p.id) return;
    let ativo = true;
    setConsultandoContaAcesso(true);
    setContaAcessoExiste(null);
    setSenhaRevelada(null);
    setSenhaVisivel(false);
    void gerirAcessoPrestador({ acao: "consultar", prestadorId: p.id })
      .then((resultado) => {
        if (!ativo) return;
        setEmailAcesso((prev) => resultado.email || resultado.acessoEmail || prev || "");
        setContaAcessoExiste(resultado.contaExiste);
        aplicarMetadadosAcesso(resultado);
        if (resultado.status) {
          setP((prev) => ({
            ...prev,
            status: normalizarStatusPrestador(resultado.status),
            liberadoApp: resultado.liberadoApp ?? prev.liberadoApp,
          }));
        }
      })
      .catch((error: unknown) => {
        if (!ativo) return;
        console.error("Erro ao consultar acesso do prestador:", error);
        toast.error(error instanceof Error ? error.message : "Não foi possível consultar o acesso do aplicativo.");
      })
      .finally(() => {
        if (ativo) setConsultandoContaAcesso(false);
      });
    return () => { ativo = false; };
  }, [p.id]);

  const executarAcaoAcesso = async (
    acao: Exclude<AcaoGestaoAcessoPrestador, "consultar" | "definir_senha_manual" | "revelar_senha">,
    prestadorIdOverride?: string,
  ) => {
    const prestadorIdAlvo = prestadorIdOverride || p.id;
    if (!prestadorIdAlvo) {
      toast.error("Salve o cadastro do prestador antes de gerenciar o acesso.");
      return;
    }
    if (
      (acao === "gerar_credenciais" ||
        acao === "ativar_e_gerar_credenciais" ||
        acao === "reenviar_credenciais") &&
      !emailAcesso.trim()
    ) {
      toast.error("Informe o e-mail de acesso do aplicativo.");
      return;
    }
    setAcaoAcessoEmCurso(acao);
    setSenhaTemporaria(null);
    setSenhaRevelada(null);
    setSenhaVisivel(false);
    try {
      const resultado = await gerirAcessoPrestador({
        acao,
        prestadorId: prestadorIdAlvo,
        email: emailAcesso.trim(),
      });
      setEmailAcesso(resultado.email || resultado.acessoEmail || emailAcesso.trim());
      setContaAcessoExiste(resultado.contaExiste);
      aplicarMetadadosAcesso(resultado);
      if (resultado.status) {
        setP((prev) => ({
          ...prev,
          status: normalizarStatusPrestador(resultado.status),
          liberadoApp: resultado.liberadoApp ?? prev.liberadoApp,
          ...(resultado.status === "ativo"
            ? { permissoes: Object.fromEntries(PERMISSOES_APP.map(({ field }) => [field, true])) }
            : {}),
        }));
      }
      if (resultado.senhaTemporaria) setSenhaTemporaria(resultado.senhaTemporaria);
      toast.success(resultado.mensagem);
    } catch (error: unknown) {
      console.error(`Erro na ação ${acao} do acesso do prestador:`, error);
      toast.error(error instanceof Error ? error.message : "Não foi possível concluir a ação de acesso.");
    } finally {
      setAcaoAcessoEmCurso(null);
    }
  };

  const copiarSenhaTemporaria = async () => {
    const senha = senhaRevelada || senhaTemporaria;
    if (!senha) return;
    try {
      await navigator.clipboard.writeText(senha);
      toast.success("Senha numérica copiada.");
    } catch (error: unknown) {
      console.error("Erro ao copiar senha numérica:", error);
      toast.error("Não foi possível copiar a senha. Selecione e copie manualmente.");
    }
  };

  const copiarCredenciaisAcesso = async () => {
    const senha = senhaRevelada || senhaTemporaria;
    const texto = [
      emailAcesso ? `E-mail de login: ${emailAcesso}` : "",
      senha ? `Senha numérica: ${senha}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    if (!texto) {
      toast.error("Gere a credencial antes de copiar.");
      return;
    }
    try {
      await navigator.clipboard.writeText(texto);
      toast.success("Credenciais copiadas.");
    } catch (error: unknown) {
      console.error("Erro ao copiar credenciais:", error);
      toast.error("Não foi possível copiar as credenciais.");
    }
  };

  const enviarCredenciaisWhatsApp = () => {
    if (!emailAcesso) {
      toast.error("Gere a credencial antes de enviar o acesso.");
      return;
    }
    const bruto = String(p.whatsapp || p.telefone || "").replace(/\D/g, "");
    const numero = bruto ? (bruto.startsWith("55") ? bruto : `55${bruto}`) : "";
    const primeiroNome = (p.nomeCompleto || "").trim().split(/\s+/)[0] || "Parceiro";
    const texto = [
      "*Conexão Express* 🟠",
      `Olá, ${primeiroNome}! Seu cadastro de prestador foi *aprovado*. 🚚`,
      "",
      "*Seu acesso ao App do Motorista:*",
      `*E-mail:* ${emailAcesso}`,
      senhaTemporaria ? `*Senha numérica:* ${senhaTemporaria}` : "Use a senha já cadastrada no App.",
      "",
      "Baixe o aplicativo da Conexão Express e troque a senha no primeiro acesso.",
    ].join("\n");
    window.open(`https://wa.me/${numero}?text=${encodeURIComponent(texto)}`, "_blank", "noopener,noreferrer");
  };

  // PROMPT 4 — gestão profissional de senha/acesso.
  const enviarLinkRedefinicaoSenha = async () => {
    const email = emailAcesso.trim();
    if (!email) {
      toast.error("Informe o e-mail de acesso do aplicativo.");
      return;
    }
    if (!p.id) {
      toast.error("Salve o prestador antes de enviar o link de redefinição.");
      return;
    }
    setEnviandoLinkSenha(true);
    try {
      const resultado = await gerirAcessoPrestador({
        acao: "reenviar_credenciais",
        prestadorId: p.id,
        email,
      });
      aplicarMetadadosAcesso(resultado);
      setSenhaTemporaria(null);
      setSenhaRevelada(null);
      setSenhaVisivel(false);
      toast.success(resultado.mensagem || `Link de redefinição enviado para ${email}.`);
    } catch (error: unknown) {
      const mensagem = error instanceof Error ? error.message : "Falha ao enviar o link de redefinição.";
      toast.error(mensagem);
    } finally {
      setEnviandoLinkSenha(false);
    }
  };

  const definirSenhaManual = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de definir a senha.");
      return;
    }
    const senha = novaSenhaManual.trim();
    if (!ehSenhaNumerica6(senha)) {
      toast.error("A senha deve ter exatamente 6 dígitos numéricos.");
      return;
    }
    setSalvandoSenhaManual(true);
    try {
      const resultado = await gerirAcessoPrestador({
        acao: "definir_senha_manual",
        prestadorId: p.id,
        email: emailAcesso.trim() || undefined,
        senha,
      });
      aplicarMetadadosAcesso(resultado);
      setSenhaTemporaria(senha);
      setSenhaRevelada(null);
      setSenhaVisivel(false);
      setNovaSenhaManual("");
      toast.success("Nova senha definida. Use “Copiar Acesso para WhatsApp” para enviar.");
    } catch (error: unknown) {
      const mensagem = error instanceof Error ? error.message : "Falha ao definir a nova senha.";
      toast.error(mensagem);
    } finally {
      setSalvandoSenhaManual(false);
    }
  };

  const obterSenhaDoCofre = async (): Promise<string | null> => {
    if (senhaRevelada) return senhaRevelada;
    if (senhaTemporaria) {
      setSenhaRevelada(senhaTemporaria);
      return senhaTemporaria;
    }
    if (!p.id) return null;
    setRevelandoSenha(true);
    try {
      const resultado = await gerirAcessoPrestador({
        acao: "revelar_senha",
        prestadorId: p.id,
      });
      aplicarMetadadosAcesso(resultado);
      if (resultado.senha) {
        setSenhaRevelada(resultado.senha);
        return resultado.senha;
      }
      return null;
    } catch (error: unknown) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível recuperar a senha criptografada.",
      );
      return null;
    } finally {
      setRevelandoSenha(false);
    }
  };

  const alternarVisibilidadeSenha = async () => {
    if (senhaVisivel) {
      setSenhaVisivel(false);
      return;
    }
    const senha = await obterSenhaDoCofre();
    if (senha) setSenhaVisivel(true);
  };

  const copiarAcessoWhatsApp = async () => {
    const email = emailAcesso.trim();
    if (!email) {
      toast.error("Informe o e-mail de acesso do aplicativo.");
      return;
    }
    const senha = senhaRevelada || senhaTemporaria || (await obterSenhaDoCofre()) || novaSenhaManual.trim() || "";
    const texto = [
      "*Conexão Express* 🟠",
      "*Acesso ao App do Motorista*",
      `*E-mail:* ${email}`,
      senha ? `*Senha numérica:* ${senha}` : "Use a opção “Esqueci minha senha” no app para criar sua senha.",
      "",
      "Baixe o aplicativo da Conexão Express e altere a senha no primeiro acesso.",
    ].join("\n");
    try {
      await navigator.clipboard.writeText(texto);
      toast.success("Acesso copiado para WhatsApp.");
    } catch (error: unknown) {
      console.error("Erro ao copiar acesso:", error);
      toast.error("Não foi possível copiar o acesso.");
    }
  };

  const toggleModalidadeApp = (
    campo: "osAvulsa" | "programacaoDedicada" | "roteiroEcommerce",
  ) => {
    setP((prev) => ({ ...prev, [campo]: !prev[campo] }));
    setIsDirty(true);
  };

  // === TALENT INTELLIGENCE (perfil, disponibilidade e avaliação situacional) ===
  const [perfilTalento, setPerfilTalento] = useState<PerfilTalentoForm>(perfilTalentoVazio);
  const [disponibilidadeTalento, setDisponibilidadeTalento] = useState<DisponibilidadeTalentoForm[]>([]);
  const [avaliacoesTalento, setAvaliacoesTalento] = useState<AvaliacaoTalentItem[]>([]);
  const [treinamentosTalento, setTreinamentosTalento] = useState<TreinamentoTalentItem[]>([]);
  const [candidateStageTalento, setCandidateStageTalento] = useState("");
  const [loadingTalento, setLoadingTalento] = useState(false);
  const [salvandoPerfilTalento, setSalvandoPerfilTalento] = useState(false);
  const [salvandoDisponibilidade, setSalvandoDisponibilidade] = useState(false);
  const [modalAvaliacaoRapidaOpen, setModalAvaliacaoRapidaOpen] = useState(false);
  const [salvandoAvaliacaoRapida, setSalvandoAvaliacaoRapida] = useState(false);
  const [avaliacaoRapida, setAvaliacaoRapida] = useState({ ...AVALIACAO_RAPIDA_VAZIA });
  const [salvandoParaAcesso, setSalvandoParaAcesso] = useState(false);

  // Carregar documentos do banco ao abrir prestador existente
  useEffect(() => {
    const carregarDocumentos = async () => {
      if (!p.id) return;
      const [legadoRes, metadata] = await Promise.all([
        supabase
          .from("documentos_prestadores")
          .select("id, tipo, tipo_documento, url, arquivo_path, status, status_validacao, observacao, data_validade, data_vencimento, created_at, updated_at")
          .eq("prestador_id", p.id)
          .order("created_at", { ascending: false }),
        listarDocumentosMetadata("prestadores", p.id),
      ]);

      if (legadoRes.error) {
        console.error("[Documentos] Erro ao carregar tabela legada:", legadoRes.error);
      }

      const docsPorTipo = new Map<string, DocumentoPrestador[]>();
      const tiposExistentes = new Set<string>();
      const pushDoc = (doc: DocumentoPrestador) => {
        const lista = docsPorTipo.get(doc.tipo) || [];
        const refNova = referenciaEstavelDocumento(doc.url) || doc.url || "";
        const duplicado = lista.some((d) => {
          const refAtual = referenciaEstavelDocumento(d.url) || d.url || "";
          return refNova && refAtual && refNova === refAtual;
        });
        if (duplicado) return;
        lista.push(doc);
        docsPorTipo.set(doc.tipo, lista);
        tiposExistentes.add(doc.tipo);
      };

      for (const d of legadoRes.data || []) {
        const row = d as {
          tipo?: string;
          tipo_documento?: string;
          url?: string;
          arquivo_path?: string;
          status?: string;
          status_validacao?: string;
          observacao?: string;
          data_validade?: string;
          data_vencimento?: string;
          created_at?: string;
          updated_at?: string;
        };
        const tipoRaw = row.tipo || row.tipo_documento;
        if (!tipoRaw) continue;
        const tipo = normalizarTipoDocumentoExibicao(tipoRaw, tiposExistentes);
        const refBruta = row.arquivo_path || row.url || undefined;
        const urlAssinada = await resolverUrlDocumento(refBruta, { prestadorId: p.id });
        const validade = row.data_validade || row.data_vencimento || undefined;
        let status: StatusDocumento = "em_analise";
        const statusLegado = String(row.status_validacao || row.status || "").toLowerCase();
        if (/aprov|valid/.test(statusLegado)) status = "valido";
        else if (/reprov|rejeit/.test(statusLegado)) status = "reprovado";
        else if (/venc/.test(statusLegado)) status = "vencido";
        else if (/pend/.test(statusLegado)) status = "pendente";
        pushDoc({
          id: (d as { id?: string }).id,
          tipo,
          url: urlAssinada ?? undefined,
          status,
          dataEnvio: row.created_at || row.updated_at,
          dataVencimento: validade,
          caminhoStorage: refBruta,
          nomeArquivo: nomeArquivoDeUrl(refBruta, tipoRaw),
          observacaoInterna: row.observacao,
        });
      }

      const metadataResolvida = await Promise.all(
        metadata.map(async (m) => ({
          metadata: m,
          url: await urlAssinadaDocumentoMetadata(m.url, p.id),
        })),
      );

      for (const item of metadataResolvida) {
        if (!item.metadata.tipo) continue;
        const tipo = normalizarTipoDocumentoExibicao(item.metadata.tipo, tiposExistentes);
        pushDoc({
          id: item.metadata.id,
          tipo,
          url: item.url ?? undefined,
          status: statusIAParaStatusDocumento(item.metadata.status_ia),
          dataEnvio: item.metadata.data_inclusao,
          caminhoStorage: item.metadata.url,
          nomeArquivo: item.metadata.nome || nomeArquivoDeUrl(item.metadata.url, tipo),
        });
      }

      setDocumentosMetadata(metadata);
      setP(prev => ({ ...prev, documentos: Array.from(docsPorTipo.values()).flat() }));
    };
    carregarDocumentos();
  }, [p.id]);

  useEffect(() => {
    let ativo = true;
    const resolver = async () => {
      if (!fotoRef) {
        setFotoPreview(null);
        return;
      }
      const resolvida = await resolverUrlDocumento(fotoRef, { prestadorId: p.id });
      if (ativo) setFotoPreview(resolvida);
    };
    resolver();
    return () => {
      ativo = false;
    };
  }, [fotoRef, p.id]);

  // === TALENT INTELLIGENCE — carrega perfil, janelas e avaliações ===
  useEffect(() => {
    if (!p.id) return;
    let ativo = true;

    const carregarTalento = async () => {
      setLoadingTalento(true);
      try {
        const [perfilRes, dispoRes, avaliacoesSituacionais, treinamentosRes, candidatoRes] = await Promise.all([
          supabase
            .from("prestador_perfil_talento")
            .select("*")
            .eq("prestador_id", p.id)
            .maybeSingle(),
          supabase
            .from("prestador_disponibilidade")
            .select("*")
            .eq("prestador_id", p.id)
            .order("dia_semana", { ascending: true }),
          buscarAvaliacoesSituacionaisPrestador(p.id),
          supabase
            .from("prestador_treinamentos")
            .select("*")
            .eq("prestador_id", p.id)
            .order("data_conclusao", { ascending: false }),
          supabase
            .from("recrutamento_candidatos")
            .select("stage")
            .eq("prestador_id", p.id)
            .limit(1)
            .maybeSingle(),
        ]);

        if (!ativo) return;

        if (perfilRes.data) {
          const row = perfilRes.data as Record<string, unknown>;
          setPerfilTalento({
            modalidadePreferencial: Array.isArray(row.modalidade_preferencial)
              ? (row.modalidade_preferencial as string[])
              : [],
            distanciaMaxColetaKm:
              row.distancia_max_coleta_km !== null && row.distancia_max_coleta_km !== undefined
                ? String(row.distancia_max_coleta_km)
                : "",
            aceitaViagens: row.aceita_viagens !== false,
            restricoesOperacionais: row.restricoes_operacionais
              ? JSON.stringify(row.restricoes_operacionais, null, 2)
              : "",
            statusDisponibilidade: ["disponivel", "indisponivel", "em_operacao"].includes(
              String(row.status_disponibilidade),
            )
              ? (String(row.status_disponibilidade) as PerfilTalentoForm["statusDisponibilidade"])
              : "disponivel",
          });
        } else {
          setPerfilTalento(perfilTalentoVazio());
        }

        const dispoRows = (dispoRes.data as Record<string, unknown>[]) || [];
        setDisponibilidadeTalento(
          dispoRows.map((row, idx) => ({
            key: String(row.id || `disp-${idx}`),
            diaSemana: String(row.dia_semana ?? 1),
            horaInicio: String(row.hora_inicio || "08:00").slice(0, 5),
            horaFim: String(row.hora_fim || "18:00").slice(0, 5),
            disponivel: row.disponivel !== false,
          })),
        );

        setAvaliacoesTalento(avaliacoesSituacionais);

        const treinamentosRows = (treinamentosRes.data as Record<string, unknown>[]) || [];
        setTreinamentosTalento(
          treinamentosRows.map((row) => ({
            id: String(row.id),
            curso: String(row.curso || "Treinamento"),
            dataConclusao: String(row.data_conclusao || ""),
            validade: String(row.validade || ""),
          })),
        );

        const candidatoRow = candidatoRes.data as Record<string, unknown> | null;
        setCandidateStageTalento(String(candidatoRow?.stage || ""));
      } finally {
        if (ativo) setLoadingTalento(false);
      }
    };

    void carregarTalento();
    return () => {
      ativo = false;
    };
  }, [p.id]);

  // === OCORRÊNCIAS (PRONTUÁRIO) — unifica ocorrencias + prestador_ocorrencias por prestador_id/motorista_id ===
  const carregarOcorrenciasCompletas = useCallback(async () => {
    if (!p.id) {
      setOcorrenciasReais([]);
      return;
    }
    const [rOcorrenciasPrestador, rOcorrenciasMotorista, rLegadoPrestador, rLegadoMotorista] = await Promise.all([
      supabase.from("ocorrencias").select("*").eq("prestador_id", p.id!).order("created_at", { ascending: false }),
      supabase.from("ocorrencias").select("*").eq("motorista_id", p.id!).order("created_at", { ascending: false }),
      supabase.from("prestador_ocorrencias").select("*").eq("prestador_id", p.id!).order("created_at", { ascending: false }),
      supabase.from("prestador_ocorrencias").select("*").eq("motorista_id", p.id!).order("created_at", { ascending: false }),
    ]);
    const listas: Array<{ dados: unknown; fonte: string }> = [
      { dados: rOcorrenciasPrestador.data, fonte: "ocorrencias" },
      { dados: rOcorrenciasMotorista.data, fonte: "ocorrencias" },
      { dados: rLegadoPrestador.data, fonte: "prestador_ocorrencias" },
      { dados: rLegadoMotorista.data, fonte: "prestador_ocorrencias" },
    ];
    const mapa = new Map<string, Record<string, unknown>>();
    for (const { dados, fonte } of listas) {
      if (!Array.isArray(dados)) continue;
      for (const item of dados as Record<string, unknown>[]) {
        const id = String(item.id || "");
        const chave =
          id ||
          `${String(item.tipo || "")}|${String(item.descricao || "")}|${String(item.created_at || item.data || "")}`;
        if (!chave || mapa.has(chave)) continue;
        mapa.set(chave, { ...item, _fonte_tabela: fonte });
      }
    }
    const lista = Array.from(mapa.values()).sort((a, b) => {
      const da = new Date(String(a.created_at || a.data || "")).getTime() || 0;
      const db = new Date(String(b.created_at || b.data || "")).getTime() || 0;
      return db - da;
    });
    setOcorrenciasReais(lista);
  }, [p.id]);

  // === CARREGAR INDICADORES REAIS DO BANCO ===
  useEffect(() => {
    if (!p.id) return;

    const carregarIndicadores = async () => {
      // 1. Total de entregas CONCLUIDAS via alocacoes_escala (contagem derivada, sem cache)
      // Status concluida = operacao realmente finalizada no app/topedo motorista
      const { count: totalConcluidas } = await supabase
        .from("alocacoes_escala")
        .select("*", { count: "exact", head: true })
        .eq("prestador_id", p.id!)
        .eq("status", "concluida");

      setQtdEntregasReais(totalConcluidas ?? 0);

      // 2. Ocorrências reais do prestador — todas as fontes/vínculos
      await carregarOcorrenciasCompletas();
    };

    void carregarIndicadores();
  }, [p.id, carregarOcorrenciasCompletas]);

  useEffect(() => {
    let ativo = true;
    if (!p.id) {
      setSosAtivos([]);
      return;
    }
    listarOcorrenciasAtivasPrestador(p.id).then((dados) => {
      if (ativo) setSosAtivos(dados);
    });
    return () => { ativo = false; };
  }, [p.id]);

  // === DIRTY TRACKING ===
  useEffect(() => {
    const current = JSON.stringify(p);
    setIsDirty(current !== initialStateRef.current);
  }, [p]);

  useEffect(() => {
    liberarRascunhoForm(draftKey);
  }, [draftKey]);

  useAutoSaveFormDraft(draftKey, draftData, isDirty);

  // === BROWSER EXIT GUARD (beforeunload) ===
  useEffect(() => {
    if (!isDirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  // === LOCAL NAV GUARD (Voltar/Cancelar) ===
  const handleDiscardClick = useCallback(() => {
    descartarRascunhoForm(draftKey);
    onBack();
  }, [draftKey, onBack]);

  const handleCancelClick = useCallback(() => {
    setShowDiscardDialog(false);
  }, []);

  const handleRequestBack = useCallback(() => {
    if (isDirty) {
      setShowDiscardDialog(true);
      return;
    }
    onBack();
  }, [isDirty, onBack]);

  // Helper to handle input changes
  const handleChange = (field: keyof Prestador, value: any) => {
    setP(prev => ({ ...prev, [field]: value }));
  };

  const handleChangeAddress = (field: string, value: string) => {
    setP(prev => ({ ...prev, endereco: { ...prev.endereco, [field]: value } as any }));
  };

  const [cepLoading, setCepLoading] = useState(false);

  const handleCEPBlur = async (e: React.FocusEvent<HTMLInputElement>) => {
    const cepValue = e.target.value.replace(/\D/g, '');
    if (cepValue.length !== 8) return;
    if (p.endereco?.rua || p.endereco?.bairro || p.endereco?.cidade) return;

    setCepLoading(true);
    const resultado = await buscarCEP(cepValue);

    if ('logradouro' in resultado) {
      setP(prev => ({
        ...prev,
        endereco: {
          ...prev.endereco,
          rua: resultado.logradouro || prev.endereco?.rua,
          bairro: resultado.bairro || prev.endereco?.bairro,
          cidade: resultado.cidade || prev.endereco?.cidade,
          estado: resultado.estado || prev.endereco?.estado,
          ...(resultado.complemento ? { complemento: resultado.complemento } : {})
        } as any
      }));
      toast.success('Endereço preenchido automaticamente.');
    } else {
      toast.warning(resultado.message);
    }
    setCepLoading(false);
  };

  const handleFotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Selecione apenas imagens");
      return;
    }

    const prestadorId = p.id || `temp_${Date.now()}`;
    const fileName = `foto_${prestadorId}_${Date.now()}.${file.type.split("/")[1]}`;

    try {
      setIsUploading(true);
      const { data: uploadData, error: uploadError } = await supabase.storage
        .from(BUCKET_PRESTADORES)
        .upload(fileName, file, { upsert: true });

      if (uploadError) {
        console.error("Upload error:", uploadError);
        toast.error("Erro ao fazer upload da imagem");
        return;
      }

      const fotoRefPersistida = referenciaEstavelDocumento(uploadData.path) ?? uploadData.path;
      setFotoRef(fotoRefPersistida);
      setP(prev => ({ ...prev, foto: fotoRefPersistida }));

      // Salva localmente caso nǜo exista a coluna no DB
      try {
        const localFotos = JSON.parse(localStorage.getItem('conexao_prestador_fotos') || '{}');
        if (prestadorId) {
          localFotos[prestadorId] = fotoRefPersistida;
          localStorage.setItem('conexao_prestador_fotos', JSON.stringify(localFotos));
        }
      } catch (e) {}

      toast.success("Foto atualizada! Salva localmente até criar coluna no banco.");
    } catch (error) {
      console.error("Erro ao fazer upload:", error);
      toast.error("Erro ao fazer upload da imagem");
    } finally {
      setIsUploading(false);
    }
  };

  const handleDocFile = async (tipoDocumento: string, file: File) => {
    const erroArquivo = validarArquivoAnexo(file);
    if (erroArquivo) {
      toast.error(erroArquivo);
      return;
    }

    const prestadorId = p.id;
    if (!prestadorId) {
      setDocumentosPendentes(prev => {
        const next = prev.filter(d => d.tipo !== tipoDocumento);
        return [...next, { tipo: tipoDocumento, file }];
      });
      toast.success(`Documento ${tipoDocumento} anexado, será enviado após salvar o prestador.`);
      return;
    }

    try {
      setDocUploadProgress(prev => ({ ...prev, [tipoDocumento]: true }));
      setIsUploading(true);

      const extensaoBruta = String(file.name.split(".").pop() || "").toLowerCase();
      const extensao = /^(pdf|jpg|jpeg|png|webp)$/.test(extensaoBruta)
        ? extensaoBruta
        : file.type === "application/pdf"
          ? "pdf"
          : file.type === "image/png"
            ? "png"
            : file.type === "image/webp"
              ? "webp"
              : "jpg";
      const tipoSeguro = tipoDocumento.replace(/\s+/g, "_").replace(/[^\w-]/g, "");
      const caminho = `doc_${prestadorId}_${tipoSeguro}_${Date.now()}.${extensao}`;

      const { data: upload, error: uploadError } = await supabase.storage
        .from(BUCKET_PRESTADORES)
        .upload(caminho, file, { upsert: true, contentType: file.type || undefined });
      if (uploadError || !upload?.path) {
        throw new Error(uploadError?.message || `Falha no upload do ${tipoDocumento}.`);
      }
      const referencia = `${BUCKET_PRESTADORES}/${upload.path}`;
      const agoraIso = new Date().toISOString();

      // Registro explícito na tabela legada (select → update/insert)
      const existente = await supabase
        .from("documentos_prestadores")
        .select("id")
        .eq("prestador_id", prestadorId)
        .eq("tipo", tipoDocumento)
        .maybeSingle();
      if (existente.error) {
        console.warn("[Documentos] Falha ao consultar registro legado:", existente.error.message);
      }

      if (existente.data?.id) {
        const atualizado = await supabase
          .from("documentos_prestadores")
          .update({ url: referencia, status: "em_analise", updated_at: agoraIso })
          .eq("id", existente.data.id)
          .select("id")
          .maybeSingle();
        if (atualizado.error) {
          throw new Error(`Falha ao registrar o documento: ${atualizado.error.message}`);
        }
      } else {
        const inserido = await supabase
          .from("documentos_prestadores")
          .insert({
            prestador_id: prestadorId,
            tipo: tipoDocumento,
            url: referencia,
            status: "em_analise",
            created_at: agoraIso,
          })
          .select("id")
          .maybeSingle();
        if (inserido.error) {
          throw new Error(`Falha ao registrar o documento: ${inserido.error.message}`);
        }
      }

      // Metadados na Central (best-effort: o trigger trg_documentos_prestadores_metadata
      // espelha a tabela legada com ON CONFLICT DO NOTHING se este insert falhar)
      const { data: metaCriado, error: metaError } = await supabase
        .from("documentos_metadata")
        .insert([
          {
            url: referencia,
            nome: file.name,
            tipo: tipoDocumento,
            modulo_origem: "prestadores",
            entidade_id: prestadorId,
            entidade_nome: p.nomeFantasia || p.nomeCompleto || null,
            status_ia: "pendente",
            relatorio_ia: null,
            data_inclusao: agoraIso,
            categoria: "Recrutamento",
            departamento: "Operações",
            responsavel: "TMS",
            descricao: `Documento enviado pelo detalhe do prestador (${tipoDocumento}).`,
            mime_type: file.type || null,
            tamanho_bytes: file.size,
            versao: 1,
            documento_pai_id: null,
            ativo: true,
            historico: [
              {
                id: crypto.randomUUID?.() || `evt_${Date.now()}`,
                tipo: "criacao",
                descricao: `Upload de ${tipoDocumento}.`,
                data: agoraIso,
                usuario: "TMS",
              },
            ],
          },
        ])
        .select("*")
        .single();
      if (metaError) {
        console.warn("[Documentos] Metadado não gravado (best-effort):", metaError.message);
      } else if (metaCriado) {
        setDocumentosMetadata(prev => [
          metaCriado as unknown as DocumentoMetadata,
          ...prev,
        ]);
      }

      const urlAssinada = await resolverUrlDocumento(referencia, { prestadorId });
      const novoDocumento = {
        tipo: tipoDocumento,
        url: urlAssinada ?? undefined,
        status: "em_analise" as const,
        dataEnvio: agoraIso,
      };
      setP(prev => {
        const atuais = prev.documentos || [];
        const documentos = atuais.some(d => d.tipo === tipoDocumento)
          ? atuais.map(d => d.tipo === tipoDocumento ? { ...d, ...novoDocumento } : d)
          : [...atuais, novoDocumento];
        return { ...prev, documentos };
      });
      toast.success(`${tipoDocumento} enviado e registrado. Use "Verificar" para conferir.`);
    } catch (error) {
      console.error("Erro ao fazer upload:", error);
      toast.error(error instanceof Error ? error.message : `Erro ao fazer upload do ${tipoDocumento}`);
    } finally {
      setDocUploadProgress(prev => ({ ...prev, [tipoDocumento]: false }));
      setIsUploading(false);
    }
  };

  const handleDocUpload = (tipoDocumento: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void handleDocFile(tipoDocumento, file);
  };

  const baixarDocumento = async (url: string, nomeArquivo: string) => {
    try {
      const resposta = await fetch(url, { cache: "no-store" });
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
      const blob = await resposta.blob();
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = nomeArquivo || "documento";
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
    } catch {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  };

  const handleAnalisarIA = async (tipoDocumento: string) => {
    const prestadorId = p.id;
    if (!prestadorId) {
      toast.error("Salve o prestador antes de iniciar a análise de conformidade.");
      return;
    }

    const doc = p.documentos?.find(d => d.tipo === tipoDocumento);
    const meta = documentosMetadata.find(m => m.tipo === tipoDocumento);
    if (!doc?.url) {
      toast.error("Envie o documento antes de solicitar a análise de conformidade.");
      return;
    }

    setDocIAAtual({ tipo: tipoDocumento, nome: meta?.nome || doc.nomeArquivo || tipoDocumento });
    setResultadoIA(null);
    setIaModalOpen(true);
    setAnalisandoIATipo(tipoDocumento);

    try {
      const relatorio = await analisarDocumentoComIA({
        url: doc.url,
        nome: meta?.nome || doc.nomeArquivo || tipoDocumento,
        tipo: tipoDocumento,
        moduloOrigem: "prestadores",
        entidadeId: prestadorId,
      });
      setResultadoIA(relatorio);

      if (meta?.id) {
        const atualizado = await atualizarAnaliseDocumentoMetadata(meta.id, relatorio);
        if (atualizado) {
          setDocumentosMetadata(prev => prev.map(m => m.id === meta.id ? atualizado : m));
        }
      }

      const novoStatus = statusRelatorioIAParaStatusDocumento(relatorio.status);
      setP(prev => ({
        ...prev,
        documentos: (prev.documentos || []).map(d =>
          d.tipo === tipoDocumento ? { ...d, status: novoStatus } : d,
        ),
      }));
      toast.success("Análise de Conformidade concluída.");
    } catch (error) {
      console.error("Erro na análise de conformidade:", error);
      toast.error("Não foi possível concluir a análise de conformidade.");
    } finally {
      setAnalisandoIATipo(null);
    }
  };

  const handleAddVeiculo = async (veiculoData: Partial<VeiculoPrestador>) => {
    const prestadorId = p.id;
    if (!veiculoData.tipoVeiculo) return toast.error("Selecione o tipo de veículo.");
    
    const newVeiculo: VeiculoPrestador = {
      id: veiculoData.id || `temp_${Date.now()}`,
      tipoVeiculo: veiculoData.tipoVeiculo || "outro",
      subcategoria: veiculoData.subcategoria || "outro",
      tipoCarroceria: veiculoData.tipoCarroceria || "outro",
      classificacaoTermica: veiculoData.classificacaoTermica || "seco",
      placa: veiculoData.placa || "",
      renavam: veiculoData.renavam || "",
      marca: veiculoData.marca || "",
      modelo: veiculoData.modelo || "",
      ano: veiculoData.ano || 2024,
      cor: veiculoData.cor || "",
      capacidadeKg: veiculoData.capacidadeKg || 0,
      capacidadeM3: veiculoData.capacidadeM3 || 0,
      mediaConsumoKmPorL: veiculoData.mediaConsumoKmPorL,
      custoManutencaoKm: veiculoData.custoManutencaoKm,
      tipoCombustivel: veiculoData.tipoCombustivel,
      comprimento: veiculoData.comprimento,
      largura: veiculoData.largura,
      altura: veiculoData.altura,
      proprietario: veiculoData.proprietario || "",
      cpfCnpjProprietario: veiculoData.cpfCnpjProprietario || "",
      tempMin: veiculoData.tempMin,
      tempMax: veiculoData.tempMax,
      tipoCarga: veiculoData.tipoCarga,
      status: "ativo",
      rastreador: veiculoData.rastreador,
      observacoesOperacionais: veiculoData.observacoesOperacionais,
      restricoesRegiao: veiculoData.restricoesRegiao,
      antt: veiculoData.antt,
      possuiSeguro: veiculoData.possuiSeguro,
      principal: veiculoData.principal,
    };

    if (!prestadorId) {
      const currentVeiculos = p.veiculos || [];
      setP(prev => ({ ...prev, veiculos: [...currentVeiculos, newVeiculo] }));
      setModalVeiculoOpen(false);
      toast.success("Veículo adicionado temporariamente! Salve o prestador para confirmar.");
      return;
    }

    try {
      const payloadVeiculo = sanitizeVeiculoPayload({
        placa: veiculoData.placa,
        ...camposTipoVeiculo(veiculoData.tipoVeiculo),
        tipo_carroceria: veiculoData.tipoCarroceria,
        classificacao_termica: veiculoData.classificacaoTermica,
        marca: veiculoData.marca,
        modelo: veiculoData.modelo,
        ano: veiculoData.ano,
        renavam: veiculoData.renavam,
        antt: veiculoData.antt,
        proprietario_nome: veiculoData.proprietario,
        proprietario_documento: veiculoData.cpfCnpjProprietario,
        capacidade_kg: veiculoData.capacidadeKg,
        capacidade_m3: veiculoData.capacidadeM3,
        media_consumo_km_l: veiculoData.mediaConsumoKmPorL,
        custo_manutencao_km: veiculoData.custoManutencaoKm,
        tipo_combustivel: veiculoData.tipoCombustivel,
        comprimento_m: veiculoData.comprimento,
        largura_m: veiculoData.largura,
        altura_m: veiculoData.altura,
        tipo_carga: veiculoData.tipoCarga,
        temperatura_min: veiculoData.tempMin,
        temperatura_max: veiculoData.tempMax,
        rastreador: veiculoData.rastreador === "Sim",
        seguro: veiculoData.possuiSeguro,
        restricoes_regiao: veiculoData.restricoesRegiao,
        observacoes: veiculoData.observacoesOperacionais,
        principal: true,
        status: 'ativo',
        prestador_vinculado: prestadorId,
        updated_at: new Date().toISOString()
      });

      const { data: veiculoResult, error: veiculoError } = await supabase.from("veiculos").insert(payloadVeiculo).select();

      if (veiculoError) {
        console.error("Erro ao adicionar veículo:", veiculoError);
        if (veiculoError.message.includes('does not exist') || veiculoError.code === 'PGRST116') {
          toast.error("Tabela de veículos não encontrada. Configure o banco de dados.");
        } else {
          toast.error("Erro ao adicionar veículo: " + veiculoError.message);
        }
        return;
      }

      // Confirmação real: só considera sucesso se o veículo foi persistido
      if (!veiculoResult || veiculoResult.length === 0) {
        toast.error("Nenhum veículo foi salvo. Verifique permissões e tente novamente.");
        return;
      }

      const currentVeiculos = p.veiculos || [];
      setP(prev => ({ ...prev, veiculos: [...currentVeiculos, newVeiculo] }));
      setModalVeiculoOpen(false);
      toast.success("Veículo salvo com sucesso!");
      
      const { data: veiculosAtualizados } = await supabase
        .from('veiculos')
        .select('*')
        .eq('prestador_vinculado', prestadorId);
      
      if (veiculosAtualizados) {
        console.log(`[PRESTADOR] Veículos carregados do banco: ${veiculosAtualizados.length}`);
      }
    } catch (error) {
      console.error("Erro ao adicionar veículo:", error);
      toast.error("Erro ao adicionar veículo");
    }
  };

  const handleUpdateVeiculo = async (veiculoData: Partial<VeiculoPrestador>) => {
    if (!veiculoData.id) return toast.error("ID do veículo não encontrado.");
    if (!veiculoData.tipoVeiculo) return toast.error("Selecione o tipo de veículo.");
    
    try {
      const payloadVeiculo = sanitizeVeiculoPayload({
        placa: veiculoData.placa,
        ...camposTipoVeiculo(veiculoData.tipoVeiculo),
        tipo_carroceria: veiculoData.tipoCarroceria,
        classificacao_termica: veiculoData.classificacaoTermica,
        marca: veiculoData.marca,
        modelo: veiculoData.modelo,
        ano: veiculoData.ano,
        renavam: veiculoData.renavam,
        antt: veiculoData.antt,
        proprietario_nome: veiculoData.proprietario,
        proprietario_documento: veiculoData.cpfCnpjProprietario,
        capacidade_kg: veiculoData.capacidadeKg,
        capacidade_m3: veiculoData.capacidadeM3,
        media_consumo_km_l: veiculoData.mediaConsumoKmPorL,
        custo_manutencao_km: veiculoData.custoManutencaoKm,
        tipo_combustivel: veiculoData.tipoCombustivel,
        comprimento_m: veiculoData.comprimento,
        largura_m: veiculoData.largura,
        altura_m: veiculoData.altura,
        tipo_carga: veiculoData.tipoCarga,
        temperatura_min: veiculoData.tempMin,
        temperatura_max: veiculoData.tempMax,
        rastreador: veiculoData.rastreador === "Sim",
        seguro: veiculoData.possuiSeguro,
        restricoes_regiao: veiculoData.restricoesRegiao,
        observacoes: veiculoData.observacoesOperacionais,
        updated_at: new Date().toISOString()
      });

      const { data: updResult, error } = await supabase.from("veiculos").update(payloadVeiculo).eq("id", veiculoData.id).select("id");
      if (error) throw error;

      // Confirmação real: só considera sucesso se o veículo foi atualizado
      if (!updResult || updResult.length === 0) {
        toast.error("Nenhum veículo foi atualizado. Verifique permissões e tente novamente.");
        return;
      }

      setP(prev => ({
        ...prev,
        veiculos: (prev.veiculos || []).map(v => 
          v.id === veiculoData.id ? { ...v, ...veiculoData } : v
        )
      }));
      setModalVeiculoOpen(false);
      toast.success("Veículo atualizado com sucesso!");
    } catch (error: any) {
      console.error("Erro ao atualizar veículo:", error);
      toast.error("Erro ao atualizar veículo: " + (error?.message || ""));
    }
  };

  const handleDeleteVeiculo = async (veiculoId: string) => {
    if (!veiculoId) return;
    try {
      const { error } = await supabase.from("veiculos").delete().eq("id", veiculoId);
      if (error) throw error;
      setP(prev => ({
        ...prev,
        veiculos: (prev.veiculos || []).filter(v => v.id !== veiculoId)
      }));
      toast.success("Veículo removido com sucesso!");
    } catch (error: any) {
      console.error("Erro ao remover veículo:", error);
      toast.error("Erro ao remover veículo: " + (error?.message || ""));
    }
  };

  const montarPrestadorCacheDePayload = (
    id: string,
    sanitizedPayload: Record<string, unknown>,
  ): Prestador => {
    const base = fromPrestadorRow({ id, ...sanitizedPayload } as PrestadorRow) as unknown as Prestador;
    return {
      ...base,
      id,
      nomeCompleto: String(p.nomeCompleto || base.nomeCompleto || "Nome não informado"),
      cnh: p.cnh || base.cnh,
      veiculos: (p.veiculos || []) as VeiculoPrestador[],
      documentos: (p.documentos || []) as DocumentoPrestador[],
      contatosEmergencia: p.contatosEmergencia || [],
      dataCadastro: base.dataCadastro || new Date().toISOString().split("T")[0],
      scoreInterno: p.scoreInterno ?? base.scoreInterno ?? 0,
    };
  };

  const persistirRelacionadosNovoPrestador = async (prestadorId: string) => {
    // 1) Veículos preenchidos antes do primeiro salvamento
    for (const v of p.veiculos || []) {
      try {
        const payloadVeiculo = sanitizeVeiculoPayload({
          placa: v.placa,
          ...camposTipoVeiculo(v.tipoVeiculo),
          tipo_carroceria: v.tipoCarroceria,
          classificacao_termica: v.classificacaoTermica,
          marca: v.marca,
          modelo: v.modelo,
          ano_fabricacao: v.ano,
          ano: v.ano,
          cor: v.cor,
          renavam: v.renavam,
          antt: v.antt,
          proprietario_nome: v.proprietario,
          proprietario_documento: v.cpfCnpjProprietario,
          capacidade_kg: v.capacidadeKg,
          capacidade_m3: v.capacidadeM3,
          media_consumo_km_l: v.mediaConsumoKmPorL,
          custo_manutencao_km: v.custoManutencaoKm,
          tipo_combustivel: v.tipoCombustivel,
          comprimento_m: v.comprimento,
          largura_m: v.largura,
          altura_m: v.altura,
          tipo_carga: v.tipoCarga,
          temperatura_min: v.tempMin,
          temperatura_max: v.tempMax,
          rastreador: v.rastreador === "Sim",
          seguro: v.possuiSeguro,
          restricoes_regiao: v.restricoesRegiao,
          observacoes: v.observacoesOperacionais,
          principal: v.principal ?? false,
          status: "ativo",
          prestador_vinculado: prestadorId,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        await insertComRetryColunasOpcionais("veiculos", payloadVeiculo);
      } catch (erro) {
        console.warn("[Prestador] Falha ao persistir veículo do novo cadastro:", erro);
      }
    }

    // 2) Preferências (perfil de talento)
    try {
      const restricoes = parseRestricoesJson(perfilTalento.restricoesOperacionais);
      const distanciaTexto = perfilTalento.distanciaMaxColetaKm.trim();
      const distancia = distanciaTexto ? Number(distanciaTexto) : null;
      await supabase.from("prestador_perfil_talento").upsert(
        {
          prestador_id: prestadorId,
          modalidade_preferencial: perfilTalento.modalidadePreferencial,
          distancia_max_coleta_km:
            distancia !== null && Number.isFinite(distancia) && distancia >= 0 ? distancia : null,
          aceita_viagens: perfilTalento.aceitaViagens,
          restricoes_operacionais: restricoes,
          status_disponibilidade: perfilTalento.statusDisponibilidade,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "prestador_id" },
      );
    } catch (erro) {
      console.warn("[Prestador] Falha ao persistir preferências do novo cadastro:", erro);
    }

    // 3) Janelas de disponibilidade
    try {
      const janelas = disponibilidadeTalento
        .filter((j) => j.diaSemana !== "" && j.horaInicio && j.horaFim)
        .map((j) => ({
          prestador_id: prestadorId,
          dia_semana: Number(j.diaSemana),
          hora_inicio: j.horaInicio,
          hora_fim: j.horaFim,
          disponivel: j.disponivel,
        }))
        .filter((j) => Number.isFinite(j.dia_semana) && j.dia_semana >= 0 && j.dia_semana <= 6 && j.hora_fim > j.hora_inicio);
      if (janelas.length > 0) {
        await supabase.from("prestador_disponibilidade").insert(janelas);
      }
    } catch (erro) {
      console.warn("[Prestador] Falha ao persistir disponibilidade do novo cadastro:", erro);
    }
  };

  const salvarPrestadorInterno = async (opcoes: { navegarAposSalvar?: boolean } = {}): Promise<string | null> => {
    if (isLoading) return null;

    const errors: string[] = [];
    if (!p.nomeCompleto?.trim()) errors.push("Nome completo");
    if (!p.cpfCnpj?.trim()) errors.push("CPF/CNPJ");
    if (!p.tipoParceiro) errors.push("Tipo de parceiro");
    if (!p.status) errors.push("Status");
    if (errors.length > 0) {
      toast.error(`Preencha os campos obrigatórios: ${errors.join(", ")}`);
      return null;
    }

    try {
      setIsLoading(true);
      const idAtual = p.id || initial?.id || "";
      const isUpdate = Boolean(idAtual);

      // E2E-05D — coerência: liberado_app SÓ pode ser true quando status ativo/aprovado.
      const statusCanonico = normalizarStatusPrestador(p.status);
      const pEfetivo = statusCanonico === "ativo" ? p : { ...p, liberadoApp: false };

      const payload = isUpdate ? toPrestadorUpdate(pEfetivo) : toPrestadorInsert(pEfetivo);
      const sanitizedPayload = sanitizePrestadorPayload(payload);

      console.log("Payload enviado:", sanitizedPayload);

      if (isUpdate) {
        const { data, error } = await supabase
          .from("prestadores")
          .update(sanitizedPayload)
          .eq("id", idAtual)
          .select();
        if (error) {
          console.error("SUPABASE ERROR:", { message: error.message, details: error.details, hint: error.hint, code: error.code });
          toast.error(`Erro ao salvar: ${error.message}`);
          return null;
        }
        const affectedRows = data?.length ?? 0;
        if (affectedRows === 0) {
          toast.error("Atualização falhou: registro não encontrado no banco.");
          return null;
        }
        const { data: rereadData, error: rereadError } = await supabase
          .from("prestadores")
          .select("id, nome_completo, cpf_cnpj, status")
          .eq("id", idAtual)
          .single();
        if (rereadError || !rereadData) {
          console.error("UPDATE reread falhou:", rereadError);
          toast.error("Atualização executada mas não confirmada na releitura. Contate suporte.");
          return null;
        }
        console.log("[UPDATE REREAD] Registro confirmado:", rereadData);
        upsertPrestadorCache(montarPrestadorCacheDePayload(idAtual, sanitizedPayload));
        toast.success("Prestador atualizado com sucesso!");
        descartarRascunhoForm(draftKey);
        if (opcoes.navegarAposSalvar !== false) onBack();
        return idAtual;
      }

      // CREATE — retry progressivo removendo colunas opcionais inexistentes no schema
      const insertRes = await insertComRetryColunasOpcionais("prestadores", sanitizedPayload);
      if (insertRes.error) {
        console.error("SUPABASE ERROR:", {
          message: insertRes.error.message,
          details: insertRes.error.details,
          code: insertRes.error.code,
        });
        toast.error(`Erro ao salvar: ${insertRes.error.message || "falha desconhecida"}`);
        return null;
      }
      const persistedId = String(insertRes.data?.[0]?.id || "");
      if (!persistedId) {
        console.error("INSERT retornou dados vazios:", insertRes.data);
        toast.error("Cadastro falhou: banco não retornou registro. Tente novamente.");
        return null;
      }

      const { data: rereadData, error: rereadError } = await supabase
        .from("prestadores")
        .select("id, nome_completo, cpf_cnpj, status")
        .eq("id", persistedId)
        .single();
      if (rereadError || !rereadData) {
        console.error("CREATE reread falhou:", rereadError);
        toast.error("Cadastro inserido mas não confirmado na releitura. Contate suporte.");
        return null;
      }
      console.log("[CREATE REREAD] Registro confirmado:", rereadData);

      // Persiste preferências, disponibilidade e veículos preenchidos antes do 1º salvamento
      await persistirRelacionadosNovoPrestador(persistedId);

      // Envia documentos pendentes (somente após releitura confirmada)
      if (documentosPendentes.length > 0) {
        toast.info("Enviando documentos pendentes...");
        for (const doc of documentosPendentes) {
          try {
            await enviarDocumentoOperacionalPrestador({
              file: doc.file,
              prestadorId: persistedId,
              tipo: doc.tipo,
              nome: doc.file.name,
            });
          } catch (erro) {
            console.warn(`[Documentos] Falha ao enviar ${doc.tipo}:`, erro);
          }
        }
      }

      // Atualiza o estado local (permite continuar na mesma tela — ex.: criar conta)
      setP((prev) => ({ ...prev, id: persistedId }));
      upsertPrestadorCache(montarPrestadorCacheDePayload(persistedId, sanitizedPayload));

      toast.success("Prestador cadastrado com sucesso!");
      descartarRascunhoForm(draftKey);
      if (opcoes.navegarAposSalvar !== false) onBack();
      return persistedId;
    } catch (error: any) {
      console.error("Erro ao salvar prestador:", error);
      toast.error("Erro ao salvar dados no Supabase");
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const handleSave = async () => {
    await salvarPrestadorInterno({ navegarAposSalvar: true });
  };

  const criarOuVincularConta = async () => {
    if (salvandoParaAcesso || isLoading) return;
    setSalvandoParaAcesso(true);
    try {
      const idExistente = p.id || initial?.id;
      if (!idExistente) {
        if (!emailAcesso.trim()) {
          toast.error("Informe o e-mail de acesso do aplicativo.");
          return;
        }
        // No modo /novo: salva o cadastro automaticamente e em seguida já cria/vincula
        // a conta do aplicativo, gerando a senha numérica de 6 dígitos.
        const salvoId = await salvarPrestadorInterno({ navegarAposSalvar: false });
        if (!salvoId) return;
        await executarAcaoAcesso("ativar_e_gerar_credenciais", salvoId);
        return;
      }
      if (isDirty) {
        const salvoId = await salvarPrestadorInterno({ navegarAposSalvar: false });
        if (!salvoId) return;
      }
      setModalAprovarOpen(true);
    } finally {
      setSalvandoParaAcesso(false);
    }
  };

  const rodizioPlacaVeiculo = useMemo(() => {
    const digito = ultimoDigitoPlaca(novoVeiculo.placa);
    if (!digito) return null;
    return { digito, dia: RODIZIO_SP_DIGITOS[digito] || "" };
  }, [novoVeiculo.placa]);

  const rodizioPlacasMotorista = useMemo(() => {
    const placas = new Set<string>();
    for (const v of p.veiculos || []) {
      if (v.placa) placas.add(String(v.placa).toUpperCase());
    }
    if (p.placa) placas.add(String(p.placa).toUpperCase());
    return Array.from(placas)
      .map((placa) => {
        const digito = ultimoDigitoPlaca(placa);
        return { placa, digito, dia: digito ? RODIZIO_SP_DIGITOS[digito] || "" : "" };
      })
      .filter((item) => item.digito);
  }, [p.veiculos, p.placa]);

  const veiculoResumoTalent = useMemo(() => {
    const veiculo = p.veiculos?.find((v) => v.principal) || p.veiculos?.[0];
    if (!veiculo) return "";
    return TIPO_VEICULO_LABEL[veiculo.tipoVeiculo] || String(veiculo.tipoVeiculo || "");
  }, [p.veiculos]);

  const documentosMidias = useMemo<LightboxMedia[]>(
    () =>
      (p.documentos || [])
        .filter((d) => d.url && !urlDocumentoEhPdf(d.url))
        .map((d) => ({
          url: d.url as string,
          label: `${d.tipo}${d.nomeArquivo ? ` — ${d.nomeArquivo}` : ""}`,
        })),
    [p.documentos],
  );

  // Regra 12: isCandidato quando o prestador está em etapas iniciais do funil
  const isCandidatoTalento = useMemo(() => {
    const etapasIniciais = [
      "novo_candidato", "novo_cadastro", "cadastro_iniciado", "cadastro_concluido",
      "em_triagem", "em_analise_perfil", "em_analise", "aguardando_documentacao",
      "em_verificacao_documental", "em_avaliacao_situacional", "em_entrevista",
    ];
    return etapasIniciais.includes(candidateStageTalento);
  }, [candidateStageTalento]);

  const toggleModalidadeTalento = (modalidade: string) => {
    setPerfilTalento((prev) => ({
      ...prev,
      modalidadePreferencial: prev.modalidadePreferencial.includes(modalidade)
        ? prev.modalidadePreferencial.filter((m) => m !== modalidade)
        : [...prev.modalidadePreferencial, modalidade],
    }));
  };

  const atualizarRestricaoPerfil = (patch: Record<string, unknown>) => {
    setPerfilTalento((prev) => {
      const atual = parseRestricoesJson(prev.restricoesOperacionais);
      const novo: Record<string, unknown> = { ...atual, ...patch };
      for (const [k, v] of Object.entries(novo)) {
        if (v === false || v === "" || v === null || v === undefined) delete novo[k];
        else if (Array.isArray(v) && v.length === 0) delete novo[k];
      }
      return {
        ...prev,
        restricoesOperacionais: Object.keys(novo).length > 0 ? JSON.stringify(novo) : "",
      };
    });
  };

  const salvarPerfilTalento = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de editar o perfil de talento.");
      return;
    }
    let restricoes: unknown = {};
    const textoRestricoes = perfilTalento.restricoesOperacionais.trim();
    if (textoRestricoes) {
      try {
        restricoes = JSON.parse(textoRestricoes);
      } catch {
        toast.error("Restrições operacionais: JSON inválido. Revise o conteúdo.");
        return;
      }
    }
    const distanciaTexto = perfilTalento.distanciaMaxColetaKm.trim();
    const distancia = distanciaTexto ? Number(distanciaTexto) : null;
    if (distancia !== null && (!Number.isFinite(distancia) || distancia < 0)) {
      toast.error("Distância máxima de coleta inválida.");
      return;
    }

    setSalvandoPerfilTalento(true);
    try {
      const { error } = await supabase.from("prestador_perfil_talento").upsert(
        {
          prestador_id: p.id,
          modalidade_preferencial: perfilTalento.modalidadePreferencial,
          distancia_max_coleta_km: distancia,
          aceita_viagens: perfilTalento.aceitaViagens,
          restricoes_operacionais: restricoes,
          status_disponibilidade: perfilTalento.statusDisponibilidade,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "prestador_id" },
      );
      if (error) throw error;
      toast.success("Perfil e preferências salvos.");
    } catch (error) {
      const mensagem = error instanceof Error ? error.message : String(error);
      toast.error(`Não foi possível salvar o perfil: ${mensagem}`);
    } finally {
      setSalvandoPerfilTalento(false);
    }
  };

  const adicionarJanelaTalento = () => {
    setDisponibilidadeTalento((prev) => [
      ...prev,
      {
        key: `janela-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        diaSemana: "1",
        horaInicio: "08:00",
        horaFim: "18:00",
        disponivel: true,
      },
    ]);
  };

  const aplicarDisponibilidadeRapida = (dias: number[], rotulo: string) => {
    const janelaBase = disponibilidadeTalento.find((j) => j.horaInicio && j.horaFim);
    const horaInicio = janelaBase?.horaInicio || "08:00";
    const horaFim = janelaBase?.horaFim || "18:00";
    setDisponibilidadeTalento(
      dias.map((dia, idx) => ({
        key: `rapida-${dia}-${Date.now()}-${idx}`,
        diaSemana: String(dia),
        horaInicio,
        horaFim,
        disponivel: true,
      })),
    );
    toast.success(`Disponibilidade aplicada (${rotulo}) das ${horaInicio} às ${horaFim}.`);
  };

  const salvarAvaliacaoRapida = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de registrar a avaliação situacional.");
      return;
    }
    const nota = Math.min(5, Math.max(1, Number(avaliacaoRapida.notaGeral) || 5));
    const pontualidade = Math.min(5, Math.max(1, Number(avaliacaoRapida.pontualidade) || 1));
    const apresentacao = Math.min(5, Math.max(1, Number(avaliacaoRapida.apresentacao) || 1));
    const cuidadoCarga = Math.min(5, Math.max(1, Number(avaliacaoRapida.cuidadoCarga) || 1));
    const parecer = avaliacaoRapida.parecer.trim();
    const recomendacao = avaliacaoRapida.recomendacao;
    setSalvandoAvaliacaoRapida(true);
    try {
      const meta = {
        origem: "gestor_operacional",
        tipo: "avaliacao_situacional",
        avaliacao_rapida: {
          nota_geral: nota,
          pontualidade,
          apresentacao,
          cuidado_carga: cuidadoCarga,
        },
        parecer,
        recomendacao,
        registrado_por: user?.name || user?.email || "TMS",
        data_hora: new Date().toISOString(),
      };
      const { error } = await supabase.from("portal_avaliacoes").insert({
        prestador_id: p.id,
        nota,
        comentario: parecer || `Recomendação: ${recomendacao}`,
        canal: "avaliacao_situacional",
        metadata: meta,
      });
      if (error) throw error;
      const atualizadas = await buscarAvaliacoesSituacionaisPrestador(p.id);
      setAvaliacoesTalento(atualizadas);
      setModalAvaliacaoRapidaOpen(false);
      setAvaliacaoRapida({ ...AVALIACAO_RAPIDA_VAZIA });
      toast.success("Avaliação situacional registrada e resumo atualizado.");
    } catch (error) {
      console.error("Erro ao salvar avaliação situacional:", error);
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a avaliação situacional.");
    } finally {
      setSalvandoAvaliacaoRapida(false);
    }
  };

  const salvarDisponibilidadeTalento = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de editar a disponibilidade.");
      return;
    }
    const janelas = disponibilidadeTalento
      .filter((j) => j.diaSemana !== "" && j.horaInicio && j.horaFim)
      .map((j) => ({
        prestador_id: p.id,
        dia_semana: Number(j.diaSemana),
        hora_inicio: j.horaInicio,
        hora_fim: j.horaFim,
        disponivel: j.disponivel,
      }));

    if (janelas.some((j) => !Number.isFinite(j.dia_semana) || j.dia_semana < 0 || j.dia_semana > 6)) {
      toast.error("Dia da semana inválido.");
      return;
    }
    if (janelas.some((j) => j.hora_fim <= j.hora_inicio)) {
      toast.error("O fim da janela deve ser depois do início.");
      return;
    }

    setSalvandoDisponibilidade(true);
    try {
      const { error: deleteError } = await supabase
        .from("prestador_disponibilidade")
        .delete()
        .eq("prestador_id", p.id);
      if (deleteError) throw deleteError;

      if (janelas.length > 0) {
        const { error } = await supabase.from("prestador_disponibilidade").insert(janelas);
        if (error) throw error;
      }
      toast.success("Disponibilidade atualizada.");
    } catch (error) {
      const mensagem = error instanceof Error ? error.message : String(error);
      toast.error(`Não foi possível salvar a disponibilidade: ${mensagem}`);
    } finally {
      setSalvandoDisponibilidade(false);
    }
  };

  const usuarioComunicacao = user?.name || user?.email || "TMS";
  const podeReativarCandidato =
    candidateStageTalento === "banco_de_talentos" ||
    candidateStageTalento === "homologado_indisponivel" ||
    normalizarStatusPrestador(p.status) === "inativo";

  const comunicarWhatsAppPrestador = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de enviar mensagens.");
      return;
    }
    const mensagem =
      `Olá, ${p.nomeCompleto || "parceiro"}! Aqui é a Conexão Express. ` +
      `Estamos entrando em contato para falar sobre oportunidades de operação. Podemos conversar?`;
    const url = await enviarWhatsAppTalent({
      prestadorId: p.id,
      nome: p.nomeCompleto || "Prestador",
      telefone: p.whatsapp || p.telefone,
      mensagem,
      usuario: usuarioComunicacao,
    });
    window.open(url, "_blank");
    toast.success("WhatsApp aberto e interação registrada no CRM.");
  };

  const notificarAppPrestador = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de notificar pelo App.");
      return;
    }
    try {
      await notificarAppTalent({
        prestadorId: p.id,
        nome: p.nomeCompleto || "Prestador",
        mensagem: "A Conexão Express enviou uma mensagem para você. Abra o App para verificar.",
        usuario: usuarioComunicacao,
      });
      toast.success("Notificação enviada no App e registrada no CRM.");
    } catch (error) {
      const mensagem = error instanceof Error ? error.message : String(error);
      toast.error(`Não foi possível notificar no App: ${mensagem}`);
    }
  };

  const reativarCandidatoPrestador = async () => {
    if (!p.id) {
      toast.error("Salve o prestador antes de reativar o candidato.");
      return;
    }
    const resultado = await reativarCandidatoTalent({
      prestadorId: p.id,
      nome: p.nomeCompleto || "Prestador",
      telefone: p.whatsapp || p.telefone,
      regiao: p.regiaoPrincipal,
      stageAtual: candidateStageTalento,
      usuario: usuarioComunicacao,
    });
    setCandidateStageTalento(resultado.novoStage);
    window.open(resultado.whatsappUrl, "_blank");
    toast.success("Candidato reativado e template de disponibilidade aberto no WhatsApp.");
  };

  const docGeral = () => {
    if (!p.documentos?.length) return { label: "Pendente", cls: "bg-yellow-100 text-yellow-700" };
    if (p.documentos.some((d) => d.status === "vencido" || d.status === "reprovado")) return { label: "Vencido", cls: "bg-red-100 text-red-700" };
    if (p.documentos.some((d) => d.status === "pendente" || d.status === "vencendo" || d.status === "em_analise")) return { label: "Pendente", cls: "bg-yellow-100 text-yellow-700" };
    return { label: "Completo", cls: "bg-green-100 text-green-700" };
  };

  const statusAcesso = normalizarStatusPrestador(p.status);
  const motoristaAtivo = statusAcesso === "ativo" && p.liberadoApp === true && contaAcessoExiste === true;
  const senhaExibida = senhaVisivel ? (senhaRevelada || senhaTemporaria || "") : "";
  const podeRevelarSenha =
    acessoSenhaTipo === "PIN 6 dígitos" &&
    (cofreDisponivel || Boolean(senhaRevelada) || Boolean(senhaTemporaria));
  const modalidadesEscolhidas = perfilTalento.modalidadePreferencial
    .map((modalidade) => MODALIDADE_LABEL[modalidade] || modalidade)
    .filter(Boolean);
  const modalidadesPreferidas =
    perfilTalento.modalidadePreferencial.includes("contrato") &&
    perfilTalento.modalidadePreferencial.includes("esporadico") &&
    perfilTalento.modalidadePreferencial.length === 2
      ? "Ambos (Contrato e Esporádico)"
      : modalidadesEscolhidas.join(" · ");

  const avaliacoesRapidas = avaliacoesTalento.filter((a) => a.origemRapida);
  const ultimaAvaliacaoRapida = avaliacoesRapidas[0] || null;

  return (
    <div className="w-full px-6 space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <Button variant="ghost" size="icon" onClick={handleRequestBack}><ArrowLeft className="w-5 h-5" /></Button>
          <h2 className="truncate text-lg font-bold sm:text-xl">{isNew ? "Cadastrar Prestador" : (p.nomeFantasia || p.nomeCompleto)}</h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {p.id && (
            <>
              {!motoristaAtivo && (statusAcesso === "analise" || contaAcessoExiste !== true) && (
                <Button
                  size="sm"
                  className="gap-1.5 bg-emerald-600 text-white shadow-md shadow-emerald-200 hover:bg-emerald-700"
                  onClick={() => setModalAprovarOpen(true)}
                  title="Aprovar cadastro, liberar permissões do App e gerar login/senha em 1 clique"
                >
                  <KeyRound className="w-4 h-4" /> Aprovar & Gerar Acesso
                </Button>
              )}
              <Button variant="outline" size="sm" className="gap-1.5 border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100" onClick={() => void comunicarWhatsAppPrestador()}>
                <MessageCircle className="w-4 h-4" /> Enviar WhatsApp
              </Button>
              <Button variant="outline" size="sm" className="gap-1.5 border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100" onClick={() => void notificarAppPrestador()}>
                <BellRing className="w-4 h-4" /> Notificação App
              </Button>
              {podeReativarCandidato && (
                <Button variant="outline" size="sm" className="gap-1.5 border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100" onClick={() => void reativarCandidatoPrestador()}>
                  <RefreshCw className="w-4 h-4" /> Reativar Candidato
                </Button>
              )}
              <Button variant="outline" size="sm" className="gap-1.5 border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 focus:ring-2" onClick={() => setModalContratoOpen(true)}>
                <FileSignature className="w-4 h-4" />
                Gerar Contrato
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Resumo Operacional - Motor de Verificação (Etapa 7: perfil operacional automático) */}
      {p.id && sosAtivos.length > 0 && (
        <div className="rounded-xl border-2 border-red-300 bg-red-50 p-3 flex items-start gap-3">
          <div className="h-10 w-10 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="font-bold text-red-800">Bloqueado para Novas Oportunidades (Aguardando Liberação da Torre)</p>
            <p className="text-xs text-red-700 mt-0.5">Repasse da OS Retido até Conferência de Carga (Retorno à Base ou Transbordo)</p>
            <p className="text-[11px] text-red-600 mt-1">{sosAtivos.length} ocorrência(s) de segurança ativa(s) para este prestador parceiro.</p>
          </div>
        </div>
      )}

      <ConexaoTalentAIProfile
        veiculo={veiculoResumoTalent}
        regiao={
          p.regiaoPrincipal ||
          [p.endereco?.cidade, p.endereco?.estado].filter(Boolean).join(" - ")
        }
        modalidades={perfilTalento.modalidadePreferencial}
        distanciaMaxColetaKm={perfilTalento.distanciaMaxColetaKm}
        aceitaViagens={perfilTalento.aceitaViagens}
        restricoesOperacionais={perfilTalento.restricoesOperacionais}
        statusDisponibilidade={perfilTalento.statusDisponibilidade}
        disponibilidade={disponibilidadeTalento.map((d) => ({
          dia_semana: Number(d.diaSemana),
          hora_inicio: d.horaInicio,
          hora_fim: d.horaFim,
          disponivel: d.disponivel,
        }))}
        avaliacoes={avaliacoesTalento.map((a) => ({
          competencia: a.competencia,
          pontuacao: a.pontuacao,
          cenarioTitulo: a.cenarioTitulo,
        }))}
        treinamentos={treinamentosTalento}
        performance={{
          totalEntregas: qtdEntregasReais,
          pontualidade: null,
          ocorrencias: ocorrenciasReais.length,
          isCandidato: isCandidatoTalento,
        }}
        loading={loadingTalento}
      />

      <div className="flex flex-col xl:flex-row gap-6">
        {/* Card Lateral - FIXO NA ESQUERDA */}
        <div className="xl:w-[340px] xl:sticky xl:top-4 xl:h-fit shrink-0 order-2 xl:order-1 space-y-4">
          <Card className="shadow-sm border-muted/60">
            <CardContent className="p-6 flex flex-col items-center text-center">
              <div className="relative mb-4 group">
                <input type="file" accept="image/*" className="hidden" id="foto-upload" onChange={handleFotoUpload} disabled={isUploading} />
                <Avatar className="w-32 h-32 border-4 border-background shadow-xl">
                  {fotoPreview ? (
                    <img src={fotoPreview} alt="Foto" className="w-full h-full object-cover rounded-full" />
                  ) : (
                    <AvatarFallback className="text-3xl bg-muted">{p.nomeCompleto?.split(" ").map((n) => n[0]).slice(0, 2).join("") || "?"}</AvatarFallback>
                  )}
                </Avatar>
                <label htmlFor="foto-upload" className="absolute bottom-1 right-1 w-9 h-9 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-lg cursor-pointer hover:bg-primary/90 transition-all group-hover:scale-110">
                  <Camera className="w-4 h-4" />
                </label>
              </div>
              
              <div className="w-full space-y-1 mb-4">
                <h3 className="font-bold text-lg truncate px-2">{p.nomeCompleto || "Novo Prestador"}</h3>
                <p className="text-xs text-muted-foreground">{p.cpfCnpj || "CPF/CNPJ não informado"}</p>
              </div>

              {p.status && (
                <Badge className={`${STATUS_COR[normalizarStatusPrestador(p.status)]} px-4 py-1 text-[10px] uppercase tracking-wider mb-4`}>
                  {STATUS_LABEL[normalizarStatusPrestador(p.status)]}
                </Badge>
              )}
              
              <div className="flex flex-col items-center gap-1 w-full pt-4 border-t border-muted/40">
                <div className="flex items-center gap-1.5">{renderStars(p.scoreInterno || 0, "w-5 h-5")}</div>
                <p className="text-xs font-semibold mt-1">Score: {p.scoreInterno?.toFixed(1) || "0.0"} / 5.0</p>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-sm border-muted/60">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-xs uppercase text-muted-foreground tracking-widest font-bold">Resumo Operacional</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 space-y-3 text-sm">
              <div className="flex justify-between items-center py-2 border-b border-muted/40">
                <span className="text-muted-foreground text-xs">Desde / Cadastro</span>
                <span className="text-xs font-bold">{formatarDataBR(p.dataCadastro) || "-"}</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b border-muted/40">
                <span className="text-muted-foreground text-xs">Aprovação</span>
                <span className="text-xs font-bold text-emerald-600">{formatarDataBR(p.dataAprovacao) || "Em análise"}</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b border-muted/40">
                <span className="text-muted-foreground text-xs">Idade</span>
                <span className="text-xs font-bold">{calculateAge(p.dataNascimento)} anos</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b border-muted/40">
                <span className="text-muted-foreground text-xs">Total Entregas</span>
                <span className="text-xs font-bold">{qtdEntregasReais ?? "—"} saídas</span>
              </div>
              <div className="flex justify-between items-center py-2 border-b border-muted/40">
                <span className="text-muted-foreground text-xs">Ocorrências</span>
                <span className={`text-xs font-bold ${ocorrenciasReais.length > 0 ? 'text-red-500' : 'text-muted-foreground'}`}>
                  {ocorrenciasReais.length} registrada(s)
                </span>
              </div>
              
              <div className="pt-2">
                <p className="text-xs text-muted-foreground mb-2 font-bold uppercase tracking-tighter">Observação / Torre</p>
                <div className="bg-muted/30 p-3 rounded-lg text-xs italic text-muted-foreground border border-muted/40">
                  {p.observacoesTorre || "Nenhuma observação operacional registrada."}
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Abas principais - DIREITA */}
        <div className="flex-1 min-w-0 order-1 xl:order-2">
          <Tabs defaultValue="dados" className="w-full">
            <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1 bg-muted/60 p-1 [&>button]:px-2 [&>button]:text-[11px] sm:[&>button]:text-xs">
              <TabsTrigger value="dados">Dados Gerais</TabsTrigger>
              <TabsTrigger value="documentacao">Documentação</TabsTrigger>
              <TabsTrigger value="veiculos">Veículos</TabsTrigger>
              <TabsTrigger value="homologacao">Homologação</TabsTrigger>
              <TabsTrigger value="financeiro">Financeiro</TabsTrigger>
              <TabsTrigger value="qualidade">Qualidade</TabsTrigger>
              <TabsTrigger value="torre">Torre</TabsTrigger>
              <TabsTrigger value="ocorrencias">Ocorrências</TabsTrigger>
              <TabsTrigger value="permissoes">Permissões</TabsTrigger>
              <TabsTrigger value="talent">Perfil e Preferências</TabsTrigger>
              <TabsTrigger value="disponibilidade">Disponibilidade</TabsTrigger>
              {podeVerAvaliacao && (
                <TabsTrigger value="avaliacao_situacional">Avaliação Situacional</TabsTrigger>
              )}
            </TabsList>

          {/* ABA 1 - DADOS GERAIS */}
          <TabsContent value="dados" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Identificação</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                <div><Label className="text-xs">Nome completo / Razão social</Label><Input value={p.nomeCompleto || ""} onChange={(e) => handleChange('nomeCompleto', e.target.value)} /></div>
                <div><Label className="text-xs">CPF / CNPJ</Label><Input value={p.cpfCnpj || ""} onChange={(e) => handleChange('cpfCnpj', e.target.value)} /></div>
                <div><Label className="text-xs">RG</Label><Input value={p.rgIe || ""} onChange={(e) => handleChange('rgIe', e.target.value)} /></div>
                <div><Label className="text-xs">Data de nascimento</Label><Input type="date" value={p.dataNascimento || ""} onChange={(e) => handleChange('dataNascimento', e.target.value)} /></div>
                <div><Label className="text-xs">Telefone principal</Label><Input value={p.telefone || ""} onChange={(e) => handleChange('telefone', e.target.value)} /></div>
                <div><Label className="text-xs">WhatsApp</Label><Input value={p.whatsapp || ""} onChange={(e) => handleChange('whatsapp', e.target.value)} /></div>
                <div><Label className="text-xs">E-mail</Label><Input value={p.email || ""} onChange={(e) => handleChange('email', e.target.value)} /></div>
                <div><Label className="text-xs">CNH</Label><Input value={p.cnh || ""} onChange={(e) => handleChange('cnh', e.target.value)} placeholder="Nº da CNH" /></div>
                <div><Label className="text-xs">ANTT</Label><Input value={p.antt || ""} onChange={(e) => handleChange('antt', e.target.value)} placeholder="Nº ANTT" /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Tipo de Parceiro</CardTitle></CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-3">
                  {(Object.entries(TIPO_PARCEIRO_LABEL) as [TipoParceiro, string][]).map(([key, label]) => (
                    <label key={key} onClick={() => handleChange('tipoParceiro', key)} className={`flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer transition-all ${p.tipoParceiro === key ? "ring-2 ring-primary border-primary bg-primary/5" : "hover:bg-muted"}`}>
                      <div className={`w-3 h-3 rounded-full ${TIPO_PARCEIRO_COR[key].split(" ")[0]}`} />
                      <span className="text-sm font-medium">{label}</span>
                    </label>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Status</CardTitle></CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-3">
                  {STATUS_OPCOES_CANONICAS.map((key) => [key, STATUS_LABEL[key]] as [StatusPrestador, string]).map(([key, label]) => (
                    <label key={key} onClick={() => handleChange('status', key)} className={`flex items-center gap-2 px-4 py-2 rounded-lg border cursor-pointer transition-all ${normalizarStatusPrestador(p.status) === key ? "ring-2 ring-primary border-primary bg-primary/5" : "hover:bg-muted"}`}>
                      <div className={`w-3 h-3 rounded-full ${STATUS_COR[key].split(" ")[0]}`} />
                      <span className="text-sm font-medium">{label}</span>
                    </label>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Liberado no Aplicativo</CardTitle></CardHeader>
              <CardContent>
                <div className="flex items-center gap-3">
                  <Switch
                    id="liberado_app"
                    checked={p.liberadoApp ?? false}
                    onCheckedChange={(checked) => {
                      setP((prev) => ({
                        ...prev,
                        liberadoApp: checked,
                        ...(checked
                          ? { permissoes: Object.fromEntries(PERMISSOES_APP.map(({ field }) => [field, true])) }
                          : {}),
                      }));
                      setIsDirty(true);
                    }}
                  />
                  <Label htmlFor="liberado_app" className="text-sm cursor-pointer">
                    {p.liberadoApp ? "Librado para receber operações via aplicativo" : "Sem acesso ao aplicativo (somente rede interna)"}
                  </Label>
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Controla se o prestador pode receber e aceitar oportunidades pela rede interna.
                  Prestadores inativos, bloqueados ou com documentos vencidos devem ter este desligado.
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Endereço</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div><Label className="text-xs">CEP</Label>
                  <div className="relative">
                    <Input 
                      value={p.endereco?.cep || ''} 
                      onChange={e => {
                        const v = e.target.value.replace(/\D/g, '');
                        const formatted = v.length > 5 ? v.replace(/^(\d{5})(\d)/, '$1-$2') : v;
                        handleChangeAddress('cep', formatted);
                      }}
                      onBlur={handleCEPBlur}
                      placeholder="00000-000" 
                      maxLength={9}
                      className={cepLoading ? "pr-8" : ""}
                    />
                    {cepLoading && <Loader2 className="absolute right-2 top-2.5 w-4 h-4 animate-spin text-slate-400" />}
                  </div>
                </div>
                <div className="lg:col-span-2"><Label className="text-xs">Rua</Label><Input value={p.endereco?.rua || ''} onChange={e => handleChangeAddress('rua', e.target.value)} /></div>
                <div><Label className="text-xs">Número</Label><Input value={p.endereco?.numero || ''} onChange={e => handleChangeAddress('numero', e.target.value)} /></div>
                <div><Label className="text-xs">Complemento</Label><Input value={p.endereco?.complemento || ''} onChange={e => handleChangeAddress('complemento', e.target.value)} /></div>
                <div><Label className="text-xs">Bairro</Label><Input value={p.endereco?.bairro || ''} onChange={e => handleChangeAddress('bairro', e.target.value)} /></div>
                <div><Label className="text-xs">Cidade</Label><Input value={p.endereco?.cidade || ''} onChange={e => handleChangeAddress('cidade', e.target.value)} /></div>
                <div><Label className="text-xs">Estado</Label><Input value={p.endereco?.estado || ''} onChange={e => handleChangeAddress('estado', e.target.value)} /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Região e Operação</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <Label className="text-xs">Região principal</Label>
                  <Select value={p.regiaoPrincipal || ""} onValueChange={(val) => handleChange('regiaoPrincipal', val)}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {["Todos os estados do Brasil", "Todas as capitais", "Grande SP", "ABC Paulista", "Interior SP", "Litoral SP", "Vale do Paraíba", "Baixada Santista", "Campinas", "Sorocaba", "Ribeirão Preto", "Rio de Janeiro Capital", "Grande Rio", "Belo Horizonte", "Curitiba", "Florianópolis", "Porto Alegre", "Salvador", "Recife", "Fortaleza", "Brasília", "Goiânia", "Manaus", "Belém", "Vitória", "Acre", "Alagoas", "Amapá", "Amazonas", "Bahia", "Ceará", "Distrito Federal", "Espírito Santo", "Goiás", "Maranhão", "Mato Grosso", "Mato Grosso do Sul", "Minas Gerais", "Pará", "Paraíba", "Paraná", "Pernambuco", "Piauí", "Rio de Janeiro", "Rio Grande do Norte", "Rio Grande do Sul", "Rondônia", "Roraima", "Santa Catarina", "São Paulo", "Sergipe", "Tocantins"].map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs">Regiões secundárias</Label><Input value={p.regioesSecundarias?.join(", ") || ""} onChange={(e) => handleChange('regioesSecundarias', e.target.value.split(",").map(s => s.trim()).filter(Boolean))} /></div>
                <div><Label className="text-xs">Origem do cadastro</Label><Input value={p.origemCadastro || ""} onChange={(e) => handleChange('origemCadastro', e.target.value)} /></div>
                <div><Label className="text-xs">Indicação</Label><Input value={p.indicacao || ""} onChange={(e) => handleChange('indicacao', e.target.value)} /></div>
                <div><Label className="text-xs">Disponibilidade padrão</Label><Input value={p.disponibilidade || ""} onChange={(e) => handleChange('disponibilidade', e.target.value)} /></div>
                <div><Label className="text-xs">Turnos preferenciais</Label><Input value={p.turnosPreferenciais || ""} onChange={(e) => handleChange('turnosPreferenciais', e.target.value)} /></div>
                <div className="md:col-span-2"><Label className="text-xs">Restrições operacionais</Label><Textarea value={p.restricoesOperacionais || ""} onChange={(e) => handleChange('restricoesOperacionais', e.target.value)} rows={2} /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Preferências</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: "Aceita refrigerada", field: "aceitaRefrigerada", val: p.aceitaRefrigerada },
                  { label: "Aceita urbana", field: "aceitaUrbana", val: p.aceitaUrbana },
                  { label: "Aceita viagem", field: "aceitaDedicada", val: p.aceitaDedicada },
                  { label: "Aceita esporádica", field: "aceitaEsporadica", val: p.aceitaEsporadica },
                ].map((t) => (
                  <div key={t.label} className="flex items-center gap-2">
                    <Switch checked={!!t.val} onCheckedChange={(val) => handleChange(t.field as keyof Prestador, val)} />
                    <Label className="text-xs">{t.label}</Label>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Contatos de Emergência</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {(p.contatosEmergencia || [{}, {}, {}]).map((c, i) => (
                  <div key={i} className="grid grid-cols-3 gap-3">
                    <div><Label className="text-xs">Nome ({i + 1})</Label><Input defaultValue={c.nome} /></div>
                    <div><Label className="text-xs">Telefone</Label><Input defaultValue={c.telefone} /></div>
                    <div><Label className="text-xs">Relação</Label><Input defaultValue={c.relacao} /></div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ABA 2 - DOCUMENTAÇÃO */}
          <TabsContent value="documentacao" className="space-y-4 mt-4">
            {!p.id && (
              <div className="bg-blue-50 border border-blue-200 p-4 rounded-lg flex items-center gap-3 text-blue-700 mb-4">
                <Sparkles className="w-5 h-5" />
                <p className="text-sm font-medium">Salve o prestador primeiro para habilitar o envio de documentos.</p>
              </div>
            )}
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">Status geral:</span>
              <span className={`text-xs px-3 py-1 rounded-full font-medium ${docGeral().cls}`}>{docGeral().label}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {DOCS_TIPOS.map((tipo) => {
                const docsDoTipo = (p.documentos || []).filter((d) => d.tipo === tipo);
                const doc = docsDoTipo[0];
                const meta = documentosMetadata.find((m) => normalizarTipoDocumentoExibicao(m.tipo) === tipo);
                const docAcoes = meta ?? (doc ? documentoAcoesFallback(tipo, doc.url, p.id, p.nomeCompleto) : null);
                const arquivos = docsDoTipo.length > 0
                  ? docsDoTipo
                  : doc?.url
                    ? [doc]
                    : [];
                return (
                  <Card
                    key={tipo}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setDragOverDoc(tipo);
                    }}
                    onDragLeave={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                        setDragOverDoc((atual) => (atual === tipo ? null : atual));
                      }
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setDragOverDoc(null);
                      const file = event.dataTransfer.files?.[0];
                      if (file) void handleDocFile(tipo, file);
                    }}
                    className={
                      dragOverDoc === tipo
                        ? "border-primary bg-primary/5 ring-2 ring-primary/30 transition-colors"
                        : "transition-colors"
                    }
                  >
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-sm font-medium">{tipo}</span>
                        {docUploadProgress[tipo] ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-700 animate-pulse">
                            Enviando...
                          </span>
                        ) : documentosPendentes.some(d => d.tipo === tipo) ? (
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-blue-100 text-blue-700">
                            Anexado (Aguardando Salvar)
                          </span>
                        ) : (
                          <span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${DOC_STATUS_STYLE[doc?.status || "pendente"]}`}>
                            {DOC_STATUS_LABEL[doc?.status || "pendente"]}
                          </span>
                        )}
                      </div>
                      <p className="mb-2 text-[10px] text-muted-foreground">
                        Arraste um PDF/imagem para este cartão ou use Upload.
                      </p>
                      {doc?.dataVencimento && (
                        <p className="text-xs text-muted-foreground mb-2">Vencimento: {new Date(doc.dataVencimento).toLocaleDateString("pt-BR")}</p>
                      )}
                      {arquivos.length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {arquivos.map((arquivo, idx) => {
                            const url = arquivo.url;
                            if (!url) return null;
                            const pdf = urlDocumentoEhPdf(url);
                            const nome = arquivo.nomeArquivo || nomeArquivoDeUrl(url, `${tipo}-${idx + 1}`);
                            return (
                              <div key={`${arquivo.id || url}-${idx}`} className="relative">
                                {pdf ? (
                                  <button
                                    type="button"
                                    onClick={() => window.open(url, "_blank", "noopener,noreferrer")}
                                    className="flex h-20 w-24 flex-col items-center justify-center gap-1 rounded border border-slate-200 bg-slate-50 px-1 text-[9px] font-semibold text-slate-600 hover:bg-slate-100"
                                    title={nome}
                                  >
                                    <FileText className="h-6 w-6 text-rose-600" />
                                    <span className="w-full truncate text-center">PDF</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setDocLightboxUrl(url)}
                                    className="block overflow-hidden rounded border border-slate-200 hover:opacity-80"
                                    title={`Ampliar ${nome}`}
                                  >
                                    <img src={url} alt={`${tipo} — ${nome}`} className="h-20 w-24 object-cover" loading="lazy" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => void baixarDocumento(url, nome)}
                                  className="absolute right-0.5 top-0.5 rounded bg-black/65 px-1 py-0.5 text-[8px] font-bold text-white hover:bg-black/80"
                                  title="Baixar arquivo"
                                >
                                  Baixar
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {meta?.relatorio_ia && (
                        <p className="text-[11px] text-muted-foreground mb-2">
                          Última análise de conformidade: <strong>{meta.relatorio_ia.status}</strong>
                        </p>
                      )}
                      <input
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp"
                        className="hidden"
                        id={`doc-upload-${tipo}`}
                        onChange={(e) => handleDocUpload(tipo, e)}
                        disabled={docUploadProgress[tipo]}
                      />
                      <div className="flex items-center gap-2 mt-2">
                        <label
                          htmlFor={`doc-upload-${tipo}`}
                          className={`flex items-center gap-1 px-2 py-1 rounded border cursor-pointer text-xs h-7 ${docUploadProgress[tipo] ? "bg-muted cursor-wait" : "hover:bg-muted"}`}
                        >
                          {docUploadProgress[tipo] ? (
                            <span className="w-3 h-3 border-2 border-current border-t-transparent rounded-full animate-spin" />
                          ) : (
                            <Upload className="w-3 h-3" />
                          )} Upload
                        </label>
                        <Button 
                          variant="outline" 
                          size="sm" 
                          className="h-7 text-xs gap-1 text-primary"
                          onClick={() => void handleAnalisarIA(tipo)}
                          disabled={analisandoIATipo === tipo}
                          title={doc?.url ? "Análise de Conformidade" : "Envie o documento primeiro"}
                        >
                          {analisandoIATipo === tipo ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3 h-3" />
                          )}
                          Verificar
                        </Button>
                        {docAcoes && (
                          <DocumentoAcoesDropdown
                            documento={docAcoes}
                            onAnalisarIA={() => { void handleAnalisarIA(tipo); }}
                            onNovaVersao={(d) => {
                              if (!d.id) { toast.error("Documento sem metadados para versionar."); return; }
                              setVersionDoc(d); setVersionModo("nova"); setVersionOpen(true);
                            }}
                            onAtualizarVersao={(d) => {
                              if (!d.id) { toast.error("Documento sem metadados para versionar."); return; }
                              setVersionDoc(d); setVersionModo("atualizar"); setVersionOpen(true);
                            }}
                            onCompartilhar={(d) => {
                              if (!d.id) { toast.error("Documento sem metadados para compartilhar."); return; }
                              setShareDoc(d);
                            }}
                            onHistorico={(d) => {
                              if (!d.id) { toast.error("Documento sem histórico de metadados."); return; }
                              setHistoryDoc(d);
                            }}
                          />
                        )}
                        <Input type="date" className="h-7 text-xs w-36" defaultValue={doc?.dataVencimento} placeholder="Vencimento" />
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </TabsContent>

          {/* ABA 3 - VEÍCULOS */}
          <TabsContent value="homologacao" className="space-y-4 mt-4">
            <PrestadorHomologacaoTab prestadorId={p.id} />
          </TabsContent>

          <TabsContent value="veiculos" className="space-y-4 mt-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{p.veiculos?.length || 0} veículo(s) vinculada(s)</span>
              <Button size="sm" className="gap-1.5" onClick={() => { setNovoVeiculo({ status: "ativo" }); setModoEdicaoVeiculo("adicionar"); setModalVeiculoOpen(true); }}><Plus className="w-4 h-4" /> Adicionar Veículo</Button>
            </div>
            {(p.veiculos || []).map((v) => (
              <Card key={v.id} className="overflow-hidden border-muted/60 shadow-sm">
                <CardContent className="p-0">
                  <div className="bg-muted/30 p-4 border-b flex items-center justify-between">
                    <div className="flex items-center gap-4">
                      <div className="w-12 h-12 rounded-xl bg-primary/10 flex items-center justify-center">
                        <Truck className="w-6 h-6 text-primary" />
                      </div>
                      <div>
                        <p className="font-bold text-sm uppercase">{v.placa} — {v.marca} {v.modelo}</p>
                        <p className="text-[11px] text-muted-foreground uppercase tracking-wider">{TIPO_VEICULO_LABEL[v.tipoVeiculo]} • {v.ano}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      {(() => {
                        const dig = ultimoDigitoPlaca(v.placa);
                        if (!dig) return null;
                        return (
                          <Badge className="border border-amber-300 bg-amber-50 text-[10px] font-bold text-amber-800 hover:bg-amber-50">
                            Final {dig} • Rodízio {RODIZIO_SP_DIGITOS[dig] || ""} SP
                          </Badge>
                        );
                      })()}
                      <Badge variant="outline" className={v.status === "ativo" ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-gray-50 text-gray-600"}>
                        {v.status?.toUpperCase() || "ATIVO"}
                      </Badge>
                      <Button variant="ghost" size="icon" className="h-8 w-8" title="Editar" onClick={() => { setNovoVeiculo(v); setModoEdicaoVeiculo("editar"); setModalVeiculoOpen(true); }}><Edit className="w-4 h-4" /></Button>
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:bg-destructive/10" title="Remover" onClick={() => handleDeleteVeiculo(v.id)}><Trash2 className="w-4 h-4" /></Button>
                    </div>
                  </div>
                  
                  <div className="p-5 grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-6">
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Capacidade</Label>
                      <p className="text-sm font-medium">{v.capacidadeKg} kg / {v.capacidadeM3} m³</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Consumo / Manutenção</Label>
                      <p className="text-sm font-medium">
                        {v.mediaConsumoKmPorL ? `${v.mediaConsumoKmPorL} km/L` : "—"}
                        {v.custoManutencaoKm ? ` · R$ ${Number(v.custoManutencaoKm).toFixed(2)}/km` : ""}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Dimensões (CxLxA)</Label>
                      <p className="text-sm font-medium">{v.comprimento || 0}m x {v.largura || 0}m x {v.altura || 0}m</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Carroceria</Label>
                      <p className="text-xs font-medium">
                        {TIPOS_CARROCERIA_VEICULO.find((t) => t.value === v.tipoCarroceria)?.label || v.tipoCarroceria || "—"}
                      </p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Tipo Carga</Label>
                      <Badge variant="secondary" className="text-[10px] uppercase">{v.tipoCarga || "Seco"}</Badge>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">RENAVAM / ANTT</Label>
                      <p className="text-xs font-medium">{v.renavam || "-"} / {v.antt || "-"}</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Rastreador / Seguro</Label>
                      <p className="text-xs font-medium">{v.rastreador ? "SIM" : "NÃO"} / {v.possuiSeguro ? "SIM" : "NÃO"}</p>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] uppercase text-muted-foreground font-bold">Proprietário</Label>
                      <p className="text-xs font-medium truncate" title={`${v.proprietario || "-"} - ${v.cpfCnpjProprietario || ""}`}>
                        {v.proprietario || "-"} <span className="text-muted-foreground">({v.cpfCnpjProprietario || "Sem CPF/CNPJ"})</span>
                      </p>
                    </div>
                  </div>
                  
                  {(v.tipoCarga === "refrigerado" || v.tipoCarga === "congelado" || v.tipoCarga === "termico" || v.tipoCarga === "misto") && (
                     <div className="px-5 pb-2">
                       <div className="bg-blue-50 text-blue-700 text-[11px] p-2 rounded-lg font-medium inline-flex items-center gap-2">
                         ❄️ Faixa de Temperatura: {v.tempMin !== undefined ? v.tempMin : "?"}°C até {v.tempMax !== undefined ? v.tempMax : "?"}°C
                       </div>
                     </div>
                  )}

                  {v.restricoesRegiao && (
                    <div className="px-5 pb-2">
                      <div className="bg-red-50 text-red-700 text-[11px] p-2 rounded-lg font-medium inline-flex items-center gap-2">
                        🚫 Restrição de Região: {v.restricoesRegiao}
                      </div>
                    </div>
                  )}
                  
                  {v.observacoesOperacionais && (
                    <div className="px-5 pb-4">
                      <div className="bg-orange-50 border border-orange-100 p-3 rounded-lg flex items-start gap-2">
                        <Sparkles className="w-4 h-4 text-orange-500 mt-0.5 shrink-0" />
                        <p className="text-[11px] text-orange-800 leading-relaxed">
                          <span className="font-bold">OBSERVAÇÕES:</span> {v.observacoesOperacionais}
                        </p>
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>
            ))}
          </TabsContent>

          {/* ABA 4 - FINANCEIRO */}
          <TabsContent value="financeiro" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Dados Bancários</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div><Label className="text-xs">Banco</Label><Input value={p.banco || ""} onChange={(e) => handleChange('banco', e.target.value)} /></div>
                <div><Label className="text-xs">Agência</Label><Input value={p.agencia || ""} onChange={(e) => handleChange('agencia', e.target.value)} /></div>
                <div><Label className="text-xs">Conta</Label><Input value={p.conta || ""} onChange={(e) => handleChange('conta', e.target.value)} /></div>
                <div><Label className="text-xs">Dígito</Label><Input value={p.digito || ""} onChange={(e) => handleChange('digito', e.target.value)} /></div>
                <div><Label className="text-xs">Tipo de conta</Label>
                  <Select value={p.tipoConta || "Corrente"} onValueChange={(val) => handleChange('tipoConta', val)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="Corrente">Corrente</SelectItem><SelectItem value="Poupança">Poupança</SelectItem></SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs">Favorecido</Label><Input value={p.favorecido || ""} onChange={(e) => handleChange('favorecido', e.target.value)} /></div>
                <div><Label className="text-xs">CPF/CNPJ favorecido</Label><Input value={p.cpfCnpjFavorecido || ""} onChange={(e) => handleChange('cpfCnpjFavorecido', e.target.value)} /></div>
                <div><Label className="text-xs">Chave Pix</Label><Input value={p.chavePix || ""} onChange={(e) => handleChange('chavePix', e.target.value)} /></div>
                <div><Label className="text-xs">Tipo chave Pix</Label>
                  <Select value={p.tipoChavePix || ""} onValueChange={(val) => handleChange('tipoChavePix', val)}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {["CPF/CNPJ", "E-mail", "Telefone", "Aleatória"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Valores</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div><Label className="text-xs">Diária</Label><Input type="number" value={p.valorDiaria || ""} onChange={(e) => handleChange('valorDiaria', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Km Excedente</Label><Input type="number" value={p.valorKm || ""} onChange={(e) => handleChange('valorKm', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Franquia KM</Label><Input type="number" value={p.franquiaKm || ""} onChange={(e) => handleChange('franquiaKm', e.target.value)} placeholder="km" /></div>
                <div><Label className="text-xs">Saída</Label><Input type="number" value={p.valorSaida || ""} onChange={(e) => handleChange('valorSaida', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Fixo mensal</Label><Input type="number" value={p.fixoMensal || ""} onChange={(e) => handleChange('fixoMensal', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Ajudante</Label><Input type="number" value={p.valorAjudante || ""} onChange={(e) => handleChange('valorAjudante', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Espera</Label><Input type="number" value={p.valorEspera || ""} onChange={(e) => handleChange('valorEspera', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Reentrega</Label><Input type="number" value={p.valorReentrega || ""} onChange={(e) => handleChange('valorReentrega', e.target.value)} placeholder="R$" /></div>
                <div><Label className="text-xs">Devolução</Label><Input type="number" value={p.valorDevolucao || ""} onChange={(e) => handleChange('valorDevolucao', e.target.value)} placeholder="R$" /></div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Pagamento</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 md:grid-cols-3 gap-4">
                <div><Label className="text-xs">Periodicidade</Label>
                  <Select value={p.periodicidadePagamento || ""} onValueChange={(val) => handleChange('periodicidadePagamento', val)}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>{["Diária", "Semanal", "Quinzenal", "Mensal", "Por operação"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs">Prazo de pagamento</Label><Input value={p.prazoPagamento || ""} onChange={(e) => handleChange('prazoPagamento', e.target.value)} /></div>
                <div><Label className="text-xs">Forma preferencial</Label>
                  <Select value={p.formaPreferencialPagamento || ""} onValueChange={(val) => handleChange('formaPreferencialPagamento', val)}>
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>{["Transferência", "Pix", "Boleto", "Depósito"].map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div><Label className="text-xs">Conta contábil</Label><Input value={p.contaContabil || ""} onChange={(e) => handleChange('contaContabil', e.target.value)} /></div>
                <div><Label className="text-xs">Centro de custo</Label><Input value={p.centroCusto || ""} onChange={(e) => handleChange('centroCusto', e.target.value)} /></div>
                <div><Label className="text-xs">Retenções/Descontos</Label><Input value={p.retencoes || ""} onChange={(e) => handleChange('retencoes', e.target.value)} /></div>
                <div className="flex items-center gap-2 mt-5">
                  <Switch checked={!!p.conferenciManual} onCheckedChange={(val) => handleChange('conferenciManual', val)} />
                  <Label className="text-xs">Conferência manual</Label>
                </div>
                <div className="md:col-span-2"><Label className="text-xs">Observações financeiras</Label><Textarea value={p.observacoesFinanceiras || ""} onChange={(e) => handleChange('observacoesFinanceiras', e.target.value)} rows={2} /></div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ABA 5 - QUALIDADE E HISTÓRICO */}
          <TabsContent value="qualidade" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Indicadores de Qualidade</CardTitle></CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
                  <div className="text-center">
                    <p className="text-3xl font-bold">{p.scoreInterno?.toFixed(1) || "—"}</p>
                    <div className="flex justify-center mt-1">{renderStars(p.scoreInterno || 0)}</div>
                    <p className="text-xs text-muted-foreground mt-1">Score interno</p>
                  </div>
                  <div className="text-center">
                    <p className="text-3xl font-bold">{qtdEntregasReais ?? "—"}</p>
                    <p className="text-xs text-muted-foreground mt-1">Operações realizadas</p>
                  </div>
                  <div className="text-center">
                    <p className="text-3xl font-bold">{p.indiceAceite || 0}%</p>
                    <p className="text-xs text-muted-foreground mt-1">Índice de aceite</p>
                  </div>
                  <div className="text-center">
                    <p className="text-3xl font-bold">{p.indiceEntregaNoPrazo || 0}%</p>
                    <p className="text-xs text-muted-foreground mt-1">Entrega no prazo</p>
                  </div>
                </div>
                <Separator className="my-4" />
                <div className="grid grid-cols-2 gap-4">
                  <div><Label className="text-xs">Índice de comparecimento</Label><p className="font-semibold">{p.indiceComparecimento || 0}%</p></div>
                  <div><Label className="text-xs">Avaliação operacional</Label><p className="text-sm">{p.avaliacaoOperacional || "—"}</p></div>
                </div>
              </CardContent>
            </Card>

            {p.historicoOcorrencias && p.historicoOcorrencias.length > 0 && (
              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-sm">Histórico de Ocorrências</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader><TableRow><TableHead className="text-xs">Data</TableHead><TableHead className="text-xs">Descrição</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {p.historicoOcorrencias.map((o, i) => (
                        <TableRow key={i}><TableCell className="text-xs">{new Date(o.data).toLocaleDateString("pt-BR")}</TableCell><TableCell className="text-xs">{o.descricao}</TableCell></TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}

            {p.historicoBloqueios && p.historicoBloqueios.length > 0 && (
              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-sm">Bloqueios e Reativações</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader><TableRow><TableHead className="text-xs">Data</TableHead><TableHead className="text-xs">Tipo</TableHead><TableHead className="text-xs">Motivo</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {p.historicoBloqueios.map((b, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-xs">{new Date(b.data).toLocaleDateString("pt-BR")}</TableCell>
                          <TableCell><span className={`text-[10px] px-2 py-0.5 rounded-full font-medium ${b.tipo === "Bloqueio" ? "bg-red-100 text-red-700" : "bg-green-100 text-green-700"}`}>{b.tipo}</span></TableCell>
                          <TableCell className="text-xs">{b.motivo}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}

            {p.historicoAlteracoes && p.historicoAlteracoes.length > 0 && (
              <Card>
                <CardHeader className="pb-3"><CardTitle className="text-sm">Histórico de Alterações</CardTitle></CardHeader>
                <CardContent className="p-0">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="text-xs">Campo</TableHead>
                        <TableHead className="text-xs">Antes</TableHead>
                        <TableHead className="text-xs">Depois</TableHead>
                        <TableHead className="text-xs">Usuário</TableHead>
                        <TableHead className="text-xs">Data</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {p.historicoAlteracoes.map((h, i) => (
                        <TableRow key={i}>
                          <TableCell className="text-xs font-medium">{h.campo}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{h.antes}</TableCell>
                          <TableCell className="text-xs">{h.depois}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">{h.usuario}</TableCell>
                          <TableCell className="text-xs">{new Date(h.data).toLocaleDateString("pt-BR")}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            )}
          </TabsContent>

          <TabsContent value="torre" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Painel de Controle</CardTitle></CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div className="text-center p-4 bg-muted/30 rounded-lg">
                    <p className="text-2xl font-bold text-green-600">{qtdEntregasReais ?? "—"}</p>
                    <p className="text-xs text-muted-foreground">Operacoes Hoje</p>
                  </div>
                  <div className="text-center p-4 bg-muted/30 rounded-lg">
                    <p className="text-2xl font-bold text-blue-600">{p.indiceEntregaNoPrazo || 0}%</p>
                    <p className="text-xs text-muted-foreground">Entregas no Prazo</p>
                  </div>
                  <div className="text-center p-4 bg-muted/30 rounded-lg">
                    <p className="text-2xl font-bold text-orange-600">{p.indiceComparecimento || 0}%</p>
                    <p className="text-xs text-muted-foreground">Comparecimento</p>
                  </div>
                  <div className="text-center p-4 bg-muted/30 rounded-lg">
                    <p className="text-2xl font-bold text-purple-600">{p.indiceAceite || 0}%</p>
                    <p className="text-xs text-muted-foreground">Taxa de Aceite</p>
                  </div>
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-3"><CardTitle className="text-sm">Status e Disponibilidade</CardTitle></CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-center justify-between p-3 border rounded-lg">
                  <span className="text-sm font-medium">Status</span>
                  <span className="text-sm">{STATUS_LABEL[normalizarStatusPrestador(p.status)] || '-'}</span>
                </div>
                <div className="flex items-center justify-between p-3 border rounded-lg">
                  <span className="text-sm font-medium">Disponibilidade</span>
                  <span className="text-sm text-muted-foreground">{p.disponibilidade || 'Nao definida'}</span>
                </div>
                <div className="flex items-center justify-between p-3 border rounded-lg">
                  <span className="text-sm font-medium">Turnos</span>
                  <span className="text-sm text-muted-foreground">{p.turnosPreferenciais || 'Nao definido'}</span>
                </div>
                <div className="flex items-center justify-between p-3 border rounded-lg">
                  <span className="text-sm font-medium">Regiao</span>
                  <span className="text-sm text-muted-foreground">{p.regiaoPrincipal || 'Nao definida'}</span>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="permissoes" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Modalidades Liberadas no App</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">
                  Cada chave libera uma área independente do aplicativo do motorista.
                </p>
              </CardHeader>
              <CardContent className="space-y-3">
                {[
                  {
                    campo: "osAvulsa" as const,
                    titulo: "OS Avulsa / Rede de Oportunidades",
                    descricao: "Receber e aceitar OS avulsas publicadas na Rede de Oportunidades.",
                    icon: Truck,
                  },
                  {
                    campo: "programacaoDedicada" as const,
                    titulo: "Programação Operacional (Escala Dedicada)",
                    descricao: "Visualizar a escala dedicada e as operações programadas pela Torre.",
                    icon: CalendarDays,
                  },
                  {
                    campo: "roteiroEcommerce" as const,
                    titulo: "Roteiro E-commerce (Multi-paradas)",
                    descricao: "Executar roteiros de e-commerce com múltiplas paradas.",
                    icon: List,
                  },
                ].map((item) => (
                  <div
                    key={item.campo}
                    className="flex items-center justify-between gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/30"
                  >
                    <div className="flex items-center gap-3">
                      <div className="rounded-lg bg-primary/10 p-2">
                        <item.icon className="h-4 w-4 text-primary" />
                      </div>
                      <div className="flex flex-col">
                        <span className="text-sm font-bold text-foreground">{item.titulo}</span>
                        <span className="text-[11px] text-muted-foreground">{item.descricao}</span>
                      </div>
                    </div>
                    <Switch
                      checked={Boolean(p[item.campo])}
                      onCheckedChange={() => toggleModalidadeApp(item.campo)}
                    />
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm">Conta do Aplicativo</CardTitle>
                <p className="text-xs text-muted-foreground mt-1">
                  E-mail vinculado pelo motorista no auto-cadastro. O e-mail de login é independente do contato comercial.
                </p>
              </CardHeader>
              <CardContent className="space-y-4">
                {!p.authUserId && (
                  <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-600">
                    Nenhuma conta do aplicativo vinculada ainda. Use “Criar/Vincular Conta” para gerar a credencial.
                  </div>
                )}
                <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 ${
                  motoristaAtivo
                    ? "border-emerald-200 bg-emerald-50"
                    : statusAcesso === "bloqueado"
                      ? "border-red-200 bg-red-50"
                      : statusAcesso === "analise"
                        ? "border-amber-200 bg-amber-50"
                        : "border-slate-200 bg-slate-50"
                }`}>
                  <div>
                    <p className="text-sm font-bold text-foreground">Status do prestador</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {consultandoContaAcesso
                        ? "Sincronizando status e conta de acesso..."
                        : motoristaAtivo
                          ? "Conta vinculada e acesso ao aplicativo liberado."
                          : statusAcesso === "ativo"
                            ? "O cadastro está ativo, mas a conta ou a liberação do aplicativo está pendente."
                            : statusAcesso === "analise"
                              ? "Aguardando validação antes da ativação."
                              : statusAcesso === "bloqueado"
                                ? "O acesso está bloqueado e o prestador não pode entrar no aplicativo."
                                : "O cadastro não está liberado para acesso ao aplicativo."}
                    </p>
                  </div>
                  <Badge className={`font-semibold ${
                    motoristaAtivo
                      ? "bg-emerald-600 text-white"
                      : statusAcesso === "bloqueado"
                        ? "bg-red-600 text-white"
                        : statusAcesso === "analise"
                          ? "bg-amber-400 text-amber-950"
                          : "bg-slate-500 text-white"
                  }`}>
                    {consultandoContaAcesso
                      ? "Verificando"
                      : motoristaAtivo
                        ? "Prestador Ativo"
                        : statusAcesso === "ativo"
                          ? "Ativo · acesso pendente"
                          : STATUS_LABEL[statusAcesso] || "Não liberado"}
                  </Badge>
                </div>

                <div className="rounded-lg border bg-background p-4">
                  <p className="text-sm font-semibold">Preferências escolhidas no app</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground">Modalidade preferencial:</span>
                    {modalidadesPreferidas ? (
                      <Badge variant="secondary">{modalidadesPreferidas}</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {loadingTalento ? "Carregando..." : "Não informado no aplicativo"}
                      </span>
                    )}
                  </div>
                  {perfilTalento.distanciaMaxColetaKm && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      Distância máxima para coleta: {perfilTalento.distanciaMaxColetaKm} km
                    </p>
                  )}
                  <p className="mt-1 text-xs text-muted-foreground">
                    Disponibilidade: {perfilTalento.statusDisponibilidade === "disponivel"
                      ? "Disponível"
                      : perfilTalento.statusDisponibilidade === "em_operacao"
                        ? "Em operação"
                        : "Indisponível"}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="prestador-email-acesso" className="text-xs">E-mail de Acesso</Label>
                  <Input
                    id="prestador-email-acesso"
                    type="email"
                    autoComplete="email"
                    value={emailAcesso}
                    onChange={(event) => {
                      setEmailAcesso(event.target.value);
                      setSenhaTemporaria(null);
                    }}
                    placeholder="motorista@exemplo.com"
                    disabled={!!acaoAcessoEmCurso || consultandoContaAcesso}
                  />
                  <p className="text-xs text-muted-foreground">
                    {consultandoContaAcesso
                      ? "Consultando a conta do aplicativo..."
                      : !p.id
                        ? "No cadastro novo, o botão “Criar / Vincular Conta” salva o prestador automaticamente antes de gerar a credencial."
                        : contaAcessoExiste === false
                          ? "Ainda não há uma conta do aplicativo vinculada a este prestador."
                          : contaAcessoExiste === true
                            ? "A alteração será aplicada ao gerar credenciais ou reenviar o link de redefinição."
                            : "Não foi possível carregar a conta do aplicativo."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-3">
                  {motoristaAtivo ? (
                    <Button
                      type="button"
                      variant="destructive"
                      className="gap-2"
                      onClick={() => void executarAcaoAcesso("bloquear")}
                      disabled={!!acaoAcessoEmCurso || consultandoContaAcesso}
                    >
                      {acaoAcessoEmCurso === "bloquear" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
                      Bloquear Acesso
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      size="lg"
                      className="gap-2 bg-emerald-600 px-6 text-base font-semibold hover:bg-emerald-700"
                      onClick={() => void criarOuVincularConta()}
                      disabled={!!acaoAcessoEmCurso || consultandoContaAcesso || salvandoParaAcesso || isLoading}
                    >
                      {salvandoParaAcesso || isLoading ? (
                        <Loader2 className="h-5 w-5 animate-spin" />
                      ) : (
                        <KeyRound className="h-5 w-5" />
                      )}
                      Criar / Vincular Conta
                    </Button>
                  )}
                </div>

                {/* Gestão de Senha */}
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div>
                    <p className="text-sm font-bold text-foreground">Gestão de Senha</p>
                    <p className="text-[11px] text-muted-foreground">
                      Envie o link oficial por e-mail ou defina uma nova senha manualmente.
                    </p>
                  </div>
                  {(motoristaAtivo || acessoSenhaDefinidaEm || emailAcesso) && (
                    <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50/80 p-3">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                        {motoristaAtivo ? "Acesso ativo" : "Resumo do acesso"}
                      </p>
                      <p className="break-all text-xs font-semibold text-emerald-950">
                        {motoristaAtivo ? "Acesso ativo" : "Acesso"} — E-mail: {emailAcesso || "—"} — Senha definida em{" "}
                        {acessoSenhaDefinidaEm ? formatarDataBR(acessoSenhaDefinidaEm) : "—"} às{" "}
                        {acessoSenhaDefinidaEm ? formatarHoraBR(acessoSenhaDefinidaEm) : "—"} por{" "}
                        {acessoSenhaDefinidaPor || "Administrador"}
                      </p>
                      {acessoSenhaTipo && (
                        <Badge variant="secondary" className="text-[10px]">
                          {acessoSenhaTipo}
                        </Badge>
                      )}
                      {acessoSenhaTipo === "PIN 6 dígitos" && (
                        <div className="flex flex-wrap items-center gap-2 rounded-md border border-emerald-200 bg-white/80 p-2">
                          <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                            Senha numérica (6 dígitos)
                          </span>
                          <code className="break-all text-base font-black tracking-[0.2em] text-amber-900">
                            {senhaVisivel ? (senhaExibida || "••••••") : "••••••"}
                          </code>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-8 gap-1.5"
                            onClick={() => void alternarVisibilidadeSenha()}
                            disabled={revelandoSenha || !podeRevelarSenha}
                            title="Mostrar / Ocultar senha"
                            aria-label="Mostrar / Ocultar senha"
                          >
                            {revelandoSenha ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                            {senhaVisivel ? "Ocultar" : "Mostrar"}
                          </Button>
                        </div>
                      )}
                      {(!cofreChaveConfigurada || (acessoSenhaTipo === "PIN 6 dígitos" && !cofreDisponivel && !senhaTemporaria && !senhaRevelada)) && (
                        <p className="text-[11px] leading-snug text-amber-800">
                          Senha criptografada ativa — gere nova senha apenas se precisar substituir
                        </p>
                      )}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      onClick={() => void executarAcaoAcesso("gerar_credenciais")}
                      disabled={!!acaoAcessoEmCurso || !emailAcesso.trim() || !p.id}
                    >
                      {acaoAcessoEmCurso === "gerar_credenciais" ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                      Gerar Nova Senha Numérica
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      onClick={() => void enviarLinkRedefinicaoSenha()}
                      disabled={enviandoLinkSenha || !emailAcesso.trim()}
                    >
                      {enviandoLinkSenha ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
                      Enviar Link de Redefinição de Senha
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      onClick={() => void copiarAcessoWhatsApp()}
                      disabled={!emailAcesso.trim()}
                    >
                      <Copy className="h-4 w-4" /> Copiar Acesso para WhatsApp
                    </Button>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      autoComplete="off"
                      value={novaSenhaManual}
                      onChange={(event) => setNovaSenhaManual(event.target.value.replace(/\D/g, "").slice(0, 6))}
                      placeholder="Senha numérica de 6 dígitos"
                      disabled={salvandoSenhaManual}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      className="gap-2"
                      onClick={() => setNovaSenhaManual(gerarSenhaNumerica6())}
                      disabled={salvandoSenhaManual}
                    >
                      <Sparkles className="h-4 w-4" /> Gerar 6 dígitos
                    </Button>
                    <Button
                      type="button"
                      className="gap-2"
                      onClick={() => void definirSenhaManual()}
                      disabled={salvandoSenhaManual || !ehSenhaNumerica6(novaSenhaManual) || !p.id}
                    >
                      {salvandoSenhaManual ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                      Definir Nova Senha Manualmente
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    A senha numérica de 6 dígitos é aplicada na conta do app e guardada criptografada (AES-GCM) no cofre administrativo; o login continua usando o hash do Auth.
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  Ao criar/vincular a conta, o status é ativado e a credencial fica pronta para envio.
                </p>
                {senhaTemporaria && (
                  <div className="space-y-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-emerald-700" />
                      <p className="text-sm font-semibold text-emerald-900">Credencial pronta para envio</p>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">E-mail de login</p>
                        <p className="break-all text-sm font-semibold text-slate-900">{emailAcesso || "—"}</p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-emerald-700">Senha numérica (6 dígitos)</p>
                        <code className="break-all text-lg font-black tracking-[0.2em] text-amber-900">{senhaTemporaria}</code>
                      </div>
                    </div>
                    <p className="text-[11px] text-emerald-800">
                      Senha gerada agora. Ela fica disponível em “Mostrar / Ocultar” enquanto não for substituída; use “Copiar Acesso para WhatsApp” para enviar ao motorista e recomende a troca no primeiro acesso.
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-auto min-h-9 w-full justify-center gap-2 whitespace-normal py-2 text-center leading-tight"
                        onClick={() => void copiarCredenciaisAcesso()}
                      >
                        <Copy className="h-4 w-4 shrink-0" /> <span>Copiar Credenciais</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-auto min-h-9 w-full justify-center gap-2 whitespace-normal bg-[#25D366] py-2 text-center leading-tight text-white hover:bg-[#1ebe5b]"
                        onClick={enviarCredenciaisWhatsApp}
                      >
                        <MessageCircle className="h-4 w-4 shrink-0" /> <span>Enviar Acesso via WhatsApp</span>
                      </Button>
                      <Button type="button" size="sm" variant="ghost" className="gap-2 text-xs" onClick={() => void copiarSenhaTemporaria()}>
                        <Copy className="h-3.5 w-3.5" /> Copiar senha
                      </Button>
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="ocorrencias" className="space-y-4 mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold">Prontuário / Linha do Tempo do Motorista</h3>
                <p className="text-xs text-muted-foreground">
                  Histórico cronológico de ocorrências (App, Torre e Cadastro) vinculadas ao prestador.
                </p>
              </div>
              <Button size="sm" className="gap-2" onClick={() => setModalOcorrenciaOpen(true)}><Plus className="w-4 h-4" /> Nova Ocorrência</Button>
            </div>

            <Card>
              <CardContent className="p-4">
                {ocorrenciasReais.length === 0 ? (
                  <p className="py-10 text-center text-sm italic text-muted-foreground">
                    Nenhuma ocorrência registrada para este prestador.
                  </p>
                ) : (
                  <ol className="relative ml-2 space-y-4 border-l-2 border-slate-200">
                    {ocorrenciasReais.map((o) => {
                      const grav = String(o.severidade || o.gravidade || "").toLowerCase();
                      const origem = derivarOrigemOcorrencia(o as Record<string, unknown>);
                      const dataHora = o.created_at || o.data || o.data_hora;
                      const registradoPor =
                        o.metadata?.registrado_por || o.registrado_por || o.usuario || "—";
                      const descricaoCompleta = String(o.descricao || o.observacao || "Sem descrição informada.");
                      return (
                        <li key={String(o.id || `${o.tipo}-${dataHora}`)} className="relative ml-5">
                          <span
                            className={`absolute -left-[29px] top-1.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-white shadow ${
                              grav === "baixa"
                                ? "bg-green-500"
                                : grav === "media" || grav === "média"
                                  ? "bg-yellow-500"
                                  : grav === "alta"
                                    ? "bg-orange-500"
                                    : "bg-red-500"
                            }`}
                          />
                          <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-bold text-white">
                                {[formatarDataBR(String(dataHora || "")), formatarHoraBR(String(dataHora || ""))]
                                  .filter((v) => v && v !== "—")
                                  .join(" ") || "Data não informada"}
                              </span>
                              <Badge
                                className={
                                  origem === "App"
                                    ? "border border-sky-300 bg-sky-50 text-sky-700 hover:bg-sky-50"
                                    : origem === "Torre"
                                      ? "border border-violet-300 bg-violet-50 text-violet-700 hover:bg-violet-50"
                                      : "border border-slate-300 bg-slate-50 text-slate-700 hover:bg-slate-50"
                                }
                              >
                                Origem: {origem}
                              </Badge>
                              <Badge
                                variant="outline"
                                className={
                                  grav === "baixa"
                                    ? "text-green-600 border-green-200 bg-green-50"
                                    : grav === "media" || grav === "média"
                                      ? "text-yellow-600 border-yellow-200 bg-yellow-50"
                                      : grav === "alta"
                                        ? "text-orange-600 border-orange-200 bg-orange-50"
                                        : "text-red-600 border-red-200 bg-red-50"
                                }
                              >
                                {(grav || "não informada").toUpperCase()}
                              </Badge>
                              <Badge variant="secondary" className="text-[10px] uppercase">
                                {o.status || "pendente"}
                              </Badge>
                              {o.tipo && (
                                <span className="text-[11px] font-bold uppercase text-slate-600">{o.tipo}</span>
                              )}
                            </div>
                            <p className="mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800">
                              {descricaoCompleta}
                            </p>
                            <p className="mt-1.5 text-[10px] text-muted-foreground">
                              Registrado por: {String(registradoPor)}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ABA — PERFIL E PREFERÊNCIAS (Talent Intelligence) */}
          <TabsContent value="talent" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Sparkles className="h-4 w-4 text-primary" /> Perfil e Preferências
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-5">
                <div>
                  <Label className="text-xs font-semibold">Modalidade preferencial</Label>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {MODALIDADES_TALENT.map((modalidade) => {
                      const ativa = perfilTalento.modalidadePreferencial.includes(modalidade);
                      return (
                        <button
                          key={modalidade}
                          type="button"
                          onClick={() => toggleModalidadeTalento(modalidade)}
                          className={
                            ativa
                              ? "rounded-full border border-primary bg-primary px-3 py-1.5 text-xs font-bold text-primary-foreground"
                              : "rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:border-primary/40"
                          }
                        >
                          {MODALIDADE_LABEL[modalidade] || modalidade}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Selecione uma ou mais modalidades aceitas pelo prestador.
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <Label className="text-xs font-semibold">Distância máxima de coleta (km)</Label>
                    <Input
                      type="number"
                      min={0}
                      value={perfilTalento.distanciaMaxColetaKm}
                      onChange={(e) =>
                        setPerfilTalento((prev) => ({ ...prev, distanciaMaxColetaKm: e.target.value }))
                      }
                      placeholder="Ex.: 30"
                      className="mt-1"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
                    <div>
                      <Label className="text-xs font-semibold">Aceita viagens</Label>
                      <p className="text-[11px] text-muted-foreground">Viagens fora da região base.</p>
                    </div>
                    <Switch
                      checked={perfilTalento.aceitaViagens}
                      onCheckedChange={(val) =>
                        setPerfilTalento((prev) => ({ ...prev, aceitaViagens: val }))
                      }
                    />
                  </div>
                </div>

                <div>
                  <Label className="text-xs font-semibold">Status instantâneo no App</Label>
                  <Select
                    value={perfilTalento.statusDisponibilidade}
                    onValueChange={(val) =>
                      setPerfilTalento((prev) => ({
                        ...prev,
                        statusDisponibilidade: val as PerfilTalentoForm["statusDisponibilidade"],
                      }))
                    }
                  >
                    <SelectTrigger className="mt-1 h-10">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="disponivel">Disponível</SelectItem>
                      <SelectItem value="em_operacao">Em Operação</SelectItem>
                      <SelectItem value="indisponivel">Indisponível</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Atualiza o status exibido no App do Motorista e no Banco de Talentos.
                  </p>
                </div>

                <div className="space-y-4 rounded-xl border border-border/60 p-4">
                  <div>
                    <Label className="text-xs font-semibold">Dias que NÃO pode carregar / rodar</Label>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {DIAS_RESTRICAO_CHIPS.map((dia) => {
                        const restricoes = parseRestricoesJson(perfilTalento.restricoesOperacionais);
                        const diasAtivos = Array.isArray(restricoes.dias_nao_pode_carregar)
                          ? (restricoes.dias_nao_pode_carregar as string[])
                          : [];
                        const ativo = diasAtivos.includes(dia.value);
                        return (
                          <button
                            key={dia.value}
                            type="button"
                            onClick={() =>
                              atualizarRestricaoPerfil({
                                dias_nao_pode_carregar: ativo
                                  ? diasAtivos.filter((d) => d !== dia.value)
                                  : [...diasAtivos, dia.value],
                              })
                            }
                            className={
                              ativo
                                ? "rounded-md border border-rose-500 bg-rose-500 px-3 py-1 text-xs font-bold text-white"
                                : "rounded-md border border-border bg-background px-3 py-1 text-xs font-semibold text-muted-foreground hover:border-rose-300"
                            }
                          >
                            {dia.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Restrições e Particularidades Operacionais</Label>
                    <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {RESTRICOES_FLAGS_CHIPS.map((flag) => {
                        const restricoes = parseRestricoesJson(perfilTalento.restricoesOperacionais);
                        const ativo =
                          restricoes[flag.key] === true || String(restricoes[flag.key]) === "true";
                        return (
                          <label
                            key={flag.key}
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                              ativo
                                ? "border-amber-400 bg-amber-50 text-amber-900"
                                : "border-border bg-background text-muted-foreground hover:border-amber-200"
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={ativo}
                              onChange={(e) => atualizarRestricaoPerfil({ [flag.key]: e.target.checked })}
                              className="h-4 w-4 accent-amber-600"
                            />
                            {flag.label}
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <Label className="text-xs font-semibold">Particularidades operacionais</Label>
                    <Textarea
                      value={String(
                        parseRestricoesJson(perfilTalento.restricoesOperacionais).particularidades ||
                          parseRestricoesJson(perfilTalento.restricoesOperacionais).observacao ||
                          "",
                      )}
                      onChange={(e) => atualizarRestricaoPerfil({ particularidades: e.target.value })}
                      rows={2}
                      className="mt-1 text-xs"
                      placeholder="Descreva outras particularidades relevantes..."
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <Button
                    onClick={() => void salvarPerfilTalento()}
                    disabled={!p.id || salvandoPerfilTalento || loadingTalento}
                    className="gap-2"
                  >
                    {salvandoPerfilTalento ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Salvar perfil
                  </Button>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <ClipboardCheck className="h-4 w-4 text-primary" /> Treinamentos concluídos
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {loadingTalento ? (
                  <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Carregando treinamentos...
                  </div>
                ) : treinamentosTalento.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/70 px-4 py-5 text-center text-sm text-muted-foreground">
                    Nenhum treinamento concluído registrado.
                  </p>
                ) : (
                  treinamentosTalento.map((treinamento) => (
                    <div
                      key={treinamento.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2"
                    >
                      <div>
                        <p className="text-sm font-semibold text-foreground">{treinamento.curso}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Conclusão: {treinamento.dataConclusao ? new Date(`${treinamento.dataConclusao}T12:00:00`).toLocaleDateString("pt-BR") : "—"}
                        </p>
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        {treinamento.validade
                          ? `Válido até ${new Date(`${treinamento.validade}T12:00:00`).toLocaleDateString("pt-BR")}`
                          : "Sem validade"}
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* ABA — DISPONIBILIDADE */}
          <TabsContent value="disponibilidade" className="space-y-4 mt-4">
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <CalendarDays className="h-4 w-4 text-primary" /> Janelas de disponibilidade
                  </CardTitle>
                  <Button variant="outline" size="sm" className="gap-1.5" onClick={adicionarJanelaTalento}>
                    <Plus className="h-4 w-4" /> Adicionar janela
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-wrap gap-2 rounded-lg border border-dashed border-border/70 bg-muted/20 p-3">
                  <span className="w-full text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                    Opções rápidas (aplicam o horário para todos os dias do intervalo)
                  </span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => aplicarDisponibilidadeRapida([1, 2, 3, 4, 5], "Seg–Sex")}
                  >
                    Segunda a Sexta (Seg–Sex)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => aplicarDisponibilidadeRapida([1, 2, 3, 4, 5, 6], "Seg–Sáb")}
                  >
                    Segunda a Sábado (Seg–Sáb)
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => aplicarDisponibilidadeRapida([0, 1, 2, 3, 4, 5, 6], "Seg–Dom")}
                  >
                    Todos os dias (Seg–Dom)
                  </Button>
                </div>

                {rodizioPlacasMotorista.length > 0 && (
                  <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3">
                    <p className="text-xs font-black uppercase tracking-wide text-amber-900">
                      Alerta de Rodízio SP — placas do motorista
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {rodizioPlacasMotorista.map((item) => (
                        <Badge
                          key={item.placa}
                          className="border border-amber-300 bg-white text-[11px] font-bold text-amber-800 hover:bg-white"
                        >
                          {item.placa} • Final {item.digito} • Rodízio {item.dia} SP
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                {loadingTalento ? (
                  <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Carregando disponibilidade...
                  </div>
                ) : disponibilidadeTalento.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">
                    Nenhuma janela cadastrada. Adicione os dias e horários aceitos pelo prestador.
                  </p>
                ) : (
                  disponibilidadeTalento.map((janela) => (
                    <div
                      key={janela.key}
                      className="grid grid-cols-1 items-end gap-2 rounded-lg border border-border/60 p-3 sm:grid-cols-[1fr_auto_auto_auto_auto]"
                    >
                      <div>
                        <Label className="text-[11px] font-semibold">Dia</Label>
                        <Select
                          value={janela.diaSemana}
                          onValueChange={(val) =>
                            setDisponibilidadeTalento((prev) =>
                              prev.map((j) => (j.key === janela.key ? { ...j, diaSemana: val } : j)),
                            )
                          }
                        >
                          <SelectTrigger className="mt-1 h-9">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {DIAS_SEMANA_TALENT.map((dia, idx) => (
                              <SelectItem key={dia} value={String(idx)}>
                                {dia}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div>
                        <Label className="text-[11px] font-semibold">Início</Label>
                        <Input
                          type="time"
                          value={janela.horaInicio}
                          onChange={(e) =>
                            setDisponibilidadeTalento((prev) =>
                              prev.map((j) =>
                                j.key === janela.key ? { ...j, horaInicio: e.target.value } : j,
                              ),
                            )
                          }
                          className="mt-1 h-9 w-[110px]"
                        />
                      </div>
                      <div>
                        <Label className="text-[11px] font-semibold">Fim</Label>
                        <Input
                          type="time"
                          value={janela.horaFim}
                          onChange={(e) =>
                            setDisponibilidadeTalento((prev) =>
                              prev.map((j) =>
                                j.key === janela.key ? { ...j, horaFim: e.target.value } : j,
                              ),
                            )
                          }
                          className="mt-1 h-9 w-[110px]"
                        />
                      </div>
                      <div className="flex flex-col items-center gap-1 pb-1">
                        <Label className="text-[11px] font-semibold">Ativa</Label>
                        <Switch
                          checked={janela.disponivel}
                          onCheckedChange={(val) =>
                            setDisponibilidadeTalento((prev) =>
                              prev.map((j) =>
                                j.key === janela.key ? { ...j, disponivel: val } : j,
                              ),
                            )
                          }
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 text-muted-foreground hover:text-destructive"
                        onClick={() =>
                          setDisponibilidadeTalento((prev) => prev.filter((j) => j.key !== janela.key))
                        }
                        aria-label="Remover janela"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))
                )}

                <div className="flex justify-end pt-1">
                  <Button
                    onClick={() => void salvarDisponibilidadeTalento()}
                    disabled={!p.id || salvandoDisponibilidade || loadingTalento}
                    className="gap-2"
                  >
                    {salvandoDisponibilidade ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                    Salvar disponibilidade
                  </Button>
                </div>
              </CardContent>
            </Card>
          </TabsContent>

          {/* ABA — AVALIAÇÃO SITUACIONAL */}
          {podeVerAvaliacao && (
          <TabsContent value="avaliacao_situacional" className="space-y-4 mt-4">
            {ultimaAvaliacaoRapida && (
              <Card className="border-emerald-200 bg-emerald-50/50">
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2 text-sm text-emerald-900">
                    <ClipboardCheck className="h-4 w-4 text-emerald-600" /> Resumo da Última Avaliação Situacional
                  </CardTitle>
                </CardHeader>
                <CardContent className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                  <div>
                    <p className="text-[10px] font-bold uppercase text-emerald-700">Nota Geral</p>
                    <p className="text-lg font-black text-emerald-900">{ultimaAvaliacaoRapida.notaGeral ?? "—"}/5</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-emerald-700">Pontualidade</p>
                    <p className="font-bold text-slate-800">{ultimaAvaliacaoRapida.pontualidade ?? "—"}/5</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-emerald-700">Apresentação</p>
                    <p className="font-bold text-slate-800">{ultimaAvaliacaoRapida.apresentacao ?? "—"}/5</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-emerald-700">Cuidado com Carga</p>
                    <p className="font-bold text-slate-800">{ultimaAvaliacaoRapida.cuidadoCarga ?? "—"}/5</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold uppercase text-emerald-700">Recomendação</p>
                    <Badge variant="secondary" className="text-[10px]">
                      {ultimaAvaliacaoRapida.recomendacao || "—"}
                    </Badge>
                  </div>
                  {ultimaAvaliacaoRapida.parecer && (
                    <div className="col-span-full">
                      <p className="text-[10px] font-bold uppercase text-emerald-700">Parecer Operacional</p>
                      <p className="text-xs text-slate-700">{ultimaAvaliacaoRapida.parecer}</p>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-sm">
                    <ClipboardCheck className="h-4 w-4 text-primary" /> Avaliações situacionais
                  </CardTitle>
                  <Button
                    type="button"
                    size="sm"
                    className="gap-1.5"
                    onClick={() => {
                      setAvaliacaoRapida({ ...AVALIACAO_RAPIDA_VAZIA });
                      setModalAvaliacaoRapidaOpen(true);
                    }}
                  >
                    + Registrar Avaliação Situacional
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {loadingTalento ? (
                  <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
                    <Loader2 className="h-4 w-4 animate-spin" /> Carregando avaliações...
                  </div>
                ) : avaliacoesTalento.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border/70 px-4 py-6 text-center text-sm text-muted-foreground">
                    Nenhuma avaliação situacional registrada para este prestador.
                  </p>
                ) : (
                  avaliacoesTalento.map((avaliacao) => (
                    <div key={avaliacao.id} className="space-y-2 rounded-lg border border-border/60 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-foreground">{avaliacao.cenarioTitulo}</p>
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {avaliacao.competencia || "Competência não informada"}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {avaliacao.pontuacao !== null && (
                            <Badge
                              variant="outline"
                              className={
                                avaliacao.pontuacao >= 70
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : avaliacao.pontuacao >= 40
                                    ? "border-amber-200 bg-amber-50 text-amber-700"
                                    : "border-red-200 bg-red-50 text-red-700"
                              }
                            >
                              {avaliacao.pontuacao.toFixed(1)} pts
                            </Badge>
                          )}
                          {avaliacao.createdAt && (
                            <span className="text-[11px] text-muted-foreground">
                              {new Date(avaliacao.createdAt).toLocaleDateString("pt-BR")}
                            </span>
                          )}
                        </div>
                      </div>
                      {avaliacao.origemRapida ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                            <div className="rounded-md bg-muted/30 p-2">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Nota Geral</p>
                              <p className="font-bold">{avaliacao.notaGeral ?? "—"}/5</p>
                            </div>
                            <div className="rounded-md bg-muted/30 p-2">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Pontualidade</p>
                              <p className="font-bold">{avaliacao.pontualidade ?? "—"}/5</p>
                            </div>
                            <div className="rounded-md bg-muted/30 p-2">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Apresentação</p>
                              <p className="font-bold">{avaliacao.apresentacao ?? "—"}/5</p>
                            </div>
                            <div className="rounded-md bg-muted/30 p-2">
                              <p className="text-[10px] font-bold uppercase text-muted-foreground">Cuidado com Carga</p>
                              <p className="font-bold">{avaliacao.cuidadoCarga ?? "—"}/5</p>
                            </div>
                          </div>
                          {avaliacao.parecer && (
                            <div>
                              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                                Parecer Operacional
                              </p>
                              <p className="mt-1 text-sm text-foreground">{avaliacao.parecer}</p>
                            </div>
                          )}
                          {avaliacao.recomendacao && (
                            <Badge variant="secondary" className="text-[11px]">
                              Recomendação: {avaliacao.recomendacao}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <>
                          {avaliacao.descricaoSituacao && (
                            <p className="rounded-md bg-muted/30 p-2 text-xs text-muted-foreground">
                              {avaliacao.descricaoSituacao}
                            </p>
                          )}
                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                              Resposta do candidato
                            </p>
                            <p className="mt-1 text-sm text-foreground">{avaliacao.resposta || "—"}</p>
                          </div>
                          {avaliacao.analise ? (
                            <details className="rounded-md border border-border/50 bg-muted/20 p-2">
                              <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                                Análise de Conformidade
                              </summary>
                              <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap text-[11px] text-muted-foreground">
                                {JSON.stringify(avaliacao.analise, null, 2)}
                              </pre>
                            </details>
                          ) : null}
                        </>
                      )}
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </TabsContent>
          )}
        </Tabs>
        </div>
      </div>
      
      {/* BARRA FIXA INFERIOR */}
      <div className="fixed bottom-0 right-0 left-0 lg:left-64 bg-background/80 backdrop-blur-md border-t z-50 p-4 shadow-[0_-4px_10px_rgba(0,0,0,0.05)]">
        <div className="max-w-none flex justify-end items-center gap-3">
          <Button variant="outline" onClick={handleRequestBack} disabled={isLoading}>
            Cancelar / Voltar
          </Button>
          <Button className="min-w-[120px] shadow-lg shadow-primary/20" onClick={handleSave} disabled={isLoading}>
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                Salvando...
              </>
            ) : (
              "Salvar Prestador"
            )}
          </Button>
        </div>
      </div>

      <div className="h-20" /> {/* Spacer para não esconder conteúdo atrás da barra */}

      {modalContratoOpen && (
         <ContratoPrestadorModal
            open={modalContratoOpen}
            onOpenChange={setModalContratoOpen}
            prestador={p as any}
         />
      )}

      <Dialog open={modalVeiculoOpen} onOpenChange={setModalVeiculoOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader className="border-b pb-4">
            <div className="flex items-center gap-3">
              <div className="bg-blue-100 p-2 rounded-lg">
                <Truck className="w-6 h-6 text-blue-600" />
              </div>
              <div>
                <DialogTitle className="text-xl font-bold">{modoEdicaoVeiculo === "editar" ? "Editar Veículo do Prestador" : "Cadastro de Veículo do Prestador"}</DialogTitle>
                <p className="text-sm text-muted-foreground">Informe os dados operacionais, capacidade e documentação do veículo.</p>
              </div>
            </div>
          </DialogHeader>
          
          <div className="space-y-6 py-4">
            {/* Bloco 1: Identificação do Veículo */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <Truck className="w-4 h-4" /> Identificação do Veículo
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">Placa *</Label>
                  <Input
                    value={novoVeiculo.placa || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, placa: e.target.value.toUpperCase() }))}
                    placeholder="ABC-1234"
                    maxLength={8}
                  />
                  {rodizioPlacaVeiculo && (
                    <Badge className="w-fit border border-amber-300 bg-amber-50 text-[10px] font-bold text-amber-800 hover:bg-amber-50">
                      Final {rodizioPlacaVeiculo.digito} • Rodízio {rodizioPlacaVeiculo.dia} SP
                    </Badge>
                  )}
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Tipo de Veículo</Label>
                  <Select
                    value={novoVeiculo.tipoVeiculo || ""}
                    onValueChange={(val) => setNovoVeiculo(prev => ({ ...prev, tipoVeiculo: val as TipoVeiculo }))}
                  >
                    <SelectTrigger><SelectValue placeholder="Selecione o tipo de veículo" /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(TIPO_VEICULO_LABEL).map(([k, l]) => (
                        <SelectItem key={k} value={k}>{l}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2 md:col-span-3 rounded-lg border-2 border-blue-200 bg-blue-50/40 p-3">
                  <Label className="text-xs font-bold text-blue-800">Tipo de Carroceria</Label>
                  <Select
                    value={novoVeiculo.tipoCarroceria || ""}
                    onValueChange={(val) => setNovoVeiculo(prev => ({ ...prev, tipoCarroceria: val as any }))}
                  >
                    <SelectTrigger className="h-10 border-blue-300 bg-white"><SelectValue placeholder="Selecione o tipo de carroceria" /></SelectTrigger>
                    <SelectContent>
                      {TIPOS_CARROCERIA_VEICULO.map((t) => (
                        <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Ano</Label>
                  <Input
                    type="number"
                    value={novoVeiculo.ano || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, ano: parseInt(e.target.value) || 2024 }))}
                    placeholder="2024"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Marca</Label>
                  <Input
                    value={novoVeiculo.marca || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, marca: e.target.value }))}
                    placeholder="Ex: Fiat"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Modelo</Label>
                  <Input
                    value={novoVeiculo.modelo || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, modelo: e.target.value }))}
                    placeholder="Ex: Fiorino"
                  />
                </div>
              </div>
            </div>

            {/* Bloco 2: Proprietário e Documentação */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <FileSignature className="w-4 h-4" /> Proprietário e Documentação
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">Proprietário (Nome)</Label>
                  <Input
                    value={novoVeiculo.proprietario || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, proprietario: e.target.value }))}
                    placeholder="Nome completo"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">CPF/CNPJ Proprietário</Label>
                  <Input
                    value={novoVeiculo.cpfCnpjProprietario || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, cpfCnpjProprietario: e.target.value }))}
                    placeholder="000.000.000-00"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">RENAVAM</Label>
                  <Input
                    value={novoVeiculo.renavam || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, renavam: e.target.value }))}
                    placeholder="Nº RENAVAM"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">ANTT</Label>
                  <Input
                    value={novoVeiculo.antt || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, antt: e.target.value }))}
                    placeholder="Nº ANTT"
                  />
                </div>
              </div>
            </div>

            {/* Bloco 3: Capacidade e Dimensões */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <Truck className="w-4 h-4" /> Capacidade e Dimensões
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">Capacidade (kg)</Label>
                  <Input
                    type="number"
                    value={novoVeiculo.capacidadeKg || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, capacidadeKg: parseInt(e.target.value) || 0 }))}
                    placeholder="500"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Capacidade (m³)</Label>
                  <Input
                    type="number"
                    value={novoVeiculo.capacidadeM3 || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, capacidadeM3: parseInt(e.target.value) || 0 }))}
                    placeholder="10"
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-2">
                    <Label className="text-xs">Comp. (m)</Label>
                    <Input type="number" step="0.1" placeholder="4.0" onChange={(e) => setNovoVeiculo(prev => ({ ...prev, comprimento: parseFloat(e.target.value) }))} />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs">Larg. (m)</Label>
                    <Input type="number" step="0.1" placeholder="2.0" onChange={(e) => setNovoVeiculo(prev => ({ ...prev, largura: parseFloat(e.target.value) }))} />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-xs">Alt. (m)</Label>
                    <Input type="number" step="0.1" placeholder="2.0" onChange={(e) => setNovoVeiculo(prev => ({ ...prev, altura: parseFloat(e.target.value) }))} />
                  </div>
                </div>
              </div>
            </div>

            {/* Bloco 3B: Unit economics — consumo e manutenção */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <Gauge className="w-4 h-4" /> Consumo e Custo Operacional
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">Média de Consumo (km/L)</Label>
                  <Input
                    type="number"
                    step="0.1"
                    min="0"
                    value={novoVeiculo.mediaConsumoKmPorL || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, mediaConsumoKmPorL: parseFloat(e.target.value) || 0 }))}
                    placeholder="Ex.: 9"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Custo Médio Manutenção (R$/km)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={novoVeiculo.custoManutencaoKm || ""}
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, custoManutencaoKm: parseFloat(e.target.value) || 0 }))}
                    placeholder="Ex.: 0,35"
                  />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Combustível</Label>
                  <Select
                    value={novoVeiculo.tipoCombustivel || "diesel"}
                    onValueChange={(v) => setNovoVeiculo(prev => ({ ...prev, tipoCombustivel: v }))}
                  >
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {OPCOES_COMBUSTIVEL_VEICULO.map((opcao) => (
                        <SelectItem key={opcao.value} value={opcao.value}>{opcao.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            {/* Bloco 4: Refrigeração / Tipo de Carga */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <Sparkles className="w-4 h-4" /> Refrigeração / Tipo de Carga
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <Label className="text-xs">Tipo de Carga</Label>
                  <Select
                    value={novoVeiculo.tipoCarga || ""}
                    onValueChange={(val) => setNovoVeiculo(prev => ({
                      ...prev,
                      tipoCarga: val as any,
                      classificacaoTermica:
                        val === "refrigerado" || val === "congelado" || val === "termico" || val === "misto"
                          ? (val as any)
                          : "seco",
                    }))}
                  >
                    <SelectTrigger><SelectValue placeholder="Selecione" /></SelectTrigger>
                    <SelectContent>
                      {OPCOES_TIPO_CARGA_VEICULO.map((opcao) => (
                        <SelectItem key={opcao.value} value={opcao.value}>{opcao.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Temp. Mínima (°C)</Label>
                  <Input type="number" step="1" placeholder="13" onChange={(e) => setNovoVeiculo(prev => ({ ...prev, tempMin: parseInt(e.target.value) }))} />
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Temp. Máxima (°C)</Label>
                  <Input type="number" step="1" placeholder="16" onChange={(e) => setNovoVeiculo(prev => ({ ...prev, tempMax: parseInt(e.target.value) }))} />
                </div>
              </div>
            </div>

            {/* Bloco 5: Rastreador, Seguro e Restrições */}
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-blue-600 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4" /> Rastreador, Seguro e Restrições
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="flex items-center gap-6 p-3 border rounded-lg">
                  <div className="flex items-center gap-2">
                    <Switch onCheckedChange={(val) => setNovoVeiculo(prev => ({ ...prev, rastreador: val ? "Sim" : "" }))} />
                    <Label className="text-sm">Rastreador</Label>
                  </div>
                  <div className="flex items-center gap-2">
                    <Switch onCheckedChange={(val) => setNovoVeiculo(prev => ({ ...prev, possuiSeguro: val }))} />
                    <Label className="text-sm">Seguro</Label>
                  </div>
                </div>
                <div className="space-y-2">
                  <Label className="text-xs">Restrições de Região</Label>
                  <Input
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, restricoesRegiao: e.target.value }))}
                    placeholder="Ex: Não atende Centro SP..."
                  />
                </div>
                <div className="col-span-full space-y-2">
                  <Label className="text-xs">Observações Operacionais</Label>
                  <Textarea 
                    onChange={(e) => setNovoVeiculo(prev => ({ ...prev, observacoesOperacionais: e.target.value }))}
                    placeholder="Ex: Cuidados específicos com carga, preferências de rota..."
                  />
                </div>
              </div>
            </div>
          </div>

          <div className="flex gap-3 pt-4 border-t sticky bottom-0 bg-background p-4 -mx-6 -mb-4">
            <Button variant="outline" className="flex-1" onClick={() => setModalVeiculoOpen(false)}>Cancelar</Button>
            <Button className="flex-1" onClick={() => modoEdicaoVeiculo === "editar" ? handleUpdateVeiculo(novoVeiculo) : handleAddVeiculo(novoVeiculo)} disabled={!novoVeiculo.placa || !novoVeiculo.tipoVeiculo}>
              <Truck className="w-4 h-4 mr-2" /> {modoEdicaoVeiculo === "editar" ? "Atualizar Veículo" : "Salvar Veículo"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={modalOcorrenciaOpen} onOpenChange={setModalOcorrenciaOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Nova Ocorrência</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label>Data</Label>
              <Input type="date" value={novaOcorrencia.data} onChange={e => setNovaOcorrencia({ ...novaOcorrencia, data: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Tipo</Label>
                <Select value={novaOcorrencia.tipo} onValueChange={val => setNovaOcorrencia({ ...novaOcorrencia, tipo: val })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="Atraso">Atraso</SelectItem>
                    <SelectItem value="Falta">Falta</SelectItem>
                    <SelectItem value="Avaria">Avaria</SelectItem>
                    <SelectItem value="Reclamação">Reclamação</SelectItem>
                    <SelectItem value="Elogio">Elogio</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Gravidade</Label>
                <Select value={novaOcorrencia.gravidade} onValueChange={val => setNovaOcorrencia({ ...novaOcorrencia, gravidade: val })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="baixa">Baixa</SelectItem>
                    <SelectItem value="media">Média</SelectItem>
                    <SelectItem value="alta">Alta</SelectItem>
                    <SelectItem value="critica">Crítica</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label>Descrição</Label>
              <Textarea placeholder="Detalhes da ocorrência..." value={novaOcorrencia.descricao} onChange={e => setNovaOcorrencia({ ...novaOcorrencia, descricao: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Registrado por</Label>
              <Input value={novaOcorrencia.registradoPor} onChange={e => setNovaOcorrencia({ ...novaOcorrencia, registradoPor: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalOcorrenciaOpen(false)}>Cancelar</Button>
            <Button onClick={async () => {
              const prestadorId = p.id;
              if (!prestadorId) {
                toast.warning("Salve o prestador primeiro para registrar ocorrências.");
                setModalOcorrenciaOpen(false);
                return;
              }

              try {
                const payloadOcorrencia = {
                  prestador_id: prestadorId,
                  prestador: p.nomeCompleto || null,
                  tipo: novaOcorrencia.tipo,
                  severidade: novaOcorrencia.gravidade,
                  status: 'pendente',
                  descricao: novaOcorrencia.descricao,
                  metadata: {
                    data: novaOcorrencia.data || new Date().toISOString().split('T')[0],
                    registrado_por: novaOcorrencia.registradoPor || 'Sistema',
                  },
                  created_at: new Date().toISOString(),
                  updated_at: new Date().toISOString()
                };

                const { data: ocorrenciaResult, error: ocorrenciaError } = await supabase
                  .from('ocorrencias')
                  .insert(payloadOcorrencia)
                  .select();

                if (ocorrenciaError) {
                  console.error("Erro ao salvar ocorrência:", ocorrenciaError);
                  if (ocorrenciaError.message.includes('does not exist') || ocorrenciaError.code === 'PGRST116') {
                    toast.error("Tabela de ocorrências não encontrada. Configure o banco de dados.");
                  } else {
                    toast.warning("Erro ao salvar ocorrência no banco: " + ocorrenciaError.message);
                  }
                } else if (!ocorrenciaResult || ocorrenciaResult.length === 0) {
                  toast.error("Nenhuma ocorrência foi salva. Verifique permissões e tente novamente.");
                } else {
                  // Releitura: busca unificada em ocorrencias + prestador_ocorrencias
                  await carregarOcorrenciasCompletas();
                  toast.success("Ocorrência salva com sucesso!");
                }
              } catch (error) {
                console.error("Erro ao salvar ocorrência:", error);
                toast.error("Erro ao salvar ocorrência");
              }
              
              setModalOcorrenciaOpen(false);
            }}>
              Salvar Ocorrência
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={modalAvaliacaoRapidaOpen} onOpenChange={setModalAvaliacaoRapidaOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Avaliação Situacional Rápida</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Nota Geral (1 a 5)</Label>
              <div className="flex gap-1.5">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setAvaliacaoRapida((prev) => ({ ...prev, notaGeral: n }))}
                    className={`h-9 w-10 rounded-md border text-sm font-bold transition-colors ${
                      Number(avaliacaoRapida.notaGeral) === n
                        ? "border-amber-500 bg-amber-500 text-white"
                        : "border-border bg-background text-muted-foreground hover:border-amber-300"
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label className="text-xs">Pontualidade</Label>
                <Select
                  value={String(avaliacaoRapida.pontualidade)}
                  onValueChange={(v) => setAvaliacaoRapida((prev) => ({ ...prev, pontualidade: Number(v) }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <SelectItem key={n} value={String(n)}>{n} / 5</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Apresentação</Label>
                <Select
                  value={String(avaliacaoRapida.apresentacao)}
                  onValueChange={(v) => setAvaliacaoRapida((prev) => ({ ...prev, apresentacao: Number(v) }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <SelectItem key={n} value={String(n)}>{n} / 5</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Cuidado com Carga</Label>
                <Select
                  value={String(avaliacaoRapida.cuidadoCarga)}
                  onValueChange={(v) => setAvaliacaoRapida((prev) => ({ ...prev, cuidadoCarga: Number(v) }))}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <SelectItem key={n} value={String(n)}>{n} / 5</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Parecer Operacional</Label>
              <Textarea
                value={avaliacaoRapida.parecer}
                onChange={(e) => setAvaliacaoRapida((prev) => ({ ...prev, parecer: e.target.value }))}
                placeholder="Descreva o parecer operacional sobre o motorista..."
                rows={3}
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Recomendação</Label>
              <Select
                value={avaliacaoRapida.recomendacao}
                onValueChange={(v) => setAvaliacaoRapida((prev) => ({ ...prev, recomendacao: v }))}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="Recomendado">Recomendado</SelectItem>
                  <SelectItem value="Recomendado com Ressalvas">Recomendado com Ressalvas</SelectItem>
                  <SelectItem value="Não Recomendado">Não Recomendado</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setModalAvaliacaoRapidaOpen(false)} disabled={salvandoAvaliacaoRapida}>
              Cancelar
            </Button>
            <Button onClick={() => void salvarAvaliacaoRapida()} disabled={salvandoAvaliacaoRapida}>
              {salvandoAvaliacaoRapida ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Salvar Avaliação
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <DocumentoNovaVersaoDialog
        open={versionOpen}
        onOpenChange={setVersionOpen}
        documento={versionDoc}
        modo={versionModo}
        onConcluido={(resultado) => {
          setDocumentosMetadata(prev => [resultado.documento, ...prev]);
          setP(prev => ({
            ...prev,
            documentos: (prev.documentos || []).map(d =>
              d.tipo === resultado.documento.tipo
                ? {
                    ...d,
                    url: resultado.urlAssinada ?? undefined,
                    status: statusIAParaStatusDocumento(resultado.documento.status_ia),
                    dataEnvio: resultado.documento.data_inclusao,
                  }
                : d,
            ),
          }));
        }}
      />
      <DocumentoHistoricoModal
        open={Boolean(historyDoc)}
        onOpenChange={(v) => { if (!v) setHistoryDoc(null); }}
        documento={historyDoc}
      />
      <DocumentoCompartilharModal
        open={Boolean(shareDoc)}
        onOpenChange={(v) => { if (!v) setShareDoc(null); }}
        documento={shareDoc}
      />
      <DocumentoIAReportModal
        open={iaModalOpen}
        onOpenChange={setIaModalOpen}
        documento={docIAAtual}
        resultado={resultadoIA}
        loading={Boolean(analisandoIATipo)}
        onReanalisar={docIAAtual ? () => { void handleAnalisarIA(docIAAtual.tipo); } : undefined}
        onGerarNovaVersao={docIAAtual ? () => {
          const meta = documentosMetadata.find(m => m.tipo === docIAAtual.tipo);
          if (!meta) {
            toast.error("Metadados do documento não encontrados para gerar a nova versão.");
            return;
          }
          setIaModalOpen(false);
          setVersionDoc(meta);
          setVersionModo("nova");
          setVersionOpen(true);
        } : undefined}
      />

      {/* DISCARD CHANGES DIALOG */}
      <Dialog open={showDiscardDialog} onOpenChange={setShowDiscardDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Alterações não salvas</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Seu progresso é mantido temporariamente neste navegador. Deseja descartá-lo e sair ou continuar editando?
          </p>
          <div className="flex gap-3 justify-end pt-4">
            <Button variant="outline" onClick={handleCancelClick}>
              Continuar editando
            </Button>
            <Button variant="destructive" onClick={handleDiscardClick}>
              Descartar alterações
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Lightbox
        open={Boolean(docLightboxUrl)}
        media={documentosMidias}
        currentUrl={docLightboxUrl}
        onUrlChange={setDocLightboxUrl}
      />

      <AprovarPrestadorModal
        prestador={{
          ...p,
          id: p.id || initial?.id,
          email: emailAcesso.trim() || p.email,
        }}
        open={modalAprovarOpen}
        onOpenChange={setModalAprovarOpen}
        onSuccess={() => {
          setP((prev) => ({
            ...prev,
            status: "ativo",
            liberadoApp: true,
            permissoes: Object.fromEntries(PERMISSOES_APP.map(({ field }) => [field, true])),
          }));
          setContaAcessoExiste(true);
          setIsDirty(true);
        }}
      />
    </div>
  );
};

export default PrestadorDetalhe;
