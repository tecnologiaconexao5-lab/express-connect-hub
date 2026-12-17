const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const CHECK_ONLY = process.argv.includes("--check");
const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261216000006_limpeza_onion_ocorrencias_torre.sql",
);
const SUSPEITO_SQL = "(https?://|\\.onion([^a-z0-9-]|$)|visit\\s+https?://)";

async function contar(client) {
  const q = async (sql) => (await client.query(sql)).rows[0] || {};
  const totalOc = await q("SELECT count(*)::int AS total FROM public.ocorrencias");
  const orfasOc = await q(
    "SELECT count(*)::int AS total FROM public.ocorrencias WHERE os_id IS NULL AND alocacao_id IS NULL",
  );
  const suspeitasOc = await q(
    `SELECT count(*)::int AS total FROM public.ocorrencias
      WHERE concat_ws(' ', coalesce(tipo,''), coalesce(descricao,''), coalesce(status,''), coalesce(metadata::text,'')) ~* '${SUSPEITO_SQL}'`,
  );
  const paradaExiste = (await q("SELECT to_regclass('public.parada_ocorrencias') IS NOT NULL AS ok")).ok;
  return {
    totalOc: totalOc.total ?? 0,
    orfasOc: orfasOc.total ?? 0,
    suspeitasOc: suspeitasOc.total ?? 0,
    paradaExiste: Boolean(paradaExiste),
  };
}

(async () => {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration nao encontrada: ${MIGRATION}`);
  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    if (CHECK_ONLY) {
      console.log("[--check] ocorrencias:", await contar(client));
      await client.end();
      return;
    }
    await client.query("BEGIN");
    const antes = await contar(client);
    console.log("Antes:", antes);
    await client.query(sql);
    const depois = await contar(client);
    console.log("Depois:", depois);
    const restantes = depois.orfasOc + depois.suspeitasOc;
    if (restantes > 0) {
      await client.query("ROLLBACK");
      throw new Error(`Ainda restam ${restantes} ocorrencia(s) orfa(s)/suspeita(s) — ROLLBACK.`);
    }
    if (APPLY) {
      await client.query("COMMIT");
      console.log("COMMIT concluido — limpeza de ocorrencias aplicada.");
    } else {
      await client.query("ROLLBACK");
      console.log("(dry-run) ROLLBACK — nada persistido. Use --apply.");
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
