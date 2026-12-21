// ============================================================
// MISSÃO COTACAO-EXPRESS — FASE 2 (endereços completos)
// Rota pública /cotacao-express/detalhes/:id
//
// Chamada somente DEPOIS da aprovação do valor no WhatsApp:
// o cliente já sabe o preço, então aqui pedimos os dados que
// faltam (número, complemento, contato, instruções) — em lote,
// uma tela por parada de referência, com 1 clique.
// Ao salvar → status 'Pronto para OS' → alerta na Torre de
// Controle e orçamento aberto com os dados já preenchidos.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ArrowRight, CheckCircle2, Loader2, MapPin, MessageCircle } from "lucide-react";
import {
  buscarCotacao,
  cancelarCotacaoPeloCliente,
  converterCotacaoEmOrcamentoEOS,
  marcarCotacaoAguardandoConfirmacao,
  salvarDetalhesFase2,
  type CotacaoPublica,
  type DetalheParadaCotacao,
} from "@/services/cotacoes/cotacaoPublicaService";
import { linkConfirmacaoWhatsApp } from "@/lib/cotacaoWhatsApp";

// Número oficial da central (pode ser sobrescrito por VITE_WHATSAPP_CENTRAL).
const WHATSAPP_CENTRAL_COTACAO =
  (import.meta.env.VITE_WHATSAPP_CENTRAL as string | undefined) || "5511913254847";

const vazioDetalhe = (sequencia: number): DetalheParadaCotacao => ({
  sequencia,
  numero: "",
  complemento: "",
  contato: "",
  observacoes: "",
});

// Mensagem oficial da conclusão (texto exato definido pela operação) —
// deixa clara a OBRIGATORIEDADE da confirmação no WhatsApp.
const MENSAGEM_CONCLUSAO =
  "Quase lá! Seu pedido foi pré-reservado no nosso sistema. Para liberar o veículo, é OBRIGATÓRIO confirmar o pedido via WhatsApp no botão abaixo.";

export default function CotacaoExpressDetalhes() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [carregando, setCarregando] = useState(true);
  const [cotacao, setCotacao] = useState<CotacaoPublica | null>(null);
  const [detalhes, setDetalhes] = useState<DetalheParadaCotacao[]>([]);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [concluido, setConcluido] = useState(false);
  const [cancelando, setCancelando] = useState(false);

  const carregar = useCallback(async () => {
    if (!id) {
      setErro("Link inválido. Confira a mensagem recebida.");
      setCarregando(false);
      return;
    }
    const res = await buscarCotacao(id);
    if (!res.ok || !res.dado) {
      setErro(res.erro || "Cotação não encontrada.");
      setCarregando(false);
      return;
    }
    const c = res.dado;
    setCotacao(c);
    // Já finalizada → garante a OS no Supabase ANTES de exibir o sucesso.
    if (c.status === "Pronto para OS") {
      setDetalhes(c.detalhes);
      const conversao = await converterCotacaoEmOrcamentoEOS(c.id);
      if (!conversao.ok) {
        setErro(
          conversao.erro ||
            "Endereços salvos, mas não foi possível abrir a OS. Tente novamente.",
        );
        setCarregando(false);
        return;
      }
      // Blindagem: cliente ainda NÃO confirmou no WhatsApp → OS em 'rascunho'.
      await marcarCotacaoAguardandoConfirmacao(c.id).catch(() => undefined);
      setConcluido(true);
      setCarregando(false);
      return;
    }
    setDetalhes(
      c.paradas.map((parada) => {
        const existente = c.detalhes.find((d) => d.sequencia === parada.sequencia);
        return existente || vazioDetalhe(parada.sequencia);
      }),
    );
    setCarregando(false);
  }, [id]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const atualizarDetalhe = (sequencia: number, campo: keyof DetalheParadaCotacao, valor: string) =>
    setDetalhes((prev) =>
      prev.map((d) => (d.sequencia === sequencia ? { ...d, [campo]: valor } : d)),
    );

  const validacao = useMemo(() => {
    for (const detalhe of detalhes) {
      if (!detalhe.numero.trim()) return "Preencha o número de todas as paradas.";
      if (!detalhe.contato.trim())
        return "Informe o nome de quem recebe em cada parada.";
    }
    return "";
  }, [detalhes]);

  const enviar = async () => {
    if (enviando || !id) return;
    if (validacao) {
      setErro(validacao);
      return;
    }
    setEnviando(true);
    try {
      const res = await salvarDetalhesFase2(id, detalhes);
      if (!res.ok) {
        setErro(res.erro || "Não foi possível salvar agora. Tente novamente.");
        return;
      }

      // Integração TMS: cria o Orçamento (Gestão Comercial) e a OS (Operação).
      const conversao = await converterCotacaoEmOrcamentoEOS(id);
      if (!conversao.ok) {
        setErro(
          conversao.erro ||
            "Endereços salvos, mas não foi possível abrir a OS. Tente novamente.",
        );
        return;
      }

      // Blindagem operacional: a OS nasce vinculada ao cliente mas em
      // 'rascunho' até ele confirmar o pedido no WhatsApp.
      await marcarCotacaoAguardandoConfirmacao(id).catch(() => undefined);

      setCotacao(res.dado || null);
      setErro("");
      setConcluido(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setEnviando(false);
    }
  };

  // "Cancelar / Não preciso mais" → cotação + OS canceladas e volta ao início.
  const cancelar = async () => {
    if (cancelando || !id) return;
    setCancelando(true);
    setErro("");
    try {
      const res = await cancelarCotacaoPeloCliente(id);
      if (!res.ok) {
        setErro(res.erro || "Não foi possível cancelar agora. Tente novamente.");
        return;
      }
      navigate("/cotacao-express", { replace: true });
    } finally {
      setCancelando(false);
    }
  };

  const linkConfirmacao = useMemo(
    () => (cotacao ? linkConfirmacaoWhatsApp(cotacao, WHATSAPP_CENTRAL_COTACAO) : ""),
    [cotacao],
  );

  const primeiroNome = (cotacao?.nome_cliente || "").trim().split(" ")[0];

  // ------------------------------------------------------------
  // CARREGANDO
  // ------------------------------------------------------------
  if (carregando) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-orange-50 via-white to-slate-100 gap-3">
        <Loader2 className="h-8 w-8 animate-spin text-orange-500" />
        <p className="text-sm text-slate-500">Carregando sua cotação...</p>
      </div>
    );
  }

  // ------------------------------------------------------------
  // ERRO
  // ------------------------------------------------------------
  if (!cotacao) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-orange-50 via-white to-slate-100 flex flex-col">
        <header className="px-4 py-4">
          <img
            src="/logos/logo-conexao-colorido.png"
            alt="Conexão Express"
            className="h-10 w-auto"
          />
        </header>
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl">
            <h1 className="text-xl font-bold text-slate-900">Cotação não encontrada</h1>
            <p className="mt-2 text-sm text-slate-500">
              O link pode ter sido substituído por uma versão mais recente. Fale conosco no
              WhatsApp para reenviarmos.
            </p>
            <a
              href={`https://wa.me/${WHATSAPP_CENTRAL_COTACAO}?text=${encodeURIComponent(
                "Olá! Precisei abrir o link da minha cotação e ele não foi encontrado. Pode me ajudar?",
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#25D366] px-4 py-2 text-sm font-bold text-white transition hover:bg-[#1ebe5a]"
            >
              <MessageCircle className="h-4 w-4" /> Falar no WhatsApp
            </a>
          </div>
        </main>
      </div>
    );
  }

  // ------------------------------------------------------------
  // SUCESSO
  // ------------------------------------------------------------
  if (concluido) {
    return (
      <div className="relative flex min-h-screen flex-col overflow-hidden">
        {/* Fundo padrão da Conexão Express (mesmo das etapas de rota) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[-2] bg-gradient-to-br from-orange-50 via-white to-slate-100"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[-1] bg-cover bg-center bg-no-repeat bg-fixed opacity-[0.05]"
          style={{ backgroundImage: "url('/bg-entregador1.jpg')" }}
        />

        <main className="relative z-0 flex flex-1 items-center justify-center px-4 py-10">
          <div className="w-full max-w-xl rounded-3xl border border-slate-200 bg-white p-8 text-center shadow-xl animate-fade-in">
            <img
              src="/logos/logo-conexao-colorido.png"
              alt="Conexão Express"
              className="mx-auto mb-5 h-14 w-auto"
            />
            <div className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </div>
            <p className="text-[15px] leading-relaxed text-slate-700">{MENSAGEM_CONCLUSAO}</p>

            <a
              href={linkConfirmacao}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 flex h-14 w-full items-center justify-center rounded-xl bg-[#25D366] text-base font-bold text-white shadow-lg shadow-[#25D366]/30 transition hover:bg-[#1ebe5a]"
            >
              <MessageCircle className="mr-2 h-5 w-5" />
              Confirmar Pedido via WhatsApp
            </a>
            <p className="mt-2 text-xs text-slate-400">
              Você será direcionado ao WhatsApp da central Conexão Express.
            </p>

            {erro && (
              <p className="mt-3 text-xs font-semibold text-red-500">{erro}</p>
            )}

            <button
              type="button"
              onClick={() => void cancelar()}
              disabled={cancelando}
              className="mt-4 text-sm font-semibold text-slate-500 underline decoration-slate-300 underline-offset-4 transition hover:text-red-600 disabled:opacity-60"
            >
              {cancelando ? "Cancelando..." : "Cancelar / Não preciso mais"}
            </button>
          </div>
        </main>
      </div>
    );
  }

  // ------------------------------------------------------------
  // FORMULÁRIO DA FASE 2
  // ------------------------------------------------------------
  return (
    <div className="relative min-h-screen overflow-x-hidden flex flex-col">
      {/* Camada 1 — gradiente suave da marca */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[-2] bg-gradient-to-br from-orange-50 via-white to-slate-100"
      />
      {/* Camada 2 — marca d'água da etapa de endereços/rota */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[-1] bg-cover bg-center bg-no-repeat bg-fixed opacity-[0.05]"
        style={{ backgroundImage: "url('/bg-entregador1.jpg')" }}
      />

      <header className="relative z-0 px-4 py-4 flex items-center justify-between">
        <img
          src="/logos/logo-conexao-colorido.png"
          alt="Conexão Express"
          className="h-10 w-auto"
        />
        <span className="rounded-full bg-orange-100 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-orange-700">
          Detalhes da rota
        </span>
      </header>

      <main className="relative z-0 flex-1 px-4 pb-40 pt-2">
        <div className="mx-auto w-full max-w-2xl space-y-3 animate-fade-in">
          <div>
            <span className="text-[10px] font-bold uppercase tracking-widest text-orange-600">
              Etapa final · Endereços completos
            </span>
            <h1 className="mt-0.5 text-xl font-bold leading-snug text-slate-900">
              {primeiroNome ? `Último passo, ${primeiroNome}! ` : "Último passo! "}
              Precisamos dos números.
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Com esses dados fechamos a OS da sua rota e ela entra na fila.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 shadow-sm">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Rota aprovada
            </span>
            <ol className="mt-1 flex flex-col gap-1">
              {cotacao.paradas.map((p, idx) => (
                <li
                  key={`rota-${idx}`}
                  className="flex items-center gap-2 text-xs text-slate-600"
                >
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-orange-100 text-[10px] font-bold text-orange-700">
                    {idx + 1}
                  </span>
                  <span className="min-w-0 truncate">{p.endereco}</span>
                </li>
              ))}
            </ol>
          </div>

          {detalhes.map((detalhe, idx) => {
            const parada = cotacao.paradas[idx];
            const tipo = parada?.tipo === "retirada" ? "Retirada" : `Entrega ${idx}`;
            return (
              <div
                key={`detalhe-${detalhe.sequencia}`}
                className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"
              >
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-slate-700">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-orange-500" />
                  <span className="shrink-0">
                    Parada {detalhe.sequencia} · {tipo}
                  </span>
                  <span className="min-w-0 truncate font-medium text-slate-400">
                    {parada?.endereco}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                  <div className="space-y-1">
                    <Label
                      htmlFor={`num-${detalhe.sequencia}`}
                      className="text-[11px] font-semibold text-slate-600"
                    >
                      Número *
                    </Label>
                    <Input
                      id={`num-${detalhe.sequencia}`}
                      className="h-10 rounded-lg text-sm"
                      placeholder="Ex.: 1250"
                      value={detalhe.numero}
                      onChange={(e) =>
                        atualizarDetalhe(detalhe.sequencia, "numero", e.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`comp-${detalhe.sequencia}`}
                      className="text-[11px] font-semibold text-slate-600"
                    >
                      Complemento
                    </Label>
                    <Input
                      id={`comp-${detalhe.sequencia}`}
                      className="h-10 rounded-lg text-sm"
                      placeholder="Ex.: sala 12"
                      value={detalhe.complemento}
                      onChange={(e) =>
                        atualizarDetalhe(detalhe.sequencia, "complemento", e.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`contato-${detalhe.sequencia}`}
                      className="text-[11px] font-semibold text-slate-600"
                    >
                      Quem recebe / retira *
                    </Label>
                    <Input
                      id={`contato-${detalhe.sequencia}`}
                      autoComplete="name"
                      className="h-10 rounded-lg text-sm"
                      placeholder="Ex.: João Souza"
                      value={detalhe.contato}
                      onChange={(e) =>
                        atualizarDetalhe(detalhe.sequencia, "contato", e.target.value)
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`obs-${detalhe.sequencia}`}
                      className="text-[11px] font-semibold text-slate-600"
                    >
                      Observações
                    </Label>
                    <Textarea
                      id={`obs-${detalhe.sequencia}`}
                      className="min-h-[40px] rounded-lg py-2 text-sm"
                      placeholder="Ex.: portaria, horário"
                      value={detalhe.observacoes}
                      onChange={(e) =>
                        atualizarDetalhe(detalhe.sequencia, "observacoes", e.target.value)
                      }
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </main>

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto w-full max-w-2xl">
          <Button
            type="button"
            className="h-12 w-full rounded-xl bg-orange-500 text-base font-bold text-white shadow-lg shadow-orange-500/30 hover:bg-orange-600"
            onClick={() => void enviar()}
            disabled={enviando}
          >
            {enviando ? (
              "Enviando..."
            ) : (
              <>
                Enviar dados da rota <ArrowRight className="ml-2 h-4 w-4" />
              </>
            )}
          </Button>
          {erro && (
            <div
              role="alert"
              className="mt-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-center text-xs font-semibold text-red-600"
            >
              <p>{erro}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void enviar()}
                  disabled={enviando}
                  className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 transition hover:bg-red-100 disabled:opacity-60"
                >
                  {enviando ? "Tentando..." : "Tentar novamente"}
                </button>
                <a
                  href={`https://wa.me/${WHATSAPP_CENTRAL_COTACAO}?text=${encodeURIComponent(
                    `Olá! Tive um problema para enviar os detalhes da minha cotação${primeiroNome ? ` (${primeiroNome})` : ""}. Pode me ajudar?`,
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#25D366] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#1ebe5a]"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> Falar no WhatsApp
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
