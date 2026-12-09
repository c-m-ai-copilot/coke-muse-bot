# HANDOFF_MEMORY — Coke Muse Bot v007

## 1. 公开仓库与脱敏规范
- 公开 GitHub 仓库：`https://github.com/c-m-ai-copilot/coke-muse-bot.git`
- 仓库内严格禁止包含 `.env`、私钥、真实邮箱、真实域名、私人 IP 或本机用户名路径，统一使用占位环境变量（`.env.example`）。
- 每次提交前务必运行 `npm run check:secrets` 自动扫描防泄漏。

## 2. 隔离边界（严禁冲突）
- **Coke Muse Bot**：Mac `127.0.0.1:18082` -> VPS `127.0.0.1:14320`（独立受限用户 `musebot-tunnel`）-> `/muse-bot/`（`BASE_PATH=/muse-bot`）。
- 与原 `18081 / 14319` 及 `14317` 服务完全隔离，部署脚本不修改既有服务配置。

## 3. v007 迭代升级点（基线 v006 -> v007）
- **Nginx SSE 长连接无缓冲专项配置（`deploy/nginx/muse-bot.conf`）**：
  - 新增 `location = /muse-bot/api/events/stream` 专项代理段，显式关闭 `proxy_buffering` / `proxy_cache` / `chunked_transfer_encoding` 并将超时扩展至 `3600s`，保障 VPS 反代下 SSE 实时同步稳定不中断。
- **大盘「列表视图 / 按账号泳道视图」切换（`public/index.html`, `public/app.js`, `public/styles.css`）**：
  - 在全景大盘「全池任务状态」新增 `列表 / 账号泳道` 视图切换器，泳道视图按 Worker Agent 聚合任务并展示在线状态、负载比、直达上下文与一键 `推一下`。
- **产物画廊卡片内联同步与 Agent 上下文健康摘要（`public/app.js`）**：
  - `artifacts_gallery` 卡片每一行新增一键 `同步 Mac1 / 重新拉取` 按钮，直接触发 `POST /api/tasks/:id/pull-artifact` 并即时刷新状态。
  - Agent 独立上下文卡片新增 `任务状态分布（活/闲/阻）` 与 `最近活跃时间` 两个健康指标格。
  - `/api/health` 与 `package.json` 版本号同步至 `0.7.0`。

## 4. 验收记录
- `npm run check:secrets`：通过（0 敏感信息泄漏）。
- `npm test`（`tests/unit.test.mjs`）：5/5 通过，覆盖安全登录边界、`v0.7.0` 健康检查、多子任务拆解与批量派发、阻塞抢救、`@账号` 定向派发、产物画廊与卡片置顶、SSE 认证拦截与首帧建连、自定义续推与 Watchdog 参数、以及 `deploy/nginx/muse-bot.conf` SSE 无缓冲配置校验。
- `tests/e2e.playwright.mjs`：已通过 `node --check` 语法校验并同步覆盖产物画廊内联同步与大盘账号泳道视图切换；当前沙箱内置 Chromium 受系统托管策略限制（`net::ERR_BLOCKED_BY_ADMINISTRATOR`），请在 Mac 本机执行 `npm run test:e2e` 完成实机双端浏览器点击验收。

## 5. 下轮（v008+）重点建议
- 增加 Agent 账号停用/启用或离线重登指引弹窗，便于 8 账号池出现登录过期时快速闭环处理。
- 在大盘增加「一键批量同步全部未同步项目到 Mac1」操作按钮与进度反馈。
- 为对话流增加历史指令检索过滤与常用指令自定义收藏。
