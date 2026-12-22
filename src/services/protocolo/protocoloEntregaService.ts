import { supabase } from "@/lib/supabase";
import {
  buscarComprovanteOS,
  type ComprovanteOSResumo,
} from "@/services/comprovantes/comprovantesService";
import {
  listarEnviosProtocoloOS,
  registrarEnvioProtocolo,
  type EnvioProtocoloRegistro,
} from "@/services/comprovantes/evidenciasManuaisService";
import {
  decidirAcaoProtocoloPosFinalizacao,
  interpretarRespostaEnvioWhatsApp,
  montarResumoPontosTexto,
  normalizarModoProtocolo,
  numeroSeguroProtocolo,
  renderizarMensagemProtocolo,
  resolverTelefoneProtocolo,
  telefoneWhatsAppValido,
  type ModoProtocoloWhatsapp,
  type RespostaEnvioWhatsApp,
} from "@/lib/protocoloWhatsapp";
import {
  gerarProtocoloEntregaPdfBlob,
  type ProtocoloEntregaInput,
  type PontoProtocoloEntrega,
} from "@/lib/pdf/protocoloClientePdf";
import { formatarDataBR } from "@/lib/formatDates";

const BUCKET_PROTOCOLOS = "comprovantes-entrega";

export interface ConfigProtocoloCliente {
  clienteId: string | null;
  modo: ModoProtocoloWhatsapp;
  numero: string;
  exigirFoto: boolean;
  mensagem: string;
  whatsapp: string;
  telefone: string;
}

const CONFIG_PADRAO: ConfigProtocoloCliente = {
  clienteId: null,
  modo: "manual",
  numero: "",
  exigirFoto: true,
  mensagem: "",
  whatsapp: "",
  telefone: "",
};

export async function buscarConfigProtocoloCliente(
  clienteId?: string | null,
): Promise<ConfigProtocoloCliente> {
  if (!clienteId) return { ...CONFIG_PADRAO };
  try {
    const { data, error } = await supabase
      .from("clientes")
      .select(
        "id, whatsapp, telefone, protocolo_whatsapp_modo, protocolo_whatsapp_numero, protocolo_whatsapp_exigir_foto, protocolo_whatsapp_mensagem",
      )
      .eq("id", clienteId)
      .maybeSingle();
    if (error) {
      // Fallback quando a migration ainda não foi aplicada (colunas inexistentes).
      const { data: basico } = await supabase
        .from("clientes")
        .select("id, whatsapp, telefone")
        .eq("id", clienteId)
        .maybeSingle();
      if (!basico) return { ...CONFIG_PADRAO };
      const b = basico as Record<string, unknown>;
      return {
        ...CONFIG_PADRAO,
        clienteId: String(b.id || clienteId),
        whatsapp: String(b.whatsapp || ""),
        telefone: String(b.telefone || ""),
      };
    }
    if (!data) return { ...CONFIG_PADRAO };
    const row = data as Record<string, unknown>;
    return {
      clienteId: String(row.id || clienteId),
      modo: normalizarModoProtocolo(row.protocolo_whatsapp_modo),
      numero: String(row.protocolo_whatsapp_numero || ""),
      exigirFoto: row.protocolo_whatsapp_exigir_foto !== false,
      mensagem: String(row.protocolo_whatsapp_mensagem || ""),
      whatsapp: String(row.whatsapp || ""),
      telefone: String(row.telefone || ""),
    };
  } catch (e) {
    console.warn("[protocoloEntrega] Falha ao carregar configuração do cliente:", e);
    return { ...CONFIG_PADRAO };
  }
}

export function montarInputProtocolo(resumo: ComprovanteOSResumo): ProtocoloEntregaInput {
  const pontos: PontoProtocoloEntrega[] = resumo.pontos.map((p) => ({
    sequencia: p.sequencia,
    tipo: p.tipo,
    rotulo: p.rotulo,
    enderecoCompleto: p.enderecoCompleto,
    destinatario: p.destinatario || p.nomeLocal || null,
    nomeLocal: p.nomeLocal,
    recebedor: p.recebedor,
    documentoRecebedor: p.documentoRecebedor,
    parentesco: p.parentesco,
    dataHora: p.dataHora,
    dataHoraEntrega: p.dataHoraEntrega,
    statusConcluido: p.statusConcluido,
    statusLabel: p.statusLabel,
    evidencia: (p.evidencia || []).map((ev) => ({
      url: ev.url,
      label: ev.label,
      legenda: ev.legenda || ev.label,
    })),
  }));
  return {
    numero: resumo.numero,
    cliente: resumo.cliente,
    prestador: resumo.prestadorNome,
    placa: resumo.placa,
    veiculoTipo: resumo.veiculoTipo,
    tipoServico: resumo.tipoServico || null,
    status: resumo.status,
    dataEmissao: new Date().toISOString(),
    pontos,
  };
}

export function contarFotosResumo(resumo: ComprovanteOSResumo | null | undefined): number {
  if (!resumo) return 0;
  return resumo.pontos.reduce((acc, p) => acc + (p.evidencia?.length || 0), 0);
}

export function montarMensagemProtocolo(
  resumo: ComprovanteOSResumo,
  config: Pick<ConfigProtocoloCliente, "mensagem">,
  override?: string | null,
): string {
  const template = override && override.trim() ? override : config.mensagem;
  const pontosTexto = montarResumoPontosTexto(
    resumo.pontos.map((p) => ({
      sequencia: p.sequencia,
      rotulo: p.rotulo,
      tipo: p.tipo,
      statusConcluido: p.statusConcluido,
      statusLabel: p.statusLabel,
      recebedor: p.recebedor,
      enderecoCompleto: p.enderecoCompleto,
    })),
  );
  return renderizarMensagemProtocolo(template, {
    cliente: resumo.cliente,
    os: resumo.numero,
    data: formatarDataBR(new Date().toISOString()),
    pontos: pontosTexto,
  });
}

function blobParaBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const resultado = String(reader.result || "");
      const idx = resultado.indexOf("base64,");
      resolve(idx >= 0 ? resultado.slice(idx + 7) : resultado);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function uploadProtocoloPdfStorage(
  osId: string,
  filename: string,
  blob: Blob,
): Promise<string | null> {
  try {
    const path = `protocolos/${osId}/${Date.now()}-${numeroSeguroProtocolo(filename)}`;
    const { error } = await supabase.storage
      .from(BUCKET_PROTOCOLOS)
      .upload(path, blob, {
        upsert: false,
        contentType: "application/pdf",
        cacheControl: "3600",
      });
    if (error) {
      console.warn("[protocoloEntrega] Falha ao salvar PDF no Storage:", error.message);
      return null;
    }
    const { data } = supabase.storage.from(BUCKET_PROTOCOLOS).getPublicUrl(path);
    return data?.publicUrl || null;
  } catch (e) {
    console.warn("[protocoloEntrega] Exceção ao salvar PDF no Storage:", e);
    return null;
  }
}

export interface ResultadoEnvioProtocolo {
  ok: boolean;
  status: "enviado" | "erro";
  motivo?: string;
  protocoloUrl?: string | null;
  filename?: string;
  totalFotos: number;
  messageId?: string | null;
  instancia?: string | null;
  statusHttp?: number | null;
  detalhe?: string | null;
}

export interface ErroEdgeEstruturado {
  motivo: string;
  instancia: string | null;
  statusHttp: number | null;
  detalhe: string | null;
}

function textoErro(valor: unknown): string {
  return valor == null ? "" : String(valor).trim();
}

/**
 * Extrai a resposta real da Edge Function em erros HTTP (FunctionsHttpError).
 * O supabase.functions.invoke só expõe `error.message` genérico; o corpo JSON
 * da Edge (motivo/instancia/status_http/detalhe) fica em `error.context`.
 */
export async function extrairErroEdge(error: unknown): Promise<ErroEdgeEstruturado> {
  const erro = (error || {}) as {
    message?: unknown;
    status?: unknown;
    context?: Response | null;
  };
  const ctx = erro.context || null;
  let corpo: Record<string, unknown> = {};
  let textoBruto = "";
  if (ctx) {
    try {
      const cloneJson = ctx.clone();
      const parsed = await cloneJson.json();
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        corpo = parsed as Record<string, unknown>;
      }
    } catch {
      try {
        textoBruto = await ctx.clone().text();
      } catch {
        textoBruto = "";
      }
    }
  }
  const statusDoErro = typeof erro.status === "number" && Number.isFinite(erro.status)
    ? erro.status
    : null;
  const statusDoCorpo = Number(corpo.status_http);
  const statusHttp = statusDoErro ?? (Number.isFinite(statusDoCorpo) && statusDoCorpo > 0 ? statusDoCorpo : ctx?.status ?? null);
  const motivo =
    textoErro(corpo.motivo) ||
    textoErro(corpo.erro) ||
    textoErro(corpo.message) ||
    textoErro(textoBruto) ||
    textoErro(erro.message) ||
    "Falha no envio do protocolo.";
  return {
    motivo,
    instancia: textoErro(corpo.instancia) || null,
    statusHttp,
    detalhe: textoErro(corpo.detalhe) || textoErro(textoBruto) || null,
  };
}

export interface EnviarProtocoloInput {
  osId: string;
  numeroOs?: string | null;
  clienteId?: string | null;
  telefoneDestino?: string | null;
  modo: "manual" | "automatico";
  operadorNome?: string | null;
  operadorId?: string | null;
  mensagemOverride?: string | null;
  config?: ConfigProtocoloCliente;
  resumo?: ComprovanteOSResumo;
  onEtapa?: (etapa: "gerando_pdf" | "enviando") => void;
}

/**
 * Gera o PDF, salva no Storage (quando possível), envia pela Edge
 * `whatsapp-protocolo` e registra o log da tentativa.
 * NUNCA marca como "enviado" sem confirmação ok=true/status="enviado" da Edge.
 */
export async function enviarProtocoloWhatsApp(
  input: EnviarProtocoloInput,
): Promise<ResultadoEnvioProtocolo> {
  let totalFotos = 0;
  let protocoloUrl: string | null = null;
  let filename = `Protocolo_Entrega_${numeroSeguroProtocolo(input.numeroOs || input.osId)}.pdf`;
  let numeroDestino = "";
  try {
    const resumo = input.resumo || (await buscarComprovanteOS(input.osId, input.numeroOs));
    if (!resumo) {
      return { ok: false, status: "erro", motivo: "Não foi possível montar o resumo da OS.", totalFotos: 0 };
    }
    totalFotos = contarFotosResumo(resumo);
    const config =
      input.config ||
      (await buscarConfigProtocoloCliente(input.clienteId || resumo.clienteId || null));
    numeroDestino = input.telefoneDestino
      ? resolverTelefoneProtocolo({ protocoloWhatsappNumero: input.telefoneDestino })
      : resolverTelefoneProtocolo({
          protocoloWhatsappNumero: config.numero,
          whatsapp: config.whatsapp,
          telefone: config.telefone,
        });

    if (!telefoneWhatsAppValido(numeroDestino)) {
      const motivo = "Telefone de WhatsApp inválido ou ausente.";
      await registrarEnvioProtocolo({
        osId: input.osId,
        numeroDestino: numeroDestino || null,
        modo: input.modo,
        status: "erro",
        motivo,
        enviadoPor: input.operadorNome || null,
        enviadoPorId: input.operadorId || null,
        protocoloUrl: null,
        metadata: { etapa: "validacao_telefone", total_fotos: totalFotos },
      });
      return { ok: false, status: "erro", motivo, totalFotos, filename };
    }

    const pdfInput = montarInputProtocolo(resumo);
    input.onEtapa?.("gerando_pdf");
    const { blob, filename: nomePdf } = await gerarProtocoloEntregaPdfBlob(pdfInput);
    filename = nomePdf;

    // Cópia no Storage em paralelo/background: NUNCA bloqueia o disparo da Edge.
    // Só será gravada como protocolo_url se o upload concluir com sucesso.
    const uploadPromise = uploadProtocoloPdfStorage(input.osId, filename, blob).catch(() => null);
    const pdfBase64 = await blobParaBase64(blob);

    const mensagem = montarMensagemProtocolo(resumo, config, input.mensagemOverride);
    const body: Record<string, unknown> = {
      os_id: input.osId,
      telefone: numeroDestino,
      mensagem,
      filename,
      pdf_base64: pdfBase64,
    };

    input.onEtapa?.("enviando");
    let resposta: RespostaEnvioWhatsApp | null = null;
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-protocolo", { body });
      if (error) {
        const info = await extrairErroEdge(error);
        resposta = {
          ok: false,
          status: "falhou",
          motivo: info.motivo,
          erro: info.motivo,
          instancia: info.instancia,
          status_http: info.statusHttp,
          detalhe: info.detalhe,
        };
      } else {
        resposta = (data || {}) as RespostaEnvioWhatsApp;
      }
    } catch (err) {
      const info = await extrairErroEdge(err);
      resposta = {
        ok: false,
        status: "falhou",
        motivo: info.motivo,
        erro: info.motivo,
        instancia: info.instancia,
        status_http: info.statusHttp,
        detalhe: info.detalhe,
      };
    }

    const interpretado = interpretarRespostaEnvioWhatsApp(resposta);
    const instancia = resposta?.instancia ?? null;
    const statusHttp = resposta?.status_http ?? null;
    const detalhe = resposta?.detalhe ?? null;
    // URL só é registrada se o upload em paralelo concluiu com sucesso.
    protocoloUrl = await uploadPromise;
    await registrarEnvioProtocolo({
      osId: input.osId,
      numeroDestino,
      modo: input.modo,
      status: interpretado.status,
      motivo: interpretado.status === "erro" ? interpretado.motivo || "Falha no envio do protocolo." : null,
      enviadoPor: input.operadorNome || null,
      enviadoPorId: input.operadorId || null,
      protocoloUrl,
      metadata: {
        filename,
        total_fotos: totalFotos,
        message_id: interpretado.messageId || null,
        instancia,
        status_http: statusHttp,
        detalhe,
      },
    });

    return {
      ok: interpretado.status === "enviado",
      status: interpretado.status,
      motivo: interpretado.motivo,
      protocoloUrl,
      filename,
      totalFotos,
      messageId: interpretado.messageId || null,
      instancia,
      statusHttp,
      detalhe,
    };
  } catch (e) {
    const motivo = e instanceof Error ? e.message : "Falha no envio do protocolo.";
    try {
      await registrarEnvioProtocolo({
        osId: input.osId,
        numeroDestino: numeroDestino || null,
        modo: input.modo,
        status: "erro",
        motivo,
        enviadoPor: input.operadorNome || null,
        enviadoPorId: input.operadorId || null,
        protocoloUrl,
        metadata: { filename, total_fotos: totalFotos },
      });
    } catch {
      // best-effort
    }
    return { ok: false, status: "erro", motivo, protocoloUrl, filename, totalFotos };
  }
}

export interface ResultadoProtocoloPosFinalizacao {
  acao:
    | "desativado"
    | "oferecer_manual"
    | "enviado"
    | "erro"
    | "nao_enviar_sem_foto";
  motivo?: string;
  totalFotos: number;
  telefone?: string;
  protocoloUrl?: string | null;
  numeroOs?: string | null;
  clienteNome?: string;
}

/**
 * Executado após finalizar a OS. Nunca lança exceção e nunca bloqueia a
 * finalização — apenas decide/envia/loga conforme a configuração do cliente.
 */
export async function processarProtocoloAposFinalizacao(input: {
  osId: string;
  numeroOs?: string | null;
  clienteId?: string | null;
  operadorNome?: string | null;
  operadorId?: string | null;
}): Promise<ResultadoProtocoloPosFinalizacao> {
  try {
    const resumo = await buscarComprovanteOS(input.osId, input.numeroOs);
    if (!resumo) {
      return { acao: "erro", motivo: "Não foi possível carregar os comprovantes da OS.", totalFotos: 0 };
    }
    const totalFotos = contarFotosResumo(resumo);
    const config = await buscarConfigProtocoloCliente(input.clienteId || resumo.clienteId || null);
    const telefone = resolverTelefoneProtocolo({
      protocoloWhatsappNumero: config.numero,
      whatsapp: config.whatsapp,
      telefone: config.telefone,
    });
    const decisao = decidirAcaoProtocoloPosFinalizacao({
      modo: config.modo,
      telefone,
      temFoto: totalFotos > 0,
      exigirFoto: config.exigirFoto,
    });

    if (decisao === "desativado") {
      return { acao: "desativado", totalFotos, numeroOs: resumo.numero, clienteNome: resumo.cliente };
    }
    if (decisao === "oferecer_manual") {
      return {
        acao: "oferecer_manual",
        totalFotos,
        telefone,
        numeroOs: resumo.numero,
        clienteNome: resumo.cliente,
      };
    }
    if (decisao === "nao_enviar_sem_foto") {
      return {
        acao: "nao_enviar_sem_foto",
        motivo: "Cliente exige ao menos 1 foto para o envio automático do protocolo.",
        totalFotos,
        telefone,
        numeroOs: resumo.numero,
        clienteNome: resumo.cliente,
      };
    }
    if (decisao === "erro_telefone") {
      const motivo = "Telefone de WhatsApp inválido ou ausente para o envio automático.";
      await registrarEnvioProtocolo({
        osId: input.osId,
        numeroDestino: telefone || null,
        modo: "automatico",
        status: "erro",
        motivo,
        enviadoPor: input.operadorNome || null,
        enviadoPorId: input.operadorId || null,
        protocoloUrl: null,
        metadata: { etapa: "validacao_telefone", total_fotos: totalFotos },
      });
      return {
        acao: "erro",
        motivo,
        totalFotos,
        telefone,
        numeroOs: resumo.numero,
        clienteNome: resumo.cliente,
      };
    }

    const envio = await enviarProtocoloWhatsApp({
      osId: input.osId,
      numeroOs: resumo.numero,
      clienteId: config.clienteId,
      telefoneDestino: telefone,
      modo: "automatico",
      operadorNome: input.operadorNome,
      operadorId: input.operadorId,
      config,
      resumo,
    });
    if (envio.ok) {
      return {
        acao: "enviado",
        totalFotos,
        telefone,
        protocoloUrl: envio.protocoloUrl,
        numeroOs: resumo.numero,
        clienteNome: resumo.cliente,
      };
    }
    return {
      acao: "erro",
      motivo: envio.motivo || "Falha no envio automático do protocolo.",
      totalFotos,
      telefone,
      protocoloUrl: envio.protocoloUrl,
      numeroOs: resumo.numero,
      clienteNome: resumo.cliente,
    };
  } catch (e) {
    return {
      acao: "erro",
      motivo: e instanceof Error ? e.message : "Falha ao processar o protocolo após finalizar a OS.",
      totalFotos: 0,
    };
  }
}

export interface ContextoProtocoloOS {
  resumo: ComprovanteOSResumo;
  config: ConfigProtocoloCliente;
  telefone: string;
  totalFotos: number;
  envios: EnvioProtocoloRegistro[];
  ultimoEnvio: EnvioProtocoloRegistro | null;
}

export async function carregarContextoProtocoloOS(
  osId: string,
  numeroOs?: string | null,
  clienteId?: string | null,
): Promise<ContextoProtocoloOS | null> {
  const resumo = await buscarComprovanteOS(osId, numeroOs);
  if (!resumo) return null;
  const [config, envios] = await Promise.all([
    buscarConfigProtocoloCliente(clienteId || resumo.clienteId || null),
    listarEnviosProtocoloOS(osId),
  ]);
  const telefone = resolverTelefoneProtocolo({
    protocoloWhatsappNumero: config.numero,
    whatsapp: config.whatsapp,
    telefone: config.telefone,
  });
  return {
    resumo,
    config,
    telefone,
    totalFotos: contarFotosResumo(resumo),
    envios,
    ultimoEnvio: envios[0] || null,
  };
}
