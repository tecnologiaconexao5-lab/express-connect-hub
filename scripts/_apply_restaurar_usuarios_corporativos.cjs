/* RESTAURAR USUARIOS CORPORATIVOS — identidades + tenant_usuarios
 * Restaura as contas @conexaoexpress.com.br validas + admconexao2@gmail.com
 * com seus papeis, evitando @teste.com / prestador_* / cliente* / nao confirmadas.
 * Uso: node scripts/_apply_restaurar_usuarios_corporativos.cjs [--apply]  (default dry-run)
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
const MIGRATION = path.join(
  root,
  "supabase",
  "migrations",
  "20261211000001_restaurar_usuarios_corporativos_tenant_usuarios.sql"
);

const EXPECTED = {
  "tamiris.castilho@conexaoexpress.com.br": "super_admin",
  "financeiro@conexaoexpress.com.br": "financeiro",
  "comercial@conexaoexpress.com.br": "comercial",
  "operacional@conexaoexpress.com.br": "operacional",
  "contato@conexaoexpress.com.br": "atendimento",
  "adm1@conexaoexpress.com.br": "super_admin",
  "adm2@conexaoexpress.com.br": "super_admin",
  "admconexao2@gmail.com": "super_admin",
};
const EMAILS = Object.keys(EXPECTED);

const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const out = { modo: APPLY ? "APPLY" : "DRY_RUN" };
async function q(sql, params) {
  return (await db.query(sql, params)).rows;
}

(async () => {
  await db.connect();
  await db.query("BEGIN");

  out.antes_total = (await q(`SELECT count(*)::int c FROM public.tenant_usuarios`))[0].c;

  await db.query(readFileSync(MIGRATION, "utf8"));

  const linhas = await q(
    `SELECT u.id AS user_id, u.email,
            (SELECT count(*)::int FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email') AS identidades,
            tu.papel, tu.status, t.nome AS tenant_nome
       FROM auth.users u
       LEFT JOIN public.tenant_usuarios tu ON tu.user_id = u.id
       LEFT JOIN public.tenants t ON t.id = tu.tenant_id
      WHERE lower(u.email) = ANY($1::text[])
      ORDER BY u.email`,
    [EMAILS.map((e) => e.toLowerCase())]
  );

  out.usuarios = linhas.map((r) => {
    const esperado = EXPECTED[r.email.toLowerCase()];
    const ok =
      r.identidades >= 1 &&
      r.status === "ativo" &&
      r.papel === esperado &&
      !!r.tenant_nome;
    return {
      email: r.email,
      user_id: r.user_id,
      identidades: r.identidades,
      papel: r.papel,
      esperado,
      status: r.status,
      tenant: r.tenant_nome,
      ok,
    };
  });

  out.depois_total = (await q(`SELECT count(*)::int c FROM public.tenant_usuarios`))[0].c;
  out.faltando = out.usuarios.filter((u) => !u.ok).map((u) => u.email);

  const ok = out.usuarios.length === EMAILS.length && out.faltando.length === 0;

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

  const file = "C:\\Users\\DIEGOB~1\\AppData\\Local\\Temp\\opencode\\restaurar_corporativos_result.json";
  writeFileSync(file, JSON.stringify(out, null, 2), "utf8");
  console.log(JSON.stringify(out, null, 2));
  await db.end();
  if (!ok) process.exit(2);
})().catch(async (e) => {
  console.error("FALHA", e.message);
  try { await db.query("ROLLBACK"); } catch {}
  try { await db.end(); } catch {}
  process.exit(1);
});
