/**
 * Aplica a migration de limpeza/RLS da Biblioteca.
 *
 * Uso:
 *   node scripts/_apply_biblioteca_limpeza_rls_spam.cjs            (dry-run)
 *   node scripts/_apply_biblioteca_limpeza_rls_spam.cjs --apply    (COMMIT)
 */
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true });

const { Client } = require("pg");

const MIGRATION = path.resolve(
  process.cwd(),
  "supabase/migrations/20261211000003_biblioteca_limpeza_rls_spam.sql",
);
const TABLES = ["biblioteca_documentos", "fluxo_recrutamento", "modelos_mensagens"];

async function inspecionar(client) {
  const linhas = [];
  for (const t of TABLES) {
    const cnt = await client.query(`select count(*)::int n from public.${t}`);
    const pol = await client.query(
      "select policyname, cmd, roles::text[] roles from pg_policies where schemaname='public' and tablename=$1 order by policyname",
      [t],
    );
    const anon = await client.query(
      "select privilege_type from information_schema.role_table_grants where table_schema='public' and table_name=$1 and grantee='anon' order by privilege_type",
      [t],
    );
    linhas.push({
      tabela: t,
      registros: cnt.rows[0].n,
      policies: pol.rows.map((p) => `${p.policyname}:${p.cmd}`).join(", "),
      anon: anon.rows.map((g) => g.privilege_type).join(",") || "(nenhum)",
    });
  }
  const spam = await client.query(
    `select
       (select count(*)::int from public.biblioteca_documentos where coalesce(nome,'') ilike '%.onion%' or coalesce(url,'') ilike '%.onion%' or coalesce(caminho,'') ilike '%.onion%') as docs,
       (select count(*)::int from public.fluxo_recrutamento where coalesce(titulo,'') ilike '%.onion%' or coalesce(texto,'') ilike '%.onion%') as fluxo,
       (select count(*)::int from public.modelos_mensagens where coalesce(titulo,'') ilike '%.onion%' or coalesce(texto,'') ilike '%.onion%' or coalesce(cliente_nome,'') ilike '%.onion%') as msgs`,
  );
  return { linhas, spam: spam.rows[0] };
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
    for (const l of pos.linhas) {
      console.log(`[${l.tabela}] registros=${l.registros}`);
      console.log(`  policies: ${l.policies}`);
      console.log(`  anon: ${l.anon}`);
    }
    console.log(
      `\nSpam restante .onion → docs=${pos.spam.docs} fluxo=${pos.spam.fluxo} msgs=${pos.spam.msgs}`,
    );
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
