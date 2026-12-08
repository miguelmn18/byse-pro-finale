import { loadProducts, round2, norm } from "./helpers.js";

export const stockTools = [
  {
    definition: {
      name: "get_stock_overview",
      description:
        "Visão geral do estoque: total de produtos, produtos sem estoque, produtos com estoque baixo, valor do estoque a custo e a preço de venda, e totais por local de estoque.",
      input_schema: {
        type: "object",
        properties: {
          threshold: {
            type: "integer",
            description: "Quantidade considerada estoque baixo. Padrão 5.",
          },
          limit: {
            type: "integer",
            description: "Máximo de produtos listados em cada lista (1-50). Padrão 20.",
          },
        },
      },
    },
    async run({ pool, userId }, args) {
      const threshold = Math.max(Number(args.threshold) || 5, 1);
      const limit = Math.min(Math.max(Number(args.limit) || 20, 1), 50);
      const products = await loadProducts(pool, userId);
      const controlled = products.filter((p) => p.controlStock);

      const out = controlled.filter((p) => p.stockTotal <= 0);
      const low = controlled.filter((p) => p.stockTotal > 0 && p.stockTotal <= threshold);
      const byLocation = {};
      let costValue = 0;
      let saleValue = 0;

      for (const p of controlled) {
        const qty = Math.max(p.stockTotal, 0);
        costValue += qty * p.cost;
        saleValue += qty * p.price;
        for (const [loc, q] of Object.entries(p.stockByLocation)) {
          byLocation[loc] = (byLocation[loc] || 0) + q;
        }
      }

      const short = (p) => ({
        produto: p.name,
        categoria: p.category,
        estoque: p.stockTotal,
        por_local: p.stockByLocation,
      });

      return {
        total_de_produtos: products.length,
        com_controle_de_estoque: controlled.length,
        sem_estoque: out.length,
        estoque_baixo: low.length,
        limite_de_estoque_baixo: threshold,
        valor_do_estoque_a_custo: round2(costValue),
        valor_do_estoque_a_preco_de_venda: round2(saleValue),
        unidades_por_local: byLocation,
        lista_sem_estoque: out.slice(0, limit).map(short),
        lista_estoque_baixo: low
          .sort((a, b) => a.stockTotal - b.stockTotal)
          .slice(0, limit)
          .map(short),
      };
    },
  },

  {
    definition: {
      name: "search_products",
      description:
        "Busca produtos por nome, código, código de barras ou categoria e retorna preço, custo, margem, preço VIP e estoque por local e variação.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Texto da busca. Vazio lista os primeiros." },
          category: { type: "string", description: "Filtra por categoria (parte do nome)." },
          limit: { type: "integer", description: "Máximo de produtos (1-25). Padrão 10." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const q = norm(args.query);
      const cat = norm(args.category);
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 25);
      const products = await loadProducts(pool, userId);

      const found = products.filter((p) => {
        if (cat && !norm(p.category).includes(cat)) return false;
        if (!q) return true;
        return [p.name, p.code, p.barcode, p.category].some((v) => norm(v).includes(q));
      });

      return {
        total_encontrado: found.length,
        produtos: found.slice(0, limit).map((p) => ({
          id: p.id,
          nome: p.name,
          categoria: p.category,
          codigo: p.code,
          codigo_de_barras: p.barcode,
          preco: p.price,
          preco_vip: p.vipPrice,
          custo: p.cost,
          margem_bruta_percentual: p.price > 0 ? round2(((p.price - p.cost) / p.price) * 100) : null,
          controla_estoque: p.controlStock,
          estoque_total: p.controlStock ? p.stockTotal : "não controlado",
          estoque_por_local: p.stockByLocation,
          variacoes: p.variations,
        })),
      };
    },
  },
];
