import * as React from "react";
import { cn } from "@/lib/utils";

interface CurrencyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> {
  value: number;
  onValueChange: (value: number) => void;
}

function formatarBRL(valor: number): string {
  const numero = Number.isFinite(valor) ? valor : 0;
  return numero.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/**
 * Campo monetário com máscara brasileira (R$ 0,00). Digitar apenas números
 * desloca os centavos; o estado permanece numérico (reais).
 */
const CurrencyInput = React.forwardRef<HTMLInputElement, CurrencyInputProps>(
  ({ value, onValueChange, className, onFocus, ...props }, ref) => {
    const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
      const digitos = event.target.value.replace(/\D/g, "");
      const centavos = digitos ? Number(digitos) : 0;
      onValueChange(Number.isFinite(centavos) ? centavos / 100 : 0);
    };

    return (
      <input
        ref={ref}
        type="text"
        inputMode="numeric"
        value={formatarBRL(value)}
        onChange={handleChange}
        onFocus={(event) => {
          event.currentTarget.select();
          onFocus?.(event);
        }}
        className={cn(
          "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-base ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
          className,
        )}
        {...props}
      />
    );
  },
);
CurrencyInput.displayName = "CurrencyInput";

export { CurrencyInput };
