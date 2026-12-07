// node-leaf (#2.3 section[nodeleaf] 节点规范)
//
// <section nodeleaf> / <p nodeleaf> 容器内部只能包裹一个官方组件或 img：
//   - mp-common-* 三端组件
//   - img
//   - .videoWrapper（老视频容器）
//   - class 含 video_iframe 的 iframe / span（视频号视频）
//   - class 含 mp_image_gallery_iframe 的 iframe（图片宫格）
// 白名单与编辑器 wrapNodeLeafSection 对齐，避免官方组件被误判。
// 纯结构判定，不依赖布局测量，jsdom 下可稳定跑。

import type { StructureViolation } from './types.js';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/**
 * 过滤 ProseMirror 注入的占位节点，只保留真实业务内容。
 * 典型 nodeleaf 在编辑器里的 DOM：
 *   <section nodeleaf>
 *     <span contenteditable="false"></span>        ← 光标锚点，过滤
 *     <img class="ProseMirror-separator">          ← 分隔符，过滤
 *     <mp-common-xxx></mp-common-xxx>              ← 真实内容，保留
 *     <br class="ProseMirror-trailingBreak">       ← 尾部 br，过滤
 *   </section>
 */
function realChildren(node: any): any[] {
  return Array.from(node.childNodes || []).filter((child: any) => {
    if (child.nodeType === TEXT_NODE) return child.textContent.trim().length > 0;
    if (child.nodeType !== ELEMENT_NODE) return true;

    const tag = child.tagName.toLowerCase();
    if (tag === 'br') return false;
    if (tag === 'img' && String(child.className || '').includes('ProseMirror-separator')) return false;
    if (
      tag === 'span'
      && child.getAttribute('contenteditable') === 'false'
      && child.textContent.trim().length === 0
    ) {
      return false;
    }
    return true;
  });
}

/** nodeleaf 内允许的唯一子元素形态 */
function isAllowedChild(el: any): boolean {
  const tag = el.tagName.toLowerCase();
  const className = el.getAttribute('class') || '';

  if (tag.startsWith('mp-common-')) return true;
  if (tag === 'img') return true;
  if (el.classList && el.classList.contains('videoWrapper')) return true;

  // 实际 class 形如 "video_iframe rich_pages wx_video_iframe"，按包含判断；
  // 只补这一层，仍不允许 nodeleaf 直接包裹任意 iframe。
  if ((tag === 'iframe' || tag === 'span') && className.includes('video_iframe')) return true;
  if (tag === 'iframe' && className.includes('mp_image_gallery_iframe')) return true;

  return false;
}

/**
 * 收集所有结构不合规的 nodeleaf 容器。
 * 判定：真实子节点必须恰好 1 个，且形态在白名单内。
 */
export function checkNodeLeafViolations(root: any): StructureViolation[] {
  const invalid: StructureViolation[] = [];
  if (!root || typeof root.querySelectorAll !== 'function') return invalid;

  root.querySelectorAll('[nodeleaf]').forEach((el: any) => {
    const children = realChildren(el);
    const ok = children.length === 1
      && children[0].nodeType === ELEMENT_NODE
      && isAllowedChild(children[0]);

    if (!ok) invalid.push({ node: el, outerHTML: el.outerHTML });
  });

  return invalid;
}
