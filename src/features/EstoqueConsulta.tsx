// @ts-nocheck
// Consulta de estoque para funcionários (somente leitura, sem custos).
import React, { useState } from "react";
import { SectionTitle } from "../components/common";
import { money, inputStyle } from "../utils/helpers";

const sumStocks = (stocks) => Object.values(stocks || {}).reduce((a, b) => a + (Number(b) || 0), 0);

export function EstoqueConsulta({ products = [], stockLocations = [], card, border, subtext, accent, text }) {
  const [query, setQuery] = useState("");
  const locationName = (key) => stockLocations.find((l) => String(l.id) === String(key))?.name || key;
  const term = query.trim().toLowerCase();
  const list = products.filter((p) => !term || `${p.name} ${p.category} ${p.code} ${p.barcode}`.toLowerCase().includes(term));

  return (
    <div style={{ color: text }}>
      <SectionTitle title="Produtos em estoque" sub="Consulta de quantidades e preços" subtext={subtext} />
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar produto, categoria ou código..." style={{ ...inputStyle(border, text), width: "100%", marginBottom: 10 }} />
      <div style={{ display: "grid", gap: 8, gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))" }}>
        {list.map((p) => {
          const controlled = p.control_stock !== false;
          const variations = (p.variations || []).filter((v) => v && typeof v === "object" && Object.keys(v.stocks || {}).length);
          const total = variations.length ? variations.reduce((a, v) => a + sumStocks(v.stocks), 0) : sumStocks(p.stocks);
          return (
            <div key={p.id} style={{ background: card, border: `1px solid ${border}`, borderRadius: 12, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                <div style={{ minWidth: 0 }}>
                  <strong style={{ fontSize: 13.5 }}>{p.name}</strong>
                  <div style={{ fontSize: 11.5, color: subtext }}>{p.category || "Sem categoria"}</div>
                </div>
                <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                  <div style={{ fontWeight: 800 }}>{money(p.price)}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: controlled && total <= 0 ? "#f87171" : accent }}>
                    {controlled ? `${total} un.` : "Sem controle"}
                  </div>
                </div>
              </div>
              {controlled && (
                <div style={{ fontSize: 11.5, color: subtext, marginTop: 6 }}>
                  {variations.length
                    ? variations.map((v) => `${v.name}: ${sumStocks(v.stocks)}`).join(" · ")
                    : Object.entries(p.stocks || {}).map(([k, q]) => `${locationName(k)}: ${q}`).join(" · ")}
                </div>
              )}
            </div>
          );
        })}
        {!list.length && <div style={{ color: subtext }}>Nenhum produto encontrado.</div>}
      </div>
    </div>
  );
}
