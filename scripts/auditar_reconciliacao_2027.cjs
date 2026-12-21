#!/usr/bin/env node
/* eslint-disable */
// ============================================================================
// PROMPT 4 — Auditoria de reconciliação e prontidão da virada 2027
// SOMENTE LEITURA (BEGIN TRANSACTION READ ONLY ... ROLLBACK).
// Todos os valores são comparados em CENTAVOS INTEIROS.
// ============================================================================
const fs = require("fs");
const path = require("path");
const { Client } = require("pg");

function loadEnv() {
  const env = {};
  for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}
const cents = (v) => {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
const brl = (c) => "R$ " + (Math.round(Number(c) || 0) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

(async () => {
  const client = new Client({ connectionString: loadEnv().DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  const q = async (sql, params) => (await client.query(sql, params)).rows;
  const q1 = async (sql, params) => (await q(sql, params))[0] || {};
  let problemas = 0;
  const linha = (ok, titulo, detalhe = "") => {
    if (!ok) problemas++;
    console.log(`[${ok ? "OK" : "ALERTA"}] ${titulo}${detalhe ? " — " + detalhe : ""}`);
  };
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");

    // ── 1. Alocações × pagamentos × financeiro_pagar ─────────────────────────
    console.log("\n=== 1) ALOCAÇÕES_ESCALA × PAGAMENTOS_PRESTADORES × FINANCEIRO_PAGAR ===");
    const dupPagPorOs = await q(`
      SELECT os_id::text AS os_id, count(*)::int qtd, array_agg(id ORDER BY id) ids, sum(valor_liquido) soma
      FROM pagamentos_prestadores WHERE os_id IS NOT NULL
      GROUP BY os_id HAVING count(*) > 1 ORDER BY qtd DESC`);
    linha(dupPagPorOs.length === 0, "Duplicidade de pagamentos por os_id/alocacao_id", `${dupPagPorOs.length} grupo(s)`);

    const dupTripla = await q(`
      SELECT prestador_id, prestador_nome, valor_liquido, to_char(periodo_inicio,'YYYY-MM-DD') AS periodo, count(*)::int qtd,
             array_agg(id ORDER BY created_at) ids
      FROM pagamentos_prestadores
      GROUP BY prestador_id, prestador_nome, valor_liquido, to_char(periodo_inicio,'YYYY-MM-DD')
      HAVING count(*) > 1 ORDER BY qtd DESC`);
    linha(dupTripla.length === 0, "Duplicidade tripla (prestador, valor, período)", `${dupTripla.length} grupo(s)`);
    for (const d of dupTripla) {
      console.log(`         · ${d.prestador_nome} | ${brl(cents(d.valor_liquido))} | ${d.periodo} | ${d.qtd}x | ids=${d.ids.join(",")}`);
    }

    const orfaos = await q(`
      WITH validos AS (SELECT id::text AS x FROM alocacoes_escala UNION SELECT id::text FROM ordens_servico)
      SELECT count(*)::int qtd, sum(valor_liquido) soma,
             count(*) FILTER (WHERE os_id IS NULL)::int sem_os,
             count(*) FILTER (WHERE os_id IS NOT NULL)::int os_nao_encontrado
      FROM pagamentos_prestadores p
      WHERE p.os_id IS NULL OR NOT EXISTS (SELECT 1 FROM validos v WHERE v.x = p.os_id::text)`);
    const orf = orfaos[0] || { qtd: 0, soma: 0, sem_os: 0, os_nao_encontrado: 0 };
    linha(orf.qtd === 0, "Pagamentos sem vínculo válido (órfãos)", `${orf.qtd} registros (${orf.sem_os} sem os_id + ${orf.os_nao_encontrado} os_id inválido) = ${brl(cents(orf.soma))}`);
    const orfaosDetalhe = await q(`
      WITH validos AS (SELECT id::text AS x FROM alocacoes_escala UNION SELECT id::text FROM ordens_servico)
      SELECT p.prestador_nome, to_char(p.periodo_inicio,'YYYY-MM') AS periodo, p.valor_liquido, p.status_pagamento, count(*)::int qtd
      FROM pagamentos_prestadores p
      WHERE (p.os_id IS NULL OR NOT EXISTS (SELECT 1 FROM validos v WHERE v.x = p.os_id::text))
        AND (p.prestador_nome ILIKE '%CESAR AUGUSTO%' OR p.prestador_nome ILIKE '%TESTE%' OR p.prestador_nome ILIKE '%HML%')
      GROUP BY 1,2,3,4 ORDER BY qtd DESC, 1`);

    // Divergência entre alocação e pagamentos/pagar vinculados
    const alocsPag = await q(`
      SELECT a.id, a.codigo_alocacao, a.status, a.valor_repasse::text,
             coalesce((a.metadata->'totals'->'prestador'->>'total')::numeric, a.valor_repasse)::text AS esperado,
             (SELECT coalesce(sum(pp.valor_liquido),0) FROM pagamentos_prestadores pp WHERE pp.os_id = a.id)::text AS pago,
             (SELECT coalesce(sum(fp.valor),0) FROM financeiro_pagar fp WHERE fp.os_id = a.id::text)::text AS pagar
      FROM alocacoes_escala a`);
    let divAloc = 0;
    for (const r of alocsPag) {
      const esperado = cents(r.esperado);
      const pago = cents(r.pago);
      const pagar = cents(r.pagar);
      if (pago > 0 && pago !== esperado) divAloc++;
      if (pagar > 0 && pago > 0 && pagar !== pago) divAloc++;
    }
    linha(divAloc === 0, "Alocação × pagamentos_prestadores × financeiro_pagar (valor esperado)", `${divAloc} divergência(s) de valor em ${alocsPag.length} alocações`);

    // ── 2. Faturas × itens × financeiro_receber ──────────────────────────────
    console.log("\n=== 2) FATURAS × FATURA_ITENS × FINANCEIRO_RECEBER ===");
    const faturas = await q(`
      SELECT f.id, f.numero, f.status, f.valor_total,
             (SELECT count(*) FROM fatura_itens fi WHERE fi.fatura_id = f.id AND fi.status='ativo')::int AS itens_qtd,
             (SELECT coalesce(sum(fi.valor_total),0) FROM fatura_itens fi WHERE fi.fatura_id = f.id AND fi.status='ativo')::text AS itens_total,
             (SELECT count(*) FROM financeiro_receber r WHERE r.fatura_id = f.id)::int AS receber_qtd,
             (SELECT coalesce(sum(r.valor),0) FROM financeiro_receber r WHERE r.fatura_id = f.id)::text AS receber_total,
             f.conta_receber_id
      FROM faturas f ORDER BY f.numero NULLS FIRST, f.id`);
    let difItens = 0, difReceber = 0, semItens = 0;
    for (const f of faturas) {
      const total = cents(f.valor_total);
      if (f.itens_qtd > 0) {
        if (cents(f.itens_total) !== total) { difItens++; console.log(`         · ${f.numero || f.id}: fatura ${brl(total)} vs itens ${brl(cents(f.itens_total))}`); }
      } else {
        semItens++;
      }
      if (f.receber_qtd > 0 && cents(f.receber_total) !== total) {
        difReceber++;
        console.log(`         · ${f.numero || f.id}: fatura ${brl(total)} vs receber ${brl(cents(f.receber_total))}`);
      }
    }
    linha(difItens === 0, "Fatura × soma(fatura_itens)", `${difItens} divergência(s); ${faturas.length} faturas (${semItens} legadas sem itens)`);
    linha(difReceber === 0, "Fatura × financeiro_receber (títulos vinculados)", `${difReceber} divergência(s)`);

    // ── 3. Invariante dos fatura_itens ───────────────────────────────────────
    console.log("\n=== 3) INVARIANTE FATURA_ITENS (CENTAVOS) ===");
    const itens = await q(`
      SELECT fi.id, fi.fatura_id, fi.romaneio, fi.valor_base, fi.valor_adicionais, fi.valor_descontos,
             fi.valor_total, fi.km_excedente, fi.pedagio_cliente, fi.ajudante_cliente, fi.diaria_cliente,
             fi.saidas_adicionais_cliente
      FROM fatura_itens fi ORDER BY fi.fatura_id, fi.id`);
    let invRuins = 0;
    for (const it of itens) {
      const base = cents(it.valor_base);
      const km = cents(it.km_excedente);
      const ped = cents(it.pedagio_cliente);
      const aju = cents(it.ajudante_cliente);
      const dia = cents(it.diaria_cliente);
      const sai = cents(it.saidas_adicionais_cliente);
      const adic = cents(it.valor_adicionais);
      const detalhados = ped + aju + dia + sai;
      const outros = Math.max(0, adic - detalhados);
      const desc = cents(it.valor_descontos);
      const soma = base + km + ped + aju + dia + sai + outros - desc;
      const total = cents(it.valor_total);
      const ok = soma === total;
      if (!ok) invRuins++;
      console.log(`         · item ${it.id.slice(0, 8)} ${it.romaneio || ""}: base ${brl(base)} + km ${brl(km)} + ped ${brl(ped)} + ajud ${brl(aju)} + diaria ${brl(dia)} + saidas ${brl(sai)} + outros ${brl(outros)} − desc ${brl(desc)} = ${brl(soma)} | total ${brl(total)} ${ok ? "OK" : "ALERTA"}`);
    }
    linha(invRuins === 0, "Invariante fatura_itens (soma das rubricas === total)", `${invRuins} divergência(s) em ${itens.length} itens`);

    // ── 4. Prontidão 2027 ────────────────────────────────────────────────────
    console.log("\n=== 4) PRONTIDÃO 2027 (>= 2027-01-01) ===");
    const pg27 = await q(`
      SELECT count(*)::int qtd, coalesce(sum(valor),0)::text soma,
             count(*) FILTER (WHERE lower(coalesce(status,'')) NOT IN ('cancelado','cancelada'))::int fluxo_qtd,
             coalesce(sum(valor) FILTER (WHERE lower(coalesce(status,'')) NOT IN ('cancelado','cancelada')),0)::text fluxo_soma
      FROM financeiro_pagar WHERE data_vencimento >= '2027-01-01'`);
    linha(pg27[0].qtd === 0, "financeiro_pagar com data_vencimento >= 2027-01-01", `${pg27[0].qtd} títulos = ${brl(cents(pg27[0].soma))} (fluxo previsto não cancelado: ${pg27[0].fluxo_qtd} = ${brl(cents(pg27[0].fluxo_soma))})`);

    const pgList = await q(`
      SELECT fornecedor_nome, status, count(*)::int qtd, sum(valor)::text soma,
             to_char(min(data_vencimento),'YYYY-MM-DD') AS de, to_char(max(data_vencimento),'YYYY-MM-DD') AS ate
      FROM financeiro_pagar WHERE data_vencimento >= '2027-01-01'
      GROUP BY fornecedor_nome, status ORDER BY min(data_vencimento), fornecedor_nome`);
    for (const r of pgList) console.log(`         · ${r.fornecedor_nome || "(sem fornecedor)"} | ${r.status} | ${r.qtd}x | ${brl(cents(r.soma))} | ${r.de} a ${r.ate}`);

    const checks27 = [
      ["financeiro_pagar (data_pagamento/efetiva >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor),0)::text soma FROM financeiro_pagar WHERE data_pagamento >= '2027-01-01' OR data_efetiva_pgto >= '2027-01-01'`],
      ["financeiro_receber (vencimento/emissão/pagamento >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor),0)::text soma FROM financeiro_receber WHERE data_vencimento >= '2027-01-01' OR data_emissao >= '2027-01-01' OR data_pagamento >= '2027-01-01'`],
      ["financeiro_baixas (data_baixa >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor_baixado),0)::text soma FROM financeiro_baixas WHERE data_baixa >= '2027-01-01'`],
      ["faturas (emissão/vencimento >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor_total),0)::text soma FROM faturas WHERE data_emissao >= '2027-01-01' OR vencimento >= '2027-01-01'`],
      ["pagamentos_prestadores (competência >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor_liquido),0)::text soma FROM pagamentos_prestadores WHERE competencia >= '2027-01-01' OR data_competencia >= '2027-01-01'`],
      ["alocacoes_escala (data_escala >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor_repasse),0)::text soma FROM alocacoes_escala WHERE data_escala >= '2027-01-01'`],
      ["ordens_servico (data >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor_cliente),0)::text soma FROM ordens_servico WHERE data >= '2027-01-01'`],
      ["entregas_protocolo (data_hora_entrega >= 2027)", `SELECT count(*)::int qtd, 0::text soma FROM entregas_protocolo WHERE data_hora_entrega >= '2027-01-01'`],
      ["delivery_proofs (delivered_at >= 2027)", `SELECT count(*)::int qtd, 0::text soma FROM delivery_proofs WHERE delivered_at >= '2027-01-01'`],
      ["operation_timeline_events (event_time >= 2027)", `SELECT count(*)::int qtd, 0::text soma FROM operation_timeline_events WHERE event_time >= '2027-01-01'`],
      ["fiscal_nfse (emissão/criação >= 2027)", `SELECT count(*)::int qtd, coalesce(sum(valor),0)::text soma FROM fiscal_nfse WHERE data_emissao >= '2027-01-01' OR created_at >= '2027-01-01'`],
    ];
    for (const [label, sql] of checks27) {
      try {
        const r = (await q1(sql));
        console.log(`         · ${label}: ${r.qtd} registro(s)${cents(r.soma) ? " = " + brl(cents(r.soma)) : ""}`);
      } catch (e) {
        console.log(`         · ${label}: (não verificável: ${e.message})`);
      }
    }

    // Séries/sequências de faturamento
    const seqs = await q("SELECT sequencename, last_value FROM pg_sequences WHERE schemaname='public' AND sequencename LIKE 'seq_fatura_%' ORDER BY sequencename");
    const seq2027 = seqs.find((s) => s.sequencename === "seq_fatura_2027");
    const fn = await q1("SELECT pg_get_functiondef(p.oid) AS def FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='f_gerar_numero_fatura'");
    const fnCriaOnDemand = /CREATE SEQUENCE IF NOT EXISTS public\.%I START 1/i.test(fn.def || "") && /EXTRACT\(YEAR FROM now\(\)\)/i.test(fn.def || "");
    linha(!!seq2027 || fnCriaOnDemand,
      "Sequencial FAT-2027 (seq_fatura_2027)",
      seq2027 ? `existe (last_value=${seq2027.last_value})` : "não existe ainda; f_gerar_numero_fatura cria on-demand com EXTRACT(YEAR FROM now()) → FAT-2027-000001");

    // Masters (para prova de preservação)
    const masters = await q(`
      SELECT 'clientes' t, count(*)::int n FROM clientes
      UNION ALL SELECT 'prestadores', count(*)::int FROM prestadores
      UNION ALL SELECT 'veiculos', count(*)::int FROM veiculos
      UNION ALL SELECT 'contas_financeiras', count(*)::int FROM contas_financeiras
      UNION ALL SELECT 'configuracoes_fiscais', count(*)::int FROM configuracoes_fiscais
      UNION ALL SELECT 'configuracoes_sistema', count(*)::int FROM configuracoes_sistema`);
    console.log("\n=== MASTER COUNTS ===");
    console.log(masters.map((m) => `${m.t}=${m.n}`).join(" | "));

    console.log("\n=== RESUMO ===");
    console.log(problemas === 0 ? "TODOS OS CHECKS: OK" : `CHECKS COM ALERTA: ${problemas}`);
    await client.query("ROLLBACK");
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("ERRO:", e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
