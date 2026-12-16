# 真实数据接入说明（DSH）

本文记录 Studio 观察与驱动真实 DSH Agent 的方式、事件映射、去重与异常处理、脱敏和隐私边界。对应实现：`server/log-reader.mjs`、`server/projection.mjs`、`server/registry.mjs`、`server/runner.mjs`、`server/overlay.mjs`、`server/sanitize.mjs`。

## 1. 两条真实通道

### 1.1 只读会话日志投影（观察所有会话）

- 位置：`%USERPROFILE%\.dsh\sessions\<slug>\<session-dir>\session.v4.jsonl.zstd`（`DSH_HOME` 可覆盖根目录）。
- 格式（本机实测）：首行是 `{"type":"session", ...}` 头；其后是逐事件 JSON 行。文件是**首尾相接的独立 zstd 帧**，每帧含一条或多条完整 JSON 行（实测一个 10MB 文件 254 帧 / 552 行，帧边界落在行边界上）。
- 读取：`SessionLogReader.poll()` 先 `stat` 比大小，变化才读文件；从上次已消费偏移开始切帧解码。**不会**写、截断、锁或重命名 DSH 日志。
- 增量与恢复：
  - 帧解压失败（尾帧未写完）或末帧解码文本不以 `\n` 结尾 → 该帧留待下次轮询，不推进偏移。
  - 文件比已消费偏移短 → 视为截断/轮换，重置读取器从头解析。
  - 跨帧/跨 poll 的半行保存在 `lineBuf`。
  - JSON 解析失败的行忽略（不崩溃）。
  - 纯 `.jsonl`（旧格式候选）只消费完整行。
- 会话发现：`registry.scan()` 每 1000ms 枚举所有 `<slug>/<session-dir>/`；新文件建 `SessionLogReader` 并回放已有事件；已消失文件标记 `fileGone`（记录保留，不删数据）。上限 `MAX_POLL_FILES = 5000`。
- 通知加速：SDK 运行器的 `session.event`、`session.status`、`subagent.started/finished` 等通知触发 `scheduleScan()`（120ms 合并）或立即 `registry.scan()`，让通过 Studio 运行的任务近实时入镜；其他窗口里的 DSH 会话最迟 1 秒内被轮询到。

### 1.2 DSH SDK 运行器（执行老板发布的任务）

- 命令：`<node> <dsh>/lib/bin.js --profile sdk --patch data/runtime/sdk-overlay.json`，`cwd` = 项目目录，`stdio=[pipe,pipe,pipe]`，每行一个 JSON-RPC 帧。
- 初始化：`initialize { cwd, provider, model, reasoningEffort?, approvalRequests: true, capabilities: { userQuestions: true } }` → 真实模型由所选档位决定。
- 提交任务：
  - Studio 发布：`session/prompt { sessionId: 'session-studio-<time36>-<rand5>', contentBlocks:[{type:'text', text}], timeZone? }` —— 新会话。
  - 继续既有会话：`session/prompt { sessionId: <既有真实会话 id>, contentBlocks, timeZone? }`（由 `POST /api/sessions/:id/prompt` 触发）。
- 运行器 → 宿主请求：
  - `approval/request` → 页面右上角授权卡片 → 回 `{outcome:'allowed-once' | 'rejected' | 'cancelled'}`；10 分钟未决定 → `{outcome:'cancelled'}`（fail-closed）。
  - `user-question/ask` → 提问卡片（选项/自定义回答）→ 回 `{answers:[{id, selected:[...], custom?}]}` 或 `{cancelled:true}`；10 分钟超时 `{cancelled:true}`。
  - 其它方法：JSON-RPC `-32601`。
- 宿主 → 运行器请求：`initialize`、`session/prompt`、`session/query`、`session/resume`。
- 通知：`session.event`（每个持久化事件，用于加速扫描）、`session.status`（`idle` 时 `settle` 运行器上该会话）、`subagent.started/finished`、`session.query.completed` 等。
- 运行器池：键 `cwd::routeId`；每个运行器固定一个档位；`maxRunners = max(1, runner.maxConcurrentTasks)`；空闲 10 分钟回收；停止 Studio 时 `pool.stopAll()`。
- 启动失败/异常退出：错误文本脱敏后进 `runnerError` 或 `data/logs/runner.log`；执行中退出的运行器上仍在跑的任务标 `failed / runner-exit`；Studio 重启时遗留 `running` 任务标 `failed / interrupted`。

## 2. Overlay 编译（`overlay.mjs`）

`data/runtime/sdk-overlay.json` 每次启动重写：

| Patch 项 | 配置 | 目的 |
| --- | --- | --- |
| `llm-pi-ai` | `{providers: config/providers.json.providers}` | 给 Studio 专用 `sdk` profile 提供模型服务定义（只有 env 变量名与模型信息，无密钥） |
| `agent-default-model` | 第一条路由的 `provider/model/reasoningEffort` | 默认模型 |
| `tool-subagent` / `tool-subagent-fork` | `modelSelection:true, modelDiscovery:true` | 允许主 Agent 为子 Agent 选模型 |
| `insert subagent-model-selection-settings` | `{enabled:true, allowedModels:[{provider,model}…]}` | 子 Agent 只能使用配置里列出的真实模型 |
| `approval` | `{policy:'ask'}` | 审批永远询问老板，不静默放行 |

`config/providers.json` 当前从本机 desktop profile 导出（openrouter / nvidia / opencode / amd / moe4all / strata / google 的定义）；它**不包含任何密钥值**，只有 `apiKeyEnv` 名字。`sdk` 是 DSH 自带 profile，`--patch` 叠加在上层，不修改 `~/.dsh/profiles/desktop` 或全局配置。

## 3. 事件 → 会话投影（`projection.mjs`）

| 日志事件 | 折叠出的字段/行为 |
| --- | --- |
| `session` | header：id、cwd、createdAt、parentSession、delegationDepth、agentPreset、origin |
| `session/title` | `title`（≤120 字脱敏） |
| `subagent/descriptor` | `descriptor{mode,provider,label,name,agentProvider,agentModel,agentReasoningEffort}`；若有 agentProvider/agentModel 则更新 `model` |
| `subagent/catalog` | 追加 `subagents[{childId,label,name,mode,createdAt}]` |
| `model/selection` | `model{provider,model,reasoningEffort}` |
| `request/header` | 从 `data.header.config` 取 provider/model/reasoningEffort/maxTokens |
| `request/context` | provider/model/contextWindow |
| `turn/start` | 开回合：`openTurn`、`turnCount`、`status='running'`、清 `lastError` |
| `turn/end` | 关回合；`reason.kind`：`completed`→`status=completed,activity=submitting`；`error`→`error` + `lastError{message,code,time}`；`cancelled/aborted`→`cancelled`；其它→`ended`；清空待审批与在途工具 |
| `step/start` / `step/end` | `stepCount`、`running`；`step/end` 把未闭合工具标为过期移除 |
| `assistant/attempt` | 扫描 `stream` 中 `chunk.type==='usage'` → `addUsage`；`chunk.type==='finish'` 带 `failure` → `llmRetries++` 与 `llmLastRetry` |
| `assistant/message` | 仅取 `text` 块 → `lastAssistantText`（≤1200 脱敏；**reasoning/thinking 块被丢弃**）；`usage` → `addUsage` |
| `user/message` | 仅真实用户输入（`source.kind` 为空或 `'user'`）更新 `currentTask`(≤600)/`lastUserAt`/首条作 `title`；`subagent-settled` 通知只记 `lastSubagentNotice`；运行时注入（runtime-context / skill-catalog / time-context）忽略 |
| `tool/call` | 记录 `{callId,turn,step,name,args(≤300 脱敏),path,time,status:'running'}` 到 `pendingTools` 与 `toolCalls`（≤60）；文件类工具与路径 → `files` 去重记录（≤100）；按工具类别设置活动 |
| `tool/result` | 按 `toolCallId` 闭合工具：`completed`/`error` + `result`(≤300)；错误→`lastError`；无在途工具时活动回到 `thinking`（或 `error`） |
| `approval/asked` | `pendingApprovals` 增加；`status/activity='waiting-approval'`；`approvals` 留档（≤30） |
| `approval/decided` | 从 `pendingApprovals` 移除并写 `outcome`；若回合仍开且无待审批→`running/thinking` |
| `job/registered` | `backgroundJobs.active[jobId]`；活动 `running-command`（后台任务运行中） |
| `job/settled` | 移除 active、`settledCount++`；若回合已关→`idle` |
| `deliverables/presented` | `deliverables[{path,description,time}]`（≤20） |
| `todo/write` | `todos[{content,status}]`（≤30）；活动为 idle/thinking 时改 `planning`「更新任务计划」 |
| `llm/retry` | `llmRetries++`、`llmLastRetry{message,code,time,retry}` |
| `goal/change` | `complete` 且活动为 thinking 时改 `submitting` |
| 其它事件 | 忽略（仍更新 `seq`、`eventCount`、`lastActivityAt`） |

### 工具类别 → 活动（`setActivityFromTool`）

| 类别 | 工具 | 活动 / 文案 |
| --- | --- | --- |
| 委派 | `subagent, subagent_fork, workflow, task_board_run, squads_run_member, squads_run_squad` | `coordinating`（创建子 Agent / 编排并行工作流 / 调度任务） |
| 写文件 | `write, edit, ops_edit_file, apply_patch` | `coding`（修改 <path> / 编写代码） |
| 读 | `read, grep, glob, ops_grep, ops_glob, ops_inspect_local_file, read_mcp_resource, list_mcp_resources, list_mcp_resource_templates` | `reading`（阅读 <path> / 阅读代码） |
| 检索/研究 | `web_search, web_fetch, research, domain_search, platform_search, video_search, weather, free_search_test, advanced_search, multi_search, cache_search, scholar_fulltext, scholar_citations, skill, ops_discover_tools` | `research`（搜索资料；`skill` 为加载技能） |
| 终端 | `bash, pwsh, win_bash, ops_bash, run_code, job_output, job_kill, job_list` | `terminal`（运行命令）；命令文本命中 `test/spec/vitest/jest/pytest/npm test/node --test` → `testing`（运行测试） |
| 浏览器 | `browser_navigate, browser_snapshot, browser_click, browser_type, browser_press, browser_screenshot, browser_scroll, browser_console, browser_network, browser_tabs, browser_close` | `testing`（浏览器验证） |
| 规划 | `todo_write, plan` | `planning`（规划任务） |
| 交付 | `present, deliverables_present` | `submitting`（提交成果） |
| 提问 | `ask_user_question` | `waiting-approval`（等待老板回答） |
| 其它未知工具 | 任意 | `working`（处理中：<工具名>）——不编造具体活动 |

> SDK 运行器桥接的 `approval/request`、`user-question/ask` 属于运行时请求而非日志事件：它们进入 `overview.pendingRequests` 与 SSE `request`，前端展示卡片；同时该会话的日志里通常也会有 `approval/asked` 等真实事件。

### 状态与“状态未知”

- 投影初始 `status:'unknown'`（还没看到任何回合）。
- 回合开着、日志超过 **15 分钟**（`STALE_TURN_MS`）没有任何新事件时，`exportProjection()` 把输出降级为 `status:'unknown', activity:'unknown'`，文案「日志超过 15 分钟未更新，无法确认当前状态」。内部投影不变；有新事件立即恢复真实状态。
- 内部 `status`：`unknown / running / waiting-approval / completed / error / cancelled / ended`。前端映射标签并据此显示完成勾、错误叹号、黄色待授权气泡等。

### Token 折算规则

- 只累加 usage 字段；每步以 `${turn}:${step}` 为键去重：同键的新 usage 会先减去旧值再计入新值（用于 `assistant/attempt` 与最终 `assistant/message` 的合并）；不同键各自累计；`llm/retry` 只增加重试计数与 `llmLastRetry`，不触发票据重算。
- 统计字段：`inputTokens`、`outputTokens`、`cacheReadTokens`、`cacheWriteTokens`、`totalTokens`（优先取 usage 自带的 totalTokens，缺失时为 input+output）、`stepsWithUsage`、`stepsWithoutUsage`。
- 缺失 usage 不会估算填充；详情页如实显示 0 或「未知」。

### 子 Agent 关系

- 子会话日志 header 的 `parentSession`（字符串或对象）决定 `parentSessionId`；`registry.list()` 反向建立 `children[]`。
- 父会话的 `subagent/catalog`、`subagent-settled` 用户消息等用于展示子任务标签/结果通知。
- Studio 的 `snapshots()` 自动包含已登记项目会话的所有后代（即使子会话 cwd 为空/不同）。

## 4. 脱敏（`sanitize.mjs`）

1. **已知密钥值**：`loadCredentialRefs()` 从 `~/.dsh/.credentials.yaml` 的 `refs:` 读取的值（长度 ≥ 6）加入内存集合；`sanitizeText` 会把文本中出现的整串值替换为 `***`。集合最多 500 个，仅进程内存，绝不落盘/返回/记录。
2. **模式规则**：`sk-…`、`nvapi-…`、`gh[pousr]_…`、`github_pat_…`、`AIza…`、`xox[baprs]-…`、`Bearer …`、`api_key|apikey|access_token|refresh_token|auth_token|token|secret|password|passwd|authorization` 后跟 `[:=]` 的值、PEM 私钥块内容。
3. **限长**：`sanitizeText(input, max)` 截断并加省略号；工具参数摘要 300、结果 300、任务/当前任务 600、错误 600、助手文本 1200、标题 120 等。
4. 所有经过 API 的字符串都来自已经脱敏的投影或经过 `sanitizeText` 的输入。

## 5. 隐私清单

| 数据 | 处理 |
| --- | --- |
| 模型私有推理（thinking/reasoning 块） | 不写入投影、不出现在 API 与界面 |
| 工具结果全文 | 只保留 ≤300 字脱敏摘要 |
| 源码内容 | Studio 不读取项目文件；只记录 `write/edit` 等工具事件里的文件路径 |
| API Key / Token | 只在子进程 env；不落盘、不进日志/HTTP/配置；文本中出现会被替换 |
| 会话日志原文 | 只在本机只读；不复制进 Studio 目录；通过 Studio 发布的任务日志仍写入 DSH 自己的 sessions 目录 |
| 上传 | 无任何外发逻辑；页面不加载远程资源 |
| 写操作 | Studio 自身只写自己的 `data/`；对 DSH 目录只读（除 DSH 运行时自己写它自己的日志/状态）；对项目目录只有老板发布的真实 Agent 按 DSH 规则操作 |

## 6. 适配其他 Agent 框架（未来）

当前适配层边界已经收敛在三个地方：`log-reader.mjs`（读原始记录）、`projection.mjs`（折叠为统一投影）、`runner.mjs`（执行/控制）。新增平台时可实现同样的投影字段集合（`id,status,activity,activityDetail,model,tokens,toolCalls,files,deliverables,todos,parentSessionId,children…`）与运行器接口，前端与 HTML/SSE 层不需要改。
