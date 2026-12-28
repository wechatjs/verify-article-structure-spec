// Engine entry: verifyArticleStructure.
// Flow: darkmode convert/validate → getParaList → nest detection (dry-run) →
// collect style candidates → layout measurement → aggregate by property.

import Darkmode from 'mp-darkmode';

import getParaList from './paragraph.js';
import { domUtils } from './dom.js';
import { deleteNestNode } from './nest.js';
import { propertyRules } from './rules-text.js';
import { getInvalidNodes } from './collect.js';
import { detectLayoutIssues, getCleanOuterHTML } from './layout.js';
import { fixAnimateBeginViolations } from './fix/animate-begin.js';
import { fixCaretColorViolations } from './fix/caret-color.js';
import { fixHeightViolations } from './fix/height.js';
import { fixMarginViolations } from './fix/margin.js';
import { fixPreViolations } from './fix/pre.js';
import { fixWidthViolations } from './fix/width.js';
import { checkNodeLeafViolations, checkSpanLeafViolations } from './rules/index.js';
import { stampViolationIds } from './violation-id.js';
import type { VerifyOpts, VerifyResult, ViolationEntry } from './types.js';

// Reverse-lookup the paragraph index for a node via the nearest data-blockidx
// ancestor, falling back to paragraphList.contains. Returns -1 when unknown.
//
// 优先级 1：编辑器自带的 data-para-index（编辑器对 live DOM 盖的段落编号，
// 是「定位」跳转的真正依据）。引擎自算的段号基于传入 HTML 的切分，与编辑器
// 内部段落列表可能存在偏移（编辑态 DOM 带 span leaf 等产物、节点经编辑增删），
// 实测同一节点我们算 41 而编辑器标 42，定位跳错一行。属性缺失（CLI 场景）时
// 走优先级 2。
// 优先级 2：data-blockidx stamp + 包含性验证。quickRegex 跳过的段落（如无
// 样式关键词的 ul 列表块）自身子树没有盖章，其内部节点反查会一路穿透到被
// 早期段落盖章的共享外层容器，得到错误的早期段号——所以找到 stamp 后必须
// 确认 paragraphList[idx] 确实包含该节点。
// 优先级 3：findIndex 兜底（第一个包含该节点的段落）。
function resolveParagraphIndex(node: any, paragraphList: any[]): number {
  // 优先级 1：编辑器自己的段落编号
  let el = node;
  while (el) {
    if (typeof el.getAttribute === 'function') {
      const editorIdx = el.getAttribute('data-para-index');
      if (editorIdx !== null && editorIdx !== '') {
        const n = parseInt(editorIdx, 10);
        if (Number.isFinite(n)) return n;
      }
    }
    el = el.parentNode;
  }

  // 优先级 2：data-blockidx stamp + 包含性验证
  el = node;
  while (el) {
    if (typeof el.getAttribute === 'function') {
      const idx = el.getAttribute('data-blockidx');
      if (idx !== null && idx !== undefined && idx !== '') {
        const i = parseInt(idx, 10);
        const p = paragraphList[i];
        if (p && typeof p.contains === 'function' && p.contains(node)) return i;
      }
    }
    el = el.parentNode;
  }

  // 优先级 3：findIndex 兜底
  return paragraphList.findIndex((p: any) => p && p.contains && p.contains(node));
}

// Structure violations (nestNodes / nodeLeaf / spanLeaf) share one aggregation:
// resolve the real paragraph, dedupe by paragraph, keep the outermost node
// (longest outerHTML) so the dialog shows one row per paragraph and "定位"
// always jumps to the outermost offending element.
function aggregateStructureViolations(
  items: any[],
  paragraphList: any[],
  ruleText: string,
): ViolationEntry {
  const byPara = new Map<any, any>();
  let counter = 0;

  items.forEach((item: any) => {
    const node = item && item.node ? item.node : item;
    if (!node) return;

    let paragraphIndex = resolveParagraphIndex(node, paragraphList);
    // 归不出段号的违规节点如果自己包着段落（如最外层带 nodeleaf 的卡片容器），
    // 归到它包住的第一个段落：resolveParagraphIndex 只认「段落包含节点」，
    // 对「节点包含段落」的容器一律返回 -1，调用方只能显示成「未归属到段落」。
    if (paragraphIndex === -1 && typeof node.contains === 'function') {
      const firstInside = paragraphList.findIndex((p: any) => p && typeof p.contains === 'function' && node.contains(p));
      if (firstInside >= 0) paragraphIndex = firstInside;
    }
    const outerHTML = (item && item.outerHTML) || node.outerHTML || '';
    const key = paragraphIndex !== undefined && paragraphIndex !== -1 ? `p_${paragraphIndex}` : node;
    // 每个违规节点都盖 data-violation-id，并把同一行（同一段号）的全部 id 一起输出：
    // 调用方（如结构检测弹窗）拿到的往往不是引擎检测的那份 DOM，而是它序列化后再解析的副本，
    // 无法持有节点引用；按 id 取节点才能与引擎的归属完全一致，不必自己反查段号。
    let violationId: string | null = null;
    if (typeof node.getAttribute === 'function' && typeof node.setAttribute === 'function') {
      violationId = node.getAttribute('data-violation-id')
        || `violation-${paragraphIndex}-${counter++}-${Date.now()}`;
      node.setAttribute('data-violation-id', violationId);
    }
    const exist = byPara.get(key);
    if (!exist || (exist.outerHTML || '').length < outerHTML.length) {
      byPara.set(key, {
        paragraphIndex,
        outerHTML,
        // 换成更外层的节点时，先前已登记的 id 不能丢：它们同属这一行
        violationIds: (exist && exist.violationIds ? exist.violationIds.slice() : [])
          .concat(violationId ? [violationId] : []),
      });
    } else if (violationId && exist.violationIds && !exist.violationIds.includes(violationId)) {
      exist.violationIds.push(violationId);
    }
  });

  return { violateRules: ruleText, items: Array.from(byPara.values()) } as ViolationEntry;
}

async function verifyArticleStructure(articleBody: any, opts: VerifyOpts = {}): Promise<VerifyResult> {
  const nodes = articleBody.querySelectorAll('*');
  // mp-darkmode's conversion resolves backgrounds/gradients via the live render
  // tree (getComputedStyle), so the node must be attached to the document during
  // the darkmode stage — otherwise gradient/contrast markers are never stamped
  // and darkmode rules silently produce nothing. Attach only for this stage, then
  // detach again so the subsequent layout measurement keeps its detached sandbox
  // (attaching there caused false positives — see browser-runner.ts).
  const doc = typeof document !== 'undefined' ? document : null;
  const detached = doc && doc.body && !articleBody.parentNode;
  if (detached) doc!.body.appendChild(articleBody);
  Darkmode.reset(nodes);
  Darkmode.run(nodes, {
    mode: 'dark',
    defaultDarkTextColor: '#989898',
    whitelist: { attribute: ['data-no-dark'] },
    needJudgeFirstPage: false,
    noEmit: true,
  });
  // mp-darkmode 的 validate 在对比度分支无条件读 opt.minContrast——不传 opts
  // 会在遇到第一个带文字的节点时抛 TypeError（PR #53 回归，0.2.25/0.2.26
  // 发布包均受影响）。旧引擎自有 validate 的默认值是 MIN_CONTRAST = 1.5，
  // 这里保持一致。
  const darkmodeResult = Darkmode.validate(articleBody, { minContrast: 1.5 });
  if (detached) doc!.body.removeChild(articleBody);

  const paragraphList = getParaList(articleBody, {
    isMarkNode(node: any) { return domUtils.isMarkNode(node); },
    getNestedStructure: opts.getNestedStructure,
    ignoreFlexChildren: opts.ignoreFlexChildren,
    ignoreNotWriteableChildren: opts.ignoreNotWriteableChildren,
    getSpan: opts.getSpan,
  });

  // Nest detection reuses the editor's deleteNestNode dry-run (isTest) mode.
  const nestedNodes = deleteNestNode({ root: articleBody, isTest: true }) || [];

  const invalidNodesResult = getInvalidNodes(paragraphList);

  const fullHtmlString = articleBody && articleBody.outerHTML
    ? articleBody.outerHTML
    : (articleBody && articleBody.innerHTML ? `<section>${articleBody.innerHTML}</section>` : '');

  const layoutIssues: Record<string, ViolationEntry> = await detectLayoutIssues(
    invalidNodesResult.invalidNodes,
    fullHtmlString,
    opts.layoutDetectOptions as any,
    articleBody,
  );

  // nestNodes: dedupe by paragraphIndex, keep the outermost (longest outerHTML).
  if (nestedNodes.length > 0) {
    layoutIssues.nestNodes = aggregateStructureViolations(
      nestedNodes,
      paragraphList,
      propertyRules['nest-level'],
    );
  }

  // nodeLeaf / spanLeaf：纯结构规则，整树扫描后按段落聚合去重。
  // 两条规则此前只有文案没有实现，导致 #2.2 / #2.3 两类结构问题从不提示。
  const nodeLeafViolations = checkNodeLeafViolations(articleBody);
  if (nodeLeafViolations.length > 0) {
    layoutIssues.nodeLeaf = aggregateStructureViolations(
      nodeLeafViolations,
      paragraphList,
      propertyRules['node-leaf'],
    );
  }

  const spanLeafViolations = checkSpanLeafViolations(articleBody);
  if (spanLeafViolations.length > 0) {
    layoutIssues.spanLeaf = aggregateStructureViolations(
      spanLeafViolations,
      paragraphList,
      propertyRules['span-leaf'],
    );
  }

  // darkmode: group by key.
  if (darkmodeResult.length > 0) {
    const byKey: Record<string, ViolationEntry> = {};
    darkmodeResult.forEach((item: any) => {
      if (!item || !item.key) return;
      if (!byKey[item.key]) byKey[item.key] = { violateRules: item.violateRules || '', items: [] };
      // item.outerHTML 缺失时取节点自身；此时样式检测已给节点盖过章，用引擎的
      // 清洗函数剥掉 data-blockidx / data-violation-id，与其他规则的条目一致
      const outerHTML = item.outerHTML || (item.dom ? getCleanOuterHTML(item.dom) : '');
      // 用违规 dom 节点反查真实段号（mp-darkmode 不返回段落信息，旧逻辑
      // `|| 0` 把所有 item 兜底成第 1 段，编辑器「定位」按钮全部跳错）。
      // dom 已在原始容器上，data-blockidx 由 getInvalidNodes 盖章，可反查。
      // 找不到时返回 -1（诚实未知），不要假装成第 1 段。
      let paragraphIndex = resolveParagraphIndex(item.dom, paragraphList);
      // 归不出段号但自己包着段落的容器（如整卡渐变背景的卡片壳），归到它
      // 包住的第一个段落——与结构类规则的兜底对齐。此前缺这层兜底，弹窗里
      // 渐变条目整排显示「未归属到段落」。真·空容器（一段都不包）保持 -1，
      // 不假装成第 1 段。
      if (paragraphIndex === -1 && item.dom && typeof item.dom.contains === 'function') {
        const firstInside = paragraphList.findIndex(
          (p: any) => p && typeof p.contains === 'function' && item.dom.contains(p),
        );
        if (firstInside >= 0) paragraphIndex = firstInside;
      }
      byKey[item.key].items.push({
        // 条目文本里不出现定位标记（见上面 outerHTML 的取法）
        outerHTML,
        paragraphIndex,
        // 暗色模式条目此前没有节点 id，调用方只能按段号定位、高亮整段
        violationIds: stampViolationIds(item.dom, paragraphIndex),
      });
    });
    Object.assign(layoutIssues, byKey);
  }

  // Aggregate: keep only paragraphIndex/outerHTML/rules/thIndex/violationIds per item.
  const filteredInfo: Record<string, ViolationEntry> = {};
  for (const [property, issueGroup] of Object.entries(layoutIssues)) {
    filteredInfo[property] = {
      violateRules: issueGroup.violateRules,
      items: issueGroup.items.map((item: any) => {
        const filtered: any = { paragraphIndex: item.paragraphIndex, outerHTML: item.outerHTML };
        if (item.rules) filtered.rules = item.rules;
        if (item.thIndex !== undefined) filtered.thIndex = item.thIndex;
        // 所有规则统一输出复数 violationIds：结构类条目带的就是复数；样式类条目
        // 的节点同样盖了 data-violation-id，只是带的是单数 violationId，此前在
        // 这里被丢掉，调用方对图片溢出等行只能退回按段号定位。
        const violationIds = item.violationIds && item.violationIds.length
          ? item.violationIds
          : (item.violationId ? [item.violationId] : null);
        if (violationIds) filtered.violationIds = violationIds;
        return filtered;
      }),
    };
  }

  const hasInValidData = Object.values(filteredInfo).some((g: any) => g.items && g.items.length > 0);
  return hasInValidData ? { isValid: false, inValidInfo: filteredInfo } : { isValid: true, inValidInfo: {} };
}

export { verifyArticleStructure };
// Rule fixes usable in the browser (pure DOM, no jsdom): pass a live Element,
// get in-place fixing plus a report.
export {
  fixAnimateBeginViolations,
  fixCaretColorViolations,
  fixHeightViolations,
  fixMarginViolations,
  fixPreViolations,
  fixWidthViolations,
};
// Fixer registry: violation key (inValidInfo key) → auto-fix function, plus
// isFixableRule(key) / FIXABLE_RULES for UIs that only show 修复 buttons on
// fixable violation groups.
export { fixers, FIXABLE_RULES, isFixableRule } from './fix/index.js';
