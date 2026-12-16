import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { MapPin, Search, Loader2, FileSpreadsheet, Wallet, Download, ShieldCheck, Star, Copy, Check } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ImportadorRotaInteligente from "./ImportadorRotaInteligente";
import {
  exportarRomaneioExcel,
  romaneioModelo7Oliveiras,
  type RomaneioCabecalho,
  type RomaneioParada,
} from "@/services/operacao/romaneioImportService";
import {
  faturamentoClientePorKm,
  type FaixaKmCliente,
} from "@/services/operacao/tabelaFaixaKmService";
import type { OrigemCliente, RegrasExecucaoApp } from "@/services/operacao/programacaoOperacionalService";
import { geocodificarEndereco } from "@/services/roteirizacaoMapbox";
import {
  buscarHistoricoEnderecosCliente,
  salvarEnderecoFavoritoCliente,
  type EnderecoHistoricoCliente,
} from "@/services/clientes/historicoEnderecosCliente";
import { montarResumoRotaWhatsApp, estimarTempoRotaMin } from "@/lib/rotaWhatsApp";

export interface RoteiroParadasTabProps {
  clienteId: string;
  clienteNome: string;
  tipoVeiculo?: string;
  kmTotal: number;
  origem: OrigemCliente | null;
  onOrigemChange: (origem: OrigemCliente) => void;
  paradas: RomaneioParada[];
  carregandoParadas?: boolean;
  onParadasChange: (paradas: RomaneioParada[]) => void;
  cabecalho: RomaneioCabecalho;
  onCabecalhoChange: (cabecalho: RomaneioCabecalho) => void;
  onUsarValorCliente?: (valor: number) => void;
  onKmTotalChange?: (km: number) => void;
  regrasApp?: RegrasExecucaoApp;
  codigoAlocacao?: string;
  dataAlocacao?: string;
  horario?: string;
  veiculoPlaca?: string;
}

export default function RoteiroParadasTab({
  clienteId,
  clienteNome,
  tipoVeiculo,
  kmTotal,
  origem,
  onOrigemChange,
  paradas,
  carregandoParadas,
  onParadasChange,
  cabecalho,
  onCabecalhoChange,
  onUsarValorCliente,
  onKmTotalChange,
  regrasApp,
  codigoAlocacao,
  dataAlocacao,
  horario,
  veiculoPlaca,
}: RoteiroParadasTabProps) {
  const [buscandoCep, setBuscandoCep] = useState(false);
  const [buscandoFaixa, setBuscandoFaixa] = useState(false);
  const [geocodificando, setGeocodificando] = useState(false);
  const [carregandoModelo, setCarregandoModelo] = useState(false);
  const [favoritos, setFavoritos] = useState<EnderecoHistoricoCliente[]>([]);
  const [carregandoFavoritos, setCarregandoFavoritos] = useState(false);
  const [salvandoFavorito, setSalvandoFavorito] = useState(false);
  const [copiadoRota, setCopiadoRota] = useState(false);
  const [faixa, setFaixa] = useState<FaixaKmCliente | null>(null);
  const [valorSugerido, setValorSugerido] = useState(0);
  const [detalheFaixa, setDetalheFaixa] = useState("");
  const ultimaConsultaGeoRef = useRef("");

  useEffect(() => {
    setFaixa(null);
    setValorSugerido(0);
    setDetalheFaixa("");
  }, [clienteId, tipoVeiculo]);

  // Endereços favoritos (★) do cliente vinculado (tabela enderecos_clientes).
  useEffect(() => {
    let ativo = true;
    setFavoritos([]);
    if (!clienteId) return () => { ativo = false; };
    setCarregandoFavoritos(true);
    buscarHistoricoEnderecosCliente(clienteId)
      .then((lista) => {
        if (ativo) setFavoritos(lista);
      })
      .catch(() => {
        if (ativo) setFavoritos([]);
      })
      .finally(() => {
        if (ativo) setCarregandoFavoritos(false);
      });
    return () => { ativo = false; };
  }, [clienteId]);

  // PIN de entrega: gera 4 dígitos por parada quando a regra está ativa.
  useEffect(() => {
    if (!regrasApp?.exigir_pin_entrega || paradas.length === 0) return;
    if (paradas.every((p) => p.pin_entrega)) return;
    onParadasChange(
      paradas.map((p) =>
        p.pin_entrega ? p : { ...p, pin_entrega: String(Math.floor(1000 + Math.random() * 9000)) },
      ),
    );
  }, [regrasApp?.exigir_pin_entrega, paradas, onParadasChange]);

  const o = origem || {};

  const consultaOrigem = (atual: OrigemCliente) =>
    [atual.logradouro, atual.numero, atual.bairro, atual.cidade, atual.uf, atual.cep]
      .filter(Boolean)
      .join(", ");

  const setOrigemCampo = (campo: keyof OrigemCliente, valor: string) => {
    // editar qualquer campo do endereço invalida as coordenadas antigas
    onOrigemChange({ ...o, [campo]: valor, latitude: null, longitude: null });
  };

  // Geocodifica a origem para que a rota seja despachada com coordenadas reais.
  useEffect(() => {
    if (!o.logradouro || !o.cidade) return;
    if (o.latitude != null && o.longitude != null) return;
    const consulta = consultaOrigem(o);
    if (!consulta || consulta === ultimaConsultaGeoRef.current) return;

    const timer = setTimeout(() => {
      ultimaConsultaGeoRef.current = consulta;
      setGeocodificando(true);
      geocodificarEndereco(consulta)
        .then((coord) => {
          if (coord) {
            onOrigemChange({ ...o, latitude: coord.latitude, longitude: coord.longitude });
          }
        })
        .catch(() => {})
        .finally(() => setGeocodificando(false));
    }, 600);

    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [o.logradouro, o.numero, o.bairro, o.cidade, o.uf, o.cep, o.latitude, o.longitude]);

  const buscarCep = async () => {
    const cep = String(o.cep || "").replace(/\D/g, "");
    if (cep.length !== 8) {
      toast.error("Informe um CEP com 8 dígitos.");
      return;
    }
    setBuscandoCep(true);
    try {
      const resp = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const json = (await resp.json()) as {
        erro?: boolean;
        logradouro?: string;
        bairro?: string;
        localidade?: string;
        uf?: string;
      };
      if (json?.erro) {
        toast.error("CEP não encontrado.");
        return;
      }
      const enderecoCompleto: OrigemCliente = {
        ...o,
        cep: `${cep.slice(0, 5)}-${cep.slice(5)}`,
        logradouro: json.logradouro || o.logradouro || "",
        bairro: json.bairro || o.bairro || "",
        cidade: json.localidade || o.cidade || "",
        uf: json.uf || o.uf || "",
        latitude: null,
        longitude: null,
      };
      onOrigemChange(enderecoCompleto);

      const consulta = consultaOrigem(enderecoCompleto);
      if (consulta) {
        ultimaConsultaGeoRef.current = consulta;
        setGeocodificando(true);
        const coord = await geocodificarEndereco(consulta).catch(() => null);
        if (coord) {
          onOrigemChange({
            ...enderecoCompleto,
            latitude: coord.latitude,
            longitude: coord.longitude,
          });
        }
        setGeocodificando(false);
      }

      toast.success("Endereço de origem preenchido via ViaCEP.");
    } catch {
      toast.error("Não foi possível consultar o CEP agora.");
    } finally {
      setBuscandoCep(false);
    }
  };

  const buscarFaixa = async () => {
    setBuscandoFaixa(true);
    try {
      const res = await faturamentoClientePorKm({
        clienteId,
        clienteNome,
        tipoVeiculo,
        km: Number(kmTotal) || 0,
      });
      setFaixa(res.faixa);
      setValorSugerido(res.valorSugerido);
      setDetalheFaixa(res.detalhe);
      if (!res.faixa) toast.warning("Nenhuma faixa de KM ativa encontrada para este cliente/veículo.");
      else toast.success("Faixa de KM localizada.");
    } finally {
      setBuscandoFaixa(false);
    }
  };

  // Carrega o romaneio modelo real (7Oliveiras) e geocodifica as entregas.
  const carregarModelo = async () => {
    const modelo = romaneioModelo7Oliveiras();
    setCarregandoModelo(true);
    try {
      const paradasGeo = await Promise.all(
        modelo.paradas.map(async (p) => {
          const consulta = [p.endereco, p.numero, p.bairro, p.cidade, p.uf, p.cep]
            .filter(Boolean)
            .join(", ");
          const coord = consulta ? await geocodificarEndereco(consulta).catch(() => null) : null;
          return coord ? { ...p, latitude: coord.latitude, longitude: coord.longitude } : p;
        }),
      );
      onParadasChange(paradasGeo);
      onCabecalhoChange(modelo.cabecalho);
      onKmTotalChange?.(modelo.cabecalho.km_total);
      if (onUsarValorCliente) onUsarValorCliente(modelo.cabecalho.valor_frete_cliente);
      toast.success("Romaneio modelo 7Oliveiras carregado: 9 entregas · 76 km · R$ 312,00.");
    } finally {
      setCarregandoModelo(false);
    }
  };

  // Aplica um endereço favorito (★) como origem de coleta.
  const aplicarFavorito = (f: EnderecoHistoricoCliente) => {
    onOrigemChange({
      cep: f.cep || "",
      logradouro: f.logradouro || "",
      numero: f.numero || "",
      complemento: f.complemento || "",
      bairro: f.bairro || "",
      cidade: f.cidade || "",
      uf: f.uf || "",
      latitude: f.latitude ?? null,
      longitude: f.longitude ?? null,
    });
    toast.success(`Endereço "${f.nomeLocal || f.logradouro || "favorito"}" aplicado à origem.`);
  };

  const kmRotaEfetivo = Number(kmTotal) > 0 ? Number(kmTotal) : Number(cabecalho.km_total || 0);

  const copiarRotaKm = async () => {
    if (paradas.length === 0 && !origem) {
      toast.warning("Carregue ou informe a rota/paradas antes de copiar.");
      return;
    }
    const msg = montarResumoRotaWhatsApp({
      codigoAlocacao,
      cliente: clienteNome,
      data: dataAlocacao || cabecalho.data,
      horario,
      veiculoPlaca: veiculoPlaca || cabecalho.veiculo_placa,
      origem,
      paradas,
      kmTotal: kmRotaEfetivo,
      tempoMedioMin: estimarTempoRotaMin(kmRotaEfetivo, paradas.length),
    });
    try {
      await navigator.clipboard.writeText(msg);
      setCopiadoRota(true);
      setTimeout(() => setCopiadoRota(false), 2000);
      toast.success("Rota & KM copiados para a área de transferência.");
    } catch {
      toast.error("Não foi possível copiar a rota para a área de transferência.");
    }
  };

  // Salva o endereço atual da origem como favorito do cliente.
  const salvarFavoritoAtual = async () => {
    if (!clienteId) {
      toast.error("Vincule um cliente para salvar endereços favoritos.");
      return;
    }
    if (!o.logradouro) {
      toast.error("Preencha ao menos o logradouro da origem para salvar o favorito.");
      return;
    }
    setSalvandoFavorito(true);
    try {
      const res = await salvarEnderecoFavoritoCliente(clienteId, {
        tipoEndereco: "Coleta",
        nomeLocal: [o.logradouro, o.numero].filter(Boolean).join(", "),
        cep: o.cep,
        logradouro: o.logradouro,
        numero: o.numero,
        complemento: o.complemento,
        bairro: o.bairro,
        cidade: o.cidade,
        uf: o.uf,
        latitude: o.latitude ?? null,
        longitude: o.longitude ?? null,
      });
      if (!res.ok) {
        toast.error(res.erro || "Não foi possível salvar o favorito.");
        return;
      }
      toast.success(res.atualizado ? "Endereço favorito atualizado (★)." : "Endereço salvo nos favoritos (★).");
      const lista = await buscarHistoricoEnderecosCliente(clienteId);
      setFavoritos(lista);
    } finally {
      setSalvandoFavorito(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <MapPin className="w-4 h-4 text-primary" /> Origem do Cliente (Local de Coleta)
          </CardTitle>
          <CardDescription className="text-xs">
            Preenchida automaticamente pelo cadastro do cliente. Confirme o CEP para completar via ViaCEP; as coordenadas são geocodificadas para despachar a rota.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="space-y-1">
              <Label className="text-xs">CEP</Label>
              <div className="flex gap-1">
                <Input value={String(o.cep || "")} onChange={(e) => setOrigemCampo("cep", e.target.value)} className="h-8 text-xs" />
                <Button type="button" size="icon" variant="outline" className="h-8 w-8" onClick={buscarCep} disabled={buscandoCep}>
                  {buscandoCep ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1 md:col-span-2">
              <Label className="text-xs">Logradouro</Label>
              <Input value={String(o.logradouro || "")} onChange={(e) => setOrigemCampo("logradouro", e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Número</Label>
              <Input value={String(o.numero || "")} onChange={(e) => setOrigemCampo("numero", e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Bairro</Label>
              <Input value={String(o.bairro || "")} onChange={(e) => setOrigemCampo("bairro", e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Cidade</Label>
              <Input value={String(o.cidade || "")} onChange={(e) => setOrigemCampo("cidade", e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1 w-24">
              <Label className="text-xs">UF</Label>
              <Input value={String(o.uf || "")} onChange={(e) => setOrigemCampo("uf", e.target.value.toUpperCase().slice(0, 2))} className="h-8 text-xs" />
            </div>
          </div>
          {(!o.cidade || !o.logradouro) && (
            <p className="text-[11px] text-rose-600">
              Origem incompleta. Informe ao menos Logradouro e Cidade para despachar a rota.
            </p>
          )}
          {o.latitude != null && o.longitude != null ? (
            <p className="text-[11px] text-emerald-600">
              Origem geocodificada: {Number(o.latitude).toFixed(5)}, {Number(o.longitude).toFixed(5)}
            </p>
          ) : geocodificando ? (
            <p className="text-[11px] text-slate-500 flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Geocodificando origem...
            </p>
          ) : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 text-xs text-amber-700 border-amber-200 bg-amber-50 hover:bg-amber-100"
              onClick={salvarFavoritoAtual}
              disabled={salvandoFavorito || !clienteId || !o.logradouro}
              title="Salvar o endereço atual como favorito (★) do cliente"
            >
              {salvandoFavorito ? (
                <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
              ) : (
                <Star className="w-3.5 h-3.5 mr-1" />
              )}
              Favoritos (★) — Salvar Endereço
            </Button>
            {carregandoFavoritos ? (
              <span className="text-[10px] text-slate-400 flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" /> Carregando favoritos...
              </span>
            ) : favoritos.length === 0 ? (
              <span className="text-[10px] text-slate-400">Nenhum endereço favorito do cliente.</span>
            ) : (
              favoritos.slice(0, 8).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => aplicarFavorito(f)}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-amber-400 hover:bg-amber-50"
                  title={[f.logradouro, f.numero, f.bairro, f.cidade].filter(Boolean).join(", ")}
                >
                  <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                  {f.nomeLocal || f.logradouro || "Endereço"}
                  {f.cidade && <span className="text-slate-400">· {f.cidade}</span>}
                </button>
              ))
            )}
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] text-slate-500">
          Teste end-to-end: carrega o romaneio 050.757 (9 entregas · 76 km · R$ 312,00) e geocodifica os endereços.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
            onClick={() => void copiarRotaKm()}
            disabled={paradas.length === 0 && !origem}
            title="Copiar rota, endereços, KM e tempo estimado para o WhatsApp"
          >
            {copiadoRota ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
            {copiadoRota ? "Copiado!" : "Copiar Rota & KM"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={carregarModelo}
            disabled={carregandoModelo}
          >
            {carregandoModelo ? (
              <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5 mr-1" />
            )}
            Carregar Romaneio Modelo
          </Button>
        </div>
      </div>

      <ImportadorRotaInteligente
        valor={paradas}
        valorCabecalho={cabecalho}
        carregando={carregandoParadas}
        origem={origem}
        onKmTotalChange={(km) => onKmTotalChange?.(km)}
        onChangeParadas={onParadasChange}
        onChangeCabecalho={onCabecalhoChange}
        onAplicar={(dados) => {
          onParadasChange(dados.paradas);
          onCabecalhoChange(dados.cabecalho);
          if (dados.cabecalho.km_total > 0 && Number(kmTotal) <= 0) {
            onKmTotalChange?.(dados.cabecalho.km_total);
          }
        }}
        titulo="Importar Rota da Alocação (Foto, PDF ou Planilha)"
        descricao="A grade abaixo alimenta o Roteiro & Paradas e o App do motorista. As paradas são gravadas automaticamente ao clicar em Salvar na Grade ou Despachar para App."
        compacto
      />

      {regrasApp?.exigir_pin_entrega && paradas.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-600" /> PINs de Entrega (4 dígitos)
            </CardTitle>
            <CardDescription className="text-xs">
              Clique em um PIN para copiar e repassar ao destinatário. O PIN é gravado em <code>rota_paradas.metadata.pin_entrega</code>.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-[11px]">
            {paradas.map((p, idx) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  if (!p.pin_entrega) return;
                  void navigator.clipboard.writeText(p.pin_entrega);
                  toast.success(`PIN ${p.pin_entrega} copiado.`);
                }}
                className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-semibold text-amber-800 hover:bg-amber-100"
                title="Copiar PIN de entrega"
              >
                {p.numero_nota ? `NF ${p.numero_nota}` : p.destinatario || `Parada ${idx + 1}`} · PIN {p.pin_entrega || "—"}
              </button>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <Wallet className="w-4 h-4 text-emerald-600" /> Faturamento do Cliente por Faixa de KM
          </CardTitle>
          <CardDescription className="text-xs">
            Consulta a tabela de preços do cliente pela faixa de KM total. O repasse do prestador é independente.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="rounded-lg border bg-slate-50 px-3 py-1.5">
              KM total da rota: <strong>{Number(kmTotal || 0).toFixed(1)} km</strong>
            </span>
            <Button type="button" size="sm" variant="outline" onClick={buscarFaixa} disabled={buscandoFaixa}>
              {buscandoFaixa ? <Loader2 className="w-3.5 h-3.5 mr-1 animate-spin" /> : <Search className="w-3.5 h-3.5 mr-1" />}
              Buscar faixa de KM
            </Button>
            {cabecalho.valor_frete_cliente > 0 && (
              <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-emerald-800">
                Frete informado no romaneio: <strong>R$ {Number(cabecalho.valor_frete_cliente).toFixed(2)}</strong>
              </span>
            )}
          </div>

          {faixa && (
            <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3 text-xs text-indigo-900">
              <p className="font-bold">
                {faixa.tabelaNome} · faixa {faixa.kmInicial}–{faixa.kmFinal === Number.MAX_SAFE_INTEGER ? "∞" : faixa.kmFinal} km
              </p>
              <p className="text-[11px] mt-0.5">{detalheFaixa}</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="rounded-md bg-white px-2 py-1 font-bold text-indigo-700">
                  Faturamento sugerido: R$ {valorSugerido.toFixed(2)}
                </span>
                {onUsarValorCliente && (
                  <Button type="button" size="sm" className="h-7 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={() => onUsarValorCliente(valorSugerido)}>
                    Usar no faturamento
                  </Button>
                )}
                {onUsarValorCliente && cabecalho.valor_frete_cliente > 0 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7"
                    onClick={() => onUsarValorCliente(Number(cabecalho.valor_frete_cliente))}
                  >
                    Usar frete do romaneio (R$ {Number(cabecalho.valor_frete_cliente).toFixed(2)})
                  </Button>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                if (!paradas.length) {
                  toast.warning("Nada para exportar.");
                  return;
                }
                try {
                  exportarRomaneioExcel(paradas, cabecalho, `rota-${clienteNome || "alocacao"}`);
                  toast.success("Rota exportada em .xlsx.");
                } catch (e) {
                  console.error("[RoteiroParadasTab] Falha ao exportar planilha:", e);
                  toast.error(e instanceof Error ? e.message : "Não foi possível gerar a planilha .xlsx.");
                }
              }}
              disabled={!paradas.length}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Exportar rota (.xlsx)
            </Button>
          </div>
        </CardContent>
      </Card>

      {regrasApp && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-bold flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-indigo-600" /> Regras de Execução no App do Motorista
            </CardTitle>
            <CardDescription className="text-xs">
              Definidas em Dados da Alocação e aplicadas ao despachar a rota.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-[11px]">
            {([
              ["Foto do canhoto", regrasApp.exigir_foto_canhoto],
              ["Assinatura digital", regrasApp.exigir_assinatura],
              ["Geofencing / raio", regrasApp.validar_geofencing],
              ["WhatsApp destinatários", regrasApp.notificar_whatsapp],
              ["Disponível no App ao salvar", regrasApp.disponibilizar_app],
              ["PIN de entrega (4 dígitos)", regrasApp.exigir_pin_entrega],
            ] as Array<[string, boolean]>).map(([label, ativo]) => (
              <span
                key={label}
                className={`rounded-full border px-2.5 py-1 font-semibold ${
                  ativo
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                    : "border-slate-200 bg-slate-50 text-slate-500"
                }`}
              >
                {ativo ? "✓" : "—"} {label}
              </span>
            ))}
            <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700">
              KM: {regrasApp.modo_apuracao_km === "rota" ? "definido pela rota" : "informado pelo prestador"}
            </span>
          </CardContent>
        </Card>
      )}

      <div className="flex justify-end border-t border-slate-100 pt-3">
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-8 text-xs border-sky-200 bg-sky-50 text-sky-700 hover:bg-sky-100"
          onClick={() => void copiarRotaKm()}
          disabled={paradas.length === 0 && !origem}
        >
          {copiadoRota ? <Check className="w-3.5 h-3.5 mr-1 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1" />}
          {copiadoRota ? "Copiado!" : "Copiar Rota & KM (WhatsApp)"}
        </Button>
      </div>
    </div>
  );
}
