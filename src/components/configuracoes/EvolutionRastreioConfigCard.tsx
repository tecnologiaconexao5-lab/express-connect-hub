// ============================================================
// ETAPA 5 — Painel rápido de conexão da Evolution API (Rastreio)
// Permite salvar server_url / api_key / instance_name em
// `whatsapp_instancias` e testar a conexão (server-side).
// ============================================================
import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Save,
  Smartphone,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  obterStatusEvolution,
  salvarConfigEvolution,
  testarConexaoEvolution,
  type StatusConfigEvolution,
} from "@/services/comunicacao/evolutionRastreioConfigService";

export function EvolutionRastreioConfigCard() {
  const [status, setStatus] = useState<StatusConfigEvolution | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [testando, setTestando] = useState(false);
  const [serverUrl, setServerUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [instanceName, setInstanceName] = useState("");

  const aplicarStatus = useCallback((s: StatusConfigEvolution | null) => {
    setStatus(s);
    if (!s) return;
    setServerUrl((prev) => prev || s.server_url || "");
    // Prefere uma instância conectada (e com URL+KEY) para pré-preencher o nome.
    const conectada =
      s.instancias?.find((i) => i.conectada && i.tem_url && i.tem_key) ||
      s.instancias?.find((i) => i.conectada) ||
      s.instancias?.[0];
    const inst = s.instancia || conectada?.nome || "";
    setInstanceName((prev) => prev || inst);
  }, []);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const s = await obterStatusEvolution();
      aplicarStatus(s);
    } catch (err) {
      toast.error("Não foi possível consultar a configuração da Evolution.", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCarregando(false);
    }
  }, [aplicarStatus]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  const handleSalvar = async () => {
    if (!instanceName.trim()) {
      toast.error("Informe o nome da instância.");
      return;
    }
    if (!serverUrl.trim()) {
      toast.error("Informe a Server URL da Evolution API.");
      return;
    }
    setSalvando(true);
    try {
      const r = await salvarConfigEvolution({
        server_url: serverUrl.trim(),
        api_key: apiKey.trim(),
        instance_name: instanceName.trim(),
      });
      if (!r.ok) {
        toast.error(r.erro || "Falha ao salvar a configuração da Evolution.");
        return;
      }
      setApiKey("");
      if (r.teste) {
        toast[r.teste.ok ? "success" : "warning"](
          r.teste.ok
            ? `Conexão OK (estado: ${r.teste.estado}).`
            : `Configuração salva, mas a conexão falhou: ${r.teste.motivo || r.teste.estado}.`,
        );
      } else {
        toast.success("Configuração salva. Informe a API Key para testar a conexão.");
      }
      await carregar();
    } catch (err) {
      toast.error("Falha ao salvar a configuração.", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSalvando(false);
    }
  };

  const handleTestar = async () => {
    setTestando(true);
    try {
      const r = await testarConexaoEvolution({
        server_url: serverUrl.trim(),
        api_key: apiKey.trim(),
        instance_name: instanceName.trim(),
      });
      if (r.ok) {
        toast.success(`Conexão OK — instância "${r.instancia || instanceName}" (${r.estado || "open"}).`);
      } else {
        toast.error(r.motivo || `Falha na conexão (${r.estado || "erro"}).`);
      }
      await carregar();
    } catch (err) {
      toast.error("Falha ao testar a conexão.", {
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTestando(false);
    }
  };

  const configurada = Boolean(status?.configurada);
  const temKey = Boolean(status?.instancias?.some((i) => i.tem_key));

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center justify-between gap-2 text-base">
          <span className="flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-green-600" /> Evolution API — Rastreio WhatsApp
          </span>
          {status && (
            <Badge
              variant="outline"
              className={configurada
                ? "border-emerald-300 bg-emerald-50 text-emerald-700 gap-1"
                : "border-amber-300 bg-amber-50 text-amber-700 gap-1"}
            >
              {configurada ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
              {configurada ? "Configurada" : "Pendente"}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          Usada pelo rastreio automático (saiu para entrega / chegou / entrega concluída). Salva em{" "}
          <code className="rounded bg-muted px-1">whatsapp_instancias</code>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {status?.erros && status.erros.length > 0 && (
          <p className="rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] text-amber-800">
            {status.erros.join(" · ")}
          </p>
        )}

        {status && !configurada && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Nenhuma instância com <strong>URL + API Key</strong> foi encontrada nas fontes do hub. Preencha os
              campos abaixo e clique em <strong>Salvar configuração</strong>.
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label>Server URL</Label>
            <Input
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
              placeholder="https://evolution.suaempresa.com.br"
            />
          </div>
          <div className="space-y-1">
            <Label>API Key (global)</Label>
            <Input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={temKey ? "•••••••• (já salva — deixe em branco para manter)" : "Chave global da Evolution"}
            />
          </div>
          <div className="space-y-1 md:col-span-2">
            <Label>Nome da Instância</Label>
            <Input
              value={instanceName}
              onChange={(e) => setInstanceName(e.target.value)}
              placeholder="ex.: diego-balbino-"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void handleSalvar()} disabled={salvando} className="gap-1">
            {salvando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Salvar configuração
          </Button>
          <Button variant="outline" onClick={() => void handleTestar()} disabled={testando} className="gap-1">
            {testando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
            Testar Conexão
          </Button>
          <Button variant="ghost" onClick={() => void carregar()} disabled={carregando} className="gap-1">
            {carregando ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            Atualizar
          </Button>
        </div>

        {status && status.instancias.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase text-muted-foreground">Instâncias detectadas</p>
            <div className="space-y-1">
              {status.instancias.map((i) => (
                <div
                  key={`${i.origem}:${i.nome}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 font-medium">
                    {i.conectada ? (
                      <Wifi className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <WifiOff className="h-3.5 w-3.5 text-slate-400" />
                    )}
                    {i.nome}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-[9px]">{i.origem}</Badge>
                    <Badge variant="outline" className={`text-[9px] ${i.tem_url && i.tem_key ? "border-emerald-200 text-emerald-700" : "border-amber-200 text-amber-700"}`}>
                      {i.tem_url && i.tem_key ? "URL+KEY" : !i.tem_url ? "sem URL" : "sem KEY"}
                    </Badge>
                    <span className="text-muted-foreground">{i.status || "—"}</span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default EvolutionRastreioConfigCard;
