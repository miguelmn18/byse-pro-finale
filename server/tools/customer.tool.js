import {
  PERIOD_SCHEMA,
  resolvePeriod,
  loadSales,
  round2,
  norm,
  todayYmd,
  toJson,
} from "./helpers.js";

// Extrai [mês, dia] de formatos YYYY-MM-DD, DD/MM/YYYY ou Date.
function monthDay(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return [value.getMonth() + 1, value.getDate()];
  }
  const s = String(value);
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return [Number(m[2]), Number(m[3])];
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return [Number(m[2]), Number(m[1])];
  return null;
}

const publicCustomer = (c) => ({
  id: c.id,
  nome: c.name,
  telefone: c.phone,
  status: c.status || "Ativo",
  aniversario: c.data_aniversario || null,
  cashback: Number(c.cashback || 0),
  cashback_expira_em: c.cashback_expiration_date || c.cashback_expiry || null,
  mensalidade: c.status_mensalidade || null,
  valor_mensalidade: Number(c.valor_mensalidade || 0),
});

export const customerTools = [
  {
    definition: {
      name: "get_customers_overview",
      description:
        "Visão geral da base de clientes: total, novos no mês, aniversariantes de hoje e do mês, e os clientes que mais gastaram em um período.",
      input_schema: { type: "object", properties: { ...PERIOD_SCHEMA } },
    },
    async run({ pool, userId }, args) {
      const range = resolvePeriod(args);
      const [cust, sales] = await Promise.all([
        pool.query(
          `SELECT id, name, phone, status, data_aniversario, created_at
             FROM customers WHERE user_id = $1`,
          [userId],
        ),
        loadSales(pool, userId, range),
      ]);

      const today = todayYmd();
      const [, tm, td] = today.split("-").map(Number);
      const monthPrefix = today.slice(0, 7);

      const byStatus = {};
      const birthdaysToday = [];
      const birthdaysMonth = [];
      let newThisMonth = 0;

      for (const c of cust.rows) {
        const st = c.status || "Ativo";
        byStatus[st] = (byStatus[st] || 0) + 1;
        if (c.created_at && todayYmd(new Date(c.created_at)).startsWith(monthPrefix)) {
          newThisMonth += 1;
        }
        const md = monthDay(c.data_aniversario);
        if (md && md[0] === tm) {
          const row = { nome: c.name, telefone: c.phone, dia: md[1] };
          birthdaysMonth.push(row);
          if (md[1] === td) birthdaysToday.push(row);
        }
      }

      const spend = new Map();
      for (const s of sales) {
        const key = s.customer_id || s.customer_name;
        if (!key) continue;
        const cur = spend.get(key) || { cliente: s.customer_name, compras: 0, total_gasto: 0 };
        cur.compras += 1;
        cur.total_gasto = round2(cur.total_gasto + s.total);
        spend.set(key, cur);
      }

      return {
        total_de_clientes: cust.rows.length,
        por_status: byStatus,
        novos_no_mes: newThisMonth,
        aniversariantes_hoje: birthdaysToday,
        aniversariantes_do_mes: birthdaysMonth.sort((a, b) => a.dia - b.dia).slice(0, 40),
        periodo_do_ranking: { de: range.startYmd, ate: range.endYmd },
        clientes_que_mais_gastaram: [...spend.values()]
          .filter((c) => !/cliente geral/i.test(c.cliente || ""))
          .sort((a, b) => b.total_gasto - a.total_gasto)
          .slice(0, 10),
      };
    },
  },

  {
    definition: {
      name: "search_customers",
      description: "Busca clientes por nome ou telefone.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Parte do nome ou telefone." },
          limit: { type: "integer", description: "Máximo (1-30). Padrão 10." },
        },
        required: ["query"],
      },
    },
    async run({ pool, userId }, args) {
      const q = String(args.query || "").trim();
      if (!q) return { erro: "Informe nome ou telefone para buscar." };
      const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);
      const digits = q.replace(/\D/g, "");

      const r = await pool.query(
        `SELECT * FROM customers
          WHERE user_id = $1
            AND (name ILIKE $2 OR ($3 <> '' AND phone LIKE $4))
          ORDER BY name
          LIMIT $5`,
        [userId, `%${q}%`, digits, `%${digits}%`, limit],
      );

      return { total: r.rows.length, clientes: r.rows.map(publicCustomer) };
    },
  },

  {
    definition: {
      name: "get_customer_details",
      description:
        "Ficha completa de UM cliente: dados, cashback, mensalidade, histórico de compras (total gasto, ticket médio, última compra, últimas compras) e fiados em aberto.",
      input_schema: {
        type: "object",
        properties: {
          customer_id: { type: "string", description: "ID do cliente, se conhecido." },
          name: { type: "string", description: "Nome (ou parte) do cliente." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const idArg = String(args.customer_id || "").trim();
      const nameArg = String(args.name || "").trim();
      if (!idArg && !nameArg) return { erro: "Informe customer_id ou name." };

      const r = await pool.query(
        `SELECT * FROM customers
          WHERE user_id = $1 AND (id = $2 OR ($3 <> '' AND name ILIKE $4))
          ORDER BY name LIMIT 6`,
        [userId, idArg, nameArg, `%${nameArg}%`],
      );

      if (!r.rows.length) return { erro: "Cliente não encontrado." };
      if (r.rows.length > 1 && !idArg) {
        return {
          aviso: "Vários clientes encontrados. Peça ao usuário para especificar.",
          candidatos: r.rows.map((c) => ({ id: c.id, nome: c.name, telefone: c.phone })),
        };
      }

      const c = r.rows[0];
      const all = { start: new Date("2000-01-01T00:00:00Z"), end: new Date("2100-01-01T00:00:00Z") };
      const [sales, fiados] = await Promise.all([
        loadSales(pool, userId, all, { customerId: c.id }),
        pool.query(`SELECT * FROM fiados WHERE user_id = $1 AND customer_id = $2`, [userId, c.id]),
      ]);

      const total = sales.reduce((a, s) => a + s.total, 0);
      let fiadoAberto = 0;
      for (const f of fiados.rows) {
        const inst = toJson(f.installments, []);
        if (Array.isArray(inst)) {
          for (const i of inst) if (!i?.paid) fiadoAberto += Number(i?.value || 0);
        }
      }

      return {
        cliente: publicCustomer(c),
        cadastrado_em: c.created_at || null,
        compras: sales.length,
        total_gasto: round2(total),
        ticket_medio: sales.length ? round2(total / sales.length) : 0,
        ultima_compra: sales[0] ? new Date(sales[0].date).toISOString() : null,
        ultimas_compras: sales.slice(0, 5).map((s) => ({
          data: new Date(s.date).toISOString(),
          total: round2(s.total),
          pagamento: s.payment_method,
          itens: s.items.map((i) => `${i.qty}x ${i.name}`),
        })),
        fiado_em_aberto: round2(fiadoAberto),
      };
    },
  },
];

export { norm };
