# AI Agent Studio · DSH 版

把 DeepSeek Harness（DSH）里真实运行的 Agent 会话，投影成一座会动的 Q 版虚拟工作室。

- **不是监控大屏**：主画面是等距视角的 2.5D 办公室，12 个房间、Q 版员工、寻路、工位、休息区。
- **不是假数据**：每个员工都是一条真实的 DSH 会话（主 Agent 或 Subagent）；状态、工具、文件、Token 来自 DSH 会话日志与 SDK 实时事件。
- **不是纯装饰**：老板可以在工作室里发布真实任务（通过 DSH SDK 启动 Agent），审批/回答 Agent 的授权与提问，查看产出，追加指令。
- **零额外模型消耗**：动画、寻路、昼夜、统计、经验值全部在本地计算，不调用任何模型。只有你真实发布/追加的任务才会消耗 Token。

> 独立演示模式只用于预览画面与交互，界面有红色横幅与画布水印，数据本地虚构，与真实模式完全隔离。

---

## 1. 快速开始（Windows）

环境要求：Windows 10/11、Node.js ≥ 22.15（实测 v24.17.0，内置 `zlib.zstdDecompressSync`）、已安装 DSH 并有可用模型路由。**无需 `npm install`，零第三方运行时依赖。**

| 操作 | 双击 | 或命令行 |
| --- | --- | --- |
| 一键安装 / 自检 | `scripts\install.cmd` | `powershell -ExecutionPolicy Bypass -File scripts\install.ps1` |
| 一键启动 | `scripts\start.cmd` | `powershell -ExecutionPolicy Bypass -File scripts\start.ps1 [-NoBrowser] [-Port 7731]` |
| 一键停止 | `scripts\stop.cmd` | `powershell -ExecutionPolicy Bypass -File scripts\stop.ps1` |

启动后浏览器打开 **http://127.0.0.1:7731**（也可手动访问）。服务只监听本机回环地址。

`install` 不写注册表、不改 DSH 配置，只做环境检查并创建 `data\` 目录；`start` 在后台拉起 `server\index.mjs`，PID 写入 `data\studio.pid`，日志在 `data\server.log` / `data\server.err.log`；`stop` 会结束 Studio 服务以及它启动的 `--profile sdk` 运行器。

### 生命周期：跟随 DSH（默认开启）

`config/studio.json` 中 `"server": { "followDsh": true }`（默认开启）把 Studio 的生命周期绑定到 DeepSeek Harness 桌面程序：

- **启动**：`followDsh=true` 时，只有 DSH 桌面程序正在运行才能启动 Studio（DSH 没开时 `start` 直接提示并退出）。DSH 在运行时执行 `start`，Studio 会提示已在运行或正常启动。
- **自动关闭**：Studio 每 5 秒检测一次 DSH 桌面进程；DSH 退出后 Studio 自动停止（先结束任务运行器、落盘状态、清理 pid 文件），不留孤儿进程。
- **任务运行器**：按需惰性启动——第一次发布任务/给会话发指令时才拉起 `dsh --profile sdk` 子进程；空闲 10 分钟自动回收，Studio 停止时一并结束。
- 想让 Studio 独立于 DSH 长期常驻，把 `followDsh` 改为 `false` 即可（行为同旧版）。

也可以直接前台运行：`node server/index.mjs`（同样遵守 `followDsh`：DSH 未运行时会拒绝启动并打印原因）。

### 环境变量

| 变量 | 作用 | 默认 |
| --- | --- | --- |
| `STUDIO_PORT` | Web/API 端口（覆盖配置文件） | `config/studio.json` → `server.port`（7731） |
| `STUDIO_DATA_DIR` | Studio 自有数据目录（测试用） | `<项目>/data` |
| `DSH_HOME` | DSH 主目录（会话日志、凭据） | `%USERPROFILE%\.dsh` |
| `DSH_INSTALL_DIR` | DSH 安装目录（用于定位 `lib\bin.js`） | 自动探测 `%LOCALAPPDATA%\Programs\DeepSeek Harness\resources\app\dsh` |
| `DSH_BIN` | 直接指定 `bin.js` 路径 | 自动探测 |

---

## 2. 你会看到什么

### 工作室画面

- **12 个房间**：老板办公室、总指挥中心 HQ、会议室、休息区、架构设计部、软件开发部、情报研究部、测试与 QA 部、审查与安全部、创意设计部、文档与知识部、运维与部署部。
- **Q 版员工**：每个真实会话一名员工，外观由会话 ID 稳定生成（发型/发色/肤色/服装/配饰），也可在详情里自定义。总经理默认西装领带，开发卫衣耳机，研究书本，QA 放大镜，审查文件夹，设计画笔，运维工具包……
- **真实事件驱动的行为**：收到任务 → 前往工位；规划/读取/搜索/编写/执行命令/测试/提交/等待授权/错误/完成/空闲/离线，每个状态对应真实事件或工具类别。**无法判断时只显示「处理中」或「状态未知」**。
- **休息区**：没有进行中任务的员工会在沙发上待命（本地动画，约 6–15 秒随机换位，零模型调用）。超过 3 小时无活动且不在运行的会话不进场景，只在名册里标「离线 / 未入镜」。
- **视角**：拖拽平移、滚轮缩放、`＋/－/⤢/🎯/⌂` 按钮；点击角色或名册打开员工详情。
- **昼夜色调**：按本机时钟叠加，纯装饰。

### 顶部与面板

| 区域 | 内容 |
| --- | --- |
| 顶部栏 | 当前项目切换、活跃/会话/待处理/错误/Token 概览、发布任务、项目、模型分工、设置、演示模式 |
| 左侧员工名册 | 按忙碌优先排序；显示 姓名、部门简称、当前活动、Token；点击看详情 |
| 左下任务队列 | 通过工作室发布的真实任务：提示词摘要、状态（运行中/已完成/失败/中断）、项目、模型档位、时间；点「详情」看对应员工 |
| 右上请求卡片 | 真实的**授权请求**（允许一次 / 拒绝 / 取消该调用）与 **Agent 提问**（选项或自定义回答），来自 SDK 运行器的 `approval/request`、`user-question/ask` |
| 右侧员工详情 | 请见下节 |

### 员工详情

- 基本信息：编号（会话 ID）、部门、模型、推理等级、当前状态与活动明细、当前任务、会话标题、上下级 Agent、会话开始时间、最近活动、回合/步骤数、最近模型公开回复（**不展示私有推理**）。
- 可获取的资源消耗：输入/输出/缓存读取/总 Token，来源 `DSH 会话日志 usage 字段`。
- 最近工具调用（名称与参数摘要、结果摘要）、最近修改的文件（来自真实 `write`/`edit` 等工具事件）。
- Git Diff：本版未接入（明确显示不可用）；测试结果：不做结构化提取，只能从工具调用与结果摘要里看到原始输出片段。
- 错误信息、工作成果（`deliverables/presented`）、真实 `todo_write` 清单、审批记录。
- **外观与岗位自定义**：名称、部门、服装类型、发型、配饰、服装/发色/肤色/点缀色 —— 仅影响本地展示，保存在 `data/studio-state.json`。
- **继续下指令**：向该会话发送新消息，真实恢复/继续该会话（会真实消耗 Token）；可选择模型档位。暂停/取消按钮为禁用状态并注明原因（SDK 协议未提供中断接口）。

### 发布任务（真实执行）

`＋ 发布任务` → 选择项目、模型档位、填写任务内容 → 服务端启动一个 `dsh --profile sdk --patch data/runtime/sdk-overlay.json` 子进程（stdio JSON-RPC），调用 `initialize`（携带 cwd / provider / model / reasoningEffort / approvalRequests:true / userQuestions:true）与 `session/prompt`。

- 新会话 ID 形如 `session-studio-<时间>-<随机>`，它的真实日志同样会被日志投影读到，所以员工入座、工具动作、等待授权、完成/失败全部来自真实事件。
- 任务状态**只由会话日志里的真实 `turn/end` 结果推进**（completed → 已完成；error → 失败；cancelled → 已取消）。
- 运行器在执行中异常退出，或 Studio 重启时仍有 `running` 任务，会如实标记为失败（`runner-exit` / `interrupted`），不会假装还在跑。
- 并发上限 `runner.maxConcurrentTasks`（默认 2 路运行器）。达到上限时直接返回明确错误，**不会排队假装启动**。
- 授权请求会显示在右上角，由你决定；**10 分钟未处理自动 fail-closed（取消）**。overlay 强制 `approval.policy = "ask"`。

### 项目管理

- 「项目」→ 登记本机已存在的目录（绝对路径）。DSH 在该目录（含子目录）下的会话按最长路径前缀归属到项目；不属于任何已登记项目的会话不展示。
- 默认自动登记 Studio 自身目录为 `p-default`。
- 可归档/恢复项目（隐藏/恢复画面，不删除任何 DSH 日志或项目文件）。
- 多项目切换在顶部下拉框完成；每个项目独立统计会话与 Token。

### 模型分工

- 档位定义在 `config/studio.json` → `modelPolicy.routes`：`id / label / provider / model / reasoningEffort / tiers`。默认三条：`architect`（高能力：amd/DeepSeek-V4.1-Flash·high）、`worker`（均衡：amd/GLM-5.3-Flash·medium）、`scout`（快速：amd/GLM-5.3-Flash·low）。
- 启动时把路由与 `config/providers.json`（仅 provider/model 定义与环境变量名，**不含密钥**）编译成 DSH overlay 写入 `data/runtime/sdk-overlay.json`。
- 「模型分工」里切换当前默认档位（新任务默认选中它）；发布任务时可逐任务指定档位。实际请求的模型就是界面显示的模型。
- 子 Agent：overlay 打开 `modelSelection`/`modelDiscovery`，并通过 `subagent-model-selection-settings` 把配置中全部 `provider/model` 设为 `allowedModels`，子 Agent 只能选用允许列表里的真实模型、由主 Agent 自行决定分工。
- 密钥只存在于本机 `%USERPROFILE%\.dsh\.credentials.yaml` 的 `refs:` 段；Studio 仅在启动 SDK 子进程时把它们注入子进程环境变量，不落盘、不进浏览器、不写日志，并在脱敏中屏蔽其值。

### 设置

- 静音（审批/完成提示音，本地 WebAudio 合成）
- 低性能模式（约 13fps、减少背景装饰）
- 减弱动画（不走路摇摆/不随机走动，状态仍实时更新）
- 同屏角色上限 1–30（超出上限的会话仍在名册并可看详情）

设置保存在 Studio 自己的 `data/studio-state.json`，不改 DSH 全局配置。

---

## 3. 真实数据接入（最重要的部分）

两条互补的数据通道，都只在本机：

1. **只读会话日志投影（观察所有会话，包括你在 DSH 桌面端/CLI 里正常干活的会话）**
   DSH 把每个会话写在 `~/.dsh/sessions/<slug>/<session-dir>/session.v4.jsonl.zstd`，是逐帧追加的 zstd 帧。`server/log-reader.mjs` 按 zstd 魔数切帧、逐帧解压、增量读取（只读新追加的帧，半帧写回滚重试，文件截断则重置），`server/projection.mjs` 把事件折叠成会话投影（状态、模型、Token、工具、文件、待办、交付物、审批、子 Agent 关系等）。不修改、不删除任何 DSH 日志。
2. **DSH SDK 运行器（执行老板在工作室发布的任务）**
   `server/runner.mjs` 通过 `dsh --profile sdk --patch <overlay>` 启动真实 DSH 运行时（stdio JSON-RPC）。SDK 通知 `session.event` 会触发加速扫描；运行器生命周期、审批/提问桥、空闲回收（10 分钟）都在这里。

### 事件 → 员工行为映射（摘要）

| 真实事件 / 工具 | 员工状态（activity） | 画面表现 |
| --- | --- | --- |
| `turn/start`（模型开始处理一轮） | `planning` 规划中 | 前往架构部/白板桌 |
| `step/start`，尚无工具调用 | `thinking` 思考中（模型处理） | 显示思考气泡（不展示推理内容） |
| `approval/asked` 或 SDK `approval/request` | `waiting-approval` 等待授权 | 黄色感叹号 + 右上角授权卡片 |
| `subagent` / `subagent_fork` / `workflow` 工具 | `coordinating` 协调调度 | 前往总指挥中心 HQ |
| `read/glob/grep` 等读取类工具 | `reading` 阅读资料 | 前往文档部（文档/研究岗位）或研究部 |
| `write/edit/apply_patch` 等写入类工具 | `coding` 编写代码 | 开发部工位 |
| `web_search/web_fetch/research/...` | `research` 检索研究 | 情报研究部 |
| `ops_bash/win_bash/...` | `terminal` 运行命令 | 运维部终端 |
| 后台任务类工具（`job_*` 等） | `running-command` 后台任务运行中 | 运维部终端 |
| `todo_write` / plan 类工具 | `planning` 规划中 | 架构部 |
| `present`（交付物） | `submitting` 提交成果 | 总指挥中心 HQ |
| 测试类 shell 命令（命令文本命中测试关键词） | `testing` 执行测试 | 测试与 QA 部 |
| `turn/end` 成功 / 失败 / 取消 | `completed` / `error` / `cancelled` | 完成标记 / 错误图标；随后空闲去休息区 |
| 未知工具 | `working`「处理中：工具名」 | 不编造具体活动，留在所属部门 |
| 进行中的回合超过 15 分钟无任何日志事件 | `unknown` 状态未知 | 如实显示，新事件到达后恢复 |

> 部门/岗位是**展示层推断**：依据可选的用户覆盖 + 会话标题、任务、子 Agent 标签/预设里的关键词（架构、审查、测试、设计、研究、文档、运维等；子 Agent 默认开发部、主会话默认 HQ）。它只决定角色外观与去哪个房间，可以用详情里的下拉框手动改；Studio 不会因为推断出的岗位而给 Agent 下达任何指令。

### 数据来源与字段诚实性

- 模型/推理等级：来自 `model/selection`、`request/header`、`request/context`、`subagent/descriptor` 等日志字段；拿不到就显示「未知」。
- Token：只累加日志中真实 `usage`（同一 `turn:step` 只算一次，重试/最终消息的新 usage 会覆盖该步旧值；`assistant/message` 与 `assistant/attempt` 的 `stream` usage 块都会被识别；`llm/retry*` 事件只计数，不填充或估算缺失的 Token）。
- 修改的文件：来自 `write/edit` 等工具调用的真实参数；**不读取项目源码内容**。
- 没有百分比进度条：不根据运行时间编造完成度。
- 私有推理（thinking/reasoning 块）不进入投影与界面。

详细事件表、脱敏规则与限制见 [docs/DATA-INTEGRATION.md](docs/DATA-INTEGRATION.md)。

---

## 4. 隐私与安全

- HTTP/SSE 只监听 `127.0.0.1`；校验 `Host` 头只允许 `127.0.0.1` / `localhost` / `[::1]`（防 DNS rebinding）。
- 不向任何外部服务器上传代码、日志、Token 或配置；页面不加载任何 CDN/远程脚本（全部本地静态文件 + 系统字体/emoji）。
- API Key 只在启动子进程时从 `~/.dsh/.credentials.yaml` 的 `refs:` 读入子进程环境；不写入 Studio 状态、不返回给浏览器。`config/providers.json` 里只有环境变量**名**与模型定义。
- 文本脱敏：已知密钥值整串替换；`sk-…`、`nvapi-…`、`ghp_…`、`github_pat_…`、`AIza…`、`xox?-…`、`Bearer …`、`api_key=…`/`token=…`/`password=…` 等常见模式替换；私钥块替换；所有摘要限长。
- 不绕过 DSH 权限与审批：overlay 显式强制 `approval: ask`；审批与提问由你决定，超时 fail-closed。
- 归档项目只隐藏不删数据；Studio 不写项目文件（只有你发布的任务所启动的 Agent 自己按 DSH 规则工作）。
- 第三方代码与素材：零第三方运行依赖；角色、家具、场景全部由本项目 Canvas 代码原创绘制，不使用任何受版权保护的游戏素材。

---

## 5. 目录结构

```
AI Agent Studio/
├─ config/
│  ├─ studio.json          # 端口、并发、UI 默认值、模型档位（可改）
│  └─ providers.json       # provider/model 定义（源自本机 desktop profile，仅含 env 名）
├─ server/
│  ├─ index.mjs            # HTTP API + SSE + 审批桥 + 任务编排（127.0.0.1）
│  ├─ registry.mjs         # 会话注册表：发现日志、增量投影、父子关系、事件
│  ├─ log-reader.mjs       # zstd 逐帧增量读取、半帧回滚、截断重置
│  ├─ projection.mjs       # 会话投影：状态机、工具、文件、Token、待办、交付物
│  ├─ runner.mjs           # DSH SDK 运行器与运行器池（JSON-RPC stdio）
│  ├─ overlay.mjs          # 由配置生成 DSH overlay（模型路由、子 Agent 允许列表、审批策略）
│  ├─ sanitize.mjs         # 密钥脱敏
│  ├─ store.mjs            # Studio 元数据持久化（防抖原子写）
│  └─ paths.mjs            # 路径与环境变量
├─ web/
│  ├─ index.html / style.css
│  ├─ app.js               # 状态、相机、角色调度、详情、弹窗、SSE
│  ├─ scene.js             # 等距场景：12 房间、家具、餐饮/服务器/白板等绘制
│  ├─ characters.js        # Q 版角色绘制、配饰、部门推断、寻路
│  └─ demo.js              # 演示模式（本地虚构，明确隔离）
├─ scripts/                # install / start / stop（.ps1 + .cmd）、check-env.mjs
├─ tests/                  # node:test 自动化测试 + fake-sdk 夹具
├─ skill/agent-studio/     # 可选：给其他 DSH Agent 用的本地 API Skill
├─ docs/                   # 架构、功能、限制、扩展、数据接入、验证记录
├─ data/                   # 运行时生成：studio-state.json、runtime/sdk-overlay.json、logs、server.log、studio.pid
└─ AGENTS.md               # 给后续 Agent 的开发规范与维护说明
```

---

## 6. 测试

```powershell
npm test        # 等价于 node --test "tests/**/*.test.mjs"
node scripts/check-env.mjs   # 只读环境自检
```

21 个自动化用例覆盖：日志逐帧解码/半帧回滚/截断/嵌套发现、投影生命周期与 Token 去重/脱敏/未知工具、overlay 生成、SDK 运行器协议（用 `tests/fixtures/fake-sdk.mjs` 假运行时）、以及拉起真实 server 的集成测试（审批→决定、提问→回答、并发上限、Host 头校验、设置持久化）。详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。

> 测试不会触碰真实 `~/.dsh` 或 `data/`：通过 `STUDIO_DATA_DIR`、`DSH_HOME`、`STUDIO_PORT`、`DSH_BIN` 注入临时目录和假运行器。

---

## 7. 当前边界（如实说明）

完整清单见 [docs/LIMITATIONS.md](docs/LIMITATIONS.md)。要点：

- **不支持在 Studio 里中断/暂停/取消正在运行的任务或会话**：当前 DSH SDK 协议没有 turn-interrupt 方法（UI 中相关按钮禁用并注明原因）。已实现的是运行器异常退出/重启对账时把任务如实标记失败。
- **没有实现自动复杂度评估与自动升级模型**：`escalateAfterRetries` 目前只是配置项，未生效；需要老板手动选择档位重新发布或换档继续。自动选择由主 Agent 在会话内完成，Studio 只负责观察与限制允许模型。
- **没有实现任务依赖图、Worktree/分支隔离、文件所有权与冲突检测**：并发工作由 DSH 主 Agent 内部调度（Subagent），Studio 暂不介入编排。
- **Git Diff 未接入**：仅列出工具事件观测到的修改文件；测试结果未做结构化提取。
- **不支持任何 DSH 版本之外的 Agent 框架**：事件适配层目前就是 `projection.mjs` 的日志投影 + `runner.mjs` 的 SDK 桥，未来可在其上扩展适配器。
- **未封装为已安装的 DSH 插件**：提供了一个可由用户自行放置的 Skill（`skill/agent-studio/SKILL.md`）；未修改 DSH 核心或全局配置。
- 会话日志格式为 DSH 当前的 `session.v4.jsonl.zstd`；DSH 升级改变格式时需同步更新 `log-reader.mjs` / `projection.mjs`。

更完整的分类（已实现 / 部分实现 / 未实现 / 原因与建议）见 docs 下的三份清单。

---

## 8. 常见问题

- **页面显示 0 个会话？** 确认顶部选择的项目目录包含你的 DSH 会话的工作目录；在「项目」里登记对应目录。未登记项目的会话不会展示。
- **发布任务报「未找到 DSH 可执行入口」？** 设置 `DSH_BIN` 或 `DSH_INSTALL_DIR`，或确认默认安装路径存在；运行 `node scripts/check-env.mjs` 查看。
- **发布任务报 4xx？** 看 toast/任务详情中的具体错误（如「已达到最大并发任务数」「未知模型档位」）。
- **改了 `config/studio.json` 不生效？** 端口/并发/档位/overlay 在启动时读取，改完请 `stop` 再 `start`。
- **端口被占用？** `start.cmd -Port 7740` 或修改 `config/studio.json` 的 `server.port`。
- **数据想备份/迁移？** 备份 `data/studio-state.json` 与 `config/` 即可（会话历史仍在 DSH 自己的 `~/.dsh/sessions`）。
