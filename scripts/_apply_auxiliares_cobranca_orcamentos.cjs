/**
 * Aplica/valida a migration de auxiliares + cobrança personalizada + limpeza .onion.
 *
 * Uso:
 *   node scripts/_apply_auxiliares_cobranca_orcamentos.cjs            (dry-run)
 *   node scripts/_apply_auxiliares_cobranca_orcamentos.cjs --apply    (commit)
 */
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const FILE = "20261212000002_auxiliares_cobranca_orcamentos_cleanup.sql";
const MIGRATION = path.resolve(__dirname, "..", "supabase", "migrations", FILE);

const AUX_TABLES = [
  "regioes",
  "filiais",
  "unidades",
  "centros_custo",
  "tipos_operacao",
  "tipos_carga",
  "motivos_ocorrencia",
  "motivos_cancelamento",
  "prioridades",
];

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

async function main() {
  if (!fs.existsSync(MIGRATION)) throw new Error(`Migration não encontrada: ${MIGRATION}`);
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL ausente no .env");

  const sql = fs.readFileSync(MIGRATION, "utf8");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  const q = (text, params = []) => client.query(text, params);
  const one = async (text, params = []) => (await q(text, params)).rows[0];

  try {
    await q("BEGIN");
    console.log("Aplicando migration (idempotente)...");
    await q(sql);

    for (const table of AUX_TABLES) {
      const cols = await one(
        `select count(*)::int as n
           from information_schema.columns
          where table_schema = 'public' and table_name = $1
            and column_name in ('id','tenant_id','nome','descricao','codigo','uf','cidades','faixa_cep','tipo_operacao','cnpj','endereco','responsavel','contato','filial_vinculada','unidade','status','ativo','created_at','updated_at')`,
        [table],
      );
      assert(cols.n >= 19, `${table}: colunas auxiliares incompletas (${cols.n}/19)`);

      const rls = await one(
        `select c.relrowsecurity
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relname = $1`,
        [table],
      );
      assert(rls && rls.relrowsecurity === true, `${table}: RLS não habilitada`);

      const policy = await one(
        `select policyname from pg_policies
          where schemaname = 'public' and tablename = $1 and policyname = $2`,
        [table, `aux_${table}_staff_all`],
      );
      assert(policy, `${table}: policy aux_${table}_staff_all ausente`);
    }

    const clienteCols = await one(
      `select count(*)::int as n
         from information_schema.columns
        where table_schema = 'public' and table_name = 'clientes'
          and column_name in ('cobranca_personalizada_periodicidade','cobranca_personalizada_fechamento','cobranca_personalizada_descricao')`,
    );
    assert(clienteCols.n === 3, "clientes: colunas de cobrança personalizada ausentes");

    const orcSpam = await one(
      `select count(*)::int as n
         from public.orcamentos o
        where to_jsonb(o)::text ilike '%.onion%' or to_jsonb(o)::text ilike '%visit http%'`,
    );
    assert(orcSpam.n === 0, `orcamentos: ainda há ${orcSpam.n} registros .onion/visit http`);

    const proofSpam = await one(
      `select count(*)::int as n
         from public.delivery_proofs d
        where to_jsonb(d)::text ilike '%.onion%' or to_jsonb(d)::text ilike '%visit http%'`,
    );
    assert(proofSpam.n === 0, `delivery_proofs: ainda há ${proofSpam.n} registros .onion/visit http`);

    const anonInsert = await one(
      `select has_table_privilege('anon', 'public.orcamentos', 'INSERT') as allowed`,
    );
    assert(anonInsert.allowed === false, "orcamentos: anon ainda possui INSERT");

    const staffPolicy = await one(
      `select qual from pg_policies
        where schemaname = 'public' and tablename = 'orcamentos' and policyname = 'orc_select_tms'`,
    );
    assert(staffPolicy && String(staffPolicy.qual || "").includes("f_app_is_staff"), "orcamentos: policy de leitura staff ausente");

    // Teste do trigger de spam (SAVEPOINT)
    await q("SAVEPOINT teste_spam");
    let bloqueou = false;
    try {
      await q(
        `INSERT INTO public.orcamentos (id, numero, status, cliente)
         VALUES (gen_random_uuid(), 'visit http://spam.onion/teste', 'visit http://spam.onion/teste', 'visit http://spam.onion/teste')`,
      );
    } catch (e) {
      bloqueou = /spam|onion|invalido|inválido/i.test(String(e.message));
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_spam");
      await q("RELEASE SAVEPOINT teste_spam");
    }
    assert(bloqueou, "trigger de bloqueio .onion não barrou o INSERT de teste");

    // Teste de INSERT válido em tipos_operacao (SAVEPOINT)
    await q("SAVEPOINT teste_aux");
    try {
      const aux = await one(
        `INSERT INTO public.tipos_operacao (nome, status)
         VALUES ('TESTE AUXILIAR GEOFENCE', 'Ativo')
         RETURNING id, tenant_id, nome, status`,
      );
      assert(aux && aux.id, "tipos_operacao: INSERT válido não retornou id");
      assert(aux.tenant_id, "tipos_operacao: tenant_id não preenchido por default");
      console.log("Auxiliares: INSERT válido OK | RLS/policies OK (9 tabelas)");
    } finally {
      await q("ROLLBACK TO SAVEPOINT teste_aux");
      await q("RELEASE SAVEPOINT teste_aux");
    }

    console.log("Spam .onion: orcamentos 0 | delivery_proofs 0");
    console.log("Cobrança personalizada: colunas OK | Trigger de spam: OK | anon INSERT: bloqueado");

    if (APPLY) {
      await q("COMMIT");
      console.log("COMMIT — migration aplicada.");
    } else {
      await q("ROLLBACK");
      console.log("ROLLBACK — dry-run concluído. Use --apply para aplicar.");
    }
  } catch (err) {
    try { await q("ROLLBACK"); } catch {}
    console.error("FALHA:", err.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((e) => {
  console.error("FALHA FATAL:", e.message);
  process.exit(1);
});
