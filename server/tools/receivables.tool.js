import { round2, todayYmd, toJson, norm } from "./helpers.js";

const dueYmd = (v) => {
  if (!v) return null;
  const s = String(v);
  const iso = s.match(/^\d{4}-\d{2}-\d{2}/);
  if (iso) return iso[0];
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
};

// "Pendente (Não Pago)" é o padrão do sistema; qualquer status sem esses termos conta como pago.
const isPendingFee = (status) =>
  !String(status || "").trim() || /pendente|n[aã]o pago|atrasad|vencid/i.test(String(status));

export const receivablesTools = [
  {
    definition: {
      name: "get_fiados",
      description:
        "Fiados (vendas a prazo / contas a receber de clientes): total em aberto, total vencido, e a lista por cliente com parcelas pendentes e datas de vencimento.",
      input_schema: {
        type: "object",
        properties: {
          status: {
            type: "string",
            enum: ["open", "overdue", "all"],
            description: "open = com parcelas em aberto (padrão), overdue = com parcelas vencidas, all = todos.",
          },
          customer: { type: "string", description: "Filtra por parte do nome do cliente." },
          limit: { type: "integer", description: "Máximo de fiados listados (1-50). Padrão 25." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const status = ["open", "overdue", "all"].includes(args.status) ? args.status : "open";
      const limit = Math.min(Math.max(Number(args.limit) || 25, 1), 50);
      const today = todayYmd();

      const r = await pool.query(
        `SELECT id, customer_name, customer_phone, origin, installments, created_at
           FROM fiados WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId],
      );

      let totalOpen = 0;
      let totalOverdue = 0;
      let rows = [];

      for (const f of r.rows) {
        const inst = toJson(f.installments, []);
        const list = Array.isArray(inst) ? inst : [];
        let open = 0;
        let overdue = 0;
        const pending = [];

        for (const i of list) {
          const value = Number(i?.value || 0);
          if (i?.paid) continue;
          const due = dueYmd(i?.dueDate);
          open += value;
          const late = due ? due < today : false;
          if (late) overdue += value;
          pending.push({ valor: round2(value), vencimento: due, vencida: late });
        }

        totalOpen += open;
        totalOverdue += overdue;

        rows.push({
          cliente: f.customer_name,
          telefone: f.customer_phone,
          origem: f.origin,
          criado_em: f.created_at,
          em_aberto: round2(open),
          vencido: round2(overdue),
          parcelas_pendentes: pending,
        });
      }

      if (args.customer) {
        const q = norm(args.customer);
        rows = rows.filter((x) => norm(x.cliente).includes(q));
      }
      if (status === "open") rows = rows.filter((x) => x.em_aberto > 0);
      if (status === "overdue") rows = rows.filter((x) => x.vencido > 0);

      rows.sort((a, b) => b.vencido - a.vencido || b.em_aberto - a.em_aberto);

      return {
        hoje: today,
        total_em_aberto_geral: round2(totalOpen),
        total_vencido_geral: round2(totalOverdue),
        fiados_encontrados: rows.length,
        fiados: rows.slice(0, limit),
      };
    },
  },

  {
    definition: {
      name: "get_monthly_fees",
      description:
        "Mensalidades dos clientes (status pago/pendente e valores): quem está com a mensalidade pendente e quanto há a receber.",
      input_schema: {
        type: "object",
        properties: {
          limit: { type: "integer", description: "Máximo de clientes listados (1-50). Padrão 30." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const limit = Math.min(Math.max(Number(args.limit) || 30, 1), 50);
      const r = await pool.query(
        `SELECT name, phone, status_mensalidade, valor_mensalidade
           FROM customers
          WHERE user_id = $1 AND COALESCE(valor_mensalidade, 0) > 0
          ORDER BY name`,
        [userId],
      );

      const pending = [];
      let paid = 0;
      let paidValue = 0;

      for (const c of r.rows) {
        const row = {
          cliente: c.name,
          telefone: c.phone,
          status: c.status_mensalidade,
          valor: round2(c.valor_mensalidade),
        };
        if (isPendingFee(c.status_mensalidade)) pending.push(row);
        else {
          paid += 1;
          paidValue += Number(c.valor_mensalidade || 0);
        }
      }

      return {
        clientes_com_mensalidade: r.rows.length,
        pagas: paid,
        valor_pago: round2(paidValue),
        pendentes: pending.length,
        valor_pendente: round2(pending.reduce((a, c) => a + c.valor, 0)),
        lista_pendentes: pending.slice(0, limit),
      };
    },
  },
];
