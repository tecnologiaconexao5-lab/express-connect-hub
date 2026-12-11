/* FIX LOGIN URGENTE — admconexao2@gmail.com
 * Restaura identidade de e-mail + vinculo em public.tenant_usuarios (super_admin).
 * Uso: node scripts/_apply_login_admconexao2.cjs [--apply]   (default = dry-run)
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
const EMAIL = "admconexao2@gmail.com";
const MIGRATION = path.join(
  root,
  "supabase",
  "migrations",
  "20261211000000_fix_login_admconexao2_tenant_usuario.sql"
);

const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const out = { modo: APPLY ? "APPLY" : "DRY_RUN", email: EMAIL };

async function q(sql, params) {
  return (await db.query(sql, params)).rows;
}

(async () => {
  await db.connect();
  await db.query("BEGIN");

  const user = await q(`SELECT id, email FROM auth.users WHERE lower(email) = lower($1) LIMIT 1`, [EMAIL]);
  if (user.length === 0) {
    await db.query("ROLLBACK");
    out.status = "USUARIO_NAO_EXISTE_EM_AUTH";
    console.log(JSON.stringify(out, null, 2));
    await db.end();
    process.exit(2);
  }
  const userId = user[0].id;
  out.user_id = userId;

  const sql = readFileSync(MIGRATION, "utf8");
  await db.query(sql);

  const check = await q(
    `SELECT
       (SELECT count(*)::int FROM auth.identities WHERE user_id = $1 AND provider = 'email') AS identidades,
       (SELECT count(*)::int FROM public.tenant_usuarios WHERE user_id = $1 AND status = 'ativo') AS vinculos_ativos,
       (SELECT tu.papel FROM public.tenant_usuarios tu WHERE tu.user_id = $1 AND tu.status = 'ativo' LIMIT 1) AS papel,
       (SELECT t.nome FROM public.tenant_usuarios tu JOIN public.tenants t ON t.id = tu.tenant_id
         WHERE tu.user_id = $1 AND tu.status = 'ativo' LIMIT 1) AS tenant_nome,
       (SELECT count(*)::int FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'tenant_usuarios' AND policyname = 'tu_select_own') AS policy_own,
       (SELECT count(*)::int FROM pg_class WHERE relname = 'tenant_usuarios' AND relnamespace = 'public'::regnamespace AND relrowsecurity) AS rls_on`,
    [userId]
  );
  out.verificacao = check[0];

  const ok =
    out.verificacao.identidades >= 1 &&
    out.verificacao.vinculos_ativos >= 1 &&
    out.verificacao.papel === "super_admin" &&
    !!out.verificacao.tenant_nome &&
    out.verificacao.policy_own === 1 &&
    out.verificacao.rls_on === 1;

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
    "C:\\Users\\DIEGOB~1\\AppData\\Local\\Temp\\opencode\\login_admconexao2_result.json",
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
