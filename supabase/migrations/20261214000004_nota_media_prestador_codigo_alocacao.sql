-- ============================================================================
-- 20261214000004 — Nota média do prestador + código ALOC único por data
--
-- 1) prestadores.nota_media: média das avaliações (portal_avaliacoes),
--    recalculada automaticamente por trigger e por RPC.
-- 2) f_gerar_codigo_alocacao(): advisory lock transacional + sequencial por
--    data da operação (data_operacao quando existir, senão data_escala/CURRENT_DATE),
--    garantindo ALOC-AAAAMMDD-NNNN sem duplicatas e corrigindo códigos antigos.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Nota média do prestador
-- ----------------------------------------------------------------------------
ALTER TABLE public.prestadores
  ADD COLUMN IF NOT EXISTS nota_media numeric(4,2);

CREATE OR REPLACE FUNCTION public.f_recalcular_nota_media_prestador(p_prestador_id uuid)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_media numeric;
BEGIN
  IF p_prestador_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT ROUND(AVG(pa.nota)::numeric, 2)
    INTO v_media
    FROM public.portal_avaliacoes pa
   WHERE pa.prestador_id = p_prestador_id
     AND pa.nota IS NOT NULL;

  UPDATE public.prestadores
     SET nota_media = v_media
   WHERE id = p_prestador_id;

  RETURN v_media;
END;
$$;

GRANT EXECUTE ON FUNCTION public.f_recalcular_nota_media_prestador(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.f_trg_recalcular_nota_media_prestador()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.f_recalcular_nota_media_prestador(OLD.prestador_id);
    RETURN OLD;
  END IF;
  PERFORM public.f_recalcular_nota_media_prestador(NEW.prestador_id);
  IF TG_OP = 'UPDATE' AND OLD.prestador_id IS DISTINCT FROM NEW.prestador_id THEN
    PERFORM public.f_recalcular_nota_media_prestador(OLD.prestador_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_recalcular_nota_media_prestador ON public.portal_avaliacoes;
CREATE TRIGGER trg_recalcular_nota_media_prestador
  AFTER INSERT OR UPDATE OR DELETE ON public.portal_avaliacoes
  FOR EACH ROW
  EXECUTE FUNCTION public.f_trg_recalcular_nota_media_prestador();

-- Backfill: média das avaliações já existentes por prestador.
UPDATE public.prestadores p
   SET nota_media = sub.media
  FROM (
    SELECT prestador_id, ROUND(AVG(nota)::numeric, 2) AS media
      FROM public.portal_avaliacoes
     WHERE prestador_id IS NOT NULL AND nota IS NOT NULL
     GROUP BY prestador_id
  ) sub
 WHERE p.id = sub.prestador_id;

-- ----------------------------------------------------------------------------
-- 2. Código único ALOC-AAAAMMDD-NNNN
-- ----------------------------------------------------------------------------
-- Corrige eventuais duplicatas existentes (mantém o primeiro e renumera os demais).
DO $$
DECLARE
  r record;
  v_data_key text;
  v_seq int;
BEGIN
  FOR r IN
    SELECT id, data_escala, codigo_alocacao,
           ROW_NUMBER() OVER (
             PARTITION BY codigo_alocacao
             ORDER BY created_at NULLS LAST, id
           ) AS rn
      FROM public.alocacoes_escala
     WHERE codigo_alocacao IS NOT NULL
  LOOP
    IF r.rn > 1 THEN
      v_data_key := TO_CHAR(COALESCE(r.data_escala, CURRENT_DATE), 'YYYYMMDD');
      PERFORM pg_advisory_xact_lock(hashtext('aloc-codigo-' || v_data_key));
      SELECT COALESCE(MAX(SUBSTRING(codigo_alocacao FROM '([0-9]+)$')::INT), 0)
        INTO v_seq
        FROM public.alocacoes_escala
       WHERE codigo_alocacao ~ ('^ALOC-' || v_data_key || '-[0-9]+$');
      UPDATE public.alocacoes_escala
         SET codigo_alocacao = 'ALOC-' || v_data_key || '-' || LPAD((v_seq + 1)::TEXT, 4, '0')
       WHERE id = r.id;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.f_gerar_codigo_alocacao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_data_txt text;
  v_data date;
  v_data_key text;
  v_seq int;
BEGIN
  -- Data da operação: usa data_operacao quando existir, senão data_escala/CURRENT_DATE.
  v_data_txt := COALESCE(
    NULLIF(BTRIM(COALESCE(to_jsonb(NEW) ->> 'data_operacao', '')), ''),
    NULLIF(BTRIM(COALESCE(to_jsonb(NEW) ->> 'data_escala', '')), ''),
    TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD')
  );

  BEGIN
    v_data := v_data_txt::date;
  EXCEPTION WHEN others THEN
    v_data := CURRENT_DATE;
  END;

  v_data_key := TO_CHAR(v_data, 'YYYYMMDD');

  -- Mantém o código apenas se for válido e pertencer à mesma data da operação.
  IF NEW.codigo_alocacao IS NOT NULL
     AND NEW.codigo_alocacao ~ '^ALOC-[0-9]{8}-[0-9]{4,}$'
     AND NEW.codigo_alocacao LIKE ('ALOC-' || v_data_key || '-%') THEN
    RETURN NEW;
  END IF;

  -- Serializa a geração por data para impedir códigos duplicados.
  PERFORM pg_advisory_xact_lock(hashtext('aloc-codigo-' || v_data_key));

  SELECT COALESCE(MAX(SUBSTRING(codigo_alocacao FROM '([0-9]+)$')::INT), 0) + 1
    INTO v_seq
    FROM public.alocacoes_escala
   WHERE codigo_alocacao ~ ('^ALOC-' || v_data_key || '-[0-9]+$')
     AND id IS DISTINCT FROM NEW.id;

  NEW.codigo_alocacao := 'ALOC-' || v_data_key || '-' || LPAD(v_seq::TEXT, 4, '0');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gerar_codigo_alocacao ON public.alocacoes_escala;
CREATE TRIGGER trg_gerar_codigo_alocacao
  BEFORE INSERT OR UPDATE OF data_escala, codigo_alocacao ON public.alocacoes_escala
  FOR EACH ROW
  EXECUTE FUNCTION public.f_gerar_codigo_alocacao();

CREATE UNIQUE INDEX IF NOT EXISTS uq_alocacoes_codigo_alocacao
  ON public.alocacoes_escala (codigo_alocacao)
  WHERE codigo_alocacao IS NOT NULL;

NOTIFY pgrst, 'reload schema';
