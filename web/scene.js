// Q版虚拟工作室场景定义与等距绘制引擎（纯本地 Canvas 2D，零模型调用）。
// 所有“工作行为”都来自真实事件投影的 activity/status；休息/走动是纯前端装饰动画。

export const TILE_W = 72;
export const TILE_H = 36;

export const DEPARTMENTS = {
  boss: { id: 'boss', name: '老板办公室', short: '老板', color: '#f3d9b1', accent: '#b07a45' },
  hq: { id: 'hq', name: '总指挥中心', short: 'HQ', color: '#e6e1f5', accent: '#7a6bb5' },
  architect: { id: 'architect', name: '架构设计部', short: '架构', color: '#d9e6f2', accent: '#4b7fa8' },
  research: { id: 'research', name: '情报研究部', short: '研究', color: '#dcefe6', accent: '#3f9472' },
  dev: { id: 'dev', name: '软件开发部', short: '开发', color: '#e9eef7', accent: '#5a7bc0' },
  qa: { id: 'qa', name: '测试与QA部', short: 'QA', color: '#f6e7d6', accent: '#c78a3f' },
  review: { id: 'review', name: '审查与安全部', short: '审查', color: '#f2dede', accent: '#b35757' },
  design: { id: 'design', name: '创意设计部', short: '设计', color: '#f5dff0', accent: '#b263a6' },
  meeting: { id: 'meeting', name: '会议室', short: '会议', color: '#e8ece2', accent: '#6f8a55' },
  docs: { id: 'docs', name: '文档与知识部', short: '文档', color: '#eef0d9', accent: '#8a8f3f' },
  ops: { id: 'ops', name: '运维与部署部', short: '运维', color: '#dfe9ea', accent: '#3f858c' },
  lounge: { id: 'lounge', name: '休息区', short: '休息', color: '#f7e8d0', accent: '#d0944a' },
};

// 房间布局：tile 坐标 [x0, y0, x1, y1]（世界范围 48 x 36）
export const ROOMS = [
  { dept: 'boss', x0: 0, y0: 0, x1: 10, y1: 12 },
  { dept: 'hq', x0: 10, y0: 0, x1: 22, y1: 12 },
  { dept: 'architect', x0: 22, y0: 0, x1: 34, y1: 12 },
  { dept: 'research', x0: 34, y0: 0, x1: 48, y1: 12 },
  { dept: 'dev', x0: 0, y0: 12, x1: 14, y1: 24 },
  { dept: 'qa', x0: 14, y0: 12, x1: 26, y1: 24 },
  { dept: 'review', x0: 26, y0: 12, x1: 36, y1: 24 },
  { dept: 'design', x0: 36, y0: 12, x1: 48, y1: 24 },
  { dept: 'meeting', x0: 0, y0: 24, x1: 14, y1: 36 },
  { dept: 'docs', x0: 14, y0: 24, x1: 26, y1: 36 },
  { dept: 'ops', x0: 26, y0: 24, x1: 36, y1: 36 },
  { dept: 'lounge', x0: 36, y0: 24, x1: 48, y1: 36 },
];

export function roomOfDept(dept) {
  return ROOMS.find((r) => r.dept === dept) ?? ROOMS[0];
}

// ---------- 家具 ----------
// type: desk, chair, plant, shelf, whiteboard, sofa, table, coffee, rack, lamp, rug, easel, printer, fridge
const F = (type, x, y, w = 1, d = 1, opt = {}) => ({ type, x, y, w, d, ...opt });

export const FURNITURE = {
  boss: [
    F('rug', 2, 2, 4, 3, { color: '#e8c9a0' }),
    F('desk', 3, 3, 2, 1, { color: '#a8763f', top: '#d9a86c' }),
    F('chair', 4, 4.2, 1, 1, { color: '#7a4e2a' }),
    F('shelf', 0.5, 1, 1, 2.4, { color: '#9a6a3c' }),
    F('plant', 8.4, 1.4, 1, 1),
    F('sofa', 7, 8.6, 2.4, 1, { color: '#c96f5a' }),
    F('table', 6.0, 7.4, 0.9, 0.9, { color: '#b98852' }),
    F('lamp', 2.2, 0.8, 0.4, 0.4),
  ],
  hq: [
    F('rug', 12.5, 2.5, 4.5, 3, { color: '#cfc6e8' }),
    F('desk', 13.5, 3, 2.4, 1.2, { color: '#5b4f8a', top: '#8a7fc0' }),
    F('monitor', 14, 3.2, 1, 0.5, { dual: true }),
    F('chair', 14.6, 4.6, 1, 1, { color: '#3f3763' }),
    F('whiteboard', 11.2, 7, 3.2, 0.4),
    F('shelf', 20.2, 1.2, 1, 2.4, { color: '#6e628f' }),
    F('plant', 10.8, 10, 1, 1),
    F('table', 16, 8.4, 2, 1, { color: '#9c90c2' }),
  ],
  architect: [
    F('whiteboard', 23, 2, 4, 0.4),
    F('desk', 24, 5, 2.4, 1.2, { color: '#41648a', top: '#7ba3c7' }),
    F('monitor', 24.6, 5.2, 1, 0.5),
    F('chair', 25.3, 6.6, 1, 1, { color: '#2f4b69' }),
    F('shelf', 32.2, 1.2, 1, 2.4, { color: '#3f6488' }),
    F('table', 29.4, 8.2, 2, 1, { color: '#a9c4d8' }),
    F('plant', 23.2, 10, 1, 1),
  ],
  research: [
    F('shelf', 35.2, 1, 1, 2.6, { color: '#3c7a63' }),
    F('shelf', 36.6, 1, 1, 2.6, { color: '#4a8f76' }),
    F('desk', 39, 3, 2.4, 1.2, { color: '#356b57', top: '#6fa58f' }),
    F('monitor', 39.6, 3.2, 1, 0.5, { dual: true }),
    F('chair', 40.3, 4.6, 1, 1, { color: '#264e40' }),
    F('table', 44.6, 2.2, 2, 1, { color: '#b8d6c9' }),
    F('plant', 45.6, 9.4, 1, 1),
    F('shelf', 46.4, 5.6, 1, 2.2, { color: '#3c7a63' }),
  ],
  dev: [
    F('desk', 2, 14.6, 2.2, 1.2, { color: '#4d628f', top: '#8ea3cf' }),
    F('monitor', 2.5, 14.8, 1, 0.5),
    F('chair', 2.9, 16.1, 1, 1, { color: '#2f3f63' }),
    F('desk', 6, 14.6, 2.2, 1.2, { color: '#4d628f', top: '#8ea3cf' }),
    F('monitor', 6.5, 14.8, 1, 0.5),
    F('chair', 6.9, 16.1, 1, 1, { color: '#2f3f63' }),
    F('desk', 10, 14.6, 2.2, 1.2, { color: '#4d628f', top: '#8ea3cf' }),
    F('monitor', 10.5, 14.8, 1, 0.5),
    F('chair', 10.9, 16.1, 1, 1, { color: '#2f3f63' }),
    F('shelf', 12.4, 20.2, 1, 2.2, { color: '#3a4c73' }),
    F('plant', 0.8, 21.8, 1, 1),
    F('rack', 0.6, 13.2, 1, 1, { color: '#4a5878' }),
  ],
  qa: [
    F('desk', 16, 14.6, 2.4, 1.2, { color: '#a8733d', top: '#d6a36c' }),
    F('monitor', 16.6, 14.8, 1, 0.5),
    F('chair', 17, 16.1, 1, 1, { color: '#6e4826' }),
    F('table', 20, 14.8, 2.2, 1, { color: '#e0b984' }),
    F('bugboard', 22.4, 18, 2, 0.4),
    F('shelf', 24.6, 20.2, 1, 2.2, { color: '#8a5c2c' }),
    F('plant', 14.8, 21.8, 1, 1),
  ],
  review: [
    F('desk', 28, 14.6, 2.4, 1.2, { color: '#7f4444', top: '#c07a7a' }),
    F('monitor', 28.6, 14.8, 1, 0.5),
    F('chair', 29, 16.1, 1, 1, { color: '#592b2b' }),
    F('shelf', 33.6, 14.2, 1, 2.2, { color: '#733b3b' }),
    F('checklist', 26.6, 19.6, 2, 0.4),
    F('plant', 34.6, 21.8, 1, 1),
    F('lamp', 27, 13.2, 0.4, 0.4),
  ],
  design: [
    F('easel', 38, 14.4, 1.6, 1.2),
    F('easel', 41.2, 14.4, 1.6, 1.2),
    F('desk', 44, 14.6, 2.2, 1.2, { color: '#8a4f80', top: '#c98fbf' }),
    F('chair', 44.8, 16.1, 1, 1, { color: '#5e3357' }),
    F('palette', 45.2, 14.8, 1, 0.5),
    F('shelf', 46.4, 19.2, 1, 2.4, { color: '#7d4574' }),
    F('plant', 36.8, 21.8, 1, 1),
    F('rug', 40, 18, 4, 3, { color: '#e9c7e2' }),
  ],
  meeting: [
    F('table', 4, 28, 5, 2, { color: '#c8a06a', tall: false }),
    F('chair', 4.4, 27.2, 1, 1, { color: '#5e7a4a' }),
    F('chair', 6.8, 27.2, 1, 1, { color: '#5e7a4a' }),
    F('chair', 4.4, 30.2, 1, 1, { color: '#5e7a4a' }),
    F('chair', 6.8, 30.2, 1, 1, { color: '#5e7a4a' }),
    F('whiteboard', 10.4, 26.2, 3, 0.4),
    F('plant', 0.8, 33.8, 1, 1),
    F('plant', 12.8, 33.8, 1, 1),
    F('rug', 3, 26.6, 7, 4.4, { color: '#d6e0c6' }),
  ],
  docs: [
    F('shelf', 15.2, 26.2, 1, 2.4, { color: '#7f7f3a' }),
    F('shelf', 16.6, 26.2, 1, 2.4, { color: '#8f8f47' }),
    F('shelf', 18, 26.2, 1, 2.4, { color: '#7f7f3a' }),
    F('desk', 20.6, 27.2, 2.2, 1.2, { color: '#77773a', top: '#b3b36a' }),
    F('chair', 21.4, 28.7, 1, 1, { color: '#525225' }),
    F('printer', 23.6, 30.4, 1, 1),
    F('plant', 24.6, 33.8, 1, 1),
  ],
  ops: [
    F('rack', 27.4, 27, 1, 2.2, { color: '#375f66' }),
    F('rack', 28.8, 27, 1, 2.2, { color: '#375f66' }),
    F('rack', 30.2, 27, 1, 2.2, { color: '#375f66' }),
    F('desk', 31.6, 29.4, 2.2, 1.2, { color: '#2f5459', top: '#6f9fa6' }),
    F('monitor', 32.2, 29.6, 1, 0.5),
    F('chair', 32.6, 30.9, 1, 1, { color: '#203b3f' }),
    F('plant', 34.8, 33.8, 1, 1),
    F('lamp', 27, 33.6, 0.4, 0.4),
  ],
  lounge: [
    F('sofa', 38, 27, 2.6, 1.1, { color: '#d08a4e' }),
    F('sofa', 43.6, 27, 2.6, 1.1, { color: '#d08a4e' }),
    F('table', 40.8, 28.6, 1.6, 1.2, { color: '#b0824c' }),
    F('coffee', 46.6, 30.2, 1, 1),
    F('fridge', 46.6, 32.2, 1, 1.1, { color: '#c9d6d8' }),
    F('snack', 39.4, 32.8, 1.8, 0.9),
    F('plant', 37, 33.6, 1, 1),
    F('rug', 39.4, 27.6, 5.6, 3.2, { color: '#f0d9b0' }),
    F('tv', 41, 33, 2.2, 0.4),
  ],
};

// 工位（工作目标点）
export const SPOTS = {
  boss: [{ x: 4.8, y: 5.2 }],
  hq: [{ x: 15.2, y: 5.0 }, { x: 18.2, y: 8.9 }, { x: 12.4, y: 8.4 }],
  architect: [{ x: 25.2, y: 7.0 }, { x: 26.6, y: 3.6 }, { x: 29.8, y: 8.6 }],
  research: [{ x: 40.2, y: 5.0 }, { x: 36.2, y: 4.2 }, { x: 45.0, y: 2.8 }, { x: 44.0, y: 9.6 }],
  dev: [{ x: 3.3, y: 16.4 }, { x: 7.3, y: 16.4 }, { x: 11.3, y: 16.4 }, { x: 12, y: 20.8 }, { x: 2, y: 20.6 }, { x: 8.5, y: 19.4 }],
  qa: [{ x: 17.4, y: 16.4 }, { x: 20.2, y: 17.0 }, { x: 23.4, y: 18.8 }, { x: 15.4, y: 19.4 }],
  review: [{ x: 29.4, y: 16.4 }, { x: 27.4, y: 19.2 }, { x: 30, y: 20.4 }, { x: 32, y: 17.6 }],
  design: [{ x: 39, y: 16.4 }, { x: 42, y: 16.4 }, { x: 45.2, y: 16.4 }, { x: 40, y: 19.4 }, { x: 43.4, y: 19.6 }],
  meeting: [{ x: 5.0, y: 28.2 }, { x: 7.2, y: 28.2 }, { x: 5.0, y: 30.2 }, { x: 7.2, y: 30.2 }, { x: 9.6, y: 27.4 }],
  docs: [{ x: 22.0, y: 29.0 }, { x: 17.2, y: 27.8 }, { x: 15.8, y: 29.6 }, { x: 20.4, y: 31.6 }],
  ops: [{ x: 33.0, y: 31.2 }, { x: 29.4, y: 29.6 }, { x: 30.6, y: 31.2 }, { x: 34, y: 29.6 }],
  lounge: [{ x: 39.2, y: 28.0 }, { x: 44.8, y: 28.0 }, { x: 41.4, y: 29.6 }, { x: 42.8, y: 32.4 }, { x: 40, y: 32.2 }, { x: 45.6, y: 30.4 }],
};

// ---------- 等距投影 ----------
export function iso(x, y, z = 0) {
  return { x: (x - y) * (TILE_W / 2), y: (x + y) * (TILE_H / 2) - z * 26 };
}

function poly(ctx, pts, fill, stroke) {
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

function shade(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  r = Math.max(0, Math.min(255, Math.round(r * factor)));
  g = Math.max(0, Math.min(255, Math.round(g * factor)));
  b = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `rgb(${r},${g},${b})`;
}

export function drawBox(ctx, x, y, w, d, h, color, z0 = 0) {
  const p = (dx, dy, dz) => iso(x + dx, y + dy, z0 + dz);
  const top = [p(0, 0, h), p(w, 0, h), p(w, d, h), p(0, d, h)];
  const right = [p(w, 0, 0), p(w, d, 0), p(w, d, h), p(w, 0, h)];
  const left = [p(0, d, 0), p(w, d, 0), p(w, d, h), p(0, d, h)];
  poly(ctx, left, shade(color, 0.78));
  poly(ctx, right, shade(color, 0.9));
  poly(ctx, top, shade(color, 1.08));
  ctx.strokeStyle = 'rgba(60,40,30,0.18)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function drawFloor(ctx, room, time) {
  const d = DEPARTMENTS[room.dept];
  const pts = [iso(room.x0, room.y0), iso(room.x1, room.y0), iso(room.x1, room.y1), iso(room.x0, room.y1)];
  poly(ctx, pts, d.color);
  // 地砖线
  ctx.strokeStyle = 'rgba(120,90,60,0.10)';
  ctx.lineWidth = 1;
  for (let x = room.x0; x <= room.x1; x++) {
    const a = iso(x, room.y0), b = iso(x, room.y1);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  for (let y = room.y0; y <= room.y1; y++) {
    const a = iso(room.x0, y), b = iso(room.x1, y);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  poly(ctx, pts, null, 'rgba(90,70,50,0.35)');
  // 房间地板上的部门名牌（斜放）
  const c = iso((room.x0 + room.x1) / 2, room.y0 + 0.9);
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.font = 'bold 13px "Microsoft YaHei", system-ui, sans-serif';
  const tw = Math.max(54, ctx.measureText(d.name).width + 20);
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  roundRect(ctx, -tw / 2, -12, tw, 22, 9);
  ctx.fill();
  ctx.fillStyle = d.accent;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(d.name, 0, 0.5);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// 家具绘制：返回用于排序的切线（按 (x+w/2)+(y+d/2) 深度）
export function drawFurniture(ctx, f, time) {
  const t = f.type;
  if (t === 'rug') {
    const pts = [iso(f.x, f.y), iso(f.x + f.w, f.y), iso(f.x + f.w, f.y + f.d), iso(f.x, f.y + f.d)];
    poly(ctx, pts, f.color ?? '#ead7b8');
    poly(ctx, pts, null, 'rgba(255,255,255,0.5)');
    return;
  }
  if (t === 'plant') {
    const c = iso(f.x + 0.5, f.y + 0.5);
    ctx.save(); ctx.translate(c.x, c.y);
    // 盆
    ctx.fillStyle = '#b97a4e'; roundRect(ctx, -11, -10, 22, 18, 5); ctx.fill();
    ctx.fillStyle = '#9a5f39'; ctx.fillRect(-11, -4, 22, 3);
    // 叶
    const sway = Math.sin(time / 900 + f.x) * 2;
    for (const [dx, dy, r] of [[-12, -12, 11], [0, -22, 13], [13, -11, 11], [-6, -26, 10], [7, -28, 9]]) {
      ctx.beginPath(); ctx.ellipse(dx + sway * (dy < -20 ? 1 : 0.4), dy, r, r * 0.8, dx * 0.05, 0, Math.PI * 2);
      ctx.fillStyle = dy < -20 ? '#5aa46c' : '#6dbb7c'; ctx.fill();
    }
    ctx.restore();
    return;
  }
  if (t === 'chair') {
    const c = iso(f.x + f.w / 2, f.y + f.d / 2);
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.fillStyle = 'rgba(0,0,0,0.12)'; ctx.beginPath(); ctx.ellipse(2, 6, 15, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = f.color ?? '#555';
    roundRect(ctx, -12, -8, 24, 16, 7); ctx.fill();
    roundRect(ctx, -12, -26, 24, 12, 6); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.18)'; roundRect(ctx, -9, -24, 18, 5, 3); ctx.fill();
    ctx.restore();
    return;
  }
  if (t === 'sofa') {
    drawBox(ctx, f.x, f.y + f.d * 0.35, f.w, f.d * 0.65, 0.5, f.color ?? '#c96f5a');
    for (let i = 0; i < Math.round(f.w); i++) {
      drawBox(ctx, f.x + i * 0.95 + 0.1, f.y + f.d * 0.25, 0.85, f.d * 0.55, 0.78, f.color ?? '#c96f5a');
    }
    drawBox(ctx, f.x, f.y, f.w, f.d * 0.32, 1.15, f.color ?? '#c96f5a');
    return;
  }
  if (t === 'table' && f.tall === false) {
    // 会议桌：细腿 + 桌面
    drawBox(ctx, f.x + 0.15, f.y + 0.15, 0.18, 0.18, 0.7, '#8a6a42');
    drawBox(ctx, f.x + f.w - 0.33, f.y + 0.15, 0.18, 0.18, 0.7, '#8a6a42');
    drawBox(ctx, f.x + 0.15, f.y + f.d - 0.33, 0.18, 0.18, 0.7, '#8a6a42');
    drawBox(ctx, f.x + f.w - 0.33, f.y + f.d - 0.33, 0.18, 0.18, 0.7, '#8a6a42');
    drawBox(ctx, f.x, f.y, f.w, f.d, 0.18, f.color ?? '#c8a06a', 0.7);
    return;
  }
  if (t === 'whiteboard' || t === 'bugboard' || t === 'checklist') {
    drawBox(ctx, f.x, f.y, f.w, 0.12, 1.7, '#9a9a9a');
    const c = iso(f.x + f.w / 2, f.y + 0.14);
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.beginPath();
    ctx.moveTo(-f.w * 26, -44); ctx.lineTo(f.w * 26, -44); ctx.lineTo(f.w * 26, -6); ctx.lineTo(-f.w * 26, -6); ctx.closePath();
    ctx.fillStyle = t === 'whiteboard' ? '#ffffff' : t === 'bugboard' ? '#fff3e0' : '#f3f7ea';
    ctx.fill(); ctx.strokeStyle = '#b0b0b0'; ctx.lineWidth = 2; ctx.stroke();
    if (t === 'whiteboard') {
      ctx.strokeStyle = '#6f8fb8'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-f.w * 20, -16); ctx.lineTo(-f.w * 6, -30); ctx.lineTo(f.w * 6, -22); ctx.lineTo(f.w * 18, -34); ctx.stroke();
      ctx.fillStyle = '#6f8fb8'; [[-f.w * 20, -16], [-f.w * 6, -30], [f.w * 6, -22], [f.w * 18, -34]].forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 3, 0, 7); ctx.fill(); });
    } else if (t === 'bugboard') {
      ctx.fillStyle = '#d9534f'; ctx.font = 'bold 16px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BUG', 0, -20);
    } else {
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = '#7a9a4f'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-f.w * 18, -34 + i * 9); ctx.lineTo(-f.w * 14, -30 + i * 9); ctx.lineTo(-f.w * 9, -36 + i * 9); ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }
  if (t === 'monitor') {
    drawBox(ctx, f.x + 0.3, f.y + 0.1, 0.3, 0.2, 0.35, '#555');
    drawBox(ctx, f.x, f.y, f.w * 0.55, 0.16, 0.75, '#3a4152', 0.35);
    if (f.dual) drawBox(ctx, f.x + f.w * 0.6, f.y, f.w * 0.55, 0.16, 0.75, '#3a4152', 0.35);
    drawBox(ctx, f.x + 0.05, f.y, f.w * 0.45, 0.05, 0.55, '#8fd0ff', 0.45);
    return;
  }
  if (t === 'coffee') {
    drawBox(ctx, f.x, f.y, 1, 1, 0.9, '#8a8f96');
    drawBox(ctx, f.x + 0.15, f.y + 0.1, 0.7, 0.5, 0.5, '#4a4f56', 0.9);
    ctx.save(); ctx.translate(iso(f.x + 0.5, f.y + 0.5).x, iso(f.x + 0.5, f.y + 0.5).y - 46);
    ctx.fillStyle = '#fff'; roundRect(ctx, -7, 0, 14, 12, 3); ctx.fill();
    ctx.fillStyle = '#6b4226'; ctx.fillRect(-7, 0, 14, 3);
    ctx.restore();
    return;
  }
  if (t === 'snack') {
    drawBox(ctx, f.x, f.y, f.w, f.d, 0.7, '#d9b07a');
    drawBox(ctx, f.x + 0.1, f.y + 0.1, 0.4, 0.4, 0.25, '#e8c85a', 0.7);
    drawBox(ctx, f.x + 0.6, f.y + 0.2, 0.4, 0.4, 0.3, '#e07a7a', 0.7);
    drawBox(ctx, f.x + 1.1, f.y + 0.15, 0.4, 0.4, 0.22, '#7ac0e0', 0.7);
    return;
  }
  if (t === 'easel') {
    drawBox(ctx, f.x + 0.3, f.y + 0.6, 0.15, 0.15, 0.9, '#a07a4a');
    drawBox(ctx, f.x + 1.0, f.y + 0.6, 0.15, 0.15, 0.9, '#a07a4a');
    drawBox(ctx, f.x + 0.15, f.y + 0.2, 1.2, 0.12, 1.05, '#ffffff', 0.9);
    drawBox(ctx, f.x + 0.3, f.y + 0.2, 0.45, 0.05, 0.34, '#f0a5c8', 1.05);
    drawBox(ctx, f.x + 0.85, f.y + 0.2, 0.4, 0.05, 0.25, '#8fd0ff', 1.05);
    return;
  }
  if (t === 'palette') {
    ctx.save(); ctx.translate(iso(f.x + 0.5, f.y + 0.25).x, iso(f.x + 0.5, f.y + 0.25).y - 32);
    ctx.fillStyle = '#e8d3a8'; ctx.beginPath(); ctx.ellipse(0, 0, 16, 9, -0.2, 0, 7); ctx.fill();
    ['#e05a5a', '#f0c341', '#5aa7e0', '#6cc078', '#c07ae0'].forEach((c, i) => { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(-9 + i * 4.6, -2 - (i % 2) * 3, 2.6, 0, 7); ctx.fill(); });
    ctx.restore();
    return;
  }
  if (t === 'lamp') {
    const c = iso(f.x + 0.2, f.y + 0.2);
    ctx.save(); ctx.translate(c.x, c.y);
    ctx.fillStyle = '#6b5a4a'; ctx.fillRect(-3, -34, 6, 34);
    ctx.fillStyle = '#ffe9a8'; ctx.beginPath(); ctx.moveTo(-13, -34); ctx.lineTo(13, -34); ctx.lineTo(9, -48); ctx.lineTo(-9, -48); ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,232,160,0.18)'; ctx.beginPath(); ctx.arc(0, -30, 26, 0, 7); ctx.fill();
    ctx.restore();
    return;
  }
  // 通用箱子型家具
  let h = 0.75; let color = f.color ?? '#a8763f';
  if (t === 'desk') { h = 0.8; }
  else if (t === 'shelf') { h = 2.2; }
  else if (t === 'rack') { h = 1.9; }
  else if (t === 'fridge') { h = 1.8; }
  else if (t === 'printer') { h = 0.8; }
  else if (t === 'tv') { h = 1.2; }
  else if (t === 'table') { h = 0.78; }
  drawBox(ctx, f.x, f.y, f.w, f.d, h, color);
  if (t === 'desk') {
    drawBox(ctx, f.x + f.w - 0.55, f.y + 0.15, 0.4, 0.6, 0.5, '#333a48', 0.8);
    drawBox(ctx, f.x + 0.15, f.y + 0.2, 0.5, 0.45, 0.12, '#f4f0e0', 0.8);
  } else if (t === 'shelf' || t === 'rack') {
    for (let i = 1; i < 4; i++) {
      const p = iso(f.x, f.y + f.d, i * 0.5);
      ctx.fillStyle = shade(color, 0.62);
      ctx.fillRect(p.x - f.w * 30, p.y - 0.5, f.w * 30 + 4, 2);
      if (t === 'rack') drawBox(ctx, f.x + 0.15, f.y + 0.2, 0.7, 0.2, 0.18, i % 2 ? '#5ce08a' : '#5ac8e0', i * 0.5 + 0.12);
    }
  } else if (t === 'tv') {
    drawBox(ctx, f.x + 0.05, f.y, f.w - 0.1, 0.1, 1.05, '#2e3440', 0.1);
    drawBox(ctx, f.x + 0.12, f.y + 0.02, f.w - 0.24, 0.05, 0.9, '#7fc7ff', 0.15);
  } else if (t === 'printer') {
    drawBox(ctx, f.x + 0.1, f.y + 0.1, 0.8, 0.7, 0.25, '#e8e8e8', 0.8);
    drawBox(ctx, f.x + 0.2, f.y + 0.2, 0.55, 0.35, 0.05, '#ffffff', 1.05);
  }
}

export function furnitureListFor(room) {
  const list = FURNITURE[room.dept] ?? [];
  return list.map((f) => {
    let depth;
    if (f.type === 'rug') depth = (room.x0 + room.y0) - 1;
    else if (f.type === 'whiteboard' || f.type === 'bugboard' || f.type === 'checklist') depth = f.x + f.w / 2 + f.y + 0.1;
    else depth = f.x + f.w / 2 + f.y + f.d / 2;
    return { ...f, depth };
  });
}
