import { supabase } from "@/lib/supabase";

export type ProvedorTransmissao = "focus_nfe" | "sefaz_direto_a1";

export const PROVEDOR_LABEL: Record<ProvedorTransmissao, string> = {
  focus_nfe: "Focus NFe (API)",
  sefaz_direto_a1: "Direto SEFAZ (Certificado A1 .pfx)",
};

export interface ProntidaoEmissaoDireta {
  pronto: boolean;
  provedor: ProvedorTransmissao;
  certificadoConfigurado: boolean;
  certificadoStatus: string | null;
  certificadoValidade: string | null;
  motivos: string[];
}

function normalizarProvedor(valor?: string | null): ProvedorTransmissao {
  return valor === "sefaz_direto_a1" ? "sefaz_direto_a1" : "focus_nfe";
}

export function provedorTransmissaoDeEmitente(emitente?: {
  provedor_transmissao?: string | null;
} | null): ProvedorTransmissao {
  return normalizarProvedor(emitente?.provedor_transmissao);
}

/**
 * Valida se o emitente está apto a transmitir CT-e/MDF-e direto à SEFAZ
 * usando o certificado A1 (.pfx) já cadastrado — sem depender do Focus.
 *
 * Não assina nada aqui: apenas confirma a disponibilidade do certificado
 * e devolve os motivos de bloqueio (quando houver) para a UI.
 */
export async function verificarProntidaoEmissaoDireta(
  emitenteId: string,
): Promise<ProntidaoEmissaoDireta> {
  const motivos: string[] = [];
  let certificadoConfigurado = false;
  let certificadoStatus: string | null = null;
  let certificadoValidade: string | null = null;
  let provedor: ProvedorTransmissao = "sefaz_direto_a1";

  try {
    const { data: emitente } = await supabase
      .from("configuracoes_fiscais")
      .select("id, provedor_transmissao, certificado_configurado, certificado_status, certificado_validade")
      .eq("id", emitenteId)
      .maybeSingle();

    if (!emitente) {
      motivos.push("Emitente não encontrado.");
    } else {
      provedor = normalizarProvedor((emitente as any).provedor_transmissao);
      certificadoConfigurado = Boolean((emitente as any).certificado_configurado);
      certificadoStatus = ((emitente as any).certificado_status as string | null) ?? null;
      certificadoValidade = ((emitente as any).certificado_validade as string | null) ?? null;
    }

    // O certificado pode ter sido enviado pelo fluxo do emitente (flag
    // certificado_configurado) sem uma linha espelho em certificados_fiscais.
    // A tabela é consultada para enriquecer status/validade quando existir.
    const { data: certs } = await supabase
      .from("certificados_fiscais")
      .select("id, nome_arquivo, tipo, status, validade")
      .eq("emitente_id", emitenteId)
      .eq("tipo", "A1")
      .order("created_at", { ascending: false })
      .limit(1);

    const cert = certs && certs.length > 0 ? (certs[0] as any) : null;
    if (cert) {
      certificadoConfigurado = true;
      certificadoStatus = cert.status ?? certificadoStatus;
      certificadoValidade = cert.validade ?? certificadoValidade;
    }

    if (!certificadoConfigurado) {
      motivos.push("Nenhum certificado A1 (.pfx) enviado para este emitente.");
    } else if (certificadoValidade) {
      const venc = new Date(certificadoValidade);
      if (!Number.isNaN(venc.getTime()) && venc.getTime() < Date.now()) {
        motivos.push("Certificado A1 vencido.");
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[EmissaoDireta] Erro ao verificar prontidão:", msg);
    motivos.push("Falha ao consultar o certificado do emitente.");
  }

  return {
    pronto: motivos.length === 0,
    provedor,
    certificadoConfigurado,
    certificadoStatus,
    certificadoValidade,
    motivos,
  };
}

export interface DocumentoDiretoSefaz {
  tipo: "cte" | "mdfe";
  emitenteId: string;
  chaveOuReferencia?: string | null;
  xmlAssinado?: string | null;
  protocolo?: string | null;
}

/**
 * Prepara o plano de transmissão direta à SEFAZ para CT-e/MDF-e.
 *
 * O XML é montado pelo serviço fiscal (gerarRascunhoCte etc.) e a assinatura
 * com o certificado A1 acontece no backend seguro (Edge Function). Esta função
 * devolve o plano/resumo para a UI e confirma a prontidão do certificado,
 * mantendo o fluxo independente do Focus NFe.
 */
export async function prepararEmissaoDireta(
  doc: DocumentoDiretoSefaz,
): Promise<{ ok: boolean; prontidao: ProntidaoEmissaoDireta; plano: Record<string, unknown> }> {
  const prontidao = await verificarProntidaoEmissaoDireta(doc.emitenteId);
  return {
    ok: prontidao.pronto,
    prontidao,
    plano: {
      tipo: doc.tipo,
      provedor: "sefaz_direto_a1",
      assinatura: "certificado_a1_pkcs12",
      transporte: doc.tipo === "cte" ? "SOAP SEFAZ CT-e" : "SOAP SEFAZ MDF-e",
      chaveOuReferencia: doc.chaveOuReferencia || null,
      requerCertificadoA1: true,
    },
  };
}
