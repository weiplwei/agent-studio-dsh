// 演示模式数据：全部在浏览器本地生成，带「演示」标记，与真实 /api 数据完全隔离。
// 它不是任何真实 Agent 的状态；退出演示模式后立即丢弃。

const MIN = 60 * 1000;

function mk(o, now) {
  return {
    id: o.id, parentSessionId: null, children: [], descriptor: { label: o.label, name: o.label },
    title: o.title ?? `演示会话 · ${o.name}`, agentPreset: 'demo',
    model: o.model ?? { provider: 'demo-local', model: o.modelName ?? '演示模型', reasoningEffort: o.effort ?? 'medium' },
    status: o.status ?? 'running', openTurn: (o.status ?? 'running') === 'running' ? 1 : null,
    activity: o.activity, activityDetail: o.detail, currentTask: o.task,
    lastAssistantText: o.lastText ?? null,
    tokens: { totalTokens: o.tokens ?? 8000, inputTokens: Math.round((o.tokens ?? 8000) * 0.62), outputTokens: Math.round((o.tokens ?? 8000) * 0.08), cacheReadTokens: Math.round((o.tokens ?? 8000) * 0.3), cacheWriteTokens: 0 },
    turnCount: o.turns ?? 2, stepCount: (o.turns ?? 2) * 4,
    createdAt: now - (o.age ?? 46) * MIN, lastActivityAt: now - (o.status === 'idle' ? 6 * MIN : (o.lastAgo ?? 4) * 1000), lastUserAt: now - (o.age ?? 46) * MIN,
    toolCalls: o.tools ?? [], pendingToolCount: 0,
    files: o.files ?? [], deliverables: o.deliverables ?? [],
    todos: o.todos ?? [], subagents: o.children ?? null, approvals: o.approvals ?? [], pendingApprovals: [],
    pendingRequests: [], lastError: o.lastError ?? null, llmRetries: 0,
    eventCount: 120, seq: 120, cwd: 'D:\\Demo\\Studio\\sample-project', projectId: 'demo', projectName: '演示项目 · 样品屋',
    appearance: {
      name: o.name, department: o.dept, hair: o.hair ?? null, hairStyle: o.hairStyle ?? null, skin: o.skin ?? null,
      outfit: o.outfit ?? null, outfitType: o.outfitType ?? null, accessory: o.accessory ?? null, color: o.color ?? null,
    },
    _demo: true, _flow: o.flow ?? null, _off: o.off ?? 0, _tick: o.off ?? 0, _tokens: o.tokens ?? 8000,
    _events: o.events ?? [],
  };
}

export function makeDemoSessions(now = Date.now()) {
  const tool = (name, args, result, agoSec = 20) => ({ callId: `d-${Math.random().toString(36).slice(2, 8)}`, name, args, result, status: 'completed', time: now - agoSec * 1000, doneAt: now - (agoSec - 2) * 1000 });
  const sessions = [
    mk({
      id: 'demo-hq', name: '阿橘', label: '总经理', dept: 'hq', activity: 'coordinating', detail: '调度任务：给开发部分派子任务', task: '交付「样品屋」2.0：整合各部门成果并验收', tokens: 48210, turns: 4, age: 52, hair: '#e08a3c', hairStyle: 2, outfit: '#7a6bb5', outfitType: 'suit',
      lastText: '已汇总：架构方案、前端开发、后端接口与测试报告均到齐，正在做最终验收。',
      tools: [tool('subagent', '{"label":"前端开发"}', '已启动子 Agent · 前端开发', 42), tool('subagent', '{"label":"后端开发"}', '已启动子 Agent · 后端开发', 36), tool('todo_write', '{"todos":[...]}', '计划已更新 (3/5)', 12)],
      todos: [{ content: '收集各部门进展', status: 'completed' }, { content: '整合前后端交付物', status: 'in_progress' }, { content: '最终验收并提交报告', status: 'pending' }],
      flow: [['coordinating', '调度任务：等待子 Agent 结果', null], ['planning', '汇总各部门进度', null], ['submitting', '整理交付报告', null], ['coordinating', '协调开发部与测试部联调', null]],
    }),
    mk({
      id: 'demo-arch', name: '蓝图', label: '架构师', dept: 'architect', activity: 'planning', detail: '更新任务计划', task: '设计「样品屋」分层架构与模块边界', tokens: 31640, turns: 2, age: 48, effort: 'high', hair: '#3f6a8a', hairStyle: 3, outfit: '#4b7fa8', accessory: 'glasses',
      lastText: '建议分为场景引擎、状态投影、实时通信三层，彼此通过事件总线解耦。',
      tools: [tool('read', '{"path":"docs/ARCHITECTURE.md"}', '已读取 212 行', 30), tool('write', '{"path":"docs/ADR-001.md"}', '已写入 86 行', 14)],
      files: [{ path: 'docs/ADR-001.md', tool: 'write', time: now - 14 * 1000 }],
      todos: [{ content: '梳理模块边界', status: 'completed' }, { content: '评审接口草案', status: 'in_progress' }],
      flow: [['planning', '规划任务：绘制分层架构图', null], ['working', '处理中：architecture_review', null], ['thinking', '思考中（等待模型输出）', null], ['reading', '阅读 docs/ARCHITECTURE.md', null]],
    }),
    mk({
      id: 'demo-res', name: '探针', label: '研究员', dept: 'research', activity: 'research', detail: '搜索资料：Cordis 事件 API', task: '调研 DSH 实时事件与插件扩展机制', tokens: 18990, turns: 1, age: 44, modelName: '演示检索模型', effort: 'low', hair: '#4f8f6a', hairStyle: 1, outfit: '#3f9472',
      lastText: '官方文档确认：SSE 适合单向下行推送，审批回传走普通 POST 即可。',
      tools: [tool('web_search', '{"queries":["DeepSeek Harness plugin event api"]}', '返回 6 条候选结果', 22), tool('web_fetch', '{"url":"https://example.invalid/docs"}', '已抓取正文 1.2 万字', 18)],
      flow: [['research', '搜索资料：Session 事件模型', null], ['reading', '阅读官方文档', null], ['research', '搜索资料：插件扩展点', null], ['thinking', '思考中（整理资料）', null]],
    }),
    mk({
      id: 'demo-fe', name: '小柚', label: '前端开发', dept: 'dev', activity: 'coding', detail: '修改 web/app.js', task: '实现角色状态气泡与点击详情面板', tokens: 24300, turns: 3, age: 40, hair: '#c98a4b', hairStyle: 0, outfit: '#5a7bc0', outfitType: 'hoodie', accessory: 'headphones',
      lastText: '员工详情抽屉已完成，正在补充最近工具调用列表。',
      tools: [tool('read', '{"path":"web/app.js"}', '已读取 214 行', 38), tool('edit', '{"path":"web/app.js","old_string":"…","new_string":"…"}', '已替换 1 处', 8)],
      files: [{ path: 'web/app.js', tool: 'edit', time: now - 8 * 1000 }, { path: 'web/style.css', tool: 'edit', time: now - 120 * 1000 }],
      flow: [['coding', '修改 web/app.js', null], ['coding', '编写角色动画插值', null], ['reading', '阅读 web/characters.js', null], ['terminal', '运行命令：node --check web/app.js', null]],
    }),
    mk({
      id: 'demo-be', name: '阿岩', label: '后端开发', dept: 'dev', activity: 'coding', detail: '修改 server/index.mjs', task: '实现任务状态同步与会话归属校验', tokens: 27850, turns: 3, age: 40, hair: '#2e2620', hairStyle: 4, outfit: '#4d628f', outfitType: 'hoodie',
      lastText: '任务状态已绑定到会话日志的 turn/end，不再依赖前端猜测。',
      tools: [tool('grep', '{"pattern":"turn/end"}', '匹配 12 行', 26), tool('edit', '{"path":"server/index.mjs"}', '已替换 2 处', 6)],
      files: [{ path: 'server/index.mjs', tool: 'edit', time: now - 6 * 1000 }],
      flow: [['coding', '修改 server/index.mjs', null], ['terminal', '运行命令：node --test tests/', null], ['reading', '阅读 server/registry.mjs', null], ['thinking', '思考中（等待模型输出）', null]],
    }),
    mk({
      id: 'demo-qa', name: '叮当', label: '测试工程师', dept: 'qa', activity: 'testing', detail: '运行测试', task: '回归测试：员工状态机与审批流', tokens: 15220, turns: 2, age: 34, hair: '#8a6fb0', hairStyle: 5, outfit: '#c78a3f', accessory: 'magnifier',
      lastText: '12 项用例通过 11 项，1 项待复测：等待授权状态在取消后未回落。',
      lastError: { message: '用例「取消后状态回落」失败：期望 idle，实际 waiting-approval', code: 'TEST_ASSERT', time: now - 55 * 1000 },
      tools: [tool('win_bash', '{"command":"node --test tests/"}', '11 passed, 1 failed', 16)],
      flow: [['testing', '运行测试：node --test', null], ['reading', '阅读测试报告', null], ['testing', '浏览器验证：验收清单', null], ['thinking', '思考中（分析失败用例）', null]],
    }),
    mk({
      id: 'demo-sec', name: '墨镜', label: '安全审查员', dept: 'review', activity: 'working', detail: '处理中：review_checklist', task: '独立审查：日志脱敏与本地监听边界', tokens: 12980, turns: 1, age: 30, effort: 'high', hair: '#5a5a6a', hairStyle: 2, outfit: '#b35757', accessory: 'clipboard',
      lastText: '当前检查：ensure 仅监听 127.0.0.1，凭据只在子进程环境变量中注入。',
      tools: [tool('read', '{"path":"server/sanitize.mjs"}', '已读取 164 行', 18)],
      flow: [['working', '处理中：review_checklist', null], ['reading', '阅读 server/sanitize.mjs', null], ['thinking', '思考中（评估风险）', null], ['submitting', '提交成果：审查意见', null]],
    }),
    mk({
      id: 'demo-ui', name: '柚染', label: '视觉设计师', dept: 'design', activity: 'working', detail: '处理中：design_tokens', task: '设计 Q 版办公室配色与工位装饰', tokens: 9740, turns: 1, age: 28, effort: 'medium', hair: '#d98aa0', hairStyle: 1, outfit: '#b263a6', outfitType: 'apron', accessory: 'brush',
      lastText: '暖色木地板 + 每部门一种浅色主题，会议室用安静豆绿色。',
      tools: [tool('read', '{"path":"web/scene.js"}', '已读取 425 行', 25)],
      flow: [['working', '处理中：design_tokens', null], ['planning', '规划任务：工位动线草图', null], ['thinking', '思考中（比较配色方案）', null]],
    }),
    mk({
      id: 'demo-doc', name: '书签', label: '文档管理员', dept: 'docs', activity: 'reading', detail: '阅读 docs/HANDOFF.md', task: '整理架构说明与使用手册', tokens: 8120, turns: 1, age: 26, modelName: '演示检索模型', effort: 'low', hair: '#4a3326', hairStyle: 3, outfit: '#8a8f3f', accessory: 'book',
      lastText: '使用说明已按「安装 → 启动 → 发布任务 → 审批」顺序重组。',
      tools: [tool('read', '{"path":"docs/HANDOFF.md"}', '已读取 140 行', 20)],
      flow: [['reading', '阅读 docs/HANDOFF.md', null], ['research', '搜索资料：DSH 配置字段', null], ['thinking', '思考中（组织结构）', null]],
    }),
    mk({
      id: 'demo-ops', name: '齿轮', label: '运维工程师', dept: 'ops', activity: 'terminal', detail: '运行命令：node server/index.mjs', task: '本地服务健康检查与日志轮转', tokens: 6320, turns: 1, age: 24, modelName: '演示检索模型', effort: 'low', hair: '#3f6a8a', hairStyle: 2, outfit: '#3f858c', accessory: 'wrench',
      lastText: '服务监听 127.0.0.1:7731，健康检查返回 200。',
      tools: [tool('win_bash', '{"command":"node scripts/check-env.mjs"}', 'all checks passed', 9)],
      flow: [['terminal', '运行命令：node scripts/check-env.mjs', null], ['reading', '阅读日志文件', null], ['thinking', '思考中（核对运行状态）', null]],
    }),
    mk({
      id: 'demo-idle1', name: '团子', label: '前端开发', dept: 'dev', status: 'idle', activity: 'idle', detail: '空闲：当前没有分配任务', task: null, tokens: 15400, turns: 2, age: 300, lastAgo: 999, hair: '#b85c5c', hairStyle: 0, outfit: '#6f8fd0', outfitType: 'hoodie', lastText: '已交付：页面骨架与响应式布局。',
    }),
    mk({
      id: 'demo-idle2', name: '奶盖', label: 'UI 设计师', dept: 'design', status: 'idle', activity: 'idle', detail: '空闲：当前没有分配任务', task: null, tokens: 7300, turns: 1, age: 260, lastAgo: 999, hair: '#d9b45a', hairStyle: 4, outfit: '#d08a4e', outfitType: 'apron', accessory: 'brush', lastText: '已交付：图标与状态气泡样式。',
    }),
  ];
  // 演示数据自带的、明确标注为演示的审批请求（仅 demo 模式可见）
  sessions[5].pendingApprovals = [{ id: 'demo-appr-1', toolName: 'win_bash', reason: '演示审批：运行命令 node --test tests/ （演示数据，不会真正执行）', time: now - 8000 }];
  sessions[5].status = 'waiting-approval';
  sessions[5].activity = 'waiting-approval';
  sessions[5].activityDetail = '等待授权：运行测试命令';
  return sessions;
}

const FLOW_TEXT = {
  coordinating: ['调度任务：协调跨部门协作', '调度任务：汇总子 Agent 结果'],
  planning: ['更新任务计划', '规划任务：拆解下一步'],
  submitting: ['提交成果给总指挥', '整理交付报告'],
  coding: ['编写代码', '修改模块实现'],
  reading: ['阅读代码与文档', '核对接口定义'],
  research: ['搜索资料', '查阅官方文档'],
  testing: ['运行测试', '浏览器验证'],
  terminal: ['运行命令', '检查服务状态'],
  working: ['处理中（工具执行）', '处理中：分析输出'],
  thinking: ['思考中（等待模型输出）', '思考中（整理结论）'],
};

export function tickDemo(sessions, now = Date.now()) {
  for (const s of sessions) {
    if (s.status !== 'running') continue;
    s._tick++;
    s.lastActivityAt = now;
    const delta = 120 + ((s._tick * 37 + s.id.length * 11) % 480);
    s._tokens = (s._tokens ?? s.tokens.totalTokens) + delta;
    const t = s._tokens;
    s.tokens.totalTokens = t;
    s.tokens.inputTokens = Math.round(t * 0.62);
    s.tokens.outputTokens = Math.round(t * 0.08);
    s.tokens.cacheReadTokens = t - s.tokens.inputTokens - s.tokens.outputTokens;
    if ((s._tick + s._off) % 4 === 0 && s._flow) {
      const f = s._flow[(Math.floor(s._tick / 4) + s._off) % s._flow.length];
      s.activity = f[0];
      s.activityDetail = f[1] ?? (FLOW_TEXT[f[0]]?.[s._tick % 2] ?? '处理中');
      if (f[2]) s.currentTask = f[2];
    }
  }
}
