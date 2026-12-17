// animate-begin fix: append `click` to SVG SMIL `begin` attributes that only
// listen to `touchstart` (spec 1.7). Touch-only triggers never fire on PC with
// a mouse; `begin="touchstart"` → `begin="touchstart; click"` restores both.

const ANIMATE_TAGS = new Set(['animate', 'animatetransform', 'animatemotion']);
const TOUCHSTART_RE = /\btouchstart\b/i;
const CLICK_RE = /\bclick\b/i;

export interface AnimateBeginFixItem {
  /** Clean outerHTML of the element before the fix. */
  before: string;
  /** Clean outerHTML of the element after the fix. */
  after: string;
  /** Previous `begin` attribute value. */
  previous: string;
  /** New `begin` attribute value. */
  value: string;
}

export interface AnimateBeginFixReport {
  /** Number of animation elements repaired. */
  fixedCount: number;
  /** Always 0: every touchstart-without-click `begin` is fixable. */
  skippedCount: number;
  items: AnimateBeginFixItem[];
}

export interface AnimateBeginFixOptions {
  /** Custom outerHTML cleaner (defaults to el.outerHTML verbatim). */
  getCleanOuterHTML?: (el: any) => string;
  /** Compute the report WITHOUT mutating the DOM. */
  dryRun?: boolean;
}

/** Append `; click` to a `begin` value, avoiding doubled semicolons. */
export function appendClickToBegin(begin: string): string {
  const trimmed = begin.trim();
  if (!trimmed) return 'click';
  if (trimmed.endsWith(';')) return `${trimmed} click`;
  return `${trimmed}; click`;
}

/**
 * Fix all touchstart-only SVG animate `begin` attributes under (or equal to)
 * `root` in place. Works on any DOM-like Element.
 */
export function fixAnimateBeginViolations(root: any, opts: AnimateBeginFixOptions = {}): AnimateBeginFixReport {
  const report: AnimateBeginFixReport = { fixedCount: 0, skippedCount: 0, items: [] };
  if (!root || typeof root.querySelectorAll !== 'function') return report;

  const getCleanOuterHTML = opts.getCleanOuterHTML ?? ((el: any) => el.outerHTML);
  const rootTag = root.tagName ? root.tagName.toLowerCase() : '';
  const candidates: any[] = rootTag && ANIMATE_TAGS.has(rootTag) ? [root] : [];
  // SVG SMIL elements keep camelCase tag names (animateTransform /
  // animateMotion) in the SVG namespace, so a CSS type selector like
  // `animatetransform` can miss them — match on the lowercased tag name.
  for (const el of Array.from(root.querySelectorAll('*') as any) as any[]) {
    const tag = (el.tagName || '').toLowerCase();
    if (ANIMATE_TAGS.has(tag)) candidates.push(el);
  }

  for (const el of candidates) {
    const begin = el.getAttribute && el.getAttribute('begin');
    if (!begin || !TOUCHSTART_RE.test(begin) || CLICK_RE.test(begin)) continue;

    const before = getCleanOuterHTML(el);
    const next = appendClickToBegin(begin);
    if (opts.dryRun) {
      report.fixedCount += 1;
      report.items.push({ before, after: before, previous: begin, value: next });
      continue;
    }
    el.setAttribute('begin', next);
    report.fixedCount += 1;
    report.items.push({ before, after: getCleanOuterHTML(el), previous: begin, value: next });
  }

  return report;
}
