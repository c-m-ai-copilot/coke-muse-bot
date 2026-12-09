#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const FORBIDDEN_PATTERNS = [
  { name: 'Private Tailscale IP (100.87.x.x)', re: /\b100\.87\.\d{1,3}\.\d{1,3}\b/ },
  { name: 'Private SSH/PEM Key Block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'Real Gmail Address', re: /[a-zA-Z0-9._%+-]+@gmail\.com\b/i },
  { name: 'Hardcoded Local User Path', re: /\/Users\/[a-zA-Z0-9_-]+\// },
  { name: 'Hardcoded Production Domain', re: /codex\.cokeagent\.com/i },
  { name: 'Hardcoded scrypt hash outside tests', re: /MUSE_BOT_PASSWORD_HASH=scrypt\$/ },
  { name: 'GitHub Personal Access Token (github_pat_/ghp_)', re: /\b(?:github_pat_|ghp_|gho_|ghu_|ghs_)[A-Za-z0-9_]{10,}\b/ },
];

const IGNORE_DIRS = new Set(['.git', 'node_modules', 'data']);
const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const rel = path.relative(rootDir, full);
    if (entry.name === '.env') {
      findings.push(`${rel}: .env file must never be included in public repo`);
      continue;
    }
    if (rel === 'scripts/check-secrets.mjs') continue;
    const ext = path.extname(entry.name);
    if (!['.mjs', '.js', '.json', '.html', '.css', '.sh', '.conf', '.md', '.example'].includes(ext) && entry.name !== '.gitignore') {
      continue;
    }
    const text = fs.readFileSync(full, 'utf8');
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.re.test(text)) {
        findings.push(`${rel}: matched ${rule.name}`);
      }
    }
  }
}

walk(rootDir);

if (findings.length > 0) {
  console.error('SECRET/PII CHECK FAILED:\n' + findings.map((f) => ` - ${f}`).join('\n'));
  process.exit(1);
}
console.log('PASS: Zero secrets, private IPs, real emails, or local user paths found.');
