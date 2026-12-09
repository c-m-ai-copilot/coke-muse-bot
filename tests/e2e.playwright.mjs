import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { hashPassword } from '../src/auth.mjs';
import { createMuseBotServer } from '../src/server.mjs';

async function loadChromium() {
  for (const pkg of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(pkg);
      if (mod?.chromium) return mod.chromium;
    } catch {
      // try next package
    }
  }
  throw new Error('Playwright not found. Install playwright or playwright-core to run E2E tests.');
}

function detectExecutablePath() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  for (const candidate of ['/usr/bin/chromium', '/usr/bin/google-chrome', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

async function assertNoHorizontalOverflow(page, label, step) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    scrollWidth <= innerWidth + 1,
    `${label} [${step}] horizontal overflow detected: scrollWidth=${scrollWidth} > innerWidth=${innerWidth}`
  );
}

async function runViewportSuite(browser, baseUrl, viewport, label) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(`${baseUrl}/`);
  await page.waitForURL('**/login');
  await assertNoHorizontalOverflow(page, label, 'login');

  await page.fill('#username', 'muse');
  await page.fill('#password', 'pw-e2e-2026');
  await page.click('#toggle-password');
  assert.equal(await page.getAttribute('#password', 'type'), 'text');
  await page.click('#toggle-password');
  await page.click('#login-submit');
  await page.waitForURL(`${baseUrl}/`);
  await page.waitForSelector('#panel-dispatch.active');
  await assertNoHorizontalOverflow(page, label, 'tab-dispatch-init');

  // Tab 1: Dispatch — team overview + v005 task_plan selective uncheck & dispatch + pull sync
  await page.click('.chip[data-cmd="查看全队状态"]');
  await page.waitForSelector('.action-card[data-card-type="team_overview"]');

  await page.click('.chip.chip-accent');
  await page.waitForSelector('.action-card[data-card-type="task_plan"]');
  // Uncheck the 3rd subtask so only 2 subtasks are dispatched
  const thirdCheckbox = page.locator('.action-card[data-card-type="task_plan"] input[data-plan-toggle]').nth(2);
  await thirdCheckbox.uncheck();
  await page.click('.action-card[data-card-type="task_plan"] [data-card-action]');
  await page.waitForFunction(() => document.body.innerText.includes('已一键并行派发 2 个子任务'));

  await page.fill('#dispatch-input', '把 War3 拉到 Mac1');
  await page.click('#dispatch-send');
  await page.waitForFunction(() => document.body.innerText.includes('已执行拉取并同步'));
  // v006: artifacts_gallery card & pin bar
  await page.click('.chip[data-cmd="查看所有落盘项目"]');
  await page.waitForSelector('.action-card[data-card-type="artifacts_gallery"]');
  await page.click('.action-card[data-card-type="artifacts_gallery"] .card-pin-btn');
  await page.waitForSelector('#pinned-cards-bar .pinned-pill');
  await page.click('.action-card[data-card-type="artifacts_gallery"] [data-gallery-pull="task-war3"]');
  await assertNoHorizontalOverflow(page, label, 'tab-dispatch-after-actions');

  // Tab 2: Agents + Add Account + Mobile Drawer vs Desktop Split-Pane + Custom Nudge + Watchdog Params
  const isMobile = viewport.width < 900;
  await page.click(isMobile ? '.bottom-nav [data-tab="agents"]' : '.sidebar [data-tab="agents"]');
  await page.waitForSelector('#panel-agents.active .agent-card');
  await assertNoHorizontalOverflow(page, label, 'tab-agents');

  await page.click('#btn-toggle-add-account');
  await page.fill('#new-acc-name', 'Gemini Pro #9');
  await page.fill('#new-acc-email', 'worker9@example.com');
  await page.click('#add-account-form button[type="submit"]');

  await page.click('.agent-card[data-agent-id="acc-gemini-2"]');
  const detailScope = isMobile ? '#agent-drawer.open' : '#desktop-agent-detail';
  await page.waitForSelector(`${detailScope} [data-agent-context="acc-gemini-2"]`);
  await page.waitForSelector(`${detailScope} .agent-timeline`);

  // Send custom nudge prompt & save Watchdog inline parameters
  await page.fill(`${detailScope} [data-custom-nudge-input="task-war3"]`, '请补充音效开关并压缩体积');
  await page.click(`${detailScope} [data-task-custom-nudge="task-war3"]`);
  await page.waitForFunction(() => document.body.innerText.includes('请补充音效开关并压缩体积'));

  await page.fill(`${detailScope} [data-wd-idle="task-war3"]`, '8');
  await page.click(`${detailScope} [data-task-save-wd="task-war3"]`);
  if (isMobile) {
    await page.click('#drawer-close-btn');
  }

  // Tab 3: Dashboard + KPI click-to-filter + Chrome Sync + Watchdog Tick
  await page.click(isMobile ? '.bottom-nav [data-tab="dashboard"]' : '.sidebar [data-tab="dashboard"]');
  await page.waitForSelector('#panel-dashboard.active #kpi-grid .kpi-card');
  await assertNoHorizontalOverflow(page, label, 'tab-dashboard');
  await page.click('#kpi-grid [data-kpi-filter="working"]');
  await page.click('#dash-filters [data-filter="all"]');
  // v007: Dashboard swimlane view toggle
  await page.click('#dash-view-toggle [data-dash-view="swimlane"]');
  await page.waitForSelector('#dash-tasks-list .swimlane-card');
  await assertNoHorizontalOverflow(page, label, 'tab-dashboard-swimlane');
  await page.click('#dash-view-toggle [data-dash-view="list"]');
  await page.click('#btn-chrome-sync');
  await page.click('#btn-watchdog-tick');

  assert.equal(consoleErrors.length, 0, `${label} console errors: ${consoleErrors.join('; ')}`);
  assert.equal(pageErrors.length, 0, `${label} page errors: ${pageErrors.join('; ')}`);

  await context.close();
  console.log(`PASS: Playwright E2E (${label} ${viewport.width}x${viewport.height})`);
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-bot-e2e-'));
const app = await createMuseBotServer({
  NODE_ENV: 'production',
  HOST: '127.0.0.1',
  MUSE_BOT_PORT: '0',
  BASE_PATH: '/muse-bot',
  AGENT_TEAM_MODE: 'mock',
  MUSE_BOT_DATA_DIR: tmpDir,
  MUSE_BOT_USER: 'muse',
  MUSE_BOT_PASSWORD_HASH: hashPassword('pw-e2e-2026'),
});

const { port } = await app.start();
const baseUrl = `http://127.0.0.1:${port}/muse-bot`;
const chromium = await loadChromium();
const executablePath = detectExecutablePath();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  await runViewportSuite(browser, baseUrl, { width: 390, height: 844 }, 'mobile');
  await runViewportSuite(browser, baseUrl, { width: 1440, height: 900 }, 'desktop');
} finally {
  await browser.close();
  await app.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
