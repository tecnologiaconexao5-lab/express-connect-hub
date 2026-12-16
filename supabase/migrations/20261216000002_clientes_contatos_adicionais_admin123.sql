-- ============================================================================
-- AJUSTES UNIFICADOS TMS — Contatos adicionais (Para / CC) em clientes +
-- senha administrativa padrão "admin123".
-- Idempotente. Sem BEGIN/COMMIT (transação gerida pelo script _apply_*).
-- ============================================================================

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS contatos_adicionais jsonb DEFAULT '[]'::jsonb;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS email_financeiro text;

ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS emails_copia jsonb DEFAULT '[]'::jsonb;

COMMENT ON COLUMN public.clientes.contatos_adicionais IS
  'Lista estruturada de responsaveis/e-mails adicionais (nome, setor, email, telefone, tipo para/cc, notificacoes).';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = 'configuracoes_sistema'
  ) THEN
    INSERT INTO public.configuracoes_sistema (chave, valor)
    VALUES ('senha_admin', to_jsonb('admin123'::text))
    ON CONFLICT (chave)
    DO UPDATE SET valor = EXCLUDED.valor, updated_at = now();
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
