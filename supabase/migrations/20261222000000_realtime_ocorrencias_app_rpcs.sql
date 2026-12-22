-- ============================================================================
-- 20261222000000_realtime_ocorrencias_app_rpcs.sql
-- PROMPT 3 — Tempo real de "Problema na parada" / "Insucesso na devolução",
-- auditoria, Realtime, RPCs do App e reordenação atômica de paradas.
--
-- ✅ APLICADA EM PRODUÇÃO em 22/12/2026 (transação única, pg/DATABASE_URL).
-- Arquivo idempotente (pode ser reexecutado com segurança).
-- Revisão pré-aplicação: chave vazia/NULL nunca casa idempotency_keys;
-- f_reordenar_paradas_app permite coleta+entrega com sequencia=1 (bloqueia
-- duplicidade apenas em sequência > 1); bucket mantém imagens e adiciona áudio
-- (.m4a/.aac/.mp3/.wav/.ogg/.amr/.opus/.webm/.3gpp).
--
-- Cobertura (comprovada no Passo 1 — READ ONLY):
--   1. Supabase Realtime: publica `driver_incidents`, `operation_timeline_events`
--      (e garante `ocorrencias` e `rota_paradas`). `parada_ocorrencias` só é
--      publicada se existir (tabela ausente em produção).
--   2. Bucket privado `driver-evidence`: libera MIME types de áudio além de
--      imagem (hoje o bucket aceita apenas image/jpeg|png|webp|gif, o que
--      bloqueia upload de áudio .m4a/.aac/.mp3/.wav/.ogg/.amr/.opus/.webm).
--   3. `f_buscar_operacoes_motorista`: adiciona no top-level `etapa_atual`
--      (espelho de metadata.app_motorista.etapa_atual) e o total canônico do
--      prestador (`valor_prestador`/`valor_prestador_base`/`valor_total_prestador`).
--      A base já inclui operações finalizadas do dia (filtra apenas
--      cancelada/recusada) e `finalizada`/`data_finalizacao`.
--   4. `f_atualizar_etapa_app`: idempotência robusta por histórico
--      (`metadata.app_motorista.idempotency_keys`, últimos 50). Reenvio da
--      mesma `p_idempotency_key` devolve `success:true`, `idempotent:true`,
--      `duplicada:true` (inclusive após a operação finalizada/avançada), em vez
--      de `TRANSICAO_INVALIDA`/`OPERACAO_FINALIZADA`. Erros de transição
--      passam a devolver também `status`, `finalizada`, `etapa_atual`.
--   5. `f_reordenar_paradas_app`: RPC transacional atômica para a reordenação
--      de paradas. Observação: NÃO existe UNIQUE em (rota_id, sequencia) em
--      produção (apenas índices não-únicos), porém o cliente atual faz o
--      reordenamento em duas passadas — esta RPC elimina o risco de queda de
--      rede no meio do processo e registra `metadata.reordenacao` no formato
--      real usado pelo App ({ motivo, sequencias, registrado_em, nova_sequencia }).
-- ============================================================================

-- 1) Realtime — publicar tabelas necessárias (idempotente) -------------------
DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'ocorrencias',
    'driver_incidents',
    'rota_paradas',
    'operation_timeline_events'
  ]
  LOOP
    IF to_regclass(format('public.%I', v_table)) IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
      END IF;
    END IF;
  END LOOP;

  -- Tabela opcional do App: só publica se existir neste ambiente.
  IF to_regclass('public.parada_ocorrencias') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'parada_ocorrencias'
    ) THEN
      EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.parada_ocorrencias';
    END IF;
  END IF;
END $$;

-- 2) Bucket privado driver-evidence — permitir áudio (além das imagens) ------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE name = 'driver-evidence') THEN
    UPDATE storage.buckets
    SET allowed_mime_types = ARRAY[
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'audio/mp4',
      'audio/x-m4a',
      'audio/m4a',
      'audio/aac',
      'audio/x-aac',
      'audio/mpeg',
      'audio/mp3',
      'audio/wav',
      'audio/x-wav',
      'audio/wave',
      'audio/ogg',
      'audio/x-ogg',
      'audio/amr',
      'audio/amr-wb',
      'audio/opus',
      'audio/webm',
      'audio/3gpp',
      'audio/3gpp2'
    ]::text[]
    WHERE name = 'driver-evidence';
  END IF;
END $$;

-- 3) f_buscar_operacoes_motorista — etapa_atual top-level + total canônico ---
CREATE OR REPLACE FUNCTION public.f_buscar_operacoes_motorista(p_auth_user_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_base jsonb;
  v_ops jsonb;
BEGIN
  v_base := public.f_buscar_operacoes_motorista_base(p_auth_user_id);

  IF COALESCE((v_base ->> 'success')::boolean, false) IS NOT TRUE THEN
    RETURN v_base;
  END IF;

  SELECT jsonb_agg(
    op || jsonb_build_object(
      'origem_cidade', COALESCE(
        NULLIF(op ->> 'origem_cidade', ''),
        NULLIF(op #>> '{metadata,origem_cidade}', ''),
        NULLIF(op #>> '{endereco_origem,cidade}', ''),
        NULLIF(op ->> 'origem', '')
      ),
      'origem_bairro', COALESCE(
        NULLIF(op ->> 'origem_bairro', ''),
        NULLIF(op #>> '{metadata,origem_bairro}', ''),
        NULLIF(op #>> '{endereco_origem,bairro}', '')
      ),
      'destino_cidade', COALESCE(
        NULLIF(op ->> 'destino_cidade', ''),
        NULLIF(op #>> '{metadata,destino_cidade}', ''),
        NULLIF(op #>> '{endereco_destino,cidade}', ''),
        NULLIF(op ->> 'destino', '')
      ),
      'destino_bairro', COALESCE(
        NULLIF(op ->> 'destino_bairro', ''),
        NULLIF(op #>> '{metadata,destino_bairro}', ''),
        NULLIF(op #>> '{endereco_destino,bairro}', '')
      ),
      -- Etapa atual top-level (espelho de metadata.app_motorista.etapa_atual)
      'etapa_atual', COALESCE(
        NULLIF(op #>> '{metadata,app_motorista,etapa_atual}', ''),
        ''
      ),
      -- Total canônico do prestador: repasse final > totals.prestador.total >
      -- coluna canônica valor_prestador > valor_repasse (base).
      'valor_prestador', COALESCE(
        NULLIF(op #>> '{metadata,repasse,valor_final}', '')::numeric,
        NULLIF(op #>> '{metadata,totals,prestador,total}', '')::numeric,
        ae.valor_prestador,
        NULLIF(op ->> 'valor_repasse', '')::numeric,
        0
      ),
      'valor_prestador_base', COALESCE(
        NULLIF(op ->> 'valor_repasse', '')::numeric,
        ae.valor_repasse,
        0
      ),
      'valor_total_prestador', COALESCE(
        NULLIF(op #>> '{metadata,repasse,valor_final}', '')::numeric,
        NULLIF(op #>> '{metadata,totals,prestador,total}', '')::numeric,
        ae.valor_prestador,
        ae.valor_total,
        NULLIF(op ->> 'valor_repasse', '')::numeric,
        0
      )
    )
    ORDER BY (op ->> 'data_escala') DESC NULLS LAST, (op ->> 'created_at') DESC
  ) INTO v_ops
  FROM jsonb_array_elements(COALESCE(v_base -> 'operacoes', '[]'::jsonb)) AS op
  LEFT JOIN public.alocacoes_escala ae
    ON ae.id = NULLIF(op ->> 'id', '')::uuid;

  RETURN v_base || jsonb_build_object('operacoes', COALESCE(v_ops, '[]'::jsonb));
END;
$function$;

-- 4) f_atualizar_etapa_app — idempotência histórica + status autoritativo ----
CREATE OR REPLACE FUNCTION public.f_atualizar_etapa_app(
  p_alocacao_id uuid,
  p_etapa text,
  p_payload jsonb DEFAULT '{}'::jsonb,
  p_idempotency_key text DEFAULT ''::text,
  p_auth_user_id uuid DEFAULT NULL::uuid
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_authenticated_uid UUID;
    v_prestador_id UUID;
    v_alocacao RECORD;
    v_etapa_atual TEXT;
    v_ultima_idempotency TEXT;
    v_idempotency_keys JSONB;
    v_updated_meta JSONB;
    v_app_meta JSONB;
    v_status_update TEXT;
    v_allowed BOOLEAN;
    v_event_id UUID;
    v_tenant_id UUID;
    v_os_id TEXT;
    v_finalizada BOOLEAN;
    v_idem_key TEXT;
BEGIN
    v_authenticated_uid := auth.uid();
    IF v_authenticated_uid IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'USUARIO_NAO_AUTENTICADO');
    END IF;

    IF p_auth_user_id IS NOT NULL AND p_auth_user_id <> v_authenticated_uid THEN
        RETURN jsonb_build_object('success', false, 'error', 'AUTH_USER_ID_INVALIDO');
    END IF;

    SELECT id INTO v_prestador_id
    FROM public.prestadores
    WHERE auth_user_id = v_authenticated_uid;

    IF v_prestador_id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'PRESTADOR_NAO_ENCONTRADO');
    END IF;

    SELECT ae.*,
           ae.metadata->'app_motorista'->>'etapa_atual' AS etapa_atual,
           ae.metadata->'app_motorista'->>'ultima_idempotency' AS ultima_idempotency
    INTO v_alocacao
    FROM public.alocacoes_escala ae
    WHERE ae.id = p_alocacao_id;

    IF v_alocacao.id IS NULL THEN
        RETURN jsonb_build_object('success', false, 'error', 'ALOCACAO_NAO_ENCONTRADA');
    END IF;

    IF v_alocacao.prestador_id IS DISTINCT FROM v_prestador_id THEN
        RETURN jsonb_build_object('success', false, 'error', 'ALOCACAO_OUTRO_PRESTADOR');
    END IF;

    v_tenant_id := v_alocacao.tenant_id;
    v_os_id := v_alocacao.ordem_servico_id;
    v_etapa_atual := COALESCE(v_alocacao.etapa_atual, '');
    v_ultima_idempotency := COALESCE(v_alocacao.ultima_idempotency, '');
    v_idem_key := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
    v_idempotency_keys := CASE
      WHEN jsonb_typeof(v_alocacao.metadata->'app_motorista'->'idempotency_keys') = 'array'
        THEN v_alocacao.metadata->'app_motorista'->'idempotency_keys'
      ELSE '[]'::jsonb
    END;
    v_finalizada := (v_alocacao.status = 'concluida')
      OR COALESCE((v_alocacao.metadata->'app_motorista'->>'servico_finalizado')::boolean, false);

    -- IDEMPOTÊNCIA (antes de cancelada/finalizada/transição): reenvio da mesma
    -- chave devolve success:true/idempotent/duplicada em vez de erro.
    -- Chave vazia/NULL (ou só espaços) NUNCA casa com o histórico.
    IF v_idem_key IS NOT NULL THEN
        IF v_idem_key = v_ultima_idempotency
           OR EXISTS (
             SELECT 1
             FROM jsonb_array_elements_text(v_idempotency_keys) AS k(valor)
             WHERE k.valor <> '' AND k.valor = v_idem_key
           )
        THEN
            RETURN jsonb_build_object(
                'success', true,
                'message', 'Etapa já registrada (idempotente).',
                'etapa', p_etapa,
                'etapa_atual', v_etapa_atual,
                'status', v_alocacao.status,
                'finalizada', v_finalizada,
                'idempotent', true,
                'duplicada', true
            );
        END IF;
    END IF;

    IF v_alocacao.status IN ('cancelada', 'recusada') THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'OPERACAO_CANCELADA',
            'etapa_atual', v_etapa_atual,
            'status', v_alocacao.status,
            'finalizada', v_finalizada
        );
    END IF;

    IF v_finalizada THEN
        RETURN jsonb_build_object(
            'success', false,
            'error', 'OPERACAO_FINALIZADA',
            'etapa_atual', v_etapa_atual,
            'status', v_alocacao.status,
            'finalizada', v_finalizada,
            'data_finalizacao', v_alocacao.data_finalizacao
        );
    END IF;

    v_allowed := false;

    IF v_etapa_atual = '' AND p_etapa = 'viagem_aceita' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'viagem_aceita' AND p_etapa = 'cheguei_coleta' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'cheguei_coleta' AND p_etapa = 'carregamento_iniciado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'carregamento_iniciado' AND p_etapa = 'carregamento_finalizado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'carregamento_finalizado' AND p_etapa IN ('romaneio_informado', 'foto_romaneio', 'km_inicial_informado', 'saiu_em_rota') THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'romaneio_informado' AND p_etapa IN ('foto_romaneio', 'km_inicial_informado') THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'foto_romaneio' AND p_etapa = 'km_inicial_informado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'km_inicial_informado' AND p_etapa = 'saiu_em_rota' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'saiu_em_rota' AND p_etapa = 'chegou_entrega' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'chegou_entrega' AND p_etapa = 'descarregamento_iniciado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'descarregamento_iniciado' AND p_etapa = 'descarga_finalizada' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'descarga_finalizada' AND p_etapa = 'km_final_informado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'km_final_informado' AND p_etapa = 'assinatura_capturada' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'assinatura_capturada' AND p_etapa = 'pod_registrado' THEN v_allowed := true; END IF;
    IF v_etapa_atual = 'pod_registrado' AND p_etapa = 'servico_finalizado' THEN v_allowed := true; END IF;

    IF NOT v_allowed THEN
        RETURN jsonb_build_object(
            'success', false, 'error', 'TRANSICAO_INVALIDA',
            'message', format('de "%s" para "%s"', v_etapa_atual, p_etapa),
            'etapa_atual', v_etapa_atual,
            'etapa_solicitada', p_etapa,
            'status', v_alocacao.status,
            'finalizada', v_finalizada
        );
    END IF;

    IF p_etapa = 'servico_finalizado' THEN
        IF NOT (v_alocacao.metadata->'app_motorista'->>'pod_registrado')::BOOLEAN = true THEN
            RETURN jsonb_build_object(
                'success', false, 'error', 'FINALIZACAO_SEM_POD',
                'message', 'Operação não pode ser finalizada sem POD registrado.'
            );
        END IF;
    END IF;

    IF p_etapa = 'pod_registrado' AND NOT public.f_validar_pod_operacao(p_alocacao_id, v_authenticated_uid, v_prestador_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'POD_EVIDENCIA_OBRIGATORIA', 'message', 'POD exige evidencia valida (fotos/assinatura/recebedor) para esta operacao.');
    END IF;
    IF p_etapa = 'servico_finalizado' AND NOT public.f_validar_pod_operacao(p_alocacao_id, v_authenticated_uid, v_prestador_id) THEN
        RETURN jsonb_build_object('success', false, 'error', 'POD_EVIDENCIA_OBRIGATORIA', 'message', 'Finalizacao exige POD valido.');
    END IF;

    v_app_meta := COALESCE(v_alocacao.metadata->'app_motorista', '{}'::JSONB);

    v_app_meta := jsonb_set(v_app_meta, '{etapa_atual}', to_jsonb(p_etapa));
    v_app_meta := jsonb_set(v_app_meta, '{ultima_acao}', to_jsonb(p_etapa));
    v_app_meta := jsonb_set(v_app_meta, '{atualizado_por_app}', 'true'::JSONB);

    IF v_idem_key IS NOT NULL THEN
        -- histórico limitado (últimas 50 chaves) para idempotência de retries
        -- antigos da fila offline do App.
        IF NOT EXISTS (
          SELECT 1
          FROM jsonb_array_elements_text(v_idempotency_keys) AS k(valor)
          WHERE k.valor = v_idem_key
        ) THEN
            v_idempotency_keys := v_idempotency_keys || to_jsonb(v_idem_key);
        END IF;

        IF jsonb_array_length(v_idempotency_keys) > 50 THEN
            v_idempotency_keys := COALESCE((
              SELECT jsonb_agg(x.valor ORDER BY x.ord DESC)
              FROM (
                SELECT valor, ord
                FROM jsonb_array_elements_text(v_idempotency_keys) WITH ORDINALITY AS t(valor, ord)
                ORDER BY ord DESC
                LIMIT 50
              ) x
            ), '[]'::jsonb);
        END IF;

        v_app_meta := jsonb_set(v_app_meta, '{idempotency_keys}', v_idempotency_keys, true);
        v_app_meta := jsonb_set(v_app_meta, '{ultima_idempotency}', to_jsonb(v_idem_key));
    END IF;

    IF p_payload IS NOT NULL AND p_payload <> '{}'::JSONB THEN
        v_app_meta := v_app_meta || p_payload;
    END IF;

    v_updated_meta := COALESCE(v_alocacao.metadata, '{}'::JSONB);
    v_updated_meta := jsonb_set(v_updated_meta, '{app_motorista}', v_app_meta);

    v_status_update := NULL;

    IF p_etapa = 'viagem_aceita' THEN
        v_status_update := 'aceita';
    ELSIF p_etapa = 'cheguei_coleta' THEN
        v_status_update := 'em_rota';
    ELSIF p_etapa = 'servico_finalizado' THEN
        v_status_update := 'concluida';
    END IF;

    UPDATE public.alocacoes_escala SET
        metadata = v_updated_meta,
        status = COALESCE(v_status_update, status),
        aceite_prestador = CASE WHEN p_etapa = 'viagem_aceita' THEN true ELSE aceite_prestador END,
        data_aceite = CASE WHEN p_etapa = 'viagem_aceita' THEN NOW() ELSE data_aceite END,
        horario_inicio_real = CASE WHEN p_etapa = 'cheguei_coleta' THEN NOW() ELSE horario_inicio_real END,
        horario_fim_real = CASE WHEN p_etapa = 'servico_finalizado' THEN NOW() ELSE horario_fim_real END,
        finalizada = CASE WHEN p_etapa = 'servico_finalizado' THEN true ELSE finalizada END,
        data_finalizacao = CASE WHEN p_etapa = 'servico_finalizado' THEN NOW() ELSE data_finalizacao END,
        updated_at = NOW()
    WHERE id = p_alocacao_id
      AND prestador_id = v_prestador_id;

    v_event_id := gen_random_uuid();

    INSERT INTO public.eventos_oficiais (
        id, tenant_id, event_type, entity_type, entity_id, entity_number,
        status, source, created_by, visibility, payload, metadata,
        created_at, processed_at, version, retry_count
    ) VALUES (
        v_event_id,
        v_tenant_id,
        CASE
            WHEN p_etapa = 'viagem_aceita' THEN 'operation_accepted'
            WHEN p_etapa = 'cheguei_coleta' THEN 'arrived_pickup'
            WHEN p_etapa = 'carregamento_iniciado' THEN 'loading_started'
            WHEN p_etapa = 'carregamento_finalizado' THEN 'loading_finished'
            WHEN p_etapa = 'romaneio_informado' THEN 'romaneio_informado'
            WHEN p_etapa = 'foto_romaneio' THEN 'romaneio_foto'
            WHEN p_etapa = 'km_inicial_informado' THEN 'km_registered'
            WHEN p_etapa = 'saiu_em_rota' THEN 'route_started'
            WHEN p_etapa = 'chegou_entrega' THEN 'arrived_delivery'
            WHEN p_etapa = 'descarregamento_iniciado' THEN 'unloading_started'
            WHEN p_etapa = 'descarga_finalizada' THEN 'unloading_finished'
            WHEN p_etapa = 'km_final_informado' THEN 'km_final'
            WHEN p_etapa = 'assinatura_capturada' THEN 'signature_captured'
            WHEN p_etapa = 'pod_registrado' THEN 'pod_sent'
            WHEN p_etapa = 'servico_finalizado' THEN 'operation_finished'
            ELSE p_etapa
        END,
        'alocacao',
        p_alocacao_id,
        v_os_id,
        COALESCE(v_status_update, 'em_andamento'),
        'app_motorista',
        v_prestador_id,
        'internal',
        jsonb_build_object(
            'etapa', p_etapa,
            'etapa_anterior', v_etapa_atual,
            'payload', p_payload,
            'idempotency_key', p_idempotency_key
        ),
        jsonb_build_object(
            'app_motorista', v_app_meta,
            'prestador_id', v_prestador_id
        ),
        NOW(),
        NULL,
        '1.0',
        0
    );

    INSERT INTO public.operation_timeline_events (
        id, operation_id, driver_id, type, title, metadata, event_time, created_at
    ) VALUES (
        v_event_id,
        p_alocacao_id::TEXT,
        v_prestador_id::TEXT,
        CASE
            WHEN p_etapa = 'viagem_aceita' THEN 'operation_accepted'
            WHEN p_etapa = 'cheguei_coleta' THEN 'arrived_pickup'
            WHEN p_etapa = 'carregamento_iniciado' THEN 'loading_started'
            WHEN p_etapa = 'carregamento_finalizado' THEN 'loading_finished'
            WHEN p_etapa = 'saiu_em_rota' THEN 'route_started'
            WHEN p_etapa = 'chegou_entrega' THEN 'arrived_delivery'
            WHEN p_etapa = 'descarregamento_iniciado' THEN 'unloading_started'
            WHEN p_etapa = 'descarga_finalizada' THEN 'unloading_finished'
            WHEN p_etapa = 'assinatura_capturada' THEN 'signature_captured'
            WHEN p_etapa = 'pod_registrado' THEN 'pod_sent'
            WHEN p_etapa = 'servico_finalizado' THEN 'operation_finished'
            ELSE p_etapa
        END,
        p_etapa,
        jsonb_build_object('etapa', p_etapa, 'payload', p_payload),
        NOW(),
        NOW()
    );

    RETURN jsonb_build_object(
        'success', true,
        'message', 'Etapa avançada com sucesso.',
        'etapa', p_etapa,
        'etapa_anterior', v_etapa_atual,
        'etapa_atual', p_etapa,
        'status', COALESCE(v_status_update, v_alocacao.status),
        'finalizada', (p_etapa = 'servico_finalizado') OR v_finalizada,
        'event_id', v_event_id,
        'idempotent', false,
        'duplicada', false
    );
END;
$function$;

-- 5) f_reordenar_paradas_app — reordenação atômica server-side (App) ---------
CREATE OR REPLACE FUNCTION public.f_reordenar_paradas_app(
  p_alocacao_id uuid,
  p_ordem jsonb,
  p_motivo text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_prestador_id UUID;
  v_itens JSONB;
  v_mapa JSONB;
  v_total INT;
  v_agora TEXT;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'USUARIO_NAO_AUTENTICADO');
  END IF;

  SELECT id INTO v_prestador_id
  FROM public.prestadores
  WHERE auth_user_id = auth.uid();

  IF v_prestador_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'PRESTADOR_NAO_ENCONTRADO');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.alocacoes_escala ae
    WHERE ae.id = p_alocacao_id AND ae.prestador_id = v_prestador_id
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'ALOCACAO_NAO_PERTENCE_AO_PRESTADOR');
  END IF;

  IF p_ordem IS NULL OR jsonb_typeof(p_ordem) NOT IN ('array', 'object') THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDEM_INVALIDA');
  END IF;

  -- Aceita [{id|parada_id, sequencia|nova_sequencia}] OU { "<parada_id>": sequencia }.
  IF jsonb_typeof(p_ordem) = 'array' THEN
    SELECT jsonb_agg(
      jsonb_build_object(
        'parada_id', COALESCE(e ->> 'parada_id', e ->> 'id'),
        'sequencia', (COALESCE(e ->> 'sequencia', e ->> 'nova_sequencia'))::int
      )
    )
    INTO v_itens
    FROM jsonb_array_elements(p_ordem) AS e;
  ELSE
    SELECT jsonb_agg(
      jsonb_build_object('parada_id', key, 'sequencia', value::int)
    )
    INTO v_itens
    FROM jsonb_each_text(p_ordem);
  END IF;

  IF v_itens IS NULL OR jsonb_array_length(v_itens) = 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'ORDEM_VAZIA');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(v_itens) AS x
    WHERE COALESCE(x ->> 'parada_id', '') !~*
          '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       OR COALESCE(x ->> 'sequencia', '') !~ '^[0-9]+$'
       OR (x ->> 'sequencia')::int <= 0
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'ITEM_INVALIDO');
  END IF;

  -- Coleta e primeira entrega podem compartilhar sequencia = 1 (ex.:
  -- ALOC-20261215-0004: coleta seq 1 + entrega seq 1). Só bloqueia duplicidade
  -- em sequências > 1.
  IF EXISTS (
    SELECT 1
    FROM (
      SELECT (x ->> 'parada_id')::uuid AS parada_id, (x ->> 'sequencia')::int AS sequencia
      FROM jsonb_array_elements(v_itens) AS x
    ) s
    WHERE s.sequencia > 1
    GROUP BY s.sequencia
    HAVING COUNT(*) > 1
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'SEQUENCIA_DUPLICADA');
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(v_itens) AS x(parada_id uuid, sequencia int)
    LEFT JOIN public.rota_paradas rp
      ON rp.id = x.parada_id AND rp.alocacao_id = p_alocacao_id
    WHERE rp.id IS NULL
  ) THEN
    RETURN jsonb_build_object('success', false, 'error', 'PARADA_NAO_PERTENCE_A_ALOCACAO');
  END IF;

  SELECT jsonb_object_agg((x ->> 'parada_id'), (x ->> 'sequencia')::int)
  INTO v_mapa
  FROM jsonb_array_elements(v_itens) AS x;

  v_total := jsonb_array_length(v_itens);
  v_agora := to_char((NOW() AT TIME ZONE 'America/Sao_Paulo'), 'YYYY-MM-DD"T"HH24:MI:SS.MS');

  BEGIN
    -- Passada 1: afasta as sequências para evitar colisão em futuras UNIQUEs.
    UPDATE public.rota_paradas rp
    SET sequencia = x.sequencia + 1000000,
        metadata = jsonb_set(
          COALESCE(rp.metadata, '{}'::jsonb),
          '{__reord_sequencia_anterior}',
          to_jsonb(rp.sequencia),
          true
        )
    FROM jsonb_to_recordset(v_itens) AS x(parada_id uuid, sequencia int)
    WHERE rp.id = x.parada_id
      AND rp.alocacao_id = p_alocacao_id;

    -- Passada 2: aplica a sequência final e registra metadata.reordenacao
    -- (formato real do App: motivo, sequencias, registrado_em, nova_sequencia).
    UPDATE public.rota_paradas rp
    SET sequencia = x.sequencia,
        metadata = (
          CASE
            WHEN (rp.metadata ->> '__reord_sequencia_anterior')::int IS DISTINCT FROM x.sequencia
              OR rp.metadata ? 'reordenacao'
            THEN jsonb_set(
              (rp.metadata - '__reord_sequencia_anterior'),
              '{reordenacao}',
              COALESCE(rp.metadata -> 'reordenacao', '{}'::jsonb) || jsonb_build_object(
                'motivo', COALESCE(NULLIF(p_motivo, ''), rp.metadata -> 'reordenacao' ->> 'motivo'),
                'registrado_em', v_agora,
                'sequencias', COALESCE(v_mapa, rp.metadata -> 'reordenacao' -> 'sequencias'),
                'nova_sequencia', x.sequencia
              ),
              true
            )
            ELSE rp.metadata - '__reord_sequencia_anterior'
          END
        ),
        updated_at = NOW()
    FROM jsonb_to_recordset(v_itens) AS x(parada_id uuid, sequencia int)
    WHERE rp.id = x.parada_id
      AND rp.alocacao_id = p_alocacao_id;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'REORDENACAO_FALHOU',
      'message', SQLERRM
    );
  END;

  RETURN jsonb_build_object(
    'success', true,
    'alocacao_id', p_alocacao_id,
    'atualizadas', v_total,
    'sequencias', v_mapa,
    'registrado_em', v_agora
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_reordenar_paradas_app(uuid, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_reordenar_paradas_app(uuid, jsonb, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
