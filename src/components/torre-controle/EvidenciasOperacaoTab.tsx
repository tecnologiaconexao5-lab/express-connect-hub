import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  MapPin,
  Maximize2,
  Package,
  Truck,
  User,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import { formatarDataHoraBR } from "@/lib/formatDates";
import type { PontoComprovanteOS } from "@/services/comprovantes/comprovantesService";
import type { OperacaoTorreUnificada } from "@/services/operacao/torreOperacaoUnificadaService";

interface Foto {
  url: string;
  label: string;
}

interface EvidenciasOperacaoTabProps {
  operacao: OperacaoTorreUnificada | null;
  loading?: boolean;
}

function fmtDataHora(valor?: string | null): string {
  return formatarDataHoraBR(valor) || "—";
}

function unicas(fotos: Foto[]): Foto[] {
  const vistas = new Set<string>();
  const out: Foto[] = [];
  for (const foto of fotos) {
    const url = String(foto.url || "").trim();
    if (!url) continue;
    const chave = `${foto.label}|${url}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    out.push({ ...foto, url });
  }
  return out;
}

function statusParada(p: PontoComprovanteOS): { label: "Aguardando" | "Chegou" | "Entregue" | "Devolvido" | "Ocorrência"; className: string } {
  const texto = `${p.statusLabel || ""} ${p.observacao || ""}`.toLowerCase();
  if (/devolu|nao_entregue|não_entregue|not_delivered|recus|insucesso/.test(texto)) {
    return { label: "Devolvido", className: "bg-rose-600 text-white border-rose-700" };
  }
  if (p.statusConcluido || /entreg|deliver|conclu|baixa|realiz|finaliz/.test(texto)) {
    return { label: "Entregue", className: "bg-emerald-600 text-white border-emerald-700" };
  }
  if (/chegou|cheguei|no_local|em_local|arrived/.test(texto) || Boolean(p.dataHoraChegada)) {
    return { label: "Chegou", className: "bg-sky-600 text-white border-sky-700" };
  }
  if (/ocorr|falha|avaria/.test(texto)) {
    return { label: "Ocorrência", className: "bg-orange-600 text-white border-orange-700" };
  }
  return { label: "Aguardando", className: "bg-amber-100 text-amber-800 border-amber-300" };
}

function FotoMiniatura({ foto, onOpen }: { foto: Foto; onOpen: (url: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(foto.url)}
      title={`Ampliar: ${foto.label}`}
      className="group relative overflow-hidden rounded-lg border border-slate-200 bg-white text-left shadow-sm transition hover:border-indigo-300 hover:shadow"
    >
      <img
        src={foto.url}
        alt={foto.label}
        className="h-24 w-full object-cover transition group-hover:opacity-85"
        loading="lazy"
      />
      <span className="absolute right-1 top-1 inline-flex items-center gap-1 rounded bg-black/65 px-1.5 py-0.5 text-[8px] font-bold text-white">
        <Maximize2 className="h-2.5 w-2.5" /> Ampliar
      </span>
      <span className="block truncate bg-white px-2 py-1 text-[9px] font-semibold text-slate-600">
        {foto.label}
      </span>
    </button>
  );
}

function GrupoFotos({
  titulo,
  fotos,
  onOpen,
}: {
  titulo: string;
  fotos: Foto[];
  onOpen: (url: string) => void;
}) {
  if (fotos.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-[9px] font-black uppercase tracking-wide text-slate-500">{titulo}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {fotos.map((foto) => (
          <FotoMiniatura key={`${foto.label}-${foto.url}`} foto={foto} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

export function EvidenciasOperacaoTab({ operacao, loading = false }: EvidenciasOperacaoTabProps) {
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const pontos = operacao?.paradas || [];
  const pontoOrigem = useMemo(
    () => pontos.find((p) => /coleta|retirada|origem/i.test(`${p.tipo} ${p.rotulo}`)) || null,
    [pontos],
  );
  const paradas = useMemo(() => {
    const entregas = pontos.filter((p) => !/coleta|retirada|origem/i.test(`${p.tipo} ${p.rotulo}`));
    if (entregas.length > 0) return entregas;
    return pontos.filter((p) => p !== pontoOrigem);
  }, [pontos, pontoOrigem]);

  const jornada = operacao?.detalhe?.jornada || null;
  const detalhe = operacao?.detalhe || null;

  const fotosCd = useMemo(() => {
    const fotos: Foto[] = [];
    for (const m of detalhe?.fotosCarga || []) {
      if (m.url) fotos.push({ url: m.url, label: m.label || "Foto do Veículo Carregado" });
    }
    for (const m of detalhe?.midiasExtras || []) {
      if (m.url && /carga|carreg|ve[ií]culo|coleta/i.test(m.label || "")) {
        fotos.push({ url: m.url, label: m.label || "Foto do Veículo Carregado" });
      }
    }
    for (const ev of pontoOrigem?.evidencia || []) {
      if (ev.url && !/chegada/i.test(ev.label || "")) {
        fotos.push({ url: ev.url, label: ev.label || "Foto do Veículo Carregado" });
      }
    }
    return unicas(fotos);
  }, [detalhe, pontoOrigem]);

  const fotosChegadaCd = useMemo(() => {
    const fotos: Foto[] = [];
    for (const m of detalhe?.midiasExtras || []) {
      if (m.url && /chegada|cheguei|p[aá]tio|cd/i.test(`${m.label || ""} ${m.categoria || ""}`)) {
        fotos.push({ url: m.url, label: m.label || "Chegada no CD" });
      }
    }
    for (const ev of pontoOrigem?.evidencia || []) {
      if (ev.url && /chegada/i.test(ev.label || "")) fotos.push({ url: ev.url, label: ev.label });
    }
    return unicas(fotos);
  }, [detalhe, pontoOrigem]);

  const midiasLightbox = useMemo<LightboxMedia[]>(() => {
    const todas: Foto[] = [
      ...fotosChegadaCd.map((f) => ({ ...f, label: `CD • ${f.label}` })),
      ...fotosCd.map((f) => ({ ...f, label: `CD • ${f.label}` })),
    ];
    for (const p of paradas) {
      const nome = p.nomeLocal || p.rotulo || "Parada";
      for (const ev of p.evidencia || []) {
        todas.push({ url: ev.url, label: `${nome} • ${ev.label}` });
      }
      if (p.canhotoFrenteUrl) todas.push({ url: p.canhotoFrenteUrl, label: `${nome} • Canhoto` });
      if (p.canhotoVersoUrl) todas.push({ url: p.canhotoVersoUrl, label: `${nome} • Canhoto verso` });
    }
    return unicas(todas);
  }, [fotosChegadaCd, fotosCd, paradas]);

  const checklistResumo = operacao?.checklistResumo || { total: 0, concluidos: 0 };
  const origemEndereco =
    pontoOrigem?.enderecoCompleto ||
    operacao?.origem ||
    String(operacao?.alocacao?.endereco_origem || "") ||
    "Endereço de carregamento não informado";

  if (loading && !operacao) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-sm text-muted-foreground">
          Carregando evidências da operação...
        </CardContent>
      </Card>
    );
  }

  if (!operacao) {
    return (
      <Card>
        <CardContent className="p-6 text-center text-sm text-muted-foreground">
          Selecione uma operação para visualizar as evidências.
        </CardContent>
      </Card>
    );
  }

  const cdStatus = fotosChegadaCd.length > 0 || pontoOrigem?.dataHoraChegada || jornada?.chegadaReal
    ? { label: "Chegou", className: "bg-sky-600 text-white border-sky-700" }
    : { label: "Aguardando", className: "bg-amber-100 text-amber-800 border-amber-300" };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-white px-4 py-3 shadow-sm">
        <div className="min-w-0">
          <p className="text-sm font-black tracking-tight">Comprovação Operacional por Ponto</p>
          <p className="text-[11px] text-muted-foreground">
            Origem/CD e cada parada da operação com status em tempo real, horários, recebedor e evidências.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="text-[10px]">
            Checklist {checklistResumo.concluidos}/{checklistResumo.total}
          </Badge>
          <Badge variant="outline" className="text-[10px]">
            {paradas.length} parada(s)
          </Badge>
          <Badge variant="outline" className="text-[10px]">
            {midiasLightbox.length} mídia(s)
          </Badge>
        </div>
      </div>

      <Card className="border-2 border-sky-200 bg-white shadow-sm">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-600 text-white">
                  <Package className="h-3.5 w-3.5" />
                </span>
                <p className="text-sm font-black text-slate-800">
                  Origem / CD • {origemEndereco}
                </p>
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-3">
                <div className="rounded-md border border-sky-100 bg-sky-50/60 p-2">
                  <p className="text-[9px] font-black uppercase text-sky-700">Chegada no CD</p>
                  <p className="font-semibold text-slate-700">{fmtDataHora(jornada?.chegadaReal || pontoOrigem?.dataHoraChegada)}</p>
                </div>
                <div className="rounded-md border border-sky-100 bg-sky-50/60 p-2">
                  <p className="text-[9px] font-black uppercase text-sky-700">Início do carregamento</p>
                  <p className="font-semibold text-slate-700">{fmtDataHora(jornada?.inicioCarregamento)}</p>
                </div>
                <div className="rounded-md border border-sky-100 bg-sky-50/60 p-2">
                  <p className="text-[9px] font-black uppercase text-sky-700">Fim do carregamento</p>
                  <p className="font-semibold text-slate-700">{fmtDataHora(jornada?.fimCarregamento)}</p>
                </div>
              </div>
            </div>
            <Badge className={`shrink-0 border ${cdStatus.className}`}>{cdStatus.label}</Badge>
          </div>

          {fotosChegadaCd.length === 0 && fotosCd.length === 0 ? (
            <div className="rounded-lg border border-dashed border-sky-200 bg-sky-50/40 p-4 text-center text-[11px] text-slate-500">
              Aguardando envio pelo motorista: foto de chegada no CD e foto do veículo carregado/carga.
            </div>
          ) : (
            <div className="space-y-3">
              <GrupoFotos titulo="Foto de chegada no CD" fotos={fotosChegadaCd} onOpen={setLightboxUrl} />
              <GrupoFotos titulo="Foto do veículo carregado / carga" fotos={fotosCd} onOpen={setLightboxUrl} />
            </div>
          )}
        </CardContent>
      </Card>

      {paradas.length === 0 ? (
        <Card>
          <CardContent className="p-6 text-center text-sm text-muted-foreground">
            Nenhuma parada real registrada para esta operação.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {paradas.map((p, idx) => {
            const status = statusParada(p);
            const nomeLocal = p.nomeLocal || p.rotulo || `Parada ${idx + 1}`;
            const chegada = unicas((p.evidencia || []).filter((e) => /chegada/i.test(e.label || "")).map((e) => ({ url: e.url, label: e.label || "Foto de chegada" })));
            const assinatura = unicas((p.evidencia || []).filter((e) => /assinatura/i.test(e.label || "")).map((e) => ({ url: e.url, label: e.label || "Assinatura digital" })));
            const canhoto = unicas([
              ...(p.canhotoFrenteUrl ? [{ url: p.canhotoFrenteUrl, label: "Canhoto assinado" }] : []),
              ...(p.canhotoVersoUrl ? [{ url: p.canhotoVersoUrl, label: "Canhoto assinado (verso)" }] : []),
              ...(p.evidencia || []).filter((e) => /canhoto|nf assinada/i.test(e.label || "")).map((e) => ({ url: e.url, label: e.label || "Canhoto assinado" })),
            ]);
            const entrega = unicas((p.evidencia || []).filter((e) => {
              const label = e.label || "";
              if (/chegada|assinatura|canhoto|nf assinada/i.test(label)) return false;
              return /entrega|mercadoria|comprovante|devolu/i.test(label) || p.evidencia.length <= 2;
            }).map((e) => ({ url: e.url, label: e.label || "Foto da entrega" })));

            return (
              <Card key={`${p.sequencia}-${p.nomeLocal || p.rotulo || idx}`} className="border-slate-200 bg-white shadow-sm">
                <CardContent className="p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-[#3B1E6D] px-1.5 text-[10px] font-black text-white">
                          {p.sequencia || idx + 1}
                        </span>
                        <p className="text-sm font-black text-slate-800">
                          Parada {p.sequencia || idx + 1} • {nomeLocal}
                        </p>
                        {p.numeroNota && (
                          <Badge variant="outline" className="text-[9px] font-mono">
                            NF {p.numeroNota}
                          </Badge>
                        )}
                        {p.numeroPedido && (
                          <Badge variant="outline" className="text-[9px] font-mono">
                            Pedido {p.numeroPedido}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1 flex items-start gap-1 text-[11px] text-slate-600">
                        <MapPin className="mt-0.5 h-3 w-3 shrink-0 text-slate-400" />
                        <span>{p.enderecoCompleto || "Endereço não informado"}</span>
                      </p>
                    </div>
                    <Badge className={`shrink-0 border text-[10px] ${status.className}`}>{status.label}</Badge>
                  </div>

                  <div className="grid grid-cols-1 gap-2 text-[11px] sm:grid-cols-4">
                    <div className="rounded-md border bg-slate-50 p-2">
                      <p className="text-[9px] font-black uppercase text-slate-400">Chegada</p>
                      <p className="font-semibold text-slate-700">{fmtDataHora(p.dataHoraChegada)}</p>
                    </div>
                    <div className="rounded-md border bg-slate-50 p-2">
                      <p className="text-[9px] font-black uppercase text-slate-400">Entrega</p>
                      <p className="font-semibold text-slate-700">{fmtDataHora(p.dataHoraEntrega || p.dataHora)}</p>
                    </div>
                    <div className="rounded-md border bg-slate-50 p-2">
                      <p className="text-[9px] font-black uppercase text-slate-400">Recebedor</p>
                      <p className="truncate font-semibold text-slate-700">{p.recebedor || "—"}</p>
                      <p className="truncate text-[10px] text-slate-500">{p.documentoRecebedor || ""}</p>
                    </div>
                    <div className="rounded-md border bg-slate-50 p-2">
                      <p className="text-[9px] font-black uppercase text-slate-400">Permanência</p>
                      <p className="font-semibold text-slate-700">
                        {p.permanenciaMin != null ? `${p.permanenciaMin} min` : "—"}
                      </p>
                    </div>
                  </div>

                  {p.observacao && (
                    <div className="flex items-start gap-1.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{p.observacao}</span>
                    </div>
                  )}

                  <div className="space-y-3">
                    <GrupoFotos titulo="Foto de chegada" fotos={chegada} onOpen={setLightboxUrl} />
                    <GrupoFotos titulo="Foto da entrega / mercadoria" fotos={entrega} onOpen={setLightboxUrl} />
                    <GrupoFotos titulo="Canhoto assinado" fotos={canhoto} onOpen={setLightboxUrl} />
                    <GrupoFotos titulo="Assinatura digital" fotos={assinatura} onOpen={setLightboxUrl} />
                    {chegada.length === 0 && entrega.length === 0 && canhoto.length === 0 && assinatura.length === 0 && (
                      <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/60 p-3 text-center text-[11px] text-slate-500">
                        Aguardando evidências desta parada.
                      </div>
                    )}
                  </div>

                  {p.foraGeofence && (
                    <div className="flex items-start gap-1.5 rounded-md border border-rose-200 bg-rose-50 p-2 text-[10px] text-rose-700">
                      <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>
                        Baixa fora do raio de geofencing
                        {p.distanciaMetros != null ? ` (${Math.round(p.distanciaMetros)} m)` : ""}
                        {p.justificativaGeofence ? ` • ${p.justificativaGeofence}` : ""}
                      </span>
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Lightbox
        open={Boolean(lightboxUrl)}
        media={midiasLightbox}
        currentUrl={lightboxUrl}
        onUrlChange={setLightboxUrl}
      />
    </div>
  );
}
