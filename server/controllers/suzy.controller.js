import crypto from "crypto";
import {
  UUID_RE,
  conversationBelongsTo,
  createConversation,
  saveMessage,
  loadHistory,
} from "../services/suzy.memory.js";
import { generateAnswer, isSuzyConfigured } from "../services/suzy.service.js";

const MAX_MESSAGE_LENGTH = 12000;
const RATE_LIMIT = 20; // mensagens por minuto por usuário
const hits = new Map();

function rateLimited(userId) {
  const now = Date.now();
  const recent = (hits.get(userId) || []).filter((t) => now - t < 60000);
  recent.push(now);
  hits.set(userId, recent);
  return recent.length > RATE_LIMIT;
}

export function createSuzyController({ pool }) {
  return {
    async listConversations(req, res) {
      try {
        const r = await pool.query(
          `SELECT id, title, created_at, updated_at
             FROM suzy_conversations
            WHERE user_id = $1
            ORDER BY updated_at DESC
            LIMIT 50`,
          [String(req.user.id)],
        );
        return res.json({ success: true, conversations: r.rows });
      } catch (error) {
        console.error("[SUZY CONVERSATIONS]", error);
        return res.status(500).json({ error: "Não foi possível carregar as conversas." });
      }
    },

    async createConversation(req, res) {
      try {
        const id = crypto.randomUUID();
        await createConversation(pool, id, String(req.user.id), "Nova conversa");
        const r = await pool.query(
          `SELECT id, title, created_at, updated_at FROM suzy_conversations WHERE id = $1`,
          [id],
        );
        return res.status(201).json({ success: true, conversation: r.rows[0] });
      } catch (error) {
        console.error("[SUZY CREATE]", error);
        return res.status(500).json({ error: "Não foi possível criar a conversa." });
      }
    },

    async listMessages(req, res) {
      try {
        const userId = String(req.user.id);
        const conversationId = req.params.id;

        if (!(await conversationBelongsTo(pool, conversationId, userId))) {
          return res.status(404).json({ error: "Conversa não encontrada." });
        }

        const r = await pool.query(
          `SELECT id, role, content, created_at
             FROM suzy_messages
            WHERE conversation_id = $1 AND user_id = $2 AND role IN ('user','assistant')
            ORDER BY created_at ASC
            LIMIT 200`,
          [conversationId, userId],
        );
        return res.json({ success: true, messages: r.rows });
      } catch (error) {
        console.error("[SUZY MESSAGES]", error);
        return res.status(500).json({ error: "Não foi possível carregar as mensagens." });
      }
    },

    async chat(req, res) {
      const userId = String(req.user.id);
      const message = String(req.body?.message || "").trim();
      let conversationId = String(req.body?.conversationId || "");

      if (!message) return res.status(400).json({ error: "Digite uma mensagem." });
      if (message.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ error: "A mensagem ultrapassou o limite permitido." });
      }
      if (!isSuzyConfigured()) {
        return res.status(503).json({
          error:
            "A Suzy ainda não está configurada no servidor (defina ANTHROPIC_API_KEY).",
        });
      }
      if (rateLimited(userId)) {
        return res.status(429).json({
          error: "Muitas mensagens em pouco tempo. Aguarde um instante e tente novamente.",
        });
      }

      try {
        if (conversationId) {
          if (!(await conversationBelongsTo(pool, conversationId, userId))) {
            return res.status(404).json({ error: "Conversa não encontrada." });
          }
        } else {
          conversationId = crypto.randomUUID();
          await createConversation(pool, conversationId, userId, message.slice(0, 65));
        }

        await saveMessage(pool, { conversationId, userId, role: "user", content: message });
        const history = await loadHistory(pool, conversationId, userId, 20);

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 150000);

        let result;
        try {
          result = await generateAnswer({ pool, userId, history, signal: controller.signal });
        } finally {
          clearTimeout(timeout);
        }

        const answer = String(result.answer || "").trim();
        if (!answer) {
          return res.status(502).json({ error: "A Suzy não retornou uma resposta válida." });
        }

        const saved = await saveMessage(pool, {
          conversationId,
          userId,
          role: "assistant",
          content: answer,
        });

        await pool.query(
          `UPDATE suzy_conversations SET updated_at = NOW() WHERE id = $1 AND user_id = $2`,
          [conversationId, userId],
        );

        await pool
          .query(
            `INSERT INTO suzy_audit_logs (user_id, conversation_id, action, details)
             VALUES ($1, $2, 'message_sent', $3)`,
            [
              userId,
              conversationId,
              JSON.stringify({ model: result.model || "unknown", tools: result.toolsUsed || [] }),
            ],
          )
          .catch((e) => console.error("[SUZY AUDIT]", e.message));

        return res.json({ success: true, conversationId, message: saved });
      } catch (error) {
        console.error("[SUZY CHAT]", error);
        const aborted = error?.name === "AbortError";
        return res.status(aborted ? 504 : 502).json({
          error: aborted
            ? "A Suzy demorou demais para responder. Tente novamente."
            : "A Suzy não conseguiu processar sua mensagem agora.",
        });
      }
    },

    async removeConversation(req, res) {
      try {
        if (!UUID_RE.test(String(req.params.id))) {
          return res.status(404).json({ error: "Conversa não encontrada." });
        }
        const r = await pool.query(
          `DELETE FROM suzy_conversations WHERE id = $1 AND user_id = $2 RETURNING id`,
          [req.params.id, String(req.user.id)],
        );
        if (!r.rows.length) return res.status(404).json({ error: "Conversa não encontrada." });
        return res.json({ success: true });
      } catch (error) {
        console.error("[SUZY DELETE]", error);
        return res.status(500).json({ error: "Não foi possível excluir a conversa." });
      }
    },
  };
}
