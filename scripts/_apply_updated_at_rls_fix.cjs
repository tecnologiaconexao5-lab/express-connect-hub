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
  "20261214000001_updated_at_seguro_rls_realtime_fix.sql",
);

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

    for (const [tabela, coluna] of [
      ["enderecos_clientes", "updated_at"],
      ["rota_paradas", "updated_at"],
      ["portal_notificacoes", "updated_at"],
      ["enderecos_clientes", "nome_local"],
      ["enderecos_clientes", "latitude"],
    ]) {
      const r = await one(
        `SELECT COUNT(*)::int n FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 AND column_name=$2`,
        [tabela, coluna],
      );
      check(`${tabela}.${coluna}`, r.n === 1);
    }

    const fn = await one(
      `SELECT prosrc FROM pg_proc WHERE proname='f_set_updated_at_seguro' LIMIT 1`,
    );
    check("funcao updated_at segura", /to_jsonb\(NEW\) \? 'updated_at'/.test(String(fn?.prosrc || "")));

    const rt = await one(
      `SELECT COUNT(*)::int n FROM pg_publication_tables
        WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='rota_paradas'`,
    );
    check("rota_paradas no realtime", rt.n === 1);

    const pol = await one(
      `SELECT COUNT(*)::int n FROM pg_policies
        WHERE schemaname='public' AND tablename='rota_paradas' AND policyname='rp_select_prestador_authuid'`,
    );
    check("RLS rota_paradas prestador", pol.n === 1);

    // Prova funcional 1: UPDATE em enderecos_clientes nao aborta por updated_at.
    await q("SAVEPOINT prova_funcional");
    const end = await one(
      `INSERT INTO public.enderecos_clientes (logradouro, numero) VALUES ('TESTE UPDATED_AT', '1') RETURNING id`,
    );
    await q(`UPDATE public.enderecos_clientes SET bairro = 'TESTE' WHERE id = $1`, [end.id]);
    check("insert/update enderecos_clientes", true, end.id);

    // Prova funcional 2: insert em alocacoes_escala nao cria OS.
    const osAntes = (await one(`SELECT COUNT(*)::int n FROM public.ordens_servico`)).n;
    const aloc = await one(
      `INSERT INTO public.alocacoes_escala (data_escala, tipo_veiculo, status, created_at, updated_at)
       VALUES (CURRENT_DATE, 'moto', 'aguardando_aceite', NOW(), NOW())
       RETURNING id, codigo_alocacao, ordem_servico_id`,
    );
    const osDepois = (await one(`SELECT COUNT(*)::int n FROM public.ordens_servico`)).n;
    check("insert alocacao sem erro de trigger", true, aloc.codigo_alocacao);
    check("codigo ALOC numerico", /^ALOC-\d{8}-\d{4}$/.test(String(aloc.codigo_alocacao || "")), aloc.codigo_alocacao);
    check("nenhuma OS criada", osAntes === osDepois, `${osAntes}->${osDepois}`);
    check("ordem_servico_id nulo", aloc.ordem_servico_id === null);

    const falhas = checks.filter((c) => !c.ok);
    if (falhas.length) throw new Error(`Verificacoes falharam: ${falhas.map((f) => f.nome).join(", ")}`);

    // As provas funcionais inserem linhas de teste: nunca persistir em producao.
    await q("ROLLBACK TO SAVEPOINT prova_funcional");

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
