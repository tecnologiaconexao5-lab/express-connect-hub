// ============================================================================
// roteirizadorTextoParser.ts
//
// Parser livre para endereços colados no Roteirizador Conexão:
//   - blocos com Origem / Retirada ...: endereço (CEP 00000-000)
//   - paradas numeradas (1. Nome: Rua, nº - complemento - Bairro, Cidade (CEP ...))
//   - listas livres (1 endereço por linha ou separados por ";" / tabulação)
//   - múltiplas rotas coladas juntas (*ROTA 1: ...*, *ROTA 2: ...*)
//
// Extrai contato, logradouro, número, complemento (apto/bloco/sala/lote/quadra),
// bairro, cidade, UF, CEP, observação e rótulo da rota. Deduplica endereços
// repetidos preservando paradas distintas no mesmo prédio/apto (complemento
// diferente ou destinatário diferente).
// ============================================================================
import type { PedidoRoteirizacao } from "@/types/roteirizacao";

export interface ParadaTextoExtraida {
  contato: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  /** CEP formatado (00000-000) quando encontrado. */
  cep: string;
  /** CEP apenas com 8 dígitos (usado em PedidoRoteirizacao.cep). */
  cepDigitos: string;
  observacao: string;
  rotaTexto: string;
  linhaOriginal: string;
  enderecoCompleto: string;
}

export interface OrigemTextoExtraida {
  rotulo: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  cepDigitos: string;
  enderecoCompleto: string;
}

export interface ResultadoParseTexto {
  origem: OrigemTextoExtraida | null;
  paradas: ParadaTextoExtraida[];
  duplicatasIgnoradas: number;
  duplicatasDetalhe: string[];
  rotasDetectadas: string[];
  totalLinhasLidas: number;
}

export interface ResultadoConversoesTexto extends ResultadoParseTexto {
  pedidos: PedidoRoteirizacao[];
}

const UFS_BR = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS",
  "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC",
  "SP", "SE", "TO",
]);

const STREET_RE =
  /^(?:rua|r\.?\s|avenida|av\.?\s|alameda|al\.?\s|rodovia|rod\.?\s|estrada|estr\.?\s|pra[çc]a|pca|travessa|tv\.?\s|viela|passagem|via|largo|p[áa]tio|patio|marginal|acesso|anel)\b/i;

const COMP_RE =
  /^(?:apto|apartamento|ap\.?|bloco|bl\.?|sala|sl\.?|lote|lt\.?|quadra|qd\.?|casa|cobertura|cj\.?|conjunto|unidade|unid\.?|andar|torre|edif[ií]cio|ed\.?|fundos|sobrado|loja|galp[aã]o|box|vaga)\b/i;

const COMP_CONTEXT_RE =
  /\b(?:apto|apartamento|bloco|sala|lote|quadra)\b/i;

const CIDADES_CONHECIDAS = [
  "sao paulo", "mogi das cruzes", "guarulhos", "osasco", "barueri",
  "santana de parnaiba", "carapicuiba", "diadema", "santo andre",
  "sao bernardo do campo", "sao bernardo", "sao caetano do sul",
  "sao caetano", "maua", "ribeirao pires", "suzano", "poa",
  "itaquaquecetuba", "ferraz de vasconcelos", "taboao da serra", "cotia",
  "jandira", "embu das artes", "itapecerica da serra", "guararema",
];

export function normalizarTextoRoteirizador(valor: unknown): string {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function normalizarEspacos(valor: unknown): string {
  return String(valor ?? "").replace(/\s+/g, " ").trim();
}

export function formatarCepRoteirizador(cep: string): string {
  const digitos = String(cep || "").replace(/\D/g, "");
  if (digitos.length !== 8) return "";
  return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
}

function normalizarChaveDedup(p: {
  contato: string;
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  cep: string;
}): string {
  const limpar = (v: unknown) =>
    normalizarTextoRoteirizador(v).replace(/[^a-z0-9]+/g, "");
  return [
    limpar(p.contato),
    limpar(p.logradouro),
    limpar(p.numero),
    limpar(p.complemento),
    limpar(p.bairro),
    limpar(p.cidade),
    limpar(p.cep || p.cep.replace(/\D/g, "")),
  ].join("|");
}

function ehCidadeConhecida(valor: string): boolean {
  const c = normalizarTextoRoteirizador(valor);
  return CIDADES_CONHECIDAS.some((nome) => c === nome || c.includes(nome));
}

function ehSegmentoNumero(seg: string): boolean {
  return /^(?:n[º°o.]?\s*)?(?:\d+[a-z-]?|s\/?n|sem\s+n[úu]mero)$/i.test(seg.trim());
}

function limparNumero(seg: string): string {
  return seg
    .trim()
    .replace(/^n[º°o.]?\s*/i, "")
    .replace(/^s\/?n$/i, "s/n")
    .trim();
}

function ehComplemento(seg: string): boolean {
  const s = seg.trim();
  return COMP_RE.test(s) || COMP_CONTEXT_RE.test(s);
}

function extrairCepDoTexto(texto: string): {
  cep: string;
  cepDigitos: string;
  textoLimpo: string;
} {
  const original = String(texto || "");
  let textoLimpo = original;
  let cepDigitos = "";

  const label = /(?:\(\s*)?CEP\s*[:-]?\s*(\d{5})[-\s]?(\d{3})\s*\)?/i.exec(textoLimpo);
  let match: RegExpExecArray | null = label;
  if (!match) match = /\b(\d{5})-(\d{3})\b/.exec(textoLimpo);
  if (!match) match = /\b(\d{8})\b/.exec(textoLimpo);

  if (match) {
    if (match[2]) cepDigitos = `${match[1]}${match[2]}`;
    else cepDigitos = match[1];
    textoLimpo = textoLimpo.replace(match[0], " ");
  }

  return {
    cep: formatarCepRoteirizador(cepDigitos),
    cepDigitos,
    textoLimpo,
  };
}

interface EnderecoParseado {
  logradouro: string;
  numero: string;
  complemento: string;
  bairro: string;
  cidade: string;
  uf: string;
  cep: string;
  cepDigitos: string;
  observacao: string;
  enderecoCompleto: string;
}

function parseEnderecoLinha(linhaBruta: string): EnderecoParseado {
  let texto = normalizarEspacos(linhaBruta);
  let observacao = "";

  const obsMatch =
    /(?:^|\s|\|)(?:obs\.?|observa[çc][aã]o)\s*[:-]\s*(.+)$/i.exec(texto);
  if (obsMatch) {
    observacao = normalizarEspacos(obsMatch[1]);
    texto = texto.slice(0, obsMatch.index).trim();
  }

  const { cep, cepDigitos, textoLimpo } = extrairCepDoTexto(texto);
  texto = textoLimpo
    .replace(/[()]/g, " ")
    .replace(/\s*[-–—]\s*$/g, " ")
    .replace(/^[,;\-\s]+|[,;\-\s]+$/g, " ");
  texto = normalizarEspacos(texto);

  if (!texto) {
    return {
      logradouro: "",
      numero: "",
      complemento: "",
      bairro: "",
      cidade: "",
      uf: "",
      cep,
      cepDigitos,
      observacao,
      enderecoCompleto: "",
    };
  }

  let uf = "";
  const ufMatch = /(?:^|[\s,\-/])([A-Za-z]{2})\s*$/.exec(texto);
  if (ufMatch && UFS_BR.has(ufMatch[1].toUpperCase())) {
    uf = ufMatch[1].toUpperCase();
    texto = texto
      .slice(0, ufMatch.index)
      .replace(/[\s,\-/]+$/g, "")
      .trim();
  }

  const segmentos = texto
    .split(/\s*(?:,\s*|\s+[-–—]\s+|\s*;\s*)\s*/)
    .map((s) => normalizarEspacos(s))
    .filter(Boolean);

  if (segmentos.length === 0) {
    return {
      logradouro: "",
      numero: "",
      complemento: "",
      bairro: "",
      cidade: "",
      uf,
      cep,
      cepDigitos,
      observacao,
      enderecoCompleto: "",
    };
  }

  const usados = new Set<number>();
  let logradouro = "";
  let numero = "";
  let complemento = "";

  const ruaIdx = segmentos.findIndex((s) => STREET_RE.test(s));
  const idxRua = ruaIdx >= 0 ? ruaIdx : 0;
  const segRua = segmentos[idxRua] || "";

  const mNumeroNoFim =
    /^(.*?)\s+(?:n[º°o.]?\s*)?(\d+[A-Za-z]?)$/.exec(segRua);
  if (!ehComplemento(segRua) && mNumeroNoFim && mNumeroNoFim[1].trim().length >= 2) {
    logradouro = normalizarEspacos(mNumeroNoFim[1]);
    numero = mNumeroNoFim[2];
    usados.add(idxRua);
  } else {
    logradouro = segRua;
    usados.add(idxRua);

    for (let j = idxRua + 1; j < segmentos.length; j++) {
      if (usados.has(j)) continue;
      const seg = segmentos[j];
      if (ehSegmentoNumero(seg)) {
        numero = limparNumero(seg);
        usados.add(j);
        break;
      }
      if (/^\d/.test(seg) && ehComplemento(seg)) {
        const m = /^(?:n[º°o.]?\s*)?(\d+[A-Za-z-]?)\s+(.+)$/.exec(seg);
        if (m) {
          numero = m[1];
          complemento = m[2].trim();
          usados.add(j);
        }
        break;
      }
      if (ehComplemento(seg)) break;
    }
  }

  const complementos: string[] = [];
  if (complemento) complementos.push(complemento);
  for (let j = 0; j < segmentos.length; j++) {
    if (usados.has(j)) continue;
    const seg = segmentos[j];
    if (ehComplemento(seg)) {
      complementos.push(seg);
      usados.add(j);
    }
  }
  complemento = complementos.join(", ");

  const restantes = segmentos.filter((_, i) => !usados.has(i));
  let bairro = "";
  let cidade = "";
  if (restantes.length === 1) {
    if (ehCidadeConhecida(restantes[0])) cidade = restantes[0];
    else bairro = restantes[0];
  } else if (restantes.length >= 2) {
    cidade = restantes[restantes.length - 1];
    bairro = restantes.slice(0, -1).join(", ");
  }

  const enderecoCompleto =
    [logradouro, numero, complemento, bairro]
      .filter(Boolean)
      .join(", ") || [bairro, cidade].filter(Boolean).join(", ");

  return {
    logradouro,
    numero,
    complemento,
    bairro,
    cidade,
    uf,
    cep,
    cepDigitos,
    observacao,
    enderecoCompleto,
  };
}

function parseLinhaParada(
  linha: string,
  rotaAtual: string,
): ParadaTextoExtraida {
  const original = normalizarEspacos(linha);
  let conteudo = original.replace(/^[\s*•●▸\-–—]+/, "");

  const numMatch = /^(\d{1,3})\s*[.)\u2013\u2014:-]\s*(.+)$/.exec(conteudo);
  if (numMatch) {
    conteudo = numMatch[2].trim();
  } else {
    conteudo = conteudo.replace(/^\*\s*/, "").trim();
  }

  let contato = "";
  const colonIdx = conteudo.indexOf(":");
  if (colonIdx > 0 && colonIdx <= 90) {
    const esquerda = conteudo.slice(0, colonIdx).trim();
    const direita = conteudo.slice(colonIdx + 1).trim();
    if (
      esquerda &&
      direita.length > 3 &&
      !STREET_RE.test(esquerda) &&
      !/\d/.test(esquerda)
    ) {
      contato = esquerda.replace(/^[\s*]+|[\s*]+$/g, "");
      conteudo = direita;
    }
  }

  if (!contato) {
    const mNome = /^([^,:]{2,60}?)\s*[-–—]\s*(.+)$/.exec(conteudo);
    if (
      mNome &&
      STREET_RE.test(mNome[2]) &&
      !STREET_RE.test(mNome[1]) &&
      !/\d/.test(mNome[1])
    ) {
      contato = mNome[1].trim();
      conteudo = mNome[2].trim();
    }
  }

  const parsed = parseEnderecoLinha(conteudo);
  return {
    contato,
    logradouro: parsed.logradouro,
    numero: parsed.numero,
    complemento: parsed.complemento,
    bairro: parsed.bairro,
    cidade: parsed.cidade,
    uf: parsed.uf,
    cep: parsed.cep,
    cepDigitos: parsed.cepDigitos,
    observacao: parsed.observacao,
    rotaTexto: rotaAtual,
    linhaOriginal: original,
    enderecoCompleto: parsed.enderecoCompleto,
  };
}

function ehLinhaOrigem(linha: string): boolean {
  const t = normalizarTextoRoteirizador(linha).replace(/^[\s*_\-•]+/, "");
  if (/^\d/.test(t)) return false;
  return /^(?:origem|retirada|local\s+de\s+carregamento|ponto\s+de\s+partida|base(?:\s+de\s+carregamento)?)\b/.test(
    t,
  );
}

function parseLinhaOrigem(linha: string): OrigemTextoExtraida | null {
  const limpa = linha.replace(/^[\s*_\-•]+/, "").replace(/[\s*]+$/, "");
  const colonIdx = limpa.indexOf(":");
  let rotulo = "Origem";
  let corpo = limpa;

  if (colonIdx > 0) {
    rotulo = limpa.slice(0, colonIdx).trim();
    corpo = limpa.slice(colonIdx + 1).trim();
  } else {
    const m = /^(?:origem|retirada|local\s+de\s+carregamento|ponto\s+de\s+partida|base(?:\s+de\s+carregamento)?)\s*[/\-–—:]?\s*(.*)$/i.exec(
      limpa,
    );
    corpo = m ? m[1].trim() : limpa;
  }

  const rotuloLimpo = rotulo
    .replace(
      /^(?:origem|retirada|local\s+de\s+carregamento|ponto\s+de\s+partida|base(?:\s+de\s+carregamento)?)\s*(?:\/\s*retirada)?\s*[:\-–—]?\s*/i,
      "",
    )
    .trim();
  const textoRotulo = rotuloLimpo || "Origem";

  const parsed = parseEnderecoLinha(corpo);
  let bairro = parsed.bairro;
  let logradouro = parsed.logradouro;
  let cidade = parsed.cidade;

  if (!bairro && logradouro && !STREET_RE.test(logradouro)) {
    bairro = logradouro;
  }
  if (!logradouro && textoRotulo && normalizarTextoRoteirizador(textoRotulo) !== "origem") {
    logradouro = textoRotulo;
  }
  if (!bairro && textoRotulo && normalizarTextoRoteirizador(textoRotulo) !== "origem") {
    bairro = textoRotulo;
  }
  if (!cidade && parsed.cepDigitos) {
    // ViaCEP complementa cidade/UF na aplicação da origem (UI).
    cidade = cidade || "";
  }

  const enderecoCompleto =
    [
      logradouro,
      parsed.numero,
      parsed.complemento,
      bairro && normalizarTextoRoteirizador(bairro) !== normalizarTextoRoteirizador(logradouro)
        ? bairro
        : "",
      cidade,
    ]
      .filter(Boolean)
      .join(", ") || corpo;

  return {
    rotulo: textoRotulo || "Origem",
    logradouro,
    numero: parsed.numero,
    complemento: parsed.complemento,
    bairro,
    cidade,
    uf: parsed.uf,
    cep: parsed.cep,
    cepDigitos: parsed.cepDigitos,
    enderecoCompleto,
  };
}

function pareceEndereco(parada: ParadaTextoExtraida): boolean {
  if (parada.cepDigitos) return true;
  if (STREET_RE.test(parada.logradouro)) return true;
  if (parada.numero && (parada.bairro || parada.cidade)) return true;
  if (parada.logradouro && (parada.bairro || parada.cidade || parada.complemento)) {
    return true;
  }
  // Lista livre: "Bairro, Cidade" também é aceito se tiver 2+ campos.
  if (parada.bairro && parada.cidade) return true;
  return false;
}

export function parseTextoRoteirizador(texto: string): ResultadoParseTexto {
  const linhas = String(texto || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");

  let rotaAtual = "";
  const rotasDetectadas: string[] = [];
  let origem: OrigemTextoExtraida | null = null;
  const paradas: ParadaTextoExtraida[] = [];
  const chaves = new Set<string>();
  const duplicatasDetalhe: string[] = [];
  let duplicatasIgnoradas = 0;
  let totalLinhasLidas = 0;

  const processarCandidato = (chunk: string) => {
    const limpo = normalizarEspacos(chunk);
    if (!limpo) return;
    if (/^[-=_*•\s]+$/.test(limpo)) return;
    totalLinhasLidas++;

    const parada = parseLinhaParada(limpo, rotaAtual);
    if (!pareceEndereco(parada)) return;

    const chave = normalizarChaveDedup(parada);
    if (chaves.has(chave)) {
      duplicatasIgnoradas++;
      duplicatasDetalhe.push(parada.linhaOriginal || limpo);
      return;
    }
    chaves.add(chave);
    paradas.push(parada);
  };

  for (const linhaOriginal of linhas) {
    const linha = linhaOriginal.trim();
    if (!linha) continue;
    if (/^[-=_*•\s]+$/.test(linha)) continue;

    const semAsteriscos = linha.replace(/^[\s*_\-•]+|[\s*_\-•]+$/g, "");
    if (/^ROTA\s*\d+\b/i.test(semAsteriscos)) {
      const mRota = /^(ROTA\s*\d+)/i.exec(semAsteriscos);
      rotaAtual = (mRota?.[1] || semAsteriscos)
        .toUpperCase()
        .replace(/\s+/g, " ");
      if (!rotasDetectadas.includes(rotaAtual)) {
        rotasDetectadas.push(rotaAtual);
      }
      continue;
    }

    if (ehLinhaOrigem(linha)) {
      if (!origem) {
        const parsedOrigem = parseLinhaOrigem(linha);
        if (parsedOrigem) origem = parsedOrigem;
      }
      continue;
    }

    const partes =
      linha.includes("\t") || linha.includes(";")
        ? linha
            .split(/[;\t]+/)
            .map((p) => p.trim())
            .filter(Boolean)
        : [linha];

    for (const parte of partes) {
      processarCandidato(parte);
    }
  }

  return {
    origem,
    paradas,
    duplicatasIgnoradas,
    duplicatasDetalhe,
    rotasDetectadas,
    totalLinhasLidas,
  };
}

export function parseTextoParaPedidos(texto: string): ResultadoConversoesTexto {
  const resultado = parseTextoRoteirizador(texto);
  const agora = Date.now();
  const pedidos: PedidoRoteirizacao[] = resultado.paradas.map((p, idx) => ({
    id: `TXT-${agora}-${idx}`,
    numeroPedido: `TXT-${String(idx + 1).padStart(2, "0")}`,
    cliente: p.contato || "Destinatário",
    destinatario: p.contato || "Destinatário",
    telefone: "",
    cep: p.cepDigitos || "",
    enderecoCompleto: p.enderecoCompleto,
    endereco: p.logradouro,
    numero: p.numero,
    complemento: p.complemento,
    bairro: p.bairro,
    cidade: p.cidade,
    estado: p.uf,
    latitude: 0,
    longitude: 0,
    pesoKg: 1,
    quantidadeVolumes: 1,
    comprimentoCm: 0,
    larguraCm: 0,
    alturaCm: 0,
    cubagemM3: 0,
    tipoCarga: "seco",
    secoOuRefrigerado: "seco",
    prioridade: "media",
    observacoes: p.observacao || "",
    status: "pendente",
    dadosFaltantes: ["peso", "dimensões"],
    pesoEstimado: true,
    rotaTexto: p.rotaTexto || undefined,
  }));

  return {
    ...resultado,
    pedidos,
  };
}
