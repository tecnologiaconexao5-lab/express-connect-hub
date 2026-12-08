-- ============================================================================
-- PROMPT 5A — LIBERAR CHECKLISTS AO PRESTADOR (RLS) + CANHOTO NF FRENTE/VERSO
--
-- 1) RLS de leitura para o App do Prestador:
--    - checklist_modelos       (SELECT modelos ativos)
--    - checklist_modelo_itens  (SELECT itens de modelos ativos)
--    - alocacao_checklist_respostas (SELECT/INSERT/UPDATE do prestador da alocação)
--    - storage.objects (upload/leitura de fotos de checklist pelo prestador)
-- 2) Colunas de canhoto físico da NF em delivery_proofs:
--    tipo_comprovante, canhoto_frente_url, canhoto_verso_url
--
-- IDEMPOTENTE (DROP POLICY IF EXISTS + ADD COLUMN IF NOT EXISTS).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) Colunas de canhoto físico NF em delivery_proofs
-- ----------------------------------------------------------------------------
ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS tipo_comprovante TEXT;

ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS canhoto_frente_url TEXT;

ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS canhoto_verso_url TEXT;

COMMENT ON COLUMN public.delivery_proofs.tipo_comprovante IS
  'Tipo de comprovação: canhoto_fisico_foto | assinatura_digital';
COMMENT ON COLUMN public.delivery_proofs.canhoto_frente_url IS
  'Foto da FRENTE do canhoto físico da NF (fallback: foto_canhoto_url).';
COMMENT ON COLUMN public.delivery_proofs.canhoto_verso_url IS
  'Foto do VERSO do canhoto físico da NF.';

-- ----------------------------------------------------------------------------
-- 2) RLS — checklist_modelos: leitura de modelos ATIVOS para autenticados
-- ----------------------------------------------------------------------------
ALTER TABLE public.checklist_modelos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checklist_modelos_prestador_select" ON public.checklist_modelos;
CREATE POLICY "checklist_modelos_prestador_select"
  ON public.checklist_modelos
  FOR SELECT
  TO authenticated
  USING (auth.uid() IS NOT NULL AND ativo = true);

-- ----------------------------------------------------------------------------
-- 3) RLS — checklist_modelo_itens: leitura dos itens de modelos ATIVOS
-- ----------------------------------------------------------------------------
ALTER TABLE public.checklist_modelo_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checklist_modelo_itens_prestador_select" ON public.checklist_modelo_itens;
CREATE POLICY "checklist_modelo_itens_prestador_select"
  ON public.checklist_modelo_itens
  FOR SELECT
  TO authenticated
  USING (
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.checklist_modelos m
       WHERE m.id = checklist_modelo_itens.modelo_id
         AND m.ativo = true
    )
  );

-- ----------------------------------------------------------------------------
-- 4) RLS — alocacao_checklist_respostas: prestador vinculado à alocação
--    (SELECT/INSERT/UPDATE) + staff (já existente mantido)
-- ----------------------------------------------------------------------------
ALTER TABLE public.alocacao_checklist_respostas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "aloc_checklist_resp_prestador" ON public.alocacao_checklist_respostas;
CREATE POLICY "aloc_checklist_resp_prestador"
  ON public.alocacao_checklist_respostas
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.alocacoes_escala ae
        JOIN public.prestadores p ON p.id = ae.prestador_id
       WHERE ae.id = alocacao_checklist_respostas.alocacao_id
         AND (
           ae.prestador_id = public.f_app_prestador_id()
           OR p.auth_user_id = auth.uid()
         )
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
        FROM public.alocacoes_escala ae
        JOIN public.prestadores p ON p.id = ae.prestador_id
       WHERE ae.id = alocacao_checklist_respostas.alocacao_id
         AND (
           ae.prestador_id = public.f_app_prestador_id()
           OR p.auth_user_id = auth.uid()
         )
    )
  );

-- Garantir acesso do staff (idempotente — preserva a policy existente).
DROP POLICY IF EXISTS "aloc_checklist_resp_staff" ON public.alocacao_checklist_respostas;
CREATE POLICY "aloc_checklist_resp_staff"
  ON public.alocacao_checklist_respostas
  FOR ALL
  TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

-- ----------------------------------------------------------------------------
-- 5) Storage — upload/leitura das fotos de checklist pelo prestador
--    Buckets: driver-evidence (privado) e comprovantes-entrega (público).
--    Autoriza quando a pasta raiz é o próprio uid/prestador ou quando o
--    segundo nível é "checklist" (padrão <uid>/checklist/...).
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "checklist_storage_prestador_select" ON storage.objects;
CREATE POLICY "checklist_storage_prestador_select"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id IN ('driver-evidence', 'comprovantes-entrega')
    AND auth.uid() IS NOT NULL
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
      OR (storage.foldername(name))[2] = 'checklist'
    )
  );

DROP POLICY IF EXISTS "checklist_storage_prestador_insert" ON storage.objects;
CREATE POLICY "checklist_storage_prestador_insert"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id IN ('driver-evidence', 'comprovantes-entrega')
    AND auth.uid() IS NOT NULL
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
      OR (storage.foldername(name))[2] = 'checklist'
    )
  );

DROP POLICY IF EXISTS "checklist_storage_prestador_update" ON storage.objects;
CREATE POLICY "checklist_storage_prestador_update"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id IN ('driver-evidence', 'comprovantes-entrega')
    AND auth.uid() IS NOT NULL
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
      OR (storage.foldername(name))[2] = 'checklist'
    )
  )
  WITH CHECK (
    bucket_id IN ('driver-evidence', 'comprovantes-entrega')
    AND auth.uid() IS NOT NULL
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
      OR (storage.foldername(name))[2] = 'checklist'
    )
  );

-- ----------------------------------------------------------------------------
-- 6) GRANTs (idempotentes)
-- ----------------------------------------------------------------------------
GRANT SELECT ON public.checklist_modelos TO authenticated;
GRANT SELECT ON public.checklist_modelo_itens TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.alocacao_checklist_respostas TO authenticated;

NOTIFY pgrst, 'reload schema';
