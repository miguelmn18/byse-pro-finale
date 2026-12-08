import React, { useEffect, useState } from "react";
import { Bot, Sparkles, X } from "lucide-react";
import SuzyChatWindow from "./SuzyChatWindow";
import "../utils/pwaGuard"; // some com o botão flutuante "Instalar aplicativo"
import "../styles/suzy.css";

const hasToken = () => {
  try {
    return Boolean(localStorage.getItem("byse_token"));
  } catch {
    return false;
  }
};

export default function SuzyFloatingButton() {
  const [open, setOpen] = useState(false);
  const [authenticated, setAuthenticated] = useState(hasToken);

  useEffect(() => {
    const check = () => setAuthenticated(hasToken());
    check();
    window.addEventListener("storage", check);
    window.addEventListener("byse-auth-changed", check);
    window.addEventListener("focus", check);
    // O evento "storage" não dispara na própria aba; o login/logout feito nela
    // precisa ser percebido mesmo sem o app emitir "byse-auth-changed".
    const timer = window.setInterval(check, 1500);
    return () => {
      window.removeEventListener("storage", check);
      window.removeEventListener("byse-auth-changed", check);
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!authenticated) setOpen(false);
  }, [authenticated]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!authenticated) return null;

  return (
    <>
      {open ? (
        <>
          <SuzyChatWindow onClose={() => setOpen(false)} />
          <button
            className="suzy-close-mobile"
            onClick={() => setOpen(false)}
            aria-label="Fechar Suzy"
          >
            <X />
          </button>
        </>
      ) : (
        <button className="suzy-fab" onClick={() => setOpen(true)} aria-label="Abrir Suzy IA">
          <Sparkles size={15} />
          <Bot size={25} />
          <span>Suzy IA</span>
        </button>
      )}
    </>
  );
}
