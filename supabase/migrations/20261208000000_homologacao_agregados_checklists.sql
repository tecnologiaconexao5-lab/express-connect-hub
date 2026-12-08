-- ============================================================================
-- HOMOLOGACAO DE AGREGADOS (17 itens + trava) + CHECKLISTS PERSONALIZADOS
--   1) prestador_homologacao_itens  (checklist de homologacao do agregado)
--   2) checklist_modelos            (modelo por cliente/unidade/tipo de veiculo)
--   3) checklist_modelo_itens       (itens das etapas da rotina)
--   4) alocacao_checklist_respostas (respostas por alocacao)
--   5) bucket privado homologacao-prestador (anexos do checklist)
--
-- Idempotente (CREATE TABLE IF NOT EXISTS) e RLS compativel com o projeto
-- (staff TMS interno via public.f_app_is_staff(); prestador via f_app_prestador_id()).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) prestador_homologacao_itens
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.prestador_homologacao_itens (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  prestador_id   uuid NOT NULL REFERENCES public.prestadores(id) ON DELETE CASCADE,
  categoria      text NOT NULL,
  codigo_item    text NOT NULL,
  titulo         text NOT NULL,
  concluido      boolean NOT NULL DEFAULT false,
  anexo_url      text,
  data_validade  date,
  conferido_por  text,
  conferido_em   timestamptz,
  observacao     text,
  tenant_id      uuid DEFAULT public.current_tenant_id_safe(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT prestador_homologacao_itens_categoria_check CHECK (
    categoria IN ('identificacao', 'documentacao', 'veiculo', 'integracao')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_prestador_homologacao_itens_codigo
  ON public.prestador_homologacao_itens (prestador_id, codigo_item);
CREATE INDEX IF NOT EXISTS idx_prestador_homologacao_itens_prestador
  ON public.prestador_homologacao_itens (prestador_id, categoria);
CREATE INDEX IF NOT EXISTS idx_prestador_homologacao_itens_validade
  ON public.prestador_homologacao_itens (prestador_id, data_validade);

ALTER TABLE public.prestador_homologacao_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "homolog_itens_staff" ON public.prestador_homologacao_itens;
CREATE POLICY "homolog_itens_staff" ON public.prestador_homologacao_itens
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS "homolog_itens_prestador_select" ON public.prestador_homologacao_itens;
CREATE POLICY "homolog_itens_prestador_select" ON public.prestador_homologacao_itens
  FOR SELECT TO authenticated
  USING (prestador_id = public.f_app_prestador_id());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.prestador_homologacao_itens TO authenticated;
GRANT ALL ON public.prestador_homologacao_itens TO service_role;

-- ----------------------------------------------------------------------------
-- 2) checklist_modelos
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.checklist_modelos (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nome           text NOT NULL,
  cliente_id     uuid REFERENCES public.clientes(id) ON DELETE SET NULL,
  unidade        text,
  tipo_veiculo   text,
  versao         integer NOT NULL DEFAULT 1,
  ativo          boolean NOT NULL DEFAULT true,
  regras_cliente jsonb NOT NULL DEFAULT '{}'::jsonb,
  tenant_id      uuid DEFAULT public.current_tenant_id_safe(),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_checklist_modelos_cliente
  ON public.checklist_modelos (cliente_id, ativo);
CREATE INDEX IF NOT EXISTS idx_checklist_modelos_tipo
  ON public.checklist_modelos (tipo_veiculo, ativo);

ALTER TABLE public.checklist_modelos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checklist_modelos_staff" ON public.checklist_modelos;
CREATE POLICY "checklist_modelos_staff" ON public.checklist_modelos
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklist_modelos TO authenticated;
GRANT ALL ON public.checklist_modelos TO service_role;

-- ----------------------------------------------------------------------------
-- 3) checklist_modelo_itens
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.checklist_modelo_itens (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  modelo_id          uuid NOT NULL REFERENCES public.checklist_modelos(id) ON DELETE CASCADE,
  etapa              text NOT NULL,
  titulo             text NOT NULL,
  descricao          text,
  rigor              text NOT NULL DEFAULT 'obrigatorio',
  condicao_gatilho   text,
  exige_foto         boolean NOT NULL DEFAULT false,
  ordem              integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checklist_modelo_itens_etapa_check CHECK (
    etapa IN ('chegada', 'identificacao', 'veiculo', 'conservacao', 'seguranca',
              'carregamento', 'documentacao', 'saida', 'execucao', 'finalizacao',
              'retorno', 'encerramento')
  ),
  CONSTRAINT checklist_modelo_itens_rigor_check CHECK (
    rigor IN ('obrigatorio', 'condicional', 'informativo')
  )
);

CREATE INDEX IF NOT EXISTS idx_checklist_modelo_itens_modelo
  ON public.checklist_modelo_itens (modelo_id, ordem);

ALTER TABLE public.checklist_modelo_itens ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "checklist_modelo_itens_staff" ON public.checklist_modelo_itens;
CREATE POLICY "checklist_modelo_itens_staff" ON public.checklist_modelo_itens
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.checklist_modelo_itens TO authenticated;
GRANT ALL ON public.checklist_modelo_itens TO service_role;

-- ----------------------------------------------------------------------------
-- 4) alocacao_checklist_respostas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.alocacao_checklist_respostas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  alocacao_id     uuid NOT NULL REFERENCES public.alocacoes_escala(id) ON DELETE CASCADE,
  modelo_id       uuid REFERENCES public.checklist_modelos(id) ON DELETE SET NULL,
  item_id         uuid REFERENCES public.checklist_modelo_itens(id) ON DELETE SET NULL,
  etapa           text,
  concluido       boolean NOT NULL DEFAULT false,
  valor_resposta  text,
  foto_url        text,
  protocolo       text,
  respondido_por  text,
  respondido_em   timestamptz,
  tenant_id       uuid DEFAULT public.current_tenant_id_safe(),
  created_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_alocacao_checklist_respostas_item UNIQUE (alocacao_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_alocacao_checklist_respostas_alocacao
  ON public.alocacao_checklist_respostas (alocacao_id);
CREATE INDEX IF NOT EXISTS idx_alocacao_checklist_respostas_modelo
  ON public.alocacao_checklist_respostas (modelo_id);

ALTER TABLE public.alocacao_checklist_respostas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "aloc_checklist_resp_staff" ON public.alocacao_checklist_respostas;
CREATE POLICY "aloc_checklist_resp_staff" ON public.alocacao_checklist_respostas
  FOR ALL TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS "aloc_checklist_resp_prestador" ON public.alocacao_checklist_respostas;
CREATE POLICY "aloc_checklist_resp_prestador" ON public.alocacao_checklist_respostas
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.alocacoes_escala ae
      WHERE ae.id = alocacao_checklist_respostas.alocacao_id
        AND ae.prestador_id = public.f_app_prestador_id()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.alocacoes_escala ae
      WHERE ae.id = alocacao_checklist_respostas.alocacao_id
        AND ae.prestador_id = public.f_app_prestador_id()
    )
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.alocacao_checklist_respostas TO authenticated;
GRANT ALL ON public.alocacao_checklist_respostas TO service_role;

-- ----------------------------------------------------------------------------
-- 5) Bucket privado para anexos do checklist de homologacao
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('homologacao-prestador', 'homologacao-prestador', false, 10485760,
        ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
ON CONFLICT (id) DO UPDATE SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DROP POLICY IF EXISTS "homologacao_bucket_select" ON storage.objects;
CREATE POLICY "homologacao_bucket_select" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'homologacao-prestador');

DROP POLICY IF EXISTS "homologacao_bucket_insert" ON storage.objects;
CREATE POLICY "homologacao_bucket_insert" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'homologacao-prestador');

DROP POLICY IF EXISTS "homologacao_bucket_update" ON storage.objects;
CREATE POLICY "homologacao_bucket_update" ON storage.objects
  FOR UPDATE TO authenticated USING (bucket_id = 'homologacao-prestador');

DROP POLICY IF EXISTS "homologacao_bucket_delete" ON storage.objects;
CREATE POLICY "homologacao_bucket_delete" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'homologacao-prestador');

-- Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
