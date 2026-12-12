-- ============================================================================
-- FASE 0 + FASE 1 — Estabilização de ingestão e configuração hierárquica de
-- geofencing (Conexão Express TMS)
--
-- 100% idempotente. Não Remove dados. Executar em transação (script
-- scripts/_apply_geofence_fase0_fase1.cjs).
-- ============================================================================

-- ============================================================================
-- FASE 0.1 — POD: delivery_proofs -> entregas_protocolo
-- ============================================================================

ALTER TABLE public.entregas_protocolo
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_entregas_protocolo_idempotency_key
  ON public.entregas_protocolo (idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_entregas_protocolo_alocacao_parada
  ON public.entregas_protocolo (alocacao_id, parada_id);

-- Helper reutilizável (trigger + backfill). Resolve alocação/prestador/OS de
-- forma tolerante a dados legados e espelha o POD de forma idempotente.
CREATE OR REPLACE FUNCTION public.f_espelhar_delivery_proof(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_proof public.delivery_proofs%ROWTYPE;
  v_alocacao_id uuid;
  v_alocacao_prestador uuid;
  v_alocacao_tenant uuid;
  v_alocacao_os uuid;
  v_rota_os uuid;
  v_os_id uuid;
  v_prestador_id uuid;
  v_ordem_servico_id uuid;
  v_tenant_id uuid;
  v_entrega_id uuid;
  v_status text;
  v_data timestamp with time zone;
BEGIN
  SELECT * INTO v_proof
  FROM public.delivery_proofs
  WHERE id = p_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- os_id é TEXT em delivery_proofs; converte apenas quando for UUID válido.
  IF v_proof.os_id IS NOT NULL
     AND v_proof.os_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_os_id := v_proof.os_id::uuid;
  END IF;

  -- 1) Alocação: operation_id (uuid textual) -> rota_paradas -> OS -> driver.
  IF v_proof.operation_id IS NOT NULL
     AND v_proof.operation_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_alocacao_id := v_proof.operation_id::uuid;
  END IF;

  IF v_alocacao_id IS NULL AND v_proof.parada_id IS NOT NULL THEN
    SELECT rp.alocacao_id, rp.os_id
      INTO v_alocacao_id, v_rota_os
    FROM public.rota_paradas rp
    WHERE rp.id = v_proof.parada_id;
  END IF;

  IF v_alocacao_id IS NOT NULL THEN
    SELECT ae.prestador_id, ae.tenant_id, ae.ordem_servico_id
      INTO v_alocacao_prestador, v_alocacao_tenant, v_alocacao_os
    FROM public.alocacoes_escala ae
    WHERE ae.id = v_alocacao_id;
  END IF;

  IF v_alocacao_id IS NULL AND v_os_id IS NOT NULL THEN
    SELECT ae.id, ae.prestador_id, ae.tenant_id, ae.ordem_servico_id
      INTO v_alocacao_id, v_alocacao_prestador, v_alocacao_tenant, v_alocacao_os
    FROM public.alocacoes_escala ae
    WHERE ae.ordem_servico_id = v_os_id
    ORDER BY ae.created_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  IF v_alocacao_id IS NULL AND v_proof.driver_id IS NOT NULL THEN
    SELECT ae.id, ae.prestador_id, ae.tenant_id, ae.ordem_servico_id
      INTO v_alocacao_id, v_alocacao_prestador, v_alocacao_tenant, v_alocacao_os
    FROM public.alocacoes_escala ae
    JOIN public.prestadores p ON p.id = ae.prestador_id
    WHERE p.auth_user_id::text = v_proof.driver_id
       OR p.id::text = v_proof.driver_id
    ORDER BY ae.created_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  -- Sem alocação não é possível cumprir entregas_protocolo.alocacao_id NOT NULL.
  IF v_alocacao_id IS NULL THEN
    RETURN;
  END IF;

  -- 2) Prestador: driver_id (prestador.id ou auth_user_id) -> alocação.
  IF v_proof.driver_id IS NOT NULL
     AND v_proof.driver_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    SELECT p.id INTO v_prestador_id
    FROM public.prestadores p
    WHERE p.id = v_proof.driver_id::uuid;
  END IF;

  IF v_prestador_id IS NULL AND v_proof.driver_id IS NOT NULL THEN
    SELECT p.id INTO v_prestador_id
    FROM public.prestadores p
    WHERE p.auth_user_id::text = v_proof.driver_id
    LIMIT 1;
  END IF;

  v_prestador_id := COALESCE(v_prestador_id, v_alocacao_prestador);

  -- entregas_protocolo.prestador_id é NOT NULL. Sem prestador, não espelha.
  IF v_prestador_id IS NULL THEN
    RETURN;
  END IF;

  v_ordem_servico_id := COALESCE(v_os_id, v_rota_os, v_alocacao_os);
  v_tenant_id := COALESCE(v_proof.tenant_id, v_alocacao_tenant, public.current_tenant_id_safe());
  v_data := COALESCE(v_proof.delivered_at, v_proof.created_at, now());

  v_status := CASE
    WHEN v_proof.status = 'delivered' THEN 'entregue'
    WHEN v_proof.status = 'delivered_with_note' THEN 'entregue_ressalva'
    WHEN v_proof.status = 'not_delivered' THEN 'nao_entregue'
    ELSE 'entregue'
  END;

  -- 3) Localiza a entrega existente por idempotência, parada ou data.
  IF v_proof.idempotency_key IS NOT NULL THEN
    SELECT e.id INTO v_entrega_id
    FROM public.entregas_protocolo e
    WHERE e.idempotency_key = v_proof.idempotency_key
    LIMIT 1;
  END IF;

  IF v_entrega_id IS NULL AND v_proof.parada_id IS NOT NULL THEN
    SELECT e.id INTO v_entrega_id
    FROM public.entregas_protocolo e
    WHERE e.alocacao_id = v_alocacao_id
      AND e.parada_id = v_proof.parada_id
    LIMIT 1;
  END IF;

  IF v_entrega_id IS NULL AND v_proof.parada_id IS NULL THEN
    SELECT e.id INTO v_entrega_id
    FROM public.entregas_protocolo e
    WHERE e.alocacao_id = v_alocacao_id
      AND e.parada_id IS NULL
      AND date_trunc('second', COALESCE(e.data_hora_entrega, e.created_at))
          = date_trunc('second', v_data)
    LIMIT 1;
  END IF;

  IF v_entrega_id IS NOT NULL THEN
    UPDATE public.entregas_protocolo SET
      alocacao_id = v_alocacao_id,
      prestador_id = v_prestador_id,
      ordem_servico_id = COALESCE(v_ordem_servico_id, ordem_servico_id),
      parada_id = COALESCE(v_proof.parada_id, parada_id),
      idempotency_key = COALESCE(v_proof.idempotency_key, idempotency_key),
      nome_recebedor = COALESCE(NULLIF(v_proof.receiver_name, ''), 'Recebedor'),
      documento_recebedor = v_proof.receiver_document,
      receiver_relationship = v_proof.receiver_relationship,
      observacao = v_proof.observation,
      foto_entrega_url = v_proof.photo_url,
      foto_canhoto_url = v_proof.foto_canhoto_url,
      assinatura_url = v_proof.signature_url,
      data_hora_entrega = v_data,
      latitude = v_proof.latitude,
      longitude = v_proof.longitude,
      gps_accuracy = v_proof.gps_accuracy,
      status = v_status,
      tenant_id = COALESCE(tenant_id, v_tenant_id),
      updated_at = now()
    WHERE id = v_entrega_id;

    RETURN;
  END IF;

  INSERT INTO public.entregas_protocolo (
    alocacao_id, prestador_id, ordem_servico_id, parada_id, idempotency_key,
    nome_recebedor, documento_recebedor, receiver_relationship,
    observacao, foto_entrega_url, foto_canhoto_url, assinatura_url,
    data_hora_entrega, latitude, longitude, gps_accuracy,
    status, tenant_id
  ) VALUES (
    v_alocacao_id, v_prestador_id, v_ordem_servico_id, v_proof.parada_id, v_proof.idempotency_key,
    COALESCE(NULLIF(v_proof.receiver_name, ''), 'Recebedor'),
    v_proof.receiver_document, v_proof.receiver_relationship,
    v_proof.observation, v_proof.photo_url, v_proof.foto_canhoto_url, v_proof.signature_url,
    v_data, v_proof.latitude, v_proof.longitude, v_proof.gps_accuracy,
    v_status, v_tenant_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_espelhar_delivery_proof(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.f_sync_delivery_proof_to_entregas()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  PERFORM public.f_espelhar_delivery_proof(NEW.id);
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_sync_delivery_proof_to_entregas() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_delivery_proof_to_entregas ON public.delivery_proofs;
CREATE TRIGGER trg_sync_delivery_proof_to_entregas
  AFTER INSERT OR UPDATE ON public.delivery_proofs
  FOR EACH ROW
  EXECUTE FUNCTION public.f_sync_delivery_proof_to_entregas();

-- Backfill seguro: reprocessa todos os PODs pendentes de espelhamento.
DO $backfill$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.delivery_proofs LOOP
    PERFORM public.f_espelhar_delivery_proof(r.id);
  END LOOP;
END;
$backfill$;

-- ============================================================================
-- FASE 0.2 — Garantia de paradas georreferenciadas em rota_paradas
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_garantir_rota_paradas_os(
  p_os_id uuid,
  p_alocacao_id uuid DEFAULT NULL,
  p_tenant_id uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_enderecos jsonb;
  v_tenant uuid;
  v_alloc uuid := p_alocacao_id;
  v_alloc_origem jsonb;
  v_alloc_destino jsonb;
  v_elem jsonb;
  v_total integer;
  v_idx integer;
  v_seq integer;
  v_lat numeric;
  v_lng numeric;
  v_existing uuid;
  v_end text;
  v_inseridos integer := 0;
BEGIN
  SELECT o.enderecos, COALESCE(p_tenant_id, o.tenant_id)
    INTO v_enderecos, v_tenant
  FROM public.ordens_servico o
  WHERE o.id = p_os_id;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  IF v_alloc IS NULL THEN
    SELECT ae.id INTO v_alloc
    FROM public.alocacoes_escala ae
    WHERE ae.ordem_servico_id = p_os_id
    ORDER BY ae.created_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  IF v_alloc IS NOT NULL THEN
    SELECT ae.endereco_origem, ae.endereco_destino, COALESCE(v_tenant, ae.tenant_id)
      INTO v_alloc_origem, v_alloc_destino, v_tenant
    FROM public.alocacoes_escala ae
    WHERE ae.id = v_alloc;

    -- Paradas criadas antes da alocação passam a pertencer à alocação atual.
    UPDATE public.rota_paradas
       SET alocacao_id = v_alloc
     WHERE os_id = p_os_id
       AND alocacao_id IS NULL;
  END IF;

  -- Fallback: usa origem/destino da alocação quando a OS não tem endereços.
  IF v_enderecos IS NULL
     OR jsonb_typeof(v_enderecos) <> 'array'
     OR jsonb_array_length(v_enderecos) = 0 THEN
    v_enderecos := '[]'::jsonb;
    IF v_alloc_origem IS NOT NULL AND jsonb_typeof(v_alloc_origem) = 'object' THEN
      v_enderecos := v_enderecos || jsonb_build_array(v_alloc_origem);
    END IF;
    IF v_alloc_destino IS NOT NULL AND jsonb_typeof(v_alloc_destino) = 'object' THEN
      v_enderecos := v_enderecos || jsonb_build_array(v_alloc_destino);
    END IF;
  END IF;

  v_total := COALESCE(jsonb_array_length(v_enderecos), 0);
  IF v_total = 0 THEN
    RETURN 0;
  END IF;

  FOR v_idx IN 0..(v_total - 1) LOOP
    v_elem := v_enderecos -> v_idx;
    v_seq := v_idx + 1;

    v_lat := CASE
      WHEN (v_elem ->> 'latitude') ~ '^-?[0-9]+(\.[0-9]+)?$'
      THEN (v_elem ->> 'latitude')::numeric
      ELSE NULL
    END;
    v_lng := CASE
      WHEN (v_elem ->> 'longitude') ~ '^-?[0-9]+(\.[0-9]+)?$'
      THEN (v_elem ->> 'longitude')::numeric
      ELSE NULL
    END;

    -- Fallback de coordenadas da alocação (primeira/última parada).
    IF (v_lat IS NULL OR v_lng IS NULL) AND v_seq = 1 AND v_alloc_origem IS NOT NULL AND jsonb_typeof(v_alloc_origem) = 'object' THEN
      v_lat := CASE WHEN (v_alloc_origem ->> 'latitude') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_alloc_origem ->> 'latitude')::numeric ELSE v_lat END;
      v_lng := CASE WHEN (v_alloc_origem ->> 'longitude') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_alloc_origem ->> 'longitude')::numeric ELSE v_lng END;
    END IF;

    IF (v_lat IS NULL OR v_lng IS NULL) AND v_seq = v_total AND v_alloc_destino IS NOT NULL AND jsonb_typeof(v_alloc_destino) = 'object' THEN
      v_lat := CASE WHEN (v_alloc_destino ->> 'latitude') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_alloc_destino ->> 'latitude')::numeric ELSE v_lat END;
      v_lng := CASE WHEN (v_alloc_destino ->> 'longitude') ~ '^-?[0-9]+(\.[0-9]+)?$' THEN (v_alloc_destino ->> 'longitude')::numeric ELSE v_lng END;
    END IF;

    -- Só grava com coordenada válida (fallback de geocodificação é no frontend).
    IF v_lat IS NULL OR v_lng IS NULL THEN
      CONTINUE;
    END IF;
    IF (v_lat = 0 AND v_lng = 0) OR abs(v_lat) > 90 OR abs(v_lng) > 180 THEN
      CONTINUE;
    END IF;

    SELECT rp.id INTO v_existing
    FROM public.rota_paradas rp
    WHERE rp.os_id = p_os_id
      AND rp.sequencia = v_seq
      AND rp.alocacao_id IS NOT DISTINCT FROM v_alloc
    LIMIT 1;

    IF v_existing IS NOT NULL THEN
      UPDATE public.rota_paradas
         SET latitude = COALESCE(latitude, v_lat),
             longitude = COALESCE(longitude, v_lng)
       WHERE id = v_existing;
      CONTINUE;
    END IF;

    -- Reaproveita parada antiga sem alocação em vez de duplicar sequência.
    IF v_alloc IS NOT NULL THEN
      SELECT rp.id INTO v_existing
      FROM public.rota_paradas rp
      WHERE rp.os_id = p_os_id
        AND rp.sequencia = v_seq
        AND rp.alocacao_id IS NULL
      LIMIT 1;

      IF v_existing IS NOT NULL THEN
        UPDATE public.rota_paradas
           SET alocacao_id = v_alloc,
               latitude = COALESCE(latitude, v_lat),
               longitude = COALESCE(longitude, v_lng)
         WHERE id = v_existing;
        CONTINUE;
      END IF;
    END IF;

    v_end := COALESCE(
      NULLIF(v_elem ->> 'endereco', ''),
      NULLIF(v_elem ->> 'enderecoFormatado', ''),
      concat_ws(', ',
        NULLIF(v_elem ->> 'logradouro', ''),
        NULLIF(v_elem ->> 'numero', ''),
        NULLIF(v_elem ->> 'bairro', ''),
        NULLIF(v_elem ->> 'cidade', ''),
        NULLIF(COALESCE(v_elem ->> 'estado', v_elem ->> 'uf'), '')
      )
    );

    INSERT INTO public.rota_paradas (
      sequencia, cliente_nome, telefone, cep, endereco, numero, bairro, cidade, uf, complemento,
      latitude, longitude, os_id, alocacao_id, logradouro, referencia,
      contato_nome, contato_telefone, instrucoes, observacoes, status, metadata
    ) VALUES (
      v_seq,
      COALESCE(NULLIF(v_elem ->> 'nomeLocal', ''), NULLIF(v_elem ->> 'contato', ''), 'Parada ' || v_seq),
      v_elem ->> 'telefone',
      v_elem ->> 'cep',
      v_end,
      v_elem ->> 'numero',
      v_elem ->> 'bairro',
      v_elem ->> 'cidade',
      COALESCE(v_elem ->> 'estado', v_elem ->> 'uf'),
      v_elem ->> 'complemento',
      v_lat,
      v_lng,
      p_os_id,
      v_alloc,
      v_elem ->> 'logradouro',
      COALESCE(v_elem ->> 'referencia', v_elem ->> 'instrucoes'),
      COALESCE(v_elem ->> 'contatoNome', v_elem ->> 'contato'),
      COALESCE(v_elem ->> 'contatoTelefone', v_elem ->> 'telefone'),
      v_elem ->> 'instrucoes',
      COALESCE(v_elem ->> 'observacoes', v_elem ->> 'observacaoPonto'),
      'pendente',
      jsonb_build_object('origem', 'os_enderecos', 'geo_fonte', 'banco')
    );

    v_inseridos := v_inseridos + 1;
  END LOOP;

  RETURN v_inseridos;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_garantir_rota_paradas_os(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.f_trg_garantir_paradas_os()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF NEW.enderecos IS NOT NULL
     AND jsonb_typeof(NEW.enderecos) = 'array'
     AND jsonb_array_length(NEW.enderecos) > 0 THEN
    PERFORM public.f_garantir_rota_paradas_os(NEW.id, NULL, NEW.tenant_id);
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_trg_garantir_paradas_os() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_garantir_paradas_os ON public.ordens_servico;
CREATE TRIGGER trg_garantir_paradas_os
  AFTER INSERT OR UPDATE OF enderecos ON public.ordens_servico
  FOR EACH ROW
  EXECUTE FUNCTION public.f_trg_garantir_paradas_os();

CREATE OR REPLACE FUNCTION public.f_trg_garantir_paradas_alocacao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF NEW.ordem_servico_id IS NOT NULL THEN
    PERFORM public.f_garantir_rota_paradas_os(
      NEW.ordem_servico_id,
      NEW.id,
      COALESCE(NEW.tenant_id, public.current_tenant_id_safe())
    );
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_trg_garantir_paradas_alocacao() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_garantir_paradas_alocacao ON public.alocacoes_escala;
CREATE TRIGGER trg_garantir_paradas_alocacao
  AFTER INSERT OR UPDATE OF ordem_servico_id, endereco_origem, endereco_destino, status
  ON public.alocacoes_escala
  FOR EACH ROW
  EXECUTE FUNCTION public.f_trg_garantir_paradas_alocacao();

-- Backfill de OS existentes com endereços.
DO $backfill_paradas$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT o.id
    FROM public.ordens_servico o
    WHERE o.enderecos IS NOT NULL
      AND jsonb_typeof(o.enderecos) = 'array'
      AND jsonb_array_length(o.enderecos) > 0
  LOOP
    PERFORM public.f_garantir_rota_paradas_os(r.id, NULL, NULL);
  END LOOP;
END;
$backfill_paradas$;

-- ============================================================================
-- FASE 0.3 — RLS de telemetria, push tokens e paradas (prestador próprio)
-- ============================================================================

-- portal_tracking_realtime
DROP POLICY IF EXISTS ptr_insert_authorized ON public.portal_tracking_realtime;
CREATE POLICY ptr_insert_authorized
  ON public.portal_tracking_realtime
  FOR INSERT TO authenticated
  WITH CHECK (
    public.f_app_is_staff()
    OR public.f_portal_is_staff()
    OR prestador_id = public.f_app_prestador_id()
  );

DROP POLICY IF EXISTS ptr_select_prestador_own ON public.portal_tracking_realtime;
CREATE POLICY ptr_select_prestador_own
  ON public.portal_tracking_realtime
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

-- operacao_localizacao
DROP POLICY IF EXISTS oper_localizacao_insert_prestador ON public.operacao_localizacao;
CREATE POLICY oper_localizacao_insert_prestador
  ON public.operacao_localizacao
  FOR INSERT TO authenticated
  WITH CHECK (
    public.f_app_is_staff()
    OR public.f_portal_is_staff()
    OR prestador_id = public.f_app_prestador_id()
  );

DROP POLICY IF EXISTS oper_localizacao_select_prestador_own ON public.operacao_localizacao;
CREATE POLICY oper_localizacao_select_prestador_own
  ON public.operacao_localizacao
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

-- motorista_push_tokens
DROP POLICY IF EXISTS push_tokens_select_own ON public.motorista_push_tokens;
CREATE POLICY push_tokens_select_own
  ON public.motorista_push_tokens
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS push_tokens_insert_own ON public.motorista_push_tokens;
CREATE POLICY push_tokens_insert_own
  ON public.motorista_push_tokens
  FOR INSERT TO authenticated
  WITH CHECK (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS push_tokens_update_own ON public.motorista_push_tokens;
CREATE POLICY push_tokens_update_own
  ON public.motorista_push_tokens
  FOR UPDATE TO authenticated
  USING (prestador_id = public.f_app_prestador_id())
  WITH CHECK (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS push_tokens_delete_own ON public.motorista_push_tokens;
CREATE POLICY push_tokens_delete_own
  ON public.motorista_push_tokens
  FOR DELETE TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

-- rota_paradas: o App precisa ler/escrever as próprias paradas (romaneio e
-- atualização de status). A policies antigas só cobriam staff/portal legado.
DROP POLICY IF EXISTS rp_select_prestador_own ON public.rota_paradas;
CREATE POLICY rp_select_prestador_own
  ON public.rota_paradas
  FOR SELECT TO authenticated
  USING (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      alocacao_id IN (
        SELECT ae.id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  );

DROP POLICY IF EXISTS rp_insert_prestador_own ON public.rota_paradas;
CREATE POLICY rp_insert_prestador_own
  ON public.rota_paradas
  FOR INSERT TO authenticated
  WITH CHECK (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      alocacao_id IN (
        SELECT ae.id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  );

DROP POLICY IF EXISTS rp_update_prestador_own ON public.rota_paradas;
CREATE POLICY rp_update_prestador_own
  ON public.rota_paradas
  FOR UPDATE TO authenticated
  USING (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      alocacao_id IN (
        SELECT ae.id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  )
  WITH CHECK (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      alocacao_id IN (
        SELECT ae.id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  );

GRANT SELECT, INSERT, UPDATE ON public.portal_tracking_realtime TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.operacao_localizacao TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.motorista_push_tokens TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.rota_paradas TO authenticated;

-- ============================================================================
-- FASE 1 — Configuração hierárquica de geofencing
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.geofence_configuracoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL DEFAULT public.current_tenant_id_safe(),
  escopo text NOT NULL,
  cliente_id uuid NULL REFERENCES public.clientes(id) ON DELETE CASCADE,
  unidade_nome text NULL,
  raio_coleta_metros integer NOT NULL DEFAULT 250,
  raio_entrega_metros integer NOT NULL DEFAULT 250,
  modo_fora_raio text NOT NULL DEFAULT 'permitir_com_justificativa',
  exigir_autorizacao_torre boolean NOT NULL DEFAULT false,
  notificar_chegada_coleta boolean NOT NULL DEFAULT true,
  notificar_chegada_cliente boolean NOT NULL DEFAULT true,
  notificar_proxima_entrega boolean NOT NULL DEFAULT true,
  gps_ausente_minutos integer NOT NULL DEFAULT 15,
  desvio_rota_metros integer NOT NULL DEFAULT 500,
  atraso_tolerancia_minutos integer NOT NULL DEFAULT 15,
  parada_prolongada_minutos integer NOT NULL DEFAULT 20,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT geofence_config_escopo_check
    CHECK (escopo IN ('transportadora', 'cliente', 'unidade')),
  CONSTRAINT geofence_config_modo_fora_raio_check
    CHECK (modo_fora_raio IN ('bloquear', 'permitir_com_justificativa')),
  CONSTRAINT geofence_config_escopo_coerente_check
    CHECK (
      (escopo = 'transportadora' AND cliente_id IS NULL AND unidade_nome IS NULL)
      OR (escopo = 'cliente' AND cliente_id IS NOT NULL AND unidade_nome IS NULL)
      OR (escopo = 'unidade' AND unidade_nome IS NOT NULL)
    ),
  CONSTRAINT geofence_config_raios_positivos_check
    CHECK (raio_coleta_metros > 0 AND raio_entrega_metros > 0),
  CONSTRAINT geofence_config_limiares_positivos_check
    CHECK (
      gps_ausente_minutos > 0
      AND desvio_rota_metros > 0
      AND atraso_tolerancia_minutos >= 0
      AND parada_prolongada_minutos > 0
    )
);

-- Idempotência defensiva caso a tabela já exista parcialmente.
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS tenant_id uuid NOT NULL DEFAULT public.current_tenant_id_safe();
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS escopo text;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS cliente_id uuid REFERENCES public.clientes(id) ON DELETE CASCADE;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS unidade_nome text;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS raio_coleta_metros integer NOT NULL DEFAULT 250;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS raio_entrega_metros integer NOT NULL DEFAULT 250;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS modo_fora_raio text NOT NULL DEFAULT 'permitir_com_justificativa';
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS exigir_autorizacao_torre boolean NOT NULL DEFAULT false;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS notificar_chegada_coleta boolean NOT NULL DEFAULT true;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS notificar_chegada_cliente boolean NOT NULL DEFAULT true;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS notificar_proxima_entrega boolean NOT NULL DEFAULT true;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS gps_ausente_minutos integer NOT NULL DEFAULT 15;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS desvio_rota_metros integer NOT NULL DEFAULT 500;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS atraso_tolerancia_minutos integer NOT NULL DEFAULT 15;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS parada_prolongada_minutos integer NOT NULL DEFAULT 20;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS ativo boolean NOT NULL DEFAULT true;
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS created_at timestamp with time zone NOT NULL DEFAULT now();
ALTER TABLE public.geofence_configuracoes ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone NOT NULL DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS uq_geofence_config_escopo
  ON public.geofence_configuracoes (
    tenant_id,
    escopo,
    COALESCE(cliente_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(lower(btrim(unidade_nome)), '')
  );

CREATE INDEX IF NOT EXISTS idx_geofence_config_tenant_escopo
  ON public.geofence_configuracoes (tenant_id, escopo);
CREATE INDEX IF NOT EXISTS idx_geofence_config_cliente
  ON public.geofence_configuracoes (cliente_id);
CREATE INDEX IF NOT EXISTS idx_geofence_config_unidade
  ON public.geofence_configuracoes (lower(btrim(unidade_nome)));

CREATE OR REPLACE FUNCTION public.f_geofence_config_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_geofence_config_updated_at ON public.geofence_configuracoes;
CREATE TRIGGER trg_geofence_config_updated_at
  BEFORE UPDATE ON public.geofence_configuracoes
  FOR EACH ROW
  EXECUTE FUNCTION public.f_geofence_config_set_updated_at();

-- Registro padrão da transportadora (Conexão Express).
INSERT INTO public.geofence_configuracoes (tenant_id, escopo)
SELECT '00000000-0000-0000-0000-000000000001'::uuid, 'transportadora'
WHERE NOT EXISTS (
  SELECT 1
  FROM public.geofence_configuracoes g
  WHERE g.tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
    AND g.escopo = 'transportadora'
    AND g.cliente_id IS NULL
    AND g.unidade_nome IS NULL
);

-- RPC de resolução efetiva: Unidade -> Cliente -> Transportadora.
CREATE OR REPLACE FUNCTION public.f_geofence_config_efetiva(
  p_os_id uuid DEFAULT NULL,
  p_alocacao_id uuid DEFAULT NULL,
  p_cliente_id uuid DEFAULT NULL,
  p_unidade text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tenant uuid;
  v_cliente uuid;
  v_unidade text;
  v_row public.geofence_configuracoes%ROWTYPE;
BEGIN
  IF p_os_id IS NOT NULL THEN
    SELECT o.tenant_id,
           COALESCE(p_cliente_id, o.cliente),
           COALESCE(NULLIF(btrim(p_unidade), ''), NULLIF(btrim(o.unidade), ''))
      INTO v_tenant, v_cliente, v_unidade
    FROM public.ordens_servico o
    WHERE o.id = p_os_id;
  END IF;

  IF p_alocacao_id IS NOT NULL THEN
    SELECT COALESCE(v_tenant, a.tenant_id),
           COALESCE(v_cliente, a.cliente_id),
           v_unidade
      INTO v_tenant, v_cliente, v_unidade
    FROM public.alocacoes_escala a
    WHERE a.id = p_alocacao_id;
  END IF;

  v_tenant := COALESCE(v_tenant, public.current_tenant_id_safe());
  v_cliente := COALESCE(v_cliente, p_cliente_id);
  v_unidade := NULLIF(btrim(COALESCE(v_unidade, p_unidade)), '');

  -- 1) Unidade de operação (mais específica). Prefere a unidade do cliente.
  IF v_unidade IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.geofence_configuracoes g
    WHERE g.ativo
      AND g.escopo = 'unidade'
      AND lower(btrim(g.unidade_nome)) = lower(v_unidade)
      AND g.tenant_id = v_tenant
      AND (v_cliente IS NULL OR g.cliente_id IS NULL OR g.cliente_id = v_cliente)
    ORDER BY (g.cliente_id = v_cliente) DESC NULLS LAST, g.updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      RETURN to_jsonb(v_row) || jsonb_build_object('escopo_aplicado', 'unidade');
    END IF;
  END IF;

  -- 2) Cliente.
  IF v_cliente IS NOT NULL THEN
    SELECT * INTO v_row
    FROM public.geofence_configuracoes g
    WHERE g.ativo
      AND g.escopo = 'cliente'
      AND g.cliente_id = v_cliente
      AND g.tenant_id = v_tenant
    ORDER BY g.updated_at DESC
    LIMIT 1;

    IF FOUND THEN
      RETURN to_jsonb(v_row) || jsonb_build_object('escopo_aplicado', 'cliente');
    END IF;
  END IF;

  -- 3) Transportadora (padrão global do tenant).
  SELECT * INTO v_row
  FROM public.geofence_configuracoes g
  WHERE g.ativo
    AND g.escopo = 'transportadora'
    AND g.tenant_id = v_tenant
  ORDER BY g.updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN to_jsonb(v_row) || jsonb_build_object('escopo_aplicado', 'transportadora');
  END IF;

  -- 4) Fallback final para o tenant padrão da Conexão Express.
  SELECT * INTO v_row
  FROM public.geofence_configuracoes g
  WHERE g.ativo
    AND g.escopo = 'transportadora'
    AND g.tenant_id = '00000000-0000-0000-0000-000000000001'::uuid
  ORDER BY g.updated_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN to_jsonb(v_row) || jsonb_build_object('escopo_aplicado', 'transportadora');
  END IF;

  -- 5) Defaults lógicos (nunca sem configuração).
  RETURN jsonb_build_object(
    'id', NULL,
    'tenant_id', v_tenant,
    'escopo', 'transportadora',
    'escopo_aplicado', 'padrao',
    'cliente_id', v_cliente,
    'unidade_nome', v_unidade,
    'raio_coleta_metros', 250,
    'raio_entrega_metros', 250,
    'modo_fora_raio', 'permitir_com_justificativa',
    'exigir_autorizacao_torre', false,
    'notificar_chegada_coleta', true,
    'notificar_chegada_cliente', true,
    'notificar_proxima_entrega', true,
    'gps_ausente_minutos', 15,
    'desvio_rota_metros', 500,
    'atraso_tolerancia_minutos', 15,
    'parada_prolongada_minutos', 20,
    'ativo', true,
    'created_at', NULL,
    'updated_at', NULL
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geofence_config_efetiva(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geofence_config_efetiva(uuid, uuid, uuid, text) TO authenticated;

-- RLS da configuração: leitura staff/prestador ativo; escrita apenas staff.
ALTER TABLE public.geofence_configuracoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS geofence_config_select_authenticated ON public.geofence_configuracoes;
CREATE POLICY geofence_config_select_authenticated
  ON public.geofence_configuracoes
  FOR SELECT TO authenticated
  USING (
    public.f_app_is_staff()
    OR (
      public.f_app_prestador_id() IS NOT NULL
      AND tenant_id = public.current_tenant_id_safe()
    )
  );

DROP POLICY IF EXISTS geofence_config_write_staff ON public.geofence_configuracoes;
CREATE POLICY geofence_config_write_staff
  ON public.geofence_configuracoes
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.geofence_configuracoes TO authenticated;
