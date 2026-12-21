-- ============================================================================
-- HOTFIX COTAÇÃO SITE — RPCs públicas validadas + RLS sem leitura anônima
-- Data: 2026-12-21
--
-- PENDENTE DE APROVAÇÃO — NÃO APLICADA EM PRODUÇÃO.
--
-- Objetivo:
--   - Remover SELECT/UPDATE/INSERT diretos de `anon` em `cotacoes_publicas`
--     (evita leitura pública da base de clientes por chave anon).
--   - Expor apenas RPCs SECURITY DEFINER com validações explícitas:
--       f_criar_cotacao_publica(jsonb)
--       f_obter_cotacao_publica(uuid)
--       f_aprovar_cotacao_publica(uuid, numeric, date, text)
--       f_salvar_detalhes_cotacao_publica(uuid, jsonb)
--   - O frontend (cotacaoPublicaService.ts) usa as RPCs primeiro e só cai no
--     caminho legado se a função ainda não existir (PGRST202).
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. RPC de criação pública validada
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_criar_cotacao_publica(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id        uuid;
  v_status    text;
  v_nome      text;
  v_telefone  text;
  v_desc      text;
  v_peso      numeric;
  v_paradas   jsonb;
  v_metadata  jsonb;
  v_digitos   text;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Dados da cotação inválidos.');
  END IF;

  v_nome := btrim(COALESCE(p_payload ->> 'nome_cliente', ''));
  v_telefone := btrim(COALESCE(p_payload ->> 'telefone', ''));
  v_desc := btrim(COALESCE(p_payload ->> 'carga_descricao', ''));
  v_status := COALESCE(NULLIF(btrim(p_payload ->> 'status'), ''), 'Pendente');
  v_paradas := COALESCE(p_payload -> 'paradas', '[]'::jsonb);
  v_metadata := COALESCE(p_payload -> 'metadata', '{}'::jsonb);

  IF char_length(v_nome) < 2 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe seu nome para continuar.');
  END IF;

  v_digitos := regexp_replace(v_telefone, '\D', '', 'g');
  IF char_length(v_digitos) < 10 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe um WhatsApp com DDD.');
  END IF;

  IF char_length(v_desc) < 3 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Descreva brevemente o que será transportado.');
  END IF;

  IF v_status NOT IN (
    'Pendente',
    'Pendente de Aprovação pelo Cliente',
    'Aguardando Detalhes',
    'Pronto para OS',
    'Cancelada pelo Cliente'
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Status de cotação inválido.');
  END IF;

  IF jsonb_typeof(v_paradas) <> 'array'
     OR jsonb_array_length(v_paradas) < 2
     OR jsonb_array_length(v_paradas) > 8 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe ao menos a retirada e 1 entrega (máximo 8 paradas).');
  END IF;

  IF EXISTS (
    SELECT 1
      FROM jsonb_array_elements(v_paradas) AS p
     WHERE char_length(btrim(COALESCE(p ->> 'endereco', ''))) < 3
  ) THEN
    RETURN jsonb_build_object('success', false, 'message', 'Informe os endereços completos das paradas.');
  END IF;

  IF COALESCE(NULLIF(btrim(p_payload ->> 'carga_peso'), ''), '') <> '' THEN
    v_peso := (p_payload ->> 'carga_peso')::numeric;
    IF v_peso <= 0 THEN
      RETURN jsonb_build_object('success', false, 'message', 'Informe um peso estimado válido em kg.');
    END IF;
  END IF;

  IF COALESCE(p_payload ->> 'id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_id := (p_payload ->> 'id')::uuid;
  ELSE
    v_id := gen_random_uuid();
  END IF;

  -- Rejeita conteúdo spam/.onion já na entrada pública.
  IF p_payload::text ILIKE '%.onion%' OR p_payload::text ILIKE '%visit http%' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Conteúdo inválido.');
  END IF;

  INSERT INTO public.cotacoes_publicas (
    id,
    status,
    nome_cliente,
    telefone,
    carga_descricao,
    carga_peso,
    carga_dimensoes,
    carga_volumes,
    paradas,
    data_desejada,
    hora_desejada,
    detalhes,
    metadata
  ) VALUES (
    v_id,
    v_status,
    v_nome,
    v_telefone,
    v_desc,
    NULLIF(btrim(COALESCE(p_payload ->> 'carga_peso', '')), '')::numeric,
    NULLIF(btrim(COALESCE(p_payload ->> 'carga_dimensoes', '')), ''),
    NULLIF(btrim(COALESCE(p_payload ->> 'carga_volumes', '')), '')::int,
    v_paradas,
    NULLIF(btrim(COALESCE(p_payload ->> 'data_desejada', '')), '')::date,
    NULLIF(btrim(COALESCE(p_payload ->> 'hora_desejada', '')), ''),
    COALESCE(p_payload -> 'detalhes', '[]'::jsonb),
    v_metadata
  );

  RETURN jsonb_build_object('success', true, 'id', v_id);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[f_criar_cotacao_publica] %', SQLERRM;
  RETURN jsonb_build_object(
    'success', false,
    'message', 'Não foi possível registrar sua cotação agora. Tente novamente ou fale com a central no WhatsApp.'
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. RPC de leitura pontual (somente pelo id UUID da própria cotação)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_obter_cotacao_publica(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb;
BEGIN
  IF p_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'id', c.id,
    'status', c.status,
    'nome_cliente', c.nome_cliente,
    'telefone', c.telefone,
    'carga_descricao', c.carga_descricao,
    'carga_peso', c.carga_peso,
    'carga_dimensoes', c.carga_dimensoes,
    'carga_volumes', c.carga_volumes,
    'paradas', c.paradas,
    'data_desejada', c.data_desejada,
    'hora_desejada', c.hora_desejada,
    'detalhes', c.detalhes,
    'orcamento_id', c.orcamento_id,
    'valor_aprovado', c.valor_aprovado,
    'metadata', c.metadata,
    'created_at', c.created_at,
    'updated_at', c.updated_at
  )
    INTO v_row
    FROM public.cotacoes_publicas c
   WHERE c.id = p_id
   LIMIT 1;

  RETURN v_row;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. RPC de aprovação do valor (Fase 1 → Fase 2)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_aprovar_cotacao_publica(
  p_id uuid,
  p_valor numeric,
  p_data date DEFAULT NULL,
  p_hora text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_qtd int;
BEGIN
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Cotação não informada.');
  END IF;
  IF p_valor IS NULL OR p_valor <= 0 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Valor da cotação inválido.');
  END IF;

  UPDATE public.cotacoes_publicas
     SET status = 'Aguardando Detalhes',
         valor_aprovado = round(p_valor, 2),
         data_desejada = COALESCE(p_data, data_desejada),
         hora_desejada = COALESCE(NULLIF(btrim(COALESCE(p_hora, '')), ''), hora_desejada),
         updated_at = now()
   WHERE id = p_id
     AND status IN (
       'Pendente',
       'Pendente de Aprovação pelo Cliente',
       'Aguardando Detalhes'
     );
  GET DIAGNOSTICS v_qtd = ROW_COUNT;

  IF v_qtd = 0 THEN
    RETURN jsonb_build_object('success', false, 'message', 'Cotação não encontrada ou já finalizada.');
  END IF;

  RETURN jsonb_build_object('success', true, 'id', p_id);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[f_aprovar_cotacao_publica] %', SQLERRM;
  RETURN jsonb_build_object('success', false, 'message', 'Não foi possível concluir a aprovação agora. Tente novamente.');
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. RPC de detalhes da Fase 2 (número/contato/observações por parada)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_salvar_detalhes_cotacao_publica(
  p_id uuid,
  p_detalhes jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb;
BEGIN
  IF p_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'message', 'Cotação não informada.');
  END IF;
  IF p_detalhes IS NULL OR jsonb_typeof(p_detalhes) <> 'array' THEN
    RETURN jsonb_build_object('success', false, 'message', 'Detalhes das paradas inválidos.');
  END IF;

  UPDATE public.cotacoes_publicas
     SET status = 'Pronto para OS',
         detalhes = p_detalhes,
         updated_at = now()
   WHERE id = p_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('success', false, 'message', 'Cotação não encontrada.');
  END IF;

  SELECT jsonb_build_object(
    'id', c.id,
    'status', c.status,
    'nome_cliente', c.nome_cliente,
    'telefone', c.telefone,
    'carga_descricao', c.carga_descricao,
    'carga_peso', c.carga_peso,
    'carga_dimensoes', c.carga_dimensoes,
    'carga_volumes', c.carga_volumes,
    'paradas', c.paradas,
    'data_desejada', c.data_desejada,
    'hora_desejada', c.hora_desejada,
    'detalhes', c.detalhes,
    'orcamento_id', c.orcamento_id,
    'valor_aprovado', c.valor_aprovado,
    'metadata', c.metadata,
    'created_at', c.created_at,
    'updated_at', c.updated_at
  )
    INTO v_row
    FROM public.cotacoes_publicas c
   WHERE c.id = p_id;

  RETURN jsonb_build_object('success', true, 'cotacao', v_row);
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING '[f_salvar_detalhes_cotacao_publica] %', SQLERRM;
  RETURN jsonb_build_object('success', false, 'message', 'Não foi possível salvar os detalhes agora. Tente novamente.');
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Grants e RLS — sem leitura/escrita direta de anon na tabela
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.f_criar_cotacao_publica(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_obter_cotacao_publica(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_aprovar_cotacao_publica(uuid, numeric, date, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_salvar_detalhes_cotacao_publica(uuid, jsonb) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.f_criar_cotacao_publica(jsonb) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.f_obter_cotacao_publica(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.f_aprovar_cotacao_publica(uuid, numeric, date, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.f_salvar_detalhes_cotacao_publica(uuid, jsonb) TO anon, authenticated;

ALTER TABLE public.cotacoes_publicas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cotacoes_publicas_select_anon" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_insert_anon" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_update_anon" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_select_staff" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_insert_staff" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_update_staff" ON public.cotacoes_publicas;
DROP POLICY IF EXISTS "cotacoes_publicas_delete_tms" ON public.cotacoes_publicas;

CREATE POLICY "cotacoes_publicas_select_staff"
  ON public.cotacoes_publicas
  FOR SELECT TO authenticated
  USING (public.f_app_is_staff());

CREATE POLICY "cotacoes_publicas_insert_staff"
  ON public.cotacoes_publicas
  FOR INSERT TO authenticated
  WITH CHECK (public.f_app_is_staff());

CREATE POLICY "cotacoes_publicas_update_staff"
  ON public.cotacoes_publicas
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

CREATE POLICY "cotacoes_publicas_delete_tms"
  ON public.cotacoes_publicas
  FOR DELETE TO authenticated
  USING (public.f_app_is_staff());

REVOKE ALL ON TABLE public.cotacoes_publicas FROM PUBLIC;
REVOKE ALL ON TABLE public.cotacoes_publicas FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cotacoes_publicas TO authenticated;

NOTIFY pgrst, 'reload schema';
