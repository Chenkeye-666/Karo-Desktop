CREATE TABLE IF NOT EXISTS los_signal (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id        INTEGER NOT NULL,
  rule_code      VARCHAR(48) NOT NULL,
  target_module  VARCHAR(16) NOT NULL,
  priority       INTEGER NOT NULL DEFAULT 50,
  title          VARCHAR(64) NOT NULL,
  reason         VARCHAR(255) NOT NULL DEFAULT '',
  action_label   VARCHAR(32) NOT NULL DEFAULT '',
  action_payload TEXT NULL,
  status         VARCHAR(16) NOT NULL DEFAULT 'pending',
  ai_enhanced    BOOLEAN NOT NULL DEFAULT 0,
  local_date     VARCHAR(10) NOT NULL DEFAULT '',
  cooldown_until DATETIME NULL,
  expires_at     DATETIME NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES user_account (id)
);
