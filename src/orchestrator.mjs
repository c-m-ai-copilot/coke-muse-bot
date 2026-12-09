import crypto from 'node:crypto';

function uid(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

function inferCategory(text) {
  if (/(游戏|关卡|像素|音效|渲染|game|war3|balatro|match)/i.test(text)) return 'game';
  if (/(调研|研报|周报|分析|数据|竞品|research|report)/i.test(text)) return 'research';
  if (/(代码|接口|测试|脚本|部署|重构|后端|前端|code|api|playwright)/i.test(text)) return 'code';
  if (/(巡检|监控|告警|隧道|登录|ops|watchdog)/i.test(text)) return 'ops';
  return 'general';
}

function parseSubtasks(rawText) {
  const cleaned = rawText
    .replace(/^(请|帮我|麻烦)?(自动)?(拆解|拆分|规划|分解|并行|同时)(一下|并派发|任务|执行|做)?[：:\s]*/i, '')
    .trim();

  // Pattern 1: Explicit numbered items like "1. xxx 2. yyy" or "1、xxx 2、yyy"
  const numbered = cleaned
    .split(/(?:^|\s+)\d+[.、)）]\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (numbered.length >= 2) {
    return numbered.slice(0, 4).map((title) => ({ title: title.slice(0, 56), category: inferCategory(title) }));
  }

  // Pattern 2: Delimited list with ； ; 、 / + or "含..."
  const includeMatch = cleaned.match(/^(.+?)[，,]\s*(?:包含|包括|含|分为)[：:\s]*(.+)$/);
  if (includeMatch) {
    const rootGoal = includeMatch[1].trim();
    const parts = includeMatch[2]
      .split(/[、，,;；和与+]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (parts.length >= 2) {
      return parts.slice(0, 4).map((p) => {
        const title = `${rootGoal} · ${p}`.slice(0, 56);
        return { title, category: inferCategory(title) };
      });
    }
  }

  const semiParts = cleaned
    .split(/[;；\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  if (semiParts.length >= 2) {
    return semiParts.slice(0, 4).map((title) => ({ title: title.slice(0, 56), category: inferCategory(title) }));
  }

  // Pattern 3: Auto-decompose a single complex goal into 3 parallelizable tracks
  const core = (cleaned || rawText).slice(0, 36);
  const cat = inferCategory(core);
  if (cat === 'game') {
    return [
      { title: `${core} · 核心玩法与画面实现`, category: 'game' },
      { title: `${core} · 交互手感与音效反馈`, category: 'game' },
      { title: `${core} · 双端验收测试与 Zip 打包`, category: 'code' },
    ];
  }
  if (cat === 'research') {
    return [
      { title: `${core} · 公开资料与数据采集`, category: 'research' },
      { title: `${core} · 竞品对比与核心结论提炼`, category: 'research' },
      { title: `${core} · 可视化简报与落盘预览`, category: 'product' },
    ];
  }
  return [
    { title: `${core} · 方案拆解与架构设计`, category: cat },
    { title: `${core} · 核心模块开发实现`, category: 'code' },
    { title: `${core} · 自动化测试与发布验证`, category: 'code' },
  ];
}

export function createOrchestrator({ client, store, bridge, config }) {
  const basePreviewUrl = (slug, entry = 'index.html') =>
    `${config.basePath}/preview/${encodeURIComponent(slug)}/${entry}`;

  function findRecentReferencedTask(tasks) {
    const history = store.listMessages(30);
    for (let i = history.length - 1; i >= 0; i--) {
      const m = history[i];
      if (!Array.isArray(m.cards)) continue;
      for (let j = m.cards.length - 1; j >= 0; j--) {
        const c = m.cards[j];
        if (c.task_id) {
          const hit = tasks.find((t) => t.id === c.task_id);
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  function findTaskByQuery(tasks, query) {
    if (/(刚才|上一个|那个任务|这个任务|那个项目|这个项目|它|上一轮)/.test(query)) {
      const recent = findRecentReferencedTask(tasks);
      if (recent) return recent;
    }
    const q = query.toLowerCase();
    const tokens = q
      .replace(/[把将给向到从在的了！!？?。.,，@]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 2 &&
          !['mac1', 'mac2', '拉到', '同步', '推一下', '一下', '任务', '游戏', '所有', '空闲', '状态', '查看', '跨号', '续接'].includes(w)
      );

    for (const tok of tokens) {
      const hit = tasks.find(
        (t) =>
          t.title.toLowerCase().includes(tok) ||
          (t.slug && t.slug.toLowerCase().includes(tok)) ||
          String(t.id).toLowerCase().includes(tok)
      );
      if (hit) return hit;
    }
    return null;
  }

  function findAccountByMention(accounts, query) {
    const mention = query.match(/@([^\s，,。！!？?]+)/);
    if (!mention) return null;
    const key = mention[1].toLowerCase();
    return (
      accounts.find(
        (a) =>
          a.id.toLowerCase().includes(key) ||
          a.display_name.toLowerCase().replace(/\s+/g, '').includes(key.replace(/\s+/g, '')) ||
          a.email.toLowerCase().includes(key)
      ) || null
    );
  }

  function rankOnlineAccounts(accounts, excludeId = '') {
    return [...accounts]
      .filter((a) => a.online && a.id !== excludeId)
      .sort((a, b) => {
        const loadA = (a.total_tasks || 0) / (a.max_concurrent_tasks || 4);
        const loadB = (b.total_tasks || 0) / (b.max_concurrent_tasks || 4);
        if (loadA !== loadB) return loadA - loadB;
        return (a.active_tasks || 0) - (b.active_tasks || 0);
      });
  }

  async function handleCommand(rawText, actor = 'muse') {
    const text = String(rawText || '').trim();
    const now = Date.now();
    const userMsg = {
      id: uid('msg'),
      role: 'user',
      text,
      cards: [],
      meta: { actor },
      created_at: now,
    };
    store.addMessage(userMsg);

    let intent = 'general_dispatch';
    let intentLabel = '智能派发';
    let replyText = '';
    const cards = [];

    const overviewRes = await client.getOverview();
    const overview = overviewRes.data;
    const tasks = overview.tasks || [];
    const accounts = overview.accounts || [];

    // -1. 斜杠命令速查 (/help) 与快捷别名归一化
    if (/^\/help\b/i.test(text)) {
      intent = 'slash_help';
      intentLabel = '指令速查';
      replyText =
        '支持以下常用斜杠与自然语言调度指令：\n' +
        '- `/status` 或「查看全队状态」：查看 9 账号实时负载与主任务\n' +
        '- `/blocked` 或「排查阻塞告警任务」：定位异常任务并一键跨号抢救\n' +
        '- `/artifacts` 或「查看所有落盘项目」：查看版本与一键同步 Mac1\n' +
        '- `/nudge`：批量唤醒全池所有空闲任务\n' +
        '- `/sync` / `/watchdog`：立即巡检 Chrome 或执行一次监工心跳\n' +
        '- `拆解任务：...`：自动拆分 3 轨子任务并分配低负载账号\n' +
        '- `@账号名 ...`：定向派发（输入 `@` 自动补全在线账号）\n' +
        '- `把 War3 改名为 ...` / `把刚才那个任务推一下`：支持多轮指代与重命名';
      cards.push({
        id: uid('card'),
        type: 'task_action',
        title: '快捷调度入口',
        subtitle: '点击直接执行巡检或监工心跳',
        status: 'pending',
        actions: [
          { id: 'help_sync', label: '立即巡检 Chrome', kind: 'primary', action: 'sync_chrome' },
          { id: 'help_wd', label: '执行一次监工', kind: 'secondary', action: 'watchdog_tick' },
        ],
      });
    }
    // -0.7. 斜杠命令 /sync & /watchdog
    else if (/^\/sync\b/i.test(text)) {
      intent = 'sync_chrome';
      intentLabel = 'Chrome 巡检';
      const r = await client.triggerSync();
      replyText = `已完成全池 Chrome 巡检，共扫描 **${r.data?.scanned_tabs ?? 8}** 个标签页。`;
      cards.push({
        id: uid('card'),
        type: 'task_action',
        title: 'Chrome 全池巡检完成',
        subtitle: `扫描 ${r.data?.scanned_tabs ?? 8} 个标签页`,
        status: 'completed',
        executed_note: '已完成一次 Chrome 巡检',
        actions: [{ id: 'rerun_sync', label: '立即巡检 Chrome', kind: 'secondary', action: 'sync_chrome' }],
      });
    } else if (/^\/watchdog\b/i.test(text)) {
      intent = 'watchdog_tick';
      intentLabel = '监工心跳';
      await client.triggerWatchdogTick();
      replyText = '已执行一次 Watchdog 自动监工心跳检查。';
      cards.push({
        id: uid('card'),
        type: 'task_action',
        title: 'Watchdog 监工心跳已执行',
        subtitle: '全池自动监工状态已更新',
        status: 'completed',
        executed_note: '已执行一次 Watchdog 监工',
        actions: [{ id: 'rerun_wd', label: '执行一次监工', kind: 'secondary', action: 'watchdog_tick' }],
      });
    }
    // -0.5. 斜杠命令 /nudge：一键批量续推全池所有空闲任务
    else if (/^\/nudge\b/i.test(text)) {
      intent = 'batch_nudge';
      intentLabel = '批量续推';
      const idleTasks = tasks.filter((t) => t.status === 'idle');
      if (idleTasks.length === 0) {
        replyText = '当前全池没有处于空闲状态的任务，所有在线 Worker 都在运行或定时等待中。';
      } else {
        replyText = `检测到全池 **${idleTasks.length}** 个空闲任务，确认后一键批量续推：`;
        cards.push({
          id: uid('card'),
          type: 'batch_nudge',
          title: `全池空闲任务批量续推（${idleTasks.length} 个）`,
          items: idleTasks.map((t) => ({ id: t.id, title: t.title, version: t.version })),
          status: 'pending',
          actions: [
            {
              id: 'confirm_slash_nudge',
              label: `确认全部推一下 (${idleTasks.length})`,
              kind: 'primary',
              action: 'batch_nudge',
              task_ids: idleTasks.map((t) => t.id),
            },
          ],
        });
      }
    }
    // 0. 阻塞/告警任务一键排查与跨号抢救
    else
    if (/(阻塞|告警|异常|抢救|熔断|blocked|^\/blocked\b)/i.test(text)) {
      intent = 'blocked_recover';
      intentLabel = '阻塞抢救';
      const blockedTasks = tasks.filter((t) => t.status === 'blocked');
      const healthy = rankOnlineAccounts(accounts);
      if (blockedTasks.length === 0) {
        replyText = '全池当前没有处于阻塞告警状态的任务，所有在线 Agent 运行正常。';
      } else {
        const target = healthy[0];
        replyText = `检测到 **${blockedTasks.length}** 个阻塞告警任务，已匹配当前最低负载健康账号 **${target?.display_name || '在线账号'}**，可直接一键跨号抢救续接：`;
        for (const bt of blockedTasks.slice(0, 3)) {
          cards.push({
            id: uid('card'),
            type: 'task_action',
            title: `阻塞抢救：${bt.title}`,
            subtitle: `${bt.account_id} (异常) → ${target?.display_name || '待选'}`,
            status: 'pending',
            task_id: bt.id,
            account_id: bt.account_id,
            detail: bt.summary || '原账号离线或熔断，建议立即跨号续接恢复执行。',
            actions: target
              ? [
                  {
                    id: 'recover_handoff',
                    label: `一键抢救续接到 ${target.display_name}`,
                    kind: 'primary',
                    action: 'handoff_task',
                    task_id: bt.id,
                    target_account_id: target.id,
                  },
                ]
              : [],
          });
        }
      }
    }
    // 1. 多子任务拆解与并行派发计划 (e.g. "拆解任务：开发贪吃蛇，含界面、音效与测试" / "并行派发：1. xxx 2. yyy")
    else if (/(拆解|拆分|分解|规划并派发|并行派发|同时做|批量派发|多任务)/i.test(text) || /(?:^|\s)1[.、)）].+2[.、)）]/.test(text)) {
      intent = 'task_decompose';
      intentLabel = '任务拆解';
      const subtasks = parseSubtasks(text);
      const pool = rankOnlineAccounts(accounts);
      const assigned = subtasks.map((st, idx) => {
        const acc = pool[idx % Math.max(pool.length, 1)] || accounts[0];
        return {
          title: st.title,
          category: st.category,
          account_id: acc?.id || 'acc-gemini-5',
          account_name: acc?.display_name || acc?.id || 'Worker',
          model: acc?.default_model || 'Neon',
          load: `${acc?.total_tasks ?? 0}/${acc?.max_concurrent_tasks ?? 4}`,
        };
      });

      replyText = `已自动识别为多步骤目标并拆解为 **${assigned.length}** 个并行子任务，按实时负载分配至空闲在线 Agent，请确认后一键全量派发：`;
      cards.push({
        id: uid('card'),
        type: 'task_plan',
        title: `任务拆解执行计划（${assigned.length} 个子任务）`,
        items: assigned,
        status: 'pending',
        actions: [
          {
            id: 'confirm_batch_dispatch',
            label: `一键全部派发 (${assigned.length})`,
            kind: 'primary',
            action: 'batch_create_and_dispatch',
            items: assigned.map((it) => ({
              account_id: it.account_id,
              title: it.title,
              category: it.category,
              model: it.model,
            })),
          },
        ],
      });
    }
    // 1.2. 自然语言重命名任务（如：把 War3 改名为 魔兽争霸3像素重置版 / 把刚才那个任务改名为 xxx）
    else if (/(改名为|重命名为|标题改为|改名成|重命名)/.test(text)) {
      intent = 'task_rename';
      intentLabel = '任务重命名';
      const m = text.match(/(?:改名为|重命名为|标题改为|改名成|重命名(?:为|成)?)[：:\s「『"']*([^」』"'\r\n]+?)[」』"'\s。！!]*$/);
      const newTitle = m ? m[1].trim().slice(0, 80) : '';
      const queryPart = m ? text.slice(0, m.index).trim() : text;
      const targetTask = findTaskByQuery(tasks, queryPart || text);
      if (!targetTask || !newTitle) {
        replyText = '未能识别要重命名的目标任务或新名称，请按「把 War3 改名为 新名称」格式发送。';
      } else {
        replyText = `已定位任务 **${targetTask.title}**，确认后将重命名为 **${newTitle}**：`;
        cards.push({
          id: uid('card'),
          type: 'task_action',
          title: `重命名任务：${targetTask.title}`,
          subtitle: `新标题：${newTitle} · 归属 ${targetTask.account_id}`,
          status: 'pending',
          task_id: targetTask.id,
          account_id: targetTask.account_id,
          actions: [
            {
              id: 'confirm_rename',
              label: `确认改名为「${newTitle.slice(0, 18)}」`,
              kind: 'primary',
              action: 'rename_task',
              task_id: targetTask.id,
              new_title: newTitle,
            },
          ],
        });
      }
    }
    // 1.5. 查看落盘项目 / 产物列表 / 版本历史 / 在线体验列表
    else if (/(落盘项目|产物列表|版本历史|在线体验|所有项目|preview|artifacts)/i.test(text) && !/(拉到|拉取|同步|推一下|跨号)/.test(text)) {
      intent = 'project_artifacts';
      intentLabel = '产物与版本';
      const artRes = await client.getArtifacts();
      const projects = artRes.data?.projects || [];
      replyText = projects.length
        ? `当前共有 **${projects.length}** 个已落盘可预览项目，点击即可直接在线体验或同步至 Mac1：`
        : '当前暂无已落盘的可预览项目，可先拉取任意任务产物。';
      if (projects.length) {
        cards.push({
          id: uid('card'),
          type: 'artifacts_gallery',
          title: `已落盘项目与版本（${projects.length} 个）`,
          items: projects.map((pr) => ({
            slug: pr.slug,
            title: pr.title,
            version: pr.version,
            task_id: pr.task_id,
            account_id: pr.account_id,
            synced_mac1: Boolean(pr.synced_mac1),
            preview_url: basePreviewUrl(pr.slug, pr.entry || 'index.html'),
          })),
          status: 'ready',
          actions: [
            { id: 'sync_chrome', label: '刷新产物巡检', kind: 'secondary', action: 'sync_chrome' },
          ],
        });
      }
    }
    // 2. 查看全队状态 / status / overview
    else if (/(全队|团队|总览|状态|overview|status|大盘|几个人|负载)/i.test(text) && !/(推一下|拉到|同步|派|新建|调研|续接)/.test(text)) {
      intent = 'team_overview';
      intentLabel = '全队状态';
      const s = overview.summary || {};
      replyText = `当前在线 **${s.online_accounts ?? 0}/${s.total_accounts ?? accounts.length}** 个 Agent：干活中 ${s.working_tasks ?? 0} 个、空闲 ${s.idle_tasks ?? 0} 个、定时等待 ${s.scheduled_tasks ?? 0} 个、阻塞 ${s.blocked_tasks ?? 0} 个，今日累计续推 ${s.nudges_today ?? 0} 次。`;
      cards.push({
        id: uid('card'),
        type: 'team_overview',
        title: '全队实时负载概览（点击账号直达上下文）',
        summary: s,
        accounts: accounts.slice(0, 8).map((a) => ({
          id: a.id,
          display_name: a.display_name,
          model: a.default_model,
          online: a.online,
          active_tasks: a.active_tasks,
          total_tasks: a.total_tasks,
          max_concurrent_tasks: a.max_concurrent_tasks,
          primary_title: a.primary_task?.title || '空闲待命',
          primary_version: a.primary_task?.version || '',
        })),
        actions: [
          { id: 'sync_chrome', label: '立即巡检 Chrome', kind: 'secondary', action: 'sync_chrome' },
          { id: 'watchdog_tick', label: '执行一次监工', kind: 'secondary', action: 'watchdog_tick' },
        ],
      });
    }
    // 3. 拉取 / 同步到 Mac1 (e.g. "把 War3 拉到 Mac1")
    else if (/(拉到|拉取|同步|mac1|pull|sync)/i.test(text) && !/(巡检|chrome)/i.test(text)) {
      intent = 'pull_sync';
      intentLabel = '拉取同步';
      const matched = findTaskByQuery(tasks, text) || tasks.find((t) => t.category === 'game') || tasks[0];
      if (matched) {
        const pullRes = await client.pullArtifact(matched.id, { from_chrome: true, sync_mac1: true });
        const updatedTask = pullRes.data?.task || matched;
        const slug = updatedTask.slug || matched.slug || 'war3-pixel';
        replyText = `已执行拉取并同步 **${updatedTask.title}**（${updatedTask.version}）到 Mac1 工作区。`;
        cards.push({
          id: uid('card'),
          type: 'task_action',
          title: updatedTask.title,
          subtitle: `${updatedTask.version} · 已同步 Mac1`,
          status: updatedTask.status,
          task_id: updatedTask.id,
          account_id: updatedTask.account_id,
          detail: updatedTask.summary || updatedTask.target_goal,
          actions: [
            { id: 'open_preview', label: '在线体验 ↗', kind: 'primary', action: 'open_preview', url: basePreviewUrl(slug, updatedTask.entry || 'index.html') },
            { id: 'nudge_one', label: '推一下', kind: 'secondary', action: 'nudge_task', task_id: updatedTask.id },
            { id: 'req_zip', label: '重新打包 Zip', kind: 'ghost', action: 'request_zip', task_id: updatedTask.id },
          ],
        });
      } else {
        replyText = '未找到匹配的项目任务，请指定具体任务名称（例如 War3 或 Match Factory!）。';
      }
    }
    // 4. 跨号续接 / handoff
    else if (/(跨号|续接|handoff|交接)/i.test(text)) {
      intent = 'handoff';
      intentLabel = '跨号续接';
      const matched = findTaskByQuery(tasks, text) || tasks.find((t) => t.status === 'idle' || t.status === 'blocked') || tasks[0];
      const recRes = await client.recommend(matched?.title || '', matched?.category || 'general');
      const mentionedTarget = findAccountByMention(accounts, text);
      const target =
        (mentionedTarget && mentionedTarget.id !== matched?.account_id ? mentionedTarget : null) ||
        rankOnlineAccounts(accounts, matched?.account_id)[0] ||
        recRes.data?.recommended_account;
      if (matched && target) {
        replyText = `已准备将 **${matched.title}**（${matched.version}）从 \`${matched.account_id}\` 跨号续接至低负载账号 **${target.display_name}**（当前负载 ${target.total_tasks}/${target.max_concurrent_tasks}）：`;
        cards.push({
          id: uid('card'),
          type: 'task_action',
          title: `跨号续接确认：${matched.title}`,
          subtitle: `${matched.account_id} → ${target.display_name}`,
          status: 'pending',
          task_id: matched.id,
          account_id: target.id,
          detail: '确认后将自动打包交接上下文并在目标账号启动新一轮执行。',
          actions: [
            {
              id: 'confirm_handoff',
              label: `确认续接到 ${target.display_name}`,
              kind: 'primary',
              action: 'handoff_task',
              task_id: matched.id,
              target_account_id: target.id,
            },
          ],
        });
      } else {
        replyText = '未找到可交接的任务或可用的目标在线账号。';
      }
    }
    // 5. 给所有空闲游戏推一下 / 批量推一下 / 单任务推一下
    else if (/(推一下|续推|nudge)/i.test(text)) {
      const isBatchIdle = /(所有|全部|批量|空闲)/i.test(text);
      if (isBatchIdle) {
        intent = 'batch_nudge';
        intentLabel = '批量续推';
        const wantGame = /游戏|game/i.test(text);
        const candidates = tasks.filter((t) => t.status === 'idle' && (!wantGame || t.category === 'game'));
        if (candidates.length === 0) {
          replyText = wantGame ? '当前没有处于空闲状态的游戏任务。' : '当前没有处于空闲状态的任务。';
        } else {
          replyText = `找到 **${candidates.length}** 个空闲${wantGame ? '游戏' : ''}任务，请确认是否批量续推：`;
          cards.push({
            id: uid('card'),
            type: 'batch_nudge',
            title: `批量续推确认（${candidates.length} 个空闲任务）`,
            items: candidates.map((t) => ({
              task_id: t.id,
              title: t.title,
              version: t.version,
              account_id: t.account_id,
            })),
            status: 'pending',
            actions: [
              {
                id: 'confirm_batch_nudge',
                label: `确认全部推一下 (${candidates.length})`,
                kind: 'primary',
                action: 'batch_nudge',
                task_ids: candidates.map((c) => c.id),
              },
            ],
          });
        }
      } else {
        intent = 'single_nudge';
        intentLabel = '单任务续推';
        const matched = findTaskByQuery(tasks, text) || tasks.find((t) => t.status === 'idle') || tasks[0];
        if (matched) {
          const res = await client.nudgeTask(matched.id, { force: true });
          const updated = res.data?.task || matched;
          replyText = `已向 **${updated.title}**（${updated.version}）发送续推指令，今日已续推 ${updated.nudges_today} 次。`;
          cards.push({
            id: uid('card'),
            type: 'task_action',
            title: updated.title,
            subtitle: `${updated.version} · 状态：干活中`,
            status: updated.status,
            task_id: updated.id,
            account_id: updated.account_id,
            detail: updated.summary,
            actions: [
              { id: 'pull_mac1', label: '拉取同步 Mac1', kind: 'secondary', action: 'pull_artifact', task_id: updated.id },
              ...(updated.slug
                ? [{ id: 'open_preview', label: '在线体验 ↗', kind: 'primary', action: 'open_preview', url: basePreviewUrl(updated.slug, updated.entry || 'index.html') }]
                : []),
            ],
          });
        }
      }
    }
    // 6. 找最空闲账号派一个新任务 / @指定账号派发 / 推荐账号
    else if (/(空闲账号|推荐账号|派一个|派发|新任务|调研|dispatch|recommend)/i.test(text) || /^@/.test(text)) {
      intent = 'dispatch_single';
      intentLabel = '定向派发';
      const mentioned = findAccountByMention(accounts, text);
      const cleanedText = text.replace(/@[^\s，,。！!？?]+/g, '').trim();
      const category = inferCategory(cleanedText);
      const titleMatch = cleanedText.replace(/^(请|帮我)?(找最空闲账号|推荐账号)?(派一个|派发|新建)?/, '').trim();
      const taskTitle = titleMatch.length >= 4 ? titleMatch.slice(0, 48) : category === 'research' ? '新行业专题调研任务' : '新自动化探索任务';
      const recRes = await client.recommend(taskTitle, category);
      const rec = recRes.data || {};
      const best = mentioned || rec.recommended_account || rankOnlineAccounts(accounts)[0] || accounts[0];

      replyText = mentioned
        ? `已定向锁定 **${best.display_name}**（负载 ${best.total_tasks ?? 0}/${best.max_concurrent_tasks ?? 4}，模型 ${best.default_model}），请确认派发任务：`
        : `已检索全池负载：推荐分配给 **${best?.display_name || '空闲账号'}**（当前任务 ${best?.total_tasks ?? 0}/${best?.max_concurrent_tasks ?? 4}，模型 ${best?.default_model || 'Neon'}）${rec.has_duplicate_risk ? '，注意检测到潜在相似任务' : '，无重复任务冲突'}。`;
      cards.push({
        id: uid('card'),
        type: 'account_recommend',
        title: `${mentioned ? '定向' : '推荐'}派发账号：${best?.display_name || best?.id}`,
        account: best,
        proposed_title: taskTitle,
        category,
        has_duplicate_risk: Boolean(rec.has_duplicate_risk),
        duplicates: rec.duplicates || [],
        status: 'pending',
        actions: [
          {
            id: 'confirm_dispatch',
            label: '确认派发到此账号',
            kind: 'primary',
            action: 'create_and_dispatch',
            account_id: best?.id,
            title: taskTitle,
            category,
          },
        ],
      });
    }
    // 7. 巡检 Chrome / 执行监工
    else if (/(巡检|chrome|cdp)/i.test(text)) {
      intent = 'chrome_sync';
      intentLabel = 'Chrome 巡检';
      const res = await client.triggerSync();
      replyText = `已完成 Chrome CDP 全池巡检，共扫描 **${res.data?.scanned_tabs ?? 8}** 个 Gemini 标签页。`;
      cards.push({
        id: uid('card'),
        type: 'task_action',
        title: 'Chrome CDP 巡检完成',
        subtitle: `同步时间：${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
        status: 'working',
        detail: '已刷新各账号在线状态、当前选中模型与最新迭代版本号。',
        actions: [{ id: 'watchdog_tick', label: '顺便执行一次监工', kind: 'secondary', action: 'watchdog_tick' }],
      });
    } else if (/(监工|watchdog)/i.test(text)) {
      intent = 'watchdog_tick';
      intentLabel = 'Watchdog 监工';
      const res = await client.triggerWatchdogTick();
      replyText = `已执行一次全池 Watchdog 监工周期（触发续推 ${res.data?.nudged_count ?? 0} 个任务）。`;
    }
    // 8. Fallback: check Master Bridge plugin if configured, else provide helpful dispatch card
    else {
      const bridged = await bridge.forwardIfConfigured(text, { summary: overview.summary });
      if (bridged && bridged.reply) {
        intent = 'bridge_reply';
        intentLabel = 'Master Bridge';
        replyText = bridged.reply;
      } else {
        const best = rankOnlineAccounts(accounts)[0] || accounts[0];
        const category = inferCategory(text);
        replyText = `已收到指令「${text}」。你可以直接点击下方快捷动作，或确认将此指令作为新任务派发给当前最空闲账号 **${best?.display_name || 'Worker'}**：`;
        cards.push({
          id: uid('card'),
          type: 'account_recommend',
          title: `快速派发：${text.slice(0, 32)}`,
          account: best,
          proposed_title: text.slice(0, 48),
          category,
          has_duplicate_risk: false,
          duplicates: [],
          status: 'pending',
          actions: [
            {
              id: 'confirm_dispatch',
              label: `派发给 ${best?.display_name || '空闲账号'}`,
              kind: 'primary',
              action: 'create_and_dispatch',
              account_id: best?.id,
              title: text.slice(0, 48),
              category,
            },
          ],
        });
      }
    }

    const botMsg = {
      id: uid('msg'),
      role: 'assistant',
      text: replyText,
      cards,
      meta: { source: overviewRes.source, intent, intent_label: intentLabel },
      created_at: Date.now(),
    };
    store.addMessage(botMsg);
    store.addAuditEvent({
      id: uid('evt'),
      actor,
      action: `dispatch_${intent}`,
      target: text.slice(0, 60),
      status: 'ok',
      detail: `[${intentLabel}] ${replyText.slice(0, 110)}`,
      created_at: Date.now(),
    });

    return { user_message: userMsg, assistant_message: botMsg };
  }

  async function handleCardAction({ message_id, card_id, action_payload }, actor = 'muse') {
    const act = action_payload?.action;
    let result = null;
    let note = '';

    if (act === 'batch_nudge') {
      const ids = Array.isArray(action_payload.task_ids) ? action_payload.task_ids : [];
      const nudged = [];
      for (const tid of ids) {
        const r = await client.nudgeTask(tid, { force: true });
        if (r.data?.task) nudged.push(r.data.task.title);
      }
      note = `已批量续推 ${nudged.length} 个任务：${nudged.join('、')}`;
      result = { nudged_count: nudged.length, titles: nudged };
    } else if (act === 'batch_create_and_dispatch') {
      const items = Array.isArray(action_payload.items) ? action_payload.items : [];
      const created = [];
      for (const item of items) {
        const r = await client.createTask({
          account_id: item.account_id,
          title: item.title || '拆解子任务',
          category: item.category || 'general',
          task_type: 'chat_task',
          model: item.model || 'Neon',
          dispatch_now: true,
          dispatch_prompt: item.title,
        });
        if (r.data?.task) created.push(r.data.task);
      }
      note = `已一键并行派发 ${created.length} 个子任务至低负载账号`;
      result = { dispatched_count: created.length, tasks: created };
    } else if (act === 'create_and_dispatch') {
      const r = await client.createTask({
        account_id: action_payload.account_id,
        title: action_payload.title || '新调度任务',
        category: action_payload.category || 'general',
        task_type: 'chat_task',
        model: action_payload.model || 'Neon',
        dispatch_now: true,
        dispatch_prompt: action_payload.title,
      });
      note = `已创建并派发任务「${r.data?.task?.title}」至 ${action_payload.account_id}`;
      result = r.data;
    } else if (act === 'nudge_task') {
      const r = await client.nudgeTask(action_payload.task_id, { force: true });
      note = `已推一下：${r.data?.task?.title || action_payload.task_id}`;
      result = r.data;
    } else if (act === 'pull_artifact') {
      const r = await client.pullArtifact(action_payload.task_id, { from_chrome: true, sync_mac1: true });
      note = `已拉取并同步 Mac1：${r.data?.task?.title || action_payload.task_id}`;
      result = r.data;
    } else if (act === 'request_zip') {
      const r = await client.requestZip(action_payload.task_id);
      note = `已请求打包最新 Zip`;
      result = r.data;
    } else if (act === 'sync_chrome') {
      const r = await client.triggerSync();
      note = `已完成 Chrome 巡检（${r.data?.scanned_tabs ?? 8} 个标签页）`;
      result = r.data;
    } else if (act === 'handoff_task') {
      const r = await client.handoffTask(action_payload.task_id, {
        target_account_id: action_payload.target_account_id,
        auto_upload_and_start: true,
      });
      note = `已跨号续接至 ${action_payload.target_account_id}：${r.data?.task?.title || action_payload.task_id}`;
      result = r.data;
    } else if (act === 'rename_task') {
      const nextTitle = String(action_payload.new_title || '').trim();
      const r = await client.patchTask(action_payload.task_id, { title: nextTitle });
      note = `已将任务重命名为「${r.data?.task?.title || nextTitle}」`;
      result = r.data;
    } else if (act === 'watchdog_tick') {
      const r = await client.triggerWatchdogTick();
      note = `已执行一次 Watchdog 监工`;
      result = r.data;
    } else {
      throw new Error(`Unsupported card action: ${act}`);
    }

    if (message_id && card_id) {
      store.updateMessageCardState(message_id, card_id, {
        status: 'completed',
        executed_note: note,
        executed_at: Date.now(),
      });
    }

    store.addAuditEvent({
      id: uid('evt'),
      actor,
      action: `card_${act}`,
      target: String(action_payload.task_id || action_payload.account_id || 'pool'),
      status: 'ok',
      detail: note,
      created_at: Date.now(),
    });

    return { ok: true, note, result };
  }

  return { handleCommand, handleCardAction };
}
