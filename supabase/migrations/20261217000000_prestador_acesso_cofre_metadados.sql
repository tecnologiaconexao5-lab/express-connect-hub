-- ============================================================================
-- 20261217000000_prestador_acesso_cofre_metadados.sql
--
-- SETOR 5 — Persistência da conta e gestão de senha em /cadastros/prestadores.
--
-- 1) Metadados de acesso no cadastro do prestador (visíveis ao staff TMS):
--      acesso_email, acesso_senha_definida_em, acesso_senha_tipo,
--      acesso_senha_definida_por, acesso_senha_definida_por_id
-- 2) Cofre criptografado da senha numérica (AES-256-GCM feito na Edge Function
--    administrativa gestao-acesso-prestador). A tabela NÃO tem policies para
--    anon/authenticated: somente service_role (Edge Function) lê/escreve.
-- 3) Invalidação automática do cofre quando a senha em auth.users é alterada
--    (ex.: link de redefinição usado pelo motorista), evitando exibir senha
--    antiga.
--
-- Idempotente. A senha em texto puro NUNCA é gravada no banco; o hash oficial
-- continua em auth.users.encrypted_password.
-- ============================================================================

-- 1) Metadados de acesso no prestador -----------------------------------------
ALTER TABLE public.prestadores
  ADD COLUMN IF NOT EXISTS acesso_email text,
  ADD COLUMN IF NOT EXISTS acesso_senha_definida_em timestamptz,
  ADD COLUMN IF NOT EXISTS acesso_senha_tipo text,
  ADD COLUMN IF NOT EXISTS acesso_senha_definida_por text,
  ADD COLUMN IF NOT EXISTS acesso_senha_definida_por_id uuid;

COMMENT ON COLUMN public.prestadores.acesso_email IS
  'E-mail real vinculado à conta do aplicativo (auth.users).';
COMMENT ON COLUMN public.prestadores.acesso_senha_definida_em IS
  'Data/hora da última definição/alteração de senha de acesso do aplicativo.';
COMMENT ON COLUMN public.prestadores.acesso_senha_tipo IS
  'Tipo do último acesso definido: PIN 6 dígitos ou Link de redefinição.';
COMMENT ON COLUMN public.prestadores.acesso_senha_definida_por IS
  'Nome/e-mail do administrador responsável pela última definição de senha.';
COMMENT ON COLUMN public.prestadores.acesso_senha_definida_por_id IS
  'auth.users.id do administrador responsável (quando disponível).';

-- Backfill seguro das contas já vinculadas ao Auth (não inventa senha/PIN).
UPDATE public.prestadores p
   SET acesso_email = COALESCE(NULLIF(p.acesso_email, ''), u.email)
  FROM auth.users u
 WHERE p.auth_user_id = u.id
   AND u.email IS NOT NULL
   AND (p.acesso_email IS NULL OR p.acesso_email = '');

-- Para contas ativas já existentes sem registro de data/autor, preserva a
-- última atualização da conta como referência visível no card de acesso.
UPDATE public.prestadores p
   SET acesso_senha_definida_em = COALESCE(p.acesso_senha_definida_em, u.updated_at),
       acesso_senha_tipo = COALESCE(NULLIF(p.acesso_senha_tipo, ''), 'PIN 6 dígitos'),
       acesso_senha_definida_por = COALESCE(
         NULLIF(p.acesso_senha_definida_por, ''),
         'Administrador (registro legado)'
       )
  FROM auth.users u
 WHERE p.auth_user_id = u.id
   AND p.status = 'ativo'
   AND p.liberado_app = true
   AND (p.acesso_senha_definida_em IS NULL OR p.acesso_senha_tipo IS NULL OR p.acesso_senha_tipo = '');

-- 2) Cofre criptografado (acesso exclusivo service_role/Edge Function) --------
CREATE TABLE IF NOT EXISTS public.prestador_acesso_credenciais (
  prestador_id uuid PRIMARY KEY REFERENCES public.prestadores(id) ON DELETE CASCADE,
  senha_cifrada text NOT NULL,
  senha_tipo text NOT NULL DEFAULT 'PIN 6 dígitos',
  definida_em timestamptz NOT NULL DEFAULT now(),
  definida_por text,
  definida_por_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.prestador_acesso_credenciais IS
  'Cofre criptografado (AES-256-GCM, chave em Supabase Secret) da senha numérica de 6 dígitos do prestador. Leitura/escrita exclusivamente via Edge Function gestao-acesso-prestador (service_role).';
COMMENT ON COLUMN public.prestador_acesso_credenciais.senha_cifrada IS
  'Payload aes-gcm:<iv_base64>:<ciphertext_base64>. Nunca contém senha em texto puro.';

ALTER TABLE public.prestador_acesso_credenciais ENABLE ROW LEVEL SECURITY;

-- Sem policies para anon/authenticated: nega qualquer leitura/escrita direta.
REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM PUBLIC;
REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM anon;
REVOKE ALL ON TABLE public.prestador_acesso_credenciais FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.prestador_acesso_credenciais TO service_role;

CREATE INDEX IF NOT EXISTS idx_prestador_acesso_credenciais_definida_em
  ON public.prestador_acesso_credenciais (definida_em DESC);

-- 3) Invalidação automática do cofre ao alterar senha em auth.users ----------
CREATE OR REPLACE FUNCTION public.f_prestador_invalidar_cofre_por_troca_senha()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_prestador_id uuid;
BEGIN
  IF NEW.encrypted_password IS NOT DISTINCT FROM OLD.encrypted_password THEN
    RETURN NEW;
  END IF;

  SELECT id
    INTO v_prestador_id
    FROM public.prestadores
   WHERE auth_user_id = NEW.id
   ORDER BY created_at
   LIMIT 1;

  IF v_prestador_id IS NULL THEN
    RETURN NEW;
  END IF;

  DELETE FROM public.prestador_acesso_credenciais
   WHERE prestador_id = v_prestador_id;

  UPDATE public.prestadores
     SET acesso_email = COALESCE(NULLIF(acesso_email, ''), NEW.email),
         acesso_senha_definida_em = now(),
         acesso_senha_tipo = 'Link de redefinição',
         acesso_senha_definida_por = 'Motorista (redefinição de senha)',
         acesso_senha_definida_por_id = NULL,
         updated_at = now()
   WHERE id = v_prestador_id
     AND (OLD.encrypted_password IS DISTINCT FROM NEW.encrypted_password);

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_prestador_invalidar_cofre_senha ON auth.users;
CREATE TRIGGER trg_prestador_invalidar_cofre_senha
  AFTER UPDATE OF encrypted_password ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.f_prestador_invalidar_cofre_por_troca_senha();

NOTIFY pgrst, 'reload schema';
