-- ============================================================================
-- NFS-e Nacional — garante a regra oficial do município 3550308 (São Paulo/SP)
-- e normaliza parâmetros fiscais padrão (código 16.02.01.002, NBS 1.0501.15.00,
-- ISS 0%). Idempotente.
-- ============================================================================

INSERT INTO public.regras_fiscais_nfse (
  emitente_id, cliente_id, municipio_prestacao, uf,
  codigo_servico, descricao_servico, aliquota_iss, iss_retido,
  observacao, ativo, metadata
)
SELECT
  (
    SELECT id
      FROM public.configuracoes_fiscais
     WHERE regexp_replace(coalesce(cnpj, ''), '\D', '', 'g') = '31227975000180'
     ORDER BY ativo DESC, padrao DESC, created_at
     LIMIT 1
  ),
  NULL,
  '3550308',
  'SP',
  '16.02.01.002',
  'Transporte de bens ou valores',
  0.00,
  false,
  'NFS-e Padrão Nacional (SEFIN) — Código Tributação Nacional 16.02.01.002; Município IBGE 3550308 (São Paulo/SP); alíquota 0.00 (Simples Nacional).',
  true,
  jsonb_build_object(
    'origem', 'nfse_nacional',
    'codigo_tributacao_nacional', '16.02.01.002',
    'codigo_nbs', '1.0501.15.00',
    'municipio_ibge', '3550308',
    'aliquota_iss', 0,
    'iss_retido', false
  )
WHERE NOT EXISTS (
  SELECT 1
    FROM public.regras_fiscais_nfse
   WHERE ativo = true
     AND regexp_replace(coalesce(municipio_prestacao, ''), '\D', '', 'g') = '3550308'
     AND codigo_servico = '16.02.01.002'
);

UPDATE public.regras_fiscais_nfse
   SET uf = coalesce(nullif(uf, ''), 'SP'),
       descricao_servico = coalesce(nullif(descricao_servico, ''), 'Transporte de bens ou valores'),
       aliquota_iss = coalesce(aliquota_iss, 0.00),
       iss_retido = coalesce(iss_retido, false),
       ativo = true,
       emitente_id = coalesce(
         emitente_id,
         (
           SELECT id
             FROM public.configuracoes_fiscais
            WHERE regexp_replace(coalesce(cnpj, ''), '\D', '', 'g') = '31227975000180'
            ORDER BY ativo DESC, padrao DESC, created_at
            LIMIT 1
         )
       ),
       metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
         'origem', 'nfse_nacional',
         'codigo_tributacao_nacional', '16.02.01.002',
         'codigo_nbs', '1.0501.15.00',
         'municipio_ibge', '3550308',
         'aliquota_iss', 0,
         'iss_retido', false
       ),
       updated_at = now()
 WHERE regexp_replace(coalesce(municipio_prestacao, ''), '\D', '', 'g') = '3550308'
   AND codigo_servico = '16.02.01.002';

NOTIFY pgrst, 'reload schema';
