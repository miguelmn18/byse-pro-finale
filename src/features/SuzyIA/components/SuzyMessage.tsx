import React from "react";
import type { SuzyMessage as Message } from "../services/suzyService";
export default function SuzyMessage({message}:{message:Message}) {
  const assistant=message.role==="assistant";
  return <div className={`suzy-line ${assistant?"assistant":"user"}`}>
    {assistant && <span className="suzy-mini-avatar">✦</span>}
    <div className="suzy-bubble">
      {assistant && <small>Suzy IA</small>}
      <div>{message.content}</div>
      {message.created_at && <time>{new Date(message.created_at).toLocaleTimeString("pt-BR",{hour:"2-digit",minute:"2-digit"})}</time>}
    </div>
  </div>;
}
