-- ============================================================================
-- ETAPA 4 — Notificações automáticas (chegada, próxima entrega, autorização)
-- e watchdogs server-side de geofencing (Conexão Express TMS)
--
-- Reaproveita whatsapp-rastreio, portal_notificacoes, push_notificacoes_fila,
-- communication_events e eventos_oficiais. Continua as Etapas 1/2/3.
--
-- 100% idempotente. Não remove dados. Executar em transação (script
-- scripts/_apply_geofence_etapa4.cjs).
-- ============================================================================

-- ============================================================================
-- 1. GEOMETRIA PLANEJADA DA ROTA
-- ============================================================================

ALTER TABLE public.ordens_servico
  ADD COLUMN IF NOT EXISTS rota_polyline jsonb NULL;
ALTER TABLE public.alocacoes_escala
  ADD COLUMN IF NOT EXISTS rota_polyline jsonb NULL;

COMMENT ON COLUMN public.ordens_servico.rota_polyline IS 'Pontos planejados da rota [[lng,lat],...] ou [{lat,lng},...] para watchdogs de desvio.';
COMMENT ON COLUMN public.alocacoes_escala.rota_polyline IS 'Pontos planejados da rota da alocação (fallback quando a OS não tem polyline).';

-- ============================================================================
-- 2. HELPERS GEOGRÁFICOS (sem PostGIS)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_geo_haversine_metros(
  p_lat1 double precision,
  p_lng1 double precision,
  p_lat2 double precision,
  p_lng2 double precision
)
RETURNS double precision
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT 2 * 6371000 * asin(sqrt(
    power(sin(radians((p_lat2 - p_lat1) / 2)), 2) +
    cos(radians(p_lat1)) * cos(radians(p_lat2)) *
    power(sin(radians((p_lng2 - p_lng1) / 2)), 2)
  ));
$function$;

CREATE OR REPLACE FUNCTION public.f_geo_distancia_polilinha_metros(
  p_lat double precision,
  p_lng double precision,
  p_polyline jsonb
)
RETURNS double precision
LANGUAGE plpgsql
IMMUTABLE
AS $function$
DECLARE
  v_elem jsonb;
  v_lat double precision;
  v_lng double precision;
  v_min double precision := NULL;
  v_d double precision;
BEGIN
  IF p_lat IS NULL OR p_lng IS NULL OR p_polyline IS NULL
     OR jsonb_typeof(p_polyline) <> 'array' THEN
    RETURN NULL;
  END IF;

  FOR v_elem IN SELECT value FROM jsonb_array_elements(p_polyline) LOOP
    IF jsonb_typeof(v_elem) = 'array' AND jsonb_array_length(v_elem) >= 2 THEN
      -- [lng, lat] (padrão GeoJSON/Mapbox)
      v_lng := NULLIF(v_elem ->> 0, '')::double precision;
      v_lat := NULLIF(v_elem ->> 1, '')::double precision;
    ELSIF jsonb_typeof(v_elem) = 'object' THEN
      v_lat := COALESCE(
        NULLIF(v_elem ->> 'lat', '')::double precision,
        NULLIF(v_elem ->> 'latitude', '')::double precision
      );
      v_lng := COALESCE(
        NULLIF(v_elem ->> 'lng', '')::double precision,
        NULLIF(v_elem ->> 'longitude', '')::double precision
      );
    ELSE
      CONTINUE;
    END IF;

    IF v_lat IS NULL OR v_lng IS NULL THEN
      CONTINUE;
    END IF;

    v_d := public.f_geo_haversine_metros(p_lat, p_lng, v_lat, v_lng);
    IF v_min IS NULL OR v_d < v_min THEN
      v_min := v_d;
    END IF;
  END LOOP;

  RETURN v_min;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geo_haversine_metros(double precision, double precision, double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geo_haversine_metros(double precision, double precision, double precision, double precision) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.f_geo_distancia_polilinha_metros(double precision, double precision, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geo_distancia_polilinha_metros(double precision, double precision, jsonb) TO authenticated, service_role;

-- Cast tolerante de texto -> timestamptz (previsao_termino é TEXT e pode vir
-- com formatos variados). Nunca lança: devolve NULL quando inválido.
CREATE OR REPLACE FUNCTION public.f_geofence_parse_ts(p_texto text)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
AS $function$
BEGIN
  IF p_texto IS NULL OR btrim(p_texto) = '' THEN
    RETURN NULL;
  END IF;
  RETURN p_texto::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geofence_parse_ts(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geofence_parse_ts(text) TO authenticated, service_role;

-- ============================================================================
-- 3. HELPERS DE NOTIFICAÇÃO (idempotentes)
-- ============================================================================

-- Enfileira um envio de WhatsApp de rastreio em communication_events (pendente).
-- Deduplica por os + evento + parada (payload.parada_id).
CREATE OR REPLACE FUNCTION public.f_geofence_enfileirar_whatsapp(
  p_os uuid,
  p_alocacao uuid,
  p_parada uuid,
  p_prestador uuid,
  p_cliente uuid,
  p_tenant uuid,
  p_evento text,
  p_telefone text,
  p_mensagem text,
  p_payload jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_id uuid;
BEGIN
  SELECT ce.id INTO v_id
  FROM public.communication_events ce
  WHERE ce.evento = p_evento
    AND ce.status_envio IN ('pendente', 'enviado')
    AND ce.os_id IS NOT DISTINCT FROM p_os
    AND (
      p_parada IS NULL
      OR (ce.payload ->> 'parada_id') = p_parada::text
    )
  ORDER BY ce.created_at DESC
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  INSERT INTO public.communication_events (
    tenant_id, os_id, alocacao_id, cliente_id, prestador_id,
    evento, publico, canal, status_envio, mensagem, destinatario_contato, payload
  ) VALUES (
    COALESCE(p_tenant, public.current_tenant_id_safe()),
    p_os, p_alocacao, p_cliente, p_prestador,
    p_evento, 'destinatario', 'whatsapp', 'pendente', p_mensagem, p_telefone,
    COALESCE(p_payload, '{}'::jsonb) || jsonb_build_object('parada_id', p_parada)
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geofence_enfileirar_whatsapp(uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geofence_enfileirar_whatsapp(uuid, uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb) TO authenticated, service_role;

-- Notifica o motorista em portal_notificacoes (dispara push via trigger).
-- Deduplica por prestador + origem_tipo + origem_id + tipo.
CREATE OR REPLACE FUNCTION public.f_geofence_notificar_motorista(
  p_prestador uuid,
  p_os uuid,
  p_titulo text,
  p_mensagem text,
  p_tipo text,
  p_origem_tipo text,
  p_origem_id uuid,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_id uuid;
BEGIN
  IF p_prestador IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT pn.id INTO v_id
  FROM public.portal_notificacoes pn
  WHERE pn.prestador_id = p_prestador
    AND pn.origem_tipo = p_origem_tipo
    AND pn.origem_id IS NOT DISTINCT FROM p_origem_id
    AND pn.tipo = p_tipo
  ORDER BY pn.created_at DESC
  LIMIT 1;

  IF v_id IS NOT NULL THEN
    RETURN v_id;
  END IF;

  INSERT INTO public.portal_notificacoes (
    prestador_id, os_id, titulo, mensagem, tipo, origem_id, origem_tipo, lida, metadata
  ) VALUES (
    p_prestador, p_os, p_titulo, p_mensagem, p_tipo, p_origem_id, p_origem_tipo, false,
    COALESCE(p_metadata, '{}'::jsonb)
      || jsonb_build_object('click_action', 'FLUTTER_NOTIFICATION_CLICK')
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geofence_notificar_motorista(uuid, uuid, text, text, text, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geofence_notificar_motorista(uuid, uuid, text, text, text, text, uuid, jsonb) TO authenticated, service_role;

-- Helper de gravação de alerta de watchdog (dedup + notificação ao motorista).
CREATE OR REPLACE FUNCTION public.f_geofence_registrar_alerta_watchdog(
  p_tipo text,
  p_alocacao uuid,
  p_os uuid,
  p_prestador uuid,
  p_cliente uuid,
  p_tenant uuid,
  p_severidade text,
  p_titulo text,
  p_descricao text,
  p_latitude double precision,
  p_longitude double precision,
  p_chave_dedup text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_id uuid;
  v_inserido boolean := false;
BEGIN
  INSERT INTO public.operacao_alertas (
    tenant_id, os_id, alocacao_id, prestador_id, cliente_id,
    tipo, severidade, status, titulo, descricao,
    latitude, longitude, chave_dedup, metadata
  ) VALUES (
    COALESCE(p_tenant, public.current_tenant_id_safe()),
    p_os, p_alocacao, p_prestador, p_cliente,
    p_tipo, p_severidade, 'aberto', p_titulo, p_descricao,
    p_latitude, p_longitude, p_chave_dedup,
    jsonb_build_object('origem', 'watchdog')
  )
  ON CONFLICT (chave_dedup) DO UPDATE
    SET updated_at = now(),
        latitude = COALESCE(EXCLUDED.latitude, operacao_alertas.latitude),
        longitude = COALESCE(EXCLUDED.longitude, operacao_alertas.longitude)
  RETURNING id, (xmax = 0) INTO v_id, v_inserido;

  IF v_inserido THEN
    PERFORM public.f_geofence_notificar_motorista(
      p_prestador, p_os, p_titulo, p_descricao, p_tipo, 'operacao_alerta', v_id,
      jsonb_build_object('tipo', p_tipo, 'alocacao_id', p_alocacao)
    );
  END IF;

  RETURN v_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_geofence_registrar_alerta_watchdog(text, uuid, uuid, uuid, uuid, uuid, text, text, text, double precision, double precision, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_geofence_registrar_alerta_watchdog(text, uuid, uuid, uuid, uuid, uuid, text, text, text, double precision, double precision, text) TO authenticated, service_role;

-- ============================================================================
-- 4. f_autorizar_excecao_geofence — notifica o motorista na resposta
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_autorizar_excecao_geofence(
  p_autorizacao_id uuid,
  p_decisao text,
  p_parecer text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_operador uuid := auth.uid();
  v_nome text;
  v_row public.geofence_autorizacoes%ROWTYPE;
  v_alertas int := 0;
  v_notif_id uuid;
  v_titulo text;
  v_mensagem text;
BEGIN
  IF v_operador IS NOT NULL AND NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'Apenas a Torre de Controle (staff) pode autorizar exceções de geofencing.';
  END IF;

  IF p_decisao NOT IN ('aprovada', 'negada') THEN
    RAISE EXCEPTION 'Decisão inválida: %. Use aprovada ou negada.', p_decisao;
  END IF;

  IF v_operador IS NOT NULL THEN
    SELECT u.email INTO v_nome FROM auth.users u WHERE u.id = v_operador;
  END IF;

  UPDATE public.geofence_autorizacoes
     SET status = p_decisao,
         respondido_em = now(),
         operador_id = v_operador,
         operador_nome = COALESCE(v_nome, operador_nome),
         parecer_torre = p_parecer
   WHERE id = p_autorizacao_id
   RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Autorização de geofencing não encontrada: %.', p_autorizacao_id;
  END IF;

  UPDATE public.operacao_alertas
     SET status = 'resolvido',
         resolvido_em = now(),
         operador_responsavel = COALESCE(v_nome, operador_responsavel, 'Torre de Controle'),
         observacao_tratativa = COALESCE(NULLIF(btrim(p_parecer), ''), 'Exceção ' || p_decisao),
         updated_at = now()
   WHERE autorizacao_id = p_autorizacao_id
     AND status IN ('aberto', 'em_tratativa');

  GET DIAGNOSTICS v_alertas = ROW_COUNT;

  -- Notificação automática ao motorista (push via trigger de portal_notificacoes).
  v_titulo := CASE
    WHEN p_decisao = 'aprovada' THEN 'Exceção de geofencing aprovada'
    ELSE 'Exceção de geofencing negada'
  END;
  v_mensagem := CASE
    WHEN p_decisao = 'aprovada' THEN
      'A Torre autorizou sua exceção de geofencing. Você pode concluir a baixa fora do raio.'
    ELSE
      'A Torre negou sua exceção de geofencing. '
        || COALESCE(NULLIF(btrim(p_parecer), ''), 'Siga a operação conforme orientado.')
  END;

  v_notif_id := public.f_geofence_notificar_motorista(
    v_row.prestador_id,
    v_row.os_id,
    v_titulo,
    v_mensagem,
    'geofence_excecao',
    'geofence_autorizacao',
    p_autorizacao_id,
    jsonb_build_object(
      'autorizacao_id', p_autorizacao_id,
      'status', p_decisao,
      'os_id', v_row.os_id,
      'tipo_evento', v_row.tipo_evento
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'autorizacao_id', p_autorizacao_id,
    'status', p_decisao,
    'alerta_resolvido', v_alertas > 0,
    'notificacao_id', v_notif_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_autorizar_excecao_geofence(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_autorizar_excecao_geofence(uuid, text, text) TO authenticated, service_role;

-- ============================================================================
-- 5. f_registrar_evento_geofence — chegada dispara WhatsApp (chegou_no_local)
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_registrar_evento_geofence(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_tipo text := COALESCE(NULLIF(btrim(p_payload ->> 'tipo'), ''), 'gps_ausente');
  v_os uuid;
  v_alocacao uuid;
  v_parada uuid;
  v_prestador uuid;
  v_cliente uuid;
  v_tenant uuid;
  v_lat double precision;
  v_lng double precision;
  v_precisao numeric;
  v_distancia numeric;
  v_raio integer;
  v_modo text := COALESCE(NULLIF(p_payload ->> 'modo_fora_raio', ''), 'permitir_com_justificativa');
  v_exigir boolean;
  v_fora boolean;
  v_sev text;
  v_titulo text;
  v_descricao text;
  v_chave text;
  v_alerta_id uuid;
  v_inserido boolean := false;
  v_entity_id uuid;
  v_entity_type text;
  v_cfg jsonb;
  v_notificar boolean := false;
  v_numero text;
  v_destino text;
  v_telefone text;
  v_telefone_os text;
  v_mensagem text;
  v_comm_id uuid;
BEGIN
  IF (p_payload ->> 'os_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_os := (p_payload ->> 'os_id')::uuid;
  END IF;
  IF (p_payload ->> 'alocacao_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_alocacao := (p_payload ->> 'alocacao_id')::uuid;
  END IF;
  IF (p_payload ->> 'parada_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_parada := (p_payload ->> 'parada_id')::uuid;
  END IF;
  IF (p_payload ->> 'prestador_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_prestador := (p_payload ->> 'prestador_id')::uuid;
  END IF;
  IF (p_payload ->> 'cliente_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_cliente := (p_payload ->> 'cliente_id')::uuid;
  END IF;
  IF (p_payload ->> 'tenant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_tenant := (p_payload ->> 'tenant_id')::uuid;
  END IF;

  v_tenant := COALESCE(v_tenant, public.current_tenant_id_safe());
  v_lat := NULLIF(p_payload ->> 'latitude', '')::double precision;
  v_lng := NULLIF(p_payload ->> 'longitude', '')::double precision;
  v_precisao := NULLIF(p_payload ->> 'precisao_metros', '')::numeric;
  v_distancia := NULLIF(p_payload ->> 'distancia_metros', '')::numeric;
  v_raio := NULLIF(p_payload ->> 'raio_configurado_metros', '')::integer;
  v_exigir := COALESCE((p_payload ->> 'exigir_autorizacao_torre')::boolean, false);

  IF p_payload ? 'fora_geofence' THEN
    v_fora := COALESCE((p_payload ->> 'fora_geofence')::boolean, false);
  ELSIF v_distancia IS NOT NULL AND v_raio IS NOT NULL THEN
    v_fora := v_distancia > v_raio;
  ELSE
    v_fora := false;
  END IF;

  v_sev := COALESCE(
    NULLIF(p_payload ->> 'severidade', ''),
    CASE
      WHEN v_tipo IN ('baixa_fora_raio', 'chegada_fora_raio') THEN 'alta'
      WHEN v_tipo = 'excecao_solicitada' THEN 'alta'
      ELSE 'media'
    END
  );

  v_titulo := COALESCE(
    NULLIF(btrim(p_payload ->> 'titulo'), ''),
    CASE v_tipo
      WHEN 'baixa_fora_raio' THEN 'Baixa de entrega fora do raio'
      WHEN 'chegada_fora_raio' THEN 'Chegada fora do raio permitido'
      WHEN 'excecao_solicitada' THEN 'Solicitação de exceção de geofencing'
      WHEN 'gps_ausente' THEN 'GPS ausente'
      WHEN 'desvio_rota' THEN 'Desvio de rota'
      WHEN 'atraso_sla' THEN 'Atraso de SLA'
      WHEN 'parada_prolongada' THEN 'Parada prolongada'
      ELSE 'Alerta de geofencing'
    END
  );

  v_descricao := COALESCE(
    NULLIF(btrim(p_payload ->> 'descricao'), ''),
    NULLIF(btrim(p_payload ->> 'justificativa'), '')
  );

  IF v_tipo IN ('chegada_fora_raio', 'baixa_fora_raio') AND NOT v_fora THEN
    v_alerta_id := NULL;
  ELSE
    v_chave := COALESCE(
      NULLIF(btrim(p_payload ->> 'chave_dedup'), ''),
      'geofence:' || v_tipo
        || ':' || COALESCE(v_os::text, '')
        || ':' || COALESCE(v_parada::text, '')
        || ':' || COALESCE(v_prestador::text, '')
        || ':' || to_char((now() AT TIME ZONE 'America/Sao_Paulo'), 'YYYYMMDD')
    );

    INSERT INTO public.operacao_alertas (
      tenant_id, os_id, alocacao_id, parada_id, prestador_id, cliente_id,
      tipo, severidade, status, titulo, descricao,
      latitude, longitude, precisao_metros, distancia_metros,
      chave_dedup, metadata
    ) VALUES (
      v_tenant, v_os, v_alocacao, v_parada, v_prestador, v_cliente,
      v_tipo, v_sev, 'aberto', v_titulo, v_descricao,
      v_lat, v_lng, v_precisao, v_distancia,
      v_chave,
      COALESCE(p_payload -> 'metadata', '{}'::jsonb)
        || jsonb_build_object('raio_configurado_metros', v_raio, 'modo_fora_raio', v_modo)
    )
    ON CONFLICT (chave_dedup) DO UPDATE
      SET descricao = EXCLUDED.descricao,
          severidade = EXCLUDED.severidade,
          latitude = COALESCE(EXCLUDED.latitude, operacao_alertas.latitude),
          longitude = COALESCE(EXCLUDED.longitude, operacao_alertas.longitude),
          distancia_metros = COALESCE(EXCLUDED.distancia_metros, operacao_alertas.distancia_metros),
          updated_at = now()
    RETURNING id, (xmax = 0) INTO v_alerta_id, v_inserido;
  END IF;

  v_entity_id := COALESCE(v_os, v_alocacao, v_parada, v_prestador);
  IF v_entity_id IS NOT NULL AND (v_alerta_id IS NULL OR v_inserido) THEN
    v_entity_type := CASE
      WHEN v_os IS NOT NULL THEN 'os'
      WHEN v_alocacao IS NOT NULL THEN 'alocacao'
      WHEN v_parada IS NOT NULL THEN 'parada'
      ELSE 'prestador'
    END;
    INSERT INTO public.eventos_oficiais (
      tenant_id, event_type, entity_type, entity_id, source, payload, metadata
    ) VALUES (
      v_tenant,
      'geofence.' || v_tipo,
      v_entity_type,
      v_entity_id,
      'app_geofence',
      jsonb_build_object(
        'tipo', v_tipo,
        'alerta_id', v_alerta_id,
        'fora_geofence', v_fora,
        'distancia_metros', v_distancia,
        'raio_configurado_metros', v_raio
      ),
      p_payload
    );
  END IF;

  -- Chegada (coleta/entrega) -> fila de comunicação para whatsapp-rastreio.
  IF v_tipo IN ('chegada_coleta', 'chegada_entrega') THEN
    v_cfg := public.f_geofence_config_efetiva(v_os, v_alocacao, v_cliente, NULL);
    IF v_tipo = 'chegada_coleta' THEN
      v_notificar := COALESCE((v_cfg ->> 'notificar_chegada_coleta')::boolean, true);
    ELSE
      v_notificar := COALESCE((v_cfg ->> 'notificar_chegada_cliente')::boolean, true);
    END IF;

    IF v_notificar THEN
      IF v_parada IS NOT NULL THEN
        SELECT COALESCE(NULLIF(rp.telefone, ''), NULLIF(rp.contato_telefone, '')),
               COALESCE(NULLIF(rp.destinatario, ''), NULLIF(rp.cliente_nome, ''), NULLIF(rp.bairro, ''), NULLIF(rp.cidade, ''))
          INTO v_telefone, v_destino
        FROM public.rota_paradas rp
        WHERE rp.id = v_parada;
      END IF;

      IF v_os IS NOT NULL THEN
        SELECT o.numero,
               COALESCE(NULLIF(o.whatsapp_destinatario, ''), NULLIF(o.telefone_destinatario, ''))
          INTO v_numero, v_telefone_os
        FROM public.ordens_servico o
        WHERE o.id = v_os;

        IF v_telefone IS NULL THEN
          v_telefone := v_telefone_os;
        END IF;

        IF v_destino IS NULL THEN
          SELECT COALESCE(NULLIF(o.nome_destinatario, ''), NULLIF(o.destino, ''))
            INTO v_destino
          FROM public.ordens_servico o
          WHERE o.id = v_os;
        END IF;

        IF v_telefone IS NULL THEN
          SELECT COALESCE(NULLIF(c.whatsapp, ''), NULLIF(c.telefone, ''))
            INTO v_telefone
          FROM public.clientes c
          WHERE c.id = (SELECT o.cliente FROM public.ordens_servico o WHERE o.id = v_os);
        END IF;
      END IF;

      v_numero := COALESCE(NULLIF(v_numero, ''), LEFT(COALESCE(v_os::text, v_alocacao::text, v_parada::text, ''), 8));
      v_mensagem := format(
        '📍 *Conexão Express — Chegamos no endereço (%s)*%s',
        COALESCE(v_numero, '—'),
        CASE WHEN v_destino IS NOT NULL THEN E'\nO parceiro logístico chegou ao destino: ' || v_destino ELSE E'\nNosso parceiro logístico acabou de chegar no local.' END
      );

      v_comm_id := public.f_geofence_enfileirar_whatsapp(
        v_os, v_alocacao, v_parada, v_prestador, v_cliente, v_tenant,
        'rastreio_chegou_no_local', v_telefone, v_mensagem,
        jsonb_build_object(
          'marco', 'chegou_no_local',
          'numero_os', v_numero,
          'destino', v_destino,
          'origem', 'geofence_evento'
        )
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'alerta_id', v_alerta_id,
    'fora_geofence', v_fora,
    'modo_fora_raio', v_modo,
    'exigir_autorizacao_torre', v_exigir,
    'communication_id', v_comm_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_registrar_evento_geofence(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_registrar_evento_geofence(jsonb) TO authenticated, service_role;

-- ============================================================================
-- 6. PRÓXIMA ENTREGA — trigger em rota_paradas
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_processar_proxima_entrega(p_parada_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_parada public.rota_paradas%ROWTYPE;
  v_os uuid;
  v_alocacao uuid;
  v_tenant uuid;
  v_cfg jsonb;
  v_notificar boolean;
  v_prox public.rota_paradas%ROWTYPE;
  v_numero text;
  v_telefone text;
  v_destino text;
  v_mensagem text;
  v_comm_id uuid;
  v_notif_id uuid;
BEGIN
  SELECT * INTO v_parada FROM public.rota_paradas WHERE id = p_parada_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'parada_nao_encontrada');
  END IF;

  IF lower(COALESCE(v_parada.status, '')) NOT IN ('entregue', 'concluida', 'concluído', 'entregue_ressalva') THEN
    RETURN jsonb_build_object('ok', false, 'motivo', 'status_nao_concluido');
  END IF;

  v_os := v_parada.os_id;
  v_alocacao := v_parada.alocacao_id;

  IF v_os IS NULL AND v_alocacao IS NOT NULL THEN
    SELECT ae.ordem_servico_id INTO v_os FROM public.alocacoes_escala ae WHERE ae.id = v_alocacao;
  END IF;
  IF v_alocacao IS NULL AND v_os IS NOT NULL THEN
    SELECT ae.id INTO v_alocacao
    FROM public.alocacoes_escala ae
    WHERE ae.ordem_servico_id = v_os
    ORDER BY ae.created_at DESC NULLS LAST
    LIMIT 1;
  END IF;

  SELECT COALESCE(v_tenant, o.tenant_id) INTO v_tenant
  FROM public.ordens_servico o
  WHERE o.id = v_os;
  v_tenant := COALESCE(v_tenant, public.current_tenant_id_safe());

  v_cfg := public.f_geofence_config_efetiva(v_os, v_alocacao, NULL, NULL);
  v_notificar := COALESCE((v_cfg ->> 'notificar_proxima_entrega')::boolean, true);

  IF NOT v_notificar THEN
    RETURN jsonb_build_object('ok', true, 'motivo', 'notificacao_desativada');
  END IF;

  SELECT * INTO v_prox
  FROM public.rota_paradas rp
  WHERE rp.sequencia > v_parada.sequencia
    AND lower(COALESCE(rp.status, 'pendente')) NOT IN ('entregue', 'concluida', 'concluído', 'cancelada', 'entregue_ressalva')
    AND (
      (v_os IS NOT NULL AND rp.os_id = v_os)
      OR (v_alocacao IS NOT NULL AND rp.alocacao_id = v_alocacao)
    )
  ORDER BY rp.sequencia ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'motivo', 'sem_proxima_parada');
  END IF;

  SELECT o.numero INTO v_numero FROM public.ordens_servico o WHERE o.id = v_os;
  v_numero := COALESCE(NULLIF(v_numero, ''), LEFT(COALESCE(v_os::text, ''), 8));
  v_telefone := COALESCE(NULLIF(v_prox.telefone, ''), NULLIF(v_prox.contato_telefone, ''));
  v_destino := COALESCE(NULLIF(v_prox.destinatario, ''), NULLIF(v_prox.cliente_nome, ''),
                        concat_ws(', ', NULLIF(v_prox.bairro, ''), NULLIF(v_prox.cidade, '')));

  v_mensagem := format(
    '🚚 *Conexão Express — Sua entrega é a próxima (%s)*%s',
    v_numero,
    CASE WHEN v_destino IS NOT NULL THEN E'\nO motorista concluiu a entrega anterior e está a caminho de: ' || v_destino ELSE E'\nO motorista concluiu a entrega anterior e está a caminho.' END
  );

  v_comm_id := public.f_geofence_enfileirar_whatsapp(
    v_os, v_alocacao, v_prox.id, NULL, NULL, v_tenant,
    'rastreio_proxima_entrega', v_telefone, v_mensagem,
    jsonb_build_object(
      'marco', 'proxima_entrega',
      'numero_os', v_numero,
      'destino', v_destino,
      'sequencia', v_prox.sequencia,
      'origem', 'rota_paradas'
    )
  );

  -- Notifica o motorista (push) informando a próxima entrega.
  v_notif_id := public.f_geofence_notificar_motorista(
    (SELECT ae.prestador_id FROM public.alocacoes_escala ae WHERE ae.id = v_alocacao),
    v_os,
    'Próxima entrega',
    format('Próxima parada #%s%s. Siga para o destino.', v_prox.sequencia,
      CASE WHEN v_destino IS NOT NULL THEN ': ' || v_destino ELSE '' END),
    'proxima_entrega',
    'rota_parada',
    p_parada_id,
    jsonb_build_object('proxima_parada_id', v_prox.id, 'sequencia', v_prox.sequencia, 'os_id', v_os)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'proxima_parada_id', v_prox.id,
    'sequencia', v_prox.sequencia,
    'communication_id', v_comm_id,
    'notificacao_id', v_notif_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_processar_proxima_entrega(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_processar_proxima_entrega(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.f_trg_geofence_proxima_entrega()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  IF lower(COALESCE(NEW.status, '')) IN ('entregue', 'concluida', 'concluído', 'entregue_ressalva') THEN
    IF TG_OP = 'INSERT' THEN
      PERFORM public.f_processar_proxima_entrega(NEW.id);
    ELSIF lower(COALESCE(OLD.status, '')) NOT IN ('entregue', 'concluida', 'concluído', 'entregue_ressalva') THEN
      PERFORM public.f_processar_proxima_entrega(NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_trg_geofence_proxima_entrega() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_geofence_proxima_entrega ON public.rota_paradas;
CREATE TRIGGER trg_geofence_proxima_entrega
  AFTER INSERT OR UPDATE ON public.rota_paradas
  FOR EACH ROW
  EXECUTE FUNCTION public.f_trg_geofence_proxima_entrega();

-- ============================================================================
-- 7. WATCHDOGS SERVER-SIDE
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_executar_watchdogs_geofence()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_agora timestamptz := now();
  v_janela text := to_char((now() AT TIME ZONE 'America/Sao_Paulo'), 'YYYYMMDDHH');
  r record;
  v_cfg jsonb;
  v_tenant uuid;
  v_lat double precision;
  v_lng double precision;
  v_last_ts timestamptz;
  v_idade_min double precision;
  v_polyline jsonb;
  v_dist double precision;
  v_prev_lat double precision;
  v_prev_lng double precision;
  v_prev_ts timestamptz;
  v_dist_prev double precision;
  v_parada_prox double precision;
  v_os_status text;
  v_os_previsao text;
  v_os_numero text;
  v_previsao timestamptz;
  v_tolerancia int;
  v_gps_janela int;
  v_parada_janela int;
  v_alocacoes int := 0;
  v_gps int := 0;
  v_desvio int := 0;
  v_atraso int := 0;
  v_parada int := 0;
  v_alertas int := 0;
  v_chave text;
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'Apenas a Torre de Controle (staff) ou o serviço podem executar os watchdogs de geofencing.';
  END IF;

  FOR r IN
    SELECT ae.id AS alocacao_id, ae.ordem_servico_id AS os_id, ae.prestador_id,
           ae.cliente_id, ae.tenant_id
    FROM public.alocacoes_escala ae
    WHERE ae.prestador_id IS NOT NULL
      AND COALESCE(ae.finalizada, false) = false
      AND (
        ae.status IN ('em_rota', 'ocorrencia')
        OR (ae.status = 'aceita' AND ae.horario_inicio_real IS NOT NULL)
      )
  LOOP
    v_alocacoes := v_alocacoes + 1;
    v_cfg := public.f_geofence_config_efetiva(r.os_id, r.alocacao_id, r.cliente_id, NULL);
    v_tenant := COALESCE(r.tenant_id, public.current_tenant_id_safe());

    SELECT ptr.latitude, ptr.longitude,
           COALESCE(ptr.updated_at, ptr.captured_at, ptr.created_at)
      INTO v_lat, v_lng, v_last_ts
    FROM public.portal_tracking_realtime ptr
    WHERE ptr.alocacao_id = r.alocacao_id
       OR (r.os_id IS NOT NULL AND ptr.os_id = r.os_id)
    ORDER BY COALESCE(ptr.updated_at, ptr.captured_at, ptr.created_at) DESC NULLS LAST
    LIMIT 1;

    -- 1) GPS ausente
    v_gps_janela := COALESCE((v_cfg ->> 'gps_ausente_minutos')::int, 15);
    IF v_last_ts IS NULL OR v_last_ts < v_agora - make_interval(mins => v_gps_janela) THEN
      v_idade_min := CASE WHEN v_last_ts IS NULL THEN NULL ELSE EXTRACT(EPOCH FROM (v_agora - v_last_ts)) / 60 END;
      v_chave := format('watchdog:gps_ausente:%s:%s', r.alocacao_id, v_janela);
      PERFORM public.f_geofence_registrar_alerta_watchdog(
        'gps_ausente', r.alocacao_id, r.os_id, r.prestador_id, r.cliente_id, v_tenant,
        'media', 'GPS ausente',
        CASE WHEN v_idade_min IS NULL
          THEN 'Operação sem posição GPS registrada.'
          ELSE format('Última posição GPS há %s minutos (limite %s).', round(v_idade_min)::int, v_gps_janela)
        END,
        v_lat, v_lng, v_chave
      );
      v_gps := v_gps + 1; v_alertas := v_alertas + 1;
    END IF;

    IF v_lat IS NOT NULL AND v_lng IS NOT NULL THEN
      -- 2) Desvio de rota
      v_polyline := COALESCE(
        (SELECT o.rota_polyline FROM public.ordens_servico o WHERE o.id = r.os_id),
        (SELECT ae.rota_polyline FROM public.alocacoes_escala ae WHERE ae.id = r.alocacao_id)
      );
      v_dist := public.f_geo_distancia_polilinha_metros(v_lat, v_lng, v_polyline);

      IF v_dist IS NULL THEN
        SELECT min(public.f_geo_haversine_metros(v_lat, v_lng, rp.latitude::double precision, rp.longitude::double precision))
          INTO v_dist
        FROM public.rota_paradas rp
        WHERE (rp.alocacao_id = r.alocacao_id OR (r.os_id IS NOT NULL AND rp.os_id = r.os_id))
          AND rp.latitude IS NOT NULL AND rp.longitude IS NOT NULL;
      END IF;

      IF v_dist IS NOT NULL AND v_dist > COALESCE((v_cfg ->> 'desvio_rota_metros')::int, 500) THEN
        v_chave := format('watchdog:desvio_rota:%s:%s', r.alocacao_id, v_janela);
        PERFORM public.f_geofence_registrar_alerta_watchdog(
          'desvio_rota', r.alocacao_id, r.os_id, r.prestador_id, r.cliente_id, v_tenant,
          'alta', 'Desvio de rota',
          format('Veículo a %s m da rota planejada (limite %s m).',
            round(v_dist)::int, COALESCE((v_cfg ->> 'desvio_rota_metros')::int, 500)),
          v_lat, v_lng, v_chave
        );
        v_desvio := v_desvio + 1; v_alertas := v_alertas + 1;
      END IF;

      -- 4) Parada prolongada
      v_parada_janela := COALESCE((v_cfg ->> 'parada_prolongada_minutos')::int, 20);
      IF v_parada_janela > 0 THEN
        SELECT ptr.latitude, ptr.longitude,
               COALESCE(ptr.updated_at, ptr.captured_at, ptr.created_at)
          INTO v_prev_lat, v_prev_lng, v_prev_ts
        FROM public.portal_tracking_realtime ptr
        WHERE (ptr.alocacao_id = r.alocacao_id OR (r.os_id IS NOT NULL AND ptr.os_id = r.os_id))
          AND COALESCE(ptr.updated_at, ptr.captured_at, ptr.created_at)
              <= v_agora - make_interval(mins => v_parada_janela)
        ORDER BY COALESCE(ptr.updated_at, ptr.captured_at, ptr.created_at) DESC
        LIMIT 1;

        IF v_prev_lat IS NOT NULL AND v_prev_lng IS NOT NULL THEN
          v_dist_prev := public.f_geo_haversine_metros(v_prev_lat, v_prev_lng, v_lat, v_lng);

          SELECT min(public.f_geo_haversine_metros(v_lat, v_lng, rp.latitude::double precision, rp.longitude::double precision))
            INTO v_parada_prox
          FROM public.rota_paradas rp
          WHERE (rp.alocacao_id = r.alocacao_id OR (r.os_id IS NOT NULL AND rp.os_id = r.os_id))
            AND rp.latitude IS NOT NULL AND rp.longitude IS NOT NULL;

          IF v_dist_prev < 30
             AND (v_parada_prox IS NULL OR v_parada_prox > COALESCE((v_cfg ->> 'raio_entrega_metros')::int, 250)) THEN
            v_chave := format('watchdog:parada_prolongada:%s:%s', r.alocacao_id, v_janela);
            PERFORM public.f_geofence_registrar_alerta_watchdog(
              'parada_prolongada', r.alocacao_id, r.os_id, r.prestador_id, r.cliente_id, v_tenant,
              'media', 'Parada prolongada',
              format('Veículo parado há mais de %s minutos fora de um ponto de coleta/entrega.', v_parada_janela),
              v_lat, v_lng, v_chave
            );
            v_parada := v_parada + 1; v_alertas := v_alertas + 1;
          END IF;
        END IF;
      END IF;
    END IF;

    -- 3) Atraso de SLA
    IF r.os_id IS NOT NULL THEN
      SELECT o.status, o.previsao_termino, o.numero
        INTO v_os_status, v_os_previsao, v_os_numero
      FROM public.ordens_servico o
      WHERE o.id = r.os_id;

      v_tolerancia := COALESCE((v_cfg ->> 'atraso_tolerancia_minutos')::int, 15);
      v_previsao := public.f_geofence_parse_ts(v_os_previsao);

      IF v_previsao IS NOT NULL
         AND lower(COALESCE(v_os_status, '')) NOT IN
             ('finalizada', 'concluida', 'cancelada', 'entregue', 'faturada', 'encerrada')
         AND v_agora > v_previsao + make_interval(mins => v_tolerancia) THEN
        v_chave := format('watchdog:atraso_sla:%s:%s', r.alocacao_id, v_janela);
        PERFORM public.f_geofence_registrar_alerta_watchdog(
          'atraso_sla', r.alocacao_id, r.os_id, r.prestador_id, r.cliente_id, v_tenant,
          'alta', 'Atraso de SLA',
          format('OS %s com previsão %s vencida há mais de %s min.',
            COALESCE(v_os_numero, LEFT(r.os_id::text, 8)), v_os_previsao, v_tolerancia),
          v_lat, v_lng, v_chave
        );
        v_atraso := v_atraso + 1; v_alertas := v_alertas + 1;
      END IF;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'ok', true,
    'operacoes_avaliadas', v_alocacoes,
    'alertas', v_alertas,
    'gps_ausente', v_gps,
    'desvio_rota', v_desvio,
    'atraso_sla', v_atraso,
    'parada_prolongada', v_parada,
    'janela', v_janela
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_executar_watchdogs_geofence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_executar_watchdogs_geofence() TO authenticated, service_role;
