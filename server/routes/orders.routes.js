// Pedidos feitos no catálogo público.
// O estoque é reservado (baixado) quando o pedido chega. O patrão depois:
//  - confirma: vira uma venda, sem baixar o estoque de novo;
//  - cancela: as quantidades voltam para os mesmos locais.
import jwt from "jsonwebtoken";

const hits = new Map();
function rateLimited(key) {
  const now = Date.now();
  if (hits.size > 5000) hits.clear();
  const recent = (hits.get(key) || []).filter((t) => now - t < 10 * 60_000);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > 10;
}

const parse = (value, fallback) => {
  if (value == null) return fallback;
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return fallback; }
};

class OrderError extends Error {}

export default function registerOrderRoutes(app, { pool, authMiddleware, normalizeStockLocation, jwtSecret }) {
  const findVariation = (variations, flavor) => {
    const target = normalizeStockLocation(flavor);
    if (!target || !Array.isArray(variations)) return -1;
    return variations.findIndex((v) => normalizeStockLocation(typeof v === "string" ? v : v?.name || "") === target);
  };

  // Devolve o mapa de saldos usado pelo produto (da variação, se ela tiver estoque próprio).
  function stockTarget(product, flavor) {
    const stocks = parse(product.stocks, {}) || {};
    const variations = parse(product.variations, []);
    const index = findVariation(variations, flavor);
    const own = index >= 0 ? variations[index]?.stocks : null;
    const useVariation = !!own && typeof own === "object" && Object.keys(own).length > 0;
    return { stocks, variations, index, useVariation, target: useVariation ? own : stocks };
  }

  async function saveStock(client, userId, productId, state) {
    if (state.useVariation) {
      state.variations[state.index] = { ...state.variations[state.index], stocks: state.target };
      await client.query("UPDATE products SET variations=$1 WHERE id=$2 AND user_id=$3",
        [JSON.stringify(state.variations), productId, userId]);
    } else {
      await client.query("UPDATE products SET stocks=$1 WHERE id=$2 AND user_id=$3",
        [JSON.stringify(state.target), productId, userId]);
    }
  }

  const lockProduct = async (client, userId, productId) =>
    (await client.query("SELECT * FROM products WHERE id=$1 AND user_id=$2 FOR UPDATE", [productId, userId])).rows[0];

  function isVipRequest(req, userId) {
    const header = req.headers.authorization || "";
    if (!header.startsWith("Bearer ")) return false;
    try {
      const payload = jwt.verify(header.slice(7).trim(), jwtSecret, { issuer: "byse-pro-catalog", algorithms: ["HS256"] });
      return String(payload?.sub) === userId && payload?.scope === "catalog-vip";
    } catch {
      return false;
    }
  }

  // Preço sempre calculado aqui, com a mesma regra da vitrine.
  function unitPrice(product, config, vip) {
    const regular = Number(product.price || 0);
    if (vip) {
      const vipPrice = Number(product.vip_price || 0);
      return vipPrice > 0 ? vipPrice : regular;
    }
    const detail = (config.weeklyOfferDetails || config.weekly_offer_details || {})[String(product.id)] || {};
    const original = Number(detail.originalPrice ?? detail.original_price ?? regular);
    const offer = Number(detail.offerPrice ?? detail.offer_price ?? detail.promotionalPrice ?? detail.promotional_price ?? detail.price ?? 0);
    return offer > 0 && offer < original ? offer : regular;
  }

  const transaction = async (work) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  };

  const fail = (res, error, fallback) => {
    if (error instanceof OrderError) return res.status(409).json({ error: error.message });
    console.error("[CATALOG ORDER]", error);
    return res.status(500).json({ error: fallback });
  };

  app.post("/api/public/catalogo/:userId/orders", async (req, res) => {
    try {
      const userId = String(req.params.userId || "").trim();
      const body = req.body || {};
      const id = String(body.orderId || "").replace(/[^\w-]/g, "").slice(0, 60);
      const name = String(body.name || "").trim().slice(0, 120);
      const phone = String(body.phone || "").replace(/\D/g, "").slice(0, 15);
      const lines = Array.isArray(body.items) ? body.items : [];
      const valid = lines.length > 0 && lines.length <= 40 && lines.every((l) =>
        l?.productId && Number.isInteger(Number(l.qty)) && Number(l.qty) > 0 && Number(l.qty) <= 50);
      if (!userId || !id || !name || phone.length < 10 || !valid) {
        return res.status(400).json({ error: "Pedido incompleto. Confira os itens e seus dados." });
      }
      const ip = String(req.headers["x-forwarded-for"] || req.ip || "").split(",")[0];
      if (rateLimited(`${userId}:${ip}`)) {
        return res.status(429).json({ error: "Muitos pedidos seguidos. Aguarde alguns minutos." });
      }
      const vip = isVipRequest(req, userId);

      const result = await transaction(async (client) => {
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext('catalog-orders'))", [userId]);
        const previous = await client.query("SELECT total FROM catalog_orders WHERE id=$1 AND user_id=$2", [id, userId]);
        if (previous.rows[0]) return { duplicate: true, total: Number(previous.rows[0].total) };

        const pending = await client.query(
          "SELECT COUNT(*)::int AS n FROM catalog_orders WHERE user_id=$1 AND customer_phone=$2 AND status='pendente'",
          [userId, phone]);
        if (pending.rows[0].n >= 5) {
          throw new OrderError("Você já tem pedidos aguardando a loja. Fale com a loja pelo WhatsApp.");
        }

        const config = parse((await client.query(
          "SELECT state FROM user_app_states WHERE user_id=$1 AND state_key='catalogo'", [userId])).rows[0]?.state, {}) || {};

        const items = [];
        const sorted = [...lines].sort((a, b) => String(a.productId).localeCompare(String(b.productId)));
        for (const line of sorted) {
          const productId = String(line.productId);
          const flavor = String(line.flavor || "").slice(0, 120);
          const qty = Number(line.qty);
          const product = await lockProduct(client, userId, productId);
          if (!product) throw new OrderError("Um dos produtos não está mais disponível. Atualize a página.");

          const item = {
            productId, name: product.name, variationName: flavor, qty,
            price: unitPrice(product, config, vip), cost: Number(product.cost || 0), allocations: [],
          };

          if (product.control_stock) {
            const state = stockTarget(product, flavor);
            const places = Object.keys(state.target).sort((a, b) => Number(state.target[b]) - Number(state.target[a]));
            const available = places.reduce((sum, key) => sum + Math.max(0, Number(state.target[key]) || 0), 0);
            if (available < qty) {
              const label = flavor ? `${product.name} (${flavor})` : product.name;
              throw new OrderError(available > 0
                ? `Só temos ${available} unidade(s) de ${label}. Ajuste a quantidade.`
                : `${label} está esgotado no momento.`);
            }
            let missing = qty;
            for (const key of places) {
              const take = Math.min(missing, Math.max(0, Number(state.target[key]) || 0));
              if (take <= 0) continue;
              state.target[key] = Number(state.target[key]) - take;
              item.allocations.push({ location: key, qty: take });
              missing -= take;
              if (!missing) break;
            }
            await saveStock(client, userId, productId, state);
          }
          items.push(item);
        }

        const total = Math.round(items.reduce((sum, i) => sum + i.price * i.qty, 0) * 100) / 100;
        await client.query(
          `INSERT INTO catalog_orders(id,user_id,customer_name,customer_phone,payment_method,delivery_type,items,total)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
          [id, userId, name, phone, String(body.paymentMethod || "").slice(0, 80),
            String(body.delivery || "").slice(0, 80), JSON.stringify(items), total]);
        return { total };
      });

      res.status(result.duplicate ? 200 : 201).json({ success: true, orderId: id, ...result });
    } catch (error) {
      fail(res, error, "Não foi possível registrar o pedido. Tente novamente.");
    }
  });

  // Daqui para baixo, apenas o patrão.
  app.get("/api/catalog-orders", authMiddleware, async (req, res) => {
    try {
      const r = await pool.query(
        "SELECT * FROM catalog_orders WHERE user_id=$1 AND status='pendente' ORDER BY created_at DESC LIMIT 200",
        [req.user.id]);
      res.json(r.rows.map((o) => ({
        id: o.id, customerName: o.customer_name, customerPhone: o.customer_phone,
        paymentMethod: o.payment_method, deliveryType: o.delivery_type,
        total: Number(o.total), createdAt: o.created_at,
        items: parse(o.items, []).map(({ name, variationName, qty, price }) => ({ name, variationName, qty, price })),
      })));
    } catch (error) {
      fail(res, error, "Não foi possível carregar os pedidos.");
    }
  });

  const pendingOrder = async (client, req) => {
    const order = (await client.query(
      "SELECT * FROM catalog_orders WHERE id=$1 AND user_id=$2 FOR UPDATE", [req.params.id, req.user.id])).rows[0];
    if (!order || order.status !== "pendente") throw new OrderError("Este pedido já foi tratado. Atualize a lista.");
    return order;
  };

  app.post("/api/catalog-orders/:id/confirm", authMiddleware, async (req, res) => {
    try {
      await transaction(async (client) => {
        const order = await pendingOrder(client, req);
        // Um item por local de estoque, para que cancelar a venda devolva tudo ao lugar certo.
        const items = parse(order.items, []).flatMap(({ allocations, ...item }) =>
          allocations?.length
            ? allocations.map((a) => ({ ...item, qty: a.qty, stockLocation: a.location }))
            : [item]);
        const customer = (await client.query(
          "SELECT id FROM customers WHERE user_id=$1 AND regexp_replace(COALESCE(phone,''),'\\D','','g')=$2 LIMIT 1",
          [req.user.id, order.customer_phone])).rows[0];
        await client.query(
          `INSERT INTO sales(id,user_id,customer_id,customer_name,customer_phone,payment_method,
             subtotal,total,gender,sales_channel,delivery_type,items,date)
           VALUES($1,$2,$3,$4,$5,$6,$7,$7,'Prefiro não informar','Catálogo online',$8,$9,$10)`,
          [`cat_${order.id}`, req.user.id, customer?.id || null, order.customer_name, order.customer_phone,
            order.payment_method, order.total, order.delivery_type, JSON.stringify(items),
            new Date(order.created_at).toISOString()]);
        await client.query("UPDATE catalog_orders SET status='confirmado' WHERE id=$1 AND user_id=$2",
          [order.id, req.user.id]);
      });
      res.json({ success: true });
    } catch (error) {
      fail(res, error, "Não foi possível confirmar o pedido.");
    }
  });

  app.post("/api/catalog-orders/:id/cancel", authMiddleware, async (req, res) => {
    try {
      await transaction(async (client) => {
        const order = await pendingOrder(client, req);
        for (const item of parse(order.items, [])) {
          if (!item.allocations?.length) continue;
          const product = await lockProduct(client, req.user.id, item.productId);
          if (!product) continue;
          const state = stockTarget(product, item.variationName);
          for (const a of item.allocations) state.target[a.location] = Number(state.target[a.location] || 0) + a.qty;
          await saveStock(client, req.user.id, item.productId, state);
        }
        await client.query("UPDATE catalog_orders SET status='cancelado' WHERE id=$1 AND user_id=$2",
          [order.id, req.user.id]);
      });
      res.json({ success: true });
    } catch (error) {
      fail(res, error, "Não foi possível cancelar o pedido.");
    }
  });
}
