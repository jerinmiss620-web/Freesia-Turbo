# 假流式显示 · TT 2.5.1 兼容实验

**状态：PR #8（Draft），未合并，不影响 Stable 或 TT 实验渠道，默认关闭。**
基于 Freesia Turbo main v1.4.34；已核对 TauriTavern **v2.5.1** 的 `src/script.js` 与 `src/scripts/reasoning.js`，尚无 ST/TT 实机验证。

## 核心机制

保留 `stream:true` 网络传输，不接管 API、`fetch` 或 SSE。
通过 `STREAM_TOKEN_RECEIVED` 检测当前 `streamingProcessor`。只对已识别且未被其他扩展接管的**当前实例**安装钩子。实例结束/关闭功能/销毁时恢复原生方法。

### TT v2.5.1：兼容路径（本次新增）

TT 2.5 已有分块增量渲染器，但 `onProgressStreaming()` 仍在中间调用 `this.writeMesText(messageId, processedText)`，其内部的 `createStreamingMessageFormatter()` 在文字增长时会重新执行对应正则。

因此采用**比 ST 更保守**的接入点：
1. 仅把当前实例的 `writeMesText()` 替换为无 DOM 写入的轻量方法，中途不执行正文预览正则、Markdown 和 HTML 写入。
2. **保留** TT 原生 `onProgressStreaming()` 在每次节流帧的 chat.mes、思考状态、swipe、计时和元数据更新。
3. 独立识别 TT `ReasoningHandler.updateDom()` 后，额外跳过中间的**思考区 Markdown/HTML DOM 绘制**；但**不修改** `updateReasoning()` 和 `process()` 的原生正则/状态处理。版本不匹配则只执行正文延迟，不破坏思考状态。
4. 完成/工具调用时依然执行原生 `onProgressStreaming(..., true)`，正常渲染完整内容，再走 TT `finishContent` 生命周期。
5. 手动停止时恢复原生钩子、安排一次原生 final 回填，仍保持 `onStopStreaming()` 的同步返回语义；更换聊天或 swipe 后不再进行旧回复异步回写。
6. 异常结束时先使用 TT 原生 final 方法补齐最后尚未提交的文本，然后调用 TT 原生 **异步** `onErrorStreaming()` 完成事件及 content finalization；不把异步处理误当作 ST 同步方法。
7. 校验 TT 原生方法源码形状（`writeStreamingMesText`、`chatSurface.getMessageElement`、final policy）后才启用。未匹配直接回退原生渲染；不做“渲完再隐藏”的无效优化。

### ST 兼容路径

ST 没有 TT 的 `writeMesText` 接入点。对于可识别的 ST 原生方法，实验继续略过中间的 `onProgressStreaming`，最终统一调用原生方法。新增停止时部分回复回填与 chat/swipe 身份检查。

## **仍未解决的风险**

- **思考正则仍是独立风险。** 实验已尝试延迟 TT 思考区的 Markdown/HTML DOM 绘制，但 TT 的 `ReasoningHandler.updateReasoning()` 在原生生成循环内仍会执行 REASONING 正则，`process()` 也持续运行。完整延迟这部分会改变思考状态和正则语义，尚未冒险改动。TavernHelper 或其他扩展自带的流式渲染也未被拦截。**不能把此功能宣传成消除所有正则计算。**
- **最终一次完整正则可能卡死。** 病态 ReDoS、巨型 HTML/iframe、WebKit OOM 仍可能让 TT 闪退。本功能不替代加速侠正则盾或危险卡检测。
- **多插件依赖。** 其他扩展若订阅每块 `STREAM_TOKEN_RECEIVED` 自行重渲，仍会继续执行；本实验不拦截或压制它们的事件。
- **兼容风险。** TT 2.5.1 的方法不是公开稳定 API，TT 2.3/2.4/后续构建可能失配。安全回退即视为**未生效**，不是性能测试通过。
- 停止/断线可能触发一次昂贵的最终渲染；在编辑、切卡和自动 swipe 等并发情况下，必须继续实机验证无旧文本回写。
- API 超时依赖上游与代理实际发送数据；`stream: true` 不保证一定不会发生 504。

## 源码核对和自动化

- TT 标签 `v2.5.1`：`src/script.js` 的 `StreamingProcessor`、`createStreamingMesTextWriter()` 和 `ReasoningHandler`。
- 已用 TT v2.5.1 原始源代码静态确认适配识别条件：正文写入、原生最终渲染、writer 内部调用、思考处理路径均存在。
- 已执行 **11/11** 项 JavaScript 模拟单元用例（实际提交代码），包括 TT 原生状态保留、正文及思考区预览延迟、一次最终渲染、停止回填、异步 error、旧 swipe 隔离、降级回退、ST 原生回归、关闭及销毁恢复。**这是模拟测试，不等于 iPhone WebView 实机验证。**
- 仓库附带 Node 用例：`node --test tests/fake-stream-display.test.mjs`；测试文件已提交，尚未在仓库 Node CI 中运行。

## TT 2.5.1 实机验收矩阵

仅在可恢复的测试数据/角色卡环境试用，不应先交给高频闪退用户。

1. 开关 OFF 同卡/同预设录一次 60–120s 流式生成的正文 DOM 刷新次数、内存与长任务；ON 再对照。两轮都保持 `stream:true`。
2. 确认状态为「TT 专用假流式生效」，且 `skippedFrames > 0`；若显示不兼容，就是原生模式，不能用于比较提速。
3. 比对最终正则/Markdown/思考/多 swipe/HTML 卡内容与 OFF 完全一致。
4. 逐项测**手动停止、网络错误、继续生成、重生成、自动 swipe、工具调用、切换聊天和前后台切换**。检查不丢字、不串楼、不丢 metadata。
5. 对强制长思考模型单独测 reasoning 区耗时，核对 `skippedReasoningDom`、`finalReasoningDom` 计数；区分**思考 DOM 绘制**与**思考正则**。如果剩余卡顿主要来自 reasoning 正则，另立安全方案，不擅自跳过其状态处理。
6. 如果有 TavernHelper `render.allow_streaming` 或其他逐 token 执行脚本，先记录其状态并按单一变量切换对比，避免把它们的重绘归因于 TT 本体。

**发布门禁：** ST Windows、ST iPhone、TT 2.5.1 至少各一轮核心路径，以及一轮停止/断线；报告完整且无丢消息后才能考虑发布；目前 PR 必须保持 Draft。
