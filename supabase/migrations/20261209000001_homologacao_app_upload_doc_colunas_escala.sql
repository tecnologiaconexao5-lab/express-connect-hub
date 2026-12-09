-- ============================================================================
-- APP PRESTADOR — Envio de foto de documento do checklist de homologação
-- + horários reais de execução da alocação.
--
-- 1) RLS em public.prestador_homologacao_itens: permite ao prestador
--    autenticado (f_app_prestador_id()) ATUALIZAR os PRÓPRIOS itens — usado
--    pelo App para gravar anexo_url ao enviar a foto do documento.
--    (Leitura do prestador já existe na policy homolog_itens_prestador_select.)
-- 2) Storage bucket privado "homologacao-prestador": políticas de
--    SELECT/INSERT/UPDATE (e DELETE, por paridade) restritas à pasta raiz do
--    próprio prestador (foldername[1] = f_app_prestador_id()) OU ao staff TMS
--    (f_app_is_staff() — upload pelo TMS em EscalaLista). Substitui as
--    políticas amplas criadas em 20261208000000 (que liberavam qualquer
--    authenticated), mantendo o staff funcional.
-- 3) public.alocacoes_escala: colunas de horários reais (ADD COLUMN IF NOT
--    EXISTS): chegada, início/fim de carregamento e saída real.
--
-- 100% IDEMPOTENTE (DROP POLICY IF EXISTS + ADD COLUMN IF NOT EXISTS).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) prestador_homologacao_itens — UPDATE do próprio prestador
-- ----------------------------------------------------------------------------
ALTER TABLE public.prestador_homologacao_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "homolog_itens_prestador_update" ON public.prestador_homologacao_itens;
CREATE POLICY "homolog_itens_prestador_update" ON public.prestador_homologacao_itens
  FOR UPDATE TO authenticated
  USING (prestador_id = public.f_app_prestador_id())
  WITH CHECK (prestador_id = public.f_app_prestador_id());

-- SELECT do próprio prestador (idempotente; reforça a policy base).
DROP POLICY IF EXISTS "homolog_itens_prestador_select" ON public.prestador_homologacao_itens;
CREATE POLICY "homolog_itens_prestador_select" ON public.prestador_homologacao_itens
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

GRANT SELECT, UPDATE ON public.prestador_homologacao_itens TO authenticated;

-- ----------------------------------------------------------------------------
-- 2) Storage — bucket homologacao-prestador (prestador na própria pasta)
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('homologacao-prestador', 'homologacao-prestador', false, 10485760,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS "homologacao_bucket_select" ON storage.objects;
CREATE POLICY "homologacao_bucket_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'homologacao-prestador'
    AND (
      public.f_app_is_staff()
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
    )
  );

DROP POLICY IF EXISTS "homologacao_bucket_insert" ON storage.objects;
CREATE POLICY "homologacao_bucket_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'homologacao-prestador'
    AND (
      public.f_app_is_staff()
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
    )
  );

DROP POLICY IF EXISTS "homologacao_bucket_update" ON storage.objects;
CREATE POLICY "homologacao_bucket_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'homologacao-prestador'
    AND (
      public.f_app_is_staff()
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
    )
  )
  WITH CHECK (
    bucket_id = 'homologacao-prestador'
    AND (
      public.f_app_is_staff()
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
    )
  );

DROP POLICY IF EXISTS "homologacao_bucket_delete" ON storage.objects;
CREATE POLICY "homologacao_bucket_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'homologacao-prestador'
    AND (
      public.f_app_is_staff()
      OR (storage.foldername(name))[1] = public.f_app_prestador_id()::text
    )
  );

-- ----------------------------------------------------------------------------
-- 3) alocacoes_escala — horários reais (chegada / carregamento / saída)
-- ----------------------------------------------------------------------------
ALTER TABLE public.alocacoes_escala
  ADD COLUMN IF NOT EXISTS horario_chegada_real        timestamptz,
  ADD COLUMN IF NOT EXISTS horario_inicio_carregamento timestamptz,
  ADD COLUMN IF NOT EXISTS horario_fim_carregamento    timestamptz,
  ADD COLUMN IF NOT EXISTS horario_saida_real          timestamptz;

COMMENT ON COLUMN public.alocacoes_escala.horario_chegada_real IS
  'Horário real de chegada do motorista ao local (App Prestador).';
COMMENT ON COLUMN public.alocacoes_escala.horario_inicio_carregamento IS
  'Horário real de início do carregamento (App Prestador).';
COMMENT ON COLUMN public.alocacoes_escala.horario_fim_carregamento IS
  'Horário real de fim do carregamento (App Prestador).';
COMMENT ON COLUMN public.alocacoes_escala.horario_saida_real IS
  'Horário real de saída do local após o carregamento (App Prestador).';

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
