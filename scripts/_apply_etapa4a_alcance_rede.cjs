// Aplica e valida a migration ETAPA-4A (alcance na Rede + reenvio).
// Uso: node scripts/_apply_etapa4a_alcance_rede.cjs [--apply]
const path = require("path");
const fs = require("fs");
require("dotenv").config();

const connStr = process.env.DATABASE_URL;
if (!connStr) {
  console.error("DATABASE_URL ausente no .env");
  process.exit(1);
}

const aplicar = process.argv.includes("--apply");
const pg = require("pg");

async function main() {
  const client = new pg.Client({ connectionString: connStr, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    const col = async (table, column) => {
      const { rows } = await client.query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
        [table, column],
      );
      return rows.length > 0;
    };

    console.log("[antes] rede_oportunidades.reenviado_em:", await col("rede_oportunidades", "reenviado_em"));
    console.log("[antes] rede_visualizacoes.visualizado_em:", await col("rede_visualizacoes", "visualizado_em"));

    if (aplicar) {
      const sql = fs.readFileSync(
        path.join(__dirname, "..", "supabase", "migrations", "20261129000010_etapa4a_alcance_rede_reenvio.sql"),
        "utf8",
      );
      await client.query(sql);
      console.log("[apply] migration executada.");
    }

    const ok =
      (await col("rede_oportunidades", "reenviado_em")) &&
      (await col("rede_visualizacoes", "visualizado_em"));
    console.log(ok ? "[OK] ETAPA-4A aplicada/validada." : "[PENDENTE] rode com --apply.");
  } catch (err) {
    console.error("Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main();
