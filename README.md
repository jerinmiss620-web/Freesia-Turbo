# ⚡ Freesia Turbo · 加速侠

**作者**：小松鼠 & Gemini · **当前版本**：`v1.5.8`（正式版） · **更新记录**：[CHANGELOG.md](CHANGELOG.md)

专为 **SillyTavern / TauriTavern** 打造的原生第三方性能优化与全链路诊断扩展——**零修改酒馆核心文件、零 iframe 额外开销、各项优化独立开关、关闭即还原原生行为**。

> **性能数据口径说明**：不同设备、浏览器、酒馆版本、聊天楼层数、扩展组合及冷/热缓存状态下的提速幅度差异显著。本仓库不在 README 中引用固定提速百分比；请在你的实际环境中通过内置测速工具在冷/热缓存状态下各重复测试 ≥ 3 次，以中位数与 P95 为准。自动化模拟测试通过不等同于 SillyTavern / TauriTavern 实机兼容或实机提速结论。

---

## 🚀 快速开始

1. **安装**：打开 SillyTavern → 🧩 **扩展** → **安装扩展**，粘贴仓库地址 `https://github.com/jerinmiss620-web/Freesia-Turbo` 并确认，完成后硬刷新页面（`Ctrl + Shift + R`）。
2. **首次适配**：在 **扩展 → Freesia Turbo · 加速侠** 顶部查看 **「一键适配」**（自动识别宿主与常见优化扩展，也可手选柏宝箱、鸡尾酒、两者共用或其他优化扩展），预览后点击 **「一键应用推荐」**。面板卡顿时可切换 **「轻量（面板卡顿时）」**，切换前可点 **「恢复推荐前设置」**。
3. **检查更新与切换渠道**：
   - 折叠面板内置 **「🔄 检查更新」**（零启动后台请求，仅手动点击或展开面板时按需检查），自动对比远端 `manifest.json` 并读取 `CHANGELOG.md` 展示更新说明；Git 安装支持原地一键更新。
   - 默认跟随 **正式版（`main`）**，支持在扩展面板按需切换 **ST / TT 实验版（`tt-mobile-guard`）**。
   - 若为手动解压 ZIP 安装的非 Git 目录，面板会提示原因并提供复制 Git 安装链接与下载最新 ZIP 的快捷操作。

---

## ✨ 核心功能（对应控制面板四大标签页）

**酒馆原生 CSS 减负默认开启**。角色卡、UI 主题和第三方面板的特效降级仍默认关闭，可按需单独开启。

### 1. 性能优化

- **聊天渲染与长聊天滚动**
  - **长聊天滑动提速（聊天 DOM 虚拟化）**：仅挂载视口附近楼层与末段连续保护区（近末段 48～64 楼不反复摘挂与重写占位），提供划词/编辑锁定、无 scroll 事件安全回退与宿主 DOM 移动容错；TT 原生虚拟化接管时自动避让。
  - **历史消息智能分页**：仅在点击「加载更多」时按消息长度、HTML 特征与上一批耗时动态选择条数（上限 20 楼，遵守酒馆设置上限）。
  - **假流式显示**：保留网络流式传输（`stream: true`）与事件顺序，延迟正文预览（兼容时一并延迟思考预览）至回复结束后渲染；支持一键补齐/恢复与酒馆及助手渲染设置的联动。详见 [docs/fake-stream-display-experiment.md](docs/fake-stream-display-experiment.md) 与 [docs/mobile-guard.md](docs/mobile-guard.md)。
  - **番外与小剧场按需渲染（可选）**：设置捕获标签（默认 `sidestory`，支持中英文、`section > details` 等写法，也支持排除外层标签并自动尊重简单整标签删除正则），自动安装内置消除正则将完整番外从正文显示与 AI 历史上下文中剔除（原始聊天记录不变）。独立阅读器按篇沙箱渲染、关闭即卸载，提供目录分页/搜索/收藏/TXT 导出、最新楼层底部入口与可选悬浮球入口。
  - **隐藏楼层按需展开**：将已隐藏的历史楼层折叠为可按需展开的占位（不删消息，对楼层 DOM 提速无直接帮助）。
- **酒馆原生 CSS 减负（默认开启）**
  - 清理指定菜单、遮罩与按钮上的额外模糊和投影，把部分弹窗和移动端面板的双倍毛玻璃降回主题设定的强度。滚动时取消固定背景，限制部分控件的过渡属性，只对背景、角色、世界书和预设列表项启用布局与样式隔离。
  - 仅对酒馆原生样式表中可确认的双倍模糊做临时调整，保留原选择器、设备条件和优先级。原本无模糊、单倍模糊或已禁用模糊的界面不会被加上毛玻璃。其他减负规则插在酒馆原生样式之后、`#custom-style` 之前，不改写主题，不隔离聊天楼层。主题可用同等或更高优先级的规则覆盖。若希望恢复原生效果，在扩展抽屉或「性能优化」中关闭即可，刷新后保留选择。
- **视觉特效降级（三项相互独立，默认关闭，关闭即还原）**
  - **降级角色卡毛玻璃与重阴影**：切聊稳定后分批处理正文内部卡片、同源 iframe 及已识别卡片浮层的高耗特效，不改动宿主主题外壳与全局通配样式；配套独立开关 **禁止角色卡音乐加载与发声**、**冻结无限动画与帧循环**、**阻止卡片无限撑高**。
  - **降级 UI 主题高耗特效**：仅处理可访问的已识别宿主主题样式表，去除毛玻璃、CSS 动画与过渡（保留 `.fa-spin` / `.fa-spinner`），降级重盒/文字阴影与重滤镜；**会改变 UI 主题外观**。
  - **降级第三方面板高耗特效**：仅处理可确认的独立扩展/酒馆助手脚本面板（含开放 Shadow DOM 与有限内联声明），缩短动画过渡为近瞬时且循环限一轮、去除毛玻璃与重阴影；不监听聊天子树、不与主题或角色卡降级联动。
- **缓存、面板与输入加速**
  - **人设头像加载加速** / **世界书读取加速**（微任务直出缓存，含代际防竞态与 UTF-8 真实字节容量统计）。
  - **界面与切聊流畅优化**：人设抽屉懒加载（兼容 `Au-User管理器` 等第三方人设抽屉）、最近聊天缓存、背景墙与角色卡列表动态图片懒加载、背景切换/正则抽屉延迟、楼层重复 `<style>` 去重。
  - **大预设切换与拖动加速** & **ST 大预设按需刷新**：Sortable 合批、Tokenizer 持久化缓存，以及 100+ 条目隐藏面板期间合并刷新。
  - **大文本与粘贴防卡顿**：底栏与编辑框 ≥ 4,000 字保换行防回流，≥ 32 KB 自动临时切极速不折行防冻（附快捷切换与清空浮条），发完或删短后自动恢复。
  - **正则防卡死保护**：字面量预过滤、LRU 缓存、内置 PikeVM 线性引擎、Worker 超时隔离熔断，可选配合 `wasm-src/` 编译 Rust/WASM 引擎。
  - **局部正则列表轻量化**：≥ 100 行且列表隐藏时按需移开原生按钮区，管理时自动还原（使用前请先停用旧版独立轻量版脚本）。
  - **角色卡列表加速** / **世界书列表加速**：自适应行高 `content-visibility: auto` 渲染隔离，拖拽与编辑态自动豁免。
  - **屏外历史动画休眠** / **减少重复 DOM 写入**：暂停远离视口历史正文的无限 CSS 动画（不进入 iframe），减少加速侠自身控件的重复 DOM 写入。
- **前端协同辅助与清理**
  - **角色头像懒加载优化**（模板预标记）、**设置保存防丢队列**（并发保存串行化）、**背景图库预加载**、**MVU 框架提前预热**（仅空闲期 HTTP 预热白名单，不执行脚本）、**柏宝箱离屏拖拽实例回收**。
  - **自动清理已卸载旧扩展残留**：对照 `/api/extensions/discover` 只读扫描并安全清理 `disabledExtensions` 中的无效残留条目。

### 2. 测速检测

- **多模式测速与低干扰原生归因**：支持单次打开、开关回合、连续测速与预设切换测速；采用 LoAF、LongTask、网络、监听器与虚拟化直接埋点，停止测速期对全局 DOM / 存储 / JSON API 的侵入替换。
- **脚本与正则性能黑洞雷达（Radar 2.0.8）**：
  - 覆盖酒馆助手全局、当前预设与当前角色三类脚本树，支持外链脚本纯文本静态透视（绝不执行远程代码）与已核验正常源码指纹清单（`modules/verified-assessments.json`）。
  - 区分局部容器监听（含启动期 `body` 兜底）、有限重试 `setInterval`、常驻轮询、`eventSource.on` 事件订阅与 SVG 动态/高耗线索；使用隔离 Worker 对正则进行常规正文、未闭合标签、空白/换行夹心与弱锚点跨行前瞻双规模压测。
  - 支持单项报告复制、全库排毒完整报告一键复制及组合体检汇总。详见 [docs/regex-diagnostics.md](docs/regex-diagnostics.md)。
- **流式与滑动对照 / 免生成自检**：无本轮样本时可直接执行免生成自检；支持单轮生成与 20 秒滑动对照测试，用于对比单项开关前后差异。详见 [docs/mobile-guard.md](docs/mobile-guard.md)。
- **崩溃记录监测（黑匣子）**：极轻量记录发送后的同聊重载、生成与收尾 5 秒内的卡顿和中断线索，支持「复制重载记录」；主动静置取证可按需检测同值冗余属性覆写与高频容器归因。
- **切换角色时自动静态体检**：切卡时只读提示高危正则、HTML/动画负载与流式渲染冲突（同卡会话内仅提醒一次，不自动修改脚本或正则）。
- **Listener Shield 单点切聊静默**：定位第三方/助手 `CHAT_CHANGED` 监听器并支持可恢复的单点静默（严格保护酒馆核心与内置扩展）。

### 3. 整理显示

- **悬浮球收纳（悬浮寮）**：直接接入用户原版完整实现（贴边把手、图标收纳栏、原皮/纯字、单球/全局 24–40px 尺寸、排序、通知角标、桌宠代理、自动抓捕默认关闭），实际隐藏已收纳球体（`display: none`）以减少其可见特效绘制与 GPU 合成负担，并支持最小化后自动复归及开放 Shadow DOM 手动复认。
- **酒馆助手脚本执事**：基于黑洞雷达给出分类整理、重复/同名共存/相似/冲突检测，支持安全整理散落全局脚本、撤销快照与 JSON 备份导出。
- **重 Roll 执事**：在页内预览并确认清理当前聊天多余的 swipe 版本（支持楼层范围或隐藏角色回复，保留当前版本及对应变量；**清理不可逆，建议先导出备份**）。

### 4. TLE 专项诊断

- 沿用 Schema 2，支持纯酒馆 ST / Stable Core / Test Core **三组对照向导**、单环境标准采样、功能行为专项与旧报告导入。详见 [docs/guided-diagnostics.md](docs/guided-diagnostics.md)、[docs/diagnostics-v2.md](docs/diagnostics-v2.md) 与 [docs/diagnostics-delivery.md](docs/diagnostics-delivery.md)。

---

## 📦 手动安装

如果不便在酒馆内通过 Git 一键安装：

1. 在仓库页面点击 **Code → Download ZIP**（或下载 `main` 分支归档）并解压。
2. 将解压后的目录重命名为 `Freesia-Turbo`，放入 `SillyTavern/public/scripts/extensions/third-party/Freesia-Turbo/`（确认该目录下直接包含 `manifest.json` 和 `index.js`）。
3. 重启或硬刷新 SillyTavern 即可。

---

## 🧩 兼容性与隐私

- **SillyTavern（PC / 移动端）**：建议按需逐项开启其他优化并用内置测速验证效果。若移动端出现滚动定位异常，可单独关闭「长聊天滑动提速」。
- **TauriTavern（TT）**：TT 内置多项底层优化，建议优先使用「一键适配」推荐方案；TT 原生虚拟化接管时加速侠会自动避让，不建议在 TT 上一键全开。
- **隐私与安全**：扩展完全在浏览器本地运行与存储，不向外部服务器上传聊天记录、人设、预设或配置；不修改酒馆任何核心源码文件。

---

## 📚 专题文档

- [CHANGELOG.md](CHANGELOG.md)：版本更新说明（`v1.4.17`–`v1.5.8`）
- [docs/mobile-guard.md](docs/mobile-guard.md)：移动端闪退防护、假流式联动与对照测试
- [docs/fake-stream-display-experiment.md](docs/fake-stream-display-experiment.md)：假流式显示兼容机制与验证边界
- [docs/regex-diagnostics.md](docs/regex-diagnostics.md)：黑洞雷达正则诊断说明
- [docs/guided-diagnostics.md](docs/guided-diagnostics.md)：TLE 专项引导采样
- [docs/diagnostics-v2.md](docs/diagnostics-v2.md)：TLE 诊断 Schema 2 使用说明
- [docs/diagnostics-delivery.md](docs/diagnostics-delivery.md)：诊断系统交付与验收记录

---

## 🧪 自动化测试（Node.js 24）

在仓库根目录运行：

```bash
node --test tests/*.test.mjs
```

如需运行 Chromium 浏览器回归测试（需本机安装 Chrome/Chromium）：

```bash
CHROME_BIN="$(command -v google-chrome)" node tests/card-effects-browser.mjs
CHROME_BIN="$(command -v google-chrome)" node tests/sidestory-browser.mjs
CHROME_BIN="$(command -v google-chrome)" node tests/orb-dock-browser.mjs
CHROME_BIN="$(command -v google-chrome)" node tests/thirdparty-panel-effects-browser.mjs
```

---

## 📄 许可协议

本项目采用 [MIT License](LICENSE) 开源。
