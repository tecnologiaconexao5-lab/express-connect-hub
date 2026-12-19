-- ============================================================================
-- SETOR 7 — VALE-COMBUSTÍVEL (POSTO CONVENIADO)
-- ----------------------------------------------------------------------------
-- SOMENTE EM DISCO (NÃO APLICAR EM PRODUÇÃO SEM AUTORIZAÇÃO).
--
-- Regra de negócio:
--   - A Conexão Express não trabalha com reembolso de combustível/cupom fiscal.
--   - O motorista solicita um Vale-Combustível vinculado a um posto conveniado
--     cadastrado em public.fornecedores.
--   - Staff/Financeiro aprova (valor, posto e validade), recusa (motivo) e
--     marca como utilizado; opcionalmente gera conta a pagar no fornecedor.
--   - Histórico em public.reembolsos_prestador permanece intacto.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Fornecedores: campos de posto conveniado (idempotente)
-- ----------------------------------------------------------------------------
ALTER TABLE public.fornecedores
  ADD COLUMN IF NOT EXISTS posto_conveniado boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS bandeira text,
  ADD COLUMN IF NOT EXISTS combustiveis_aceitos text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS latitude numeric(10, 7),
  ADD COLUMN IF NOT EXISTS longitude numeric(10, 7);

CREATE INDEX IF NOT EXISTS idx_fornecedores_posto_conveniado
  ON public.fornecedores (posto_conveniado, status);

-- ----------------------------------------------------------------------------
-- 2. Tabela vales_combustivel + sequência de código legível
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.vale_combustivel_codigo_seq START 1;

CREATE TABLE IF NOT EXISTS public.vales_combustivel (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text UNIQUE,
  prestador_id uuid NOT NULL REFERENCES public.prestadores(id) ON DELETE RESTRICT,
  alocacao_id uuid REFERENCES public.alocacoes_escala(id) ON DELETE SET NULL,
  ordem_servico_id uuid REFERENCES public.ordens_servico(id) ON DELETE SET NULL,
  fornecedor_posto_id uuid NOT NULL REFERENCES public.fornecedores(id) ON DELETE RESTRICT,
  tipo_combustivel text NOT NULL,
  valor_solicitado numeric(12, 2) NOT NULL CHECK (valor_solicitado > 0),
  valor_aprovado numeric(12, 2) CHECK (valor_aprovado IS NULL OR valor_aprovado > 0),
  km_atual numeric(10, 2) NOT NULL DEFAULT 0 CHECK (km_atual >= 0),
  observacao text,
  status text NOT NULL DEFAULT 'SOLICITADO',
  motivo_recusa text,
  valido_ate timestamptz,
  aprovado_por uuid,
  aprovado_em timestamptz,
  utilizado_em timestamptz,
  financeiro_pagar_id uuid REFERENCES public.financeiro_pagar(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vales_combustivel_status_check CHECK (
    status IN ('SOLICITADO', 'AUTORIZADO', 'UTILIZADO', 'RECUSADO', 'EXPIRADO', 'CANCELADO')
  ),
  CONSTRAINT vales_combustivel_tipo_check CHECK (
    tipo_combustivel IN (
      'Gasolina Comum',
      'Gasolina Aditivada',
      'Etanol',
      'Diesel S10',
      'Diesel S500',
      'GNV'
    )
  ),
  CONSTRAINT vales_combustivel_codigo_check CHECK (
    codigo IS NULL OR codigo ~ '^VC-[0-9]{8}-[0-9]{3,}$'
  )
);

CREATE INDEX IF NOT EXISTS idx_vales_combustivel_prestador
  ON public.vales_combustivel (prestador_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vales_combustivel_status
  ON public.vales_combustivel (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vales_combustivel_posto
  ON public.vales_combustivel (fornecedor_posto_id);

CREATE OR REPLACE FUNCTION public.f_vale_combustivel_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_vales_combustivel_updated_at ON public.vales_combustivel;
CREATE TRIGGER trg_vales_combustivel_updated_at
  BEFORE UPDATE ON public.vales_combustivel
  FOR EACH ROW
  EXECUTE FUNCTION public.f_vale_combustivel_updated_at();

-- ----------------------------------------------------------------------------
-- 3. View segura de postos conveniados para o App
--    Whitelist: sem CNPJ, dados bancários/PIX, e-mail ou notas internas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_app_postos_conveniados
WITH (security_invoker = false)
AS
SELECT
  f.id,
  COALESCE(NULLIF(BTRIM(f.nome_fantasia), ''), f.razao_social) AS nome,
  f.bandeira,
  f.logradouro,
  f.numero,
  f.complemento,
  f.bairro,
  f.cidade,
  f.uf,
  f.cep,
  CONCAT_WS(
    ', ',
    NULLIF(BTRIM(CONCAT_WS(' ', f.logradouro, f.numero)), ''),
    NULLIF(BTRIM(f.bairro), ''),
    NULLIF(BTRIM(CONCAT_WS('/', f.cidade, f.uf)), '')
  ) AS endereco,
  f.latitude,
  f.longitude,
  COALESCE(f.combustiveis_aceitos, '{}'::text[]) AS combustiveis_aceitos
FROM public.fornecedores f
WHERE f.posto_conveniado = true
  AND f.status = 'ativo';

REVOKE ALL ON public.vw_app_postos_conveniados FROM PUBLIC, anon;
GRANT SELECT ON public.vw_app_postos_conveniados TO authenticated, service_role;

COMMENT ON VIEW public.vw_app_postos_conveniados IS
  'SETOR 7: lista segura de postos conveniados ativos para o App. Expõe apenas dados públicos do posto (nome, bandeira, endereço, cidade, coordenadas e combustíveis aceitos).';

-- ----------------------------------------------------------------------------
-- 4. RLS de vales_combustivel
--    Helper seguro para validar posto conveniado sob RLS do prestador.
--    SECURITY DEFINER porque `fornecedores` tem RLS restrita ao TMS; sem isso
--    a policy de INSERT do prestador nunca enxergaria o posto conveniado.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_posto_conveniado_ativo(p_fornecedor_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT EXISTS (
    SELECT 1
    FROM public.fornecedores f
    WHERE f.id = p_fornecedor_id
      AND f.posto_conveniado = true
      AND f.status = 'ativo'
  );
$fn$;

REVOKE ALL ON FUNCTION public.f_posto_conveniado_ativo(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_posto_conveniado_ativo(uuid) TO authenticated, service_role;

ALTER TABLE public.vales_combustivel ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.vales_combustivel FROM PUBLIC, anon;
REVOKE UPDATE, DELETE ON public.vales_combustivel FROM authenticated;
GRANT SELECT, INSERT ON public.vales_combustivel TO authenticated;
GRANT ALL ON public.vales_combustivel TO service_role;

DROP POLICY IF EXISTS vc_select_own ON public.vales_combustivel;
DROP POLICY IF EXISTS vc_insert_own ON public.vales_combustivel;
DROP POLICY IF EXISTS vc_select_staff ON public.vales_combustivel;

CREATE POLICY vc_select_own ON public.vales_combustivel
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

-- Prestador NUNCA auto-aprova nem define valor_aprovado/código/status final.
CREATE POLICY vc_insert_own ON public.vales_combustivel
  FOR INSERT TO authenticated
  WITH CHECK (
    prestador_id = public.f_app_prestador_id()
    AND status = 'SOLICITADO'
    AND valor_aprovado IS NULL
    AND codigo IS NULL
    AND motivo_recusa IS NULL
    AND valido_ate IS NULL
    AND aprovado_por IS NULL
    AND aprovado_em IS NULL
    AND utilizado_em IS NULL
    AND financeiro_pagar_id IS NULL
    AND public.f_posto_conveniado_ativo(fornecedor_posto_id)
  );

CREATE POLICY vc_select_staff ON public.vales_combustivel
  FOR SELECT TO authenticated
  USING (public.f_app_is_staff());

COMMENT ON POLICY vc_insert_own ON public.vales_combustivel IS
  'SETOR 7: prestador só cria solicitação SOLICITADO, sem valor aprovado/código/status final, vinculada a posto conveniado ativo.';

-- ----------------------------------------------------------------------------
-- 5. RPCs oficiais do staff (aprovar / recusar / utilizar)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_vale_combustivel_aprovar(
  p_vale_id uuid,
  p_valor_aprovado numeric,
  p_fornecedor_posto_id uuid DEFAULT NULL,
  p_valido_ate timestamptz DEFAULT NULL
)
RETURNS TABLE (
  sucesso boolean,
  mensagem text,
  vale_id uuid,
  codigo text,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_vale public.vales_combustivel%ROWTYPE;
  v_posto_id uuid;
  v_posto public.fornecedores%ROWTYPE;
  v_codigo text;
BEGIN
  IF NOT public.f_app_is_staff() THEN
    RETURN QUERY SELECT false, 'NAO_AUTORIZADO', p_vale_id, NULL::text, NULL::text;
    RETURN;
  END IF;

  IF p_valor_aprovado IS NULL OR p_valor_aprovado <= 0 THEN
    RETURN QUERY SELECT false, 'VALOR_INVALIDO', p_vale_id, NULL::text, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO v_vale
  FROM public.vales_combustivel
  WHERE id = p_vale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'VALE_NAO_ENCONTRADO', p_vale_id, NULL::text, NULL::text;
    RETURN;
  END IF;

  IF v_vale.status <> 'SOLICITADO' THEN
    RETURN QUERY SELECT false, 'ESTADO_NAO_PERMITE_APROVAR', v_vale.id, v_vale.codigo, v_vale.status;
    RETURN;
  END IF;

  v_posto_id := COALESCE(p_fornecedor_posto_id, v_vale.fornecedor_posto_id);
  SELECT * INTO v_posto
  FROM public.fornecedores
  WHERE id = v_posto_id
    AND posto_conveniado = true
    AND status = 'ativo'
  FOR SHARE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'POSTO_CONVENIADO_INVALIDO', v_vale.id, NULL::text, v_vale.status;
    RETURN;
  END IF;

  IF COALESCE(array_length(v_posto.combustiveis_aceitos, 1), 0) > 0
     AND NOT (v_vale.tipo_combustivel = ANY(v_posto.combustiveis_aceitos)) THEN
    RETURN QUERY SELECT false, 'COMBUSTIVEL_NAO_ACEITO_NO_POSTO', v_vale.id, NULL::text, v_vale.status;
    RETURN;
  END IF;

  v_codigo := 'VC-'
    || to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYYMMDD')
    || '-'
    || lpad(nextval('public.vale_combustivel_codigo_seq')::text, 3, '0');

  UPDATE public.vales_combustivel
     SET status = 'AUTORIZADO',
         codigo = v_codigo,
         valor_aprovado = round(p_valor_aprovado, 2),
         fornecedor_posto_id = v_posto_id,
         valido_ate = COALESCE(p_valido_ate, now() + interval '7 days'),
         aprovado_por = auth.uid(),
         aprovado_em = now(),
         motivo_recusa = NULL,
         updated_at = now()
   WHERE id = v_vale.id;

  RETURN QUERY SELECT true, 'APROVADO', v_vale.id, v_codigo, 'AUTORIZADO'::text;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.f_vale_combustivel_recusar(
  p_vale_id uuid,
  p_motivo text
)
RETURNS TABLE (
  sucesso boolean,
  mensagem text,
  vale_id uuid,
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_vale public.vales_combustivel%ROWTYPE;
  v_motivo text := NULLIF(BTRIM(COALESCE(p_motivo, '')), '');
BEGIN
  IF NOT public.f_app_is_staff() THEN
    RETURN QUERY SELECT false, 'NAO_AUTORIZADO', p_vale_id, NULL::text;
    RETURN;
  END IF;

  IF v_motivo IS NULL THEN
    RETURN QUERY SELECT false, 'MOTIVO_OBRIGATORIO', p_vale_id, NULL::text;
    RETURN;
  END IF;

  SELECT * INTO v_vale
  FROM public.vales_combustivel
  WHERE id = p_vale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'VALE_NAO_ENCONTRADO', p_vale_id, NULL::text;
    RETURN;
  END IF;

  IF v_vale.status <> 'SOLICITADO' THEN
    RETURN QUERY SELECT false, 'ESTADO_NAO_PERMITE_RECUSAR', v_vale.id, v_vale.status;
    RETURN;
  END IF;

  UPDATE public.vales_combustivel
     SET status = 'RECUSADO',
         motivo_recusa = v_motivo,
         aprovado_por = auth.uid(),
         aprovado_em = now(),
         updated_at = now()
   WHERE id = v_vale.id;

  RETURN QUERY SELECT true, 'RECUSADO', v_vale.id, 'RECUSADO'::text;
END;
$fn$;

CREATE OR REPLACE FUNCTION public.f_vale_combustivel_utilizar(
  p_vale_id uuid,
  p_gerar_financeiro_pagar boolean DEFAULT false
)
RETURNS TABLE (
  sucesso boolean,
  mensagem text,
  vale_id uuid,
  status text,
  financeiro_pagar_id uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_vale public.vales_combustivel%ROWTYPE;
  v_posto public.fornecedores%ROWTYPE;
  v_fp_id uuid;
  v_posto_nome text;
BEGIN
  IF NOT public.f_app_is_staff() THEN
    RETURN QUERY SELECT false, 'NAO_AUTORIZADO', p_vale_id, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_vale
  FROM public.vales_combustivel
  WHERE id = p_vale_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN QUERY SELECT false, 'VALE_NAO_ENCONTRADO', p_vale_id, NULL::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_vale.status = 'UTILIZADO' THEN
    RETURN QUERY SELECT false, 'JA_UTILIZADO', v_vale.id, v_vale.status, v_vale.financeiro_pagar_id;
    RETURN;
  END IF;

  IF v_vale.status = 'AUTORIZADO'
     AND v_vale.valido_ate IS NOT NULL
     AND v_vale.valido_ate < now() THEN
    UPDATE public.vales_combustivel
       SET status = 'EXPIRADO',
           updated_at = now()
     WHERE id = v_vale.id;
    RETURN QUERY SELECT false, 'EXPIRADO', v_vale.id, 'EXPIRADO'::text, NULL::uuid;
    RETURN;
  END IF;

  IF v_vale.status <> 'AUTORIZADO' OR v_vale.valido_ate IS NULL THEN
    RETURN QUERY SELECT false, 'ESTADO_NAO_PERMITE_UTILIZAR', v_vale.id, v_vale.status, NULL::uuid;
    RETURN;
  END IF;

  IF p_gerar_financeiro_pagar IS TRUE AND v_vale.financeiro_pagar_id IS NULL THEN
    SELECT * INTO v_posto
    FROM public.fornecedores
    WHERE id = v_vale.fornecedor_posto_id;

    IF NOT FOUND THEN
      RETURN QUERY SELECT false, 'POSTO_NAO_ENCONTRADO', v_vale.id, v_vale.status, NULL::uuid;
      RETURN;
    END IF;

    v_posto_nome := COALESCE(NULLIF(BTRIM(v_posto.nome_fantasia), ''), v_posto.razao_social);

    INSERT INTO public.financeiro_pagar (
      descricao,
      valor,
      valor_bruto,
      valor_liquido,
      desconto,
      juros,
      multa,
      impostos_retidos,
      vencimento,
      data_vencimento,
      data_emissao,
      status,
      fornecedor,
      fornecedor_nome,
      fornecedor_documento,
      fornecedor_cadastro_id,
      categoria,
      observacoes,
      competencia,
      tipo_documento,
      despesa_fixa_base,
      conta_pagadora,
      is_teste
    ) VALUES (
      'Vale-combustível ' || COALESCE(v_vale.codigo, LEFT(v_vale.id::text, 8))
        || ' - ' || v_vale.tipo_combustivel,
      v_vale.valor_aprovado,
      v_vale.valor_aprovado,
      v_vale.valor_aprovado,
      0,
      0,
      0,
      0,
      CURRENT_DATE,
      CURRENT_DATE,
      CURRENT_DATE,
      'pendente',
      v_posto_nome,
      v_posto_nome,
      v_posto.cpf_cnpj,
      v_posto.id,
      'Combustível',
      'Vale-combustível ' || COALESCE(v_vale.codigo, LEFT(v_vale.id::text, 8))
        || ' | Operação: ' || COALESCE(v_vale.alocacao_id::text, v_vale.ordem_servico_id::text, 'avulso'),
      CURRENT_DATE,
      'VALE',
      'Variável',
      'Conta Corrente Principal',
      false
    )
    RETURNING id INTO v_fp_id;
  END IF;

  UPDATE public.vales_combustivel
     SET status = 'UTILIZADO',
         utilizado_em = now(),
         financeiro_pagar_id = COALESCE(v_fp_id, financeiro_pagar_id),
         updated_at = now()
   WHERE id = v_vale.id;

  RETURN QUERY SELECT true, 'UTILIZADO', v_vale.id, 'UTILIZADO'::text,
    COALESCE(v_fp_id, v_vale.financeiro_pagar_id);
END;
$fn$;

REVOKE ALL ON FUNCTION public.f_vale_combustivel_aprovar(uuid, numeric, uuid, timestamptz) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.f_vale_combustivel_recusar(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.f_vale_combustivel_utilizar(uuid, boolean) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.f_vale_combustivel_aprovar(uuid, numeric, uuid, timestamptz) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.f_vale_combustivel_recusar(uuid, text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.f_vale_combustivel_utilizar(uuid, boolean) TO authenticated, service_role;

COMMENT ON FUNCTION public.f_vale_combustivel_aprovar(uuid, numeric, uuid, timestamptz) IS
  'SETOR 7: staff aprova vale SOLICITADO, ajusta valor/posto/validade e gera código único VC-YYYYMMDD-NNN.';
COMMENT ON FUNCTION public.f_vale_combustivel_recusar(uuid, text) IS
  'SETOR 7: staff recusa vale SOLICITADO com motivo obrigatório.';
COMMENT ON FUNCTION public.f_vale_combustivel_utilizar(uuid, boolean) IS
  'SETOR 7: staff marca AUTORIZADO como UTILIZADO; opcionalmente gera financeiro_pagar contra o posto conveniado sem tocar pagamentos_prestadores.';

COMMIT;
