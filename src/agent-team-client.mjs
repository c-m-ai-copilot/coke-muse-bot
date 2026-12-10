import { createMockAgentTeam } from './mock-agent-team.mjs';

const ONLINE_STALE_MS = 3 * 60 * 60 * 1000; // 3 hours fallback if sync_status omitted

/**
 * Normalize raw Mac2 coke-agent-team (:4310) /api/overview payload into a
 * consistent contract consumed by both the orchestrator and the UI.
 */
export function normalizeOverviewPayload(raw = {}) {
  const syncStatus = raw.sync_status || {};
  const rawTasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const rawAlerts = Array.isArray(raw.alerts) ? raw.alerts : [];
  const rawEvents = Array.isArray(raw.events) ? raw.events : [];

  const tasksByAccount = new Map();
  for (const t of rawTasks) {
    const key = t.account_id || t.account_email || '';
    if (!tasksByAccount.has(key)) tasksByAccount.set(key, []);
    tasksByAccount.get(key).push(t);
  }

  const now = Date.now();
  const cdpConnected = syncStatus.connected !== false;

  const accounts = rawAccounts.map((a) => {
    const accTasks = tasksByAccount.get(a.id) || tasksByAccount.get(a.email) || [];
    const st = a.stats || {};
    const workingCount = st.working_tasks ?? accTasks.filter((t) => t.status === 'working').length;
    const idleCount = st.idle_tasks ?? accTasks.filter((t) => t.status === 'idle').length;
    const scheduledCount = accTasks.filter((t) => t.status === 'scheduled_waiting').length;
    const blockedCount = st.blocked_tasks ?? accTasks.filter((t) => t.status === 'blocked').length;
    const pausedCount = accTasks.filter((t) => t.status === 'paused' || t.status === 'archived').length;
    const supervisedCount = st.supervised_tasks ?? accTasks.filter((t) => Boolean(t.supervise_enabled)).length;
    const activeCount =
      st.active_tasks ?? accTasks.filter((t) => !['paused', 'archived', 'done'].includes(t.status)).length;
    const totalCount = st.total_tasks ?? a.total_tasks ?? accTasks.length;

    const seenMs = a.last_seen_at ? Date.parse(a.last_seen_at) : 0;
    const recentlySeen = Number.isFinite(seenMs) && seenMs > 0 && now - seenMs < ONLINE_STALE_MS;
    const online =
      typeof a.online === 'boolean'
        ? a.online
        : a.status === 'active' && (cdpConnected || recentlySeen || rawAccounts.length > 0);

    const primaryTask =
      accTasks.find((t) => t.status === 'working') ||
      accTasks.find((t) => t.status === 'idle') ||
      accTasks.find((t) => t.status === 'blocked') ||
      accTasks[0] ||
      null;

    return {
      ...a,
      online,
      total_tasks: totalCount,
      active_tasks: activeCount,
      working_tasks: workingCount,
      idle_tasks: idleCount,
      scheduled_tasks: scheduledCount,
      blocked_tasks: blockedCount,
      paused_tasks: pausedCount,
      supervised_tasks: supervisedCount,
      max_concurrent_tasks: Number(a.max_concurrent_tasks || 4),
      primary_task_title: primaryTask?.title || '',
      primary_version: primaryTask?.current_version || a.default_model || 'Neon',
      model: a.default_model || a.model || 'Neon',
    };
  });

  const accById = new Map(accounts.map((a) => [a.id, a]));
  const tasks = rawTasks.map((t) => {
    const acc = accById.get(t.account_id);
    return {
      ...t,
      account_name: t.account_name || acc?.display_name || t.account_email || '',
      account_email: t.account_email || acc?.email || '',
      supervise_enabled: Boolean(t.supervise_enabled),
    };
  });

  const rs = raw.summary || {};
  const workingTasks = rs.working_tasks ?? tasks.filter((t) => t.status === 'working').length;
  const idleTasks = rs.idle_tasks ?? tasks.filter((t) => t.status === 'idle').length;
  const scheduledTasks =
    rs.scheduled_tasks ?? rs.scheduled_waiting_tasks ?? tasks.filter((t) => t.status === 'scheduled_waiting').length;
  const blockedTasks = rs.blocked_tasks ?? tasks.filter((t) => t.status === 'blocked').length;
  const pausedTasks = rs.paused_tasks ?? tasks.filter((t) => t.status === 'paused').length;
  const archivedTasks = tasks.filter((t) => t.status === 'archived').length;
  const activeTasks = tasks.filter((t) => !['paused', 'archived', 'done'].includes(t.status)).length;
  const supervisedTasks = rs.supervised_tasks ?? tasks.filter((t) => t.supervise_enabled).length;
  const onlineAccounts = rs.online_accounts ?? rs.active_accounts ?? accounts.filter((a) => a.online).length;
  const nudgesToday = rs.nudges_today ?? tasks.reduce((s, t) => s + Number(t.nudges_today || 0), 0);

  return {
    ...raw,
    accounts,
    tasks,
    alerts: rawAlerts,
    events: rawEvents,
    sync_status: syncStatus,
    summary: {
      ...rs,
      total_accounts: rs.total_accounts ?? accounts.length,
      online_accounts: onlineAccounts,
      active_accounts: onlineAccounts,
      total_tasks: rs.total_tasks ?? tasks.length,
      active_tasks: activeTasks,
      working_tasks: workingTasks,
      idle_tasks: idleTasks,
      scheduled_tasks: scheduledTasks,
      blocked_tasks: blockedTasks,
      paused_tasks: pausedTasks,
      archived_tasks: archivedTasks,
      supervised_tasks: supervisedTasks,
      active_alerts: rs.active_alerts ?? rawAlerts.filter((x) => !x.acked_at).length,
      nudges_today: nudgesToday,
    },
  };
}

/**
 * Normalize raw /api/artifacts payload (where :4310 returns `projects` as an
 * object map `{ [slug]: {...} }`) into a clean sorted array for the UI & chat.
 */
export function normalizeArtifactsPayload(raw = {}, tasks = []) {
  const taskBySlug = new Map();
  for (const t of tasks) {
    if (t.slug && !taskBySlug.has(t.slug)) taskBySlug.set(t.slug, t);
  }

  let list = [];
  if (Array.isArray(raw.projects)) {
    list = raw.projects.map((p) => ({ ...p }));
  } else if (raw.projects && typeof raw.projects === 'object') {
    list = Object.entries(raw.projects).map(([slugKey, val]) => ({
      slug: val?.slug || slugKey,
      ...val,
    }));
  }

  const enriched = list.map((p) => {
    const slug = p.slug || '';
    const t = taskBySlug.get(slug);
    const entry = p.entry_point || 'index.html';
    return {
      ...p,
      slug,
      title: p.title || t?.title || slug,
      version: p.version || t?.current_version || 'latest',
      category: p.category || t?.category || (slug.startsWith('hungry-') ? 'hungry-studio' : 'general'),
      entry_point: entry,
      preview_path: p.preview_path || `/preview/${encodeURIComponent(slug)}/${entry}`,
      updated_at: p.extracted_at || p.updated_at || t?.updated_at || '',
    };
  });

  // Sort most recently updated first
  enriched.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));

  return {
    ...raw,
    projects: enriched,
  };
}

export function createAgentTeamClient(config) {
  const mock = createMockAgentTeam();
  let lastSource = config.agentTeamMode === 'mock' ? 'mock' : 'live';
  let lastLatencyMs = null;
  let lastOkAt = null;
  let lastError = '';
  let consecutiveFailures = 0;

  async function requestLive(method, pathWithQuery, body, timeoutMs = 4500) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const started = Date.now();
    try {
      const headers = { Accept: 'application/json' };
      const opts = { method, headers, signal: controller.signal };
      if (body !== undefined && method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      const res = await fetch(`${config.agentTeamApi}${pathWithQuery}`, opts);
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        throw new Error(`Upstream ${res.status}: ${txt.slice(0, 200)}`);
      }
      lastLatencyMs = Date.now() - started;
      lastOkAt = new Date().toISOString();
      lastError = '';
      consecutiveFailures = 0;
      lastSource = 'live';
      return await res.json();
    } catch (err) {
      lastLatencyMs = Date.now() - started;
      lastError = err.name === 'AbortError' ? `Upstream timeout (${timeoutMs}ms)` : err.message;
      consecutiveFailures += 1;
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function callWithFallback(method, pathWithQuery, body, mockFn, timeoutMs = 4500) {
    if (config.agentTeamMode === 'mock') {
      lastSource = 'mock';
      lastError = '';
      return { data: mockFn(), source: 'mock' };
    }
    try {
      const data = await requestLive(method, pathWithQuery, body, timeoutMs);
      return { data, source: 'live' };
    } catch (err) {
      if (config.agentTeamMode === 'live') {
        throw err;
      }
      lastSource = 'mock-fallback';
      return { data: mockFn(), source: 'mock-fallback', fallback_reason: lastError || err.message };
    }
  }

  async function probeUpstream() {
    if (config.agentTeamMode === 'mock') {
      lastSource = 'mock';
      return {
        ok: true,
        reachable: false,
        mode: 'mock',
        source: 'mock',
        latency_ms: 0,
        last_ok_at: lastOkAt,
        last_error: '',
        consecutive_failures: 0,
      };
    }
    try {
      await requestLive('GET', '/api/overview', undefined, 2500);
      return {
        ok: true,
        reachable: true,
        mode: config.agentTeamMode,
        source: 'live',
        latency_ms: lastLatencyMs,
        last_ok_at: lastOkAt,
        last_error: '',
        consecutive_failures: 0,
      };
    } catch (err) {
      lastSource = config.agentTeamMode === 'live' ? 'live-error' : 'mock-fallback';
      return {
        ok: false,
        reachable: false,
        mode: config.agentTeamMode,
        source: lastSource,
        latency_ms: lastLatencyMs,
        last_ok_at: lastOkAt,
        last_error: lastError || err.message,
        consecutive_failures: consecutiveFailures,
      };
    }
  }

  return {
    getSourceMode: () => lastSource,
    getDiagnostics: () => ({
      mode: config.agentTeamMode,
      source: lastSource,
      upstream_configured: Boolean(config.agentTeamApi),
      latency_ms: lastLatencyMs,
      last_ok_at: lastOkAt,
      last_error: lastError,
      consecutive_failures: consecutiveFailures,
    }),
    probeUpstream,
    async getOverview() {
      const res = await callWithFallback('GET', '/api/overview', undefined, () => mock.getOverview());
      return { ...res, data: normalizeOverviewPayload(res.data) };
    },
    async getAccounts() {
      const res = await callWithFallback('GET', '/api/accounts', undefined, () => mock.getAccounts());
      return res;
    },
    createAccount: (body) => callWithFallback('POST', '/api/accounts', body, () => mock.createAccount(body)),
    getTasks: () => callWithFallback('GET', '/api/tasks', undefined, () => mock.getTasks()),
    createTask: (body) => callWithFallback('POST', '/api/tasks', body, () => mock.createTask(body)),
    patchTask: (id, body) =>
      callWithFallback('PATCH', `/api/tasks/${encodeURIComponent(id)}`, body, () => mock.patchTask(id, body)),
    nudgeTask: (id, body) =>
      callWithFallback(
        'POST',
        `/api/tasks/${encodeURIComponent(id)}/nudge`,
        body || { force: true },
        () => mock.nudgeTask(id, body),
        35_000
      ),
    dispatchTask: (id, body) =>
      callWithFallback(
        'POST',
        `/api/tasks/${encodeURIComponent(id)}/dispatch`,
        body || {},
        () => mock.dispatchTask(id, body),
        45_000
      ),
    requestZip: (id) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/request-zip`, {}, () => mock.requestZip(id), 35_000),
    pullArtifact: (id, body) =>
      callWithFallback(
        'POST',
        `/api/tasks/${encodeURIComponent(id)}/pull-artifact`,
        body || { from_chrome: true, sync_mac1: false },
        () => mock.pullArtifact(id, body),
        60_000
      ),
    syncMac1: (id) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/sync-mac1`, { method: 'auto' }, () =>
        mock.syncMac1(id)
      ),
    handoffTask: (id, body) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/handoff`, body || {}, () =>
        mock.handoffTask(id, body)
      ),
    recommend: (title, category) => {
      const qs = new URLSearchParams({ title: title || '', category: category || '' }).toString();
      return callWithFallback('GET', `/api/schedule/recommend?${qs}`, undefined, () =>
        mock.recommend(title, category)
      );
    },
    triggerSync: () => callWithFallback('POST', '/api/sync', {}, () => mock.triggerSync(), 35_000),
    triggerWatchdogTick: () =>
      callWithFallback('POST', '/api/watchdog/tick', {}, () => mock.triggerWatchdogTick(), 30_000),
    async getArtifacts(tasks = []) {
      const res = await callWithFallback('GET', '/api/artifacts', undefined, () => mock.getArtifacts());
      return { ...res, data: normalizeArtifactsPayload(res.data, tasks) };
    },
    async getStorage() {
      return callWithFallback('GET', '/api/storage', undefined, () => ({
        disk: { avail_gib: 10.5, total_gib: 460, level: 'warn' },
        managed_storage: { daily_reviews_mb: 30, artifacts_mb: 190, handoffs_mb: 0 },
      }));
    },
    async fetchPreview(slug, entryPath = 'index.html') {
      const safeSlug = String(slug || '').replace(/[^a-zA-Z0-9._-]/g, '');
      const safeEntry = String(entryPath || 'index.html').replace(/^\/+/, '');
      if (config.agentTeamMode !== 'mock') {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const upstream = await fetch(`${config.agentTeamApi}/preview/${safeSlug}/${safeEntry}`, {
            signal: controller.signal,
          });
          if (upstream.ok) {
            const contentType = upstream.headers.get('content-type') || 'text/html; charset=utf-8';
            const buf = Buffer.from(await upstream.arrayBuffer());
            return { status: 200, contentType, body: buf, source: 'live' };
          }
        } catch {
          if (config.agentTeamMode === 'live') {
            return { status: 502, contentType: 'text/plain; charset=utf-8', body: Buffer.from('Preview upstream unavailable') };
          }
        } finally {
          clearTimeout(timer);
        }
      }
      return {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: Buffer.from(mock.renderMockPreview(safeSlug), 'utf8'),
        source: 'mock',
      };
    },
  };
}
