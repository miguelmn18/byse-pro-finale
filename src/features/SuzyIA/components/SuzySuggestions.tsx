import React from "react";

export const SUZY_SUGGESTIONS = [
  "Quanto vendi hoje e como isso se compara a ontem?",
  "Quais produtos estão com estoque baixo ou zerado?",
  "Quais clientes têm fiado vencido?",
  "Quais foram os produtos mais vendidos neste mês?",
  "Como está o lucro (DRE) deste mês?",
  "Quem faz aniversário hoje e quem tem cashback vencendo?",
];

export default function SuzySuggestions({ onPick }: { onPick: (text: string) => void }) {
  return (
    <>
      {SUZY_SUGGESTIONS.map((q) => (
        <button key={q} type="button" onClick={() => onPick(q)}>
          {q}
        </button>
      ))}
    </>
  );
}
