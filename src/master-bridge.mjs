import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/**
 * Plugin bridge interface for external Master Agents (Antigravity / Codex CLI or HTTP).
 */
export function createMasterBridge(config, store) {
  async function invokeHttpBridge(endpoint, payload) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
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
    // Safe non-shell execFile invocation for registered local CLI bridge
    const { stdout } = await execFileAsync(commandPath, ['--prompt', prompt], {
      timeout: 8000,
      maxBuffer: 256 * 1024,
    });
    return { reply: stdout.trim() };
  }

  return {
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
    deleteBridge(id) {
      return store.deleteBridgeAgent(id);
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
  };
}
