-- ============================================================================
-- 20261213000000_roteiros_programacao_extrator.sql
--
-- EVOLUÇÃO OPERACIONAL — Extrator universal de romaneios (foto/PDF/planilha),
-- Roteirizador Web persistente, Tabela por faixa de KM e Programação Operacional
-- integrada ao App do Motorista.
--
-- Entrega (idempotente):
--   1) public.roteiros_planejados  — roteiros salvos pelo Roteirizador Web.
--   2) alocacoes_escala            — modalidade, enderecos, total_paradas,
--                                    romaneio_cliente, valor_cliente,
--                                    valor_prestador e roteiro_planejado_id.
--   3) rota_paradas                — tipo, NF/pedido, valor_nf, frete_item,
--                                    distancia_km, romaneio e vínculos.
--   4) RLS: staff e prestador (leitura/escrita das próprias paradas/roteiros).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1) Roteiros planejados (persistência do Roteirizador Web)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.roteiros_planejados (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid DEFAULT public.current_tenant_id_safe(),
  nome text NOT NULL,
  cliente_id uuid,
  prestador_id uuid,
  veiculo_tipo text,
  placa text,
  data_roteiro date DEFAULT CURRENT_DATE,
  status text NOT NULL DEFAULT 'rascunho',
  origem jsonb NOT NULL DEFAULT '{}'::jsonb,
  distancia_km numeric NOT NULL DEFAULT 0,
  total_paradas integer NOT NULL DEFAULT 0,
  valor_cliente numeric NOT NULL DEFAULT 0,
  valor_prestador numeric NOT NULL DEFAULT 0,
  romaneio_cliente text,
  paradas jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_roteiros_planejados_tenant ON public.roteiros_planejados (tenant_id);
CREATE INDEX IF NOT EXISTS idx_roteiros_planejados_cliente ON public.roteiros_planejados (cliente_id);
CREATE INDEX IF NOT EXISTS idx_roteiros_planejados_prestador ON public.roteiros_planejados (prestador_id);
CREATE INDEX IF NOT EXISTS idx_roteiros_planejados_status ON public.roteiros_planejados (status);
CREATE INDEX IF NOT EXISTS idx_roteiros_planejados_data ON public.roteiros_planejados (data_roteiro);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'update_updated_at_column') THEN
    DROP TRIGGER IF EXISTS trg_roteiros_planejados_updated_at ON public.roteiros_planejados;
    CREATE TRIGGER trg_roteiros_planejados_updated_at
      BEFORE UPDATE ON public.roteiros_planejados
      FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
  END IF;
END $$;

ALTER TABLE public.roteiros_planejados ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'f_app_is_staff') THEN
    DROP POLICY IF EXISTS rp_staff_select ON public.roteiros_planejados;
    CREATE POLICY rp_staff_select ON public.roteiros_planejados
      FOR SELECT TO authenticated USING (public.f_app_is_staff());

    DROP POLICY IF EXISTS rp_staff_insert ON public.roteiros_planejados;
    CREATE POLICY rp_staff_insert ON public.roteiros_planejados
      FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());

    DROP POLICY IF EXISTS rp_staff_update ON public.roteiros_planejados;
    CREATE POLICY rp_staff_update ON public.roteiros_planejados
      FOR UPDATE TO authenticated USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());

    DROP POLICY IF EXISTS rp_staff_delete ON public.roteiros_planejados;
    CREATE POLICY rp_staff_delete ON public.roteiros_planejados
      FOR DELETE TO authenticated USING (public.f_app_is_staff());
  END IF;

  IF to_regprocedure('public.f_app_prestador_id()') IS NOT NULL THEN
    DROP POLICY IF EXISTS rp_prestador_select ON public.roteiros_planejados;
    CREATE POLICY rp_prestador_select ON public.roteiros_planejados
      FOR SELECT TO authenticated
      USING (prestador_id = public.f_app_prestador_id());
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.roteiros_planejados TO authenticated;

-- ----------------------------------------------------------------------------
-- 2) alocacoes_escala — vínculo do roteiro e separação cliente × prestador
-- ----------------------------------------------------------------------------
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS modalidade text;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS enderecos jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS total_paradas integer NOT NULL DEFAULT 0;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS romaneio_cliente text;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS valor_cliente numeric NOT NULL DEFAULT 0;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS valor_prestador numeric NOT NULL DEFAULT 0;
ALTER TABLE public.alocacoes_escala ADD COLUMN IF NOT EXISTS roteiro_planejado_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'alocacoes_escala_roteiro_planejado_id_fkey'
  ) THEN
    ALTER TABLE public.alocacoes_escala
      ADD CONSTRAINT alocacoes_escala_roteiro_planejado_id_fkey
      FOREIGN KEY (roteiro_planejado_id)
      REFERENCES public.roteiros_planejados(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_alocacoes_escala_roteiro ON public.alocacoes_escala (roteiro_planejado_id);
CREATE INDEX IF NOT EXISTS idx_alocacoes_escala_modalidade ON public.alocacoes_escala (modalidade);

-- ----------------------------------------------------------------------------
-- 3) rota_paradas — metadados completos de NF/volumes/peso/destinatário
-- ----------------------------------------------------------------------------
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS tipo text NOT NULL DEFAULT 'entrega';
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS numero_nota text;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS numero_pedido text;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS valor_nf numeric DEFAULT 0;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS distancia_km numeric DEFAULT 0;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS frete_item numeric DEFAULT 0;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS romaneio_id uuid;
ALTER TABLE public.rota_paradas ADD COLUMN IF NOT EXISTS roteiro_planejado_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'rota_paradas_roteiro_planejado_id_fkey'
  ) THEN
    ALTER TABLE public.rota_paradas
      ADD CONSTRAINT rota_paradas_roteiro_planejado_id_fkey
      FOREIGN KEY (roteiro_planejado_id)
      REFERENCES public.roteiros_planejados(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_rota_paradas_alocacao_tipo ON public.rota_paradas (alocacao_id, tipo);
CREATE INDEX IF NOT EXISTS idx_rota_paradas_roteiro ON public.rota_paradas (roteiro_planejado_id);

-- RLS de rota_paradas: garante staff e prestador dono da alocação.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'f_app_is_staff') THEN
    DROP POLICY IF EXISTS rp_paradas_staff_all ON public.rota_paradas;
    CREATE POLICY rp_paradas_staff_all ON public.rota_paradas
      FOR ALL TO authenticated
      USING (public.f_app_is_staff())
      WITH CHECK (public.f_app_is_staff());
  END IF;

  IF to_regprocedure('public.f_app_prestador_id()') IS NOT NULL THEN
    DROP POLICY IF EXISTS rp_paradas_prestador_select ON public.rota_paradas;
    CREATE POLICY rp_paradas_prestador_select ON public.rota_paradas
      FOR SELECT TO authenticated
      USING (
        alocacao_id IN (
          SELECT a.id FROM public.alocacoes_escala a
          WHERE a.prestador_id = public.f_app_prestador_id()
        )
      );

    DROP POLICY IF EXISTS rp_paradas_prestador_update ON public.rota_paradas;
    CREATE POLICY rp_paradas_prestador_update ON public.rota_paradas
      FOR UPDATE TO authenticated
      USING (
        alocacao_id IN (
          SELECT a.id FROM public.alocacoes_escala a
          WHERE a.prestador_id = public.f_app_prestador_id()
        )
      )
      WITH CHECK (
        alocacao_id IN (
          SELECT a.id FROM public.alocacoes_escala a
          WHERE a.prestador_id = public.f_app_prestador_id()
        )
      );
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.rota_paradas TO authenticated;

NOTIFY pgrst, 'reload schema';
