# 架构说明（DSH 版）

## 1. 设计目标与约束

| 目标 | 落实方式 |
| --- | --- |
| 真实数据驱动 | 员工 = 真实 DSH 会话；状态/工具/文件/Token/审批来自 DSH 会话日志与 SDK 通知 |
| 工作室本身零 Token | 前端动画、寻路、昼夜、统计、经验值纯本地；没有任何“为了动画而调用模型”的路径 |
| 不伪造能力 | 不支持的操作禁用并说明原因；未知状态如实显示；失败任务如实标记失败 |
| 零第三方依赖、长期可维护 | Node 内置模块 + 原生浏览器 ESM/Canvas；无构建链、无数据库、无微服务 |
| 本地与隐私 | 只监听 127.0.0.1、Host 校验、只读日志、密钥只进子进程 env、脱敏投影 |
| 解耦 | 日志读取 / 投影 / 注册表 / 运行器 / HTTP / 前端各自单文件；前端只消费统一快照 |

## 2. 组件图

```
┌──────────────────────────── DSH 安装（只读使用）────────────────────────────┐
│  ~/.dsh/sessions/**/session.v4.jsonl.zstd      dsh/lib/bin.js (--profile sdk) │
│  ~/.dsh/.credentials.yaml (refs)               → stdio JSON-RPC               │
└───────────┬──────────────────────────────────────────────┬──────────────────┘
            │ fs 只读增量                                  │ child_process
            ▼                                              ▼
  log-reader.mjs ──▶ registry.mjs ──▶ projection.mjs   runner.mjs (SdkRunner / RunnerPool)
  (zstd 帧/增量)     (会话表/父子)      (事件折叠)        (initialize/session/prompt, 审批/提问桥)
            │                 │                            │
            └────────┬────────┴──────────────┬─────────────┘
                     ▼                       ▼
              index.mjs（HTTP 127.0.0.1:7731, REST + SSE）
              store.mjs（data/studio-state.json）  overlay.mjs（data/runtime/sdk-overlay.json）
                     │  SSE / REST / 静态文件
                     ▼
              web/  app.js ── scene.js（等距 12 房间） ── characters.js（Q 版角色、寻路）
                    └── demo.js（演示数据，隔离）
```

## 3. 模块职责

### 3.1 `server/log-reader.mjs`
- `discoverSessionFiles(sessionsDir)`：遍历 `sessions/<slug>/<session-dir>/`，按优先级找 `session.v4.jsonl.zstd`、`session.v3.jsonl.zstd`、`session.v4.jsonl`、`session.v3.jsonl`；跳过非会话目录；返回 `{file, slug, dirName, format}`。
- `SessionLogReader(file)`：EventEmitter。`poll()` 读文件大小；首次/变更时增量读；zstd 日志用魔数 `28 B5 2F FD` 切帧、`zstdDecompressSync` 逐帧解压；纯 `.jsonl` 日志只消费完整行。首条 `type:'session'` 行作为 header 触发 `header`；其余 JSON 行触发 `events`。**未写完的尾帧**（解压失败，或末帧解码文本不以换行结尾）从该帧起点回退、下次轮询重试；文件变小（截断/重写）重置全部状态；按行缓冲处理跨帧事件。
- 不写文件、不改 DSH 目录。

### 3.2 `server/projection.mjs`
- `emptyProjection(header)` 建立投影：`id, createdAt, cwd, parentSession, delegationDepth, agentPreset, title, descriptor, status, openTurn, turnCount, stepCount, model, tokens, currentTask, lastAssistantText, lastUserAt, lastActivityAt, lastError, pendingApprovals, approvals, toolCalls, files, deliverables, todos, subagents, backgroundJobs, activity, activityDetail, llmRetries, …`。
- `applyEvent(p, ev)` 按事件类型折叠（分派表见 `docs/DATA-INTEGRATION.md`）。未知事件忽略但记 `seq`。
- 活动（`activity`）由真实状态推导：待审批 → `waiting-approval`；未开回合且最近完成/错误/取消 → `completed`/`error`/`cancelled`；开回合中由当前工具类别映射到 `reading/research/coding/planning/terminal/testing/submitting/coordinating` 等，**未知工具一律 `working`（处理中）**；日志长时间不更新而回合仍开着 → `unknown`。
- `exportProjection(p)` 输出给 API 的安全副本：截断文本、脱敏、不包含任何私有推理块。
- `aggregateStats(ps)`：`byModel` 全量统计（见限制）。

### 3.3 `server/registry.mjs`
- 启动全量扫描一次（`start(intervalMs)`），之后定时增量。
- 每个会话记录 `{projection, reader, file, slug, dirName, order, lastEventAt, fileGone}`。
- 事件 `session`（会话状态有变化）、`event`（细粒度）、`scan`。
- `list()` 生成快照数组并计算 `parentSessionId` / `children`（父子关系只来自日志里的 `parentSession` 与 `subagent/catalog` 等真实字段）。
- `MAX_POLL_FILES = 5000`。

### 3.4 `server/runner.mjs`
- `SdkRunner`：`spawn(process.execPath, [bin, '--profile', <profile>, '--patch', overlay])`，`cwd=项目目录`，stdio JSON-RPC（每行一个 JSON）。`initialize` 参数：`{cwd, provider, model, reasoningEffort?, approvalRequests:true, capabilities:{userQuestions:true}}`。之后 `session/prompt` / `session/query` / `session/resume`。
- 服务端请求处理：`approval/request` → 触发 `approval` 事件并等待老板决定（`allowed-once | rejected | cancelled`），10 分钟超时回 `cancelled`；`user-question/ask` → 触发 `question`，超时回 `{cancelled:true}`；其它未知方法回 JSON-RPC `-32601`。
- 通知转发：`session.event`、`session.status`、`subagent.started/finished`、`session.query.completed` 等。
- 日志：`data/logs/runner.log`（脱敏后）。
- `RunnerPool`：按 `cwd::routeId` 复用；LRU 淘汰空闲运行器；`find(sessionId)` 找正在执行该会话的运行器；`sweep()` 回收空闲 10 分钟的运行器；`stopAll()` 在退出时结束全部子进程。
- `loadCredentialRefs()` 只解析 `refs:` 段（值加进脱敏表，作为子进程 env 传入）。

### 3.5 `server/overlay.mjs`
- `loadStudioConfig()`、`loadProviders()`、`routeList(cfg)`、`buildOverlay(cfg, prov)`、`writeOverlay(cfg, prov)`。
- Patch 项：
  1. `llm-pi-ai`：`{providers}`（来自 `config/providers.json`）。
  2. `agent-default-model`：第一条路由。
  3. `tool-subagent` / `tool-subagent-fork`：开 `modelSelection`、`modelDiscovery`。
  4. `insert subagent-model-selection-settings`：`{enabled:true, allowedModels:[{provider,model}…]}`（全部路由去重）。
  5. `approval`：`policy:'ask'`（强制）。
- 输出 `data/runtime/sdk-overlay.json`，每次启动重写。

### 3.6 `server/store.mjs`
- 载入/保存 `data/studio-state.json`，结构 `{projects:[], appearance:{}, tasks:[], settings:{}}` + `nextId(prefix)`。
- 防抖保存（150ms），写入 `studio-state.json.tmp` 再 rename，避免半写；`flush()` 同步落盘用于退出与启动对账。

### 3.7 `server/index.mjs`
- 装配与路由（完整列表见 README §2 与下文 §5）。
- `projectForCwd(cwd)`：已登记且未归档项目中，绝对路径前缀匹配最长者；子目录也归属。
- `snapshots()`：只含已登记项目下的会话 + 这些会话的后代（即使 cwd 未知）；每个附 `projectId, projectName, appearance, pendingRequests`。
- 任务生命周期：`createTask` 并发检查（正在使用的运行器数 ≥ 上限即报错）→ 分配运行器 → `session/prompt` → 写 `tasks`；之后状态**只由日志投影** `syncTaskFromSession` 推进。
- 启动对账：遗留 `running` 任务 → `failed / interrupted`；运行器退出事件 → 其上未完成任务 `failed / runner-exit`。
- 审批桥：`pool.on('approval'|'question')` → `pendingRequests` + `decideHook` → `broadcast('request')`；`decideRequest` 回包并清理。
- SSE：`snapshot` 首帧 + 各类增量事件；15 秒心跳。

### 3.8 `web/`
- `app.js`
  - 状态 `S`、`api()`、`connectSSE()`、`loadAll()`。
  - 相机：`fitCamera/worldToScreen/tileToScreen/zoomAt`，拖拽与滚轮。
  - 演员：`syncActors()` 取可见会话中“忙碌或 3 小时内活跃或演示”的，按忙碌/最近活跃排序截断 `maxVisibleCharacters`；`computeTarget()` 按活动选房间与工位或休息区；`findPath` 在带阻挡的等距网格上寻路；`updateActors` 按 dt 沿路径移动；空闲角色周期换休息位。
  - 绘制：`draw()` 背景 → 地板 → 家具（按深度）→ 夜间色调 → 角色（屏幕空间，名字清晰）→ 水印；`frame()` 低性能限帧。
  - UI：名册、任务队列、请求卡片、详情（信息/资源/工具/文件/错误/成果/待办/审批/外观编辑/继续指令）、四个弹窗（任务、项目、模型分工、设置）、toast 与本地提示音。
- `scene.js`：12 房间布局、地板配色纹理、家具类型（desk 电脑桌、whiteboard 白板、shelf 书架、rack 机柜、sofa 沙发、coffee 咖啡机、fridge、easel 画架、printer、bugboard、checklist、snack、tv、plant、rug、chair、table 等）与动画（屏幕闪烁、服务器指示灯等纯本地时间函数）。
- `characters.js`：`inferDepartment()` 关键词规则、`defaultLook()` 稳定外观、`drawCharacter()` 分层绘制（阴影/腿/身体/手臂/头/发/五官/腮红/配饰/状态气泡/名牌/选中圈）、`drawStateIcon()` 状态气泡、`findPath()`/`setBlockedCells()`。
- `demo.js`：`makeDemoSessions()` 生成 12 个演示角色（带 `_demo:true`、`appearance` 名称如阿橘/蓝图/探针…），`tickDemo()` 每 3 秒在本地推进演示状态；不调用任何真实 API。

## 4. 状态机（员工）

```
          ┌────────────── turn/start ──────────────┐
          ▼                                        │
待命 idle ──▶ working(处理中) ──tool/call──▶ reading / research / coding / planning /
   ▲             │                            terminal / testing / submitting / coordinating
   │             │ approval/asked             │ tool/result → 回到 working 或下一个工具
   │             ▼                            │
   │        waiting-approval ──决定──▶ 继续/取消
   │             │
   │        turn/end: completed ──▶ completed ──(无新回合)──▶ idle → 休息区
   │                 error     ──▶ error（错误图标，保留至下一回合或新活动）
   │                 cancelled ──▶ cancelled
   └── 日志长时间未更新且回合仍开 ──▶ unknown（状态未知）
```

- 运行中会话若日志太久没更新（由投影判定）会显示 `unknown`，不假装还在处理。
- 休息区动画（走动、换座）是前端本地行为，不代表任何工作动作。

## 5. HTTP/SSE 接口

| 方法 | 路径 | 请求 | 响应/说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | — | `{ok,name,version,pid,uptimeSec,mode:'live'}` |
| GET | `/api/overview` | — | 全局概览（会话数、活跃、待审批、错误、可见 Token、项目、设置、档位、运行器状态、待处理请求、最近任务） |
| GET | `/api/sessions` | — | `{sessions:[投影+装饰]}`（仅已登记项目范围内） |
| GET | `/api/sessions/:id` | — | `{session}`；不存在 404；不属于已登记项目 403 |
| GET | `/api/events` | — | SSE：`snapshot`、`session`、`event`、`task`、`request`、`request-done`、`runner`、`appearance`、`settings`、`projects`、`refresh` |
| POST | `/api/tasks` | `{projectId?, routeId?, prompt, timeZone?}` | `{task, sessionId}`；并发超限/未知档位/空内容 → 400 |
| POST | `/api/sessions/:id/prompt` | `{text, routeId?}` | `{sessionId, queued:true}`（真实恢复/继续会话） |
| POST | `/api/projects` | `{name, cwd, color?}` | `{project}` |
| PATCH | `/api/projects/:id` | `{name?, archived?, color?}` | `{project}` |
| POST | `/api/appearance` | `{sessionId, appearance:{name?,department?,outfitType?,hairStyle?,accessory?,outfit?,hair?,skin?,color?}}` | `{sessionId, appearance}` |
| POST | `/api/settings` | `{muted?, defaultLowPerformance?, reduceMotion?, maxVisibleCharacters?}` | `{settings}` |
| POST | `/api/requests/:id/decide` | approval：`{outcome:'allowed-once'\|'rejected'\|'cancelled'}`；question：`{answers:[{id,selected[],custom?}]}` 或 `{cancelled:true}` | 结果或 400「该请求已结束或不存在」 |
| GET | `/api/policy` | — | 档位、活动档位、并发上限、运行器状态 |
| POST | `/api/policy/active` | `{routeId}` | `{activeRouteId}`（只影响内存中的默认档位，重启恢复第一条） |
| GET | `/*` | — | `web/` 静态文件（`/` → index.html） |

所有接口校验 `Host` 头必须是 `127.0.0.1` / `localhost` / `[::1]`（带或不带端口），否则 403。

### SSE 事件载荷
- `snapshot`：`{sessions:[…], overview:{…}}`
- `session`：单个装饰后会话对象（前端按 id 合并）
- `event`：`{sessionId,type,time,activity,activityDetail,status,tool}`（仅活动变化或 `tool/*`、`approval/*` 事件时发出）
- `task`：任务对象（新建/终态）
- `request`：新的待处理请求；`request-done`：`{id,outcome}`
- `refresh`：每次扫描后的轻量刷新信号；`runner`：运行器退出信息
- `appearance` / `settings` / `projects`：设置变更

## 6. 持久化与状态恢复

- `data/studio-state.json`：项目、外观、任务、设置。重启后恢复；重启时仍在 `running` 的任务标记为 `failed/interrupted`。
- `data/runtime/sdk-overlay.json`：启动时由配置生成。
- `data/logs/runner.log`、`data/server.log`、`data/server.err.log`、`data/studio.pid`。
- 会话历史/投影**不落 Studio 磁盘**——每次从 DSH 日志重建，所以 Studio 与 DSH 数据不会出现两份真相。
- 导出：备份 `data/studio-state.json` + `config/` 即可（暂无“一键导出”按钮，见限制）。

## 7. 性能

- 日志扫描 1s 周期、只在文件 size 变化时读增量；SDK `session.event` 触发 120ms 合并扫描。
- SSE 只在变化时推送；前端在 `frame` 里按 `maxVisibleCharacters` 截断绘制；低性能约 13fps 并减少背景装饰；减弱动画关闭摇摆/眨眼/随机走动。
- 静态资源无外部请求；无图片/字体下载。
- Studio 自身不调用模型；唯一的模型调用来自你发布/继续的真实任务。

## 8. 扩展点（建议路线）

1. **事件适配器接口**：把 `projection.mjs` 的 `applyEvent` 与 `log-reader.mjs` 抽象成 `AgentAdapter`（`discover()`, `read()`, `project()`），为其它 Agent 框架提供第二实现。
2. **Orchestrator 任务图**：在 server 侧维护依赖 DAG、Worktree 隔离、文件所有权/冲突检测，再把派发到不同路由的运行器；需要 DSH SDK 提供中断/取消接口后再开放取消。
3. **模型自动路由**：基于任务复杂度/风险/上下文/并发/Token 的策略在 server 侧实现，并用 `escalateAfterRetries` 驱动重试升级。
4. **Git 集成**：只读 `git status/diff --stat`（按会话 cwd，带超时与路径校验）显示在员工详情。
5. **DSH Plugin/Skill 封装**：见 `skill/agent-studio/SKILL.md`；后续可做成 DSH 插件在 GUI 里打开 Studio。
