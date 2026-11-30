-- ============================================================================
-- ETAPA 4A — ALCANCE NA REDE DE OPORTUNIDADES + REENVIO (push real)
-- ----------------------------------------------------------------------------
-- 1. rede_oportunidades.reenviado_em  → registra o último reenvio de alerta.
-- 2. rede_visualizacoes.visualizado_em → timestamp canônico do "visualizou".
--    (as linhas existentes são migradas a partir de created_at)
--
-- RLS: rede_oportunidades/rede_visualizacoes já possuem policy para
-- authenticated (USING true). Nada a alterar para o painel de alcance.
--
-- Idempotente (ADD COLUMN IF NOT EXISTS + UPDATE condicional + CREATE INDEX).
-- ============================================================================

BEGIN;

ALTER TABLE public.rede_oportunidades
  ADD COLUMN IF NOT EXISTS reenviado_em TIMESTAMPTZ;

ALTER TABLE public.rede_visualizacoes
  ADD COLUMN IF NOT EXISTS visualizado_em TIMESTAMPTZ;

-- Backfill idempotente: usa o created_at existente como visualizado_em.
UPDATE public.rede_visualizacoes
   SET visualizado_em = created_at
 WHERE visualizado_em IS NULL
   AND created_at IS NOT NULL;

-- Apoio ao painel de alcance (por oportunidade + status).
CREATE INDEX IF NOT EXISTS idx_rede_visualizacoes_oportunidade_status
  ON public.rede_visualizacoes (oportunidade_id, status);

COMMENT ON COLUMN public.rede_oportunidades.reenviado_em IS
  'ETAPA-4A — Último reenvio do alerta na Rede de Oportunidades.';
COMMENT ON COLUMN public.rede_visualizacoes.visualizado_em IS
  'ETAPA-4A — Momento em que o prestador visualizou/demonstrou interesse.';

COMMIT;
