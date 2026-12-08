// ============================================================
// PROMPT A — Libera 100% a conta PRESTADOR TESTE APP
// (teste@conexao.com / CPF 99988877766) para qualquer teste.
//
// Executa em produção:
//   1) prestador ativo/aprovado/liberado_app + modalidades e categorias
//   2) 17 itens de homologação concluídos (validade 2027-12-31)
//   3) veículos HML001 (moto), HML002 (fiorino), HML003 (VUC)
//   4) modelo de checklist ativo com itens nas etapas exigidas
//
// Uso:
//   node scripts/_liberar_prestador_teste_app.cjs            (aplica/COMMIT)
//   node scripts/_liberar_prestador_teste_app.cjs --check    (somente leitura)
// ============================================================
const fs = require("node:fs");
const path = require("node:path");
const pg = require("pg");

const CHECK_ONLY = process.argv.includes("--check");
const CPF = "99988877766";
const EMAIL = "teste@conexao.com";
const MODELO_NOME = "Modelo Operacional Padrão — Prestador Teste App";

const MODALIDADES = ["os_avulsa", "programacao_dedicada", "roteiro_ecommerce"];
const CATEGORIAS = ["moto", "fiorino", "van", "vuc", "hr"];

// Baseline oficial de homologação (17 itens em 4 grupos).
const CHECKLIST_HOMOLOGACAO_17 = [
  { categoria: "identificacao", codigo_item: "ident_cadastro_completo", titulo: "Cadastro pessoal completo" },
  { categoria: "identificacao", codigo_item: "ident_cpf_cnpj_validado", titulo: "CPF ou CNPJ validado" },
  { categoria: "identificacao", codigo_item: "ident_telefone_emergencia", titulo: "Telefone e contato de emergência" },
  { categoria: "identificacao", codigo_item: "ident_endereco_atualizado", titulo: "Endereço atualizado" },
  { categoria: "documentacao", codigo_item: "doc_cnh_valida", titulo: "CNH válida e categoria compatível" },
  { categoria: "documentacao", codigo_item: "doc_crlv", titulo: "CRLV do veículo" },
  { categoria: "documentacao", codigo_item: "doc_exigida_cliente", titulo: "Documentação exigida pelo cliente" },
  { categoria: "documentacao", codigo_item: "doc_contrato_assinado", titulo: "Contrato ou termo de prestação assinado" },
  { categoria: "veiculo", codigo_item: "veic_fotos_externas", titulo: "Fotos externas do veículo" },
  { categoria: "veiculo", codigo_item: "veic_fotos_internas", titulo: "Fotos internas do compartimento de carga" },
  { categoria: "veiculo", codigo_item: "veic_placa_modelo", titulo: "Placa e modelo conferidos" },
  { categoria: "veiculo", codigo_item: "veic_capacidade", titulo: "Capacidade de carga compatível" },
  { categoria: "veiculo", codigo_item: "veic_inspecao", titulo: "Inspeção de conservação" },
  { categoria: "integracao", codigo_item: "int_treinamento", titulo: "Treinamento operacional concluído" },
  { categoria: "integracao", codigo_item: "int_orientacoes", titulo: "Orientações do cliente recebidas" },
  { categoria: "integracao", codigo_item: "int_seguranca", titulo: "Regras de segurança apresentadas" },
  { categoria: "integracao", codigo_item: "int_app", titulo: "Acesso ao aplicativo liberado" },
];

const VEICULOS = [
  { placa: "HML001", tipo_veiculo: "moto", capacidade_kg: 20, capacidade_m3: 0.09, principal: true, marca: "Honda", modelo: "CG 160" },
  { placa: "HML002", tipo_veiculo: "fiorino", capacidade_kg: 600, capacidade_m3: 3, principal: false, marca: "Fiat", modelo: "Fiorino" },
  { placa: "HML003", tipo_veiculo: "vuc", capacidade_kg: 1800, capacidade_m3: 15, principal: false, marca: "Mercedes", modelo: "Sprinter VUC" },
];

const ITENS_MODELO = [
  { etapa: "chegada", titulo: "Check-in na unidade", descricao: "Confirmar chegada na unidade/ponto de carregamento.", rigor: "obrigatorio", exige_foto: false, ordem: 1 },
  { etapa: "veiculo", titulo: "Conferência do veículo", descricao: "Fotos e condições do veículo antes da operação.", rigor: "obrigatorio", exige_foto: true, ordem: 2 },
  { etapa: "carregamento", titulo: "Conferência do carregamento", descricao: "Conferir volumes e registrar foto do carregamento.", rigor: "obrigatorio", exige_foto: true, ordem: 3 },
  { etapa: "retorno", titulo: "Conferência do retorno", descricao: "Conferir retorno/devoluções, quando aplicável.", rigor: "condicional", exige_foto: false, ordem: 4 },
  { etapa: "encerramento", titulo: "Encerramento e baixa", descricao: "Finalizar a rotina e registrar as evidências finais.", rigor: "obrigatorio", exige_foto: true, ordem: 5 },
];

function carregarDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const env = path.resolve(__dirname, "..", ".env");
  if (!fs.existsSync(env)) return null;
  const linha = fs
    .readFileSync(env, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("DATABASE_URL="));
  if (!linha) return null;
  return linha.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
}

const checks = [];
const ok = (rotulo, detalhe = "") => {
  checks.push(true);
  console.log(`  OK  ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};
const fail = (rotulo, detalhe = "") => {
  checks.push(false);
  console.log(`FAIL  ${rotulo}${detalhe ? ` - ${detalhe}` : ""}`);
};

async function localizarPrestador(client) {
  const r = await client.query(
    `SELECT id, nome_completo, email, cpf_cnpj, status, status_aprovacao, liberado_app, tipo_parceiro
       FROM public.prestadores
      WHERE cpf_cnpj = $1 OR email = $2
      ORDER BY (cpf_cnpj = $1) DESC NULLS LAST
      LIMIT 1`,
    [CPF, EMAIL],
  );
  return r.rows[0] || null;
}

async function aplicar(client, prestadorId) {
  // 1) Colunas de modalidade/categoria (idempotente).
  const cols = [...MODALIDADES, ...CATEGORIAS];
  for (const col of cols) {
    await client.query(`ALTER TABLE public.prestadores ADD COLUMN IF NOT EXISTS ${col} boolean NOT NULL DEFAULT false`);
  }

  // 2) Prestador liberado.
  const setsModalidades = MODALIDADES.map((c) => `${c} = true`).join(", ");
  const setsCategorias = CATEGORIAS.map((c) => `${c} = true`).join(", ");
  await client.query(
    `UPDATE public.prestadores SET
        status = 'ativo',
        status_aprovacao = 'aprovado',
        liberado_app = true,
        tipo_parceiro = 'agregado',
        status_operacional = 'disponivel',
        aceita_dedicada = true,
        aceita_dedicado = true,
        aceita_urbana = true,
        aceita_urbano = true,
        aceita_esporadica = true,
        aceita_refrigerada = true,
        aceita_refrigerado = true,
        aceita_viagem = true,
        disponibilidade_padrao = 'total',
        turnos_preferenciais = 'todos',
        ${setsModalidades},
        ${setsCategorias},
        metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
          'liberado_app', true,
          'disponivel_app', true,
          'status_operacional_app', 'disponivel',
          'status_aprovacao', 'aprovado',
          'tipo_parceiro', 'agregado',
          'liberado_para_testes', true,
          'liberado_em', now(),
          'modalidades', jsonb_build_object('os_avulsa', true, 'programacao_dedicada', true, 'roteiro_ecommerce', true),
          'categorias_veiculo', jsonb_build_object('moto', true, 'fiorino', true, 'van', true, 'vuc', true, 'hr', true)
        ),
        updated_at = now()
      WHERE id = $1`,
    [prestadorId],
  );

  // 3) 17 itens de homologação concluídos.
  for (const item of CHECKLIST_HOMOLOGACAO_17) {
    await client.query(
      `INSERT INTO public.prestador_homologacao_itens
         (prestador_id, categoria, codigo_item, titulo, concluido, data_validade, conferido_por, conferido_em, updated_at)
       VALUES ($1, $2, $3, $4, true, DATE '2027-12-31', 'Homologação Técnica TMS', now(), now())
       ON CONFLICT (prestador_id, codigo_item) DO UPDATE SET
         categoria = EXCLUDED.categoria,
         titulo = EXCLUDED.titulo,
         concluido = true,
         data_validade = DATE '2027-12-31',
         conferido_por = 'Homologação Técnica TMS',
         conferido_em = now(),
         updated_at = now()`,
      [prestadorId, item.categoria, item.codigo_item, item.titulo],
    );
  }

  // 4) Veículos adicionais (HML001/HML002/HML003).
  for (const v of VEICULOS) {
    const existe = await client.query(
      `SELECT id FROM public.veiculos WHERE placa = $1 ORDER BY created_at NULLS LAST LIMIT 1`,
      [v.placa],
    );
    if (existe.rowCount > 0) {
      await client.query(
        `UPDATE public.veiculos SET
           prestador_vinculado = $2,
           tipo_veiculo = $3,
           tipo = $3,
           status = 'Ativo',
           capacidade_kg = $4,
           capacidade_m3 = $5,
           principal = $6,
           marca = coalesce(marca, $7),
           modelo = coalesce(modelo, $8),
           updated_at = now()
         WHERE id = $1`,
        [existe.rows[0].id, prestadorId, v.tipo_veiculo, v.capacidade_kg, v.capacidade_m3, v.principal, v.marca, v.modelo],
      );
    } else {
      await client.query(
        `INSERT INTO public.veiculos
           (placa, tipo_veiculo, tipo, status, prestador_vinculado, capacidade_kg, capacidade_m3, principal, marca, modelo)
         VALUES ($1, $2, $2, 'Ativo', $3, $4, $5, $6, $7, $8)`,
        [v.placa, v.tipo_veiculo, prestadorId, v.capacidade_kg, v.capacidade_m3, v.principal, v.marca, v.modelo],
      );
    }
  }
  // Apenas HML001 como principal.
  await client.query(
    `UPDATE public.veiculos SET principal = (placa = 'HML001') WHERE prestador_vinculado = $1 AND placa IN ('HML001','HML002','HML003')`,
    [prestadorId],
  );

  // 5) Modelo de checklist ativo com as etapas exigidas.
  const modeloExistente = await client.query(
    `SELECT id FROM public.checklist_modelos WHERE nome = $1 LIMIT 1`,
    [MODELO_NOME],
  );
  let modeloId;
  if (modeloExistente.rowCount > 0) {
    modeloId = modeloExistente.rows[0].id;
    await client.query(
      `UPDATE public.checklist_modelos SET ativo = true, updated_at = now() WHERE id = $1`,
      [modeloId],
    );
  } else {
    const novo = await client.query(
      `INSERT INTO public.checklist_modelos (nome, cliente_id, unidade, tipo_veiculo, versao, ativo, regras_cliente)
       VALUES ($1, NULL, NULL, NULL, 1, true, '{}'::jsonb)
       RETURNING id`,
      [MODELO_NOME],
    );
    modeloId = novo.rows[0].id;
  }
  await client.query(`DELETE FROM public.checklist_modelo_itens WHERE modelo_id = $1`, [modeloId]);
  for (const it of ITENS_MODELO) {
    await client.query(
      `INSERT INTO public.checklist_modelo_itens
         (modelo_id, etapa, titulo, descricao, rigor, exige_foto, ordem)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [modeloId, it.etapa, it.titulo, it.descricao, it.rigor, it.exige_foto, it.ordem],
    );
  }

  return modeloId;
}

async function verificar(client, prestadorId) {
  const p = await client.query(
    `SELECT status, status_aprovacao, liberado_app, tipo_parceiro,
            os_avulsa, programacao_dedicada, roteiro_ecommerce,
            moto, fiorino, van, vuc, hr
       FROM public.prestadores WHERE id = $1`,
    [prestadorId],
  );
  const row = p.rows[0] || {};
  if (row.status === "ativo") ok("prestador status=ativo"); else fail("prestador status", row.status);
  if (row.status_aprovacao === "aprovado") ok("status_aprovacao=aprovado"); else fail("status_aprovacao", row.status_aprovacao);
  if (row.liberado_app === true) ok("liberado_app=true"); else fail("liberado_app", String(row.liberado_app));
  if (row.tipo_parceiro === "agregado") ok("tipo_parceiro=agregado"); else fail("tipo_parceiro", row.tipo_parceiro);
  for (const c of [...MODALIDADES, ...CATEGORIAS]) {
    if (row[c] === true) ok(`flag ${c}=true`); else fail(`flag ${c}`, String(row[c]));
  }

  const h = await client.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE concluido)::int AS concluidos
       FROM public.prestador_homologacao_itens WHERE prestador_id = $1`,
    [prestadorId],
  );
  const { total, concluidos } = h.rows[0];
  if (total >= 17 && concluidos >= 17) ok("homologação 17/17", `${concluidos}/${total}`);
  else fail("homologação", `${concluidos}/${total}`);

  const v = await client.query(
    `SELECT placa, tipo_veiculo, status FROM public.veiculos
      WHERE prestador_vinculado = $1 AND placa IN ('HML001','HML002','HML003')
      ORDER BY placa`,
    [prestadorId],
  );
  const placas = v.rows.map((r) => r.placa);
  for (const alvo of ["HML001", "HML002", "HML003"]) {
    if (placas.includes(alvo)) ok(`veículo ${alvo}`); else fail(`veículo ${alvo}`, "ausente");
  }
  console.log("     veículos:", JSON.stringify(v.rows));

  const m = await client.query(
    `SELECT m.id, m.nome, m.ativo, count(i.id)::int AS itens,
            array_agg(i.etapa ORDER BY i.ordem)::text[] AS etapas
       FROM public.checklist_modelos m
       LEFT JOIN public.checklist_modelo_itens i ON i.modelo_id = m.id
      WHERE m.nome = $1
      GROUP BY m.id, m.nome, m.ativo`,
    [MODELO_NOME],
  );
  if (m.rowCount === 0) {
    fail("modelo de checklist", "não encontrado");
  } else {
    const mo = m.rows[0];
    const etapas = mo.etapas || [];
    const exigidas = ["chegada", "veiculo", "carregamento", "retorno", "encerramento"];
    const faltando = exigidas.filter((e) => !etapas.includes(e));
    if (mo.ativo === true && faltando.length === 0) ok("modelo de checklist ativo", `${mo.itens} itens · ${etapas.join(",")}`);
    else fail("modelo de checklist", `ativo=${mo.ativo} faltando=${faltando.join(",")}`);
  }
}

(async () => {
  const client = new pg.Client({ connectionString: carregarDatabaseUrl(), ssl: { rejectUnauthorized: false } });
  await client.connect();
  let sucesso = false;
  try {
    console.log(CHECK_ONLY ? "MODO CHECK (read-only)" : "MODO APPLY (COMMIT)");
    const prestador = await localizarPrestador(client);
    if (!prestador) {
      console.error(`Prestador não encontrado (CPF ${CPF} / ${EMAIL}).`);
      process.exit(1);
    }
    console.log(`Prestador: ${prestador.nome_completo} · ${prestador.cpf_cnpj} · ${prestador.id}`);

    if (!CHECK_ONLY) {
      await client.query("BEGIN");
      await aplicar(client, prestador.id);
      await client.query("COMMIT");
      console.log("COMMIT efetuado.");
    }

    console.log("-- verificação --");
    await verificar(client, prestador.id);
    sucesso = checks.every(Boolean) && checks.length > 0;
  } catch (e) {
    try { await client.query("ROLLBACK"); } catch {}
    console.error("ERRO:", e.message);
    sucesso = false;
  } finally {
    await client.end();
  }
  console.log(sucesso ? "\nRESULTADO: PASS" : "\nRESULTADO: FAIL");
  process.exit(sucesso ? 0 : 1);
})();
