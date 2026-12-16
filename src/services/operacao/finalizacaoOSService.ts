// ============================================================================
// finalizacaoOSService.ts
//
// Finalização manual de OS pelo operador TMS em dois modos:
//   - Rápido (baixa direta): conclui a OS e a alocação em um clique;
//   - Detalhado por endereço: grava a baixa individual de cada parada.
//
// Persistência integrada com o Relatório Executivo da Operação:
//   ordens_servico.status = 'finalizada'
//   alocacoes_escala.status = 'finalizado' (fallback 'concluida' quando o
//     CHECK constraint do banco ainda não aceita o novo valor)
//   rota_paradas + entregas_protocolo + delivery_proofs
//   os_historico + historico_alocacoes_escala (auditoria)
// ============================================================================
import { supabase } from "@/lib/supabase";
import { formatarDataHoraBR } from "@/lib/formatDates";

export type StatusBaixaParada = "entregue" | "devolucao";
export type ModoFinalizacaoOS = "rapida" | "detalhada";

export interface ParadaFinalizacaoOS {
  id: string | null;
  sequencia: number;
  tipo: string;
  rotulo: string;
  endereco: string;
  destinatario: string | null;
  statusAtual: string | null;
  recebedorAtual: string | null;
  dataHoraAtual: string | null;
  virtual: boolean;
}

export interface ParadaBaixaInput {
  paradaId?: string | null;
  sequencia: number;
  tipo?: string;
  endereco?: string;
  destinatario?: string | null;
  status: StatusBaixaParada;
  recebedor?: string;
  documento?: string;
  horario: string;
  motivo?: string;
}

export interface FinalizarOSRapidaInput {
  osId: string;
  dataHoraConclusao: string;
  recebedorGeral?: string;
  kmFinal?: number | null;
  observacaoEncerramento?: string;
  operadorNome?: string;
}

export interface FinalizarOSDetalhadaInput {
  osId: string;
  paradas: ParadaBaixaInput[];
  observacaoEncerramento?: string;
  operadorNome?: string;
}

export interface ResultadoFinalizacaoOS {
  sucesso: boolean;
  osId: string;
  modo: ModoFinalizacaoOS;
  paradasProcessadas: number;
  alocacoesAtualizadas: number;
  entregasGravadas: number;
  avisos: string[];
}

interface LinhaGenerica {
  [chave: string]: unknown;
}

const texto = (valor: unknown): string => (valor == null ? "" : String(valor).trim());

const objeto = (valor: unknown): Record<string, unknown> =>
  valor && typeof valor === "object" && !Array.isArray(valor)
    ? { ...(valor as Record<string, unknown>) }
    : {};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const uuidValido = (valor: unknown): string | null => {
  const t = texto(valor);
  return UUID_RE.test(t) ? t : null;
};

const numeroOuNull = (valor: unknown): number | null => {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  return Number.isFinite(n) ? n : null;
};

function isoDeDataHora(valor: string | null | undefined): string {
  const textoValor = texto(valor);
  if (!textoValor) return new Date().toISOString();
  const data = new Date(textoValor);
  if (Number.isNaN(data.getTime())) return new Date().toISOString();
  return data.toISOString();
}

function tipoEhColeta(tipo: unknown): boolean {
  const t = texto(tipo)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return /coleta|retirada|origem/.test(t);
}

function montarEnderecoEnderecoOS(end: LinhaGenerica): string {
  const pronto = texto(end.endereco) || texto(end.enderecoFormatado);
  if (pronto) return pronto;
  return [
    texto(end.logradouro),
    texto(end.numero),
    texto(end.bairro),
    texto(end.cidade),
    texto(end.estado || end.uf),
    texto(end.cep),
  ]
    .filter(Boolean)
    .join(", ");
}

function rotuloParada(tipo: string, sequencia: number, indiceEntrega: number): string {
  return tipoEhColeta(tipo) ? "Coleta" : `Entrega ${indiceEntrega || sequencia}`;
}

interface ContextoOS {
  os: LinhaGenerica;
  alocacoes: LinhaGenerica[];
  alocacaoPrincipal: LinhaGenerica | null;
  paradasDb: LinhaGenerica[];
  paradasVirtual: LinhaGenerica[];
}

async function carregarContextoOS(osId: string): Promise<ContextoOS> {
  const { data: os, error: osErr } = await supabase
    .from("ordens_servico")
    .select("*")
    .eq("id", osId)
    .maybeSingle();
  if (osErr) throw new Error(`Falha ao carregar a OS: ${osErr.message}`);
  if (!os) throw new Error("OS não encontrada.");

  const { data: alocacoesRaw } = await supabase
    .from("alocacoes_escala")
    .select("*")
    .eq("ordem_servico_id", osId)
    .order("created_at", { ascending: false });
  const alocacoes = ((alocacoesRaw || []) as LinhaGenerica[]).filter(
    (a) => !["cancelada", "recusada"].includes(texto(a.status).toLowerCase()),
  );
  const alocacaoPrincipal = alocacoes[0] || null;

  const mapaParadas = new Map<string, LinhaGenerica>();
  // carregar paradas por os_id e por alocacao_id (fonte única rota_paradas)
  const consultas: Array<PromiseLike<{ data: unknown }>> = [
    supabase
      .from("rota_paradas")
      .select("*")
      .eq("os_id", osId)
      .order("sequencia", { ascending: true }) as unknown as PromiseLike<{ data: unknown }>,
  ];
  const alocIds = alocacoes.map((a) => texto(a.id)).filter((id) => UUID_RE.test(id));
  if (alocIds.length > 0) {
    consultas.push(
      supabase
        .from("rota_paradas")
        .select("*")
        .in("alocacao_id", alocIds)
        .order("sequencia", { ascending: true }) as unknown as PromiseLike<{ data: unknown }>,
    );
  }
  const respostas = await Promise.all(consultas.map(async (p) => (await p)?.data));
  for (const lista of respostas) {
    for (const item of (Array.isArray(lista) ? lista : []) as LinhaGenerico[]) {
      const id = texto(item.id);
      if (id && !mapaParadas.has(id)) mapaParadas.set(id, item);
    }
  }
  const paradasDb = Array.from(mapaParadas.values()).sort(
    (a, b) => (numeroOuNull(a.sequencia) || 0) - (numeroOuNull(b.sequencia) || 0),
  );

  const enderecosOS = Array.isArray(os.enderecos) ? (os.enderecos as LinhaGenerico[]) : [];
  const paradasVirtual: LinhaGenerico[] = enderecosOS.map((end, idx) => ({
    id: null,
    sequencia: numeroOuNull(end.sequencia) || idx + 1,
    tipo: texto(end.tipo) || "entrega",
    cliente_nome: texto(end.nomeLocal) || texto(end.contato) || `Parada ${idx + 1}`,
    destinatario: texto(end.nomeLocal) || texto(end.contato) || null,
    contato: texto(end.contatoNome) || texto(end.contato) || null,
    telefone: texto(end.telefone) || texto(end.contatoTelefone) || null,
    logradouro: texto(end.logradouro) || null,
    numero: texto(end.numero) || null,
    complemento: texto(end.complemento) || null,
    bairro: texto(end.bairro) || null,
    cidade: texto(end.cidade) || null,
    uf: texto(end.estado || end.uf) || null,
    cep: texto(end.cep) || null,
    endereco: montarEnderecoEnderecoOS(end) || null,
    latitude: numeroOuNull(end.latitude),
    longitude: numeroOuNull(end.longitude),
    status: "pendente",
    metadata: { origem: "os_enderecos_finalizacao_tms" },
  }));

  return {
    os: os as LinhaGenerico,
    alocacoes,
    alocacaoPrincipal,
    paradasDb,
    paradasVirtual,
  };
}

function mapearParadasParaCard(paradas: LinhaGenerico[]): ParadaFinalizacaoOS[] {
  let contadorEntrega = 0;
  return paradas.map((p, idx) => {
    const tipo = texto(p.tipo) || "entrega";
    const coleta = tipoEhColeta(tipo);
    if (!coleta) contadorEntrega += 1;
    const sequencia = numeroOuNull(p.sequencia) || idx + 1;
    const endereco =
      texto(p.endereco) ||
      [
        texto(p.logradouro),
        texto(p.numero),
        texto(p.bairro),
        texto(p.cidade),
        texto(p.uf),
      ]
        .filter(Boolean)
        .join(", ") ||
      "Endereço não informado";
    return {
      id: uuidValido(p.id),
      sequencia,
      tipo,
      rotulo: rotuloParada(tipo, sequencia, contadorEntrega),
      endereco,
      destinatario: texto(p.destinatario || p.cliente_nome) || null,
      statusAtual: texto(p.status) || null,
      recebedorAtual: texto(p.recebedor) || null,
      dataHoraAtual: texto(p.data_entrega || p.data_hora) || null,
      virtual: !uuidValido(p.id),
    };
  });
}

/** Lista os cartões de paradas/endereços da OS para o modal de finalização. */
export async function buscarParadasParaFinalizacao(osId: string): Promise<ParadaFinalizacaoOS[]> {
  if (!osId) return [];
  const ctx = await carregarContextoOS(osId);
  const base = ctx.paradasDb.length > 0 ? ctx.paradasDb : ctx.paradasVirtual;
  return mapearParadasParaCard(base);
}

async function persistirParadaVirtual(
  ctx: ContextoOS,
  baixa: ParadaBaixaInput,
): Promise<LinhaGenerico | null> {
  const sequencia = numeroOuNull(baixa.sequencia) || 1;
  const alocId = uuidValido(ctx.alocacaoPrincipal?.id);
  const item = ctx.paradasVirtual.find(
    (p) => (numeroOuNull(p.sequencia) || 0) === sequencia,
  ) || ctx.paradasVirtual[Math.max(0, sequencia - 1)] || null;

  const base: Record<string, unknown> = item
    ? {
        os_id: ctx.os.id,
        alocacao_id: alocId,
        sequencia,
        tipo: texto(item.tipo) || "entrega",
        cliente_nome: item.cliente_nome || item.destinatario || `Parada ${sequencia}`,
        destinatario: item.destinatario || null,
        contato: item.contato || null,
        telefone: item.telefone || null,
        logradouro: item.logradouro || null,
        numero: item.numero || null,
        complemento: item.complemento || null,
        bairro: item.bairro || null,
        cidade: item.cidade || null,
        uf: item.uf || null,
        cep: item.cep || null,
        endereco: item.endereco || null,
        latitude: item.latitude ?? null,
        longitude: item.longitude ?? null,
        status: "pendente",
        metadata: { origem: "finalizacao_tms" },
      }
    : {
        os_id: ctx.os.id,
        alocacao_id: alocId,
        sequencia,
        tipo: texto(baixa.tipo) || "entrega",
        cliente_nome: texto(baixa.destinatario) || `Parada ${sequencia}`,
        destinatario: texto(baixa.destinatario) || null,
        endereco: texto(baixa.endereco) || null,
        status: "pendente",
        metadata: { origem: "finalizacao_tms" },
      };

  const { data, error } = await supabase
    .from("rota_paradas")
    .insert([base])
    .select("*")
    .single();
  if (error) {
    console.warn("[finalizacaoOS] Falha ao persistir parada virtual:", error.message);
    return null;
  }
  return data as LinhaGenerico;
}

async function atualizarAlocacoesFinalizadas(
  ctx: ContextoOS,
  dataHoraFinal: string,
  kmFinal: number | null,
  observacaoEncerramento: string,
  operadorNome: string,
  modo: ModoFinalizacaoOS,
  resumoParadas: Array<Record<string, unknown>>,
): Promise<{ atualizadas: number; avisos: string[] }> {
  const avisos: string[] = [];
  let atualizadas = 0;
  const agora = new Date().toISOString();

  for (const aloc of ctx.alocacoes) {
    const alocId = uuidValido(aloc.id);
    if (!alocId) continue;

    const metadata = objeto(aloc.metadata);
    let kmRodados: number | null = null;
    if (kmFinal !== null) {
      const kmMeta = objeto(metadata.km);
      const kmInicial =
        numeroOuNull(kmMeta.inicial) ??
        numeroOuNull(metadata.kmInicial) ??
        numeroOuNull(aloc.km_inicial);
      kmMeta.final = kmFinal;
      if (kmInicial !== null && kmFinal >= kmInicial) {
        kmMeta.rodados = Math.round((kmFinal - kmInicial) * 100) / 100;
        kmRodados = kmMeta.rodados as number;
        metadata.kmRodados = kmMeta.rodados;
      }
      metadata.km = kmMeta;
      metadata.kmFinal = kmFinal;
    }

    metadata.baixa_manual_tms = {
      em: agora,
      por: operadorNome,
      modo,
      data_hora_conclusao: dataHoraFinal,
      observacao: observacaoEncerramento || null,
      paradas: resumoParadas,
    };

    const payloadBase: Record<string, unknown> = {
      status: "finalizado",
      finalizada: true,
      data_finalizacao: dataHoraFinal,
      horario_fim_real: dataHoraFinal,
      updated_at: agora,
      metadata,
    };
    if (kmRodados !== null) payloadBase.km_realizados = kmRodados;

    let { error } = await supabase
      .from("alocacoes_escala")
      .update(payloadBase)
      .eq("id", alocId);

    // O CHECK constraint de alocacoes_escala pode ainda não aceitar
    // 'finalizado' — nesse caso usamos 'concluida' (status final oficial).
    if (error && /check|23514|constraint/i.test(`${error.code || ""} ${error.message || ""}`)) {
      const retry = await supabase
        .from("alocacoes_escala")
        .update({ ...payloadBase, status: "concluida" })
        .eq("id", alocId);
      error = retry.error;
    }

    if (error) {
      avisos.push(`Alocação ${alocId}: ${error.message}`);
      continue;
    }
    atualizadas += 1;

    try {
      await supabase.from("historico_alocacoes_escala").insert([
        {
          alocacao_id: alocId,
          evento: "baixa_manual_tms",
          status_anterior: texto(aloc.status) || null,
          status_novo: "finalizado",
          descricao: `Baixa manual pelo operador TMS (${modo === "rapida" ? "modo rápido" : "modo detalhado"}).`,
          payload: {
            modo,
            operador: operadorNome,
            data_hora_conclusao: dataHoraFinal,
            observacao: observacaoEncerramento || null,
            paradas: resumoParadas,
          },
        },
      ]);
    } catch (e) {
      console.warn("[finalizacaoOS] Histórico da alocação não registrado:", e);
    }
  }

  return { atualizadas, avisos };
}

interface RespostaBaixaParada {
  paradaId: string | null;
  entregasGravadas: number;
}

async function aplicarBaixaParada(
  ctx: ContextoOS,
  baixa: ParadaBaixaInput,
  dataHoraFinalOS: string,
  operadorNome: string,
  avisos: string[],
): Promise<RespostaBaixaParada> {
  const horarioISO = isoDeDataHora(baixa.horario || dataHoraFinalOS);
  const recebedor = texto(baixa.recebedor);
  const documento = texto(baixa.documento) || null;
  const motivo = texto(baixa.motivo) || null;
  const ehDevolucao = baixa.status === "devolucao";
  const statusRota = ehDevolucao ? "devolucao" : "entregue";

  let paradaId = uuidValido(baixa.paradaId);
  let paradaRow: LinhaGenerico | null =
    ctx.paradasDb.find((p) => texto(p.id) === paradaId) || null;

  if (!paradaRow) {
    paradaRow =
      ctx.paradasDb.find(
        (p) =>
          (numeroOuNull(p.sequencia) || 0) === (numeroOuNull(baixa.sequencia) || 0) &&
          (texto(baixa.tipo) === "" || texto(p.tipo) === texto(baixa.tipo)),
      ) || null;
    if (paradaRow) paradaId = uuidValido(paradaRow.id);
  }

  if (!paradaRow) {
    paradaRow = await persistirParadaVirtual(ctx, baixa);
    if (paradaRow) {
      paradaId = uuidValido(paradaRow.id);
      ctx.paradasDb.push(paradaRow);
    } else {
      avisos.push(`Parada ${baixa.sequencia}: não foi possível criar o registro em rota_paradas.`);
    }
  }

  if (paradaRow && paradaId) {
    const metadata = objeto(paradaRow.metadata);
    metadata.baixa_manual_tms = true;
    metadata.baixa_manual_em = new Date().toISOString();
    metadata.baixa_manual_por = operadorNome;
    metadata.status_baixa = statusRota;
    metadata.documento_recebedor = documento;
    metadata.motivo_devolucao = ehDevolucao ? motivo : null;

    const updateRota: Record<string, unknown> = {
      status: statusRota,
      recebedor: recebedor || null,
      data_entrega: horarioISO,
      data_hora: horarioISO,
      metadata,
    };
    if (ehDevolucao) {
      updateRota.ocorrencia = motivo;
    }
    const { error: errRota } = await supabase
      .from("rota_paradas")
      .update(updateRota)
      .eq("id", paradaId);
    if (errRota) avisos.push(`Parada ${baixa.sequencia}: ${errRota.message}`);
  }

  const alocacaoDaParada =
    ctx.alocacoes.find((a) => texto(a.id) === texto(paradaRow?.alocacao_id)) ||
    ctx.alocacaoPrincipal;
  const alocacaoId = uuidValido(alocacaoDaParada?.id);
  const prestadorId =
    uuidValido(alocacaoDaParada?.prestador_id) ||
    uuidValido(ctx.os.prestador_id) ||
    uuidValido(ctx.os.prestador);

  let entregasGravadas = 0;

  if (alocacaoId && prestadorId) {
    const nomeRecebedor =
      recebedor || (ehDevolucao ? "Insucesso na entrega" : "Baixa operacional TMS");
    const statusEntrega = ehDevolucao ? "nao_entregue" : "entregue";
    const idempotencyKey = paradaId ? `tms-baixa-manual:${paradaId}` : null;
    const lat = numeroOuNull(paradaRow?.latitude ?? paradaRow?.latitude_fim);
    const lng = numeroOuNull(paradaRow?.longitude ?? paradaRow?.longitude_fim);

    const baseEntrega: Record<string, unknown> = {
      alocacao_id: alocacaoId,
      prestador_id: prestadorId,
      ordem_servico_id: uuidValido(ctx.os.id),
      parada_id: paradaId,
      nome_recebedor: nomeRecebedor,
      documento_recebedor: documento,
      observacao: ehDevolucao ? motivo : motivo || null,
      data_hora_entrega: horarioISO,
      latitude: lat,
      longitude: lng,
      status: statusEntrega,
      updated_at: new Date().toISOString(),
    };

    let entregaId: string | null = null;
    if (idempotencyKey) {
      const { data: porChave } = await supabase
        .from("entregas_protocolo")
        .select("id")
        .eq("idempotency_key", idempotencyKey)
        .limit(1)
        .maybeSingle();
      entregaId = texto(porChave?.id) || null;
    }
    if (!entregaId && paradaId) {
      const { data: porParada } = await supabase
        .from("entregas_protocolo")
        .select("id")
        .eq("alocacao_id", alocacaoId)
        .eq("parada_id", paradaId)
        .limit(1)
        .maybeSingle();
      entregaId = texto(porParada?.id) || null;
    }

    if (entregaId) {
      const { error: errEp } = await supabase
        .from("entregas_protocolo")
        .update(baseEntrega)
        .eq("id", entregaId);
      if (errEp) avisos.push(`Parada ${baixa.sequencia}: ${errEp.message}`);
      else entregasGravadas += 1;
    } else {
      const { error: errEp } = await supabase
        .from("entregas_protocolo")
        .insert([{ ...baseEntrega, idempotency_key: idempotencyKey }]);
      if (errEp) avisos.push(`Parada ${baixa.sequencia}: ${errEp.message}`);
      else entregasGravadas += 1;
    }

    // delivery_proofs — espelho do App (trigger sincroniza para entregas_protocolo).
    const proofBase: Record<string, unknown> = {
      stop_id: paradaId ? String(paradaId) : String(baixa.sequencia),
      operation_id: alocacaoId,
      driver_id: prestadorId,
      receiver_name: nomeRecebedor,
      receiver_document: documento,
      status: ehDevolucao ? "not_delivered" : "delivered",
      observation: ehDevolucao ? motivo : motivo || null,
      delivered_at: horarioISO,
      os_id: texto(ctx.os.id),
      parada_id: paradaId,
      latitude: lat,
      longitude: lng,
      updated_at: new Date().toISOString(),
    };

    let proofId: string | null = null;
    if (paradaId) {
      const { data: proofExistente } = await supabase
        .from("delivery_proofs")
        .select("id")
        .eq("parada_id", paradaId)
        .limit(1)
        .maybeSingle();
      proofId = texto(proofExistente?.id) || null;
    }

    if (proofId) {
      const { error: errProof } = await supabase
        .from("delivery_proofs")
        .update(proofBase)
        .eq("id", proofId);
      if (errProof) avisos.push(`Parada ${baixa.sequencia} (POD): ${errProof.message}`);
    } else {
      const { error: errProof } = await supabase
        .from("delivery_proofs")
        .insert([{ ...proofBase, idempotency_key: idempotencyKey }]);
      if (errProof) avisos.push(`Parada ${baixa.sequencia} (POD): ${errProof.message}`);
    }
  } else if (!alocacaoId) {
    avisos.push(`Parada ${baixa.sequencia}: OS sem alocação vinculada — POD oficial não espelhado.`);
  } else {
    avisos.push(`Parada ${baixa.sequencia}: alocação sem prestador — POD oficial não espelhado.`);
  }

  // delivery_proofs também é gravado mesmo sem alocação (best-effort).
  if (!alocacaoId && paradaId) {
    const proofSemAloc: Record<string, unknown> = {
      stop_id: String(paradaId),
      receiver_name: recebedor || (ehDevolucao ? "Insucesso na entrega" : "Baixa operacional TMS"),
      receiver_document: documento,
      status: ehDevolucao ? "not_delivered" : "delivered",
      observation: ehDevolucao ? motivo : motivo || null,
      delivered_at: horarioISO,
      os_id: texto(ctx.os.id),
      parada_id: paradaId,
    };
    const { data: proofExistente } = await supabase
      .from("delivery_proofs")
      .select("id")
      .eq("parada_id", paradaId)
      .limit(1)
      .maybeSingle();
    if (texto(proofExistente?.id)) {
      await supabase.from("delivery_proofs").update(proofSemAloc).eq("id", proofExistente?.id);
    } else {
      await supabase.from("delivery_proofs").insert([proofSemAloc]);
    }
  }

  return { paradaId, entregasGravadas };
}

async function registrarHistoricoOS(
  ctx: ContextoOS,
  modo: ModoFinalizacaoOS,
  dataHoraFinal: string,
  operadorNome: string,
  observacaoEncerramento: string,
  baixas: ParadaBaixaInput[],
  recebedorGeral: string,
): Promise<void> {
  const total = baixas.length;
  const entregues = baixas.filter((b) => b.status === "entregue").length;
  const devolucoes = total - entregues;
  const resumo = [
    `Baixa manual pelo operador TMS (${modo === "rapida" ? "modo rápido" : "modo detalhado"}).`,
    total > 0 ? `${entregues} entregue(s) · ${devolucoes} devolução(ões)/insucesso(s).` : "",
    recebedorGeral ? `Recebedor geral: ${recebedorGeral}.` : "",
    observacaoEncerramento ? `Observação: ${observacaoEncerramento}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  try {
    await supabase.from("os_historico").insert([
      {
        os_id: ctx.os.id,
        ordem_servico_id: ctx.os.id,
        acao: "Baixa manual pelo operador TMS",
        status_novo: "finalizada",
        usuario: operadorNome,
        descricao: `${resumo} Concluída em ${formatarDataHoraBR(dataHoraFinal)}.`,
      },
    ]);
  } catch (e) {
    console.warn("[finalizacaoOS] Histórico da OS não registrado:", e);
  }
}

async function executarFinalizacao(
  ctx: ContextoOS,
  modo: ModoFinalizacaoOS,
  dataHoraFinal: string,
  baixas: ParadaBaixaInput[],
  opcoes: {
    recebedorGeral: string;
    kmFinal: number | null;
    observacaoEncerramento: string;
    operadorNome: string;
  },
): Promise<ResultadoFinalizacaoOS> {
  const { recebedorGeral, kmFinal, observacaoEncerramento, operadorNome } = opcoes;
  const avisos: string[] = [];
  const osId = texto(ctx.os.id);

  if (texto(ctx.os.status).toLowerCase() === "cancelada") {
    throw new Error("OS cancelada não pode ser finalizada.");
  }

  // 1) Atualiza a OS para finalizada (trigger M80 propaga financeiro).
  const observacaoLinha = observacaoEncerramento
    ? `[Baixa Manual TMS ${formatarDataHoraBR(dataHoraFinal)}] ${observacaoEncerramento}`
    : "";
  const observacoesAtuais = texto(ctx.os.observacoes_gerais);
  const observacoesNovas = observacaoLinha
    ? `${observacoesAtuais}${observacoesAtuais ? "\n" : ""}${observacaoLinha}`
    : observacoesAtuais || null;

  const updateOS: Record<string, unknown> = {
    status: "finalizada",
    updated_at: dataHoraFinal,
    observacoes_gerais: observacoesNovas,
  };
  if (recebedorGeral) updateOS.recebedor_nome = recebedorGeral;

  const { error: osErr } = await supabase
    .from("ordens_servico")
    .update(updateOS)
    .eq("id", osId);
  if (osErr) throw new Error(`Falha ao finalizar a OS: ${osErr.message}`);

  // 2) Alocação vinculada → finalizado (fallback concluida).
  const resumoParadas = baixas.map((b) => ({
    sequencia: b.sequencia,
    status: b.status,
    recebedor: texto(b.recebedor) || null,
    documento: texto(b.documento) || null,
    horario: isoDeDataHora(b.horario),
    motivo: texto(b.motivo) || null,
  }));
  const { atualizadas, avisos: avisosAloc } = await atualizarAlocacoesFinalizadas(
    ctx,
    dataHoraFinal,
    kmFinal,
    observacaoEncerramento,
    operadorNome,
    modo,
    resumoParadas,
  );
  avisos.push(...avisosAloc);

  // 3) Baixa individual em rota_paradas + entregas_protocolo + delivery_proofs.
  let entregasGravadas = 0;
  for (const baixa of baixas) {
    const resp = await aplicarBaixaParada(ctx, baixa, dataHoraFinal, operadorNome, avisos);
    entregasGravadas += resp.entregasGravadas;
  }

  // 4) Histórico de auditoria da OS.
  await registrarHistoricoOS(
    ctx,
    modo,
    dataHoraFinal,
    operadorNome,
    observacaoEncerramento,
    baixas,
    recebedorGeral,
  );

  return {
    sucesso: true,
    osId,
    modo,
    paradasProcessadas: baixas.length,
    alocacoesAtualizadas: atualizadas,
    entregasGravadas,
    avisos,
  };
}

/** Modo 1 — Finalização Rápida (Baixa Direta). */
export async function finalizarOSModoRapido(
  input: FinalizarOSRapidaInput,
): Promise<ResultadoFinalizacaoOS> {
  const ctx = await carregarContextoOS(input.osId);
  const dataHoraFinal = isoDeDataHora(input.dataHoraConclusao);
  const operadorNome = texto(input.operadorNome) || "Operador TMS";
  const recebedorGeral = texto(input.recebedorGeral);
  const kmFinal = numeroOuNull(input.kmFinal);
  const observacao = texto(input.observacaoEncerramento);

  const base = ctx.paradasDb.length > 0 ? ctx.paradasDb : ctx.paradasVirtual;
  const cards = mapearParadasParaCard(base);
  const alvos = cards.filter((c) => !tipoEhColeta(c.tipo));
  const selecionadas = alvos.length > 0 ? alvos : cards;

  const baixas: ParadaBaixaInput[] = selecionadas.map((card) => ({
    paradaId: card.id,
    sequencia: card.sequencia,
    tipo: card.tipo,
    endereco: card.endereco,
    destinatario: card.destinatario,
    status: "entregue",
    recebedor: recebedorGeral || "Baixa operacional TMS",
    documento: "",
    horario: dataHoraFinal,
    motivo: observacao || "",
  }));

  if (baixas.length === 0) {
    // Sem paradas cadastradas: grava POD geral para o Relatório Executivo.
    const alocId = uuidValido(ctx.alocacaoPrincipal?.id);
    const prestadorId =
      uuidValido(ctx.alocacaoPrincipal?.prestador_id) ||
      uuidValido(ctx.os.prestador_id) ||
      uuidValido(ctx.os.prestador);
    const nomeRecebedor = recebedorGeral || "Baixa operacional TMS";

    if (alocId && prestadorId) {
      const { error: errEp } = await supabase.from("entregas_protocolo").insert([
        {
          alocacao_id: alocId,
          prestador_id: prestadorId,
          ordem_servico_id: uuidValido(ctx.os.id),
          nome_recebedor: nomeRecebedor,
          observacao: observacao || null,
          data_hora_entrega: dataHoraFinal,
          status: "entregue",
        },
      ]);
      if (errEp) console.warn("[finalizacaoOS] POD geral não gravado:", errEp.message);
    }
    const { error: errProof } = await supabase.from("delivery_proofs").insert([
      {
        operation_id: alocId,
        driver_id: prestadorId,
        receiver_name: nomeRecebedor,
        status: "delivered",
        observation: observacao || null,
        delivered_at: dataHoraFinal,
        os_id: texto(ctx.os.id),
        idempotency_key: `tms-baixa-manual:os:${texto(ctx.os.id)}`,
      },
    ]);
    if (errProof) console.warn("[finalizacaoOS] delivery_proofs geral não gravado:", errProof.message);
  }

  return executarFinalizacao(ctx, "rapida", dataHoraFinal, baixas, {
    recebedorGeral,
    kmFinal,
    observacaoEncerramento: observacao,
    operadorNome,
  });
}

/** Modo 2 — Finalização Detalhada por Endereço. */
export async function finalizarOSModoDetalhado(
  input: FinalizarOSDetalhadaInput,
): Promise<ResultadoFinalizacaoOS> {
  const ctx = await carregarContextoOS(input.osId);
  const operadorNome = texto(input.operadorNome) || "Operador TMS";
  const observacao = texto(input.observacaoEncerramento);
  const paradas = Array.isArray(input.paradas) ? input.paradas : [];
  if (paradas.length === 0) {
    throw new Error("Nenhuma parada informada para a finalização detalhada.");
  }

  let maiorHorario = 0;
  for (const p of paradas) {
    const seq = p.sequencia || 0;
    if (p.status === "devolucao" && !texto(p.motivo)) {
      throw new Error(`Informe o motivo da devolução/insucesso na parada ${seq}.`);
    }
    if (p.status === "entregue" && !texto(p.recebedor)) {
      throw new Error(`Informe o nome de quem recebeu na parada ${seq}.`);
    }
    const ts = new Date(isoDeDataHora(p.horario)).getTime();
    if (Number.isFinite(ts) && ts > maiorHorario) maiorHorario = ts;
  }
  const dataHoraFinal = maiorHorario > 0 ? new Date(maiorHorario).toISOString() : new Date().toISOString();

  return executarFinalizacao(ctx, "detalhada", dataHoraFinal, paradas, {
    recebedorGeral: "",
    kmFinal: null,
    observacaoEncerramento: observacao,
    operadorNome,
  });
}
