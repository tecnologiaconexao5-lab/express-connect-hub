// ============================================================================
// roteirizadorInteligenteService.ts
//
// Motor de sugestão de veículos e rotas do Roteirizador Conexão:
//   - geocoding em camadas (cache localStorage/memória -> ViaCEP -> Mapbox -> Nominatim)
//   - agrupamento por corredor logístico (não mistura extremos opostos)
//   - sugestão de modal/veículo configurável (máx. paradas, km máx., peso/cubagem)
//   - distância/tempo com malha real (Mapbox/OSRM) e fallback Haversine calibrado
//   - o pedágio nunca é inventado: fica 0 (editável pelo operador)
// ============================================================================
import type {
  AlertaRoteirizacao,
  PedidoRoteirizacao,
  TipoVeiculo,
  VeiculoRoteirizacao,
} from "@/types/roteirizacao";
import {
  calcularCubagemPedido,
  identificarMacroRegiao,
  obterCentroideAproximado,
} from "@/services/roteirizacaoService";
import {
  calcularDistanciaHaversine,
  calcularDistanciaTempoRota,
  temCoordenadaValida,
} from "@/services/roteirizacaoMapbox";
import { getMapboxToken } from "@/lib/mapboxToken";

export type ModalRoteirizador =
  | "Motoboy"
  | "Fiorino"
  | "Fiorino Refrig."
  | "HR"
  | "VUC"
  | "Truck";

export interface CapacidadeModal {
  modal: ModalRoteirizador;
  tipoVeiculo: TipoVeiculo;
  pesoKg: number;
  cubagemM3: number;
  refrigerado?: boolean;
}

export const CATALOGO_MODAIS: CapacidadeModal[] = [
  { modal: "Motoboy", tipoVeiculo: "Moto", pesoKg: 20, cubagemM3: 0.09 },
  { modal: "Fiorino", tipoVeiculo: "Fiorino", pesoKg: 500, cubagemM3: 2.5 },
  { modal: "Fiorino Refrig.", tipoVeiculo: "Fiorino", pesoKg: 500, cubagemM3: 2.5, refrigerado: true },
  { modal: "HR", tipoVeiculo: "HR_Bongo", pesoKg: 1500, cubagemM3: 9 },
  { modal: "VUC", tipoVeiculo: "Van_VUC", pesoKg: 1200, cubagemM3: 6 },
  { modal: "Truck", tipoVeiculo: "Caminhao_Truck", pesoKg: 12000, cubagemM3: 55 },
];

export interface OrigemInteligente {
  rotulo?: string;
  cep?: string;
  endereco?: string;
  cidade?: string;
  uf?: string;
  latitude?: number;
  longitude?: number;
}

export interface RegrasSugestaoVeiculos {
  /** Máximo de paradas por veículo (ex.: 6, 8, 12). */
  maxParadasPorVeiculo?: number;
  /** KM máximo estimado por rota (ex.: 100, 150). */
  kmMaxPorRota?: number;
  usarRetorno?: boolean;
  /** Quando true respeita *ROTA 1* / *ROTA 2* colados no texto. */
  preservarRotasTexto?: boolean;
  origem?: OrigemInteligente | null;
  modaisPermitidos?: ModalRoteirizador[];
}

export interface RotaSugerida {
  id: string;
  nome: string;
  corredor: string;
  veiculo: VeiculoRoteirizacao;
  pedidos: PedidoRoteirizacao[];
  alertas: AlertaRoteirizacao[];
  modalSugerido: ModalRoteirizador;
  distanciaKm: number;
  tempoMin: number;
  origemCalculo: string;
  kmEstimado: boolean;
  /** 0 por padrão — nunca inventamos valor fictício de pedágio. */
  pedagioEstimado: number;
  pesoKg: number;
  volumes: number;
  cubagemM3: number;
  pesoNaoInformado: boolean;
}

export interface RecomendacaoOperacao {
  totalVeiculos: number;
  rotas: RotaSugerida[];
  resumo: string;
  alertas: string[];
  pesoNaoInformado: boolean;
}

const TORTUOSIDADE_URBANA = 1.28;
const VELOCIDADE_MEDIA_KMH = 28;
const TEMPO_MEDIO_PARADA_MIN = 10;

const MODAIS_ORDENADOS: ModalRoteirizador[] = [
  "Motoboy",
  "Fiorino",
  "VUC",
  "HR",
  "Truck",
  "Fiorino Refrig.",
];

export function capacidadeDoModal(modal: ModalRoteirizador): CapacidadeModal {
  return (
    CATALOGO_MODAIS.find((c) => c.modal === modal) || CATALOGO_MODAIS[1]
  );
}

export function criarVeiculoVirtualParaModal(
  modal: ModalRoteirizador,
  idx: number,
): VeiculoRoteirizacao {
  const cap = capacidadeDoModal(modal);
  return {
    id: `sugerido-${modal.replace(/\W+/g, "-").toLowerCase()}-${idx}`,
    tipoVeiculo: cap.tipoVeiculo,
    placa: "",
    motorista: "A definir (vincular no despacho)",
    prestadorId: "",
    cepBasePrestador: "",
    regiaoBase: "",
    capacidadePesoKg: cap.pesoKg,
    capacidadeCubagemM3: cap.cubagemM3,
    tipoOperacao: cap.refrigerado ? "refrigerado" : "seco",
    disponivel: true,
    contratoOuAvulso: "avulso",
    onlineApp: false,
    rodizioHoje: false,
    diaRodizio: "—",
  };
}

export function modalDaRota(rota: {
  modalSugerido?: ModalRoteirizador;
  veiculo?: VeiculoRoteirizacao;
}): ModalRoteirizador {
  if (rota.modalSugerido) return rota.modalSugerido;
  const tipo = rota.veiculo?.tipoVeiculo;
  const op = rota.veiculo?.tipoOperacao;
  if (tipo === "Moto") return "Motoboy";
  if (tipo === "Fiorino") return op === "refrigerado" ? "Fiorino Refrig." : "Fiorino";
  if (tipo === "HR_Bongo") return "HR";
  if (tipo === "Van_VUC") return "VUC";
  if (tipo === "Caminhao_34" || tipo === "Caminhao_Toco" || tipo === "Caminhao_Truck" || tipo === "Carreta") {
    return "Truck";
  }
  return "Fiorino";
}

function normalizar(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Corredor logístico: evita misturar extremos opostos na mesma rota.
 * Ex.: Centro/Oeste/Alphaville/Brooklin separado de Zona Leste/Mogi das Cruzes.
 */
export function classificarCorredor(pedido: PedidoRoteirizacao): string {
  const cidade = normalizar(pedido.cidade);
  const bairro = normalizar(pedido.bairro);
  const cep = String(pedido.cep || "").replace(/\D/g, "");

  if (
    /mogi das cruzes|suzano|poa|itaquaquecetuba|ferraz de vasconcelos|guararema|biritiba|salesopolis/.test(
      cidade,
    )
  ) {
    return "Zona Leste / Mogi das Cruzes";
  }

  const macro = identificarMacroRegiao(cep, pedido.cidade, pedido.bairro);

  if (macro === "Zona Leste SP") return "Zona Leste / Mogi das Cruzes";

  if (
    macro === "Centro SP" ||
    macro === "Zona Oeste SP" ||
    macro === "Osasco / Barueri / Alphaville" ||
    macro === "Zona Sul SP" ||
    /brooklin|campo belo|itaim|vila olimpia|vila olimpia|morumbi|santo amaro/.test(
      bairro,
    )
  ) {
    return "Centro / Oeste / Alphaville / Brooklin";
  }

  if (macro === "Zona Norte SP" || macro === "Guarulhos") {
    return "Zona Norte / Guarulhos";
  }
  if (macro === "ABC Paulista") return "ABC Paulista";
  return "Outras Regiões";
}

function coordenadaPorCepCidade(
  cep?: string,
  cidade?: string,
  uf?: string,
): { latitude: number; longitude: number } {
  const cidadeNorm = normalizar(cidade);
  if (cidadeNorm && cidadeNorm !== "sao paulo" && cidadeNorm !== "sp") {
    return obterCentroideAproximado(cidade || "", uf, cep);
  }
  const digitos = String(cep || "").replace(/\D/g, "");
  const pref = Number(digitos.slice(0, 2));
  if (Number.isFinite(pref) && pref > 0) {
    if (pref >= 10 && pref <= 15) return { latitude: -23.5505, longitude: -46.6333 };
    if (pref >= 20 && pref <= 29) return { latitude: -23.47, longitude: -46.62 };
    if (pref >= 30 && pref <= 39) return { latitude: -23.54, longitude: -46.47 };
    if (pref >= 40 && pref <= 49) return { latitude: -23.62, longitude: -46.70 };
    if (pref >= 50 && pref <= 59) return { latitude: -23.57, longitude: -46.70 };
    if (pref >= 60 && pref <= 69) return { latitude: -23.50, longitude: -46.85 };
    if (pref >= 70 && pref <= 79) return { latitude: -23.47, longitude: -46.62 };
    if (pref >= 80 && pref <= 89) return { latitude: -23.52, longitude: -46.45 };
    if (pref >= 90 && pref <= 99) return { latitude: -23.68, longitude: -46.62 };
  }
  return obterCentroideAproximado(cidade || "", uf, cep);
}

function coordenadaDoPedido(p: PedidoRoteirizacao): {
  latitude: number;
  longitude: number;
  aproximada: boolean;
} {
  if (temCoordenadaValida(p.latitude, p.longitude)) {
    return {
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
      aproximada: false,
    };
  }
  const aprox = coordenadaPorCepCidade(p.cep, p.cidade, p.estado);
  return { ...aprox, aproximada: true };
}

function coordenadaDaOrigem(
  origem?: OrigemInteligente | null,
): { latitude: number; longitude: number } | null {
  if (!origem) return null;
  if (temCoordenadaValida(origem.latitude, origem.longitude)) {
    return { latitude: Number(origem.latitude), longitude: Number(origem.longitude) };
  }
  if (origem.cep || origem.cidade || origem.endereco) {
    return coordenadaPorCepCidade(origem.cep, origem.cidade, origem.uf);
  }
  return null;
}

function ordenarVizinhoMaisProximo(
  pedidos: PedidoRoteirizacao[],
  origem?: OrigemInteligente | null,
): PedidoRoteirizacao[] {
  if (pedidos.length <= 1) return [...pedidos];
  const restantes = [...pedidos];
  const ordenados: PedidoRoteirizacao[] = [];
  let atual = coordenadaDaOrigem(origem);
  if (!atual) {
    const primeiro = restantes.shift()!;
    ordenados.push(primeiro);
    atual = coordenadaDoPedido(primeiro);
  }
  while (restantes.length > 0) {
    let melhorIdx = 0;
    let melhorDist = Infinity;
    for (let i = 0; i < restantes.length; i++) {
      const c = coordenadaDoPedido(restantes[i]);
      const d = calcularDistanciaHaversine(
        atual.latitude,
        atual.longitude,
        c.latitude,
        c.longitude,
      );
      if (d < melhorDist) {
        melhorDist = d;
        melhorIdx = i;
      }
    }
    const escolhido = restantes.splice(melhorIdx, 1)[0];
    ordenados.push(escolhido);
    atual = coordenadaDoPedido(escolhido);
  }
  return ordenados;
}

function estimarDistanciaRota(
  origem: OrigemInteligente | null | undefined,
  pedidos: PedidoRoteirizacao[],
  usarRetorno: boolean,
): { distanciaKm: number; tempoMin: number } {
  if (pedidos.length === 0) return { distanciaKm: 0, tempoMin: 0 };

  const origemCoord = coordenadaDaOrigem(origem);
  const pontos: Array<{ latitude: number; longitude: number }> = [];
  if (origemCoord) pontos.push(origemCoord);
  for (const p of pedidos) {
    const c = coordenadaDoPedido(p);
    pontos.push({ latitude: c.latitude, longitude: c.longitude });
  }
  if (usarRetorno && origemCoord && pontos.length >= 2) {
    pontos.push({ ...origemCoord });
  }

  let distancia = 0;
  for (let i = 1; i < pontos.length; i++) {
    distancia += calcularDistanciaHaversine(
      pontos[i - 1].latitude,
      pontos[i - 1].longitude,
      pontos[i].latitude,
      pontos[i].longitude,
    );
  }

  let km = distancia > 0.05 ? distancia * TORTUOSIDADE_URBANA : Math.max(4, pedidos.length * 5);
  if (km < 1) km = Math.max(1, pedidos.length * 2);
  const tempoDeslocamento = (km / VELOCIDADE_MEDIA_KMH) * 60;
  const tempoServico = pedidos.length * TEMPO_MEDIO_PARADA_MIN;
  return {
    distanciaKm: Math.round(km * 10) / 10,
    tempoMin: Math.round(tempoDeslocamento + tempoServico),
  };
}

function pesoInformado(pedidos: PedidoRoteirizacao[]): boolean {
  return pedidos.some((p) => !p.pesoEstimado && Number(p.pesoKg) > 0);
}

function escolherModal(
  pedidos: PedidoRoteirizacao[],
  modaisPermitidos?: ModalRoteirizador[],
): { modal: ModalRoteirizador; alerta?: string } {
  const permitidos = (modaisPermitidos && modaisPermitidos.length > 0
    ? modaisPermitidos
    : MODAIS_ORDENADOS
  ).filter((m) => CATALOGO_MODAIS.some((c) => c.modal === m));

  const lista = permitidos.length > 0 ? permitidos : MODAIS_ORDENADOS;
  const pesoTotal = pedidos.reduce((a, p) => a + (Number(p.pesoKg) || 0), 0);
  const cubagemTotal = pedidos.reduce(
    (a, p) => a + (Number(p.cubagemM3) || calcularCubagemPedido(p) || 0),
    0,
  );
  const temRefrigerado = pedidos.some((p) => p.secoOuRefrigerado === "refrigerado");
  const temPeso = pesoInformado(pedidos);

  if (temRefrigerado) {
    const refrig = capacidadeDoModal("Fiorino Refrig.");
    if (
      temPeso &&
      (pesoTotal > refrig.pesoKg || (cubagemTotal > 0 && cubagemTotal > refrig.cubagemM3))
    ) {
      return {
        modal: "Fiorino Refrig.",
        alerta:
          "Carga refrigerada excede a capacidade do Fiorino Refrig. — ajuste o modal/veículo.",
      };
    }
    return { modal: "Fiorino Refrig." };
  }

  if (!temPeso) {
    if (pedidos.length <= 3) return { modal: "Motoboy" };
    if (pedidos.length <= 8) return { modal: "Fiorino" };
    if (pedidos.length <= 12) return { modal: "HR" };
    return { modal: "VUC" };
  }

  const ordenados = [...lista].sort(
    (a, b) => capacidadeDoModal(a).pesoKg - capacidadeDoModal(b).pesoKg,
  );
  for (const modal of ordenados) {
    const cap = capacidadeDoModal(modal);
    const cabePeso = cap.pesoKg >= pesoTotal;
    const cabeCubagem = cubagemTotal <= 0 || cap.cubagemM3 >= cubagemTotal;
    if (cabePeso && cabeCubagem) return { modal };
  }
  return {
    modal: "Truck",
    alerta: "Carga excede a capacidade do maior modal do catálogo (Truck) — avalie dividir a rota.",
  };
}

function montarRotaSugerida(
  pedidos: PedidoRoteirizacao[],
  idx: number,
  opcoes: {
    origem?: OrigemInteligente | null;
    usarRetorno: boolean;
    modaisPermitidos?: ModalRoteirizador[];
    corredor?: string;
  },
): RotaSugerida {
  const ordenados = ordenarVizinhoMaisProximo(pedidos, opcoes.origem);
  const { modal, alerta } = escolherModal(ordenados, opcoes.modaisPermitidos);
  const veiculo = criarVeiculoVirtualParaModal(modal, idx);
  const { distanciaKm, tempoMin } = estimarDistanciaRota(
    opcoes.origem,
    ordenados,
    opcoes.usarRetorno,
  );
  const pesoKg = ordenados.reduce((a, p) => a + (Number(p.pesoKg) || 0), 0);
  const volumes = ordenados.reduce((a, p) => a + (Number(p.quantidadeVolumes) || 0), 0);
  const cubagemM3 = ordenados.reduce(
    (a, p) => a + (Number(p.cubagemM3) || calcularCubagemPedido(p) || 0),
    0,
  );
  const pesoNaoInformado = !pesoInformado(ordenados);
  const corredor =
    opcoes.corredor ||
    Array.from(new Set(ordenados.map((p) => classificarCorredor(p))))
      .slice(0, 2)
      .join(" / ") ||
    "Outras Regiões";

  const alertas: AlertaRoteirizacao[] = [];
  if (alerta) {
    alertas.push({
      tipo: "aviso",
      codigo: "MODAL_ACIMA_CAPACIDADE",
      mensagem: alerta,
    });
  }
  if (pesoNaoInformado) {
    alertas.push({
      tipo: "sugestao",
      codigo: "PESO_NAO_INFORMADO",
      mensagem: "peso não informado; ajuste o modal se a carga for volumosa",
    });
  }
  if (ordenados.some((p) => !temCoordenadaValida(p.latitude, p.longitude))) {
    alertas.push({
      tipo: "aviso",
      codigo: "COORDENADA_APROXIMADA",
      mensagem:
        "Algumas paradas sem coordenada real — km estimado por CEP/cidade (Haversine × 1,28).",
    });
  }

  return {
    id: `rota-sugerida-${idx + 1}`,
    nome: `Rota ${idx + 1}`,
    corredor,
    veiculo,
    pedidos: ordenados,
    alertas,
    modalSugerido: modal,
    distanciaKm,
    tempoMin,
    origemCalculo: "estimativa_local",
    kmEstimado: true,
    pedagioEstimado: 0,
    pesoKg: Math.round(pesoKg * 10) / 10,
    volumes,
    cubagemM3: Math.round(cubagemM3 * 100) / 100,
    pesoNaoInformado,
  };
}

function dividirPorLimites(
  pedidos: PedidoRoteirizacao[],
  maxParadas: number,
  kmMax: number,
  origem: OrigemInteligente | null | undefined,
  usarRetorno: boolean,
): PedidoRoteirizacao[][] {
  const max = Math.max(1, Number(maxParadas) || 8);
  const grupos: PedidoRoteirizacao[][] = [];
  let atual: PedidoRoteirizacao[] = [];

  for (const pedido of pedidos) {
    atual.push(pedido);
    const km = estimarDistanciaRota(origem, atual, usarRetorno).distanciaKm;
    if (atual.length >= max || (atual.length > 1 && km > kmMax)) {
      if (atual.length >= max || km <= kmMax) {
        grupos.push(atual);
        atual = [];
      } else {
        // Excedeu o km máximo: devolve o último para a próxima rota.
        const ultimo = atual.pop()!;
        if (atual.length > 0) grupos.push(atual);
        atual = [ultimo];
      }
    }
  }
  if (atual.length > 0) grupos.push(atual);

  // Se uma rota individual ainda exceder kmMax (ex.: ponto muito distante),
  // dividir ao meio recursivamente mantendo pelo menos 1 parada por rota.
  const finais: PedidoRoteirizacao[][] = [];
  const pilha = [...grupos];
  while (pilha.length > 0) {
    const g = pilha.shift()!;
    if (g.length <= 1) {
      finais.push(g);
      continue;
    }
    const km = estimarDistanciaRota(origem, g, usarRetorno).distanciaKm;
    if (km > kmMax) {
      const meio = Math.ceil(g.length / 2);
      pilha.unshift(g.slice(meio), g.slice(0, meio));
    } else {
      finais.push(g);
    }
  }
  return finais;
}

/**
 * Motor síncrono de sugestão (não faz rede). Usa coordenadas reais quando
 * presentes e aproxima por CEP/cidade quando ausentes, marcando tudo como
 * estimado. O operador pode aplicar em 1 clique e ajustar manualmente.
 */
export function sugerirVeiculosERotas(
  pedidosEntrada: PedidoRoteirizacao[],
  opcoes: RegrasSugestaoVeiculos = {},
): RecomendacaoOperacao {
  const alertas: string[] = [];
  const pedidos = (pedidosEntrada || []).filter((p) =>
    Boolean(
      p.cep ||
        p.endereco ||
        p.enderecoCompleto ||
        p.bairro ||
        p.cidade ||
        temCoordenadaValida(p.latitude, p.longitude),
    ),
  );
  if (pedidos.length === 0) {
    return {
      totalVeiculos: 0,
      rotas: [],
      resumo: "Nenhuma parada válida para sugerir rotas.",
      alertas: ["Nenhuma parada válida para sugerir rotas."],
      pesoNaoInformado: false,
    };
  }

  const maxParadas = Math.max(1, Number(opcoes.maxParadasPorVeiculo) || 8);
  const kmMax = Math.max(10, Number(opcoes.kmMaxPorRota) || 150);
  const usarRetorno = Boolean(opcoes.usarRetorno);
  const origem = opcoes.origem || null;

  // Agrupa por rota colada (se preservar) ou por corredor logístico.
  const grupos = new Map<string, PedidoRoteirizacao[]>();
  for (const pedido of pedidos) {
    const chave =
      opcoes.preservarRotasTexto && pedido.rotaTexto
        ? `ROTA::${pedido.rotaTexto}`
        : `CORREDOR::${classificarCorredor(pedido)}`;
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave)!.push(pedido);
  }

  const rotas: RotaSugerida[] = [];
  for (const [chave, listaGrupo] of grupos.entries()) {
    const corredor = chave.startsWith("CORREDOR::")
      ? chave.slice("CORREDOR::".length)
      : undefined;
    const ordenado = ordenarVizinhoMaisProximo(listaGrupo, origem);
    const partes = dividirPorLimites(ordenado, maxParadas, kmMax, origem, usarRetorno);
    for (const parte of partes) {
      if (parte.length === 0) continue;
      rotas.push(
        montarRotaSugerida(parte, rotas.length, {
          origem,
          usarRetorno,
          modaisPermitidos: opcoes.modaisPermitidos,
          corredor,
        }),
      );
    }
  }

  const pesoNaoInformado = rotas.some((r) => r.pesoNaoInformado);
  if (pesoNaoInformado) {
    alertas.push("peso não informado; ajuste o modal se a carga for volumosa");
  }
  if (rotas.some((r) => r.kmEstimado)) {
    alertas.push(
      "Distâncias estimadas (Haversine × 1,28). O cálculo rodoviário real (Mapbox/OSRM) é aplicado em segundo plano quando houver coordenadas.",
    );
  }
  for (const r of rotas) {
    for (const a of r.alertas) {
      if (a.codigo === "MODAL_ACIMA_CAPACIDADE") alertas.push(a.mensagem);
    }
  }

  const partesResumo = rotas.map(
    (r) =>
      `${r.nome} (${r.pedidos.length} parada${r.pedidos.length === 1 ? "" : "s"}, ~${Math.round(
        r.distanciaKm,
      )} km)`,
  );
  const resumo =
    rotas.length > 0
      ? `Sugestão: ${rotas.length} veículo${rotas.length === 1 ? "" : "s"} — ${partesResumo.join(
          " + ",
        )}`
      : "Nenhuma rota sugerida.";

  return {
    totalVeiculos: rotas.length,
    rotas,
    resumo,
    alertas: Array.from(new Set(alertas)),
    pesoNaoInformado,
  };
}

/**
 * Cálculo rodoviário real (Mapbox Directions -> OSRM) em segundo plano.
 * Rotas sem coordenadas reais suficientes mantêm a estimativa marcada.
 */
export async function calcularDistanciasReaisRotas(
  rotas: RotaSugerida[],
  origem?: OrigemInteligente | null,
  opcoes?: { comRetorno?: boolean; onProgress?: (feito: number, total: number) => void },
): Promise<RotaSugerida[]> {
  const resultado: RotaSugerida[] = [];
  const origemValida = Boolean(
    origem && temCoordenadaValida(origem.latitude, origem.longitude),
  );
  const origemCoords = origemValida
    ? { lat: Number(origem!.latitude), lng: Number(origem!.longitude) }
    : undefined;

  for (let i = 0; i < rotas.length; i++) {
    const rota = rotas[i];
    const validos = rota.pedidos.filter((p) =>
      temCoordenadaValida(p.latitude, p.longitude),
    ).length;
    const pontosSuficientes = validos + (origemCoords ? 1 : 0) >= 2;

    if (!pontosSuficientes) {
      resultado.push(rota);
      opcoes?.onProgress?.(i + 1, rotas.length);
      continue;
    }
    try {
      const calc = await calcularDistanciaTempoRota(
        rota.pedidos.map((p) => ({
          latitude: p.latitude,
          longitude: p.longitude,
        })),
        origemCoords,
        { comRetorno: Boolean(opcoes?.comRetorno) },
      );
      resultado.push({
        ...rota,
        distanciaKm: calc.distanciaTotalKm,
        tempoMin: calc.tempoTotalMinutos,
        origemCalculo: calc.origemCalculo,
        kmEstimado: calc.origemCalculo === "estimativa_local",
        alertas: [
          ...rota.alertas,
          ...calc.alertas
            .filter((a) => !rota.alertas.some((x) => x.mensagem === a))
            .map((mensagem) => ({
              tipo: "sugestao" as const,
              codigo: "CALCULO_ROTA",
              mensagem,
            })),
        ],
      });
    } catch {
      resultado.push(rota);
    }
    opcoes?.onProgress?.(i + 1, rotas.length);
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return resultado;
}

// ---------------------------------------------------------------------------
// Geocoding em camadas com cache (localStorage + memória) e rate limit Nominatim
// ---------------------------------------------------------------------------
const CACHE_GEOCODE_KEY = "tms_roteirizador_geocode_cache_v1";

interface CacheGeocodeItem {
  latitude: number;
  longitude: number;
}

let cacheMemoria: Record<string, CacheGeocodeItem> | null = null;
let ultimaChamadaNominatim = 0;

function lerCacheGeocode(): Record<string, CacheGeocodeItem> {
  if (cacheMemoria) return cacheMemoria;
  try {
    if (typeof localStorage !== "undefined") {
      const bruto = localStorage.getItem(CACHE_GEOCODE_KEY);
      if (bruto) {
        const parsed = JSON.parse(bruto);
        if (parsed && typeof parsed === "object") {
          cacheMemoria = parsed as Record<string, CacheGeocodeItem>;
          return cacheMemoria;
        }
      }
    }
  } catch {
    // localStorage indisponível — segue no cache de memória
  }
  cacheMemoria = {};
  return cacheMemoria;
}

function gravarCacheGeocode(chave: string, item: CacheGeocodeItem): void {
  const cache = lerCacheGeocode();
  cache[chave] = item;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(CACHE_GEOCODE_KEY, JSON.stringify(cache));
    }
  } catch {
    // silencioso
  }
}

export function limparCacheGeocodeRoteirizador(): void {
  cacheMemoria = {};
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(CACHE_GEOCODE_KEY);
    }
  } catch {
    // silencioso
  }
}

function chaveCacheGeocode(consulta: string): string {
  return normalizar(consulta).replace(/\s+/g, " ");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonComTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 8000,
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, { ...init, signal: controller.signal });
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface EnderecoViaCep {
  logradouro: string;
  bairro: string;
  localidade: string;
  uf: string;
  cep: string;
}

export async function consultarViaCepRoteirizador(
  cep: string,
): Promise<EnderecoViaCep | null> {
  const digitos = String(cep || "").replace(/\D/g, "");
  if (digitos.length !== 8) return null;
  const dados = (await fetchJsonComTimeout(
    `https://viacep.com.br/ws/${digitos}/json/`,
    { headers: { Accept: "application/json" } },
    5000,
  )) as Record<string, unknown> | null;
  if (!dados || dados.erro) return null;
  return {
    logradouro: String(dados.logradouro || ""),
    bairro: String(dados.bairro || dados.complemento || dados.unidade || ""),
    localidade: String(dados.localidade || ""),
    uf: String(dados.uf || ""),
    cep: String(dados.cep || ""),
  };
}

export interface ResultadoGeocodeCamadas {
  latitude: number;
  longitude: number;
  fonte: "cache" | "mapbox" | "nominatim";
}

/**
 * Geocoding em camadas:
 *   1) cache (memória + localStorage)
 *   2) Mapbox Geocoding (token configurado)
 *   3) Nominatim (OpenStreetMap) com rate limit de ~1,1s entre chamadas
 */
export async function geocodificarEnderecoEmCamadas(
  consulta: string,
): Promise<ResultadoGeocodeCamadas | null> {
  const query = String(consulta || "").trim();
  if (!query) return null;

  const chave = chaveCacheGeocode(query);
  const cache = lerCacheGeocode();
  if (cache[chave]) {
    return { ...cache[chave], fonte: "cache" };
  }

  const token = getMapboxToken();
  if (token) {
    const dados = (await fetchJsonComTimeout(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(
        query,
      )}.json?access_token=${token}&country=br&limit=1&language=pt&proximity=-46.6333,-23.5505`,
      {},
      8000,
    )) as { features?: Array<{ center?: number[] }> } | null;
    const centro = dados?.features?.[0]?.center;
    if (Array.isArray(centro) && centro.length === 2) {
      const latitude = Number(centro[1]);
      const longitude = Number(centro[0]);
      if (temCoordenadaValida(latitude, longitude)) {
        gravarCacheGeocode(chave, { latitude, longitude });
        return { latitude, longitude, fonte: "mapbox" };
      }
    }
  }

  const agora = Date.now();
  const espera = Math.max(0, 1100 - (agora - ultimaChamadaNominatim));
  if (espera > 0) await sleep(espera);
  ultimaChamadaNominatim = Date.now();

  const dados = await fetchJsonComTimeout(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=br&q=${encodeURIComponent(
      query,
    )}`,
    { headers: { Accept: "application/json" } },
    8000,
  );
  const lista = Array.isArray(dados) ? dados : [];
  const item = lista[0] as { lat?: string; lon?: string } | undefined;
  if (item?.lat && item?.lon) {
    const latitude = Number(item.lat);
    const longitude = Number(item.lon);
    if (temCoordenadaValida(latitude, longitude)) {
      gravarCacheGeocode(chave, { latitude, longitude });
      return { latitude, longitude, fonte: "nominatim" };
    }
  }
  return null;
}

export interface ResultadoGeocodeLote {
  pedidos: PedidoRoteirizacao[];
  geocodificados: number;
  semCoordenada: string[];
}

/**
 * Geocodifica um lote sequencialmente, respeitando cache/rate limit.
 * Nunca trava o lote: paradas sem coordenada ficam sinalizadas
 * (`geocodificacaoFalhou=true`) para ajuste manual/CEP.
 */
export async function geocodificarPedidosLote(
  pedidos: PedidoRoteirizacao[],
  opcoes?: {
    onProgress?: (feito: number, total: number) => void;
    limiteTentativas?: number;
  },
): Promise<ResultadoGeocodeLote> {
  const limite = Math.max(1, Number(opcoes?.limiteTentativas) || 60);
  const atualizados: PedidoRoteirizacao[] = [];
  const semCoordenada: string[] = [];
  let geocodificados = 0;
  let tentativas = 0;

  for (let i = 0; i < pedidos.length; i++) {
    const original = pedidos[i];
    if (temCoordenadaValida(original.latitude, original.longitude)) {
      atualizados.push({ ...original, geocodificacaoFalhou: false });
      opcoes?.onProgress?.(i + 1, pedidos.length);
      continue;
    }

    const rotulo =
      original.destinatario || original.numeroPedido || original.id || `Parada ${i + 1}`;

    if (tentativas >= limite) {
      atualizados.push({ ...original, geocodificacaoFalhou: true });
      semCoordenada.push(rotulo);
      opcoes?.onProgress?.(i + 1, pedidos.length);
      continue;
    }
    tentativas++;

    let pedido = { ...original };
    const cepDigitos = String(pedido.cep || "").replace(/\D/g, "");
    if (
      cepDigitos.length === 8 &&
      (!pedido.endereco || !pedido.bairro || !pedido.cidade)
    ) {
      const viaCep = await consultarViaCepRoteirizador(cepDigitos);
      if (viaCep) {
        pedido = {
          ...pedido,
          endereco: pedido.endereco || viaCep.logradouro,
          bairro: pedido.bairro || viaCep.bairro,
          cidade: pedido.cidade || viaCep.localidade,
          estado: pedido.estado || viaCep.uf,
        };
      }
    }

    const consulta = [
      pedido.endereco || pedido.enderecoCompleto,
      pedido.numero,
      pedido.bairro,
      pedido.cidade,
      pedido.estado,
      pedido.cep,
      "Brasil",
    ]
      .filter(Boolean)
      .join(", ");

    const coord = consulta
      ? await geocodificarEnderecoEmCamadas(consulta)
      : null;
    if (coord) {
      pedido = {
        ...pedido,
        latitude: coord.latitude,
        longitude: coord.longitude,
        geocodificacaoFalhou: false,
      };
      geocodificados++;
    } else {
      pedido = { ...pedido, geocodificacaoFalhou: true };
      semCoordenada.push(rotulo);
    }
    atualizados.push(pedido);
    opcoes?.onProgress?.(i + 1, pedidos.length);
  }

  return { pedidos: atualizados, geocodificados, semCoordenada };
}
