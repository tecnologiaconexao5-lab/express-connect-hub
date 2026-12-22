/**
 * PROMPT 8 — Estabilização:
 * - Diário da OS: RLS privacidade + BRT sem deslocamento + migration aplicada
 * - RPC de pagamento avulso
 * - Protocolo WhatsApp: erro real + guard PDF/retry/desconectado
 * - Despacho sem Obs.: — / OBS. GERAL: —
 * - Webhooks localhost/privados + worker aliviado
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  formatarDataHoraDiarioBR,
  parseTimestampDiario,
} from "@/services/operacao/diarioOsService";
import { extrairErroEdge } from "@/services/protocolo/protocoloEntregaService";
import {
  validarUrlWebhookBrowser,
  resetWebhookGuardAvisos,
  ehHostLocalOuPrivado,
  appEmLocalhost,
} from "@/lib/webhookGuard";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const MIG_23 = readSrc("supabase/migrations/20261223000000_os_historico_diario_realtime.sql");
const MIG_24 = readSrc("supabase/migrations/20261224000000_rpc_pagamento_prestador_avulso.sql");
const LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const PROTO_SERVICE = readSrc("src/services/protocolo/protocoloEntregaService.ts");
const PROTO_EDGE = readSrc("supabase/functions/whatsapp-protocolo/index.ts");
const DESPACHO = readSrc("src/lib/orientacaoDespachoTemplate.ts");
const FORM = readSrc("src/components/operacao/OrdemServicoForm.tsx");
const WORKER = readSrc("src/services/eventBus/eventProcessorWorker.ts");
const APP = readSrc("src/App.tsx");

describe("1) Diário da OS — RLS privacidade + fuso BRT", () => {
  it("1.1 migration protege DIARIO_OS| para não-staff e mantém leitura da própria OS", () => {
    expect(MIG_23).toContain('DROP POLICY IF EXISTS "os_historico_select_own_portal" ON public.os_historico');
    expect(MIG_23).toContain('CREATE POLICY "os_historico_select_own_portal"');
    expect(MIG_23).toContain("public.f_portal_is_staff()");
    expect(MIG_23).toContain("COALESCE(acao, '') NOT LIKE 'DIARIO_OS|%'");
    expect(MIG_23).toContain("public.f_portal_cliente_id()");
    expect(MIG_23).toContain("ordem_servico_id");
    expect(MIG_23).toContain("ALTER PUBLICATION supabase_realtime ADD TABLE public.os_historico");
    expect(MIG_23).toContain("pg_publication_tables");
  });

  it("1.2 string created_at SEM Z/offset é tratada como UTC (sem deslocar 3h no navegador)", () => {
    const semZ = "2026-12-22 14:55:10";
    expect(parseTimestampDiario(semZ)?.toISOString()).toBe("2026-12-22T14:55:10.000Z");
    expect(formatarDataHoraDiarioBR(semZ)).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-22T14:55:10.000")).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-22T14:55:10Z")).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-22T14:55:10.000Z")).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-23T02:05:00")).toBe("22/12 às 23:05");
  });

  it("1.3 Portal do Cliente não consulta os_historico diretamente", () => {
    const portal = readSrc("src/pages/PortalCliente.tsx");
    const portalService = readSrc("src/services/portalCliente/portalClienteService.ts");
    expect(portal).not.toContain('from("os_historico")');
    expect(portalService).not.toContain('from("os_historico")');
  });
});

describe("2) RPC atômica para pagamento de prestador externo/avulso", () => {
  it("2.1 migration define SECURITY DEFINER, valida staff/tenant/externo e é idempotente", () => {
    expect(MIG_24).toContain("CREATE OR REPLACE FUNCTION public.f_registrar_pagamento_prestador_avulso(");
    expect(MIG_24).toContain("SECURITY DEFINER");
    expect(MIG_24).toContain("SET search_path = public, pg_temp");
    expect(MIG_24).toContain("public.f_app_is_staff()");
    expect(MIG_24).toContain("tu.tenant_id = v_os.tenant_id");
    expect(MIG_24).toContain("v_os.prestador IS NOT NULL");
    expect(MIG_24).toContain("v_os.prestador_id");
    expect(MIG_24).toContain("v_valor <= 0");
    expect(MIG_24).toContain("ON CONFLICT (os_id) DO NOTHING");
    expect(MIG_24).toContain("INSERT INTO public.financeiro_pagar");
    expect(MIG_24).toContain("INSERT INTO public.pagamentos_prestadores");
    expect(MIG_24).toContain("REVOKE ALL ON FUNCTION public.f_registrar_pagamento_prestador_avulso");
    expect(MIG_24).toContain("FROM PUBLIC, anon");
    expect(MIG_24).toContain("GRANT EXECUTE ON FUNCTION public.f_registrar_pagamento_prestador_avulso");
    expect(MIG_24).toContain("TO authenticated");
    expect(MIG_24).not.toContain("GRANT INSERT ON public.pagamentos_prestadores");
  });

  it("2.2 front externo chama a RPC (sem INSERT direto) e mostra erro claro", () => {
    expect(LISTA).toContain('"f_registrar_pagamento_prestador_avulso"');
    expect(LISTA).toContain("p_os_id: osAlocando.id");
    expect(LISTA).toContain("p_prestador_nome: externoNome");
    expect(LISTA).toContain("p_valor_liquido: custoFinal");
    expect(LISTA).toContain("if (rpcError) throw new Error(rpcError.message)");
    expect(LISTA).toContain('toast.error("OS alocada, mas o financeiro do prestador externo não foi registrado."');
    expect(LISTA).not.toContain('.from("pagamentos_prestadores").insert');
    expect(LISTA).not.toContain('.from("financeiro_pagar").insert');
  });
});

describe("3) whatsapp-protocolo — erro real, guard de PDF e falso desconectado", () => {
  it("3.1 serviço lê o corpo real do FunctionsHttpError (motivo/instancia/status_http)", async () => {
    const ctx = new Response(
      JSON.stringify({
        ok: false,
        motivo: "Evolution offline",
        instancia: "diego-balbino-",
        status_http: 502,
        detalhe: "Evolution HTTP 503 | connectionState=close",
      }),
      { status: 502, headers: { "Content-Type": "application/json" } },
    );
    const erro = { message: "Edge Function returned a non-2xx status code", status: 502, context: ctx };
    const info = await extrairErroEdge(erro);
    expect(info).toEqual({
      motivo: "Evolution offline",
      instancia: "diego-balbino-",
      statusHttp: 502,
      detalhe: "Evolution HTTP 503 | connectionState=close",
    });
    expect(PROTO_SERVICE).toContain("extrairErroEdge(error)");
    expect(PROTO_SERVICE).toContain("instancia");
    expect(PROTO_SERVICE).toContain("statusHttp");
  });

  it("3.2 fallback texto/erro genérico continua seguro", async () => {
    const ctx = new Response("Bad Gateway", { status: 502 });
    const info = await extrairErroEdge({ message: "HTTP 502", context: ctx });
    expect(info.motivo).toBe("Bad Gateway");
    expect(info.statusHttp).toBe(502);
    expect(info.instancia).toBeNull();
  });

  it("3.3 Edge limita tentativas, timeout 15s, guard de 10MB e não marca desconectado sem confirmação", () => {
    expect(PROTO_EDGE).toContain("const MAX_PDF_BYTES = 10 * 1024 * 1024");
    expect(PROTO_EDGE).toContain("AbortSignal.timeout(15000)");
    expect(PROTO_EDGE).toContain("No máximo 2 tentativas");
    expect((PROTO_EDGE.match(/media:/g) || []).length).toBeGreaterThanOrEqual(2);
    expect(PROTO_EDGE).toContain("statusHttp: 413");
    expect(PROTO_EDGE).toContain("PDF muito grande");
    expect(PROTO_EDGE.toLowerCase()).toContain("baixe o pdf e envie manualmente");
    expect(PROTO_EDGE).toContain("evolutionConfirmaDesconectado");
    expect(PROTO_EDGE).toContain("/instance/connectionState/");
    expect(PROTO_EDGE).toContain("if (conexao.confirmado)");
    expect(PROTO_EDGE).toContain("instancia_marcada_desconectada");
    expect(PROTO_EDGE).toContain("status_http: 502");
    expect(PROTO_EDGE).toContain("detalhe");
    expect(PROTO_EDGE).toContain("falha(");
  });

  it("3.4 config exige JWT e botão manual preservado", () => {
    const config = readSrc("supabase/config.toml");
    expect(config).toContain("[functions.whatsapp-protocolo]");
    expect(config).toMatch(/\[functions\.whatsapp-protocolo\][\s\S]*?verify_jwt = true/);
    const dialog = readSrc("src/components/comprovantes/EnvioProtocoloWhatsAppDialog.tsx");
    expect(dialog).toContain("Baixar PDF + abrir WhatsApp Web");
  });
});

describe("4) [DESPACHO] sem Obs.: — e OBS. GERAL: —", () => {
  it("4.1 observações vazias retornam string vazia e linhas só são emitidas com texto", () => {
    expect(DESPACHO).not.toContain('ponto?.referencia,\n  ) || "—"');
    expect(DESPACHO).toContain("if (observacaoPonto) linhas.push(`Obs.: ${observacaoPonto}`)");
    expect(DESPACHO).toContain("if (observacaoGeral) {");
    expect(DESPACHO).toContain("linhas.push(`OBS. GERAL: ${observacaoGeral}`)");
    expect(DESPACHO).toContain("Horário: ${horario}");
    expect(DESPACHO).toContain("Procurar: ${procurar}");
  });
});

describe("5) Webhooks localhost/privados + worker aliviado", () => {
  beforeEach(() => resetWebhookGuardAvisos());

  it("5.1 bloqueia localhost/127/privados fora de localhost e libera URL pública", () => {
    const prod = { hostname: "app.conexaoexpress.com.br" };
    expect(ehHostLocalOuPrivado("localhost")).toBe(true);
    expect(ehHostLocalOuPrivado("127.0.0.1")).toBe(true);
    expect(ehHostLocalOuPrivado("192.168.0.10")).toBe(true);
    expect(ehHostLocalOuPrivado("10.0.0.5")).toBe(true);
    expect(ehHostLocalOuPrivado("172.16.1.5")).toBe(true);
    expect(ehHostLocalOuPrivado("n8n.conexaoexpress.com.br")).toBe(false);
    expect(appEmLocalhost(prod)).toBe(false);
    expect(appEmLocalhost({ hostname: "localhost" })).toBe(true);
    expect(validarUrlWebhookBrowser("http://localhost:5678/webhook/os-whatsapp", "teste", prod).permitido).toBe(false);
    expect(validarUrlWebhookBrowser("http://127.0.0.1:5678/webhook/os-whatsapp", "teste", prod).permitido).toBe(false);
    expect(validarUrlWebhookBrowser("http://192.168.1.20/webhook", "teste", prod).permitido).toBe(false);
    expect(validarUrlWebhookBrowser("https://n8n.conexaoexpress.com.br/webhook/os-whatsapp", "teste", prod).permitido).toBe(true);
    expect(validarUrlWebhookBrowser("http://localhost:5678/webhook/os-whatsapp", "teste", { hostname: "localhost" }).permitido).toBe(true);
  });

  it("5.2 log console.debug é único por origem+host", () => {
    const spy = vi.spyOn(console, "debug").mockImplementation(() => {});
    const prod = { hostname: "app.conexaoexpress.com.br" };
    validarUrlWebhookBrowser("http://localhost:5678/webhook/os-whatsapp", "Auto", prod);
    validarUrlWebhookBrowser("http://localhost:5678/webhook/os-whatsapp", "Auto", prod);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it("5.3 helpers usam o guard e o formulário tem 1 único disparo não-bloqueante", () => {
    for (const rel of [
      "src/services/integracoes/automacaoCentralService.ts",
      "src/services/integracoes/whatsAppOSService.ts",
      "src/services/whatsappAutomation.ts",
      "src/services/automacaoWhatsapp.ts",
      "src/services/integracoes/n8nService.ts",
    ]) {
      const src = readSrc(rel);
      expect(src).toContain("validarUrlWebhookBrowser");
    }
    expect(FORM).not.toContain("enviarWhatsAppAutomatico");
    expect(FORM).not.toContain("enviarWebhookWhatsAppOSCriada");
    expect(FORM).not.toContain("gerarMensagemOSCriada");
    expect(FORM).toContain("void disparaEventoAutomacao(");
    expect(FORM).toContain(").catch(() => {});");
    expect((FORM.match(/disparaEventoAutomacao\(/g) || []).length).toBe(1);
  });

  it("5.4 worker exige aba visível + sessão, usa select explícito e backoff 30–60s", () => {
    expect(WORKER).toContain('document.visibilityState !== "visible"');
    expect(WORKER).toContain("supabase.auth.getSession()");
    expect(WORKER).toContain('.select("id, event_type, entity_id, payload, metadata")');
    expect(WORKER).not.toContain('.select("*")');
    expect(WORKER).toContain("intervaloBaseMs = 30000");
    expect(WORKER).toContain("Math.min(60000");
    expect(WORKER).toContain("marcarScanDocumentos();");
    expect(WORKER).not.toContain("setInterval");
    expect(WORKER).toContain("if (!automacao) {");
    expect(WORKER).toContain("if (!candidatos || candidatos.length === 0) {");
    expect(APP).toContain("eventProcessorWorker.iniciar(30000)");
  });
});
