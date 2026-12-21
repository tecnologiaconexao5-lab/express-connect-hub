import { useState } from "react";
import { BookOpen, FileSpreadsheet, Lock, AlignJustify, Banknote, Briefcase, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

// PROMPT 2 — Contabilidade honesta: nenhuma das 6 sub-abas possui backend real
// conectado. Em vez de UI estática com botões falsos, exibimos aviso claro.
const SUB_ABAS: Array<{
  id: string;
  label: string;
  titulo: string;
  descricao: string;
  icon: typeof BookOpen;
  tabelaRelacionada?: string;
}> = [
  {
    id: "plano",
    label: "Plano de Contas",
    titulo: "Plano de Contas Contábil",
    descricao: "Estrutura hierárquica de contas contábeis para lançamentos e rateios.",
    icon: AlignJustify,
    tabelaRelacionada: "centros_custo (existe no banco, mas não é lido/gravado por esta tela)",
  },
  {
    id: "lancamentos",
    label: "Livro Diário",
    titulo: "Livro Diário (Partida Dobrada)",
    descricao: "Lançamentos contábeis manuais e automáticos com débito/crédito.",
    icon: BookOpen,
  },
  {
    id: "dre_societaria",
    label: "DRE Societária",
    titulo: "DRE Societária Oficial",
    descricao: "Demonstrativo de resultado em layout societário (competência contábil).",
    icon: FileSpreadsheet,
  },
  {
    id: "conciliacao",
    label: "Conciliação OFX",
    titulo: "Conciliação Bancária OFX/CSV",
    descricao: "Importação de extrato bancário e matching contra lançamentos do ERP.",
    icon: Banknote,
  },
  {
    id: "centros",
    label: "Centros de Custos",
    titulo: "Custeio por Centros de Custo",
    descricao: "Orçado × realizado por centro de custo.",
    icon: Briefcase,
    tabelaRelacionada: "centros_custo (existe no banco, mas não é lido/gravado por esta tela)",
  },
  {
    id: "fechamento",
    label: "Fechamento e SPED",
    titulo: "Fechamento Contábil e SPED (ECD/ECF)",
    descricao: "Trancamento de período e geração de arquivos RFB.",
    icon: Lock,
  },
];

export default function ContabilidadeFinanceiro() {
  const [aba, setAba] = useState("plano");
  const atual = SUB_ABAS.find((s) => s.id === aba) || SUB_ABAS[0];

  return (
    <div className="space-y-6">
      <div className="flex gap-4 border-b pb-4 overflow-x-auto">
        {SUB_ABAS.map((s) => {
          const Icon = s.icon;
          return (
            <Button
              key={s.id}
              variant={aba === s.id ? "default" : "outline"}
              onClick={() => setAba(s.id)}
              className="h-9 shrink-0"
            >
              <Icon className="w-4 h-4 mr-2" /> {s.label}
            </Button>
          );
        })}
      </div>

      <Card className="border-amber-200 bg-amber-50/60">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div>
              <CardTitle className="text-base flex items-center gap-2 text-amber-900">
                <AlertTriangle className="w-5 h-5" /> {atual.titulo}
              </CardTitle>
              <CardDescription className="text-amber-800/80">{atual.descricao}</CardDescription>
            </div>
            <Badge variant="outline" className="bg-white text-amber-800 border-amber-300">
              Sem backend conectado
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm font-semibold text-amber-900">
            Em implementação — ainda sem backend conectado.
          </p>
          <p className="text-xs text-amber-800">
            Esta sub-aba não lê nem grava dados no Supabase. Os botões de ação foram desabilitados
            para não simular operações que não persistem no banco.
          </p>
          {atual.tabelaRelacionada && (
            <p className="text-[11px] text-amber-700">
              Observação técnica: {atual.tabelaRelacionada}.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
