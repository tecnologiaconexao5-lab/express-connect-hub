-- ============================================================================
-- Auto-cadastro do prestador (APP) → TMS:
--   1) persiste RG, WhatsApp, RNTRC/ANTT no cadastro canônico;
--   2) redefine senha administrativa apenas com senha numérica de 6 dígitos;
--   3) metadados de documentos usam o bucket canônico documentos-prestadores.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.f_definir_senha_prestador(p_prestador_id uuid, p_nova_senha text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'auth', 'extensions', 'pg_temp'
AS $function$
DECLARE
  v_auth_user_id uuid;
BEGIN
  IF NOT public.f_app_is_staff() THEN
    RAISE EXCEPTION 'nao_autorizado' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(p_nova_senha, '') !~ '^[0-9]{6}$' THEN
    RAISE EXCEPTION 'senha_numerica_6_digitos' USING ERRCODE = '22023';
  END IF;

  SELECT auth_user_id INTO v_auth_user_id
    FROM public.prestadores
   WHERE id = p_prestador_id;

  IF v_auth_user_id IS NULL THEN
    RAISE EXCEPTION 'prestador_sem_conta_app' USING ERRCODE = 'P0002';
  END IF;

  UPDATE auth.users
     SET encrypted_password = extensions.crypt(p_nova_senha, extensions.gen_salt('bf')),
         updated_at = now()
   WHERE id = v_auth_user_id;

  RETURN jsonb_build_object('ok', true, 'prestador_id', p_prestador_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.app_s6_criar_prestador_completo(
  p_auth_email text,
  p_senha text,
  p_payload jsonb
)
RETURNS TABLE (prestador_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, extensions, pg_temp
AS $$
DECLARE
  v_user auth.users%ROWTYPE;
  v_identificacao jsonb;
  v_endereco jsonb;
  v_veiculo jsonb;
  v_financeiro jsonb;
  v_preferencias jsonb;
  v_perfil jsonb;
  v_disponibilidade jsonb;
  v_metadata jsonb;
  v_cpf text;
  v_prestador_id uuid;
  v_prestador_cpf text;
  v_veiculo_id uuid;
  v_modalidades text[];
  v_agencia text;
  v_tipo_veiculo text;
  v_tenant_id uuid;
  v_item jsonb;
  v_dia_semana integer;
  v_hora_inicio time;
  v_hora_fim time;
  v_rg text;
  v_whatsapp text;
  v_rntrc text;
  v_antt text;
  v_tipo_parceiro text;
BEGIN
  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid_registration_payload';
  END IF;

  v_identificacao := COALESCE(p_payload -> 'identificacao', '{}'::jsonb);
  v_endereco := COALESCE(p_payload -> 'endereco', '{}'::jsonb);
  v_veiculo := COALESCE(p_payload -> 'veiculo', '{}'::jsonb);
  v_financeiro := COALESCE(p_payload -> 'financeiro', '{}'::jsonb);
  v_preferencias := COALESCE(p_payload -> 'preferencias_operacionais', '{}'::jsonb);
  v_perfil := COALESCE(p_payload -> 'perfil_talento', '{}'::jsonb);
  v_disponibilidade := COALESCE(p_payload -> 'disponibilidade', '[]'::jsonb);

  IF jsonb_typeof(p_payload) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_identificacao) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_endereco) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_veiculo) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_financeiro) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_preferencias) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_perfil) IS DISTINCT FROM 'object'
     OR jsonb_typeof(v_disponibilidade) IS DISTINCT FROM 'array'
  THEN
    RAISE EXCEPTION 'invalid_registration_payload';
  END IF;

  IF NULLIF(btrim(v_identificacao ->> 'nome_completo'), '') IS NULL
     OR NULLIF(regexp_replace(COALESCE(v_identificacao ->> 'cpf_cnpj', ''), '\D', '', 'g'), '') IS NULL
  THEN
    RAISE EXCEPTION 'invalid_registration_identity';
  END IF;

  FOR v_item IN
    SELECT value
      FROM jsonb_array_elements(v_disponibilidade) AS availability(value)
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'object'
       OR COALESCE(v_item ->> 'dia_semana', '') !~ '^[0-6]$'
       OR COALESCE(v_item ->> 'hora_inicio', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
       OR COALESCE(v_item ->> 'hora_fim', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    THEN
      RAISE EXCEPTION 'invalid_availability_window: dia_semana, hora_inicio ou hora_fim inválido';
    END IF;

    v_hora_inicio := (v_item ->> 'hora_inicio')::time;
    v_hora_fim := (v_item ->> 'hora_fim')::time;
    IF v_hora_fim <= v_hora_inicio THEN
      RAISE EXCEPTION 'invalid_availability_window: hora_fim deve ser posterior a hora_inicio';
    END IF;
  END LOOP;

  SELECT *
    INTO v_user
    FROM auth.users
   WHERE lower(email) = lower(btrim(COALESCE(p_auth_email, '')));

  IF v_user.id IS NULL
     OR v_user.encrypted_password IS NULL
     OR v_user.encrypted_password = ''
     OR v_user.encrypted_password <> extensions.crypt(
       COALESCE(p_senha, ''),
       v_user.encrypted_password
     )
  THEN
    RAISE EXCEPTION 'invalid_credentials';
  END IF;

  v_cpf := regexp_replace(v_identificacao ->> 'cpf_cnpj', '\D', '', 'g');

  PERFORM pg_advisory_xact_lock(hashtextextended('cpf:' || v_cpf, 0));
  PERFORM pg_advisory_xact_lock(hashtextextended('user:' || v_user.id::text, 0));

  SELECT id, cpf_cnpj
    INTO v_prestador_id, v_prestador_cpf
    FROM public.prestadores
   WHERE auth_user_id = v_user.id
   ORDER BY created_at
   LIMIT 1
   FOR UPDATE;

  IF v_prestador_id IS NOT NULL
     AND regexp_replace(COALESCE(v_prestador_cpf, ''), '\D', '', 'g') <> v_cpf
  THEN
    RAISE EXCEPTION 'duplicate_user';
  END IF;

  IF v_prestador_id IS NULL AND EXISTS (
    SELECT 1
      FROM public.prestadores
     WHERE regexp_replace(COALESCE(cpf_cnpj, ''), '\D', '', 'g') = v_cpf
  ) THEN
    RAISE EXCEPTION 'duplicate_cpf';
  END IF;

  v_rg := NULLIF(btrim(COALESCE(v_identificacao ->> 'rg', p_payload ->> 'rg')), '');
  v_whatsapp := NULLIF(btrim(COALESCE(v_identificacao ->> 'whatsapp', p_payload ->> 'whatsapp')), '');
  v_whatsapp := COALESCE(v_whatsapp, NULLIF(btrim(v_identificacao ->> 'telefone'), ''));
  v_rntrc := NULLIF(btrim(COALESCE(
    v_identificacao ->> 'rntrc',
    p_payload ->> 'rntrc',
    v_veiculo ->> 'antt',
    p_payload -> 'veiculo' ->> 'antt'
  )), '');
  v_antt := NULLIF(btrim(COALESCE(
    v_identificacao ->> 'antt',
    p_payload ->> 'antt',
    v_veiculo ->> 'antt',
    v_rntrc
  )), '');
  v_tipo_parceiro := NULLIF(btrim(COALESCE(p_payload ->> 'tipo_parceiro', v_identificacao ->> 'tipo_parceiro')), '');

  v_metadata := (p_payload - 'identificacao') || jsonb_build_object(
    'etapa_pipeline', 'cadastro_concluido',
    'etapa_pipeline_id', 3,
    'etapa_pipeline_total', 17
  );
  v_agencia := CASE
    WHEN NULLIF(btrim(v_financeiro ->> 'agencia'), '') IS NULL
      THEN NULLIF(btrim(v_financeiro ->> 'digito_agencia'), '')
    WHEN NULLIF(btrim(v_financeiro ->> 'digito_agencia'), '') IS NULL
      THEN btrim(v_financeiro ->> 'agencia')
    ELSE btrim(v_financeiro ->> 'agencia') || '-' ||
      btrim(v_financeiro ->> 'digito_agencia')
  END;
  v_tenant_id := COALESCE(
    public.current_tenant_id_safe(),
    '00000000-0000-0000-0000-000000000001'::uuid
  );
  v_tipo_veiculo := CASE v_veiculo ->> 'tipo_veiculo'
    WHEN 'Moto' THEN 'moto'
    WHEN 'Carro de Passeio' THEN 'passeio'
    WHEN 'Fiorino' THEN 'fiorino'
    WHEN 'Kangoo' THEN 'kangoo'
    WHEN 'Utilitário Leve' THEN 'utilitario_leve'
    WHEN 'Kombi' THEN 'kombi'
    WHEN 'Van' THEN 'van'
    WHEN 'HR' THEN 'hr'
    WHEN 'VUC' THEN 'vuc'
    WHEN 'Caminhão Toco' THEN 'toco'
    WHEN 'Caminhão Truck' THEN 'truck'
    WHEN 'Carreta' THEN 'carreta'
    ELSE COALESCE(NULLIF(v_veiculo ->> 'tipo_veiculo', ''), NULLIF(v_veiculo ->> 'tipo', ''), 'outro')
  END;

  IF jsonb_typeof(v_perfil -> 'modalidade_preferencial') = 'array' THEN
    SELECT COALESCE(array_agg(value), ARRAY[]::text[])
      INTO v_modalidades
      FROM jsonb_array_elements_text(v_perfil -> 'modalidade_preferencial');
  ELSE
    v_modalidades := ARRAY[]::text[];
  END IF;

  IF v_prestador_id IS NULL THEN
    INSERT INTO public.prestadores (
      nome_completo, nome_fantasia, cpf_cnpj, rg, rg_ie, data_nascimento,
      telefone, whatsapp, email, status, auth_user_id, origem, liberado_app,
      metadata, endereco, origem_cadastro, regiao_principal, tipo_parceiro,
      rntrc, antt, banco, agencia, conta, digito, tipo_conta, favorecido,
      cpf_cnpj_favorecido, tipo_chave_pix, chave_pix, aceita_refrigerada,
      aceita_urbana, aceita_viagem, aceita_esporadica
    ) VALUES (
      btrim(v_identificacao ->> 'nome_completo'),
      NULLIF(btrim(v_identificacao ->> 'nome_fantasia'), ''),
      v_cpf,
      v_rg,
      v_rg,
      NULLIF(btrim(v_identificacao ->> 'data_nascimento'), '')::date,
      NULLIF(btrim(v_identificacao ->> 'telefone'), ''),
      v_whatsapp,
      NULLIF(btrim(v_identificacao ->> 'email'), ''),
      'em_analise',
      v_user.id,
      'app_prestador',
      false,
      v_metadata,
      v_endereco,
      NULLIF(v_identificacao ->> 'origem_cadastro', ''),
      NULLIF(v_preferencias -> 'regiao_atuacao' ->> 'cidade_principal', ''),
      COALESCE(v_tipo_parceiro, 'autonomo'),
      v_rntrc,
      v_antt,
      NULLIF(btrim(v_financeiro ->> 'banco'), ''),
      v_agencia,
      NULLIF(btrim(v_financeiro ->> 'conta'), ''),
      NULLIF(btrim(v_financeiro ->> 'digito_conta'), ''),
      NULLIF(btrim(v_financeiro ->> 'tipo_conta'), ''),
      NULLIF(btrim(v_financeiro ->> 'favorecido'), ''),
      NULLIF(btrim(COALESCE(v_financeiro ->> 'documento_favorecido', v_financeiro ->> 'cpf_cnpj_favorecido')), ''),
      NULLIF(btrim(v_financeiro ->> 'tipo_chave_pix'), ''),
      NULLIF(btrim(v_financeiro ->> 'chave_pix'), ''),
      COALESCE((v_preferencias ->> 'aceita_refrigerada')::boolean, false),
      COALESCE((v_preferencias ->> 'aceita_urbana')::boolean, false),
      COALESCE((v_preferencias ->> 'aceita_viagem')::boolean, false),
      COALESCE((v_preferencias ->> 'aceita_esporadica')::boolean, false)
    )
    RETURNING id INTO v_prestador_id;
  ELSE
    UPDATE public.prestadores
       SET nome_completo = btrim(v_identificacao ->> 'nome_completo'),
           nome_fantasia = COALESCE(NULLIF(btrim(v_identificacao ->> 'nome_fantasia'), ''), nome_fantasia),
           rg = COALESCE(v_rg, rg),
           rg_ie = COALESCE(v_rg, rg_ie, rg),
           data_nascimento = COALESCE(NULLIF(btrim(v_identificacao ->> 'data_nascimento'), '')::date, data_nascimento),
           telefone = COALESCE(NULLIF(btrim(v_identificacao ->> 'telefone'), ''), telefone),
           whatsapp = COALESCE(v_whatsapp, whatsapp),
           email = COALESCE(NULLIF(btrim(v_identificacao ->> 'email'), ''), email),
           tipo_parceiro = COALESCE(v_tipo_parceiro, tipo_parceiro),
           rntrc = COALESCE(v_rntrc, rntrc),
           antt = COALESCE(v_antt, antt),
           status = COALESCE(NULLIF(status, 'ativo'), 'em_analise'),
           origem = 'app_prestador',
           liberado_app = false,
           metadata = v_metadata,
           endereco = v_endereco,
           origem_cadastro = COALESCE(NULLIF(v_identificacao ->> 'origem_cadastro', ''), origem_cadastro),
           regiao_principal = COALESCE(NULLIF(v_preferencias -> 'regiao_atuacao' ->> 'cidade_principal', ''), regiao_principal),
           banco = COALESCE(NULLIF(btrim(v_financeiro ->> 'banco'), ''), banco),
           agencia = COALESCE(v_agencia, agencia),
           conta = COALESCE(NULLIF(btrim(v_financeiro ->> 'conta'), ''), conta),
           digito = COALESCE(NULLIF(btrim(v_financeiro ->> 'digito_conta'), ''), digito),
           tipo_conta = COALESCE(NULLIF(btrim(v_financeiro ->> 'tipo_conta'), ''), tipo_conta),
           favorecido = COALESCE(NULLIF(btrim(v_financeiro ->> 'favorecido'), ''), favorecido),
           cpf_cnpj_favorecido = COALESCE(NULLIF(btrim(COALESCE(v_financeiro ->> 'documento_favorecido', v_financeiro ->> 'cpf_cnpj_favorecido')), ''), cpf_cnpj_favorecido),
           tipo_chave_pix = COALESCE(NULLIF(btrim(v_financeiro ->> 'tipo_chave_pix'), ''), tipo_chave_pix),
           chave_pix = COALESCE(NULLIF(btrim(v_financeiro ->> 'chave_pix'), ''), chave_pix),
           aceita_refrigerada = COALESCE((v_preferencias ->> 'aceita_refrigerada')::boolean, aceita_refrigerada),
           aceita_urbana = COALESCE((v_preferencias ->> 'aceita_urbana')::boolean, aceita_urbana),
           aceita_viagem = COALESCE((v_preferencias ->> 'aceita_viagem')::boolean, aceita_viagem),
           aceita_esporadica = COALESCE((v_preferencias ->> 'aceita_esporadica')::boolean, aceita_esporadica),
           updated_at = now()
     WHERE id = v_prestador_id;
  END IF;

  SELECT id
    INTO v_veiculo_id
    FROM public.veiculos
   WHERE prestador_vinculado = v_prestador_id
   ORDER BY principal DESC, created_at
   LIMIT 1
   FOR UPDATE;

  IF v_veiculo_id IS NULL THEN
    INSERT INTO public.veiculos (
      tipo, tipo_veiculo, placa, marca, modelo, ano, ano_fabricacao,
      capacidade_kg, capacidade_m3, comprimento_m, largura_m, altura_m,
      tipo_carga, temperatura_min, temperatura_max, rastreador,
      proprietario_nome, proprietario_documento, antt, principal, status,
      prestador_vinculado
    ) VALUES (
      v_tipo_veiculo,
      v_tipo_veiculo,
      NULLIF(btrim(v_veiculo ->> 'placa'), ''),
      NULLIF(btrim(v_veiculo ->> 'marca'), ''),
      NULLIF(btrim(v_veiculo ->> 'modelo'), ''),
      NULLIF(btrim(v_veiculo ->> 'ano'), '')::integer,
      NULLIF(btrim(v_veiculo ->> 'ano'), '')::integer,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'capacidade_kg'), '')::numeric END,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'capacidade_m3'), '')::numeric END,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'comprimento_m'), '')::numeric END,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'largura_m'), '')::numeric END,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'altura_m'), '')::numeric END,
      NULLIF(v_veiculo ->> 'tipo_refrigeracao', ''),
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'temperatura_minima'), '')::numeric END,
      CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'temperatura_maxima'), '')::numeric END,
      COALESCE((v_veiculo ->> 'possui_rastreador')::boolean, false),
      NULLIF(btrim(v_veiculo ->> 'nome_proprietario'), ''),
      NULLIF(btrim(v_veiculo ->> 'documento_proprietario'), ''),
      NULLIF(btrim(v_veiculo ->> 'antt'), ''),
      true,
      'ativo',
      v_prestador_id
    );
  ELSE
    UPDATE public.veiculos
       SET tipo = v_tipo_veiculo,
           tipo_veiculo = v_tipo_veiculo,
           placa = NULLIF(btrim(v_veiculo ->> 'placa'), ''),
           marca = NULLIF(btrim(v_veiculo ->> 'marca'), ''),
           modelo = NULLIF(btrim(v_veiculo ->> 'modelo'), ''),
           ano = NULLIF(btrim(v_veiculo ->> 'ano'), '')::integer,
           ano_fabricacao = NULLIF(btrim(v_veiculo ->> 'ano'), '')::integer,
           capacidade_kg = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'capacidade_kg'), '')::numeric END,
           capacidade_m3 = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'capacidade_m3'), '')::numeric END,
           comprimento_m = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'comprimento_m'), '')::numeric END,
           largura_m = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'largura_m'), '')::numeric END,
           altura_m = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'altura_m'), '')::numeric END,
           tipo_carga = NULLIF(v_veiculo ->> 'tipo_refrigeracao', ''),
           temperatura_min = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'temperatura_minima'), '')::numeric END,
           temperatura_max = CASE WHEN v_tipo_veiculo = 'moto' THEN NULL ELSE NULLIF(btrim(v_veiculo ->> 'temperatura_maxima'), '')::numeric END,
           rastreador = COALESCE((v_veiculo ->> 'possui_rastreador')::boolean, false),
           proprietario_nome = NULLIF(btrim(v_veiculo ->> 'nome_proprietario'), ''),
           proprietario_documento = NULLIF(btrim(v_veiculo ->> 'documento_proprietario'), ''),
           antt = COALESCE(NULLIF(btrim(v_veiculo ->> 'antt'), ''), antt),
           principal = true,
           status = 'ativo',
           updated_at = now()
     WHERE id = v_veiculo_id;
  END IF;

  INSERT INTO public.prestador_perfil_talento (
    prestador_id, tenant_id, modalidade_preferencial,
    distancia_max_coleta_km, aceita_viagens, restricoes_operacionais,
    created_at, updated_at
  ) VALUES (
    v_prestador_id,
    v_tenant_id,
    v_modalidades,
    NULLIF(btrim(v_perfil ->> 'distancia_max_coleta_km'), '')::integer,
    COALESCE((v_perfil ->> 'aceita_viagens')::boolean, false),
    COALESCE(v_perfil -> 'restricoes_operacionais', '{}'::jsonb),
    now(),
    now()
  )
  ON CONFLICT (prestador_id) DO UPDATE SET
    tenant_id = EXCLUDED.tenant_id,
    modalidade_preferencial = EXCLUDED.modalidade_preferencial,
    distancia_max_coleta_km = EXCLUDED.distancia_max_coleta_km,
    aceita_viagens = EXCLUDED.aceita_viagens,
    restricoes_operacionais = EXCLUDED.restricoes_operacionais,
    updated_at = now();

  DELETE FROM public.prestador_disponibilidade AS disponibilidade_row
   WHERE disponibilidade_row.prestador_id = v_prestador_id;

  FOR v_item IN
    SELECT value
      FROM jsonb_array_elements(v_disponibilidade) AS availability(value)
  LOOP
    INSERT INTO public.prestador_disponibilidade (
      prestador_id, dia_semana, hora_inicio, hora_fim, disponivel, updated_at
    ) VALUES (
      v_prestador_id,
      (v_item ->> 'dia_semana')::integer,
      NULLIF(btrim(v_item ->> 'hora_inicio'), '')::time,
      NULLIF(btrim(v_item ->> 'hora_fim'), '')::time,
      COALESCE(NULLIF(btrim(v_item ->> 'disponivel'), '')::boolean, true),
      now()
    );
  END LOOP;

  prestador_id := v_prestador_id;
  RETURN NEXT;
END;
$$;

REVOKE ALL ON FUNCTION public.app_s6_criar_prestador_completo(text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_s6_criar_prestador_completo(text, text, jsonb) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.f_documentos_prestadores_para_metadata()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_url text;
BEGIN
  IF NEW.prestador_id IS NULL OR NEW.url IS NULL THEN
    RETURN NEW;
  END IF;

  v_url := CASE
    WHEN NEW.url ~ '^https?://' THEN NEW.url
    WHEN split_part(NEW.url, '/', 1) IN (
      'documentos_prestadores', 'documentos-prestadores', 'documentos_operacionais'
    ) THEN NEW.url
    ELSE 'documentos-prestadores/' || NEW.url
  END;

  INSERT INTO public.documentos_metadata
    (url, nome, tipo, modulo_origem, entidade_id, status_ia, data_inclusao)
  VALUES
    (v_url, COALESCE(NEW.tipo_documento, NEW.tipo), COALESCE(NEW.tipo_documento, NEW.tipo), 'prestadores', NEW.prestador_id, 'pendente', COALESCE(NEW.created_at, now()))
  ON CONFLICT (modulo_origem, entidade_id, url) DO NOTHING;

  RETURN NEW;
END;
$function$;

-- Backfill de cadastros já existentes (não sobrescreve valores já preenchidos).
UPDATE public.prestadores
   SET rg = COALESCE(rg, rg_ie, metadata ->> 'rg'),
       rg_ie = COALESCE(rg_ie, rg, metadata ->> 'rg')
 WHERE rg IS NULL OR rg_ie IS NULL;

UPDATE public.prestadores
   SET whatsapp = COALESCE(
         NULLIF(whatsapp, ''),
         NULLIF(metadata -> 'identificacao' ->> 'whatsapp', ''),
         NULLIF(telefone, '')
       )
 WHERE whatsapp IS NULL OR whatsapp = '';

UPDATE public.prestadores
   SET rntrc = COALESCE(
         NULLIF(rntrc, ''),
         NULLIF(metadata -> 'veiculo' ->> 'antt', ''),
         NULLIF(metadata -> 'identificacao' ->> 'rntrc', ''),
         NULLIF(metadata -> 'identificacao' ->> 'antt', '')
       ),
       antt = COALESCE(
         NULLIF(antt, ''),
         NULLIF(metadata -> 'veiculo' ->> 'antt', ''),
         NULLIF(metadata -> 'identificacao' ->> 'antt', ''),
         NULLIF(metadata -> 'identificacao' ->> 'rntrc', '')
       )
 WHERE rntrc IS NULL OR rntrc = '' OR antt IS NULL OR antt = '';

UPDATE public.prestadores p
   SET categoria_veiculo = COALESCE(NULLIF(p.categoria_veiculo, ''), v.tipo_veiculo, v.tipo),
       placa = COALESCE(NULLIF(p.placa, ''), v.placa)
  FROM (
    SELECT DISTINCT ON (prestador_vinculado)
      prestador_vinculado, tipo_veiculo, tipo, placa
    FROM public.veiculos
    WHERE prestador_vinculado IS NOT NULL
    ORDER BY prestador_vinculado, principal DESC, created_at
  ) v
 WHERE p.id = v.prestador_vinculado
   AND (p.categoria_veiculo IS NULL OR p.categoria_veiculo = '' OR p.placa IS NULL OR p.placa = '');

NOTIFY pgrst, 'reload schema';
