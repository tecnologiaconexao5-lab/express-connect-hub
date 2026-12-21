export interface ChecklistVeiculoItemView {
  titulo: string;
  status: "OK" | "Não" | "Não informado";
  ok: boolean | null;
  horario: string | null;
}

export interface ChecklistVeiculoView {
  itens: ChecklistVeiculoItemView[];
  horario: string | null;
  foto: string | null;
}

export const ROTULOS_CHECKLIST_VEICULO: Record<string, string> = {
  pneus: "Pneus",
  calibragem: "Calibragem",
  pneus_calibragem: "Pneus / Calibragem",
  pneus_calibrados: "Pneus / Calibragem",
  nivel_combustivel_fluidos: "Nível de Combustível / Fluídos",
  nivel_de_combustivel_fluidos: "Nível de Combustível / Fluídos",
  combustivel: "Combustível",
  fluidos: "Fluídos",
  parte_eletrica_farois_e_setas: "Parte Elétrica / Faróis e Setas",
  farois: "Faróis",
  setas: "Setas",
  luzes: "Luzes",
  farois_setas: "Faróis / Setas",
  farois_setas_luzes: "Faróis / Setas / Luzes",
  bau_compartimento_de_carga_limpeza_e_temperatura: "Baú / Compartimento de Carga (Limpeza e Temperatura)",
  bau_compartimento_carga_limpeza_temperatura: "Baú / Compartimento de Carga (Limpeza e Temperatura)",
  bau_limpeza_temperatura: "Baú / Limpeza / Temperatura",
  bau: "Baú",
  limpeza: "Limpeza",
  temperatura: "Temperatura",
  celular_bateria_e_internet_dados_moveis_gps_ativo: "Celular, Bateria e Internet (Dados Móveis / GPS Ativo)",
  celular_bateria_internet: "Celular / Bateria / Internet",
  crlv_cnh: "CRLV / CNH",
  crlv: "CRLV",
  cnh: "CNH",
  documentos: "Documentos",
  extintor: "Extintor",
  freios: "Freios",
  oleo: "Óleo",
  agua: "Água",
  cintos: "Cintos",
  higiene: "Higiene",
  conservacao: "Conservação",
  seguranca: "Segurança",
};

function normalizarChaveChecklist(chave: string): string {
  return String(chave || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function rotuloChecklistVeiculo(chave: string): string {
  const norm = normalizarChaveChecklist(chave);
  if (ROTULOS_CHECKLIST_VEICULO[norm]) return ROTULOS_CHECKLIST_VEICULO[norm];
  const partes = String(chave || "").split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "Item";
  return partes.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" ");
}

export function normalizarItemChecklist(valor: unknown): {
  ok: boolean | null;
  status: "OK" | "Não" | "Não informado";
} {
  if (valor === true) return { ok: true, status: "OK" };
  if (valor === false) return { ok: false, status: "Não" };
  if (valor && typeof valor === "object" && !Array.isArray(valor)) {
    const obj = valor as Record<string, unknown>;
    return normalizarItemChecklist(obj.ok ?? obj.concluido ?? obj.status ?? obj.situacao ?? obj.valor ?? obj.valor_resposta);
  }
  const txt = String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
  if (!txt) return { ok: null, status: "Não informado" };
  if (/^(true|sim|ok|concluido|1|marcado|regular|conforme|bom|aprovado)$/.test(txt)) {
    return { ok: true, status: "OK" };
  }
  if (/^(false|nao|0|pendente|incompleto|falha|reprovado|ruim)$/.test(txt)) {
    return { ok: false, status: "Não" };
  }
  return { ok: null, status: "Não informado" };
}

const CHAVES_IGNORADAS = new Set([
  "foto_url",
  "foto_veiculo_url",
  "registrado_em",
  "horario",
  "data_hora",
  "preenchido_em",
  "atualizado_em",
  "created_at",
  "updated_at",
]);

export function lerChecklistVeiculo(meta: Record<string, unknown> | null | undefined): ChecklistVeiculoView {
  const raw = (meta?.checklist_veiculo ?? meta?.checklistVeiculo) as Record<string, unknown> | unknown[] | undefined;
  if (!raw) return { itens: [], horario: null, foto: null };
  const objRaw = (Array.isArray(raw) ? {} : raw) as Record<string, unknown>;
  const foto =
    (typeof objRaw.foto_url === "string" && objRaw.foto_url) ||
    (typeof objRaw.foto_veiculo_url === "string" && objRaw.foto_veiculo_url) ||
    null;
  const horario = objRaw.registrado_em || objRaw.horario || objRaw.data_hora || objRaw.preenchido_em || null;
  const colecao: Array<Record<string, unknown>> = Array.isArray((raw as { itens?: unknown }).itens)
    ? ((raw as { itens: Array<Record<string, unknown>> }).itens)
    : Array.isArray(raw)
      ? raw.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object")
      : Object.entries(objRaw)
          .filter(([k]) => !CHAVES_IGNORADAS.has(k))
          .map(([k, v]) => ({
            item: k,
            ...(v && typeof v === "object" ? (v as Record<string, unknown>) : { status: v }),
          }));
  const itens = colecao.map((it) => {
    const chaveTitulo = String(it.titulo || it.item || it.nome || it.label || "Item");
    const titulo = rotuloChecklistVeiculo(chaveTitulo);
    const avaliado = normalizarItemChecklist(it.ok ?? it.concluido ?? it.status ?? it.situacao ?? it.valor ?? null);
    return {
      titulo,
      status: avaliado.status,
      ok: avaliado.ok,
      horario: (it.horario as string) || (it.data_hora as string) || null,
    };
  });
  return { itens, horario: horario ? String(horario) : null, foto };
}
