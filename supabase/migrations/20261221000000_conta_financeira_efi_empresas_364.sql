-- ============================================================================
-- PROMPT 2 (FINANCEIRO) — Conta bancária Efí Empresas (364) — IDEMPOTENTE
-- NÃO APLICADA EM PRODUÇÃO. Aguarda aprovação.
-- Objetivo: cadastrar a conta Efí Empresas (364) como alternativa/padrão no
-- banco sem apagar nem modificar a conta BTG Pactual existente.
-- ============================================================================

INSERT INTO public.contas_financeiras (
  nome,
  tipo,
  banco,
  agencia,
  numero_conta,
  digito,
  titular,
  chave_pix,
  saldo,
  saldo_inicial,
  saldo_inicial_data,
  ativa,
  principal,
  empresa,
  plano_contas,
  observacoes,
  cor
)
SELECT
  'Efí Empresas (364)',
  'Conta Corrente',
  'Efí Empresas (364)',
  '0001',
  '924670',
  '3',
  'CONEXÃO TRANSPORTES',
  '11913254847',
  0,
  0,
  CURRENT_DATE,
  true,
  false,
  'Matriz (SP)',
  'Conta Operacional',
  'Conta padrão de faturamento (PIX Celular). RNTRC opcional/omitido.',
  '#16a34a'
WHERE NOT EXISTS (
  SELECT 1
  FROM public.contas_financeiras c
  WHERE c.banco = 'Efí Empresas (364)'
    AND regexp_replace(coalesce(c.agencia, ''), '\s', '', 'g') = '0001'
    AND regexp_replace(coalesce(c.numero_conta, ''), '\s', '', 'g') = '924670'
);
