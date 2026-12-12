/**
 * Aplica a migration idempotente FISCAL:
 *  - limpeza de .onion / "visit http" nas Regras Fiscais e documentos fiscais
 *  - blindagem de RLS das Regras Fiscais (f_app_is_staff()) + trigger anti-spam
 *  - coluna configuracoes_fiscais.provedor_transmissao (focus_nfe | sefaz_direto_a1)
 *
 * Uso:
 *   node scripts/_apply_fiscal_cleanup_rls_provedor.cjs            (dry-run: rollback)
 *   node scripts/_apply_fiscal_cleanup_rls_provedor.cjs --apply    (commit)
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
  "20261212000003_fiscal_cleanup_rls_provedor_emissao.sql",
);

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration nao encontrada: ${MIGRATION}`);

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const q = async (text, params = []) => client.query(text, params);
  const scalar = async (text, params = []) => (await q(text, params)).rows[0];

  const contarOnion = async (table) => {
    const exists = await scalar(
      `SELECT to_regclass($1) IS NOT NULL AS ok`,
      [`public.${table}`],
    );
    if (!exists || !exists.ok) return null;
    return scalar(`
      SELECT count(*)::int AS n FROM (
        SELECT id, to_jsonb(t) AS j FROM public.${table} t
      ) x
      WHERE x.j::text ILIKE '%.onion%' OR x.j::text ILIKE '%visit http%'
    `);
  };

  try {
    await q("BEGIN");

    const antes = {};
    for (const t of ["regras_fiscais_cte", "regras_fiscais_nfse", "fiscal_ctes", "fiscal_mdfes", "fiscal_nfse", "configuracoes_fiscais"]) {
      antes[t] = await contarOnion(t);
    }

    console.log("Aplicando migration fiscal (idempotente)...");
    await q(sql);

    const depois = {};
    for (const t of Object.keys(antes)) {
      depois[t] = await contarOnion(t);
    }

    for (const t of Object.keys(antes)) {
      if (antes[t] !== null) {
        console.log(`  ${t}: .onion antes=${antes[t].n} depois=${depois[t].n}`);
        assert(depois[t].n === 0, `${t} ainda possui registros .onion (${depois[t].n})`);
      }
    }

    const col = await scalar(`
      SELECT count(*)::int AS n FROM information_schema.columns
      WHERE table_schema='public' AND table_name='configuracoes_fiscais'
        AND column_name='provedor_transmissao'
    `);
    assert(col.n === 1, "coluna provedor_transmissao nao foi criada");

    const policies = await scalar(`
      SELECT count(*)::int AS n FROM pg_policies
      WHERE schemaname='public'
        AND tablename IN ('regras_fiscais_cte','regras_fiscais_nfse')
        AND policyname IN (
          'rfc_select_staff','rfc_insert_staff','rfc_update_staff','rfc_delete_staff',
          'rfn_select_staff','rfn_insert_staff','rfn_update_staff','rfn_delete_staff'
        )
    `);
    assert(policies.n === 8, `policies esperadas=8 encontradas=${policies.n}`);

    const anonPriv = await scalar(`
      SELECT
        has_table_privilege('anon','public.regras_fiscais_cte','INSERT') AS cte_ins,
        has_table_privilege('anon','public.regras_fiscais_nfse','INSERT') AS nfse_ins
    `);
    assert(anonPriv.cte_ins === false, "anon ainda pode INSERT em regras_fiscais_cte");
    assert(anonPriv.nfse_ins === false, "anon ainda pode INSERT em regras_fiscais_nfse");

    const triggers = await scalar(`
      SELECT count(*)::int AS n FROM pg_trigger
      WHERE tgname='trg_bloquear_onion' AND NOT tgisinternal
    `);
    assert(triggers.n >= 2, `triggers anti-onion esperados>=2 encontrados=${triggers.n}`);

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration fiscal aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluido. Use --apply para aplicar.");
    }
  } catch (err) {
    try { await q("ROLLBACK"); } catch (_) {}
    console.error("FALHA:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("FALHA FATAL:", err.message);
  process.exit(1);
});
