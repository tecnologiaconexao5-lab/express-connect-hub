/* Teste real REST: login + consulta tenant_usuarios (como o app faz).
 * Uso: node scripts/_diag_login_rest.cjs
 */
const path = require("node:path");
const { readFileSync } = require("node:fs");
const root = process.cwd();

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

async function main() {
  const out = { email: EMAIL };

  const loginRes = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const loginBody = await loginRes.json().catch(() => ({}));
  out.login_status = loginRes.status;
  out.login_error = loginBody.error || loginBody.error_description || null;
  out.user_id = loginBody.user?.id || null;
  const token = loginBody.access_token || null;

  if (token) {
    const qRes = await fetch(
      `${URL}/rest/v1/tenant_usuarios?select=papel,tenants!inner(nome)&user_id=eq.${out.user_id}&status=eq.ativo&limit=1`,
      { headers: { apikey: ANON, Authorization: `Bearer ${token}` } }
    );
    const qText = await qRes.text();
    out.query_status = qRes.status;
    out.query_body = qText;
  }

  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error("FALHA", e.message);
  process.exit(1);
});
