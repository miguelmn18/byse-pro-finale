// @ts-nocheck
// Pedidos do catálogo aguardando o patrão. O estoque deles já está reservado.
import React, { useCallback, useEffect, useState } from "react";
import { api } from "../utils/api";

const money = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function PedidosCatalogo({ active, onChanged, card, border, subtext, accent, text }) {
  const [orders, setOrders] = useState([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    try { setOrders(await api("/catalog-orders")); }
    catch (e) { setMessage(e.message); }
  }, []);

  useEffect(() => {
    if (!active) return;
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [active, load]);

  const act = async (order, action) => {
    if (action === "cancel" && !window.confirm(`Cancelar o pedido de ${order.customerName}? Os produtos voltam para o estoque.`)) return;
    setBusy(order.id); setMessage("");
    try {
      await api(`/catalog-orders/${encodeURIComponent(order.id)}/${action}`, { method: "POST" });
      setMessage(action === "confirm" ? "Venda confirmada e incluída no histórico." : "Pedido cancelado. Estoque devolvido.");
      await load();
      await onChanged?.();
    } catch (e) { setMessage(e.message); await load(); }
    finally { setBusy(""); }
  };

  const panel = { background: card, border: `1px solid ${border}`, borderRadius: 16, padding: 14, color: text };
  const button = { flex: "1 1 130px", borderRadius: 10, padding: 10, fontWeight: 800, cursor: "pointer", border: `1px solid ${border}`, background: "transparent", color: text };

  return <div style={{ ...panel, marginBottom: 18, display: "grid", gap: 10, borderColor: orders.length ? accent : border }}>
    <div>
      <strong style={{ fontSize: 15 }}>Pedidos do catálogo ({orders.length})</strong>
      <div style={{ color: subtext, fontSize: 12, marginTop: 4 }}>O estoque já está reservado. Confirme quando a venda acontecer ou cancele para devolver. Não lance o mesmo pedido no PDV.</div>
    </div>
    {message && <div role="status" style={{ fontSize: 13, color: subtext }}>{message}</div>}
    {orders.map((o) => <div key={o.id} style={{ border: `1px solid ${border}`, borderRadius: 12, padding: 12, display: "grid", gap: 6 }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <strong>{o.customerName} <span style={{ color: subtext, fontWeight: 500, fontSize: 12 }}>#{o.id.slice(-6).toUpperCase()}</span></strong>
        <strong>{money(o.total)}</strong>
      </div>
      <div style={{ color: subtext, fontSize: 12 }}>{new Date(o.createdAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })} · {o.customerPhone} · {o.paymentMethod} · {o.deliveryType}</div>
      <div style={{ fontSize: 13 }}>{o.items.map((i) => `${i.qty}x ${i.name}${i.variationName ? ` (${i.variationName})` : ""}`).join(" · ")}</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
        <button disabled={!!busy} onClick={() => act(o, "confirm")} style={{ ...button, background: accent, borderColor: accent, color: "#fff" }}>Confirmar venda</button>
        <button disabled={!!busy} onClick={() => act(o, "cancel")} style={button}>Cancelar pedido</button>
      </div>
    </div>)}
  </div>;
}
