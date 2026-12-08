// Utilitários compartilhados pelas ferramentas (tools) da Suzy.
// Todas as consultas são SOMENTE LEITURA e sempre filtradas por user_id (loja).

const TZ = "America/Sao_Paulo";

export const toJson = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
};

export const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

export const norm = (v) =>
  String(v ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();

export const todayYmd = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

const pad = (n) => String(n).padStart(2, "0");

export const addDaysYmd = (ymd, n) => {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

const monthStartYmd = (year, month1) => {
  const dt = new Date(Date.UTC(year, month1 - 1, 1));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-01`;
};

// São Paulo não tem horário de verão desde 2019: offset fixo -03:00.
const startOfDay = (ymd) => new Date(`${ymd}T00:00:00-03:00`);

export const PERIOD_ENUM = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "this_week",
  "this_month",
  "last_month",
  "this_year",
  "custom",
];

export const PERIOD_SCHEMA = {
  period: {
    type: "string",
    enum: PERIOD_ENUM,
    description:
      "Período da consulta. Padrão: this_month. Use 'custom' com start_date e end_date.",
  },
  start_date: {
    type: "string",
    description: "Início (YYYY-MM-DD), apenas para period=custom.",
  },
  end_date: {
    type: "string",
    description: "Fim inclusive (YYYY-MM-DD), apenas para period=custom.",
  },
};

export function resolvePeriod(args = {}) {
  const today = todayYmd();
  const [y, m, d] = today.split("-").map(Number);
  const period = PERIOD_ENUM.includes(args.period) ? args.period : "this_month";
  let s;
  let e; // exclusivo

  switch (period) {
    case "today":
      s = today;
      e = addDaysYmd(today, 1);
      break;
    case "yesterday":
      s = addDaysYmd(today, -1);
      e = today;
      break;
    case "last_7_days":
      s = addDaysYmd(today, -6);
      e = addDaysYmd(today, 1);
      break;
    case "last_30_days":
      s = addDaysYmd(today, -29);
      e = addDaysYmd(today, 1);
      break;
    case "this_week": {
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      s = addDaysYmd(today, -((dow + 6) % 7));
      e = addDaysYmd(today, 1);
      break;
    }
    case "last_month":
      s = monthStartYmd(y, m - 1);
      e = monthStartYmd(y, m);
      break;
    case "this_year":
      s = `${y}-01-01`;
      e = addDaysYmd(today, 1);
      break;
    case "custom": {
      const ok = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
      if (ok(args.start_date) && ok(args.end_date)) {
        s = args.start_date;
        e = addDaysYmd(args.end_date, 1);
        if (e <= s) {
          s = monthStartYmd(y, m);
          e = monthStartYmd(y, m + 1);
        }
      } else {
        s = monthStartYmd(y, m);
        e = monthStartYmd(y, m + 1);
      }
      break;
    }
    default:
      s = monthStartYmd(y, m);
      e = monthStartYmd(y, m + 1);
  }

  return {
    period,
    start: startOfDay(s),
    end: startOfDay(e),
    startYmd: s,
    endYmd: addDaysYmd(e, -1),
  };
}

export function previousRange(range) {
  const ms = range.end.getTime() - range.start.getTime();
  return {
    start: new Date(range.start.getTime() - ms),
    end: new Date(range.start.getTime()),
  };
}

// ---------------------------------------------------------------
// Acesso a dados
// ---------------------------------------------------------------

export async function loadSales(pool, userId, { start, end }, extra = {}) {
  const params = [userId, start.toISOString(), end.toISOString()];
  let where = `user_id = $1 AND "date"::timestamptz >= $2::timestamptz AND "date"::timestamptz < $3::timestamptz`;

  if (extra.customerId) {
    params.push(String(extra.customerId));
    where += ` AND customer_id = $${params.length}`;
  }

  const r = await pool.query(
    `SELECT id, customer_id, customer_name, seller, payment_method,
            discount, subtotal, total, cashback_earned, sales_channel,
            delivery_type, items, "date"
       FROM sales
      WHERE ${where}
      ORDER BY "date" DESC
      LIMIT 20000`,
    params,
  );

  return r.rows.map((s) => ({
    ...s,
    total: Number(s.total || 0),
    subtotal: Number(s.subtotal || 0),
    discount: Number(s.discount || 0),
    cashback_earned: Number(s.cashback_earned || 0),
    items: normalizeItems(s.items),
  }));
}

export function normalizeItems(raw) {
  const arr = toJson(raw, []);
  if (!Array.isArray(arr)) return [];
  return arr.map((i) => ({
    id: i.productId ?? i.product_id ?? i.product?.id ?? i.id ?? null,
    name: i.name ?? i.productName ?? i.product?.name ?? "Produto",
    variation: i.variationName ?? i.variation ?? "",
    qty: Math.max(0, Number(i.qty ?? i.quantity ?? 1) || 0),
    price: Number(i.price ?? i.preco ?? 0) || 0,
    cost: i.cost != null ? Number(i.cost) || 0 : null,
  }));
}

export async function loadProducts(pool, userId) {
  const [prods, locs] = await Promise.all([
    pool.query(`SELECT * FROM products WHERE user_id = $1 ORDER BY name`, [userId]),
    pool.query(`SELECT id, name FROM stock_locations WHERE user_id = $1`, [userId]),
  ]);

  const locName = new Map(locs.rows.map((l) => [String(l.id), l.name]));
  const nameOf = (key) => locName.get(String(key)) || String(key);

  return prods.rows.map((p) => {
    const variations = toJson(p.variations, []);
    const baseStocks = toJson(p.stocks, {});
    const byLocation = {};
    const add = (obj) => {
      for (const [k, v] of Object.entries(obj || {})) {
        const n = nameOf(k);
        byLocation[n] = (byLocation[n] || 0) + (Number(v) || 0);
      }
    };

    const hasVariations = Array.isArray(variations) && variations.length > 0;
    if (hasVariations) variations.forEach((v) => add(toJson(v?.stocks, {})));
    else add(baseStocks);

    const total = Object.values(byLocation).reduce((a, b) => a + b, 0);

    return {
      id: p.id,
      name: p.name,
      category: p.category || "Sem categoria",
      code: p.code || null,
      barcode: p.barcode || null,
      cost: Number(p.cost || 0),
      price: Number(p.price || 0),
      imposto: Number(p.imposto || 0),
      frete: Number(p.frete || 0),
      vipPrice: p.vip_price == null ? null : Number(p.vip_price),
      controlStock: p.control_stock !== false,
      stockTotal: total,
      stockByLocation: byLocation,
      variations: hasVariations
        ? variations.map((v) => ({
            nome: v?.name ?? v?.nome ?? "Variação",
            estoque: Object.values(toJson(v?.stocks, {})).reduce(
              (a, b) => a + (Number(b) || 0),
              0,
            ),
          }))
        : [],
    };
  });
}

export const dayKey = (d) => todayYmd(new Date(d));

export const isIsoDate = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || ""));
