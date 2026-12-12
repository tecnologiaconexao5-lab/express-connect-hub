/**
 * Regra ÚNICA de "prestador aguardando validação".
 *
 * Usada tanto pelo banner do Dashboard quanto pela listagem
 * `/cadastros/prestadores?status=aguardando_validacao`, garantindo que o
 * contador do painel e os registros exibidos na lista sejam SEMPRE os mesmos.
 *
 * Critérios (união):
 *  - status canônico "em análise" (cobre o alias gravado pelo App: em_analise);
 *  - cadastro do App (app_motorista) ainda não liberado (liberado_app = false);
 *  - cadastro do App (app_motorista) sem a flag liberado_app (null).
 */
export const STATUS_AGUARDANDO_VALIDACAO = ["analise", "em_analise", "aguardando_validacao", "pendente"] as const;

/** Condições PostgREST (cada item é um grupo válido dentro de `.or(...)`). */
export const CONDICOES_AGUARDANDO_VALIDACAO: string[] = [
  `status.in.(${STATUS_AGUARDANDO_VALIDACAO.join(",")})`,
  "and(origem_cadastro.eq.app_motorista,liberado_app.eq.false)",
  "and(origem_cadastro.eq.app_motorista,liberado_app.is.null)",
];

/** Filtro pronto para `supabase...or(FILTRO_AGUARDANDO_VALIDACAO)`. */
export const FILTRO_AGUARDANDO_VALIDACAO = CONDICOES_AGUARDANDO_VALIDACAO.join(",");

/** Valor de querystring que ativa a aba/pill "Aguardando Validação". */
export const STATUS_VALIDACAO_QUERY = "aguardando_validacao";
