/* Aplica a migration 20261220000000_comprovantes_entrega_pdf_mime.sql.
 * Uso: node scripts/_apply_comprovantes_pdf_mime.cjs [--apply|--check]
 * Sem flag (dry-run) roda em transação e faz ROLLBACK.
 */
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

function lerDatabaseUrl() {
  const env = fs.readFileSync(path.resolve(process.cwd(), ".env"), "utf8");
  const m = env.match(/^DATABASE_URL=(.*)$/m);
  if (!m) throw new Error("DATABASE_URL ausente no .env");
  return m[1].trim().replace(/^["']|["']$/g, "");
}

(async () => {
  const apply = process.argv.includes("--apply");
  const check = process.argv.includes("--check");
  const sql = fs.readFileSync(
    path.resolve(process.cwd(), "supabase/migrations/20261220000000_comprovantes_entrega_pdf_mime.sql"),
    "utf8",
  );
  const client = new Client({ connectionString: lerDatabaseUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("BEGIN");
    if (!check) await client.query(sql);
    const { rows } = await client.query(
      "select id, allowed_mime_types, file_size_limit from storage.buckets where id = 'comprovantes-entrega'",
    );
    const b = rows[0];
    const temPdf = Array.isArray(b?.allowed_mime_types) && b.allowed_mime_types.includes("application/pdf");
    console.log("bucket:", JSON.stringify({ id: b?.id, tem_pdf: temPdf, file_size_limit: b?.file_size_limit }));
    if (!temPdf) throw new Error("application/pdf ausente em allowed_mime_types");
    if (apply && !check) {
      await client.query("COMMIT");
      console.log("COMMIT — migration aplicada");
    } else {
      await client.query("ROLLBACK");
      console.log(check ? "CHECK OK (nada alterado)" : "DRY-RUN OK (ROLLBACK)");
    }
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("ERRO:", e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
