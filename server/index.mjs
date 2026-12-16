// AI Agent Studio (DSH edition) local server.
// - HTTP API + SSE on 127.0.0.1 only
// - Read-only DSH session log projection (real events) for every registered project
// - Real task execution through `dsh --profile sdk` (JSON-RPC stdio), with approvals/questions forwarded to the boss
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import child_process from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WEB_DIR, DATA_DIR, ROOT, ensureDir } from './paths.mjs';
import { SessionRegistry } from './registry.mjs';
import { Store } from './store.mjs';
import { RunnerPool, loadCredentialRefs, resolveDshBin } from './runner.mjs';
import { loadStudioConfig, loadProviders, buildOverlay, writeOverlay, routeList } from './overlay.mjs';
import { sanitizeText, sanitizeArgs } from './sanitize.mjs';
import { exportProjection } from './projection.mjs';

const cfg = loadStudioConfig();
const prov = loadProviders();
const overlayFile = writeOverlay(cfg, prov);

const store = new Store();
const registry = new SessionRegistry();
const SSE_CLIENTS = new Set();
const pendingRequests = new Map(); // requestId -> {kind:'approval'|'question', sessionId, ...}
let reqSeq = 0;

const routes = routeList(cfg);
let activeRoute = routes[0] ?? null;

// Coalesce bursts of SDK notifications (session.event fires for every durable
// event) into at most one log scan per 120ms.
let scanTimer = null;
function scheduleScan() {
  if (scanTimer) return;
  scanTimer = setTimeout(() => { scanTimer = null; registry.scan(); }, 120);
}

function log(...args) { console.log(`[${new Date().toISOString()}]`, ...args); }

// ---------- projects ----------
function ensureDefaultProject() {
  if (store.state.projects.length === 0) {
    store.state.projects.push({
      id: 'p-default', name: path.basename(ROOT), cwd: ROOT, createdAt: Date.now(), archived: false, color: '#7fbf9a',
    });
    store.flush();
  }
}
ensureDefaultProject();

// 启动对账：上一个 Studio 进程遗留的 running 任务已没有运行器在执行，如实标记为中断。
{
  let orphaned = 0;
  for (const t of store.state.tasks) {
    if (t.status === 'running') {
      t.status = 'failed'; t.outcome = 'interrupted'; t.finishedAt = Date.now();
      t.note = 'Studio 重启时运行器已不存在'; orphaned++;
    }
  }
  if (orphaned) { store.flush(); log(`marked ${orphaned} orphaned task(s) as interrupted`); }
}

function projectForCwd(cwd) {
  if (!cwd) return null;
  const norm = path.resolve(cwd).toLowerCase().replace(/[\\/]+$/, '');
  let best = null;
  for (const p of store.state.projects) {
    if (p.archived) continue;
    const pc = path.resolve(p.cwd).toLowerCase().replace(/[\\/]+$/, '');
    if (norm === pc || norm.startsWith(pc + path.sep)) {
      if (!best || pc.length > best.pc.length) best = { p, pc };
    }
  }
  return best?.p ?? null;
}

// ---------- runner pool ----------
let runnerError = null;
const pool = new RunnerPool({
  overlayPath: overlayFile,
  profile: cfg.runner?.profile ?? 'sdk',
  buildEnv: () => loadCredentialRefs(),
  maxRunners: Math.max(1, cfg.runner?.maxConcurrentTasks ?? 2),
});

pool.on('notification', (method, params) => {
  if (method === 'session.event') {
    // accelerated refresh: poll immediately
    scheduleScan();
    return;
  }
  if (method === 'session.status') {
    const { sessionId, status } = params;
    setImmediate(() => registry.scan());
    if (status === 'idle') {
      pool.find(sessionId)?.settle(sessionId);
      const t = store.state.tasks.find((x) => x.sessionId === sessionId && x.status === 'running');
      // completion truth comes from session logs (turn/end); here just nudge
    }
    return;
  }
  if (method === 'subagent.started' || method === 'subagent.finished') {
    setImmediate(() => registry.scan());
    return;
  }
  if (method === 'session.query.completed') {
    const r = pool.find(params.sessionId);
    if (r) r.settle(params.sessionId);
  }
});

pool.on('approval', (params, decide, key) => {
  const id = `approval-${++reqSeq}`;
  pendingRequests.set(id, { id, kind: 'approval', sessionId: params.sessionId, toolName: params.toolName, callId: params.callId ?? null, reason: sanitizeText(params.reason ?? '', 600), time: Date.now() });
  decideHook.set(id, decide);
  broadcast('request', pendingRequests.get(id));
  setImmediate(() => registry.scan());
});

pool.on('question', (params, answer, key) => {
  const id = params.requestId ?? `question-${++reqSeq}`;
  pendingRequests.set(id, {
    id, kind: 'question', sessionId: params.sessionId, time: Date.now(),
    questions: (params.questions ?? []).map((q) => ({
      id: q.id, question: sanitizeText(q.question ?? '', 600), detail: q.detail ? sanitizeText(q.detail, 1500) : undefined,
      header: q.header ?? undefined, multiSelect: !!q.multiSelect,
      options: Array.isArray(q.options) ? q.options.map((o) => ({ label: sanitizeText(o.label ?? '', 120), description: o.description ? sanitizeText(o.description, 300) : undefined })) : undefined,
      intent: q.intent?.kind ? { kind: q.intent.kind, approve: q.intent.approve, reject: q.intent.reject } : undefined,
    })),
  });
  decideHook.set(id, answer);
  broadcast('request', pendingRequests.get(id));
  setImmediate(() => registry.scan());
});

const decideHook = new Map();

pool.on('approval-timeout', (params) => { log('approval timed out (cancelled)', params.sessionId); });
pool.on('question-timeout', (params) => { log('question timed out (cancelled)', params.sessionId); });
pool.on('runner-exit', (info) => {
  // 运行器在执行中退出：该运行器上仍在跑的任务如实标记失败（正常完成后退出不会命中 running 任务）。
  for (const sid of info.sessions ?? []) {
    const t = store.state.tasks.find((x) => x.sessionId === sid && x.status === 'running');
    if (t) {
      t.status = 'failed'; t.outcome = 'runner-exit'; t.finishedAt = Date.now();
      t.note = `DSH 运行器退出 (code=${info.code ?? 'unknown'})`;
      store.save();
      broadcast('task', t);
    }
  }
  broadcast('runner', info);
  setImmediate(() => registry.scan());
});

setInterval(() => pool.sweep(), 60000).unref?.();

// ---------- SSE ----------
function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of SSE_CLIENTS) {
    try { res.write(payload); } catch { /* ignore */ }
  }
}

function snapshots() {
  const all = registry.list();
  const knownProjects = store.state.projects.filter((p) => !p.archived);
  const visible = all.filter((s) => projectForCwd(s.cwd) !== null);
  const visibleIds = new Set(visible.map((s) => s.id));
  // include descendants of visible sessions even if cwd unknown
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of all) if (!visibleIds.has(s.id) && s.parentSessionId && visibleIds.has(s.parentSessionId)) {
      visible.push(s); visibleIds.add(s.id); changed = true;
    }
  }
  return visible.map((s) => decorate(s));
}

function decorate(s) {
  const proj = projectForCwd(s.cwd);
  const app = store.state.appearance[s.id] ?? {};
  const pending = [...pendingRequests.values()].filter((r) => r.sessionId === s.id);
  return {
    ...s,
    projectId: proj?.id ?? null,
    projectName: proj?.name ?? null,
    appearance: {
      name: app.name ?? null,
      color: app.color ?? null,
      outfit: app.outfit ?? null,
      accessory: app.accessory ?? null,
      department: app.department ?? null,
      hair: app.hair ?? null,
      hairStyle: app.hairStyle ?? null,
      skin: app.skin ?? null,
      outfitType: app.outfitType ?? null,
    },
    pendingRequests: pending,
  };
}

registry.on('session', (sessionId) => {
  const rec = typeof sessionId === 'string' ? registry.records.get(sessionId) : sessionId;
  const sid = typeof sessionId === 'string' ? sessionId : sessionId?.projection?.id;
  if (!rec?.projection) return;
  syncTaskFromSession(sid ?? rec.projection.id);
  if (!projectForCwd(rec.projection.cwd)) return;
  const snap = snapshots().find((s) => s.id === (sid ?? rec.projection.id));
  if (snap) broadcast('session', snap);
});

// 任务状态只由会话日志里的真实 turn/end 结果推进（completed / error / cancelled）。
function syncTaskFromSession(sid) {
  const rec = registry.records.get(sid);
  const t = store.state.tasks.find((x) => x.sessionId === sid);
  if (!rec || !t || t.status !== 'running') return;
  const p = rec.projection;
  if (p.openTurn || p.status === 'unknown') return;
  if (p.status === 'completed' || p.status === 'error' || p.status === 'cancelled') {
    t.status = p.status === 'completed' ? 'completed' : p.status === 'error' ? 'failed' : 'cancelled';
    t.outcome = p.status;
    t.finishedAt = p.lastActivityAt ?? Date.now();
    t.turns = p.turnCount;
    t.tokens = p.tokens?.totalTokens ?? null;
    store.save();
    broadcast('task', t);
  }
}

registry.on('event', (ev) => {
  const rec = registry.records.get(ev.sessionId);
  if (rec && !projectForCwd(rec.projection.cwd)) return;
  broadcast('event', ev);
});

// ---------- HTTP helpers ----------
function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(data);
}

function readBody(req, limit = 200000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(new Error('请求体不是合法 JSON')); }
    });
    req.on('error', reject);
  });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function serveStatic(res, urlPath) {
  let rel = urlPath === '/' ? '/index.html' : urlPath;
  rel = rel.split('?')[0];
  const file = path.join(WEB_DIR, path.normalize(rel).replace(/^([\\/])+/, ''));
  if (!file.toLowerCase().startsWith(WEB_DIR.toLowerCase())) return sendJson(res, 403, { error: 'forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
    res.end(data);
  });
}

function isLocalHost(hostHeader) {
  if (!hostHeader) return false;
  const h = hostHeader.toLowerCase().replace(/:\d+$/, '');
  return h === '127.0.0.1' || h === 'localhost' || h === '[::1]';
}

// ---------- request routing ----------
const server = http.createServer(async (req, res) => {
  try {
    if (!isLocalHost(req.headers.host)) return sendJson(res, 403, { error: '仅允许本机访问' });
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/health') return sendJson(res, 200, { ok: true, name: 'dsh-agent-studio', version: '0.1.0', pid: process.pid, uptimeSec: Math.round(process.uptime()), mode: 'live' });
    if (req.method === 'GET' && p === '/api/overview') return sendJson(res, 200, overview());
    if (req.method === 'GET' && p === '/api/sessions') return sendJson(res, 200, { sessions: snapshots() });
    if (req.method === 'GET' && p.startsWith('/api/sessions/')) {
      const id = decodeURIComponent(p.slice('/api/sessions/'.length));
      const rec = registry.records.get(id);
      if (!rec) return sendJson(res, 404, { error: '会话不存在' });
      const proj = projectForCwd(rec.projection.cwd);
      if (!proj) return sendJson(res, 403, { error: '会话不属于已登记项目' });
      const snap = snapshots().find((s) => s.id === id);
      return sendJson(res, 200, { session: snap ?? null });
    }
    if (req.method === 'GET' && p === '/api/events') {
      req.socket.setTimeout(0);
      req.socket.setNoDelay?.(true);
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify({ sessions: snapshots(), overview: overview() })}\n\n`);
      SSE_CLIENTS.add(res);
      const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch { /* */ } }, 15000);
      req.on('close', () => { clearInterval(hb); SSE_CLIENTS.delete(res); });
      return;
    }
    if (req.method === 'POST' && p === '/api/tasks') {
      const body = await readBody(req);
      return sendJson(res, 200, await createTask(body));
    }
    if (req.method === 'POST' && p === '/api/projects') {
      const body = await readBody(req);
      return sendJson(res, 200, addProject(body));
    }
    if (req.method === 'PATCH' && p.startsWith('/api/projects/')) {
      const id = decodeURIComponent(p.slice('/api/projects/'.length));
      const body = await readBody(req);
      return sendJson(res, 200, updateProject(id, body));
    }
    if (req.method === 'POST' && p === '/api/appearance') {
      const body = await readBody(req);
      return sendJson(res, 200, setAppearance(body));
    }
    if (req.method === 'POST' && p === '/api/settings') {
      const body = await readBody(req);
      return sendJson(res, 200, setSettings(body));
    }
    if (req.method === 'POST' && p.startsWith('/api/requests/') && p.endsWith('/decide')) {
      const id = decodeURIComponent(p.slice('/api/requests/'.length, -'/decide'.length));
      const body = await readBody(req);
      return sendJson(res, 200, decideRequest(id, body));
    }
    if (req.method === 'POST' && p.startsWith('/api/sessions/') && p.endsWith('/prompt')) {
      const id = decodeURIComponent(p.slice('/api/sessions/'.length, -'/prompt'.length));
      const body = await readBody(req);
      return sendJson(res, 200, await continueSession(id, body));
    }
    if (req.method === 'GET' && p === '/api/policy') {
      return sendJson(res, 200, {
        routes: routes.map((r) => ({ ...r })),
        activeRouteId: activeRoute?.id ?? null,
        escalateAfterRetries: cfg.modelPolicy?.escalateAfterRetries ?? 2,
        maxConcurrentTasks: cfg.runner?.maxConcurrentTasks ?? 2,
        runner: runnerStatus(),
      });
    }
    if (req.method === 'POST' && p === '/api/policy/active') {
      const body = await readBody(req);
      const r = routes.find((x) => x.id === body.routeId);
      if (!r) return sendJson(res, 400, { error: '未知模型档位' });
      activeRoute = r;
      return sendJson(res, 200, { activeRouteId: r.id });
    }
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(res, p);
    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    log('request error', e.message);
    if (!res.headersSent) sendJson(res, 400, { error: sanitizeText(e.message ?? '请求失败', 300) });
    else res.end();
  }
});

function runnerStatus() {
  const bin = resolveDshBin();
  return {
    available: !!bin && fs.existsSync(bin),
    bin: bin ? sanitizeText(bin, 300) : null,
    profile: pool.profile,
    runners: pool.status(),
    error: runnerError,
    capabilities: {
      cancel: false,           // SDK protocol exposes no turn-interrupt method
      steer: false,
      setPermissionMode: true, // session/resume permissionMode
      dynamicModelSelect: true, // per runner initialize route
    },
  };
}

function overview() {
  const sessions = snapshots();
  const stats = registry.stats();
  // 只统计当前已登记项目可见的会话，避免把其他项目的历史用量算进本工作室。
  const visibleTokens = { total: 0, input: 0, output: 0, cacheRead: 0 };
  for (const s of sessions) {
    visibleTokens.total += s.tokens?.totalTokens ?? 0;
    visibleTokens.input += s.tokens?.inputTokens ?? 0;
    visibleTokens.output += s.tokens?.outputTokens ?? 0;
    visibleTokens.cacheRead += s.tokens?.cacheReadTokens ?? 0;
  }
  return {
    now: Date.now(),
    mode: 'live',
    sessions: sessions.length,
    active: sessions.filter((s) => s.status === 'running' || s.openTurn !== null).length,
    waitingApproval: sessions.filter((s) => s.pendingRequests?.length).length,
    errors: sessions.filter((s) => s.status === 'error').length,
    tokens: visibleTokens,
    byModel: stats.byModel,
    projects: store.state.projects,
    settings: { ...cfg.ui, ...store.state.settings },
    routes: routes.map((r) => ({ id: r.id, label: r.label, provider: r.provider, model: r.model, reasoningEffort: r.reasoningEffort, tiers: r.tiers })),
    activeRouteId: activeRoute?.id ?? null,
    maxConcurrentTasks: cfg.runner?.maxConcurrentTasks ?? 2,
    runner: runnerStatus(),
    pendingRequests: [...pendingRequests.values()],
    tasks: store.state.tasks.slice(-60),
  };
}

function addProject(body) {
  const name = sanitizeText(String(body.name ?? '').trim(), 60);
  const cwd = String(body.cwd ?? '').trim();
  if (!name) throw new Error('项目名不能为空');
  if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error('工作目录不存在');
  const abs = path.resolve(cwd);
  if (store.state.projects.some((p) => !p.archived && path.resolve(p.cwd).toLowerCase() === abs.toLowerCase())) throw new Error('该目录已登记为项目');
  const p = { id: store.nextId('p'), name, cwd: abs, createdAt: Date.now(), archived: false, color: body.color ?? '#7fbf9a' };
  store.state.projects.push(p);
  store.save();
  broadcast('projects', store.state.projects);
  setImmediate(() => registry.scan());
  return { project: p };
}

function updateProject(id, body) {
  const p = store.state.projects.find((x) => x.id === id);
  if (!p) throw new Error('项目不存在');
  if (typeof body.name === 'string' && body.name.trim()) p.name = sanitizeText(body.name.trim(), 60);
  if (typeof body.archived === 'boolean') p.archived = body.archived;
  if (typeof body.color === 'string') p.color = sanitizeText(body.color, 20);
  store.save();
  broadcast('projects', store.state.projects);
  return { project: p };
}

function setAppearance(body) {
  const sid = String(body.sessionId ?? '');
  if (!sid) throw new Error('缺少 sessionId');
  const cur = { ...(store.state.appearance[sid] ?? {}) };
  const src = body.appearance ?? body;
  for (const k of ['name', 'color', 'outfit', 'accessory', 'department', 'hair', 'skin', 'outfitType']) {
    if (typeof src[k] === 'string') cur[k] = sanitizeText(src[k], 40) || null;
  }
  if (src.hairStyle !== undefined && src.hairStyle !== null) cur.hairStyle = String(Math.max(0, Math.min(5, parseInt(src.hairStyle, 10) || 0)));
  store.state.appearance[sid] = cur;
  store.save();
  broadcast('appearance', { sessionId: sid, appearance: cur });
  return { sessionId: sid, appearance: cur };
}

function setSettings(body) {
  const allowed = ['defaultLowPerformance', 'muted', 'maxVisibleCharacters', 'reduceMotion'];
  for (const k of allowed) {
    if (body[k] !== undefined) store.state.settings[k] = body[k];
  }
  store.save();
  broadcast('settings', { ...cfg.ui, ...store.state.settings });
  return { settings: { ...cfg.ui, ...store.state.settings } };
}

function decideRequest(id, body) {
  const reqItem = pendingRequests.get(id);
  const decide = decideHook.get(id);
  if (!reqItem || !decide) throw new Error('该请求已结束或不存在');
  if (reqItem.kind === 'approval') {
    const outcome = body.outcome === 'allowed-once' ? 'allowed-once' : body.outcome === 'rejected' ? 'rejected' : 'cancelled';
    decide(outcome);
    pendingRequests.delete(id); decideHook.delete(id);
    broadcast('request-done', { id, outcome });
    setImmediate(() => registry.scan());
    return { id, outcome };
  }
  // question
  if (body.cancelled) {
    decide({ cancelled: true });
  } else {
    const answers = Array.isArray(body.answers) ? body.answers : [];
    decide({ answers: answers.map((a) => ({ id: String(a.id), selected: Array.isArray(a.selected) ? a.selected.map((s) => sanitizeText(String(s), 120)) : [], ...(a.custom ? { custom: sanitizeText(String(a.custom), 300) } : {}) })) });
  }
  pendingRequests.delete(id); decideHook.delete(id);
  broadcast('request-done', { id, outcome: body.cancelled ? 'cancelled' : 'answered' });
  setImmediate(() => registry.scan());
  return { id, ok: true };
}

// ---------- task creation & session continuation ----------
function pickRoute(routeId) {
  if (routeId) {
    const r = routes.find((x) => x.id === routeId);
    if (!r) throw new Error('未知模型档位');
    return r;
  }
  if (!activeRoute) throw new Error('未配置任何模型档位（config/studio.json → modelPolicy.routes）');
  return activeRoute;
}

async function createTask(body) {
  const prompt = String(body.prompt ?? '').trim();
  if (!prompt) throw new Error('任务内容不能为空');
  const project = body.projectId ? store.state.projects.find((p) => p.id === body.projectId && !p.archived) : store.state.projects[0];
  if (!project) throw new Error('请选择项目');
  const route = pickRoute(body.routeId);
  const projectCwd = project.cwd;
  // Enforce concurrency limit (real runners limit)
  const using = [...pool.runners.values()].filter((e) => e.runner.activeSessions.size > 0).length;
  if (using >= (cfg.runner?.maxConcurrentTasks ?? 2)) { throw new Error(`已达到最大并发任务数（${cfg.runner?.maxConcurrentTasks ?? 2}），请等待现有任务完成`); }
  const sid = `session-studio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    const runner = await pool.acquire(projectCwd, route.id, route);
    runner.prompt(sid, prompt, body.timeZone).catch((e) => { log('prompt failed', e.message); });
  } catch (e) {
    runnerError = sanitizeText(e.message, 300);
    throw new Error(`启动 DSH 运行器失败：${runnerError}`);
  }
  const task = {
    id: store.nextId('t'), projectId: project.id, sessionId: sid, prompt: sanitizeText(prompt, 600),
    routeId: route.id, status: 'running', createdAt: Date.now(), finishedAt: null, outcome: null,
  };
  store.state.tasks.push(task);
  if (store.state.tasks.length > 300) store.state.tasks.splice(0, store.state.tasks.length - 300);
  store.save();
  broadcast('task', task);
  return { task, sessionId: sid };
}

async function continueSession(sessionId, body) {
  const text = String(body.text ?? '').trim();
  if (!text) throw new Error('内容不能为空');
  const rec = registry.records.get(sessionId);
  if (!rec) throw new Error('会话不存在');
  const project = projectForCwd(rec.projection.cwd);
  if (!project) throw new Error('会话不属于已登记项目');
  const route = pickRoute(body.routeId);
  let runner = pool.find(sessionId);
  if (!runner) {
    try { runner = await pool.acquire(project.cwd, route.id, route); } catch (e) { throw new Error(`启动 DSH 运行器失败：${sanitizeText(e.message, 200)}`); }
  }
  runner.prompt(sessionId, text, body.timeZone).catch((e) => log('prompt failed', e.message));
  return { sessionId, queued: true };
}

// ---------- startup ----------
registry.on('scan', () => broadcast('refresh', { now: Date.now() }));
registry.start(1000);

const host = cfg.server?.host ?? '127.0.0.1';
const port = Number(process.env.STUDIO_PORT || cfg.server?.port || 7731);
server.listen(port, host, () => {
  log(`AI Agent Studio (DSH) listening at http://${host}:${port}`);
  log(`DSH bin: ${resolveDshBin() ?? 'NOT FOUND'} | overlay: ${overlayFile} | profile: sdk`);
});

process.on('SIGINT', () => { pool.stopAll(); registry.stop(); store.flush(); process.exit(0); });
process.on('SIGTERM', () => { pool.stopAll(); registry.stop(); store.flush(); process.exit(0); });

// ---- DSH lifetime attach (opt-in via config.server.followDsh) ----
// When enabled, the studio watches the DeepSeek Harness desktop app process:
// it refuses to start while DSH desktop is not running, and shuts down when
// DSH exits (task runners are stopped first by the exit path above).
const followDsh = cfg.server?.followDsh === true;
const dshExeName = 'DeepSeek Harness.exe';
let dshWasRunning = false;
function isDshDesktopRunning() {
  try {
    const out = child_process.execFileSync(
      'tasklist',
      ['/FI', `IMAGENAME eq ${dshExeName}`, '/FO', 'CSV', '/NH'],
      { timeout: 5000, windowsHide: true, encoding: 'utf8' },
    );
    return out.includes(dshExeName);
  } catch {
    return true; // if the probe itself fails, do not kill the studio on a guess
  }
}
function stopIfDshGone() {
  const running = isDshDesktopRunning();
  if (!dshWasRunning) dshWasRunning = running; // first probe only records the baseline
  else if (!running) {
    log(`DeepSeek Harness exited — stopping AI Agent Studio`);
    pool.stopAll(); registry.stop(); store.flush();
    try { fs.rmSync(process.env.STUDIO_PID_FILE || path.join(DATA_DIR, 'studio.pid'), { force: true }); } catch { /* */ }
    process.exit(0);
  }
}
if (followDsh) {
  if (!isDshDesktopRunning()) {
    console.error('[studio] followDsh: DeepSeek Harness is not running; refusing to start. Start DSH first.');
    process.exit(1);
  }
  dshWasRunning = true;
  const dshWatchTimer = setInterval(stopIfDshGone, 5000);
  dshWatchTimer.unref?.();
  log('followDsh: attached to DeepSeek Harness lifetime (5s poll)');
}
