# AGENTS.md — AI Agent Studio（DSH 版）维护手册

本文件写给之后接手这个仓库的 Agent 与开发者：先读这里，再改代码。核心原则只有一句：**界面上一切“正在发生的事”都必须能追溯到真实的 DSH 会话日志 / SDK 事件，装饰只能是装饰，并且不能额外调用模型。**

## 1. 项目定位

- 本地运行的“Q 版多智能体虚拟工作室”：把 DeepSeek Harness（DSH）的真实会话投影为等距 2.5D 办公室里的 Q 版员工。
- 主要使用场景：用户在 Windows 上开着 DSH 干活（或直接在工作室内发布任务），同时打开 http://127.0.0.1:7731 看“公司”运转、检查员工详情、处理授权/提问。
- 零第三方运行时依赖：仅 Node.js 内置模块 + 原生浏览器 ESM/Canvas。**不要为了小功能引入 npm 包或前端构建链。**

## 2. 运行与测试

```powershell
node server/index.mjs                         # 前台启动（默认 127.0.0.1:7731）
node scripts/check-env.mjs                    # 只读环境自检（node / DSH bin / profile / 会话数）
npm test                                      # node --test "tests/**/*.test.mjs"（21 用例）
powershell -ExecutionPolicy Bypass -File scripts/start.ps1 -NoBrowser   # 后台启动
powershell -ExecutionPolicy Bypass -File scripts/stop.ps1
```

- 测试必须隔离：`tests/api.test.mjs` 用临时 `STUDIO_DATA_DIR`、`DSH_HOME`、`STUDIO_PORT(0)` 和 `DSH_BIN` 指向 `tests/fixtures/fake-sdk.mjs`；**任何测试都不得读写真实 `~/.dsh` 或仓库 `data/`**。
- 不要提交/推送 git（除非用户明确要求）；不要在 `data/` 里手改运行时状态；不要提交 `data/`、`.scratch/` 之类的运行时/草稿产物。
- 改 `config/studio.json`、overlay 或 `server/index.mjs` 的顶层逻辑后，需要重启 Studio 才生效；改 `web/` 静态文件刷新页面即可（`cache-control: no-cache`）。

## 3. 架构总览

```
DSH 会话日志 (~/.dsh/sessions/<slug>/<dir>/session.v4.jsonl.zstd)
        │ 只读、逐 zstd 帧增量
        ▼
log-reader.mjs ──(header, events)──▶ registry.mjs ──▶ projection.mjs (applyEvent → 会话投影)
                                         │ list() 快照              ▲
                                         ▼                         │ 同一批事件也由 SDK 通知触发加速扫描
index.mjs (HTTP/SSE, 127.0.0.1) ◀── runner.mjs (dsh --profile sdk, JSON-RPC stdio)
        │  SSE: snapshot/session/event/task/request/...     ▲ 审批/提问桥
        ▼                                                    │
web/app.js + scene.js + characters.js + demo.js     老板在浏览器里决策 / 发布任务
```

- `server/index.mjs` 是唯一进程入口：装配 store / registry / runner pool，提供 REST + SSE，并托管 `web/` 静态文件。
- `server/registry.mjs`：每 1000ms 扫一次 `~/.dsh/sessions`（`MAX_POLL_FILES = 5000`，不要调小——真实用户已有 404+ 会话且会增长），发现新文件即建 `SessionLogReader`，增量事件喂给 `applyEvent`；维护 `parentSessionId → children`、`stats()`。SDK 的 `session.event` 通知会把扫描合并到 120ms 后触发（`scheduleScan`）。
- `server/projection.mjs`：纯函数式折叠（`emptyProjection(header)` / `applyEvent(p, ev)` / `exportProjection(p)`）。这是事件适配层的核心，**新增 DSH 事件类型时先改这里并补 `tests/projection.test.mjs`**。
- `server/runner.mjs`：`SdkRunner` 负责一个 `dsh --profile sdk --patch <overlay>` 子进程的 JSON-RPC；`RunnerPool` 以 `cwd::routeId` 为键复用运行器（LRU、空闲 10 分钟回收、`maxRunners = max(1, runner.maxConcurrentTasks)`）。`approval/request` 与 `user-question/ask` 是运行时→宿主的请求，由 pool 转成事件交给 `index.mjs`，老板决定后回包；**超时 10 分钟 fail-closed**（取消/拒绝）。
- `server/overlay.mjs`：读取 `config/studio.json` + `config/providers.json`，生成 DSH patch 列表写 `data/runtime/sdk-overlay.json`：providers、默认模型、`tool-subagent`/`tool-subagent-fork` 开 `modelSelection`/`modelDiscovery`、插入 `subagent-model-selection-settings.allowedModels`（配置里全部路由）、**强制 `approval.policy = 'ask'`**。
- `server/store.mjs`：`data/studio-state.json`，防抖 + 原子写（tmp→rename）。结构：`{projects, appearance, tasks, settings}`（另有 `nextId`）。
- `server/sanitize.mjs`：密钥值（仅内存）与模式脱敏、长度截断。所有会离开服务端进程或写入持久化文件的文本都应过一遍 `sanitizeText`/`sanitizeArgs`。
- `web/scene.js`：等距场景常量与绘制（`TILE_W=72, TILE_H=36`，`DEPARTMENTS`（12 个：boss,hq,architect,research,dev,qa,review,design,meeting,docs,ops,lounge）、`ROOMS`、`FURNITURE`、`SPOTS`、`iso()`、`drawFloor`、`drawFurniture`、`furnitureListFor`）。
- `web/characters.js`：`defaultLook(session)` / `inferDepartment(session)`（关键词推断，可被 `appearance` 覆盖）/ `drawCharacter`（Q 版程序化绘制、状态气泡、配饰）/ 寻路（`setBlockedCells`、`findPath` 在 BFS/A*）。
- `web/app.js`：全局 `S`、SSE 连接、相机、演员调度（`syncActors`/`computeTarget`：忙碌者去对应部门工位，空闲者去休息区）、详情/弹窗/设置/请求卡片渲染。**所有角色位置与动画只由 `s.activity`/`s.status`/`s.pendingApprovals` 驱动**。
- `web/demo.js`：演示数据工厂 `makeDemoSessions()` 与 `tickDemo()`，纯本地、明确标记 `_demo`，不进入任何真实 API 写入路径。

## 4. 关键技术决策（改之前先理解为什么）

1. **日志是事实来源，SDK 通知只是加速器。** 任务完成状态只认日志里的 `turn/end`（`syncTaskFromSession`），不认运行器的内存状态；运行器异常退出或 Studio 重启留下的 `running` 任务在启动对账时被标为 `failed`（`outcome: 'runner-exit' | 'interrupted'`），绝不假装还在跑。
2. **凭据只进子进程环境。** `loadCredentialRefs()` 解析 `~/.dsh/.credentials.yaml` 的 `refs:`，值加入 `sanitize` 屏蔽表并传给子进程 `env`；不写盘、不进 HTTP、不进日志、不进配置。`config/providers.json` 只有环境变量名。
3. **不伪造 DSH 能力。** 当前 SDK 没有 turn-interrupt/steer，所以 UI 的“取消/暂停”按钮是禁用的并写明原因；没有自动复杂度评估与自动升级模型（`escalateAfterRetries` 只是配置占位）；没有 Git Diff、没有结构化测试结果；这些都在 `docs/LIMITATIONS.md` 如实列出。新增功能若某天被 DSH 支持，先更新 `runnerStatus().capabilities`，再改 UI。
4. **模型档位是真实覆盖，不是标签。** 每次 `pool.acquire(cwd, routeId, route)` 新建 `SdkRunner` 时，`initialize` 带 `provider/model/reasoningEffort`；同一运行器固定一个档位。改档位策略只改 `config/studio.json`，**不要把模型名/并发写死到 JS 里**。
5. **部门/工位是展示推断，不是调度。** `inferDepartment` 依据 `appearance.department` 覆盖 → 会话标题/任务/子 Agent label/预设的关键词 → 子 Agent 默认 dev、主会话默认 hq。它只决定角色外观和去哪个房间；不要让它影响任务执行。
6. **提示词隐私。** 投影只保留用户/助手可见文本摘要、工具名与参数摘要、usage、交付物、待办、审批摘要；`thinking/reasoning` 等私有推理不投影、不出现在详情。
7. **zstd 日志解析细节。** Node 的 `zstdDecompressSync` 只解首帧，所以 `log-reader.mjs` 用魔数 `28 B5 2F FD` 切帧逐帧解；最后半帧解压失败要回退到帧起点等下次；文件变小视为截断/重建并重置；事件行可能跨帧，要保留行缓冲。改动后必须跑 `tests/log-reader.test.mjs`。
8. **Token 折算按 `turn:step` 去重。** 同键新 usage 先减去旧值再计入（`assistant/attempt` 与最终 `assistant/message` 合并）；`assistant/attempt` 的 `stream` 中 `chunk.type==='usage'` 与 `assistant/message.data.usage` 都要识别；`totalTokens` 优先取 usage 自带值，缺失时为 input+output。`stepsWithoutUsage` 只统计，不要用估算填充它。
9. **SSE + 快照。** 首连推 `snapshot {sessions, overview}`；之后细粒度事件 `session/event/task/request/request-done/...`。前端收到 `snapshot` 整体替换 `S.sessions`；收到 `session` 按 id 替换/追加（`overview.sessions` 等统计以重新 `loadAll`/`snapshot` 为准）。`renderDetail` 在用户正在输入/选择时不重建 DOM。
10. **演示模式完全在前端隔离。** `setDemo(true)` 清空 `S.actors`、用 `makeDemoSessions()` 替换数据源、禁用发布任务、显示横幅/水印；`_demo` 会话的保存按钮禁用；退出演示后重新 `loadAll()`。
11. **Windows 一键脚本。** `Start-Process` 后台启动 node，健康检查 `/api/health`；`stop.ps1` 先按 pid 文件再按端口归属 + 命令行特征结束 Studio 与它拉起的 `--profile sdk` 子进程。不要改回会阻塞控制台的同步启动方式。日志写 `data/server.log` / `data/server.err.log`。
12. **生命周期跟随 DSH（`config.studio.server.followDsh`，默认 true）。** 开启时：启动前 start.ps1 预检查 + server/index.mjs 启动时兜底，DSH 桌面进程（`DeepSeek Harness.exe`）不存在则拒绝启动；运行中每 5 秒 `tasklist` 探测，DSH 退出则停运行器→落盘→删 pid→exit(0)。探测失败视为"还在运行"，不要改成失败即退出（会误杀）。想独立常驻就把 followDsh 设为 false。

## 5. 已知薄弱点 / 注意

- `registry` 扫描是同步读文件（在事件循环里）；目前 400+ 会话、秒级增量可接受，但若会话量/日志量爆炸式增长，应改为异步批读或分层（最近活跃全量解析、冷会话懒加载），并保持 `stats`/`snapshots` 语义。
- `overview().byModel` 目前来自 `registry.stats()` 的全量会话，未按已登记项目过滤（前端暂未使用）；要做模型使用统计面板时先按 `snapshots()` 汇总。
- `syncTaskFromSession` 在会话完成瞬间把任务置为终态；若某任务在 `session/prompt` 成功返回前就被日志投影到（极短任务），`createTask` 写入的 `running` 记录可能覆盖终态——改这里时加一个按 `sessionId` 从投影回填终态的保护，并补集成测试。
- `web/app.js` 的 `applySettings()` 是空实现（设置在各绘制/更新函数里直接读 `S.settings`）；新增设置项时确认实时生效路径。
- 详情面板里「子 Agent 列表」直接显示短 id；如需可读名称，在投影里补 label 再改渲染。
- 演示模式下「发布任务/项目/模型分工切换」被禁用并提示；不要为了演示方便让它们绕过真实 API。
- 本次交付附近有一次真实的 Studio 任务执行结果：根目录 `smoke-test.txt` 是员工（session-studio-…）按老板指令创建的产物，可作为端到端冒烟证据，不是测试 fixture。

## 6. 变更检查清单

改后端：`node --check server/*.mjs` → `npm test` → 起服务后 `curl http://127.0.0.1:7731/api/health`、`/api/overview`、`/api/sessions`。
改前端：`node --check web/app.js` → 打开 http://127.0.0.1:7731 看控制台无报错、截图，分别验证真实模式、员工详情、发布任务弹窗、演示模式及退出。
改文档：`docs/VERIFICATION.md` 记录新的可复现验证命令与结果，不要写没有跑过的结论。
