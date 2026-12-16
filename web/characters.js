// Q版员工形象、角色装扮、部门推断与寻路。
// 所有角色外观由本地程序生成；工作状态来自真实会话投影，不含伪造。
import { DEPARTMENTS, ROOMS } from './scene.js';

export const HAIR_COLORS = ['#4a3326', '#2e2620', '#6b4a2f', '#c98a4b', '#8a6fb0', '#3f6a8a', '#b85c5c', '#4f8f6a', '#d9b45a', '#7a5c9a', '#d98aa0', '#5a5a6a'];
export const OUTFIT_COLORS = ['#6f8fd0', '#7dbf9a', '#d08a4e', '#c96f7a', '#8a7fc0', '#5fa8b0', '#c9a04a', '#7a9a4f'];
export const SKIN_TONES = ['#f7d9bd', '#f2cda8', '#e8bd94', '#d9a87c'];

/** 由会话真实字段推断所属部门（用于选择工位与行为场所）。 */
export function inferDepartment(session) {
  const app = session.appearance ?? {};
  if (app.department && DEPARTMENTS[app.department]) return app.department;
  const text = [
    session.descriptor?.label, session.descriptor?.name, session.descriptor?.agentPreset,
    session.title, session.currentTask, session.agentPreset,
  ].filter(Boolean).join(' ').toLowerCase();
  if (/architect|架构|方案|设计文档/.test(text) && /架构/.test(text)) return 'architect';
  if (/review|审查|安全|audit|复核/.test(text)) return 'review';
  if (/test|qa|测试|回归/.test(text)) return 'qa';
  if (/design|ui|ux|设计|视觉|画/.test(text)) return 'design';
  if (/research|search|调研|研究|情报|调查/.test(text)) return 'research';
  if (/doc|文档|知识|说明/.test(text)) return 'docs';
  if (/ops|deploy|运维|部署|构建/.test(text)) return 'ops';
  if (/manager|plan|pm|总指挥|协调|规划|经理/.test(text)) return 'hq';
  if (session.delegationDepth > 0 || session.parentSessionId) return 'dev';
  if (/dev|code|开发|实现|修复/.test(text)) return 'dev';
  return session.parentSessionId ? 'dev' : 'hq';
}

const HATS = ['none', 'cap', 'beret', 'glasses', 'headphones', 'crown'];
export function hairStyleFor(seed) {
  return (seed * 7) % 6;
}
export function accessoryFor(dept) {
  switch (dept) {
    case 'hq': return 'tie';
    case 'architect': return 'glasses';
    case 'dev': return 'headphones';
    case 'research': return 'book';
    case 'qa': return 'magnifier';
    case 'review': return 'clipboard';
    case 'design': return 'brush';
    case 'ops': return 'wrench';
    case 'docs': return 'book';
    default: return 'none';
  }
}

export function hashString(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** 为会话生成稳定的默认外观（可被用户覆盖）。 */
export function defaultLook(session) {
  const seed = hashString(session.id ?? 'x');
  const dept = inferDepartment(session);
  const d = DEPARTMENTS[dept];
  return {
    seed,
    hair: HAIR_COLORS[seed % HAIR_COLORS.length],
    hairStyle: seed % 6,
    skin: SKIN_TONES[seed % 4],
    outfit: OUTFIT_COLORS[(seed >> 3) % OUTFIT_COLORS.length],
    outfitType: dept === 'hq' ? 'suit' : dept === 'dev' ? 'hoodie' : dept === 'design' ? 'apron' : 'casual',
    accessory: accessoryFor(dept),
    dept,
    color: d.accent,
  };
}

// ---------- 绘制 ----------
export function drawCharacter(ctx, sx, sy, look, opts = {}) {
  const { t = 0, walking = false, activity = 'idle', demo = false, alpha = 1, name = '', selected = false, lowPerf = false, reduceMotion = false } = opts;
  const bob = reduceMotion ? 0 : (walking ? Math.abs(Math.sin(t / 110)) * 3 : Math.sin(t / 520) * 1.2);
  const scale = opts.scale ?? 1;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.scale(scale, scale);
  ctx.globalAlpha = alpha;
  ctx.translate(0, -bob);

  // 影子
  ctx.fillStyle = 'rgba(40,30,20,0.18)';
  ctx.beginPath(); ctx.ellipse(0, 2, 17, 8, 0, 0, Math.PI * 2); ctx.fill();

  // 选中圈
  if (selected) {
    ctx.strokeStyle = '#f2b93c'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.ellipse(0, 2, 23, 11, 0, 0, Math.PI * 2); ctx.stroke();
  }

  // 腿
  const legSwing = walking && !reduceMotion ? Math.sin(t / 90) * 4 : 0;
  ctx.fillStyle = '#3a3340';
  ctx.beginPath(); ctx.roundRect(-10 + legSwing, -12, 8, 14, 3); ctx.fill();
  ctx.beginPath(); ctx.roundRect(2 - legSwing, -12, 8, 14, 3); ctx.fill();
  // 鞋
  ctx.fillStyle = '#4a3a30';
  ctx.beginPath(); ctx.roundRect(-11 + legSwing, -2, 10, 5, 2.5); ctx.fill();
  ctx.beginPath(); ctx.roundRect(1 - legSwing, -2, 10, 5, 2.5); ctx.fill();

  // 身体（Q版圆润轮廓）
  ctx.fillStyle = look.outfit;
  ctx.beginPath(); ctx.moveTo(-15, -14); ctx.quadraticCurveTo(-17, -38, 0, -40); ctx.quadraticCurveTo(17, -38, 15, -14); ctx.quadraticCurveTo(0, -9, -15, -14); ctx.closePath(); ctx.fill();
  // 衣服细节
  if (look.outfitType === 'suit') {
    ctx.fillStyle = '#f4f0e6'; ctx.beginPath(); ctx.moveTo(-5, -40); ctx.lineTo(0, -28); ctx.lineTo(5, -40); ctx.closePath(); ctx.fill();
    ctx.fillStyle = look.color; ctx.fillRect(-2, -36, 4, 14);
    ctx.fillStyle = '#3b3340'; ctx.beginPath(); ctx.moveTo(0, -40); ctx.lineTo(-6, -38); ctx.lineTo(0, -33); ctx.lineTo(6, -38); ctx.closePath(); ctx.fill();
  } else if (look.outfitType === 'hoodie') {
    ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-6, -30); ctx.lineTo(-6, -18); ctx.moveTo(6, -30); ctx.lineTo(6, -18); ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.roundRect(-10, -22, 20, 8, 4); ctx.fill();
  } else if (look.outfitType === 'apron') {
    ctx.fillStyle = '#f4ecd8'; ctx.beginPath(); ctx.roundRect(-11, -30, 22, 18, 4); ctx.fill();
    ctx.fillStyle = look.color; ctx.fillRect(-9, -20, 18, 2);
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(-9, -30, 18, 3);
  }

  // 手臂
  const armSwing = walking && !reduceMotion ? Math.sin(t / 90) * 5 : 0;
  ctx.fillStyle = look.skin;
  ctx.beginPath(); ctx.arc(-17, -26 + armSwing, 5.5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(17, -26 - armSwing, 5.5, 0, 7); ctx.fill();
  // 袖子
  ctx.fillStyle = look.outfit;
  ctx.beginPath(); ctx.arc(-15, -30, 6.5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(15, -30, 6.5, 0, 7); ctx.fill();

  // 头（大头）
  ctx.fillStyle = look.skin;
  ctx.beginPath(); ctx.arc(0, -56, 25, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(120,80,50,0.25)'; ctx.lineWidth = 1; ctx.stroke();

  // 头发
  ctx.fillStyle = look.hair;
  switch (look.hairStyle % 6) {
    case 0: // 圆刘海
      ctx.beginPath(); ctx.arc(0, -58, 26, Math.PI * 0.98, Math.PI * 2.02); ctx.quadraticCurveTo(14, -64, 6, -70); ctx.quadraticCurveTo(-10, -72, -26, -58); ctx.fill();
      break;
    case 1: // 双马尾
      ctx.beginPath(); ctx.arc(0, -58, 26, Math.PI * 0.98, Math.PI * 2.02); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-28, -40, 8, 14, 0.2, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.ellipse(28, -40, 8, 14, -0.2, 0, 7); ctx.fill();
      break;
    case 2: // 刺猬
      for (let i = 0; i < 5; i++) {
        const a = Math.PI + (i / 4) * Math.PI;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * 20, -56 + Math.sin(a) * 16); ctx.lineTo(Math.cos(a) * 34, -62 + Math.sin(a) * 24); ctx.lineTo(Math.cos(a + 0.35) * 20, -56 + Math.sin(a + 0.35) * 16); ctx.closePath(); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(0, -58, 25, Math.PI, Math.PI * 2); ctx.fill();
      break;
    case 3: // 齐肩
      ctx.beginPath(); ctx.arc(0, -58, 27, Math.PI * 0.9, Math.PI * 2.1); ctx.lineTo(27, -44); ctx.quadraticCurveTo(18, -52, 0, -54); ctx.quadraticCurveTo(-18, -52, -27, -44); ctx.closePath(); ctx.fill();
      break;
    case 4: // 丸子头
      ctx.beginPath(); ctx.arc(0, -58, 25, Math.PI, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(0, -86, 9, 0, 7); ctx.fill();
      break;
    default: // 长直发
      ctx.beginPath(); ctx.arc(0, -58, 26, Math.PI * 0.92, Math.PI * 2.08); ctx.lineTo(24, -30); ctx.quadraticCurveTo(12, -46, 0, -50); ctx.quadraticCurveTo(-12, -46, -24, -30); ctx.closePath(); ctx.fill();
      break;
  }

  // 脸颊
  ctx.fillStyle = 'rgba(240,140,140,0.35)';
  ctx.beginPath(); ctx.arc(-15, -50, 5, 0, 7); ctx.fill();
  ctx.beginPath(); ctx.arc(15, -50, 5, 0, 7); ctx.fill();

  // 眼睛：根据状态改变
  const blink = !reduceMotion && Math.sin(t / 1300 + (look.seed % 10)) > 0.97;
  ctx.fillStyle = '#2c2434';
  if (blink) {
    ctx.lineWidth = 2.2; ctx.strokeStyle = '#2c2434';
    ctx.beginPath(); ctx.moveTo(-11, -56); ctx.lineTo(-5, -56); ctx.moveTo(5, -56); ctx.lineTo(11, -56); ctx.stroke();
  } else {
    ctx.beginPath(); ctx.ellipse(-8, -56, 4.2, 5.4, 0, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.ellipse(8, -56, 4.2, 5.4, 0, 0, 7); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(-9.4, -58, 1.5, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(6.6, -58, 1.5, 0, 7); ctx.fill();
  }
  // 嘴
  ctx.strokeStyle = '#8a5a4a'; ctx.lineWidth = 1.6;
  if (activity === 'error') { ctx.beginPath(); ctx.arc(0, -47, 3.5, Math.PI, Math.PI * 2); ctx.stroke(); }
  else { ctx.beginPath(); ctx.arc(0, -47, 4, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); }

  // 配饰
  drawAccessory(ctx, look, t, reduceMotion);

  // 头顶状态图标
  if (!demo) drawStateIcon(ctx, activity, opts.status, t, reduceMotion);

  // 名字标签
  if (name) {
    ctx.font = 'bold 12px "Microsoft YaHei", system-ui, sans-serif';
    const w = Math.max(40, ctx.measureText(name).width + 12);
    ctx.fillStyle = 'rgba(30,26,38,0.78)';
    ctx.beginPath(); ctx.roundRect(-w / 2, 6, w, 18, 8); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(name, 0, 15.5);
  }
  ctx.restore();
}

function drawAccessory(ctx, look, t, reduceMotion) {
  switch (look.accessory) {
    case 'glasses':
      ctx.strokeStyle = '#3a3340'; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.arc(-8, -56, 7, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(8, -56, 7, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-1, -56); ctx.lineTo(1, -56); ctx.moveTo(-15, -57); ctx.lineTo(-24, -60); ctx.moveTo(15, -57); ctx.lineTo(24, -60); ctx.stroke();
      break;
    case 'headphones':
      ctx.strokeStyle = '#2e3440'; ctx.lineWidth = 3.5;
      ctx.beginPath(); ctx.arc(0, -58, 27, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
      ctx.fillStyle = '#4a90d9'; ctx.beginPath(); ctx.arc(-25, -54, 6, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.arc(25, -54, 6, 0, 7); ctx.fill();
      break;
    case 'cap':
      ctx.fillStyle = '#d9534f'; ctx.beginPath(); ctx.arc(0, -70, 20, Math.PI, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-16, -70, 16, 5, 0.1, 0, 7); ctx.fill();
      break;
    case 'crown':
      ctx.fillStyle = '#f2c43c'; ctx.beginPath(); ctx.moveTo(-14, -82); ctx.lineTo(-14, -94); ctx.lineTo(-7, -87); ctx.lineTo(0, -97); ctx.lineTo(7, -87); ctx.lineTo(14, -94); ctx.lineTo(14, -82); ctx.closePath(); ctx.fill();
      break;
    case 'beret':
      ctx.fillStyle = '#8a4f80'; ctx.beginPath(); ctx.ellipse(0, -80, 19, 9, -0.15, 0, 7); ctx.fill();
      break;
  }
  // 手持物（简化图标）
  const handX = 20, handY = -22;
  const bob = reduceMotion ? 0 : Math.sin(t / 600) * 1;
  ctx.save(); ctx.translate(handX, handY + bob);
  switch (look.accessory) {
    case 'tie': break;
    case 'book':
      ctx.fillStyle = '#4a7fb0'; ctx.fillRect(-6, -8, 13, 10); ctx.fillStyle = '#fff'; ctx.fillRect(-4, -7, 9, 2);
      break;
    case 'magnifier':
      ctx.strokeStyle = '#6a5a4a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 2); ctx.lineTo(7, 9); ctx.stroke();
      ctx.beginPath(); ctx.arc(-2, -3, 6, 0, 7); ctx.fillStyle = 'rgba(160,220,255,0.7)'; ctx.fill(); ctx.strokeStyle = '#8a8f96'; ctx.lineWidth = 2; ctx.stroke();
      break;
    case 'clipboard':
      ctx.fillStyle = '#c9a06a'; ctx.fillRect(-6, -10, 13, 15); ctx.fillStyle = '#fff'; ctx.fillRect(-4, -8, 9, 11);
      ctx.fillStyle = '#7a9a4f'; ctx.fillRect(-2, -5, 5, 1.5); ctx.fillRect(-2, -1, 5, 1.5);
      break;
    case 'brush':
      ctx.strokeStyle = '#c98a4b'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 6); ctx.lineTo(0, -6); ctx.stroke();
      ctx.fillStyle = '#e07a9a'; ctx.beginPath(); ctx.arc(0, -8, 4, 0, 7); ctx.fill();
      break;
    case 'wrench':
      ctx.strokeStyle = '#8a949c'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-4, 6); ctx.lineTo(4, -6); ctx.stroke();
      ctx.fillStyle = '#8a949c'; ctx.beginPath(); ctx.arc(5, -8, 4, 0, 7); ctx.fill();
      break;
  }
  ctx.restore();
}

function drawStateIcon(ctx, activity, status, t, reduceMotion) {
  const bounce = reduceMotion ? 0 : Math.sin(t / 280) * 2;
  const y = -112 + bounce;
  ctx.save();
  ctx.translate(0, y);
  // 气泡底
  ctx.fillStyle = 'rgba(255,255,255,0.94)';
  ctx.strokeStyle = 'rgba(60,50,40,0.25)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(-14, -14, 28, 28, 12); ctx.fill(); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = 'bold 15px system-ui, sans-serif';
  const icon = {
    planning: '📋', reading: '📖', coding: '💻', research: '🔍', terminal: '⌨️', testing: '🧪',
    coordinating: '📣', submitting: '📤', working: '⚙️', thinking: '💭', 'waiting-approval': '❓',
    error: '❗', idle: '💤', resting: '☕', unknown: '❔',
  };
  if (status === 'waiting-approval' || activity === 'waiting-approval') {
    ctx.fillStyle = '#f2b93c'; ctx.beginPath(); ctx.arc(0, -2, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText('!', 0, -1);
    ctx.fillStyle = '#f2b93c'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('待授权', 0, -20);
  } else if (status === 'error' || activity === 'error') {
    ctx.fillStyle = '#e05a5a'; ctx.beginPath(); ctx.arc(0, -2, 11, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText('!', 0, -1);
  } else if (status === 'completed') {
    ctx.fillStyle = '#4caf6e'; ctx.beginPath(); ctx.arc(0, -2, 11, 0, 7); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-5, 0); ctx.lineTo(-1, 4); ctx.lineTo(6, -5); ctx.stroke();
  } else if (status === 'cancelled' || status === 'idle') {
    ctx.fillStyle = '#9aa0a8'; ctx.beginPath(); ctx.arc(0, -2, 10, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText('—', 0, -1);
  } else if (status === 'running' || activity !== 'idle') {
    ctx.fillStyle = '#6f8fd0'; ctx.font = '14px system-ui, sans-serif';
    ctx.fillText(icon[activity] ?? '⚙️', 0, -2);
  }
  ctx.restore();
}

// ---------- 寻路（A*，tile 网格） ----------
export const GRID_W = 48;
export const GRID_H = 36;
let blockedSet = null;

export function setBlockedCells(list) {
  blockedSet = new Set(list.map(([x, y]) => `${x},${y}`));
}

export function isBlocked(x, y) {
  if (x < 0 || y < 0 || x >= GRID_W || y >= GRID_H) return true;
  return blockedSet ? blockedSet.has(`${Math.round(x)},${Math.round(y)}`) : false;
}

export function findPath(sx, sy, tx, ty) {
  const start = [Math.round(sx), Math.round(sy)];
  const goal = [Math.round(tx), Math.round(ty)];
  if (start[0] === goal[0] && start[1] === goal[1]) return [goal];
  if (isBlocked(goal[0], goal[1])) {
    // 找最近可走 tile
    outer: for (let r = 1; r <= 4; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        const nx = goal[0] + dx, ny = goal[1] + dy;
        if (!isBlocked(nx, ny)) { goal[0] = nx; goal[1] = ny; break outer; }
      }
    }
  }
  const key = (x, y) => y * GRID_W + x;
  const open = [{ x: start[0], y: start[1], g: 0, f: 0 }];
  const came = new Map();
  const gScore = new Map([[key(start[0], start[1]), 0]]);
  const h = (x, y) => Math.abs(x - goal[0]) + Math.abs(y - goal[1]);
  let guard = 0;
  while (open.length && guard++ < 3000) {
    // 取 f 最小（开放集很小，线性扫描足够）
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (cur.x === goal[0] && cur.y === goal[1]) {
      const path = [];
      let k = key(cur.x, cur.y);
      while (k !== undefined) {
        path.push([k % GRID_W, Math.floor(k / GRID_W)]);
        k = came.get(k);
      }
      path.reverse().slice(1);
      return path.slice(1).length ? path.slice(1) : [goal];
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (isBlocked(nx, ny)) continue;
      const ng = cur.g + 1;
      const k = key(nx, ny);
      if (ng < (gScore.get(k) ?? Infinity)) {
        gScore.set(k, ng);
        came.set(k, key(cur.x, cur.y));
        open.push({ x: nx, y: ny, g: ng, f: ng + h(nx, ny) });
      }
    }
  }
  return [[Math.round(tx), Math.round(ty)]];
}

// 活动 -> 部门场所
export function placeForActivity(activity, baseDept) {
  switch (activity) {
    case 'planning': return ['architect', 'meeting'];
    case 'coordinating': return ['hq', 'meeting'];
    case 'research': return ['research'];
    case 'coding': return ['dev'];
    case 'reading': return [baseDept === 'research' ? 'research' : baseDept, 'research'];
    case 'terminal': case 'running-command': return ['ops', baseDept];
    case 'testing': return ['qa'];
    case 'submitting': return ['hq'];
    case 'waiting-approval': return [baseDept];
    case 'error': return [baseDept];
    case 'thinking': return [baseDept];
    case 'working': return [baseDept];
    default: return [baseDept];
  }
}
