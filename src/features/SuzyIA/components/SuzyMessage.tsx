import React from "react";
import type { SuzyMessage as Message } from "../services/suzyService";

// Renderização segura (sem dangerouslySetInnerHTML) de **negrito** e listas "- item".
function inline(text: string, keyPrefix: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? (
      <strong key={`${keyPrefix}-${i}`}>{part.slice(2, -2)}</strong>
    ) : (
      <React.Fragment key={`${keyPrefix}-${i}`}>{part}</React.Fragment>
    ),
  );
}

function renderContent(content: string) {
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];

  const flush = (key: number) => {
    if (!list.length) return;
    const items = list;
    list = [];
    blocks.push(
      <ul className="suzy-list" key={`ul-${key}`}>
        {items.map((it, i) => (
          <li key={i}>{inline(it, `li-${key}-${i}`)}</li>
        ))}
      </ul>,
    );
  };

  content.split("\n").forEach((line, idx) => {
    const bullet = line.match(/^\s*[-•*]\s+(.*)$/);
    if (bullet) {
      list.push(bullet[1]);
      return;
    }
    flush(idx);
    if (line.trim() === "") return;
    blocks.push(
      <p className="suzy-p" key={`p-${idx}`}>
        {inline(line, `p-${idx}`)}
      </p>,
    );
  });
  flush(content.length);
  return blocks;
}

export default function SuzyMessage({ message }: { message: Message }) {
  const assistant = message.role === "assistant";
  return (
    <div className={`suzy-line ${assistant ? "assistant" : "user"}`}>
      {assistant && <span className="suzy-mini-avatar">✦</span>}
      <div className="suzy-bubble">
        {assistant && <small>Suzy IA</small>}
        <div>{assistant ? renderContent(message.content) : message.content}</div>
        {message.created_at && (
          <time>
            {new Date(message.created_at).toLocaleTimeString("pt-BR", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>
        )}
      </div>
    </div>
  );
}
