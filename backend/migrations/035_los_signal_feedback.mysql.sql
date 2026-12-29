CREATE TABLE IF NOT EXISTS los_signal_feedback (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  signal_id  BIGINT UNSIGNED NOT NULL,
  rule_code  VARCHAR(48) NOT NULL,
  action     VARCHAR(16) NOT NULL COMMENT 'accepted/snoozed/dismissed',
  note       VARCHAR(200) NOT NULL DEFAULT '',
  local_date VARCHAR(10) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_los_fb_user_time (user_id, created_at),
  KEY idx_los_fb_signal (signal_id),
  CONSTRAINT fk_los_fb_user FOREIGN KEY (user_id) REFERENCES user_account (id),
  CONSTRAINT fk_los_fb_signal FOREIGN KEY (signal_id) REFERENCES los_signal (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='LOS 学习建议反馈与采纳率审计记录';
