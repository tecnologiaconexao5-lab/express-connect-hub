import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Camera, Loader2, Mic, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Lightbox, type LightboxMedia } from "@/components/ui/lightbox";
import {
  ehMidiaAudio,
  extensaoMidia,
  resolverMidiaEvidencia,
  type MidiaEvidenciaResolvida,
} from "@/services/comprovantes/podMediaService";

export interface OcorrenciaMidiaItem {
  label: string;
  ref: string;
}

export interface OcorrenciaMidiaPlayerProps {
  fotos?: OcorrenciaMidiaItem[];
  audios?: OcorrenciaMidiaItem[];
  /** Metadata sinaliza upload offline ainda pendente no aparelho. */
  pendenteDeclarado?: boolean;
  /** Recarrega a ocorrência e tenta re-assinar as mídias (ex.: após sync offline). */
  onRecarregar?: () => void | Promise<void>;
  titulo?: string;
}

const TEXTO_PENDENTE = "Mídia aguardando sincronização do aparelho";

/**
 * Exibe foto (com lightbox/zoom) e player de áudio de ocorrências do App.
 * Mídias do bucket privado `driver-evidence` são sempre resolvidas em signed URL.
 * Quando o objeto ainda não chegou ao Storage (fila offline do App), exibe
 * fallback legível + botão Recarregar sem quebrar a renderização.
 */
export default function OcorrenciaMidiaPlayer({
  fotos = [],
  audios = [],
  pendenteDeclarado = false,
  onRecarregar,
  titulo = "Mídias da ocorrência",
}: OcorrenciaMidiaPlayerProps) {
  const [resolvidas, setResolvidas] = useState<Record<string, MidiaEvidenciaResolvida>>({});
  const [carregando, setCarregando] = useState(false);
  const [tick, setTick] = useState(0);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [audioComErro, setAudioComErro] = useState<Record<string, boolean>>({});
  const seqRef = useRef(0);

  const fotosRefsKey = useMemo(() => fotos.map((f) => `${f.label}:${f.ref}`).join("|"), [fotos]);
  const audiosRefsKey = useMemo(() => audios.map((a) => `${a.label}:${a.ref}`).join("|"), [audios]);

  useEffect(() => {
    const refs = new Set<string>();
    fotos.forEach((f) => f.ref && refs.add(f.ref));
    audios.forEach((a) => a.ref && refs.add(a.ref));
    if (refs.size === 0) {
      setResolvidas({});
      return;
    }
    const seq = ++seqRef.current;
    setCarregando(true);
    void (async () => {
      const pares = await Promise.all(
        Array.from(refs).map(async (ref) => [ref, await resolverMidiaEvidencia(ref)] as const),
      );
      if (seq !== seqRef.current) return;
      const mapa: Record<string, MidiaEvidenciaResolvida> = {};
      for (const [ref, res] of pares) mapa[ref] = res;
      setResolvidas(mapa);
      setCarregando(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fotosRefsKey, audiosRefsKey, tick]);

  const recarregar = useCallback(async () => {
    setAudioComErro({});
    try {
      await onRecarregar?.();
    } catch {
      // recarregamento best-effort; a re-assinatura local segue abaixo
    }
    setTick((t) => t + 1);
  }, [onRecarregar]);

  const fotosResolvidas = useMemo<OcorrenciaMidiaItem[]>(() => {
    const lista: OcorrenciaMidiaItem[] = [];
    for (const f of fotos) {
      const r = f.ref ? resolvidas[f.ref] : null;
      if (r?.url) lista.push({ label: f.label, ref: r.url });
    }
    return lista;
  }, [fotos, resolvidas]);

  const fotosPendentes = fotos.filter((f) => {
    if (!f.ref) return false;
    const r = resolvidas[f.ref];
    return Boolean(r && r.pendente);
  });

  const audiosResolvidas = audios
    .map((a) => ({ ...a, res: a.ref ? resolvidas[a.ref] : undefined }))
    .filter((a) => a.res);
  const audiosPendentes = audiosResolvidas.filter((a) => a.res?.pendente || !a.res?.url);
  const audiosProntos = audiosResolvidas.filter((a) => a.res?.url && !a.res.pendente);

  const lightboxMedia: LightboxMedia[] = fotosResolvidas.map((f) => ({ url: f.ref, label: f.label }));

  if (fotos.length === 0 && audios.length === 0 && !pendenteDeclarado) return null;

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{titulo}</p>
        {carregando && <Loader2 className="w-3 h-3 animate-spin text-slate-400" />}
      </div>

      {fotosResolvidas.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {fotosResolvidas.map((f) => (
            <button
              key={f.ref}
              type="button"
              onClick={() => setLightboxUrl(f.ref)}
              className="group relative h-20 w-24 overflow-hidden rounded-md border border-slate-200 bg-white"
              title={`Ampliar ${f.label}`}
            >
              <img src={f.ref} alt={f.label} loading="lazy" className="h-full w-full object-cover" />
              <span className="absolute bottom-0 left-0 right-0 bg-black/55 px-1 py-0.5 text-[9px] font-semibold text-white">
                {f.label}
              </span>
            </button>
          ))}
        </div>
      )}

      {audiosProntos.map((a) => {
        const url = a.res?.url || "";
        const ext = extensaoMidia(a.ref) || extensaoMidia(url);
        const ehAudio = ehMidiaAudio(a.ref) || ehMidiaAudio(url) || !ext;
        const erro = Boolean(audioComErro[a.ref]);
        return (
          <div key={a.ref} className="rounded-md border border-slate-200 bg-white p-2">
            <div className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold text-slate-600">
              <Mic className="w-3 h-3" />
              {a.label}
              {ext && <Badge variant="outline" className="text-[9px] uppercase">{ext}</Badge>}
            </div>
            {erro ? (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-amber-700">
                <AlertTriangle className="w-3.5 h-3.5" />
                Não foi possível reproduzir o áudio neste navegador.
                <a href={url} target="_blank" rel="noreferrer" className="underline font-semibold">
                  Abrir / baixar áudio
                </a>
                <Button type="button" size="sm" variant="outline" className="h-7 gap-1 text-[10px]" onClick={() => void recarregar()}>
                  <RefreshCw className="w-3 h-3" /> Recarregar
                </Button>
              </div>
            ) : (
              <audio
                controls
                preload="metadata"
                src={ehAudio ? url : undefined}
                className="w-full"
                onError={() => setAudioComErro((prev) => ({ ...prev, [a.ref]: true }))}
              >
                Seu navegador não suporta reprodução de áudio.
              </audio>
            )}
          </div>
        );
      })}

      {(fotosPendentes.length > 0 || audiosPendentes.length > 0 || pendenteDeclarado) && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-2 text-[11px] text-amber-800">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="font-semibold">{TEXTO_PENDENTE}</span>
          {fotosPendentes.length + audiosPendentes.length > 0 && (
            <span className="text-amber-700">
              ({(fotosPendentes.length + audiosPendentes.length) === 1
                ? "1 arquivo pendente"
                : `${fotosPendentes.length + audiosPendentes.length} arquivos pendentes`}
              )
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="ml-auto h-7 gap-1 text-[10px]"
            onClick={() => void recarregar()}
            disabled={carregando}
          >
            <RefreshCw className={`w-3 h-3 ${carregando ? "animate-spin" : ""}`} /> Recarregar
          </Button>
        </div>
      )}

      {fotosResolvidas.length === 0 && fotos.length > 0 && fotosPendentes.length === 0 && carregando && (
        <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <Camera className="w-3.5 h-3.5" /> Carregando mídia...
        </div>
      )}

      <Lightbox
        open={Boolean(lightboxUrl)}
        media={lightboxMedia}
        currentUrl={lightboxUrl}
        onUrlChange={setLightboxUrl}
        onDownload={(url) => {
          try {
            window.open(url, "_blank", "noopener,noreferrer");
          } catch {
            // download best-effort
          }
        }}
      />
    </div>
  );
}
