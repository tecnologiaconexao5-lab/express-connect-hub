/**
 * PROMPT 3 — Tempo real de "Problema na parada" / "Insucesso na devolução",
 * mídias privadas (driver-evidence), reordenação de paradas e migration pendente.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

const mocks = vi.hoisted(() => ({
  createSignedUrl: vi.fn(),
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    storage: {
      from: () => ({
        createSignedUrl: mocks.createSignedUrl,
      }),
    },
  },
}));

import {
  classificarCategoriaOcorrenciaApp,
  deduplicarOcorrencias,
  extrairMidiasOcorrencia,
  filtrarNovasOcorrencias,
  midiaPendenteDeclarada,
  rotuloCategoriaOcorrenciaApp,
  rotuloTipoOcorrencia,
  statusOcorrenciaAberto,
} from "@/lib/ocorrenciasApp";
import {
  descreverReordenacaoParada,
  lerReordenacaoParada,
} from "@/lib/reordenacaoParada";
import {
  AUDIO_MIDIA_EXTENSOES,
  ehMidiaAudio,
  extensaoMidia,
  parseStorageRef,
  resolverMidiaEvidencia,
} from "@/services/comprovantes/podMediaService";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const ocorrenciasLista = readSrc("src/components/operacao/OcorrenciasLista.tsx");
const torreControle = readSrc("src/pages/TorreControle.tsx");
const detalhesSheet = readSrc("src/components/torre-controle/DetalhesOperacaoSheet.tsx");
const dossieRota = readSrc("src/components/operacao/DossieRotaFechada.tsx");
const midiaPlayer = readSrc("src/components/operacao/OcorrenciaMidiaPlayer.tsx");
const torreOcorridos = readSrc("src/services/operacao/torreOcorridosService.ts");
const ocorrenciaService = readSrc("src/services/ocorrenciaService.ts");
const realtimeHook = readSrc("src/hooks/useRealtimeTabelas.ts");
const migration = readSrc("supabase/migrations/20261222000000_realtime_ocorrencias_app_rpcs.sql");

describe("A) Classificação e mídias de ocorrências do App", () => {
  it("A.1 Mercadoria avariada / ovo quebrado é classificado como Problema na parada", () => {
    const categoria = classificarCategoriaOcorrenciaApp({
      tipo: "Mercadoria avariada",
      descricao: "ovo quebrado",
      motivo: "Mercadoria avariada",
    });
    expect(categoria).toBe("problema_parada");
    expect(rotuloCategoriaOcorrenciaApp(categoria)).toBe("Problema na parada");
  });

  it("A.2 Insucesso / Devolução e Entrega parcial são classificados como Insucesso na devolução", () => {
    expect(
      classificarCategoriaOcorrenciaApp({ tipo: "Insucesso / Devolução", descricao: "veio a mais" }),
    ).toBe("insucesso_devolucao");
    expect(classificarCategoriaOcorrenciaApp({ tipo: "entrega_parcial" })).toBe("insucesso_devolucao");
    expect(rotuloCategoriaOcorrenciaApp("insucesso_devolucao")).toBe("Insucesso na devolução");
  });

  it("A.3 extrai foto e áudio .m4a/.ogg de ocorrencias.metadata e de driver_incidents", () => {
    const ocorrencia = extrairMidiasOcorrencia({
      foto_url: "uid/incident/op/2026/12/21/foto.jpg",
      audio_url: "uid/incident/op/2026/12/21/audio.m4a",
      metadata: {
        foto_url: "uid/incident/op/2026/12/21/foto.jpg",
        audio_url: "uid/incident/op/2026/12/21/audio.ogg",
      },
    });
    const refsFoto = ocorrencia.fotos.map((f) => f.ref);
    const refsAudio = ocorrencia.audios.map((a) => a.ref);
    expect(refsFoto).toContain("uid/incident/op/2026/12/21/foto.jpg");
    expect(refsAudio.some((r) => r.endsWith(".m4a"))).toBe(true);
    expect(refsAudio.some((r) => r.endsWith(".ogg"))).toBe(true);
  });

  it("A.4 extrai foto_devolucao_url/assinatura_url do incidente de Insucesso / Devolução", () => {
    const midias = extrairMidiasOcorrencia({
      tipo: "Insucesso / Devolução",
      descricao: "veio a mais",
      metadata: {
        foto_devolucao_url: "uid/pod/op/2026/12/21/devolucao.jpg",
        assinatura_url: "uid/pod/op/2026/12/21/assinatura.png",
        audio_url: "uid/pod/op/2026/12/21/audio.ogg",
      },
    });
    expect(midias.fotos.map((f) => f.label)).toEqual(["Foto da devolução", "Assinatura"]);
    expect(midias.audios[0].ref).toContain("audio.ogg");
  });

  it("A.5 status aberto/aberta/pendente são considerados em aberto", () => {
    expect(statusOcorrenciaAberto("aberto")).toBe(true);
    expect(statusOcorrenciaAberto("aberta")).toBe(true);
    expect(statusOcorrenciaAberto("pendente")).toBe(true);
    expect(statusOcorrenciaAberto("resolvida")).toBe(false);
  });

  it("A.6 rótulos legíveis para tipos do App", () => {
    expect(rotuloTipoOcorrencia("problema_parada")).toBe("Problema na parada");
    expect(rotuloTipoOcorrencia("Insucesso / Devolução")).toBe("Insucesso na devolução");
    expect(rotuloTipoOcorrencia("Mercadoria avariada")).toBe("Mercadoria avariada");
  });

  it("A.7 detecta flag de mídia pendente (fila offline do App)", () => {
    expect(midiaPendenteDeclarada({ midia_pendente: true })).toBe(true);
    expect(midiaPendenteDeclarada({ offline_pending: "true" })).toBe(true);
    expect(midiaPendenteDeclarada({})).toBe(false);
  });
});

describe("B) Deduplicação Realtime × polling e entre fontes (ocorrencias/driver_incidents/timeline)", () => {
  const base = {
    alocacao_id: "ab23eac8-5503-448f-abf7-7c5f882e60d5",
    parada_id: "8fe2b27c-3225-454a-bfcb-1b507c926df8",
    tipo: "Mercadoria avariada",
    motivo: "Mercadoria avariada",
    descricao: "ovo quebrado",
  };

  it("B.1 ocorrencia + driver_incident com mesmo id/conteúdo são deduplicados mantendo mídia", () => {
    const lista = deduplicarOcorrencias([
      { id: "49826974", ...base, fonte: "ocorrencias", metadata: { ...base } },
      {
        id: "49826974",
        ...base,
        fonte: "driver_incidents",
        audio_url: "uid/incident/op/audio.m4a",
        photo_url: "uid/incident/op/foto.jpg",
        metadata: { ...base },
      },
    ]);
    expect(lista).toHaveLength(1);
    expect(lista[0].fonte).toBe("ocorrencias");
    expect(lista[0].audio_url).toBe("uid/incident/op/audio.m4a");
    expect(lista[0].photo_url).toBe("uid/incident/op/foto.jpg");
  });

  it("B.2 incidente só na timeline (Insucesso / Devolução) permanece e não duplica a ocorrência equivalente", () => {
    const lista = deduplicarOcorrencias([
      { id: "oc-1", ...base, fonte: "ocorrencias", metadata: { ...base } },
      {
        id: "tl-1",
        ...base,
        fonte: "operation_timeline_events",
        metadata: { ...base, timeline_event_id: "tl-1" },
      },
      {
        id: "tl-2",
        alocacao_id: "ab23eac8-5503-448f-abf7-7c5f882e60d5",
        parada_id: null,
        tipo: "Insucesso / Devolução",
        motivo: "Insucesso / Devolução",
        descricao: "veio a mais",
        fonte: "operation_timeline_events",
        foto_devolucao_url: "uid/pod/op/devolucao.jpg",
        metadata: { categoria: "Insucesso / Devolução", incident_description: "veio a mais" },
      },
    ]);
    expect(lista).toHaveLength(2);
    const insucesso = lista.find((o) => o.descricao === "veio a mais");
    expect(insucesso?.tipo).toBe("Insucesso / Devolução");
    expect(insucesso?.foto_devolucao_url).toContain("devolucao.jpg");
  });

  it("B.3 filtrarNovasOcorrencias semeia/ignora repetições (Realtime + polling não duplicam toast)", () => {
    const vistas = new Set<string>();
    const lista = [
      { id: "1", ...base, created_at: "2026-12-21T05:58:35.845Z" },
      {
        id: "2",
        alocacao_id: base.alocacao_id,
        parada_id: null,
        tipo: "Insucesso / Devolução",
        motivo: "Insucesso / Devolução",
        descricao: "veio a mais",
      },
    ];
    const primeira = filtrarNovasOcorrencias(lista, vistas);
    expect(primeira.novas).toHaveLength(2);
    // mesma carga vinda novamente (polling) não gera novas notificações
    const segunda = filtrarNovasOcorrencias(lista, vistas);
    expect(segunda.novas).toHaveLength(0);
    // novo item do App gera apenas 1 notificação
    const terceira = filtrarNovasOcorrencias(
      [
        ...lista,
        {
          id: "3",
          alocacao_id: "outra-aloc",
          parada_id: "p-9",
          tipo: "Mercadoria avariada",
          motivo: "Mercadoria avariada",
          descricao: "caixa amassada",
        },
      ],
      vistas,
    );
    expect(terceira.novas).toHaveLength(1);
    expect(terceira.novas[0].id).toBe("3");
  });

  it("B.4 o mesmo evento vindo de ocorrencias e driver_incidents (ids diferentes, conteúdo igual) deduplica", () => {
    const lista = deduplicarOcorrencias([
      { id: "a", ...base, fonte: "ocorrencias", metadata: { ...base } },
      { id: "b", ...base, fonte: "driver_incidents", metadata: { ...base } },
    ]);
    expect(lista).toHaveLength(1);
  });
});

describe("C) Mídia privada driver-evidence e fallback offline", () => {
  beforeEach(() => {
    mocks.createSignedUrl.mockReset();
  });

  it("C.1 áudio .m4a/.ogg/.amr/.opus/.webm são reconhecidos", () => {
    for (const ext of ["m4a", "aac", "mp3", "wav", "ogg", "amr", "opus", "webm"]) {
      expect((AUDIO_MIDIA_EXTENSOES as readonly string[]).includes(ext)).toBe(true);
      expect(ehMidiaAudio(`uid/incident/op/audio.${ext}`)).toBe(true);
    }
    expect(extensaoMidia("https://x/storage/v1/object/sign/driver-evidence/uid/audio.M4A?token=1")).toBe("m4a");
    expect(ehMidiaAudio("uid/incident/op/foto.jpg")).toBe(false);
  });

  it("C.2 resolverMidiaEvidencia assina URL privada de driver-evidence (foto e áudio)", async () => {
    mocks.createSignedUrl.mockResolvedValue({
      data: { signedUrl: "https://proj.supabase.co/storage/v1/object/sign/driver-evidence/uid/incident/op/audio.m4a?token=t" },
      error: null,
    });
    const res = await resolverMidiaEvidencia("uid/incident/op/2026/12/21/audio.m4a");
    expect(mocks.createSignedUrl).toHaveBeenCalledWith(
      "uid/incident/op/2026/12/21/audio.m4a",
      600,
    );
    expect(res.pendente).toBe(false);
    expect(res.url).toContain("/object/sign/driver-evidence/");
    expect(res.bucket).toBe("driver-evidence");
  });

  it("C.3 objeto ainda não enviado (OfflineUploadQueue) retorna pendente=true sem lançar erro", async () => {
    mocks.createSignedUrl.mockResolvedValue({ data: null, error: { message: "Object not found" } });
    const res = await resolverMidiaEvidencia("uid/incident/op/2026/12/21/audio.ogg");
    expect(res.url).toBeNull();
    expect(res.pendente).toBe(true);
    expect(res.path).toContain("audio.ogg");
  });

  it("C.4 caminho local do aparelho é tratado como pendente de sincronização", async () => {
    const res = await resolverMidiaEvidencia("file:///data/user/0/app/cache/audio.m4a");
    expect(res.pendente).toBe(true);
    expect(res.url).toBeNull();
    expect(mocks.createSignedUrl).not.toHaveBeenCalled();
  });

  it("C.5 parseStorageRef reconhece URL assinada do bucket driver-evidence e re-assina pelo path", () => {
    const ref = parseStorageRef(
      "https://projw.supabase.co/storage/v1/object/sign/driver-evidence/uid/incident/op/foto.jpg?token=abc",
    );
    expect(ref).toEqual({
      bucket: "driver-evidence",
      path: "uid/incident/op/foto.jpg",
      external: false,
      raw: "https://projw.supabase.co/storage/v1/object/sign/driver-evidence/uid/incident/op/foto.jpg?token=abc",
    });
  });

  it("C.6 componente exibe lightbox/zoom, player de áudio e fallback com Recarregar", () => {
    expect(midiaPlayer).toContain("Mídia aguardando sincronização do aparelho");
    expect(midiaPlayer).toContain("Recarregar");
    expect(midiaPlayer).toContain("onRecarregar");
    expect(midiaPlayer).toContain("resolverMidiaEvidencia");
    expect(midiaPlayer).toContain("<audio");
    expect(midiaPlayer).toContain("onError");
    expect(midiaPlayer).toContain("<Lightbox");
    expect(midiaPlayer).toContain("ehMidiaAudio");
    expect(midiaPlayer).toContain("Mídias da ocorrência");
  });
});

describe("D) Reordenação de parada (metadata.reordenacao real do App)", () => {
  it("D.1 lê o formato real { motivo: 'teste 2', nova_sequencia: 6, registrado_em }", () => {
    const lista = lerReordenacaoParada({
      reordenacao: {
        motivo: "teste 2",
        registrado_em: "2026-12-21T05:59:39.298725",
        nova_sequencia: 6,
        sequencias: { "8fe2b27c-3225-454a-bfcb-1b507c926df8": 6 },
      },
    });
    expect(lista).toHaveLength(1);
    expect(lista[0].nova).toBe(6);
    expect(lista[0].anterior).toBeNull();
    expect(lista[0].motivo).toBe("teste 2");
    expect(lista[0].horario).toContain("2026-12-21");
    expect(descreverReordenacaoParada(lista[0])).toContain("posição 6");
    expect(descreverReordenacaoParada(lista[0])).toContain("Motivo: teste 2");
  });

  it("D.2 lê o formato legado 4 → 6 e aliases", () => {
    const lista = lerReordenacaoParada({
      reordenacao: { de: 4, para: 6, justificativa: "teste 2", horario: "2026-12-21T06:00:00Z" },
    });
    expect(lista[0].anterior).toBe(4);
    expect(lista[0].nova).toBe(6);
    expect(descreverReordenacaoParada(lista[0])).toContain("4 → 6");
  });

  it("D.3 metadata sem reordenacao retorna lista vazia", () => {
    expect(lerReordenacaoParada({})).toEqual([]);
    expect(lerReordenacaoParada(null)).toEqual([]);
  });

  it("D.4 Dossiê usa parser compartilhado + polling 20s como fallback do realtime de rota_paradas", () => {
    expect(dossieRota).toContain('import { lerReordenacaoParada } from "@/lib/reordenacaoParada"');
    expect(dossieRota).toContain("lerReordenacaoParada(metaParada)");
    expect(dossieRota).toContain('table: "rota_paradas"');
    expect(dossieRota).toContain("setInterval(() => void carregar(), 20000)");
  });

  it("D.5 Detalhe da Operação exibe reordenação discreta nas paradas e assina rota_paradas", () => {
    expect(detalhesSheet).toContain("lerReordenacaoParada(");
    expect(detalhesSheet).toContain("descreverReordenacaoParada(r)");
    expect(detalhesSheet).toContain("Reordenação:");
    expect(detalhesSheet).toContain('table: "rota_paradas"');
  });
});

describe("E) TMS — Realtime + polling, toast/badge, mídia e tratativa", () => {
  it("E.1 Ocorrências Rastreio assina ocorrencias, driver_incidents e operation_timeline_events + polling 25s", () => {
    expect(ocorrenciasLista).toContain("useRealtimeTabelas");
    expect(ocorrenciasLista).toContain('table: "ocorrencias"');
    expect(ocorrenciasLista).toContain('table: "driver_incidents"');
    expect(ocorrenciasLista).toContain('table: "operation_timeline_events"');
    expect(ocorrenciasLista).toContain("intervaloPollingMs: 25000");
  });

  it("E.2 toast de destaque com botão 'Ver agora' e badge numérico de novas ocorrências", () => {
    expect(ocorrenciasLista).toContain('label: "Ver agora"');
    expect(ocorrenciasLista).toContain("Problema na parada registrado pelo motorista");
    expect(ocorrenciasLista).toContain("Insucesso na devolução registrado pelo motorista");
    expect(ocorrenciasLista).toContain("novasCount");
    expect(ocorrenciasLista).toContain("nova");
    expect(ocorrenciasLista).toContain("filtrarNovasOcorrencias");
    expect(ocorrenciasLista).toContain("chaveNotificacaoOcorrencia");
    expect(ocorrenciasLista).toContain("setNovasCount");
  });

  it("E.3 detalhe da ocorrência renderiza foto/áudio (driver-evidence) com Recarregar", () => {
    expect(ocorrenciasLista).toContain("OcorrenciaMidiaPlayer");
    expect(ocorrenciasLista).toContain("extrairMidiasOcorrencia");
    expect(ocorrenciasLista).toContain("midiaPendenteDeclarada");
    expect(ocorrenciasLista).toContain("onRecarregar={() => carregar(true)}");
  });

  it("E.4 serviço de ocorrências lê driver_incidents + operation_timeline_events e deduplica", () => {
    expect(ocorrenciaService).toContain('from("driver_incidents")');
    expect(ocorrenciaService).toContain('from("operation_timeline_events")');
    expect(ocorrenciaService).toContain('.eq("type", "incident_created")');
    expect(ocorrenciaService).toContain("foto_devolucao_url");
    expect(ocorrenciaService).toContain("audio_url");
    expect(ocorrenciaService).toContain("relato_original_preservado");
  });

  it("E.5 Torre de Controle recebe problema/devolução em tempo real + polling e exibe badge/toast", () => {
    expect(torreControle).toContain("torre-realtime-driver-incidents");
    expect(torreControle).toContain("torre-realtime-timeline-incidents");
    expect(torreControle).toContain("type=eq.incident_created");
    expect(torreControle).toContain("void fetchOcorrencias();");
    expect(torreControle).toContain('label: "Ver agora"');
    expect(torreControle).toContain("novasOcorrenciasBadge");
    expect(torreControle).toContain("Insucesso na devolução registrado pelo motorista");
  });

  it("E.6 Detalhes da Operação assina driver_incidents/timeline, preserva polling 30s e mostra mídia", () => {
    expect(detalhesSheet).toContain('table: "driver_incidents"');
    expect(detalhesSheet).toContain('table: "operation_timeline_events"');
    expect(detalhesSheet).toContain("intervalOcorridos = setInterval(recarregarOcorridos, 30000)");
    expect(detalhesSheet).toContain("<OcorrenciaMidiaPlayer");
    expect(detalhesSheet).toContain("onRecarregar={() => fetchOcorridosOperacao()}");
    expect(detalhesSheet).toContain("atualizarStatusOcorrenciaTorre(id, \"resolvida\", original)");
  });

  it("E.7 serviço da Torre lê as 3 fontes, deduplica e registra tratativa sem sobrescrever o original", () => {
    expect(torreOcorridos).toContain('from("driver_incidents")');
    expect(torreOcorridos).toContain('.eq("type", "incident_created")');
    expect(torreOcorridos).toContain("deduplicarOcorrencias");
    expect(torreOcorridos).toContain("normalizarTimelineIncidente");
    expect(torreOcorridos).toContain("relato_original_preservado");
    expect(torreOcorridos).toContain("tratativa_status");
  });

  it("E.8 hook Realtime isola canais por tabela e mantém fallback de polling", () => {
    expect(realtimeHook).toContain("postgres_changes");
    expect(realtimeHook).toContain("${canal}:${spec.table}:${spec.filter || \"all\"}");
    expect(realtimeHook).toContain("intervaloPollingMs");
    expect(realtimeHook).toContain("setInterval");
    expect(realtimeHook).toContain("removeChannel");
    expect(realtimeHook).toContain("payload.eventType === \"INSERT\"");
  });
});

describe("F) Migration pendente 20261222000000_realtime_ocorrencias_app_rpcs.sql", () => {
  it("F.1 publica tabelas faltantes em supabase_realtime (idempotente e sem exigir parada_ocorrencias)", () => {
    expect(migration).toContain("pg_publication_tables");
    expect(migration).toContain("'driver_incidents'");
    expect(migration).toContain("'operation_timeline_events'");
    expect(migration).toContain("'ocorrencias'");
    expect(migration).toContain("'rota_paradas'");
    expect(migration).toContain("to_regclass('public.parada_ocorrencias') IS NOT NULL");
  });

  it("F.2 libera MIME types de áudio no bucket privado driver-evidence", () => {
    expect(migration).toContain("UPDATE storage.buckets");
    expect(migration).toContain("'audio/mp4'");
    expect(migration).toContain("'audio/ogg'");
    expect(migration).toContain("'audio/webm'");
    expect(migration).toContain("WHERE name = 'driver-evidence'");
  });

  it("F.3 f_buscar_operacoes_motorista devolve etapa_atual top-level e total canônico do prestador", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.f_buscar_operacoes_motorista");
    expect(migration).toContain("'etapa_atual'");
    expect(migration).toContain("{metadata,app_motorista,etapa_atual}");
    expect(migration).toContain("'valor_prestador'");
    expect(migration).toContain("{metadata,repasse,valor_final}");
    expect(migration).toContain("{metadata,totals,prestador,total}");
    expect(migration).toContain("ae.valor_prestador");
  });

  it("F.4 f_atualizar_etapa_app com idempotência histórica e status autoritativo nos erros", () => {
    expect(migration).toContain("idempotency_keys");
    expect(migration).toContain("'duplicada', true");
    expect(migration).toContain("'idempotent', true");
    expect(migration).toContain("LIMIT 50");
    expect(migration).toContain("'finalizada', v_finalizada");
    expect(migration).toContain("'TRANSICAO_INVALIDA'");
  });

  it("F.5 RPC transacional atômica f_reordenar_paradas_app", () => {
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.f_reordenar_paradas_app");
    expect(migration).toContain("__reord_sequencia_anterior");
    expect(migration).toContain("'nova_sequencia', x.sequencia");
    expect(migration).toContain("'registrado_em'");
    expect(migration).toContain("REVOKE ALL ON FUNCTION public.f_reordenar_paradas_app");
    expect(migration).toContain("GRANT EXECUTE ON FUNCTION public.f_reordenar_paradas_app");
  });
});
