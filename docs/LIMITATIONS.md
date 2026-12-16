# 暂时不支持 / 有边界的部分

如实列出，避免误以为这些能力已存在。界面中对应的按钮要么禁用并显示原因，要么根本未提供入口。

## 1. 任务控制

| 能力 | 现状 | 原因 |
| --- | --- | --- |
| 取消 / 停止运行中的任务 | ⬜ 禁用（“取消”按钮 `disabled`，提示 SDK 暂不支持中断回合） | 已验证的 `--profile sdk` JSON-RPC 只有 `initialize / session/prompt / session/query / session/resume`，没有 turn-interrupt / cancel 方法；不存在官方 CLI 可安全中断同一会话的办法 |
| 暂停 / 恢复 / 转向（steer）中 | ⬜ | 同上，`steer` 能力为 false |
| 任务队列 / 优先级调整 / 自动排队 | ⬜ | 达到 `maxConcurrentTasks` 时 `POST /api/tasks` 直接返回 400 提示等待，不自动排队；任务没有优先级字段 |
| 任务依赖图（DAG）、自动拆分、文件所有权、冲突检测、重复任务检测、Worktree 隔离 | ⬜ | 这些由 DSH 主 Agent/子 Agent 在会话内部自主完成；Studio 只负责观察并镜像真实会话，不做额外编排 |
| 停止 Studio 时结束运行器 | ✅ | 会杀掉 Studio 拉起的 `--profile sdk` 子进程；这会中断其上正在跑的任务（下次启动对账标为 `interrupted`） |
| 失败任务一键重试 / 自动重试 / 升级模型档位 | ⬜ | `escalateAfterRetries` 只是配置占位，未实现自动重试；需要老板重新发布任务并手动选更高档位 |
| “继续会话”选择模型档位 | ✅ | 详情里的继续指令有档位下拉框（默认选中当前默认档位，可改）；同一会话运行器按 `cwd::routeId` 复用 |

## 2. 模型路由

- 自动复杂度/风险评估、按成本自动选档：⬜ 未实现（只有人工选择档位 + 默认档位）。
- 在运行器内动态切换模型：同一运行器固定一个档位；不同档位是不同运行器（`cwd::routeId`）。主 Agent 可能根据会话日志里的 `model/selection` 自行变化，界面照实显示。
- 修改 `config/studio.json` 的档位/并发/推理等级：需重启 Studio 生效（无热加载）。
- 模型使用统计面板：数据在 `/api/overview.byModel`（全量注册表口径，非当前项目过滤），界面只展示每会话模型与当前项目 Token 总量。

## 3. 数据可获取性（不伪造）

| 字段 | 现状 |
| --- | --- |
| 模型私有推理过程 | 永不可见（设计如此，不采集、不显示） |
| Git Diff / git status | ⬜ 未实现。详情显示的是工具调用参数里的文件路径与写入类工具记录，不是 diff |
| 结构化测试结果（通过/失败用例数） | ⬜ 无。只有在 shell 命令文本命中测试关键词时显示“运行测试”活动；测试输出仅 ≤300 字摘要，可能被截断 |
| 任务完成百分比 / 剩余时间 | 永不显示（日志里没有可靠依据） |
| 等待依赖 / 等待子 Agent 的专用状态 | 🟡 调用 subagent/workflow 时显示“协调调度 · 创建子 Agent / 编排并行工作流”；子 Agent 完成通知记入 `lastSubagentNotice`，但没有独立“等待子 Agent 结果”状态 |
| 等待授权的持久化 | 🟡 来自日志投影的 `approvals` 与实时 SDK 待处理请求；Studio 重启后仅能靠日志重建，尚未决定的 SDK 请求会随运行器进程消失 |
| 审批/提问超时 | 10 分钟，超时自动取消/拒绝（fail-closed） |
| 历史会话的离线状态 | 仅对已登记项目 cwd 下的会话显示，且只入镜“忙碌 / 3 小时内活跃 / 演示”角色；更老的会话在 API `/api/sessions` 中仍有投影（名册最多显示若干条带“离线/未入镜”标记） |
| 子 Agent 的模型 | 来自子会话 `subagent/descriptor`（agentProvider/agentModel/agentReasoningEffort）或 `model/selection`；若日志里没有则为“未知” |
| Token | 只累加日志中出现的 usage；缺失的步骤不估算；不同提供方返回字段可能不统一，数值以日志为准；总计包含 cacheRead |
| 会话标题 | 取 `session/title` 或首条真实用户消息首行（≤60 字），不是模型生成的摘要 |

## 4. 界面与体验

- ⬜ 天气、节日装饰、宠物互动、办公室扩建、家具/布局自定义、入职/交付专属庆祝动画：未实现。
- ⬜ 员工等级/经验值/成就系统：未实现（仅显示真实回合数/Token/会话数/任务数；不消耗模型）。
- 🟡 部门与岗位是展示推断：关键词来自标题、当前任务、子 Agent 名称/预设；可在详情里手动改部门。未命中关键词的子 Agent 归入“软件开发部”，根会话归入“总指挥中心 HQ”。这只影响外观与去哪个房间，不影响执行。
- 🟡 角色动画反映的是“活动类别 + 工具名”的投影（例如任意写文件工具 = 编写代码），不逐行展示真实编辑器画面；屏幕/服务器灯效是纯装饰。
- 🟡 昼夜色调按浏览器本地时间；不改变工作逻辑。
- 🟡 无“低性能自动切换”：有设置开关与“自动降低动画（低性能）”可选，但不会因掉帧自动切换。
- 🟡 任务发布面板的默认档位在内存中切换，重启 Studio 后恢复 `config/studio.json` 的第一条。
- ⬜ 键盘快捷键/无障碍完整支持（Esc 关闭弹窗、按钮有 aria-label/title；画布角色不可键盘 Tab 选择）。
- ⬜ 移动端适配：为桌面浏览器设计（最小约 1100px 宽），小屏未优化。

## 5. 项目、存储、导出

- ⬜ 跨项目员工分配：会话按 cwd 最长前缀自动归属项目，不可手动移动。
- 🟡 数据导出：无按钮。可手动备份 `data/studio-state.json` 与 `config/`；会话历史本就在 `~/.dsh/sessions`。
- ⬜ 状态 schema 迁移：`version: 1` 字段存在但无升级迁移代码；改动数据结构时需手写兼容。
- ⬜ 任务数据保留：`studio-state.json` 只保留最近 300 条任务（界面显示最近 30 条）；外观覆盖按会话 id 永久保留。
- ⬜ 多用户/远程访问/鉴权：仅单机单用户，只监听 127.0.0.1 并校验 Host；不要暴露到公网。

## 6. 环境与集成

- 🟡 DSH 会话日志格式：依赖当前 `session.v4.jsonl.zstd`（多帧 zstd）。DSH 升级若改变日志结构/事件类型，需要更新 `log-reader.mjs` / `projection.mjs`；未知事件会被忽略（不会崩）。
- 🟡 SDK 运行器：使用内置 `--profile sdk` + `data/runtime/sdk-overlay.json`（providers 来自 `config/providers.json`）。若 DSH 升级改变 profile/patch/JSON-RPC 协议，需要适配 `runner.mjs` / `overlay.mjs`。已用真实任务验证本机当前版本可用（见 VERIFICATION.md）。
- 🟡 `config/providers.json` 仅包含已从 desktop profile 迁移到本机测试通过的部分模型（openrouter/nvidia/opencode/amd/moe4all/strata/google 的定义）；能否实际调用取决于对应环境变量凭据是否存在于 `~/.dsh/.credentials.yaml`。
- 🟡 日志扫描为同步文件 IO、轮询 1s；在 400+ 会话规模下实测可用，但更大规模需要异步/懒加载优化。
- ⬜ DSH 官方插件（plugin bundle）封装、桌面端 Web Preview 嵌入：未实现/未验证。当前通过独立本地网页（http://127.0.0.1:7731）与一键脚本使用；提供了 Skill 文件 `skill/agent-studio/SKILL.md` 供 DSH Agent 调用本地 API。
- ⬜ 非 Windows 一键脚本（Linux/macOS 可手动 `node server/index.mjs`，未提供 shell 启动脚本）。
- ⬜ 自动更新 / 版本升级命令。

## 7. 演示模式

- 演示角色与任务全部是本地虚构数据，界面有横幅（演示数据 · DEMO）、画布水印、名册/详情「演示」标记与禁用控件。
- 演示模式下不会写入 `data/studio-state.json`、不会调用 DSH、不会发布任务。
- 演示状态不持久化，刷新即回到真实模式。
