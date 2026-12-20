// ============================================================
// PACOTE CIRÚRGICO — Protocolo WhatsApp (template/pontos/OS-),
// bucket PDF, exclusão de cliente e selo de homologação da Escala.
// ============================================================
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MENSAGEM_PROTOCOLO_PADRAO,
  montarResumoPontosTexto,
  numeroOSLimpo,
  renderizarMensagemProtocolo,
  rotuloNumeroOS,
} from "@/lib/protocoloWhatsapp";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const PROTOCOLO_LIB = readSrc("src/lib/protocoloWhatsapp.ts");
const MODAL = readSrc("src/components/comprovantes/EntregasComprovantes.tsx");
const OS_LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");
const PDF_PROTOCOLO = readSrc("src/lib/pdf/protocoloClientePdf.ts");
const PDF_FICHA = readSrc("src/lib/pdf/comprovanteOSFicha.ts");
const CLIENTES = readSrc("src/components/clientes/ClientesLista.tsx");
const CLIENTE_DETALHE = readSrc("src/components/clientes/ClienteDetalhe.tsx");
const PROTOCOLO_SVC = readSrc("src/services/protocolo/protocoloEntregaService.ts");
const ENVIO_DIALOG = readSrc("src/components/comprovantes/EnvioProtocoloWhatsAppDialog.tsx");
const ESCALA = readSrc("src/components/operacao/EscalaLista.tsx");
const MIGRATION = readSrc("supabase/migrations/20261220000000_comprovantes_entrega_pdf_mime.sql");

describe("1) Template oficial do Protocolo WhatsApp", () => {
  it("mensagem padrão global é exatamente a oficial", () => {
    expect(MENSAGEM_PROTOCOLO_PADRAO).toBe(
      [
        "📦 CONEXÃO EXPRESS | PROTOCOLO DE ENTREGA",
        "",
        "Olá, {{cliente}}! 😊",
        "",
        "Agradecemos pela preferência e pela confiança em nossos serviços!",
        "",
        "Segue o protocolo referente à operação {{os}}, com entrega programada para {{data}}.",
        "",
        "📋 ACOMPANHAMENTO DA OPERAÇÃO:",
        "",
        "{{pontos}}",
        "",
        "🤝 A Conexão Express agradece a oportunidade de atendê-los e permanece à disposição para qualquer necessidade.",
        "",
        "🚚 Conexão Express",
        "Agilidade, compromisso e confiança em cada entrega!",
      ].join("\n"),
    );
    expect(PROTOCOLO_LIB).toContain("📦 CONEXÃO EXPRESS | PROTOCOLO DE ENTREGA");
    expect(PROTOCOLO_LIB).not.toContain("Segue o *Protocolo de Entrega de Mercadorias* da OS {{os}}");
  });

  it("renderiza a mensagem oficial sem duplicar 'OS OS-'", () => {
    const msg = renderizarMensagemProtocolo("", {
      cliente: "Maria",
      os: "OS-202612-1214",
      data: "20/12/2026",
      pontos: "• Ponto 01 (Coleta): Concluída",
    });
    expect(msg).toContain("operação OS-202612-1214");
    expect(msg).not.toContain("OS OS-");
    expect(msg).toContain("Olá, Maria! 😊");
  });
});

describe("2) {{pontos}} no formato oficial por status (sem endereço)", () => {
  it("pendente, em andamento, concluída e ocorrência", () => {
    const texto = montarResumoPontosTexto([
      { sequencia: 1, rotulo: "Coleta", tipo: "coleta", statusConcluido: false, statusLabel: "Pendente" },
      { sequencia: 2, rotulo: "Entrega 1", tipo: "entrega", statusConcluido: false, statusLabel: "Em rota" },
      {
        sequencia: 3,
        rotulo: "Entrega 2",
        tipo: "entrega",
        statusConcluido: true,
        statusLabel: "Entregue",
        recebedor: "Maria",
        enderecoCompleto: "Rua A, 100 • Centro • São Paulo/SP",
      },
      { sequencia: 4, rotulo: "Entrega 3", tipo: "entrega", statusConcluido: false, statusLabel: "Não entregue" },
    ]);
    expect(texto).toContain("🔹 Ponto 01 – Coleta: ⏳ Pendente");
    expect(texto).toContain("🔹 Ponto 02 – Entrega 1: 🚚 Em andamento");
    expect(texto).toContain("🔹 Ponto 03 – Entrega 2: ✅ Concluída (Receb.: Maria)");
    expect(texto).toContain("🔹 Ponto 04 – Entrega 3: ⚠️ Ocorrência");
    expect(texto).not.toContain("Endereço:");
    expect(texto).not.toContain("Rua A, 100");
  });

  it("concluída sem recebedor não imprime (Receb.:)", () => {
    const texto = montarResumoPontosTexto([
      { sequencia: 1, rotulo: "Coleta", tipo: "coleta", statusConcluido: true, recebedor: null },
    ]);
    expect(texto).toBe("🔹 Ponto 01 – Coleta: ✅ Concluída");
  });
});

describe("3) Fim do 'OS OS-' duplicado na UI/PDF", () => {
  it("rotuloNumeroOS evita prefixo duplicado", () => {
    expect(rotuloNumeroOS("OS-202612-1214")).toBe("OS-202612-1214");
    expect(rotuloNumeroOS("os-202612-1214")).toBe("os-202612-1214");
    expect(rotuloNumeroOS("202612-1214")).toBe("OS 202612-1214");
    expect(rotuloNumeroOS(null)).toBe("OS");
    expect(numeroOSLimpo("OS-202612-1214")).toBe("202612-1214");
  });

  it("modal OS & Comprovantes, PDF e finalização usam o helper", () => {
    expect(OS_LISTA).toContain("{rotuloNumeroOS(osComprovantes?.numero)}");
    expect(MODAL).toContain("rotuloNumeroOS(numero)");
    expect(MODAL).toContain("rotuloNumeroOS(resumo.numero || numeroOs)");
    expect(PDF_PROTOCOLO).toContain("rotuloNumeroOS(input.numero)");
    expect(PDF_FICHA).toContain("rotuloNumeroOS(numero)");
  });
});

describe("4) Bucket comprovantes-entrega aceita application/pdf", () => {
  it("migration atualiza allowed_mime_types do bucket existente", () => {
    expect(MIGRATION).toContain("'comprovantes-entrega'");
    expect(MIGRATION).toContain("'application/pdf'");
    expect(MIGRATION).toContain("ON CONFLICT (id) DO UPDATE");
    expect(MIGRATION).toContain("allowed_mime_types = EXCLUDED.allowed_mime_types");
  });
});

describe("5) Exclusão de cliente — padrão não exibe inativos e soft delete confirma", () => {
  it("filtro padrão é Ativos e Pré-cadastro (exclui inativos) e há opção Todos", () => {
    expect(CLIENTES).toContain('useState("operacionais")');
    expect(CLIENTES).toContain('query.not("status", "ilike", "inativo")');
    expect(CLIENTES).toContain('<SelectItem value="operacionais">Ativos e Pré-cadastro</SelectItem>');
    expect(CLIENTES).toContain('<SelectItem value="todos">Todos os status</SelectItem>');
  });

  it("soft delete usa .select('id') e falha se nada foi atualizado", () => {
    expect(CLIENTES).toContain('.update({ status: "inativo" })');
    expect(CLIENTES).toContain('.select("id")');
    expect(CLIENTES).toContain("Nenhum registro foi inativado");
  });
});

describe("6) Velocidade do envio — paralelismo, Storage em background e progresso", () => {
  it("PDF carrega logo e fotos em paralelo", () => {
    expect(PDF_PROTOCOLO).toContain("const logoPromise = carregarLogoColorido()");
    expect(PDF_PROTOCOLO).toContain("const imagensPromise = Promise.all(");
    expect(PDF_PROTOCOLO).toContain("const [logo] = await Promise.all([logoPromise, imagensPromise])");
  });

  it("Edge é disparada antes de aguardar o upload do Storage", () => {
    const idxUpload = PROTOCOLO_SVC.indexOf("const uploadPromise = uploadProtocoloPdfStorage");
    const idxInvoke = PROTOCOLO_SVC.indexOf('supabase.functions.invoke("whatsapp-protocolo"');
    const idxAwaitUpload = PROTOCOLO_SVC.indexOf("protocoloUrl = await uploadPromise");
    expect(idxUpload).toBeGreaterThan(-1);
    expect(idxInvoke).toBeGreaterThan(idxUpload);
    expect(idxAwaitUpload).toBeGreaterThan(idxInvoke);
    expect(PROTOCOLO_SVC).toContain("pdf_base64: pdfBase64");
  });

  it("diálogo mostra Gerando PDF... → Enviando... e tem aria-describedby", () => {
    expect(ENVIO_DIALOG).toContain('"Gerando PDF..."');
    expect(ENVIO_DIALOG).toContain('"Enviando..."');
    expect(ENVIO_DIALOG).toContain('aria-describedby="protocolo-whatsapp-dialog-descricao"');
    expect(ENVIO_DIALOG).toContain('id="protocolo-whatsapp-dialog-descricao"');
  });
});

describe("7) Aba Protocolo WhatsApp — cliente contratante vs destinatário final", () => {
  it("exibe quadro somente leitura com status das 3 chaves de Geofencing", () => {
    expect(CLIENTE_DETALHE).toContain("Cliente contratante (esta aba)");
    expect(CLIENTE_DETALHE).toContain("ao finalizar a OS no TMS");
    expect(CLIENTE_DETALHE).toContain("concluir a operação pelo App ainda");
    expect(CLIENTE_DETALHE).toContain("Destinatário final (aba Geofencing → Notificações automáticas)");
    expect(CLIENTE_DETALHE).toContain("whatsapp-rastreio");
    expect(CLIENTE_DETALHE).toContain("Chegada na coleta");
    expect(CLIENTE_DETALHE).toContain("Chegada ao cliente");
    expect(CLIENTE_DETALHE).toContain("Próxima entrega");
    expect(CLIENTE_DETALHE).toContain("resolverGeofenceConfig({ clienteId: id })");
    expect(CLIENTE_DETALHE).toContain("Somente leitura");
    expect(CLIENTE_DETALHE).toContain("Abrir aba Geofencing");
    expect(CLIENTE_DETALHE).toContain('setAbaAtiva("geofencing")');
  });
});

describe("8) Escala/Homologação — selo correto e sem log repetitivo", () => {
  it("selo mostra concluídos/total (não 'pendências')", () => {
    expect(ESCALA).toContain("${homologAvaliacao.concluidos}/${homologAvaliacao.total} concluídos");
    expect(ESCALA).not.toContain("${homologAvaliacao.concluidos}/${homologAvaliacao.total} pendências");
  });

  it("remove o log [DEBUG] Lista usada pelo Controle Diario", () => {
    expect(ESCALA).not.toContain("[DEBUG] Lista usada pelo Controle Diario");
  });
});
