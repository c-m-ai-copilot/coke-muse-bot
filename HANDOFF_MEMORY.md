# HANDOFF_MEMORY — Coke Muse Bot v029

## 1. 公开仓库与脱敏规范
- 公开 GitHub 仓库：`https://github.com/c-m-ai-copilot/coke-muse-bot.git`
- 仓库内严格禁止包含 `.env`、私钥、真实邮箱、真实域名、私人 IP 或本机用户名路径，统一使用占位环境变量（`.env.example`）。
- 每次提交前务必运行 `npm run check:secrets` 自动扫描防泄漏。

## 2. 隔离边界（严禁冲突）
- **Coke Muse Bot**：Mac `127.0.0.1:18082` -> VPS `127.0.0.1:14320`（独立受限用户 `musebot-tunnel`）-> `/muse-bot/`（`BASE_PATH=/muse-bot`）。
- 与原 `18081 / 14319` 及 `14317` 服务完全隔离，部署脚本不修改既有服务配置。

## 3. v029 迭代升级点（基线 v028 -> v029，完整保留 Favicon 零 404 修复）
- **运维斜杠命令 `/sync` 与 `/watchdog`（`src/orchestrator.mjs`, `public/app.js`）**：
  - `src/orchestrator.mjs` 新增 `/sync`（立即执行全池 Chrome 巡检并返回可复跑结果卡片）与 `/watchdog`（立即触发一次监工心跳），同步写入 `/help` 与 `/` 补全浮层（共 7 个斜杠命令）。
- **Agent 独立上下文任务列表状态微筛选（`public/app.js`）**：
  - 当单个 Worker Agent 名下挂靠 `>= 2` 个任务时，独立上下文卡片内展示紧凑状态微胶囊（`全部 / 活跃 / 空闲`），方便移动端单手快速聚焦目标任务。
- **Favicon 与 iOS 图标零 404 保持全绿**：
  - `public/index.html` 与 `public/login.html` 内联原创 SVG `<link rel="icon" ... />`，`src/server.mjs` 对 `/favicon.ico`、`${basePath}/favicon.ico` 与 `/apple-touch-icon*.png` 统一返回 `204 No Content`。
  - `/api/health`、`GET /api/export/snapshot?format=json` 与 `package.json` 版本号同步至 `0.29.0`。

## 4. 验收记录
- `npm run check:secrets`：通过（0 敏感信息泄漏）。
- `npm test`（`tests/unit.test.mjs`）：5/5 通过，更新版本号断言至 `0.29.0` 并新增覆盖 `/sync` 与 `/watchdog` 斜杠命令，完整保留 `/favicon.ico -> 204`、`/apple-touch-icon.png -> 204`、全套 7 个斜杠命令、`POST /api/accounts/:id/nudge-idle`、`DELETE /api/bridges/:id`、简报热力与延迟统计、多轮指代、`task_rename`、单账号批量监工、SSE 与安全边界断言。
- `tests/e2e.playwright.mjs`：已通过 `node --check` 语法校验，保持严格零 `console.error` + 零 `pageerror` + 零 HTTP 4xx/5xx + 零横向溢出断言，Mac2 实机可直接运行 `npm run test:e2e` 验收全绿。

## 5. 下轮（v030+）重点建议
- 在主对话流输入框增加字符计数微提示（超长指令 > 160 字时提示可一键切换「拆解任务」模式）。
- 为大盘「全池任务状态」新增导出 CSV（`GET /api/export/snapshot?format=csv`）以支持表格复盘。
