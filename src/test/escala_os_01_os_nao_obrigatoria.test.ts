/**
 * ESCALA-OS-01 — OS interna NÃO é obrigatória e NÃO é criada automaticamente.
 *
 * A Programação Operacional grava exclusivamente em alocacoes_escala com o
 * código ALOC-AAAAMMDD-NNNN. A OS só é vinculada quando o operador escolhe
 * manualmente uma OS existente no campo "Identificação Conexão (OS Interna)".
 */

import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const ESCALA = read("src/components/operacao/EscalaLista.tsx");
const SERVICE = read("src/services/escala/escalaService.ts");

describe("ESCALA-OS-01 — obrigatoriedade removida", () => {
  it("EscalaLista não bloqueia mais salvar sem OS", () => {
    expect(ESCALA).not.toContain("Selecione uma Ordem de Serviço antes de salvar a alocação.");
  });

  it("payload normaliza OS vazia para null", () => {
    expect(ESCALA).toContain("ordem_servico_id: novaOSId || null");
  });

  it("Romaneio/OC do cliente permanece referência externa (metadata)", () => {
    expect(ESCALA).toContain("numeroOC");
    expect(ESCALA).toContain("metadata");
  });
});

describe("ESCALA-OS-01 — isolamento: sem auto-OS", () => {
  it("criarAlocacao NÃO cria nem vincula OS automaticamente", () => {
    expect(SERVICE).not.toContain("Auto-associate or create Ordem de Serviço");
    expect(SERVICE).not.toContain("criarOrdemServico");
    expect(SERVICE).not.toMatch(/if \(!dados\.ordem_servico_id\)/);
    expect(SERVICE).toContain("ISOLAMENTO ESTRITO");
  });

  it("alocação usa código ALOC e grava apenas em alocacoes_escala", () => {
    expect(SERVICE).toContain(".from('alocacoes_escala')");
    expect(ESCALA).toContain("codigoAlocacao");
    expect(ESCALA).toContain("normalizarCodigoAlocacao");
  });
});
