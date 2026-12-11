-- FIX LOGIN URGENTE — admconexao2@gmail.com sem vinculo em public.tenant_usuarios
-- Causa raiz: o usuario existe em auth.users (confirmado, ativo) mas:
--   (a) nao possui identidade de e-mail em auth.identities;
--   (b) nao possui linha em public.tenant_usuarios -> AuthContext devolve
--       "[Auth] usuario nao encontrado em tenant_usuarios" e o perfil nao carrega.
-- Este arquivo e idempotente e NAO contem BEGIN/COMMIT (a transacao e gerida
-- pelo script scripts/_apply_login_admconexao2.cjs).

-- 1) Garantir identidade de e-mail (provider 'email') para login por senha.
INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
SELECT gen_random_uuid(),
       u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email),
       'email',
       u.id::text,
       now(), now(), now()
  FROM auth.users u
 WHERE lower(u.email) = lower('admconexao2@gmail.com')
   AND NOT EXISTS (
     SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email'
   );

-- 2) Restaurar/atualizar o vinculo TMS com perfil administrativo (super_admin).
--    Tenant resolvido por slug 'conexao-express', com fallback para o UUID canonico.
WITH tenant AS (
  SELECT id FROM public.tenants WHERE slug = 'conexao-express'
  UNION ALL
  SELECT '00000000-0000-0000-0000-000000000001'::uuid
   WHERE NOT EXISTS (SELECT 1 FROM public.tenants WHERE slug = 'conexao-express')
  LIMIT 1
)
INSERT INTO public.tenant_usuarios (tenant_id, user_id, papel, status)
SELECT t.id, u.id, 'super_admin', 'ativo'
  FROM auth.users u
 CROSS JOIN tenant t
 WHERE lower(u.email) = lower('admconexao2@gmail.com')
ON CONFLICT (tenant_id, user_id)
DO UPDATE SET papel = 'super_admin', status = 'ativo', atualizado_em = now();

-- 3) Reafirmar RLS/policies/grants (idempotente) para leitura do proprio vinculo.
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
