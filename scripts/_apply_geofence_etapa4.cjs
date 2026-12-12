/**
 * Aplica a migration idempotente da ETAPA 4 (notificações automáticas +
 * watchdogs server-side de geofencing) e valida em transação/SAVEPOINT:
 *   - f_autorizar_excecao_geofence -> portal_notificacoes + push_notificacoes_fila
 *   - f_geofence_enfileirar_whatsapp (idempotente)
 *   - f_executar_watchdogs_geofence (dedup por janela)
 *
 * Uso:
 *   node scripts/_apply_geofence_etapa4.cjs            (dry-run: rollback)
 *   node scripts/_apply_geofence_etapa4.cjs --apply    (commit)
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
  "20261212000004_geofence_etapa4_notificacoes_watchdogs.sql",
);

const TENANT_PADRAO = "00000000-0000-0000-0000-000000000001";

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration não encontrada: ${MIGRATION}`);

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  const q = (text, params = []) => client.query(text, params);
  const one = async (text, params = []) => (await q(text, params)).rows[0];
  const esc = async (text, params = [], fallback = 0) => {
    try {
      const r = await one(text, params);
      return Number(r?.n ?? fallback);
    } catch {
      return fallback;
    }
  };

  try {
    // Baselines fora da transação (tabelas podem não existir em ambientes novos).
    const reg = await one(`
      SELECT
        to_regclass('public.portal_notificacoes') AS notif,
        to_regclass('public.push_notificacoes_fila') AS push,
        to_regclass('public.communication_events') AS comm,
        to_regclass('public.operacao_alertas') AS alertas
    `);
    const baseline = {
      notif: reg.notif ? await esc(`SELECT count(*)::int AS n FROM public.portal_notificacoes`) : 0,
      push: reg.push ? await esc(`SELECT count(*)::int AS n FROM public.push_notificacoes_fila`) : 0,
      comm: reg.comm ? await esc(`SELECT count(*)::int AS n FROM public.communication_events`) : 0,
      alertas: reg.alertas ? await esc(`SELECT count(*)::int AS n FROM public.operacao_alertas`) : 0,
    };

    await q("BEGIN");
    console.log("Aplicando migration (idempotente)...");
    await q(sql);

    // ---- 1. Colunas de geometria ----------------------------------------
    const cols = await one(`
      SELECT
        (SELECT count(*)::int FROM information_schema.columns
          WHERE table_schema='public' AND table_name='ordens_servico' AND column_name='rota_polyline') AS os,
        (SELECT count(*)::int FROM information_schema.columns
          WHERE table_schema='public' AND table_name='alocacoes_escala' AND column_name='rota_polyline') AS aloc
    `);
    assert(cols.os === 1, "ordens_servico.rota_polyline não foi criada");
    assert(cols.aloc === 1, "alocacoes_escala.rota_polyline não foi criada");

    // ---- 2. RPCs/helpers ------------------------------------------------
    const rpcs = await one(`
      SELECT
        to_regprocedure('public.f_executar_watchdogs_geofence()') AS watchdog,
        to_regprocedure('public.f_autorizar_excecao_geofence(uuid,text,text)') AS autorizar,
        to_regprocedure('public.f_registrar_evento_geofence(jsonb)') AS registrar,
        to_regprocedure('public.f_processar_proxima_entrega(uuid)') AS proxima,
        to_regprocedure('public.f_geofence_enfileirar_whatsapp(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)') AS enfileirar
    `);
    assert(rpcs.watchdog, "f_executar_watchdogs_geofence não existe");
    assert(rpcs.autorizar, "f_autorizar_excecao_geofence não existe");
    assert(rpcs.registrar, "f_registrar_evento_geofence não existe");
    assert(rpcs.proxima, "f_processar_proxima_entrega não existe");
    assert(rpcs.enfileirar, "f_geofence_enfileirar_whatsapp não existe");

    const privs = await one(`
      SELECT
        has_function_privilege('anon','public.f_executar_watchdogs_geofence()','EXECUTE') AS anon_wd,
        has_function_privilege('authenticated','public.f_executar_watchdogs_geofence()','EXECUTE') AS auth_wd,
        has_function_privilege('anon','public.f_geofence_enfileirar_whatsapp(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)','EXECUTE') AS anon_enq,
        has_function_privilege('authenticated','public.f_geofence_enfileirar_whatsapp(uuid,uuid,uuid,uuid,uuid,uuid,text,text,text,jsonb)','EXECUTE') AS auth_enq
    `);
    assert(privs.anon_wd === false, "anon não deveria executar os watchdogs");
    assert(privs.auth_wd === true, "authenticated deveria executar os watchdogs");
    assert(privs.anon_enq === false, "anon não deveria enfileirar WhatsApp");
    assert(privs.auth_enq === true, "authenticated deveria enfileirar WhatsApp");

    const trg = await one(`
      SELECT count(*)::int AS n FROM pg_trigger
      WHERE tgname = 'trg_geofence_proxima_entrega'
        AND tgrelid = 'public.rota_paradas'::regclass
    `);
    assert(trg.n === 1, "trigger trg_geofence_proxima_entrega não existe");

    // ---- 3. Ciclo completo (SAVEPOINT) ----------------------------------
    const baseTeste = await one(`
      SELECT
        (SELECT count(*)::int FROM public.portal_notificacoes) AS notif,
        (SELECT count(*)::int FROM public.push_notificacoes_fila) AS push,
        (SELECT count(*)::int FROM public.communication_events) AS comm,
        (SELECT count(*)::int FROM public.operacao_alertas) AS alertas
    `);

    await q("SAVEPOINT teste_geofence_etapa4");
    try {
      const prestador = await one(`
        SELECT id FROM public.prestadores ORDER BY created_at NULLS LAST LIMIT 1
      `);

      if (prestador && prestador.id) {
        // 3.1 Exceção -> autorização -> notificação + push
        const idem = `TESTE-GEOF4-${Date.now()}`;
        const payloadSolic = {
          tenant_id: TENANT_PADRAO,
          prestador_id: String(prestador.id),
          tipo_evento: "baixa_entrega",
          justificativa_motorista: "Teste automatizado Etapa 4 (transação revertida).",
          distancia_metros: 320,
          raio_configurado_metros: 250,
          idempotency_key: idem,
        };
        const solic = (await one(
          `SELECT public.f_solicitar_excecao_geofence($1::jsonb) AS r`,
          [JSON.stringify(payloadSolic)],
        )).r;
        assert(solic && solic.autorizacao_id, "f_solicitar_excecao_geofence não retornou autorização");

        const notifAntes = await esc(
          `SELECT count(*)::int AS n FROM public.portal_notificacoes WHERE prestador_id = $1`,
          [prestador.id],
        );

        const autor = (await one(
          `SELECT public.f_autorizar_excecao_geofence($1, 'aprovada', 'Aprovado no teste Etapa 4') AS r`,
          [solic.autorizacao_id],
        )).r;
        assert(autor && autor.ok === true, "f_autorizar_excecao_geofence não retornou ok");
        assert(autor.notificacao_id, "f_autorizar_excecao_geofence não criou notificação ao motorista");

        const notif = await one(
          `SELECT id, tipo, origem_tipo, origem_id
             FROM public.portal_notificacoes
            WHERE id = $1`,
          [autor.notificacao_id],
        );
        assert(notif && notif.tipo === "geofence_excecao", "notificação com tipo incorreto");
        assert(notif.origem_tipo === "geofence_autorizacao", "notificação sem origem_tipo esperado");
        assert(String(notif.origem_id) === String(solic.autorizacao_id), "notificação vinculada à autorização errada");

        const notifDepois = await esc(
          `SELECT count(*)::int AS n FROM public.portal_notificacoes WHERE prestador_id = $1`,
          [prestador.id],
        );
        assert(notifDepois > notifAntes, "portal_notificacoes não recebeu a notificação da Torre");

        const push = await one(
          `SELECT count(*)::int AS n FROM public.push_notificacoes_fila WHERE notificacao_id = $1`,
          [autor.notificacao_id],
        );
        assert(push.n >= 1, "push_notificacoes_fila não enfileirou a notificação (trigger)");

        // Idempotência da notificação (2ª autorização não duplica)
        const autor2 = (await one(
          `SELECT public.f_autorizar_excecao_geofence($1, 'aprovada', 'Repetição teste Etapa 4') AS r`,
          [solic.autorizacao_id],
        )).r;
        assert(
          String(autor2.notificacao_id) === String(autor.notificacao_id),
          "autorização duplicou a notificação ao motorista (idempotência falhou)",
        );

        // 3.2 Fila de WhatsApp idempotente
        const id1 = (await one(
          `SELECT public.f_geofence_enfileirar_whatsapp($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) AS id`,
          [null, null, null, prestador.id, null, TENANT_PADRAO, "rastreio_chegou_no_local", "5511999999999", "Teste", "{}"],
        )).id;
        const id2 = (await one(
          `SELECT public.f_geofence_enfileirar_whatsapp($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb) AS id`,
          [null, null, null, prestador.id, null, TENANT_PADRAO, "rastreio_chegou_no_local", "5511999999999", "Teste", "{}"],
        )).id;
        assert(id1 && String(id1) === String(id2), "f_geofence_enfileirar_whatsapp não é idempotente");

        const comm = await one(
          `SELECT status_envio FROM public.communication_events WHERE id = $1`,
          [id1],
        );
        assert(comm && comm.status_envio === "pendente", "communication_events não ficou pendente");
        console.log("Autorização -> notificação + push: OK");
        console.log("Fila WhatsApp idempotente: OK");

        // 3.3 Watchdog forçado: alocação de teste SEM posição GPS -> gps_ausente
        const alocTeste = await one(`
          INSERT INTO public.alocacoes_escala
            (data_escala, tipo_veiculo, status, prestador_id, tenant_id, finalizada, created_at, updated_at)
          VALUES (CURRENT_DATE, 'moto', 'em_rota', $1, $2, false, now(), now())
          RETURNING id
        `, [prestador.id, TENANT_PADRAO]);
        assert(alocTeste && alocTeste.id, "não foi possível criar a alocação de teste");

        await one(`SELECT public.f_executar_watchdogs_geofence() AS r`);
        const gps1 = await esc(
          `SELECT count(*)::int AS n FROM public.operacao_alertas
            WHERE chave_dedup LIKE 'watchdog:gps_ausente:' || $1::text || ':%'`,
          [alocTeste.id],
        );
        assert(gps1 === 1, `watchdog gps_ausente esperava 1 alerta, veio ${gps1}`);

        const notifMot = await esc(
          `SELECT count(*)::int AS n
             FROM public.portal_notificacoes pn
             JOIN public.operacao_alertas oa ON oa.id = pn.origem_id
            WHERE pn.origem_tipo = 'operacao_alerta'
              AND pn.tipo = 'gps_ausente'
              AND oa.chave_dedup LIKE 'watchdog:gps_ausente:' || $1::text || ':%'`,
          [alocTeste.id],
        );
        assert(notifMot >= 1, "watchdog não notificou o motorista sobre GPS ausente");

        await one(`SELECT public.f_executar_watchdogs_geofence() AS r`);
        const gps2 = await esc(
          `SELECT count(*)::int AS n FROM public.operacao_alertas
            WHERE chave_dedup LIKE 'watchdog:gps_ausente:' || $1::text || ':%'`,
          [alocTeste.id],
        );
        assert(gps2 === 1, `watchdog duplicou alerta gps_ausente (${gps1} -> ${gps2})`);
        console.log("Watchdog gps_ausente -> alerta + notificação + dedup: OK");
      } else {
        console.log("Exceção/notificação: SKIP (sem prestador)");
      }

      // 3.3 Watchdogs + dedup por janela
      const wd1 = (await one(`SELECT public.f_executar_watchdogs_geofence() AS r`)).r;
      assert(wd1 && wd1.ok === true, "f_executar_watchdogs_geofence não retornou ok");
      const c1 = await esc(
        `SELECT count(*)::int AS n FROM public.operacao_alertas WHERE chave_dedup LIKE 'watchdog:%'`,
      );
      const wd2 = (await one(`SELECT public.f_executar_watchdogs_geofence() AS r`)).r;
      assert(wd2 && wd2.ok === true, "2ª execução dos watchdogs falhou");
      const c2 = await esc(
        `SELECT count(*)::int AS n FROM public.operacao_alertas WHERE chave_dedup LIKE 'watchdog:%'`,
      );
      assert(c1 === c2, `watchdogs duplicaram alertas na mesma janela (${c1} -> ${c2})`);

      const alertasNotif = await esc(
        `SELECT count(*)::int AS n
           FROM public.portal_notificacoes pn
           JOIN public.operacao_alertas oa ON oa.id = pn.origem_id
          WHERE pn.origem_tipo = 'operacao_alerta' AND oa.chave_dedup LIKE 'watchdog:%'`,
      );
      console.log(
        `Watchdogs: ${wd1.operacoes_avaliadas} operação(ões), ${c1} alerta(s) watchdog (dedup OK), ${alertasNotif} notificação(ões) ao motorista.`,
      );
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_geofence_etapa4");
      await q("RELEASE SAVEPOINT teste_geofence_etapa4");
    }

    const depois = await one(`
      SELECT
        (SELECT count(*)::int FROM public.portal_notificacoes) AS notif,
        (SELECT count(*)::int FROM public.push_notificacoes_fila) AS push,
        (SELECT count(*)::int FROM public.communication_events) AS comm,
        (SELECT count(*)::int FROM public.operacao_alertas) AS alertas
    `);
    assert(depois.notif === baseTeste.notif, "portal_notificacoes mudou após o teste (deveria reverter)");
    assert(depois.push === baseTeste.push, "push_notificacoes_fila mudou após o teste (deveria reverter)");
    assert(depois.comm === baseTeste.comm, "communication_events mudou após o teste (deveria reverter)");
    assert(depois.alertas === baseTeste.alertas, "operacao_alertas mudou após o teste (deveria reverter)");

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration ETAPA 4 aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada persistido). Use --apply para aplicar.");
    }
  } catch (err) {
    try { await q("ROLLBACK"); } catch (_) { /* ignore */ }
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
