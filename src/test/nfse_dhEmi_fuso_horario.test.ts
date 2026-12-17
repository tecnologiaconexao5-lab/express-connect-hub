import { describe, expect, it } from "vitest";
import {
  agoraSaoPauloDps as agoraSaoPauloDpsEdge,
  resolverDataCompetenciaDps as resolverDCompetEdge,
} from "../../supabase/functions/_shared/nfseDps";
import {
  agoraSaoPauloDps as agoraSaoPauloDpsFront,
  resolverDataCompetenciaDps as resolverDCompetFront,
} from "@/services/fiscal/nfseEmissaoService";

describe("dhEmi da DPS — fuso America/Sao_Paulo + margem de 2 min (E0008)", () => {
  const baseUtc = "2026-12-17T13:20:00Z";

  it("converte UTC para Brasília e subtrai 2 minutos (Edge)", () => {
    const dhEmi = agoraSaoPauloDpsEdge(baseUtc);
    expect(dhEmi).toBe("2026-12-17T10:18:00-03:00");
    expect(dhEmi).not.toContain("13:20:00-03:00");
  });

  it("converte UTC para Brasília e subtrai 2 minutos (frontend)", () => {
    const dhEmi = agoraSaoPauloDpsFront(baseUtc);
    expect(dhEmi).toBe("2026-12-17T10:18:00-03:00");
    expect(dhEmi).not.toContain("13:20:00-03:00");
  });

  it("formata exatamente YYYY-MM-DDTHH:mm:ss-03:00 sem ms nem Z", () => {
    const dhEmi = agoraSaoPauloDpsEdge(baseUtc);
    expect(dhEmi).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/);
    expect(dhEmi).not.toContain(".000");
    expect(dhEmi.endsWith("Z")).toBe(false);
  });

  it("dCompet respeita data informada desde que não seja posterior ao dhEmi em Brasília", () => {
    const dhEmi = "2026-12-17T10:18:00-03:00";
    expect(resolverDCompetEdge(dhEmi, "2026-12-10")).toBe("2026-12-10");
    expect(resolverDCompetEdge(dhEmi, "2026-12-17")).toBe("2026-12-17");
    expect(resolverDCompetEdge(dhEmi, "2026-12-18")).toBe("2026-12-17");
    expect(resolverDCompetFront(dhEmi, "2026-12-18")).toBe("2026-12-17");
  });

  it("dCompet usa fallback competencia-01 e nunca passa da data de emissão", () => {
    const dhEmi = "2026-12-17T10:18:00-03:00";
    expect(resolverDCompetEdge(dhEmi, null, "2026-12")).toBe("2026-12-01");
    expect(resolverDCompetEdge(dhEmi, null, "2027-01")).toBe("2026-12-17");
    expect(resolverDCompetEdge(dhEmi, null, null)).toBe("2026-12-17");
    expect(resolverDCompetFront(dhEmi, null, "2027-01")).toBe("2026-12-17");
  });
});
