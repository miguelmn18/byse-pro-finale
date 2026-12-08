import { answerLocal } from "./suzy.local.js";
import { builtInEngineEnabled, runAgent } from "./suzy.engine.js";
import { buildSystemPrompt } from "./suzy.context.js";

// A Suzy funciona sempre, com motor próprio (sem API, sem custo).
export const isSuzyConfigured = () => true;

/**
 * Padrão: motor próprio (services/suzy.local.js).
 * Opcional: se SUZY_USE_LLM=true e ANTHROPIC_API_KEY existirem, usa um modelo de IA
 * externo com as mesmas ferramentas. Sem essas variáveis, nada externo é chamado.
 */
export async function generateAnswer({ pool, userId, history, signal }) {
  if (process.env.SUZY_USE_LLM === "true" && builtInEngineEnabled()) {
    const ctx = { pool, userId };
    const system = await buildSystemPrompt(ctx);
    return runAgent({ system, messages: history, ctx, signal });
  }

  const answer = await answerLocal({ pool, userId, history });
  return { answer, model: "suzy-local", toolsUsed: [] };
}
