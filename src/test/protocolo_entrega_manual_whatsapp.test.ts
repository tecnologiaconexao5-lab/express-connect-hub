// ============================================================
// PROTOCOLO DE ENTREGA DE MERCADORIAS + EVIDÊNCIAS MANUAIS + WHATSAPP
// Evidências manuais por ponto, dois PDFs (antigo mantido + novo Protocolo),
// configuração no cliente, envio manual/automático e log/anti-duplicação.
// ============================================================
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MENSAGEM_PROTOCOLO_PADRAO,
  decidirAcaoProtocoloPosFinalizacao,
  interpretarRespostaEnvioWhatsApp,
  montarResumoPontosTexto,
  normalizarTelefoneWhatsApp,
  renderizarMensagemProtocolo,
  resolverStatusProtocolo,
  resolverTelefoneProtocolo,
  telefoneWhatsAppValido,
  validarNumeroProtocoloDigitado,
} from "@/lib/protocoloWhatsapp";
import { fromClienteRow, toClienteInsert, toClienteUpdate } from "@/lib/dbMappers";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const exists = (rel: string) => fs.existsSync(path.resolve(process.cwd(), rel));

const MODAL = readSrc("src/components/comprovantes/EntregasComprovantes.tsx");
const ANEXAR = readSrc("src/components/comprovantes/AnexarEvidenciaManualDialog.tsx");
const ENVIO_DIALOG = readSrc("src/components/comprovantes/EnvioProtocoloWhatsAppDialog.tsx");
const EVIDENCIAS_SVC = readSrc("src/services/comprovantes/evidenciasManuaisService.ts");
const COMPROVANTES_SVC = readSrc("src/services/comprovantes/comprovantesService.ts");
const PROTOCOLO_SVC = readSrc("src/services/protocolo/protocoloEntregaService.ts");
const PDF_ANTIGO = readSrc("src/lib/pdf/comprovanteOSFicha.ts");
const PDF_NOVO = readSrc("src/lib/pdf/protocoloClientePdf.ts");
const CLIENTE_DETALHE = readSrc("src/components/clientes/ClienteDetalhe.tsx");
const CLIENTE_TYPES = readSrc("src/components/clientes/types.ts");
const DB_MAPPERS = readSrc("src/lib/dbMappers.ts");
const FINALIZAR_DIALOG = readSrc("src/components/operacao/FinalizarOSDialog.tsx");
const OS_FORM = readSrc("src/components/operacao/OrdemServicoForm.tsx");
const OS_LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const EDGE = readSrc("supabase/functions/whatsapp-protocolo/index.ts");
const CONFIG_TOML = readSrc("supabase/config.toml");
const MIGRATION_PATH = "supabase/migrations/20261219000001_protocolo_entrega_evidencias_whatsapp.sql";
const MIGRATION = readSrc(MIGRATION_PATH);

describe("1) Upload manual + exportação por ponto (modal OS & Comprovantes)", () => {
  it("serviço de evidências manuais usa o bucket correto, compressão e upsert por ponto", () => {
    expect(EVIDENCIAS_SVC).toContain('BUCKET_EVIDENCIAS_MANUAIS = "comprovantes-entrega"');
    expect(EVIDENCIAS_SVC).toContain("LIMITE_COMPRESSAO_BYTES = 2 * 1024 * 1024");
    expect(EVIDENCIAS_SVC).toContain("comprimirImagemSeNecessario");
    expect(EVIDENCIAS_SVC).toContain("canvas.toBlob");
    expect(EVIDENCIAS_SVC).toContain("ponto-${String(sequencia).padStart(2, \"0\")}");
    expect(EVIDENCIAS_SVC).toContain("getPublicUrl");
    expect(EVIDENCIAS_SVC).toContain('upsert(payload, { onConflict: "os_id,sequencia" })');
    expect(EVIDENCIAS_SVC).toContain("origem: \"manual_tms\"");
    expect(EVIDENCIAS_SVC).toContain("removerArquivoFotoManual");
    expect(EVIDENCIAS_SVC).toContain("baixarArquivoDeUrl");
    expect(EVIDENCIAS_SVC).toContain("image/jpeg");
    expect(EVIDENCIAS_SVC).toContain("image/webp");
  });

  it("diálogo manual captura campos, chips de legenda e conclusão manual", () => {
    expect(ANEXAR).toContain("Anexar fotos / baixa manual");
    expect(ANEXAR).toContain("Destinatário");
    expect(ANEXAR).toContain("Recebedor / Portaria");
    expect(ANEXAR).toContain("Documento (RG/CPF)");
    expect(ANEXAR).toContain("Parentesco / Função");
    expect(ANEXAR).toContain("Data/Hora da baixa");
    expect(ANEXAR).toContain("Marcar ponto como concluído manualmente");
    expect(ANEXAR).toContain("LEGENDAS_RAPIDAS_PROTOCOLO");
    expect(ANEXAR).toContain("validarArquivoImagem");
    expect(ANEXAR).toContain("uploadFotoManualOS");
    expect(ANEXAR).toContain("salvarEvidenciaManualPonto");
    expect(ANEXAR).toContain("removerArquivoFotoManual");
    expect(ANEXAR).toContain("multiple");
  });

  it("modal mantém App + manual sem duplicar, permite excluir/baixar/exportar fotos", () => {
    expect(MODAL).toContain("Anexar fotos / baixa manual");
    expect(MODAL).toContain("Exportar fotos do ponto");
    expect(MODAL).toContain("Exportar fotos da OS");
    expect(MODAL).toContain("handleExcluirFotoManual");
    expect(MODAL).toContain("baixarArquivoDeUrl");
    expect(MODAL).toContain("<img");
    expect(MODAL).toContain("listarEvidenciasManuaisOS");
    expect(MODAL).toContain("AnexarEvidenciaManualDialog");
    expect(MODAL).toContain("EnvioProtocoloWhatsAppDialog");
  });

  it("comprovantesService mescla evidências manuais preservando o POD do App", () => {
    expect(COMPROVANTES_SVC).toContain("listarEvidenciasManuaisOS");
    expect(COMPROVANTES_SVC).toContain("manual.concluido");
    expect(COMPROVANTES_SVC).toContain("origem: \"manual\"");
    expect(COMPROVANTES_SVC).toContain("if (ponto.evidencia.some((ev) => ev.url === foto.url)) return;");
    expect(COMPROVANTES_SVC).toContain("ponto.evidencia.push({");
    expect(COMPROVANTES_SVC).toContain('statusLabel = "Concluída (Manual)"');
    // Preserva contrato de evidências do App (testes de regressão).
    expect(COMPROVANTES_SVC).toContain("resolverMidiaPod(rawChegada)");
    expect(COMPROVANTES_SVC).toContain("foto_chegada_url: raw.foto_chegada_url || null");
    expect(MODAL).toContain('label: "Foto da coleta"');
    expect(MODAL).toContain('label: "Foto de chegada"');
  });

  it("migration cria tabela/RLS/unique de evidências manuais", () => {
    expect(MIGRATION).toContain("CREATE TABLE IF NOT EXISTS public.os_evidencias_manuais");
    expect(MIGRATION).toContain("UNIQUE (os_id, sequencia)");
    expect(MIGRATION).toContain("f_app_is_staff()");
    expect(MIGRATION).toContain("origem text NOT NULL DEFAULT 'manual_tms'");
    expect(MIGRATION).toContain("fotos jsonb NOT NULL DEFAULT '[]'::jsonb");
    expect(MIGRATION).toContain('comprovantes_delete_staff');
  });
});

describe("2) PDF antigo 'COMPROVANTES DA ORDEM DE SERVIÇO' permanece intacto", () => {
  it("gerador antigo e botão Baixar PDF Oficial continuam presentes", () => {
    expect(PDF_ANTIGO).toContain("COMPROVANTES DA ORDEM DE SERVIÇO");
    expect(PDF_ANTIGO).toContain("export async function gerarFichaComprovanteOS");
    expect(MODAL).toContain("gerarFichaComprovanteOS");
    expect(MODAL).toContain("Baixar PDF Oficial");
    expect(MODAL).toContain("Comprovante_${resumo.numero || numeroOs || \"OS\"}.pdf");
  });
});

describe("3) Novo PDF 'PROTOCOLO DE ENTREGA DE MERCADORIAS'", () => {
  it("usa logo oficial colorido, título, metadata box e seções em português", () => {
    expect(PDF_NOVO).toContain("/logos/logo-conexao-colorido.png");
    expect(PDF_NOVO).toContain("PROTOCOLO DE ENTREGA DE MERCADORIAS");
    expect(PDF_NOVO).toContain("Nº PROTOCOLO:");
    expect(PDF_NOVO).toContain("DATA:");
    expect(PDF_NOVO).toContain("EMISSÃO:");
    expect(PDF_NOVO).toContain("Conexão Express");
    expect(PDF_NOVO).toContain("INFORMAÇÕES GERAIS");
    expect(PDF_NOVO).toContain('"Cliente"');
    expect(PDF_NOVO).toContain('"Status"');
    expect(PDF_NOVO).toContain('"Tipo de Serviço"');
    expect(PDF_NOVO).toContain("Nº OS / Veículo");
    expect(PDF_NOVO).toContain("COMPROVAÇÃO DE ENTREGA POR PONTO");
    expect(PDF_NOVO).toContain("`PONTO ${ponto.sequencia}:");
    expect(PDF_NOVO).toContain('"Destinatário"');
    expect(PDF_NOVO).toContain("Entregue para / Portaria");
    expect(PDF_NOVO).toContain("Documento (RG/CPF)");
    expect(PDF_NOVO).toContain("Parentesco / Função");
    expect(PDF_NOVO).toContain("Data/Hora da baixa");
  });

  it("proíbe texto em inglês e logos genéricos", () => {
    expect(PDF_NOVO).not.toContain("With Fotos Evidence");
    expect(PDF_NOVO).not.toContain("CONEXÃO LOGÍSTICA");
    expect(PDF_NOVO).not.toContain("CONEXÃO LOGISTICA");
    expect(PDF_MODAL_HAS_NO_ENGLISH()).toBe(true);
  });

  it("grade de fotos em 2 colunas, legenda e fallback de imagem", () => {
    expect(PDF_NOVO).toContain("const colFotoW = (CONTENT_W - 4) / 2");
    expect(PDF_NOVO).toContain("Foto ${fotoGlobal}: ${foto.legenda}");
    expect(PDF_NOVO).toContain("Imagem não disponível");
    expect(PDF_NOVO).toContain("Sem fotos anexadas para este ponto.");
    expect(PDF_NOVO).toContain("PONTO ${ponto.sequencia} (CONTINUAÇÃO)");
  });

  it("rodapé oficial, paginação e nome do arquivo", () => {
    expect(PDF_NOVO).toContain("RESPONSÁVEL PELA ENTREGA");
    expect(PDF_NOVO).toContain("DATA/HORA DE CONCLUSÃO");
    expect(PDF_NOVO).toContain(
      "CONEXÃO EXPRESS - Protocolo de Entrega Oficial para o Cliente - Comprovação Fotográfica",
    );
    expect(PDF_NOVO).toContain("doc.getNumberOfPages()");
    expect(PDF_NOVO).toContain("Página ${pagina} de ${totalPaginas}");
    expect(PDF_NOVO).toContain("Protocolo_Entrega_");
  });

  it("status do protocolo é derivado corretamente (0, parcial, completo)", () => {
    expect(resolverStatusProtocolo([
      { tipo: "entrega", statusConcluido: false },
      { tipo: "entrega", statusConcluido: false },
    ])).toBe("Em andamento");
    expect(resolverStatusProtocolo([
      { tipo: "entrega", statusConcluido: true },
      { tipo: "entrega", statusConcluido: false },
    ])).toBe("Entrega Parcial");
    expect(resolverStatusProtocolo([
      { tipo: "coleta", statusConcluido: true },
      { tipo: "entrega", statusConcluido: true },
    ])).toBe("Entregas Concluídas (Comprovadas)");
  });

  it("modal oferece Pré-visualizar, Baixar Protocolo Cliente e Enviar Protocolo WhatsApp", () => {
    expect(MODAL).toContain("Pré-visualizar");
    expect(MODAL).toContain("Baixar Protocolo Cliente");
    expect(MODAL).toContain("Enviar Protocolo WhatsApp");
    expect(MODAL).toContain("gerarProtocoloEntregaPdfBlob");
    expect(MODAL).toContain("gerarProtocoloEntregaCliente");
    expect(MODAL).toContain("<iframe");
  });
});

function PDF_MODAL_HAS_NO_ENGLISH(): boolean {
  return !/With Fotos Evidence/i.test(PDF_NOVO) && !/With Fotos Evidence/i.test(MODAL);
}

describe("4) Cadastro do cliente — Protocolo de Entrega (WhatsApp)", () => {
  it("migration adiciona modo padrão manual, número, toggle e mensagem + log de envios", () => {
    expect(MIGRATION).toContain("protocolo_whatsapp_modo text NOT NULL DEFAULT 'manual'");
    expect(MIGRATION).toContain("protocolo_whatsapp_numero text");
    expect(MIGRATION).toContain("protocolo_whatsapp_exigir_foto boolean NOT NULL DEFAULT true");
    expect(MIGRATION).toContain("protocolo_whatsapp_mensagem text");
    expect(MIGRATION).toContain("CHECK (protocolo_whatsapp_modo IN ('desativado', 'manual', 'automatico'))");
    expect(MIGRATION).toContain("CREATE TABLE IF NOT EXISTS public.os_protocolo_envios");
    expect(MIGRATION).toContain("CHECK (modo IN ('manual', 'automatico'))");
    expect(MIGRATION).toContain("CHECK (status IN ('enviado', 'erro'))");
    expect(MIGRATION).toContain("protocolo_url text");
  });

  it("types e dbMappers persistem e leem os campos (runtime)", () => {
    expect(CLIENTE_TYPES).toContain("protocoloWhatsappModo");
    expect(CLIENTE_TYPES).toContain("protocoloWhatsappNumero");
    expect(CLIENTE_TYPES).toContain("protocoloWhatsappExigirFoto");
    expect(CLIENTE_TYPES).toContain("protocoloWhatsappMensagem");
    expect(DB_MAPPERS).toContain("protocolo_whatsapp_modo");
    expect(DB_MAPPERS).toContain("protocolo_whatsapp_numero");
    expect(DB_MAPPERS).toContain("protocolo_whatsapp_exigir_foto");
    expect(DB_MAPPERS).toContain("protocolo_whatsapp_mensagem");

    const base = {
      razao_social: "Cliente Teste",
      cnpj: "11.222.333/0001-81",
      protocolo_whatsapp_modo: "automatico",
      protocolo_whatsapp_numero: "5511999998888",
      protocolo_whatsapp_exigir_foto: false,
      protocolo_whatsapp_mensagem: "Olá {{cliente}}",
    };
    const lido = fromClienteRow(base as never);
    expect(lido.protocoloWhatsappModo).toBe("automatico");
    expect(lido.protocoloWhatsappNumero).toBe("5511999998888");
    expect(lido.protocoloWhatsappExigirFoto).toBe(false);
    expect(lido.protocoloWhatsappMensagem).toBe("Olá {{cliente}}");

    const padrao = fromClienteRow({ razao_social: "Sem config" } as never);
    expect(padrao.protocoloWhatsappModo).toBe("manual");
    expect(padrao.protocoloWhatsappExigirFoto).toBe(true);

    const insert = toClienteInsert({
      razaoSocial: "Cliente",
      protocoloWhatsappModo: "automatico",
      protocoloWhatsappNumero: "5511999998888",
      protocoloWhatsappExigirFoto: false,
      protocoloWhatsappMensagem: "Msg",
    });
    expect(insert.protocolo_whatsapp_modo).toBe("automatico");
    expect(insert.protocolo_whatsapp_numero).toBe("5511999998888");
    expect(insert.protocolo_whatsapp_exigir_foto).toBe(false);
    expect(insert.protocolo_whatsapp_mensagem).toBe("Msg");

    const update = toClienteUpdate({
      protocoloWhatsappModo: "desativado",
      protocoloWhatsappExigirFoto: true,
    });
    expect(update.protocolo_whatsapp_modo).toBe("desativado");
    expect(update.protocolo_whatsapp_exigir_foto).toBe(true);
  });

  it("ClienteDetalhe exibe a seção com os 3 modos, número, toggle e variáveis", () => {
    expect(CLIENTE_DETALHE).toContain("Protocolo de Entrega (WhatsApp)");
    expect(CLIENTE_DETALHE).toContain("MODO_PROTOCOLO_OPCOES");
    expect(CLIENTE_DETALHE).toContain("protocoloWhatsappModo");
    expect(CLIENTE_DETALHE).toContain("protocoloWhatsappNumero");
    expect(CLIENTE_DETALHE).toContain("protocoloWhatsappExigirFoto");
    expect(CLIENTE_DETALHE).toContain("protocoloWhatsappMensagem");
    expect(CLIENTE_DETALHE).toContain("Exigir ao menos 1 foto para envio automático");
    expect(CLIENTE_DETALHE).toContain("{{cliente}}");
    expect(CLIENTE_DETALHE).toContain("{{pontos}}");
    expect(CLIENTE_DETALHE).toContain("validarNumeroProtocoloDigitado");
  });

  it("helpers validam número e renderizam mensagem com variáveis", () => {
    expect(normalizarTelefoneWhatsApp("(11) 99999-8888")).toBe("5511999998888");
    expect(telefoneWhatsAppValido("5511999998888")).toBe(true);
    expect(telefoneWhatsAppValido("1234")).toBe(false);
    expect(validarNumeroProtocoloDigitado("").valido).toBe(true);
    expect(validarNumeroProtocoloDigitado("11999998888").normalizado).toBe("5511999998888");
    expect(validarNumeroProtocoloDigitado("123").valido).toBe(false);
    expect(resolverTelefoneProtocolo({
      protocoloWhatsappNumero: "5511988887777",
      whatsapp: "5511911112222",
    })).toBe("5511988887777");
    expect(renderizarMensagemProtocolo("Oi {{cliente}}, OS {{os}} - {{data}}\n{{pontos}}", {
      cliente: "Maria",
      os: "OS-1",
      data: "19/12/2026",
      pontos: "Ponto 01",
    })).toBe("Oi Maria, OS OS-1 - 19/12/2026\nPonto 01");
    const padrao = renderizarMensagemProtocolo("", { cliente: "X" });
    expect(MENSAGEM_PROTOCOLO_PADRAO).toContain("{{cliente}}");
    expect(padrao).toContain("Olá, X!");
    expect(padrao).toContain("Protocolo com comprovação fotográfica.");
    expect(montarResumoPontosTexto([
      { sequencia: 1, rotulo: "Coleta", tipo: "coleta", statusConcluido: true, recebedor: null },
      { sequencia: 2, rotulo: "Entrega 1", tipo: "entrega", statusConcluido: true, recebedor: "Maria" },
    ])).toContain("🔹 Ponto 02 – Entrega 1: ✅ Concluída (Receb.: Maria)");
  });
});

describe("5) Finalizar OS — regras automático / manual / desativado / sem foto", () => {
  it("decisão pura respeita o modo e o toggle de foto", () => {
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "automatico",
      telefone: "5511999998888",
      temFoto: true,
      exigirFoto: true,
    })).toBe("enviar_automatico");
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "automatico",
      telefone: "5511999998888",
      temFoto: false,
      exigirFoto: true,
    })).toBe("nao_enviar_sem_foto");
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "automatico",
      telefone: "5511999998888",
      temFoto: false,
      exigirFoto: false,
    })).toBe("enviar_automatico");
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "manual",
      telefone: "5511999998888",
      temFoto: true,
      exigirFoto: true,
    })).toBe("oferecer_manual");
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "desativado",
      telefone: "5511999998888",
      temFoto: true,
      exigirFoto: true,
    })).toBe("desativado");
    expect(decidirAcaoProtocoloPosFinalizacao({
      modo: "automatico",
      telefone: "",
      temFoto: true,
      exigirFoto: true,
    })).toBe("erro_telefone");
  });

  it("serviço nunca bloqueia e FinalizarOSDialog orienta manual/reenvio", () => {
    expect(PROTOCOLO_SVC).toContain("processarProtocoloAposFinalizacao");
    expect(PROTOCOLO_SVC).toContain("decidirAcaoProtocoloPosFinalizacao");
    expect(PROTOCOLO_SVC).toContain('decisao === "nao_enviar_sem_foto"');
    expect(PROTOCOLO_SVC).toContain('modo: "automatico"');
    expect(PROTOCOLO_SVC).toContain("registrarEnvioProtocolo");
    expect(FINALIZAR_DIALOG).toContain("processarProtocoloAposFinalizacao");
    expect(FINALIZAR_DIALOG).toContain("Enviar Protocolo no WhatsApp agora");
    expect(FINALIZAR_DIALOG).toContain("Tentar reenviar");
    expect(FINALIZAR_DIALOG).toContain("try {");
    expect(FINALIZAR_DIALOG).toContain("} catch (e) {");
    expect(FINALIZAR_DIALOG).toContain("onFinalizado?.();");
    expect(OS_FORM).toContain("processarProtocoloAposFinalizacao");
    expect(OS_FORM).toContain("EnvioProtocoloWhatsAppDialog");
    expect(OS_LISTA).toContain("Enviar Protocolo WhatsApp");
  });

  it("cliente desativado/manual não disparam envio automático", () => {
    expect(PROTOCOLO_SVC).toContain('if (decisao === "desativado")');
    expect(PROTOCOLO_SVC).toContain('if (decisao === "oferecer_manual")');
    // O envio automático só ocorre depois dessa checagem (nenhum enviarProtocoloWhatsApp antes).
    const idxManual = PROTOCOLO_SVC.indexOf('if (decisao === "oferecer_manual")');
    const idxEnvioAuto = PROTOCOLO_SVC.indexOf("const envio = await enviarProtocoloWhatsApp({");
    expect(idxManual).toBeGreaterThan(-1);
    expect(idxEnvioAuto).toBeGreaterThan(idxManual);
  });
});

describe("6) Erro da API nunca marca como enviado e mantém Reenviar", () => {
  it("interpretação da resposta só confirma enviado com ok=true e status=enviado", () => {
    expect(interpretarRespostaEnvioWhatsApp({ ok: false, status: "falhou", motivo: "API fora" })).toEqual({
      status: "erro",
      motivo: "API fora",
    });
    expect(interpretarRespostaEnvioWhatsApp({ ok: true, status: "falhou" }).status).toBe("erro");
    expect(interpretarRespostaEnvioWhatsApp({ ok: false }).status).toBe("erro");
    expect(interpretarRespostaEnvioWhatsApp({ ok: true, status: "enviado", message_id: "m1" })).toEqual({
      status: "enviado",
      messageId: "m1",
    });
  });

  it("serviço registra status real (sem hardcode enviado) e Edge retorna falha em erro", () => {
    expect(PROTOCOLO_SVC).toContain("interpretarRespostaEnvioWhatsApp(resposta)");
    expect(PROTOCOLO_SVC).toContain("status: interpretado.status");
    expect(PROTOCOLO_SVC).toContain("ok: interpretado.status === \"enviado\"");
    expect(PROTOCOLO_SVC).toContain("protocoloUrl");
    expect(PROTOCOLO_SVC).toContain('invoke("whatsapp-protocolo"');
    expect(EDGE).toContain("if (!envio.ok)");
    expect(EDGE).toContain('ok: false,');
    expect(EDGE).toContain('status: "falhou"');
    expect(EDGE).toContain("/message/sendMedia/");
    expect(EDGE).toContain("JVBER");
    expect(EDGE).toContain('status: "enviado"');
    expect(EDGE).toContain("base64,");
    expect(EDGE).toContain('mediatype: "document"');
    expect(EDGE).toContain('mimetype: "application/pdf"');
    expect(EDGE).toContain("fileName: filename");
    expect(EDGE).toContain("tenant_usuarios");
    expect(EDGE).toContain("validarStaff");
    expect(EDGE).toContain("httpStatus: 401");
    expect(EDGE).toContain("httpStatus: 403");
    expect(EDGE).toContain("PAPEIS_NAO_STAFF");
    expect(CONFIG_TOML).toContain("[functions.whatsapp-protocolo]");
    expect(CONFIG_TOML).toContain("verify_jwt = true");
    expect(ENVIO_DIALOG).toContain("Falha no envio");
    expect(ENVIO_DIALOG).toContain("Reenviar");
    expect(ENVIO_DIALOG).toContain("Baixar PDF + abrir WhatsApp Web");
    expect(ENVIO_DIALOG).toContain("Enviar agora");
    expect(ENVIO_DIALOG).toContain("telefoneWhatsAppValido");
    expect(MODAL).toContain("Falha no envio — Reenviar");
    expect(MODAL).toContain("Protocolo enviado em");
  });

  it("migration e arquivos obrigatórios existem em disco (não aplicada)", () => {
    expect(exists(MIGRATION_PATH)).toBe(true);
    expect(exists("supabase/functions/whatsapp-protocolo/index.ts")).toBe(true);
    expect(exists("src/lib/pdf/protocoloClientePdf.ts")).toBe(true);
    expect(exists("src/components/comprovantes/AnexarEvidenciaManualDialog.tsx")).toBe(true);
    expect(exists("src/components/comprovantes/EnvioProtocoloWhatsAppDialog.tsx")).toBe(true);
    expect(MIGRATION).toContain("os_protocolo_envios");
    expect(MIGRATION).toContain("enviado_em");
    expect(MIGRATION).toContain("enviado_por");
    expect(MIGRATION).toContain("numero_destino");
  });
});
