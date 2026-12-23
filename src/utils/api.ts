// Endereço da API e chamadas autenticadas usadas pelas telas novas.
const configured = String(import.meta.env.VITE_API_URL || "").trim();
const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);

export const API_BASE = (
  configured || (isLocal ? "http://localhost:3333" : "https://superb-enjoyment-production-9659.up.railway.app")
)
  .replace(/\/+$/, "")
  .replace(/\/api$/i, "");

export async function api(path: string, options: { method?: string; body?: unknown } = {}) {
  const response = await fetch(`${API_BASE}/api${path}`, {
    method: options.method || "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("byse_token") || ""}`,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Erro ${response.status}`);
  return data;
}
