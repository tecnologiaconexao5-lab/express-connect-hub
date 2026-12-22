/**
 * PROMPT 4 — Colar fotos do WhatsApp (Ctrl+V) com legenda/tipo por foto,
 * botão "+ Adicionar Parada" fixo no rodapé, padrão por data do dia + alerta
 * de OS abertas anteriores, filtro EM ANDAMENTO alinhado e busca sem 400.
 */
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  TIPOS_FOTO_EVIDENCIA_MANUAL,
  extrairImagensDeClipboard,
  extensaoDeMime,
  fotoTemIdentificacao,
  montarLabelFotoManual,
  nomeArquivoColado,
  normalizarArquivoColado,
  slugArquivoFoto,
} from "@/lib/fotosEvidenciaManual";
import {
  STATUS_ALOCACAO_EM_ANDAMENTO,
  STATUS_EM_ANDAMENTO_OS,
  calcularKpisOS,
  dataISOmenosDias,
  intervaloPeriodoOS,
  linhaNoPeriodo,
  montarCondicoesBuscaOS,
  montarCondicoesPeriodoOS,
  montarResumoAbertasAnteriores,
  rotuloPeriodoAtivo,
  sanitizarTermoBuscaOS,
  statusAlocacaoEmAndamento,
  statusEmAndamentoOS,
} from "@/lib/osFiltrosLista";
import { inserirParadaAntesDoRetorno } from "@/services/operacao/osRotasParadasService";
import type { OSEndereco } from "@/components/operacao/osTypes";

const readSrc = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

const MODAL_FOTOS = readSrc("src/components/comprovantes/AnexarEvidenciaManualDialog.tsx");
const EVID_SVC = readSrc("src/services/comprovantes/evidenciasManuaisService.ts");
const COMPROVANTES_SVC = readSrc("src/services/comprovantes/comprovantesService.ts");
const ENTREGAS = readSrc("src/components/comprovantes/EntregasComprovantes.tsx");
const OS_FORM = readSrc("src/components/operacao/OrdemServicoForm.tsx");
const ENTERPRISE = readSrc("src/components/ui/enterprise.tsx");
const OS_LISTA = readSrc("src/components/operacao/OrdensServicoLista.tsx");

describe("1) Modal Anexar fotos / baixa manual — Ctrl+V (WhatsApp), botão Colar imagem, arrastar/selecionar", () => {
  const filePng = new File(["png"], "image.png", { type: "image/png" });
  const fileJpg = new File(["jpg"], "foto.jpg", { type: "image/jpeg" });

  it("1.1 extrai 1 ou múltiplas imagens do clipboard e ignora texto puro", () => {
    const dataMisto = {
      items: [
        { kind: "string", type: "text/plain", getAsFile: () => null },
        { kind: "file", type: "image/png", getAsFile: () => filePng },
        { kind: "file", type: "image/jpeg", getAsFile: () => fileJpg },
      ],
    };
    const imgs = extrairImagensDeClipboard(dataMisto);
    expect(imgs).toHaveLength(2);
    expect(imgs.map((f) => f.type)).toEqual(["image/png", "image/jpeg"]);

    const textOnly = {
      items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
      files: [],
    };
    expect(extrairImagensDeClipboard(textOnly)).toHaveLength(0);
    expect(extrairImagensDeClipboard(null)).toHaveLength(0);
  });

  it("1.2 clipboard com files[] também aceita imagem", () => {
    const imgs = extrairImagensDeClipboard({ files: [fileJpg] });
    expect(imgs).toHaveLength(1);
    expect(imgs[0].type).toBe("image/jpeg");
  });

  it("1.3 normaliza nome de imagem colada (sem nome/extensão)", () => {
    const semNome = new File(["x"], "", { type: "image/png" });
    const nome = nomeArquivoColado(semNome, 2);
    expect(nome).toMatch(/^colada-\d+-2\.png$/);
    const normalizado = normalizarArquivoColado(semNome, 0);
    expect(normalizado.name).toMatch(/\.png$/);
    expect(extensaoDeMime("image/webp")).toBe("webp");
    expect(extensaoDeMime("image/png")).toBe("png");
    expect(extensaoDeMime("image/jpeg")).toBe("jpg");
  });

  it("1.4 modal escuta onPaste + window paste, tem botão Colar imagem (clipboard.read) e fallback em português", () => {
    expect(MODAL_FOTOS).toContain("onPaste=");
    expect(MODAL_FOTOS).toContain('window.addEventListener("paste"');
    expect(MODAL_FOTOS).toContain("extrairImagensDeClipboard");
    expect(MODAL_FOTOS).toContain("Colar imagem");
    expect(MODAL_FOTOS).toContain("clipboard.read");
    expect(MODAL_FOTOS).toContain("Seu navegador não permitiu ler a área de transferência. Use Ctrl+V");
    expect(MODAL_FOTOS).toContain("Nenhuma imagem encontrada na área de transferência.");
    expect(MODAL_FOTOS).toContain("Cole uma foto com Ctrl+V (ex.: direto do WhatsApp), arraste aqui ou clique em Selecionar imagens.");
    expect(MODAL_FOTOS).toContain("onDrop=");
    expect(MODAL_FOTOS).toContain("onDragOver=");
    expect(MODAL_FOTOS).toContain("multiple");
    expect(MODAL_FOTOS).toContain("validarArquivoImagem");
    expect(MODAL_FOTOS).toContain("normalizarArquivoColado");
    expect(MODAL_FOTOS).toContain("adicionarArquivos(arquivos, \"clipboard\")");
  });

  it("1.5 mantém compressão/validação existentes e LEGENDAS_RAPIDAS_PROTOCOLO (regressão)", () => {
    expect(MODAL_FOTOS).toContain("Anexar fotos / baixa manual");
    expect(MODAL_FOTOS).toContain("LEGENDAS_RAPIDAS_PROTOCOLO");
    expect(MODAL_FOTOS).toContain("uploadFotoManualOS");
    expect(MODAL_FOTOS).toContain("salvarEvidenciaManualPonto");
    expect(MODAL_FOTOS).toContain("removerArquivoFotoManual");
    expect(EVID_SVC).toContain("LIMITE_COMPRESSAO_BYTES = 2 * 1024 * 1024");
    expect(EVID_SVC).toContain("comprimirImagemSeNecessario");
    expect(EVID_SVC).toContain("image/webp");
  });
});

describe("2) Tipo/etapa + legenda por foto (obrigatório ao menos um) e persistência sem DDL", () => {
  it("2.1 tipos disponíveis incluem os 8 solicitados", () => {
    for (const tipo of [
      "Chegada",
      "Entrega",
      "Coleta",
      "Fachada / Número",
      "Recebedor / Doc.",
      "Canhoto",
      "Avaria / Ocorrência",
      "Outro",
    ]) {
      expect((TIPOS_FOTO_EVIDENCIA_MANUAL as readonly string[]).includes(tipo)).toBe(true);
    }
    expect(MODAL_FOTOS).toContain("TIPOS_FOTO_EVIDENCIA_MANUAL.map");
  });

  it("2.2 regra por foto: tipo OU legenda; vazio invalida", () => {
    expect(fotoTemIdentificacao({ tipo_foto: "Chegada", legenda: "" })).toBe(true);
    expect(fotoTemIdentificacao({ tipo_foto: "", legenda: "Lais Simões - Recepção" })).toBe(true);
    expect(fotoTemIdentificacao({ tipo_foto: "", legenda: "   " })).toBe(false);
    expect(montarLabelFotoManual({ tipo_foto: "Fachada / Número", legenda: "Número 880" })).toBe(
      "Fachada / Número · Número 880",
    );
    expect(montarLabelFotoManual({ tipo_foto: "Chegada", legenda: "Chegada" })).toBe("Chegada");
    expect(slugArquivoFoto("Fachada / Número")).toBe("Fachada-Numero");
  });

  it("2.3 modal bloqueia salvar sem identificação destacando só o card, sem apagar as demais fotos/campos", () => {
    expect(MODAL_FOTOS).toContain("fotoTemIdentificacao");
    expect(MODAL_FOTOS).toContain("const faltantes = [");
    expect(MODAL_FOTOS).toContain("setErroIdentificacaoIds(Object.fromEntries(faltantes.map((id) => [id, true])))");
    expect(MODAL_FOTOS).toContain("Identifique cada foto: selecione o tipo/etapa ou escreva uma legenda. Os demais campos foram preservados.");
    expect(MODAL_FOTOS).toContain("Selecione o tipo/etapa ou escreva uma legenda para esta foto.");
    expect(MODAL_FOTOS).toContain("Tipo / etapa da foto");
    expect(MODAL_FOTOS).toContain("Legenda / escrita");
    // Não limpa os campos da baixa no bloqueio (destinatário/recebedor/documento continuam no estado)
    const idxValidacao = MODAL_FOTOS.indexOf("if (faltantes.length > 0)");
    const trechoValidacao = MODAL_FOTOS.slice(idxValidacao, idxValidacao + 500);
    expect(trechoValidacao).toContain("return;");
    expect(trechoValidacao).not.toContain("setDestinatario(\"\")");
    expect(trechoValidacao).not.toContain("setNovosArquivos([])");
  });

  it("2.4 serviço persiste tipo_foto no jsonb fotos (sem DDL) e modal envia tipoFoto/legenda", () => {
    expect(EVID_SVC).toContain("tipo_foto?: string | null");
    expect(EVID_SVC).toContain("tipo_foto:");
    expect(EVID_SVC).toContain("tipoFoto?: string | null");
    expect(EVID_SVC).toContain("tipo_foto: String(params.tipoFoto ?? \"\").trim() || null");
    expect(MODAL_FOTOS).toContain("tipoFoto: string;");
    expect(MODAL_FOTOS).toContain("tipoFoto: novo.tipoFoto.trim() || null");
    expect(MODAL_FOTOS).toContain("setFotosExistentes((prev) => prev.map((f) => (f.id === id ? { ...f, tipo_foto: tipoFoto } : f)))");
  });

  it("2.5 rótulos (tipo · legenda) aparecem em OS & Comprovantes, PDF/protocolo e exportação", () => {
    expect(COMPROVANTES_SVC).toContain("tipo_foto?: string | null");
    expect(COMPROVANTES_SVC).toContain("const tipoFoto = String(foto.tipo_foto || \"\").trim();");
    expect(COMPROVANTES_SVC).toContain("`${tipoFoto} · ${legendaBruta}`");
    expect(COMPROVANTES_SVC).toContain("tipo_foto: tipoFoto || null");
    expect(ENTREGAS).toContain("ev.tipo_foto");
    expect(ENTREGAS).toContain("rotuloFoto");
    expect(ENTREGAS).toContain("filename: `${numeroOSLimpo(rotuloArquivo || \"OS\") || \"OS\"}-ponto-");
  });
});

describe("3) Botão + Adicionar Parada fixo no rodapé (etapa 3) entre Salvar rascunho e Avançar", () => {
  it("3.1 FormFooterBar renderiza acaoIntermediaria entre rascunho e avançar", () => {
    const idxRascunho = ENTERPRISE.indexOf("onSalvarRascunho &&");
    const idxAcao = ENTERPRISE.indexOf("{acaoIntermediaria}");
    const idxAvancar = ENTERPRISE.indexOf("{onAvancar &&");
    expect(idxRascunho).toBeGreaterThan(-1);
    expect(idxAcao).toBeGreaterThan(idxRascunho);
    expect(idxAvancar).toBeGreaterThan(idxAcao);
    expect(ENTERPRISE).toContain("acaoIntermediaria?: React.ReactNode;");
  });

  it("3.2 OrdemServicoForm injeta + Adicionar Parada apenas na etapa enderecos e fora de sticky", () => {
    expect(OS_FORM).toContain("acaoIntermediaria={");
    expect(OS_FORM).toContain('abaAtiva === "enderecos" && !readOnly');
    expect(OS_FORM).toContain("+ Adicionar Parada");
    expect(OS_FORM).toContain("adicionarParadaOS(\"entrega\")");
    expect(OS_FORM).toContain("inserirParadaAntesDoRetorno(atual, novaParada)");
    expect(OS_FORM).toContain("id={`parada-os-${idx}`}");
    expect(OS_FORM).toContain('scrollIntoView({ behavior: "smooth", block: "center" })');
    // Botão existente no topo do Itinerário permanece.
    expect(OS_FORM).toContain("<Plus className=\"w-4 h-4 mr-1\"/> Adicionar Parada");
  });

  it("3.3 inserirParadaAntesDoRetorno mantém RETORNO como última e renumera sequências", () => {
    const coleta = { id: "p1", tipo: "coleta" } as unknown as OSEndereco;
    const entrega = { id: "p2", tipo: "entrega" } as unknown as OSEndereco;
    const retorno = { id: "p3", tipo: "retorno" } as unknown as OSEndereco;
    const nova = { id: "p4", tipo: "entrega" } as unknown as OSEndereco;
    const r = inserirParadaAntesDoRetorno([coleta, entrega, retorno], nova);
    expect(r.posicaoInsercao).toBe(2);
    expect(r.paradas.map((p) => p.id)).toEqual(["p1", "p2", "p4", "p3"]);
    expect(r.paradas[r.paradas.length - 1].tipo).toBe("retorno");
    expect(r.paradas.map((p) => p.sequencia)).toEqual([1, 2, 3, 4]);

    const semRetorno = inserirParadaAntesDoRetorno([coleta, entrega], nova);
    expect(semRetorno.posicaoInsercao).toBe(2);
    expect(semRetorno.paradas.map((p) => p.id)).toEqual(["p1", "p2", "p4"]);
  });
});

describe("4) Listagem de OS — padrão Hoje, período rápido e alerta de abertas de dias anteriores", () => {
  it("4.1 estado inicial do filtro de período é Hoje e a barra rápida oferece Hoje/Ontem/7 dias/Todas/custom", () => {
    expect(OS_LISTA).toContain('useState("hoje")');
    expect(OS_LISTA).toContain('{ value: "hoje", label: "Hoje" }');
    expect(OS_LISTA).toContain('{ value: "ontem", label: "Ontem" }');
    expect(OS_LISTA).toContain('{ value: "semana", label: "Últimos 7 dias" }');
    expect(OS_LISTA).toContain('{ value: "todos", label: "Todas as datas" }');
    expect(OS_LISTA).toContain('aria-label="Data inicial"');
    expect(OS_LISTA).toContain('aria-label="Data final"');
    expect(OS_LISTA).toContain("Recorte ativo:");
    expect(OS_LISTA).toContain("rotuloPeriodoAtivo(filtroPeriodo, hojeISOSP(), dataInicio, dataFim)");
  });

  it("4.2 regra do recorte inclui data, data_programada, created_at e alocacao.data_escala (não esconde agendada para hoje criada ontem)", () => {
    const hoje = "2026-12-22";
    const opts = { periodo: "hoje", hoje };
    // OS criada ontem (data=21/12) com data_programada=22/12 deve aparecer em Hoje
    expect(linhaNoPeriodo({ data: "2026-12-21", data_programada: "2026-12-22", created_at: "2026-12-21 16:44:16" }, [], opts)).toBe(true);
    // OS com data=21/12, sem programada, mas alocação com data_escala=22/12
    expect(linhaNoPeriodo({ data: "2026-12-21", data_programada: null, created_at: "2026-12-21 10:00:00" }, ["2026-12-22"], opts)).toBe(true);
    // OS criada hoje sem data/programada
    expect(linhaNoPeriodo({ data: null, data_programada: null, created_at: "2026-12-22 08:00:00" }, [], opts)).toBe(true);
    // OS de ontem sem nenhuma referência a hoje
    expect(linhaNoPeriodo({ data: "2026-12-21", data_programada: "2026-12-21", created_at: "2026-12-21 10:00:00" }, ["2026-12-21"], opts)).toBe(false);

    const conds = montarCondicoesPeriodoOS({ ...opts, osIdsPorAlocacao: ["11111111-1111-4111-8111-111111111111"] });
    expect(conds).not.toBeNull();
    const texto = (conds || []).join("|");
    expect(texto).toContain("and(data.gte.2026-12-22,data.lte.2026-12-22)");
    expect(texto).toContain("and(data_programada.gte.2026-12-22,data_programada.lte.2026-12-22)");
    expect(texto).toContain("and(created_at.gte.2026-12-22T00:00:00,created_at.lte.2026-12-22T23:59:59.999)");
    expect(texto).toContain("id.in.(11111111-1111-4111-8111-111111111111)");
  });

  it("4.3 períodos Ontem/7 dias/custom/Todas são calculados corretamente", () => {
    expect(dataISOmenosDias("2026-12-22", 1)).toBe("2026-12-21");
    expect(intervaloPeriodoOS({ periodo: "hoje", hoje: "2026-12-22" })).toEqual({ de: "2026-12-22", ate: "2026-12-22" });
    expect(intervaloPeriodoOS({ periodo: "ontem", hoje: "2026-12-22" })).toEqual({ de: "2026-12-21", ate: "2026-12-21" });
    expect(intervaloPeriodoOS({ periodo: "semana", hoje: "2026-12-22" })).toEqual({ de: "2026-12-16", ate: "2026-12-22" });
    expect(intervaloPeriodoOS({ periodo: "personalizado", hoje: "2026-12-22", dataInicio: "2026-12-01", dataFim: "2026-12-10" }))
      .toEqual({ de: "2026-12-01", ate: "2026-12-10" });
    expect(intervaloPeriodoOS({ periodo: "todos", hoje: "2026-12-22" })).toEqual({ de: null, ate: null });
    expect(rotuloPeriodoAtivo("hoje", "2026-12-22")).toBe("Hoje (22/12/2026)");
    expect(rotuloPeriodoAtivo("todos", "2026-12-22")).toBe("Todas as datas");
  });

  it("4.4 alerta de OS abertas de dias anteriores + ação 1-clique na tela", () => {
    const linhas = [
      { id: "a", status: "pendente", data: "2026-12-21", data_programada: "2026-12-21", created_at: "2026-12-21 10:00:00" },
      { id: "b", status: "em_analise", data: "2026-12-20", data_programada: "2026-12-20", created_at: "2026-12-20 10:00:00" },
      { id: "c", status: "finalizada", data: "2026-12-20", data_programada: "2026-12-20", created_at: "2026-12-20 10:00:00" },
      { id: "d", status: "cancelada", data: "2026-12-20", data_programada: "2026-12-20", created_at: "2026-12-20 10:00:00" },
      { id: "e", status: "pendente", data: "2026-12-22", data_programada: "2026-12-22", created_at: "2026-12-22 08:00:00" },
    ];
    const resumo = montarResumoAbertasAnteriores(linhas, new Set(["e"]), "2026-12-22");
    expect(resumo.ids).toEqual(["a", "b"]);
    expect(resumo.total).toBe(2);

    expect(OS_LISTA).toContain("Atenção: {alertaAbertas.total} OS de dias anteriores seguem abertas (não fechadas).");
    expect(OS_LISTA).toContain("Em análise: {alertaAbertas.emAnalise} · Em andamento: {alertaAbertas.emAndamento} · Risco SLA: {alertaAbertas.riscoSla}");
    expect(OS_LISTA).toContain("Ver abertas de outros dias");
    expect(OS_LISTA).toContain("Voltar para Hoje");
    expect(OS_LISTA).toContain("setSomenteAbertasOutrosDias(true)");
    expect(OS_LISTA).toContain("query = query.in(\"id\", alertaAbertas.ids)");
  });
});

describe("5) KPI e filtro EM ANDAMENTO alinhados + totais sem teto fixo de 100", () => {
  it("5.1 status reais de execução e alocação ativa ampliam a regra (não mais 0)", () => {
    for (const s of ["em_andamento", "em_rota", "em_execucao", "em_transito", "coleta", "saiu_rota", "iniciada"]) {
      expect(STATUS_EM_ANDAMENTO_OS.includes(s)).toBe(true);
      expect(statusEmAndamentoOS(s)).toBe(true);
    }
    expect(STATUS_ALOCACAO_EM_ANDAMENTO).toContain("em_rota");
    expect(STATUS_ALOCACAO_EM_ANDAMENTO).toContain("aguardando_aceite");
    expect(statusAlocacaoEmAndamento("em_rota")).toBe(true);
    expect(statusAlocacaoEmAndamento("aguardando_aceite")).toBe(true);
    expect(statusAlocacaoEmAndamento("concluida")).toBe(false);
    expect(statusAlocacaoEmAndamento("cancelada")).toBe(false);
  });

  it("5.2 KPI = lista: OS vinculada a alocação ativa conta em Andamento; pendentes contam em Análise", () => {
    const linhas = [
      { id: "os1", status: "em_analise", updated_at: "2026-12-22 09:00:00" },
      { id: "os2", status: "rascunho" }, // vinculada a alocação ativa (aguardando_aceite)
      { id: "os3", status: "pendente" },
      { id: "os4", status: "cancelada" },
      { id: "os5", status: "finalizada", updated_at: "2026-12-22 10:00:00" },
    ];
    const counts = calcularKpisOS({
      linhasPeriodo: linhas,
      todasLinhas: linhas,
      osIdsAlocacaoAtiva: new Set(["os2"]),
      hoje: "2026-12-22",
      agoraMs: new Date("2026-12-22T12:00:00").getTime(),
    });
    expect(counts.total).toBe(5);
    expect(counts.analise).toBe(2); // em_analise + pendente
    expect(counts.andamento).toBe(1); // os2 via alocação ativa
    expect(counts.canceladas).toBe(1);
    expect(counts.finalizadas_hoje).toBe(1);
  });

  it("5.3 filtro EM ANDAMENTO usa status.in + id.in das alocações ativas (mesma regra do card)", () => {
    expect(OS_LISTA).toContain("osIdsAlocacaoAndamento");
    expect(OS_LISTA).toContain("statusAlocacaoEmAndamento(String(a.status || \"\"))");
    expect(OS_LISTA).toContain("`status.in.(${STATUS_ANDAMENTO_KPI.join(\",\")})`");
    expect(OS_LISTA).toContain("`id.in.(${osIdsAlocacaoAndamento.join(\",\")})`");
    expect(OS_LISTA).toContain('query = query.or(condicoesAndamento.join(","))');
    expect(OS_LISTA).toContain("calcularKpisOS({");
  });

  it("5.4 KPI oficial sem teto fixo de 100/limit(1000), paginando até o fim", () => {
    expect(OS_LISTA).toContain("const buscarOficiaisParaKpi");
    expect(OS_LISTA).toContain('.like("numero", "OS-%")');
    expect(OS_LISTA).toContain(".not(\"numero\", \"ilike\", \"ALOC-%\")");
    expect(OS_LISTA).toContain(".not(\"numero\", \"ilike\", \"OS-ALOC-%\")");
    expect(OS_LISTA).toContain(".range(from, from + passo - 1)");
    expect(OS_LISTA).toContain("if (lote.length < passo) break;");
    const idxInicio = OS_LISTA.indexOf("const buscarOficiaisParaKpi");
    const idxFim = OS_LISTA.indexOf("const buscarAlocacoesParaKpi");
    const blocoKpi = OS_LISTA.slice(idxInicio, idxFim);
    expect(blocoKpi).not.toContain(".limit(100");
    expect(OS_LISTA).toContain("const linhasPeriodo = linhas.filter((l) =>");
    expect(OS_LISTA).toContain("setKpiCounts(counts)");
    expect(OS_LISTA).toContain("Cards contam apenas OS oficiais");
  });
});

describe("6) Busca sem 400 Bad Request + 4 últimos dígitos de OS/alocação/roteirização + cliente/prestador/placa", () => {
  it("6.1 sanitiza caracteres que quebram o PostgREST", () => {
    expect(sanitizarTermoBuscaOS("  car  ")).toBe("car");
    expect(sanitizarTermoBuscaOS("car, (teste)%_*'\"")).toBe("car teste");
    expect(sanitizarTermoBuscaOS("ABC-1D23")).toBe("ABC-1D23");
  });

  it("6.2 condições da busca NÃO usam a coluna inexistente veiculo_placa", () => {
    const conds = montarCondicoesBuscaOS({ termo: "car" });
    const texto = conds.join(",");
    expect(texto).toContain("numero.ilike.%car%");
    expect(texto).toContain("placa_alocada.ilike.%car%");
    expect(texto).toContain("veiculo.ilike.%car%");
    expect(texto).not.toContain("veiculo_placa");
    expect(OS_LISTA).not.toContain("veiculo_placa");
  });

  it("6.3 aceita cliente, prestador, placa, 4 últimos dígitos de OS e ids de alocação/roteiro", () => {
    const conds = montarCondicoesBuscaOS({
      termo: "1216",
      clienteIds: ["c1"],
      prestadorIds: ["p1"],
      osIdsPorAlocacao: ["os-aloc-1"],
      osIdsPorRoteiro: ["os-rot-1"],
    });
    const texto = conds.join(",");
    expect(texto).toContain("numero.ilike.%1216%");
    expect(texto).toContain("cliente.in.(c1)");
    expect(texto).toContain("cliente_id.in.(c1)");
    expect(texto).toContain("prestador.in.(p1)");
    expect(texto).toContain("prestador_id.in.(p1)");
    expect(texto).toContain("id.in.(os-aloc-1,os-rot-1)");

    const placa = montarCondicoesBuscaOS({ termo: "ABCD1E23" }).join(",");
    expect(placa).toContain("placa_alocada.ilike.%ABCD1E23%");
    expect(placa).toContain("veiculo.ilike.%ABCD1E23%");
  });

  it("6.4 tela usa pré-busca segura por IDs em alocações/roteiros/rotas e não usa JSON path no .or", () => {
    expect(OS_LISTA).toContain("montarCondicoesBuscaOS({");
    expect(OS_LISTA).toContain("sanitizarTermoBuscaOS(buscaAplicada)");
    expect(OS_LISTA).toContain('from("alocacoes_escala")');
    expect(OS_LISTA).toContain('codigo_alocacao, rota, placa, prestador_id');
    expect(OS_LISTA).toContain('from("roteiros_planejados")');
    expect(OS_LISTA).toContain('from("rotas")');
    expect(OS_LISTA).toContain("osIdsPorAlocacao");
    expect(OS_LISTA).toContain("osIdsPorRoteiro");
    expect(OS_LISTA).not.toContain("endereco_destino->>");
    expect(OS_LISTA).not.toContain("endereco_origem->>");
  });
});
