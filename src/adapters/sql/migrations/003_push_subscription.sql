-- Migration 003: Web Push subscriptions for the PWA (49 -> 50 tables)
-- Reference: docs/Thiet_Ke_Co_So_Du_Lieu.md (PUSH_SUBSCRIPTION), docs/Tai_Lieu_He_Thong.md (§PWA & Web Push)
-- One row per browser/device. Endpoint is globally unique: re-subscribing re-binds it to the current account.

CREATE TABLE push_subscription (
  push_subscription_id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL CHECK (char_length(endpoint) BETWEEN 1 AND 2048),
  p256dh TEXT NOT NULL CHECK (char_length(p256dh) BETWEEN 1 AND 200),
  auth TEXT NOT NULL CHECK (char_length(auth) BETWEEN 1 AND 100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_success_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_push_subscription_endpoint UNIQUE (endpoint)
);

CREATE INDEX idx_push_subscription_account ON push_subscription (account_id);
