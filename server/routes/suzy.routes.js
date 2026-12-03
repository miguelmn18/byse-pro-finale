
import crypto from "crypto";

const ENGINE_URL = process.env.SUZY_ENGINE_URL;
const ENGINE_SECRET = process.env.SUZY_ENGINE_SECRET;

const MAX_MESSAGE_LENGTH = 12000;

export default function registerSuzyRoutes(
  app,
  { pool, authMiddleware }
) {
  if (!pool || !authMiddleware) {
    throw new Error(
      "[SUZY] pool e authMiddleware são obrigatórios."
    );
  }

  // =====================================================
  // LISTAR CONVERSAS
  // =====================================================

  app.get(
    "/api/suzy/conversations",
    authMiddleware,
    async (req, res) => {
      try {
        const userId = String(req.user.id);

        const result = await pool.query(
          `SELECT
             id,
             title,
             created_at,
             updated_at
           FROM suzy_conversations
           WHERE user_id = $1
           ORDER BY updated_at DESC
           LIMIT 50`,
          [userId]
        );

        return res.json({
          success: true,
          conversations: result.rows
        });

      } catch (error) {
        console.error("[SUZY CONVERSATIONS]", error);

        return res.status(500).json({
          error: "Não foi possível carregar as conversas."
        });
      }
    }
  );


  // =====================================================
  // CRIAR CONVERSA
  // =====================================================

  app.post(
    "/api/suzy/conversations",
    authMiddleware,
    async (req, res) => {
      try {
        const userId = String(req.user.id);

        const id = crypto.randomUUID();

        const result = await pool.query(
          `INSERT INTO suzy_conversations (
             id,
             user_id,
             title
           )
           VALUES ($1, $2, $3)
           RETURNING id, title, created_at, updated_at`,
          [
            id,
            userId,
            "Nova conversa"
          ]
        );

        return res.status(201).json({
          success: true,
          conversation: result.rows[0]
        });

      } catch (error) {
        console.error("[SUZY CREATE]", error);

        return res.status(500).json({
          error: "Não foi possível criar a conversa."
        });
      }
    }
  );


  // =====================================================
  // CARREGAR MENSAGENS
  // =====================================================

  app.get(
    "/api/suzy/conversations/:id/messages",
    authMiddleware,
    async (req, res) => {
      try {
        const userId = String(req.user.id);
        const conversationId = req.params.id;

        const conversation = await pool.query(
          `SELECT id
           FROM suzy_conversations
           WHERE id = $1
             AND user_id = $2`,
          [conversationId, userId]
        );

        if (!conversation.rows.length) {
          return res.status(404).json({
            error: "Conversa não encontrada."
          });
        }

        const result = await pool.query(
          `SELECT
             id,
             role,
             content,
             created_at
           FROM suzy_messages
           WHERE conversation_id = $1
             AND user_id = $2
           ORDER BY created_at ASC
           LIMIT 200`,
          [conversationId, userId]
        );

        return res.json({
          success: true,
          messages: result.rows
        });

      } catch (error) {
        console.error("[SUZY MESSAGES]", error);

        return res.status(500).json({
          error: "Não foi possível carregar as mensagens."
        });
      }
    }
  );


  // =====================================================
  // ENVIAR MENSAGEM
  // =====================================================

  app.post(
    "/api/suzy/chat",
    authMiddleware,
    async (req, res) => {
      const userId = String(req.user.id);

      const message = String(
        req.body.message || ""
      ).trim();

      let conversationId = String(
        req.body.conversationId || ""
      );

      if (!message) {
        return res.status(400).json({
          error: "Digite uma mensagem."
        });
      }

      if (message.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({
          error: "A mensagem ultrapassou o limite permitido."
        });
      }

      if (!ENGINE_URL || !ENGINE_SECRET) {
        return res.status(503).json({
          error: "O serviço da Suzy ainda não está configurado."
        });
      }

      try {
        // -----------------------------------------------
        // LOCALIZAR OU CRIAR CONVERSA
        // -----------------------------------------------

        if (conversationId) {
          const exists = await pool.query(
            `SELECT id
             FROM suzy_conversations
             WHERE id = $1
               AND user_id = $2`,
            [conversationId, userId]
          );

          if (!exists.rows.length) {
            return res.status(404).json({
              error: "Conversa não encontrada."
            });
          }

        } else {
          conversationId = crypto.randomUUID();

          await pool.query(
            `INSERT INTO suzy_conversations (
               id,
               user_id,
               title
             )
             VALUES ($1, $2, $3)`,
            [
              conversationId,
              userId,
              message.slice(0, 65)
            ]
          );
        }

        // -----------------------------------------------
        // SALVAR MENSAGEM DO USUÁRIO
        // -----------------------------------------------

        await pool.query(
          `INSERT INTO suzy_messages (
             conversation_id,
             user_id,
             role,
             content
           )
           VALUES ($1, $2, 'user', $3)`,
          [
            conversationId,
            userId,
            message
          ]
        );

        // -----------------------------------------------
        // RECUPERAR CONTEXTO DA CONVERSA
        // -----------------------------------------------

        const history = await pool.query(
          `SELECT role, content
           FROM (
             SELECT role, content, created_at
             FROM suzy_messages
             WHERE conversation_id = $1
               AND user_id = $2
             ORDER BY created_at DESC
             LIMIT 20
           ) recent
           ORDER BY created_at ASC`,
          [
            conversationId,
            userId
          ]
        );

        // -----------------------------------------------
        // ENVIAR PARA O MOTOR DE IA
        // -----------------------------------------------

        const controller = new AbortController();

        const timeout = setTimeout(
          () => controller.abort(),
          190000
        );

        let engineResponse;

        try {
          engineResponse = await fetch(
            `${ENGINE_URL.replace(/\/$/, "")}/chat`,
            {
              method: "POST",

              headers: {
                "Content-Type": "application/json",
                "x-suzy-secret": ENGINE_SECRET
              },

              body: JSON.stringify({
                messages: history.rows
              }),

              signal: controller.signal
            }
          );

        } finally {
          clearTimeout(timeout);
        }

        if (!engineResponse.ok) {
          const errorText = await engineResponse.text();

          console.error(
            "[SUZY ENGINE ERROR]",
            engineResponse.status,
            errorText
          );

          return res.status(502).json({
            error: "A Suzy não conseguiu processar sua mensagem."
          });
        }

        const engineData = await engineResponse.json();

        const answer = String(
          engineData.answer || ""
        ).trim();

        if (!answer) {
          return res.status(502).json({
            error: "A Suzy não retornou uma resposta válida."
          });
        }

        // -----------------------------------------------
        // SALVAR RESPOSTA DA SUZY
        // -----------------------------------------------

        const savedMessage = await pool.query(
          `INSERT INTO suzy_messages (
             conversation_id,
             user_id,
             role,
             content
           )
           VALUES ($1, $2, 'assistant', $3)
           RETURNING id, role, content, created_at`,
          [
            conversationId,
            userId,
            answer
          ]
        );

        await pool.query(
          `UPDATE suzy_conversations
           SET updated_at = NOW()
           WHERE id = $1
             AND user_id = $2`,
          [
            conversationId,
            userId
          ]
        );

        // -----------------------------------------------
        // AUDITORIA
        // -----------------------------------------------

        await pool.query(
          `INSERT INTO suzy_audit_logs (
             user_id,
             conversation_id,
             action,
             details
           )
           VALUES ($1, $2, $3, $4)`,
          [
            userId,
            conversationId,
            "message_sent",
            JSON.stringify({
              model: engineData.model || "unknown"
            })
          ]
        );

        return res.json({
          success: true,
          conversationId,
          message: savedMessage.rows[0]
        });

      } catch (error) {
        console.error("[SUZY CHAT]", error);

        return res.status(500).json({
          error: "Ocorreu um erro ao conversar com a Suzy."
        });
      }
    }
  );


  // =====================================================
  // EXCLUIR CONVERSA
  // =====================================================

  app.delete(
    "/api/suzy/conversations/:id",
    authMiddleware,
    async (req, res) => {
      try {
        const userId = String(req.user.id);

        const result = await pool.query(
          `DELETE FROM suzy_conversations
           WHERE id = $1
             AND user_id = $2
           RETURNING id`,
          [
            req.params.id,
            userId
          ]
        );

        if (!result.rows.length) {
          return res.status(404).json({
            error: "Conversa não encontrada."
          });
        }

        return res.json({
          success: true
        });

      } catch (error) {
        console.error("[SUZY DELETE]", error);

        return res.status(500).json({
          error: "Não foi possível excluir a conversa."
        });
      }
    }
  );
}
