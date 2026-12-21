// ============================================================
// PROMPT 4 — Layout tela cheia, dossiê de paradas, fotos rotuladas,
// WhatsApp/PDF individual, 2 relatórios distintos e link do mapa.
// ============================================================
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  linkGoogleMapsParada,
  montarFotosParada,
  montarLinhasPdfParada,
  montarMensagemParadaWhatsApp,
  nomeArquivoParadaIndividual,
  type DadosParadaIndividual,
} from "@/lib/paradaIndividual";
import { lerChecklistVeiculo, normalizarItemChecklist } from "@/lib/checklistVeiculo";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const MODAL_ROTA = readSrc("src/components/operacao/DossieRotaFechada.tsx");
const MODAL_EXEC = readSrc("src/components/operacao/DossieOperacaoDedicadaModal.tsx");
const ESCALA = readSrc("src/components/operacao/EscalaLista.tsx");
const PDF_PARADA = readSrc("src/lib/pdf/paradaIndividualPdf.ts");

const INFO_PARADA: DadosParadaIndividual = {
  numeroParada: 2,
  destinatario: "PAULISTA OBRAS E PAVIMENTACAO LTDA",
  operacao: "ALOC-20261214-0002",
  codigoAlocacao: "ALOC-20261214-0002",
  romaneio: "050.757",
  cliente: "7 Oliveiras",
  prestador: "Rogerio Ferreira Da Silva",
  placa: "HML001",
  veiculo: "Moto",
  dataOperacao: "2026-12-14",
  status: "Entregue",
  endereco: "AV. ALBERTO SOARES SAMPAIO, 302 - CAPUAVA, MAUÁ - SP - 09380-000",
  numeroNota: "205269",
  volumes: 4,
  recebedor: "Antônio",
  documentoRecebedor: "00000000",
  vinculo: "Balcão",
  dataHora: "2026-12-20T16:54:50.648Z",
  referenciaDataHora: "2026-12-20T19:54:50.831Z",
  geofencing: "Dentro do Raio",
  latitude: -23.662478,
  longitude: -46.469787,
  fotos: [
    { url: "https://cdn/exemplo/canhoto.jpg", label: "Foto Canhoto / NF" },
    { url: "https://cdn/exemplo/entrega.jpg", label: "Foto Entrega" },
  ],
  assinaturaUrl: "https://cdn/exemplo/assinatura.png",
};

describe("1) Galeria removida e layout tela cheia", () => {
  it("não existe mais GALERIA VISUAL AUDITÁVEL no Dossiê de Paradas", () => {
    expect(MODAL_ROTA).not.toContain("GALERIA VISUAL AUDITÁVEL");
    expect(MODAL_ROTA).not.toContain("Galeria Visual Auditável");
  });

  it("modais ocupam praticamente toda a viewport", () => {
    expect(MODAL_ROTA).toContain("w-[98vw] max-w-none");
    expect(MODAL_ROTA).toContain("h-[96vh]");
    expect(MODAL_EXEC).toContain("w-[98vw] max-w-none");
    expect(MODAL_EXEC).toContain("h-[96vh]");
  });
});

describe("2) Fotos rotuladas por parada (fonte real dos campos)", () => {
  it("rotula Fachada, Canhoto Frente/Verso e Entrega", () => {
    const fotos = montarFotosParada({
      foto_fachada_url: "https://cdn/fachada.jpg",
      canhoto_frente_url: "https://cdn/canhoto-frente.jpg",
      canhoto_verso_url: "https://cdn/canhoto-verso.jpg",
      foto_entrega_url: "https://cdn/entrega.jpg",
    });
    expect(fotos.map((f) => f.label)).toEqual([
      "Foto Fachada",
      "Canhoto (Frente)",
      "Canhoto (Verso)",
      "Foto Entrega",
    ]);
  });

  it("quando só há um canhoto usa 'Foto Canhoto / NF' e não duplica URL", () => {
    expect(
      montarFotosParada({
        foto_canhoto_url: "https://cdn/c.jpg",
        photo_url: "https://cdn/e.jpg",
      }).map((f) => f.label),
    ).toEqual(["Foto Canhoto / NF", "Foto Entrega"]);

    expect(
      montarFotosParada({
        canhoto_frente_url: "https://cdn/mesmo.jpg",
        foto_canhoto_url: "https://cdn/mesmo.jpg",
      }).map((f) => f.label),
    ).toEqual(["Foto Canhoto / NF"]);
    expect(montarFotosParada(null)).toEqual([]);
  });

  it("modal exibe rótulo visível de cada foto, assinatura em quadro próprio e vazio honesto", () => {
    expect(MODAL_ROTA).toContain("montarFotosParada(pod, metaParada)");
    expect(MODAL_ROTA).toContain("{foto.label}");
    expect(MODAL_ROTA).toContain("Sem evidências registradas para esta parada.");
    expect(MODAL_ROTA).toContain("<Signature className=\"h-3 w-3\" /> Assinatura");
    expect(MODAL_ROTA).toContain("Fotos da Operação — Chegada no CD / Veículo Carregado");
  });
});

describe("3) Checklist diário do veículo em português limpo", () => {
  it("traduz chaves/valores para OK, Não e Não informado (sem true/false cru)", () => {
    expect(normalizarItemChecklist(true)).toEqual({ ok: true, status: "OK" });
    expect(normalizarItemChecklist(false)).toEqual({ ok: false, status: "Não" });
    expect(normalizarItemChecklist("")).toEqual({ ok: null, status: "Não informado" });

    const chk = lerChecklistVeiculo({
      checklist_veiculo: {
        registrado_em: "2026-12-20T16:48:02.106167",
        foto_url: "https://cdn/veiculo.jpg",
        "Pneus / Calibragem": true,
        "Nível de Combustível / Fluídos": false,
        "Parte Elétrica / Faróis e Setas": "",
        "Baú / Compartimento de Carga (Limpeza e Temperatura)": "ok",
      },
    });
    expect(chk.horario).toBe("2026-12-20T16:48:02.106167");
    expect(chk.foto).toBe("https://cdn/veiculo.jpg");
    expect(chk.itens.find((i) => i.titulo === "Pneus / Calibragem")?.status).toBe("OK");
    expect(chk.itens.find((i) => i.titulo === "Nível de Combustível / Fluídos")?.status).toBe("Não");
    expect(chk.itens.find((i) => i.titulo === "Parte Elétrica / Faróis e Setas")?.status).toBe("Não informado");
    expect(chk.itens.find((i) => i.titulo.startsWith("Baú / Compartimento"))?.status).toBe("OK");
    expect(chk.itens.some((i) => /registrado/i.test(i.titulo))).toBe(false);
    expect(chk.itens.every((i) => !/^(true|false)$/i.test(i.status))).toBe(true);
  });

  it("UI/PDF usam o checklist traduzido e o horário BRT com 'às'", () => {
    expect(MODAL_ROTA).toContain("formatarDataHoraChecklistSP(checklistVeiculo.horario)");
    expect(MODAL_ROTA).toContain("{it.status}");
  });
});

describe("4) Copiar p/ WhatsApp isolado por parada", () => {
  it("gera mensagem apenas da parada atual, com BRT correto e link do Maps", () => {
    const msg = montarMensagemParadaWhatsApp(INFO_PARADA);
    expect(msg).toContain("CONEXÃO EXPRESS");
    expect(msg).toContain("ALOC-20261214-0002");
    expect(msg).toContain("Parada 2 — PAULISTA OBRAS E PAVIMENTACAO LTDA");
    expect(msg).toContain("*Status:* Entregue");
    expect(msg).toContain("*Recebedor:* Antônio");
    expect(msg).toContain("*Vínculo:* Balcão");
    expect(msg).toContain("20/12/2026, 16:54");
    expect(msg).toContain("https://www.google.com/maps?q=-23.662478,-46.469787");
    expect(msg).not.toContain("VERSATIL");
    expect(msg).not.toContain("HR ARUJA");
  });

  it("ações existem no card e o feedback 'Copiado!' é exibido", () => {
    expect(MODAL_ROTA).toContain("Copiar p/ WhatsApp");
    expect(MODAL_ROTA).toContain("Copiado!");
    expect(MODAL_ROTA).toContain("montarMensagemParadaWhatsApp");
    expect(MODAL_ROTA).toContain("PDF da Parada");
    expect(MODAL_ROTA).toContain("Ver no Mapa");
  });
});

describe("5) PDF individual da parada", () => {
  it("isola os dados da parada, inclui campos, fotos rotuladas e assinatura", () => {
    const texto = montarLinhasPdfParada(INFO_PARADA).join("\n");
    expect(texto).toContain("Operação: ALOC-20261214-0002");
    expect(texto).toContain("Prestador: Rogerio Ferreira Da Silva • HML001");
    expect(texto).toContain("Parada: 2 — PAULISTA OBRAS E PAVIMENTACAO LTDA");
    expect(texto).toContain("Data/Hora da baixa: 20/12/2026, 16:54");
    expect(texto).toContain("Geofencing: Dentro do Raio");
    expect(texto).toContain("Fotos rotuladas: Foto Canhoto / NF, Foto Entrega");
    expect(texto).toContain("Assinatura: Registrada");
    expect(texto).not.toContain("VERSATIL");
    expect(nomeArquivoParadaIndividual(INFO_PARADA)).toContain("Parada-02-PAULISTA-OBRAS");
  });

  it("gerador usa Promise.all, identidade Conexão Express e quadro de assinatura", () => {
    expect(PDF_PARADA).toContain("Promise.all");
    expect(PDF_PARADA).toContain("CONEXÃO EXPRESS");
    expect(PDF_PARADA).toContain("DOSSIÊ DE PARADAS & EVIDÊNCIAS — PARADA");
    expect(PDF_PARADA).toContain("EVIDÊNCIAS FOTOGRÁFICAS");
    expect(PDF_PARADA).toContain("ASSINATURA");
    expect(PDF_PARADA).toContain("montarLinhasPdfParada");
    expect(PDF_PARADA).toContain("[74, 20, 140]");
  });

  it("coordenadas válidas geram link Google Maps e inválidas retornam null", () => {
    expect(linkGoogleMapsParada(-23.66, -46.46)).toBe("https://www.google.com/maps?q=-23.660000,-46.460000");
    expect(linkGoogleMapsParada(null, null)).toBeNull();
    expect(linkGoogleMapsParada(999, -46)).toBeNull();
  });
});

describe("6) Dois relatórios distintos, nomes/tooltips e mapa real", () => {
  it("EscalaLista diferencia Dossiê de Paradas & Evidências x Painel Ao Vivo & Executivo", () => {
    expect(ESCALA).toContain('title="Paradas, fotos rotuladas, assinaturas, WhatsApp e PDF por endereço"');
    expect(ESCALA).toContain('aria-label="Dossiê de Paradas & Evidências"');
    expect(ESCALA).toContain('title="Acompanhamento em tempo real, linha do tempo, financeiro, avaliação e auditoria"');
    expect(ESCALA).toContain('aria-label="Painel Ao Vivo & Executivo"');
    expect(ESCALA).not.toContain('title="Relatório Executivo da Operação"');
    expect(MODAL_ROTA).toContain("Dossiê de Paradas &amp; Evidências");
    expect(MODAL_EXEC).toContain("Painel Ao Vivo &amp; Executivo");
    expect(ESCALA).toContain("onAbrirDossieParadas");
    expect(ESCALA).toContain("onAbrirPainelExecutivo");
  });

  it("botão Acompanhar no Mapa aponta para a rota real /torre-controle nos dois modais", () => {
    for (const mod of [MODAL_ROTA, MODAL_EXEC]) {
      expect(mod).toContain('href="/torre-controle"');
      expect(mod).toContain('target="_blank"');
      expect(mod).toContain('rel="noopener noreferrer"');
      expect(mod).toContain("Acompanhar no Mapa");
    }
    expect(MODAL_ROTA).toContain("Ver Painel Ao Vivo");
    expect(MODAL_EXEC).toContain("Ver Paradas &amp; Evidências");
  });
});
