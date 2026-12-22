import * as XLSX from "xlsx";
import type { OSEndereco } from "@/components/operacao/osTypes";
import type { PedidoRoteirizacao } from "@/types/roteirizacao";
import { parseTextoRoteirizador } from "@/services/roteirizacao/roteirizadorTextoParser";
import {
  calcularDistanciaHaversine,
  calcularDistanciaTempoRota,
  temCoordenadaValida,
} from "@/services/roteirizacaoMapbox";
import { geocodificarEnderecoEmCamadas } from "@/services/roteirizacao/roteirizadorInteligenteService";
import { obterCentroideAproximado, separarJanelaHorario } from "@/services/roteirizacaoService";

export const CHAVE_STORAGE_ROTEIRIZADOR_OS = "tms_roteirizador_os_paradas_v1";
export const MAX_PARADAS_POR_LINK_GOOGLE_OS = 10;

export const COLUNAS_PLANILHA_PARADAS_OS = [
  "Sequência",
  "Tipo (Coleta/Entrega/Retorno)",
  "Nome Local",
  "CEP",
  "Logradouro",
  "Número",
  "Complemento",
  "Bairro",
  "Cidade",
  "UF",
  "Ponto de Referência / Portaria",
  "Setor",
  "Responsável",
  "Telefone",
  "Ramal",
  "E-mail",
  "Canal",
  "Janela Início",
  "Janela Fim",
  "Observação",
  "Latitude",
  "Longitude",
  "Link Google Maps",
  "Link Waze",
] as const;

const texto = (valor: unknown): string =>
  valor === null || valor === undefined ? "" : String(valor).trim();

const normalizar = (valor: unknown): string =>
  texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const normalizarCabecalho = (chave: string): string =>
  normalizar(chave)
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

export const tipoEhColetaOS = (tipo?: string | null): boolean => {
  const t = normalizar(tipo);
  return t === "coleta" || t === "coleta_reversa" || t === "origem";
};

export const tipoEhEntregaOS = (tipo?: string | null): boolean => {
  const t = normalizar(tipo);
  return t === "entrega" || t === "entrega_retirada" || t === "destino" || t === "delivery";
};

export function rotuloTipoParada(tipo?: string | null): string {
  const t = normalizar(tipo);
  if (t === "coleta") return "Coleta";
  if (t === "coleta_reversa") return "Coleta Reversa";
  if (t === "entrega") return "Entrega";
  if (t === "entrega_retirada") return "Entrega e Retirada";
  if (t === "retorno") return "Retorno";
  if (t === "apoio") return "Apoio Operacional";
  if (t === "devolucao") return "Devolução";
  if (t === "origem") return "Coleta";
  if (t === "destino" || t === "delivery") return "Entrega";
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Entrega";
}

export function normalizarTipoParada(valor: unknown, fallback: OSEndereco["tipo"] = "entrega"): OSEndereco["tipo"] {
  const t = normalizar(valor);
  if (!t) return fallback;
  if (/coleta.*reversa|reversa.*coleta/.test(t)) return "coleta_reversa";
  if (/entrega.*retirada|retirada.*entrega/.test(t)) return "entrega_retirada";
  if (/coleta|retirada|origem|pickup/.test(t)) return "coleta";
  if (/entrega|destino|delivery|entrega final/.test(t)) return "entrega";
  if (/retorno|volta|return/.test(t)) return "retorno";
  if (/apoio/.test(t)) return "apoio";
  if (/devolu|reversa/.test(t)) return "devolucao";
  if (/parada/.test(t)) return "parada";
  return fallback;
}

export function criarEnderecoOSVazio(
  tipo: OSEndereco["tipo"] = "entrega",
  sequencia = 1
): OSEndereco {
  return {
    sequencia,
    ordem: sequencia,
    tipo,
    nomeLocal: "",
    setor: "",
    responsavel: "",
    telefone: "",
    email: "",
    ramal: "",
    enviarWhatsApp: false,
    notificarWhatsApp: false,
    telefoneRastreio: "",
    observacaoPonto: "",
    endereco: "",
    cep: "",
    logradouro: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
    referencia: "",
    instrucoes: "",
    contato: "",
    janelaInicio: "",
    janelaFim: "",
    agendamento: false,
    statusPonto: "pendente",
    observacoes: "",
    portaria: "",
    doca: "",
    procedimentoEntrada: "",
    procedimentoSaida: "",
    estacionamento: "",
    documentoNecessario: "",
    codigoAcesso: "",
    exigenciaEpi: false,
    exigeAjudante: false,
    restricaoVeiculo: "",
    restricaoAltura: "",
    outrasRestricoes: "",
    horarioLimite: "",
    dataPrevista: "",
    recebedorPrevisto: "",
    contatoNome: "",
    contatoTelefone: "",
    latitude: undefined,
    longitude: undefined,
    enderecoFormatado: "",
  };
}

export function paradaTemConteudo(e?: Partial<OSEndereco> | null): boolean {
  if (!e) return false;
  return Boolean(
    texto(e.nomeLocal) ||
      texto(e.endereco) ||
      texto(e.logradouro) ||
      texto(e.cep) ||
      texto(e.numero) ||
      texto(e.bairro) ||
      texto(e.cidade) ||
      texto(e.referencia) ||
      texto(e.instrucoes) ||
      texto(e.observacaoPonto) ||
      texto(e.contatoNome) ||
      texto(e.telefone) ||
      texto(e.email)
  );
}

export function paradaComEndereco(e?: Partial<OSEndereco> | null): boolean {
  if (!e) return false;
  return Boolean(
    texto(e.endereco) || texto(e.logradouro) || texto(e.cep) || texto(e.cidade)
  );
}

/**
 * Insere uma nova parada respeitando a regra existente: RETORNO permanece
 * sempre como a última parada (a nova entra antes dele quando houver retorno).
 */
export function inserirParadaAntesDoRetorno(enderecos: OSEndereco[], novaParada: OSEndereco): {
  paradas: OSEndereco[];
  posicaoInsercao: number;
} {
  const atual = enderecos || [];
  const idxRetorno = atual.findIndex((e) => e.tipo === "retorno");
  const posicaoInsercao = idxRetorno >= 0 ? idxRetorno : atual.length;
  const comNova = [
    ...atual.slice(0, posicaoInsercao),
    novaParada,
    ...atual.slice(posicaoInsercao),
  ];
  return {
    paradas: normalizarSequenciaParadasOS(comNova),
    posicaoInsercao,
  };
}

export function normalizarSequenciaParadasOS(enderecos: OSEndereco[]): OSEndereco[] {
  return (enderecos || []).map((e, idx) => ({
    ...e,
    sequencia: idx + 1,
    ordem: idx + 1,
  }));
}

export function pontoReferenciaPortaria(e: Partial<OSEndereco>): string {
  const ref = texto(e.referencia);
  const portaria = texto(e.portaria);
  if (ref && portaria) {
    if (normalizar(ref).includes("portaria")) return ref;
    return `${ref} • Portaria: ${portaria}`;
  }
  return ref || (portaria ? `Portaria: ${portaria}` : "");
}

export function observacaoParadaOS(e: Partial<OSEndereco>): string {
  return texto(e.instrucoes) || texto(e.observacaoPonto) || texto(e.observacoes);
}

export function montarEnderecoParadaOS(e: Partial<OSEndereco>): string {
  const cidadeUf = [texto(e.cidade), texto(e.estado)].filter(Boolean).join("/");
  const partes = [
    texto(e.logradouro) || texto(e.endereco),
    texto(e.numero),
    texto(e.complemento),
    texto(e.bairro),
    cidadeUf,
    texto(e.cep),
  ].filter(Boolean);
  return partes.join(", ");
}

export function queryMapsParadaOS(e: Partial<OSEndereco>): string {
  const query = [
    texto(e.logradouro) || texto(e.endereco),
    texto(e.numero),
    texto(e.complemento),
    texto(e.bairro),
    texto(e.cidade),
    texto(e.estado),
    texto(e.cep),
  ]
    .filter(Boolean)
    .join(", ");
  return query || texto(e.nomeLocal) || texto(e.contatoNome);
}

export function linkGoogleMapsParadaOS(e: Partial<OSEndereco>): string {
  const q = queryMapsParadaOS(e);
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export function linkWazeParadaOS(e: Partial<OSEndereco>): string {
  const q = queryMapsParadaOS(e);
  return `https://waze.com/ul?q=${encodeURIComponent(q)}&navigate=yes`;
}

export interface ParteLinkItinerarioOS {
  parte: number;
  totalPartes: number;
  enderecos: OSEndereco[];
  url: string;
}

export function gerarLinksGoogleMapsItinerario(enderecos: OSEndereco[]): ParteLinkItinerarioOS[] {
  const lista = (enderecos || []).filter((e) => Boolean(queryMapsParadaOS(e)));
  if (lista.length === 0) return [];
  if (lista.length === 1) {
    return [
      {
        parte: 1,
        totalPartes: 1,
        enderecos: lista,
        url: linkGoogleMapsParadaOS(lista[0]),
      },
    ];
  }

  const totalPartes = Math.ceil(lista.length / MAX_PARADAS_POR_LINK_GOOGLE_OS);
  const partes: ParteLinkItinerarioOS[] = [];
  for (let i = 0; i < lista.length; i += MAX_PARADAS_POR_LINK_GOOGLE_OS) {
    const bloco = lista.slice(i, i + MAX_PARADAS_POR_LINK_GOOGLE_OS);
    const parte = Math.floor(i / MAX_PARADAS_POR_LINK_GOOGLE_OS) + 1;
    const origemTexto = i === 0 ? queryMapsParadaOS(bloco[0]) : queryMapsParadaOS(lista[i - 1]);
    const destino = queryMapsParadaOS(bloco[bloco.length - 1]);
    const waypoints = bloco.slice(0, -1).map((e) => queryMapsParadaOS(e)).filter(Boolean);
    const params = new URLSearchParams();
    params.set("api", "1");
    params.set("origin", origemTexto);
    params.set("destination", destino);
    if (waypoints.length > 0) params.set("waypoints", waypoints.join("|"));
    params.set("travelmode", "driving");
    partes.push({
      parte,
      totalPartes,
      enderecos: bloco,
      url: `https://www.google.com/maps/dir/?${params.toString()}`,
    });
  }
  return partes;
}

export function criarLinhasPlanilhaParadasOS(
  enderecos: OSEndereco[]
): Array<Record<string, string | number>> {
  const lista = (enderecos || []).filter(paradaTemConteudo);
  return lista.map((e, idx) => ({
    "Sequência": idx + 1,
    "Tipo (Coleta/Entrega/Retorno)": rotuloTipoParada(e.tipo),
    "Nome Local": texto(e.nomeLocal),
    CEP: texto(e.cep),
    Logradouro: texto(e.logradouro) || texto(e.endereco),
    "Número": texto(e.numero),
    Complemento: texto(e.complemento),
    Bairro: texto(e.bairro),
    Cidade: texto(e.cidade),
    UF: texto(e.estado),
    "Ponto de Referência / Portaria": pontoReferenciaPortaria(e),
    Setor: texto(e.setor),
    "Responsável": texto(e.responsavel),
    Telefone: texto(e.telefone),
    Ramal: texto(e.ramal),
    "E-mail": texto(e.email),
    Canal: e.enviarWhatsApp ? "WhatsApp" : "Email",
    "Janela Início": texto(e.janelaInicio),
    "Janela Fim": texto(e.janelaFim),
    "Observação": observacaoParadaOS(e),
    Latitude: typeof e.latitude === "number" && Number.isFinite(e.latitude) ? e.latitude : "",
    Longitude: typeof e.longitude === "number" && Number.isFinite(e.longitude) ? e.longitude : "",
    "Link Google Maps": linkGoogleMapsParadaOS(e),
    "Link Waze": linkWazeParadaOS(e),
  }));
}

export function criarWorkbookParadasOS(enderecos: OSEndereco[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const linhas = criarLinhasPlanilhaParadasOS(enderecos);
  const ws = linhas.length
    ? XLSX.utils.json_to_sheet(linhas, { header: [...COLUNAS_PLANILHA_PARADAS_OS] })
    : XLSX.utils.aoa_to_sheet([[...COLUNAS_PLANILHA_PARADAS_OS]]);
  ws["!cols"] = COLUNAS_PLANILHA_PARADAS_OS.map((col) => ({
    wch: ["Logradouro", "Link Google Maps", "Link Waze", "Observação"].includes(col)
      ? 38
      : ["Ponto de Referência / Portaria", "Nome Local", "Complemento"].includes(col)
        ? 28
        : 14,
  }));
  XLSX.utils.book_append_sheet(wb, ws, "Rotas e Paradas");
  return wb;
}

export function gerarCsvParadasOS(enderecos: OSEndereco[]): string {
  const linhas = criarLinhasPlanilhaParadasOS(enderecos);
  const csvCell = (valor: unknown) => `"${String(valor ?? "").replace(/"/g, '""')}"`;
  const saida = [[...COLUNAS_PLANILHA_PARADAS_OS].map(csvCell).join(";")];
  for (const linha of linhas) {
    saida.push(
      COLUNAS_PLANILHA_PARADAS_OS.map((col) => csvCell(linha[col] ?? "")).join(";")
    );
  }
  return `\uFEFF${saida.join("\r\n")}`;
}

function baixarBlob(conteudo: BlobPart, nome: string, mime: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([conteudo], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = nome;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function baixarXlsxParadasOS(enderecos: OSEndereco[], nomeArquivo?: string): void {
  const wb = criarWorkbookParadasOS(enderecos);
  const arquivo = nomeArquivo || `itinerario-os-${new Date().toISOString().slice(0, 10)}.xlsx`;
  if (typeof document !== "undefined") {
    const dados = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    baixarBlob(
      dados,
      arquivo,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    return;
  }
  XLSX.writeFile(wb, arquivo);
}

export function baixarCsvParadasOS(enderecos: OSEndereco[], nomeArquivo?: string): void {
  const arquivo = nomeArquivo || `itinerario-os-${new Date().toISOString().slice(0, 10)}.csv`;
  baixarBlob(gerarCsvParadasOS(enderecos), arquivo, "text/csv;charset=utf-8;");
}

export function criarModeloPlanilhaParadasOS(): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const exemplo = [
    {
      "Sequência": 1,
      "Tipo (Coleta/Entrega/Retorno)": "Coleta",
      "Nome Local": "CD Matriz",
      CEP: "01310-100",
      Logradouro: "Av. Paulista",
      "Número": "1000",
      Complemento: "Portão B",
      Bairro: "Bela Vista",
      Cidade: "São Paulo",
      UF: "SP",
      "Ponto de Referência / Portaria": "Portaria de cargas",
      Setor: "Logística",
      "Responsável": "Maria",
      Telefone: "11999999999",
      Ramal: "204",
      "E-mail": "logistica@cliente.com.br",
      Canal: "WhatsApp",
      "Janela Início": "08:00",
      "Janela Fim": "12:00",
      "Observação": "Documento com o motorista",
      Latitude: -23.5614,
      Longitude: -46.6559,
      "Link Google Maps": "",
      "Link Waze": "",
    },
    {
      "Sequência": 2,
      "Tipo (Coleta/Entrega/Retorno)": "Entrega",
      "Nome Local": "Loja Centro",
      CEP: "01001-000",
      Logradouro: "Rua das Flores",
      "Número": "123",
      Complemento: "Sala 5",
      Bairro: "Centro",
      Cidade: "São Paulo",
      UF: "SP",
      "Ponto de Referência / Portaria": "Recepção",
      Setor: "Compras",
      "Responsável": "João",
      Telefone: "11888888888",
      Ramal: "",
      "E-mail": "joao@cliente.com.br",
      Canal: "Email",
      "Janela Início": "13:00",
      "Janela Fim": "18:00",
      "Observação": "Entregar na recepção",
      Latitude: "",
      Longitude: "",
      "Link Google Maps": "",
      "Link Waze": "",
    },
  ];
  const ws = XLSX.utils.json_to_sheet(exemplo, { header: [...COLUNAS_PLANILHA_PARADAS_OS] });
  ws["!cols"] = COLUNAS_PLANILHA_PARADAS_OS.map(() => ({ wch: 22 }));
  XLSX.utils.book_append_sheet(wb, ws, "Modelo");
  const instrucoes = [
    ["Campo", "Como preencher"],
    ["Tipo (Coleta/Entrega/Retorno)", "Use Coleta, Entrega, Retorno, Entrega e Retirada, Apoio ou Devolução"],
    ["CEP / Logradouro / Número / Complemento / Bairro / Cidade / UF", "Endereço completo da parada"],
    ["Ponto de Referência / Portaria", "Referência, portaria, doca ou instrução de acesso"],
    ["Nome Local / Setor / Responsável / Telefone / Ramal / E-mail / Canal", "Dados de contato do local"],
    ["Janela Início / Janela Fim", "Horário no formato HH:MM (opcional)"],
    ["Observação", "Observação da Parada (vai para o App e WhatsApp)"],
    ["Ordem", "As linhas são importadas na ordem da planilha; use ↑/↓ ou Ir para # depois para ajustar"],
  ];
  const wsInstr = XLSX.utils.aoa_to_sheet(instrucoes);
  wsInstr["!cols"] = [{ wch: 58 }, { wch: 90 }];
  XLSX.utils.book_append_sheet(wb, wsInstr, "Instrucoes");
  return wb;
}

export function baixarModeloPlanilhaParadasOS(): void {
  const wb = criarModeloPlanilhaParadasOS();
  const arquivo = "modelo-itinerario-os.xlsx";
  if (typeof document !== "undefined") {
    const dados = XLSX.write(wb, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    baixarBlob(
      dados,
      arquivo,
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    return;
  }
  XLSX.writeFile(wb, arquivo);
}

const ALIASES_PARADA_NORM: Record<string, string[]> = {
  tipo: ["tipo", "tipo_coleta_entrega_retorno", "tipo_coleta_entrega_retorno", "tipo_parada"],
  nome_local: ["nome_local","nome local","local","nome","destinatario","nome_destinatario","recebedor","ponto"],
  cep: ["cep","codigo_postal","zip","zipcode"],
  logradouro: ["logradouro","rua","avenida","endereco","endereco_completo","address"],
  numero: ["numero","num","n","no","numero_endereco"],
  complemento: ["complemento","compl","apto","apartamento"],
  bairro: ["bairro","neighborhood"],
  cidade: ["cidade","municipio","city","localidade"],
  uf: ["uf","estado","state"],
  referencia: ["ponto_de_referencia_portaria","ponto_referencia_portaria","ponto_de_referencia","ponto_referencia","referencia","ponto_de_referencia_portaria"],
  portaria: ["portaria"],
  setor: ["setor"],
  responsavel: ["responsavel"],
  telefone: ["telefone","celular","fone","whatsapp","contato","telefone_contato"],
  ramal: ["ramal"],
  email: ["email","e_mail"],
  canal: ["canal","channel"],
  janela_inicio: ["janela_inicio","janela_inicio","horario_inicio","inicio"],
  janela_fim: ["janela_fim","horario_fim","fim"],
  janela: ["janela","janela_operacional","horario"],
  observacao: ["observacao","observacoes","instrucoes","obs","observacao_parada"],
  observacao_ponto: ["observacao_ponto","observacao_ponto"],
  latitude: ["latitude","lat"],
  longitude: ["longitude","lng","lon"],
};

const ALIASES_PARADA: Record<string, string[]> = Object.fromEntries(
  Object.entries(ALIASES_PARADA_NORM).map(([campo, aliases]) => [
    campo,
    aliases.map((a) => normalizarCabecalho(a)),
  ])
);

function valorDaLinha(normalizada: Record<string, unknown>, campo: string): string {
  const aliases = ALIASES_PARADA[campo] || [campo];
  for (const alias of aliases) {
    const valor = normalizada[alias];
    if (valor !== undefined && valor !== null && String(valor).trim() !== "") {
      return String(valor).trim();
    }
  }
  return "";
}

function normalizarLinha(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row || {})) {
    const chave = normalizarCabecalho(k);
    if (!(chave in out) || out[chave] === "") out[chave] = v;
  }
  return out;
}

export function chaveParadaOS(e: Partial<OSEndereco>): string {
  return [
    normalizar(e.tipo),
    normalizar(e.nomeLocal),
    texto(e.cep).replace(/\D/g, ""),
    normalizar(e.logradouro || e.endereco),
    normalizar(e.numero),
    normalizar(e.complemento),
    normalizar(e.bairro),
    normalizar(e.cidade),
  ].join("|");
}

function linhaParaEnderecoOS(row: Record<string, unknown>, idx: number): OSEndereco {
  const n = normalizarLinha(row);
  const tipo = normalizarTipoParada(valorDaLinha(n, "tipo"), "entrega");
  const nomeLocal = valorDaLinha(n, "nome_local");
  const cep = valorDaLinha(n, "cep");
  const logradouro = valorDaLinha(n, "logradouro");
  const numero = valorDaLinha(n, "numero");
  const complemento = valorDaLinha(n, "complemento");
  const bairro = valorDaLinha(n, "bairro");
  const cidade = valorDaLinha(n, "cidade");
  const estado = valorDaLinha(n, "uf").toUpperCase();
  const responsavel = valorDaLinha(n, "responsavel");
  const telefone = valorDaLinha(n, "telefone");
  const email = valorDaLinha(n, "email");
  const setor = valorDaLinha(n, "setor");
  const ramal = valorDaLinha(n, "ramal");
  const canal = valorDaLinha(n, "canal");

  let referencia = valorDaLinha(n, "referencia");
  let portaria = valorDaLinha(n, "portaria");
  if (referencia && /portaria\s*[:-]/i.test(referencia)) {
    const m = /^(.*?)(?:\s*[•|]\s*)?portaria\s*[:-]\s*(.+)$/i.exec(referencia);
    if (m) {
      referencia = m[1].replace(/[•|]\s*$/, "").trim();
      portaria = portaria || m[2].trim();
    }
  }

  let janelaInicio = valorDaLinha(n, "janela_inicio");
  let janelaFim = valorDaLinha(n, "janela_fim");
  if (!janelaInicio && !janelaFim) {
    const janela = valorDaLinha(n, "janela");
    if (janela) {
      const sep = separarJanelaHorario(janela);
      janelaInicio = sep.inicio;
      janelaFim = sep.fim;
    }
  }

  const obs = valorDaLinha(n, "observacao");
  const obsPonto = valorDaLinha(n, "observacao_ponto");
  const latRaw = valorDaLinha(n, "latitude").replace(",", ".");
  const lngRaw = valorDaLinha(n, "longitude").replace(",", ".");
  const lat = latRaw ? Number(latRaw) : NaN;
  const lng = lngRaw ? Number(lngRaw) : NaN;
  const endereco = [logradouro, numero, complemento, bairro, cidade, estado]
    .filter(Boolean)
    .join(", ");
  const base = criarEnderecoOSVazio(tipo, idx + 1);
  const nomeLocalFinal = nomeLocal || logradouro || bairro || "";

  return {
    ...base,
    tipo,
    sequencia: idx + 1,
    ordem: idx + 1,
    nomeLocal: nomeLocalFinal,
    cep,
    logradouro,
    numero,
    complemento,
    bairro,
    cidade,
    estado,
    referencia,
    portaria,
    setor,
    responsavel,
    telefone,
    ramal,
    email,
    enviarWhatsApp: /whats/i.test(canal),
    janelaInicio,
    janelaFim,
    instrucoes: obs || obsPonto,
    observacaoPonto: obsPonto || obs,
    observacoes: obsPonto || "",
    contato: responsavel || nomeLocalFinal,
    contatoNome: responsavel || nomeLocalFinal,
    contatoTelefone: telefone,
    endereco,
    enderecoFormatado: endereco,
    latitude: temCoordenadaValida(lat, lng) ? lat : undefined,
    longitude: temCoordenadaValida(lat, lng) ? lng : undefined,
  } as OSEndereco;
}

export interface ResultadoImportacaoParadasOS {
  paradas: OSEndereco[];
  totalLinhas: number;
  linhasValidas: number;
  linhasIgnoradas: number;
  duplicatasIgnoradas: number;
  avisos: string[];
}

export function parsePlanilhaParadasOS(rows: Record<string, unknown>[]): ResultadoImportacaoParadasOS {
  const paradas: OSEndereco[] = [];
  const vistos = new Set<string>();
  const avisos: string[] = [];
  let totalLinhas = 0;
  let linhasIgnoradas = 0;
  let duplicatasIgnoradas = 0;

  (rows || []).forEach((row, idx) => {
    const temAlgumValor = Object.values(row || {}).some((v) => String(v ?? "").trim() !== "");
    if (!temAlgumValor) return;
    totalLinhas++;

    const parada = linhaParaEnderecoOS(row, idx);
    const enderecoOk =
      Boolean(texto(parada.logradouro) || texto(parada.endereco) || texto(parada.cep) || texto(parada.cidade));
    if (!enderecoOk) {
      linhasIgnoradas++;
      avisos.push(`Linha ${idx + 1}: ignorada (sem logradouro/endereço/CEP/cidade).`);
      return;
    }
    if (!texto(parada.cep)) avisos.push(`Linha ${idx + 1}: CEP ausente.`);
    if (!texto(parada.logradouro) && !texto(parada.endereco)) {
      avisos.push(`Linha ${idx + 1}: Logradouro/endereço ausente.`);
    }
    if (!texto(parada.cidade)) avisos.push(`Linha ${idx + 1}: Cidade ausente.`);

    const chave = chaveParadaOS(parada);
    if (vistos.has(chave)) {
      duplicatasIgnoradas++;
      avisos.push(`Linha ${idx + 1}: duplicata ignorada (${parada.nomeLocal || parada.logradouro || parada.cep}).`);
      return;
    }
    vistos.add(chave);
    paradas.push(parada);
  });

  return {
    paradas: normalizarSequenciaParadasOS(paradas),
    totalLinhas,
    linhasValidas: paradas.length,
    linhasIgnoradas,
    duplicatasIgnoradas,
    avisos,
  };
}

export function extrairLinhasDeWorkbook(wb: XLSX.WorkBook): Record<string, unknown>[] {
  if (!wb || !Array.isArray(wb.SheetNames) || wb.SheetNames.length === 0) return [];
  const sheetName = wb.SheetNames.find((n) => normalizar(n) !== "instrucoes") || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  return XLSX.utils.sheet_to_json(ws, { defval: "" }) as Record<string, unknown>[];
}

export function parsePlanilhaParadasOSDeConteudo(
  conteudo: ArrayBuffer | Uint8Array | string
): ResultadoImportacaoParadasOS {
  const wb =
    typeof conteudo === "string"
      ? XLSX.read(conteudo, { type: "string" })
      : XLSX.read(conteudo, { type: "array" });
  return parsePlanilhaParadasOS(extrairLinhasDeWorkbook(wb));
}

export async function lerPlanilhaParadasOS(
  file: File
): Promise<{ linhas: Record<string, unknown>[]; nomeArquivo: string }> {
  const nome = String(file?.name || "").toLowerCase();
  let wb: XLSX.WorkBook;
  if (nome.endsWith(".csv") || nome.endsWith(".txt")) {
    const textoArquivo = typeof file.text === "function"
      ? await file.text()
      : await new Response(file).text();
    wb = XLSX.read(textoArquivo, { type: "string" });
  } else {
    const buffer = typeof file.arrayBuffer === "function"
      ? await file.arrayBuffer()
      : await new Response(file).arrayBuffer();
    wb = XLSX.read(buffer, { type: "array" });
  }
  return { linhas: extrairLinhasDeWorkbook(wb), nomeArquivo: file?.name || "planilha" };
}

export function inserirParadasAntesDoRetorno(
  existentes: OSEndereco[],
  novas: OSEndereco[]
): OSEndereco[] {
  const base = [...(existentes || [])];
  const semRetorno = base.filter((e) => normalizar(e.tipo) !== "retorno");
  const retornos = base.filter((e) => normalizar(e.tipo) === "retorno");
  const novasNaoRetorno = (novas || []).filter((e) => normalizar(e.tipo) !== "retorno");
  const novosRetornos = (novas || []).filter((e) => normalizar(e.tipo) === "retorno");
  return normalizarSequenciaParadasOS([
    ...semRetorno,
    ...novasNaoRetorno,
    ...retornos,
    ...novosRetornos,
  ]);
}

export function aplicarImportacaoParadasOS(
  existentes: OSEndereco[],
  novas: OSEndereco[],
  modo: "adicionar" | "substituir"
): { paradas: OSEndereco[]; inseridas: number; duplicatasIgnoradas: number } {
  if (modo === "substituir") {
    const normalizadas = normalizarSequenciaParadasOS(novas || []);
    return { paradas: normalizadas, inseridas: normalizadas.length, duplicatasIgnoradas: 0 };
  }
  const chaves = new Set((existentes || []).map(chaveParadaOS));
  const filtradas: OSEndereco[] = [];
  let duplicatasIgnoradas = 0;
  for (const p of novas || []) {
    const k = chaveParadaOS(p);
    if (chaves.has(k)) {
      duplicatasIgnoradas++;
      continue;
    }
    chaves.add(k);
    filtradas.push(p);
  }
  return {
    paradas: inserirParadasAntesDoRetorno(existentes || [], filtradas),
    inseridas: filtradas.length,
    duplicatasIgnoradas,
  };
}

export function moverParadaNaLista(
  enderecos: OSEndereco[],
  deIdx: number,
  paraIdx: number
): OSEndereco[] {
  const base = [...(enderecos || [])];
  if (deIdx < 0 || deIdx >= base.length) return normalizarSequenciaParadasOS(base);
  const destino = Math.max(0, Math.min(base.length - 1, paraIdx));
  if (destino === deIdx) return normalizarSequenciaParadasOS(base);
  const [item] = base.splice(deIdx, 1);
  base.splice(destino, 0, item);
  return normalizarSequenciaParadasOS(base);
}

export function moverParadaPasso(
  enderecos: OSEndereco[],
  idx: number,
  delta: number
): OSEndereco[] | null {
  const destino = idx + delta;
  if (idx < 0 || idx >= (enderecos || []).length) return null;
  if (destino < 0 || destino >= (enderecos || []).length) return null;
  return moverParadaNaLista(enderecos, idx, destino);
}

export function duplicarParadaNaLista(enderecos: OSEndereco[], idx: number): OSEndereco[] {
  const base = [...(enderecos || [])];
  const original = base[idx];
  if (!original || normalizar(original.tipo) === "retorno") {
    return normalizarSequenciaParadasOS(base);
  }
  const copia: OSEndereco = {
    ...JSON.parse(JSON.stringify(original)),
    id: undefined,
    nomeLocal: original.nomeLocal ? `${original.nomeLocal} (cópia)` : original.nomeLocal,
  };
  const novaLista = [...base.slice(0, idx + 1), copia, ...base.slice(idx + 1)];
  return inserirParadasAntesDoRetorno(
    novaLista.filter((_, i) => i !== idx + 1),
    [copia]
  );
}

export function primeiraParadaEhColeta(enderecos: OSEndereco[]): boolean {
  const primeira = (enderecos || [])[0];
  return Boolean(primeira && tipoEhColetaOS(primeira.tipo));
}

export function voltarColetaParaPrimeira(enderecos: OSEndereco[]): OSEndereco[] {
  const base = [...(enderecos || [])];
  if (base.length === 0) return [];
  const idxColeta = base.findIndex((e) => tipoEhColetaOS(e.tipo));
  if (idxColeta >= 0) return moverParadaNaLista(base, idxColeta, 0);
  base[0] = { ...base[0], tipo: "coleta" };
  return normalizarSequenciaParadasOS(base);
}

export function retornoEstaNoFinal(enderecos: OSEndereco[]): boolean {
  const base = enderecos || [];
  if (!base.some((e) => normalizar(e.tipo) === "retorno")) return true;
  return normalizar(base[base.length - 1]?.tipo) === "retorno";
}

export function moverRetornosParaFinal(enderecos: OSEndereco[]): OSEndereco[] {
  const base = [...(enderecos || [])];
  const semRetorno = base.filter((e) => normalizar(e.tipo) !== "retorno");
  const retornos = base.filter((e) => normalizar(e.tipo) === "retorno");
  return normalizarSequenciaParadasOS([...semRetorno, ...retornos]);
}

export interface ResultadoTextoOS {
  paradas: OSEndereco[];
  duplicatasIgnoradas: number;
  rotasDetectadas: string[];
  origem: ReturnType<typeof parseTextoRoteirizador>["origem"];
}

export function parseTextoWhatsAppParaEnderecosOS(textoColado: string): ResultadoTextoOS {
  const res = parseTextoRoteirizador(textoColado || "");
  const paradas: OSEndereco[] = [];

  if (res.origem) {
    const o = res.origem;
    const endereco = o.enderecoCompleto || [o.logradouro, o.numero, o.bairro, o.cidade, o.uf].filter(Boolean).join(", ");
    const base = criarEnderecoOSVazio("coleta", 1);
    paradas.push({
      ...base,
      tipo: "coleta",
      nomeLocal: o.rotulo || o.bairro || "Origem / Retirada",
      cep: o.cep || o.cepDigitos || "",
      logradouro: o.logradouro || o.bairro || "",
      numero: o.numero || "",
      complemento: o.complemento || "",
      bairro: o.bairro || "",
      cidade: o.cidade || "",
      estado: o.uf || "",
      endereco,
      enderecoFormatado: endereco,
      contatoNome: o.rotulo || "",
      contato: o.rotulo || "",
    });
  }

  res.paradas.forEach((p) => {
    const endereco = p.enderecoCompleto || [p.logradouro, p.numero, p.complemento, p.bairro, p.cidade, p.uf].filter(Boolean).join(", ");
    const base = criarEnderecoOSVazio("entrega", paradas.length + 1);
    paradas.push({
      ...base,
      tipo: "entrega",
      nomeLocal: p.contato || "",
      cep: p.cep || p.cepDigitos || "",
      logradouro: p.logradouro || "",
      numero: p.numero || "",
      complemento: p.complemento || "",
      bairro: p.bairro || "",
      cidade: p.cidade || "",
      estado: p.uf || "",
      referencia: "",
      instrucoes: p.observacao || "",
      observacaoPonto: p.observacao || "",
      contato: p.contato || "",
      contatoNome: p.contato || "",
      responsavel: p.contato || "",
      endereco,
      enderecoFormatado: endereco,
    });
  });

  return {
    paradas: normalizarSequenciaParadasOS(paradas),
    duplicatasIgnoradas: res.duplicatasIgnoradas,
    rotasDetectadas: res.rotasDetectadas,
    origem: res.origem,
  };
}

function coordenadaAproximadaParada(e: Partial<OSEndereco>): { latitude: number; longitude: number } {
  if (temCoordenadaValida(e.latitude, e.longitude)) {
    return { latitude: Number(e.latitude), longitude: Number(e.longitude) };
  }
  const cidadeNorm = normalizar(e.cidade);
  if (cidadeNorm && cidadeNorm !== "sao paulo" && cidadeNorm !== "sp") {
    return obterCentroideAproximado(e.cidade || "", e.estado || "", e.cep || "");
  }
  const pref = Number(texto(e.cep).replace(/\D/g, "").slice(0, 2));
  if (Number.isFinite(pref) && pref > 0) {
    if (pref >= 10 && pref <= 15) return { latitude: -23.5505, longitude: -46.6333 };
    if (pref >= 20 && pref <= 29) return { latitude: -23.47, longitude: -46.62 };
    if (pref >= 30 && pref <= 39) return { latitude: -23.54, longitude: -46.47 };
    if (pref >= 40 && pref <= 49) return { latitude: -23.62, longitude: -46.70 };
    if (pref >= 50 && pref <= 59) return { latitude: -23.57, longitude: -46.70 };
    if (pref >= 60 && pref <= 69) return { latitude: -23.50, longitude: -46.85 };
    if (pref >= 70 && pref <= 79) return { latitude: -23.47, longitude: -46.62 };
    if (pref >= 80 && pref <= 89) return { latitude: -23.52, longitude: -46.45 };
    if (pref >= 90 && pref <= 99) return { latitude: -23.68, longitude: -46.62 };
  }
  return obterCentroideAproximado(e.cidade || "", e.estado || "", e.cep || "");
}

export interface DistanciaTempoItinerario {
  distanciaKm: number;
  tempoMin: number;
  origemCalculo: "mapbox" | "osrm" | "estimativa_local";
  rotulo: string;
}

export function estimarDistanciaTempoItinerario(
  enderecos: OSEndereco[]
): DistanciaTempoItinerario {
  const lista = enderecos || [];
  if (lista.length === 0) {
    return {
      distanciaKm: 0,
      tempoMin: 0,
      origemCalculo: "estimativa_local",
      rotulo: "Estimado (Haversine × 1,28)",
    };
  }
  let distancia = 0;
  for (let i = 1; i < lista.length; i++) {
    const a = coordenadaAproximadaParada(lista[i - 1]);
    const b = coordenadaAproximadaParada(lista[i]);
    distancia += calcularDistanciaHaversine(a.latitude, a.longitude, b.latitude, b.longitude);
  }
  const km = distancia > 0.05 ? distancia * 1.28 : Math.max(0.5, lista.length * 0.5);
  const tempoDeslocamento = (km / 28) * 60;
  const tempoServico = lista.length * 10;
  return {
    distanciaKm: Math.round(km * 10) / 10,
    tempoMin: Math.round(tempoDeslocamento + tempoServico),
    origemCalculo: "estimativa_local",
    rotulo: "Estimado (Haversine × 1,28)",
  };
}

export async function calcularDistanciaTempoItinerarioAsync(
  enderecos: OSEndereco[]
): Promise<DistanciaTempoItinerario> {
  const lista = enderecos || [];
  const comCoords = lista.filter((e) => temCoordenadaValida(e.latitude, e.longitude));
  if (comCoords.length < 2) return estimarDistanciaTempoItinerario(lista);
  try {
    const calc = await calcularDistanciaTempoRota(
      lista.map((e) => ({ latitude: e.latitude, longitude: e.longitude })),
      undefined,
      { comRetorno: false }
    );
    const rotulo =
      calc.origemCalculo === "mapbox"
        ? "Mapbox Directions"
        : calc.origemCalculo === "osrm"
          ? "OSRM (malha real)"
          : "Estimado (Haversine × 1,28)";
    return {
      distanciaKm: calc.distanciaTotalKm,
      tempoMin: calc.tempoTotalMinutos,
      origemCalculo: calc.origemCalculo,
      rotulo,
    };
  } catch {
    return estimarDistanciaTempoItinerario(lista);
  }
}

export function otimizarSequenciaParadasOS(enderecos: OSEndereco[]): OSEndereco[] {
  const lista = normalizarSequenciaParadasOS(enderecos || []);
  if (lista.length <= 1) return lista;
  const retornos = lista.filter((e) => normalizar(e.tipo) === "retorno");
  const trabalho = lista.filter((e) => normalizar(e.tipo) !== "retorno");
  if (trabalho.length <= 1) return normalizarSequenciaParadasOS([...trabalho, ...retornos]);

  const idxColeta = trabalho.findIndex((e) => tipoEhColetaOS(e.tipo));
  const idxInicio = idxColeta >= 0 ? idxColeta : 0;
  const inicio = trabalho[idxInicio];
  const restantes = trabalho.filter((_, i) => i !== idxInicio);
  const ordenados: OSEndereco[] = [inicio];
  let atual = coordenadaAproximadaParada(inicio);

  while (restantes.length > 0) {
    let melhorIdx = 0;
    let melhorDist = Infinity;
    for (let i = 0; i < restantes.length; i++) {
      const c = coordenadaAproximadaParada(restantes[i]);
      const d = calcularDistanciaHaversine(atual.latitude, atual.longitude, c.latitude, c.longitude);
      if (d < melhorDist) {
        melhorDist = d;
        melhorIdx = i;
      }
    }
    const escolhido = restantes.splice(melhorIdx, 1)[0];
    ordenados.push(escolhido);
    atual = coordenadaAproximadaParada(escolhido);
  }

  return normalizarSequenciaParadasOS([...ordenados, ...retornos]);
}

export interface ComparativoOtimizacaoItinerario {
  ordemAtual: OSEndereco[];
  ordemSugerida: OSEndereco[];
  distanciaAntesKm: number;
  tempoAntesMin: number;
  rotuloAntes: string;
  distanciaDepoisKm: number;
  tempoDepoisMin: number;
  rotuloDepois: string;
}

export function compararOtimizacaoItinerario(
  enderecos: OSEndereco[]
): ComparativoOtimizacaoItinerario {
  const atual = normalizarSequenciaParadasOS(enderecos || []);
  const sugerida = otimizarSequenciaParadasOS(atual);
  const antes = estimarDistanciaTempoItinerario(atual);
  const depois = estimarDistanciaTempoItinerario(sugerida);
  return {
    ordemAtual: atual,
    ordemSugerida: sugerida,
    distanciaAntesKm: antes.distanciaKm,
    tempoAntesMin: antes.tempoMin,
    rotuloAntes: antes.rotulo,
    distanciaDepoisKm: depois.distanciaKm,
    tempoDepoisMin: depois.tempoMin,
    rotuloDepois: depois.rotulo,
  };
}

export async function geocodificarParadasOS(
  enderecos: OSEndereco[],
  opcoes?: { limite?: number; onProgress?: (feito: number, total: number) => void }
): Promise<{ enderecos: OSEndereco[]; geocodificadas: number; semCoordenada: number }> {
  const limite = Math.max(1, Number(opcoes?.limite) || 60);
  const saida: OSEndereco[] = [];
  let geocodificadas = 0;
  let semCoordenada = 0;
  let tentativas = 0;

  for (let i = 0; i < (enderecos || []).length; i++) {
    const original = enderecos[i];
    if (temCoordenadaValida(original.latitude, original.longitude)) {
      saida.push(original);
      opcoes?.onProgress?.(i + 1, enderecos.length);
      continue;
    }
    if (tentativas >= limite) {
      saida.push(original);
      semCoordenada++;
      opcoes?.onProgress?.(i + 1, enderecos.length);
      continue;
    }
    const consulta = queryMapsParadaOS(original);
    if (!consulta) {
      saida.push(original);
      semCoordenada++;
      opcoes?.onProgress?.(i + 1, enderecos.length);
      continue;
    }
    tentativas++;
    const coord = await geocodificarEnderecoEmCamadas(consulta);
    if (coord) {
      saida.push({ ...original, latitude: coord.latitude, longitude: coord.longitude });
      geocodificadas++;
    } else {
      saida.push(original);
      semCoordenada++;
    }
    opcoes?.onProgress?.(i + 1, enderecos.length);
  }

  return { enderecos: normalizarSequenciaParadasOS(saida), geocodificadas, semCoordenada };
}

export interface ComparativoOtimizacaoCompleto extends ComparativoOtimizacaoItinerario {
  geocodificadas: number;
  semCoordenada: number;
}

export async function otimizarOrdemItinerarioCompleto(
  enderecos: OSEndereco[],
  opcoes?: { geocodificar?: boolean; onProgress?: (feito: number, total: number) => void }
): Promise<ComparativoOtimizacaoCompleto> {
  let base = normalizarSequenciaParadasOS(enderecos || []);
  let geocodificadas = 0;
  let semCoordenada = 0;
  if (opcoes?.geocodificar !== false) {
    const geo = await geocodificarParadasOS(base, { onProgress: opcoes?.onProgress });
    base = geo.enderecos;
    geocodificadas = geo.geocodificadas;
    semCoordenada = geo.semCoordenada;
  }
  const sugerida = otimizarSequenciaParadasOS(base);
  const [antes, depois] = await Promise.all([
    calcularDistanciaTempoItinerarioAsync(base),
    calcularDistanciaTempoItinerarioAsync(sugerida),
  ]);
  return {
    ordemAtual: base,
    ordemSugerida: sugerida,
    distanciaAntesKm: antes.distanciaKm,
    tempoAntesMin: antes.tempoMin,
    rotuloAntes: antes.rotulo,
    distanciaDepoisKm: depois.distanciaKm,
    tempoDepoisMin: depois.tempoMin,
    rotuloDepois: depois.rotulo,
    geocodificadas,
    semCoordenada,
  };
}

export interface PayloadParadasOSRoteirizador {
  origem: "os";
  osId?: string | null;
  numero?: string | null;
  clienteId?: string | null;
  clienteNome?: string | null;
  origemEndereco?: {
    rotulo?: string;
    cep?: string;
    endereco?: string;
    cidade?: string;
    uf?: string;
    latitude?: number;
    longitude?: number;
  } | null;
  enderecos: OSEndereco[];
  salvoEm: string;
}

export function salvarParadasOSParaRoteirizador(
  enderecos: OSEndereco[],
  meta: {
    osId?: string | null;
    numero?: string | null;
    clienteId?: string | null;
    clienteNome?: string | null;
  } = {}
): number {
  const validas = normalizarSequenciaParadasOS(
    (enderecos || []).filter((e) => paradaComEndereco(e))
  );
  if (validas.length === 0) return 0;
  const coleta = validas.find((e) => tipoEhColetaOS(e.tipo));
  const payload: PayloadParadasOSRoteirizador = {
    origem: "os",
    osId: meta.osId || null,
    numero: meta.numero || null,
    clienteId: meta.clienteId || null,
    clienteNome: meta.clienteNome || null,
    origemEndereco: coleta
      ? {
          rotulo: coleta.nomeLocal || "Origem da OS",
          cep: coleta.cep,
          endereco: coleta.logradouro || coleta.endereco,
          cidade: coleta.cidade,
          uf: coleta.estado,
          latitude: coleta.latitude,
          longitude: coleta.longitude,
        }
      : null,
    enderecos: validas,
    salvoEm: new Date().toISOString(),
  };
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(CHAVE_STORAGE_ROTEIRIZADOR_OS, JSON.stringify(payload));
    }
  } catch {
    // sessionStorage indisponível
  }
  return validas.length;
}

export function consumirParadasOSDoRoteirizador(): PayloadParadasOSRoteirizador | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const bruto = sessionStorage.getItem(CHAVE_STORAGE_ROTEIRIZADOR_OS);
    if (!bruto) return null;
    sessionStorage.removeItem(CHAVE_STORAGE_ROTEIRIZADOR_OS);
    const parsed = JSON.parse(bruto) as PayloadParadasOSRoteirizador;
    if (!parsed || !Array.isArray(parsed.enderecos) || parsed.enderecos.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function enderecosOSToPedidosRoteirizacao(
  enderecos: OSEndereco[],
  meta: {
    osId?: string | null;
    numero?: string | null;
    clienteId?: string | null;
    clienteNome?: string | null;
  } = {}
): PedidoRoteirizacao[] {
  return normalizarSequenciaParadasOS(enderecos || [])
    .filter((e) => paradaComEndereco(e))
    .map((e, idx) => {
      const logradouro = texto(e.logradouro) || texto(e.endereco);
      const cliente = texto(meta.clienteNome) || texto(e.nomeLocal) || "Cliente OS";
      const destinatario =
        texto(e.nomeLocal) || texto(e.contatoNome) || texto(e.responsavel) || `Parada ${idx + 1}`;
      const baseNumero = meta.numero
        ? (/^OS-/i.test(meta.numero) ? meta.numero : `OS-${meta.numero}`)
        : "OS";
      const numeroPedido = `${baseNumero}-${String(idx + 1).padStart(2, "0")}`;
      const observacao = [texto(e.instrucoes), texto(e.referencia)].filter(Boolean).join(" · ");
      return {
        id: `os-${meta.osId || "novo"}-${idx + 1}`,
        numeroPedido,
        cliente,
        destinatario,
        telefone: texto(e.telefone) || texto(e.contatoTelefone),
        cep: texto(e.cep).replace(/\D/g, ""),
        enderecoCompleto: montarEnderecoParadaOS(e),
        endereco: logradouro,
        numero: texto(e.numero),
        complemento: texto(e.complemento),
        bairro: texto(e.bairro),
        cidade: texto(e.cidade),
        estado: texto(e.estado),
        latitude: e.latitude,
        longitude: e.longitude,
        pesoKg: 1,
        quantidadeVolumes: 1,
        comprimentoCm: 0,
        larguraCm: 0,
        alturaCm: 0,
        cubagemM3: 0,
        tipoCarga: "seco",
        secoOuRefrigerado: "seco",
        prioridade: "media",
        observacoes: observacao,
        status: "pendente",
        clienteId: meta.clienteId || null,
        pesoEstimado: true,
        rotaTexto: e.tipo,
      };
    });
}
