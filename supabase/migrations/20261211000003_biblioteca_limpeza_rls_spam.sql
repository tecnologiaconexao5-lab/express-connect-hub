-- ============================================================
-- BIBLIOTECA — Limpeza de spam (.onion / "Cliente: visit") + RLS de escrita
-- Idempotente: pode ser reaplicada com segurança.
--
-- 1) Remove registros de spam das tabelas da Biblioteca de Manuais e Arquivos.
-- 2) Restringe INSERT/UPDATE/DELETE a staff autenticado (public.f_app_is_staff()).
-- 3) Revoga escrita do anon (sem bloquear leitura autenticada).
-- 4) Se Mensagens Rápidas ficar vazia, insere os templates operacionais padrão.
-- Idempotente e SEM BEGIN/COMMIT (transação gerida pelo script _apply_*.cjs).
-- ============================================================

-- ── 1. Limpeza de spam ──────────────────────────────────────────────────────
DELETE FROM public.biblioteca_documentos
WHERE COALESCE(nome, '') ILIKE '%.onion%'
   OR COALESCE(caminho, '') ILIKE '%.onion%'
   OR COALESCE(url, '') ILIKE '%.onion%'
   OR COALESCE(tamanho, '') ILIKE '%.onion%'
   OR COALESCE(categoria, '') ILIKE '%.onion%'
   OR COALESCE(pasta, '') ILIKE '%.onion%'
   OR COALESCE(usuario_nome, '') ILIKE '%.onion%'
   OR COALESCE(nome, '') ILIKE '%Cliente: visit%'
   OR COALESCE(caminho, '') ILIKE '%Cliente: visit%'
   OR COALESCE(url, '') ILIKE '%Cliente: visit%'
   OR COALESCE(usuario_nome, '') ILIKE '%Cliente: visit%';

DELETE FROM public.fluxo_recrutamento
WHERE COALESCE(titulo, '') ILIKE '%.onion%'
   OR COALESCE(texto, '') ILIKE '%.onion%'
   OR COALESCE(titulo, '') ILIKE '%Cliente: visit%'
   OR COALESCE(texto, '') ILIKE '%Cliente: visit%';

DELETE FROM public.modelos_mensagens
WHERE COALESCE(titulo, '') ILIKE '%.onion%'
   OR COALESCE(categoria, '') ILIKE '%.onion%'
   OR COALESCE(texto, '') ILIKE '%.onion%'
   OR COALESCE(cliente_nome, '') ILIKE '%.onion%'
   OR COALESCE(cliente_documento, '') ILIKE '%.onion%'
   OR COALESCE(titulo, '') ILIKE '%Cliente: visit%'
   OR COALESCE(texto, '') ILIKE '%Cliente: visit%'
   OR COALESCE(cliente_nome, '') ILIKE '%Cliente: visit%';

-- ── 2. RLS habilitada (idempotente) ─────────────────────────────────────────
ALTER TABLE public.biblioteca_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fluxo_recrutamento  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.modelos_mensagens   ENABLE ROW LEVEL SECURITY;

-- ── 3. Policies: leitura autenticada; escrita somente staff ─────────────────
-- biblioteca_documentos
DROP POLICY IF EXISTS "bd_select" ON public.biblioteca_documentos;
DROP POLICY IF EXISTS "bd_insert" ON public.biblioteca_documentos;
DROP POLICY IF EXISTS "bd_update" ON public.biblioteca_documentos;
DROP POLICY IF EXISTS "bd_delete" ON public.biblioteca_documentos;
CREATE POLICY "bd_select" ON public.biblioteca_documentos
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "bd_insert" ON public.biblioteca_documentos
  FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());
CREATE POLICY "bd_update" ON public.biblioteca_documentos
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());
CREATE POLICY "bd_delete" ON public.biblioteca_documentos
  FOR DELETE TO authenticated USING (public.f_app_is_staff());

-- fluxo_recrutamento
DROP POLICY IF EXISTS "fr_select" ON public.fluxo_recrutamento;
DROP POLICY IF EXISTS "fr_insert" ON public.fluxo_recrutamento;
DROP POLICY IF EXISTS "fr_update" ON public.fluxo_recrutamento;
DROP POLICY IF EXISTS "fr_delete" ON public.fluxo_recrutamento;
CREATE POLICY "fr_select" ON public.fluxo_recrutamento
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "fr_insert" ON public.fluxo_recrutamento
  FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());
CREATE POLICY "fr_update" ON public.fluxo_recrutamento
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());
CREATE POLICY "fr_delete" ON public.fluxo_recrutamento
  FOR DELETE TO authenticated USING (public.f_app_is_staff());

-- modelos_mensagens
DROP POLICY IF EXISTS "mm_select" ON public.modelos_mensagens;
DROP POLICY IF EXISTS "mm_insert" ON public.modelos_mensagens;
DROP POLICY IF EXISTS "mm_update" ON public.modelos_mensagens;
DROP POLICY IF EXISTS "mm_delete" ON public.modelos_mensagens;
CREATE POLICY "mm_select" ON public.modelos_mensagens
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "mm_insert" ON public.modelos_mensagens
  FOR INSERT TO authenticated WITH CHECK (public.f_app_is_staff());
CREATE POLICY "mm_update" ON public.modelos_mensagens
  FOR UPDATE TO authenticated
  USING (public.f_app_is_staff()) WITH CHECK (public.f_app_is_staff());
CREATE POLICY "mm_delete" ON public.modelos_mensagens
  FOR DELETE TO authenticated USING (public.f_app_is_staff());

-- ── 4. Grants: anon sem escrita (nem leitura) — interno/staff ───────────────
REVOKE ALL PRIVILEGES ON TABLE public.biblioteca_documentos FROM anon;
REVOKE ALL PRIVILEGES ON TABLE public.fluxo_recrutamento  FROM anon;
REVOKE ALL PRIVILEGES ON TABLE public.modelos_mensagens   FROM anon;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.biblioteca_documentos FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.fluxo_recrutamento  FROM PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.modelos_mensagens   FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.biblioteca_documentos TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.fluxo_recrutamento  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.modelos_mensagens   TO authenticated;

-- ── 5. Templates operacionais padrão (somente se a tabela estiver vazia) ────
INSERT INTO public.modelos_mensagens (titulo, categoria, texto)
SELECT v.titulo, v.categoria, v.texto
FROM (
  VALUES
    (
      'Confirmação de Coleta',
      'Operacional',
      'Olá, {{nome}}! Confirmamos a coleta da OS {{os}} para {{data}} às {{hora}}. Origem: {{origem}}. Motorista/veículo: {{veiculo}} - {{placa}}. Qualquer imprevisto, avise por aqui.'
    ),
    (
      'Aviso de Rota ao Cliente',
      'Clientes',
      'Olá! Sua carga da OS {{os}} está a caminho. Rota: {{origem}} → {{destino}}. Previsão de chegada: {{previsao}}. Acompanhe o rastreamento em tempo real: {{link}}.'
    ),
    (
      'Solicitação de Canhoto NF',
      'Operacional',
      'Olá, {{nome}}! Para concluir a OS {{os}}, precisamos do canhoto da NF assinado e legível. Envie a foto por aqui ou pelo App. Obrigado!'
    ),
    (
      'Boas-vindas Prestador',
      'Captação de prestadores',
      'Olá, {{nome}}! Boas-vindas à Conexão Express. Seu cadastro está ativo. Em breve você receberá oportunidades compatíveis com seu veículo ({{tipo_veiculo}}) na região de {{regiao}}. Conte com a nossa equipe!'
    )
) AS v(titulo, categoria, texto)
WHERE NOT EXISTS (SELECT 1 FROM public.modelos_mensagens);
