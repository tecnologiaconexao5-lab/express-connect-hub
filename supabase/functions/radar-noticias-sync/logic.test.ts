// SETOR 8 — testes da regra pura (rodízio SP, feriados e deduplicação).
// Executar com Deno: deno test supabase/functions/radar-noticias-sync/logic.test.ts
// Alternativa sem Deno instalado: npx tsx supabase/functions/radar-noticias-sync/logic.test.ts
import assert from "node:assert/strict";
import {
  aplicarUpsertLogico,
  calcularRodizioSp,
  dataSpIso,
  gerarNoticiaFeriado,
  gerarNoticiaRodizio,
  feriadosMunicipaisSpFixos,
  normalizarFeriadosBrasilApi,
} from "./logic.ts";

function dataSp(ano: number, mes: number, dia: number, hora = 12): Date {
  // 12:00 em Brasília (UTC-3) = 15:00 UTC
  return new Date(Date.UTC(ano, mes - 1, dia, hora + 3, 0, 0));
}

let pass = 0;
let fail = 0;
function check(name: string, fn: () => void) {
  try {
    fn();
    pass++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    fail++;
    console.log(`  FAIL  ${name} -> ${(e as Error).message}`);
  }
}

async function checkAsync(name: string, fn: () => Promise<void>) {
  try {
    await fn();
    pass++;
    console.log(`  PASS  ${name}`);
  } catch (e) {
    fail++;
    console.log(`  FAIL  ${name} -> ${(e as Error).message}`);
  }
}

async function main() {
  console.log("=== SETOR 8 — REGRA RODÍZIO SP / DEDUP ===");

  // 2026-12-21 é segunda-feira; 22 ter; 23 qua; 24 qui; 25 sex (Natal -> feriado).
  // Usamos semana sem feriado em 2026: 07/12 (seg) a 11/12 (sex).
  check("segunda-feira -> finais 1 e 2", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 7));
    assert.equal(r.diaSemana, 1);
    assert.equal(r.suspenso, false);
    assert.deepEqual(r.finaisPlaca, ["1", "2"]);
  });
  check("terça-feira -> finais 3 e 4", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 8));
    assert.equal(r.diaSemana, 2);
    assert.deepEqual(r.finaisPlaca, ["3", "4"]);
  });
  check("quarta-feira -> finais 5 e 6", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 9));
    assert.equal(r.diaSemana, 3);
    assert.deepEqual(r.finaisPlaca, ["5", "6"]);
  });
  check("quinta-feira -> finais 7 e 8", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 10));
    assert.equal(r.diaSemana, 4);
    assert.deepEqual(r.finaisPlaca, ["7", "8"]);
  });
  check("sexta-feira -> finais 9 e 0", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 11));
    assert.equal(r.diaSemana, 5);
    assert.deepEqual(r.finaisPlaca, ["9", "0"]);
  });
  check("sábado -> Rodízio suspenso", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 12));
    assert.equal(r.suspenso, true);
    assert.equal(r.titulo, "Rodízio SP suspenso hoje");
    assert.deepEqual(r.finaisPlaca, []);
  });
  check("domingo -> Rodízio suspenso", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 13));
    assert.equal(r.suspenso, true);
    assert.deepEqual(r.finaisPlaca, []);
  });
  check("feriado nacional (Tiradentes 21/04/2026, terça) -> suspenso", () => {
    const r = calcularRodizioSp(dataSp(2026, 4, 21));
    assert.equal(r.diaSemana, 2);
    assert.equal(r.suspenso, true);
    assert.match(r.resumo, /Tiradentes/i);
  });
  check("feriado municipal SP (25/01) -> suspenso", () => {
    const feriados = feriadosMunicipaisSpFixos(2026);
    const r = calcularRodizioSp(dataSp(2026, 1, 25), feriados);
    assert.equal(r.suspenso, true);
  });
  check("feriado explícito via parâmetro -> suspenso", () => {
    const r = calcularRodizioSp(dataSp(2026, 12, 7), [
      { date: "2026-12-07", name: "Feriado teste" },
    ]);
    assert.equal(r.suspenso, true);
    assert.equal(r.motivoSuspensao, "Feriado teste");
  });

  check("dataSpIso usa timezone America/Sao_Paulo", () => {
    // 2026-12-20 01:00 UTC = 2026-12-19 22:00 em SP
    const d = new Date("2026-12-20T01:00:00Z");
    assert.equal(dataSpIso(d), "2026-12-19");
  });

  check("normalizarFeriadosBrasilApi aceita lista real e descarta inválidos", () => {
    const out = normalizarFeriadosBrasilApi([
      { date: "2026-01-01", name: "Confraternização mundial", type: "national" },
      { date: "invalido", name: "X" },
      null,
    ]);
    assert.equal(out.length, 1);
    assert.equal(out[0].date, "2026-01-01");
  });

  await checkAsync("gerarNoticiaRodizio tem fonte CET-SP e hash determinístico", async () => {
    const d = dataSp(2026, 12, 7);
    const a = await gerarNoticiaRodizio(d, []);
    const b = await gerarNoticiaRodizio(d, []);
    assert.equal(a.categoria, "rodizio");
    assert.equal(a.fonte_nome, "CET-SP");
    assert.equal(a.fonte_url, "https://www.cetsp.com.br/");
    assert.equal(a.hash_dedup, b.hash_dedup);
    assert.ok(a.valido_ate);
  });

  await checkAsync("upsert lógico 2x por hash_dedup não duplica", async () => {
    const d = dataSp(2026, 12, 7);
    const rod = await gerarNoticiaRodizio(d, []);
    const fer = await gerarNoticiaFeriado(dataSp(2026, 4, 21), [
      { date: "2026-04-21", name: "Tiradentes", type: "national" },
    ]);
    assert.ok(fer);
    const lote = [rod, fer as NonNullable<typeof fer>];

    let banco: typeof lote = [];
    banco = aplicarUpsertLogico(banco, lote); // 1ª execução
    assert.equal(banco.length, 2);
    banco = aplicarUpsertLogico(banco, lote); // 2ª execução
    assert.equal(banco.length, 2);
    assert.equal(new Set(banco.map((n) => n.hash_dedup)).size, 2);
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail > 0) process.exit(1);
}

main();
