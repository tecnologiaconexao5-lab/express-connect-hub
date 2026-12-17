-- ============================================================================
-- Limpeza de spam/órfãos em ocorrências da Torre
--
-- Remove registros sem vínculo operacional válido (os_id/alocacao_id) ou com
-- links suspeitos (http://, https://, .onion) em tipo/descricao/status/metadata.
-- Idempotente: pode ser executada novamente sem efeitos colaterais.
-- ============================================================================

DO $$
BEGIN
  IF to_regclass('public.ocorrencias') IS NOT NULL THEN
    DELETE FROM public.ocorrencias
    WHERE (os_id IS NULL AND alocacao_id IS NULL)
       OR (
         concat_ws(
           ' ',
           coalesce(tipo, ''),
           coalesce(descricao, ''),
           coalesce(status, ''),
           coalesce(metadata::text, '')
         ) ~* '(https?://|\.onion(?:[^a-z0-9-]|$)|visit\s+https?://)'
       );
  END IF;

  IF to_regclass('public.parada_ocorrencias') IS NOT NULL THEN
    EXECUTE $sql$
      DELETE FROM public.parada_ocorrencias
      WHERE (os_id IS NULL AND alocacao_id IS NULL)
         OR (
           concat_ws(
             ' ',
             coalesce(tipo, ''),
             coalesce(descricao, ''),
             coalesce(status, ''),
             coalesce(metadata::text, '')
           ) ~* '(https?://|\.onion(?:[^a-z0-9-]|$)|visit\s+https?://)'
         )
    $sql$;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
