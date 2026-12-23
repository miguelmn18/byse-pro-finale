// Identidade visual de cada conta: logo (imagem) ou letra e o nome exibido no menu.
const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export default function registerBrandRoutes(app, { pool, authMiddleware }) {
  // Patrão e funcionários veem a marca da loja; só o patrão altera (ver auth/permissions.js).
  app.get("/api/brand", authMiddleware, async (req, res) => {
    try {
      const r = await pool.query(
        "SELECT state FROM user_app_states WHERE user_id=$1 AND state_key='brand'",
        [req.user.id],
      );
      res.json(r.rows[0]?.state || {});
    } catch (error) {
      console.error("[BRAND]", error);
      res.status(500).json({ error: "Não foi possível carregar a marca." });
    }
  });

  app.put("/api/brand", authMiddleware, async (req, res) => {
    try {
      const name = String(req.body?.name || "").trim().slice(0, 24);
      const letter = Array.from(String(req.body?.letter || "").trim()).slice(0, 2).join("");
      const logo = String(req.body?.logo || "");
      if (logo && (!IMAGE.test(logo) || logo.length > 500_000)) {
        return res.status(400).json({ error: "Imagem inválida ou muito grande. Use PNG, JPG ou WEBP." });
      }
      const brand = { name, letter, logo };
      await pool.query(
        `INSERT INTO user_app_states(user_id,state_key,state,updated_at)
         VALUES($1,'brand',$2,NOW())
         ON CONFLICT(user_id,state_key) DO UPDATE SET state=EXCLUDED.state, updated_at=NOW()`,
        [req.user.id, JSON.stringify(brand)],
      );
      res.json(brand);
    } catch (error) {
      console.error("[BRAND]", error);
      res.status(500).json({ error: "Não foi possível salvar a marca." });
    }
  });
}
