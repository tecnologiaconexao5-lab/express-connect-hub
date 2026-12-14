const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const MIGRATION = path.resolve(
  __dirname,
  "..",
  "supabase",
  "migrations",
  "20261214000002_rls_prestador_aprovado_paradas_auto.sql",
);

const TEST_EMAIL = "teste.fiorino@conexao.com";
const ALOC_CODE = "ALOC-20261214-0001";

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const q = (t, p = []) => client.query(t, p);
  const one = async (t, p = []) => (await q(t, p)).rows[0];

  try {
    await q("BEGIN");
    console.log(`Aplicando migration (${APPLY ? "COMMIT" : "ROLLBACK"})...`);
    await q(sql);

    const checks = [];
    const check = (nome, ok, detalhe = "") => {
      checks.push({ nome, ok });
      console.log(`${ok ? "OK " : "FAIL"} ${nome}${detalhe ? " — " + detalhe : ""}`);
    };

    const fn = await one(`SELECT prosrc FROM pg_proc WHERE proname='f_app_prestador_id' LIMIT 1`);
    const fnSrc = String(fn?.prosrc || "");
    check("helper aceita aprovado", /'aprovado'/.test(fnSrc));
    check("helper aceita homologado", /'homologado'/.test(fnSrc));
    check("helper aceita disponivel", /'disponivel'/.test(fnSrc));
    check("helper fallback email JWT", /auth\.jwt\(\)\s*->>\s*'email'/.test(fnSrc));

    const expectedPolicies = [
      ["alocacoes_escala", "ae_select_prestador_authuid", "f_app_prestador_id"],
      ["alocacoes_escala", "ae_update_prestador_authuid", "f_app_prestador_id"],
      ["rota_paradas", "rp_select_prestador_authuid", "f_app_prestador_id"],
      ["rota_paradas", "rp_update_prestador_authuid", "f_app_prestador_id"],
      ["entregas_protocolo", "ep_select_own_portal", "f_app_prestador_id"],
      ["entregas_protocolo", "ep_insert_authorized", "f_app_prestador_id"],
      ["entregas_protocolo", "ep_update_authorized", "f_app_prestador_id"],
      ["delivery_proofs", "dp_app2027_prestador_own", "f_app_prestador_id"],
      ["portal_notificacoes", "pn_select_own", "f_app_prestador_id"],
      ["portal_notificacoes", "pn_update_prestador_own", "f_app_prestador_id"],
      ["portal_notificacoes", "pn_select_tms", "tenant_usuarios"],
      ["portal_notificacoes", "pn_update_tms", "tenant_usuarios"],
    ];
    for (const [tabela, policy, needle] of expectedPolicies) {
      const r = await one(
        `SELECT COALESCE(qual, '') || ' ' || COALESCE(with_check, '') AS expr
           FROM pg_policies
          WHERE schemaname='public' AND tablename=$1 AND policyname=$2`,
        [tabela, policy],
      );
      check(`policy ${tabela}.${policy}`, !!r && String(r.expr).includes(needle));
    }

    const authUser = await one(`SELECT id FROM auth.users WHERE lower(email)=lower($1) LIMIT 1`, [TEST_EMAIL]);
    const prestador = await one(
      `SELECT id, auth_user_id, status, email FROM public.prestadores WHERE lower(coalesce(email,''))=lower($1) LIMIT 1`,
      [TEST_EMAIL],
    );
    check("usuário auth teste.fiorino existe", !!authUser?.id, authUser?.id || "");
    check("prestador TESTE FIORINO existe", !!prestador?.id, prestador?.id || "");
    check(
      "prestador vinculado ao auth user",
      !!authUser && !!prestador && prestador.auth_user_id === authUser.id,
      `${prestador?.auth_user_id} x ${authUser?.id}`,
    );
    check(
      "prestador com status aceito",
      ["ativo", "aprovado", "homologado", "disponivel"].includes(String(prestador?.status || "").toLowerCase()),
      String(prestador?.status || ""),
    );

    const aloc = await one(
      `SELECT id, codigo_alocacao, prestador_id, status FROM public.alocacoes_escala WHERE codigo_alocacao=$1 LIMIT 1`,
      [ALOC_CODE],
    );
    check("alocação ALOC-20261214-0001 existe", !!aloc?.id, aloc?.id || "");

    // Prova funcional: simula o JWT do usuário do App e valida helper/RLS/RPC.
    const simulateJwt = async () => {
      await q("SET LOCAL ROLE authenticated");
      await q(`SELECT set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: authUser.id, email: TEST_EMAIL, role: "authenticated" }),
      ]);
    };

    await q("SAVEPOINT prova_jwt");
    await simulateJwt();
    const pid = (await one(`SELECT public.f_app_prestador_id() AS pid`))?.pid;
    check("JWT → f_app_prestador_id retorna prestador", pid === prestador.id, String(pid));

    const rpc = await one(`SELECT public.f_buscar_operacoes_motorista() AS r`);
    const ops = rpc?.r?.operacoes || [];
    const opAloc = ops.find((o) => o.id === aloc.id);
    check(
      `JWT → RPC retorna ${ALOC_CODE}`,
      !!opAloc,
      `total=${rpc?.r?.total ?? "?"} data=${opAloc?.data_escala || "—"}`,
    );

    const direto = await one(
      `SELECT id, codigo_alocacao, status FROM public.alocacoes_escala WHERE codigo_alocacao=$1 LIMIT 1`,
      [ALOC_CODE],
    );
    check("JWT → SELECT direto alocacoes_escala", direto?.id === aloc.id, direto?.status || "");

    const rpCount = await one(`SELECT count(*)::int n FROM public.rota_paradas`);
    check("JWT → SELECT rota_paradas permitido", rpCount?.n >= 0, `rows=${rpCount?.n}`);
    const epCount = await one(`SELECT count(*)::int n FROM public.entregas_protocolo`);
    check("JWT → SELECT entregas_protocolo permitido", epCount?.n >= 0, `rows=${epCount?.n}`);
    const dpCount = await one(`SELECT count(*)::int n FROM public.delivery_proofs`);
    check("JWT → SELECT delivery_proofs permitido", dpCount?.n >= 0, `rows=${dpCount?.n}`);
    const pnCount = await one(`SELECT count(*)::int n FROM public.portal_notificacoes`);
    check("JWT → SELECT portal_notificacoes permitido", pnCount?.n >= 0, `rows=${pnCount?.n}`);
    await q("ROLLBACK TO SAVEPOINT prova_jwt");
    await q("RESET ROLE");

    // Prova de status 'aprovado' (antes a função bloqueava).
    await q("SAVEPOINT prova_status");
    await q(`UPDATE public.prestadores SET status='aprovado' WHERE id=$1`, [prestador.id]);
    await simulateJwt();
    const pidAprovado = (await one(`SELECT public.f_app_prestador_id() AS pid`))?.pid;
    check("status aprovado → helper retorna prestador", pidAprovado === prestador.id, String(pidAprovado));
    await q("ROLLBACK TO SAVEPOINT prova_status");
    await q("RESET ROLE");

    // Prova do fallback por e-mail (auth_user_id nulo).
    await q("SAVEPOINT prova_email");
    await q(
      `UPDATE public.prestadores SET auth_user_id=NULL, status='homologado' WHERE id=$1`,
      [prestador.id],
    );
    await simulateJwt();
    const pidEmail = (await one(`SELECT public.f_app_prestador_id() AS pid`))?.pid;
    check("fallback e-mail JWT → helper retorna prestador", pidEmail === prestador.id, String(pidEmail));
    await q("ROLLBACK TO SAVEPOINT prova_email");
    await q("RESET ROLE");

    const falhas = checks.filter((c) => !c.ok);
    if (falhas.length) throw new Error(`Verificacoes falharam: ${falhas.map((f) => f.nome).join(", ")}`);

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluido (nada alterado).");
    }
  } catch (e) {
    try { await q("ROLLBACK"); } catch (_) {}
    console.error("ERRO:", e.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();
