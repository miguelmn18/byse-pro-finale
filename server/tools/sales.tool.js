import {
  PERIOD_SCHEMA,
  resolvePeriod,
  previousRange,
  loadSales,
  loadProducts,
  round2,
  norm,
  dayKey,
  toJson,
} from "./helpers.js";

const bump = (obj, key, total) => {
  const k = String(key || "Não informado");
  obj[k] = obj[k] || { vendas: 0, total: 0 };
  obj[k].vendas += 1;
  obj[k].total = round2(obj[k].total + total);
};

const sumTotal = (sales) => sales.reduce((a, s) => a + s.total, 0);

export const salesTools = [
  {
    definition: {
      name: "get_sales_summary",
      description:
        "Resumo das vendas do PDV em um período: faturamento, número de vendas, ticket médio, descontos, cashback emitido, lucro bruto estimado, divisão por forma de pagamento, canal de venda e vendedor, melhor dia e comparação com o período anterior de mesma duração.",
      input_schema: { type: "object", properties: { ...PERIOD_SCHEMA } },
    },
    async run({ pool, userId }, args) {
      const range = resolvePeriod(args);
      const [sales, previous, products, sellersRes] = await Promise.all([
        loadSales(pool, userId, range),
        loadSales(pool, userId, previousRange(range)),
        loadProducts(pool, userId),
        pool.query(
          `SELECT id, name, commission_pct FROM sellers WHERE user_id = $1`,
          [userId],
        ),
      ]);

      const costById = new Map(products.map((p) => [String(p.id), p.cost]));
      const sellers = sellersRes.rows;

      const byPayment = {};
      const byChannel = {};
      const bySeller = {};
      const byDay = {};
      let discount = 0;
      let cashback = 0;
      let cost = 0;
      let itemsCount = 0;

      for (const s of sales) {
        discount += s.discount;
        cashback += s.cashback_earned;
        bump(byPayment, s.payment_method, s.total);
        bump(byChannel, s.sales_channel, s.total);
        bump(bySeller, s.seller, s.total);
        const dk = dayKey(s.date);
        byDay[dk] = round2((byDay[dk] || 0) + s.total);

        for (const it of s.items) {
          itemsCount += it.qty;
          const unitCost =
            it.cost != null ? it.cost : costById.get(String(it.id)) || 0;
          cost += unitCost * it.qty;
        }
      }

      for (const [name, data] of Object.entries(bySeller)) {
        const found = sellers.find(
          (x) => norm(x.name) === norm(name) || String(x.id) === name,
        );
        if (found) {
          data.comissao_pct = Number(found.commission_pct || 0);
          data.comissao_estimada = round2(
            (data.total * Number(found.commission_pct || 0)) / 100,
          );
        }
      }

      const total = sumTotal(sales);
      const prevTotal = sumTotal(previous);
      const bestDay = Object.entries(byDay).sort((a, b) => b[1] - a[1])[0];

      return {
        periodo: { de: range.startYmd, ate: range.endYmd },
        vendas: sales.length,
        faturamento: round2(total),
        ticket_medio: sales.length ? round2(total / sales.length) : 0,
        itens_vendidos: itemsCount,
        descontos_concedidos: round2(discount),
        cashback_emitido: round2(cashback),
        custo_estimado_dos_produtos: round2(cost),
        lucro_bruto_estimado: round2(total - cost),
        por_forma_de_pagamento: byPayment,
        por_canal: byChannel,
        por_vendedor: bySeller,
        melhor_dia: bestDay ? { dia: bestDay[0], faturamento: bestDay[1] } : null,
        por_dia: Object.keys(byDay).length <= 62 ? byDay : undefined,
        periodo_anterior: {
          vendas: previous.length,
          faturamento: round2(prevTotal),
          variacao_percentual:
            prevTotal > 0 ? round2(((total - prevTotal) / prevTotal) * 100) : null,
        },
        observacao:
          "Custo e lucro são estimativas baseadas no custo cadastrado em cada produto.",
      };
    },
  },

  {
    definition: {
      name: "get_top_products",
      description:
        "Ranking dos produtos mais vendidos em um período, por quantidade ou por faturamento.",
      input_schema: {
        type: "object",
        properties: {
          ...PERIOD_SCHEMA,
          order_by: {
            type: "string",
            enum: ["quantity", "revenue"],
            description: "Critério do ranking. Padrão: quantity.",
          },
          limit: { type: "integer", description: "Máximo de itens (1-30). Padrão 10." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const range = resolvePeriod(args);
      const sales = await loadSales(pool, userId, range);
      const map = new Map();

      for (const s of sales) {
        for (const it of s.items) {
          const key = String(it.id ?? it.name);
          const cur = map.get(key) || { produto: it.name, quantidade: 0, faturamento: 0 };
          cur.quantidade += it.qty;
          cur.faturamento = round2(cur.faturamento + it.qty * it.price);
          map.set(key, cur);
        }
      }

      const orderBy = args.order_by === "revenue" ? "faturamento" : "quantidade";
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);

      return {
        periodo: { de: range.startYmd, ate: range.endYmd },
        ordenado_por: orderBy,
        produtos: [...map.values()].sort((a, b) => b[orderBy] - a[orderBy]).slice(0, limit),
      };
    },
  },

  {
    definition: {
      name: "list_sales",
      description:
        "Lista as vendas mais recentes de um período, podendo filtrar por nome do cliente ou vendedor.",
      input_schema: {
        type: "object",
        properties: {
          ...PERIOD_SCHEMA,
          customer: { type: "string", description: "Parte do nome do cliente." },
          seller: { type: "string", description: "Parte do nome do vendedor." },
          limit: { type: "integer", description: "Máximo de vendas (1-50). Padrão 20." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const range = resolvePeriod({ period: "last_30_days", ...args });
      let sales = await loadSales(pool, userId, range);

      if (args.customer) {
        const q = norm(args.customer);
        sales = sales.filter((s) => norm(s.customer_name).includes(q));
      }
      if (args.seller) {
        const q = norm(args.seller);
        sales = sales.filter((s) => norm(s.seller).includes(q));
      }

      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);

      return {
        periodo: { de: range.startYmd, ate: range.endYmd },
        total_encontrado: sales.length,
        faturamento_das_encontradas: round2(sumTotal(sales)),
        vendas: sales.slice(0, limit).map((s) => ({
          id: s.id,
          data: new Date(s.date).toISOString(),
          cliente: s.customer_name,
          vendedor: s.seller,
          pagamento: s.payment_method,
          canal: s.sales_channel,
          total: round2(s.total),
          desconto: round2(s.discount),
          itens: s.items.map((i) => `${i.qty}x ${i.name}${i.variation ? ` (${i.variation})` : ""}`),
        })),
      };
    },
  },
];

export { toJson };
