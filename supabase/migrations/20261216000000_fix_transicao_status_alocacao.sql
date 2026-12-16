-- ============================================================================
-- 20261216000000_fix_transicao_status_alocacao.sql
--
-- Corrige o bloqueio "TRANSICAO INVALIDA: aguardando_aceite -> aguardando_aceite"
-- ao editar data/horários/KM/veículo/motorista/paradas de uma alocação existente.
--
-- Regra: a validação de transição de status SÓ é executada quando o status
-- realmente muda (OLD.status IS DISTINCT FROM NEW.status). O trigger tem guarda
-- no WHEN e a função também retorna NEW imediatamente quando o status não mudou,
-- permitindo qualquer UPDATE de campos operacionais enquanto a alocação estiver
-- em aguardando_aceite (ou qualquer outro status).
--
-- Idempotente: CREATE OR REPLACE + DROP/CREATE TRIGGER.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_validar_transicao_status_alocacao()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_old text := LOWER(TRIM(COALESCE(OLD.status, '')));
  v_new text := LOWER(TRIM(COALESCE(NEW.status, '')));
  v_permitidos text[];
BEGIN
  -- Editar a alocação sem mudar o status NUNCA é transição de status.
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF v_old = '' OR v_new = '' THEN
    RETURN NEW;
  END IF;

  v_permitidos := CASE v_old
    WHEN 'planejada' THEN ARRAY['aguardando_aceite', 'aceita', 'cancelada', 'indisponivel']
    WHEN 'aguardando_aceite' THEN ARRAY['aceita', 'recusada', 'cancelada', 'planejada']
    WHEN 'aceita' THEN ARRAY['em_rota', 'concluida', 'cancelada']
    WHEN 'em_rota' THEN ARRAY['concluida', 'ocorrencia', 'cancelada']
    WHEN 'ocorrencia' THEN ARRAY['em_rota', 'concluida', 'cancelada']
    WHEN 'recusada' THEN ARRAY['planejada', 'aguardando_aceite', 'cancelada']
    WHEN 'indisponivel' THEN ARRAY['planejada', 'aguardando_aceite', 'aceita', 'cancelada']
    WHEN 'concluida' THEN ARRAY[]::text[]
    WHEN 'cancelada' THEN ARRAY[]::text[]
    ELSE NULL
  END;

  -- Status legado/desconhecido: não bloqueia (fail-open) para não travar edições.
  IF v_permitidos IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT (v_new = ANY (v_permitidos)) THEN
    RAISE EXCEPTION 'TRANSICAO INVALIDA: % -> %', v_old, v_new
      USING ERRCODE = '22023';
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_validar_transicao_status_alocacao ON public.alocacoes_escala;

CREATE TRIGGER trg_validar_transicao_status_alocacao
  BEFORE UPDATE OF status ON public.alocacoes_escala
  FOR EACH ROW
  WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION public.f_validar_transicao_status_alocacao();

COMMENT ON FUNCTION public.f_validar_transicao_status_alocacao() IS
  'Valida transição de status de alocacoes_escala somente quando NEW.status é diferente de OLD.status; edições de data/campos não alteram o status.';
