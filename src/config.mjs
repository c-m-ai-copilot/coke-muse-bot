import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');

export function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, 'utf8');
  const out = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

export function normalizeBasePath(raw) {
  if (!raw || raw === '/') return '';
  let p = String(raw).trim();
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/+$/, '');
  return p === '/' ? '' : p;
}

export function loadConfig(overrides = {}) {
  const envPath = overrides.envPath || process.env.MUSE_BOT_ENV_FILE || path.join(ROOT_DIR, '.env');
  const fileEnv = parseEnvFile(envPath);
  const env = { ...fileEnv, ...process.env, ...overrides };

  const nodeEnv = env.NODE_ENV || env.MUSE_BOT_ENV || 'development';
  const host = env.HOST || '127.0.0.1';
  const port = Number(env.MUSE_BOT_PORT || env.PORT || 18082);
  const basePath = normalizeBasePath(env.BASE_PATH ?? '/muse-bot');
  const dataDir = env.MUSE_BOT_DATA_DIR || path.join(ROOT_DIR, 'data');

  return {
    nodeEnv,
    isProd: nodeEnv === 'production',
    host,
    port,
    basePath,
    trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
    publicOrigin: env.PUBLIC_ORIGIN || '',
    agentTeamApi: (env.AGENT_TEAM_API || 'http://127.0.0.1:4310').replace(/\/+$/, ''),
    agentTeamMode: env.AGENT_TEAM_MODE || 'auto', // 'auto' | 'live' | 'mock'
    authUser: env.MUSE_BOT_USER || 'muse',
    authPasswordHash: env.MUSE_BOT_PASSWORD_HASH || '',
    sessionSecret: env.MUSE_BOT_SESSION_SECRET || '',
    sessionTtlMs: Number(env.MUSE_BOT_SESSION_TTL_MS || 12 * 60 * 60 * 1000),
    masterBridgeUrl: env.MASTER_BRIDGE_URL || '',
    masterBridgeToken: env.MASTER_BRIDGE_TOKEN || '',
    dataDir,
    envPath,
  };
}
