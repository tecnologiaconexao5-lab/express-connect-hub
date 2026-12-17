const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const CHECK_ONLY = process.argv.includes("--check");
const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261217000000_prestador_acesso_cofre_metadados.sql",
);

const checks = [];
const registrar = (ok, rotulo, detalhe = "") => {
  checks.push({ ok, rotulo, detalhe });
  console.log(`${ok ? "  OK " : "FAIL "} ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};

async function provar(client) {
  const q = async (t, p = []) => (await client.query(t, p)).rows;

  const cols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='prestadores'`,
  )).map((r) => r.column_name));
  registrar(
    ["acesso_email", "acesso_senha_definida_em", "acesso_senha_tipo", "acesso_senha_definida_por", "acesso_senha_definida_por_id"]
      .every((c) => cols.has(c)),
    "metadados de acesso em prestadores",
  );

  const cofre = await q(
    `SELECT to_regclass('public.prestador_acesso_credenciais')::text AS t`,
  );
  registrar(Boolean(cofre[0]?.t), "tabela do cofre existe");

  const cofreCols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='prestador_acesso_credenciais'`,
  )).map((r) => r.column_name));
  registrar(
    ["prestador_id", "senha_cifrada", "senha_tipo", "definida_em", "definida_por", "definida_por_id", "created_at", "updated_at"]
      .every((c) => cofreCols.has(c)),
    "estrutura completa do cofre",
    [...cofreCols].sort().join(", "),
  );

  const rls = await q(
    `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.prestador_acesso_credenciais'::regclass`,
  );
  registrar(rls[0]?.relrowsecurity === true, "RLS habilitado no cofre");

  const policies = await q(
    `SELECT policyname FROM pg_policies
      WHERE schemaname='public' AND tablename='prestador_acesso_credenciais'`,
  );
  registrar(policies.length === 0, "cofre sem policies para clientes");

  const grants = await q(
    `SELECT
       has_table_privilege('anon','public.prestador_acesso_credenciais','SELECT') AS anon_sel,
       has_table_privilege('authenticated','public.prestador_acesso_credenciais','SELECT') AS auth_sel,
       has_table_privilege('authenticated','public.prestador_acesso_credenciais','INSERT') AS auth_ins,
       has_table_privilege('service_role','public.prestador_acesso_credenciais','SELECT') AS srv_sel,
       has_table_privilege('service_role','public.prestador_acesso_credenciais','INSERT') AS srv_ins`,
  );
  const g = grants[0] || {};
  registrar(
    g.anon_sel === false && g.auth_sel === false && g.auth_ins === false && g.srv_sel === true && g.srv_ins === true,
    "grants: anon/authenticated negados, service_role permitido",
    JSON.stringify(g),
  );

  const trig = await q(
    `SELECT tgname FROM pg_trigger
      WHERE tgname='trg_prestador_invalidar_cofre_senha' AND NOT tgisinternal`,
  );
  registrar(trig.length === 1, "trigger de invalidação em auth.users existe");

  const fn = await q(
    `SELECT prosecdef FROM pg_proc WHERE proname='f_prestador_invalidar_cofre_por_troca_senha'`,
  );
  registrar(fn[0]?.prosecdef === true, "função de invalidação é SECURITY DEFINER");

  const lara = await q(
    `SELECT acesso_email, acesso_senha_definida_em, acesso_senha_tipo, acesso_senha_definida_por
       FROM public.prestadores
      WHERE lower(COALESCE(acesso_email,'')) = 'lara@gmail.com'
      LIMIT 1`,
  );
  registrar(
    lara.length === 1 && Boolean(lara[0].acesso_email) && Boolean(lara[0].acesso_senha_definida_em),
    "registro da Lara com metadados de acesso preenchidos",
    lara[0] ? `${lara[0].acesso_email} | ${lara[0].acesso_senha_tipo} | ${lara[0].acesso_senha_definida_por}` : "",
  );
}

async function main() {
  if (CHECK_ONLY && !APPLY) {
    const client = new Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    try {
      await provar(client);
    } finally {
      await client.end();
    }
    process.exit(checks.every((c) => c.ok) ? 0 : 1);
  }

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await provar(client);
    if (APPLY) {
      const ok = checks.every((c) => c.ok);
      if (!ok) {
        await client.query("ROLLBACK");
        console.log("ROLLBACK — verificações falharam");
        process.exit(1);
      }
      await client.query("COMMIT");
      console.log("COMMIT — migration aplicada");
    } else {
      await client.query("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada alterado)");
    }
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("ERRO:", error.message);
    process.exit(1);
  } finally {
    await client.end();
  }
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}

main();
