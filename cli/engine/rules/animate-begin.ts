// animate-begin: SVG animate triggered by touchstart without click → violation.

import type { RuleContext, RuleCandidate, PropertyMaps } from './types.js';

export function checkAnimateBeginViolation(
  n: any,
  paragraphIndex: number,
  propertyMaps: PropertyMaps,
  tag: string,
  ctx: RuleContext,
): RuleCandidate | null {
  if (tag !== 'animate' && tag !== 'animatetransform' && tag !== 'animatemotion') return null;
  const beginAttr = n.getAttribute && n.getAttribute('begin');
  if (beginAttr && /\btouchstart\b/i.test(beginAttr) && !/\bclick\b/i.test(beginAttr)) {
    const item: RuleCandidate = {
      paragraphIndex,
      node: n,
      property: 'animate-begin',
      value: beginAttr,
      violationId: ctx.ensureViolationId(n, paragraphIndex),
      outerHTML: ctx.getCleanOuterHTML(n),
    };
    // Key by violationId so multiple offending animations in one paragraph are
    // all reported; paragraphIndex would overwrite earlier ones in the same paragraph.
    propertyMaps['animate-begin'].set(item.violationId ?? paragraphIndex, item);
    return item;
  }
  return null;
}
