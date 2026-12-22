/**
 * PROMPT 7 — Diário da OS (Linha do Tempo compartilhada da equipe) e ajustes
 * finais da modal Alocar Prestador.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  CATEGORIAS_DIARIO_OS,
  FILTROS_DIARIO_OS,
  alternarFixadaNotaDiarioOS,
  deduplicarEventosDiario,
  filtrarEventosDiario,
  formatarDataHoraDiarioBR,
  montarResumoEquipeDiario,
  obterNotasFixadasDiario,
  ordenarEventosDiarioDesc,
  parseAcaoDiario,
  parseTimestampDiario,
  serializarAcaoDiario,
  type EventoDiarioOS,
} from "@/services/operacao/diarioOsService";
import { resolverStatusAposAlocacao } from "@/lib/alocacaoPrestador";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const DRAWER = readSrc("src/components/operacao/DiarioOsDrawer.tsx");
const SERVICE = readSrc("src/services/operacao/diarioOsService.ts");
const LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const ENTREGAS = readSrc("src/components/comprovantes/EntregasComprovantes.tsx");
const MOTORISTA_LIB = readSrc("src/lib/dadosMotoristaCliente.ts");
const DESPACHO_LIB = readSrc("src/lib/orientacaoDespachoTemplate.ts");
const MIGRATION = "supabase/migrations/20261223000000_os_historico_diario_realtime.sql";

function evento(partial: Partial<EventoDiarioOS> & { id: string; tipo: EventoDiarioOS["tipo"]; createdAt: string }): EventoDiarioOS {
  return {
    fonte: partial.tipo === "manual" ? "os_historico" : "eventos_oficiais",
    categoria: partial.tipo === "manual" ? "Atualização" : null,
    fixada: false,
    autor: partial.tipo === "manual" ? "Ana" : "Sistema",
    titulo: partial.titulo || (partial.tipo === "manual" ? "Atualização" : "Evento automático"),
    texto: partial.texto || "",
    createdAtMs: parseTimestampDiario(partial.createdAt)?.getTime() || 0,
    statusNovo: null,
    ...partial,
  };
}

describe("1) Unificação, ordenação e BRT", () => {
  it("1.1 ordena manual + automático do mais recente para o mais antigo", () => {
    const manual = evento({
      id: "manual:1",
      tipo: "manual",
      texto: "Motorista saiu",
      createdAt: "2026-12-22T14:55:10.000Z",
    });
    const auto = evento({
      id: "auto:1",
      tipo: "automatico",
      titulo: "Mudança de status",
      texto: "Status: Em Análise → Em Rota",
      createdAt: "2026-12-22T13:00:00.000Z",
    });
    const autoMaisNovo = evento({
      id: "auto:2",
      tipo: "automatico",
      titulo: "Comprovante registrado",
      createdAt: "2026-12-22T15:10:00.000Z",
    });
    const ordenado = ordenarEventosDiarioDesc([auto, manual, autoMaisNovo]);
    expect(ordenado.map((e) => e.id)).toEqual(["auto:2", "manual:1", "auto:1"]);
    expect(deduplicarEventosDiario(ordenado)).toHaveLength(3);
  });

  it("1.2 exibe timestamp UTC/naive em BRT (dd/MM às HH:mm)", () => {
    expect(formatarDataHoraDiarioBR("2026-12-22T14:55:10.000Z")).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-22 14:55:10")).toBe("22/12 às 11:55");
    expect(formatarDataHoraDiarioBR("2026-12-23T02:05:00.000Z")).toBe("22/12 às 23:05");
    expect(parseTimestampDiario("2026-12-22 14:55:10")?.toISOString()).toBe("2026-12-22T14:55:10.000Z");
  });

  it("1.3 deduplica automáticos repetidos no mesmo minuto sem perder notas manuais", () => {
    const a1 = evento({ id: "auto:a", tipo: "automatico", titulo: "OS criada", createdAt: "2026-12-22T12:00:05Z" });
    const a2 = evento({ id: "auto:b", tipo: "automatico", titulo: "OS criada", createdAt: "2026-12-22T12:00:40Z" });
    const m1 = evento({ id: "manual:1", tipo: "manual", texto: "ok", createdAt: "2026-12-22T12:00:10Z" });
    const m2 = evento({ id: "manual:2", tipo: "manual", texto: "ok", createdAt: "2026-12-22T12:00:20Z" });
    const dedup = deduplicarEventosDiario([a1, a2, m1, m2]);
    expect(dedup.filter((e) => e.tipo === "automatico")).toHaveLength(1);
    expect(dedup.filter((e) => e.tipo === "manual")).toHaveLength(2);
  });
});

describe("2) Categorias, fixar/desafixar, filtros e registro rápido", () => {
  it("2.1 categorias e filtros oficiais", () => {
    expect(CATEGORIAS_DIARIO_OS).toEqual([
      "Atualização",
      "Motorista",
      "Cliente",
      "Atraso / Espera",
      "Acesso / Portaria",
      "Financeiro",
    ]);
    expect(FILTROS_DIARIO_OS.map((f) => f.label)).toEqual(["Tudo", "Equipe", "Automático", "Fixadas"]);
  });

  it("2.2 serializa/parseia categoria e flag fixada em os_historico.acao", () => {
    const acaoFix = serializarAcaoDiario("Motorista", true);
    expect(acaoFix).toBe("DIARIO_OS|Motorista|fixada");
    expect(parseAcaoDiario(acaoFix)).toEqual({ manual: true, categoria: "Motorista", fixada: true });
    const acaoNormal = serializarAcaoDiario("Categoria Desconhecida", false);
    expect(acaoNormal).toBe("DIARIO_OS|Atualização|normal");
    expect(parseAcaoDiario(acaoNormal)).toEqual({ manual: true, categoria: "Atualização", fixada: false });
    expect(parseAcaoDiario("Baixa manual pelo operador TMS").manual).toBe(false);
    expect(parseAcaoDiario(null)).toEqual({ manual: false, categoria: "Atualização", fixada: false });
  });

  it("2.3 filtros Tudo/Equipe/Automático/Fixadas e notas fixadas no topo", () => {
    const lista = [
      evento({ id: "m1", tipo: "manual", fixada: true, texto: "Fixada", createdAt: "2026-12-22T10:00:00Z" }),
      evento({ id: "m2", tipo: "manual", fixada: false, texto: "Normal", createdAt: "2026-12-22T11:00:00Z" }),
      evento({ id: "a1", tipo: "automatico", titulo: "OS criada", createdAt: "2026-12-22T09:00:00Z" }),
    ];
    expect(filtrarEventosDiario(lista, "tudo")).toHaveLength(3);
    expect(filtrarEventosDiario(lista, "equipe").map((e) => e.id)).toEqual(["m1", "m2"]);
    expect(filtrarEventosDiario(lista, "automatico").map((e) => e.id)).toEqual(["a1"]);
    expect(filtrarEventosDiario(lista, "fixadas").map((e) => e.id)).toEqual(["m1"]);
    expect(obterNotasFixadasDiario(lista).map((e) => e.id)).toEqual(["m1"]);
  });

  it("2.4 drawer tem placeholder, chips, toggle fixar, Registrar/Ctrl+Enter, fixadas visíveis em qualquer filtro", () => {
    expect(DRAWER).toContain("Registre uma atualização para a equipe (ex.: motorista saiu, cliente mudou portaria, espera no local)...");
    expect(DRAWER).toContain("CATEGORIAS_DIARIO_OS.map");
    expect(DRAWER).toContain("Fixar aviso no topo");
    expect(DRAWER).toContain("Registrar");
    expect(DRAWER).toContain("(e.ctrlKey || e.metaKey) && e.key === \"Enter\"");
    expect(DRAWER).toContain("Notas fixadas — passagem de turno");
    expect(DRAWER).toContain("Fixar");
    expect(DRAWER).toContain("Desafixar");
    expect(DRAWER).toContain("Copiar nota");
    expect(DRAWER).toContain("Copiar resumo p/ equipe");
    expect(DRAWER).toContain("FILTROS_DIARIO_OS.map");
    expect(DRAWER).toContain("useRealtimeTabelas");
    expect(DRAWER).toContain("intervaloPollingMs: 15000");
    // Área de fixadas é renderizada antes dos filtros (visível em qualquer filtro)
    expect(DRAWER.indexOf("Notas fixadas — passagem de turno")).toBeLessThan(DRAWER.indexOf("FILTROS_DIARIO_OS.map"));
    expect(DRAWER).toContain("Notas internas da equipe — não saem em PDF/Protocolo/WhatsApp do cliente.");
  });

  it("2.5 serviço grava em os_historico sem DELETE/edição destrutiva (nota imutável; só fixação)", () => {
    expect(SERVICE).toContain('from("os_historico")');
    expect(SERVICE).toContain("serializarAcaoDiario");
    expect(SERVICE).toContain("alternarFixadaNotaDiarioOS");
    expect(SERVICE).toContain("update({ acao: novaAcao })");
    expect(SERVICE).toContain("os_id: osId");
    expect(SERVICE).toContain("ordem_servico_id: osId");
    expect(SERVICE).toContain("created_at: agora");
    expect(SERVICE).toContain("resolverAutorAtual");
    expect(SERVICE).not.toContain('.delete(');
    expect(SERVICE).toContain("return { ok: true, fixada: input.fixada };");
  });
});

describe("3) Copiar resumo p/ equipe e privacidade absoluta", () => {
  const notas = [
    evento({ id: "m1", tipo: "manual", fixada: true, categoria: "Motorista", autor: "Ana", texto: "Motorista saiu 08:10", createdAt: "2026-12-22T11:10:00Z" }),
    evento({ id: "m2", tipo: "manual", fixada: false, categoria: "Cliente", autor: "Bruno", texto: "Cliente mudou portaria", createdAt: "2026-12-22T12:20:00Z" }),
    evento({ id: "a1", tipo: "automatico", titulo: "OS criada", texto: "OS criada automaticamente", createdAt: "2026-12-22T09:00:00Z" }),
  ];

  it("3.1 resumo contém OS, status e últimas notas manuais (com fixada), sem automáticos", () => {
    const txt = montarResumoEquipeDiario({
      numeroOs: "OS-202612-1216",
      cliente: "Carla Sakamiti",
      status: "alocado",
      notas,
    });
    expect(txt).toContain("DIÁRIO DA OS — OS-202612-1216");
    expect(txt).toContain("Status: Alocado / Coleta liberada");
    expect(txt).toContain("Cliente: Carla Sakamiti");
    expect(txt).toContain("22/12 às 09:20 [Cliente] Bruno: Cliente mudou portaria");
    expect(txt).toContain("22/12 às 08:10 [FIXADA] [Motorista] Ana: Motorista saiu 08:10");
    expect(txt).toContain("Conexão Express");
    expect(txt).not.toContain("OS criada automaticamente");
  });

  it("3.2 resumo não carrega receita/margem", () => {
    const txt = montarResumoEquipeDiario({
      numeroOs: "OS-1",
      cliente: "Cliente",
      status: "em_analise",
      notas,
    });
    expect(txt).not.toContain("R$");
    expect(txt.toLowerCase()).not.toContain("receita");
    expect(txt.toLowerCase()).not.toContain("margem");
  });

  it("3.3 notas internas NÃO vazam para dadosMotoristaCliente nem orientacaoDespachoTemplate", () => {
    expect(MOTORISTA_LIB).not.toContain("os_historico");
    expect(MOTORISTA_LIB).not.toContain("DIARIO_OS");
    expect(MOTORISTA_LIB).not.toContain("diarioOs");
    expect(MOTORISTA_LIB).not.toContain("CATEGORIAS_DIARIO_OS");
    expect(DESPACHO_LIB).not.toContain("os_historico");
    expect(DESPACHO_LIB).not.toContain("DIARIO_OS");
    expect(DESPACHO_LIB).not.toContain("diarioOs");
    expect(DESPACHO_LIB).not.toContain("CATEGORIAS_DIARIO_OS");
    // Serviço do diário não é importado por dadosMotoristaCliente/orientacao
    expect(MOTORISTA_LIB).not.toContain("montarResumoEquipeDiario");
    expect(DESPACHO_LIB).not.toContain("montarResumoEquipeDiario");
  });

  it("3.4 migration de Realtime/RLS de os_historico protege DIARIO_OS| e publica a tabela", () => {
    const mig = readSrc(MIGRATION);
    expect(mig).toContain("NOT LIKE 'DIARIO_OS|%'");
    expect(mig).toContain("public.f_portal_is_staff()");
    expect(mig).toContain("ALTER PUBLICATION supabase_realtime ADD TABLE public.os_historico");
    expect(SERVICE).toContain("os_historico");
  });
});

describe("4) Integração na lista e em OS & Comprovantes", () => {
  it("4.1 lista tem botão/contador por linha e abre o Drawer sem sair da listagem", () => {
    expect(LISTA).toContain("DiarioOsDrawer");
    expect(LISTA).toContain("DiarioOsAlvoDeOrdem");
    expect(LISTA).toContain("carregarResumoDiarioPorOs");
    expect(LISTA).toContain("diarioResumoPorOs");
    expect(LISTA).toContain("setOsDiario(os)");
    expect(LISTA).toContain("Diário da OS");
    expect(LISTA).toContain("possui nota fixada");
    expect(LISTA).toContain("bg-amber-500");
  });

  it("4.2 OS & Comprovantes reutiliza o serviço/feed e atalho para registro rápido", () => {
    expect(ENTREGAS).toContain("listarDiarioOS");
    expect(ENTREGAS).toContain("filtrarEventosDiario");
    expect(ENTREGAS).toContain("obterNotasFixadasDiario");
    expect(ENTREGAS).toContain("DiarioOsDrawer");
    expect(ENTREGAS).toContain("Diário da Equipe");
    expect(ENTREGAS).toContain("Abrir registro rápido / notas fixadas");
    expect(ENTREGAS).toContain("useRealtimeTabelas");
  });
});

describe("5) Limpeza modal Alocar Prestador + status alocado/em_rota + telefone", () => {
  it("5.1 texto técnico removido e texto financeiro fiel ao trigger (pagar/pagamentos)", () => {
    expect(LISTA).not.toContain("Persistido em");
    expect(LISTA).not.toContain("não gera erro de FK");
    expect(LISTA).not.toContain("origem manual_tms");
    expect(LISTA).toContain("financeiro do prestador (pagar e pagamentos)");
    expect(LISTA).not.toContain("financeiro (receber, pagar e pagamentos)");
  });

  it("5.2 Alocado -> exatamente 'alocado' e Em Rota -> exatamente 'em_rota'", () => {
    expect(resolverStatusAposAlocacao("em_analise", "alocado")).toBe("alocado");
    expect(resolverStatusAposAlocacao("em_analise", "em_rota")).toBe("em_rota");
    expect(resolverStatusAposAlocacao("pendente", "alocado")).toBe("alocado");
    expect(resolverStatusAposAlocacao("agendada", "em_rota")).toBe("em_rota");
    // preserva status avançados
    expect(resolverStatusAposAlocacao("finalizada", "alocado")).toBe("finalizada");
    expect(resolverStatusAposAlocacao("entregue", "em_rota")).toBe("entregue");
    expect(resolverStatusAposAlocacao("cancelada", "alocado")).toBe("cancelada");
    expect(LISTA).toContain('useState<"alocado" | "em_rota">("alocado")');
    expect(LISTA).toContain("resolverStatusAposAlocacao(osAlocando.status, statusPosAlocacao)");
    expect(LISTA).toContain("payloadUpdate.status = statusNovo;");
  });

  it("5.3 telefone do motorista/portador externo visível junto da placa na linha alocada", () => {
    expect(LISTA).toContain("portadorExterno?.telefoneWhatsapp");
    expect(LISTA).toContain("os.prestadorTelefone");
    expect(LISTA).toContain("formatarTelefoneMotorista(telRaw)");
    expect(LISTA).toContain("prestadorTelefone");
  });

  it("5.4 alternar fixada usa atualização atômica (os_id + id) e mantém nota para auditoria", () => {
    const fn = alternarFixadaNotaDiarioOS.toString();
    expect(fn).toContain("async");
    expect(SERVICE).toContain('.eq("id", input.id)');
    expect(SERVICE).toContain('.eq("os_id", input.osId)');
  });
});
