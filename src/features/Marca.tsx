// @ts-nocheck
// Marca da conta no menu: logo própria ou letra + nome. Só o patrão edita.
import React, { useState } from "react";
import { Pencil, X, Upload, Trash2 } from "lucide-react";
import { LogoMark } from "../components/common";
import { api } from "../utils/api";

// Reduz a imagem no navegador para caber no banco sem pesar o sistema.
const shrink = (file) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, 256 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    resolve(canvas.toDataURL("image/png"));
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Não foi possível ler essa imagem. Use PNG, JPG ou WEBP.")); };
  img.src = url;
});

function Mark({ brand, accent, size }) {
  if (brand?.logo) return <img src={brand.logo} alt="Logo" style={{ width: size, height: size, objectFit: "contain", borderRadius: 8, flexShrink: 0 }} />;
  if (brand?.letter) return <div style={{ width: size, height: size, borderRadius: 8, background: accent, color: "#fff", display: "grid", placeItems: "center", fontWeight: 900, fontSize: size * (brand.letter.length > 1 ? 0.4 : 0.55), flexShrink: 0 }}>{brand.letter.toUpperCase()}</div>;
  return <LogoMark accent={accent} size={size} />;
}

export function Marca({ brand, onSaved, canEdit, subtitle, size = 34, accent, card, border, subtext, text, fontDisplay }) {
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = () => { setError(""); setDraft({ name: brand?.name || "", letter: brand?.letter || "", logo: brand?.logo || "" }); };
  const pick = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try { setError(""); const logo = await shrink(file); setDraft((d) => ({ ...d, logo })); }
    catch (e) { setError(e.message); }
  };
  const save = async (value) => {
    setBusy(true); setError("");
    try { onSaved(await api("/brand", { method: "PUT", body: value })); setDraft(null); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };

  const input = { width: "100%", boxSizing: "border-box", padding: "10px 12px", borderRadius: 9, border: `1px solid ${border}`, background: "transparent", color: text, fontSize: 14 };
  const button = { border: `1px solid ${border}`, background: "transparent", color: text, borderRadius: 9, padding: "9px 12px", fontWeight: 700, cursor: "pointer", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 6, fontSize: 13 };

  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
      <Mark brand={brand} accent={accent} size={size} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontFamily: fontDisplay, fontSize: 16, letterSpacing: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {brand?.name ? brand.name : <>BYSE <span style={{ color: accent }}>PRO</span></>}
        </div>
        {subtitle && <div style={{ fontSize: 10.5, color: subtext, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{subtitle}</div>}
      </div>
      {canEdit && <button type="button" onClick={open} title="Personalizar logo e nome" aria-label="Personalizar logo e nome" style={{ background: "transparent", border: 0, color: subtext, cursor: "pointer", padding: 4, flexShrink: 0 }}><Pencil size={14} /></button>}
    </div>

    {draft && <div onClick={() => !busy && setDraft(null)} style={{ position: "fixed", inset: 0, zIndex: 1500, background: "#000a", display: "grid", placeItems: "center", padding: 14 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: "min(100%,380px)", maxHeight: "90dvh", overflowY: "auto", background: card, color: text, border: `1px solid ${border}`, borderRadius: 16, padding: 18, display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong style={{ fontSize: 16 }}>Sua marca no sistema</strong>
          <button onClick={() => setDraft(null)} aria-label="Fechar" style={{ background: "none", border: 0, color: text, cursor: "pointer" }}><X size={18} /></button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: 12, border: `1px dashed ${border}`, borderRadius: 12 }}>
          <Mark brand={draft} accent={accent} size={52} />
          <strong style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{draft.name || "BYSE PRO"}</strong>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label style={button}><Upload size={15} /> Enviar logo<input type="file" accept="image/png,image/jpeg,image/webp" onChange={pick} style={{ display: "none" }} /></label>
          {draft.logo && <button type="button" style={button} onClick={() => setDraft({ ...draft, logo: "" })}><Trash2 size={15} /> Tirar imagem</button>}
        </div>
        <label style={{ fontSize: 12, color: subtext, display: "grid", gap: 5 }}>Letra (usada quando não há imagem)
          <input style={input} maxLength={2} value={draft.letter} onChange={(e) => setDraft({ ...draft, letter: e.target.value })} />
        </label>
        <label style={{ fontSize: 12, color: subtext, display: "grid", gap: 5 }}>Nome da loja no menu
          <input style={input} maxLength={24} value={draft.name} placeholder="BYSE PRO" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
        </label>
        {error && <div role="alert" style={{ color: "#f87171", fontSize: 13 }}>{error}</div>}
        <button disabled={busy} onClick={() => save(draft)} style={{ ...button, background: accent, borderColor: accent, color: "#fff", padding: 12 }}>{busy ? "Salvando..." : "Salvar"}</button>
        <button disabled={busy} onClick={() => save({ name: "", letter: "", logo: "" })} style={button}>Voltar ao padrão BYSE PRO</button>
      </div>
    </div>}
  </>;
}
