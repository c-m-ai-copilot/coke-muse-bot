import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_AGY_BIN = path.join(os.homedir(), '.local/bin/agy');
const DEFAULT_CODEX_BIN = '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex';

function buildClusterContext(overview = {}) {
  const s = overview.summary || {};
  const accounts = (overview.accounts || []).map((a) => {
    const state = a.online ? '在线' : '离线';
    return `- ${a.display_name} (${a.email}) | ${state} | ${a.default_model || 'Neon'} | 活跃:${a.active_tasks ?? 0} 暂停:${a.paused_tasks ?? 0} 总:${a.total_tasks ?? 0}/${a.max_concurrent_tasks ?? 4}`;
  });
  const activeTasks = (overview.tasks || [])
    .filter((t) => !['paused', 'archived'].includes(t.status))
    .slice(0, 18)
    .map((t) => `- [${t.status}] ${t.title} (${t.current_version || 'latest'}) · ${t.account_email} · ${t.slug || ''}`);
  const pausedCount = (overview.tasks || []).filter((t) => t.status === 'paused').length;
  const alerts = (overview.alerts || []).filter((a) => !a.acked_at);

  return [
    `[Mac2 实时集群快照 · ${new Date().toLocaleString('zh-CN', { hour12: false })}]`,
    `账号：${s.online_accounts ?? 0}/${s.total_accounts ?? 0} 在线 | 任务总计：${s.total_tasks ?? 0}（运行中 ${s.working_tasks ?? 0}，空闲 ${s.idle_tasks ?? 0}，暂停 ${pausedCount}，阻塞 ${s.blocked_tasks ?? 0}，未处理告警 ${alerts.length}）`,
    `账号列表：\n${accounts.join('\n') || '（暂无）'}`,
    `当前活跃/最近任务（前 18 项）：\n${activeTasks.join('\n') || '（全部任务均已暂停待命）'}`,
    alerts.length ? `活跃告警：\n${alerts.map((a) => `- ${a.title}: ${a.message}`).join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildConversationPrompt(userText, history = [], overview = {}) {
  const recent = (history || [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '用户' : 'Muse主控'}：${String(m.text || '').slice(0, 400)}`)
    .join('\n');

  return [
    '你是 Coke Muse Bot（运行在 Mac2 上的反重力 Antigravity 多 Agent 主控大脑）。',
    '请直接用自然、清晰、有条理的简洁中文与用户对话，可以使用标准 Markdown（标题、列表、加粗、行内代码）。',
    '要求：',
    '1. 基于下方真实 Mac2 集群实时快照精准回答关于账号负载、项目状态、Hungry Studio 16 款或魔兽 3/大盘进展的问题，绝不编造不存在的数据；',
    '2. 如果是普通闲聊、产品思考、架构讨论或决策建议，直接给出高质量、务实、不啰嗦的回答；',
    '3. 如果用户想执行具体集群操作，也可在回答里提醒可直接发送具体指令或切到右侧/底部「Agent 矩阵」一键操作。',
    '',
    buildClusterContext(overview),
    recent ? `\n[最近对话上下文]\n${recent}` : '',
    `\n[用户最新消息]\n${userText}`,
  ].join('\n');
}

/**
 * Master Agent bridge supporting:
 * 1. Native Mac2 Antigravity CLI (`agy -p`) for real multi-turn conversational intelligence
 * 2. Registered external HTTP / CLI bridges (Codex / custom webhooks)
 */
export function createMasterBridge(config, store) {
  const agyBin = process.env.MUSE_BOT_AGY_BIN || DEFAULT_AGY_BIN;
  const agyEnabled =
    config.agentTeamMode !== 'mock' &&
    process.env.MUSE_BOT_DISABLE_AGY !== '1' &&
    fs.existsSync(agyBin);

  async function invokeHttpBridge(endpoint, payload) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (config.masterBridgeToken) {
        headers.Authorization = `Bearer ${config.masterBridgeToken}`;
      }
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`Bridge HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function invokeCliBridge(commandPath, prompt) {
    const { stdout } = await execFileAsync(commandPath, ['--prompt', prompt], {
      timeout: 15000,
      maxBuffer: 512 * 1024,
    });
    return { reply: stdout.trim() };
  }

  async function invokeAntigravityChat(userText, { history = [], overview = {} } = {}) {
    if (!agyEnabled) return null;
    const fullPrompt = buildConversationPrompt(userText, history, overview);
    try {
      const { stdout } = await execFileAsync(
        agyBin,
        ['--disable-slash-commands', '--output-format', 'text', `--print=${fullPrompt}`],
        {
          timeout: 90_000,
          maxBuffer: 1024 * 1024,
          env: { ...process.env, HOME: os.homedir() },
        }
      );
      const reply = String(stdout || '').trim();
      if (!reply) return null;
      return { reply, provider: 'antigravity', model: 'Antigravity (Mac2)' };
    } catch (err) {
      return { error: err.message, provider: 'antigravity' };
    }
  }

  return {
    getBrainStatus() {
      const bridges = this.listBridges().filter((b) => b.status === 'active' && b.endpoint);
      return {
        provider: agyEnabled ? 'antigravity' : bridges.length ? 'bridge' : 'rule_fallback',
        label: agyEnabled
          ? 'Antigravity 主控在线'
          : bridges.length
            ? `已接通 ${bridges[0].name}`
            : '指令编排模式',
        agy_available: agyEnabled,
        codex_available: fs.existsSync(DEFAULT_CODEX_BIN),
        bridge_count: bridges.length,
      };
    },
    listBridges() {
      const saved = store.listBridgeAgents();
      if (config.masterBridgeUrl) {
        return [
          {
            id: 'env-master-bridge',
            name: 'Configured Master Bridge',
            kind: 'http',
            endpoint: config.masterBridgeUrl,
            status: 'active',
          },
          ...saved,
        ];
      }
      return saved;
    },
    registerBridge({ name, kind, endpoint }) {
      const agent = {
        id: `bridge-${Date.now()}`,
        name: String(name || 'Custom Master Agent').slice(0, 64),
        kind: kind === 'cli' ? 'cli' : 'http',
        endpoint: String(endpoint || '').trim(),
        status: 'active',
        created_at: Date.now(),
      };
      store.saveBridgeAgent(agent);
      return agent;
    },
    async forwardIfConfigured(prompt, context) {
      const bridges = this.listBridges().filter((b) => b.status === 'active' && b.endpoint);
      if (bridges.length === 0) return null;
      const primary = bridges[0];
      try {
        if (primary.kind === 'http') {
          return await invokeHttpBridge(primary.endpoint, { prompt, context });
        }
        return await invokeCliBridge(primary.endpoint, prompt);
      } catch (err) {
        return { error: err.message, bridge: primary.name };
      }
    },
    async chatWithMasterAgent(userText, { history = [], overview = {} } = {}) {
      // 1. Prefer explicitly registered HTTP/CLI Master Bridge if user configured one
      const external = await this.forwardIfConfigured(userText, {
        summary: overview.summary,
        history: (history || []).slice(-6),
      });
      if (external && external.reply) {
        return { reply: external.reply, provider: 'external_bridge' };
      }
      // 2. Native Mac2 Antigravity real AI conversation
      const agyRes = await invokeAntigravityChat(userText, { history, overview });
      if (agyRes && agyRes.reply) {
        return agyRes;
      }
      return agyRes || null;
    },
  };
}
