/**
 * Reordenação de parada executada pelo motorista no App.
 *
 * O App grava em `rota_paradas.metadata.reordenacao` (objeto ou lista) formatos
 * diferentes conforme a versão:
 *  - legado: { sequencia_anterior, sequencia_nova, motivo, data_hora }
 *  - atual:  { motivo, sequencias, registrado_em, nova_sequencia }
 *  - aliases: { de, para, antes, depois, justificativa, observacao, horario }
 *
 * Este parser normaliza todos os formatos para exibição no TMS (Dossiê e
 * Detalhe da Operação) sem alterar o dado persistido.
 */

export interface ReordenacaoParadaView {
  anterior: number | string | null;
  nova: number | string | null;
  motivo: string | null;
  horario: string | null;
  sequencias?: Record<string, number>;
}

function texto(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

function numeroOuTexto(valor: unknown): number | string | null {
  if (valor == null || valor === "") return null;
  if (typeof valor === "number" && Number.isFinite(valor)) return valor;
  const s = texto(valor);
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : s;
}

function lerSequencias(valor: unknown): Record<string, number> | undefined {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return undefined;
  const saida: Record<string, number> = {};
  for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
    const n = Number(v);
    if (k && Number.isFinite(n)) saida[k] = n;
  }
  return Object.keys(saida).length > 0 ? saida : undefined;
}

function normalizarItem(x: unknown): ReordenacaoParadaView | null {
  if (!x || typeof x !== "object") return null;
  const r = x as Record<string, unknown>;
  const anterior = numeroOuTexto(r.sequencia_anterior ?? r.de ?? r.antes ?? r.sequencia_origem);
  const nova = numeroOuTexto(r.sequencia_nova ?? r.para ?? r.depois ?? r.nova_sequencia);
  const motivo = texto(r.motivo ?? r.justificativa ?? r.observacao) || null;
  const horario = texto(r.data_hora ?? r.horario ?? r.registrado_em) || null;
  const sequencias = lerSequencias(r.sequencias);
  if (anterior == null && nova == null && !motivo && !horario) return null;
  return { anterior, nova, motivo, horario, sequencias };
}

export function lerReordenacaoParada(meta: Record<string, unknown> | null | undefined): ReordenacaoParadaView[] {
  if (!meta || typeof meta !== "object") return [];
  const raw = (meta as Record<string, unknown>).reordenacao ?? (meta as Record<string, unknown>).reordenacoes;
  if (!raw) return [];
  const lista = Array.isArray(raw) ? raw : [raw];
  return lista
    .map(normalizarItem)
    .filter((r): r is ReordenacaoParadaView => Boolean(r));
}

export function descreverReordenacaoParada(r: ReordenacaoParadaView): string {
  const partes: string[] = [];
  if (r.anterior != null && r.nova != null) partes.push(`${r.anterior} → ${r.nova}`);
  else if (r.nova != null) partes.push(`para a posição ${r.nova}`);
  else if (r.anterior != null) partes.push(`da posição ${r.anterior}`);
  if (r.motivo) partes.push(`Motivo: ${r.motivo}`);
  return partes.join(" · ");
}

export function descreverReordenacaoParadaCurta(r: ReordenacaoParadaView): string {
  if (r.anterior != null && r.nova != null) return `${r.anterior} → ${r.nova}`;
  if (r.nova != null) return `→ ${r.nova}`;
  if (r.anterior != null) return `${r.anterior} →`;
  return "";
}
