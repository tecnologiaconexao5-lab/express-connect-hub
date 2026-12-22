-- ============================================================================
-- 20261223000000_os_historico_diario_realtime.sql
-- PROMPT 7/8 — Diário da OS (os_historico): privacidade RLS + Realtime.
--
-- Privacidade:
--   - Staff (f_portal_is_staff()) lê normalmente todas as linhas.
--   - Portal do Cliente (não-staff) continua lendo as linhas operacionais da
--     própria OS, mas NÃO enxerga notas internas do Diário (acao LIKE 'DIARIO_OS|%').
--   - A regra vale para REST/PostgREST e Realtime (Realtime respeita RLS).
--
-- Realtime:
--   - Publica public.os_historico em supabase_realtime de forma idempotente.
-- Arquivo idempotente (pode ser reexecutado com segurança).
-- ============================================================================

DROP POLICY IF EXISTS "os_historico_select_own_portal" ON public.os_historico;

CREATE POLICY "os_historico_select_own_portal"
  ON public.os_historico
  FOR SELECT
  TO authenticated
  USING (
    public.f_portal_is_staff()
    OR (
      COALESCE(acao, '') NOT LIKE 'DIARIO_OS|%'
      AND EXISTS (
        SELECT 1
        FROM public.ordens_servico os
        WHERE os.id = os_historico.ordem_servico_id
          AND os.cliente_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND os.cliente_id::uuid = public.f_portal_cliente_id()
      )
    )
  );

DO $$
BEGIN
  IF to_regclass('public.os_historico') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'os_historico'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.os_historico;
    END IF;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
