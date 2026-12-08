import { loadSales, round2, toJson, todayYmd } from "./helpers.js";

const MONTHS = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

const num = (v) => parseFloat(String(v ?? "").replace(",", ".")) || 0;

export const financeTools = [
  {
    definition: {
      name: "get_finance_summary",
      description:
        "DRE / resultado financeiro: faturamento (vendas do PDV + ajustes), custo de produtos, impostos, gastos fixos, gastos com VR, lucro e margem. Pode retornar um mês específico ou o ano todo.",
      input_schema: {
        type: "object",
        properties: {
          year: { type: "integer", description: "Ano (padrão: ano atual)." },
          month: { type: "integer", description: "Mês de 1 a 12. Omitir para o ano inteiro." },
        },
      },
    },
    async run({ pool, userId }, args) {
      const currentYear = Number(todayYmd().slice(0, 4));
      const year = Number(args.year) || currentYear;
      const month = Number(args.month) >= 1 && Number(args.month) <= 12 ? Number(args.month) : null;

      const [state, sales] = await Promise.all([
        pool.query(
          `SELECT state FROM user_app_states WHERE user_id = $1 AND state_key = 'finance'`,
          [userId],
        ),
        loadSales(pool, userId, {
          start: new Date(`${year}-01-01T00:00:00-03:00`),
          end: new Date(`${year + 1}-01-01T00:00:00-03:00`),
        }),
      ]);

      const saved = toJson(state.rows[0]?.state, {});
      const entries = Array.isArray(saved.entries) ? saved.entries : [];
      const revenue = Array(12).fill(0);
      for (const s of sales) {
        const m = Number(todayYmd(new Date(s.date)).slice(5, 7)) - 1;
        revenue[m] += s.total;
      }

      const rows = MONTHS.map((name, i) => {
        const e = entries[i] || {};
        const faturamentoVendas = revenue[i];
        const ajuste = num(e.ajusteFaturamento);
        const faturamento = faturamentoVendas + ajuste;
        const produtos = num(e.produtos);
        const imposto = num(e.imposto);
        const gastosFixos = num(e.gastosFixos);
        const gastosVR = num(e.gastosVR);
        const lucro = faturamento - produtos - imposto - gastosFixos - gastosVR;
        return {
          mes: name,
          numero: i + 1,
          faturamento_das_vendas: round2(faturamentoVendas),
          ajuste_de_faturamento: round2(ajuste),
          faturamento: round2(faturamento),
          custo_de_produtos: round2(produtos),
          impostos: round2(imposto),
          gastos_fixos: round2(gastosFixos),
          gastos_vr: round2(gastosVR),
          lucro: round2(lucro),
          margem_percentual: faturamento > 0 ? round2((lucro / faturamento) * 100) : null,
        };
      });

      const sum = (k) => round2(rows.reduce((a, r) => a + r[k], 0));
      const totals = {
        faturamento: sum("faturamento"),
        custo_de_produtos: sum("custo_de_produtos"),
        impostos: sum("impostos"),
        gastos_fixos: sum("gastos_fixos"),
        gastos_vr: sum("gastos_vr"),
        lucro: sum("lucro"),
      };
      totals.margem_percentual =
        totals.faturamento > 0 ? round2((totals.lucro / totals.faturamento) * 100) : null;

      return month
        ? { ano: year, mes: rows[month - 1] }
        : {
            ano: year,
            total_do_ano: totals,
            meses: rows.filter((r) => r.faturamento !== 0 || r.lucro !== 0 || r.custo_de_produtos !== 0),
          };
    },
  },
];
