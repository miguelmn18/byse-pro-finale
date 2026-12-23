// @ts-nocheck
// Telas de acesso: criação da conta do patrão e troca da senha provisória.
import React, { useState } from "react";
import { api, API_BASE } from "../utils/api";

const box = { boxSizing: "border-box", width: "100%", maxWidth: 380, background: "#1C1C1C", border: "1px solid #2E2E2E", borderRadius: 14, padding: 22, display: "grid", gap: 12 };
const input = { width: "100%", boxSizing: "border-box", padding: "12px", border: "1px solid #2E2E2E", borderRadius: 10, background: "transparent", color: "#F0EFE9", fontSize: 16 };

function Screen({ title, subtitle, children }) {
  return (
    <div style={{ boxSizing: "border-box", minHeight: "100dvh", background: "#0C0C0C", color: "#F0EFE9", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 18, fontFamily: "'DM Sans', sans-serif" }}>
      <h1 style={{ fontSize: 24, margin: "0 0 4px" }}>{title}</h1>
      <p style={{ color: "#8A8A82", fontSize: 13, margin: "0 0 20px", textAlign: "center" }}>{subtitle}</p>
      {children}
    </div>
  );
}

const button = (accent, busy) => ({ background: accent, color: "#fff", border: 0, borderRadius: 10, padding: 13, fontWeight: 700, cursor: "pointer", opacity: busy ? 0.6 : 1 });

export function CreateAdmin({ accent, onCreated }) {
  const [form, setForm] = useState({ name: "", email: "", password: "", setupKey: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      const response = await fetch(`${API_BASE}/api/register`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Não foi possível criar a conta.");
      onCreated(data.user, data.token);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const field = (key, placeholder, type = "text") => (
    <input required type={type} placeholder={placeholder} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} style={input} />
  );

  return (
    <Screen title="Criar administrador" subtitle="Conta do responsável pela loja. Exige a chave secreta do servidor.">
      <form onSubmit={submit} style={box}>
        {field("name", "Nome da loja")}
        {field("email", "E-mail", "email")}
        {field("password", "Senha (mínimo 6 caracteres)", "password")}
        {field("setupKey", "Chave de administrador", "password")}
        {error && <div style={{ color: "#FF5555", fontSize: 12.5 }}>{error}</div>}
        <button disabled={busy} style={button(accent, busy)}>{busy ? "Aguarde..." : "Criar conta"}</button>
        <a href="/" style={{ color: "#A5A5A0", fontSize: 12, textAlign: "center" }}>Voltar para o login</a>
      </form>
    </Screen>
  );
}

export function ChangePassword({ accent, onDone, onLogout }) {
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (password.length < 6) return setError("Use pelo menos 6 caracteres.");
    if (password !== repeat) return setError("As senhas não são iguais.");
    setBusy(true); setError("");
    try { await api("/me/password", { method: "PUT", body: { password } }); onDone(); }
    catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <Screen title="Crie sua senha" subtitle="Você entrou com a senha provisória. Escolha uma senha só sua.">
      <form onSubmit={submit} style={box}>
        <input type="password" placeholder="Nova senha" value={password} onChange={(e) => setPassword(e.target.value)} style={input} />
        <input type="password" placeholder="Repita a nova senha" value={repeat} onChange={(e) => setRepeat(e.target.value)} style={input} />
        {error && <div style={{ color: "#FF5555", fontSize: 12.5 }}>{error}</div>}
        <button disabled={busy} style={button(accent, busy)}>{busy ? "Aguarde..." : "Salvar e entrar"}</button>
        <button type="button" onClick={onLogout} style={{ background: "none", border: 0, color: "#A5A5A0", cursor: "pointer" }}>Sair</button>
      </form>
    </Screen>
  );
}
