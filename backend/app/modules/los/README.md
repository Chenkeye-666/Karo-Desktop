# los 模块（Learning OS 总智能体 · V0.3 轻量同库全闭环）

## 架构定位
- **轻量同库、零外部中间件**：不上 Kafka / Celery / Redis，全部事件、画像投影、建议信号与反馈日志落在同一关系库（MySQL 8 / SQLite 双兼容）。
- **单向投影铁律**：`los_profile` 与 `los_signal` 仅只读消费本人事件流与 6 个业务模块事实，**严禁反向直写任何业务模块库表**。
- **非阻断接入**：`los/service.py:record_event()` 通过 SAVEPOINT 隔离幂等写入（`UNIQUE(user_id, event_name, event_id)`），任何冲突或异常均不反向回滚主业务事务。

## 端点（LOS-01 ~ LOS-07 全部落地）
- `LOS-01` `POST /api/v1/los/events` — 幂等接入学习事件（新事件 201，重复事件 200 `duplicate=true`）
- `LOS-02` `GET /api/v1/los/profile` — 只读查询 4 维统一学情画像投影（未建档返回全 `unknown`）
- `LOS-02` `POST /api/v1/los/profile/rebuild` — 基于本人事件流重放重建画像（可选 AI 心境点评）
- `LOS-05` `GET /api/v1/los/signals` — 只读拉取当前有效学习建议（含 30 日采纳率与护栏状态）
- `LOS-03/04/07` `POST /api/v1/los/signals/evaluate` — 运行 5 大跨模块规则引擎 + AI 决策增强（无 Key / 异常自动降级规则）+ 疲惫护栏 / 不限夜间静默 / 日上限 5 条 / 12h 忽略冷却
- `LOS-06` `POST /api/v1/los/signals/{id}/feedback` — 提交「采纳执行 / 稍后再说 / 忽略」反馈，驱动冷却与采纳率统计

## 数据表（迁移 `032` ~ `035`）
- `los_event`：`UNIQUE uk_los_event_dedup (user_id, event_name, event_id)`、`KEY idx_los_event_user_time (user_id, occurred_at)`
- `los_profile`：`UNIQUE uk_los_profile_user (user_id)`
- `los_signal`：`KEY idx_los_signal_user_status (user_id, status, priority)`、`KEY idx_los_signal_user_rule (user_id, rule_code, created_at)`、`KEY idx_los_signal_user_date (user_id, local_date)`
- `los_signal_feedback`：`KEY idx_los_fb_user_time (user_id, created_at)`、`KEY idx_los_fb_signal (signal_id)`
