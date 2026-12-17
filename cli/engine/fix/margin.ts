// margin fix: neutralize negative margins that can reach <= -50px and pull an
// element over its neighbours (spec 1.9). Strategy: reset only the offending
// side(s) to 0px instead of removing the whole `margin` declaration, so
// positive spacing / auto centering on the other sides stays intact.
//
//   margin: -46.67% 0 0        → top reset to 0px (other sides stay 0)
//   margin: 10px 0 -60px 0     → bottom reset to 0px (top 10px preserved)
//   margin-left: -60px         → left reset to 0px
//
// Skipped (kept as-is):
//   - small negative margins below the 50px threshold (fine-tuning)
//   - elements under [data-ignore-margin]
//   - elements inside <svg> (margin has no layout effect there)
//   - non-negative margins (not a margin-fix target, not counted)

import { isBigNegativeMargin } from '../rules/margin-negative.js';

export type MarginFixSide = 'top' | 'right' | 'bottom' | 'left';

const SIDES: MarginFixSide[] = ['top', 'right', 'bottom', 'left'];

/** Widest screen the layout detector measures (DEFAULT_SCREENS max). */
const MAX_SCREEN_WIDTH = 677;

/** Negative margin could actually reach <= -50px on at least one measured screen. */
function mayOcclude(raw: string): boolean {
  if (!isBigNegativeMargin(raw)) return false;
  const m = raw.trim().match(/^(-?\d*\.?\d+)%$/i);
  if (m) return (Math.abs(parseFloat(m[1])) / 100) * MAX_SCREEN_WIDTH >= 50;
  return true;
}

export interface MarginFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
  /** Sides whose negative margin was reset to 0px. */
  sides: MarginFixSide[];
  /** Original values of the reset sides. */
  previous: Partial<Record<MarginFixSide, string>>;
}

export interface MarginFixReport {
  /** Number of elements repaired. */
  fixedCount: number;
  /** Number of elements with negative margins left untouched. */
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

/** Whether a written margin value is negative (including units we cannot resolve statically). */
function isNegativeValue(raw: string): boolean {
  const v = raw.trim();
  if (!v) return false;
  const m = v.match(/^(-?\d*\.?\d+)(px|pt|%)?$/i);
  if (!m) return v.startsWith('-');
  return parseFloat(m[1]) < 0;
}

/**
 * Fix all negative-margin occlusion violations under (or equal to) `root` in
 * place. Works on any DOM-like Element (jsdom document.body in the runner,
 * real DOM in browsers).
 */
export function fixMarginViolations(root: any, opts: MarginFixOptions = {}): MarginFixReport {
  const report: MarginFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const elements: any[] = root.tagName
    ? [root, ...Array.from(root.querySelectorAll('[style]'))]
    : Array.from(root.querySelectorAll('[style]'));

  for (const el of elements) {
    const sides = readMarginSides(el);
    const negativeSides = SIDES.filter((side) => isNegativeValue(sides[side]));
    if (negativeSides.length === 0) continue;

    const ignored = !!(el.closest && el.closest('[data-ignore-margin]'))
      || !!(el.hasAttribute && el.hasAttribute('data-ignore-margin'));
    const insideSvg = !!(el.closest && el.closest('svg'));
    const bigSides = negativeSides.filter((side) => mayOcclude(sides[side]));
    if (ignored || insideSvg || bigSides.length === 0) {
      report.skippedCount += 1;
      continue;
    }

    const before = getCleanOuterHTML(el);
    const previous: Partial<Record<MarginFixSide, string>> = {};
    const style = el.style;
    const changes = bigSides.map((side) => {
      previous[side] = sides[side];
      const priority = (typeof style.getPropertyPriority === 'function'
        && (style.getPropertyPriority(`margin-${side}`) || style.getPropertyPriority('margin')))
        || '';
      return { side, priority };
    });

    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, sides: bigSides, previous });
      continue;
    }

    for (const { side, priority } of changes) {
      if (typeof style.setProperty === 'function') {
        style.setProperty(`margin-${side}`, '0px', priority);
      } else {
        style[`margin${side[0].toUpperCase()}${side.slice(1)}`] = '0px';
      }
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), sides: bigSides, previous });
  }

  return report;
}
