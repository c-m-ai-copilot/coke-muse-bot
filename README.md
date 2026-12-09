# Coke Muse Bot — 多 Agent 移动端调度工作台 (v030)

公开仓库：<https://github.com/c-m-ai-copilot/coke-muse-bot.git>

Coke Muse Bot 是面向多账号 Agent Team（8–9+ Gemini Pro 账号 + Codex + Antigravity）的移动端优先调度工作台，采用 **Node.js 24 原生 HTTP + `node:sqlite`**（零外部运行时依赖），并与现有服务端点彻底隔离。

> **安全提示**：本公开仓库严禁包含任何 `.env`、私钥、明文密码、真实邮箱或内网 IP；所有敏感配置均通过环境变量或本机 `0600` 权限 `.env` 注入。

## 核心界面（3 Tab 响应式布局）

1. **Tab 1 · 对话流（Dispatch）**：
   - 自动意图识别标签（`任务拆解 / 任务重命名 / 产物与版本 / 阻塞抢救 / 全队状态 / 拉取同步 / 跨号续接 / 批量续推 / 定向派发`）与**多轮上下文指代解析**（如「把刚才那个任务推一下」「把上一个项目跨号续接」自动锁定最近提及任务）。
   - 支持**多子任务自动拆解计划（`task_plan` 卡片）**逐项勾选/剔除、内联追加自定义子任务、按子任务手动改派目标账号并一键全量并行派发，以及**已落盘项目与版本画廊（`artifacts_gallery` 卡片）**内联一键「同步 Mac1」与「体验 ↗」。
   - 支持 `/help`、`/status`、`/blocked`、`/artifacts`、`/nudge`、`/sync`、`/watchdog` 全套斜杠速查（输入 `/` 自动弹出命令补全浮层）、已执行高频行动卡片一键 `↻ 再次执行`、对话日志一键导出 Markdown（`导出对话`）、常用指令模板面板（⚡）、语音输入（🎙️ Web Speech API 降级兼容）、行动卡片置顶/收藏（`POST /api/dispatch/pin`，支持折叠/展开与锚点高亮跳转）、历史对话关键词过滤、自定义快捷指令收藏、消息复制与用户指令一键「编辑重发」、`@账号` 定向派发（输入 `@` 自动弹出在线低负载账号补全浮层）与桌面端 `Cmd/Ctrl+K` 快捷聚焦、`Alt+1/2/3` 三栏极速切换与 `↑ / ↓` 历史指令回溯（移动端支持 `🕘 上一条` 单手填回）。
2. **Tab 2 · Agent 矩阵（Agents）**：
   - 每个 Worker Agent 一张状态卡（在线点、模型、Chrome Profile、负载与实时监工计数、当前主任务与版本号），支持 `全部 / 在线 / 高负载 / 离线` 筛选、`⇅ 低负载优先` 一键排序、关键词实时搜索、离线数量提示、一键「巡检同步」与在线「+ 新增账号」。
   - 手机端底部抽屉（`390×844` 单手友好，支持下拉手势及 `Esc` 关闭）与桌面端右侧分栏（`1440×900`）均展示 **Agent 独立上下文卡片**（含任务状态分布 `活/闲/阻`、最近活跃时间、离线重登指引与在线/离线切换 `PATCH /api/accounts/:id`、**按账号一键全开/全关监工** `POST /api/accounts/:id/supervise-all`、一键「⚡ 推空闲」与「复制摘要」）、名下任务操作（监工开关、内联 `✏️ 编辑`（标题/目标描述/分类标签一体化编辑）、自定义续推指令、Watchdog 参数内联编辑、拉取同步、打包 Zip、可选目标账号跨号续接）及 **Agent 专属状态时间线**。
3. **Tab 3 · 大盘（Dashboard）**：
   - 顶部紧凑 KPI（点击即可一键联动筛选 `干活中 / 空闲 / 阻塞`）与 **9 账号负载热力条 + 近 12 次巡检延迟趋势条**（点击热力胶囊直达对应 Agent 上下文）、**状态 × 模型 × 分类三维度组合筛选**（支持一键「↺ 重置筛选」）、**列表视图 / 按账号泳道视图切换与「最近更新 / 告警优先」排序**、一键「立即巡检 Chrome」「执行一次监工」「⚡ 批量推空闲」（`POST /api/tasks/nudge-idle`）「🚨 抢救阻塞任务」（`POST /api/tasks/recover-blocked`）、「复制简报」与「导出 CSV」（`format=csv`）与「导出简报」（`GET /api/export/snapshot?format=md|json`，附带 9 账号实时负载热力与巡检均延迟）、已落盘项目「仅看未同步」快速筛选、「批量同步 Mac1」（`POST /api/artifacts/sync-all`）、一键「复制链接」与「在线体验 ↗」。
   - 实时事件日志流支持事件类型筛选与点击直达对应 Agent 上下文（`全部 / 续推 / 巡检同步 / 跨号 / 告警`）；内置 **SSE 实时事件流（`GET /api/events/stream`）+ 15 秒轮询倒计时自动兜底**、原创内联 SVG Favicon + 后端 `/favicon.ico` & `/apple-touch-icon*.png` `204` 零 404 防护，以及侧边栏一键切换数据源模式（`POST /api/upstream/mode`）。

## 快速启动（Mac 本机）

```bash
git clone https://github.com/c-m-ai-copilot/coke-muse-bot.git
cd coke-muse-bot

# 1. 首次生成 0600 权限 .env（仅显示一次随机密码）
# 可选通过 AGENT_TEAM_API 指定 Mac2 真实后端地址
AGENT_TEAM_API="http://YOUR_AGENT_TEAM_HOST:4310" npm run configure:local

# 2. 启动服务（默认监听 127.0.0.1:18082，前缀 BASE_PATH=/muse-bot）
npm start

# 3. 验证健康状态
curl --fail http://127.0.0.1:18082/muse-bot/api/health
```

## 安全与隔离规范

- **监听与路径**：`127.0.0.1:18082`（`MUSE_BOT_PORT`），前缀 `BASE_PATH=/muse-bot`（设为 `/` 也可本地直连运行）。
- **认证与会话**：用户名 + `scrypt` 密码哈希保存在 `0600` 权限 `.env`（登录页支持移动端密码显隐切换与 CapsLock 大写锁定提醒）；生产模式缺少密码哈希拒绝启动；12 小时随机服务端会话，`HttpOnly; SameSite=Lax`（HTTPS 下自动带 `Secure`）；登录失败按 IP 限流；写请求校验 `Origin`；未登录拦截全部 API（含 SSE 流、模式切换、批处理与快照导出）与 `/preview/*`。
- **敏感信息防泄漏**：提交前务必运行 `npm run check:secrets`。

## VPS 反向隧道与 Nginx 部署

```bash
export VPS_HOST="your-vps.example.com"
export MUSE_BOT_SSH_KEY="/path/to/existing-vps-key.pem"
scripts/configure-vps-tunnel-user.sh
MUSE_BOT_SSH_KEY="$MUSE_BOT_SSH_KEY" scripts/install-mac-tunnel-agent.sh
```

- 独立受限账号 `musebot-tunnel`（无交互 shell，仅允许 `permitlisten="127.0.0.1:14320"`）。
- Nginx 将 `deploy/nginx/muse-bot.conf`（已内置 `/muse-bot/api/events/stream` 无缓冲长连接 SSE 代理段）引入 HTTPS server 块，`sudo nginx -t && sudo systemctl reload nginx` 后即可通过 `/muse-bot/` 访问。

## 测试与验收

```bash
# 敏感信息扫描 + 单元测试与 API 集成测试
npm run check:secrets && npm test

# Playwright 移动端 (390x844) & 桌面端 (1440x900) 真实点击 E2E 验收（0 console error + 0 4xx/5xx）
npm run test:e2e
```
