import { builtInEngineEnabled, runAgent } from "./suzy.engine.js";
import { buildSystemPrompt, buildSnapshot } from "./suzy.context.js";
import { runTool } from "./suzy.tools.js";

const externalConfigured = () =>
  Boolean(process.env.SUZY_ENGINE_URL && process.env.SUZY_ENGINE_SECRET);

export const isSuzyConfigured = () => builtInEngineEnabled() || externalConfigured();

/**
 * Gera a resposta da Suzy.
 * 1) Motor embutido (ANTHROPIC_API_KEY): agente com ferramentas que consulta o banco.
 * 2) Motor externo (SUZY_ENGINE_URL + SUZY_ENGINE_SECRET): recebe a conversa, o
 *    prompt de sistema e um retrato atual da loja em `context`.
 */
export async function generateAnswer({ pool, userId, history, signal }) {
  const ctx = { pool, userId };
  const system = await buildSystemPrompt(ctx);

  if (builtInEngineEnabled()) {
    return runAgent({ system, messages: history, ctx, signal });
  }

  const snapshot = await buildSnapshot(ctx, runTool);
  const response = await fetch(`${process.env.SUZY_ENGINE_URL.replace(/\/$/, "")}/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-suzy-secret": process.env.SUZY_ENGINE_SECRET,
    },
    body: JSON.stringify({
      system: `${system}\n\nDADOS ATUAIS DA LOJA (consulta feita agora, em JSON):\n${snapshot}`,
      context: snapshot,
      messages: history,
    }),
    signal,
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Motor externo ${response.status}: ${text.slice(0, 500)}`);
  }

  const data = await response.json();
  return {
    answer: String(data.answer || "").trim(),
    model: data.model || "external",
    toolsUsed: [],
  };
}
