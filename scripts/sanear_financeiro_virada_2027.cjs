#!/usr/bin/env node
/* eslint-disable */
// ============================================================================
// PROMPT 4 â€” Saneamento/zeramento financeiro prÃ©-virada 2027
//
// SEGURANÃ‡A:
//   â€¢ Default = DRY-RUN: BEGIN ... deletes ... resumo antesÃ—depois ... ROLLBACK.
//   â€¢ Commit real SOMENTE com:
//       --aplicar --backup-manifest=<caminho/manifest.json> --escopo=grupo-a
//       (ou --escopo=grupo-a+dez2026)
//   â€¢ Recusa se backup nÃ£o existir/for invÃ¡lido, se uma das flags faltar,
//     ou se qualquer registro protegido (Grupo B/C) for afetado.
//   â€¢ NÃ£o desabilita RLS, constraints ou triggers.
//
// Escopos:
//   grupo-a            â†’ teste (TESTE/HML) + 10 financeiro_pagar TESTE FIORINO
//                        + alocaÃ§Ãµes/OS/pagamentos/faturas claramente de teste.
//   grupo-a+dez2026    â†’ grupo-a + testes Dez/2026 (Rogerio, Lara, 7 Oliveiras).
// ============================================================================
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env");
  const env = {};
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

function parseArgs(argv) {
  const args = { aplicar: false, escopo: "grupo-a", backupManifest: null };
  for (const a of argv.slice(2)) {
    if (a === "--aplicar") args.aplicar = true;
    else if (a.startsWith("--escopo=")) args.escopo = a.slice("--escopo=".length);
    else if (a.startsWith("--backup-manifest=")) args.backupManifest = a.slice("--backup-manifest=".length);
    else if (a === "--help" || a === "-h") {
      console.log("Uso:");
      console.log("  node scripts/sanear_financeiro_virada_2027.cjs [--escopo=grupo-a|grupo-a+dez2026]  (DRY-RUN)");
      console.log("  node scripts/sanear_financeiro_virada_2027.cjs --aplicar --backup-manifest=backups/.../manifest.json --escopo=grupo-a+dez2026");
      process.exit(0);
    }
  }
  return args;
}

const ESCOPOS_VALIDOS = ["grupo-a", "grupo-a+dez2026"];
const REQUIRED_BACKUP_TABLES = [
  "alocacoes_escala", "ordens_servico", "rota_paradas", "delivery_proofs", "entregas_protocolo",
  "operation_timeline_events", "faturas", "fatura_itens", "financeiro_receber", "financeiro_pagar",
  "financeiro_baixas", "pagamentos_prestadores", "lotes_pagamento", "fiscal_nfse",
];

function validarBackupManifest(caminho) {
  if (!caminho) return { ok: false, erro: "--backup-manifest é obrigatório com --aplicar" };
  const abs = path.resolve(process.cwd(), caminho);
  if (!fs.existsSync(abs)) return { ok: false, erro: `Backup manifest não encontrado: ${abs}` };
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(abs, "utf8")); } catch (e) { return { ok: false, erro: `Manifest inválido: ${e.message}` }; }
  if (!manifest || !manifest.generated_at || !manifest.tables || typeof manifest.tables !== "object") {
    return { ok: false, erro: "Manifest sem generated_at/tables" };
  }
  const baseDir = path.dirname(abs);
  for (const t of REQUIRED_BACKUP_TABLES) {
    const entry = manifest.tables[t];
    if (!entry || entry.skipped || !entry.file) {
      return { ok: false, erro: `Manifest não contém backup da tabela obrigatória: ${t}` };
    }
    const filePath = path.join(baseDir, entry.file);
    if (!fs.existsSync(filePath)) return { ok: false, erro: `Arquivo de backup ausente: ${filePath}` };
    if (entry.sha256) {
      const sha = crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
      if (sha !== entry.sha256) return { ok: false, erro: `SHA-256 divergente para ${entry.file}` };
    }
  }
  return { ok: true, manifest, abs };
}

const FIXED = {
  fatura7Oliveiras: "4b00d1de-3ef0-4255-83b7-b53bda16b98c",
  faturasDez: [
    "4b00d1de-3ef0-4255-83b7-b53bda16b98c",
    "3a6cfb06-de95-41f4-a16d-5c83b5f69071",
  ],
  faturaLegadaSemNumero: "8309a22b-9f13-4610-bdb7-ab4008d6fd81",
  dezAlocs: [
    "140f6c2a-3781-48b2-b0d5-3c537bb772c3",
    "ab23eac8-5503-448f-abf7-7c5f882e60d5",
    "4ca5b946-a987-4ea3-986b-5a5a0b7adf0d",
  ],
  cesarIds: [
    "cc3965c7-9999-4357-9013-8eebf2978492",
    "c4095fb5-de5a-4c15-9032-59661d0ae09f",
    "7623a748-a39e-4949-bfd0-875d245d334a",
  ],
};

function centavos(v) {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
const brl = (c) => (Math.round(c) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

(async () => {
  const args = parseArgs(process.argv);
  if (!ESCOPOS_VALIDOS.includes(args.escopo)) {
    console.error(`ERRO: escopo inválido "${args.escopo}". Use: ${ESCOPOS_VALIDOS.join(" | ")}`);
    process.exit(1);
  }
  if (args.aplicar) {
    const check = validarBackupManifest(args.backupManifest);
    if (!check.ok) {
      console.error(`RECUSADO: ${check.erro}`);
      process.exit(1);
    }
    console.log(`Backup verificado: ${check.abs} (${check.manifest.generated_at})`);
  }

  const env = loadEnv();
  if (!env.DATABASE_URL) {
    console.error("ERRO: DATABASE_URL ausente no .env");
    process.exit(1);
  }
  const client = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const incDez = args.escopo === "grupo-a+dez2026";

  const q = async (sql, params) => (await client.query(sql, params)).rows;
  const q1 = async (sql, params) => (await q(sql, params))[0] || {};
  const money = async (sql, params) => centavos((await q1(sql, params)).soma || 0);

  try {
    await client.query("BEGIN");

    // â”€â”€ SeleÃ§Ã£o determinÃ­stica dos alvos â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    await client.query(`
      CREATE TEMP TABLE tmp_faturas_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_faturas_all (id)
      SELECT id FROM public.faturas
      WHERE status IN ('rascunho','aprovada','cancelada')
        AND id NOT IN (${[...FIXED.faturasDez, FIXED.faturaLegadaSemNumero].map((x) => `'${x}'::uuid`).join(", ")})
      ON CONFLICT DO NOTHING;
    `);
    if (incDez) {
      await q(`INSERT INTO tmp_faturas_all (id) SELECT id FROM public.faturas WHERE id IN (${FIXED.faturasDez.map((x) => `'${x}'::uuid`).join(",")}) ON CONFLICT DO NOTHING`);
    }

    await client.query(`
      CREATE TEMP TABLE tmp_alocs_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_alocs_all (id)
      SELECT DISTINCT a.id FROM public.alocacoes_escala a
      LEFT JOIN public.clientes c ON c.id = a.cliente_id
      LEFT JOIN public.prestadores p ON p.id = a.prestador_id
      WHERE (
          coalesce(a.metadata::text,'') ILIKE '%TESTE%' OR coalesce(a.metadata::text,'') ILIKE '%HML%'
          OR coalesce(a.observacoes,'') ILIKE '%TESTE%' OR coalesce(a.observacoes,'') ILIKE '%HML%'
          OR coalesce(c.nome_fantasia,'') ILIKE '%TESTE%' OR coalesce(c.nome_fantasia,'') ILIKE '%HML%'
          OR coalesce(c.razao_social,'') ILIKE '%TESTE%' OR coalesce(c.razao_social,'') ILIKE '%HML%'
          OR coalesce(p.nome_completo,'') ILIKE '%TESTE%' OR coalesce(p.nome_completo,'') ILIKE '%HML%'
          OR EXISTS (
            SELECT 1 FROM public.financeiro_pagar fp
            WHERE (fp.fornecedor_nome ILIKE '%TESTE%' OR fp.fornecedor_nome ILIKE '%HML%')
              AND (a.id::text = fp.os_id::text OR a.ordem_servico_id::text = fp.os_id::text)
          )
        )
        AND a.id NOT IN (${FIXED.dezAlocs.map((x) => `'${x}'::uuid`).join(",")})
      ON CONFLICT DO NOTHING;
    `);
    if (incDez) {
      await q(`
        INSERT INTO tmp_alocs_all (id)
        SELECT DISTINCT a.id FROM public.alocacoes_escala a
        WHERE a.id IN (${FIXED.dezAlocs.map((x) => `'${x}'::uuid`).join(",")})
           OR a.id IN (SELECT fi.alocacao_id FROM public.fatura_itens fi WHERE fi.fatura_id IN (${FIXED.faturasDez.map((x) => `'${x}'::uuid`).join(",")}) AND fi.alocacao_id IS NOT NULL)
        ON CONFLICT DO NOTHING
      `);
    }

    await client.query(`
      CREATE TEMP TABLE tmp_os_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_os_all (id)
      SELECT DISTINCT o.id FROM public.ordens_servico o
      LEFT JOIN public.clientes c ON c.id::text = o.cliente_id::text
      LEFT JOIN public.prestadores p ON p.id::text = o.prestador_id::text
      WHERE o.is_teste IS TRUE
         OR coalesce(o.numero,'') ILIKE '%TESTE%' OR coalesce(o.numero,'') ILIKE '%HML%'
         OR coalesce(o.romaneio,'') ILIKE '%TESTE%' OR coalesce(o.romaneio,'') ILIKE '%HML%'
         OR coalesce(o.observacoes_gerais,'') ILIKE '%TESTE%' OR coalesce(o.observacoes_gerais,'') ILIKE '%HML%'
         OR coalesce(o.observacoes,'') ILIKE '%TESTE%' OR coalesce(o.observacoes,'') ILIKE '%HML%'
         OR coalesce(o.cliente::text,'') ILIKE '%TESTE%' OR coalesce(o.cliente::text,'') ILIKE '%HML%'
         OR coalesce(o.prestador::text,'') ILIKE '%TESTE%' OR coalesce(o.prestador::text,'') ILIKE '%HML%'
         OR coalesce(c.nome_fantasia,'') ILIKE '%TESTE%' OR coalesce(c.nome_fantasia,'') ILIKE '%HML%'
         OR coalesce(c.razao_social,'') ILIKE '%TESTE%' OR coalesce(c.razao_social,'') ILIKE '%HML%'
         OR coalesce(p.nome_completo,'') ILIKE '%TESTE%' OR coalesce(p.nome_completo,'') ILIKE '%HML%'
         OR o.id IN (SELECT a.ordem_servico_id FROM public.alocacoes_escala a JOIN tmp_alocs_all ta ON ta.id=a.id WHERE a.ordem_servico_id IS NOT NULL)
         OR o.id::text IN (SELECT fp.os_id::text FROM public.financeiro_pagar fp WHERE fp.fornecedor_nome ILIKE '%TESTE%' OR fp.fornecedor_nome ILIKE '%HML%')
      ON CONFLICT DO NOTHING;
    `);
    if (incDez) {
      await q(`
        INSERT INTO tmp_os_all (id)
        SELECT DISTINCT a.ordem_servico_id FROM public.alocacoes_escala a
        WHERE a.id IN (SELECT id FROM tmp_alocs_all) AND a.ordem_servico_id IS NOT NULL
        ON CONFLICT DO NOTHING
      `);
    }

    await client.query(`
      CREATE TEMP TABLE tmp_pagar_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_pagar_all (id)
      SELECT DISTINCT p.id FROM public.financeiro_pagar p
      WHERE p.fornecedor_nome ILIKE '%TESTE%' OR p.fornecedor_nome ILIKE '%HML%'
         OR p.os_id::text IN (SELECT id::text FROM tmp_alocs_all)
         OR p.os_id::text IN (SELECT id::text FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_pagamentos_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_pagamentos_all (id)
      SELECT DISTINCT pp.id FROM public.pagamentos_prestadores pp
      WHERE pp.os_id::text IN (SELECT id::text FROM tmp_alocs_all)
         OR pp.os_id::text IN (SELECT id::text FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_receber_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_receber_all (id)
      SELECT DISTINCT r.id FROM public.financeiro_receber r
      WHERE r.fatura_id IN (SELECT id FROM tmp_faturas_all)
         OR r.os_id::text IN (SELECT id::text FROM tmp_alocs_all)
         OR r.os_id::text IN (SELECT id::text FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_fatura_itens_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_fatura_itens_all (id)
      SELECT fi.id FROM public.fatura_itens fi WHERE fi.fatura_id IN (SELECT id FROM tmp_faturas_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_paradas_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_paradas_all (id)
      SELECT rp.id FROM public.rota_paradas rp
      WHERE rp.alocacao_id IN (SELECT id FROM tmp_alocs_all)
         OR rp.os_id IN (SELECT id FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_entregas_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_entregas_all (id)
      SELECT ep.id FROM public.entregas_protocolo ep
      WHERE ep.alocacao_id IN (SELECT id FROM tmp_alocs_all)
         OR ep.ordem_servico_id IN (SELECT id FROM tmp_os_all)
         OR ep.parada_id IN (SELECT id FROM tmp_paradas_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_delivery_proofs_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_delivery_proofs_all (id)
      SELECT dp.id FROM public.delivery_proofs dp
      WHERE dp.operation_id::text IN (SELECT id::text FROM tmp_alocs_all)
         OR dp.operation_id::text IN (SELECT id::text FROM tmp_os_all)
         OR dp.os_id::text IN (SELECT id::text FROM tmp_os_all)
         OR dp.parada_id IN (SELECT id FROM tmp_paradas_all)
         OR dp.stop_id::text IN (SELECT id::text FROM tmp_paradas_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_timeline_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_timeline_all (id)
      SELECT e.id FROM public.operation_timeline_events e
      WHERE e.operation_id::text IN (SELECT id::text FROM tmp_alocs_all)
         OR e.operation_id::text IN (SELECT id::text FROM tmp_os_all)
         OR e.stop_id::text IN (SELECT id::text FROM tmp_paradas_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_baixas_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_baixas_all (id)
      SELECT b.id FROM public.financeiro_baixas b
      WHERE b.titulo_id IN (SELECT id FROM tmp_receber_all) OR b.titulo_id IN (SELECT id FROM tmp_pagar_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_historico_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_historico_all (id)
      SELECT h.id FROM public.historico_alocacoes_escala h WHERE h.alocacao_id IN (SELECT id FROM tmp_alocs_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_composicao_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_composicao_all (id)
      SELECT c.id FROM public.composicao_financeira_os c
      WHERE c.os_id::text IN (SELECT id::text FROM tmp_alocs_all) OR c.os_id::text IN (SELECT id::text FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_checklist_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_checklist_all (id)
      SELECT a.id FROM public.alocacao_checklist_respostas a WHERE a.alocacao_id IN (SELECT id FROM tmp_alocs_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_lote_itens_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_lote_itens_all (id)
      SELECT li.id FROM public.lotes_pagamento_itens li WHERE li.pagamento_prestador_id IN (SELECT id FROM tmp_pagamentos_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_pag_itens_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_pag_itens_all (id)
      SELECT pi.id FROM public.pagamentos_prestadores_itens pi WHERE pi.pagamento_id IN (SELECT id FROM tmp_pagamentos_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_ocorrencias_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_ocorrencias_all (id)
      SELECT o.id FROM public.ocorrencias o
      WHERE o.alocacao_id IN (SELECT id FROM tmp_alocs_all) OR o.os_id IN (SELECT id FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_communication_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_communication_all (id)
      SELECT ce.id FROM public.communication_events ce
      WHERE ce.alocacao_id IN (SELECT id FROM tmp_alocs_all) OR ce.os_id IN (SELECT id FROM tmp_os_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_reembolsos_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_reembolsos_all (id)
      SELECT r.id FROM public.reembolsos_prestador r
      WHERE r.os_id IN (SELECT id FROM tmp_os_all) OR r.alocacao_id IN (SELECT id FROM tmp_alocs_all)
      ON CONFLICT DO NOTHING;

      CREATE TEMP TABLE tmp_operacao_mensagens_all (id uuid PRIMARY KEY);
      INSERT INTO tmp_operacao_mensagens_all (id)
      SELECT m.id FROM public.operacao_mensagens m
      WHERE m.alocacao_id IN (SELECT id FROM tmp_alocs_all) OR m.os_id IN (SELECT id FROM tmp_os_all)
      ON CONFLICT DO NOTHING;
    `);

    // â”€â”€ Grupo B / C: conjuntos protegidos (nunca podem ser tocados) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const blockers = {};
    blockers.grupo_b_pagamentos = Number((await q1(`
      SELECT count(*)::int c FROM tmp_pagamentos_all t
      WHERE t.id IN (${FIXED.cesarIds.map((x) => `'${x}'::uuid`).join(",")})
         OR t.id IN (
           SELECT p.id FROM public.pagamentos_prestadores p
           WHERE p.os_id IS NULL
              OR (NOT EXISTS (SELECT 1 FROM public.alocacoes_escala a WHERE a.id::text = p.os_id::text)
                  AND NOT EXISTS (SELECT 1 FROM public.ordens_servico o WHERE o.id::text = p.os_id::text))
         )
    `)).c || 0);
    blockers.grupo_b_fatura = Number((await q1(`
      SELECT count(*)::int c FROM tmp_faturas_all WHERE id = '${FIXED.faturaLegadaSemNumero}'::uuid
    `)).c || 0);
    blockers.grupo_c_faturas = Number((await q1(`
      SELECT count(*)::int c FROM tmp_faturas_all t
      JOIN public.faturas f ON f.id=t.id
      WHERE f.numero LIKE 'FAT-2026-%' AND f.status='emitida'
    `)).c || 0);
    blockers.grupo_c_receber = Number((await q1(`
      SELECT count(*)::int c FROM tmp_receber_all t
      WHERE t.id IN (
        SELECT r.id FROM public.financeiro_receber r
        JOIN public.faturas f ON f.id=r.fatura_id
        WHERE f.numero LIKE 'FAT-2026-%' AND f.status='emitida'
      )
    `)).c || 0);
    blockers.fiscal_refs_os = Number((await q1(`
      SELECT (
        (SELECT count(*) FROM public.fiscal_nfse x WHERE x.ordem_servico_id IN (SELECT id FROM tmp_os_all)) +
        (SELECT count(*) FROM public.fiscal_documentos_vinculados x WHERE x.ordem_servico_id IN (SELECT id FROM tmp_os_all)) +
        (SELECT count(*) FROM public.fiscal_ctes x WHERE x.ordem_servico_id IN (SELECT id FROM tmp_os_all)) +
        (SELECT count(*) FROM public.fiscal_mdfes x WHERE x.ordem_servico_id IN (SELECT id FROM tmp_os_all))
      )::int c
    `)).c || 0);
    blockers.vales_refs = Number((await q1(`
      SELECT count(*)::int c FROM public.vales_combustivel v
      WHERE v.alocacao_id IN (SELECT id FROM tmp_alocs_all)
         OR v.ordem_servico_id IN (SELECT id FROM tmp_os_all)
         OR v.financeiro_pagar_id IN (SELECT id FROM tmp_pagar_all)
    `)).c || 0);
    blockers.fatura_itens_preservados_aloc = Number((await q1(`
      SELECT count(*)::int c FROM public.fatura_itens fi
      WHERE fi.alocacao_id IN (SELECT id FROM tmp_alocs_all)
        AND fi.fatura_id NOT IN (SELECT id FROM tmp_faturas_all)
    `)).c || 0);
    blockers.fatura_itens_preservados_os = Number((await q1(`
      SELECT count(*)::int c FROM public.fatura_itens fi
      WHERE fi.os_id IN (SELECT id FROM tmp_os_all)
        AND fi.fatura_id NOT IN (SELECT id FROM tmp_faturas_all)
    `)).c || 0);
    blockers.alocs_preservadas_por_os = Number((await q1(`
      SELECT count(*)::int c FROM public.alocacoes_escala a
      WHERE a.ordem_servico_id IN (SELECT id FROM tmp_os_all)
        AND a.id NOT IN (SELECT id FROM tmp_alocs_all)
    `)).c || 0);
    blockers.rotas_refs = Number((await q1(`
      SELECT count(*)::int c FROM public.rotas r
      WHERE r.alocacao_id IN (SELECT id FROM tmp_alocs_all) OR r.os_id IN (SELECT id FROM tmp_os_all)
    `)).c || 0);

    // Resumo antes (alvos + totais globais + prontidÃ£o 2027)
    const alvoCounts = {};
    for (const t of ["tmp_faturas_all","tmp_fatura_itens_all","tmp_alocs_all","tmp_os_all","tmp_pagamentos_all","tmp_pagar_all","tmp_receber_all","tmp_baixas_all","tmp_paradas_all","tmp_entregas_all","tmp_delivery_proofs_all","tmp_timeline_all","tmp_historico_all","tmp_composicao_all","tmp_checklist_all","tmp_lote_itens_all","tmp_pag_itens_all","tmp_ocorrencias_all","tmp_communication_all","tmp_reembolsos_all","tmp_operacao_mensagens_all"]) {
      alvoCounts[t.replace("tmp_","").replace("_all","")] = Number((await q1(`SELECT count(*)::int c FROM ${t}`)).c || 0);
    }
    const antes = {
      alvos: alvoCounts,
      financeiro_pagar_total_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar"),
      financeiro_pagar_alvo_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar WHERE id IN (SELECT id FROM tmp_pagar_all)"),
      financeiro_pagar_2027_count: Number((await q1(`SELECT count(*)::int c FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01'`)).c || 0),
      financeiro_pagar_2027_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01'"),
      financeiro_pagar_2027_fluxo_count: Number((await q1(`SELECT count(*)::int c FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01' AND lower(coalesce(status,'')) NOT IN ('cancelado','cancelada')`)).c || 0),
      financeiro_pagar_2027_fluxo_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01' AND lower(coalesce(status,'')) NOT IN ('cancelado','cancelada')"),
      financeiro_receber_total_cents: await money("SELECT sum(valor) soma FROM public.financeiro_receber"),
      financeiro_receber_alvo_cents: await money("SELECT sum(valor) soma FROM public.financeiro_receber WHERE id IN (SELECT id FROM tmp_receber_all)"),
      pagamentos_prestadores_total_cents: await money("SELECT sum(valor_liquido) soma FROM public.pagamentos_prestadores"),
      pagamentos_prestadores_alvo_cents: await money("SELECT sum(valor_liquido) soma FROM public.pagamentos_prestadores WHERE id IN (SELECT id FROM tmp_pagamentos_all)"),
      faturas_total_cents: await money("SELECT sum(valor_total) soma FROM public.faturas"),
      faturas_alvo_cents: await money("SELECT sum(valor_total) soma FROM public.faturas WHERE id IN (SELECT id FROM tmp_faturas_all)"),
    };

    console.log("=== DRY-RUN / ESCOPO:", args.escopo, "===");
    console.log("Alvos:", JSON.stringify(alvoCounts));
    console.log("Bloqueadores Grupo B/C/outros:", JSON.stringify(blockers));
    console.log("Antes (centavos):", JSON.stringify(antes));
    if (Object.values(blockers).some((n) => n > 0)) {
      console.log("RECUSADO: existem referências protegidas/Grupo B/C ou efeitos colaterais não permitidos. Nenhum DELETE foi efetivado (ROLLBACK).");
      await client.query("ROLLBACK");
      process.exitCode = 2;
      return;
    }

    // â”€â”€ DELETES na ordem segura de FK (filhos â†’ pais) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const deletes = [
      ["lotes_pagamento_itens", "id IN (SELECT id FROM tmp_lote_itens_all)"],
      ["pagamentos_prestadores_itens", "id IN (SELECT id FROM tmp_pag_itens_all)"],
      ["financeiro_baixas", "id IN (SELECT id FROM tmp_baixas_all)"],
      ["financeiro_receber", "id IN (SELECT id FROM tmp_receber_all)"],
      ["financeiro_pagar", "id IN (SELECT id FROM tmp_pagar_all)"],
      ["pagamentos_prestadores", "id IN (SELECT id FROM tmp_pagamentos_all)"],
      ["fatura_itens", "id IN (SELECT id FROM tmp_fatura_itens_all)"],
      ["faturas", "id IN (SELECT id FROM tmp_faturas_all)"],
      ["delivery_proofs", "id IN (SELECT id FROM tmp_delivery_proofs_all)"],
      ["entregas_protocolo", "id IN (SELECT id FROM tmp_entregas_all)"],
      ["operation_timeline_events", "id IN (SELECT id FROM tmp_timeline_all)"],
      ["communication_events", "id IN (SELECT id FROM tmp_communication_all)"],
      ["ocorrencias", "id IN (SELECT id FROM tmp_ocorrencias_all)"],
      ["reembolsos_prestador", "id IN (SELECT id FROM tmp_reembolsos_all)"],
      ["operacao_mensagens", "id IN (SELECT id FROM tmp_operacao_mensagens_all)"],
      ["rota_paradas", "id IN (SELECT id FROM tmp_paradas_all)"],
      ["alocacao_checklist_respostas", "id IN (SELECT id FROM tmp_checklist_all)"],
      ["historico_alocacoes_escala", "id IN (SELECT id FROM tmp_historico_all)"],
      ["composicao_financeira_os", "id IN (SELECT id FROM tmp_composicao_all)"],
      ["alocacoes_escala", "id IN (SELECT id FROM tmp_alocs_all)"],
      ["ordens_servico", "id IN (SELECT id FROM tmp_os_all)"],
    ];
    const deleted = {};
    for (const [tabela, where] of deletes) {
      const r = await client.query(`DELETE FROM public."${tabela}" WHERE ${where}`);
      deleted[tabela] = r.rowCount;
    }

    // Resumo depois
    const depois = {
      deleted,
      financeiro_pagar_total_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar"),
      financeiro_pagar_2027_count: Number((await q1(`SELECT count(*)::int c FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01'`)).c || 0),
      financeiro_pagar_2027_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01'"),
      financeiro_pagar_2027_fluxo_count: Number((await q1(`SELECT count(*)::int c FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01' AND lower(coalesce(status,'')) NOT IN ('cancelado','cancelada')`)).c || 0),
      financeiro_pagar_2027_fluxo_cents: await money("SELECT sum(valor) soma FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01' AND lower(coalesce(status,'')) NOT IN ('cancelado','cancelada')"),
      financeiro_receber_total_cents: await money("SELECT sum(valor) soma FROM public.financeiro_receber"),
      pagamentos_prestadores_total_cents: await money("SELECT sum(valor_liquido) soma FROM public.pagamentos_prestadores"),
      faturas_total_cents: await money("SELECT sum(valor_total) soma FROM public.faturas"),
      faturas_count: Number((await q1("SELECT count(*)::int c FROM public.faturas")).c || 0),
      fiscal_nfse_count: Number((await q1("SELECT count(*)::int c FROM public.fiscal_nfse")).c || 0),
      contas_financeiras_count: Number((await q1("SELECT count(*)::int c FROM public.contas_financeiras")).c || 0),
    };
    console.log("Depois (centavos):", JSON.stringify(depois));
    console.log(`Resumo legível: pagar 2027 antes=${brl(antes.financeiro_pagar_2027_fluxo_cents)} (${antes.financeiro_pagar_2027_fluxo_count}) → depois=${brl(depois.financeiro_pagar_2027_fluxo_cents)} (${depois.financeiro_pagar_2027_fluxo_count})`);

    // Confirma pÃ³s-delete que nenhum Grupo B/C foi afetado
    const posBlockB = Number((await q1(`
      SELECT count(*)::int c FROM public.pagamentos_prestadores
      WHERE id IN (${FIXED.cesarIds.map((x) => `'${x}'::uuid`).join(",")})
         OR os_id IS NULL
    `)).c || 0);
    const posFaturaB = Number((await q1(`SELECT count(*)::int c FROM public.faturas WHERE id='${FIXED.faturaLegadaSemNumero}'::uuid`)).c || 0);
    const posFiscalC = Number((await q1(`SELECT count(*)::int c FROM public.fiscal_nfse WHERE status='emitida'`)).c || 0);
    const posFaturasC = Number((await q1(`SELECT count(*)::int c FROM public.faturas WHERE numero LIKE 'FAT-2026-%' AND status='emitida'`)).c || 0);
    if (posBlockB < 4 || posFaturaB !== 1 || posFiscalC !== 1 || posFaturasC !== 9) {
      throw new Error(`GUARDA PÓS-DELETE FALHOU (B=${posBlockB}, faturaB=${posFaturaB}, nfseC=${posFiscalC}, faturasC=${posFaturasC})`);
    }

    if (args.aplicar && args.escopo === "grupo-a+dez2026") {
      const resto2027 = Number((await q1(`SELECT count(*)::int c FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01'`)).c || 0);
      if (resto2027 !== 0) {
        throw new Error(`GUARDA 2027 FALHOU: ainda restam ${resto2027} títulos financeiro_pagar com vencimento >= 2027-01-01`);
      }
    }

    if (args.aplicar) {
      await client.query("COMMIT");
      console.log("COMMIT EFETIVADO (--aplicar).");
    } else {
      await client.query("ROLLBACK");
      console.log("ROLLBACK EFETIVADO — DRY-RUN, nenhum dado foi alterado em produção.");
    }
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("ERRO/RECUSADO:", e.message);
    console.error("ROLLBACK efetuado — nenhuma alteração persistida.");
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();

