import { createMockAgentTeam } from './mock-agent-team.mjs';

export function createAgentTeamClient(config) {
  const mock = createMockAgentTeam();
  let lastSource = config.agentTeamMode === 'mock' ? 'mock' : 'live';
  let lastLatencyMs = null;
  let lastOkAt = null;
  let lastError = '';
  let consecutiveFailures = 0;

  async function requestLive(method, pathWithQuery, body, timeoutMs = 2500) {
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

  async function callWithFallback(method, pathWithQuery, body, mockFn) {
    if (config.agentTeamMode === 'mock') {
      lastSource = 'mock';
      lastError = '';
      return { data: mockFn(), source: 'mock' };
    }
    try {
      const data = await requestLive(method, pathWithQuery, body);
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
      await requestLive('GET', '/api/overview', undefined, 2000);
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
    getOverview: () => callWithFallback('GET', '/api/overview', undefined, () => mock.getOverview()),
    getAccounts: () => callWithFallback('GET', '/api/accounts', undefined, () => mock.getAccounts()),
    createAccount: (body) => callWithFallback('POST', '/api/accounts', body, () => mock.createAccount(body)),
    getTasks: () => callWithFallback('GET', '/api/tasks', undefined, () => mock.getTasks()),
    createTask: (body) => callWithFallback('POST', '/api/tasks', body, () => mock.createTask(body)),
    patchTask: (id, body) =>
      callWithFallback('PATCH', `/api/tasks/${encodeURIComponent(id)}`, body, () => mock.patchTask(id, body)),
    nudgeTask: (id, body) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/nudge`, body || { force: true }, () =>
        mock.nudgeTask(id, body)
      ),
    dispatchTask: (id, body) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/dispatch`, body || {}, () =>
        mock.dispatchTask(id, body)
      ),
    requestZip: (id) =>
      callWithFallback('POST', `/api/tasks/${encodeURIComponent(id)}/request-zip`, {}, () => mock.requestZip(id)),
    pullArtifact: (id, body) =>
      callWithFallback(
        'POST',
        `/api/tasks/${encodeURIComponent(id)}/pull-artifact`,
        body || { from_chrome: true, sync_mac1: true },
        () => mock.pullArtifact(id, body)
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
    triggerSync: () => callWithFallback('POST', '/api/sync', {}, () => mock.triggerSync()),
    triggerWatchdogTick: () =>
      callWithFallback('POST', '/api/watchdog/tick', {}, () => mock.triggerWatchdogTick()),
    getArtifacts: () => callWithFallback('GET', '/api/artifacts', undefined, () => mock.getArtifacts()),
    async fetchPreview(slug, entryPath = 'index.html') {
      const safeSlug = String(slug || '').replace(/[^a-zA-Z0-9._-]/g, '');
      const safeEntry = String(entryPath || 'index.html').replace(/^\/+/, '');
      if (config.agentTeamMode !== 'mock') {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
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
