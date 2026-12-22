-- ============================================================================
-- 20261224000000_rpc_pagamento_prestador_avulso.sql
-- PROMPT 8 — RPC atômica/idempotente para financeiro de prestador externo/avulso.
--
-- Resolve o 403 de `pagamentos_prestadores` SEM abrir INSERT direto na tabela
-- (sem GRANT INSERT para authenticated/anon). A função roda como SECURITY
-- DEFINER (owner), valida staff ativo + tenant da OS e grava/garante os dois
-- registros (financeiro_pagar + pagamentos_prestadores) na mesma transação,
-- sem duplicar por os_id. Assim evita o financeiro parcial (ex.: OS-1221).
--
-- Arquivo idempotente (pode ser reexecutado com segurança).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_registrar_pagamento_prestador_avulso(
  p_os_id uuid,
  p_prestador_nome text,
  p_prestador_documento text DEFAULT NULL,
  p_valor_liquido numeric DEFAULT NULL,
  p_data_servico date DEFAULT NULL,
  p_data_vencimento date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_os public.ordens_servico%ROWTYPE;
  v_nome text := NULLIF(btrim(COALESCE(p_prestador_nome, '')), '');
  v_doc text := NULLIF(btrim(COALESCE(p_prestador_documento, '')), '');
  v_valor numeric := COALESCE(p_valor_liquido, 0);
  v_data date;
  v_venc date;
  v_fp_id uuid;
  v_pp_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sessão não autenticada.' USING ERRCODE = '28000';
  END IF;

  IF NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'Usuário sem permissão de staff para registrar pagamento externo.' USING ERRCODE = '42501';
  END IF;

  IF p_os_id IS NULL THEN
    RAISE EXCEPTION 'Informe a OS para registrar o pagamento do prestador externo.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_os
  FROM public.ordens_servico
  WHERE id = p_os_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OS não encontrada.' USING ERRCODE = 'P0002';
  END IF;

  IF v_os.tenant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.tenant_usuarios tu
    WHERE tu.user_id = v_uid
      AND tu.status = 'ativo'
      AND tu.papel NOT IN ('cliente', 'prestador', 'motorista')
      AND tu.tenant_id = v_os.tenant_id
  ) THEN
    RAISE EXCEPTION 'Usuário sem permissão para esta OS/tenant.' USING ERRCODE = '42501';
  END IF;

  IF v_os.prestador IS NOT NULL OR NULLIF(btrim(COALESCE(v_os.prestador_id, '')), '') IS NOT NULL THEN
    RAISE EXCEPTION 'A OS informada não é de prestador externo/avulso (prestador_id preenchido).' USING ERRCODE = '22023';
  END IF;

  IF v_nome IS NULL THEN
    RAISE EXCEPTION 'Informe o nome do prestador externo/avulso.' USING ERRCODE = '22023';
  END IF;

  IF v_valor IS NULL OR v_valor <= 0 THEN
    RAISE EXCEPTION 'O valor do repasse deve ser maior que zero.' USING ERRCODE = '22023';
  END IF;

  v_data := COALESCE(p_data_servico, v_os.data_programada, v_os.data, CURRENT_DATE);
  v_venc := COALESCE(p_data_vencimento, v_data);

  -- 1) financeiro_pagar (os_id é TEXT; idempotente por uq_fp_os_id)
  INSERT INTO public.financeiro_pagar (
    os_id,
    descricao,
    valor,
    vencimento,
    data_vencimento,
    data_previsao_pagamento,
    status,
    prestador,
    fornecedor_nome,
    fornecedor_documento,
    observacoes
  ) VALUES (
    p_os_id::text,
    'Repasse ' || COALESCE(v_os.numero, 'OS') || ' (externo)',
    v_valor,
    v_venc,
    v_venc,
    v_venc,
    'pendente',
    v_nome,
    v_nome,
    v_doc,
    'Prestador externo/avulso — sem prestador_id cadastrado'
  )
  ON CONFLICT (os_id) DO NOTHING
  RETURNING id INTO v_fp_id;

  IF v_fp_id IS NULL THEN
    SELECT id INTO v_fp_id
    FROM public.financeiro_pagar
    WHERE os_id = p_os_id::text
    LIMIT 1;
  END IF;

  -- 2) pagamentos_prestadores (os_id é UUID; idempotente por uq_pp_os_id)
  INSERT INTO public.pagamentos_prestadores (
    prestador_id,
    prestador_nome,
    prestador_documento,
    os_id,
    os_numero,
    quantidade_os,
    qtd_os,
    valor_servicos,
    valor_liquido,
    status,
    status_conferencia,
    status_pagamento,
    origem_lancamento,
    categoria_financeira,
    periodo_inicio,
    periodo_fim,
    competencia,
    data_prevista_pagamento,
    impacto_dre,
    impacto_fluxo_caixa
  ) VALUES (
    NULL,
    v_nome,
    COALESCE(v_doc, ''),
    p_os_id,
    v_os.numero,
    1,
    1,
    v_valor,
    v_valor,
    'pendente',
    'em_aberto',
    'pendente',
    'os_direta',
    'Custo Logístico',
    v_data,
    v_data,
    v_data,
    v_venc,
    true,
    true
  )
  ON CONFLICT (os_id) DO NOTHING
  RETURNING id INTO v_pp_id;

  IF v_pp_id IS NULL THEN
    SELECT id INTO v_pp_id
    FROM public.pagamentos_prestadores
    WHERE os_id = p_os_id
    LIMIT 1;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'os_id', p_os_id,
    'financeiro_pagar_id', v_fp_id,
    'pagamento_prestador_id', v_pp_id,
    'valor_liquido', v_valor
  );
END;
$$;

REVOKE ALL ON FUNCTION public.f_registrar_pagamento_prestador_avulso(uuid, text, text, numeric, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_registrar_pagamento_prestador_avulso(uuid, text, text, numeric, date, date) TO authenticated;

NOTIFY pgrst, 'reload schema';
