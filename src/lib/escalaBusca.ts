// ============================================================================
// escalaBusca.ts
//
// Busca normalizada da Programação Operacional: código da alocação (inclusive
// últimos 4 dígitos), prestador/motorista, placa (com/sem hífen), OC/romaneio,
// número da OS e cliente.
// ============================================================================

export function normalizarBusca(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  return String(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizarBuscaCompacta(valor: unknown): string {
  return normalizarBusca(valor).replace(/[^a-z0-9]+/g, "");
}

function objeto(valor: unknown): Record<string, unknown> {
  return valor && typeof valor === "object" ? (valor as Record<string, unknown>) : {};
}

function texto(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  if (typeof valor === "object") {
    const o = valor as Record<string, unknown>;
    return texto(o.nome ?? o.nome_completo ?? o.placa ?? o.numero ?? o.valor ?? "");
  }
  return String(valor).trim();
}

function candidatosAlocacao(alocacao: unknown): string[] {
  const a = objeto(alocacao);
  const meta = objeto(a.metadata);
  const prestadores = objeto(a.prestadores);
  const ordens = objeto(a.ordens_servico);
  const clientes = objeto(a.clientes);
  const veiculo = objeto(a.prestadorVeiculo ?? a.prestador_veiculo);
  const veiculoMeta = objeto(meta.veiculo ?? meta.prestadorVeiculo ?? meta.prestador_veiculo);
  const motoristaMeta = objeto(meta.motorista ?? meta.motorista_info ?? meta.avulso);

  const valores: unknown[] = [
    // Código da alocação / últimos dígitos
    a.codigoAlocacao,
    a.codigo_alocacao,
    a.codigo,
    a.codigo_alocacao_numerico,
    // Prestador / motorista
    a.prestadorNome,
    a.prestador_nome,
    prestadores.nome_completo,
    prestadores.nome,
    meta.prestadorNome,
    meta.prestador_nome,
    a.motorista,
    meta.motorista,
    motoristaMeta.nome,
    motoristaMeta.nome_completo,
    // Placa
    a.placa,
    a.placa_alocada,
    veiculo.placa,
    veiculoMeta.placa,
    meta.placa,
    meta.placa_veiculo,
    // OC / Romaneio / OS
    a.numero_oc,
    a.numeroOC,
    a.oc,
    a.romaneio,
    a.romaneioCliente,
    a.romaneio_cliente,
    a.os,
    a.osNumero,
    a.numero_os,
    a.os_numero,
    meta.numeroOC,
    meta.numero_oc,
    meta.oc,
    meta.romaneio,
    meta.romaneio_cliente,
    meta.os,
    meta.numero_os,
    ordens.numero,
    // Cliente
    a.clienteNome,
    a.cliente_nome,
    a.cliente,
    clientes.nome_fantasia,
    clientes.razao_social,
    meta.clienteNome,
    meta.cliente_nome,
    meta.cliente,
  ];

  const candidatos = valores.map(texto).filter(Boolean);
  for (const codigo of [texto(a.codigoAlocacao), texto(a.codigo_alocacao), texto(a.codigo)]) {
    if (!codigo) continue;
    const digitos = codigo.replace(/\D/g, "");
    if (digitos.length >= 4) candidatos.push(digitos.slice(-4));
    const partes = codigo.split(/[-/_\s]+/).filter(Boolean);
    const ultimaParte = partes[partes.length - 1] || "";
    if (ultimaParte && ultimaParte !== codigo) candidatos.push(ultimaParte);
  }
  return candidatos;
}

function corresponde(candidatos: string[], termo: string): boolean {
  const termoNormalizado = normalizarBusca(termo);
  if (!termoNormalizado) return true;
  const termoCompacto = normalizarBuscaCompacta(termoNormalizado);

  return candidatos.some((candidato) => {
    const normalizado = normalizarBusca(candidato);
    if (!normalizado) return false;
    if (normalizado.includes(termoNormalizado)) return true;
    if (!termoCompacto) return false;
    const compacto = normalizarBuscaCompacta(candidato);
    return compacto.includes(termoCompacto);
  });
}

export function alocacaoCorrespondeBusca(alocacao: unknown, termo: string): boolean {
  const termoNormalizado = normalizarBusca(termo);
  if (!termoNormalizado) return true;
  return corresponde(candidatosAlocacao(alocacao), termo);
}

export function prestadorCorrespondeBusca(prestador: unknown, termo: string): boolean {
  const p = objeto(prestador);
  const termoNormalizado = normalizarBusca(termo);
  if (!termoNormalizado) return true;
  const candidatos = [
    p.nome,
    p.nome_completo,
    p.placa,
    p.veiculo,
    p.tipo_veiculo,
    p.cpf_cnpj,
    p.telefone,
    p.whatsapp,
  ]
    .map(texto)
    .filter(Boolean);
  return corresponde(candidatos, termo);
}
