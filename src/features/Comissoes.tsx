// @ts-nocheck
// Comissões do próprio funcionário.
import React, { useCallback, useEffect, useState } from "react";
import { SectionTitle } from "../components/common";
import { money } from "../utils/helpers";
import { api } from "../utils/api";

export function Comissoes({ active, card, border, subtext, accent, text }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try { setData(await api("/commissions/me")); setError(""); }
    catch (e) { setError(e.message); }
  }, []);

  useEffect(() => {
    if (!active) return;
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [active, load]);

  const panel = { background: card, border: `1px solid ${border}`, borderRadius: 12, padding: 14 };

  return (
    <div style={{ color: text }}>
      <SectionTitle title="Minhas comissões" sub="Suas vendas e quanto você vai ganhar" subtext={subtext} />
      {error && <div style={{ color: "#f87171", fontSize: 13 }}>{error}</div>}
      {data && (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ ...panel, borderColor: accent }}>
            <div style={{ fontSize: 12, color: subtext }}>Comissão de hoje</div>
            <div style={{ fontSize: 34, fontWeight: 850, color: accent }}>{money(data.today.commission)}</div>
            <div style={{ fontSize: 13 }}>{data.today.count} venda(s) · {money(data.today.total)} vendidos</div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <div style={panel}>
              <div style={{ fontSize: 11.5, color: subtext }}>Sua porcentagem atual</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{String(data.commissionPct).replace(".", ",")}%</div>
            </div>
            <div style={panel}>
              <div style={{ fontSize: 11.5, color: subtext }}>Comissão no mês</div>
              <div style={{ fontSize: 22, fontWeight: 800 }}>{money(data.month.commission)}</div>
              <div style={{ fontSize: 11, color: subtext }}>{data.month.count} venda(s)</div>
            </div>
          </div>
          <div style={panel}>
            <strong style={{ fontSize: 13.5 }}>Últimos 31 dias</strong>
            {data.days.map((d) => (
              <div key={d.day} style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 12, padding: "9px 0", borderBottom: `1px solid ${border}`, fontSize: 12.5 }}>
                <span>{d.day.split("-").reverse().join("/")} · {d.count} venda(s)</span>
                <span style={{ color: subtext }}>{money(d.total)}</span>
                <strong style={{ color: accent }}>{money(d.commission)}</strong>
              </div>
            ))}
            {!data.days.length && <div style={{ color: subtext, fontSize: 12.5, marginTop: 8 }}>Nenhuma venda registrada ainda.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
