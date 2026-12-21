import { useMemo, useState } from "react";
import { toast } from "sonner";
import {
  ClipboardPaste,
  MessageSquareText,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
  MapPin,
  PlusCircle,
  Eraser,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import type { PedidoRoteirizacao } from "@/types/roteirizacao";
import {
  parseTextoParaPedidos,
  type OrigemTextoExtraida,
  type ResultadoConversoesTexto,
} from "@/services/roteirizacao/roteirizadorTextoParser";

export interface MetaImportacaoTexto {
  origem: OrigemTextoExtraida | null;
  duplicatasIgnoradas: number;
  rotasDetectadas: string[];
}

interface ImportadorTextoRoteirizadorProps {
  onImportar: (pedidos: PedidoRoteirizacao[], meta: MetaImportacaoTexto) => void;
  onAplicarOrigem: (origem: OrigemTextoExtraida) => void | Promise<void>;
  origemAtual?: { cep?: string; endereco?: string; cidade?: string; uf?: string };
}

const EXEMPLO_TEXTO = `Origem / Retirada Ipiranga: Ipiranga, São Paulo - SP (CEP 04276-060)

*ROTA 1: Centro / Oeste / Alphaville*
1. Selma: Rua das Flores, 123 - apto 131 - Centro, São Paulo (CEP 01001-000)
2. João: Av. Brigadeiro Faria Lima, 1500 - Sala 309 - Pinheiros, São Paulo (CEP 05426-200)

*ROTA 2: Zona Leste / Mogi das Cruzes*
1. Maria: Rua do Oratório, 500 - bloco 01, apto 51 - Vila Alpina, São Paulo (CEP 03310-000)`;

export default function ImportadorTextoRoteirizador({
  onImportar,
  onAplicarOrigem,
  origemAtual,
}: ImportadorTextoRoteirizadorProps) {
  const [texto, setTexto] = useState("");
  const [resultado, setResultado] = useState<ResultadoConversoesTexto | null>(null);
  const [aplicarOrigemAuto, setAplicarOrigemAuto] = useState(true);

  const previa = useMemo(() => (resultado?.pedidos || []).slice(0, 12), [resultado]);

  const interpretar = () => {
    if (!texto.trim()) {
      toast.error("Cole o texto/WhatsApp com os endereços antes de interpretar.");
      return null;
    }
    const res = parseTextoParaPedidos(texto);
    setResultado(res);
    if (res.pedidos.length === 0) {
      toast.warning("Nenhum endereço reconhecido no texto colado.");
      return res;
    }
    if (res.origem && aplicarOrigemAuto) {
      void onAplicarOrigem(res.origem);
    }
    if (res.duplicatasIgnoradas > 0) {
      toast.warning(
        `${res.duplicatasIgnoradas} duplicata(s) ignorada(s) automaticamente. ${res.pedidos.length} parada(s) única(s).`,
      );
    } else {
      toast.success(`${res.pedidos.length} parada(s) reconhecida(s) no texto.`);
    }
    return res;
  };

  const importar = () => {
    const res = resultado || interpretar();
    if (!res || res.pedidos.length === 0) return;
    onImportar(res.pedidos, {
      origem: res.origem,
      duplicatasIgnoradas: res.duplicatasIgnoradas,
      rotasDetectadas: res.rotasDetectadas,
    });
  };

  const colarClipboard = async () => {
    try {
      if (!navigator.clipboard?.readText) {
        toast.info("Use Ctrl+V para colar o texto no campo.");
        return;
      }
      const t = await navigator.clipboard.readText();
      if (!t.trim()) {
        toast.info("A área de transferência está vazia.");
        return;
      }
      setTexto(t);
      toast.success("Texto colado da área de transferência.");
    } catch {
      toast.info("Não foi possível ler a área de transferência — use Ctrl+V.");
    }
  };

  return (
    <Card className="border-indigo-300 bg-indigo-50/40">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-bold flex items-center gap-2 text-indigo-900">
              <MessageSquareText className="w-4 h-4 text-indigo-600" />
              Colar Texto / WhatsApp (destaque principal)
            </CardTitle>
            <CardDescription className="text-xs">
              Cole rotas, listas de endereços ou mensagens do WhatsApp. O parser entende
              Origem/Retirada, paradas numeradas, múltiplas rotas (*ROTA 1*/*ROTA 2*) e listas
              livres separadas por linha, “;” ou tabulação.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void colarClipboard()}>
              <ClipboardPaste className="w-3.5 h-3.5 mr-1" /> Colar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setTexto(EXEMPLO_TEXTO);
                setResultado(null);
              }}
            >
              Carregar Exemplo
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setTexto("");
                setResultado(null);
              }}
              disabled={!texto && !resultado}
            >
              <Eraser className="w-3.5 h-3.5 mr-1" /> Limpar
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <Textarea
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          placeholder={EXEMPLO_TEXTO}
          className="min-h-[170px] bg-white font-mono text-xs"
          aria-label="Texto de endereços para importar"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <Checkbox
              checked={aplicarOrigemAuto}
              onCheckedChange={(v) => setAplicarOrigemAuto(Boolean(v))}
            />
            Preencher Local de Carregamento automaticamente com a Origem detectada
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
              onClick={interpretar}
            >
              <Sparkles className="w-3.5 h-3.5 mr-1" /> Interpretar Texto
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              onClick={importar}
              disabled={(resultado?.pedidos.length || 0) === 0 && !texto.trim()}
            >
              <PlusCircle className="w-3.5 h-3.5 mr-1" />
              Importar {resultado?.pedidos.length ? `${resultado.pedidos.length} paradas` : "paradas"} ao Lote
            </Button>
          </div>
        </div>

        {resultado && (
          <div className="space-y-2 rounded-lg border border-indigo-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-emerald-100 text-emerald-800 border border-emerald-300">
                <CheckCircle2 className="w-3 h-3 mr-1" />
                {resultado.pedidos.length} parada(s) única(s)
              </Badge>
              {resultado.duplicatasIgnoradas > 0 && (
                <Badge className="bg-amber-100 text-amber-800 border border-amber-300">
                  <AlertTriangle className="w-3 h-3 mr-1" />
                  {resultado.duplicatasIgnoradas} duplicata(s) ignorada(s)
                </Badge>
              )}
              {resultado.rotasDetectadas.length > 0 && (
                <Badge variant="outline">
                  Rotas no texto: {resultado.rotasDetectadas.join(" • ")}
                </Badge>
              )}
            </div>

            {resultado.duplicatasIgnoradas > 0 && (
              <p className="text-[11px] text-amber-700">
                Endereços repetidos foram removidos automaticamente (comparação por
                destinatário + logradouro + número + complemento + CEP). Paradas distintas no
                mesmo prédio/apto (ex.: apto 131 x apto 151) são preservadas.
              </p>
            )}

            {resultado.origem && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-indigo-200 bg-indigo-50 p-2 text-xs">
                <div className="min-w-0">
                  <p className="font-bold text-indigo-900 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5" /> Origem detectada: {resultado.origem.rotulo}
                  </p>
                  <p className="text-slate-700">
                    {resultado.origem.enderecoCompleto}
                    {resultado.origem.cep ? ` · CEP ${resultado.origem.cep}` : ""}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="border-indigo-300 text-indigo-700"
                  onClick={() => void onAplicarOrigem(resultado.origem!)}
                >
                  Usar como Local de Carregamento
                </Button>
              </div>
            )}

            {origemAtual?.cep && (
              <p className="text-[11px] text-slate-500">
                Local de Carregamento atual: {origemAtual.endereco || "—"} · CEP{" "}
                {origemAtual.cep} · {origemAtual.cidade || "—"}/{origemAtual.uf || "—"}
              </p>
            )}

            {previa.length > 0 && (
              <div className="overflow-x-auto rounded border">
                <table className="w-full text-[11px]">
                  <thead className="bg-slate-100 text-slate-600">
                    <tr>
                      <th className="px-2 py-1 text-left">#</th>
                      <th className="px-2 py-1 text-left">Rota</th>
                      <th className="px-2 py-1 text-left">Destinatário</th>
                      <th className="px-2 py-1 text-left">Endereço</th>
                      <th className="px-2 py-1 text-left">Complemento</th>
                      <th className="px-2 py-1 text-left">Bairro</th>
                      <th className="px-2 py-1 text-left">Cidade</th>
                      <th className="px-2 py-1 text-left">CEP</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.map((p, idx) => (
                      <tr key={p.id} className="border-t">
                        <td className="px-2 py-1">{idx + 1}</td>
                        <td className="px-2 py-1">{p.rotaTexto || "—"}</td>
                        <td className="px-2 py-1">{p.destinatario}</td>
                        <td className="px-2 py-1">
                          {[p.endereco, p.numero].filter(Boolean).join(", ")}
                        </td>
                        <td className="px-2 py-1">{p.complemento || "—"}</td>
                        <td className="px-2 py-1">{p.bairro || "—"}</td>
                        <td className="px-2 py-1">{p.cidade || "—"}</td>
                        <td className="px-2 py-1 font-mono">{p.cep || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {resultado.pedidos.length > previa.length && (
                  <p className="px-2 py-1 text-[10px] text-slate-500">
                    Exibindo {previa.length} de {resultado.pedidos.length} paradas.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
