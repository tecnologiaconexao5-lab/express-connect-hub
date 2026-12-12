/**
 * Aplica a migration idempotente da FASE 0 + FASE 1 (geofencing) e valida:
 *  - backfill POD (delivery_proofs -> entregas_protocolo)
 *  - backfill de rota_paradas georreferenciadas
 *  - RPC f_geofence_config_efetiva nos 3 níveis (transportadora, cliente, unidade)
 *  - policies RLS de telemetria/push/paradas
 *
 * Uso:
 *   node scripts/_apply_geofence_fase0_fase1.cjs            (dry-run: rollback)
 *   node scripts/_apply_geofence_fase0_fase1.cjs --apply    (commit)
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
  "20261212000001_geofence_fase0_fase1.sql",
);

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

  const q = async (text, params = []) => client.query(text, params);
  const scalar = async (text, params = []) => {
    const r = await q(text, params);
    return r.rows[0];
  };

  try {
    await q("BEGIN");

    const before = await scalar(`
      SELECT
        (SELECT count(*)::int FROM public.delivery_proofs) AS proofs,
        (SELECT count(*)::int FROM public.entregas_protocolo) AS entregas,
        (SELECT count(*)::int FROM public.rota_paradas WHERE latitude IS NOT NULL AND longitude IS NOT NULL) AS paradas_geo
    `);

    console.log("Aplicando migration (idempotente)...");
    await q(sql);

    const after = await scalar(`
      SELECT
        (SELECT count(*)::int FROM public.delivery_proofs) AS proofs,
        (SELECT count(*)::int FROM public.entregas_protocolo) AS entregas,
        (SELECT count(*)::int FROM public.rota_paradas WHERE latitude IS NOT NULL AND longitude IS NOT NULL) AS paradas_geo
    `);

    console.log("POD  antes:", before.proofs, "proofs /", before.entregas, "entregas");
    console.log("POD  depois:", after.proofs, "proofs /", after.entregas, "entregas");
    console.log("Paradas georreferenciadas antes/depois:", before.paradas_geo, "/", after.paradas_geo);

    assert(after.proofs === before.proofs, "delivery_proofs não deveria mudar de contagem");

    const cols = await scalar(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'entregas_protocolo'
        AND column_name = 'idempotency_key'
    `);
    assert(cols.n === 1, "entregas_protocolo.idempotency_key não foi criada");

    const geoCols = await scalar(`
      SELECT count(*)::int AS n
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'geofence_configuracoes'
    `);
    assert(geoCols.n >= 18, `geofence_configuracoes incompleta (${geoCols.n} colunas)`);

    const defaultCfg = await scalar(`
      SELECT id, tenant_id, escopo, raio_coleta_metros, raio_entrega_metros
      FROM public.geofence_configuracoes
      WHERE tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
        AND escopo = 'transportadora'
        AND cliente_id IS NULL
        AND unidade_nome IS NULL
      LIMIT 1
    `);
    assert(defaultCfg && defaultCfg.id, "registro padrão da transportadora não existe");

    const base = await scalar(
      "SELECT public.f_geofence_config_efetiva(NULL, NULL, NULL, NULL) AS cfg",
    );
    assert(base.cfg && base.cfg.escopo_aplicado === "transportadora",
      `RPC sem contexto deveria resolver transportadora, veio ${base.cfg && base.cfg.escopo_aplicado}`);

    const cliente = await scalar("SELECT id FROM public.clientes ORDER BY created_at NULLS LAST LIMIT 1");
    assert(cliente && cliente.id, "nenhum cliente disponível para testar a hierarquia");

    // Testes de precedência em SAVEPOINT (não persistem nem no --apply).
    await q("SAVEPOINT teste_geofence");
    try {
      await q("DELETE FROM public.geofence_configuracoes WHERE escopo = 'cliente' AND cliente_id = $1", [cliente.id]);
      await q("DELETE FROM public.geofence_configuracoes WHERE escopo = 'unidade' AND lower(btrim(unidade_nome)) = lower('TESTE GEOFENCE')");

      const cfgCliente = await scalar(`
        INSERT INTO public.geofence_configuracoes
          (tenant_id, escopo, cliente_id, raio_coleta_metros, raio_entrega_metros, modo_fora_raio)
        VALUES
          ('00000000-0000-0000-0000-000000000001'::uuid, 'cliente', $1, 111, 222, 'bloquear')
        RETURNING id
      `, [cliente.id]);

      const cfgUnidade = await scalar(`
        INSERT INTO public.geofence_configuracoes
          (tenant_id, escopo, cliente_id, unidade_nome, raio_coleta_metros, raio_entrega_metros, modo_fora_raio)
        VALUES
          ('00000000-0000-0000-0000-000000000001'::uuid, 'unidade', $1, 'TESTE GEOFENCE', 333, 444, 'permitir_com_justificativa')
        RETURNING id
      `, [cliente.id]);

      assert(cfgCliente && cfgCliente.id, "não foi possível inserir config de cliente no teste");
      assert(cfgUnidade && cfgUnidade.id, "não foi possível inserir config de unidade no teste");

      const porCliente = await scalar(
        "SELECT public.f_geofence_config_efetiva(NULL, NULL, $1, NULL) AS cfg",
        [cliente.id],
      );
      assert(porCliente.cfg && porCliente.cfg.escopo_aplicado === "cliente",
        `esperava escopo cliente, veio ${porCliente.cfg && porCliente.cfg.escopo_aplicado}`);
      assert(porCliente.cfg.raio_coleta_metros === 111,
        `esperava raio 111 do cliente, veio ${porCliente.cfg && porCliente.cfg.raio_coleta_metros}`);

      const porUnidade = await scalar(
        "SELECT public.f_geofence_config_efetiva(NULL, NULL, $1, $2) AS cfg",
        [cliente.id, "teste geofence"],
      );
      assert(porUnidade.cfg && porUnidade.cfg.escopo_aplicado === "unidade",
        `esperava escopo unidade, veio ${porUnidade.cfg && porUnidade.cfg.escopo_aplicado}`);
      assert(porUnidade.cfg.raio_coleta_metros === 333,
        `esperava raio 333 da unidade, veio ${porUnidade.cfg && porUnidade.cfg.raio_coleta_metros}`);

      console.log("RPC: cliente OK | unidade OK");
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_geofence");
      await q("RELEASE SAVEPOINT teste_geofence");
    }

    // Prova funcional do trigger POD em SAVEPOINT (não persiste).
    await q("SAVEPOINT teste_pod");
    try {
      const aloc = await scalar(`
        SELECT ae.id, ae.prestador_id, ae.ordem_servico_id, ae.tenant_id
        FROM public.alocacoes_escala ae
        WHERE ae.prestador_id IS NOT NULL
        ORDER BY ae.created_at DESC NULLS LAST
        LIMIT 1
      `);
      if (aloc && aloc.id && aloc.prestador_id) {
        const key = `TESTE-GEOFENCE-${Date.now()}`;
        await q(
          `INSERT INTO public.delivery_proofs
             (operation_id, os_id, driver_id, status, receiver_name, delivered_at, tenant_id, idempotency_key)
           VALUES ($1, $2, $3, 'delivered', 'TESTE GEOFENCE', now(), $4, $5)`,
          [
            String(aloc.id),
            aloc.ordem_servico_id ? String(aloc.ordem_servico_id) : null,
            String(aloc.prestador_id),
            aloc.tenant_id,
            key,
          ],
        );
        const espelho = await scalar(
          `SELECT id, alocacao_id, prestador_id, status, nome_recebedor
             FROM public.entregas_protocolo
            WHERE idempotency_key = $1
            LIMIT 1`,
          [key],
        );
        assert(espelho && espelho.id, "trigger POD não espelhou o delivery_proof de teste");
        assert(espelho.alocacao_id === aloc.id, "trigger POD espelhou alocação incorreta");
        assert(espelho.prestador_id === aloc.prestador_id, "trigger POD espelhou prestador incorreto");
        assert(espelho.status === "entregue", "trigger POD não mapeou status delivered -> entregue");
        console.log("POD trigger: OK (delivery_proofs -> entregas_protocolo)");
      } else {
        console.log("POD trigger: SKIP (sem alocação com prestador para teste)");
      }
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_pod");
      await q("RELEASE SAVEPOINT teste_pod");
    }

    const policies = await scalar(`
      SELECT count(*)::int AS n
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename IN ('geofence_configuracoes', 'portal_tracking_realtime', 'operacao_localizacao', 'motorista_push_tokens', 'rota_paradas')
        AND policyname IN (
          'geofence_config_select_authenticated',
          'geofence_config_write_staff',
          'ptr_insert_authorized',
          'ptr_select_prestador_own',
          'oper_localizacao_insert_prestador',
          'oper_localizacao_select_prestador_own',
          'push_tokens_select_own',
          'push_tokens_insert_own',
          'push_tokens_update_own',
          'push_tokens_delete_own',
          'rp_select_prestador_own',
          'rp_insert_prestador_own',
          'rp_update_prestador_own'
        )
    `);
    assert(policies.n === 13, `policies esperadas: 13, encontradas: ${policies.n}`);

    const rpcPriv = await scalar(`
      SELECT
        has_function_privilege('anon', 'public.f_geofence_config_efetiva(uuid,uuid,uuid,text)', 'EXECUTE') AS anon_exec,
        has_function_privilege('authenticated', 'public.f_geofence_config_efetiva(uuid,uuid,uuid,text)', 'EXECUTE') AS auth_exec
    `);
    assert(rpcPriv.anon_exec === false, "anon não deveria executar a RPC de configuração");
    assert(rpcPriv.auth_exec === true, "authenticated deveria executar a RPC de configuração");

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído (nada persistido). Use --apply para aplicar.");
    }
  } catch (err) {
    try { await q("ROLLBACK"); } catch (_) {}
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
