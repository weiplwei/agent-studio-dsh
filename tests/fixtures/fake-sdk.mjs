// Fake DSH SDK runtime used ONLY by tests. Speaks the same newline-delimited
// JSON-RPC protocol as `dsh --profile sdk`:
//   host -> runtime: initialize, session/prompt, session/query, session/resume
//   runtime -> host: session.event, session.status, approval/request, user-question/ask
// Behaviour of this fixture (deterministic, no model calls, no files written):
//   for each session/prompt it emits turn/start -> approval/request -> approval/decided
//   -> user-question/ask -> session.status(completed) with the answers echoed back.
import readline from 'node:readline';

const argv = process.argv.slice(2);
let overlay = null;
for (let i = 0; i < argv.length; i++) if (argv[i] === '--patch') overlay = argv[i + 1];

let hostSeq = 1;
const pending = new Map();

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function requestHost(method, params) {
  const id = `host_${hostSeq++}`;
  return new Promise((resolve) => {
    pending.set(id, resolve);
    send({ jsonrpc: '2.0', id, method, params });
  });
}

const queues = new Map(); // sessionId -> promise chain
let turnCounter = 0;

function notify(event) {
  send({ jsonrpc: '2.0', method: 'session.event', params: { sessionId: event.sessionId, event: event.event } });
}

async function runTurn(sessionId, text, mode) {
  turnCounter += 1;
  const turn = turnCounter;
  const t0 = Date.now();
  notify({ sessionId, event: { type: 'turn/start', seq: turn * 10, time: t0, data: { turn } } });
  send({ jsonrpc: '2.0', method: 'session.status', params: { sessionId, status: 'running' } });

  const approval = await requestHost('approval/request', {
    sessionId, id: `ap-${turn}`, toolName: 'bash', callId: `call-${turn}`, reason: `需要授权执行测试命令（${mode}）`, command: 'node --test',
  });
  notify({ sessionId, event: { type: 'approval/decided', seq: turn * 10 + 1, time: Date.now(), data: { id: `ap-${turn}`, outcome: approval?.outcome ?? 'cancelled' } } });

  const ask = await requestHost('user-question/ask', {
    sessionId, id: `q-${turn}`, questions: [{ id: 'note', header: '老板备注', question: '给这次任务留一句话？', options: [{ label: '继续' }] }],
  });

  const final = {
    ok: true,
    sessionId,
    turn,
    mode,
    echo: text,
    approvalOutcome: approval?.outcome ?? null,
    answers: ask?.answers ?? null,
    questionCancelled: ask?.cancelled === true,
    overlay,
    args: argv,
  };
  notify({ sessionId, event: { type: 'turn/end', seq: turn * 10 + 2, time: Date.now(), data: { turn, reason: { kind: 'completed' } } } });
  send({ jsonrpc: '2.0', method: 'session.status', params: { sessionId, status: 'completed', result: final } });
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method && msg.id !== undefined) {
    // Host -> runtime request.
    if (msg.method === 'initialize') {
      send({ jsonrpc: '2.0', id: msg.id, result: { ok: true, protocolVersion: 1, params: msg.params } });
      return;
    }
    if (msg.method === 'session/prompt' || msg.method === 'session/query') {
      const { sessionId, contentBlocks } = msg.params ?? {};
      const text = (contentBlocks ?? []).map((b) => b?.text ?? '').join('\n');
      const mode = msg.method === 'session/query' ? 'query' : 'prompt';
      // Mode is taken from the *text prefix* so tests can request a rejection run.
      const effectiveMode = text.startsWith('[REJECT]') ? 'reject' : mode;
      send({ jsonrpc: '2.0', id: msg.id, result: { accepted: true, sessionId } });
      const prev = queues.get(sessionId) ?? Promise.resolve();
      const next = prev.then(() => runTurn(sessionId, text, effectiveMode)).catch(() => {});
      queues.set(sessionId, next);
      return;
    }
    if (msg.method === 'session/resume') {
      send({ jsonrpc: '2.0', id: msg.id, result: { ok: true, params: msg.params } });
      return;
    }
    send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `unknown method ${msg.method}` } });
    return;
  }
  if (msg.id !== undefined && pending.has(msg.id)) {
    const resolve = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg.result);
  }
});

process.on('SIGTERM', () => process.exit(0));
