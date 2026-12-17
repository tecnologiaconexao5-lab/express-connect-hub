-- ============================================================================
-- BLINDAGEM FISCAL DEFINITIVA — Certificado A1 / NFS-e
--
-- Garante, de forma idempotente:
--   * estrutura de public.certificados_fiscais (inclusive cnpj, razao_social,
--     storage_path, senha_criptografada, validade_fim, ativo);
--   * estrutura de public.configuracoes_fiscais;
--   * estrutura de public.regras_fiscais_nfse (+ view de compatibilidade
--     public.regras_nfse);
--   * estrutura de public.empresas para sincronização do certificado;
--   * bucket privado storage.buckets "certificados-fiscais" e policies;
--   * proteção contra exclusão acidental de configuração/certificado fiscal.
--
-- IMPORTANTE: tabelas fiscais e o bucket certificados-fiscais NUNCA devem ser
-- incluídos em scripts de higienização/limpeza. Ver AGENTS.md.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0) Função genérica de updated_at (idempotente)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  IF to_jsonb(NEW) ? 'updated_at' THEN
    NEW.updated_at = now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ----------------------------------------------------------------------------
-- 1) CONFIGURAÇÕES FISCAIS
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.configuracoes_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  apelido text,
  razao_social text NOT NULL,
  nome_fantasia text,
  cnpj text NOT NULL UNIQUE,
  ie text,
  inscricao_municipal text,
  rntrc text,
  cep text,
  logradouro text,
  numero text,
  complemento text,
  bairro text,
  cidade text,
  uf text,
  codigo_ibge text,
  telefone text,
  email text,
  ambiente_fiscal text DEFAULT 'homologacao',
  crt text,
  regime_tributario text,
  cnae_principal text,
  limite_plano integer,
  focus_empresa_id text,
  focus_token_configurado boolean DEFAULT false,
  focus_status text DEFAULT 'pendente',
  certificado_configurado boolean DEFAULT false,
  certificado_nome text,
  certificado_validade date,
  certificado_status text DEFAULT 'pendente',
  provedor_transmissao text DEFAULT 'focus_nfe',
  ativo boolean DEFAULT true,
  padrao boolean DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.configuracoes_fiscais
  ADD COLUMN IF NOT EXISTS apelido text,
  ADD COLUMN IF NOT EXISTS razao_social text,
  ADD COLUMN IF NOT EXISTS nome_fantasia text,
  ADD COLUMN IF NOT EXISTS cnpj text,
  ADD COLUMN IF NOT EXISTS ie text,
  ADD COLUMN IF NOT EXISTS inscricao_municipal text,
  ADD COLUMN IF NOT EXISTS rntrc text,
  ADD COLUMN IF NOT EXISTS cep text,
  ADD COLUMN IF NOT EXISTS logradouro text,
  ADD COLUMN IF NOT EXISTS numero text,
  ADD COLUMN IF NOT EXISTS complemento text,
  ADD COLUMN IF NOT EXISTS bairro text,
  ADD COLUMN IF NOT EXISTS cidade text,
  ADD COLUMN IF NOT EXISTS uf text,
  ADD COLUMN IF NOT EXISTS codigo_ibge text,
  ADD COLUMN IF NOT EXISTS telefone text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS ambiente_fiscal text DEFAULT 'homologacao',
  ADD COLUMN IF NOT EXISTS crt text,
  ADD COLUMN IF NOT EXISTS regime_tributario text,
  ADD COLUMN IF NOT EXISTS cnae_principal text,
  ADD COLUMN IF NOT EXISTS limite_plano integer,
  ADD COLUMN IF NOT EXISTS focus_empresa_id text,
  ADD COLUMN IF NOT EXISTS focus_token_configurado boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS focus_status text DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS certificado_configurado boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS certificado_nome text,
  ADD COLUMN IF NOT EXISTS certificado_validade date,
  ADD COLUMN IF NOT EXISTS certificado_status text DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS provedor_transmissao text DEFAULT 'focus_nfe',
  ADD COLUMN IF NOT EXISTS ativo boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS padrao boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_cf_cnpj ON public.configuracoes_fiscais(cnpj);
CREATE INDEX IF NOT EXISTS idx_cf_ativo ON public.configuracoes_fiscais(ativo);
CREATE INDEX IF NOT EXISTS idx_cf_padrao ON public.configuracoes_fiscais(padrao);

-- ----------------------------------------------------------------------------
-- 2) REGRAS FISCAIS NFS-e (regras_fiscais_nfse é a tabela canônica)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.regras_fiscais_nfse (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emitente_id uuid REFERENCES public.configuracoes_fiscais(id) ON DELETE RESTRICT,
  cliente_id uuid,
  municipio_prestacao text NOT NULL,
  uf text,
  codigo_servico text NOT NULL,
  descricao_servico text,
  aliquota_iss numeric,
  iss_retido boolean,
  observacao text,
  ativo boolean DEFAULT true,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.regras_fiscais_nfse
  ADD COLUMN IF NOT EXISTS emitente_id uuid,
  ADD COLUMN IF NOT EXISTS cliente_id uuid,
  ADD COLUMN IF NOT EXISTS municipio_prestacao text,
  ADD COLUMN IF NOT EXISTS uf text,
  ADD COLUMN IF NOT EXISTS codigo_servico text,
  ADD COLUMN IF NOT EXISTS descricao_servico text,
  ADD COLUMN IF NOT EXISTS aliquota_iss numeric,
  ADD COLUMN IF NOT EXISTS iss_retido boolean,
  ADD COLUMN IF NOT EXISTS observacao text,
  ADD COLUMN IF NOT EXISTS ativo boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_regras_fiscais_nfse_ativo ON public.regras_fiscais_nfse(ativo);
CREATE INDEX IF NOT EXISTS idx_regras_fiscais_nfse_municipio ON public.regras_fiscais_nfse(municipio_prestacao);

-- Compatibilidade para consultas legadas que citam "regras_nfse".
CREATE OR REPLACE VIEW public.regras_nfse AS
  SELECT * FROM public.regras_fiscais_nfse;

COMMENT ON VIEW public.regras_nfse IS
  'Compatibilidade: regras_nfse é a view de public.regras_fiscais_nfse (tabela canônica).';

-- ----------------------------------------------------------------------------
-- 3) CERTIFICADOS FISCAIS (A1)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.certificados_fiscais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emitente_id uuid NOT NULL REFERENCES public.configuracoes_fiscais(id) ON DELETE RESTRICT,
  nome_arquivo text NOT NULL,
  storage_path text NOT NULL,
  tipo text DEFAULT 'A1',
  cnpj text,
  razao_social text,
  validade date,
  validade_inicio timestamptz,
  validade_fim timestamptz,
  status text DEFAULT 'ativo',
  ativo boolean DEFAULT true,
  senha_hash text,
  senha_criptografada text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  criado_por uuid,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.certificados_fiscais
  ADD COLUMN IF NOT EXISTS emitente_id uuid,
  ADD COLUMN IF NOT EXISTS nome_arquivo text,
  ADD COLUMN IF NOT EXISTS storage_path text,
  ADD COLUMN IF NOT EXISTS tipo text DEFAULT 'A1',
  ADD COLUMN IF NOT EXISTS cnpj text,
  ADD COLUMN IF NOT EXISTS razao_social text,
  ADD COLUMN IF NOT EXISTS validade date,
  ADD COLUMN IF NOT EXISTS validade_inicio timestamptz,
  ADD COLUMN IF NOT EXISTS validade_fim timestamptz,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'ativo',
  ADD COLUMN IF NOT EXISTS ativo boolean DEFAULT true,
  ADD COLUMN IF NOT EXISTS senha_hash text,
  ADD COLUMN IF NOT EXISTS senha_criptografada text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS criado_por uuid,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.certificados_fiscais
  ALTER COLUMN status SET DEFAULT 'ativo',
  ALTER COLUMN ativo SET DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_cert_emitente ON public.certificados_fiscais(emitente_id);
CREATE INDEX IF NOT EXISTS idx_cert_ativo ON public.certificados_fiscais(ativo);
CREATE INDEX IF NOT EXISTS idx_cert_validade_fim ON public.certificados_fiscais(validade_fim);
CREATE INDEX IF NOT EXISTS idx_cert_cnpj ON public.certificados_fiscais(cnpj);

-- ----------------------------------------------------------------------------
-- 4) EMPRESAS (sincronização do certificado/emitente)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.empresas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cnpj text,
  razao_social text,
  nome_fantasia text,
  certificado_configurado boolean DEFAULT false,
  certificado_nome text,
  certificado_validade date,
  certificado_status text DEFAULT 'pendente',
  certificado_storage_path text,
  certificado_senha_criptografada text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.empresas
  ADD COLUMN IF NOT EXISTS cnpj text,
  ADD COLUMN IF NOT EXISTS razao_social text,
  ADD COLUMN IF NOT EXISTS nome_fantasia text,
  ADD COLUMN IF NOT EXISTS certificado_configurado boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS certificado_nome text,
  ADD COLUMN IF NOT EXISTS certificado_validade date,
  ADD COLUMN IF NOT EXISTS certificado_status text DEFAULT 'pendente',
  ADD COLUMN IF NOT EXISTS certificado_storage_path text,
  ADD COLUMN IF NOT EXISTS certificado_senha_criptografada text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_empresas_cnpj_digitos
  ON public.empresas ((regexp_replace(coalesce(cnpj, ''), '\D', '', 'g')));

INSERT INTO public.empresas (
  cnpj, razao_social, nome_fantasia,
  certificado_configurado, certificado_nome, certificado_validade,
  certificado_status, metadata, created_at, updated_at
)
SELECT
  regexp_replace(coalesce(cf.cnpj, ''), '\D', '', 'g'),
  cf.razao_social,
  cf.nome_fantasia,
  coalesce(cf.certificado_configurado, false),
  cf.certificado_nome,
  cf.certificado_validade,
  coalesce(cf.certificado_status, 'pendente'),
  jsonb_build_object('origem', 'migration_blindagem_fiscal'),
  now(),
  now()
FROM public.configuracoes_fiscais cf
WHERE regexp_replace(coalesce(cf.cnpj, ''), '\D', '', 'g') <> ''
  AND NOT EXISTS (
    SELECT 1 FROM public.empresas e
    WHERE regexp_replace(coalesce(e.cnpj, ''), '\D', '', 'g') =
          regexp_replace(coalesce(cf.cnpj, ''), '\D', '', 'g')
  );

-- ----------------------------------------------------------------------------
-- 5) STORAGE — bucket privado certificados-fiscais
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'certificados-fiscais',
  'certificados-fiscais',
  false,
  10485760,
  ARRAY['application/x-pkcs12', 'application/pkcs12', 'application/octet-stream']
)
ON CONFLICT (id) DO UPDATE
  SET public = false,
      file_size_limit = 10485760,
      allowed_mime_types = ARRAY['application/x-pkcs12', 'application/pkcs12', 'application/octet-stream'];

DROP POLICY IF EXISTS "certificados_fiscais_select" ON storage.objects;
CREATE POLICY "certificados_fiscais_select" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'certificados-fiscais');

DROP POLICY IF EXISTS "certificados_fiscais_insert" ON storage.objects;
CREATE POLICY "certificados_fiscais_insert" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'certificados-fiscais');

DROP POLICY IF EXISTS "certificados_fiscais_update" ON storage.objects;
CREATE POLICY "certificados_fiscais_update" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'certificados-fiscais')
  WITH CHECK (bucket_id = 'certificados-fiscais');

DROP POLICY IF EXISTS "certificados_fiscais_delete" ON storage.objects;
CREATE POLICY "certificados_fiscais_delete" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'certificados-fiscais');

-- ----------------------------------------------------------------------------
-- 6) RLS e policies mínimas
-- ----------------------------------------------------------------------------
ALTER TABLE public.configuracoes_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.certificados_fiscais ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.regras_fiscais_nfse ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.empresas ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cf_select_authenticated ON public.configuracoes_fiscais;
CREATE POLICY cf_select_authenticated ON public.configuracoes_fiscais
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS cf_insert_authenticated ON public.configuracoes_fiscais;
CREATE POLICY cf_insert_authenticated ON public.configuracoes_fiscais
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS cf_update_authenticated ON public.configuracoes_fiscais;
CREATE POLICY cf_update_authenticated ON public.configuracoes_fiscais
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS certificados_fiscais_select_auth ON public.certificados_fiscais;
CREATE POLICY certificados_fiscais_select_auth ON public.certificados_fiscais
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS certificados_fiscais_insert_auth ON public.certificados_fiscais;
CREATE POLICY certificados_fiscais_insert_auth ON public.certificados_fiscais
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS certificados_fiscais_update_auth ON public.certificados_fiscais;
CREATE POLICY certificados_fiscais_update_auth ON public.certificados_fiscais
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS empresas_select_auth ON public.empresas;
CREATE POLICY empresas_select_auth ON public.empresas
  FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS empresas_insert_auth ON public.empresas;
CREATE POLICY empresas_insert_auth ON public.empresas
  FOR INSERT TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS empresas_update_auth ON public.empresas;
CREATE POLICY empresas_update_auth ON public.empresas
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- ----------------------------------------------------------------------------
-- 7) PROTEÇÃO CONTRA PERDA DE CONFIGURAÇÃO
-- ----------------------------------------------------------------------------
-- Impede que a exclusão de configuracoes_fiscais apague certificados em cascata.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'certificados_fiscais_emitente_id_fkey'
      AND conrelid = 'public.certificados_fiscais'::regclass
  ) THEN
    ALTER TABLE public.certificados_fiscais
      DROP CONSTRAINT certificados_fiscais_emitente_id_fkey;
  END IF;
  ALTER TABLE public.certificados_fiscais
    ADD CONSTRAINT certificados_fiscais_emitente_id_fkey
    FOREIGN KEY (emitente_id) REFERENCES public.configuracoes_fiscais(id)
    ON DELETE RESTRICT;
EXCEPTION WHEN duplicate_object THEN
  NULL;
END $$;

CREATE OR REPLACE FUNCTION public.f_proteger_certificado_fiscal_delete()
RETURNS trigger AS $$
BEGIN
  IF OLD.ativo IS TRUE THEN
    RAISE EXCEPTION
      'Proteção fiscal: certificado A1 ativo não pode ser excluído. Desative-o ou substitua pelo upload.';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION public.f_proteger_certificado_fiscal_truncate()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION
    'Proteção fiscal: certificados_fiscais não pode ser limpo por TRUNCATE/DELETE em massa.';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_proteger_certificado_fiscal_delete ON public.certificados_fiscais;
CREATE TRIGGER trg_proteger_certificado_fiscal_delete
  BEFORE DELETE ON public.certificados_fiscais
  FOR EACH ROW EXECUTE FUNCTION public.f_proteger_certificado_fiscal_delete();

DROP TRIGGER IF EXISTS trg_proteger_certificado_fiscal_truncate ON public.certificados_fiscais;
CREATE TRIGGER trg_proteger_certificado_fiscal_truncate
  BEFORE TRUNCATE ON public.certificados_fiscais
  FOR EACH STATEMENT EXECUTE FUNCTION public.f_proteger_certificado_fiscal_truncate();

-- ----------------------------------------------------------------------------
-- 8) Comentários de proteção
-- ----------------------------------------------------------------------------
COMMENT ON TABLE public.certificados_fiscais IS
  'Certificados digitais A1 por emitente fiscal. PROIBIDO limpar em scripts de higienização.';
COMMENT ON COLUMN public.certificados_fiscais.senha_criptografada IS
  'Senha do certificado criptografada (AES-GCM 256) — nunca armazenar em texto puro.';
COMMENT ON TABLE public.configuracoes_fiscais IS
  'Emitentes fiscais e configuração de transmissão. PROIBIDO limpar em scripts de higienização.';
COMMENT ON TABLE public.regras_fiscais_nfse IS
  'Regras fiscais municipais de NFS-e. PROIBIDO limpar em scripts de higienização.';
COMMENT ON TABLE public.empresas IS
  'Empresas sincronizadas com emitentes/certificados fiscais. PROIBIDO limpar em scripts de higienização.';

NOTIFY pgrst, 'reload schema';
