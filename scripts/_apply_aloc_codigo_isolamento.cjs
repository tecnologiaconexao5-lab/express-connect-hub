/**
 * Aplica a migration ALOC-AAAAMMDD-NNNN + isolamento Programação × OS.
 *
 * Uso:
 *   node scripts/_apply_aloc_codigo_isolamento.cjs          (dry-run / ROLLBACK)
 *   node scripts/_apply_aloc_codigo_isolamento.cjs --apply  (COMMIT)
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
  "20261214000000_aloc_codigo_numerico_isolamento_os.sql",
);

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

    const col = await scalar(
      `SELECT COUNT(*)::int AS n FROM information_schema.columns
        WHERE table_name='alocacoes_escala' AND column_name='codigo_alocacao'`,
    );
    check("coluna codigo_alocacao", col?.n === 1);

    const invalidos = await scalar(
      `SELECT COUNT(*)::int AS n FROM public.alocacoes_escala
        WHERE codigo_alocacao IS NULL OR codigo_alocacao !~ '^ALOC-[0-9]{8}-[0-9]{4}$'`,
    );
    check("todos os códigos numéricos", invalidos?.n === 0, `inválidos=${invalidos?.n}`);

    const amostra = await scalar(
      `SELECT codigo_alocacao FROM public.alocacoes_escala ORDER BY created_at DESC LIMIT 1`,
    );
    check("amostra ALOC", /^ALOC-\d{8}-\d{4}$/.test(String(amostra?.codigo_alocacao || "")), amostra?.codigo_alocacao);

    const fn = await scalar(
      `SELECT prosrc FROM pg_proc WHERE proname='f_trg_propagar_financeiro_alocacao' LIMIT 1`,
    );
    check("trigger financeiro não insere OS", !/INSERT INTO ordens_servico/i.test(String(fn?.prosrc || "")));
    check("trigger financeiro não vincula OS", !/UPDATE alocacoes_escala SET ordem_servico_id/i.test(String(fn?.prosrc || "")));

    const osComLetras = await scalar(
      `SELECT COUNT(*)::int AS n FROM public.ordens_servico
        WHERE numero ~* '^(OS-)?ALOC-' AND numero !~ '^ALOC-[0-9]{8}-[0-9]{4}$'`,
    );
    check("OS ALOC legadas normalizadas", osComLetras?.n === 0, `restantes=${osComLetras?.n}`);

    const falhas = checks.filter((c) => !c.ok);
    if (falhas.length) {
      throw new Error(`Verificações falharam: ${falhas.map((f) => f.nome).join(", ")}`);
    }

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada alterado). Use --apply para efetivar.");
    }
  } catch (e) {
    try { await q("ROLLBACK"); } catch (_) {}
    console.error("ERRO:", e.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
