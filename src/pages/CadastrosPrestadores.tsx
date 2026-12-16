import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Database } from "lucide-react";
import { Button } from "@/components/ui/button";
import PrestadoresLista from "@/components/prestadores/PrestadoresLista";
import PrestadorDetalhe from "@/components/prestadores/PrestadorDetalhe";
import { Prestador } from "@/components/prestadores/types";

const CadastrosPrestadores = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [view, setView] = useState<"lista" | "detalhe" | "novo">(() =>
    location.pathname.endsWith("/novo") ? "novo" : "lista",
  );
  const [selected, setSelected] = useState<Prestador | undefined>();
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (location.pathname.endsWith("/novo")) setView("novo");
  }, [location.pathname]);

  const voltar = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate("/cadastros");
  };

  if (view === "detalhe" || view === "novo") {
    return (
      <div className="animate-fade-in">
        <PrestadorDetalhe
          prestador={view === "detalhe" ? selected : undefined}
          onBack={() => {
            // Limpa filtros residuais da URL (ex.: ?status=aguardando_validacao)
            // ao voltar para a listagem e atualiza a aba "Todos" na hora.
            navigate("/cadastros/prestadores", { replace: true });
            setView("lista");
            setSelected(undefined);
            setRefreshKey((k) => k + 1);
          }}
        />
      </div>
    );
  }

  return (
    <div className="animate-fade-in w-full">
      <Button variant="ghost" size="sm" onClick={voltar} className="gap-1 -ml-2">
        <ArrowLeft className="w-4 h-4" /> Voltar
      </Button>
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <Database className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Cadastros › Prestadores</h1>
          <p className="text-sm text-muted-foreground">Gestão de parceiros logísticos com documentação, veículos e áreas de atuação.</p>
        </div>
      </div>
      <PrestadoresLista
        onSelect={(p) => { setSelected(p); setView("detalhe"); }}
        onNew={() => setView("novo")}
        refreshKey={refreshKey}
      />
    </div>
  );
};

export default CadastrosPrestadores;
