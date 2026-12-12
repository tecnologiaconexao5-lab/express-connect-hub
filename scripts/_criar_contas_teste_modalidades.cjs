/**
 * PROMPT 4 — Cria/atualiza 3 contas de teste separadas por veículo/modalidade.
 *
 * Idempotente: pode ser reexecutado. Cria/atualiza:
 *   - auth.users + auth.identities (via Admin API)
 *   - public.prestadores (vínculo, modalidades e permissões do App)
 *   - public.veiculos (veículo principal)
 *   - public.prestador_homologacao_itens (17/17 aprovados)
 *   - public.alocacoes_escala (escala dedicada do Fiorino)
 *
 * Uso:
 *   node scripts/_criar_contas_teste_modalidades.cjs
 */
const path = require("node:path");
require("dotenv").config({ quiet: true, path: path.resolve(process.cwd(), ".env") });
const { Client } = require("pg");

const URL_BASE = String(process.env.VITE_SUPABASE_URL || "").replace(/\/+$/, "");
const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || "";
const REF_EXIGIDO = "uwrvzsjtpgaifkktpepn";
const TENANT_ID = "00000000-0000-0000-0000-000000000001";
const SENHA_TESTE = "Teste@2026";

const ref = (URL_BASE.match(/https:\/\/([^.]+)\.supabase\.co/) || [])[1];

const CHECKLIST_17 = [
  ["identificacao", "ident_cadastro_completo", "Cadastro pessoal completo"],
  ["identificacao", "ident_cpf_cnpj_validado", "CPF ou CNPJ validado"],
  ["identificacao", "ident_telefone_emergencia", "Telefone e contato de emergência"],
  ["identificacao", "ident_endereco_atualizado", "Endereço atualizado"],
  ["documentacao", "doc_cnh_valida", "CNH válida e categoria compatível"],
  ["documentacao", "doc_crlv", "CRLV do veículo"],
  ["documentacao", "doc_exigida_cliente", "Documentação exigida pelo cliente"],
  ["documentacao", "doc_contrato_assinado", "Contrato ou termo de prestação assinado"],
  ["veiculo", "veic_fotos_externas", "Fotos externas do veículo"],
  ["veiculo", "veic_fotos_internas", "Fotos internas do compartimento de carga"],
  ["veiculo", "veic_placa_modelo", "Placa e modelo conferidos"],
  ["veiculo", "veic_capacidade", "Capacidade de carga compatível"],
  ["veiculo", "veic_inspecao", "Inspeção de conservação"],
  ["integracao", "int_treinamento", "Treinamento operacional concluído"],
  ["integracao", "int_orientacoes", "Orientações do cliente recebidas"],
  ["integracao", "int_seguranca", "Regras de segurança apresentadas"],
  ["integracao", "int_app", "Acesso ao aplicativo liberado"],
];

const CONTAS = [
  {
    email: "teste.moto@conexao.com",
    nome: "TESTE MOTO (OS AVULSA)",
    cpf: "11111111111",
    telefone: "11999990001",
    placa: "MOT-2026",
    tipoVeiculo: "moto",
    marca: "Honda",
    modelo: "CG 160",
    capacidadeKg: null,
    capacidadeM3: null,
    modalidades: { osAvulsa: true, programacaoDedicada: false, roteiroEcommerce: false },
    aceita: { esporadica: true },
  },
  {
    email: "teste.fiorino@conexao.com",
    nome: "TESTE FIORINO (DEDICADA)",
    cpf: "22222222222",
    telefone: "11999990002",
    placa: "FIO-2026",
    tipoVeiculo: "fiorino",
    marca: "Fiat",
    modelo: "Fiorino",
    capacidadeKg: 600,
    capacidadeM3: 3,
    modalidades: { osAvulsa: false, programacaoDedicada: true, roteiroEcommerce: false },
    aceita: { dedicada: true },
    criarEscalaDedicada: true,
  },
  {
    email: "teste.ecommerce@conexao.com",
    nome: "TESTE FIORINO (E-COMMERCE)",
    cpf: "33333333333",
    telefone: "11999990003",
    placa: "ECO-2026",
    tipoVeiculo: "fiorino",
    marca: "Fiat",
    modelo: "Fiorino",
    capacidadeKg: 600,
    capacidadeM3: 3,
    modalidades: { osAvulsa: false, programacaoDedicada: false, roteiroEcommerce: true },
    aceita: { urbana: true },
  },
];

function abortar(msg) {
  console.error(`ABORT: ${msg}`);
  process.exit(1);
}

async function garantirAuth(client, conta) {
  const userMetadata = {
    email: conta.email,
    nome_completo: conta.nome,
    full_name: conta.nome,
    nome: conta.nome,
    origem: "app_prestador",
    tipo_usuario: "prestador",
    email_verified: true,
    phone_verified: false,
    status_inicial: "aprovado",
    teste_modalidade: true,
  };
  const hashSenha = "extensions.crypt($2, extensions.gen_salt('bf'))";

  const existente = await client.query(
    "select id from auth.users where lower(email) = lower($1) limit 1",
    [conta.email],
  );
  let userId = existente.rows[0] ? String(existente.rows[0].id) : null;

  if (userId) {
    await client.query(
      `update auth.users set
         email = $1,
         encrypted_password = ${hashSenha},
         email_confirmed_at = now(),
         confirmation_token = '',
         recovery_token = '',
         email_change = '',
         email_change_token_new = '',
         raw_user_meta_data = $3::jsonb,
         updated_at = now()
       where id = $4`,
      [conta.email, SENHA_TESTE, JSON.stringify(userMetadata), userId],
    );
  } else {
    const criado = await client.query(
      `insert into auth.users (
         id, instance_id, aud, role, email, encrypted_password,
         email_confirmed_at, confirmation_token, recovery_token,
         email_change, email_change_token_new,
         raw_app_meta_data, raw_user_meta_data,
         created_at, updated_at
       ) values (
         gen_random_uuid(), '00000000-0000-0000-0000-000000000000',
         'authenticated', 'authenticated', $1,
         ${hashSenha},
         now(), '', '', '', '',
         '{"provider":"email","providers":["email"]}'::jsonb,
         $3::jsonb, now(), now()
       ) returning id`,
      [conta.email, SENHA_TESTE, JSON.stringify(userMetadata)],
    );
    userId = String(criado.rows[0].id);
  }

  // Garante identity e-mail.
  const identity = await client.query(
    "select 1 from auth.identities where user_id = $1 and provider = 'email' limit 1",
    [userId],
  );
  if (identity.rows.length === 0) {
    // auth.identities.email é GENERATED — não pode ser inserido diretamente.
    await client.query(
      `insert into auth.identities
         (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
       values ($1, $2, $3::jsonb, 'email', now(), now(), now())`,
      [userId, userId, JSON.stringify({ sub: userId, email: conta.email, email_verified: true })],
    );
  }

  return userId;
}

async function upsertPrestador(client, conta, userId) {
  const existente = await client.query(
    `select id from public.prestadores
      where auth_user_id = $1 or lower(email) = lower($2)
      order by (auth_user_id = $1) desc
      limit 1`,
    [userId, conta.email],
  );

  const metadata = {
    permissoes_app: {
      podeVerOS: true,
      podeAceitarServico: true,
      podeVerValores: true,
      podeVerHistorico: true,
      podeEnviarDocumentos: true,
      podeAtualizarCadastro: true,
      podeReceberNotificacoes: true,
    },
    teste_modalidade: true,
    modalidades_app: conta.modalidades,
  };

  const valores = [
    conta.nome, // nome_completo
    conta.email, // email
    conta.telefone, // telefone
    conta.cpf, // cpf_cnpj
    "ativo",
    "aprovado",
    true,
    userId,
    "app_prestador",
    "app_motorista",
    conta.tipoVeiculo,
    conta.placa,
    conta.modalidades.osAvulsa,
    conta.modalidades.programacaoDedicada,
    conta.modalidades.roteiroEcommerce,
    Boolean(conta.aceita.esporadica),
    Boolean(conta.aceita.dedicada),
    Boolean(conta.aceita.urbana),
    JSON.stringify(metadata),
  ];

  let prestadorId;
  if (existente.rows[0]) {
    prestadorId = String(existente.rows[0].id);
    await client.query(
      `update public.prestadores set
         nome_completo = $1, email = $2, telefone = $3, cpf_cnpj = $4,
         status = $5, status_aprovacao = $6, liberado_app = $7, auth_user_id = $8,
         origem = $9, origem_cadastro = $10, categoria_veiculo = $11, placa = $12,
         os_avulsa = $13, programacao_dedicada = $14, roteiro_ecommerce = $15,
         aceita_esporadica = $16, aceita_dedicada = $17, aceita_urbana = $18,
         metadata = coalesce(metadata, '{}'::jsonb) || $19::jsonb,
         data_aprovacao = current_date, updated_at = now()
       where id = $20`,
      [...valores, prestadorId],
    );
  } else {
    const criado = await client.query(
      `insert into public.prestadores (
         nome_completo, email, telefone, cpf_cnpj, status, status_aprovacao,
         liberado_app, auth_user_id, origem, origem_cadastro, categoria_veiculo,
         placa, os_avulsa, programacao_dedicada, roteiro_ecommerce,
         aceita_esporadica, aceita_dedicada, aceita_urbana, metadata,
         data_cadastro, data_aprovacao, created_at, updated_at
       ) values (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,
         current_date, current_date, now(), now()
       ) returning id`,
      valores,
    );
    prestadorId = String(criado.rows[0].id);
  }

  return prestadorId;
}

async function upsertVeiculo(client, conta, prestadorId) {
  await client.query(
    "delete from public.veiculos where prestador_vinculado = $1 and placa = $2",
    [prestadorId, conta.placa],
  );
  await client.query(
    `insert into public.veiculos (
       tipo, tipo_veiculo, placa, marca, modelo, ano, ano_fabricacao,
       capacidade_kg, capacidade_m3, principal, status, prestador_vinculado,
       created_at, updated_at
     ) values (
       $1,$1,$2,$3,$4,2026,2026,$5,$6,true,'ativo',$7,now(),now()
     )`,
    [
      conta.tipoVeiculo,
      conta.placa,
      conta.marca,
      conta.modelo,
      conta.capacidadeKg,
      conta.capacidadeM3,
      prestadorId,
    ],
  );
}

async function aprovarHomologacao(client, prestadorId) {
  for (const [categoria, codigo, titulo] of CHECKLIST_17) {
    await client.query(
      `insert into public.prestador_homologacao_itens
         (prestador_id, categoria, codigo_item, titulo, concluido, conferido_por, conferido_em, tenant_id, created_at, updated_at)
       values ($1,$2,$3,$4,true,'seed_teste_modalidades',now(),$5,now(),now())
       on conflict (prestador_id, codigo_item) do update set
         categoria = excluded.categoria,
         titulo = excluded.titulo,
         concluido = true,
         conferido_por = excluded.conferido_por,
         conferido_em = now(),
         updated_at = now()`,
      [prestadorId, categoria, codigo, titulo, TENANT_ID],
    );
  }
}

async function criarEscalaDedicada(client, conta, prestadorId) {
  await client.query(
    `delete from public.alocacoes_escala
      where prestador_id = $1
        and metadata ->> 'seed_teste_modalidades' = 'true'`,
    [prestadorId],
  );

  const baseMeta = JSON.stringify({
    seed_teste_modalidades: true,
    turno: "integral",
    tipo_operacao: "escala",
    statusOperacional: "planejado",
    precisa_aceite_app: true,
    horarioInicio: "08:00",
    horarioFim: "18:00",
    cliente_nome: "CLIENTE DEDICADO TESTE",
    origem_cidade: "São Paulo",
    origem_bairro: "Base",
    destino_cidade: "São Paulo",
    destino_bairro: "Cliente Dedicado",
  });

  for (const offset of [0, 1]) {
    await client.query(
      `insert into public.alocacoes_escala (
         prestador_id, data_escala, turno, tipo_veiculo, placa, status,
         origem, destino, rota, valor_frete, valor_repasse, valor_tipo, valor_fixo,
         observacoes, metadata, tenant_id, created_at, updated_at
       ) values (
         $1, current_date + $2::int, 'integral', $3, $4, 'planejada',
         'Base - São Paulo/SP', 'Cliente Dedicado - São Paulo/SP',
         'Base São Paulo ➜ Cliente Dedicado', 450, 350, 'fixo', 350,
         'Escala dedicada de teste (Programação Operacional)', $5::jsonb, $6, now(), now()
       )`,
      [prestadorId, offset, conta.tipoVeiculo, conta.placa, baseMeta, TENANT_ID],
    );
  }
}

async function validarLogin(conta) {
  const res = await fetch(`${URL_BASE}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: JSON.stringify({ email: conta.email, password: SENHA_TESTE }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || !json.access_token) {
    throw new Error(`login ${conta.email} falhou (HTTP ${res.status})`);
  }
  return {
    email: json.user && json.user.email ? json.user.email : conta.email,
    userId: json.user && json.user.id ? json.user.id : null,
    expiraEm: json.expires_at || null,
  };
}

(async () => {
  if (!URL_BASE || !ANON_KEY || !process.env.DATABASE_URL) {
    abortar("VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY e DATABASE_URL são obrigatórios.");
  }
  if (ref !== REF_EXIGIDO) {
    abortar(`project ref esperado ${REF_EXIGIDO}, encontrado '${ref || "?"}'.`);
  }

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();
  console.log(`[0] Projeto OK: ${ref}`);

  const resultados = [];
  try {
    await client.query("BEGIN");
    for (const conta of CONTAS) {
      console.log(`\n=== ${conta.email} ===`);
      const userId = await garantirAuth(client, conta);
      const prestadorId = await upsertPrestador(client, conta, userId);
      await upsertVeiculo(client, conta, prestadorId);
      await aprovarHomologacao(client, prestadorId);
      if (conta.criarEscalaDedicada) {
        await criarEscalaDedicada(client, conta, prestadorId);
      }
      const homolog = await client.query(
        "select count(*)::int total, count(*) filter (where concluido)::int concluidos from public.prestador_homologacao_itens where prestador_id = $1",
        [prestadorId],
      );
      const flags = await client.query(
        "select os_avulsa, programacao_dedicada, roteiro_ecommerce, status, liberado_app, categoria_veiculo, placa from public.prestadores where id = $1",
        [prestadorId],
      );
      console.log(
        `  auth=${userId} prestador=${prestadorId} homolog=${homolog.rows[0].concluidos}/${homolog.rows[0].total}`,
      );
      console.log("  flags:", flags.rows[0]);
      resultados.push({ conta, userId, prestadorId, homolog: homolog.rows[0] });
    }
    await client.query("COMMIT");
    console.log("\n[1] COMMIT efetuado.");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("\n❌ Erro:", error.message);
    await client.end();
    process.exit(1);
  }

  console.log("\n[2] Validando login REST das 3 contas...");
  let falhas = 0;
  for (const r of resultados) {
    try {
      const login = await validarLogin(r.conta);
      console.log(`  ✅ ${r.conta.email} → user ${login.userId} (expira ${login.expiraEm})`);
    } catch (error) {
      falhas += 1;
      console.error(`  ❌ ${r.conta.email}: ${error.message}`);
    }
  }

  await client.end();
  console.log(`\n[3] Contas processadas: ${resultados.length} | falhas de login: ${falhas}`);
  process.exit(falhas > 0 ? 1 : 0);
})();
