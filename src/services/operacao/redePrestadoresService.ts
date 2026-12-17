import { supabase } from "@/lib/supabase";
import { sincronizarComEscala } from "@/services/ordemServicoService";
import { gerarLinkRastreio } from "@/services/rastreamento/trackingService";
import {
  veiculoCompativelRede,
  tiposVeiculoDoPrestador,
  normalizarTipoVeiculo,
  categoriaVeiculoValida,
} from "@/services/operacao/redeVeiculoFiltro";
import { bairroComSigla, type EnderecoResumoRota } from "@/lib/resumoRotaOS";
import { calcularDistancia } from "@/services/maps";
import {
  FATOR_VIARIO_KM,
  haversineKm,
  normalizarCoordenada,
} from "@/lib/geoDistancia";
import {
  codigoDeCondicaoRepasse,
  obterOpcaoCondicaoPagamento,
} from "@/lib/condicaoPagamentoPrestador";

// ============================================================
// Tipos
// ============================================================
export const MSG_REDE_JA_EXISTE = "Esta OS já está na rede de prestadores";

const ehErroDuplicidade = (err: unknown): boolean => {
  const codigo = (err as { code?: string } | null)?.code;
  const mensagem = err instanceof Error ? err.message : String((err as { message?: unknown })?.message || "");
  return (
    codigo === "23505" ||
    /duplicate key|unique constraint|23505/i.test(mensagem)
  );
};

export type RedeOportunidadeStatus =
  | "publicada"
  | "visualizada"
  | "interessada"
  | "aceita"
  | "expirada"
  | "cancelada";

export interface RedeOportunidade {
  id: string;
  os_id: string;
  status: RedeOportunidadeStatus;
  prestador_aceite_id: string | null;
  valor_prestador: number;
  veiculo_necessario: Record<string, any>;
  regiao: string | null;
  requisitos: string[];
  prazo_expiracao: string | null;
  aceite_em: string | null;
  expirada_em: string | null;
  created_at: string;
  updated_at: string;
  /** ETAPA-4A — Último reenvio do alerta na Rede. */
  reenviado_em?: string | null;
  /** ETAPA-3 — Condição/previsão de repasse espelhada da OS. */
  condicao_repasse_prestador?: "avista" | "faturado" | null;
  periodo_repasse?: string | null;
  data_previsao_repasse?: string | null;
}

export interface RedeVisualizacao {
  id: string;
  oportunidade_id: string;
  prestador_id: string;
  status: "visualizada" | "interessada";
  created_at: string;
}

export interface PrestadorCompativel {
  prestador_id: string;
  nome_completo: string;
  telefone: string | null;
  whatsapp: string | null;
  score_interno: number;
  tipo_veiculo: string | null;
  placa: string | null;
  capacidade_kg: number | null;
  regiao_principal: string | null;
  aceita_refrigerada: boolean;
  status: string;
  score_match: number;
}

export interface CriarOportunidadeInput {
  os_id: string;
  valor_prestador: number;
  veiculo_necessario?: Record<string, any>;
  regiao?: string;
  requisitos?: string[];
  prazo_expiracao?: string;
}

// ============================================================
// 1. Publicar Oportunidade — validação + distância persistida
// ============================================================
export interface EnderecoRede {
  tipo?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  endereco?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  municipio?: string | null;
  uf?: string | null;
  estado?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
}

const textoLimpo = (valor: unknown): string =>
  typeof valor === "string" ? valor.trim() : valor == null ? "" : String(valor).trim();

const ehPontoColeta = (endereco: EnderecoRede): boolean => {
  const tipo = textoLimpo(endereco.tipo).toLowerCase();
  return tipo.includes("coleta") || tipo.includes("origem");
};

const ehPontoEntrega = (endereco: EnderecoRede): boolean => {
  const tipo = textoLimpo(endereco.tipo).toLowerCase();
  return tipo.includes("entrega") || tipo.includes("destino") || tipo.includes("delivery");
};

/** Ponto com endereço utilizável: bairro + município e/ou coordenadas válidas. */
export function enderecoRedeValido(endereco: EnderecoRede | null | undefined): boolean {
  if (!endereco) return false;
  const bairro = textoLimpo(endereco.bairro);
  const cidade = textoLimpo(endereco.cidade) || textoLimpo(endereco.municipio);
  if (bairro && cidade) return true;
  return normalizarCoordenada(endereco.latitude, endereco.longitude) !== null;
}

function listaEnderecosOS(os: Record<string, any>): EnderecoRede[] {
  const raw = os?.enderecos;
  let lista: unknown = raw;
  if (typeof raw === "string") {
    try {
      lista = JSON.parse(raw);
    } catch {
      lista = [];
    }
  }
  return Array.isArray(lista)
    ? lista.filter((e): e is EnderecoRede => Boolean(e) && typeof e === "object")
    : [];
}

export interface ValidacaoPublicacaoRede {
  ok: boolean;
  erro?: string;
  categoria?: string;
  coleta?: EnderecoRede;
  entrega?: EnderecoRede;
}

/**
 * Regra pura e obrigatória antes de publicar na Rede:
 * - categoria de veículo canônica (nunca string vazia);
 * - pelo menos 1 coleta + 1 entrega com bairro/município ou coordenadas.
 */
export function validarPublicacaoOportunidade(
  os: Record<string, any>,
  input?: Pick<CriarOportunidadeInput, "veiculo_necessario">,
): ValidacaoPublicacaoRede {
  const inputTipo = textoLimpo(input?.veiculo_necessario?.tipo);
  const tipoBruto =
    inputTipo ||
    textoLimpo(os?.veiculo_tipo) ||
    textoLimpo(os?.tipo_veiculo) ||
    textoLimpo((os as any)?.veiculo);
  if (!tipoBruto) {
    return { ok: false, erro: "Informe o tipo de veículo da OS antes de publicar na Rede." };
  }
  if (!categoriaVeiculoValida(tipoBruto)) {
    return {
      ok: false,
      erro: `Categoria de veículo inválida para a Rede: "${tipoBruto}".`,
    };
  }
  const categoria = normalizarTipoVeiculo(tipoBruto);

  const enderecos = listaEnderecosOS(os);
  const coletas = enderecos.filter(ehPontoColeta);
  const entregas = enderecos.filter(ehPontoEntrega);
  const coleta = coletas.find(enderecoRedeValido) || null;
  const entrega = [...entregas].reverse().find(enderecoRedeValido) || null;
  if (!coleta) {
    return {
      ok: false,
      erro: "Inclua ao menos uma coleta com bairro/município ou coordenadas antes de publicar na Rede.",
    };
  }
  if (!entrega) {
    return {
      ok: false,
      erro: "Inclua ao menos uma entrega (destino) com bairro/município ou coordenadas antes de publicar na Rede.",
    };
  }
  return { ok: true, categoria, coleta, entrega };
}

/** Formata distância estimada (Haversine × 1,3) como `~X km`. */
export function formatarDistanciaEstimadaRede(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return "~0 km";
  if (km < 1) return `~${Math.max(1, Math.round(km * 1000))} m`;
  if (km < 10) return `~${km.toFixed(1).replace(".", ",")} km`;
  return `~${Math.round(km)} km`;
}

async function calcularDistanciaPublicacaoRede(
  coleta: EnderecoRede,
  entrega: EnderecoRede,
): Promise<{ km: number; estimativa: boolean; provider: string; texto: string; duracaoMin?: number } | null> {
  const ponto = (e: EnderecoRede) => {
    const coord = normalizarCoordenada(e.latitude, e.longitude);
    return {
      latitude: coord?.lat ?? null,
      longitude: coord?.lng ?? null,
      logradouro: textoLimpo(e.logradouro) || null,
      numero: textoLimpo(e.numero) || null,
      bairro: textoLimpo(e.bairro) || null,
      cidade: textoLimpo(e.cidade) || textoLimpo(e.municipio) || null,
      uf: textoLimpo(e.uf) || textoLimpo(e.estado) || null,
      endereco: textoLimpo(e.endereco) || null,
    };
  };

  try {
    const rota = await calcularDistancia(ponto(coleta), ponto(entrega));
    const km = Number(rota?.distanciaKm);
    if (Number.isFinite(km) && km > 0) {
      return {
        km: Math.round(km * 100) / 100,
        estimativa: false,
        provider: (rota as any)?.provider || "mapbox",
        texto: rota?.distanciaTexto || `${Math.round(km)} km`,
        duracaoMin: Number(rota?.duracaoMin) || undefined,
      };
    }
  } catch {
    /* provedor indisponível → fallback Haversine × 1,3 */
  }

  const a = normalizarCoordenada(coleta.latitude, coleta.longitude);
  const b = normalizarCoordenada(entrega.latitude, entrega.longitude);
  if (!a || !b) return null;
  const km = Math.round(haversineKm(a, b) * FATOR_VIARIO_KM * 100) / 100;
  if (!Number.isFinite(km) || km <= 0) return null;
  return {
    km,
    estimativa: true,
    provider: "haversine_1.3",
    texto: formatarDistanciaEstimadaRede(km),
  };
}

export async function publicarOportunidade(
  input: CriarOportunidadeInput
): Promise<{ sucesso: boolean; oportunidade?: RedeOportunidade; erro?: string }> {
  try {
    // Verificar se já existe oportunidade ativa para esta OS
    const { data: existente } = await supabase
      .from("rede_oportunidades")
      .select("id, status")
      .eq("os_id", input.os_id)
      .in("status", ["publicada", "visualizada", "interessada"])
      .maybeSingle();

    if (existente) {
      return { sucesso: false, erro: MSG_REDE_JA_EXISTE };
    }

    // Buscar a OS real: `tipo_veiculo` é a coluna preenchida por OS legadas e
    // pelo formulário; `veiculo_tipo` pode ser NULL. Nunca publicar sem saber.
    const { data: os, error: osError } = await supabase
      .from("ordens_servico")
      .select(
        "id, numero, veiculo_tipo, tipo_veiculo, veiculo_carroceria, veiculo_termica, carga_refrigerada, distancia_km, distancia_rota, peso, condicao_repasse_prestador, periodo_repasse, data_previsao_repasse, enderecos, origem, destino, carga",
      )
      .eq("id", input.os_id)
      .single();

    if (osError || !os) {
      return { sucesso: false, erro: "OS não encontrada para publicar na Rede." };
    }

    const validacao = validarPublicacaoOportunidade(os, input);
    if (!validacao.ok || !validacao.categoria || !validacao.coleta || !validacao.entrega) {
      return { sucesso: false, erro: validacao.erro || "OS inválida para publicar na Rede." };
    }

    const categoria = validacao.categoria;
    const inputVeiculo = input.veiculo_necessario || {};
    const veiculo = {
      ...inputVeiculo,
      tipo: categoria,
      carroceria: textoLimpo(inputVeiculo.carroceria) || textoLimpo(os.veiculo_carroceria),
      termica:
        textoLimpo(inputVeiculo.termica) ||
        (os.carga_refrigerada ? "refrigerado" : textoLimpo(os.veiculo_termica) || "seco"),
      capacidade_kg:
        Number(inputVeiculo.capacidade_kg) > 0
          ? Number(inputVeiculo.capacidade_kg)
          : Number(os.peso) > 0
            ? Number(os.peso)
            : 0,
    };

    // Distância: persiste na OS se ainda não existir (provedor de rota ou
    // Haversine × 1,3 sinalizado como estimativa `~X km`).
    const kmAtual = Number(os.distancia_km);
    const kmRota = Number((os.distancia_rota as Record<string, any> | null)?.distancia_km);
    let distanciaKm = Number.isFinite(kmAtual) && kmAtual > 0
      ? kmAtual
      : Number.isFinite(kmRota) && kmRota > 0
        ? kmRota
        : 0;
    let distanciaRota: Record<string, any> = (os.distancia_rota as Record<string, any> | null) || {};
    let persistirDistancia = false;

    if (!(distanciaKm > 0)) {
      const calculada = await calcularDistanciaPublicacaoRede(validacao.coleta, validacao.entrega);
      if (!calculada) {
        return {
          sucesso: false,
          erro: "Não foi possível calcular a distância da rota (informe coordenadas ou endereço válido).",
        };
      }
      distanciaKm = calculada.km;
      distanciaRota = {
        ...distanciaRota,
        distancia_km: calculada.km,
        distancia_texto: calculada.texto,
        estimativa: calculada.estimativa,
        provider: calculada.provider,
        ...(calculada.duracaoMin ? { duracao_min: calculada.duracaoMin } : {}),
      };
      persistirDistancia = true;
    } else if (!(Number.isFinite(kmAtual) && kmAtual > 0)) {
      persistirDistancia = true;
    }

    if (persistirDistancia) {
      const distResult: any = await supabase
        .from("ordens_servico")
        .update({
          distancia_km: distanciaKm,
          distancia_rota: distanciaRota,
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.os_id);
      if (distResult?.error) throw distResult.error;
    }

    const coleta = validacao.coleta;
    const regiao =
      textoLimpo(input.regiao) ||
      textoLimpo(coleta.cidade) ||
      textoLimpo(coleta.municipio) ||
      "";
    const prazo = input.prazo_expiracao || new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { data, error } = await supabase
      .from("rede_oportunidades")
      .insert([{
        os_id: input.os_id,
        valor_prestador: input.valor_prestador,
        veiculo_necessario: veiculo,
        tipo_veiculo: categoria,
        regiao: regiao || null,
        requisitos: input.requisitos || [],
        prazo_expiracao: prazo,
        // ETAPA-3 — espelha a condição/previsão de repasse para o App.
        condicao_repasse_prestador: (os as any)?.condicao_repasse_prestador ?? null,
        periodo_repasse: (os as any)?.periodo_repasse ?? null,
        data_previsao_repasse: (os as any)?.data_previsao_repasse ?? null,
      }])
      .select()
      .single();

    if (error) throw error;

    // Atualizar status da OS para pendente (se estava rascunho)
    await supabase
      .from("ordens_servico")
      .update({ status: "pendente" })
      .eq("id", input.os_id)
      .eq("status", "rascunho");

    // Registrar evento na timeline da OS
    await supabase.from("os_historico").insert([{
      os_id: input.os_id,
      acao: "OS enviada para Rede de Prestadores",
      usuario: "Sistema Rede",
    }]);

    return { sucesso: true, oportunidade: data };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao publicar oportunidade:", err);
    // Conflito de unicidade (OS já publicada) → mensagem amigável, sem SQL técnico.
    if (ehErroDuplicidade(err)) {
      return { sucesso: false, erro: MSG_REDE_JA_EXISTE };
    }
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 1a. Sincronizar Condição de Repasse na Rede (após salvar a OS)
// ============================================================
export async function sincronizarCondicaoRepasseRede(
  osId: string,
  condicao: string | null,
  periodo: string | null,
  dataPrevisao: string | null,
): Promise<void> {
  if (!osId) return;
  try {
    await supabase
      .from("rede_oportunidades")
      .update({
        condicao_repasse_prestador: condicao || null,
        periodo_repasse: periodo || null,
        data_previsao_repasse: dataPrevisao || null,
      })
      .eq("os_id", osId)
      .in("status", ["publicada", "visualizada", "interessada", "aceita"]);
  } catch (err) {
    console.warn("[RedePrestadores] Falha ao sincronizar condição de repasse:", err);
  }
}

// ============================================================
// 1a.2 ETAPA-4A — Alcance na Rede (quem recebeu/visualizou/aceitou)
// ============================================================
export type AlcanceStatus = "notificado" | "visualizou" | "interessado" | "aceitou";

export interface AlcancePrestadorRede {
  prestador_id: string;
  nome_completo: string;
  veiculo: string | null;
  placa: string | null;
  online: boolean;
  status: AlcanceStatus;
  em: string | null;
  /** Última coordenada GPS conhecida do prestador (tracking/prestadores). */
  latitude?: number | null;
  longitude?: number | null;
  gps_em?: string | null;
}

export interface AlcanceRede {
  oportunidade_id: string;
  status_oportunidade: string;
  publicada_em: string | null;
  reenviado_em: string | null;
  total_elegiveis: number;
  visualizados: number;
  interessados: number;
  prestadores: AlcancePrestadorRede[];
}

interface PrestadorFallbackRow {
  id: string;
  nome_completo: string | null;
  status: string | null;
  veiculo_tipo: string | null;
  liberado_app: boolean | null;
  regiao_principal: string | null;
  score_interno: number | null;
  telefone: string | null;
  whatsapp: string | null;
  aceita_refrigerada: boolean | null;
  veiculos: Array<{ tipo_veiculo?: string | null; placa?: string | null; status?: string | null }> | null;
}

/** Lista prestadores compatíveis com a oportunidade (RPC + fallback). */
async function compativeisDaOportunidade(
  oportunidadeId: string,
  tipoNecessario: string,
): Promise<PrestadorCompativel[]> {
  try {
    const res = await buscarPrestadoresCompativeis(oportunidadeId);
    if (res.sucesso && res.prestadores && res.prestadores.length > 0) return res.prestadores;
  } catch {
    /* cai no fallback */
  }
  const { data } = await supabase
    .from("prestadores")
    .select(
      "id, nome_completo, status, veiculo_tipo, liberado_app, regiao_principal, score_interno, telefone, whatsapp, aceita_refrigerada, veiculos(tipo_veiculo, placa, status)",
    )
    .in("status", ["ativo", "aprovado", "homologado"]);
  const rows = (data || []) as unknown as PrestadorFallbackRow[];
  return rows
    .filter(
      (p) =>
        p.liberado_app !== false &&
        veiculoCompativelRede(tipoNecessario, tiposVeiculoDoPrestador(p)),
    )
    .map((p) => {
      const veiculos = Array.isArray(p.veiculos) ? p.veiculos : [];
      return {
        prestador_id: String(p.id),
        nome_completo: String(p.nome_completo || "Prestador"),
        telefone: p.telefone || null,
        whatsapp: p.whatsapp || null,
        score_interno: Number(p.score_interno) || 0,
        tipo_veiculo: p.veiculo_tipo || veiculos[0]?.tipo_veiculo || null,
        placa: veiculos[0]?.placa || null,
        capacidade_kg: null,
        regiao_principal: p.regiao_principal || null,
        aceita_refrigerada: Boolean(p.aceita_refrigerada),
        status: p.status || "ativo",
        score_match: 0,
      } as PrestadorCompativel;
    });
}

interface CoordenadaPrestador {
  latitude: number;
  longitude: number;
  em: string | null;
}

const numeroCoordenada = (valor: unknown): number | null => {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  if (!Number.isFinite(n) || n === 0) return null;
  if (Math.abs(n) > 180) return null;
  return n;
};

const coordenadaDoEnderecoJson = (endereco: unknown): { latitude: number; longitude: number } | null => {
  if (!endereco) return null;
  let obj: Record<string, unknown> | null = null;
  if (typeof endereco === "string") {
    try {
      obj = JSON.parse(endereco) as Record<string, unknown>;
    } catch {
      obj = null;
    }
  } else if (typeof endereco === "object") {
    obj = endereco as Record<string, unknown>;
  }
  if (!obj) return null;
  const latitude = numeroCoordenada(obj.latitude ?? obj.lat);
  const longitude = numeroCoordenada(obj.longitude ?? obj.lng ?? obj.lon);
  if (latitude === null || longitude === null) return null;
  return { latitude, longitude };
};

/**
 * Carrega a última coordenada GPS conhecida de cada prestador, priorizando
 * o tracking em tempo real (`portal_tracking_realtime` →
 * `operacao_localizacao`) e, por fim, o cadastro (`prestadores.metadata` /
 * `prestadores.endereco`). Retorna somente prestadores com coordenada válida.
 */
async function carregarCoordenadasPrestadores(
  ids: string[],
): Promise<Map<string, CoordenadaPrestador>> {
  const mapa = new Map<string, CoordenadaPrestador>();
  if (ids.length === 0) return mapa;

  const registrar = (
    prestadorId: unknown,
    latitude: unknown,
    longitude: unknown,
    em: unknown,
  ) => {
    const id = prestadorId ? String(prestadorId) : "";
    if (!id || mapa.has(id)) return;
    const lat = numeroCoordenada(latitude);
    const lng = numeroCoordenada(longitude);
    if (lat === null || lng === null) return;
    mapa.set(id, { latitude: lat, longitude: lng, em: em ? String(em) : null });
  };

  // 1) Tracking em tempo real (fonte mais fiel da última posição).
  try {
    const { data } = await supabase
      .from("portal_tracking_realtime")
      .select("prestador_id, latitude, longitude, updated_at, captured_at")
      .in("prestador_id", ids)
      .order("updated_at", { ascending: false });
    for (const row of (data || []) as Array<Record<string, unknown>>) {
      registrar(row.prestador_id, row.latitude, row.longitude, row.updated_at || row.captured_at);
    }
  } catch {
    /* tracking indisponível — segue para as próximas fontes */
  }

  // 2) Localização operacional (RPC de posição do motorista).
  try {
    const { data } = await supabase
      .from("operacao_localizacao")
      .select("prestador_id, latitude, longitude, atualizado_em")
      .in("prestador_id", ids)
      .order("atualizado_em", { ascending: false });
    for (const row of (data || []) as Array<Record<string, unknown>>) {
      registrar(row.prestador_id, row.latitude, row.longitude, row.atualizado_em);
    }
  } catch {
    /* tabela/rota indisponível */
  }

  // 3) Cadastro do prestador (metadata/endereço) como último recurso.
  try {
    const { data } = await supabase
      .from("prestadores")
      .select("id, metadata, endereco")
      .in("id", ids);
    for (const row of (data || []) as Array<Record<string, unknown>>) {
      const meta = (row.metadata as Record<string, unknown> | null) || null;
      const coordMeta = meta
        ? { latitude: meta.latitude ?? meta.lat, longitude: meta.longitude ?? meta.lng ?? meta.lon }
        : null;
      if (coordMeta) {
        registrar(row.id, coordMeta.latitude, coordMeta.longitude, meta?.gps_em ?? meta?.updated_at);
        continue;
      }
      const coordEnd = coordenadaDoEnderecoJson(row.endereco);
      if (coordEnd) registrar(row.id, coordEnd.latitude, coordEnd.longitude, null);
    }
  } catch {
    /* sem colunas/rota de cadastro */
  }

  return mapa;
}

/** Monta o painel "Alcance na Rede de Oportunidades" para uma OS. */
export async function buscarAlcanceRede(osId: string): Promise<AlcanceRede | null> {
  if (!osId) return null;
  const { data: opData } = await supabase
    .from("rede_oportunidades")
    .select("*")
    .eq("os_id", osId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!opData) return null;

  const op = opData as Record<string, unknown>;
  const oportunidadeId = String(op.id);
  const statusOportunidade = String(op.status || "publicada");
  const tipoNecessario = String((op.veiculo_necessario as Record<string, unknown> | null)?.tipo || "");
  const publicadaEm = (op.created_at as string) || null;
  const reenviadoEm = (op.reenviado_em as string) || null;
  const baseEm = reenviadoEm || publicadaEm;
  const aceiteId = (op.prestador_aceite_id as string) || null;
  const aceiteEm = (op.aceite_em as string) || null;

  const elegiveis = await compativeisDaOportunidade(oportunidadeId, tipoNecessario);

  const { data: viewsData } = await supabase
    .from("rede_visualizacoes")
    .select("*")
    .eq("oportunidade_id", oportunidadeId);
  const views = new Map<string, Record<string, unknown>>();
  for (const v of (viewsData || []) as Array<Record<string, unknown>>) {
    if (v.prestador_id) views.set(String(v.prestador_id), v);
  }

  const lista: AlcancePrestadorRede[] = elegiveis.map((p) => {
    const view = views.get(p.prestador_id);
    const online = String(p.status || "").toLowerCase() === "ativo";
    let status: AlcanceStatus = "notificado";
    let em: string | null = baseEm;
    if (statusOportunidade === "aceita" && aceiteId === p.prestador_id) {
      status = "aceitou";
      em = aceiteEm || (view?.visualizado_em as string) || (view?.created_at as string) || baseEm;
    } else if (view?.status === "interessada") {
      status = "interessado";
      em = (view.visualizado_em as string) || (view.created_at as string) || baseEm;
    } else if (view) {
      status = "visualizou";
      em = (view.visualizado_em as string) || (view.created_at as string) || baseEm;
    }
    return {
      prestador_id: p.prestador_id,
      nome_completo: p.nome_completo || "Prestador",
      veiculo: p.tipo_veiculo || null,
      placa: p.placa || null,
      online,
      status,
      em,
    };
  });

  // Garante o prestador que aceitou, mesmo que não venha na lista de compatíveis.
  if (aceiteId && !lista.some((l) => l.prestador_id === aceiteId)) {
    const view = views.get(aceiteId);
    const { data: pr } = await supabase
      .from("prestadores")
      .select("id, nome_completo, status")
      .eq("id", aceiteId)
      .maybeSingle();
    const p = pr as { nome_completo?: string | null; status?: string | null } | null;
    lista.push({
      prestador_id: aceiteId,
      nome_completo: p?.nome_completo || "Prestador",
      veiculo: null,
      placa: null,
      online: String(p?.status || "").toLowerCase() === "ativo",
      status: "aceitou",
      em: aceiteEm || (view?.visualizado_em as string) || (view?.created_at as string) || baseEm,
    });
  }

  // Anexa a última coordenada GPS conhecida (tracking → cadastro).
  const coords = await carregarCoordenadasPrestadores(lista.map((l) => l.prestador_id));
  for (const item of lista) {
    const coord = coords.get(item.prestador_id);
    if (coord) {
      item.latitude = coord.latitude;
      item.longitude = coord.longitude;
      item.gps_em = coord.em;
    } else {
      item.latitude = null;
      item.longitude = null;
      item.gps_em = null;
    }
  }

  const visualizados = lista.filter((l) =>
    l.status === "visualizou" || l.status === "interessado" || l.status === "aceitou",
  ).length;
  const interessados = lista.filter((l) => l.status === "interessado" || l.status === "aceitou").length;

  return {
    oportunidade_id: oportunidadeId,
    status_oportunidade: statusOportunidade,
    publicada_em: publicadaEm,
    reenviado_em: reenviadoEm,
    total_elegiveis: lista.length,
    visualizados,
    interessados,
    prestadores: lista,
  };
}

// ============================================================
// 1a.3 ETAPA-4A — Disparo real de push para os elegíveis (reenvio)
// ============================================================
export interface NotificarOportunidadeResultado {
  total: number;
  erro?: string;
}

/**
 * Notifica (portal_notificacoes + Realtime + Edge enviar-push) todos os
 * prestadores ativos com veículo compatível de uma oportunidade publicada.
 * Retorna quantos prestadores foram notificados.
 */
export async function notificarOportunidadeRede(
  osId: string,
): Promise<NotificarOportunidadeResultado> {
  try {
    if (!osId) return { total: 0, erro: "OS inválida" };

    const { data: opData } = await supabase
      .from("rede_oportunidades")
      .select("id, valor_prestador, veiculo_necessario")
      .eq("os_id", osId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { data: osData } = await supabase
      .from("ordens_servico")
      .select(
        "id, numero, veiculo_tipo, custo_prestador, enderecos, distancia_km, condicao_repasse_prestador, periodo_repasse, data_previsao_repasse",
      )
      .eq("id", osId)
      .maybeSingle();

    const op = opData as Record<string, unknown> | null;
    const osRow = osData as Record<string, unknown> | null;
    const oportunidadeId = op ? String(op.id) : "";
    const tipoNecessario =
      String((op?.veiculo_necessario as Record<string, unknown> | null)?.tipo || "") ||
      String(osRow?.veiculo_tipo || "");

    let compativeis: PrestadorCompativel[] = [];
    if (oportunidadeId) {
      compativeis = await compativeisDaOportunidade(oportunidadeId, tipoNecessario);
    }
    if (compativeis.length === 0) return { total: 0 };

    const numero = String(osRow?.numero || osId);
    const valor = Number(op?.valor_prestador ?? osRow?.custo_prestador ?? 0);
    const enderecos = Array.isArray(osRow?.enderecos)
      ? (osRow?.enderecos as EnderecoResumoRota[])
      : [];
    const coleta = enderecos.find((e) => String(e?.tipo || "").includes("coleta")) || enderecos[0];
    const entrega =
      [...enderecos].reverse().find((e) => {
        const t = String(e?.tipo || "");
        return t.includes("entrega") || t.includes("destino");
      }) || enderecos[enderecos.length - 1];
    const rota = [bairroComSigla(coleta), bairroComSigla(entrega)].filter(Boolean).join(" ━➤ ");
    const valorTexto = valor > 0
      ? ` Repasse: R$ ${valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`
      : "";

    // Payload completo para push/realtime (número, km, origem/destino e pagamento).
    const cidadeOrigem = String(coleta?.cidade || "").trim();
    const cidadeDestino = String(entrega?.cidade || "").trim();
    const origemTexto = [String(coleta?.bairro || "").trim(), cidadeOrigem]
      .filter(Boolean)
      .join(" - ");
    const destinoTexto = [String(entrega?.bairro || "").trim(), cidadeDestino]
      .filter(Boolean)
      .join(" - ");
    const km = Number(osRow?.distancia_km);
    const codigoPagamento = codigoDeCondicaoRepasse(
      String(osRow?.condicao_repasse_prestador || ""),
      String(osRow?.periodo_repasse || ""),
    );
    const opcaoPagamento = obterOpcaoCondicaoPagamento(codigoPagamento);
    const dataPrev = String(osRow?.data_previsao_repasse || "").slice(0, 10);
    const previsaoPagamento = dataPrev && !/pix|24h/i.test(opcaoPagamento.previsaoTexto)
      ? `${opcaoPagamento.previsaoTexto} (prev. ${dataPrev.split("-").reverse().join("/")})`
      : opcaoPagamento.previsaoTexto;

    const titulo = "Nova OS disponível na Rede";
    const mensagem = `OS ${numero}${rota ? ` • ${rota}` : ""}${Number.isFinite(km) && km > 0 ? ` • ${km.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} km` : ""}${valorTexto} Abra a Rede de Oportunidades para aceitar.`;

    const alertaPayload = {
      os_id: osId,
      oportunidade_id: oportunidadeId || null,
      numero,
      rota,
      km: Number.isFinite(km) && km > 0 ? km : null,
      cidade_origem: cidadeOrigem || null,
      cidade_destino: cidadeDestino || null,
      origem: origemTexto || rota,
      destino: destinoTexto || null,
      valor_prestador: valor,
      condicao_pagamento: opcaoPagamento.label,
      previsao_pagamento: previsaoPagamento,
      click_action: "FLUTTER_NOTIFICATION_CLICK",
      routing: "/rede",
    };

    const registros = compativeis.map((p) => ({
      prestador_id: p.prestador_id,
      os_id: osId,
      tipo: "oportunidade_rede",
      titulo,
      mensagem,
      canal: "app",
      lida: false,
      prioridade: "alta",
      referencia_id: osId,
      origem_id: osId,
      origem_tipo: "ordem_servico",
      metadata: alertaPayload,
    }));

    const { error } = await supabase.from("portal_notificacoes").insert(registros);
    if (error) throw error;

    // Broadcast Realtime para prestadores online.
    try {
      const canal = supabase.channel(`rede-reenvio-${osId}`);
      canal.subscribe();
      await canal.send({ type: "broadcast", event: "oportunidade_reenviada", payload: alertaPayload });
      await supabase.removeChannel(canal);
    } catch (broadcastErr) {
      console.warn("[RedePrestadores] Broadcast Realtime indisponível:", broadcastErr);
    }

    // Edge FCM — consome a fila gerada pelo trigger de portal_notificacoes.
    try {
      const { error: pushErr } = await supabase.functions.invoke("enviar-push", {
        body: { motivo: "oportunidade_reenviada", os_id: osId },
      });
      if (pushErr) {
        console.warn("[RedePrestadores] Edge enviar-push indisponível:", pushErr.message);
      }
    } catch (pushErr) {
      console.warn("[RedePrestadores] Falha ao acionar enviar-push:", pushErr);
    }

    return { total: registros.length };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Falha ao notificar oportunidade";
    console.error("[RedePrestadores] Erro ao notificar oportunidade:", err);
    return { total: 0, erro: msg };
  }
}

// ============================================================
// 1b. Reenviar Alerta na Rede (OS já publicada e ainda sem prestador)
// ============================================================
export async function reenviarAlertaRede(
  osId: string,
  valorPrestador?: number,
): Promise<{ sucesso: boolean; erro?: string; reutilizada?: boolean; notificados?: number }> {
  try {
    const { data: oportunidade } = await supabase
      .from("rede_oportunidades")
      .select("id, status")
      .eq("os_id", osId)
      .in("status", ["publicada", "visualizada", "interessada"])
      .maybeSingle();

    const agora = new Date().toISOString();
    let reutilizada = false;
    if (oportunidade) {
      // Reabre/renova a oportunidade e estende o prazo por mais 24h.
      const novoPrazo = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const { error } = await supabase
        .from("rede_oportunidades")
        .update({
          status: "publicada",
          prazo_expiracao: novoPrazo,
          reenviado_em: agora,
          updated_at: agora,
        })
        .eq("id", (oportunidade as { id: string }).id);
      if (error) throw error;
      reutilizada = true;
    } else {
      const valor = Number(valorPrestador) || 0;
      if (!(valor > 0)) {
        return { sucesso: false, erro: "Defina o valor de repasse antes de reenviar o alerta na Rede." };
      }
      const res = await publicarOportunidade({ os_id: osId, valor_prestador: valor });
      if (!res.sucesso) return { sucesso: false, erro: res.erro };
    }

    // ETAPA-4A — disparo REAL de push para os elegíveis (veículo compatível + ativo).
    const notif = await notificarOportunidadeRede(osId);
    if (notif.erro) {
      console.warn("[RedePrestadores] Reenvio: notificação best-effort falhou:", notif.erro);
    }

    await supabase.from("os_historico").insert([{
      os_id: osId,
      acao: `Alerta reenviado na Rede de Oportunidades (${notif.total} prestador(es))`,
      usuario: "Torre",
    }]);

    return { sucesso: true, reutilizada, notificados: notif.total };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao reenviar alerta:", err);
    return { sucesso: false, erro: err?.message || "Não foi possível reenviar o alerta na Rede." };
  }
}

// ============================================================
// 2. Buscar Prestadores Compatíveis (usa RPC do banco)
// ============================================================
export async function buscarPrestadoresCompativeis(
  oportunidadeId: string
): Promise<{ sucesso: boolean; prestadores?: PrestadorCompativel[]; erro?: string }> {
  try {
    // ETAPA-2: tipo de veículo exigido pela OS (fonte: veiculo_necessario)
    const { data: oportunidade } = await supabase
      .from("rede_oportunidades")
      .select("veiculo_necessario")
      .eq("id", oportunidadeId)
      .maybeSingle();
    const tipoNecessario = (oportunidade?.veiculo_necessario as any)?.tipo || "";

    const { data, error } = await supabase
      .rpc("f_buscar_prestadores_compativeis", {
        p_oportunidade_id: oportunidadeId,
      });

    if (error) throw error;

    // ETAPA-2: filtro RIGOROSO por tipo de veículo (defesa em profundidade
    // sobre o resultado da RPC). OS de moto só lista prestador de moto.
    const lista = (data || []) as PrestadorCompativel[];
    const filtrados = lista.filter((p) =>
      veiculoCompativelRede(tipoNecessario, [p.tipo_veiculo || ""]),
    );

    return { sucesso: true, prestadores: filtrados };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao buscar prestadores compatíveis:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 3. Registrar Visualização (App Motorista → Rede)
// ============================================================
export async function registrarVisualizacao(
  oportunidadeId: string,
  prestadorId: string
): Promise<{ sucesso: boolean; erro?: string }> {
  try {
    const { error } = await supabase.from("rede_visualizacoes").upsert(
      [{
        oportunidade_id: oportunidadeId,
        prestador_id: prestadorId,
        status: "visualizada",
        visualizado_em: new Date().toISOString(),
      }],
      { onConflict: "oportunidade_id, prestador_id", ignoreDuplicates: false }
    );

    if (error) throw error;

    // Atualizar status da oportunidade
    await supabase
      .from("rede_oportunidades")
      .update({ status: "visualizada" })
      .eq("id", oportunidadeId)
      .eq("status", "publicada");

    return { sucesso: true };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao registrar visualização:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 4. Demonstrar Interesse
// ============================================================
export async function demonstrarInteresse(
  oportunidadeId: string,
  prestadorId: string
): Promise<{ sucesso: boolean; erro?: string }> {
  try {
    const { error } = await supabase.from("rede_visualizacoes").upsert(
      [{
        oportunidade_id: oportunidadeId,
        prestador_id: prestadorId,
        status: "interessada",
        visualizado_em: new Date().toISOString(),
      }],
      { onConflict: "oportunidade_id, prestador_id", ignoreDuplicates: false }
    );

    if (error) throw error;

    return { sucesso: true };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao registrar interesse:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 5. Aceitar Oportunidade (ponto único de aceite)
// ============================================================
export async function aceitarOportunidade(
  oportunidadeId: string,
  prestadorId: string
): Promise<{
  sucesso: boolean;
  os_id?: string;
  erro?: string;
}> {
  try {
    // Chamar a RPC do banco para garantir atomicidade
    const { data, error } = await supabase
      .rpc("f_aceitar_oportunidade_rede", {
        p_oportunidade_id: oportunidadeId,
        p_prestador_id: prestadorId,
      });

    if (error) throw error;

    if (!data.sucesso) {
      return { sucesso: false, erro: data.erro };
    }

    const osId = data.os_id;
    const prestadorNome = data.prestador_nome || "";

    // Sincronizar com Escala (cria/atualiza alocação)
    try {
      const { data: osData } = await supabase
        .from("ordens_servico")
        .select("*")
        .eq("id", osId)
        .single();

      if (osData) {
        await sincronizarComEscala({
          ...osData,
          id: osData.id,
          prestador_id: prestadorId,
          status: osData.status || "agendada",
        });
      }
    } catch (syncErr: any) {
      console.warn("[RedePrestadores] Escala sync warning:", syncErr.message);
    }

    // Gerar link de rastreio
    try {
      await gerarLinkRastreio(osId);
    } catch {
      // Não crítico
    }

    return {
      sucesso: true,
      os_id: osId,
    };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao aceitar oportunidade:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 6. Cancelar Oportunidade
// ============================================================
export async function cancelarOportunidade(
  oportunidadeId: string
): Promise<{ sucesso: boolean; erro?: string }> {
  try {
    const { data: op } = await supabase
      .from("rede_oportunidades")
      .select("os_id, status")
      .eq("id", oportunidadeId)
      .single();

    if (!op) return { sucesso: false, erro: "Oportunidade não encontrada" };

    if (op.status === "aceita") {
      return { sucesso: false, erro: "Oportunidade já aceita não pode ser cancelada" };
    }

    await supabase
      .from("rede_oportunidades")
      .update({ status: "cancelada" })
      .eq("id", oportunidadeId);

    await supabase.from("os_historico").insert([{
      os_id: op.os_id,
      acao: "Oportunidade da Rede cancelada",
      usuario: "Sistema Rede",
    }]);

    return { sucesso: true };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao cancelar oportunidade:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 7. Listar Oportunidades (TMS)
// ============================================================
export async function listarOportunidades(
  filtros: {
    status?: RedeOportunidadeStatus | RedeOportunidadeStatus[];
    os_id?: string;
    prestador_id?: string;
  } = {}
): Promise<{ sucesso: boolean; oportunidades?: RedeOportunidade[]; erro?: string }> {
  try {
    let query = supabase
      .from("rede_oportunidades")
      .select(`
        *,
        ordens_servico:os_id (
          numero,
          cliente,
          status,
          tipo_operacao,
          data_programada
        )
      `)
      .order("created_at", { ascending: false });

    if (filtros.status) {
      const statuses = Array.isArray(filtros.status) ? filtros.status : [filtros.status];
      query = query.in("status", statuses);
    }
    if (filtros.os_id) {
      query = query.eq("os_id", filtros.os_id);
    }

    const { data, error } = await query;

    if (error) throw error;
    return { sucesso: true, oportunidades: data || [] };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao listar oportunidades:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 8. Listar Oportunidades para Prestador (App Motorista)
// ============================================================
export async function listarOportunidadesParaPrestador(
  prestadorId: string
): Promise<{
  sucesso: boolean;
  oportunidades?: (RedeOportunidade & { os?: Record<string, any> })[];
  erro?: string;
}> {
  try {
    // Buscar dados do prestador para filtrar (inclui status/liberado_app para gate)
    const { data: prestador } = await supabase
      .from("prestadores")
      .select("status, liberado_app, regiao_principal, regioes_secundarias, aceita_refrigerada, veiculo_tipo, veiculos")
      .eq("id", prestadorId)
      .single();

    if (!prestador) {
      return { sucesso: false, erro: "Prestador não encontrado" };
    }

    // AG-07J.14.2 — GATE DE ELEGIBILIDADE OPERACIONAL NA LISTAGEM
    // Reusa a função pura homologada (sem duplicar lógica).
    // O aceite/backend continua sendo a autoridade final.
    const { prestadorOperacionalmenteElegivelDados } = await import(
      "@/services/escala/eligibilidadeOperacionalService"
    );
    const gateBase = prestadorOperacionalmenteElegivelDados({
      status: prestador.status,
      liberado_app: prestador.liberado_app,
    });
    if (!gateBase.elegivel) {
      return { sucesso: true, oportunidades: [] };
    }

    // Gate documental best-effort (fail-open se schema indisponível).
    const { verificarElegibilidadeDocumental } = await import(
      "@/services/escala/eligibilidadeOperacionalService"
    );
    const gateDoc = await verificarElegibilidadeDocumental(prestadorId);
    if (!gateDoc.elegivel) {
      return { sucesso: true, oportunidades: [] };
    }

    // Buscar oportunidades publicadas com dados da OS
    const { data, error } = await supabase
      .from("rede_oportunidades")
      .select(`
        id,
        os_id,
        status,
        valor_prestador,
        veiculo_necessario,
        regiao,
        prazo_expiracao,
        created_at,
        ordens_servico:os_id (
          numero,
          tipo_operacao,
          data_programada,
          carga_tipo,
          peso,
          volumes,
          enderecos
        )
      `)
      .eq("status", "publicada")
      .gte("prazo_expiracao", new Date().toISOString())
      .order("created_at", { ascending: false });

    if (error) throw error;

    // Filtrar por compatibilidade no frontend (além do filtro do banco)
    const oportunidadesFiltradas = (data || []).filter((op: any) => {
      const veiculo = op.veiculo_necessario || {};

      // Verificar região
      if (op.regiao && prestador.regiao_principal) {
        const regiaoOp = op.regiao.toLowerCase();
        const regiaoPrest = prestador.regiao_principal.toLowerCase();
        const regioesSec = (prestador.regioes_secundarias || []) as string[];

        if (!regiaoPrest.includes(regiaoOp) &&
            !regioesSec.some((r: string) => r.toLowerCase().includes(regiaoOp))) {
          return false;
        }
      }

      // Verificar refrigerado
      if (veiculo.termica === "refrigerado" && !prestador.aceita_refrigerada) {
        return false;
      }

      // ETAPA-2: compatibilidade RIGOROSA por tipo de veículo.
      // OS de moto aparece APENAS para prestadores com moto, e assim por diante.
      // Prestador sem veículo declarado não recebe a oportunidade.
      const tiposPrestador = tiposVeiculoDoPrestador(prestador);
      if (!veiculoCompativelRede(veiculo.tipo, tiposPrestador)) return false;

      return true;
    });

    return { sucesso: true, oportunidades: oportunidadesFiltradas };
  } catch (err: any) {
    console.error("[RedePrestadores] Erro ao listar para prestador:", err);
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 9. Obter Oportunidade por ID
// ============================================================
export async function obterOportunidade(
  oportunidadeId: string
): Promise<{ sucesso: boolean; oportunidade?: RedeOportunidade; erro?: string }> {
  try {
    const { data, error } = await supabase
      .from("rede_oportunidades")
      .select("*")
      .eq("id", oportunidadeId)
      .single();

    if (error) throw error;
    return { sucesso: true, oportunidade: data };
  } catch (err: any) {
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// 10. Verificar Status da Oportunidade para uma OS
// ============================================================
export async function obterOportunidadePorOS(
  osId: string
): Promise<{ sucesso: boolean; oportunidade?: RedeOportunidade; erro?: string }> {
  try {
    const { data, error } = await supabase
      .from("rede_oportunidades")
      .select("*")
      .eq("os_id", osId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;
    return { sucesso: true, oportunidade: data || undefined };
  } catch (err: any) {
    return { sucesso: false, erro: err.message };
  }
}

// ============================================================
// Helpers de UI — Mapa de status para exibição
// ============================================================
export const REDE_STATUS_INFO: Record<RedeOportunidadeStatus, { label: string; twClass: string }> = {
  publicada: { label: "Na Rede", twClass: "bg-blue-500 text-white" },
  visualizada: { label: "Visualizada", twClass: "bg-indigo-500 text-white" },
  interessada: { label: "Interessados", twClass: "bg-purple-500 text-white" },
  aceita: { label: "Aceita", twClass: "bg-green-600 text-white" },
  expirada: { label: "Expirada", twClass: "bg-slate-400 text-white" },
  cancelada: { label: "Cancelada", twClass: "bg-red-400 text-white" },
};

export function obterStatusRedeInfo(status: string) {
  return REDE_STATUS_INFO[status as RedeOportunidadeStatus] || {
    label: status,
    twClass: "bg-slate-400 text-white",
  };
}
