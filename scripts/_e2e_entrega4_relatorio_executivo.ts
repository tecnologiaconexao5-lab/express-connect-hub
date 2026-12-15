/* eslint-disable @typescript-eslint/no-explicit-any */
import "dotenv/config";
import crypto from "node:crypto";
import { Client } from "pg";
import { supabase, supabaseUrl, supabaseAnonKey } from "../src/lib/supabase";
import { fromPrestadorRow } from "../src/lib/dbMappers";
import {
  caminhoPertenceAoPrestador,
  referenciaEstavelDocumento,
} from "../src/services/documentos/documentoStorageService";
import {
  buscarRelatorioExecutivoOperacao,
  formatarHoraOperacao,
} from "../src/services/operacao/programacaoOperacionalService";

const checks: Array<{ nome: string; ok: boolean; detalhe?: string }> = [];
function check(nome: string, ok: boolean, detalhe?: string) {
  checks.push({ nome, ok, detalhe });
  console.log(`${ok ? "PASS" : "FAIL"} — ${nome}${detalhe ? ` :: ${detalhe}` : ""}`);
}

function assert(cond: unknown, nome: string, detalhe?: string): asserts cond {
  check(nome, Boolean(cond), detalhe);
  if (!cond) throw new Error(`Falha no E2E: ${nome}${detalhe ? ` :: ${detalhe}` : ""}`);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL ausente no .env");
  const pg = new Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await pg.connect();

  const testPrestadorId = crypto.randomUUID();
  const testAlocacaoId = crypto.randomUUID();
  const cpf = "9" + Array.from({ length: 10 }, () => Math.floor(Math.random() * 10)).join("");
  const tempEmail = `prestador.e2e.${Date.now()}@conexaoexpress.com.br`;
  const placa = `E2E${Math.floor(1000 + Math.random() * 8999)}`;
  let paradaId = "";
  let tenantId: string | null = null;
  let adminUserId = "";
  let authEmailCriado: string | null = null;
  let storageEvidencia = "driver-evidence/e2e-sem-objeto.jpg";

  try {
    assert(process.env.E2E_LIVE_EMAIL && process.env.E2E_LIVE_PASSWORD, "credenciais E2E_LIVE presentes no .env");
    const login = await supabase.auth.signInWithPassword({
      email: String(process.env.E2E_LIVE_EMAIL),
      password: String(process.env.E2E_LIVE_PASSWORD),
    });
    assert(!login.error && login.data.user && login.data.session, "login TMS real (Supabase Auth)", login.error?.message);
    adminUserId = login.data.user!.id;

    const tenantRes = await pg.query(
      `SELECT tenant_id, papel FROM public.tenant_usuarios WHERE user_id = $1 AND status = 'ativo' LIMIT 1`,
      [adminUserId],
    );
    tenantId = tenantRes.rows[0]?.tenant_id || null;

    const storageRes = await pg.query(
      `SELECT name FROM storage.objects WHERE bucket_id = 'driver-evidence' ORDER BY created_at DESC LIMIT 1`,
    );
    if (storageRes.rows[0]?.name) storageEvidencia = `driver-evidence/${storageRes.rows[0].name}`;

    // (a) Cadastro completo (Prestador + veículo + documentos) no padrão do App.
    const endereco = {
      cep: "01001-000",
      logradouro: "Rua E2E",
      numero: "100",
      bairro: "Centro",
      cidade: "São Paulo",
      uf: "SP",
    };
    const metadata = {
      tipo_veiculo: "Fiorino",
      tipo_parceiro: "autonomo",
      modalidades_app: { osAvulsa: true, programacaoDedicada: true, roteiroEcommerce: false },
      veiculo: { tipo_veiculo: "Fiorino", placa, marca: "Fiat", modelo: "Fiorino", ano: 2025 },
      financeiro: {
        banco: "Banco E2E",
        agencia: "1234",
        conta: "56789",
        digito_conta: "0",
        tipo_conta: "Corrente",
        favorecido: "Prestador E2E",
        documento_favorecido: cpf,
        tipo_chave_pix: "CPF",
        chave_pix: cpf,
      },
    };
    await pg.query(
      `INSERT INTO public.prestadores (
        id, nome_completo, nome_fantasia, cpf_cnpj, rg, rg_ie, data_nascimento,
        telefone, whatsapp, email, rntrc, antt, tipo_parceiro, status, origem, origem_cadastro,
        liberado_app, categoria_veiculo, placa, banco, agencia, conta, digito, tipo_conta,
        favorecido, cpf_cnpj_favorecido, chave_pix, tipo_chave_pix, os_avulsa,
        programacao_dedicada, roteiro_ecommerce, metadata, endereco
      ) VALUES (
        $1, $2, $3, $4, 'RG-E2E-123', 'RG-E2E-123', '1990-05-15',
        '11988887777', '11988887777', 'e2e.prestador@conexaoexpress.com.br',
        'RNTRC-E2E-999', 'ANTT-E2E-999', 'autonomo', 'em_analise', 'app_prestador', 'app_motorista',
        false, 'fiorino', $5, 'Banco E2E', '1234', '56789', '0', 'Corrente',
        'Prestador E2E', $4, $4, 'CPF', true,
        true, false, $6::jsonb, $7::jsonb
      )`,
      [
        testPrestadorId,
        "PRESTADOR E2E ENTREGA 4",
        "PRESTADOR E2E ENTREGA 4",
        cpf,
        placa,
        JSON.stringify(metadata),
        JSON.stringify(endereco),
      ],
    );

    const veiculoRes = await pg.query(
      `INSERT INTO public.veiculos (
        tipo, tipo_veiculo, placa, marca, modelo, ano, ano_fabricacao,
        capacidade_kg, capacidade_m3, tipo_carga, principal, status, prestador_vinculado,
        proprietario_nome, proprietario_documento, antt
      ) VALUES ('fiorino','fiorino',$1,'Fiat','Fiorino',2025,2025,650,3,'seco',true,'ativo',$2,'Prestador E2E',$3,'ANTT-E2E-999')
      RETURNING id`,
      [placa, testPrestadorId, cpf],
    );
    assert(veiculoRes.rows[0]?.id, "veículo principal criado");

    const docTypes: Array<[string, string]> = [
      ["CNH Frente", "cnh"],
      ["CNH Verso", "cnh"],
      ["CRLV", "crlv"],
      ["Foto do Veículo", "outro"],
    ];
    for (const [tipo, tipoDocumento] of docTypes) {
      const slug = tipo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "_");
      const path = `${testPrestadorId}/doc_${testPrestadorId}_${slug}_${Date.now()}.jpg`;
      await pg.query(
        `INSERT INTO public.documentos_prestadores (
          prestador_id, tipo, tipo_documento, url, arquivo_path, status, status_validacao, created_at
        ) VALUES ($1, $2, $3, $4, $4, 'pendente', 'pendente', now())`,
        [testPrestadorId, tipo, tipoDocumento, path],
      );
    }

    const { data: prestadorRow, error: prestadorErr } = await supabase
      .from("prestadores")
      .select("*")
      .eq("id", testPrestadorId)
      .single();
    assert(!prestadorErr && prestadorRow, "prestador aparece na consulta do TMS", prestadorErr?.message);
    const mapped = fromPrestadorRow(prestadorRow as any);
    assert(mapped.cpfCnpj === cpf, "CPF/CNPJ mapeado no TMS");
    assert(mapped.rgIe === "RG-E2E-123", "RG mapeado no TMS", String(mapped.rgIe));
    assert(mapped.dataNascimento === "1990-05-15", "Data de nascimento mapeada");
    assert(mapped.telefone === "11988887777" && mapped.whatsapp === "11988887777", "Telefone e WhatsApp mapeados");
    assert(mapped.rntrc === "RNTRC-E2E-999" && mapped.antt === "ANTT-E2E-999", "RNTRC/ANTT mapeados");
    assert(mapped.banco === "Banco E2E" && mapped.chavePix === cpf, "Dados bancários/PIX mapeados");
    assert(mapped.placa === placa && mapped.categoriaVeiculo === "fiorino", "Veículo/placa/modalidade mapeados");

    const { data: veiculosTms } = await supabase.from("veiculos").select("*").eq("prestador_vinculado", testPrestadorId);
    assert(veiculosTms?.length === 1 && veiculosTms[0].placa === placa, "veículo do App aparece no TMS");

    const { data: docsTms, error: docsErr } = await supabase
      .from("documentos_prestadores")
      .select("*")
      .eq("prestador_id", testPrestadorId);
    assert(!docsErr && docsTms?.length === docTypes.length, "documentos do App aparecem no TMS", docsErr?.message);
    for (const doc of docsTms || []) {
      assert(caminhoPertenceAoPrestador(doc.url, testPrestadorId), `path do documento aceito (${doc.tipo})`);
      assert(referenciaEstavelDocumento(`documentos-prestadores/${doc.url}`) === doc.url, `referência estável canônica (${doc.tipo})`);
    }
    const metaDocs = await pg.query(
      `SELECT tipo, url FROM public.documentos_metadata WHERE modulo_origem='prestadores' AND entidade_id=$1`,
      [testPrestadorId],
    );
    assert(metaDocs.rows.length === docTypes.length, "trigger espelhou documentos em documentos_metadata");
    assert(
      metaDocs.rows.every((d) => String(d.url).startsWith("documentos-prestadores/")),
      "metadados usam bucket canônico documentos-prestadores",
    );

    // (b) Aprovação real via Edge Function → senha numérica de 6 dígitos.
    const session = login.data.session!;
    const edgeResp = await fetch(`${supabaseUrl}/functions/v1/gestao-acesso-prestador`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        acao: "ativar_e_gerar_credenciais",
        prestador_id: testPrestadorId,
        email: tempEmail,
      }),
    });
    const edgeBody = await edgeResp.json().catch(() => ({}));
    assert(edgeResp.ok && edgeBody.ok === true, "Edge de aprovação respondeu ok", JSON.stringify(edgeBody).slice(0, 300));
    assert(/^\d{6}$/.test(String(edgeBody.senhaTemporaria || "")), "senha temporária numérica de 6 dígitos", String(edgeBody.senhaTemporaria));
    assert((edgeBody.email || "").toLowerCase() === tempEmail.toLowerCase(), "e-mail de acesso aplicado");
    authEmailCriado = tempEmail;

    const authCheck = await pg.query(
      `SELECT u.id, u.encrypted_password = extensions.crypt($1, u.encrypted_password) AS senha_ok
         FROM auth.users u WHERE lower(u.email) = lower($2) LIMIT 1`,
      [String(edgeBody.senhaTemporaria), tempEmail],
    );
    assert(authCheck.rows[0]?.senha_ok === true, "senha numérica aplicada no auth.users");

    const { data: aposAprovacao } = await supabase.from("prestadores").select("*").eq("id", testPrestadorId).single();
    const mappedApos = fromPrestadorRow(aposAprovacao as any);
    assert(aposAprovacao?.status === "ativo" && aposAprovacao?.liberado_app === true, "prestador aprovado e liberado no App");
    assert(
      mappedApos.rgIe === "RG-E2E-123" &&
        mappedApos.whatsapp === "11988887777" &&
        mappedApos.rntrc === "RNTRC-E2E-999" &&
        mappedApos.banco === "Banco E2E" &&
        mappedApos.chavePix === cpf,
      "aprovação NÃO sobrescreveu os dados do auto-cadastro",
    );

    // (c) Consolidação em tempo real para o Relatório Executivo.
    await pg.query(
      `INSERT INTO public.alocacoes_escala (
        id, tenant_id, prestador_id, data_escala, status, tipo_veiculo, placa,
        origem, destino, km_realizados, metadata
      ) VALUES ($1,$2,$3,'2026-12-20','em_rota','fiorino',$4,'CD E2E','Cliente E2E',60,$5::jsonb)`,
      [
        testAlocacaoId,
        tenantId,
        testPrestadorId,
        placa,
        JSON.stringify({
          numeroOC: "OC-E2E-004",
          km: { inicial: 100, final: 160, rodados: 60 },
          app_motorista: {
            aceite_em: "2026-12-20T08:00:00",
            cheguei_coleta_em: "2026-12-20T08:10:00",
            carregamento_iniciado_em: "2026-12-20T08:20:00",
            carregamento_finalizado_em: "2026-12-20T08:35:00",
            km_inicial_registrado_em: "2026-12-20T08:36:00",
            saiu_rota_em: "2026-12-20T08:40:00",
            foto_chegada_url: storageEvidencia,
            foto_coleta_url: storageEvidencia,
            etapa_atual: "saiu_em_rota",
          },
          checklist_veiculo: {
            "Pneus / Calibragem": true,
            "Faróis / Setas": true,
            "Documentação (CRLV/CNH)": true,
            "foto_url": storageEvidencia,
            registrado_em: "2026-12-20T08:15:00",
          },
          totals: { cliente: { total: 300 }, prestador: { total: 200 } },
        }),
      ],
    );

    const paradaRes = await pg.query(
      `INSERT INTO public.rota_paradas (
        alocacao_id, sequencia, tipo, destinatario, cliente_nome, endereco, logradouro,
        numero, bairro, cidade, uf, cep, status, recebedor, data_hora, data_entrega,
        pod_url, assinatura_url, fotos, metadata
      ) VALUES ($1,1,'entrega','Cliente E2E','Cliente E2E','Rua E2E, 100, Centro, São Paulo, SP','Rua E2E',
        '100','Centro','São Paulo','SP','01000000','entregue','Recebedor E2E',
        '2026-12-20T12:05:00+00','2026-12-20T12:05:00+00',$2,$2,$3::jsonb,$4::jsonb)
      RETURNING id`,
      [
        testAlocacaoId,
        storageEvidencia,
        JSON.stringify([storageEvidencia]),
        JSON.stringify({ tipo_parada: "entrega", pin_entrega: "1234" }),
      ],
    );
    paradaId = paradaRes.rows[0].id;

    await pg.query(
      `INSERT INTO public.entregas_protocolo (
        alocacao_id, prestador_id, parada_id, nome_recebedor, documento_recebedor,
        observacao, foto_entrega_url, foto_canhoto_url, assinatura_url,
        data_hora_entrega, latitude, longitude, status, receiver_relationship, idempotency_key
      ) VALUES ($1,$2,$3,'Recebedor E2E','12345678900','Entrega E2E concluída',$4,$4,$4,
        '2026-12-20T12:05:00+00',-23.5505,-46.6333,'entregue','Recebedor','e2e-entrega4-' || $5)`,
      [testAlocacaoId, testPrestadorId, paradaId, storageEvidencia, Date.now()],
    );

    const eventos: Array<[string, string, Record<string, unknown>]> = [
      ["operation_accepted", "2026-12-20T11:00:00+00", { etapa: "viagem_aceita", payload: { aceite_em: "2026-12-20T08:00:00" } }],
      ["arrived_pickup", "2026-12-20T11:10:00+00", { etapa: "cheguei_coleta", payload: { cheguei_coleta_em: "2026-12-20T08:10:00" } }],
      ["loading_started", "2026-12-20T11:20:00+00", { etapa: "carregamento_iniciado", payload: { recebido_por: "Expedição" } }],
      ["loading_finished", "2026-12-20T11:35:00+00", { etapa: "carregamento_finalizado", payload: {} }],
      ["route_started", "2026-12-20T11:40:00+00", { etapa: "saiu_em_rota", payload: { saiu_rota_em: "2026-12-20T08:40:00" } }],
      ["operation_finished", "2026-12-20T12:45:00+00", { etapa: "finalizada", payload: {} }],
    ];
    for (const [tipo, criadoEm, payload] of eventos) {
      await pg.query(
        `INSERT INTO public.eventos_oficiais (tenant_id, event_type, entity_type, entity_id, source, payload, created_at)
         VALUES ($1,$2,'alocacao',$3,'app_motorista',$4::jsonb,$5::timestamptz)`,
        [tenantId, tipo, testAlocacaoId, JSON.stringify(payload), criadoEm],
      );
    }

    const dados = await buscarRelatorioExecutivoOperacao({ alocacaoId: testAlocacaoId });
    assert(Boolean(dados.codigoAlocacao), "código ALOC consolidado", String(dados.codigoAlocacao));
    assert(dados.jornada.chegadaReal != null, "Chegada Real preenchida", String(dados.jornada.chegadaReal));
    assert(formatarHoraOperacao(dados.jornada.chegadaReal) === "08:10", "Chegada Real no fuso de SP (08:10)", formatarHoraOperacao(dados.jornada.chegadaReal));
    assert(formatarHoraOperacao(dados.jornada.saidaRota) === "08:40", "Saída para Rota no fuso de SP (08:40)", formatarHoraOperacao(dados.jornada.saidaRota));
    assert(dados.jornada.kmInicial === 100 && dados.jornada.kmFinal === 160 && dados.jornada.kmRodado === 60, "KM Inicial/Final/Rodado consolidados");
    assert(
      dados.checklist.some((item) => /pneus/i.test(item.titulo) && item.concluido && Boolean(item.fotoUrl)),
      "checklist diário do App com status, horário e foto do veículo",
    );
    assert(
      dados.midiasExtras.some((m) => /foto da carga/i.test(m.label) && m.url.startsWith("http")),
      "fotos da carga/baú com URL assinada para lightbox",
    );
    const titulos = dados.timeline.map((t) => t.titulo);
    assert(titulos.includes("Aceite da Operação"), "linha do tempo: Aceite");
    assert(titulos.includes("Chegada no CD"), "linha do tempo: Chegada no CD");
    assert(titulos.includes("Checklist Diário"), "linha do tempo: Checklist Diário");
    assert(titulos.includes("Início da Rota"), "linha do tempo: Início da Rota");
    assert(titulos.some((t) => /baixa|chegada/i.test(t) && /entrega/i.test(t)), "linha do tempo: Chegada/Baixa da parada");
    assert(titulos.includes("Encerramento"), "linha do tempo: Encerramento");
    assert(formatarHoraOperacao(dados.timeline[0]?.dataHora) === "08:00", "linha do tempo cronológica ordenada (08:00)", formatarHoraOperacao(dados.timeline[0]?.dataHora));

    const ponto = dados.pontosFallback[0];
    assert(Boolean(ponto), "parada consolidada no relatório");
    assert(ponto.recebedor === "Recebedor E2E" && ponto.documentoRecebedor === "12345678900", "recebedor e documento por parada");
    assert(ponto.latitude === -23.5505 && ponto.longitude === -46.6333, "coordenadas GPS da baixa");
    assert(formatarHoraOperacao(ponto.dataHora) === "09:05", "horário exato da baixa (09:05)", formatarHoraOperacao(ponto.dataHora));
    assert(
      ponto.evidencia.some((e) => /foto da entrega/i.test(e.label) && e.url.startsWith("http")),
      "foto da entrega/local com URL assinada",
    );
    assert(
      ponto.evidencia.some((e) => /canhoto/i.test(e.label) && e.url.startsWith("http")),
      "foto do canhoto/NF assinada com URL assinada",
    );
    assert(
      ponto.evidencia.some((e) => /assinatura digital/i.test(e.label) && e.url.startsWith("http")),
      "assinatura digital com URL assinada",
    );
  } finally {
    // Limpeza de todos os dados fictícios de teste.
    const tentar = async (sql: string, params: unknown[] = []) => {
      try {
        await pg.query(sql, params);
      } catch (e) {
        console.warn("cleanup opcional falhou:", e instanceof Error ? e.message : String(e));
      }
    };
    const paradasIds = await pg
      .query(`SELECT id FROM public.rota_paradas WHERE alocacao_id = $1`, [testAlocacaoId])
      .then((r) => r.rows.map((x) => String(x.id)))
      .catch(() => [] as string[]);
    await tentar(`DELETE FROM public.delivery_proofs WHERE operation_id = $1`, [testAlocacaoId]);
    if (paradasIds.length > 0) {
      await tentar(`DELETE FROM public.delivery_proofs WHERE parada_id = ANY($1::uuid[])`, [paradasIds]);
      await tentar(`DELETE FROM public.entregas_protocolo WHERE parada_id = ANY($1::uuid[])`, [paradasIds]);
    }
    await tentar(`DELETE FROM public.entregas_protocolo WHERE alocacao_id = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.rota_paradas WHERE alocacao_id = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.alocacao_checklist_respostas WHERE alocacao_id = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.eventos_oficiais WHERE entity_id = ANY($1::uuid[])`, [[testAlocacaoId, testPrestadorId]]);
    await tentar(`DELETE FROM public.financeiro_receber WHERE os_id::text = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.financeiro_pagar WHERE os_id::text = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.pagamentos_prestadores WHERE os_id::text = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.composicao_financeira_os WHERE os_id::text = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.historico_alocacoes_escala WHERE alocacao_id = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.alocacoes_escala WHERE id = $1`, [testAlocacaoId]);
    await tentar(`DELETE FROM public.documentos_metadata WHERE modulo_origem = 'prestadores' AND entidade_id = $1`, [testPrestadorId]);
    await tentar(`DELETE FROM public.documentos_prestadores WHERE prestador_id = $1`, [testPrestadorId]);
    await tentar(`DELETE FROM public.veiculos WHERE prestador_vinculado = $1`, [testPrestadorId]);
    await tentar(
      `DELETE FROM public.recrutamento_candidatos WHERE prestador_id IN (SELECT id FROM public.recrutamento_prestadores WHERE cpf_cnpj = $1)`,
      [cpf],
    );
    await tentar(`DELETE FROM public.recrutamento_prestadores WHERE cpf_cnpj = $1`, [cpf]);
    await tentar(`DELETE FROM public.prestador_disponibilidade WHERE prestador_id = $1`, [testPrestadorId]);
    await tentar(`DELETE FROM public.prestador_perfil_talento WHERE prestador_id = $1`, [testPrestadorId]);
    await tentar(`DELETE FROM public.prestadores WHERE id = $1`, [testPrestadorId]);
    if (authEmailCriado) await tentar(`DELETE FROM auth.users WHERE lower(email) = lower($1)`, [authEmailCriado]);
    try {
      await supabase.auth.signOut();
    } catch {
      // ignora
    }
    await pg.end();
  }

  const falhas = checks.filter((c) => !c.ok);
  console.log(`\nRESUMO: ${checks.length - falhas.length}/${checks.length} verificações PASS`);
  if (falhas.length > 0) process.exit(1);
}

main().catch((e) => {
  console.error("\nE2E falhou:", e instanceof Error ? e.message : e);
  process.exit(1);
});
