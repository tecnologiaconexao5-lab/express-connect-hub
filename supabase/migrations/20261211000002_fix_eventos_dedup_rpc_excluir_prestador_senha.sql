-- PROMPT 1 — Correções cirúrgicas (2026-12-11)
-- (1) Guard de deduplicação em public.eventos_oficiais (elimina 23505/409
--     sobre uq_eventos_oficiais_dedup sem reescrever os 25 writers).
-- (2) RPC public.f_excluir_prestador_admin(uuid) — limpa/desvincula dependentes
--     antes de excluir o prestador.
-- (3) Senha administrativa padronizada em configuracoes_sistema.senha_admin.
-- Idempotente e SEM BEGIN/COMMIT (transação gerida pelo script _apply_*.cjs).

-- ===========================================================================
-- 1) DEDUP DE eventos_oficiais — "ON CONFLICT DO NOTHING" via BEFORE INSERT
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.f_eventos_oficiais_dedup_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $function$
BEGIN
  -- Eventos de autenticação ficam fora do índice parcial de dedup.
  IF NEW.event_type LIKE 'auth.%' THEN
    RETURN NEW;
  END IF;

  -- Se já existe um evento com a mesma chave (event_type, entity_type, entity_id),
  -- descarta silenciosamente este INSERT (equivale a ON CONFLICT DO NOTHING).
  IF EXISTS (
    SELECT 1
      FROM public.eventos_oficiais e
     WHERE e.event_type = NEW.event_type
       AND e.entity_type = NEW.entity_type
       AND e.entity_id = NEW.entity_id
       AND e.id <> NEW.id
  ) THEN
    RETURN NULL;
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_eventos_oficiais_dedup_guard ON public.eventos_oficiais;
CREATE TRIGGER trg_eventos_oficiais_dedup_guard
  BEFORE INSERT ON public.eventos_oficiais
  FOR EACH ROW
  EXECUTE FUNCTION public.f_eventos_oficiais_dedup_guard();

-- ===========================================================================
-- 2) RPC de EXCLUSÃO ADMINISTRATIVA DE PRESTADOR
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.f_excluir_prestador_admin(p_prestador_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_existe boolean;
  v_os_desvinculadas int := 0;
  v_candidatos_desvinculados int := 0;
  v_alocacoes_removidas int := 0;
  v_veiculos_desvinculados int := 0;
  v_homolog_itens_removidos int := 0;
  v_notificacoes_removidas int := 0;
BEGIN
  IF p_prestador_id IS NULL THEN
    RAISE EXCEPTION 'p_prestador_id obrigatorio' USING ERRCODE = '22023';
  END IF;

  SELECT EXISTS (SELECT 1 FROM public.prestadores WHERE id = p_prestador_id)
    INTO v_existe;
  IF NOT v_existe THEN
    RAISE EXCEPTION 'Prestador % nao encontrado', p_prestador_id USING ERRCODE = 'P0002';
  END IF;

  -- (a) Desvincular ordens de serviço (FK prestador -> SET NULL; zera prestador_id TEXT)
  UPDATE public.ordens_servico
     SET prestador = NULL,
         prestador_id = NULL,
         updated_at = now()
   WHERE prestador = p_prestador_id
      OR prestador_id = p_prestador_id::text;
  GET DIAGNOSTICS v_os_desvinculadas = ROW_COUNT;

  -- (b) Desvincular candidatos (FK NO ACTION, sem cascade)
  UPDATE public.candidatos
     SET prestador_id = NULL
   WHERE prestador_id = p_prestador_id;
  GET DIAGNOSTICS v_candidatos_desvinculados = ROW_COUNT;

  -- (c) Remover alocações SEM vínculo fiscal (e não finalizadas, preservando
  --     operações concluídas com POD/histórico). As com vínculo fiscal são
  --     mantidas e ficam com prestador_id = NULL via FK SET NULL.
  DELETE FROM public.alocacoes_escala a
   WHERE a.prestador_id = p_prestador_id
     AND COALESCE(a.finalizada, false) = false
     AND (
       a.ordem_servico_id IS NULL
       OR (
         NOT EXISTS (SELECT 1 FROM public.fiscal_ctes f
                      WHERE f.ordem_servico_id = a.ordem_servico_id)
         AND NOT EXISTS (SELECT 1 FROM public.fiscal_nfse f
                      WHERE f.ordem_servico_id = a.ordem_servico_id)
         AND NOT EXISTS (SELECT 1 FROM public.fiscal_mdfes f
                      WHERE f.ordem_servico_id = a.ordem_servico_id)
         AND NOT EXISTS (SELECT 1 FROM public.fiscal_documentos_vinculados f
                      WHERE f.ordem_servico_id = a.ordem_servico_id)
       )
     );
  GET DIAGNOSTICS v_alocacoes_removidas = ROW_COUNT;

  -- (d) Desvincular veículos do prestador
  UPDATE public.veiculos
     SET prestador_vinculado = NULL,
         updated_at = now()
   WHERE prestador_vinculado = p_prestador_id;
  GET DIAGNOSTICS v_veiculos_desvinculados = ROW_COUNT;

  -- (e) Itens de homologação
  DELETE FROM public.prestador_homologacao_itens
   WHERE prestador_id = p_prestador_id;
  GET DIAGNOSTICS v_homolog_itens_removidos = ROW_COUNT;

  -- (f) Notificações do portal
  DELETE FROM public.portal_notificacoes
   WHERE prestador_id = p_prestador_id;
  GET DIAGNOSTICS v_notificacoes_removidas = ROW_COUNT;

  -- (g) Excluir o prestador (demais FKs CASCADE/SET NULL tratam o restante)
  DELETE FROM public.prestadores WHERE id = p_prestador_id;

  RETURN jsonb_build_object(
    'ok', true,
    'prestador_id', p_prestador_id,
    'ordens_servico_desvinculadas', v_os_desvinculadas,
    'candidatos_desvinculados', v_candidatos_desvinculados,
    'alocacoes_removidas', v_alocacoes_removidas,
    'veiculos_desvinculados', v_veiculos_desvinculados,
    'homologacao_itens_removidos', v_homolog_itens_removidos,
    'notificacoes_removidas', v_notificacoes_removidas
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.f_excluir_prestador_admin(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.f_excluir_prestador_admin(uuid) FROM anon;
GRANT EXECUTE ON FUNCTION public.f_excluir_prestador_admin(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.f_excluir_prestador_admin(uuid) TO service_role;

-- ===========================================================================
-- 3) Senha administrativa padronizada
-- ===========================================================================
INSERT INTO public.configuracoes_sistema (chave, valor)
VALUES ('senha_admin', to_jsonb('Jususnossocaminho'::text))
ON CONFLICT (chave)
DO UPDATE SET valor = EXCLUDED.valor, updated_at = now();
