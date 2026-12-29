# verify-article-structure-cli

基于 **puppeteer 真实浏览器**的文章结构检测 CLI，对指定 HTML 文件检测已实现的规则（含布局类规则 `height-nodisplay` / `width` 差异 / `height:0` / `line-height` 实测叠字 / `margin` 可点击元素遮挡），并输出违规结果；`dedupe` 还能清理冗余嵌套。

当前 CLI 尚未接入规范第 3 章的字体检测，以及第 2.2、2.3 节的 `span[leaf]` / `section[nodeleaf]` 结构检测。`redundant-node` 仅预留文案和跳过的用例，尚未纳入规范或实现检测。检测通过并不代表已覆盖规范全部要求。

本子目录**自包含**：自带 `package.json` 显式声明 `puppeteer` / `esbuild` / `tsx` 等依赖，可独立 `pnpm install`。它就位于 `verify-article-structure-spec` 仓内，直接复用本仓的 `cases.config.js` 与 `__tests__/fixtures/` 作为回归用例。

## 为什么保留 puppeteer(不去浏览器化)

引擎 `verifyArticleStructure` 的布局类规则强依赖 `getBoundingClientRect` / `offsetHeight` / `getComputedStyle` 的真实浏览器测量，jsdom 等无头 DOM 方案做不了布局，只能跑收集阶段规则，对一个「样式检测工具」是硬伤。因此本 CLI 使用 puppeteer 完成布局测量。

## 安装

```bash
cd cli
pnpm install --ignore-workspace   # 或 npm install
```

### puppeteer Chromium 安装

`pnpm install` 时 puppeteer 会自动下载对应版本的 Chromium 到本地缓存（`~/.cache/puppeteer`），首次安装需要联网下载（约几百 MB）。

**CI / 受限网络环境**：若 Chromium 自动下载失败，可跳过下载并使用系统已安装的 Chromium：

```bash
# 1. 跳过 puppeteer 自带 Chromium 下载
PUPPETEER_SKIP_DOWNLOAD=true pnpm install

# 2. 指定系统 Chromium 路径运行
PUPPETEER_EXECUTABLE_PATH=/path/to/chrome pnpm check ./article.html
```

`browser-runner.ts` 会读取 `process.env.PUPPETEER_EXECUTABLE_PATH` 作为 `executablePath`（未设置则用 puppeteer 自带 Chromium）。

## 使用

在 `cli/` 目录执行（`pnpm check` = `check` 检测，`pnpm dedupe` = `dedupe` 清理冗余嵌套）：

```bash
cd cli

# 检测本地 HTML 文件
pnpm check ./path/to/article.html

# 检测线上文章 URL（截取 #js_content innerHTML）

# 输出结构化 JSON
pnpm check ./article.html --json

# 清理冗余嵌套并输出清理后的 HTML
pnpm dedupe ./article.html --out=./cleaned.html
```

也可以用 tsx 直接跑源码：

```bash
cd cli
pnpm check ./article.html
```

### 参数

```
Usage: pnpm check <file.html> [options]   # check

位置参数：
  file              HTML 文件路径（必填）

选项：
  --json            输出结构化 JSON
  --debug-sandbox   调试模式：浏览器窗口保持打开（headless=false）、sandbox 保留在 DOM 中便于审查、
                    打印 4 条精简日志（img fallback / screenFindings / hasWidthVariance / 最终结果）
  --executable-path=<path>  指定 Chromium 可执行文件路径（同 PUPPETEER_EXECUTABLE_PATH）
  -h, --help        帮助
```

#### 调试示例

```bash
# 调试布局检测问题：浏览器窗口会弹出，console 里可看到详细的多屏测量数据
pnpm check ./article.html --debug-sandbox

# 调试 + JSON 输出
pnpm check ./article.html --debug-sandbox --json
```

### 退出码

| 场景 | 退出码 |
|------|--------|
| 检测通过（无违规） | 0 |
| 检测到违规 | 1 |
| 执行异常（puppeteer 启动失败 / 抓取失败等） | 2 |

## dedupe —— 冗余嵌套清理

`dedupe` 是 `check` 的姊妹能力：check 报「哪里有冗余嵌套」，clean 直接「把冗余嵌套层真删掉」并输出清理后的 HTML。两者组合形成「检测 → 清理 → 复测清零」闭环。

### 机制

clean 读 HTML → **jsdom** 解析成 DOM（中间态）→ `domToAst` 转成**可变 AST**（节点结构对齐 UE.uNode）→ `deleteNestNode({ isNeedDelete: true })` 在 AST 上跑真删 → `stripNestLevelAnnotations` 去掉检测标注 → `astToHtml` 序列化回 HTML → 输出。

关键纠偏：`check` 的 `runVerify` 用 `container.innerHTML = html` 在**真实 DOM** 上跑 `deleteNestNode`，而 `isNeedDelete` 真删分支的 4 处赋值（`currentNode.parentNode = ...` / `children[0] = ...`）在真实 DOM 上是 no-op（`parentNode` 只读、`children` 是 live HTMLCollection）。clean 的正解是把 HTML 转成**可变 AST**（普通 JS 对象树，`parentNode` / `children` 都是可写属性）再调真删，让那 4 处赋值真正生效。

### 为什么用 jsdom 而非 puppeteer

`deleteNestNode` 真删是**纯树操作**——只读 `tagName` / `style` 属性 / `.children` 结构，不碰 `getComputedStyle` / `offsetHeight` / `getBoundingClientRect`。clean 不需要布局测量，jsdom（纯 Node，无 Chromium 进程）足够且更轻（启动快、CI 友好、无 Chromium 下载依赖）。`check` 必须用 puppeteer 是因为它要跑布局类规则，clean 不背这个包袱。

唯一用 puppeteer 的场景是 `--verify` 复测 nestNodes 数——因为复测要走 `check` 的完整检测链路（含布局规则判定 nestNodes），必须真实浏览器。默认 clean 不开 `--verify` 就不启 Chromium。

### round-trip 保真

对已经干净（无冗余嵌套）的 HTML，clean 输出与输入**语义等价**：`<p>普通段落</p>` 进、`<p>普通段落</p>` 出。可接受的归一：属性引号统一双引号、void 元素统一 `<br/>` 自闭合（HTML 等价）。clean **不做** UE `isText` 的多空格压缩，仅做 `& <>` 转义，避免改变可见空白。

### 使用

在 `cli/` 目录执行（`pnpm dedupe` = `dedupe`）：

```bash
cd cli

# 清理本地 HTML 文件，结果写 stdout
pnpm dedupe ./path/to/article.html

# 清理后写入指定文件
pnpm dedupe ./article.html --out=./cleaned.html

# 抓取线上文章并清理

# 清理并复测 before/after nestNodes 数（走 puppeteer）
pnpm dedupe ./article.html --out=./cleaned.html --verify
```

### 参数

```
Usage: pnpm dedupe <file.html> [options]   # dedupe

位置参数：
  file              HTML 文件路径（必填）

选项：
  --out=<path>      清理后 HTML 写入指定文件（默认写 stdout）
  --verify          额外用 puppeteer 跑 before/after nestNodes 数，打印到 stderr
  -h, --help        帮助
```

### 退出码

| 场景 | 退出码 |
|------|--------|
| 清理成功（clean 不区分违规/合规，总是输出清理结果） | 0 |
| 执行异常（读取来源失败 / jsdom 解析失败 / 抓取失败等） | 2 |

> `--verify` 的 before/after 信息走 **stderr**，保证 stdout 是纯 HTML（可 `pnpm dedupe f.html --verify > out.html` 重定向）。

### 与 check 的关系

| 维度 | `check` | `dedupe` |
|---|---|---|
| 职责 | 检测已实现的样式与结构规则（puppeteer，含布局类） | 真删冗余嵌套层，输出清理后 HTML |
| deleteNestNode 模式 | `isTest: true`（干跑只检测） | `isNeedDelete: true`（真删，改 AST 结构） |
| 跑在哪 | 真实 DOM（`innerHTML` 建容器） | 可变 AST（DOM→AST 转换） |
| 浏览器 | puppeteer（必需，跑布局规则） | jsdom（默认）；puppeteer（仅 `--verify`） |
| 退出码 | 0 无违规 / 1 有违规 / 2 异常 | 0 成功 / 2 异常 |

## fix —— 规则修复

`fix` 是检测的下一环：check 报「哪条规则违规」，fix 直接「改掉违规点」并输出修复后的 HTML（当前已实现 `margin`、`pre`、`width`、`caret-color`、`animate-begin`、`height`，后续规则逐步接入）。

### 已实现：pre（规范 1.8）

编辑器有时把普通正文包进 `<pre data-pm-slice="0 0 []">`，`<pre>` 默认 `white-space: pre`，窄屏不换行、文字水平截断。修复策略：**非代码用途的 `<pre>` 整体转为 `<p>`**——属性（margin 等）与子节点原样保留，仅剔除行内 `white-space` 声明，文字恢复正常换行。与 dedupe 的真删同理：摘掉违规包装层，保住内容。

以下 `<pre>` 保持原样（规范"允许场景"）：

- 含 `<code>` 的代码块
- 行内 `overflow-x` / `overflow` 为 `auto` / `scroll`（可横向滚动）
- 行内 `white-space: pre-wrap` / `break-spaces`（已可换行）
- 空文本（纯空白/零宽字符）

### 已实现：width（规范 1.4）

编辑器在图片、表格或容器上写死像素宽度，或使用过大的水平外边距，导致「居中布局不一致 / 宽度差异 / 溢出」。修复策略：**保留作者排版意图，改成响应式**：

- **图片**：行内图片写死 `width: 644.922px` 后会与文字挤在同一行，宽屏左偏、窄屏被压成整行。修复 = 追加 `display: block` + `margin-left/right: auto`（必要时补 `max-width: 100%`），图片独占一行、任意屏幕居中。内联 `max-width` 写成超大 px（如 `max-width: 858px !important` 压过响应式上限）时改写为 `max-width: 100%`（保留 `!important`）。
- **表格与单元格**：表格自身固定 px 宽度（如 `width: 577px`）改为 `width: 100%`；行内单元格固定像素列宽（内联 `style`、HTML `width` 属性或 `data-colwidth`）按该行像素总和换算成百分比（200+400px → 33.33%/66.67%）。部分单元格缺省的混合行，缺失列按已知列的平均宽度补齐（81+224+? → 17.7%/48.96%/33.33%）。
- **普通容器**：非图片 / 非 SVG / 非表格元素上的大固定宽度（≥ 375px，最窄检测屏幕）改为 `width: 100%`（缺少 `box-sizing` 时补 `border-box`），宽屏不再左偏留白、窄屏不再被压满。
- **水平 margin 溢出**：左右正 margin 之和超过 375px 时（如 `margin-left: 294pt`），从最大的一侧开始把 margin 归零，直到剩余水平 margin 能放进最窄屏幕；`auto` 居中与纵向间距保留。

以下保持原样：

- 无固定像素宽度（`auto` / `%` / `calc` / `vw` / `em` 等）
- 固定宽度 < 375px 的小图（图标 / 头像，改成块级会打断行内文字流）
- 固定宽度 < 375px 的普通容器（圆点 / 色条 / 间隔 / 卡片内层小容器等装饰元素）
- 位于 `inline-block` / `flex` / `grid` / `float` 卡片布局内的图片（该布局是刻意的，auto margin 语义不同）
- 带 `data-ignore-width` 豁免标记（节点及其子树）
- `<svg>` 内部元素
- `ProseMirror-separator`（编辑器光标占位）
- 已是 `display: block` 且左右 margin 为 `auto`（幂等）
- 行内混用 px 与显式非 px 宽度（百分比 / auto / calc）的表格行
- 小于 375px 的普通水平 margin（正常缩进 / 居中留白）

### 已实现：caret-color（规范 1.2）

内联 `caret-color` 被设为透明（如 `rgba(0, 0, 0, 0)`）会导致编辑时光标不可见。修复 = **移除这条透明声明**，回退浏览器默认可见光标，其余内联样式保持不变；非透明 `caret-color` 不动。

### 已实现：animate-begin（规范 1.7）

SVG SMIL 动画（`animate` / `animateTransform` / `animateMotion`）的 `begin` 只写了 `touchstart`、没有 `click`，PC 端鼠标无法触发。修复 = **在 `begin` 末尾追加 `; click`**（已有分号结尾时不重复加分号）：

- `begin="touchstart"` → `begin="touchstart; click"`
- `begin="touchstart+0.05; 2s"` → `begin="touchstart+0.05; 2s; click"`

已包含 `click` 的 `begin` 保持原样。

### 已实现：height（规范 1.5.1）

容器设置 `height: 0` / `height: 0px` 但内部有文字，移动端文字会被隐藏。修复 = **把 `height` 改为 `auto`**，保留其他内联样式。

以下保持原样：

- 无文字内容的容器（仅有图片 / 空白）
- `<svg>` 内部元素
- SVG 交互容器内（`data-mode="svg"`，含自身及后代）
- 其他非 0 的 height

### 已实现：元素重叠遮挡（规则 key：margin，规范 1.9）

检测（`verify`）：口径为**可点击/可交互元素不得盖住其他内容**（纯样式的装饰重叠不报）。按 375 / 585 / 677 三种屏幕宽度渲染后的几何结果判定，不再以负 `margin` 数值（旧口径 ≥ 50px）作为准入门槛：

- **A 方向（默认开启）：** 可点击/可交互元素（链接 `<a>`、带链接或小程序跳转（`data-miniprogram-appid` / `data-miniprogram-path`）的图片、可点击 SVG、视频/音频/iframe、`mp-*` 组件、带事件属性或交互 `role`/`tabindex`/`contenteditable` 的元素）盖住其他内容即报告。文字行每行取 3 个采样点（中心点被盖或 ≥2 点被盖命中）；图片/卡片/SVG 取 4×4 共 16 个格心采样点（被盖 ≥5 个命中）。
- **B 方向（默认关闭）：** 静态内容盖住可点击/可交互内容不报告，可通过 `layoutDetectOptions.includeOcclusionB = true` 临时开启（实现保留在 `occlusion-geometry.ts`，方案记录见 `docs/occlusion-detection-design.md` §10）。
- **成因提示：** 负 `margin` / `transform` 只作为命中后的成因信息随条目输出（如 `margin-top:-258.078px`），不是判罚前提；`transform`、绝对定位造成的遮挡同样命中。
- **放行：** 纯样式的装饰重叠（背景色块、贴纸、装饰线条、无交互装饰 SVG、不带链接的装饰图片）；可点击元素覆盖自己的内容；`pointer-events: none` 元素；有效不透明度 ≤ 0.05 的不可见可点击元素（含 `opacity: 0` 或子树整体 `opacity: 0` 的隐藏图片链接）；自动 SMIL 布局重排动画中的元素；带 `data-ignore-margin` 的子树。SVG 是否可点击按其内部链接（含小程序跳转）、事件属性、交互 `role`/`tabindex` 及 `click`/`touchstart` 触发的动画判断（`pointer-events="none"` 分组不算）；仅切换 `visibility`/`display` 的点击隐藏动画（编辑器动画块常见 `<set begin="click">`）不算可点击。

修复策略（**按几何检测命中驱动**）：检测阶段会给实际命中的可点击/可交互遮挡节点盖上 `data-violation-id="violation-<段号>-o<序号>-<时间戳>"` 标记；修复器只处理带该标记的遮挡节点，沿与检测一致的成因链（遮挡节点自身及最多 4 层祖先）找到首层负 `margin` 成因，**只把该层的负侧改为 `0px`**，不整条删除 `margin`——简写里其他侧的正常间距或 `auto` 居中会保留。不再有 50px 静态阈值：

- `margin: -46.67% 0 0` → top 归零，其余侧保持 0
- `margin: 10px 0 -60px 0` → 仅 bottom 归零，top 的 10px 间距保留
- `margin-left: -60px; margin-right: auto` → 仅 left 归零，`right: auto` 保留
- 命中遮挡但负 margin 只有几像素（如 `-8px`）同样按命中归零（旧口径会漏修）

以下保持原样（计入 `skippedCount`）：

- 命中的成因是 `transform` / 绝对定位 / 普通文档流重叠（没有负 `margin` 可改，不盲目改写）
- 命中节点带 `data-ignore-margin` 豁免标记
- 成因元素位于段落根之外（避免跨段修改）
- `<svg>` 内部元素（margin 不产生布局效果）

未命中的负 `margin`（没有遮盖检测标记）一律不动，无论幅度多大。注意：遮挡标记由 `verify`（几何检测）在 DOM 上盖出，`fix` CLI 的 jsdom 流程不会重新做布局检测，因此直接对没有检测标记的原始 HTML 运行 `fix` 时不会改任何 `margin`；在编辑器弹窗链路（先 `verify` 再对同一份 DOM 调 `fixers.margin`）中标记天然存在。

### 外部引用（npm 包 API）

Node 侧走 `./fix` 子路径导出（CJS/ESM 双格式，jsdom 为运行时依赖随包安装）——传 HTML 字符串、返回修复后 HTML：

```js
// ESM
import { runFix } from 'verify-article-structure/fix';
// CJS
const { runFix } = require('verify-article-structure/fix');

const { html, reports } = runFix(sourceHtml);
// html         修复后的 HTML 字符串（不包 <body>，fragment 原样往返）
// reports.pre   { fixedCount, skippedCount, items: [{ before, after }] }
// reports.width { fixedCount, skippedCount, items: [{ before, after, kind, width?, percent?, sides?, previous? }] }
// reports.margin { fixedCount, skippedCount, items: [{ before, after, sides, previous }] }
// reports['caret-color']  { fixedCount, skippedCount, items: [{ before, after }] }
// reports['animate-begin'] { fixedCount, skippedCount, items: [{ before, after, previous, value }] }
// reports.height { fixedCount, skippedCount, items: [{ before, after, previous }] }
```

浏览器侧（`.` / `./browser` 出口，webpack 消费 `verify-article-structure`，或 script 标签引 `dist/verify-article-structure.browser.js`）导出纯 DOM 版 `fixPreViolations` / `fixWidthViolations` / `fixMarginViolations` / `fixCaretColorViolations` / `fixAnimateBeginViolations` / `fixHeightViolations`（不依赖 jsdom）——传真实 Element 原地修复：

```js
import {
  fixPreViolations,
  fixWidthViolations,
  fixMarginViolations,
  fixCaretColorViolations,
  fixAnimateBeginViolations,
  fixHeightViolations,
} from 'verify-article-structure';

const preReport = fixPreViolations(document.querySelector('#js_content'));
const widthReport = fixWidthViolations(document.querySelector('#js_content'));
const marginReport = fixMarginViolations(document.querySelector('#js_content'));
const caretReport = fixCaretColorViolations(document.querySelector('#js_content'));
const animateReport = fixAnimateBeginViolations(document.querySelector('#js_content'));
const heightReport = fixHeightViolations(document.querySelector('#js_content'));
// report: { fixedCount, skippedCount, items: [{ before, after, ... }] }
```

### fixers 注册表 —— 弹窗「修复」按钮显隐（mmbizweb 场景）

三个出口（CLI 不暴露）都额外导出按违规 key 索引的修复器注册表：

- `fixers: Record<string, (root: Element, opts?) => { fixedCount, skippedCount, items }>` —— key 对齐 `verifyArticleStructure` 返回的 `inValidInfo` key（当前 `margin`、`pre`、`width`、`caret-color`、`animate-begin`、`height`）
- `FIXABLE_RULES: string[]` —— 当前有自动修复器的规则 key 列表
- `isFixableRule(key: string): boolean` —— 某个违规 key 是否有自动修复器

每个修复器都接受 `{ dryRun: true }`：**不改 DOM、只返回与真实运行一致的报告**（`items` 中 `after === before`）。弹窗按钮的两级判定：

```js
import { fixers, isFixableRule } from 'verify-article-structure';

const res = verifyArticleStructure(html /* 或直接跑 DOM 版 */);
const violations = res.inValidInfo || {};

for (const key of Object.keys(violations)) {
  // 粗判：该规则有没有自动修复器（line-height/opacity 等直接 false → 不显示按钮）
  if (!isFixableRule(key)) continue;
  // 细判：dryRun 预演一遍，真有可修的点才显示（全部被豁免/小图标/特殊布局时 fixedCount=0 → 不显示）
  const probe = fixers[key](document.querySelector('#js_content'), { dryRun: true });
  if (probe.fixedCount > 0) showFixButton(key);
}
```

点击「修复」时去掉 `dryRun` 再调一次即原地修复，`fixedCount` 就是实际修复数。

命令行侧随 bin 一起发布：`npx verify-article-structure fix ./article.html --out=./fixed.html`。

### 使用

```bash
cd cli

# 修复并输出到 stdout（报告走 stderr）
pnpm fix ./article.html

# 修复后写入指定文件
pnpm fix ./article.html --out=./fixed.html
```

### 退出码

| 场景 | 退出码 |
|------|--------|
| 修复成功（不区分是否有违规，总是输出修复结果） | 0 |
| 执行异常（读取来源失败 / jsdom 解析失败等） | 2 |

> 修复统计（`pre: N 处已修复，M 处保持原样` / `width: ...` / `margin: ...` / `caret-color: ...` / `animate-begin: ...` / `height: ...`）走 **stderr**，stdout 是纯 HTML。

## 探针（probe）

`src/probe.ts` 是最小可行性探针，验证 puppeteer 注入 esbuild browser bundle 后能在给定 HTML 上跑通完整规则（含布局类）。apply 阶段第一步先跑探针，通过后才铺开 CLI 主体。

```bash
cd cli
pnpm probe
```

## 引擎源码归属 / 可开源策略

本 CLI 是**自包含**的：检测引擎已 vendor 进 `cli/engine/`（TypeScript），不再通过相对路径引用父级 engine 包的 `src/` 或 `dist/`。`src/bundle-loader.ts` 的 esbuild entry 直接指向 `engine/index.ts`，产物落到 `cli/dist/`。因此把 `cli/` 单独抽成开源仓库即可跑，无需连带父级 engine 包。

### engine/ 是 CLI 的独立真理源

`cli/engine/` 是本 CLI 自带的检测引擎（TypeScript），按检测职责重新划分模块（`rules/` 每规则一文件、`collect.ts` / `layout.ts` / `paragraph.ts` / `nest.ts` / `dom.ts` / `darkmode.ts` / `types.ts`）。它是 CLI 的独立真理源，不再依赖任何外部 engine 包；行为正确性由本仓 `cases.config.js` 的 badcases/goodcases 回归用例保障。

> `cli/engine/` 做过**从零重写**：丢弃了原 JS 怪癖（`__lhFallbackPush` monkey-patch、`overflowOnly` 魔法字段、`redundantNodeResult` 死代码等），结构与检测职责对齐。

### darkmode 换包

不再 vendor 55KB 的 minified UMD bundle，改用 [mp-darkmode npm 开源包](https://www.npmjs.com/package/mp-darkmode) 做暗色转换。

### 注释规范

`cli/engine/` 与 `cli/src/` 的代码注释统一用**简短英文**（一行说清意图）。引擎内的规则文案字符串（`rule` / `message` / `rules` 字面量）保持原中文不变——它们是检测输出的一部分，改动会改变行为契约。CLI 面向用户的 stdout 输出（HELP 文本、人类可读结果、错误提示）也保持中文。

## 测试

```bash
cd cli
pnpm test              # behavior 回归 + cli E2E + clean E2E + fix E2E 全跑
pnpm test:behavior     # badcases/goodcases 行为回归(本仓 cases.config.js + fixtures)
pnpm test:e2e          # cli 5 个 E2E（违规/干净/--json/--help/缺来源）
pnpm probe             # 最小可行性探针
```

`tests/behavior/regression.test.ts` 是 vendor + 重构的行为安全网：用 puppeteer 注入 cli vendor bundle，对本仓 `cases.config.js` 的每个 badcase/goodcase fixture 跑检测，断言 `Object.keys(inValidInfo) ⊇ expectInvalidKeys`（badcase）或 `isValid === true`（goodcase）。refactor 前后都必须全过。

## 架构

```
cli/
├── package.json              # 自包含依赖（puppeteer / esbuild / tsx / vitest）
├── tsconfig.json             # NodeNext / ESM / strict；include engine/**/*.ts
├── vitest.config.js
├── README.md
├── .gitignore
├── engine/                   # 引擎检测逻辑（cli 独立真理源，从零重写的 TS）
│   ├── index.ts              # verifyArticleStructure 入口编排
│   ├── types.ts              # 收紧的类型定义
│   ├── rules-text.ts         # 规则文案字面量（产品文案，逐字保留）
│   ├── paragraph.ts          # 段落切分（原 get_para_list）
│   ├── nest.ts               # 嵌套检测（deleteNestNode isTest 模式）
│   ├── dom.ts                # isMarkNode / specialTags / isEmptyParagraph
│   ├── collect.ts            # 收集阶段：段落 BFS + 调各规则 checker
│   ├── layout.ts             # 布局阶段：sandbox 多屏测量 + width/line-height/pre/height/margin 判定
│   ├── interactivity.ts      # §1.9 可点击/可交互元素识别（链接、事件、交互 role、可点击 SVG）
│   ├── occlusion-geometry.ts # §1.9 几何遮挡检测（内容采样点 × 可点击根，A 方向默认开、B 方向 includeB=false 关闭）
│   ├── fix/                  # 规则修复函数（每规则一个 fix*Violations）
│   │   ├── pre.ts            # pre → p（规范 1.8，保属性保内容、剔除 white-space）
│   │   ├── width.ts          # 固定宽度 img → 居中块 / 表格 th → 百分比（规范 1.4）
│   │   └── index.ts          # barrel
│   └── rules/                # 每规则一个纯函数文件 + 共享 helpers
│       ├── font-family.ts / opacity.ts / caret-color.ts / line-height.ts
│       ├── width.ts / text-align.ts / animate-begin.ts / height-zero.ts / pre.ts
│       ├── helpers.ts        # getInlineStyleValue / isTransparentRgba
│       ├── types.ts          # RuleContext / RuleCandidate
│       └── index.ts          # barrel
├── src/                      # CLI 外壳（重构 TS，行为不变）
│   ├── index.ts              # check 入口：参数解析 + 主流程 + 退出码
│   ├── clean.ts              # dedupe 入口：参数解析 + 清理流程 + 退出码
│   ├── clean-runner.ts       # jsdom parse → domToAst → deleteNestNode 真删 → astToHtml
│   ├── fix.ts                # fix 入口：参数解析 + 修复流程 + 退出码
│   ├── fix-runner.ts         # jsdom parse → 规则修复（真实 DOM）→ 序列化
│   ├── ast/                  # DOM↔AST 转换 / 序列化（对齐 UE.uNode 结构）
│   │   ├── ast-convert.ts    # jsdom Node → 可变 AstNode（挂 parentNode 双向链）
│   │   └── ast-serialize.ts  # AstNode → HTML（void 自闭合 + 转义 + 去 data-nest-level）
│   ├── types/jsdom.d.ts      # jsdom 最小类型声明（包无自带 .d.ts）
│   ├── browser-runner.ts     # puppeteer launch + 注入 bundle + 建游离 div + evaluate
│   ├── bundle-loader.ts      # esbuild 打包 engine/index.ts → cli/dist/
│   ├── fetch-article.ts      # URL 抓取（截取 #js_content innerHTML）
│   ├── result-formatter.ts   # 人类可读 + --json
│   └── probe.ts              # 最小可行性探针
├── tests/
│   ├── cli.test.ts           # check E2E 测试（5 个）
│   ├── clean.test.ts         # dedupe E2E 测试（8 个）
│   ├── fix.test.ts           # fix E2E + fixers/dryRun 测试（17 个）
│   ├── behavior/regression.test.ts  # badcases/goodcases 行为回归
│   └── fixtures/
└── dist/                     # esbuild 产物（自建，不再读 ../dist）
```
