import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, ROOT_DIR } from './config.mjs';
import { createStore } from './db.mjs';
import {
  SESSION_COOKIE_NAME,
  buildSessionCookie,
  clearSessionCookie,
  createLoginRateLimiter,
  createSessionToken,
  getClientIp,
  isValidScryptHash,
  parseCookies,
  verifyPassword,
  verifyWriteOrigin,
} from './auth.mjs';
import { createAgentTeamClient } from './agent-team-client.mjs';
import { createMasterBridge } from './master-bridge.mjs';
import { createOrchestrator } from './orchestrator.mjs';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendHtml(res, status, html, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'same-origin',
    ...extraHeaders,
  });
  res.end(html);
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

async function readJsonBody(req, maxBytes = 256 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('Invalid JSON body'), { statusCode: 400 });
  }
}

export async function createMuseBotServer(overrides = {}) {
  const config = loadConfig(overrides);

  if (config.isProd && (!config.authUser || !isValidScryptHash(config.authPasswordHash))) {
    throw new Error(
      'Production startup refused: MUSE_BOT_USER and valid scrypt MUSE_BOT_PASSWORD_HASH are required in .env (run `npm run configure:local`).'
    );
  }

  const store = await createStore(config.dataDir);
  const client = createAgentTeamClient(config);
  const bridge = createMasterBridge(config, store);
  const orchestrator = createOrchestrator({ client, store, bridge, config });
  const rateLimiter = createLoginRateLimiter({ maxFailures: 5, windowMs: 15 * 60 * 1000 });
  const sseClients = new Set();
  const sseHeartbeat = setInterval(() => {
    for (const clientRes of sseClients) {
      try {
        clientRes.write(': ping\n\n');
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }, 25_000);
  sseHeartbeat.unref?.();

  function broadcastEvent(eventName, payload = {}) {
    const frame = `event: ${eventName}\ndata: ${JSON.stringify({ ...payload, ts: Date.now() })}\n\n`;
    for (const clientRes of sseClients) {
      try {
        clientRes.write(frame);
      } catch {
        sseClients.delete(clientRes);
      }
    }
  }

  function injectBasePath(html) {
    const cfgScript = `<script>window.__MUSE_BOT_CONFIG__=${JSON.stringify({
      basePath: config.basePath,
    })};</script>`;
    return html.replace('</head>', `${cfgScript}\n</head>`);
  }

  function authenticate(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token) return null;
    const session = store.getSession(token);
    if (!session) return null;
    if (session.expires_at <= Date.now()) {
      store.deleteSession(token);
      return null;
    }
    return session;
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      let pathname = urlObj.pathname;
      const reqMethod = (req.method || 'GET').toUpperCase();

      // Always return 204 for root or prefixed favicon / iOS touch icon requests to prevent 404 console errors
      const iconPaths = ['/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'];
      const isIconReq =
        reqMethod === 'GET' &&
        iconPaths.some((p) => pathname === p || (config.basePath && pathname === `${config.basePath}${p}`));
      if (isIconReq) {
        res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
        return res.end();
      }

      // Enforce BASE_PATH prefix if configured
      if (config.basePath) {
        if (pathname === config.basePath) {
          return redirect(res, `${config.basePath}/`);
        }
        if (!pathname.startsWith(`${config.basePath}/`)) {
          return sendJson(res, 404, { error: 'Not found' });
        }
        pathname = pathname.slice(config.basePath.length) || '/';
      }

      const method = (req.method || 'GET').toUpperCase();

      // Write request Origin check
      if (!verifyWriteOrigin(req, config)) {
        return sendJson(res, 403, { error: 'Forbidden: cross-origin write rejected' });
      }

      // Public: Health check
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'muse-bot',
          version: '0.30.0',
          base_path: config.basePath || '/',
          storage: store.engine,
          agent_team_mode: config.agentTeamMode,
          timestamp: new Date().toISOString(),
        });
      }

      // Public: Login stylesheet
      if (method === 'GET' && pathname === '/styles.css') {
        const css = fs.readFileSync(path.join(PUBLIC_DIR, 'styles.css'));
        res.writeHead(200, {
          'Content-Type': MIME_TYPES['.css'],
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(css);
      }

      // Public: Login page
      if (method === 'GET' && pathname === '/login') {
        const session = authenticate(req);
        if (session) return redirect(res, `${config.basePath}/`);
        const html = fs.readFileSync(path.join(PUBLIC_DIR, 'login.html'), 'utf8');
        return sendHtml(res, 200, injectBasePath(html));
      }

      // Public: Login API
      if (method === 'POST' && pathname === '/api/auth/login') {
        const ip = getClientIp(req, config.trustProxy);
        const limit = rateLimiter.check(ip);
        if (!limit.allowed) {
          return sendJson(
            res,
            429,
            { error: `登录失败次数过多，请 ${limit.retryAfterSec} 秒后再试` },
            { 'Retry-After': String(limit.retryAfterSec) }
          );
        }

        const body = await readJsonBody(req);
        const username = String(body.username || '').trim();
        const password = String(body.password || '');

        if (!config.authPasswordHash) {
          return sendJson(res, 503, { error: '服务端尚未配置登录密码，请先运行 npm run configure:local' });
        }

        const okUser = username === config.authUser;
        const okPass = verifyPassword(password, config.authPasswordHash);
        if (!okUser || !okPass) {
          rateLimiter.recordFailure(ip);
          store.addAuditEvent({
            id: `evt-${Date.now()}`,
            actor: username || 'anonymous',
            action: 'login_failed',
            target: ip,
            status: 'denied',
            detail: '用户名或密码错误',
            created_at: Date.now(),
          });
          return sendJson(res, 401, { error: '用户名或密码错误' });
        }

        rateLimiter.reset(ip);
        store.purgeExpiredSessions(Date.now());
        const token = createSessionToken();
        const now = Date.now();
        store.saveSession({
          token,
          username,
          ip,
          created_at: now,
          expires_at: now + config.sessionTtlMs,
        });
        store.addAuditEvent({
          id: `evt-${now}`,
          actor: username,
          action: 'login_success',
          target: ip,
          status: 'ok',
          detail: '登录成功（12h 会话）',
          created_at: now,
        });

        return sendJson(
          res,
          200,
          { ok: true, user: username },
          { 'Set-Cookie': buildSessionCookie(token, config, req) }
        );
      }

      // === All routes below require valid session ===
      const session = authenticate(req);
      if (!session) {
        if (pathname.startsWith('/api/')) {
          return sendJson(res, 401, { error: 'Unauthorized: login required' });
        }
        return redirect(res, `${config.basePath}/login`);
      }

      // Logout
      if (method === 'POST' && pathname === '/api/auth/logout') {
        const cookies = parseCookies(req.headers.cookie);
        if (cookies[SESSION_COOKIE_NAME]) {
          store.deleteSession(cookies[SESSION_COOKIE_NAME]);
        }
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': clearSessionCookie(config, req) }
        );
      }

      if (method === 'GET' && pathname === '/api/auth/me') {
        return sendJson(res, 200, { ok: true, user: session.username });
      }

      // Preview reverse proxy (authenticated!)
      if (method === 'GET' && pathname.startsWith('/preview/')) {
        const rest = pathname.slice('/preview/'.length);
        const slash = rest.indexOf('/');
        const slug = slash === -1 ? rest : rest.slice(0, slash);
        const entry = slash === -1 ? 'index.html' : rest.slice(slash + 1) || 'index.html';
        if (!slug) return sendJson(res, 400, { error: 'Missing project slug' });
        const preview = await client.fetchPreview(slug, entry);
        res.writeHead(preview.status, {
          'Content-Type': preview.contentType,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(preview.body);
      }

      // Dispatch Chat & Orchestrator API
      if (method === 'GET' && pathname === '/api/dispatch/messages') {
        return sendJson(res, 200, {
          messages: store.listMessages(100),
          bridges: bridge.listBridges(),
        });
      }
      if (method === 'POST' && pathname === '/api/dispatch/send') {
        const body = await readJsonBody(req);
        if (!body.text || !String(body.text).trim()) {
          return sendJson(res, 400, { error: 'text is required' });
        }
        const result = await orchestrator.handleCommand(body.text, session.username);
        broadcastEvent('state_changed', { reason: 'dispatch_send' });
        return sendJson(res, 200, result);
      }
      if (method === 'POST' && pathname === '/api/dispatch/action') {
        const body = await readJsonBody(req);
        const result = await orchestrator.handleCardAction(body, session.username);
        broadcastEvent('state_changed', { reason: 'dispatch_action' });
        return sendJson(res, 200, result);
      }
      if (method === 'GET' && pathname === '/api/events/stream') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }
      if (method === 'POST' && pathname === '/api/dispatch/pin') {
        const body = await readJsonBody(req);
        if (!body.message_id || !body.card_id) {
          return sendJson(res, 400, { error: 'message_id and card_id are required' });
        }
        const pinned = Boolean(body.pinned);
        const updated = store.updateMessageCardState(body.message_id, body.card_id, { pinned });
        if (!updated) return sendJson(res, 404, { error: 'Card not found' });
        broadcastEvent('state_changed', { reason: 'card_pin', card_id: body.card_id, pinned });
        return sendJson(res, 200, { ok: true, pinned });
      }
      if (method === 'POST' && pathname === '/api/dispatch/clear') {
        store.clearMessages();
        broadcastEvent('state_changed', { reason: 'chat_clear' });
        return sendJson(res, 200, { ok: true });
      }
      if (method === 'GET' && pathname === '/api/bridges') {
        return sendJson(res, 200, { bridges: bridge.listBridges() });
      }
      if (method === 'POST' && pathname === '/api/bridges') {
        const body = await readJsonBody(req);
        const created = bridge.registerBridge(body);
        broadcastEvent('state_changed', { reason: 'bridge_created', bridge_id: created.id });
        return sendJson(res, 201, { ok: true, bridge: created });
      }
      const bridgeDelMatch = pathname.match(/^\/api\/bridges\/([^/]+)$/);
      if (bridgeDelMatch && method === 'DELETE') {
        const bid = decodeURIComponent(bridgeDelMatch[1]);
        const deleted = bridge.deleteBridge(bid);
        if (!deleted) return sendJson(res, 404, { error: 'Bridge not found' });
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'bridge_delete',
          target: bid,
          status: 'ok',
          detail: `移除桥接插件 ${bid}`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'bridge_deleted', bridge_id: bid });
        return sendJson(res, 200, { ok: true, deleted: bid });
      }

      // Agent Team Proxy APIs
      if (method === 'GET' && pathname === '/api/upstream/status') {
        return sendJson(res, 200, {
          ok: true,
          ...client.getDiagnostics(),
        });
      }
      if (method === 'POST' && pathname === '/api/upstream/probe') {
        const probe = await client.probeUpstream();
        return sendJson(res, 200, probe);
      }
      if (method === 'POST' && pathname === '/api/upstream/mode') {
        const body = await readJsonBody(req);
        const mode = client.setRuntimeMode(String(body.mode || '').trim());
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'upstream_mode',
          target: mode,
          status: 'ok',
          detail: `切换数据源模式为 ${mode}`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'upstream_mode', mode });
        return sendJson(res, 200, { ok: true, ...client.getDiagnostics() });
      }
      if (method === 'GET' && pathname === '/api/overview') {
        const r = await client.getOverview();
        return sendJson(res, 200, {
          ...r.data,
          _source: r.source,
          _diagnostics: client.getDiagnostics(),
          audit_events: store.listAuditEvents(30),
        });
      }
      if (method === 'GET' && pathname === '/api/accounts') {
        const r = await client.getAccounts();
        return sendJson(res, 200, { ...r.data, _source: r.source });
      }
      if (method === 'POST' && pathname === '/api/accounts') {
        const body = await readJsonBody(req);
        const r = await client.createAccount(body);
        broadcastEvent('state_changed', { reason: 'account_created' });
        broadcastEvent('state_changed', { reason: 'task_created' });
        return sendJson(res, 201, r.data);
      }
      const accNudgeIdleMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/nudge-idle$/);
      if (accNudgeIdleMatch && method === 'POST') {
        const accId = decodeURIComponent(accNudgeIdleMatch[1]);
        const ov = (await client.getOverview()).data;
        const idleTasks = (ov.tasks || []).filter((t) => t.account_id === accId && t.status === 'idle');
        const titles = [];
        for (const t of idleTasks) {
          const r = await client.nudgeTask(t.id, { force: true });
          if (r.data?.task) titles.push(r.data.task.title);
        }
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'account_nudge_idle',
          target: accId,
          status: 'ok',
          detail: titles.length ? `账号 ${accId} 批量续推 ${titles.length} 个空闲任务` : `账号 ${accId} 当前无空闲任务`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'account_nudge_idle', account_id: accId, nudged_count: titles.length });
        return sendJson(res, 200, { ok: true, account_id: accId, nudged_count: titles.length, titles });
      }
      const accSupMatch = pathname.match(/^\/api\/accounts\/([^/]+)\/supervise-all$/);
      if (accSupMatch && method === 'POST') {
        const accId = decodeURIComponent(accSupMatch[1]);
        const body = await readJsonBody(req);
        const enabled = Boolean(body.enabled);
        const ov = (await client.getOverview()).data;
        const accTasks = (ov.tasks || []).filter((t) => t.account_id === accId);
        for (const t of accTasks) {
          await client.patchTask(t.id, { supervise_enabled: enabled });
        }
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'account_supervise_all',
          target: accId,
          status: 'ok',
          detail: `账号 ${accId} 下 ${accTasks.length} 个任务已${enabled ? '全部开启' : '全部关闭'}自动监工`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'account_supervise_all', account_id: accId, enabled });
        return sendJson(res, 200, { ok: true, account_id: accId, updated_count: accTasks.length, supervise_enabled: enabled });
      }
      const accMatch = pathname.match(/^\/api\/accounts\/([^/]+)$/);
      if (accMatch && method === 'PATCH') {
        const accId = decodeURIComponent(accMatch[1]);
        const body = await readJsonBody(req);
        const r = await client.patchAccount(accId, body);
        if (!r || r.data === null) return sendJson(res, 404, { error: 'Account not found' });
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'account_update',
          target: accId,
          status: 'ok',
          detail: `更新账号 ${accId} 状态（online=${String(body.online)}）`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'account_updated', account_id: accId });
        return sendJson(res, 200, r.data);
      }
      if (method === 'GET' && pathname === '/api/tasks') {
        const r = await client.getTasks();
        return sendJson(res, 200, { ...r.data, _source: r.source });
      }
      if (method === 'POST' && pathname === '/api/tasks') {
        const body = await readJsonBody(req);
        const r = await client.createTask(body);
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'create_task',
          target: body.account_id || 'auto',
          status: 'ok',
          detail: `创建任务：${body.title}`,
          created_at: Date.now(),
        });
        return sendJson(res, 201, r.data);
      }

      if (method === 'POST' && pathname === '/api/tasks/nudge-idle') {
        const body = await readJsonBody(req);
        const category = body.category ? String(body.category).trim() : '';
        const ov = (await client.getOverview()).data;
        const idleTasks = (ov.tasks || []).filter(
          (t) => t.status === 'idle' && (!category || t.category === category)
        );
        const titles = [];
        for (const t of idleTasks) {
          const r = await client.nudgeTask(t.id, { force: true });
          if (r.data?.task) titles.push(r.data.task.title);
        }
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'nudge_idle_batch',
          target: category || 'all',
          status: 'ok',
          detail: titles.length
            ? `大盘批量续推 ${titles.length} 个空闲任务：${titles.join('、')}`
            : '当前无空闲任务需要批量续推',
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'nudge_idle_batch', count: titles.length });
        return sendJson(res, 200, { ok: true, nudged_count: titles.length, titles });
      }
      if (method === 'POST' && pathname === '/api/tasks/recover-blocked') {
        const ov = (await client.getOverview()).data;
        const blocked = (ov.tasks || []).filter((t) => t.status === 'blocked');
        const healthy = (ov.accounts || [])
          .filter((a) => a.online)
          .sort((a, b) => (a.total_tasks || 0) - (b.total_tasks || 0));
        const recovered = [];
        for (let i = 0; i < blocked.length; i++) {
          const bt = blocked[i];
          const target = healthy.find((a) => a.id !== bt.account_id) || healthy[0];
          if (!target) break;
          await client.handoffTask(bt.id, { target_account_id: target.id, auto_upload_and_start: true });
          recovered.push({ task_id: bt.id, title: bt.title, target_account_id: target.id });
        }
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'recover_blocked',
          target: 'pool',
          status: 'ok',
          detail: recovered.length
            ? `一键抢救 ${recovered.length} 个阻塞任务并跨号续接`
            : '当前无阻塞任务需要抢救',
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'recover_blocked', count: recovered.length });
        return sendJson(res, 200, { ok: true, recovered_count: recovered.length, recovered });
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)(?:\/(nudge|dispatch|request-zip|pull-artifact|sync-mac1|handoff))?$/);
      if (taskMatch) {
        const taskId = decodeURIComponent(taskMatch[1]);
        const sub = taskMatch[2];
        const body = method === 'GET' ? {} : await readJsonBody(req);

        let r = null;
        if (!sub && method === 'PATCH') r = await client.patchTask(taskId, body);
        else if (sub === 'nudge' && method === 'POST') r = await client.nudgeTask(taskId, body);
        else if (sub === 'dispatch' && method === 'POST') r = await client.dispatchTask(taskId, body);
        else if (sub === 'request-zip' && method === 'POST') r = await client.requestZip(taskId);
        else if (sub === 'pull-artifact' && method === 'POST') r = await client.pullArtifact(taskId, body);
        else if (sub === 'sync-mac1' && method === 'POST') r = await client.syncMac1(taskId);
        else if (sub === 'handoff' && method === 'POST') r = await client.handoffTask(taskId, body);

        if (!r) return sendJson(res, 404, { error: 'Task or endpoint not found' });
        if (r.data === null) return sendJson(res, 404, { error: 'Task not found' });

        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: sub ? `task_${sub}` : 'task_update',
          target: taskId,
          status: 'ok',
          detail: `任务操作 ${sub || 'patch'} (${taskId})`,
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: sub ? `task_${sub}` : 'task_patch', task_id: taskId });
        return sendJson(res, 200, r.data);
      }

      if (method === 'GET' && pathname === '/api/schedule/recommend') {
        const title = urlObj.searchParams.get('title') || '';
        const category = urlObj.searchParams.get('category') || '';
        const r = await client.recommend(title, category);
        return sendJson(res, 200, r.data);
      }
      if (method === 'POST' && pathname === '/api/sync') {
        const r = await client.triggerSync();
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'chrome_sync',
          target: 'pool',
          status: 'ok',
          detail: '手动触发全池 Chrome CDP 巡检',
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'chrome_sync' });
        return sendJson(res, 200, r.data);
      }
      if (method === 'GET' && pathname === '/api/export/snapshot') {
        const ov = (await client.getOverview()).data;
        const diag = client.getDiagnostics();
        const hist = Array.isArray(diag.latency_history) ? diag.latency_history : [];
        const avgLatencyMs = hist.length
          ? Math.round(hist.reduce((acc, h) => acc + (Number(h.latency_ms) || 0), 0) / hist.length)
          : 0;
        const s = ov.summary || {};
        const format = urlObj.searchParams.get('format') || 'md';
        if (format === 'csv') {
          const escCsv = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
          const header = [
            'id',
            'title',
            'category',
            'account_id',
            'model',
            'status',
            'version',
            'supervise_enabled',
            'nudges_today',
            'synced_mac1',
            'updated_at',
          ].join(',');
          const rows = (ov.tasks || []).map((t) =>
            [
              t.id,
              t.title,
              t.category || 'general',
              t.account_id,
              t.model || '',
              t.status,
              t.version || '',
              Boolean(t.supervise_enabled),
              t.nudges_today ?? 0,
              Boolean(t.synced_mac1),
              t.updated_at || '',
            ]
              .map(escCsv)
              .join(',')
          );
          const csvBody = '\uFEFF' + [header, ...rows].join('\n') + '\n';
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="muse-bot-tasks.csv"',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          return res.end(csvBody);
        }
        if (format === 'json') {
          return sendJson(res, 200, {
            exported_at: new Date().toISOString(),
            version: '0.30.0',
            diagnostics: {
              mode: diag.mode,
              source: diag.source,
              avg_latency_ms: avgLatencyMs,
              samples: hist.length,
            },
            summary: s,
            accounts: (ov.accounts || []).map((a) => ({
              id: a.id,
              display_name: a.display_name,
              model: a.default_model,
              online: a.online,
              active_tasks: a.active_tasks || 0,
              total_tasks: a.total_tasks || 0,
              max_concurrent_tasks: a.max_concurrent_tasks || 4,
            })),
            tasks: (ov.tasks || []).map((t) => ({
              id: t.id,
              title: t.title,
              category: t.category || 'general',
              account_id: t.account_id,
              status: t.status,
              version: t.version,
              synced_mac1: Boolean(t.synced_mac1),
            })),
          });
        }
        const lines = [
          `# Muse Bot 全队实时简报 (${new Date().toISOString()})`,
          '',
          `- 在线 Agent：${s.online_accounts ?? 0}/${s.total_accounts ?? 0}`,
          `- 任务分布：干活中 ${s.working_tasks ?? 0} / 空闲 ${s.idle_tasks ?? 0} / 定时等待 ${s.scheduled_tasks ?? 0} / 阻塞 ${s.blocked_tasks ?? 0}`,
          `- 今日总续推：${s.nudges_today ?? 0} 次`,
          `- 上游通道：${diag.source}（模式 ${diag.mode} · 近 ${hist.length} 次巡检均延迟 ${avgLatencyMs}ms）`,
          '',
          '## 账号实时负载热力',
          ...(ov.accounts || []).map(
            (a) =>
              `- [${a.online ? '在线' : '离线'}] ${a.display_name} (${a.default_model}) · 负载 ${a.total_tasks ?? 0}/${a.max_concurrent_tasks ?? 4} · 活跃 ${a.active_tasks ?? 0}`
          ),
          '',
          '## 任务清单',
          ...(ov.tasks || []).map(
            (t) => `- [${t.status}] ${t.title} (${t.version}) · ${t.account_id}${t.synced_mac1 ? ' · 已同步 Mac1' : ''}`
          ),
          '',
        ];
        res.writeHead(200, {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': 'attachment; filename="muse-bot-snapshot.md"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(lines.join('\n'));
      }
      if (method === 'POST' && pathname === '/api/watchdog/tick') {
        const r = await client.triggerWatchdogTick();
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'watchdog_tick',
          target: 'pool',
          status: 'ok',
          detail: '手动执行一次 Watchdog 监工',
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'watchdog_tick' });
        return sendJson(res, 200, r.data);
      }
      if (method === 'GET' && pathname === '/api/artifacts') {
        const r = await client.getArtifacts();
        return sendJson(res, 200, r.data);
      }
      if (method === 'POST' && pathname === '/api/artifacts/sync-all') {
        const artRes = await client.getArtifacts();
        const pending = (artRes.data?.projects || []).filter((pr) => !pr.synced_mac1 && pr.task_id);
        const syncedTitles = [];
        for (const pr of pending) {
          await client.pullArtifact(pr.task_id, { from_chrome: true, sync_mac1: true });
          syncedTitles.push(pr.title);
        }
        store.addAuditEvent({
          id: `evt-${Date.now()}`,
          actor: session.username,
          action: 'artifacts_sync_all',
          target: 'mac1',
          status: 'ok',
          detail: syncedTitles.length
            ? `批量同步 ${syncedTitles.length} 个项目到 Mac1：${syncedTitles.join('、')}`
            : '全部落盘项目均已同步 Mac1',
          created_at: Date.now(),
        });
        broadcastEvent('state_changed', { reason: 'artifacts_sync_all', count: syncedTitles.length });
        return sendJson(res, 200, { ok: true, synced_count: syncedTitles.length, titles: syncedTitles });
      }

      // Authenticated static files
      if (method === 'GET') {
        const cleanPath = pathname === '/' ? '/index.html' : pathname;
        const resolved = path.resolve(PUBLIC_DIR, '.' + cleanPath);
        if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          // SPA fallback to index.html for unknown UI routes
          const indexHtml = fs.readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8');
          return sendHtml(res, 200, injectBasePath(indexHtml));
        }
        const ext = path.extname(resolved);
        if (ext === '.html') {
          const html = fs.readFileSync(resolved, 'utf8');
          return sendHtml(res, 200, injectBasePath(html));
        }
        const content = fs.readFileSync(resolved);
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        });
        return res.end(content);
      }

      return sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const code = err.statusCode || 500;
      return sendJson(res, code, { error: err.message || 'Internal Server Error' });
    }
  });

  return {
    config,
    store,
    server,
    async start() {
      await new Promise((resolve) => server.listen(config.port, config.host, resolve));
      const addr = server.address();
      return { host: config.host, port: addr.port, basePath: config.basePath };
    },
    async stop() {
      clearInterval(sseHeartbeat);
      for (const clientRes of sseClients) {
        try {
          clientRes.end();
        } catch {}
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(resolve));
      store.close();
    },
  };
}

// Direct CLI entry
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  createMuseBotServer()
    .then((app) => app.start())
    .then(({ host, port, basePath }) => {
      console.log(`Muse Bot listening on http://${host}:${port}${basePath || '/'}`);
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
