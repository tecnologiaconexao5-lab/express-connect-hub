/**
 * Aplica a migration PROMPT 4 (cadastros do App, modalidades, senha e rota).
 *
 * Uso:
 *   node scripts/_apply_app_cadastros_modalidades_rota.cjs            (dry-run)
 *   node scripts/_apply_app_cadastros_modalidades_rota.cjs --apply    (COMMIT)
 */
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true });
const { Client } = require("pg");

const MIGRATION = path.resolve(
  process.cwd(),
  "supabase/migrations/20261212000000_app_cadastros_modalidades_rota.sql",
);

async function inspecionar(client) {
  const cols = await client.query(
    "select column_name from information_schema.columns where table_schema='public' and table_name='prestadores' and column_name in ('categoria_veiculo','placa') order by column_name",
  );
  const policies = await client.query(
    "select policyname from pg_policies where schemaname='public' and tablename='prestadores' and policyname in ('prestadores_insert_own','prestadores_update_own') order by policyname",
  );
  const fns = await client.query(
    "select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('f_definir_senha_prestador','f_trg_alocacao_rota_app','f_buscar_operacoes_motorista','f_buscar_operacoes_motorista_base') order by p.proname",
  );
  const triggers = await client.query(
    "select t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid where c.relname='prestadores' and t.tgname in ('trg_prestador_autocadastro_guard','trg_sync_prestador_veiculo_principal') order by t.tgname",
  );
  const orfaos = await client.query(
    `select count(*)::int n from auth.users u left join public.prestadores p on p.auth_user_id=u.id
      where p.id is null and u.email is not null
        and (u.raw_user_meta_data->>'origem'='app_prestador' or u.raw_user_meta_data->>'tipo_usuario'='prestador')`,
  );
  const rotaPendente = await client.query(
    `select count(*)::int n from public.alocacoes_escala
      where ordem_servico_id is not null
        and (coalesce(btrim(origem),'')='' or coalesce(btrim(destino),'')='' or metadata is null
             or metadata->>'origem_cidade' is null or metadata->>'destino_cidade' is null)`,
  );
  return {
    colunas: cols.rows.map((r) => r.column_name),
    policies: policies.rows.map((r) => r.policyname),
    funcoes: fns.rows.map((r) => r.proname),
    triggers: triggers.rows.map((r) => r.tgname),
    orfaos: orfaos.rows[0].n,
    rotaPendente: rotaPendente.rows[0].n,
  };
}

(async () => {
  const apply = process.argv.includes("--apply");
  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    const pos = await inspecionar(client);
    console.log(`\n=== ${apply ? "APPLY (COMMIT)" : "DRY-RUN (ROLLBACK)"} ===`);
    console.log("colunas:", pos.colunas.join(", ") || "(nenhuma)");
    console.log("policies:", pos.policies.join(", ") || "(nenhuma)");
    console.log("funções:", pos.funcoes.join(", ") || "(nenhuma)");
    console.log("triggers prestadores:", pos.triggers.join(", ") || "(nenhum)");
    console.log("órfãos auth sincronizáveis:", pos.orfaos);
    console.log("alocações com rota pendente:", pos.rotaPendente);
    if (apply) {
      await client.query("COMMIT");
      console.log("\n✅ COMMIT efetuado.");
    } else {
      await client.query("ROLLBACK");
      console.log("\n↩️  Rollback efetuado (dry-run). Use --apply para efetivar.");
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("\n❌ Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
