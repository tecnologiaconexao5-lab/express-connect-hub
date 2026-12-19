-- ============================================================================
-- SETOR 8 — RADAR DE NOTÍCIAS (FONTES REAIS + ATUALIZAÇÃO DIÁRIA)
-- ----------------------------------------------------------------------------
-- SOMENTE EM DISCO (NÃO APLICAR EM PRODUÇÃO SEM AUTORIZAÇÃO).
--
-- Regra de negócio:
--   - O App exibe notícias/utilidades reais de fontes públicas oficiais
--     (rodízio CET-SP, feriados BrasilAPI etc.).
--   - Staff/admin podem publicar/editar avisos operacionais manualmente.
--   - Prestadores autenticados leem apenas registros ativos e não expirados.
--   - A Edge Function `radar-noticias-sync` grava com service_role e
--     deduplica por `hash_dedup` (upsert onConflict: 'hash_dedup').
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tabela public.radar_noticias
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.radar_noticias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria text NOT NULL,
  titulo text NOT NULL,
  resumo text,
  regiao text,
  fonte_nome text NOT NULL,
  fonte_url text,
  publicado_em timestamptz NOT NULL DEFAULT now(),
  valido_ate timestamptz NULL,
  dados_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  hash_dedup text NOT NULL UNIQUE,
  ativo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT radar_noticias_categoria_check CHECK (
    categoria IN (
      'rodizio',
      'transito_alagamento',
      'combustivel',
      'pedagio',
      'feriado',
      'aviso_operacional'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_radar_noticias_categoria
  ON public.radar_noticias (categoria, publicado_em DESC);
CREATE INDEX IF NOT EXISTS idx_radar_noticias_publicado
  ON public.radar_noticias (publicado_em DESC);
CREATE INDEX IF NOT EXISTS idx_radar_noticias_valido_ate
  ON public.radar_noticias (valido_ate);

CREATE OR REPLACE FUNCTION public.f_radar_noticias_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_radar_noticias_updated_at ON public.radar_noticias;
CREATE TRIGGER trg_radar_noticias_updated_at
  BEFORE UPDATE ON public.radar_noticias
  FOR EACH ROW
  EXECUTE FUNCTION public.f_radar_noticias_updated_at();

-- ----------------------------------------------------------------------------
-- 2. RLS — leitura autenticada (ativo e não expirado) + escrita staff/admin
-- ----------------------------------------------------------------------------
ALTER TABLE public.radar_noticias ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.radar_noticias FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.radar_noticias TO authenticated;
GRANT ALL ON public.radar_noticias TO service_role;

DROP POLICY IF EXISTS rn_select_public ON public.radar_noticias;
DROP POLICY IF EXISTS rn_select_staff ON public.radar_noticias;
DROP POLICY IF EXISTS rn_insert_staff ON public.radar_noticias;
DROP POLICY IF EXISTS rn_update_staff ON public.radar_noticias;
DROP POLICY IF EXISTS rn_delete_staff ON public.radar_noticias;

-- Prestador autenticado lê somente notícias ativas e dentro da validade.
CREATE POLICY rn_select_public ON public.radar_noticias
  FOR SELECT TO authenticated
  USING (
    ativo = true
    AND (valido_ate IS NULL OR valido_ate > now())
  );

-- Staff/admin enxerga inclusive registros inativos/expirados (gestão manual).
CREATE POLICY rn_select_staff ON public.radar_noticias
  FOR SELECT TO authenticated
  USING (public.f_app_is_staff());

CREATE POLICY rn_insert_staff ON public.radar_noticias
  FOR INSERT TO authenticated
  WITH CHECK (public.f_app_is_staff());

CREATE POLICY rn_update_staff ON public.radar_noticias
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

CREATE POLICY rn_delete_staff ON public.radar_noticias
  FOR DELETE TO authenticated
  USING (public.f_app_is_staff());

COMMENT ON TABLE public.radar_noticias IS
  'SETOR 8: Radar de Notícias do App Prestador. Leitura pública autenticada (ativo e não expirado); curadoria manual restrita a staff/admin via f_app_is_staff(); sincronização automática usa service_role com deduplicação por hash_dedup.';
COMMENT ON POLICY rn_select_public ON public.radar_noticias IS
  'SETOR 8: prestador autenticado lê apenas notícias ativas e não expiradas.';
COMMENT ON POLICY rn_insert_staff ON public.radar_noticias IS
  'SETOR 8: somente staff/admin (f_app_is_staff) pode inserir avisos/notícias.';

-- ----------------------------------------------------------------------------
-- 3. Exemplo de agendamento diário (Supabase Cron / pg_cron) — NÃO EXECUTADO
-- ----------------------------------------------------------------------------
-- Requer as extensões pg_cron e pg_net habilitadas no projeto Supabase.
-- Substitua <PROJECT_REF> e <SERVICE_ROLE_KEY> pelos valores do ambiente
-- (nunca versione a service_role key).
--
-- SELECT cron.schedule(
--   'radar-noticias-sync-diario',
--   '0 5 * * *', -- 05:00 UTC (02:00 horário de Brasília)
--   $$
--   SELECT net.http_post(
--     url := 'https://<PROJECT_REF>.supabase.co/functions/v1/radar-noticias-sync',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <SERVICE_ROLE_KEY>'
--     ),
--     body := '{}'::jsonb
--   );
--   $$
-- );
--
-- Para remover o agendamento futuramente:
-- SELECT cron.unschedule('radar-noticias-sync-diario');

COMMIT;
