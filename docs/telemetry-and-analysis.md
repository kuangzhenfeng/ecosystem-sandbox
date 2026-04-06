# 日志与诊断系统

当前版本已经接入一套最小可用的“日志反馈闭环”：

- 服务端结构化事件日志
- 周期性生态诊断报告
- WebSocket 实时推送 `snapshot / telemetry / analysis`
- 前端中文诊断台
- 本地 JSONL 落盘，便于后续接给 AI 做持续迭代
- 个体基因、代际和适应性统计

## 结构化事件

事件不再只是前端事件卡片，而是正式日志对象。核心字段包括：

- `timestamp`
- `worldId`
- `runId`
- `tick`
- `source`
- `category`
- `type`
- `level`
- `message`
- `metrics`
- `refs`
- `payload`

事件来源目前分为三类：

- `sim`：模拟引擎事件，例如出生扩张、灭绝、崩塌、周期指标采样
- `api`：命令、连接、回放采样、性能采样
- `analysis`：诊断窗口生成结果

## 诊断报告

服务端会按时间窗口聚合最近一段生态过程，输出确定性诊断报告，字段包括：

- `healthScore`
- `stability`
- `summary`
- `aiBrief`
- `dominantSpeciesId`
- `biodiversity`
- `pressureIndex`
- `findings`
- `recommendations`
- `metricDelta`

这份报告不是“大模型胡乱总结”，而是可验证的规则诊断结果。后续如果要接入真实模型，建议直接把它作为模型输入的主摘要。

从 2026-04-06 的真实复测开始，诊断规则额外做了两条收敛：

- 当 `dominanceRatio >= 0.95`、`biodiversity <= 0.2` 或只剩 1 个活跃物种时，不再允许报告继续标记为 `stable`
- 当 `performance.snapshot` 连续进入 `warning` 时，会追加性能发现，避免把性能噪声误当成“生态可控”

同一天的后续引擎修复还补了一条非诊断规则：

- 个体会携带 `genome + generation`，后代会按局部资源、拥挤度、捕食压力和全局支配比例发生定向变异
- 世界日志新增 `adaptiveDiversity`、`avgGeneration` 和 `stats.evolution`
- 新增 `sim.adaptation` 事件，用来记录当前主导谱系的适应方向
- 诊断新增“谱系适应收缩”，用于识别“代数在涨、但分化在缩”的演化停滞

最新一轮演化重设计又补了一层“营养级特异性适应”：

- `genome` 从五维扩展到七维，新增 `thrift` 与 `ferocity`
- `thrift` 用于表达猎物稀薄或资源承压时的节能储备倾向，会影响基础能耗、移动成本、繁殖门槛和保守阈值
- `ferocity` 用于表达肉食谱系的猎杀势能，会影响攻击、击杀收益回收和高压窗口下的捕猎效率
- 肉食谱系的变异目标不再沿用植物/杂食体同一模板，而是显式响应 `nearbyPrey / reservePressure / preyScarcity`
- 第二轮修正继续区分“局部没遇到猎物”和“全局猎物场仍然充足”，新增 `preyFieldOpportunity / recoveryPressure`，避免稀有捕食体继续沿低生育、低机动方向收缩
- 默认 `seed = 42` 的最新离线回归里，电弧捕食体已不再在旧版 `T2982` 或上一版 `T7162` 前后归零，并稳定跨过 `T10000`

## 本地落盘

API 服务会在运行时按世界写入：

- `services/api/logs/<worldId>/events.jsonl`
- `services/api/logs/<worldId>/analysis.jsonl`

当前实现会按 API 进程工作目录落盘。通过 workspace 脚本启动时，实际路径通常位于 `services/api/logs/`。

`logs/` 已加入 `.gitignore`。目录会在服务首次写入日志时自动创建。

## API 与流协议

### REST

- `GET /health`
- `GET /worlds`
- `POST /worlds`
- `POST /worlds/:id/publish`
- `GET /worlds/:id/state?grid=1`
- `GET /worlds/:id/replays`
- `GET /worlds/:id/events?limit=48`
- `GET /worlds/:id/analysis`
- `GET /worlds/:id/analyses?limit=24`
- `POST /worlds/:id/commands`

### WebSocket

- `GET /worlds/:id/stream`

流消息分为三类：

- `snapshot`：世界快照
- `telemetry`：结构化日志事件
- `analysis`：最新诊断报告

## 演化相关字段

个体快照现在会直接暴露：

- `agents[].generation`
- `agents[].genome`

其中 `genome` 当前包含：

- `fertility`
- `efficiency`
- `resilience`
- `instinct`
- `mobility`
- `thrift`
- `ferocity`

世界统计和日志指标会额外暴露：

- `stats.evolution.adaptiveDiversity`
- `stats.evolution.avgGeneration`
- `stats.evolution.species[]`
- `metrics.adaptiveDiversity`
- `metrics.avgGeneration`

## 前端使用说明

进入任意世界页后：

- 首页“观测总台”先展示世界目录、运行状态和实验入口
- 顶部导向甲板先汇总世界名称、连接状态、回放模式、当前诊断结论和关键读数，并集中放置刷新诊断、刷新回放和返回实时等页面级动作
- 主舞台负责观察与投放，回放轨道紧贴画布下方，便于先锁定空间截面再切回实时
- 侧向控制井固定承载运行节奏、笔刷和系统事件；回放态仍会明确提示“指令写入实时世界”
- 回放轨道和谱系明细默认直接进入内容区，不再插入重复说明段，减少阅读噪音
- 倍率控制当前支持 `0.5x / 1x / 2x / 4x / 10x / 20x`，高倍率实验应结合性能采样一起看
- 中段结构情报会拆开展示当前截面与谱系明细，前者看焦点事件、物种结构和近期扰动，后者逐物种展开代数、分化和七维基因均值
- 下方“进化时序”把诊断窗口排成横向时间轴，并同步展示健康评分、平均代数、适应多样性和关键事件锚点
- 点击时间轴节点会联动到对应回放 Tick，便于把画布截面、谱系细节和诊断窗口对齐查看
- 底部证据区中的“持续诊断”面板不再重复顶部摘要，主要展示问题切片、建议动作和指标变化
- 底部证据区中的“观测日志”面板显示结构化时间序列，便于定位命令、生物事件和性能采样

默认世界初始化时，系统会把物种散布到全图，而不是把每个物种压成一个单点团块。
手动点击画布投放物种时，仍然保持局部簇生，用于做干预实验。

如果你要把日志交给 AI 做下一轮优化，建议优先使用：

- `analysis.aiBrief`
- `analysis.findings`
- `analysis.recommendations`
- `snapshot.stats.evolution`
- 最近 20 到 50 条 `events`

而不是直接把整份原始日志一次性塞给模型。

## 当前已实现的诊断规则

- 单物种垄断
- 营养级断裂
- 多样性塌缩
- 谱系适应收缩
- 资源面承压
- 死亡压力抬升
- 连续性能告警
- 灾害窗口扰动
- 稳定基线识别

## 高倍率刷新修复

`2026-04-06` 的 `diagnostic-world-20260406-h` 暴露出一个调度问题：

- 世界倍率提高后，`tickFrame()` 一次会跨多个 Tick
- 旧版 API 只在“最终 Tick 恰好等于快照间隔倍数”时刷新 `performance.snapshot / analysis`
- 结果是 `state / events` 继续前进，但 `/analysis` 和 `analysis.jsonl` 会停在旧窗口

现已修复为：

- API 不再要求“刚好命中”
- 只要本次调度跨过了快照边界，就写一条新的 `performance.snapshot`
- 同一次跨界会同步刷新 `analysis.generated`

因此在 `4x` 及更高倍率下，诊断窗口不会再因为跳 Tick 而静默停更

## 最新复测结论

- `diagnostic-world-20260406-f` 在旧基线下，到 `T1552` 已进入 `dominanceRatio = 0.95`、`biodiversity = 0.20` 的 `critical` 窗口。
- `diagnostic-world-20260406-g` 在加入食草体局部密度刹车后，到 `T1552` 仍保留三物种，分析窗口约为 `dominanceRatio = 0.91`、`biodiversity = 0.34`，诊断维持在 `watch`。
- `diagnostic-world-20260406-i` 在演化繁衍机制和高倍率刷新修复后，到 `T1888` 仍为三物种结构，`dominanceRatio = 0.44`、`biodiversity = 0.92`、`avgGeneration = 12.5`、`adaptiveDiversity = 0.04`。
- `2026-04-06` 的第二轮离线默认种子回归里，恢复型进化已把电弧捕食体从“旧版 `T2982` 前归零、上一版 `T7162` 归零”推进到“`T10000` 仍保留 `207` 个个体”。关键检查点为：`T7200 = 355`、`T8000 = 400`、`T10000 = 207`。
- 同日的额外种子抽样里，`seed = 7 / 77 / 123` 到 `T8000` 均未触发捕食体灭绝，捕食体分别保留 `237 / 285 / 241` 个个体。
- 当前最大问题已从“捕食体晚期归零”切换为“谱系多样性仍偏低，高倍率性能告警仍需继续压降”。
