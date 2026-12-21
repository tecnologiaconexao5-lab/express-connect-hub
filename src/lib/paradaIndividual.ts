import { formatarDataHoraOperacaoSP, formatarHoraOperacaoSP } from "@/lib/operacaoTempo";

export interface FotoParadaIndividual {
  url: string;
  label: string;
}

export interface DadosParadaIndividual {
  numeroParada: number;
  destinatario?: string | null;
  operacao?: string | null;
  codigoAlocacao?: string | null;
  osNumero?: string | null;
  romaneio?: string | null;
  cliente?: string | null;
  prestador?: string | null;
  placa?: string | null;
  veiculo?: string | null;
  dataOperacao?: string | null;
  status?: string | null;
  endereco: string;
  numeroNota?: string | null;
  volumes?: number | null;
  recebedor?: string | null;
  documentoRecebedor?: string | null;
  vinculo?: string | null;
  dataHora?: string | null;
  referenciaDataHora?: string | null;
  dataHoraChegada?: string | null;
  geofencing?: string | null;
  observacao?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  fotos?: FotoParadaIndividual[];
  assinaturaUrl?: string | null;
}

export interface PodFotosParadaInput {
  foto_fachada_url?: string | null;
  foto_chegada_url?: string | null;
  foto_canhoto_url?: string | null;
  canhoto_frente_url?: string | null;
  canhoto_verso_url?: string | null;
  foto_entrega_url?: string | null;
  photo_url?: string | null;
}

function limpar(valor: unknown): string {
  return String(valor ?? "").trim();
}

function primeiraUrl(...valores: Array<string | null | undefined>): string {
  for (const v of valores) {
    const s = limpar(v);
    if (s) return s;
  }
  return "";
}

/**
 * Monta as fotos de UMA parada com rótulos precisos, sem duplicar URLs.
 * Campos disponíveis no projeto: foto_fachada/foto_chegada, foto_canhoto,
 * canhoto_frente, canhoto_verso, foto_entrega/photo_url.
 */
export function montarFotosParada(
  pod: PodFotosParadaInput | null | undefined,
  metadataParada?: Record<string, unknown> | null,
): FotoParadaIndividual[] {
  if (!pod) return [];
  const meta = metadataParada || {};
  const fachada = primeiraUrl(
    pod.foto_fachada_url,
    pod.foto_chegada_url,
    limpar(meta.foto_fachada_url),
    limpar(meta.foto_chegada_url),
    limpar(meta.foto_chegada_entrega_url),
  );
  const frente = limpar(pod.canhoto_frente_url);
  const verso = limpar(pod.canhoto_verso_url);
  const canhoto = limpar(pod.foto_canhoto_url);
  const entrega = primeiraUrl(pod.foto_entrega_url, pod.photo_url);

  const fotos: FotoParadaIndividual[] = [];
  const urls = new Set<string>();
  const push = (url: string, label: string) => {
    const u = limpar(url);
    if (!u || urls.has(u)) return;
    urls.add(u);
    fotos.push({ url: u, label });
  };

  if (fachada) push(fachada, "Foto Fachada");
  if (frente && verso) {
    push(frente, "Canhoto (Frente)");
    push(verso, "Canhoto (Verso)");
  } else if (frente || canhoto || verso) {
    push(frente || canhoto || verso, "Foto Canhoto / NF");
  }
  if (entrega) push(entrega, "Foto Entrega");
  return fotos;
}

export function linkGoogleMapsParada(
  latitude?: number | string | null,
  longitude?: number | string | null,
): string | null {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) {
    return null;
  }
  if (!String(latitude).trim() || !String(longitude).trim()) return null;
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
}

function formatarDataOperacao(valor?: string | null): string {
  const t = limpar(valor);
  if (!t) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    const [a, m, d] = t.split("-");
    return `${d}/${m}/${a}`;
  }
  return formatarDataHoraOperacaoSP(t);
}

function dataHoraParada(d: DadosParadaIndividual): string {
  const raw = limpar(d.dataHora);
  if (!raw) return "";
  const formatado = formatarDataHoraOperacaoSP(raw, d.referenciaDataHora);
  if (formatado && formatado !== "—") return formatado;
  return formatarHoraOperacaoSP(raw, d.referenciaDataHora);
}

function operacaoResumo(d: DadosParadaIndividual): string {
  return (
    limpar(d.codigoAlocacao) ||
    limpar(d.operacao) ||
    limpar(d.osNumero) ||
    (limpar(d.romaneio) ? `Romaneio ${limpar(d.romaneio)}` : "Operação") 
  );
}

function linkDaParada(d: DadosParadaIndividual): string | null {
  return linkGoogleMapsParada(d.latitude, d.longitude);
}

/** Mensagem limpa e isolada de UMA única parada (nunca inclui outras paradas). */
export function montarMensagemParadaWhatsApp(d: DadosParadaIndividual): string {
  const linhas: string[] = [
    "🚚 *CONEXÃO EXPRESS* — *Dossiê de Parada*",
    "",
    `📋 *Operação:* ${operacaoResumo(d)}`,
  ];
  if (limpar(d.osNumero)) linhas.push(`🧾 *OS:* ${limpar(d.osNumero)}`);
  if (limpar(d.romaneio)) linhas.push(`📦 *Romaneio:* ${limpar(d.romaneio)}`);
  if (limpar(d.cliente)) linhas.push(`🏢 *Cliente:* ${limpar(d.cliente)}`);
  const prestadorLinha = [limpar(d.prestador), limpar(d.placa)].filter(Boolean).join(" • ");
  if (prestadorLinha) linhas.push(`👤 *Prestador:* ${prestadorLinha}`);

  linhas.push(
    "",
    `📍 *Parada ${d.numeroParada} — ${limpar(d.destinatario) || "Parada"}*`,
    `*Status:* ${limpar(d.status) || "Pendente"}`,
    `*Endereço:* ${limpar(d.endereco) || "Endereço não informado"}`,
  );
  if (limpar(d.numeroNota)) linhas.push(`*NF:* ${limpar(d.numeroNota)}`);
  if (d.volumes != null && Number.isFinite(Number(d.volumes))) linhas.push(`*Volumes:* ${d.volumes}`);
  if (limpar(d.recebedor)) linhas.push(`*Recebedor:* ${limpar(d.recebedor)}`);
  if (limpar(d.documentoRecebedor)) linhas.push(`*Documento:* ${limpar(d.documentoRecebedor)}`);
  if (limpar(d.vinculo)) linhas.push(`*Vínculo:* ${limpar(d.vinculo)}`);
  const dh = dataHoraParada(d);
  if (dh) linhas.push(`*Data/Hora:* ${dh}`);
  if (limpar(d.geofencing)) linhas.push(`*Geofencing:* ${limpar(d.geofencing)}`);
  if (limpar(d.observacao)) linhas.push(`*Observação:* ${limpar(d.observacao)}`);

  const link = linkDaParada(d);
  if (link) linhas.push("", `🗺️ *Mapa:* ${link}`);
  return linhas.join("\n").trim();
}

/** Linhas de conteúdo do PDF individual (testável e reutilizada no gerador). */
export function montarLinhasPdfParada(d: DadosParadaIndividual): string[] {
  const linhas: string[] = [];
  const push = (label: string, valor: unknown) => {
    const txt = limpar(valor);
    if (txt) linhas.push(`${label}: ${txt}`);
  };
  push("Operação", operacaoResumo(d));
  push("OS", d.osNumero);
  push("Romaneio", d.romaneio);
  push("Cliente", d.cliente);
  push("Prestador", [limpar(d.prestador), limpar(d.placa)].filter(Boolean).join(" • "));
  push("Veículo", d.veiculo);
  push("Data da operação", formatarDataOperacao(d.dataOperacao));
  push("Parada", `${d.numeroParada} — ${limpar(d.destinatario) || "Parada"}`);
  push("Status", d.status);
  push("Endereço", d.endereco);
  push("NF", d.numeroNota);
  if (d.volumes != null && Number.isFinite(Number(d.volumes))) push("Volumes", d.volumes);
  push("Recebedor", d.recebedor);
  push("Documento (RG/CPF)", d.documentoRecebedor);
  push("Vínculo", d.vinculo);
  const dh = dataHoraParada(d);
  if (dh) push("Data/Hora da baixa", dh);
  if (limpar(d.dataHoraChegada)) {
    push("Chegada na parada", formatarDataHoraOperacaoSP(d.dataHoraChegada, d.referenciaDataHora));
  }
  push("Geofencing", d.geofencing);
  push("Observação", d.observacao);
  const link = linkDaParada(d);
  if (link) push("Mapa", link);
  const fotos = d.fotos || [];
  linhas.push(
    `Fotos rotuladas: ${fotos.length > 0 ? fotos.map((f) => f.label).join(", ") : "Sem evidências fotográficas"}`,
  );
  linhas.push(`Assinatura: ${limpar(d.assinaturaUrl) ? "Registrada" : "Não registrada"}`);
  return linhas;
}

export function nomeArquivoParadaIndividual(d: DadosParadaIndividual): string {
  const numero = String(d.numeroParada || "P").padStart(2, "0");
  const alvo = limpar(d.destinatario) || "Parada";
  const base = `Parada-${numero}-${alvo}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return `Dossie-${base || `Parada-${numero}`}.pdf`;
}
