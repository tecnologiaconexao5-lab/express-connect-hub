/**
 * Aplica (ou simula) a migration:
 *   APP PRESTADOR — upload de foto de documento + horários reais da alocação.
 *
 *   node scripts/_apply_homologacao_app_upload_colunas_escala.cjs          -> dry-run (BEGIN/ROLLBACK)
 *   node scripts/_apply_homologacao_app_upload_colunas_escala.cjs --apply  -> COMMIT + verificação
 */
const { Client } = require("pg");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const APPLY = process.argv.includes("--apply");
const DB_URL =
  process.env.DATABASE_URL ||
  "postgresql://postgres.uwrvzsjtpgaifkktpepn:ConexaoExpress_DB_2026%21%23@aws-1-sa-east-1.pooler.supabase.com:5432/postgres";

const migrationFile = path.join(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261209000001_homologacao_app_upload_doc_colunas_escala.sql"
);

const COLUNAS_ALOCACAO = [
  "horario_chegada_real",
  "horario_inicio_carregamento",
  "horario_fim_carregamento",
  "horario_saida_real",
];

const POLICIES_TABELA = ["homolog_itens_prestador_update", "homolog_itens_prestador_select"];
const POLICIES_STORAGE = [
  "homologacao_bucket_select",
  "homologacao_bucket_insert",
  "homologacao_bucket_update",
  "homologacao_bucket_delete",
];

const sql = fs.readFileSync(migrationFile, "utf8");

async function verificar(client) {
  const out = [];

  // (1) Policies na tabela prestador_homologacao_itens
  const polTabela = await client.query(
    "select policyname from pg_policies where schemaname='public' and tablename='prestador_homologacao_itens'"
  );
  const nomesTabela = new Set(polTabela.rows.map((r) => r.policyname));
  for (const p of POLICIES_TABELA) {
    out.push(nomesTabela.has(p) ? `[OK] policy ${p}` : `[FALHOU] policy ${p} ausente`);
  }

  // (2) Policies no bucket homologacao-prestador
  const polStorage = await client.query(
    "select policyname from pg_policies where schemaname='storage' and tablename='objects'"
  );
  const nomesStorage = new Set(polStorage.rows.map((r) => r.policyname));
  for (const p of POLICIES_STORAGE) {
    out.push(nomesStorage.has(p) ? `[OK] storage policy ${p}` : `[FALHOU] storage policy ${p} ausente`);
  }

  const bucket = await client.query(
    "select id, public from storage.buckets where id='homologacao-prestador'"
  );
  out.push(
    bucket.rows.length
      ? `[OK] bucket homologacao-prestador (public=${bucket.rows[0].public})`
      : "[FALHOU] bucket homologacao-prestador ausente"
  );

  // (3) Colunas em alocacoes_escala
  const cols = await client.query(
    "select column_name, data_type from information_schema.columns where table_schema='public' and table_name='alocacoes_escala' and column_name = any($1)",
    [COLUNAS_ALOCACAO]
  );
  const mapa = new Map(cols.rows.map((r) => [r.column_name, r.data_type]));
  for (const c of COLUNAS_ALOCACAO) {
    if (!mapa.has(c)) out.push(`[FALHOU] alocacoes_escala.${c} ausente`);
    else if (mapa.get(c) !== "timestamp with time zone")
      out.push(`[FALHOU] alocacoes_escala.${c} tipo ${mapa.get(c)} (esperado timestamptz)`);
    else out.push(`[OK] alocacoes_escala.${c} (timestamptz)`);
  }

  return out;
}

(async () => {
  const client = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("BEGIN");
    console.log(`Conectado. ${APPLY ? "APLICANDO (commit)" : "DRY-RUN (rollback)"} ...`);
    await client.query(sql);
    const checks = await verificar(client);
    checks.forEach((l) => console.log("  " + l));
    const falhas = checks.filter((l) => l.startsWith("[FALHOU]"));
    if (APPLY) {
      if (falhas.length) {
        await client.query("ROLLBACK");
        console.error(`ROLLBACK — ${falhas.length} verificacao(oes) falharam; nada foi aplicado.`);
        process.exitCode = 1;
      } else {
        await client.query("COMMIT");
        console.log("COMMIT OK — migration aplicada.");
      }
    } else {
      await client.query("ROLLBACK");
      console.log("ROLLBACK OK — nada foi alterado (use --apply para aplicar).");
    }
  } catch (err) {
    await client.query("ROLLBACK");
    console.error("ERRO:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
