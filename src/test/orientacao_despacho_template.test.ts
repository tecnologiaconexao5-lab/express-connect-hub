import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { gerarOrientacaoDespacho, limparValorDespacho } from "@/lib/orientacaoDespachoTemplate";
import { obterInfoGlobal } from "@/components/operacao/statusGlobal";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const mapsQuery = (consulta: string) => encodeURIComponent(consulta).replace(/%20/g, "+");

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
      `Rota: https://maps.google.com/?q=${mapsQuery(
        "Av. Industrial 500 Distrito Industrial Guarulhos SP 07220000",
      )}`,
    );

    expect(msg).toContain("PARADA 02 — ENTREGA");
    expect(msg).toContain("Local: Rua das Acácias, 45 — Fundos");
    expect(msg).toContain("Bairro/UF: Centro, São Paulo/SP · 01001-000");
    expect(msg).toContain("Horário: 13:00–15:00");
    expect(msg).toContain("Procurar: Maria — (11) 97777-2222");
    expect(msg).toContain("Entregar: 12 volumes");
    expect(msg).toContain("Obs.: Ligar ao chegar");
    expect(msg).toContain(
      `Rota: https://maps.google.com/?q=${mapsQuery(
        "Rua das Acácias 45 Centro São Paulo SP 01001000",
      )}`,
    );
    // Query do Maps usa "+" em vez de "%20" (mantém acentos codificados).
    const queryParada2 = `https://maps.google.com/?q=${mapsQuery(
      "Rua das Acácias 45 Centro São Paulo SP 01001000",
    )}`;
    expect(queryParada2).toContain("+");
    expect(queryParada2).not.toContain("%20");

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
    expect(msg).toContain("Local: Rua X, 10");
    expect(msg).not.toContain("— —");
    expect(msg).toContain("Bairro/UF: São Paulo/SP");
    expect(msg).not.toContain("Bairro/UF: —");
    expect(msg).toContain("Horário: A combinar");
    expect(msg).toContain("Procurar: A confirmar");
    expect(msg).not.toContain("Retirar:");
    expect(msg).not.toContain("Horário: —");
    expect(msg).not.toContain("Obs.:");
    expect(msg).not.toContain("OBS. GERAL:");
  });

  it("OS-202607-912256 — endereço provisório não gera lixo nem link quebrado do Maps", () => {
    const msg = gerarOrientacaoDespacho({
      numero: "OS-202607-912256",
      enderecos: [
        {
          sequencia: 1,
          tipo: "coleta",
          logradouro: "A confirmar - Destino a confirmar",
          numero: "—",
          complemento: "—",
          bairro: "—",
          cidade: "—",
          estado: "—",
          cep: "—",
          contato: "A confirmar - Destino a confirmar",
          janelaInicio: "—",
          janelaFim: "—",
          volumes: "—",
        },
      ],
    });

    expect(msg).not.toContain("— —");
    expect(msg).not.toContain("—, —/—");
    expect(msg).toContain("Local: A confirmar");
    expect(msg).toContain("Procurar: A confirmar");
    expect(msg).toContain("Horário: A combinar");
    expect(msg).not.toContain("Bairro/UF:");
    expect(msg).not.toContain("Retirar:");
    expect(msg).not.toContain("Entregar:");
    expect(msg).toContain("Rota: Aguardando endereço");
    expect(msg).not.toContain("maps.google.com");
    expect(msg).not.toContain("Obs.:");
  });

  it("OS-202612-1222 — Local limpo, volume no singular, capitalização e Maps com +", () => {
    const msg = gerarOrientacaoDespacho({
      numero: "OS-202612-1222",
      enderecos: [
        {
          sequencia: 1,
          tipo: "coleta",
          logradouro: "alferes Magalhães",
          numero: "130",
          complemento: "",
          bairro: "Centro",
          cidade: "São Paulo",
          estado: "SP",
          cep: "01001000",
          volumes: 1,
        },
        {
          sequencia: 2,
          tipo: "entrega",
          endereco: "Rua Eugenio Lorenzetti, 130",
          bairro: "Vila Mariana",
          cidade: "São Paulo",
          estado: "SP",
          cep: "04017000",
        },
      ],
    });

    expect(msg).toContain("Local: Alferes Magalhães, 130");
    expect(msg).not.toContain("— —");
    expect(msg).toContain("Local: Rua Eugenio Lorenzetti, 130");
    expect(msg).toContain("Retirar: 1 volume");
    expect(msg).not.toContain("Retirar: 1\n");
    const query = msg.match(/Rota: https:\/\/maps\.google\.com\/\?q=([^\n]+)/)?.[1] || "";
    expect(query).toContain("+");
    expect(query).not.toContain("%20");
  });

  it("limparValorDespacho trata placeholders e preserva conteúdo real", () => {
    for (const v of [null, undefined, "", "-", "—", "--", "N/A", "n/a", "null", "A confirmar", "Destino a confirmar", "A confirmar - Destino a confirmar", "Centro - Base"]) {
      expect(limparValorDespacho(v)).toBe("");
    }
    expect(limparValorDespacho("Rua Eugenio Lorenzetti")).toBe("Rua Eugenio Lorenzetti");
    expect(limparValorDespacho(12)).toBe("12");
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

describe("OS & Comprovantes — padrão TMS (3 abas + Despacho dedicado)", () => {
  const SRC = readSrc("src/components/comprovantes/EntregasComprovantes.tsx");
  const idxComp = SRC.indexOf('<TabsContent value="comprovantes"');
  const idxDesp = SRC.indexOf('<TabsContent value="despacho"');
  const idxTimeline = SRC.indexOf('<TabsContent value="timeline"');

  it("possui as 3 abas: Comprovantes & Entrega, Despacho (WhatsApp) e Linha do Tempo", () => {
    expect(idxComp).toBeGreaterThan(-1);
    expect(idxDesp).toBeGreaterThan(-1);
    expect(idxTimeline).toBeGreaterThan(-1);
    expect(SRC).toContain("Despacho (WhatsApp)");
    expect(SRC).toContain("Comprovantes & Entrega");
    expect(SRC).toContain("Linha do Tempo");
  });

  it("aba padrão (Comprovantes & Entrega) não tem <textarea> e mostra 'Copiar Despacho'", () => {
    const blocoComprovantes = SRC.slice(idxComp, idxDesp);
    expect(blocoComprovantes).toContain("Copiar Despacho");
    expect(blocoComprovantes).not.toContain("<Textarea");
    expect(blocoComprovantes).not.toContain("<textarea");
    expect(blocoComprovantes).toContain("Exportar fotos da OS");
    expect(blocoComprovantes).toContain("Copiar Pontos");
    expect(SRC).toContain("Anexar fotos / baixa manual");
  });

  it("aba Despacho tem ações, prévia/edição, banner âmbar e aviso financeiro", () => {
    const blocoDespacho = SRC.slice(idxDesp, idxTimeline);
    expect(blocoDespacho).toContain("Copiar Despacho");
    expect(blocoDespacho).toContain("Abrir WhatsApp");
    expect(blocoDespacho).toContain("Regerar");
    expect(blocoDespacho).toContain("Prévia");
    expect(blocoDespacho).toContain("Editar texto");
    expect(blocoDespacho).toContain("whitespace-pre-wrap");
    expect(blocoDespacho).toContain("Complete endereço/contato antes de enviar ao motorista.");
    expect(blocoDespacho).toContain("Exibe apenas o repasse do prestador (sem receita ou margem).");
    expect(blocoDespacho).toContain("min-h-[300px]");
    expect(SRC).toContain("wa.me");
  });

  it("badge de status usa rótulos amigáveis (Rascunho / Em análise)", () => {
    expect(SRC).toContain("obterInfoGlobal(resumo.status).label");
    expect(obterInfoGlobal("rascunho").label).toBe("Rascunho");
    expect(obterInfoGlobal("em_analise").label).toBe("Em análise");
  });
});
