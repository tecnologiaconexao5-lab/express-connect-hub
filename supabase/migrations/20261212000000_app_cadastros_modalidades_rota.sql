-- ============================================================
-- PROMPT 4 — Cadastros do App no TMS, modalidades, senha e rota da
-- Programação Operacional.
--
-- 1) Prestadores auto-cadastrados no App: colunas de categoria/placa,
--    INSERT/UPDATE do próprio registro, normalização de status e sincronização
--    de órfãos de auth.users (ex.: Diogo).
-- 2) Modalidades liberadas no App (os_avulsa/programacao_dedicada/roteiro_ecommerce).
-- 3) RPC admin para definir senha manualmente.
-- 4) Preenchimento de origem/destino da alocação (evita "ROTA x" no App).
-- 5) RPC do App passa a expor origem_cidade/bairro e destino_cidade/bairro.
--
-- Idempotente e SEM BEGIN/COMMIT (transação gerida pelo script _apply_*.cjs).
-- ============================================================

-- ── 1. Colunas de apoio no cadastro do prestador ────────────────────────────
ALTER TABLE public.prestadores ADD COLUMN IF NOT EXISTS categoria_veiculo text;
ALTER TABLE public.prestadores ADD COLUMN IF NOT EXISTS placa text;

-- Índice único do vínculo de auth (evita duplicidade de prestador por conta).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
     WHERE schemaname = 'public' AND indexname = 'uq_prestadores_auth_user_id'
  ) AND NOT EXISTS (
    SELECT 1 FROM public.prestadores
     WHERE auth_user_id IS NOT NULL
     GROUP BY auth_user_id HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX uq_prestadores_auth_user_id
      ON public.prestadores (auth_user_id)
      WHERE auth_user_id IS NOT NULL;
  END IF;
END $$;

-- ── 2. RLS: o próprio prestador pode inserir/atualizar seu cadastro ─────────
ALTER TABLE public.prestadores ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "prestadores_insert_own" ON public.prestadores;
CREATE POLICY "prestadores_insert_own" ON public.prestadores
  FOR INSERT TO authenticated
  WITH CHECK (
    auth_user_id = auth.uid()
    AND COALESCE(status, 'aguardando_validacao') IN
      ('aguardando_validacao', 'em_analise', 'analise', 'pendente')
  );

DROP POLICY IF EXISTS "prestadores_update_own" ON public.prestadores;
CREATE POLICY "prestadores_update_own" ON public.prestadores
  FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid())
  WITH CHECK (auth_user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE ON public.prestadores TO authenticated;

-- ── 3. Guarda do autocadastro (status/origem e anti-autoaprovação) ──────────
CREATE OR REPLACE FUNCTION public.f_prestador_autocadastro_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_staff boolean := false;
BEGIN
  BEGIN
    v_staff := public.f_app_is_staff();
  EXCEPTION WHEN OTHERS THEN
    v_staff := false;
  END;

  IF TG_OP = 'INSERT' THEN
    IF NEW.auth_user_id IS NOT NULL
       AND NEW.auth_user_id = v_uid
       AND NOT v_staff THEN
      NEW.status := 'aguardando_validacao';
      NEW.origem := COALESCE(NULLIF(NEW.origem, ''), 'app_prestador');
      NEW.origem_cadastro := COALESCE(NULLIF(NEW.origem_cadastro, ''), 'app_motorista');
      NEW.liberado_app := false;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE: o próprio prestador não troca a conta vinculada nem se autoaprova.
  IF OLD.auth_user_id IS NOT NULL
     AND OLD.auth_user_id = v_uid
     AND NOT v_staff THEN
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      NEW.auth_user_id := OLD.auth_user_id;
    END IF;
    IF NEW.status IN ('ativo', 'aprovado')
       AND COALESCE(OLD.status, '') NOT IN ('ativo', 'aprovado') THEN
      NEW.status := OLD.status;
    END IF;
    NEW.liberado_app := COALESCE(OLD.liberado_app, false);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prestador_autocadastro_guard ON public.prestadores;
CREATE TRIGGER trg_prestador_autocadastro_guard
  BEFORE INSERT OR UPDATE ON public.prestadores
  FOR EACH ROW EXECUTE FUNCTION public.f_prestador_autocadastro_guard();

-- ── 4. Sincroniza categoria/placa do veículo principal no prestador ─────────
CREATE OR REPLACE FUNCTION public.f_sync_prestador_veiculo_principal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.prestador_vinculado IS NOT NULL THEN
    UPDATE public.prestadores
       SET categoria_veiculo = COALESCE(NULLIF(NEW.tipo_veiculo, ''), NULLIF(NEW.tipo, ''), categoria_veiculo),
           placa = COALESCE(NULLIF(NEW.placa, ''), placa),
           updated_at = now()
     WHERE id = NEW.prestador_vinculado;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_prestador_veiculo_principal ON public.veiculos;
CREATE TRIGGER trg_sync_prestador_veiculo_principal
  AFTER INSERT OR UPDATE OF placa, tipo_veiculo, tipo, prestador_vinculado ON public.veiculos
  FOR EACH ROW EXECUTE FUNCTION public.f_sync_prestador_veiculo_principal();

-- Backfill dos prestadores a partir do veículo principal.
UPDATE public.prestadores p
   SET categoria_veiculo = COALESCE(v.tipo_veiculo, v.tipo),
       placa = v.placa,
       updated_at = now()
  FROM (
    SELECT DISTINCT ON (prestador_vinculado)
           prestador_vinculado, tipo_veiculo, tipo, placa
      FROM public.veiculos
     WHERE prestador_vinculado IS NOT NULL
     ORDER BY prestador_vinculado, principal DESC NULLS LAST, created_at ASC NULLS LAST
  ) v
 WHERE p.id = v.prestador_vinculado
   AND (p.placa IS NULL OR p.categoria_veiculo IS NULL);

-- ── 5. Sincroniza órfãos de auth.users de prestadores (ex.: Diogo) ──────────
INSERT INTO public.prestadores (
  nome_completo, cpf_cnpj, telefone, email, status, liberado_app,
  origem, origem_cadastro, auth_user_id, metadata,
  data_cadastro, created_at, updated_at
)
SELECT
  COALESCE(
    NULLIF(btrim(u.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'nome_completo'), ''),
    NULLIF(btrim(u.raw_user_meta_data ->> 'nome'), ''),
    u.email
  ),
  NULLIF(regexp_replace(COALESCE(u.raw_user_meta_data ->> 'cpf_cnpj', u.raw_user_meta_data ->> 'cpf', ''), '\D', '', 'g'), ''),
  NULLIF(btrim(COALESCE(u.raw_user_meta_data ->> 'telefone', u.raw_user_meta_data ->> 'phone', '')), ''),
  u.email,
  'aguardando_validacao',
  false,
  'app_prestador',
  'app_motorista',
  u.id,
  COALESCE(u.raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('sincronizado_de_auth', true),
  (u.created_at AT TIME ZONE 'America/Sao_Paulo')::date,
  u.created_at,
  now()
FROM auth.users u
LEFT JOIN public.prestadores p ON p.auth_user_id = u.id
WHERE p.id IS NULL
  AND u.email IS NOT NULL
  AND (
    u.raw_user_meta_data ->> 'origem' = 'app_prestador'
    OR u.raw_user_meta_data ->> 'tipo_usuario' = 'prestador'
  );

-- ── 6. RPC admin: definir nova senha manualmente ────────────────────────────
CREATE OR REPLACE FUNCTION public.f_definir_senha_prestador(
  p_prestador_id uuid,
  p_nova_senha text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
  v_auth_user_id uuid;
BEGIN
  IF NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';
  END IF;
  IF length(COALESCE(p_nova_senha, '')) < 8 THEN
    RAISE EXCEPTION 'senha_minima_8_caracteres' USING ERRCODE = '22023';
  END IF;

  SELECT auth_user_id INTO v_auth_user_id
    FROM public.prestadores
   WHERE id = p_prestador_id;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'prestador_sem_conta_app' USING ERRCODE = 'P0002';
  END IF;

  UPDATE auth.users
     SET encrypted_password = extensions.crypt(p_nova_senha, extensions.gen_salt('bf')),
         updated_at = now()
   WHERE id = v_auth_user_id;

  RETURN jsonb_build_object('ok', true, 'prestador_id', p_prestador_id);
END;
$$;

REVOKE ALL ON FUNCTION public.f_definir_senha_prestador(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_definir_senha_prestador(uuid, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.f_definir_senha_prestador(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.f_definir_senha_prestador(uuid, text) TO service_role;

-- ── 7. Rota da alocação (origem/destino) para o App ─────────────────────────
CREATE OR REPLACE FUNCTION public.f_trg_alocacao_rota_app()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_os_cliente uuid;
  v_os_unidade text;
  v_os_enderecos jsonb;
  v_cli_nome_fantasia text;
  v_cli_razao_social text;
  v_cli_logradouro text;
  v_cli_numero text;
  v_cli_bairro text;
  v_cli_cidade text;
  v_cli_uf text;
  v_cli_cep text;
  v_end_origem jsonb;
  v_end_destino jsonb;
  v_origem_cidade text;
  v_origem_bairro text;
  v_destino_cidade text;
  v_destino_bairro text;
  v_meta jsonb := COALESCE(NEW.metadata, '{}'::jsonb);
BEGIN
  IF NEW.ordem_servico_id IS NOT NULL THEN
    SELECT cliente, unidade, enderecos
      INTO v_os_cliente, v_os_unidade, v_os_enderecos
      FROM public.ordens_servico
     WHERE id = NEW.ordem_servico_id;
  END IF;

  IF NEW.cliente_id IS NOT NULL THEN
    SELECT nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep
      INTO v_cli_nome_fantasia, v_cli_razao_social, v_cli_logradouro, v_cli_numero, v_cli_bairro, v_cli_cidade, v_cli_uf, v_cli_cep
      FROM public.clientes
     WHERE id = NEW.cliente_id;
  ELSIF v_os_cliente IS NOT NULL THEN
    SELECT nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep
      INTO v_cli_nome_fantasia, v_cli_razao_social, v_cli_logradouro, v_cli_numero, v_cli_bairro, v_cli_cidade, v_cli_uf, v_cli_cep
      FROM public.clientes
     WHERE id = v_os_cliente;
  END IF;

  IF jsonb_typeof(v_os_enderecos) = 'array' AND jsonb_array_length(v_os_enderecos) > 0 THEN
    v_end_origem := v_os_enderecos -> 0;
    v_end_destino := v_os_enderecos -> (jsonb_array_length(v_os_enderecos) - 1);
  END IF;

  v_end_origem := COALESCE(v_end_origem, NEW.endereco_origem);
  v_end_destino := COALESCE(v_end_destino, NEW.endereco_destino);

  IF v_end_origem IS NULL AND v_cli_cidade IS NOT NULL THEN
    v_end_origem := jsonb_build_object(
      'logradouro', v_cli_logradouro,
      'numero', v_cli_numero,
      'bairro', v_cli_bairro,
      'cidade', v_cli_cidade,
      'uf', v_cli_uf,
      'cep', v_cli_cep,
      'nome_local', COALESCE(v_cli_nome_fantasia, v_cli_razao_social)
    );
  END IF;
  v_end_destino := COALESCE(v_end_destino, v_end_origem);

  v_origem_cidade := COALESCE(
    NULLIF(v_end_origem ->> 'cidade', ''),
    NULLIF(v_meta ->> 'origem_cidade', ''),
    NULLIF(v_os_unidade, ''),
    'Base'
  );
  v_origem_bairro := COALESCE(
    NULLIF(v_end_origem ->> 'bairro', ''),
    NULLIF(v_meta ->> 'origem_bairro', ''),
    'Centro'
  );
  v_destino_cidade := COALESCE(
    NULLIF(v_end_destino ->> 'cidade', ''),
    NULLIF(v_meta ->> 'destino_cidade', ''),
    NULLIF(v_cli_cidade, ''),
    NULLIF(v_os_unidade, ''),
    'Destino a confirmar'
  );
  v_destino_bairro := COALESCE(
    NULLIF(v_end_destino ->> 'bairro', ''),
    NULLIF(v_meta ->> 'destino_bairro', ''),
    'A confirmar'
  );

  IF NEW.origem IS NULL OR btrim(NEW.origem) = '' THEN
    NEW.origem := concat_ws(' - ', v_origem_bairro, v_origem_cidade);
  END IF;
  IF NEW.destino IS NULL OR btrim(NEW.destino) = '' THEN
    NEW.destino := concat_ws(' - ', v_destino_bairro, v_destino_cidade);
  END IF;
  IF NEW.endereco_origem IS NULL AND v_end_origem IS NOT NULL THEN
    NEW.endereco_origem := v_end_origem;
  END IF;
  IF NEW.endereco_destino IS NULL AND v_end_destino IS NOT NULL THEN
    NEW.endereco_destino := v_end_destino;
  END IF;

  NEW.metadata := v_meta || jsonb_build_object(
    'origem_cidade', v_origem_cidade,
    'origem_bairro', v_origem_bairro,
    'destino_cidade', v_destino_cidade,
    'destino_bairro', v_destino_bairro
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_alocacao_rota_app ON public.alocacoes_escala;
CREATE TRIGGER trg_alocacao_rota_app
  BEFORE INSERT OR UPDATE ON public.alocacoes_escala
  FOR EACH ROW EXECUTE FUNCTION public.f_trg_alocacao_rota_app();

-- Backfill: força o recálculo das alocações ligadas a OS sem rota (inclui a
-- OS-202612-1203). Restrito a OS vinculadas para não gerar ruído em massa.
UPDATE public.alocacoes_escala
   SET updated_at = now()
 WHERE ordem_servico_id IS NOT NULL
   AND (
     COALESCE(btrim(origem), '') = ''
     OR COALESCE(btrim(destino), '') = ''
     OR metadata IS NULL
     OR metadata ->> 'origem_cidade' IS NULL
     OR metadata ->> 'destino_cidade' IS NULL
   );

-- ── 8. RPC do App com origem_cidade/bairro e destino_cidade/bairro ──────────
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'f_buscar_operacoes_motorista'
  ) AND NOT EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'f_buscar_operacoes_motorista_base'
  ) THEN
    ALTER FUNCTION public.f_buscar_operacoes_motorista(uuid)
      RENAME TO f_buscar_operacoes_motorista_base;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.f_buscar_operacoes_motorista(p_auth_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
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
      )
    )
  ) INTO v_ops
  FROM jsonb_array_elements(COALESCE(v_base -> 'operacoes', '[]'::jsonb)) AS op;

  RETURN v_base || jsonb_build_object('operacoes', COALESCE(v_ops, '[]'::jsonb));
END;
$$;

REVOKE ALL ON FUNCTION public.f_buscar_operacoes_motorista(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_buscar_operacoes_motorista(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.f_buscar_operacoes_motorista(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.f_buscar_operacoes_motorista(uuid) TO service_role;
