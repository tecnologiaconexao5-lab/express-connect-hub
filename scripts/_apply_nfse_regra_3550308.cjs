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
  "20261216000004_nfse_regra_3550308.sql",
);

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const q = (t, p = []) => client.query(t, p);
  const one = async (t, p = []) => (await q(t, p)).rows[0];

  try {
    await q("BEGIN");
    console.log(`Aplicando migration (${APPLY ? "COMMIT" : "ROLLBACK"})...`);
    await q(sql);
    const regra = await one(
      `SELECT id, emitente_id, municipio_prestacao, codigo_servico, coalesce(aliquota_iss,0)::text aliquota, iss_retido, ativo, metadata
         FROM public.regras_fiscais_nfse
        WHERE regexp_replace(coalesce(municipio_prestacao,''), '\\D', '', 'g') = '3550308'
          AND codigo_servico = '16.02.01.002'
        ORDER BY ativo DESC, created_at DESC
        LIMIT 1`,
    );
    if (regra) {
      console.log("OK  regra 3550308:", JSON.stringify(regra));
    } else {
      console.log("FAIL regra 3550308 não encontrada");
      process.exitCode = 1;
    }
    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT concluído.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada alterado).");
    }
  } catch (err) {
    await q("ROLLBACK").catch(() => {});
    console.error("Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
