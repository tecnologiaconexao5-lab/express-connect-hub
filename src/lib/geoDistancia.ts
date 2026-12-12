import type { OSEndereco, OrdemServico } from "@/components/operacao/osTypes";
import { geocodificarEndereco } from "@/services/maps/mapboxAutocomplete";
import { montarTextoLivreEndereco } from "@/services/maps/distanceService";

/** Fator viário aplicado sobre a distância em linha reta (haversine). */
export const FATOR_VIARIO_KM = 1.35;

export interface Coordenada {
  lat: number;
  lng: number;
}

/** Retorna uma coordenada válida (finita e diferente de 0,0) ou null. */
export function normalizarCoordenada(
  lat?: number | string | null,
  lng?: number | string | null,
): Coordenada | null {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return null;
  if (nLat === 0 && nLng === 0) return null;
  if (Math.abs(nLat) > 90 || Math.abs(nLng) > 180) return null;
  return { lat: nLat, lng: nLng };
}

/** Distância em linha reta (km) entre duas coordenadas. */
export function haversineKm(a: Coordenada, b: Coordenada): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Distância viária estimada: haversine × fator viário (1.35).
 * Arredondada a 2 casas para uso interno.
 */
export function estimarDistanciaViariaKm(a: Coordenada, b: Coordenada): number {
  return Math.round(haversineKm(a, b) * FATOR_VIARIO_KM * 100) / 100;
}

/** Fator urbano de tempo (min/km) e piso mínimo de tempo estimado. */
export const MINUTOS_POR_KM_URBANO = 2.8;
export const TEMPO_MINIMO_MINUTOS = 10;

/** Tempo estimado (min) a partir da distância: ~2,8 min/km, mínimo 10 min. */
export function estimarTempoMinutos(km?: number | null): number | null {
  const n = Number(km);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.max(TEMPO_MINIMO_MINUTOS, Math.round(n * MINUTOS_POR_KM_URBANO));
}

/**
 * Interpreta o tempo estimado vindo do banco (numérico ou texto legado como
 * "24 min" / "1h 10min"). Retorna minutos válidos ou null.
 */
export function parseTempoEstimadoMin(valor?: string | number | null): number | null {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  if (Number.isFinite(n) && n > 0) return Math.round(n);
  const texto = String(valor).toLowerCase();
  const horas = texto.match(/(\d+)\s*h/);
  const minutos = texto.match(/(\d+)\s*min/);
  let total = 0;
  if (horas) total += Number(horas[1]) * 60;
  if (minutos) total += Number(minutos[1]);
  return total > 0 ? total : null;
}

/** Formata minutos para "~24 min" (ou "—" quando não houver). */
export function formatarTempoEstimado(min?: number | null): string {
  const n = Number(min);
  if (!Number.isFinite(n) || n <= 0) return "—";
  return `~${Math.round(n)} min`;
}

const pontoTemEndereco = (e?: OSEndereco | null): boolean =>
  Boolean(e && (e.endereco || e.logradouro || e.bairro || e.cidade));

const coordsDoEndereco = (e?: OSEndereco | null): Coordenada | null =>
  e ? normalizarCoordenada(e.latitude, e.longitude) : null;

/** Origem e destino (primeiro e último ponto com endereço) da OS. */
export function pontosExtremosOS(os: OrdemServico): {
  origem: OSEndereco | null;
  destino: OSEndereco | null;
} {
  const pontos = (os.enderecos || []).filter(pontoTemEndereco);
  if (pontos.length === 0) return { origem: null, destino: null };
  return {
    origem: pontos[0] || null,
    destino: pontos[pontos.length - 1] || null,
  };
}

/**
 * Distância síncrona: usa `distanciaKm` da OS ou, quando ausente, calcula a
 * partir das coordenadas de coleta/entrega (haversine × 1.35).
 * Retorna null quando não há dados suficientes (precisa de geocodificação).
 */
export function distanciaSincronaOS(os: OrdemServico): number | null {
  const km = Number(os.distanciaKm);
  if (Number.isFinite(km) && km > 0) return km;

  const { origem, destino } = pontosExtremosOS(os);
  const cOrigem = coordsDoEndereco(origem);
  const cDestino = coordsDoEndereco(destino);
  if (cOrigem && cDestino) return estimarDistanciaViariaKm(cOrigem, cDestino);
  return null;
}

/** Resolve a coordenada de um ponto: usa lat/lng existentes ou geocodifica. */
export async function resolverCoordenadaEndereco(
  ponto: OSEndereco,
): Promise<Coordenada | null> {
  const coord = coordsDoEndereco(ponto);
  if (coord) return coord;
  const texto = montarTextoLivreEndereco(ponto);
  if (!texto) return null;
  try {
    const geo = await geocodificarEndereco(texto);
    return geo ? normalizarCoordenada(geo.coordinates.lat, geo.coordinates.lng) : null;
  } catch {
    return null;
  }
}

/**
 * Distância assíncrona com fallback de geocodificação dos endereços.
 * Usada na lista de OS para que nenhuma OS fique sem km exibido.
 */
export async function calcularDistanciaOS(os: OrdemServico): Promise<number | null> {
  const sincrona = distanciaSincronaOS(os);
  if (sincrona != null) return sincrona;

  const { origem, destino } = pontosExtremosOS(os);
  if (!origem || !destino) return null;
  const [cOrigem, cDestino] = await Promise.all([
    resolverCoordenadaEndereco(origem),
    resolverCoordenadaEndereco(destino),
  ]);
  if (!cOrigem || !cDestino) return null;
  return estimarDistanciaViariaKm(cOrigem, cDestino);
}
