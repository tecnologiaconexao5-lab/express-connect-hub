// ============================================================
// ETAPA 6 — Relatório de auditoria de geofencing / exceções / SLA
// Testes unitários dos cálculos e da formatação de exportação.
// ============================================================
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  calcularTempoRespostaMinutos,
  calcularSlaMedioTratativaMin,
  calcularResumoAuditoriaGeofence,
  montarLinhasAuditoriaGeofence,
  montarLinhasPdfAuditoriaGeofence,
  COLUNAS_EXCEL_AUDITORIA_GEOFENCE,
  type GeofenceAuditoriaItem,
} from "@/services/operacao/geofenceAlertService";

const raiz = join(__dirname, "..", "..");
const readSrc = (rel: string): string => readFileSync(join(raiz, rel), "utf8");

function makeItem(partial: Partial<GeofenceAuditoriaItem>): GeofenceAuditoriaItem {
  return {
    id: partial.id ?? "item-1",
    origem: partial.origem ?? "alerta",
    dataHora: partial.dataHora ?? "2026-12-12T12:00:00.000Z",
    osId: partial.osId ?? null,
    osNumero: partial.osNumero ?? "OS-202612-0001",
    alocacaoId: partial.alocacaoId ?? null,
    clienteId: partial.clienteId ?? null,
    clienteNome: partial.clienteNome ?? "Cliente Teste",
    unidade: partial.unidade ?? null,
    prestadorId: partial.prestadorId ?? null,
    prestadorNome: partial.prestadorNome ?? "Prestador Teste",
    tipo: partial.tipo ?? "gps_ausente",
    severidade: partial.severidade ?? "media",
    status: partial.status ?? "aberto",
    distanciaMetros: partial.distanciaMetros ?? null,
    raioMetros: partial.raioMetros ?? null,
    latitude: partial.latitude ?? null,
    longitude: partial.longitude ?? null,
    justificativa: partial.justificativa ?? null,
    operadorResponsavel: partial.operadorResponsavel ?? null,
    parecerTratativa: partial.parecerTratativa ?? null,
    tempoRespostaMin: partial.tempoRespostaMin ?? null,
    decisaoExcecao: partial.decisaoExcecao ?? null,
  };
}

describe("A) Cálculo de tempo de resposta e SLA médio", () => {
  it("A.1 calcula minutos entre dois timestamps (1 casa)", () => {
    expect(calcularTempoRespostaMinutos("2026-12-12T10:00:00Z", "2026-12-12T10:15:30Z")).toBe(15.5);
  });

  it("A.2 retorna null para datas ausentes/inválidas ou fim anterior ao início", () => {
    expect(calcularTempoRespostaMinutos(null, "2026-12-12T10:00:00Z")).toBeNull();
    expect(calcularTempoRespostaMinutos("2026-12-12T10:00:00Z", null)).toBeNull();
    expect(calcularTempoRespostaMinutos("inválida", "2026-12-12T10:00:00Z")).toBeNull();
    expect(calcularTempoRespostaMinutos("2026-12-12T11:00:00Z", "2026-12-12T10:00:00Z")).toBeNull();
  });

  it("A.3 calcula o SLA médio ignorando itens sem tempo", () => {
    const itens = [
      makeItem({ tempoRespostaMin: 10 }),
      makeItem({ tempoRespostaMin: 20 }),
      makeItem({ tempoRespostaMin: 30 }),
      makeItem({ tempoRespostaMin: null }),
    ];
    expect(calcularSlaMedioTratativaMin(itens)).toBe(20);
    expect(calcularSlaMedioTratativaMin([])).toBeNull();
    expect(calcularSlaMedioTratativaMin([makeItem({ tempoRespostaMin: null })])).toBeNull();
  });
});

describe("B) Agregação de indicadores (tipo, severidade, exceções, % fora do raio)", () => {
  const itens: GeofenceAuditoriaItem[] = [
    makeItem({ id: "a1", tipo: "baixa_fora_raio", severidade: "alta", status: "resolvido", tempoRespostaMin: 15 }),
    makeItem({ id: "a2", tipo: "chegada_fora_raio", severidade: "alta", status: "aberto" }),
    makeItem({ id: "a3", tipo: "gps_ausente", severidade: "media", status: "em_tratativa" }),
    makeItem({ id: "e1", origem: "excecao", tipo: "excecao_solicitada", severidade: "alta", status: "resolvido", decisaoExcecao: "aprovada", tempoRespostaMin: 10 }),
    makeItem({ id: "e2", origem: "excecao", tipo: "excecao_solicitada", severidade: "alta", status: "resolvido", decisaoExcecao: "negada", tempoRespostaMin: 20 }),
  ];

  it("B.1 conta alertas, exceções, fora do raio e percentual sobre entregas auditadas", () => {
    const r = calcularResumoAuditoriaGeofence(itens, 50);
    expect(r.totalAlertas).toBe(3);
    expect(r.totalExcecoes).toBe(2);
    expect(r.totalGeral).toBe(5);
    expect(r.baixasForaRaio).toBe(1);
    expect(r.chegadasForaRaio).toBe(1);
    expect(r.foraDoRaio).toBe(2);
    expect(r.totalEntregasAuditadas).toBe(50);
    expect(r.percentualForaRaio).toBe(4);
    expect(r.excecoesAprovadas).toBe(1);
    expect(r.excecoesNegadas).toBe(1);
    expect(r.excecoesPendentes).toBe(0);
    expect(r.slaMedioMinutos).toBe(15); // (15 + 10 + 20) / 3
  });

  it("B.2 agrega por tipo e por severidade", () => {
    const r = calcularResumoAuditoriaGeofence(itens, 0);
    expect(r.porTipo.baixa_fora_raio).toBe(1);
    expect(r.porTipo.chegada_fora_raio).toBe(1);
    expect(r.porTipo.gps_ausente).toBe(1);
    expect(r.porTipo.excecao_solicitada).toBe(2);
    expect(r.porSeveridade.alta).toBe(4);
    expect(r.porSeveridade.media).toBe(1);
  });

  it("B.3 não divide por zero quando não há entregas auditadas", () => {
    const r = calcularResumoAuditoriaGeofence(itens, 0);
    expect(r.percentualForaRaio).toBe(0);
  });
});

describe("C) Formatação de exportação (Excel/PDF)", () => {
  const item = makeItem({
    id: "x1",
    tipo: "baixa_fora_raio",
    severidade: "alta",
    status: "resolvido",
    distanciaMetros: 320,
    raioMetros: 250,
    latitude: -23.55052,
    longitude: -46.633308,
    justificativa: "Sem vaga na doca",
    operadorResponsavel: "torre@conexaoexpress.com.br",
    parecerTratativa: "Aprovado pela Torre",
    tempoRespostaMin: 12.3,
  });

  it("C.1 monta a linha com distância/raio, coordenadas, tempo e status legível", () => {
    const [linha] = montarLinhasAuditoriaGeofence([item]);
    expect(linha.os_escala).toBe("OS-202612-0001");
    expect(linha.distancia_raio).toContain("320 m");
    expect(linha.distancia_raio).toContain("250 m");
    expect(linha.coordenadas).toBe("-23.55052, -46.63331");
    expect(linha.justificativa).toBe("Sem vaga na doca");
    expect(linha.tempo_resposta_min).toBe(12.3);
    expect(linha.status).toBe("Resolvido");
    expect(linha.tipo_severidade).toContain("Alta");
  });

  it("C.2 usa travessão quando distância/raio/coordenadas estão ausentes", () => {
    const [linha] = montarLinhasAuditoriaGeofence([makeItem({ id: "x2" })]);
    expect(linha.distancia_raio).toBe("—");
    expect(linha.coordenadas).toBe("—");
    expect(linha.tempo_resposta_min).toBe("—");
  });

  it("C.3 cria as 12 colunas e a matriz do PDF na mesma ordem", () => {
    expect(COLUNAS_EXCEL_AUDITORIA_GEOFENCE).toHaveLength(12);
    const matriz = montarLinhasPdfAuditoriaGeofence([item]);
    expect(matriz).toHaveLength(1);
    expect(matriz[0]).toHaveLength(12);
    expect(matriz[0][0]).toBe(montarLinhasAuditoriaGeofence([item])[0].data_hora);
  });
});

describe("D) Integração do relatório (fonte)", () => {
  it("D.1 consulta consolidada cruza alertas, autorizações e POD fora do raio", () => {
    const src = readSrc("src/services/operacao/geofenceAlertService.ts");
    expect(src).toContain("export async function consultarAuditoriaGeofencing");
    expect(src).toContain("operacao_alertas");
    expect(src).toContain("geofence_autorizacoes");
    expect(src).toContain("entregas_protocolo");
    expect(src).toContain("fora_geofence");
    expect(src).toContain("calcularResumoAuditoriaGeofence");
  });

  it("D.2 tela full-width com KPIs, filtros e exportação Excel/PDF", () => {
    const src = readSrc("src/components/relatorios/RelatorioGeofencingAuditoria.tsx");
    expect(src).toContain("w-full max-w-none");
    expect(src).toContain("Alertas no Período");
    expect(src).toContain("Fora do Raio");
    expect(src).toContain("Exceções da Torre");
    expect(src).toContain("Tempo Médio de Tratativa");
    expect(src).toContain("exportToExcel");
    expect(src).toContain("gerarPDFRelatorioOperacional");
    expect(src).toContain("consultarAuditoriaGeofencing");
  });

  it("D.3 aba Geofencing integrada em Relatórios + link rápido na Torre", () => {
    const relatorios = readSrc("src/components/relatorios/RelatoriosEnterprise.tsx");
    expect(relatorios).toContain('value="geofencing"');
    expect(relatorios).toContain("RelatorioGeofencingAuditoria");

    const torre = readSrc("src/pages/TorreControle.tsx");
    expect(torre).toContain("/relatorios?tab=geofencing");
  });
});
