# TT / 酒馆助手收尾重复刷新 · 上游协作候选

状态：**源码整改候选，尚未安装或发布到 TT / 酒馆助手；加速侠正式版行为不变。**

目标：解决假流式结束后的重复 ChatSurface 投影刷新，而非减少消息业务事件。历史实测中，两次投影刷新分别耗时约 689ms 和 456ms，三个挂载楼层被替换六次，末楼 iframe 创建两轮；这些耗时包含等待，并不能证明两个调用的具体归属。

## 代码事实

- TT [v2.5.1](https://github.com/Darkatse/TauriTavern/tree/v2.5.1) 的原生 `finalizeMessageContent` 在消息接收逻辑之后提交最终内容，再发 rendered 事件。宿主 ChatSurface 对象和控制器被冻结，公开 participant v1 不提供拦截/合并刷新接口。
- 酒馆助手 [4.13.1 对应提交](https://github.com/N0VI028/JS-Slash-Runner/tree/c4ff2073e7f2a68fd5d1be17be62f5c9eeff1c10) 的 `src/panel/Render.vue` 在正深度下为两种 rendered 事件和删除事件调用 `redisplayChat({startIndex:0,fade:false})`。业务 API 例如 `setChatMessages` 还可能明确请求一次刷新，必须保留；不可将所有刷新简单合并成一个空 Promise。
- TT 的 `rerenderChatMessage` 路径使用同步格式化，现有 `refreshChatContent` 使用宿主异步批格式化/正则保护并保留 message root。不能为了局部更新转回同步路径。

## 两个独立改动

| 补丁 | 基准 | 行为 |
|---|---|---|
| `js-slash-runner-4.13.1.patch` | `c4ff2073e7f2a68fd5d1be17be62f5c9eeff1c10` | 助手利用现有 participant prepare/commit/lease 记住真实已提交的渲染资格、格式化深度、消息版本、渲染配置和宏依赖。只改它自己的深度维护回调。如果此前一次完整刷新已使全部挂载楼层状态一致，跳过第二个全量请求；若有待更新楼层，优先调用下方宿主新增作用域接口。原 TT 2.5.1 无此接口时，必须保留原完整刷新。 |
| `tauritavern-2.5.1.patch` | `9e19cdfae3044ec95ca99b84e220abb5d3ca37d7` | 新增命名导出 `refreshChatMessageContents(ids)`，仅批格式化并提交指定且已挂载的楼层，保留根节点、其余 runtime 与原来的全量刷新入口。空集合不会刷新全库；切聊、消息被替换时取消过期提交；同一消息内容在等待期间改变则回退原全量刷新。 |

助手使用新宿主接口前进行 feature detection。旧 TT 无接口时，仅在已确认没有任何待更新楼层且无动态宏/不确定状态时省去重复请求。若存在宏依赖、深度或配置变更、未知 commit、编辑/流式中间内容、历史页超出有界检查范围、非正常末楼事件等，保留原行为。**显示正则 minDepth/maxDepth 也会随新增楼层变化**，所以不能只看酒馆助手的 iframe 深度；必要时仍需更新历史楼层。显式业务刷新、删除、设置刷新、变量更新、正则盾、事件顺序均未强制拦截。

宏参与、模板外部依赖及其他第三方渲染器的完整实际卡片兼容，仍须由两边维护者审核。当前补丁故意仅支持可证明的深度维护路径，不保证每种卡片都能省去第二轮。

## 复现和验证

在独立的源码 checkout（不是正在使用的 TT 或酒馆助手安装目录）分别应用相应补丁。先检查基准提交，不向第三方项目自动推送：

```sh
# JS-Slash-Runner 源码目录
git apply --check /path/to/js-slash-runner-4.13.1.patch
git apply /path/to/js-slash-runner-4.13.1.patch
node --test tests/managed-depth-refresh.test.mjs

# TauriTavern 源码目录
git apply --check /path/to/tauritavern-2.5.1.patch
git apply /path/to/tauritavern-2.5.1.patch
node --test tests/chat-surface-*.test.mjs
# 完整 WebView 构建和既有浏览器测试需要 TT 开发依赖
```

本次 Node 24：助手深度规划 5/5，TT ChatSurface 12/12（4 个新增作用域回归），加速侠假流式/收尾/移动端 79/79。新增 TT WebView 测试覆盖根/iframe source 保留，但尚未执行：当前环境缺少前端构建依赖，离线安装未能解析锁文件所需包。未生成安装包，也未修改实际酒馆或用户的聊天数据。

## 下一步

1. 需要酒馆助手维护者接受改动，或用户明确提供可发布的助手兼容 fork；完整局部异步刷新另需 TT 新宿主接口。不能通过加速侠发布 Stable 自动替换外部扩展。
2. 具备可运行组合后，只需要同一张重卡的一次 ChatSurface 收尾专项测试：保留原生虚拟化和助手配置，详细追踪打开，正常生成，等 5 秒复制本轮排查。
3. 核对完整文字、变量更新、显示正则、历史深度、末楼 iframe、停止/重 Roll/切聊和手动刷新；对比整段投影刷新次数、节点重复替换、iframe 重建、末次收尾长帧。两边兼容测试未通过之前不宣布修复完成。
