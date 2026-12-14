-- ============================================================================
-- 20261214000002 — RLS PRESTADOR APROVADO + PARADAS AUTO PERSISTIDAS
--
-- Corrige o bloqueio de acesso do App do Motorista quando o prestador está
-- com status 'aprovado', 'homologado' ou 'disponivel' (antes só 'ativo'):
--   * f_app_prestador_id() aceita os status operacionais e faz fallback por
--     e-mail do JWT (auth.jwt()->>'email') quando auth_user_id não confere;
--   * policies de alocacoes_escala, rota_paradas, entregas_protocolo,
--     delivery_proofs e portal_notificacoes usam o helper atualizado;
--   * staff TMS passa a poder consultar/atualizar portal_notificacoes (para
--     deduplicar comunicados de rota sem gerar novos pushes);
--   * garante o vínculo auth_user_id do prestador TESTE FIORINO (DEDICADA)
--     com o usuário teste.fiorino@conexao.com.
--
-- Idempotente: pode ser reaplicada sem efeitos colaterais.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Helper de identidade do prestador (status operacionais + fallback e-mail)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_app_prestador_id()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT p.id
  FROM public.prestadores p
  WHERE LOWER(COALESCE(p.status, 'ativo')) IN ('ativo', 'aprovado', 'homologado', 'disponivel')
    AND (
      p.auth_user_id = auth.uid()
      OR (
        auth.uid() IS NOT NULL
        AND NULLIF(BTRIM(auth.jwt() ->> 'email'), '') IS NOT NULL
        AND LOWER(COALESCE(p.email, '')) = LOWER(BTRIM(auth.jwt() ->> 'email'))
      )
    )
  ORDER BY
    CASE WHEN p.auth_user_id = auth.uid() THEN 0 ELSE 1 END,
    p.created_at NULLS LAST
  LIMIT 1;
$$;

COMMENT ON FUNCTION public.f_app_prestador_id() IS
  'CONEXAO-2027 3A — prestador do usuário autenticado (auth_user_id ou e-mail do JWT), aceitando status ativo/aprovado/homologado/disponivel.';

GRANT EXECUTE ON FUNCTION public.f_app_prestador_id() TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. alocacoes_escala — leitura/atualização pelo prestador via helper
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "ae_select_prestador_authuid" ON public.alocacoes_escala;
CREATE POLICY "ae_select_prestador_authuid" ON public.alocacoes_escala
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS "ae_update_prestador_authuid" ON public.alocacoes_escala;
CREATE POLICY "ae_update_prestador_authuid" ON public.alocacoes_escala
  FOR UPDATE TO authenticated
  USING (prestador_id = public.f_app_prestador_id())
  WITH CHECK (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS "Prestador can view own alocacoes" ON public.alocacoes_escala;
CREATE POLICY "Prestador can view own alocacoes" ON public.alocacoes_escala
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

DROP POLICY IF EXISTS "Prestador can update own alocacoes" ON public.alocacoes_escala;
CREATE POLICY "Prestador can update own alocacoes" ON public.alocacoes_escala
  FOR UPDATE TO authenticated
  USING (prestador_id = public.f_app_prestador_id())
  WITH CHECK (prestador_id = public.f_app_prestador_id());

-- ----------------------------------------------------------------------------
-- 3. rota_paradas — prestador lê/escreve as paradas da própria alocação
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "rp_select_prestador_authuid" ON public.rota_paradas;
CREATE POLICY "rp_select_prestador_authuid" ON public.rota_paradas
  FOR SELECT TO authenticated
  USING (
    alocacao_id IN (
      SELECT ae.id FROM public.alocacoes_escala ae
      WHERE ae.prestador_id = public.f_app_prestador_id()
    )
    OR os_id IN (
      SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
      WHERE ae.prestador_id = public.f_app_prestador_id()
        AND ae.ordem_servico_id IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "rp_update_prestador_authuid" ON public.rota_paradas;
CREATE POLICY "rp_update_prestador_authuid" ON public.rota_paradas
  FOR UPDATE TO authenticated
  USING (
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
  WITH CHECK (
    alocacao_id IN (
      SELECT ae.id FROM public.alocacoes_escala ae
      WHERE ae.prestador_id = public.f_app_prestador_id()
    )
    OR os_id IN (
      SELECT ae.ordem_servico_id FROM public.alocacoes_escala ae
      WHERE ae.prestador_id = public.f_app_prestador_id()
        AND ae.ordem_servico_id IS NOT NULL
    )
  );

DROP POLICY IF EXISTS "rp_paradas_prestador_select" ON public.rota_paradas;
CREATE POLICY "rp_paradas_prestador_select" ON public.rota_paradas
  FOR SELECT TO authenticated
  USING (
    alocacao_id IN (
      SELECT a.id FROM public.alocacoes_escala a
      WHERE a.prestador_id = public.f_app_prestador_id()
    )
  );

DROP POLICY IF EXISTS "rp_paradas_prestador_update" ON public.rota_paradas;
CREATE POLICY "rp_paradas_prestador_update" ON public.rota_paradas
  FOR UPDATE TO authenticated
  USING (
    alocacao_id IN (
      SELECT a.id FROM public.alocacoes_escala a
      WHERE a.prestador_id = public.f_app_prestador_id()
    )
  )
  WITH CHECK (
    alocacao_id IN (
      SELECT a.id FROM public.alocacoes_escala a
      WHERE a.prestador_id = public.f_app_prestador_id()
    )
  );

DROP POLICY IF EXISTS "rp_select_prestador_own" ON public.rota_paradas;
CREATE POLICY "rp_select_prestador_own" ON public.rota_paradas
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

DROP POLICY IF EXISTS "rp_update_prestador_own" ON public.rota_paradas;
CREATE POLICY "rp_update_prestador_own" ON public.rota_paradas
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

DROP POLICY IF EXISTS "rp_insert_prestador_own" ON public.rota_paradas;
CREATE POLICY "rp_insert_prestador_own" ON public.rota_paradas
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

-- ----------------------------------------------------------------------------
-- 4. entregas_protocolo — POD do prestador (inclui fallback por e-mail)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "ep_insert_authorized" ON public.entregas_protocolo;
CREATE POLICY "ep_insert_authorized" ON public.entregas_protocolo
  FOR INSERT TO authenticated
  WITH CHECK (
    public.f_portal_is_staff()
    OR prestador_id = public.f_app_prestador_id()
    OR EXISTS (
      SELECT 1 FROM public.prestadores p
      WHERE p.id = entregas_protocolo.prestador_id
        AND p.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "ep_select_own_portal" ON public.entregas_protocolo;
CREATE POLICY "ep_select_own_portal" ON public.entregas_protocolo
  FOR SELECT TO authenticated
  USING (
    public.f_portal_is_staff()
    OR EXISTS (
      SELECT 1 FROM public.ordens_servico os
      WHERE os.id = entregas_protocolo.ordem_servico_id
        AND os.cliente_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND os.cliente_id::uuid = public.f_portal_cliente_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.alocacoes_escala ae
      WHERE ae.id = entregas_protocolo.alocacao_id
        AND ae.cliente_id = public.f_portal_cliente_id()
    )
    OR prestador_id = public.f_app_prestador_id()
    OR EXISTS (
      SELECT 1 FROM public.prestadores p
      WHERE p.id = entregas_protocolo.prestador_id
        AND p.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "ep_update_authorized" ON public.entregas_protocolo;
CREATE POLICY "ep_update_authorized" ON public.entregas_protocolo
  FOR UPDATE TO authenticated
  USING (
    public.f_portal_is_staff()
    OR prestador_id = public.f_app_prestador_id()
    OR EXISTS (
      SELECT 1 FROM public.prestadores p
      WHERE p.id = entregas_protocolo.prestador_id
        AND p.auth_user_id = auth.uid()
    )
  )
  WITH CHECK (
    public.f_portal_is_staff()
    OR prestador_id = public.f_app_prestador_id()
    OR EXISTS (
      SELECT 1 FROM public.prestadores p
      WHERE p.id = entregas_protocolo.prestador_id
        AND p.auth_user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 5. delivery_proofs — POD do App (driver_id/operation_id/os_id)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "dp_app2027_prestador_own" ON public.delivery_proofs;
CREATE POLICY "dp_app2027_prestador_own" ON public.delivery_proofs
  FOR ALL TO authenticated
  USING (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      driver_id = public.f_app_prestador_id()::text
      OR driver_id = auth.uid()::text
      OR operation_id IN (
        SELECT ae.id::text FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id::text FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  )
  WITH CHECK (
    public.f_app_prestador_id() IS NOT NULL
    AND (
      driver_id = public.f_app_prestador_id()::text
      OR driver_id = auth.uid()::text
      OR operation_id IN (
        SELECT ae.id::text FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
      )
      OR os_id IN (
        SELECT ae.ordem_servico_id::text FROM public.alocacoes_escala ae
        WHERE ae.prestador_id = public.f_app_prestador_id()
          AND ae.ordem_servico_id IS NOT NULL
      )
    )
  );

DROP POLICY IF EXISTS "dp_select_own" ON public.delivery_proofs;
CREATE POLICY "dp_select_own" ON public.delivery_proofs
  FOR SELECT TO authenticated
  USING (
    driver_id = auth.uid()::text
    OR driver_id = public.f_app_prestador_id()::text
  );

DROP POLICY IF EXISTS "dp_update_own" ON public.delivery_proofs;
CREATE POLICY "dp_update_own" ON public.delivery_proofs
  FOR UPDATE TO authenticated
  USING (
    driver_id = auth.uid()::text
    OR driver_id = public.f_app_prestador_id()::text
  )
  WITH CHECK (
    driver_id = auth.uid()::text
    OR driver_id = public.f_app_prestador_id()::text
  );

-- ----------------------------------------------------------------------------
-- 6. portal_notificacoes — leitura do prestador + staff TMS (dedup de envio)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "pn_select_own" ON public.portal_notificacoes;
CREATE POLICY "pn_select_own" ON public.portal_notificacoes
  FOR SELECT TO authenticated
  USING (
    cliente_id = public.f_obter_cliente_id_do_usuario()
    OR prestador_id = public.f_app_prestador_id()
    OR prestador_id IN (
      SELECT p.id FROM public.prestadores p
      WHERE p.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "pn_update_prestador_own" ON public.portal_notificacoes;
CREATE POLICY "pn_update_prestador_own" ON public.portal_notificacoes
  FOR UPDATE TO authenticated
  USING (
    prestador_id = public.f_app_prestador_id()
    OR prestador_id IN (
      SELECT p.id FROM public.prestadores p
      WHERE p.auth_user_id = auth.uid()
    )
  )
  WITH CHECK (
    prestador_id = public.f_app_prestador_id()
    OR prestador_id IN (
      SELECT p.id FROM public.prestadores p
      WHERE p.auth_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "pn_select_tms" ON public.portal_notificacoes;
CREATE POLICY "pn_select_tms" ON public.portal_notificacoes
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "pn_update_tms" ON public.portal_notificacoes;
CREATE POLICY "pn_update_tms" ON public.portal_notificacoes
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.tenant_usuarios tu
      WHERE tu.user_id = auth.uid()
    )
  );

-- ----------------------------------------------------------------------------
-- 7. Vínculo do prestador TESTE FIORINO (DEDICADA) com o usuário de teste
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_uid uuid;
BEGIN
  SELECT u.id INTO v_uid
  FROM auth.users u
  WHERE LOWER(u.email) = 'teste.fiorino@conexao.com'
  LIMIT 1;

  IF v_uid IS NOT NULL THEN
    UPDATE public.prestadores p
       SET auth_user_id = v_uid
     WHERE LOWER(COALESCE(p.email, '')) = 'teste.fiorino@conexao.com'
       AND (p.auth_user_id IS NULL OR p.auth_user_id <> v_uid);
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
