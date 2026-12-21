import { useState } from "react";
import { toast } from "sonner";
import {
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  MapPin,
  MessageCircle,
  Navigation,
  Send,
  Share2,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ModoPercurso } from "@/types/roteirizacao";
import {
  baixarCsvRoteirizador,
  baixarPdfRoteirizador,
  baixarXlsxRoteirizador,
  gerarLinkGoogleMapsParada,
  gerarLinkWazeParada,
  gerarLinksGoogleMapsRota,
  montarMensagemWhatsAppRota,
  montarMensagemWhatsAppTodasRotas,
  textoEnderecoParada,
  type OrigemExportavel,
  type RotaExportavel,
} from "@/services/roteirizacao/roteirizadorExportService";

interface RoteirizadorExportBarProps {
  rotas: RotaExportavel[];
  origem: OrigemExportavel;
  modoPercurso: ModoPercurso;
  onSalvarTodos?: () => void | Promise<void>;
  onDespacharRota?: (idx: number) => void;
  onAlterarModoPercurso?: (modo: ModoPercurso) => void;
  salvandoTodos?: boolean;
}

async function copiarTexto(texto: string, mensagemSucesso: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(texto);
    toast.success(mensagemSucesso);
    return;
  } catch {
    // fallback execCommand
  }
  try {
    const area = document.createElement("textarea");
    area.value = texto;
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    if (ok) toast.success(mensagemSucesso);
    else toast.error("Não foi possível copiar automaticamente.");
  } catch {
    toast.error("Não foi possível copiar automaticamente.");
  }
}

function abrirLink(url: string): void {
  if (typeof window === "undefined") return;
  window.open(url, "_blank", "noopener,noreferrer");
}

export default function RoteirizadorExportBar({
  rotas,
  origem,
  modoPercurso,
  onSalvarTodos,
  onDespacharRota,
  onAlterarModoPercurso,
  salvandoTodos = false,
}: RoteirizadorExportBarProps) {
  const [linksAbertos, setLinksAbertos] = useState(false);
  const [gerandoPdf, setGerandoPdf] = useState<string | null>(null);
  const lista = rotas || [];
  const semRotas = lista.length === 0;

  const copiarWhatsAppTodas = async () => {
    if (semRotas) {
      toast.warning("Gere ou importe rotas antes de copiar o WhatsApp.");
      return;
    }
    const texto = montarMensagemWhatsAppTodasRotas(lista, origem);
    await copiarTexto(texto, "Mensagem de todas as rotas copiada para o WhatsApp!");
  };

  const copiarWhatsAppRota = async (idx: number) => {
    const rota = lista[idx];
    if (!rota) return;
    const texto = montarMensagemWhatsAppRota(rota, origem, idx);
    await copiarTexto(texto, `Rota ${idx + 1} copiada para o WhatsApp!`);
  };

  const gerarPdf = async (tipo: "resumo" | "romaneios" | "completo") => {
    if (semRotas) {
      toast.warning("Gere ou importe rotas antes de gerar o PDF.");
      return;
    }
    setGerandoPdf(tipo);
    try {
      const rotulo =
        tipo === "resumo"
          ? "Resumo Executivo"
          : tipo === "romaneios"
          ? "Romaneios Individuais"
          : "PDF Completo";
      await baixarPdfRoteirizador(lista, origem, { tipo });
      toast.success(`${rotulo} gerado com sucesso (Conexão Express).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao gerar o PDF.");
    } finally {
      setGerandoPdf(null);
    }
  };

  return (
    <Card className="border-indigo-200 bg-white">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-indigo-900">
              <Share2 className="w-4 h-4 text-indigo-600" />
              Exportar & Despachar
            </CardTitle>
            <CardDescription className="text-xs">
              WhatsApp, links de navegação (Google Maps/Waze), PDF Conexão Express, Excel,
              CSV e despacho para a Programação Operacional/App.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{lista.length} rota(s)</Badge>
            <Badge
              variant="outline"
              className={
                modoPercurso === "com_retorno"
                  ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                  : ""
              }
            >
              {modoPercurso === "com_retorno" ? "Com Retorno à Base" : "Sem Retorno (Somente Ida)"}
            </Badge>
            {onAlterarModoPercurso && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 text-[11px]"
                onClick={() =>
                  onAlterarModoPercurso(
                    modoPercurso === "com_retorno" ? "sem_retorno" : "com_retorno",
                  )
                }
              >
                <Navigation className="w-3.5 h-3.5 mr-1" />
                Alternar Percurso
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {semRotas && (
          <p className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] text-amber-800">
            Gere ou importe rotas (Sugerir Veículos & Rotas) para habilitar as exportações e o
            despacho.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className="bg-emerald-600 hover:bg-emerald-700 text-white"
            onClick={() => void copiarWhatsAppTodas()}
            disabled={semRotas}
          >
            <MessageCircle className="w-3.5 h-3.5 mr-1" /> WhatsApp (Todas as Rotas)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setLinksAbertos(true)}
            disabled={semRotas}
          >
            <MapPin className="w-3.5 h-3.5 mr-1" /> Google Maps / Waze (Links)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void gerarPdf("resumo")}
            disabled={semRotas || gerandoPdf !== null}
          >
            {gerandoPdf === "resumo" ? (
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            ) : (
              <FileText className="w-3.5 h-3.5 mr-1" />
            )}
            PDF Resumo Executivo
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void gerarPdf("romaneios")}
            disabled={semRotas || gerandoPdf !== null}
          >
            {gerandoPdf === "romaneios" ? (
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            ) : (
              <FileText className="w-3.5 h-3.5 mr-1" />
            )}
            PDF Romaneios (por Motorista)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void gerarPdf("completo")}
            disabled={semRotas || gerandoPdf !== null}
          >
            {gerandoPdf === "completo" ? (
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5 mr-1" />
            )}
            PDF Completo
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (semRotas) return;
              baixarXlsxRoteirizador(lista, origem);
              toast.success("Planilha Excel (.xlsx) gerada.");
            }}
            disabled={semRotas}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel (.xlsx)
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              if (semRotas) return;
              baixarCsvRoteirizador(lista, origem);
              toast.success("CSV (UTF-8 com BOM) gerado.");
            }}
            disabled={semRotas}
          >
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> CSV (PT-BR)
          </Button>
          {onSalvarTodos && (
            <Button
              type="button"
              size="sm"
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
              onClick={() => void onSalvarTodos()}
              disabled={semRotas || salvandoTodos}
            >
              {salvandoTodos ? (
                <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5 mr-1" />
              )}
              Salvar Todos p/ Programação Operacional
            </Button>
          )}
        </div>

        {!semRotas && (
          <div className="grid gap-2 md:grid-cols-2">
            {lista.map((rota, idx) => (
              <div
                key={rota.id || idx}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-slate-50/60 px-2 py-1.5"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-800">
                    {rota.nome || `Rota ${idx + 1}`}
                    {rota.corredor ? ` · ${rota.corredor}` : ""}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {rota.pedidos?.length || 0} parada(s) ·{" "}
                    {Number(rota.distanciaKm || 0).toFixed(1)} km ·{" "}
                    {rota.modalSugerido || rota.veiculo?.tipoVeiculo || "Veículo"}
                    {rota.kmEstimado ? " · km estimado" : ""}
                  </p>
                </div>
                <div className="flex flex-wrap gap-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={() => void copiarWhatsAppRota(idx)}
                  >
                    <Copy className="w-3 h-3 mr-1" /> WhatsApp
                  </Button>
                  {onDespacharRota && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] border-indigo-300 text-indigo-700"
                      onClick={() => onDespacharRota(idx)}
                    >
                      <Send className="w-3 h-3 mr-1" /> Despachar
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>

      <Dialog open={linksAbertos} onOpenChange={setLinksAbertos}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Navigation className="w-5 h-5 text-indigo-600" /> Links de navegação
            </DialogTitle>
            <DialogDescription>
              Google Maps (rota completa, dividida automaticamente em partes quando necessário) e
              Waze/Google Maps por parada.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {lista.map((rota, idx) => {
              const links = gerarLinksGoogleMapsRota(origem, rota.pedidos || []);
              return (
                <div key={rota.id || idx} className="rounded-lg border p-3">
                  <p className="text-sm font-bold text-slate-800">
                    {rota.nome || `Rota ${idx + 1}`}
                    {rota.corredor ? ` · ${rota.corredor}` : ""}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    {links.map((l) => (
                      <div
                        key={l.parte}
                        className="flex flex-wrap items-center gap-2 text-[11px]"
                      >
                        <span className="font-semibold text-indigo-700">
                          Google Maps
                          {l.totalPartes > 1 ? ` — Parte ${l.parte}/${l.totalPartes}` : ""}
                        </span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 text-[11px]"
                          onClick={() => abrirLink(l.url)}
                        >
                          <ExternalLink className="w-3 h-3 mr-1" /> Abrir rota
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 text-[11px]"
                          onClick={() => void copiarTexto(l.url, "Link Google Maps copiado!")}
                        >
                          <Copy className="w-3 h-3 mr-1" /> Copiar link
                        </Button>
                      </div>
                    ))}
                  </div>

                  <div className="mt-3 overflow-x-auto rounded border">
                    <table className="w-full text-[11px]">
                      <thead className="bg-slate-100 text-slate-600">
                        <tr>
                          <th className="px-2 py-1 text-left">#</th>
                          <th className="px-2 py-1 text-left">Parada</th>
                          <th className="px-2 py-1 text-left">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(rota.pedidos || []).map((p, pIdx) => (
                          <tr key={p.id || pIdx} className="border-t">
                            <td className="px-2 py-1">{pIdx + 1}</td>
                            <td className="px-2 py-1">
                              <p className="font-medium">
                                {p.destinatario || p.cliente || "Destinatário"}
                              </p>
                              <p className="text-slate-500">{textoEnderecoParada(p)}</p>
                            </td>
                            <td className="px-2 py-1">
                              <div className="flex flex-wrap gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px]"
                                  onClick={() => abrirLink(gerarLinkGoogleMapsParada(p))}
                                >
                                  <MapPin className="w-3 h-3 mr-1" /> Maps
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 text-[11px]"
                                  onClick={() => abrirLink(gerarLinkWazeParada(p))}
                                >
                                  <Navigation className="w-3 h-3 mr-1" /> Waze
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 text-[11px]"
                                  onClick={() =>
                                    void copiarTexto(
                                      `${gerarLinkGoogleMapsParada(p)} | ${gerarLinkWazeParada(p)}`,
                                      "Links da parada copiados!",
                                    )
                                  }
                                >
                                  <Copy className="w-3 h-3" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
