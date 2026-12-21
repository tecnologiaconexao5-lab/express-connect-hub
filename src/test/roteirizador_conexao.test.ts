import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import {
  parseTextoParaPedidos,
  parseTextoRoteirizador,
} from "@/services/roteirizacao/roteirizadorTextoParser";
import {
  CATALOGO_MODAIS,
  classificarCorredor,
  sugerirVeiculosERotas,
} from "@/services/roteirizacao/roteirizadorInteligenteService";
import {
  MAX_PARADAS_POR_LINK_GOOGLE,
  criarWorkbookRoteirizador,
  gerarCsvRoteirizador,
  gerarLinkGoogleMapsParada,
  gerarLinkWazeParada,
  gerarLinksGoogleMapsRota,
  gerarPdfRoteirizador,
  montarMensagemWhatsAppRota,
  montarMensagemWhatsAppTodasRotas,
  type OrigemExportavel,
  type RotaExportavel,
} from "@/services/roteirizacao/roteirizadorExportService";

// Exemplo real da Selma: Origem Ipiranga (04276-060) + Rota 1 (5 paradas em
// Centro/Oeste/Alphaville/Brooklin) + Rota 2 (3 paradas em Zona Leste/Mogi).
const BLOCO_SELMA = `Origem / Retirada Ipiranga: Ipiranga, São Paulo - SP (CEP 04276-060)

*ROTA 1: Centro / Oeste / Alphaville / Brooklin*
1. Selma: Rua das Flores, 123 - apto 131 - Centro, São Paulo (CEP 01001-000)
2. João: Av. Brigadeiro Faria Lima, 1500 - Sala 309 - Pinheiros, São Paulo (CEP 05426-200)
3. Ana: Alameda Rio Negro, 500 - bloco 01, apto 51 - Alphaville, Barueri (CEP 06454-000)
4. Carlos: Av. Santo Amaro, 4000 - apto 82 - Brooklin, São Paulo (CEP 04556-000)
5. Beatriz: Rua Augusta, 2000 - Sala 1201 - Cerqueira César, São Paulo (CEP 01412-000)

*ROTA 2: Zona Leste / Mogi das Cruzes*
1. Maria: Rua do Oratório, 500 - Lote 09, Quadra 17 - Vila Alpina, São Paulo (CEP 03310-000)
2. Pedro: Av. Nordestina, 1000 - bloco 02 - São Miguel Paulista, São Paulo (CEP 08010-000)
3. Fernanda: Rua Dr. Ricardo Vilela, 500 - apto 131 - Centro, Mogi das Cruzes (CEP 08710-000)`;

// Duplicação intencional do bloco inteiro para provar a deduplicação.
const TEXTO_SELMA_COM_DUPLICACAO = `${BLOCO_SELMA}\n\n${BLOCO_SELMA}`;

const ORIGEM_SELMA: OrigemExportavel = {
  rotulo: "Ipiranga",
  endereco: "Ipiranga",
  cidade: "São Paulo",
  uf: "SP",
  cep: "04276-060",
};

const readSrc = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("1) Parser de texto/WhatsApp — exemplo real da Selma", () => {
  it("1.1 extrai Origem/Retirada e 8 paradas únicas ignorando 8 duplicatas", () => {
    const res = parseTextoParaPedidos(TEXTO_SELMA_COM_DUPLICACAO);
    expect(res.origem).not.toBeNull();
    expect(res.origem?.cep).toBe("04276-060");
    expect(res.origem?.cepDigitos).toBe("04276060");
    expect(res.origem?.bairro).toBe("Ipiranga");
    expect(res.origem?.cidade).toBe("São Paulo");

    expect(res.paradas.length).toBe(8);
    expect(res.pedidos.length).toBe(8);
    expect(res.duplicatasIgnoradas).toBe(8);
    expect(res.duplicatasDetalhe.length).toBe(8);
    expect(res.rotasDetectadas).toEqual(["ROTA 1", "ROTA 2"]);
  });

  it("1.2 extrai complementos compostos (apto, Sala, bloco, Lote/Quadra) e CEPs", () => {
    const res = parseTextoRoteirizador(TEXTO_SELMA_COM_DUPLICACAO);
    const complementos = res.paradas.map((p) => p.complemento);
    expect(complementos).toContain("apto 131");
    expect(complementos).toContain("Sala 309");
    expect(complementos).toContain("bloco 01, apto 51");
    expect(complementos).toContain("Lote 09, Quadra 17");

    const porNome = new Map(res.paradas.map((p) => [p.contato, p]));
    expect(porNome.get("Selma")?.cep).toBe("01001-000");
    expect(porNome.get("Selma")?.logradouro).toBe("Rua das Flores");
    expect(porNome.get("Selma")?.numero).toBe("123");
    expect(porNome.get("Selma")?.bairro).toBe("Centro");
    expect(porNome.get("Selma")?.cidade).toBe("São Paulo");
    expect(porNome.get("Selma")?.rotaTexto).toBe("ROTA 1");

    expect(porNome.get("João")?.cep).toBe("05426-200");
    expect(porNome.get("João")?.complemento).toBe("Sala 309");
    expect(porNome.get("Ana")?.bairro).toBe("Alphaville");
    expect(porNome.get("Ana")?.cidade).toBe("Barueri");
    expect(porNome.get("Maria")?.cep).toBe("03310-000");
    expect(porNome.get("Maria")?.complemento).toBe("Lote 09, Quadra 17");
    expect(porNome.get("Fernanda")?.cidade).toBe("Mogi das Cruzes");
    expect(porNome.get("Fernanda")?.rotaTexto).toBe("ROTA 2");
  });

  it("1.3 preserva paradas distintas no mesmo prédio/apto e remove só repetição exata", () => {
    const texto = [
      "1. João: Rua X, 100 - apto 101 - Centro, São Paulo (CEP 01001-000)",
      "2. João: Rua X, 100 - apto 101 - Centro, São Paulo (CEP 01001-000)",
      "3. João: Rua X, 100 - apto 102 - Centro, São Paulo (CEP 01001-000)",
      "4. Maria: Rua X, 100 - apto 101 - Centro, São Paulo (CEP 01001-000)",
    ].join("\n");
    const res = parseTextoRoteirizador(texto);
    expect(res.paradas.length).toBe(3);
    expect(res.duplicatasIgnoradas).toBe(1);
    expect(res.paradas.filter((p) => p.complemento === "apto 101").length).toBe(2);
    expect(res.paradas.filter((p) => p.complemento === "apto 102").length).toBe(1);
  });

  it("1.4 aceita lista livre separada por ; e tabulação", () => {
    const texto =
      "Rua A, 10 - Centro, São Paulo (CEP 01001-000); Rua B, 20 - Mooca, São Paulo (CEP 03164-000)\n" +
      "Rua C, 30 - Pinheiros, São Paulo (CEP 05422-000)\tRua D, 40 - Mogi das Cruzes (CEP 08710-000)";
    const res = parseTextoRoteirizador(texto);
    expect(res.paradas.length).toBe(4);
    expect(res.paradas.map((p) => p.logradouro)).toContain("Rua C");
    expect(res.paradas.map((p) => p.cidade)).toContain("Mogi das Cruzes");
  });
});

describe("2) Motor inteligente — sugestão de veículos e rotas", () => {
  const parsed = parseTextoParaPedidos(TEXTO_SELMA_COM_DUPLICACAO);
  const rec = sugerirVeiculosERotas(parsed.pedidos, {
    maxParadasPorVeiculo: 8,
    kmMaxPorRota: 150,
    origem: ORIGEM_SELMA,
  });

  it("2.1 recomenda 2 rotas / 2 veículos separando os corredores", () => {
    expect(rec.totalVeiculos).toBe(2);
    expect(rec.rotas.length).toBe(2);

    const porCorredor = new Map(rec.rotas.map((r) => [r.corredor, r]));
    expect(porCorredor.has("Centro / Oeste / Alphaville / Brooklin")).toBe(true);
    expect(porCorredor.has("Zona Leste / Mogi das Cruzes")).toBe(true);

    const rota1 = rec.rotas.find((r) => r.corredor === "Centro / Oeste / Alphaville / Brooklin")!;
    const rota2 = rec.rotas.find((r) => r.corredor === "Zona Leste / Mogi das Cruzes")!;
    expect(rota1.pedidos.length).toBe(5);
    expect(rota2.pedidos.length).toBe(3);

    // Não mistura extremos: rota 1 não leva Mogi/Zona Leste e vice-versa.
    expect(rota1.pedidos.some((p) => p.cidade === "Mogi das Cruzes")).toBe(false);
    expect(rota1.pedidos.some((p) => p.bairro === "Vila Alpina")).toBe(false);
    expect(rota2.pedidos.some((p) => p.bairro === "Pinheiros" || p.bairro === "Brooklin")).toBe(false);

    expect(rec.resumo).toContain("Sugestão: 2 veículos");
    expect(rec.resumo).toContain("Rota 1 (5 paradas");
    expect(rec.resumo).toContain("Rota 2 (3 paradas");
    expect(rec.resumo).toMatch(/~\d+ km/);
  });

  it("2.2 aponta peso não informado e modal do catálogo, com km estimado", () => {
    expect(rec.pesoNaoInformado).toBe(true);
    expect(rec.alertas.join(" ")).toContain(
      "peso não informado; ajuste o modal se a carga for volumosa",
    );
    const modaisValidos = CATALOGO_MODAIS.map((c) => c.modal);
    for (const rota of rec.rotas) {
      expect(modaisValidos).toContain(rota.modalSugerido);
      expect(rota.distanciaKm).toBeGreaterThan(0);
      expect(rota.tempoMin).toBeGreaterThan(0);
      expect(rota.kmEstimado).toBe(true);
      expect(rota.origemCalculo).toBe("estimativa_local");
      expect(rota.pedagioEstimado).toBe(0);
    }
  });

  it("2.3 respeita máx. paradas por veículo ao reduzir o limite", () => {
    const rec4 = sugerirVeiculosERotas(parsed.pedidos, {
      maxParadasPorVeiculo: 4,
      kmMaxPorRota: 150,
      origem: ORIGEM_SELMA,
    });
    expect(rec4.rotas.length).toBeGreaterThanOrEqual(3);
    expect(rec4.rotas.every((r) => r.pedidos.length <= 4)).toBe(true);
  });

  it("2.4 classificação de corredores e preservação de *ROTA* colada", () => {
    expect(
      classificarCorredor({
        ...parsed.pedidos[0],
        bairro: "Brooklin",
        cidade: "São Paulo",
        cep: "04556000",
      }),
    ).toBe("Centro / Oeste / Alphaville / Brooklin");
    expect(
      classificarCorredor({
        ...parsed.pedidos[0],
        bairro: "Centro",
        cidade: "Mogi das Cruzes",
        cep: "08710000",
      }),
    ).toBe("Zona Leste / Mogi das Cruzes");

    const preservando = sugerirVeiculosERotas(parsed.pedidos, {
      maxParadasPorVeiculo: 8,
      kmMaxPorRota: 150,
      origem: ORIGEM_SELMA,
      preservarRotasTexto: true,
    });
    expect(preservando.rotas.length).toBe(2);
    expect(preservando.rotas[0].pedidos.map((p) => p.rotaTexto)).toEqual(
      expect.arrayContaining(["ROTA 1"]),
    );
    expect(preservando.rotas[1].pedidos.map((p) => p.rotaTexto)).toEqual(
      expect.arrayContaining(["ROTA 2"]),
    );
  });
});

describe("3) Exportação multicanal", () => {
  const parsed = parseTextoParaPedidos(TEXTO_SELMA_COM_DUPLICACAO);
  const rec = sugerirVeiculosERotas(parsed.pedidos, {
    maxParadasPorVeiculo: 8,
    kmMaxPorRota: 150,
    origem: ORIGEM_SELMA,
  });
  const rotas = rec.rotas as RotaExportavel[];

  it("3.1 WhatsApp por rota contém origem, paradas com complementos/CEP, km, pedágio e link Google Maps", () => {
    const msg = montarMensagemWhatsAppRota(rotas[0], ORIGEM_SELMA, 0);
    expect(msg).toContain("ROTA 1");
    expect(msg).toContain("CONEXÃO EXPRESS");
    expect(msg).toContain("Origem / Retirada");
    expect(msg).toContain("04276-060");
    expect(msg).toContain("apto 131");
    expect(msg).toContain("Sala 309");
    expect(msg).toContain("bloco 01, apto 51");
    expect(msg).toContain("CEP 01001-000");
    expect(msg).toContain("Pedágio");
    expect(msg).toContain("Google Maps");
    expect(msg).toContain("https://www.google.com/maps/dir/?api=1");
  });

  it("3.2 WhatsApp todas as rotas traz total combinado", () => {
    const msg = montarMensagemWhatsAppTodasRotas(rotas, ORIGEM_SELMA);
    expect(msg).toContain("ROTA 1");
    expect(msg).toContain("ROTA 2");
    expect(msg).toContain("TOTAL COMBINADO");
    expect(msg).toContain("8 paradas");
  });

  it("3.3 links Google Maps válidos e divisão automática acima do limite de waypoints", () => {
    const paradas = rotas[0].pedidos;
    const partes = gerarLinksGoogleMapsRota(ORIGEM_SELMA, paradas);
    expect(partes.length).toBe(1);
    const url = new URL(partes[0].url);
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(url.searchParams.get("api")).toBe("1");
    expect(url.searchParams.get("origin")).toContain("04276-060");
    expect(url.searchParams.get("destination")).toContain(
      paradas[paradas.length - 1].endereco || "",
    );
    const waypoints = (url.searchParams.get("waypoints") || "").split("|");
    expect(waypoints.length).toBe(paradas.length - 1);

    // 12 paradas > limite de 10 (9 waypoints + destino) → divide em 2 partes.
    expect(MAX_PARADAS_POR_LINK_GOOGLE).toBe(10);
    const doze = [...paradas];
    while (doze.length < 12) {
      doze.push({
        ...paradas[0],
        id: `extra-${doze.length}`,
        destinatario: `Extra ${doze.length + 1}`,
        endereco: `Rua Extra ${doze.length + 1}`,
      });
    }
    const partes12 = gerarLinksGoogleMapsRota(ORIGEM_SELMA, doze);
    expect(partes12.length).toBe(2);
    expect(partes12[0].paradas.length).toBe(10);
    expect(partes12[1].paradas.length).toBe(2);
    expect(partes12.flatMap((p) => p.paradas).length).toBe(12);
    expect(partes12[0].totalPartes).toBe(2);
    const waypointsP1 = (new URL(partes12[0].url).searchParams.get("waypoints") || "").split("|");
    const waypointsP2 = (new URL(partes12[1].url).searchParams.get("waypoints") || "").split("|");
    expect(waypointsP1.length).toBe(9);
    expect(waypointsP2.length).toBe(1);

    // Links por parada (Maps/Waze)
    const p0 = paradas[0];
    expect(gerarLinkGoogleMapsParada(p0)).toContain("https://www.google.com/maps/search/?api=1");
    expect(gerarLinkWazeParada(p0)).toContain("https://waze.com/ul?q=");
  });

  it("3.4 PDF profissional sem RNTRC e com paginação 'Página X de Y'", async () => {
    const resultado = await gerarPdfRoteirizador(rotas, ORIGEM_SELMA, {
      tipo: "completo",
      incluirLogo: false,
    });
    expect(resultado.paginas).toBeGreaterThanOrEqual(2);
    expect(resultado.filename.endsWith(".pdf")).toBe(true);
    const binario = resultado.doc.output();
    expect(binario.length).toBeGreaterThan(1000);
    expect(binario).not.toContain("RNTRC");
    expect(binario).not.toContain("Page 1 of 1");

    const fonte = readSrc("src/services/roteirizacao/roteirizadorExportService.ts");
    expect(fonte).not.toContain("RNTRC");
    expect(fonte).not.toContain("Page 1 of 1");
    expect(fonte).not.toMatch(/["'`]Page\s/);
    expect(fonte).toContain("Página ${i} de ${total}");
    expect(fonte).toContain("Resumo Executivo de Rotas");
    expect(fonte).toContain("Romaneio");
    expect(fonte).toContain("carregarLogoFaturaOtimizada");
  });

  it("3.5 CSV UTF-8 com BOM, separador ';' e todas as 8 paradas", () => {
    const csv = gerarCsvRoteirizador(rotas, ORIGEM_SELMA);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('"Rota";"Corredor"');
    expect(csv).toContain('"LinkGoogleMaps"');
    expect(csv).toContain('"LinkWaze"');
    expect(csv).toContain("apto 131");
    expect(csv).toContain("Lote 09, Quadra 17");
    expect(csv).toContain("Fernanda");
    const linhas = csv.trim().split(/\r\n/);
    expect(linhas.length).toBe(9); // cabeçalho + 8 paradas
  });

  it("3.6 Excel (.xlsx) com abas 'Resumo das Rotas' e 'Paradas Detalhadas'", () => {
    const wb = criarWorkbookRoteirizador(rotas, ORIGEM_SELMA);
    expect(wb.SheetNames).toEqual(["Resumo das Rotas", "Paradas Detalhadas"]);
    const resumo = XLSX.utils.sheet_to_json(wb.Sheets["Resumo das Rotas"]) as Array<
      Record<string, unknown>
    >;
    expect(resumo.length).toBe(2);
    expect(Object.keys(resumo[0])).toContain("Rota");
    expect(Object.keys(resumo[0])).toContain("Corredor");
    expect(Object.keys(resumo[0])).toContain("KM");
    expect(Object.keys(resumo[0])).toContain("Link Google Maps");
    const paradas = XLSX.utils.sheet_to_json(wb.Sheets["Paradas Detalhadas"]) as Array<
      Record<string, unknown>
    >;
    expect(paradas.length).toBe(8);
    expect(Object.keys(paradas[0])).toContain("Destinatario");
    expect(Object.keys(paradas[0])).toContain("Complemento");
    expect(Object.keys(paradas[0])).toContain("CEP");
    expect(Object.keys(paradas[0])).toContain("Link Waze");
  });
});

describe("4) Integração UI — Roteirizador Conexão", () => {
  it("4.1 aba renomeada mantendo ?tab=roteirizacao e sem barras verticais", () => {
    const operacao = readSrc("src/pages/Operacao.tsx");
    expect(operacao).toContain("Roteirizador Conexão");
    expect(operacao).toContain('case "roteirizacao":');
    expect(operacao).toContain("return <RoteirizadorWeb />;");
    expect(operacao).not.toContain("overflow-x-auto");
    expect(operacao).toContain("h-auto min-h-11 flex-wrap");

    const comp = readSrc("src/components/operacao/RoteirizadorWeb.tsx");
    expect(comp).toContain("Roteirizador Conexão");
    expect(comp).not.toContain("Roteirizador Web Profissional");
    expect(comp).toContain("ImportadorTextoRoteirizador");
    expect(comp).toContain("GradeParadasRoteirizador");
    expect(comp).toContain("RoteirizadorExportBar");
    expect(comp).toContain("Sugerir Veículos & Rotas");
    expect(comp).toContain("Recomendação da Operação");
    expect(comp).toContain("extrair-romaneio-ia");
  });
});
