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
  dashFilter: 'all',
  dashQuery: '',
  dashView: 'list',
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

function startAutoRefreshLoop() {
  clearInterval(autoRefreshTimer);
  autoRefreshTimer = setInterval(() => {
    if (!state.autoRefresh || document.hidden || state.isSending) return;
    refreshOverview().catch(() => {});
  }, 15_000);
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
    text: 'Coke Muse Bot v007 已就绪。支持自然语言自动意图识别、多子任务拆解并一键派发、阻塞任务抢救与 @账号定向调度。',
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
  const actionsHtml = (card.actions || [])
    .map((act) => {
      if (act.action === 'open_preview' && act.url) {
        return `<a class="btn btn-sm btn-${act.kind || 'primary'}" href="${esc(act.url)}" target="_blank" rel="noopener">${esc(act.label)}</a>`;
      }
      return `<button type="button" class="btn btn-sm btn-${act.kind || 'secondary'}" data-card-action='${esc(
        JSON.stringify({ message_id: msgId, card_id: card.id, action_payload: act })
      )}' ${isDone && act.action !== 'nudge_task' ? 'disabled' : ''}>${esc(act.label)}</button>`;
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
            <span class="mono">分配至：${esc(it.account_name)} (${esc(it.model)} · 负载 ${esc(it.load)})</span>
            <button type="button" class="btn btn-ghost btn-sm" style="min-height:24px;padding:2px 8px;font-size:11px;" data-jump-agent="${esc(it.account_id)}">看上下文</button>
          </div>
        </div>
      `;
      })
      .join('')}</div>`;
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
  bar.innerHTML =
    '<span style="font-size:11px;font-weight:700;color:var(--muse-cobalt);flex-shrink:0;">📌 置顶</span>' +
    pinned
      .map(
        ({ card }) =>
          `<button type="button" class="pinned-pill" data-scroll-card="${esc(card.id)}">${esc(card.title.slice(0, 18))}</button>`
      )
      .join('');
}

function renderChatStream() {
  renderPinnedBar();
  const el = document.getElementById('chat-stream');
  const msgsHtml = state.messages
    .map(
      (m) => `
      <div class="msg-row ${m.role === 'user' ? 'user' : 'assistant'}">
        <div class="bubble-meta-row">
          ${m.role === 'assistant' && m.meta?.intent_label ? `<span class="intent-tag">意图识别 · ${esc(m.meta.intent_label)}</span>` : ''}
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

async function sendDispatchMessage(text) {
  const trimmed = text.trim();
  if (!trimmed || state.isSending) return;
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
  const accounts = (state.overview.accounts || []).filter((acc) => {
    if (state.agentFilter === 'online') return acc.online;
    if (state.agentFilter === 'offline') return !acc.online;
    if (state.agentFilter === 'busy') return (acc.total_tasks || 0) >= 2;
    return true;
  });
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
            <span>负载 ${acc.total_tasks || 0}/${acc.max_concurrent_tasks || 4}</span>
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
        <button type="button" class="btn btn-ghost btn-sm" style="min-height:26px;padding:2px 9px;font-size:11px;" data-mention-agent="${esc(acc.display_name)}">在对话流 @Ta</button>
      </div>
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

  const tasksHtml = tasks.length
    ? tasks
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
                <span class="badge ${meta.badge}">${meta.label} · ${esc(t.version)}</span>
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
                ${previewUrl ? `<a class="btn btn-primary btn-sm" href="${esc(previewUrl)}" target="_blank" rel="noopener">体验 ↗</a>` : ''}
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
    : '<div class="task-card">当前账号名下暂无任务，可在下方直接派发。</div>';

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

  document.getElementById('dash-sync-time').textContent = state.overview.sync_status?.last_sync_at
    ? `巡检 ${new Date(state.overview.sync_status.last_sync_at).toLocaleTimeString('zh-CN', { hour12: false })}`
    : '';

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

  const q = state.dashQuery.trim().toLowerCase();
  const filteredTasks = (state.overview.tasks || []).filter((t) => {
    if (state.dashFilter !== 'all' && t.status !== state.dashFilter) return false;
    const accName = (accNameMap.get(t.account_id) || t.account_id).toLowerCase();
    if (q && !t.title.toLowerCase().includes(q) && !String(t.account_id).toLowerCase().includes(q) && !accName.includes(q)) {
      return false;
    }
    return true;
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
        <a class="btn btn-primary btn-sm" href="${esc(`${basePath}/preview/${encodeURIComponent(p.slug)}/${p.entry || 'index.html'}`)}" target="_blank" rel="noopener">在线体验 ↗</a>
      </div>
    `
      )
      .join('') || '<div class="kpi-card">无匹配项目</div>';

  document.getElementById('bridges-count').textContent = `已注册 ${state.bridges.length} 个`;

  const allEvents = [...(state.overview.audit_events || []), ...(state.overview.events || [])]
    .filter((ev) => {
      if (!q) return true;
      return String(ev.message || ev.detail || '').toLowerCase().includes(q);
    })
    .slice(0, 15);

  document.getElementById('event-feed').innerHTML =
    allEvents
      .map(
        (ev) => `
      <div class="event-row">
        <span>${esc(ev.message || ev.detail)}</span>
        <span class="mono" style="color:var(--muse-muted);font-size:11px;flex-shrink:0;">${new Date(ev.created_at).toLocaleTimeString('zh-CN', { hour12: false })}</span>
      </div>
    `
      )
      .join('') || '<div style="font-size:13px;color:var(--muse-muted);">暂无事件</div>';
}

async function handleDetailInteractions(e) {
  const mentionBtn = e.target.closest('[data-mention-agent]');
  if (mentionBtn) {
    jumpToDispatchWithMention(mentionBtn.dataset.mentionAgent);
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
  const pill = e.target.closest('[data-scroll-card]');
  if (!pill) return;
  const target = document.getElementById(`card-${pill.dataset.scrollCard}`);
  target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
});

document.getElementById('chat-stream').addEventListener('click', async (e) => {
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
  const btn = e.target.closest('[data-agent-filter]');
  if (!btn) return;
  state.agentFilter = btn.dataset.agentFilter;
  document.querySelectorAll('#agents-filter-pills .pill-btn').forEach((b) => b.classList.toggle('active', b === btn));
  renderAgents();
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
