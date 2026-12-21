// ============================================================
// PROMPT 3 — Dados, fuso -3h, vínculo de fotos/PODs, ordem de paradas,
// KPI EM ROTA/CONF. e cronômetro do relatório executivo.
// ============================================================
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  formatarDataHoraChecklistSP,
  formatarHoraOperacaoSP,
  normalizarTimestampOperacao,
} from "@/lib/operacaoTempo";
import {
  montarEnderecoParada,
  ordenarParadasOperacao,
  podTemRegistroRaio,
  rotuloStatusParada,
  vincularPodsPorParada,
} from "@/lib/operacaoParadas";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const SVC = readSrc("src/services/operacao/programacaoOperacionalService.ts");
const MODAL_EXEC = readSrc("src/components/operacao/DossieOperacaoDedicadaModal.tsx");
const MODAL_ROTA = readSrc("src/components/operacao/DossieRotaFechada.tsx");
const ESCALA = readSrc("src/components/operacao/EscalaLista.tsx");

describe("1) Fuso: UTC real vs legado gravado com relógio local (-3h)", () => {
  it("13:54 (delivered_at local-as-UTC) com referência 19:54Z exibe 16:54", () => {
    expect(formatarHoraOperacaoSP("2026-12-20T16:54:50.648Z", "2026-12-20T19:54:50.831Z")).toBe("16:54");
    // Sem referência o comportamento UTC padrão continua convertendo para SP:
    expect(formatarHoraOperacaoSP("2026-12-20T16:54:50.648Z")).toBe("13:54");
    // Sem offset (legado local BRT) não desloca novamente:
    expect(formatarHoraOperacaoSP("2026-12-20T16:54:50")).toBe("16:54");
  });

  it("normaliza o timestamp legado para o instante real e formata checklist com 'às'", () => {
    const corrigido = normalizarTimestampOperacao("2026-12-20T16:54:50.648Z", [
      "2026-12-20T19:54:50.831Z",
    ]);
    expect(corrigido?.startsWith("2026-12-20T19:54:50")).toBe(true);
    expect(formatarDataHoraChecklistSP("2026-12-20T16:48:02.106167")).toBe("20/12/2026 às 16:48");
  });

  it("serviço usa referência temporal e helper único no resolverPonto", () => {
    expect(SVC).toContain("normalizarTimestampOperacao");
    expect(SVC).toContain("par.data_hora");
    expect(SVC).toContain("prf.created_at");
  });
});

describe("2) Vínculo estrito Parada ↔ Comprovante (zero foto no endereço errado)", () => {
  const paradas = [
    { id: "origem-uuid", sequencia: 1, tipo: "coleta", data_hora: "2026-12-20T19:40:00Z" },
    { id: "hr-uuid", sequencia: 1, tipo: "entrega", data_hora: "2026-12-20T20:24:37Z" },
    { id: "paulista-uuid", sequencia: 2, tipo: "entrega", data_hora: "2026-12-20T19:54:51Z" },
  ];

  it("vincula apenas por parada_id (ou stop_id igual ao id da parada)", () => {
    const pods = [
      { id: "pod-hr", parada_id: "hr-uuid", stop_id: "1", data_hora_entrega: "2026-12-20T17:24:37Z" },
      { id: "pod-paulista", parada_id: "paulista-uuid", stop_id: "3", data_hora_entrega: "2026-12-20T16:54:50Z" },
    ];
    const mapa = vincularPodsPorParada(paradas, pods);
    expect(mapa.get("origem-uuid")).toBeUndefined();
    expect(mapa.get("hr-uuid")?.id).toBe("pod-hr");
    expect(mapa.get("paulista-uuid")?.id).toBe("pod-paulista");
  });

  it("nunca vincula por índice/sequência ambígua (stop_id numérico não casa por sequência)", () => {
    const mapa = vincularPodsPorParada(paradas, [{ id: "orfao", stop_id: "1" }]);
    expect(mapa.size).toBe(0);
  });

  it("serviço e modal não usam mais índice/sequência para parear POD", () => {
    expect(SVC).not.toContain("stop_id) === String(sequencia)");
    expect(SVC).not.toContain("relNum(e.sequencia) === sequencia");
    expect(SVC).toContain("relTxt(p.parada_id) === paradaId || relTxt(p.stop_id) === paradaId");
    expect(MODAL_ROTA).toContain("parada_id");
    expect(MODAL_ROTA).toContain("const pod = podPorParada.get(p.id)");
    expect(MODAL_ROTA).not.toContain("const pod = dados.pods[idx]");
  });
});

describe("3) Ordem, numeração, status, endereço, raio e caixa vazia", () => {
  it("Coleta/Origem sempre primeiro e entregas em ordem de rota", () => {
    const ordenadas = ordenarParadasOperacao([
      { id: "b", sequencia: 2, tipo: "entrega", destinatario: "Paulista" },
      { id: "a", sequencia: 1, tipo: "entrega", destinatario: "HR Aruja" },
      { id: "o", sequencia: 1, tipo: "coleta", destinatario: "Origem do Cliente" },
    ]);
    expect(ordenadas.map((p) => p.id)).toEqual(["o", "a", "b"]);
  });

  it("traduz status crus em inglês/português", () => {
    expect(rotuloStatusParada("completed")).toBe("Concluída");
    expect(rotuloStatusParada("entregue")).toBe("Entregue");
    expect(rotuloStatusParada("chegou")).toBe("Chegou");
    expect(rotuloStatusParada("pendente")).toBe("Pendente");
    expect(rotuloStatusParada("nao_entregue")).toBe("Devolvida");
    expect(rotuloStatusParada("entregue_com_ressalva")).toBe("Entregue com ressalva");
  });

  it("remove duplicação do endereço já completo", () => {
    const endereco = montarEnderecoParada({
      endereco: "RUA ARUJA, 459 - VILA CURUCA, SANTO ANDRÉ - SP - 09291-250",
      numero: "459",
      bairro: "VILA CURUCA",
      cidade: "SANTO ANDRÉ",
      uf: "SP",
      cep: "09291-250",
    });
    expect(endereco).toBe("RUA ARUJA, 459 - VILA CURUCA, SANTO ANDRÉ - SP - 09291-250");
    expect(montarEnderecoParada({ endereco: "RUA X", numero: "10", bairro: "Centro", cidade: "São Paulo", uf: "SP" }))
      .toBe("RUA X, 10, Centro, São Paulo, SP");
  });

  it("só há registro de raio com evidência/coordenada real (parada pendente não mostra)", () => {
    expect(podTemRegistroRaio(null)).toBe(false);
    expect(podTemRegistroRaio({})).toBe(false);
    expect(podTemRegistroRaio({ data_hora_entrega: "2026-12-20T19:54:50Z" })).toBe(true);
    expect(podTemRegistroRaio({ latitude: -23.6, longitude: -46.6 })).toBe(true);
  });

  it("modais usam ordenação, campo parada_id, endereço deduplicado e ocultam Vínculo vazio", () => {
    expect(SVC).toContain("ordenarParadasOperacao");
    expect(SVC).toContain("montarEnderecoParada");
    expect(MODAL_ROTA).toContain("rotuloStatusParada(statusEfetivo)");
    expect(MODAL_ROTA).toContain("statusEfetivoParada(p, pod)");
    expect(MODAL_ROTA).toContain("montarEnderecoParada(p)");
    expect(MODAL_ROTA).toContain("podTemRegistroRaio(pod)");
    expect(MODAL_ROTA).toContain('label="Vínculo"');
    expect(MODAL_ROTA).toContain("receiver_relationship ?");
    expect(MODAL_ROTA).not.toContain("p.sequencia}. {p.destinatario");
  });
});

describe("4) KPI EM ROTA/CONF. alinhado ao status real e Realtime", () => {
  it("badge usa presença em operação (em_rota/operacao) + confirmados", () => {
    expect(ESCALA).toContain("emRotaConf: itens.filter((x) => {");
    expect(ESCALA).toContain("x.p.emOperacao");
    expect(ESCALA).toContain('["em_rota", "operacao", "carregando", "confirmado", "confirmada"]');
    expect(ESCALA).toContain("{presencaResumo.emRotaConf}");
    expect(ESCALA).not.toContain("a.statusPagamento === 'a pagar').length}");
  });

  it("recarrega status/finalizada via Realtime e inclui finalizada no mapeamento", () => {
    expect(ESCALA).toContain("useEscalaRealtime(() => {");
    expect(ESCALA).toContain("finalizada, data_finalizacao, horario_fim_real");
    expect(ESCALA).toContain("finalizada: r.finalizada === true");
  });
});

describe("5) Cronômetro do modal roxo e paradas reais", () => {
  it("cronômetro para ao sair da espera/em_rota e mostra estado coerente", () => {
    expect(MODAL_EXEC).toContain("const saiuDaEspera =");
    expect(MODAL_EXEC).toContain("Boolean(inicioCarregamento)");
    expect(MODAL_EXEC).toContain('"em_rota", "operacao", "concluida"');
    expect(MODAL_EXEC).toContain("!saiuDaEspera");
    expect(MODAL_EXEC).toContain("aguardeConcluido");
    expect(MODAL_EXEC).toContain('"Não registrado"');
    expect(MODAL_EXEC).toContain('"Concluído"');
  });

  it("modal carrega paradas reais (pontosFallback) e formata checklist com 'às'", () => {
    expect(MODAL_EXEC).toContain("const fallback = detalhe?.pontosFallback || [];");
    expect(MODAL_EXEC).toContain("if (fallback.length > 0) return fallback;");
    expect(MODAL_EXEC).toContain("formatarDataHoraChecklistSP");
    expect(SVC).toContain("paradas,");
    expect(SVC).toContain("pontosFallback: pontosPorParada");
  });
});
