# 违规定位机制详解：段落归属 + violationId 定位

> 适用版本：engine 0.2.38。本文解释引擎如何给违规"报段号"、编辑器/调用方如何**精确定位到具体元素**、以及各类边界条件（含最外层容器出问题）的处理方式。所有结论均标注了代码出处。
>
> 版本脉络：0.2.34 结构类条目引入 violationIds → 0.2.35 容器违规归第一个被包段 → 0.2.36 **所有规则**统一输出 violationIds（`stampViolationIds`）→ 0.2.37 margin 遮挡检测 → **0.2.38 darkmode 容器违规补上归属兜底**（本文档随此变更提交）。

---

## 1. 总览：段号和定位是两条独立链路

最容易误解的一点：**弹窗里"第几段"和"定位按钮跳到哪"用的是两套互不依赖的机制**。

```
                    ┌──────────────────────────────────────────┐
                    │  verifyArticleStructure(articleBody)     │
                    └──────────────────────────────────────────┘
                                        │
              ┌─────────────────────────┴─────────────────────────┐
              ▼                                                       ▼
   ┌─────────────────────┐                                ┌──────────────────────┐
   │ 归属链 paragraphIndex │  "第几段" → 弹窗行号展示、      │ 定位链 violationIds    │
   │ （给人看的行号）      │  同段去重合并                  │ （给机器用的元素指针）  │
   │ data-para-index     │                                │ data-violation-id     │
   │ data-blockidx       │                                │ 盖章在违规节点自己身上 │
   └─────────────────────┘                                └──────────────────────┘
```

- **段号借来的、错的、-1，都不影响定位**——定位靠的是盖在违规节点身上的 `data-violation-id`；
- 反过来说，**段号正确也不代表能定位**——条目得真的带 id 才能精确定位。0.2.36 起所有规则统一输出 `violationIds`，这条缺口已补齐。

为什么要分两套？`cli/engine/index.ts` 的 aggregateStructureViolations 注释写得很直白：

> 调用方（如结构检测弹窗）拿到的往往不是引擎检测的那份 DOM，而是它**序列化后再解析的副本**，无法持有节点引用；按 id 取节点才能与引擎的归属完全一致。

也就是说：引擎检测完的文章 HTML（带着所有章）会被序列化交给弹窗重新渲染，弹窗里点击"定位"时，是在**它自己的 DOM 副本**里按 id 查找——章跟着 HTML 一起被序列化带走，所以副本里查得到。

---

## 2. 前置：段落是怎么切出来的（paragraphIndex 的来源）

代码：`cli/engine/paragraph.ts` `getParaList()`（47-113 行）。

**一句话：从文章根往下走，谁的里面还套着"块"，就拆开继续走；谁的里面没有块了，它自己就是一段。**

```
哪些标签算"块"：  P / DIV / SECTION / LI / H1~H6 / TABLE / WX-VIEW
不可拆的整体：    BLOCKQUOTE、.js_product_container、.js_blockquote_wrap
不渲染直接跳过：  STYLE / SCRIPT / META / LINK / TITLE / HEAD / NOSCRIPT / TEMPLATE
```

```
<articleBody>
├── <section>            ← 里面有块级子节点 → 拆开，自己不占段号
│   ├── <section>        ← 里面还有块 → 继续拆
│   │   ├── <p>文字A</p>              → ✅ 段 0
│   │   └── <section>文字B</section>  → ✅ 段 1   （叶子，整个算一段）
│   └── <p>文字C</p>                  → ✅ 段 2
├── <p>文字D</p>                      → ✅ 段 3
└── <section>文字E</section>          → ✅ 段 4
```

段号 = 切分结果按文档顺序排进列表后的**下标（0 基）**。这套算法与编辑器同源，所以官方后台弹窗的"第 N 段"和我们的 `paragraphIndex` 是同一套编号。

---

## 3. 盖章：两种章，谁盖、盖给谁

引擎在检测前/中会往 DOM 上盖两种属性，这是后面一切机制的基础。

### 3.1 `data-blockidx` —— 段号章（区域标记）

代码：`cli/engine/collect.ts`。盖两次：

**① 祖先方向**：每个段落处理前，沿它的 parentNode 链向上盖，遇到已盖章的祖先就停——保证共享容器的章永远是**语义更早的段落**的段号：

```
段落列表处理顺序：段0 → 段1 → 段2 → ...
        段0 向上盖章                    段1 向上盖章
              ▼                              ▼
<articleBody>                          （发现容器已有章"0"，停）
└── <section data-blockidx="0">   ← 段0 的祖先，被段0 盖上 0
```

**② 子孙方向**（`stampParagraphSubtree`；规则遍历中还有内联盖章）：段落子树里每个节点都盖 `data-blockidx=本段段号`：

```
段 75 的子树
└── <section data-blockidx="75">
    └── <section data-blockidx="75">
        └── <img data-blockidx="75" data-imgfileid="100005837">
```

### 3.2 `data-violation-id` —— 违规章（元素指针）

两个生成器，id 形态保持一致（`violation-<段号>-<序号>-<时间戳>`），已有则复用（重复检测不换号）：

- **样式类规则**（width/line-height 等）：`cli/engine/collect.ts` 的 `ensureViolationId`；
- **结构类 + darkmode 条目**：`cli/engine/index.ts` 结构类聚合处直接盖；darkmode 用 `cli/engine/violation-id.ts` 的 `stampViolationIds`——序号带 `d` 前缀（`violation-<段号>-d<序号>-<时间戳>`），因为暗色模式阶段先于样式检测运行，同一毫秒内两套序号撞车会产出重复 id（0.2.36 专门处理的坑）。

注意：**章只盖在"违规节点自己"身上**。一个 nodeleaf 容器违规，id 盖容器这一个节点；它包住的段 0/1/2 的子元素一个都不会被盖。

---

## 4. 归属链：违规 → 段号的三级判定 + 兜底

代码：`cli/engine/index.ts` `resolveParagraphIndex()`。

```
违规节点
   │
   ▼
优先级 1：沿祖先找 data-para-index（编辑器自己盖的段号，最优先）
   │ 找不到
   ▼
优先级 2：沿祖先找 data-blockidx 章 + 包含性验证
   │   找到章 i 后，必须验证 paragraphList[i].contains(违规节点)
   │   —— 段落不可能包含自己的祖先，所以"容器身上的章"永远验证失败
   │   （容器身上是早期段落盖的章，不校验就会错拿早期段号）
   │ 验证失败/找不到
   ▼
优先级 3：paragraphList.findIndex(p => p.contains(违规节点))
   │ 找不到（没有任何段落包含它 → 它是段落的祖先）
   ▼
返回 -1
```

### -1 的兜底

`-1` 但违规节点自己包着段落 → **归到它包住的第一个段落**（只取第一个）。两处生效：

- 结构类规则（nestNodes / nodeLeaf / spanLeaf）：`aggregateStructureViolations`（0.2.35）；
- **darkmode 系列：darkmode 归属处（`cli/engine/index.ts:207-216`，0.2.38 补齐）**——此前缺这层兜底，弹窗里渐变条目整排显示「未归属到段落」。

真·空容器（一段都不包）保持 -1，不假装成第 1 段。

**报账报一段（第一个被包住的段），定位定到肇事容器本身**——因为 id 盖在容器身上（见 §3.2），段号只是行号。

---

## 5. 定位链：外界是怎么定位到元素的

以公众号编辑器"内容结构检测"弹窗为例，完整时序：

```
┌──────────┐   ①verifyArticleStructure(html)    ┌──────────────┐
│ 编辑器    │ ─────────────────────────────────▶ │  引擎（浏览器   │
│ (调用方)  │                                     │  sandbox DOM) │
│           │ ◀───────────────────────────────── │              │
│           │   ② 结果 + 盖好章的 HTML            │  切段/盖章/    │
│           │      inValidInfo: {                 │  检测/归属     │
│           │        nestNodes: {                 │              │
│           │          items: [{                  │  章随 outerHTML│
│           │            paragraphIndex: 0,      │  序列化一起带出  │
│           │            outerHTML: "<section…",  │              │
│           │            violationIds:            │              │
│           │              ["violation-0-4-…"]   │              │
│           │          }]                        │              │
│           │        }                            │  └──────────────┘
│           │      }                              │
└─────┬─────┘                                    │
      │ ③序列化 HTML（含章）→ 弹窗重新渲染副本        │
      ▼                                          │
┌─────────────────────────────────────────────────┴─┐
│ 弹窗列表：「第 0 段 · 嵌套层级过深 · [定位]」          │
│      │ 用户点击 [定位]                              │
│      ▼                                            │
│ ④在弹窗自己的 DOM 副本里：                          │
│   querySelector('[data-violation-id="violation-0-4-…"]')│
│   → 拿到违规元素 → 滚动到视野 + 高亮                  │
└────────────────────────────────────────────────────┘
```

四个关键点：

1. **定位不经过段号**：段号只决定这一行显示"第几段"，④ 这步完全靠 id；
2. **一行可能带多个 id**：同段号的多个违规节点会被合并成一行（见 §6-边界 e），`violationIds` 数组收齐所有节点的 id，弹窗可以逐个定位/循环定位；
3. **id 在重复检测时保持稳定**：复用已有 id，编辑器同一次会话多次检测不会导致已弹出的行跳错位置；
4. **弹窗的 DOM 副本必须保留章属性**：调用方序列化时不能清洗 `data-violation-id`，否则定位失效。

---

## 6. 边界条件大全

### a. 违规在段落内的普通节点（最常见）

优先级 2 直接命中：子树章就是本段段号，包含性验证通过 → `paragraphIndex = 本段`。例：zB35yqcd 文章 75 段里的 `<img 100005837>`。

### b. 违规在"段间容器"上（不占段号的 wrapper）

就是本文开头示意图里包着段 0/1/2 的那种容器。它自己 width 定宽违规 / nodeleaf 违规时：

```
容器自己有章"0"（祖先盖章盖的）
   → 优先级 2 验证：paragraphList[0].contains(容器)?
     段落不包含自己的爹 → 失败 ✗
   → 优先级 3：找"包含容器的段落" → 不存在 → -1
   → 兜底：容器包着段 0/1/2 → 归第一个 → 段 0
   → 定位：id 盖在容器身上 → 弹窗"定位"跳到容器本身，不会跳到文字A
```

结构类（0.2.35）与 darkmode（0.2.38）都有这层兜底。

### c. 最外层出问题（articleBody 的直接子容器违规）

比如整篇最外层是一个带 `nodeleaf` 的卡片容器（第三方编辑器导出的常见结构），段落全在它里面。处理与 b 完全相同：归到**第一个被包住的段落**。

回归测试实证：`cli/tests/behavior/regression.test.ts`，三个最外层 nodeleaf 容器，归属结果 `[2, 3, 4]`——其中第一个容器带编辑器自己的 `data-para-index`（优先级 1 直接命中归 2），后两个不带 → 各自归到包住的第一个段（3、4）。

**一个例外**：如果最外层容器带 `data-para-index`，优先级 1 会让它直接归编辑器指定的段号，兜底逻辑不介入。

### d. 空容器 / 包不到任何段

`findIndex(p => node.contains(p))` 返回 -1 → **保持 -1，诚实显示"文档级"**，绝不假装成某一段。这条约定对所有规则的兜底路径一致：「真·空容器（一段都不包）保持 -1，不假装成第 1 段」。真实文章里几乎不会出现（只要节点连在文章树上，它要么在某段里、要么包着段）。

### e. 容器违规 + 真段落违规"撞号"

容器违规借了段 0 的号，段 0 自己（文字A）也有同类违规 → 两个节点 key 都是 `p_0`，按段去重**合并成一行**：

```
弹窗一行「第 0 段 · xxx」
├─ outerHTML：取更外层的节点（容器）
└─ violationIds：[容器id, 文字A节点id]  ← 一个不丢
```

不会出现两行同号；也不会丢任何一个违规点；定位时两个节点逐个跳。代价：一行可能装两个位置的问题，用户要修完两个才算清（0.2.34 引入 violationIds 时特意保住的能力，regression.test.ts 专测）。

### f. 同一 DOM 重复检测

- `data-paragraph-root` 残留章在每次检测前清除——段落划分可能变化，旧身份会定位错；
- `data-violation-id` 反而**复用**已有值——行的身份要稳定，已弹出的"定位"不能失效。

### g. 段落选择退出

`data-ignore-width`：段落级退出溢出检测时跳过段落级候选，子节点检查照常；`width.ts` 节点级/祖先级退出。（margin 遮挡检测同理有 `data-ignore-margin` 子树豁免，0.2.37。）

### h. 空段落

ProseMirror 的空段（如 `<span leaf><br></span>`）整体跳过，防止零矩形在溢出检测里误报。

---

## 7. 各规则能力对照表（归属 + 定位）

| 规则 | 扫描范围 | 段间容器违规的归属 | 空容器归属 | 最终输出带 violationIds？ |
|---|---|---|---|---|
| nestNodes / nodeLeaf / spanLeaf | 整树 | 兜底归第一个被包段（0.2.35） | -1 | ✅ 数组，一行多 id 全量 |
| width / line-height / pre / margin-negative | **逐段子树** | **扫不到（盲区，见 §8）** | 扫不到 | ✅（0.2.36 起统一输出） |
| caret-color / opacity / animate-begin / text-align / height | 逐段子树 | 同上扫不到 | 同上 | ✅（0.2.36 起统一输出） |
| darkmode 系列（渐变/对比度） | 整树（需挂载到 document） | 兜底归第一个被包段（**0.2.38 起**） | -1 | ✅（0.2.36 起 `stampViolationIds`） |

实测印证（0.2.38 树上跑 zB35yqcd 文章）：3 条 darkmode-no-gradient 归到**第 23 / 36 / 52 段**（修复前整排 -1「未归属到段落」），各带 `violation-<段>-d<序号>` id；width 条目归第 75 段，也带 id。

---

## 8. 已知局限（改进方向）

1. **段间容器是样式类规则的盲区**：width/line-height 等只扫段落子树，容器（段的祖先）上自己的定宽/行高问题永远扫不到——一个包着好几段的坏容器可以整篇漏检。改进：给样式类规则补一轮"段间容器扫描"。
2. ~~**darkmode 容器违规显示 -1**~~ **已修复（0.2.38）**：darkmode 归属路径补上"归第一个被包段"兜底（index.ts:207-216，回归测试 regression.test.ts `darkmode violations on paragraph-wrapping containers`）。此前弹窗里整排"未归属到段落"的渐变条目现在都显示真实段号。
3. ~~**样式类/darkmode 条目不带 violationIds**~~ **已修复（0.2.36）**：所有规则统一经 `stampViolationIds` 输出 id，调用方不再需要段号 + outerHTML 粗匹配。

---

## 9. 代码索引

| 环节 | 位置 |
|---|---|
| 段落切分 | `cli/engine/paragraph.ts`（getParaList） |
| 祖先盖 blockidx 章 | `cli/engine/collect.ts`（getInvalidNodes 内） |
| 子树盖 blockidx 章 | `cli/engine/collect.ts`（stampParagraphSubtree）+ 遍历内联盖章 |
| 违规 id 生成/复用（样式类） | `cli/engine/collect.ts`（ensureViolationId） |
| 违规 id 生成/复用（darkmode，`d` 前缀序号） | `cli/engine/violation-id.ts`（stampViolationIds，0.2.36） |
| 归属三级判定 | `cli/engine/index.ts`（resolveParagraphIndex） |
| -1 → 第一个被包段兜底（结构类） | `cli/engine/index.ts`（aggregateStructureViolations，0.2.35） |
| -1 → 第一个被包段兜底（darkmode） | `cli/engine/index.ts:207-216`（0.2.38） |
| 按段去重 + 一行多 id | `cli/engine/index.ts`（aggregateStructureViolations） |
| 最终字段过滤 | `cli/engine/index.ts`（filteredInfo） |
| darkmode 归属 + id 盖章 | `cli/engine/index.ts:194-226` |
| 重复检测清残留 | `cli/engine/index.ts`（data-paragraph-root 清理） |
| 行为回归测试 | `cli/tests/behavior/regression.test.ts`（darkmode 容器归属+id 0.2.38；结构类归属/violationIds/容器兜底）、`cli/tests/behavior/violation-ids-all.test.ts`（0.2.36 全规则 id 契约） |
