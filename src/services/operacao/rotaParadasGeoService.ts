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
