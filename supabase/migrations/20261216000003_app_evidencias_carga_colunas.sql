-- ============================================================================
-- Evidências do App no TMS — colunas opcionais de fotos/carga em alocações
-- (complementam metadata.app_motorista e rota_paradas).
-- ============================================================================

ALTER TABLE public.alocacoes_escala
  ADD COLUMN IF NOT EXISTS foto_carregamento text,
  ADD COLUMN IF NOT EXISTS foto_coleta text,
  ADD COLUMN IF NOT EXISTS foto_chegada text,
  ADD COLUMN IF NOT EXISTS foto_carga text,
  ADD COLUMN IF NOT EXISTS fotos_carga jsonb DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.alocacoes_escala.foto_carregamento IS
  'Foto do veiculo carregado / carga enviada pelo App do motorista.';
COMMENT ON COLUMN public.alocacoes_escala.foto_coleta IS
  'Foto da coleta enviada pelo App do motorista.';
COMMENT ON COLUMN public.alocacoes_escala.foto_chegada IS
  'Foto de chegada no CD/origem enviada pelo App do motorista.';
COMMENT ON COLUMN public.alocacoes_escala.foto_carga IS
  'Alias legado de foto do veiculo carregado / carga.';
COMMENT ON COLUMN public.alocacoes_escala.fotos_carga IS
  'Lista adicional de fotos da carga/veiculo carregado.';

NOTIFY pgrst, 'reload schema';
