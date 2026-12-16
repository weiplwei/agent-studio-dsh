// End-to-end API test: spawns the real server against a fake DSH SDK runtime
// (tests/fixtures/fake-sdk.mjs) and a throwaway data / DSH home directory.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const fakeBin = path.join(here, 'fixtures', 'fake-sdk.mjs');

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 8000, label = 'condition') {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try { last = await fn(); if (last) return last; } catch (e) { last = e; }
    await sleep(60);
  }
  throw new Error(`timed out waiting for ${label}; last=${last instanceof Error ? last.message : JSON.stringify(last)}`);
}

test('server API: real approval/question forwarding, task concurrency limit, host guard', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-api-data-'));
  const dshHome = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-api-dsh-'));
  fs.mkdirSync(path.join(dshHome, 'sessions'), { recursive: true });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.mjs')], {
    cwd: root,
    env: { ...process.env, STUDIO_DATA_DIR: dataDir, DSH_HOME: dshHome, STUDIO_PORT: String(port), DSH_BIN: fakeBin },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  const api = async (method, p, body, extraHeaders = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...extraHeaders },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-JSON (static) */ }
    return { status: res.status, json, text, headers: res.headers };
  };

  try {
    await waitFor(async () => (await api('GET', '/api/health')).status === 200, 10000, 'server start');

    // --- health & bootstrap overview -----------------------------------------------
    const health = await api('GET', '/api/health');
    assert.equal(health.json.ok, true);
    assert.equal(health.json.mode, 'live');

    const ov = (await api('GET', '/api/overview')).json;
    assert.equal(ov.mode, 'live');
    assert.equal(ov.sessions, 0, 'no sessions in throwaway DSH home');
    assert.equal(ov.tasks.length, 0);
    assert.ok(Array.isArray(ov.projects) && ov.projects.some((p) => p.id === 'p-default'));
    assert.ok(ov.routes.length >= 3 && ov.routes.some((r) => r.id === 'architect'));
    assert.equal(ov.runner.profile, 'sdk');
    assert.equal(ov.runner.bin, fakeBin);
    assert.deepEqual(ov.runner.capabilities, { cancel: false, steer: false, setPermissionMode: true, dynamicModelSelect: true });
    assert.equal(ov.runner.error, null);

    // --- static frontend ------------------------------------------------------------
    const index = await api('GET', '/');
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.match(index.text, /AI Agent Studio/);

    // --- host guard & input validation ------------------------------------------------
    const badHostStatus = await new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, path: '/api/health', method: 'GET', headers: { Host: 'evil.example' } }, (res) => { res.resume(); resolve(res.statusCode); });
      r.on('error', reject); r.end();
    });
    assert.equal(badHostStatus, 403, 'DNS-rebinding guard rejects non-local Host headers');
    const badJson = await api('POST', '/api/tasks', '{not json');
    assert.equal(badJson.status, 400);
    const emptyPrompt = await api('POST', '/api/tasks', { prompt: '   ' });
    assert.equal(emptyPrompt.status, 400);
    assert.match(emptyPrompt.json.error, /任务内容不能为空/);
    const badRoute = await api('POST', '/api/tasks', { prompt: 'x', routeId: 'nope' });
    assert.equal(badRoute.status, 400);
    assert.match(badRoute.json.error, /未知模型档位/);
    const unknownSession = await api('GET', '/api/sessions/session-does-not-exist');
    assert.equal(unknownSession.status, 404);

    // --- create real task #1 → approval request forwarded to the boss ------------------
    const created = await api('POST', '/api/tasks', { prompt: '请检查 README 并给出改进建议', routeId: 'architect', projectId: 'p-default' });
    assert.equal(created.status, 200);
    assert.equal(created.json.task.status, 'running');
    assert.equal(created.json.task.routeId, 'architect');
    assert.match(created.json.sessionId, /^session-studio-/);

    const approval = await waitFor(async () => {
      const o = (await api('GET', '/api/overview')).json;
      return o.pendingRequests.find((r) => r.kind === 'approval');
    }, 8000, 'approval request');
    assert.equal(approval.toolName, 'bash');
    assert.match(approval.reason, /需要授权执行测试命令（prompt）/);
    assert.equal(approval.sessionId, created.json.sessionId);

    // Boss allows once.
    const allowed = await api('POST', `/api/requests/${encodeURIComponent(approval.id)}/decide`, { outcome: 'allowed-once' });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.json.outcome, 'allowed-once');
    // Re-deciding the same request must fail (no stale hook).
    const again = await api('POST', `/api/requests/${encodeURIComponent(approval.id)}/decide`, { outcome: 'rejected' });
    assert.equal(again.status, 400);

    // Now the runtime asks the boss a question.
    const question = await waitFor(async () => {
      const o = (await api('GET', '/api/overview')).json;
      return o.pendingRequests.find((r) => r.kind === 'question');
    }, 8000, 'question request');
    assert.equal(question.questions.length, 1);
    assert.equal(question.questions[0].id, 'note');
    assert.equal(question.questions[0].question, '给这次任务留一句话？');
    const answered = await api('POST', `/api/requests/${encodeURIComponent(question.id)}/decide`, { answers: [{ id: 'note', selected: ['继续'], custom: '老板已阅' }] });
    assert.equal(answered.status, 200);

    // --- concurrency limit: two running tasks allowed, third rejected ------------------
    const t2 = await api('POST', '/api/tasks', { prompt: '第二个任务', routeId: 'scout', projectId: 'p-default' });
    assert.equal(t2.status, 200);
    const t3 = await api('POST', '/api/tasks', { prompt: '第三个任务', routeId: 'worker', projectId: 'p-default' });
    assert.equal(t3.status, 400);
    assert.match(t3.json.error, /已达到最大并发任务数/);

    const o2 = (await api('GET', '/api/overview')).json;
    assert.equal(o2.tasks.length, 2);
    assert.ok(o2.runner.runners.length >= 2);
    assert.ok(o2.runner.runners.every((r) => r.pid > 0 && r.active.length >= 0));

    // --- appearance / settings / project validation ------------------------------------
    const projMissing = await api('POST', '/api/projects', { name: '坏项目', cwd: path.join(dataDir, 'no-such-dir') });
    assert.equal(projMissing.status, 400);
    assert.match(projMissing.json.error, /工作目录不存在/);
    const settings = await api('POST', '/api/settings', { muted: true, defaultLowPerformance: true, maxVisibleCharacters: 10 });
    assert.equal(settings.status, 200);
    assert.equal(settings.json.settings.muted, true);
    assert.equal(settings.json.settings.maxVisibleCharacters, 10);
    // Persisted to the throwaway data dir, not the real one.
    // store.save() is debounced (150ms), so poll briefly for the persisted file.
    const persisted = await waitFor(() => { const p = JSON.parse(fs.readFileSync(path.join(dataDir, 'studio-state.json'), 'utf8')); return p.settings?.muted === true ? p : null; }, 3000, 'state persistence');
    assert.equal(persisted.settings.muted, true);
    assert.equal(persisted.tasks.length, 2);
    // Secret-free state: nothing from the environment should be stored.
    assert.ok(!JSON.stringify(persisted).includes(fakeBin), 'runtime bin path is not persisted into state');
  } finally {
    // Kill the whole tree (server + fake SDK runners) so no orphan keeps the test runner alive.
    try {
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else child.kill('SIGTERM');
    } catch { /* best effort */ }
    await sleep(300);
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* best effort */ }
    try { fs.rmSync(dshHome, { recursive: true, force: true }); } catch { /* best effort */ }
  }
});
