/**
 * Classificação, deduplicação e detecção de novidades para ocorrências
 * reportadas pelo App do Motorista (`ocorrencias`, `driver_incidents`,
 * `operation_timeline_events` com type=incident_created e `portal_ocorrencias`).
 *
 * O objetivo é permitir que o TMS receba em tempo real "Problema na parada" e
 * "Insucesso na devolução" sem duplicar toast/badge quando o mesmo fato chega
 * por mais de uma tabela (App grava `ocorrencias` + `driver_incidents`) ou por
 * Realtime + fallback de polling.
 */

export type CategoriaOcorrenciaApp = "problema_parada" | "insucesso_devolucao" | "outro";

export interface OcorrenciaAppLike {
  id?: string | null;
  tipo?: string | null;
  categoria?: string | null;
  titulo?: string | null;
  descricao?: string | null;
  status?: string | null;
  alocacao_id?: string | null;
  os_id?: string | null;
  parada_id?: string | null;
  stop_id?: string | null;
  parada?: string | null;
  prestador_nome?: string | null;
  cliente_nome?: string | null;
  codigo_alocacao?: string | null;
  os_numero?: string | null;
  created_at?: string | null;
  metadata?: Record<string, unknown> | null;
  foto_url?: string | null;
  photo_url?: string | null;
  audio_url?: string | null;
  foto_devolucao_url?: string | null;
  assinatura_url?: string | null;
  evidencias?: unknown;
}

export interface MidiaOcorrenciaItem {
  label: string;
  ref: string;
}

export function normalizarTextoOcorrencia(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function classificarCategoriaOcorrenciaApp(entrada: {
  tipo?: unknown;
  categoria?: unknown;
  titulo?: unknown;
  descricao?: unknown;
  motivo?: unknown;
}): CategoriaOcorrenciaApp {
  const bruto = normalizarTextoOcorrencia(
    [entrada.tipo, entrada.categoria, entrada.titulo, entrada.motivo, entrada.descricao]
      .filter(Boolean)
      .join(" "),
  );
  if (/insucesso|devolu|entrega parcial|parcial/.test(bruto)) return "insucesso_devolucao";
  if (
    /problema|parada|avari|mercadoria|ovo quebrado|falta volume|falta_volume|ausente|recusa|fechado|endereco nao localizado|mecanic|documental|extravi|recus|not_delivered/.test(
      bruto,
    )
  ) {
    return "problema_parada";
  }
  return "outro";
}

export function rotuloCategoriaOcorrenciaApp(categoria: CategoriaOcorrenciaApp): string {
  if (categoria === "problema_parada") return "Problema na parada";
  if (categoria === "insucesso_devolucao") return "Insucesso na devolução";
  return "Ocorrência";
}

const ROTULOS_TIPO: Record<string, string> = {
  problema_parada: "Problema na parada",
  entrega_parcial: "Insucesso na devolução",
  insucesso: "Insucesso na devolução",
  devolucao: "Insucesso na devolução",
  avaria: "Avaria na carga",
  falta_volume: "Falta de volume",
  recusa: "Recusa do destinatário",
  ausencia_cliente: "Ausência do cliente",
  endereco_nao_localizado: "Endereço não localizado",
  mecanico: "Problema mecânico",
  documental: "Problema documental",
  atraso: "Atraso na entrega",
  outro: "Outro",
  ocorrencia: "Ocorrência reportada",
};

export function rotuloTipoOcorrencia(tipo: unknown): string {
  const bruto = String(tipo ?? "").trim();
  if (!bruto) return "Ocorrência";
  const chave = normalizarTextoOcorrencia(bruto).replace(/\s+/g, "_");
  if (ROTULOS_TIPO[chave]) return ROTULOS_TIPO[chave];
  const norm = normalizarTextoOcorrencia(bruto);
  if (/insucesso\/?\s*devolu|insucesso.*devolu/.test(norm)) return "Insucesso na devolução";
  if (/insucesso|entrega parcial|not_delivered/.test(norm)) return "Insucesso na devolução";
  if (/devolu/.test(norm)) return "Insucesso na devolução";
  if (/mercadoria avariada/.test(norm)) return "Mercadoria avariada";
  if (/problema/.test(norm)) return "Problema na parada";
  return bruto;
}

function limparRef(valor: unknown): string {
  if (valor == null) return "";
  if (typeof valor === "string") return valor.trim();
  return "";
}

function pushMidia(
  destino: MidiaOcorrenciaItem[],
  vistos: Set<string>,
  label: string,
  ref: unknown,
): void {
  const r = limparRef(ref);
  if (!r || vistos.has(r)) return;
  vistos.add(r);
  destino.push({ label, ref: r });
}

export function extrairMidiasOcorrencia(oc: OcorrenciaAppLike): {
  fotos: MidiaOcorrenciaItem[];
  audios: MidiaOcorrenciaItem[];
} {
  const fotos: MidiaOcorrenciaItem[] = [];
  const audios: MidiaOcorrenciaItem[] = [];
  const vistos = new Set<string>();
  const meta = (oc.metadata && typeof oc.metadata === "object" ? oc.metadata : {}) as Record<string, unknown>;

  pushMidia(fotos, vistos, "Foto", oc.foto_url);
  pushMidia(fotos, vistos, "Foto", meta.foto_url);
  pushMidia(fotos, vistos, "Foto", meta.photo_url);
  pushMidia(fotos, vistos, "Foto", oc.photo_url);
  pushMidia(fotos, vistos, "Foto da devolução", oc.foto_devolucao_url);
  pushMidia(fotos, vistos, "Foto da devolução", meta.foto_devolucao_url);
  pushMidia(fotos, vistos, "Foto da entrega", meta.foto_entrega_url);
  pushMidia(fotos, vistos, "Assinatura", oc.assinatura_url);
  pushMidia(fotos, vistos, "Assinatura", meta.assinatura_url);

  const fotosLista = meta.fotos ?? meta.fotos_urls;
  if (Array.isArray(fotosLista)) {
    fotosLista.forEach((f, idx) => pushMidia(fotos, vistos, `Foto ${idx + 1}`, f));
  }
  const evidencias = oc.evidencias;
  if (Array.isArray(evidencias)) {
    evidencias.forEach((f, idx) => pushMidia(fotos, vistos, `Evidência ${idx + 1}`, f));
  }

  pushMidia(audios, vistos, "Áudio", oc.audio_url);
  pushMidia(audios, vistos, "Áudio", meta.audio_url);
  pushMidia(audios, vistos, "Áudio", meta.audio);
  pushMidia(audios, vistos, "Áudio", meta.audio_path);
  pushMidia(audios, vistos, "Áudio", meta.audioUrl);
  return { fotos, audios };
}

export function midiaPendenteDeclarada(meta: Record<string, unknown> | null | undefined): boolean {
  if (!meta || typeof meta !== "object") return false;
  const flags = [
    meta.midia_pendente,
    meta.media_pending,
    meta.upload_pendente,
    meta.offline_pending,
    meta.pending_upload,
    meta.foto_pendente,
    meta.audio_pendente,
    meta.sync_pendente,
  ];
  return flags.some((v) => v === true || v === "true" || v === 1);
}

export function chaveConteudoOcorrencia(oc: OcorrenciaAppLike): string {
  const meta = (oc.metadata && typeof oc.metadata === "object" ? oc.metadata : {}) as Record<string, unknown>;
  const alvo = String(oc.alocacao_id ?? meta.alocacao_id ?? meta.operation_id ?? oc.os_id ?? meta.operation_id ?? "").trim();
  const parada = String(
    oc.parada_id ?? oc.stop_id ?? meta.parada_id ?? meta.stop_id ?? meta.parada_sequencia ?? oc.parada ?? "",
  ).trim();
  const categoria =
    normalizarTextoOcorrencia(
      oc.categoria ?? meta.categoria ?? meta.motivo ?? oc.tipo ?? meta.category ?? "",
    ) || "";
  const descricao = normalizarTextoOcorrencia(oc.descricao ?? meta.incident_description ?? meta.motivo ?? "");
  return `${alvo}|${parada}|${categoria}|${descricao}`;
}

export function chaveNotificacaoOcorrencia(oc: OcorrenciaAppLike): string {
  const conteudo = chaveConteudoOcorrencia(oc);
  if (conteudo.replace(/\|/g, "").trim()) return conteudo;
  return String(oc.id ?? "").trim();
}

function mesclarCamposFaltantes<T extends OcorrenciaAppLike>(base: T, extra: T): T {
  const saida: Record<string, unknown> = { ...base };
  for (const campo of [
    "foto_url",
    "photo_url",
    "audio_url",
    "foto_devolucao_url",
    "assinatura_url",
    "prestador_nome",
    "cliente_nome",
    "codigo_alocacao",
    "os_numero",
    "parada",
  ]) {
    if (!saida[campo] && extra[campo]) saida[campo] = extra[campo];
  }
  if (!saida.metadata && extra.metadata) saida.metadata = extra.metadata;
  else if (saida.metadata && extra.metadata && typeof saida.metadata === "object" && typeof extra.metadata === "object") {
    saida.metadata = { ...(extra.metadata as Record<string, unknown>), ...(saida.metadata as Record<string, unknown>) };
  }
  return saida as T;
}

/**
 * Deduplica por id e por conteúdo (alocação/OS + parada + categoria + descrição).
 * A ORDEM DE ENTRADA define a prioridade: o primeiro (ex.: `ocorrencias`) vence e
 * os demais apenas complementam campos de mídia eventualmente ausentes.
 */
export function deduplicarOcorrencias<T extends OcorrenciaAppLike>(lista: T[]): T[] {
  const porId = new Map<string, T>();
  const porConteudo = new Map<string, T>();
  const saida: T[] = [];

  const registrar = (item: T) => {
    const id = String(item.id ?? "").trim();
    const chave = chaveConteudoOcorrencia(item);
    const existente = (id && porId.get(id)) || (chave.replace(/\|/g, "").trim() ? porConteudo.get(chave) : undefined);
    if (existente) {
      const idx = saida.indexOf(existente);
      const merged = mesclarCamposFaltantes(existente, item);
      if (idx >= 0) saida[idx] = merged;
      if (id) porId.set(id, merged);
      if (chave) porConteudo.set(chave, merged);
      return;
    }
    saida.push(item);
    if (id) porId.set(id, item);
    if (chave) porConteudo.set(chave, item);
  };

  for (const item of lista) registrar(item);
  return saida;
}

export function filtrarNovasOcorrencias<T extends OcorrenciaAppLike>(
  atuais: T[],
  vistas: Set<string>,
): { novas: T[]; novasChaves: string[] } {
  const novas: T[] = [];
  const novasChaves: string[] = [];
  for (const oc of atuais) {
    const chave = chaveNotificacaoOcorrencia(oc);
    if (!chave || vistas.has(chave)) continue;
    vistas.add(chave);
    novas.push(oc);
    novasChaves.push(chave);
  }
  return { novas, novasChaves };
}

export function statusOcorrenciaAberto(status: unknown): boolean {
  const s = normalizarTextoOcorrencia(status);
  return !s || s === "aberto" || s === "aberta" || s === "pendente" || s === "em_analise" || s === "analise" || s === "tratativa";
}
