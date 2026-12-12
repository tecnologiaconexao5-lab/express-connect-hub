-- ===================================================================
-- FISCAL — Limpeza de spam .onion, blindagem de RLS das Regras Fiscais
-- e Provedor de Transmissao (Focus NFe x Direto SEFAZ via certificado A1)
--
-- Idempotente. Nao altera estrutura de dados fiscais existentes; apenas:
--   1) Remove registros com ".onion" ou "visit http" das Regras Fiscais
--      (CT-e e NFS-e) e varre as tabelas de documentos fiscais e emitentes.
--   2) Recria as policies RLS das Regras Fiscais exigindo f_app_is_staff()
--      (bloqueia INSERT/UPDATE/DELETE anonimo) e adiciona trigger que
--      rejeita conteudo .onion / visit http.
--   3) Adiciona a coluna configuracoes_fiscais.provedor_transmissao
--      (focus_nfe | sefaz_direto_a1) para habilitar a emissao direta SEFAZ.
-- ===================================================================

-- -------------------------------------------------------------------
-- 1) COLUNA PROVEDOR DE TRANSMISSAO
-- -------------------------------------------------------------------
ALTER TABLE public.configuracoes_fiscais
  ADD COLUMN IF NOT EXISTS provedor_transmissao text DEFAULT 'focus_nfe';

UPDATE public.configuracoes_fiscais
   SET provedor_transmissao = 'focus_nfe'
 WHERE provedor_transmissao IS NULL
    OR provedor_transmissao NOT IN ('focus_nfe', 'sefaz_direto_a1');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'configuracoes_fiscais_provedor_transmissao_chk'
  ) THEN
    ALTER TABLE public.configuracoes_fiscais
      ADD CONSTRAINT configuracoes_fiscais_provedor_transmissao_chk
      CHECK (provedor_transmissao IN ('focus_nfe', 'sefaz_direto_a1'));
  END IF;
END $$;

COMMENT ON COLUMN public.configuracoes_fiscais.provedor_transmissao IS
  'Provedor de transmissao fiscal: focus_nfe (API Focus) ou sefaz_direto_a1 (Assinatura/preparo com certificado A1 .pfx).';

-- -------------------------------------------------------------------
-- 2) LIMPEZA DE SPAM .onion / visit http
--    Varre dinamicamente TODAS as colunas textuais das tabelas alvo.
-- -------------------------------------------------------------------
DO $$
DECLARE
  alvo text;
  reg record;
  conds text[];
  alvos text[] := ARRAY[
    'regras_fiscais_cte',
    'regras_fiscais_nfse',
    'fiscal_ctes',
    'fiscal_mdfes',
    'fiscal_nfse',
    'fiscal_cte',
    'fiscal_mdfe',
    'fiscal_emitentes',
    'configuracoes_fiscais'
  ];
BEGIN
  FOREACH alvo IN ARRAY alvos LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = alvo
    ) THEN
      conds := ARRAY[]::text[];
      FOR reg IN
        SELECT column_name
          FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = alvo
           AND data_type IN ('text', 'character varying')
      LOOP
        conds := conds || format('coalesce(%I::text, '''') ILIKE %L', reg.column_name, '%.onion%');
        conds := conds || format('coalesce(%I::text, '''') ILIKE %L', reg.column_name, '%visit http%');
      END LOOP;

      IF array_length(conds, 1) IS NOT NULL THEN
        EXECUTE format('DELETE FROM public.%I WHERE %s', alvo, array_to_string(conds, ' OR '));
      END IF;
    END IF;
  END LOOP;
END $$;

-- -------------------------------------------------------------------
-- 3) TRIGGER DE BLOQUEIO DE CONTEUDO .onion / visit http
-- -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_bloquear_conteudo_onion()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  valor text;
BEGIN
  FOR valor IN SELECT value FROM jsonb_each_text(to_jsonb(NEW)) LOOP
    IF valor ILIKE '%.onion%' OR valor ILIKE '%visit http%' THEN
      RAISE EXCEPTION 'Conteudo .onion / "visit http" bloqueado por politica fiscal';
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

DO $$
DECLARE
  alvo text;
  alvos text[] := ARRAY[
    'regras_fiscais_cte',
    'regras_fiscais_nfse',
    'fiscal_ctes',
    'fiscal_mdfes',
    'fiscal_nfse'
  ];
BEGIN
  FOREACH alvo IN ARRAY alvos LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = alvo
    ) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_bloquear_onion ON public.%I', alvo);
      EXECUTE format(
        'CREATE TRIGGER trg_bloquear_onion BEFORE INSERT OR UPDATE ON public.%I
           FOR EACH ROW EXECUTE FUNCTION public.f_bloquear_conteudo_onion()',
        alvo
      );
    END IF;
  END LOOP;
END $$;

-- -------------------------------------------------------------------
-- 4) RLS — REGRAS FISCAIS CT-e (somente staff)
-- -------------------------------------------------------------------
ALTER TABLE public.regras_fiscais_cte ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all operations" ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS "Enable select for authenticated" ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS "Enable insert for authenticated" ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS "Enable update for authenticated" ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS rfc_select_staff ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS rfc_insert_staff ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS rfc_update_staff ON public.regras_fiscais_cte;
DROP POLICY IF EXISTS rfc_delete_staff ON public.regras_fiscais_cte;

CREATE POLICY rfc_select_staff ON public.regras_fiscais_cte
  FOR SELECT TO authenticated USING (public.f_app_is_staff());
CREATE POLICY rfc_insert_staff ON public.regras_fiscais_cte
  FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());
CREATE POLICY rfc_update_staff ON public.regras_fiscais_cte
  FOR UPDATE TO authenticated USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());
CREATE POLICY rfc_delete_staff ON public.regras_fiscais_cte
  FOR DELETE TO authenticated USING (public.f_app_is_staff());

-- -------------------------------------------------------------------
-- 5) RLS — REGRAS MUNICIPAIS NFS-e (somente staff)
-- -------------------------------------------------------------------
ALTER TABLE public.regras_fiscais_nfse ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Allow all operations" ON public.regras_fiscais_nfse;
DROP POLICY IF EXISTS rfn_select_staff ON public.regras_fiscais_nfse;
DROP POLICY IF EXISTS rfn_insert_staff ON public.regras_fiscais_nfse;
DROP POLICY IF EXISTS rfn_update_staff ON public.regras_fiscais_nfse;
DROP POLICY IF EXISTS rfn_delete_staff ON public.regras_fiscais_nfse;

CREATE POLICY rfn_select_staff ON public.regras_fiscais_nfse
  FOR SELECT TO authenticated USING (public.f_app_is_staff());
CREATE POLICY rfn_insert_staff ON public.regras_fiscais_nfse
  FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());
CREATE POLICY rfn_update_staff ON public.regras_fiscais_nfse
  FOR UPDATE TO authenticated USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());
CREATE POLICY rfn_delete_staff ON public.regras_fiscais_nfse
  FOR DELETE TO authenticated USING (public.f_app_is_staff());

-- Garante que anon nao mantem privilegios de escrita (defesa em profundidade).
REVOKE INSERT, UPDATE, DELETE ON public.regras_fiscais_cte FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.regras_fiscais_nfse FROM anon;

NOTIFY pgrst, 'reload schema';
