import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ConfirmDialogProvider } from "./components/ui/ConfirmDialogProvider";
import "./index.css";

/**
 * Proteção contra tela branca após deploy no Vercel.
 *
 * Quando uma nova versão é publicada, os chunks com hash antigo deixam de
 * existir e o import dinâmico falha ("Failed to fetch dynamically imported
 * module"). Aqui interceptamos esse erro e recarregamos a página UMA única vez
 * por sessão (flag em sessionStorage) para buscar o bundle novo — evitando
 * tanto a tela branca quanto um loop infinito de recarregamento.
 */
const CHUNK_RELOAD_KEY = "tms_chunk_reload_once";

function ehErroDeModulo(mensagem: unknown): boolean {
  const msg = String(mensagem || "");
  return /Failed to fetch dynamically imported module|dynamically imported module|Importing a module script failed|Loading chunk .* failed|error loading dynamically imported module/i.test(
    msg
  );
}

function recarregarUmaVez(): void {
  try {
    if (sessionStorage.getItem(CHUNK_RELOAD_KEY)) return;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage indisponível (ex.: modo restrito): recarrega uma vez mesmo assim.
  }
  window.location.reload();
}

// Erro nativo do Vite em imports dinâmicos (preload de chunk).
window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault?.();
  recarregarUmaVez();
});

// Fallback para rejeições não tratadas de import() dinâmico.
window.addEventListener("unhandledrejection", (event) => {
  const motivo = event.reason as { message?: string } | string | undefined;
  const mensagem = typeof motivo === "string" ? motivo : motivo?.message;
  if (ehErroDeModulo(mensagem)) {
    event.preventDefault?.();
    recarregarUmaVez();
  }
});

createRoot(document.getElementById("root")!).render(
  <ConfirmDialogProvider>
    <App />
  </ConfirmDialogProvider>
);
