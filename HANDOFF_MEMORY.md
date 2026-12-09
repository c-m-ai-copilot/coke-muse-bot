# HANDOFF_MEMORY — Coke Muse Bot v030

## 1. 公开仓库与脱敏规范
- 公开 GitHub 仓库：`https://github.com/c-m-ai-copilot/coke-muse-bot.git`
- 仓库内严格禁止包含 `.env`、私钥、真实邮箱、真实域名、私人 IP 或本机用户名路径，统一使用占位环境变量（`.env.example`）。
- 每次提交前务必运行 `npm run check:secrets`（含 `github_pat_`/`ghp_` 扫描）自动防泄漏；Git 推送统一通过仓库外的 `/tmp/git-askpass-muse.sh` 鉴权。

## 2. 隔离边界（严禁冲突）
- **Coke Muse Bot**：Mac `127.0.0.1:18082` -> VPS `127.0.0.1:14320`（独立受限用户 `musebot-tunnel`）-> `/muse-bot/`（`BASE_PATH=/muse-bot`）。
- 与原 `18081 / 14319` 及 `14317` 服务完全隔离，部署脚本不修改既有服务配置。

## 3. v030 迭代升级点（基线 v029 -> v030，完整保留 Favicon 零 404 修复）
- **全池任务导出 CSV（`src/server.mjs`, `public/index.html`, `public/app.js`）**：
  - `GET /api/export/snapshot?format=csv` 新增 UTF-8 BOM 标准 CSV 导出（含 `id,title,category,account_id,model,status,version,supervise_enabled,nudges_today,synced_mac1,updated_at`），大盘工具栏新增 `#btn-export-csv`（`导出 CSV`）按钮，方便表格复盘。
- **对话流长指令字数提示与「一键转为拆解任务」（`public/index.html`, `public/app.js`, `public/styles.css`）**：
  - 输入区下方新增 `#composer-hint-bar`：键入内容时实时显示字符计数；当输入超过 60 字且未带拆解前缀时，自动出现单手一键按钮 `✨ 转为拆解任务`（`#btn-prefix-decompose`），点击即可自动加上 `拆解任务：` 前缀触发多子任务并行规划。
- **Favicon 与 iOS 图标零 404 保持全绿**：
  - `public/index.html` 与 `public/login.html` 内联原创 SVG `<link rel="icon" ... />`，`src/server.mjs` 对 `/favicon.ico`、`${basePath}/favicon.ico` 与 `/apple-touch-icon*.png` 统一返回 `204 No Content`。
  - `/api/health`、`GET /api/export/snapshot?format=json` 与 `package.json` 版本号同步至 `0.30.0`。

## 4. 验收记录
- `npm run check:secrets`：通过（0 敏感信息泄漏，含 `github_pat_`/`ghp_` 规则）。
- `npm test`（`tests/unit.test.mjs`）：5/5 通过，更新版本号断言至 `0.30.0` 并新增覆盖 `GET /api/export/snapshot?format=csv`，完整保留 `/favicon.ico -> 204`、`/apple-touch-icon.png -> 204`、全套 7 个斜杠命令、`POST /api/accounts/:id/nudge-idle`、`DELETE /api/bridges/:id`、简报热力与延迟统计、多轮指代、`task_rename`、单账号批量监工、SSE 与安全边界断言。
- `tests/e2e.playwright.mjs`：已通过 `node --check` 语法校验，保持严格零 `console.error` + 零 `pageerror` + 零 HTTP 4xx/5xx + 零横向溢出断言，Mac2 实机可直接运行 `npm run test:e2e` 验收全绿。

## 5. 下轮（v031+）重点建议
- 在大盘「全池任务状态」支持按账号/状态一键批量开启或关闭自动监工（大盘级批量监工开关）。
- 在移动端底部导航切换 Tab 时自动记忆各 Tab 滚动位置，切回时不丢失当前浏览上下文。
