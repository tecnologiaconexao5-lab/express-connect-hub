import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Building2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import FornecedoresLista from "@/components/fornecedores/FornecedoresLista";
import FornecedorDetalhe from "@/components/fornecedores/FornecedorDetalhe";
import { Fornecedor } from "@/components/fornecedores/types";

const CadastrosFornecedores = () => {
  const navigate = useNavigate();
  const [view, setView] = useState<"lista" | "detalhe" | "novo">("lista");
  const [selected, setSelected] = useState<Fornecedor | undefined>();

  const voltar = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate("/cadastros");
  };

  if (view === "detalhe" || view === "novo") {
    return (
      <div className="animate-fade-in">
        <FornecedorDetalhe
          fornecedor={view === "detalhe" ? selected : undefined}
          onBack={() => { setView("lista"); setSelected(undefined); }}
        />
      </div>
    );
  }

  return (
    <div className="animate-fade-in w-full max-w-none px-6 space-y-4">
      <Button variant="ghost" size="sm" onClick={voltar} className="gap-1 -ml-2">
        <ArrowLeft className="w-4 h-4" /> Voltar
      </Button>
      <div className="flex items-center gap-3 mb-6">
        <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center">
          <Building2 className="w-5 h-5 text-primary" />
        </div>
        <div>
          <h1 className="text-2xl font-bold">Cadastros › Fornecedores</h1>
          <p className="text-sm text-muted-foreground">Gestao de fornecedores e parceiros comerciais.</p>
        </div>
      </div>
      <FornecedoresLista
        onSelect={(f) => { setSelected(f); setView("detalhe"); }}
        onNew={() => setView("novo")}
      />
    </div>
  );
};

export default CadastrosFornecedores;
