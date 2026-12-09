const basePath = (window.__MUSE_BOT_CONFIG__ && window.__MUSE_BOT_CONFIG__.basePath) || '';

const state = {
  activeTab: 'dispatch',
  overview: null,
  artifacts: null,
  bridges: [],
  messages: [],
  isSending: false,
  selectedAgentId: null,
  agentFilter: 'all',
  agentSortIdle: false,
  agentQuery: '',
  agentTaskFilter: 'all',
  dashFilter: 'all',
  dashQuery: '',
  dashView: 'list',
  dashSort: 'recent',
  onlyUnsyncedProjects: false,
  dashModel: 'all',
  dashCategory: 'all',
  cmdHistory: [],
  cmdHistoryIdx: -1,
  eventFilter: 'all',
  chatFilter: '',
  pinnedCollapsed: false,
  customChips: [],
  autoRefresh: true,
  sseConnected: false,
};

const STATUS_META = {
  working: { label: '干活中', badge: 'badge-sky', dot: 'dot-blue' },
  idle: { label: '空闲', badge: 'badge-green', dot: 'dot-green' },
  scheduled: { label: '定时等待', badge: 'badge-amber', dot: 'dot-amber' },
  blocked: { label: '阻塞告警', badge: 'badge-red', dot: 'dot-red' },
};

let toastTimer = null;
let autoRefreshTimer = null;
let autoRefreshCountdown = 15;

function showToast(msg) {
  const el = document.getElementById('muse-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatRichText(str) {
  return esc(str)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="mono" style="font-size:12px;background:var(--muse-cream-deep);padding:1px 5px;border-radius:5px;">$1</code>');
}

async function apiFetch(path, opts = {}) {
  const res = await fetch(`${basePath}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 401) {
    window.location.href = `${basePath}/login`;
    throw new Error('Unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.tab-panel').forEach((el) => {
    el.classList.toggle('active', el.id === `panel-${tab}`);
  });
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  if (tab === 'agents' || tab === 'dashboard') {
    refreshOverview().catch(() => {});
  }
}

function jumpToAgent(agentId) {
  if (!agentId) return;
  switchTab('agents');
  openMobileDrawer(agentId);
}

function jumpToDispatchWithMention(displayName) {
  closeDrawer();
  switchTab('dispatch');
  const input = document.getElementById('dispatch-input');
  const handle = String(displayName || '').replace(/\s+/g, '');
  if (input) {
    input.value = `@${handle} `;
    input.focus();
  }
}

function syncAutoRefreshUi() {
  const deskBtn = document.getElementById('desktop-autorefresh-btn');
  if (deskBtn) {
    const modeLabel = state.sseConnected ? 'SSE 实时' : '15s 轮询';
    deskBtn.textContent = state.autoRefresh ? `自动同步：开 (${modeLabel})` : '自动同步：已暂停';
  }
  const mobBtn = document.getElementById('mobile-autorefresh-btn');
  if (mobBtn) {
    mobBtn.style.opacity = state.autoRefresh ? '1' : '0.6';
  }
}

let sseSource = null;
let sseRefreshDebounce = null;

function connectEventStream() {
  if (typeof EventSource === 'undefined') return;
  try {
    sseSource?.close();
    sseSource = new EventSource(`${basePath}/api/events/stream`);
    sseSource.addEventListener('connected', () => {
      state.sseConnected = true;
      loadCustomChips();
syncAutoRefreshUi();
    });
    sseSource.addEventListener('state_changed', () => {
      if (!state.autoRefresh || document.hidden || state.isSending) return;
      clearTimeout(sseRefreshDebounce);
      sseRefreshDebounce = setTimeout(() => {
        refreshOverview().catch(() => {});
      }, 250);
    });
    sseSource.onerror = () => {
      state.sseConnected = false;
      syncAutoRefreshUi();
    };
  } catch {
    state.sseConnected = false;
  }
}

function updateSyncTimeLabel() {
  const el = document.getElementById('dash-sync-time');
  if (!el || !state.overview) return;
  const syncPart = state.overview.sync_status?.last_sync_at
    ? `巡检 ${new Date(state.overview.sync_status.last_sync_at).toLocaleTimeString('zh-CN', { hour12: false })}`
    : '就绪';
  const livePart = !state.autoRefresh
    ? '已暂停'
    : state.sseConnected
    ? `SSE 实时 · ${autoRefreshCountdown}s`
    : `${autoRefreshCountdown}s 后刷新`;
  el.textContent = `${syncPart} · ${livePart}`;
}

function startAutoRefreshLoop() {
  clearInterval(autoRefreshTimer);
  autoRefreshCountdown = 15;
  autoRefreshTimer = setInterval(() => {
    if (!state.autoRefresh || document.hidden || state.isSending) {
      updateSyncTimeLabel();
      return;
    }
    autoRefreshCountdown -= 1;
    if (autoRefreshCountdown <= 0) {
      autoRefreshCountdown = 15;
      refreshOverview().catch(() => {});
    }
    updateSyncTimeLabel();
  }, 1000);
}

function updateNavBadges() {
  const s = state.overview?.summary || {};
  const sideAgents = document.getElementById('side-badge-agents');
  if (sideAgents) {
    sideAgents.textContent = `${s.online_accounts ?? 0}/${s.total_accounts ?? 0}`;
  }
  const blocked = s.blocked_tasks ?? 0;
  const sideBlocked = document.getElementById('side-badge-blocked');
  if (sideBlocked) {
    sideBlocked.textContent = String(blocked);
    sideBlocked.style.display = blocked > 0 ? 'inline-block' : 'none';
  }
  const mobAgents = document.getElementById('mobile-nav-agents-badge');
  if (mobAgents) {
    mobAgents.textContent = `${online}/${total}`;
    mobAgents.style.display = total > 0 ? 'inline-block' : 'none';
  }
  const mobAlert = document.getElementById('mobile-nav-alert-dot');
  if (mobAlert) {
    mobAlert.style.display = blocked > 0 ? 'block' : 'none';
  }
}

async function refreshOverview() {
  const [overview, artifacts, bridgesRes] = await Promise.all([
    apiFetch('/api/overview'),
    apiFetch('/api/artifacts'),
    apiFetch('/api/bridges'),
  ]);
  state.overview = overview;
  state.artifacts = artifacts;
  state.bridges = bridgesRes.bridges || [];

  const diag = overview._diagnostics || {};
  const isFallback = overview._source === 'mock-fallback';
  const srcText =
    overview._source === 'live'
      ? `Mac2 直连${diag.latency_ms != null ? ` (${diag.latency_ms}ms)` : ''}`
      : isFallback
      ? '降级 Mock'
      : '本地 Mock';
  const mob = document.getElementById('mobile-source-text');
  const side = document.getElementById('sidebar-source-badge');
  const dotCls = isFallback ? 'dot-amber' : 'dot-green';
  if (mob) mob.textContent = srcText;
  if (side) side.innerHTML = `<span class="dot ${dotCls}"></span><span>${esc(srcText)}</span>`;
  const banner = document.getElementById('upstream-fallback-banner');
  const bannerText = document.getElementById('fallback-banner-text');
  if (banner) {
    banner.style.display = isFallback ? 'flex' : 'none';
    if (isFallback && bannerText) {
      bannerText.textContent = `Mac2 实时 API 暂不可达（${diag.last_error || '连接超时'}），已降级为本地 Mock 演练`;
    }
  }

  if (!state.selectedAgentId && overview.accounts?.length) {
    state.selectedAgentId = overview.accounts[0].id;
  }

  updateNavBadges();
  renderAgents();
  renderAgentDetailViews();
  renderDashboard();
}

function welcomeMessage() {
  return {
    id: 'welcome-msg',
    role: 'assistant',
    text: 'Coke Muse Bot v030 已就绪。支持自然语言自动意图识别、多子任务拆解并一键派发、阻塞任务抢救与 @账号定向调度。',
    cards: [],
    meta: { intent_label: '就绪待命' },
  };
}

async function loadMessages() {
  const data = await apiFetch('/api/dispatch/messages');
  state.messages = data.messages || [];
  if (state.messages.length === 0) {
    state.messages = [welcomeMessage()];
  }
  renderChatStream();
}

function renderCard(msgId, card) {
  const isDone = card.status === 'completed';
  const REPEATABLE_ACTIONS = new Set(['nudge_task', 'batch_nudge', 'sync_chrome', 'watchdog_tick', 'pull_artifact']);
  const actionsHtml = (card.actions || [])
    .map((act) => {
      if (act.action === 'open_preview' && act.url) {
        return `<a class="btn btn-sm btn-${act.kind || 'primary'}" href="${esc(act.url)}" target="_blank" rel="noopener">${esc(act.label)}</a>`;
      }
      const canRerun = isDone && REPEATABLE_ACTIONS.has(act.action);
      const labelText = canRerun ? `↻ 再次执行 · ${act.label}` : act.label;
      return `<button type="button" class="btn btn-sm btn-${canRerun ? 'ghost' : act.kind || 'secondary'}" data-card-action='${esc(
        JSON.stringify({ message_id: msgId, card_id: card.id, action_payload: act })
      )}' ${isDone && !canRerun ? 'disabled' : ''}>${esc(labelText)}</button>`;
    })
    .join('');

  let bodyHtml = '';
  if (card.type === 'team_overview') {
    bodyHtml = `<div class="mini-list">${(card.accounts || [])
      .map(
        (a) =>
          `<button type="button" class="mini-item mini-item-btn" data-jump-agent="${esc(a.id)}">
            <span><span class="dot ${a.online ? 'dot-green' : 'dot-red'}"></span> ${esc(a.display_name)}</span>
            <span class="mono">${a.total_tasks ?? a.active_tasks}/${a.max_concurrent_tasks} · ${esc(a.primary_version || a.model)} ↗</span>
          </button>`
      )
      .join('')}</div>`;
  } else if (card.type === 'task_plan') {
    bodyHtml = `<div class="mini-list">${(card.items || [])
      .map((it, idx) => {
        const checked = it.selected !== false;
        return `
        <div class="plan-item ${checked ? '' : 'unchecked'}">
          <div class="plan-item-head">
            <label class="plan-check-label">
              <input type="checkbox" data-plan-toggle="${esc(msgId)}|${esc(card.id)}|${idx}" ${checked ? 'checked' : ''} ${isDone ? 'disabled' : ''} />
              <span>${idx + 1}. ${esc(it.title)}</span>
            </label>
            <span class="badge badge-sky">${esc(it.category)}</span>
          </div>
          <div class="plan-item-meta">
            ${
              isDone
                ? `<span class="mono">分配至：${esc(it.account_name)} (${esc(it.model)} · 负载 ${esc(it.load)})</span>`
                : `<select class="input" data-plan-account="${esc(msgId)}|${esc(card.id)}|${idx}" aria-label="选择子任务目标账号" style="width:auto;max-width:210px;padding:3px 7px;font-size:11px;">
                    ${(state.overview?.accounts || [])
                      .filter((a) => a.online || a.id === it.account_id)
                      .map(
                        (a) =>
                          `<option value="${esc(a.id)}" ${a.id === it.account_id ? 'selected' : ''}>${esc(a.display_name)} (${a.total_tasks || 0}/${a.max_concurrent_tasks || 4})</option>`
                      )
                      .join('')}
                  </select>`
            }
            <button type="button" class="btn btn-ghost btn-sm" style="min-height:24px;padding:2px 8px;font-size:11px;" data-jump-agent="${esc(it.account_id)}">看上下文</button>
          </div>
        </div>
      `;
      })
      .join('')}</div>${
      isDone
        ? ''
        : `<div class="rename-inline-row" style="margin-top:8px;">
            <input type="text" class="input" data-plan-add-input="${esc(msgId)}|${esc(card.id)}" placeholder="临时追加一条子任务..." />
            <button type="button" class="btn btn-secondary btn-sm" style="min-height:28px;padding:3px 10px;font-size:12px;" data-plan-add-btn="${esc(msgId)}|${esc(card.id)}">+ 追加</button>
          </div>`
    }`;
  } else if (card.type === 'batch_nudge') {
    bodyHtml = `<div class="mini-list">${(card.items || [])
      .map(
        (it) =>
          `<div class="mini-item"><span>${esc(it.title)}</span><span class="mono">${esc(it.version)}</span></div>`
      )
      .join('')}</div>`;
  } else if (card.type === 'account_recommend') {
    const acc = card.account || {};
    bodyHtml = `
      <div class="action-card-sub">推荐账号：<strong class="mono">${esc(acc.display_name || acc.email || '')}</strong> · 负载 ${acc.total_tasks ?? 0}/${acc.max_concurrent_tasks ?? 4}</div>
      <div class="mini-item"><span>拟派发任务：${esc(card.proposed_title)}</span><span class="badge badge-sky">${esc(card.category)}</span></div>
      ${card.has_duplicate_risk ? '<div class="alert-error" style="margin-top:8px;">提示：检测到相似标题任务，请确认是否继续派发。</div>' : ''}
    `;
  } else if (card.type === 'artifacts_gallery') {
    bodyHtml = `<div class="mini-list">${(card.items || [])
      .map(
        (pr) => `
        <div class="artifact-row">
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(pr.title)}</div>
            <div class="mono" style="font-size:11px;color:var(--muse-muted);margin-top:2px;">${esc(pr.version)} · ${pr.synced_mac1 ? '已同步 Mac1' : '待同步 Mac1'}</div>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0;">
            ${pr.task_id ? `<button type="button" class="btn btn-secondary btn-sm" style="min-height:28px;padding:3px 9px;font-size:12px;" data-gallery-pull="${esc(pr.task_id)}">${pr.synced_mac1 ? '重新拉取' : '同步 Mac1'}</button>` : ''}
            <a class="btn btn-primary btn-sm" style="min-height:28px;padding:3px 9px;font-size:12px;" href="${esc(pr.preview_url)}" target="_blank" rel="noopener">体验 ↗</a>
          </div>
        </div>
      `
      )
      .join('')}</div>`;
  } else {
    bodyHtml = `
      ${card.subtitle ? `<div class="action-card-sub">${esc(card.subtitle)}</div>` : ''}
      ${card.detail ? `<div style="font-size:13px;color:#374151;line-height:1.5;">${esc(card.detail)}</div>` : ''}
    `;
  }

  const isPinned = Boolean(card.pinned);
  return `
    <div class="action-card" id="card-${esc(card.id)}" data-card-type="${esc(card.type)}">
      <div class="action-card-head">
        <span class="action-card-title">${esc(card.title)}</span>
        <span class="card-head-right">
          ${isDone ? '<span class="badge badge-green">已执行</span>' : ''}
          <button type="button" class="card-pin-btn ${isPinned ? 'pinned' : ''}" data-pin-card="${esc(msgId)}|${esc(card.id)}|${isPinned ? '0' : '1'}">${isPinned ? '已置顶' : '置顶'}</button>
        </span>
      </div>
      ${bodyHtml}
      ${card.executed_note ? `<div class="badge badge-green" style="margin-top:8px;">${esc(card.executed_note)}</div>` : ''}
      ${actionsHtml ? `<div class="action-card-actions">${actionsHtml}</div>` : ''}
    </div>
  `;
}

function renderPinnedBar() {
  const bar = document.getElementById('pinned-cards-bar');
  if (!bar) return;
  const pinned = [];
  for (const m of state.messages) {
    for (const c of m.cards || []) {
      if (c.pinned) pinned.push({ msgId: m.id, card: c });
    }
  }
  if (pinned.length === 0) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  bar.style.display = 'flex';
  const toggleLabel = state.pinnedCollapsed ? `展开 (${pinned.length})` : '收起';
  const pillsHtml = state.pinnedCollapsed
    ? ''
    : pinned
        .map(
          ({ card }) =>
            `<button type="button" class="pinned-pill" data-scroll-card="${esc(card.id)}">${esc(card.title.slice(0, 18))}</button>`
        )
        .join('');
  bar.innerHTML =
    `<button type="button" class="pinned-pill" data-toggle-pinned-bar="1" style="font-weight:700;">📌 置顶 · ${toggleLabel}</button>` +
    pillsHtml;
}

function renderChatStream() {
  renderPinnedBar();
  const el = document.getElementById('chat-stream');
  const filterQ = state.chatFilter.trim().toLowerCase();
  const visibleMessages = filterQ
    ? state.messages.filter(
        (m) =>
          String(m.text || '').toLowerCase().includes(filterQ) ||
          (m.cards || []).some((c) => JSON.stringify(c).toLowerCase().includes(filterQ))
      )
    : state.messages;
  const countEl = document.getElementById('chat-msg-count');
  if (countEl) {
    const total = state.messages.filter((m) => m.id !== 'welcome-msg').length;
    const shown = visibleMessages.filter((m) => m.id !== 'welcome-msg').length;
    countEl.textContent = filterQ ? `${shown}/${total} 条` : `${total} 条`;
  }
  const msgsHtml = visibleMessages
    .map(
      (m) => `
      <div class="msg-row ${m.role === 'user' ? 'user' : 'assistant'}">
        <div class="bubble-meta-row">
          ${m.role === 'assistant' && m.meta?.intent_label ? `<span class="intent-tag">意图识别 · ${esc(m.meta.intent_label)}</span>` : ''}
          ${m.role === 'user' ? `<button type="button" class="bubble-copy-btn" data-edit-cmd="${esc(m.text)}">编辑重发</button>` : ''}
          ${m.id !== 'welcome-msg' ? `<button type="button" class="bubble-copy-btn" data-copy-text="${esc(m.text)}">复制</button>` : ''}
        </div>
        <div class="bubble">${formatRichText(m.text)}</div>
        ${(m.cards || []).map((c) => renderCard(m.id, c)).join('')}
      </div>
    `
    )
    .join('');

  const typingHtml = state.isSending
    ? `<div class="msg-row assistant"><div class="bubble typing-bubble"><span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span></div></div>`
    : '';

  el.innerHTML = msgsHtml + typingHtml;
  el.scrollTop = el.scrollHeight;
}

function loadCmdHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem('muse_bot_cmd_history') || '[]');
    if (Array.isArray(raw)) state.cmdHistory = raw.slice(0, 20);
  } catch {
    state.cmdHistory = [];
  }
}

function pushCmdHistory(cmd) {
  state.cmdHistory = [cmd, ...state.cmdHistory.filter((c) => c !== cmd)].slice(0, 20);
  state.cmdHistoryIdx = -1;
  try {
    localStorage.setItem('muse_bot_cmd_history', JSON.stringify(state.cmdHistory));
  } catch {}
}

loadCmdHistory();

async function sendDispatchMessage(text) {
  const trimmed = text.trim();
  if (!trimmed || state.isSending) return;
  pushCmdHistory(trimmed);
  const input = document.getElementById('dispatch-input');
  const btn = document.getElementById('dispatch-send');
  input.value = '';
  btn.disabled = true;
  state.isSending = true;
  state.messages = state.messages.filter((m) => m.id !== 'welcome-msg');
  state.messages.push({ id: `tmp-${Date.now()}`, role: 'user', text: trimmed, cards: [] });
  renderChatStream();

  try {
    const res = await apiFetch('/api/dispatch/send', {
      method: 'POST',
      body: JSON.stringify({ text: trimmed }),
    });
    state.messages.pop();
    state.messages.push(res.user_message, res.assistant_message);
    refreshOverview().catch(() => {});
  } finally {
    state.isSending = false;
    btn.disabled = false;
    renderChatStream();
  }
}

function renderAgents() {
  const grid = document.getElementById('agents-grid');
  if (!state.overview) return;
  const offlineCount = (state.overview.accounts || []).filter((a) => !a.online).length;
  const offPill = document.querySelector('#agents-filter-pills [data-agent-filter="offline"]');
  if (offPill) {
    offPill.textContent = offlineCount > 0 ? `离线 (${offlineCount})` : '离线';
  }
  const aq = state.agentQuery.trim().toLowerCase();
  const accounts = (state.overview.accounts || []).filter((acc) => {
    if (state.agentFilter === 'online' && !acc.online) return false;
    if (state.agentFilter === 'offline' && acc.online) return false;
    if (state.agentFilter === 'busy' && (acc.total_tasks || 0) < 2) return false;
    if (aq) {
      const hay = `${acc.display_name || ''} ${acc.email || ''} ${acc.chrome_profile || ''} ${acc.default_model || ''} ${acc.primary_task?.title || ''}`.toLowerCase();
      if (!hay.includes(aq)) return false;
    }
    return true;
  });
  if (state.agentSortIdle) {
    accounts.sort((a, b) => {
      if (Boolean(a.online) !== Boolean(b.online)) return a.online ? -1 : 1;
      const rA = (a.total_tasks || 0) / (a.max_concurrent_tasks || 4);
      const rB = (b.total_tasks || 0) / (b.max_concurrent_tasks || 4);
      return rA - rB;
    });
  }
  grid.innerHTML =
    accounts
      .map((acc) => {
        const pct = Math.min(100, Math.round(((acc.total_tasks || 0) / (acc.max_concurrent_tasks || 4)) * 100));
        const pTask = acc.primary_task;
        return `
        <button type="button" class="agent-card ${state.selectedAgentId === acc.id ? 'selected' : ''}" data-agent-id="${esc(acc.id)}">
          <div class="agent-top">
            <div class="agent-name-row">
              <span class="dot ${acc.online ? 'dot-green' : 'dot-red'}"></span>
              <span>${esc(acc.display_name)}</span>
            </div>
            <span class="badge badge-sky">${esc(acc.default_model)}</span>
          </div>
          <div class="mono" style="font-size:12px;color:var(--muse-muted);margin-top:4px;">${esc(acc.email)} · ${esc(acc.chrome_profile || acc.provider)}</div>
          <div class="load-bar"><div class="load-fill" style="width:${pct}%"></div></div>
          <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--muse-muted);">
            <span>负载 ${acc.total_tasks || 0}/${acc.max_concurrent_tasks || 4} · 监工 ${(state.overview.tasks || []).filter((t) => t.account_id === acc.id && t.supervise_enabled).length}</span>
            <span class="mono">${esc(pTask?.version || acc.plan)}</span>
          </div>
          <div style="margin-top:8px;font-size:13px;font-weight:600;color:var(--muse-ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
            ${esc(pTask ? pTask.title : '空闲待命中')}
          </div>
        </button>
      `;
      })
      .join('') || '<div class="kpi-card">无匹配账号</div>';
}

function buildAgentDetailHtml(acc) {
  const tasks = (state.overview.tasks || []).filter((t) => t.account_id === acc.id);
  const taskIds = new Set(tasks.map((t) => t.id));
  const totalNudges = tasks.reduce((sum, t) => sum + (t.nudges_today || 0), 0);
  const otherAccounts = (state.overview.accounts || [])
    .filter((a) => a.id !== acc.id && a.online)
    .sort((a, b) => (a.total_tasks || 0) - (b.total_tasks || 0));

  const contextHtml = `
    <div class="agent-context-card" data-agent-context="${esc(acc.id)}">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="badge ${acc.online ? 'badge-green' : 'badge-red'}">${acc.online ? '在线就绪' : '离线熔断'} · ${esc(acc.chrome_profile || acc.provider)}</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-ghost btn-sm" style="min-height:26px;padding:2px 9px;font-size:11px;" data-mention-agent="${esc(acc.display_name)}">在对话流 @Ta</button>
          <button type="button" class="btn btn-ghost btn-sm" style="min-height:26px;padding:2px 9px;font-size:11px;" data-toggle-account-online="${esc(acc.id)}" data-next-online="${acc.online ? '0' : '1'}">${acc.online ? '置离线' : '恢复上线'}</button>
          ${
            tasks.length
              ? `<button type="button" class="btn btn-sentinel btn-sm" style="min-height:26px;padding:2px 9px;font-size:11px;" data-account-supervise-all="${esc(acc.id)}" data-next-sup="${tasks.every((t) => t.supervise_enabled) ? '0' : '1'}">${tasks.every((t) => t.supervise_enabled) ? '全关监工' : '全开监工'}</button>`
              : ''
          }
          ${
            tasks.filter((t) => t.status === 'idle').length
              ? `<button type="button" class="btn btn-secondary btn-sm" style="min-height:28px;padding:3px 9px;font-size:12px;" data-account-nudge-idle="${esc(acc.id)}">⚡ 推空闲 (${tasks.filter((t) => t.status === 'idle').length})</button>`
              : ''
          }
          <button type="button" class="btn btn-ghost btn-sm" style="min-height:28px;padding:3px 9px;font-size:12px;" data-copy-agent-summary="${esc(acc.id)}">复制摘要</button>
        </div>
      </div>
      ${
        !acc.online
          ? `<div class="offline-recover-box">
              <strong>离线重登指引</strong>：请在 Mac2 Chrome 打开 <code>${esc(acc.chrome_profile || '对应 Profile')}</code> 重新登录 <code>${esc(acc.email)}</code>，完成后点击下方按钮恢复调度。
              <div style="margin-top:8px;">
                <button type="button" class="btn btn-primary btn-sm" data-toggle-account-online="${esc(acc.id)}" data-next-online="1">标记已重登上线</button>
              </div>
            </div>`
          : ''
      }
      ${acc.notes ? `<div style="font-size:12px;color:#374151;margin-top:7px;">专长上下文：${esc(acc.notes)}</div>` : ''}
      <div class="context-grid">
        <div class="context-stat">
          <div class="context-stat-label">实时负载 / 上限</div>
          <div class="context-stat-val mono">${acc.total_tasks || 0} / ${acc.max_concurrent_tasks || 4}</div>
        </div>
        <div class="context-stat">
          <div class="context-stat-label">今日续推 / 模型</div>
          <div class="context-stat-val mono">${totalNudges} 次 · ${esc(acc.default_model)}</div>
        </div>
        <div class="context-stat">
          <div class="context-stat-label">任务状态分布</div>
          <div class="context-stat-val mono">活 ${tasks.filter((t) => t.status === 'working').length} · 闲 ${tasks.filter((t) => t.status === 'idle').length} · 阻 ${tasks.filter((t) => t.status === 'blocked').length}</div>
        </div>
        <div class="context-stat">
          <div class="context-stat-label">最近活跃</div>
          <div class="context-stat-val mono">${tasks[0]?.updated_at ? new Date(tasks[0].updated_at).toLocaleTimeString('zh-CN', { hour12: false }) : '待命'}</div>
        </div>
      </div>
    </div>
  `;

  const visibleAgentTasks = tasks.filter((t) => {
    if (state.agentTaskFilter === 'active') return t.status === 'working' || t.status === 'scheduled';
    if (state.agentTaskFilter === 'idle') return t.status === 'idle' || t.status === 'blocked';
    return true;
  });
  const taskFilterHtml =
    tasks.length >= 2
      ? `<div class="filter-pills" style="margin:6px 0 8px;">
          <button type="button" class="pill-btn ${state.agentTaskFilter === 'all' ? 'active' : ''}" data-agent-task-filter="all">全部 (${tasks.length})</button>
          <button type="button" class="pill-btn ${state.agentTaskFilter === 'active' ? 'active' : ''}" data-agent-task-filter="active">活跃 (${tasks.filter((t) => t.status === 'working' || t.status === 'scheduled').length})</button>
          <button type="button" class="pill-btn ${state.agentTaskFilter === 'idle' ? 'active' : ''}" data-agent-task-filter="idle">空闲/阻塞 (${tasks.filter((t) => t.status === 'idle' || t.status === 'blocked').length})</button>
        </div>`
      : '';
  const tasksHtml = visibleAgentTasks.length
    ? taskFilterHtml +
      visibleAgentTasks
        .map((t) => {
          const meta = STATUS_META[t.status] || { label: t.status, badge: 'badge-gray' };
          const previewUrl = t.slug ? `${basePath}/preview/${encodeURIComponent(t.slug)}/${t.entry || 'index.html'}` : '';
          const handoffOptions = otherAccounts
            .map((oa) => `<option value="${esc(oa.id)}">${esc(oa.display_name)} (${oa.total_tasks || 0}/${oa.max_concurrent_tasks || 4})</option>`)
            .join('');
          return `
            <div class="task-card" data-task-id="${esc(t.id)}">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                <strong style="font-size:14px;">${esc(t.title)}</strong>
                <span style="display:inline-flex;align-items:center;gap:4px;flex-shrink:0;">
                  <span class="badge badge-gray">${esc(t.category || 'general')}</span>
                  <span class="badge ${meta.badge}">${meta.label} · ${esc(t.version)}</span>
                </span>
              </div>
              <div style="font-size:12px;color:#4B5563;margin-top:6px;line-height:1.5;">${esc(t.summary || t.target_goal)}</div>
              <label class="switch-row">
                <span>自动监工（Watchdog）</span>
                <input type="checkbox" data-toggle-supervise="${esc(t.id)}" ${t.supervise_enabled ? 'checked' : ''} />
              </label>
              <div class="action-card-actions">
                <button type="button" class="btn btn-secondary btn-sm" data-task-nudge="${esc(t.id)}">推一下</button>
                <button type="button" class="btn btn-secondary btn-sm" data-task-pull="${esc(t.id)}">拉取同步</button>
                <button type="button" class="btn btn-ghost btn-sm" data-task-zip="${esc(t.id)}">打包 Zip</button>
                <button type="button" class="btn btn-ghost btn-sm" data-task-rename-toggle="${esc(t.id)}">✏️ 编辑</button>
                ${previewUrl ? `<a class="btn btn-primary btn-sm" href="${esc(previewUrl)}" target="_blank" rel="noopener">体验 ↗</a>` : ''}
              </div>
              <div class="rename-inline-row edit-stack" data-rename-box="${esc(t.id)}" style="display:none;">
                <input type="text" class="input" data-rename-input="${esc(t.id)}" value="${esc(t.title)}" placeholder="任务标题..." />
                <input type="text" class="input" data-goal-input="${esc(t.id)}" value="${esc(t.target_goal || '')}" placeholder="任务目标描述（target_goal）..." />
                <div class="edit-stack-foot">
                  <select class="input" data-category-input="${esc(t.id)}" style="width:auto;min-width:110px;padding:5px 8px;font-size:12px;">
                    ${['game', 'research', 'code', 'product', 'ops', 'general']
                      .map((c) => `<option value="${c}" ${t.category === c ? 'selected' : ''}>${c}</option>`)
                      .join('')}
                  </select>
                  <button type="button" class="btn btn-primary btn-sm" style="min-height:28px;padding:3px 10px;font-size:12px;" data-task-rename-save="${esc(t.id)}">保存修改</button>
                </div>
              </div>
              <div class="custom-nudge-row">
                <input type="text" class="input custom-nudge-input" data-custom-nudge-input="${esc(t.id)}" placeholder="自定义续推指令（留空则默认续推）..." />
                <button type="button" class="btn btn-sentinel btn-sm" data-task-custom-nudge="${esc(t.id)}">发送续推</button>
              </div>
              <div class="watchdog-inline-row">
                <span>空闲阈值</span>
                <input type="number" min="1" max="120" class="input watchdog-num-input" data-wd-idle="${esc(t.id)}" value="${Number(t.idle_threshold_min || 5)}" aria-label="空闲阈值分钟" />
                <span>分 · 冷却</span>
                <input type="number" min="5" max="240" class="input watchdog-num-input" data-wd-cool="${esc(t.id)}" value="${Number(t.cooldown_min || 30)}" aria-label="冷却时间分钟" />
                <span>分</span>
                <button type="button" class="btn btn-ghost btn-sm" style="min-height:28px;padding:2px 9px;font-size:12px;" data-task-save-wd="${esc(t.id)}">保存监工参数</button>
              </div>
              ${
                otherAccounts.length
                  ? `<div class="handoff-row">
                      <select class="input handoff-select" data-handoff-select="${esc(t.id)}" aria-label="选择跨号续接目标账号">
                        ${handoffOptions}
                      </select>
                      <button type="button" class="btn btn-ghost btn-sm" data-task-handoff="${esc(t.id)}">跨号续接</button>
                    </div>`
                  : ''
              }
            </div>
          `;
        })
        .join('')
    : taskFilterHtml + '<div class="task-card">当前筛选条件下暂无任务，可切换筛选或在下方直接派发。</div>';

  const agentEvents = [...(state.overview.events || []), ...(state.overview.audit_events || [])]
    .filter(
      (ev) =>
        ev.account_id === acc.id ||
        ev.target === acc.id ||
        (ev.task_id && taskIds.has(ev.task_id)) ||
        (ev.target && taskIds.has(ev.target))
    )
    .slice(0, 6);

  const timelineHtml = `
    <div class="agent-timeline">
      <div class="timeline-title">专属状态时间线（最近 ${agentEvents.length} 条）</div>
      ${
        agentEvents.length
          ? agentEvents
              .map(
                (ev) => `
              <div class="timeline-item">
                <span>${esc(ev.message || ev.detail)}</span>
                <span class="mono" style="color:var(--muse-muted);flex-shrink:0;">${new Date(ev.created_at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
              </div>
            `
              )
              .join('')
          : '<div style="font-size:12px;color:var(--muse-muted);">暂无专属事件记录</div>'
      }
    </div>
  `;

  return `
    ${contextHtml}
    ${tasksHtml}
    <form class="task-card drawer-dispatch-form" data-agent-target="${esc(acc.id)}" style="background:var(--muse-paper);margin-top:14px;">
      <div style="font-weight:700;font-size:14px;margin-bottom:8px;">直接向 ${esc(acc.display_name)} 派发新任务</div>
      <input class="input new-task-title" type="text" placeholder="任务标题（如：新像素关卡原型）" required style="margin-bottom:8px;font-size:14px;padding:9px 12px;" />
      <div style="display:flex;gap:8px;margin-bottom:8px;">
        <select class="input new-task-category" style="font-size:13px;padding:8px 10px;">
          <option value="game">游戏 (game)</option>
          <option value="research">调研 (research)</option>
          <option value="code">代码 (code)</option>
          <option value="general">通用 (general)</option>
        </select>
        <button type="submit" class="btn btn-primary btn-sm">立即派发</button>
      </div>
    </form>
    ${timelineHtml}
  `;
}

function renderAgentDetailViews() {
  if (!state.overview || !state.selectedAgentId) return;
  const acc = (state.overview.accounts || []).find((a) => a.id === state.selectedAgentId);
  if (!acc) return;

  const html = buildAgentDetailHtml(acc);

  // Desktop split-pane right side
  const deskPane = document.getElementById('desktop-agent-detail');
  if (deskPane) {
    deskPane.innerHTML = `
      <div style="margin-bottom:10px;">
        <h3 style="margin:0;font-size:17px;">${esc(acc.display_name)}</h3>
        <div class="mono" style="font-size:12px;color:var(--muse-muted);margin-top:2px;">${esc(acc.email)} · ${esc(acc.default_model)} · ${acc.online ? '在线' : '离线'}</div>
      </div>
      ${html}
    `;
  }

  // Mobile sheet body
  document.getElementById('drawer-agent-title').textContent = acc.display_name;
  document.getElementById('drawer-agent-sub').textContent = `${acc.email} · ${acc.default_model} · ${acc.online ? '在线' : '离线'}`;
  document.getElementById('drawer-detail-body').innerHTML = html;
}

function openMobileDrawer(agentId) {
  state.selectedAgentId = agentId;
  renderAgents();
  renderAgentDetailViews();
  if (window.innerWidth < 900) {
    const drawer = document.getElementById('agent-drawer');
    drawer.classList.add('open');
    drawer.setAttribute('aria-hidden', 'false');
  }
}

function closeDrawer() {
  const drawer = document.getElementById('agent-drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
}

function setDashFilter(filter) {
  state.dashFilter = filter;
  document.querySelectorAll('#dash-filters .pill-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === filter);
  });
  renderDashboard();
}

function renderDashboard() {
  if (!state.overview) return;
  const s = state.overview.summary || {};
  const accNameMap = new Map((state.overview.accounts || []).map((a) => [a.id, a.display_name]));

  updateSyncTimeLabel();

  document.getElementById('kpi-grid').innerHTML = `
    <button type="button" class="kpi-card kpi-card-clickable" data-kpi-filter="all">
      <div class="kpi-label">在线 Agent</div>
      <div class="kpi-val">${s.online_accounts ?? 0}/${s.total_accounts ?? 0}</div>
    </button>
    <button type="button" class="kpi-card kpi-card-clickable" data-kpi-filter="working">
      <div class="kpi-label">干活中</div>
      <div class="kpi-val" style="color:var(--muse-cobalt);">${s.working_tasks ?? 0}</div>
    </button>
    <button type="button" class="kpi-card kpi-card-clickable" data-kpi-filter="idle">
      <div class="kpi-label">空闲待推</div>
      <div class="kpi-val" style="color:var(--muse-green);">${s.idle_tasks ?? 0}</div>
    </button>
    <button type="button" class="kpi-card kpi-card-clickable" data-kpi-filter="${(s.blocked_tasks ?? 0) > 0 ? 'blocked' : 'scheduled'}">
      <div class="kpi-label">定时 / 阻塞</div>
      <div class="kpi-val">${s.scheduled_tasks ?? 0} / <span style="color:var(--muse-red);">${s.blocked_tasks ?? 0}</span></div>
    </button>
    <div class="kpi-card">
      <div class="kpi-label">今日总续推</div>
      <div class="kpi-val">${s.nudges_today ?? 0}</div>
    </div>
  `;

  // v013: 9-Account Load Heatmap & Recent Latency Sparkbar
  const teleEl = document.getElementById('dash-telemetry-bar');
  if (teleEl) {
    const accList = state.overview.accounts || [];
    const heatHtml = accList
      .map((a) => {
        const ratio = (a.total_tasks || 0) / (a.max_concurrent_tasks || 4);
        const cls = !a.online ? 'heat-offline' : ratio >= 0.75 ? 'heat-busy' : a.active_tasks > 0 ? 'heat-active' : 'heat-idle';
        const shortName = String(a.display_name || a.id).replace(/^Gemini\s+Pro\s*/i, 'G#').replace(/^#/, 'G#');
        return `<button type="button" class="heat-pill ${cls}" data-heat-agent="${esc(a.id)}" title="${esc(a.display_name)} · 负载 ${a.total_tasks || 0}/${a.max_concurrent_tasks || 4}">${esc(shortName)} <span class="mono">${a.total_tasks || 0}/${a.max_concurrent_tasks || 4}</span></button>`;
      })
      .join('');
    const hist = state.overview._diagnostics?.latency_history || [];
    const maxLat = Math.max(20, ...hist.map((h) => Number(h.latency_ms) || 0));
    const avgLat = hist.length ? Math.round(hist.reduce((acc, h) => acc + (Number(h.latency_ms) || 0), 0) / hist.length) : 0;
    const sparkHtml = hist.length
      ? hist
          .map((h) => {
            const pct = Math.max(18, Math.min(100, Math.round(((Number(h.latency_ms) || 1) / maxLat) * 100)));
            return `<span class="spark-bar ${h.ok ? '' : 'spark-err'}" style="height:${pct}%;" title="${esc(h.source)} · ${h.latency_ms}ms"></span>`;
          })
          .join('')
      : '<span class="mono" style="font-size:11px;color:var(--muse-muted);">等待巡检采样</span>';
    teleEl.innerHTML = `
      <div class="telemetry-row">
        <span class="telemetry-label">账号负载热力（点击直达上下文）</span>
        <span class="mono" style="font-size:11px;color:var(--muse-muted);">近 ${hist.length} 次均延迟 ${avgLat}ms</span>
      </div>
      <div class="telemetry-row">
        <div class="heatmap-strip">${heatHtml}</div>
        <div class="spark-strip" aria-label="巡检延迟趋势">${sparkHtml}</div>
      </div>
    `;
  }

  const resetBtn = document.getElementById('btn-dash-reset-filters');
  if (resetBtn) {
    const hasActiveFilter =
      state.dashFilter !== 'all' ||
      state.dashModel !== 'all' ||
      state.dashCategory !== 'all' ||
      state.eventFilter !== 'all' ||
      Boolean(state.dashQuery.trim());
    resetBtn.style.display = hasActiveFilter ? 'inline-flex' : 'none';
  }

  const q = state.dashQuery.trim().toLowerCase();
  const filteredTasks = (state.overview.tasks || []).filter((t) => {
    if (state.dashFilter !== 'all' && t.status !== state.dashFilter) return false;
    if (state.dashModel !== 'all' && String(t.model || '') !== state.dashModel) return false;
    if (state.dashCategory !== 'all' && String(t.category || '') !== state.dashCategory) return false;
    const accName = (accNameMap.get(t.account_id) || t.account_id).toLowerCase();
    if (q && !t.title.toLowerCase().includes(q) && !String(t.account_id).toLowerCase().includes(q) && !accName.includes(q)) {
      return false;
    }
    return true;
  });

  const STATUS_RANK = { blocked: 0, idle: 1, working: 2, scheduled: 3 };
  filteredTasks.sort((a, b) => {
    if (state.dashSort === 'alert') {
      const ra = STATUS_RANK[a.status] ?? 9;
      const rb = STATUS_RANK[b.status] ?? 9;
      if (ra !== rb) return ra - rb;
    }
    return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
  });

  const tasksContainer = document.getElementById('dash-tasks-list');
  if (state.dashView === 'swimlane') {
    tasksContainer.className = 'swimlane-grid';
    const byAcc = new Map();
    for (const t of filteredTasks) {
      if (!byAcc.has(t.account_id)) byAcc.set(t.account_id, []);
      byAcc.get(t.account_id).push(t);
    }
    const accLookup = new Map((state.overview.accounts || []).map((a) => [a.id, a]));
    tasksContainer.innerHTML =
      Array.from(byAcc.entries())
        .map(([accId, accTasks]) => {
          const acc = accLookup.get(accId);
          return `
          <div class="swimlane-card" data-swimlane-acc="${esc(accId)}">
            <div class="swimlane-head">
              <div style="display:flex;align-items:center;gap:6px;min-width:0;">
                <span class="dot ${acc?.online ? 'dot-green' : 'dot-red'}"></span>
                <strong style="font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(acc?.display_name || accId)}</strong>
                <span class="mono" style="font-size:11px;color:var(--muse-muted);">${acc?.total_tasks ?? accTasks.length}/${acc?.max_concurrent_tasks ?? 4}</span>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" style="min-height:26px;padding:2px 8px;font-size:11px;" data-dash-open-agent="${esc(accId)}">上下文</button>
            </div>
            ${accTasks
              .map((t) => {
                const meta = STATUS_META[t.status] || { label: t.status, badge: 'badge-gray' };
                return `
                <div class="swimlane-task-row">
                  <div style="min-width:0;">
                    <div style="font-weight:600;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.title)}</div>
                    <div class="mono" style="font-size:11px;color:var(--muse-muted);margin-top:2px;"><span class="badge ${meta.badge}">${meta.label}</span> ${esc(t.version)}</div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-sm" style="min-height:28px;padding:3px 9px;font-size:12px;" data-dash-nudge="${esc(t.id)}">推一下</button>
                </div>
              `;
              })
              .join('')}
          </div>
        `;
        })
        .join('') || '<div class="kpi-card">当前筛选条件下暂无任务</div>';
  } else {
    tasksContainer.className = 'projects-grid';
    tasksContainer.innerHTML =
      filteredTasks
        .map((t) => {
          const meta = STATUS_META[t.status] || { label: t.status, badge: 'badge-gray' };
          const accLabel = accNameMap.get(t.account_id) || t.account_id;
          return `
          <div class="project-card">
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(t.title)}</div>
              <div class="mono" style="font-size:12px;color:var(--muse-muted);margin-top:3px;">
                <span class="badge ${meta.badge}">${meta.label}</span> ${esc(t.version)} · ${esc(accLabel)}
              </div>
            </div>
            <div style="display:flex;gap:6px;flex-shrink:0;">
              <button type="button" class="btn btn-ghost btn-sm" data-dash-open-agent="${esc(t.account_id)}">上下文</button>
              <button type="button" class="btn btn-secondary btn-sm" data-dash-nudge="${esc(t.id)}">推一下</button>
            </div>
          </div>
        `;
        })
        .join('') || '<div class="kpi-card">当前筛选条件下暂无任务</div>';
  }

  const projects = (state.artifacts?.projects || []).filter((p) => {
    if (state.onlyUnsyncedProjects && p.synced_mac1) return false;
    if (!q) return true;
    return p.title.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q);
  });

  document.getElementById('projects-grid').innerHTML =
    projects
      .map(
        (p) => `
      <div class="project-card">
        <div>
          <div style="font-weight:700;font-size:14px;">${esc(p.title)}</div>
          <div class="mono" style="font-size:12px;color:var(--muse-muted);margin-top:2px;">${esc(p.version)} · ${p.synced_mac1 ? '已同步 Mac1' : '待同步 Mac1'}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="btn btn-ghost btn-sm" data-copy-preview-url="${esc(`${basePath}/preview/${encodeURIComponent(p.slug)}/${p.entry || 'index.html'}`)}">复制链接</button>
          <a class="btn btn-primary btn-sm" href="${esc(`${basePath}/preview/${encodeURIComponent(p.slug)}/${p.entry || 'index.html'}`)}" target="_blank" rel="noopener">在线体验 ↗</a>
        </div>
      </div>
    `
      )
      .join('') || '<div class="kpi-card">无匹配项目</div>';

  const nudgeIdleBtn = document.getElementById('btn-nudge-idle-all');
  if (nudgeIdleBtn) {
    const idleCount = s.idle_tasks ?? 0;
    nudgeIdleBtn.textContent = idleCount > 0 ? `⚡ 批量推空闲 (${idleCount})` : '⚡ 无空闲任务';
    nudgeIdleBtn.disabled = idleCount === 0;
  }

  const recoverBtn = document.getElementById('btn-recover-blocked');
  if (recoverBtn) {
    const blkCount = s.blocked_tasks ?? 0;
    recoverBtn.style.display = blkCount > 0 ? 'inline-flex' : 'none';
    recoverBtn.textContent = `🚨 抢救阻塞 (${blkCount})`;
  }

  const pendingSyncCount = (state.artifacts?.projects || []).filter((p) => !p.synced_mac1).length;
  const syncAllBtn = document.getElementById('btn-sync-all-artifacts');
  if (syncAllBtn) {
    syncAllBtn.textContent = pendingSyncCount > 0 ? `批量同步 Mac1 (${pendingSyncCount})` : '全部已同步 Mac1';
    syncAllBtn.disabled = pendingSyncCount === 0;
  }

  document.getElementById('bridges-count').textContent = `已注册 ${state.bridges.length} 个`;
  const bridgesListEl = document.getElementById('bridges-list');
  if (bridgesListEl) {
    bridgesListEl.innerHTML = state.bridges.length
      ? state.bridges
          .map(
            (b) => `
          <div class="mini-item">
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
              <strong>${esc(b.name)}</strong> <span class="badge badge-gray">${esc(b.kind)}</span> <span class="mono" style="font-size:11px;color:var(--muse-muted);">${esc(b.endpoint)}</span>
            </span>
            ${
              b.id === 'env-master-bridge'
                ? '<span class="badge badge-sky">环境变量</span>'
                : `<button type="button" class="btn btn-ghost btn-sm" style="min-height:24px;padding:2px 8px;font-size:11px;color:var(--muse-red);" data-delete-bridge="${esc(b.id)}">移除</button>`
            }
          </div>
        `
          )
          .join('')
      : '';
  }

  const allEvents = [...(state.overview.audit_events || []), ...(state.overview.events || [])]
    .filter((ev) => {
      const evType = String(ev.type || ev.action || '').toLowerCase();
      const evMsg = String(ev.message || ev.detail || '').toLowerCase();
      if (state.eventFilter === 'nudge' && !evType.includes('nudge') && !evMsg.includes('续推') && !evMsg.includes('推一下')) return false;
      if (state.eventFilter === 'sync' && !evType.includes('sync') && !evType.includes('pull') && !evMsg.includes('巡检') && !evMsg.includes('同步')) return false;
      if (state.eventFilter === 'handoff' && !evType.includes('handoff') && !evMsg.includes('跨号')) return false;
      if (state.eventFilter === 'blocked' && !evType.includes('blocked') && !evType.includes('recover') && !evMsg.includes('熔断') && !evMsg.includes('阻塞')) return false;
      if (!q) return true;
      return evMsg.includes(q);
    })
    .slice(0, 15);

  document.getElementById('event-feed').innerHTML =
    allEvents
      .map((ev) => {
        const linkedAcc = ev.account_id || (accNameMap.has(ev.target) ? ev.target : '');
        return `
      <div class="event-row ${linkedAcc ? 'event-row-clickable' : ''}" ${linkedAcc ? `data-event-agent="${esc(linkedAcc)}" title="点击查看该账号上下文"` : ''}>
        <span>${esc(ev.message || ev.detail)}${linkedAcc ? ' <span style="color:var(--muse-cobalt);font-size:11px;">↗</span>' : ''}</span>
        <span class="mono" style="color:var(--muse-muted);font-size:11px;flex-shrink:0;">${new Date(ev.created_at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
      </div>
    `;
      })
      .join('') || '<div style="font-size:13px;color:var(--muse-muted);">暂无事件</div>';
}

async function handleDetailInteractions(e) {
  const tfBtn = e.target.closest('[data-agent-task-filter]');
  if (tfBtn) {
    state.agentTaskFilter = tfBtn.dataset.agentTaskFilter;
    renderAgentDetailViews();
    return;
  }
  const mentionBtn = e.target.closest('[data-mention-agent]');
  if (mentionBtn) {
    jumpToDispatchWithMention(mentionBtn.dataset.mentionAgent);
    return;
  }

  const toggleOnlineBtn = e.target.closest('[data-toggle-account-online]');
  if (toggleOnlineBtn) {
    const accId = toggleOnlineBtn.dataset.toggleAccountOnline;
    const online = toggleOnlineBtn.dataset.nextOnline === '1';
    await apiFetch(`/api/accounts/${encodeURIComponent(accId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ online }),
    });
    showToast(online ? '账号已恢复在线就绪' : '账号已切换为离线维护');
    await refreshOverview();
    return;
  }

  const copySumBtn = e.target.closest('[data-copy-agent-summary]');
  if (copySumBtn && state.overview) {
    const accId = copySumBtn.dataset.copyAgentSummary;
    const acc = (state.overview.accounts || []).find((a) => a.id === accId);
    if (acc) {
      const accTasks = (state.overview.tasks || []).filter((t) => t.account_id === accId);
      const summaryText = [
        `[${acc.online ? '在线' : '离线'}] ${acc.display_name} (${acc.default_model}) · 负载 ${acc.total_tasks || 0}/${acc.max_concurrent_tasks || 4}`,
        ...accTasks.map((t) => `- [${t.status}] ${t.title} (${t.version})${t.supervise_enabled ? ' · 监工开' : ''}`),
      ].join('\n');
      try {
        await navigator.clipboard.writeText(summaryText);
        showToast(`已复制 ${acc.display_name} 状态摘要`);
      } catch {
        showToast(summaryText.slice(0, 80));
      }
    }
    return;
  }

  const accNudgeBtn = e.target.closest('[data-account-nudge-idle]');
  if (accNudgeBtn) {
    const accId = accNudgeBtn.dataset.accountNudgeIdle;
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(accId)}/nudge-idle`, {
      method: 'POST',
      body: '{}',
    });
    showToast(res.nudged_count > 0 ? `已为该账号批量续推 ${res.nudged_count} 个空闲任务` : '该账号当前无空闲任务');
    await refreshOverview();
    return;
  }

  const supAllBtn = e.target.closest('[data-account-supervise-all]');
  if (supAllBtn) {
    const accId = supAllBtn.dataset.accountSuperviseAll;
    const enabled = supAllBtn.dataset.nextSup === '1';
    const res = await apiFetch(`/api/accounts/${encodeURIComponent(accId)}/supervise-all`, {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
    showToast(`已为该账号下 ${res.updated_count} 个任务${enabled ? '全部开启' : '全部关闭'}监工`);
    await refreshOverview();
    return;
  }

  const renameToggleId = e.target.dataset.taskRenameToggle;
  if (renameToggleId) {
    const taskCard = e.target.closest('.task-card');
    const box = taskCard?.querySelector(`[data-rename-box="${CSS.escape(renameToggleId)}"]`);
    if (box) {
      box.style.display = box.style.display === 'none' ? 'flex' : 'none';
      if (box.style.display === 'flex') box.querySelector('input')?.focus();
    }
    return;
  }
  const renameSaveId = e.target.dataset.taskRenameSave;
  if (renameSaveId) {
    const taskCard = e.target.closest('.task-card');
    const inputEl = taskCard?.querySelector(`[data-rename-input="${CSS.escape(renameSaveId)}"]`);
    const goalEl = taskCard?.querySelector(`[data-goal-input="${CSS.escape(renameSaveId)}"]`);
    const catEl = taskCard?.querySelector(`[data-category-input="${CSS.escape(renameSaveId)}"]`);
    const nextTitle = inputEl?.value.trim() || '';
    if (!nextTitle) {
      showToast('请输入新任务标题');
      return;
    }
    await apiFetch(`/api/tasks/${encodeURIComponent(renameSaveId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        title: nextTitle,
        target_goal: goalEl ? goalEl.value.trim() : undefined,
        category: catEl ? catEl.value : undefined,
      }),
    });
    showToast(`已更新任务「${nextTitle}」`);
    await refreshOverview();
    return;
  }

  const nudgeId = e.target.dataset.taskNudge;
  const pullId = e.target.dataset.taskPull;
  const zipId = e.target.dataset.taskZip;
  const handoffId = e.target.dataset.taskHandoff;
  if (nudgeId) {
    await apiFetch(`/api/tasks/${encodeURIComponent(nudgeId)}/nudge`, { method: 'POST', body: JSON.stringify({ force: true }) });
    showToast('已发送续推指令');
    await refreshOverview();
  } else if (pullId) {
    await apiFetch(`/api/tasks/${encodeURIComponent(pullId)}/pull-artifact`, { method: 'POST', body: JSON.stringify({ from_chrome: true, sync_mac1: true }) });
    showToast('已拉取产物并同步 Mac1');
    await refreshOverview();
  } else if (zipId) {
    await apiFetch(`/api/tasks/${encodeURIComponent(zipId)}/request-zip`, { method: 'POST', body: '{}' });
    showToast('已请求打包最新 Zip');
    await refreshOverview();
  } else if (e.target.dataset.taskCustomNudge) {
    const tid = e.target.dataset.taskCustomNudge;
    const taskCard = e.target.closest('.task-card');
    const promptInput = taskCard?.querySelector(`[data-custom-nudge-input="${CSS.escape(tid)}"]`);
    const prompt = promptInput?.value.trim() || '';
    await apiFetch(`/api/tasks/${encodeURIComponent(tid)}/nudge`, {
      method: 'POST',
      body: JSON.stringify({ force: true, prompt }),
    });
    if (promptInput) promptInput.value = '';
    showToast(prompt ? '已发送自定义续推指令' : '已发送续推指令');
    await refreshOverview();
  } else if (e.target.dataset.taskSaveWd) {
    const tid = e.target.dataset.taskSaveWd;
    const taskCard = e.target.closest('.task-card');
    const idleVal = Number(taskCard?.querySelector(`[data-wd-idle="${CSS.escape(tid)}"]`)?.value || 5);
    const coolVal = Number(taskCard?.querySelector(`[data-wd-cool="${CSS.escape(tid)}"]`)?.value || 30);
    await apiFetch(`/api/tasks/${encodeURIComponent(tid)}`, {
      method: 'PATCH',
      body: JSON.stringify({ idle_threshold_min: idleVal, cooldown_min: coolVal }),
    });
    showToast(`已保存监工参数（空闲 ${idleVal}m / 冷却 ${coolVal}m）`);
    await refreshOverview();
  } else if (handoffId) {
    const taskCard = e.target.closest('.task-card');
    const selectEl = taskCard?.querySelector(`[data-handoff-select="${CSS.escape(handoffId)}"]`);
    const targetAcc = selectEl?.value || e.target.dataset.targetAcc;
    await apiFetch(`/api/tasks/${encodeURIComponent(handoffId)}/handoff`, {
      method: 'POST',
      body: JSON.stringify({ target_account_id: targetAcc, auto_upload_and_start: true }),
    });
    showToast('已跨号续接任务');
    await refreshOverview();
  }
}

async function handleDetailChange(e) {
  const id = e.target.dataset.toggleSupervise;
  if (!id) return;
  await apiFetch(`/api/tasks/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ supervise_enabled: e.target.checked }),
  });
  showToast(e.target.checked ? '已开启自动监工' : '已关闭自动监工');
  await refreshOverview();
}

async function handleDetailSubmit(e) {
  const form = e.target.closest('.drawer-dispatch-form');
  if (!form) return;
  e.preventDefault();
  const titleEl = form.querySelector('.new-task-title');
  const catEl = form.querySelector('.new-task-category');
  const accountId = form.dataset.agentTarget;
  await apiFetch('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({
      account_id: accountId,
      title: titleEl.value.trim(),
      category: catEl.value,
      dispatch_now: true,
    }),
  });
  titleEl.value = '';
  showToast('已派发新任务');
  await refreshOverview();
}

// Event Listeners
document.querySelectorAll('[data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-autorefresh-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.autoRefresh = !state.autoRefresh;
    syncAutoRefreshUi();
    showToast(state.autoRefresh ? '已开启 15s 自动刷新' : '已暂停自动刷新');
  });
});

document.querySelectorAll('.chip[data-cmd]').forEach((chip) => {
  chip.addEventListener('click', () => sendDispatchMessage(chip.dataset.cmd));
});

document.getElementById('dispatch-form').addEventListener('submit', (e) => {
  e.preventDefault();
  sendDispatchMessage(document.getElementById('dispatch-input').value);
});

document.getElementById('btn-clear-chat').addEventListener('click', async () => {
  await apiFetch('/api/dispatch/clear', { method: 'POST', body: '{}' });
  state.messages = [welcomeMessage()];
  renderChatStream();
  showToast('会话已清空');
});

document.getElementById('chat-stream').addEventListener('change', (e) => {
  const planAcc = e.target.dataset.planAccount;
  if (planAcc) {
    const [msgId, cardId, idxStr] = planAcc.split('|');
    const idx = Number(idxStr);
    const msg = state.messages.find((m) => m.id === msgId);
    const card = msg?.cards?.find((c) => c.id === cardId);
    const targetAcc = (state.overview?.accounts || []).find((a) => a.id === e.target.value);
    if (card && Array.isArray(card.items) && card.items[idx] && targetAcc) {
      card.items[idx].account_id = targetAcc.id;
      card.items[idx].account_name = targetAcc.display_name;
      card.items[idx].model = targetAcc.default_model || 'Neon';
      card.items[idx].load = `${targetAcc.total_tasks || 0}/${targetAcc.max_concurrent_tasks || 4}`;
      const selectedItems = card.items.filter((it) => it.selected !== false);
      const act = (card.actions || []).find((a) => a.action === 'batch_create_and_dispatch');
      if (act) {
        act.items = selectedItems.map((it) => ({
          account_id: it.account_id,
          title: it.title,
          category: it.category,
          model: it.model,
        }));
      }
      renderChatStream();
      showToast(`已改派子任务至 ${targetAcc.display_name}`);
    }
    return;
  }
  const key = e.target.dataset.planToggle;
  if (!key) return;
  const [msgId, cardId, idxStr] = key.split('|');
  const idx = Number(idxStr);
  const msg = state.messages.find((m) => m.id === msgId);
  const card = msg?.cards?.find((c) => c.id === cardId);
  if (!card || !Array.isArray(card.items) || !card.items[idx]) return;
  card.items[idx].selected = e.target.checked;
  const activeItems = card.items.filter((it) => it.selected !== false);
  if (card.actions?.[0]?.action === 'batch_create_and_dispatch') {
    card.actions[0].items = activeItems.map((it) => ({
      account_id: it.account_id,
      title: it.title,
      category: it.category,
      model: it.model,
    }));
    card.actions[0].label = `一键全部派发 (${activeItems.length})`;
  }
  renderChatStream();
});

document.getElementById('btn-probe-upstream')?.addEventListener('click', async () => {
  const res = await apiFetch('/api/upstream/probe', { method: 'POST', body: '{}' });
  if (res.reachable) {
    showToast(`Mac2 实时 API 已恢复连接（${res.latency_ms}ms）`);
  } else {
    showToast(`Mac2 仍不可达：${res.last_error || '保持降级 Mock'}`);
  }
  await refreshOverview();
});

document.getElementById('pinned-cards-bar')?.addEventListener('click', (e) => {
  if (e.target.closest('[data-toggle-pinned-bar]')) {
    state.pinnedCollapsed = !state.pinnedCollapsed;
    renderPinnedBar();
    return;
  }
  const pill = e.target.closest('[data-scroll-card]');
  if (!pill) return;
  const target = document.getElementById(`card-${pill.dataset.scrollCard}`);
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    target.classList.remove('card-pulse');
    void target.offsetWidth;
    target.classList.add('card-pulse');
  }
});

document.getElementById('chat-stream').addEventListener('click', async (e) => {
  const editCmdBtn = e.target.closest('[data-edit-cmd]');
  if (editCmdBtn) {
    const input = document.getElementById('dispatch-input');
    if (input) {
      input.value = editCmdBtn.dataset.editCmd || '';
      input.focus();
      showToast('已回填指令，可修改后重新发送');
    }
    return;
  }
  const copyBtn = e.target.closest('[data-copy-text]');
  if (copyBtn) {
    try {
      await navigator.clipboard?.writeText(copyBtn.dataset.copyText || '');
      showToast('已复制到剪贴板');
    } catch {
      showToast('当前环境不支持自动复制');
    }
    return;
  }

  const pinBtn = e.target.closest('[data-pin-card]');
  if (pinBtn) {
    const [message_id, card_id, nextFlag] = pinBtn.dataset.pinCard.split('|');
    const pinned = nextFlag === '1';
    await apiFetch('/api/dispatch/pin', {
      method: 'POST',
      body: JSON.stringify({ message_id, card_id, pinned }),
    });
    const msg = state.messages.find((m) => m.id === message_id);
    const card = msg?.cards?.find((c) => c.id === card_id);
    if (card) card.pinned = pinned;
    renderChatStream();
    showToast(pinned ? '已置顶到顶部快捷栏' : '已取消置顶');
    return;
  }

  const galleryPullBtn = e.target.closest('[data-gallery-pull]');
  if (galleryPullBtn) {
    const tid = galleryPullBtn.dataset.galleryPull;
    galleryPullBtn.disabled = true;
    try {
      await apiFetch(`/api/tasks/${encodeURIComponent(tid)}/pull-artifact`, {
        method: 'POST',
        body: JSON.stringify({ from_chrome: true, sync_mac1: true }),
      });
      for (const m of state.messages) {
        for (const c of m.cards || []) {
          if (c.type === 'artifacts_gallery') {
            const item = (c.items || []).find((it) => it.task_id === tid);
            if (item) item.synced_mac1 = true;
          }
        }
      }
      renderChatStream();
      showToast('已拉取产物并同步 Mac1');
      refreshOverview().catch(() => {});
    } catch (err) {
      galleryPullBtn.disabled = false;
      showToast(err.message);
    }
    return;
  }

  const addPlanBtn = e.target.closest('[data-plan-add-btn]');
  if (addPlanBtn) {
    const [mId, cId] = addPlanBtn.dataset.planAddBtn.split('|');
    const input = document.querySelector(`[data-plan-add-input="${CSS.escape(`${mId}|${cId}`)}"]`);
    const title = input?.value.trim() || '';
    if (!title) {
      showToast('请输入要追加的子任务名称');
      return;
    }
    const msg = state.messages.find((m) => m.id === mId);
    const card = msg?.cards?.find((c) => c.id === cId);
    if (card && Array.isArray(card.items)) {
      const online = [...(state.overview?.accounts || [])]
        .filter((a) => a.online)
        .sort((a, b) => (a.total_tasks || 0) - (b.total_tasks || 0));
      const acc = online[card.items.length % Math.max(online.length, 1)] || state.overview?.accounts?.[0];
      card.items.push({
        title: title.slice(0, 56),
        category: 'general',
        account_id: acc?.id || 'acc-gemini-5',
        account_name: acc?.display_name || 'Worker',
        model: acc?.default_model || 'Neon',
        load: `${acc?.total_tasks ?? 0}/${acc?.max_concurrent_tasks ?? 4}`,
        selected: true,
      });
      const selectedItems = card.items.filter((it) => it.selected !== false);
      const act = (card.actions || []).find((a) => a.action === 'batch_create_and_dispatch');
      if (act) {
        act.items = selectedItems.map((it) => ({
          account_id: it.account_id,
          title: it.title,
          category: it.category,
          model: it.model,
        }));
        act.label = `一键全部派发 (${selectedItems.length})`;
      }
      renderChatStream();
      showToast(`已追加子任务至 ${acc?.display_name || '低负载账号'}`);
    }
    return;
  }

  const jumpBtn = e.target.closest('[data-jump-agent]');
  if (jumpBtn) {
    jumpToAgent(jumpBtn.dataset.jumpAgent);
    return;
  }

  const btn = e.target.closest('[data-card-action]');
  if (!btn) return;
  btn.disabled = true;
  try {
    const payload = JSON.parse(btn.dataset.cardAction);
    if (payload.action_payload?.action === 'batch_create_and_dispatch' && (!payload.action_payload.items || payload.action_payload.items.length === 0)) {
      btn.disabled = false;
      showToast('请至少勾选 1 个子任务后再派发');
      return;
    }
    const res = await apiFetch('/api/dispatch/action', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    const msg = state.messages.find((m) => m.id === payload.message_id);
    const card = msg?.cards?.find((c) => c.id === payload.card_id);
    if (card) {
      card.status = 'completed';
      card.executed_note = res.note;
    }
    renderChatStream();
    showToast(res.note || '操作已执行');
    refreshOverview().catch(() => {});
  } catch (err) {
    btn.disabled = false;
    showToast(err.message);
  }
});

document.getElementById('agents-filter-pills').addEventListener('click', (e) => {
  if (e.target.closest('#btn-agent-sort-idle')) {
    state.agentSortIdle = !state.agentSortIdle;
    document.getElementById('btn-agent-sort-idle')?.classList.toggle('active', state.agentSortIdle);
    renderAgents();
    return;
  }
  const btn = e.target.closest('[data-agent-filter]');
  if (!btn) return;
  state.agentFilter = btn.dataset.agentFilter;
  document.querySelectorAll('#agents-filter-pills [data-agent-filter]').forEach((b) => b.classList.toggle('active', b === btn));
  renderAgents();
});

document.getElementById('btn-export-chat')?.addEventListener('click', () => {
  const lines = [
    `# Muse Bot 调度对话记录 (${new Date().toISOString()})`,
    '',
    ...state.messages.map((m) => {
      const role = m.role === 'user' ? 'User' : 'Muse Bot';
      const cardsNote = (m.cards || []).length
        ? '\n' + m.cards.map((c) => `  - [卡片] ${c.title}${c.executed_note ? `（${c.executed_note}）` : ''}`).join('\n')
        : '';
      return `**${role}**: ${m.text}${cardsNote}`;
    }),
    '',
  ];
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'muse-bot-chat-log.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('已导出对话记录 Markdown');
});

document.getElementById('btn-toggle-add-account').addEventListener('click', () => {
  const form = document.getElementById('add-account-form');
  form.style.display = form.style.display === 'none' ? 'block' : 'none';
});
document.getElementById('btn-cancel-add-account').addEventListener('click', () => {
  document.getElementById('add-account-form').style.display = 'none';
});
document.getElementById('add-account-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await apiFetch('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({
      display_name: document.getElementById('new-acc-name').value.trim(),
      email: document.getElementById('new-acc-email').value.trim(),
      default_model: document.getElementById('new-acc-model').value,
      provider: 'gemini-web',
      plan: 'Pro',
      max_concurrent_tasks: 4,
    }),
  });
  e.target.reset();
  e.target.style.display = 'none';
  showToast('已新增 Worker 账号');
  await refreshOverview();
});

document.getElementById('agents-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-agent-id]');
  if (card) openMobileDrawer(card.dataset.agentId);
});

document.getElementById('agents-sync-btn')?.addEventListener('click', async () => {
  await apiFetch('/api/sync', { method: 'POST', body: '{}' });
  showToast('已完成 Chrome 巡检并刷新矩阵');
  await refreshOverview();
});
document.getElementById('agents-refresh-btn').addEventListener('click', refreshOverview);
document.getElementById('drawer-close-btn').addEventListener('click', closeDrawer);
document.getElementById('agent-drawer').addEventListener('click', (e) => {
  if (e.target.id === 'agent-drawer') closeDrawer();
});

for (const containerId of ['drawer-detail-body', 'desktop-agent-detail']) {
  const el = document.getElementById(containerId);
  el.addEventListener('click', handleDetailInteractions);
  el.addEventListener('change', handleDetailChange);
  el.addEventListener('submit', handleDetailSubmit);
}

document.getElementById('kpi-grid').addEventListener('click', (e) => {
  const card = e.target.closest('[data-kpi-filter]');
  if (!card) return;
  setDashFilter(card.dataset.kpiFilter);
});

document.getElementById('dash-telemetry-bar')?.addEventListener('click', (e) => {
  const pill = e.target.closest('[data-heat-agent]');
  if (!pill) return;
  jumpToAgent(pill.dataset.heatAgent);
});

document.getElementById('projects-grid')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy-preview-url]');
  if (!btn) return;
  const fullUrl = `${window.location.origin}${btn.dataset.copyPreviewUrl}`;
  try {
    await navigator.clipboard.writeText(fullUrl);
    showToast('已复制在线体验链接');
  } catch {
    showToast(fullUrl);
  }
});

document.getElementById('dash-tasks-list').addEventListener('click', async (e) => {
  const openAgentId = e.target.dataset.dashOpenAgent;
  if (openAgentId) {
    jumpToAgent(openAgentId);
    return;
  }
  const id = e.target.dataset.dashNudge;
  if (!id) return;
  await apiFetch(`/api/tasks/${encodeURIComponent(id)}/nudge`, { method: 'POST', body: JSON.stringify({ force: true }) });
  showToast('已推一下任务');
  await refreshOverview();
});

document.getElementById('bridges-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-delete-bridge]');
  if (!btn) return;
  await apiFetch(`/api/bridges/${encodeURIComponent(btn.dataset.deleteBridge)}`, { method: 'DELETE' });
  showToast('已移除桥接插件');
  await refreshOverview();
});

document.getElementById('bridge-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  await apiFetch('/api/bridges', {
    method: 'POST',
    body: JSON.stringify({
      name: document.getElementById('bridge-name').value.trim(),
      kind: document.getElementById('bridge-kind').value,
      endpoint: document.getElementById('bridge-endpoint').value.trim(),
    }),
  });
  e.target.reset();
  showToast('已注册 Master Bridge');
  await refreshOverview();
});

document.getElementById('btn-chrome-sync').addEventListener('click', async () => {
  await apiFetch('/api/sync', { method: 'POST', body: '{}' });
  showToast('已完成 Chrome CDP 巡检');
  await refreshOverview();
});

document.getElementById('btn-watchdog-tick').addEventListener('click', async () => {
  await apiFetch('/api/watchdog/tick', { method: 'POST', body: '{}' });
  showToast('已执行一次 Watchdog 监工');
  await refreshOverview();
});

document.getElementById('dash-search').addEventListener('input', (e) => {
  state.dashQuery = e.target.value;
  renderDashboard();
});

document.getElementById('btn-dash-sort')?.addEventListener('click', (e) => {
  state.dashSort = state.dashSort === 'recent' ? 'alert' : 'recent';
  e.currentTarget.textContent = state.dashSort === 'recent' ? '⇅ 最近更新' : '⇅ 告警优先';
  e.currentTarget.classList.toggle('active', state.dashSort === 'alert');
  renderDashboard();
});

document.getElementById('dash-view-toggle')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-dash-view]');
  if (!btn) return;
  state.dashView = btn.dataset.dashView;
  document.querySelectorAll('#dash-view-toggle .view-toggle-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderDashboard();
});

document.getElementById('dash-filters').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-filter]');
  if (!btn) return;
  setDashFilter(btn.dataset.filter);
});

async function doLogout() {
  await apiFetch('/api/auth/logout', { method: 'POST', body: '{}' });
  window.location.href = `${basePath}/login`;
}
document.getElementById('desktop-logout-btn').addEventListener('click', doLogout);
document.getElementById('mobile-logout-btn').addEventListener('click', doLogout);

// v008: Chat history filter, custom favorite chips & batch sync-all artifacts
function loadCustomChips() {
  try {
    const saved = JSON.parse(localStorage.getItem('muse_bot_custom_chips') || '[]');
    if (Array.isArray(saved)) state.customChips = saved.slice(0, 8);
  } catch {
    state.customChips = [];
  }
  renderCustomChips();
}

function saveCustomChips() {
  try {
    localStorage.setItem('muse_bot_custom_chips', JSON.stringify(state.customChips));
  } catch {}
}

function renderCustomChips() {
  const wrap = document.getElementById('custom-chips-wrap');
  if (!wrap) return;
  wrap.innerHTML = state.customChips
    .map(
      (cmd, idx) =>
        `<span class="chip chip-custom" data-custom-cmd="${esc(cmd)}"><span>${esc(cmd.slice(0, 14))}</span><span class="chip-del" data-del-chip="${idx}" title="移除收藏">×</span></span>`
    )
    .join('');
}

document.getElementById('custom-chips-wrap')?.addEventListener('click', (e) => {
  const del = e.target.closest('[data-del-chip]');
  if (del) {
    const idx = Number(del.dataset.delChip);
    state.customChips.splice(idx, 1);
    saveCustomChips();
    renderCustomChips();
    showToast('已移除收藏指令');
    return;
  }
  const chip = e.target.closest('[data-custom-cmd]');
  if (chip) sendDispatchMessage(chip.dataset.customCmd);
});

document.getElementById('btn-save-chip')?.addEventListener('click', () => {
  const input = document.getElementById('dispatch-input');
  const cmd = input?.value.trim() || '';
  if (!cmd) {
    showToast('请先在输入框输入要收藏的指令');
    input?.focus();
    return;
  }
  if (!state.customChips.includes(cmd)) {
    state.customChips.unshift(cmd);
    if (state.customChips.length > 8) state.customChips.length = 8;
    saveCustomChips();
    renderCustomChips();
  }
  showToast('已收藏为快捷指令');
});

document.getElementById('chat-filter-input')?.addEventListener('input', (e) => {
  state.chatFilter = e.target.value;
  renderChatStream();
});

document.getElementById('sidebar-source-badge')?.addEventListener('click', async () => {
  const currentMode = state.overview?._diagnostics?.mode || 'auto';
  const nextMode = currentMode === 'mock' ? 'auto' : 'mock';
  const res = await apiFetch('/api/upstream/mode', {
    method: 'POST',
    body: JSON.stringify({ mode: nextMode }),
  });
  showToast(res.mode === 'mock' ? '已切换至本地 Mock 演练模式' : '已切换至 Mac2 自动直连模式');
  await refreshOverview();
});

document.getElementById('btn-nudge-idle-all')?.addEventListener('click', async () => {
  const res = await apiFetch('/api/tasks/nudge-idle', { method: 'POST', body: '{}' });
  showToast(res.nudged_count > 0 ? `已批量续推 ${res.nudged_count} 个空闲任务` : '当前无空闲任务');
  await refreshOverview();
});

document.getElementById('dash-model-filter')?.addEventListener('change', (e) => {
  state.dashModel = e.target.value;
  renderDashboard();
});

document.getElementById('dash-category-filter')?.addEventListener('change', (e) => {
  state.dashCategory = e.target.value;
  renderDashboard();
});

document.getElementById('agents-search-input')?.addEventListener('input', (e) => {
  state.agentQuery = e.target.value;
  renderAgents();
});

document.getElementById('btn-dash-reset-filters')?.addEventListener('click', () => {
  state.dashFilter = 'all';
  state.dashModel = 'all';
  state.dashCategory = 'all';
  state.eventFilter = 'all';
  state.dashQuery = '';
  const searchEl = document.getElementById('dash-search');
  if (searchEl) searchEl.value = '';
  const modelEl = document.getElementById('dash-model-filter');
  if (modelEl) modelEl.value = 'all';
  const catEl = document.getElementById('dash-category-filter');
  if (catEl) catEl.value = 'all';
  document.querySelectorAll('#dash-filters [data-filter]').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
  document.querySelectorAll('#event-type-filters [data-event-filter]').forEach((b) => b.classList.toggle('active', b.dataset.eventFilter === 'all'));
  renderDashboard();
  showToast('已重置大盘全部筛选');
});

document.getElementById('dispatch-input')?.addEventListener('keydown', (e) => {
  if (!state.cmdHistory.length) return;
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    state.cmdHistoryIdx = Math.min(state.cmdHistoryIdx + 1, state.cmdHistory.length - 1);
    e.target.value = state.cmdHistory[state.cmdHistoryIdx] || '';
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    state.cmdHistoryIdx = Math.max(state.cmdHistoryIdx - 1, -1);
    e.target.value = state.cmdHistoryIdx >= 0 ? state.cmdHistory[state.cmdHistoryIdx] : '';
  }
});

const SLASH_COMMANDS = [
  { cmd: '/help', desc: '指令速查' },
  { cmd: '/status', desc: '查看全队状态' },
  { cmd: '/blocked', desc: '抢救阻塞任务' },
  { cmd: '/artifacts', desc: '落盘项目画廊' },
  { cmd: '/nudge', desc: '批量推空闲' },
  { cmd: '/sync', desc: '立即巡检 Chrome' },
  { cmd: '/watchdog', desc: '执行一次监工' },
];

function renderMentionPopover() {
  const pop = document.getElementById('mention-popover');
  const input = document.getElementById('dispatch-input');
  if (!pop || !input) return;
  const val = input.value;
  const slashMatch = val.match(/^\/([a-z]*)$/i);
  if (slashMatch) {
    const sq = slashMatch[1].toLowerCase();
    const hits = SLASH_COMMANDS.filter((s) => s.cmd.slice(1).includes(sq));
    if (!hits.length) {
      pop.style.display = 'none';
      pop.innerHTML = '';
      return;
    }
    pop.style.display = 'flex';
    pop.innerHTML = hits
      .map(
        (s) =>
          `<button type="button" class="mention-opt" data-pick-slash="${esc(s.cmd)}"><span class="mono">${esc(s.cmd)}</span> <span style="font-size:11px;opacity:0.75;">${esc(s.desc)}</span></button>`
      )
      .join('');
    return;
  }
  const m = val.match(/(?:^|\s)@([^\s@]*)$/);
  if (!m) {
    pop.style.display = 'none';
    pop.innerHTML = '';
    return;
  }
  const q = m[1].toLowerCase();
  const onlineAccs = (state.overview?.accounts || [])
    .filter((a) => a.online)
    .sort((a, b) => (a.total_tasks || 0) - (b.total_tasks || 0))
    .filter(
      (a) =>
        !q ||
        a.display_name.toLowerCase().replace(/\s+/g, '').includes(q) ||
        a.id.toLowerCase().includes(q)
    )
    .slice(0, 6);
  if (!onlineAccs.length) {
    pop.style.display = 'none';
    pop.innerHTML = '';
    return;
  }
  pop.style.display = 'flex';
  pop.innerHTML = onlineAccs
    .map(
      (a) =>
        `<button type="button" class="mention-opt" data-pick-mention="${esc(a.display_name.replace(/\s+/g, ''))}">@${esc(a.display_name)} <span class="mono" style="font-size:10px;opacity:0.75;">${a.total_tasks || 0}/${a.max_concurrent_tasks || 4}</span></button>`
    )
    .join('');
}

function updateComposerHint() {
  const bar = document.getElementById('composer-hint-bar');
  const input = document.getElementById('dispatch-input');
  if (!bar || !input) return;
  const val = input.value;
  if (!val.trim()) {
    bar.style.display = 'none';
    bar.innerHTML = '';
    return;
  }
  const len = val.trim().length;
  const showDecompose = len >= 60 && !/^(拆解|拆分|分解|\/)/.test(val.trim());
  bar.style.display = 'flex';
  bar.innerHTML = `<span class="mono">${len} 字</span>${
    showDecompose
      ? '<button type="button" id="btn-prefix-decompose" class="pinned-pill">✨ 转为拆解任务</button>'
      : ''
  }`;
}

document.getElementById('dispatch-input')?.addEventListener('input', () => {
  renderMentionPopover();
  updateComposerHint();
});

document.getElementById('composer-hint-bar')?.addEventListener('click', (e) => {
  if (!e.target.closest('#btn-prefix-decompose')) return;
  const input = document.getElementById('dispatch-input');
  if (!input) return;
  input.value = `拆解任务：${input.value.trim()}`;
  updateComposerHint();
  input.focus();
});
document.getElementById('mention-popover')?.addEventListener('click', (e) => {
  const slashBtn = e.target.closest('[data-pick-slash]');
  if (slashBtn) {
    const input = document.getElementById('dispatch-input');
    if (input) {
      input.value = slashBtn.dataset.pickSlash;
      input.focus();
    }
    document.getElementById('mention-popover').style.display = 'none';
    return;
  }
  const btn = e.target.closest('[data-pick-mention]');
  if (!btn) return;
  const input = document.getElementById('dispatch-input');
  if (!input) return;
  input.value = input.value.replace(/(^|\s)@[^\s@]*$/, `$1@${btn.dataset.pickMention} `);
  document.getElementById('mention-popover').style.display = 'none';
  input.focus();
});

document.getElementById('btn-filter-unsynced')?.addEventListener('click', (e) => {
  state.onlyUnsyncedProjects = !state.onlyUnsyncedProjects;
  e.currentTarget.classList.toggle('active', state.onlyUnsyncedProjects);
  renderDashboard();
});

document.getElementById('btn-recall-cmd')?.addEventListener('click', () => {
  if (!state.cmdHistory.length) {
    showToast('暂无历史调度指令');
    return;
  }
  state.cmdHistoryIdx = (state.cmdHistoryIdx + 1) % state.cmdHistory.length;
  const input = document.getElementById('dispatch-input');
  if (input) {
    input.value = state.cmdHistory[state.cmdHistoryIdx];
    input.focus();
  }
});

document.getElementById('event-feed')?.addEventListener('click', (e) => {
  const row = e.target.closest('[data-event-agent]');
  if (!row) return;
  jumpToAgent(row.dataset.eventAgent);
});

document.addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === '1') { e.preventDefault(); switchTab('dispatch'); }
  else if (e.key === '2') { e.preventDefault(); switchTab('agents'); }
  else if (e.key === '3') { e.preventDefault(); switchTab('dashboard'); }
});

document.getElementById('event-type-filters')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-event-filter]');
  if (!btn) return;
  state.eventFilter = btn.dataset.eventFilter;
  document.querySelectorAll('#event-type-filters .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderDashboard();
});

document.getElementById('btn-recover-blocked')?.addEventListener('click', async () => {
  const res = await apiFetch('/api/tasks/recover-blocked', { method: 'POST', body: '{}' });
  showToast(res.recovered_count > 0 ? `已一键抢救 ${res.recovered_count} 个阻塞任务` : '当前无阻塞任务');
  await refreshOverview();
});

document.getElementById('btn-copy-snapshot')?.addEventListener('click', async () => {
  try {
    const res = await fetch(`${basePath}/api/export/snapshot?format=md`, { credentials: 'same-origin' });
    const text = await res.text();
    await navigator.clipboard.writeText(text);
    showToast('已复制全队实时简报 Markdown');
  } catch {
    showToast('复制简报失败，可改用「导出简报」');
  }
});

document.getElementById('btn-export-csv')?.addEventListener('click', () => {
  window.open(`${basePath}/api/export/snapshot?format=csv`, '_blank', 'noopener');
});

document.getElementById('btn-export-snapshot')?.addEventListener('click', () => {
  window.open(`${basePath}/api/export/snapshot?format=md`, '_blank', 'noopener');
  showToast('正在导出全队实时简报 (Markdown)');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeDrawer();
  } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    switchTab('dispatch');
    document.getElementById('dispatch-input')?.focus();
  }
});

document.getElementById('btn-sync-all-artifacts')?.addEventListener('click', async () => {
  const res = await apiFetch('/api/artifacts/sync-all', { method: 'POST', body: '{}' });
  showToast(res.synced_count > 0 ? `已批量同步 ${res.synced_count} 个项目到 Mac1` : '全部项目已同步');
  await refreshOverview();
});

// v010: Templates panel, Web Speech voice input (graceful fallback) & runtime mode toggle
document.getElementById('btn-templates-toggle')?.addEventListener('click', () => {
  const panel = document.getElementById('templates-panel');
  if (!panel) return;
  panel.style.display = panel.style.display === 'none' ? 'block' : 'none';
});

document.getElementById('templates-panel')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-tpl-cmd]');
  if (!btn) return;
  const panel = document.getElementById('templates-panel');
  if (panel) panel.style.display = 'none';
  sendDispatchMessage(btn.dataset.tplCmd);
});

document.getElementById('btn-voice-input')?.addEventListener('click', () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    showToast('当前浏览器不支持语音输入，可直接输入或点 ⚡ 使用模板');
    return;
  }
  const btn = document.getElementById('btn-voice-input');
  const input = document.getElementById('dispatch-input');
  const rec = new SR();
  rec.lang = 'zh-CN';
  rec.interimResults = false;
  rec.maxAlternatives = 1;
  btn?.classList.add('listening');
  showToast('正在聆听调度指令...');
  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || '';
    if (transcript && input) {
      input.value = transcript;
      input.focus();
      showToast('语音识别完成，点击发送即可执行');
    }
  };
  rec.onerror = () => {
    showToast('语音识别未获取结果，请重试');
  };
  rec.onend = () => {
    btn?.classList.remove('listening');
  };
  rec.start();
});

// Mobile drawer swipe-down-to-close gesture
(() => {
  const panel = document.querySelector('#agent-drawer .drawer-panel');
  if (!panel) return;
  let startY = 0;
  let dragging = false;
  panel.addEventListener('touchstart', (e) => {
    if (panel.scrollTop <= 0 && e.touches.length === 1) {
      startY = e.touches[0].clientY;
      dragging = true;
    }
  }, { passive: true });
  panel.addEventListener('touchend', (e) => {
    if (!dragging) return;
    dragging = false;
    const endY = e.changedTouches[0]?.clientY ?? startY;
    if (endY - startY > 70) closeDrawer();
  }, { passive: true });
})();

// Boot
syncAutoRefreshUi();
connectEventStream();
startAutoRefreshLoop();
Promise.all([loadMessages(), refreshOverview()]).catch((err) => {
  console.error('Muse Bot boot error:', err);
});
