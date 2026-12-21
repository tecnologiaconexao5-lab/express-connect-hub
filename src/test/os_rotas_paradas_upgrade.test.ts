import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  COLUNAS_PLANILHA_PARADAS_OS,
  aplicarImportacaoParadasOS,
  baixarCsvParadasOS,
  baixarModeloPlanilhaParadasOS,
  baixarXlsxParadasOS,
  compararOtimizacaoItinerario,
  consumirParadasOSDoRoteirizador,
  criarEnderecoOSVazio,
  criarLinhasPlanilhaParadasOS,
  criarModeloPlanilhaParadasOS,
  criarWorkbookParadasOS,
  duplicarParadaNaLista,
  enderecosOSToPedidosRoteirizacao,
  gerarCsvParadasOS,
  gerarLinksGoogleMapsItinerario,
  inserirParadasAntesDoRetorno,
  linkGoogleMapsParadaOS,
  linkWazeParadaOS,
  montarEnderecoParadaOS,
  moverParadaNaLista,
  moverParadaPasso,
  moverRetornosParaFinal,
  normalizarSequenciaParadasOS,
  observacaoParadaOS,
  otimizarSequenciaParadasOS,
  parsePlanilhaParadasOS,
  parsePlanilhaParadasOSDeConteudo,
  parseTextoWhatsAppParaEnderecosOS,
  pontoReferenciaPortaria,
  primeiraParadaEhColeta,
  retornoEstaNoFinal,
  rotuloTipoParada,
  salvarParadasOSParaRoteirizador,
  voltarColetaParaPrimeira,
  type ResultadoImportacaoParadasOS,
} from "@/services/operacao/osRotasParadasService";
import { toOSInsert, toOSUpdate } from "@/lib/dbMappers";
import type { OSEndereco } from "@/components/operacao/osTypes";

const readSrc = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

function endereco(over: Partial<OSEndereco> = {}): OSEndereco {
  return { ...criarEnderecoOSVazio(over.tipo || "entrega", over.sequencia || 1), ...over };
}

const BLOCO_SELMA = `Origem / Retirada Ipiranga: Ipiranga, São Paulo - SP (CEP 04276-060)

*ROTA 1: Centro / Oeste*
1. Selma: Rua das Flores, 123 - apto 131 - Centro, São Paulo (CEP 01001-000)
2. João: Av. Brigadeiro Faria Lima, 1500 - Sala 309 - Pinheiros, São Paulo (CEP 05426-200)

*ROTA 2: Zona Leste*
1. Maria: Rua do Oratório, 500 - Lote 09, Quadra 17 - Vila Alpina, São Paulo (CEP 03310-000)
2. Pedro: Av. Nordestina, 1000 - bloco 02 - São Miguel Paulista, São Paulo (CEP 08010-000)`;

describe("1) Ordem, reordenação e integridade das paradas", () => {
  it("1.1 normaliza sequencia/ordem 1..N", () => {
    const lista = normalizarSequenciaParadasOS([
      endereco({ nomeLocal: "A", sequencia: 9 }),
      endereco({ nomeLocal: "B", sequencia: 9 }),
    ]);
    expect(lista.map((e) => e.sequencia)).toEqual([1, 2]);
    expect(lista.map((e) => e.ordem)).toEqual([1, 2]);
  });

  it("1.2 move para cima/baixo e para posição (#) sem perder dados", () => {
    const base = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta", sequencia: 1 }),
      endereco({ tipo: "entrega", nomeLocal: "E1", sequencia: 2 }),
      endereco({ tipo: "entrega", nomeLocal: "E2", sequencia: 3 }),
      endereco({ tipo: "retorno", nomeLocal: "Retorno", sequencia: 4 }),
    ];
    const baixo = moverParadaPasso(base, 1, 1)!;
    expect(baixo.map((e) => e.nomeLocal)).toEqual(["Coleta", "E2", "E1", "Retorno"]);
    expect(baixo.map((e) => e.sequencia)).toEqual([1, 2, 3, 4]);
    expect(moverParadaPasso(base, 0, -1)).toBeNull();
    expect(moverParadaPasso(base, 3, 1)).toBeNull();
    const pos = moverParadaNaLista(base, 2, 1);
    expect(pos.map((e) => e.nomeLocal)).toEqual(["Coleta", "E2", "E1", "Retorno"]);
  });

  it("1.3 duplicar parada cria cópia logo após a original e renumera", () => {
    const base = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta", sequencia: 1 }),
      endereco({ tipo: "entrega", nomeLocal: "Loja", sequencia: 2 }),
      endereco({ tipo: "retorno", nomeLocal: "Retorno", sequencia: 3 }),
    ];
    const dup = duplicarParadaNaLista(base, 1);
    expect(dup.map((e) => e.tipo)).toEqual(["coleta", "entrega", "entrega", "retorno"]);
    expect(dup[2].nomeLocal).toBe("Loja (cópia)");
    expect(dup.map((e) => e.ordem)).toEqual([1, 2, 3, 4]);
  });

  it("1.4 alerta de coleta em 1º e retorno no final + correções", () => {
    const base = [
      endereco({ tipo: "entrega", nomeLocal: "E1" }),
      endereco({ tipo: "coleta", nomeLocal: "Coleta" }),
    ];
    expect(primeiraParadaEhColeta(base)).toBe(false);
    const corrigida = voltarColetaParaPrimeira(base);
    expect(corrigida[0].tipo).toBe("coleta");
    expect(corrigida[0].nomeLocal).toBe("Coleta");

    const comRetornoNoMeio = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta" }),
      endereco({ tipo: "retorno", nomeLocal: "Retorno" }),
      endereco({ tipo: "entrega", nomeLocal: "E1" }),
    ];
    expect(retornoEstaNoFinal(comRetornoNoMeio)).toBe(false);
    const finalOk = moverRetornosParaFinal(comRetornoNoMeio);
    expect(retornoEstaNoFinal(finalOk)).toBe(true);
    expect(finalOk.map((e) => e.tipo)).toEqual(["coleta", "entrega", "retorno"]);
  });

  it("1.5 inserir importadas sempre antes do retorno", () => {
    const base = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta" }),
      endereco({ tipo: "retorno", nomeLocal: "Retorno" }),
    ];
    const novas = [
      endereco({ tipo: "entrega", nomeLocal: "N1" }),
      endereco({ tipo: "entrega", nomeLocal: "N2" }),
    ];
    const res = inserirParadasAntesDoRetorno(base, novas);
    expect(res.map((e) => e.nomeLocal)).toEqual(["Coleta", "N1", "N2", "Retorno"]);
  });
});

describe("2) Planilha e texto (importação/exportação)", () => {
  it("2.1 exporta colunas exatas e lê de volta com todos os campos", () => {
    const paradas = [
      endereco({
        tipo: "coleta",
        nomeLocal: "CD Matriz",
        cep: "01310-100",
        logradouro: "Av. Paulista",
        numero: "1000",
        complemento: "Portão B",
        bairro: "Bela Vista",
        cidade: "São Paulo",
        estado: "SP",
        referencia: "Em frente à praça",
        portaria: "Portaria de cargas",
        setor: "Logística",
        responsavel: "Maria",
        telefone: "11999999999",
        ramal: "204",
        email: "logistica@cliente.com",
        enviarWhatsApp: true,
        janelaInicio: "08:00",
        janelaFim: "12:00",
        instrucoes: "Documento com o motorista",
        latitude: -23.5614,
        longitude: -46.6559,
      }),
      endereco({
        tipo: "entrega",
        nomeLocal: "Loja Centro",
        cep: "01001-000",
        logradouro: "Rua das Flores",
        numero: "123",
        bairro: "Centro",
        cidade: "São Paulo",
        estado: "SP",
        janelaInicio: "13:00",
        janelaFim: "18:00",
      }),
    ];

    const linhas = criarLinhasPlanilhaParadasOS(paradas);
    expect(Object.keys(linhas[0])).toEqual([...COLUNAS_PLANILHA_PARADAS_OS]);
    expect(linhas[0]["Ponto de Referência / Portaria"]).toContain("Portaria");
    expect(linhas[0]["Link Google Maps"]).toContain("google.com/maps");
    expect(linhas[0]["Link Waze"]).toContain("waze.com");

    const wb = criarWorkbookParadasOS(paradas);
    expect(wb.SheetNames).toEqual(["Rotas e Paradas"]);
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    const parsed = parsePlanilhaParadasOSDeConteudo(out);
    expect(parsed.linhasValidas).toBe(2);
    expect(parsed.paradas[0].tipo).toBe("coleta");
    expect(parsed.paradas[0].nomeLocal).toBe("CD Matriz");
    expect(parsed.paradas[0].cep).toBe("01310-100");
    expect(parsed.paradas[0].logradouro).toBe("Av. Paulista");
    expect(parsed.paradas[0].numero).toBe("1000");
    expect(parsed.paradas[0].complemento).toBe("Portão B");
    expect(parsed.paradas[0].bairro).toBe("Bela Vista");
    expect(parsed.paradas[0].cidade).toBe("São Paulo");
    expect(parsed.paradas[0].estado).toBe("SP");
    expect(parsed.paradas[0].referencia).toBe("Em frente à praça");
    expect(parsed.paradas[0].portaria).toBe("Portaria de cargas");
    expect(parsed.paradas[0].setor).toBe("Logística");
    expect(parsed.paradas[0].responsavel).toBe("Maria");
    expect(parsed.paradas[0].telefone).toBe("11999999999");
    expect(parsed.paradas[0].ramal).toBe("204");
    expect(parsed.paradas[0].email).toBe("logistica@cliente.com");
    expect(parsed.paradas[0].enviarWhatsApp).toBe(true);
    expect(parsed.paradas[0].janelaInicio).toBe("08:00");
    expect(parsed.paradas[0].janelaFim).toBe("12:00");
    expect(parsed.paradas[0].instrucoes).toBe("Documento com o motorista");
    expect(Number(parsed.paradas[0].latitude)).toBeCloseTo(-23.5614, 3);
    expect(parsed.paradas[1].tipo).toBe("entrega");
    expect(parsed.paradas[1].logradouro).toBe("Rua das Flores");
    expect(parsed.paradas[1].janelaInicio).toBe("13:00");
  });

  it("2.2 parser flexível reconhece cabeçalhos alternativos, ignora linhas sem endereço e deduplica", () => {
    const rows = [
      { tipo: "Coleta", rua: "Rua A", num: "10", bairro: "Centro", cidade: "São Paulo", uf: "SP", cep: "01001-000" },
      { tipo: "Coleta", rua: "Rua A", numero: "10", bairro: "Centro", cidade: "São Paulo", uf: "SP", cep: "01001-000" },
      { tipo: "Entrega", rua: "Rua B", num: "20", bairro: "Mooca", cidade: "São Paulo", uf: "SP", cep: "03164-000", horario: "08:00 às 12:00" },
      { tipo: "Entrega", observacao: "sem endereço" },
    ];
    const res: ResultadoImportacaoParadasOS = parsePlanilhaParadasOS(rows);
    expect(res.totalLinhas).toBe(4);
    expect(res.linhasValidas).toBe(2);
    expect(res.linhasIgnoradas).toBe(1);
    expect(res.duplicatasIgnoradas).toBe(1);
    expect(res.paradas[0].nomeLocal).toBe("Rua A");
    expect(res.paradas[1].janelaInicio).toBe("08:00");
    expect(res.paradas[1].janelaFim).toBe("12:00");
  });

  it("2.3 aplicação adiciona sem duplicar ou substitui tudo", () => {
    const existente = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta", logradouro: "Rua A", numero: "10", bairro: "Centro", cidade: "São Paulo", estado: "SP", cep: "01001-000" }),
    ];
    const novas = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta", logradouro: "Rua A", numero: "10", bairro: "Centro", cidade: "São Paulo", estado: "SP", cep: "01001-000" }),
      endereco({ tipo: "entrega", nomeLocal: "Nova", logradouro: "Rua B", numero: "20", bairro: "Mooca", cidade: "São Paulo", estado: "SP", cep: "03164-000" }),
    ];
    const add = aplicarImportacaoParadasOS(existente, novas, "adicionar");
    expect(add.inseridas).toBe(1);
    expect(add.duplicatasIgnoradas).toBe(1);
    expect(add.paradas.map((e) => e.nomeLocal)).toEqual(["Coleta", "Nova"]);
    const sub = aplicarImportacaoParadasOS(existente, novas, "substituir");
    expect(sub.paradas.map((e) => e.nomeLocal)).toEqual(["Coleta", "Nova"]);
    expect(sub.paradas.map((e) => e.sequencia)).toEqual([1, 2]);
  });

  it("2.4 CSV e modelo XLSX são gerados com BOM/cabeçalhos esperados", () => {
    const csv = gerarCsvParadasOS([
      endereco({ nomeLocal: "Loja", logradouro: "Rua X", numero: "1", cidade: "São Paulo", estado: "SP", instrucoes: "Cuidado; frágil" }),
    ]);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Sequência"');
    expect(csv).toContain('"Tipo (Coleta/Entrega/Retorno)"');
    expect(csv).toContain('"Cuidado; frágil"');
    expect(COLUNAS_PLANILHA_PARADAS_OS).toContain("Link Waze");
    const modeloWb = criarModeloPlanilhaParadasOS();
    expect(modeloWb.SheetNames).toEqual(["Modelo", "Instrucoes"]);
    const modelo = XLSX.read(XLSX.write(modeloWb, { bookType: "xlsx", type: "array" }) as ArrayBuffer, { type: "array" });
    const linhasModelo = XLSX.utils.sheet_to_json(modelo.Sheets["Modelo"]) as Record<string, unknown>[];
    expect(linhasModelo).toHaveLength(2);
    expect(parsePlanilhaParadasOS(linhasModelo).linhasValidas).toBe(2);
    expect(typeof baixarXlsxParadasOS).toBe("function");
    expect(typeof baixarCsvParadasOS).toBe("function");
    expect(typeof baixarModeloPlanilhaParadasOS).toBe("function");
  });
});

describe("3) Texto/WhatsApp e links do Google Maps", () => {
  it("3.1 converte texto com Origem + paradas em endereços OS na ordem", () => {
    const res = parseTextoWhatsAppParaEnderecosOS(`${BLOCO_SELMA}\n\n${BLOCO_SELMA}`);
    expect(res.paradas.length).toBe(5);
    expect(res.paradas[0].tipo).toBe("coleta");
    expect(res.paradas[0].nomeLocal).toContain("Ipiranga");
    expect(res.paradas[0].cep).toBe("04276-060");
    expect(res.paradas[1].tipo).toBe("entrega");
    expect(res.paradas[1].contatoNome).toBe("Selma");
    expect(res.paradas[1].logradouro).toBe("Rua das Flores");
    expect(res.paradas[1].complemento).toBe("apto 131");
    expect(res.paradas[1].cidade).toBe("São Paulo");
    expect(res.paradas[2].contatoNome).toBe("João");
    expect(res.duplicatasIgnoradas).toBeGreaterThan(0);
    expect(res.rotasDetectadas.length).toBeGreaterThan(0);
    expect(res.paradas.map((p) => p.sequencia)).toEqual([1, 2, 3, 4, 5]);
  });

  it("3.2 Google Maps divide em partes de no máximo 10 paradas e preserva waypoints", () => {
    const paradas = Array.from({ length: 12 }, (_, i) =>
      endereco({
        tipo: i === 0 ? "coleta" : "entrega",
        nomeLocal: `P${i + 1}`,
        logradouro: `Rua ${i + 1}`,
        numero: String(i + 1),
        cidade: "São Paulo",
        estado: "SP",
      })
    );
    const links = gerarLinksGoogleMapsItinerario(paradas);
    expect(links.map((l) => l.enderecos.length)).toEqual([10, 2]);
    expect(links[0].parte).toBe(1);
    expect(links[0].totalPartes).toBe(2);
    expect(links[1].parte).toBe(2);
    expect(links[0].url).toContain("origin=");
    expect(links[0].url).toContain("waypoints=");
    const urlParte2 = decodeURIComponent(links[1].url).replace(/\+/g, " ");
    expect(urlParte2).toContain("Rua 10");
    expect(urlParte2).toContain("Rua 12");
    expect(urlParte2).not.toContain("Rua 11|");
    expect(linkGoogleMapsParadaOS(paradas[0])).toContain("query=");
    expect(linkWazeParadaOS(paradas[0])).toContain("waze.com/ul");
  });
});

describe("4) Otimização da ordem", () => {
  it("4.1 mantém coleta em 1º, retorno em último e sugere menor deslocamento", () => {
    const base = { cidade: "São Paulo", estado: "SP" };
    const coleta = endereco({ ...base, tipo: "coleta", nomeLocal: "Coleta", latitude: -23.55, longitude: -46.63 });
    const retorno = endereco({ ...base, tipo: "retorno", nomeLocal: "Retorno", latitude: -23.55, longitude: -46.63 });
    const longe = endereco({ ...base, tipo: "entrega", nomeLocal: "Longe", latitude: -23.70, longitude: -46.80 });
    const perto = endereco({ ...base, tipo: "entrega", nomeLocal: "Perto", latitude: -23.551, longitude: -46.631 });
    const meio = endereco({ ...base, tipo: "entrega", nomeLocal: "Meio", latitude: -23.60, longitude: -46.70 });
    const ruim = [coleta, longe, perto, meio, retorno];
    const otimizada = otimizarSequenciaParadasOS(ruim);
    expect(otimizada[0].tipo).toBe("coleta");
    expect(otimizada[otimizada.length - 1].tipo).toBe("retorno");
    expect(otimizada.map((e) => e.nomeLocal)).toEqual(["Coleta", "Perto", "Meio", "Longe", "Retorno"]);
    const comp = compararOtimizacaoItinerario(ruim);
    expect(comp.distanciaDepoisKm).toBeLessThanOrEqual(comp.distanciaAntesKm);
    expect(comp.ordemAtual.map((e) => e.sequencia)).toEqual([1, 2, 3, 4, 5]);
    expect(comp.ordemSugerida.map((e) => e.ordem)).toEqual([1, 2, 3, 4, 5]);
  });

  it("4.2 helpers de endereço/observação/portaria", () => {
    const e = endereco({
      tipo: "entrega",
      nomeLocal: "Loja",
      logradouro: "Rua das Flores",
      numero: "123",
      complemento: "Sala 5",
      bairro: "Centro",
      cidade: "São Paulo",
      estado: "SP",
      cep: "01001-000",
      referencia: "Ao lado do banco",
      portaria: "Recepção",
      instrucoes: "Entregar na recepção",
    });
    expect(montarEnderecoParadaOS(e)).toBe("Rua das Flores, 123, Sala 5, Centro, São Paulo/SP, 01001-000");
    expect(pontoReferenciaPortaria(e)).toBe("Ao lado do banco • Portaria: Recepção");
    expect(observacaoParadaOS(e)).toBe("Entregar na recepção");
    expect(rotuloTipoParada("entrega_retirada")).toBe("Entrega e Retirada");
  });
});

describe("5) Persistência e integrações da UI", () => {
  it("5.1 toOSInsert/toOSUpdate gravam sequencia e ordem pela posição do array", () => {
    const paradas = [
      endereco({ tipo: "coleta", nomeLocal: "Coleta", sequencia: 99, ordem: 99 }),
      endereco({ tipo: "entrega", nomeLocal: "E1", sequencia: 1, ordem: 1 }),
      endereco({ tipo: "entrega", nomeLocal: "E2", sequencia: 2, ordem: 2 }),
      endereco({ tipo: "retorno", nomeLocal: "Retorno" }),
    ];
    const formInsert = { enderecos: paradas } as unknown as Parameters<typeof toOSInsert>[0];
    const formUpdate = { enderecos: paradas } as unknown as Parameters<typeof toOSUpdate>[0];
    const insert = toOSInsert(formInsert).enderecos as Array<Record<string, unknown>>;
    const update = toOSUpdate(formUpdate).enderecos as Array<Record<string, unknown>>;
    for (const lista of [insert, update]) {
      expect(lista.map((e) => e.sequencia)).toEqual([1, 2, 3, 4]);
      expect(lista.map((e) => e.ordem)).toEqual([1, 2, 3, 4]);
      expect(lista.map((e) => e.nome_local)).toEqual(["Coleta", "E1", "E2", "Retorno"]);
      expect(lista[0].portaria).toBe("");
      expect(lista[0].notificar_whatsapp).toBe(false);
    }
  });

  it("5.2 handoff da OS para o Roteirizador grava/consome sessão e converte pedidos", () => {
    const paradas = [
      endereco({ tipo: "coleta", nomeLocal: "CD", cep: "01310-100", logradouro: "Av. Paulista", numero: "1000", bairro: "Bela Vista", cidade: "São Paulo", estado: "SP" }),
      endereco({ tipo: "entrega", nomeLocal: "Loja", cep: "01001-000", logradouro: "Rua das Flores", numero: "123", bairro: "Centro", cidade: "São Paulo", estado: "SP" }),
    ];
    const total = salvarParadasOSParaRoteirizador(paradas, {
      osId: "os-1",
      numero: "OS-202612-0001",
      clienteId: "cli-1",
      clienteNome: "Cliente Teste",
    });
    expect(total).toBe(2);
    const lido = consumirParadasOSDoRoteirizador();
    expect(lido?.osId).toBe("os-1");
    expect(lido?.numero).toBe("OS-202612-0001");
    expect(lido?.enderecos).toHaveLength(2);
    expect(lido?.origemEndereco?.cidade).toBe("São Paulo");
    expect(consumirParadasOSDoRoteirizador()).toBeNull();

    const pedidos = enderecosOSToPedidosRoteirizacao(paradas, {
      osId: "os-1",
      numero: "OS-202612-0001",
      clienteId: "cli-1",
      clienteNome: "Cliente Teste",
    });
    expect(pedidos).toHaveLength(2);
    expect(pedidos[0].numeroPedido).toBe("OS-202612-0001-01");
    expect(pedidos[1].enderecoCompleto).toContain("Rua das Flores");
    expect(pedidos[1].cliente).toBe("Cliente Teste");
  });

  it("5.3 UI mantém campos do App, remove clipping sticky e expõe as ações profissionais", () => {
    const src = readSrc("src/components/operacao/OrdemServicoForm.tsx");
    expect(src).not.toContain("sticky top-0 z-10");
    expect(src).toContain("Itinerário da OS");
    expect(src).toContain("Planilha & Texto");
    expect(src).toContain("Exportar planilha (.xlsx)");
    expect(src).toContain("Importar planilha (.xlsx/.csv)");
    expect(src).toContain("Colar texto / WhatsApp");
    expect(src).toContain("Baixar modelo de planilha");
    expect(src).toContain("Enviar p/ Roteirizador Conexão");
    expect(src).toContain("Otimizar Ordem");
    expect(src).toContain("Google Maps");
    expect(src).toContain("Ir para #");
    expect(src).toContain("Arraste pelo ícone");
    expect(src).toContain("onDragStart={(e) => iniciarArrastoParada(idx, e)}");
    expect(src).toContain("onDrop={(e) => soltarParada(idx, e)}");
    expect(src).toContain("paradasRecolhidas");
    expect(src).toContain("Recolher todas");
    expect(src).toContain("Aplicar ordem sugerida");
    expect(src).toContain("Otimizando paradas e calculando coordenadas...");
    expect(src).toContain("Nova posição (#)");
    expect(src).toContain("Alterações não salvas");
    expect(src).toContain("Ponto de Referência / Portaria");
    expect(src).toContain("Janela Operacional");
    expect(src).toContain("Observação da Parada");
    expect(src).toContain("🔔 Enviar Rastreio por WhatsApp");
    expect(src).toContain("Adicionar Retorno à Origem");
    expect(src).toContain("<EnderecoCompleto");
  });

  it("5.4 persistência os endereços nos mappers, rota_paradas e Roteirizador conectados", () => {
    const mappers = readSrc("src/lib/dbMappers.ts");
    expect(mappers).toContain("sequencia: idx + 1");
    expect(mappers).toContain("ordem: idx + 1");
    expect(mappers).toContain("enderecoFormatado: e.enderecoFormatado");

    const geo = readSrc("src/services/operacao/rotaParadasGeoService.ts");
    expect(geo).toContain("export async function sincronizarOrdemParadasOS");
    expect(geo).toContain("900000 + i");
    expect(geo).toContain("garantirParadasGeorreferenciadas(osId, alocId)");

    const osService = readSrc("src/services/ordemServicoService.ts");
    expect(osService).toContain("sincronizarOrdemParadasOS");
    expect(osService).toContain("acao: \"atualizada\"");

    const roteirizador = readSrc("src/components/operacao/RoteirizadorWeb.tsx");
    expect(roteirizador).toContain("consumirParadasOSDoRoteirizador");
    expect(roteirizador).toContain("enderecosOSToPedidosRoteirizacao");
    expect(roteirizador).toContain("parada(s) do itinerário da OS");
    expect(roteirizador).not.toContain("Pacote de 9 entregas");
  });
});
