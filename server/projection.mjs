// Pure incremental projection of DSH Session events into studio state.
// Only real fields derivable from session logs are set; anything unknown stays null.
import { sanitizeText, sanitizeArgs } from './sanitize.mjs';

const FILE_TOOLS = new Set(['write', 'edit', 'ops_edit_file', 'apply_patch']);
const READ_TOOLS = new Set(['read', 'grep', 'glob', 'ops_grep', 'ops_glob', 'ops_inspect_local_file', 'read_mcp_resource', 'list_mcp_resources', 'list_mcp_resource_templates']);
const SEARCH_TOOLS = new Set(['web_search', 'web_fetch', 'research', 'domain_search', 'platform_search', 'video_search', 'weather', 'free_search_test', 'advanced_search', 'multi_search', 'cache_search', 'scholar_fulltext', 'scholar_citations', 'skill', 'ops_discover_tools']);
const SHELL_TOOLS = new Set(['bash', 'pwsh', 'win_bash', 'ops_bash', 'run_code', 'job_output', 'job_kill', 'job_list']);
const BROWSER_TOOLS = new Set(['browser_navigate', 'browser_snapshot', 'browser_click', 'browser_type', 'browser_press', 'browser_screenshot', 'browser_scroll', 'browser_console', 'browser_network', 'browser_tabs', 'browser_close']);
const DELEGATION_TOOLS = new Set(['subagent', 'subagent_fork', 'workflow', 'task_board_run', 'squads_run_member', 'squads_run_squad']);
const PLAN_TOOLS = new Set(['todo_write', 'plan']);
const PRESENT_TOOLS = new Set(['present', 'deliverables_present']);

export function emptyProjection(header) {
  return {
    id: header?.id ?? null,
    header,
    cwd: header?.cwd ?? null,
    createdAt: header?.createdAt ?? null,
    parentSession: header?.parentSession ?? null,
    delegationDepth: header?.delegationDepth ?? 0,
    agentPreset: header?.agentPreset ?? null,
    origin: header?.origin ?? null,
    title: null,
    descriptor: null,
    status: 'unknown',
    openTurn: null,
    turnCount: 0,
    stepCount: 0,
    model: null,
    tokens: { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, stepsWithUsage: 0, stepsWithoutUsage: 0 },
    currentTask: null,
    lastAssistantText: null,
    lastUserAt: null,
    lastActivityAt: null,
    lastError: null,
    pendingApprovals: [],
    approvals: [],
    toolCalls: [],
    pendingTools: {},
    files: [], // {path, tool, time}
    deliverables: [],
    todos: [],
    subagents: [],
    backgroundJobs: { active: {}, settledCount: 0 },
    activity: 'idle',
    activityDetail: null,
    llmRetries: 0,
    llmLastRetry: null,
    seq: 0,
    eventCount: 0,
    _usageByStep: new Map(),
    _filesSet: new Set(),
    _lastStepStart: null,
  };
}

function pushBounded(list, item, max) {
  list.push(item);
  if (list.length > max) list.splice(0, list.length - max);
}

function pathOfArg(args) {
  if (!args || typeof args !== 'object') return null;
  const p = args.path ?? args.file_path ?? args.filePath ?? args.file ?? args.script_path;
  if (typeof p === 'string' && p.trim()) return p.trim();
  if (Array.isArray(args.files) && args.files[0]) {
    const f = args.files[0];
    if (typeof f === 'string') return f;
    if (f && typeof f.path === 'string') return f.path;
  }
  return null;
}

function parseArgs(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string' || raw === '') return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return { _raw: raw };
  }
}

function usageKey(turn, step) {
  return `${turn}:${step}`;
}

function addUsage(p, usage, key) {
  if (!usage || typeof usage !== 'object') return;
  if (key !== undefined) {
    if (p._usageByStep.has(key)) {
      const prev = p._usageByStep.get(key);
      p.tokens.inputTokens -= prev.inputTokens ?? 0;
      p.tokens.outputTokens -= prev.outputTokens ?? 0;
      p.tokens.totalTokens -= prev.totalTokens ?? 0;
      p.tokens.cacheReadTokens -= prev.cacheReadTokens ?? 0;
      p.tokens.cacheWriteTokens -= prev.cacheWriteTokens ?? 0;
      if (!prev._counted) p.tokens.stepsWithUsage -= 1;
    }
    const u = {
      inputTokens: Number(usage.inputTokens) || 0,
      outputTokens: Number(usage.outputTokens) || 0,
      totalTokens: Number(usage.totalTokens) || ((Number(usage.inputTokens) || 0) + (Number(usage.outputTokens) || 0)),
      cacheReadTokens: Number(usage.cacheReadTokens) || 0,
      cacheWriteTokens: Number(usage.cacheWriteTokens) || 0,
      _counted: true,
    };
    p._usageByStep.set(key, u);
    p.tokens.inputTokens += u.inputTokens;
    p.tokens.outputTokens += u.outputTokens;
    p.tokens.totalTokens += u.totalTokens;
    p.tokens.cacheReadTokens += u.cacheReadTokens;
    p.tokens.cacheWriteTokens += u.cacheWriteTokens;
    p.tokens.stepsWithUsage += 1;
  }
}

function textOfBlocks(blocks, type) {
  if (!Array.isArray(blocks)) return '';
  return blocks.filter((b) => b && b.type === type && typeof b.text === 'string').map((b) => b.text).join('\n');
}

/** Apply one DSH session event to the projection. Returns a small change descriptor. */
export function applyEvent(p, event) {
  if (!event || typeof event !== 'object') return null;
  const t = event.type;
  const d = event.data ?? {};
  if (typeof event.seq === 'number' && event.seq > p.seq) p.seq = event.seq;
  p.eventCount++;
  if (typeof event.time === 'number') p.lastActivityAt = event.time;
  switch (t) {
    case 'session': {
      p.header = { ...p.header, ...event };
      p.cwd = event.cwd ?? p.cwd;
      p.createdAt = event.createdAt ?? p.createdAt;
      p.parentSession = event.parentSession ?? p.parentSession;
      p.delegationDepth = event.delegationDepth ?? p.delegationDepth;
      p.agentPreset = event.agentPreset ?? p.agentPreset;
      p.origin = event.origin ?? p.origin;
      p.id = event.id ?? p.id;
      return { kind: 'header' };
    }
    case 'session/title': {
      p.title = typeof d.title === 'string' ? d.title : p.title;
      return { kind: 'title' };
    }
    case 'subagent/descriptor': {
      p.descriptor = {
        mode: d.mode ?? null,
        provider: d.provider ?? null,
        label: d.label ?? null,
        name: d.name ?? null,
        agentProvider: d.agentProvider ?? null,
        agentModel: d.agentModel ?? null,
        agentReasoningEffort: d.agentReasoningEffort ?? d.reasoningEffort ?? null,
      };
      if (p.descriptor.agentProvider || p.descriptor.agentModel) {
        p.model = {
          provider: p.descriptor.agentProvider ?? p.model?.provider ?? null,
          model: p.descriptor.agentModel ?? p.model?.model ?? null,
          reasoningEffort: p.descriptor.agentReasoningEffort ?? p.model?.reasoningEffort ?? null,
        };
      }
      return { kind: 'descriptor' };
    }
    case 'subagent/catalog': {
      if (d.childId) {
        const existing = p.subagents.find((s) => s.childId === d.childId);
        const entry = {
          childId: d.childId,
          label: d.label ?? null,
          name: d.name ?? null,
          mode: d.mode ?? null,
          createdAt: d.childCreatedAt ?? event.time ?? null,
        };
        if (existing) Object.assign(existing, entry);
        else p.subagents.push(entry);
        return { kind: 'subagent' };
      }
      return null;
    }
    case 'model/selection': {
      if (d.provider || d.model) {
        p.model = { provider: d.provider ?? p.model?.provider ?? null, model: d.model ?? p.model?.model ?? null, reasoningEffort: d.reasoningEffort ?? null };
        return { kind: 'model' };
      }
      return null;
    }
    case 'request/header': {
      const cfg = d.header?.config;
      if (cfg && (cfg.provider || cfg.model)) {
        p.model = { provider: cfg.provider ?? p.model?.provider ?? null, model: cfg.model ?? p.model?.model ?? null, reasoningEffort: cfg.reasoningEffort ?? p.model?.reasoningEffort ?? null, maxTokens: cfg.maxTokens ?? null };
        return { kind: 'model' };
      }
      return null;
    }
    case 'request/context': {
      if (d.provider || d.model) {
        p.model = { ...(p.model ?? {}), provider: d.provider ?? p.model?.provider ?? null, model: d.model ?? p.model?.model ?? null, contextWindow: d.contextWindow ?? null };
        return { kind: 'model' };
      }
      return null;
    }
    case 'turn/start': {
      p.openTurn = d.turn ?? p.turnCount + 1;
      p.turnCount = Math.max(p.turnCount, d.turn ?? 0);
      p.status = 'running';
      p.activity = 'planning';
      p.activityDetail = '开始处理任务';
      p.lastError = null;
      return { kind: 'turn-start' };
    }
    case 'turn/end': {
      const reason = d.reason ?? {};
      p.openTurn = null;
      p.turnCount = Math.max(p.turnCount, d.turn ?? 0);
      if (reason.kind === 'completed') {
        p.status = 'completed';
        p.activity = 'submitting';
        p.activityDetail = '任务完成';
      } else if (reason.kind === 'error') {
        p.status = 'error';
        p.activity = 'error';
        const msg = reason.error?.message ?? reason.message ?? '任务失败';
        p.lastError = { message: sanitizeText(msg, 600), code: reason.error?.code ?? null, time: event.time ?? null };
        p.activityDetail = '任务失败';
      } else if (reason.kind === 'cancelled' || reason.kind === 'aborted') {
        p.status = 'cancelled';
        p.activity = 'idle';
        p.activityDetail = '任务已取消';
      } else {
        p.status = reason.kind ?? 'ended';
        p.activity = 'idle';
        p.activityDetail = reason.kind ? `结束：${reason.kind}` : '结束';
      }
      p.pendingApprovals = [];
      // Any pending tool calls are closed at turn end.
      for (const [id, pending] of Object.entries(p.pendingTools)) {
        p.pendingTools[id] = { ...pending, stale: true };
        delete p.pendingTools[id];
      }
      return { kind: 'turn-end', reason: reason.kind };
    }
    case 'step/start': {
      p.openTurn = p.openTurn ?? d.turn ?? null;
      p.turnCount = Math.max(p.turnCount, d.turn ?? 0);
      p.stepCount++;
      p.status = 'running';
      p._lastStepStart = { turn: d.turn ?? null, step: d.step ?? null };
      if (p.activity === 'idle' || p.activity === 'submitting' || !p.activity) {
        p.activity = 'thinking';
        p.activityDetail = '思考中';
      }
      return { kind: 'step-start' };
    }
    case 'step/end': {
      for (const [id, pending] of Object.entries(p.pendingTools)) {
        p.pendingTools[id] = { ...pending, stale: true };
        delete p.pendingTools[id];
      }
      return { kind: 'step-end' };
    }
    case 'assistant/attempt': {
      const stream = Array.isArray(d.stream) ? d.stream : [];
      let usage = null;
      for (const item of stream) {
        if (item?.type === 'chunk' && item.chunk?.type === 'usage' && item.chunk.usage) usage = item.chunk.usage;
        if (item?.type === 'chunk' && item.chunk?.type === 'finish') {
          const fail = item.chunk.reason?.failure;
          if (fail) {
            p.llmRetries++;
            p.llmLastRetry = { message: sanitizeText(fail.message ?? '', 400), code: fail.code ?? null, time: event.time ?? null };
          }
        }
      }
      if (usage) addUsage(p, usage, usageKey(d.turn ?? 0, d.step ?? 0));
      return usage ? { kind: 'usage' } : null;
    }
    case 'assistant/message': {
      const msg = d.message ?? {};
      const text = textOfBlocks(msg.content, 'text');
      // Reasoning blocks are private; never stored or surfaced.
      if (text && text.trim()) p.lastAssistantText = sanitizeText(text.trim(), 1200);
      if (d.usage) addUsage(p, d.usage, usageKey(d.turn ?? 0, d.step ?? 0));
      return { kind: 'assistant' };
    }
    case 'user/message': {
      const content = d.content ?? d.message?.content;
      const text = textOfBlocks(content, 'text');
      const src = d.source ?? {};
      if (src.kind === 'subagent-settled') {
        // Child finished/failed: record in activity detail, don't overwrite currentTask.
        p.lastSubagentNotice = { summary: sanitizeText(src.summary ?? text, 300), stopReason: src.stopReason ?? null, senderSessionId: src.senderSessionId ?? null, time: event.time ?? null };
        return { kind: 'subagent-settled' };
      }
      // Only genuine user input updates task/title. Runtime-injected context
      // (runtime-context / skill-catalog / time-context / system) is ignored.
      const isUser = src.kind === undefined || src.kind === 'user';
      if (isUser) {
        if (text && text.trim()) {
          p.lastUserAt = event.time ?? null;
          p.currentTask = sanitizeText(text.trim(), 600);
          if (!p.title) p.title = sanitizeText(text.trim().split('\n')[0], 60);
        }
        return { kind: 'user' };
      }
      return { kind: 'user-injected', source: src.kind ?? null };
    }
    case 'tool/call': {
      const args = parseArgs(d.arguments);
      const callId = d.callId ?? `call-${p.eventCount}`;
      const path = pathOfArg(args);
      const entry = {
        callId,
        turn: d.turn ?? null,
        step: d.step ?? null,
        name: d.name ?? 'unknown',
        args: sanitizeArgs(args, 300),
        path: path ? sanitizeText(path, 300) : null,
        time: event.time ?? null,
        status: 'running',
      };
      p.pendingTools[callId] = entry;
      pushBounded(p.toolCalls, entry, 60);
      if (path && FILE_TOOLS.has(d.name)) {
        const key = `${d.name}:${path}`;
        if (!p._filesSet.has(key)) {
          p._filesSet.add(key);
          pushBounded(p.files, { path: sanitizeText(path, 300), tool: d.name, time: event.time ?? null }, 100);
        }
      }
      // Secret references sometimes show up in shell commands; sanitize args already done.
      setActivityFromTool(p, d.name, args);
      return { kind: 'tool-call', name: d.name, callId };
    }
    case 'tool/result': {
      const msg = d.message ?? {};
      const callId = msg.toolCallId ?? d.callId ?? msg.source?.callId ?? null;
      const entry = callId ? p.pendingTools[callId] : null;
      const isError = msg.isError === true || d.error !== undefined;
      let resultText = textOfBlocks(msg.content, 'text');
      if (!resultText && d.error) resultText = d.error.message ?? JSON.stringify(d.error);
      if (entry) {
        entry.status = isError ? 'error' : 'completed';
        entry.result = sanitizeText(resultText, 300);
        entry.doneAt = event.time ?? null;
        delete p.pendingTools[callId];
      }
      if (isError) {
        p.lastError = { message: sanitizeText(d.error?.message ?? resultText ?? '工具执行失败', 600), code: d.error?.code ?? 'TOOL_ERROR', time: event.time ?? null };
      }
      if (Object.keys(p.pendingTools).length === 0) {
        if (isError) {
          p.activity = 'error';
          p.activityDetail = entry ? `${entry.name} 失败` : '工具调用失败';
        } else {
          p.activity = 'thinking';
          p.activityDetail = entry ? `${entry.name} 返回` : '工具返回';
        }
      }
      return { kind: 'tool-result', name: entry?.name ?? null, error: isError };
    }
    case 'approval/asked': {
      const item = { id: d.id ?? null, toolName: d.toolName ?? null, callId: d.callId ?? null, reason: sanitizeText(d.reason ?? '', 400), time: event.time ?? null };
      p.pendingApprovals.push(item);
      p.status = 'waiting-approval';
      p.activity = 'waiting-approval';
      p.activityDetail = item.reason || `${item.toolName ?? '操作'} 等待授权`;
      pushBounded(p.approvals, { ...item, outcome: null }, 30);
      return { kind: 'approval-asked' };
    }
    case 'approval/decided': {
      const item = p.approvals.find((a) => a.id === d.id);
      if (item) item.outcome = d.outcome ?? 'unknown';
      p.pendingApprovals = p.pendingApprovals.filter((a) => a.id !== d.id);
      if (p.pendingApprovals.length === 0 && p.openTurn !== null) {
        p.status = 'running';
        p.activity = 'thinking';
        p.activityDetail = `授权结果：${d.outcome ?? 'unknown'}`;
      }
      return { kind: 'approval-decided', outcome: d.outcome };
    }
    case 'job/registered': {
      const id = d.jobId ?? `job-${p.eventCount}`;
      p.backgroundJobs.active[id] = { jobId: id, kind: d.kind ?? null, label: sanitizeText(d.label ?? '', 160), startedAt: event.time ?? null };
      p.activity = 'running-command';
      p.activityDetail = `后台任务运行中（${p.backgroundJobs.active[id].kind ?? 'job'}）`;
      return { kind: 'job-start' };
    }
    case 'job/settled': {
      const id = d.jobId ?? null;
      if (id && p.backgroundJobs.active[id]) delete p.backgroundJobs.active[id];
      p.backgroundJobs.settledCount++;
      if (!p.openTurn) p.activity = 'idle';
      return { kind: 'job-end', status: d.status };
    }
    case 'deliverables/presented': {
      const files = Array.isArray(d.files) ? d.files : [];
      p.deliverables = files.map((f) => ({ path: sanitizeText(f.path ?? '', 300), description: sanitizeText(f.description ?? '', 200), time: event.time ?? null })).slice(0, 20);
      return { kind: 'deliverable' };
    }
    case 'todo/write': {
      const todos = Array.isArray(d.todos) ? d.todos : [];
      p.todos = todos.map((x) => ({ content: sanitizeText(x.content ?? '', 200), status: x.status ?? 'pending' })).slice(0, 30);
      if (p.activity === 'idle' || p.activity === 'thinking') {
        p.activity = 'planning';
        p.activityDetail = '更新任务计划';
      }
      return { kind: 'todo' };
    }
    case 'llm/retry': {
      p.llmRetries++;
      p.llmLastRetry = { message: sanitizeText(d.failure?.message ?? d.message ?? '', 300), code: d.failure?.code ?? d.code ?? null, time: event.time ?? null, retry: d.retry ?? null };
      return { kind: 'llm-retry' };
    }
    case 'goal/change': {
      if (d.operation === 'complete' || d.kind === 'complete') {
        if (p.activity === 'thinking') p.activity = 'submitting';
      }
      return { kind: 'goal' };
    }
    default:
      return null;
  }
}

function setActivityFromTool(p, name, args) {
  if (!name) return;
  if (DELEGATION_TOOLS.has(name)) {
    p.activity = 'coordinating';
    p.activityDetail = name === 'subagent' || name === 'subagent_fork' ? '创建子 Agent' : name === 'workflow' ? '编排并行工作流' : '调度任务';
    return;
  }
  if (FILE_TOOLS.has(name)) {
    p.activity = 'coding';
    const path = pathOfArg(args);
    p.activityDetail = path ? `修改 ${path}` : '编写代码';
    return;
  }
  if (READ_TOOLS.has(name)) {
    p.activity = 'reading';
    const path = pathOfArg(args);
    p.activityDetail = path ? `阅读 ${path}` : '阅读代码';
    return;
  }
  if (SEARCH_TOOLS.has(name)) {
    p.activity = 'research';
    p.activityDetail = name === 'skill' ? '加载技能' : '搜索资料';
    return;
  }
  if (SHELL_TOOLS.has(name)) {
    const cmd = typeof args?.command === 'string' ? args.command : '';
    const testing = /\b(test|spec|vitest|jest|pytest|npm test|node --test)\b/i.test(cmd);
    p.activity = testing ? 'testing' : 'terminal';
    p.activityDetail = testing ? '运行测试' : '运行命令';
    return;
  }
  if (BROWSER_TOOLS.has(name)) {
    p.activity = 'testing';
    p.activityDetail = '浏览器验证';
    return;
  }
  if (PLAN_TOOLS.has(name)) {
    p.activity = 'planning';
    p.activityDetail = '规划任务';
    return;
  }
  if (PRESENT_TOOLS.has(name)) {
    p.activity = 'submitting';
    p.activityDetail = '提交成果';
    return;
  }
  if (name === 'ask_user_question') {
    p.status = 'waiting-approval';
    p.activity = 'waiting-approval';
    p.activityDetail = '等待老板回答';
    return;
  }
  // Unknown tool: honest generic label.
  p.activity = 'working';
  p.activityDetail = `处理中：${name}`;
}

// 回合开着但日志超过该时长没有任何新事件：无法确认 Agent 是否仍在工作，如实降级为「状态未知」。
export const STALE_TURN_MS = 15 * 60 * 1000;

/** Serialize a projection for API consumption (strips internal maps, private fields). */
export function exportProjection(p, now = Date.now()) {
  let status = p.status;
  let activity = p.activity;
  let activityDetail = p.activityDetail;
  if (status === 'running' && p.openTurn !== null && p.lastActivityAt && now - p.lastActivityAt > STALE_TURN_MS) {
    status = 'unknown';
    activity = 'unknown';
    activityDetail = `日志超过 ${Math.round(STALE_TURN_MS / 60000)} 分钟未更新，无法确认当前状态`;
  }
  return {
    id: p.id,
    createdAt: p.createdAt,
    cwd: p.cwd,
    parentSession: p.parentSession,
    delegationDepth: p.delegationDepth,
    agentPreset: p.agentPreset,
    title: sanitizeText(p.title ?? '', 120) || null,
    descriptor: p.descriptor,
    status,
    openTurn: p.openTurn,
    turnCount: p.turnCount,
    stepCount: p.stepCount,
    model: p.model,
    tokens: { ...p.tokens },
    currentTask: p.currentTask,
    lastAssistantText: p.lastAssistantText,
    lastUserAt: p.lastUserAt,
    lastActivityAt: p.lastActivityAt,
    lastError: p.lastError,
    pendingApprovals: p.pendingApprovals,
    approvals: p.approvals.slice(-10),
    toolCalls: p.toolCalls.slice(-20),
    pendingToolCount: Object.keys(p.pendingTools).length,
    files: p.files.slice(-20),
    deliverables: p.deliverables,
    todos: p.todos,
    subagents: p.subagents,
    backgroundJobs: { active: Object.values(p.backgroundJobs.active), settledCount: p.backgroundJobs.settledCount },
    activity,
    activityDetail,
    llmRetries: p.llmRetries,
    llmLastRetry: p.llmLastRetry,
    lastSubagentNotice: p.lastSubagentNotice ?? null,
    seq: p.seq,
    eventCount: p.eventCount,
  };
}

/** Aggregate usage/token stats across projections. */
export function aggregateStats(projections) {
  const byModel = new Map();
  let tokens = 0;
  let input = 0;
  let output = 0;
  let cache = 0;
  let sessions = 0;
  let running = 0;
  for (const p of projections) {
    sessions++;
    if (p.status === 'running' || p.openTurn !== null) running++;
    tokens += p.tokens.totalTokens;
    input += p.tokens.inputTokens;
    output += p.tokens.outputTokens;
    cache += p.tokens.cacheReadTokens;
    const key = p.model?.model ?? 'unknown';
    const cur = byModel.get(key) ?? { model: key, provider: p.model?.provider ?? null, tokens: 0, sessions: 0 };
    cur.tokens += p.tokens.totalTokens;
    cur.sessions++;
    byModel.set(key, cur);
  }
  return {
    sessions,
    running,
    tokens: { total: tokens, input, output, cacheRead: cache },
    byModel: [...byModel.values()].sort((a, b) => b.tokens - a.tokens),
  };
}
