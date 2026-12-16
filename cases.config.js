/**
 * 测试用例统一配置
 *
 * 这是 verify_article_structure 测试体系的"唯一事实来源"：
 *   - 集成测（puppeteer）：拉取每个 url，断言 expectInvalidKeys
 *   - 单元测（vitest）：从 fixtures/ 加载缓存的 HTML，对收集阶段规则做断言
 *
 * 字段说明（开源用户重点关注）：
 *   - id / url:               文章标识与原始链接
 *   - relatedRule:            该 case 期望命中的规则 key（与 propertyRules 对应）
 *   - expectInvalidKeys:      inValidInfo 实际产物中"必须出现"的外层桶名，参与断言
 *   - desc:                   人类可读描述，**必须以 "#章节号" 开头**，对应
 *                             verify_article_structure.md 中的章节，例如：
 *                               '#1.1 opacity - 图片透明度为 0'
 *                               '#1.4.2 width - 段落节点水平溢出'
 *                             开源用户可据此快速从规范文档查到对应规则说明。
 *   - skip / skipReason:      标记暂时无法稳定触发的 case，集成测会跳过（不算 fail）
 *   - requireLocalTpl / note: 内部排查辅助字段
 *
 * 维护原则：
 *   1. 每当检测规则的 propertyRules 新增 URL，必须在此处录入
 *   2. 新增 case 的 desc 必须带 #章节号前缀；若规范文档中尚无对应章节，需先补章节再加 case
 *   3. expectInvalidKeys 是 inValidInfo 中"必须出现"的键（实际可能多于这些）
 *   4. skip:true 的 case 会被集成测跳过（计入 skip 但不算 fail），用于"暂时测不出来"的场景
 */

const badcases = [
  // ===== opacity =====
  {
    id: 'aFumaby7dPTsGN2tTvHT9A',
    url: 'https://mp.weixin.qq.com/s/aFumaby7dPTsGN2tTvHT9A',
    relatedRule: 'opacity',
    expectInvalidKeys: ['opacity'],
    skip: true,
    skipReason:
      '规则注释里明确标注"测不出来，暂时不测，自动化跳过"',
    desc: '#1.1 opacity - 图片 opacity:0 + SVG 背景图叠加（跳过）',
  },
  {
    id: 'hykSi86rGj3BmUK70z6Tsg',
    url: 'https://mp.weixin.qq.com/s/hykSi86rGj3BmUK70z6Tsg',
    relatedRule: 'opacity',
    expectInvalidKeys: ['opacity'],
    desc: '#1.1 opacity - 图片透明度为 0',
  },

  // ===== caret-color =====
  {
    id: 'xKpKjTmXCHUqrTWkQ6h6yA',
    url: 'https://mp.weixin.qq.com/s/xKpKjTmXCHUqrTWkQ6h6yA',
    relatedRule: 'caret-color',
    expectInvalidKeys: ['caret-color'],
    desc: '#1.2 caret-color - 输入光标颜色透明',
  },

  // ===== line-height-overlapping =====
  {
    id: 'tZ70Hqt5QdAvRLQKyRpFBw',
    url: 'https://mp.weixin.qq.com/s/tZ70Hqt5QdAvRLQKyRpFBw',
    // 注：本 case 期望命中的是 line-height-overlapping 子规则
    //（行间距小于字号且多行文本，导致文字重叠）。
    // 实际产出时，inValidInfo 外层 key 是 'line-height'，
    // 但 violateRules 文案使用的是 propertyRules['line-height-overlapping']。
    // fallback 检测（detectLayoutIssues 中）会扫描沙箱内所有节点的 computedStyle，
    // 兜底捕获"继承式 line-height: 0"导致的叠字（如本 fixture 的"往期推荐"模块）。
    relatedRule: 'line-height-overlapping',
    expectInvalidKeys: ['line-height'],
    desc: '#1.3 line-height - 行高小于字号导致多行文字重叠（含继承式 line-height: 0）',
  },

  // ===== darkmode-no-gradient =====
  {
    // 本地合成用例（e.html）：135 编辑器文章，渐变文字背景 strong 散布在
    // 10+ 个不同段落。除命中 darkmode-no-gradient 外，还守护 paragraphIndex
    // 的正确性——mp-darkmode 不返回段落信息，历史上全部兜底成 0，
    // 导致编辑器「定位」按钮永远跳第 1 段。
    id: 'darkmode-gradient-multi-paragraph',
    relatedRule: 'darkmode-no-gradient',
    expectInvalidKeys: ['darkmode-no-gradient'],
    desc: '#4.1.2 darkmode-no-gradient - 渐变文字背景散布多段落（守护 paragraphIndex 反查正确性）',
    requireLocalTpl: true,
  },

  // ===== height =====
  {
    id: 'I6UWLvQ3pMKoocfIK__6vA',
    url: 'https://mp.weixin.qq.com/s/I6UWLvQ3pMKoocfIK__6vA',
    relatedRule: 'height',
    expectInvalidKeys: ['height'],
    desc: '#1.5.1 height:0 - 容器高度为 0 导致文字内容在移动端不可见',
    requireLocalTpl: true,
    note: '包含复杂结构，about:blank stub 无法正确处理，需 --use-local-tpl 模式',
  },

  // ===== width =====
  {
    id: 'ab3CS56Mvj43fZhRjBctDw',
    url: 'https://mp.weixin.qq.com/s/ab3CS56Mvj43fZhRjBctDw',
    relatedRule: 'width',
    expectInvalidKeys: ['width'],
    desc: '#1.4.2 width - 表格列宽固定导致窄屏溢出',
    requireLocalTpl: true,
    note: '含复杂 table，about:blank stub 无法正确处理，需 --use-local-tpl 模式',
  },
  {
    id: '42ApGiMTpDD9hotlfOqspA',
    url: 'https://mp.weixin.qq.com/s/42ApGiMTpDD9hotlfOqspA',
    relatedRule: 'width',
    expectInvalidKeys: ['width'],
    desc: '#1.4.1 width - 段落设置固定宽度，居中布局不一致',
  },
  {
    id: 'vURwUL9N98iHuh5lYGHTPQ',
    url: 'https://mp.weixin.qq.com/s/vURwUL9N98iHuh5lYGHTPQ',
    relatedRule: 'width',
    expectInvalidKeys: ['width'],
    desc: '#1.4.3 width - 段落设置固定宽度，不同屏幕下宽度比例差异',
  },
  {
    // 真实 case：1080×809 横图，data-ratio=0.74921875 / data-w=1280 均正确。
    // 根因是图片内联 max-width:858px !important 覆盖了微信正文的全局
    // .rich_media_content * { max-width:100% !important } 响应式兜底，叠加
    // width:624px 固定宽度，导致手机窄屏下图片不收缩、溢出被裁切成竖条。
    id: 'pbPNLLVg5OcbWyavLyVNNQ',
    url: 'https://mp.weixin.qq.com/s/pbPNLLVg5OcbWyavLyVNNQ',
    relatedRule: 'width',
    expectInvalidKeys: ['width'],
    desc: '#1.4.2 width - 图片内联 max-width:858px !important 覆盖响应式兜底，窄屏不收缩溢出裁切（所见非所得）',
  },
  {
    id: 'zB35yqcdMs2QboNPAaw_ug',
    url: 'https://mp.weixin.qq.com/s/zB35yqcdMs2QboNPAaw_ug',
    relatedRule: 'width',
    expectInvalidKeys: ['width'],
    desc: '#1.4.1 width - 段落设置固定宽度，居中布局不一致',
  },

  // ===== paragraph-overflow =====
  {
    id: 'kPV8nFFcxdku_Um5pvKvWQ',
    url: 'https://mp.weixin.qq.com/s/kPV8nFFcxdku_Um5pvKvWQ',
    relatedRule: 'paragraph-overflow',
    // paragraph-overflow 在 detectLayoutIssues 中归类到 width 桶
    expectInvalidKeys: ['width'],
    desc: '#1.4.2 width - 段落 margin-left 过大导致水平溢出',
  },

  // ===== animate-begin =====
  {
    id: 'KMe2Vh-LXs22LbqAEqLQhA',
    url: 'https://mp.weixin.qq.com/s/KMe2Vh-LXs22LbqAEqLQhA',
    relatedRule: 'animate-begin',
    expectInvalidKeys: ['animate-begin'],
    desc: '#1.7 begin - SVG 动画 begin 仅设置 touchstart，PC 端无法触发',
  },

  // ===== height-nodisplay =====
  {
    id: 'Xo_hRprDLhLbm9oabjX9CA',
    url: 'https://mp.weixin.qq.com/s/Xo_hRprDLhLbm9oabjX9CA',
    relatedRule: 'height-nodisplay',
    expectInvalidKeys: ['height-nodisplay'],
    desc: '#1.5.2 height-nodisplay - 父容器固定高度，子内容超出被裁剪',
  },
  {
    id: 'yMQwPSVKxU4Sphp2i02h_A',
    url: 'https://mp.weixin.qq.com/s/yMQwPSVKxU4Sphp2i02h_A',
    relatedRule: 'height-nodisplay',
    expectInvalidKeys: ['height-nodisplay'],
    skip: true,
    skipReason:
      '规则注释里明确标注"测不出来，暂时不测，自动化跳过"',
    desc: '#1.5.2 height-nodisplay - 父容器固定高度，子内容超出被裁剪（跳过）',
  },
  {
    id: '75N-79iGrHJEWvBrR3X2Tg',
    url: 'https://mp.weixin.qq.com/s/75N-79iGrHJEWvBrR3X2Tg',
    relatedRule: 'height-nodisplay',
    expectInvalidKeys: ['height-nodisplay'],
    desc: '#1.5.2 height-nodisplay - 父容器固定高度，子内容超出被裁剪',
    note: 'height-nodisplay 规则在本 fixture 中未触发，实际命中 nestNodes',
  },

  // ===== nest-level =====
  {
    id: 'LBlADJfjh0YNIp82pVDKMw',
    url: 'https://mp.weixin.qq.com/s/LBlADJfjh0YNIp82pVDKMw',
    relatedRule: 'nest-level',
    expectInvalidKeys: ['nestNodes'],
    desc: '#2.1 嵌套层级 - 同标签同样式连续嵌套超过限制层数',
  },
  {
    // Synthetic minimal repro for issue #5 (https://github.com/wechatjs/verify-article-structure-spec/issues/5):
    // 16 same-tag same-style <span> layers → nestNodes violation that `dedupe` cleans to 0.
    // Fixture is local (no network fetch); use it to demo the check→dedupe→recheck flow.
    id: 'issue5-redundant-nesting',
    relatedRule: 'nest-level',
    expectInvalidKeys: ['nestNodes'],
    desc: '#2.1 嵌套层级 - 冗余嵌套（dedupe 可清理，issue #5 用例）',
    requireLocalTpl: true,
  },

  // ===== redundant-node =====
  {
    // 本地合成用例：同一父容器下 23 个 <section> 子节点、其中 16 个空节点，
    // 按预留文案「子节点数 > 20 且空节点数 > 15」收集，尚未纳入规范。
    id: 'redundant-empty-nodes',
    relatedRule: 'redundant-node',
    expectInvalidKeys: ['redundant-node'],
    skip: true,
    skipReason: 'redundant-node 规则尚未在 CLI 引擎实现（rules-text 已有文案），fixture 先行收集',
    desc: '#2 文章结构类 - 冗余空节点：23 子节点 / 16 空节点（待补充规范，CLI 未实现，暂跳过）',
    requireLocalTpl: true,
  },
  {
    // 135 编辑器导出的臃肿文章（~5.8MB），真实生产样本，含大量冗余空节点。
    id: 'redundant-135editor-bloated',
    relatedRule: 'redundant-node',
    expectInvalidKeys: ['redundant-node'],
    skip: true,
    skipReason: 'redundant-node 规则尚未在 CLI 引擎实现，fixture 先行收集',
    desc: '#2 文章结构类 - 冗余空节点：135 编辑器臃肿导出真实样本（待补充规范，CLI 未实现，暂跳过）',
    requireLocalTpl: true,
  },

  // ===== text-align =====
  {
    id: 'text-align-start-in-center',
    relatedRule: 'text-align',
    expectInvalidKeys: ['text-align'],
    desc: '#1.6 text-align - 外层 center 内嵌 text-align:start，不同终端对齐不一致（基于线上真实 HTML 结构构造）',
  },

  // ===== pre =====
  {
    id: 'JAk9Sa9c7cCu9sX5pNIcZg',
    url: 'https://mp.weixin.qq.com/s/JAk9Sa9c7cCu9sX5pNIcZg',
    relatedRule: 'pre',
    expectInvalidKeys: ['pre'],
    desc: '#1.8 pre - 使用 <pre> 包裹正文导致移动端文字不换行',
  },
  {
    id: 'VqGvM5ozeQnBVW8F7-YM3Q',
    url: 'https://mp.weixin.qq.com/s/VqGvM5ozeQnBVW8F7-YM3Q',
    relatedRule: 'pre',
    expectInvalidKeys: ['pre'],
    desc: '#1.8 pre - 使用 <pre> 包裹正文导致移动端文字不换行',
  },

  // ===== margin =====
  {
    id: 'nfEH2XJnMMC7YNNUoroFTg',
    url: 'https://mp.weixin.qq.com/s/nfEH2XJnMMC7YNNUoroFTg',
    relatedRule: 'margin',
    expectInvalidKeys: ['margin'],
    desc: '#1.9 margin - 负 margin-top（-46.67%）把广告 SVG 区块整体拉起，遮挡正文文字',
  },

  // ===== darkmode =====
  {
    id: 'issue8-darkmode-no-gradient',
    relatedRule: 'darkmode-no-gradient',
    expectInvalidKeys: ['darkmode-no-gradient'],
    desc: '#4.1.2 文字背景尽量不要使用渐变',
    requireLocalTpl: true,
  },

  // ===== nodeleaf / span[leaf] =====
  // 合成样例（localOnly）：没有线上原文可拉取，由单元测从 fixtures 加载覆盖
  {
    id: 'nodeleaf-nested-section',
    url: '',
    localOnly: true,
    relatedRule: 'node-leaf',
    expectInvalidKeys: ['nodeLeaf'],
    desc: '#2.3 section[nodeleaf] - 容器内直接包裹 section 等非白名单节点',
  },
  {
    id: 'nodeleaf-nested-section-real',
    url: '',
    localOnly: true,
    relatedRule: 'node-leaf',
    expectInvalidKeys: ['nodeLeaf'],
    desc: '#2.3 section[nodeleaf] - 线上真实 badcase：nodeleaf 容器内直接包裹 section',
  },
  {
    id: 'spanleaf-nested-section',
    url: '',
    localOnly: true,
    relatedRule: 'span-leaf',
    expectInvalidKeys: ['spanLeaf'],
    desc: '#2.2 span[leaf] - 容器内包裹 section 等非白名单节点',
  },
];

// const badcases = [
//   {
//     id: 'hykSi86rGj3BmUK70z6Tsg',
//     url: 'https://mp.weixin.qq.com/s/hykSi86rGj3BmUK70z6Tsg',
//     relatedRule: 'opacity',
//     expectInvalidKeys: ['opacity'],
//     desc: 'opacity case2 - 图片透明度为 0',
//   },
// ];


/**
 * 反向用例：用户认可的"完全合规"文章
 * 期望：isValid: true 且 inValidInfo 为空
 * 用途：防止规则误报（false positive），任何一篇炸了都说明规则改严了
 */
const goodcases = [
  {
    id: 'Y8lDF7sNwp5iwDrGq7ZGBQ',
    url: 'https://mp.weixin.qq.com/s/Y8lDF7sNwp5iwDrGq7ZGBQ',
    desc: '反向用例 #1 - 用户认可的合规文章（防止规则误报）',
  },
  {
    id: 'aISj197NyVblh8y0D-6TEg',
    url: 'https://mp.weixin.qq.com/s/aISj197NyVblh8y0D-6TEg',
    desc: '反向用例 #2 - 用户认可的合规文章（防止规则误报）',
  },
  {
    id: 'img-width-100pct-responsive',
    desc: '反向用例 #3 - width:100% 图片在小屏被 max-width 压缩属于正常响应式，不应报宽度差异',
  },
  {
    id: 'line-height-single-line-padding',
    desc: '反向用例 #4 - 单行文字 + padding/border 不应误报 line-height 叠字',
  },
  {
    id: 'line-height-inline-fragment-multiline',
    desc: '反向用例 #5 - 多行纯文本 + 行内 span/b 片段混排（引号、空 b）不应误报 line-height 叠字（getClientRects 按行归并）',
  },
  {
    id: 'line-height-rich-inline-fragments',
    desc: '反向用例 #6 - 1165 场景：line-height:2 多行段落 + 每行多个 strong/span 片段（含 strong 嵌段中、列表 span）不应误报 line-height 叠字',
  },
  {
    id: 'line-height-baseline-mixed-fragments',
    desc: '反向用例 #7 - 同行混排大字号(28px)/行内图片/sub/sup 上下标：基线对齐导致片段 top 不等但属同一行，不应误报叠字（垂直区间重叠聚类）',
  },
  {
    id: '1165-clean-article',
    desc: '反向用例 #8 - 1165 清理版：纯图片占位 + 空段落骨架（width-variance 工作线收集），应保持零违规',
  },
  {
    id: 'srcless-img-no-wait',
    desc: '反向用例 #9 - 无 src 的空 img（编辑器占位形态）：零违规，且不被 5s 图片等待硬控（waitForImagesToLoad 应提前过滤）',
  },
  {
    id: 'full-document-head-style',
    desc: '反向用例 #10 - 完整 HTML 文档（Cocoa 导出，含 head/style/meta）：非渲染标签不进段落列表，零矩形不误判溢出（d.html 场景）',
  },
  {
    id: 'pre-scrollable-code',
    desc: '#1.8 pre - issue #45 原始长短代码块：overflow-x:auto 可完整滚动阅读，不应误报',
    requireLocalTpl: true,
  },
  {
    id: 'text-align-start-no-conflict',
    desc: '反向用例 #11 - text-align:start 无外层冲突（线上真实 HTML）：start→left 与默认 left 一致，不应误报（#1.6）',
  },
];

module.exports = { badcases, goodcases };
