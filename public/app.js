const BASE = (window.__MUSE_BOT_CONFIG__?.basePath || '').replace(/\/$/, '');

const AVATAR_PALETTES = [
  ['#eff6ff', '#1d4ed8'],
  ['#f0fdfa', '#0f766e'],
  ['#fef3c7', '#b45309'],
  ['#f5f3ff', '#6d28d9'],
  ['#fdf2f8', '#be185d'],
  ['#ecfeff', '#0e7490'],
  ['#f0fdf4', '#15803d'],
  ['#fff7ed', '#c2410c'],
  ['#f1f5f9', '#334155'],
];

const STATUS_META = {
  working: { label: '运行中', cls: 'badge-blue', dot: 'dot-green' },
  idle: { label: '空闲', cls: 'badge-green', dot: 'dot-green' },
  scheduled_waiting: { label: '定时等待', cls: 'badge-amber', dot: 'dot-amber' },
  blocked: { label: '阻塞', cls: 'badge-red', dot: 'dot-red' },
  paused: { label: '已暂停', cls: 'badge-slate', dot: 'dot-slate' },
  archived: { label: '已归档', cls: 'badge-slate', dot: 'dot-slate' },
  done: { label: '已完成', cls: 'badge-green', dot: 'dot-green' },
};

const state = {
  activeTab: 'dispatch',
  overview: null,
  artifacts: null,
  storage: null,
  messages: [],
  bridges: [],
  brain: null,
  sending: false,
  autoRefresh: true,
  agentFilter: 'all',
  selectedAgentId: null,
  inspectorTab: 'tasks', // 'tasks' | 'chat'
  dashSubtab: 'tasks', // 'tasks' | 'gallery' | 'activity'
  dashFilter: 'active',
  dashSearch: '',
  lastSyncedAt: null,
};

function esc(s = '') {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtTime(ts) {
  if (!ts) return '—';
  const d = typeof ts === 'number' ? new Date(ts) : new Date(String(ts));
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' });
}

function showToast(msg) {
  const el = document.getElementById('muse-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(window.__museToastT);
  window.__museToastT = setTimeout(() => el.classList.remove('show'), 3200);
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts,
  });
  if (res.status === 401) {
    location.href = `${BASE}/login`;
    throw new Error('Unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

/**
 * Clean, XSS-safe Markdown renderer for editorial Muse assistant responses.
 */
function renderMarkdown(raw = '') {
  const src = String(raw || '').replace(/\r\n/g, '\n');
  // Extract fenced code blocks first so their contents stay verbatim
  const codeBlocks = [];
  const withPlaceholders = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${esc(code.trimEnd())}</code></pre>`);
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const inline = (line) =>
    esc(line)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const lines = withPlaceholders.split('\n');
  const out = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) { out.push('</ul>'); inUl = false; }
    if (inOl) { out.push('</ol>'); inOl = false; }
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (!line.trim()) {
      closeLists();
      continue;
    }
    const cbMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (cbMatch) {
      closeLists();
      out.push(codeBlocks[Number(cbMatch[1])]);
      continue;
    }
    if (/^###\s+/.test(line)) {
      closeLists();
      out.push(`<h3>${inline(line.replace(/^###\s+/, ''))}</h3>`);
    } else if (/^##\s+/.test(line)) {
      closeLists();
      out.push(`<h2>${inline(line.replace(/^##\s+/, ''))}</h2>`);
    } else if (/^#\s+/.test(line)) {
      closeLists();
      out.push(`<h1>${inline(line.replace(/^#\s+/, ''))}</h1>`);
    } else if (/^>\s?/.test(line)) {
      closeLists();
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    } else if (/^[-*]\s+/.test(line)) {
      if (inOl) { out.push('</ol>'); inOl = false; }
      if (!inUl) { out.push('<ul>'); inUl = true; }
      out.push(`<li>${inline(line.replace(/^[-*]\s+/, ''))}</li>`);
    } else if (/^\d+\.\s+/.test(line)) {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (!inOl) { out.push('<ol>'); inOl = true; }
      out.push(`<li>${inline(line.replace(/^\d+\.\s+/, ''))}</li>`);
    } else {
      closeLists();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeLists();
  return out.join('');
}

function previewHref(previewPath) {
  if (!previewPath) return '';
  if (/^https?:\/\//i.test(previewPath)) return previewPath;
  const clean = previewPath.startsWith('/preview/') ? previewPath : `/preview/${previewPath.replace(/^\/+/, '')}`;
  return `${BASE}${clean}`;
}

function getInitials(name = '', email = '') {
  const parts = String(name || email || 'A').trim().split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(name || email || 'A').slice(0, 2).toUpperCase();
}

function getAvatarStyle(idx) {
  const [bg, fg] = AVATAR_PALETTES[idx % AVATAR_PALETTES.length];
  return `background:${bg};color:${fg};`;
}

/* ===== Header & Badges ===== */
function renderChromeMeta() {
  const ov = state.overview;
  const s = ov?.summary || {};
  const isLive = ov?._source === 'live';

  const sideAgents = document.getElementById('side-badge-agents');
  if (sideAgents) sideAgents.textContent = `${s.online_accounts ?? 0}/${s.total_accounts ?? 0}`;

  const sideBlocked = document.getElementById('side-badge-blocked');
  if (sideBlocked) {
    const cnt = (s.blocked_tasks || 0) + (s.active_alerts || 0);
    sideBlocked.style.display = cnt > 0 ? 'inline-flex' : 'none';
    sideBlocked.textContent = String(cnt);
  }

  const sideBadge = document.getElementById('sidebar-source-badge');
  const mobText = document.getElementById('mobile-source-text');
  const fallbackBanner = document.getElementById('upstream-fallback-banner');
  if (sideBadge) {
    sideBadge.innerHTML = isLive
      ? `<span class="dot dot-green"></span><span>Mac2 实时在线 (${ov?._diagnostics?.latency_ms ?? 0}ms)</span>`
      : `<span class="dot dot-amber"></span><span>${ov?._source === 'mock' ? 'Mock 模式' : 'Mac2 降级模式'}</span>`;
  }
  if (mobText) mobText.textContent = isLive ? `${s.online_accounts ?? 0}/${s.total_accounts ?? 0} 在线` : 'Mock';
  if (fallbackBanner) {
    fallbackBanner.style.display = ov?._source === 'mock-fallback' ? 'flex' : 'none';
  }

  const brainText = document.getElementById('brain-status-text');
  if (brainText && state.brain) {
    brainText.textContent = state.brain.label || 'Muse 主控';
  }
  const mini = document.getElementById('chat-cluster-mini');
  if (mini && ov) {
    const diskStr = state.storage?.disk?.avail_gib ? ` · 磁盘 ${state.storage.disk.avail_gib}G` : '';
    mini.textContent = `${s.online_accounts ?? 0}/${s.total_accounts ?? 0} 账号在线 · 活跃 ${s.active_tasks ?? 0} · 成品 ${(state.artifacts?.projects || []).length}${diskStr}`;
  }

  // Populate composer target dropdown cleanly without losing current selection
  const targetSel = document.getElementById('composer-target');
  if (targetSel && ov?.accounts) {
    const prev = targetSel.value;
    const opts = [
      `<option value="">🧠 Muse 主控（${esc(state.brain?.label || 'Antigravity 真实对话')}）</option>`,
      ...ov.accounts.map(
        (a) =>
          `<option value="${esc(a.id)}">@ ${esc(a.display_name)} (${a.online ? '在线' : '离线'} · ${esc(a.email.split('@')[0])})</option>`
      ),
    ];
    targetSel.innerHTML = opts.join('');
    if ([...targetSel.options].some((o) => o.value === prev)) targetSel.value = prev;
  }
}

/* ===== TAB 1: CHAT RENDERING ===== */
function renderActionCard(msgId, card) {
  const doneNote = card.executed_note
    ? `<div class="badge badge-green" style="margin-top:4px;">✔ ${esc(card.executed_note)}</div>`
    : '';
  let bodyHtml = '';

  if (card.type === 'cluster_status' && Array.isArray(card.accounts)) {
    bodyHtml = `<div class="action-card-list">${card.accounts
      .map(
        (a) => `<div class="action-card-row">
          <span><span class="dot ${a.online ? 'dot-green' : 'dot-red'}" style="margin-right:6px;"></span><strong>${esc(a.display_name)}</strong></span>
          <span class="mono" style="font-size:12px;color:var(--muse-muted);">活跃 ${a.active_tasks ?? 0} / 槽位 ${a.max_concurrent_tasks ?? 4} · ${esc(a.primary_version || a.model || 'Neon')}</span>
        </div>`
      )
      .join('')}</div>`;
  } else if (card.type === 'task_plan' && Array.isArray(card.items)) {
    bodyHtml = `<div class="action-card-list">${card.items
      .map(
        (it, i) => `<div class="action-card-row">
          <span>${i + 1}. ${esc(it.title)}</span>
          <span class="badge badge-blue">${esc(it.account_name || it.account_id)}</span>
        </div>`
      )
      .join('')}</div>`;
  } else if (card.type === 'artifacts_list' && Array.isArray(card.projects)) {
    bodyHtml = `<div class="action-card-list">${card.projects
      .slice(0, 8)
      .map(
        (p) => `<div class="action-card-row">
          <span><strong>${esc(p.title || p.slug)}</strong> <span class="mono" style="font-size:11.5px;color:var(--muse-muted);">${esc(p.version || '')}</span></span>
          <a class="btn btn-sm btn-secondary" href="${esc(previewHref(p.preview_path || p.preview_url || `/preview/${p.slug}/index.html`))}" target="_blank" rel="noopener">试玩 ↗</a>
        </div>`
      )
      .join('')}</div>`;
  } else if (card.detail) {
    bodyHtml = `<div class="action-card-sub">${esc(card.detail)}</div>`;
  }

  const actionsHtml =
    Array.isArray(card.actions) && card.actions.length && !card.executed_note
      ? `<div class="action-card-footer">${card.actions
          .map(
            (act, i) => `<button type="button" class="btn btn-sm ${act.kind === 'primary' ? 'btn-cobalt' : 'btn-secondary'}" data-card-action="${i}" data-msg-id="${esc(msgId)}" data-card-id="${esc(card.id)}">${esc(act.label)}</button>`
          )
          .join('')}</div>`
      : '';

  return `<div class="action-card">
    <div class="action-card-head">
      <div>
        <div class="action-card-title">${esc(card.title || '执行卡片')}</div>
        ${card.subtitle ? `<div class="action-card-sub">${esc(card.subtitle)}</div>` : ''}
      </div>
      ${card.status ? `<span class="badge ${STATUS_META[card.status]?.cls || 'badge-slate'}">${esc(STATUS_META[card.status]?.label || card.status)}</span>` : ''}
    </div>
    ${bodyHtml}
    ${doneNote}
    ${actionsHtml}
  </div>`;
}

function renderChat(scrollToBottom = false) {
  const welcome = document.getElementById('chat-welcome');
  const stream = document.getElementById('chat-stream');
  if (!stream) return;

  const hasMsgs = state.messages.length > 0 || state.sending;
  if (welcome) welcome.style.display = hasMsgs ? 'none' : 'block';

  const parts = state.messages.map((m) => {
    const isUser = m.role === 'user';
    const label = isUser
      ? m.meta?.target_agent_id
        ? `你 → 直连 Agent`
        : '你'
      : m.meta?.intent_label || 'Muse 主控';
    const contentHtml = isUser ? esc(m.text).replace(/\n/g, '<br>') : `<div class="md-body">${renderMarkdown(m.text)}</div>`;
    const cardsHtml =
      Array.isArray(m.cards) && m.cards.length
        ? `<div class="cards-stack">${m.cards.map((c) => renderActionCard(m.id, c)).join('')}</div>`
        : '';

    return `<div class="msg-row ${isUser ? 'user' : 'assistant'}">
      <div class="msg-meta">
        <span>${esc(label)}</span>
        <span class="mono">${fmtTime(m.created_at)}</span>
      </div>
      <div class="msg-bubble">${contentHtml}</div>
      ${cardsHtml}
    </div>`;
  });

  if (state.sending) {
    const targetName = document.getElementById('composer-target')?.selectedOptions?.[0]?.textContent || 'Muse 主控';
    parts.push(`<div class="msg-row assistant">
      <div class="msg-meta"><span>${esc(targetName.replace(/^🧠\s*/, ''))}</span><span>正在思考…</span></div>
      <div class="msg-bubble" style="width:auto;">
        <div class="thinking-dots"><span></span><span></span><span></span></div>
      </div>
    </div>`);
  }

  stream.innerHTML = parts.join('');

  // Bind card action buttons
  stream.querySelectorAll('[data-card-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const msgId = btn.dataset.msgId;
      const cardId = btn.dataset.cardId;
      const actIdx = Number(btn.dataset.cardAction);
      const msg = state.messages.find((x) => x.id === msgId);
      const card = msg?.cards?.find((c) => c.id === cardId);
      const payload = card?.actions?.[actIdx];
      if (!payload) return;
      btn.disabled = true;
      btn.textContent = '执行中…';
      try {
        const res = await api('/api/dispatch/action', {
          method: 'POST',
          body: JSON.stringify({ message_id: msgId, card_id: cardId, action_payload: payload }),
        });
        showToast(res.note || '操作已执行');
        await refreshAll();
      } catch (err) {
        showToast(`执行失败：${err.message}`);
        btn.disabled = false;
      }
    });
  });

  if (scrollToBottom) {
    const sc = document.getElementById('chat-scroll');
    if (sc) sc.scrollTop = sc.scrollHeight;
  }
}

/* ===== TAB 2: AGENT MATRIX ===== */
function renderAgents() {
  const grid = document.getElementById('agents-grid');
  if (!grid || !state.overview) return;

  const accounts = (state.overview.accounts || []).filter((a) => {
    if (state.agentFilter === 'online') return a.online;
    if (state.agentFilter === 'working') return (a.working_tasks || 0) > 0;
    if (state.agentFilter === 'idle') return a.online && (a.working_tasks || 0) === 0;
    return true;
  });

  grid.innerHTML =
    accounts
      .map((a, idx) => {
        const activeLoad = a.active_tasks ?? 0;
        const cap = a.max_concurrent_tasks || 4;
        const pct = Math.min(100, Math.round((activeLoad / cap) * 100));
        const selected = state.selectedAgentId === a.id;
        return `<article class="agent-card ${selected ? 'selected' : ''}" data-agent-id="${esc(a.id)}">
          <div class="agent-head">
            <div class="agent-avatar" style="${getAvatarStyle(idx)}">${esc(getInitials(a.display_name, a.email))}</div>
            <div style="min-width:0;flex:1;">
              <div class="agent-name">
                <span class="dot ${a.online ? 'dot-green' : 'dot-red'}"></span>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(a.display_name)}</span>
              </div>
              <div class="agent-email mono">${esc(a.email)}</div>
            </div>
            <span class="badge ${a.online ? 'badge-green' : 'badge-red'}">${esc(a.default_model || 'Neon')}</span>
          </div>
          <div>
            <div class="agent-foot" style="margin-bottom:5px;">
              <span>活跃 ${activeLoad}/${cap} 槽 · 暂停 ${a.paused_tasks ?? 0}</span>
              <span class="mono">${a.working_tasks ? `干活 ${a.working_tasks}` : '待命中'}</span>
            </div>
            <div class="load-track"><div class="load-fill ${pct >= 75 ? 'warn' : ''}" style="width:${pct}%"></div></div>
          </div>
          ${a.primary_task_title ? `<div class="agent-primary-tag">${esc(a.primary_task_title)}</div>` : `<div class="agent-primary-tag" style="color:var(--muse-faint);">当前完全空闲</div>`}
        </article>`;
      })
      .join('') || `<div class="surface-card" style="grid-column:1/-1;text-align:center;color:var(--muse-muted);">当前筛选下暂无账号</div>`;

  grid.querySelectorAll('.agent-card').forEach((card) => {
    card.addEventListener('click', () => {
      state.selectedAgentId = card.dataset.agentId;
      renderAgents();
      if (window.innerWidth <= 980) openAgentDrawer(state.selectedAgentId);
    });
  });

  // Render desktop right inspector if an account is selected (auto-select first on desktop)
  if (!state.selectedAgentId && accounts.length && window.innerWidth > 980) {
    state.selectedAgentId = accounts[0].id;
  }
  const pane = document.getElementById('desktop-agent-detail');
  if (pane && state.selectedAgentId) {
    pane.innerHTML = buildAgentInspectorHtml(state.selectedAgentId);
    bindInspectorHandlers(pane, state.selectedAgentId);
  }
}

function buildAgentInspectorHtml(accountId) {
  const acc = (state.overview?.accounts || []).find((a) => a.id === accountId);
  if (!acc) return `<div style="padding:24px;text-align:center;color:var(--muse-muted);">请选择账号</div>`;
  const allTasks = (state.overview?.tasks || []).filter((t) => t.account_id === acc.id);
  const activeTasks = allTasks.filter((t) => !['paused', 'archived'].includes(t.status));
  const pausedTasks = allTasks.filter((t) => ['paused', 'archived'].includes(t.status));

  const renderTaskItem = (t) => {
    const st = STATUS_META[t.status] || { label: t.status, cls: 'badge-slate' };
    const isPaused = t.status === 'paused' || t.status === 'archived';
    return `<div class="inspector-task">
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
        <div class="inspector-task-title">${esc(t.title)}</div>
        <span class="badge ${st.cls}">${esc(st.label)}</span>
      </div>
      <div class="mono" style="font-size:11.5px;color:var(--muse-muted);">${esc(t.current_version || 'latest')} · 监工 ${t.supervise_enabled ? '开' : '关'}</div>
      ${t.last_summary ? `<div style="font-size:12px;color:var(--muse-ink-2);line-height:1.45;">${esc(t.last_summary.slice(0, 120))}…</div>` : ''}
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${t.preview_path ? `<a class="btn btn-sm btn-cobalt" href="${esc(previewHref(t.preview_path))}" target="_blank" rel="noopener">试玩 ↗</a>` : ''}
        <button type="button" class="btn btn-sm btn-secondary" data-insp-nudge="${esc(t.id)}">推一下</button>
        <button type="button" class="btn btn-sm btn-secondary" data-insp-pull="${esc(t.id)}">拉取</button>
        <button type="button" class="btn btn-sm btn-ghost" data-insp-toggle="${esc(t.id)}" data-paused="${isPaused ? '1' : '0'}">${isPaused ? '恢复' : '暂停'}</button>
      </div>
    </div>`;
  };

  const tasksPane = `
    <div style="display:grid;gap:10px;">
      <div style="font-size:12px;font-weight:700;color:var(--muse-muted);">活跃任务（${activeTasks.length}）</div>
      ${activeTasks.length ? activeTasks.map(renderTaskItem).join('') : `<div style="font-size:13px;color:var(--muse-faint);padding:8px 0;">该账号当前无活跃任务（安静待命中）</div>`}
      ${
        pausedTasks.length
          ? `<details style="margin-top:4px;">
              <summary style="cursor:pointer;font-size:12.5px;font-weight:600;color:var(--muse-muted);padding:4px 0;">展开已暂停/归档任务（${pausedTasks.length}）</summary>
              <div style="display:grid;gap:8px;margin-top:8px;">${pausedTasks.map(renderTaskItem).join('')}</div>
            </details>`
          : ''
      }
    </div>`;

  const chatPane = `
    <form class="inspector-chat-box" data-direct-chat-form="${esc(acc.id)}">
      <div style="font-size:12.5px;color:var(--muse-muted);line-height:1.5;">
        直接向 <strong>${esc(acc.display_name)}</strong>（<code>${esc(acc.email)}</code>）发送真实指令，将直达其 Chrome Gemini 对话。
      </div>
      <select class="input" name="task_id" style="font-size:12.5px;">
        <option value="">✨ 自动选择当前任务（无则新建单轮对话）</option>
        ${allTasks.map((t) => `<option value="${esc(t.id)}">${esc(t.title)} (${esc(t.status)})</option>`).join('')}
      </select>
      <textarea class="input" name="text" rows="4" placeholder="输入想对这个 Gemini 账号说的话或修改要求…" required style="resize:vertical;"></textarea>
      <button type="submit" class="btn btn-cobalt">发送到该 Gemini 对话</button>
    </form>`;

  return `
    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;">
      <div>
        <div style="font-size:16px;font-weight:700;">${esc(acc.display_name)}</div>
        <div class="mono" style="font-size:11.5px;color:var(--muse-muted);margin-top:2px;">${esc(acc.email)}</div>
      </div>
      <span class="badge ${acc.online ? 'badge-green' : 'badge-red'}">${acc.online ? '在线就绪' : '离线'}</span>
    </div>
    <div class="segmented" style="width:100%;">
      <button type="button" class="seg-btn ${state.inspectorTab === 'tasks' ? 'active' : ''}" data-insp-tab="tasks" style="flex:1;">任务管理 (${allTasks.length})</button>
      <button type="button" class="seg-btn ${state.inspectorTab === 'chat' ? 'active' : ''}" data-insp-tab="chat" style="flex:1;">💬 直聊该账号</button>
    </div>
    ${state.inspectorTab === 'tasks' ? tasksPane : chatPane}
  `;
}

function bindInspectorHandlers(root, accountId) {
  root.querySelectorAll('[data-insp-tab]').forEach((b) => {
    b.addEventListener('click', () => {
      state.inspectorTab = b.dataset.inspTab;
      root.innerHTML = buildAgentInspectorHtml(accountId);
      bindInspectorHandlers(root, accountId);
    });
  });

  root.querySelectorAll('[data-insp-nudge]').forEach((b) => {
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await api(`/api/tasks/${encodeURIComponent(b.dataset.inspNudge)}/nudge`, { method: 'POST', body: JSON.stringify({ force: true }) });
        showToast('已向 Gemini 发送续推');
        await refreshAll();
      } catch (e) {
        showToast(`失败：${e.message}`);
        b.disabled = false;
      }
    });
  });

  root.querySelectorAll('[data-insp-pull]').forEach((b) => {
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = '拉取中…';
      try {
        await api(`/api/tasks/${encodeURIComponent(b.dataset.inspPull)}/pull-artifact`, {
          method: 'POST',
          body: JSON.stringify({ from_chrome: true, sync_mac1: false }),
        });
        showToast('已拉取最新产物并更新预览');
        await refreshAll();
      } catch (e) {
        showToast(`拉取失败：${e.message}`);
        b.disabled = false;
        b.textContent = '拉取';
      }
    });
  });

  root.querySelectorAll('[data-insp-toggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const paused = b.dataset.paused === '1';
      b.disabled = true;
      try {
        await api(`/api/tasks/${encodeURIComponent(b.dataset.inspToggle)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: paused ? 'idle' : 'paused', supervise_enabled: false }),
        });
        showToast(paused ? '已恢复为待命' : '已暂停该任务');
        await refreshAll();
      } catch (e) {
        showToast(`操作失败：${e.message}`);
        b.disabled = false;
      }
    });
  });

  const form = root.querySelector('[data-direct-chat-form]');
  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = form.querySelector('textarea[name="text"]').value.trim();
      const taskId = form.querySelector('select[name="task_id"]').value;
      if (!text) return;
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      btn.textContent = '发送中…';
      try {
        await api('/api/dispatch/send', {
          method: 'POST',
          body: JSON.stringify({ text, target_agent_id: accountId, target_task_id: taskId }),
        });
        showToast('消息已直达该 Gemini 账号！可在「对话」页查看回执');
        form.reset();
        closeAgentDrawer();
        switchTab('dispatch');
        await refreshAll(true);
      } catch (err) {
        showToast(`发送失败：${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = '发送到该 Gemini 对话';
      }
    });
  }
}

function openAgentDrawer(accountId) {
  const acc = (state.overview?.accounts || []).find((a) => a.id === accountId);
  if (!acc) return;
  document.getElementById('drawer-agent-title').textContent = acc.display_name;
  document.getElementById('drawer-agent-sub').textContent = `${acc.email} · ${acc.default_model || 'Neon'}`;
  const body = document.getElementById('drawer-detail-body');
  body.innerHTML = buildAgentInspectorHtml(accountId);
  bindInspectorHandlers(body, accountId);
  const drawer = document.getElementById('agent-drawer');
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
}

function closeAgentDrawer() {
  const drawer = document.getElementById('agent-drawer');
  drawer.classList.remove('open');
  drawer.setAttribute('aria-hidden', 'true');
}

/* ===== TAB 3: EXECUTIVE DASHBOARD ===== */
function renderDashboard() {
  const ov = state.overview;
  if (!ov) return;
  const s = ov.summary || {};
  const projects = state.artifacts?.projects || [];
  const syncEl = document.getElementById('dash-sync-time');
  if (syncEl && state.lastSyncedAt) syncEl.textContent = `同步于 ${fmtTime(state.lastSyncedAt)}`;

  const diskStr = state.storage?.disk?.avail_gib ? `Mac2 磁盘剩余 ${state.storage.disk.avail_gib} GiB` : '实时直连 Mac2 :4310';
  document.getElementById('kpi-grid').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">在线 Agent 账号</div>
      <div class="kpi-val mono" style="color:var(--muse-teal);">${s.online_accounts ?? 0} <span style="font-size:15px;color:var(--muse-faint);">/ ${s.total_accounts ?? 0}</span></div>
      <div class="kpi-sub">全部 Pro · Neon 就绪</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">活跃任务 / 暂停</div>
      <div class="kpi-val mono">${s.active_tasks ?? 0} <span style="font-size:15px;color:var(--muse-faint);">/ ${s.paused_tasks ?? 0}</span></div>
      <div class="kpi-sub">干活 ${s.working_tasks ?? 0} · 空闲 ${s.idle_tasks ?? 0} · 监工 ${s.supervised_tasks ?? 0}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">可试玩落盘成品</div>
      <div class="kpi-val mono" style="color:var(--muse-cobalt);">${projects.length}</div>
      <div class="kpi-sub">${esc(diskStr)}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">阻塞与未处理告警</div>
      <div class="kpi-val mono" style="color:${(s.blocked_tasks || 0) + (s.active_alerts || 0) > 0 ? 'var(--muse-red)' : 'var(--muse-ink)'};">${(s.blocked_tasks || 0) + (s.active_alerts || 0)}</div>
      <div class="kpi-sub">${(s.blocked_tasks || 0) + (s.active_alerts || 0) === 0 ? '全池健康 · 0 阻塞' : '请切至任务总览排查'}</div>
    </div>
  `;

  // Sub-pane visibility
  document.getElementById('dash-pane-tasks').style.display = state.dashSubtab === 'tasks' ? 'flex' : 'none';
  document.getElementById('dash-pane-gallery').style.display = state.dashSubtab === 'gallery' ? 'flex' : 'none';
  document.getElementById('dash-pane-activity').style.display = state.dashSubtab === 'activity' ? 'flex' : 'none';
  document.getElementById('dash-search-bar').style.display = state.dashSubtab === 'activity' ? 'none' : 'flex';

  const q = state.dashSearch.trim().toLowerCase();

  // Sub-pane A: Tasks List
  const tasks = (ov.tasks || []).filter((t) => {
    if (state.dashFilter === 'active' && ['paused', 'archived'].includes(t.status)) return false;
    if (state.dashFilter === 'working' && t.status !== 'working') return false;
    if (state.dashFilter === 'idle' && t.status !== 'idle') return false;
    if (state.dashFilter === 'paused' && t.status !== 'paused' && t.status !== 'archived') return false;
    if (state.dashFilter === 'blocked' && t.status !== 'blocked') return false;
    if (q) {
      const hay = `${t.title} ${t.slug || ''} ${t.account_name || ''} ${t.account_email || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const countHint = document.getElementById('dash-task-count-hint');
  if (countHint) countHint.textContent = `显示 ${tasks.length} / 共 ${(ov.tasks || []).length} 项`;

  const listEl = document.getElementById('dash-tasks-list');
  listEl.innerHTML =
    tasks
      .map((t) => {
        const st = STATUS_META[t.status] || { label: t.status, cls: 'badge-slate' };
        const isPaused = t.status === 'paused' || t.status === 'archived';
        return `<div class="task-row">
          <div style="min-width:0;">
            <div class="task-row-title">${esc(t.title)}</div>
            <div class="task-row-sub">${esc(t.account_name || t.account_email)} · <span class="mono">${esc(t.slug || '')}</span></div>
          </div>
          <div class="mono" style="font-size:12px;color:var(--muse-muted);">${esc(t.current_version || 'latest')}</div>
          <div><span class="badge ${st.cls}">${esc(st.label)}</span></div>
          <div class="task-row-actions">
            ${t.preview_path ? `<a class="btn btn-sm btn-cobalt" href="${esc(previewHref(t.preview_path))}" target="_blank" rel="noopener">试玩 ↗</a>` : ''}
            <button type="button" class="btn btn-sm btn-secondary" data-dash-pull="${esc(t.id)}">拉取</button>
            <button type="button" class="btn btn-sm btn-ghost" data-dash-toggle="${esc(t.id)}" data-paused="${isPaused ? '1' : '0'}">${isPaused ? '恢复' : '暂停'}</button>
          </div>
        </div>`;
      })
      .join('') || `<div style="padding:32px;text-align:center;color:var(--muse-muted);font-size:13.5px;">当前筛选下暂无任务（可切换「全部」查看已暂停项目）</div>`;

  listEl.querySelectorAll('[data-dash-pull]').forEach((b) => {
    b.addEventListener('click', async () => {
      b.disabled = true;
      b.textContent = '拉取中…';
      try {
        await api(`/api/tasks/${encodeURIComponent(b.dataset.dashPull)}/pull-artifact`, {
          method: 'POST',
          body: JSON.stringify({ from_chrome: true, sync_mac1: false }),
        });
        showToast('拉取完成，可直接点试玩！');
        await refreshAll();
      } catch (e) {
        showToast(`拉取失败：${e.message}`);
        b.disabled = false;
        b.textContent = '拉取';
      }
    });
  });

  listEl.querySelectorAll('[data-dash-toggle]').forEach((b) => {
    b.addEventListener('click', async () => {
      const paused = b.dataset.paused === '1';
      b.disabled = true;
      try {
        await api(`/api/tasks/${encodeURIComponent(b.dataset.dashToggle)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: paused ? 'idle' : 'paused', supervise_enabled: false }),
        });
        showToast(paused ? '已恢复任务' : '已暂停任务');
        await refreshAll();
      } catch (e) {
        showToast(`失败：${e.message}`);
        b.disabled = false;
      }
    });
  });

  // Sub-pane B: Playable Builds Gallery
  const filteredBuilds = projects.filter((p) => {
    if (!q) return true;
    return `${p.title} ${p.slug} ${p.category || ''}`.toLowerCase().includes(q);
  });

  document.getElementById('projects-grid').innerHTML =
    filteredBuilds
      .map(
        (p) => `<article class="build-card">
          <div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <span class="badge ${p.slug.startsWith('hungry-') || p.slug.includes('block-blast') ? 'badge-blue' : 'badge-slate'}">${p.slug.startsWith('hungry-') || p.slug.includes('block-blast') ? 'Hungry Studio' : esc(p.category || '项目')}</span>
              <span class="mono" style="font-size:11.5px;color:var(--muse-muted);">${esc(p.version || 'latest')}</span>
            </div>
            <div class="build-title">${esc(p.title || p.slug)}</div>
            <div class="build-meta mono">${esc(p.slug)} · ${p.file_count ? `${p.file_count} 文件` : '单文件'}</div>
          </div>
          <div style="display:flex;gap:8px;">
            <a class="btn btn-cobalt btn-sm" style="flex:1;" href="${esc(previewHref(p.preview_path))}" target="_blank" rel="noopener">📱 在线试玩 ↗</a>
          </div>
        </article>`
      )
      .join('') || `<div class="surface-card" style="grid-column:1/-1;text-align:center;color:var(--muse-muted);">暂无匹配的落盘成品</div>`;

  // Sub-pane C: Events & Bridges
  const events = [...(ov.events || []).slice(0, 15), ...(ov.audit_events || []).slice(0, 10)];
  document.getElementById('event-feed').innerHTML =
    events
      .slice(0, 20)
      .map(
        (e) => `<div class="timeline-item">
          <span class="mono" style="color:var(--muse-faint);font-size:12px;">${fmtTime(e.ts || e.created_at)}</span>
          <span style="color:var(--muse-ink-2);">${esc(e.message || e.detail || '')}</span>
        </div>`
      )
      .join('') || `<div style="padding:18px 0;text-align:center;color:var(--muse-muted);font-size:13px;">暂无近期动态</div>`;

  const bridgesBadge = document.getElementById('bridges-count');
  if (bridgesBadge) {
    bridgesBadge.textContent = state.brain?.agy_available
      ? `Antigravity 已内置 · 额外桥接 ${state.bridges.length}`
      : `自定义桥接 ${state.bridges.length}`;
  }
}

/* ===== Navigation & Refresh ===== */
function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll('.side-btn, .nav-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
  if (tab === 'agents') renderAgents();
  if (tab === 'dashboard') renderDashboard();
}

async function refreshAll(scrollChat = false) {
  const [ov, msgs, arts, st] = await Promise.all([
    api('/api/overview'),
    api('/api/dispatch/messages'),
    api('/api/artifacts').catch(() => ({ projects: [] })),
    api('/api/storage').catch(() => null),
  ]);
  state.overview = ov;
  state.messages = msgs.messages || [];
  state.bridges = msgs.bridges || [];
  state.brain = msgs.brain || ov.brain || state.brain;
  state.artifacts = arts;
  state.storage = st;
  state.lastSyncedAt = Date.now();

  renderChromeMeta();
  renderChat(scrollChat);
  if (state.activeTab === 'agents') renderAgents();
  if (state.activeTab === 'dashboard') renderDashboard();
}

async function sendChatMessage(rawText) {
  const text = String(rawText || '').trim();
  if (!text || state.sending) return;

  const input = document.getElementById('dispatch-input');
  const sendBtn = document.getElementById('dispatch-send');
  const targetAgentId = document.getElementById('composer-target')?.value || '';

  // Optimistic user bubble + animated thinking indicator
  state.messages = [
    ...state.messages,
    { id: `opt-${Date.now()}`, role: 'user', text, cards: [], meta: { target_agent_id: targetAgentId || null }, created_at: Date.now() },
  ];
  state.sending = true;
  if (input) {
    input.value = '';
    input.style.height = 'auto';
  }
  if (sendBtn) sendBtn.disabled = true;
  renderChat(true);

  try {
    await api('/api/dispatch/send', {
      method: 'POST',
      body: JSON.stringify({ text, target_agent_id: targetAgentId }),
    });
    state.sending = false;
    await refreshAll(true);
  } catch (err) {
    state.sending = false;
    showToast(`发送失败：${err.message}`);
    await refreshAll(true);
  } finally {
    if (sendBtn) sendBtn.disabled = false;
    input?.focus();
  }
}

/* ===== Event Wiring ===== */
document.querySelectorAll('.side-btn, .nav-tab').forEach((b) => {
  b.addEventListener('click', () => switchTab(b.dataset.tab));
});

document.querySelectorAll('.starter-card').forEach((card) => {
  card.addEventListener('click', () => sendChatMessage(card.dataset.cmd));
});

const dispatchInput = document.getElementById('dispatch-input');
dispatchInput?.addEventListener('input', () => {
  dispatchInput.style.height = 'auto';
  dispatchInput.style.height = `${Math.min(dispatchInput.scrollHeight, 140)}px`;
});
dispatchInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendChatMessage(dispatchInput.value);
  }
});
document.getElementById('dispatch-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  sendChatMessage(dispatchInput?.value || '');
});

document.getElementById('btn-clear-chat')?.addEventListener('click', async () => {
  await api('/api/dispatch/clear', { method: 'POST', body: '{}' });
  state.messages = [];
  renderChat();
  showToast('已开启新对话');
});

document.querySelectorAll('#agents-filter-pills .pill-btn').forEach((b) => {
  b.addEventListener('click', () => {
    state.agentFilter = b.dataset.agentFilter;
    document.querySelectorAll('#agents-filter-pills .pill-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderAgents();
  });
});

document.getElementById('btn-toggle-add-account')?.addEventListener('click', () => {
  const f = document.getElementById('add-account-form');
  f.style.display = f.style.display === 'none' ? 'block' : 'none';
});
document.getElementById('btn-cancel-add-account')?.addEventListener('click', () => {
  document.getElementById('add-account-form').style.display = 'none';
});
document.getElementById('add-account-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        display_name: document.getElementById('new-acc-name').value.trim(),
        email: document.getElementById('new-acc-email').value.trim(),
        default_model: document.getElementById('new-acc-model').value,
      }),
    });
    e.target.reset();
    e.target.style.display = 'none';
    showToast('已新增 Worker Agent 账号');
    await refreshAll();
  } catch (err) {
    showToast(`新增失败：${err.message}`);
  }
});

document.getElementById('agents-refresh-btn')?.addEventListener('click', () => refreshAll().then(() => showToast('已刷新最新状态')));
document.getElementById('drawer-close-btn')?.addEventListener('click', closeAgentDrawer);
document.getElementById('agent-drawer')?.addEventListener('click', (e) => {
  if (e.target.id === 'agent-drawer') closeAgentDrawer();
});

document.querySelectorAll('#dash-subtabs .seg-btn').forEach((b) => {
  b.addEventListener('click', () => {
    state.dashSubtab = b.dataset.dashSubtab;
    document.querySelectorAll('#dash-subtabs .seg-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderDashboard();
  });
});

document.querySelectorAll('#dash-filters .pill-btn').forEach((b) => {
  b.addEventListener('click', () => {
    state.dashFilter = b.dataset.filter;
    document.querySelectorAll('#dash-filters .pill-btn').forEach((x) => x.classList.toggle('active', x === b));
    renderDashboard();
  });
});

document.getElementById('dash-search')?.addEventListener('input', (e) => {
  state.dashSearch = e.target.value;
  renderDashboard();
});

document.getElementById('btn-chrome-sync')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = '巡检中…';
  try {
    await api('/api/sync', { method: 'POST', body: '{}' });
    showToast('Chrome 9 账号巡检完成');
    await refreshAll();
  } catch (err) {
    showToast(`巡检失败：${err.message}`);
  } finally {
    btn.disabled = false;
    btn.textContent = '巡检 Chrome';
  }
});

document.getElementById('btn-watchdog-tick')?.addEventListener('click', async () => {
  try {
    await api('/api/watchdog/tick', { method: 'POST', body: '{}' });
    showToast('已执行一次监工检查');
    await refreshAll();
  } catch (err) {
    showToast(`执行失败：${err.message}`);
  }
});

document.getElementById('bridge-form')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/bridges', {
      method: 'POST',
      body: JSON.stringify({
        name: document.getElementById('bridge-name').value.trim(),
        kind: document.getElementById('bridge-kind').value,
        endpoint: document.getElementById('bridge-endpoint').value.trim(),
      }),
    });
    e.target.reset();
    showToast('自定义桥接已注册');
    await refreshAll();
  } catch (err) {
    showToast(`注册失败：${err.message}`);
  }
});

document.getElementById('btn-probe-upstream')?.addEventListener('click', async () => {
  const res = await api('/api/upstream/probe', { method: 'POST', body: '{}' });
  showToast(res.reachable ? `Mac2 实时连接已恢复 (${res.latency_ms}ms)` : `Mac2 仍不可达：${res.last_error || ''}`);
  await refreshAll();
});

document.querySelectorAll('[data-autorefresh-toggle]').forEach((b) => {
  b.addEventListener('click', () => {
    state.autoRefresh = !state.autoRefresh;
    const dBtn = document.getElementById('desktop-autorefresh-btn');
    if (dBtn) dBtn.textContent = state.autoRefresh ? '自动刷新：开 (20s)' : '自动刷新：关';
    showToast(state.autoRefresh ? '已开启 20 秒自动刷新' : '已暂停自动刷新');
  });
});

async function handleLogout() {
  await api('/api/auth/logout', { method: 'POST', body: '{}' });
  location.href = `${BASE}/login`;
}
document.getElementById('desktop-logout-btn')?.addEventListener('click', handleLogout);
document.getElementById('mobile-logout-btn')?.addEventListener('click', handleLogout);

// Live SSE updates + gentle 20s background polling
try {
  const es = new EventSource(`${BASE}/api/events/stream`);
  es.addEventListener('state_changed', () => {
    if (!state.sending) refreshAll(false).catch(() => {});
  });
} catch {}

setInterval(() => {
  if (state.autoRefresh && !state.sending && document.visibilityState === 'visible') {
    refreshAll(false).catch(() => {});
  }
}, 20_000);

refreshAll(true).catch((err) => showToast(`初始化失败：${err.message}`));
