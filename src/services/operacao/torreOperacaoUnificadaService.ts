import { supabase } from "@/lib/supabase";
import {
  buscarRelatorioExecutivoOperacao,
  type RelatorioExecutivoDados,
} from "@/services/operacao/programacaoOperacionalService";
import type { PontoComprovanteOS } from "@/services/comprovantes/comprovantesService";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS_ENCERRADOS = new Set(["cancelada", "recusada", "concluida", "finalizada", "faturada", "encerrada"]);
const STATUS_EM_ANDAMENTO = new Set([
  "em_rota",
  "em_deslocamento",
  "em_andamento",
  "em_execucao",
  "em_operacao",
  "chegou",
  "carregando",
  "ocorrencia",
]);

type Linha = Record<string, unknown>;

export interface FinanceiroOperacaoUnificada {
  valorCliente: number | null;
  valorPrestador: number | null;
  pedagio: number | null;
  ajudante: number | null;
  adicional: number | null;
  desconto: number | null;
}

export interface OperacaoTorreUnificada {
  chave: string;
  alocacaoId: string | null;
  osId: string | null;
  codigoAlocacao: string | null;
  alocacao: Record<string, unknown> | null;
  alocacoes: Array<Record<string, unknown>>;
  os: Record<string, unknown> | null;
  prestadorId: string | null;
  prestadorNome: string | null;
  clienteId: string | null;
  clienteNome: string | null;
  placa: string | null;
  veiculoTipo: string | null;
  dataProgramada: string | null;
  origem: string | null;
  destino: string | null;
  status: string | null;
  paradas: PontoComprovanteOS[];
  financeiro: FinanceiroOperacaoUnificada;
  checklistResumo: { total: number; concluidos: number };
  detalhe: RelatorioExecutivoDados | null;
}

function texto(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  return String(valor).trim();
}

function objeto(valor: unknown): Linha {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor as Linha;
  if (typeof valor === "string" && valor.trim()) {
    try {
      const parsed = JSON.parse(valor);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Linha;
    } catch {
      return {};
    }
  }
  return {};
}

function numeroOuNulo(valor: unknown): number | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
}

function uuid(valor: unknown): string | null {
  const t = texto(valor);
  return UUID_RE.test(t) ? t : null;
}

function extrairIdAlocacaoDaChave(chave: string): { id: string; alocPrefixed: boolean } {
  const t = chave.trim();
  if (/^aloc-/i.test(t)) {
    const resto = t.slice(5).trim();
    return { id: resto, alocPrefixed: true };
  }
  return { id: t, alocPrefixed: false };
}

function dataMs(valor: unknown): number {
  const t = texto(valor);
  if (!t) return 0;
  const d = new Date(t.includes("T") || t.includes(" ") ? t.replace(" ", "T") : `${t}T12:00:00`);
  const ms = d.getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function escolherAlocacaoMaisRecente(rows: Linha[], refData?: unknown): Linha | null {
  if (!rows.length) return null;
  const ordenadas = rows.slice().sort((a, b) => {
    const da = Math.max(dataMs(a.data_escala), dataMs(a.created_at), dataMs(a.updated_at));
    const db = Math.max(dataMs(b.data_escala), dataMs(b.created_at), dataMs(b.updated_at));
    return db - da;
  });
  const ref = dataMs(refData);
  const statusAtivo = (row: Linha) => !STATUS_ENCERRADOS.has(texto(row.status).toLowerCase());

  if (ref > 0) {
    const proxima = ordenadas.find((r) => {
      if (!statusAtivo(r)) return false;
      const d = dataMs(r.data_escala) || dataMs(r.created_at);
      return d > 0 && Math.abs(d - ref) <= 3 * 24 * 60 * 60 * 1000;
    });
    if (proxima) return proxima;
  }
  const recente = ordenadas.find((r) => {
    if (!statusAtivo(r)) return false;
    const d = Math.max(dataMs(r.data_escala), dataMs(r.created_at), dataMs(r.updated_at));
    return d >= Date.now() - 48 * 60 * 60 * 1000;
  });
  if (recente) return recente;
  return ordenadas.find(statusAtivo) || ordenadas[0] || null;
}

async function buscarAlocacaoPorChave(chave: string): Promise<Linha | null> {
  const id = uuid(chave);
  if (id) {
    const { data } = await supabase.from("alocacoes_escala").select("*").eq("id", id).maybeSingle();
    if (data) return data as Linha;
  }
  const codigo = chave.trim();
  if (codigo) {
    const { data } = await supabase
      .from("alocacoes_escala")
      .select("*")
      .eq("codigo_alocacao", codigo)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return data as Linha;
    const { data: ilikeData } = await supabase
      .from("alocacoes_escala")
      .select("*")
      .ilike("codigo_alocacao", codigo)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (ilikeData) return ilikeData as Linha;
  }
  return null;
}

async function buscarOSPorChave(chave: string): Promise<Linha | null> {
  const id = uuid(chave);
  if (id) {
    const { data } = await supabase.from("ordens_servico").select("*").eq("id", id).maybeSingle();
    if (data) return data as Linha;
  }
  const numero = chave.trim();
  if (numero) {
    const { data } = await supabase
      .from("ordens_servico")
      .select("*")
      .eq("numero", numero)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return data as Linha;
  }
  return null;
}

async function buscarOSPorIdOuNumero(valor: unknown): Promise<Linha | null> {
  const id = uuid(valor);
  if (id) {
    const { data } = await supabase.from("ordens_servico").select("*").eq("id", id).maybeSingle();
    if (data) return data as Linha;
  }
  const numero = texto(valor);
  if (!numero) return null;
  const { data } = await supabase
    .from("ordens_servico")
    .select("*")
    .eq("numero", numero)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as Linha) || null;
}

async function buscarOSDaAlocacao(aloc: Linha | null): Promise<Linha | null> {
  if (!aloc) return null;
  const meta = objeto(aloc.metadata);
  const metaOs = objeto(meta.os);
  const candidatos: unknown[] = [
    aloc.ordem_servico_id,
    meta.ordem_servico_id,
    meta.os_id,
    metaOs.id,
    meta.numero_os,
    meta.os_numero,
    typeof meta.os === "string" ? meta.os : null,
  ];
  for (const candidato of candidatos) {
    if (!candidato) continue;
    const os = await buscarOSPorIdOuNumero(candidato);
    if (os) return os;
  }
  return null;
}

async function buscarAlocacaoDaOS(os: Linha | null): Promise<Linha | null> {
  if (!os) return null;
  const osId = texto(os.id);
  if (osId) {
    const { data } = await supabase
      .from("alocacoes_escala")
      .select("*")
      .eq("ordem_servico_id", osId)
      .order("data_escala", { ascending: false })
      .limit(5);
    const rows = (data || []) as Linha[];
    if (rows.length) return escolherAlocacaoMaisRecente(rows, os.data_programada || os.data || os.created_at);
  }
  const prestadorId = uuid(os.prestador_id) || uuid(os.prestador);
  if (prestadorId) {
    const { data } = await supabase
      .from("alocacoes_escala")
      .select("*")
      .eq("prestador_id", prestadorId)
      .order("data_escala", { ascending: false })
      .limit(30);
    const rows = (data || []) as Linha[];
    if (rows.length) return escolherAlocacaoMaisRecente(rows, os.data_programada || os.data || os.created_at);
  }
  return null;
}

async function buscarAlocacoesDoPrestador(prestadorId: string): Promise<Linha | null> {
  if (!UUID_RE.test(prestadorId)) return null;
  const { data } = await supabase
    .from("alocacoes_escala")
    .select("*")
    .eq("prestador_id", prestadorId)
    .order("data_escala", { ascending: false })
    .limit(30);
  const rows = (data || []) as Linha[];
  const ativas = rows.filter((r) => !STATUS_ENCERRADOS.has(texto(r.status).toLowerCase()));
  return escolherAlocacaoMaisRecente(ativas.length ? ativas : rows);
}

async function buscarAlocacoesDaOS(osId: string): Promise<Linha[]> {
  if (!UUID_RE.test(osId)) return [];
  const { data } = await supabase
    .from("alocacoes_escala")
    .select("*")
    .eq("ordem_servico_id", osId)
    .order("data_escala", { ascending: false });
  return (data || []) as Linha[];
}

function pontoFallbackEndereco(
  end: Linha,
  indice: number,
  tipoPadrao: string,
): PontoComprovanteOS {
  const sequencia = numeroOuNulo(end.sequencia) ?? indice + 1;
  const tipoRaw = texto(end.tipo || end.tipo_parada || tipoPadrao).toLowerCase();
  const tipo = /coleta|retirada|origem/.test(tipoRaw) ? "coleta" : "entrega";
  const nomeLocal = texto(end.nomeLocal || end.nome_local || end.destinatario || end.cliente_nome || end.nome_destinatario) || null;
  const logradouro = texto(end.logradouro || end.endereco);
  const numero = texto(end.numero);
  const bairro = texto(end.bairro);
  const cidade = texto(end.cidade);
  const uf = texto(end.uf || end.estado);
  const cep = texto(end.cep);
  const enderecoCompleto = [logradouro, numero, bairro, cidade, uf].filter(Boolean).join(", ") ||
    texto(end.endereco) || "Endereço não informado";
  return {
    sequencia,
    tipo,
    rotulo: tipo === "coleta" ? "Origem / CD" : `Parada ${sequencia}`,
    nomeLocal,
    logradouro,
    numero,
    bairro,
    cidade,
    uf,
    cep,
    enderecoCompleto,
    statusConcluido: false,
    statusLabel: "Aguardando",
    numeroNota: texto(end.numero_nota || end.nota_fiscal || end.nf) || null,
    numeroPedido: texto(end.numero_pedido || end.pedido) || null,
    recebedor: texto(end.recebedor || end.destinatario) || null,
    documentoRecebedor: texto(end.documento_recebedor) || null,
    parentesco: null,
    dataHora: texto(end.data_hora || end.data_entrega) || null,
    dataHoraChegada: texto(end.data_hora_chegada || end.chegada_em) || null,
    dataHoraEntrega: texto(end.data_entrega || end.data_hora) || null,
    permanenciaMin: null,
    observacao: texto(end.observacao || end.ocorrencia) || null,
    evidencia: [],
    podId: null,
    tipoComprovante: null,
    canhotoFrenteUrl: null,
    canhotoVersoUrl: null,
    canhotoFisicoDevolvido: false,
    canhotoDevolvidoPor: null,
    canhotoDevolvidoEm: null,
    latitude: numeroOuNulo(end.latitude ?? end.lat),
    longitude: numeroOuNulo(end.longitude ?? end.lng),
  };
}

function montarParadasUnificadas(
  detalhe: RelatorioExecutivoDados | null,
  alocacao: Linha | null,
  os: Linha | null,
): PontoComprovanteOS[] {
  const doRelatorio = detalhe?.pontosFallback || [];
  if (doRelatorio.length > 0) {
    return doRelatorio.slice().sort((a, b) => (a.sequencia || 0) - (b.sequencia || 0));
  }
  const metaAloc = objeto(alocacao?.metadata);
  const enderecosRaw =
    alocacao?.enderecos ??
    metaAloc.enderecos ??
    os?.enderecos ??
    [];
  let lista: Linha[] = [];
  if (Array.isArray(enderecosRaw)) lista = enderecosRaw.filter((e) => e && typeof e === "object") as Linha[];
  else if (typeof enderecosRaw === "string") {
    try {
      const parsed = JSON.parse(enderecosRaw);
      if (Array.isArray(parsed)) lista = parsed.filter((e) => e && typeof e === "object") as Linha[];
    } catch {
      lista = [];
    }
  }
  return lista
    .map((end, idx) => pontoFallbackEndereco(end, idx, idx === 0 ? "coleta" : "entrega"))
    .sort((a, b) => (a.sequencia || 0) - (b.sequencia || 0));
}

export async function carregarOperacaoUnificadaTorre(
  chaveInput: string | null | undefined,
): Promise<OperacaoTorreUnificada | null> {
  const chaveOriginal = texto(chaveInput);
  if (!chaveOriginal) return null;
  const { id: chaveLimpa, alocPrefixed } = extrairIdAlocacaoDaChave(chaveOriginal);

  let alocacao = await buscarAlocacaoPorChave(chaveLimpa);
  if (!alocacao && alocPrefixed && chaveLimpa !== chaveOriginal) {
    alocacao = await buscarAlocacaoPorChave(chaveOriginal);
  }
  let os = await buscarOSPorChave(chaveLimpa);
  if (!os && chaveLimpa !== chaveOriginal) os = await buscarOSPorChave(chaveOriginal);

  if (!alocacao && !os && UUID_RE.test(chaveLimpa)) {
    alocacao = await buscarAlocacoesDoPrestador(chaveLimpa);
  }

  if (!os && alocacao) {
    os = await buscarOSDaAlocacao(alocacao);
  }
  if (!alocacao && os) {
    alocacao = await buscarAlocacaoDaOS(os);
  }

  if (!alocacao && !os) return null;

  const osId = uuid(os?.id);
  const alocacoesDaOs = osId ? await buscarAlocacoesDaOS(osId) : [];
  const alocacoes: Linha[] = [];
  const vistosAloc = new Set<string>();
  for (const a of [alocacao, ...alocacoesDaOs]) {
    if (!a) continue;
    const aid = texto(a.id);
    if (!aid || vistosAloc.has(aid)) continue;
    vistosAloc.add(aid);
    alocacoes.push(a);
  }
  const alocacaoPrincipal =
    alocacoes.find((a) => !STATUS_ENCERRADOS.has(texto(a.status).toLowerCase())) ||
    alocacao ||
    alocacoes[0] ||
    null;

  const alocacaoId = uuid(alocacaoPrincipal?.id) || (alocPrefixed ? uuid(chaveLimpa) : null);
  const codigoAlocacao =
    texto(alocacaoPrincipal?.codigo_alocacao) ||
    texto(objeto(alocacaoPrincipal?.metadata).codigo_alocacao) ||
    (texto(chaveOriginal).toUpperCase().startsWith("ALOC-") ? texto(chaveOriginal) : null);

  const prestadorId =
    uuid(alocacaoPrincipal?.prestador_id) ||
    uuid(os?.prestador_id) ||
    uuid(os?.prestador) ||
    null;
  const clienteId =
    uuid(alocacaoPrincipal?.cliente_id) ||
    uuid(os?.cliente_id) ||
    uuid(os?.cliente) ||
    null;

  const [cliRes, presRes] = await Promise.all([
    clienteId
      ? supabase.from("clientes").select("id, nome_fantasia, razao_social").eq("id", clienteId).maybeSingle()
      : Promise.resolve({ data: null }),
    prestadorId
      ? supabase.from("prestadores").select("id, nome_completo").eq("id", prestadorId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const cliRow = (cliRes.data as Linha | null) || null;
  const presRow = (presRes.data as Linha | null) || null;

  let detalhe: RelatorioExecutivoDados | null = null;
  try {
    detalhe = await buscarRelatorioExecutivoOperacao({
      alocacaoId: alocacaoId || "",
      osId: osId || uuid(os?.id) || null,
      osNumero: texto(os?.numero) || null,
      codigoAlocacao: codigoAlocacao || null,
    });
  } catch (e) {
    console.warn("[Torre] Falha ao carregar relatório executivo da operação:", e);
  }

  const osConsolidado = (detalhe?.os as Linha | null) || os || null;
  const alocConsolidada = (detalhe?.alocacao as Linha | null) || alocacaoPrincipal || null;
  const paradas = montarParadasUnificadas(detalhe, alocConsolidada, osConsolidado);

  const valorCliente =
    numeroOuNulo(alocConsolidada?.valor_cliente) ??
    numeroOuNulo(alocConsolidada?.valor_frete) ??
    numeroOuNulo(osConsolidado?.valor_cliente) ??
    numeroOuNulo(osConsolidado?.valor_total);
  const valorPrestador =
    numeroOuNulo(alocConsolidada?.valor_prestador) ??
    numeroOuNulo(alocConsolidada?.valor_repasse) ??
    numeroOuNulo(osConsolidado?.valor_prestador) ??
    numeroOuNulo(osConsolidado?.custo_prestador);

  const checklist = detalhe?.checklist || [];
  const checklistResumo = {
    total: checklist.length,
    concluidos: checklist.filter((c) => c.concluido).length,
  };

  const origem =
    texto(alocConsolidada?.origem) ||
    texto(objeto(alocConsolidada?.endereco_origem).logradouro) ||
    texto(objeto(objeto(alocConsolidada?.metadata).endereco_origem).logradouro) ||
    texto(osConsolidado?.origem) ||
    null;
  const destino =
    texto(alocConsolidada?.destino) ||
    texto(objeto(alocConsolidada?.endereco_destino).logradouro) ||
    texto(objeto(objeto(alocConsolidada?.metadata).endereco_destino).logradouro) ||
    texto(osConsolidado?.destino) ||
    null;

  return {
    chave: chaveOriginal,
    alocacaoId,
    osId: uuid(osConsolidado?.id) || osId,
    codigoAlocacao,
    alocacao: alocConsolidada,
    alocacoes,
    os: osConsolidado,
    prestadorId,
    prestadorNome:
      texto(presRow?.nome_completo) ||
      texto(alocConsolidada?.prestador_nome) ||
      texto(objeto(alocConsolidada?.metadata).prestador_nome) ||
      texto(osConsolidado?.prestador_nome) ||
      (prestadorId ? null : texto(osConsolidado?.prestador) || texto(alocConsolidada?.prestador)),
    clienteId,
    clienteNome:
      texto(cliRow?.nome_fantasia) ||
      texto(cliRow?.razao_social) ||
      texto(alocConsolidada?.cliente_nome) ||
      texto(osConsolidado?.cliente_nome) ||
      (clienteId ? null : texto(osConsolidado?.cliente) || texto(alocConsolidada?.cliente)),
    placa: texto(alocConsolidada?.placa) || texto(osConsolidado?.placa_alocada) || texto(osConsolidado?.veiculo_placa) || null,
    veiculoTipo: texto(alocConsolidada?.tipo_veiculo) || texto(osConsolidado?.tipo_veiculo) || texto(osConsolidado?.veiculo_tipo) || null,
    dataProgramada:
      texto(alocConsolidada?.data_escala) ||
      texto(osConsolidado?.data_programada) ||
      texto(osConsolidado?.data) ||
      null,
    origem,
    destino,
    status: texto(alocConsolidada?.status) || texto(osConsolidado?.status) || null,
    paradas,
    financeiro: {
      valorCliente,
      valorPrestador,
      pedagio: numeroOuNulo(alocConsolidada?.valor_pedagio) ?? numeroOuNulo(osConsolidado?.pedagio),
      ajudante: numeroOuNulo(alocConsolidada?.valor_ajudante) ?? numeroOuNulo(osConsolidado?.ajudante),
      adicional: numeroOuNulo(alocConsolidada?.valor_adicional) ?? numeroOuNulo(osConsolidado?.adicionais),
      desconto: numeroOuNulo(alocConsolidada?.valor_desconto) ?? numeroOuNulo(osConsolidado?.descontos),
    },
    checklistResumo,
    detalhe,
  };
}

export function operacaoDentroJanelaAtiva(
  item: Record<string, unknown> | null | undefined,
  incluirAntigas: boolean,
): boolean {
  if (incluirAntigas) return true;
  if (!item) return false;
  const status = texto(item.status).toLowerCase();
  if (STATUS_EM_ANDAMENTO.has(status)) return true;
  const refs = [
    item.data_escala,
    item.data_programada,
    item.data,
    item.data_servico,
    item.horario_inicio_real,
    item.updated_at,
    item.created_at,
  ];
  let maisRecente = 0;
  for (const ref of refs) {
    const ms = dataMs(ref);
    if (ms > maisRecente) maisRecente = ms;
  }
  if (maisRecente <= 0) return false;
  return maisRecente >= Date.now() - 48 * 60 * 60 * 1000;
}
