// @ts-nocheck
// Comparação de faturamento e produtos entre os meses escolhidos.
import React, { useState } from "react";
import { MONTH_NAMES, SUCCESS, DANGER } from "../data/constants";
import { money } from "../utils/helpers";

const PRODUCT_COLOR = "#3B82F6";

function Change({ current, previous, higherIsGood }) {
  if (!previous) return null;
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  if (Math.abs(pct) < 0.05) return <small> =</small>;
  const good = pct > 0 === higherIsGood;
  return (
    <small style={{ color: good ? SUCCESS : DANGER, fontWeight: 700 }}>
      {" "}
      {pct > 0 ? "▲" : "▼"} {Math.abs(pct).toFixed(1).replace(".", ",")}%
    </small>
  );
}

export function DreCompare({ revenueByMonth, productsByMonth, card, border, subtext, accent, text }) {
  const current = new Date().getMonth();
  const [months, setMonths] = useState(() => (current > 0 ? [current - 1, current] : [current]));

  const toggle = (index) =>
    setMonths((list) =>
      list.includes(index) ? list.filter((m) => m !== index) : [...list, index].sort((a, b) => a - b),
    );

  const max = Math.max(1, ...months.flatMap((m) => [revenueByMonth[m], productsByMonth[m]]));
  const bar = (value, color) => (
    <div style={{ height: 8, background: border, borderRadius: 4, overflow: "hidden" }}>
      <div style={{ width: `${Math.max(0, (value / max) * 100)}%`, height: "100%", background: color }} />
    </div>
  );
  const sum = (list) => months.reduce((total, m) => total + list[m], 0);

  return (
    <div style={{ background: card, border: `1px solid ${border}`, borderRadius: 12, padding: 14, marginTop: 14, color: text }}>
      <div style={{ fontWeight: 800, fontSize: 15 }}>Comparar meses</div>
      <div style={{ color: subtext, fontSize: 12, margin: "3px 0 10px" }}>
        Toque nos meses que deseja comparar. A variação é sempre em relação ao mês selecionado anterior.
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(0,1fr))", gap: 5, marginBottom: 12 }}>
        {MONTH_NAMES.map((name, index) => {
          const active = months.includes(index);
          return (
            <button
              type="button"
              key={name}
              aria-pressed={active}
              onClick={() => toggle(index)}
              style={{
                padding: "7px 0", borderRadius: 8, fontSize: 11.5, fontWeight: 700, cursor: "pointer",
                border: `1px solid ${active ? accent : border}`,
                background: active ? `${accent}22` : "transparent",
                color: active ? accent : text,
              }}
            >
              {name.slice(0, 3)}
            </button>
          );
        })}
      </div>

      {!months.length && <div style={{ color: subtext, fontSize: 13 }}>Selecione pelo menos um mês.</div>}

      {months.map((m, position) => {
        const previous = months[position - 1];
        const share = revenueByMonth[m] > 0 ? (productsByMonth[m] / revenueByMonth[m]) * 100 : null;
        return (
          <div key={m} style={{ padding: "10px 0", borderTop: `1px solid ${border}`, display: "grid", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <strong>{MONTH_NAMES[m]}</strong>
              <span style={{ color: subtext, fontSize: 11.5 }}>
                {share === null ? "sem faturamento" : `produtos = ${share.toFixed(1).replace(".", ",")}% do faturamento`}
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span>Faturamento</span>
              <span>
                <strong>{money(revenueByMonth[m])}</strong>
                {previous !== undefined && <Change current={revenueByMonth[m]} previous={revenueByMonth[previous]} higherIsGood />}
              </span>
            </div>
            {bar(revenueByMonth[m], accent)}
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
              <span>Produtos</span>
              <span>
                <strong>{money(productsByMonth[m])}</strong>
                {previous !== undefined && <Change current={productsByMonth[m]} previous={productsByMonth[previous]} higherIsGood={false} />}
              </span>
            </div>
            {bar(productsByMonth[m], PRODUCT_COLOR)}
          </div>
        );
      })}

      {months.length > 1 && (
        <div style={{ borderTop: `2px solid ${border}`, paddingTop: 10, fontSize: 13, display: "grid", gap: 4 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Faturamento somado</span><strong>{money(sum(revenueByMonth))}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span>Produtos somados</span><strong>{money(sum(productsByMonth))}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
