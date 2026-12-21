#!/usr/bin/env node
/* eslint-disable */
// ============================================================================
// PROMPT 4 — Backup financeiro/operacional pré-virada 2027 (SOMENTE LEITURA)
//
// Exporta em JSON as tabelas financeiras/operacionais para uma pasta local
// IGNORADA pelo Git (backups/financeiro_pre_2027_<timestamp>/), grava manifesto
// com data/hora, contagem de linhas, somas em centavos e SHA-256 por arquivo.
// Remove/redige secrets, tokens, senhas e chaves privadas antes de gravar.
//
// Uso:
//   node scripts/backup_financeiro_pre_2027.cjs
//   node scripts/backup_financeiro_pre_2027.cjs --out-dir=backups/meu_backup
// ============================================================================
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");

function loadEnv() {
  const envPath = path.join(process.cwd(), ".env");
  const env = {};
  if (!fs.existsSync(envPath)) return env;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return env;
}

const TABLES = [
  "alocacoes_escala",
  "ordens_servico",
  "rota_paradas",
  "delivery_proofs",
  "entregas_protocolo",
  "operation_timeline_events",
  "faturas",
  "fatura_itens",
  "financeiro_receber",
  "financeiro_pagar",
  "financeiro_baixas",
  "pagamentos_prestadores",
  "lotes_pagamento",
  "fiscal_nfse",
  "lotes_pagamento_itens",
  "pagamentos_prestadores_itens",
  "composicao_financeira_os",
  "historico_alocacoes_escala",
  "alocacao_checklist_respostas",
  "os_historico",
  "os_volumes",
  "os_evidencias_manuais",
  "os_ocorrencias",
  "os_pod",
  "os_protocolo_envios",
  "rede_oportunidades",
  "tracking_public_links",
  "volume_movimentacoes",
  "prestador_os",
  "protocolos_divergencia",
  "communication_events",
  "ocorrencias",
  "reembolsos_prestador",
  "operacao_mensagens",
];

const SENSITIVE_KEY_RE = /(senha|password|secret|token|service_role|private[_-]?key|chave[_-]?privada|access[_-]?token|refresh[_-]?token|api[_-]?key|apikey|authorization|credential)/i;

function sanitizarValor(valor, chavePai) {
  if (valor == null) return valor;
  if (chavePai && SENSITIVE_KEY_RE.test(chavePai)) return "[REDACTED]";
  if (typeof valor === "string") {
    let s = valor;
    // tokens em query string de URLs assinadas
    s = s.replace(/([?&](?:token|apikey|api_key|key|signature|sig|access_token)=)[^&\s"']+/gi, "$1[REDACTED]");
    // bearer tokens / JWTs
    s = s.replace(/Bearer\s+[A-Za-z0-9._\-]+/g, "Bearer [REDACTED]");
    s = s.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g, "[REDACTED_JWT]");
    // chave criptográfica no formato aes-gcm
    s = s.replace(/aes-gcm:[A-Za-z0-9+/=:_-]+/gi, "[REDACTED]");
    return s;
  }
  if (Array.isArray(valor)) return valor.map((v) => sanitizarValor(v, null));
  if (typeof valor === "object") {
    const out = {};
    for (const [k, v] of Object.entries(valor)) out[k] = sanitizarValor(v, k);
    return out;
  }
  return valor;
}

function parseArgs(argv) {
  const args = { outDir: null };
  for (const a of argv.slice(2)) {
    if (a.startsWith("--out-dir=")) args.outDir = a.slice("--out-dir=".length);
    if (a === "--help" || a === "-h") {
      console.log("Uso: node scripts/backup_financeiro_pre_2027.cjs [--out-dir=backups/pasta]");
      process.exit(0);
    }
  }
  return args;
}

function timestampFolder() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function centavos(v) {
  const n = typeof v === "string" ? parseFloat(v) : Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

(async () => {
  const args = parseArgs(process.argv);
  const env = loadEnv();
  if (!env.DATABASE_URL) {
    console.error("ERRO: DATABASE_URL ausente no .env");
    process.exit(1);
  }
  const outDir = path.resolve(process.cwd(), args.outDir || path.join("backups", `financeiro_pre_2027_${timestampFolder()}`));

  // Garante que o diretório de backup está ignorado pelo Git.
  const gitignorePath = path.join(process.cwd(), ".gitignore");
  const gitignoreTxt = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, "utf8") : "";
  const relOut = path.relative(process.cwd(), outDir).replace(/\\/g, "/");
  const ignorado = /^\s*backups\/?\s*$/m.test(gitignoreTxt) || gitignoreTxt.includes("backups/");
  if (!ignorado) {
    console.error("ERRO: pasta de backup não está coberta pelo .gitignore (adicione 'backups/'). Abortando.");
    process.exit(1);
  }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, ".gitignore"), "*\n");

  const client = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");

    const { rows: existentesRows } = await client.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema='public'"
    );
    const existentes = new Set(existentesRows.map((r) => r.table_name));

    const manifest = {
      schema_version: 1,
      generated_at: new Date().toISOString(),
      database_host: (() => {
        try { return new URL(env.DATABASE_URL).hostname; } catch { return "unknown"; }
      })(),
      output_dir: relOut,
      gitignored: true,
      tables: {},
    };

    for (const tabela of TABLES) {
      if (!existentes.has(tabela)) {
        manifest.tables[tabela] = { skipped: true, reason: "tabela_inexistente" };
        continue;
      }
      const { rows } = await client.query(`SELECT * FROM public."${tabela}"`);
      const sanitized = rows.map((r) => sanitizarValor(r, null));
      const json = JSON.stringify(sanitized, null, 2);
      const file = `${tabela}.json`;
      const filePath = path.join(outDir, file);
      fs.writeFileSync(filePath, json, "utf8");
      const sha256 = crypto.createHash("sha256").update(json, "utf8").digest("hex");

      // Somas em centavos de colunas numéricas (monetárias ou não).
      const { rows: numCols } = await client.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema='public' AND table_name=$1 AND data_type IN ('numeric','integer','bigint','double precision','real')
          ORDER BY ordinal_position`,
        [tabela]
      );
      const sums = {};
      if (numCols.length > 0) {
        const expressoes = numCols.map((c) => `COALESCE(SUM("${c.column_name}")::numeric, 0) AS "${c.column_name}"`).join(", ");
        const { rows: somaRows } = await client.query(`SELECT ${expressoes} FROM public."${tabela}"`);
        const r = somaRows[0] || {};
        for (const c of numCols) sums[c.column_name] = centavos(r[c.column_name]);
      }
      manifest.tables[tabela] = {
        file,
        rows: sanitized.length,
        bytes: Buffer.byteLength(json, "utf8"),
        sha256,
        sums_centavos: sums,
      };
    }

    // Sequências e referência de contas (não são dados sensíveis).
    const { rows: seqs } = await client.query(
      "SELECT sequencename, start_value, last_value, increment_by FROM pg_sequences WHERE schemaname='public' AND sequencename LIKE 'seq_fatura_%' ORDER BY sequencename"
    );
    manifest.fatura_sequences = seqs;
    manifest.contas_financeiras_count = (await client.query("SELECT count(*)::int AS c FROM contas_financeiras")).rows[0].c;

    fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");

    await client.query("ROLLBACK");

    const resumoLinhas = Object.entries(manifest.tables)
      .filter(([, v]) => !v.skipped)
      .map(([t, v]) => `${t}: ${v.rows} linhas (${v.bytes} bytes)`);
    console.log("BACKUP FINANCEIRO CONCLUÍDO (SOMENTE LEITURA)");
    console.log(`Pasta: ${outDir}`);
    console.log(`Manifesto: ${path.join(outDir, "manifest.json")}`);
    console.log("Gitignored: SIM (backups/)");
    console.log(resumoLinhas.join("\n"));
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("ERRO no backup:", e.message);
    process.exitCode = 1;
  } finally {
    await client.end();
  }
})();
