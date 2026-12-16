import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyProjection, applyEvent, exportProjection, aggregateStats } from '../server/projection.mjs';
import { sanitizeText, addSecretValue, clearSecretValues } from '../server/sanitize.mjs';

let seq = 0;
function ev(type, data, time = 1000 + seq) {
  seq += 1;
  return { type, seq, time, data };
}

function run(events) {
  const p = emptyProjection({ type: 'session', id: 'session-p1', createdAt: 900, cwd: 'D:/demo', delegationDepth: 0 });
  for (const e of events) applyEvent(p, e);
  return p;
}

test('projection: genuine user message sets task/title; injected context is ignored', () => {
  const p = run([
    ev('user/message', { content: [{ type: 'text', text: '修复登录页的 Bug\n第二行细节' }], source: { kind: 'user' } }),
    ev('user/message', { content: [{ type: 'text', text: 'RUNTIME CONTEXT 不该显示' }], source: { kind: 'runtime-context' } }),
  ]);
  assert.equal(p.title, '修复登录页的 Bug');
  assert.equal(p.currentTask, '修复登录页的 Bug\n第二行细节');
  assert.equal(p.activity, 'idle');
  assert.equal(p.status, 'unknown');
});

test('projection: full lifecycle — turn start, model, tool call/result, approval, usage dedupe, completion', () => {
  const p = run([]);
  applyEvent(p, ev('turn/start', { turn: 1 }));
  assert.equal(p.status, 'running');
  assert.equal(p.activity, 'planning');
  assert.equal(p.openTurn, 1);

  applyEvent(p, ev('step/start', { turn: 1, step: 1 }));
  assert.equal(p.stepCount, 1);

  applyEvent(p, ev('request/header', { header: { config: { provider: 'amd', model: 'DeepSeek-V4.1-Flash', reasoningEffort: 'high', maxTokens: 8000 } } }));
  assert.deepEqual({ provider: p.model.provider, model: p.model.model, reasoningEffort: p.model.reasoningEffort }, { provider: 'amd', model: 'DeepSeek-V4.1-Flash', reasoningEffort: 'high' });

  applyEvent(p, ev('tool/call', { callId: 'c1', name: 'write', arguments: JSON.stringify({ path: 'D:/demo/src/app.js', content: 'x' }), turn: 1, step: 1 }));
  assert.equal(p.activity, 'coding');
  assert.match(p.activityDetail, /修改 D:\/demo\/src\/app\.js/);
  assert.equal(Object.keys(p.pendingTools).length, 1);
  assert.deepEqual(p.files.map((f) => f.path), ['D:/demo/src/app.js']);

  applyEvent(p, ev('tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'written' }] } }));
  assert.equal(Object.keys(p.pendingTools).length, 0);
  assert.equal(p.toolCalls[0].status, 'completed');
  assert.equal(p.activity, 'thinking');

  // Approval flow
  applyEvent(p, ev('approval/asked', { id: 'a1', toolName: 'bash', callId: 'c2', reason: '执行 npm test 需要授权' }));
  assert.equal(p.status, 'waiting-approval');
  assert.equal(p.activity, 'waiting-approval');
  assert.equal(p.pendingApprovals.length, 1);
  applyEvent(p, ev('approval/decided', { id: 'a1', outcome: 'allowed-once' }));
  assert.equal(p.status, 'running');
  assert.equal(p.pendingApprovals.length, 0);
  assert.equal(p.approvals[0].outcome, 'allowed-once');

  // Usage: same (turn, step) replaces, different step adds. Reasoning blocks are never stored.
  applyEvent(p, ev('assistant/attempt', { turn: 1, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 } } }] }));
  applyEvent(p, ev('assistant/attempt', { turn: 1, step: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 100, outputTokens: 30, totalTokens: 130 } } }] }));
  assert.deepEqual({ i: p.tokens.inputTokens, o: p.tokens.outputTokens, t: p.tokens.totalTokens }, { i: 100, o: 30, t: 130 });
  applyEvent(p, ev('assistant/message', {
    turn: 1, step: 2,
    message: { content: [{ type: 'reasoning', text: 'PRIVATE CHAIN OF THOUGHT' }, { type: 'text', text: '已完成修复，key 是 sk-abcdef1234567890abcd' }] },
    usage: { inputTokens: 50, outputTokens: 10, totalTokens: 60, cacheReadTokens: 40 },
  }));
  assert.equal(p.tokens.totalTokens, 190);
  assert.equal(p.tokens.inputTokens, 150);
  assert.equal(p.tokens.cacheReadTokens, 40);
  assert.ok(p.lastAssistantText.includes('已完成修复'));
  assert.ok(!p.lastAssistantText.includes('PRIVATE CHAIN OF THOUGHT'));
  assert.ok(!p.lastAssistantText.includes('sk-abcdef1234567890abcd'));
  assert.ok(p.lastAssistantText.includes('sk-***'));

  applyEvent(p, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }));
  assert.equal(p.status, 'completed');
  assert.equal(p.activity, 'submitting');
  assert.equal(p.openTurn, null);
  assert.equal(p.turnCount, 1);

  const exp = exportProjection(p);
  assert.equal(exp.id, 'session-p1');
  assert.equal(exp._usageByStep, undefined, 'internal usage map is stripped from API export');
  assert.equal(exp._filesSet, undefined);
  assert.equal(exp.pendingApprovals.length, 0);
});

test('projection: tool error and failed turn mark the agent as error with a sanitized message', () => {
  const p = run([
    ev('turn/start', { turn: 1 }),
    ev('tool/call', { callId: 'c1', name: 'bash', arguments: JSON.stringify({ command: 'npm run build' }) }),
  ]);
  assert.equal(p.activity, 'terminal');
  applyEvent(p, ev('tool/result', { error: { message: 'command failed with token=supersecrettoken123', code: 'E_TEST' }, message: { toolCallId: 'c1', content: [] } }));
  assert.equal(p.activity, 'error');
  assert.equal(p.lastError.code, 'E_TEST');
  assert.ok(!p.lastError.message.includes('supersecrettoken123'), 'secret-like values are redacted in errors');
  applyEvent(p, ev('turn/end', { turn: 1, reason: { kind: 'error', error: { message: 'process exited 1', code: 'E_TURN' } } }));
  assert.equal(p.status, 'error');
  assert.equal(p.activity, 'error');
  assert.equal(p.lastError.message, 'process exited 1');
});

test('projection: cancelled turn and unknown tools are reported honestly', () => {
  const p = run([ev('turn/start', { turn: 1 }), ev('tool/call', { callId: 'z1', name: 'mystery_tool', arguments: '{}' })]);
  assert.equal(p.activity, 'working');
  assert.equal(p.activityDetail, '处理中：mystery_tool');
  applyEvent(p, ev('turn/end', { turn: 1, reason: { kind: 'cancelled' } }));
  assert.equal(p.status, 'cancelled');
  assert.equal(p.activity, 'idle');
});

test('projection: subagent catalog, todos, deliverables, background jobs and retry counters', () => {
  const p = run([
    ev('subagent/catalog', { childId: 'session-child-1', label: '前端实现', name: 'frontend', mode: 'spawn' }),
    ev('subagent/catalog', { childId: 'session-child-1', label: '前端实现（更新）', name: 'frontend', mode: 'spawn' }),
    ev('todo/write', { todos: [{ content: '写测试', status: 'in_progress' }, { content: '写文档', status: 'pending' }] }),
    ev('deliverables/presented', { files: [{ path: 'D:/demo/README.md', description: '说明文档' }] }),
    ev('job/registered', { jobId: 'j1', kind: 'shell', label: 'npm run dev' }),
    ev('llm/retry', { failure: { message: 'rate limited', code: '429' }, retry: 1 }),
    ev('goal/change', { operation: 'complete' }),
  ]);
  assert.equal(p.subagents.length, 1);
  assert.equal(p.subagents[0].label, '前端实现（更新）');
  assert.equal(p.todos.length, 2);
  assert.equal(p.deliverables[0].path, 'D:/demo/README.md');
  assert.equal(Object.keys(p.backgroundJobs.active).length, 1);
  assert.equal(p.activity, 'running-command');
  assert.equal(p.llmRetries, 1);
  applyEvent(p, ev('job/settled', { jobId: 'j1', status: 'completed' }));
  assert.equal(Object.keys(p.backgroundJobs.active).length, 0);
  assert.equal(p.backgroundJobs.settledCount, 1);
});

test('sanitize: redacts registered secret values and common token patterns, bounds length', () => {
  clearSecretValues();
  addSecretValue('my-custom-secret-value-42');
  const s = sanitizeText('value=my-custom-secret-value-42 Authorization: Bearer abcdefghijklmnop api_key=12345678 中文内容', 500);
  assert.ok(!s.includes('my-custom-secret-value-42'));
  assert.ok(!s.includes('abcdefghijklmnop'));
  assert.ok(s.includes('中文内容'), 'non-ASCII text is preserved');
  assert.ok(s.includes('***'));
  const long = sanitizeText('x'.repeat(5000), 100);
  assert.equal(long.length, 101, 'bounded to max plus ellipsis');
  clearSecretValues();
});

test('aggregateStats: sums sessions, tokens and per-model buckets', () => {
  const a = emptyProjection({ id: 'a' });
  applyEvent(a, ev('request/header', { header: { config: { provider: 'amd', model: 'DeepSeek-V4.1-Flash' } } }));
  applyEvent(a, ev('assistant/message', { message: { content: [{ type: 'text', text: 'x' }] }, usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }));
  applyEvent(a, ev('turn/start', { turn: 1 }));
  const b = emptyProjection({ id: 'b' });
  applyEvent(b, ev('request/header', { header: { config: { provider: 'amd', model: 'GLM-5.3-Flash' } } }));
  applyEvent(b, ev('assistant/message', { message: { content: [{ type: 'text', text: 'y' }] }, usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } }));
  applyEvent(b, ev('turn/end', { turn: 1, reason: { kind: 'completed' } }));
  const s = aggregateStats([a, b]);
  assert.equal(s.sessions, 2);
  assert.equal(s.running, 1);
  assert.equal(s.tokens.total, 45);
  assert.equal(s.byModel.length, 2);
  assert.equal(s.byModel[0].model, 'GLM-5.3-Flash');
  assert.equal(s.byModel[0].tokens, 30);
});

test('projection: a turn with no log activity for 15 minutes is reported as unknown, not still working', () => {
  const p = emptyProjection({ id: 'stale-1' });
  const t0 = 1_000_000;
  applyEvent(p, { type: 'turn/start', seq: 1, time: t0, data: { turn: 1 } });
  applyEvent(p, { type: 'tool/call', seq: 2, time: t0 + 1000, data: { callId: 'c1', name: 'mystery_tool', arguments: {} } });
  // Fresh: still running with the honest generic label for an unknown tool.
  const fresh = exportProjection(p, t0 + 60_000);
  assert.equal(fresh.status, 'running');
  assert.equal(fresh.activity, 'working');
  // After 15 minutes without any event the UI must not pretend it is still working.
  const stale = exportProjection(p, t0 + 16 * 60_000);
  assert.equal(stale.status, 'unknown');
  assert.equal(stale.activity, 'unknown');
  assert.match(stale.activityDetail, /无法确认/);
  // Internal projection is untouched; a new event revives the real state.
  assert.equal(p.status, 'running');
  applyEvent(p, { type: 'tool/result', seq: 3, time: t0 + 17 * 60_000, data: { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] } } });
  const revived = exportProjection(p, t0 + 17 * 60_000 + 500);
  assert.equal(revived.status, 'running');
  assert.equal(revived.activity, 'thinking');
});
