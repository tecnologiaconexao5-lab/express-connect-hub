-- ============================================================================
-- 20261216000001_prestadores_cnh_veiculos_carroceria.sql
--
-- Ajustes cirúrgicos TMS 2:
--   • prestadores.cnh        — número da CNH (substitui RNTRC na Identificação)
--   • veiculos.tipo_carroceria / classificacao_termica — modal de veículo
--
-- Idempotente (ADD COLUMN IF NOT EXISTS). Dados legados de rntrc continuam
-- acessíveis pelo fallback do frontend (dbMappers).
-- ============================================================================

ALTER TABLE public.prestadores
  ADD COLUMN IF NOT EXISTS cnh text;

ALTER TABLE public.veiculos
  ADD COLUMN IF NOT EXISTS tipo_carroceria text,
  ADD COLUMN IF NOT EXISTS classificacao_termica text;

COMMENT ON COLUMN public.prestadores.cnh IS
  'Número da CNH do prestador (campo de Identificação; RNTRC foi substituído por CNH na UI).';
COMMENT ON COLUMN public.veiculos.tipo_carroceria IS
  'Tipo de carroceria: bau, bau_refrigerado, bau_isotermico, sider, grade_baixa, plataforma, carroceria_aberta, furgao, cacamba.';
COMMENT ON COLUMN public.veiculos.classificacao_termica IS
  'Classificação térmica: seco, refrigerado, congelado, misto, termico, isotermico.';

-- Avaliação Situacional Rápida (staff TMS): permite ler/gravar em portal_avaliacoes
DROP POLICY IF EXISTS "pa_select_staff_tms" ON public.portal_avaliacoes;
CREATE POLICY "pa_select_staff_tms" ON public.portal_avaliacoes
  FOR SELECT TO authenticated
  USING (public.f_app_is_staff());

DROP POLICY IF EXISTS "pa_insert_staff_tms" ON public.portal_avaliacoes;
CREATE POLICY "pa_insert_staff_tms" ON public.portal_avaliacoes
  FOR INSERT TO authenticated
  WITH CHECK (public.f_app_is_staff());

GRANT SELECT, INSERT ON public.portal_avaliacoes TO authenticated;

NOTIFY pgrst, 'reload schema';
