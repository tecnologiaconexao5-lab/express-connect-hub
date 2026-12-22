import { describe, it, expect } from "vitest";
import { gerarOrientacaoDespacho } from "@/lib/orientacaoDespachoTemplate";

describe("PADRÃO [DESPACHO] — helper compartilhado (Torre de Controle)", () => {
  it("monta cabeçalho, paradas completas, contatos, itens, observações e links com número/CEP", () => {
    const msg = gerarOrientacaoDespacho({
      numero: "OS-202612-1201",
      veiculoTipo: "VUC",
      carga: { tipo: "Refrigerada", descricao: "Carga gelada" },
      distanciaKm: 24.4,
      tempoEstimadoMin: 42,
      custoPrestador: 320.5,
      condicaoPagamentoPrestador: "faturado_30",
      status: "em_rota",
      observacoesGerais: "Entregar somente ao responsável",
      enderecos: [
        {
          sequencia: 1,
          tipo: "coleta",
          logradouro: "Av. Industrial",
          numero: "500",
          complemento: "Galpão 3",
          bairro: "Distrito Industrial",
          cidade: "Guarulhos",
          estado: "SP",
          cep: "07220000",
          janelaInicio: "08:00",
          janelaFim: "10:00",
          contatoNome: "Carlos",
          contatoTelefone: "(11) 98888-1111",
          setor: "Expedição",
          portaria: "Portaria B",
          material: "12 caixas",
          observacaoPonto: "Apresentar documento",
        },
        {
          sequencia: 2,
          tipo: "entrega",
          logradouro: "Rua das Acácias",
          numero: "45",
          complemento: "Fundos",
          bairro: "Centro",
          cidade: "São Paulo",
          estado: "SP",
          cep: "01001000",
          janelaInicio: "13:00",
          janelaFim: "15:00",
          remetente: "Maria",
          telefone: "(11) 97777-2222",
          volumes: 12,
          instrucoes: "Ligar ao chegar",
        },
      ],
    });

    expect(msg.split("\n")[0]).toBe("[DESPACHO] OS-202612-1201");
    expect(msg).toContain("MOD: VUC | CARGA: Refrigerada | DIST: 24,4 (~42 min)");
    expect(msg).toContain("FRETE: R$ 320,50 | PGTO: Faturado 30 dias | STATUS: Em Rota");

    expect(msg).toContain("PARADA 01 — COLETA");
    expect(msg).toContain("Local: Av. Industrial, 500 — Galpão 3");
    expect(msg).toContain("Bairro/UF: Distrito Industrial, Guarulhos/SP · 07220-000");
    expect(msg).toContain("Horário: 08:00–10:00");
    expect(msg).toContain("Procurar: Carlos — (11) 98888-1111 (Expedição · Portaria B)");
    expect(msg).toContain("Retirar: 12 caixas");
    expect(msg).toContain("Obs.: Apresentar documento");
    expect(msg).toContain(
      `Rota: https://maps.google.com/?q=${encodeURIComponent(
        "Av. Industrial 500 Distrito Industrial Guarulhos SP 07220000",
      )}`,
    );

    expect(msg).toContain("PARADA 02 — ENTREGA");
    expect(msg).toContain("Local: Rua das Acácias, 45 — Fundos");
    expect(msg).toContain("Bairro/UF: Centro, São Paulo/SP · 01001-000");
    expect(msg).toContain("Horário: 13:00–15:00");
    expect(msg).toContain("Procurar: Maria — (11) 97777-2222");
    expect(msg).toContain("Entregar: 12");
    expect(msg).toContain("Obs.: Ligar ao chegar");
    expect(msg).toContain(
      `Rota: https://maps.google.com/?q=${encodeURIComponent(
        "Rua das Acácias 45 Centro São Paulo SP 01001000",
      )}`,
    );

    expect(msg).toContain("OBS. GERAL: Entregar somente ao responsável");
    expect(msg).toContain("REQUISITO DE BAIXA: Comprovante enviado no WhatsApp ao finalizar.");
    expect(msg).toContain("CANAL DA TORRE: Acionar imediatamente em caso de atraso, espera ou divergência.");
  });

  it("usa fallbacks explícitos quando faltam dados (A combinar / A confirmar / —)", () => {
    const msg = gerarOrientacaoDespacho({
      numero: "OS-1",
      enderecos: [
        {
          sequencia: 1,
          tipo: "coleta",
          logradouro: "Rua X",
          numero: "10",
          cidade: "São Paulo",
          estado: "SP",
        },
      ],
    });

    expect(msg).toContain("MOD: — | CARGA: — | DIST: — (— min)");
    expect(msg).toContain("FRETE: R$ 0,00 | PGTO: A combinar | STATUS: —");
    expect(msg).toContain("Local: Rua X, 10 — —");
    expect(msg).toContain("Bairro/UF: —, São Paulo/SP · —");
    expect(msg).toContain("Horário: A combinar");
    expect(msg).toContain("Procurar: A confirmar");
    expect(msg).toContain("Retirar: —");
    expect(msg).toContain("Horário: A combinar");
    expect(msg).toContain("Procurar: A confirmar");
    expect(msg).not.toContain("Obs.: —");
    expect(msg).not.toContain("Obs.:");
    expect(msg).not.toContain("OBS. GERAL: —");
    expect(msg).not.toContain("OBS. GERAL:");
  });

  it("não utiliza emojis no padrão [DESPACHO]", () => {
    const msg = gerarOrientacaoDespacho({
      numero: "OS-2",
      veiculoTipo: "Moto",
      enderecos: [{ sequencia: 1, tipo: "entrega", logradouro: "Rua Y", numero: "20" }],
    });
    expect(msg).not.toMatch(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u);
  });
});
