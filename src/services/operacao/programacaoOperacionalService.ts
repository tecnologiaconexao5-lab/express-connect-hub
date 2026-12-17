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
import { buscarTemposReaisAlocacao, type TemposOperacionaisReais } from "@/services/escala/escalaTemposService";
import { buscarComprovanteOS, type ComprovanteOSResumo, type PontoComprovanteOS } from "@/services/comprovantes/comprovantesService";
import { resolverUrlMidiaOperacional } from "@/services/documentos/documentoStorageService";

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

// ---------------------------------------------------------------------------
// Relatório Executivo da Operação — leitura consolidada e em tempo real
// ---------------------------------------------------------------------------

export interface RelatorioExecutivoInput {
  alocacaoId: string;
  osId?: string | null;
  osNumero?: string | null;
  codigoAlocacao?: string | null;
}

export interface RelatorioExecutivoTimelineItem {
  id: string;
  tipo: string;
  titulo: string;
  descricao: string | null;
  dataHora: string | null;
  origem: string | null;
}

export interface RelatorioExecutivoChecklistItem {
  id: string;
  etapa: string;
  titulo: string;
  rigor: string;
  concluido: boolean;
  horario: string | null;
  fotoUrl: string | null;
  valor: string | null;
}

export interface RelatorioExecutivoOcorrencia {
  id: string;
  descricao: string;
  status: string | null;
  protocolo: string | null;
  dataHora: string | null;
  tipo?: string | null;
  severidade?: string | null;
  prioridade?: string | null;
  origem?: string | null;
  parada?: string | null;
  evidenciaUrls?: string[];
}

export interface RelatorioExecutivoJornada {
  agendado: string | null;
  chegadaReal: string | null;
  inicioCarregamento: string | null;
  fimCarregamento: string | null;
  saidaRota: string | null;
  encerramento: string | null;
  kmInicial: number | null;
  kmFinal: number | null;
  kmRodado: number | null;
}

export interface RelatorioExecutivoMidia {
  url: string;
  label: string;
  dataHora?: string | null;
  categoria?: string | null;
}

export interface RelatorioExecutivoDados {
  alocacao: Record<string, unknown>;
  os: Record<string, unknown> | null;
  tempos: TemposOperacionaisReais | null;
  checklist: RelatorioExecutivoChecklistItem[];
  comprovante: ComprovanteOSResumo | null;
  pontosFallback: PontoComprovanteOS[];
  ocorrencias: RelatorioExecutivoOcorrencia[];
  timeline: RelatorioExecutivoTimelineItem[];
  jornada: RelatorioExecutivoJornada;
  midiasExtras: RelatorioExecutivoMidia[];
  fotosCarga: RelatorioExecutivoMidia[];
  eventos: Array<Record<string, unknown>>;
  paradas: Array<Record<string, unknown>>;
  codigoAlocacao: string | null;
}

type LinhaRel = Record<string, unknown>;

const REL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function relTxt(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v).trim();
}

function relObj(v: unknown): LinhaRel {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as LinhaRel;
  if (typeof v === "string" && v.trim()) {
    try {
      const parsed = JSON.parse(v);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as LinhaRel;
    } catch {
      return {};
    }
  }
  return {};
}

function relNum(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function relBool(v: unknown): boolean {
  if (typeof v === "boolean") return v;
  const t = relTxt(v).toLowerCase();
  return t === "true" || t === "1" || t === "sim" || t === "ok" || t === "concluido" || t === "concluído" || t === "marcado";
}

export function parseInstanteOperacao(valor: string | null | undefined): Date | null {
  const bruto = relTxt(valor);
  if (!bruto) return null;
  const semTimezone = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(bruto);
  const normalizado = bruto.includes(" ") ? bruto.replace(" ", "T") : bruto;
  const d = new Date(semTimezone ? `${normalizado}-03:00` : normalizado);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatarHoraOperacao(valor: string | null | undefined): string {
  const bruto = relTxt(valor);
  if (/^\d{2}:\d{2}/.test(bruto)) return bruto.slice(0, 5);
  const d = parseInstanteOperacao(bruto);
  if (!d) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatarDataHoraOperacao(valor: string | null | undefined): string {
  const d = parseInstanteOperacao(valor);
  if (!d) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(d);
}

const CHECKLIST_ROTULOS: Record<string, string> = {
  pneus: "Pneus",
  calibragem: "Calibragem",
  pneus_calibragem: "Pneus / Calibragem",
  pneus_calibrados: "Pneus / Calibragem",
  farois: "Faróis",
  setas: "Setas",
  luzes: "Luzes",
  farois_setas: "Faróis / Setas",
  farois_setas_luzes: "Faróis / Setas / Luzes",
  bau: "Baú",
  bau_carga: "Baú / Carga",
  limpeza: "Limpeza",
  temperatura: "Temperatura",
  bau_limpeza_temperatura: "Baú / Limpeza / Temperatura",
  crlv: "CRLV",
  cnh: "CNH",
  documentos: "Documentos",
  crlv_cnh: "CRLV / CNH",
  oleo: "Óleo",
  agua: "Água",
  freios: "Freios",
  cintos: "Cintos",
  extintor: "Extintor",
  pneus_ok: "Pneus / Calibragem",
  higiene: "Higiene",
  conservacao: "Conservação",
  seguranca: "Segurança",
};

function formatarTituloChecklist(chave: string): string {
  const normalizado = relTxt(chave)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (CHECKLIST_ROTULOS[normalizado]) return CHECKLIST_ROTULOS[normalizado];
  const partes = normalizado.split(/_+/).filter(Boolean);
  if (partes.length === 0) return "Item de checklist";
  return partes
    .map((parte) => parte.charAt(0).toUpperCase() + parte.slice(1))
    .join(" / ");
}

function formatarValorChecklist(chave: string, valor: unknown): string {
  if (typeof valor === "boolean") return valor ? "OK" : "Pendente";
  const bruto = relTxt(valor);
  if (!bruto) return "";
  const baixo = bruto.toLowerCase();
  if (["true", "sim", "ok", "concluido", "concluído", "1", "marcado", "regular"].includes(baixo)) return "OK";
  if (["false", "nao", "não", "pendente", "0", "incompleto"].includes(baixo)) return "Pendente";
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(bruto)) {
    return formatarDataHoraOperacao(bruto).replace(",", "");
  }
  if (/(^|_)(em|em_iso)$/.test(chave.toLowerCase()) && /^\d{4}-\d{2}-\d{2}/.test(bruto)) {
    return formatarDataHoraOperacao(bruto).replace(",", "");
  }
  return bruto;
}

export function minutosEntreOperacao(
  inicio: string | null | undefined,
  fim: string | null | undefined,
): number | null {
  const aTxt = relTxt(inicio);
  const bTxt = relTxt(fim);
  if (/^\d{2}:\d{2}/.test(aTxt) && /^\d{2}:\d{2}/.test(bTxt)) {
    const paraMin = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
    const diff = paraMin(bTxt) - paraMin(aTxt);
    return diff >= 0 ? diff : null;
  }
  const a = parseInstanteOperacao(aTxt);
  const b = parseInstanteOperacao(bTxt);
  if (!a || !b) return null;
  const diff = Math.round((b.getTime() - a.getTime()) / 60000);
  return diff >= 0 ? diff : null;
}

function extrairUrlsFotos(valor: unknown): string[] {
  if (!valor) return [];
  if (typeof valor === "string") {
    const t = valor.trim();
    if (!t) return [];
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        return extrairUrlsFotos(JSON.parse(t));
      } catch {
        return [t];
      }
    }
    return [t];
  }
  if (Array.isArray(valor)) {
    return valor.flatMap((item) => {
      if (typeof item === "string") return [item.trim()].filter(Boolean);
      const o = relObj(item);
      const url = relTxt(o.url || o.foto_url || o.foto || o.src || o.path);
      return url ? [url] : [];
    });
  }
  const o = relObj(valor);
  const url = relTxt(o.url || o.foto_url || o.foto || o.src || o.path);
  return url ? [url] : [];
}

async function buscarLinhasOpcionais(tabela: string, coluna: string, valor: string): Promise<LinhaRel[]> {
  if (!valor) return [];
  try {
    const consulta = supabase.from(tabela).select("*").eq(coluna, valor).limit(500);
    const { data, error } = await consulta;
    if (error) return [];
    return (data || []) as unknown as LinhaRel[];
  } catch {
    return [];
  }
}

function rotuloTimelineEvento(tipo: string): string | null {
  const mapa: Record<string, string> = {
    operation_accepted: "Aceite da Operação",
    escala_alocacao_aceita: "Aceite da Operação",
    arrived_pickup: "Chegada no CD",
    loading_started: "Foto da Carga / Início do Carregamento",
    loading_finished: "Carregamento Concluído",
    km_registered: "KM Inicial Registrado",
    route_started: "Início da Rota",
    arrived_delivery: "Chegada na Entrega",
    delivery_completed: "Baixa da Parada",
    operation_finished: "Encerramento",
    checklist_executado: "Checklist Diário",
    foto_carga: "Foto da Carga",
    documento_assinado: "Assinatura / Canhoto",
    ocorrencia_reportada: "Ocorrência Reportada",
  };
  return mapa[tipo] || null;
}

function descreverEvento(ev: LinhaRel): string | null {
  const payload = relObj(ev.payload);
  const interno = relObj(payload.payload);
  const partes: string[] = [];
  const recebedor = relTxt(interno.recebedor || interno.nome_recebedor || payload.recebedor);
  const km = relNum(interno.km_inicial ?? payload.km_inicial);
  const recebidoPor = relTxt(interno.recebido_por);
  const motivo = relTxt(interno.motivo || payload.motivo);
  if (recebedor) partes.push(`Recebedor: ${recebedor}`);
  if (recebidoPor) partes.push(`Recebido por: ${recebidoPor}`);
  if (km !== null) partes.push(`KM: ${km}`);
  if (motivo) partes.push(`Motivo: ${motivo}`);
  const etapa = relTxt(payload.etapa || interno.etapa);
  if (partes.length === 0 && etapa) partes.push(etapa);
  return partes.length > 0 ? partes.join(" · ") : null;
}

export async function buscarRelatorioExecutivoOperacao(
  input: RelatorioExecutivoInput,
): Promise<RelatorioExecutivoDados> {
  const alocacaoIdEntrada = relTxt(input.alocacaoId);
  const cacheUrls = new Map<string, Promise<string | null>>();
  const assinarUrl = async (valor: unknown): Promise<string | null> => {
    const bruto = relTxt(valor);
    if (!bruto) return null;
    if (!cacheUrls.has(bruto)) cacheUrls.set(bruto, resolverUrlMidiaOperacional(bruto));
    return cacheUrls.get(bruto) || null;
  };

  let alocRow: LinhaRel | null = null;
  if (alocacaoIdEntrada) {
    if (REL_UUID_RE.test(alocacaoIdEntrada)) {
      const { data } = await supabase.from("alocacoes_escala").select("*").eq("id", alocacaoIdEntrada).maybeSingle();
      alocRow = (data as unknown as LinhaRel) || null;
    }
    if (!alocRow) {
      const { data } = await supabase
        .from("alocacoes_escala")
        .select("*")
        .eq("codigo_alocacao", input.codigoAlocacao || alocacaoIdEntrada)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      alocRow = (data as unknown as LinhaRel) || null;
    }
  }

  const alocacaoId = relTxt(alocRow?.id) || alocacaoIdEntrada;
  const codigoAlocacao = relTxt(alocRow?.codigo_alocacao || input.codigoAlocacao) || null;
  const metaAloc = relObj(alocRow?.metadata);
  const appMeta = relObj(metaAloc.app_motorista);
  const checklistVeiculo = relObj(metaAloc.checklist_veiculo || metaAloc.checklistVeiculo);
  const osMeta = relObj(osRow?.metadata);
  const osAppMeta = relObj(osMeta.app_motorista);

  let osId = relTxt(input.osId || alocRow?.ordem_servico_id || metaAloc.ordem_servico_id || metaAloc.os_id);
  let osRow: LinhaRel | null = null;
  if (osId && REL_UUID_RE.test(osId)) {
    const { data } = await supabase.from("ordens_servico").select("*").eq("id", osId).maybeSingle();
    osRow = (data as unknown as LinhaRel) || null;
  }
  if (!osRow) {
    const numeroOs = relTxt(input.osNumero || metaAloc.numero_os || metaAloc.os_numero || metaAloc.os);
    if (numeroOs) {
      const { data } = await supabase
        .from("ordens_servico")
        .select("*")
        .eq("numero", numeroOs)
        .maybeSingle();
      osRow = (data as unknown as LinhaRel) || null;
      if (osRow?.id) osId = relTxt(osRow.id);
    }
  }
  if (!osRow && osId && !REL_UUID_RE.test(osId)) {
    const { data } = await supabase.from("ordens_servico").select("*").eq("numero", osId).maybeSingle();
    osRow = (data as unknown as LinhaRel) || null;
    if (osRow?.id) osId = relTxt(osRow.id);
  }

  const idsEventos = [alocacaoId, osId].filter((v) => v && REL_UUID_RE.test(v));

  const buscarParadas = async (): Promise<LinhaRel[]> => {
    const consultas: Array<Promise<{ data: unknown }>> = [];
    if (alocacaoId && REL_UUID_RE.test(alocacaoId)) {
      consultas.push(Promise.resolve(supabase.from("rota_paradas").select("*").eq("alocacao_id", alocacaoId).order("sequencia", { ascending: true })));
    }
    if (osId && REL_UUID_RE.test(osId)) {
      consultas.push(Promise.resolve(supabase.from("rota_paradas").select("*").eq("os_id", osId).order("sequencia", { ascending: true })));
    }
    const respostas = await Promise.all(consultas.map(async (p) => (await p)?.data));
    const mapa = new Map<string, LinhaRel>();
    for (const lista of respostas) {
      for (const item of (Array.isArray(lista) ? lista : []) as LinhaRel[]) {
        const id = relTxt(item.id);
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => (relNum(a.sequencia) || 0) - (relNum(b.sequencia) || 0));
  };

  const buscarChecklistRespostas = async (): Promise<LinhaRel[]> => {
    const listas: LinhaRel[][] = [];
    if (alocacaoId) {
      const { data } = await supabase
        .from("alocacao_checklist_respostas")
        .select("id, alocacao_id, modelo_id, item_id, etapa, concluido, valor_resposta, foto_url, protocolo, respondido_por, respondido_em, created_at")
        .eq("alocacao_id", alocacaoId)
        .order("created_at", { ascending: true });
      listas.push((data || []) as unknown as LinhaRel[]);
      listas.push(await buscarLinhasOpcionais("checklist_respostas", "alocacao_id", alocacaoId));
      listas.push(await buscarLinhasOpcionais("checklist_execucoes", "alocacao_id", alocacaoId));
    }
    const mapa = new Map<string, LinhaRel>();
    for (const lista of listas) {
      for (const row of lista) {
        const chave = relTxt(row.id) || `${relTxt(row.item_id)}:${relTxt(row.created_at || row.respondido_em)}`;
        if (chave && !mapa.has(chave)) mapa.set(chave, row);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarEntregasProtocolo = async (paradaIds: string[]): Promise<LinhaRel[]> => {
    const consultas: Array<Promise<unknown>> = [];
    if (alocacaoId && REL_UUID_RE.test(alocacaoId)) {
      consultas.push(supabase.from("entregas_protocolo").select("*").eq("alocacao_id", alocacaoId).order("created_at", { ascending: false }));
    }
    if (osId && REL_UUID_RE.test(osId)) {
      consultas.push(supabase.from("entregas_protocolo").select("*").eq("ordem_servico_id", osId).order("created_at", { ascending: false }));
    }
    if (paradaIds.length > 0) {
      consultas.push(supabase.from("entregas_protocolo").select("*").in("parada_id", paradaIds).order("created_at", { ascending: false }));
    }
    const respostas = await Promise.all(consultas.map(async (p) => (await p as { data?: unknown })?.data));
    const mapa = new Map<string, LinhaRel>();
    for (const lista of respostas) {
      for (const item of (Array.isArray(lista) ? lista : []) as LinhaRel[]) {
        const id = relTxt(item.id);
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarDeliveryProofs = async (paradaIds: string[]): Promise<LinhaRel[]> => {
    const consultas: Array<Promise<unknown>> = [];
    if (alocacaoId) {
      consultas.push(supabase.from("delivery_proofs").select("*").eq("operation_id", alocacaoId).order("delivered_at", { ascending: false }));
      consultas.push(supabase.from("delivery_proofs").select("*").eq("rota_id", alocacaoId).order("delivered_at", { ascending: false }));
    }
    if (osId) {
      consultas.push(supabase.from("delivery_proofs").select("*").eq("os_id", osId).order("delivered_at", { ascending: false }));
    }
    if (paradaIds.length > 0) {
      consultas.push(supabase.from("delivery_proofs").select("*").in("parada_id", paradaIds).order("delivered_at", { ascending: false }));
    }
    const respostas = await Promise.all(consultas.map(async (p) => (await p as { data?: unknown })?.data));
    const mapa = new Map<string, LinhaRel>();
    for (const lista of respostas) {
      for (const item of (Array.isArray(lista) ? lista : []) as LinhaRel[]) {
        const id = relTxt(item.id);
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarPorColunasOpcionais = async (
    tabela: string,
    colunas: string[],
    valor: string,
  ): Promise<LinhaRel[]> => {
    if (!valor) return [];
    const listas = await Promise.all(colunas.map((coluna) => buscarLinhasOpcionais(tabela, coluna, valor)));
    const mapa = new Map<string, LinhaRel>();
    for (const lista of listas) {
      for (const item of lista) {
        const id = relTxt(item.id) || `${relTxt(item.parada_id || item.sequencia)}:${relTxt(item.url || item.foto_url || item.foto || item.path)}:${relTxt(item.created_at)}`;
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarParadaComprovantes = async (paradaIds: string[]): Promise<LinhaRel[]> => {
    const tarefas: Array<Promise<LinhaRel[]>> = [];
    if (alocacaoId) {
      tarefas.push(buscarPorColunasOpcionais("parada_comprovantes", ["alocacao_id", "alocacaoId"], alocacaoId));
    }
    if (osId) {
      tarefas.push(buscarPorColunasOpcionais("parada_comprovantes", ["os_id", "ordem_servico_id"], osId));
    }
    if (paradaIds.length > 0) {
      tarefas.push(buscarLinhasOpcionais("parada_comprovantes", "parada_id", paradaIds[0]));
    }
    const listas = await Promise.all(tarefas);
    const mapa = new Map<string, LinhaRel>();
    for (const lista of listas) {
      for (const item of lista) {
        const id = relTxt(item.id) || `${relTxt(item.parada_id)}:${relTxt(item.url || item.foto_url || item.foto || item.path)}`;
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarViagemEvidencias = async (): Promise<LinhaRel[]> => {
    const tarefas: Array<Promise<LinhaRel[]>> = [];
    if (alocacaoId) {
      tarefas.push(buscarPorColunasOpcionais("viagem_evidencias", ["alocacao_id", "alocacaoId"], alocacaoId));
    }
    if (osId) {
      tarefas.push(buscarPorColunasOpcionais("viagem_evidencias", ["os_id", "ordem_servico_id"], osId));
    }
    const listas = await Promise.all(tarefas);
    const mapa = new Map<string, LinhaRel>();
    for (const lista of listas) {
      for (const item of lista) {
        const id = relTxt(item.id) || `${relTxt(item.tipo || item.categoria)}:${relTxt(item.url || item.foto_url || item.foto || item.path)}`;
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values());
  };

  const buscarEventos = async (): Promise<LinhaRel[]> => {
    const mapa = new Map<string, LinhaRel>();
    if (idsEventos.length > 0) {
      const { data } = await supabase
        .from("eventos_oficiais")
        .select("id, event_type, entity_type, entity_id, entity_number, payload, metadata, created_at, source")
        .in("entity_id", idsEventos)
        .order("created_at", { ascending: true })
        .limit(500);
      for (const ev of (data || []) as unknown as LinhaRel[]) {
        const id = relTxt(ev.id) || `${relTxt(ev.event_type)}:${relTxt(ev.created_at)}`;
        if (!mapa.has(id)) mapa.set(id, ev);
      }
    }
    if (osId && !REL_UUID_RE.test(osId)) {
      const { data } = await supabase
        .from("eventos_oficiais")
        .select("id, event_type, entity_type, entity_id, entity_number, payload, metadata, created_at, source")
        .eq("entity_number", osId)
        .order("created_at", { ascending: true })
        .limit(500);
      for (const ev of (data || []) as unknown as LinhaRel[]) {
        const id = relTxt(ev.id) || `${relTxt(ev.event_type)}:${relTxt(ev.created_at)}`;
        if (!mapa.has(id)) mapa.set(id, ev);
      }
    }
    const extras: LinhaRel[][] = [];
    if (alocacaoId) extras.push(await buscarLinhasOpcionais("eventos_operacionais", "alocacao_id", alocacaoId));
    if (osId) extras.push(await buscarLinhasOpcionais("eventos_operacionais", "os_id", osId));
    for (const lista of extras) {
      for (const ev of lista) {
        const id = relTxt(ev.id) || `${relTxt(ev.event_type || ev.tipo)}:${relTxt(ev.created_at || ev.data_hora)}`;
        if (!mapa.has(id)) mapa.set(id, ev);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => {
      const da = parseInstanteOperacao(relTxt(a.created_at || a.data_hora || a.created_at))?.getTime() || 0;
      const db = parseInstanteOperacao(relTxt(b.created_at || b.data_hora || b.created_at))?.getTime() || 0;
      return da - db;
    });
  };

  const buscarOcorrenciasTabela = async (): Promise<LinhaRel[]> => {
    const mapa = new Map<string, LinhaRel>();
    const consultas: Array<Promise<{ data: unknown }>> = [];
    if (alocacaoId && REL_UUID_RE.test(alocacaoId)) {
      consultas.push(
        Promise.resolve(
          supabase
            .from("ocorrencias")
            .select("*")
            .eq("alocacao_id", alocacaoId)
            .order("created_at", { ascending: false })
            .limit(200),
        ),
      );
    }
    if (osId && REL_UUID_RE.test(osId)) {
      consultas.push(
        Promise.resolve(
          supabase
            .from("ocorrencias")
            .select("*")
            .eq("os_id", osId)
            .order("created_at", { ascending: false })
            .limit(200),
        ),
      );
    }
    if (consultas.length === 0) return [];
    try {
      const respostas = await Promise.all(consultas.map(async (p) => (await p)?.data));
      for (const lista of respostas) {
        for (const item of (Array.isArray(lista) ? lista : []) as LinhaRel[]) {
          const id = relTxt(item.id);
          if (id && !mapa.has(id)) mapa.set(id, item);
        }
      }
    } catch {
      return [];
    }
    return Array.from(mapa.values());
  };

  const paradasRota = await buscarParadas();
  const paradasOsOpcionais = await (async (): Promise<LinhaRel[]> => {
    const listas: LinhaRel[][] = [];
    if (osId) {
      listas.push(await buscarPorColunasOpcionais("os_paradas", ["os_id", "ordem_servico_id"], osId));
    }
    if (alocacaoId) {
      listas.push(await buscarPorColunasOpcionais("os_paradas", ["alocacao_id", "alocacaoId"], alocacaoId));
    }
    const mapa = new Map<string, LinhaRel>();
    for (const lista of listas) {
      for (const item of lista) {
        const id = relTxt(item.id) || `${relTxt(item.sequencia)}:${relTxt(item.endereco || item.destinatario)}`;
        if (id && !mapa.has(id)) mapa.set(id, item);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => (relNum(a.sequencia) || 0) - (relNum(b.sequencia) || 0));
  })();
  const paradas = paradasRota.length > 0 ? paradasRota : paradasOsOpcionais;
  const paradaIds = paradas.map((p) => relTxt(p.id)).filter((id) => id && REL_UUID_RE.test(id));
  const [respostas, entregasRaw, proofsRaw, eventosRaw, tempos, ocorrenciasTabela, paradaComprovantesRaw, viagemEvidenciasRaw] = await Promise.all([
    buscarChecklistRespostas(),
    buscarEntregasProtocolo(paradaIds),
    buscarDeliveryProofs(paradaIds),
    buscarEventos(),
    buscarTemposReaisAlocacao(alocacaoId).catch(() => null),
    buscarOcorrenciasTabela(),
    buscarParadaComprovantes(paradaIds),
    buscarViagemEvidencias(),
  ]);
  if (paradaComprovantesRaw.length > 0) {
    entregasRaw.push(...paradaComprovantesRaw);
  }
  let comprovante: ComprovanteOSResumo | null = null;
  if (osId && REL_UUID_RE.test(osId)) {
    comprovante = await buscarComprovanteOS(osId, relTxt(input.osNumero || alocRow?.os_numero || metaAloc.numero_os)).catch(() => null);
  }

  const itemIds = [...new Set(respostas.map((r) => relTxt(r.item_id)).filter(Boolean))];
  const itensMap = new Map<string, LinhaRel>();
  if (itemIds.length > 0) {
    const { data: itens } = await supabase
      .from("checklist_modelo_itens")
      .select("id, etapa, titulo, rigor, exige_foto, ordem")
      .in("id", itemIds);
    for (const item of (itens || []) as unknown as LinhaRel[]) {
      itensMap.set(relTxt(item.id), item);
    }
  }

  const checklist: RelatorioExecutivoChecklistItem[] = [];
  for (const r of respostas) {
    const item = itensMap.get(relTxt(r.item_id)) || {};
    const foto = await assinarUrl(r.foto_url);
    checklist.push({
      id: relTxt(r.id) || `resp-${checklist.length + 1}`,
      etapa: relTxt(item.etapa || r.etapa) || "execucao",
      titulo: relTxt(item.titulo || r.titulo || r.descricao || r.item) || "Item de checklist",
      rigor: relTxt(item.rigor) || "informativo",
      concluido: r.concluido === undefined ? relBool(r.status) : relBool(r.concluido),
      horario: relTxt(r.respondido_em || r.created_at || r.data_hora) || null,
      fotoUrl: foto,
      valor: relTxt(r.valor_resposta || r.resposta || r.observacao) || null,
    });
  }

  const fotoChecklist = await assinarUrl(checklistVeiculo.foto_url || checklistVeiculo.foto_veiculo_url);
  const horarioChecklist = relTxt(checklistVeiculo.registrado_em || appMeta.cheguei_coleta_em) || null;
  const chavesIgnoradasChecklist = new Set([
    "foto_url",
    "foto_veiculo_url",
    "foto",
    "fotos",
    "url",
    "registrado_em",
    "atualizado_em",
    "created_at",
    "updated_at",
  ]);
  let idxChecklistMeta = 0;
  for (const [chave, valorBruto] of Object.entries(checklistVeiculo)) {
    if (chavesIgnoradasChecklist.has(chave)) continue;
    const valor =
      valorBruto && typeof valorBruto === "object" && !Array.isArray(valorBruto)
        ? (() => {
            const obj = relObj(valorBruto);
            return obj.status ?? obj.ok ?? obj.concluido ?? obj.valor ?? obj.valor_resposta ?? null;
          })()
        : valorBruto;
    if (valor === null || valor === undefined || valor === "" || typeof valor === "object") continue;
    const titulo = formatarTituloChecklist(chave);
    const temChecklistTabela = checklist.some(
      (c) => c.titulo.toLowerCase() === titulo.toLowerCase(),
    );
    if (temChecklistTabela) continue;
    idxChecklistMeta += 1;
    const concluido = !/^(false|nao|não|nǜo|pendente|0)$/i.test(String(valor).trim());
    checklist.push({
      id: `meta-checklist-${idxChecklistMeta}-${chave}`,
      etapa: "veiculo",
      titulo,
      rigor: "obrigatorio",
      concluido,
      horario: horarioChecklist,
      fotoUrl: fotoChecklist,
      valor: formatarValorChecklist(chave, valor),
    });
  }

  const resolverPonto = async (
    base: Partial<PontoComprovanteOS> & { sequencia: number; tipo: string; rotulo: string },
    protocolo?: LinhaRel,
    proof?: LinhaRel,
    parada?: LinhaRel,
  ): Promise<PontoComprovanteOS> => {
    const prov = protocolo || {};
    const prf = proof || {};
    const par = parada || {};
    const metaParada = relObj(par.metadata);
    const fotosParada = extrairUrlsFotos(par.fotos);
    const statusBruto = relTxt(prov.status || prf.status || par.status || "pendente");
    const observacao = relTxt(
      prov.observacao || prf.observation || par.ocorrencia || par.observacoes || base.observacao,
    ) || null;
    const tipoComprovante = relTxt(prf.tipo_comprovante || metaParada.tipo_comprovante) || null;
    const dataHoraChegada = relTxt(
      prov.data_hora_chegada ||
        prf.arrived_at ||
        prf.chegada_em ||
        par.data_hora_chegada ||
        par.chegada_em ||
        metaParada.data_hora_chegada ||
        metaParada.chegada_em ||
        metaParada.foto_chegada_em ||
        base.dataHoraChegada,
    ) || null;
    const dataHoraEntrega = relTxt(
      prov.data_hora_entrega || prf.delivered_at || par.data_entrega || par.data_hora || base.dataHoraEntrega || base.dataHora,
    ) || null;
    const dataHora = dataHoraEntrega;
    const permanenciaMin = minutosEntreOperacao(dataHoraChegada, dataHoraEntrega);
    const ehDevolucao = /devolu|nao_entregue|nǜo_entregue|not_delivered|recus/i.test(
      `${statusBruto} ${observacao || ""} ${tipoComprovante || ""}`,
    );

    const evidenciasBrutas: Array<{ url: string; label: string }> = [];
    const pushEv = (url: unknown, label: string) => {
      const u = relTxt(url);
      if (u) evidenciasBrutas.push({ url: u, label });
    };
    pushEv(
      prov.foto_chegada_url ||
        prf.foto_chegada_url ||
        prf.foto_chegada_entrega_url ||
        par.foto_chegada_url ||
        par.foto_chegada_entrega_url ||
        metaParada.foto_chegada_url ||
        metaParada.foto_chegada_entrega_url ||
        metaParada.foto_chegada_destino_url,
      "Foto de Chegada",
    );
    pushEv(prov.foto_entrega_url, ehDevolucao ? "Comprovante de Devolução" : "Foto da Entrega / Mercadoria");
    pushEv(prf.photo_url, ehDevolucao ? "Comprovante de Devolução" : "Foto da Entrega / Mercadoria");
    pushEv(par.foto_entrega_url || metaParada.foto_entrega_url || metaParada.foto_carregamento_url, ehDevolucao ? "Comprovante de Devolução" : "Foto da Entrega / Mercadoria");
    for (const url of fotosParada) {
      pushEv(url, ehDevolucao ? "Comprovante de Devolução" : "Foto da Entrega / Mercadoria");
    }
    for (const ev of base.evidencia || []) {
      if (ev.url) pushEv(ev.url, ev.label || "Evidência");
    }
    for (const ev of base.evidencia || []) {
      if (ev.url) pushEv(ev.url, ev.label || "Evidência");
    }
    const canhotoFrenteRaw = relTxt(
      prov.foto_canhoto_url || prf.foto_canhoto_url || prf.canhoto_frente_url || par.pod_url || par.assinatura_url,
    );
    const canhotoVersoRaw = relTxt(prf.canhoto_verso_url || metaParada.canhoto_verso_url);
    pushEv(prov.foto_canhoto_url || prf.foto_canhoto_url || prf.canhoto_frente_url, "Canhoto / NF Assinada — Frente");
    pushEv(prf.canhoto_verso_url, "Canhoto / NF Assinada — Verso");
    pushEv(par.pod_url, "Canhoto / NF Assinada — Frente");
    const assinaturaRaw = relTxt(prov.assinatura_url || prf.signature_url || par.assinatura_url);
    pushEv(assinaturaRaw, "Assinatura Digital na Tela");

    const vistosEv = new Set<string>();
    const evidencia: Array<{ url: string; label: string }> = [];
    for (const ev of evidenciasBrutas) {
      const urlAssinada = await assinarUrl(ev.url);
      if (!urlAssinada) continue;
      const chave = `${ev.label}|${urlAssinada}`;
      if (vistosEv.has(chave)) continue;
      vistosEv.add(chave);
      evidencia.push({ url: urlAssinada, label: ev.label });
    }

    const canhotoFrenteUrl = await assinarUrl(canhotoFrenteRaw);
    const canhotoVersoUrl = await assinarUrl(canhotoVersoRaw);
    const statusConcluido = /entreg|deliver|conclu|baixa|realiz|finaliz/i.test(statusBruto) || Boolean(dataHora);
    const chegouParada = /chegou|cheguei|no_local|em_local|arrived/i.test(
      `${statusBruto} ${metaParada.chegada_em || ""}`,
    ) || Boolean(dataHoraChegada);
    const statusLabel = ehDevolucao
      ? "Devolvido"
      : /delivered_with_note/i.test(statusBruto)
        ? "Entregue com ressalva"
        : /not_delivered|nao_entregue/i.test(statusBruto)
          ? "Devolvido"
          : /entreg|deliver|conclu|baixa/i.test(statusBruto)
            ? "Entregue"
            : chegouParada
              ? "Chegou"
              : /ocorr|falha|recus/i.test(statusBruto)
                ? "OcorrǦncia"
                : "Aguardando";

    return {
      sequencia: base.sequencia,
      tipo: base.tipo,
      rotulo: base.rotulo,
      nomeLocal: relTxt(par.destinatario || par.cliente_nome || base.nomeLocal) || null,
      logradouro: relTxt(par.logradouro || par.endereco || base.logradouro),
      numero: relTxt(par.numero || base.numero),
      bairro: relTxt(par.bairro || base.bairro),
      cidade: relTxt(par.cidade || base.cidade),
      uf: relTxt(par.uf || base.uf),
      cep: relTxt(par.cep || base.cep),
      enderecoCompleto:
        base.enderecoCompleto ||
        [relTxt(par.endereco || par.logradouro), relTxt(par.numero), relTxt(par.bairro), relTxt(par.cidade), relTxt(par.uf)]
          .filter(Boolean)
          .join(", ") ||
        "Endereço não informado",
      statusConcluido,
      statusLabel,
      numeroNota: relTxt(par.numero_nota || par.nota_fiscal || metaParada.numero_nota) || null,
      numeroPedido: relTxt(par.numero_pedido || par.pedido || metaParada.numero_pedido) || null,
      recebedor: relTxt(prov.nome_recebedor || prf.receiver_name || par.recebedor || par.destinatario || base.recebedor) || null,
      documentoRecebedor: relTxt(prov.documento_recebedor || prf.receiver_document || base.documentoRecebedor) || null,
      parentesco: relTxt(prov.receiver_relationship || prf.receiver_relationship || base.parentesco) || null,
      dataHora,
      dataHoraChegada,
      dataHoraEntrega,
      permanenciaMin,
      observacao,
      evidencia,
      podId: relTxt(prov.id || prf.id || base.podId) || null,
      tipoComprovante,
      canhotoFrenteUrl,
      canhotoVersoUrl,
      canhotoFisicoDevolvido: Boolean(prf.canhoto_fisico_devolvido ?? base.canhotoFisicoDevolvido ?? false),
      canhotoDevolvidoPor: relTxt(prf.canhoto_devolvido_por || base.canhotoDevolvidoPor) || null,
      canhotoDevolvidoEm: relTxt(prf.canhoto_devolvido_em || base.canhotoDevolvidoEm) || null,
      latitude: relNum(prov.latitude) ?? relNum(prf.latitude) ?? relNum(par.latitude_fim) ?? relNum(par.latitude) ?? base.latitude ?? null,
      longitude: relNum(prov.longitude) ?? relNum(prf.longitude) ?? relNum(par.longitude_fim) ?? relNum(par.longitude) ?? base.longitude ?? null,
      foraGeofence: prov.fora_geofence === true || base.foraGeofence === true,
      distanciaMetros: relNum(prov.distancia_parada_metros) ?? base.distanciaMetros ?? null,
      justificativaGeofence: relTxt(prov.justificativa_geofence || base.justificativaGeofence) || null,
    };
  };

  const evidenciasViagemPorParada = new Map<string, Array<{ url: string; label: string }>>();
  for (const ev of viagemEvidenciasRaw) {
    const urls = extrairUrlsFotos(ev.url ?? ev.foto_url ?? ev.foto ?? ev.path ?? ev.storage_path);
    if (urls.length === 0) continue;
    const label = relTxt(ev.titulo || ev.descricao || ev.label || ev.tipo || ev.categoria) || "Evidência da Parada";
    const chaves = [
      relTxt(ev.parada_id || ev.stop_id) ? `id:${relTxt(ev.parada_id || ev.stop_id)}` : "",
      relTxt(ev.sequencia || ev.stop_sequence || ev.ordem) ? `seq:${relTxt(ev.sequencia || ev.stop_sequence || ev.ordem)}` : "",
    ].filter(Boolean);
    for (const chave of chaves) {
      const atual = evidenciasViagemPorParada.get(chave) || [];
      for (const url of urls) {
        if (!atual.some((item) => item.url === url)) atual.push({ url, label });
      }
      evidenciasViagemPorParada.set(chave, atual);
    }
  }

  const pontosPorParada: PontoComprovanteOS[] = [];
  let contadorEntrega = 0;
  for (let idx = 0; idx < paradas.length; idx += 1) {
    const par = paradas[idx];
    const paradaId = relTxt(par.id);
    const sequencia = relNum(par.sequencia) ?? idx + 1;
    const metaParada = relObj(par.metadata);
    const tipoParada = relTxt(par.tipo || metaParada.tipo_parada).toLowerCase();
    const ehColeta = /coleta|retirada|origem/.test(tipoParada) || (paradas.length > 1 && sequencia === 1 && !/entrega/.test(tipoParada) && relTxt(par.cliente_nome) === "Origem do Cliente");
    if (!ehColeta) contadorEntrega += 1;
    const protocolo = entregasRaw.find((e) => relTxt(e.parada_id) === paradaId) || entregasRaw.find((e) => relTxt(e.alocacao_id) === alocacaoId && relNum(e.sequencia) === sequencia);
    const proof = proofsRaw.find((p) => relTxt(p.parada_id) === paradaId)
      || proofsRaw.find((p) => relTxt(p.stop_id) === paradaId)
      || proofsRaw.find((p) => relTxt(p.stop_id) === String(sequencia));
    const rotulo = ehColeta ? "Coleta" : `Entrega ${contadorEntrega}`;
    const endereco = [relTxt(par.endereco || par.logradouro), relTxt(par.numero), relTxt(par.bairro), relTxt(par.cidade), relTxt(par.uf)].filter(Boolean).join(", ");
    const base: Partial<PontoComprovanteOS> & { sequencia: number; tipo: string; rotulo: string } = {
      sequencia,
      tipo: ehColeta ? "coleta" : "entrega",
      rotulo,
      nomeLocal: relTxt(par.destinatario || par.cliente_nome) || null,
      logradouro: relTxt(par.logradouro || par.endereco),
      numero: relTxt(par.numero),
      bairro: relTxt(par.bairro),
      cidade: relTxt(par.cidade),
      uf: relTxt(par.uf),
      cep: relTxt(par.cep),
      enderecoCompleto: endereco || "Endereço não informado",
      observacao: relTxt(par.ocorrencia || par.observacoes) || null,
      evidencia: [
        ...(evidenciasViagemPorParada.get(`id:${paradaId}`) || []),
        ...(evidenciasViagemPorParada.get(`seq:${sequencia}`) || []),
      ],
    };
    pontosPorParada.push(await resolverPonto(base, protocolo, proof, par));
  }

  const paradasComPod = new Set(
    pontosPorParada.filter((p) => p.podId || p.recebedor || p.evidencia.length > 0).map((p) => p.sequencia),
  );
  if (pontosPorParada.length === 0 || paradasComPod.size === 0) {
    const proofsSemParada = [...entregasRaw, ...proofsRaw].filter((item) => {
      const pid = relTxt(item.parada_id);
      return !pid || !paradas.some((p) => relTxt(p.id) === pid);
    });
    const idsVistos = new Set<string>();
    for (const item of proofsSemParada) {
      const chave = relTxt(item.id);
      if (chave && idsVistos.has(chave)) continue;
      if (chave) idsVistos.add(chave);
      const sequencia = pontosPorParada.length + 1;
      const ehProtocolo = "nome_recebedor" in item || "documento_recebedor" in item;
      const ponto = await resolverPonto(
        {
          sequencia,
          tipo: "entrega",
          rotulo: `Parada ${sequencia}`,
          enderecoCompleto: "Endereço não informado",
        },
        ehProtocolo ? item : undefined,
        ehProtocolo ? undefined : item,
      );
      pontosPorParada.push(ponto);
    }
  }

  if (comprovante?.pontos?.length) {
    if (pontosPorParada.length === 0) {
      for (const cp of comprovante.pontos) {
        pontosPorParada.push({
          ...cp,
          evidencia: await Promise.all(
            (cp.evidencia || []).map(async (ev) => ({ ...ev, url: (await assinarUrl(ev.url)) || ev.url })),
          ),
          canhotoFrenteUrl: (await assinarUrl(cp.canhotoFrenteUrl)) || cp.canhotoFrenteUrl,
          canhotoVersoUrl: (await assinarUrl(cp.canhotoVersoUrl)) || cp.canhotoVersoUrl,
        });
      }
    } else {
      for (const ponto of pontosPorParada) {
        const cp = comprovante.pontos.find((c) => c.sequencia === ponto.sequencia)
          || comprovante.pontos.find((c) => c.enderecoCompleto && c.enderecoCompleto === ponto.enderecoCompleto);
        if (!cp) continue;
        if (!ponto.recebedor) ponto.recebedor = cp.recebedor;
        if (!ponto.documentoRecebedor) ponto.documentoRecebedor = cp.documentoRecebedor;
        if (!ponto.parentesco) ponto.parentesco = cp.parentesco;
        if (!ponto.dataHora) ponto.dataHora = cp.dataHora;
        if (!ponto.observacao) ponto.observacao = cp.observacao;
        if (!ponto.canhotoFrenteUrl) ponto.canhotoFrenteUrl = cp.canhotoFrenteUrl;
        if (!ponto.canhotoVersoUrl) ponto.canhotoVersoUrl = cp.canhotoVersoUrl;
        if (!ponto.latitude) ponto.latitude = cp.latitude;
        if (!ponto.longitude) ponto.longitude = cp.longitude;
        if (!ponto.podId) ponto.podId = cp.podId;
        if (!ponto.tipoComprovante) ponto.tipoComprovante = cp.tipoComprovante;
        const existentes = new Set(ponto.evidencia.map((e) => `${e.label}|${e.url}`));
        for (const ev of cp.evidencia || []) {
          const url = (await assinarUrl(ev.url)) || ev.url;
          const chave = `${ev.label}|${url}`;
          if (!existentes.has(chave)) {
            existentes.add(chave);
            ponto.evidencia.push({ url, label: ev.label });
          }
        }
      }
    }
  }

  pontosPorParada.forEach((p, i) => {
    if (!p.sequencia) p.sequencia = i + 1;
  });

  const ocorrenciasMap = new Map<string, RelatorioExecutivoOcorrencia>();
  const pushOcorrencia = (item: RelatorioExecutivoOcorrencia) => {
    const chave = item.id || `${item.descricao}:${item.dataHora || ""}`;
    if (!ocorrenciasMap.has(chave)) ocorrenciasMap.set(chave, item);
  };

  for (const p of paradas) {
    if (!relTxt(p.ocorrencia) && !/devolu|ocorr|falha|recus|nao_entregue|não_entregue/i.test(relTxt(p.status))) continue;
    const metaParada = relObj(p.metadata);
    pushOcorrencia({
      id: relTxt(p.id) || `oc-${relTxt(p.sequencia)}`,
      descricao: relTxt(p.ocorrencia) || `Status da parada: ${relTxt(p.status)}`,
      status: relTxt(p.status) || null,
      protocolo: relTxt(p.nota_fiscal) || relTxt(metaParada.protocolo) || null,
      dataHora: relTxt(p.data_hora || p.data_entrega) || null,
      tipo: /devolu|nao_entregue|não_entregue/i.test(relTxt(p.status)) ? "devolucao" : "parada",
      severidade: /devolu|nao_entregue|não_entregue|recus/i.test(relTxt(p.status)) ? "alta" : "media",
      origem: "motorista_app",
      parada: relTxt(p.sequencia) ? `Parada ${relTxt(p.sequencia)}` : relTxt(p.destinatario || p.cliente_nome) || null,
    });
  }

  for (const o of ocorrenciasTabela) {
    const id = relTxt(o.id) || `ocorrencia-${relTxt(o.created_at)}`;
    const metadata = relObj(o.metadata);
    const evidencias = Array.isArray(o.evidencias) ? (o.evidencias as unknown[]) : [];
    const evidenciaUrls = evidencias
      .map((ev) => {
        if (typeof ev === "string") return ev;
        const obj = relObj(ev);
        return relTxt(obj.url || obj.foto_url || obj.path);
      })
      .filter(Boolean);
    pushOcorrencia({
      id,
      descricao: relTxt(o.descricao) || relTxt(o.tipo) || "Ocorrência reportada pelo motorista",
      status: relTxt(o.status) || null,
      protocolo: relTxt(metadata.protocolo || metadata.protocolo_id) || null,
      dataHora: relTxt(o.created_at) || null,
      tipo: relTxt(o.tipo) || null,
      severidade: relTxt(o.severidade) || null,
      prioridade: relTxt(o.prioridade) || null,
      origem: relTxt(metadata.origem || metadata.source) || "app_motorista",
      parada: relTxt(metadata.parada || metadata.sequencia)
        ? `Parada ${relTxt(metadata.sequencia || metadata.parada)}`
        : relTxt(metadata.destinatario) || null,
      evidenciaUrls,
    });
  }

  const eventosProblema = eventosRaw.filter((ev) => {
    const tipo = relTxt(ev.event_type || (ev as LinhaRel).tipo).toLowerCase();
    const payload = relObj(ev.payload);
    const interno = relObj(payload.payload);
    const textoEvento = [
      tipo,
      relTxt(ev.descricao),
      relTxt(payload.tipo),
      relTxt(interno.tipo),
      relTxt(payload.categoria),
      relTxt(interno.categoria),
      relTxt(payload.descricao),
      relTxt(interno.descricao),
      relTxt(payload.motivo),
      relTxt(interno.motivo),
      relTxt(payload.observacao),
      relTxt(interno.observacao),
    ].join(" ");
    return /ocorrencia_reportada|problema|insucesso|entrega[_ ]?parcial|parcial|not_delivered|nao_entregue|não_entregue|recus|avaria|falta[_ ]?volume|devolu/i.test(
      textoEvento,
    );
  });
  for (const ev of eventosProblema) {
    const payload = relObj(ev.payload);
    const interno = relObj(payload.payload);
    const idEvento = relTxt(ev.id) || `${relTxt(ev.event_type)}:${relTxt(ev.created_at)}`;
    if (ocorrenciasMap.has(idEvento)) continue;
    const tipoBruto = relTxt(interno.tipo || payload.tipo || ev.event_type);
    const descricao =
      relTxt(interno.descricao || interno.motivo || interno.observacao) ||
      relTxt(payload.descricao || payload.motivo || payload.observacao || payload.titulo) ||
      relTxt(ev.descricao) ||
      (tipoBruto ? `Ocorrência reportada: ${tipoBruto}` : "Ocorrência reportada pelo motorista");
    pushOcorrencia({
      id: `evento:${idEvento}`,
      descricao,
      status: relTxt(ev.status || payload.status || interno.status) || "aberta",
      protocolo: relTxt(payload.protocolo || interno.protocolo || payload.protocolo_id) || null,
      dataHora: relTxt(ev.created_at || payload.data_hora) || null,
      tipo: tipoBruto || "ocorrencia",
      severidade: relTxt(payload.severidade || interno.severidade) || "alta",
      prioridade: relTxt(payload.prioridade || interno.prioridade) || "alta",
      origem: relTxt(ev.source) || "app_motorista",
      parada: relTxt(payload.sequencia || interno.sequencia)
        ? `Parada ${relTxt(payload.sequencia || interno.sequencia)}`
        : relTxt(payload.destinatario || interno.destinatario) || null,
      evidenciaUrls: extrairUrlsFotos(payload.evidencias || payload.fotos || interno.fotos),
    });
  }

  const ocorrencias = Array.from(ocorrenciasMap.values()).sort((a, b) => {
    const da = parseInstanteOperacao(a.dataHora)?.getTime() || 0;
    const db = parseInstanteOperacao(b.dataHora)?.getTime() || 0;
    return db - da;
  });

  // Separa eventos de aplicativo dos eventos internos do TMS.
  const eventosApp = eventosRaw.filter((ev) => {
    const source = relTxt(ev.source).toLowerCase();
    if (source === "app_motorista" || source === "app_prestador") return true;
    const tipo = relTxt(ev.event_type);
    return Boolean(rotuloTimelineEvento(tipo)) && source !== "trigger" && source !== "sistema";
  });

  const tsEvento = (tipo: string): string | null => {
    const ev = eventosApp.find((e) => relTxt(e.event_type) === tipo) || eventosRaw.find((e) => relTxt(e.event_type) === tipo);
    return ev ? relTxt(ev.created_at || ev.data_hora) || null : null;
  };

  const kmMeta = relObj(metaAloc.km);
  const kmInicial = relNum(kmMeta.inicial) ?? relNum(metaAloc.kmInicial) ?? relNum(appMeta.km_inicial) ?? relNum(alocRow?.km_inicial);
  const kmFinal = relNum(kmMeta.final) ?? relNum(metaAloc.kmFinal) ?? relNum(appMeta.km_final) ?? relNum(alocRow?.km_final);
  const kmRodado =
    relNum(kmMeta.rodados) ??
    relNum(metaAloc.kmRodados) ??
    relNum(alocRow?.km_rodados) ??
    relNum(alocRow?.km_realizados) ??
    (kmFinal !== null && kmInicial !== null && kmFinal >= kmInicial ? kmFinal - kmInicial : null);

  const chegadaRealRaw =
    appMeta.chegada_origem_em ||
    metaAloc.chegada_origem_em ||
    appMeta.cheguei_coleta_em ||
    alocRow?.horario_chegada_real ||
    metaAloc.tempoChegadaPatio ||
    tempos?.chegadaOrigem ||
    tsEvento("arrived_pickup");
  const inicioCarregamentoRaw =
    appMeta.carregamento_iniciado_em ||
    appMeta.inicio_carregamento_em ||
    alocRow?.horario_inicio_carregamento ||
    metaAloc.tempoInicioCarregamento ||
    tempos?.inicioCarregamento ||
    tsEvento("loading_started");
  const fimCarregamentoRaw =
    appMeta.carregamento_finalizado_em ||
    appMeta.fim_carregamento_em ||
    alocRow?.horario_fim_carregamento ||
    metaAloc.tempoFimCarregamento ||
    tempos?.fimCarregamento ||
    tsEvento("loading_finished");
  const saidaRotaRaw =
    appMeta.saida_origem_em ||
    metaAloc.saida_origem_em ||
    appMeta.saiu_rota_em ||
    alocRow?.horario_saida_real ||
    metaAloc.tempoSaidaRua ||
    tempos?.saidaRota ||
    tsEvento("route_started");

  const jornada: RelatorioExecutivoJornada = {
    agendado: relTxt(alocRow?.horario_inicio || metaAloc.horarioInicio || alocRow?.horario_saida) || null,
    chegadaReal: relTxt(chegadaRealRaw) || null,
    inicioCarregamento: relTxt(inicioCarregamentoRaw) || null,
    fimCarregamento: relTxt(fimCarregamentoRaw) || null,
    saidaRota: relTxt(saidaRotaRaw) || null,
    encerramento:
      relTxt(alocRow?.data_finalizacao || alocRow?.horario_fim_real || metaAloc.tempoFinalizacaoEntregas || tempos?.finalizacao || tsEvento("operation_finished")) || null,
    kmInicial,
    kmFinal,
    kmRodado,
  };

  const timelineMap = new Map<string, RelatorioExecutivoTimelineItem>();
  const addTimeline = (
    chave: string,
    tipo: string,
    titulo: string,
    dataHora: string | null | undefined,
    descricao?: string | null,
    origem?: string | null,
  ) => {
    const dt = relTxt(dataHora);
    if (!dt) return;
    if (timelineMap.has(chave)) return;
    timelineMap.set(chave, {
      id: chave,
      tipo,
      titulo,
      descricao: descricao || null,
      dataHora: dt,
      origem: origem || "app_motorista",
    });
  };

  for (const ev of eventosApp) {
    const tipo = relTxt(ev.event_type);
    const titulo = rotuloTimelineEvento(tipo) || tipo.replace(/[._]/g, " ");
    addTimeline(
      `event:${tipo}`,
      tipo,
      titulo,
      relTxt(ev.created_at || ev.data_hora) || null,
      descreverEvento(ev),
      relTxt(ev.source) || null,
    );
  }

  addTimeline("aceite", "operation_accepted", "Aceite da Operação", appMeta.aceite_em || alocRow?.data_aceite || tsEvento("operation_accepted"), null, "app_motorista");
  addTimeline("chegada_cd", "arrived_pickup", "Chegada no CD", appMeta.cheguei_coleta_em || alocRow?.horario_chegada_real || metaAloc.tempoChegadaPatio || tsEvento("arrived_pickup"), null, "app_motorista");
  addTimeline("checklist_diario", "checklist_diario", "Checklist Diário", horarioChecklist, `${checklist.filter((c) => c.concluido).length}/${checklist.length} itens concluídos`, "app_motorista");
  addTimeline("foto_carga_inicio", "loading_started", "Foto da Carga / Início do Carregamento", appMeta.carregamento_iniciado_em || alocRow?.horario_inicio_carregamento || tsEvento("loading_started"), null, "app_motorista");
  addTimeline("carregamento_fim", "loading_finished", "Carregamento Concluído", appMeta.carregamento_finalizado_em || alocRow?.horario_fim_carregamento || tsEvento("loading_finished"), null, "app_motorista");
  addTimeline("km_inicial", "km_registered", "KM Inicial Registrado", appMeta.km_inicial_registrado_em || tsEvento("km_registered"), kmInicial !== null ? `KM inicial: ${kmInicial}` : null, "app_motorista");
  addTimeline("inicio_rota", "route_started", "Início da Rota", appMeta.saiu_rota_em || alocRow?.horario_saida_real || tsEvento("route_started"), null, "app_motorista");
  for (const p of pontosPorParada) {
    const descricao = [
      p.recebedor ? `Recebedor: ${p.recebedor}` : null,
      p.documentoRecebedor ? `Documento: ${p.documentoRecebedor}` : null,
      p.statusLabel ? `Status: ${p.statusLabel}` : null,
    ].filter(Boolean).join(" · ");
    addTimeline(
      `parada:${p.sequencia}:${p.dataHora || "sem-hora"}`,
      /devolu/i.test(`${p.statusLabel} ${p.observacao || ""}`) ? "devolucao" : "parada",
      /devolu/i.test(`${p.statusLabel} ${p.observacao || ""}`)
        ? `Devolução — ${p.rotulo}`
        : `Chegada / Baixa — ${p.rotulo}`,
      p.dataHora,
      descricao || null,
      "app_motorista",
    );
  }
  addTimeline("encerramento", "operation_finished", "Encerramento", alocRow?.data_finalizacao || alocRow?.horario_fim_real || metaAloc.tempoFinalizacaoEntregas || tsEvento("operation_finished"), null, "app_motorista");

  const timeline = Array.from(timelineMap.values()).sort((a, b) => {
    const da = parseInstanteOperacao(a.dataHora)?.getTime() || Number.MAX_SAFE_INTEGER;
    const db = parseInstanteOperacao(b.dataHora)?.getTime() || Number.MAX_SAFE_INTEGER;
    return da - db;
  });

  const horarioFotoChegada =
    relTxt(
      appMeta.foto_chegada_em ||
        appMeta.foto_chegada_capturada_em ||
        appMeta.chegada_origem_em ||
        appMeta.cheguei_coleta_em ||
        osAppMeta.foto_chegada_em ||
        osAppMeta.chegada_origem_em,
    ) || null;
  const horarioFotoCarga =
    relTxt(
      appMeta.foto_coleta_capturada_em ||
        appMeta.foto_coleta_em ||
        appMeta.foto_carga_em ||
        appMeta.foto_carregamento_em ||
        appMeta.carregamento_finalizado_em ||
        appMeta.carregamento_iniciado_em ||
        osAppMeta.foto_coleta_capturada_em ||
        osAppMeta.foto_carga_em ||
        osAppMeta.foto_carregamento_em ||
        osAppMeta.carregamento_finalizado_em ||
        alocRow?.horario_fim_carregamento ||
        metaAloc.tempoFimCarregamento ||
        metaAloc.tempoInicioCarregamento ||
        inicioCarregamentoRaw,
    ) || null;
  const horarioFotoKmInicial = relTxt(appMeta.foto_km_inicial_em || appMeta.km_inicial_registrado_em) || null;
  const horarioFotoKmFinal = relTxt(appMeta.foto_km_final_em || appMeta.km_final_informado_em) || null;

  const fotoChegadaApp =
    appMeta.foto_chegada_url ||
    appMeta.foto_chegada_cd_url ||
    osAppMeta.foto_chegada_url ||
    osAppMeta.foto_chegada_cd_url ||
    alocRow?.foto_chegada ||
    (alocRow as LinhaRel | null)?.foto_chegada_url;
  const fotoCargaApp =
    appMeta.foto_coleta_url ||
    appMeta.foto_carga_url ||
    appMeta.foto_carregamento_url ||
    appMeta.foto_veiculo_carregado_url ||
    osAppMeta.foto_coleta_url ||
    osAppMeta.foto_carga_url ||
    osAppMeta.foto_carregamento_url ||
    osAppMeta.foto_veiculo_carregado_url ||
    alocRow?.foto_carregamento ||
    alocRow?.foto_carga ||
    alocRow?.foto_coleta;

  const midiasBrutas: Array<{ url: unknown; label: string; dataHora?: string | null; categoria?: string }> = [
    { url: fotoChegadaApp, label: "Chegada no Pátio / CD", dataHora: horarioFotoChegada, categoria: "chegada" },
    { url: fotoCargaApp, label: "Foto do Veículo Carregado / Carga", dataHora: horarioFotoCarga, categoria: "carga" },
    { url: appMeta.foto_km_inicial_url, label: "Foto do KM Inicial", dataHora: horarioFotoKmInicial, categoria: "km" },
    { url: appMeta.foto_km_final_url, label: "Foto do KM Final", dataHora: horarioFotoKmFinal, categoria: "km" },
    {
      url: checklistVeiculo.foto_url || checklistVeiculo.foto_veiculo_url,
      label: "Foto do Veículo (Checklist)",
      dataHora: horarioChecklist,
      categoria: "checklist",
    },
  ];
  for (const url of extrairUrlsFotos(
    appMeta.fotos_carga ||
      appMeta.fotos_coleta ||
      appMeta.fotos ||
      osAppMeta.fotos_carga ||
      osAppMeta.fotos_coleta ||
      osAppMeta.fotos ||
      osMeta.fotos_carga ||
      osMeta.fotos_coleta ||
      osMeta.fotos ||
      alocRow?.fotos_carga ||
      alocRow?.foto_carregamento,
  )) {
    midiasBrutas.push({ url, label: "Foto do Veículo Carregado / Carga", dataHora: horarioFotoCarga, categoria: "carga" });
  }
  for (const url of extrairUrlsFotos(alocRow?.fotos_entrega)) {
    midiasBrutas.push({ url, label: "Foto da Entrega da Operação", categoria: "entrega" });
  }
  for (const ev of viagemEvidenciasRaw) {
    const urls = extrairUrlsFotos(ev.url ?? ev.foto_url ?? ev.foto ?? ev.path ?? ev.storage_path);
    const tipoEv = relTxt(ev.tipo || ev.categoria || ev.evento || ev.label).toLowerCase();
    if (urls.length === 0) continue;
    const categoria = /carga|carreg|veiculo|veículo|coleta/.test(tipoEv)
      ? "carga"
      : /chegada|cheguei/.test(tipoEv)
        ? "chegada"
        : /checklist/.test(tipoEv)
          ? "checklist"
          : "evidencia";
    const label = /carga|carreg|veiculo|veículo|coleta/.test(tipoEv)
      ? "Foto do Veículo Carregado / Carga"
      : /chegada|cheguei/.test(tipoEv)
        ? "Chegada no Pátio / CD"
        : relTxt(ev.titulo || ev.descricao || ev.tipo || ev.categoria) || "Evidência da Viagem";
    for (const url of urls) {
      midiasBrutas.push({
        url,
        label,
        dataHora: relTxt(ev.data_hora || ev.capturado_em || ev.created_at || ev.registrado_em) || null,
        categoria,
      });
    }
  }
  for (const url of extrairUrlsFotos(alocRow?.fotos_entrega)) {
    midiasBrutas.push({ url, label: "Foto da Entrega da Operação", categoria: "entrega" });
  }
  const midiasExtras: RelatorioExecutivoMidia[] = [];
  const fotosCarga: RelatorioExecutivoMidia[] = [];
  const chavesMidia = new Set<string>();
  for (const m of midiasBrutas) {
    const urlAssinada = await assinarUrl(m.url);
    if (!urlAssinada) continue;
    const chave = `${m.label}|${urlAssinada}`;
    if (chavesMidia.has(chave)) continue;
    chavesMidia.add(chave);
    const midia: RelatorioExecutivoMidia = {
      url: urlAssinada,
      label: m.label,
      dataHora: m.dataHora || null,
      categoria: m.categoria || null,
    };
    midiasExtras.push(midia);
    if (m.categoria === "carga") fotosCarga.push(midia);
  }

  const alocacaoConsolidada: Record<string, unknown> = {
    ...(alocRow || {}),
    id: alocacaoId || relTxt(alocRow?.id),
    metadata: { ...metaAloc, ...relObj(alocRow?.metadata) },
    horarioInicio: relTxt(alocRow?.horario_inicio || metaAloc.horarioInicio) || undefined,
    horarioFim: relTxt(alocRow?.horario_fim || metaAloc.horarioFim) || undefined,
    osId: osId || undefined,
    osNumero: relTxt(osRow?.numero || input.osNumero || metaAloc.numero_os) || undefined,
  };

  return {
    alocacao: alocacaoConsolidada,
    os: osRow,
    tempos,
    checklist,
    comprovante,
    pontosFallback: pontosPorParada,
    ocorrencias,
    timeline,
    jornada,
    midiasExtras,
    fotosCarga,
    eventos: eventosRaw,
    paradas,
    codigoAlocacao,
  };
}
