import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  aplicarUpsertLogico,
  calcularRodizioSp,
  feriadosMunicipaisSpFixos,
  gerarNoticiaFeriado,
  gerarNoticiaRodizio,
  normalizarFeriadosBrasilApi,
  STATUS_AGUARDANDO_INTEGRACAO,
} from "../../supabase/functions/radar-noticias-sync/logic";

const read = (rel: string) =>
  fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const MIG = "supabase/migrations/20261221000000_radar_noticias.sql";
const FN = "supabase/functions/radar-noticias-sync/index.ts";
const LOGIC = "supabase/functions/radar-noticias-sync/logic.ts";

function dataSp(ano: number, mes: number, dia: number): Date {
  // 12:00 em Brasília (UTC-3) = 15:00 UTC
  return new Date(Date.UTC(ano, mes - 1, dia, 15, 0, 0));
}

describe("SETOR 8 - Rodízio SP determinístico", () => {
  it("seg 1-2, ter 3-4, qua 5-6, qui 7-8, sex 9-0", () => {
    // 07/12/2026 (seg) a 11/12/2026 (sex), semana sem feriados.
    expect(calcularRodizioSp(dataSp(2026, 12, 7)).finaisPlaca).toEqual(["1", "2"]);
    expect(calcularRodizioSp(dataSp(2026, 12, 8)).finaisPlaca).toEqual(["3", "4"]);
    expect(calcularRodizioSp(dataSp(2026, 12, 9)).finaisPlaca).toEqual(["5", "6"]);
    expect(calcularRodizioSp(dataSp(2026, 12, 10)).finaisPlaca).toEqual(["7", "8"]);
    expect(calcularRodizioSp(dataSp(2026, 12, 11)).finaisPlaca).toEqual(["9", "0"]);
  });

  it("sábado, domingo e feriado nacional/municipal = Rodízio suspenso", () => {
    const sabado = calcularRodizioSp(dataSp(2026, 12, 12));
    const domingo = calcularRodizioSp(dataSp(2026, 12, 13));
    const tiradentes = calcularRodizioSp(dataSp(2026, 4, 21));
    const municipal = calcularRodizioSp(dataSp(2026, 1, 25), feriadosMunicipaisSpFixos(2026));
    const explicito = calcularRodizioSp(dataSp(2026, 12, 7), [
      { date: "2026-12-07", name: "Feriado teste" },
    ]);
    for (const r of [sabado, domingo, tiradentes, municipal, explicito]) {
      expect(r.suspenso).toBe(true);
      expect(r.titulo).toBe("Rodízio SP suspenso hoje");
      expect(r.finaisPlaca).toEqual([]);
    }
  });

  it("normaliza feriados da BrasilAPI descartando itens inválidos", () => {
    const out = normalizarFeriadosBrasilApi([
      { date: "2026-01-01", name: "Confraternização mundial", type: "national" },
      { date: "2026-04-21", name: "Tiradentes", type: "national" },
      { date: "bad", name: "X" },
      null,
    ]);
    expect(out).toHaveLength(2);
  });
});

describe("SETOR 8 - Deduplicação por hash_dedup e fonte real", () => {
  it("gerarNoticiaRodizio usa fonte CET-SP e hash determinístico", async () => {
    const d = dataSp(2026, 12, 7);
    const a = await gerarNoticiaRodizio(d, []);
    const b = await gerarNoticiaRodizio(d, []);
    expect(a.categoria).toBe("rodizio");
    expect(a.fonte_nome).toBe("CET-SP");
    expect(a.fonte_url).toBe("https://www.cetsp.com.br/");
    expect(a.hash_dedup).toBe(b.hash_dedup);
    expect(a.publicado_em).toBeTruthy();
    expect(a.valido_ate).toBeTruthy();
  });

  it("upsert lógico 2x não duplica itens", async () => {
    const rod = await gerarNoticiaRodizio(dataSp(2026, 12, 7), []);
    const fer = await gerarNoticiaFeriado(dataSp(2026, 4, 21), [
      { date: "2026-04-21", name: "Tiradentes", type: "national" },
    ]);
    expect(fer).not.toBeNull();
    const lote = [rod, fer!];

    let banco = aplicarUpsertLogico([], lote);
    expect(banco).toHaveLength(2);
    banco = aplicarUpsertLogico(banco, lote);
    expect(banco).toHaveLength(2);
    expect(new Set(banco.map((n) => n.hash_dedup)).size).toBe(2);
  });
});

describe("SETOR 8 - Migration, RLS e Edge Function", () => {
  const mig = read(MIG);
  const fn = read(FN);
  const logic = read(LOGIC);

  it("cria radar_noticias com categorias, status exigidos e hash_dedup unique", () => {
    expect(mig).toMatch(/CREATE TABLE IF NOT EXISTS public\.radar_noticias/i);
    for (const campo of [
      "id uuid",
      "categoria text",
      "titulo text",
      "resumo text",
      "regiao text",
      "fonte_nome text",
      "fonte_url text",
      "publicado_em timestamptz",
      "valido_ate timestamptz",
      "dados_json jsonb",
      "hash_dedup text NOT NULL UNIQUE",
      "ativo boolean",
      "created_at timestamptz",
    ]) {
      expect(mig).toContain(campo);
    }
    for (const cat of [
      "rodizio",
      "transito_alagamento",
      "combustivel",
      "pedagio",
      "feriado",
      "aviso_operacional",
    ]) {
      expect(mig).toContain(`'${cat}'`);
    }
  });

  it("RLS: leitura autenticada ativo/não expirado; escrita staff/admin e service_role", () => {
    expect(mig).toMatch(/ENABLE ROW LEVEL SECURITY/i);
    expect(mig).toMatch(/rn_select_public[\s\S]*ativo = true[\s\S]*valido_ate IS NULL OR valido_ate > now\(\)/i);
    expect(mig).toMatch(/rn_insert_staff[\s\S]*public\.f_app_is_staff\(\)/i);
    expect(mig).toMatch(/rn_update_staff[\s\S]*public\.f_app_is_staff\(\)/i);
    expect(mig).toMatch(/rn_delete_staff[\s\S]*public\.f_app_is_staff\(\)/i);
    expect(mig).toMatch(/GRANT ALL ON public\.radar_noticias TO service_role/i);
    expect(mig).toMatch(/REVOKE ALL ON public\.radar_noticias FROM PUBLIC, anon/i);
  });

  it("inclui comentário de agendamento pg_cron/Supabase Cron sem executar", () => {
    expect(mig).toContain("pg_cron");
    expect(mig).toContain("cron.schedule");
    expect(mig).toContain("radar-noticias-sync");
    // Exemplo precisa estar comentado (não executa remoto na aplicação).
    const scheduleLines = mig
      .split(/\r?\n/)
      .filter((l) => l.includes("cron.schedule("));
    expect(scheduleLines.length).toBeGreaterThan(0);
    for (const l of scheduleLines) {
      expect(l.trim().startsWith("--")).toBe(true);
    }
  });

  it("Edge Function usa fontes reais, BrasilAPI e upsert onConflict hash_dedup", () => {
    expect(fn).toContain("https://brasilapi.com.br/api/feriados/v1/");
    expect(fn).toContain('onConflict: "hash_dedup"');
    expect(fn).toContain('from("radar_noticias")');
    expect(fn).toContain("aguardando_integracao");
    expect(logic).toContain("calcularRodizioSp");
    expect(logic).toContain("CET-SP");
    expect(logic).toContain("BrasilAPI");
    expect(Object.keys(STATUS_AGUARDANDO_INTEGRACAO)).toEqual([
      "transito_alagamento",
      "combustivel",
      "pedagio",
    ]);
  });

  it("não inventa preços/notícias fictícias no fluxo", () => {
    // Categorias sem integração ativa não geram linhas automáticas.
    for (const cat of ["transito_alagamento", "combustivel", "pedagio"]) {
      expect(fn).not.toContain(`categoria: "${cat}"`);
      expect(logic).not.toContain(`categoria: "${cat}"`);
    }
    expect(fn).not.toMatch(/R\$\s*\d/);
    expect(logic).not.toMatch(/R\$\s*\d/);
  });
});
