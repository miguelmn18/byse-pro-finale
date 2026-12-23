// Tráfego do catálogo público: visitas e cliques em produtos.
// Visitantes são anônimos: guardamos apenas um código aleatório do navegador.

const LOCAL_TS = "(created_at AT TIME ZONE 'America/Sao_Paulo')";
const TODAY = "(NOW() AT TIME ZONE 'America/Sao_Paulo')::date";

const hits = new Map();
function rateLimited(key) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const recent = (hits.get(key) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > 120;
}

export default function registerAnalyticsRoutes(app, { pool, authMiddleware }) {
  // Números exibidos na própria vitrine.
  async function publicStats(userId) {
    const [totals, products] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS visits, COUNT(DISTINCT visitor_id)::int AS visitors
         FROM catalog_events WHERE user_id=$1 AND type='visit'`,
        [userId],
      ),
      pool.query(
        `SELECT product_id, COUNT(*)::int AS views FROM catalog_events
         WHERE user_id=$1 AND type='click' GROUP BY product_id`,
        [userId],
      ),
    ]);
    return {
      ...totals.rows[0],
      productViews: Object.fromEntries(products.rows.map((r) => [r.product_id, r.views])),
    };
  }

  app.post("/api/public/catalogo/:userId/events", async (req, res) => {
    try {
      const userId = String(req.params.userId || "").trim();
      const type = req.body?.type === "click" ? "click" : req.body?.type === "visit" ? "visit" : null;
      const visitorId = String(req.body?.visitorId || "").slice(0, 80);
      const productId = type === "click" ? String(req.body?.productId || "") : null;

      if (!userId || !type || !visitorId || (type === "click" && !productId)) {
        return res.status(400).json({ error: "Evento inválido." });
      }
      const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0];
      if (rateLimited(`${userId}:${ip}`)) return res.status(429).json({ error: "Muitas requisições." });

      const exists =
        type === "click"
          ? await pool.query("SELECT 1 FROM products WHERE user_id=$1 AND id=$2", [userId, productId])
          : await pool.query("SELECT 1 FROM users WHERE id=$1", [userId]);
      if (!exists.rows.length) return res.status(404).json({ error: "Não encontrado." });

      // Recarregar a página não conta de novo: 30 min para visitas, 10 s para cliques repetidos.
      const window = type === "visit" ? "30 minutes" : "10 seconds";
      await pool.query(
        `INSERT INTO catalog_events(user_id,type,product_id,visitor_id)
         SELECT $1::varchar,$2::varchar,$3::varchar,$4::varchar
         WHERE NOT EXISTS (
           SELECT 1 FROM catalog_events
           WHERE user_id=$1 AND type=$2 AND visitor_id=$4
             AND product_id IS NOT DISTINCT FROM $3::varchar
             AND created_at > NOW() - $5::interval
         )`,
        [userId, type, productId, visitorId, window],
      );
      res.set("Cache-Control", "no-store");
      res.json(await publicStats(userId));
    } catch (error) {
      console.error("[CATALOG EVENT]", error);
      res.status(500).json({ error: "Não foi possível registrar o acesso." });
    }
  });

  // Painel completo, apenas para o patrão.
  app.get("/api/catalog-analytics", authMiddleware, async (req, res) => {
    try {
      const days = Math.min(365, Math.max(1, Math.floor(Number(req.query.days) || 30)));
      const period = `user_id=$1 AND ${LOCAL_TS}::date > ${TODAY} - ${days}`;
      const run = (sql) => pool.query(sql, [req.user.id]).then((r) => r.rows);
      const counts = `COUNT(*) FILTER (WHERE type='visit')::int AS visits,
        COUNT(DISTINCT visitor_id) FILTER (WHERE type='visit')::int AS visitors,
        COUNT(*) FILTER (WHERE type='click')::int AS clicks`;

      const [totals, today, byDay, byHour, byWeekday, products, recent] = await Promise.all([
        run(`SELECT ${counts} FROM catalog_events WHERE ${period}`),
        run(`SELECT ${counts} FROM catalog_events WHERE user_id=$1 AND ${LOCAL_TS}::date = ${TODAY}`),
        run(`SELECT to_char(${LOCAL_TS},'YYYY-MM-DD') AS day, ${counts}
             FROM catalog_events WHERE ${period} GROUP BY 1 ORDER BY 1 DESC`),
        run(`SELECT EXTRACT(HOUR FROM ${LOCAL_TS})::int AS hour, COUNT(*)::int AS visits
             FROM catalog_events WHERE ${period} AND type='visit' GROUP BY 1 ORDER BY 1`),
        run(`SELECT EXTRACT(DOW FROM ${LOCAL_TS})::int AS weekday, COUNT(*)::int AS visits
             FROM catalog_events WHERE ${period} AND type='visit' GROUP BY 1 ORDER BY 1`),
        run(`SELECT p.id, p.name,
                    COUNT(e.id)::int AS clicks,
                    COUNT(DISTINCT e.visitor_id)::int AS visitors
             FROM products p
             LEFT JOIN catalog_events e
               ON e.user_id=p.user_id AND e.product_id=p.id AND e.type='click'
              AND (e.created_at AT TIME ZONE 'America/Sao_Paulo')::date > ${TODAY} - ${days}
             WHERE p.user_id=$1
             GROUP BY p.id, p.name ORDER BY clicks DESC, p.name`),
        run(`SELECT e.type, e.created_at AS at, p.name AS product
             FROM catalog_events e
             LEFT JOIN products p ON p.user_id=e.user_id AND p.id=e.product_id
             WHERE e.user_id=$1 ORDER BY e.created_at DESC LIMIT 40`),
      ]);

      res.set("Cache-Control", "no-store");
      res.json({ days, totals: totals[0], today: today[0], byDay, byHour, byWeekday, products, recent });
    } catch (error) {
      console.error("[CATALOG ANALYTICS]", error);
      res.status(500).json({ error: "Não foi possível carregar o tráfego." });
    }
  });
}
