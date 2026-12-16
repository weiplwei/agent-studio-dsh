// AI Agent Studio · DSH 版前端主程序（零依赖 ES Modules）
// 真实数据来自本地服务 /api（DSH 会话日志投影 + SDK 运行器事件）；演示模式数据由 ./demo.js 本地生成。
import { DEPARTMENTS, FURNITURE, SPOTS, roomOfDept, iso, drawFloor, drawFurniture, furnitureListFor } from './scene.js';
import { defaultLook, drawCharacter, findPath, setBlockedCells, HAIR_COLORS, OUTFIT_COLORS, SKIN_TONES } from './characters.js';
import { makeDemoSessions, tickDemo } from './demo.js';

// ---------------- helpers ----------------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function fmtNum(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}
function pad(n) { return String(n).padStart(2, '0'); }
function fmtClock(ts) { if (!ts) return '—'; const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; }
function fmtDateTime(ts) { if (!ts) return '—'; const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function ago(ts) {
  if (!ts) return '未知';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 5) return '刚刚';
  if (s < 60) return `${s} 秒前`;
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`;
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`;
  return `${Math.floor(s / 86400)} 天前`;
}
function shortId(id) { return String(id ?? '').replace(/^session-/, '').slice(0, 10); }
function truncate(s, n) { s = String(s ?? ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

const STATUS_LABEL = { running: '工作中', completed: '已完成', error: '遇到错误', cancelled: '已取消', idle: '空闲', 'waiting-approval': '等待授权', unknown: '状态未知', ended: '已结束' };
const ACTIVITY_LABEL = {
  planning: '规划中', thinking: '思考中（模型处理）', coding: '编写代码', reading: '阅读资料', research: '检索研究', testing: '执行测试',
  terminal: '运行命令', 'running-command': '后台任务运行中', coordinating: '协调调度', submitting: '提交成果', working: '处理中', error: '遇到错误',
  'waiting-approval': '等待授权', idle: '空闲', unknown: '状态未知',
};
const ROLE_BY_DEPT = {
  hq: '总经理 · 理解需求、拆解调度、验收交付', boss: '老板办公室（你本人）', architect: '架构师 · 系统架构与技术方案', dev: '程序员 · 功能开发与修复',
  research: '研究员 · 资料检索与情报分析', qa: '测试员 · 验证与回归测试', review: '审查员 · 代码审查与安全复核', design: '设计师 · UI/UX 与视觉设计',
  docs: '文档管理员 · 项目文档与知识沉淀', ops: '运维工程师 · 构建、部署与运行监控', meeting: '会议室 · 跨部门协作', lounge: '休息区 · 空闲待命',
};
const OUTFIT_TYPES = [['suit', '西装'], ['hoodie', '卫衣'], ['casual', '休闲装'], ['apron', '围裙 / 工装']];
const ACCESSORIES = [['none', '无'], ['tie', '领带'], ['glasses', '眼镜'], ['headphones', '耳机'], ['book', '书本 / 平板'], ['magnifier', '放大镜'], ['clipboard', '文件夹'], ['brush', '画笔'], ['wrench', '工具包'], ['cap', '鸭舌帽'], ['beret', '贝雷帽'], ['crown', '皇冠']];
const HAIR_STYLES = ['圆刘海', '双马尾', '刺猬头', '齐肩发', '丸子头', '长直发'];

// ---------------- state ----------------
const S = {
  overview: { projects: [], settings: {}, routes: [], runner: null, tasks: [], pendingRequests: [], activeRouteId: null },
  sessions: [], demoSessions: [], demo: false, projectId: null, selectedId: null,
  settings: { muted: true, defaultLowPerformance: false, reduceMotion: false, maxVisibleCharacters: 16 },
  actors: new Map(),
  cam: { x: 0, y: 0, zoom: 0.5, fitted: false },
  requestsSig: '', lastEvent: null, lastDraw: 0,
  hitAreas: [],
};

// ---------------- canvas / camera ----------------
const canvas = $('stage');
const ctx = canvas.getContext('2d');
const view = { W: 0, H: 0, dpr: 1 };
function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth, h = window.innerHeight;
  if (view.W === w && view.H === h && view.dpr === dpr) return;
  view.W = w; view.H = h; view.dpr = dpr;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  if (!S.cam.fitted) fitCamera();
}
function fitCamera() {
  const z = Math.min((view.W - 70) / 3456, (view.H - 170) / 1760);
  S.cam.zoom = clamp(z, 0.3, 1.4); S.cam.x = 0; S.cam.y = 20; S.cam.fitted = true;
}
function worldToScreen(wx, wy) {
  return { x: view.W / 2 + S.cam.x + wx * S.cam.zoom, y: view.H * 0.5 + S.cam.y + (wy - 864) * S.cam.zoom };
}
function tileToScreen(x, y) { const w = iso(x, y); return worldToScreen(w.x, w.y); }
function zoomAt(cx, cy, f) {
  const z0 = S.cam.zoom;
  const z1 = clamp(z0 * f, 0.28, 2.0);
  if (z1 === z0) return;
  const wx = (cx - view.W / 2 - S.cam.x) / z0; // world px
  const wy = (cy - view.H * 0.5 - S.cam.y) / z0 + 864;
  S.cam.zoom = z1;
  S.cam.x = cx - view.W / 2 - wx * z1;
  S.cam.y = cy - view.H * 0.5 - (wy - 864) * z1;
}

// 阻挡格（仅高家具；椅子/地毯/桌子不阻挡）
const SOLID = new Set(['desk', 'shelf', 'rack', 'sofa', 'coffee', 'fridge', 'easel', 'printer', 'whiteboard', 'bugboard', 'checklist', 'snack', 'tv']);
(function initBlocked() {
  const blocked = [];
  for (const list of Object.values(FURNITURE)) {
    for (const f of list) {
      if (!SOLID.has(f.type)) continue;
      for (let x = Math.floor(f.x); x < Math.ceil(f.x + f.w); x++) {
        for (let y = Math.floor(f.y); y < Math.ceil(f.y + f.d); y++) blocked.push([x, y]);
      }
    }
  }
  setBlockedCells(blocked);
})();

// ---------------- actors ----------------
function isValidDept(d) { return typeof d === 'string' && Object.prototype.hasOwnProperty.call(DEPARTMENTS, d) && d !== 'boss'; }
function buildLook(s) {
  const app = s.appearance || {};
  const base = defaultLook(s);
  const dept = isValidDept(app.department) ? app.department : (isValidDept(base.dept) ? base.dept : 'hq');
  return {
    ...base,
    seed: base.seed,
    dept,
    color: app.color || base.color,
    outfit: app.outfit || base.outfit,
    outfitType: app.outfitType || base.outfitType,
    accessory: app.accessory || base.accessory,
    hair: app.hair || base.hair,
    hairStyle: (app.hairStyle !== null && app.hairStyle !== undefined && app.hairStyle !== '' && !Number.isNaN(parseInt(app.hairStyle, 10))) ? clamp(parseInt(app.hairStyle, 10), 0, 5) : base.hairStyle,
    skin: app.skin || base.skin,
  };
}
function displayName(s) {
  const app = s.appearance || {};
  if (app.name) return app.name;
  if (s.descriptor?.label) return s.descriptor.label;
  if (s.descriptor?.name) return s.descriptor.name;
  if (s.parentSessionId) return '子 Agent';
  const src = S.demo ? S.demoSessions : S.sessions;
  const roots = src.filter((x) => !x.parentSessionId && x.projectId === s.projectId);
  // 用编号末尾 4 位区分同一个项目里的多位“总经理”（session-studio-… 前缀都相同）。
  const tail = String(s.id).replace(/[^a-z0-9]/gi, '').slice(-4) || shortId(s.id).slice(0, 4);
  return roots.length > 1 ? `总经理·${tail}` : '总经理';
}
function isBusy(s) {
  return !!(s && (s.status === 'running' || s.openTurn || s.pendingApprovals?.length || s.pendingRequests?.length || s.status === 'waiting-approval'));
}
function isInScene(s) {
  if (S.demo) return true;
  if (isBusy(s)) return true;
  if (!s.turnCount && !s.eventCount) return false;
  const last = s.lastActivityAt || s.createdAt || 0;
  return Date.now() - last < 3 * 3600 * 1000;
}
function visibleSessions() {
  const src = S.demo ? S.demoSessions : S.sessions;
  if (S.demo) return src;
  const pid = S.projectId;
  return src.filter((s) => !pid || s.projectId === pid);
}
function loungeSpot(a) {
  const spots = SPOTS.lounge;
  return { x: spots[a.slot % spots.length].x, y: spots[a.slot % spots.length].y };
}
function createActor(s) {
  const look = buildLook(s);
  const dept = look.dept;
  const used = [...S.actors.values()].filter((a) => a.dept === dept).map((a) => a.slot);
  let slot = 0; while (used.includes(slot)) slot++;
  const a = { id: s.id, s, look, name: displayName(s), dept, slot, x: 0, y: 0, path: [], walking: false, targetKey: '', wanderAt: 0, walkSpeed: 2.6, restIdx: slot, rnd: Math.abs(hash(s.id)) };
  const tgt = computeTarget(a);
  const spot = tgt.spot;
  a.x = spot.x; a.y = spot.y; a.targetKey = tgt.key;
  return a;
}
function hash(str) { let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0; return h; }
function computeTarget(a) {
  const s = a.s;
  if (!isBusy(s)) {
    const sp = loungeSpot(a);
    return { key: `lounge:${a.slot % SPOTS.lounge.length}`, spot: sp };
  }
  let activity = s.activity || 'working';
  let roomDept;
  switch (activity) {
    case 'planning': roomDept = 'architect'; break;
    case 'coordinating': roomDept = 'hq'; break;
    case 'research': roomDept = 'research'; break;
    case 'coding': roomDept = 'dev'; break;
    case 'reading': roomDept = (a.dept === 'docs' || a.dept === 'research') ? a.dept : 'research'; break;
    case 'terminal': case 'running-command': roomDept = 'ops'; break;
    case 'testing': roomDept = 'qa'; break;
    case 'submitting': roomDept = 'hq'; break;
    case 'waiting-approval': case 'error': default: roomDept = a.dept;
  }
  const spots = SPOTS[roomDept] ?? SPOTS.hq;
  const idx = a.slot % spots.length;
  return { key: `${roomDept}:${idx}`, spot: { x: spots[idx].x, y: spots[idx].y } };
}
function assignTarget(a, force = false) {
  const tgt = computeTarget(a);
  if (!force && tgt.key === a.targetKey) return;
  a.targetKey = tgt.key;
  a.path = findPath(Math.round(a.x), Math.round(a.y), tgt.spot.x, tgt.spot.y);
  a.walking = a.path.length > 0;
  a.walkSpeed = 2.6;
}
function syncActors() {
  const src = visibleSessions();
  const cap = clamp(parseInt(S.settings.maxVisibleCharacters, 10) || 16, 1, 30);
  const eligible = src.filter((s) => isInScene(s));
  eligible.sort((a, b) => (isBusy(b) ? 1 : 0) - (isBusy(a) ? 1 : 0) || (b.lastActivityAt || 0) - (a.lastActivityAt || 0));
  const shown = eligible.slice(0, cap);
  const shownIds = new Set(shown.map((s) => s.id));
  for (const id of [...S.actors.keys()]) if (!shownIds.has(id)) S.actors.delete(id);
  for (const s of shown) {
    let a = S.actors.get(s.id);
    const look = buildLook(s);
    const nm = displayName(s);
    if (!a) { a = createActor(s); S.actors.set(s.id, a); continue; }
    const deptChanged = a.dept !== look.dept;
    a.s = s; a.look = look; a.name = nm; a.dept = look.dept;
    if (deptChanged) a.slot = Math.max(0, [...S.actors.values()].filter((b) => b !== a && b.dept === a.dept).length);
    assignTarget(a, deptChanged);
  }
}
function updateActors(dt, now) {
  for (const a of S.actors.values()) {
    if (a.path.length) {
      const step = a.walkSpeed * dt;
      let remain = step;
      while (remain > 0 && a.path.length) {
        const [tx, ty] = a.path[0];
        const dx = tx - a.x, dy = ty - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= remain || dist < 1e-6) { a.x = tx; a.y = ty; remain -= dist; a.path.shift(); }
        else { a.x += (dx / dist) * remain; a.y += (dy / dist) * remain; remain = 0; }
      }
      a.walking = a.path.length > 0;
    }
    if (!isBusy(a.s) && !a.path.length && now > a.wanderAt) {
      const spots = SPOTS.lounge;
      const pick = (a.restIdx + 1 + Math.floor(Math.random() * (spots.length - 1))) % spots.length;
      if (pick !== a.slot % spots.length) {
        a.path = findPath(Math.round(a.x), Math.round(a.y), spots[pick].x, spots[pick].y);
        a.walkSpeed = 1.35;
        a.walking = a.path.length > 0;
      }
      a.wanderAt = now + 6000 + Math.random() * 9000;
    }
  }
}

// ---------------- drawing ----------------
function draw(now) {
  resize();
  const { W, H, dpr } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  // 背景（室外）
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#dfe8d4'); g.addColorStop(1, '#e9dcc4');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // 背景装饰圆点
  if (!S.settings.defaultLowPerformance) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    for (let i = 0; i < 28; i++) {
      const px = ((i * 397) % 1000) / 1000 * W, py = ((i * 211) % 700) / 700 * H;
      ctx.beginPath(); ctx.arc(px, py, 2 + (i % 3), 0, 7); ctx.fill();
    }
  }

  const z = S.cam.zoom;
  ctx.save();
  ctx.translate(W / 2 + S.cam.x, H * 0.5 + S.cam.y - 864 * z);
  ctx.scale(z, z);
  for (const room of ROOMS_ORDER) drawFloor(ctx, room, now);
  const drawables = [];
  for (const room of ROOMS_ORDER) for (const f of furnitureListFor(room)) drawables.push({ kind: 'f', depth: f.depth, f });
  drawables.sort((a, b) => a.depth - b.depth);
  for (const d of drawables) drawFurniture(ctx, d.f, now);
  ctx.restore();

  // 昼夜色调（真实时钟，纯装饰）
  const hour = new Date().getHours();
  const nightA = hour >= 21 || hour < 6 ? 0.18 : hour >= 18 ? 0.09 : 0;
  if (nightA) {
    ctx.fillStyle = `rgba(30, 36, 92, ${nightA})`;
    ctx.fillRect(0, 0, W, H);
  }

  // 角色（屏幕空间绘制，保证名字可读）
  const list = [...S.actors.values()].sort((a, b) => (a.x + a.y) - (b.x + b.y));
  S.hitAreas = [];
  const reduceMotion = !!S.settings.reduceMotion;
  const scale = clamp(0.6 + z * 0.34, 0.68, 1.08);
  for (const a of list) {
    const p = tileToScreen(a.x, a.y);
    a._sx = p.x; a._sy = p.y; a._scale = scale;
    const s = a.s;
    const status = s.pendingApprovals?.length ? 'waiting-approval' : s.status;
    const activity = status === 'waiting-approval' ? 'waiting-approval' : (s.activity || 'idle');
    drawCharacter(ctx, p.x, p.y, a.look, {
      t: now, walking: a.walking, activity, status, name: a.name, selected: S.selectedId === a.id,
      scale, lowPerf: !!S.settings.defaultLowPerformance, reduceMotion, demo: false,
      alpha: isBusy(s) || S.demo ? 1 : 0.88,
    });
    S.hitAreas.push({ id: a.id, x: p.x, y: p.y - 44 * scale, r: 40 * scale });
  }

  // 演示模式水印
  if (S.demo) {
    ctx.save();
    ctx.font = 'bold 13px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(217, 83, 79, 0.75)';
    ctx.textAlign = 'right';
    ctx.fillText('演示数据 · DEMO — 非真实 Agent 状态', W - 18, H - 66);
    ctx.restore();
  }
  // 详情头像
  const av = $('detailAvatar');
  if (av) drawDetailAvatar(av, now);
}
let ROOMS_ORDER = [];
import('./scene.js').then((m) => { ROOMS_ORDER = m.ROOMS; });

function drawDetailAvatar(cv, now) {
  const a = [...S.actors.values()].find((x) => x.id === S.selectedId);
  const s = findSession(S.selectedId);
  if (!s) return;
  const look = a ? a.look : buildLook(s);
  const c = cv.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, cv.width, cv.height);
  c.save();
  c.translate(cv.width / 2, cv.height - 14);
  c.scale(1.9, 1.9);
  const status = s.pendingApprovals?.length ? 'waiting-approval' : s.status;
  drawCharacter(c, 0, 0, look, { t: now, walking: false, activity: status === 'waiting-approval' ? 'waiting-approval' : (s.activity || 'idle'), status, name: '', selected: false, scale: 0.82, reduceMotion: !!S.settings.reduceMotion, demo: false });
  c.restore();
}

// ---------------- frame loop ----------------
let lastT = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const low = !!S.settings.defaultLowPerformance;
  if (low && now - S.lastDraw < 75) return; // 低性能模式约 13fps
  S.lastDraw = now;
  const dt = Math.min(0.06, (now - lastT) / 1000);
  lastT = now;
  updateActors(dt, now);
  draw(now);
}

// ---------------- API ----------------
async function api(path, method = 'GET', body) {
  const res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch { /* ignore */ }
  if (!res.ok) throw new Error(data?.error || `请求失败 (${res.status})`);
  return data;
}

function findSession(id) {
  return (S.demo ? S.demoSessions : S.sessions).find((s) => s.id === id) || null;
}

// ---------------- SSE ----------------
let es = null;
function connectSSE() {
  if (es) { try { es.close(); } catch { /* */ } }
  es = new EventSource('/api/events');
  es.addEventListener('snapshot', (e) => {
    const d = JSON.parse(e.data);
    if (!S.demo) { S.sessions = d.sessions || []; S.overview = { ...S.overview, ...(d.overview || {}) }; refreshAllUI(); }
  });
  es.addEventListener('session', (e) => {
    if (S.demo) return;
    const s = JSON.parse(e.data);
    const i = S.sessions.findIndex((x) => x.id === s.id);
    if (i >= 0) S.sessions[i] = s; else S.sessions.push(s);
    refreshAllUI();
  });
  es.addEventListener('appearance', (e) => {
    const d = JSON.parse(e.data);
    const s = S.sessions.find((x) => x.id === d.sessionId);
    if (s) s.appearance = { ...(s.appearance || {}), ...(d.appearance || {}) };
    refreshAllUI();
  });
  es.addEventListener('settings', (e) => { S.settings = { ...S.settings, ...JSON.parse(e.data) }; applySettings(); refreshAllUI(); });
  es.addEventListener('projects', (e) => { S.overview.projects = JSON.parse(e.data); renderProjectSelect(); refreshAllUI(); });
  es.addEventListener('task', (e) => {
    const t = JSON.parse(e.data);
    const tasks = S.overview.tasks || (S.overview.tasks = []);
    const i = tasks.findIndex((x) => x.id === t.id);
    if (i >= 0) tasks[i] = t; else tasks.push(t);
    if (t.status === 'completed') { toast(`任务完成：${truncate(t.prompt, 26)}`, 'good'); chime('good'); }
    else if (t.status === 'failed') { toast(`任务失败：${truncate(t.prompt, 26)}`, 'bad'); chime('bad'); }
    else if (t.status === 'cancelled') toast(`任务已取消：${truncate(t.prompt, 26)}`);
    renderTasks();
  });
  es.addEventListener('request', (e) => {
    const r = JSON.parse(e.data);
    const list = S.overview.pendingRequests || (S.overview.pendingRequests = []);
    if (!list.some((x) => x.id === r.id)) list.push(r);
    chime('warn');
    if (!S.demo) toast(r.kind === 'approval' ? '有新的授权请求等待老板处理' : '有员工向你提问');
    renderRequests();
    refreshAllUI();
  });
  es.addEventListener('request-done', (e) => {
    const d = JSON.parse(e.data);
    S.overview.pendingRequests = (S.overview.pendingRequests || []).filter((x) => x.id !== d.id);
    renderRequests();
  });
  es.addEventListener('runner', () => { /* runner exit notice：下一次快照自然刷新 */ });
  es.onerror = () => { /* EventSource 自动重连 */ };
}

// ---------------- data refresh ----------------
async function loadAll() {
  const [ov, ss] = await Promise.all([api('/api/overview'), api('/api/sessions')]);
  S.overview = { ...S.overview, ...ov };
  S.sessions = ss.sessions || [];
  const projs = (ov.projects || []).filter((p) => !p.archived);
  const saved = localStorage.getItem('studio.projectId');
  if (!S.projectId || !projs.some((p) => p.id === S.projectId)) {
    S.projectId = (projs.find((p) => p.id === saved)?.id) ?? projs[0]?.id ?? null;
  }
  S.settings = { ...S.settings, ...(ov.settings || {}) };
  applySettings();
  renderProjectSelect();
  refreshAllUI();
}
function refreshAllUI() {
  syncActors();
  renderStats();
  renderRoster();
  renderTasks();
  renderRequests();
  renderDetail(false);
}
function applySettings() {
  // 仅作用于界面表现
}
function setDemo(on) {
  if (on === S.demo) return;
  S.demo = on;
  S.actors.clear();
  S.selectedId = null;
  if (on) { S.demoSessions = makeDemoSessions(); }
  $('demoBanner').classList.toggle('hidden', !on);
  $('btnDemo').textContent = on ? '■ 退出演示' : '▶ 演示模式';
  $('btnNewTask').disabled = on;
  $('btnNewTask').title = on ? '演示模式下不能发布真实任务' : '通过 DSH SDK 真实启动一个 Agent 任务';
  const badge = $('modeBadge');
  badge.className = 'mode-badge ' + (on ? 'demo' : 'live');
  badge.textContent = on ? '演示数据 · DEMO' : '真实数据 · LIVE';
  $('projectSelect').disabled = on;
  renderProjectSelect();
  refreshAllUI();
  renderDetail(true);
}

// ---------------- UI render ----------------
function renderProjectSelect() {
  const sel = $('projectSelect');
  if (S.demo) { sel.innerHTML = `<option value="demo">🎬 演示项目 · 样品屋（演示数据）</option>`; return; }
  const projs = (S.overview.projects || []).filter((p) => !p.archived);
  sel.innerHTML = projs.map((p) => `<option value="${esc(p.id)}" ${p.id === S.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('') || `<option value="">（暂无项目）</option>`;
  sel.value = S.projectId ?? '';
}
function renderStats() {
  const src = visibleSessions();
  const active = src.filter(isBusy).length;
  const waiting = src.filter((s) => s.status === 'waiting-approval' || s.pendingApprovals?.length || s.pendingRequests?.length).length;
  const errors = src.filter((s) => s.status === 'error').length;
  const totalTok = src.reduce((n, s) => n + (s.tokens?.totalTokens || 0), 0);
  const running = src.filter((s) => s.status === 'running' || s.openTurn).length;
  $('stats').innerHTML = [
    `<div class="stat-chip busy" title="正在运行或等待授权的真实会话"><span class="dot"></span>活跃 <b>${active}</b></div>`,
    `<div class="stat-chip ok" title="当前项目下可见的会话数"><span class="dot"></span>会话 <b>${src.length}</b></div>`,
    waiting ? `<div class="stat-chip warn" title="等待老板授权或回答"><span class="dot"></span>待处理 <b>${waiting}</b></div>` : '',
    errors ? `<div class="stat-chip err" title="最近一次任务以错误结束"><span class="dot"></span>错误 <b>${errors}</b></div>` : '',
    `<div class="stat-chip" title="当前项目可见会话累计 Token（来自日志 usage）">🪙 <b>${fmtNum(totalTok)}</b> tok</div>`,
  ].join('');
  const d = new Date();
  $('clockLine').textContent = `${S.demo ? '演示预览' : '真实数据'} · ${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} · 正在工作 ${running}`;
}
function renderRoster() {
  const src = visibleSessions();
  const list = $('rosterList');
  $('rosterCount').textContent = String(src.length);
  if (!src.length) {
    list.innerHTML = `<div class="roster-empty">当前项目还没有可见的 Agent 会话。<br>点击右上角「＋ 发布任务」让 DSH 真正开始工作，或到其他窗口与 DSH 对话后回到这里观看员工入座。</div>`;
  } else {
    const sorted = [...src].sort((a, b) => (isBusy(b) ? 1 : 0) - (isBusy(a) ? 1 : 0) || (b.lastActivityAt || 0) - (a.lastActivityAt || 0));
    list.innerHTML = sorted.map((s) => {
      const look = buildLook(s);
      const name = displayName(s);
      const dept = DEPARTMENTS[look.dept] ?? DEPARTMENTS.hq;
      const inScene = S.actors.has(s.id);
      const st = s.pendingApprovals?.length ? 'waiting-approval' : s.status;
      const dotCls = ['running', 'waiting-approval', 'error', 'completed'].includes(st) ? st : '';
      const sub = inScene || S.demo ? `${dept.short} · ${ACTIVITY_LABEL[s.activity] || s.activity || '未知'}` : '离线 / 未入镜';
      return `<div class="roster-item ${S.selectedId === s.id ? 'selected' : ''} ${!inScene && !S.demo ? 'offline' : ''}" data-id="${esc(s.id)}" title="${esc(s.activityDetail || s.title || '')}">
        <div class="avatar" style="background:${esc(look.outfit)}">${esc((name || '?').slice(0, 1))}<span class="st ${dotCls}"></span></div>
        <div class="meta"><div class="nm">${esc(name)}${S.demo ? ' <span style="color:#c0504d;font-size:10px">演示</span>' : ''}</div><div class="ds">${esc(sub)}</div></div>
        <div class="toks">${fmtNum(s.tokens?.totalTokens || 0)}</div>
      </div>`;
    }).join('');
  }
  $('rosterHint').textContent = S.demo ? '演示角色为本地虚构，仅用于预览画面与交互' : `同屏入镜 ${S.actors.size} 人（上限 ${S.settings.maxVisibleCharacters}）· 点击员工查看详情`;
}

function taskStatusLabel(st) { return { running: '运行中', queued: '排队中', completed: '已完成', failed: '失败', cancelled: '已取消' }[st] || st; }
function renderTasks() {
  const tasks = S.demo ? [] : [...(S.overview.tasks || [])].sort((a, b) => b.createdAt - a.createdAt);
  $('taskCount').textContent = String(tasks.length);
  const el = $('taskList');
  if (!tasks.length) { el.innerHTML = S.demo ? `<div class="roster-empty">演示模式不展示真实任务队列；退出演示后可在此看到通过工作室发布的任务状态。</div>` : `<div class="roster-empty">还没有通过工作室发布的任务。员工名册里的会话来自真实 DSH 日志（只读观察）。</div>`; return; }
  el.innerHTML = tasks.slice(0, 30).map((t) => {
    const proj = (S.overview.projects || []).find((p) => p.id === t.projectId);
    return `<div class="task-item" data-task="${esc(t.id)}" data-session="${esc(t.sessionId || '')}">
      <div class="tt">${esc(t.prompt || '')}</div>
      <div class="tm"><span class="tag ${esc(t.status)}">${esc(taskStatusLabel(t.status))}</span>
        <span>${esc(proj?.name || '—')}</span><span>· ${esc(t.routeId || '')}</span><span>· ${ago(t.finishedAt || t.createdAt)}</span>
        <span style="margin-left:auto;display:flex;gap:4px">
          ${t.sessionId ? `<button class="btn small" data-open-session="${esc(t.sessionId)}">详情</button>` : ''}
          ${t.status === 'running' ? `<button class="btn small" disabled title="DSH SDK 协议未提供中断/暂停接口，无法从外部取消正在运行的会话">取消</button>` : ''}
        </span></div></div>`;
  }).join('');
}

function sessionName(sessionId) { const s = findSession(sessionId); return s ? displayName(s) : shortId(sessionId); }
function renderRequests() {
  const el = $('requests');
  if (S.demo) { el.innerHTML = ''; S.requestsSig = ''; return; }
  const list = S.overview.pendingRequests || [];
  const sig = JSON.stringify(list);
  if (sig === S.requestsSig) return;
  S.requestsSig = sig;
  if (!list.length) { el.innerHTML = ''; return; }
  el.innerHTML = list.map((r) => {
    if (r.kind === 'approval') {
      return `<div class="req-card" data-req="${esc(r.id)}">
        <div class="req-title">🔐 授权请求<span class="who">${esc(sessionName(r.sessionId))} · ${fmtClock(r.time)}</span></div>
        <div class="req-body">员工请求执行工具 <code>${esc(r.toolName || '未知工具')}</code>${r.reason ? `\n理由：${esc(r.reason)}` : ''}</div>
        <div class="req-actions">
          <button class="btn small" data-decide="${esc(r.id)}" data-outcome="cancelled">取消该调用</button>
          <button class="btn small danger" data-decide="${esc(r.id)}" data-outcome="rejected">拒绝</button>
          <button class="btn small primary" data-decide="${esc(r.id)}" data-outcome="allowed-once">允许一次</button>
        </div></div>`;
    }
    const qs = (r.questions || []).map((q) => {
      const opts = (q.options || []).map((o) => `<button class="req-opt" data-qopt="${esc(r.id)}" data-qid="${esc(q.id)}" data-label="${esc(o.label)}">
          <span><span class="ol">${esc(o.label)}</span>${o.description ? `<br><span class="od">${esc(o.description)}</span>` : ''}</span></button>`).join('');
      return `<div class="req-q"><div class="qh">${esc(q.header || '员工提问')}</div><div class="qd">${esc(q.question || '')}${q.detail ? '\n' + esc(q.detail) : ''}</div>${opts}
        <input class="req-custom" data-qcustom="${esc(r.id)}" data-qid="${esc(q.id)}" placeholder="或输入自定义回答…"></div>`;
    }).join('');
    return `<div class="req-card question" data-req="${esc(r.id)}">
      <div class="req-title">❓ 员工向你提问<span class="who">${esc(sessionName(r.sessionId))} · ${fmtClock(r.time)}</span></div>
      ${qs}
      <div class="req-actions"><button class="btn small" data-qcancel="${esc(r.id)}">取消提问</button><button class="btn small primary" data-qsubmit="${esc(r.id)}">提交回答</button></div></div>`;
  }).join('');
}

function detailSection(title, inner, cls = '') {
  return `<div class="sec"><h4>${title}</h4><div class="box ${cls}">${inner || '<span class="empty">暂无</span>'}</div></div>`;
}
function toolBrief(tc) {
  const args = tc.args && typeof tc.args === 'object' ? tc.args : null;
  const a = args ? (args.path || args.file_path || args.command || args.query || args.url || args.label || JSON.stringify(args)) : (tc.path || '');
  return `${tc.name}${a ? ' · ' + truncate(String(a).replace(/\s+/g, ' '), 80) : ''}`;
}
function renderDetail(force) {
  const panel = $('detailPanel');
  const body = $('detailBody');
  const s = S.selectedId ? findSession(S.selectedId) : null;
  if (!s) { panel.classList.add('hidden'); return; }
  panel.classList.remove('hidden');
  const ae = document.activeElement;
  if (!force && ae && body.contains(ae) && ae.matches('input, textarea, select')) return; // 正在编辑时不打断
  const look = buildLook(s);
  const dept = DEPARTMENTS[look.dept] ?? DEPARTMENTS.hq;
  const name = displayName(s);
  const st = s.pendingApprovals?.length ? 'waiting-approval' : (s.status || 'unknown');
  const activity = st === 'waiting-approval' ? 'waiting-approval' : (s.activity || 'idle');
  $('detailTitle').textContent = `${name} · 员工详情`;
  const children = s.children || [];
  const parentName = s.parentSessionId ? sessionName(s.parentSessionId) : '老板（你）';
  const tokens = s.tokens || {};
  const tools = [...(s.toolCalls || [])].slice(-10).reverse();
  const files = [...(s.files || [])].slice(-12).reverse();
  const dels = s.deliverables || [];
  const todos = s.todos || [];
  const approvals = s.approvals || [];
  const isDemoSession = !!s._demo;

  body.innerHTML = `
  <div class="d-hero">
    <canvas id="detailAvatar" width="172" height="216"></canvas>
    <div style="min-width:0">
      <div class="nm">${esc(name)}</div>
      <div class="role">${esc(dept.name)} · ${esc(ROLE_BY_DEPT[look.dept] || '')}</div>
      <div class="st-line"><span class="tag ${esc(st)}">${esc(STATUS_LABEL[st] || st)}</span><span class="tag planning">${esc(ACTIVITY_LABEL[activity] || activity || '未知')}</span>${isDemoSession ? '<span class="tag cancelled">演示数据</span>' : ''}</div>
    </div>
  </div>
  ${detailSection('🪪 基本信息', `<div class="kv">
      <div class="k">员工编号</div><div class="v mono">${esc(shortId(s.id))}</div>
      <div class="k">所属部门</div><div class="v">${esc(dept.name)}</div>
      <div class="k">模型</div><div class="v">${esc(s.model?.model || '未知')}<span class="muted">（${esc(s.model?.provider || 'provider 未知')}）</span></div>
      <div class="k">推理等级</div><div class="v">${esc(s.model?.reasoningEffort || '未知 / 不可用')}</div>
      <div class="k">当前状态</div><div class="v">${esc(STATUS_LABEL[st] || st)}${s.activityDetail ? ' · ' + esc(s.activityDetail) : ''}</div>
      <div class="k">当前任务</div><div class="v">${esc(s.currentTask || '—')}</div>
      <div class="k">会话标题</div><div class="v">${esc(s.title || '（未命名）')}</div>
      <div class="k">上级 Agent</div><div class="v">${esc(parentName)}</div>
      <div class="k">下级 Agent</div><div class="v">${children.length ? children.map((c) => esc(toolBrief ? (typeof c === 'string' ? shortId(c) : (c.id ? shortId(c.id) : JSON.stringify(c))) : c)).join('、') : '无'}</div>
      <div class="k">会话开始</div><div class="v">${fmtDateTime(s.createdAt)}</div>
      <div class="k">最近活动</div><div class="v">${fmtClock(s.lastActivityAt)}（${ago(s.lastActivityAt)}）</div>
      <div class="k">回合 / 步骤</div><div class="v">${s.turnCount ?? 0} 回合 · ${s.stepCount ?? 0} 步</div>
      <div class="k">最近模型输出</div><div class="v">${s.lastAssistantText ? esc(truncate(s.lastAssistantText, 600)) : '—'}<br><span class="muted" style="font-size:10.5px">仅公开回复文本，不展示私有推理</span></div>
    </div>`)}
  ${detailSection('🪙 可获取的资源消耗', `<div class="kv">
      <div class="k">总 Token</div><div class="v"><b>${fmtNum(tokens.totalTokens || 0)}</b></div>
      <div class="k">输入 / 输出</div><div class="v">${fmtNum(tokens.inputTokens || 0)} / ${fmtNum(tokens.outputTokens || 0)}</div>
      <div class="k">缓存读取</div><div class="v">${fmtNum(tokens.cacheReadTokens || 0)}</div>
      <div class="k">数据来源</div><div class="v">${isDemoSession ? '演示数据（本地虚构）' : 'DSH 会话日志 usage 字段'}</div>
    </div>`)}
  ${detailSection('🛠 最近工具调用', tools.length ? tools.map((tc) => {
    const icon = tc.status === 'error' ? '🔴' : tc.status === 'running' ? '⏳' : '🟢';
    return `<div class="item">${icon} <b>${esc(toolBrief(tc))}</b> <span class="when">${fmtClock(tc.time)}</span>${tc.result ? `<br><span class="muted">↳ ${esc(truncate(tc.result, 160))}</span>` : ''}</div>`;
  }).join('') : '')}
  ${detailSection('📝 最近修改的文件', files.length ? `<div class="chips">${files.map((f) => `<span class="chip file" title="${esc(f.tool)} · ${fmtDateTime(f.time)}">${esc(truncate(f.path, 46))}</span>`).join('')}</div>` : '')}
  ${detailSection('🌿 Git Diff / 测试结果', `<div class="item">Git Diff：<span class="muted">本版本未接入 Git diff 接口（仅列出工具调用观测到的修改文件清单）</span></div><div class="item">测试结果：<span class="muted">${s.lastTestResult ? esc(s.lastTestResult) : '未知 / 未从工具输出中结构化提取'}</span></div>`)}
  ${detailSection('🐞 错误信息', s.lastError ? `<div class="item"><b>${esc(s.lastError.code || 'ERROR')}</b> · ${fmtClock(s.lastError.time)}<br>${esc(s.lastError.message)}</div>` : '', s.lastError ? 'err-box' : '')}
  ${detailSection('📦 工作成果', dels.length ? dels.map((d) => `<div class="item">${esc(typeof d === 'string' ? d : (d.path || d.title || d.name || JSON.stringify(d)))}</div>`).join('') : '')}
  ${detailSection('✅ 待办清单（真实 todo_write）', todos.length ? todos.map((t) => `<div class="todo-line ${esc(t.status)}">${t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '◐' : '☐'} ${esc(t.content)}</div>`).join('') : '')}
  ${detailSection('🔐 审批记录', approvals.length ? approvals.slice(-8).reverse().map((a) => `<div class="item">${esc(a.outcome || '等待中')} · <code>${esc(a.toolName || '')}</code> <span class="when">${fmtClock(a.time)}</span><br><span class="muted">${esc(truncate(a.reason || '', 120))}</span></div>`).join('') : '')}

  <div class="sec"><h4>🎨 外观与岗位自定义（仅本地工作室展示）</h4>
    <form class="editor" id="apprForm">
      <label class="full">员工名称<input type="text" name="name" maxlength="20" value="${esc((s.appearance || {}).name || '')}" placeholder="${esc(name)}"></label>
      <label>所属部门<select name="department">${Object.values(DEPARTMENTS).filter((d) => d.id !== 'boss').map((d) => `<option value="${esc(d.id)}" ${d.id === look.dept ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
      <label>服装类型<select name="outfitType">${OUTFIT_TYPES.map(([v, l]) => `<option value="${v}" ${v === look.outfitType ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>发型<select name="hairStyle">${HAIR_STYLES.map((l, i) => `<option value="${i}" ${i === look.hairStyle ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>配饰<select name="accessory">${ACCESSORIES.map(([v, l]) => `<option value="${v}" ${v === look.accessory ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>服装配色<input type="color" name="outfit" value="${esc(toHex(look.outfit))}"></label>
      <label>发色<input type="color" name="hair" value="${esc(toHex(look.hair))}"></label>
      <label>肤色<input type="color" name="skin" value="${esc(toHex(look.skin))}"></label>
      <label>部门点缀色<input type="color" name="color" value="${esc(toHex(look.color))}"></label>
      <div class="row"><button type="button" class="btn small" id="apprReset">恢复默认外观</button><button type="submit" class="btn small primary" ${isDemoSession ? 'disabled title="演示模式不保存"' : ''}>保存外观</button></div>
    </form>
  </div>

  <div class="sec"><h4>💬 给这位员工继续下指令（真实恢复会话）</h4>
    <form class="prompt-box" id="continueForm">
      <textarea name="text" placeholder="${isDemoSession ? '演示模式下不可用' : '追加一条指令，将通过 DSH SDK 恢复该会话继续执行（会真实消耗 Token）'}" ${isDemoSession ? 'disabled' : ''}></textarea>
      <div class="row">
        <select name="routeId" style="height:28px;border-radius:9px;border:1px solid var(--line);background:#fff;font-size:11.5px" ${isDemoSession ? 'disabled' : ''}>${(S.overview.routes || []).map((r) => `<option value="${esc(r.id)}" ${r.id === S.overview.activeRouteId ? 'selected' : ''}>${esc(r.id)} · ${esc(r.model)}</option>`).join('')}</select>
        <button type="button" class="btn small" disabled title="DSH SDK 协议未提供中断/暂停接口">⏸ 暂停 / 取消（不支持）</button>
        <button type="submit" class="btn small primary" ${isDemoSession ? 'disabled' : ''}>发送指令</button>
      </div>
    </form>
  </div>`;

  // 事件绑定
  const apprForm = body.querySelector('#apprForm');
  if (apprForm) {
    apprForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(apprForm);
      const appearance = {
        name: String(fd.get('name') || '').trim(), department: fd.get('department'), outfitType: fd.get('outfitType'),
        hairStyle: Number(fd.get('hairStyle')), accessory: fd.get('accessory'), outfit: fd.get('outfit'), hair: fd.get('hair'), skin: fd.get('skin'), color: fd.get('color'),
      };
      try {
        await api('/api/appearance', 'POST', { sessionId: s.id, appearance });
        const cur = S.sessions.find((x) => x.id === s.id);
        if (cur) cur.appearance = { ...(cur.appearance || {}), ...appearance, name: appearance.name || null };
        toast('外观已保存', 'good'); refreshAllUI(); renderDetail(true);
      } catch (e) { toast(e.message, 'bad'); }
    });
    const reset = apprForm.querySelector('#apprReset');
    reset?.addEventListener('click', async () => {
      try {
        await api('/api/appearance', 'POST', { sessionId: s.id, appearance: { name: '', department: '', outfitType: '', accessory: '', outfit: '', hair: '', skin: '', color: '', hairStyle: '' } });
        const cur = S.sessions.find((x) => x.id === s.id);
        if (cur) cur.appearance = {};
        toast('已恢复默认外观'); refreshAllUI(); renderDetail(true);
      } catch (e) { toast(e.message, 'bad'); }
    });
  }
  const cf = body.querySelector('#continueForm');
  cf?.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = new FormData(cf);
    const text = String(fd.get('text') || '').trim();
    if (!text) { toast('请输入指令内容', 'bad'); return; }
    try {
      await api(`/api/sessions/${encodeURIComponent(s.id)}/prompt`, 'POST', { text, routeId: fd.get('routeId') || undefined });
      toast('指令已发送，员工将继续工作', 'good'); cf.reset();
    } catch (e) { toast(e.message, 'bad'); }
  });
}
function toHex(c) {
  if (typeof c !== 'string') return '#888888';
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return c;
  if (/^#[0-9a-fA-F]{3}$/.test(c)) return '#' + c.slice(1).split('').map((x) => x + x).join('');
  return '#888888';
}

// ---------------- toasts / chime ----------------
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = msg;
  $('toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 320); }, 3600);
}
let audioCtx = null;
function chime(kind) {
  if (S.settings.muted || S.demo) return;
  try {
    audioCtx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine';
    const f = kind === 'good' ? 880 : kind === 'bad' ? 220 : 520;
    o.frequency.value = f;
    g.gain.value = 0.05;
    o.connect(g); g.connect(audioCtx.destination);
    const t = audioCtx.currentTime;
    o.start(t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25); o.stop(t + 0.28);
    if (kind === 'good') { const o2 = audioCtx.createOscillator(), g2 = audioCtx.createGain(); o2.type = 'sine'; o2.frequency.value = 1320; g2.gain.value = 0.04; o2.connect(g2); g2.connect(audioCtx.destination); o2.start(t + 0.12); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.4); o2.stop(t + 0.42); }
  } catch { /* 音频不可用不影响功能 */ }
}

// ---------------- modals ----------------
function openModal(html, wide = false) {
  const root = $('modalRoot');
  root.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  root.classList.remove('hidden');
  root.onclick = (e) => { if (e.target === root) closeModal(); };
  root.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeModal));
}
function closeModal() { const root = $('modalRoot'); root.classList.add('hidden'); root.innerHTML = ''; }

function openTaskModal() {
  if (S.demo) { toast('演示模式下不能发布真实任务，请先退出演示模式'); return; }
  const projs = (S.overview.projects || []).filter((p) => !p.archived);
  const routes = S.overview.routes || [];
  const runnerOk = S.overview.runner?.available;
  openModal(`
    <button class="icon-btn m-close" data-close>✕</button>
    <h2>＋ 发布任务</h2>
    <div class="m-sub">老板下达的指令会通过 DSH 官方 SDK 协议启动一个<b>真实</b> Agent 会话，由真实模型执行并消耗 Token。员工的入座、工具动作、等待授权、完成/失败都来自该会话的真实事件。</div>
    ${runnerOk ? '' : `<div class="notice bad">未找到可用的 DSH 运行器：${esc(S.overview.runner?.error || 'DSH_BIN 不可用')}</div>`}
    <div class="field"><span>交给哪个项目执行</span><select id="tmProject">${projs.map((p) => `<option value="${esc(p.id)}" ${p.id === S.projectId ? 'selected' : ''}>${esc(p.name)} — ${esc(p.cwd)}</option>`).join('')}</select>
      <div class="hint">Agent 的工作目录 = 项目目录；它会在该目录里读写文件、运行命令。</div></div>
    <div class="field"><span>模型档位</span><select id="tmRoute">${routes.map((r) => `<option value="${esc(r.id)}" ${r.id === S.overview.activeRouteId ? 'selected' : ''}>${esc(r.label)} — ${esc(r.provider)}/${esc(r.model)} · 推理 ${esc(r.reasoningEffort || '默认')}</option>`).join('')}</select>
      <div class="hint">档位来自 config/studio.json 的 modelPolicy；子 Agent 也只能使用允许列表里的真实模型。</div></div>
    <div class="field"><span>任务内容</span><textarea id="tmPrompt" maxlength="20000" placeholder="例如：阅读项目 README，列出 3 条可以立即改进的地方并直接修改其中 1 条，最后运行测试验证。"></textarea>
      <div class="hint">提交后请留在工作室观察：员工会在对应部门入座，右上角可能出现需要你处理的授权请求。任务开始后 SDK 当前不支持从外部中断，请谨慎发布。</div></div>
    <div class="m-row"><button class="btn" data-close>取消</button><button class="btn primary" id="tmGo" ${runnerOk ? '' : 'disabled'}>发布并启动</button></div>
  `);
  const go = $('tmGo'); if (!go) return;
  go.addEventListener('click', async () => {
    const prompt = $('tmPrompt').value.trim();
    if (!prompt) { toast('请填写任务内容', 'bad'); return; }
    go.disabled = true; go.textContent = '正在启动…';
    try {
      const d = await api('/api/tasks', 'POST', { projectId: $('tmProject').value, routeId: $('tmRoute').value, prompt });
      closeModal();
      toast(`已派发任务 ${d.task?.id || ''}，员工正在入座`, 'good');
      S.selectedId = d.sessionId; renderRoster(); renderDetail(true);
      const tasks = S.overview.tasks || (S.overview.tasks = []);
      const ti = tasks.findIndex((x) => x.id === d.task.id);
      if (ti >= 0) tasks[ti] = d.task; else tasks.push(d.task);
      renderTasks();
    } catch (e) { toast(e.message, 'bad'); go.disabled = false; go.textContent = '发布并启动'; }
  });
}

function openProjectsModal() {
  if (S.demo) { toast('演示模式使用内置演示项目；请先退出演示模式管理真实项目'); return; }
  const all = S.overview.projects || [];
  const rows = all.map((p) => {
    const cnt = S.sessions.filter((s) => s.projectId === p.id).length;
    return `<div class="list-row"><div class="grow"><div class="nm">${esc(p.name)} ${p.archived ? '<span class="tag cancelled">已归档</span>' : ''}</div><div class="sb" title="${esc(p.cwd)}">${esc(p.cwd)} · ${cnt} 个会话</div></div>
      <button class="btn small" data-proj-arch="${esc(p.id)}" data-to="${p.archived ? '0' : '1'}">${p.archived ? '恢复' : '归档'}</button></div>`;
  }).join('');
  openModal(`
    <button class="icon-btn m-close" data-close>✕</button>
    <h2>🗂 项目管理</h2>
    <div class="m-sub">登记本机上的开发项目后，DSH 在这些目录里的会话（含子 Agent）会自动投影为对应项目下的虚拟员工。每个会话按它的工作目录归属到最长前缀匹配的项目；不属于任何已登记项目的会话不会被展示。</div>
    ${rows || '<div class="notice">还没有项目。</div>'}
    <div class="notice">归档后，该项目会话将从工作室画面隐藏，但不会删除任何 DSH 会话日志或项目文件。</div>
    <h2 style="font-size:14px;margin-top:14px">＋ 登记新项目</h2>
    <div class="field"><span>项目名称</span><input type="text" id="pmName" maxlength="40" placeholder="例如：我的博客"></div>
    <div class="field"><span>本机工作目录（绝对路径）</span><input type="text" id="pmCwd" placeholder="例如：D:\\Work\\my-blog"><div class="hint">目录必须已存在。Studio 只读取该目录下 DSH 会话的日志投影，不读取源码内容。</div></div>
    <div class="m-row"><button class="btn primary" id="pmAdd">添加项目</button></div>
  `, true);
  $('modalRoot').querySelectorAll('[data-proj-arch]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const d = await api(`/api/projects/${encodeURIComponent(b.dataset.projArch)}`, 'PATCH', { archived: b.dataset.to === '1' });
      toast(d.project?.archived ? '项目已归档（会话日志保留）' : '项目已恢复');
      await loadAll(); openProjectsModal();
    } catch (e) { toast(e.message, 'bad'); }
  }));
  $('pmAdd')?.addEventListener('click', async () => {
    const name = $('pmName').value.trim(), cwd = $('pmCwd').value.trim();
    if (!name || !cwd) { toast('请填写项目名称与工作目录', 'bad'); return; }
    try { await api('/api/projects', 'POST', { name, cwd }); toast('项目已登记', 'good'); await loadAll(); openProjectsModal(); }
    catch (e) { toast(e.message, 'bad'); }
  });
}

function openPolicyModal() {
  const o = S.overview;
  const routes = S.demo ? [] : (o.routes || []);
  openModal(`
    <button class="icon-btn m-close" data-close>✕</button>
    <h2>🧭 多模型分工策略</h2>
    <div class="m-sub">按任务性质选择档位：高能力档做总体规划/架构/审查，均衡档做常规开发，快速低成本档做检索/文档/基础测试。模型名、推理等级、并发限制全部来自配置文件，不写死；选中的档位会写入真实的 SDK 运行器覆盖配置，工作室显示的模型即实际请求的模型。</div>
    ${S.demo ? '<div class="notice warn">演示模式下仅展示静态说明，不可切换真实档位。</div>' : routes.map((r) => `<div class="route-card ${r.id === o.activeRouteId ? 'active' : ''}" data-route="${esc(r.id)}">
        <div class="rt">${r.id === o.activeRouteId ? '✅ ' : ''}${esc(r.label)} <span class="pill">${esc(r.id)}</span></div>
        <div class="rm">${esc(r.provider)} / ${esc(r.model)} · 推理等级 ${esc(r.reasoningEffort || '默认')} · 适用：${esc((r.tiers || []).join(', ') || '—')}</div>
        <div class="tiers">${(r.tiers || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      </div>`).join('')}
    ${!S.demo ? `<div class="notice">当前工作室并发上限：<b>${esc(o.maxConcurrentTasks ?? '未知')}</b> 路 SDK 运行器（由 config/studio.json 的 <b>runner.maxConcurrentTasks</b> 控制，修改后重启 Studio 生效）；达到上限时发布会给出明确提示，不会排队假装启动。</div>` : ''}
    <div class="notice warn">能力边界（如实说明）：DSH SDK 协议当前<b>不支持</b>从外部中断/暂停正在运行的任务；失败后自动重试并升级模型档位在 v1 中未实现，需要老板手动重新发布并选择更高档位。子 Agent 的模型由会话内的子代理工具配置与允许列表决定，不完全由本页面控制。</div>
  `, true);
  $('modalRoot').querySelectorAll('[data-route]').forEach((el) => el.addEventListener('click', async () => {
    try { await api('/api/policy/active', 'POST', { routeId: el.dataset.route }); S.overview.activeRouteId = el.dataset.route; toast('当前默认档位已切换', 'good'); openPolicyModal(); }
    catch (e) { toast(e.message, 'bad'); }
  }));
}

function openSettingsModal() {
  const st = S.settings;
  openModal(`
    <button class="icon-btn m-close" data-close>✕</button>
    <h2>⚙️ 工作室设置</h2>
    <div class="m-sub">这些设置只保存在本机 Studio 的 data/studio-state.json，不会修改 DSH 全局配置或任何项目文件。所有装饰动画均在本地运行，不消耗任何模型 Token。</div>
    <label class="switch-row"><input type="checkbox" id="stMuted" ${st.muted ? 'checked' : ''}> 静音（任务完成/审批提醒音效）</label>
    <label class="switch-row"><input type="checkbox" id="stLow" ${st.defaultLowPerformance ? 'checked' : ''}> 低性能模式（降帧率到约 13fps、减少背景装饰）</label>
    <label class="switch-row"><input type="checkbox" id="stReduce" ${st.reduceMotion ? 'checked' : ''}> 减弱动画（角色不走路摇摆/不随机走动，状态仍实时更新）</label>
    <div class="field" style="margin-top:8px"><span>同屏角色上限：<b id="stCapVal">${esc(st.maxVisibleCharacters ?? 16)}</b></span><input type="range" id="stCap" min="1" max="30" value="${esc(st.maxVisibleCharacters ?? 16)}"><div class="hint">超出上限的会话仍在员工名册中并可查看详情，只是不渲染到场景里。</div></div>
    <div class="notice">隐私：服务只监听 127.0.0.1；会话日志只在本机读取与脱敏投影；凭据只注入子进程环境变量，不会发送到浏览器，也不会写入 data 目录。</div>
    <div class="m-row"><button class="btn primary" id="stSave">保存设置</button></div>
  `);
  const cap = $('stCap'); cap?.addEventListener('input', () => { $('stCapVal').textContent = cap.value; });
  $('stSave')?.addEventListener('click', async () => {
    try {
      const body = { muted: $('stMuted').checked, defaultLowPerformance: $('stLow').checked, reduceMotion: $('stReduce').checked, maxVisibleCharacters: Number($('stCap').value) };
      const d = await api('/api/settings', 'POST', body);
      S.settings = { ...S.settings, ...(d.settings || body) };
      toast('设置已保存', 'good'); closeModal(); refreshAllUI();
    } catch (e) { toast(e.message, 'bad'); }
  });
}

// ---------------- interactions ----------------
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  drag = { x: e.clientX, y: e.clientY, camX: S.cam.x, camY: S.cam.y, moved: false, id: e.pointerId };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* */ }
});
let drag = null;
canvas.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  if (!drag.moved && Math.abs(dx) + Math.abs(dy) > 5) { drag.moved = true; canvas.classList.add('dragging'); }
  if (drag.moved) { S.cam.x = drag.camX + dx; S.cam.y = drag.camY + dy; }
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const moved = drag.moved; drag = null; canvas.classList.remove('dragging');
  if (moved) return;
  const rect = canvas.getBoundingClientRect();
  const x = e.clientX - rect.left, y = e.clientY - rect.top;
  let best = null, bd = Infinity;
  for (const h of S.hitAreas) { const d = Math.hypot(x - h.x, y - h.y); if (d < h.r && d < bd) { bd = d; best = h; } }
  if (best) selectSession(best.id); else if (S.selectedId) { S.selectedId = null; renderRoster(); renderDetail(true); }
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', () => { drag = null; canvas.classList.remove('dragging'); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12); }, { passive: false });

function selectSession(id) { S.selectedId = id; renderRoster(); renderDetail(true); }

$('rosterList').addEventListener('click', (e) => { const it = e.target.closest('.roster-item'); if (it?.dataset.id) selectSession(it.dataset.id); });
$('taskList').addEventListener('click', (e) => {
  const open = e.target.closest('[data-open-session]');
  if (open) { selectSession(open.dataset.openSession); return; }
  const item = e.target.closest('.task-item'); if (item?.dataset.session) selectSession(item.dataset.session);
});
$('detailClose').addEventListener('click', () => { S.selectedId = null; renderRoster(); renderDetail(true); });
$('projectSelect').addEventListener('change', (e) => {
  if (S.demo) return;
  S.projectId = e.target.value || null; localStorage.setItem('studio.projectId', S.projectId || '');
  S.selectedId = null; S.actors.clear(); refreshAllUI(); renderDetail(true);
});
$('btnNewTask').addEventListener('click', openTaskModal);
$('btnProjects').addEventListener('click', openProjectsModal);
$('btnPolicy').addEventListener('click', openPolicyModal);
$('btnSettings').addEventListener('click', openSettingsModal);
$('btnDemo').addEventListener('click', () => setDemo(!S.demo));
$('btnZoomIn').addEventListener('click', () => zoomAt(view.W / 2, view.H / 2, 1.2));
$('btnZoomOut').addEventListener('click', () => zoomAt(view.W / 2, view.H / 2, 1 / 1.2));
$('btnFit').addEventListener('click', () => { fitCamera(); });
$('btnCenter').addEventListener('click', () => { S.cam.x = 0; S.cam.y = 20; });
$('btnFocus').addEventListener('click', () => {
  const list = [...S.actors.values()].sort((a, b) => (isBusy(b.s) ? 1 : 0) - (isBusy(a.s) ? 1 : 0));
  const a = list[0]; if (!a) return;
  S.cam.zoom = clamp(0.95, 0.28, 2.0);
  const w = iso(a.x, a.y);
  S.cam.x = -w.x * S.cam.zoom; S.cam.y = -(w.y - 864) * S.cam.zoom + 20;
  selectSession(a.id);
});

// requests interactions
$('requests').addEventListener('click', async (e) => {
  const decide = e.target.closest('[data-decide]');
  if (decide) {
    try { await api(`/api/requests/${encodeURIComponent(decide.dataset.decide)}/decide`, 'POST', { outcome: decide.dataset.outcome }); toast(decide.dataset.outcome === 'allowed-once' ? '已允许一次' : decide.dataset.outcome === 'rejected' ? '已拒绝' : '已取消该调用'); }
    catch (err) { toast(err.message, 'bad'); }
    return;
  }
  const qopt = e.target.closest('[data-qopt]');
  if (qopt) {
    const card = qopt.closest('.req-card');
    // 同一问题内单选：清除兄弟高亮后再选中
    card.querySelectorAll(`[data-qopt][data-qid="${CSS.escape(qopt.dataset.qid)}"]`).forEach((b) => b.classList.remove('chosen'));
    qopt.classList.add('chosen');
    return;
  }
  const qsubmit = e.target.closest('[data-qsubmit]');
  if (qsubmit) {
    const card = qsubmit.closest('.req-card');
    const reqId = qsubmit.dataset.qsubmit;
    const req = (S.overview.pendingRequests || []).find((x) => x.id === reqId);
    if (!req) return;
    const answers = [];
    for (const q of req.questions || []) {
      const chosen = card.querySelector(`[data-qopt][data-qid="${CSS.escape(String(q.id))}"].chosen`);
      const customEl = card.querySelector(`[data-qcustom][data-qid="${CSS.escape(String(q.id))}"]`);
      const selected = [];
      if (chosen) selected.push(chosen.dataset.label);
      // 多选时也收集其它 chosen
      card.querySelectorAll(`[data-qopt][data-qid="${CSS.escape(String(q.id))}"].chosen`).forEach((b) => { if (!selected.includes(b.dataset.label)) selected.push(b.dataset.label); });
      const custom = customEl?.value.trim();
      if (!selected.length && !custom) { toast('请先回答每一个问题', 'bad'); return; }
      answers.push({ id: String(q.id), selected, ...(custom ? { custom } : {}) });
    }
    try { await api(`/api/requests/${encodeURIComponent(reqId)}/decide`, 'POST', { answers }); toast('回答已提交', 'good'); }
    catch (err) { toast(err.message, 'bad'); }
    return;
  }
  const qcancel = e.target.closest('[data-qcancel]');
  if (qcancel) {
    try { await api(`/api/requests/${encodeURIComponent(qcancel.dataset.qcancel)}/decide`, 'POST', { cancelled: true }); toast('已取消提问'); }
    catch (err) { toast(err.message, 'bad'); }
  }
});
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (!$('modalRoot').classList.contains('hidden')) closeModal(); else if (S.selectedId) { S.selectedId = null; renderRoster(); renderDetail(true); } }
});
window.addEventListener('resize', () => { resize(); });

// ---------------- timers & boot ----------------
setInterval(() => {
  if (S.demo) {
    tickDemo(S.demoSessions, Date.now());
    syncActors(); renderStats(); renderRoster();
    if (S.selectedId) renderDetail(false);
  } else {
    renderStats();
    if (S.selectedId) {
      const ae = document.activeElement;
      if (!(ae && $('detailBody').contains(ae) && ae.matches('input, textarea, select'))) renderDetail(false);
    }
  }
}, 3000);
setInterval(() => { renderStats(); }, 1000);

requestAnimationFrame(frame);

(async function boot() {
  resize();
  try { await loadAll(); } catch (e) { toast('无法连接本地 Studio 服务：' + e.message + '（请确认已启动 server）', 'bad'); }
  connectSSE();
})();
