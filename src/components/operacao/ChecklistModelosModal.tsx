import { useCallback, useEffect, useState } from "react";
import { ClipboardList, Plus, Trash2, Save, Loader2, Copy } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogCloseButton } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { SearchableSelect } from "@/components/ui/SearchableSelect";
import { TIPOS_VEICULO } from "@/constants/tiposVeiculo";
import {
  CHECKLIST_ETAPAS,
  CHECKLIST_RIGORES,
  type ChecklistEtapa,
  type ChecklistModelo,
  type ChecklistModeloItem,
  type ChecklistRegrasCliente,
  type ChecklistRigor,
  excluirModeloChecklist,
  listarItensModelo,
  listarModelosChecklist,
  salvarModeloChecklist,
  substituirItensModelo,
  versionarModeloChecklist,
} from "@/services/checklists/checklistModeloService";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

type RegraBooleanaKey = Exclude<keyof ChecklistRegrasCliente, "orientacoes_operacionais">;

const REGRAS: Array<{ key: RegraBooleanaKey; label: string; descricao: string }> = [
  { key: "exige_uniforme", label: "Uniforme obrigatório", descricao: "Exige uso de uniforme padrão do cliente." },
  { key: "exige_foto_bau", label: "Foto do compartimento antes do carregamento", descricao: "Registrar foto do baú/compartimento." },
  { key: "exige_canhoto_nf", label: "Canhoto físico da NF obrigatório", descricao: "Exige canhoto assinado da nota fiscal." },
  { key: "exige_codigo_barras", label: "Conferência por código de barras", descricao: "Conferência de volumes via leitor." },
  { key: "exige_temperatura", label: "Controle de temperatura", descricao: "Registrar temperatura da carga." },
];

function itemVazio(ordem: number): ChecklistModeloItem {
  return { etapa: "chegada", titulo: "", descricao: "", rigor: "obrigatorio", condicao_gatilho: "", exige_foto: false, ordem };
}

export default function ChecklistModelosModal({ open, onOpenChange }: Props) {
  const [modelos, setModelos] = useState<ChecklistModelo[]>([]);
  const [loading, setLoading] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);

  const [nome, setNome] = useState("");
  const [clienteId, setClienteId] = useState("");
  const [unidade, setUnidade] = useState("");
  const [tipoVeiculo, setTipoVeiculo] = useState("todos");
  const [ativo, setAtivo] = useState(true);
  const [regras, setRegras] = useState<ChecklistRegrasCliente>({});
  const [itens, setItens] = useState<ChecklistModeloItem[]>([]);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      setModelos(await listarModelosChecklist());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void carregar();
  }, [open, carregar]);

  function resetForm() {
    setSelecionadoId(null);
    setNome("");
    setClienteId("");
    setUnidade("");
    setTipoVeiculo("todos");
    setAtivo(true);
    setRegras({});
    setItens([]);
  }

  async function selecionar(m: ChecklistModelo) {
    setSelecionadoId(m.id);
    setNome(m.nome);
    setClienteId(m.cliente_id || "");
    setUnidade(m.unidade || "");
    setTipoVeiculo(m.tipo_veiculo || "todos");
    setAtivo(m.ativo !== false);
    setRegras((m.regras_cliente || {}) as ChecklistRegrasCliente);
    setItens(await listarItensModelo(m.id));
  }

  function adicionarItem() {
    setItens((prev) => [...prev, itemVazio(prev.length)]);
  }

  function atualizarItem(idx: number, patch: Partial<ChecklistModeloItem>) {
    setItens((prev) => prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)));
  }

  function removerItem(idx: number) {
    setItens((prev) => prev.filter((_, i) => i !== idx));
  }

  async function salvar() {
    if (!nome.trim()) {
      toast.error("Informe o nome do modelo.");
      return;
    }
    const itensValidos = itens.filter((it) => it.titulo.trim());
    setSalvando(true);
    try {
      const modelo = await salvarModeloChecklist({
        id: selecionadoId || undefined,
        nome: nome.trim(),
        cliente_id: clienteId || null,
        unidade: unidade || null,
        tipo_veiculo: tipoVeiculo === "todos" ? null : tipoVeiculo,
        ativo,
        regras_cliente: regras,
      });
      await substituirItensModelo(modelo.id, itensValidos.map((it, idx) => ({ ...it, ordem: idx })));
      toast.success(selecionadoId ? "Modelo atualizado." : "Modelo criado.");
      setSelecionadoId(modelo.id);
      await carregar();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Não foi possível salvar o modelo.");
    } finally {
      setSalvando(false);
    }
  }

  async function versionar() {
    if (!selecionadoId) return;
    setSalvando(true);
    try {
      const novo = await versionarModeloChecklist(selecionadoId);
      toast.success(`Nova versão v${novo.versao} criada.`);
      await carregar();
      await selecionar(novo);
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Não foi possível versionar.");
    } finally {
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!selecionadoId) return;
    if (!window.confirm("Excluir este modelo de checklist? As alocações já salvas mantêm o vínculo anterior no histórico.")) return;
    setSalvando(true);
    try {
      await excluirModeloChecklist(selecionadoId);
      toast.success("Modelo excluído.");
      resetForm();
      await carregar();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : "Não foi possível excluir.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="w-[95vw] max-w-[1200px] h-[88vh] flex flex-col overflow-hidden rounded-3xl p-0">
        <div className="flex-none bg-white px-6 py-4 border-b flex items-start justify-between gap-2.5">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ClipboardList className="w-5 h-5 text-primary" /> Checklist da Operação</DialogTitle>
            <DialogDescription>Crie, edite e versione checklists específicos por Cliente / Unidade / Tipo de Veículo.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2.5 shrink-0">
            <DialogCloseButton className="text-slate-500 hover:bg-slate-100 hover:text-slate-800" />
          </div>
        </div>

        <div className="flex-1 flex overflow-hidden bg-slate-50">
          {/* Lista de modelos */}
          <aside className="w-[280px] flex-none bg-white border-r border-slate-200 flex flex-col overflow-hidden">
            <div className="p-3 border-b flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 uppercase">Modelos</span>
              <Button size="sm" variant="outline" className="h-8 text-xs" onClick={resetForm}><Plus className="w-3.5 h-3.5 mr-1" /> Novo</Button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1.5 custom-scrollbar">
              {loading && modelos.length === 0 && <p className="text-xs text-slate-400 p-2">Carregando...</p>}
              {!loading && modelos.length === 0 && <p className="text-xs text-slate-400 p-2">Nenhum modelo cadastrado.</p>}
              {modelos.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => void selecionar(m)}
                  className={`w-full text-left rounded-lg border px-3 py-2 transition ${selecionadoId === m.id ? "border-primary bg-primary/5" : "border-slate-200 hover:bg-slate-50"}`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-bold text-slate-800 truncate">{m.nome}</span>
                    <Badge variant="outline" className="text-[9px]">v{m.versao}</Badge>
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">{m.cliente_nome || "Padrão geral"}{m.unidade ? ` · ${m.unidade}` : ""}{m.tipo_veiculo ? ` · ${m.tipo_veiculo}` : ""}</div>
                  {!m.ativo && <span className="text-[9px] font-bold text-rose-600">Inativo</span>}
                </button>
              ))}
            </div>
          </aside>

          {/* Editor */}
          <section className="flex-1 overflow-y-auto custom-scrollbar p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-bold">Nome do modelo *</Label>
                <Input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: DVL - VUC - Noturno" className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Cliente</Label>
                <SearchableSelect
                  table="clientes"
                  labelField="nome_fantasia"
                  searchFields={["nome_fantasia", "razao_social"]}
                  value={clienteId}
                  onChange={(id) => setClienteId(id || "")}
                  placeholder="Padrão geral (todos os clientes)"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Unidade</Label>
                <Input value={unidade} onChange={(e) => setUnidade(e.target.value)} placeholder="Ex.: CD Guarulhos" className="h-9 text-sm" />
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Tipo de veículo</Label>
                <Select value={tipoVeiculo} onValueChange={setTipoVeiculo}>
                  <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="todos">Todos os veículos</SelectItem>
                    {TIPOS_VEICULO.map((t) => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Switch checked={ativo} onCheckedChange={setAtivo} />
              <span className="text-xs font-semibold text-slate-700">Modelo ativo (vigente para novas alocações)</span>
            </div>

            <div className="rounded-xl border bg-white p-4 space-y-3">
              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Regras específicas do cliente</h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {REGRAS.map((r) => (
                  <label key={r.key} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2.5 cursor-pointer hover:bg-slate-50">
                    <Switch checked={!!regras[r.key]} onCheckedChange={(v) => setRegras((prev) => ({ ...prev, [r.key]: v }))} />
                    <div>
                      <p className="text-xs font-bold text-slate-800">{r.label}</p>
                      <p className="text-[10px] text-slate-500">{r.descricao}</p>
                    </div>
                  </label>
                ))}
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-bold">Orientações operacionais</Label>
                <Textarea value={regras.orientacoes_operacionais || ""} onChange={(e) => setRegras((prev) => ({ ...prev, orientacoes_operacionais: e.target.value }))} rows={2} className="text-xs" placeholder="Instruções gerais do cliente para a execução." />
              </div>
            </div>

            <div className="rounded-xl border bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">Itens da rotina ({itens.length})</h4>
                <Button size="sm" variant="outline" className="h-8 text-xs" onClick={adicionarItem}><Plus className="w-3.5 h-3.5 mr-1" /> Adicionar item</Button>
              </div>
              {itens.length === 0 && <p className="text-xs text-slate-400 italic">Nenhum item. Adicione itens nas etapas da rotina.</p>}
              <div className="space-y-2">
                {itens.map((it, idx) => (
                  <div key={idx} className="rounded-lg border border-slate-200 p-2.5 space-y-2 bg-slate-50/40">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] font-black text-slate-400 w-5">#{idx + 1}</span>
                      <Select value={it.etapa} onValueChange={(v) => atualizarItem(idx, { etapa: v as ChecklistEtapa })}>
                        <SelectTrigger className="h-8 w-[150px] text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CHECKLIST_ETAPAS.map((e) => <SelectItem key={e.value} value={e.value}>{e.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Select value={it.rigor} onValueChange={(v) => atualizarItem(idx, { rigor: v as ChecklistRigor })}>
                        <SelectTrigger className="h-8 w-[140px] text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {CHECKLIST_RIGORES.map((r) => <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <div className="flex items-center gap-1.5">
                        <Switch checked={!!it.exige_foto} onCheckedChange={(v) => atualizarItem(idx, { exige_foto: v })} />
                        <span className="text-[10px] font-semibold text-slate-600">Exige foto</span>
                      </div>
                      <Button size="icon" variant="ghost" className="h-7 w-7 text-rose-600 ml-auto" onClick={() => removerItem(idx)}><Trash2 className="w-3.5 h-3.5" /></Button>
                    </div>
                    <Input value={it.titulo} onChange={(e) => atualizarItem(idx, { titulo: e.target.value })} placeholder="Título do item (ex.: Conferir lacre do baú)" className="h-8 text-xs" />
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <Input value={it.descricao || ""} onChange={(e) => atualizarItem(idx, { descricao: e.target.value })} placeholder="Descrição (opcional)" className="h-8 text-xs" />
                      <Input value={it.condicao_gatilho || ""} onChange={(e) => atualizarItem(idx, { condicao_gatilho: e.target.value })} placeholder="Condição de gatilho (ex.: quando_houver_devolucao)" className="h-8 text-xs" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>

        <div className="flex-none bg-white border-t border-slate-200 px-6 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)} disabled={salvando}>Fechar</Button>
            {selecionadoId && (
              <>
                <Button variant="outline" className="text-indigo-700" onClick={() => void versionar()} disabled={salvando}><Copy className="w-4 h-4 mr-1.5" /> Nova versão</Button>
                <Button variant="ghost" className="text-rose-700" onClick={() => void excluir()} disabled={salvando}><Trash2 className="w-4 h-4 mr-1.5" /> Excluir</Button>
              </>
            )}
          </div>
          <Button onClick={() => void salvar()} disabled={salvando}>
            {salvando ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />} Salvar modelo
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
