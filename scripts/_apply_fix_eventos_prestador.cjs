/* PROMPT 1 — aplica/valida migration: dedup eventos_oficiais + RPC excluir prestador + senha.
 * Uso: node scripts/_apply_fix_eventos_prestador.cjs [--apply]   (default dry-run)
 */
const path = require("node:path");
const { readFileSync, writeFileSync } = require("node:fs");
const root = process.cwd();
const { Client } = require(path.join(root, "node_modules", "pg"));

const env = {};
for (const line of readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const APPLY = process.argv.includes("--apply");
const TENANT = "00000000-0000-0000-0000-000000000001";
const MIGRATION = path.join(
  root,
  "supabase",
  "migrations",
  "20261211000002_fix_eventos_dedup_rpc_excluir_prestador_senha.sql"
);

const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const out = { modo: APPLY ? "APPLY" : "DRY_RUN" };
async function q(sql, params) {
  return (await db.query(sql, params)).rows;
}

(async () => {
  await db.connect();
  await db.query("BEGIN");

  await db.query(readFileSync(MIGRATION, "utf8"));

  // ---- Teste funcional 1: guard de dedup (savepoint) ----
  await db.query("SAVEPOINT p1_test");
  const entityId = (
    await q(`SELECT gen_random_uuid() AS id`)
  )[0].id;
  await db.query(
    `INSERT INTO public.eventos_oficiais (tenant_id, event_type, entity_type, entity_id)
     VALUES ($1, 'teste.dedup.guard', 'teste', $2)`,
    [TENANT, entityId]
  );
  await db.query(
    `INSERT INTO public.eventos_oficiais (tenant_id, event_type, entity_type, entity_id)
     VALUES ($1, 'teste.dedup.guard', 'teste', $2)`,
    [TENANT, entityId]
  );
  const dedupCount = (
    await q(
      `SELECT count(*)::int c FROM public.eventos_oficiais
        WHERE event_type='teste.dedup.guard' AND entity_id=$1`,
      [entityId]
    )
  )[0].c;
  out.teste_dedup = { inseridos: 2, gravados: dedupCount, ok: dedupCount === 1 };

  // ---- Teste funcional 2: RPC excluir prestador (savepoint) ----
  const prestadorId = (
    await q(
      `INSERT INTO public.prestadores (nome_completo, status)
       VALUES ('TESTE RPC EXCLUSAO (rollback)', 'inativo') RETURNING id`
    )
  )[0].id;
  const rpcRes = await q(`SELECT public.f_excluir_prestador_admin($1) AS r`, [prestadorId]);
  const aindaExiste = (
    await q(`SELECT count(*)::int c FROM public.prestadores WHERE id=$1`, [prestadorId])
  )[0].c;
  out.teste_rpc = {
    retorno_ok: rpcRes[0]?.r?.ok === true,
    removido: aindaExiste === 0,
    ok: rpcRes[0]?.r?.ok === true && aindaExiste === 0,
  };

  await db.query("ROLLBACK TO SAVEPOINT p1_test");

  // ---- Validação de catálogo ----
  const catalog = (
    await q(
      `SELECT
        (SELECT count(*)::int FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
          WHERE n.nspname='public' AND p.proname='f_eventos_oficiais_dedup_guard') AS fn_guard,
        (SELECT count(*)::int FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
          WHERE c.relname='eventos_oficiais' AND t.tgname='trg_eventos_oficiais_dedup_guard' AND NOT t.tgisinternal) AS trg_guard,
        (SELECT count(*)::int FROM pg_indexes WHERE schemaname='public'
          AND tablename='eventos_oficiais' AND indexname='uq_eventos_oficiais_dedup') AS uq_dedup,
        (SELECT prosecdef FROM pg_proc WHERE proname='f_excluir_prestador_admin' AND pronargs=1 LIMIT 1) AS rpc_secdef,
        (SELECT count(*)::int FROM pg_proc WHERE proname='f_excluir_prestador_admin' AND pronargs=1) AS rpc_existe,
        has_function_privilege('authenticated','public.f_excluir_prestador_admin(uuid)','EXECUTE') AS grant_auth,
        has_function_privilege('anon','public.f_excluir_prestador_admin(uuid)','EXECUTE') AS grant_anon,
        (SELECT valor FROM public.configuracoes_sistema WHERE chave='senha_admin') AS senha
      `
    )
  )[0];
  out.catalogo = catalog;

  const ok =
    out.teste_dedup.ok &&
    out.teste_rpc.ok &&
    catalog.fn_guard === 1 &&
    catalog.trg_guard === 1 &&
    catalog.uq_dedup === 1 &&
    catalog.rpc_existe === 1 &&
    catalog.rpc_secdef === true &&
    catalog.grant_auth === true &&
    catalog.grant_anon === false &&
    catalog.senha === "Jususnossocaminho";

  if (!ok) {
    await db.query("ROLLBACK");
    out.status = "INVARIANTE_FALHOU_ROLLBACK";
  } else if (APPLY) {
    await db.query("COMMIT");
    out.status = "COMMIT_OK";
  } else {
    await db.query("ROLLBACK");
    out.status = "DRY_RUN_OK";
  }

  writeFileSync(
    "C:\\Users\\DIEGOB~1\\AppData\\Local\\Temp\\opencode\\fix_eventos_prestador_result.json",
    JSON.stringify(out, null, 2),
    "utf8"
  );
  console.log(JSON.stringify(out, null, 2));
  await db.end();
  if (!ok) process.exit(2);
})().catch(async (e) => {
  console.error("FALHA", e.message);
  try { await db.query("ROLLBACK"); } catch {}
  try { await db.end(); } catch {}
  process.exit(1);
});
