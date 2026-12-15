# TLE 诊断 Schema 2 使用说明

1.3.20 的胶囊、标准流程及有效窗口见 [引导采样说明](guided-diagnostics.md)。下文保留旧版采集口径。

适用基线：Freesia Turbo 1.3.17、TLE Core 0.3.463、Loader 0.3.12、API v3。此变更只增强诊断，不修改 TLE 实现或现有优化开关。

## 采集

在扩展菜单打开「Freesia 加速侠 → TLE 专属」，填写设备代号及测试任务代号。代号只使用字母、数字、点、下划线和连字符，不填聊天内容。选定场景及 15 秒至 30 分钟的有限窗口，点击开始；采样自动最小化，结束后可展开查看和导出。静置至少 60 秒，不操作页面；生成场景应在窗口内完成至少一次真实生成。提前停止保留已完成轮次，未结束轮次单独标记。

刷新场景先填写代号和缓存条件，点击「记录下次刷新」，10 分钟内刷新一次；预约只在当前标签生效并消费一次。启动耗时采用 Loader 自报起点和 Core Ready，页面探针不冒充启用前的时间。冷/热缓存由测试者标注，不通过包恢复路径猜测。

长聊天滚动、切聊、各面板、角色卡、世界书及长时间运行分别采样。资源规模支持 100/500/1000，规模必须与实际测试数据一致。不同平台分别分析；本次实机范围按用户指定仅 ST，TT 未验证。

## 正确读数

- `quality.status`：complete / partial / invalid。提前结束、缺失能力和生成未结束分开记录；partial 中已完成生成仍可局部分析，但不进入正式比较。
- `events.counts` 与 `runtime.generation` 保留 Host / Core 原始统计，`generationConsistency` 显示差异，不篡改其中一方去制造一致。ST 的开始事件按 `(type, options, dryRun)` 读取，预演及 quiet/impersonate 开始不创建对话生成，数量单列 `excludedStarts`。可由这些过滤解释的差异标为 explained-filter-difference；未解释差异仍提示。相同时间的重复开始可合并；没有宿主生成 ID 时无法证明跨时刻的重复消息。
- `page.eventTiming` 是事件条数；`page.interaction` 按 interactionId 跨批次去重，使用最长组成事件的延迟，不累加 pointerup 与 click。输入等待、处理及呈现等待分开。仅浏览器提供的事件进入统计，不代表完整 INP。
- 明细按耗时、阻塞、强制布局和关联价值分桶保留，另保留首尾；默认最多 64，桶间重复会使实际条数更少。累计数量、总量与最大值独立于明细。交互身份上限 16384，溢出后精确数量为 null 并报告下界；生成明细上限 256，溢出显式计数。
- 只有 verified-loader-registration 的身份才归入 TLE 模块。sources 与 functions 表示同一批脚本，不重复相加；冲突来源保持 unknown。第三方扩展只提取已脱敏路径中的扩展目录代号。
- 归因覆盖率分母是浏览器暴露的脚本耗时，不是 CPU 总时间；没有脚本的长帧、渲染器内部工作无法强行归属。没有耗时时覆盖率为 null。
- `timeline` 使用采样相对单调时间，Core 起点另记不确定范围。重叠仅代表时间相关，不证明因果；长任务、长帧、同步埋点和异步操作等待不可相加。保留明细的忙碌时间采用区间并集。
- 面板分开报告点击后可见、后续 RAF、DOM 变化区间、静默确认、关闭及首次/重复打开。RAF 不是像素实际呈现证明，DOM 静默不是数据加载完成。未接入 dataReady 时必须为 null。
- Observer / operations 只覆盖 Core 显式埋点：未接入与已接入但零活动不同。调度器及 Observer 注册/清理生命周期当前未接入，不能据此认定有后台泄漏。

## 报告与比较

报告分为启动、主线程、长帧交互、来源、模块、观察器调度、强制布局、面板、生成、内存、质量覆盖率。最近 30 份摘要保留在当前标签；细节超过约 1.5 MB 时较早记录会移除细节，应及时导出。导出包含现存完整记录；导入支持 Schema 1 / 2，最大 10 MB，旧报告保留 partial / legacy 标记，不自动变成可比较数据。

正式比较要求相同场景、设备代号、任务代号、宿主、浏览器、规模、时长、缓存及启用条件。版本/设置/模块比较仅放宽指定维度，其余保持一致。汇总显示中位数和最大值，至少 20 个有效值才给 P95。单次实机样本不能证明优化收益。

## 开销、隐私与能力边界

采样不替换原生 API，不做全页面 MutationObserver；只监听已识别面板，结束或销毁时释放自有资源。`page.overhead` 覆盖探针初始化、回调及清理；报告加工计入独立 `reportProcessingMs`。Core 自报开销是另一套口径，其归因聚合是回调子项，不得叠加。JSON 序列化和 UI 渲染不纳入探针计时，不能将该数值称为整个诊断系统开销。

不保存事件载荷、聊天正文、输入值、密钥、完整 URL 或整个宿主诊断对象；来源及标识采用白名单。内存值是浏览器可用时的整个页面堆变化，不能独占归因 TLE。

验证命令：`node --test tests/*.test.mjs`；合成结构样本：`node scripts/diagnostics-evidence.mjs`；真实耗时 60 秒合成压力：`node scripts/diagnostics-stress.mjs`。合成结果均标明 realHost:false，不能替代 ST 实机验收。

计量定义参考 [W3C Event Timing](https://www.w3.org/TR/event-timing/) 与 [Long Animation Frames](https://w3c.github.io/long-animation-frames/)。

## Core 后续接口需求（本轮不改 TLE）

1. 为每轮生成提供稳定 generationId、事件序号、单调时间及订阅过滤说明，跨 Host/Core 对齐重复和停止事件。
2. 为模块操作、Observer、定时器提供模块 ID/版本、操作类别、调用/耗时分布；暴露 registrationId、注册/激活/断开/清理计数与计时器当前数量。异步等待与同步执行分开。
3. 面板暴露含 operationId 的 requestStart / dataReady / domCommit / closed 事件，且不携带正文；与点击关联后才能评价真正数据完成和重复打开缓存收益。
4. 公开采样单调起点、明细丢弃策略/数量、完整埋点覆盖范围及自身所有埋点开销。当前 Core 内部已经丢失的非 Top-K 事件无法由 Turbo 恢复。

上述未提供项继续显示 not-connected/null；不能用 0 或 DOM 静默代替。
