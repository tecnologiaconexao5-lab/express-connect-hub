-- ============================================================================
-- ETAPA 2 — Ledger Unificado de Alertas de Geofencing, Autorização de
-- Exceções e Painel na Torre de Controle (Conexão Express TMS)
--
-- Continua a FASE 0 + FASE 1 (geofence_configuracoes + f_geofence_config_efetiva)
-- sem duplicar tabelas/fluxos existentes.
--
-- 100% idempotente. Não remove dados. Executar em transação (script
-- scripts/_apply_geofence_etapa2.cjs).
-- ============================================================================

-- ============================================================================
-- 1. EXTENSÃO DO POD — auditoria geográfica da baixa (entregas_protocolo)
-- ============================================================================

ALTER TABLE public.entregas_protocolo
  ADD COLUMN IF NOT EXISTS distancia_parada_metros numeric(10,2) NULL;
ALTER TABLE public.entregas_protocolo
  ADD COLUMN IF NOT EXISTS fora_geofence boolean NOT NULL DEFAULT false;
ALTER TABLE public.entregas_protocolo
  ADD COLUMN IF NOT EXISTS justificativa_geofence text NULL;
ALTER TABLE public.entregas_protocolo
  ADD COLUMN IF NOT EXISTS autorizacao_geofence_id uuid NULL;

CREATE INDEX IF NOT EXISTS idx_entregas_protocolo_fora_geofence
  ON public.entregas_protocolo (fora_geofence)
  WHERE fora_geofence = true;

-- ============================================================================
-- 2. AUTORIZAÇÕES DE EXCEÇÃO DE GEOFENCING
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.geofence_autorizacoes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid DEFAULT public.current_tenant_id_safe(),
  os_id uuid NULL,
  alocacao_id uuid NULL,
  parada_id uuid NULL,
  prestador_id uuid NOT NULL,
  tipo_evento text NOT NULL,
  status text NOT NULL DEFAULT 'solicitada',
  latitude double precision NULL,
  longitude double precision NULL,
  precisao_metros numeric(10,2) NULL,
  distancia_metros numeric(10,2) NULL,
  raio_configurado_metros integer NULL,
  justificativa_motorista text NOT NULL,
  operador_id uuid NULL,
  operador_nome text NULL,
  parecer_torre text NULL,
  idempotency_key text UNIQUE,
  solicitado_em timestamptz NOT NULL DEFAULT now(),
  respondido_em timestamptz NULL,
  expira_em timestamptz NOT NULL DEFAULT (now() + interval '2 hours')
);

-- Idempotência defensiva caso a tabela exista parcialmente.
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS tenant_id uuid DEFAULT public.current_tenant_id_safe();
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS os_id uuid;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS alocacao_id uuid;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS parada_id uuid;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS prestador_id uuid;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS tipo_evento text;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS status text DEFAULT 'solicitada';
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS latitude double precision;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS longitude double precision;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS precisao_metros numeric(10,2);
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS distancia_metros numeric(10,2);
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS raio_configurado_metros integer;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS justificativa_motorista text;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS operador_id uuid;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS operador_nome text;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS parecer_torre text;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS idempotency_key text;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS solicitado_em timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS respondido_em timestamptz;
ALTER TABLE public.geofence_autorizacoes ADD COLUMN IF NOT EXISTS expira_em timestamptz NOT NULL DEFAULT (now() + interval '2 hours');

DO $ga_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.geofence_autorizacoes'::regclass
      AND conname = 'geofence_autorizacoes_tipo_evento_check'
  ) THEN
    ALTER TABLE public.geofence_autorizacoes
      ADD CONSTRAINT geofence_autorizacoes_tipo_evento_check
      CHECK (tipo_evento IN ('chegada_coleta', 'chegada_entrega', 'baixa_entrega'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.geofence_autorizacoes'::regclass
      AND conname = 'geofence_autorizacoes_status_check'
  ) THEN
    ALTER TABLE public.geofence_autorizacoes
      ADD CONSTRAINT geofence_autorizacoes_status_check
      CHECK (status IN ('solicitada', 'aprovada', 'negada', 'expirada'));
  END IF;
END;
$ga_constraints$;

DROP INDEX IF EXISTS public.uq_geofence_autorizacoes_idempotency_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_geofence_autorizacoes_idempotency_key
  ON public.geofence_autorizacoes (idempotency_key);

CREATE INDEX IF NOT EXISTS idx_geofence_autorizacoes_tenant_status
  ON public.geofence_autorizacoes (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_geofence_autorizacoes_os
  ON public.geofence_autorizacoes (os_id);
CREATE INDEX IF NOT EXISTS idx_geofence_autorizacoes_alocacao
  ON public.geofence_autorizacoes (alocacao_id);
CREATE INDEX IF NOT EXISTS idx_geofence_autorizacoes_prestador
  ON public.geofence_autorizacoes (prestador_id);

-- ============================================================================
-- 3. LEDGER UNIFICADO E DEDUPLICADO DE ALERTAS OPERACIONAIS
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.operacao_alertas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid DEFAULT public.current_tenant_id_safe(),
  os_id uuid NULL,
  alocacao_id uuid NULL,
  parada_id uuid NULL,
  prestador_id uuid NULL,
  cliente_id uuid NULL,
  tipo text NOT NULL,
  severidade text NOT NULL DEFAULT 'media',
  status text NOT NULL DEFAULT 'aberto',
  titulo text NOT NULL,
  descricao text NULL,
  latitude double precision NULL,
  longitude double precision NULL,
  precisao_metros numeric(10,2) NULL,
  distancia_metros numeric(10,2) NULL,
  autorizacao_id uuid NULL REFERENCES public.geofence_autorizacoes(id) ON DELETE SET NULL,
  operador_responsavel text NULL,
  observacao_tratativa text NULL,
  resolvido_em timestamptz NULL,
  chave_dedup text UNIQUE,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotência defensiva caso a tabela exista parcialmente.
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS tenant_id uuid DEFAULT public.current_tenant_id_safe();
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS os_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS alocacao_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS parada_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS prestador_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS cliente_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS tipo text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS severidade text DEFAULT 'media';
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS status text DEFAULT 'aberto';
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS titulo text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS descricao text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS latitude double precision;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS longitude double precision;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS precisao_metros numeric(10,2);
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS distancia_metros numeric(10,2);
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS autorizacao_id uuid;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS operador_responsavel text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS observacao_tratativa text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS resolvido_em timestamptz;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS chave_dedup text;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.operacao_alertas ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $oa_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.operacao_alertas'::regclass
      AND conname = 'operacao_alertas_severidade_check'
  ) THEN
    ALTER TABLE public.operacao_alertas
      ADD CONSTRAINT operacao_alertas_severidade_check
      CHECK (severidade IN ('baixa', 'media', 'alta', 'critica'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.operacao_alertas'::regclass
      AND conname = 'operacao_alertas_status_check'
  ) THEN
    ALTER TABLE public.operacao_alertas
      ADD CONSTRAINT operacao_alertas_status_check
      CHECK (status IN ('aberto', 'em_tratativa', 'resolvido', 'ignorado'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.operacao_alertas'::regclass
      AND conname = 'operacao_alertas_autorizacao_id_fkey'
  ) THEN
    ALTER TABLE public.operacao_alertas
      ADD CONSTRAINT operacao_alertas_autorizacao_id_fkey
      FOREIGN KEY (autorizacao_id) REFERENCES public.geofence_autorizacoes(id) ON DELETE SET NULL;
  END IF;
END;
$oa_constraints$;

DROP INDEX IF EXISTS public.uq_operacao_alertas_chave_dedup;
CREATE UNIQUE INDEX IF NOT EXISTS uq_operacao_alertas_chave_dedup
  ON public.operacao_alertas (chave_dedup);

CREATE INDEX IF NOT EXISTS idx_operacao_alertas_tenant_status
  ON public.operacao_alertas (tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_operacao_alertas_os
  ON public.operacao_alertas (os_id);
CREATE INDEX IF NOT EXISTS idx_operacao_alertas_alocacao
  ON public.operacao_alertas (alocacao_id);
CREATE INDEX IF NOT EXISTS idx_operacao_alertas_tipo
  ON public.operacao_alertas (tipo);
CREATE INDEX IF NOT EXISTS idx_operacao_alertas_created
  ON public.operacao_alertas (created_at DESC);

CREATE OR REPLACE FUNCTION public.f_operacao_alertas_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_operacao_alertas_updated_at ON public.operacao_alertas;
CREATE TRIGGER trg_operacao_alertas_updated_at
  BEFORE UPDATE ON public.operacao_alertas
  FOR EACH ROW
  EXECUTE FUNCTION public.f_operacao_alertas_set_updated_at();

-- ============================================================================
-- 4. RPC: f_registrar_evento_geofence(p_payload jsonb)
--    Registra evento/alerta com deduplicação (chave_dedup) e espelha marco
--    em eventos_oficiais. Retorna estado do evento (fora/não fora do raio).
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
BEGIN
  -- Casts tolerantes: só converte quando o texto for um UUID válido.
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

  -- Define fora do raio: explícito no payload ou derivado (distância > raio).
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
    -- Evento de chegada/baixa normal: não gera alerta (apenas marco oficial).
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

  -- Espelha marco em eventos_oficiais (fonte única de eventos). Evita duplicar
  -- quando a linha apenas foi atualizada pela deduplicação.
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

  RETURN jsonb_build_object(
    'ok', true,
    'alerta_id', v_alerta_id,
    'fora_geofence', v_fora,
    'modo_fora_raio', v_modo,
    'exigir_autorizacao_torre', v_exigir
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_registrar_evento_geofence(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_registrar_evento_geofence(jsonb) TO authenticated, service_role;

-- ============================================================================
-- 5. RPC: f_solicitar_excecao_geofence(p_payload jsonb)
--    Cria/retorna solicitação idempotente + alerta excecao_solicitada.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_solicitar_excecao_geofence(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_os uuid;
  v_alocacao uuid;
  v_parada uuid;
  v_prestador uuid;
  v_cliente uuid;
  v_tenant uuid;
  v_tipo text := COALESCE(NULLIF(btrim(p_payload ->> 'tipo_evento'), ''), 'baixa_entrega');
  v_justificativa text := NULLIF(btrim(p_payload ->> 'justificativa_motorista'), '');
  v_lat double precision;
  v_lng double precision;
  v_precisao numeric;
  v_distancia numeric;
  v_raio integer;
  v_idem text;
  v_auth_id uuid;
  v_status text;
  v_alerta_id uuid;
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

  IF v_prestador IS NULL THEN
    RAISE EXCEPTION 'prestador_id é obrigatório para solicitar exceção de geofencing.';
  END IF;
  IF v_justificativa IS NULL THEN
    RAISE EXCEPTION 'justificativa_motorista é obrigatória para solicitar exceção de geofencing.';
  END IF;
  IF v_tipo NOT IN ('chegada_coleta', 'chegada_entrega', 'baixa_entrega') THEN
    RAISE EXCEPTION 'tipo_evento inválido: %.', v_tipo;
  END IF;

  v_idem := COALESCE(
    NULLIF(btrim(p_payload ->> 'idempotency_key'), ''),
    'excecao:' || v_tipo
      || ':' || COALESCE(v_alocacao::text, '')
      || ':' || COALESCE(v_parada::text, '')
      || ':' || v_prestador::text
      || ':' || to_char((now() AT TIME ZONE 'America/Sao_Paulo'), 'YYYYMMDD')
  );

  INSERT INTO public.geofence_autorizacoes (
    tenant_id, os_id, alocacao_id, parada_id, prestador_id,
    tipo_evento, status, latitude, longitude, precisao_metros,
    distancia_metros, raio_configurado_metros, justificativa_motorista,
    idempotency_key
  ) VALUES (
    v_tenant, v_os, v_alocacao, v_parada, v_prestador,
    v_tipo, 'solicitada', v_lat, v_lng, v_precisao,
    v_distancia, v_raio, v_justificativa,
    v_idem
  )
  ON CONFLICT (idempotency_key) DO UPDATE
    SET latitude = COALESCE(EXCLUDED.latitude, geofence_autorizacoes.latitude),
        longitude = COALESCE(EXCLUDED.longitude, geofence_autorizacoes.longitude),
        precisao_metros = COALESCE(EXCLUDED.precisao_metros, geofence_autorizacoes.precisao_metros),
        distancia_metros = COALESCE(EXCLUDED.distancia_metros, geofence_autorizacoes.distancia_metros),
        raio_configurado_metros = COALESCE(EXCLUDED.raio_configurado_metros, geofence_autorizacoes.raio_configurado_metros)
  RETURNING id, status INTO v_auth_id, v_status;

  -- Alerta de exceção pendente (deduplicado por autorização).
  INSERT INTO public.operacao_alertas (
    tenant_id, os_id, alocacao_id, parada_id, prestador_id, cliente_id,
    tipo, severidade, status, titulo, descricao,
    latitude, longitude, precisao_metros, distancia_metros,
    autorizacao_id, chave_dedup, metadata
  ) VALUES (
    v_tenant, v_os, v_alocacao, v_parada, v_prestador, v_cliente,
    'excecao_solicitada', 'alta', 'aberto',
    'Solicitação de exceção de geofencing',
    v_justificativa,
    v_lat, v_lng, v_precisao, v_distancia,
    v_auth_id, 'excecao:' || v_auth_id::text,
    jsonb_build_object('tipo_evento', v_tipo, 'raio_configurado_metros', v_raio)
  )
  ON CONFLICT (chave_dedup) DO UPDATE
    SET descricao = EXCLUDED.descricao,
        updated_at = now()
  RETURNING id INTO v_alerta_id;

  RETURN jsonb_build_object(
    'ok', true,
    'autorizacao_id', v_auth_id,
    'alerta_id', v_alerta_id,
    'status', v_status
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_solicitar_excecao_geofence(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_solicitar_excecao_geofence(jsonb) TO authenticated, service_role;

-- ============================================================================
-- 6. RPC: f_autorizar_excecao_geofence(p_autorizacao_id, p_decisao, p_parecer)
--    Staff aprova/nega a exceção e resolve o alerta vinculado.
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
BEGIN
  IF v_operador IS NOT NULL AND NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'Apenas a Torre de Controle (staff) pode autorizar exceções de geofencing.';
  END IF;

  IF p_decisao NOT IN ('aprovada', 'negada') THEN
    RAISE EXCEPTION 'Decisão inválida: %. Use aprovada ou negada.', p_decisao;
  END IF;

  -- Nome do operador (e-mail de login) para auditoria humana.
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

  RETURN jsonb_build_object(
    'ok', true,
    'autorizacao_id', p_autorizacao_id,
    'status', p_decisao,
    'alerta_resolvido', v_alertas > 0
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_autorizar_excecao_geofence(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_autorizar_excecao_geofence(uuid, text, text) TO authenticated, service_role;

-- ============================================================================
-- 7. RPC: f_resolver_alerta_geofence(p_alerta_id, p_status, p_observacao)
--    Torre assume/resolve/ignora alertas operacionais com auditoria.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_resolver_alerta_geofence(
  p_alerta_id uuid,
  p_status text,
  p_observacao text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_operador uuid := auth.uid();
  v_nome text;
  v_row public.operacao_alertas%ROWTYPE;
BEGIN
  IF v_operador IS NOT NULL AND NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'Apenas a Torre de Controle (staff) pode tratar alertas de geofencing.';
  END IF;

  IF p_status NOT IN ('em_tratativa', 'resolvido', 'ignorado') THEN
    RAISE EXCEPTION 'Status inválido: %. Use em_tratativa, resolvido ou ignorado.', p_status;
  END IF;

  IF v_operador IS NOT NULL THEN
    SELECT u.email INTO v_nome FROM auth.users u WHERE u.id = v_operador;
  END IF;

  UPDATE public.operacao_alertas
     SET status = p_status,
         operador_responsavel = COALESCE(v_nome, operador_responsavel, 'Torre de Controle'),
         observacao_tratativa = COALESCE(NULLIF(btrim(p_observacao), ''), observacao_tratativa),
         resolvido_em = CASE WHEN p_status IN ('resolvido', 'ignorado') THEN now() ELSE resolvido_em END,
         updated_at = now()
   WHERE id = p_alerta_id
   RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Alerta de geofencing não encontrado: %.', p_alerta_id;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'alerta_id', p_alerta_id,
    'status', p_status
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_resolver_alerta_geofence(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_resolver_alerta_geofence(uuid, text, text) TO authenticated, service_role;

-- ============================================================================
-- 8. RLS — staff (Torre) + motorista sobre as próprias solicitações
-- ============================================================================

ALTER TABLE public.geofence_autorizacoes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS geofence_autorizacoes_staff_all ON public.geofence_autorizacoes;
CREATE POLICY geofence_autorizacoes_staff_all
  ON public.geofence_autorizacoes
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS geofence_autorizacoes_prestador_select_own ON public.geofence_autorizacoes;
CREATE POLICY geofence_autorizacoes_prestador_select_own
  ON public.geofence_autorizacoes
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS geofence_autorizacoes_prestador_insert_own ON public.geofence_autorizacoes;
CREATE POLICY geofence_autorizacoes_prestador_insert_own
  ON public.geofence_autorizacoes
  FOR INSERT TO authenticated
  WITH CHECK (prestador_id = public.f_app_prestador_id());

ALTER TABLE public.operacao_alertas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS operacao_alertas_staff_all ON public.operacao_alertas;
CREATE POLICY operacao_alertas_staff_all
  ON public.operacao_alertas
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS operacao_alertas_prestador_select_own ON public.operacao_alertas;
CREATE POLICY operacao_alertas_prestador_select_own
  ON public.operacao_alertas
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

GRANT SELECT, INSERT, UPDATE ON public.geofence_autorizacoes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.operacao_alertas TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.geofence_autorizacoes TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.operacao_alertas TO service_role;

-- ============================================================================
-- 9. REALTIME — painel da Torre em tempo real
-- ============================================================================

DO $pub$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'operacao_alertas'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.operacao_alertas;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'geofence_autorizacoes'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.geofence_autorizacoes;
  END IF;
END;
$pub$;
