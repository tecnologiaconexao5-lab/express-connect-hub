// ============================================================
// PROMPT 5A — aplica a migration de RLS de checklists + colunas de
// canhoto NF frente/verso em delivery_proofs.
//
// Uso:
//   node scripts/_apply_prompt5a_checklist_canhoto.cjs           (dry-run: prova + ROLLBACK)
//   node scripts/_apply_prompt5a_checklist_canhoto.cjs --apply   (COMMIT)
//   node scripts/_apply_prompt5a_checklist_canhoto.cjs --check   (read-only)
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const pg = require("pg");

const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261208000001_checklist_rls_canhoto_frente_verso.sql",
);
const APPLY = process.argv.includes("--apply");
const CHECK_ONLY = process.argv.includes("--check");

function carregarDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(env)) return null;
  const linha = fs
    .readFileSync(env, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  if (!linha) return null;
  return linha.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
}

const checks = [];
const registrar = (ok, rotulo, detalhe = "") => {
  checks.push({ ok, rotulo });
  console.log(`${ok ? "  OK " : "FAIL "} ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};

async function provar(client) {
  const cols = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='delivery_proofs'
        AND column_name IN ('tipo_comprovante','canhoto_frente_url','canhoto_verso_url')`,
  );
  const colsSet = new Set(cols.rows.map((r) => r.column_name));
  registrar(colsSet.has("tipo_comprovante"), "coluna delivery_proofs.tipo_comprovante");
  registrar(colsSet.has("canhoto_frente_url"), "coluna delivery_proofs.canhoto_frente_url");
  registrar(colsSet.has("canhoto_verso_url"), "coluna delivery_proofs.canhoto_verso_url");

  const pols = await client.query(
    `SELECT tablename, policyname, cmd FROM pg_policies
      WHERE schemaname='public' AND policyname IN (
        'checklist_modelos_prestador_select',
        'checklist_modelo_itens_prestador_select',
        'aloc_checklist_resp_prestador',
        'aloc_checklist_resp_staff'
      ) ORDER BY tablename, policyname`,
  );
  const polNames = new Set(pols.rows.map((r) => r.policyname));
  registrar(polNames.has("checklist_modelos_prestador_select"), "policy checklist_modelos (SELECT)");
  registrar(polNames.has("checklist_modelo_itens_prestador_select"), "policy checklist_modelo_itens (SELECT)");
  registrar(polNames.has("aloc_checklist_resp_prestador"), "policy alocacao_checklist_respostas (prestador)");
  registrar(polNames.has("aloc_checklist_resp_staff"), "policy alocacao_checklist_respostas (staff)");

  const storagePols = await client.query(
    `SELECT policyname FROM pg_policies
      WHERE schemaname='storage' AND tablename='objects' AND policyname IN (
        'checklist_storage_prestador_select',
        'checklist_storage_prestador_insert',
        'checklist_storage_prestador_update'
      )`,
  );
  const spNames = new Set(storagePols.rows.map((r) => r.policyname));
  registrar(spNames.has("checklist_storage_prestador_select"), "storage policy checklist SELECT");
  registrar(spNames.has("checklist_storage_prestador_insert"), "storage policy checklist INSERT");
  registrar(spNames.has("checklist_storage_prestador_update"), "storage policy checklist UPDATE");

  // Modelos/itens ativos legíveis (dados reais, apenas contagem).
  const modelos = await client.query(`SELECT count(*)::int AS n FROM public.checklist_modelos WHERE ativo = true`);
  registrar(true, "modelos ativos legíveis", `${modelos.rows[0].n} modelo(s)`);

  return checks.every((c) => c.ok);
}

(async () => {
  const client = new pg.Client({ connectionString: carregarDatabaseUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  let ok = false;
  try {
    console.log(CHECK_ONLY ? "MODO CHECK (read-only)" : APPLY ? "MODO APPLY (COMMIT)" : "MODO DRY-RUN (ROLLBACK)");
    if (!CHECK_ONLY) {
      await client.query("BEGIN");
      const sql = fs.readFileSync(MIGRATION, "utf8");
      await client.query(sql);
      console.log("-- migration executada, verificando catálogo --");
    }
    ok = await provar(client);

    if (CHECK_ONLY) {
      // no-op
    } else if (APPLY) {
      if (!ok) throw new Error("Verificação falhou — ROLLBACK.");
      await client.query("COMMIT");
      console.log("COMMIT efetuado.");
      console.log("-- verificação pós-COMMIT --");
      ok = await provar(client);
    } else {
      await client.query("ROLLBACK");
      console.log("ROLLBACK efetuado (dry-run).");
    }
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("ERRO:", e.message);
    ok = false;
  } finally {
    await client.end();
  }
  console.log(ok ? "\nRESULTADO: PASS" : "\nRESULTADO: FAIL");
  process.exit(ok ? 0 : 1);
})();
