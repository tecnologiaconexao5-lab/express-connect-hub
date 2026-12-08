/**
 * Aplica (ou simula) a migration de Homologacao de Agregados + Checklists.
 *   node scripts/_apply_homologacao_checklists.cjs          -> dry-run (BEGIN/ROLLBACK)
 *   node scripts/_apply_homologacao_checklists.cjs --apply  -> COMMIT + verificacao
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
  "20261208000000_homologacao_agregados_checklists.sql"
);

const TABLES = {
  prestador_homologacao_itens: ["id", "prestador_id", "categoria", "codigo_item", "titulo", "concluido", "anexo_url", "data_validade", "conferido_por", "conferido_em", "observacao"],
  checklist_modelos: ["id", "nome", "cliente_id", "unidade", "tipo_veiculo", "versao", "ativo", "regras_cliente", "created_at", "updated_at"],
  checklist_modelo_itens: ["id", "modelo_id", "etapa", "titulo", "descricao", "rigor", "condicao_gatilho", "exige_foto", "ordem"],
  alocacao_checklist_respostas: ["id", "alocacao_id", "modelo_id", "item_id", "etapa", "concluido", "valor_resposta", "foto_url", "protocolo", "respondido_por", "respondido_em"],
};

const sql = fs.readFileSync(migrationFile, "utf8");

async function verificar(client) {
  const out = [];
  for (const [tabela, cols] of Object.entries(TABLES)) {
    const reg = await client.query("select to_regclass($1) as existe", [`public.${tabela}`]);
    if (!reg.rows[0].existe) {
      out.push(`[FALHOU] tabela ${tabela} NAO existe`);
      continue;
    }
    const r = await client.query(
      "select column_name from information_schema.columns where table_schema='public' and table_name=$1",
      [tabela]
    );
    const existentes = new Set(r.rows.map((x) => x.column_name));
    const faltando = cols.filter((c) => !existentes.has(c));
    if (faltando.length) out.push(`[FALHOU] ${tabela} sem colunas: ${faltando.join(", ")}`);
    else out.push(`[OK] ${tabela} (${cols.length} colunas)`);
  }
  const bucket = await client.query("select id, public from storage.buckets where id='homologacao-prestador'");
  out.push(bucket.rows.length ? `[OK] bucket homologacao-prestador (public=${bucket.rows[0].public})` : "[FALHOU] bucket homologacao-prestador ausente");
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
    if (APPLY) {
      await client.query("COMMIT");
      console.log("COMMIT OK — migration aplicada.");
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
