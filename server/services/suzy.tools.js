// Registro central das ferramentas (somente leitura) disponíveis para a Suzy.
import { salesTools } from "../tools/sales.tool.js";
import { stockTools } from "../tools/stock.tool.js";
import { customerTools } from "../tools/customer.tool.js";
import { cashbackTools } from "../tools/cashback.tool.js";
import { receivablesTools } from "../tools/receivables.tool.js";
import { financeTools } from "../tools/finance.tool.js";

const TOOLS = [
  ...salesTools,
  ...stockTools,
  ...customerTools,
  ...cashbackTools,
  ...receivablesTools,
  ...financeTools,
];

const byName = new Map(TOOLS.map((t) => [t.definition.name, t]));

const MAX_RESULT_CHARS = 28000;

export const toolDefinitions = () => TOOLS.map((t) => t.definition);

/**
 * Executa uma ferramenta. `ctx.userId` vem do token JWT (nunca do modelo),
 * então a IA só consegue enxergar dados da própria loja.
 */
export async function runTool(name, input, ctx) {
  const tool = byName.get(name);
  if (!tool) return { erro: `Ferramenta desconhecida: ${name}` };

  try {
    const result = await tool.run(ctx, input && typeof input === "object" ? input : {});
    let text = JSON.stringify(result);
    if (text.length > MAX_RESULT_CHARS) {
      text =
        text.slice(0, MAX_RESULT_CHARS) +
        '… [resultado truncado: peça ao usuário para refinar o período ou filtro]';
    }
    return text;
  } catch (error) {
    console.error(`[SUZY TOOL ${name}]`, error);
    return JSON.stringify({ erro: "Não foi possível consultar esses dados agora." });
  }
}
