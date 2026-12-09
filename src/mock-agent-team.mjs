/**
 * Stateful Mock Agent Team Backend matching AGENT_TEAM_API_CONTRACT.md
 * Used when AGENT_TEAM_MODE=mock or when Mac2 live Agent Team API (localhost:4310) is offline.
 */
export function createMockAgentTeam() {
  const now = Date.now();
  const iso = (offsetMin = 0) => new Date(now + offsetMin * 60_000).toISOString();

  const accounts = [
    {
      id: 'acc-gemini-1',
      email: 'worker1@example.com',
      display_name: 'Gemini Pro #1',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 1',
      notes: '主力游戏像素级复刻账号',
    },
    {
      id: 'acc-gemini-2',
      email: 'worker2@example.com',
      display_name: 'Gemini Pro #2',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 2',
      notes: 'War3 & RTS 专项',
    },
    {
      id: 'acc-gemini-3',
      email: 'worker3@example.com',
      display_name: 'Gemini Pro #3',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 3',
      notes: '深度研报与数据抓取',
    },
    {
      id: 'acc-gemini-4',
      email: 'worker4@example.com',
      display_name: 'Gemini Pro #4',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 4',
      notes: '前端交互原型',
    },
    {
      id: 'acc-gemini-5',
      email: 'worker5@example.com',
      display_name: 'Gemini Pro #5',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 5',
      notes: '低负载机动账号',
    },
    {
      id: 'acc-gemini-6',
      email: 'worker6@example.com',
      display_name: 'Gemini Pro #6',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 6',
      notes: '定时巡检与文档汇总',
    },
    {
      id: 'acc-gemini-7',
      email: 'worker7@example.com',
      display_name: 'Gemini Pro #7',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: false,
      chrome_profile: 'Profile 7',
      notes: '待重新扫码登录',
    },
    {
      id: 'acc-gemini-8',
      email: 'worker8@example.com',
      display_name: 'Gemini Pro #8',
      provider: 'gemini-web',
      plan: 'Pro',
      default_model: 'Neon',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'Profile 8',
      notes: '备用高配池',
    },
    {
      id: 'acc-codex-1',
      email: 'codex-master@local',
      display_name: 'Codex CLI Master',
      provider: 'codex',
      plan: 'Team',
      default_model: 'GPT-5.3-Codex',
      max_concurrent_tasks: 3,
      online: true,
      chrome_profile: 'CLI',
      notes: 'Mac2 本地代码构建与审查',
    },
    {
      id: 'acc-antigravity-1',
      email: 'antigravity@local',
      display_name: 'Antigravity Master',
      provider: 'antigravity',
      plan: 'Ultra',
      default_model: 'Gemini-3-Pro',
      max_concurrent_tasks: 4,
      online: true,
      chrome_profile: 'MCP',
      notes: '主控调度与跨项目编排',
    },
  ];

  const tasks = [
    {
      id: 'task-war3',
      account_id: 'acc-gemini-2',
      title: 'War3 像素级网页复刻',
      category: 'game',
      task_type: 'chat_task',
      model: 'Neon',
      status: 'idle',
      version: 'v014',
      target_goal: '完成人族/兽族单位寻路、小地图迷雾与战斗音效闭环，并打包 zip 同步 Mac1',
      workspace_path: '~/workspace/projects/war3-pixel',
      slug: 'war3-pixel',
      entry: 'index.html',
      supervise_enabled: true,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 3,
      synced_mac1: false,
      summary: '已完成 v014 单位选中框与资源采集条，当前等待下一轮推一下或拉取体验。',
      updated_at: iso(-8),
    },
    {
      id: 'task-match-factory',
      account_id: 'acc-gemini-1',
      title: 'Match Factory! 像素级网页复刻',
      category: 'game',
      task_type: 'scheduled',
      model: 'Neon',
      status: 'working',
      version: 'v012',
      target_goal: '3D 物理堆叠消除手感优化与 60fps 粒子特效',
      workspace_path: '~/workspace/projects/match-factory',
      slug: 'match-factory',
      entry: 'index.html',
      supervise_enabled: true,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 5,
      synced_mac1: true,
      summary: '正在生成 v013 关卡连击反馈与音频池复用逻辑。',
      updated_at: iso(-2),
    },
    {
      id: 'task-balatro',
      account_id: 'acc-gemini-1',
      title: 'Balatro 肉鸽卡牌 H5 版',
      category: 'game',
      task_type: 'chat_task',
      model: 'Neon',
      status: 'idle',
      version: 'v009',
      target_goal: '补充 20 张小丑牌结算动画与移动端竖屏手势',
      workspace_path: '~/workspace/projects/balatro-h5',
      slug: 'balatro-h5',
      entry: 'index.html',
      supervise_enabled: false,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 1,
      synced_mac1: true,
      summary: 'v009 牌型计分引擎就绪，空闲等待续推。',
      updated_at: iso(-16),
    },
    {
      id: 'task-ai-report',
      account_id: 'acc-gemini-3',
      title: '2026 AI Agent 算力供应链周报',
      category: 'research',
      task_type: 'scheduled',
      model: 'Neon',
      status: 'scheduled',
      version: 'Pass 10',
      target_goal: '每小时抓取最新产业链动态并输出结构化简报',
      workspace_path: '~/workspace/projects/ai-supply-report',
      slug: 'ai-supply-report',
      entry: 'index.html',
      supervise_enabled: false,
      idle_threshold_min: 10,
      cooldown_min: 60,
      max_nudges_per_day: 12,
      nudges_today: 2,
      synced_mac1: true,
      summary: '定时等待下次整点触发（已产出 Pass 10）。',
      updated_at: iso(-25),
    },
    {
      id: 'task-coke-ui',
      account_id: 'acc-gemini-4',
      title: 'Coke-Muse 移动端手势交互调研',
      category: 'product',
      task_type: 'chat_task',
      model: 'Neon',
      status: 'working',
      version: 'v004',
      target_goal: '输出单手底部 Tab 与卡片确认流交互规范',
      workspace_path: '~/workspace/projects/muse-gesture',
      slug: 'muse-gesture',
      entry: 'index.html',
      supervise_enabled: true,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 2,
      synced_mac1: false,
      summary: '正在整理 390×844 拇指热区测量数据。',
      updated_at: iso(-4),
    },
    {
      id: 'task-auth-audit',
      account_id: 'acc-gemini-7',
      title: 'Edge Gateway 登录态异常排查',
      category: 'ops',
      task_type: 'chat_task',
      model: 'Neon',
      status: 'blocked',
      version: 'v002',
      target_goal: '核查反向隧道超时重试逻辑',
      workspace_path: '',
      slug: '',
      entry: '',
      supervise_enabled: false,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 0,
      synced_mac1: false,
      summary: '账号 #7 Chrome 登录失效，触发自动熔断标红。',
      updated_at: iso(-40),
    },
    {
      id: 'task-codex-build',
      account_id: 'acc-codex-1',
      title: 'Muse Bot 核心服务与测试脚手架',
      category: 'code',
      task_type: 'chat_task',
      model: 'GPT-5.3-Codex',
      status: 'working',
      version: 'local-395',
      target_goal: '完成 Node 24 原生 HTTP + SQLite 后端与 E2E 验收',
      workspace_path: '~/workspace/muse-bot',
      slug: '',
      entry: '',
      supervise_enabled: false,
      idle_threshold_min: 5,
      cooldown_min: 30,
      max_nudges_per_day: 24,
      nudges_today: 0,
      synced_mac1: true,
      summary: '正在执行安全边界校验与单元测试。',
      updated_at: iso(-1),
    },
    {
      id: 'task-ag-orch',
      account_id: 'acc-antigravity-1',
      title: '全池负载均衡与自动交接策略',
      category: 'ops',
      task_type: 'scheduled',
      model: 'Gemini-3-Pro',
      status: 'scheduled',
      version: 'v007',
      target_goal: '监控空闲率并协助跨号续接',
      workspace_path: '',
      slug: '',
      entry: '',
      supervise_enabled: true,
      idle_threshold_min: 15,
      cooldown_min: 45,
      max_nudges_per_day: 16,
      nudges_today: 1,
      synced_mac1: false,
      summary: '待命调度中，当前池内 5 号/6 号/8 号负载最低。',
      updated_at: iso(-12),
    },
  ];

  const events = [
    {
      id: 'evt-1',
      type: 'nudge',
      account_id: 'acc-gemini-1',
      task_id: 'task-match-factory',
      message: 'Watchdog 自动续推 Match Factory! (v012 -> v013)',
      created_at: iso(-3),
    },
    {
      id: 'evt-2',
      type: 'blocked',
      account_id: 'acc-gemini-7',
      task_id: 'task-auth-audit',
      message: '检测到 Gemini Pro #7 登录过期，监工已自动熔断停止',
      created_at: iso(-38),
    },
    {
      id: 'evt-3',
      type: 'sync',
      account_id: 'acc-gemini-2',
      task_id: 'task-war3',
      message: 'Chrome CDP 巡检完成：War3 像素级网页复刻 已就绪 (v014)',
      created_at: iso(-8),
    },
  ];

  const projects = [
    {
      slug: 'war3-pixel',
      title: 'War3 像素级网页复刻',
      version: 'v014',
      entry: 'index.html',
      account_id: 'acc-gemini-2',
      task_id: 'task-war3',
      synced_mac1: false,
      updated_at: iso(-8),
    },
    {
      slug: 'match-factory',
      title: 'Match Factory! 像素级网页复刻',
      version: 'v012',
      entry: 'index.html',
      account_id: 'acc-gemini-1',
      task_id: 'task-match-factory',
      synced_mac1: true,
      updated_at: iso(-2),
    },
    {
      slug: 'balatro-h5',
      title: 'Balatro 肉鸽卡牌 H5 版',
      version: 'v009',
      entry: 'index.html',
      account_id: 'acc-gemini-1',
      task_id: 'task-balatro',
      synced_mac1: true,
      updated_at: iso(-16),
    },
    {
      slug: 'ai-supply-report',
      title: '2026 AI Agent 算力供应链周报',
      version: 'Pass 10',
      entry: 'index.html',
      account_id: 'acc-gemini-3',
      task_id: 'task-ai-report',
      synced_mac1: true,
      updated_at: iso(-25),
    },
  ];

  let syncStatus = {
    connected: true,
    mode: 'mock',
    cdp_url: 'http://127.0.0.1:9222',
    last_sync_at: iso(-5),
  };
  let watchdogLastTickAt = iso(-3);

  function addEvent(type, accountId, taskId, message) {
    events.unshift({
      id: `evt-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      type,
      account_id: accountId || '',
      task_id: taskId || '',
      message,
      created_at: new Date().toISOString(),
    });
    if (events.length > 80) events.length = 80;
  }

  function computeAccountsWithLoad() {
    return accounts.map((acc) => {
      const accTasks = tasks.filter((t) => t.account_id === acc.id);
      const activeCount = accTasks.filter((t) => t.status === 'working' || t.status === 'scheduled').length;
      const primaryTask = accTasks[0] || null;
      return {
        ...acc,
        active_tasks: activeCount,
        total_tasks: accTasks.length,
        primary_task: primaryTask
          ? { id: primaryTask.id, title: primaryTask.title, version: primaryTask.version, status: primaryTask.status }
          : null,
      };
    });
  }

  function computeSummary() {
    const accs = computeAccountsWithLoad();
    return {
      online_accounts: accs.filter((a) => a.online).length,
      total_accounts: accs.length,
      working_tasks: tasks.filter((t) => t.status === 'working').length,
      idle_tasks: tasks.filter((t) => t.status === 'idle').length,
      scheduled_tasks: tasks.filter((t) => t.status === 'scheduled').length,
      blocked_tasks: tasks.filter((t) => t.status === 'blocked').length,
      total_tasks: tasks.length,
      nudges_today: tasks.reduce((sum, t) => sum + (t.nudges_today || 0), 0),
    };
  }

  function findTask(id) {
    return tasks.find((t) => t.id === id) || null;
  }

  function recommendAccount(title = '', category = 'general') {
    const titleLower = String(title).toLowerCase();
    const duplicates = titleLower
      ? tasks.filter((t) => t.title.toLowerCase().includes(titleLower) || titleLower.includes(t.title.toLowerCase().slice(0, 6)))
      : [];
    const accs = computeAccountsWithLoad()
      .filter((a) => a.online)
      .sort((a, b) => {
        if (a.total_tasks !== b.total_tasks) return a.total_tasks - b.total_tasks;
        return a.active_tasks - b.active_tasks;
      });
    const recommended = accs[0] || computeAccountsWithLoad()[0];
    return {
      has_duplicate_risk: duplicates.length > 0,
      duplicates: duplicates.map((d) => ({ id: d.id, title: d.title, account_id: d.account_id, status: d.status })),
      recommended_account: recommended,
      category,
    };
  }

  return {
    getOverview() {
      return {
        summary: computeSummary(),
        accounts: computeAccountsWithLoad(),
        tasks: [...tasks],
        events: [...events],
        settings: { cdp_url: syncStatus.cdp_url, mode: 'mock' },
        sync_status: syncStatus,
        watchdog_last_tick_at: watchdogLastTickAt,
      };
    },
    getAccounts() {
      return { accounts: computeAccountsWithLoad() };
    },
    createAccount(body) {
      const acc = {
        id: `acc-${Date.now()}`,
        email: body.email || `worker${accounts.length + 1}@example.com`,
        display_name: body.display_name || `Worker #${accounts.length + 1}`,
        provider: body.provider || 'gemini-web',
        plan: body.plan || 'Pro',
        default_model: body.default_model || 'Neon',
        max_concurrent_tasks: Number(body.max_concurrent_tasks || 4),
        online: true,
        chrome_profile: `Profile ${accounts.length + 1}`,
        notes: body.notes || '',
      };
      accounts.push(acc);
      addEvent('account', acc.id, '', `新增 Worker 账号 ${acc.display_name} (${acc.email})`);
      return { ok: true, account: acc };
    },
    patchAccount(id, body = {}) {
      const acc = accounts.find((a) => a.id === id);
      if (!acc) return null;
      if (typeof body.online === 'boolean') acc.online = body.online;
      if (body.notes !== undefined) acc.notes = String(body.notes);
      if (body.default_model) acc.default_model = String(body.default_model);
      if (body.max_concurrent_tasks !== undefined) {
        acc.max_concurrent_tasks = Math.max(1, Number(body.max_concurrent_tasks) || 4);
      }
      addEvent('account', acc.id, '', `更新账号 ${acc.display_name} 状态（${acc.online ? '在线就绪' : '离线维护'}）`);
      return { ok: true, account: computeAccountsWithLoad().find((a) => a.id === id) || acc };
    },
    getTasks() {
      return { tasks: [...tasks] };
    },
    createTask(body) {
      const accId = body.account_id || recommendAccount(body.title, body.category).recommended_account.id;
      const t = {
        id: `task-${Date.now()}`,
        account_id: accId,
        title: body.title || '未命名任务',
        category: body.category || 'general',
        task_type: body.task_type || 'chat_task',
        model: body.model || 'Neon',
        status: body.dispatch_now ? 'working' : 'idle',
        version: 'v001',
        target_goal: body.target_goal || body.dispatch_prompt || '',
        workspace_path: body.workspace_path || '',
        slug: '',
        entry: '',
        supervise_enabled: Boolean(body.supervise_enabled),
        idle_threshold_min: 5,
        cooldown_min: 30,
        max_nudges_per_day: 24,
        nudges_today: 0,
        synced_mac1: false,
        summary: body.dispatch_now ? '已派发，Worker 正在执行首轮生成。' : '任务已创建，等待派发。',
        updated_at: new Date().toISOString(),
      };
      tasks.unshift(t);
      addEvent('dispatch', accId, t.id, `向 ${accId} 派发任务：${t.title}`);
      return { ok: true, task: t };
    },
    patchTask(id, body) {
      const t = findTask(id);
      if (!t) return null;
      const prevTitle = t.title;
      const fields = [
        'title',
        'target_goal',
        'category',
        'status',
        'supervise_enabled',
        'idle_threshold_min',
        'cooldown_min',
        'max_nudges_per_day',
        'nudge_prompt',
        'workspace_path',
      ];
      for (const f of fields) {
        if (body[f] !== undefined) {
          if (f === 'title') {
            const nextTitle = String(body[f]).trim();
            if (nextTitle) t.title = nextTitle.slice(0, 80);
          } else {
            t[f] = body[f];
          }
        }
      }
      t.updated_at = new Date().toISOString();
      const detailMsg =
        t.title !== prevTitle
          ? `重命名任务：${prevTitle} → ${t.title}`
          : `更新任务 ${t.title} 配置（监工: ${t.supervise_enabled ? '开启' : '关闭'}）`;
      addEvent('update', t.account_id, t.id, detailMsg);
      return { ok: true, task: t };
    },
    nudgeTask(id, body = {}) {
      const t = findTask(id);
      if (!t) return null;
      t.nudges_today = (t.nudges_today || 0) + 1;
      t.status = 'working';
      t.updated_at = new Date().toISOString();
      t.summary = body.prompt ? `已续推（自定义指令）：${body.prompt}` : '已发送续推指令，Worker 正在继续迭代。';
      addEvent('nudge', t.account_id, t.id, `手动推一下：${t.title} (${t.version})`);
      return { ok: true, task: t, nudged: true };
    },
    dispatchTask(id, body = {}) {
      const t = findTask(id);
      if (!t) return null;
      t.status = 'working';
      t.updated_at = new Date().toISOString();
      t.summary = body.prompt ? `已派发新指令：${body.prompt}` : '已重新派发任务。';
      addEvent('dispatch', t.account_id, t.id, `派发执行：${t.title}`);
      return { ok: true, task: t };
    },
    requestZip(id) {
      const t = findTask(id);
      if (!t) return null;
      t.updated_at = new Date().toISOString();
      addEvent('zip', t.account_id, t.id, `已向 Gemini 对话请求打包最新 zip：${t.title}`);
      return { ok: true, task: t, zip_requested: true };
    },
    pullArtifact(id, body = {}) {
      const t = findTask(id);
      if (!t) return null;
      if (body.sync_mac1 !== false) t.synced_mac1 = true;
      t.updated_at = new Date().toISOString();
      const proj = projects.find((p) => p.task_id === t.id);
      if (proj && body.sync_mac1 !== false) proj.synced_mac1 = true;
      addEvent('pull', t.account_id, t.id, `已拉取产物并同步 Mac1：${t.title} (${t.version})`);
      return { ok: true, task: t, synced_mac1: t.synced_mac1, slug: t.slug || 'war3-pixel' };
    },
    syncMac1(id) {
      return this.pullArtifact(id, { sync_mac1: true });
    },
    handoffTask(id, body = {}) {
      const t = findTask(id);
      if (!t) return null;
      const prev = t.account_id;
      const targetId = body.target_account_id || recommendAccount(t.title, t.category).recommended_account.id;
      t.account_id = targetId;
      t.status = body.auto_upload_and_start !== false ? 'working' : 'idle';
      t.updated_at = new Date().toISOString();
      t.summary = `已从 ${prev} 跨号续接至 ${targetId}。${body.extra_instructions || ''}`.trim();
      addEvent('handoff', targetId, t.id, `跨号续接：${t.title} (${prev} -> ${targetId})`);
      return { ok: true, task: t, from_account_id: prev, target_account_id: targetId };
    },
    recommend(title, category) {
      return recommendAccount(title, category);
    },
    triggerSync() {
      syncStatus = { ...syncStatus, last_sync_at: new Date().toISOString() };
      addEvent('sync', '', '', '已完成全池 Chrome CDP 巡检，共扫描 8 个 Gemini Pro 标签页');
      return { ok: true, sync_status: syncStatus, scanned_tabs: 8 };
    },
    triggerWatchdogTick() {
      watchdogLastTickAt = new Date().toISOString();
      addEvent('watchdog', '', '', '执行一次全池 Watchdog 监工周期（无新增熔断）');
      return { ok: true, watchdog_last_tick_at: watchdogLastTickAt, nudged_count: 0 };
    },
    getArtifacts() {
      return {
        projects: [...projects],
        recent_downloads: projects.map((p) => ({
          filename: `${p.slug}-${p.version}.zip`,
          slug: p.slug,
          updated_at: p.updated_at,
        })),
        handoffs: events.filter((e) => e.type === 'handoff'),
      };
    },
    renderMockPreview(slug) {
      const proj = projects.find((p) => p.slug === slug) || {
        slug,
        title: slug,
        version: 'v001',
        synced_mac1: false,
      };
      return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${proj.title} · Muse Bot 预览</title>
  <style>
    body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Noto Sans SC',sans-serif;background:#FBF9F5;color:#111827;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;}
    .card{max-width:520px;width:100%;background:#fff;border:1px solid #E5E7EB;border-radius:20px;padding:28px;box-shadow:0 12px 32px rgba(17,24,39,.06);}
    .badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#DBEAFE;color:#1E3A8A;font-size:12px;font-weight:600;}
    h1{margin:12px 0 8px;font-size:22px;}
    p{color:#4B5563;line-height:1.6;font-size:14px;}
    .meta{margin-top:16px;padding:12px;border-radius:12px;background:#F3EFE6;font-family:ui-monospace,monospace;font-size:12px;color:#374151;}
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Muse Bot Authenticated Preview · ${proj.version}</span>
    <h1>${proj.title}</h1>
    <p>这是通过 Muse Bot 安全反代（需登录后访问）提供的项目在线体验预览页。当 Mac2 Agent Team 服务在线时，将直接透传真实落盘产物页面。</p>
    <div class="meta">slug: ${proj.slug} | synced_mac1: ${String(proj.synced_mac1)}</div>
  </div>
</body>
</html>`;
    },
  };
}
