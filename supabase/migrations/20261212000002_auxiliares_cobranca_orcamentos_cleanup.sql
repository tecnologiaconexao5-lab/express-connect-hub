-- ============================================================================
-- TMS — FULL-WIDTH / COBRANÇA PERSONALIZADA / AUXILIARES / LIMPEZA .onion
-- Migration idempotente (executar em transação pelo script de aplicação).
-- ============================================================================

-- 1) Cliente: cobrança personalizada
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS cobranca_personalizada_periodicidade text;
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS cobranca_personalizada_fechamento text;
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS cobranca_personalizada_descricao text;

-- 2) Cadastros Auxiliares — estrutura completa + RLS staff
CREATE OR REPLACE FUNCTION public.f_auxiliares_set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_auxiliares_set_updated_at() FROM PUBLIC, anon, authenticated;

DO $auxiliares$
DECLARE
  v_table text;
  v_tables text[] := ARRAY[
    'regioes',
    'filiais',
    'unidades',
    'centros_custo',
    'tipos_operacao',
    'tipos_carga',
    'motivos_ocorrencia',
    'motivos_cancelamento',
    'prioridades'
  ];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_table) IS NULL THEN
      EXECUTE format($sql$
        CREATE TABLE public.%I (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          tenant_id uuid NOT NULL DEFAULT public.current_tenant_id_safe(),
          nome text NOT NULL,
          descricao text,
          codigo text,
          uf text,
          cidades text,
          faixa_cep text,
          tipo_operacao text,
          cnpj text,
          endereco text,
          responsavel text,
          contato text,
          filial_vinculada text,
          unidade text,
          status text NOT NULL DEFAULT 'Ativo',
          ativo boolean NOT NULL DEFAULT true,
          created_at timestamp with time zone NOT NULL DEFAULT now(),
          updated_at timestamp with time zone NOT NULL DEFAULT now()
        )
      $sql$, v_table);
    END IF;

    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tenant_id uuid', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS descricao text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS codigo text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS uf text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS cidades text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS faixa_cep text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS tipo_operacao text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS cnpj text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS endereco text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS responsavel text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contato text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS filial_vinculada text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS unidade text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS status text', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS ativo boolean', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS created_at timestamp with time zone', v_table);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone', v_table);

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id SET DEFAULT gen_random_uuid()', v_table);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET DEFAULT public.current_tenant_id_safe()', v_table);
    EXECUTE format('UPDATE public.%I SET tenant_id = public.current_tenant_id_safe() WHERE tenant_id IS NULL', v_table);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN tenant_id SET NOT NULL', v_table);

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN status SET DEFAULT ''Ativo''', v_table);
    EXECUTE format('UPDATE public.%I SET status = ''Ativo'' WHERE status IS NULL', v_table);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN ativo SET DEFAULT true', v_table);
    EXECUTE format('UPDATE public.%I SET ativo = true WHERE ativo IS NULL', v_table);

    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN created_at SET DEFAULT now()', v_table);
    EXECUTE format('UPDATE public.%I SET created_at = now() WHERE created_at IS NULL', v_table);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN updated_at SET DEFAULT now()', v_table);
    EXECUTE format('UPDATE public.%I SET updated_at = now() WHERE updated_at IS NULL', v_table);

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'aux_' || v_table || '_staff_all', v_table);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff())',
      'aux_' || v_table || '_staff_all',
      v_table
    );
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', v_table);
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', v_table);

    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'trg_' || v_table || '_updated_at', v_table);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.f_auxiliares_set_updated_at()',
      'trg_' || v_table || '_updated_at',
      v_table
    );
  END LOOP;
END;
$auxiliares$;

-- 3) Limpeza de spam .onion / visit http
DO $cleanup_spam$
DECLARE
  v_table text;
  v_tables text[] := ARRAY['orcamentos', 'delivery_proofs', 'propostas', 'solicitacoes_cotacao', 'leads'];
BEGIN
  FOREACH v_table IN ARRAY v_tables LOOP
    IF to_regclass('public.' || v_table) IS NOT NULL THEN
      EXECUTE format(
        'DELETE FROM public.%I t WHERE to_jsonb(t)::text ILIKE %L OR to_jsonb(t)::text ILIKE %L',
        v_table,
        '%.onion%',
        '%visit http%'
      );
    END IF;
  END LOOP;
END;
$cleanup_spam$;

-- 4) Orçamentos: bloqueio de spam, RLS staff e grants
CREATE OR REPLACE FUNCTION public.f_bloquear_spam_orcamentos()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
  IF to_jsonb(NEW)::text ILIKE '%.onion%' OR to_jsonb(NEW)::text ILIKE '%visit http%' THEN
    RAISE EXCEPTION 'Conteudo invalido bloqueado (spam .onion/visit http)'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.f_bloquear_spam_orcamentos() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_bloquear_spam_orcamentos ON public.orcamentos;
CREATE TRIGGER trg_bloquear_spam_orcamentos
  BEFORE INSERT OR UPDATE ON public.orcamentos
  FOR EACH ROW
  EXECUTE FUNCTION public.f_bloquear_spam_orcamentos();

ALTER TABLE public.orcamentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS orc_select_tms ON public.orcamentos;
CREATE POLICY orc_select_tms
  ON public.orcamentos
  FOR SELECT TO authenticated
  USING (public.f_app_is_staff());

DROP POLICY IF EXISTS orc_insert_tms ON public.orcamentos;
CREATE POLICY orc_insert_tms
  ON public.orcamentos
  FOR INSERT TO authenticated
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS orc_update_tms ON public.orcamentos;
CREATE POLICY orc_update_tms
  ON public.orcamentos
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

DROP POLICY IF EXISTS orc_delete_tms ON public.orcamentos;
CREATE POLICY orc_delete_tms
  ON public.orcamentos
  FOR DELETE TO authenticated
  USING (public.f_app_is_staff());

REVOKE ALL ON public.orcamentos FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.orcamentos TO authenticated;
