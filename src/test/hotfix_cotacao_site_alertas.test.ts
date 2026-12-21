// ============================================================
// HOTFIX COTAÇÃO SITE — solicitações chegam à fila + alertas TMS
// ============================================================
import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  criarCotacaoFase1,
  montarMetadataCotacao,
  normalizarCotacao,
  STATUS_LEAD_LABEL,
  type CotacaoPublica,
  type PrecificacaoCotacao,
} from "@/services/cotacoes/cotacaoPublicaService";
import { resumoRotaOS } from "@/lib/resumoRotaOS";
import {
  ENDERECO_NAO_INFORMADO,
  contarSolicitacoesSite,
  converterOSSiteEmSolicitacao,
  limparAlertasSolicitacoesSiteEmitidos,
  mapearCotacaoPublica,
  reservarAlertaSolicitacaoSite,
  rotaDaCotacaoPublica,
  type SolicitacaoSiteItem,
} from "@/services/operacao/solicitacoesSiteService";

const raiz = path.resolve(process.cwd());
const readSrc = (rel: string) => fs.readFileSync(path.join(raiz, rel), "utf8");

const serviceCotacao = readSrc("src/services/cotacoes/cotacaoPublicaService.ts");
const solicitacoesService = readSrc("src/services/operacao/solicitacoesSiteService.ts");
const contexto = readSrc("src/contexts/SolicitacoesSiteContext.tsx");
const alerta = readSrc("src/components/dashboard/AlertaOscotacaoExpress.tsx");
const topbar = readSrc("src/components/AppTopbar.tsx");
const sidebar = readSrc("src/components/AppSidebar.tsx");
const layout = readSrc("src/components/AppLayout.tsx");
const listaSolicitacoes = readSrc("src/components/operacao/SolicitacoesClienteLista.tsx");
const fase1 = readSrc("src/pages/CotacaoExpress.tsx");
const fase2 = readSrc("src/pages/CotacaoExpressDetalhes.tsx");
const migration = readSrc(
  "supabase/migrations/20261221000000_cotacoes_publicas_rls_rpc_seguro.sql",
);

const precoExemplo = {
  valor: 78.5,
  tipo_veiculo: "moto",
  rotulo_veiculo: "Moto — até 40 kg",
  tabela: "Tabela padrão SP (moto)",
  distancia_km: 25,
  duracao_min: 40,
  paradas: 3,
  formula: { valorBase: 55, franquiaKm: 10, kmExcedente: 15, valorKmExcedente: 2.5, acrescimoParadasExtras: 11 },
  fonte: "tabela_local",
  moeda: "BRL",
  aviso: "Valor estimado",
} as unknown as PrecificacaoCotacao;

const cotacaoRow = (over: Record<string, unknown> = {}) =>
  ({
    id: "b5a43d8b-5a59-4ec1-95c8-5f4d2d720a82",
    status: "Pendente de Aprovação pelo Cliente",
    nome_cliente: "Carla Sakamiti",
    telefone: "(11) 99851-5203",
    carga_descricao: "10 caixas",
    carga_peso: 4000,
    carga_dimensoes: "",
    carga_volumes: 8,
    paradas: [
      {
        sequencia: 1,
        tipo: "retirada",
        endereco: "Rua A, 38, Vila Dom Pedro I, São Paulo - SP, 04276-060",
        enderecoDetalhado: {
          logradouro: "Rua A",
          numero: "38",
          bairro: "Vila Dom Pedro I",
          cidade: "São Paulo",
          uf: "SP",
          cep: "04276-060",
          place_name: "Rua A, 38, Vila Dom Pedro I, São Paulo - SP, 04276-060",
        },
      },
      {
        sequencia: 2,
        tipo: "entrega",
        endereco: "Rua B, 111, Sumaré, São Paulo - SP, 01257-100",
        enderecoDetalhado: {
          logradouro: "Rua B",
          numero: "111",
          bairro: "Sumaré",
          cidade: "São Paulo",
          uf: "SP",
          cep: "01257-100",
          place_name: "Rua B, 111, Sumaré, São Paulo - SP, 01257-100",
        },
      },
    ],
    data_desejada: "2026-12-22",
    hora_desejada: "09:00 às 11:00",
    detalhes: [],
    orcamento_id: null,
    valor_aprovado: null,
    metadata: {
      origem: "cotacao-express",
      precificacao: precoExemplo,
      veiculo: "Caminhão",
      observacoes: "10 caixas",
    },
    created_at: new Date().toISOString(),
    ...over,
  }) as Record<string, unknown>;

describe("1) Envio público — validação, mapeamento e segurança", () => {
  it("valida campos obrigatórios antes de qualquer rede", async () => {
    const r1 = await criarCotacaoFase1({
      nome_cliente: " ",
      telefone: "(11) 99999-0000",
      carga_descricao: "caixas",
      carga_peso: 5,
      carga_dimensoes: "",
      paradas: ["Rua A, 1", "Rua B, 2"],
      data_desejada: "2026-12-22",
      hora_desejada: "09:00 às 11:00",
    });
    expect(r1.ok).toBe(false);
    expect(r1.erro).toContain("nome");

    const r2 = await criarCotacaoFase1({
      nome_cliente: "Ana",
      telefone: "123",
      carga_descricao: "caixas",
      carga_peso: 5,
      carga_dimensoes: "",
      paradas: ["Rua A, 1", "Rua B, 2"],
      data_desejada: "2026-12-22",
      hora_desejada: "09:00 às 11:00",
    });
    expect(r2.ok).toBe(false);
    expect(r2.erro).toContain("WhatsApp");

    const r3 = await criarCotacaoFase1({
      nome_cliente: "Ana",
      telefone: "(11) 99999-0000",
      carga_descricao: "caixas",
      carga_peso: 0,
      carga_dimensoes: "",
      paradas: ["Rua A, 1", "Rua B, 2"],
      data_desejada: "2026-12-22",
      hora_desejada: "09:00 às 11:00",
    });
    expect(r3.ok).toBe(false);
    expect(r3.erro).toContain("peso");
  });

  it("mapeia cliente/telefone/rota/veículo/valor/horário em metadata", () => {
    const metadata = montarMetadataCotacao({
      precificacao: precoExemplo,
      pontosRota: [
        { endereco: "Origem, 1, São Paulo - SP" },
        { endereco: "Destino, 2, Guarulhos - SP" },
      ],
      veiculo: "Moto",
      observacoes: "Cuidado com frágil",
    });
    expect(metadata.origem).toBe("cotacao-express");
    expect(metadata.veiculo).toBe("Moto");
    expect(metadata.modal).toBe("moto");
    expect(metadata.observacoes).toBe("Cuidado com frágil");
    expect(metadata.origem_endereco).toContain("Origem");
    expect(metadata.destino_endereco).toContain("Destino");
    expect(metadata.precificacao?.valor).toBe(78.5);
  });

  it("service usa RPC SECURITY DEFINER primeiro e INSERT mínimo sem .select() no fallback", () => {
    expect(serviceCotacao).toContain('rpc("f_criar_cotacao_publica"');
    expect(serviceCotacao).toContain('rpc("f_obter_cotacao_publica"');
    expect(serviceCotacao).toContain('rpc("f_aprovar_cotacao_publica"');
    expect(serviceCotacao).toContain('rpc("f_salvar_detalhes_cotacao_publica"');
    expect(serviceCotacao).toContain("INSERT mínimo estrito");
    expect(serviceCotacao).toContain("rpcIndisponivel");
  });

  it("fallback legado não usa .select() após insert (id gerado no cliente)", () => {
    const inicio = serviceCotacao.indexOf("export async function criarCotacaoFase1");
    const fim = serviceCotacao.indexOf("// ------------------------------------------------------------\n// APROVAÇÃO PELO CLIENTE", inicio);
    const bloco = serviceCotacao.slice(inicio, fim);
    expect(bloco).toContain("id: novoId");
    expect(bloco).toContain("supabase.from(TABELA_COTACOES).insert([payload])");
    expect(bloco).not.toContain('.select("id")');
  });

  it("migration pendente endurece RLS e cria RPCs validadas", () => {
    expect(migration).toContain("PENDENTE DE APROVAÇÃO");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION public.f_criar_cotacao_publica");
    expect(migration).toContain("SECURITY DEFINER");
    expect(migration).toContain('DROP POLICY IF EXISTS "cotacoes_publicas_select_anon"');
    expect(migration).toContain("REVOKE ALL ON TABLE public.cotacoes_publicas FROM anon");
    expect(migration).toContain("cotacoes_publicas_select_staff");
    expect(migration).toContain("NOTIFY pgrst, 'reload schema'");
  });
});

describe("2) Falha de envio visível (sem sucesso falso)", () => {
  it("Fase 1 mostra erro claro com Tentar novamente e WhatsApp", () => {
    expect(fase1).toContain('role="alert"');
    expect(fase1).toContain("Tentar novamente");
    expect(fase1).toContain("Chamar no WhatsApp");
    expect(fase1).toContain("WHATSAPP_CENTRAL_COTACAO");
    expect(fase1).toContain("https://wa.me/");
    expect(fase1).toContain("if (!res.ok || !res.dado)");
  });

  it("Fase 2 mostra erro claro com Tentar novamente e WhatsApp", () => {
    expect(fase2).toContain('role="alert"');
    expect(fase2).toContain("Tentar novamente");
    expect(fase2).toContain("Falar no WhatsApp");
    expect(fase2).toContain("https://wa.me/");
    expect(fase2).toContain("if (!conversao.ok)");
  });
});

describe("3) Card e fila — fonte real (cotacoes_publicas) e mais recentes primeiro", () => {
  it("service consulta cotacoes_publicas e ordens_servico sem filtro de mês", () => {
    expect(solicitacoesService).toContain(".from(TABELA_COTACOES)");
    expect(solicitacoesService).toContain(".in(\"status\", STATUS_LEADS_TRIAGEM)");
    expect(solicitacoesService).toContain(".order(\"created_at\", { ascending: false })");
    expect(solicitacoesService).not.toContain('.gte("created_at"');
    expect(solicitacoesService).not.toContain(".lte(\"created_at\"");
    expect(solicitacoesService).toContain("listarOSSite(limite)");
    expect(solicitacoesService).toContain("JANELA_NOVA_SOLICITACAO_MS");
  });

  it("card usa a lista unificada e o botão Abrir fila leva à fila de solicitações", () => {
    expect(alerta).toContain("useSolicitacoesSite");
    expect(alerta).toContain("Solicitações de Clientes Site");
    expect(alerta).toContain("ROTA_FILA_SOLICITACOES");
    expect(solicitacoesService).toContain('"/operacao?tab=solicitacoes"');
    expect(alerta).toContain('to={ROTA_OS}');
    expect(alerta).toContain("/operacao?tab=os");
  });

  it("fila operacional inclui cotacoes_publicas com ordem mais recente primeiro", () => {
    expect(listaSolicitacoes).toContain('.from("cotacoes_publicas")');
    expect(listaSolicitacoes).toContain("STATUS_LEADS_TRIAGEM");
    expect(listaSolicitacoes).toContain("mapearCotacaoPublica");
    expect(listaSolicitacoes).toContain("deCotacao");
    expect(listaSolicitacoes).toContain("Abrir Cotação");
  });

  it("mapeia cotação recente para a fila com rota/status/cliente", () => {
    const item = mapearCotacaoPublica(cotacaoRow());
    expect(item.tipo).toBe("cotacao");
    expect(item.cliente).toBe("Carla Sakamiti");
    expect(item.rotaResumo).not.toMatch(/➡️\s*$/);
    expect(item.rotaResumo).not.toBe(" ➡️ ");
    expect(item.rotaResumo).toContain("Vila Dom Pedro I");
    expect(item.statusLabel).toBe(STATUS_LEAD_LABEL["Pendente de Aprovação pelo Cliente"]);
    expect(item.agendada).toBe(true);
    expect(item.agendamento).toContain("22/12/2026");
    expect(item.urlAcao).toBe("/operacao?tab=solicitacoes");
  });

  it("dedup/ORDENAÇÃO: legado com origem_cotacao herda a mesma chave da cotação", () => {
    const item = converterOSSiteEmSolicitacao({
      id: "os-1",
      numero: "OS-202611-493374",
      clienteNome: "Taís",
      status: "rascunho",
      prestador: "",
      agendada: true,
      agendamento: "06/11/2026 · Das 8h às 10h",
      createdAt: "2026-11-07T00:37:17.827Z",
      rotaResumo: "Endereço não informado",
      paradas: 2,
      origemCotacao: "cota-legada",
    });
    expect(item.chave).toBe("cotacao:cota-legada");
    expect(item.urlAcao).toBe("/operacao?tab=os&os=os-1");
    expect(item.rotaResumo).toBe(ENDERECO_NAO_INFORMADO);
  });
});

describe("4) Alertas — contagem nova x pendente, banner/sino/menu e Realtime/polling", () => {
  const agora = Date.parse("2026-12-21T18:00:00.000Z");
  const item = (over: Partial<SolicitacaoSiteItem>): SolicitacaoSiteItem => ({
    id: "1",
    chave: "cotacao:1",
    tipo: "cotacao",
    origem: "cotacao_express",
    numero: "COT-1",
    cliente: "Cliente",
    telefone: "",
    coleta: "Origem",
    destino: "Destino",
    rotaResumo: "Origem ➡️ Destino",
    descricao: "Carga",
    volume: "",
    status: "Pendente",
    statusLabel: "Pendente",
    statusCss: "",
    createdAt: "2026-12-21T17:30:00.000Z",
    agendada: false,
    agendamento: "",
    valorEstimado: null,
    veiculo: "",
    osId: null,
    cotacaoId: "1",
    urlAcao: "/operacao?tab=solicitacoes",
    ...over,
  });

  it("separa total pendente e novas (não vistas nas últimas 24h)", () => {
    const itens = [
      item({ id: "1", chave: "cotacao:1", createdAt: "2026-12-21T17:30:00.000Z" }),
      item({ id: "2", chave: "cotacao:2", createdAt: "2026-12-18T10:00:00.000Z" }),
    ];
    const c1 = contarSolicitacoesSite(itens, new Set(), agora);
    expect(c1).toEqual({ total: 2, novas: 1 });

    const c2 = contarSolicitacoesSite(itens, new Set(["cotacao:1"]), agora);
    expect(c2).toEqual({ total: 2, novas: 0 });
  });

  it("banner de destaque com contagem, novas, Abrir fila, som e notificações", () => {
    expect(alerta).toContain('role="alert"');
    expect(alerta).toContain("aguardando");
    expect(alerta).toContain("Abrir fila");
    expect(alerta).toContain("Marcar como vistas");
    expect(alerta).toContain("Som");
    expect(alerta).toContain("Ativar notificações");
    expect(alerta).toContain("site.novas");
    expect(alerta).toContain("site.marcarTodasVistas");
  });

  it("sino do header exibe badge global e atalho para abrir a fila", () => {
    expect(topbar).toContain("useSolicitacoesSite");
    expect(topbar).toContain("badgeNotificacoes");
    expect(topbar).toContain("bg-red-500 rounded-full");
    expect(topbar).toContain("Abrir fila de solicitações");
    expect(topbar).toContain("/operacao?tab=solicitacoes");
    expect(topbar).toContain("naoLidas");
  });

  it("menu lateral de Operação exibe badge numérico clicável", () => {
    expect(sidebar).toContain("useSolicitacoesSite");
    expect(sidebar).toContain("badgeSolicitacoes");
    expect(sidebar).toContain("/operacao?tab=solicitacoes");
    expect(sidebar).toContain("bg-orange-500");
    expect(layout).toContain("SolicitacoesSiteProvider");
  });

  it("provider usa Realtime + polling 30s + toast Ver agora + som + notificação nativa", () => {
    expect(contexto).toContain('table: "cotacoes_publicas"');
    expect(contexto).toContain('table: "ordens_servico"');
    expect(contexto).toContain("INTERVALO_POLLING_MS = 30_000");
    expect(contexto).toContain('Nova solicitação de cliente');
    expect(contexto).toContain("Ver agora");
    expect(contexto).toContain("tocarSomAlerta");
    expect(contexto).toContain("new Notification");
    expect(contexto).toContain("Notification.requestPermission");
    expect(contexto).toContain("localStorage");
    expect(contexto).toContain("marcarTodasVistas");
    expect(contexto).toContain("useLocation");
  });

  it("dedup de alertas evita toast duplicado entre Realtime e polling", () => {
    limparAlertasSolicitacoesSiteEmitidos();
    expect(reservarAlertaSolicitacaoSite("cotacao:abc")).toBe(true);
    expect(reservarAlertaSolicitacaoSite("cotacao:abc")).toBe(false);
    limparAlertasSolicitacoesSiteEmitidos();
    expect(reservarAlertaSolicitacaoSite("cotacao:abc")).toBe(true);
  });

  it("não depende da Evolution API/Docker para alertar no TMS", () => {
    expect(contexto).not.toContain("evolution");
    expect(contexto).not.toContain("docker");
  });
});

describe("5) Rota vazia — fallback legível (sem flecha vazia)", () => {
  it("cotação sem paradas válidas exibe Endereço não informado", () => {
    const c = normalizarCotacao(cotacaoRow({ paradas: [] })) as CotacaoPublica;
    const r = rotaDaCotacaoPublica(c);
    expect(r.coleta).toBe(ENDERECO_NAO_INFORMADO);
    expect(r.destino).toBe(ENDERECO_NAO_INFORMADO);
    expect(r.rotaResumo).toBe(ENDERECO_NAO_INFORMADO);

    const item = mapearCotacaoPublica(cotacaoRow({ paradas: [] }));
    expect(item.rotaResumo).toBe(ENDERECO_NAO_INFORMADO);
  });

  it("endereços legados da Taís (bairro/cidade vazios) não geram '➡️' vazio", () => {
    const r = resumoRotaOS([
      { tipo: "coleta", bairro: "", cidade: "", uf: "", endereco: "04194-250, 134", logradouro: "04194-250" },
      { tipo: "entrega", bairro: "", cidade: "", uf: "", endereco: "Guarulhos, São Paulo, 07143, Brazil, 233", logradouro: "Guarulhos, São Paulo, 07143, Brazil" },
    ]);
    expect(r.texto).toContain("04194-250");
    expect(r.texto).toContain("Guarulhos");
    expect(r.texto).not.toMatch(/➡️\s*$/);
    expect(r.texto).not.toBe(" ➡️ ");
  });

  it("fila operacional usa fallback legível quando o registro não tem rota", () => {
    expect(listaSolicitacoes).toContain("ENDERECO_NAO_INFORMADO");
    expect(listaSolicitacoes).toContain("resumoRotaOS(");
  });
});

