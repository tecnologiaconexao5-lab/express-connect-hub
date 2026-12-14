// ============================================================================
// programacaoOperacionalService.ts
//
// Persistência integrada da Programação Operacional + App do Motorista:
//   - grava as paradas em public.rota_paradas (vinculadas à alocação/OS);
//   - atualiza alocacoes_escala (modalidade, enderecos, total_paradas,
//     romaneio_cliente, valor_cliente, valor_prestador, endereco_origem);
//   - dispara notificação em portal_notificacoes (trigger enfileira push);
//   - salva/lista roteiros_planejados usados pelo Roteirizador Web.
// ============================================================================
import { supabase } from "@/lib/supabase";
import type { RomaneioParada } from "./romaneioImportService";
import { formatarEnderecoCompleto } from "./romaneioImportService";

export type ModalidadeRoteiro = "programacao_dedicada" | "roteiro_ecommerce";

export interface OrigemCliente {
  cep?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export type ModoApuracaoKm = "rota" | "app";

/**
 * Regras de execução no App do Motorista. Persistidas em
 * alocacoes_escala.metadata.regras_app e consumidas pelo aplicativo.
 */
export interface RegrasExecucaoApp {
  exigir_foto_canhoto: boolean;
  exigir_assinatura: boolean;
  validar_geofencing: boolean;
  notificar_whatsapp: boolean;
  disponibilizar_app: boolean;
  /** Exige PIN de 4 dígitos informado pelo destinatário na baixa. */
  exigir_pin_entrega: boolean;
  /** "rota" = distância do roteirizador/romaneio; "app" = KM informado pelo prestador. */
  modo_apuracao_km: ModoApuracaoKm;
}

export const REGRAS_EXECUCAO_APP_PADRAO: RegrasExecucaoApp = {
  exigir_foto_canhoto: true,
  exigir_assinatura: true,
  validar_geofencing: true,
  notificar_whatsapp: true,
  disponibilizar_app: true,
  exigir_pin_entrega: false,
  modo_apuracao_km: "app",
};

export interface SalvarRoteiroAlocacaoInput {
  alocacaoId: string;
  osId?: string | null;
  clienteId?: string | null;
  prestadorId?: string | null;
  paradas: RomaneioParada[];
  origem?: OrigemCliente | null;
  romaneio?: string | null;
  modalidade?: ModalidadeRoteiro;
  valorCliente?: number | null;
  valorPrestador?: number | null;
  roteiroPlanejadoId?: string | null;
  notificarMotorista?: boolean;
  tituloNotificacao?: string;
  /** Gera PIN de 4 dígitos por parada quando a regra do App está ativa. */
  exigirPinEntrega?: boolean;
}

export interface ResultadoSalvarRoteiro {
  sucesso: boolean;
  paradasGravadas: number;
  erro?: string;
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function texto(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function normalizarModalidade(qtd: number, informada?: ModalidadeRoteiro): ModalidadeRoteiro {
  if (informada) return informada;
  return qtd > 1 ? "roteiro_ecommerce" : "programacao_dedicada";
}

function enderecoOrigemTexto(origem?: OrigemCliente | null): string {
  if (!origem) return "";
  return [origem.logradouro, origem.numero].filter(Boolean).join(", ") +
    (origem.bairro ? ` - ${origem.bairro}` : "") +
    (origem.cidade ? ` - ${origem.cidade}${origem.uf ? `/${origem.uf}` : ""}` : "");
}

export function romaneioParadaParaRotaParada(
  p: RomaneioParada,
  alocacaoId: string,
  osId: string | null,
  indice: number,
  roteiroPlanejadoId?: string | null,
  exigirPinEntrega?: boolean,
): Record<string, unknown> {
  const temOrigem = !!p.endereco || !!p.cidade || !!p.cep;
  const latitude = (p as RomaneioParada & { latitude?: number | null }).latitude ?? null;
  const longitude = (p as RomaneioParada & { longitude?: number | null }).longitude ?? null;
  const pinEntrega = exigirPinEntrega
    ? p.pin_entrega || String(Math.floor(1000 + Math.random() * 9000))
    : null;
  return {
    alocacao_id: alocacaoId,
    os_id: osId || null,
    roteiro_planejado_id: roteiroPlanejadoId || null,
    sequencia: p.sequencia || indice + 1,
    // Linhas da grade são sempre entregas; a coleta na origem é gerada à parte
    // (linhasOrigem) para não se perder a 1ª entrega quando não há origem.
    tipo: "entrega",
    cliente_nome: p.destinatario || null,
    destinatario: p.destinatario || null,
    contato: p.destinatario || null,
    endereco: temOrigem ? formatarEnderecoCompleto(p) : null,
    logradouro: p.endereco || null,
    numero: p.numero || null,
    complemento: p.complemento || null,
    bairro: p.bairro || null,
    cidade: p.cidade || null,
    uf: p.uf || null,
    cep: p.cep || null,
    latitude,
    longitude,
    peso: num(p.peso_kg),
    volumes: Math.max(0, Math.round(num(p.volumes))),
    nota_fiscal: p.numero_nota || null,
    numero_nota: p.numero_nota || null,
    pedido: p.numero_pedido || null,
    numero_pedido: p.numero_pedido || null,
    valor_nf: num(p.valor_nf),
    distancia_km: num(p.distancia_km),
    frete_item: num(p.frete_item),
    observacoes: p.observacao || null,
    status: "pendente",
    metadata: {
      origem_importacao: "romaneio_ia",
      confianca_leitura: p.confianca_leitura || null,
      campos_pendentes: p.campos_pendentes || [],
      ...(pinEntrega ? { pin_entrega: pinEntrega } : {}),
    },
  };
}

/**
 * Persiste o roteiro completo da alocação + notifica o motorista.
 */
export async function salvarRoteiroDaAlocacao(
  input: SalvarRoteiroAlocacaoInput,
): Promise<ResultadoSalvarRoteiro> {
  if (!input.alocacaoId) return { sucesso: false, paradasGravadas: 0, erro: "Alocação inválida." };

  const paradasValidas = (input.paradas || []).filter(
    (p) => p.destinatario || p.endereco || p.cidade || p.cep || p.numero_nota,
  );

  try {
    // 1) Substitui as paradas da alocação (idempotente por alocacao_id).
    // Se a limpeza falhar, aborta para não duplicar paradas antigas + novas.
    const { error: delErr } = await supabase
      .from("rota_paradas")
      .delete()
      .eq("alocacao_id", input.alocacaoId);
    if (delErr) {
      return {
        sucesso: false,
        paradasGravadas: 0,
        erro: `Falha ao limpar paradas antigas: ${delErr.message}`,
      };
    }

    let gravadas = 0;
    if (paradasValidas.length > 0 || input.origem) {
      const rowsEntregas = paradasValidas.map((p, idx) =>
        romaneioParadaParaRotaParada(p, input.alocacaoId, input.osId || null, idx + (input.origem ? 1 : 0), input.roteiroPlanejadoId, input.exigirPinEntrega),
      );
      // Parada 1 = Coleta na Origem do Cliente (quando informada).
      const linhasOrigem: Record<string, unknown>[] = input.origem
        ? [{
            alocacao_id: input.alocacaoId,
            os_id: input.osId || null,
            roteiro_planejado_id: input.roteiroPlanejadoId || null,
            sequencia: 1,
            tipo: "coleta",
            cliente_nome: "Origem do Cliente",
            destinatario: "Origem do Cliente",
            endereco: enderecoOrigemTexto(input.origem),
            logradouro: input.origem.logradouro || null,
            numero: input.origem.numero || null,
            complemento: input.origem.complemento || null,
            bairro: input.origem.bairro || null,
            cidade: input.origem.cidade || null,
            uf: input.origem.uf || null,
            cep: input.origem.cep || null,
            latitude: input.origem.latitude ?? null,
            longitude: input.origem.longitude ?? null,
            peso: 0,
            volumes: 0,
            status: "pendente",
            metadata: { origem_importacao: "programacao_operacional", tipo_parada: "coleta" },
          }]
        : [];
      const rows = [...linhasOrigem, ...rowsEntregas];
      const { error: insErr } = await supabase.from("rota_paradas").insert(rows);
      if (insErr) return { sucesso: false, paradasGravadas: 0, erro: insErr.message };
      gravadas = rows.length;
    }

    // 2) Atualiza a alocação (separação cliente × prestador e vínculo do roteiro).
    const enderecosJson = [
      ...(input.origem ? [{ tipo: "coleta", ...input.origem }] : []),
      ...paradasValidas.map((p, idx) => ({
        tipo: "entrega",
        sequencia: p.sequencia || idx + 1,
        logradouro: p.endereco,
        numero: p.numero,
        complemento: p.complemento,
        bairro: p.bairro,
        cidade: p.cidade,
        uf: p.uf,
        cep: p.cep,
        destinatario: p.destinatario,
        numero_nota: p.numero_nota,
        volumes: p.volumes,
        peso_kg: p.peso_kg,
        ...(input.exigirPinEntrega ? { pin_entrega: p.pin_entrega || String(Math.floor(1000 + Math.random() * 9000)) } : {}),
      })),
    ];

    const totalParadas = paradasValidas.length + (input.origem ? 1 : 0);
    const update: Record<string, unknown> = {
      modalidade: normalizarModalidade(paradasValidas.length, input.modalidade),
      enderecos: enderecosJson,
      total_paradas: totalParadas,
      romaneio_cliente: input.romaneio || null,
      valor_cliente: num(input.valorCliente),
      valor_prestador: num(input.valorPrestador),
      roteiro_planejado_id: input.roteiroPlanejadoId || null,
      updated_at: new Date().toISOString(),
    };
    if (input.origem) update.endereco_origem = input.origem;
    const origemTxt = enderecoOrigemTexto(input.origem);
    if (origemTxt) update.origem = origemTxt;

    const { error: updErr } = await supabase
      .from("alocacoes_escala")
      .update(update)
      .eq("id", input.alocacaoId);
    if (updErr) {
      return { sucesso: false, paradasGravadas: gravadas, erro: updErr.message };
    }

    // 3) Marca o roteiro planejado como despachado.
    if (input.roteiroPlanejadoId) {
      await supabase
        .from("roteiros_planejados")
        .update({ status: "despachado", updated_at: new Date().toISOString() })
        .eq("id", input.roteiroPlanejadoId);
    }

    // 4) Notificação para o motorista (trigger enfileira push_notificacoes_fila).
    // Idempotente por alocação: salvar/despachar novamente atualiza o comunicado
    // existente em vez de criar duplicatas (e não gera novo push).
    if (input.notificarMotorista !== false && input.prestadorId) {
      const titulo = input.tituloNotificacao || "Nova programação operacional";
      const mensagem = paradasValidas.length > 0
        ? `Você recebeu uma rota com ${paradasValidas.length} parada(s)${input.romaneio ? ` · Romaneio ${input.romaneio}` : ""}.`
        : "Você recebeu uma nova programação operacional.";
      const notifPayload = {
        prestador_id: input.prestadorId,
        tipo: "operacao",
        titulo,
        mensagem,
        canal: "app",
        prioridade: "alta",
        os_id: input.osId || null,
        referencia_id: input.alocacaoId,
        event_type: "rota_alocada",
        origem_tipo: "programacao_operacional",
        origem_id: input.alocacaoId,
        metadata: {
          alocacao_id: input.alocacaoId,
          os_id: input.osId || null,
          total_paradas: paradasValidas.length,
          romaneio: input.romaneio || null,
        },
      };

      const { data: notifExistente, error: findErr } = await supabase
        .from("portal_notificacoes")
        .select("id, prestador_id, titulo, mensagem, os_id")
        .eq("event_type", "rota_alocada")
        .eq("origem_tipo", "programacao_operacional")
        .eq("origem_id", input.alocacaoId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (findErr) {
        console.warn("[programacao] Falha ao verificar notificação existente:", findErr.message);
      }

      if (notifExistente?.id) {
        const mudou =
          notifExistente.prestador_id !== notifPayload.prestador_id ||
          notifExistente.titulo !== notifPayload.titulo ||
          notifExistente.mensagem !== notifPayload.mensagem ||
          (notifExistente.os_id || null) !== notifPayload.os_id;
        if (mudou) {
          const { error: updNotifErr } = await supabase
            .from("portal_notificacoes")
            .update({
              prestador_id: notifPayload.prestador_id,
              titulo: notifPayload.titulo,
              mensagem: notifPayload.mensagem,
              os_id: notifPayload.os_id,
              metadata: notifPayload.metadata,
              updated_at: new Date().toISOString(),
            })
            .eq("id", notifExistente.id);
          if (updNotifErr) {
            console.warn("[programacao] Falha ao atualizar notificação existente:", updNotifErr.message);
          }
        }
      } else if (!findErr) {
        const { error: notifErr } = await supabase.from("portal_notificacoes").insert([notifPayload]);
        if (notifErr) {
          console.warn("[programacao] Falha ao notificar motorista:", notifErr.message);
        }
      } else {
        // Sem permissão de leitura para deduplicar: ainda assim não deixa o App sem aviso.
        const { error: notifErr } = await supabase.from("portal_notificacoes").insert([notifPayload]);
        if (notifErr) {
          console.warn("[programacao] Falha ao notificar motorista:", notifErr.message);
        }
      }
    }

    return { sucesso: true, paradasGravadas: gravadas };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Erro desconhecido.";
    return { sucesso: false, paradasGravadas: 0, erro: msg };
  }
}

// ---------------------------------------------------------------------------
// Roteiros planejados (Roteirizador Web)
// ---------------------------------------------------------------------------
export interface RoteiroPlanejado {
  id: string;
  nome: string;
  cliente_id: string | null;
  prestador_id: string | null;
  veiculo_tipo: string | null;
  placa: string | null;
  data_roteiro: string | null;
  status: string;
  origem: OrigemCliente | Record<string, unknown>;
  distancia_km: number;
  total_paradas: number;
  valor_cliente: number;
  valor_prestador: number;
  romaneio_cliente: string | null;
  paradas: unknown[];
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export async function listarRoteirosPlanejados(limite = 100): Promise<RoteiroPlanejado[]> {
  const { data, error } = await supabase
    .from("roteiros_planejados")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limite);
  if (error) {
    console.warn("[programacao] Falha ao listar roteiros planejados:", error.message);
    return [];
  }
  return (data || []) as RoteiroPlanejado[];
}

export interface SalvarRoteiroPlanejadoInput {
  nome: string;
  clienteId?: string | null;
  prestadorId?: string | null;
  veiculoTipo?: string | null;
  placa?: string | null;
  dataRoteiro?: string | null;
  status?: string;
  origem?: OrigemCliente | null;
  distanciaKm?: number;
  valorCliente?: number;
  valorPrestador?: number;
  romaneioCliente?: string | null;
  paradas: RomaneioParada[];
  metadata?: Record<string, unknown>;
}

export async function salvarRoteiroPlanejado(
  input: SalvarRoteiroPlanejadoInput,
): Promise<{ sucesso: boolean; id?: string; erro?: string }> {
  try {
    const { data, error } = await supabase
      .from("roteiros_planejados")
      .insert([{
        nome: texto(input.nome) || `Roteiro ${new Date().toLocaleDateString("pt-BR")}`,
        cliente_id: input.clienteId || null,
        prestador_id: input.prestadorId || null,
        veiculo_tipo: input.veiculoTipo || null,
        placa: input.placa || null,
        data_roteiro: input.dataRoteiro || new Date().toISOString().slice(0, 10),
        status: input.status || "planejado",
        origem: input.origem || {},
        distancia_km: num(input.distanciaKm),
        total_paradas: input.paradas.length,
        valor_cliente: num(input.valorCliente),
        valor_prestador: num(input.valorPrestador),
        romaneio_cliente: input.romaneioCliente || null,
        paradas: input.paradas,
        metadata: input.metadata || {},
      }])
      .select("id")
      .single();
    if (error) return { sucesso: false, erro: error.message };
    return { sucesso: true, id: data?.id };
  } catch (e) {
    return { sucesso: false, erro: e instanceof Error ? e.message : "Erro desconhecido." };
  }
}

export async function excluirRoteiroPlanejado(id: string): Promise<boolean> {
  const { error } = await supabase.from("roteiros_planejados").delete().eq("id", id);
  if (error) {
    console.warn("[programacao] Falha ao excluir roteiro:", error.message);
    return false;
  }
  return true;
}
