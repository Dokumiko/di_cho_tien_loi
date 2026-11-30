-- Migration 002: Recipes, Meal Plans, AI Post-Check [BT-R02], Operations, Views & Indexes (26 tables -> 49 total)
-- Reference: docs/Thiet_Ke_Co_So_Du_Lieu.md (§5.4–5.6, §6.1, §9) and TKCT-BT-1.0 (H4, [BT-R02])

-- ============================================================================
-- 0. Immutable SQL Helpers (Vietnamese accent-insensitive search & AI JSON check)
-- ============================================================================

CREATE OR REPLACE FUNCTION dctl_unaccent_lower(input_text TEXT)
RETURNS TEXT
LANGUAGE SQL
IMMUTABLE
STRICT
AS $$
  SELECT TRANSLATE(
    LOWER(NORMALIZE(input_text, NFC)),
    'áàảãạăắằẳẵặâấầẩẫậđéèẻẽẹêếềểễệíìỉĩịóòỏõọôốồổỗộơớờởỡợúùủũụưứừửữựýỳỷỹỵ',
    'aaaaaaaaaaaaaaaaadeeeeeeeeeeeiiiiiooooooooooooooooouuuuuuuuuuuyyyyy'
  );
$$;

CREATE OR REPLACE FUNCTION dctl_valid_ai_instructions(val JSONB)
RETURNS BOOLEAN
LANGUAGE SQL
IMMUTABLE
STRICT
AS $$
  SELECT jsonb_typeof(val) = 'array'
    AND jsonb_array_length(val) BETWEEN 1 AND 100
    AND NOT EXISTS (
      SELECT 1
      FROM jsonb_array_elements(val) AS elem
      WHERE jsonb_typeof(elem) <> 'string'
        OR CHAR_LENGTH(BTRIM(elem #>> '{}')) = 0
        OR CHAR_LENGTH(elem #>> '{}') > 2000
    );
$$;

-- ============================================================================
-- 1. Recipes & Meal Plans (10 tables)
-- ============================================================================

CREATE TABLE recipe (
  recipe_id UUID PRIMARY KEY,
  owner_scope_id UUID NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  origin VARCHAR(32) NOT NULL CHECK (origin IN ('CURATED', 'PERSONAL', 'AI_SAVED')),
  source_candidate_id UUID NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('ACTIVE', 'INACTIVE')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_recipe_origin_owner CHECK (
    (origin = 'CURATED' AND owner_scope_id IS NULL AND source_candidate_id IS NULL)
    OR (origin = 'PERSONAL' AND owner_scope_id IS NOT NULL AND source_candidate_id IS NULL)
    OR (origin = 'AI_SAVED' AND owner_scope_id IS NOT NULL AND source_candidate_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_recipe_owner_source_candidate
  ON recipe (owner_scope_id, source_candidate_id)
  WHERE source_candidate_id IS NOT NULL;

CREATE TABLE recipe_version (
  recipe_version_id UUID PRIMARY KEY,
  recipe_id UUID NOT NULL REFERENCES recipe(recipe_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  revision_no INTEGER NOT NULL CHECK (revision_no >= 1),
  title VARCHAR(200) NOT NULL CHECK (BTRIM(title) <> ''),
  base_servings NUMERIC(18, 6) NOT NULL CHECK (base_servings > 0),
  safety_reviewed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_recipe_version_revision UNIQUE (recipe_id, revision_no)
);

CREATE TABLE recipe_ingredient (
  recipe_version_id UUID NOT NULL REFERENCES recipe_version(recipe_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ingredient_no INTEGER NOT NULL CHECK (ingredient_no >= 1),
  food_id UUID NOT NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  quantity NUMERIC(18, 6) NOT NULL CHECK (quantity > 0),
  conversion_id UUID NOT NULL REFERENCES unit_conversion(conversion_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  PRIMARY KEY (recipe_version_id, ingredient_no)
);

CREATE TABLE recipe_step (
  recipe_version_id UUID NOT NULL REFERENCES recipe_version(recipe_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  step_no INTEGER NOT NULL CHECK (step_no >= 1),
  instruction TEXT NOT NULL CHECK (BTRIM(instruction) <> ''),
  PRIMARY KEY (recipe_version_id, step_no)
);

CREATE TABLE recipe_rule (
  recipe_version_id UUID NOT NULL REFERENCES recipe_version(recipe_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  rule_id UUID NOT NULL REFERENCES dietary_rule(rule_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  assessment VARCHAR(32) NOT NULL CHECK (assessment IN ('CONTAINS', 'COMPATIBLE', 'INCOMPATIBLE')),
  evidence_note TEXT NULL,
  PRIMARY KEY (recipe_version_id, rule_id)
);

CREATE TABLE recipe_favorite (
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  recipe_id UUID NOT NULL REFERENCES recipe(recipe_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, recipe_id)
);

CREATE TABLE recipe_popular_mark (
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  recipe_id UUID NOT NULL REFERENCES recipe(recipe_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  is_marked BOOLEAN NOT NULL,
  marked_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  PRIMARY KEY (scope_id, recipe_id)
);

CREATE TABLE meal_plan (
  plan_id UUID PRIMARY KEY,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  created_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  plan_type VARCHAR(16) NOT NULL CHECK (plan_type IN ('DAY', 'WEEK')),
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('DRAFT', 'CONFIRMED')),
  is_hidden BOOLEAN NOT NULL DEFAULT FALSE,
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_meal_plan_dates CHECK (
    start_date <= end_date
    AND (plan_type <> 'DAY' OR start_date = end_date)
  )
);

CREATE TABLE meal_slot (
  slot_id UUID PRIMARY KEY,
  plan_id UUID NOT NULL REFERENCES meal_plan(plan_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  meal_date DATE NOT NULL,
  meal_type VARCHAR(32) NOT NULL CHECK (meal_type IN ('BREAKFAST', 'LUNCH', 'DINNER', 'SNACK')),
  CONSTRAINT uq_meal_slot_plan_date_type UNIQUE (plan_id, meal_date, meal_type)
);

-- ============================================================================
-- 2. AI Post-Check & Candidate Snapshot (6 tables, includes [BT-R02])
-- ============================================================================

CREATE TABLE ai_request (
  request_id UUID PRIMARY KEY,
  requested_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  scope_id UUID NOT NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  servings NUMERIC(18, 6) NOT NULL CHECK (servings > 0),
  cook_date DATE NULL,
  prioritize_expiry BOOLEAN NOT NULL DEFAULT FALSE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  inventory_version INTEGER NOT NULL CHECK (inventory_version >= 1),
  status VARCHAR(32) NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'FAILED')),
  used_fallback BOOLEAN NOT NULL DEFAULT FALSE,
  error_code VARCHAR(64) NULL,
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> ''),
  CONSTRAINT chk_ai_request_completed CHECK (completed_at IS NULL OR completed_at >= started_at)
);

-- [BT-R02]: keeps account_id per CSDL §5.5 and adds grant_version, membership_version
CREATE TABLE ai_request_diner (
  request_id UUID NOT NULL REFERENCES ai_request(request_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  profile_version INTEGER NOT NULL CHECK (profile_version >= 1),
  grant_version INTEGER NULL CHECK (grant_version IS NULL OR grant_version >= 1),
  membership_version INTEGER NULL CHECK (membership_version IS NULL OR membership_version >= 1),
  PRIMARY KEY (request_id, account_id)
);

-- [BT-R02]: extra dietary rules attached to AI request for deterministic reuse recheck
CREATE TABLE ai_request_rule (
  request_id UUID NOT NULL REFERENCES ai_request(request_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  rule_id UUID NOT NULL REFERENCES dietary_rule(rule_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  strength VARCHAR(16) NOT NULL CHECK (strength IN ('HARD', 'SOFT')),
  PRIMARY KEY (request_id, rule_id)
);

-- [BT-R02]: excluded foods attached to AI request for deterministic reuse recheck
CREATE TABLE ai_request_excluded_food (
  request_id UUID NOT NULL REFERENCES ai_request(request_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  food_id UUID NOT NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  PRIMARY KEY (request_id, food_id)
);

CREATE TABLE ai_candidate (
  candidate_id UUID PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES ai_request(request_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  candidate_no INTEGER NOT NULL CHECK (candidate_no >= 1),
  source_kind VARCHAR(16) NOT NULL CHECK (source_kind IN ('AI', 'FALLBACK')),
  fallback_recipe_version_id UUID NULL REFERENCES recipe_version(recipe_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  title VARCHAR(200) NOT NULL CHECK (BTRIM(title) <> ''),
  base_servings NUMERIC(18, 6) NULL CHECK (base_servings IS NULL OR base_servings > 0),
  instructions JSONB NULL CHECK (instructions IS NULL OR dctl_valid_ai_instructions(instructions)),
  validation_status VARCHAR(32) NOT NULL CHECK (validation_status IN ('UNVERIFIED', 'ACCEPTED', 'REJECTED')),
  safe_reason TEXT NULL,
  checked_at TIMESTAMPTZ NULL,
  CONSTRAINT uq_ai_candidate_request_no UNIQUE (request_id, candidate_no),
  CONSTRAINT chk_ai_candidate_source_kind CHECK (
    (source_kind = 'FALLBACK' AND fallback_recipe_version_id IS NOT NULL)
    OR (source_kind = 'AI' AND fallback_recipe_version_id IS NULL)
  ),
  CONSTRAINT chk_ai_candidate_accepted CHECK (
    validation_status <> 'ACCEPTED'
    OR (base_servings IS NOT NULL AND instructions IS NOT NULL AND checked_at IS NOT NULL)
  )
);

CREATE TABLE ai_candidate_ingredient (
  candidate_id UUID NOT NULL REFERENCES ai_candidate(candidate_id) ON DELETE CASCADE ON UPDATE RESTRICT,
  ingredient_no INTEGER NOT NULL CHECK (ingredient_no >= 1),
  raw_name VARCHAR(200) NOT NULL CHECK (BTRIM(raw_name) <> ''),
  food_id UUID NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  quantity NUMERIC(18, 6) NULL CHECK (quantity IS NULL OR quantity > 0),
  conversion_id UUID NULL REFERENCES unit_conversion(conversion_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  available_standard_qty NUMERIC(18, 6) NULL CHECK (available_standard_qty IS NULL OR available_standard_qty >= 0),
  missing_standard_qty NUMERIC(18, 6) NULL CHECK (missing_standard_qty IS NULL OR missing_standard_qty >= 0),
  PRIMARY KEY (candidate_id, ingredient_no)
);

-- Connect RECIPE.source_candidate_id -> AI_CANDIDATE and MEAL_DISH (table #10 of §5.4)
ALTER TABLE recipe
  ADD CONSTRAINT fk_recipe_source_candidate
  FOREIGN KEY (source_candidate_id)
  REFERENCES ai_candidate(candidate_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE meal_dish (
  dish_id UUID PRIMARY KEY,
  slot_id UUID NOT NULL REFERENCES meal_slot(slot_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  recipe_version_id UUID NULL REFERENCES recipe_version(recipe_version_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  candidate_id UUID NULL REFERENCES ai_candidate(candidate_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  servings NUMERIC(18, 6) NOT NULL CHECK (servings > 0),
  CONSTRAINT chk_meal_dish_source_xor CHECK (
    (recipe_version_id IS NOT NULL AND candidate_id IS NULL)
    OR (recipe_version_id IS NULL AND candidate_id IS NOT NULL)
  )
);

-- Connect deferred FKs from migration 001 to MEAL_PLAN
ALTER TABLE shopping_item
  ADD CONSTRAINT fk_shopping_item_source_plan
  FOREIGN KEY (source_plan_id)
  REFERENCES meal_plan(plan_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE missing_generation
  ADD CONSTRAINT fk_missing_generation_plan
  FOREIGN KEY (plan_id)
  REFERENCES meal_plan(plan_id)
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ============================================================================
-- 3. Notifications, INT-01 Reminders, Moderation, Audit & Monitoring (10 tables)
-- ============================================================================

CREATE TABLE notification (
  notification_id UUID PRIMARY KEY,
  notification_type VARCHAR(32) NOT NULL CHECK (notification_type IN ('EXPIRY', 'ASSIGNMENT', 'INVITATION')),
  title VARCHAR(200) NOT NULL CHECK (BTRIM(title) <> ''),
  body TEXT NOT NULL CHECK (BTRIM(body) <> ''),
  invitation_id UUID NULL REFERENCES group_invitation(invitation_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  item_id UUID NULL REFERENCES shopping_item(item_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  item_version INTEGER NULL CHECK (item_version IS NULL OR item_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_notification_type_targets CHECK (
    (notification_type = 'EXPIRY' AND invitation_id IS NULL AND item_id IS NULL AND item_version IS NULL)
    OR (notification_type = 'ASSIGNMENT' AND invitation_id IS NULL AND item_id IS NOT NULL AND item_version IS NOT NULL)
    OR (notification_type = 'INVITATION' AND invitation_id IS NOT NULL AND item_id IS NULL AND item_version IS NULL)
  )
);

CREATE UNIQUE INDEX uq_notification_assignment_item_version
  ON notification (item_id, item_version)
  WHERE notification_type = 'ASSIGNMENT';

CREATE UNIQUE INDEX uq_notification_invitation
  ON notification (invitation_id)
  WHERE notification_type = 'INVITATION';

CREATE TABLE notification_recipient (
  notification_id UUID NOT NULL REFERENCES notification(notification_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  account_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  read_at TIMESTAMPTZ NULL,
  PRIMARY KEY (notification_id, account_id),
  CONSTRAINT chk_notification_recipient_read CHECK (read_at IS NULL OR read_at >= delivered_at)
);

CREATE TABLE expiry_reminder (
  notification_id UUID PRIMARY KEY REFERENCES notification(notification_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  lot_id UUID NOT NULL REFERENCES inventory_lot(lot_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  expiry_date DATE NOT NULL,
  CONSTRAINT uq_expiry_reminder_lot_date UNIQUE (lot_id, expiry_date)
);

CREATE TABLE reminder_task (
  lot_id UUID PRIMARY KEY REFERENCES inventory_lot(lot_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  requested_lot_version INTEGER NOT NULL CHECK (requested_lot_version >= 1),
  status VARCHAR(32) NOT NULL CHECK (status IN ('PENDING', 'DONE')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at TIMESTAMPTZ NOT NULL,
  last_error_code VARCHAR(64) NULL,
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> ''),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1)
);

CREATE TABLE reminder_run (
  run_id UUID PRIMARY KEY,
  trigger_type VARCHAR(32) NOT NULL CHECK (trigger_type IN ('SCHEDULED', 'LOT_CHANGED', 'RETRY')),
  business_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL CHECK (status IN ('RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ NULL,
  scanned_count INTEGER NOT NULL DEFAULT 0 CHECK (scanned_count >= 0),
  notified_count INTEGER NOT NULL DEFAULT 0 CHECK (notified_count >= 0),
  failed_count INTEGER NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> ''),
  CONSTRAINT chk_reminder_run_finished CHECK (finished_at IS NULL OR finished_at >= started_at)
);

CREATE TABLE moderation_case (
  case_id UUID PRIMARY KEY,
  submitted_by UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  scope_id UUID NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  target_type VARCHAR(32) NOT NULL CHECK (
    target_type IN ('SHOPPING_ITEM', 'INVENTORY_LOT', 'RECIPE_VERSION', 'FAMILY_GROUP', 'USER_CONSTRAINT')
  ),
  target_id UUID NOT NULL,
  target_version INTEGER NOT NULL CHECK (target_version >= 1),
  raw_value TEXT NOT NULL CHECK (BTRIM(raw_value) <> ''),
  status VARCHAR(32) NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'STANDARDIZED', 'REJECTED')),
  normalized_food_id UUID NULL REFERENCES standard_food(food_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  normalized_unit_id UUID NULL REFERENCES measurement_unit(unit_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  normalized_rule_id UUID NULL REFERENCES dietary_rule(rule_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  decision_reason TEXT NULL,
  processed_by UUID NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  processed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1),
  CONSTRAINT chk_moderation_case_single_normalized_target CHECK (
    (normalized_food_id IS NOT NULL)::INTEGER
    + (normalized_unit_id IS NOT NULL)::INTEGER
    + (normalized_rule_id IS NOT NULL)::INTEGER <= 1
  ),
  CONSTRAINT chk_moderation_case_rejected_reason CHECK (
    status <> 'REJECTED' OR (decision_reason IS NOT NULL AND BTRIM(decision_reason) <> '')
  )
);

CREATE TABLE audit_event (
  audit_id UUID PRIMARY KEY,
  actor_id UUID NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  scope_id UUID NULL REFERENCES data_scope(scope_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  action_code VARCHAR(64) NOT NULL CHECK (BTRIM(action_code) <> ''),
  target_type VARCHAR(64) NOT NULL CHECK (BTRIM(target_type) <> ''),
  target_id UUID NOT NULL,
  target_version INTEGER NULL CHECK (target_version IS NULL OR target_version >= 1),
  safe_details TEXT NULL,
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> ''),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE operation_sample (
  sample_id UUID PRIMARY KEY,
  subsystem VARCHAR(64) NOT NULL CHECK (BTRIM(subsystem) <> ''),
  operation_code VARCHAR(64) NOT NULL CHECK (BTRIM(operation_code) <> ''),
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  response_ms INTEGER NOT NULL CHECK (response_ms >= 0),
  outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('SUCCESS', 'ERROR')),
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> '')
);

CREATE TABLE system_alert (
  alert_id UUID PRIMARY KEY,
  subsystem VARCHAR(64) NOT NULL CHECK (BTRIM(subsystem) <> ''),
  severity VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'ERROR', 'CRITICAL')),
  summary TEXT NOT NULL CHECK (BTRIM(summary) <> ''),
  status VARCHAR(32) NOT NULL CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
  correlation_id VARCHAR(128) NOT NULL CHECK (BTRIM(correlation_id) <> ''),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  version_no INTEGER NOT NULL DEFAULT 1 CHECK (version_no >= 1)
);

CREATE TABLE alert_action (
  action_id UUID PRIMARY KEY,
  alert_id UUID NOT NULL REFERENCES system_alert(alert_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  actor_id UUID NOT NULL REFERENCES account(account_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  note TEXT NOT NULL CHECK (BTRIM(note) <> ''),
  verification_evidence TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- 4. Derived Views: V_LOT_BALANCE and V_LOT_STATE (CSDL §6.1)
-- ============================================================================

CREATE VIEW v_lot_balance AS
SELECT
  l.lot_id,
  l.scope_id,
  l.food_id,
  l.entered_name,
  l.category_at_entry_id,
  l.reporting_conversion_id,
  uc.from_unit_id AS unit_id,
  uc.to_unit_id AS standard_unit_id,
  uc.factor AS conversion_factor,
  l.expiry_date,
  l.storage_location,
  l.created_by,
  l.created_at,
  l.version_no,
  COALESCE(SUM(m.quantity_delta), 0::NUMERIC(18, 6))::NUMERIC(18, 6) AS balance,
  (COALESCE(SUM(m.quantity_delta), 0::NUMERIC(18, 6)) * uc.factor) AS standard_balance
FROM inventory_lot l
JOIN unit_conversion uc ON uc.conversion_id = l.reporting_conversion_id
LEFT JOIN inventory_movement m ON m.lot_id = l.lot_id
GROUP BY
  l.lot_id,
  uc.from_unit_id,
  uc.to_unit_id,
  uc.factor;

CREATE VIEW v_lot_state AS
SELECT
  vb.lot_id,
  vb.scope_id,
  vb.food_id,
  vb.entered_name,
  vb.category_at_entry_id,
  vb.reporting_conversion_id,
  vb.unit_id,
  vb.standard_unit_id,
  vb.conversion_factor,
  vb.expiry_date,
  vb.storage_location,
  vb.created_by,
  vb.created_at,
  vb.version_no,
  vb.balance,
  vb.standard_balance,
  (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE AS business_date,
  (vb.expiry_date - (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE) AS days_left,
  lm.change_type AS last_change_type,
  lm.reason_note AS last_reason_note,
  lm.lot_version_after AS last_lot_version,
  CASE
    WHEN vb.balance > 0 AND (vb.expiry_date - (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE) > 3 THEN 'VALID'
    WHEN vb.balance > 0 AND (vb.expiry_date - (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE) BETWEEN 0 AND 3 THEN 'EXPIRING'
    WHEN vb.balance > 0 AND (vb.expiry_date - (NOW() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE) < 0 THEN 'EXPIRED'
    WHEN vb.balance = 0 AND lm.change_type = 'USE' THEN 'USED_UP'
    WHEN vb.balance = 0 AND (
      lm.change_type IN ('EXPIRED_DISCARD', 'OTHER_DISCARD')
      OR (lm.change_type = 'CORRECTION' AND lm.quantity_delta < 0)
    ) THEN 'DISCARDED'
    ELSE 'DISCARDED'
  END AS lot_state
FROM v_lot_balance vb
LEFT JOIN LATERAL (
  SELECT
    im.lot_version_after,
    im.quantity_delta,
    sc.change_type,
    sc.reason_note
  FROM inventory_movement im
  JOIN stock_change sc ON sc.change_id = im.change_id
  WHERE im.lot_id = vb.lot_id
  ORDER BY im.lot_version_after DESC
  LIMIT 1
) lm ON TRUE;

-- ============================================================================
-- 5. Indexes (CSDL §9 + operational & accent-insensitive search indexes)
-- ============================================================================

-- §9 required operational indexes
CREATE INDEX idx_group_member_account_status_group
  ON group_member (account_id, membership_status, group_id);

CREATE INDEX idx_shopping_list_scope_hidden_start
  ON shopping_list (scope_id, is_hidden, start_date);

CREATE INDEX idx_shopping_item_list_plan_food_date
  ON shopping_item (list_id, source_plan_id, food_id, need_date);

CREATE INDEX idx_inventory_lot_scope_food_expiry
  ON inventory_lot (scope_id, food_id, expiry_date);

CREATE INDEX idx_inventory_movement_lot_change
  ON inventory_movement (lot_id, change_id);

CREATE INDEX idx_stock_change_scope_occurred_type
  ON stock_change (scope_id, occurred_at, change_type);

CREATE INDEX idx_recipe_ingredient_food_version
  ON recipe_ingredient (food_id, recipe_version_id);

CREATE INDEX idx_meal_plan_scope_start_hidden
  ON meal_plan (scope_id, start_date, is_hidden);

CREATE INDEX idx_meal_slot_plan_date
  ON meal_slot (plan_id, meal_date);

CREATE INDEX idx_notification_recipient_account_read
  ON notification_recipient (account_id, read_at);

CREATE INDEX idx_reminder_task_status_next
  ON reminder_task (status, next_attempt_at);

CREATE INDEX idx_moderation_case_status_created
  ON moderation_case (status, created_at);

CREATE INDEX idx_system_alert_status_occurred
  ON system_alert (status, occurred_at);

CREATE INDEX idx_operation_sample_subsystem_observed
  ON operation_sample (subsystem, observed_at);

-- Additional operational & FK lookup indexes
CREATE INDEX idx_access_session_account_active
  ON access_session (account_id, revoked_at, expires_at);

CREATE INDEX idx_access_session_expires_at
  ON access_session (expires_at);

CREATE INDEX idx_ai_request_scope_completed_status
  ON ai_request (scope_id, completed_at, status);

CREATE INDEX idx_reminder_run_started_at
  ON reminder_run (started_at);

CREATE INDEX idx_audit_event_scope_occurred
  ON audit_event (scope_id, occurred_at DESC);

CREATE INDEX idx_audit_event_correlation
  ON audit_event (correlation_id);

-- Accent-insensitive expression indexes for Vietnamese search
CREATE INDEX idx_standard_food_name_unaccent
  ON standard_food (dctl_unaccent_lower(name));

CREATE INDEX idx_food_category_name_unaccent
  ON food_category (dctl_unaccent_lower(name));

CREATE INDEX idx_dietary_rule_name_unaccent
  ON dietary_rule (dctl_unaccent_lower(name));

CREATE INDEX idx_recipe_version_title_unaccent
  ON recipe_version (dctl_unaccent_lower(title));

CREATE INDEX idx_inventory_lot_name_unaccent
  ON inventory_lot (dctl_unaccent_lower(entered_name));
