-- ============================================================================
-- PROMPT 4 — SANEAMENTO/ZERAMENTO FINANCEIRO PRÉ-VIRADA 2027 (DOCUMENTAÇÃO SQL)
--
-- ATENÇÃO:
--   • Este arquivo é a versão SQL documentada do que o script
--     scripts/sanear_financeiro_virada_2027.cjs executa.
--   • NÃO COMMITAR sem antes ter rodado o backup:
--       node scripts/backup_financeiro_pre_2027.cjs
--       node scripts/sanear_financeiro_virada_2027.cjs --escopo=grupo-a+dez2026
--       node scripts/sanear_financeiro_virada_2027.cjs --aplicar \
--            --backup-manifest=backups/financeiro_pre_2027_<ts>/manifest.json \
--            --escopo=grupo-a+dez2026
--   • Por padrão este arquivo termina em ROLLBACK (dry-run).
--   • O script .cjs aplica as mesmas regras, valida o manifesto/hash do backup,
--     recusa afetar Grupo B/C e só faz COMMIT com as flags explícitas.
--
-- ESCOPO: grupo-a + dez2026.
-- Para apenas "grupo-a": remova os INSERTs marcados [DEZ2026] e troque
--   AND a.id NOT IN (dezAlocs) por nada (a exclusão evita falso positivo de
--   "Teste 1" em metadata dos testes de Dez/2026).
-- ============================================================================

BEGIN;

-- ── Seleção determinística dos alvos ────────────────────────────────────────
CREATE TEMP TABLE tmp_faturas_all (id uuid PRIMARY KEY);
-- Faturas claramente de teste (rascunho/aprovada/cancelada), EXCETO Grupo B e Dez/2026.
INSERT INTO tmp_faturas_all (id)
SELECT id FROM public.faturas
WHERE status IN ('rascunho','aprovada','cancelada')
  AND id NOT IN (
    '4b00d1de-3ef0-4255-83b7-b53bda16b98c'::uuid, -- [DEZ2026] 7 Oliveiras 617
    '3a6cfb06-de95-41f4-a16d-5c83b5f69071'::uuid, -- [DEZ2026] 7 Oliveiras rascunho 352
    '8309a22b-9f13-4610-bdb7-ab4008d6fd81'::uuid  -- [GRUPO B] fatura legada emitida sem número
  )
ON CONFLICT DO NOTHING;

-- [DEZ2026] Inclui as faturas de Dez/2026 somente no escopo grupo-a+dez2026.
INSERT INTO tmp_faturas_all (id)
SELECT id FROM public.faturas
WHERE id IN (
  '4b00d1de-3ef0-4255-83b7-b53bda16b98c'::uuid,
  '3a6cfb06-de95-41f4-a16d-5c83b5f69071'::uuid
)
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE tmp_alocs_all (id uuid PRIMARY KEY);
INSERT INTO tmp_alocs_all (id)
SELECT DISTINCT a.id
FROM public.alocacoes_escala a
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
  -- Evita capturar os testes de Dez/2026 por conterem "Teste 1" em metadata.
  AND a.id NOT IN (
    '140f6c2a-3781-48b2-b0d5-3c537bb772c3'::uuid,
    'ab23eac8-5503-448f-abf7-7c5f882e60d5'::uuid,
    '4ca5b946-a987-4ea3-986b-5a5a0b7adf0d'::uuid
  )
ON CONFLICT DO NOTHING;

-- [DEZ2026] Rogerio (2 alocações), Lara (1) e alocações vinculadas às faturas de Dez/2026.
INSERT INTO tmp_alocs_all (id)
SELECT DISTINCT a.id
FROM public.alocacoes_escala a
WHERE a.id IN (
    '140f6c2a-3781-48b2-b0d5-3c537bb772c3'::uuid, -- ALOC-20261214-0002 Rogerio
    'ab23eac8-5503-448f-abf7-7c5f882e60d5'::uuid, -- ALOC-20261215-0004 Rogerio
    '4ca5b946-a987-4ea3-986b-5a5a0b7adf0d'::uuid  -- ALOC-20261215-0003 Lara
  )
  OR a.id IN (
    SELECT fi.alocacao_id FROM public.fatura_itens fi
    WHERE fi.fatura_id IN (
      '4b00d1de-3ef0-4255-83b7-b53bda16b98c'::uuid,
      '3a6cfb06-de95-41f4-a16d-5c83b5f69071'::uuid
    ) AND fi.alocacao_id IS NOT NULL
  )
ON CONFLICT DO NOTHING;

CREATE TEMP TABLE tmp_os_all (id uuid PRIMARY KEY);
INSERT INTO tmp_os_all (id)
SELECT DISTINCT o.id
FROM public.ordens_servico o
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

INSERT INTO tmp_os_all (id)
SELECT DISTINCT a.ordem_servico_id FROM public.alocacoes_escala a
WHERE a.id IN (SELECT id FROM tmp_alocs_all) AND a.ordem_servico_id IS NOT NULL
ON CONFLICT DO NOTHING;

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

-- ── Guardas obrigatórias (devem retornar 0 antes de deletar) ────────────────
-- Grupo B/C e efeitos colaterais proibidos (NFS-e, vale-combustível, faturas
-- preservadas, ocorrências de OS preservadas etc.):
SELECT
  (SELECT count(*) FROM tmp_pagamentos_all t
    WHERE t.id IN ('cc3965c7-9999-4357-9013-8eebf2978492'::uuid,
                   'c4095fb5-de5a-4c15-9032-59661d0ae09f'::uuid,
                   '7623a748-a39e-4949-bfd0-875d245d334a'::uuid)) AS grupo_b_cesar,
  (SELECT count(*) FROM tmp_faturas_all WHERE id='8309a22b-9f13-4610-bdb7-ab4008d6fd81'::uuid) AS grupo_b_fatura,
  (SELECT count(*) FROM tmp_faturas_all t JOIN public.faturas f ON f.id=t.id
    WHERE f.numero LIKE 'FAT-2026-%' AND f.status='emitida') AS grupo_c_faturas,
  (SELECT count(*) FROM public.vales_combustivel v
    WHERE v.alocacao_id IN (SELECT id FROM tmp_alocs_all)
       OR v.ordem_servico_id IN (SELECT id FROM tmp_os_all)
       OR v.financeiro_pagar_id IN (SELECT id FROM tmp_pagar_all)) AS vales_combustivel_refs,
  (SELECT count(*) FROM public.fiscal_nfse x WHERE x.ordem_servico_id IN (SELECT id FROM tmp_os_all)) AS fiscal_nfse_refs,
  (SELECT count(*) FROM public.fatura_itens fi
    WHERE fi.alocacao_id IN (SELECT id FROM tmp_alocs_all)
      AND fi.fatura_id NOT IN (SELECT id FROM tmp_faturas_all)) AS fatura_itens_preservados;

-- ── Resumo antes ────────────────────────────────────────────────────────────
SELECT 'ANTES' AS momento,
  (SELECT count(*) FROM tmp_alocs_all) AS alocs,
  (SELECT count(*) FROM tmp_os_all) AS ordens,
  (SELECT count(*) FROM tmp_faturas_all) AS faturas,
  (SELECT count(*) FROM tmp_pagar_all) AS financeiro_pagar,
  (SELECT sum(valor) FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01') AS pagar_2027,
  (SELECT count(*) FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01') AS pagar_2027_qtd;

-- ── DELETES na ordem segura (filhos → pais; sem desabilitar triggers/RLS) ────
DELETE FROM public.lotes_pagamento_itens WHERE id IN (SELECT id FROM tmp_lote_itens_all);
DELETE FROM public.pagamentos_prestadores_itens WHERE id IN (SELECT id FROM tmp_pag_itens_all);
DELETE FROM public.financeiro_baixas WHERE id IN (SELECT id FROM tmp_baixas_all);
DELETE FROM public.financeiro_receber WHERE id IN (SELECT id FROM tmp_receber_all);
DELETE FROM public.financeiro_pagar WHERE id IN (SELECT id FROM tmp_pagar_all);
DELETE FROM public.pagamentos_prestadores WHERE id IN (SELECT id FROM tmp_pagamentos_all);
DELETE FROM public.fatura_itens WHERE id IN (SELECT id FROM tmp_fatura_itens_all);
DELETE FROM public.faturas WHERE id IN (SELECT id FROM tmp_faturas_all);
DELETE FROM public.delivery_proofs WHERE id IN (SELECT id FROM tmp_delivery_proofs_all);
DELETE FROM public.entregas_protocolo WHERE id IN (SELECT id FROM tmp_entregas_all);
DELETE FROM public.operation_timeline_events WHERE id IN (SELECT id FROM tmp_timeline_all);
DELETE FROM public.communication_events WHERE id IN (SELECT id FROM tmp_communication_all);
DELETE FROM public.ocorrencias WHERE id IN (SELECT id FROM tmp_ocorrencias_all);
DELETE FROM public.reembolsos_prestador WHERE id IN (SELECT id FROM tmp_reembolsos_all);
DELETE FROM public.operacao_mensagens WHERE id IN (SELECT id FROM tmp_operacao_mensagens_all);
DELETE FROM public.rota_paradas WHERE id IN (SELECT id FROM tmp_paradas_all);
DELETE FROM public.alocacao_checklist_respostas WHERE id IN (SELECT id FROM tmp_checklist_all);
DELETE FROM public.historico_alocacoes_escala WHERE id IN (SELECT id FROM tmp_historico_all);
DELETE FROM public.composicao_financeira_os WHERE id IN (SELECT id FROM tmp_composicao_all);
DELETE FROM public.alocacoes_escala WHERE id IN (SELECT id FROM tmp_alocs_all);
DELETE FROM public.ordens_servico WHERE id IN (SELECT id FROM tmp_os_all);

-- ── Resumo depois ───────────────────────────────────────────────────────────
SELECT 'DEPOIS' AS momento,
  (SELECT count(*) FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01') AS pagar_2027_qtd,
  (SELECT coalesce(sum(valor),0) FROM public.financeiro_pagar WHERE data_vencimento >= '2027-01-01') AS pagar_2027,
  (SELECT count(*) FROM public.fiscal_nfse) AS fiscal_nfse_qtd,
  (SELECT count(*) FROM public.faturas WHERE numero LIKE 'FAT-2026-%' AND status='emitida') AS faturas_oficiais_emitidas;

-- ── Validação do sequencial 2027 (executar em 01/01/2027 ou depois) ────────
-- f_gerar_numero_fatura usa EXTRACT(YEAR FROM now()) e cria
-- "seq_fatura_2027" automaticamente (START 1) → primeiro número FAT-2027-000001.
-- SELECT sequencename, start_value, last_value FROM pg_sequences
--  WHERE schemaname='public' AND sequencename='seq_fatura_2027';

-- DRY-RUN OBRIGATÓRIO: NÃO COMMITAR SEM BACKUP + REVISÃO.
ROLLBACK;
-- Após aprovação e backup validado (script .cjs faz as guardas):
-- COMMIT;
