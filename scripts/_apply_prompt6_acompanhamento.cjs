// ============================================================
// PROMPT 6 — aplica migration do acompanhamento público do cliente.
//
// Uso:
//   node scripts/_apply_prompt6_acompanhamento.cjs           (dry-run: prova + ROLLBACK)
//   node scripts/_apply_prompt6_acompanhamento.cjs --apply   (COMMIT)
//   node scripts/_apply_prompt6_acompanhamento.cjs --check   (read-only)
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const pg = require("pg");

const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261208000002_acompanhamento_cliente_publico.sql",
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
  const fns = await client.query(
    `SELECT p.proname, p.prosecdef, pg_get_function_identity_arguments(p.oid) AS args
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname='public'
        AND p.proname IN ('f_consultar_acompanhamento_cliente','f_gerar_token_acompanhamento_cliente')`,
  );
  const porNome = new Map(fns.rows.map((r) => [r.proname, r]));
  registrar(porNome.has("f_consultar_acompanhamento_cliente"), "função f_consultar_acompanhamento_cliente(text)");
  registrar(porNome.has("f_gerar_token_acompanhamento_cliente"), "função f_gerar_token_acompanhamento_cliente(uuid)");
  registrar(!!porNome.get("f_consultar_acompanhamento_cliente")?.prosecdef, "f_consultar é SECURITY DEFINER");
  registrar(!!porNome.get("f_gerar_token_acompanhamento_cliente")?.prosecdef, "f_gerar_token é SECURITY DEFINER");

  const grants = await client.query(
    `SELECT
       has_function_privilege('anon', 'public.f_consultar_acompanhamento_cliente(text)', 'EXECUTE') AS anon_ok,
       has_function_privilege('authenticated', 'public.f_consultar_acompanhamento_cliente(text)', 'EXECUTE') AS auth_ok`,
  );
  registrar(grants.rows[0].anon_ok === true, "GRANT EXECUTE anon (consulta)");
  registrar(grants.rows[0].auth_ok === true, "GRANT EXECUTE authenticated (consulta)");

  const corpo = await client.query(
    `SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='f_consultar_acompanhamento_cliente' LIMIT 1`,
  );
  const src = (corpo.rows[0]?.prosrc || "").toLowerCase();
  registrar(!/valor_repasse|valor_total|margem|custo_prestador|valor_frete/.test(src), "fonte sem campos internos de custo/repasse");

  // Token inválido → ok:false
  const invalido = await client.query(`SELECT public.f_consultar_acompanhamento_cliente('__token_invalido_p6__') AS r`);
  registrar(invalido.rows[0]?.r?.ok === false, "token inválido retorna { ok: false }");

  // Prova funcional com token temporário (SAVEPOINT + ROLLBACK do teste).
  const alvo = await client.query(
    `SELECT id FROM public.alocacoes_escala
      WHERE cliente_id IS NOT NULL
      ORDER BY created_at DESC NULLS LAST LIMIT 1`,
  );
  if (alvo.rowCount === 0) {
    registrar(true, "prova funcional", "sem alocações com cliente_id (ignorado)");
    return checks.every((c) => c.ok);
  }
  const alocacaoId = alvo.rows[0].id;
  await client.query("SAVEPOINT p6_test");
  await client.query(
    `UPDATE public.alocacoes_escala
        SET metadata = coalesce(metadata, '{}'::jsonb) || '{"token_acompanhamento":"__teste_prompt6__"}'::jsonb
      WHERE id = $1`,
    [alocacaoId],
  );
  const resp = await client.query(
    `SELECT public.f_consultar_acompanhamento_cliente('__teste_prompt6__') AS r`,
  );
  const r = resp.rows[0]?.r || {};
  const proibidos = ["valor_repasse", "valor_frete", "valor_total", "margem", "custo", "custo_prestador", "valor_pedagio"];
  const vazou = proibidos.filter((k) => Object.prototype.hasOwnProperty.call(r, k));
  registrar(r.ok === true, "prova funcional: token real retorna ok:true");
  registrar(vazou.length === 0, "prova funcional: JSON sem chaves de custo interno", vazou.join(",") || "—");
  registrar(Array.isArray(r.checklists), "checklists é array");
  registrar(Array.isArray(r.paradas), "paradas é array");
  registrar(typeof r.numero_os === "string", "numero_os presente (string)");
  await client.query("ROLLBACK TO SAVEPOINT p6_test");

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
      ok = await provar(client);
    }

    if (CHECK_ONLY) {
      await client.query("BEGIN");
      ok = await provar(client);
      await client.query("ROLLBACK");
    } else if (APPLY) {
      if (!ok) throw new Error("Verificação falhou — ROLLBACK.");
      await client.query("COMMIT");
      console.log("COMMIT efetuado.");
      console.log("-- verificação pós-COMMIT (transação de teste) --");
      await client.query("BEGIN");
      ok = await provar(client);
      await client.query("ROLLBACK");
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
