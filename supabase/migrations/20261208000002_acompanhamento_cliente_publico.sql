-- ============================================================================
-- PROMPT 6 — LINK PÚBLICO SEGURO E PORTAL DE AUDITORIA DE ROTINAS DEDICADAS
--
-- 1) f_consultar_acompanhamento_cliente(p_token text) -> jsonb
--    SECURITY DEFINER, somente dados operacionais (ZERO custos internos).
-- 2) f_gerar_token_acompanhamento_cliente(p_alocacao_id uuid) -> text
--    Helper autenticado (Portal do Cliente) que valida o vínculo do usuário
--    com o cliente e devolve (ou gera) o token — sem expor metadata.
--
-- IDEMPOTENTE (CREATE OR REPLACE + GRANT).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) Consulta pública por token — sem valores internos
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_consultar_acompanhamento_cliente(p_token text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_a          RECORD;
  v_meta       jsonb;
  v_agend      text;
  v_cheg       text;
  v_diff_min   numeric;
  v_pont       text;
  v_km_ini     numeric := 0;
  v_km_fim     numeric := 0;
  v_km_rod     numeric := 0;
  v_checklists jsonb := '[]'::jsonb;
  v_paradas    jsonb := '[]'::jsonb;
BEGIN
  IF p_token IS NULL OR btrim(p_token) = '' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido ou expirado');
  END IF;

  SELECT
    a.id, a.data_escala, a.status, a.tipo_veiculo, a.placa, a.km_realizados,
    a.ordem_servico_id, a.cliente_id, a.prestador_id,
    a.horario_inicio_real, a.horario_fim_real,
    a.origem, a.destino,
    a.metadata,
    c.nome_fantasia AS cliente_nome,
    c.razao_social  AS cliente_razao,
    p.nome_completo AS prestador_nome,
    os.numero       AS os_numero,
    os.unidade      AS os_unidade
  INTO v_a
  FROM public.alocacoes_escala a
  LEFT JOIN public.clientes c        ON c.id = a.cliente_id
  LEFT JOIN public.prestadores p     ON p.id = a.prestador_id
  LEFT JOIN public.ordens_servico os ON os.id = a.ordem_servico_id
  WHERE a.metadata->>'token_acompanhamento' = btrim(p_token)
    AND coalesce(a.status, '') NOT IN ('cancelada', 'cancelado', 'recusada')
  ORDER BY a.updated_at DESC NULLS LAST
  LIMIT 1;

  IF v_a.id IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'Token inválido ou expirado');
  END IF;

  v_meta := coalesce(v_a.metadata, '{}'::jsonb);

  -- Pontualidade (chegada real × horário agendado)
  v_agend := substring(coalesce(v_meta->>'horarioInicio', '') from '([0-2][0-9]:[0-5][0-9])');
  v_cheg  := substring(coalesce(v_meta->>'tempoChegadaPatio', '') from '([0-2][0-9]:[0-5][0-9])');
  IF v_cheg IS NULL THEN
    v_cheg := substring(coalesce(v_meta->>'chegada_real', '') from '([0-2][0-9]:[0-5][0-9])');
  END IF;
  IF v_agend IS NOT NULL AND v_cheg IS NOT NULL THEN
    v_diff_min := EXTRACT(EPOCH FROM (v_cheg::time - v_agend::time)) / 60.0;
    IF v_diff_min > 0 THEN
      v_pont := 'Atraso de ' || round(v_diff_min)::int || ' min';
    ELSE
      v_pont := 'No Prazo';
    END IF;
  END IF;

  -- Quilometragem (metadata numérica, tolerante a separadores)
  v_km_ini := coalesce(nullif(regexp_replace(coalesce(v_meta->>'kmInicial', ''), '[^0-9.\-]', '', 'g'), '')::numeric, 0);
  v_km_fim := coalesce(nullif(regexp_replace(coalesce(v_meta->>'kmFinal', ''), '[^0-9.\-]', '', 'g'), '')::numeric, 0);
  v_km_rod := coalesce(
    nullif(regexp_replace(coalesce(v_meta->>'kmRodados', ''), '[^0-9.\-]', '', 'g'), '')::numeric,
    v_a.km_realizados,
    CASE WHEN v_km_fim > v_km_ini THEN v_km_fim - v_km_ini ELSE 0 END
  );

  -- Checklists executados
  SELECT coalesce(jsonb_agg(x ORDER BY ord, horario NULLS LAST), '[]'::jsonb)
    INTO v_checklists
  FROM (
    SELECT
      coalesce(i.ordem, 999) AS ord,
      r.respondido_em        AS horario,
      jsonb_build_object(
        'etapa',   coalesce(i.etapa, r.etapa, 'execucao'),
        'titulo',  coalesce(i.titulo, 'Item de checklist'),
        'rigor',   coalesce(i.rigor, 'informativo'),
        'status',  CASE WHEN r.concluido THEN 'Concluído' ELSE 'Pendente' END,
        'horario', to_char(r.respondido_em, 'YYYY-MM-DD"T"HH24:MI:SS'),
        'foto_url', r.foto_url
      ) AS x
    FROM public.alocacao_checklist_respostas r
    LEFT JOIN public.checklist_modelo_itens i ON i.id = r.item_id
    WHERE r.alocacao_id = v_a.id
  ) s;

  -- Paradas (rota_paradas) + comprovantes (delivery_proofs)
  SELECT coalesce(jsonb_agg(p.json ORDER BY p.ordem), '[]'::jsonb)
    INTO v_paradas
  FROM (
    SELECT
      coalesce(rp.sequencia, 1) AS ordem,
      jsonb_build_object(
        'ordem', coalesce(rp.sequencia, 1),
        'tipo',
          CASE
            WHEN coalesce(rp.metadata->>'tipo', '') IN ('coleta', 'retirada') OR coalesce(rp.sequencia, 1) = 1
              THEN 'coleta'
            ELSE 'entrega'
          END,
        'destinatario', coalesce(nullif(rp.destinatario, ''), dp.receiver_name, ''),
        'endereco', trim(both ', ' from concat_ws(', ',
          nullif(rp.endereco, ''),
          nullif(rp.numero, ''),
          nullif(rp.bairro, ''),
          nullif(concat_ws('/', nullif(rp.cidade, ''), nullif(rp.uf, '')), ''),
          nullif(concat('CEP ', coalesce(rp.cep, '')), 'CEP ')
        )),
        'horario_chegada', to_char(rp.data_hora, 'YYYY-MM-DD"T"HH24:MI:SS'),
        'horario_baixa',   to_char(dp.delivered_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
        'foto_chegada_url', NULL,
        'foto_entrega_url', dp.photo_url,
        'tipo_comprovante', dp.tipo_comprovante,
        'canhoto_frente_url', coalesce(dp.canhoto_frente_url, dp.foto_canhoto_url),
        'canhoto_verso_url', dp.canhoto_verso_url,
        'assinatura_url', dp.signature_url,
        'recebedor_nome', coalesce(nullif(dp.receiver_name, ''), rp.recebedor),
        'recebedor_documento', dp.receiver_document,
        'ocorrencias',
          CASE
            WHEN coalesce(rp.ocorrencia, '') <> ''
                 OR coalesce(dp.status, '') IN ('not_delivered', 'nao_entregue')
            THEN jsonb_build_array(jsonb_build_object(
              'descricao', coalesce(nullif(rp.ocorrencia, ''), nullif(dp.observation, ''), 'Ocorrência registrada'),
              'status', dp.status,
              'protocolo', rp.nota_fiscal
            ))
            ELSE '[]'::jsonb
          END
      ) AS json
    FROM public.rota_paradas rp
    LEFT JOIN LATERAL (
      SELECT dp1.*
      FROM public.delivery_proofs dp1
      WHERE (
        dp1.operation_id = v_a.id::text
        OR (v_a.ordem_servico_id IS NOT NULL AND dp1.os_id = v_a.ordem_servico_id::text)
      )
      AND (
        dp1.parada_id = rp.id
        OR dp1.stop_id = rp.id::text
        OR NOT EXISTS (
          SELECT 1 FROM public.delivery_proofs dpx
          WHERE (
            dpx.operation_id = v_a.id::text
            OR (v_a.ordem_servico_id IS NOT NULL AND dpx.os_id = v_a.ordem_servico_id::text)
          )
          AND (dpx.parada_id = rp.id OR dpx.stop_id = rp.id::text)
        )
      )
      ORDER BY (dp1.parada_id = rp.id) DESC NULLS LAST, dp1.delivered_at DESC NULLS LAST
      LIMIT 1
    ) dp ON TRUE
    WHERE rp.alocacao_id = v_a.id
  ) p;

  -- Fallback: sem rota_paradas → usa delivery_proofs diretamente
  IF v_paradas = '[]'::jsonb THEN
    SELECT coalesce(jsonb_agg(x ORDER BY ordem), '[]'::jsonb)
      INTO v_paradas
    FROM (
      SELECT
        row_number() OVER (ORDER BY dp.delivered_at NULLS LAST, dp.created_at) AS ordem,
        jsonb_build_object(
          'ordem', row_number() OVER (ORDER BY dp.delivered_at NULLS LAST, dp.created_at),
          'tipo', 'entrega',
          'destinatario', coalesce(nullif(dp.receiver_name, ''), ''),
          'endereco', coalesce(v_a.destino, ''),
          'horario_chegada', NULL,
          'horario_baixa', to_char(dp.delivered_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
          'foto_chegada_url', NULL,
          'foto_entrega_url', dp.photo_url,
          'tipo_comprovante', dp.tipo_comprovante,
          'canhoto_frente_url', coalesce(dp.canhoto_frente_url, dp.foto_canhoto_url),
          'canhoto_verso_url', dp.canhoto_verso_url,
          'assinatura_url', dp.signature_url,
          'recebedor_nome', dp.receiver_name,
          'recebedor_documento', dp.receiver_document,
          'ocorrencias',
            CASE
              WHEN coalesce(dp.status, '') IN ('not_delivered', 'nao_entregue')
              THEN jsonb_build_array(jsonb_build_object(
                'descricao', coalesce(nullif(dp.observation, ''), 'Ocorrência registrada'),
                'status', dp.status,
                'protocolo', NULL
              ))
              ELSE '[]'::jsonb
            END
        ) AS x
      FROM public.delivery_proofs dp
      WHERE dp.operation_id = v_a.id::text
         OR (v_a.ordem_servico_id IS NOT NULL AND dp.os_id = v_a.ordem_servico_id::text)
    ) s2;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'numero_os', coalesce(nullif(v_a.os_numero, ''), v_meta->>'os', ''),
    'oc_cliente', coalesce(nullif(v_meta->>'numeroOC', ''), v_meta->>'romaneio', ''),
    'cliente_nome', coalesce(nullif(v_a.cliente_nome, ''), v_a.cliente_razao, ''),
    'unidade', coalesce(nullif(v_a.os_unidade, ''), v_meta->>'unidade', ''),
    'data_alocacao', to_char(v_a.data_escala, 'YYYY-MM-DD'),
    'status', coalesce(v_a.status, ''),
    'prestador_nome', coalesce(nullif(v_a.prestador_nome, ''), v_meta->>'prestadorNome', ''),
    'veiculo_tipo', coalesce(v_a.tipo_veiculo, ''),
    'veiculo_placa', coalesce(v_a.placa, ''),
    'horario_agendado', coalesce(v_meta->>'horarioInicio', ''),
    'chegada_real', coalesce(v_meta->>'tempoChegadaPatio', ''),
    'inicio_carregamento', coalesce(v_meta->>'tempoInicioCarregamento', ''),
    'fim_carregamento', coalesce(v_meta->>'tempoFimCarregamento', ''),
    'saida_rota', coalesce(v_meta->>'tempoSaidaRua', ''),
    'conclusao_real', coalesce(
      nullif(v_meta->>'tempoFinalizacaoEntregas', ''),
      to_char(v_a.horario_fim_real, 'YYYY-MM-DD"T"HH24:MI:SS'),
      ''
    ),
    'km_inicial', v_km_ini,
    'km_final', v_km_fim,
    'km_rodado', v_km_rod,
    'status_pontualidade', v_pont,
    'checklists', v_checklists,
    'paradas', v_paradas
  );
END;
$$;

REVOKE ALL ON FUNCTION public.f_consultar_acompanhamento_cliente(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.f_consultar_acompanhamento_cliente(text) TO anon, authenticated;

COMMENT ON FUNCTION public.f_consultar_acompanhamento_cliente(text) IS
  'Consulta pública (por token) da execução de uma rotina dedicada. Nunca retorna valores internos de custo/repasse.';

-- ----------------------------------------------------------------------------
-- 2) Helper autenticado — devolve/gera o token de acompanhamento do cliente
--    Valida o vínculo auth.uid() -> usuarios_cliente -> cliente da alocação.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_gerar_token_acompanhamento_cliente(p_alocacao_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cliente_id uuid;
  v_token      text;
BEGIN
  IF auth.uid() IS NULL OR p_alocacao_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT a.cliente_id, nullif(a.metadata->>'token_acompanhamento', '')
    INTO v_cliente_id, v_token
  FROM public.alocacoes_escala a
  WHERE a.id = p_alocacao_id;

  IF v_cliente_id IS NULL THEN
    RETURN NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.usuarios_cliente uc
     WHERE uc.auth_user_id = auth.uid()
       AND uc.cliente_id = v_cliente_id
       AND coalesce(uc.ativo, true) = true
  ) THEN
    RETURN NULL;
  END IF;

  IF v_token IS NOT NULL THEN
    RETURN v_token;
  END IF;

  v_token := replace(gen_random_uuid()::text, '-', '');

  UPDATE public.alocacoes_escala
     SET metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
           'token_acompanhamento', v_token,
           'token_acompanhamento_gerado_em', now()
         ),
         updated_at = now()
   WHERE id = p_alocacao_id;

  RETURN v_token;
END;
$$;

REVOKE ALL ON FUNCTION public.f_gerar_token_acompanhamento_cliente(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.f_gerar_token_acompanhamento_cliente(uuid) TO authenticated;

COMMENT ON FUNCTION public.f_gerar_token_acompanhamento_cliente(uuid) IS
  'Portal do Cliente: valida o vínculo do usuário com a alocação e devolve/gera apenas o token de acompanhamento (sem expor metadata).';

NOTIFY pgrst, 'reload schema';
