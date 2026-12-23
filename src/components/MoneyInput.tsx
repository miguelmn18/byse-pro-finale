// @ts-nocheck
// Campo de valor em reais: aceita "3000" e exibe "3.000,00".
import React, { useState } from "react";

export const formatDecimal = (value) =>
  value === "" || value == null || !Number.isFinite(Number(value))
    ? ""
    : Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Converte o texto digitado em um número no formato "3000.5" (como o sistema salva).
export function parseDecimal(typed, allowNegative = false) {
  const negative = allowNegative && typed.trim().startsWith("-");
  let clean = typed.replace(/[^\d.,]/g, "");
  if (clean.includes(",")) clean = clean.replace(/\./g, "").replace(",", ".");
  else if (!/^\d*\.\d{1,2}$/.test(clean)) clean = clean.replace(/\./g, "");
  const number = parseFloat(clean);
  if (!Number.isFinite(number)) return "";
  return String((negative ? -1 : 1) * Math.round(number * 100) / 100);
}

export function MoneyInput({ value, onChange, allowNegative = false, style, ...props }) {
  const [draft, setDraft] = useState(null); // texto enquanto o campo está em edição

  return (
    <input
      {...props}
      type="text"
      inputMode="decimal"
      placeholder={props.placeholder || "0,00"}
      value={draft !== null ? draft : formatDecimal(value)}
      onFocus={(event) => {
        setDraft(formatDecimal(value));
        event.target.select(); // síncrono: não pode correr depois da digitação
      }}
      onMouseUp={(event) => event.preventDefault()}
      onChange={(event) => {
        const typed = event.target.value.replace(allowNegative ? /[^\d.,-]/g : /[^\d.,]/g, "");
        setDraft(typed);
        onChange(parseDecimal(typed, allowNegative));
      }}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
      onBlur={() => setDraft(null)}
      style={style}
    />
  );
}
