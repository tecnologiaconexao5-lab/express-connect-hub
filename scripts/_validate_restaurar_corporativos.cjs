/* Validacao final: SQL (post-commit) + REST real (login admconexao2 e leitura de vinculos).
 * Uso: node scripts/_validate_restaurar_corporativos.cjs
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

const URL = "https://uwrvzsjtpgaifkktpepn.supabase.co";
const ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InV3cnZ6c2p0cGdhaWZra3RwZXBuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzY0Njk4NDMsImV4cCI6MjA5MjA0NTg0M30.0G0b-0FUs-5DxOziWD3clXbXXz0Fq2mx9-d0-V08TGs";
const EMAIL = env.E2E_LIVE_EMAIL || "admconexao2@gmail.com";
const PASSWORD = env.E2E_LIVE_PASSWORD || "";

const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

(async () => {
  await db.connect();
  const sqlRows = (
    await db.query(
      `SELECT u.email, tu.papel, tu.status, t.nome AS tenant,
              (SELECT count(*)::int FROM auth.identities i WHERE i.user_id = u.id AND i.provider='email') AS identidades
         FROM public.tenant_usuarios tu
         JOIN auth.users u ON u.id = tu.user_id
         JOIN public.tenants t ON t.id = tu.tenant_id
        ORDER BY u.email`
    )
  ).rows;
  await db.end();

  const sqlOk =
    sqlRows.length === 8 &&
    sqlRows.every((r) => r.status === "ativo" && r.identidades >= 1 && !!r.tenant);

  const out = { sql: { total: sqlRows.length, ok: sqlOk, usuarios: sqlRows } };

  const loginRes = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const loginBody = await loginRes.json().catch(() => ({}));
  const token = loginBody.access_token || null;
  out.rest = { login_status: loginRes.status, user_id: loginBody.user?.id || null };

  if (token) {
    const perfilRes = await fetch(
      `${URL}/rest/v1/tenant_usuarios?select=papel,tenants!inner(nome)&user_id=eq.${out.rest.user_id}&status=eq.ativo&limit=1`,
      { headers: { apikey: ANON, Authorization: `Bearer ${token}` } }
    );
    out.rest.perfil_status = perfilRes.status;
    out.rest.perfil_body = await perfilRes.text();

    const allRes = await fetch(
      `${URL}/rest/v1/tenant_usuarios?select=user_id,papel,status,tenants(nome)&order=papel`,
      { headers: { apikey: ANON, Authorization: `Bearer ${token}` } }
    );
    out.rest.todos_status = allRes.status;
    const todos = await allRes.json().catch(() => []);
    out.rest.todos_total = Array.isArray(todos) ? todos.length : null;
    out.rest.ok =
      out.rest.login_status === 200 &&
      perfilRes.status === 200 &&
      JSON.parse(out.rest.perfil_body || "[]").length === 1 &&
      Array.isArray(todos) &&
      todos.length === 8 &&
      todos.every((r) => r.status === "ativo");
  } else {
    out.rest.ok = false;
  }

  console.log(JSON.stringify(out, null, 2));
})().catch((e) => {
  console.error("FALHA", e.message);
  process.exit(1);
});
