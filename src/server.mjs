import http from 'node:http';
import crypto from 'node:crypto';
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

function uniqueEventId() {
  return `evt-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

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

      // Public: Favicon (prevent spurious browser 404 console noise)
      if ((method === 'GET' || method === 'HEAD') && pathname === '/favicon.ico') {
        res.writeHead(204, { 'Cache-Control': 'public, max-age=86400' });
        return res.end();
      }

      // Public: Health check
      if (method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          service: 'muse-bot',
          version: '1.0.0',
          base_path: config.basePath || '/',
          storage: store.engine,
          agent_team_mode: config.agentTeamMode,
          brain: bridge.getBrainStatus(),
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
            id: uniqueEventId(),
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
          brain: bridge.getBrainStatus(),
        });
      }
      if (method === 'POST' && pathname === '/api/dispatch/send') {
        const body = await readJsonBody(req);
        if (!body.text || !String(body.text).trim()) {
          return sendJson(res, 400, { error: 'text is required' });
        }
        const result = await orchestrator.handleCommand(body.text, session.username, {
          targetAgentId: body.target_agent_id || '',
          targetTaskId: body.target_task_id || '',
        });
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
        return sendJson(res, 201, { ok: true, bridge: created });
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
      if (method === 'GET' && pathname === '/api/overview') {
        const r = await client.getOverview();
        return sendJson(res, 200, {
          ...r.data,
          _source: r.source,
          _diagnostics: client.getDiagnostics(),
          brain: bridge.getBrainStatus(),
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
      if (method === 'GET' && pathname === '/api/tasks') {
        const r = await client.getTasks();
        return sendJson(res, 200, { ...r.data, _source: r.source });
      }
      if (method === 'POST' && pathname === '/api/tasks') {
        const body = await readJsonBody(req);
        const r = await client.createTask(body);
        store.addAuditEvent({
          id: uniqueEventId(),
          actor: session.username,
          action: 'create_task',
          target: body.account_id || 'auto',
          status: 'ok',
          detail: `创建任务：${body.title}`,
          created_at: Date.now(),
        });
        return sendJson(res, 201, r.data);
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
          id: uniqueEventId(),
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
          id: uniqueEventId(),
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
      if (method === 'POST' && pathname === '/api/watchdog/tick') {
        const r = await client.triggerWatchdogTick();
        store.addAuditEvent({
          id: uniqueEventId(),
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
        const ov = await client.getOverview();
        const r = await client.getArtifacts(ov.data?.tasks || []);
        return sendJson(res, 200, r.data);
      }
      if (method === 'GET' && pathname === '/api/storage') {
        const r = await client.getStorage();
        return sendJson(res, 200, r.data);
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
