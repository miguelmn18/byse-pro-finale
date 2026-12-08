// Motor PRÓPRIO da Suzy: sem API externa, sem chave, sem custo.
// Reconhece a intenção da pergunta, consulta o banco pelas ferramentas
// (services/suzy.tools.js) e monta a resposta em português.
import { runTool } from "./suzy.tools.js";
import { todayYmd, norm } from "../tools/helpers.js";

// ---------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------
const MONTHS = [
  "janeiro", "fevereiro", "marco", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];
const MONTH_LABEL = [
  "janeiro", "fevereiro", "março", "abril", "maio", "junho",
  "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
];

const brl = (n) =>
  Number(n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (n) => Number(n || 0).toLocaleString("pt-BR");
const dbr = (ymd) => (ymd ? String(ymd).slice(0, 10).split("-").reverse().join("/") : "");
const pad = (n) => String(n).padStart(2, "0");
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const call = async (name, args, ctx) => {
  try {
    return JSON.parse(await runTool(name, args, ctx));
  } catch {
    return { erro: "Não foi possível consultar esses dados agora." };
  }
};

const lines = (...parts) => parts.flat().filter((x) => x !== null && x !== undefined && x !== false).join("\n");

// ---------------------------------------------------------------
// Período citado na pergunta
// ---------------------------------------------------------------
function parsePeriod(text) {
  const today = todayYmd();
  const [cy, cm] = today.split("-").map(Number);

  // datas explícitas: 05/12, 05/12/2026
  const found = [...text.matchAll(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g)];
  if (found.length) {
    const toYmd = (m) => {
      let y = m[3] ? Number(m[3]) : cy;
      if (y < 100) y += 2000;
      return `${y}-${pad(m[2])}-${pad(m[1])}`;
    };
    const dates = found.slice(0, 2).map(toYmd).sort();
    const [s, e] = [dates[0], dates[dates.length - 1]];
    return {
      args: { period: "custom", start_date: s, end_date: e },
      label: s === e ? `em ${dbr(s)}` : `de ${dbr(s)} a ${dbr(e)}`,
      kind: "custom",
    };
  }

  // nome do mês
  for (let i = 0; i < 12; i += 1) {
    if (new RegExp(`\\b${MONTHS[i]}\\b`).test(text)) {
      const month = i + 1;
      const year = month > cm ? cy - 1 : cy;
      return {
        args: {
          period: "custom",
          start_date: `${year}-${pad(month)}-01`,
          end_date: `${year}-${pad(month)}-${pad(lastDay(year, month))}`,
        },
        label: `em ${MONTH_LABEL[i]} de ${year}`,
        kind: "month",
        month,
        year,
      };
    }
  }

  const rules = [
    [/\bhoje\b/, "today", "hoje"],
    [/\bontem\b/, "yesterday", "ontem"],
    [/\b(7 dias|ultimos 7|ultima semana|semana passada)\b/, "last_7_days", "nos últimos 7 dias"],
    [/\b(30 dias|ultimos 30)\b/, "last_30_days", "nos últimos 30 dias"],
    [/\b(esta|essa|nesta|nessa)? ?semana\b/, "this_week", "nesta semana"],
    [/\b(mes passado|ultimo mes|mes anterior)\b/, "last_month", "no mês passado"],
    [/\b(ano|anual|este ano|esse ano)\b/, "this_year", "neste ano"],
    [/\b(mes|mensal|este mes|esse mes|neste mes)\b/, "this_month", "neste mês"],
  ];
  for (const [re, period, label] of rules) {
    if (re.test(text)) return { args: { period }, label, kind: period };
  }
  return null;
}

// ---------------------------------------------------------------
// Extração de termos (nome de cliente / produto)
// ---------------------------------------------------------------
const PERIOD_WORDS =
  /\b(hoje|ontem|esta semana|essa semana|nesta semana|semana|este mes|esse mes|neste mes|mes passado|este ano|esse ano|neste ano|no ano|do mes|do ano|deste mes|desse mes)\b/gi;
const STOP_TERMS = new Set([
  "", "baixo", "baixos", "geral", "zerado", "zerados", "acabando", "total", "todos", "todas",
  "loja", "sistema", "hoje", "mes", "ano", "produtos", "produto", "clientes", "cliente",
]);

function cleanTerm(raw) {
  let t = String(raw || "")
    .replace(PERIOD_WORDS, " ")
    .replace(/[?!.,;:]+/g, " ")
    .replace(/^(tem|temos|h[aá])\s+/i, "")
    .replace(/^(d[oae]s?|o|a|os|as)\s+/i, "")
    .replace(/^(unidades|itens|pecas|peças|produtos?)\s+(d[oae]s?\s+)?/i, "")
    .replace(/\s+(tem|restam|sobrou|sobraram|disponivel|disponíveis|no estoque|em estoque|agora|atualmente|por favor)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (STOP_TERMS.has(norm(t))) t = "";
  return t;
}

function termAfter(orig, re) {
  const m = String(orig || "").match(re);
  return m ? cleanTerm(m[1]) : "";
}

const productTerm = (orig) =>
  termAfter(
    orig,
    /(?:custa|custam|pre[cç]o|valor|custo|margem|estoque|quantos?|quantas?|tem|produto)\s+(?:d[oae]s?\s+|o\s+|a\s+|os\s+|as\s+|um\s+|uma\s+|em\s+)?(.+?)\s*[?!.]*$/i,
  );

const customerTerm = (orig) =>
  termAfter(orig, /(?:quanto|quantas?\s+vezes|quando)\s+(?:o|a)\s+([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' .-]*?)\s+(?:gastou|comprou|j[aá] comprou|deve)/i) ||
  termAfter(
    orig,
    /(?:cliente|clientes|ficha|hist[oó]rico|compras?|gastou|comprou|deve|devendo|fiado|cashback|saldo)\s+(?:d[oae]s?\s+|o\s+|a\s+|do\s+cliente\s+|da\s+cliente\s+)?([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' .-]*?)\s*(?:[?!.]|\s+(?:gastou|comprou|deve|est[aá]|tem|j[aá]|neste|nesse|no|na|hoje|ontem)\b|$)/i,
  );

// ---------------------------------------------------------------
// Intenções
// ---------------------------------------------------------------
const INTENTS = [
  ["thanks", (t) => /\b(obrigad[oa]|valeu|brigad[oa])\b/.test(t)],
  ["help", (t) => /\b(ajuda|ajudar|o que voce (faz|sabe|pode)|comandos|menu|funcoes|como funciona)\b/.test(t)],
  ["fiados", (t) => /\b(fiado|fiados|devendo|devedor|devedores|inadimpl\w*|a receber|contas a receber|deve)\b/.test(t)],
  ["fees", (t) => /\bmensalidades?\b/.test(t)],
  ["cashback", (t) => /\bcash ?back\b/.test(t)],
  ["birthdays", (t) => /\baniversari\w*/.test(t)],
  ["top_customers", (t) => /((melhores|principais|maiores|top) clientes|clientes? que mais (compra|gast)\w*|quem mais (compra|gasta)\w*)/.test(t)],
  ["customers_overview", (t) => /\b(quantos clientes|total de clientes|base de clientes|novos clientes|clientes novos|clientes cadastrados)\b/.test(t)],
  ["top_products", (t) => /(mais vendid\w*|top produtos|produtos? campe\w*|ranking de produtos|produtos? que mais (saem|vendem|sai|vende)|mais saiu|mais sai)/.test(t)],
  ["sellers", (t) => /\b(vendedor|vendedores|vendedora|comissao|comissoes)\b/.test(t)],
  ["finance", (t) => /\b(dre|lucro|lucros|resultado financeiro|financeiro|gastos|despesas|margem de lucro|prejuizo)\b/.test(t)],
  ["customer", (t) => (/\b(cliente|ficha|historico)\b/.test(t) && !/\bclientes\b/.test(t)) || /\b(gastou|comprou)\b/.test(t)],
  ["list_sales", (t) => /\b(ultimas|recentes|listar|lista de|mostrar) vendas\b/.test(t)],
  ["stock", (t) => /\b(estoque|acabando|zerad\w*|reposicao|repor|falta|faltando|sem estoque|unidades)\b/.test(t) || /^(ainda )?(tem|temos)\s/.test(t)],
  ["products", (t) => /\b(preco|precos|custa|custam|custo|margem|produto|produtos|quanto e o|quanto sai)\b/.test(t)],
  ["sales", (t) => /\b(vend\w*|fatur\w*|receita|ticket|caixa|quanto (entrou|ganhei|fiz|faturei)|pagamentos?|pix|cartao|dinheiro)\b/.test(t)],
];

function detectIntent(text) {
  for (const [name, test] of INTENTS) if (test(text)) return name;
  return null;
}

// ---------------------------------------------------------------
// Respostas
// ---------------------------------------------------------------
const HELP = lines(
  "Eu consulto os dados reais da sua loja. Você pode me perguntar, por exemplo:",
  "- **Vendas:** \"quanto vendi hoje?\", \"faturamento do mês passado\", \"vendas de 01/12 a 07/12\"",
  "- **Produtos:** \"produtos mais vendidos do mês\", \"preço do whey\"",
  "- **Estoque:** \"estoque baixo\", \"quanto tem de creatina?\"",
  "- **Clientes:** \"melhores clientes\", \"ficha da Maria\", \"aniversariantes de hoje\"",
  "- **Dinheiro a receber:** \"fiados vencidos\", \"mensalidades pendentes\", \"cashback vencendo\"",
  "- **Finanças:** \"lucro do mês\", \"DRE do ano\"",
  "- **Vendedores:** \"vendas por vendedor\", \"comissões do mês\"",
);

const periodArgs = (p, fallback = {}) => (p ? p.args : fallback);
const periodLabel = (p, fallback = "neste mês") => (p ? p.label : fallback);

const noData = (r) =>
  r && r.erro ? `Não consegui consultar isso agora: ${r.erro}` : null;

const HANDLERS = {
  async thanks() {
    return "Por nada! Se precisar de mais algum número da loja, é só perguntar. 😊";
  },

  async help() {
    return HELP;
  },

  // ---------------- vendas ----------------
  async sales(ctx, { period }) {
    const r = await call("get_sales_summary", periodArgs(period), ctx);
    if (noData(r)) return noData(r);
    const label = periodLabel(period);

    if (!r.vendas) {
      return `Não encontrei vendas ${label} (${dbr(r.periodo.de)}${r.periodo.de !== r.periodo.ate ? ` a ${dbr(r.periodo.ate)}` : ""}).`;
    }

    const pays = Object.entries(r.por_forma_de_pagamento || {}).sort((a, b) => b[1].total - a[1].total);
    const channels = Object.entries(r.por_canal || {}).sort((a, b) => b[1].total - a[1].total);
    const var_ = r.periodo_anterior?.variacao_percentual;
    const range = r.periodo.de === r.periodo.ate ? dbr(r.periodo.de) : `${dbr(r.periodo.de)} a ${dbr(r.periodo.ate)}`;

    const showRange = !["custom", "month"].includes(period?.kind);
    return lines(
      `**Vendas ${label}**${showRange ? ` (${range})` : ""}`,
      `- Faturamento: **${brl(r.faturamento)}**`,
      `- Vendas realizadas: **${num(r.vendas)}** · ticket médio ${brl(r.ticket_medio)}`,
      `- Itens vendidos: ${num(r.itens_vendidos)}`,
      r.descontos_concedidos > 0 && `- Descontos concedidos: ${brl(r.descontos_concedidos)}`,
      r.cashback_emitido > 0 && `- Cashback emitido: ${brl(r.cashback_emitido)}`,
      `- Lucro bruto estimado: ${brl(r.lucro_bruto_estimado)} (custo estimado ${brl(r.custo_estimado_dos_produtos)})`,
      "",
      pays.length && "**Por forma de pagamento**",
      ...pays.map(([k, v]) => `- ${k}: ${brl(v.total)} (${v.vendas})`),
      channels.length > 1 && "",
      channels.length > 1 && "**Por canal**",
      ...(channels.length > 1 ? channels.map(([k, v]) => `- ${k}: ${brl(v.total)} (${v.vendas})`) : []),
      "",
      r.periodo_anterior?.vendas > 0
        ? `Comparado ao período anterior (${brl(r.periodo_anterior.faturamento)}): ${var_ > 0 ? "alta" : var_ < 0 ? "queda" : "estável"}${var_ != null ? ` de **${Math.abs(var_).toLocaleString("pt-BR")}%**` : ""}.`
        : "Não houve vendas no período anterior para comparar.",
      r.melhor_dia && r.periodo.de !== r.periodo.ate && `Melhor dia: **${dbr(r.melhor_dia.dia)}** com ${brl(r.melhor_dia.faturamento)}.`,
    );
  },

  async list_sales(ctx, { period }) {
    const r = await call("list_sales", { ...periodArgs(period), limit: 10 }, ctx);
    if (noData(r)) return noData(r);
    if (!r.total_encontrado) return "Não encontrei vendas nesse período.";
    return lines(
      `**Últimas vendas** (${r.total_encontrado} no período, ${brl(r.faturamento_das_encontradas)})`,
      ...r.vendas.map(
        (s) =>
          `- ${new Date(s.data).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} · ${s.cliente || "Cliente Geral"} · **${brl(s.total)}** · ${s.pagamento}`,
      ),
    );
  },

  async sellers(ctx, { period }) {
    const r = await call("get_sales_summary", periodArgs(period), ctx);
    if (noData(r)) return noData(r);
    const rows = Object.entries(r.por_vendedor || {}).sort((a, b) => b[1].total - a[1].total);
    if (!rows.length) return `Não encontrei vendas ${periodLabel(period)}.`;
    return lines(
      `**Vendas por vendedor ${periodLabel(period)}**`,
      ...rows.map(
        ([name, v]) =>
          `- **${name}**: ${brl(v.total)} em ${v.vendas} venda(s)${v.comissao_estimada != null ? ` · comissão estimada ${brl(v.comissao_estimada)} (${v.comissao_pct}%)` : ""}`,
      ),
    );
  },

  async top_products(ctx, { period, text }) {
    const byRevenue = /\b(fatur\w*|receita|dinheiro|valor)\b/.test(text);
    const r = await call(
      "get_top_products",
      { ...periodArgs(period), order_by: byRevenue ? "revenue" : "quantity", limit: 10 },
      ctx,
    );
    if (noData(r)) return noData(r);
    if (!r.produtos.length) return `Não encontrei vendas ${periodLabel(period)}.`;
    return lines(
      `**Produtos mais vendidos ${periodLabel(period)}** (por ${byRevenue ? "faturamento" : "quantidade"})`,
      ...r.produtos.map((p, i) => `- ${i + 1}. **${p.produto}** — ${num(p.quantidade)} un · ${brl(p.faturamento)}`),
    );
  },

  // ---------------- estoque / produtos ----------------
  async stock(ctx, { orig }) {
    const term = productTerm(orig);
    if (term) return HANDLERS.products(ctx, { orig, term });

    const r = await call("get_stock_overview", { limit: 10 }, ctx);
    if (noData(r)) return noData(r);
    return lines(
      "**Situação do estoque**",
      `- Produtos cadastrados: ${num(r.total_de_produtos)} (${num(r.com_controle_de_estoque)} com controle de estoque)`,
      `- Sem estoque: **${num(r.sem_estoque)}** · estoque baixo (até ${r.limite_de_estoque_baixo} un): **${num(r.estoque_baixo)}**`,
      `- Valor do estoque: ${brl(r.valor_do_estoque_a_custo)} a custo · ${brl(r.valor_do_estoque_a_preco_de_venda)} a preço de venda`,
      r.lista_sem_estoque.length > 0 && "",
      r.lista_sem_estoque.length > 0 && "**Sem estoque**",
      ...r.lista_sem_estoque.map((p) => `- ${p.produto} (${p.categoria})`),
      r.lista_estoque_baixo.length > 0 && "",
      r.lista_estoque_baixo.length > 0 && "**Estoque baixo**",
      ...r.lista_estoque_baixo.map((p) => `- ${p.produto}: **${num(p.estoque)}** un`),
      r.sem_estoque + r.estoque_baixo > 0 && "",
      r.sem_estoque + r.estoque_baixo > 0 && "Vale repor esses itens antes que as vendas sejam perdidas.",
    );
  },

  async products(ctx, { orig, term: given }) {
    const term = given || productTerm(orig);
    if (!term) {
      return "Qual produto você quer consultar? Por exemplo: \"preço do whey\" ou \"estoque da creatina\".";
    }
    const r = await call("search_products", { query: term, limit: 6 }, ctx);
    if (noData(r)) return noData(r);
    if (!r.total_encontrado) return `Não encontrei nenhum produto com “${term}”.`;
    return lines(
      `**Produtos encontrados para “${term}”** (${r.total_encontrado})`,
      ...r.produtos.flatMap((p) => [
        `- **${p.nome}** (${p.categoria}) — preço ${brl(p.preco)}${p.preco_vip != null ? ` · VIP ${brl(p.preco_vip)}` : ""} · custo ${brl(p.custo)}${p.margem_bruta_percentual != null ? ` · margem ${p.margem_bruta_percentual.toLocaleString("pt-BR")}%` : ""}`,
        `- Estoque: **${typeof p.estoque_total === "number" ? `${num(p.estoque_total)} un` : p.estoque_total}**${
          Object.keys(p.estoque_por_local || {}).length > 1
            ? ` (${Object.entries(p.estoque_por_local).map(([k, v]) => `${k}: ${num(v)}`).join(", ")})`
            : ""
        }`,
      ]),
      r.total_encontrado > r.produtos.length && `Há mais ${r.total_encontrado - r.produtos.length} resultado(s); refine o nome para ver outros.`,
    );
  },

  // ---------------- clientes ----------------
  async top_customers(ctx, { period }) {
    const p = period || { args: { period: "this_month" }, label: "neste mês" };
    const r = await call("get_customers_overview", p.args, ctx);
    if (noData(r)) return noData(r);
    const rows = r.clientes_que_mais_gastaram || [];
    if (!rows.length) return `Não encontrei compras identificadas ${p.label}.`;
    return lines(
      `**Clientes que mais compraram ${p.label}**`,
      ...rows.map((c, i) => `- ${i + 1}. **${c.cliente}** — ${brl(c.total_gasto)} em ${c.compras} compra(s)`),
    );
  },

  async customers_overview(ctx) {
    const r = await call("get_customers_overview", { period: "this_month" }, ctx);
    if (noData(r)) return noData(r);
    return lines(
      "**Base de clientes**",
      `- Total: **${num(r.total_de_clientes)}**`,
      `- Novos neste mês: ${num(r.novos_no_mes)}`,
      ...Object.entries(r.por_status || {}).map(([k, v]) => `- ${k}: ${num(v)}`),
      `- Aniversariantes hoje: ${r.aniversariantes_hoje.length} · no mês: ${r.aniversariantes_do_mes.length}`,
    );
  },

  async birthdays(ctx) {
    const r = await call("get_customers_overview", { period: "this_month" }, ctx);
    if (noData(r)) return noData(r);
    return lines(
      r.aniversariantes_hoje.length
        ? lines("**Aniversariantes de hoje** 🎂", ...r.aniversariantes_hoje.map((c) => `- ${c.nome} (${c.telefone})`))
        : "Ninguém faz aniversário hoje.",
      "",
      r.aniversariantes_do_mes.length
        ? lines("**Aniversariantes do mês**", ...r.aniversariantes_do_mes.map((c) => `- Dia ${c.dia}: ${c.nome}`))
        : "Nenhum aniversariante cadastrado neste mês.",
    );
  },

  async customer(ctx, { orig }) {
    const name = customerTerm(orig);
    if (!name) return "De qual cliente você quer saber? Por exemplo: \"ficha da Maria\".";
    const r = await call("get_customer_details", { name }, ctx);
    if (noData(r)) return noData(r);
    if (r.erro) return `Não encontrei um cliente chamado “${name}”.`;
    if (r.candidatos) {
      return lines(
        `Encontrei mais de um cliente com “${name}”. Qual deles?`,
        ...r.candidatos.map((c) => `- ${c.nome} (${c.telefone})`),
      );
    }
    const c = r.cliente;
    return lines(
      `**${c.nome}** · ${c.telefone} · ${c.status}`,
      `- Compras: **${num(r.compras)}** · total gasto ${brl(r.total_gasto)} · ticket médio ${brl(r.ticket_medio)}`,
      r.ultima_compra && `- Última compra: ${new Date(r.ultima_compra).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}`,
      `- Cashback: ${brl(c.cashback)}${c.cashback_expira_em ? ` (vence em ${dbr(c.cashback_expira_em)})` : ""}`,
      r.fiado_em_aberto > 0 && `- Fiado em aberto: **${brl(r.fiado_em_aberto)}**`,
      c.valor_mensalidade > 0 && `- Mensalidade: ${brl(c.valor_mensalidade)} — ${c.mensalidade}`,
      r.ultimas_compras.length > 0 && "",
      r.ultimas_compras.length > 0 && "**Últimas compras**",
      ...r.ultimas_compras.map(
        (v) => `- ${new Date(v.data).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}: ${brl(v.total)} (${v.itens.slice(0, 3).join(", ")}${v.itens.length > 3 ? "…" : ""})`,
      ),
    );
  },

  // ---------------- a receber ----------------
  async fiados(ctx, { text, orig }) {
    const overdue = /\b(vencid\w*|atrasad\w*)\b/.test(text);
    const customer = termAfter(orig, /(?:fiados?|deve|devendo)\s+(?:d[oae]s?\s+|o\s+|a\s+)?([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ' .-]*?)\s*[?!.]*$/i);
    const nameIsWord = /^(vencid\w*|atrasad\w*|em aberto|aberto|hoje|total)$/i.test(customer);
    const r = await call(
      "get_fiados",
      { status: overdue ? "overdue" : "open", limit: 10, ...(customer && !nameIsWord ? { customer } : {}) },
      ctx,
    );
    if (noData(r)) return noData(r);
    if (!r.fiados_encontrados) {
      return overdue ? "Nenhum fiado vencido no momento. 👏" : "Não há fiados em aberto no momento.";
    }
    return lines(
      `**Fiados ${overdue ? "vencidos" : "em aberto"}** (hoje, ${dbr(r.hoje)})`,
      `- Total em aberto na loja: **${brl(r.total_em_aberto_geral)}**`,
      `- Total vencido: **${brl(r.total_vencido_geral)}**`,
      "",
      ...r.fiados.map((f) => {
        const next = f.parcelas_pendentes.map((p) => p.vencimento).filter(Boolean).sort()[0];
        return `- **${f.cliente}** — em aberto ${brl(f.em_aberto)}${f.vencido > 0 ? ` (vencido ${brl(f.vencido)})` : ""}${next ? ` · próx. vencimento ${dbr(next)}` : ""}`;
      }),
      r.fiados_encontrados > r.fiados.length && `…e mais ${r.fiados_encontrados - r.fiados.length} cliente(s).`,
    );
  },

  async fees(ctx) {
    const r = await call("get_monthly_fees", { limit: 15 }, ctx);
    if (noData(r)) return noData(r);
    if (!r.clientes_com_mensalidade) return "Nenhum cliente tem mensalidade cadastrada.";
    return lines(
      "**Mensalidades**",
      `- Pagas: ${num(r.pagas)} (${brl(r.valor_pago)})`,
      `- Pendentes: **${num(r.pendentes)}** (${brl(r.valor_pendente)})`,
      r.lista_pendentes.length > 0 && "",
      ...r.lista_pendentes.map((c) => `- ${c.cliente}: ${brl(c.valor)}`),
    );
  },

  async cashback(ctx) {
    const r = await call("get_cashback_overview", { expiring_days: 7 }, ctx);
    if (noData(r)) return noData(r);
    return lines(
      "**Cashback**",
      `- Saldo total em aberto: **${brl(r.saldo_total_em_aberto)}** em ${num(r.clientes_com_saldo)} cliente(s)`,
      `- Perdido por vencimento (acumulado): ${brl(r.cashback_perdido_acumulado)}`,
      r.saldo_ja_vencido_ainda_nao_zerado > 0 && `- Já vencido e ainda não zerado: ${brl(r.saldo_ja_vencido_ainda_nao_zerado)}`,
      r.vencendo_em_breve.length > 0 && "",
      r.vencendo_em_breve.length > 0 && `**Vencendo nos próximos ${r.janela_de_vencimento_dias} dias**`,
      ...r.vencendo_em_breve.map((c) => `- ${c.cliente}: ${brl(c.saldo)} (até ${dbr(c.vence_em)})`),
      r.maiores_saldos.length > 0 && "",
      r.maiores_saldos.length > 0 && "**Maiores saldos**",
      ...r.maiores_saldos.slice(0, 5).map((c) => `- ${c.cliente}: ${brl(c.saldo)}`),
    );
  },

  // ---------------- finanças ----------------
  async finance(ctx, { period }) {
    const [cy, cm] = todayYmd().split("-").map(Number);
    let year = cy;
    let month = cm;
    let wholeYear = false;

    if (period?.kind === "month") ({ year, month } = period);
    else if (period?.kind === "last_month") {
      month = cm === 1 ? 12 : cm - 1;
      year = cm === 1 ? cy - 1 : cy;
    } else if (period?.kind === "this_year") wholeYear = true;

    const r = await call("get_finance_summary", wholeYear ? { year } : { year, month }, ctx);
    if (noData(r)) return noData(r);

    const note =
      "Obs.: custos, impostos e gastos vêm do que foi lançado na tela DRE; o faturamento vem das vendas do PDV.";

    if (wholeYear) {
      const t = r.total_do_ano;
      return lines(
        `**DRE de ${r.ano}**`,
        `- Faturamento: **${brl(t.faturamento)}**`,
        `- Custo de produtos: ${brl(t.custo_de_produtos)} · impostos: ${brl(t.impostos)}`,
        `- Gastos fixos: ${brl(t.gastos_fixos)} · VR: ${brl(t.gastos_vr)}`,
        `- Lucro: **${brl(t.lucro)}**${t.margem_percentual != null ? ` (margem ${t.margem_percentual.toLocaleString("pt-BR")}%)` : ""}`,
        "",
        "**Mês a mês**",
        ...r.meses.map((m) => `- ${m.mes}: faturou ${brl(m.faturamento)} · lucro ${brl(m.lucro)}`),
        "",
        note,
      );
    }

    const m = r.mes;
    const noCosts = m.custo_de_produtos + m.impostos + m.gastos_fixos + m.gastos_vr === 0;
    return lines(
      `**DRE de ${m.mes}/${r.ano}**`,
      `- Faturamento: **${brl(m.faturamento)}**${m.ajuste_de_faturamento ? ` (vendas ${brl(m.faturamento_das_vendas)} + ajuste ${brl(m.ajuste_de_faturamento)})` : ""}`,
      `- Custo de produtos: ${brl(m.custo_de_produtos)}`,
      `- Impostos: ${brl(m.impostos)}`,
      `- Gastos fixos: ${brl(m.gastos_fixos)} · VR: ${brl(m.gastos_vr)}`,
      `- Lucro: **${brl(m.lucro)}**${m.margem_percentual != null ? ` (margem ${m.margem_percentual.toLocaleString("pt-BR")}%)` : ""}`,
      noCosts && "Ainda não há custos lançados neste mês, então o lucro mostrado é igual ao faturamento.",
      "",
      note,
    );
  },
};

// ---------------------------------------------------------------
// Entrada principal
// ---------------------------------------------------------------
/**
 * @param {{pool:any,userId:string,history:{role:string,content:string}[]}} p
 * `history` termina na mensagem atual do usuário.
 */
export async function answerLocal({ pool, userId, history }) {
  const ctx = { pool, userId };
  const last = history[history.length - 1];
  const orig = String(last?.content || "").trim();
  const text = norm(orig);

  let intent = detectIntent(text);
  const period = parsePeriod(text);
  let sourceOrig = orig;
  let sourceText = text;

  // Saudação simples
  if (!intent && /^(oi|ola|opa|e ai|eai|hey|bom dia|boa tarde|boa noite)\b/.test(text) && text.split(/\s+/).length <= 4) {
    return lines("Olá! Eu sou a Suzy, assistente do seu BYSE PRO. 👋", "", HELP);
  }

  // Pergunta de continuação: "e ontem?", "e no mês passado?", "e em novembro?"
  if (!intent && (period || /^e\b/.test(text))) {
    for (let i = history.length - 2; i >= 0; i -= 1) {
      if (history[i].role !== "user") continue;
      const prev = detectIntent(norm(history[i].content));
      if (prev) {
        intent = prev;
        sourceOrig = history[i].content;
        sourceText = norm(history[i].content);
        break;
      }
    }
  }

  if (!intent) {
    return lines(
      "Ainda não entendi essa pergunta. 🤔 Tente falar de vendas, estoque, clientes, fiados, cashback ou finanças.",
      "",
      HELP,
    );
  }

  try {
    return await HANDLERS[intent](ctx, { orig: sourceOrig, text: sourceText, period });
  } catch (error) {
    console.error("[SUZY LOCAL]", intent, error);
    return "Tive um problema ao consultar esses dados. Tente novamente em instantes.";
  }
}

export const detectIntentForTest = detectIntent;
