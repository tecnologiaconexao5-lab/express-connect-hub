import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

type Row = Record<string, unknown>;

const H = vi.hoisted(() => ({
  faturas: new Map<string, Row>(),
  itens: [] as Row[],
  insertedItems: [] as Row[],
  deletedFaturas: [] as string[],
  rpcCalls: [] as Array<{ name: string; args: unknown }>,
  failItemAt: -1,
  failMessage: "",
  seq: 0,
}));

const makeBuilder = (table: string) => {
  const state: {
    action: "select" | "insert" | "update" | "delete";
    payload: Row | null;
    filters: Array<[string, unknown]>;
  } = { action: "select", payload: null, filters: [] };
  const exec = () => {
    if (table === "faturas") {
      if (state.action === "insert") {
        const id = `f-new-${++H.seq}`;
        const row: Row = {
          id,
          tenant_id: "t1",
          numero: null,
          numero_cliente: null,
          cliente_id: state.payload?.cliente_id ?? null,
          modelo: "conexao_express",
          descricao: null,
          data_emissao: state.payload?.data_emissao ?? "2026-12-21",
          competencia_inicio: null,
          competencia_fim: null,
          vencimento: state.payload?.vencimento ?? null,
          valor_bruto: 0,
          descontos: 0,
          acrescimos: 0,
          valor_total: 0,
          status: "rascunho",
          observacao: state.payload?.observacao ?? null,
          observacao_fiscal: null,
          conta_receber_id: null,
          metadata: state.payload?.metadata ?? {},
          criado_em: "2026-12-21T00:00:00Z",
          atualizado_em: "2026-12-21T00:00:00Z",
        };
        H.faturas.set(id, row);
        return { data: row, error: null };
      }
      if (state.action === "delete") {
        const id = state.filters.find(([c]) => c === "id")?.[1] as string | undefined;
        if (id) {
          H.faturas.delete(id);
          H.deletedFaturas.push(id);
        }
        H.itens = H.itens.filter((i) => i.fatura_id !== id);
        return { data: null, error: null };
      }
      if (state.action === "update") {
        const id = state.filters.find(([c]) => c === "id")?.[1] as string | undefined;
        const row = id ? H.faturas.get(id) : undefined;
        if (row && state.payload) Object.assign(row, state.payload);
        return { data: row ?? null, error: null };
      }
      const id = state.filters.find(([c]) => c === "id")?.[1] as string | undefined;
      return { data: id ? H.faturas.get(id) ?? null : Array.from(H.faturas.values()), error: null };
    }

    if (table === "fatura_itens") {
      if (state.action === "insert") {
        if (H.failItemAt === H.insertedItems.length) {
          return { data: null, error: { message: H.failMessage || "ERRO_ITEM" } };
        }
        const id = `item-${++H.seq}`;
        const row: Row = {
          id,
          status: "ativo",
          criado_em: "2026-12-21T00:00:00Z",
          atualizado_em: "2026-12-21T00:00:00Z",
          ...state.payload,
        };
        H.itens.push(row);
        H.insertedItems.push(state.payload as Row);
        const fat = H.faturas.get(String(state.payload?.fatura_id || ""));
        if (fat) {
          fat.valor_bruto = Number(fat.valor_bruto || 0) + Number(state.payload?.valor_base || 0);
          fat.valor_total = Number(fat.valor_total || 0) + Number(state.payload?.valor_total || 0);
          fat.descontos = Number(fat.descontos || 0) + Number(state.payload?.valor_descontos || 0);
        }
        return { data: row, error: null };
      }
      if (state.action === "delete") {
        return { data: null, error: null };
      }
      const faturaId = state.filters.find(([c]) => c === "fatura_id")?.[1];
      return {
        data: faturaId ? H.itens.filter((i) => i.fatura_id === faturaId) : H.itens,
        error: null,
      };
    }
    return { data: null, error: null };
  };

  const builder: Record<string, unknown> & { then?: unknown } = {};
  builder.select = () => {
    if (state.action !== "insert" && state.action !== "update") state.action = "select";
    return builder;
  };
  builder.insert = (payload: Row | Row[]) => {
    state.action = "insert";
    state.payload = Array.isArray(payload) ? payload[0] : payload;
    return builder;
  };
  builder.update = (payload: Row) => {
    state.action = "update";
    state.payload = payload;
    return builder;
  };
  builder.delete = () => {
    state.action = "delete";
    return builder;
  };
  builder.eq = (col: string, val: unknown) => {
    state.filters.push([col, val]);
    return builder;
  };
  builder.order = () => builder;
  builder.limit = () => builder;
  builder.maybeSingle = () => Promise.resolve(exec());
  builder.single = () => {
    const res = exec();
    if (res.error) return Promise.resolve(res);
    if (!res.data) return Promise.resolve({ data: null, error: { message: "NOT_FOUND" } });
    return Promise.resolve(res);
  };
  builder.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(exec()).then(resolve, reject);
  return builder;
};

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => makeBuilder(table),
    rpc: (name: string, args: unknown) => {
      H.rpcCalls.push({ name, args });
      return Promise.resolve({
        data: { success: true, numero: "FAT-2026-000001", numero_cliente: 1, conta_receber_id: "ar-1" },
        error: null,
      });
    },
  },
}));

import {
  criarFaturaComItens,
  emitirFatura,
  validarFaturaParaEmissao,
  MENSAGEM_EMISSAO_FATURA_BLOQUEADA,
} from "@/services/financeiro/faturaService";
import { resolverFaturamentoCentral, type FaturamentoCentral } from "@/services/financeiro/centralFinanceiroService";

const addFatura = (id: string, valor_total: number, status = "aprovada") => {
  H.faturas.set(id, {
    id,
    tenant_id: "t1",
    numero: null,
    numero_cliente: null,
    cliente_id: "c1",
    modelo: "conexao_express",
    descricao: null,
    data_emissao: "2026-12-21",
    competencia_inicio: null,
    competencia_fim: null,
    vencimento: "2027-01-20",
    valor_bruto: valor_total,
    descontos: 0,
    acrescimos: 0,
    valor_total,
    status,
    observacao: null,
    observacao_fiscal: null,
    conta_receber_id: null,
    metadata: {},
    criado_em: "2026-12-21T00:00:00Z",
    atualizado_em: "2026-12-21T00:00:00Z",
  });
};

const addItem = (fatura_id: string, valor_total: number, extra: Row = {}) => {
  H.itens.push({
    id: `item-${++H.seq}`,
    fatura_id,
    os_id: null,
    alocacao_id: "a1",
    cliente_id: "c1",
    romaneio: "050.757",
    descricao: "ALOC-20261214-0002 — Origem → Destino",
    data_servico: "2026-12-14",
    valor_base: valor_total,
    valor_adicionais: 0,
    valor_descontos: 0,
    valor_total,
    km_excedente: 0,
    pedagio_cliente: 0,
    ajudante_cliente: 0,
    diaria_cliente: 0,
    saidas_adicionais_cliente: 0,
    status: "ativo",
    criado_em: "2026-12-21T00:00:00Z",
    atualizado_em: "2026-12-21T00:00:00Z",
    ...extra,
  });
};

beforeEach(() => {
  H.faturas.clear();
  H.itens = [];
  H.insertedItems = [];
  H.deletedFaturas = [];
  H.rpcCalls = [];
  H.failItemAt = -1;
  H.failMessage = "";
  H.seq = 0;
});

describe("PROMPT 5 — trava de emissão de fatura zerada/vazia", () => {
  it("validarFaturaParaEmissao bloqueia sem itens e valor <= 0", () => {
    expect(validarFaturaParaEmissao(null)).toBe("Fatura não encontrada");
    expect(validarFaturaParaEmissao({ itens: [], valor_total: 100 } as never)).toBe(MENSAGEM_EMISSAO_FATURA_BLOQUEADA);
    expect(validarFaturaParaEmissao({ itens: [{ id: "i1" }], valor_total: 0 } as never)).toBe(MENSAGEM_EMISSAO_FATURA_BLOQUEADA);
    expect(validarFaturaParaEmissao({ itens: [{ id: "i1" }], valor_total: 889 } as never)).toBeNull();
  });

  it("emitirFatura recusa fatura sem itens sem chamar RPC", async () => {
    addFatura("f-vazia", 0, "aprovada");
    const res = await emitirFatura("f-vazia");
    expect(res.success).toBe(false);
    expect(res.error).toBe(MENSAGEM_EMISSAO_FATURA_BLOQUEADA);
    expect(H.rpcCalls).toHaveLength(0);
  });

  it("emitirFatura recusa fatura com item e valor total 0,00 sem chamar RPC", async () => {
    addFatura("f-zero", 0, "aprovada");
    addItem("f-zero", 0);
    const res = await emitirFatura("f-zero");
    expect(res.success).toBe(false);
    expect(res.error).toBe(MENSAGEM_EMISSAO_FATURA_BLOQUEADA);
    expect(H.rpcCalls).toHaveLength(0);
  });

  it("emitirFatura permite fatura com itens e valor > 0", async () => {
    addFatura("f-ok", 889, "aprovada");
    addItem("f-ok", 312);
    const res = await emitirFatura("f-ok");
    expect(res.success).toBe(true);
    expect(H.rpcCalls).toHaveLength(1);
    expect(H.rpcCalls[0].name).toBe("f_emitir_fatura");
  });
});

describe("PROMPT 5 — criação com 3 serviços e rollback compensatório", () => {
  it("grava 3 serviços preservando itens, romaneios e total exato em centavos (R$ 889,00)", async () => {
    const res = await criarFaturaComItens({
      fatura: { cliente_id: "c1", modelo: "conexao_express", vencimento: "2027-01-20" },
      itens: [
        { alocacao_id: "a1", cliente_id: "c1", romaneio: "050.757", descricao: "Serviço 1", data_servico: "2026-12-14", valor_base: 312, valor_total: 312 },
        { alocacao_id: "a2", cliente_id: "c1", romaneio: "050.858", descricao: "Serviço 2", data_servico: "2026-12-15", valor_base: 265, valor_total: 265 },
        { alocacao_id: "a3", cliente_id: "c1", romaneio: "050.757", descricao: "Serviço 3", data_servico: "2026-12-15", valor_base: 312, valor_total: 312 },
      ] as never,
    });
    expect(res.success).toBe(true);
    expect(res.fatura?.itens).toHaveLength(3);
    expect(res.fatura?.itens.map((i) => i.romaneio)).toEqual(["050.757", "050.858", "050.757"]);
    const totalCentavos = (res.fatura?.itens || []).reduce((s, i) => s + Math.round(i.valor_total * 100), 0);
    expect(totalCentavos).toBe(88900);
    expect(Math.round(Number(res.fatura?.valor_total) * 100)).toBe(88900);
    expect(H.insertedItems).toHaveLength(3);
    expect(H.insertedItems.map((i) => i.romaneio)).toEqual(["050.757", "050.858", "050.757"]);
    expect(H.deletedFaturas).toHaveLength(0);
  });

  it("remove o rascunho recém-criado quando a inserção de item falha e devolve o erro real", async () => {
    H.failItemAt = 1;
    H.failMessage = "SERVIÇO_JA_FATURADO: A alocação a2 já está vinculada a outra fatura ativa.";
    const res = await criarFaturaComItens({
      fatura: { cliente_id: "c1", modelo: "conexao_express" },
      itens: [
        { alocacao_id: "a1", cliente_id: "c1", romaneio: "050.757", valor_base: 312, valor_total: 312 },
        { alocacao_id: "a2", cliente_id: "c1", romaneio: "050.858", valor_base: 265, valor_total: 265 },
      ] as never,
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("SERVIÇO_JA_FATURADO");
    expect(res.error).toContain("rascunho vazio foi removido");
    expect(H.deletedFaturas).toHaveLength(1);
    expect(H.faturas.size).toBe(0);
    expect(H.itens).toHaveLength(0);
  });

  it("não deixa fatura 0 itens/R$ 0,00 como sucesso", async () => {
    const res = await criarFaturaComItens({
      fatura: { cliente_id: "c1" },
      itens: [],
    });
    expect(res.success).toBe(false);
    expect(res.error).toContain("Selecione ao menos um serviço");
    expect(H.faturas.size).toBe(0);
  });
});

describe("PROMPT 5 — faturamento da Central considera alocacao_id", () => {
  it("resolverFaturamentoCentral encontra rascunho/faturado por alocação mesmo sem OS", () => {
    const mapa = new Map<string, FaturamentoCentral>([
      ["aloc:a1", { status: "rascunho", numero: null, faturaId: "f1" }],
      ["aloc:a2", { status: "faturado", numero: "FAT-2026-000010", faturaId: "f2" }],
    ]);
    expect(resolverFaturamentoCentral(mapa, null, "a1")).toEqual({ status: "rascunho", numero: null, faturaId: "f1" });
    expect(resolverFaturamentoCentral(mapa, "os-x", "a2")).toEqual({ status: "faturado", numero: "FAT-2026-000010", faturaId: "f2" });
    expect(resolverFaturamentoCentral(mapa, null, "a3").status).toBe("nao_faturado");
  });

  it("centralFinanceiroService consulta fatura_itens por alocacao_id e usa o resolvedor", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/services/financeiro/centralFinanceiroService.ts"), "utf8");
    expect(src).toContain('.in("alocacao_id", alocacaoIds)');
    expect(src).toContain("resolverFaturamentoCentral(faturamentoMap, osId, a.id)");
    const conf = fs.readFileSync(path.join(process.cwd(), "src/components/financeiro/ConferenciaFinanceira.tsx"), "utf8");
    expect(conf).toContain("const bloqueados = itensSelecionados.filter((i) => !isElegivel(i));");
  });
});
