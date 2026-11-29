import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";
import {
  dispararRastreioWhatsApp,
  marcoDoEventoApp,
  paradaQuerRastreio,
  telefoneRastreioDaParada,
} from "@/services/rastreamento/rastreioWhatsAppService";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface EventoRastreio {
  event_type?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  entity_number?: string | null;
  source?: string | null;
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
}

function parseEnderecos(raw: unknown): Array<Record<string, unknown>> {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function ehEntrega(end: Record<string, unknown>): boolean {
  const t = String(end.tipo ?? end.tipo_parada ?? "").toLowerCase();
  return t.includes("entrega") || t.includes("destino");
}

function escolherParadaRastreio(
  enderecos: Array<Record<string, unknown>>,
): Record<string, unknown> | null {
  if (enderecos.length === 0) return null;
  for (let i = enderecos.length - 1; i >= 0; i--) {
    if (ehEntrega(enderecos[i])) return enderecos[i];
  }
  return enderecos[enderecos.length - 1] || null;
}

function rotuloDestino(parada: Record<string, unknown> | null): string | null {
  if (!parada) return null;
  const bairro = String(parada.bairro ?? "").trim();
  const cidade = String(parada.cidade ?? "").trim();
  if (bairro && cidade) return `${bairro}, ${cidade}`;
  if (cidade) return cidade;
  if (bairro) return bairro;
  const endereco = String(parada.endereco ?? "").trim();
  return endereco || null;
}

function extrairRecebedor(evento: EventoRastreio): string | null {
  const payload = (evento.payload ?? {}) as Record<string, unknown>;
  const interno = (payload["payload"] ?? {}) as Record<string, unknown>;
  const valor =
    interno["recebedor"] ??
    interno["recebedor_nome"] ??
    interno["receiver_name"] ??
    payload["recebedor"] ??
    payload["receiver_name"];
  const texto = String(valor ?? "").trim();
  return texto || null;
}

async function buscarWhatsappCliente(clienteId: unknown): Promise<string | null> {
  const id = String(clienteId ?? "").trim();
  if (!UUID_REGEX.test(id)) return null;
  const { data } = await supabase
    .from("clientes")
    .select("whatsapp,telefone")
    .eq("id", id)
    .maybeSingle();
  const row = data as { whatsapp?: string | null; telefone?: string | null } | null;
  return row?.whatsapp || row?.telefone || null;
}

/**
 * Dispara AUTOMATICAMENTE o rastreio oficial por WhatsApp quando o App do
 * Prestador avança a OS para os marcos:
 *   route_started      → saiu_para_entrega
 *   arrived_delivery   → chegou_no_local
 *   pod_sent / operation_finished → entrega_concluida
 *
 * Somente paradas com "Enviar Rastreio por WhatsApp" ligado são notificadas.
 * A Edge Function `whatsapp-rastreio` deduplica por OS + marco.
 */
export function useRastreioWhatsAppAuto({ habilitado }: { habilitado: boolean }) {
  const emAndamento = useRef<Set<string>>(new Set());
  const processados = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!habilitado) return;

    const processar = async (evento: EventoRastreio) => {
      const marco = marcoDoEventoApp(evento.event_type);
      if (!marco) return;

      const entityNumber = String(evento.entity_number ?? "").trim();
      const payload = (evento.payload ?? {}) as Record<string, unknown>;
      const osId = UUID_REGEX.test(entityNumber)
        ? entityNumber
        : String(payload["os_id"] ?? payload["osId"] ?? "").trim();
      if (!UUID_REGEX.test(osId)) return;

      const dedupeKey = `${osId}:${marco}`;
      if (processados.current.has(dedupeKey) || emAndamento.current.has(dedupeKey)) return;
      emAndamento.current.add(dedupeKey);

      try {
        const { data: osRow } = await supabase
          .from("ordens_servico")
          .select("id,numero,enderecos,cliente")
          .eq("id", osId)
          .maybeSingle();

        if (!osRow) return;
        const os = osRow as {
          id: string;
          numero?: string | null;
          enderecos?: unknown;
          cliente?: string | null;
        };

        const enderecos = parseEnderecos(os.enderecos);
        const parada = escolherParadaRastreio(enderecos);
        if (!parada || !paradaQuerRastreio(parada)) return;

        let telefone = telefoneRastreioDaParada(parada);
        if (!telefone) {
          const whatsappCliente = await buscarWhatsappCliente(os.cliente);
          telefone = telefoneRastreioDaParada(parada, whatsappCliente);
        }
        if (!telefone) return;

        const resultado = await dispararRastreioWhatsApp({
          osId,
          alocacaoId: String(evento.entity_id ?? "").trim() || null,
          marco,
          telefone,
          numeroOS: os.numero || null,
          destino: rotuloDestino(parada),
          janela: (() => {
            const inicio = String(parada.janelaInicio ?? parada.janela_inicio ?? "").trim();
            const fim = String(parada.janelaFim ?? parada.janela_fim ?? "").trim();
            if (inicio && fim) return `${inicio} às ${fim}`;
            return inicio || fim || null;
          })(),
          recebedor: extrairRecebedor(evento),
          hora: evento.created_at || null,
          gerarLink: marco === "saiu_para_entrega",
        });

        if (resultado.ok) processados.current.add(dedupeKey);
      } catch (err) {
        console.warn(
          "[RastreioWhatsAppAuto] Falha ao processar evento:",
          err instanceof Error ? err.message : err,
        );
      } finally {
        emAndamento.current.delete(dedupeKey);
      }
    };

    const channel = supabase
      .channel("rastreio-whatsapp-auto")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "eventos_oficiais" },
        (payload) => {
          void processar((payload.new ?? {}) as EventoRastreio);
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [habilitado]);
}
