// caret-color fix: drop a transparent inline `caret-color` declaration (spec
// 1.2). Transparent carets make the editing cursor invisible; removing the
// inline declaration falls back to the browser's default visible caret while
// keeping every other inline style intact.

import { getInlineStyleValue, isTransparentRgba } from '../rules/helpers.js';

export interface CaretColorFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
}

export interface CaretColorFixReport {
  /** Number of elements repaired. */
  fixedCount: number;
  /** Always 0: every transparent caret-color declaration is fixable. */
  skippedCount: number;
  items: CaretColorFixItem[];
}

export interface CaretColorFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /** Compute the report WITHOUT mutating the DOM. */
  dryRun?: boolean;
}

/**
 * Fix all transparent `caret-color` declarations under (or equal to) `root`
 * in place. Works on any DOM-like Element.
 */
export function fixCaretColorViolations(root: any, opts: CaretColorFixOptions = {}): CaretColorFixReport {
  const report: CaretColorFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const elements: any[] = root.tagName
    ? [root, ...Array.from(root.querySelectorAll('[style]'))]
    : Array.from(root.querySelectorAll('[style]'));

  for (const el of elements) {
    const value = getInlineStyleValue(el, 'caret-color');
    if (!isTransparentRgba(value)) continue;

    const before = getCleanOuterHTML(el);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before });
      continue;
    }
    const style = el.style;
    if (style && typeof style.removeProperty === 'function') {
      style.removeProperty('caret-color');
    } else if (style) {
      style.caretColor = '';
    }
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el) });
  }

  return report;
}
