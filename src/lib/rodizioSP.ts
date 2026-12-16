// ============================================================================
// rodizioSP.ts
//
// Regras do Rodízio Municipal de Veículos de São Paulo/SP (dias úteis):
//   Segunda  → finais 1 e 2
//   Terça    → finais 3 e 4
//   Quarta   → finais 5 e 6
//   Quinta   → finais 7 e 8
//   Sexta    → finais 9 e 0
// Sábados, domingos e feriados não têm rodízio (feriados não são calculados aqui).
// ============================================================================

export interface RodizioDia {
  /** 1 = segunda ... 5 = sexta */
  diaSemana: number;
  diaNome: string;
  digitos: string[];
  descricao: string;
}

export interface ResultadoRodizioSP {
  emRodizio: boolean;
  placa: string;
  ultimoDigito: string | null;
  rodizio: RodizioDia | null;
  data: string | null;
  mensagem: string;
}

const DIAS_RODIZIO: Record<number, { nome: string; digitos: string[] }> = {
  1: { nome: "Segunda-feira", digitos: ["1", "2"] },
  2: { nome: "Terça-feira", digitos: ["3", "4"] },
  3: { nome: "Quarta-feira", digitos: ["5", "6"] },
  4: { nome: "Quinta-feira", digitos: ["7", "8"] },
  5: { nome: "Sexta-feira", digitos: ["9", "0"] },
};

/** Converte "yyyy-MM-dd" (ou Date) para Date local ao meio-dia, sem deslocar o dia. */
export function parseDataRodizio(valor?: string | Date | null): Date | null {
  if (!valor) return null;
  if (valor instanceof Date) {
    return Number.isNaN(valor.getTime()) ? null : valor;
  }
  const txt = String(valor).trim();
  const m = txt.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  const d = new Date(txt);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Retorna a regra de rodízio do dia (ou null em fins de semana). */
export function rodizioDoDia(data?: string | Date | null): RodizioDia | null {
  const d = parseDataRodizio(data);
  if (!d) return null;
  const diaSemana = d.getDay();
  const regra = DIAS_RODIZIO[diaSemana];
  if (!regra) return null;
  return {
    diaSemana,
    diaNome: regra.nome,
    digitos: regra.digitos,
    descricao: `${regra.nome}: finais ${regra.digitos.join(" e ")}`,
  };
}

/** Extrai o último dígito numérico da placa (aceita padrão antigo e Mercosul). */
export function ultimoDigitoPlaca(placa?: string | null): string | null {
  const digitos = String(placa || "").replace(/\D/g, "");
  return digitos.length > 0 ? digitos.slice(-1) : null;
}

// Faixas fixas também exportadas (1/2 Seg, 3/4 Ter, 5/6 Qua, 7/8 Qui, 9/0 Sex).
export const RODIZIO_SP_DIGITOS: Record<string, string> = {
  "1": "Segunda-feira",
  "2": "Segunda-feira",
  "3": "Terça-feira",
  "4": "Terça-feira",
  "5": "Quarta-feira",
  "6": "Quarta-feira",
  "7": "Quinta-feira",
  "8": "Quinta-feira",
  "9": "Sexta-feira",
  "0": "Sexta-feira",
};

/** Verifica se a placa está impedida de circular na data informada (SP/SP). */
export function verificarRodizioSP(
  placa?: string | null,
  data?: string | Date | null,
): ResultadoRodizioSP {
  const placaTxt = String(placa || "").trim().toUpperCase();
  const digest = parseDataRodizio(data);
  const dataIso = digest
    ? `${digest.getFullYear()}-${String(digest.getMonth() + 1).padStart(2, "0")}-${String(digest.getDate()).padStart(2, "0")}`
    : null;
  const rodizio = rodizioDoDia(data);
  const ultimo = ultimoDigitoPlaca(placaTxt);

  if (!placaTxt || !rodizio || !ultimo) {
    return {
      emRodizio: false,
      placa: placaTxt,
      ultimoDigito: ultimo,
      rodizio,
      data: dataIso,
      mensagem: "",
    };
  }

  const emRodizio = rodizio.digitos.includes(ultimo);
  const mensagem = emRodizio
    ? `Rodízio Municipal de São Paulo/SP: ${rodizio.descricao}. A placa ${placaTxt} (final ${ultimo}) não pode circular hoje no horário de restrição.`
    : "";

  return {
    emRodizio,
    placa: placaTxt,
    ultimoDigito: ultimo,
    rodizio,
    data: dataIso,
    mensagem,
  };
}
