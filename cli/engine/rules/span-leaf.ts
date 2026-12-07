// span-leaf (#2.2 span[leaf] 节点规范)
//
// <span leaf> 只允许包含文本与白名单行内元素：
//   text / a / img / br / mp-common-* / span[textstyle]
// 出现其他元素（典型是块级 section）即判定违规。
// 纯结构判定，不依赖布局测量。

import type { StructureViolation } from './types.js';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const ALLOWED_TAGS = ['a', 'img', 'br'];
const ALLOWED_PREFIX = 'mp-common-';

function hasInvalidChild(node: any): boolean {
  return Array.from(node.childNodes || []).some((child: any) => {
    if (child.nodeType === ELEMENT_NODE) {
      const tag = child.tagName.toLowerCase();
      // 带 textstyle 的行内 span 是编辑器样式载体，合法
      if (tag === 'span' && child.hasAttribute('textstyle')) return false;
      return !ALLOWED_TAGS.includes(tag) && !tag.startsWith(ALLOWED_PREFIX);
    }
    // 文本节点放行，注释等其他类型视为非法
    return child.nodeType !== TEXT_NODE;
  });
}

/** 收集所有结构不合规的 span[leaf] 容器 */
export function checkSpanLeafViolations(root: any): StructureViolation[] {
  const invalid: StructureViolation[] = [];
  if (!root || typeof root.querySelectorAll !== 'function') return invalid;

  root.querySelectorAll('span[leaf]').forEach((el: any) => {
    if (hasInvalidChild(el)) invalid.push({ node: el, outerHTML: el.outerHTML });
  });

  return invalid;
}
