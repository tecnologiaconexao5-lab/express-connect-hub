import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const state = vi.hoisted(() => ({
  updates: [] as Array<{ table: string; payload: Record<string, any> }>,
  inserts: [] as Array<{ table: string; rows: any }>,
  os: null as Record<string, any> | null,
}));

vi.mock("@/lib/supabase", () => {
  const makeBuilder = (table: string): any => {
    const ctx: Record<string, any> = { table, eq: [], selectCols: null };
    const builder: any = {
      select: (cols?: any) => {
        ctx.selectCols = cols;
        return builder;
      },
      eq: (...args: any[]) => {
        ctx.eq.push(args);
        return builder;
      },
      in: (...args: any[]) => {
        ctx.in = args;
        return builder;
      },
      maybeSingle: async () => {
        if (table === "rede_oportunidades" && ctx.selectCols === "id, status") {
          return { data: null, error: null };
        }
        return { data: null, error: null };
      },
      single: async () => {
        if (table === "ordens_servico") {
          return { data: state.os, error: null };
        }
        if (table === "rede_oportunidades") {
          const rows = state.inserts
            .filter((i) => i.table === "rede_oportunidades")
            .at(-1)?.rows;
          return { data: (Array.isArray(rows) ? rows[0] : rows) || {}, error: null };
        }
        return { data: null, error: null };
      },
      insert: (rows: any) => {
        state.inserts.push({ table, rows });
        return builder;
      },
      update: (payload: Record<string, any>) => {
        state.updates.push({ table, payload });
        return builder;
      },
      then: (resolve: any, reject: any) =>
        Promise.resolve({ data: null, error: null }).then(resolve, reject),
    };
    return builder;
  };
  return { supabase: { from: (table: string) => makeBuilder(table) } };
});

vi.mock("@/services/maps", () => ({
  calcularDistancia: vi.fn(async () => {
    throw new Error("provedor indisponível no teste");
  }),
}));

import {
  publicarOportunidade,
  validarPublicacaoOportunidade,
  formatarDistanciaEstimadaRede,
} from "@/services/operacao/redePrestadoresService";
import {
  normalizarTipoVeiculo,
  categoriaVeiculoValida,
  tiposVeiculoDoPrestador,
} from "@/services/operacao/redeVeiculoFiltro";

const MIGRATION = fs.readFileSync(
  path.resolve(
    process.cwd(),
    "supabase/migrations/20261218000000_rede_oportunidades_veiculo_localidade_distancia.sql",
  ),
  "utf8",
);

function osBase(overrides: Record<string, any> = {}) {
  return {
    id: "os-1",
    numero: "OS-1",
    veiculo_tipo: null,
    tipo_veiculo: "fiorino",
    veiculo_carroceria: null,
    veiculo_termica: null,
    carga_refrigerada: false,
    distancia_km: 0,
    distancia_rota: null,
    peso: 50,
    condicao_repasse_prestador: "avista",
    periodo_repasse: "24h",
    data_previsao_repasse: null,
    enderecos: [
      {
        tipo: "coleta",
        logradouro: "Avenida Joaquina Ramalho",
        numero: "408",
        bairro: "Santana",
        cidade: "São Paulo",
        uf: "SP",
        latitude: -23.513055,
        longitude: -46.606408,
      },
      {
        tipo: "entrega",
        logradouro: "Alameda dos Guaramomis",
        numero: "487",
        bairro: "Planalto Paulista",
        cidade: "São Paulo",
        uf: "SP",
        latitude: -23.610275,
        longitude: -46.656,
      },
    ],
    origem: null,
    destino: null,
    carga: {},
    ...overrides,
  };
}

beforeEach(() => {
  state.updates = [];
  state.inserts = [];
  state.os = osBase();
});

describe("Setor 3 — categoria canônica e frota", () => {
  it("resolve sinônimos motoboy/motofrete e utilitario_pequeno", () => {
    expect(normalizarTipoVeiculo("Motoboy")).toBe("moto");
    expect(normalizarTipoVeiculo("motofrete")).toBe("moto");
    expect(normalizarTipoVeiculo("Utilitário Pequeno")).toBe("fiorino");
    expect(normalizarTipoVeiculo("3/4")).toBe("tres_quartos");
    expect(categoriaVeiculoValida("fiorino")).toBe(true);
    expect(categoriaVeiculoValida("triciclo")).toBe(false);
  });

  it("ignora veículo inativo/manutenção na frota", () => {
    const tipos = tiposVeiculoDoPrestador({
      veiculos: [
        { tipo_veiculo: "moto", status: "inativo" },
        { tipo_veiculo: "fiorino", status: "Ativo" },
        { tipo_veiculo: "vuc", status: "manutencao" },
      ],
    });
    expect(tipos).toEqual(["fiorino"]);
  });
});

describe("Setor 3 — validação obrigatória de publicação", () => {
  it("bloqueia OS sem categoria de veículo", () => {
    const r = validarPublicacaoOportunidade(
      osBase({ tipo_veiculo: null, veiculo_tipo: null }),
    );
    expect(r.ok).toBe(false);
    expect(r.erro).toMatch(/tipo de veículo/i);
  });

  it("bloqueia OS sem entrega/destino válido", () => {
    const r = validarPublicacaoOportunidade(
      osBase({ enderecos: [osBase().enderecos[0]] }),
    );
    expect(r.ok).toBe(false);
    expect(r.erro).toMatch(/entrega|destino/i);
  });

  it("bloqueia destino sem bairro/município e sem coordenadas", () => {
    const r = validarPublicacaoOportunidade(
      osBase({
        enderecos: [
          osBase().enderecos[0],
          { tipo: "entrega", bairro: "", cidade: "", endereco: "Rua X" },
        ],
      }),
    );
    expect(r.ok).toBe(false);
  });

  it("aceita coleta+entrega válidas e usa tipo_veiculo legado como fallback", () => {
    const r = validarPublicacaoOportunidade(
      osBase({ tipo_veiculo: "fiorino", veiculo_tipo: null }),
      { veiculo_necessario: { tipo: "" } },
    );
    expect(r.ok).toBe(true);
    expect(r.categoria).toBe("fiorino");
  });

  it("formata estimativa como ~X km", () => {
    expect(formatarDistanciaEstimadaRede(4.24)).toBe("~4,2 km");
    expect(formatarDistanciaEstimadaRede(12.4)).toBe("~12 km");
  });
});

describe("Setor 3 — publicarOportunidade persiste categoria e distância", () => {
  it("normaliza veiculo_necessario e persiste fallback Haversine 1,3 (~)", async () => {
    const res = await publicarOportunidade({
      os_id: "os-1",
      valor_prestador: 37.37,
      veiculo_necessario: { tipo: "", termica: "seco", capacidade_kg: 0 },
    });
    expect(res.sucesso).toBe(true);

    const inserted = state.inserts.find((i) => i.table === "rede_oportunidades");
    const row = inserted?.rows?.[0];
    expect(row.veiculo_necessario.tipo).toBe("fiorino");
    expect(row.tipo_veiculo).toBe("fiorino");
    expect(row.regiao).toBe("São Paulo");

    const distUpdate = state.updates.find(
      (u) => u.table === "ordens_servico" && "distancia_km" in u.payload,
    );
    expect(distUpdate).toBeTruthy();
    expect(distUpdate!.payload.distancia_km).toBeGreaterThan(0);
    expect(distUpdate!.payload.distancia_rota.estimativa).toBe(true);
    expect(distUpdate!.payload.distancia_rota.provider).toBe("haversine_1.3");
    expect(distUpdate!.payload.distancia_rota.distancia_texto).toMatch(/^~/);
  });

  it("não publica OS sem categoria nem cria oportunidade", async () => {
    state.os = osBase({ tipo_veiculo: null, veiculo_tipo: null });
    const res = await publicarOportunidade({
      os_id: "os-1",
      valor_prestador: 37.37,
    });
    expect(res.sucesso).toBe(false);
    expect(
      state.inserts.some((i) => i.table === "rede_oportunidades"),
    ).toBe(false);
  });
});

describe("Setor 3 — migration/RPC", () => {
  it("contém fail-closed, categoria canônica, frota ativa/homologada e paradas", () => {
    expect(MIGRATION).toContain("f_categoria_veiculo_canonica");
    expect(MIGRATION).toContain("req.categoria IS NOT NULL");
    expect(MIGRATION).toContain("'ativo', 'aprovado', 'homologado'");
    expect(MIGRATION).toContain("'paradas'");
    expect(MIGRATION).toContain("'bairro_coleta'");
    expect(MIGRATION).toContain("'latitude_destino'");
    expect(MIGRATION).toContain("ocorrencias_seguranca_app");
    expect(MIGRATION).not.toContain("COALESCE((ro.veiculo_necessario->>'tipo'), '') = ''");
    expect(MIGRATION).not.toContain("COALESCE((ro.veiculo_necessario->>'tipo'), '') = ''");
  });
});
