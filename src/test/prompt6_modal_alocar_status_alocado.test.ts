/**
 * PROMPT 6 — Modal Alocar Prestador (Cadastrado | Externo/Avulso),
 * status "alocado" consistente, dados do motorista + "Copiar p/ cliente".
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  formatarDocumentoMotorista,
  formatarPlacaVeiculo,
  formatarTelefoneMotorista,
  montarDadosMotoristaCliente,
} from "@/lib/dadosMotoristaCliente";
import { STATUS_CORES, obterStatusGlobalOS, statusesOSParaGlobalFiltro } from "@/components/operacao/osTypes";
import { mapearGlobalParaOS, mapearParaGlobal, STATUS_GLOBAL_ORDER } from "@/components/operacao/statusGlobal";
import {
  STATUS_ANALISE_KPI,
  STATUS_EM_ANDAMENTO_OS,
  statusEmAndamentoOS,
} from "@/lib/osFiltrosLista";
import { rotuloStatusOrientacaoDespacho } from "@/lib/orientacaoDespachoTemplate";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const OS_FORM = readSrc("src/components/operacao/OrdemServicoForm.tsx");
const OS_TYPES = readSrc("src/components/operacao/osTypes.ts");
const STATUS_GLOBAL = readSrc("src/components/operacao/statusGlobal.ts");
const ORIENTACAO = readSrc("src/lib/orientacaoDespachoTemplate.ts");

describe("1) Modal Alocar Prestador — abas Cadastrado | Externo / Avulso", () => {
  it("1.1 cabeçalho premium + abas e texto informativo novo", () => {
    expect(LISTA).toContain("Alocar Prestador");
    expect(LISTA).toContain("<Truck className=\"h-3.5 w-3.5\" /> Cadastrado");
    expect(LISTA).toContain("<UserPlus className=\"h-3.5 w-3.5\" /> Externo / Avulso");
    expect(LISTA).toContain("Rota:");
    expect(LISTA).toContain("Veículo:");
    expect(LISTA).toContain("Repasse previsto:");
    expect(LISTA).toContain("Ao alocar, o status muda para Alocado e o financeiro (receber, pagar e pagamentos) é gerado automaticamente.");
    expect(LISTA).toContain("Ao alocar, o status muda para Em Rota e o financeiro (receber, pagar e pagamentos) é gerado automaticamente.");
    expect(LISTA).not.toContain("O status da OS é preservado");
  });

  it("1.2 aba Cadastrado mantém sugestão, busca, motorista opcional e repasse", () => {
    expect(LISTA).toContain("Sugerir Melhores Prestadores");
    expect(LISTA).toContain('table="prestadores"');
    expect(LISTA).toContain("Nome do motorista (opcional)");
    expect(LISTA).toContain("Repasse do prestador (R$) — opcional");
    expect(LISTA).toContain("value={repasseAlocacao}");
    expect(LISTA).toContain("onChange={(e) => setRepasseAlocacao(e.target.value)}");
    expect(LISTA).toContain("prestador_id: prestadorAlocacao");
    expect(LISTA).toContain("custo_prestador: custoFinal");
  });

  it("1.3 aba Externo / Avulso reutiliza os campos com máscaras", () => {
    for (const label of [
      "Nome Completo *",
      "Placa do Veículo *",
      "Documento / CPF (opcional)",
      "Telefone / WhatsApp (opcional)",
      "Modelo / Cor (opcional)",
      "Origem do Prestador (opcional)",
      "Repasse do prestador (R$) — opcional",
    ]) {
      expect(LISTA).toContain(label);
    }
    expect(LISTA).toContain("formatarPlacaVeiculo(e.target.value)");
    expect(LISTA).toContain("formatarDocumentoMotorista(e.target.value)");
    expect(LISTA).toContain("formatarTelefoneMotorista(e.target.value)");
    expect(LISTA).toContain("Informe o nome completo do prestador externo.");
    expect(LISTA).toContain("Informe a placa do veículo do prestador externo.");
    // Persistência idêntica ao Externo/Avulso do OrdemServicoForm: carga.portadorExterno
    expect(LISTA).toContain("carga.portadorExterno");
    expect(LISTA).toContain("prestador: null,");
    expect(LISTA).toContain("prestador_id: null,");
    expect(LISTA).toContain("placa_alocada: externoPlaca");
    expect(LISTA).toContain("portadorExterno,");
    expect(OS_FORM).toContain("modeloCor");
    expect(OS_TYPES).toContain("modeloCor?: string;");
  });

  it("1.4 status após alocar: Alocado (padrão) | Em Rota, aplicado só em status iniciais", () => {
    expect(LISTA).toContain('useState<"alocado" | "em_rota">("alocado")');
    expect(LISTA).toContain("Status após alocar");
    expect(LISTA).toContain('setStatusPosAlocacao("alocado")');
    expect(LISTA).toContain('setStatusPosAlocacao("em_rota")');
    expect(LISTA).toContain('const STATUS_PERMITEM_ALOCACAO = ["rascunho", "em_analise", "pendente", "aberta", "agendada"]');
    expect(LISTA).toContain("if (STATUS_PERMITEM_ALOCACAO.includes(statusAtual))");
    expect(LISTA).toContain("payloadUpdate.status = statusNovo;");
  });

  it("1.5 financeiro para ambos os modos (Cadastrado via trigger; Externo sem FK/duplicidade)", () => {
    // Cadastrado: mesmo UUID em prestador/prestador_id dispara trigger M80.
    expect(LISTA).toContain("prestador_id: prestadorAlocacao");
    // Externo: sem prestador_id; financeiro manual idempotente por os_id.
    expect(LISTA).toContain('from("financeiro_pagar")');
    expect(LISTA).toContain('from("pagamentos_prestadores")');
    expect(LISTA).toContain("if (!pagarExistente)");
    expect(LISTA).toContain("if (!pagamentoExistente)");
    expect(LISTA).toContain("Prestador externo/avulso — sem prestador_id cadastrado");
    expect(LISTA).toContain("prestador_id: null,");
    expect(LISTA).toContain("fornecedor_id: null,");
    // Histórico/log da OS atualizado junto da alocação
    expect(LISTA).toContain("Prestador externo/avulso alocado");
    expect(LISTA).toContain("Prestador alocado");
    expect(LISTA).toContain("historico: historicoNovo");
  });
});

describe("2) Status 'alocado' consistente em todo o módulo de OS", () => {
  it("2.1 OSStatus + STATUS_CORES + mapeamentos global", () => {
    expect(OS_TYPES).toContain('| "alocado"');
    expect(STATUS_CORES.alocado?.label).toBe("Alocado");
    expect(obterStatusGlobalOS("alocado")).toBe("alocado");
    const filtro = statusesOSParaGlobalFiltro("alocado");
    expect(filtro).toContain("alocado");
    expect(filtro).toContain("agendada");
    expect(mapearParaGlobal("alocado", "os")).toBe("alocado");
    expect(mapearGlobalParaOS("alocado")).toBe("alocado");
    expect(STATUS_GLOBAL_ORDER.indexOf("alocado")).toBeGreaterThan(-1);
    expect(STATUS_GLOBAL).toContain('alocado:      "alocado"');
    expect(STATUS_GLOBAL).toContain('alocado:        "alocado"');
  });

  it("2.2 KPI/filtro EM ANDAMENTO inclui alocado e Em Análise não", () => {
    expect(STATUS_EM_ANDAMENTO_OS).toContain("alocado");
    expect(statusEmAndamentoOS("alocado")).toBe(true);
    expect(STATUS_ANALISE_KPI).not.toContain("alocado");
    expect(readSrc("src/lib/osFiltrosLista.ts")).toContain('"alocado"');
  });

  it("2.3 Etapas Operacionais / transições / despacho reconhecem alocado", () => {
    expect(OS_FORM).toContain('em_analise: ["rascunho", "pendente", "alocado", "cancelada"]');
    expect(OS_FORM).toContain('alocado: ["em_andamento", "em_rota", "cancelada"]');
    expect(OS_FORM).toContain("alocado: Calendar");
    expect(OS_FORM).toContain("STATUS_GLOBAL_ORDER.map");
    expect(rotuloStatusOrientacaoDespacho("alocado")).toBe("Alocado / Coleta liberada");
    expect(ORIENTACAO).toContain('alocado: "Alocado / Coleta liberada"');
  });

  it("2.4 'Só sem prestador' exclui status alocado e portador externo ativo", () => {
    expect(LISTA).toContain("const externoAtivo = Boolean(os.carga?.portadorExterno?.ativo);");
    expect(LISTA).toContain('String(os.status || "").toLowerCase() === "alocado"');
    expect(LISTA).toContain('query = query.is("prestador_id", null);');
    expect(LISTA).toContain('query = query.or("status.is.null,status.neq.alocado");');
    expect(LISTA).toContain("osIdsComPortadorExterno");
    expect(LISTA).toContain('query = query.not("id", "in", `(${osIdsComPortadorExterno.join(",")})`);');
  });
});

describe("3) Dados do motorista + botão Copiar p/ cliente", () => {
  it("3.1 máscaras de placa (antiga/Mercosul), documento e telefone", () => {
    expect(formatarPlacaVeiculo("abc1234")).toBe("ABC-1234");
    expect(formatarPlacaVeiculo("abc1d23")).toBe("ABC1D23");
    expect(formatarDocumentoMotorista("12345678901")).toBe("123.456.789-01");
    expect(formatarDocumentoMotorista("12345678000199")).toBe("12.345.678/0001-99");
    expect(formatarTelefoneMotorista("11988887777")).toBe("(11) 98888-7777");
    expect(formatarTelefoneMotorista("1133334444")).toBe("(11) 3333-4444");
  });

  it("3.2 template exato DADOS DO MOTORISTA com status legível (alocado)", () => {
    const txt = montarDadosMotoristaCliente({
      numeroOs: "OS-202612-1216",
      nomeCompleto: "João da Silva",
      veiculo: "Honda CG 160 Preta",
      placa: "ABC1D23",
      documento: "123.456.789-01",
      telefone: "(11) 98888-7777",
      status: "alocado",
    });
    expect(txt).toBe(
      [
        "DADOS DO MOTORISTA — OS-202612-1216",
        "Motorista: João da Silva",
        "Veículo: Honda CG 160 Preta · Placa: ABC1D23",
        "CPF/Doc.: 123.456.789-01",
        "Telefone: (11) 98888-7777",
        "Status: Alocado / Coleta liberada",
        "",
        "Conexão Express",
      ].join("\n"),
    );
  });

  it("3.3 botão 'Copiar p/ cliente' na coluna PRESTADOR / PLACA (cadastrado e externo)", () => {
    expect(LISTA).toContain("Copiar p/ cliente");
    expect(LISTA).toContain("copiarDadosMotoristaCliente");
    expect(LISTA).toContain("montarDadosMotoristaCliente({");
    expect(LISTA).toContain("navigator.clipboard.writeText(texto)");
    expect(LISTA).toContain("Externo / Avulso");
    expect(LISTA).toContain("portadorExterno?.placaMoto || os.veiculoPlaca");
    expect(LISTA).toContain("portadorExterno?.nome || \"Externo\"");
    expect(LISTA).toContain("cpf_cnpj, telefone, whatsapp");
    expect(LISTA).toContain("Dados do motorista copiados para o cliente/portaria!");
  });

  it("3.4 fallback de cópia funciona sem clipboard API", () => {
    expect(LISTA).toContain("document.createElement(\"textarea\")");
    expect(LISTA).toContain('document.execCommand("copy")');
  });
});
