import { useEffect, useRef } from "react";
import { supabase } from "@/lib/supabase";

export interface TabelaRealtimeSpec {
  /** Nome da tabela em public. */
  table: string;
  /** Filtro opcional do postgres_changes (ex.: `alocacao_id=eq.<uuid>`). */
  filter?: string;
}

export interface UseRealtimeTabelasOptions {
  /** Identificador único do conjunto de canais (evita reutilizar canal já subscrito). */
  canal: string;
  tabelas: TabelaRealtimeSpec[];
  /** Executado (com debounce) a cada evento realtime e a cada ciclo do polling. */
  onChange: () => void | Promise<void>;
  /** Executado em INSERT (sem debounce), quando informado. */
  onInsert?: (table: string, record: Record<string, unknown>) => void;
  /** Intervalo do fallback de polling em ms (padrão 25000). 0 desativa. */
  intervaloPollingMs?: number;
  enabled?: boolean;
}

/**
 * Assina UMA sessão por tabela (canais isolados: uma tabela ausente da
 * publicação `supabase_realtime` não derruba os demais assinantes) e mantém um
 * fallback leve de polling. A deduplicação de novidades deve ser feita pelo
 * consumidor (ex.: `filtrarNovasOcorrencias`).
 */
export function useRealtimeTabelas(options: UseRealtimeTabelasOptions): void {
  const { canal, tabelas, onChange, onInsert, intervaloPollingMs = 25000, enabled = true } = options;

  const onChangeRef = useRef(onChange);
  const onInsertRef = useRef(onInsert);
  onChangeRef.current = onChange;
  onInsertRef.current = onInsert;

  const tabelasKey = tabelas.map((t) => `${t.table}:${t.filter || ""}`).join("|");

  useEffect(() => {
    if (!enabled) return;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const agendar = () => {
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void onChangeRef.current(), 350);
    };

    const canais = tabelas.map((spec) => {
      const channel = supabase
        .channel(`${canal}:${spec.table}:${spec.filter || "all"}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: spec.table,
            ...(spec.filter ? { filter: spec.filter } : {}),
          },
          (payload) => {
            agendar();
            if (payload.eventType === "INSERT" && payload.new && onInsertRef.current) {
              onInsertRef.current(spec.table, payload.new as Record<string, unknown>);
            }
          },
        )
        .subscribe();
      return channel;
    });

    const interval =
      intervaloPollingMs > 0
        ? setInterval(() => void onChangeRef.current(), intervaloPollingMs)
        : null;
    const onVisibility = () => {
      if (document.visibilityState === "visible") void onChangeRef.current();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      if (debounce) clearTimeout(debounce);
      if (interval) clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
      canais.forEach((c) => supabase.removeChannel(c));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canal, enabled, tabelasKey, intervaloPollingMs]);
}
