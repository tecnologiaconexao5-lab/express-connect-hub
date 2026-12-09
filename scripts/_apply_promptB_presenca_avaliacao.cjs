// ============================================================
// PROMPT B — aplica migration de presença/folgas/avaliação/auditoria.
//
// Uso:
//   node scripts/_apply_promptB_presenca_avaliacao.cjs           (dry-run: prova + ROLLBACK)
//   node scripts/_apply_promptB_presenca_avaliacao.cjs --apply   (COMMIT)
//   node scripts/_apply_promptB_presenca_avaliacao.cjs --check   (read-only)
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const pg = require("pg");

const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261209000000_presenca_folgas_avaliacao_auditoria.sql",
);
const APPLY = process.argv.includes("--apply");
const CHECK_ONLY = process.argv.includes("--check");

function carregarDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(env)) return null;
  const linha = fs.readFileSync(env, "utf8").split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
  if (!linha) return null;
  return linha.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
}

const checks = [];
const registrar = (ok, rotulo, detalhe = "") => {
  checks.push(ok);
  console.log(`${ok ? "  OK " : "FAIL "} ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};

async function provar(client) {
  const cons = await client.query(
    `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
      WHERE conrelid='public.alocacoes_escala'::regclass AND conname='alocacoes_escala_status_check'`,
  );
  const def = cons.rows[0]?.def || "";
  registrar(def.includes("indisponivel"), "status CHECK inclui 'indisponivel'");

  const cols = await client.query(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name='delivery_proofs'
        AND column_name IN ('canhoto_fisico_devolvido','canhoto_devolvido_por','canhoto_devolvido_em')`,
  );
  const set = new Set(cols.rows.map((r) => r.column_name));
  registrar(set.has("canhoto_fisico_devolvido"), "delivery_proofs.canhoto_fisico_devolvido");
  registrar(set.has("canhoto_devolvido_por"), "delivery_proofs.canhoto_devolvido_por");
  registrar(set.has("canhoto_devolvido_em"), "delivery_proofs.canhoto_devolvido_em");

  const fn = await client.query(
    `SELECT p.prosecdef,
            has_function_privilege('anon','public.f_registrar_avaliacao_acompanhamento_cliente(text,int,text)','EXECUTE') AS anon_ok,
            has_function_privilege('authenticated','public.f_registrar_avaliacao_acompanhamento_cliente(text,int,text)','EXECUTE') AS auth_ok
       FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='f_registrar_avaliacao_acompanhamento_cliente' LIMIT 1`,
  );
  registrar(fn.rowCount > 0 && fn.rows[0].prosecdef === true, "função avaliação SECURITY DEFINER");
  registrar(fn.rows[0]?.anon_ok === true, "GRANT EXECUTE anon");
  registrar(fn.rows[0]?.auth_ok === true, "GRANT EXECUTE authenticated");

  const invalida = await client.query(
    `SELECT public.f_registrar_avaliacao_acompanhamento_cliente('__token_invalido_b__', 5, 'x') AS r`,
  );
  registrar(invalida.rows[0]?.r?.ok === false, "token inválido retorna ok:false");
  const notaInvalida = await client.query(
    `SELECT public.f_registrar_avaliacao_acompanhamento_cliente('__x__', 9, 'x') AS r`,
  );
  registrar(notaInvalida.rows[0]?.r?.ok === false, "nota fora de 1–5 retorna ok:false");

  // Prova funcional com token temporário (rollback do teste).
  const alvo = await client.query(
    `SELECT id, metadata::text AS meta FROM public.alocacoes_escala
      WHERE cliente_id IS NOT NULL ORDER BY created_at DESC NULLS LAST LIMIT 1`,
  );
  if (alvo.rowCount === 0) {
    registrar(true, "prova funcional", "sem alocações (ignorado)");
    return checks.every(Boolean);
  }
  const id = alvo.rows[0].id;
  const original = alvo.rows[0].meta;
  await client.query("SAVEPOINT pb_test");
  await client.query(
    `UPDATE public.alocacoes_escala
        SET metadata = coalesce(metadata,'{}'::jsonb) || jsonb_build_object('token_acompanhamento','__teste_promptb__')
      WHERE id=$1`,
    [id],
  );
  const antes = await client.query(
    `SELECT count(*)::int n FROM public.portal_avaliacoes WHERE canal='acompanhamento_cliente'`,
  );
  const ok = await client.query(
    `SELECT public.f_registrar_avaliacao_acompanhamento_cliente('__teste_promptb__', 5, 'Excelente atendimento') AS r`,
  );
  const depois = await client.query(
    `SELECT count(*)::int n FROM public.portal_avaliacoes WHERE canal='acompanhamento_cliente'`,
  );
  const meta = await client.query(
    `SELECT metadata->'avaliacao_operacao' AS av FROM public.alocacoes_escala WHERE id=$1`,
    [id],
  );
  registrar(ok.rows[0]?.r?.ok === true, "prova funcional: avaliação válida");
  registrar(meta.rows[0]?.av?.nota === 5, "metadata.avaliacao_operacao.nota = 5");
  registrar((depois.rows[0]?.n || 0) === (antes.rows[0]?.n || 0) + 1, "portal_avaliacoes inserida (+1)");

  await client.query("ROLLBACK TO SAVEPOINT pb_test");
  // Restaura exatamente o metadata original (segurança extra).
  await client.query(`UPDATE public.alocacoes_escala SET metadata = $1::jsonb WHERE id=$2`, [original, id]);
  return checks.every(Boolean);
}

(async () => {
  const client = new pg.Client({ connectionString: carregarDatabaseUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  let ok = false;
  try {
    console.log(CHECK_ONLY ? "MODO CHECK (read-only)" : APPLY ? "MODO APPLY (COMMIT)" : "MODO DRY-RUN (ROLLBACK)");
    if (!CHECK_ONLY) {
      await client.query("BEGIN");
      await client.query(fs.readFileSync(MIGRATION, "utf8"));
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
