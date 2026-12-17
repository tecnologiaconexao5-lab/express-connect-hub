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
  "20261216000005_blindagem_fiscal_certificado_a1.sql",
);

const checks = [];
const registrar = (ok, rotulo, detalhe = "") => {
  checks.push({ ok, rotulo, detalhe });
  console.log(`${ok ? "  OK " : "FAIL "} ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};

async function provar(client) {
  const q = async (t, p = []) => (await client.query(t, p)).rows;

  const certCols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='certificados_fiscais'`,
  )).map((r) => r.column_name));
  registrar(
    ["emitente_id", "storage_path", "cnpj", "razao_social", "senha_criptografada", "validade_fim", "ativo", "metadata"]
      .every((c) => certCols.has(c)),
    "estrutura completa de certificados_fiscais",
    [...certCols].sort().join(", "),
  );

  const configCols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='configuracoes_fiscais'`,
  )).map((r) => r.column_name));
  registrar(
    ["id", "razao_social", "cnpj", "certificado_configurado", "certificado_status", "provedor_transmissao", "metadata"]
      .every((c) => configCols.has(c)),
    "estrutura de configuracoes_fiscais",
  );

  const regrasCols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='regras_fiscais_nfse'`,
  )).map((r) => r.column_name));
  registrar(
    ["id", "emitente_id", "municipio_prestacao", "codigo_servico", "ativo", "metadata"].every((c) => regrasCols.has(c)),
    "estrutura de regras_fiscais_nfse",
  );

  const viewRegras = await q(
    `SELECT 1 FROM information_schema.views WHERE table_schema='public' AND table_name='regras_nfse'`,
  );
  registrar(viewRegras.length > 0, "view de compatibilidade regras_nfse existe");

  const empresasCols = new Set((await q(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='empresas'`,
  )).map((r) => r.column_name));
  registrar(
    ["cnpj", "razao_social", "certificado_configurado", "certificado_storage_path", "certificado_status"].every((c) => empresasCols.has(c)),
    "estrutura de empresas para sincronizacao do certificado",
  );

  const bucket = await q(
    `SELECT id, public, file_size_limit FROM storage.buckets WHERE id='certificados-fiscais'`,
  );
  registrar(Boolean(bucket[0]), "bucket certificados-fiscais existe");
  if (bucket[0]) {
    registrar(bucket[0].public === false, "bucket certificados-fiscais é privado");
    registrar(Number(bucket[0].file_size_limit) === 10485760, "bucket com limite 10 MB");
  }

  const storagePolicies = await q(
    `SELECT policyname, cmd FROM pg_policies
      WHERE schemaname='storage' AND tablename='objects'
        AND policyname LIKE 'certificados_fiscais_%'
      ORDER BY policyname`,
  );
  const cmds = new Set(storagePolicies.map((p) => p.cmd));
  registrar(
    ["SELECT", "INSERT", "UPDATE", "DELETE"].every((c) => cmds.has(c)),
    "policies de Storage para o bucket",
    storagePolicies.map((p) => `${p.policyname}:${p.cmd}`).join(", "),
  );

  const rls = await q(
    `SELECT c.relname, c.relrowsecurity FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname='public' AND c.relname IN ('configuracoes_fiscais','certificados_fiscais','regras_fiscais_nfse','empresas')`,
  );
  registrar(
    rls.length === 4 && rls.every((r) => r.relrowsecurity === true),
    "RLS ativo nas tabelas fiscais/empresas",
    rls.map((r) => `${r.relname}:${r.relrowsecurity}`).join(", "),
  );

  const fk = await q(
    `SELECT confdeltype FROM pg_constraint
      WHERE conname='certificados_fiscais_emitente_id_fkey'
        AND conrelid='public.certificados_fiscais'::regclass`,
  );
  registrar(fk[0]?.confdeltype === "r", "FK de certificados_fiscais usa ON DELETE RESTRICT", String(fk[0]?.confdeltype || ""));

  const triggers = await q(
    `SELECT tgname FROM pg_trigger
      WHERE tgrelid='public.certificados_fiscais'::regclass
        AND NOT tgisinternal
        AND tgname IN ('trg_proteger_certificado_fiscal_delete','trg_proteger_certificado_fiscal_truncate')`,
  );
  registrar(triggers.length === 2, "triggers de proteção contra exclusão/truncate de certificados");

  const totalConfig = await q(`SELECT count(*)::int AS total FROM public.configuracoes_fiscais`);
  registrar(totalConfig[0].total >= 1, "configuracoes_fiscais preservada", `total=${totalConfig[0].total}`);

  const empresaMatriz = await q(
    `SELECT id, cnpj, razao_social FROM public.empresas
      WHERE regexp_replace(coalesce(cnpj,''), '\\D', '', 'g') = '31227975000180'
      LIMIT 1`,
  );
  registrar(Boolean(empresaMatriz[0]), "empresa matriz sincronizada em empresas");
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration nao encontrada: ${MIGRATION}`);
  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    if (CHECK_ONLY) {
      console.log("[--check] estado atual (read-only):");
      await provar(client);
      const falhas = checks.filter((c) => !c.ok);
      await client.end();
      process.exit(falhas.length ? 1 : 0);
    }

    await client.query("BEGIN");
    console.log(`Aplicando migration (${APPLY ? "COMMIT" : "ROLLBACK"}): ${path.basename(MIGRATION)}`);
    await client.query(sql);
    console.log("\n[provas]");
    await provar(client);
    const falhas = checks.filter((c) => !c.ok);
    if (falhas.length) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`\nFALHOU: ${falhas.length}/${checks.length} - ROLLBACK.`);
      process.exitCode = 1;
      return;
    }
    if (APPLY) {
      await client.query("COMMIT");
      console.log(`COMMIT concluido — ${checks.length}/${checks.length} verificacoes OK.`);
    } else {
      await client.query("ROLLBACK");
      console.log("(dry-run) ROLLBACK — nada persistido. Use --apply.");
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Erro:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
