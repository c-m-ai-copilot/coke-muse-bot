# Coke Muse Bot — 多 Agent 移动端调度工作台 (v007)

公开仓库：<https://github.com/c-m-ai-copilot/coke-muse-bot.git>

Coke Muse Bot 是面向多账号 Agent Team（8+ Gemini Pro 账号 + Codex + Antigravity）的移动端优先调度工作台，采用 **Node.js 24 原生 HTTP + `node:sqlite`**（零外部运行时依赖），并与现有服务端点彻底隔离。

> **安全提示**：本公开仓库严禁包含任何 `.env`、私钥、明文密码、真实邮箱或内网 IP；所有敏感配置均通过环境变量或本机 `0600` 权限 `.env` 注入。

## 核心界面（3 Tab 响应式布局）

1. **Tab 1 · 对话流（Dispatch）**：
   - 自动意图识别标签（`任务拆解 / 产物与版本 / 阻塞抢救 / 全队状态 / 拉取同步 / 跨号续接 / 批量续推 / 定向派发`）。
   - 支持**多子任务自动拆解计划（`task_plan` 卡片）**逐项勾选/剔除并一键全量并行派发，以及**已落盘项目与版本画廊（`artifacts_gallery` 卡片）**内联一键「同步 Mac1」与「体验 ↗」。
   - 支持**行动卡片置顶/收藏（`POST /api/dispatch/pin`）**与顶部置顶快捷栏、消息一键复制、`@账号` 定向派发、Muse 打字动画与清空会话。
2. **Tab 2 · Agent 矩阵（Agents）**：
   - 每个 Worker Agent 一张状态卡（在线点、模型、Chrome Profile、负载进度条、当前主任务与版本号），支持 `全部 / 在线 / 高负载 / 离线` 筛选与在线「+ 新增账号」。
   - 手机端底部抽屉（`390×844` 单手友好，支持顶部手柄下拉关闭）与桌面端右侧分栏（`1440×900`）均展示 **Agent 独立上下文卡片**（含任务状态分布 `活/闲/阻` 与最近活跃时间）、名下任务操作（监工开关、自定义续推指令、Watchdog 参数内联编辑、拉取同步、打包 Zip、可选目标账号跨号续接）及 **Agent 专属状态时间线**。
3. **Tab 3 · 大盘（Dashboard）**：
   - 顶部紧凑 KPI（点击即可一键联动筛选 `干活中 / 空闲 / 阻塞`）、状态筛选 Pills、**列表视图 / 按账号泳道视图切换**、实时任务列表与泳道一键 `推一下` / 直达 Agent 上下文、搜索、一键「立即巡检 Chrome」「执行一次监工」、已落盘项目「在线体验 ↗」与实时事件日志流。
   - 内置 **SSE 实时事件流（`GET /api/events/stream`）+ 15 秒轮询自动兜底**、侧边栏/移动端底栏实时在线数与阻塞告警徽章，以及 **Mac2 实时 API 延迟诊断与降级重连横幅**（`POST /api/upstream/probe`）。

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
- **认证与会话**：用户名 + `scrypt` 密码哈希保存在 `0600` 权限 `.env`（登录页支持移动端密码显隐切换）；生产模式缺少密码哈希拒绝启动；12 小时随机服务端会话，`HttpOnly; SameSite=Lax`（HTTPS 下自动带 `Secure`）；登录失败按 IP 限流；写请求校验 `Origin`；未登录拦截全部 API（含 SSE 流）与 `/preview/*`。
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

# Playwright 移动端 (390x844) & 桌面端 (1440x900) 真实点击 E2E 验收
npm run test:e2e
```
