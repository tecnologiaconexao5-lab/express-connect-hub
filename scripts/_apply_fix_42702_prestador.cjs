/* ============================================================================
 * _apply_fix_42702_prestador.cjs — Corrige 42702 (prestador_id ambíguo) na RPC
 * de cadastro do App e comprova o cadastro ponta a ponta (transação + ROLLBACK).
 *
 * Uso (raiz do repo, junto ao .env com DATABASE_URL):
 *   node scripts\_apply_fix_42702_prestador.cjs            # DRY-RUN (ROLLBACK)
 *   node scripts\_apply_fix_42702_prestador.cjs --apply    # REAL (COMMIT)
 *
 * Provas:
 *   P1 migration aplicada (função existe com #variable_conflict use_column)
 *   P2 ON CONFLICT usa CONSTRAINT nomeada (sem referenciar coluna homônima)
 *   P3 coluna prestadores.status_aprovacao existe
 *   P4 funcional: cria auth.user de teste -> chama app_s6_criar_prestador_completo
 *      -> prestador + veículo + perfil_talento + disponibilidade criados,
 *      status=em_analise, liberado_app=false (aparece em "Aguardando Validação")
 *   P5 limpeza/ROLLBACK sem resíduo (contagens == baseline)
 * ==========================================================================*/

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");

const APPLY = process.argv.includes("--apply");
const MIG = path.resolve("supabase", "migrations", "20261207000000_fix_app_s6_criar_prestador_42702.sql");

const resultados = [];
function prova(id, nome, ok, detalhe = "") {
  resultados.push({ id, nome, ok });
  console.log(`  [${ok ? "PASS" : "FAIL"}] ${id} ${nome}${detalhe ? " — " + detalhe : ""}`);
  return ok;
}
const todosPassaram = () => resultados.every((r) => r.ok);

function montarPayload(email, cpf) {
  return {
    identificacao: {
      nome_completo: "TESTE 42702 APPLY",
      cpf_cnpj: cpf,
      data_nascimento: "1990-01-01",
      telefone: "11999990000",
      email,
      origem_cadastro: "app_motorista",
    },
    endereco: { logradouro: "Rua Teste", numero: "1", bairro: "Centro", cidade: "Sao Paulo", uf: "SP", cep: "01000000" },
    veiculo: { tipo_veiculo: "Moto", placa: "TST1A23" },
    financeiro: { banco: "000", agencia: "1", conta: "1", digito_conta: "1", tipo_conta: "corrente", favorecido: "TESTE", documento_favorecido: cpf, tipo_chave_pix: "cpf", chave_pix: cpf },
    preferencias_operacionais: { regiao_atuacao: { cidade_principal: "Sao Paulo" }, aceita_refrigerada: false, aceita_urbana: true, aceita_viagem: false, aceita_esporadica: true },
    perfil_talento: { modalidade_preferencial: ["contrato"], distancia_max_coleta_km: 10, aceita_viagens: false, restricoes_operacionais: {} },
    disponibilidade: [{ dia_semana: 1, hora_inicio: "08:00", hora_fim: "18:00", disponivel: true }],
  };
}

async function verificarEstrutura(c) {
  console.log("\n== provas de estrutura ==");
  const fn = await c.query(
    `SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='public' AND p.proname='app_s6_criar_prestador_completo' LIMIT 1`
  );
  const def = fn.rows[0]?.def || "";
  prova("P1a", "função app_s6_criar_prestador_completo existe", !!def);
  prova("P1b", "corpo contém #variable_conflict use_column", def.includes("#variable_conflict use_column"));
  prova("P2", "ON CONFLICT ON CONSTRAINT uq_prestador_perfil_talento_prestador", def.includes("ON CONSTRAINT uq_prestador_perfil_talento_prestador"));
  prova("P2b", "não usa mais ON CONFLICT (prestador_id)", !/ON\s+CONFLICT\s*\(\s*prestador_id\s*\)/i.test(def));
  const col = await c.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='prestadores' AND column_name='status_aprovacao'`
  );
  prova("P3", "coluna prestadores.status_aprovacao existe", col.rows.length === 1);
}

async function testeFuncional(c) {
  console.log("\n== P4 teste funcional (transação) ==");
  const uid = crypto.randomUUID();
  const email = `teste-42702-${Date.now()}@homolog.local`;
  const senha = "TempPass!2026";
  const cpf = String(Date.now()).slice(-11).padStart(11, "0");

  const base = (await c.query(
    `SELECT (SELECT count(*) FROM public.prestadores) AS prest,
            (SELECT count(*) FROM public.veiculos) AS veic,
            (SELECT count(*) FROM public.prestador_perfil_talento) AS perf,
            (SELECT count(*) FROM public.prestador_disponibilidade) AS disp`
  )).rows[0];

  await c.query(
    `INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
     VALUES ($1,$2, extensions.crypt($3, extensions.gen_salt('bf')), now(), 'authenticated','authenticated','{}'::jsonb,'{}'::jsonb, now(), now())`,
    [uid, email, senha]
  );

  const res = await c.query(
    `SELECT prestador_id FROM public.app_s6_criar_prestador_completo($1,$2,$3::jsonb)`,
    [email, senha, JSON.stringify(montarPayload(email, cpf))]
  );
  const pid = res.rows[0]?.prestador_id;
  prova("P4a", "RPC retornou prestador_id (sem 42702)", !!pid, pid || "null");

  const chk = (await c.query(
    `SELECT p.status, p.liberado_app, p.origem_cadastro,
            (SELECT count(*) FROM public.veiculos v WHERE v.prestador_vinculado = p.id) AS veic,
            (SELECT count(*) FROM public.prestador_perfil_talento t WHERE t.prestador_id = p.id) AS perf,
            (SELECT count(*) FROM public.prestador_disponibilidade d WHERE d.prestador_id = p.id) AS disp
       FROM public.prestadores p WHERE p.id = $1`,
    [pid]
  )).rows[0] || {};

  prova("P4b", "prestador gravado em em_analise (Aguardando Validação)", chk.status === "em_analise" && chk.liberado_app === false,
    `status=${chk.status} liberado_app=${chk.liberado_app}`);
  prova("P4c", "veículo + perfil + disponibilidade gravados", Number(chk.veic) >= 1 && Number(chk.perf) === 1 && Number(chk.disp) >= 1,
    `veic=${chk.veic} perf=${chk.perf} disp=${chk.disp}`);

  // limpeza (rollback garante zero resíduo; deletes explícitos protegem --apply acidental)
  await c.query(`DELETE FROM public.prestador_disponibilidade WHERE prestador_id = $1`, [pid]);
  await c.query(`DELETE FROM public.prestador_perfil_talento WHERE prestador_id = $1`, [pid]);
  await c.query(`DELETE FROM public.veiculos WHERE prestador_vinculado = $1`, [pid]);
  await c.query(`DELETE FROM public.prestadores WHERE id = $1`, [pid]);
  await c.query(`DELETE FROM auth.users WHERE id = $1`, [uid]);

  const dep = (await c.query(
    `SELECT (SELECT count(*) FROM public.prestadores) AS prest,
            (SELECT count(*) FROM public.veiculos) AS veic,
            (SELECT count(*) FROM public.prestador_perfil_talento) AS perf,
            (SELECT count(*) FROM public.prestador_disponibilidade) AS disp`
  )).rows[0];
  prova("P5", "sem resíduo de teste (contagens == baseline)",
    String(base.prest) === String(dep.prest) && String(base.veic) === String(dep.veic) &&
    String(base.perf) === String(dep.perf) && String(base.disp) === String(dep.disp),
    `prest ${base.prest}->${dep.prest} | veic ${base.veic}->${dep.veic} | perf ${base.perf}->${dep.perf} | disp ${base.disp}->${dep.disp}`);
}

(async () => {
  console.log(`_apply_fix_42702_prestador.cjs — modo: ${APPLY ? "APPLY (COMMIT)" : "DRY-RUN (ROLLBACK)"}`);
  if (!fs.existsSync(MIG)) throw new Error("migration não encontrada: " + MIG);
  const sql = fs.readFileSync(MIG, "utf8");
  console.log(`  ${path.basename(MIG)} ${sql.length} chars`);

  const url = fs.readFileSync(".env", "utf8").match(/^DATABASE_URL=(.+)$/m)[1].trim();
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await c.connect();

  await c.query("BEGIN");
  try {
    console.log("\n== aplicando migration (dentro da transação) ==");
    await c.query(sql);
    console.log("  ok");

    await verificarEstrutura(c);
    await testeFuncional(c);

    if (!todosPassaram()) throw new Error("falha nas provas");

    if (APPLY) {
      await c.query("COMMIT");
      console.log("\n*** COMMIT REALIZADO ***");
    } else {
      await c.query("ROLLBACK");
      console.log("\nDRY-RUN OK — tudo revertido (ROLLBACK). Use --apply para efetivar.");
    }
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    console.error("\nERRO -> ROLLBACK:", e.message);
    for (const r of resultados.filter((x) => !x.ok)) console.error(`  FALHOU: ${r.id} ${r.nome}`);
    await c.end();
    process.exit(1);
  }

  const pass = resultados.filter((r) => r.ok).length;
  console.log(`\nResultado: ${pass}/${resultados.length} provas PASS`);
  await c.end();
  process.exit(todosPassaram() ? 0 : 1);
})().catch((e) => { console.error("ERRO FATAL:", e.message); process.exit(2); });
