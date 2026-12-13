/**
 * Aplica a migration idempotente da EVOLUÇÃO OPERACIONAL:
 *   - roteiros_planejados
 *   - colunas de vínculo/financeiro em alocacoes_escala
 *   - metadados de NF/volumes/peso/destinatário em rota_paradas
 *   - RLS staff/prestador
 *
 * Uso:
 *   node scripts/_apply_roteiros_programacao_extrator.cjs            (dry-run)
 *   node scripts/_apply_roteiros_programacao_extrator.cjs --apply    (commit)
 */
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261213000000_roteiros_programacao_extrator.sql",
);

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration não encontrada: ${MIGRATION}`);

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const q = (text, params = []) => client.query(text, params);
  const scalar = async (text, params = []) => (await q(text, params)).rows[0];

  try {
    await q("BEGIN");

    console.log(`Aplicando migration (${APPLY ? "COMMIT" : "ROLLBACK"})...`);
    await q(sql);

    const checks = [];
    const check = (nome, ok, detalhe = "") => {
      checks.push({ nome, ok, detalhe });
      console.log(`${ok ? "OK " : "FAIL"} ${nome}${detalhe ? " — " + detalhe : ""}`);
    };

    const tabela = await scalar(
      `SELECT to_regclass('public.roteiros_planejados') IS NOT NULL AS ok`,
    );
    check("tabela roteiros_planejados", tabela?.ok === true);

    const colAloc = await scalar(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'alocacoes_escala'
        AND column_name IN ('modalidade','enderecos','total_paradas','romaneio_cliente','valor_cliente','valor_prestador','roteiro_planejado_id')
    `);
    check("colunas alocacoes_escala", colAloc?.n === 7, `${colAloc?.n}/7`);

    const colParadas = await scalar(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'rota_paradas'
        AND column_name IN ('tipo','numero_nota','numero_pedido','valor_nf','distancia_km','frete_item','romaneio_id','roteiro_planejado_id','alocacao_id','destinatario','volumes','peso')
    `);
    check("colunas rota_paradas", colParadas?.n === 12, `${colParadas?.n}/12`);

    const policies = await scalar(`
      SELECT count(*)::int AS n
      FROM pg_policies
      WHERE schemaname = 'public'
        AND ((tablename = 'roteiros_planejados' AND policyname LIKE 'rp_%')
          OR (tablename = 'rota_paradas' AND policyname LIKE 'rp_paradas_%'))
    `);
    check("policies RLS", (policies?.n || 0) >= 5, `${policies?.n} policies`);

    const funcionais = await scalar(`
      INSERT INTO public.roteiros_planejados (nome, status, paradas)
      VALUES ('__dry_run__', 'rascunho', '[]'::jsonb)
      RETURNING id
    `);
    check("insert de teste", !!funcionais?.id);

    await q(`DELETE FROM public.roteiros_planejados WHERE nome = '__dry_run__'`);

    const falhas = checks.filter((c) => !c.ok);
    assert(falhas.length === 0, `Falhas: ${falhas.map((f) => f.nome).join(", ")}`);

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada alterado). Use --apply para efetivar.");
    }
  } catch (e) {
    await q("ROLLBACK").catch(() => {});
    console.error("ERRO:", e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main();
