-- RESTAURAR USUARIOS CORPORATIVOS — auth.identities + public.tenant_usuarios
-- Escopo aprovado: contas @conexaoexpress.com.br validas (confirmadas, nao deletadas,
-- nao banidas, fora de padroes de teste/prestador/cliente) + admconexao2@gmail.com.
-- Contas de teste (@teste.com, teste*, fiscal_*, rec06*, app_*, ag07*, calvo-op-*,
-- prestador_*, cliente*) e nao confirmadas ficam SEMPRE de fora.
-- Idempotente e SEM BEGIN/COMMIT (transacao gerida pelo script _apply_*.cjs).

-- Bloco 1 — Identidades de e-mail (necessarias para login por senha).
WITH mapa(email, papel) AS (
  VALUES
    ('tamiris.castilho@conexaoexpress.com.br', 'super_admin'),
    ('financeiro@conexaoexpress.com.br',       'financeiro'),
    ('comercial@conexaoexpress.com.br',        'comercial'),
    ('operacional@conexaoexpress.com.br',      'operacional'),
    ('contato@conexaoexpress.com.br',          'atendimento'),
    ('adm1@conexaoexpress.com.br',             'super_admin'),
    ('adm2@conexaoexpress.com.br',             'super_admin'),
    ('admconexao2@gmail.com',                  'super_admin')
),
alvos AS (
  SELECT u.id AS user_id, u.email, COALESCE(m.papel, 'operacional') AS papel
    FROM auth.users u
    LEFT JOIN mapa m ON lower(u.email) = lower(m.email)
   WHERE u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until < now())
     AND u.email_confirmed_at IS NOT NULL
     AND (
       m.email IS NOT NULL
       OR (
         lower(u.email) LIKE '%@conexaoexpress.com.br'
         AND NOT (u.email ILIKE ANY (ARRAY[
           'teste%', '%teste%', 'prestador%', 'fiscal%', 'rec06%',
           'app%', 'ag07%', 'calvo-op-%', 'cliente%', '%probe%'
         ]))
       )
     )
)
INSERT INTO auth.identities
  (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
SELECT gen_random_uuid(),
       a.user_id,
       jsonb_build_object('sub', a.user_id::text, 'email', a.email),
       'email',
       a.user_id::text,
       now(), now(), now()
  FROM alvos a
 WHERE NOT EXISTS (
   SELECT 1 FROM auth.identities i WHERE i.user_id = a.user_id AND i.provider = 'email'
 );

-- Bloco 2 — Vinculos em public.tenant_usuarios (papel + status ativo).
WITH mapa(email, papel) AS (
  VALUES
    ('tamiris.castilho@conexaoexpress.com.br', 'super_admin'),
    ('financeiro@conexaoexpress.com.br',       'financeiro'),
    ('comercial@conexaoexpress.com.br',        'comercial'),
    ('operacional@conexaoexpress.com.br',      'operacional'),
    ('contato@conexaoexpress.com.br',          'atendimento'),
    ('adm1@conexaoexpress.com.br',             'super_admin'),
    ('adm2@conexaoexpress.com.br',             'super_admin'),
    ('admconexao2@gmail.com',                  'super_admin')
),
alvos AS (
  SELECT u.id AS user_id, COALESCE(m.papel, 'operacional') AS papel
    FROM auth.users u
    LEFT JOIN mapa m ON lower(u.email) = lower(m.email)
   WHERE u.deleted_at IS NULL
     AND (u.banned_until IS NULL OR u.banned_until < now())
     AND u.email_confirmed_at IS NOT NULL
     AND (
       m.email IS NOT NULL
       OR (
         lower(u.email) LIKE '%@conexaoexpress.com.br'
         AND NOT (u.email ILIKE ANY (ARRAY[
           'teste%', '%teste%', 'prestador%', 'fiscal%', 'rec06%',
           'app%', 'ag07%', 'calvo-op-%', 'cliente%', '%probe%'
         ]))
       )
     )
),
tenant AS (
  SELECT id FROM public.tenants WHERE slug = 'conexao-express'
  UNION ALL
  SELECT '00000000-0000-0000-0000-000000000001'::uuid
   WHERE NOT EXISTS (SELECT 1 FROM public.tenants WHERE slug = 'conexao-express')
  LIMIT 1
)
INSERT INTO public.tenant_usuarios (tenant_id, user_id, papel, status)
SELECT t.id, a.user_id, a.papel, 'ativo'
  FROM alvos a
 CROSS JOIN tenant t
ON CONFLICT (tenant_id, user_id)
DO UPDATE SET papel = EXCLUDED.papel, status = 'ativo', atualizado_em = now();

-- Bloco 3 — Reafirmar RLS/policies/grants (idempotente).
ALTER TABLE public.tenant_usuarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "tu_select_own" ON public.tenant_usuarios;
CREATE POLICY "tu_select_own" ON public.tenant_usuarios
  FOR SELECT TO authenticated USING (user_id = auth.uid());

DROP POLICY IF EXISTS "tenants_select_anon" ON public.tenants;
CREATE POLICY "tenants_select_anon" ON public.tenants
  FOR SELECT TO authenticated, anon USING (true);

GRANT SELECT ON public.tenant_usuarios TO authenticated;
GRANT SELECT ON public.tenants TO authenticated;
