import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Point the runner at the deterministic fake SDK and a throwaway data dir
// BEFORE importing the runner module (paths.mjs reads env at import time).
const here = path.dirname(fileURLToPath(import.meta.url));
const fakeBin = path.join(here, 'fixtures', 'fake-sdk.mjs');
const tmpData = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-runner-data-'));
const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-runner-cwd-'));
process.env.STUDIO_DATA_DIR = tmpData;
process.env.DSH_BIN = fakeBin;
const { SdkRunner, RunnerPool } = await import('../server/runner.mjs');

const routeA = { id: 'architect', provider: 'amd', model: 'DeepSeek-V4.1-Flash', reasoningEffort: 'high' };
const routeB = { id: 'scout', provider: 'amd', model: 'GLM-5.3-Flash', reasoningEffort: 'low' };

function waitStatus(runner, status) {
  return new Promise((resolve) => {
    const onNote = (method, params) => {
      if (method === 'session.status' && params.status === status) { runner.off('notification', onNote); resolve(params); }
    };
    runner.on('notification', onNote);
  });
}

test('runner: initialize uses the selected route and forwards approvals/questions to the boss', async () => {
  const overlayPath = path.join(tmpData, 'overlay.json');
  const runner = new SdkRunner({ cwd: tmpWork, route: routeA, overlayPath, profile: 'sdk', env: {} });
  const approvals = [];
  const questions = [];
  runner.on('approval', (params, decide) => {
    approvals.push(params);
    decide(String(params.reason).includes('reject') ? 'rejected' : 'allowed-once');
  });
  runner.on('question', (params, answer) => {
    questions.push(params);
    answer(params.id === 'q-2' ? { cancelled: true } : { answers: { note: '继续' } });
  });

  const init = await runner.start();
  assert.equal(init.ok, true);
  assert.deepEqual({ cwd: init.params.cwd, provider: init.params.provider, model: init.params.model, effort: init.params.reasoningEffort }, { cwd: tmpWork, provider: 'amd', model: 'DeepSeek-V4.1-Flash', effort: 'high' });
  assert.equal(init.params.approvalRequests, true);
  assert.deepEqual(init.params.capabilities, { userQuestions: true });
  assert.deepEqual(init.params.args, undefined);

  // Turn 1: boss allows once and answers the question.
  let done = waitStatus(runner, 'completed');
  const accepted = await runner.prompt('session-fake-1', 'hello world', 'Asia/Shanghai');
  assert.equal(accepted.accepted, true);
  let status = await done;
  assert.equal(status.result.ok, true);
  assert.equal(status.result.mode, 'prompt');
  assert.equal(status.result.echo, 'hello world');
  assert.equal(status.result.approvalOutcome, 'allowed-once');
  assert.deepEqual(status.result.answers, { note: '继续' });
  assert.equal(status.result.overlay, overlayPath, 'the overlay path is passed to the DSH child process');
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].toolName, 'bash');
  assert.equal(approvals[0].sessionId, 'session-fake-1');
  assert.equal(questions.length, 1);
  assert.equal(questions[0].questions[0].id, 'note');

  // Turn 2: boss rejects and cancels the question -> runtime receives exactly that.
  done = waitStatus(runner, 'completed');
  await runner.prompt('session-fake-1', '[REJECT] 请不要执行这个命令');
  status = await done;
  assert.equal(status.result.approvalOutcome, 'rejected');
  assert.equal(status.result.questionCancelled, true);
  assert.equal(status.result.answers, null);
  assert.equal(approvals.length, 2);
  assert.equal(questions.length, 2);
  assert.equal(questions[1].id, 'q-2');

  // Plain query method uses its own RPC method name.
  done = waitStatus(runner, 'completed');
  await runner.query('session-fake-1', '只读问题');
  status = await done;
  assert.equal(status.result.mode, 'query');
  assert.deepEqual(status.result.args?.slice(0, 4), ['--profile', 'sdk', '--patch', overlayPath]);

  runner.stop();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(runner.exited, true);
});

test('runner pool: reuses a runner per cwd+route, tracks active sessions and stops cleanly', async () => {
  const pool = new RunnerPool({ overlayPath: path.join(tmpData, 'o2.json'), profile: 'sdk', buildEnv: () => ({}), maxRunners: 2 });
  pool.on('approval', (params, decide) => decide('allowed-once'));
  pool.on('question', (params, answer) => answer({ answers: { note: 'ok' } }));

  const r1 = await pool.acquire(tmpWork, 'architect', routeA);
  const r1again = await pool.acquire(tmpWork, 'architect', routeA);
  assert.equal(r1, r1again, 'same cwd+route reuses the warm runner');
  const r2 = await pool.acquire(tmpWork, 'scout', routeB);
  assert.notEqual(r1, r2);
  assert.equal(pool.status().length, 2);
  assert.equal(pool.status().find((s) => s.routeId === 'scout').route.model, 'GLM-5.3-Flash');

  const done = waitStatus(r1, 'completed');
  await r1.prompt('session-pool-1', '第一件事');
  const status = await done;
  assert.equal(status.result.echo, '第一件事');
  assert.equal(pool.find('session-pool-1'), r1);
  assert.equal(pool.find('session-unknown'), null);

  pool.stopAll();
  assert.equal(pool.status().length, 0);
});

test.after(() => {
  try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch { /* best effort */ }
  try { fs.rmSync(tmpWork, { recursive: true, force: true }); } catch { /* best effort */ }
});
