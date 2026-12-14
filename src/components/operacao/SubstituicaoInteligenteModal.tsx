/* eslint-disable @typescript-eslint/no-explicit-any */
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogCloseButton,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Loader2,
  UserPlus,
  CheckCircle2,
  AlertTriangle,
  Truck,
  BadgeCheck,
  FileCheck2,
  History,
  Star,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/lib/supabase";
import {
  listarItensHomologacao,
  avaliarHomologacao,
} from "@/services/prestadores/homologacaoAgregadoService";
import { registrarHistorico } from "@/services/escala/escalaService";

/**
 * Banco de Substitutos Disponíveis.
 * Lista prestadores ativos sem conflito de data/turno e calcula um score de
 * aderência (veículo, homologação 17/17, documentação em dia e histórico com o
 * cliente). A confirmação atualiza prestador/veículo da alocação (e OS vinculada)
 * e grava histórico de auditoria.
 */

export interface AlocacaoSubstituicao {
  id: string;
  prestadorId?: string;
  prestadorNome?: string;
  clienteId?: string;
  clienteNome?: string;
  osId?: string;
  osNumero?: string;
  data?: string;
  turno?: string;
  tipoVeiculo?: string;
  placa?: string;
  status?: string;
  metadata?: Record<string, any>;
  prestadorVeiculo?: { tipo_veiculo?: string; placa?: string };
  [key: string]: any;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alocacao: AlocacaoSubstituicao | null;
  onSubstituido?: () => void;
}

interface Candidato {
  id: string;
  nome: string;
  documento: string | null;
  telefone: string | null;
  tipoParceiro: string;
  regiao: string | null;
  tipoVeiculo: string;
  placa: string;
  veiculoMatch: boolean;
  homologConcluidos: number;
  homologTotal: number;
  homologBloqueante: boolean;
  docsVencidos: number;
  historicoCliente: number;
  score: number;
}

const VEICULO_LABEL: Record<string, string> = {
  moto: "Moto",
  passeio: "Passeio",
  fiorino: "Fiorino",
  kangoo: "Kangoo",
  kombi: "Kombi",
  van: "Van",
  vuc: "VUC",
  hr: "HR",
  "3_4": "3/4",
  toco: "Toco",
  truck: "Truck",
  carreta: "Carreta",
  bitrem: "Bitrem",
  outro: "Outro",
};

function dataISOalocacao(alocacao: AlocacaoSubstituicao | null): string {
  if (!alocacao?.data) return "";
  const raw = String(alocacao.data);
  return raw.includes("T") ? raw.split("T")[0] : raw;
}

function turnosConflitam(a?: string | null, b?: string | null): boolean {
  const ta = (a || "").toLowerCase();
  const tb = (b || "").toLowerCase();
  if (!ta || !tb) return true;
  if (ta === "integral" || tb === "integral") return true;
  return ta === tb;
}

export default function SubstituicaoInteligenteModal({ open, onOpenChange, alocacao, onSubstituido }: Props) {
  const [carregando, setCarregando] = useState(false);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [selecionadoId, setSelecionadoId] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [substituindo, setSubstituindo] = useState(false);

  const tipoVeiculoAlvo = useMemo(() => {
    if (!alocacao) return "";
    return String(alocacao.tipoVeiculo || alocacao.prestadorVeiculo?.tipo_veiculo || "").trim().toLowerCase();
  }, [alocacao]);

  const carregarCandidatos = useCallback(async () => {
    if (!alocacao?.id) return;
    setCarregando(true);
    try {
      const dataStr = dataISOalocacao(alocacao);
      const [prestRes, alocRes, histRes] = await Promise.all([
        supabase
          .from("prestadores")
          .select("id, nome_completo, cpf_cnpj, telefone, whatsapp, tipo_parceiro, regiao_principal, status, veiculos(tipo, tipo_veiculo, placa, capacidade_kg)")
          .eq("status", "ativo"),
        dataStr
          ? supabase
              .from("alocacoes_escala")
              .select("id, prestador_id, turno, status")
              .eq("data_escala", dataStr)
          : Promise.resolve({ data: [] as any[] }),
        alocacao.clienteId
          ? supabase
              .from("alocacoes_escala")
              .select("prestador_id")
              .eq("cliente_id", alocacao.clienteId)
              .limit(1000)
          : Promise.resolve({ data: [] as any[] }),
      ]);

      const prestadores = (prestRes.data || []) as any[];
      const alocacoesData = (alocRes.data || []) as any[];
      const historicoRows = (histRes.data || []) as any[];

      // Prestadores ocupados na data com conflito de turno.
      const ocupados = new Set<string>();
      for (const a of alocacoesData) {
        const st = String(a.status || "").toLowerCase();
        if (["cancelada", "cancelado", "recusada"].includes(st)) continue;
        if (!a.prestador_id) continue;
        if (turnosConflitam(a.turno, alocacao.turno)) ocupados.add(a.prestador_id);
      }

      // Histórico prévio com o mesmo cliente.
      const histCount = new Map<string, number>();
      for (const h of historicoRows) {
        if (!h.prestador_id) continue;
        histCount.set(h.prestador_id, (histCount.get(h.prestador_id) || 0) + 1);
      }

      const base = prestadores.filter(
        (p) => p.id !== alocacao.prestadorId && !ocupados.has(p.id),
      );

      const avaliados = await Promise.all(
        base.map(async (p): Promise<Candidato> => {
          const veiculos = (p.veiculos || []) as any[];
          const veiculoCompat = veiculos.find(
            (v) => String(v.tipo_veiculo || v.tipo || "").toLowerCase() === tipoVeiculoAlvo,
          );
          const veiculoEscolhido = veiculoCompat || veiculos[0] || {};
          const tipoVeiculo = String(veiculoEscolhido.tipo_veiculo || veiculoEscolhido.tipo || "");
          const veiculoMatch = tipoVeiculoAlvo !== "" && tipoVeiculo.toLowerCase() === tipoVeiculoAlvo;

          let homologConcluidos = 0;
          let homologTotal = 17;
          let homologBloqueante = false;
          let docsVencidos = 0;
          try {
            const rows = await listarItensHomologacao(p.id);
            const isAgregado = String(p.tipo_parceiro || "").toLowerCase() === "agregado";
            const aval = avaliarHomologacao(rows, isAgregado);
            homologConcluidos = aval.concluidos;
            homologTotal = aval.total || 17;
            homologBloqueante = aval.bloqueante;
            docsVencidos = aval.vencidos.length;
          } catch {
            /* homologação indisponível → score neutro */
          }

          const historicoCliente = histCount.get(p.id) || 0;

          // Score de aderência (0–100)
          const pVeiculo = veiculoMatch ? 40 : 0;
          const pHomolog = homologTotal > 0 ? (homologConcluidos / homologTotal) * 25 : 0;
          const pDocs = docsVencidos === 0 ? 15 : 0;
          const pHist = Math.min(historicoCliente, 5) / 5 * 20;
          const penalty = homologBloqueante ? 15 : 0;
          const score = Math.max(0, Math.round(pVeiculo + pHomolog + pDocs + pHist - penalty));

          return {
            id: p.id,
            nome: p.nome_completo || "Prestador",
            documento: p.cpf_cnpj || null,
            telefone: p.telefone || p.whatsapp || null,
            tipoParceiro: String(p.tipo_parceiro || "").toLowerCase(),
            regiao: p.regiao_principal || null,
            tipoVeiculo,
            placa: veiculoEscolhido.placa || "",
            veiculoMatch,
            homologConcluidos,
            homologTotal,
            homologBloqueante,
            docsVencidos,
            historicoCliente,
            score,
          };
        }),
      );

      avaliados.sort((a, b) => b.score - a.score || a.nome.localeCompare(b.nome));
      setCandidatos(avaliados);
      setSelecionadoId(avaliados[0]?.id || null);
    } catch (e) {
      console.error("[SubstituicaoInteligente] Erro ao carregar substitutos:", e);
      toast.error("Não foi possível carregar o banco de substitutos.");
      setCandidatos([]);
    } finally {
      setCarregando(false);
    }
  }, [alocacao, tipoVeiculoAlvo]);

  useEffect(() => {
    if (open && alocacao?.id) {
      setMotivo("");
      setSelecionadoId(null);
      carregarCandidatos();
    } else if (!open) {
      setCandidatos([]);
    }
  }, [open, alocacao?.id, carregarCandidatos]);

  const selecionado = useMemo(
    () => candidatos.find((c) => c.id === selecionadoId) || null,
    [candidatos, selecionadoId],
  );

  const confirmar = useCallback(async () => {
    if (!alocacao?.id || !selecionado) return;
    if (!motivo.trim()) {
      toast.error("Informe o motivo da substituição.");
      return;
    }
    if (selecionado.homologBloqueante) {
      toast.error("Este prestador possui homologação bloqueante. Escolha outro substituto.");
      return;
    }
    setSubstituindo(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const operador =
        (authData?.user?.user_metadata as any)?.nome ||
        authData?.user?.email ||
        authData?.user?.id ||
        "operador";

      const { data: alocRow } = await supabase
        .from("alocacoes_escala")
        .select("metadata, prestador_id, prestador_nome, tipo_veiculo, placa, ordem_servico_id, turno, data_escala")
        .eq("id", alocacao.id)
        .maybeSingle();

      const metaAtual: Record<string, any> = {
        ...(alocacao.metadata || {}),
        ...((alocRow as any)?.metadata || {}),
      };
      const anteriorId = (alocRow as any)?.prestador_id || alocacao.prestadorId || null;
      const anteriorNome =
        (alocRow as any)?.prestador_nome || alocacao.prestadorNome || metaAtual?.prestadorNome || "—";
      const dataHora = new Date().toISOString();

      const novaMeta: Record<string, any> = {
        ...metaAtual,
        prestadorNome: selecionado.nome,
        motorista: {
          ...(metaAtual.motorista as Record<string, any> | undefined),
          id: selecionado.id,
          nome: selecionado.nome,
          telefone: selecionado.telefone,
          documento: selecionado.documento,
          veiculo: selecionado.tipoVeiculo,
          placa: selecionado.placa,
        },
        avulso: null,
        substituicao: {
          prestador_anterior: anteriorId,
          prestador_anterior_nome: anteriorNome,
          prestador_novo: selecionado.id,
          prestador_novo_nome: selecionado.nome,
          motivo: motivo.trim(),
          operador,
          data_hora: dataHora,
        },
        auditoria: [
          ...(Array.isArray(metaAtual.auditoria) ? (metaAtual.auditoria as unknown[]) : []),
          {
            usuario: operador,
            data_hora: dataHora,
            acao: "substituicao",
            campo: "prestador",
            valor_anterior: anteriorNome,
            valor_novo: selecionado.nome,
          },
        ],
      };

      const { error: updErr } = await supabase
        .from("alocacoes_escala")
        .update({
          prestador_id: selecionado.id,
          tipo_veiculo: selecionado.tipoVeiculo || (alocRow as any)?.tipo_veiculo || tipoVeiculoAlvo,
          placa: selecionado.placa || (alocRow as any)?.placa || null,
          metadata: novaMeta,
          updated_at: dataHora,
        })
        .eq("id", alocacao.id);
      if (updErr) throw updErr;

      // Atualiza a OS vinculada (prestador/veículo) — best effort.
      const osId = (alocRow as any)?.ordem_servico_id || alocacao.osId;
      if (osId) {
        const { error: osErr } = await supabase
          .from("ordens_servico")
          .update({
            prestador: selecionado.id,
            prestador_id: selecionado.id,
            placa_alocada: selecionado.placa || null,
            veiculo_alocado: selecionado.tipoVeiculo || null,
            updated_at: dataHora,
          })
          .eq("id", osId);
        if (osErr) console.warn("[SubstituicaoInteligente] OS não atualizada:", osErr.message);
      }

      // Histórico de auditoria.
      await registrarHistorico(alocacao.id, {
        alocacao_id: alocacao.id,
        evento: "substituicao_prestador",
        descricao: `Prestador substituído: ${anteriorNome} → ${selecionado.nome}. Motivo: ${motivo.trim()}`,
        payload: {
          prestador_anterior: anteriorId,
          prestador_anterior_nome: anteriorNome,
          prestador_novo: selecionado.id,
          prestador_novo_nome: selecionado.nome,
          motivo: motivo.trim(),
          operador,
          data_hora: dataHora,
          score: selecionado.score,
        },
        created_by: authData?.user?.id,
      });

      // Notificação ao App/Push (best effort — ponte portal_notificacoes).
      try {
        await supabase.from("portal_notificacoes").insert({
          prestador_id: selecionado.id,
          os_id: osId || alocacao.osId || null,
          tipo: "substituicao_escala",
          titulo: "Nova operação atribuída",
          mensagem: `Você foi alocado como substituto na operação ${alocacao.osNumero || alocacao.id} (${dataISOalocacao(alocacao)} · ${alocacao.turno || "turno"}).`,
          canal: "portal",
          prioridade: "alta",
          metadata: {
            alocacao_id: alocacao.id,
            motivo: motivo.trim(),
            operador,
          },
        });
      } catch (notifErr) {
        console.warn("[SubstituicaoInteligente] Notificação não registrada:", notifErr);
      }

      toast.success(`Substituição confirmada: ${selecionado.nome} assume a operação.`);
      onSubstituido?.();
      onOpenChange(false);
    } catch (e) {
      console.error("[SubstituicaoInteligente] Erro ao confirmar substituição:", e);
      toast.error("Não foi possível confirmar a substituição.");
    } finally {
      setSubstituindo(false);
    }
  }, [alocacao, selecionado, motivo, tipoVeiculoAlvo, onSubstituido, onOpenChange]);

  if (!alocacao) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-w-3xl h-[88vh] flex flex-col gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Banco de Substitutos Disponíveis</DialogTitle>
        <DialogDescription className="sr-only">
          Prestadores ativos sem conflito de horário, ordenados por aderência.
        </DialogDescription>

        <div className="shrink-0 bg-[#3B1E6D] text-white px-5 py-3 border-b-2 border-orange-500">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black flex items-center gap-2"><UserPlus className="w-4 h-4 text-orange-300" /> Banco de Substitutos Disponíveis</h2>
              <p className="text-[11px] text-white/80 mt-0.5">
                Operação {alocacao.osNumero || alocacao.id} · {dataISOalocacao(alocacao)} · {alocacao.turno || "turno"} · {VEICULO_LABEL[tipoVeiculoAlvo] || tipoVeiculoAlvo || "veículo"}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <Button size="sm" variant="secondary" className="gap-1.5 h-8 text-xs" onClick={carregarCandidatos} disabled={carregando}>
                <RefreshCw className={`w-3.5 h-3.5 ${carregando ? "animate-spin" : ""}`} /> Atualizar
              </Button>
              <DialogCloseButton className="text-white/85 hover:bg-white/15 hover:text-white" />
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4 space-y-3 bg-slate-50">
          {carregando ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
              <Loader2 className="w-7 h-7 animate-spin" />
              <span className="text-xs font-semibold">Calculando substitutos e aderência...</span>
            </div>
          ) : candidatos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2 text-slate-500">
              <AlertTriangle className="w-7 h-7 text-amber-500" />
              <span className="text-xs font-semibold">Nenhum substituto disponível sem conflito para esta data/turno.</span>
            </div>
          ) : (
            candidatos.map((c) => {
              const ativo = c.id === selecionadoId;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelecionadoId(c.id)}
                  className={`w-full text-left rounded-xl border p-3 transition ${
                    ativo ? "border-[#3B1E6D] ring-2 ring-[#3B1E6D]/20 bg-white" : "border-slate-200 bg-white hover:border-slate-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13px] font-black text-slate-800">{c.nome}</span>
                        {c.tipoParceiro === "agregado" && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">Agregado</span>
                        )}
                        {c.veiculoMatch && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 border border-emerald-200 flex items-center gap-0.5">
                            <Truck className="w-2.5 h-2.5" /> Veículo compatível
                          </span>
                        )}
                      </div>
                      <p className="text-[10px] text-slate-500 mt-0.5">
                        {VEICULO_LABEL[c.tipoVeiculo] || c.tipoVeiculo || "Sem veículo"}
                        {c.placa ? ` · ${c.placa}` : ""}
                        {c.regiao ? ` · ${c.regiao}` : ""}
                        {c.telefone ? ` · ${c.telefone}` : ""}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <TagOk ok={c.homologConcluidos === c.homologTotal} icon={<BadgeCheck className="w-2.5 h-2.5" />}>
                          Homologação {c.homologConcluidos}/{c.homologTotal}
                        </TagOk>
                        <TagOk ok={c.docsVencidos === 0} icon={<FileCheck2 className="w-2.5 h-2.5" />}>
                          {c.docsVencidos === 0 ? "Documentação em dia" : `${c.docsVencidos} doc(s) vencido(s)`}
                        </TagOk>
                        <TagOk ok={c.historicoCliente > 0} icon={<History className="w-2.5 h-2.5" />}>
                          {c.historicoCliente > 0 ? `${c.historicoCliente} operação(ões) com este cliente` : "Sem histórico com o cliente"}
                        </TagOk>
                        {c.homologBloqueante && (
                          <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-rose-100 text-rose-700 flex items-center gap-0.5">
                            <AlertTriangle className="w-2.5 h-2.5" /> Homologação bloqueante
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="flex items-center gap-1 justify-end text-amber-500">
                        <Star className="w-3.5 h-3.5 fill-amber-400" />
                        <span className="text-lg font-black text-slate-800 leading-none">{c.score}</span>
                      </div>
                      <span className="text-[9px] font-bold text-slate-400 uppercase">Aderência</span>
                      <div className="mt-1">
                        <div className="w-16 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className={`h-full rounded-full ${c.score >= 75 ? "bg-emerald-500" : c.score >= 45 ? "bg-amber-500" : "bg-rose-500"}`}
                            style={{ width: `${Math.min(100, c.score)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="shrink-0 border-t border-slate-200 bg-white px-4 py-3 space-y-2">
          <div className="space-y-1">
            <Label className="text-[11px] font-bold text-slate-600">Motivo da Substituição *</Label>
            <Textarea
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: Atraso/ausência do prestador, indisponibilidade, troca de veículo..."
              className="text-xs min-h-[60px]"
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11px] text-slate-500 font-semibold truncate">
              {selecionado ? (
                <span className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Substituto: <b className="text-slate-800">{selecionado.nome}</b> · score {selecionado.score}</span>
              ) : (
                "Selecione um substituto na lista."
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => onOpenChange(false)} disabled={substituindo}>
                Cancelar
              </Button>
              <Button
                size="sm"
                className="h-8 text-xs bg-orange-500 hover:bg-orange-600 text-white gap-1.5"
                onClick={confirmar}
                disabled={substituindo || !selecionado || !!selecionado.homologBloqueante}
              >
                {substituindo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <UserPlus className="w-3.5 h-3.5" />} Confirmar Substituição
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function TagOk({ ok, icon, children }: { ok: boolean; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <span
      className={`text-[9px] font-bold px-1.5 py-0.5 rounded flex items-center gap-0.5 border ${
        ok ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-slate-50 text-slate-500 border-slate-200"
      }`}
    >
      {icon}
      {children}
    </span>
  );
}
