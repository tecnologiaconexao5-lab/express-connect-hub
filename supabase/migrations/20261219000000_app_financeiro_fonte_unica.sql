-- ============================================================================
-- SETOR 6 — FINANCEIRO PONTA A PONTA (TMS <-> SUPABASE <-> APP)
-- ----------------------------------------------------------------------------
-- SOMENTE EM DISCO (NAO APLICAR EM PRODUCAO SEM AUTORIZACAO).
--
-- Problema auditado:
--   - O App lia `pagamentos_prestadores` direto e classificava status em Dart.
--   - Linha real de ALOC em andamento (status_conferencia='pendente',
--     status_aprovacao='aguardando_aprovacao', status_pagamento='nao_vencido')
--     caia em "Pendente" no Resumo/Ganhos, enquanto o KPI "Repasses" somava
--     apenas "Disponivel" (pago) e exibia R$ 0 sem contexto.
--   - `pagamentos_prestadores_itens` tinha policy publica ALL USING(true),
--     permitindo leitura/escrita ampla dos itens financeiros.
--
-- Correcao minima:
--   1) View unica `vw_app_financeiro_prestador` (security_invoker = true)
--      com o valor liquido oficial e o bucket canonico do repasse calculado
--      em SQL, isolada por prestador autenticado (auth.uid()).
--   2) RLS de `pagamentos_prestadores_itens` deixa de ser publica: leitura
--      apenas do proprio prestador ou usuario TMS ativo; escrita apenas TMS.
--   3) Nao altera `pagamentos_prestadores` (RLS pp_select_own preservada),
--      nao altera RPCs existentes e nao grava/atualiza dados.
--
-- Maquina de estados canonica (bucket_app):
--   pendente    -> em execucao / aguardando conferencia/aprovacao
--   disponivel  -> conferido + aprovado (liberado pelo Financeiro)
--   previsto    -> programado / em_lote (lote de pagamento)
--   pago        -> status_pagamento/status = pago (historico)
--   excluido    -> cancelado ou reprovado/rejeitado (fora de todo saldo)
-- ============================================================================

BEGIN;

CREATE OR REPLACE VIEW public.vw_app_financeiro_prestador
WITH (security_invoker = true)
AS
SELECT
  pp.id,
  pp.prestador_id,
  pr.nome_completo AS prestador_nome,
  pp.os_id,
  COALESCE(pp.os_numero, os.numero, al.codigo_alocacao) AS os_numero,
  pp.origem_lancamento,
  pp.tipo_pagamento,
  pp.status,
  pp.status_conferencia,
  pp.status_aprovacao,
  pp.status_pagamento,
  COALESCE(
    pp.data_competencia,
    pp.competencia,
    pp.periodo_inicio,
    pp.data_prevista_pagamento
  ) AS data_competencia,
  COALESCE(
    pp.data_competencia,
    pp.competencia,
    pp.periodo_inicio,
    pp.data_prevista_pagamento
  ) AS data_referencia,
  pp.data_prevista_pagamento,
  pp.data_pagamento,
  COALESCE(pp.valor_servicos, 0)::numeric AS valor_servicos,
  COALESCE(pp.pedagio, 0)::numeric AS valor_pedagio,
  COALESCE(pp.adicionais, 0)::numeric AS valor_adicionais,
  COALESCE(pp.valor_reembolsos, pp.reembolsos, 0)::numeric AS valor_reembolsos,
  COALESCE(pp.valor_descontos, pp.descontos, 0)::numeric AS valor_descontos,
  COALESCE(pp.valor_adiantamentos, pp.adiantamentos, 0)::numeric AS valor_adiantamentos,
  COALESCE(pp.valor_bonus, 0)::numeric AS valor_bonus,
  COALESCE(pp.valor_liquido, 0)::numeric AS valor_liquido,
  COALESCE(pp.is_teste, false) AS is_teste,
  CASE
    WHEN lower(COALESCE(pp.status_pagamento, '')) = 'cancelado'
      OR lower(COALESCE(pp.status, '')) = 'cancelado'
      OR lower(COALESCE(pp.status_conferencia, '')) = 'cancelado'
      OR lower(COALESCE(pp.status_aprovacao, '')) LIKE '%reprov%'
      OR lower(COALESCE(pp.status_aprovacao, '')) LIKE '%rejeit%'
      THEN 'excluido'
    WHEN lower(COALESCE(pp.status_pagamento, '')) = 'pago'
      OR lower(COALESCE(pp.status, '')) = 'pago'
      THEN 'pago'
    WHEN lower(COALESCE(pp.status_pagamento, '')) IN ('programado', 'em_lote')
      THEN 'previsto'
    WHEN lower(COALESCE(pp.status_conferencia, '')) = 'conferido'
      AND lower(COALESCE(pp.status_aprovacao, '')) = 'aprovado'
      THEN 'disponivel'
    ELSE 'pendente'
  END AS bucket_app
FROM public.pagamentos_prestadores pp
JOIN public.prestadores pr
  ON pr.id = pp.prestador_id
LEFT JOIN public.ordens_servico os
  ON os.id = pp.os_id
LEFT JOIN public.alocacoes_escala al
  ON al.id = pp.os_id
WHERE pr.auth_user_id = auth.uid()
  AND COALESCE(pp.is_teste, false) = false;

REVOKE ALL ON public.vw_app_financeiro_prestador FROM PUBLIC, anon;
GRANT SELECT ON public.vw_app_financeiro_prestador TO authenticated, service_role;

COMMENT ON VIEW public.vw_app_financeiro_prestador IS
  'SETOR 6: fonte unica do App para repasses do prestador autenticado. Valor liquido oficial de pagamentos_prestadores + bucket canonico (pendente/disponivel/previsto/pago/excluido). security_invoker=true preserva RLS pp_select_own.';

-- ----------------------------------------------------------------------------
-- RLS: itens do pagamento deixam de ser publicos
-- ----------------------------------------------------------------------------
ALTER TABLE public.pagamentos_prestadores_itens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pagamentos_prestadores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all pagamentos_prestadores_itens"
  ON public.pagamentos_prestadores_itens;
DROP POLICY IF EXISTS ppi_select_own ON public.pagamentos_prestadores_itens;
DROP POLICY IF EXISTS ppi_select_tms ON public.pagamentos_prestadores_itens;
DROP POLICY IF EXISTS ppi_insert_tms ON public.pagamentos_prestadores_itens;
DROP POLICY IF EXISTS ppi_update_tms ON public.pagamentos_prestadores_itens;
DROP POLICY IF EXISTS ppi_delete_tms ON public.pagamentos_prestadores_itens;

CREATE POLICY ppi_select_own ON public.pagamentos_prestadores_itens
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.pagamentos_prestadores pp
      JOIN public.prestadores pr ON pr.id = pp.prestador_id
      WHERE pp.id = pagamentos_prestadores_itens.pagamento_id
        AND pr.auth_user_id = auth.uid()
    )
  );

CREATE POLICY ppi_select_tms ON public.pagamentos_prestadores_itens
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
        AND tu.status = 'ativo'
    )
  );

CREATE POLICY ppi_insert_tms ON public.pagamentos_prestadores_itens
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
        AND tu.status = 'ativo'
    )
  );

CREATE POLICY ppi_update_tms ON public.pagamentos_prestadores_itens
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
        AND tu.status = 'ativo'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
        AND tu.status = 'ativo'
    )
  );

CREATE POLICY ppi_delete_tms ON public.pagamentos_prestadores_itens
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
        AND tu.status = 'ativo'
    )
  );

REVOKE INSERT, UPDATE, DELETE ON public.pagamentos_prestadores_itens FROM anon;
REVOKE SELECT ON public.pagamentos_prestadores_itens FROM anon;

COMMIT;
