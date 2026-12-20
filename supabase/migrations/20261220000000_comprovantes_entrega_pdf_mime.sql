-- Permite upload de PDF (Protocolo de Entrega) no bucket comprovantes-entrega.
-- Em produção o bucket pré-existia sem application/pdf em allowed_mime_types
-- (a migration 20260630000002 usava ON CONFLICT DO NOTHING), gerando HTTP 400
-- "mime type application/pdf is not supported" em uploadProtocoloPdfStorage().
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'comprovantes-entrega',
  'comprovantes-entrega',
  true,
  20971520,
  ARRAY['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET allowed_mime_types = EXCLUDED.allowed_mime_types,
    file_size_limit = GREATEST(COALESCE(storage.buckets.file_size_limit, 0), EXCLUDED.file_size_limit);

NOTIFY pgrst, 'reload schema';
