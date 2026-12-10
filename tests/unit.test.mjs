import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashPassword, verifyPassword, createLoginRateLimiter } from '../src/auth.mjs';
import { createMuseBotServer } from '../src/server.mjs';
import { normalizeOverviewPayload, normalizeArtifactsPayload } from '../src/agent-team-client.mjs';

test('scrypt password hash & verify', () => {
  const hash = hashPassword('s3cr3t-pass');
  assert.ok(hash.startsWith('scrypt$'));
  assert.equal(verifyPassword('s3cr3t-pass', hash), true);
  assert.equal(verifyPassword('wrong-pass', hash), false);
});

test('login rate limiter locks after 5 failures', () => {
  const rl = createLoginRateLimiter({ maxFailures: 5, windowMs: 60_000 });
  const ip = '192.0.2.10';
  for (let i = 0; i < 5; i++) {
    assert.equal(rl.check(ip, 1000).allowed, true);
    rl.recordFailure(ip, 1000);
  }
  const blocked = rl.check(ip, 2000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  rl.reset(ip);
  assert.equal(rl.check(ip, 2000).allowed, true);
});

test('production mode refuses startup without valid password hash', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-bot-prod-'));
  await assert.rejects(
    () =>
      createMuseBotServer({
        NODE_ENV: 'production',
        MUSE_BOT_DATA_DIR: tmpDir,
        MUSE_BOT_USER: 'muse',
        MUSE_BOT_PASSWORD_HASH: '',
      }),
    /Production startup refused/
  );
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('full auth, BASE_PATH=/muse-bot, v004 task decomposition, blocked recovery, handoff & preview proxy', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'muse-bot-int-'));
  const pwHash = hashPassword('test-pass-123');
  const app = await createMuseBotServer({
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    MUSE_BOT_PORT: '0',
    BASE_PATH: '/muse-bot',
    TRUST_PROXY: '1',
    AGENT_TEAM_MODE: 'mock',
    MUSE_BOT_DATA_DIR: tmpDir,
    MUSE_BOT_USER: 'muse',
    MUSE_BOT_PASSWORD_HASH: pwHash,
  });

  const { port } = await app.start();
  const baseUrl = `http://127.0.0.1:${port}/muse-bot`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthData = await healthRes.json();
    assert.equal(healthData.version, '1.0.0');

    const unauthApi = await fetch(`${baseUrl}/api/overview`);
    assert.equal(unauthApi.status, 401);

    const unauthPreview = await fetch(`${baseUrl}/preview/war3-pixel/index.html`, { redirect: 'manual' });
    assert.equal(unauthPreview.status, 302);
    assert.equal(unauthPreview.headers.get('location'), '/muse-bot/login');

    const csrfRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://evil.example.com',
      },
      body: JSON.stringify({ username: 'muse', password: 'test-pass-123' }),
    });
    assert.equal(csrfRes.status, 403);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https',
      },
      body: JSON.stringify({ username: 'muse', password: 'test-pass-123' }),
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie');
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Lax'));
    assert.ok(setCookie.includes('Secure'));
    const cookieHeader = setCookie.split(';')[0];

    // Add account
    const addAccRes = await fetch(`${baseUrl}/api/accounts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ display_name: 'Gemini Pro #9', email: 'worker9@example.com', default_model: 'Neon' }),
    });
    assert.equal(addAccRes.status, 201);

    // v004: Task decomposition -> task_plan card -> batch_create_and_dispatch
    const planRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '拆解任务：开发贪吃蛇像素游戏，含前端界面、音效与自动化测试' }),
    });
    assert.equal(planRes.status, 200);
    const planData = await planRes.json();
    assert.equal(planData.assistant_message.meta.intent, 'task_decompose');
    const planCard = planData.assistant_message.cards[0];
    assert.equal(planCard.type, 'task_plan');
    assert.equal(planCard.items.length, 3);
    assert.equal(planCard.actions[0].action, 'batch_create_and_dispatch');

    const batchDispatchRes = await fetch(`${baseUrl}/api/dispatch/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        message_id: planData.assistant_message.id,
        card_id: planCard.id,
        action_payload: planCard.actions[0],
      }),
    });
    assert.equal(batchDispatchRes.status, 200);
    const batchDispatchData = await batchDispatchRes.json();
    assert.equal(batchDispatchData.result.dispatched_count, 3);

    // v004: Blocked task recovery intent
    const blkRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '排查阻塞告警任务' }),
    });
    assert.equal(blkRes.status, 200);
    const blkData = await blkRes.json();
    assert.equal(blkData.assistant_message.meta.intent, 'blocked_recover');
    assert.equal(blkData.assistant_message.cards[0].actions[0].action, 'handoff_task');

    // v004: @ mention targeted dispatch
    const mentionRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '@GeminiPro#5 整理本周竞品分析周报' }),
    });
    assert.equal(mentionRes.status, 200);
    const mentionData = await mentionRes.json();
    assert.equal(mentionData.assistant_message.cards[0].account.id, 'acc-gemini-5');

    // Dispatch handoff intent & execute action
    const dRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '把 War3 跨号续接到空闲账号' }),
    });
    assert.equal(dRes.status, 200);
    const dData = await dRes.json();
    const card = dData.assistant_message.cards[0];
    assert.equal(card.actions[0].action, 'handoff_task');

    const actRes = await fetch(`${baseUrl}/api/dispatch/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        message_id: dData.assistant_message.id,
        card_id: card.id,
        action_payload: card.actions[0],
      }),
    });
    assert.equal(actRes.status, 200);

    // Request zip endpoint
    const zipRes = await fetch(`${baseUrl}/api/tasks/task-war3/request-zip`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(zipRes.status, 200);
    assert.equal((await zipRes.json()).zip_requested, true);

    // Clear chat
    const clearRes = await fetch(`${baseUrl}/api/dispatch/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(clearRes.status, 200);

    // v005: Custom nudge prompt & inline Watchdog config update
    const customNudgeRes = await fetch(`${baseUrl}/api/tasks/task-war3/nudge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ force: true, prompt: '优先补齐单位寻路碰撞盒' }),
    });
    assert.equal(customNudgeRes.status, 200);
    const customNudgeData = await customNudgeRes.json();
    assert.ok(customNudgeData.task.summary.includes('优先补齐单位寻路碰撞盒'));

    const wdPatchRes = await fetch(`${baseUrl}/api/tasks/task-war3`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ idle_threshold_min: 12, cooldown_min: 45 }),
    });
    assert.equal(wdPatchRes.status, 200);
    const wdPatchData = await wdPatchRes.json();
    assert.equal(wdPatchData.task.idle_threshold_min, 12);
    assert.equal(wdPatchData.task.cooldown_min, 45);

    // Upstream status, diagnostics & probe + bridge registration
    const upRes = await fetch(`${baseUrl}/api/upstream/status`, { headers: { Cookie: cookieHeader } });
    assert.equal(upRes.status, 200);
    const upData = await upRes.json();
    assert.equal(upData.mode, 'mock');
    assert.equal(typeof upData.consecutive_failures, 'number');

    const probeRes = await fetch(`${baseUrl}/api/upstream/probe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(probeRes.status, 200);
    assert.equal((await probeRes.json()).ok, true);
    const brRes = await fetch(`${baseUrl}/api/bridges`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ name: 'Codex Master', kind: 'http', endpoint: 'http://127.0.0.1:4399' }),
    });
    assert.equal(brRes.status, 201);

    // v006: project_artifacts intent -> artifacts_gallery card + pin/unpin persistence
    const artIntentRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '查看所有落盘项目' }),
    });
    assert.equal(artIntentRes.status, 200);
    const artIntentData = await artIntentRes.json();
    assert.equal(artIntentData.assistant_message.meta.intent, 'project_artifacts');
    const artCard = artIntentData.assistant_message.cards[0];
    assert.equal(artCard.type, 'artifacts_gallery');
    assert.ok(artCard.items.length >= 1);

    const pinRes = await fetch(`${baseUrl}/api/dispatch/pin`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ message_id: artIntentData.assistant_message.id, card_id: artCard.id, pinned: true }),
    });
    assert.equal(pinRes.status, 200);
    assert.equal((await pinRes.json()).pinned, true);

    // v006: SSE stream auth guard + live connected & state_changed event
    const unauthSse = await fetch(`${baseUrl}/api/events/stream`);
    assert.equal(unauthSse.status, 401);

    const sseCtrl = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/events/stream`, {
      headers: { Cookie: cookieHeader },
      signal: sseCtrl.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.ok(sseRes.headers.get('content-type').includes('text/event-stream'));
    const reader = sseRes.body.getReader();
    const firstChunk = await reader.read();
    const firstText = new TextDecoder().decode(firstChunk.value);
    assert.ok(firstText.includes('event: connected'));
    sseCtrl.abort();

    // Preview proxy
    const prevRes = await fetch(`${baseUrl}/preview/war3-pixel/index.html`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(prevRes.status, 200);
    assert.ok((await prevRes.text()).includes('War3'));
  } finally {
    await app.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('nginx config includes dedicated non-buffered SSE stream location', () => {
  const conf = fs.readFileSync(path.resolve('deploy/nginx/muse-bot.conf'), 'utf8');
  assert.ok(conf.includes('location = /muse-bot/api/events/stream'));
  assert.ok(conf.includes('proxy_buffering off;'));
  assert.ok(conf.includes('proxy_read_timeout 3600s;'));
});

test("normalizeOverviewPayload & normalizeArtifactsPayload align real Mac2 :4310 schema", () => {
  const rawOv = {
    sync_status: { connected: true },
    summary: { total_accounts: 9, active_accounts: 9, total_tasks: 2, working_tasks: 0, idle_tasks: 1, scheduled_waiting_tasks: 0, blocked_tasks: 0, active_alerts: 0, nudges_today: 5 },
    accounts: [{ id: "acc_1", email: "a@gmail.com", display_name: "Alice", status: "active", default_model: "Neon", max_concurrent_tasks: 4, stats: { total_tasks: 2, active_tasks: 1, working_tasks: 0, idle_tasks: 1, blocked_tasks: 0, supervised_tasks: 0 } }],
    tasks: [
      { id: "t1", account_id: "acc_1", title: "Block Blast!", slug: "block-blast", status: "idle", current_version: "第1轮", preview_path: "/preview/block-blast/index.html" },
      { id: "t2", account_id: "acc_1", title: "War3", slug: "war3-web-replica", status: "paused", current_version: "v178" },
    ],
  };
  const ov = normalizeOverviewPayload(rawOv);
  assert.equal(ov.summary.online_accounts, 9);
  assert.equal(ov.summary.paused_tasks, 1);
  assert.equal(ov.accounts[0].online, true);
  assert.equal(ov.accounts[0].active_tasks, 1);
  assert.equal(ov.accounts[0].paused_tasks, 1);

  const rawArt = {
    projects: {
      "block-blast": { slug: "block-blast", entry_point: "index.html", file_count: 1, extracted_at: "2026-12-10T07:00:00Z" },
    },
  };
  const arts = normalizeArtifactsPayload(rawArt, ov.tasks);
  assert.equal(Array.isArray(arts.projects), true);
  assert.equal(arts.projects.length, 1);
  assert.equal(arts.projects[0].title, "Block Blast!");
});
