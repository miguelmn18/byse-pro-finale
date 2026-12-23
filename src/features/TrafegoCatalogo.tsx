// @ts-nocheck
// Monitoramento de acessos da vitrine pública.
import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { SectionTitle } from "../components/common";
import { api } from "../utils/api";

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const formatDay = (day) => day.split("-").reverse().slice(0, 2).join("/");

function Bars({ rows, accent, border, subtext }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div style={{ display: "grid", gap: 6 }}>
      {rows.map((row) => (
        <div key={row.label} style={{ display: "grid", gridTemplateColumns: "44px 1fr 34px", gap: 8, alignItems: "center", fontSize: 12 }}>
          <span style={{ color: subtext }}>{row.label}</span>
          <div style={{ height: 9, background: border, borderRadius: 5, overflow: "hidden" }}>
            <div style={{ width: `${(row.value / max) * 100}%`, height: "100%", background: accent }} />
          </div>
          <strong style={{ textAlign: "right" }}>{row.value}</strong>
        </div>
      ))}
    </div>
  );
}

export function TrafegoCatalogo({ userId, active, card, border, subtext, accent, text }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setError("");
      setData(await api(`/catalog-analytics?days=${days}`));
    } catch (e) {
      setError(e.message);
    }
  }, [days]);

  // Atualiza ao abrir a aba e a cada 30 segundos enquanto ela estiver visível.
  useEffect(() => {
    if (!active) return;
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [active, load]);

  const panel = { background: card, border: `1px solid ${border}`, borderRadius: 12, padding: 14, minWidth: 0 };
  const chip = (selected) => ({
    border: `1px solid ${selected ? accent : border}`, background: selected ? `${accent}22` : "transparent",
    color: selected ? accent : text, borderRadius: 8, padding: "7px 11px", fontWeight: 700, fontSize: 12, cursor: "pointer",
  });
  const publicUrl = `${window.location.origin}/publicCatalog/${userId}`;
  const maxClicks = Math.max(1, ...(data?.products || []).map((p) => p.clicks));

  return (
    <div style={{ color: text }}>
      <SectionTitle title="Tráfego do Catálogo" sub="Quem acessou sua vitrine pública, quando e o que viu" subtext={subtext} />

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>
        {[[1, "Hoje"], [7, "7 dias"], [30, "30 dias"], [90, "90 dias"]].map(([value, label]) => (
          <button key={value} style={chip(days === value)} onClick={() => setDays(value)}>{label}</button>
        ))}
        <button style={chip(false)} onClick={load} title="Atualizar"><RefreshCw size={13} /></button>
        <a href={publicUrl} target="_blank" rel="noreferrer" style={{ ...chip(false), textDecoration: "none" }}>Abrir catálogo ↗</a>
      </div>

      {error && <div style={{ ...panel, color: "#f87171", marginBottom: 10 }}>{error}</div>}
      {!data && !error && <div style={{ color: subtext }}>Carregando...</div>}

      {data && (
        <div style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0,1fr))", gap: 8 }}>
            {[["Visitas", data.totals.visits, data.today.visits],
              ["Pessoas", data.totals.visitors, data.today.visitors],
              ["Cliques", data.totals.clicks, data.today.clicks]].map(([label, value, today]) => (
              <div key={label} style={{ ...panel, padding: 11 }}>
                <div style={{ fontSize: 11, color: subtext }}>{label}</div>
                <div style={{ fontSize: 24, fontWeight: 850 }}>{value}</div>
                <div style={{ fontSize: 10.5, color: subtext }}>hoje: {today}</div>
              </div>
            ))}
          </div>

          <div style={panel}>
            <strong style={{ fontSize: 13.5 }}>Acessos por produto</strong>
            <div style={{ display: "grid", gap: 9, marginTop: 10 }}>
              {data.products.map((p) => (
                <div key={p.id}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10, fontSize: 12.5 }}>
                    <span style={{ minWidth: 0 }}>{p.name}</span>
                    <span style={{ whiteSpace: "nowrap" }}>
                      <strong>{p.clicks}</strong> <span style={{ color: subtext }}>· {p.visitors} pessoa(s)</span>
                    </span>
                  </div>
                  <div style={{ height: 6, background: border, borderRadius: 3, marginTop: 4 }}>
                    <div style={{ width: `${(p.clicks / maxClicks) * 100}%`, height: "100%", background: accent, borderRadius: 3 }} />
                  </div>
                </div>
              ))}
              {!data.products.length && <span style={{ color: subtext, fontSize: 12 }}>Nenhum produto cadastrado.</span>}
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: 10 }}>
            <div style={panel}>
              <strong style={{ fontSize: 13.5, display: "block", marginBottom: 10 }}>Visitas por dia</strong>
              {data.byDay.length ? (
                <Bars rows={data.byDay.slice(0, 14).map((d) => ({ label: formatDay(d.day), value: d.visits }))} {...{ accent, border, subtext }} />
              ) : <span style={{ color: subtext, fontSize: 12 }}>Sem acessos no período.</span>}
            </div>
            <div style={panel}>
              <strong style={{ fontSize: 13.5, display: "block", marginBottom: 10 }}>Horários de acesso</strong>
              {data.byHour.length ? (
                <Bars rows={data.byHour.map((h) => ({ label: `${String(h.hour).padStart(2, "0")}h`, value: h.visits }))} {...{ accent, border, subtext }} />
              ) : <span style={{ color: subtext, fontSize: 12 }}>Sem acessos no período.</span>}
            </div>
            <div style={panel}>
              <strong style={{ fontSize: 13.5, display: "block", marginBottom: 10 }}>Dias da semana</strong>
              <Bars rows={WEEKDAYS.map((label, i) => ({ label, value: data.byWeekday.find((w) => w.weekday === i)?.visits || 0 }))} {...{ accent, border, subtext }} />
            </div>
            <div style={panel}>
              <strong style={{ fontSize: 13.5 }}>Últimos acessos</strong>
              <div style={{ maxHeight: 300, overflowY: "auto", marginTop: 6 }}>
                {data.recent.map((event, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", gap: 10, padding: "7px 0", borderBottom: `1px solid ${border}`, fontSize: 12 }}>
                    <span style={{ minWidth: 0 }}>{event.type === "visit" ? "Visitou o catálogo" : `Abriu: ${event.product || "produto removido"}`}</span>
                    <span style={{ color: subtext, whiteSpace: "nowrap" }}>
                      {new Date(event.at).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                ))}
                {!data.recent.length && <span style={{ color: subtext, fontSize: 12 }}>Nenhum acesso ainda.</span>}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
