-- ═══════════════════════════════════════════════════════════════════════════════
-- PROTOCOLO DE ENTREGA DE MERCADORIAS + EVIDÊNCIAS MANUAIS + ENVIO WHATSAPP
--
-- Migration criada em disco (NÃO aplicada em produção nesta entrega).
--
-- Conteúdo:
--   1) Preferências de envio do Protocolo de Entrega por WhatsApp no cliente
--      (modo desativado/manual/automatico, número, exigir foto, mensagem).
--   2) Tabela os_evidencias_manuais — fotos/legendas e dados de baixa anexados
--      manualmente pelo staff TMS por ponto da OS (convive com o POD do App).
--   3) Tabela os_protocolo_envios — log/auditoria de cada tentativa de envio.
--   4) Política de DELETE no bucket comprovantes-entrega para staff (exclusão
--      de fotos manuais anexadas pelo TMS).
--
-- Idempotente: pode ser aplicada mais de uma vez com segurança.
-- ═══════════════════════════════════════════════════════════════════════════════

-- 1) Configuração do Protocolo de Entrega (WhatsApp) no cadastro do cliente
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS protocolo_whatsapp_modo text NOT NULL DEFAULT 'manual';
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS protocolo_whatsapp_numero text;
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS protocolo_whatsapp_exigir_foto boolean NOT NULL DEFAULT true;
ALTER TABLE public.clientes
  ADD COLUMN IF NOT EXISTS protocolo_whatsapp_mensagem text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'clientes_protocolo_whatsapp_modo_check'
  ) THEN
    ALTER TABLE public.clientes
      ADD CONSTRAINT clientes_protocolo_whatsapp_modo_check
      CHECK (protocolo_whatsapp_modo IN ('desativado', 'manual', 'automatico'));
  END IF;
END $$;

-- 2) Evidências manuais por ponto da OS (anexadas pelo staff no TMS)
CREATE TABLE IF NOT EXISTS public.os_evidencias_manuais (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id uuid NOT NULL REFERENCES public.ordens_servico(id) ON DELETE CASCADE,
  sequencia integer NOT NULL,
  tipo text,
  rotulo text,
  endereco text,
  destinatario text,
  recebedor text,
  documento text,
  parentesco text,
  data_hora_baixa timestamptz,
  concluido boolean NOT NULL DEFAULT false,
  origem text NOT NULL DEFAULT 'manual_tms',
  fotos jsonb NOT NULL DEFAULT '[]'::jsonb,
  criado_por text,
  criado_por_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT os_evidencias_manuais_os_sequencia_key UNIQUE (os_id, sequencia)
);

CREATE INDEX IF NOT EXISTS idx_os_evidencias_manuais_os_id
  ON public.os_evidencias_manuais(os_id);

ALTER TABLE public.os_evidencias_manuais ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS os_evidencias_manuais_staff_all ON public.os_evidencias_manuais;
CREATE POLICY os_evidencias_manuais_staff_all
  ON public.os_evidencias_manuais
  FOR ALL
  TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

REVOKE ALL ON public.os_evidencias_manuais FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.os_evidencias_manuais TO authenticated;

-- 3) Log de tentativas de envio do Protocolo de Entrega (WhatsApp)
CREATE TABLE IF NOT EXISTS public.os_protocolo_envios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  os_id uuid NOT NULL REFERENCES public.ordens_servico(id) ON DELETE CASCADE,
  canal text NOT NULL DEFAULT 'whatsapp',
  numero_destino text,
  modo text NOT NULL DEFAULT 'manual',
  status text NOT NULL,
  motivo text,
  enviado_em timestamptz NOT NULL DEFAULT now(),
  enviado_por text,
  enviado_por_id uuid,
  protocolo_url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT os_protocolo_envios_modo_check CHECK (modo IN ('manual', 'automatico')),
  CONSTRAINT os_protocolo_envios_status_check CHECK (status IN ('enviado', 'erro'))
);

CREATE INDEX IF NOT EXISTS idx_os_protocolo_envios_os_id_created
  ON public.os_protocolo_envios(os_id, created_at DESC);

ALTER TABLE public.os_protocolo_envios ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS os_protocolo_envios_staff_all ON public.os_protocolo_envios;
CREATE POLICY os_protocolo_envios_staff_all
  ON public.os_protocolo_envios
  FOR ALL
  TO authenticated
  USING (public.f_app_is_staff())
  WITH CHECK (public.f_app_is_staff());

REVOKE ALL ON public.os_protocolo_envios FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.os_protocolo_envios TO authenticated;

-- 4) Exclusão de fotos manuais no bucket comprovantes-entrega pelo staff TMS
DROP POLICY IF EXISTS "comprovantes_delete_staff" ON storage.objects;
CREATE POLICY "comprovantes_delete_staff"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'comprovantes-entrega' AND public.f_app_is_staff());

NOTIFY pgrst, 'reload schema';
