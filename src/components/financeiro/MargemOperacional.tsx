// PROMPT 2 — "Margem (legado)" unificada à Margem por OS/ALOCAÇÃO canônica.
// Mantido como wrapper para não quebrar rotas/imports existentes.
import MargemPorOS from "./MargemPorOS";

export default function MargemOperacional({ ano }: { ano?: number }) {
  return <MargemPorOS ano={ano} />;
}
