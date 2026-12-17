-- ============================================================================
-- SETOR 3 — REDE DE OPORTUNIDADES: VEÍCULO CANÔNICO, LOCALIDADE, PARADAS E
-- DISTÂNCIA/REG IÃO (migration NÃO APLICADA REMOTAMENTE)
-- ----------------------------------------------------------------------------
-- Causas raiz confirmadas em leitura real (03/11/2026):
--   1. rede_oportunidades.veiculo_necessario.tipo vinha vazio e a RPC tratava
--      vazio como "compatível com todos" -> OS de moto vazava para fiorino.
--   2. ordens_servico.tipo_veiculo (legado) não era considerado no fallback.
--   3. A RPC não retornava paradas/bairro/uf/coordenadas do destino; o App
--      ficava só com `regiao`/`origem` e mostrava "Destino:" vazio.
--   4. Região "Grande SP" x "São Paulo" derrubava o feed enriquecido da RPC.
--   5. Status de veículo precisa ser ativo/aprovado/homologado.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_texto_normalizado(p_valor text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT btrim(
    regexp_replace(
      translate(
        lower(coalesce(p_valor, '')),
        'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
        'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn'
      ),
      '[[:space:]]+', ' ', 'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.f_categoria_veiculo_canonica(p_tipo text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  WITH base AS (
    SELECT btrim(
      regexp_replace(public.f_texto_normalizado(p_tipo), '[^a-z0-9]+', ' ', 'g')
    ) AS t
  )
  SELECT CASE
    WHEN t IS NULL OR t = '' THEN NULL
    WHEN t IN (
      'moto', 'motos', 'motocicleta', 'motocicletas', 'motoboy', 'moto boy',
      'motofrete', 'moto frete', 'motorcycle'
    ) THEN 'moto'
    WHEN t IN (
      'fiorino', 'utilitario', 'utilitario leve', 'utilitario pequeno',
      'veiculo utilitario', 'furgao', 'furgao pequeno'
    ) THEN 'fiorino'
    WHEN t IN (
      'passeio', 'carro', 'carro passeio', 'carro de passeio',
      'veiculo passeio', 'veiculo de passeio'
    ) THEN 'passeio'
    WHEN t IN ('kangoo') THEN 'kangoo'
    WHEN t IN ('kombi') THEN 'kombi'
    WHEN t IN ('van') THEN 'van'
    WHEN t IN ('hr') THEN 'hr'
    WHEN t IN ('vuc') THEN 'vuc'
    WHEN t IN ('3 4', '34', 'tres quartos', 'tresquartos')
      OR t LIKE 'caminhao 3 4%' THEN 'tres_quartos'
    WHEN t LIKE 'caminhao toco%' OR t LIKE 'toco%' THEN 'toco'
    WHEN t LIKE 'caminhao truck%' OR t LIKE 'truck%' THEN 'truck'
    WHEN t LIKE 'bitruck%' OR t LIKE 'bi truck%' OR t LIKE 'caminhao bitruck%' THEN 'bitruck'
    WHEN t LIKE 'carreta%' THEN 'carreta'
    WHEN t LIKE 'bitrem%' OR t LIKE 'bi trem%' THEN 'bitrem'
    ELSE NULL
  END
  FROM base;
$$;

CREATE OR REPLACE FUNCTION public.f_buscar_oportunidades_para_prestador(
  p_prestador_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_prestador_id uuid := COALESCE(p_prestador_id, public.f_app_prestador_id());
  v_prestador public.prestadores%ROWTYPE;
  v_oportunidades jsonb;
BEGIN
  IF v_prestador_id IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'PRESTADOR_NAO_INFORMADO',
      'oportunidades', '[]'::jsonb
    );
  END IF;

  SELECT * INTO v_prestador
  FROM public.prestadores
  WHERE id = v_prestador_id
    AND LOWER(COALESCE(status, 'ativo')) IN ('ativo', 'aprovado', 'homologado');

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'error', 'PRESTADOR_NAO_ENCONTRADO',
      'oportunidades', '[]'::jsonb
    );
  END IF;

  -- ANTI-ABUSO: bloqueia a listagem enquanto houver ocorrência de segurança
  -- aberta ou em atendimento. O prestador parceiro deve aguardar a liberação
  -- da Torre de Controle antes de assumir uma nova oportunidade.
  IF EXISTS (
    SELECT 1
    FROM public.ocorrencias_seguranca_app o
    WHERE o.prestador_id = v_prestador_id
      AND o.status IN ('aberta', 'em_atendimento')
  ) THEN
    RETURN jsonb_build_object(
      'success', true,
      'oportunidades', '[]'::jsonb,
      'total', 0,
      'bloqueado', true,
      'motivo', 'OCORRENCIA_SEGURANCA_ATIVA'
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', ro.id,
        'os_id', ro.os_id,
        'status', ro.status,
        'valor_prestador', ro.valor_prestador,
        'veiculo_necessario',
          CASE
            WHEN req.categoria IS NOT NULL THEN
              jsonb_set(
                COALESCE(ro.veiculo_necessario, '{}'::jsonb),
                '{tipo}',
                to_jsonb(req.categoria),
                true
              )
            ELSE ro.veiculo_necessario
          END,
        'tipo_veiculo', req.categoria,
        'veiculo_tipo', req.categoria,
        'regiao', ro.regiao,
        'requisitos', ro.requisitos,
        'prazo_expiracao', ro.prazo_expiracao,
        'aceite_em', ro.aceite_em,
        'created_at', ro.created_at,
        'numero', os.numero,
        'tipo_operacao', os.tipo_operacao,
        'tipo_reversa', os.tipo_reversa,
        'data_programada', os.data_programada,
        'peso', os.peso,
        'volumes', os.volumes,
        'cubagem', os.cubagem,
        'carga_refrigerada', os.carga_refrigerada,
        'origem', os.origem,
        'destino', os.destino,
        'origem_endereco',
          COALESCE(
            NULLIF(coleta.endereco, ''),
            CASE WHEN coleta.logradouro IS NOT NULL THEN
              CONCAT_WS(', ',
                NULLIF(coleta.logradouro, ''),
                NULLIF(coleta.numero, ''),
                NULLIF(coleta.bairro, ''),
                NULLIF(coleta.cidade, ''),
                NULLIF(coleta.uf, '')
              )
            ELSE NULL END
          ),
        'bairro_coleta', coleta.bairro,
        'cidade_coleta', coleta.cidade,
        'uf_coleta', coleta.uf,
        'latitude_coleta', coleta.latitude,
        'longitude_coleta', coleta.longitude,
        'destino_endereco',
          COALESCE(
            NULLIF(entrega.endereco, ''),
            CASE WHEN entrega.logradouro IS NOT NULL THEN
              CONCAT_WS(', ',
                NULLIF(entrega.logradouro, ''),
                NULLIF(entrega.numero, ''),
                NULLIF(entrega.bairro, ''),
                NULLIF(entrega.cidade, ''),
                NULLIF(entrega.uf, '')
              )
            ELSE NULL END
          ),
        'bairro_destino', entrega.bairro,
        'cidade_destino', entrega.cidade,
        'uf_destino', entrega.uf,
        'latitude_destino', entrega.latitude,
        'longitude_destino', entrega.longitude,
        'quantidade_paradas',
          CASE WHEN jsonb_typeof(os.enderecos) = 'array'
            THEN jsonb_array_length(os.enderecos) ELSE 0 END,
        'paradas',
          CASE WHEN jsonb_typeof(os.enderecos) = 'array' THEN COALESCE((
            SELECT jsonb_agg(e ORDER BY ord)
            FROM jsonb_array_elements(os.enderecos) WITH ORDINALITY AS t(e, ord)
          ), '[]'::jsonb) ELSE '[]'::jsonb END,
        'observacoes', os.observacoes_gerais,
        'distancia_km',
          COALESCE(
            NULLIF(os.distancia_km, 0),
            NULLIF((os.distancia_rota->>'distancia_km')::numeric, 0),
            CASE
              WHEN coleta.latitude IS NOT NULL AND coleta.longitude IS NOT NULL
               AND entrega.latitude IS NOT NULL AND entrega.longitude IS NOT NULL
                THEN ROUND((
                  6371 * 2 * ASIN(SQRT(LEAST(
                    1::numeric,
                    POWER(SIN(RADIANS((entrega.latitude - coleta.latitude) / 2)), 2)
                    + COS(RADIANS(coleta.latitude)) * COS(RADIANS(entrega.latitude))
                      * POWER(SIN(RADIANS((entrega.longitude - coleta.longitude) / 2)), 2)
                  )))
                )::numeric * 1.3, 2)
              ELSE 0
            END,
            0
          )
      )
      ORDER BY ro.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_oportunidades
  FROM public.rede_oportunidades ro
  JOIN public.ordens_servico os ON os.id = ro.os_id
  LEFT JOIN LATERAL (
    SELECT
      e->>'logradouro' AS logradouro,
      e->>'numero'     AS numero,
      e->>'bairro'     AS bairro,
      e->>'cidade'     AS cidade,
      e->>'uf'         AS uf,
      e->>'endereco'   AS endereco,
      NULLIF(e->>'latitude', '')::numeric  AS latitude,
      NULLIF(e->>'longitude', '')::numeric AS longitude
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(os.enderecos) = 'array'
        THEN os.enderecos ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS t(e, ord)
    WHERE lower(coalesce(e->>'tipo', e->>'tipo_endereco', '')) LIKE '%coleta%'
       OR lower(coalesce(e->>'tipo', e->>'tipo_endereco', '')) = 'origem'
    ORDER BY ord
    LIMIT 1
  ) coleta ON true
  LEFT JOIN LATERAL (
    SELECT
      e->>'logradouro' AS logradouro,
      e->>'numero'     AS numero,
      e->>'bairro'     AS bairro,
      e->>'cidade'     AS cidade,
      e->>'uf'         AS uf,
      e->>'endereco'   AS endereco,
      NULLIF(e->>'latitude', '')::numeric  AS latitude,
      NULLIF(e->>'longitude', '')::numeric AS longitude
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(os.enderecos) = 'array'
        THEN os.enderecos ELSE '[]'::jsonb END
    ) WITH ORDINALITY AS t(e, ord)
    WHERE lower(coalesce(e->>'tipo', e->>'tipo_endereco', '')) LIKE '%entrega%'
       OR lower(coalesce(e->>'tipo', e->>'tipo_endereco', '')) LIKE '%destino%'
       OR lower(coalesce(e->>'tipo', e->>'tipo_endereco', '')) LIKE '%delivery%'
    ORDER BY ord DESC
    LIMIT 1
  ) entrega ON true
  LEFT JOIN LATERAL (
    SELECT
      CASE
        WHEN NULLIF(btrim(coalesce(ro.veiculo_necessario->>'tipo', '')), '') IS NOT NULL
          THEN public.f_categoria_veiculo_canonica(ro.veiculo_necessario->>'tipo')
        ELSE COALESCE(
          NULLIF(public.f_categoria_veiculo_canonica(ro.tipo_veiculo), ''),
          NULLIF(public.f_categoria_veiculo_canonica(os.veiculo_tipo), ''),
          NULLIF(public.f_categoria_veiculo_canonica(os.tipo_veiculo), ''),
          NULLIF(public.f_categoria_veiculo_canonica(os.veiculo), '')
        )
      END AS categoria
  ) req ON true
  WHERE ro.status IN ('publicada', 'visualizada', 'interessada')
    AND ro.prestador_aceite_id IS NULL
    AND (ro.prazo_expiracao IS NULL OR ro.prazo_expiracao >= now())
    -- Fail-closed: categoria ausente/desconhecida não vaza para todos os
    -- veículos (OS legada sem categoria fica fora até ser corrigida no TMS).
    AND req.categoria IS NOT NULL
    -- Compatibilidade de região (case/acentos + alias Grande SP/RMSP).
    AND (
      ro.regiao IS NULL OR btrim(ro.regiao) = ''
      OR v_prestador.regiao_principal IS NULL OR btrim(v_prestador.regiao_principal) = ''
      OR public.f_texto_normalizado(v_prestador.regiao_principal) LIKE '%todas as capitais%'
      OR public.f_texto_normalizado(v_prestador.regiao_principal)
           LIKE '%' || public.f_texto_normalizado(ro.regiao) || '%'
      OR EXISTS (
        SELECT 1 FROM unnest(COALESCE(v_prestador.regioes_secundarias, '{}'::text[])) rs
        WHERE public.f_texto_normalizado(rs)
              LIKE '%' || public.f_texto_normalizado(ro.regiao) || '%'
      )
      OR (
        public.f_texto_normalizado(v_prestador.regiao_principal) IN (
          'grande sp', 'grande sao paulo', 'rmsp',
          'regiao metropolitana de sao paulo'
        )
        AND public.f_texto_normalizado(ro.regiao) LIKE '%sao paulo%'
      )
      OR (
        public.f_texto_normalizado(ro.regiao) IN (
          'grande sp', 'grande sao paulo', 'rmsp',
          'regiao metropolitana de sao paulo'
        )
        AND public.f_texto_normalizado(v_prestador.regiao_principal) LIKE '%sao paulo%'
      )
    )
    -- Veículo: SOMENTE frota ativa/homologada/aprovada e da MESMA categoria
    -- canônica da OS; capacidade é avaliada por veículo compatível.
    AND EXISTS (
      SELECT 1
      FROM public.veiculos v
      WHERE v.prestador_vinculado = v_prestador_id
        AND LOWER(COALESCE(v.status, '')) IN (
          'ativo', 'aprovado', 'homologado', 'homologado_app', 'disponivel'
        )
        AND public.f_categoria_veiculo_canonica(
          COALESCE(NULLIF(v.tipo_veiculo, ''), v.tipo)
        ) = req.categoria
        AND (
          COALESCE((ro.veiculo_necessario->>'capacidade_kg')::numeric, 0) <= 0
          OR COALESCE(v.capacidade_kg, 0) >= (ro.veiculo_necessario->>'capacidade_kg')::numeric
        )
    )
    -- Carga refrigerada.
    AND (
      COALESCE((ro.veiculo_necessario->>'termica'), '') <> 'refrigerado'
      OR v_prestador.aceita_refrigerada = true
    );

  RETURN jsonb_build_object(
    'success', true,
    'oportunidades', v_oportunidades,
    'total', jsonb_array_length(v_oportunidades)
  );
END;
$function$;

COMMENT ON FUNCTION public.f_buscar_oportunidades_para_prestador(uuid) IS
  'SETOR 3 — Oportunidades abertas: categoria canônica, frota ativa/homologada, paradas/bairro/UF/coordenadas e distância. Nunca expõe valor_cliente/margem.';

REVOKE ALL ON FUNCTION public.f_texto_normalizado(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.f_categoria_veiculo_canonica(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.f_buscar_oportunidades_para_prestador(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.f_texto_normalizado(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.f_categoria_veiculo_canonica(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.f_buscar_oportunidades_para_prestador(uuid) TO authenticated, service_role;
