// §1.9 occlusion fix (rule key: `margin`): driven by the geometry detector's
// hits, no longer by a static "negative margin >= 50px" threshold.
//
// Detection (layout.ts) stamps every interactive occluder it actually hit with
// an occlusion violation id (`violation-<p>-o<seq>-<ts>`). `fixMarginViolations`
// only touches those stamped occluders: it walks up the same ancestor chain the
// detector uses to report the cause (occluder itself, then up to 4 ancestors)
// and resets the negative margin side(s) of the first culprit to 0px, keeping
// the other sides (positive spacing / auto centering) intact.
//
//   hit occluder under `margin: -46.67% 0 0`  → top reset to 0px, other sides stay 0
//   hit occluder under `margin: 10px 0 -60px 0` → only bottom reset, top 10px kept
//   hit occluder with `margin-left: -60px; margin-right: auto` → only left reset
//
// Skipped (counted in skippedCount, kept as-is):
//   - hit occluders whose cause has no negative margin (transform / absolute
//     positioning / flow overlap) — margin cannot repair them
//   - hit occluders that are exempt (`[data-ignore-margin]`, inside <svg>)
//   - cause element outside `root` (e.g. shared wrapper above the paragraph)
//
// Not a target at all (not counted):
//   - elements without an occlusion hit stamp, whatever negative margin they
//     carry (geometry detection is the only entry gate now)
//   - non-negative margins

export type MarginFixSide = 'top' | 'right' | 'bottom' | 'left';

const SIDES: MarginFixSide[] = ['top', 'right', 'bottom', 'left'];

/** Occlusion occluder stamp format written by layout.ts (`violation-<p>-o<seq>-<ts>`). */
const OCCLUSION_ID_RE = /^violation--?\d+-o\d+-\d+$/;

/** Max ancestor levels the detector inspects when reporting the cause. */
const MAX_CAUSE_DEPTH = 5;

/** Detector counts a computed negative margin as a cause below -0.5px. */
const NEGATIVE_CAUSE_PX = -0.5;

/** Read the effective inline margin value of each side (shorthand already expanded by CSSOM). */
function readMarginSides(el: any): Record<MarginFixSide, string> {
  const sides: Record<MarginFixSide, string> = { top: '', right: '', bottom: '', left: '' };
  const style = el && el.style;
  if (!style || typeof style.getPropertyValue !== 'function') return sides;
  for (const side of SIDES) {
    const raw = style.getPropertyValue(`margin-${side}`);
    if (typeof raw === 'string' && raw.trim() !== '') sides[side] = raw.trim();
  }
  return sides;
}

/** Whether an inline margin value is negative enough to be reported as the cause. */
function isNegativeCauseValue(raw: string): boolean {
  const v = raw.trim();
  if (!v) return false;
  const m = v.match(/^(-?\d*\.?\d+)(px|pt|%)?$/i);
  if (!m) return v.startsWith('-');
  const num = parseFloat(m[1]);
  if (!(num < 0)) return false;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return num <= NEGATIVE_CAUSE_PX;
  if (unit === 'pt') return (num * 4) / 3 <= NEGATIVE_CAUSE_PX;
  return true; // % keeps the detector's behavior (resolved per screen)
}

function getComputedStyleSafe(el: any): any {
  try {
    const view = el?.ownerDocument?.defaultView
      || (typeof getComputedStyle === 'function' ? undefined : undefined);
    if (view && typeof view.getComputedStyle === 'function') return view.getComputedStyle(el);
    if (typeof getComputedStyle === 'function') return getComputedStyle(el);
  } catch {
    // ignore
  }
  return null;
}

/** Negative margin sides as resolved by computed style (mirrors the detector's check). */
function computedNegativeSides(el: any): MarginFixSide[] {
  const cs = getComputedStyleSafe(el);
  if (!cs) return [];
  const out: MarginFixSide[] = [];
  for (const side of SIDES) {
    const key = `margin${side[0].toUpperCase()}${side.slice(1)}`;
    const raw = cs[key];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const val = parseFloat(raw);
    // px / resolved values: detector threshold is < -0.5px. Percentages resolve
    // against the container width in real layout, so any negative % can reach it.
    if (raw.trim().endsWith('%')) {
      if (val < 0) out.push(side);
    } else if (Number.isFinite(val) && val < NEGATIVE_CAUSE_PX) {
      out.push(side);
    }
  }
  return out;
}

function hasTransform(el: any): boolean {
  const style = el && el.style;
  if (style && typeof style.getPropertyValue === 'function') {
    const inline = style.getPropertyValue('transform');
    if (inline && inline.trim() !== '' && inline.trim() !== 'none') return true;
  }
  const cs = getComputedStyleSafe(el);
  if (cs && typeof cs.transform === 'string') {
    const t = cs.transform.trim();
    if (t && t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)') return true;
  }
  return false;
}

function isOcclusionHitStamp(el: any): boolean {
  if (!el || typeof el.getAttribute !== 'function') return false;
  const id = el.getAttribute('data-violation-id');
  return typeof id === 'string' && OCCLUSION_ID_RE.test(id);
}

export interface MarginFixItem {
  /** Clean outerHTML of the cause element before the fix. */
  before: string;
  /** Clean outerHTML of the cause element after the fix. */
  after: string;
  /** Sides whose negative margin was reset to 0px. */
  sides: MarginFixSide[];
  /** Original values of the reset sides. */
  previous: Partial<Record<MarginFixSide, string>>;
}

export interface MarginFixReport {
  /** Number of hit occluders repaired. */
  fixedCount: number;
  /** Number of hit occluders left untouched (non-margin cause / exempt). */
  skippedCount: number;
  items: MarginFixItem[];
}

export interface MarginFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /**
   * Compute the report WITHOUT mutating the DOM. Lets the UI precheck
   * fixability (e.g. only show a 修复 button when fixedCount > 0). In dry-run
   * items carry `after = before` since nothing is mutated.
   */
  dryRun?: boolean;
}

interface CauseResult {
  /** Element carrying the negative margin to reset (null when nothing fixable). */
  element: any | null;
  /** Inline negative sides to reset on `element`. */
  sides: MarginFixSide[];
}

/** Walk the same 5-level chain as the detector's cause finder, bounded by `root`. */
function resolveMarginCause(occluder: any, root: any): CauseResult {
  let cur = occluder;
  for (let depth = 0; cur && depth < MAX_CAUSE_DEPTH; depth++, cur = cur.parentElement) {
    const withinRoot = cur === root || (root.contains && root.contains(cur));
    if (!withinRoot) break;
    const inlineSides = readMarginSides(cur);
    const inlineNegative = SIDES.filter((side) => isNegativeCauseValue(inlineSides[side]));
    const computedNegative = computedNegativeSides(cur);
    const transform = hasTransform(cur);
    if (computedNegative.length > 0 || inlineNegative.length > 0 || transform) {
      // First culprit level (same stop rule as the detector). Only sides that
      // are actually declared negative inline can be rewritten to 0px.
      if (computedNegative.length > 0) {
        const sides = computedNegative.filter((side) => inlineNegative.includes(side));
        return { element: cur, sides };
      }
      if (inlineNegative.length > 0) {
        return { element: cur, sides: inlineNegative };
      }
      return { element: cur, sides: [] };
    }
  }
  return { element: null, sides: [] };
}

/**
 * Fix §1.9 occlusion hits under (or equal to) `root` in place: only occluders
 * stamped by the geometry detector are considered, and only their negative
 * margin cause side(s) are reset to 0px. Works on any DOM-like Element (jsdom
 * document.body in the runner, real DOM in browsers).
 */
export function fixMarginViolations(root: any, opts: MarginFixOptions = {}): MarginFixReport {
  const report: MarginFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const candidates: any[] = [];
  if (root.tagName) candidates.push(root);
  const stamped: any[] = Array.from(root.querySelectorAll('[data-violation-id]'));
  for (const el of stamped) {
    if (el !== root && isOcclusionHitStamp(el)) candidates.push(el);
  }
  const occluders = candidates.filter(isOcclusionHitStamp);

  for (const occluder of occluders) {
    const ignored = !!(occluder.closest && occluder.closest('[data-ignore-margin]'))
      || !!(occluder.hasAttribute && occluder.hasAttribute('data-ignore-margin'));
    const tag = String(occluder.tagName || '').toLowerCase();
    const insideSvg = tag !== 'svg' && !!(occluder.closest && occluder.closest('svg'));
    if (ignored || insideSvg) {
      report.skippedCount += 1;
      continue;
    }

    const cause = resolveMarginCause(occluder, root);
    if (!cause.element || cause.sides.length === 0) {
      report.skippedCount += 1;
      continue;
    }

    const el = cause.element;
    const sides = cause.sides;
    const sideValues = readMarginSides(el);
    const before = getCleanOuterHTML(el);
    const previous: Partial<Record<MarginFixSide, string>> = {};
    const changes = sides.map((side) => {
      previous[side] = sideValues[side];
      const style = el.style;
      const priority = (typeof style.getPropertyPriority === 'function'
        && (style.getPropertyPriority(`margin-${side}`) || style.getPropertyPriority('margin')))
        || '';
      return { side, priority };
    });

    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, sides, previous });
      continue;
    }

    const style = el.style;
    for (const { side, priority } of changes) {
      if (typeof style.setProperty === 'function') {
        style.setProperty(`margin-${side}`, '0px', priority);
      } else {
        style[`margin${side[0].toUpperCase()}${side.slice(1)}`] = '0px';
      }
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), sides, previous });
  }

  return report;
}
