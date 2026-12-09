#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');
const force = process.argv.includes('--force');

if (fs.existsSync(envPath) && !force) {
  console.log(`.env already exists at ${envPath} (use --force to regenerate).`);
  process.exit(0);
}

const username = process.env.MUSE_BOT_USER || 'muse';
const customPassword = (process.env.MUSE_BOT_PASSWORD || '').trim();
const password = customPassword || crypto.randomBytes(18).toString('base64url');
const passwordHash = hashPassword(password);
const sessionSecret = crypto.randomBytes(32).toString('hex');
const agentTeamApi = process.env.AGENT_TEAM_API || 'http://127.0.0.1:4310';

const content = `# Coke Muse Bot Local Configuration (0600)
NODE_ENV=production
HOST=127.0.0.1
MUSE_BOT_PORT=18082
BASE_PATH=/muse-bot
TRUST_PROXY=1
AGENT_TEAM_API=${agentTeamApi}
AGENT_TEAM_MODE=auto
MUSE_BOT_USER=${username}
MUSE_BOT_PASSWORD_HASH=${passwordHash}
MUSE_BOT_SESSION_SECRET=${sessionSecret}
`;

fs.writeFileSync(envPath, content, { mode: 0o600 });
fs.chmodSync(envPath, 0o600);

console.log('=== Coke Muse Bot Local Credentials (Displayed ONCE) ===');
console.log(`Username: ${username}`);
console.log(`Password: ${password}`);
console.log(`Saved scrypt hash to ${envPath} (mode 0600).`);
