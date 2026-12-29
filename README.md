# verify-article-structure-spec

> 微信公众平台文章结构验证**规范仓**——面向第三方编辑器开发者的排版合规指南、测试用例、本地检测 CLI 与反馈通道。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

---

本仓库制定微信公众号文章 HTML 结构的合规标准，并提供检测能力与反馈机制。供第三方编辑器及排版校验插件的开发者参考。

| 内容 | 文件 | 作用 |
|---|---|---|
| 📜 **规范文档** | [`verify_article_structure.md`](./verify_article_structure.md) | 所有检测规则的权威定义（章节号、阈值、判定逻辑） |
| 🖥️ **本地检测 CLI** | [`cli/`](./cli/) | 本地检测已实现的规则（`check`）+ 清理冗余嵌套（`dedupe`），puppeteer 真实浏览器 |
| 🧪 **测试用例** | [`cases.config.js`](./cases.config.js) | 违规用例（badcases）+ 合规反向用例（goodcases）|

> 规范文档是规则真理源；本地 CLI 是规范的具体实现，可用于检测文章合规性。

---

## 本地检测 CLI

`cli/` 子目录是一个**自包含**的检测 CLI（TypeScript + puppeteer），复用本仓的 `cases.config.js` 与 `__tests__/fixtures/` 作为回归用例。

- **`check`**：对本地 HTML 文件检测已实现的规则（含布局类规则 width 差异 / height:0 / line-height 实测叠字等），输出违规结果。
- **`dedupe`**：`check` 的姊妹能力，把检测出的冗余嵌套层真删掉，输出清理后的 HTML，形成「检测 → 清理 → 复测清零」闭环。

当前 CLI 尚未接入规范第 3 章的字体检测，以及第 2.2、2.3 节的 `span[leaf]` / `section[nodeleaf]` 结构检测。`redundant-node` 仅预留文案和跳过的用例，尚未纳入规范或实现检测。因此，CLI 检测通过并不代表已覆盖规范全部要求。

> npm 包 `verify-article-structure` 发布于公网 npm（registry.npmjs.org）。PR 合并进 main 且 `cli/package.json` 变更时，GitHub Actions 自动执行「构建 → 测试 → 发包 → 打 git tag → 创建 Release」，无需手动发包。

### 安装（npm 包，推荐）

```bash
npm install verify-article-structure
```

安装后即可在项目中调用检测能力，用法与参数说明见 [`cli/README.md`](./cli/README.md)。

### 安装（从源码构建）

```bash
git clone https://github.com/wechatjs/verify-article-structure-spec.git
cd verify-article-structure-spec/cli
npm install          # 依赖（mp-darkmode / esbuild / jsdom / puppeteer）均在官方源，可直接安装
```

puppeteer 需要 Chromium：安装时会自动下载到 `~/.cache/puppeteer`（首次需联网，约几百 MB）。受限网络可跳过下载并用系统 Chromium：

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm install
PUPPETEER_EXECUTABLE_PATH=/path/to/chrome npm run check ./article.html
```

### 快速上手

```bash
# 检测本地 HTML 文件
npm run check ./article.html

# 输出结构化 JSON
npm run check ./article.html --json

# 清理冗余嵌套，输出清理后的 HTML
npm run dedupe ./article.html --out=./cleaned.html

# 清理并复测 before/after nestNodes
npm run dedupe ./article.html --verify
```

以上命令等价于 `tsx src/index.ts ...` / `tsx src/clean.ts ...`，也可直接 `pnpm check` / `pnpm dedupe`（需 pnpm）。

更多用法、参数、退出码与架构说明见 [`cli/README.md`](./cli/README.md)。

---

## 提交 Issue / 反馈规则问题

> 本仓库的核心对外机制：通过 Issue 驱动规则迭代与完善。

### Issue 类型

| 类型 | 说明 | 标签 |
|---|---|---|
| 🐛 **误报 (False Positive)** | 文章实际是合规的，但被某条规则标记为违规 | `bug` |
| 🐛 **漏报 (False Negative)** | 某篇明显有排版问题的文章没有被检测出来 | `bug` |
| 💡 **规则建议 (Rule Suggestion)** | 建议新增一条排版检测规则 | `enhancement` |
| ⚙️ **阈值调整 (Threshold Tuning)** | 某条规则的参数（如宽度阈值 `677px`、嵌套层数 `15`）太严或太松 | `enhancement` |

### 提交流程

1. 点击 **[New Issue](https://github.com/wechatjs/verify-article-structure-spec/issues/new?template=rule-feedback.yml)** → 直接进入「规则反馈」模板
2. 按模板填写必填字段（涉及规则、文章链接、问题描述、期望行为）
3. 提交后维护者会跟进，修复后会在 Issue 中回复并关闭

### 必填信息

无论哪种 Issue 类型，须提供：

1. **涉及规则**：指明是哪条规则（如 `1.4 width`、`1.1 opacity`、`2.1 嵌套层级`、`4.1 颜色` 等），便于定位。
2. **文章链接** / **文章 HTML**（二选一）：提供以下任一即可用于复现和验证。
   - **文章链接**：触发问题的公众号文章链接（`https://mp.weixin.qq.com/s/xxx`）。
   - **文章 HTML**：提供文章 HTML 源码以便精准排查。
3. **问题描述**：清晰说明期望行为 vs 实际行为。

#### 规则建议额外需要

4. **场景描述**：描述所遇排版问题的场景，附截图或效果对比。
5. **检测思路**（可选）：如有自动检测该问题的思路，可一并提出。

#### 示例

##### 📝 误报示例

> **标题**：[误报] 1.4 width 规则错杀响应式图片
>
> **1. 涉及规则**：`1.4 width`
>
> **2. 文章链接**：`https://mp.weixin.qq.com/s/AbCdEfGhIjKlMnOp`
>
> **3. 问题描述**：
> - **期望行为**：图片设置了 `max-width: 100%` 应当判为合规。
> - **实际行为**：被判违规，提示 `width 超过 677px`。
> - 检测逻辑似乎只看了 `width` 属性，忽略了 `max-width` 的约束语义。

##### 💡 规则建议示例

> **标题**：[规则建议] 检测正文中的空 `<a>` 标签
>
> **1. 涉及规则**：建议新增 `5.x 空链接`
>
> **2. 文章 HTML**：
> ```html
> <p>这是一段正文，<a href="https://example.com"></a> 后面还有内容。</p>
> ```
>
> **3. 问题描述**：
> - **期望行为**：检测出文本为空的 `<a>` 标签并提示作者。
> - **实际行为**：当前无相关规则，此类隐形链接会被忽略。
>
> **4. 场景描述**：第三方工具导入文章时，常因模板残留生成 `<a></a>` 空标签，读者无法点击但占用语义。截图对比见附件。
>
> **5. 检测思路**（可选）：
> - 遍历 `<a>` 节点，判断 `textContent.trim()` 为空且无 `<img>` 子节点即视为空链接。
> - 阈值建议：单篇 ≥ 1 即提示。

---

## 目录结构

```
verify-article-structure-spec/
├── verify_article_structure.md    ← 📜 规范文档（权威源）
├── cases.config.js                ← 🧪 测试用例配置
├── cli/                           ← 🖥️ 本地检测 CLI（check 检测 + dedupe 清理冗余嵌套）
├── __tests__/
│   └── fixtures/                  ← 📂 文章 HTML 缓存
│       ├── badcases/              ← 违规用例文章
│       └── goodcases/             ← 合规反向用例文章
├── scripts/
│   └── fetch-fixtures.js          ← 从公众号抓取 fixtures 到本地缓存
├── 公众号新功能提示测试汇总/        ← 人工测试记录归档
├── .github/
│   └── ISSUE_TEMPLATE/            ← Issue 模板
├── package.json
└── README.md
```

---

## 测试用例字段说明（cases.config.js）

[`cases.config.js`](./cases.config.js) 定义了用于回归测试的违规与合规用例。如有意附带补充用例，可参照下表字段格式提供：

### `badcases`（违规用例）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | ✅ | 文章短链 ID（`mp.weixin.qq.com/s/` 后的部分），同时用作 fixture 文件名 |
| `url` | string | ✅ | 文章完整 URL |
| `relatedRule` | string | ✅ | 期望命中的规则 key，对应 `propertyRules` 中的键（如 `opacity` / `width` / `pre`） |
| `expectInvalidKeys` | string[] | ✅ | 验证结果 `inValidInfo` 中**必须出现**的外层桶名（如 `['width']`） |
| `desc` | string | ✅ | 可读描述，**必须以 `#章节号` 开头**对应 `verify_article_structure.md` 章节，例：`'#1.1 opacity - 图片透明度为 0'` |

### `goodcases`（合规反向用例）

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `id` | string | ✅ | 同上 |
| `url` | string | ✅ | 同上 |
| `desc` | string | ✅ | 可读描述（无章节号约束） |

> goodcase 期望：`isValid: true` 且 `inValidInfo` 为空。

---

## 版本历史

| 版本 | 日期 | 变更 |
|---|---|---|
| 0.2.44 | 2026-12-29 | `mp-darkmode` 依赖由 `2.0.0-alpha.4` 升至正式版 `2.0.0` |
| 0.2.43 | 2026-12-29 | §1.9 自动修复器（规则 key：`margin`）改为按几何遮挡命中驱动：只处理检测实际命中的可点击/可交互遮挡节点，沿检测同一条成因链（自身及最多 4 层祖先）找到首层负 margin 成因并只把负侧归零；取消旧静态 ≥50px 阈值，未命中的负 margin 一律不动；`transform`/定位等无负 margin 成因的命中不自动改写（计入保持原样）；遮挡节点统一盖 `violation-<p>-o<seq>-<ts>` 标记（与其他规则共用节点时自动回写旧 id 保证定位不失效）；旧静态负 margin 候选收集逻辑移除 |
| 0.2.42 | 2026-12-28 | §1.9「元素重叠遮挡」改为几何遮挡判定（A 方向默认开启）：可点击/可交互元素（链接、带链接/小程序跳转图片、可点击 SVG、`mp-*` 等）盖住其他内容即提示；负 margin / transform / 绝对定位只作为成因提示，取消 50px 准入门槛；纯样式装饰重叠、整体不可见的可点击元素（有效不透明度 ≤ 0.05，含内部内容 `opacity: 0` 的隐藏图片链接）、仅切换 `visibility`/`display` 的点击隐藏动画、自动 SMIL 布局重排动画、`pointer-events:none`、`data-ignore-margin` 子树豁免；B 方向（静态内容盖住可交互内容）默认关闭（`includeOcclusionB=false`）；`animate-begin` 同段多个违规动画不再互相覆盖；规则文案与规范 §1.9 同步更新 |
| 0.2.41 | 2026-12-17 | `margin` 规则文案优化：「存在风险」列固定展示「元素重叠遮挡」，不再把实测值/阈值当作条目名；详情改为用户可读的负外边距说明 |
| 0.2.40 | 2026-12-17 | fix 扩展与新增：`width` 修复器覆盖普通容器固定宽度（≥375px → `width:100%`）、表格固定宽度与行内单元格 px 宽度换算、水平正 margin 超窄屏溢出归零、图片超大 `max-width` px 改写为 `100%`；新增 `caret-color`（移除透明声明）、`animate-begin`（`touchstart` 追加 `; click`）、`height`（`height:0` 含文字改 `auto`）三个自动修复器，CLI、`./fix` 与浏览器导出的 `fixers` 注册表同步接入 |
| 0.2.39 | 2026-12-17 | fix 新增 `margin` 负外边距遮挡自动修复（规范 1.9）：只把触发遮挡的负侧改为 `0px`，不整条删除 `margin`，保留其他侧正常间距与 `auto` 居中；小幅负 margin / `data-ignore-margin` / `<svg>` 内部保持原样。CLI、`./fix` 与浏览器导出的 `fixers.margin` 同步接入 |
| 0.2.38 | 2026-12-16 | darkmode 容器违规归第一个被包段，消除「未归属到段落」 |
| 0.2.37 | 2026-12-16 | 新增 #1.9 margin 负外边距遮挡检测：任一方向外边距 ≤ -50px 判定为遮挡风险，支持 `data-ignore-margin` 豁免 |
| 0.2.36 | 2026-12-15 | 所有规则的条目统一输出 `violationIds`：`width` / `line-height` / `pre` / `height` / `caret-color` / `opacity` / `animate-begin` / `text-align` 的条目此前只带单数 `violationId` 且在最终过滤时被丢掉，现在输出为 `violationIds: [id]`；暗色模式各类条目给违规节点补盖 `data-violation-id` 并输出 `violationIds`；在布局沙箱副本里测出的条目（`height-nodisplay`、`line-height` 的兜底检测）只沿用原文里已盖的 id，不再给副本节点补造。调用方对任意规则都可按 id 取到违规节点（如只高亮溢出的那张图片）。节点未能标识的条目不带 `violationIds`，调用方退回按段号定位 |
| 0.2.35 | 2026-12-15 | 结构类问题（`nodeLeaf` / `spanLeaf` / `nestNodes`）归不出段号的违规节点，如果自己包着段落（如最外层带 `nodeleaf` 的卡片容器），归到它包住的第一个段落，不再返回 `paragraphIndex: -1`；节点的 `violationIds` 不变，调用方仍按 id 取到容器本身 |
| 0.2.34 | 2026-12-15 | 结构类问题（`nodeLeaf` / `spanLeaf` / `nestNodes`）的条目新增 `violationIds`：引擎在每个违规节点上盖 `data-violation-id`，并把归属该条目的全部 id 随条目输出。调用方拿到的常是检测结果序列化后再解析的 DOM（无法持有节点引用），此前只能自行按段号反查节点，与引擎的归属规则不一致时会定位不到（例如不在段落列表内、`paragraphIndex` 为 `-1` 的违规容器）。按 id 取节点即可与引擎完全一致。`getCleanOuterHTML` 仍会剥掉该标记 |
| 0.2.31 | 2026-12-02 | 新增修复能力（检查之外的「检测 → 修复」闭环）：`fix` CLI 子命令 + npm `./fix` 子路径导出（CJS/ESM 双格式）`runFix(html) → { html, reports }`，主包新增浏览器可用的 `fixPreViolations(element)`；首个修复规则为 `pre`（规范 1.8）：非代码用途 `<pre>` 转为 `<p>`，保留属性与子节点、剔除行内 `white-space`，含 `<code>` / 可横向滚动 / `pre-wrap` / 空文本的 pre 保持原样 |
| 0.2.30 | 2026-11-12 | `mp-darkmode` 依赖跨大版本升至 `2.0.0-alpha.4`（原 `1.2.3-alpha.6`）；同步更新 `cli/pnpm-lock.yaml`，移除旧版本带入、新版本不再需要的 `color@5.0.3` / `color-convert@3.1.3` / `color-string@2.1.4` 等传递依赖；CLI 自身代码未改动 |
| 0.2.28 | 2026-11-03 | 包名由内网 `@tencent/verify-article-structure` 改为公网 `verify-article-structure` 并首次发布至 registry.npmjs.org；新增 GitHub Actions 自动发版（PR 合并 main 且 `cli/package.json` 变更时自动构建、测试、发包、打 tag、建 Release） |
| 0.2.27 | 2026-11-03 | **P0 修复**：Darkmode.validate 补回 opts（PR #53 回归导致 0.2.25/0.2.26 对任何含文字文章全量崩溃）；升级 0.2.25/0.2.26 的请直接跳到本版本 |
| 0.2.25 | 2026-10-26 | darkmode 阶段去掉自实现：`mp-darkmode` 升至 1.2.3-alpha.6，删除 `cli/engine/darkmode.ts`，reset/validate 全部改用上游公开 API；顺带修掉旧自实现 reset 的两处失效（html class 名写死 `js_darkmode__`、用 `removeAttribute` 清 expando 标记，实际都清不掉）；34 个 spec fixture 改前改后检测结果完全一致，新增「复用节点重复验证」回归用例（#53） |
| 0.2.24 | 2026-10-19 | 避免可横向滚动代码块的 pre 误报警告（PR #52） |
| 0.2.23 | 2026-10-14 | 定位章与 quickRegex 解耦：段落子树无条件盖 data-blockidx，段号反查直接命中真实段落（PR #50 根治版，PR #49 的包含性验证保留为纵深防御；quickRegex 过滤原样保留，性能优化不受影响） |
| 0.2.22 | 2026-10-13 | 段号反查增加 stamp 包含性验证：quickRegex 跳过的无样式段落（如 ul 列表块）不再穿透到外层容器的假段号 0，落到真实所属段落 |
| 0.2.21 | 2026-10-13 | 修复 npm 发布包 check 命令报 __awaiter is not defined（构建 target ES2016→ES2017，async 原生化）；此前发布包的 dist 从 tsc 编译化起即不可用，源码（tsx）路径一直正常 |
| 0.2.20 | 2026-10-13 | darkmode 违规项（渐变背景/低对比度/白名单）反查真实段落号，修复编辑器「定位」永远跳第 1 段（mp-darkmode 不返回段落信息，旧逻辑全部兜底成 0） |
| 0.2.19 | 2026-10-13 | 非渲染标签（style/meta/title/script 等）不再进入段落列表、零矩形不再误判宽度溢出（修复完整 HTML 文档粘贴时 head 标签泄漏导致的 width 误报，d.html 场景） |
| 0.2.18 | 2026-10-09 | 无 src 的空 img 与加载失败的 img 不再触发 5s 图片等待硬等待（complete 即跳过 + 无 src 提前过滤），单次检测 ~5.4s → ~0.5s；新增耗时断言回归防退化 |
| 0.2.17 | 2026-09-29 | line-height 叠字检测行数归并改为垂直区间重叠聚类（重叠 >50% 同行），修复行内片段混排（span/strong/大字号/sub/sup）误报叠字；阈值校准依据：16px CJK 墨水高度实测 14.82px vs 阈值 15.2px |
| 0.2.16 | 2026-09-10 | line-height 叠字检测改用 Range API 精确测量，修复单行文字 + padding/border 误报叠字 |
| 0.2.15 | 2026-09-07 | 修复居中判断 bug（abs(left+right)→abs(left-right)）；宽度/居中/溢出三维度独立判断；正常响应式（大屏一致+小屏撑满容器）不再误报宽度差异；debug 模式增强 |
| 0.2.14 | 2026-09-01 | 图片加载不再阻塞插入（带 `data-w` 的图直接用占位宽度）+ `deleteNestNode` 删除前增加有意义内容安全检查，避免误删正文 |
| 1.0.0 | 2026-06-25 | 首个对外发布版本 · 含规范文档、测试用例与 Issue 反馈通道 |

---

## 发版流程（维护者）

npm 发版已全自动化，**无需手动 `npm publish`**：

1. 修改 `cli/package.json` 的 `version` 字段
2. 提 PR 合并进 `main`——Actions 检测到 `cli/package.json` 变更后自动执行「构建 → 测试 → 发包 → 打 git tag → 创建 Release」（全程约 10-15 分钟）
3. 以 `npm view verify-article-structure version` 为准确认发布成功（CI 绿 ≠ 可安装，npm 审核队列可能有几分钟延迟）
4. 补发 / 重试：GitHub → Actions → 「发包到公网 npm」→ Run workflow 手动触发（跳过变更检测，强制走完整流程）

注意：只有 push 到 `main` 且本次提交变更了 `cli/package.json` 才会触发发包；未改版本号的合并不会发包（预期行为，避免误发）。

---

## License

MIT
