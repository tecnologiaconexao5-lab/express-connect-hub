-- ============================================================================
-- PROMPT B — Presença 12 status, folgas/indisponibilidade, avaliação do cliente
-- e controle de canhoto físico devolvido.
--
-- 1) alocacoes_escala.status aceita 'indisponivel' (folga/indisponibilidade).
-- 2) delivery_proofs — flags de devolução do canhoto físico na base.
-- 3) RPC pública de avaliação da operação (1–5 estrelas + comentário).
--
-- IDEMPOTENTE.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) CHECK de status com 'indisponivel'
-- ----------------------------------------------------------------------------
ALTER TABLE public.alocacoes_escala DROP CONSTRAINT IF EXISTS alocacoes_escala_status_check;
ALTER TABLE public.alocacoes_escala
  ADD CONSTRAINT alocacoes_escala_status_check CHECK (
    status IN (
      'planejada', 'aguardando_aceite', 'aceita', 'recusada', 'em_rota',
      'concluida', 'cancelada', 'ocorrencia', 'indisponivel'
    )
  );

-- ----------------------------------------------------------------------------
-- 2) delivery_proofs — canhoto físico devolvido na base
-- ----------------------------------------------------------------------------
ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS canhoto_fisico_devolvido boolean NOT NULL DEFAULT false;
ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS canhoto_devolvido_por text;
ALTER TABLE public.delivery_proofs
  ADD COLUMN IF NOT EXISTS canhoto_devolvido_em timestamptz;

COMMENT ON COLUMN public.delivery_proofs.canhoto_fisico_devolvido IS
  'true quando o canhoto físico da NF foi devolvido/arquivado na base.';
COMMENT ON COLUMN public.delivery_proofs.canhoto_devolvido_por IS
  'Recebedor interno na base que confirmou a devolução do canhoto físico.';
COMMENT ON COLUMN public.delivery_proofs.canhoto_devolvido_em IS
  'Data/hora da confirmação de devolução do canhoto físico.';

-- ----------------------------------------------------------------------------
-- 3) RPC pública de avaliação (token de acompanhamento)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_registrar_avaliacao_acompanhamento_cliente(
  p_token text,
  p_nota int,
  p_comentario text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_a        RECORD;
  v_meta     jsonb;
  v_avaliacao jsonb;
  v_auditoria jsonb;
BEGIN
  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido ou expirado');
  END IF;

  IF p_nota IS NULL OR p_nota < 1 OR p_nota > 5 THEN
    RETURN jsonb_build_object('ok', false, 'error', 'A nota deve ser entre 1 e 5 estrelas');
  END IF;

  SELECT a.id, a.cliente_id, a.ordem_servico_id, a.prestador_id, a.metadata
    INTO v_a
    FROM public.alocacoes_escala a
   WHERE a.metadata->>'token_acompanhamento' = btrim(p_token)
     AND coalesce(a.status, '') NOT IN ('cancelada', 'cancelado', 'recusada')
   ORDER BY a.updated_at DESC NULLS LAST
   LIMIT 1;

  IF v_a.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido ou expirado');
  END IF;

  v_meta := coalesce(v_a.metadata, '{}'::jsonb);
  v_avaliacao := jsonb_build_object(
    'nota', p_nota,
    'comentario', coalesce(p_comentario, ''),
    'data_hora', now(),
    'origem', 'acompanhamento_cliente'
  );
  v_auditoria := case
    when jsonb_typeof(v_meta->'auditoria') = 'array' then v_meta->'auditoria'
    else '[]'::jsonb
  end;
  v_auditoria := v_auditoria || jsonb_build_array(jsonb_build_object(
    'usuario', 'cliente_acompanhamento',
    'data_hora', now(),
    'acao', 'avaliacao',
    'campo', 'avaliacao_operacao',
    'valor_anterior', v_meta->'avaliacao_operacao',
    'valor_novo', v_avaliacao
  ));

  UPDATE public.alocacoes_escala
     SET metadata = v_meta || jsonb_build_object(
           'avaliacao_operacao', v_avaliacao,
           'auditoria', v_auditoria
         ),
         updated_at = now()
   WHERE id = v_a.id;

  INSERT INTO public.portal_avaliacoes
    (cliente_id, os_id, prestador_id, nota, comentario, canal, metadata)
  VALUES
    (v_a.cliente_id, v_a.ordem_servico_id, v_a.prestador_id, p_nota,
     coalesce(p_comentario, ''), 'acompanhamento_cliente',
     jsonb_build_object('alocacao_id', v_a.id, 'origem', 'acompanhamento_cliente'));

  RETURN jsonb_build_object('ok', true, 'nota', p_nota, 'avaliacao', v_avaliacao);
END;
$$;

REVOKE ALL ON FUNCTION public.f_registrar_avaliacao_acompanhamento_cliente(text, int, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.f_registrar_avaliacao_acompanhamento_cliente(text, int, text) TO anon, authenticated;

COMMENT ON FUNCTION public.f_registrar_avaliacao_acompanhamento_cliente(text, int, text) IS
  'Avaliação pública (por token) da rotina dedicada; persiste em portal_avaliacoes e metadata.avaliacao_operacao.';

NOTIFY pgrst, 'reload schema';
