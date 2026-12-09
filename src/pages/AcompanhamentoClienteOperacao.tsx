import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import jsPDF from "jspdf";
import {
  FileText,
  Download,
  Truck,
  Clock,
  MapPin,
  CheckCircle2,
  AlertTriangle,
  Camera,
  Package,
  Gauge,
  Navigation,
  UserRound,
  Building2,
  Calendar,
  ClipboardCheck,
  Image as ImageIcon,
  Maximize2,
  Star,
} from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { supabase } from "@/lib/supabase";

/**
 * Página pública de auditoria de rotinas dedicadas finalizadas.
 * Rota: /acompanhamento-cliente/:token
 * Consome exclusivamente a RPC SECURITY DEFINER f_consultar_acompanhamento_cliente,
 * que NUNCA expõe custos internos/repasse/margem.
 */

interface ChecklistItem {
  etapa: string;
  titulo: string;
  rigor: string;
  status: string;
  horario: string | null;
  foto_url: string | null;
}

interface OcorrenciaParada {
  descricao: string;
  status: string | null;
  protocolo: string | null;
}

interface ParadaAuditoria {
  ordem: number;
  tipo: string;
  destinatario: string;
  endereco: string;
  horario_chegada: string | null;
  horario_baixa: string | null;
  foto_chegada_url: string | null;
  foto_entrega_url: string | null;
  tipo_comprovante: string | null;
  canhoto_frente_url: string | null;
  canhoto_verso_url: string | null;
  assinatura_url: string | null;
  recebedor_nome: string | null;
  recebedor_documento: string | null;
  ocorrencias: OcorrenciaParada[];
}

interface AcompanhamentoData {
  ok: boolean;
  error?: string;
  numero_os?: string;
  oc_cliente?: string;
  cliente_nome?: string;
  unidade?: string;
  data_alocacao?: string;
  status?: string;
  prestador_nome?: string;
  veiculo_tipo?: string;
  veiculo_placa?: string;
  horario_agendado?: string;
  chegada_real?: string;
  inicio_carregamento?: string;
  fim_carregamento?: string;
  saida_rota?: string;
  conclusao_real?: string;
  km_inicial?: number | string | null;
  km_final?: number | string | null;
  km_rodado?: number | string | null;
  status_pontualidade?: string | null;
  checklists?: ChecklistItem[];
  paradas?: ParadaAuditoria[];
}

const STATUS_LABEL: Record<string, string> = {
  planejada: "Planejada",
  planejado: "Planejado",
  aguardando_aceite: "Aguardando aceite",
  aceita: "Aceita",
  aceite: "Aceita",
  confirmado: "Confirmada",
  em_rota: "Em rota",
  operacao: "Em operação",
  concluida: "Concluída",
  concluido: "Concluída",
  finalizada: "Finalizada",
  finalizado: "Finalizada",
  ocorrencia: "Com ocorrência",
  cancelada: "Cancelada",
};

const ETAPA_LABEL: Record<string, string> = {
  chegada: "Chegada",
  identificacao: "Identificação",
  veiculo: "Veículo",
  conservacao: "Conservação",
  seguranca: "Segurança",
  carregamento: "Carregamento",
  documentacao: "Documentação",
  saida: "Saída",
  execucao: "Execução",
  finalizacao: "Finalização",
  retorno: "Retorno",
  encerramento: "Encerramento",
};

const RIGOR_LABEL: Record<string, string> = {
  obrigatorio: "Obrigatório",
  condicional: "Condicional",
  informativo: "Informativo",
};

const RIGOR_TONE: Record<string, string> = {
  obrigatorio: "bg-rose-100 text-rose-700 border-rose-200",
  condicional: "bg-amber-100 text-amber-700 border-amber-200",
  informativo: "bg-slate-100 text-slate-700 border-slate-200",
};

function texto(v: unknown): string {
  return v == null ? "" : String(v).trim();
}

function hora(v: string | null | undefined): string {
  const s = texto(v);
  if (!s) return "—";
  const m = s.match(/(\d{2}):(\d{2})/);
  if (m) return `${m[1]}:${m[2]}`;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function dataHora(v: string | null | undefined): string {
  const s = texto(v);
  if (!s) return "—";
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function dataBR(v: string | null | undefined): string {
  const s = texto(v);
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(s);
  if (isNaN(d.getTime())) return s;
  return d.toLocaleDateString("pt-BR");
}

function statusLabel(status: string | null | undefined): string {
  const s = texto(status).toLowerCase();
  if (!s) return "—";
  return STATUS_LABEL[s] || s.replace(/_/g, " ");
}

function norm(s: string | null | undefined): string {
  return texto(s).toLowerCase();
}

export default function AcompanhamentoClienteOperacao() {
  const { token } = useParams<{ token: string }>();
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [dados, setDados] = useState<AcompanhamentoData | null>(null);
  const [fotoAberta, setFotoAberta] = useState<{ url: string; label: string } | null>(null);
  // PROMPT B — avaliação pública da operação.
  const [notaAvaliacao, setNotaAvaliacao] = useState(0);
  const [comentarioAvaliacao, setComentarioAvaliacao] = useState("");
  const [enviandoAvaliacao, setEnviandoAvaliacao] = useState(false);
  const [avaliacaoEnviada, setAvaliacaoEnviada] = useState(false);
  const [erroAvaliacao, setErroAvaliacao] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    if (!token) {
      setErro("Link inválido ou expirado.");
      setCarregando(false);
      return;
    }
    setCarregando(true);
    try {
      const { data, error } = await supabase.rpc("f_consultar_acompanhamento_cliente", {
        p_token: token,
      });
      if (error) throw error;
      const payload = (data || null) as AcompanhamentoData | null;
      if (!payload || payload.ok !== true) {
        setErro(payload?.error || "Link inválido ou expirado.");
        setDados(null);
      } else {
        setDados(payload);
        setErro(null);
      }
    } catch (e) {
      console.error("[AcompanhamentoCliente] erro:", e);
      setErro("Não foi possível carregar o relatório. Tente novamente.");
    } finally {
      setCarregando(false);
    }
  }, [token]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const enviarAvaliacao = useCallback(async () => {
    if (!token || notaAvaliacao < 1 || notaAvaliacao > 5) return;
    setEnviandoAvaliacao(true);
    setErroAvaliacao(null);
    try {
      const { data, error } = await supabase.rpc("f_registrar_avaliacao_acompanhamento_cliente", {
        p_token: token,
        p_nota: notaAvaliacao,
        p_comentario: comentarioAvaliacao.trim(),
      });
      if (error) throw error;
      const payload = (data || null) as { ok?: boolean; error?: string } | null;
      if (!payload?.ok) {
        setErroAvaliacao(payload?.error || "Não foi possível registrar a avaliação.");
        return;
      }
      setAvaliacaoEnviada(true);
    } catch (e) {
      console.error("[AcompanhamentoCliente] erro ao avaliar:", e);
      setErroAvaliacao("Não foi possível registrar a avaliação. Tente novamente.");
    } finally {
      setEnviandoAvaliacao(false);
    }
  }, [token, notaAvaliacao, comentarioAvaliacao]);

  const checklist = useMemo(() => dados?.checklists || [], [dados?.checklists]);
  const paradas = useMemo(() => dados?.paradas || [], [dados?.paradas]);
  const checkConcluidos = checklist.filter((c) => norm(c.status).startsWith("conclu")).length;

  const exportarPdf = useCallback(() => {
    if (!dados) return;
    try {
      const doc = new jsPDF({ unit: "mm", format: "a4" });
      const pageW = doc.internal.pageSize.getWidth();
      const pageH = doc.internal.pageSize.getHeight();
      const margin = 14;
      let y = 18;

      const espaco = (h: number) => {
        if (y + h > pageH - 14) {
          doc.addPage();
          y = 18;
        }
      };
      const linha = (t: string, opts?: { size?: number; bold?: boolean; color?: [number, number, number] }) => {
        doc.setFontSize(opts?.size ?? 9);
        doc.setFont("helvetica", opts?.bold ? "bold" : "normal");
        doc.setTextColor(...(opts?.color ?? [30, 41, 59]));
        const partes = doc.splitTextToSize(t, pageW - margin * 2);
        for (const p of partes) {
          espaco(6);
          doc.text(p, margin, y);
          y += 5;
        }
      };
      const bloco = (titulo: string) => {
        espaco(12);
        y += 3;
        doc.setFillColor(59, 30, 109);
        doc.roundedRect(margin, y - 4, pageW - margin * 2, 8, 1.5, 1.5, "F");
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(10);
        doc.setFont("helvetica", "bold");
        doc.text(titulo, margin + 3, y + 1.5);
        y += 9;
      };

      doc.setFillColor(59, 30, 109);
      doc.rect(0, 0, pageW, 26, "F");
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(15);
      doc.setFont("helvetica", "bold");
      doc.text("RELATÓRIO DE EXECUÇÃO OPERACIONAL", margin, 12);
      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.text(`Conexão Express · OS ${dados.numero_os || "—"}${dados.oc_cliente ? ` · OC ${dados.oc_cliente}` : ""}`, margin, 19);
      y = 34;

      bloco("IDENTIFICAÇÃO");
      linha(`Cliente: ${dados.cliente_nome || "—"}`, { bold: true });
      linha(`Unidade: ${dados.unidade || "—"}`);
      linha(`Data: ${dataBR(dados.data_alocacao)}`);
      linha(`OS / OC: ${dados.numero_os || "—"} / ${dados.oc_cliente || "—"}`);
      linha(`Motorista Parceiro: ${dados.prestador_nome || "—"}`);
      linha(`Veículo / Placa: ${dados.veiculo_tipo || "—"} · ${dados.veiculo_placa || "—"}`);
      linha(`Status: ${statusLabel(dados.status)} · Pontualidade: ${dados.status_pontualidade || "—"}`);

      bloco("LINHA DO TEMPO & QUILOMETRAGEM");
      linha(`Agendado: ${hora(dados.horario_agendado)}   ·   Chegada: ${hora(dados.chegada_real)}`);
      linha(`Início carregamento: ${hora(dados.inicio_carregamento)}   ·   Fim: ${hora(dados.fim_carregamento)}`);
      linha(`Saída para rota: ${hora(dados.saida_rota)}   ·   Conclusão: ${hora(dados.conclusao_real)}`);
      linha(`KM inicial: ${dados.km_inicial ?? "—"}   ·   KM final: ${dados.km_final ?? "—"}   ·   KM rodado: ${dados.km_rodado ?? "—"}`);

      bloco("CHECKLIST OPERACIONAL");
      if (checklist.length === 0) {
        linha("Nenhuma verificação registrada.");
      } else {
        for (const c of checklist) {
          linha(`${c.status === "Concluído" ? "[OK]" : "[--]"} ${ETAPA_LABEL[c.etapa] || c.etapa} · ${c.titulo} (${RIGOR_LABEL[c.rigor] || c.rigor}) — ${hora(c.horario)}`);
        }
      }

      bloco("ENTREGAS, CANHOTOS & DEVOLUÇÕES");
      if (paradas.length === 0) {
        linha("Nenhuma parada registrada.");
      } else {
        for (const p of paradas) {
          linha(`${String(p.ordem).padStart(2, "0")} · ${p.tipo === "coleta" ? "Coleta" : "Entrega"} — ${p.endereco || "Endereço não informado"}`, { bold: true });
          linha(`Destinatário: ${p.destinatario || "—"}   ·   Recebedor: ${p.recebedor_nome || "—"}${p.recebedor_documento ? ` (${p.recebedor_documento})` : ""}`);
          linha(`Chegada: ${dataHora(p.horario_chegada)}   ·   Baixa: ${dataHora(p.horario_baixa)}`);
          const evidencias: string[] = [];
          if (p.foto_entrega_url) evidencias.push("Foto do material");
          if (p.canhoto_frente_url) evidencias.push("Canhoto frente");
          if (p.canhoto_verso_url) evidencias.push("Canhoto verso");
          if (p.assinatura_url) evidencias.push("Assinatura");
          linha(`Evidências: ${evidencias.length > 0 ? evidencias.join(", ") : "não enviadas"}`);
          for (const o of p.ocorrencias || []) {
            linha(`Ocorrência: ${o.descricao}${o.protocolo ? ` · Protocolo ${o.protocolo}` : ""}`);
          }
        }
      }

      espaco(10);
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      doc.text(`Relatório gerado em ${new Date().toLocaleString("pt-BR")} · Conexão Express Transportes`, margin, pageH - 8);

      doc.save(`Relatorio-Operacional-${String(dados.numero_os || "OS").replace(/[^\w-]+/g, "_")}.pdf`);
    } catch (e) {
      console.error("[AcompanhamentoCliente] erro ao gerar PDF:", e);
    }
  }, [dados, checklist, paradas]);

  const pontualidadeTone = useMemo(() => {
    const p = norm(dados?.status_pontualidade);
    if (p.includes("atraso")) return "bg-rose-500 text-white";
    if (p.includes("prazo")) return "bg-emerald-500 text-white";
    return "bg-slate-200 text-slate-600";
  }, [dados?.status_pontualidade]);

  if (carregando) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-3 bg-slate-50">
        <div className="w-10 h-10 border-4 border-[#2E1065]/20 border-t-[#F97316] rounded-full animate-spin" />
        <p className="text-sm font-semibold text-slate-500">Carregando relatório operacional...</p>
      </div>
    );
  }

  if (erro || !dados) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <img src="/logos/logo-conexao-colorido.png" alt="Conexão Express" className="h-10 mx-auto mb-4" />
          <AlertTriangle className="w-10 h-10 text-amber-500 mx-auto mb-3" />
          <h1 className="text-lg font-black text-slate-800">Link indisponível</h1>
          <p className="text-sm text-slate-500 mt-1">{erro || "Token inválido ou expirado."}</p>
          <p className="text-xs text-slate-400 mt-4">Solicite um novo link de acompanhamento à Conexão Express.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 pb-14">
      {/* Cabeçalho institucional */}
      <header className="bg-gradient-to-r from-[#2E1065] via-[#3B1E6D] to-[#4C1D95] text-white border-b-4 border-orange-500">
        <div className="max-w-6xl mx-auto px-4 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="bg-white rounded-xl p-2 shadow-sm">
              <img src="/logos/logo-conexao-colorido.png" alt="Conexão Express" className="h-10 w-auto" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-black tracking-tight">Relatório de Execução Operacional</h1>
              <p className="text-xs text-white/75 font-semibold">Rotina dedicada · auditoria de execução</p>
            </div>
          </div>
          <button
            onClick={exportarPdf}
            className="inline-flex items-center gap-2 rounded-lg bg-orange-500 hover:bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-sm transition"
          >
            <Download className="w-4 h-4" /> Exportar Relatório PDF
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 -mt-4">
        {/* Cartão de identificação */}
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-slate-100">
            <div className="bg-white p-3">
              <p className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1"><Building2 className="w-3 h-3" /> Cliente / Unidade</p>
              <p className="text-sm font-black text-slate-800 leading-tight">{dados.cliente_nome || "—"}</p>
              <p className="text-[11px] text-slate-500">{dados.unidade || "—"}</p>
            </div>
            <div className="bg-white p-3">
              <p className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1"><Calendar className="w-3 h-3" /> Data</p>
              <p className="text-sm font-black text-slate-800">{dataBR(dados.data_alocacao)}</p>
              <p className="text-[11px] text-slate-500">OS {dados.numero_os || "—"}{dados.oc_cliente ? ` · OC ${dados.oc_cliente}` : ""}</p>
            </div>
            <div className="bg-white p-3">
              <p className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1"><UserRound className="w-3 h-3" /> Motorista Parceiro</p>
              <p className="text-sm font-black text-slate-800 leading-tight">{dados.prestador_nome || "—"}</p>
              <p className="text-[11px] text-slate-500 flex items-center gap-1"><Truck className="w-3 h-3" /> {dados.veiculo_tipo || "—"} · {dados.veiculo_placa || "—"}</p>
            </div>
            <div className="bg-white p-3">
              <p className="text-[10px] font-bold uppercase text-slate-400">Status / Pontualidade</p>
              <div className="flex items-center gap-1.5 flex-wrap mt-1">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#3B1E6D] text-white">{statusLabel(dados.status)}</span>
                {dados.status_pontualidade && (
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${pontualidadeTone}`}>{dados.status_pontualidade}</span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Linha do tempo & KM */}
        <section className="mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/60 rounded-t-2xl">
            <Navigation className="w-4 h-4 text-primary" />
            <h2 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Linha do Tempo &amp; Quilometragem</h2>
          </div>
          <div className="p-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-2">
            <MiniCard icon={<Clock className="w-3.5 h-3.5" />} label="Agendado" value={hora(dados.horario_agendado)} />
            <MiniCard icon={<Navigation className="w-3.5 h-3.5" />} label="Chegada real" value={hora(dados.chegada_real)} />
            <MiniCard icon={<Package className="w-3.5 h-3.5" />} label="Início carreg." value={hora(dados.inicio_carregamento)} />
            <MiniCard icon={<Package className="w-3.5 h-3.5" />} label="Fim carreg." value={hora(dados.fim_carregamento)} />
            <MiniCard icon={<Truck className="w-3.5 h-3.5" />} label="Saída p/ rota" value={hora(dados.saida_rota)} />
            <MiniCard icon={<CheckCircle2 className="w-3.5 h-3.5" />} label="Conclusão" value={hora(dados.conclusao_real)} />
            <MiniCard icon={<Gauge className="w-3.5 h-3.5" />} label="KM rodado" value={String(dados.km_rodado ?? "—")} highlight />
          </div>
          <div className="px-3 pb-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] text-slate-500 font-semibold">
            <span>KM inicial: <b className="text-slate-700">{dados.km_inicial ?? "—"}</b></span>
            <span>KM final: <b className="text-slate-700">{dados.km_final ?? "—"}</b></span>
            <span>KM rodado: <b className="text-slate-700">{dados.km_rodado ?? "—"}</b></span>
          </div>
        </section>

        {/* Checklist */}
        <section className="mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-2xl">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-primary" />
              <h2 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Checklist Operacional Concluído</h2>
            </div>
            <span className="text-[10px] font-bold text-slate-500">{checkConcluidos}/{checklist.length} concluídos</span>
          </div>
          <div className="p-3">
            {checklist.length === 0 ? (
              <p className="text-xs text-slate-500 font-medium py-3 text-center">Nenhuma verificação registrada para esta operação.</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {checklist.map((c, i) => (
                  <div key={`${c.etapa}-${i}`} className="flex items-start gap-2 rounded-lg border border-slate-200 p-2 hover:bg-slate-50">
                    {norm(c.status).startsWith("conclu") ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[9px] font-black uppercase text-slate-400">{ETAPA_LABEL[c.etapa] || c.etapa}</span>
                        <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${RIGOR_TONE[c.rigor] || RIGOR_TONE.informativo}`}>{RIGOR_LABEL[c.rigor] || c.rigor}</span>
                        <span className={`text-[9px] font-bold ${norm(c.status).startsWith("conclu") ? "text-emerald-600" : "text-amber-600"}`}>{c.status}</span>
                      </div>
                      <p className="text-[12px] font-semibold text-slate-800 leading-tight mt-0.5">{c.titulo}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-[10px] text-slate-500">{dataHora(c.horario)}</span>
                        {c.foto_url && (
                          <button type="button" onClick={() => setFotoAberta({ url: c.foto_url as string, label: c.titulo })} className="shrink-0">
                            <img src={c.foto_url} alt={c.titulo} className="w-10 h-10 object-cover rounded border hover:opacity-80" loading="lazy" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Entregas / canhotos */}
        <section className="mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/60 rounded-t-2xl">
            <div className="flex items-center gap-2">
              <Package className="w-4 h-4 text-primary" />
              <h2 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Entregas, Fotos da Carga &amp; Canhotos da NF</h2>
            </div>
            <span className="text-[10px] font-bold text-slate-500">{paradas.length} parada(s)</span>
          </div>
          <div className="p-3 space-y-3">
            {paradas.length === 0 ? (
              <p className="text-xs text-slate-500 font-medium py-3 text-center">Nenhuma parada registrada para esta operação.</p>
            ) : (
              paradas.map((p, idx) => {
                const tipoNorm = norm(p.tipo_comprovante);
                const comprovanteLabel =
                  tipoNorm === "assinatura_digital"
                    ? "Assinatura Digital"
                    : tipoNorm === "canhoto_fisico_foto" || p.canhoto_frente_url || p.canhoto_verso_url
                      ? "Canhoto Físico NF"
                      : null;
                const grupos: { titulo: string; url: string | null; icon: React.ReactNode }[] = [
                  { titulo: "Foto do Material Entregue", url: p.foto_entrega_url, icon: <Camera className="w-3 h-3" /> },
                  { titulo: "Canhoto NF — Frente", url: p.canhoto_frente_url, icon: <FileText className="w-3 h-3" /> },
                  { titulo: "Canhoto NF — Verso", url: p.canhoto_verso_url, icon: <FileText className="w-3 h-3" /> },
                  { titulo: "Assinatura / Recebedor", url: p.assinatura_url, icon: <UserRound className="w-3 h-3" /> },
                ].filter((g) => !!g.url);

                return (
                  <div key={idx} className="rounded-xl border border-slate-200 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[10px] font-black bg-[#3B1E6D] text-white px-1.5 py-0.5 rounded">{String(p.ordem).padStart(2, "0")}</span>
                          <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 uppercase">{p.tipo === "coleta" ? "Coleta" : "Entrega"}</span>
                          {comprovanteLabel && (
                            <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded border ${comprovanteLabel === "Canhoto Físico NF" ? "bg-indigo-100 text-indigo-700 border-indigo-200" : "bg-sky-100 text-sky-700 border-sky-200"}`}>{comprovanteLabel}</span>
                          )}
                        </div>
                        <p className="text-[12px] font-semibold text-slate-800 mt-1">{p.destinatario || "Destinatário não informado"}</p>
                        <p className="text-[11px] text-slate-600 flex items-start gap-1 mt-0.5"><MapPin className="w-3 h-3 mt-0.5 shrink-0" /> {p.endereco || "Endereço não informado"}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-[10px] text-slate-400">Baixa</p>
                        <p className="text-[11px] font-bold text-slate-700">{dataHora(p.horario_baixa)}</p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2">
                      <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                        <p className="text-[9px] font-black uppercase text-slate-400">Recebedor</p>
                        <p className="text-[12px] font-semibold text-slate-800">{p.recebedor_nome || "—"}</p>
                        {p.recebedor_documento && <p className="text-[10px] text-slate-500">Doc: {p.recebedor_documento}</p>}
                      </div>
                      <div className="rounded-md bg-slate-50 border border-slate-100 p-2">
                        <p className="text-[9px] font-black uppercase text-slate-400">Chegada / Baixa</p>
                        <p className="text-[11px] text-slate-600">Chegada: {dataHora(p.horario_chegada)}</p>
                        <p className="text-[11px] text-slate-600">Baixa: {dataHora(p.horario_baixa)}</p>
                      </div>
                    </div>

                    {grupos.length > 0 ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                        {grupos.map((g) => (
                          <div key={g.titulo} className="rounded-md bg-slate-50 border border-slate-100 p-2">
                            <p className="text-[9px] font-black uppercase text-slate-400 flex items-center gap-1">{g.icon} {g.titulo}</p>
                            <button
                              type="button"
                              onClick={() => setFotoAberta({ url: g.url as string, label: g.titulo })}
                              className="relative group w-full mt-1"
                            >
                              <img src={g.url as string} alt={g.titulo} className="w-full h-24 object-cover rounded border border-slate-200" loading="lazy" />
                              <span className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/30 rounded transition">
                                <Maximize2 className="w-4 h-4 text-white opacity-0 group-hover:opacity-100" />
                              </span>
                            </button>
                            <a
                              href={g.url as string}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-orange-600 hover:text-orange-700"
                            >
                              <Download className="w-3 h-3" /> Baixar
                            </a>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] font-semibold text-rose-600 mt-2 flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Evidências ainda não enviadas para esta parada.</p>
                    )}

                    {p.ocorrencias && p.ocorrencias.length > 0 && (
                      <div className="mt-2 space-y-1">
                        {p.ocorrencias.map((o, i) => (
                          <div key={i} className="rounded-md bg-rose-50 border border-rose-100 p-2">
                            <p className="text-[10px] font-black uppercase text-rose-500">Ocorrência / Devolução</p>
                            <p className="text-[11px] text-rose-800">{o.descricao}</p>
                            <p className="text-[10px] text-rose-600">
                              {o.status ? `Status: ${o.status}` : ""}{o.protocolo ? ` · Protocolo: ${o.protocolo}` : ""}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Avaliação da Operação */}
        <section className="mt-4 rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="px-4 py-2.5 border-b border-slate-100 flex items-center gap-2 bg-slate-50/60 rounded-t-2xl">
            <Star className="w-4 h-4 text-amber-500" />
            <h2 className="text-[12px] font-black uppercase text-slate-700 tracking-wide">Avaliação da Operação</h2>
          </div>
          <div className="p-3">
            {avaliacaoEnviada ? (
              <div className="text-center py-3">
                <div className="text-amber-500 text-lg">{"★".repeat(notaAvaliacao)}</div>
                <p className="text-sm font-bold text-slate-700 mt-1">Obrigado pela sua avaliação!</p>
                <p className="text-xs text-slate-500">Seu retorno ajuda a Conexão Express a melhorar cada operação.</p>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-500">Como foi o atendimento da sua rotina dedicada?</p>
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button key={n} type="button" onClick={() => setNotaAvaliacao(n)} title={`${n} estrela(s)`} className="p-0.5">
                      <Star className={`w-6 h-6 ${n <= notaAvaliacao ? "text-amber-500 fill-amber-400" : "text-slate-300"}`} />
                    </button>
                  ))}
                  <span className="ml-1 text-[11px] font-semibold text-slate-500">{notaAvaliacao > 0 ? `${notaAvaliacao}/5` : "Selecione"}</span>
                </div>
                <textarea
                  value={comentarioAvaliacao}
                  onChange={(e) => setComentarioAvaliacao(e.target.value)}
                  placeholder="Comentário (opcional)"
                  className="w-full min-h-[56px] rounded-md border border-slate-200 p-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#3B1E6D]/20"
                />
                {erroAvaliacao && <p className="text-[11px] font-semibold text-rose-600">{erroAvaliacao}</p>}
                <button
                  type="button"
                  onClick={enviarAvaliacao}
                  disabled={enviandoAvaliacao || notaAvaliacao < 1}
                  className="inline-flex items-center gap-2 rounded-lg bg-orange-500 hover:bg-orange-600 disabled:opacity-50 px-3 py-2 text-xs font-bold text-white transition"
                >
                  {enviandoAvaliacao ? <span className="w-3.5 h-3.5 border-2 border-white/40 border-t-white rounded-full animate-spin" /> : <Star className="w-3.5 h-3.5" />}
                  Enviar Avaliação
                </button>
              </div>
            )}
          </div>
        </section>

        <footer className="mt-5 flex items-center justify-center gap-2 text-[11px] text-slate-400 font-semibold">
          <img src="/logos/logo-conexao-colorido.png" alt="Conexão Express" className="h-5 w-auto opacity-70" />
          Documento de auditoria operacional · Conexão Express Transportes
        </footer>
      </main>

      {/* Visualizador fullscreen */}
      <Dialog open={!!fotoAberta} onOpenChange={(open) => { if (!open) setFotoAberta(null); }}>
        <DialogContent className="max-w-5xl w-[96vw] p-0 bg-black/95 border-0">
          <DialogTitle className="sr-only">{fotoAberta?.label || "Visualizar foto"}</DialogTitle>
          <DialogDescription className="sr-only">Visualização em tela cheia da evidência fotográfica.</DialogDescription>
          <div className="relative flex flex-col">
            <div className="flex items-center justify-between px-4 py-2 text-white">
              <span className="text-xs font-bold flex items-center gap-1.5"><ImageIcon className="w-4 h-4" /> {fotoAberta?.label}</span>
              <div className="flex items-center gap-2">
                {fotoAberta?.url && (
                  <a href={fotoAberta.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] font-bold bg-white/15 hover:bg-white/25 px-2.5 py-1 rounded">
                    <Download className="w-3.5 h-3.5" /> Baixar
                  </a>
                )}
                <button onClick={() => setFotoAberta(null)} className="text-[11px] font-bold bg-white/15 hover:bg-white/25 px-2.5 py-1 rounded">Fechar</button>
              </div>
            </div>
            <div className="max-h-[80vh] overflow-auto flex items-center justify-center p-3">
              {fotoAberta?.url && <img src={fotoAberta.url} alt={fotoAberta.label} className="max-h-[76vh] w-auto object-contain rounded" />}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MiniCard({ icon, label, value, highlight }: { icon: React.ReactNode; label: string; value: string; highlight?: boolean }) {
  return (
    <div className={`rounded-lg border p-2 ${highlight ? "border-orange-200 bg-orange-50" : "border-slate-200 bg-slate-50/60"}`}>
      <div className="flex items-center gap-1 text-[9px] font-bold uppercase text-slate-400">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <p className={`text-[14px] font-black leading-tight mt-0.5 ${highlight ? "text-orange-700" : "text-slate-800"}`}>{value}</p>
    </div>
  );
}
