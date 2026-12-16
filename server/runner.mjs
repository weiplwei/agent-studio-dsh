// Spawns `dsh --profile sdk` child processes (stdio JSON-RPC) and exposes the
// real SDK runtime protocol: initialize, session/prompt, session/resume, ...
// Also forwards runtime->host requests (approval/request, user-question/ask)
// to the Studio so the boss can decide; unanswered requests fail closed.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { defaultDshBin, HOME, DATA_DIR, ensureDir } from './paths.mjs';
import { sanitizeText, addSecretValue } from './sanitize.mjs';

/** Read credential refs (NAME: value) from ~/.dsh/.credentials.yaml. Values stay in memory only. */
export function loadCredentialRefs() {
  const file = path.join(process.env.DSH_HOME || path.join(HOME, '.dsh'), '.credentials.yaml');
  const refs = {};
  try {
    const yml = fs.readFileSync(file, 'utf8');
    let inRefs = false;
    for (const line of yml.split('\n')) {
      if (/^refs:/.test(line)) { inRefs = true; continue; }
      if (inRefs && /^\S/.test(line)) break;
      if (!inRefs) continue;
      const m = line.match(/^\s+([A-Z0-9_]+):\s*(.*)$/);
      if (m) {
        const val = m[2].trim().replace(/^['"]|['"]$/g, '');
        if (val) { refs[m[1]] = val; addSecretValue(val); }
      }
    }
  } catch { /* no credentials file: runtime may still resolve credentials itself */ }
  return refs;
}

export function resolveDshBin() {
  return process.env.DSH_BIN || defaultDshBin();
}

const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;
const QUESTION_TIMEOUT_MS = 10 * 60 * 1000;

export class SdkRunner extends EventEmitter {
  constructor({ cwd, route, overlayPath, profile = 'sdk', env }) {
    super();
    this.cwd = cwd;
    this.route = route; // {provider, model, reasoningEffort}
    this.overlayPath = overlayPath;
    this.profile = profile;
    this.env = env;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = false;
    this.exited = false;
    this.buf = '';
    this.activeSessions = new Set(); // sessionIds currently executing a turn
    this.lastUsed = Date.now();
    this.logFile = path.join(ensureDir(path.join(DATA_DIR, 'logs')), 'runner.log');
  }

  log(msg) {
    try { fs.appendFileSync(this.logFile, `[${new Date().toISOString()}] ${sanitizeText(msg, 800)}\n`); } catch { /* best effort */ }
  }

  start() {
    return new Promise((resolve, reject) => {
      const bin = resolveDshBin();
      if (!bin || !fs.existsSync(bin)) return reject(new Error('未找到 DSH 可执行入口（可设置 DSH_BIN）'));
      const args = [bin, '--profile', this.profile, '--patch', this.overlayPath];
      const env = { ...(this.env ?? {}) };
      this.proc = spawn(process.execPath, args, { cwd: this.cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) { settled = true; reject(new Error('DSH SDK 运行器初始化超时')); this.stop(); }
      }, 30000);
      this.proc.on('error', (e) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(e); }
        this.log(`spawn error: ${e.message}`);
      });
      this.proc.stderr.on('data', (d) => this.log(`stderr: ${d.toString()}`));
      this.proc.stdout.on('data', (d) => this.onData(d));
      this.proc.on('exit', (code, signal) => {
        this.exited = true;
        this.ready = false;
        for (const [, p] of this.pending) p.reject(new Error(`运行器已退出 (code=${code})`));
        this.pending.clear();
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`运行器提前退出 (code=${code})`)); }
        this.emit('exit', { code, signal });
      });
      const params = {
        cwd: this.cwd,
        provider: this.route.provider,
        model: this.route.model,
        ...(this.route.reasoningEffort ? { reasoningEffort: this.route.reasoningEffort } : {}),
        approvalRequests: true,
        capabilities: { userQuestions: true },
      };
      this.rpc('initialize', params).then((res) => {
        this.ready = true;
        if (!settled) { settled = true; clearTimeout(timer); resolve(res); }
      }).catch((e) => {
        if (!settled) { settled = true; clearTimeout(timer); reject(e); }
      });
      this.log(`started pid=${this.proc.pid} cwd=${this.cwd} route=${this.route.provider}/${this.route.model}`);
    });
  }

  send(frame) {
    if (!this.proc || this.exited) throw new Error('运行器未运行');
    this.proc.stdin.write(`${JSON.stringify(frame)}\n`);
  }

  rpc(method, params) {
    const id = `st_${this.nextId++}`;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      try { this.send({ jsonrpc: '2.0', id, method, params }); } catch (e) { this.pending.delete(id); reject(e); }
    });
  }

  onData(d) {
    this.buf += d.toString('utf8');
    let idx;
    while ((idx = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, idx);
      this.buf = this.buf.slice(idx + 1);
      if (!line.trim()) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { this.log(`bad line: ${line.slice(0, 200)}`); continue; }
      this.handleMessage(msg);
    }
  }

  handleMessage(msg) {
    if (msg.id !== undefined && msg.method) { this.handleServerRequest(msg); return; }
    if (msg.id !== undefined) {
      const p = this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(sanitizeText(msg.error.message ?? 'RPC error', 400)));
      else p.resolve(msg.result ?? {});
      return;
    }
    if (msg.method) {
      this.emit('notification', msg.method, msg.params ?? {});
    }
  }

  handleServerRequest(msg) {
    const { id, method, params } = msg;
    const reply = (result) => { try { this.send({ jsonrpc: '2.0', id, result }); } catch { /* runner gone */ } };
    const fail = (code, message) => { try { this.send({ jsonrpc: '2.0', id, error: { code, message } }); } catch { /* runner gone */ } };
    if (method === 'approval/request') {
      // Fail closed: no answer -> cancelled
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reply({ outcome: 'cancelled' }); this.emit('approval-timeout', params); } }, APPROVAL_TIMEOUT_MS);
      this.emit('approval', params, (outcome) => {
        if (done) return;
        done = true; clearTimeout(timer);
        reply({ outcome: outcome === 'allowed-once' ? 'allowed-once' : outcome === 'rejected' ? 'rejected' : 'cancelled' });
      });
      return;
    }
    if (method === 'user-question/ask') {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) { done = true; reply({ cancelled: true }); this.emit('question-timeout', params); }
      }, QUESTION_TIMEOUT_MS);
      this.emit('question', params, (result) => {
        if (done) return;
        done = true; clearTimeout(timer);
        reply(result?.answers ? { answers: result.answers } : { cancelled: true });
      });
      return;
    }
    fail(-32601, `unsupported host method ${method}`);
  }

  prompt(sessionId, text, timeZone) {
    this.lastUsed = Date.now();
    this.activeSessions.add(sessionId);
    return this.rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text }], ...(timeZone ? { timeZone } : {}) });
  }

  query(sessionId, text, timeZone) {
    this.lastUsed = Date.now();
    this.activeSessions.add(sessionId);
    return this.rpc('session/query', { sessionId, contentBlocks: [{ type: 'text', text }], ...(timeZone ? { timeZone } : {}) });
  }

  resume(sessionId, permissionMode) {
    this.lastUsed = Date.now();
    return this.rpc('session/resume', { sessionId, ...(permissionMode ? { permissionMode } : {}) });
  }

  settle(sessionId) { this.activeSessions.delete(sessionId); this.lastUsed = Date.now(); }

  stop() {
    try { if (this.proc && !this.exited) this.proc.kill(); } catch { /* ignore */ }
    this.exited = true;
    this.ready = false;
  }
}

/** Pool of runners keyed by cwd + route id. Runners start lazily, capped, idle-stopped. */
export class RunnerPool extends EventEmitter {
  constructor({ overlayPath, profile, buildEnv, maxRunners = 6, idleMs = 10 * 60 * 1000 }) {
    super();
    this.overlayPath = overlayPath;
    this.profile = profile;
    this.buildEnv = buildEnv;
    this.maxRunners = maxRunners;
    this.idleMs = idleMs;
    this.runners = new Map(); // key -> {runner, cwd, routeId, route}
  }

  key(cwd, routeId) { return `${cwd}::${routeId}`; }

  async acquire(cwd, routeId, route) {
    const k = this.key(cwd, routeId);
    let entry = this.runners.get(k);
    if (entry && !entry.runner.exited) { entry.runner.lastUsed = Date.now(); return entry.runner; }
    if (entry) this.runners.delete(k);
    // enforce cap: stop the least recently used idle runner
    if (this.runners.size >= this.maxRunners) {
      let victimKey = null; let victimTime = Infinity;
      for (const [key, e] of this.runners) {
        if (e.runner.activeSessions.size === 0 && e.runner.lastUsed < victimTime) { victimTime = e.runner.lastUsed; victimKey = key; }
      }
      if (victimKey) { this.runners.get(victimKey).runner.stop(); this.runners.delete(victimKey); }
      else throw new Error('并行运行器数量已达上限，请等待任务完成');
    }
    const runner = new SdkRunner({ cwd, route, overlayPath: this.overlayPath, profile: this.profile, env: this.buildEnv() });
    runner.on('notification', (method, params) => this.emit('notification', method, params, k));
    runner.on('approval', (params, decide) => this.emit('approval', params, decide, k));
    runner.on('question', (params, answer) => this.emit('question', params, answer, k));
    runner.on('exit', (info) => { this.emit('runner-exit', { key: k, cwd, routeId, ...info, sessions: [...runner.activeSessions] }); this.runners.delete(k); });
    this.runners.set(k, { runner, cwd, routeId, route });
    await runner.start();
    return runner;
  }

  find(sessionId) {
    for (const e of this.runners.values()) if (e.runner.activeSessions.has(sessionId)) return e.runner;
    return null;
  }

  sweep() {
    const now = Date.now();
    for (const [k, e] of this.runners) {
      if (e.runner.activeSessions.size === 0 && now - e.runner.lastUsed > this.idleMs) {
        e.runner.stop();
        this.runners.delete(k);
      }
    }
  }

  stopAll() {
    for (const e of this.runners.values()) e.runner.stop();
    this.runners.clear();
  }

  status() {
    return [...this.runners.values()].map((e) => ({ cwd: e.cwd, routeId: e.routeId, route: e.route, active: [...e.runner.activeSessions], pid: e.runner.proc?.pid ?? null }));
  }
}
