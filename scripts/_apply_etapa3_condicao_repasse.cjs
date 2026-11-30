// Aplica e valida a migration ETAPA-3 (condição de repasse ao prestador).
// Uso: node scripts/_apply_etapa3_condicao_repasse.cjs [--apply]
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
    const cols = async (table) => {
      const { rows } = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema='public' AND table_name=$1
           AND column_name IN ('condicao_repasse_prestador','periodo_repasse','data_previsao_repasse')
         ORDER BY column_name`,
        [table],
      );
      return rows.map((r) => r.column_name);
    };

    const antesOS = await cols("ordens_servico");
    const antesRede = await cols("rede_oportunidades");
    console.log("[antes] ordens_servico:", antesOS.join(", ") || "(nenhuma)");
    console.log("[antes] rede_oportunidades:", antesRede.join(", ") || "(nenhuma)");

    if (aplicar) {
      const sql = fs.readFileSync(
        path.join(__dirname, "..", "supabase", "migrations", "20261129000000_etapa3_condicao_repasse_prestador.sql"),
        "utf8",
      );
      await client.query(sql);
      console.log("[apply] migration executada.");
    }

    const depoisOS = await cols("ordens_servico");
    const depoisRede = await cols("rede_oportunidades");
    console.log("[depois] ordens_servico:", depoisOS.join(", ") || "(nenhuma)");
    console.log("[depois] rede_oportunidades:", depoisRede.join(", ") || "(nenhuma)");

    const { rows: fn } = await client.query(
      `SELECT position('v_data_venc_repasse' in pg_get_functiondef(p.oid)) > 0 AS tem_repasse,
              position('data_previsao_repasse' in pg_get_functiondef(p.oid)) > 0 AS tem_previsao
         FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='public' AND p.proname='f_trg_propagar_financeiro_os'`,
    );
    console.log("[trigger] usa v_data_venc_repasse:", fn[0]?.tem_repasse === true, "| usa data_previsao_repasse:", fn[0]?.tem_previsao === true);

    const ok =
      depoisOS.length === 3 &&
      depoisRede.length === 3 &&
      fn[0]?.tem_repasse === true &&
      fn[0]?.tem_previsao === true;
    console.log(ok ? "[OK] ETAPA-3 aplicada/validada." : "[PENDENTE] rode com --apply.");
  } catch (err) {
    console.error("Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main();
