-- ============================================================================
-- FIX: updated_at seguro + enderecos_clientes (PATCH 400) + RLS/realtime App
--
-- 1) Garante updated_at nas tabelas operacionais e funcao de trigger segura
--    (nunca aborta quando a tabela nao possui a coluna).
-- 2) Adiciona colunas extras usadas por salvarEnderecoFavoritoCliente em
--    enderecos_clientes (evita 400/PGRST204 no PATCH).
-- 3) Reforca RLS do motorista (prestadores.auth_user_id = auth.uid()) em
--    alocacoes_escala e rota_paradas e publica as tabelas no realtime.
--
-- Idempotente.
-- ============================================================================

-- 1) Colunas updated_at ------------------------------------------------------
ALTER TABLE public.enderecos_clientes
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.rota_paradas
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.portal_notificacoes
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Colunas operacionais de enderecos_clientes (payload de favoritos â˜…).
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS nome_local text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS referencia text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS instrucoes text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS contato_local text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS telefone_local text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS restricoes text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS portaria text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS doca text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS procedimento_entrada text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS procedimento_saida text;
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS latitude numeric(10,7);
ALTER TABLE public.enderecos_clientes ADD COLUMN IF NOT EXISTS longitude numeric(10,7);

-- 2) Funcao de trigger segura ------------------------------------------------
CREATE OR REPLACE FUNCTION public.f_set_updated_at_seguro()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- Redefine as funcoes genericas usadas por triggers existentes.
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_alocacoes_escala_updated_at()
 RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.f_operacao_alertas_set_updated_at()
 RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.f_auxiliares_set_updated_at()
 RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

-- Triggers de updated_at nas tabelas operacionais.
DROP TRIGGER IF EXISTS trg_rota_paradas_updated_at ON public.rota_paradas;
CREATE TRIGGER trg_rota_paradas_updated_at
  BEFORE UPDATE ON public.rota_paradas
  FOR EACH ROW EXECUTE FUNCTION public.f_set_updated_at_seguro();

DROP TRIGGER IF EXISTS trg_portal_notificacoes_updated_at ON public.portal_notificacoes;
CREATE TRIGGER trg_portal_notificacoes_updated_at
  BEFORE UPDATE ON public.portal_notificacoes
  FOR EACH ROW EXECUTE FUNCTION public.f_set_updated_at_seguro();

-- 3) RLS do motorista / prestador --------------------------------------------
-- alocacoes_escala: SELECT/UPDATE pelas proprias alocacoes (auth_user_id).
DROP POLICY IF EXISTS ae_select_prestador_authuid ON public.alocacoes_escala;
CREATE POLICY ae_select_prestador_authuid ON public.alocacoes_escala
  FOR SELECT TO authenticated
  USING (prestador_id IN (
    SELECT p.id FROM public.prestadores p WHERE p.auth_user_id = auth.uid()
  ));

DROP POLICY IF EXISTS ae_update_prestador_authuid ON public.alocacoes_escala;
CREATE POLICY ae_update_prestador_authuid ON public.alocacoes_escala
  FOR UPDATE TO authenticated
  USING (prestador_id IN (
    SELECT p.id FROM public.prestadores p WHERE p.auth_user_id = auth.uid()
  ))
  WITH CHECK (prestador_id IN (
    SELECT p.id FROM public.prestadores p WHERE p.auth_user_id = auth.uid()
  ));

-- rota_paradas: SELECT/UPDATE pelas paradas das proprias alocacoes.
DROP POLICY IF EXISTS rp_select_prestador_authuid ON public.rota_paradas;
CREATE POLICY rp_select_prestador_authuid ON public.rota_paradas
  FOR SELECT TO authenticated
  USING (alocacao_id IN (
    SELECT ae.id
      FROM public.alocacoes_escala ae
      JOIN public.prestadores p ON p.id = ae.prestador_id
     WHERE p.auth_user_id = auth.uid()
  ));

DROP POLICY IF EXISTS rp_update_prestador_authuid ON public.rota_paradas;
CREATE POLICY rp_update_prestador_authuid ON public.rota_paradas
  FOR UPDATE TO authenticated
  USING (alocacao_id IN (
    SELECT ae.id
      FROM public.alocacoes_escala ae
      JOIN public.prestadores p ON p.id = ae.prestador_id
     WHERE p.auth_user_id = auth.uid()
  ))
  WITH CHECK (alocacao_id IN (
    SELECT ae.id
      FROM public.alocacoes_escala ae
      JOIN public.prestadores p ON p.id = ae.prestador_id
     WHERE p.auth_user_id = auth.uid()
  ));

-- 4) Realtime ---------------------------------------------------------------
DO $realtime$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'alocacoes_escala'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.alocacoes_escala';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'rota_paradas'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.rota_paradas';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'entregas_protocolo'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.entregas_protocolo';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'delivery_proofs'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.delivery_proofs';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'portal_notificacoes'
  ) THEN
    EXECUTE 'ALTER PUBLICATION supabase_realtime ADD TABLE public.portal_notificacoes';
  END IF;
END;
$realtime$;
