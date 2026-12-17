// height fix: `height: 0` / `height: 0px` on a container that carries visible
// text → `height: auto` (spec 1.5.1). A zero-height box hides its text on
// mobile; switching to `auto` restores the natural content height while
// keeping every other inline style intact.
//
// Mirrors the checker's exemptions: elements inside <svg> or inside an SVG
// interaction container (`data-mode="svg"`, including the element itself) are
// kept as-is, and containers without real text are not touched.

import { getInlineStyleValue } from '../rules/helpers.js';

const HEIGHT_ZERO_RE = /^0(px)?$/i;

export interface HeightFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
  /** Previous inline height value. */
  previous: string;
}

export interface HeightFixReport {
  /** Number of elements repaired. */
  fixedCount: number;
  /** Always 0: every height:0-with-text violation is fixable. */
  skippedCount: number;
  items: HeightFixItem[];
}

export interface HeightFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /** Compute the report WITHOUT mutating the DOM. */
  dryRun?: boolean;
}

/** Same visible-text test the checker uses. */
function hasVisibleText(el: any): boolean {
  const text = el.textContent
    ? el.textContent.replace(/​/g, '').replace(/ /g, '').replace(/\s+/g, '')
    : '';
  return text.length > 0;
}

function isInsideSvgOrSvgMode(el: any): boolean {
  if (el.closest && (el.closest('svg') || el.closest('[data-mode="svg"]'))) return true;
  return false;
}

/**
 * Fix all `height:0` containers with visible text under (or equal to) `root`
 * in place. Works on any DOM-like Element.
 */
export function fixHeightViolations(root: any, opts: HeightFixOptions = {}): HeightFixReport {
  const report: HeightFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const elements: any[] = root.tagName
    ? [root, ...Array.from(root.querySelectorAll('[style]'))]
    : Array.from(root.querySelectorAll('[style]'));

  for (const el of elements) {
    if (isInsideSvgOrSvgMode(el)) continue;
    const height = getInlineStyleValue(el, 'height');
    if (!height || !HEIGHT_ZERO_RE.test(height.trim())) continue;
    if (!hasVisibleText(el)) continue;

    const before = getCleanOuterHTML(el);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, previous: height.trim() });
      continue;
    }
    const style = el.style;
    const priority = style && typeof style.getPropertyPriority === 'function'
      ? (style.getPropertyPriority('height') || '')
      : '';
    if (style && typeof style.setProperty === 'function') {
      style.setProperty('height', 'auto', priority);
    } else if (style) {
      style.height = 'auto';
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), previous: height.trim() });
  }

  return report;
}
