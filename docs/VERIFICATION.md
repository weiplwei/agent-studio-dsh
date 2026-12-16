# 验证记录

验证日期：2026-12-16（America/Whitehorse 本地时间；日志时间为 UTC）。环境：Windows，Node v24.17.0（`zlib.zstdDecompressSync` 可用），DSH 安装路径见下。所有命令在仓库根目录 `D:\AI\AI Agent Studio` 执行。

## 1. 环境自检（只读）

```
> node scripts/check-env.mjs
AI Agent Studio (DSH) environment check
----------------------------------------
  [OK]   Node 24.17.0 (zstd supported: true)
  [OK]   DSH bin: C:\Users\Pika\AppData\Local\Programs\DeepSeek Harness\resources\app\dsh\node_modules\@deepseek-ai\dsh\lib\bin.js
  [OK]   Credentials file present (8 refs: OPENROUTER_API_KEY, NVIDIA_API_KEY, OPENCODE_API_KEY, AMD_API_KEY, TAVILY_API_KEY, MOE4ALL_API_KEY, STRATA_API_KEY, GOOGLE_API_KEY)
  [OK]   DSH session logs: 410 found under C:\Users\Pika\.dsh\sessions
  [OK]   Configured model routes (3):
         - architect: amd/DeepSeek-V4.1-Flash (high)
         - worker: amd/GLM-5.3-Flash (medium)
         - scout: amd/GLM-5.3-Flash (low)
  [OK]   Studio server is already running on 127.0.0.1:7731 (sessions=6, active=1, tasks=1)
  [INFO] git version 2.55.0.windows.3 (not required by the studio; file changes are read from real tool events).
```

说明：输出只列出凭据的**环境变量名**，不打印值；`refs` 值仅在内存中用于脱敏与子进程环境。

## 2. 自动化测试

```
> npm test
ℹ tests 21
ℹ pass 21
ℹ fail 0
```

用例清单（21）：

- `api.test.mjs`（1）：拉起真实 `server/index.mjs`（临时数据目录、`STUDIO_PORT=0`、`DSH_HOME` 指向临时目录、`DSH_BIN` 指向 `tests/fixtures/fake-sdk.mjs`），覆盖 Host 头校验、保存设置与重启后持久化、发布任务、运行器真实审批/提问桥接与决定、任务由日志投影推进到终态、并发上限拒绝、未知档位拒绝。**不触碰真实 `~/.dsh` 与仓库 `data/`。**
- `log-reader.test.mjs`（6）：多帧增量解码；未写完尾帧回滚重试；截断/轮换重置；无换行尾帧 hold back；嵌套目录发现（v4 zstd）；纯 `.jsonl` 只消费完整行并保留半行。
- `overlay.test.mjs`（4）：从配置路由 + providers 生成 DSH SDK overlay（默认模型、subagent 模型发现、`approval.policy='ask'`）；路由引用的模型必须存在于 providers；providers 只含 env 引用不含密钥；空路由仍生成合法 patch。
- `projection.test.mjs`（8，其中 1 项是 sanitize）：真实用户消息设置任务/标题、忽略注入上下文；完整生命周期（turn/start、模型、工具调用/结果、授权、usage 去重、完成）；工具错误与失败回合标 error 且错误脱敏；取消回合与未知工具诚实显示「处理中」；子 Agent 目录、待办、交付物、后台任务、重试计数；15 分钟无日志事件的进行中回合输出为 `unknown`（新事件后恢复）；注册密钥值/常见 token 模式（`sk-`/`Bearer` 等）/PEM 私钥块脱敏与长度截断；`aggregateStats` 汇总。
- `runner.test.mjs`（2）：`initialize` 携带所选真实路由，审批/提问转发给老板并按 `allowed-once`/`rejected`/回答回包；RunnerPool 按 `cwd::routeId` 复用、跟踪活跃会话、干净停止。

> 合计：1 + 6 + 4 + 8 + 2 = 21 个 `test(...)`，分布在 5 个测试文件。

## 3. 真实端到端任务（通过 Studio 发布 → DSH 执行 → 日志回收）

在 Studio 的「发布任务」弹窗中向项目 `AI Agent Studio` 提交（档位 architect = `amd/DeepSeek-V4.1-Flash / high`）：

> 请只做一件小事：在项目根目录创建文件 smoke-test.txt，里面写一行字：hello from DSH Agent Studio。不要修改任何其他文件。完成后用一句话汇报。

结果（`data/studio-state.json`）：

```json
{"id":"t-mxq6vqsk-n1bs","sessionId":"session-studio-mxq6vplv-7mdq3","status":"completed","outcome":"completed","routeId":"architect"}
```

- 任务耗时约 20.5 秒（createdAt 1797429106532 → finishedAt 1797429127053）。
- 产物 `smoke-test.txt` 内容：`hello from DSH Agent Studio`（28 字节）。
- 对应真实 DSH 会话 `session-studio-mxq6vplv-7mdq3` 被日志投影为：`status=completed`，`model=DeepSeek-V4.1-Flash (amd)`，`reasoningEffort=high`，`turns=1, steps=2`，Token 26,694（输入 13.4k / 输出 221 / 缓存读 13.1k 左右，界面显示 26.7k），最近公开输出为“已在项目根目录创建 [smoke-test.txt] … 文件内容为 “hello from DSH Agent Studio”，未修改其他任何文件…”。
- 该会话的 `turn/end` 经 SDK 通知触发扫描后进入投影，任务终态由 `syncTaskFromSession` 从日志推进（不是运行器自报）。

## 4. HTTP 接口抽查（运行中的服务）

```
> curl http://127.0.0.1:7731/api/health
{"ok":true,"name":"dsh-agent-studio","version":"0.1.0","pid":17568,"uptimeSec":11,"mode":"live"}

> curl http://127.0.0.1:7731/api/policy
active=architect; maxConcurrentTasks=2;
runner.capabilities={cancel:false, steer:false, setPermissionMode:true, dynamicModelSelect:true};
routes=[architect:DeepSeek-V4.1-Flash/high, worker:GLM-5.3-Flash/medium, scout:GLM-5.3-Flash/low]

> curl http://127.0.0.1:7731/api/overview
sessions=6, active=1, waitingApproval=0, errors=0, tasks=1,
tokens={total:50564231, input:1492418, output:627525, cacheRead:48444288},
runner.available=true
```

`/api/sessions` 当时返回 6 条（项目匹配 + 真实 Studio 冒烟会话 + 更早的 scratch 冒烟会话），例如当前正在写这份文档的 DSH 会话被投影为 `running / terminal / deepseek-flash / cwd=D:\AI\AI Agent Studio`——它此刻确实在执行终端命令。

## 5. 浏览器实测（Chrome，通过浏览器工具，1280×800）

| 步骤 | 结果 |
| --- | --- |
| 打开 http://127.0.0.1:7731/ | 标题「AI Agent Studio · DSH 版」，等距 12 房间场景渲染，顶栏显示 `活跃 1`、`会话 6`，左上名册 6 条真实会话；无控制台错误/警告 |
| 观察实时角色 | 正在执行 `win_bash` 的 `session-021ebb4f…` 显示为「总经理·765d」，位于运维/终端工位，气泡为运行命令，名册「HQ · 运行命令」；已完成的冒烟任务员工「总经理·mdq3」显示绿色完成勾并在休息区；3 小时前的历史空闲会话在名册标「离线 / 未入镜」且不渲染 |
| 点击名册员工 / 任务「详情」 | 右侧抽屉打开：员工编号、部门、模型（deepseek-flash / max 或 DeepSeek-V4.1-Flash / high）、状态、当前任务、上下级、Token 明细、最近公开输出；截图 `docs/screenshots/02-employee-detail.png` |
| 发布任务弹窗 | 三个真实路由可选，项目/目录展示正确；已通过该入口完成 §3 的真实任务 |
| 演示模式 | 名册变为 12 个演示角色（带「演示」标签），红色横幅 + 画布水印「演示数据 · DEMO — 非真实 Agent 状态」，任务队列清空并显示演示提示，发布任务/项目按钮禁用；截图 `docs/screenshots/03-demo-mode.png` |
| 退出演示 | 点击「退出演示」后恢复真实数据（活跃 1 / 会话 6），任务队列恢复，控制台仍无错误 |
| 截图存档 | `docs/screenshots/01-live-studio.png`、`02-employee-detail.png`、`03-demo-mode.png` |

## 6. 一键脚本实测

- `install.ps1`：检查 Node、DSH 安装与会话目录，准备 `data/`，输出下一步提示。
- `stop.ps1`：输出 `Stopped process(es): 18924, 22856`，结束 Studio 进程（及它拉起的 `--profile sdk` 子进程）；端口 7731 释放。
- `start.ps1 -NoBrowser`：后台 `Start-Process node server/index.mjs`，健康检查通过后退出并保留服务；`data/studio.pid` 为当前 pid，`data/server.log` 记录 `AI Agent Studio (DSH) listening at http://127.0.0.1:7731`。
- 更新代码后再次执行停止/启动：`Stopped process(es): 18924, 22856` → 新 pid 17568，`/api/health` `{"ok":true,...}`，运行在最新代码（含 15 分钟状态未知降级与纯 `.jsonl` 支持；`npm test` 21 项通过）。
- 说明：在把 `start.ps1` 作为被捕获管道的子进程调用时（例如某些自动化 shell 工具），后台 node 继承管道会让调用方等待——这是调用环境特性；在普通 PowerShell/终端或通过 `scripts\start.cmd` 双击运行时会立即返回（已用脱离管道的 `Win32_Process.Create` 方式验证）。

## 7. 未在本机验证/无法验证的项目

- 审批卡片在真实任务中的点击（真实任务没有触发需要审批的操作）；审批/提问的端到端链路由自动化集成测试用 fake SDK 覆盖。
- Git Diff、取消/暂停（未实现或 SDK 不支持）、天气/宠物/成就（未实现）。
- DSH 桌面端 Web Preview 嵌入与插件封装（未实现，仅独立网页与 Skill 文件）。

## 8. 复现命令

```powershell
cd "D:\AI\AI Agent Studio"
node scripts/check-env.mjs
npm test
.\scripts\start.cmd            # 或 powershell -ExecutionPolicy Bypass -File scripts\start.ps1
# 浏览器打开 http://127.0.0.1:7731
.\scripts\stop.cmd
```

## 9. followDsh 生命周期验证（2026-12-16 追加）

- `config/studio.json` 设 `"server": { "followDsh": true }` 后重启 Studio：旧进程经 `stop.ps1` 结束（`Stopped process(es): 10584, 17568`），新 pid 24460；`data/server.log` 出现 `followDsh: attached to DeepSeek Harness lifetime (5s poll)`，随后正常 listening；`npm test` 仍为 21/21（集成测试不读用户配置，行为不变）。
- 守护逻辑（server/index.mjs）：启动时若 DSH 桌面进程（`DeepSeek Harness.exe`）不存在则拒绝启动（start.ps1 也会先用 `Get-Process 'DeepSeek Harness'` 预检查并给出中文提示）；运行中每 5 秒用 `tasklist` 探测，DSH 退出 → 停止全部任务运行器 → 落盘 `studio-state.json` → 删除 `studio.pid` → `process.exit(0)`，不留孤儿进程。探测本身失败（如 tasklist 异常）时**不**误杀 Studio。
- 未实测项：未真正退出 DSH 桌面程序来现场观察自动关闭（验证时 DSH 正承载本会话，退出会中断验证本身）；自动关闭路径由代码与日志确认，手动 `stop.ps1` 路径此前已实测通过。
