import type { Prestador } from "@/components/prestadores/types";

let cachePrestadores: Prestador[] | null = null;

export function obterPrestadoresCache(): Prestador[] | null {
  return cachePrestadores;
}

export function definirPrestadoresCache(lista: Prestador[] | null): void {
  cachePrestadores = lista ? [...lista] : null;
}

export function upsertPrestadorCache(prestador: Prestador): void {
  if (!prestador?.id) return;
  const atual = cachePrestadores ? [...cachePrestadores] : [];
  const idx = atual.findIndex((p) => p.id === prestador.id);
  if (idx >= 0) atual[idx] = { ...atual[idx], ...prestador };
  else atual.unshift(prestador);
  atual.sort((a, b) =>
    String(a.nomeCompleto || "").localeCompare(String(b.nomeCompleto || ""), "pt-BR", {
      sensitivity: "base",
    }),
  );
  cachePrestadores = atual;
}

export function invalidarPrestadoresCache(): void {
  cachePrestadores = null;
}
