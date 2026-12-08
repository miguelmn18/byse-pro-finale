import { createSuzyController } from "../controllers/suzy.controller.js";

export default function registerSuzyRoutes(app, { pool, authMiddleware }) {
  if (!pool || !authMiddleware) {
    throw new Error("[SUZY] pool e authMiddleware são obrigatórios.");
  }

  const c = createSuzyController({ pool });

  app.get("/api/suzy/conversations", authMiddleware, c.listConversations);
  app.post("/api/suzy/conversations", authMiddleware, c.createConversation);
  app.get("/api/suzy/conversations/:id/messages", authMiddleware, c.listMessages);
  app.post("/api/suzy/chat", authMiddleware, c.chat);
  app.delete("/api/suzy/conversations/:id", authMiddleware, c.removeConversation);
}
