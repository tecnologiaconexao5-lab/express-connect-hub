import { AlertTriangle, MapPin, Plus, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import type { PedidoRoteirizacao } from "@/types/roteirizacao";
import { calcularCubagemPedido } from "@/services/roteirizacaoService";
import { temCoordenadaValida } from "@/services/roteirizacaoMapbox";

interface GradeParadasRoteirizadorProps {
  pedidos: PedidoRoteirizacao[];
  onChange: (pedidos: PedidoRoteirizacao[]) => void;
  onSugerir?: () => void;
  sugerindo?: boolean;
}

type CampoEditavel =
  | "destinatario"
  | "endereco"
  | "numero"
  | "complemento"
  | "bairro"
  | "cidade"
  | "estado"
  | "cep"
  | "pesoKg"
  | "quantidadeVolumes"
  | "janelaInicio"
  | "janelaFim"
  | "observacoes";

function paradaVaziaGrade(index: number): PedidoRoteirizacao {
  return {
    id: `GRID-${Date.now()}-${index}`,
    numeroPedido: `MAN-${String(index + 1).padStart(2, "0")}`,
    cliente: "Manual",
    destinatario: "",
    telefone: "",
    cep: "",
    enderecoCompleto: "",
    endereco: "",
    numero: "",
    complemento: "",
    bairro: "",
    cidade: "",
    estado: "",
    latitude: 0,
    longitude: 0,
    pesoKg: 1,
    quantidadeVolumes: 1,
    comprimentoCm: 0,
    larguraCm: 0,
    alturaCm: 0,
    cubagemM3: 0,
    tipoCarga: "seco",
    secoOuRefrigerado: "seco",
    prioridade: "media",
    observacoes: "",
    status: "pendente",
    dadosFaltantes: ["endereço", "peso", "dimensões"],
    pesoEstimado: true,
  };
}

export default function GradeParadasRoteirizador({
  pedidos,
  onChange,
  onSugerir,
  sugerindo = false,
}: GradeParadasRoteirizadorProps) {
  const atualizarCampo = (id: string, campo: CampoEditavel, valor: string) => {
    const numericos: CampoEditavel[] = ["pesoKg", "quantidadeVolumes"];
    const convertido = numericos.includes(campo) ? Number(valor) || 0 : valor;

    const atualizados = pedidos.map((p) => {
      if (p.id !== id) return p;
      const alterouEndereco = [
        "endereco",
        "numero",
        "complemento",
        "bairro",
        "cidade",
        "estado",
        "cep",
      ].includes(campo);

      const base: PedidoRoteirizacao = {
        ...p,
        [campo]: convertido,
      } as PedidoRoteirizacao;

      if (campo === "pesoKg") {
        base.pesoEstimado = !(Number(convertido) > 0);
        base.dadosFaltantes = (base.dadosFaltantes || []).filter((d) => d !== "peso");
      }
      if (alterouEndereco) {
        base.enderecoCompleto = [base.endereco, base.numero, base.complemento, base.bairro]
          .filter(Boolean)
          .join(", ");
        base.latitude = 0;
        base.longitude = 0;
        base.geocodificacaoFalhou = false;
      }
      base.cubagemM3 = calcularCubagemPedido(base);
      return base;
    });
    onChange(atualizados);
  };

  const adicionarLinha = () => {
    onChange([...pedidos, paradaVaziaGrade(pedidos.length)]);
  };

  const removerLinha = (id: string) => {
    onChange(pedidos.filter((p) => p.id !== id));
  };

  const campoInput = (
    p: PedidoRoteirizacao,
    campo: CampoEditavel,
    placeholder: string,
    width: string,
    tipo: "text" | "number" | "time" = "text",
  ) => (
    <input
      type={tipo}
      aria-label={`${campo} da parada ${p.destinatario || p.id}`}
      value={String((p[campo] as string | number | undefined) ?? "")}
      onChange={(e) => atualizarCampo(p.id, campo, e.target.value)}
      placeholder={placeholder}
      className={`h-7 rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700 focus:outline-none focus:ring-1 focus:ring-indigo-400 ${width}`}
    />
  );

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-medium flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-500" />
              Paradas do Lote — Grade Editável
            </CardTitle>
            <CardDescription className="text-xs">
              Edite diretamente na tabela (endereço, complemento, bairro, cidade, CEP, peso,
              volumes e janela opcional). Paradas sem coordenada ficam em laranja.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={adicionarLinha}>
              <Plus className="w-3.5 h-3.5 mr-1" /> Adicionar Parada
            </Button>
            {onSugerir && (
              <Button
                type="button"
                size="sm"
                className="bg-indigo-600 hover:bg-indigo-700 text-white"
                onClick={onSugerir}
                disabled={sugerindo || pedidos.length === 0}
              >
                <Wand2 className="w-3.5 h-3.5 mr-1" />
                {sugerindo ? "Sugerindo..." : "Sugerir Veículos & Rotas"}
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {pedidos.length === 0 ? (
          <div className="rounded-lg border-2 border-dashed p-6 text-center text-sm text-slate-500">
            Nenhuma parada no lote. Cole um texto/WhatsApp, importe uma planilha, carregue OS
            pendentes ou adicione linhas manualmente.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[1480px] text-[11px]">
              <thead className="bg-slate-100 text-slate-600">
                <tr>
                  <th className="px-2 py-1 text-left">#</th>
                  <th className="px-2 py-1 text-left">Destinatário</th>
                  <th className="px-2 py-1 text-left">Logradouro</th>
                  <th className="px-2 py-1 text-left">Nº</th>
                  <th className="px-2 py-1 text-left">Complemento</th>
                  <th className="px-2 py-1 text-left">Bairro</th>
                  <th className="px-2 py-1 text-left">Cidade</th>
                  <th className="px-2 py-1 text-left">UF</th>
                  <th className="px-2 py-1 text-left">CEP</th>
                  <th className="px-2 py-1 text-left">Peso (kg)</th>
                  <th className="px-2 py-1 text-left">Vol.</th>
                  <th className="px-2 py-1 text-left">Jan. Início</th>
                  <th className="px-2 py-1 text-left">Jan. Fim</th>
                  <th className="px-2 py-1 text-left">Coord.</th>
                  <th className="px-2 py-1" />
                </tr>
              </thead>
              <tbody>
                {pedidos.map((p, idx) => {
                  const falhouGeo =
                    p.geocodificacaoFalhou ||
                    (!temCoordenadaValida(p.latitude, p.longitude) && Boolean(p.endereco || p.cep));
                  return (
                    <tr
                      key={p.id}
                      className={
                        "border-t align-middle " +
                        (p.geocodificacaoFalhou ? "bg-orange-50" : "hover:bg-slate-50")
                      }
                    >
                      <td className="px-2 py-1 text-slate-500">{idx + 1}</td>
                      <td className="px-2 py-1">
                        {campoInput(p, "destinatario", "Nome", "w-32")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "endereco", "Rua / Av.", "w-44")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "numero", "Nº", "w-14")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "complemento", "Apto/Bloco/Sala", "w-28")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "bairro", "Bairro", "w-28")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "cidade", "Cidade", "w-28")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "estado", "UF", "w-12")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "cep", "00000-000", "w-24")}
                      </td>
                      <td className="px-2 py-1">
                        <div className="flex items-center gap-1">
                          {campoInput(p, "pesoKg", "0", "w-16", "number")}
                          {p.pesoEstimado && (
                            <span className="text-[10px] text-amber-600" title="Peso não informado">
                              *
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "quantidadeVolumes", "1", "w-12", "number")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "janelaInicio", "", "w-24", "time")}
                      </td>
                      <td className="px-2 py-1">
                        {campoInput(p, "janelaFim", "", "w-24", "time")}
                      </td>
                      <td className="px-2 py-1">
                        {p.geocodificacaoFalhou ? (
                          <Badge
                            variant="outline"
                            className="border-orange-300 bg-orange-100 text-[9px] text-orange-800"
                            title="Não foi possível geocodificar automaticamente. Ajuste o endereço/CEP ou use 'Sugerir Veículos & Rotas' novamente."
                          >
                            <AlertTriangle className="w-3 h-3 mr-1" /> Sem coordenada
                          </Badge>
                        ) : falhouGeo && !p.geocodificacaoFalhou ? (
                          <Badge
                            variant="outline"
                            className="border-orange-200 bg-orange-50 text-[9px] text-orange-700"
                            title="Coordenada ainda não calculada — será estimada/geocodificada na sugestão de rotas."
                          >
                            Pendente
                          </Badge>
                        ) : (
                          <Badge
                            variant="outline"
                            className="border-emerald-200 bg-emerald-50 text-[9px] text-emerald-700"
                          >
                            OK
                          </Badge>
                        )}
                      </td>
                      <td className="px-2 py-1 text-center">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="h-7 w-7 text-rose-500"
                          onClick={() => removerLinha(p.id)}
                          aria-label={`Remover parada ${p.destinatario || idx + 1}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {pedidos.length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <Badge variant="outline">{pedidos.length} parada(s)</Badge>
            <Badge variant="outline">
              {pedidos.reduce((a, p) => a + (Number(p.pesoKg) || 0), 0).toFixed(1)} kg
            </Badge>
            <Badge variant="outline">
              {pedidos.reduce((a, p) => a + (Number(p.quantidadeVolumes) || 0), 0)} vol.
            </Badge>
            {pedidos.some((p) => p.pesoEstimado) && (
              <span className="text-amber-700">
                * peso não informado — ajuste o modal se a carga for volumosa.
              </span>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
