// ============================================================
// ETAPA 5 — Configuração rápida da Evolution API para o Rastreio.
// Fala com a Edge Function `whatsapp-rastreio` (ações de config),
// que resolve a instância ativa e persiste em `whatsapp_instancias`.
// ============================================================
import { supabase } from "@/lib/supabase";

export interface InstanciaEvolutionInfo {
  nome: string;
  status: string | null;
  origem: string;
  tem_url: boolean;
  tem_key: boolean;
  conectada: boolean;
}

export interface StatusConfigEvolution {
  ok: boolean;
  configurada: boolean;
  precisa_configurar: boolean;
  origem: string | null;
  instancia: string | null;
  server_url: string | null;
  status: string | null;
  instancias: InstanciaEvolutionInfo[];
  fontes_verificadas: string[];
  erros?: string[];
}

export interface TesteConexaoResultado {
  ok: boolean;
  status?: string;
  estado?: string;
  http_status?: number;
  instancia?: string;
  origem?: string;
  motivo?: string;
}

export interface SalvarConfigResultado {
  ok: boolean;
  instancia?: string;
  origem?: string;
  tem_url?: boolean;
  tem_key?: boolean;
  server_url?: string;
  status?: string;
  teste?: TesteConexaoResultado | null;
  erro?: string;
}

async function invocar<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("whatsapp-rastreio", { body });
  let payload = data as T | null;
  if (error) {
    const ctx = (error as { context?: { json?: () => Promise<unknown> } }).context;
    if (ctx?.json) {
      try {
        payload = (await ctx.json()) as T;
      } catch {
        payload = null;
      }
    }
    if (!payload) {
      throw new Error(error.message || "Falha ao chamar a função de rastreio.");
    }
  }
  return (payload as T) ?? ({} as T);
}

export function obterStatusEvolution(): Promise<StatusConfigEvolution> {
  return invocar<StatusConfigEvolution>({ acao: "status_config" });
}

export function salvarConfigEvolution(input: {
  server_url: string;
  api_key: string;
  instance_name: string;
}): Promise<SalvarConfigResultado> {
  return invocar<SalvarConfigResultado>({
    acao: "salvar_config",
    server_url: input.server_url,
    api_key: input.api_key,
    instance_name: input.instance_name,
  });
}

export function testarConexaoEvolution(input?: {
  server_url?: string;
  api_key?: string;
  instance_name?: string;
}): Promise<TesteConexaoResultado> {
  return invocar<TesteConexaoResultado>({
    acao: "testar_conexao",
    server_url: input?.server_url || null,
    api_key: input?.api_key || null,
    instance_name: input?.instance_name || null,
  });
}
