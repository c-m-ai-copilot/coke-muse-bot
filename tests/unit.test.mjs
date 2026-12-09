import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hashPassword, verifyPassword, createLoginRateLimiter } from '../src/auth.mjs';
import { createMuseBotServer } from '../src/server.mjs';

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
    assert.equal(healthData.version, '0.30.0');

    // v009: Both root /favicon.ico and prefixed /muse-bot/favicon.ico return 204 (zero 404 console errors)
    const rootFav = await fetch(`http://127.0.0.1:${port}/favicon.ico`);
    assert.equal(rootFav.status, 204);
    const baseFav = await fetch(`${baseUrl}/favicon.ico`);
    assert.equal(baseFav.status, 204);
    const touchIcon = await fetch(`http://127.0.0.1:${port}/apple-touch-icon.png`);
    assert.equal(touchIcon.status, 204);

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
    const brData = await brRes.json();
    const brDelRes = await fetch(`${baseUrl}/api/bridges/${encodeURIComponent(brData.bridge.id)}`, {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    assert.equal(brDelRes.status, 200);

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

    // v008: PATCH /api/accounts/:id (bring offline acc-gemini-7 online) & POST /api/artifacts/sync-all
    const accPatchRes = await fetch(`${baseUrl}/api/accounts/acc-gemini-7`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ online: true }),
    });
    assert.equal(accPatchRes.status, 200);
    const accPatchData = await accPatchRes.json();
    assert.equal(accPatchData.account.online, true);

    const syncAllRes = await fetch(`${baseUrl}/api/artifacts/sync-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(syncAllRes.status, 200);
    const syncAllData = await syncAllRes.json();
    assert.equal(syncAllData.ok, true);
    assert.equal(typeof syncAllData.synced_count, 'number');

    // v009: POST /api/tasks/recover-blocked & GET /api/export/snapshot
    const recBlkRes = await fetch(`${baseUrl}/api/tasks/recover-blocked`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(recBlkRes.status, 200);
    const recBlkData = await recBlkRes.json();
    assert.equal(recBlkData.ok, true);
    assert.ok(recBlkData.recovered_count >= 1);

    const snapRes = await fetch(`${baseUrl}/api/export/snapshot?format=md`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(snapRes.status, 200);
    const snapText = await snapRes.text();
    assert.ok(snapText.includes('# Muse Bot 全队实时简报'));
    assert.ok(snapText.includes('## 账号实时负载热力'));
    assert.ok(snapText.includes('巡检均延迟'));

    const snapJsonRes = await fetch(`${baseUrl}/api/export/snapshot?format=json`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(snapJsonRes.status, 200);
    const snapJson = await snapJsonRes.json();
    assert.equal(snapJson.version, '0.30.0');
    assert.equal(typeof snapJson.diagnostics?.avg_latency_ms, 'number');

    const snapCsvRes = await fetch(`${baseUrl}/api/export/snapshot?format=csv`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(snapCsvRes.status, 200);
    assert.ok(snapCsvRes.headers.get('content-type').includes('text/csv'));
    const snapCsv = await snapCsvRes.text();
    assert.ok(snapCsv.includes('id,title,category,account_id'));

    // v010: POST /api/upstream/mode runtime switch (auto -> mock)
    const modeAutoRes = await fetch(`${baseUrl}/api/upstream/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ mode: 'auto' }),
    });
    assert.equal(modeAutoRes.status, 200);
    assert.equal((await modeAutoRes.json()).mode, 'auto');

    const modeMockRes = await fetch(`${baseUrl}/api/upstream/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ mode: 'mock' }),
    });
    assert.equal(modeMockRes.status, 200);
    assert.equal((await modeMockRes.json()).mode, 'mock');

    // v011: POST /api/tasks/nudge-idle batch nudge all idle tasks
    const nudgeIdleRes = await fetch(`${baseUrl}/api/tasks/nudge-idle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(nudgeIdleRes.status, 200);
    const nudgeIdleData = await nudgeIdleRes.json();
    assert.equal(nudgeIdleData.ok, true);
    assert.ok(Array.isArray(nudgeIdleData.titles));

    // v012: Multi-turn pronoun reference ("把刚才那个任务推一下") & POST /api/accounts/:id/supervise-all
    const pullWar3Res = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '把 War3 拉到 Mac1' }),
    });
    assert.equal(pullWar3Res.status, 200);
    const followUpRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '把刚才那个任务推一下' }),
    });
    assert.equal(followUpRes.status, 200);
    const followUpData = await followUpRes.json();
    assert.equal(followUpData.assistant_message.cards[0].task_id, 'task-war3');

    const supAllRes = await fetch(`${baseUrl}/api/accounts/acc-gemini-1/supervise-all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ enabled: true }),
    });
    assert.equal(supAllRes.status, 200);
    const supAllData = await supAllRes.json();
    assert.equal(supAllData.ok, true);
    assert.ok(supAllData.updated_count >= 1);

    // v028: POST /api/accounts/:id/nudge-idle
    const accNudgeIdleRes = await fetch(`${baseUrl}/api/accounts/acc-gemini-2/nudge-idle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: '{}',
    });
    assert.equal(accNudgeIdleRes.status, 200);
    const accNudgeIdleData = await accNudgeIdleRes.json();
    assert.equal(accNudgeIdleData.ok, true);
    assert.equal(accNudgeIdleData.account_id, 'acc-gemini-2');

    // v013: diagnostics latency_history, PATCH /api/tasks/:id title rename & natural-language task_rename
    const ovCheck = await (await fetch(`${baseUrl}/api/overview`, { headers: { Cookie: cookieHeader } })).json();
    assert.ok(Array.isArray(ovCheck._diagnostics?.latency_history));
    assert.ok(ovCheck._diagnostics.latency_history.length >= 1);

    const renameCmdRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '把 War3 改名为 War3 像素重置版' }),
    });
    assert.equal(renameCmdRes.status, 200);
    const renameCmdData = await renameCmdRes.json();
    assert.equal(renameCmdData.assistant_message.meta.intent, 'task_rename');
    const renameCard = renameCmdData.assistant_message.cards[0];
    assert.equal(renameCard.actions[0].action, 'rename_task');

    const renameExecRes = await fetch(`${baseUrl}/api/dispatch/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({
        message_id: renameCmdData.assistant_message.id,
        card_id: renameCard.id,
        action_payload: renameCard.actions[0],
      }),
    });
    assert.equal(renameExecRes.status, 200);
    const renameExecData = await renameExecRes.json();
    assert.equal(renameExecData.result.task.title, 'War3 像素重置版');

    // v014: PATCH /api/tasks/:id updating target_goal and category
    const editTaskRes = await fetch(`${baseUrl}/api/tasks/task-war3`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ target_goal: '完成移动端竖屏手势与音频闭环', category: 'code' }),
    });
    assert.equal(editTaskRes.status, 200);
    const editTaskData = await editTaskRes.json();
    assert.equal(editTaskData.task.target_goal, '完成移动端竖屏手势与音频闭环');
    assert.equal(editTaskData.task.category, 'code');

    // v017: /help slash command
    const helpRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/help' }),
    });
    assert.equal(helpRes.status, 200);
    const helpData = await helpRes.json();
    assert.equal(helpData.assistant_message.meta.intent, 'slash_help');

    // v025: /nudge slash command
    const slashNudgeRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/nudge' }),
    });
    assert.equal(slashNudgeRes.status, 200);
    const slashNudgeData = await slashNudgeRes.json();
    assert.equal(slashNudgeData.assistant_message.meta.intent, 'batch_nudge');

    // v027: /status and /artifacts slash commands
    const slashStatusRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/status' }),
    });
    assert.equal(slashStatusRes.status, 200);
    assert.equal((await slashStatusRes.json()).assistant_message.meta.intent, 'team_overview');

    const slashArtRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/artifacts' }),
    });
    assert.equal(slashArtRes.status, 200);
    assert.equal((await slashArtRes.json()).assistant_message.meta.intent, 'project_artifacts');

    // v029: /sync and /watchdog slash commands
    const slashSyncRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/sync' }),
    });
    assert.equal(slashSyncRes.status, 200);
    assert.equal((await slashSyncRes.json()).assistant_message.meta.intent, 'sync_chrome');

    const slashWdRes = await fetch(`${baseUrl}/api/dispatch/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookieHeader },
      body: JSON.stringify({ text: '/watchdog' }),
    });
    assert.equal(slashWdRes.status, 200);
    assert.equal((await slashWdRes.json()).assistant_message.meta.intent, 'watchdog_tick');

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
