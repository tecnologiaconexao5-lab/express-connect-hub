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
  "20261216000000_fix_transicao_status_alocacao.sql",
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

    const fn = await one(
      `SELECT prosrc FROM pg_proc WHERE proname='f_validar_transicao_status_alocacao' LIMIT 1`,
    );
    const src = String(fn?.prosrc || "");
    console.log(src.includes("IS NOT DISTINCT FROM OLD.status") ? "OK  funcao ignora mesmo status" : "FAIL funcao sem guarda");
    const trg = await one(
      `SELECT tgname, pg_get_triggerdef(oid) def FROM pg_trigger
        WHERE tgname='trg_validar_transicao_status_alocacao' LIMIT 1`,
    );
    console.log(trg ? "OK  trigger criado" : "FAIL trigger ausente");
    console.log(trg && /IS DISTINCT FROM/i.test(trg.def) ? "OK  WHEN guard distinct" : "FAIL WHEN guard");

    // Prova funcional em SAVEPOINT: UPDATE de data com mesmo status deve passar;
    // transição inválida deve bloquear.
    await q("SAVEPOINT prova_transicao");
    const aloc = await one(
      `INSERT INTO public.alocacoes_escala (data_escala, tipo_veiculo, status)
       VALUES (CURRENT_DATE, 'moto', 'aguardando_aceite') RETURNING id`,
    );
    await q(
      `UPDATE public.alocacoes_escala SET data_escala = CURRENT_DATE + 1, status = 'aguardando_aceite' WHERE id = $1`,
      [aloc.id],
    );
    console.log("OK  update mesma data/status permitido");
    let bloqueou = false;
    try {
      await q(`UPDATE public.alocacoes_escala SET status = 'concluida' WHERE id = $1`, [aloc.id]);
    } catch (e) {
      bloqueou = /TRANSICAO INVALIDA/i.test(String(e.message || ""));
    }
    console.log(bloqueou ? "OK  transicao invalida bloqueada" : "FAIL transicao invalida nao bloqueou");
    await q("ROLLBACK TO SAVEPOINT prova_transicao");

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT concluido.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK concluido (dry-run).");
    }
  } catch (e) {
    await q("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("ERRO:", e.message);
  process.exit(1);
});
