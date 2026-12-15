import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { gerarSenhaNumerica6, ehSenhaNumerica6 } from "@/lib/senhaPrestador";
import { fromPrestadorRow, toPrestadorUpdate } from "@/lib/dbMappers";
import { caminhoPertenceAoPrestador, referenciaEstavelDocumento } from "@/services/documentos/documentoStorageService";
import {
  formatarHoraOperacao,
  minutosEntreOperacao,
} from "@/services/operacao/programacaoOperacionalService";

const raiz = path.resolve(__dirname, "../..");
const ler = (p: string) => fs.readFileSync(path.resolve(raiz, p), "utf8");

describe("Entrega 4 — senha numérica de 6 dígitos", () => {
  it("gera senha com exatamente 6 dígitos entre 100000 e 999999", () => {
    for (let i = 0; i < 200; i += 1) {
      const senha = gerarSenhaNumerica6();
      expect(senha).toMatch(/^\d{6}$/);
      expect(Number(senha)).toBeGreaterThanOrEqual(100000);
      expect(Number(senha)).toBeLessThanOrEqual(999999);
      expect(ehSenhaNumerica6(senha)).toBe(true);
    }
    expect(ehSenhaNumerica6("12345")).toBe(false);
    expect(ehSenhaNumerica6("1234567")).toBe(false);
    expect(ehSenhaNumerica6("12A456")).toBe(false);
  });

  it("Edge de credenciais usa gerador numérico com crypto.getRandomValues e sem senha complexa", () => {
    const edge = ler("supabase/functions/gestao-acesso-prestador/index.ts");
    expect(edge).toContain("crypto.getRandomValues(buffer)");
    expect(edge).toContain("String(100000 + (buffer[0] % limite))");
    expect(edge).not.toContain("ABCDEFGHJKLMNPQRSTUVWXYZ");
    expect(edge).not.toContain("!@#$%&*");
  });

  it("modal Aprovar Prestador exibe Senha numérica e evita corte dos botões", () => {
    const modal = ler("src/components/prestadores/AprovarPrestadorModal.tsx");
    const detalhe = ler("src/components/prestadores/PrestadorDetalhe.tsx");
    expect(modal).toContain("*Senha numérica:*");
    expect(modal).toContain("Senha numérica (6 dígitos)");
    expect(modal).toContain("Senha numérica:");
    expect(modal).toContain("max-w-lg");
    expect(modal).toContain("whitespace-normal");
    expect(modal).toContain("grid-cols-1 gap-2");
    expect(modal).toContain("Copiar Credenciais");
    expect(modal).toContain("Enviar Acesso via WhatsApp");
    expect(detalhe).toContain("Senha numérica (6 dígitos)");
    expect(detalhe).toContain("ehSenhaNumerica6");
    expect(detalhe).toContain("gerarSenhaNumerica6");
    expect(detalhe).toContain('executarAcaoAcesso("gerar_credenciais")');
  });
});

describe("Entrega 4 — auto-cadastro do App no TMS", () => {
  it("mapeia RG/WhatsApp/RNTRC/ANTT/bancário/PIX/veículo do cadastro do App sem perder dados", () => {
    const form = fromPrestadorRow({
      id: "p-app",
      nome_completo: "Motorista App",
      cpf_cnpj: "12345678901",
      rg: "RG-123",
      data_nascimento: "1990-01-02",
      telefone: "11999998888",
      whatsapp: "11977776666",
      rntrc: "RNTRC-1",
      antt: "ANTT-1",
      categoria_veiculo: "fiorino",
      placa: "ABC1D23",
      metadata: {
        financeiro: {
          banco: "Banco X",
          agencia: "123",
          conta: "456",
          digito_conta: "7",
          tipo_conta: "Corrente",
          favorecido: "Motorista App",
          documento_favorecido: "12345678901",
          tipo_chave_pix: "CPF",
          chave_pix: "12345678901",
        },
      },
    } as never);
    expect(form.rgIe).toBe("RG-123");
    expect(form.whatsapp).toBe("11977776666");
    expect(form.rntrc).toBe("RNTRC-1");
    expect(form.antt).toBe("ANTT-1");
    expect(form.categoriaVeiculo).toBe("fiorino");
    expect(form.placa).toBe("ABC1D23");
    expect(form.banco).toBe("Banco X");
    expect(form.chavePix).toBe("12345678901");
    expect(form.cpfCnpjFavorecido).toBe("12345678901");
  });

  it("preserva os campos no update e persiste também a coluna rg", () => {
    const payload = toPrestadorUpdate({
      rgIe: "RG-999",
      whatsapp: "11988887777",
      rntrc: "RNTRC-9",
      endereco: { cep: "01001000", rua: "Rua A", numero: "1", bairro: "Centro", cidade: "SP", estado: "SP" },
    } as never);
    expect(payload.rg).toBe("RG-999");
    expect(payload.rg_ie).toBe("RG-999");
    expect(payload.whatsapp).toBe("11988887777");
    expect(payload.rntrc).toBe("RNTRC-9");
    expect(payload.endereco).toEqual({
      cep: "01001000", rua: "Rua A", numero: "1", bairro: "Centro", cidade: "SP", estado: "SP",
    });
  });

  it("aceita path do App ({prestadorId}/doc_...) e bucket documentos-prestadores", () => {
    const id = "0b55f471-1111-2222-3333-444455556666";
    const pathApp = `${id}/doc_${id}_CNH_Frente_123.jpg`;
    expect(caminhoPertenceAoPrestador(pathApp, id)).toBe(true);
    expect(caminhoPertenceAoPrestador(pathApp, "ffffffff-0000-1111-2222-333333333333")).toBe(false);
    expect(referenciaEstavelDocumento(`documentos-prestadores/${pathApp}`)).toBe(pathApp);
    const storage = ler("src/services/documentos/documentoStorageService.ts");
    expect(storage).toContain("BUCKET_DOCUMENTOS_PRESTADORES_APP");
    expect(storage).toContain("documentos-prestadores");
    expect(storage).toContain("resolverUrlMidiaOperacional");
  });

  it("aba Documentação carrega tipos do App, miniaturas, ampliação e download", () => {
    const detalhe = ler("src/components/prestadores/PrestadorDetalhe.tsx");
    for (const tipo of [
      "CNH Frente", "CNH Verso", "Documento Pessoal", "Comprovante de Residência",
      "Comprovante Bancário", "CRLV", "Documento do Veículo", "Foto do Veículo",
    ]) {
      expect(detalhe).toContain(tipo);
    }
    expect(detalhe).toContain("normalizarTipoDocumentoExibicao");
    expect(detalhe).toContain("arquivo_path");
    expect(detalhe).toContain("baixarDocumento");
    expect(detalhe).toContain("setDocLightboxUrl");
    expect(detalhe).toContain("<Lightbox");
  });

  it("migration persiste rg/whatsapp/rntrc/antt no RPC do App e exige senha numérica", () => {
    const sql = ler("supabase/migrations/20261215000000_cadastro_prestador_senha_numerica_relatorio.sql");
    expect(sql).toContain("v_rg");
    expect(sql).toContain("v_whatsapp");
    expect(sql).toContain("v_rntrc");
    expect(sql).toContain("v_antt");
    expect(sql).toContain("^[0-9]{6}$");
    expect(sql).toContain("rg_ie");
  });
});

describe("Entrega 4 — Relatório Executivo em tempo real", () => {
  it("normaliza horários do App/UTC no fuso de São Paulo e calcula durações", () => {
    expect(formatarHoraOperacao("2026-12-20T08:10:00")).toBe("08:10");
    expect(formatarHoraOperacao("2026-12-20T11:10:00Z")).toBe("08:10");
    expect(formatarHoraOperacao("2026-12-20T12:05:00+00:00")).toBe("09:05");
    expect(minutosEntreOperacao("2026-12-20T08:10:00", "2026-12-20T08:20:00")).toBe(10);
    expect(minutosEntreOperacao("2026-12-20T11:10:00Z", "2026-12-20T11:40:00Z")).toBe(30);
  });

  it("serviço consolida alocação/OS, paradas, PODs, checklists e eventos por ambos os vínculos", () => {
    const svc = ler("src/services/operacao/programacaoOperacionalService.ts");
    for (const termo of [
      "buscarRelatorioExecutivoOperacao",
      "alocacoes_escala",
      "ordens_servico",
      "rota_paradas",
      "entregas_protocolo",
      "delivery_proofs",
      "checklist_respostas",
      "checklist_execucoes",
      "alocacao_checklist_respostas",
      "eventos_operacionais",
      "eventos_oficiais",
      "codigo_alocacao",
      "ordem_servico_id",
      "Assinatura Digital",
      "Comprovante de Devolução",
      "Canhoto / NF Assinada",
      "Foto da Entrega / Local",
      "checklist_veiculo",
    ]) {
      expect(svc, termo).toContain(termo);
    }
  });

  it("modal exibe linha do tempo, checklist/fotos, comprovantes completos e assina Realtime", () => {
    const modal = ler("src/components/operacao/DossieOperacaoDedicadaModal.tsx");
    for (const termo of [
      "buscarRelatorioExecutivoOperacao",
      "Linha do Tempo Cronológica em Tempo Real",
      "Chegada real",
      "Aguarde no pátio",
      "Carregamento",
      "Saída para rota",
      "Encerramento",
      "KM inicial",
      "KM final",
      "KM rodado",
      "Assinatura Digital do Recebedor",
      "Comprovante de Devolução",
      "Foto da Entrega / Local",
      "Canhoto / NF Assinada",
      "Checklist Diário / Rotina Executada",
      "setLightboxUrl(item.fotoUrl)",
      "GPS:",
      "codigo_alocacao",
      "os_id=eq.",
      "ordem_servico_id=eq.",
      "alocacao_checklist_respostas",
      "eventos_oficiais",
    ]) {
      expect(modal, termo).toContain(termo);
    }
  });
});
