const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3333")
  .replace(/\/+$/, "").replace(/\/api$/i, "") + "/api";

export type SuzyRole = "user" | "assistant";
export interface SuzyMessage {
  id: string;
  role: SuzyRole;
  content: string;
  created_at?: string;
}
export interface SuzyConversation {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
}
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("byse_token");
  if (!token) throw new Error("Sua sessão expirou. Entre novamente no BYSE PRO.");
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Erro HTTP ${response.status}`);
  return data as T;
}
export const suzyService = {
  conversations: () => request<{conversations: SuzyConversation[]}>("/suzy/conversations"),
  messages: (id: string) => request<{messages: SuzyMessage[]}>(`/suzy/conversations/${encodeURIComponent(id)}/messages`),
  send: (message: string, conversationId?: string) => request<{conversationId: string; message: SuzyMessage}>(
    "/suzy/chat", { method: "POST", body: JSON.stringify({ message, conversationId }) }
  ),
  remove: (id: string) => request<{success: boolean}>(`/suzy/conversations/${encodeURIComponent(id)}`, {method:"DELETE"})
};
