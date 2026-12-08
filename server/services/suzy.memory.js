// Histórico das conversas da Suzy (tabelas suzy_conversations / suzy_messages).

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function conversationBelongsTo(pool, conversationId, userId) {
  if (!UUID_RE.test(String(conversationId))) return false;
  const r = await pool.query(
    `SELECT id FROM suzy_conversations WHERE id = $1 AND user_id = $2`,
    [conversationId, userId],
  );
  return r.rows.length > 0;
}

export async function createConversation(pool, id, userId, title) {
  await pool.query(
    `INSERT INTO suzy_conversations (id, user_id, title) VALUES ($1, $2, $3)`,
    [id, userId, title],
  );
}

export async function saveMessage(pool, { conversationId, userId, role, content }) {
  const r = await pool.query(
    `INSERT INTO suzy_messages (conversation_id, user_id, role, content)
     VALUES ($1, $2, $3, $4)
     RETURNING id, role, content, created_at`,
    [conversationId, userId, role, content],
  );
  return r.rows[0];
}

/**
 * Últimas mensagens no formato aceito pelos modelos:
 * só user/assistant, alternando, começando e terminando em "user".
 */
export async function loadHistory(pool, conversationId, userId, limit = 20) {
  const r = await pool.query(
    `SELECT role, content FROM (
       SELECT role, content, created_at
         FROM suzy_messages
        WHERE conversation_id = $1 AND user_id = $2
        ORDER BY created_at DESC
        LIMIT $3
     ) recent
     ORDER BY created_at ASC`,
    [conversationId, userId, limit],
  );

  const merged = [];
  for (const m of r.rows) {
    if (m.role !== "user" && m.role !== "assistant") continue;
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else merged.push({ role: m.role, content: m.content });
  }

  while (merged.length && merged[0].role !== "user") merged.shift();
  return merged;
}
