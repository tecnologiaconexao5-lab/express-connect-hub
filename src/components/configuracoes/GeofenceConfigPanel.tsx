import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Shield,
  Timer,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import {
  DEFAULT_GEOFENCE_CONFIG,
  desativarGeofenceConfig,
  listarConfiguracoesDoCliente,
  listarUnidadesDoCliente,
  obterConfigCliente,
  obterConfigTransportadora,
  obterConfigUnidade,
  salvarGeofenceConfig,
  type GeofenceConfig,
  type GeofenceConfigInput,
  type GeofenceEscopo,
} from "@/services/operacao/geofenceConfigService";

interface GeofenceConfigPanelProps {
  escopo: GeofenceEscopo;
  clienteId?: string;
  unidadeNome?: string;
  titulo?: string;
  descricao?: string;
  onSaved?: () => void;
  hideUnitManager?: boolean;
}

function inputDoConfig(config: GeofenceConfig): GeofenceConfigInput {
  return {
    escopo: config.escopo,
    clienteId: config.clienteId,
    unidadeNome: config.unidadeNome,
    raioColetaMetros: config.raioColetaMetros,
    raioEntregaMetros: config.raioEntregaMetros,
    modoForaRaio: config.modoForaRaio,
    exigirAutorizacaoTorre: config.exigirAutorizacaoTorre,
    notificarChegadaColeta: config.notificarChegadaColeta,
    notificarChegadaCliente: config.notificarChegadaCliente,
    notificarProximaEntrega: config.notificarProximaEntrega,
    gpsAusenteMinutos: config.gpsAusenteMinutos,
    desvioRotaMetros: config.desvioRotaMetros,
    atrasoToleranciaMinutos: config.atrasoToleranciaMinutos,
    paradaProlongadaMinutos: config.paradaProlongadaMinutos,
    ativo: config.ativo,
  };
}

function rotuloEscopo(escopo: GeofenceConfig["escopoAplicado"]): string {
  switch (escopo) {
    case "unidade":
      return "Unidade de Operação";
    case "cliente":
      return "Cliente";
    case "transportadora":
      return "Transportadora";
    default:
      return "Padrão lógico";
  }
}

export function GeofenceConfigPanel({
  escopo,
  clienteId,
  unidadeNome,
  titulo,
  descricao,
  onSaved,
  hideUnitManager = false,
}: GeofenceConfigPanelProps) {
  const [config, setConfig] = useState<GeofenceConfig>({
    ...DEFAULT_GEOFENCE_CONFIG,
    escopo,
    clienteId: clienteId ?? null,
    unidadeNome: unidadeNome ?? null,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [usandoPadrao, setUsandoPadrao] = useState(false);
  const [unidades, setUnidades] = useState<string[]>([]);
  const [configsCliente, setConfigsCliente] = useState<GeofenceConfig[]>([]);
  const [unidadeSelecionada, setUnidadeSelecionada] = useState<string>("");
  const [novaUnidade, setNovaUnidade] = useState<string>("");
  const [carregandoUnidades, setCarregandoUnidades] = useState(false);

  const ehCliente = escopo === "cliente";
  const ehUnidade = escopo === "unidade";
  const semCliente = (ehCliente || ehUnidade) && !clienteId;

  const carregar = async () => {
    setLoading(true);
    setErro(null);
    try {
      if (escopo === "transportadora") {
        const atual = await obterConfigTransportadora();
        setConfig(atual ?? { ...DEFAULT_GEOFENCE_CONFIG, escopo: "transportadora" });
        setUsandoPadrao(false);
        return;
      }

      if (!clienteId) {
        setConfig({ ...DEFAULT_GEOFENCE_CONFIG, escopo, clienteId: null, unidadeNome: unidadeNome ?? null });
        setUsandoPadrao(true);
        return;
      }

      if (escopo === "cliente") {
        const atual = await obterConfigCliente(clienteId);
        if (atual) {
          setConfig(atual);
          setUsandoPadrao(false);
        } else {
          const padrao = await obterConfigTransportadora();
          setConfig({
            ...(padrao ?? DEFAULT_GEOFENCE_CONFIG),
            id: null,
            escopo: "cliente",
            escopoAplicado: "transportadora",
            clienteId,
            unidadeNome: null,
            ativo: true,
          });
          setUsandoPadrao(true);
        }
        return;
      }

      const atual = await obterConfigUnidade(clienteId, unidadeNome ?? "");
      if (atual) {
        setConfig(atual);
        setUsandoPadrao(false);
        return;
      }

      const doCliente = await obterConfigCliente(clienteId);
      const padrao = doCliente ?? (await obterConfigTransportadora());
      setConfig({
        ...(padrao ?? DEFAULT_GEOFENCE_CONFIG),
        id: null,
        escopo: "unidade",
        escopoAplicado: doCliente ? "cliente" : "transportadora",
        clienteId,
        unidadeNome: unidadeNome ?? null,
        ativo: true,
      });
      setUsandoPadrao(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar configuração de geofencing.");
    } finally {
      setLoading(false);
    }
  };

  const carregarUnidades = async () => {
    if (!ehCliente || !clienteId) return;
    setCarregandoUnidades(true);
    try {
      const [lista, configs] = await Promise.all([
        listarUnidadesDoCliente(clienteId),
        listarConfiguracoesDoCliente(clienteId),
      ]);
      setUnidades(lista);
      setConfigsCliente(configs);
    } catch {
      setUnidades([]);
      setConfigsCliente([]);
    } finally {
      setCarregandoUnidades(false);
    }
  };

  useEffect(() => {
    void carregar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escopo, clienteId, unidadeNome]);

  useEffect(() => {
    void carregarUnidades();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [escopo, clienteId]);

  const atualizar = <K extends keyof GeofenceConfig>(campo: K, valor: GeofenceConfig[K]) => {
    setConfig((prev) => ({ ...prev, [campo]: valor }));
  };

  const salvar = async () => {
    if (semCliente) {
      toast.error("Salve o cliente antes de configurar o geofencing.");
      return;
    }
    if (ehUnidade && !config.unidadeNome) {
      toast.error("Informe a unidade de operação.");
      return;
    }

    setSaving(true);
    setErro(null);
    try {
      const salvo = await salvarGeofenceConfig(inputDoConfig(config));
      setConfig(salvo);
      setUsandoPadrao(false);
      toast.success("Configuração de geofencing salva.");
      await carregarUnidades();
      onSaved?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Falha ao salvar configuração.";
      setErro(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const usarPadraoTransportadora = async () => {
    if (escopo === "transportadora") return;
    setSaving(true);
    setErro(null);
    try {
      if (config.id) {
        await desativarGeofenceConfig(config.id);
        toast.success("Regra específica desativada. Padrão superior em uso.");
      } else {
        toast.info("Esta configuração já está usando o padrão superior.");
      }

      if (escopo === "cliente") {
        const superior = await obterConfigTransportadora();
        setConfig({
          ...(superior ?? DEFAULT_GEOFENCE_CONFIG),
          id: null,
          escopo: "cliente",
          escopoAplicado: "transportadora",
          clienteId,
          unidadeNome: null,
          ativo: true,
        });
      } else {
        const doCliente = clienteId ? await obterConfigCliente(clienteId) : null;
        const superior = doCliente ?? (await obterConfigTransportadora());
        setConfig({
          ...(superior ?? DEFAULT_GEOFENCE_CONFIG),
          id: null,
          escopo: "unidade",
          escopoAplicado: doCliente ? "cliente" : "transportadora",
          clienteId,
          unidadeNome: unidadeNome ?? null,
          ativo: true,
        });
      }
      setUsandoPadrao(true);
      await carregarUnidades();
      onSaved?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : "Falha ao restaurar o padrão.";
      setErro(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  const abrirUnidade = (unidade: string) => {
    setUnidadeSelecionada(unidade.trim());
  };

  const tituloEfetivo =
    titulo ??
    (escopo === "transportadora"
      ? "Geofencing & Torre — Padrão da Transportadora"
      : escopo === "cliente"
        ? "Geofencing & Torre — Regras do Cliente"
        : `Geofencing & Torre — Unidade ${unidadeNome ?? ""}`);

  const descricaoEfetiva =
    descricao ??
    "Define raios de chegada, comportamento fora do raio, autorização da Torre e notificações de coleta/entrega.";

  if (loading) {
    return (
      <Card>
        <CardContent className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando configuração de geofencing...
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <MapPin className="h-4 w-4 text-primary" /> {tituloEfetivo}
              </CardTitle>
              <CardDescription className="mt-1">{descricaoEfetiva}</CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="gap-1">
                <Shield className="h-3 w-3" /> Escopo aplicado: {rotuloEscopo(config.escopoAplicado)}
              </Badge>
              {config.ativo ? (
                <Badge className="gap-1 bg-emerald-600">
                  <CheckCircle2 className="h-3 w-3" /> Ativo
                </Badge>
              ) : (
                <Badge variant="secondary" className="gap-1">
                  <AlertTriangle className="h-3 w-3" /> Inativo
                </Badge>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {semCliente ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Salve o cliente primeiro para criar regras de geofencing específicas.
            </div>
          ) : null}

          {erro ? (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {erro}
            </div>
          ) : null}

          {usandoPadrao && escopo !== "transportadora" ? (
            <div className="flex flex-col gap-2 rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-800 md:flex-row md:items-center md:justify-between">
              <span>
                Esta camada ainda não possui regra própria e está herdando a configuração superior.
              </span>
              {config.id ? (
                <Button variant="outline" size="sm" onClick={usarPadraoTransportadora} disabled={saving}>
                  <RefreshCw className="mr-1 h-3 w-3" /> Usar padrão da transportadora
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className="space-y-1">
              <Label>Raio de chegada na coleta (m)</Label>
              <Input
                type="number"
                min={1}
                value={config.raioColetaMetros}
                onChange={(e) => atualizar("raioColetaMetros", Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label>Raio de chegada na entrega (m)</Label>
              <Input
                type="number"
                min={1}
                value={config.raioEntregaMetros}
                onChange={(e) => atualizar("raioEntregaMetros", Number(e.target.value))}
              />
            </div>
            <div className="space-y-1">
              <Label>Fora do raio</Label>
              <Select
                value={config.modoForaRaio}
                onValueChange={(v) =>
                  atualizar("modoForaRaio", v as GeofenceConfig["modoForaRaio"])
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="permitir_com_justificativa">Permitir com justificativa</SelectItem>
                  <SelectItem value="bloquear">Bloquear</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Exigir autorização da Torre</Label>
              <div className="flex h-10 items-center gap-2 rounded-md border px-3">
                <Switch
                  checked={config.exigirAutorizacaoTorre}
                  onCheckedChange={(v) => atualizar("exigirAutorizacaoTorre", v)}
                />
                <span className="text-xs text-muted-foreground">
                  {config.exigirAutorizacaoTorre ? "Sim" : "Não"}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Bell className="h-4 w-4 text-primary" /> Notificações automáticas
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm">
                Chegada na coleta
                <Switch
                  checked={config.notificarChegadaColeta}
                  onCheckedChange={(v) => atualizar("notificarChegadaColeta", v)}
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm">
                Chegada ao cliente
                <Switch
                  checked={config.notificarChegadaCliente}
                  onCheckedChange={(v) => atualizar("notificarChegadaCliente", v)}
                />
              </label>
              <label className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm">
                Próxima entrega
                <Switch
                  checked={config.notificarProximaEntrega}
                  onCheckedChange={(v) => atualizar("notificarProximaEntrega", v)}
                />
              </label>
            </div>
          </div>

          <div className="rounded-lg border bg-muted/20 p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold">
              <Timer className="h-4 w-4 text-primary" /> Monitoramento e alertas
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              <div className="space-y-1">
                <Label>GPS ausente (min)</Label>
                <Input
                  type="number"
                  min={1}
                  value={config.gpsAusenteMinutos}
                  onChange={(e) => atualizar("gpsAusenteMinutos", Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Desvio de rota (m)</Label>
                <Input
                  type="number"
                  min={1}
                  value={config.desvioRotaMetros}
                  onChange={(e) => atualizar("desvioRotaMetros", Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Atraso tolerado (min)</Label>
                <Input
                  type="number"
                  min={0}
                  value={config.atrasoToleranciaMinutos}
                  onChange={(e) => atualizar("atrasoToleranciaMinutos", Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Parada prolongada (min)</Label>
                <Input
                  type="number"
                  min={1}
                  value={config.paradaProlongadaMinutos}
                  onChange={(e) => atualizar("paradaProlongadaMinutos", Number(e.target.value))}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3 border-t pt-4 md:flex-row md:items-center md:justify-between">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={config.ativo} onCheckedChange={(v) => atualizar("ativo", v)} />
              Regra ativa
            </label>
            <div className="flex flex-wrap gap-2">
              {escopo !== "transportadora" ? (
                <Button variant="outline" onClick={usarPadraoTransportadora} disabled={saving || !config.id}>
                  <RefreshCw className="mr-1 h-4 w-4" /> Usar padrão superior
                </Button>
              ) : null}
              <Button onClick={salvar} disabled={saving || semCliente}>
                {saving ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Salvar configuração
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {ehCliente && !hideUnitManager && clienteId ? (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Building2 className="h-4 w-4 text-primary" /> Regras por Unidade de Operação
            </CardTitle>
            <CardDescription>
              A unidade tem precedência sobre o cliente e a transportadora. Configure apenas as
              unidades que precisam de regra diferente.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-col gap-2 md:flex-row md:items-end">
              <div className="w-full space-y-1 md:max-w-sm">
                <Label>Unidade</Label>
                <Select
                  value={unidadeSelecionada}
                  onValueChange={(v) => {
                    setUnidadeSelecionada(v);
                    setNovaUnidade("");
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={carregandoUnidades ? "Carregando..." : "Selecione uma unidade"} />
                  </SelectTrigger>
                  <SelectContent>
                    {unidades.map((unidade) => (
                      <SelectItem key={unidade} value={unidade}>
                        {unidade}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  value={novaUnidade}
                  onChange={(e) => setNovaUnidade(e.target.value)}
                  placeholder="Ou digite o nome da unidade"
                />
              </div>
              <Button
                variant="outline"
                disabled={!unidadeSelecionada && !novaUnidade.trim()}
                onClick={() => {
                  const unidade = novaUnidade.trim() || unidadeSelecionada;
                  if (unidade) {
                    setUnidadeSelecionada("");
                    setNovaUnidade("");
                    abrirUnidade(unidade);
                  }
                }}
              >
                <Plus className="mr-1 h-4 w-4" /> Gerenciar unidade
              </Button>
              <Button variant="ghost" onClick={carregarUnidades} disabled={carregandoUnidades}>
                {carregandoUnidades ? (
                  <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="mr-1 h-4 w-4" />
                )}
                Atualizar
              </Button>
            </div>

            {unidades.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nenhuma unidade encontrada nas OS deste cliente. As unidades também podem ser
                criadas ao configurar a primeira regra.
              </p>
            ) : null}

            {configsCliente.filter((cfg) => cfg.escopo === "unidade").length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase text-muted-foreground">
                  Regras de unidade existentes
                </p>
                <div className="space-y-2">
                  {configsCliente
                    .filter((cfg) => cfg.escopo === "unidade")
                    .map((cfg) => (
                      <div
                        key={cfg.id ?? cfg.unidadeNome}
                        className="flex flex-col gap-2 rounded-md border px-3 py-2 text-sm md:flex-row md:items-center md:justify-between"
                      >
                        <div className="flex items-center gap-2">
                          <Building2 className="h-4 w-4 text-muted-foreground" />
                          <span className="font-medium">{cfg.unidadeNome}</span>
                          <Badge variant={cfg.ativo ? "default" : "secondary"}>
                            {cfg.ativo ? "Ativa" : "Inativa"}
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {cfg.raioColetaMetros}m coleta · {cfg.raioEntregaMetros}m entrega
                          </span>
                        </div>
                        <div className="flex gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => cfg.unidadeNome && abrirUnidade(cfg.unidadeNome)}
                          >
                            <Pencil className="mr-1 h-3 w-3" /> Editar
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600"
                            disabled={!cfg.id || !cfg.ativo || saving}
                            onClick={async () => {
                              if (!cfg.id) return;
                              try {
                                await desativarGeofenceConfig(cfg.id);
                                toast.success("Regra da unidade desativada.");
                                await carregar();
                                await carregarUnidades();
                              } catch (e) {
                                toast.error(e instanceof Error ? e.message : "Falha ao desativar.");
                              }
                            }}
                          >
                            <Trash2 className="mr-1 h-3 w-3" /> Desativar
                          </Button>
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            ) : null}

            {unidadeSelecionada ? (
              <GeofenceConfigPanel
                key={unidadeSelecionada}
                escopo="unidade"
                clienteId={clienteId}
                unidadeNome={unidadeSelecionada}
                hideUnitManager
                onSaved={async () => {
                  await carregarUnidades();
                  onSaved?.();
                }}
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
