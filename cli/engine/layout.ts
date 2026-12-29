// Layout detection: sandbox multi-screen measurement + width/line-height/pre/height judgments.

// 调试日志由 opts.debugSandbox 控制，不再用硬编码开关

import { propertyRules, WIDTH_DETAIL_RULES } from './rules-text.js';
import { detectGeometryOcclusion, type GeoHit } from './occlusion-geometry.js';
import type { InvalidNode, ScreenFindings, ViolationEntry, WidthFinding, LineHeightFinding, PreFinding } from './types.js';

interface DetectLayoutOpts {
  screenConfigs?: { width: number; style: { width: string } }[];
  /** Keep the sandbox in the viewport for debugging; do not auto-remove. */
  debugSandbox?: boolean;
  /** §1.9 B direction (non-interactive content covering interactive content). Off by default. */
  includeOcclusionB?: boolean;
}

const DEFAULT_SCREENS = [
  { width: 585, style: { width: '585px' } },
  { width: 677, style: { width: '677px' } },
  { width: 375, style: { width: '375px' } },
];

function removeLayoutSandbox(sandbox: any): void {
  if (!sandbox || typeof sandbox.remove !== 'function') {
    return;
  }
  // 调试模式：不清理 sandbox，保留在视野内供手动排查
  if (sandbox.__debugSandbox) {
    console.log('[LayoutSandbox] 调试模式：sandbox 保留在 DOM 里，便于排查');
    return;
  }
  // 清除超时自毁定时器
  if (sandbox.__selfDestructTimer) {
    clearTimeout(sandbox.__selfDestructTimer);
    sandbox.__selfDestructTimer = null;
  }
  // 直接移除沙箱元素，所有样式和子元素会自动清理
  try {
    if (sandbox.parentNode) {
      sandbox.parentNode.removeChild(sandbox);
    }
  } catch (e) { /* ignore */ }
}

function createLayoutSandbox(htmlString: string, options?: { debugSandbox?: boolean }): HTMLDivElement {
  const sandbox = document.createElement('div') as any;
  sandbox.id = 'test';
  sandbox.className = 'rich_media_content';
  const debugSandbox = options?.debugSandbox === true;

  if (debugSandbox) {
    // 调试模式：sandbox 在视野内，不被清理，不开自毁定时器
    Object.assign(sandbox.style, {
      position: 'absolute',
      zIndex: '10000',
      border: '2px dashed red',
      background: '#fff',
      boxSizing: 'border-box',
      color: 'rgba(0, 0, 0, 0.9)',
      fontSize: 'var(--articleFontsize)',
      overflow: 'hidden',
      textAlign: 'justify',
    });
    sandbox.__debugSandbox = true;
  } else {
    // 离屏方案：元素参与布局（getComputedStyle/getBoundingClientRect 正常工作）
    // 但对用户完全不可见，即使忘记 remove 也不影响页面
    Object.assign(sandbox.style, {
      position: 'fixed',
      left: '-9999px',
      top: '-9999px',
      visibility: 'hidden',
      pointerEvents: 'none',
      zIndex: '-1',
      boxSizing: 'border-box',
      color: 'rgba(0, 0, 0, 0.9)',
      fontSize: 'var(--articleFontsize)',
      overflow: 'hidden',
      textAlign: 'justify',
    });

    // 兜底：10s 后自动销毁，防止异常情况下 sandbox 残留
    sandbox.__selfDestructTimer = setTimeout(() => {
      if (sandbox.parentNode) {
        console.warn('[LayoutSandbox] 超时自毁，可能 removeLayoutSandbox 未正常执行');
        sandbox.parentNode.removeChild(sandbox);
      }
    }, 10000);
  }

  if (!document.getElementById('rich-media-styles')) {
    const style = document.createElement('style');
    style.id = 'rich-media-styles';
    style.textContent = `
      .rich_media_content * {
        max-width: 100% !important;
        box-sizing: border-box !important;
        -webkit-box-sizing: border-box !important;
        word-wrap: break-word !important;
      }
    `;
    document.head.appendChild(style);
  }

  document.body.appendChild(sandbox);
  sandbox.innerHTML = htmlString;
  return sandbox;
}

// Wait for <img> in the sandbox to settle (load or error) before measuring
// layout. Only images WITHOUT a data-w placeholder need a real wait: images
// with data-w are sized via the placeholder below and never need naturalWidth,
// so waiting on their (possibly slow CDN) load just blocks the insert for
// nothing. ProseMirror-separator is an editor cursor artifact, never content.
async function waitForImagesToLoad(sandbox: HTMLElement, timeoutMs = 5000): Promise<void> {
  const imgs = Array.from(sandbox.querySelectorAll('img')).filter((img: any) => {
    const cls = (img.className || '').toString();
    if (cls.includes('ProseMirror-separator')) return false;
    // data-w 占位的图用下方 fallback 直接定宽，无需等待真实加载。
    if (img.getAttribute && Number.isFinite(parseFloat(img.getAttribute('data-w')))) return false;
    // 无 src（含空字符串）的 img 不会发起加载，永远不会触发 load/error 事件，
    // 不过滤会死等到 5s 超时（编辑器占位 <img /> 是常见形态，见 #45 用例）。
    if (!img.getAttribute('src')) return false;
    return true;
  });
  if (!imgs.length) return;

  const settled: Promise<void>[] = imgs.map((img: any) => {
    // complete=true 的 img 不会再触发 load 事件；若 naturalWidth=0 说明
    // 加载失败（error 在监听前已触发、不会再有），两种情况都无需等待，
    // 否则会死等到超时。
    if (img.complete) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const done = () => resolve();
      img.addEventListener('load', done, { once: true });
      img.addEventListener('error', done, { once: true });
      // Bail if the element is removed before loading (defensive).
      img.addEventListener('DOMNodeRemoved', done, { once: true });
    });
  });

  await Promise.race([
    Promise.all(settled),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

// Shallow clone shell (open+close tags only), debug markers stripped.
function getShellHTML(el: any): string {
  if (!el || typeof el.cloneNode !== 'function') return '';
  const clone = el.cloneNode(false);
  clone.removeAttribute('data-blockidx');
  clone.removeAttribute('data-violation-id');
  const tmp = document.createElement('div');
  tmp.appendChild(clone);
  return tmp.innerHTML;
}

// Full outerHTML with debug markers stripped from the node and all descendants.
function getCleanOuterHTML(el: any): string {
  if (!el || typeof el.cloneNode !== 'function') return '';
  const clone = el.cloneNode(true);
  clone.removeAttribute('data-blockidx');
  clone.removeAttribute('data-violation-id');
  clone.querySelectorAll('[data-blockidx]').forEach((n: any) => n.removeAttribute('data-blockidx'));
  clone.querySelectorAll('[data-violation-id]').forEach((n: any) => n.removeAttribute('data-violation-id'));
  const tmp = document.createElement('div');
  tmp.appendChild(clone);
  return tmp.innerHTML;
}

interface WidthVarianceResult { isValid: boolean; rules: string }

function hasWidthVariance(screenFindings: WidthFinding[], tolerance = 10, ratioTolerance = 0.2, debug = false): WidthVarianceResult {
  if (!screenFindings.length) return { isValid: true, rules: '' };

  // overflowOnly nodes (the paragraph node itself) only check overflow, not centering.
  const isOverflowOnly = screenFindings[0].overflowOnly;
  const baseWidth = screenFindings[0].computedWidth;
  const baseRatio = screenFindings[0].widthRatio;
  const baseOverflowing = screenFindings[0].isOverflowing;

  const hasWidthDiff = screenFindings.some(f => Math.abs(f.computedWidth - baseWidth) > tolerance);

  // 正常响应式放过：大屏宽度一致（元素有固定/内在宽度），小屏 computedWidth ≈ screenWidth
  // （被容器 max-width 压住，widthRatio ≈ 1），这不是样式问题。
  const isNormalResponsive = hasWidthDiff && screenFindings.every(f => {
    const sameAsBase = Math.abs(f.computedWidth - baseWidth) <= tolerance;
    const filledScreen = Math.abs(f.widthRatio - 1) < 0.1; // 被容器撑满（留余量给 padding/border）
    return sameAsBase || filledScreen;
  });

  // Stricter ratio tolerance (0) when any screen fills the container exactly.
  const dynamicRatioTolerance = screenFindings.some(f => f.widthRatio === 1) ? 0 : ratioTolerance;
  const hasRatioDiff = screenFindings.some(f => Math.abs(f.widthRatio - baseRatio) > dynamicRatioTolerance);
  const hasOverflowDiff = screenFindings.some(f => f.isOverflowing !== baseOverflowing);

  if (isOverflowOnly) {
    const isActuallyOverflowing = screenFindings.some(f => f.isOverflowing);
    return { isValid: !isActuallyOverflowing, rules: isActuallyOverflowing ? '存在溢出问题' : '' };
  }

  const hasCenterInconsistency = screenFindings.some(f => f.isHorizontallyCentered)
    && screenFindings.some(f => !f.isHorizontallyCentered);

  // 三个维度独立判断，互不干扰：
  // 1. 宽度差异：绝对值 + 比率都超阈值才算（跟居中无关）
  // 2. 居中不一致：有的屏幕居中有的不居中
  // 3. 溢出差异：有的屏幕溢出有的不溢出
  const rulesList: string[] = [];
  if (hasWidthDiff && hasRatioDiff && !isNormalResponsive) rulesList.push('不同屏幕下宽度差异');
  if (hasCenterInconsistency) rulesList.push('居中布局不一致');
  if (hasOverflowDiff) rulesList.push('存在溢出问题');

  const isValid = rulesList.length === 0;
  const rules = rulesList.join('；');

  if (debug) {
    console.log('[DEBUG hasWidthVariance]', {
      screenCount: screenFindings.length,
      widths: screenFindings.map(f => `${f.screenWidth}→${f.computedWidth}(ratio=${f.widthRatio.toFixed(3)})`),
      centered: screenFindings.map(f => `${f.screenWidth}→${f.isHorizontallyCentered}`),
      overflow: screenFindings.map(f => `${f.screenWidth}→${f.isOverflowing}`),
      hasWidthDiff, isNormalResponsive, hasRatioDiff, hasOverflowDiff, hasCenterInconsistency,
      isValid, rules: rules || '(无)',
    });
  }

  return { isValid, rules };
}

function hasLineHeightOverlapping(screenFindings: LineHeightFinding[]): { isValid: boolean } {
  if (!screenFindings.length) return { isValid: true };
  return { isValid: !screenFindings.some(f => f.isOverlapping) };
}

const MAX_DEPTH = 10;

function findHeightAncestor(chain: any[]): any {
  for (let i = 0; i < chain.length; i++) {
    const el = chain[i];
    if (!el || typeof el.getAttribute !== 'function') continue;
    const styleStr = el.getAttribute('style');
    if (!styleStr) continue;
    const heightMatch = styleStr.match(/(^|;)\s*height\s*:\s*([^;]+)/i);
    if (heightMatch && !/^auto$/i.test(heightMatch[2].trim())) return el;
  }
  return null;
}

function checkChildHeightOverflow(
  parentElement: any,
  parentRect: DOMRect,
  depth = 0,
  ancestorChain: any[] = [],
): { overflowChild: any; childHeight: number; parentHeight: number; suspectAncestor: any } | null {
  if (!parentElement || !parentRect || depth > MAX_DEPTH) return null;

  const children: any[] = Array.from(parentElement.children);
  const currentChain = [...ancestorChain, parentElement];

  for (const child of children) {
    const childHeight = child.offsetHeight;
    const overflowY = window.getComputedStyle(child).overflowY;
    if (overflowY === 'auto' || overflowY === 'scroll') continue;

    if ((parentRect.height > 200 && childHeight > parentRect.height + 20) || (parentRect.height <= 200 && childHeight > parentRect.height + 5)) {
      return {
        overflowChild: child,
        childHeight,
        parentHeight: parentRect.height,
        suspectAncestor: findHeightAncestor(currentChain),
      };
    }

    const result = checkChildHeightOverflow(child, parentRect, depth + 1, currentChain);
    if (result) return result;
  }
  return null;
}

interface FallbackItem { node: any; fontSize: number; lineHeight: number; elementHeight: number; estLines: number; text: string }

// 用 Range API 精确测量文本行框：lineCount（真实行数）+ contentHeight（纯内容高度，
// 天然不含 padding/border），彻底替代「高度÷行高」的估算。
// Rule A: line-height:0（行框塌缩）→ 直接叠字。
// Rule B: 多行（lineCount≥2）且平均行高 < 0.95×字号 → 叠字。
function detectLineHeightOverlap(node: any): {
  fontSize: number; lineHeight: number; lineCount: number; contentHeight: number; overlapping: boolean;
} {
  const cs = window.getComputedStyle(node);
  const fontSize = parseFloat(cs.fontSize);
  const lhRaw = cs.lineHeight;
  const lineHeight = lhRaw === 'normal' ? fontSize * 1.2 : parseFloat(lhRaw);

  const range = document.createRange();
  range.selectNodeContents(node);
  // 过滤零宽 rect（空 inline 元素边界如 <b></b> 不占可见行）。
  const rects = Array.from(range.getClientRects()).filter(
    (r: any) => r.height > 0 && r.width > 0,
  );
  // getClientRects() 返回的是「每个行内片段每行一个 rect」：同一段落混排多个
  // 文本节点 / span 边界时，同一行会出多个 rect。直接拿 length 当行数会把
  // lineCount 数虚、avgLineHeight 压低，造成正常段落被误报叠字。
  // 归并方式：按「垂直区间重叠」聚类 —— 两个 rect 的 y 区间重叠超过较小高度的
  // 50% 即视为同一行。不能按 top 等值聚类：基线对齐的排版里，同一行内的大字号
  // 片段、sub/sup 上下标的 top 本来就与正文不同；而相邻两行的区间重叠
  // （仅存在于行高 < 字号时）远达不到 50%，两者可稳定区分。
  const lines: Array<{ top: number; bottom: number }> = [];
  for (const r of rects) {
    const top = (r as any).top as number;
    const bottom = top + (r as any).height;
    const hit = lines.find((l) => {
      const overlap = Math.min(l.bottom, bottom) - Math.max(l.top, top);
      const minH = Math.min(l.bottom - l.top, bottom - top);
      return overlap > minH * 0.5;
    });
    if (hit) {
      hit.top = Math.min(hit.top, top);
      hit.bottom = Math.max(hit.bottom, bottom);
    } else {
      lines.push({ top, bottom });
    }
  }
  const lineCount = lines.length;
  const contentHeight = range.getBoundingClientRect().height;

  let overlapping = false;
  if (Number.isFinite(lineHeight) && lineHeight === 0) {
    overlapping = true; // Rule A：line-height:0，行框塌缩，直接叠字
  } else if (lineCount >= 2) {
    const avgLineHeight = contentHeight / lineCount;
    overlapping = avgLineHeight < fontSize * 0.95; // Rule B：平均行高 < 0.95 倍字号
  }

  return { fontSize, lineHeight, lineCount, contentHeight, overlapping };
}

function collectLineHeightFallback(sandbox: HTMLElement, debug = false): FallbackItem[] {
  const blockTags = new Set(['p', 'div', 'section', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'a']);
  const items: FallbackItem[] = [];

  sandbox.querySelectorAll('*').forEach((node: any) => {
    const tag = node.tagName.toLowerCase();
    if (!blockTags.has(tag)) return;
    // Only nodes with direct text, to avoid upper containers double-counting.
    const hasDirectText = Array.from(node.childNodes).some(
      (c: any) => c.nodeType === Node.TEXT_NODE && c.textContent.trim().length > 0,
    );
    if (!hasDirectText) return;

    const text = (node.textContent || '').trim().replace(/\s+/g, ' ');
    if (!text.length) return;

    const m = detectLineHeightOverlap(node);

    if (debug) {
      console.log('[DEBUG lineHeight]', tag, {
        fontSize: m.fontSize, lineHeight: m.lineHeight,
        lineCount: m.lineCount, contentHeight: m.contentHeight,
        avgLineHeight: m.lineCount > 0 ? Number((m.contentHeight / m.lineCount).toFixed(2)) : 0,
        overlapThreshold: Number((m.fontSize * 0.95).toFixed(2)),
        textPreview: text.slice(0, 20),
        overlapping: m.overlapping,
      });
    }

    if (m.overlapping) {
      items.push({
        node, fontSize: m.fontSize, lineHeight: m.lineHeight,
        elementHeight: node.getBoundingClientRect().height,
        estLines: m.lineCount, text: text.slice(0, 60),
      });
    }
  });

  return items;
}

function findParagraphIndexInSandbox(node: any): number {
  let el = node;
  while (el) {
    if (typeof el.getAttribute === 'function') {
      const idx = el.getAttribute('data-blockidx');
      if (idx !== null && idx !== undefined && idx !== '') {
        const parsed = parseInt(idx, 10);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    el = el.parentNode;
  }
  return -1;
}

/**
 * Map every element in the layout sandbox clone back to its node in the
 * original article DOM (same serialized HTML, same element order). Used to
 * stamp `data-violation-id` on the original interactive occluder so callers can
 * locate it in their own DOM.
 */
function mapCloneToSource(sandbox: any, sourceRoot: any): Map<any, any> {
  const map = new Map<any, any>();
  if (!sandbox || !sourceRoot) return map;
  const cloneRoot = sandbox.firstElementChild;
  if (!cloneRoot || String(cloneRoot.tagName || '') !== String(sourceRoot.tagName || '')) return map;
  const stack: Array<[any, any]> = [[cloneRoot, sourceRoot]];
  while (stack.length) {
    const pair = stack.pop()!;
    const [c, s] = pair;
    map.set(c, s);
    const cc = Array.from(c.children || []) as any[];
    const sc = Array.from(s.children || []) as any[];
    if (cc.length !== sc.length) continue;
    let sameShape = true;
    for (let i = 0; i < cc.length; i++) {
      if (String(cc[i].tagName || '') !== String(sc[i].tagName || '')) {
        sameShape = false;
        break;
      }
    }
    if (!sameShape) continue;
    for (let i = 0; i < cc.length; i++) stack.push([cc[i], sc[i]]);
  }
  return map;
}

async function detectLayoutIssues(
  invalidNodes: InvalidNode[] = [],
  htmlString: string = '',
  opts: DetectLayoutOpts = {},
  sourceRoot?: any,
): Promise<Record<string, ViolationEntry>> {
  const screenConfigs = opts.screenConfigs || DEFAULT_SCREENS;
  const debug = opts.debugSandbox === true;
  const sandbox = createLayoutSandbox(htmlString, { debugSandbox: opts.debugSandbox });

  // 先等图片加载，优先用 naturalWidth；超时未加载的再 fallback 到 data-w 占位
  await waitForImagesToLoad(sandbox);

  // 图片加载优先：加载成功的用 naturalWidth，没加载的用 data-w / inline width 兜底
  sandbox.querySelectorAll('img').forEach((img: any) => {
    if ((img.className || '').includes('ProseMirror-separator')) return;
    // 已经加载成功（有 naturalWidth）→ 不需要兜底
    if (img.complete && img.naturalWidth > 0) return;

    // 没加载成功 → 用 data-w / inline width / HTML width 兜底
    const dataW = parseFloat(img.getAttribute('data-w'));
    const ratio = parseFloat(img.getAttribute('data-ratio'));
    const inlineWidth = img.style.width;
    const htmlWidthAttr = parseFloat(img.getAttribute('width'));

    let width: number | null = null;
    if (inlineWidth) width = parseFloat(inlineWidth);
    if ((!width || width <= 0 || Number.isNaN(width)) && Number.isFinite(dataW) && dataW > 0) width = dataW;
    if ((!width || width <= 0 || Number.isNaN(width)) && Number.isFinite(htmlWidthAttr) && htmlWidthAttr > 0) width = htmlWidthAttr;

    if (debug) console.log('[DEBUG img fallback]', { inlineWidth, dataW, ratio, htmlWidthAttr, parsedWidth: width, src: img.src?.substring(0, 80), complete: img.complete, naturalWidth: img.naturalWidth });

    if (width && width > 0 && Number.isFinite(width)) {
      img.style.width = width + 'px';
      if (debug) console.log('[DEBUG img fallback] → 设置 width:', width + 'px');
      if (ratio && ratio > 0 && Number.isFinite(ratio)) img.style.height = (width * ratio) + 'px';
    } else {
      // 啥都没有：塞一个 1x1 透明 SVG 当 src，防止 rect 坍缩为 0x0
      img.src = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1' height='1'%3E%3C/svg%3E";
    }
  });

  try {
    const allScreenFindings: Record<string, ScreenFindings> = {};
  const caretColorNodes = invalidNodes.filter(n => n.property === 'caret-color');
  const opacityNodes = invalidNodes.filter(n => n.property === 'opacity');
  const textAlignNodes = invalidNodes.filter(n => n.property === 'text-align');
  const animateBeginNodes = invalidNodes.filter(n => n.property === 'animate-begin');
  const preNodes = invalidNodes.filter(n => n.property === 'pre');
  const heightZeroNodes = invalidNodes.filter(n => n.property === 'height');

  // §1.9 geometry occlusion state (dedupe hits per interactive occluder across screens).
  const cloneToSource = mapCloneToSource(sandbox, sourceRoot);
  const occlusionHits = new Map<any, { hit: GeoHit; screens: number[] }>();
  let occlusionStampSeq = 0;
  // An occluder may already carry a `data-violation-id` stamped by another rule
  // (fixed-width image, height:0, paragraph root, …). Occlusion always stamps its
  // own `violation-<p>-o<seq>-<ts>` id so the fixer can tell real geometry hits
  // apart; the previous id is remapped in every item before returning so those
  // rules' locate lookups keep pointing at the same node.
  const occlusionIdRemap = new Map<string, string>();
  const getOrStampSourceId = (sourceNode: any, paragraphIndex: number): string | null => {
    if (!sourceNode || typeof sourceNode.getAttribute !== 'function' || typeof sourceNode.setAttribute !== 'function') {
      return null;
    }
    const existing = sourceNode.getAttribute('data-violation-id');
    const id = `violation-${paragraphIndex}-o${occlusionStampSeq++}-${Date.now()}`;
    if (existing && existing !== id) occlusionIdRemap.set(existing, id);
    sourceNode.setAttribute('data-violation-id', id);
    return id;
  };

  // Height overflow: one pass under the first screen config.
  Object.assign(sandbox.style, screenConfigs[0].style);
  await new Promise(r => setTimeout(r, 100));
  const parentRect = sandbox.getBoundingClientRect();
  const overflowResult = checkChildHeightOverflow(sandbox, parentRect);
  let heightIssues: any[] = [];
  if (overflowResult) {
    // 嫌疑节点在布局沙箱副本里（由 articleBody.outerHTML 解析而来），只能沿用原文里
    // 已盖的 data-violation-id；原文没盖过的不补造——补在副本上，调用方的 DOM 里取不到。
    const stampedId = overflowResult.suspectAncestor
      && typeof overflowResult.suspectAncestor.getAttribute === 'function'
      ? overflowResult.suspectAncestor.getAttribute('data-violation-id')
      : null;
    heightIssues.push({
      violateRules: propertyRules['height-nodisplay'],
      outerHTML: overflowResult.suspectAncestor ? getShellHTML(overflowResult.suspectAncestor) : '',
      childHeight: overflowResult.childHeight,
      parentHeight: overflowResult.parentHeight,
      violationIds: stampedId ? [stampedId] : undefined,
    });
  }

  const fallbackItems = collectLineHeightFallback(sandbox, debug);

  for (const config of screenConfigs) {
    Object.assign(sandbox.style, config.style);
    await new Promise(r => setTimeout(r, 100));
    const pRect = sandbox.getBoundingClientRect();
    const widthNodes = invalidNodes.filter(n => n.property === 'width');
    const lineHeightNodes = invalidNodes.filter(n => n.property === 'line-height');

    widthNodes.forEach(nodeInfo => {
      const violationId = nodeInfo.violationId;
      if (!violationId) return;
      const cloned = sandbox.querySelector(`[data-violation-id="${violationId}"]`);
      if (!cloned) return;
      const rect = cloned.getBoundingClientRect();
      const computedWidth = Math.round(parseFloat(rect.width as any));
      const leftDistance = rect.left - pRect.left;
      const rightDistance = pRect.right - rect.right;
      // 居中 = 左右边距之差接近 0（对称），用减法不是加法！
      // 加法算的是"是否铺满"，减法才是"是否对称居中"。
      const horizontalCenterDiff = Math.abs(leftDistance - rightDistance);
      const isHorizontallyCentered = horizontalCenterDiff <= 1;

      // 零尺寸矩形（display:none 等未渲染元素）落在视口原点 (0,0)，在离屏
      // 沙箱坐标系里恒为"溢出"，必须跳过。真实溢出的元素必有非零宽或高。
      const isNotRendered = rect.width === 0 && rect.height === 0;

      // +1px sub-pixel tolerance; exclude symmetric centered overflow (deliberate visual effect).
      const isOverflowing = !isNotRendered
        && (rect.left < pRect.left - 1 || rect.right > pRect.right + 1)
        && !isHorizontallyCentered;

      const finding: WidthFinding = {
        violationId,
        node: nodeInfo.node,
        property: 'width',
        screenWidth: config.width,
        widthRatio: computedWidth / config.width,
        computedWidth: Number.isFinite(computedWidth) ? computedWidth : 0,
        isHeightZero: rect.height < 1,
        isOverflowing,
        isHorizontallyCentered,
        overflowOnly: nodeInfo.overflowOnly || false,
      };
      if (!allScreenFindings[violationId]) allScreenFindings[violationId] = { width: [], 'line-height': [] };
      allScreenFindings[violationId].width.push(finding);
    });

    lineHeightNodes.forEach(nodeInfo => {
      const violationId = nodeInfo.violationId;
      if (!violationId) return;
      const cloned = sandbox.querySelector(`[data-violation-id="${violationId}"]`);
      if (!cloned) return;
      const m = detectLineHeightOverlap(cloned);

      const finding: LineHeightFinding = { node: nodeInfo.node, violationId, property: 'line-height', isOverlapping: m.overlapping };
      if (!allScreenFindings[violationId]) allScreenFindings[violationId] = { width: [], 'line-height': [] };
      allScreenFindings[violationId]['line-height'].push(finding);
    });

    preNodes.forEach(nodeInfo => {
      const violationId = nodeInfo.violationId;
      if (!violationId) return;
      const cloned = sandbox.querySelector(`[data-violation-id="${violationId}"]`);
      if (!cloned) return;
      const overflowX = getComputedStyle(cloned).overflowX;
      const canScrollX = overflowX === 'auto' || overflowX === 'scroll';
      // +1px cross-browser tolerance.
      const isOverflowing = cloned.scrollWidth > cloned.clientWidth + 1 && !canScrollX;
      if (!allScreenFindings[violationId]) allScreenFindings[violationId] = { width: [], 'line-height': [] };
      if (!allScreenFindings[violationId].pre) allScreenFindings[violationId].pre = [];
      const finding: PreFinding = { violationId, isOverflowing, screenWidth: config.width };
      allScreenFindings[violationId].pre!.push(finding);
    });

    // §1.9 occlusion (geometry): clickable / interactive elements must not cover
    // other content (direction A, always on). Direction B (other content covering
    // interactive content) is kept in the detector behind `includeOcclusionB`
    // and is OFF by default.
    const geometry = detectGeometryOcclusion(sandbox, config.width, {
      includeB: opts.includeOcclusionB === true,
    });
    for (const hit of geometry.hits) {
      const existing = occlusionHits.get(hit.occluder);
      if (existing) {
        if (!existing.screens.includes(config.width)) existing.screens.push(config.width);
      } else {
        occlusionHits.set(hit.occluder, { hit, screens: [config.width] });
      }
    }
  }

  const optimizedIssues: Record<string, ViolationEntry> = {};

  Object.entries(allScreenFindings).forEach(([violationId, findings]) => {
    if (findings.width && findings.width.length > 0) {
      if (debug) {
        console.log(`[DEBUG screenFindings] violationId=${violationId}`, findings.width.map(f => ({
          screenWidth: f.screenWidth,
          computedWidth: f.computedWidth,
          widthRatio: f.widthRatio.toFixed(3),
          isHorizontallyCentered: f.isHorizontallyCentered,
          isOverflowing: f.isOverflowing,
          isHeightZero: f.isHeightZero,
          overflowOnly: f.overflowOnly,
        })));
      }
      const { isValid, rules } = hasWidthVariance(findings.width, 10, 0.2, debug);
      if (!isValid) {
        const paragraphIndex = violationId.split('-')[1];
        const itemViolateRulesDesc = WIDTH_DETAIL_RULES[rules] || propertyRules['width'];
        if (!optimizedIssues.width) optimizedIssues.width = { violateRules: propertyRules['width'], items: [] };
        optimizedIssues.width.items.push({
          violationId,
          screenFindings: findings.width,
          rules,
          paragraphIndex,
          outerHTML: getCleanOuterHTML(findings.width[0].node),
          violateRules: itemViolateRulesDesc,
        });
      }
    }
    if (findings['line-height'].length > 0) {
      const { isValid } = hasLineHeightOverlapping(findings['line-height']);
      if (!isValid) {
        const paragraphIndex = violationId.split('-')[1];
        if (!optimizedIssues['line-height']) optimizedIssues['line-height'] = { violateRules: propertyRules['line-height-overlapping'], items: [] };
        optimizedIssues['line-height'].items.push({
          violationId,
          screenFindings: findings['line-height'],
          paragraphIndex,
          outerHTML: getCleanOuterHTML(findings['line-height'][0].node),
        });
      }
    }
  });

  if (heightIssues.length > 0) {
    optimizedIssues['height-nodisplay'] = { violateRules: propertyRules['height-nodisplay'], items: heightIssues };
  }
  if (heightZeroNodes.length > 0) optimizedIssues.height = { violateRules: propertyRules['height'], items: heightZeroNodes as any };
  if (caretColorNodes.length > 0) optimizedIssues['caret-color'] = { violateRules: propertyRules['caret-color'], items: caretColorNodes as any };
  if (opacityNodes.length > 0) optimizedIssues.opacity = { violateRules: propertyRules['opacity'], items: opacityNodes as any };
  if (animateBeginNodes.length > 0) optimizedIssues['animate-begin'] = { violateRules: propertyRules['animate-begin'], items: animateBeginNodes as any };
  if (textAlignNodes.length > 0) optimizedIssues['text-align'] = { violateRules: propertyRules['text-align'], items: textAlignNodes as any };

  if (preNodes.length > 0) {
    const preOverflowItems: any[] = [];
    preNodes.forEach(preNode => {
      const violationId = preNode.violationId;
      if (!violationId) return;
      const findings = allScreenFindings[violationId];
      if (!findings || !findings.pre || !findings.pre.length) return;
      if (findings.pre.some(f => f.isOverflowing)) {
        preOverflowItems.push({ violationId, paragraphIndex: preNode.paragraphIndex, outerHTML: getCleanOuterHTML(preNode.node) });
      }
    });
    if (preOverflowItems.length > 0) optimizedIssues['pre'] = { violateRules: propertyRules['pre'], items: preOverflowItems };
  }

  // §1.9 occlusion: one item per interactive occluder (deduped across screens).
  // Negative margin / transform is only reported as the cause hint when present.
  if (occlusionHits.size > 0) {
    const occlusionItems: any[] = [];
    occlusionHits.forEach(({ hit }) => {
      const occluder = hit.occluder;
      let paragraphIndex = findParagraphIndexInSandbox(occluder);
      if (paragraphIndex < 0) paragraphIndex = findParagraphIndexInSandbox(hit.targetOwner);
      const sourceNode = cloneToSource.get(occluder);
      const violationId = getOrStampSourceId(sourceNode, paragraphIndex >= 0 ? paragraphIndex : -1);
      const cause = hit.cause ? `，成因：${hit.cause}` : '';
      occlusionItems.push({
        violationId,
        paragraphIndex,
        outerHTML: getCleanOuterHTML(occluder),
        rules: `可点击/可交互元素遮挡了其他内容${cause}`,
      });
    });
    if (occlusionItems.length > 0) optimizedIssues['margin'] = { violateRules: propertyRules['margin'], items: occlusionItems };
  }

  // Merge computed-style fallback overlap hits into line-height (no dup).
  if (fallbackItems.length > 0) {
    if (!optimizedIssues['line-height']) optimizedIssues['line-height'] = { violateRules: propertyRules['line-height-overlapping'], items: [] };
    fallbackItems.forEach(it => {
      const paragraphIndex = findParagraphIndexInSandbox(it.node);
      // -1 = unknown paragraph (do not silently degrade to 0).
      const safePIdx = paragraphIndex >= 0 ? paragraphIndex : -1;
      // 兜底节点在布局沙箱副本里（由 articleBody.outerHTML 解析而来），只能沿用原文里
      // 已盖的 data-violation-id；此前在这里给副本节点补造的 id 只存在于沙箱中，随条目
      // 输出后调用方在原文里取不到节点。原文没盖过的节点不带 id，调用方退回按段号定位。
      const node = it.node;
      const violationId = node && typeof node.getAttribute === 'function'
        ? (node.getAttribute('data-violation-id') || null)
        : null;
      optimizedIssues['line-height'].items.push({
        violationId,
        paragraphIndex: safePIdx,
        outerHTML: getCleanOuterHTML(it.node),
        rules: it.lineHeight === 0
          ? '继承的 line-height: 0 导致文字叠字（兜底检测）'
          : '行高小于字体大小，且存在多行文本，可能导致文字重叠（实测）',
      });
    });
  }

  // Occlusion replaced an occluder's old violation id; remap every item that
  // referenced it so callers still locate the node by its current attr value.
  if (occlusionIdRemap.size > 0) {
    for (const group of Object.values(optimizedIssues)) {
      const items = (group as any).items || [];
      for (const item of items) {
        if (!item) continue;
        if (typeof item.violationId === 'string' && occlusionIdRemap.has(item.violationId)) {
          item.violationId = occlusionIdRemap.get(item.violationId);
        }
        if (Array.isArray(item.violationIds)) {
          item.violationIds = item.violationIds.map((id: string) => occlusionIdRemap.get(id) ?? id);
        }
      }
    }
  }

  if (debug) {
    const summary: Record<string, any> = {};
    Object.entries(optimizedIssues).forEach(([key, entry]) => {
      summary[key] = {
        violateRules: (entry as any).violateRules,
        count: (entry as any).items?.length || 0,
        items: ((entry as any).items || []).map((it: any) => ({
          violationId: it.violationId,
          rules: it.rules,
          paragraphIndex: it.paragraphIndex,
          outerHTML: it.outerHTML?.substring(0, 120),
        })),
      };
    });
    console.log('[DEBUG detectLayoutIssues] 最终结果:', JSON.stringify(summary, null, 2));
  }

  return optimizedIssues;
  } finally {
    // 上线一定要记得还原，这里不能注释！！！！！！
    removeLayoutSandbox(sandbox);
  }
}

export { detectLayoutIssues, removeLayoutSandbox, getCleanOuterHTML };
