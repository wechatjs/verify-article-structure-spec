// Negative inline margin that could reach <= -50px (occlusion risk) → candidate.
// px/pt are judged statically; %/em/... units are deferred to the layout stage.

import type { RuleContext, RuleCandidate, PropertyMaps } from './types.js';

const PX_THRESHOLD = 50;

// Expand a 1-4 component CSS margin shorthand into {top,right,bottom,left}.
function expandMarginShorthand(value: string): { top: string; right: string; bottom: string; left: string } | null {
  const parts = value.trim().split(/\s+/).filter(p => p.length > 0);
  if (parts.length === 0 || parts.length > 4) return null;
  const a = parts[0];
  const b = parts[1] !== undefined ? parts[1] : a;
  const c = parts[2] !== undefined ? parts[2] : a;
  const d = parts[3] !== undefined ? parts[3] : b;
  return { top: a, right: b, bottom: c, left: d };
}

// A written negative margin that could resolve to <= -50px:
// - px: |v| >= 50; pt: |v| >= 37.5 (1pt = 4/3 px)
// - any other unit (%, em, rem, vw, ...) cannot be resolved statically → keep
export function isBigNegativeMargin(raw: string): boolean {
  const v = raw.trim();
  const m = v.match(/^(-?\d*\.?\d+)(px|pt|%)?$/i);
  if (!m) return v.startsWith('-'); // calc()/weird tokens: keep only if clearly negative
  const num = parseFloat(m[1]);
  if (!(num < 0)) return false;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return Math.abs(num) >= PX_THRESHOLD;
  if (unit === 'pt') return (Math.abs(num) * 4) / 3 >= PX_THRESHOLD;
  return true;
}

export function checkMarginNegativeViolation(
  n: any,
  paragraphIndex: number,
  propertyMaps: PropertyMaps,
  tag: string,
  isInsideSvg: boolean,
  ctx: RuleContext,
): RuleCandidate | null {
  if (isInsideSvg) return null; // margin has no layout effect inside <svg>
  if (n.closest && n.closest('[data-ignore-margin]')) return null;
  if (!n.closest && n.hasAttribute && n.hasAttribute('data-ignore-margin')) return null;

  // Side → written value; shorthand first, longhands override per CSS cascade.
  const sides: Record<string, string> = {};
  const shorthand = ctx.getInlineStyleValue(n, 'margin');
  if (shorthand !== null && shorthand.trim() !== '') {
    const expanded = expandMarginShorthand(shorthand);
    if (expanded) {
      sides.top = expanded.top;
      sides.right = expanded.right;
      sides.bottom = expanded.bottom;
      sides.left = expanded.left;
    }
  }
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const v = ctx.getInlineStyleValue(n, `margin-${side}`);
    if (v !== null && v.trim() !== '') sides[side] = v.trim();
  }

  let hitValue: string | null = null;
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const v = sides[side];
    if (v && isBigNegativeMargin(v)) {
      hitValue = `margin-${side}: ${v}`;
      break;
    }
  }
  if (!hitValue) return null;

  const violationId = ctx.ensureViolationId(n, paragraphIndex);
  const item: RuleCandidate = {
    paragraphIndex,
    node: n,
    property: 'margin',
    value: hitValue,
    violationId,
    outerHTML: ctx.getCleanOuterHTML(n),
  };
  propertyMaps['margin'].set(violationId, item);
  return item;
}
