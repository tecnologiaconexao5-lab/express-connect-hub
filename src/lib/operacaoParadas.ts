import { normalizarTimestampOperacao } from "@/lib/operacaoTempo";

export type StatusParadaChave =
  | "entregue"
  | "concluida"
  | "chegou"
  | "devolvida"
  | "ocorrencia"
  | "em_rota"
  | "pendente";

function normalizarTexto(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export interface ParadaLike {
  id?: string | null;
  sequencia?: number | string | null;
  tipo?: string | null;
  status?: string | null;
  endereco?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  uf?: string | null;
  cep?: string | null;
  destinatario?: string | null;
  cliente_nome?: string | null;
  data_hora?: string | null;
  data_entrega?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
}

export function normalizarStatusParadaChave(status: unknown): StatusParadaChave {
  const s = normalizarTexto(status);
  if (/devolu|recus|reversa|nao entreg|not delivered/.test(s)) return "devolvida";
  if (/ocorr|falha|problema|insucesso/.test(s)) return "ocorrencia";
  if (/entreg|deliver|baixa/.test(s)) return "entregue";
  if (/complet|conclu|finaliz|realiz/.test(s)) return "concluida";
  if (/chegou|cheguei|no local|arrived/.test(s)) return "chegou";
  if (/em rota|operacao|carregando|saiu/.test(s)) return "em_rota";
  return "pendente";
}

export function rotuloStatusParada(status: unknown): string {
  const s = normalizarTexto(status);
  if (/ressalva/.test(s)) return "Entregue com ressalva";
  switch (normalizarStatusParadaChave(status)) {
    case "entregue":
      return "Entregue";
    case "concluida":
      return "Concluída";
    case "chegou":
      return "Chegou";
    case "devolvida":
      return "Devolvida";
    case "ocorrencia":
      return "Ocorrência";
    case "em_rota":
      return "Em rota";
    default:
      return "Pendente";
  }
}

export function ehParadaColeta(p: ParadaLike): boolean {
  const tipo = normalizarTexto(p.tipo || p.metadata?.tipo_parada);
  if (/coleta|retirada|origem/.test(tipo)) return true;
  const nome = normalizarTexto(`${p.destinatario || ""} ${p.cliente_nome || ""}`);
  return /origem do cliente|ponto de carregamento|^origem/.test(nome);
}

/** Coleta/Origem sempre primeiro; entregas em ordem de rota (sequência). */
export function ordenarParadasOperacao<T extends ParadaLike>(paradas: T[]): T[] {
  return paradas
    .map((p, idx) => ({ p, idx }))
    .sort((a, b) => {
      const ca = ehParadaColeta(a.p) ? 0 : 1;
      const cb = ehParadaColeta(b.p) ? 0 : 1;
      if (ca !== cb) return ca - cb;
      const sa = Number(a.p.sequencia) || 0;
      const sb = Number(b.p.sequencia) || 0;
      if (sa !== sb) return sa - sb;
      const da = normalizarTimestampOperacao(a.p.created_at) || "";
      const db = normalizarTimestampOperacao(b.p.created_at) || "";
      if (da !== db) return da.localeCompare(db);
      return a.idx - b.idx;
    })
    .map((x) => x.p);
}

/** Endereço da parada sem concatenar novamente campos já presentes no texto base. */
export function montarEnderecoParada(p: ParadaLike): string {
  const base = String(p.endereco || p.logradouro || "").trim();
  const cep = String(p.cep || "").trim();
  if (!base) {
    const cidadeUf = p.cidade ? `${p.cidade}${p.uf ? `/${p.uf}` : ""}` : p.uf || "";
    const partes = [p.logradouro, p.numero, p.bairro, cidadeUf, cep]
      .map((v) => String(v || "").trim())
      .filter(Boolean);
    return partes.length > 0 ? partes.join(", ") : "Endereço não informado";
  }
  const baseNorm = normalizarTexto(base);
  const tokensBase = new Set(baseNorm.split(" ").filter(Boolean));
  const extras: string[] = [];
  for (const valor of [p.numero, p.bairro, p.cidade]) {
    const txt = String(valor || "").trim();
    if (!txt) continue;
    if (!baseNorm.includes(normalizarTexto(txt))) extras.push(txt);
  }
  const uf = String(p.uf || "").trim();
  if (uf && !tokensBase.has(normalizarTexto(uf))) extras.push(uf);
  if (cep && !baseNorm.includes(normalizarTexto(cep))) extras.push(cep);
  return extras.length > 0 ? `${base}, ${extras.join(", ")}` : base;
}

export interface PodVinculoParada {
  id?: string | null;
  parada_id?: string | null;
  stop_id?: string | null;
  data_hora_entrega?: string | null;
  created_at?: string | null;
}

/**
 * Vincula cada POD à parada SOMENTE por chave real:
 * `pod.parada_id === parada.id` ou `pod.stop_id === parada.id`.
 * Nunca usa índice de array nem sequência ambígua.
 */
export function vincularPodsPorParada<
  T extends Pick<ParadaLike, "id" | "data_hora" | "data_entrega">,
  P extends PodVinculoParada,
>(paradas: T[], pods: P[]): Map<string, P> {
  const ids = new Set(paradas.map((p) => String(p.id || "").trim()).filter(Boolean));
  const porId = new Map(paradas.map((p) => [String(p.id || "").trim(), p]));
  const mapa = new Map<string, P>();
  const timestampPod = (pod: P, parada: T): string => {
    const corrigido = normalizarTimestampOperacao(pod.data_hora_entrega, [
      parada.data_hora,
      parada.data_entrega,
    ]);
    return corrigido || String(pod.created_at || "");
  };
  for (const pod of pods) {
    const paradaIdPod = String(pod.parada_id || "").trim();
    const stopId = String(pod.stop_id || "").trim();
    const paradaId = ids.has(paradaIdPod)
      ? paradaIdPod
      : ids.has(stopId)
        ? stopId
        : "";
    if (!paradaId) continue;
    const parada = porId.get(paradaId);
    if (!parada) continue;
    const atual = mapa.get(paradaId);
    if (!atual) {
      mapa.set(paradaId, pod);
      continue;
    }
    const tsNovo = timestampPod(pod, parada);
    const tsAtual = timestampPod(atual, parada);
    if (tsNovo >= tsAtual) mapa.set(paradaId, pod);
  }
  return mapa;
}

export function podTemRegistroRaio(pod: {
  fora_geofence?: boolean;
  distancia_parada_metros?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  data_hora_entrega?: string | null;
} | null | undefined): boolean {
  if (!pod) return false;
  return Boolean(
    pod.fora_geofence ||
      pod.distancia_parada_metros != null ||
      pod.latitude != null ||
      pod.longitude != null ||
      pod.data_hora_entrega,
  );
}
