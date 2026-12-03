import cron from "node-cron";
import crypto from "node:crypto";

const GRAPH_VERSION = process.env.META_GRAPH_API_VERSION || "v27.0";
const GRAPH_BASE = `https://graph.facebook.com/${GRAPH_VERSION}`;

function encryptToken(token) {
  const key = Buffer.from(process.env.META_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("META_TOKEN_ENCRYPTION_KEY deve ser base64 de 32 bytes.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(x => x.toString("base64")).join(".");
}
function decryptToken(value) {
  const key = Buffer.from(process.env.META_TOKEN_ENCRYPTION_KEY || "", "base64");
  if (key.length !== 32) throw new Error("Chave de criptografia Meta inválida.");
  const [iv, tag, data] = String(value).split(".").map(x => Buffer.from(x, "base64"));
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
async function graph(path, token, options = {}) {
  const response = await fetch(`${GRAPH_BASE}/${path.replace(/^\//, "")}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data?.error?.message || `Meta Graph API retornou HTTP ${response.status}`);
    error.status = response.status;
    error.meta = data?.error;
    throw error;
  }
  return data;
}
async function getConnection(pool, userId) {
  const result = await pool.query(
    `SELECT phone_number_id, waba_id, access_token_enc, display_phone_number,
            verified_name, status
       FROM whatsapp_meta_connections
      WHERE user_id=$1`,
    [userId]
  );
  return result.rows[0] || null;
}
async function sendText(pool, userId, to, text) {
  const conn = await getConnection(pool, userId);
  if (!conn || conn.status !== "connected") throw new Error("WhatsApp Oficial desta loja não está conectado.");
  const token = decryptToken(conn.access_token_enc);
  return graph(`${conn.phone_number_id}/messages`, token, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: String(to).replace(/\D/g, ""),
      type: "text",
      text: { preview_url: false, body: String(text).slice(0, 4096) }
    })
  });
}
async function sendTemplate(pool, userId, to, templateName, language, variables = []) {
  const conn = await getConnection(pool, userId);
  if (!conn || conn.status !== "connected") throw new Error("WhatsApp Oficial desta loja não está conectado.");
  const token = decryptToken(conn.access_token_enc);
  const parameters = variables.map(value => ({ type: "text", text: String(value ?? "").slice(0, 1024) }));
  const template = {
    name: String(templateName),
    language: { code: String(language || "pt_BR") }
  };
  if (parameters.length) template.components = [{ type: "body", parameters }];
  return graph(`${conn.phone_number_id}/messages`, token, {
    method: "POST",
    body: JSON.stringify({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: String(to).replace(/\D/g, ""),
      type: "template",
      template
    })
  });
}

export default function registerMetaWhatsAppRoutes(app, { pool, authMiddleware }) {
  // Meta Embedded Signup: app_id/config_id são públicos; tokens nunca vão ao browser.
  app.get("/api/whatsapp/meta/config", authMiddleware, (_req, res) => {
    res.json({
      appId: process.env.META_APP_ID || "",
      configId: process.env.META_EMBEDDED_SIGNUP_CONFIG_ID || "",
      graphVersion: GRAPH_VERSION,
      configured: Boolean(process.env.META_APP_ID && process.env.META_EMBEDDED_SIGNUP_CONFIG_ID)
    });
  });

  app.get("/api/whatsapp/status", authMiddleware, async (req, res) => {
    try {
      const conn = await getConnection(pool, req.user.id);
      res.json({
        status: conn?.status || "not_connected",
        provider: "meta",
        phone: conn?.display_phone_number || null,
        verifiedName: conn?.verified_name || null,
        phoneNumberId: conn?.phone_number_id || null
      });
    } catch (error) {
      console.error("[META WA STATUS]", error);
      res.status(500).json({ error: "Não foi possível consultar a conexão Meta." });
    }
  });

  // Troca o code temporário recebido pelo Embedded Signup por token no servidor.
  app.post("/api/whatsapp/meta/connect", authMiddleware, async (req, res) => {
    try {
      const code = String(req.body?.code || "").trim();
      const wabaId = String(req.body?.wabaId || "").trim();
      const phoneNumberId = String(req.body?.phoneNumberId || "").trim();
      if (!code || !wabaId || !phoneNumberId) {
        return res.status(400).json({ error: "O fluxo Meta não retornou code, WABA ID e Phone Number ID." });
      }
      const appId = process.env.META_APP_ID;
      const appSecret = process.env.META_APP_SECRET;
      if (!appId || !appSecret) return res.status(503).json({ error: "Credenciais do aplicativo Meta não configuradas." });

      const exchangeUrl = new URL(`${GRAPH_BASE}/oauth/access_token`);
      exchangeUrl.searchParams.set("client_id", appId);
      exchangeUrl.searchParams.set("client_secret", appSecret);
      exchangeUrl.searchParams.set("code", code);
      const exchange = await fetch(exchangeUrl);
      const tokenData = await exchange.json();
      if (!exchange.ok || !tokenData.access_token) {
        return res.status(502).json({ error: tokenData?.error?.message || "Não foi possível trocar o código Meta." });
      }

      const token = tokenData.access_token;
      const phoneData = await graph(`${phoneNumberId}?fields=id,display_phone_number,verified_name`, token);
      const wabaCheck = await graph(`${wabaId}?fields=id`, token);
      if (!phoneData.id || !wabaCheck.id) return res.status(400).json({ error: "A Meta não confirmou os ativos selecionados." });

      // Assina o aplicativo para receber webhooks desta WABA.
      await graph(`${wabaId}/subscribed_apps`, token, { method: "POST" });

      const encrypted = encryptToken(token);
      await pool.query(
        `INSERT INTO whatsapp_meta_connections
          (user_id,waba_id,phone_number_id,access_token_enc,display_phone_number,verified_name,status,connected_at,updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,'connected',NOW(),NOW())
         ON CONFLICT(user_id) DO UPDATE SET
          waba_id=EXCLUDED.waba_id, phone_number_id=EXCLUDED.phone_number_id,
          access_token_enc=EXCLUDED.access_token_enc,
          display_phone_number=EXCLUDED.display_phone_number,
          verified_name=EXCLUDED.verified_name,status='connected',
          connected_at=NOW(),updated_at=NOW()`,
        [req.user.id, wabaId, phoneNumberId, encrypted, phoneData.display_phone_number || null, phoneData.verified_name || null]
      );
      await pool.query(
        `INSERT INTO suzy_audit_logs(user_id,action,details)
         VALUES($1,'whatsapp_meta_connected',$2::jsonb)`,
        [req.user.id, JSON.stringify({ wabaId, phoneNumberId })]
      );
      return res.json({ success: true, status: "connected", phone: phoneData.display_phone_number || null });
    } catch (error) {
      console.error("[META WA CONNECT]", error);
      return res.status(500).json({ error: error.message || "Falha ao conectar o WhatsApp pela Meta." });
    }
  });

  app.post("/api/whatsapp/meta/disconnect", authMiddleware, async (req, res) => {
    try {
      await pool.query(
        `UPDATE whatsapp_meta_connections SET status='disconnected', access_token_enc=NULL, updated_at=NOW()
         WHERE user_id=$1`,
        [req.user.id]
      );
      res.json({ success: true });
    } catch (error) {
      console.error("[META WA DISCONNECT]", error);
      res.status(500).json({ error: "Não foi possível desconectar." });
    }
  });

  app.post("/api/whatsapp/send-single", authMiddleware, async (req, res) => {
    try {
      const phone = String(req.body?.phone || "").replace(/\D/g, "");
      const text = String(req.body?.text || "").trim();
      if (phone.length < 10 || phone.length > 15 || !text) {
        return res.status(400).json({ error: "Informe telefone válido e mensagem." });
      }
      const result = await sendText(pool, req.user.id, phone, text);
      res.json({ success: true, messageId: result.messages?.[0]?.id || null });
    } catch (error) {
      console.error("[META WA SEND]", error);
      res.status(error.status || 502).json({ success: false, error: error.message });
    }
  });

  app.post("/api/whatsapp/send-template", authMiddleware, async (req, res) => {
    try {
      const { phone, templateName, language = "pt_BR", variables = [] } = req.body || {};
      const digits = String(phone || "").replace(/\D/g, "");
      if (digits.length < 10 || digits.length > 15 || !/^[a-z0-9_]+$/i.test(String(templateName || "")) || !Array.isArray(variables)) {
        return res.status(400).json({ error: "Telefone, nome do template ou variáveis inválidos." });
      }
      const result = await sendTemplate(pool, req.user.id, digits, templateName, language, variables);
      return res.json({ success: true, messageId: result.messages?.[0]?.id || null });
    } catch (error) {
      console.error("[META WA TEMPLATE]", error);
      return res.status(error.status || 502).json({ success: false, error: error.message });
    }
  });

  app.post("/api/whatsapp/send-batch", authMiddleware, async (req, res) => {
    try {
      const text = String(req.body?.text || "").trim();
      if (!text) return res.status(400).json({ error: "Mensagem vazia." });
      let sql = `SELECT id,name,phone,cashback FROM customers WHERE user_id=$1 AND phone<>'' AND whatsapp_opt_in=1`;
      const params = [req.user.id];
      if (!req.body.sendToAll && Array.isArray(req.body.customerIds) && req.body.customerIds.length) {
        sql += " AND id=ANY($2)";
        params.push(req.body.customerIds);
      }
      const { rows } = await pool.query(sql, params);
      let sent = 0;
      const errors = [];
      for (const customer of rows) {
        const phone = String(customer.phone).replace(/\D/g, "");
        if (phone.length < 10) continue;
        const body = text.replaceAll("{nome}", customer.name || "Cliente")
          .replaceAll("{saldo}", `R$ ${Number(customer.cashback || 0).toFixed(2)}`);
        try {
          await sendText(pool, req.user.id, phone, body);
          sent++;
        } catch (error) {
          errors.push({ customerId: customer.id, error: error.message });
        }
        // Limite conservador para não gerar rajadas.
        await new Promise(resolve => setTimeout(resolve, 350));
      }
      res.json({ success: true, sent, skippedOrFailed: errors.length, errors: errors.slice(0, 20),
        message: `${sent} mensagem(ns) aceitas pela API da Meta. Mensagens fora da janela de atendimento exigem template aprovado.` });
    } catch (error) {
      console.error("[META WA BATCH]", error);
      res.status(502).json({ success: false, error: error.message });
    }
  });

  // Verificação do webhook Meta
  app.get("/api/webhooks/whatsapp", (req, res) => {
    const mode = req.query["hub.mode"];
    const token = req.query["hub.verify_token"];
    const challenge = req.query["hub.challenge"];
    if (mode === "subscribe" && token && token === process.env.META_WEBHOOK_VERIFY_TOKEN) {
      return res.status(200).send(challenge);
    }
    return res.sendStatus(403);
  });

  app.post("/api/webhooks/whatsapp", async (req, res) => {
    const appSecret = process.env.META_APP_SECRET || "";
    const signature = req.get("x-hub-signature-256") || "";
    const raw = req.rawBody;
    if (!appSecret || !raw || !signature.startsWith("sha256=")) return res.sendStatus(401);
    const expected = crypto.createHmac("sha256", appSecret).update(raw).digest("hex");
    const supplied = signature.slice(7);
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(supplied, "hex");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.sendStatus(401);

    try {
      const entries = req.body?.entry || [];
      for (const entry of entries) {
        for (const change of entry.changes || []) {
          const value = change.value || {};
          const phoneNumberId = String(value.metadata?.phone_number_id || "");
          if (!phoneNumberId) continue;
          const owner = await pool.query(
            "SELECT user_id FROM whatsapp_meta_connections WHERE phone_number_id=$1 AND status='connected'",
            [phoneNumberId]
          );
          if (!owner.rows.length) continue;
          const userId = owner.rows[0].user_id;
          for (const message of value.messages || []) {
            await pool.query(
              `INSERT INTO whatsapp_meta_messages(user_id,wamid,from_phone,body,payload,created_at)
               VALUES($1,$2,$3,$4,$5::jsonb,NOW()) ON CONFLICT(wamid) DO NOTHING`,
              [userId, message.id, message.from || "", message.text?.body || "", JSON.stringify(message)]
            );
          }
        }
      }
      return res.sendStatus(200);
    } catch (error) {
      console.error("[META WA WEBHOOK]", error);
      return res.sendStatus(500);
    }
  });
  // Scheduler multi-lojista: idempotência no PostgreSQL evita duplicidade
  // se houver mais de uma instância do backend.
  cron.schedule("* * * * *", async () => {
    try {
      const now = new Date();
      const day = new Intl.DateTimeFormat("pt-BR", {
        weekday: "long", timeZone: "America/Sao_Paulo"
      }).format(now).toLowerCase().replace("-feira", "");
      const time = new Intl.DateTimeFormat("pt-BR", {
        hour: "2-digit", minute: "2-digit", hour12: false,
        timeZone: "America/Sao_Paulo"
      }).format(now);
      const runDate = new Intl.DateTimeFormat("en-CA", {
        year: "numeric", month: "2-digit", day: "2-digit",
        timeZone: "America/Sao_Paulo"
      }).format(now);

      const { rows: stores } = await pool.query(
        "SELECT user_id,schedules FROM user_whatsapp_schedules"
      );
      for (const store of stores) {
        const schedules = Array.isArray(store.schedules) ? store.schedules : [];
        for (const schedule of schedules) {
          const days = Array.isArray(schedule.days) ? schedule.days : [];
          if (!schedule.enabled || schedule.time !== time || !days.includes(day)) continue;

          const claim = await pool.query(
            `INSERT INTO whatsapp_schedule_runs(user_id,schedule_id,run_date,status)
             VALUES($1,$2,$3,'processing') ON CONFLICT DO NOTHING RETURNING id`,
            [store.user_id, String(schedule.id), runDate]
          );
          if (!claim.rows.length) continue;

          let sent = 0;
          try {
            let sql = `SELECT id,name,phone,cashback FROM customers
                       WHERE user_id=$1 AND phone<>'' AND whatsapp_opt_in=1`;
            const params = [store.user_id];
            if (schedule.sendToAll === false && Array.isArray(schedule.customerIds) && schedule.customerIds.length) {
              sql += " AND id=ANY($2)";
              params.push(schedule.customerIds);
            }
            const { rows: customers } = await pool.query(sql, params);
            for (const customer of customers) {
              const phone = String(customer.phone || "").replace(/\D/g, "");
              if (phone.length < 10) continue;
              const body = String(schedule.text || "")
                .replaceAll("{nome}", customer.name || "Cliente")
                .replaceAll("{saldo}", `R$ ${Number(customer.cashback || 0).toFixed(2)}`);
              try {
                if (schedule.templateName) {
                  const variables = [
                    customer.name || "Cliente",
                    `R$ ${Number(customer.cashback || 0).toFixed(2)}`
                  ];
                  await sendTemplate(pool, store.user_id, phone, schedule.templateName,
                    schedule.templateLanguage || "pt_BR", variables);
                } else {
                  await sendText(pool, store.user_id, phone, body);
                }
                sent++;
              } catch (sendError) {
                console.warn("[WA SCHEDULE SEND]", store.user_id, customer.id, sendError.message);
              }
              await new Promise(resolve => setTimeout(resolve, 350));
            }
            await pool.query(
              "UPDATE whatsapp_schedule_runs SET status='completed',sent_count=$1 WHERE id=$2",
              [sent, claim.rows[0].id]
            );
          } catch (runError) {
            await pool.query(
              "UPDATE whatsapp_schedule_runs SET status='failed',sent_count=$1,error=$2 WHERE id=$3",
              [sent, String(runError.message).slice(0, 500), claim.rows[0].id]
            );
          }
        }
      }
    } catch (error) {
      console.error("[WA META SCHEDULER]", error);
    }
  }, { timezone: "America/Sao_Paulo" });

}
