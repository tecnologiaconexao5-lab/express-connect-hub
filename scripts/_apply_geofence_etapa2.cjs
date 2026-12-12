/**
 * Aplica a migration idempotente da ETAPA 2 (ledger de alertas de geofencing,
 * autorização de exceções e painel da Torre) e valida o ciclo completo em
 * transação/SAVEPOINT:
 *
 *   f_solicitar_excecao_geofence -> f_autorizar_excecao_geofence -> operacao_alertas
 *   f_registrar_evento_geofence  -> f_resolver_alerta_geofence
 *
 * Uso:
 *   node scripts/_apply_geofence_etapa2.cjs            (dry-run: rollback)
 *   node scripts/_apply_geofence_etapa2.cjs --apply    (commit)
 */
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
  "20261212000003_geofence_etapa2_ledger_excecoes.sql",
);

const TENANT_PADRAO = "00000000-0000-0000-0000-000000000001";

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL ausente no .env");
  }
  if (!fs.existsSync(MIGRATION)) {
    throw new Error(`Migration não encontrada: ${MIGRATION}`);
  }

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const q = (text, params = []) => client.query(text, params);
  const one = async (text, params = []) => (await q(text, params)).rows[0];

  try {
    // Contagens ANTES da transação (operacao_alertas pode não existir ainda;
    // um erro dentro da transação abortaria os comandos seguintes).
    const regAntes = await one(`SELECT to_regclass('public.operacao_alertas') AS t`);
    const before = {
      entregas: (await one(`SELECT count(*)::int AS n FROM public.entregas_protocolo`)).n,
      alertas: regAntes.t
        ? (await one(`SELECT count(*)::int AS n FROM public.operacao_alertas`)).n
        : 0,
    };

    await q("BEGIN");

    console.log("Aplicando migration (idempotente)...");
    await q(sql);

    const after = await one(`
      SELECT
        (SELECT count(*)::int FROM public.entregas_protocolo) AS entregas,
        (SELECT count(*)::int FROM public.operacao_alertas) AS alertas
    `);
    console.log(
      "POD antes/depois:",
      before.entregas, "/", after.entregas,
      "| operacao_alertas:",
      before.alertas, "/", after.alertas,
    );

    // ---- 1. Colunas novas no POD -----------------------------------------
    const podCols = await one(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'entregas_protocolo'
        AND column_name IN (
          'distancia_parada_metros',
          'fora_geofence',
          'justificativa_geofence',
          'autorizacao_geofence_id'
        )
    `);
    assert(podCols.n === 4, `entregas_protocolo: esperadas 4 colunas de geofencing, encontradas ${podCols.n}`);

    // ---- 2. Tabelas criadas ----------------------------------------------
    const tables = await one(`
      SELECT
        to_regclass('public.geofence_autorizacoes') AS auto,
        to_regclass('public.operacao_alertas') AS alertas
    `);
    assert(tables.auto, "tabela geofence_autorizacoes não existe");
    assert(tables.alertas, "tabela operacao_alertas não existe");

    const autoCols = await one(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'geofence_autorizacoes'
    `);
    assert(autoCols.n >= 21, `geofence_autorizacoes incompleta (${autoCols.n} colunas)`);

    const alertaCols = await one(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'operacao_alertas'
    `);
    assert(alertaCols.n >= 24, `operacao_alertas incompleta (${alertaCols.n} colunas)`);

    // ---- 3. Constraints de domínio ---------------------------------------
    const constraints = await one(`
      SELECT
        (SELECT count(*)::int FROM pg_constraint
          WHERE conrelid = 'public.geofence_autorizacoes'::regclass
            AND conname IN ('geofence_autorizacoes_tipo_evento_check','geofence_autorizacoes_status_check')) AS auto,
        (SELECT count(*)::int FROM pg_constraint
          WHERE conrelid = 'public.operacao_alertas'::regclass
            AND conname IN ('operacao_alertas_severidade_check','operacao_alertas_status_check','operacao_alertas_autorizacao_id_fkey')) AS alertas
    `);
    assert(constraints.auto === 2, `constraints de geofence_autorizacoes: esperados 2, encontrados ${constraints.auto}`);
    assert(constraints.alertas === 3, `constraints de operacao_alertas: esperados 3, encontrados ${constraints.alertas}`);

    // ---- 4. RPCs SECURITY DEFINER ----------------------------------------
    const rpcs = await one(`
      SELECT
        has_function_privilege('anon','public.f_registrar_evento_geofence(jsonb)','EXECUTE') AS anon_reg,
        has_function_privilege('authenticated','public.f_registrar_evento_geofence(jsonb)','EXECUTE') AS auth_reg,
        has_function_privilege('anon','public.f_solicitar_excecao_geofence(jsonb)','EXECUTE') AS anon_sol,
        has_function_privilege('authenticated','public.f_solicitar_excecao_geofence(jsonb)','EXECUTE') AS auth_sol,
        has_function_privilege('anon','public.f_autorizar_excecao_geofence(uuid,text,text)','EXECUTE') AS anon_aut,
        has_function_privilege('authenticated','public.f_autorizar_excecao_geofence(uuid,text,text)','EXECUTE') AS auth_aut,
        has_function_privilege('anon','public.f_resolver_alerta_geofence(uuid,text,text)','EXECUTE') AS anon_res,
        has_function_privilege('authenticated','public.f_resolver_alerta_geofence(uuid,text,text)','EXECUTE') AS auth_res
    `);
    for (const key of ["reg", "sol", "aut", "res"]) {
      assert(rpcs[`anon_${key}`] === false, `anon não deveria executar a RPC de geofencing (${key})`);
      assert(rpcs[`auth_${key}`] === true, `authenticated deveria executar a RPC de geofencing (${key})`);
    }

    // ---- 5. Policies -----------------------------------------------------
    const policies = await one(`
      SELECT count(*)::int AS n
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('geofence_autorizacoes','operacao_alertas')
        AND policyname IN (
          'geofence_autorizacoes_staff_all',
          'geofence_autorizacoes_prestador_select_own',
          'geofence_autorizacoes_prestador_insert_own',
          'operacao_alertas_staff_all',
          'operacao_alertas_prestador_select_own'
        )
    `);
    assert(policies.n === 5, `policies esperadas: 5, encontradas: ${policies.n}`);

    // ---- 6. Realtime -----------------------------------------------------
    const pub = await one(`
      SELECT count(*)::int AS n
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename IN ('geofence_autorizacoes','operacao_alertas')
    `);
    assert(pub.n === 2, `tabelas na publicação supabase_realtime: esperadas 2, encontradas ${pub.n}`);

    // ---- 7. Ciclo completo (SAVEPOINT — nada persiste) --------------------
    const baseTeste = await one(`
      SELECT
        (SELECT count(*)::int FROM public.geofence_autorizacoes) AS autorizacoes,
        (SELECT count(*)::int FROM public.operacao_alertas) AS alertas
    `);
    await q("SAVEPOINT teste_geofence_etapa2");
    try {
      const prestador = await one(`
        SELECT id FROM public.prestadores
        ORDER BY created_at NULLS LAST
        LIMIT 1
      `);

      if (prestador && prestador.id) {
        const idem = `TESTE-GEOF-ETAPA2-${Date.now()}`;
        const payloadSolic = {
          tenant_id: TENANT_PADRAO,
          prestador_id: String(prestador.id),
          tipo_evento: "baixa_entrega",
          justificativa_motorista: "Teste automatizado Etapa 2 (transação revertida).",
          distancia_metros: 320,
          raio_configurado_metros: 250,
          latitude: -23.55052,
          longitude: -46.633308,
          idempotency_key: idem,
        };

        const solic = (await one(
          `SELECT public.f_solicitar_excecao_geofence($1::jsonb) AS r`,
          [JSON.stringify(payloadSolic)],
        )).r;
        assert(solic && solic.ok === true, "f_solicitar_excecao_geofence não retornou ok");
        assert(solic.autorizacao_id, "f_solicitar_excecao_geofence não retornou autorizacao_id");
        assert(solic.status === "solicitada", `status esperado solicitada, veio ${solic.status}`);

        const authRow = await one(
          `SELECT status, idempotency_key FROM public.geofence_autorizacoes WHERE id = $1`,
          [solic.autorizacao_id],
        );
        assert(authRow && authRow.status === "solicitada", "geofence_autorizacoes não gravou status solicitada");

        const alertaSolic = await one(
          `SELECT id, status, tipo FROM public.operacao_alertas WHERE autorizacao_id = $1 ORDER BY created_at DESC LIMIT 1`,
          [solic.autorizacao_id],
        );
        assert(alertaSolic && alertaSolic.tipo === "excecao_solicitada", "alerta excecao_solicitada não foi criado");
        assert(alertaSolic.status === "aberto", "alerta excecao_solicitada deveria estar aberto");

        // Idempotência: repetir com a mesma chave devolve a MESMA autorização.
        const solic2 = (await one(
          `SELECT public.f_solicitar_excecao_geofence($1::jsonb) AS r`,
          [JSON.stringify(payloadSolic)],
        )).r;
        assert(
          String(solic2.autorizacao_id) === String(solic.autorizacao_id),
          "f_solicitar_excecao_geofence não é idempotente (criou nova autorização)",
        );

        const autor = (await one(
          `SELECT public.f_autorizar_excecao_geofence($1, 'aprovada', 'Aprovado no teste automatizado') AS r`,
          [solic.autorizacao_id],
        )).r;
        assert(autor && autor.ok === true, "f_autorizar_excecao_geofence não retornou ok");
        assert(autor.status === "aprovada", `status esperado aprovada, veio ${autor.status}`);
        assert(autor.alerta_resolvido === true, "alerta vinculado não foi resolvido na autorização");

        const authAprovada = await one(
          `SELECT status, respondido_em FROM public.geofence_autorizacoes WHERE id = $1`,
          [solic.autorizacao_id],
        );
        assert(authAprovada.status === "aprovada", "autorização não ficou aprovada");
        assert(authAprovada.respondido_em != null, "respondido_em não foi preenchido");

        const alertaResolvido = await one(
          `SELECT status, resolvido_em FROM public.operacao_alertas WHERE id = $1`,
          [alertaSolic.id],
        );
        assert(alertaResolvido.status === "resolvido", "alerta excecao_solicitada não foi resolvido");
        assert(alertaResolvido.resolvido_em != null, "resolvido_em do alerta não foi preenchido");

        // Registrar evento fora do raio -> alerta baixa_fora_raio -> resolver.
        const evPayload = {
          tenant_id: TENANT_PADRAO,
          tipo: "baixa_fora_raio",
          prestador_id: String(prestador.id),
          distancia_metros: 320,
          raio_configurado_metros: 250,
          latitude: -23.55052,
          longitude: -46.633308,
          chave_dedup: `${idem}-EV`,
        };
        const ev = (await one(
          `SELECT public.f_registrar_evento_geofence($1::jsonb) AS r`,
          [JSON.stringify(evPayload)],
        )).r;
        assert(ev && ev.ok === true, "f_registrar_evento_geofence não retornou ok");
        assert(ev.fora_geofence === true, "evento 320m / raio 250m deveria resultar fora_geofence=true");
        assert(ev.alerta_id, "f_registrar_evento_geofence não retornou alerta_id");
        assert(ev.modo_fora_raio === "permitir_com_justificativa", `modo_fora_raio inesperado: ${ev.modo_fora_raio}`);

        const alertaBaixa = await one(
          `SELECT id, tipo, severidade FROM public.operacao_alertas WHERE id = $1`,
          [ev.alerta_id],
        );
        assert(alertaBaixa && alertaBaixa.tipo === "baixa_fora_raio", "alerta baixa_fora_raio não foi criado");
        assert(alertaBaixa.severidade === "alta", `severidade esperada alta, veio ${alertaBaixa.severidade}`);

        const evEvento = await one(
          `SELECT count(*)::int AS n FROM public.eventos_oficiais WHERE event_type = 'geofence.baixa_fora_raio' AND entity_id = $1`,
          [String(prestador.id)],
        );
        assert(evEvento.n >= 1, "marco geofence.baixa_fora_raio não foi espelhado em eventos_oficiais");

        const res = (await one(
          `SELECT public.f_resolver_alerta_geofence($1, 'resolvido', 'Tratado no teste') AS r`,
          [ev.alerta_id],
        )).r;
        assert(res && res.ok === true, "f_resolver_alerta_geofence não retornou ok");
        assert(res.status === "resolvido", `status esperado resolvido, veio ${res.status}`);

        console.log("Ciclo exceção -> autorização -> alerta: OK");
        console.log("Evento fora do raio -> alerta -> resolução: OK");
      } else {
        console.log("Ciclo: SKIP (sem prestador disponível para o teste)");
      }
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_geofence_etapa2");
      await q("RELEASE SAVEPOINT teste_geofence_etapa2");
    }

    const finalCounts = await one(`
      SELECT
        (SELECT count(*)::int FROM public.geofence_autorizacoes) AS autorizacoes,
        (SELECT count(*)::int FROM public.operacao_alertas) AS alertas
    `);
    assert(finalCounts.autorizacoes === baseTeste.autorizacoes, "geofence_autorizacoes mudou após o teste (deveria reverter)");
    assert(finalCounts.alertas === baseTeste.alertas, "operacao_alertas mudou após o teste (deveria reverter)");

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration ETAPA 2 aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada persistido). Use --apply para aplicar.");
    }
  } catch (err) {
    try {
      await q("ROLLBACK");
    } catch (_) {
      /* ignore */
    }
    console.error("FALHA:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error("FALHA FATAL:", err.message);
  process.exit(1);
});
