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
  "20261216000002_clientes_contatos_adicionais_admin123.sql",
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

    for (const [tabela, coluna] of [
      ["clientes", "contatos_adicionais"],
      ["clientes", "metadata"],
      ["clientes", "email_financeiro"],
      ["clientes", "emails_copia"],
    ]) {
      const r = await one(
        `SELECT COUNT(*)::int n FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
        [tabela, coluna],
      );
      console.log(r.n === 1 ? `OK  ${tabela}.${coluna}` : `FAIL ${tabela}.${coluna}`);
    }

    const cfg = await one(
      `SELECT valor::text v FROM public.configuracoes_sistema WHERE chave = 'senha_admin' LIMIT 1`,
    );
    console.log(cfg && String(cfg.v).includes("admin123") ? "OK  senha_admin = admin123" : "WARN senha_admin não atualizada");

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
