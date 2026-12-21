// ═══════════════════════════════════════════════════════════════════════════════
// PROMPT 3 — ENRIQUECIMENTO DOS ITENS DA FATURA PARA OS 3 ESTILOS DE PDF
// Busca dados operacionais reais (prestador, modal, rota/paradas, doc. fiscal,
// comprovantes/PODs) com vínculo estrito por alocacao_id / os_id / parada_id.
// ═══════════════════════════════════════════════════════════════════════════════

import { supabase } from "@/lib/supabase";
import type { EvidenciaFaturaPDF, ItemPDFFatura, PdfFaturaInput } from "@/utils/pdfFatura";

function txt(v: unknown): string {
  return typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
}

export function formatarModalFatura(tipo?: string | null): string {
  const t = txt(tipo).toLowerCase();
  if (!t) return "—";
  if (/moto|motoboy/.test(t)) return "Motoboy";
  if (/fiorino/.test(t)) return "Fiorino";
  if (/refrig|térmic|termic/.test(t)) return "Refrig.";
  if (/vuc/.test(t)) return "VUC";
  if (/\bhr\b|van/.test(t)) return "HR";
  if (/kombi/.test(t)) return "Kombi";
  if (/3\/4|tres quartos|três quartos/.test(t)) return "3/4";
  if (/toco/.test(t)) return "Toco";
  if (/truck/.test(t)) return "Truck";
  if (/carreta/.test(t)) return "Carreta";
  const base = txt(tipo);
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export function montarRegiaoRotaFatura(
  aloc: Record<string, unknown> | null | undefined,
  fallback?: string | null
): string {
  if (!aloc) return txt(fallback);
  const meta = (aloc.metadata && typeof aloc.metadata === "object"
    ? (aloc.metadata as Record<string, unknown>)
    : {}) as Record<string, unknown>;
  const oBairro = txt(meta.origem_bairro);
  const dBairro = txt(meta.destino_bairro);
  const oCidade = txt(meta.origem_cidade);
  const dCidade = txt(meta.destino_cidade);
  const origem = oBairro || oCidade || txt(aloc.origem);
  const destino = dBairro || dCidade || txt(aloc.destino);
  if (origem && destino) {
    const o = origem.slice(0, 28);
    const d = destino.slice(0, 28);
    return o.toUpperCase() === d.toUpperCase() ? d : `${o} / ${d}`;
  }
  return txt(fallback);
}

export function montarIdentificadorFatura(input: {
  numeroOS?: string | null;
  osNumero?: string | null;
  codigoAlocacao?: string | null;
  romaneio?: string | null;
}): string {
  const osOficial = txt(input.osNumero);
  if (osOficial) return osOficial;
  const numeroOS = txt(input.numeroOS);
  if (numeroOS && numeroOS !== "—") return numeroOS;
  const codigo = txt(input.codigoAlocacao);
  if (codigo) return codigo;
  const romaneio = txt(input.romaneio);
  if (romaneio) return `OC ${romaneio}`;
  return "—";
}

function evidenciaValida(ev: EvidenciaFaturaPDF): boolean {
  return !!ev && !!ev.url;
}

function dedupeEvidencias(lista: EvidenciaFaturaPDF[]): EvidenciaFaturaPDF[] {
  const vistos = new Set<string>();
  const out: EvidenciaFaturaPDF[] = [];
  for (const ev of lista) {
    if (!evidenciaValida(ev)) continue;
    if (vistos.has(ev.url)) continue;
    vistos.add(ev.url);
    out.push(ev);
  }
  return out;
}

async function selectSeguro(tabela: string, colunas: string, filtro?: { coluna: string; valores: string[] }): Promise<Array<Record<string, unknown>>> {
  try {
    let query = supabase.from(tabela).select(colunas);
    if (filtro) {
      if (filtro.valores.length === 0) return [];
      query = query.in(filtro.coluna, filtro.valores);
    }
    const { data, error } = await query;
    if (error || !data) return [];
    return data as unknown as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

/**
 * Enriquece os itens do PDF com dados operacionais reais e vínculos estritos.
 * Nunca vincula comprovante por índice: sempre por alocacao_id/os_id/parada_id.
 */
export async function enriquecerPdfFaturaInput(input: PdfFaturaInput): Promise<PdfFaturaInput> {
  if (!input.itens || input.itens.length === 0) return input;

  const alocIds = Array.from(
    new Set(input.itens.map((i) => txt(i.alocacaoId)).filter(Boolean))
  );
  const osIdsDiretos = input.itens.map((i) => txt(i.osId)).filter(Boolean);

  const alocacoes = await selectSeguro(
    "alocacoes_escala",
    "*",
    alocIds.length ? { coluna: "id", valores: alocIds } : undefined
  );
  const alocMap = new Map<string, Record<string, unknown>>();
  for (const a of alocacoes) alocMap.set(txt(a.id), a);

  const osIds = Array.from(
    new Set([
      ...osIdsDiretos,
      ...alocacoes.map((a) => txt(a.ordem_servico_id)).filter(Boolean),
    ])
  );
  const ordens = await selectSeguro(
    "ordens_servico",
    "id, numero, romaneio, prestador_id, cliente_id, tipo_veiculo, data",
    osIds.length ? { coluna: "id", valores: osIds } : undefined
  );
  const osMap = new Map<string, Record<string, unknown>>();
  for (const o of ordens) osMap.set(txt(o.id), o);

  const prestadorIds = Array.from(
    new Set([
      ...alocacoes.map((a) => txt(a.prestador_id)).filter(Boolean),
      ...ordens.map((o) => txt(o.prestador_id)).filter(Boolean),
      ...input.itens.map((i) => txt(i.prestadorId)).filter(Boolean),
    ])
  );
  const prestadores = await selectSeguro(
    "prestadores",
    "id, nome_completo",
    prestadorIds.length ? { coluna: "id", valores: prestadorIds } : undefined
  );
  const prestadorMap = new Map<string, string>();
  for (const p of prestadores) prestadorMap.set(txt(p.id), txt(p.nome_completo));

  const fiscais = await selectSeguro(
    "fiscal_documentos_vinculados",
    "id, ordem_servico_id, numero, tipo_documento, status",
    osIds.length ? { coluna: "ordem_servico_id", valores: osIds } : undefined
  );
  const nfses = await selectSeguro(
    "fiscal_nfse",
    "id, ordem_servico_id, numero, status",
    osIds.length ? { coluna: "ordem_servico_id", valores: osIds } : undefined
  );
  const ctes = await selectSeguro(
    "fiscal_ctes",
    "id, ordem_servico_id, numero, status",
    osIds.length ? { coluna: "ordem_servico_id", valores: osIds } : undefined
  );
  const documentosFiscaisPorOs = new Map<string, string[]>();
  const pushDoc = (osId: string, texto: string) => {
    if (!osId || !texto) return;
    const arr = documentosFiscaisPorOs.get(osId) || [];
    if (!arr.includes(texto)) arr.push(texto);
    documentosFiscaisPorOs.set(osId, arr);
  };
  for (const f of fiscais) {
    const status = txt(f.status).toLowerCase();
    if (["cancelado", "cancelada", "desvinculada"].includes(status)) continue;
    const numero = txt(f.numero);
    if (!numero) continue;
    const tipo = txt(f.tipo_documento).toUpperCase();
    const rotulo = tipo.includes("CTE") ? `CT-e ${numero}`
      : (tipo.includes("NFE") || tipo.includes("NF")) ? `NF-e ${numero}`
      : `${tipo || "Doc"} ${numero}`;
    pushDoc(txt(f.ordem_servico_id), rotulo);
  }
  for (const n of nfses) {
    const status = txt(n.status).toLowerCase();
    if (["cancelada", "cancelado", "erro_emissao"].includes(status)) continue;
    const numero = txt(n.numero);
    if (numero) pushDoc(txt(n.ordem_servico_id), `NFS-e ${numero}`);
  }
  for (const cte of ctes) {
    const status = txt(cte.status).toLowerCase();
    if (["cancelada", "cancelado", "erro_emissao"].includes(status)) continue;
    const numero = txt(cte.numero);
    if (numero) pushDoc(txt(cte.ordem_servico_id), `CT-e ${numero}`);
  }

  const entregasPorAloc = await selectSeguro(
    "entregas_protocolo",
    "*",
    alocIds.length ? { coluna: "alocacao_id", valores: alocIds } : undefined
  );
  const entregasPorOs = await selectSeguro(
    "entregas_protocolo",
    "*",
    osIds.length ? { coluna: "ordem_servico_id", valores: osIds } : undefined
  );
  const entregasMap = new Map<string, Record<string, unknown>>();
  for (const e of [...entregasPorAloc, ...entregasPorOs]) {
    const id = txt(e.id);
    if (id) entregasMap.set(id, e);
  }
  const entregas = Array.from(entregasMap.values());

  const rotaParadas = await selectSeguro(
    "rota_paradas",
    "id, alocacao_id, os_id",
    alocIds.length ? { coluna: "alocacao_id", valores: alocIds } : undefined
  );
  const paradasCount = new Map<string, number>();
  for (const p of rotaParadas) {
    const aid = txt(p.alocacao_id);
    if (!aid) continue;
    paradasCount.set(aid, (paradasCount.get(aid) || 0) + 1);
  }

  const itensEnriquecidos: ItemPDFFatura[] = input.itens.map((item) => {
    const alocId = txt(item.alocacaoId);
    const aloc = alocId ? alocMap.get(alocId) : undefined;
    const osId = txt(item.osId) || txt(aloc?.ordem_servico_id);
    const os = osId ? osMap.get(osId) : undefined;
    const prestadorId = txt(aloc?.prestador_id) || txt(os?.prestador_id) || txt(item.prestadorId) || null;
    const prestadorNome = (prestadorId && prestadorMap.get(prestadorId)) || txt(item.prestadorNome) || null;
    const modal = item.modal || formatarModalFatura(txt(aloc?.tipo_veiculo) || txt(os?.tipo_veiculo)) || "—";
    const paradasQtd = alocId
      ? (paradasCount.get(alocId) ?? (Number(aloc?.total_paradas) > 0 ? Number(aloc?.total_paradas) : null))
      : (item.paradasQtd ?? null);
    const regiaoRota = montarRegiaoRotaFatura(aloc, item.regiaoRota || item.servicoTrajeto || null);
    const identificador = montarIdentificadorFatura({
      numeroOS: item.numeroOS || item.os,
      osNumero: txt(os?.numero) || null,
      codigoAlocacao: txt(aloc?.codigo_alocacao) || null,
      romaneio: item.romaneio,
    });

    // Entregas do item: vínculo estrito pela alocação do item; se não houver,
    // somente pela OS sem alocação (nunca por índice/romaneio).
    const entregasDoItem = entregas.filter((e) => {
      const eAloc = txt(e.alocacao_id);
      const eOs = txt(e.ordem_servico_id);
      if (alocId) return eAloc === alocId;
      if (osId) return (!eAloc || eAloc === osId) && eOs === osId;
      return false;
    });

    const evid: EvidenciaFaturaPDF[] = [];
    for (const e of entregasDoItem) {
      const eAloc = txt(e.alocacao_id) || (alocId || null);
      const paradaId = txt(e.parada_id) || null;
      const dataHora = txt(e.data_hora_entrega) || null;
      const pares: Array<[unknown, string]> = [
        [e.foto_fachada_url, "Foto Fachada"],
        [e.foto_entrega_url, "Foto Entrega"],
        [e.foto_canhoto_url, "Foto Canhoto / NF"],
        [e.assinatura_url, "Assinatura"],
      ];
      for (const [urlBruta, label] of pares) {
        const url = txt(urlBruta);
        if (url) evid.push({ url, label, alocacaoId: eAloc, paradaId, dataHora });
      }
    }
    // Fotos de fachada registradas no metadata da própria alocação (escopo estrito da alocação).
    if (aloc) {
      const meta = (aloc.metadata && typeof aloc.metadata === "object"
        ? (aloc.metadata as Record<string, unknown>)
        : {}) as Record<string, unknown>;
      const chegadas = Array.isArray(meta.chegadas) ? (meta.chegadas as Array<Record<string, unknown>>) : [];
      const ultima = meta.ultima_chegada && typeof meta.ultima_chegada === "object"
        ? (meta.ultima_chegada as Record<string, unknown>)
        : null;
      const todasChegadas = ultima ? [...chegadas, ultima] : chegadas;
      for (const c of todasChegadas) {
        const url = txt(c.foto_fachada_url) || txt(c.foto_chegada_url);
        if (!url) continue;
        evid.push({
          url,
          label: "Foto Fachada",
          alocacaoId: alocId || null,
          paradaId: txt(c.parada_id) || null,
          dataHora: txt(c.chegada_em) || null,
        });
      }
    }

    const statusLista = Array.from(new Set(entregasDoItem.map((e) => txt(e.status)).filter(Boolean)));
    const recebedores = Array.from(new Set(entregasDoItem.map((e) => txt(e.nome_recebedor)).filter(Boolean)));
    const recebedor = recebedores.length > 0
      ? `${recebedores[0]}${recebedores.length > 1 ? ` (+${recebedores.length - 1})` : ""}`
      : null;
    const statusRecebedor = statusLista.length > 0 || recebedor
      ? [statusLista.join("/"), recebedor].filter(Boolean).join(" · ")
      : (item.statusRecebedor || "—");

    const docs = osId ? documentosFiscaisPorOs.get(osId) || [] : [];
    const documentoFiscal = docs.length > 0
      ? docs.join(" · ")
      : (item.documentoFiscal || item.cte || item.nfse || "—");

    const dataReal =
      txt(item.data) ||
      txt(aloc?.data_escala).slice(0, 10) ||
      txt(os?.data).slice(0, 10);

    return {
      ...item,
      data: dataReal,
      alocacaoId: alocId || null,
      osId: osId || null,
      prestadorId,
      prestadorNome,
      modal,
      regiaoRota,
      paradasQtd,
      identificador,
      documentoFiscal,
      statusRecebedor,
      recebedor,
      evidencias: dedupeEvidencias(evid),
      numeroOS: item.numeroOS || (osId ? txt(os?.numero) : "") || "",
      cte: item.cte || docs.find((d) => d.startsWith("CT-e")) || undefined,
      nfse: item.nfse || docs.find((d) => d.startsWith("NFS-e")) || undefined,
    };
  });

  return { ...input, itens: itensEnriquecidos };
}
