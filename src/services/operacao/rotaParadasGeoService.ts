import { supabase } from "@/lib/supabase";
import { resolverCoordenadaEndereco } from "@/lib/geoDistancia";
import type { OSEndereco } from "@/components/operacao/osTypes";

export interface ResultadoParadasGeo {
  inseridas: number;
  atualizadas: number;
  ignoradas: number;
}

const vazio = (): ResultadoParadasGeo => ({ inseridas: 0, atualizadas: 0, ignoradas: 0 });

const texto = (valor: unknown): string => String(valor ?? "").trim();

function montarEndereco(end: OSEndereco): string {
  const pronto = texto(end.endereco) || texto(end.enderecoFormatado);
  if (pronto) return pronto;
  return [
    texto(end.logradouro),
    texto(end.numero),
    texto(end.bairro),
    texto(end.cidade),
    texto(end.estado),
  ]
    .filter(Boolean)
    .join(", ");
}

/**
 * Garante paradas georreferenciadas em `rota_paradas` para uma OS/alocação.
 * Reaproveita `geoDistancia.ts` para resolver lat/lng (geocodifica quando
 * necessário) e nunca sobrescreve coordenadas já existentes.
 */
export async function garantirParadasGeorreferenciadas(
  osId: string,
  alocacaoId?: string | null,
): Promise<ResultadoParadasGeo> {
  if (!osId) return vazio();

  const { data: os, error } = await supabase
    .from("ordens_servico")
    .select("id, enderecos")
    .eq("id", osId)
    .maybeSingle();

  if (error) throw new Error(error.message);

  const enderecos = Array.isArray(os?.enderecos) ? (os?.enderecos as OSEndereco[]) : [];
  if (enderecos.length === 0) return vazio();

  const resultado = vazio();

  for (let i = 0; i < enderecos.length; i += 1) {
    const end = enderecos[i];
    if (!end) continue;

    const coord = await resolverCoordenadaEndereco(end);
    if (!coord) {
      resultado.ignoradas += 1;
      continue;
    }

    const sequencia = Number(end.sequencia) > 0 ? Number(end.sequencia) : i + 1;

    let consulta = supabase
      .from("rota_paradas")
      .select("id, latitude, longitude")
      .eq("os_id", osId)
      .eq("sequencia", sequencia);

    consulta = alocacaoId
      ? consulta.eq("alocacao_id", alocacaoId)
      : consulta.is("alocacao_id", null);

    const { data: existente, error: erroConsulta } = await consulta.maybeSingle();
    if (erroConsulta) {
      resultado.ignoradas += 1;
      continue;
    }

    if (existente?.id) {
      if (existente.latitude == null || existente.longitude == null) {
        const { error: erroUpdate } = await supabase
          .from("rota_paradas")
          .update({ latitude: coord.lat, longitude: coord.lng })
          .eq("id", existente.id);
        if (erroUpdate) resultado.ignoradas += 1;
        else resultado.atualizadas += 1;
      } else {
        resultado.ignoradas += 1;
      }
      continue;
    }

    const { error: erroInsert } = await supabase.from("rota_paradas").insert([
      {
        os_id: osId,
        alocacao_id: alocacaoId ?? null,
        sequencia,
        cliente_nome: texto(end.nomeLocal) || texto(end.contato) || `Parada ${sequencia}`,
        telefone: texto(end.telefone) || null,
        cep: texto(end.cep) || null,
        endereco: montarEndereco(end) || null,
        numero: texto(end.numero) || null,
        bairro: texto(end.bairro) || null,
        cidade: texto(end.cidade) || null,
        uf: texto(end.estado) || null,
        complemento: texto(end.complemento) || null,
        latitude: coord.lat,
        longitude: coord.lng,
        logradouro: texto(end.logradouro) || null,
        referencia: texto(end.referencia) || texto(end.instrucoes) || null,
        contato_nome: texto(end.contatoNome) || texto(end.contato) || null,
        contato_telefone: texto(end.contatoTelefone) || texto(end.telefone) || null,
        instrucoes: texto(end.instrucoes) || null,
        observacoes: texto(end.observacoes) || texto(end.observacaoPonto) || null,
        status: "pendente",
        metadata: { origem: "os_enderecos", geo_fonte: "frontend" },
      },
    ]);

    if (erroInsert) resultado.ignoradas += 1;
    else resultado.inseridas += 1;
  }

  return resultado;
}

/**
 * Sincroniza a ordem das paradas da OS em `rota_paradas` (quando existirem
 * linhas vinculadas à OS/alocação), preservando status/metadados/POD e
 * atualizando os dados de endereço. Best-effort: nunca lança para o caller.
 */
export async function sincronizarOrdemParadasOS(
  osId: string,
  enderecos?: OSEndereco[] | null,
  alocacaoId?: string | null,
): Promise<ResultadoParadasGeo> {
  const resultado = vazio();
  if (!osId) return resultado;

  try {
    let lista = Array.isArray(enderecos) ? enderecos : null;
    if (!lista) {
      const { data: os } = await supabase
        .from("ordens_servico")
        .select("id, enderecos")
        .eq("id", osId)
        .maybeSingle();
      lista = Array.isArray(os?.enderecos) ? (os?.enderecos as OSEndereco[]) : [];
    }
    if (!lista || lista.length === 0) return resultado;

    let alocId = alocacaoId || null;
    if (!alocId) {
      const { data: aloc } = await supabase
        .from("alocacoes_escala")
        .select("id")
        .eq("ordem_servico_id", osId)
        .limit(1)
        .maybeSingle();
      alocId = (aloc?.id as string | undefined) || null;
    }

    const { data: rows, error } = await supabase
      .from("rota_paradas")
      .select("id, sequencia, alocacao_id")
      .eq("os_id", osId)
      .order("sequencia", { ascending: true });
    if (error || !Array.isArray(rows) || rows.length === 0) return resultado;

    const relevantes = (rows as Array<{ id: string; sequencia?: number; alocacao_id?: string | null }>).filter(
      (r) => !alocId || !r.alocacao_id || String(r.alocacao_id) === String(alocId),
    );
    if (relevantes.length === 0) return resultado;

    // Primeira passada: afasta as sequências para evitar colisão durante o remanejo.
    for (let i = 0; i < relevantes.length; i += 1) {
      const row = relevantes[i] as { id: string };
      const { error: erroAfastar } = await supabase
        .from("rota_paradas")
        .update({ sequencia: 900000 + i })
        .eq("id", row.id);
      if (erroAfastar) resultado.ignoradas += 1;
    }

    const total = lista.length;
    for (let i = 0; i < relevantes.length; i += 1) {
      const row = relevantes[i] as { id: string };
      if (i >= total) {
        await supabase
          .from("rota_paradas")
          .update({ sequencia: 910000 + i })
          .eq("id", row.id);
        resultado.ignoradas += 1;
        continue;
      }
      const end = lista[i];
      const sequencia = i + 1;
      const payload: Record<string, unknown> = {
        sequencia,
        cliente_nome: texto(end.nomeLocal) || texto(end.contato) || `Parada ${sequencia}`,
        telefone: texto(end.telefone) || texto(end.contatoTelefone) || null,
        cep: texto(end.cep) || null,
        endereco: montarEndereco(end) || null,
        numero: texto(end.numero) || null,
        bairro: texto(end.bairro) || null,
        cidade: texto(end.cidade) || null,
        uf: texto(end.estado) || null,
        complemento: texto(end.complemento) || null,
        latitude: end.latitude ?? null,
        longitude: end.longitude ?? null,
        logradouro: texto(end.logradouro) || null,
        referencia: texto(end.referencia) || texto(end.instrucoes) || null,
        contato_nome: texto(end.contatoNome) || texto(end.contato) || null,
        contato_telefone: texto(end.contatoTelefone) || texto(end.telefone) || null,
        instrucoes: texto(end.instrucoes) || null,
        observacoes: texto(end.observacoes) || texto(end.observacaoPonto) || null,
      };
      const { error: erroUpdate } = await supabase
        .from("rota_paradas")
        .update(payload)
        .eq("id", row.id);
      if (erroUpdate) resultado.ignoradas += 1;
      else resultado.atualizadas += 1;
    }

    if (relevantes.length < total) {
      const restantes = await garantirParadasGeorreferenciadas(osId, alocId);
      resultado.inseridas += restantes.inseridas;
      resultado.atualizadas += restantes.atualizadas;
      resultado.ignoradas += restantes.ignoradas;
    }
  } catch (e) {
    console.warn("[rotaParadasGeoService] Falha ao sincronizar ordem em rota_paradas:", e);
  }
  return resultado;
}
