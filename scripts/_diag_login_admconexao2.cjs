/* Diagnostico read-only do login admconexao2@gmail.com (sem alterar dados).
 * Uso: node scripts/_diag_login_admconexao2.cjs
 */
const path = require("node:path");
const { readFileSync } = require("node:fs");
const root = process.cwd();
const { Client } = require(path.join(root, "node_modules", "pg"));

const env = {};
for (const line of readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2];
}

const EMAIL = "admconexao2@gmail.com";
const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

async function q(sql, params) {
  return (await db.query(sql, params)).rows;
}

(async () => {
  await db.connect();
  const out = { email: EMAIL };

  out.auth_users = await q(
    `SELECT id, email, email_confirmed_at, confirmed_at, banned_until, deleted_at,
            created_at, last_sign_in_at,
            (encrypted_password IS NOT NULL AND encrypted_password <> '') AS tem_senha
       FROM auth.users WHERE lower(email) = lower($1)`,
    [EMAIL]
  );

  let userId = out.auth_users[0]?.id || null;
  out.user_id = userId;

  if (userId) {
    out.identities = await q(
      `SELECT provider, provider_id, last_sign_in_at FROM auth.identities WHERE user_id = $1`,
      [userId]
    );
    out.tenant_usuarios = await q(
      `SELECT id, tenant_id, user_id, papel, status, criado_em, atualizado_em
         FROM public.tenant_usuarios WHERE user_id = $1`,
      [userId]
    );
    out.tenant_usuarios_join = await q(
      `SELECT tu.id, tu.tenant_id, tu.papel, tu.status, t.nome AS tenant_nome
         FROM public.tenant_usuarios tu
         LEFT JOIN public.tenants t ON t.id = tu.tenant_id
        WHERE tu.user_id = $1`,
      [userId]
    );
  }

  out.tenants = await q(`SELECT id, nome, slug, status FROM public.tenants ORDER BY nome`);

  out.policies_tu = await q(
    `SELECT policyname, cmd, roles::text, qual, with_check
       FROM pg_policies WHERE schemaname='public' AND tablename='tenant_usuarios'`
  );
  out.policies_tenants = await q(
    `SELECT policyname, cmd, roles::text, qual, with_check
       FROM pg_policies WHERE schemaname='public' AND tablename='tenants'`
  );

  out.grants_tu = await q(
    `SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema='public' AND table_name='tenant_usuarios'
      ORDER BY grantee, privilege_type`
  );
  out.grants_tenants = await q(
    `SELECT grantee, privilege_type FROM information_schema.role_table_grants
      WHERE table_schema='public' AND table_name='tenants'
      ORDER BY grantee, privilege_type`
  );

  out.rls_enabled = await q(
    `SELECT relname, relrowsecurity FROM pg_class
      WHERE relname IN ('tenant_usuarios','tenants') AND relnamespace='public'::regnamespace`
  );

  console.log(JSON.stringify(out, null, 2));
  await db.end();
})().catch(async (e) => {
  console.error("FALHA", e.message);
  try { await db.end(); } catch {}
  process.exit(1);
});
