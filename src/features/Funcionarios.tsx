// @ts-nocheck
// Cadastro de funcionários (somente o patrão).
import React, { useCallback, useEffect, useState } from "react";
import { Plus, Copy, KeyRound, Edit2, Power } from "lucide-react";
import { SectionTitle } from "../components/common";
import { inputStyle, money } from "../utils/helpers";
import { api } from "../utils/api";

const EMPTY = { firstName: "", lastName: "", phone: "", cpf: "", address: "", commissionPct: "5" };

const maskCpf = (v) =>
  v.replace(/\D/g, "").slice(0, 11)
    .replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d)/, "$1.$2").replace(/(\d{3})(\d{1,2})$/, "$1-$2");
const maskPhone = (v) =>
  v.replace(/\D/g, "").slice(0, 11)
    .replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{4,5})(\d{4})$/, "$1-$2");

export function Funcionarios({ active, onChanged, card, border, subtext, accent, text }) {
  const [list, setList] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [editingId, setEditingId] = useState(null);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [credentials, setCredentials] = useState(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try { setList(await api("/employees")); setError(""); }
    catch (e) { setError(e.message); }
  }, []);

  useEffect(() => { if (active) load(); }, [active, load]);

  const close = () => { setOpen(false); setEditingId(null); setForm(EMPTY); setError(""); };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true); setError("");
    try {
      const result = await api(editingId ? `/employees/${editingId}` : "/employees", {
        method: editingId ? "PUT" : "POST", body: form,
      });
      if (result.password) { setCredentials({ email: result.employee.email, password: result.password }); setCopied(false); }
      close(); await load(); onChanged?.();
    } catch (e) { setError(e.message); }
    finally { setSaving(false); }
  };

  const edit = (e) => {
    setForm({
      firstName: e.firstName, lastName: e.lastName, phone: maskPhone(e.phone), cpf: maskCpf(e.cpf),
      address: e.address, commissionPct: String(e.commissionPct),
    });
    setEditingId(e.id); setOpen(true); setError("");
    requestAnimationFrame(() => document.querySelector("#employee-form")?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  const toggleActive = async (e) => {
    if (e.active && !confirm(`Desativar o acesso de ${e.fullName}?`)) return;
    try { await api(`/employees/${e.id}`, { method: "PUT", body: { active: !e.active } }); await load(); }
    catch (err) { setError(err.message); }
  };

  const resetPassword = async (e) => {
    if (!confirm(`Gerar uma nova senha para ${e.fullName}?`)) return;
    try { setCredentials(await api(`/employees/${e.id}/reset-password`, { method: "POST" })); setCopied(false); }
    catch (err) { setError(err.message); }
  };

  const copy = () =>
    navigator.clipboard
      ?.writeText(`Acesso BYSE PRO\n${window.location.origin}\nLogin: ${credentials.email}\nSenha provisória: ${credentials.password}`)
      .then(() => setCopied(true), () => {});

  const panel = { background: card, border: `1px solid ${border}`, borderRadius: 12, padding: 14 };
  const primary = { background: accent, color: "#fff", border: "none", borderRadius: 9, padding: "10px 14px", fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: 6 };
  const ghost = { ...primary, background: "transparent", color: text, border: `1px solid ${border}`, padding: "8px 10px", fontSize: 12 };

  const field = (key, label, extra = {}, mask) => (
    <label style={{ display: "grid", gap: 4, fontSize: 12, color: subtext, ...(extra.wide ? { gridColumn: "1 / -1" } : {}) }}>
      {label}
      <input
        required
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: mask ? mask(e.target.value) : e.target.value })}
        inputMode={extra.inputMode}
        style={{ ...inputStyle(border, text), width: "100%" }}
      />
    </label>
  );

  return (
    <div style={{ color: text }}>
      <SectionTitle title="Funcionários" sub="Cadastro, acesso e comissão da equipe" subtext={subtext} />

      {!open && <button style={{ ...primary, marginBottom: 12 }} onClick={() => setOpen(true)}><Plus size={15} /> Registrar funcionário</button>}

      {credentials && (
        <div style={{ ...panel, borderColor: accent, marginBottom: 12 }}>
          <strong>Acesso gerado</strong>
          <p style={{ fontSize: 12, color: subtext, margin: "4px 0 10px" }}>
            Anote ou copie agora: a senha não será mostrada novamente. No primeiro acesso o funcionário troca a senha.
          </p>
          <div style={{ fontSize: 14, overflowWrap: "anywhere" }}>Login: <strong>{credentials.email}</strong></div>
          <div style={{ fontSize: 14 }}>Senha: <strong style={{ fontFamily: "monospace", fontSize: 16 }}>{credentials.password}</strong></div>
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button style={ghost} onClick={copy}><Copy size={13} /> {copied ? "Copiado ✓" : "Copiar"}</button>
            <button style={ghost} onClick={() => setCredentials(null)}>Fechar</button>
          </div>
        </div>
      )}

      {open && (
        <form id="employee-form" onSubmit={save} style={{ ...panel, marginBottom: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {field("firstName", "Nome")}
          {field("lastName", "Sobrenome")}
          {field("phone", "Telefone", { inputMode: "tel" }, maskPhone)}
          {field("cpf", "CPF", { inputMode: "numeric" }, maskCpf)}
          {field("address", "Endereço", { wide: true })}
          {field("commissionPct", "Comissão (%)", { inputMode: "decimal", wide: true })}
          {error && <div style={{ gridColumn: "1 / -1", color: "#f87171", fontSize: 12.5 }}>{error}</div>}
          <button type="button" style={ghost} onClick={close}>Cancelar</button>
          <button type="submit" style={{ ...primary, opacity: saving ? 0.6 : 1 }} disabled={saving}>
            {saving ? "Salvando..." : editingId ? "Salvar" : "Registrar"}
          </button>
        </form>
      )}

      {!open && error && <div style={{ color: "#f87171", fontSize: 12.5, marginBottom: 10 }}>{error}</div>}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 320px), 1fr))", gap: 10 }}>
        {list?.map((e) => (
          <div key={e.id} style={{ ...panel, opacity: e.active ? 1 : 0.6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <div style={{ minWidth: 0 }}>
                <strong>{e.fullName}</strong>
                <div style={{ fontSize: 12, color: subtext, overflowWrap: "anywhere" }}>{e.email}</div>
                <div style={{ fontSize: 12, color: subtext }}>{maskPhone(e.phone)} · CPF {maskCpf(e.cpf)}</div>
                <div style={{ fontSize: 12, color: subtext }}>{e.address}</div>
              </div>
              <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <div style={{ color: accent, fontWeight: 800 }}>{String(e.commissionPct).replace(".", ",")}%</div>
                <div style={{ fontSize: 10.5, color: subtext }}>{e.active ? "Ativo" : "Desativado"}</div>
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, margin: "10px 0" }}>
              {[["Hoje", e.today], ["No mês", e.month]].map(([label, s]) => (
                <div key={label} style={{ border: `1px solid ${border}`, borderRadius: 9, padding: 9 }}>
                  <div style={{ fontSize: 11, color: subtext }}>{label}: {s.count} venda(s)</div>
                  <div style={{ fontSize: 12 }}>{money(s.total)}</div>
                  <div style={{ fontSize: 13, fontWeight: 800, color: accent }}>comissão {money(s.commission)}</div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button style={ghost} onClick={() => edit(e)}><Edit2 size={13} /> Editar / comissão</button>
              <button style={ghost} onClick={() => resetPassword(e)}><KeyRound size={13} /> Nova senha</button>
              <button style={ghost} onClick={() => toggleActive(e)}><Power size={13} /> {e.active ? "Desativar" : "Reativar"}</button>
            </div>
          </div>
        ))}
        {list && !list.length && <div style={{ ...panel, color: subtext, textAlign: "center" }}>Nenhum funcionário registrado.</div>}
      </div>
    </div>
  );
}
