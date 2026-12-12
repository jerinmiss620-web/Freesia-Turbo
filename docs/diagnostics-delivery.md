# 诊断系统交付与验收

目标仓库 `jerinmiss620-web/Freesia-Turbo`，工作分支 `feat/tle-diagnostics-complete`，基于 `feat/tle-performance-lab-20261212` 的 `e22a7b0`。仅修改 Turbo 诊断；TLE 只读核对接口，没有改动其代码。TT 按用户要求本轮不测。

交付时基线推进至 `ce02483` / Turbo 1.3.18，已合入该更新并保留其四类生成回归用例，按 Schema 2 字段适配。孤立结束和只有预演的样本不会通过；同一时刻但不同生成类型不会误合并为重复。被替代的轮次保留 interrupted / superseded 状态，已完成轮次仍保留，整体按部分有效处理。实机 JSON 采于合并前 `a16a9ce` 诊断实现（显示 1.3.17），未改写原始版本；合并后代码回归 39 项通过。

## 任务、文件与提交

| 任务 | 实现 | 提交 |
| --- | --- | --- |
| FT-PERF-001 生成生命周期 | tle-metrics / tle-probe / tle-diagnostics：多轮、停止、重复、提前结束、原始一致性 | 8197ba5，实机修正 9eaa2f6 |
| FT-PERF-002 Top-K | tle-metrics / tle-probe：按最慢、阻塞、布局、关联及首尾保留，独立累计量；缓存桶阈值降低开销 | 8197ba5 / a16a9ce |
| FT-PERF-003 Event Timing | tle-metrics：跨批次 interactionId 去重及输入/处理/呈现分解 | 8197ba5 |
| FT-PERF-004 来源归一化 | tle-analysis / tle-report：sources+functions 联合身份、冲突未知、模块排行 | 52f9506 |
| FT-PERF-005 Observer/调度 | tle-analysis：已埋点回调活动、能力与缺失字段；完整生命周期需 Core 接口 | 52f9506 |
| FT-PERF-006 时间线 | tle-analysis：相对单调时间、重叠关联、保留区间并集 | 52f9506 |
| FT-PERF-007 面板细分 | tle-probe：可见、后续帧、DOM 更新、静默、关闭、首次/重复；dataReady 明确未接入 | 52f9506 / cf9c7f5 |
| FT-PERF-008 标准场景 | tle-report / tle-diagnostics：资源规模及长时间运行，显式平台适配状态 | cf9c7f5 |
| FT-PERF-009 环境质量 | tle-environment / tle-diagnostics / turbo-suite：版本、硬件、规模、设置、质量；刷新条件持久化 | cf9c7f5 / 9eaa2f6 |
| FT-PERF-010 报告对比 | tle-report / tle-schema / tle-diagnostics：11 类报告、匹配比较、Schema 1/2 导入；报告自身 DOM 不拆分工作负载 | cf9c7f5 / 9eaa2f6 / 8799a87 |

上述模块均位于 `modules/`。测试改动：`tests/tle-diagnostics.test.mjs`、`tle-metrics.test.mjs`、`tle-analysis.test.mjs`、`tle-report-v2.test.mjs`、`helpers/host.mjs`。附加浏览器夹具 `tests/preview.html`，仅用于测试，不是 ST。

## 证据分类

- `evidence/st-idle.json`：真实 ST 60 秒静置；Core 0.3.464 / Loader 0.3.14 / API v3，ST 1.19.0，Chrome 155。实际版本比任务书基线新，不冒充 0.3.463 / 0.3.12 验收。
- `evidence/st-generation-first-attempt.json`：修复前实机发现记录；包含一轮完整生成，但预演开始误入生命周期，明确部分有效，不作为最终成功样本。
- `evidence/st-generation.json`：修复后完整生成采样，详见同目录实机汇总。
- `evidence/attribution-coverage.json`、`st-sampler-overhead.json`：由真实原始报告派生，命令 `node scripts/summarize-live-evidence.mjs`。
- `evidence/sampler-overhead.json`：60 秒 Node 压力回放的真实耗时，合成事件，不是宿主实测。测量覆盖初始化、回调及清理，排除 Core、导出和渲染。
- `evidence/sampler-overhead-before-cache.json`：曾超出目标的 0.621% 压力复测，保留失败证据；随后缓存 Top-K 桶阈值，结果以最终压力报告为准。
- `evidence/*-synthetic.json`：确定性模拟结构、归因证据与隐私用例，均标明 realHost:false。
- `evidence/automated-tests.txt`：最终自动化执行结果；`browser-preview.png` 是合成 UI 截图，`st-diagnostics.png` 是实机诊断面板截图。

真实报告只包含性能计量、版本、匿名测试代号和能力状态，没有聊天正文、用户输入值、密钥或完整 URL。实机首次测试触发过宿主保存完整性保护，未输入 OVERWRITE，保留该失败背景，不把异常样本当作成功数据。

## 验收范围

2026-12-12 最终自动化：39 项通过、0 失败。合并前 `a16a9ce` 的 60 秒压力回放处理 27,550 条长任务、2,204 条长帧、27,550 条 Event Timing 与同量流式事件；探针 180.14 ms / 60,006.14 ms = 0.300%，满足 0.5% 目标。清理后自有监听器、RAF、事件总线订阅均为 0，全部 Observer 已断开。

合并前实机生成：60,010.5 ms，完整生成 1 次、未结束 0 次、5 次流式事件；Host 开始 4 次中已识别 3 次预演/非对话开始，Core 实际开始 1 次。浏览器暴露脚本耗时 3,693.8 ms，其中已归因 3,287.7 ms（89.01%），未知 406.1 ms；探针 201.7 ms（0.336%）。这些值是一次采样的计量，不代表优化前后收益。

合并前实机静置：60,003.5 ms，完整样本，无交互、滚动及生成事件；0 条长任务、2 条长帧，最长长帧 56.9 ms。浏览器暴露脚本耗时的归因覆盖率 81.29%，未知 18.6 ms；探针 274.8 ms（0.458%）。两轮实机均低于 0.5% 目标，但设备负载变化可能影响后续结果，不作为跨设备保证。原始 JSON 保留当时全部采样记录，最终验收取对应场景的最后一条。

代码回归覆盖多轮/中断/预演生成、Top-K 晚到最慢事件、交互去重及溢出、来源冲突、并发时间线、缺失与零活动、隐私、资源清理、Schema 兼容与匹配比较。具体数量和结果以测试日志为准。

已具备 Turbo 侧诊断与报告能力，但不能宣称所有模块的全部耗时已可归因。Core 未提供的 Observer 注册/清理、调度生命周期、完整操作分布和面板 dataReady，列于 [接口需求](diagnostics-v2.md#core-后续接口需求本轮不改-tle)。真实大规模资源、所有面板、长时间运行、启动冷热、多版本 20 轮 P95 尚未逐项实测；一组静置和生成仅证明这两个流程在当前 ST 上的采集行为，不证明优化收益或全平台验收。

## 本地部署与恢复

测试将 `modules/tle-*.js` 与 `modules/turbo-suite.js` 同步至已安装的 Freesia-Turbo。原模块目录已备份至仓库外的 `E:/codex/主题体检/Freesia-Turbo-ST-backup-20261212/modules`。未改变 API、模型、预设或优化开关；没有覆盖宿主核心文件。恢复时仅还原这些已更新文件并刷新测试标签。新增诊断模块可保留为未引用文件。
