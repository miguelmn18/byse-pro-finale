import { round2, todayYmd, addDaysYmd } from "./helpers.js";

const ymdOf = (v) => {
  if (!v) return null;
  const s = v instanceof Date ? todayYmd(v) : String(v);
  const m = s.match(/^\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : null;
};

export const cashbackTools = [
  {
    definition: {
      name: "get_cashback_overview",
      description:
        "Situação do cashback: saldo total em aberto, quantidade de clientes com saldo, cashback perdido (vencido), maiores saldos e saldos que vencem nos próximos dias.",
      input_schema: {
        type: "object",
        properties: {
          expiring_days: {
            type: "integer",
            description: "Janela (dias) para saldos prestes a vencer. Padrão 7.",
          },
        },
      },
    },
    async run({ pool, userId }, args) {
      const days = Math.min(Math.max(Number(args.expiring_days) || 7, 1), 365);
      const r = await pool.query(
        `SELECT name, phone, cashback, cashback_lost,
                cashback_expiration_date, cashback_expiry
           FROM customers WHERE user_id = $1`,
        [userId],
      );

      const today = todayYmd();
      const limit = addDaysYmd(today, days);
      let total = 0;
      let lost = 0;
      let expiredStill = 0;
      const withBalance = [];
      const expiring = [];

      for (const c of r.rows) {
        const bal = Number(c.cashback || 0);
        lost += Number(c.cashback_lost || 0);
        if (bal <= 0) continue;
        total += bal;
        const exp = ymdOf(c.cashback_expiration_date || c.cashback_expiry);
        const row = { cliente: c.name, telefone: c.phone, saldo: round2(bal), vence_em: exp };
        withBalance.push(row);
        if (exp && exp < today) expiredStill += bal;
        else if (exp && exp <= limit) expiring.push(row);
      }

      return {
        saldo_total_em_aberto: round2(total),
        clientes_com_saldo: withBalance.length,
        cashback_perdido_acumulado: round2(lost),
        saldo_ja_vencido_ainda_nao_zerado: round2(expiredStill),
        janela_de_vencimento_dias: days,
        vencendo_em_breve: expiring.sort((a, b) => a.vence_em.localeCompare(b.vence_em)).slice(0, 30),
        maiores_saldos: withBalance.sort((a, b) => b.saldo - a.saldo).slice(0, 10),
      };
    },
  },
];
