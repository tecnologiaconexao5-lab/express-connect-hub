-- ============================================================================
-- 20261214000003 — Permite múltiplas alocações do mesmo prestador/veículo no
-- mesmo dia (turnos diferentes / segunda saída / diária).
--
-- Remove os índices únicos parciais legados (MISSAO 03) que bloqueavam
-- lançamentos adicionais na Programação Operacional. O controle de conflito
-- passa a ser feito por turno na camada de serviço.
-- ============================================================================

DROP INDEX IF EXISTS public.uq_alocacao_prestador_data;
DROP INDEX IF EXISTS public.uq_alocacao_placa_data;

NOTIFY pgrst, 'reload schema';
