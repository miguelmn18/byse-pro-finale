// Motor do agente: laço de "tool use" contra a API de mensagens da Anthropic.
// Variáveis de ambiente:
//   ANTHROPIC_API_KEY  (obrigatória para o motor embutido)
//   SUZY_MODEL         (opcional, padrão claude-sonnet-5-5)
import { toolDefinitions, runTool } from "./suzy.tools.js";

const API_URL = "https://api.anthropic.com/v1/messages";
const MAX_STEPS = 8;

export const builtInEngineEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

export async function runAgent({ system, messages, ctx, signal }) {
  const model = process.env.SUZY_MODEL || "claude-sonnet-5-5";
  const convo = messages.map((m) => ({ role: m.role, content: m.content }));
  const toolsUsed = [];

  for (let step = 0; step < MAX_STEPS; step += 1) {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model,
        max_tokens: 2048,
        system,
        tools: toolDefinitions(),
        messages: convo,
      }),
      signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new Error(`Anthropic API ${response.status}: ${body.slice(0, 500)}`);
    }

    const data = await response.json();
    const blocks = Array.isArray(data.content) ? data.content : [];
    const toolCalls = blocks.filter((b) => b.type === "tool_use");

    if (data.stop_reason !== "tool_use" || toolCalls.length === 0) {
      const answer = blocks
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      return { answer, model, toolsUsed };
    }

    convo.push({ role: "assistant", content: blocks });

    const results = await Promise.all(
      toolCalls.map(async (call) => {
        toolsUsed.push(call.name);
        return {
          type: "tool_result",
          tool_use_id: call.id,
          content: await runTool(call.name, call.input, ctx),
        };
      }),
    );

    convo.push({ role: "user", content: results });
  }

  return {
    answer:
      "Não consegui concluir essa consulta com os dados disponíveis. Tente reformular a pergunta ou reduzir o período.",
    model,
    toolsUsed,
  };
}
