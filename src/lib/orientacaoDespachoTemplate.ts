// ============================================================
// PADRÃO [DESPACHO] — TORRE DE CONTROLE (WhatsApp)
// Helper puro, sem emojis, reutilizado em:
//   • OrdemServicoForm — TEMPLATE 2 (Orientação de Execução)
//   • EntregasComprovantes — OS & Comprovantes (campo copiável/editável)
//   • osWhatsAppMessage — gerarMensagemOrientacaoExecucao
// ============================================================

export interface PontoOrientacaoDespacho {
  sequencia?: number | null;
  ordem?: number | null;
  tipo?: string | null;
  rotulo?: string | null;
  nomeLocal?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  complemento?: string | null;
  endereco?: string | null;
  bairro?: string | null;
  cidade?: string | null;
  estado?: string | null;
  uf?: string | null;
  cep?: string | null;
  janelaInicio?: string | null;
  janelaFim?: string | null;
  janela_inicio?: string | null;
  janela_fim?: string | null;
  horarioLimite?: string | null;
  contato?: string | null;
  contatoNome?: string | null;
  nomeContato?: string | null;
  nome_contato?: string | null;
  contato_nome?: string | null;
  responsavel?: string | null;
  recebedor?: string | null;
  recebedorPrevisto?: string | null;
  destinatario?: string | null;
  remetente?: string | null;
  setor?: string | null;
  portaria?: string | null;
  telefone?: string | null;
  telefoneContato?: string | null;
  telefone_contato?: string | null;
  contatoTelefone?: string | null;
  contato_telefone?: string | null;
  material?: string | null;
  itens?: string | null;
  volumes?: number | string | null;
  referencia?: string | null;
  instrucoes?: string | null;
  observacoes?: string | null;
  observacao?: string | null;
  observacaoPonto?: string | null;
  observacao_ponto?: string | null;
}

export interface DadosOrientacaoDespacho {
  numero?: string | null;
  numeroOS?: string | null;
  osNumero?: string | null;
  veiculo?: string | null;
  veiculoTipo?: string | null;
  tipoVeiculo?: string | null;
  veiculoAlocado?: string | null;
  carga?: unknown;
  cargaTipo?: string | null;
  carga_tipo?: string | null;
  cargaDescricao?: string | null;
  distanciaKm?: number | string | null;
  km?: number | string | null;
  distanciaRota?: {
    distanciaKm?: number | string | null;
    duracaoMin?: number | string | null;
    duracaoTexto?: string | null;
  } | null;
  distancia_rota?: Record<string, unknown> | null;
  tempoEstimadoMin?: number | string | null;
  tempoEstimado?: number | string | null;
  valorPrestador?: number | string | null;
  custoPrestador?: number | string | null;
  frete?: number | string | null;
  pagamento?: string | null;
  formaPagamento?: string | null;
  pagamentoPrestador?: string | null;
  condicaoPagamento?: string | null;
  condicaoPagamentoPrestador?: string | null;
  condicaoRepassePrestador?: string | null;
  periodoRepasse?: string | null;
  statusFaturamento?: string | null;
  status?: string | null;
  statusOperacional?: string | null;
  volumes?: number | string | null;
  itens?: string | null;
  observacoesGerais?: string | null;
  observacaoTorre?: string | null;
  instrucoesOperacionaisOS?: string | null;
  observacoes?: string | null;
  observacao?: string | null;
  enderecos?: PontoOrientacaoDespacho[];
}

const texto = (valor: unknown): string => {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "string") return valor.trim();
  if (typeof valor === "number") return Number.isFinite(valor) ? String(valor) : "";
  return "";
};

const primeiroTexto = (...valores: unknown[]): string => {
  for (const valor of valores) {
    const t = texto(valor);
    if (t) return t;
  }
  return "";
};

const normalizar = (valor: unknown): string =>
  texto(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

// Valores provisórios/placeholders que NÃO devem virar conteúdo no despacho.
const PLACEHOLDERS_DESPACHO = new Set([
  "",
  "-",
  "—",
  "--",
  "n/a",
  "null",
  "a confirmar",
  "destino a confirmar",
  "a confirmar - destino a confirmar",
  "a confirmar destino a confirmar",
  "centro - base",
  "centro-base",
]);

/**
 * Sanitiza valores do despacho: devolve "" para nulos, traços e textos
 * provisórios de endereço/destino (ex.: "A confirmar - Destino a confirmar",
 * "Centro - Base"). Mantém o texto original quando há conteúdo real.
 */
export function limparValorDespacho(valor: unknown): string {
  const t = texto(valor);
  if (!t) return "";
  const chave = normalizar(t).replace(/\s+/g, " ").trim();
  if (PLACEHOLDERS_DESPACHO.has(chave)) return "";
  return t;
}

const primeiroTextoLimpo = (...valores: unknown[]): string => {
  for (const valor of valores) {
    const t = limparValorDespacho(valor);
    if (t) return t;
  }
  return "";
};

// Capitalização suave: garante inicial maiúscula em logradouros/valores que
// vieram totalmente em minúsculo, sem alterar siglas/números (CTO, SP, NF).
const capitalizarSuave = (valor: string): string => {
  const t = valor.trim();
  if (!t) return "";
  const primeira = t.charAt(0);
  if (primeira === primeira.toLowerCase() && primeira !== primeira.toUpperCase()) {
    return primeira.toUpperCase() + t.slice(1);
  }
  return t;
};

// Converte um inteiro isolado em "N volume(s)"; preserva descrições completas.
const formatarVolume = (valor: string): string => {
  const t = limparValorDespacho(valor);
  if (!t) return "";
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    return `${n} volume${n === 1 ? "" : "s"}`;
  }
  return t;
};

const comoRegistro = (valor: unknown): Record<string, unknown> | null => {
  if (!valor || typeof valor !== "object" || Array.isArray(valor)) return null;
  return valor as Record<string, unknown>;
};

const fmtValor = (valor: number | null): string => {
  const n = valor ?? 0;
  if (!Number.isFinite(n)) return "0,00";
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const primeiroValor = (...valores: unknown[]): number | null => {
  for (const valor of valores) {
    if (valor === null || valor === undefined || valor === "") continue;
    const n =
      typeof valor === "number"
        ? valor
        : Number(String(valor).replace(",", "."));
    if (Number.isFinite(n)) return n;
  }
  return null;
};

const fmtKm = (km: number | null): string => {
  if (km === null || !Number.isFinite(km) || km <= 0) return "—";
  return km.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
};

const parseMinutos = (valor: unknown): number | null => {
  if (valor === null || valor === undefined || valor === "") return null;
  const n = Number(valor);
  if (Number.isFinite(n) && n > 0) return Math.round(n);
  const t = String(valor).toLowerCase();
  const horas = t.match(/(\d+)\s*h/);
  const minutos = t.match(/(\d+)\s*min/);
  let total = 0;
  if (horas) total += Number(horas[1]) * 60;
  if (minutos) total += Number(minutos[1]);
  if (total > 0) return total;
  const apenas = t.match(/^~?\s*(\d+)\s*$/);
  if (apenas) return Number(apenas[1]);
  return null;
};

const resolverKm = (data: DadosOrientacaoDespacho): number | null => {
  const carga = comoRegistro(data.carga);
  const distanciaRota = comoRegistro(data.distanciaRota);
  const distanciaRotaSnake = comoRegistro(data.distancia_rota);
  const candidatos = [
    data.distanciaKm,
    data.km,
    distanciaRota?.distanciaKm,
    distanciaRotaSnake?.distancia_km,
    carga?.distancia_km,
  ];
  for (const candidato of candidatos) {
    const n = Number(candidato);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return null;
};

const resolverMinutos = (data: DadosOrientacaoDespacho, km: number | null): number | null => {
  const distanciaRota = comoRegistro(data.distanciaRota);
  const distanciaRotaSnake = comoRegistro(data.distancia_rota);
  const candidatos = [
    data.tempoEstimadoMin,
    data.tempoEstimado,
    distanciaRota?.duracaoMin,
    distanciaRota?.duracaoTexto,
    distanciaRotaSnake?.duracao_min,
    distanciaRotaSnake?.duracao_texto,
  ];
  for (const candidato of candidatos) {
    const min = parseMinutos(candidato);
    if (min !== null && min > 0) return min;
  }
  if (km !== null && km > 0) {
    return Math.max(10, Math.round(km * 2.8));
  }
  return null;
};

const resolverCarga = (data: DadosOrientacaoDespacho): string => {
  if (typeof data.carga === "string") {
    const direto = texto(data.carga);
    if (direto) return direto;
  }
  const carga = comoRegistro(data.carga);
  const tipo = primeiroTexto(carga?.tipo, data.cargaTipo, data.carga_tipo);
  if (tipo) return tipo;
  return primeiroTexto(carga?.descricao, data.cargaDescricao) || "—";
};

const MAP_PAGAMENTO: Record<string, string> = {
  avista: "À vista",
  "a vista": "À vista",
  "à vista": "À vista",
  avista_mesmo_dia: "À vista mesmo dia",
  "avista mesmo dia": "À vista mesmo dia",
  faturado: "A faturar",
  fatura: "A faturar",
  "a faturar": "A faturar",
  faturada: "Faturada",
  contrato: "Contrato",
  cortesia: "Cortesia",
  paga: "Paga",
  cancelado: "Cancelado",
  semanal: "Semanal",
  quinzenal: "Quinzenal",
  faturado_15: "Faturado 15 dias",
  faturado_30: "Faturado 30 dias",
  d7: "Faturado 7 dias",
  d15: "Faturado 15 dias",
  d30: "Faturado 30 dias",
};

const resolverPagamento = (data: DadosOrientacaoDespacho): string => {
  const carga = comoRegistro(data.carga);
  const bruto = primeiroTexto(
    data.pagamento,
    data.condicaoPagamento,
    data.formaPagamento,
    data.pagamentoPrestador,
    data.condicaoPagamentoPrestador,
    carga?.condicaoPagamentoPrestador,
    carga?.condicao_pagamento_prestador,
    data.condicaoRepassePrestador,
    data.statusFaturamento,
  );
  if (!bruto) {
    const periodo = primeiroTexto(data.periodoRepasse, carga?.periodoRepasse);
    return periodo ? MAP_PAGAMENTO[normalizar(periodo)] || periodo : "A combinar";
  }
  const chave = normalizar(bruto);
  if (MAP_PAGAMENTO[chave]) return MAP_PAGAMENTO[chave];
  if (chave.includes("avista") || chave.includes("a vista")) {
    return chave.includes("mesmo dia") ? "À vista mesmo dia" : "À vista";
  }
  if (chave.includes("quinzenal")) return "Quinzenal";
  if (chave.includes("semanal")) return "Semanal";
  if (chave.includes("fatur")) {
    if (chave.includes("15")) return "Faturado 15 dias";
    if (chave.includes("30") || chave.includes("mensal")) return "Faturado 30 dias";
    if (chave.includes("7")) return "Faturado 7 dias";
    return "A faturar";
  }
  return texto(bruto) || "A combinar";
};

const MAP_STATUS: Record<string, string> = {
  rascunho: "Rascunho",
  em_analise: "Em Análise",
  pendente: "Pendente",
  agendada: "Agendada",
  agendado: "Agendada",
  alocada: "Alocado / Coleta liberada",
  alocado: "Alocado / Coleta liberada",
  aguardando_aceite: "Aguardando aceite",
  em_andamento: "Em Andamento",
  em_rota: "Em Rota",
  coletado: "Coletado",
  carregando: "Carregando",
  chegou: "Chegou",
  entregue: "Entregue",
  finalizada: "Finalizado",
  finalizado: "Finalizado",
  cancelada: "Cancelada",
  cancelado: "Cancelado",
  ocorrencia: "Ocorrência",
  concluida: "Concluída",
  concluido: "Concluído",
  faturada: "Faturada",
  paga: "Paga",
};

export const rotuloStatusOrientacaoDespacho = (status?: string | null): string => {
  const bruto = texto(status);
  if (!bruto) return "—";
  return MAP_STATUS[normalizar(bruto)] || bruto;
};

const ordenarPontos = (enderecos?: PontoOrientacaoDespacho[]): PontoOrientacaoDespacho[] => {
  if (!Array.isArray(enderecos)) return [];
  return enderecos
    .map((ponto, idx) => ({ ponto, idx }))
    .sort((a, b) => {
      const aOrdem = Number(a.ponto?.ordem ?? a.ponto?.sequencia ?? a.idx);
      const bOrdem = Number(b.ponto?.ordem ?? b.ponto?.sequencia ?? b.idx);
      if (Number.isFinite(aOrdem) && Number.isFinite(bOrdem) && aOrdem !== bOrdem) {
        return aOrdem - bOrdem;
      }
      return a.idx - b.idx;
    })
    .map((item) => item.ponto);
};

const rotuloTipoParada = (ponto: PontoOrientacaoDespacho): string => {
  const tipo = normalizar(ponto?.tipo);
  if (tipo.includes("coleta") || tipo.includes("retirada") || tipo === "origem") return "COLETA";
  if (tipo.includes("devolu")) return "DEVOLUÇÃO";
  if (tipo.includes("retorno")) return "RETORNO";
  if (tipo.includes("apoio")) return "APOIO OPERACIONAL";
  if (tipo.includes("entrega") && tipo.includes("retirada")) return "ENTREGA E RETIRADA";
  if (tipo.includes("entrega") || tipo === "destino") return "ENTREGA";
  return "PARADA";
};

const extrairLogradouro = (ponto: PontoOrientacaoDespacho): string => {
  const logradouro = limparValorDespacho(ponto?.logradouro);
  if (logradouro) return capitalizarSuave(logradouro);
  const endereco = limparValorDespacho(ponto?.endereco);
  if (!endereco) return "";
  const primeiro = endereco.split(",")[0].trim();
  return capitalizarSuave(limparValorDespacho(primeiro));
};

const extrairNumero = (ponto: PontoOrientacaoDespacho): string => {
  const numero = limparValorDespacho(ponto?.numero);
  if (numero) return numero;
  const endereco = limparValorDespacho(ponto?.endereco);
  if (!endereco) return "";
  const match = endereco.match(/,\s*(\d+[A-Za-z0-9-]*)\b/);
  return match ? match[1] : "";
};

const formatarCep = (cep: unknown): string => {
  const t = limparValorDespacho(cep);
  if (!t) return "";
  const digitos = t.replace(/\D/g, "");
  if (digitos.length === 8) return `${digitos.slice(0, 5)}-${digitos.slice(5)}`;
  return t;
};

const resolverHorario = (ponto: PontoOrientacaoDespacho): string => {
  const inicio = primeiroTextoLimpo(ponto?.janelaInicio, ponto?.janela_inicio);
  const fim = primeiroTextoLimpo(ponto?.janelaFim, ponto?.janela_fim);
  if (inicio && fim) return `${inicio}–${fim}`;
  if (inicio) return inicio;
  if (fim) return fim;
  const limite = limparValorDespacho(ponto?.horarioLimite);
  return limite || "A combinar";
};

const resolverProcurar = (ponto: PontoOrientacaoDespacho): string => {
  const nome = primeiroTextoLimpo(
    ponto?.contatoNome,
    ponto?.nomeContato,
    ponto?.nome_contato,
    ponto?.contato_nome,
    ponto?.contato,
    ponto?.responsavel,
    ponto?.recebedorPrevisto,
    ponto?.recebedor,
    ponto?.destinatario,
    ponto?.remetente,
  );
  const telefone = primeiroTextoLimpo(
    ponto?.telefoneContato,
    ponto?.telefone_contato,
    ponto?.contatoTelefone,
    ponto?.contato_telefone,
    ponto?.telefone,
  );
  const extras = [limparValorDespacho(ponto?.setor), limparValorDespacho(ponto?.portaria)]
    .filter(Boolean)
    .join(" · ");
  const base = [nome, telefone].filter(Boolean).join(" — ");
  if (base && extras) return `${base} (${extras})`;
  if (base) return base;
  if (extras) return extras;
  return "A confirmar";
};

const resolverItens = (ponto: PontoOrientacaoDespacho, data: DadosOrientacaoDespacho): string => {
  const item = primeiroTextoLimpo(ponto?.itens, ponto?.material);
  if (item) return formatarVolume(item);
  const carga = comoRegistro(data.carga);
  const volumes = primeiroTextoLimpo(ponto?.volumes, data.volumes, carga?.volumes);
  return formatarVolume(volumes);
};

const resolverObservacaoPonto = (ponto: PontoOrientacaoDespacho): string =>
  primeiroTextoLimpo(
    ponto?.observacaoPonto,
    ponto?.observacao_ponto,
    ponto?.observacao,
    ponto?.observacoes,
    ponto?.instrucoes,
    ponto?.referencia,
  );

const montarConsultaMaps = (ponto: PontoOrientacaoDespacho): string => {
  const partes = [
    extrairLogradouro(ponto),
    extrairNumero(ponto),
    limparValorDespacho(ponto?.bairro),
    limparValorDespacho(ponto?.cidade),
    limparValorDespacho(ponto?.uf) || limparValorDespacho(ponto?.estado),
    limparValorDespacho(ponto?.cep),
  ].filter(Boolean);
  const consulta = partes.length > 0 ? partes.join(" ") : limparValorDespacho(ponto?.endereco);
  if (!consulta) return "";
  return encodeURIComponent(consulta).replace(/%20/g, "+");
};

export function gerarOrientacaoDespacho(data: DadosOrientacaoDespacho): string {
  const d = data || {};
  const numeroOS = primeiroTexto(d.numero, d.numeroOS, d.osNumero) || "—";
  const veiculo =
    primeiroTexto(d.veiculoTipo, d.veiculo, d.tipoVeiculo, d.veiculoAlocado) || "—";
  const carga = resolverCarga(d);
  const km = resolverKm(d);
  const minutos = resolverMinutos(d, km);
  const kmTexto = fmtKm(km);
  const minutosTexto = minutos !== null ? `~${minutos} min` : "— min";
  const valor = fmtValor(primeiroValor(d.valorPrestador, d.custoPrestador, d.frete));
  const pagamento = resolverPagamento(d);
  const status = rotuloStatusOrientacaoDespacho(primeiroTexto(d.status, d.statusOperacional));
  const observacaoGeral =
    primeiroTextoLimpo(
      d.observacoesGerais,
      d.observacaoTorre,
      d.instrucoesOperacionaisOS,
      d.observacoes,
      d.observacao,
    );

  const linhas: string[] = [
    `[DESPACHO] ${numeroOS}`,
    `MOD: ${veiculo} | CARGA: ${carga} | DIST: ${kmTexto} (${minutosTexto})`,
    `FRETE: R$ ${valor} | PGTO: ${pagamento} | STATUS: ${status}`,
    "",
  ];

  const pontos = ordenarPontos(d.enderecos);
  pontos.forEach((ponto, idx) => {
    const numeroParada = String(idx + 1).padStart(2, "0");
    const rotulo = rotuloTipoParada(ponto);
    const logradouro = extrairLogradouro(ponto);
    const numero = extrairNumero(ponto);
    const complemento = limparValorDespacho(ponto?.complemento);
    const bairro = limparValorDespacho(ponto?.bairro);
    const cidade = limparValorDespacho(ponto?.cidade);
    const uf = limparValorDespacho(ponto?.uf) || limparValorDespacho(ponto?.estado);
    const cep = formatarCep(ponto?.cep);
    const horario = resolverHorario(ponto);
    const procurar = resolverProcurar(ponto);
    const verbo = rotulo === "COLETA" ? "Retirar" : "Entregar";
    const itens = resolverItens(ponto, d);
    const observacaoPonto = resolverObservacaoPonto(ponto);
    const consultaMaps = montarConsultaMaps(ponto);
    const rota = consultaMaps ? `https://maps.google.com/?q=${consultaMaps}` : "Aguardando endereço";

    const local = [
      [logradouro, numero].filter(Boolean).join(", "),
      complemento,
    ].filter(Boolean).join(" — ");
    const cidadeUf = [cidade, uf].filter(Boolean).join("/");
    const blocoLocal = [bairro, cidadeUf].filter(Boolean).join(", ");
    const localidadeLinha = [blocoLocal, cep].filter(Boolean).join(" · ");

    linhas.push(`PARADA ${numeroParada} — ${rotulo}`);
    linhas.push(`Local: ${local || "A confirmar"}`);
    if (localidadeLinha) linhas.push(`Bairro/UF: ${localidadeLinha}`);
    linhas.push(`Horário: ${horario}`);
    linhas.push(`Procurar: ${procurar}`);
    if (itens) linhas.push(`${verbo}: ${itens}`);
    if (observacaoPonto) linhas.push(`Obs.: ${observacaoPonto}`);
    linhas.push(`Rota: ${rota}`);
    linhas.push("");
  });

  if (observacaoGeral) {
    linhas.push(`OBS. GERAL: ${observacaoGeral}`);
    linhas.push("");
  }
  linhas.push("REQUISITO DE BAIXA: Comprovante enviado no WhatsApp ao finalizar.");
  linhas.push("CANAL DA TORRE: Acionar imediatamente em caso de atraso, espera ou divergência.");

  return linhas.join("\n");
}
