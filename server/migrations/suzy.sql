-- BYSE PRO: Suzy IA + WhatsApp Cloud API (multi-tenant)
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS suzy_conversations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id VARCHAR(255) NOT NULL,
 title VARCHAR(160) NOT NULL DEFAULT 'Nova conversa',
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_suzy_conversations_user ON suzy_conversations(user_id,updated_at DESC);

CREATE TABLE IF NOT EXISTS suzy_messages (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 conversation_id UUID NOT NULL REFERENCES suzy_conversations(id) ON DELETE CASCADE,
 user_id VARCHAR(255) NOT NULL, role VARCHAR(20) NOT NULL CHECK(role IN ('user','assistant','system')),
 content TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_suzy_messages_conversation ON suzy_messages(user_id,conversation_id,created_at);

CREATE TABLE IF NOT EXISTS suzy_audit_logs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id VARCHAR(255) NOT NULL,
 conversation_id UUID, action VARCHAR(100) NOT NULL,
 details JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_suzy_audit_user ON suzy_audit_logs(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_meta_connections (
 user_id VARCHAR(255) PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 waba_id VARCHAR(100) NOT NULL, phone_number_id VARCHAR(100) NOT NULL UNIQUE,
 access_token_enc TEXT, display_phone_number VARCHAR(40), verified_name VARCHAR(255),
 status VARCHAR(30) NOT NULL DEFAULT 'connected', connected_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS whatsapp_meta_messages (
 id BIGSERIAL PRIMARY KEY, user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 wamid VARCHAR(255) NOT NULL UNIQUE, from_phone VARCHAR(30), body TEXT,
 payload JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_whatsapp_meta_messages_user ON whatsapp_meta_messages(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS whatsapp_schedule_runs (
 id BIGSERIAL PRIMARY KEY, user_id VARCHAR(255) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 schedule_id VARCHAR(255) NOT NULL, run_date DATE NOT NULL,
 status VARCHAR(20) NOT NULL DEFAULT 'processing', sent_count INTEGER NOT NULL DEFAULT 0,
 error TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 UNIQUE(user_id,schedule_id,run_date)
);
