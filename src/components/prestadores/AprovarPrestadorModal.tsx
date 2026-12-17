import { useEffect, useState } from "react";
import { Loader2, KeyRound, Mail, Copy, CheckCircle2, MessageCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { gerirAcessoPrestador } from "@/services/prestadores/gestaoAcessoPrestadorService";

/** Dados mínimos do prestador — aceita `Prestador` completo ou `Partial<Prestador>`. */
export interface PrestadorAprovar {
  id?: string;
  nomeCompleto?: string;
  email?: string;
  status?: string;
  telefone?: string;
  whatsapp?: string;
}

interface ResultadoAprovacao {
  email: string;
  senhaTemporaria?: string;
  contaExiste?: boolean;
  status?: string;
  cofreDisponivel?: boolean;
  avisoCofre?: string | null;
}

interface Props {
  prestador: PrestadorAprovar | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void | Promise<void>;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const montarConviteWhatsApp = (
  nome: string | undefined,
  email: string,
  senhaTemporaria?: string,
) => {
  const primeiroNome = (nome || "").trim().split(/\s+/)[0] || "Parceiro";
  const linhas = [
    "*Conexão Express* 🟠",
    `Olá, ${primeiroNome}! Seu cadastro de prestador foi *aprovado*. 🚚`,
    "",
    "*Seu acesso ao App do Motorista:*",
    `*E-mail:* ${email}`,
    senhaTemporaria
      ? `*Senha numérica:* ${senhaTemporaria}`
      : "Use a senha já cadastrada no App.",
    "",
    "Baixe o aplicativo da Conexão Express e troque a senha no primeiro acesso.",
    "Dúvidas? Fale com a central: (11) 91325-4847.",
  ];
  return linhas.join("\n");
};

/** Normaliza o telefone para o formato E.164 do wa.me (55 + DDD + número). */
const numeroWhatsApp = (prestador: PrestadorAprovar | null): string => {
  const bruto = String(prestador?.whatsapp || prestador?.telefone || "").replace(/\D/g, "");
  if (!bruto) return "";
  return bruto.startsWith("55") ? bruto : `55${bruto}`;
};

/** Texto simples de credenciais para copiar/colar. */
const montarCredenciaisTexto = (email: string, senhaTemporaria?: string): string =>
  [
    `E-mail de login: ${email}`,
    senhaTemporaria ? `Senha numérica: ${senhaTemporaria}` : "",
  ]
    .filter(Boolean)
    .join("\n");

export function AprovarPrestadorModal({ prestador, open, onOpenChange, onSuccess }: Props) {
  const [emailAcesso, setEmailAcesso] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoAprovacao | null>(null);

  // Pré-preenche o e-mail de acesso e limpa o resultado a cada abertura.
  useEffect(() => {
    if (!open) return;
    setEmailAcesso((prestador?.email || "").trim());
    setResultado(null);
    setEnviando(false);
  }, [open, prestador?.email]);

  const emailValido = EMAIL_REGEX.test(emailAcesso.trim());
  const podeConfirmar = !!prestador?.id && emailValido && !enviando;

  const confirmarAprovacao = async () => {
    if (!prestador?.id) {
      toast.error("Prestador inválido para aprovação.");
      return;
    }
    if (!emailValido) {
      toast.error("Informe um e-mail de acesso válido.");
      return;
    }
    setEnviando(true);
    try {
      const resposta = await gerirAcessoPrestador({
        acao: "ativar_e_gerar_credenciais",
        prestadorId: prestador.id,
        email: emailAcesso.trim(),
      });
      setResultado({
        email: resposta.email || emailAcesso.trim(),
        senhaTemporaria: resposta.senhaTemporaria,
        contaExiste: resposta.contaExiste,
        status: resposta.status,
        cofreDisponivel: resposta.cofreDisponivel,
        avisoCofre: resposta.avisoCofre,
      });
      toast.success(resposta.mensagem || "Prestador aprovado e acesso liberado.");
      await onSuccess?.();
    } catch (error) {
      console.error("Erro ao aprovar prestador:", error);
      toast.error("Não foi possível aprovar o prestador.", {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setEnviando(false);
    }
  };

  const copiarCredenciais = async () => {
    if (!resultado) return;
    try {
      await navigator.clipboard.writeText(
        montarCredenciaisTexto(resultado.email, resultado.senhaTemporaria),
      );
      toast.success("Credenciais copiadas (e-mail e senha).");
    } catch (error) {
      console.error("Erro ao copiar credenciais:", error);
      toast.error("Não foi possível copiar as credenciais.");
    }
  };

  const enviarAcessoWhatsApp = () => {
    if (!resultado) return;
    const texto = montarConviteWhatsApp(
      prestador?.nomeCompleto,
      resultado.email,
      resultado.senhaTemporaria,
    );
    const numero = numeroWhatsApp(prestador);
    const url = `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const copiarConvite = async () => {
    if (!resultado) return;
    try {
      await navigator.clipboard.writeText(
        montarConviteWhatsApp(prestador?.nomeCompleto, resultado.email, resultado.senhaTemporaria),
      );
      toast.success("Convite copiado. Cole na conversa do WhatsApp.");
    } catch (error) {
      console.error("Erro ao copiar convite:", error);
      toast.error("Não foi possível copiar o convite.");
    }
  };

  const fechar = (valor: boolean) => {
    if (enviando) return;
    onOpenChange(valor);
  };

  return (
    <Dialog open={open} onOpenChange={fechar}>
      <DialogContent className="w-[94vw] max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-emerald-600" />
            Aprovar Prestador
          </DialogTitle>
          <DialogDescription>
            Aprova o cadastro, libera as permissões padrão do App e gera a credencial de acesso em um clique.
          </DialogDescription>
        </DialogHeader>

        {!resultado ? (
          <div className="space-y-4 py-2">
            <div className="rounded-lg border bg-muted/30 p-3 text-sm">
              <p className="font-semibold text-foreground">{prestador?.nomeCompleto || "Prestador"}</p>
              {prestador?.email && (
                <p className="text-xs text-muted-foreground">E-mail no cadastro: {prestador.email}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="aprovar-email-acesso" className="text-xs">
                E-mail de Acesso ao App <span className="text-red-500">*</span>
              </Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="aprovar-email-acesso"
                  type="email"
                  autoComplete="email"
                  value={emailAcesso}
                  onChange={(event) => setEmailAcesso(event.target.value)}
                  placeholder="motorista@exemplo.com"
                  className="pl-9"
                  disabled={enviando}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                O login do aplicativo é independente do contato comercial. Revise o e-mail antes de confirmar.
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
              <div>
                <p className="text-sm font-semibold text-emerald-900">Prestador aprovado</p>
                <p className="text-xs text-emerald-800">Acesso ao App liberado e permissões padrão ativadas.</p>
              </div>
            </div>

            <div className="space-y-3 rounded-lg border bg-background p-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">E-mail de login</p>
                <p className="break-all text-sm font-semibold">{resultado.email}</p>
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Senha numérica (6 dígitos)</p>
                {resultado.senhaTemporaria ? (
                  <>
                    <code className="block rounded-md bg-amber-50 px-2 py-1 text-lg font-black tracking-[0.2em] text-amber-900">
                      {resultado.senhaTemporaria}
                    </code>
                    <p className="mt-1 text-xs text-amber-800">
                      Senha numérica: <strong>{resultado.senhaTemporaria}</strong> — disponível também em “Mostrar / Ocultar” no cadastro enquanto não for substituída. Solicite a troca no primeiro acesso.
                    </p>
                    {resultado.avisoCofre && (
                      <p className="mt-1 text-xs text-amber-700">{resultado.avisoCofre}</p>
                    )}
                  </>
                ) : (
                  <Badge variant="secondary" className="text-xs">
                    Senha já cadastrada no App
                  </Badge>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-auto min-h-10 w-full justify-center gap-2 whitespace-normal py-2 text-center leading-tight"
                onClick={() => void copiarCredenciais()}
              >
                <Copy className="h-4 w-4 shrink-0" />
                <span>Copiar Credenciais</span>
              </Button>
              <Button
                type="button"
                className="h-auto min-h-10 w-full justify-center gap-2 whitespace-normal bg-[#25D366] py-2 text-center leading-tight text-white hover:bg-[#1ebe5b]"
                onClick={enviarAcessoWhatsApp}
                title={numeroWhatsApp(prestador) ? "Abrir WhatsApp com login e senha" : "Abrir WhatsApp para escolher o contato"}
              >
                <MessageCircle className="h-4 w-4 shrink-0" />
                <span>Enviar Acesso via WhatsApp</span>
              </Button>
            </div>
            <Button type="button" variant="ghost" size="sm" className="w-full gap-2 text-xs" onClick={() => void copiarConvite()}>
              <Copy className="h-3.5 w-3.5" />
              Copiar mensagem completa (WhatsApp)
            </Button>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-2">
          {!resultado ? (
            <>
              <Button type="button" variant="outline" onClick={() => fechar(false)} disabled={enviando}>
                Cancelar
              </Button>
              <Button
                type="button"
                className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                onClick={() => void confirmarAprovacao()}
                disabled={!podeConfirmar}
              >
                {enviando ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
                {enviando ? "Aprovando..." : "Aprovar e Gerar Credencial"}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" className="w-full" onClick={() => fechar(false)}>
              <Copy className="h-4 w-4" />
              Concluir
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AprovarPrestadorModal;
