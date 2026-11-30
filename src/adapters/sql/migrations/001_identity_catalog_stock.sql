-- Migration 001: Identity, Catalog, Shopping & Inventory (23 tables)
-- Reference: docs/Thiet_Ke_Co_So_Du_Lieu.md (§3, §5.1–5.3, §8.1, §11.2) and TKCT-BT-1.0 ([BT-R01])
-- Note: Foreign keys to MEAL_PLAN (SHOPPING_ITEM.source_plan_id, MISSING_GENERATION.plan_id)
--       are added in migration 002 after MEAL_PLAN is created.

-- ============================================================================
-- 1. Identity, Scope, Profile & Family Group (10 tables)
-- ============================================================================

CREATE TABLE account (
  account_id UUID PRIMARY KEY,
  username VARCHAR(200) NOT NULL CHECK (BTRIM(username) <> ''),
  email VARCHAR(254) NOT NULL CHECK (BTRIM(email) <> ''),
  password_hash TEXT NOT NULL CHECK (password_hash <> ''),
  system_role VARCHAR(32) NOT NULL CHECK (system_role IN ('USER', 'ADMIN')),
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'LOCKED', 'DEACTIVATED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_account_username UNIQUE (username),
  CONSTRAINT uq_account_email UNIQUE (email)
);

CREATE UNIQUE INDEX uq_account_single_admin
  ON account (system_role)
  WHERE system_role = 'ADMIN';

CREATE TABLE data_scope (
  scope_id UUID PRIMARY KEY,
  scope_type VARCHAR(32) NOT NULL CHECK (scope_type IN ('PERSONAL', 'GROUP')),
  personal_owner_id UUID NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  inventory_version INTEGER NOT NULL DEFAULT 1 CHECK (inventory_version >= 1),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_data_scope_owner_type CHECK (
    (scope_type = 'PERSONAL' AND personal_owner_id IS NOT NULL)
    OR (scope_type = 'GROUP' AND personal_owner_id IS NULL)
  )
);

CREATE UNIQUE INDEX uq_data_scope_personal_owner
  ON data_scope (personal_owner_id)
  WHERE personal_owner_id IS NOT NULL;

CREATE TABLE user_profile (
  account_id UUID PRIMARY KEY REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  display_name VARCHAR(200) NOT NULL CHECK (BTRIM(display_name) <> ''),
  last_scope_id UUID NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  constraints_confirmed_at TIMESTAMPTZ NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1)
);

CREATE TABLE access_session (
  session_id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  token_hash TEXT NOT NULL CHECK (token_hash <> ''),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_access_session_token_hash UNIQUE (token_hash),
  CONSTRAINT chk_access_session_expires CHECK (expires_at > created_at)
);

CREATE TABLE family_group (
  group_id UUID PRIMARY KEY REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  description TEXT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1)
);

CREATE TABLE group_member (
  group_id UUID NOT NULL REFERENCES family_group(group_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  membership_status VARCHAR(32) NOT NULL CHECK (membership_status IN ('ACTIVE', 'LEFT', 'REMOVED')),
  is_leader BOOLEAN NOT NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  left_at TIMESTAMPTZ NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  PRIMARY KEY (group_id, account_id)
);

CREATE UNIQUE INDEX uq_group_member_active_leader
  ON group_member (group_id)
  WHERE is_leader = TRUE AND membership_status = 'ACTIVE';

CREATE TABLE group_invitation (
  invitation_id UUID PRIMARY KEY,
  group_id UUID NOT NULL REFERENCES family_group(group_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  recipient_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  invited_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  status VARCHAR(32) NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'REJECTED', 'CANCELLED', 'EXPIRED')),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  responded_at TIMESTAMPTZ NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_group_invitation_expires CHECK (expires_at > sent_at)
);

CREATE UNIQUE INDEX uq_group_invitation_pending
  ON group_invitation (group_id, recipient_id)
  WHERE status = 'PENDING';

-- ============================================================================
-- 2. Catalog & Immutable Unit Conversions (5 tables)
-- ============================================================================

CREATE TABLE food_category (
  category_id UUID PRIMARY KEY,
  code VARCHAR(64) NOT NULL CHECK (BTRIM(code) <> ''),
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  storage_guide TEXT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_food_category_code UNIQUE (code)
);

CREATE TABLE standard_food (
  food_id UUID PRIMARY KEY,
  category_id UUID NOT NULL REFERENCES food_category(category_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  code VARCHAR(64) NOT NULL CHECK (BTRIM(code) <> ''),
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  storage_guide TEXT NULL,
  safety_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_standard_food_code UNIQUE (code)
);

CREATE TABLE measurement_unit (
  unit_id UUID PRIMARY KEY,
  code VARCHAR(64) NOT NULL CHECK (BTRIM(code) <> ''),
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  dimension_code VARCHAR(64) NOT NULL CHECK (
    dimension_code IN ('MASS', 'VOLUME')
    OR dimension_code ~ '^COUNT_[A-Z0-9_]+$'
  ),
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_measurement_unit_code UNIQUE (code)
);

CREATE TABLE unit_conversion (
  conversion_id UUID PRIMARY KEY,
  from_unit_id UUID NOT NULL REFERENCES measurement_unit(unit_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  to_unit_id UUID NOT NULL REFERENCES measurement_unit(unit_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  revision_no INTEGER NOT NULL CHECK (revision_no >= 1),
  factor NUMERIC(24, 12) NOT NULL CHECK (factor > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  enabled BOOLEAN NOT NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_unit_conversion_revision UNIQUE (from_unit_id, to_unit_id, revision_no)
);

CREATE UNIQUE INDEX uq_unit_conversion_enabled
  ON unit_conversion (from_unit_id, to_unit_id)
  WHERE enabled = TRUE;

CREATE TABLE dietary_rule (
  rule_id UUID PRIMARY KEY,
  code VARCHAR(64) NOT NULL CHECK (BTRIM(code) <> ''),
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  rule_kind VARCHAR(32) NOT NULL CHECK (rule_kind IN ('ALLERGEN', 'DIET', 'TASTE')),
  allergen_food_id UUID NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  allergen_category_id UUID NULL REFERENCES food_category(category_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  evaluator_key VARCHAR(64) NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT uq_dietary_rule_code UNIQUE (code),
  CONSTRAINT chk_dietary_rule_allergen_target CHECK (
    NOT (allergen_food_id IS NOT NULL AND allergen_category_id IS NOT NULL)
  )
);

CREATE TABLE food_rule (
  food_id UUID NOT NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  rule_id UUID NOT NULL REFERENCES dietary_rule(rule_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  assessment VARCHAR(32) NOT NULL CHECK (assessment IN ('CONTAINS', 'COMPATIBLE', 'INCOMPATIBLE')),
  evidence_note TEXT NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  PRIMARY KEY (food_id, rule_id)
);

-- ============================================================================
-- 3. User Constraints & Profile Scope Grant [BT-R01] (joined to Identity & Catalog)
-- ============================================================================

CREATE TABLE user_constraint (
  constraint_id UUID PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  rule_id UUID NULL REFERENCES dietary_rule(rule_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  raw_text TEXT NULL,
  strength VARCHAR(16) NOT NULL CHECK (strength IN ('HARD', 'SOFT')),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_user_constraint_content CHECK (
    rule_id IS NOT NULL OR (raw_text IS NOT NULL AND BTRIM(raw_text) <> '')
  )
);

CREATE UNIQUE INDEX uq_user_constraint_account_rule
  ON user_constraint (account_id, rule_id)
  WHERE rule_id IS NOT NULL;

CREATE TABLE profile_scope_grant (
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ NULL,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  PRIMARY KEY (account_id, scope_id)
);

-- ============================================================================
-- 4. Shopping, Purchase, Inventory Lots, Movements & Missing Generation (8 tables)
-- ============================================================================

CREATE TABLE shopping_list (
  list_id UUID PRIMARY KEY,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  name VARCHAR(200) NOT NULL CHECK (BTRIM(name) <> ''),
  period_type VARCHAR(16) NOT NULL CHECK (period_type IN ('DAY', 'WEEK')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('DRAFT', 'SHOPPING', 'COMPLETED')),
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_shopping_list_dates CHECK (
    start_date <= end_date
    AND (period_type <> 'DAY' OR start_date = end_date)
  )
);

CREATE TABLE shopping_item (
  item_id UUID PRIMARY KEY,
  list_id UUID NOT NULL REFERENCES shopping_list(list_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  food_id UUID NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  entered_name VARCHAR(200) NOT NULL CHECK (BTRIM(entered_name) <> ''),
  category_override_id UUID NULL REFERENCES food_category(category_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  quantity NUMERIC(18, 6) NOT NULL CHECK (quantity > 0),
  conversion_id UUID NOT NULL REFERENCES unit_conversion(conversion_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  source_plan_id UUID NULL,
  need_date DATE NULL,
  assigned_to UUID NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_shopping_item_plan_source CHECK (
    source_plan_id IS NULL OR (food_id IS NOT NULL AND need_date IS NOT NULL)
  )
);

CREATE TABLE stock_change (
  change_id UUID PRIMARY KEY,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  actor_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  change_type VARCHAR(32) NOT NULL CHECK (
    change_type IN ('PURCHASE_IN', 'MANUAL_IN', 'USE', 'EXPIRED_DISCARD', 'OTHER_DISCARD', 'CORRECTION')
  ),
  idempotency_key VARCHAR(128) NOT NULL CHECK (BTRIM(idempotency_key) <> ''),
  request_hash TEXT NOT NULL CHECK (request_hash <> ''),
  reason_note TEXT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_stock_change_actor_idempotency UNIQUE (actor_id, idempotency_key)
);

CREATE TABLE purchase_transaction (
  change_id UUID PRIMARY KEY REFERENCES stock_change(change_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  list_id UUID NOT NULL REFERENCES shopping_list(list_id) ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE inventory_lot (
  lot_id UUID PRIMARY KEY,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  food_id UUID NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  entered_name VARCHAR(200) NOT NULL CHECK (BTRIM(entered_name) <> ''),
  category_at_entry_id UUID NOT NULL REFERENCES food_category(category_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  reporting_conversion_id UUID NOT NULL REFERENCES unit_conversion(conversion_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  expiry_date DATE NOT NULL,
  storage_location VARCHAR(200) NOT NULL CHECK (BTRIM(storage_location) <> ''),
  created_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1)
);

CREATE TABLE inventory_movement (
  change_id UUID NOT NULL REFERENCES stock_change(change_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  lot_id UUID NOT NULL REFERENCES inventory_lot(lot_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  quantity_delta NUMERIC(18, 6) NOT NULL CHECK (quantity_delta <> 0),
  lot_version_after INTEGER NOT NULL CHECK (lot_version_after >= 1),
  PRIMARY KEY (change_id, lot_id),
  CONSTRAINT uq_inventory_movement_lot_version UNIQUE (lot_id, lot_version_after)
);

CREATE TABLE purchase_line (
  item_id UUID PRIMARY KEY REFERENCES shopping_item(item_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  change_id UUID NOT NULL REFERENCES purchase_transaction(change_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  lot_id UUID NOT NULL REFERENCES inventory_lot(lot_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT uq_purchase_line_lot UNIQUE (lot_id)
);

-- Composite FK enforced via ALTER TABLE per CSDL §11.2
ALTER TABLE purchase_line
  ADD CONSTRAINT fk_purchase_line_movement
  FOREIGN KEY (change_id, lot_id)
  REFERENCES inventory_movement(change_id, lot_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE missing_generation (
  generation_id UUID PRIMARY KEY,
  requested_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  plan_id UUID NOT NULL,
  target_list_id UUID NULL REFERENCES shopping_list(list_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  idempotency_key VARCHAR(128) NOT NULL CHECK (BTRIM(idempotency_key) <> ''),
  request_hash TEXT NOT NULL CHECK (request_hash <> ''),
  plan_version INTEGER NOT NULL CHECK (plan_version >= 1),
  inventory_version INTEGER NOT NULL CHECK (inventory_version >= 1),
  target_version_before INTEGER NULL CHECK (target_version_before IS NULL OR target_version_before >= 1),
  result_code VARCHAR(32) NOT NULL CHECK (result_code IN ('UPDATED', 'NO_SHORTAGE')),
  committed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_missing_generation_requester_key UNIQUE (requested_by, idempotency_key)
);
